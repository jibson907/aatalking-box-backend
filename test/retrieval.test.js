import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { cosine, fuseRanks, relevantMatches, similarities, embeddingText, lru } from '../src/services/knowledge/hybrid.js'
import { chunkText } from '../src/services/knowledge/pipeline.js'
import { guardResponse } from '../src/services/ai/responseGuard.js'
import { retrievalQuery } from '../src/services/ai/answer.js'
import { createGemini } from '../src/services/ai/gemini.js'
import { parseEnv } from '../src/config/env.js'

describe('hybrid retrieval helpers (Phase 7)', () => {
  test('cosine similarity', () => {
    assert.equal(cosine([1, 0], [1, 0]), 1)
    assert.equal(cosine([1, 0], [0, 1]), 0)
    assert.equal(cosine([], [1]), 0)
    assert.equal(cosine([1, 2], [1, 2, 3]), 0)
  })

  test('reciprocal-rank fusion puts items found by both searches first', () => {
    assert.deepEqual(fuseRanks([['a', 'b', 'c'], ['c', 'd']]), ['c', 'a', 'b', 'd'])
    assert.deepEqual(fuseRanks([[], []]), [])
  })

  test('meaning matches need the minimum similarity AND must be close to the best match', () => {
    const ranked = similarities([1, 0], [
      { id: 'best', embedding: [1, 0] }, // 1.00
      { id: 'near', embedding: [0.97, 0.243] }, // ~0.97
      { id: 'loose', embedding: [0.8, 0.6] }, // 0.80
    ])
    assert.deepEqual(relevantMatches(ranked, { minSimilarity: 0.5, margin: 0.06 }).map((r) => r.id), ['best', 'near'])
    assert.deepEqual(relevantMatches(ranked, { minSimilarity: 0.5 }).map((r) => r.id), ['best', 'near', 'loose'])
    // A question about something the documents never mention: nothing, not the "least bad" item.
    assert.deepEqual(relevantMatches(similarities([0, 1], [{ id: 'x', embedding: [1, 0.1] }]), { minSimilarity: 0.66 }), [])
  })

  test('the embedded text carries the heading and document for context', () => {
    assert.equal(embeddingText({ heading: 'Fuel subsidy', documentTitle: 'Atiku on X', text: 'quote' }), 'Fuel subsidy\nAtiku on X\nquote')
    assert.equal(embeddingText({ text: 'quote' }), 'quote')
  })

  test('the query cache keeps the most recently used entries', () => {
    const c = lru(2)
    c.set('a', 1), c.set('b', 2), c.get('a'), c.set('c', 3)
    assert.deepEqual([c.get('a'), c.get('b'), c.get('c')], [1, undefined, 3])
  })

  test('chunks split at sentence boundaries, never mid-sentence', () => {
    const text = 'One two three. Four five six. Seven eight nine.'
    assert.deepEqual(chunkText(text, 20), ['One two three.', 'Four five six.', 'Seven eight nine.'])
    assert.deepEqual(chunkText(text, 900), [text])
    assert.deepEqual(chunkText('A sentence with no end mark', 5), ['A sentence with no end mark'])
  })

  test('retrieval defaults are calibrated for gemini-embedding-2', () => {
    const env = parseEnv({ NODE_ENV: 'test' })
    assert.deepEqual([env.GEMINI_EMBED_MODEL, env.GEMINI_EMBED_DIMENSIONS, env.RETRIEVAL_MIN_SIMILARITY, env.RETRIEVAL_MARGIN, env.RETRIEVAL_TOP_K], ['gemini-embedding-2', 768, 0.66, 0.06, 6])
    assert.throws(() => parseEnv({ NODE_ENV: 'test', GEMINI_EMBED_DIMENSIONS: '100' }))
  })
})

