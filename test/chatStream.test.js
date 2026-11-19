// Owner request 2026-11-19: streamed answers, the 15 s deadline, pre-written answers, metrics, guarded streaming.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { parseEnv } from '../src/config/env.js'
import { createLogger } from '../src/lib/logger.js'
import { createAnswerer as realCreateAnswerer, stripClosing, completeSentences } from '../src/services/ai/answer.js'
import { createPrewritten } from '../src/services/ai/prewritten.js'
import { createMetrics } from '../src/services/metrics.js'
import { fixedText } from '../src/services/ai/fixedTexts.js'

// Owner request 2026-11-19: every campaign answer ends with the closing line, exactly once (except refusals of
// harmful questions and the "busy" message). Checked here for every campaign answer; the rest is compared as before.
const NO_BRIEF = { select: () => [], priorities: () => [] }
const createAnswerer = (o) => {
  const answer = realCreateAnswerer(o.style === 'campaign' ? { brief: NO_BRIEF, ...o } : o)
  return async (args) => {
    const r = await answer(args)
    if (o.style !== 'campaign' || ['harmful', 'all_models_failed'].includes(r.reason)) return r
    const closing = fixedText('closingLine', r.language ?? 'en')
    assert.ok(r.answer.endsWith(closing), `ends with the closing line: ${r.answer}`)
    assert.equal(r.answer.split(closing).length - 1, 1, 'the closing line appears once')
    return { ...r, answer: stripClosing(r.answer) }
  }
}


const logger = createLogger({ level: 'silent' })
const env = (o = {}) => parseEnv({ NODE_ENV: 'test', ...o })
const ok = { answer: 'Final answer.', scope: 'in_scope', grounded: true, sources: [], reason: 'answered' }

/** Parses a text/event-stream body into [{ event, data }]. */
const events = (text) =>
  text.split('\n\n').filter(Boolean).map((block) => ({
    event: /^event: (.*)$/m.exec(block)?.[1],
    data: JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null'),
  }))

describe('streamed chat', () => {
  test('Accept: text/event-stream → "text" events with the checked text so far, then "done" with the full answer', async () => {
    const answerQuestion = async ({ onText }) => (onText('Hello.'), onText('Hello. More.'), { ...ok, answer: 'Hello. More.' })
    const res = await request(createApp({ env: env(), logger, dbState: () => 'connected', answerQuestion })).post('/api/chat').set('Accept', 'text/event-stream').send({ message: 'Hi' }).expect(200)
    assert.match(res.headers['content-type'], /text\/event-stream/)
    const ev = events(res.text)
    assert.deepEqual(ev.map((e) => e.event), ['text', 'text', 'done'])
    assert.equal(ev.at(-1).data.answer, 'Hello. More.')
    assert.match(ev.at(-1).data.metricId, /^[0-9a-f-]{36}$/)
  })

  test('nothing within the deadline → every request is cancelled and the busy message is sent in the visitor language', async () => {
    let aborted = false
    const answerQuestion = ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => ((aborted = true), resolve(ok))))
    const t0 = Date.now()
    const res = await request(createApp({ env: env({ ANSWER_DEADLINE_MS: '3000' }), logger, dbState: () => 'connected', answerQuestion })).post('/api/chat').send({ message: 'Hi', language: 'pcm' }).expect(200)
    assert.ok(Date.now() - t0 < 4500)
    assert.equal(res.body.data.answer, 'Sorry, plenty people dey ask now. Abeg try again small time.')
    assert.ok(aborted)
  })

  test('a picture card is answered from the pre-written answer, with no AI call, and recorded for /stats', async () => {
    let calls = 0
    const prewritten = createPrewritten({ data: { answers: { security: { en: { answer: 'Help is on the way! The ticket will act.', sources: [{ title: 'T' }], audioUrl: '/clips/security-en.wav' } } } } })
    const metrics = createMetrics()
    const app = createApp({ env: env(), logger, dbState: () => 'connected', answerQuestion: async () => (calls++, ok), prewritten, metrics })
    const res = await request(app).post('/api/chat').send({ message: 'Security?', preset: 'security' }).expect(200)
    assert.equal(calls, 0)
    assert.equal(res.body.data.answer, `${fixedText('campaignIntro')} Help is on the way! The ticket will act. ${fixedText('closingLine')}`)
    assert.equal(res.body.data.audioUrl, undefined, 'no clip when the AI disclosure is added in front')
    const s = await metrics.summary()
    assert.equal(s.models[0].model, 'prewritten')
  })

  test('pre-written answers drop a campaign line already used and keep the recorded clip only for the exact text', () => {
    const p = createPrewritten({ data: { answers: { why: { en: { answer: 'Help is on the way! The ticket will act.', sources: [], audioUrl: '/clips/why-en.wav' } } } } })
    const used = p({ id: 'why', history: [{ role: 'assistant', text: 'Help is on the way!' }] })
    assert.equal(used.answer, `The ticket will act. ${fixedText('closingLine')}`)
    assert.equal(used.audioUrl, null)
    assert.equal(p({ id: 'why', history: [{ role: 'assistant', text: 'Hi' }] }).audioUrl, '/clips/why-en.wav')
    assert.equal(p({ id: 'security' }), null, 'unknown → answered live')
  })

  test('the browser can report the voice time for a question', async () => {
    const metrics = createMetrics()
    const app = createApp({ env: env(), logger, dbState: () => 'connected', answerQuestion: async () => ok, metrics })
    const res = await request(app).post('/api/chat').send({ message: 'Hi' }).expect(200)
    await request(app).post('/api/chat/voice-metric').send({ metricId: res.body.data.metricId, voiceMs: 420 }).expect(204)
    assert.equal((await metrics.summary()).models[0].avgVoiceMs, 420)
    await request(app).post('/api/chat/voice-metric').send({ metricId: 'nope', voiceMs: 1 }).expect(400)
  })
})

