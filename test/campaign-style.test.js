// Campaign answer style, part 2 (owner request 2026-11-19): fixed texts, one campaign line per answer, safety retry.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { guardResponse } from '../src/services/ai/responseGuard.js'
import { createAnswerer as realCreateAnswerer, stripClosing } from '../src/services/ai/answer.js'
import { fixedText, allFixedTexts } from '../src/services/ai/fixedTexts.js'

// Owner request 2026-11-19: every campaign answer ends with the closing line, exactly once (except refusals of
// harmful questions and the "busy" message). Checked here for every campaign answer; the rest is compared as before.
const NO_BRIEF = { select: () => [], priorities: () => [] }
const createAnswerer = (o) => {
  const answer = realCreateAnswerer(o.style === 'campaign' ? { brief: NO_BRIEF, ...o } : o)
  return async (args) => {
    const r = await answer(args)
    if (o.style !== 'campaign' || ['harmful', 'all_models_failed'].includes(r.reason)) return r
    const closing = fixedText('closingLine', r.language ?? 'en')
    assert.ok(r.answer.endsWith(closing), `ends with the closing line: ${r.answer}`)
    assert.equal(r.answer.split(closing).length - 1, 1, 'the closing line appears once')
    return { ...r, answer: stripClosing(r.answer) }
  }
}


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
  // Owner request 2026-11-23: both men are described, so Atiku's vice presidency is added.
  assert.equal(r.answer, 'Amaechi served as Governor of Rivers State. Atiku Abubakar served two terms as Vice President of Nigeria, from 1999 to 2007. North and South, one team!')
  assert.ok(r.sources.every((s) => s.label === 'Public source'))
})

test('"guaranteeing" an aim is removed, even for a campaign statement without a recorded commitment level (found 2026-11-19)', () => {
  const ev = [{ id: 'S1', sourceClass: 'C', title: 'T', text: 'No brilliant Nigerian child should be denied tertiary education simply because his or her parents are poor.' }]
  const r = guardResponse('Atiku and Amaechi aim to ensure no brilliant child is denied tertiary education [S1]. They are guaranteeing that no bright Nigerian child is barred from university because of poverty [S1].', ev, { campaign: true })
  assert.equal(r.text, 'Atiku and Amaechi aim to ensure no brilliant child is denied tertiary education.')
  assert.ok(r.issues.includes('upgraded_commitment'))
})

describe('campaign brief and closing line (owner request 2026-11-19)', async () => {
  const { createCampaignBrief } = await import('../src/services/ai/campaignBrief.js')
  const brief = createCampaignBrief()
  const titles = (q, o) => brief.select(q, o).map((e) => e.title)

  test('Pidgin and English questions find the right plan points (and Amaechi\'s record for health and roads)', () => {
    assert.deepEqual(titles('Wetin Atiku go do for hospital?'), ['Atiku–Amaechi ticket plan: Health: good health for every family'])
    assert.deepEqual(titles('Our road bad well well, wetin una go do?'), ['Atiku–Amaechi ticket plan: Infrastructure: roads, rail, power and ports'])
    assert.deepEqual(titles('NEPA no dey give light, how una go fix am?'), ['Atiku–Amaechi ticket plan: Infrastructure: roads, rail, power and ports'])
    assert.deepEqual(titles('My pikin no fit pay school fees.'), ['Atiku–Amaechi ticket plan: Education: every child in school'])
    assert.deepEqual(titles('Wetin Amaechi don do before?'), ["Amaechi's record"])
    assert.match(brief.select('hospital')[0].text, /110 healthcare centres/)
    assert.deepEqual(titles('Hello', { topic: 'health' }), ['Atiku–Amaechi ticket plan: Health: good health for every family'])
  })

  test('sources: the public report a point was checked against, or "Campaign team brief"', () => {
    const [infra] = brief.select('roads and power')
    assert.ok(infra.publicSources.some((s) => /statehouse\.gov\.ng/.test(s.url ?? '')))
    assert.ok(infra.publicSources.some((s) => s.label === 'Campaign team brief'))
  })

  test('the closing line ends a live campaign answer once, even when the model already wrote it; thumbprint lines go', async () => {
    const { createAnswerer: real } = await import('../src/services/ai/answer.js')
    const ev = [{ refType: 'Chunk', refId: 'x1', sourceClass: 'A', title: 'T', page: '1', text: 'The ticket proposes to build 500 new technical colleges.' }]
    const g = { classify: async () => ({ scope: 'in_scope', topic: null }), answer: async () => ({ text: 'Atiku and Amaechi propose to build 500 new technical colleges [S1]. On election day, thumbprint inside the ADC box! Vote the Atiku–Amaechi ticket come January 16, 2027!', finishReason: 'STOP' }) }
    const r = await real({ gemini: g, retrieve: async () => ev, style: 'campaign', brief: { select: () => [], priorities: () => [] } })({ question: 'Colleges?', history: [{ role: 'assistant', text: 'Hi' }] })
    assert.equal(r.answer, `Atiku and Amaechi propose to build 500 new technical colleges. ${fixedText('closingLine')}`)
  })

  test('the closing line exists in every language; neutral style has none', async () => {
    for (const [lang, t] of Object.entries(allFixedTexts())) assert.match(t.closingLine, /2027!$/, lang)
    assert.equal(fixedText('closingLine', 'pcm'), 'Vote Atiku–Amaechi ticket come January 16, 2027!')
    const { createAnswerer: real } = await import('../src/services/ai/answer.js')
    const g = { classify: async () => ({ scope: 'off_topic' }), answer: async () => ({ text: '' }) }
    assert.equal((await real({ gemini: g, retrieve: async () => [] })({ question: 'Football?' })).answer, fixedText('offTopic'))
  })
})

