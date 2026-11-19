// Answer metrics (owner request 2026-11-19): which model answered each question, how fast, and what failed.
// Stored in MongoDB (answerMetrics, 90 days); kept in memory as well, so /stats works without the database.
// Never contains API keys, question text or anything that identifies a visitor.

import { AnswerMetric } from '../models/metrics.js'

const RETENTION_DAYS = 90
const MEMORY_LIMIT = 2000
const OK_OUTCOMES = new Set(['answered', 'cancelled'])

/** The per-question summary built from the model router's trace (one record per model call). */
export function summarise({ trace = [], result, firstWordMs = null, totalMs, busy = false }) {
  const answerCall = [...trace].reverse().find((t) => t.purpose === 'answer' && t.model)
  const model = result?.reason === 'prewritten' ? 'prewritten' : answerCall ? answerCall.model : busy ? 'none (busy)' : 'fixed text'
  const attempts = trace.flatMap((t) => (t.attempts ?? []).map((a) => ({ purpose: t.purpose, model: a.model, outcome: a.outcome, ms: a.ms ?? null })))
  return {
    model,
    modelLabel: answerCall?.modelLabel ?? null,
    firstWordMs: firstWordMs ?? totalMs,
    totalMs,
    scope: result?.scope ?? null,
    reason: result?.reason ?? null,
    language: result?.language ?? null,
    busy,
    problems: attempts.filter((a) => !OK_OUTCOMES.has(a.outcome)).map((a) => `${a.purpose}:${a.model}:${a.outcome}`),
    attempts,
  }
}

export function createMetrics({ isDbConnected = () => false, logger = null, now = () => new Date() } = {}) {
  const memory = []

  async function record(metricId, entry) {
    const doc = { metricId, at: now(), ...entry, expiresAt: new Date(now().getTime() + RETENTION_DAYS * 864e5) }
    memory.push(doc)
    if (memory.length > MEMORY_LIMIT) memory.shift()
    if (!isDbConnected()) return
    try {
      await AnswerMetric.create(doc)
    } catch (err) {
      logger?.warn({ err: { name: err.name, message: err.message } }, 'answer metric not saved')
    }
  }

  /** Time from the finished text to the start of the voice, reported by the browser. */
  async function voice(metricId, voiceMs) {
    const m = memory.find((d) => d.metricId === metricId)
    if (m) m.voiceMs = voiceMs
    if (!isDbConnected()) return Boolean(m)
    try {
      const r = await AnswerMetric.updateOne({ metricId, voiceMs: { $exists: false } }, { $set: { voiceMs } })
      return r.matchedCount > 0 || Boolean(m)
    } catch {
      return Boolean(m)
    }
  }

  /** Per model: how often it answered, average speeds, and the errors seen (last `days` days). */
  async function summary({ days = 7 } = {}) {
    const since = new Date(now().getTime() - days * 864e5)
    let rows = memory.filter((d) => d.at >= since)
    let source = 'memory (since the server started)'
    if (isDbConnected()) {
      try {
        rows = await AnswerMetric.find({ at: { $gte: since } }, { _id: 0, model: 1, modelLabel: 1, firstWordMs: 1, totalMs: 1, voiceMs: 1, busy: 1, problems: 1, at: 1 }).lean()
        source = 'database'
      } catch {
        /* the in-memory figures are used */
      }
    }
    const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null)
    const byModel = new Map()
    for (const r of rows) {
      const m = byModel.get(r.model) ?? { model: r.model, label: r.modelLabel ?? r.model, answers: 0, firstWord: [], total: [], voice: [] }
      m.answers++
      if (r.modelLabel) m.label = r.modelLabel
      if (Number.isFinite(r.firstWordMs)) m.firstWord.push(r.firstWordMs)
      if (Number.isFinite(r.totalMs)) m.total.push(r.totalMs)
      if (Number.isFinite(r.voiceMs)) m.voice.push(r.voiceMs)
      byModel.set(r.model, m)
    }
    const errors = new Map()
    for (const r of rows) for (const e of r.problems ?? []) errors.set(e, (errors.get(e) ?? 0) + 1)
    const order = (m) => ({ main: 0, backup1: 1, backup2: 2, backup3: 3, backup4: 4, prewritten: 5 })[m] ?? 9
    return {
      days,
      source,
      questions: rows.length,
      busy: rows.filter((r) => r.busy).length,
      models: [...byModel.values()]
        .sort((a, b) => order(a.model) - order(b.model))
        .map((m) => ({
          model: m.model, label: m.label, answers: m.answers, share: rows.length ? Math.round((m.answers / rows.length) * 1000) / 10 : 0,
          avgFirstWordMs: avg(m.firstWord), avgTotalMs: avg(m.total), avgVoiceMs: avg(m.voice),
        })),
      errors: [...errors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([error, count]) => ({ error, count })),
    }
  }

  return { record, voice, summary }
}