describe('guarded streaming in the answer pipeline', () => {
  const EVIDENCE = [{ refType: 'Chunk', refId: 'x1', sourceClass: 'A', title: 'TEST', page: '1', text: 'The ticket proposes to build 500 new technical colleges.' }]
  test('only text that passed the response guard is ever shown; an invented figure never appears', async () => {
    const raw = 'Atiku and Amaechi propose to build 500 new technical colleges [S1]. They will create 10 million jobs [S1]. Will you vote ADC?'
    const gemini = {
      classify: async () => ({ scope: 'in_scope', topic: null }),
      // Streams the reply a few characters at a time, like a real model.
      answer: async ({ onText }) => {
        for (let i = 8; i <= raw.length; i += 8) onText?.(raw.slice(0, i))
        onText?.(raw)
        return { text: raw, finishReason: 'STOP' }
      },
    }
    const shown = []
    const r = await createAnswerer({ gemini, retrieve: async () => EVIDENCE, style: 'campaign' })({ question: 'Education?', history: [{ role: 'assistant', text: 'Hi' }], onText: (t) => shown.push(t) })
    assert.ok(shown.length >= 1)
    assert.ok(shown.every((t) => !/10 million/.test(t)), shown.join(' | '))
    assert.equal(shown[0], 'Atiku and Amaechi propose to build 500 new technical colleges.')
    assert.equal(r.answer, 'Atiku and Amaechi propose to build 500 new technical colleges. Will you vote ADC?')
    for (let i = 1; i < shown.length; i++) assert.ok(shown[i].startsWith(shown[i - 1]), 'the shown text only grows')
  })

  test('complete sentences: unfinished text and citations', () => {
    assert.equal(completeSentences('Atiku will act [S1'), '')
    assert.equal(completeSentences('One [S1]. Two is unfin'), 'One [S1].')
    assert.equal(completeSentences('One. [S1] Two!'), 'One. [S1]')
  })
})

test('pre-written answers: the old "thumbprint" ending is replaced by the closing line in the visitor language', () => {
  const p = createPrewritten({ data: { answers: { why: { pcm: { answer: 'Dem go act. On election day, put thumbprint inside ADC box!', sources: [] } } } } })
  assert.equal(p({ id: 'why', language: 'pcm', history: [{ role: 'assistant', text: 'Hi' }] }).answer, 'Dem go act. Vote Atiku–Amaechi ticket come January 16, 2027!')
})
