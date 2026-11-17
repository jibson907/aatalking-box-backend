// Knowledge pipeline (owner's Phase 6 update): official documents can be added, verified and indexed at any time
// WITHOUT changing the frontend or rebuilding the app. The running API reads the `chunks` collection on every
// question, so a newly indexed document is answerable immediately.
//
//   ingest  → archive the original file, SHA-256, page-by-page text, register row (class and basis given by the curator)
//   import  → register + policy register → draft documents, sections and policies; every quote checked word for word
//             against the archived original; every archive checked against its recorded SHA-256
//   review  → a reviewer (not the submitter) approves or rejects a source; written to the audit log
//   index   → rebuilds `chunks` from approved sections of approved A–D documents only
//
// Nothing here generates text: quotes are copied from the originals and stored only after they are found in them.

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { Manifesto, ManifestoSection, Policy, ResearchSource, Chunk, AdminUser, AuditLog } from '../../models/index.js'
import { CATEGORIES, CATEGORY_FOR_CLASS, OFFICIAL_CLASSES, STATEMENT_CLASSES } from '../../models/enums.js'
import { retentionDate } from '../../lib/privacy.js'
import { embeddingText } from './hybrid.js'

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

/** Whitespace, curly quotes and dash variants are normalised; the words must otherwise match exactly. */
export const normaliseForMatch = (s) =>
  String(s ?? '')
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()

export const quoteFoundIn = (text, quote) => normaliseForMatch(text).includes(normaliseForMatch(quote))

/** Archived text without the capture header (everything after the first line that is exactly "---"). */
export const archiveBody = (text) => {
  const i = text.indexOf('\n---\n')
  return i >= 0 ? text.slice(i + 5) : text
}

const AUDIT_DAYS_DEFAULT = 365
const CATEGORY_FOR_ROW = (row) => row.sourceCategory || CATEGORY_FOR_CLASS[row['sourceClass(A-F)']] || 'media'

/* ------------------------------------------------------------------ ingest */

/**
 * Archives a new original document and appends its row to the source register.
 * Supports PDF (text extracted page by page with unpdf) and plain text / Markdown / HTML.
 * Scanned PDFs (no text layer) are flagged; OCR needs owner approval (research-source-plan.md §7).
 */
export async function ingestFile({ root, file, meta }) {
  const required = ['sourceId', 'title', 'issuingOrganisation', 'documentType', 'sourceCategory', 'sourceClass', 'verificationBasis']
  for (const k of required) if (!meta[k]) throw new Error(`--${k} is required`)
  if (!/^[A-Z]\d{3}$/.test(meta.sourceId)) throw new Error('--sourceId must look like A001, B001, C210, D001…')
  const buf = readFileSync(file)
  const digest = sha256(buf)
  const folder = { joint_manifesto: 'manifestos', party_manifesto: 'manifestos', speech: 'speeches' }[meta.documentType] ?? 'policy-statements'
  const archiveRel = `research/documents/${folder}/${meta.sourceId}-${basename(file).replace(/[^\w.-]+/g, '_')}`
  mkdirSync(join(root, 'research/documents', folder), { recursive: true })
  copyFileSync(file, join(root, archiveRel))

  // Page-by-page text for checking and quoting.
  const outDir = join(root, 'research/extracted-text', meta.sourceId)
  mkdirSync(outDir, { recursive: true })
  let pages
  if (extname(file).toLowerCase() === '.pdf') {
    const { extractText, getDocumentProxy } = await import('unpdf')
    const pdf = await getDocumentProxy(new Uint8Array(buf))
    pages = (await extractText(pdf, { mergePages: false })).text
  } else {
    const raw = buf.toString('utf8')
    pages = [/\.html?$/i.test(file) ? raw.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ') : raw]
  }
  const emptyPages = []
  pages.forEach((text, i) => {
    writeFileSync(join(outDir, `page-${String(i + 1).padStart(3, '0')}.txt`), text, 'utf8')
    if (!text.trim()) emptyPages.push(i + 1)
  })

  const row = {
    sourceId: meta.sourceId, title: meta.title, issuingOrganisation: meta.issuingOrganisation, author: meta.author ?? 'unknown',
    publicationDate: meta.publicationDate ?? 'unknown', originalUrl: meta.originalUrl ?? 'unknown', documentType: meta.documentType,
    sourceCategory: meta.sourceCategory, retrievalDate: new Date().toISOString().slice(0, 10), 'sourceClass(A-F)': meta.sourceClass,
    verificationBasis: meta.verificationBasis, version: meta.version ?? '1', relevantPages: `1-${pages.length}`,
    extractionStatus: 'extracted', archivePath: archiveRel, sha256: digest, lastCheckedDate: new Date().toISOString().slice(0, 10),
    disputeNotes: meta.disputeNotes ?? 'none',
  }
  return { row, pages: pages.length, emptyPages, archivePath: archiveRel, sha256: digest }
}

/** Appends a row to a CSV register, quoting every field. */
export function appendCsvRow(path, header, row) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  appendFileSync(path, `${header.map((h) => q(row[h])).join(',')}\n`, 'utf8')
}

