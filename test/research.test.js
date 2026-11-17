import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseCsv, toResearchSource } from '../src/scripts/import-sources.js'
import { importKnowledge, verifyArchives, quoteFoundIn } from '../src/services/knowledge/pipeline.js'
import { ResearchSource } from '../src/models/index.js'

const register = readFileSync(new URL('../../research/verification/source-register.csv', import.meta.url), 'utf8')

describe('quote matching', () => {
  test('ignores whitespace and curly-quote differences but not wording', () => {
    assert.ok(quoteFoundIn('Tinubu’s  government\nsaid', "Tinubu's government said"))
    assert.ok(!quoteFoundIn('I will restore subsidy', 'I will restore free subsidy'))
  })
})

describe('research register (Phase 6)', () => {
  const rows = parseCsv(register)

  test('parses every row with all 18 documented columns (incl. sourceCategory), including quoted commas', () => {
    assert.ok(rows.length >= 28)
    for (const r of rows) assert.equal(Object.keys(r).length, 18, r.sourceId)
    assert.match(rows.find((r) => r.sourceId === 'S001').author, /Odigie-Oyegun; deputy Pat Utomi/)
  })

  test('only A–F classes; separate categories; no joint ticket (A) or Amaechi (D) document was found', () => {
    for (const r of rows) assert.match(r['sourceClass(A-F)'], /^[A-F]$/, r.sourceId)
    for (const r of rows) assert.match(r.sourceCategory, /^(joint_ticket|party_policy|atiku_campaign|amaechi_campaign|media|excluded)$/, r.sourceId)
    assert.equal(rows.filter((r) => ['A', 'D'].includes(r['sourceClass(A-F)'])).length, 0)
    for (const r of rows.filter((x) => x['sourceClass(A-F)'] === 'C')) {
      assert.equal(r.sourceCategory, 'atiku_campaign')
      assert.match(r.originalUrl, /^https:\/\/x\.com\/atiku\/status\/\d+$/)
      assert.match(r.sha256, /^[a-f0-9]{64}$/)
    }
    for (const r of rows.filter((x) => x['sourceClass(A-F)'] === 'E')) assert.equal(r.sourceCategory, 'media')
  })

  test('the documents whose originals were not obtained are class F with no URL and stay out of the database', () => {
    for (const id of ['S001', 'S002', 'S003', 'S004']) {
      const r = rows.find((x) => x.sourceId === id)
      assert.equal(r['sourceClass(A-F)'], 'F')
      assert.equal(toResearchSource(r), null)
    }
  })

  test('every importable row is a valid draft research source; unknown dates stay null', async () => {
    for (const r of rows) {
      const doc = toResearchSource(r)
      if (!doc) continue
      assert.equal(doc.reviewStatus, r.sourceCategory === 'excluded' ? 'rejected' : 'draft')
      await new ResearchSource(doc).validate()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.publicationDate)) assert.equal(doc.publicationDate, null, r.sourceId)
    }
  })

  test('the out-of-scope North-West governors agenda is excluded and imported as rejected', () => {
    const r = rows.find((x) => x.sourceId === 'S006')
    assert.equal(r.sourceCategory, 'excluded')
    assert.match(r.verificationBasis, /EXCLUDED FROM THE KNOWLEDGE BASE/)
    assert.equal(toResearchSource(r).reviewStatus, 'rejected')
  })

  test('every archived original matches its SHA-256, and every official quote in the policy register is found word for word', async () => {
    const root = fileURLToPath(new URL('../../', import.meta.url))
    assert.deepEqual(verifyArchives(root, rows), [])
    const policies = parseCsv(readFileSync(new URL('../../research/policy-register.csv', import.meta.url), 'utf8'))
    assert.ok(policies.length >= 17)
    await importKnowledge({ root, sources: rows, policies, submitterId: null, dryRun: true })
    for (const cat of ['security', 'subsidy', 'education', 'agriculture']) assert.ok(policies.some((p) => p.category === cat), cat)
    for (const p of policies) assert.match(p.statementType, /^(official_commitment|proposal|campaign_statement|unverified_claim)$/, p.policyId)
  })

  test('the import refuses a quote that is not in the original, a tampered archive, a class mismatch, or an excluded source', async () => {
    const root = fileURLToPath(new URL('../../', import.meta.url))
    const policies = parseCsv(readFileSync(new URL('../../research/policy-register.csv', import.meta.url), 'utf8'))
    const forged = policies.map((p) => (p.policyId === 'P004' ? { ...p, quote: 'I will restore targeted subsidy and give every family N50,000.' } : p))
    await assert.rejects(importKnowledge({ root, sources: rows, policies: forged, submitterId: null, dryRun: true }), /P004: quote not found word for word/)
    const tampered = rows.map((r) => (r.sourceId === 'C201' ? { ...r, sha256: '0'.repeat(64) } : r))
    await assert.rejects(importKnowledge({ root, sources: tampered, policies, submitterId: null, dryRun: true }), /C201: SHA-256 does not match/)
    const mismatch = policies.map((p) => (p.policyId === 'P009' ? { ...p, statementType: 'official_commitment' } : p))
    await assert.rejects(importKnowledge({ root, sources: rows, policies: mismatch, submitterId: null, dryRun: true }), /P009: a official_commitment cannot come from a class E source/)
    const excluded = [...policies, { ...policies[0], policyId: 'P999', sourceId: 'S006', statementType: 'official_commitment' }]
    await assert.rejects(importKnowledge({ root, sources: rows, policies: excluded, submitterId: null, dryRun: true }), /excluded from the knowledge base/)
  })
})
