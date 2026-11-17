// Pure helpers for hybrid retrieval (Phase 7): vector similarity, reciprocal-rank fusion, and the text that is
// embedded for each chunk. No database or network access here, so every rule is unit-tested.

/** Cosine similarity of two equal-length vectors (0 when either is empty). */
export function cosine(a, b) {
  if (!a?.length || a.length !== b?.length) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/**
 * Reciprocal-rank fusion: each list is ranked ids (best first); an id scores Σ 1 / (k + rank).
 * Items found by both keyword and meaning searches rise to the top; neither search's raw scores need calibrating.
 * @returns {string[]} ids, best first
 */
export function fuseRanks(lists, { k = 60 } = {}) {
  const score = new Map()
  for (const list of lists) list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)))
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}

/** Similarity of the query to every item, best first. */
export const similarities = (query, items) =>
  items.map((it) => ({ id: it.id, similarity: cosine(query, it.embedding) })).sort((a, b) => b.similarity - a.similarity)

/**
 * Meaning matches worth using: at or above `minSimilarity` (so a question about something the documents never
 * mention finds nothing, rather than the "least bad" item) AND within `margin` of the best match (so one strong
 * match is not diluted by loosely related items). Calibrated for gemini-embedding-2 (docs/knowledge-base-guide.md).
 */
export function relevantMatches(ranked, { minSimilarity, margin = 1, limit = Infinity }) {
  if (!ranked.length) return []
  const cut = Math.max(minSimilarity, ranked[0].similarity - margin)
  return ranked.filter((r) => r.similarity >= cut).slice(0, limit)
}

/** What is embedded for a chunk: its heading and document give the quote its context ("subsidy", "Atiku"). */
export const embeddingText = ({ heading, documentTitle, text }) => [heading, documentTitle, text].filter(Boolean).join('\n')

/** Small least-recently-used cache (query embeddings: the same card question is asked again and again). */
export function lru(max = 200) {
  const map = new Map()
  return {
    get(key) {
      if (!map.has(key)) return undefined
      const v = map.get(key)
      map.delete(key)
      map.set(key, v)
      return v
    },
    set(key, value) {
      map.delete(key)
      map.set(key, value)
      if (map.size > max) map.delete(map.keys().next().value)
    },
  }
}
