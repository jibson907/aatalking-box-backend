// Response guard (docs/architecture.md §4): every generated answer is checked in code before it is sent.
// Anything that cannot be tied to the retrieved evidence is removed; if nothing safe remains, the fixed
// "not found" text is used instead.

const CITATION = /\[(S\d+)\]/g

// Candidate-voice phrases the assistant must never use (it speaks about the candidates, not as them).
export const CANDIDATE_VOICE = [
  /\bmy (administration|government|presidency|running mate)\b/i,
  /\b(as your|as the) (president|vice[- ]president)\b/i,
  /\bvote for (me|us)\b/i,
  /\bwe (will|shall|promise|pledge)\b/i,
  /\bi (will|shall|promise|pledge) (to )?(build|create|end|fix|reduce|remove|restore|give|provide|fight|deliver)\b/i,
]

// Opinion or persuasion the assistant must not add.
export const PERSUASION = /\b(you should vote|vote (for )?(atiku|amaechi|adc)|the best (candidate|choice)|i (believe|think|feel) (that )?)/i

// Numbers worth checking: amounts, percentages, years, counts. Digits only (word numbers are rare in the evidence).
const NUMBER = /(?:₦|N|\$)?\d[\d,.]*(?:\s?(?:%|percent|per cent|million|billion|trillion|bn|m))?/gi
const digits = (s) => s.replace(/[^\d.]/g, '').replace(/^\.|\.$/g, '')

// Phase 8: spelled-out quantities ("thirty days", "two trillion naira", "ten percent") are checked like digits.
// Only before a unit or a multiplier, so "the two candidates" or "one of the plans" are left alone.
const UNITS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 }
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const NUM_WORD = `(?:${[...Object.keys(TENS), ...Object.keys(UNITS)].join('|')})`
const SPELLED = new RegExp(
  `\\b(${NUM_WORD})(?:[- ](${NUM_WORD}))?(?=\\s+(?:hundred|thousand|million|billion|trillion|days?|weeks?|months?|years?|percent|per cent|naira|dollars?|states?|local governments?|schools?|hospitals?|jobs?)\\b)`,
  'gi',
)
const wordValue = (w) => UNITS[w.toLowerCase()] ?? TENS[w.toLowerCase()] ?? 0

/** Rewrites spelled-out quantities as digits so they can be checked: "within thirty days" → "within 30 days". */
export const wordsToDigits = (text) => String(text ?? '').replace(SPELLED, (_, a, b) => String(wordValue(a) + (b ? wordValue(b) : 0)))

