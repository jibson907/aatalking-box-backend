// Campaign answer style, part 2 (owner request 2026-11-19): fixed texts, one campaign line per answer, safety retry.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { guardResponse } from '../src/services/ai/responseGuard.js'
import { createAnswerer } from '../src/services/ai/answer.js'
import { fixedText, allFixedTexts } from '../src/services/ai/fixedTexts.js'

// Clearly fictional test evidence (never stored).
const EVIDENCE = [{ refType: 'Chunk', refId: 'x1', sourceClass: 'A', title: 'TEST DOCUMENT', section: 'Education', page: '12', text: 'The ticket proposes to build 500 new technical colleges.' }]
const said = [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello!' }]
const gemini = ({ scope = 'in_scope', answer }) => ({ classify: async () => ({ scope, topic: null }), answer })

describe('campaign style: fixed texts, one slogan, safety retry', () => {
  test('at most one campaign line per answer', () => {
    const r = guardResponse('Help is on the way! Atiku and Amaechi propose to build 500 new technical colleges [S1]. North and South, one team, one Nigeria!', EVIDENCE.map((e) => ({ ...e, id: 'S1' })), { campaign: true })
    assert.equal(r.text, 'Help is on the way! Atiku and Amaechi propose to build 500 new technical colleges.')
  })

  test('greeting and off-topic use the campaign texts; the AI disclosure starts the conversation', async () => {
    const off = createAnswerer({ gemini: gemini({ scope: 'off_topic' }), retrieve: async () => [], style: 'campaign' })
    assert.equal((await off({ question: 'Who will win?' })).answer, `${fixedText('campaignIntro')} ${fixedText('offTopicCampaign')}`)
    assert.equal((await off({ question: 'Who will win?', history: said })).answer, fixedText('offTopicCampaign'))
    const hello = createAnswerer({ gemini: gemini({}), retrieve: async () => [], style: 'campaign' })
    assert.equal((await hello({ question: 'Hello' })).answer, fixedText('welcomeCampaign'))
    assert.match(fixedText('welcomeCampaign'), /AI helper/)
  })

  test('the campaign texts exist in every language and never talk about sources or what is missing', () => {
    for (const [lang, texts] of Object.entries(allFixedTexts())) {
      for (const key of ['welcomeCampaign', 'offTopicCampaign', 'campaignIntro', 'campaignPivotLead', 'notFoundCampaign']) assert.ok(texts[key], `${lang}.${key}`)
    }
    for (const key of ['welcomeCampaign', 'offTopicCampaign', 'campaignPivotLead', 'notFoundCampaign']) assert.doesNotMatch(fixedText(key), /sources?|documents?|couldn['’]t|not found|don['’]t know/i)
  })

  test('a safety-blocked campaign answer is retried once in the factual register', async () => {
    const instructions = []
    const answer = async ({ systemInstruction }) => {
      instructions.push(systemInstruction)
      return instructions.length === 1 ? { text: '', finishReason: 'SAFETY' } : { text: 'Atiku has proposed to build 500 new technical colleges [S1].', finishReason: 'STOP' }
    }
    const r = await createAnswerer({ gemini: gemini({ answer }), retrieve: async () => EVIDENCE, style: 'campaign' })({ question: 'Education?', history: said })
    assert.equal(r.answer, 'Atiku has proposed to build 500 new technical colleges.')
    assert.equal(instructions.length, 2)
    assert.match(instructions[1], /explains the official/)
  })
})

test('campaign style: "public records show…" counts as talking about sources and is removed', () => {
  const ev = [{ id: 'S1', sourceClass: 'A', title: 'T', text: 'The ticket proposes to build 500 new technical colleges.' }]
  const r = guardResponse('Atiku and Amaechi propose to build 500 new technical colleges [S1]. Public records show they are ready [S1].', ev, { campaign: true })
  assert.equal(r.text, 'Atiku and Amaechi propose to build 500 new technical colleges.')
})

test('campaign style: a question about Amaechi is answered in the campaign voice from his public record', async () => {
  const answer = async () => ({ text: 'Amaechi served as Governor of Rivers State [S1]. North and South, one team!', finishReason: 'STOP' })
  const g = { classify: async () => ({ scope: 'profile', topic: null }), answer }
  const r = await createAnswerer({ gemini: g, retrieve: async () => [], style: 'campaign', profile: async () => { throw new Error('profile fallback not expected') } })({ question: 'What is Amaechi bringing to the ticket?', history: [{ role: 'assistant', text: 'Hi' }] })
  assert.equal(r.answer, 'Amaechi served as Governor of Rivers State. North and South, one team!')
  assert.ok(r.sources.every((s) => s.label === 'Public source'))
})

test('"guaranteeing" an aim is removed, even for a campaign statement without a recorded commitment level (found 2026-11-19)', () => {
  const ev = [{ id: 'S1', sourceClass: 'C', title: 'T', text: 'No brilliant Nigerian child should be denied tertiary education simply because his or her parents are poor.' }]
  const r = guardResponse('Atiku and Amaechi aim to ensure no brilliant child is denied tertiary education [S1]. They are guaranteeing that no bright Nigerian child is barred from university because of poverty [S1].', ev, { campaign: true })
  assert.equal(r.text, 'Atiku and Amaechi aim to ensure no brilliant child is denied tertiary education.')
  assert.ok(r.issues.includes('upgraded_commitment'))
})
