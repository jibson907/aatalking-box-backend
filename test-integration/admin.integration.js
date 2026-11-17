// Admin area end to end (Phase 12), against a THROW-AWAY database on the real MongoDB server (dropped at the end).
// Needs MONGODB_URI in backend/.env and network access, so it is not part of `npm test`.
//
//   npm run test:admin

import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import mongoose from 'mongoose'
import request from 'supertest'
import { parseEnv } from '../src/config/env.js'
import { applyDnsServers } from '../src/config/db.js'
import { createApp } from '../src/app.js'
import { createLogger } from '../src/lib/logger.js'
import { hashPassword } from '../src/lib/auth.js'
import { AdminUser, Chunk, Manifesto, AuditLog } from '../src/models/index.js'
import { createKnowledgeAdmin } from '../src/services/admin/knowledge.js'
import { createUserAdmin } from '../src/services/admin/users.js'

const baseEnv = parseEnv()
const env = Object.freeze({ ...baseEnv, NODE_ENV: 'test', ADMIN_SESSION_SECRET: randomBytes(32).toString('hex'), RATE_LIMIT_GLOBAL_PER_MIN: 10_000, ADMIN_LOGIN_PER_15MIN: 1000 })
const DB = `aa_test_admin_${randomBytes(4).toString('hex')}`

