import express, { Router } from 'express'
import { z } from 'zod'
import { rateLimit } from 'express-rate-limit'
import { sendError } from '../middleware/errors.js'
import { LANGUAGES } from '../models/enums.js'
import { ModelError } from '../services/ai/backupModels.js'

// POST /api/voice/transcribe (owner request 2026-11-23): the device microphone's recording → text.
// Body: the raw audio (Content-Type audio/webm, audio/mp4, audio/ogg, audio/wav or audio/mpeg), at most
// VOICE_MAX_UPLOAD_KB. Query: ?language=en|pcm|ha|yo. The audio is passed to the transcription service and then
// dropped: it is never written to disk, the database or the logs, and neither is the text.

const query = z.object({ language: z.enum(LANGUAGES).default('en') })
const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/flac']

export function voiceRouter({ env, transcriber, logger }) {
  const router = Router()
  const limit = rateLimit({
    windowMs: 60_000,
    limit: env.RATE_LIMIT_CHAT_PER_MIN,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => sendError(res, 429, 'RATE_LIMITED', 'You are asking questions too quickly. Please wait a moment and try again.'),
  })
  const raw = express.raw({ type: (req) => AUDIO_TYPES.includes(String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()), limit: `${env.VOICE_MAX_UPLOAD_KB}kb` })

  router.post('/transcribe', limit, raw, async (req, res, next) => {
    try {
      if (!transcriber) return sendError(res, 503, 'VOICE_UNAVAILABLE', 'Voice is not available right now. Please type your question.')
      const { language } = query.parse(req.query ?? {})
      if (!Buffer.isBuffer(req.body) || req.body.length < 1000) return sendError(res, 400, 'NO_AUDIO', 'No recording was received.')
      if (!transcriber.supports(language)) return sendError(res, 422, 'LANGUAGE_NOT_SUPPORTED', 'Voice recording is not available for this language.')
      const r = await transcriber.transcribe({ audio: req.body, mimeType: req.headers['content-type'], language })
      // Logged: which model and how long. Never the audio or the words.
      req.log?.info({ model: r.model, ms: r.ms, bytes: req.body.length, language }, 'voice transcribed')
      if (!r.text) return sendError(res, 422, 'NO_SPEECH', "We didn't hear anything.")
      res.json({ ok: true, data: { text: r.text } })
    } catch (err) {
      if (err instanceof ModelError) {
        logger?.warn({ err: { status: err.status, code: err.code, timedOut: err.timedOut } }, 'voice transcription failed')
        return sendError(res, 502, 'TRANSCRIBE_FAILED', "Voice didn't work this time.")
      }
      next(err)
    }
  })
  return router
}
