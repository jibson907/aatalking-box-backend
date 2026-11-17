// Knowledge-base command line (owner's Phase 6 update). Adds, verifies and indexes official documents at any time,
// with no frontend change and no rebuild: the running API reads the index on every question.
//
//   npm run kb -- status
//   npm run kb -- add-user --email reviewer@example.org --name "Reviewer Name" --role reviewer
//   npm run kb -- ingest --file path/to/ADC-manifesto.pdf --sourceId B001 --title "…" --issuingOrganisation "African Democratic Congress"
//                        --documentType party_manifesto --sourceCategory party_policy --sourceClass B --verificationBasis "…"
//                        [--publicationDate 2026-04-14 --originalUrl https://… --author "…"]
//   (then add the document's policies, with exact quotes and page numbers, to research/policy-register.csv)
//   npm run kb -- import [--dry-run]
//   npm run kb -- review --source B001 --reviewer reviewer@example.org --approve [--extraction-checked] [--notes "…"]
//   npm run kb -- review --source B001 --reviewer reviewer@example.org --reject --notes "why"
//   npm run kb -- reset-password --email owner@example.org   (temporary password, shown once; must be changed at first sign-in)
//   npm run kb -- index        (also embeds every chunk for meaning-based search; needs GEMINI_API_KEY)
//   npm run kb -- search "question" [--topic subsidy]   (what the assistant would retrieve, with match scores)
//
// Prints nothing secret.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import mongoose from 'mongoose'
import { parseEnv, redactUri } from '../config/env.js'
import { applyDnsServers } from '../config/db.js'
import { parseCsv, toResearchSource } from './import-sources.js'
import { importKnowledge, reviewSource, buildIndex, ensureAdminUser, ingestFile, appendCsvRow } from '../services/knowledge/pipeline.js'
import { Manifesto, ManifestoSection, Policy, ResearchSource, Chunk, AdminUser } from '../models/index.js'
import { createGemini, geminiOptions } from '../services/ai/gemini.js'
import { createRetriever } from '../services/knowledge/retrieve.js'
import { hashPassword, temporaryPassword } from '../lib/auth.js'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SOURCES = `${ROOT}research/verification/source-register.csv`
const POLICIES = `${ROOT}research/policy-register.csv`
const IMPORT_ACCOUNT = { email: 'research-import@aa-talking-box.local', name: 'Research import (Phase 6)', role: 'editor' }

const args = process.argv.slice(2)
const command = args[0]
const flag = (name) => args.includes(`--${name}`)
const opt = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

const env = parseEnv()
if (!env.MONGODB_URI && command !== 'ingest') {
  console.error('MONGODB_URI is not set in backend/.env')
  process.exit(1)
}
applyDnsServers(env.DNS_SERVERS)
const dbName = opt('db') ?? env.MONGODB_DB_NAME // --db lets tests run the whole flow in a throw-away database
const gemini = env.GEMINI_API_KEY ? createGemini(geminiOptions(env)) : null

