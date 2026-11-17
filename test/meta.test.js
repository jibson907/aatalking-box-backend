import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { parseEnv } from '../src/config/env.js'
import { createLogger } from '../src/lib/logger.js'
import { DISCLOSURE, TYPE_PLEASE, createMetaClient, formatReply, parseEvents, validSignature } from '../src/services/social/meta.js'

const SECRET = 'test-app-secret-0123456789'
const META_ENV = { META_ENABLED: 'true', META_APP_SECRET: SECRET, META_VERIFY_TOKEN: 'verify-token-0123456789', META_PAGE_ACCESS_TOKEN: 'page-token-0123456789-abcdef', META_GRAPH_VERSION: 'v24.0' }
const sign = (raw) => `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`
const event = (text, { mid = `m-${Math.random()}`, sender = 'PSID-1', object = 'page', echo = false, attachments } = {}) => ({
  object,
  entry: [{ id: 'PAGE', time: 1, messaging: [{ sender: { id: sender }, recipient: { id: 'PAGE' }, timestamp: 1, message: { mid, ...(text ? { text } : {}), ...(attachments ? { attachments } : {}), ...(echo ? { is_echo: true } : {}) } }] }],
})
const settle = () => new Promise((r) => setTimeout(r, 30))

function setup(envOverrides = {}, answer = async ({ question }) => ({ answer: `Answer to: ${question}`, scope: 'in_scope', grounded: true, language: 'en', reason: 'answered', sources: [{ label: 'Campaign statement', channel: 'X @atiku', publicationDate: '2026-08-25', title: 'T', url: 'https://x.com/atiku/status/1' }] })) {
  const env = parseEnv({ NODE_ENV: 'test', FRONTEND_URL: 'http://localhost:5173', ...META_ENV, ...envOverrides })
  const sent = []
  const asked = []
  const client = { typing: async () => {}, send: async (to, text) => sent.push({ to, text }) }
  const store = { open: async () => ({ id: null, history: [] }), save: async () => null }
  const app = createApp({ env, logger: createLogger({ level: 'silent' }), dbState: () => 'connected', answerQuestion: async (a) => (asked.push(a), answer(a)), meta: { answerQuestion: async (a) => (asked.push(a), answer(a)), client, store } })
  const post = (body, signature) => {
    const raw = Buffer.from(JSON.stringify(body))
    return request(app).post('/api/webhooks/meta').set('Content-Type', 'application/json').set('X-Hub-Signature-256', signature ?? sign(raw)).send(raw.toString('utf8'))
  }
  return { app, sent, asked, post }
}

