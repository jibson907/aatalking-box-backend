// Campaign brief (owner request 2026-11-19): the ticket's plan points and Amaechi's record, from
// backend/src/data/campaign-brief.json. In the campaign answer style, the topics that match a question are given to
// the model as citable evidence (next to the approved knowledge base), so the usual checks still apply: every
// sentence cited, no numbers that are not in the brief. Sources shown with an answer: the public report a point was
// checked against, or "Campaign team brief" for the campaign team's own points.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const BRIEF_FILE = fileURLToPath(new URL('../../data/campaign-brief.json', import.meta.url))
// Topics whose questions should also hear Amaechi's record as proof the ticket can deliver.
export const RECORD_TOPICS = ['health', 'infrastructure']

const words = (text) => new Set(String(text ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}' -]/gu, ' ').split(/\s+/).filter(Boolean))

const TEAM_SOURCE = {
  statementType: 'campaign_brief', label: 'Campaign team brief', channel: null, title: 'Points provided by the Atiku–Amaechi campaign team', issuingOrganisation: null,
  sourceClass: null, section: null, page: null, publicationDate: null, url: null, refType: 'Brief', refId: null,
}

export function createCampaignBrief({ file = BRIEF_FILE, data = null } = {}) {
  const brief = data ?? JSON.parse(readFileSync(file, 'utf8'))
  const publicSource = (key) => {
    const s = brief.sources?.[key]
    return s ? { ...TEAM_SOURCE, statementType: null, label: 'Public source', title: s.title, url: s.url, refType: 'Web' } : null
  }
  const item = (title, points) => {
    const sources = [...new Map(points.map((p) => publicSource(p.source)).filter(Boolean).map((s) => [s.url, s])).values()]
    if (points.some((p) => !p.source)) sources.push(TEAM_SOURCE)
    return { sourceClass: 'CB', statementType: 'campaign_brief', refType: 'Brief', refId: null, title, text: points.map((p) => p.text).join(' '), publicSources: sources }
  }
  const matches = (topic, said) => topic.keywords.some((k) => (k.includes(' ') ? said.text.includes(k) : said.words.has(k)))

  return {
    /** Evidence items for the topics a question is about (by keyword or by the card's topic). */
    select(question, { topic = null } = {}) {
      const text = String(question ?? '').toLowerCase()
      const said = { text, words: words(text) }
      const chosen = brief.topics.filter((t) => t.id === topic || matches(t, said))
      const aboutAmaechi = (brief.amaechiKeywords ?? []).some((k) => text.includes(k))
      const out = chosen.map((t) => item(`Atiku–Amaechi ticket plan: ${t.title}`, t.points))
      // Questions about Amaechi: his record as one item (when his topics are not already included).
      if (aboutAmaechi) {
        const record = brief.topics.filter((t) => !chosen.includes(t)).flatMap((t) => t.points.filter((p) => p.record))
        if (record.length) out.push(item("Amaechi's record", record))
      }
      return out
    },
    /** The ticket's top priorities, for questions the plan does not cover. */
    priorities() {
      return brief.topics.filter((t) => ['security', 'economy'].includes(t.id)).map((t) => item(`Atiku–Amaechi ticket plan: ${t.title}`, t.points))
    },
  }
}
