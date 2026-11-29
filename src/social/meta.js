// Messenger and Instagram replies (Phase 13: prepared, OFF by default; docs/meta-integration.md).
//
// Reply-only: the assistant answers a message a person sent to the campaign's Page or Instagram account, inside
// Meta's 24-hour standard messaging window. It never starts conversations, never broadcasts, uses no message tags,
// and keeps no Meta profile data. The same pipeline as the website answers (manifesto-only, checked, sourced).
//
// WhatsApp is NOT supported: the WhatsApp Business Messaging Policy prohibits use by political parties,
// politicians, political candidates and campaigns, and by entities offering services related to politics.

import { createHmac, timingSafeEqual } from 'node:crypto'

/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw request body). Checked before anything else. */
export function validSignature(rawBody, header, appSecret) {
  if (!Buffer.isBuffer(rawBody) || !appSecret) return false
  const given = String(header ?? '')
  if (!given.startsWith('sha256=')) return false
  const expected = Buffer.from(`sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`)
  const actual = Buffer.from(given)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/**
 * Incoming messages from a webhook body: Messenger ("object":"page") and Instagram ("object":"instagram") only.
 * Echoes (our own replies), reactions, reads and deliveries are skipped. Attachments-only messages are kept
 * (to answer "please type your question").
 * @returns {Array<{ channel: 'messenger'|'instagram', senderId: string, recipientId: string, mid: string, text: string|null, attachments: boolean, timestamp: number }>}
 */
export function parseEvents(body) {
  const channel = { page: 'messenger', instagram: 'instagram' }[body?.object]
  if (!channel) return []
  const out = []
  for (const entry of body.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      const m = ev.message
      if (!m || m.is_echo || m.is_deleted || !ev.sender?.id || !m.mid) continue
      const text = typeof m.text === 'string' && m.text.trim() ? m.text.trim().slice(0, 1000) : null
      const attachments = Array.isArray(m.attachments) && m.attachments.length > 0
      if (!text && !attachments) continue
      out.push({ channel, senderId: String(ev.sender.id), recipientId: String(ev.recipient?.id ?? ''), mid: String(m.mid), text, attachments, timestamp: Number(ev.timestamp) || Date.now() })
    }
  }
  return out
}

export const DISCLOSURE =
  "I'm AA Talking Box, an automated AI assistant (not a person, not a candidate). I explain the official documents of the Atiku–Amaechi ticket and say where each answer comes from."
export const TYPE_PLEASE = "I can only read typed questions here. Please type your question about the Atiku–Amaechi ticket's official documents."
export const BUSY = "Sorry, I'm getting a lot of questions right now. Please try again in a minute."

const MAX = 2000 // Messenger text limit (Instagram's is lower for some accounts; 1000 is used there)

/**
 * The reply text: the answer, then up to 3 sources as short lines with links. The automation disclosure comes
 * first in a person's first conversation and after a long silence (Meta recommends it; some laws require it).
 */
export function formatReply({ answer, sources = [], disclose = false, channel = 'messenger' }) {
  const limit = channel === 'instagram' ? 1000 : MAX
  const lines = sources.slice(0, 3).map((s) => {
    const label = [s.label, s.channel, s.publicationDate].filter(Boolean).join(', ')
    return `• ${label || s.title}${s.url ? `: ${s.url}` : ''}`
  })
  const parts = [disclose ? DISCLOSURE : null, answer, lines.length ? `Sources:\n${lines.join('\n')}` : null].filter(Boolean)
  let text = parts.join('\n\n')
  if (text.length > limit) {
    // Keep the disclosure and the sources; shorten the answer at a sentence boundary.
    const fixed = [disclose ? DISCLOSURE : null, lines.length ? `Sources:\n${lines.join('\n')}` : null].filter(Boolean).join('\n\n')
    const room = Math.max(200, limit - fixed.length - 4)
    const cut = answer.slice(0, room)
    const short = cut.slice(0, Math.max(cut.lastIndexOf('. ') + 1, 0)) || `${cut.slice(0, room - 1)}…`
    text = [disclose ? DISCLOSURE : null, short, lines.length ? `Sources:\n${lines.join('\n')}` : null].filter(Boolean).join('\n\n').slice(0, limit)
  }
  return text
}

/** Small time-limited memory (message ids already handled, people recently told about automation). */
export function ttlSet({ ttlMs, max = 10_000, now = Date.now }) {
  const seen = new Map()
  return {
    has(key) {
      const at = seen.get(key)
      if (at === undefined) return false
      if (now() - at > ttlMs) return seen.delete(key), false
      return true
    },
    add(key) {
      seen.set(key, now())
      if (seen.size > max) seen.delete(seen.keys().next().value)
    },
  }
}

/** Send API client (Graph API). The token travels in the Authorization header, never in the URL or logs. */
export function createMetaClient({ pageAccessToken, graphVersion, fetchImpl = fetch, timeoutMs = 10_000 }) {
  const post = async (body) => {
    const res = await fetchImpl(`https://graph.facebook.com/${graphVersion}/me/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${pageAccessToken}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw Object.assign(new Error(`Meta Send API HTTP ${res.status}`), { status: res.status, metaCode: err?.error?.code ?? null })
    }
    return res.json().catch(() => ({}))
  }
  return {
    typing: (recipientId) => post({ recipient: { id: recipientId }, sender_action: 'typing_on' }).catch(() => {}),
    // RESPONSE = a reply inside the 24-hour window (no message tag).
    send: (recipientId, text) => post({ recipient: { id: recipientId }, messaging_type: 'RESPONSE', message: { text } }),
  }
}
