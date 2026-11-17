// /api/webhooks/meta (Phase 13: prepared, OFF by default; docs/meta-integration.md).
//   GET  → Meta's one-time verification handshake (hub.verify_token must match META_VERIFY_TOKEN)
//   POST → message events. The X-Hub-Signature-256 HMAC of the raw body is checked first; unsigned or wrongly
//          signed calls are refused. Meta gets 200 at once, then each message is answered in the background
//          (Meta requires a reply to every input within 30 seconds).

import express, { Router } from 'express'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { maskPII } from '../lib/privacy.js'
import { BUSY, TYPE_PLEASE, formatReply, parseEvents, ttlSet, validSignature } from '../services/social/meta.js'

const DAY = 24 * 60 * 60 * 1000
const ANSWER_LIMIT_MS = 25_000

const same = (a, b) => {
  const x = Buffer.from(String(a ?? ''))
  const y = Buffer.from(String(b ?? ''))
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y)
}

/**
 * @param {{ env, answerQuestion, client, store, logger, now? }} deps  client = createMetaClient(...)
 */
export function metaRouter({ env, answerQuestion, client, store, logger, now = Date.now }) {
  const router = Router()
  const handled = ttlSet({ ttlMs: DAY, now }) // Meta may deliver the same event more than once
  const disclosed = ttlSet({ ttlMs: DAY, now }) // automation disclosure: first message in 24 hours
  const conversations = new Map() // pseudonymous person key → conversation id (follow-ups)
  const recent = new Map() // person key → reply timestamps (per-person limit)

  // The person is stored only as a keyed hash of their page-scoped id (never the raw id or any profile data).
  const personKey = (channel, senderId) => createHmac('sha256', env.META_APP_SECRET).update(`${channel}:${senderId}`).digest('hex')
  const sessionIdFor = (key) => `${key.slice(0, 8)}-${key.slice(8, 12)}-4${key.slice(13, 16)}-8${key.slice(17, 20)}-${key.slice(20, 32)}`

  const allowed = (key) => {
    const t = now()
    const times = (recent.get(key) ?? []).filter((x) => t - x < 60_000)
    if (times.length >= env.META_REPLIES_PER_MIN) return false
    times.push(t)
    recent.set(key, times)
    return true
  }

  router.get('/', (req, res) => {
    if (req.query['hub.mode'] === 'subscribe' && same(req.query['hub.verify_token'], env.META_VERIFY_TOKEN)) {
      return res.type('text/plain').send(String(req.query['hub.challenge'] ?? ''))
    }
    res.sendStatus(403)
  })

  router.post('/', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    if (!validSignature(req.body, req.get('X-Hub-Signature-256'), env.META_APP_SECRET)) {
      logger?.warn('meta webhook: invalid or missing signature')
      return res.sendStatus(401)
    }
    let body
    try {
      body = JSON.parse(req.body.toString('utf8'))
    } catch {
      return res.sendStatus(400)
    }
    res.sendStatus(200) // acknowledge at once; answers follow
    for (const ev of parseEvents(body)) {
      if (handled.has(ev.mid)) continue
      handled.add(ev.mid)
      handle(ev).catch((err) => logger?.error({ err: { name: err.name, status: err.status, metaCode: err.metaCode }, channel: ev.channel }, 'meta reply failed'))
    }
  })

  async function handle(ev) {
    const key = personKey(ev.channel, ev.senderId)
    if (!allowed(key)) return client.send(ev.senderId, BUSY)
    const disclose = !disclosed.has(key)
    if (disclose) disclosed.add(key)
    if (!ev.text) return client.send(ev.senderId, formatReply({ answer: TYPE_PLEASE, disclose, channel: ev.channel }))

    client.typing(ev.senderId)
    const question = maskPII(ev.text)
    const conv = await store.open({ conversationId: conversations.get(key) ?? null, sessionId: sessionIdFor(key), language: 'en' })
    if (conv.id) conversations.set(key, String(conv.id))
    const result = await Promise.race([
      answerQuestion({ question, language: 'en', topic: null, history: conv.history }),
      new Promise((resolve) => setTimeout(() => resolve(null), ANSWER_LIMIT_MS)),
    ])
    if (!result) return client.send(ev.senderId, formatReply({ answer: BUSY, disclose, channel: ev.channel }))
    await store.save(conv.id, { question, inputMode: 'text', language: result.language ?? 'en', result })
    logger?.info({ channel: ev.channel, scope: result.scope, grounded: result.grounded, reason: result.reason }, 'meta answered')
    return client.send(ev.senderId, formatReply({ answer: result.answer, sources: result.sources, disclose, channel: ev.channel }))
  }

  return router
}