// Phase 7: each cited sentence is checked against what it cites.
// 1. Support: it must share at least one distinctive word with the cited items (catches a citation pinned to the
//    wrong source). Words every attribution uses (names, "campaign statement", months…) do not count.
const GENERIC = new Set(
  `atiku abubakar amaechi rotimi campaign council statement statements said says stated state states according also
  promise promises promised pledge pledges pledged propose proposes proposed proposal aims aim plan plans ticket manifesto party
  document documents available source sources will would shall could should which that this these those with from have
  been their they them there about into over under more than other such when where what while what's nigeria nigerian
  nigerians presidential candidate january february march april june july august september october november december
  does not specify specified details detail mention mentions government people country`.split(/\s+/),
)
const stem = (w) => w.replace(/(?:ies)$/, 'y').replace(/(?:ing|ed|es|s)$/, '')
const contentWords = (s) => new Set((String(s ?? '').toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !GENERIC.has(w)).map(stem))
// 2. Commitment level: "promised / pledged / guaranteed" only when a cited item is an explicit promise.
const PROMISE_WORD = /\b(promis(?:e|es|ed|ing)|pledg(?:e|es|ed|ing)|guarantee[sd]?|guaranteeing|vow(?:s|ed|ing)?)\b/i
const GUARANTEE = /\bguarant\w*/i
const NOT_GUARANTEED = /\b(not|never|cannot|no one can)\b[^.]{0,30}\bguarant|n['’]t\b[^.]{0,30}\bguarant/i
const NEGATION = /\b(not|no|never|without|nor)\b/i
// 3. Source type: a sentence citing only campaign statements must not present them as a manifesto.
const MANIFESTO_WORD = /\bmanifesto\b/i
const SOURCE_TYPE_REMARK = /\b(manifesto|campaign statements?|available documents are)\b/i
// 4. Statements of absence ("the documents do not mention…", "…is not specified").
const ABSENCE = /\b(?:do|does|did)\s+not\s+(?:contain|mention|specify|include|say|address|cover|provide|give)|\bnot\s+(?:specified|mentioned|stated|covered|included)\b|\bno\s+(?:information|details?|mention)\b/gi
// Claim verbs. "will"/"would" are not counted: "how the approaches would work … is not specified" claims nothing.
const CLAIM = /\b(?:promis|propos|pledg|aim|said|says|stated|states|plan|support|restor|build|expand|includ|end|creat|provid|introduc|reduc|increas|implement|establish)/i
// Natural wording of the same thing (owner request 2026-11-18): "The campaign hasn't said how it would be funded."
const GAP = /\b(?:has|have|did|does|do)(?:n['’]t| not)\s+(?:yet\s+)?(?:said|say|specified|specify|explained|explain|detailed|given|mentioned|stated|set out|announced|disclosed)\b/i
/** Only says something is missing, with no claim of its own ("He promised X but did not specify funding" has one). */
// "The provided documents…", "the available statements…" describe the material, not a claim (seen live 2026-11-19:
// "The provided documents do not mention Rotimi Amaechi." was kept because "provided" looked like "provide").
const MATERIAL = /\b(?:the\s+)?(?:provided|available|given|campaign'?s?|official)\s+(?:documents?|statements?|sources?|evidence|material)\b/gi
const absenceOnly = (raw) => {
  const s = raw.replace(MATERIAL, ' ')
  if (s.search(ABSENCE) >= 0 && !CLAIM.test(s.replace(ABSENCE, ' '))) return true
  const gap = s.search(GAP)
  return gap >= 0 && !CLAIM.test(s.slice(0, gap)) // a claim before "hasn't said" makes it a real point
}

/**
 * Did the visitor ask about details a source may not give (how, when, cost, funding…)? Only then may the answer
 * say "the campaign hasn't said…" (owner request 2026-11-18: no unprompted remarks about what is missing).
 */
export const wantsLongAnswer = (question) =>
  /\b(more detail|in detail|detailed|tell me more|explain (it |this |that )?(more|fully|in full)|elaborate|everything|full (answer|list|picture)|all (of )?(the|their) )/i.test(String(question ?? ''))

/** About 90 words normally; about 180 when the visitor asks for more. */
export const wordLimit = (question) => (wantsLongAnswer(question) ? 180 : 90)

export const asksForDetail = (question) =>
  /\b(how|when|costs?(?! of living)|fund|funds|funded|funding|financ\w*|pay|paid|money|budget|timeline|time ?frame|deadline|how much|how many|details?|specific\w*|exactly|who will)\b/i.test(String(question ?? ''))

// Campaign style (owner request 2026-11-19).
const OTHER_CANDIDATES = /\b(tinubu|shettima|apc|pdp|labour party|peter obi|obi|kwankwaso|nnpp|buhari|jonathan|obasanjo|opponents?|rival|the other (party|parties|candidates?))\b/i
const MENTIONS_MATERIAL = /\b(sources?|documents?|evidence|statements? (do|does|did)n['’]?t|the information (i|we) have|my (information|sources|data)|i (don['’]?t|do not) have|no (details?|information)|not (covered|mentioned|specified|stated)|(do|does|did)(n['’]t| not) (mention|say|specify|cover|include)|public records?|records? (show|say|indicate)|according to|reports? (say|show|indicate))\b/i
export const OLD_VOTE_LINE = /\bthumb ?print|\bADC box\b/i
// The campaign lines the agent may use; each at most once per conversation.
export const SLOGANS = {
  'help is on the way': /\bhelp (is|dey) (on the way|come|coming)\b/i,
  'north and south, one team': /\bnorth and south\b.*\bone team\b|\bone team, one nigeria\b/i,
  'coming to rescue nigeria': /\bcoming to rescue nigeria\b|\brescue nigeria\b/i,
  'unity and rescue ticket': /\bunity and rescue ticket\b/i,
}
/** The campaign lines in a text (keys of SLOGANS). */
export const slogansIn = (text) => Object.entries(SLOGANS).filter(([, re]) => re.test(String(text ?? ''))).map(([k]) => k)

// Phase 11: a sentence that starts with "He"/"His" can lose its referent when an earlier sentence is removed, or
// follow a sentence about the campaign council. When every item it cites is one candidate's own statement
// (class C = Atiku, D = Amaechi), the pronoun is replaced by the name. Nothing else is changed.
const CANDIDATE_FOR_CLASS = { C: 'Atiku Abubakar', D: 'Rotimi Amaechi' }
function nameTheSpeaker(sentence, cited) {
  const names = new Set(cited.map((e) => CANDIDATE_FOR_CLASS[e.sourceClass]))
  if (names.size !== 1 || names.has(undefined)) return sentence
  const [name] = names
  return sentence.replace(/^He\b/, name).replace(/^His\b/, `${name}'s`)
}

const sentences = (text) => text.match(/[^.!?]+[.!?]*(?:\s*(?:\[S\d+\])+)?\s*/g) ?? [text]

/**
 * @param {string} raw model output
 * @param {Array<{id,text}>} evidence retrieved evidence
 * @param {{ language?: string }} [options] word-overlap support check runs for English answers only
 * @returns {{ ok: boolean, text?: string, citedIds: string[], issues: string[] }}
 */
export function guardResponse(raw, evidence, { language = 'en', detailAsked = false, maxWords = Infinity, campaign = false, usedSlogans = [] } = {}) {
  const checkSupport = language === 'en'
  const issues = []
  const text = String(raw ?? '').trim()
  if (!text || /\bNO_EVIDENCE\b/.test(text)) return { ok: false, citedIds: [], issues: ['no_evidence'] }

  if (CANDIDATE_VOICE.some((re) => re.test(text))) return { ok: false, citedIds: [], issues: ['candidate_voice'] }
  // Campaign style (owner request 2026-11-19) allows calls to vote; the neutral style refuses persuasion.
  if (!campaign && PERSUASION.test(text)) return { ok: false, citedIds: [], issues: ['persuasion'] }
  if (campaign) detailAsked = false // never talk about what is missing, whatever was asked
  let sloganInAnswer = false

  const byId = new Map(evidence.map((e) => [e.id, e]))
  const evidenceDigits = new Set()
  for (const e of evidence) {
    for (const n of wordsToDigits(e.text).match(NUMBER) ?? []) evidenceDigits.add(digits(n))
    // The source's own date and page may be quoted in the attribution ("on 25 August 2026", "page 14").
    for (const part of String(e.publicationDate ?? '').split('-').filter(Boolean)) evidenceDigits.add(part).add(String(Number(part)))
    for (const n of String(e.page ?? '').match(/\d+/g) ?? []) evidenceDigits.add(n)
  }

  const kept = []
  for (const sentence of sentences(text)) {
    const ids = [...sentence.matchAll(CITATION)].map((m) => m[1])
    const valid = ids.filter((id) => byId.has(id))
    if (ids.length && valid.length < ids.length) issues.push('unknown_citation')
    // Every number in a sentence must appear in the evidence, otherwise the sentence is dropped.
    const plain = sentence.replace(CITATION, '')
    if (campaign) {
      // Owner request 2026-11-19: never attack or name other candidates; never talk about sources or missing
      // information; never repeat a campaign line already used in this chat.
      if (OTHER_CANDIDATES.test(plain)) {
        issues.push('other_candidate')
        continue
      }
      // The old "thumbprint inside the ADC box" ending is replaced by the closing line (owner request 2026-11-19).
      if (OLD_VOTE_LINE.test(plain)) {
        issues.push('old_closing')
        continue
      }
      if (MENTIONS_MATERIAL.test(plain) || absenceOnly(plain)) {
        issues.push('mentions_material')
        continue
      }
      // At most one campaign line per answer, and never one already used in this conversation.
      const lines = slogansIn(plain)
      if (lines.length && (sloganInAnswer || lines.some((s) => usedSlogans.includes(s)))) {
        issues.push('repeated_slogan')
        continue
      }
      if (lines.length) sloganInAnswer = true
    }
    const unsupported = (wordsToDigits(plain).match(NUMBER) ?? []).map(digits).filter((d) => d && !evidenceDigits.has(d))
    if (unsupported.length) {
      issues.push('unsupported_number')
      continue
    }
    if (!valid.length) {
      // Short linking sentences without facts may stay; factual sentences need a citation.
      if (/\d/.test(plain) || plain.split(/\s+/).length > 12) {
        issues.push('uncited_sentence')
        continue
      }
      // Phase 11: the note on the type of source is added in code; the model's own version is removed.
      if (SOURCE_TYPE_REMARK.test(plain)) {
        issues.push('source_type_remark')
        continue
      }
    } else {
      const cited = valid.map((id) => byId.get(id))
      // Word overlap only works when answer and evidence share a language (English evidence for now; Phase 8).
      // A sentence that only says what the source does NOT give ("hasn't said how it would be funded") cannot share
      // words with it; when the visitor asked for that detail, it is exempt from this check (all others still apply).
      if (checkSupport && !(detailAsked && absenceOnly(plain))) {
        const said = contentWords(plain)
        const supported = cited.some((e) => {
          const words = contentWords(`${e.text} ${e.section ?? ''} ${e.title ?? ''}`)
          return [...said].some((w) => words.has(w))
        })
        if (said.size && !supported) {
          issues.push('unsupported_citation')
          continue
        }
      }
      const levels = cited.map((e) => e.commitmentType).filter(Boolean)
      if (PROMISE_WORD.test(plain) && !NEGATION.test(plain) && levels.length === cited.length && !levels.includes('explicit_promise')) {
        issues.push('upgraded_commitment')
        continue
      }
      // "Guarantee" (any form) only when a cited source itself says so, whatever its recorded commitment level
      // (found 2026-11-19: "guaranteeing that no child is barred" for a statement of an aim).
      // Only a negation BEFORE the word exempts it ("has not guaranteed"); "guaranteeing that no child…" does not.
      if (GUARANTEE.test(plain) && !NOT_GUARANTEED.test(plain) && !cited.some((e) => GUARANTEE.test(e.text ?? ''))) {
        issues.push('upgraded_commitment')
        continue
      }
      if (MANIFESTO_WORD.test(plain) && !NEGATION.test(plain) && cited.every((e) => ['C', 'D'].includes(e.sourceClass))) {
        issues.push('manifesto_mislabel')
        continue
      }
    }
    kept.push({ text: nameTheSpeaker(plain.replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim(), valid.map((id) => byId.get(id))), ids: valid })
  }

  // Sentences that only say something is NOT in the sources:
  // - the visitor asked about such a detail (detailAsked): they may answer it ("The campaign hasn't said how the
  //   subsidy would be paid for"), citing the statements it refers to;
  // - otherwise they are removed when the answer has real points, and add no sources; an answer made only of
  //   them gets the fixed "not covered" text.
  // Owner request (2026-11-18): spoken answers stay short. Whole sentences are kept up to about maxWords (the first
  // always stays); the sources then come only from the sentences that remain.
  let words = 0
  const fitted = kept.filter((k, i) => {
    const n = k.text.split(/\s+/).filter(Boolean).length
    if (i > 0 && words + n > maxWords) return false
    words += n
    return true
  })
  if (fitted.length < kept.length) issues.push('shortened')
  kept.length = 0
  kept.push(...fitted)

  const points = kept.filter((k) => !absenceOnly(k.text))
  const gaps = kept.filter((k) => absenceOnly(k.text))
  const pointIds = [...new Set(points.flatMap((k) => k.ids))]
  if (detailAsked) {
    const ids = [...new Set(kept.flatMap((k) => k.ids))]
    if (!ids.length) return { ok: false, citedIds: [], issues: [...issues, 'no_valid_citation'] }
    return { ok: true, text: kept.map((k) => k.text).filter(Boolean).join(' '), citedIds: pointIds.length ? pointIds : ids, issues }
  }
  if (!pointIds.length) {
    return { ok: false, citedIds: [], issues: [...issues, gaps.some((k) => k.ids.length) ? 'only_absence' : 'no_valid_citation'] }
  }
  if (gaps.length) issues.push('unrequested_gap')
  return { ok: true, text: points.map((k) => k.text).filter(Boolean).join(' '), citedIds: pointIds, issues }
}
