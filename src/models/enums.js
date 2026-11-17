// Shared values for the knowledge base (docs/database-schema.md, docs/research-source-plan.md).

/** Source classes, brief Part 4.3. A–D are official; E is attributed corroboration; F is unverified or disputed. */
export const SOURCE_CLASSES = ['A', 'B', 'C', 'D', 'E', 'F']
/** Classes that may be stated as the ticket's or campaign's own position (with attribution). */
export const OFFICIAL_CLASSES = ['A', 'B', 'C', 'D']

export const REVIEW_STATUSES = ['draft', 'in_review', 'approved', 'rejected', 'archived']

export const PRIORITY_CATEGORIES = ['security', 'subsidy', 'education', 'agriculture']
export const CATEGORIES = [
  ...PRIORITY_CATEGORIES,
  'health', 'employment', 'infrastructure', 'taxation', 'trade', 'industry', 'governance', 'youth', 'social_protection', 'other',
]

export const DOCUMENT_TYPES = ['joint_manifesto', 'party_manifesto', 'policy_statement', 'speech', 'press_release', 'other']
export const EXTRACTION_STATUSES = ['pending', 'extracted', 'checked', 'failed']
export const COMMITMENT_TYPES = ['explicit_promise', 'proposal', 'aspiration']

/**
 * What kind of statement a policy record is (owner's Phase 6 update):
 * - official_commitment / proposal: written in an official manifesto or party policy document (class A or B)
 * - campaign_statement: said or published by a candidate or the campaign on an official channel (class C or D)
 * - unverified_claim: only reported by the media or otherwise not verifiable (class E or F); never presented as a commitment
 */
export const STATEMENT_TYPES = ['official_commitment', 'proposal', 'campaign_statement', 'unverified_claim']
export const STATEMENT_CLASSES = {
  official_commitment: ['A', 'B'],
  proposal: ['A', 'B'],
  campaign_statement: ['C', 'D'],
  unverified_claim: ['E', 'F'],
}

/** Separate source categories (owner's Phase 6 update). */
export const SOURCE_CATEGORIES = ['joint_ticket', 'party_policy', 'atiku_campaign', 'amaechi_campaign', 'media', 'excluded']
export const CATEGORY_FOR_CLASS = { A: 'joint_ticket', B: 'party_policy', E: 'media' }
export const RESEARCH_SOURCE_TYPES = ['official_joint', 'official_adc', 'official_atiku', 'official_amaechi', 'media', 'other']

export const LANGUAGES = ['en', 'pcm', 'ha', 'yo', 'ig']
export const INPUT_MODES = ['voice', 'text']
export const ANSWER_SCOPES = ['in_scope', 'off_topic', 'not_found']
export const ADMIN_ROLES = ['super_admin', 'editor', 'reviewer']

/** Default for unstated policy details, so answers never fill gaps with guesses. */
export const NOT_SPECIFIED = 'Not specified in the source'

/**
 * The only knowledge that answers may use as fact: approved by a reviewer AND officially sourced (A–D).
 * Used by retrieval in Phase 7.
 */
export const RETRIEVABLE = Object.freeze({ reviewStatus: 'approved', verificationStatus: { $in: OFFICIAL_CLASSES } })

/** Length caps for stored messages (docs/database-schema.md). */
export const MAX_USER_MESSAGE = 1000
export const MAX_ASSISTANT_MESSAGE = 4000