/** A real, minimal two-page PDF with one line of text per page (correct cross-reference table). */
function makePdf(pages) {
  const objs = []
  const add = (s) => objs.push(s) // object number = index + 1
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add(null) // pages, filled below
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const kids = []
  for (const text of pages) {
    const stream = `BT /F1 12 Tf 40 700 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objs.length} 0 R >>`)
    kids.push(`${objs.length} 0 R`)
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets = []
  objs.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

let app
const accounts = {}
const PASSWORD = 'Temporary-pass-1234'

/** Signs in and returns { agent, csrf } (cookies kept by the agent). */
async function signIn(email, password = PASSWORD) {
  const agent = request.agent(app)
  const r = await agent.post('/api/admin/auth/login').send({ email, password })
  return { agent, csrf: r.body.data?.csrfToken, res: r }
}

before(async () => {
  applyDnsServers(env.DNS_SERVERS)
  await mongoose.connect(env.MONGODB_URI, { dbName: DB, serverSelectionTimeoutMS: 20000 })
  await Promise.all([AdminUser.syncIndexes(), Manifesto.syncIndexes(), Chunk.syncIndexes()])
  const logger = createLogger({ level: 'silent' })
  app = createApp({ env, logger, dbState: () => 'connected', admin: { knowledge: createKnowledgeAdmin({ auditDays: 30, logger }), users: createUserAdmin({ auditDays: 30 }) } })
  const hash = await hashPassword(PASSWORD)
  for (const [key, role] of [['super', 'super_admin'], ['editor', 'editor'], ['reviewer', 'reviewer'], ['reviewer2', 'reviewer']]) {
    accounts[key] = await AdminUser.create({ email: `${key}@aa-test.local`, name: `Test ${key}`, role, passwordHash: hash, mustChangePassword: key === 'editor' })
  }
})

after(async () => {
  await mongoose.connection.db.dropDatabase()
  await mongoose.disconnect()
})

describe('admin area (Phase 12, throw-away database)', () => {
  test('sign-in: wrong password is generic; 5 failures lock the account; no cookie, no access', async () => {
    const wrong = await request(app).post('/api/admin/auth/login').send({ email: 'reviewer2@aa-test.local', password: 'nope-nope-nope' })
    assert.equal(wrong.status, 401)
    assert.equal(wrong.body.error.message, 'The e-mail or password is not correct.')
    const unknown = await request(app).post('/api/admin/auth/login').send({ email: 'nobody@aa-test.local', password: 'nope-nope-nope' })
    assert.equal(unknown.body.error.message, wrong.body.error.message)
    for (let i = 0; i < 4; i++) await request(app).post('/api/admin/auth/login').send({ email: 'reviewer2@aa-test.local', password: 'nope-nope-nope' })
    const locked = await request(app).post('/api/admin/auth/login').send({ email: 'reviewer2@aa-test.local', password: PASSWORD })
    assert.equal(locked.status, 423)
    const anon = await request(app).get('/api/admin/status')
    assert.equal(anon.status, 401)
  })

  test('cookie is httpOnly, SameSite=Strict and limited to /api/admin; responses are not cached or indexed', async () => {
    const { res } = await signIn('super@aa-test.local')
    const cookie = res.headers['set-cookie'][0]
    for (const part of ['HttpOnly', 'SameSite=Strict', 'Path=/api/admin']) assert.ok(cookie.includes(part), part)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.match(res.headers['x-robots-tag'], /noindex/)
  })

  test('a temporary password must be changed first; the new password must be strong', async () => {
    const { agent, csrf } = await signIn('editor@aa-test.local')
    assert.equal((await agent.get('/api/admin/status')).body.error.code, 'PASSWORD_CHANGE_REQUIRED')
    const weak = await agent.post('/api/admin/auth/password').set('X-CSRF-Token', csrf).send({ current: PASSWORD, next: 'short' })
    assert.equal(weak.status, 400)
    const ok = await agent.post('/api/admin/auth/password').set('X-CSRF-Token', csrf).send({ current: PASSWORD, next: 'A-much-better-pass-42' })
    assert.equal(ok.status, 200)
    assert.equal((await agent.get('/api/admin/status')).status, 200)
  })

  test('changes need the CSRF token; roles are enforced', async () => {
    const { agent, csrf } = await signIn('editor@aa-test.local', 'A-much-better-pass-42')
    const noCsrf = await agent.post('/api/admin/documents').send({})
    assert.equal(noCsrf.body.error.code, 'CSRF')
    assert.equal((await agent.post('/api/admin/reindex').set('X-CSRF-Token', csrf)).status, 403)
    assert.equal((await agent.get('/api/admin/users')).status, 403)
  })

  let docId
  test('editor: create a class C document, upload a PDF, add sections checked against the page text, submit', async () => {
    const { agent, csrf } = await signIn('editor@aa-test.local', 'A-much-better-pass-42')
    const noBasis = await agent.post('/api/admin/documents').set('X-CSRF-Token', csrf).send({ title: 'TEST statement', issuingOrganisation: 'TEST', documentType: 'policy_statement', sourceClass: 'C', verificationBasis: 'short' })
    assert.equal(noBasis.status, 400)
    const media = await agent.post('/api/admin/documents').set('X-CSRF-Token', csrf).send({ title: 'TEST', issuingOrganisation: 'TEST', documentType: 'other', sourceClass: 'E', verificationBasis: 'x'.repeat(25) })
    assert.equal(media.status, 400)
    const created = await agent.post('/api/admin/documents').set('X-CSRF-Token', csrf).send({
      title: 'TEST campaign statement (fictional)', issuingOrganisation: 'TEST organisation', documentType: 'policy_statement', sourceClass: 'C',
      publicationDate: '2026-11-01', originalUrl: 'https://example.org/test', verificationBasis: 'Fictional test document created by the automated admin test.',
    })
    assert.equal(created.status, 201)
    assert.match(created.body.data.sourceId, /^C\d{3}$/)
    docId = created.body.data._id

    const fake = await agent.put(`/api/admin/documents/${docId}/file`).set('X-CSRF-Token', csrf).set('Content-Type', 'application/pdf').send(Buffer.from('MZ not a pdf'))
    assert.equal(fake.status, 415)
    const pdf = makePdf(['The ticket will build 40 test colleges in every zone.', 'Funding will come from a test fund.'])
    const up = await agent.put(`/api/admin/documents/${docId}/file`).set('X-CSRF-Token', csrf).set('Content-Type', 'application/pdf').set('X-File-Name', 'test.pdf').send(pdf)
    assert.equal(up.status, 200, JSON.stringify(up.body))
    assert.equal(up.body.data.pages, 2)
    const again = await agent.put(`/api/admin/documents/${docId}/file`).set('X-CSRF-Token', csrf).set('Content-Type', 'application/pdf').send(pdf)
    assert.equal(again.status, 409)
    const page2 = await agent.get(`/api/admin/documents/${docId}/pages/2`)
    assert.match(page2.body.data.text, /test fund/)

    const section = { sectionTitle: 'Test colleges', extractedContent: 'The ticket will build 40 test colleges in every zone.', pageNumber: '1', category: 'education', commitmentType: 'explicit_promise' }
    const wrongPage = await agent.post(`/api/admin/documents/${docId}/sections`).set('X-CSRF-Token', csrf).send({ ...section, pageNumber: '2' })
    assert.equal(wrongPage.body.error.code, 'QUOTE_NOT_FOUND')
    const changed = await agent.post(`/api/admin/documents/${docId}/sections`).set('X-CSRF-Token', csrf).send({ ...section, extractedContent: 'The ticket will build 400 test colleges in every zone.' })
    assert.equal(changed.body.error.code, 'QUOTE_NOT_FOUND')
    const ok = await agent.post(`/api/admin/documents/${docId}/sections`).set('X-CSRF-Token', csrf).send(section)
    assert.equal(ok.status, 201, JSON.stringify(ok.body))
    assert.equal((await agent.post(`/api/admin/documents/${docId}/submit`).set('X-CSRF-Token', csrf)).status, 200)
    assert.equal((await agent.post(`/api/admin/documents/${docId}/approve`).set('X-CSRF-Token', csrf)).status, 403) // editors cannot approve
  })

  test('reviewer: a PDF needs the extraction check; approval publishes it and rebuilds the index', async () => {
    const { agent, csrf } = await signIn('reviewer@aa-test.local')
    const unchecked = await agent.post(`/api/admin/documents/${docId}/approve`).set('X-CSRF-Token', csrf).send({})
    assert.equal(unchecked.body.error.code, 'REVIEW_REFUSED')
    const approved = await agent.post(`/api/admin/documents/${docId}/approve`).set('X-CSRF-Token', csrf).send({ extractionChecked: true, notes: 'Compared both pages with the original.' })
    assert.equal(approved.status, 200, JSON.stringify(approved.body))
    assert.equal(approved.body.data.index.chunks, 1)
    assert.equal(await Chunk.countDocuments({ manifestoId: docId }), 1)
  })

  test('nobody approves their own submission', async () => {
    const { agent, csrf } = await signIn('reviewer@aa-test.local')
    const d = await agent.post('/api/admin/documents').set('X-CSRF-Token', csrf).send({ title: 'TEST own submission', issuingOrganisation: 'TEST', documentType: 'policy_statement', sourceClass: 'C', verificationBasis: 'Fictional test document created by the automated admin test.' })
    const own = d.body.data._id
    await agent.put(`/api/admin/documents/${own}/file`).set('X-CSRF-Token', csrf).set('Content-Type', 'text/plain').send('We will plant 10 test trees.')
    await agent.post(`/api/admin/documents/${own}/sections`).set('X-CSRF-Token', csrf).send({ sectionTitle: 'Trees', extractedContent: 'We will plant 10 test trees.', locator: 'post', category: 'other', commitmentType: 'explicit_promise' })
    await agent.post(`/api/admin/documents/${own}/submit`).set('X-CSRF-Token', csrf)
    const self = await agent.post(`/api/admin/documents/${own}/approve`).set('X-CSRF-Token', csrf).send({})
    assert.equal(self.status, 409)
    assert.match(self.body.error.message, /different person/)
  })

  test('correcting an approved document takes it out of the answers until approved again; withdraw removes it at once', async () => {
    const editor = await signIn('editor@aa-test.local', 'A-much-better-pass-42')
    const doc = (await editor.agent.get(`/api/admin/documents/${docId}`)).body.data
    const fix = await editor.agent.patch(`/api/admin/sections/${doc.sections[0]._id}`).set('X-CSRF-Token', editor.csrf).send({ sectionTitle: 'Test colleges (corrected title)' })
    assert.equal(fix.status, 200, JSON.stringify(fix.body))
    assert.equal(fix.body.data.reopened, true)
    assert.equal(await Chunk.countDocuments({ manifestoId: docId }), 0)
    await editor.agent.post(`/api/admin/documents/${docId}/submit`).set('X-CSRF-Token', editor.csrf)
    const reviewer = await signIn('reviewer@aa-test.local')
    await reviewer.agent.post(`/api/admin/documents/${docId}/approve`).set('X-CSRF-Token', reviewer.csrf).send({ extractionChecked: true })
    assert.equal(await Chunk.countDocuments({ manifestoId: docId }), 1)
    const noReason = await reviewer.agent.post(`/api/admin/documents/${docId}/withdraw`).set('X-CSRF-Token', reviewer.csrf).send({})
    assert.equal(noReason.status, 400)
    const w = await reviewer.agent.post(`/api/admin/documents/${docId}/withdraw`).set('X-CSRF-Token', reviewer.csrf).send({ notes: 'Test withdrawal.' })
    assert.equal(w.status, 200)
    assert.equal(await Chunk.countDocuments({ manifestoId: docId }), 0)
  })

  test('accounts: temporary password shown once; deactivation ends the session at once; one super admin always remains', async () => {
    const sup = await signIn('super@aa-test.local')
    const created = await sup.agent.post('/api/admin/users').set('X-CSRF-Token', sup.csrf).send({ email: 'new@aa-test.local', name: 'New Person', role: 'editor' })
    assert.equal(created.status, 201)
    const temp = created.body.data.temporaryPassword
    assert.ok(temp.length >= 12)
    const fresh = await signIn('new@aa-test.local', temp)
    assert.equal(fresh.res.status, 200)
    await sup.agent.patch(`/api/admin/users/${created.body.data.user.id}`).set('X-CSRF-Token', sup.csrf).send({ active: false })
    assert.equal((await fresh.agent.get('/api/admin/auth/me')).status, 401)
    const self = await sup.agent.patch(`/api/admin/users/${accounts.super._id}`).set('X-CSRF-Token', sup.csrf).send({ role: 'editor' })
    assert.equal(self.status, 409)
  })

  test('sign-out ends the session; every action is in the audit log', async () => {
    const { agent, csrf } = await signIn('reviewer@aa-test.local')
    const audit = (await agent.get('/api/admin/audit')).body.data.map((a) => a.action)
    for (const a of ['document.create', 'document.upload', 'section.create', 'document.submit', 'source.approve', 'section.correct', 'document.reopen', 'document.withdraw', 'user.create', 'user.update', 'user.password']) {
      assert.ok(audit.includes(a), a)
    }
    assert.ok(await AuditLog.countDocuments() > 10)
    await agent.post('/api/admin/auth/logout').set('X-CSRF-Token', csrf)
    assert.equal((await agent.get('/api/admin/auth/me')).status, 401)
  })
})