test('campaign style: a plan-topic question the classifier calls off-topic is still answered (found 2026-11-19)', async () => {
  const { createAnswerer: real } = await import('../src/services/ai/answer.js')
  const { createCampaignBrief } = await import('../src/services/ai/campaignBrief.js')
  const g = {
    classify: async () => ({ scope: 'off_topic', topic: null, language: 'pcm', english: 'My child cannot pay school fees.' }),
    answer: async () => ({ text: 'The ticket will implement free and compulsory education at primary and secondary levels [S1].', finishReason: 'STOP' }),
  }
  const r = await real({ gemini: g, retrieve: async () => [], style: 'campaign', brief: createCampaignBrief() })({ question: 'My pikin no fit pay school fees.', history: [{ role: 'assistant', text: 'Hi' }] })
  assert.equal(r.scope, 'in_scope')
  assert.match(r.answer, /free and compulsory education/)
})

test('Pidgin translation that adds a negation is rejected (found 2026-11-19)', async () => {
  const { checkTranslation } = await import('../src/services/ai/answer.js')
  const en = 'As Minister, Amaechi oversaw standard gauge lines like Lagos–Ibadan and Abuja–Kaduna.'
  assert.equal(checkTranslation(en, 'E no be say e dey oversee standard gauge lines like Lagos–Ibadan and Abuja–Kaduna.', 'pcm'), 'negation_added')
  assert.equal(checkTranslation(en, 'As Minister, Amaechi oversee standard gauge lines like Lagos–Ibadan and Abuja–Kaduna.', 'pcm'), null)
  assert.equal(checkTranslation('No child should be denied school.', 'No pikin suppose miss school.', 'pcm'), null)
})

describe('questions about the candidates describe both men (owner request 2026-11-23)', async () => {
  const { createAnswerer: real, withBothCandidates } = await import('../src/services/ai/answer.js')
  const { createCampaignBrief } = await import('../src/services/ai/campaignBrief.js')
  const said = [{ role: 'assistant', text: 'Hi' }]
  const run = (scope, text, question) =>
    real({ gemini: { classify: async () => ({ scope, topic: null }), answer: async () => ({ text, finishReason: 'STOP' }) }, retrieve: async () => [], style: 'campaign', brief: createCampaignBrief(), profile: async () => { throw new Error('no fallback expected') } })({ question, history: said })

  test("the owner's example: Atiku's two terms as Vice President are added, with the public record as a source", async () => {
    const r = await run('profile', 'Atiku Abubakar is from Adamawa in the North, and Amaechi is from Rivers in the South [S1]. Amaechi served as Governor of Rivers State and Minister of Transportation [S1]. North and South, one team, one Nigeria.', 'Tell me about the ticket')
    // Added after the description and before the closing campaign line, so neither man's story is split.
    assert.match(r.answer, /^Atiku Abubakar is from Adamawa in the North, and Amaechi is from Rivers in the South. Amaechi served as Governor of Rivers State and Minister of Transportation. Atiku Abubakar served two terms as Vice President of Nigeria, from 1999 to 2007. North and South, one team, one Nigeria./)
    assert.ok(r.sources.some((s) => /wikipedia/.test(s.url ?? '')))
    assert.ok(r.answer.endsWith(fixedText('closingLine')))
  })

  test('an answer that only talks about Atiku gets Amaechi too; one that has both is left alone', async () => {
    const onlyAtiku = await run('profile', 'Atiku Abubakar served two terms as Vice President of Nigeria, from 1999 to 2007 [S1]. Ready?', 'Who is Atiku?')
    assert.match(onlyAtiku.answer, /Rotimi Amaechi served as Governor of Rivers State and as Minister of Transportation./)
    const both = 'Atiku Abubakar served two terms as Vice President of Nigeria, from 1999 to 2007 [S1]. Amaechi was Governor of Rivers State [S1].'
    assert.equal(withBothCandidates({ text: both.replace(/ [S1]/g, ''), citedIds: ['S1'] }, [{ id: 'S1', sourceClass: 'BG' }]).text, both.replace(/ [S1]/g, ''))
  })

  test('a plan question ("plans for schools") is answered as a plan, without the biographies', async () => {
    const r = await run('in_scope', 'The ticket will implement free and compulsory education at primary and secondary levels [S1].', "What are Atiku and Amaechi's plans for schools?")
    assert.doesNotMatch(r.answer, /Vice President|Governor of Rivers/)
  })
})