/* ------------------------------------------------------------------ import */

/** Checks every archived original against the SHA-256 in the register. Returns problems (empty when all match). */
export function verifyArchives(root, sources) {
  const problems = []
  for (const s of sources) {
    if (!s.archivePath || s.archivePath === 'none') continue
    const p = join(root, s.archivePath)
    if (!existsSync(p)) problems.push(`${s.sourceId}: archive missing (${s.archivePath})`)
    else if (sha256(readFileSync(p)) !== s.sha256) problems.push(`${s.sourceId}: SHA-256 does not match the register`)
  }
  return problems
}

/** Text to check quotes against: the archive body, or the extracted pages for documents such as PDFs. */
function sourceText(root, s) {
  const extracted = join(root, 'research/extracted-text', s.sourceId)
  if (existsSync(join(extracted, 'page-001.txt'))) {
    const pages = []
    for (let i = 1; existsSync(join(extracted, `page-${String(i).padStart(3, '0')}.txt`)); i++) pages.push(readFileSync(join(extracted, `page-${String(i).padStart(3, '0')}.txt`), 'utf8'))
    return { all: pages.join('\n'), pages }
  }
  if (s.archivePath && s.archivePath !== 'none' && existsSync(join(root, s.archivePath)) && !/\.pdf$/i.test(s.archivePath)) {
    return { all: archiveBody(readFileSync(join(root, s.archivePath), 'utf8')), pages: null }
  }
  return null
}

const isoDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s ?? '') ? new Date(`${s}T00:00:00Z`) : null)

/**
 * Creates or updates DRAFT records from the registers. Official sources (A–D) with an archived original become
 * documents; each policy becomes a section (the exact quote) plus a policy record. Unverified claims (E/F) become
 * policy records linked to the media report, never sections, so they can never be indexed for answers.
 * Throws before writing anything if an archive does not match its hash or a quote is not found word for word.
 */
