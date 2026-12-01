import type { PageOutline } from './pdf'

/** A pattern a person opened: enough to show it, and to cast it. */
export interface Pattern {
  readonly name: string
  readonly pageCount: number
  /** The first page, as line-only paths. */
  readonly page: PageOutline
}
