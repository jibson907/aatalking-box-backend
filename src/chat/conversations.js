// Conversation storage for follow-up questions. Anonymous (session UUID only), PII-masked by the model,
// and deleted automatically after RETENTION_CONVERSATION_DAYS. With STORE_MESSAGES=false, or while the
// database is down, nothing is stored and each question is answered on its own.

import { Types } from 'mongoose'
import { Conversation, Message } from '../models/index.js'
import { retentionDate } from '../lib/privacy.js'

export function createConversationStore({ enabled, retentionDays, isDbConnected, logger }) {
  const active = () => enabled && isDbConnected()

  return {
    /** Finds the visitor's conversation (only if it belongs to this session) or starts a new one. */
    async open({ conversationId, sessionId, language }) {
      if (!active()) return { id: null, history: [] }
      try {
        let conv = null
        if (conversationId && Types.ObjectId.isValid(conversationId)) conv = await Conversation.findOne({ _id: conversationId, sessionId })
        if (!conv) conv = await Conversation.create({ sessionId, language, expiresAt: retentionDate(retentionDays) })
        const recent = await Message.find({ conversationId: conv._id }).sort({ createdAt: -1 }).limit(20).select('role text').lean()
        return { id: conv._id, history: recent.reverse() }
      } catch (err) {
        logger?.error({ err: { name: err.name, message: err.message } }, 'conversation open failed')
        return { id: null, history: [] }
      }
    },

    /** Saves the question and the answer, and pushes the deletion date forward. Returns the answer's message id. */
    async save(conversationId, { question, inputMode, language, result }) {
      if (!active() || !conversationId) return null
      try {
        const expiresAt = retentionDate(retentionDays)
        const [, reply] = await Message.create([
          { conversationId, role: 'user', text: question, inputMode, language, expiresAt },
          {
            conversationId,
            role: 'assistant',
            text: result.answer,
            language,
            scope: result.scope,
            grounded: result.grounded,
            // Only references to approved knowledge items are stored. Public web sources (candidate background) have
            // no knowledge record; storing them failed validation and silently lost the whole message (fixed 2026-11-19).
            sources: result.sources.filter((s) => s.refId && s.refType !== 'Web').map((s) => ({ refType: s.refType, refId: s.refId, title: s.title, page: s.page })),
            expiresAt,
          },
        ], { ordered: true })
        await Conversation.updateOne({ _id: conversationId }, { $inc: { messageCount: 2 }, $set: { lastActivityAt: new Date(), expiresAt, language } })
        return reply._id
      } catch (err) {
        logger?.error({ err: { name: err.name, message: err.message } }, 'conversation save failed')
        return null
      }
    },
  }
}