export async function importKnowledge({ root, sources, policies, submitterId, dryRun = false }) {
  const problems = verifyArchives(root, sources)
  const byId = new Map(sources.map((s) => [s.sourceId, s]))
  const texts = new Map()

  for (const p of policies) {
    const s = byId.get(p.sourceId)
    if (!s) { problems.push(`${p.policyId}: unknown source ${p.sourceId}`); continue }
    const cls = s['sourceClass(A-F)']
    if (!STATEMENT_CLASSES[p.statementType]?.includes(cls)) problems.push(`${p.policyId}: a ${p.statementType} cannot come from a class ${cls} source`)
    if (!CATEGORIES.includes(p.category)) problems.push(`${p.policyId}: unknown category ${p.category}`)
    if (s.sourceCategory === 'excluded') problems.push(`${p.policyId}: source ${p.sourceId} is excluded from the knowledge base`)
    if (OFFICIAL_CLASSES.includes(cls)) {
      if (!texts.has(s.sourceId)) texts.set(s.sourceId, sourceText(root, s))
      const t = texts.get(s.sourceId)
      if (!t) problems.push(`${p.policyId}: no archived text for ${p.sourceId}`)
      else if (!quoteFoundIn(t.all, p.quote)) problems.push(`${p.policyId}: quote not found word for word in ${p.sourceId}`)
      else if (/^\d+/.test(p.locator) && t.pages && !quoteFoundIn(t.pages[Number(p.locator.match(/^\d+/)[0]) - 1] ?? '', p.quote)) {
        problems.push(`${p.policyId}: quote not found on page ${p.locator} of ${p.sourceId}`)
      }
    }
  }
  if (problems.length) {
    const err = new Error(`Import refused:\n  - ${problems.join('\n  - ')}`)
    err.problems = problems
    throw err
  }
  if (dryRun) return { documents: 0, sections: 0, policies: 0, dryRun: true }

  let documents = 0, sections = 0, saved = 0
  const docIds = new Map()
  for (const s of sources) {
    const cls = s['sourceClass(A-F)']
    if (!OFFICIAL_CLASSES.includes(cls) || !s.archivePath || s.archivePath === 'none' || s.sourceCategory === 'excluded') continue
    const isPdf = /\.pdf$/i.test(s.archivePath)
    const fields = {
      title: s.title, issuingOrganisation: s.issuingOrganisation, author: s.author, publicationDate: isoDate(s.publicationDate),
      originalUrl: /^https?:\/\//.test(s.originalUrl) ? s.originalUrl : undefined, archiveReference: s.archivePath, sha256: s.sha256,
      documentType: s.documentType, retrievalDate: isoDate(s.retrievalDate), lastCheckedAt: isoDate(s.lastCheckedDate),
      // Captured text is the original itself; PDF text must be compared with the pages by the reviewer (see review).
      extractionStatus: isPdf ? 'extracted' : 'checked', verificationStatus: cls, verificationBasis: `[${s.sourceId}] ${s.verificationBasis}`,
      sourceId: s.sourceId, sourceCategory: CATEGORY_FOR_ROW(s),
      channel: /x\.com\/(\w+)\//.exec(s.originalUrl)?.[1] ? `X @${/x\.com\/(\w+)\//.exec(s.originalUrl)[1]}` : undefined,
    }
    const existing = await Manifesto.findOne({ sourceId: s.sourceId })
    // Re-importing never silently keeps an approval on changed content: changes put the record back to draft.
    const doc = existing ?? new Manifesto({ review: { submittedBy: submitterId } })
    const changed = !existing || existing.sha256 !== fields.sha256
    doc.set(fields)
    if (changed && existing) doc.set({ reviewStatus: 'draft', review: { submittedBy: submitterId } })
    await doc.save()
    docIds.set(s.sourceId, doc._id)
    documents++
  }

  for (const p of policies) {
    const s = byId.get(p.sourceId)
    const cls = s['sourceClass(A-F)']
    const official = OFFICIAL_CLASSES.includes(cls)
    let sectionId = null
    if (official) {
      const manifestoId = docIds.get(p.sourceId)
      const sec = (await ManifestoSection.findOne({ manifestoId, policyId: p.policyId })) ?? new ManifestoSection({ manifestoId, policyId: p.policyId, review: { submittedBy: submitterId } })
      const textChanged = sec.extractedContent !== p.quote
      sec.set({
        chapter: s.title, sectionTitle: p.policyTitle, extractedContent: p.quote, category: p.category,
        ...(/^\d+(?:\s*[–-]\s*\d+)?$/.test(p.locator) ? { pageNumber: p.locator } : { locator: p.locator }),
        statementType: p.statementType, commitmentType: p.commitmentType, notSpecified: p.notSpecified || undefined, extractionVerified: true, verificationStatus: cls,
        verificationBasis: `[${s.sourceId}] quote checked word for word against the archived original (SHA-256 ${s.sha256.slice(0, 12)}…)`,
        keywords: p.policyTitle.toLowerCase().split(/\W+/).filter((w) => w.length > 3),
      })
      if (textChanged && !sec.isNew) sec.set({ reviewStatus: 'draft' })
      await sec.save()
      sectionId = sec._id
      sections++
    }
    const research = official ? null : await ResearchSource.findOne({ originalUrl: s.originalUrl })
    const pol = (await Policy.findOne({ policyId: p.policyId })) ?? new Policy({ policyId: p.policyId, review: { submittedBy: submitterId } })
    const notSpecified = (p.notSpecified ?? '').toLowerCase()
    pol.set({
      policyTitle: p.policyTitle, category: p.category, description: p.quote, commitmentType: p.commitmentType, statementType: p.statementType,
      sourceId: p.sourceId, sourceDocument: official ? docIds.get(p.sourceId) : undefined, researchSource: research?._id,
      sourcePage: p.locator, sourceSectionIds: sectionId ? [sectionId] : [], verificationStatus: cls,
      verificationBasis: `[${p.sourceId}] ${official ? 'official source, quote checked word for word' : 'media report only; not verified'}${p.notes ? `. ${p.notes}` : ''}`,
      ...(notSpecified.includes('funding') || notSpecified.includes('cost') || notSpecified.includes('everything') ? { funding: 'Not specified in the source' } : {}),
    })
    await pol.save()
    saved++
  }
  return { documents, sections, policies: saved }
}

/* ------------------------------------------------------------------ review */

/**
 * Approves or rejects one source and everything imported from it. The reviewer must be an active reviewer or
 * super_admin and must not be the submitter. PDF sources need `extractionChecked` (the reviewer confirms the
 * extracted pages were compared with the original, as logged in extraction-checks.md).
 */
