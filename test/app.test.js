import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { parseEnv } from '../src/config/env.js'
import { createLogger } from '../src/lib/logger.js'

const logger = createLogger({ level: 'silent' })
const makeApp = ({ db = 'connected', ...overrides } = {}) =>
  createApp({ env: parseEnv({ NODE_ENV: 'test', FRONTEND_URL: 'http://localhost:5173', ...overrides }), logger, dbState: () => db })

describe('GET /api/health', () => {
  test('200 with status, uptime, db, version and time when the database is connected', async () => {
    const res = await request(makeApp()).get('/api/health').expect(200)
    assert.equal(res.body.ok, true)
    assert.equal(res.body.data.status, 'ok')
    assert.equal(res.body.data.db, 'connected')
    assert.equal(typeof res.body.data.uptimeSec, 'number')
    assert.match(res.body.data.version, /^\d+\.\d+\.\d+$/)
    assert.ok(!Number.isNaN(Date.parse(res.body.data.time)))
    assert.equal(res.headers['cache-control'], 'no-store')
  })

  test('503 DB_UNAVAILABLE when the database is down, without revealing configuration', async () => {
    const res = await request(makeApp({ db: 'disconnected' })).get('/api/health').expect(503)
    assert.equal(res.body.ok, false)
    assert.equal(res.body.data.status, 'degraded')
    assert.equal(res.body.error.code, 'DB_UNAVAILABLE')
    assert.doesNotMatch(JSON.stringify(res.body), /mongodb|localhost|5173|aa_talking_box/i)
  })
})

describe('errors use the standard envelope', () => {
  test('unknown API route → 404 NOT_FOUND', async () => {
    const res = await request(makeApp()).get('/api/nope').expect(404)
    assert.deepEqual(res.body, { ok: false, error: { code: 'NOT_FOUND', message: 'This endpoint does not exist.' } })
  })

  test('unknown non-API path → 404 NOT_FOUND', async () => {
    const res = await request(makeApp()).get('/whatever').expect(404)
    assert.equal(res.body.error.code, 'NOT_FOUND')
  })

  test('malformed JSON → 400 VALIDATION_ERROR (no stack trace)', async () => {
    const res = await request(makeApp()).post('/api/health').set('Content-Type', 'application/json').send('{"bad":').expect(400)
    assert.equal(res.body.error.code, 'VALIDATION_ERROR')
    assert.doesNotMatch(JSON.stringify(res.body), /at .*\.js|SyntaxError/)
  })

  test('body over 16 KB → 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await request(makeApp()).post('/api/health').send({ text: 'x'.repeat(17 * 1024) }).expect(413)
    assert.equal(res.body.error.code, 'PAYLOAD_TOO_LARGE')
  })
})

describe('security', () => {
  test('security headers are set and Express is not advertised', async () => {
    const res = await request(makeApp()).get('/api/health')
    assert.equal(res.headers['x-powered-by'], undefined)
    assert.equal(res.headers['x-content-type-options'], 'nosniff')
    assert.match(res.headers['content-security-policy'], /default-src 'none'/)
    assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/)
    assert.equal(res.headers['referrer-policy'], 'strict-origin-when-cross-origin')
  })

  test('CORS: an allowlisted origin is allowed, with credentials', async () => {
    const res = await request(makeApp()).get('/api/health').set('Origin', 'http://localhost:5173')
    assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:5173')
    assert.equal(res.headers['access-control-allow-credentials'], 'true')
  })

  test('CORS: any other origin gets no CORS headers (never a wildcard)', async () => {
    const res = await request(makeApp()).get('/api/health').set('Origin', 'https://evil.example')
    assert.equal(res.headers['access-control-allow-origin'], undefined)
  })

  test('CORS preflight from the allowlisted origin succeeds', async () => {
    const res = await request(makeApp())
      .options('/api/health')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-session-id')
    assert.equal(res.status, 204)
    assert.match(res.headers['access-control-allow-headers'], /X-Session-Id/i)
  })

  test('rate limit → 429 RATE_LIMITED with Retry-After; health checks are exempt', async () => {
    const app = makeApp({ RATE_LIMIT_GLOBAL_PER_MIN: '3' })
    for (let i = 0; i < 3; i++) await request(app).get('/api/nope').expect(404)
    const res = await request(app).get('/api/nope').expect(429)
    assert.equal(res.body.error.code, 'RATE_LIMITED')
    assert.ok(Number(res.headers['retry-after']) > 0)
    await request(app).get('/api/health').expect(200)
  })
})

describe('request ids', () => {
  test('a valid incoming X-Request-Id is echoed back', async () => {
    const res = await request(makeApp()).get('/api/health').set('X-Request-Id', 'frontend-req-12345')
    assert.equal(res.headers['x-request-id'], 'frontend-req-12345')
  })

  test('a missing or unsafe X-Request-Id is replaced with a new UUID', async () => {
    const res = await request(makeApp()).get('/api/health').set('X-Request-Id', '<script>')
    assert.match(res.headers['x-request-id'], /^[0-9a-f-]{36}$/)
  })
})

describe('GET /api/manifesto (Phase 11)', () => {
  const docs = [
    { _id: 'a1', title: 'Atiku on X: "…"', issuingOrganisation: 'Atiku Abubakar', publicationDate: new Date('2026-11-02T00:00:00Z'), verificationStatus: 'C', channel: 'X @atiku', documentType: 'campaign_statement', originalUrl: 'https://x.com/atiku/status/1', reviewStatus: 'approved', sha256: 'secret-ish' },
  ]
  const make = (db = 'connected', list = async () => docs) =>
    createApp({ env: parseEnv({ NODE_ENV: 'test', FRONTEND_URL: 'http://localhost:5173' }), logger: createLogger({ level: 'silent' }), dbState: () => db, listDocuments: list })

  test('lists approved documents with their source type, and says there is no joint manifesto', async () => {
    const res = await request(make()).get('/api/manifesto').expect(200)
    assert.equal(res.body.data.jointManifesto, false)
    assert.deepEqual(res.body.data.documents, [
      { id: 'a1', title: 'Atiku on X: "…"', issuingOrganisation: 'Atiku Abubakar', publicationDate: '2026-11-02', sourceClass: 'C', label: 'Atiku campaign statement', channel: 'X @atiku', documentType: 'campaign_statement', originalUrl: 'https://x.com/atiku/status/1' },
    ])
    assert.match(res.headers['cache-control'], /max-age=60/)
  })

  test('a joint ticket manifesto (class A) is flagged; no database → empty list, not an error', async () => {
    const res = await request(make('connected', async () => [{ ...docs[0], verificationStatus: 'A' }])).get('/api/manifesto').expect(200)
    assert.equal(res.body.data.jointManifesto, true)
    const down = await request(make('disconnected', async () => { throw new Error('should not be called') })).get('/api/manifesto').expect(200)
    assert.deepEqual(down.body.data, { jointManifesto: false, documents: [] })
  })
})