describe('follow-up questions', () => {
  test('a short follow-up is searched together with the previous question', () => {
    const history = [{ role: 'user', text: 'What will Atiku do about fuel subsidy?' }, { role: 'assistant', text: '…' }]
    assert.equal(retrievalQuery('What about funding?', history), 'What will Atiku do about fuel subsidy?\nWhat about funding?')
    assert.equal(retrievalQuery('What is the plan for farmers in the north of the country?', history), 'What is the plan for farmers in the north of the country?')
    assert.equal(retrievalQuery('When?', []), 'When?')
  })
})

describe('response guard: each sentence is checked against what it cites (Phase 7)', () => {
  const ev = [
    { id: 'S1', sourceClass: 'C', commitmentType: 'explicit_promise', section: 'Restore a targeted subsidy', title: 'Atiku on X', text: 'I will restore targeted subsidy.', publicationDate: '2026-08-25' },
    { id: 'S2', sourceClass: 'C', commitmentType: 'aspiration', section: 'Roads, storage and markets for farmers (vision)', title: 'Atiku on X', text: 'Farmers should have roads, storage and markets.' },
  ]

  test('a citation pinned to an unrelated source is dropped', () => {
    const r = guardResponse('Atiku said he will restore targeted subsidy [S1]. He will build new hospitals in every state [S2].', ev)
    assert.equal(r.text, 'Atiku said he will restore targeted subsidy.')
    assert.ok(r.issues.includes('unsupported_citation'))
    assert.deepEqual(r.citedIds, ['S1'])
  })

  test('word overlap counts stems, not attribution words; it is skipped for answers in other languages', () => {
    assert.equal(guardResponse('In a campaign statement, Atiku Abubakar promised to restore subsidies [S1].', ev).ok, true)
    assert.equal(guardResponse('In a campaign statement on 25 August 2026, Atiku Abubakar said [S1].', ev).ok, true) // nothing distinctive claimed
    assert.equal(guardResponse('Atiku go bring back the money wey government dey pay [S1].', ev, { language: 'pcm' }).ok, true)
  })

  test('an aim is never presented as a promise', () => {
    const r = guardResponse('Atiku promised roads and markets for farmers [S2].', ev)
    assert.equal(r.ok, false)
    assert.ok(r.issues.includes('upgraded_commitment'))
    assert.equal(guardResponse('Atiku described a vision of roads and markets for farmers [S2].', ev).ok, true)
    assert.equal(guardResponse('He promised to restore targeted subsidy [S1].', ev).ok, true)
    assert.equal(guardResponse('The statement does not promise funding for roads and markets for farmers [S2].', ev).ok, true)
  })

  test('a sentence that only says something is missing adds no sources; an answer of only such sentences is "not found"', () => {
    const none = guardResponse('The available documents do not contain information about an electricity subsidy [S1][S2].', ev)
    assert.equal(none.ok, false)
    assert.ok(none.issues.includes('only_absence'))
    const mixed = guardResponse('He promised to restore targeted subsidy [S1]. The details of farm roads are not specified [S2].', ev)
    assert.deepEqual(mixed.citedIds, ['S1'])
    // Owner request 2026-11-18: not asked about → the remark about what is missing is left out.
    assert.equal(mixed.text, 'Atiku Abubakar promised to restore targeted subsidy.')
    assert.ok(mixed.issues.includes('unrequested_gap'))
    assert.deepEqual(guardResponse('He promised to restore targeted subsidy but did not specify the cost [S1].', ev).citedIds, ['S1'])
  })

  test('owner request 2026-11-18: "the campaign hasn\'t said…" only when the visitor asked about that detail', async () => {
    const { asksForDetail } = await import('../src/services/ai/responseGuard.js')
    const gap = 'Atiku promised to restore targeted subsidy [S1]. The campaign hasn\'t said how it would be funded [S1].'
    assert.equal(guardResponse(gap, ev).text, 'Atiku promised to restore targeted subsidy.')
    assert.equal(guardResponse(gap, ev, { detailAsked: true }).text, "Atiku promised to restore targeted subsidy. The campaign hasn't said how it would be funded.")
    // A direct "how will they pay?" can be answered honestly from the statements, with their source.
    const only = guardResponse("The campaign hasn't said how the targeted subsidy would be paid for [S1].", ev, { detailAsked: true })
    assert.deepEqual([only.ok, only.citedIds], [true, ['S1']])
    assert.equal(guardResponse("The campaign hasn't said how the targeted subsidy would be paid for [S1].", ev).ok, false)
    for (const q of ['How will they pay for the subsidy?', 'What will it cost?', 'When will it start?', 'Who will fund the colleges?']) assert.equal(asksForDetail(q), true, q)
    for (const q of ['What are their plans for security?', 'Will Atiku restore fuel subsidy?', "What is their position on fuel subsidy and the cost of living?"]) assert.equal(asksForDetail(q), false, q)
    // Seen live: an unrequested remark with "would" inside is still recognised and left out.
    const live = 'Atiku has promised to strengthen the security architecture [S1]. The details of how community-based approaches would work, along with any timelines and funding sources, are not specified in the documents [S1].'
    assert.equal(guardResponse(live, [{ ...ev[0], text: 'We will strengthen the security architecture and community-based approaches.' }]).text, 'Atiku has promised to strengthen the security architecture.')
  })

  test('a campaign statement is never called a manifesto', () => {
    const r = guardResponse('The manifesto says he will restore targeted subsidy [S1].', ev)
    assert.equal(r.ok, false)
    assert.ok(r.issues.includes('manifesto_mislabel'))
    assert.equal(guardResponse('This is a campaign statement, not a manifesto: he will restore targeted subsidy [S1].', ev).ok, true)
    assert.equal(guardResponse('The manifesto says the party will restore targeted subsidy [S1].', [{ ...ev[0], sourceClass: 'B' }]).ok, true)
  })
})

