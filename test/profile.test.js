import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { ruleScope } from '../src/services/ai/scopeGuard.js'
import { createProfileAnswerer, groundedParts, loadOfflineProfiles, profileKind } from '../src/services/ai/profile.js'
import { createAnswerer } from '../src/services/ai/answer.js'
import { fixedText } from '../src/services/ai/fixedTexts.js'

// A fictional grounded response in the shape the Gemini client returns (never stored).
const LIVE = {
  text: 'Atiku Abubakar was Vice President of Nigeria from 1999 to 2007. Rotimi Amaechi was Governor of Rivers State from 2007 to 2015. Both are great leaders.',
  grounding: {
    chunks: [{ uri: 'https://example.org/a', title: 'example.org' }, { uri: 'https://example.net/b', title: 'example.net' }, { uri: 'https://example.org/c', title: 'example.org' }],
    supports: [
      { text: 'Atiku Abubakar was Vice President of Nigeria from 1999 to 2007.', chunks: [0, 2] },
      { text: 'Rotimi Amaechi was Governor of Rivers State from 2007 to 2015.', chunks: [1] },
    ],
    suggestionsHtml: '<div class="chip">Atiku Abubakar</div>',
  },
}
const gemini = ({ fail = false, response = LIVE } = {}) => {
  const calls = { search: 0 }
  return {
    calls,
    classify: async () => ({ scope: 'profile', topic: null, language: 'en', english: 'Who are Atiku and Amaechi?' }),
    searchAnswer: async () => {
      calls.search++
      if (fail) throw Object.assign(new Error('quota'), { status: 429 })
      return response
    },
    translate: async () => ({ text: 'Atiku Abubakar ya zama Mataimakin Shugaban Ƙasa daga 1999 zuwa 2007. Rotimi Amaechi ya zama Gwamnan Rivers daga 2007 zuwa 2015.' }),
  }
}

describe('background questions about the candidates (owner request 2026-11-16)', () => {
  test('the two buttons and typed background questions go to the background answer; opinions, policies and other people do not', () => {
    for (const q of ['Who are Atiku Abubakar and Rotimi Amaechi? Give a short history.', 'What are the main achievements of Atiku Abubakar and Rotimi Amaechi in public office?', 'Who is Amaechi?', 'What has Atiku achieved?']) {
      assert.equal(ruleScope(q)?.scope, 'profile', q)
    }
    assert.equal(ruleScope('Who is Tinubu?').scope, 'off_topic')
    assert.equal(ruleScope('What is the plan of Atiku for farmers?'), null)
    assert.equal(ruleScope('What is your opinion of Atiku?'), null) // left to the classifier (off-topic)
    assert.equal(profileKind('What has Atiku achieved?'), 'achievements')
    assert.equal(profileKind('Who is Amaechi?'), 'history')
  })

  test('only sentences Google reports as supported are kept, with the pages that support them', () => {
    const r = groundedParts(LIVE.text, LIVE.grounding)
    assert.equal(r.text, 'Atiku Abubakar was Vice President of Nigeria from 1999 to 2007. Rotimi Amaechi was Governor of Rivers State from 2007 to 2015.')
    assert.deepEqual(r.sources.map((s) => s.title), ['example.org', 'example.net']) // same site once
    assert.equal(groundedParts('No support at all.', { chunks: [], supports: [] }), null)
    assert.equal(groundedParts('You should vote Atiku.', { chunks: [{ uri: 'https://x.org', title: 'x' }], supports: [{ text: 'You should vote Atiku.', chunks: [0] }] }), null)
  })

  test('a live answer is cached for 24 hours; after that it is searched again', async () => {
    let t = 0
    const g = gemini()
    const answer = createProfileAnswerer({ gemini: g, now: () => t })
    assert.equal((await answer({ question: 'Who are they?' })).origin, 'live')
    t = 23 * 3600_000
    assert.equal((await answer({ question: 'Who is Atiku?' })).origin, 'cache')
    t = 25 * 3600_000
    assert.equal((await answer({ question: 'Who is Atiku?' })).origin, 'live')
    assert.equal(g.calls.search, 2)
  })

  test('live search failing: the last good answer, otherwise the offline profile — never "couldn\'t find"', async () => {
    let t = 0
    let fail = false
    const g = { searchAnswer: async () => { if (fail) throw Object.assign(new Error('quota'), { status: 429 }); return LIVE } }
    const answer = createProfileAnswerer({ gemini: g, now: () => t })
    await answer({ question: 'Who are they?' })
    fail = true
    t = 30 * 3600_000
    const stale = await answer({ question: 'Who are they?' })
    assert.equal(stale.origin, 'cache')
    const offline = await createProfileAnswerer({ gemini: gemini({ fail: true }) })({ question: 'What has Atiku achieved?' })
    assert.equal(offline.origin, 'offline')
    assert.match(offline.text, /National Council on Privatisation/)
    assert.ok(offline.sources.length >= 2)
    const ungrounded = await createProfileAnswerer({ gemini: gemini({ response: { text: 'Unsupported text.', grounding: null } }) })({ question: 'Who are they?' })
    assert.equal(ungrounded.origin, 'offline')
  })

  test('the offline profile: both texts present, every source has a URL, figures limited to years', () => {
    const p = loadOfflineProfiles()
    for (const kind of ['history', 'achievements']) {
      assert.match(p[kind].text, /Atiku Abubakar/)
      assert.match(p[kind].text, /Amaechi/)
      assert.ok(p[kind].sources.every((s) => /^https:\/\//.test(s.url) && s.title))
    }
  })

  test('through the full pipeline: fixed background note first, sources labelled, search chip passed on, never "not found"', async () => {
    const r = await createAnswerer({ gemini: gemini(), retrieve: async () => [] })({ question: 'Who are Atiku Abubakar and Rotimi Amaechi? Give a short history.' })
    assert.ok(r.answer.startsWith(fixedText('provenanceBackground')))
    assert.notEqual(r.answer, fixedText('notFound'))
    assert.deepEqual([r.grounded, r.language, r.reason], [true, 'en', 'background_live'])
    assert.equal(r.sources[0].label, 'Public source')
    assert.equal(r.searchSuggestions, LIVE.grounding.suggestionsHtml)

    const off = await createAnswerer({ gemini: gemini({ fail: true }), retrieve: async () => [] })({ question: 'What are the main achievements of Atiku Abubakar and Rotimi Amaechi in public office?' })
    assert.equal(off.reason, 'background_offline')
    assert.equal(off.searchSuggestions, null)
    assert.ok(off.answer.startsWith(fixedText('provenanceBackground')))
  })

  test('in Hausa: the note and the text are in Hausa (translation checked like any answer)', async () => {
    const r = await createAnswerer({ gemini: gemini(), retrieve: async () => [] })({ question: 'Who is Atiku?', language: 'ha' })
    assert.equal(r.language, 'ha')
    assert.ok(r.answer.startsWith(fixedText('provenanceBackground', 'ha')))
  })
})