export async function reviewSource({ sourceId, reviewerId, decision, extractionChecked = false, notes, auditDays = AUDIT_DAYS_DEFAULT }) {
  const reviewer = await AdminUser.findById(reviewerId)
  if (!reviewer?.active || !['reviewer', 'super_admin'].includes(reviewer.role)) throw new Error('The reviewer must be an active reviewer or super_admin.')
  const doc = await Manifesto.findOne({ sourceId })
  if (!doc) throw new Error(`No imported document ${sourceId}`)
  if (doc.review?.submittedBy?.equals(reviewer._id)) throw new Error('The reviewer must be a different person from the submitter.')
  const before = { reviewStatus: doc.reviewStatus, verificationStatus: doc.verificationStatus }

  if (decision === 'approve') {
    if (doc.extractionStatus !== 'checked') {
      if (!extractionChecked) throw new Error('This document\'s extracted text has not been checked against the original. Compare the pages, log it in extraction-checks.md, then pass --extraction-checked.')
      doc.extractionStatus = 'checked'
    }
    doc.set({ reviewStatus: 'approved', 'review.approvedBy': reviewer._id, 'review.approvedAt': new Date(), 'review.notes': notes })
  } else if (decision === 'reject') {
    doc.set({ reviewStatus: 'rejected', 'review.notes': notes })
  } else throw new Error('decision must be approve or reject')
  await doc.save()

  const sections = await ManifestoSection.find({ manifestoId: doc._id })
  for (const sec of sections) {
    if (decision === 'approve') sec.set({ reviewStatus: 'approved', 'review.approvedBy': reviewer._id, 'review.approvedAt': new Date() })
    else sec.set({ reviewStatus: 'rejected' })
    await sec.save()
  }
  const policies = await Policy.find({ sourceDocument: doc._id })
  for (const pol of policies) {
    if (decision === 'approve') pol.set({ reviewStatus: 'approved', 'review.approvedBy': reviewer._id, 'review.approvedAt': new Date() })
    else pol.set({ reviewStatus: 'rejected' })
    await pol.save()
  }
  await AuditLog.create({
    adminId: reviewer._id, action: decision === 'approve' ? 'source.approve' : 'source.reject', entityType: 'Manifesto', entityId: doc._id,
    before, after: { reviewStatus: doc.reviewStatus, sections: sections.length, policies: policies.length, notes },
    verificationBasis: doc.verificationBasis, expiresAt: retentionDate(auditDays),
  })
  return { sourceId, status: doc.reviewStatus, sections: sections.length, policies: policies.length }
}

/* ------------------------------------------------------------------ index */

/**
 * Rebuilds the retrieval index from approved sections of approved, officially sourced (A–D) documents.
 * Long sections are split at sentence boundaries (about 900 characters). Anything else is removed from the index.
 *
 * With `embed` (texts → vectors), every chunk also gets an embedding for meaning-based search. If embedding fails
 * the index is still rebuilt (keyword search keeps working) and the error is reported, never hidden.
 */
export async function buildIndex({ maxChars = 900, embed = null, embedModel = null } = {}) {
  const docs = await Manifesto.find({ reviewStatus: 'approved', verificationStatus: { $in: OFFICIAL_CLASSES } }).lean()
  const docById = new Map(docs.map((d) => [String(d._id), d]))
  const sections = await ManifestoSection.find({ reviewStatus: 'approved', extractionVerified: true, manifestoId: { $in: docs.map((d) => d._id) } }).lean()
  const chunks = []
  for (const sec of sections) {
    const doc = docById.get(String(sec.manifestoId))
    chunkText(sec.extractedContent, maxChars).forEach((text, i) =>
      chunks.push({
        sectionId: sec._id, manifestoId: sec.manifestoId, chunkIndex: i, text, heading: sec.sectionTitle, documentTitle: doc.title, category: sec.category,
        verificationStatus: doc.verificationStatus, reviewStatus: 'approved', statementType: sec.statementType, sourceCategory: doc.sourceCategory,
        commitmentType: sec.commitmentType, notSpecified: sec.notSpecified,
      }),
    )
  }

  let embedded = 0
  let embedError = null
  if (embed && chunks.length) {
    try {
      const vectors = await embed(chunks.map(embeddingText))
      chunks.forEach((c, i) => Object.assign(c, { embedding: vectors[i], embeddingModel: embedModel }))
      embedded = chunks.length
    } catch (err) {
      embedError = err.message // never contains the key (it travels in a header)
    }
  }
  await Chunk.deleteMany({})
  if (chunks.length) await Chunk.insertMany(chunks)
  return { documents: docs.length, sections: sections.length, chunks: chunks.length, embedded, embedError }
}

/** Splits text into chunks of about `maxChars` at sentence boundaries (a single long sentence stays whole). */
export function chunkText(text, maxChars = 900) {
  const parts = []
  let current = ''
  for (const sentence of text.match(/[^.!?]+[.!?]+["”’)]*\s*|[^.!?]+$/g) ?? [text]) {
    if ((current + sentence).length > maxChars && current) (parts.push(current.trim()), (current = ''))
    current += sentence
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

/* ------------------------------------------------------------------ users */

/** Creates an admin account for the review workflow. It cannot log in until Phase 12 sets a password. */
export async function ensureAdminUser({ email, name, role }) {
  const existing = await AdminUser.findOne({ email: email.toLowerCase() })
  if (existing) return existing
  return AdminUser.create({ email, name, role, passwordHash: '!no-password-set', mustChangePassword: true }) // kb reset-password gives it one
}
