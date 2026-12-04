import type { Layout } from './assemble'
import type { PageOutline, PageRange } from './pdf'

/**
 * A pattern a person opened: the drawing to cast, and how it was put together.
 *
 * v1 kept one page. A tiled pattern is the normal case, not the exception, so the drawing is the
 * assembled one ([#50](https://github.com/therebelrobot/patterncast/issues/50)) and the pages it
 * came from are kept alongside, so the Pattern screen can say what it did and the person can
 * correct it.
 */
export interface Pattern {
  readonly name: string
  /** Pages in the PDF, not the number assembled. */
  readonly pageCount: number
  /** The PDF pages that were assembled, 1-based and inclusive. */
  readonly range: PageRange
  /** How those pages were arranged. */
  readonly layout: Layout
  /** The drawing to cast: one coordinate space, whatever the page count. */
  readonly outline: PageOutline
}
