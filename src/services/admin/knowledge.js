// Admin knowledge management (Phase 12): the browser version of the `kb` command line.
//
//   create document (metadata, class, verification basis) → attach the original (PDF / text) → text extracted
//   → add sections: each quote must be found word for word in the extracted text (page checked when given)
//   → submit for review → a DIFFERENT person approves (or rejects) → the index is rebuilt automatically.
//
// Rules kept from the earlier phases: nothing is answerable until approved by someone other than the submitter;
// classes A–D need a recorded verification basis; approved content is never edited in place (any change takes
// the document out of the answers until it is approved again); every action is written to the audit log.

import { Manifesto, ManifestoSection, Policy, AuditLog } from '../../models/index.js'
import { CATEGORIES, CATEGORY_FOR_CLASS, COMMITMENT_TYPES, DOCUMENT_TYPES, OFFICIAL_CLASSES, SOURCE_CATEGORIES, SOURCE_CLASSES, STATEMENT_CLASSES } from '../../models/enums.js'
import { retentionDate } from '../../lib/privacy.js'
import { buildIndex, quoteFoundIn, reviewSource, sha256 } from '../knowledge/pipeline.js'
import { checkFileType, extractPages, readPages, storeOriginal, UPLOAD_TYPES } from '../knowledge/storage.js'

export class AdminError extends Error {
  constructor(message, status = 400, code = 'VALIDATION_ERROR') {
    super(message)
    this.status = status
    this.code = code
  }
}
const fail = (message, status, code) => {
  throw new AdminError(message, status, code)
}

const STATEMENT_FOR_CLASS = { A: 'official_commitment', B: 'official_commitment', C: 'campaign_statement', D: 'campaign_statement' }

