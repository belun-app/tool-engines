/**
 * The page model of the PDF → Word layout: what the region segmenter (_pdf-segment.ts), the order
 * graph (_pdf-order.ts) and the line builder (_pdf-lines.ts) work on, and what they return.
 *
 * A `PageModel` is the free text of one page (words outside table and figure zones), the things
 * text flows around (zones, pictures), the drawn lines that separate parts of the page, and the measures of
 * the page and of the document. Every stage returns new objects and leaves the model as it is;
 * `toPageModel` freezes the model's own objects when asked (traces and tests), so that a stage
 * that writes to it fails at once.
 *
 * Every decision a stage takes that a reader might question (is this strip a gutter? does this
 * line end a paragraph?) is a `Decision`: the value, and the tests that led to it with the value
 * measured, the limit and the unit of both, so that a dump shows why.
 *
 * This module imports nothing at run time but `_pdf-geom.ts`.
 */

import { type Box, boxOf, centreInside } from "./_pdf-geom.js";
import type { Seg } from "./_pdf-lines.js";
import type { Metrics } from "./_pdf-metrics.js";
import type { PageContent, Picture, Row, Word } from "./_pdf-page.js";

/** The free text of a page and what it flows around. */
export interface PageModel {
  readonly index: number;
  readonly box: Box;
  /** Upright words outside zones, in the order of the page's rows. */
  readonly words: readonly Word[];
  /** Table and figure zones and pictures that stand in the text (floating pictures left out). */
  readonly obstacles: readonly Obstacle[];
  /** Drawn rules and the edges of frames that are no part of a table zone. */
  readonly rulings: readonly Ruling[];
  /** Sideways rows, passed through untouched. */
  readonly turned: readonly Row[];
  /** Measures of the page. */
  readonly metrics: Metrics;
  /** Measures of the whole document: the scale of every threshold (see `Scale`). */
  readonly doc: Metrics;
}

/** A drawn line of no thickness: horizontal (y0 = y1) or vertical (x0 = x1). */
export interface Ruling extends Box {
  readonly dir: "h" | "v";
}

/** A block of the page that text cannot run through. */
export interface Obstacle extends Box {
  readonly kind: "picture" | "table" | "figure" | "contents";
  /** Index in `PageContent.pictures` or in the page's table, figure or contents zones. */
  readonly ref: number;
}

/** What a length is measured in: see `Scale`. */
export type Unit = "em" | "step" | "gap" | "ratio" | "count";

/** One test behind a decision: the value measured, the limit it was held against, and the result. */
export interface Evidence {
  readonly rule: string;
  readonly value: number;
  readonly limit: number;
  readonly unit: Unit;
  readonly pass: boolean;
}

/** A value decided by tests, with the tests. */
export interface Decision<T> {
  readonly value: T;
  readonly evidence: readonly Evidence[];
}

/** What a region is to the page: the running text or a panel beside it. */
export type RegionRole = "body" | "sidebar";

/** A horizontal extent, points. */
export interface Span {
  readonly x0: number;
  readonly x1: number;
}

/** A white strip of a region the segmenter classed `table` (_pdf-segment.ts `Strip`). */
export interface TableStrip {
  /** The gutter: from the right edge of the left side to the left edge of the right side. */
  readonly x0: number;
  readonly x1: number;
  /** Extent of what stands on its two sides. */
  readonly y0: number;
  readonly y1: number;
  /** Pieces next to the gutter on each side: one per line. */
  readonly left: ReadonlyArray<{ readonly words: readonly Word[] }>;
  readonly right: ReadonlyArray<{ readonly words: readonly Word[] }>;
  /** The tests that classed it a table's (_pdf-segment.ts `classify`), for the trace. */
  readonly kind: Decision<string>;
}

/** A part of a page that is read as one flow of text: a column, a title, a panel. */
export interface Region {
  /** The smallest id of a glyph inside; see `regionId` for a region without glyphs. */
  readonly id: number;
  /** Bounding box of its words and obstacles. */
  readonly box: Box;
  /**
   * The piece of the page the segmenter cut for it: the cuts of a page do not overlap, and the
   * centre of each of its words and obstacles lies in its own (I2). `box` may reach past it by
   * what a word overhangs into a gutter.
   */
  readonly cut: Box;
  /**
   * The extent its text is measured against: the column it stands in, or the text area of the
   * page. Paragraph indents, alignment and fullness are taken against it.
   */
  readonly frame: Span;
  readonly role: Decision<RegionRole>;
  /** The band of columns the region is a column of (`Band.id`), -1 if none. */
  readonly band: number;
  /** Its column in that band, counted in reading order (from the right in RTL text). */
  readonly col: number;
  readonly words: readonly Word[];
  readonly obstacles: readonly Obstacle[];
  /**
   * The strips of the region the segmenter classed `table`, which it was not cut at: the
   * evidence of stage B of the table zones (`regionZones`).
   */
  readonly strips?: readonly TableStrip[];
  readonly scale: Scale;
}

