// Model router (owner request 2026-11-19): main model first, head-start race, fail-over, rests, cancellation.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createModelRouter, parseJsonReply } from '../src/ai/modelRouter.js'
import { ModelError, createBackupModel, toMessages, normaliseCitations, parseModelSpec } from '../src/ai/backupModels.js'

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(new ModelError('cancelled', { code: 'CANCELLED' }))), { once: true })
  })

/** A fake model: waits `delay` ms, then streams `text` (or throws `fail`). Records calls and cancellations. */
function fake(id, { delay = 0, text = `answer from ${id}`, fail = null } = {}) {
  const log = { calls: 0, cancelled: 0, systemInstructions: [] }
  const run = async ({ systemInstruction, signal, onText }) => {
    log.calls++
    log.systemInstructions.push(systemInstruction)
    try {
      await sleep(delay, signal)
    } catch (err) {
      log.cancelled++
      throw err
    }
    if (fail) throw fail
    onText?.(text.split(' ')[0])
    onText?.(text)
    return { text, finishReason: 'STOP' }
  }
  return { log, run }
}
const mainFrom = (f) => ({ model: 'gemini-test', answerStream: f.run, translate: async () => ({ text: 'x' }), classify: async () => ({ scope: 'in_scope' }) })
const backupFrom = (id, f) => ({ id, label: `${id} (test)`, stream: f.run, complete: (a) => f.run({ ...a, onText: null }) })
const T = { headStartMs: 60, firstWordMs: 80, restMs: 200 }

describe('model router', () => {
  test('a quick main model answers alone; no backup is called', async () => {
    const m = fake('main', { delay: 10 })
    const b = fake('b1')
    const r = await createModelRouter({ main: mainFrom(m), backups: [backupFrom('backup1', b)], ...T }).answer({ systemInstruction: 'SYS', contents: [] })
    assert.equal(r.modelId, 'main')
    assert.equal(b.log.calls, 0)
  })

  test('slow main: after the head start the first backup also starts; the first to answer wins and the other is cancelled', async () => {
    const m = fake('main', { delay: 400 })
    const b = fake('b1', { delay: 10 })
    const seen = []
    const r = await createModelRouter({ main: mainFrom(m), backups: [backupFrom('backup1', b)], ...T }).answer({ systemInstruction: 'SYS', contents: [], onText: (t) => seen.push(t) })
    assert.equal(r.modelId, 'backup1')
    assert.ok(r.firstWordMs >= 60, 'backup started only after the head start')
    assert.equal(m.log.cancelled, 1, 'the main request was cancelled')
    assert.deepEqual(seen, ['answer', 'answer from b1'])
    assert.deepEqual(b.log.systemInstructions, ['SYS'], 'same system instruction for every model')
  })

  test('the main model still wins if it starts answering before the backup', async () => {
    const m = fake('main', { delay: 90 })
    const b = fake('b1', { delay: 70 })
    const r = await createModelRouter({ main: mainFrom(m), backups: [backupFrom('backup1', b)], ...T }).answer({ contents: [] })
    assert.equal(r.modelId, 'main')
    assert.equal(b.log.cancelled, 1)
  })

  test('main error → straight to the backups in order; a backup without a first word in time is skipped', async () => {
    const m = fake('main', { fail: new ModelError('x', { status: 503 }) })
    const b1 = fake('b1', { delay: 500 })
    const b2 = fake('b2', { delay: 5 })
    const r = await createModelRouter({ main: mainFrom(m), backups: [backupFrom('backup1', b1), backupFrom('backup2', b2)], ...T }).answer({ contents: [] })
    assert.equal(r.modelId, 'backup2')
    assert.equal(b1.log.cancelled, 1)
    assert.deepEqual(r.attempts.map((a) => [a.model, a.outcome]), [['main', 'HTTP 503'], ['backup1', 'no first word in time'], ['backup2', 'answered']])
  })

  test('an empty main answer counts as a failure', async () => {
    const m = fake('main', { text: ' ' })
    const r = await createModelRouter({ main: mainFrom(m), backups: [backupFrom('backup1', fake('b1'))], ...T }).answer({ contents: [] })
    assert.equal(r.modelId, 'backup1')
  })

  test('a rate-limited model rests and is skipped, then is tried again after its rest', async () => {
    let t = 1000
    const m = fake('main', { fail: new ModelError('x', { status: 429 }) })
    const router = createModelRouter({ main: mainFrom(m), backups: [backupFrom('backup1', fake('b1'))], ...T, now: () => t })
    assert.equal((await router.answer({ contents: [] })).modelId, 'backup1')
    assert.equal(m.log.calls, 1)
    assert.equal((await router.answer({ contents: [] })).modelId, 'backup1')
    assert.equal(m.log.calls, 1, 'main skipped while resting')
    assert.equal(router.status()[0].resting, true)
    t += 250
    assert.equal(router.status()[0].resting, false, 'the rest is over')
    // Orchestrator (2026-11-29): right after its rest the main model is back in the pool but the backup has just
    // proved faster, so it leads; once that has faded (it halves every 5 minutes) the main model is tried first again.
    t += 1_800_000
    await router.answer({ contents: [] })
    assert.equal(m.log.calls, 2, 'main tried again after its rest')
  })

  test('orchestration: the model that has been fastest lately goes first, with a short hedge', async () => {
    // Main is slow (400 ms), the backup quick (10 ms).
    const m = fake('main', { delay: 400 })
    const b = fake('b1', { delay: 10 })
    const router = createModelRouter({ main: mainFrom(m), backups: [backupFrom('backup1', b)], ...T })
    assert.equal((await router.answer({ contents: [] })).modelId, 'backup1', 'first call: main leads, the hedge lets the backup win')
    assert.equal(m.log.calls, 1)
    const r = await router.answer({ contents: [] })
    assert.equal(r.modelId, 'backup1')
    assert.equal(m.log.calls, 1, 'second call: the backup goes first and answers alone; main is not called')
    assert.ok(r.attempts.length === 1 && r.attempts[0].model === 'backup1')
    const usual = router.status().map((s) => s.usualMs.answer)
    assert.ok(usual[1] < usual[0], 'the backup is now the usual fastest for answers')
  })

  test('orchestration: speed is learned per kind of call', async () => {
    const m = fake('main', { delay: 400 })
    const b = fake('b1', { delay: 10 })
    const router = createModelRouter({ main: mainFrom(m), backups: [backupFrom('backup1', b)], ...T })
    await router.answer({ contents: [] })
    await router.answer({ contents: [] })
    const [main, backup] = router.status()
    assert.ok(backup.usualMs.answer < main.usualMs.answer)
    assert.ok(main.usualMs.classify < backup.usualMs.classify, 'nothing learned about the classifier yet: configured order')
  })

  test('everything fails → AI_BUSY; a trace records every attempt', async () => {
    const fail = new ModelError('x', { status: 500 })
    const trace = []
    const router = createModelRouter({ main: mainFrom(fake('m', { fail })), backups: [backupFrom('backup1', fake('b1', { fail }))], ...T })
    await assert.rejects(router.answer({ contents: [], trace }), (e) => e.code === 'AI_BUSY')
    assert.equal(trace[0].error, 'AI_BUSY')
    assert.equal(trace[0].attempts.length, 2)
  })

  test('the caller can cancel (deadline): every request is aborted', async () => {
    const m = fake('main', { delay: 1000 })
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 20)
    await assert.rejects(createModelRouter({ main: mainFrom(m), backups: [], ...T }).answer({ contents: [], signal: ac.signal }), (e) => e.code === 'CANCELLED')
    await sleep(5)
    assert.equal(m.log.cancelled, 1)
  })

  test('testing switches: a fake delay on the main model makes a backup take over; listed models fail', async () => {
    const r = await createModelRouter({ main: mainFrom(fake('main')), backups: [backupFrom('backup1', fake('b1')), backupFrom('backup2', fake('b2'))], ...T, testMainDelayMs: 500, testFail: ['backup1'] }).answer({ contents: [] })
    assert.equal(r.modelId, 'backup2')
  })

  test('the classifier falls back to a backup with a JSON reply', async () => {
    const main = { ...mainFrom(fake('m')), classify: async () => { throw new ModelError('x', { status: 429 }) } }
    const backup = { id: 'backup1', label: 'b', complete: async ({ systemInstruction }) => ({ text: systemInstruction.includes('JSON') ? 'Sure: {"scope":"off_topic","topic":null,"language":"en","english":"hi"}' : '' }) }
    const r = await createModelRouter({ main, backups: [backup], ...T }).classify('hi', { instruction: 'CLASSIFY' })
    assert.equal(r.scope, 'off_topic')
  })
})

