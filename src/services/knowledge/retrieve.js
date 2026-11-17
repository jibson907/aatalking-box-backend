// Hybrid retriever (Phase 7). Only RETRIEVABLE chunks (approved AND class A–D) can ever be returned.
//
//   keyword search   MongoDB text index over each chunk's heading and quote (exact words, names, figures)
//   meaning search   the question's embedding compared with every chunk's embedding (paraphrases, other wording);
//                    items below RETRIEVAL_MIN_SIMILARITY are ignored so unrelated questions find nothing
//   fusion           reciprocal-rank fusion of the two lists; the best `limit` items become the evidence
//
// Meaning search runs in this process over vectors loaded from `chunks`: the knowledge base is small (hundreds of
// chunks, not millions), and unlike an Atlas Vector Search index there is no indexing delay after `kb index`.
// The vectors are reloaded whenever the index changes (checked at most every `refreshMs`).
// If embeddings are unavailable (no key, quota, or an index built without them), keyword search still works.

import { Chunk } from '../../models/index.js'
import { RETRIEVABLE } from '../../models/enums.js'
import { fuseRanks, lru, relevantMatches, similarities } from './hybrid.js'

const CANDIDATES = 12

export function createRetriever({ isDbConnected, embedQuery = null, embedModel = null, limit = 6, minSimilarity = 0.66, margin = 0.06, refreshMs = 10_000, logger = null }) {
  const queryCache = lru(200)
  let vectors = { version: null, items: [], checkedAt: 0 }

  /** Index version: count plus newest id (every `kb index` replaces all chunks, so both change). */
  async function loadVectors() {
    if (Date.now() - vectors.checkedAt < refreshMs) return vectors.items
    const [count, newest] = await Promise.all([Chunk.countDocuments(RETRIEVABLE), Chunk.findOne(RETRIEVABLE).sort({ _id: -1 }).select('_id').lean()])
    const version = `${count}:${newest?._id ?? ''}`
    if (version !== vectors.version) {
      const rows = await Chunk.find(RETRIEVABLE).select('+embedding category embeddingModel').lean()
      const usable = rows.filter((r) => r.embedding?.length && r.embeddingModel === embedModel)
      if (usable.length < rows.length) logger?.warn({ chunks: rows.length, withEmbeddings: usable.length, embedModel }, 'some chunks have no embedding for the current model: run `kb index`')
      vectors = { version, items: usable.map((r) => ({ id: String(r._id), category: r.category, embedding: r.embedding })), checkedAt: Date.now() }
    } else vectors.checkedAt = Date.now()
    return vectors.items
  }

  /** Similarity of the question to every chunk (null when meaning search is unavailable). */
  async function meaningScores(question, topic) {
    if (!embedQuery) return null
    try {
      const items = (await loadVectors()).filter((it) => !topic || it.category === topic)
      if (!items.length) return null
      const key = question.trim().toLowerCase()
      let q = queryCache.get(key)
      if (!q) {
        q = await embedQuery(question)
        queryCache.set(key, q)
      }
      return similarities(q, items)
    } catch (err) {
      logger?.warn({ err: { name: err.name, code: err.code, status: err.status } }, 'meaning search unavailable; using keyword search only')
      return null
    }
  }

  async function keywordSearch(question, base) {
    const rows = await Chunk.find({ ...base, $text: { $search: question } }, { score: { $meta: 'textScore' } })
      .sort({ score: { $meta: 'textScore' } })
      .limit(CANDIDATES)
      .select('_id category')
      .lean()
    return rows.map((r) => ({ id: String(r._id), category: r.category }))
  }

  /**
   * @param {string} question
   * @param {{ topic?: string|null, preferTopic?: string|null }} options
   *   topic        restricts results to one category: only for a card the visitor tapped (an explicit choice)
   *   preferTopic  the AI classifier's guess: ranks matching items higher but never hides others, because the
   *                guess varies ("police pensions" may come back as security or social_protection)
   */
  return async function retrieve(question, { topic = null, preferTopic = null } = {}) {
    if (!isDbConnected()) return []
    const base = { ...RETRIEVABLE, ...(topic ? { category: topic } : {}) }
    const [keyword, scores] = await Promise.all([keywordSearch(question, base), meaningScores(question, topic)])
    const keywordIds = keyword.map((k) => k.id)
    const similarity = new Map((scores ?? []).map((m) => [m.id, m.similarity]))
    const meaningIds = relevantMatches(scores ?? [], { minSimilarity, margin, limit: CANDIDATES }).map((m) => m.id)
    // A keyword hit on a common word ("plan", "will") is kept only if its meaning is also close enough.
    const keywordKept = scores ? keywordIds.filter((id) => !similarity.has(id) || similarity.get(id) >= minSimilarity) : keywordIds
    const category = new Map([...keyword, ...(vectors.items ?? [])].map((it) => [it.id, it.category]))
    const preferred = preferTopic && !topic ? fuseRanks([keywordKept, meaningIds]).filter((id) => category.get(id) === preferTopic) : []
    const ids = fuseRanks([keywordKept, meaningIds, preferred]).slice(0, limit)

    const populate = (q) =>
      q.populate('manifestoId', 'title issuingOrganisation publicationDate originalUrl channel').populate('sectionId', 'sectionTitle pageNumber locator policyId').lean()
    let chunks
    if (ids.length) {
      const byId = new Map((await populate(Chunk.find({ ...base, _id: { $in: ids } }))).map((c) => [String(c._id), c]))
      chunks = ids.map((id) => byId.get(id)).filter(Boolean)
    } else if (topic) {
      // A card question ("What does the manifesto say about security?") may match nothing specific:
      // fall back to the approved items of that topic.
      chunks = await populate(Chunk.find(base).sort({ createdAt: 1 }).limit(limit))
    } else chunks = []

    return chunks.map((c) => ({
      refType: 'Chunk',
      refId: c._id,
      text: c.text,
      sourceClass: c.verificationStatus,
      title: c.manifestoId?.title,
      issuingOrganisation: c.manifestoId?.issuingOrganisation,
      publicationDate: c.manifestoId?.publicationDate?.toISOString().slice(0, 10) ?? null,
      url: c.manifestoId?.originalUrl ?? null,
      section: c.sectionId?.sectionTitle,
      page: c.sectionId?.pageNumber ?? c.sectionId?.locator ?? null,
      channel: c.manifestoId?.channel ?? null,
      statementType: c.statementType,
      sourceCategory: c.sourceCategory,
      commitmentType: c.commitmentType ?? null,
      notSpecified: c.notSpecified ?? null,
      category: c.category,
      policyId: c.sectionId?.policyId ?? null,
      match: { keywordRank: keywordIds.indexOf(String(c._id)) + 1 || null, similarity: similarity.get(String(c._id)) ?? null },
    }))
  }
}
