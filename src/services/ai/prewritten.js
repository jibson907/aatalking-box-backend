// Pre-written answers (owner request 2026-11-19) for the four picture cards and the "Why Vote ADC?" button: served
// instantly, with no AI call. They are generated ONCE from the approved material by the normal pipeline
// (npm run prewrite: same prompts, same response guard) and stored with their sources in
// backend/src/data/prewritten-answers.json, so they stay as accurate as a live answer. Regenerate them after the
// approved material changes. Non-English versions are drafts until reviewed by native speakers.

import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fixedText } from './fixedTexts.js'
import { OLD_VOTE_LINE, slogansIn } from './responseGuard.js'
import { withClosing } from './answer.js'

export const PRESET_IDS = ['security', 'subsidy', 'education', 'agriculture', 'health', 'infrastructure', 'why']
export const PREWRITTEN_FILE = fileURLToPath(new URL('../../data/prewritten-answers.json', import.meta.url))

export function loadPrewritten(file = PREWRITTEN_FILE) {
  if (!existsSync(file)) return { answers: {} }
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return { answers: {} }
  }
}

/**
 * The stored answer for a preset in the visitor's language (English if that language is missing), or null when
 * there is none (then the question is answered live as before). Campaign lines already used in this conversation
 * are taken out, and the AI disclosure starts a new conversation, exactly as for live answers.
 */
export function createPrewritten({ data = loadPrewritten(), campaign = true } = {}) {
  return function prewrittenAnswer({ id, language = 'en', history = [] }) {
    const entry = data.answers?.[id]
    const version = entry?.[language] ?? entry?.en
    if (!version?.answer) return null
    const outLanguage = entry[language] ? language : 'en'
    const used = new Set(history.filter((m) => m.role === 'assistant').flatMap((m) => slogansIn(m.text)))
    const sentences = version.answer.split(/(?<=[.!?])\s+/)
    // Campaign lines already used are left out; so is the old "thumbprint" ending (the closing line replaces it).
    const kept = sentences.filter((s) => !slogansIn(s).some((x) => used.has(x)) && !OLD_VOTE_LINE.test(s))
    const intro = campaign && !history.some((m) => m.role === 'assistant')
    const changed = kept.length !== sentences.length
    return {
      // Campaign style: the closing line ends every answer, as for live answers (owner request 2026-11-19).
      answer: ((body) => (campaign ? withClosing(body, outLanguage) : body))([intro ? fixedText('campaignIntro', outLanguage) : null, kept.join(' ')].filter(Boolean).join(' ')),
      scope: 'in_scope',
      grounded: true,
      sources: version.sources ?? [],
      language: outLanguage,
      reason: 'prewritten',
      // A pre-recorded clip only when the text is exactly the recorded one (no disclosure, no line removed);
      // clips are recorded with the closing line at the end.
      audioUrl: !intro && !changed ? (version.audioUrl ?? null) : null,
    }
  }
}
