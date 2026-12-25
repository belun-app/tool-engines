/**
 * Front pages: covers, title pages and the like, pages that hold no run of text. The debug trace
 * marks them (`PageTrace.front`), so that the order of their words is measured apart: a cover has
 * no one right order.
 *
 * A page is a front page when it has text, fewer than `FRONT_ROWS` rows, and no region of running
 * text: `RUN_LINES` full lines in a row, each of the body's size (within `BODY_SIZE_PT`) and as
 * wide as `FULL_LINE` of the text width.
 */

import type { PageContent, TextStyle } from "./_pdf-page.js";

/** A page of this many rows or more is no front page. */
export const FRONT_ROWS = 30;
/** Full lines in a row that make a region of running text. */
export const RUN_LINES = 3;
/** A full line spans this share of the text width at least. */
export const FULL_LINE = 0.8;
/** A line of the body's size is set within this many points of it. */
export const BODY_SIZE_PT = 0.5;
/** Display type (_pdf-geom.ts `oneLine`). */
export { DISPLAY_RATIO, DISPLAY_WHITE_EM } from "./_pdf-geom.js";

/** The page is a front page; `width` is the width of the document's text, points. */
export function isFrontPage(page: PageContent, body: TextStyle, width: number): boolean {
  if (page.rows.length === 0 || page.rows.length >= FRONT_ROWS) return false;
  let run = 0;
  for (const r of page.rows) {
    const words = r.words;
    const wide = words.length > 0 && words[words.length - 1].x1 - words[0].x0 >= FULL_LINE * width;
    run = wide && Math.abs(r.size - body.size) <= BODY_SIZE_PT ? run + 1 : 0;
    if (run >= RUN_LINES) return false;
  }
  return true;
}
