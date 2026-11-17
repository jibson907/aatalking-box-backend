// The answering pipeline (docs/architecture.md §4):
//   scope guard → retrieve approved A–D evidence → Gemini → response guard → answer with sources.
// Fixed texts are used for greetings, identity, off-topic, harmful and not-found cases, and when the AI fails.

import { scopeGuard, CLASSIFIER_INSTRUCTION, CLASSIFIER_SCHEMA } from './scopeGuard.js'
import { systemInstruction, buildContents, translationInstruction } from './prompt.js'
import { guardResponse, wordsToDigits } from './responseGuard.js'
import { fixedText } from './fixedTexts.js'
import { createProfileAnswerer } from './profile.js'

const FIXED_FOR_SCOPE = { off_topic: 'offTopic', harmful: 'harmful', greeting: 'welcome', identity: 'identity' }
const API_SCOPE = { off_topic: 'off_topic', harmful: 'off_topic', greeting: 'in_scope', identity: 'in_scope' }

/** Fixed note on where the answer comes from, chosen from the classes actually cited (none when the joint manifesto is cited). */
export function provenanceNote(cited, language) {
  const classes = new Set(cited.map((e) => e.sourceClass))
  if (classes.has('A')) return null
  const party = classes.has('B')
  const campaign = classes.has('C') || classes.has('D')
  if (party && campaign) return fixedText('provenancePartyAndCampaign', language)
  if (party) return fixedText('provenanceParty', language)
  return fixedText('provenanceCampaign', language)
}

/**
 * What is searched for. A short follow-up ("What about funding?", "When?") says little on its own, so the
 * visitor's previous question is searched with it. The model still answers the visitor's actual words.
 */
export function retrievalQuery(question, history = []) {
  const words = question.trim().split(/\s+/).length
  const previous = [...history].reverse().find((m) => m.role === 'user')?.text
  return words <= 6 && previous ? `${previous}\n${question}` : question
}

const STATEMENT_LABEL = {
  official_commitment: 'Official commitment',
  proposal: 'Proposal',
  campaign_statement: 'Campaign statement',
}

const toSource = (e) => ({
  statementType: e.statementType ?? null,
  label: STATEMENT_LABEL[e.statementType] ?? null,
  channel: e.channel ?? null,
  title: e.title,
  issuingOrganisation: e.issuingOrganisation ?? null,
  sourceClass: e.sourceClass,
  section: e.section ?? null,
  page: e.page ?? null,
  publicationDate: e.publicationDate ?? null,
  url: e.url ?? null,
  refType: e.refType,
  refId: e.refId,
})

/**
 * @param {{ gemini, retrieve, logger }} deps  retrieve(question, { topic }) → evidence[] (approved, classes A–D only)
 */