describe('Meta webhook (Phase 13, off by default)', () => {
  test('switched off by default: the route does not exist; switching on without secrets is refused', async () => {
    const env = parseEnv({ NODE_ENV: 'test', FRONTEND_URL: 'http://localhost:5173' })
    assert.equal(env.META_ENABLED, false)
    const app = createApp({ env, logger: createLogger({ level: 'silent' }), dbState: () => 'connected' })
    assert.equal((await request(app).post('/api/webhooks/meta').send({})).status, 404)
    assert.throws(() => parseEnv({ NODE_ENV: 'test', META_ENABLED: 'true' }), /META_APP_SECRET/)
  })

  test('verification handshake: echoes the challenge only with the right token', async () => {
    const { app } = setup()
    const ok = await request(app).get('/api/webhooks/meta').query({ 'hub.mode': 'subscribe', 'hub.verify_token': META_ENV.META_VERIFY_TOKEN, 'hub.challenge': '12345' })
    assert.deepEqual([ok.status, ok.text], [200, '12345'])
    assert.equal((await request(app).get('/api/webhooks/meta').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong-token-0123456789', 'hub.challenge': '1' })).status, 403)
  })

  test('unsigned or wrongly signed calls are refused and nothing is answered', async () => {
    const { post, asked } = setup()
    assert.equal((await post(event('Hello'), 'sha256=00')).status, 401)
    assert.equal((await post(event('Hello'), '')).status, 401)
    await settle()
    assert.equal(asked.length, 0)
  })

  test('a question gets the checked answer with sources; the first reply discloses that it is automated', async () => {
    const { post, sent, asked } = setup()
    assert.equal((await post(event('What about subsidy?', { mid: 'a1' }))).status, 200)
    await settle()
    assert.equal(asked[0].question, 'What about subsidy?')
    assert.equal(sent[0].to, 'PSID-1')
    assert.ok(sent[0].text.startsWith(DISCLOSURE))
    assert.match(sent[0].text, /Answer to: What about subsidy\?/)
    assert.match(sent[0].text, /Sources:\n• Campaign statement, X @atiku, 2026-08-25: https:\/\/x\.com\/atiku\/status\/1/)
    await post(event('And education?', { mid: 'a2' }))
    await settle()
    assert.ok(!sent[1].text.startsWith(DISCLOSURE)) // once per 24 hours
  })

  test('duplicates, echoes of our own replies and other objects (e.g. WhatsApp) are ignored', async () => {
    const { post, sent } = setup()
    await post(event('Once', { mid: 'dup' }))
    await post(event('Once', { mid: 'dup' }))
    await post(event('Our own reply', { mid: 'e1', echo: true }))
    await post({ ...event('Hi', { mid: 'w1' }), object: 'whatsapp_business_account' })
    await settle()
    assert.equal(sent.length, 1)
  })

  test('photos, voice notes or stickers get "please type"; personal details are masked before the AI', async () => {
    const { post, sent, asked } = setup()
    await post(event(null, { mid: 'v1', attachments: [{ type: 'audio' }] }))
    await post(event('Call me on 08031234567 about education', { mid: 'p1', sender: 'PSID-2' }))
    await settle()
    assert.match(sent[0].text, new RegExp(TYPE_PLEASE.slice(0, 30)))
    assert.ok(!asked.at(-1).question.includes('08031234567'))
  })

  test('per-person limit: beyond it the person is asked to wait (no AI call)', async () => {
    const { post, sent, asked } = setup({ META_REPLIES_PER_MIN: '2' })
    for (let i = 0; i < 3; i++) await post(event(`Q${i}`, { mid: `r${i}` }))
    await settle()
    assert.equal(asked.length, 2)
    assert.match(sent.at(-1).text, /a lot of questions/)
  })

  test('Instagram events are answered the same way, within Instagram\'s shorter text limit', async () => {
    const { post, sent } = setup({}, async () => ({ answer: 'Long answer. '.repeat(200), scope: 'in_scope', grounded: true, language: 'en', sources: [] }))
    await post(event('Hi', { mid: 'ig1', object: 'instagram', sender: 'IGSID-1' }))
    await settle()
    assert.equal(sent[0].to, 'IGSID-1')
    assert.ok(sent[0].text.length <= 1000)
  })
})

describe('Meta helpers', () => {
  test('signature check is exact and constant-time', () => {
    const raw = Buffer.from('{"a":1}')
    assert.equal(validSignature(raw, sign(raw), SECRET), true)
    assert.equal(validSignature(Buffer.from('{"a":2}'), sign(raw), SECRET), false)
    assert.equal(validSignature(raw, sign(raw).toUpperCase(), SECRET), false)
    assert.equal(validSignature('not a buffer', sign(raw), SECRET), false)
  })

  test('parsing keeps only real incoming messages', () => {
    assert.equal(parseEvents(event('x', { echo: true })).length, 0)
    assert.equal(parseEvents({ object: 'page', entry: [{ messaging: [{ sender: { id: '1' }, read: { watermark: 1 } }] }] }).length, 0)
    const [m] = parseEvents(event('  hello  ', { mid: 'z' }))
    assert.deepEqual([m.channel, m.text, m.mid], ['messenger', 'hello', 'z'])
  })

  test('long answers are shortened at a sentence; sources and disclosure are kept', () => {
    const t = formatReply({ answer: 'First sentence. '.repeat(300), sources: [{ label: 'Campaign statement', url: 'https://x.com/1' }], disclose: true })
    assert.ok(t.length <= 2000)
    assert.ok(t.startsWith(DISCLOSURE))
    assert.match(t, /Sources:\n• Campaign statement: https:\/\/x\.com\/1$/)
    assert.match(t, /sentence\.\n\nSources/)
  })

  test('Send API: replies are RESPONSE messages (no tags); the token is sent in a header, never in the URL', async () => {
    const calls = []
    const client = createMetaClient({ pageAccessToken: 'secret-page-token', graphVersion: 'v24.0', fetchImpl: async (url, init) => (calls.push({ url, init }), new Response('{}', { status: 200 })) })
    await client.send('PSID-9', 'hi')
    assert.equal(calls[0].url, 'https://graph.facebook.com/v24.0/me/messages')
    assert.ok(!calls[0].url.includes('secret-page-token'))
    assert.equal(calls[0].init.headers.authorization, 'Bearer secret-page-token')
    const body = JSON.parse(calls[0].init.body)
    assert.deepEqual([body.messaging_type, body.tag, body.recipient.id], ['RESPONSE', undefined, 'PSID-9'])
  })
})