describe('Gemini embeddings', () => {
  const okFetch = (calls) => async (url, init) => {
    calls.push({ url, init })
    const body = JSON.parse(init.body)
    return new Response(JSON.stringify({ embeddings: body.requests.map(() => ({ values: Array(768).fill(0.1) })) }), { status: 200 })
  }

  test('batches of 100, task type and dimensions sent, key in a header only', async () => {
    const calls = []
    const g = createGemini({ apiKey: 'k'.repeat(30), model: 'm', guardModel: 'g', fetchImpl: okFetch(calls) })
    const out = await g.embed(Array.from({ length: 150 }, (_, i) => `t${i}`), { taskType: 'RETRIEVAL_QUERY' })
    assert.equal(out.length, 150)
    assert.equal(calls.length, 2)
    assert.match(calls[0].url, /gemini-embedding-2:batchEmbedContents$/)
    assert.ok(!calls[0].url.includes('k'.repeat(30)))
    assert.equal(calls[0].init.headers['x-goog-api-key'], 'k'.repeat(30))
    const req = JSON.parse(calls[0].init.body).requests[0]
    assert.deepEqual([req.taskType, req.outputDimensionality, req.model], ['RETRIEVAL_QUERY', 768, 'models/gemini-embedding-2'])
  })

  test('malformed or failed responses are errors (the index then falls back to keyword search)', async () => {
    const bad = createGemini({ apiKey: 'k'.repeat(30), model: 'm', guardModel: 'g', fetchImpl: async () => new Response(JSON.stringify({ embeddings: [{ values: [1, 2] }] }), { status: 200 }) })
    await assert.rejects(bad.embed(['x']), /malformed/)
    const down = createGemini({ apiKey: 'k'.repeat(30), model: 'm', guardModel: 'g', fetchImpl: async () => new Response('{}', { status: 400 }) })
    await assert.rejects(down.embed(['x']), /HTTP 400/)
  })
})

