import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOCIAL_LINKS } from '../client/social'

test('every social link is a full https URL with a visible label', () => {
  for (const link of SOCIAL_LINKS) {
    assert.ok(link.label.trim().length > 0, 'A link with no label has no accessible name.')
    const url = new URL(link.href)
    assert.equal(url.protocol, 'https:', `${link.label} must not send anyone over plain http.`)
    assert.ok(url.hostname.length > 0, `${link.label} needs an absolute URL.`)
  }
})

test('the row links Instagram and TikTok, and nothing that is not live yet', () => {
  const labels = SOCIAL_LINKS.map((link) => link.label)
  assert.deepEqual(
    labels,
    ['Instagram', 'TikTok'],
    'These are the accounts that exist. Bluesky waits for the @patterncast.net domain handle ' +
      '(https://github.com/therebelrobot/patterncast/issues/45); check that it resolves before ' +
      'adding it here, and update this assertion in the same change.'
  )
})
