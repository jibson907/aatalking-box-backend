import mongoose, { Schema } from 'mongoose'

// Answer metrics (owner request 2026-11-19): one record per question, for the /stats page. Which model answered,
// time to first word, total time, voice time and errors. No question or answer text, no session id, no IP
// address: nothing that identifies a visitor. Deleted automatically after 90 days (TTL index).

const attemptSchema = new Schema({ purpose: String, model: String, outcome: String, ms: Number }, { _id: false })

const answerMetricSchema = new Schema(
  {
    metricId: { type: String, required: true, unique: true },
    at: { type: Date, default: Date.now, index: true },
    model: { type: String, required: true }, // main | backup1…4 | prewritten | fixed text | none (busy)
    modelLabel: { type: String },
    firstWordMs: { type: Number, min: 0 },
    totalMs: { type: Number, min: 0 },
    voiceMs: { type: Number, min: 0 },
    scope: { type: String },
    reason: { type: String },
    language: { type: String },
    busy: { type: Boolean, default: false },
    problems: { type: [String], default: [] }, // failed model attempts, e.g. "answer:main:HTTP 429"
    attempts: { type: [attemptSchema], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
)
answerMetricSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'ttl_expiresAt' })

export const AnswerMetric = mongoose.models.AnswerMetric ?? mongoose.model('AnswerMetric', answerMetricSchema, 'answerMetrics')
