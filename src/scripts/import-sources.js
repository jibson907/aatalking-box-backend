// `npm run research:import`: loads research/verification/source-register.csv into the researchSources collection.
// Every record is imported as a DRAFT (reviewStatus "draft"): nothing becomes answerable until a reviewer other than
// the submitter approves it (Phase 12). Rows without an original URL (documents not obtained) stay in the register only.
// Safe to re-run: records are matched by URL and updated. No manifesto text is created.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import mongoose from 'mongoose'
import { parseEnv, redactUri } from '../config/env.js'
import { applyDnsServers } from '../config/db.js'
import { ResearchSource } from '../models/index.js'

const REGISTER = fileURLToPath(new URL('../../../research/verification/source-register.csv', import.meta.url))

/** Minimal CSV parser (quoted fields, doubled quotes, commas inside quotes). */
export function parseCsv(text) {
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') row.push(field), (field = '')
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field), rows.push(row), (row = []), (field = '')
    } else field += c
  }
  if (field || row.length) row.push(field), rows.push(row)
  const [header, ...data] = rows.filter((r) => r.some((v) => v.trim()))
  return data.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])))
}

const isoDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null) // partial or unknown dates stay null

export function toResearchSource(r) {
  if (!/^https?:\/\//.test(r.originalUrl)) return null
  const SOURCE_TYPE = { party_policy: 'official_adc', atiku_campaign: 'official_atiku', amaechi_campaign: 'official_amaechi', joint_ticket: 'official_joint', media: 'media', excluded: 'other' }
  return {
    title: r.title,
    publisher: r.issuingOrganisation,
    originalUrl: r.originalUrl,
    sourceType: SOURCE_TYPE[r.sourceCategory] ?? 'media',
    publicationDate: isoDate(r.publicationDate),
    retrievalDate: isoDate(r.retrievalDate) ?? new Date(),
    verificationStatus: r['sourceClass(A-F)'],
    verificationBasis: `[${r.sourceId}] ${r.verificationBasis}`,
    disputeNotes: r.disputeNotes && r.disputeNotes !== 'none' ? r.disputeNotes : undefined,
    // Excluded sources are recorded but rejected, so they can never be approved by mistake.
    reviewStatus: r.sourceCategory === 'excluded' ? 'rejected' : 'draft',
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = parseEnv()
  applyDnsServers(env.DNS_SERVERS)
  const rows = parseCsv(readFileSync(REGISTER, 'utf8'))
  const docs = rows.map((r) => [r.sourceId, toResearchSource(r)])
  try {
    await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15000 })
    let saved = 0
    for (const [id, doc] of docs) {
      if (!doc) {
        console.log(`  ${id}: register only (original not obtained, no URL)`)
        continue
      }
      await new ResearchSource(doc).validate() // same rules as the app (class B needs a basis, URL format, ...)
      await ResearchSource.updateOne({ originalUrl: doc.originalUrl }, { $set: doc }, { upsert: true, runValidators: true })
      saved++
    }
    const byClass = await ResearchSource.aggregate([{ $group: { _id: '$verificationStatus', n: { $sum: 1 } } }, { $sort: { _id: 1 } }])
    const approved = await ResearchSource.countDocuments({ reviewStatus: 'approved' })
    console.log(`Imported ${saved} of ${rows.length} register rows as drafts. By class: ${byClass.map((c) => `${c._id}=${c.n}`).join(', ')}. Approved: ${approved}.`)
    await mongoose.disconnect()
  } catch (err) {
    console.error(`FAILED: ${err.name}: ${redactUri(err.message)}`)
    process.exit(1)
  }
}
