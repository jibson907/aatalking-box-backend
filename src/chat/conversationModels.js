import mongoose, { Schema } from 'mongoose'
import { maskPII } from '../lib/privacy.js'
import { ANSWER_SCOPES, INPUT_MODES, LANGUAGES, MAX_ASSISTANT_MESSAGE, MAX_USER_MESSAGE } from '../models/enums.js'

// Visitor data. No accounts, no IP addresses, no audio, no political profiling: an anonymous session id
// is the only identifier. Every record carries `expiresAt`, and a TTL index deletes it automatically
// (10 days, RETENTION_CONVERSATION_DAYS: owner decision 2026-11-15). The service layer sets expiresAt (Phase 5).

const UUID = [/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'must be a UUID']

const conversationSchema = new Schema(
  {
    sessionId: { type: String, required: true, match: UUID, index: true },
    language: { type: String, enum: LANGUAGES, default: 'en' },
    messageCount: { type: Number, min: 0, default: 0 },
    lastActivityAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
)
conversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'ttl_expiresAt' })

const messageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    text: { type: String, required: true, trim: true },
    inputMode: { type: String, enum: INPUT_MODES },
    language: { type: String, enum: LANGUAGES, default: 'en' },
    scope: { type: String, enum: ANSWER_SCOPES },
    sources: {
      type: [
        {
          _id: false,
          refType: { type: String, enum: ['ManifestoSection', 'Policy', 'Chunk'], required: true },
          refId: { type: Schema.Types.ObjectId, required: true },
          title: { type: String, maxlength: 500 },
          page: { type: String, maxlength: 20 },
        },
      ],
      default: [],
    },
    grounded: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
)
messageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'ttl_expiresAt' })
messageSchema.pre('validate', function () {
  if (this.role === 'user') {
    this.text = maskPII(this.text) // phone numbers, e-mails and account numbers are never stored
    if (this.text.length > MAX_USER_MESSAGE) this.invalidate('text', `at most ${MAX_USER_MESSAGE} characters`)
    if (!this.inputMode) this.invalidate('inputMode', 'required for a visitor message')
  } else if (this.text.length > MAX_ASSISTANT_MESSAGE) {
    this.invalidate('text', `at most ${MAX_ASSISTANT_MESSAGE} characters`)
  }
})

export const Conversation = mongoose.models.Conversation || mongoose.model('Conversation', conversationSchema, 'conversations')
export const Message = mongoose.models.Message || mongoose.model('Message', messageSchema, 'messages')
