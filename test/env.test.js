import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { parseEnv, redactUri } from '../src/config/env.js'

describe('configuration (config/env.js)', () => {
  test('development defaults', () => {
    const env = parseEnv({ NODE_ENV: 'development' })
    assert.equal(env.PORT, 5000)
    assert.equal(env.MONGODB_DB_NAME, 'aa_talking_box')
    assert.deepEqual(env.FRONTEND_URL, ['http://localhost:5173'])
    assert.deepEqual(env.DNS_SERVERS, [])
    assert.equal(env.RETENTION_CONVERSATION_DAYS, 10) // owner decision 2026-11-15
    assert.equal(env.RETENTION_AUDIT_DAYS, 365)
  })

  test('FRONTEND_URL and DNS_SERVERS accept comma-separated lists', () => {
    const env = parseEnv({ FRONTEND_URL: 'http://a.test/, http://b.test', DNS_SERVERS: '8.8.8.8, 1.1.1.1' })
    assert.deepEqual(env.FRONTEND_URL, ['http://a.test', 'http://b.test'])
    assert.deepEqual(env.DNS_SERVERS, ['8.8.8.8', '1.1.1.1'])
  })

  test('rejects a connection string that is not a MongoDB URI', () => {
    assert.throws(() => parseEnv({ MONGODB_URI: 'https://example.com' }), /MONGODB_URI/)
  })

  test('production refuses to start without MONGODB_URI or with non-https origins', () => {
    assert.throws(() => parseEnv({ NODE_ENV: 'production', FRONTEND_URL: 'https://aa.example' }), /MONGODB_URI: required in production/)
    assert.throws(
      () => parseEnv({ NODE_ENV: 'production', MONGODB_URI: 'mongodb+srv://u:p@c.example/', FRONTEND_URL: 'http://aa.example' }),
      /must be https/,
    )
    assert.throws(() => parseEnv({ NODE_ENV: 'production', MONGODB_URI: 'mongodb+srv://u:p@c.example/', FRONTEND_URL: '*' }), /FRONTEND_URL/)
  })

  test('configuration errors never contain the secret values', () => {
    try {
      parseEnv({ MONGODB_URI: 'mongodb+srv://user:SuperSecret@c.example/', PORT: 'abc' })
      assert.fail('should throw')
    } catch (err) {
      assert.doesNotMatch(err.message, /SuperSecret/)
    }
  })

  test('redactUri hides the user name and password', () => {
    assert.equal(redactUri('failed mongodb+srv://dbUser:pa55@cluster0.x.mongodb.net/db'), 'failed mongodb+srv://***@cluster0.x.mongodb.net/db')
    assert.equal(redactUri('mongodb://a:b@h:27017'), 'mongodb://***@h:27017')
    assert.equal(redactUri('no uri here'), 'no uri here')
  })
})
