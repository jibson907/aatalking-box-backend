// The answering pipeline (docs/architecture.md §4):
//   scope guard → retrieve approved A–D evidence → Gemini → response guard → answer with sources.
// Fixed texts are used for greetings, identity, off-topic, harmful and not-found cases, and when the AI fails.

import { scopeGuard, CLASSIFIER_INSTRUCTION, CLASSIFIER_SCHEMA } from './scopeGuard.js'
import { systemInstruction, campaignInstruction, buildContents, translationInstruction } from './prompt.js'
import { asksForDetail, guardResponse, slogansIn, wantsLongAnswer, wordLimit, wordsToDigits } from './responseGuard.js'
import { fixedText } from './fixedTexts.js'
import { createProfileAnswerer, loadOfflineProfiles } from './profile.js'
import { createCampaignBrief } from './campaignBrief.js'

const FIXED_FOR_SCOPE = { off_topic: 'offTopic', harmful: 'harmful', greeting: 'welcome', identity: 'identity' }
const CAMPAIGN_FIXED = { ...FIXED_FOR_SCOPE, off_topic: 'offTopicCampaign', greeting: 'welcomeCampaign' }
const API_SCOPE = { off_topic: 'off_topic', harmful: 'off_topic', greeting: 'in_scope', identity: 'in_scope' }

/**
 * "Is there a joint manifesto?" is answered transparently from what is actually approved (owner request
 * 2026-11-18): `sources` = { joint, party } (class A / class B documents approved). Updates itself when a joint
 * manifesto is approved.
 */
