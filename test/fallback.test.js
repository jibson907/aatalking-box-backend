import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createGemini, useFallback } from '../src/services/ai/gemini.js'

const ok = (text) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }), { status: 200 })
// The main model never answers (until the request is aborted by the timeout); the fallback answers at once.
const slowMain = (calls) => async (url, init) => {
  calls.push(url.includes('lite') ? 'lite' : 'main')
  if (url.includes('lite')) return ok('fallback answer [S1]')
  return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' }))))
}

describe('fallback model when the main model is slow or failing (Phase 14)', () => {
  test('which errors switch to the fallback', () => {
    assert.equal(useFallback({ status: 429 }), true)
    assert.equal(useFallback({ status: 503 }), true)
    assert.equal(useFallback({ status: 0, timedOut: true }), true)
    assert.equal(useFallback({ status: 400 }), false) // a bad request would fail on both
    assert.equal(useFallback({ status: 0 }), false) // network down: the fallback would fail too
  })

  test('a main model that does not answer in time is replaced by the fallback (answer, translation, background)', async () => {
    const calls = []
    const g = createGemini({ apiKey: 'k'.repeat(30), model: 'gemini-main', guardModel: 'gemini-lite', fallbackModel: 'gemini-lite', timeoutMs: 50, fetchImpl: slowMain(calls) })
    const t = Date.now()
    const r = await g.answer({ systemInstruction: 's', contents: [{ role: 'user', parts: [{ text: 'q' }] }] })
    assert.deepEqual([r.text, r.model], ['fallback answer [S1]', 'gemini-lite'])
    assert.ok(Date.now() - t < 1000)
    assert.equal((await g.translate({ systemInstruction: 's', text: 'x' })).model, 'gemini-lite')
    assert.equal((await g.searchAnswer({ systemInstruction: 's', contents: [] })).model, 'gemini-lite')
    assert.deepEqual(calls, ['main', 'lite', 'main', 'lite', 'main', 'lite'])
  })

  test('the default wait for the main model is 12 seconds', async () => {
    const { parseEnv } = await import('../src/config/env.js')
    assert.equal(parseEnv({ NODE_ENV: 'test' }).GEMINI_TIMEOUT_MS, 12000)
  })
})