async function main() {
  if (command === 'ingest') {
    const meta = Object.fromEntries(
      ['sourceId', 'title', 'issuingOrganisation', 'author', 'publicationDate', 'originalUrl', 'documentType', 'sourceCategory', 'sourceClass', 'verificationBasis', 'disputeNotes', 'version'].map((k) => [k, opt(k)]),
    )
    const file = opt('file')
    if (!file) throw new Error('--file is required')
    const header = readFileSync(SOURCES, 'utf8').split(/\r?\n/)[0].split(',')
    if (parseCsv(readFileSync(SOURCES, 'utf8')).some((r) => r.sourceId === meta.sourceId)) throw new Error(`${meta.sourceId} is already in the register`)
    const r = await ingestFile({ root: ROOT, file, meta })
    appendCsvRow(SOURCES, header, r.row)
    console.log(`Archived ${r.archivePath} (SHA-256 ${r.sha256}); ${r.pages} page(s) extracted to research/extracted-text/${meta.sourceId}/`)
    if (r.emptyPages.length) console.log(`WARNING: no text on page(s) ${r.emptyPages.join(', ')} (scanned?). OCR needs owner approval.`)
    console.log('Next: add this document\'s policies (exact quotes, page numbers) to research/policy-register.csv, then run `kb import`.')
    return
  }

  await mongoose.connect(env.MONGODB_URI, { dbName, serverSelectionTimeoutMS: 15000 })
  try {
    if (command === 'status') {
      const count = async (M, q = {}) => M.countDocuments(q)
      console.log(`Database "${dbName}"`)
      console.log(`  research sources: ${await count(ResearchSource)}`)
      console.log(`  documents: ${await count(Manifesto)} (approved ${await count(Manifesto, { reviewStatus: 'approved' })})`)
      console.log(`  sections:  ${await count(ManifestoSection)} (approved ${await count(ManifestoSection, { reviewStatus: 'approved' })})`)
      console.log(`  policies:  ${await count(Policy)} (approved ${await count(Policy, { reviewStatus: 'approved' })})`)
      console.log(`  indexed chunks (answerable): ${await count(Chunk)} (with ${env.GEMINI_EMBED_MODEL} embeddings: ${await count(Chunk, { embeddingModel: env.GEMINI_EMBED_MODEL })})`)
      console.log(`  admin accounts: ${(await AdminUser.find().lean()).map((u) => `${u.email} [${u.role}]`).join(', ') || 'none'}`)
    } else if (command === 'reset-password') {
      const user = await AdminUser.findOne({ email: (opt('email') ?? '').toLowerCase() })
      if (!user) throw new Error('Unknown account. Create it first: kb add-user --email … --name … --role super_admin')
      const password = temporaryPassword()
      user.set({ passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, active: true, tokenVersion: user.tokenVersion + 1 })
      await user.save()
      console.log(`Temporary password for ${user.email} [${user.role}]: ${password}`)
      console.log('Sign in at /admin; you will be asked to choose a new password straight away. This password is not stored anywhere.')
    } else if (command === 'add-user') {
      const u = await ensureAdminUser({ email: opt('email'), name: opt('name'), role: opt('role') })
      console.log(`Account ready: ${u.email} [${u.role}]. Give it a password with: kb reset-password --email ${u.email}`)
    } else if (command === 'import') {
      const sources = parseCsv(readFileSync(SOURCES, 'utf8'))
      const policies = parseCsv(readFileSync(POLICIES, 'utf8'))
      // 1. every register row with a URL as a research source (drafts; excluded ones rejected)
      let rs = 0
      for (const row of sources) {
        const doc = toResearchSource(row)
        if (!doc) continue
        if (!flag('dry-run')) await ResearchSource.updateOne({ originalUrl: doc.originalUrl }, { $set: doc }, { upsert: true, runValidators: true })
        rs++
      }
      // 2. documents, sections and policies (all drafts), refused entirely if any check fails
      const submitter = await ensureAdminUser(IMPORT_ACCOUNT)
      const r = await importKnowledge({ root: ROOT, sources, policies, submitterId: submitter._id, dryRun: flag('dry-run') })
      console.log(`${flag('dry-run') ? 'Dry run OK: all archives match their SHA-256 and every quote was found word for word. ' : ''}Research sources: ${rs}. Documents: ${r.documents}. Sections: ${r.sections}. Policies: ${r.policies}. All new records are drafts.`)
    } else if (command === 'review') {
      const reviewer = await AdminUser.findOne({ email: (opt('reviewer') ?? '').toLowerCase() })
      if (!reviewer) throw new Error('Unknown reviewer. Create the account first: kb add-user --email … --name … --role reviewer')
      const decision = flag('approve') ? 'approve' : flag('reject') ? 'reject' : null
      const r = await reviewSource({ sourceId: opt('source'), reviewerId: reviewer._id, decision, extractionChecked: flag('extraction-checked'), notes: opt('notes'), auditDays: env.RETENTION_AUDIT_DAYS })
      console.log(`${r.sourceId}: ${r.status} (${r.sections} sections, ${r.policies} policies). Run \`kb index\` to update what the assistant can answer.`)
    } else if (command === 'index') {
      if (!gemini) console.log('WARNING: GEMINI_API_KEY is not set, so chunks get no embeddings (keyword search only).')
      const embed = gemini && ((texts) => gemini.embed(texts, { taskType: 'RETRIEVAL_DOCUMENT' }))
      const r = await buildIndex({ embed, embedModel: gemini?.embedModel })
      console.log(`Index rebuilt from ${r.documents} approved document(s), ${r.sections} approved section(s): ${r.chunks} chunk(s), ${r.embedded} with embeddings. The running API uses it within 10 seconds.`)
      if (r.embedError) console.log(`WARNING: embedding failed (${r.embedError}); keyword search only until "kb index" is run again.`)
    } else if (command === 'search') {
      const question = args[1]
      if (!question || question.startsWith('--')) throw new Error('Usage: kb search "question" [--topic subsidy]')
      const retrieve = createRetriever({
        isDbConnected: () => true,
        embedModel: gemini?.embedModel,
        embedQuery: gemini && (async (q) => (await gemini.embed([q], { taskType: 'RETRIEVAL_QUERY' }))[0]),
        limit: env.RETRIEVAL_TOP_K,
        minSimilarity: env.RETRIEVAL_MIN_SIMILARITY,
        margin: env.RETRIEVAL_MARGIN,
      })
      const found = await retrieve(question, { topic: opt('topic') ?? null })
      if (!found.length) console.log('Nothing retrieved: the assistant would answer "not found".')
      for (const [i, e] of found.entries()) {
        const sim = e.match.similarity == null ? '-' : e.match.similarity.toFixed(3)
        console.log(`S${i + 1} [${e.category}, class ${e.sourceClass}] ${e.section} (${e.publicationDate ?? 'no date'})  keyword rank ${e.match.keywordRank ?? '-'}, similarity ${sim}`)
      }
    } else {
      console.log('Commands: status | add-user | reset-password | ingest | import [--dry-run] | review | index | search   (see the top of src/scripts/kb.js)')
    }
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((err) => {
  console.error(`FAILED: ${redactUri(err.message)}`)
  process.exit(1)
})