export function manifestoStatusKey({ joint = false, party = false } = {}) {
  if (joint) return 'manifestoStatusJoint'
  return party ? 'manifestoStatusParty' : 'manifestoStatusNone'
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
export function createAnswerer({ gemini, retrieve, logger, profile = createProfileAnswerer({ gemini, logger }), sourceStatus = async () => ({ joint: false, party: false }), style = 'neutral', brief = null, prefetch = null }) {
  const campaign = style === 'campaign'
  const campaignBrief = campaign ? (brief ?? createCampaignBrief()) : null
  const classifyWith = (ctx) => (q) => gemini.classify(q, { instruction: CLASSIFIER_INSTRUCTION, schema: CLASSIFIER_SCHEMA, signal: ctx.signal, trace: ctx.trace })

  /** Translates a checked English answer; null if the translation fails or does not pass checkTranslation. */
  async function translated(text, language, ctx = {}) {
    try {
      const r = await gemini.translate({ systemInstruction: translationInstruction(language), text, signal: ctx.signal, trace: ctx.trace })
      const problem = checkTranslation(text, r.text, language)
      if (!problem) return r.text.trim()
      logger?.warn({ problem, language }, 'translation rejected; answering in English')
    } catch (err) {
      logger?.error({ err: { name: err.name, code: err.code, status: err.status }, language }, 'translation failed; answering in English')
    }
    return null
  }

  /**
   * signal: the answer deadline (the route cancels everything when it passes). trace: receives one record per model
   * call (which model answered, time to first word, total time, attempts). onText: receives the visible answer so
   * far while it is being written; only text that has passed the response guard is ever passed on.
   */
  /**
   * Owner request 2026-11-19: in the campaign style EVERY answer ends with the closing line, in the visitor's
   * language, added here so it is never missed (and never twice: one the model wrote is removed first). Not after a
   * refusal of a harmful question, and not after the "busy" message.
   */
  return async function answerQuestion(args) {
    const r = await answerCore(args)
    if (!campaign || NO_CLOSING.has(r.reason)) return r
    return { ...r, answer: withClosing(r.answer, r.language ?? 'en') }
  }

  async function answerCore({ question, language = 'en', topic = null, history = [], signal = null, trace = null, onText = null }) {
    const ctx = { signal, trace, onText: null }
    // Speed (2026-11-29): an English question is searched with its own words, so its embedding can start now,
    // alongside the classifier; the search then reuses it.
    if (prefetch && language === 'en') prefetch(retrievalQuery(question, history))
    const guard = await scopeGuard(question, { classify: classifyWith(ctx), topicHint: topic })
    // Campaign style: a question that plainly matches a plan topic ("My pikin no fit pay school fees") is in scope
    // even if the AI classifier said off-topic (found 2026-11-19). Off-topic decisions made by the fixed rules stay.
    if (campaign && guard.scope === 'off_topic' && guard.by === 'classifier' && campaignBrief.select(`${guard.english ?? ''} ${question}`).length) {
      guard.scope = 'in_scope'
      guard.topic = topic ?? null
    }
    // Phase 8: the answer language is the selected one, or the language the visitor wrote in (D54).
    const answerLanguage = chooseLanguage(language, guard.language)
    const fixed = (key, scope, extra = {}) => ({ answer: fixedText(key, answerLanguage), scope, grounded: false, sources: [], language: answerLanguage, ...extra })
    const busy = () => fixed('busy', 'in_scope', { reason: 'all_models_failed' })
    const fixedKey = (campaign ? CAMPAIGN_FIXED : FIXED_FOR_SCOPE)[guard.scope]
    if (fixedKey) {
      const r = fixed(fixedKey, API_SCOPE[guard.scope], { reason: guard.scope })
      // Campaign style: the AI disclosure starts every conversation (the welcome and identity texts already include it).
      const disclose = campaign && ['off_topic', 'harmful'].includes(guard.scope) && !history.some((m) => m.role === 'assistant')
      return disclose ? { ...r, answer: `${fixedText('campaignIntro', answerLanguage)} ${r.answer}` } : r
    }
    if (guard.scope === 'manifesto_status') {
      const status = await sourceStatus().catch(() => ({ joint: false, party: false }))
      return fixed(manifestoStatusKey(status), 'in_scope', { reason: 'manifesto_status' })
    }

    // The answer is written and checked in English, against English evidence (D55); a question in another
    // language is searched and answered through the classifier's English rendering of it.
    const englishQuestion = guard.language && guard.language !== 'en' && guard.english ? guard.english : question
    if (answerLanguage === 'en' && onText) ctx.onText = liveText(onText)

    // Campaign style settings (owner request 2026-11-19).
    const usedSlogans = [...new Set(history.filter((m) => m.role === 'assistant').flatMap((m) => slogansIn(m.text)))]
    const options = { campaign: true, usedSlogans, maxWords: wantsLongAnswer(englishQuestion) ? 160 : 80 }
    const intro = !history.some((m) => m.role === 'assistant') // AI disclosure at the start of each conversation
    // Owner request 2026-11-23: questions about the candidates or the ticket describe BOTH men.
    const aboutCandidates = campaign && (guard.scope === 'profile' || (ABOUT_TICKET.test(`${englishQuestion} ${question}`) && !campaignBrief.select(`${englishQuestion} ${question}`).length))

    // Campaign style: questions about the candidates are answered in the campaign voice from their verified public
    // record (plus any related approved statements), under 80 words. The full profile answer below is the fallback.
    if (campaign && guard.scope === 'profile') {
      const related = (await retrieve(retrievalQuery(englishQuestion, history), {})).filter((e) => ['A', 'B', 'C', 'D'].includes(e.sourceClass)).slice(0, 4)
      const ev = withBackground(tag([...related, ...campaignBrief.select(`${englishQuestion} ${question}`, { topic: guard.topic })]))
      let r = await generate({ instruction: campaignInstruction('en', { usedSlogans }), evidence: ev, question: englishQuestion, history, options, ctx, before: [intro && 'campaignIntro'] })
      if (r.blocked) r = await generate({ instruction: systemInstruction('en'), evidence: ev, question: englishQuestion, history, options, ctx, before: [intro && 'campaignIntro'] })
      if (r.busy) return busy()
      if (!r.error && r.checked.ok) return finish({ checked: withBothCandidates(r.checked, ev), evidence: ev, answerLanguage, intro, reason: 'background', ctx })
    }

    // Owner request (2026-11-16): background on the two candidates, from public sources, never "couldn't find".
    if (guard.scope === 'profile') {
      const p = await profile({ question: englishQuestion })
      let text = p.text
      let outLanguage = 'en'
      if (answerLanguage !== 'en') {
        const t = await translated(p.text, answerLanguage, ctx)
        if (t) (text = t), (outLanguage = answerLanguage)
      }
      return {
        answer: [campaign && !history.some((m) => m.role === 'assistant') ? fixedText('campaignIntro', outLanguage) : null, fixedText(campaign ? 'campaignBackgroundLead' : 'provenanceBackground', outLanguage), text].filter(Boolean).join(' '),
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
    let evidence = found.filter((e) => ['A', 'B', 'C', 'D'].includes(e.sourceClass)).slice(0, 6).map((e, i) => ({ ...e, id: `S${i + 1}` }))

    if (!campaign) {
      if (!evidence.length) return fixed('notFound', 'not_found', { reason: 'no_evidence' })
      const r = await generate({ instruction: systemInstruction('en'), evidence, question: englishQuestion, history, options: { detailAsked: asksForDetail(englishQuestion), maxWords: wordLimit(englishQuestion) }, ctx })
      if (r.error) return busy()
      if (!r.checked.ok) return fixed('notFound', 'not_found', { reason: r.checked.issues.at(-1) })
      return finish({ checked: r.checked, evidence, answerLanguage, ctx })
    }

    // Owner request (2026-11-19): campaign style. Same evidence and checks; proud campaign voice; the candidates'
    // verified public record is citable background; questions the plan doesn't cover pivot to a real promise.
    // Owner request 2026-11-19: the campaign brief's matching topics join the approved evidence (citable, checked).
    evidence = tag([...evidence, ...campaignBrief.select(`${englishQuestion} ${question}`, { topic: guard.topic })])
    if (evidence.length) {
      evidence = withBackground(evidence)
      let r = await generate({ instruction: campaignInstruction('en', { usedSlogans }), evidence, question: englishQuestion, history, options, ctx, before: [intro && 'campaignIntro'] })
      // Gemini's safety filter is set to its strictest level and blocks some campaign-voice answers (mostly about
      // security). Then retry once in the calm factual register, still checked by the campaign guard.
      if (r.blocked) r = await generate({ instruction: systemInstruction('en'), evidence, question: englishQuestion, history, options, ctx, before: [intro && 'campaignIntro'] })
      if (r.error) return busy()
      if (r.checked.ok) return finish({ checked: aboutCandidates ? withBothCandidates(r.checked, evidence) : r.checked, evidence, answerLanguage, intro, ctx })
    }
    // Not covered (or nothing safe was left): answer positively with one promise from the ticket's top priorities.
    const pivotFound = await retrieve(PIVOT_QUERY, {})
    const pivotEvidence = withBackground(tag([...pivotFound.filter((e) => ['A', 'B', 'C', 'D'].includes(e.sourceClass)).slice(0, 4), ...campaignBrief.priorities()]))
    const p = await generate({ instruction: campaignInstruction('en', { pivot: true, usedSlogans }), evidence: pivotEvidence, question: englishQuestion, history, options: { ...options, maxWords: 55 }, ctx, before: [intro && 'campaignIntro', 'campaignPivotLead'] })
    if (p.busy) return busy()
    if (!p.error && p.checked.ok) return finish({ checked: p.checked, evidence: pivotEvidence, answerLanguage, intro, lead: 'campaignPivotLead', reason: 'pivot', ctx })
    const t = fixed('notFoundCampaign', 'not_found', { reason: 'not_covered' })
    return intro ? { ...t, answer: `${fixedText('campaignIntro', answerLanguage)} ${t.answer}` } : t
  }

  /**
   * One model call (main model, or a backup through the model router) plus the response guard. While the model
   * writes, each completed sentence is checked and only the checked text is shown (ctx.onText), after the fixed
   * texts in `before` (AI disclosure, pivot lead).
   */
  async function generate({ instruction, evidence, question, history, options, ctx = {}, before = [] }) {
    let raw
    const prefix = before.filter(Boolean).map((k) => fixedText(k, 'en'))
    const onRaw = ctx.onText
      ? (text) => {
          const complete = stripClosing(completeSentences(text))
          if (!complete) return
          const partial = guardResponse(complete, evidence, { language: 'en', ...options })
          if (partial.ok) ctx.onText([...prefix, partial.text].join(' '))
        }
      : undefined
    try {
      raw = await gemini.answer({ systemInstruction: instruction, contents: buildContents({ question, evidence, history }), signal: ctx.signal, trace: ctx.trace, onText: onRaw })
    } catch (err) {
      logger?.error({ err: { name: err.name, code: err.code, status: err.status } }, 'AI answer failed')
      return { error: true, busy: true }
    }
    const checked = guardResponse(options.campaign ? stripClosing(raw.text) : raw.text, evidence, { language: 'en', ...options })
    if (checked.issues.length) logger?.warn({ issues: checked.issues, finishReason: raw.finishReason, safety: raw.safety }, 'response guard adjusted the answer')
    return { checked, blocked: raw.finishReason === 'SAFETY' }
  }

  /** Translation (if needed), optional fixed lead and AI disclosure, and the sources of what was cited. */
  async function finish({ checked, evidence, answerLanguage, intro = false, lead = null, reason = 'answered', ctx = {} }) {
    // Translate only what passed the guard. If that fails, the checked English answer is better than none.
    let text = checked.text
    let outLanguage = 'en'
    if (answerLanguage !== 'en') {
      const t = await translated(checked.text, answerLanguage, ctx)
      if (t) (text = t), (outLanguage = answerLanguage)
    }
    const parts = [intro ? fixedText('campaignIntro', outLanguage) : null, lead ? fixedText(lead, outLanguage) : null, text]
    const cited = evidence.filter((e) => checked.citedIds.includes(e.id))
    return {
      answer: parts.filter(Boolean).join(' '),
      scope: 'in_scope',
      grounded: true,
      sources: [...new Map(cited.flatMap((e) => (['BG', 'CB'].includes(e.sourceClass) ? e.publicSources : [toSource(e)])).map((s) => [`${s.title}|${s.url}`, s])).values()],
      language: outLanguage,
      reason: outLanguage === answerLanguage ? reason : `${reason}_in_english`,
    }
  }
}

// "Tell me about the ticket", "Who are they?", "their record"… (a plan topic such as schools or roads is answered as a plan).
const ABOUT_TICKET = /\b(ticket|candidates?|atiku (and|&) amaechi|who (is|are)|their (record|background|achievements?|experience)|about (them|atiku|amaechi))\b/i
// Facts from the candidates' public record (backend/src/answers/candidate-profiles.json), word for word.
const ATIKU_RECORD = 'Atiku Abubakar served two terms as Vice President of Nigeria, from 1999 to 2007.'
const AMAECHI_RECORD = 'Rotimi Amaechi served as Governor of Rivers State and as Minister of Transportation.'

/**
 * Owner request 2026-11-23: an answer about the candidates or the ticket describes BOTH men. When the checked answer
 * leaves out Atiku's vice presidency or Amaechi altogether, the missing fact is added after the description (before a
 * closing question or campaign line), from
 * the public record (which is then listed among the sources).
 */
export function withBothCandidates(checked, evidence) {
  const record = evidence.find((e) => e.sourceClass === 'BG')
  if (!record) return checked
  const missing = [!/vice president/i.test(checked.text) && ATIKU_RECORD, !/amaechi/i.test(checked.text) && AMAECHI_RECORD].filter(Boolean)
  if (!missing.length) return checked
  const sentences = checked.text.split(/(?<=[.!?])\s+/).filter(Boolean)
  // Closing sentences (questions to the voter, campaign lines, short cheers) stay at the end.
  let end = sentences.length
  while (end > 1 && (/\?$/.test(sentences[end - 1]) || slogansIn(sentences[end - 1]).length || /!$/.test(sentences[end - 1]) && sentences[end - 1].split(/\s+/).length <= 8)) end--
  const text = [...sentences.slice(0, end), ...missing, ...sentences.slice(end)].join(' ')
  return { ...checked, text, citedIds: [...new Set([...checked.citedIds, record.id])] }
}

/** Evidence ids S1..Sn in order. */
const tag = (items) => items.map((e, i) => ({ ...e, id: `S${i + 1}` }))

// No closing line after a refusal of a harmful question or the "busy" message.
const NO_CLOSING = new Set(['harmful', 'all_models_failed', 'deadline'])
// A sentence that is a vote call for the election date, in any of the five languages.
const CLOSING_SENTENCE = /(vote|dìbò|dibo|zaɓi|zabi|votu|vootu|tozie|ticket|tikiti|tiketi|tíkẹ́ẹ̀tì)[^.!?]*\b2027\b|\b2027\b[^.!?]*(vote|dìbò|zaɓi|votu|vootu)/i

/** Removes any vote-call sentence for the election date (the code adds the one closing line itself). */
export function stripClosing(text) {
  const parts = String(text ?? '').split(/(?<=[.!?])\s+/)
  return parts.filter((s) => !CLOSING_SENTENCE.test(s.replace(/\[S\d+\]/g, ''))).join(' ').trim()
}

/** The answer followed by the closing line in its language, exactly once. */
export function withClosing(text, language = 'en') {
  const body = stripClosing(text)
  return [body, fixedText('closingLine', language)].filter(Boolean).join(' ')
}

/** The text up to the last complete sentence (with its citations), or '' while the first sentence is unfinished. */
export function completeSentences(text) {
  const s = String(text ?? '')
  let end = -1
  for (const m of s.matchAll(/[.!?](?:["'”’)]*)(?:\s*\[S\d+\])*(?=\s+\S)/g)) end = m.index + m[0].length
  return end > 0 ? s.slice(0, end) : ''
}

/** Passes on the visible text only when it grows (never re-sends, never shrinks what is already shown). */
function liveText(onText) {
  let shown = ''
  return (text) => {
    if (text.length > shown.length && text.startsWith(shown)) {
      shown = text
      onText(text)
    }
  }
}

/** Search used when a question isn't covered: the ticket's top priorities. */
const PIVOT_QUERY = 'Atiku and Amaechi main commitments: security, end insecurity, fuel subsidy and the cost of living, young people, jobs and finance'

let BACKGROUND = null
/**
 * The candidates' verified public record (backend/src/answers/candidate-profiles.json) as one citable evidence item,
 * so the campaign style can mention Amaechi's experience and still pass every check. Cited → listed as public sources.
 */
function withBackground(evidence) {
  if (!BACKGROUND) {
    const p = loadOfflineProfiles()
    BACKGROUND = {
      sourceClass: 'BG', statementType: 'background', refType: 'Background', refId: null,
      title: 'Public record of the candidates (background, not a policy promise)',
      text: `${p.history.text} ${p.achievements.text}`,
      publicSources: [...new Map([...p.history.sources, ...p.achievements.sources].map((s) => [s.url, s])).values()].map((s) => ({
        statementType: null, label: 'Public source', channel: s.channel ?? null, title: s.title, issuingOrganisation: null,
        sourceClass: null, section: null, page: null, publicationDate: null, url: s.url, refType: 'Web', refId: null,
      })),
    }
  }
  return [...evidence, { ...BACKGROUND, id: `S${evidence.length + 1}` }]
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
export function checkTranslation(englishText, translation, language = null) {
  const english = wordsToDigits(englishText)
  const t = String(translation ?? '').trim()
  if (!t) return 'empty'
  if (/\[S\d+\]|NO_EVIDENCE|<\/?text>/.test(t)) return 'markup'
  const ratio = t.length / Math.max(1, english.length)
  if (ratio < 0.4 || ratio > 3.5) return 'length'
  const a = numberSet(english)
  const b = numberSet(t)
  if (a.size !== b.size || [...a].some((n) => !b.has(n))) return 'numbers_changed'
  // Pidgin: a translation with more negations than the English may have reversed a statement (found 2026-11-19:
  // "Amaechi oversaw the rail lines" became "E no be say e dey oversee…"). The checked English is used instead.
  if (language === 'pcm' && count(PCM_NEGATION, t) > count(EN_NEGATION, english)) return 'negation_added'
  return null
}
const EN_NEGATION = /\b(no|not|never|none|nobody|nothing|cannot|without)\b|n['’]t\b/gi
const PCM_NEGATION = /\b(no|not|never|neva|nobody|nothing|without)\b/gi
const count = (re, text) => (String(text).match(re) ?? []).length
