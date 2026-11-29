// Speech to text for the device microphone (owner request 2026-11-23: device mic first, browser recognition as
// backup). The browser records the question and sends the audio here; it is passed to Groq's Whisper and the text
// comes back. The audio is never stored or logged, and neither is the text (it is checked like a typed question).

import { ModelError } from '../ai/backupModels.js'

const URL_GROQ = 'https://api.groq.com/openai/v1/audio/transcriptions'
// Whisper language codes for the app's languages. Igbo is not supported by Whisper (checked 2026-11-23): the
// browser's own recognition is used for Igbo instead. Nigerian Pidgin is transcribed as English (tested: works).
export const WHISPER_LANGUAGE = { en: 'en', pcm: 'en', ha: 'ha', yo: 'yo' }
// Helps Whisper spell names and local words.
const PROMPT = 'Atiku Abubakar, Rotimi Amaechi, ADC, NEPA, Itakpe, Warri, Rivers State.'
// Common mis-hearings of the candidates' names.
const NAME_FIXES = [
  [/\b(?:ame+chi|amechi|amaichi|amaeche|amaechie|amechie)\b/gi, 'Amaechi'],
  [/\b(?:atikku|attiku|atikou|a tiku)\b/gi, 'Atiku'],
]
export const fixNames = (text) => NAME_FIXES.reduce((t, [re, to]) => t.replace(re, to), String(text ?? '')).trim()

const EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'm4a', 'audio/flac': 'flac' }

export function createTranscriber({ apiKey, models = ['whisper-large-v3-turbo', 'whisper-large-v3'], timeoutMs = 12000, restMs = 60000, fetchImpl = fetch, now = Date.now }) {
  const resting = new Map()
  return {
    supports: (language) => Boolean(WHISPER_LANGUAGE[language]),
    /** Audio (Buffer) → { text, model, ms }. Tries the models in order; a rate-limited model rests for restMs. */
    async transcribe({ audio, mimeType, language = 'en', signal }) {
      const base = String(mimeType ?? '').split(';')[0].trim().toLowerCase()
      const t0 = now()
      let last = null
      for (const model of models) {
        if ((resting.get(model) ?? 0) > now()) continue
        const form = new FormData()
        form.append('file', new Blob([audio], { type: base || 'audio/webm' }), `question.${EXT[base] ?? 'webm'}`)
        form.append('model', model)
        if (WHISPER_LANGUAGE[language]) form.append('language', WHISPER_LANGUAGE[language])
        form.append('prompt', PROMPT)
        form.append('response_format', 'json')
        form.append('temperature', '0')
        try {
          const res = await fetchImpl(URL_GROQ, {
            method: 'POST',
            headers: { authorization: `Bearer ${apiKey}` },
            body: form,
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
          })
          if (!res.ok) {
            await res.body?.cancel?.().catch?.(() => {})
            if (res.status === 429) resting.set(model, now() + restMs)
            last = new ModelError(`transcription HTTP ${res.status}`, { status: res.status })
            if (res.status === 400 || res.status === 413) break // the audio itself was refused: another model won't help
            continue
          }
          const body = await res.json()
          return { text: fixNames(body?.text), model, ms: now() - t0 }
        } catch (err) {
          if (signal?.aborted) throw new ModelError('cancelled', { code: 'CANCELLED' })
          last = new ModelError('transcription failed', { timedOut: err?.name === 'TimeoutError' })
        }
      }
      throw last ?? new ModelError('every transcription model is resting', { code: 'AI_BUSY' })
    },
  }
}
