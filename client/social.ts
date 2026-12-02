/**
 * The project's presence, kept in one place so adding a platform is one line rather than a
 * component change.
 *
 * Bluesky is deliberately absent until `@patterncast.net` is live: the app must never link to a
 * profile that 404s. `@patterncast` itself is an unrelated trading brand on most platforms, which
 * is why both handles carry the domain suffix. See
 * https://github.com/therebelrobot/patterncast/issues/12
 */
export type SocialLink = {
  /** Visible link text, which is also the accessible name. */
  label: string
  href: string
}

export const SOCIAL_LINKS: ReadonlyArray<SocialLink> = [
  { label: 'Instagram', href: 'https://www.instagram.com/patterncastnet/' },
  { label: 'TikTok', href: 'https://www.tiktok.com/@patterncastnet' }
]