describe('response guard: no repeated source-type remark (Phase 11)', () => {
  test('an uncited remark about manifestos or campaign statements is removed (the note is added in code)', () => {
    const ev = [{ id: 'S1', sourceClass: 'C', text: 'I will restore targeted subsidy.', section: 'Subsidy' }]
    const r = guardResponse('The available documents are official campaign statements, not a joint manifesto. Atiku Abubakar promised to restore targeted subsidy [S1].', ev)
    assert.equal(r.text, 'Atiku Abubakar promised to restore targeted subsidy.')
    assert.ok(r.issues.includes('source_type_remark'))
    assert.equal(guardResponse('Here is what he said. Atiku Abubakar promised to restore targeted subsidy [S1].', ev).text, 'Here is what he said. Atiku Abubakar promised to restore targeted subsidy.')
  })
})

describe('response guard: every sentence names its speaker (Phase 11)', () => {
  const atiku = { id: 'S1', sourceClass: 'C', text: 'We will reform what schools teach.', section: 'Education' }
  const amaechi = { id: 'S2', sourceClass: 'D', text: 'We will reform what schools teach.', section: 'Education' }
  test('a leading "He"/"His" becomes the candidate whose statement is cited', () => {
    assert.equal(guardResponse('He also aimed to reform what schools teach [S1].', [atiku]).text, 'Atiku Abubakar also aimed to reform what schools teach.')
    assert.equal(guardResponse('His plan is to reform what schools teach [S2].', [atiku, amaechi]).text, "Rotimi Amaechi's plan is to reform what schools teach.")
  })
  test('left alone when the sentence cites both candidates, or a party document', () => {
    assert.equal(guardResponse('He aimed to reform what schools teach [S1][S2].', [atiku, amaechi]).text, 'He aimed to reform what schools teach.')
    assert.equal(guardResponse('He aimed to reform what schools teach [S1].', [{ ...atiku, sourceClass: 'B' }]).text, 'He aimed to reform what schools teach.')
  })
})

describe('spoken answers stay short (owner request 2026-11-18)', () => {
  test('whole sentences up to about 90 words; sources only from what remains; more when asked', async () => {
    const { guardResponse, wordLimit } = await import('../src/services/ai/responseGuard.js')
    const ev = [
      { id: 'S1', sourceClass: 'C', text: 'We will restore targeted subsidy for fuel refined in Nigeria.', section: 'Subsidy' },
      { id: 'S2', sourceClass: 'C', text: 'We will expand broadband as essential national infrastructure.', section: 'Broadband' },
    ]
    const long = `Atiku has promised to restore targeted subsidy for fuel refined in Nigeria ${'and to restore targeted subsidy '.repeat(14)}[S1]. Atiku has also promised to expand broadband as essential national infrastructure [S2].`
    const r = guardResponse(long, ev, { maxWords: 90 })
    assert.ok(!r.text.includes('broadband'))
    assert.deepEqual(r.citedIds, ['S1'])
    assert.ok(r.issues.includes('shortened'))
    assert.equal(guardResponse(long, ev, { maxWords: 180 }).citedIds.length, 2)
    assert.equal(wordLimit('What are their plans for security?'), 90)
    assert.equal(wordLimit('Tell me more about their security plans'), 180)
  })
})

describe('seen live 2026-11-19', () => {
  test('"The provided documents do not mention …" is recognised as an unrequested remark and left out', async () => {
    const { guardResponse } = await import('../src/services/ai/responseGuard.js')
    const ev = [{ id: 'S1', sourceClass: 'C', commitmentType: 'explicit_promise', text: 'We will restore a targeted production subsidy for fuel refined in Nigeria, with support provided to refineries.', section: 'Subsidy' }]
    // As live: the source contains "provide", so the sentence passes the citation check and must be caught as a remark.
    const r = guardResponse('Atiku has promised to restore a targeted production subsidy for fuel refined in Nigeria [S1]. The provided documents do not mention Rotimi Amaechi [S1].', ev)
    assert.equal(r.text, 'Atiku has promised to restore a targeted production subsidy for fuel refined in Nigeria.')
    assert.ok(r.issues.includes('unrequested_gap'))
  })
})
