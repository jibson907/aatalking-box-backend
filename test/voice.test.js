// Device microphone (owner request 2026-11-23): recording → text with Groq Whisper; never stored or logged.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { parseEnv } from '../src/config/env.js'
import { createLogger } from '../src/lib/logger.js'
import { createTranscriber, fixNames } from '../src/services/ai/transcribe.js'

const logger = createLogger({ level: 'silent' })
const env = (o = {}) => parseEnv({ NODE_ENV: 'test', ...o })
const AUDIO = Buffer.alloc(4000, 1)
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('device microphone transcription', () => {
  test('sends the audio to Whisper with the language and name hints; returns the text with names fixed', async () => {
    let sent
    const fetchImpl = async (url, init) => ((sent = { url, form: init.body, auth: init.headers.authorization }), reply(200, { text: ' What will Atiku and Ameechi do about hospitals? ' }))
    const t = createTranscriber({ apiKey: 'gsk-test-key-1234567890', fetchImpl })
    const r = await t.transcribe({ audio: AUDIO, mimeType: 'audio/webm;codecs=opus', language: 'pcm' })
    assert.equal(r.text, 'What will Atiku and Amaechi do about hospitals?')
    assert.equal(sent.form.get('model'), 'whisper-large-v3-turbo')
    assert.equal(sent.form.get('language'), 'en') // Pidgin is transcribed as English
    assert.match(sent.form.get('prompt'), /Amaechi/)
    assert.equal(sent.form.get('file').type, 'audio/webm')
    assert.equal(sent.auth, 'Bearer gsk-test-key-1234567890')
  })

  test('a rate-limited model rests; the second model answers; Igbo is not offered', async () => {
    const models = []
    const fetchImpl = async (url, init) => (models.push(init.body.get('model')), models.length === 1 ? reply(429, {}) : reply(200, { text: 'Hi' }))
    const t = createTranscriber({ apiKey: 'gsk-test-key-1234567890', fetchImpl })
    assert.equal((await t.transcribe({ audio: AUDIO, mimeType: 'audio/mp4', language: 'en' })).model, 'whisper-large-v3')
    await t.transcribe({ audio: AUDIO, mimeType: 'audio/mp4', language: 'en' })
    assert.deepEqual(models, ['whisper-large-v3-turbo', 'whisper-large-v3', 'whisper-large-v3'], 'turbo skipped while resting')
    assert.equal(t.supports('ig'), false)
    assert.equal(t.supports('ha'), true)
  })

  test('route: raw audio in, text out; bad input and failures give clear codes', async () => {
    const transcriber = { supports: (l) => l !== 'ig', transcribe: async ({ language }) => ({ text: language === 'yo' ? '' : 'Wetin Atiku go do?', model: 'm', ms: 1 }) }
    const app = createApp({ env: env(), logger, dbState: () => 'connected', transcriber })
    const ok = await request(app).post('/api/voice/transcribe?language=pcm').set('Content-Type', 'audio/webm;codecs=opus').send(AUDIO).expect(200)
    assert.equal(ok.body.data.text, 'Wetin Atiku go do?')
    assert.equal((await request(app).post('/api/voice/transcribe?language=yo').set('Content-Type', 'audio/webm').send(AUDIO).expect(422)).body.error.code, 'NO_SPEECH')
    assert.equal((await request(app).post('/api/voice/transcribe?language=ig').set('Content-Type', 'audio/webm').send(AUDIO).expect(422)).body.error.code, 'LANGUAGE_NOT_SUPPORTED')
    assert.equal((await request(app).post('/api/voice/transcribe').set('Content-Type', 'text/plain').send('hello').expect(400)).body.error.code, 'NO_AUDIO')
    await request(app).post('/api/voice/transcribe').set('Content-Type', 'audio/webm').send(Buffer.alloc(4 * 1024 * 1024)).expect(413)
    const failing = createApp({ env: env(), logger, dbState: () => 'connected', transcriber: { supports: () => true, transcribe: async () => { const { ModelError } = await import('../src/services/ai/backupModels.js'); throw new ModelError('x', { status: 503 }) } } })
    assert.equal((await request(failing).post('/api/voice/transcribe').set('Content-Type', 'audio/webm').send(AUDIO).expect(502)).body.error.code, 'TRANSCRIBE_FAILED')
    assert.equal((await request(createApp({ env: env(), logger, dbState: () => 'connected' })).post('/api/voice/transcribe').set('Content-Type', 'audio/webm').send(AUDIO).expect(503)).body.error.code, 'VOICE_UNAVAILABLE')
  })

  test('name fixes', () => {
    assert.equal(fixNames('Amechi and Atikku'), 'Amaechi and Atiku')
  })
})
