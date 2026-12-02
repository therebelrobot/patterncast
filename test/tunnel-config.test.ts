import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeHostname, resolveTunnel } from '../scripts/tunnel-config'

test('no hostname means the quick tunnel, unchanged', () => {
  assert.deepEqual(resolveTunnel({}), { mode: 'quick' })
  assert.deepEqual(resolveTunnel({ PATTERNCAST_HOSTNAME: '   ' }), { mode: 'quick' })
})

test('a hostname selects a named tunnel with the default tunnel name', () => {
  assert.deepEqual(resolveTunnel({ PATTERNCAST_HOSTNAME: 'dev.patterncast.net' }), {
    mode: 'named',
    hostname: 'dev.patterncast.net',
    name: 'patterncast-dev'
  })
})

test('a hostname written as a URL is normalised', () => {
  // Someone will paste the URL they want the phone to open, not a bare host.
  assert.equal(normalizeHostname('https://Dev.Patterncast.Net/'), 'dev.patterncast.net')
  assert.equal(normalizeHostname('dev.patterncast.net:8443'), 'dev.patterncast.net')
  assert.equal(normalizeHostname('  dev.patterncast.net.  '), 'dev.patterncast.net')
})

test('the tunnel name can be overridden', () => {
  const config = resolveTunnel({
    PATTERNCAST_HOSTNAME: 'dev.example.com',
    PATTERNCAST_TUNNEL_NAME: 'aster-dev'
  })
  assert.equal(config.mode, 'named')
  assert.equal(config.mode === 'named' ? config.name : undefined, 'aster-dev')
})

test('a token runs a remotely-managed tunnel at the configured hostname', () => {
  assert.deepEqual(
    resolveTunnel({
      PATTERNCAST_HOSTNAME: 'dev.example.com',
      PATTERNCAST_TUNNEL_TOKEN: 'token-value'
    }),
    {
      mode: 'named',
      hostname: 'dev.example.com',
      name: 'patterncast-dev',
      token: 'token-value'
    }
  )
})

test('a malformed hostname fails and names the variable', () => {
  assert.throws(() => normalizeHostname('not a hostname'), /PATTERNCAST_HOSTNAME/)
  assert.throws(() => normalizeHostname('localhost'), /PATTERNCAST_HOSTNAME/)
})

test('a token without a hostname fails instead of silently using a quick tunnel', () => {
  assert.throws(
    () => resolveTunnel({ PATTERNCAST_TUNNEL_TOKEN: 'token-value' }),
    /PATTERNCAST_HOSTNAME/
  )
})
