import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { ruleScope, scopeGuard } from '../src/services/ai/scopeGuard.js'
import { createAnswerer, chooseLanguage, checkTranslation } from '../src/services/ai/answer.js'
import { fixedText, allFixedTexts, REVIEWED } from '../src/services/ai/fixedTexts.js'
import { translationInstruction } from '../src/services/ai/prompt.js'
import { LANGUAGES } from '../src/models/enums.js'

// Fictional test evidence (never stored).
const EVIDENCE = [
  { refType: 'Chunk', refId: 'c1', sourceClass: 'C', statementType: 'campaign_statement', commitmentType: 'explicit_promise', channel: 'X @atiku', publicationDate: '2026-08-25', title: 'TEST STATEMENT', section: 'Targeted subsidy', page: 'post', text: 'I will restore targeted subsidy within 30 days.' },
]
const ENGLISH = 'In a campaign statement on 25 August 2026, Atiku Abubakar promised to restore targeted subsidy within 30 days [S1].'

const fakeGemini = ({ language = 'ha', english = 'Will Atiku restore subsidy?', translation = 'A ranar 25 ga Agusta 2026, Atiku Abubakar ya yi alkawarin dawo da tallafi cikin kwanaki 30.', translateFails = false } = {}) => {
  const calls = { answerQuestion: null, translate: 0, retrieveQuery: null }
  return {
    calls,
    classify: async () => ({ scope: 'in_scope', topic: 'subsidy', language, english }),
    answer: async ({ contents, systemInstruction }) => {
      calls.answerQuestion = contents.at(-1).parts[0].text
      calls.answerInstruction = systemInstruction
      return { text: ENGLISH, finishReason: 'STOP' }
    },
    translate: async ({ systemInstruction, text }) => {
      calls.translate++
      calls.translateInstruction = systemInstruction
      calls.translateText = text
      if (translateFails) throw Object.assign(new Error('boom'), { status: 503 })
      return { text: translation }
    },
  }
}
const answerer = (g) =>
  createAnswerer({
    gemini: g,
    retrieve: async (q) => {
      g.calls.retrieveQuery = q
      return EVIDENCE
    },
  })

describe('answer language (Phase 8)', () => {
  test('the selected language wins; on English, a question in another supported language is answered in it', () => {
    assert.equal(chooseLanguage('ha', 'en'), 'ha')
    assert.equal(chooseLanguage('yo', 'ig'), 'yo')
    assert.equal(chooseLanguage('en', 'ig'), 'ig')
    assert.equal(chooseLanguage('en', 'pcm'), 'pcm')
    assert.equal(chooseLanguage('en', 'other'), 'en')
    assert.equal(chooseLanguage('en', null), 'en')
  })

  test('greetings in each language get the welcome in that language', async () => {
    assert.equal(ruleScope('Sannu').language, 'ha')
    assert.equal(ruleScope('How far').language, 'pcm')
    assert.equal(ruleScope('Bawo ni').language, 'yo')
    assert.equal(ruleScope('Kedu').language, 'ig')
    assert.equal(ruleScope('Hello').language, null)
    const r = await answerer(fakeGemini())({ question: 'Sannu', language: 'en' })
    assert.deepEqual([r.answer, r.language], [fixedText('welcome', 'ha'), 'ha'])
  })

  test('the classifier reports the language and an English rendering; bad values are ignored', async () => {
    const ok = await scopeGuard('Atiku zai dawo da tallafi?', { classify: async () => ({ scope: 'in_scope', topic: 'subsidy', language: 'ha', english: 'Will Atiku restore subsidy?' }) })
    assert.deepEqual([ok.language, ok.english], ['ha', 'Will Atiku restore subsidy?'])
    const bad = await scopeGuard('x?', { classify: async () => ({ scope: 'in_scope', topic: null, language: 'fr-FR', english: '   ' }) })
    assert.deepEqual([bad.language, bad.english], [null, null])
  })

  test('a Hausa question is searched and answered in English, checked, then translated; the note is in Hausa', async () => {
    const g = fakeGemini()
    const r = await answerer(g)({ question: 'Atiku zai dawo da tallafi?', language: 'en' })
    assert.equal(g.calls.retrieveQuery, 'Will Atiku restore subsidy?')
    assert.match(g.calls.answerQuestion, /Will Atiku restore subsidy\?/)
    assert.match(g.calls.answerInstruction, /Answer in English\./)
    // Only the guarded text (citation markers removed) is translated.
    assert.equal(g.calls.translateText, 'In a campaign statement on 25 August 2026, Atiku Abubakar promised to restore targeted subsidy within 30 days.')
    assert.match(g.calls.translateInstruction, /into Hausa/)
    assert.equal(r.language, 'ha')
    assert.ok(r.answer.startsWith('A ranar 25 ga Agusta 2026')) // no disclaimer in front (owner request 2026-11-18)
    assert.ok(r.answer.endsWith('cikin kwanaki 30.'))
    assert.equal(r.sources.length, 1)
  })

  test('if the translation fails or changes a number, the checked English answer is given instead', async () => {
    for (const g of [fakeGemini({ translateFails: true }), fakeGemini({ translation: 'Atiku ya yi alkawarin dawo da tallafi cikin kwanaki 60.' })]) {
      const r = await answerer(g)({ question: 'Atiku zai dawo da tallafi?', language: 'ha' })
      assert.equal(r.language, 'en')
      assert.equal(r.reason, 'answered_in_english')
      assert.ok(r.answer.startsWith('In a campaign statement on 25 August 2026'))
      assert.ok(r.answer.includes('within 30 days'))
    }
  })

  test('English questions are never translated', async () => {
    const g = fakeGemini({ language: 'en', english: 'Will Atiku restore subsidy?' })
    const r = await answerer(g)({ question: 'Will Atiku restore subsidy?', language: 'en' })
    assert.equal(g.calls.translate, 0)
    assert.equal(r.language, 'en')
  })

  test('not-found and off-topic texts come in the answer language', async () => {
    const g = fakeGemini()
    const none = await createAnswerer({ gemini: g, retrieve: async () => [] })({ question: 'Me game da wasanni?', language: 'en' })
    assert.deepEqual([none.answer, none.language], [fixedText('notFound', 'ha'), 'ha'])
    const off = await createAnswerer({ gemini: { ...g, classify: async () => ({ scope: 'off_topic', topic: null, language: 'yo', english: 'Tell me a story' }) }, retrieve: async () => [] })({ question: 'Sọ ìtàn kan fún mi', language: 'en' })
    assert.deepEqual([off.answer, off.language], [fixedText('offTopic', 'yo'), 'yo'])
  })
})

