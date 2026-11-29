// Model router (owner request 2026-11-19): Gemini stays the MAIN model, unchanged; backups only step in when it is
// slow or fails. "Head start" race:
//   1. The question goes to the main model first.
//   2. No first word within BACKUP_HEAD_START_MS (3 s)? The first healthy backup is started too; the main model
//      keeps going. Whichever starts answering first wins; the other request is cancelled.
//   3. The main model fails (429, 5xx, timeout, empty answer)? Straight to the backups, in order.
//   4. A backup that fails or has no first word within BACKUP_FIRST_WORD_MS (4 s) is cancelled; the next one starts.
//   5. A model that hits a rate limit (429) "rests" for MODEL_REST_MS (60 s) and is skipped; then it is tried again.
//      The scope classifier (a tiny call, normally about 1 s) gets a 1.5 s head start instead of 3 s.
//   6. Everything failed → ModelError code AI_BUSY (the caller shows the friendly "busy" message).
// The router returns the same shape as the Gemini client (classify / answer / translate / embed …), so the
// answering pipeline, its prompts and its response guard do not change. Every backup gets the same system
// instruction and evidence as the main model.

import { ModelError } from './backupModels.js'

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(new ModelError('cancelled', { code: 'CANCELLED' }))), { once: true })
  })

const outcomeOf = (err) => (err?.code === 'CANCELLED' ? 'cancelled' : err?.status ? `HTTP ${err.status}` : err?.empty ? 'empty answer' : err?.timedOut ? 'timeout' : err?.code || 'error')

// Classifier replies from the backups (no JSON schema support there): the same fields as the Gemini schema.
const JSON_HINT =
  '\n\nReply with ONE JSON object only, no other text, with exactly these keys: "scope" (one of in_scope, profile, manifesto_status, off_topic, harmful), "topic" (a topic id from the instructions, or null), "language" (the question language code), "english" (the question in English).'

/** First {...} in a reply (some models wrap JSON in text or code fences). */
export function parseJsonReply(text) {
  const s = String(text ?? '')
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start < 0 || end <= start) throw new ModelError('no JSON in reply', { empty: true })
  return JSON.parse(s.slice(start, end + 1))
}