describe('backup model client', () => {
  test('model settings, messages and citations', () => {
    assert.deepEqual(parseModelSpec('openrouter:google/gemma-4-31b-it:free'), { provider: 'openrouter', model: 'google/gemma-4-31b-it:free' })
    assert.equal(parseModelSpec('nope'), null)
    assert.deepEqual(toMessages('SYS', [{ role: 'user', parts: [{ text: 'a' }] }, { role: 'model', parts: [{ text: 'b' }] }]), [
      { role: 'system', content: 'SYS' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' },
    ])
    assert.equal(normaliseCitations('Done 【S1】 and 【S2†source】.'), 'Done [S1] and [S2].')
    assert.deepEqual(parseJsonReply('```json\n{"a":1}\n```'), { a: 1 })
  })

  test('OpenRouter requests carry the site headers, 200-token cap, same prompt; the key only in Authorization', async () => {
    let sent
    const fetchImpl = async (url, init) => {
      sent = { url, init, body: JSON.parse(init.body) }
      const enc = new TextEncoder()
      return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hello [S1]."}}]}\n\ndata: [DONE]\n\n')); c.close() } }), { status: 200 })
    }
    const m = createBackupModel({ id: 'backup3', spec: 'openrouter:test/model:free', apiKey: 'sk-test-key-1234567890', siteUrl: 'https://aa.example', fetchImpl })
    const r = await m.stream({ systemInstruction: 'SYS', contents: [{ role: 'user', parts: [{ text: 'Q' }] }] })
    assert.equal(r.text, 'Hello [S1].')
    assert.equal(sent.init.headers['HTTP-Referer'], 'https://aa.example')
    assert.equal(sent.init.headers['X-Title'], 'AA Talking Box')
    assert.equal(sent.init.headers.authorization, 'Bearer sk-test-key-1234567890')
    assert.equal(sent.body.max_tokens, 200)
    assert.equal(sent.body.messages[0].content, 'SYS')
    assert.ok(!sent.init.body.includes('sk-test-key'), 'the key is never in the request body')
  })

  test('HTTP errors keep their status (so 429 makes the model rest)', async () => {
    const m = createBackupModel({ id: 'backup1', spec: 'groq:x', apiKey: 'gsk-test-key-1234567890', fetchImpl: async () => new Response('{}', { status: 429 }) })
    await assert.rejects(m.stream({ contents: [] }), (e) => e.status === 429)
  })
})