export function createAnswerer({ gemini, retrieve, logger, profile = createProfileAnswerer({ gemini, logger }) }) {
  const classify = (q) => gemini.classify(q, { instruction: CLASSIFIER_INSTRUCTION, schema: CLASSIFIER_SCHEMA })

  /** Translates a checked English answer; null if the translation fails or does not pass checkTranslation. */
  async function translated(text, language) {
    try {
      const r = await gemini.translate({ systemInstruction: translationInstruction(language), text })
      const problem = checkTranslation(text, r.text)
      if (!problem) return r.text.trim()
      logger?.warn({ problem, language }, 'translation rejected; answering in English')
    } catch (err) {
      logger?.error({ err: { name: err.name, code: err.code, status: err.status }, language }, 'translation failed; answering in English')
    }
    return null
  }

  return async function answerQuestion({ question, language = 'en', topic = null, history = [] }) {
    const guard = await scopeGuard(question, { classify, topicHint: topic })
    // Phase 8: the answer language is the selected one, or the language the visitor wrote in (D54).
    const answerLanguage = chooseLanguage(language, guard.language)
    const fixed = (key, scope, extra = {}) => ({ answer: fixedText(key, answerLanguage), scope, grounded: false, sources: [], language: answerLanguage, ...extra })
    if (FIXED_FOR_SCOPE[guard.scope]) return fixed(FIXED_FOR_SCOPE[guard.scope], API_SCOPE[guard.scope], { reason: guard.scope })

    // The answer is written and checked in English, against English evidence (D55); a question in another
    // language is searched and answered through the classifier's English rendering of it.
    const englishQuestion = guard.language && guard.language !== 'en' && guard.english ? guard.english : question

    // Owner request (2026-11-16): background on the two candidates, from public sources, never "couldn't find".
    if (guard.scope === 'profile') {
      const p = await profile({ question: englishQuestion })
      let text = p.text
      let outLanguage = 'en'
      if (answerLanguage !== 'en') {
        const t = await translated(p.text, answerLanguage)
        if (t) (text = t), (outLanguage = answerLanguage)
      }
      return {
        answer: `${fixedText('provenanceBackground', outLanguage)} ${text}`,
        scope: 'in_scope',
        grounded: true,
        sources: p.sources.map((s) => ({ statementType: null, label: 'Public source', channel: s.channel ?? null, title: s.title, issuingOrganisation: null, sourceClass: null, section: null, page: null, publicationDate: null, url: s.url, refType: 'Web', refId: null })),
        language: outLanguage,
        searchSuggestions: p.suggestionsHtml ?? null,
        reason: `background_${p.origin}`,
      }
    }

    // Evidence is tagged S1..Sn; only approved, officially sourced (A–D) items ever reach this point.
    // A tapped card's topic restricts the search; the classifier's topic guess only ranks matching items higher.
    const found = await retrieve(retrievalQuery(englishQuestion, history), { topic: topic ? guard.topic : null, preferTopic: guard.topic })
    const evidence = found.filter((e) => ['A', 'B', 'C', 'D'].includes(e.sourceClass)).slice(0, 6).map((e, i) => ({ ...e, id: `S${i + 1}` }))
    if (!evidence.length) return fixed('notFound', 'not_found', { reason: 'no_evidence' })

    let raw
    try {
      raw = await gemini.answer({ systemInstruction: systemInstruction('en'), contents: buildContents({ question: englishQuestion, evidence, history }) })
    } catch (err) {
      logger?.error({ err: { name: err.name, code: err.code, status: err.status } }, 'AI answer failed')
      return fixed('unavailable', 'in_scope', { reason: 'ai_error' })
    }

    const checked = guardResponse(raw.text, evidence, { language: 'en' })
    if (checked.issues.length) logger?.warn({ issues: checked.issues, finishReason: raw.finishReason }, 'response guard adjusted the answer')
    if (!checked.ok) return fixed('notFound', 'not_found', { reason: checked.issues.at(-1) })

    // Translate only what passed the guard. If that fails, the checked English answer is better than none.
    let text = checked.text
    let outLanguage = 'en'
    if (answerLanguage !== 'en') {
      const t = await translated(checked.text, answerLanguage)
      if (t) (text = t), (outLanguage = answerLanguage)
    }
    const cited = evidence.filter((e) => checked.citedIds.includes(e.id))
    const note = provenanceNote(cited, outLanguage)
    return {
      answer: note ? `${note} ${text}` : text,
      scope: 'in_scope',
      grounded: true,
      sources: cited.map(toSource),
      language: outLanguage,
      reason: outLanguage === answerLanguage ? 'answered' : 'answered_in_english',
    }
  }
}

const OTHER_LANGUAGES = ['pcm', 'ha', 'yo', 'ig']

/**
 * D54: the selected language wins, except that a visitor who left it on English but wrote in Pidgin, Hausa,
 * Yoruba or Igbo is answered in the language they wrote in.
 */
export function chooseLanguage(selected, detected) {
  if (selected && selected !== 'en') return selected
  return OTHER_LANGUAGES.includes(detected) ? detected : 'en'
}

const NUMBER_TOKEN = /\d[\d,.]*/g
const numberSet = (s) => new Set((String(s).match(NUMBER_TOKEN) ?? []).map((n) => n.replace(/[,.]$/, '').replace(/,/g, '')).map((n) => (/^\d+$/.test(n) ? String(Number(n)) : n)))

/**
 * Checks a translation of an already-checked English answer. Returns a problem name, or null if it is usable.
 * Numbers must match exactly (none lost, none added); no citation markers, refusals or wildly different length.
 */
export function checkTranslation(englishText, translation) {
  const english = wordsToDigits(englishText)
  const t = String(translation ?? '').trim()
  if (!t) return 'empty'
  if (/\[S\d+\]|NO_EVIDENCE|<\/?text>/.test(t)) return 'markup'
  const ratio = t.length / Math.max(1, english.length)
  if (ratio < 0.4 || ratio > 3.5) return 'length'
  const a = numberSet(english)
  const b = numberSet(t)
  if (a.size !== b.size || [...a].some((n) => !b.has(n))) return 'numbers_changed'
  return null
}