/**
 * A stretch of the page set in columns. Bands nest: a column of one band can hold another band
 * (a figure across two of three columns splits them into two bands under it).
 */
export interface Band {
  readonly id: number;
  /** The band whose column holds this one, -1 at the top level of the page. */
  readonly parent: number;
  /** That column of the parent band; -1 at the top level. */
  readonly parentCol: number;
  /** The columns' extents, in reading order. */
  readonly spans: readonly Span[];
  /** Why the page was cut here: the strip or strips between the columns. */
  readonly evidence: readonly Evidence[];
  /**
   * The white space between its columns, left to right on the page: each gutter's x extent and
   * the band's y extent.
   */
  readonly gutters: readonly Box[];
}

/** The gutter of a strip between two columns, with the em of the box it was found in. */
export interface Gutter {
  readonly x0: number;
  readonly x1: number;
  readonly em: number;
}

/** What the segmenter found on a page. */
export interface Segmentation {
  /** Leaf regions, in the order the segmenter laid them out (top down, columns left to right). */
  readonly regions: readonly Region[];
  readonly bands: readonly Band[];
  /**
   * The gutters of the strips classed `columns` on their own page's evidence (not beside a zone,
   * not by the document's gutters): what the document's gutters are counted from.
   */
  readonly gutters: readonly Gutter[];
}

/**
 * The lengths a threshold is expressed in, for one box of text: `em` is the median size of its
 * words, `gap` the usual space between words, and `step` the usual distance between baselines,
 * both scaled from the document to that size.
 */
export interface Scale {
  readonly em: number;
  readonly gap: number;
  readonly step: number;
}

export type EdgeKind = "above" | "column" | "tag";

/** `from` is read before `to`; edges of more weight win a cycle. */
export interface Edge {
  readonly from: number;
  readonly to: number;
  readonly kind: EdgeKind;
  readonly weight: number;
}

/** The reading order of the regions of one page (node = `Region.id`). */
export interface OrderGraph {
  readonly nodes: readonly number[];
  readonly edges: readonly Edge[];
  /** Edges taken out to break cycles, with why. */
  readonly removed: readonly Decision<Edge>[];
  readonly order: readonly number[];
}

/* ------------------------------------------------------------------ *
 * Building the model
 * ------------------------------------------------------------------ */

/** Line spacing assumed when the document gives none, in em… */
export const DEFAULT_STEP_EM = 1.2;
/** …and the space between words, in em (a typical word space). */
export const DEFAULT_GAP_EM = 0.25;
/** The em of a page that has no text to measure it by, points (10 pt type). */
export const DEFAULT_EM = 10;

/**
 * The scale of a box of text whose median word size is `em`. The document's measures are used,
 * not the page's: on a page of tables the page's word gap is the gap between cells.
 */
export function scaleOf(em: number, doc: Metrics): Scale {
  const body = doc.bodySize || em;
  const ratio = body > 0 ? em / body : 1;
  return {
    em,
    gap: doc.wordGap > 0 ? doc.wordGap * ratio : DEFAULT_GAP_EM * em,
    step: doc.lineStep > 0 ? doc.lineStep * ratio : DEFAULT_STEP_EM * em,
  };
}

/** Where a region stands in the nesting of bands: (band, column) pairs, outermost first. */
export type BandPath = Array<{ band: number; col: number }>;

/** The band path of `region` (see `BandPath`). */
export function bandPath(region: Region, bands: readonly Band[]): BandPath {
  const out: BandPath = [];
  let band = region.band;
  let col = region.col;
  while (band >= 0) {
    out.unshift({ band, col });
    col = bands[band].parentCol;
    band = bands[band].parent;
  }
  return out;
}

/**
 * Id of a region: the smallest id of a real glyph in it (see _pdf-ids.ts). A region without one
 * (a picture, a table, a drawn bullet) gets a negative id from its rank among those regions,
 * top down and left to right, so that ids do not depend on the order words were read in.
 */
