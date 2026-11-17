import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { maskPII, retentionDate } from '../src/lib/privacy.js'

describe('maskPII', () => {
  test('Nigerian mobile numbers in common formats', () => {
    for (const n of ['08031234567', '0803 123 4567', '0803-123-4567', '+2348031234567', '+234 803 123 4567', '2348031234567', '07012345678', '09087654321']) {
      assert.equal(maskPII(`call ${n} now`), 'call [phone removed] now', n)
    }
  })

  test('international numbers and e-mail addresses', () => {
    assert.equal(maskPII('+44 20 7946 0958'), '[phone removed]')
    assert.equal(maskPII('write to john.doe+x@mail.co.uk please'), 'write to [email removed] please')
  })

  test('account, BVN and card numbers', () => {
    assert.equal(maskPII('acct 0123456789'), 'acct [number removed]')
    assert.equal(maskPII('BVN 22123456789'), 'BVN [number removed]')
    assert.equal(maskPII('card 4111 1111 1111 1111'), 'card [number removed]')
  })

  test('ordinary questions with years, amounts and page numbers are left alone', () => {
    for (const q of [
      'What will the 2027 manifesto do about security?',
      'Is the N70,000 minimum wage in the plan?',
      'What is on page 14?',
      'Will they build 1000 schools by 2030?',
    ]) assert.equal(maskPII(q), q)
  })
})

describe('retentionDate', () => {
  test('adds whole days', () => {
    const from = new Date('2026-01-01T00:00:00Z')
    assert.equal(retentionDate(30, from).toISOString(), '2026-01-31T00:00:00.000Z')
  })
})