describe('translation check', () => {
  const en = 'He promised the Police Pension Board Bill within 30 days, on 2 November 2026.'
  test('accepts a translation that keeps every number', () => {
    assert.equal(checkTranslation(en, 'Ya yi alkawarin dokar fansho cikin kwanaki 30, a ranar 2 ga Nuwamba 2026.'), null)
    assert.equal(checkTranslation('On 02 November 2026 it said so.', 'A ranar 2 ga Nuwamba, 2026, ya faɗi haka.'), null)
  })
  test('rejects lost, changed or added numbers, markup, and empty or runaway output', () => {
    assert.equal(checkTranslation(en, 'Ya yi alkawarin dokar fansho nan ba da jimawa ba, a ranar 2 ga Nuwamba 2026.'), 'numbers_changed')
    assert.equal(checkTranslation(en, 'Ya yi alkawarin dokar fansho cikin kwanaki 30, a ranar 2 ga Nuwamba 2026, da naira 500.'), 'numbers_changed')
    assert.equal(checkTranslation(en, 'Ya yi alkawari cikin kwanaki 30 [S1], 2 ga Nuwamba 2026.'), 'markup')
    assert.equal(checkTranslation(en, ''), 'empty')
    assert.equal(checkTranslation(en, `${'kalma '.repeat(100)} 30 2 2026`), 'length')
  })
})

describe('fixed texts in every language', () => {
  test('every language has every fixed text, and nothing is left empty', () => {
    const all = allFixedTexts()
    const keys = Object.keys(all.en)
    for (const code of LANGUAGES) {
      assert.deepEqual(Object.keys(all[code]).sort(), [...keys].sort(), code)
      for (const k of keys) assert.ok(all[code][k].trim().length > 20, `${code}.${k}`)
    }
  })

  test('the four non-English languages are marked as not yet reviewed by native speakers', () => {
    assert.deepEqual(REVIEWED, { en: true, pcm: false, ha: false, yo: false, ig: false })
  })

  test('translations name the AI as an assistant, never as a candidate, and keep the candidates\' names', () => {
    for (const code of ['pcm', 'ha', 'yo', 'ig']) {
      assert.match(fixedText('identity', code), /AI/)
      for (const k of ['manifestoStatusNone', 'manifestoStatusParty', 'manifestoStatusJoint']) assert.match(fixedText(k, code), /Atiku/)
    }
  })

  test('the translation instruction keeps numbers, commitment level and the third person', () => {
    const s = translationInstruction('yo')
    for (const re of [/into Yoruba/, /tone marks/, /digits/, /commitment level/i, /third person/]) assert.match(s, re)
  })
})

describe('spelled-out numbers are checked like digits (Phase 8)', async () => {
  const { guardResponse, wordsToDigits } = await import('../src/services/ai/responseGuard.js')
  test('quantities before a unit become digits; other uses of number words are left alone', () => {
    assert.equal(wordsToDigits('within thirty days and twenty-five percent, two trillion naira'), 'within 30 days and 25 percent, 2 trillion naira')
    assert.equal(wordsToDigits('the two candidates and one of the plans'), 'the two candidates and one of the plans')
  })
  test('a wrong spelled-out number is caught; the right one passes', () => {
    const ev = [{ id: 'S1', text: 'He pledged to implement the Police Pension Board Bill within 30 days.', section: 'Police pensions' }]
    assert.equal(guardResponse('He pledged to implement the Police Pension Board Bill within sixty days [S1].', ev).ok, false)
    assert.equal(guardResponse('He pledged to implement the Police Pension Board Bill within thirty days [S1].', ev).ok, true)
  })
  test('a translation that writes the digits for an English spelled-out number is accepted', () => {
    assert.equal(checkTranslation('He pledged it within thirty days.', 'E promise am within 30 days.'), null)
  })
})
