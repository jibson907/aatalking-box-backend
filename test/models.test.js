import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Types } from 'mongoose'
import { Manifesto, ManifestoSection, Policy, ResearchSource, Chunk, Conversation, Message, AdminUser, AuditLog, ALL_MODELS } from '../src/models/index.js'
import { NOT_SPECIFIED, RETRIEVABLE } from '../src/models/enums.js'
import { retentionDate } from '../src/lib/privacy.js'

const id = () => new Types.ObjectId()
const BASIS = 'Linked from the verified campaign account; matches the launch-event copy (see domain-checks.md).'
/** Resolves to the validation errors by path ({} when valid). Runs the pre('validate') rules too. */
const errorsOf = async (doc) => {
  try {
    await doc.validate()
    return {}
  } catch (err) {
    return err.errors ?? { _: err }
  }
}

const manifesto = (over = {}) =>
  new Manifesto({ title: 'Test document', issuingOrganisation: 'Test org', documentType: 'joint_manifesto', ...over })

describe('collections', () => {
  test('10 collections with the documented names (answerMetrics added 2026-11-19)', () => {
    assert.deepEqual(
      ALL_MODELS.map((m) => m.collection.collectionName).sort(),
      ['adminUsers', 'answerMetrics', 'auditLogs', 'chunks', 'conversations', 'manifestoSections', 'manifestos', 'messages', 'policies', 'researchSources'],
    )
  })
})

describe('review and verification rules (knowledge collections)', () => {
  test('new records start as draft and class F (unverified), so nothing is retrievable by default', async () => {
    const m = manifesto()
    assert.equal(m.reviewStatus, 'draft')
    assert.equal(m.verificationStatus, 'F')
    assert.deepEqual(await errorsOf(m), {})
  })

  test('an official class (A–D) needs a recorded verification basis', async () => {
    const errs = await errorsOf(manifesto({ verificationStatus: 'A' }))
    assert.match(errs.verificationBasis.message, /verification basis/)
    assert.deepEqual(await errorsOf(manifesto({ verificationStatus: 'A', verificationBasis: BASIS })), {})
  })

  test('approval needs an approver who is not the submitter', async () => {
    const person = id()
    const base = { verificationStatus: 'A', verificationBasis: BASIS, extractionStatus: 'checked', reviewStatus: 'approved' }
    assert.match((await errorsOf(manifesto(base)))['review.approvedBy'].message, /needs an approver/)
    const self = await errorsOf(manifesto({ ...base, review: { submittedBy: person, approvedBy: person } }))
    assert.match(self['review.approvedBy'].message, /different person/)
    const ok = manifesto({ ...base, review: { submittedBy: person, approvedBy: id() } })
    assert.deepEqual(await errorsOf(ok), {})
    assert.ok(ok.review.approvedAt instanceof Date)
  })

  test('a document is approved only after its extracted text is checked', async () => {
    const errs = await errorsOf(manifesto({ verificationStatus: 'B', verificationBasis: BASIS, reviewStatus: 'approved', review: { approvedBy: id() } }))
    assert.match(errs.extractionStatus.message, /checked/)
  })

  test('publication date stays null when unknown (never guessed)', () => {
    assert.equal(manifesto().publicationDate, null)
  })

  test('sections: page number required in a real format; priority flag derived from category; approval needs checked text', async () => {
    const s = new ManifestoSection({ manifestoId: id(), sectionTitle: 'Security', extractedContent: 'text', pageNumber: '14–15', category: 'security' })
    assert.deepEqual(await errorsOf(s), {})
    assert.equal(s.isPriority, true)
    const other = new ManifestoSection({ manifestoId: id(), sectionTitle: 'Health', extractedContent: 'text', pageNumber: '3', category: 'health' })
    await other.validate()
    assert.equal(other.isPriority, false)
    assert.ok((await errorsOf(new ManifestoSection({ manifestoId: id(), sectionTitle: 'x', extractedContent: 'y', pageNumber: 'page 4', category: 'security' }))).pageNumber)
    const unchecked = new ManifestoSection({ manifestoId: id(), sectionTitle: 'x', extractedContent: 'y', pageNumber: '4', category: 'security', reviewStatus: 'approved', review: { approvedBy: id() } })
    assert.match((await errorsOf(unchecked)).extractionVerified.message, /checked against the original/)
  })

  test('policies: unstated details default to "Not specified in the source"; source and page required', async () => {
    const base = { policyTitle: 'Example', category: 'education', description: 'As stated', commitmentType: 'proposal', statementType: 'proposal', verificationStatus: 'B', verificationBasis: BASIS }
    const p = new Policy({ ...base, sourceDocument: id(), sourcePage: '7' })
    assert.deepEqual(await errorsOf(p), {})
    for (const f of ['problem', 'implementation', 'beneficiaries', 'responsibleInstitution', 'funding', 'timeline', 'expectedOutcome']) assert.equal(p[f], NOT_SPECIFIED)
    const missing = await errorsOf(new Policy({ ...base }))
    assert.ok(missing.sourceDocument && missing.sourcePage)
    assert.ok((await errorsOf(new Policy({ ...base, commitmentType: 'guarantee', sourceDocument: id(), sourcePage: '1' }))).commitmentType)
  })

  test('statement type must match the source class (owner Phase 6 update)', async () => {
    const base = { policyTitle: 'x', category: 'subsidy', description: 'y', commitmentType: 'proposal', sourcePage: 'post', sourceDocument: id() }
    assert.deepEqual(await errorsOf(new Policy({ ...base, statementType: 'campaign_statement', verificationStatus: 'C', verificationBasis: BASIS })), {})
    assert.match((await errorsOf(new Policy({ ...base, statementType: 'campaign_statement', verificationStatus: 'B', verificationBasis: BASIS }))).statementType.message, /class C or D/)
    assert.ok((await errorsOf(new Policy({ ...base, statementType: 'official_commitment', verificationStatus: 'C', verificationBasis: BASIS }))).statementType)
    assert.ok((await errorsOf(new Policy({ ...base, statementType: 'official_commitment', verificationStatus: 'E' }))).statementType)
    const claim = { ...base, sourceDocument: undefined, statementType: 'unverified_claim', verificationStatus: 'E' }
    assert.ok((await errorsOf(new Policy(claim))).researchSource)
    assert.deepEqual(await errorsOf(new Policy({ ...claim, researchSource: id() })), {})
  })

  test('sections from unpaginated sources use a locator instead of a page number', async () => {
    const s = (o) => new ManifestoSection({ manifestoId: id(), sectionTitle: 't', extractedContent: 'c', category: 'security', ...o })
    assert.deepEqual(await errorsOf(s({ locator: 'paragraph 53', statementType: 'campaign_statement' })), {})
    assert.ok((await errorsOf(s({}))).pageNumber)
  })

  test('research sources need an http(s) URL', async () => {
    const bad = new ResearchSource({ title: 't', publisher: 'p', originalUrl: 'ftp://x', sourceType: 'media', retrievalDate: new Date() })
    assert.ok((await errorsOf(bad)).originalUrl)
  })

  test('RETRIEVABLE allows only approved records of classes A–D', () => {
    assert.deepEqual(RETRIEVABLE, { reviewStatus: 'approved', verificationStatus: { $in: ['A', 'B', 'C', 'D'] } })
  })

  test('chunks do not return embeddings unless asked', () => {
    assert.equal(Chunk.schema.path('embedding').options.select, false)
  })
})

