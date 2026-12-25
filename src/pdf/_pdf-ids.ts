/**
 * Stable identity of glyphs in the PDF → Word reader.
 *
 * Every glyph read from a page gets an id: its index in the order the page's content stream
 * draws it (`PageContent.glyphs[id]`). The id survives every copy the reader makes of a glyph
 * (scripts moved onto their line, drop caps, note marks), so a later stage can say where each
 * glyph of the page went: into which paragraph, note, header or footer, picture, or why it was
 * left out (see _pdf-debug.ts).
 *
 * A paragraph can hold text of several pages (a sentence that runs over a page break), so the ids
 * of a block are kept per page.
 *
 * This module imports nothing at run time.
 */

/** Id of a glyph the reader made up (a bullet drawn as a circle, a tick box): no glyph behind it. */
export const SYNTHETIC_GLYPH = -1;

/** Ids of glyphs of one page. */
export interface PageGlyphIds {
  /** Page index (0-based) in the PDF. */
  page: number;
  ids: number[];
}

/** Ids of glyphs, page by page, in reading order. */
export type GlyphIds = PageGlyphIds[];

/** Ids of the glyphs of some words of page `page`; made-up glyphs are left out. */
export function idsOfWords(
  page: number,
  words: Array<{ glyphs: Array<{ id: number }> }>,
): GlyphIds {
  const ids: number[] = [];
  for (const w of words) for (const g of w.glyphs) if (g.id !== SYNTHETIC_GLYPH) ids.push(g.id);
  return ids.length ? [{ page, ids }] : [];
}

/** Appends the ids of `from` to `to`, joining runs of one page. */
export function appendIds(to: GlyphIds, from: GlyphIds): void {
  for (const part of from) {
    const last = to[to.length - 1];
    if (last && last.page === part.page) last.ids.push(...part.ids);
    else to.push({ page: part.page, ids: [...part.ids] });
  }
}

/** All ids of `list` that are not in `known`, as one GlyphIds of page `page`. */
export function missingIds(page: number, list: number[], known: GlyphIds): GlyphIds {
  const seen = new Set<number>();
  for (const part of known) if (part.page === page) for (const id of part.ids) seen.add(id);
  const ids = list.filter((id) => id !== SYNTHETIC_GLYPH && !seen.has(id));
  return ids.length ? [{ page, ids }] : [];
}

/**
 * Why a glyph is in no block, note, header or footer. Declared where the reader decides it, so
 * that the conservation check can tell a decision from a loss.
 */
export type DropReason =
  /** Upright text drawn outside the page. */
  | "off-page"
  /** Text whose box lies wholly outside the clip path: nothing of it is seen. */
  | "clipped"
  /** Text at an angle other than a quarter turn: a watermark or a label on a picture. */
  | "diagonal"
  /** The same glyph drawn again a hair to the side ("poor man's bold"): the copy. */
  | "overprint"
  /** A sideways line of fewer than two characters. */
  | "turned-short"
  /** Head rows of a table printed again on the next page, which Word repeats by itself. */
  | "repeated-head"
  /** A running header or footer, or a slug (see _pdf-asides.ts), left out of the Word one. */
  | "running-removed"
  /** What is left of a running line beside it (a chapter title), removed with it. */
  | "running-title"
  /** The numbers of a printer's running line that vary from page to page, left out of it. */
  | "running-varies"
  /** A scanned page whose recognised text replaces what little text it had. */
  | "ocr-replaced"
  /** A leader (a run of dots) inside a table cell: Word lays out the cell. */
  | "leader"
  /** A number printed beside a line (_pdf-line-numbers.ts): no word of the text. */
  | "line-number"
  /** A line that says a footnote goes on over the page (`findNotices`): Word writes its own. */
  | "note-continued";

export interface DroppedGlyphs {
  page: number;
  ids: number[];
  reason: DropReason;
}
