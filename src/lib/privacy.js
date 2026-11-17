// Personal data that visitors may type by mistake is masked before anything is stored
// (docs/database-schema.md "Privacy rules"). Applied to visitor messages by the Message model.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
// Phone numbers: +234 / 234 / 0 followed by a Nigerian mobile prefix, or any international +number,
// allowing spaces, dots and dashes between digit groups.
const PHONE = /(?:\+?234[\s.-]?|\b0)[789][01](?:[\s.-]?\d){8}\b|\+\d(?:[\s.-]?\d){7,14}\b/g
// Long digit runs: bank account numbers (10), BVN/NIN (11), card numbers (12–19).
const LONG_NUMBER = /\b\d(?:[\s-]?\d){9,18}\b/g

/** Replaces e-mail addresses, phone numbers and long account-style numbers with placeholders. */
export function maskPII(text) {
  return String(text ?? '')
    .replace(EMAIL, '[email removed]')
    .replace(PHONE, '[phone removed]')
    .replace(LONG_NUMBER, '[number removed]')
}

/** The date a record should be deleted, `days` from `from`. */
export function retentionDate(days, from = new Date()) {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000)
}