describe('visitor data (privacy)', () => {
  const expiresAt = retentionDate(30)

  test('conversations need a UUID session id and an expiry date', async () => {
    const errs = await errorsOf(new Conversation({ sessionId: 'not-a-uuid' }))
    assert.ok(errs.sessionId && errs.expiresAt)
    assert.deepEqual(await errorsOf(new Conversation({ sessionId: crypto.randomUUID(), expiresAt })), {})
  })

  test('visitor messages are masked before storage and capped at 1,000 characters', async () => {
    const m = new Message({ conversationId: id(), role: 'user', inputMode: 'text', expiresAt, text: 'Call me on 0803 123 4567 or mail me@example.com' })
    await m.validate()
    assert.equal(m.text, 'Call me on [phone removed] or mail [email removed]')
    assert.ok((await errorsOf(new Message({ conversationId: id(), role: 'user', inputMode: 'text', expiresAt, text: 'x'.repeat(1001) }))).text)
    assert.ok((await errorsOf(new Message({ conversationId: id(), role: 'user', expiresAt, text: 'hi' }))).inputMode)
  })

  test('assistant messages are not masked (they quote sources) and are capped at 4,000 characters', async () => {
    const m = new Message({ conversationId: id(), role: 'assistant', expiresAt, text: 'Page 14 of the manifesto, 2027.' })
    await m.validate()
    assert.equal(m.text, 'Page 14 of the manifesto, 2027.')
    assert.ok((await errorsOf(new Message({ conversationId: id(), role: 'assistant', expiresAt, text: 'x'.repeat(4001) }))).text)
  })

  test('conversations, messages, audit logs and answer metrics have TTL indexes on expiresAt; nothing else expires', () => {
    for (const Model of ALL_MODELS) {
      const ttl = Model.schema.indexes().filter(([, opts]) => opts.expireAfterSeconds !== undefined)
      const expected = ['Conversation', 'Message', 'AuditLog', 'AnswerMetric'].includes(Model.modelName)
      assert.equal(ttl.length, expected ? 1 : 0, Model.modelName)
      if (expected) assert.deepEqual(ttl[0][0], { expiresAt: 1 })
    }
  })

  test('no visitor model has fields for IP address, phone, e-mail, audio or political views', () => {
    for (const Model of [Conversation, Message]) {
      const paths = Object.keys(Model.schema.paths).join(' ')
      assert.doesNotMatch(paths, /ip|phone|email|audio|vote|party|politic/i, Model.modelName)
    }
  })
})

describe('admin data', () => {
  test('password hashes are hidden from queries and from JSON', () => {
    assert.equal(AdminUser.schema.path('passwordHash').options.select, false)
    const u = new AdminUser({ email: 'A@Example.org ', name: 'Admin', passwordHash: 'hash', role: 'editor' })
    assert.equal(u.email, 'a@example.org')
    assert.equal(u.toJSON().passwordHash, undefined)
  })

  test('audit log entries cannot be updated', async () => {
    await assert.rejects(() => AuditLog.updateOne({}, { action: 'x.y' }).exec(), /cannot be changed/)
  })
})
