import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CACHE_NAME, CACHE_PREFIX, CACHE_VERSION, CORE_ASSETS, isCacheable } from '../client/offline'

const ORIGIN = 'https://patterncast.net'

test('the cache is versioned and namespaced so a deploy can sweep the old shell', () => {
  assert.equal(CACHE_NAME, `${CACHE_PREFIX}${CACHE_VERSION}`)
  assert.match(CACHE_VERSION, /^v\d+$/)
  assert.ok(CACHE_NAME.startsWith(CACHE_PREFIX))
})

test('the precache list is only app shell, with no pattern or media route', () => {
  assert.ok(CORE_ASSETS.includes('/app/'))
  assert.ok(CORE_ASSETS.includes('/'))
  for (const asset of CORE_ASSETS) {
    assert.ok(asset.startsWith('/'))
    assert.ok(!/pdf|frame|media|pattern\.(pdf|svg)$/i.test(asset), `${asset} is not a shell asset`)
  }
})

test('only same-origin GETs are cacheable', () => {
  assert.ok(isCacheable(new URL('/assets/index-abc.js', ORIGIN), ORIGIN))
  assert.ok(isCacheable(new URL('/app/', ORIGIN), ORIGIN))
  assert.ok(!isCacheable(new URL('/assets/index-abc.js', ORIGIN), ORIGIN, 'POST'))
  assert.ok(!isCacheable(new URL('/assets/index-abc.js', 'https://elsewhere.test'), ORIGIN))
  assert.ok(!isCacheable(new URL('file:///patterns/size-40.pdf'), ORIGIN))
})

test('the service worker is never cached, so an update is not masked', () => {
  assert.ok(!isCacheable(new URL('/sw.js', ORIGIN), ORIGIN))
})

test('the service worker mirrors the shared constants', () => {
  const source = readFileSync(new URL('../client/public/sw.js', import.meta.url), 'utf8')
  assert.match(source, new RegExp(`CACHE_PREFIX = '${CACHE_PREFIX}'`))
  assert.match(source, new RegExp(`CACHE_VERSION = '${CACHE_VERSION}'`))
  for (const asset of CORE_ASSETS) {
    assert.ok(source.includes(`'${asset}'`), `${asset} is missing from the service worker`)
  }
  assert.match(source, /if \(url\.pathname === '\/sw\.js'\) return false/)
  assert.match(source, /if \(method !== 'GET'\) return false/)
})