export function regionIds(regions: Array<{ words: readonly Word[]; box: Box }>): number[] {
  const ids = regions.map((r) => {
    let id = Number.POSITIVE_INFINITY;
    for (const w of r.words) for (const g of w.glyphs) if (g.id >= 0 && g.id < id) id = g.id;
    return id;
  });
  const bare = regions
    .map((r, i) => ({ r, i }))
    .filter(({ i }) => !Number.isFinite(ids[i]))
    .sort((a, b) => a.r.box.y0 - b.r.box.y0 || a.r.box.x0 - b.r.box.x0);
  for (const [rank, { i }] of bare.entries()) ids[i] = -1 - rank;
  return ids;
}

/** The four edges of a frame as rulings. */
function frameEdges(f: Box): Ruling[] {
  return [
    { dir: "h", x0: f.x0, x1: f.x1, y0: f.y0, y1: f.y0 },
    { dir: "h", x0: f.x0, x1: f.x1, y0: f.y1, y1: f.y1 },
    { dir: "v", x0: f.x0, x1: f.x0, y0: f.y0, y1: f.y1 },
    { dir: "v", x0: f.x1, x1: f.x1, y0: f.y0, y1: f.y1 },
  ];
}

export interface ModelOptions {
  /** Pictures that float beside the text: they are no obstacle. */
  floating?: ReadonlySet<Picture>;
  /** Words set apart from the page's text (upright asides): they are no part of the model. */
  apart?: ReadonlySet<Word>;
  /** Freeze the model's own objects (not the words, which belong to the page). */
  freeze?: boolean;
  /**
   * The boxes of the page's table zones: each an obstacle; the pictures inside them
   * belong to their cells. Their words are given in `apart`.
   */
  zones?: readonly Box[];
  /** The boxes of the page's figure zones: each an obstacle, its pictures its own. */
  figures?: readonly Box[];
  /** The boxes of the page's contents lists (_pdf-contents.ts): each an obstacle. */
  contents?: readonly Box[];
  /** With `zones`: the page's `tolX`, how far a rule of a table zone may stand outside its box. */
  tol?: number;
}

/**
 * The model of a page whose running lines are already taken out (as `layoutDocument` does).
 * Pictures inside a table zone belong to its cells and are no obstacle of their own, unless they
 * are drawn behind the text.
 */
export function toPageModel(
  page: PageContent,
  doc: Metrics,
  options: ModelOptions = {},
): PageModel {
  const words = page.rows.flatMap((r) => r.words.filter((w) => !options.apart?.has(w)));
  const obstacles: Obstacle[] = [];
  for (const [ref, z] of (options.zones ?? []).entries())
    obstacles.push({ kind: "table", ref, ...boxOf(z) });
  for (const [ref, f] of (options.figures ?? []).entries())
    obstacles.push({ kind: "figure", ref, ...boxOf(f) });
  for (const [ref, c] of (options.contents ?? []).entries())
    obstacles.push({ kind: "contents", ref, ...boxOf(c) });
  for (const [ref, p] of page.pictures.entries()) {
    if (options.figures?.some((f) => centreInside(p, f))) continue;
    if (options.floating?.has(p)) continue;
    if (options.zones?.some((z) => centreInside(p, z)) && !p.behind) continue;
    obstacles.push({ kind: "picture", ref, ...boxOf(p) });
  }
  // The rules of a table zone are its own: they cut nothing outside it.
  const tol = options.tol ?? 0;
  const free = (r: Box) =>
    !options.zones?.some(
      (z) => r.x0 >= z.x0 - tol && r.x1 <= z.x1 + tol && r.y0 >= z.y0 - tol && r.y1 <= z.y1 + tol,
    );
  const rulings: Ruling[] = [
    ...page.rules.filter(free).map((r): Ruling => ({ dir: "h", ...boxOf(r) })),
    ...page.vrules.filter(free).map((r): Ruling => ({ dir: "v", ...boxOf(r) })),
    ...page.frames.flatMap(frameEdges),
  ];
  const model: PageModel = {
    index: page.index,
    box: { x0: 0, y0: 0, x1: page.width, y1: page.height },
    words,
    obstacles,
    rulings,
    turned: page.turned,
    metrics: page.metrics,
    doc,
  };
  if (options.freeze) {
    for (const list of [obstacles, rulings]) for (const x of list) Object.freeze(x);
    Object.freeze(words);
    Object.freeze(obstacles);
    Object.freeze(rulings);
    Object.freeze(model.box);
    Object.freeze(model);
  }
  return model;
}

/** The gutters of all bands of a segmentation: white space no line of text runs across. */
export function gutterBoxes(seg: Segmentation): Box[] {
  return seg.bands.flatMap((b) => b.gutters);
}
