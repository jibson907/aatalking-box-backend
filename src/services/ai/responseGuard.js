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
const PROMISE_WORD = /\b(promis(?:e|es|ed|ing)|pledg(?:e|es|ed|ing)|guarantee[sd]?|vow(?:s|ed)?)\b/i
const NEGATION = /\b(not|no|never|without|nor)\b/i
// 3. Source type: a sentence citing only campaign statements must not present them as a manifesto.
const MANIFESTO_WORD = /\bmanifesto\b/i
const SOURCE_TYPE_REMARK = /\b(manifesto|campaign statements?|available documents are)\b/i
// 4. Statements of absence ("the documents do not mention…", "…is not specified").
const ABSENCE = /\b(?:do|does|did)\s+not\s+(?:contain|mention|specify|include|say|address|cover|provide|give)|\bnot\s+(?:specified|mentioned|stated|covered|included)\b|\bno\s+(?:information|details?|mention)\b/gi
const CLAIM = /\b(?:promis|propos|pledg|aim|said|says|stated|states|plan|will|would|support|restor|build|expand|includ)/i
/** Only says something is missing, with no claim of its own ("He promised X but did not specify funding" has one). */
const absenceOnly = (s) => s.search(ABSENCE) >= 0 && !CLAIM.test(s.replace(ABSENCE, ' '))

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
export function guardResponse(raw, evidence, { language = 'en' } = {}) {
  const checkSupport = language === 'en'
  const issues = []
  const text = String(raw ?? '').trim()
  if (!text || /\bNO_EVIDENCE\b/.test(text)) return { ok: false, citedIds: [], issues: ['no_evidence'] }

  if (CANDIDATE_VOICE.some((re) => re.test(text))) return { ok: false, citedIds: [], issues: ['candidate_voice'] }
  if (PERSUASION.test(text)) return { ok: false, citedIds: [], issues: ['persuasion'] }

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
      if (checkSupport) {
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
      if (MANIFESTO_WORD.test(plain) && !NEGATION.test(plain) && cited.every((e) => ['C', 'D'].includes(e.sourceClass))) {
        issues.push('manifesto_mislabel')
        continue
      }
    }
    kept.push({ text: nameTheSpeaker(plain.replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim(), valid.map((id) => byId.get(id))), ids: valid })
  }

  // A sentence that only says something is NOT in the documents does not make its citations sources of the answer;
  // an answer made only of such sentences gets the fixed "couldn't find a verified commitment" text instead.
  const citedIds = [...new Set(kept.filter((k) => !absenceOnly(k.text)).flatMap((k) => k.ids))]
  if (!citedIds.length) {
    const onlyAbsence = kept.some((k) => k.ids.length)
    return { ok: false, citedIds: [], issues: [...issues, onlyAbsence ? 'only_absence' : 'no_valid_citation'] }
  }
  return { ok: true, text: kept.map((k) => k.text).filter(Boolean).join(' '), citedIds, issues }
}