export function createModelRouter({ main, backups = [], headStartMs = 3000, classifyHeadStartMs = 1500, firstWordMs = 4000, restMs = 60000, logger = null, now = Date.now, testMainDelayMs = 0, testFail = [] }) {
  const resting = new Map() // model id → rest ends at (ms)
  const isResting = (id) => (resting.get(id) ?? 0) > now()
  const rest = (id) => {
    resting.set(id, now() + restMs)
    logger?.warn({ model: id, restSeconds: Math.round(restMs / 1000) }, 'model rate-limited; resting')
  }

  const mainCandidate = { id: 'main', label: `main (Gemini ${main.model})`, main: true }
  const candidates = [mainCandidate, ...backups.map((b) => ({ id: b.id, label: b.label, backup: b }))]

  /**
   * Runs one call through the race. `call(candidate, signal, onText)` → { text, … }. onText (optional) receives
   * the winner's text so far. Returns the winner's result plus { modelId, modelLabel, firstWordMs, totalMs, attempts }.
   */
  function race({ purpose, call, onText, signal, trace, headStart = headStartMs }) {
    const t0 = now()
    const queue = candidates.filter((c) => !isResting(c.id))
    const attempts = []
    if (!queue.length) {
      const err = new ModelError('all models are resting', { code: 'AI_BUSY' })
      trace?.push({ purpose, attempts: candidates.map((c) => ({ model: c.id, outcome: 'resting' })), totalMs: 0, error: 'AI_BUSY' })
      return Promise.reject(err)
    }

    return new Promise((resolve, reject) => {
      const running = new Map() // id → { controller, timers, firstAt }
      let winner = null
      let done = false
      let next = 0

      const finish = (fn, value) => {
        if (done) return
        done = true
        for (const [id, r] of running) {
          r.timers.forEach(clearTimeout)
          if (id !== winner?.id) {
            r.controller.abort()
            attempts.push({ model: id, outcome: 'cancelled', ms: now() - r.startedAt })
          }
        }
        running.clear()
        signal?.removeEventListener('abort', onAbort)
        fn(value)
      }
      const onAbort = () => finish(reject, new ModelError('cancelled', { code: 'CANCELLED' }))
      if (signal?.aborted) return onAbort()
      signal?.addEventListener('abort', onAbort, { once: true })

      // Starts the next healthy model in the queue; false when none is left.
      const launchNext = () => {
        while (next < queue.length && isResting(queue[next].id)) next++
        if (next >= queue.length) return false
        launch(queue[next++])
        return true
      }
      const failOver = () => {
        if (done || winner) return
        // One backup at a time: if one is already running (started by the head start), it carries on.
        const backupRunning = [...running.keys()].some((id) => id !== 'main')
        const launched = !backupRunning && launchNext()
        if (!launched && running.size === 0) {
          const err = new ModelError('every model failed', { code: 'AI_BUSY' })
          trace?.push({ purpose, attempts, totalMs: now() - t0, error: 'AI_BUSY' })
          finish(reject, err)
        }
      }
      const claim = (c, r) => {
        if (winner || done) return winner === c
        winner = c
        r.firstAt = now()
        r.timers.forEach(clearTimeout)
        // Cancel everyone else: the first model to start answering wins.
        for (const [id, other] of running) {
          if (id === c.id) continue
          other.timers.forEach(clearTimeout)
          other.controller.abort()
          attempts.push({ model: id, outcome: 'cancelled', ms: now() - other.startedAt })
          running.delete(id)
        }
        return true
      }

      function launch(c) {
        const controller = new AbortController()
        const r = { controller, timers: [], startedAt: now(), firstAt: null }
        running.set(c.id, r)
        if (c.main) {
          // Head start: if the main model hasn't started answering in time, a backup starts as well.
          r.timers.push(setTimeout(() => !winner && !done && launchNext(), headStart))
        } else {
          // A backup must start answering within firstWordMs, otherwise the next one is tried.
          r.timers.push(setTimeout(() => {
            if (winner || done || r.firstAt) return
            controller.abort()
            running.delete(c.id)
            attempts.push({ model: c.id, outcome: 'no first word in time', ms: now() - r.startedAt })
            failOver()
          }, firstWordMs))
        }
        const forward = (text) => {
          if (done || !String(text ?? '').trim()) return
          if (claim(c, r)) onText?.(text)
        }
        Promise.resolve()
          .then(async () => {
            if (testFail.includes(c.id)) throw new ModelError(`test failure (${c.id})`, { status: 503 })
            if (c.main && testMainDelayMs) await sleep(testMainDelayMs, controller.signal) // TESTING ONLY
            return call(c, controller.signal, forward)
          })
          .then((result) => {
            if (done) return
            r.timers.forEach(clearTimeout)
            running.delete(c.id)
            if (!String(result?.text ?? '').trim()) throw new ModelError('empty answer', { empty: true })
            if (!winner && !claim(c, r)) return // another model already won
            if (winner !== c) return
            attempts.push({ model: c.id, outcome: 'answered', ms: now() - r.startedAt })
            const record = { purpose, model: c.id, modelLabel: c.label, firstWordMs: (r.firstAt ?? now()) - t0, totalMs: now() - t0, attempts }
            trace?.push(record)
            finish(resolve, { ...result, modelId: c.id, modelLabel: c.label, firstWordMs: record.firstWordMs, totalMs: record.totalMs, attempts })
          })
          .catch((err) => {
            if (done) return
            r.timers.forEach(clearTimeout)
            const wasRunning = running.delete(c.id)
            if (err?.status === 429) rest(c.id)
            if (err?.code === 'CANCELLED' && !wasRunning) return // cancelled by the router itself
            attempts.push({ model: c.id, outcome: outcomeOf(err), ms: now() - r.startedAt })
            if (winner === c) winner = null // failed after its first words: try the next model from the start
            failOver()
          })
      }

      launchNext()
    })
  }

  const mainStatus = () => candidates.map((c) => ({ model: c.id, label: c.label, resting: isResting(c.id), restingUntil: isResting(c.id) ? new Date(resting.get(c.id)).toISOString() : null }))

  return {
    // Unchanged main-model features.
    model: main.model,
    guardModel: main.guardModel,
    embedModel: main.embedModel,
    embedDimensions: main.embedDimensions,
    embed: (...args) => main.embed(...args),
    searchAnswer: (...args) => main.searchAnswer(...args),
    status: mainStatus,
    isResting,
    backups: backups.map((b) => b.label),

    /** Scope classifier: Gemini's JSON-schema call first, the same instruction to the backups. */
    classify(question, { instruction, schema, signal, trace } = {}) {
      const contents = [{ role: 'user', parts: [{ text: `<question>\n${question}\n</question>` }] }]
      return race({
        purpose: 'classify',
        // The classifier normally replies in about 1 s: a shorter head start keeps the whole answer fast.
        headStart: classifyHeadStartMs,
        signal,
        trace,
        call: async (c, s) =>
          c.main
            ? { text: '{}', value: await main.classify(question, { instruction, schema, signal: s }) }
            : { text: 'json', value: parseJsonReply((await c.backup.complete({ systemInstruction: instruction + JSON_HINT, contents, signal: s, json: true, maxOutputTokens: 300, temperature: 0 })).text) },
      }).then((r) => r.value)
    },

    /** Grounded answer, streamed. onText receives the winning model's text so far. */
    answer({ systemInstruction, contents, signal, onText, trace } = {}) {
      return race({
        purpose: 'answer',
        signal,
        trace,
        onText,
        call: (c, s, forward) =>
          c.main
            ? main.answerStream
              ? main.answerStream({ systemInstruction, contents, signal: s, onText: forward })
              : main.answer({ systemInstruction, contents })
            : c.backup.stream({ systemInstruction, contents, signal: s, onText: forward }),
      })
    },

    /** Translation of a checked English answer (the result is checked again in answer.js). */
    translate({ systemInstruction, text, signal, trace } = {}) {
      const contents = [{ role: 'user', parts: [{ text: `<text>\n${text}\n</text>` }] }]
      return race({
        purpose: 'translate',
        signal,
        trace,
        call: (c, s) => (c.main ? main.translate({ systemInstruction, text, signal: s }) : c.backup.complete({ systemInstruction, contents, signal: s, maxOutputTokens: 600, temperature: 0 })),
      })
    },
  }
}
