// All Mongoose models (docs/database-schema.md). 9 collections: the 7 from the brief plus chunks and auditLogs.
export { Manifesto, ManifestoSection, Policy, ResearchSource, Chunk } from './knowledge.js'
export { Conversation, Message } from './visitors.js'
export { AdminUser, AuditLog } from './admin.js'
export * as enums from './enums.js'

import { Manifesto, ManifestoSection, Policy, ResearchSource, Chunk } from './knowledge.js'
import { Conversation, Message } from './visitors.js'
import { AdminUser, AuditLog } from './admin.js'

export const ALL_MODELS = [Manifesto, ManifestoSection, Policy, ResearchSource, Chunk, Conversation, Message, AdminUser, AuditLog]