export function createKnowledgeAdmin({ auditDays = 365, embed = null, embedModel = null, logger = null }) {
  const audit = (adminId, action, entityType, entityId, before, after, verificationBasis) =>
    AuditLog.create({ adminId, action, entityType, entityId, before, after, verificationBasis, expiresAt: retentionDate(auditDays) })

  const reindex = async () => {
    const r = await buildIndex({ embed, embedModel })
    if (r.embedError) logger?.warn({ embedError: r.embedError }, 'reindex: embeddings failed; keyword search only')
    return r
  }

  const load = async (id) => (await Manifesto.findById(id)) ?? fail('Document not found.', 404, 'NOT_FOUND')

  /** Next free register id for a class, e.g. B001, C210. */
  async function nextSourceId(cls) {
    const ids = await Manifesto.find({ sourceId: new RegExp(`^${cls}\\d{3}$`) }).select('sourceId').lean()
    const n = Math.max(cls === 'C' ? 200 : 0, ...ids.map((d) => Number(d.sourceId.slice(1)))) + 1
    if (n > 999) fail('No free register number left for this class.')
    return `${cls}${String(n).padStart(3, '0')}`
  }

  /** Any change to approved or submitted content puts the document back to draft (and out of the answers). */
  async function backToDraft(doc, adminId, reason) {
    if (doc.reviewStatus === 'draft') return false
    const wasApproved = doc.reviewStatus === 'approved'
    doc.set({ reviewStatus: 'draft', 'review.approvedBy': undefined, 'review.approvedAt': undefined })
    await doc.save()
    await ManifestoSection.updateMany({ manifestoId: doc._id }, { $set: { reviewStatus: 'draft' }, $unset: { 'review.approvedBy': 1, 'review.approvedAt': 1 } })
    await Policy.updateMany({ sourceDocument: doc._id }, { $set: { reviewStatus: 'draft' }, $unset: { 'review.approvedBy': 1, 'review.approvedAt': 1 } })
    await audit(adminId, 'document.reopen', 'Manifesto', doc._id, { reviewStatus: wasApproved ? 'approved' : 'in_review' }, { reviewStatus: 'draft', reason })
    if (wasApproved) await reindex()
    return wasApproved
  }

  return {
    reindex,

    async status() {
      const count = (M, q = {}) => M.countDocuments(q)
      return {
        documents: { total: await count(Manifesto), approved: await count(Manifesto, { reviewStatus: 'approved' }), inReview: await count(Manifesto, { reviewStatus: 'in_review' }), draft: await count(Manifesto, { reviewStatus: 'draft' }) },
        sections: { total: await count(ManifestoSection), approved: await count(ManifestoSection, { reviewStatus: 'approved' }) },
      }
    },

    async listDocuments({ status } = {}) {
      const q = status ? { reviewStatus: status } : {}
      return Manifesto.find(q).sort({ updatedAt: -1 }).limit(500).populate('review.submittedBy', 'name email').populate('review.approvedBy', 'name email').lean()
    },

    async getDocument(id) {
      const doc = await Manifesto.findById(id).populate('review.submittedBy', 'name email').populate('review.approvedBy', 'name email').lean()
      if (!doc) fail('Document not found.', 404, 'NOT_FOUND')
      const sections = await ManifestoSection.find({ manifestoId: id }).sort({ createdAt: 1 }).lean()
      const pages = doc.pagesReference ? (await readPages(doc.pagesReference)).length : null
      return { ...doc, sections, pageCount: pages }
    },

    async getPage(id, n) {
      const doc = await load(id)
      if (!doc.pagesReference) fail('This document has no uploaded text (it was imported from the repository archive).', 404, 'NOT_FOUND')
      const pages = await readPages(doc.pagesReference)
      if (!Number.isInteger(n) || n < 1 || n > pages.length) fail(`Pages run from 1 to ${pages.length}.`, 404, 'NOT_FOUND')
      return { page: n, pageCount: pages.length, text: pages[n - 1] }
    },

    async createDocument({ data, adminId }) {
      const cls = data.sourceClass
      if (!OFFICIAL_CLASSES.includes(cls)) fail('Only official sources (class A–D) are added here. Media reports stay in the research register.')
      if (!DOCUMENT_TYPES.includes(data.documentType)) fail('Unknown document type.')
      let version = 1
      let supersedes = null
      if (data.supersedes) {
        const old = await load(data.supersedes)
        version = (old.documentVersion ?? 1) + 1
        supersedes = old._id
      }
      const doc = new Manifesto({
        title: data.title,
        issuingOrganisation: data.issuingOrganisation,
        author: data.author || undefined,
        publicationDate: data.publicationDate ? new Date(`${data.publicationDate}T00:00:00Z`) : null,
        originalUrl: data.originalUrl || undefined,
        documentType: data.documentType,
        documentVersion: version,
        supersedes,
        channel: data.channel || undefined,
        verificationStatus: cls,
        verificationBasis: data.verificationBasis,
        sourceCategory: SOURCE_CATEGORIES.includes(data.sourceCategory) ? data.sourceCategory : CATEGORY_FOR_CLASS[cls] ?? (cls === 'C' ? 'atiku_campaign' : 'amaechi_campaign'),
        sourceId: await nextSourceId(cls),
        retrievalDate: new Date(),
        extractionStatus: 'pending',
        review: { submittedBy: adminId },
      })
      await doc.save()
      await audit(adminId, 'document.create', 'Manifesto', doc._id, null, { title: doc.title, sourceId: doc.sourceId, class: cls, version }, doc.verificationBasis)
      return doc.toObject()
    },

    async attachFile({ id, buf, contentType, filename, adminId }) {
      const doc = await load(id)
      if (doc.sha256) fail('This document already has its original. To replace it, create a new version.', 409, 'CONFLICT')
      const problem = checkFileType(buf, contentType)
      if (problem) fail(problem, 415, 'UNSUPPORTED_FILE')
      const { kind, ext } = UPLOAD_TYPES[contentType]
      const digest = sha256(buf)
      const dup = await Manifesto.findOne({ sha256: digest }).select('sourceId title').lean()
      if (dup) fail(`This exact file is already stored as ${dup.sourceId} ("${dup.title}").`, 409, 'CONFLICT')
      let pages
      try {
        pages = await extractPages(buf, kind)
      } catch (err) {
        doc.extractionStatus = 'failed'
        await doc.save()
        fail(err.message, 422, 'EXTRACTION_FAILED')
      }
      const empty = pages.map((t, i) => (t.trim() ? null : i + 1)).filter(Boolean)
      const stored = await storeOriginal({ buf, contentType, filename: `${doc.sourceId}.${ext}`, pages, uploadedBy: adminId })
      // Typed or pasted text is the original itself; a PDF's extracted text must be compared with the pages.
      doc.set({ ...stored, extractionStatus: kind === 'pdf' ? 'extracted' : 'checked', lastCheckedAt: new Date() })
      await doc.save()
      await audit(adminId, 'document.upload', 'Manifesto', doc._id, null, { sha256: digest, pages: pages.length, emptyPages: empty, filename: String(filename ?? '').slice(0, 200) })
      return { pages: pages.length, emptyPages: empty, sha256: digest }
    },

    async updateDocument({ id, data, adminId, role }) {
      const doc = await load(id)
      const before = { title: doc.title, verificationStatus: doc.verificationStatus, verificationBasis: doc.verificationBasis, reviewStatus: doc.reviewStatus }
      if ((data.sourceClass && data.sourceClass !== doc.verificationStatus) || (data.verificationBasis && data.verificationBasis !== doc.verificationBasis)) {
        if (!['reviewer', 'super_admin'].includes(role)) fail('Only a reviewer can change the class or the verification basis.', 403, 'FORBIDDEN')
        if (data.sourceClass && !OFFICIAL_CLASSES.includes(data.sourceClass)) fail('Only classes A–D can be kept here. To take a document out of the answers, withdraw it.')
        const sections = await ManifestoSection.find({ manifestoId: doc._id }).select('statementType').lean()
        if (data.sourceClass && sections.some((s) => !STATEMENT_CLASSES[s.statementType]?.includes(data.sourceClass))) fail('Some sections have a statement type that does not fit this class. Change them first.')
      }
      const fields = ['title', 'issuingOrganisation', 'author', 'originalUrl', 'documentType', 'channel', 'verificationBasis']
      for (const f of fields) if (data[f] !== undefined) doc[f] = data[f] || undefined
      if (data.publicationDate !== undefined) doc.publicationDate = data.publicationDate ? new Date(`${data.publicationDate}T00:00:00Z`) : null
      if (data.sourceClass) doc.verificationStatus = data.sourceClass
      await doc.validate()
      const reopened = await backToDraft(doc, adminId, 'document details changed')
      await doc.save()
      await audit(adminId, 'document.update', 'Manifesto', doc._id, before, { title: doc.title, verificationStatus: doc.verificationStatus, verificationBasis: doc.verificationBasis }, doc.verificationBasis)
      return { reopened }
    },

    async addSection({ docId, data, adminId }) {
      const doc = await load(docId)
      const section = await verifiedSection(doc, data)
      const reopened = await backToDraft(doc, adminId, 'section added')
      const policyId = await nextPolicyId()
      const sec = await ManifestoSection.create({ ...section, manifestoId: doc._id, policyId, review: { submittedBy: adminId } })
      await Policy.create({
        policyId, policyTitle: sec.sectionTitle, category: sec.category, description: sec.extractedContent, commitmentType: sec.commitmentType,
        statementType: sec.statementType, sourceId: doc.sourceId, sourceDocument: doc._id, sourcePage: sec.pageNumber ?? sec.locator,
        sourceSectionIds: [sec._id], verificationStatus: doc.verificationStatus,
        verificationBasis: `[${doc.sourceId}] ${section.verificationBasis}`, review: { submittedBy: adminId },
      })
      await audit(adminId, 'section.create', 'ManifestoSection', sec._id, null, { sectionTitle: sec.sectionTitle, page: sec.pageNumber ?? sec.locator, policyId })
      return { section: sec.toObject(), reopened }
    },

    async updateSection({ id, data, adminId }) {
      const sec = (await ManifestoSection.findById(id)) ?? fail('Section not found.', 404, 'NOT_FOUND')
      const doc = await load(sec.manifestoId)
      const before = { sectionTitle: sec.sectionTitle, extractedContent: sec.extractedContent, page: sec.pageNumber ?? sec.locator, statementType: sec.statementType, commitmentType: sec.commitmentType }
      const merged = { sectionTitle: sec.sectionTitle, extractedContent: sec.extractedContent, pageNumber: sec.pageNumber, locator: sec.locator, category: sec.category, statementType: sec.statementType, commitmentType: sec.commitmentType, notSpecified: sec.notSpecified, ...data }
      const section = await verifiedSection(doc, merged)
      const reopened = await backToDraft(doc, adminId, 'section corrected')
      sec.set({ ...section, reviewStatus: 'draft', pageNumber: section.pageNumber ?? undefined, locator: section.locator ?? undefined })
      await sec.save()
      await Policy.updateOne(
        { sourceSectionIds: sec._id },
        { $set: { policyTitle: sec.sectionTitle, category: sec.category, description: sec.extractedContent, commitmentType: sec.commitmentType, statementType: sec.statementType, sourcePage: sec.pageNumber ?? sec.locator, reviewStatus: 'draft' } },
      )
      await audit(adminId, 'section.correct', 'ManifestoSection', sec._id, before, { sectionTitle: sec.sectionTitle, extractedContent: sec.extractedContent, page: sec.pageNumber ?? sec.locator, note: data.correctionNote ?? null })
      return { section: sec.toObject(), reopened }
    },

    async deleteSection({ id, adminId }) {
      const sec = (await ManifestoSection.findById(id)) ?? fail('Section not found.', 404, 'NOT_FOUND')
      const doc = await load(sec.manifestoId)
      if (doc.reviewStatus === 'approved') fail('Sections of an approved document cannot be deleted. Withdraw the document first.', 409, 'CONFLICT')
      await Policy.deleteMany({ sourceSectionIds: sec._id })
      await sec.deleteOne()
      await audit(adminId, 'section.delete', 'ManifestoSection', sec._id, { sectionTitle: sec.sectionTitle, extractedContent: sec.extractedContent }, null)
    },

    async submit({ id, adminId }) {
      const doc = await load(id)
      if (doc.reviewStatus !== 'draft') fail('Only a draft can be submitted for review.', 409, 'CONFLICT')
      if (!doc.sha256) fail('Attach the original document first.')
      if (!(await ManifestoSection.countDocuments({ manifestoId: doc._id }))) fail('Add at least one section (an exact quote) first.')
      doc.reviewStatus = 'in_review'
      doc.review.submittedBy = adminId
      await doc.save()
      await ManifestoSection.updateMany({ manifestoId: doc._id }, { $set: { reviewStatus: 'in_review' } })
      await audit(adminId, 'document.submit', 'Manifesto', doc._id, { reviewStatus: 'draft' }, { reviewStatus: 'in_review' })
    },

    /** Approve or reject (a different person from the submitter). Approval rebuilds the index straight away. */
    async decide({ id, adminId, decision, extractionChecked = false, notes }) {
      const doc = await load(id)
      if (doc.reviewStatus !== 'in_review') fail('Only a document in review can be approved or rejected.', 409, 'CONFLICT')
      if (decision === 'reject' && !(notes?.trim().length >= 5)) fail('Say why the document is rejected.')
      const r = await reviewSource({ sourceId: doc.sourceId, reviewerId: adminId, decision, extractionChecked, notes, auditDays }).catch((err) => fail(err.message, 409, 'REVIEW_REFUSED'))
      let archived = null
      if (decision === 'approve' && doc.supersedes) {
        // A new version replaces the old one in the answers.
        const old = await Manifesto.findById(doc.supersedes)
        if (old && old.reviewStatus !== 'archived') {
          old.reviewStatus = 'archived'
          await old.save({ validateBeforeSave: false })
          await ManifestoSection.updateMany({ manifestoId: old._id }, { $set: { reviewStatus: 'archived' } })
          await Policy.updateMany({ sourceDocument: old._id }, { $set: { reviewStatus: 'archived' } })
          await audit(adminId, 'document.supersede', 'Manifesto', old._id, { reviewStatus: 'approved' }, { reviewStatus: 'archived', replacedBy: String(doc._id) })
          archived = old.sourceId
        }
      }
      const index = decision === 'approve' ? await reindex() : null
      return { ...r, archived, index }
    },

    /** Takes a document out of the answers at once (e.g. a misinformation incident). */
    async withdraw({ id, adminId, notes }) {
      const doc = await load(id)
      if (!(notes?.trim().length >= 5)) fail('Say why the document is withdrawn.')
      const before = { reviewStatus: doc.reviewStatus }
      doc.reviewStatus = 'archived'
      doc.review.notes = notes
      await doc.save({ validateBeforeSave: false })
      await ManifestoSection.updateMany({ manifestoId: doc._id }, { $set: { reviewStatus: 'archived' } })
      await Policy.updateMany({ sourceDocument: doc._id }, { $set: { reviewStatus: 'archived' } })
      await audit(adminId, 'document.withdraw', 'Manifesto', doc._id, before, { reviewStatus: 'archived', notes }, doc.verificationBasis)
      return { index: await reindex() }
    },

    async auditLog({ limit = 100 } = {}) {
      return AuditLog.find().sort({ createdAt: -1 }).limit(Math.min(500, limit)).populate('adminId', 'name email').lean()
    },
  }

  async function nextPolicyId() {
    const last = await Policy.find({ policyId: /^P\d{3}$/ }).select('policyId').lean()
    const n = Math.max(0, ...last.map((p) => Number(p.policyId.slice(1)))) + 1
    if (n > 999) fail('No free policy number left.')
    return `P${String(n).padStart(3, '0')}`
  }

  /**
   * Checks a section against the original: the quote must appear word for word in the extracted text (on the
   * given page, for paginated documents). If the extraction itself is wrong (for example a broken PDF text layer),
   * the editor can confirm the quote against the printed original with a note; the reviewer sees that note.
   */
  async function verifiedSection(doc, data) {
    if (!doc.pagesReference) fail('Attach the original document first (sections are checked against its text).')
    const title = String(data.sectionTitle ?? '').trim()
    const quote = String(data.extractedContent ?? '').trim()
    if (title.length < 3 || title.length > 500) fail('Give the section a short title (3–500 characters).')
    if (quote.length < 10) fail('Paste the exact words from the document (at least 10 characters).')
    if (!CATEGORIES.includes(data.category)) fail('Choose a category.')
    if (!COMMITMENT_TYPES.includes(data.commitmentType)) fail('Choose the commitment level (promise, proposal or aim).')
    const statementType = data.statementType || STATEMENT_FOR_CLASS[doc.verificationStatus]
    if (!STATEMENT_CLASSES[statementType]?.includes(doc.verificationStatus)) fail(`A ${String(statementType).replace('_', ' ')} cannot come from a class ${doc.verificationStatus} document.`)
    const page = data.pageNumber ? String(data.pageNumber).trim() : null
    const locator = data.locator ? String(data.locator).trim() : null
    if (!page && !locator) fail('Give the page number (or, for unpaginated sources, where it is: "paragraph 3", "post").')
    if (page && !/^\d+(?:\s*[–-]\s*\d+)?$/.test(page)) fail('Page numbers look like "14" or "14–15".')

    const pages = await readPages(doc.pagesReference)
    let found
    if (page) {
      const [from, to = from] = page.split(/\s*[–-]\s*/).map(Number)
      if (from < 1 || to > pages.length || to < from) fail(`This document has pages 1 to ${pages.length}.`)
      found = quoteFoundIn(pages.slice(from - 1, to).join('\n'), quote)
    } else found = quoteFoundIn(pages.join('\n'), quote)

    const note = String(data.correctionNote ?? '').trim()
    if (!found && !(data.checkedAgainstOriginal && note.length >= 10)) {
      fail(
        page
          ? `These words were not found on page ${page} of the extracted text. Copy them exactly, or, if the extracted text itself is wrong, tick "checked against the original" and explain.`
          : 'These words were not found in the document. Copy them exactly, or tick "checked against the original" and explain.',
        422,
        'QUOTE_NOT_FOUND',
      )
    }
    return {
      sectionTitle: title,
      chapter: doc.title,
      extractedContent: quote,
      pageNumber: page,
      locator: page ? null : locator,
      category: data.category,
      statementType,
      commitmentType: data.commitmentType,
      notSpecified: String(data.notSpecified ?? '').trim() || undefined,
      keywords: title.toLowerCase().split(/\W+/).filter((w) => w.length > 3),
      extractionVerified: true,
      verificationStatus: doc.verificationStatus,
      verificationBasis: found
        ? `quote found word for word in the extracted text${page ? ` (page ${page})` : ''}`
        : `quote confirmed against the original by the editor: ${note}`,
    }
  }
}

export const ADMIN_CHOICES = { SOURCE_CLASSES: OFFICIAL_CLASSES, ALL_CLASSES: SOURCE_CLASSES, DOCUMENT_TYPES, CATEGORIES, COMMITMENT_TYPES, SOURCE_CATEGORIES }
