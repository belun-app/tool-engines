/**
 * Reads the display list of a PDF page (see pdf-to-jpg.ts) as content rather than drawing:
 * words on baselines, ruled table grids, pictures, vector drawings and underlines.
 *
 * All coordinates are in points in the upright page a reader sees, with the origin at the
 * top left and y growing downwards.
 */

import { type ArabicLetters, foldPresentationForms } from "./_pdf-arabic.js";
import { readLines } from "./_pdf-bidi.js";
import { cjkFamily, symbolWordFont, wordFamily } from "./_pdf-font-decode.js";
import {
  BASELINE_TOLERANCE_EM,
  type Box,
  CONTAINS_SLACK_PT,
  HANG_DEPTH_EM,
  HANG_TOP_EM,
  INK_RISE_EM,
  PIECE_X_EM,
  RADICAL_TOP_EM,
  TOL_X_EM,
  area,
  boxOf,
  centreX,
  centreY,
  contains,
  glyphCentreX,
  glyphCentreY,
  intersect,
  joinsLine,
  overlaps,
  pointInBox,
  pointStrictlyInBox,
  sameBox,
  spanOverlap,
  textTop,
  touches,
  union,
  wordCentreY,
} from "./_pdf-geom.js";
import { type DropReason, type DroppedGlyphs, SYNTHETIC_GLYPH } from "./_pdf-ids.js";
import { BAR_PIECES, type MathAtom, PIECES, holdsMathChar } from "./_pdf-math.js";
import { type Metrics, measurePage, median, sortInPlace, textStep } from "./_pdf-metrics.js";
import { DEFAULT_STEP_EM } from "./_pdf-model.js";
import { PIECE_Y_EM, SHIFT_MAX_EM, classifyScripts } from "./_pdf-scripts.js";
import type { PageTags, Tag } from "./_pdf-tags.js";
import { buildWords, isUnspacedChar, overlapsApart } from "./_pdf-words.js";
import {
  type GlyphRun,
  type ImageSource,
  type Matrix,
  type Pagination,
  type PathCmd,
  type RenderedPage,
  pageViewport,
  uniformBit,
} from "./pdf-to-jpg.js";

export type { Box } from "./_pdf-geom.js";

/** How a piece of text looks. Colours are RRGGBB; "" means automatic (black). */
export interface TextStyle {
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  /** Colour behind white text, so that it stays readable on a white Word page. */
  shade: string;
  underline: boolean;
  strike: boolean;
  vert: "" | "superscript" | "subscript";
  link: string;
  /**
   * The family Word sets the run's Chinese, Japanese and Korean characters in (`w:eastAsia`):
   * that of the CJK font the PDF draws them in (`cjkFamily`); absent for any other font.
   */
  eastAsia?: string;
}

export interface Glyph {
  /**
   * Index of the glyph in the order the page draws it (`PageContent.glyphs[id]`), kept by every
   * copy; SYNTHETIC_GLYPH for a glyph the reader made up (see _pdf-ids.ts).
   */
  id: number;
  c: string;
  x: number;
  y: number;
  w: number;
  style: TextStyle;
  mono: boolean;
  hidden: boolean;
  tag?: Tag;
  /** The note this superscript mark leads to. */
  note?: number;
  /**
   * The glyph is drawn inside a pagination artifact of the PDF (`/Artifact <</Type /Pagination>>`):
   * what the producer says it is, a running head, foot or other furniture of the page.
   */
  artifact?: Pagination;
  /** Where a sideways glyph really is on the page. */
  at?: [number, number];
  /** Nothing tells which character this is: `c` is U+FFFD (see `GlyphRun.unmapped`). */
  unmapped?: true;
  /**
   * Printed white on the page itself: its style is made automatic (black) so that the text reads
   * on a white Word page; a running line keeps the white (`runningLine`).
   */
  white?: true;
  /**
   * The text operation that drew the glyph, counted on the page in stream order: glyphs of one
   * run are spaced by the PDF's own pen, glyphs of different runs only by where they landed.
   */
  run: number;
  /** Pen advance to the next glyph of the run, in points (see `GlyphRun.adv`). */
  adv: number;
  /** The advance of a space in the glyph's font, in points (see `sw` on text ops). */
  sw: number;
  /** Ts rise of the run, points, up positive; absent when there is none. */
  rise?: number;
  /**
   * The baseline of the text a raised or lowered glyph is set against (see _pdf-scripts.ts):
   * lines are built from it, so a mark joins its host's line whatever lies nearer.
   */
  hostY?: number;
  /**
   * The size a script was set at, for a glyph whose `style.size` is its host's (_pdf-scripts.ts):
   * absent on every other glyph. The parts of a fraction set in a line are marked scripts of the
   * line; read as a formula, a part is at the sizes it was set at (word-eq3-cambria-2col p2, `π²`
   * of `π²/6`: `𝜋` marked at 7 pt, its exponent `2` unmarked at 6 pt).
   */
  setSize?: number;
}

export interface Word {
  glyphs: Glyph[];
  x0: number;
  x1: number;
  /** Baseline. */
  y: number;
  size: number;
  text: string;
  tag?: Tag;
  /**
   * The word is a formula set in its line (`_pdf-math-lines.ts` `absorb`): its glyphs are the
   * atom's, its text the atom's linear text, and it is written as the atom.
   */
  atom?: MathAtom;
  /**
   * The word was read on a right-to-left page or in a right-to-left stretch of a line
   * (_pdf-bidi.ts).
   */
  rtl?: true;
  /**
   * The id of the glyph this word follows on its line with no space between: the white there is
   * what CJK typesetting sets between a Han or Kana character and a Latin letter or digit
   * (_pdf-words.ts `CJK_LATIN_GAP_EM`). The word stays a word of its own (the white may still
   * part two cells of a table); written after the word holding that glyph, it takes no space.
   */
  tightAfter?: number;
}

/** Words sharing a baseline, left to right. */
export interface Row {
  y: number;
  size: number;
  words: Word[];
}

export interface GridCell extends Box {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  shade: string;
}

export interface Grid extends Box {
  xs: number[];
  ys: number[];
  cells: GridCell[];
  color: string;
  width: number;
  /** The rules it was found from, as boxes of no thickness (`findGrids` only). */
  rules?: { h: Box[]; v: Box[] };
}

export interface Picture extends Box {
  source: ImageSource | null;
  ref: number | null;
  /** Clockwise, degrees. */
  rotate: number;
  flip: boolean;
  /** Fractions cut off each side by the clip path. */
  crop: { l: number; t: number; r: number; b: number } | null;
  /** Drawn behind text. */
  behind: boolean;
  /** A region of vector drawing to be rasterised; `source` is null. */
  vector: boolean;
}

/** A link annotation of a page: to the web (`url`), or inside the document (`to`, `url` ""). */
export interface LinkArea extends Box {
  url: string;
  /** The page an internal link leads to, 0-based. */
  to?: { page: number };
}

export interface PageContent {
  index: number;
  width: number;
  height: number;
  rows: Row[];
  /**
   * The lattices of drawn rules `findGrids` found and kept: evidence for the table zones
   * (_pdf-lattice.ts `pageZones`). No word is placed in their cells here.
   */
  lattices: Grid[];
  /** Horizontal rules that are no part of a table, a formula or an underline's word. */
  rules: Box[];
  /**
   * The rules of formulas (`findBars`): fraction bars, the bars of radicals, overlines. A bar is
   * no underline, strike-out, running rule or rule of a lattice (invariant M9).
   */
  bars: Bar[];
  /**
   * Vertical rules that are no part of a table, as boxes of no width: drawn column separators
   * and the sides of frames (the region segmenter, _pdf-segment.ts, treats them as solid).
   */
  vrules: Box[];
  /**
   * Boxes of colour (fills not near white) outside pictures: the shading of cells and panels. Their
   * sides are walls a table's column edges settle on (_pdf-lattice.ts `wallsOf`).
   */
  shades?: Box[];
  /**
   * Outlines of stroked shapes that are neither straight rules nor part of a table or drawing:
   * rounded frames around a panel or a sidebar. Their edges separate what is inside from what is
   * outside.
   */
  frames: Box[];
  pictures: Picture[];
  /** Sideways text, one row per baseline. */
  turned: Row[];
  /** Characters of text found, spaces excluded. */
  chars: number;
  /** No text at all, but something is drawn: a scan or text converted to curves. */
  scanned: boolean;
  /** The text came from an invisible OCR layer. */
  ocrLayer: boolean;
  lostGlyphs: number;
  skippedImages: number;
  /** Images drawn with part of their data missing (`RenderedPage.partialImages`). */
  partialImages: number;
  /** Words of recognised text on a picture: they go into the document as part of it. */
  drawnWords: number;
  /** Diagonal text (a watermark), which is left out. */
  stamped: boolean;
  /** The text was recognised: words are as wide as their ink and edges are a little off. */
  recognized?: boolean;
  /** Measures of the text of the page (`rows`), for thresholds relative to its type. */
  metrics: Metrics;
  /** Every glyph read from the page, in the order it is drawn: `glyphs[i].id === i`. */
  glyphs: Glyph[];
  /** The page's link annotations, web and internal, as given to `analyzePage`. */
  links?: LinkArea[];
  /** Glyphs left out on purpose, by reason (see _pdf-ids.ts). */
  dropped: DroppedGlyphs[];
  /**
   * The clip path would have left out every glyph of the page: its text was read as if
   * nothing clipped it (`readPage`).
   */
  unclipped?: boolean;
  /** The ink of the glyphs whose font's metrics give it, by glyph id (`InkBox`). */
  inks: ReadonlyMap<number, InkBox>;
  /** The letters that decide how the document reads yeh and heh (_pdf-arabic.ts). */
  arabicLetters?: ArabicLetters;
}

/**
 * Where a glyph's ink lies on the page, y down: known for the glyphs whose ink is not where
 * text's is (`RenderOptions.glyphInk`: read from the font's program, or TeX's tables for CMEX and
 * CMSY), kept where it hangs, rises or is a piece or bar (`keepsInk`). An OpenType math font's
 * size variants stand on their baseline and reach both ways; the pieces of a sign it builds of
 * pieces are joined on the glyph that carries the sign's character (`joinPieces`).
 */
export interface InkBox {
  top: number;
  bottom: number;
}

/** A rule of a formula, as a box of no thickness. */
export interface Bar {
  box: Box;
  kind: "fraction" | "radical" | "overline";
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function mul(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** "rgb(12,34,56)" to "0C2238"; near-black becomes "" (automatic). */
export function hexColor(css: string | null): string {
  const m = css?.match(/(\d+)\D+(\d+)\D+(\d+)/);
  if (!m) return "";
  const rgb = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (rgb.every((v) => v < 0x28)) return "";
  return rgb.map((v) => Math.min(255, v).toString(16).padStart(2, "0").toUpperCase()).join("");
}

function isNearWhite(hex: string): boolean {
  return hex !== "" && [0, 2, 4].every((i) => Number.parseInt(hex.slice(i, i + 2), 16) >= 0xf0);
}

/** The Word name of each font text is drawn in, by family, then by base font. */
const fontNames = new Map<string, Map<string, string>>();
let fontNamesKept = 0;
/** Font names kept at most: the cache starts again past it. */
const FONT_NAMES_KEPT = 1000;

/** `wordFontName`, read once for each family and base font. */
function wordFontNameOf(baseFont: string, family: string): string {
  const known = fontNames.get(family)?.get(baseFont);
  if (known !== undefined) return known;
  if (fontNamesKept >= FONT_NAMES_KEPT) {
    fontNames.clear();
    fontNamesKept = 0;
  }
  const name = wordFontName(baseFont, family);
  const names = fontNames.get(family) ?? new Map<string, string>();
  names.set(baseFont, name);
  fontNames.set(family, names);
  fontNamesKept++;
  return name;
}

/** The CJK family of each base font (`cjkFamily`), read once; started again past FONT_NAMES_KEPT. */
const eastAsiaNames = new Map<string, string | null>();

function eastAsiaOf(baseFont: string): string | null {
  const known = eastAsiaNames.get(baseFont);
  if (known !== undefined) return known;
  if (eastAsiaNames.size >= FONT_NAMES_KEPT) eastAsiaNames.clear();
  const family = cjkFamily(baseFont);
  eastAsiaNames.set(baseFont, family);
  return family;
}

/**
 * A family name Word understands for a PDF /BaseFont (`wordFamily`), else one for the renderer's
 * CSS guess `family`.
 */
export function wordFontName(baseFont: string, family: string): string {
  return (
    wordFamily(baseFont) ??
    (family.includes("Courier")
      ? "Courier New"
      : family.includes("Times")
        ? "Times New Roman"
        : "Arial")
  );
}

const PUA: Record<number, string> = {
  61623: "•",
  61607: "▪",
  61608: "◻",
  61551: "o",
  61558: "❖",
  61656: "➢",
  61664: "→",
  61692: "✓",
};

const LIGATURES: Record<number, string> = {
  64256: "ff",
  64257: "fi",
  64258: "fl",
  64259: "ffi",
  64260: "ffl",
  64261: "st",
  64262: "st",
};

/**
 * A glyph's text as Word should get it: control characters and zero-width marks out, Symbol's
 * private-use bullets and ligatures spelled out. U+FFFD stays: it holds the place of a glyph
 * nothing explains, so that "di?erent" stays one word. In a symbol or icon font Word is given by
 * name (`symbol`), a private-use value stays: the font draws it there (FontAwesome's U+F0E0 is
 * an envelope, not Wingdings' arrow).
 */
function cleanChar(c: string, symbol = false): string {
  // A printable ASCII character stays as it is.
  if (c.length === 1) {
    const code = c.charCodeAt(0);
    if (code >= 0x20 && code < 0x7f) return c;
  }
  let out = "";
  for (const ch of c) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x200b || code === 0xfeff) continue;
    out += (symbol ? undefined : PUA[code]) ?? LIGATURES[code] ?? (code === 0xa0 ? " " : ch);
  }
  return out;
}

/** A zero-width joiner or non-joiner (U+200D, U+200C). */
const isJoiner = (c: number) => c === 0x200c || c === 0x200d;

/**
 * A character after which a joiner changes nothing Word shows: a letter of Latin, Greek or
 * Cyrillic, a digit, a sign of punctuation or a space (an emoji, though a sign, is not one).
 * A joiner shapes only what follows a letter of a joining script (Arabic, Syriac, Mongolian),
 * of an Indic script, or an emoji; after these characters it at most chooses a ligature.
 */
const JOINS_NOTHING =
  /^(?:[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]|[\p{Zs}\p{Nd}\p{P}])$/u;
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
const MARK = /^\p{M}$/u;

/**
 * `text` without the joiners that change nothing (`JOINS_NOTHING`), `before` the character drawn
 * just before it ("" at the start of the page, where a joiner joins nothing either). Google Docs
 * printed by Chrome draws each word space as a non-joiner, the space and a non-joiner, each with
 * the advance of a space (dc-chrome-7416207): kept, the joiners fill the gap between the words.
 * Marks are passed over to the letter they sit on.
 */
function withoutIdleJoiners(text: string, before: string): string {
  let out = "";
  let prev = before;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (isJoiner(c)) {
      if (prev === "" || (JOINS_NOTHING.test(prev) && !PICTOGRAPH.test(prev))) continue;
    } else if (!MARK.test(ch)) prev = ch;
    out += ch;
  }
  return out;
}

/** The last character of `text` that is neither a joiner nor a mark; `before` when it has none. */
function lastBase(text: string, before: string): string {
  for (let i = text.length - 1; i >= 0; i--) {
    const code = text.charCodeAt(i);
    if (isJoiner(code)) continue;
    const pair = code >= 0xdc00 && code <= 0xdfff && i > 0;
    const ch = pair ? text.slice(i - 1, i + 1) : text[i];
    if (code < 0x300 || !MARK.test(ch)) return ch;
    if (pair) i--;
  }
  return before;
}

const isRtl = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x590 && c <= 0x8ff) || (c >= 0xfb1d && c <= 0xfdff) || (c >= 0xfe70 && c <= 0xfefc);
};

export function hasRtl(text: string): boolean {
  for (const ch of text) if (isRtl(ch)) return true;
  return false;
}

/* ------------------------------------------------------------------ *
 * Reading the display list
 * ------------------------------------------------------------------ */

interface Rule {
  /** Position across the line (y of a horizontal rule, x of a vertical one). */
  at: number;
  from: number;
  to: number;
  width: number;
  color: string;
  used: boolean;
}

/** The line a rule is drawn along, as a box of no thickness. */
function ruleBox(r: Rule, horizontal: boolean): Box {
  return horizontal
    ? { x0: r.from, y0: r.at, x1: r.to, y1: r.at }
    : { x0: r.at, y0: r.from, x1: r.at, y1: r.to };
}

interface Fill extends Box {
  color: string;
}

interface Shape extends Box {
  weight: number;
  filled: boolean;
}

interface Raw {
  /** Every glyph of the page in drawing order, whatever became of it: the id is the index. */
  all: Glyph[];
  /** Glyphs left out, and why. */
  drops: Map<number, DropReason>;
  glyphs: Glyph[];
  /** Text at 90, 180 or 270 degrees, in coordinates turned upright. */
  rotated: Glyph[];
  /** Where visible text at any other angle stands. */
  diagonal: Array<[number, number]>;
  h: Rule[];
  v: Rule[];
  fills: Fill[];
  shapes: Shape[];
  pictures: Picture[];
  /** The ink of the upright glyphs whose font's metrics give it, by glyph id. */
  inks: Map<number, InkBox>;
  /** The clip would have left out all the page's text, and its text was read without it. */
  unclipped: boolean;
}

/**
 * The box a clip path bounds, over its subpaths that draw a segment: a lone moveto bounds
 * nothing, and a path with no segment gives an inverted box, which clips everything away.
 */
function clipBox(path: PathCmd[], m: Matrix): Box {
  const b: Box = {
    x0: Number.POSITIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
  };
  const add = (px: number, py: number) => {
    const [x, y] = apply(m, px, py);
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
  };
  let start: [number, number] | null = null;
  for (const cmd of path) {
    if (cmd.c === "h") continue;
    if (cmd.c === "m") {
      start = cmd.p;
      continue;
    }
    if (start) add(start[0], start[1]);
    start = null;
    for (let i = 0; i < cmd.p.length; i += 2) add(cmd.p[i], cmd.p[i + 1]);
  }
  return b;
}

/**
 * How far a glyph's box reaches under its baseline and over it, em, for the clip: a descender,
 * and the top of a capital or an ascender (0.66 to 0.72 em in most faces). A line whose ascenders
 * alone would reach past the clip's edge shows no more than their tips: it is not seen
 * (tw-gov-174568-0 p6, the line under a cell; MuPDF bounds each glyph by its outline).
 */
const CLIP_DESCENT_EM = 0.2;
const CLIP_ASCENT_EM = 0.7;

/** No clip yet: every box is inside. */
const UNCLIPPED: Box = {
  x0: Number.NEGATIVE_INFINITY,
  y0: Number.NEGATIVE_INFINITY,
  x1: Number.POSITIVE_INFINITY,
  y1: Number.POSITIVE_INFINITY,
};

/**
 * The page box of a piece of a text run, from `from` to `to` along its baseline (text space)
 * and CLIP_DESCENT_EM under it to CLIP_ASCENT_EM over it: the box of its four corners.
 */
function runPieceBox(m: Matrix, from: number, to: number, rise: number, size: number): Box {
  const lo = rise - CLIP_DESCENT_EM * size;
  const hi = rise + CLIP_ASCENT_EM * size;
  const [ax, ay] = apply(m, from, lo);
  const [bx, by] = apply(m, to, lo);
  const [cx, cy] = apply(m, from, hi);
  const [dx, dy] = apply(m, to, hi);
  return {
    x0: Math.min(ax, bx, cx, dx),
    y0: Math.min(ay, by, cy, dy),
    x1: Math.max(ax, bx, cx, dx),
    y1: Math.max(ay, by, cy, dy),
  };
}

/**
 * The page box of a glyph, for the clip: along its advance, either way (a negative size or Tz
 * draws it backwards), or for a font that writes downward its real place (`GlyphRun.vert`):
 * down its vertical advance from the pen, half its width to each side.
 */
function glyphClipBox(m: Matrix, g: GlyphRun, rise: number, size: number): Box {
  const w = g.w ?? 0;
  if (!g.vert) return runPieceBox(m, Math.min(g.x, g.x + w), Math.max(g.x, g.x + w), rise, size);
  const { x, y, h } = g.vert;
  const half = Math.abs(w) / 2;
  const lo = y + rise - Math.max(h, 0);
  const hi = y + rise - Math.min(h, 0);
  const [ax, ay] = apply(m, x - half, lo);
  const [bx, by] = apply(m, x + half, lo);
  const [cx, cy] = apply(m, x - half, hi);
  const [dx, dy] = apply(m, x + half, hi);
  return {
    x0: Math.min(ax, bx, cx, dx),
    y0: Math.min(ay, by, cy, dy),
    x1: Math.max(ax, bx, cx, dx),
    y1: Math.max(ay, by, cy, dy),
  };
}

/** The box lies wholly outside the clip: not even its edge is inside. */
const outsideOf = (b: Box, clip: Box) =>
  b.x1 <= clip.x0 || b.x0 >= clip.x1 || b.y1 <= clip.y0 || b.y0 >= clip.y1;
/** The box lies wholly inside the clip. */
const insideOf = (b: Box, clip: Box) =>
  b.x0 >= clip.x0 && b.x1 <= clip.x1 && b.y0 >= clip.y0 && b.y1 <= clip.y1;

/** Subpaths as view-space points; `curved` when any segment is a Bézier. */
function subpaths(path: PathCmd[], m: Matrix) {
  const out: Array<{ pts: Array<[number, number]>; closed: boolean; curved: boolean }> = [];
  for (const cmd of path) {
    if (cmd.c === "m") out.push({ pts: [apply(m, ...cmd.p)], closed: false, curved: false });
    const last = out[out.length - 1];
    if (!last) continue;
    if (cmd.c === "l") last.pts.push(apply(m, ...cmd.p));
    else if (cmd.c === "b") {
      last.curved = true;
      // Control points bound the curve; its end points alone can lie on one line.
      for (let i = 0; i < 6; i += 2) last.pts.push(apply(m, cmd.p[i], cmd.p[i + 1]));
    } else if (cmd.c === "h") last.closed = true;
  }
  return out;
}

const THIN = 2.6;

/**
 * The colour an image paints everywhere, as a CSS colour, or null: a stencil every sample of
 * which paints (in the fill colour), or a raster whose samples are all one opaque colour. A JPEG
 * is not decoded here: null.
 */
function solidColour(image: ImageSource): string | null {
  if (image.kind === "stencil") return image.bits.every((b) => b === 1) ? image.color : null;
  if (image.kind !== "rgba") return null;
  if (image.oneBit) {
    const bit = uniformBit(image.width, image.height, image.oneBit);
    return bit === null ? null : bit === image.oneBit.white ? "rgb(255,255,255)" : "rgb(0,0,0)";
  }
  const d = image.data;
  if (d[3] !== 255) return null;
  for (let i = 4; i < d.length; i += 4)
    if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2] || d[i + 3] !== 255) return null;
  return `rgb(${d[0]},${d[1]},${d[2]})`;
}

/**
 * The page's content (`readOps`), its text under the clip path; but when the clip would leave
 * out every glyph of a page that has text, the text is read as if nothing clipped it
 * (`Raw.unclipped`): a page read empty loses more than one read with text it does not show.
 */
function readPage(page: RenderedPage, tags?: PageTags): Raw {
  const raw = readOps(page, tags, true);
  let clipped = false;
  for (const reason of raw.drops.values()) if (reason === "clipped") clipped = true;
  if (!clipped) return raw;
  const seen = (g: Glyph) => g.c.trim() !== "";
  if (raw.glyphs.some(seen) || raw.rotated.some(seen)) return raw;
  if (!raw.all.some((g) => seen(g) && raw.drops.get(g.id) === "clipped")) return raw;
  const all = readOps(page, tags, false);
  all.unclipped = true;
  return all;
}

function readOps(page: RenderedPage, tags: PageTags | undefined, textClip: boolean): Raw {
  const vp = pageViewport(page, 1);
  const base = vp.transform;
  const raw: Raw = {
    all: [],
    drops: new Map(),
    glyphs: [],
    rotated: [],
    diagonal: [],
    h: [],
    v: [],
    fills: [],
    shapes: [],
    pictures: [],
    inks: new Map(),
    unclipped: false,
  };
  const pageBox: Box = { x0: 0, y0: 0, x1: vp.width, y1: vp.height };
  let clip = pageBox;
  const clips: Box[] = [];
  // The clip without the page's box: text off the page is told apart from text clipped away.
  let shown = UNCLIPPED;
  const shownClips: Box[] = [];
  let runs = 0;
  // The last character drawn, for the joiners after it (`withoutIdleJoiners`).
  let drawn = "";

  const rule = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    width: number,
    color: string,
  ): boolean => {
    const c = {
      x0: Math.max(Math.min(ax, bx), clip.x0),
      x1: Math.min(Math.max(ax, bx), clip.x1),
      y0: Math.max(Math.min(ay, by), clip.y0),
      y1: Math.min(Math.max(ay, by), clip.y1),
    };
    if (Math.abs(ay - by) < 0.7) {
      if (c.x1 - c.x0 >= 2 && c.y1 - c.y0 > -1)
        raw.h.push({ at: (ay + by) / 2, from: c.x0, to: c.x1, width, color, used: false });
      return true;
    }
    if (Math.abs(ax - bx) < 0.7) {
      if (c.y1 - c.y0 >= 2 && c.x1 - c.x0 > -1)
        raw.v.push({ at: (ax + bx) / 2, from: c.y0, to: c.y1, width, color, used: false });
      return true;
    }
    return false;
  };

  // A painted rectangle: a thin one is a rule, a larger one a fill (a box of colour).
  const paintBox = (box: Box, color: string, alpha: number) => {
    const w = box.x1 - box.x0;
    const h = box.y1 - box.y0;
    if (w < 0 || h < 0) return;
    if (h <= THIN && w > 2 * h && w >= 3) {
      const y = centreY(box);
      rule(box.x0, y, box.x1, y, h, color);
    } else if (w <= THIN && h > 2 * w && h >= 3) {
      const x = centreX(box);
      rule(x, box.y0, x, box.y1, w, color);
    } else if (w > 1 && h > 1 && alpha > 0.05) raw.fills.push({ ...box, color });
  };

  for (const op of page.ops) {
    switch (op.t) {
      case "save":
        clips.push(clip);
        shownClips.push(shown);
        break;
      case "restore":
        clip = clips.pop() ?? clip;
        shown = shownClips.pop() ?? shown;
        break;
      case "clip": {
        const box = clipBox(op.path, base);
        clip = intersect(clip, box);
        shown = intersect(shown, box);
        break;
      }

      case "fill": {
        const color = hexColor(op.color) || "000000";
        for (const sub of subpaths(op.path, base)) {
          const xs = sub.pts.map((p) => p[0]);
          const ys = sub.pts.map((p) => p[1]);
          const box = intersect(clip, {
            x0: Math.min(...xs),
            y0: Math.min(...ys),
            x1: Math.max(...xs),
            y1: Math.max(...ys),
          });
          const w = box.x1 - box.x0;
          const h = box.y1 - box.y0;
          if (w < 0 || h < 0) continue;
          const straight =
            !sub.curved &&
            sub.pts.length <= 5 &&
            sub.pts.every((p, i) => {
              const q = sub.pts[(i + 1) % sub.pts.length];
              return Math.abs(p[0] - q[0]) < 0.5 || Math.abs(p[1] - q[1]) < 0.5;
            });
          if (straight) paintBox(box, color, op.alpha);
          else if (w > 0.5 && h > 0.5) {
            raw.shapes.push({ ...box, weight: Math.max(1, sub.pts.length / 16), filled: true });
          }
        }
        break;
      }

      case "stroke": {
        const color = hexColor(op.color) || "000000";
        for (const sub of subpaths(op.path, base)) {
          let odd = sub.curved;
          const pts = sub.closed && sub.pts.length > 2 ? [...sub.pts, sub.pts[0]] : sub.pts;
          if (!sub.curved) {
            for (let i = 0; i + 1 < pts.length; i++) {
              if (!rule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], op.width, color))
                odd = true;
            }
          }
          if (odd) {
            const xs = pts.map((p) => p[0]);
            const ys = pts.map((p) => p[1]);
            const box = intersect(clip, {
              x0: Math.min(...xs),
              y0: Math.min(...ys),
              x1: Math.max(...xs),
              y1: Math.max(...ys),
            });
            if (box.x1 >= box.x0 && box.y1 >= box.y0)
              raw.shapes.push({ ...box, weight: Math.max(1, pts.length / 16), filled: false });
          }
        }
        break;
      }

      case "text": {
        const m = mul(op.m, base);
        const flip = op.size < 0 ? -1 : 1;
        const along = Math.hypot(m[0], m[1]) || 1;
        const size = Math.abs(op.size) * Math.hypot(m[2], m[3]);
        if (!(size > 0.5) || size > 2000) break;
        const angle = Math.atan2(m[1] * flip, m[0] * flip);
        const style: TextStyle = {
          font: wordFontNameOf(op.fontName ?? "", op.family),
          size: Math.round(size * 2) / 2 || 0.5,
          bold: op.weight === "bold" || (op.fill !== null && op.stroke !== null),
          italic: op.style === "italic",
          color: hexColor(op.fill ?? op.stroke),
          shade: "",
          underline: false,
          strike: false,
          vert: "",
          link: "",
        };
        const eastAsia = eastAsiaOf(op.fontName ?? "");
        if (eastAsia !== null) style.eastAsia = eastAsia;
        const mono = op.mono === true;
        const symbol = symbolWordFont(op.fontName) !== null;
        const upright = Math.abs(angle) < 0.035;
        const run: Glyph[] = [];
        const tag = op.mark ? tags?.get(op.mark) : undefined;
        const runIndex = runs++;
        const sw = Math.abs(op.sw ?? 0) * along;
        const rise = op.rise * flip * Math.hypot(m[2], m[3]);
        // A glyph whose box lies wholly outside the clip is not seen (a page drawn again under
        // a band of it, a chart's labels past its plot); one partly inside is kept. The run's
        // box is tried first: most runs are wholly inside.
        let whole: Box;
        if (op.glyphs[0]?.vert) {
          whole = glyphClipBox(m, op.glyphs[0], op.rise, op.size);
          for (const g of op.glyphs) whole = union(whole, glyphClipBox(m, g, op.rise, op.size));
        } else {
          let from = Number.POSITIVE_INFINITY;
          let to = Number.NEGATIVE_INFINITY;
          for (const g of op.glyphs) {
            const w = g.w ?? 0;
            from = Math.min(from, g.x, g.x + w);
            to = Math.max(to, g.x, g.x + w);
          }
          whole = runPieceBox(m, from, to, op.rise, op.size);
        }
        const clipping = textClip && !insideOf(whole, shown);
        const allOut = clipping && outsideOf(whole, shown);
        const outside = (g: GlyphRun) =>
          allOut || outsideOf(glyphClipBox(m, g, op.rise, op.size), shown);
        const onPage = (g: Glyph) =>
          g.x + g.w > -2 && g.x < vp.width + 2 && g.y > -2 && g.y - size * 0.5 < vp.height + 2;
        /** The glyph that takes the rest of an /ActualText span: the last one kept. */
        let carrier: Glyph | undefined;
        /** The first glyph of an /ActualText span, clipped: the span's text waits for one seen. */
        let head: Glyph | undefined;
        for (let k = 0; k < op.glyphs.length; k++) {
          const g = op.glyphs[k];
          let c = cleanChar(g.c, symbol);
          if (c.includes("\u200c") || c.includes("\u200d")) c = withoutIdleJoiners(c, drawn);
          drawn = lastBase(c, drawn);
          const [px, py] = apply(m, g.x, op.rise);
          const w = Math.abs(g.w ?? 0) * along;
          if (c === "" && g.spanned && head && !outside(g)) {
            // The span's first glyph is clipped and this one is seen: the text goes on it.
            raw.drops.delete(head.id);
            head.x = flip < 0 ? px - w : px;
            head.y = py;
            head.w = w;
            head.adv = Math.abs(g.adv ?? g.w ?? 0) * along;
            carrier = head;
            head = undefined;
            run.push(carrier);
            continue;
          }
          if (c === "") {
            // The rest of an /ActualText span: its box widens the glyph that carries the text.
            const last = carrier;
            if (g.spanned && last && flip > 0) {
              last.w = Math.max(last.w, px + w - last.x);
              last.adv += Math.abs(g.adv ?? 0) * along;
            }
            continue;
          }
          const glyph: Glyph = {
            id: raw.all.length,
            c,
            x: flip < 0 ? px - w : px,
            y: py,
            w,
            style,
            mono,
            hidden: !!op.hidden,
            tag,
            run: runIndex,
            adv: Math.abs(g.adv ?? g.w ?? 0) * along,
            sw,
            // Every field a glyph may get later is there from the start, unset: glyphs of one
            // shape keep the hot loops over them fast (spreads here cost a third of the reading).
            unmapped: g.unmapped ? true : undefined,
            rise: rise || undefined,
            hostY: undefined,
            note: undefined,
            artifact: op.artifact,
          };
          raw.all.push(glyph);
          head = undefined;
          // Upright text off the page is told so below, clipped or not.
          if (clipping && outside(g) && !(upright && !onPage(glyph))) {
            raw.drops.set(glyph.id, "clipped");
            carrier = undefined;
            // The rest of an /ActualText span may be seen: the first of it takes the text.
            if (op.glyphs[k + 1]?.spanned) head = glyph;
            continue;
          }
          carrier = glyph;
          run.push(glyph);
          // Where the ink is, when the font says and it leaves the line (`keepsInk`): the glyph's
          // origin is its baseline, and TeX's extension glyphs hang from an origin at their
          // top.
          if (g.ink && upright && flip > 0 && keepsInk(c, g.ink))
            raw.inks.set(glyph.id, { top: py - g.ink[1] * size, bottom: py - g.ink[0] * size });
        }
        if (upright) {
          for (const g of run) {
            if (onPage(g)) raw.glyphs.push(g);
            else raw.drops.set(g.id, "off-page");
          }
        } else if (run.length > 0) {
          // Turned text: lay it out along its own baseline, starting where it starts.
          const ux = Math.cos(angle);
          const uy = Math.sin(angle);
          const turned = run.map((g) => ({
            ...g,
            x: g.x * ux + g.y * uy,
            y: g.y * ux - g.x * uy,
            at: [g.x, g.y] as [number, number],
          }));
          const quarter = Math.abs(angle / (Math.PI / 2) - Math.round(angle / (Math.PI / 2)));
          const seen = turned.filter((g) => !g.hidden);
          if (quarter < 0.06) raw.rotated.push(...seen);
          else {
            raw.diagonal.push(...seen.filter((g) => g.c.trim()).map((g) => g.at));
            for (const g of seen) raw.drops.set(g.id, "diagonal");
          }
        }
        break;
      }

      case "image": {
        const m = mul(op.m, base);
        const w = Math.hypot(m[0], m[1]);
        const h = Math.hypot(m[2], m[3]);
        const corners = [apply(m, 0, 0), apply(m, 1, 0), apply(m, 0, 1), apply(m, 1, 1)];
        const full: Box = {
          x0: Math.min(...corners.map((c) => c[0])),
          y0: Math.min(...corners.map((c) => c[1])),
          x1: Math.max(...corners.map((c) => c[0])),
          y1: Math.max(...corners.map((c) => c[1])),
        };
        // An upright image of one colour paints its rectangle, as a fill of it would: dvips and
        // Ghostscript draw every rule of a page, fraction bars included, as a 1 x 1 stencil
        // stretched to the rule (arXiv's PostScript route).
        const colour = solidColour(op.image);
        const upright =
          (Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9) ||
          (Math.abs(m[0]) < 1e-9 && Math.abs(m[3]) < 1e-9);
        if (colour !== null && upright) {
          paintBox(intersect(clip, full), hexColor(colour) || "000000", op.alpha);
          break;
        }
        const box = intersect(intersect(clip, pageBox), full);
        if (box.x1 - box.x0 < 4 || box.y1 - box.y0 < 4 || w < 1 || h < 1) break;
        const det = m[0] * m[3] - m[1] * m[2];
        const rotate = Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI);
        const fw = full.x1 - full.x0;
        const fh = full.y1 - full.y0;
        const cut = {
          l: (box.x0 - full.x0) / fw,
          t: (box.y0 - full.y0) / fh,
          r: (full.x1 - box.x1) / fw,
          b: (full.y1 - box.y1) / fh,
        };
        const cropped = Object.values(cut).some((v) => v > 0.01);
        raw.pictures.push({
          ...(cropped && rotate === 0 ? box : full),
          source: op.image,
          ref: op.ref ?? null,
          rotate,
          // An upright PDF image has y up, so its matrix mirrors once on the way to the screen.
          flip: det > 0,
          crop: cropped && rotate === 0 ? cut : null,
          behind: false,
          vector: false,
        });
        break;
      }
    }
  }
  return raw;
}

/* ------------------------------------------------------------------ *
 * Ruled tables
 * ------------------------------------------------------------------ */

/**
 * The least reach of rules that meet in a lattice, points: how far apart a producer sets the
 * pieces of one drawing. Strokes stop half their width short of the rule they meet, and the two
 * lines of a double rule stand about 2.4 pt apart, the lattices above and under it each ending on
 * one of them (nist-fips197 p13: 2.6 pt from a stroke's end to the other line; at the page's
 * tolX of 2.4 pt the table falls into two). Larger type draws larger: the reach is the page's
 * tolX when that is more.
 */
const RULE_REACH_PT = 3;

/**
 * An underline lies this far under its word's baseline, in em of the word (negative: above); a
 * strike-out this far above it. Named for `findBars`, whose overline must stand higher than a
 * strike-out.
 */
const UNDER_FROM_EM = -0.02;
const UNDER_TO_EM = 0.28;
const STRIKE_FROM_EM = 0.18;
const STRIKE_TO_EM = 0.42;

/**
 * How far an overline stands over the top of the text under it, in em of the text: an accent's
 * reach. TeX sets an overline three rule widths (0.12 em) over its base's height.
 */
export const ACCENT_GAP = 0.3;

/**
 * How far a radical bar stands over the top of its radicand, in em of the radicand. TeX
 * leaves θ + x-height/4 (0.15 em in display style) and, when the sign it picks is taller than the
 * radicand needs, half the excess more: the sizes of CMEX's and STIX's signs
 * step by 0.6 em, so up to 0.3 em. Measured from the estimated top (ASCENT_EM), which lies over
 * a digit's or a lower-case letter's real one.
 */
const RADICAL_GAP = 0.5;

/** A glyph that draws ink: one that is no white space. */
const NON_BLANK = /\S/;

/**
 * The page gate of `findBars`, for speed: a page whose words hold no
 * mathematical character (`holdsMathChar`: a `<` and the `>` after it in one word are brackets)
 * has no bar, and its rules are read as plain rules. Asked only of a page with a free rule; it
 * stops at the first evidence. A radical is never lost (`√` is the evidence); on a page with no
 * sign at all, a stacked fraction of digits or words keeps its bar as a rule, and an overline over
 * the letters of prose is no bar (eu-32026l2450-bg p7: the rule over a footnote, a false overline).
 */
function mayHoldBars(h: readonly Rule[], rows: readonly Row[]): boolean {
  if (!h.some((r) => !r.used)) return false;
  for (const row of rows) for (const w of row.words) if (holdsMathChar(w.text)) return true;
  return false;
}

/**
 * The rules of formulas, from the page's horizontal rules (none of a lattice) and the text after
 * the rows are built. A glyph is read for a bar when its baseline, or a script's line's (`hostY`:
 * the subscript of a denominator lies further from the bar than its line), lies within its reach
 * of it:
 * DEFAULT_STEP_EM of its own size, no more than the page's line step (TeX sets the baselines of
 * a fraction's parts within 1 em of the bar; a double-spaced page's step of 2 em would take the
 * line above into a numerator). A step under the page's em is no step of its text but of its
 * stacks (`textStep`: arxiv-2611.24756 p7) and caps nothing.
 *
 * - a **radical bar** starts where a "√" ends (within `tolX`, the page's signs looked up whatever
 *   their size: a tall root is a taller glyph at the same size, its baseline under the bar by
 *   more than its own size), lies over the sign's baseline, and the top of the text under it
 *   (within its extent) is within RADICAL_GAP of it; and that text, the radicand, runs down to
 *   the sign's line, its baselines within reach of one another. Of several such rules from one
 *   sign (a fraction under the root starts there too) the highest is the root's. A sign whose
 *   ink is known and does not hang (an OpenType size variant, or a sign of pieces: `joinPieces`)
 *   has its bar where its outline ends: a rule that starts where the sign ends and lies within
 *   RADICAL_TOP_EM of the top of its ink, the highest of several, with no reach asked
 *   (Word's tall radical stands near the main baseline and its bar 2 em over it, out
 *   of every line's reach, word-eq1-calibri (6), `√(1+√(1+√x))`). A sign that hangs (TeX's) or
 *   whose ink is not known is read by the radicand;
 * - a **fraction bar** has a part above it and a part under it: the glyphs inside its extent
 *   whose baselines lie within reach of it. Each part is centred on the bar within `tolX` (TeX
 *   and Word centre numerator and denominator), as a whole or by its line nearest the bar with
 *   the scripts on it (the next line of a display can stand within reach of a small
 *   denominator); the wider fills it (TeX makes the rule as wide as the wider part). A baseline whose text runs on past an end of the bar is a line of
 *   text, no part (the lines above and under an underlined word). And the fraction stands in a
 *   line: text beside it, within reach of its ends, has its baseline under the bar and nearer
 *   to it than to the denominator's (TeX: 0.25 em under, the denominator 0.345 em or more under
 *   that), a script of the denominator read on its host's baseline when the host is in the
 *   denominator (the limits of a sum under the bar). An underlined word, its line and the line
 *   under it have none there; nor have two
 *   numbers stacked in a column. A part that holds a fraction stands further from its bar than
 *   a line's reach (`nestedOf`): the glyphs within reach of a rule nested in it are the part's
 *   too, and a nested fraction bar is evidence enough without text beside. A fraction beside
 *   another one on its axis needs no text beside either (a product of fractions);
 * - an **overline** has only a part under it, as for a fraction, whose top it lies over by at
 *   most ACCENT_GAP, and higher over its baseline than a strike-out; nothing within reach above
 *   it; and text beside it on its part's baseline (a rule over a footer line, which the line
 *   fills, has none).
 *
 * A bar on a drawing or inside a picture is part of it (`analyzePage` drops it there).
 *
 * `tolX` is TOL_X_EM of the size of the glyphs tested: a fraction in a footnote is measured in the
 * footnote's em, not the page's.
 */

function findBars(
  h: Rule[],
  rows: Row[],
  metrics: Metrics,
  inks: ReadonlyMap<number, InkBox>,
): Map<Rule, Bar["kind"]> {
  const bars = new Map<Rule, Bar["kind"]>();
  const free = h.filter((r) => !r.used);
  if (free.length === 0) return bars;
  const tolOf = (g: Glyph) => TOL_X_EM * g.style.size;
  const tolFor = (gs: Glyph[]) => TOL_X_EM * Math.max(...gs.map((g) => g.style.size));
  // A step under the page's em is its stacks', no cap (`textStep`).
  const step = textStep(metrics) || Number.POSITIVE_INFINITY;
  const reachOf = (g: Glyph) => Math.min(DEFAULT_STEP_EM * g.style.size, step);
  let size = 0;
  for (const row of rows) size = Math.max(size, row.size);
  const reach = Math.min(DEFAULT_STEP_EM * size, step);
  // A script is read on its own baseline or its line's (`hostY`), at most SHIFT_MAX_EM apart.
  const lineOf = (g: Glyph) => g.hostY ?? g.y;
  const band = reach + SHIFT_MAX_EM * size;
  // Only glyphs within reach of some rule are read (most pages have a rule or two): the rules'
  // heights sorted, the first at `top - band` or lower looked up.
  const ats = free.map((r) => r.at).sort((a, b) => a - b);
  const inBand = (top: number, bottom: number) => {
    let lo = 0;
    let hi = ats.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ats[mid] < top - band) lo = mid + 1;
      else hi = mid;
    }
    return lo < ats.length && ats[lo] <= bottom + band;
  };
  const ink: Glyph[] = [];
  const roots: Glyph[] = [];
  const all: Glyph[] = [];
  // Glyphs whose ink box is known (TeX's big operators and tall delimiters): what stands beside a
  // fraction set against them is their ink, wherever their origin is.
  // Found when a rule first asks for them.
  let inkedIs: Glyph[] | null = null;
  const inked = () => {
    if (!inkedIs) {
      inkedIs = [];
      if (inky)
        for (const row of rows)
          for (const w of row.words) for (const g of w.glyphs) if (inks.has(g.id)) inkedIs.push(g);
    }
    return inkedIs;
  };
  const isInk = (g: Glyph) => g.id !== SYNTHETIC_GLYPH && NON_BLANK.test(g.c);
  const inky = inks.size > 0;
  const hangs = (g: Glyph) => inky && glyphHangs(g, inks);
  for (const row of rows) {
    // A row none of whose baselines is within reach of a rule is passed over whole.
    let top = Number.POSITIVE_INFINITY;
    let bottom = Number.NEGATIVE_INFINITY;
    for (const w of row.words)
      for (const g of w.glyphs) {
        if (g.y < top) top = g.y;
        if (g.y > bottom) bottom = g.y;
        if (g.c === "√" && g.id !== SYNTHETIC_GLYPH) roots.push(g);
      }
    if (!inBand(top, bottom)) continue;
    // A rule within reach of both its highest and its lowest baseline is within reach of all.
    const whole = inBand(bottom, top);
    for (const w of row.words)
      for (const g of w.glyphs) if ((whole || inBand(g.y, g.y)) && isInk(g)) ink.push(g);
  }
  if (ink.length === 0) return bars;
  // Every glyph of the page, for the radicands (pages with a root only).
  if (roots.length > 0)
    for (const row of rows)
      for (const w of row.words) for (const g of w.glyphs) if (isInk(g)) all.push(g);
  ink.sort((a, b) => a.y - b.y);
  const ys = ink.map((g) => g.y);
  const from = (y: number) => {
    let lo = 0;
    let hi = ys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ys[mid] < y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  // The glyphs within reach of a rule and within reach (or tolX) of its ends.
  const nearOf = (r: Rule) =>
    ink.slice(from(r.at - band), from(r.at + band + 1e-6)).filter((g) => {
      const reach = reachOf(g);
      const d = Math.max(reach, tolOf(g));
      // A glyph that hangs is as far from the rule as its ink is.
      const box = hangs(g) ? (inks.get(g.id) as InkBox) : null;
      const off = box
        ? Math.max(0, box.top - r.at, r.at - box.bottom)
        : Math.min(Math.abs(g.y - r.at), Math.abs(lineOf(g) - r.at));
      return off <= reach && g.x + g.w >= r.from - d && g.x <= r.to + d;
    });
  const insideOf = (r: Rule) => (g: Glyph) =>
    g.x >= r.from - tolOf(g) && g.x + g.w <= r.to + tolOf(g);
  const near = new Map<Rule, Glyph[]>();
  const nearCached = (r: Rule) => {
    let gs = near.get(r);
    if (!gs) {
      gs = nearOf(r);
      near.set(r, gs);
    }
    return gs;
  };

  // A root's radicand runs down from its bar to the sign's line: its baselines, inside the bar's
  // extent, follow one another within reach until one is within reach of the sign's baseline.
  if (roots.length > 0) all.sort((a, b) => a.y - b.y);
  const reachesSign = (r: Rule, sign: Glyph, inside: (g: Glyph) => boolean) => {
    let at = r.at;
    for (const g of all) {
      if (at >= sign.y - reachOf(sign)) return true;
      if (g.y <= r.at || !inside(g)) continue;
      if (g.y - at > reachOf(g)) return false;
      at = Math.max(at, g.y);
    }
    return at >= sign.y - reachOf(sign);
  };
  for (const sign of roots) {
    let root: Rule | null = null;
    const signInk = inks.get(sign.id);
    if (signInk && !inkHangs(sign, signInk)) {
      for (const r of free) {
        if (Math.abs(r.from - (sign.x + sign.w)) > tolOf(sign)) continue;
        if (Math.abs(r.at - signInk.top) > RADICAL_TOP_EM * sign.style.size) continue;
        if (!root || r.at < root.at) root = r;
      }
      if (root) bars.set(root, "radical");
      continue;
    }
    for (const r of free) {
      if (Math.abs(r.from - (sign.x + sign.w)) > tolOf(sign) || r.at >= sign.y) continue;
      const inside = insideOf(r);
      const under = nearCached(r).filter((g) => g.y > r.at && inside(g));
      if (!under.some((g) => r.at >= textTop(g.y, g.style.size) - RADICAL_GAP * g.style.size))
        continue;
      if (!reachesSign(r, sign, inside)) continue;
      if (!root || r.at < root.at) root = r;
    }
    if (root) bars.set(root, "radical");
  }

  // Whether text stands beside a rule, within reach of it and of its ends: read off the glyphs
  // within its band, before its parts are (most rules of a form or a table have none).
  const besideAny = (r: Rule, inside: (g: Glyph) => boolean) => {
    for (let k = from(r.at - band), end = from(r.at + band + 1e-6); k < end; k++) {
      const g = ink[k];
      const reach = reachOf(g);
      if (inside(g) || g.x + g.w < r.from - reach || g.x > r.to + reach) continue;
      const box = hangs(g) ? (inks.get(g.id) as InkBox) : null;
      const off = box
        ? Math.max(0, box.top - r.at, r.at - box.bottom)
        : Math.min(Math.abs(g.y - r.at), Math.abs(lineOf(g) - r.at));
      if (off <= reach) return true;
    }
    return false;
  };
  // The rules a wider rule's parts may hold (`nestedOf`), sorted by height: the radical bars and
  // each rule whose text fills it (`fills`), as it is found. A table's rules have no text that
  // fills them, and nothing to look up.
  const radicals = [...bars.keys()];
  const nests: Rule[] = [...radicals].sort((a, b) => a.at - b.at);
  const firstNest = (y: number) => {
    let lo = 0;
    let hi = nests.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (nests[mid].at < y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const nest = (r: Rule) => nests.splice(firstNest(r.at), 0, r);
  // The rules nested in the parts of a rule: within its extent (tolX of the page's size), on one
  // side of it, the nearest within reach of it and each next one within reach of the one before
  // (the bars of a compound fraction, `1/(1 + 1/(1 + 1/x))`). A part that holds a fraction
  // stands further from its bar than a line's reach: the numerator of the nested fraction lies
  // between (word-eq1-calibri (2): the denominator's line 15.0 pt under its bar at 11 pt,
  // 1.36 em; the nested bar 12.5 pt under).
  const nestedOf = (r: Rule): Rule[] => {
    if (nests.length === 0) return [];
    const tol = TOL_X_EM * size;
    const out: Rule[] = [];
    for (const dir of [-1, 1]) {
      let at = r.at;
      for (;;) {
        let next: Rule | null = null;
        for (let k = firstNest(at - reach); k < nests.length && nests[k].at <= at + reach; k++) {
          const o = nests[k];
          if (o === r || out.includes(o)) continue;
          if (o.from < r.from - tol || o.to > r.to + tol || (o.at - at) * dir <= 0) continue;
          if (!next || (o.at - next.at) * dir < 0) next = o;
        }
        if (!next) break;
        out.push(next);
        at = next.at;
      }
    }
    return out;
  };
  // Rules with both parts of a fraction and no text beside them in a line (`sidebar` below).
  const pending: Rule[] = [];
  // Narrow rules first: a rule nested in a part is decided when the rule of the part is read.
  const ordered = [...free].sort((a, b) => a.to - a.from - (b.to - b.from));
  for (const r of ordered) {
    if (bars.has(r)) continue;
    const inside = insideOf(r);
    const nested = nestedOf(r);
    const holdsFraction = nested.some((o) => bars.get(o) === "fraction");
    // A fraction stands in a line and an overline's text runs on beside it: either has text
    // beside it, or a glyph whose ink spans it. A rule with neither (a border, a rule across a
    // column) is passed over before its parts are read, unless a part holds a fraction.
    if (
      !holdsFraction &&
      !besideAny(r, inside) &&
      !inked().some((g) => {
        const box = inks.get(g.id) as InkBox;
        return (
          !inside(g) &&
          g.x + g.w >= r.from - reachOf(g) &&
          g.x <= r.to + reachOf(g) &&
          box.top <= r.at &&
          box.bottom >= r.at
        );
      })
    )
      continue;
    let near = nearCached(r);
    if (nested.length > 0) {
      // The glyphs of the parts nested: inside the rule's extent, on the nested rule's side of
      // it, within reach of the nested rule.
      const more = new Set(near);
      for (const o of nested)
        for (const g of nearCached(o))
          if (inside(g) && (g.y - r.at) * (o.at - r.at) > 0) more.add(g);
      if (more.size > near.length) near = [...more];
    }
    if (near.length === 0) continue;
    const fills = (gs: Glyph[]) => span(gs) >= r.to - r.from - 2 * tolFor(gs);
    // A fraction's wider part and an overline's text fill the bar (`fills`): when all the text
    // inside its extent falls short of that, no part of it can, and the rule is passed over.
    const within = near.filter(inside);
    if (within.length === 0 || !fills(within)) continue;
    nest(r);
    // Text beside the bar, within reach of its ends.
    const beside = (g: Glyph) => {
      const reach = reachOf(g);
      return !inside(g) && g.x + g.w >= r.from - reach && g.x <= r.to + reach;
    };
    // A baseline whose text runs on past an end of the bar is a line of text, no part of it.
    const past = near.filter((g) => !inside(g) && g.x < r.to && g.x + g.w > r.from);
    // A glyph that hangs (`hangs`) has no baseline: it is on the side of the bar its ink's
    // middle is on, in the part of the lines its ink meets.
    const parts = (gs: Glyph[]) => [
      ...baselineGroups(gs.filter((g) => !hangs(g))).filter(
        (line) => !past.some((g) => onBaseline(g, line)),
      ),
      gs.filter(hangs),
    ];
    const levelOf = (g: Glyph) => {
      const box = hangs(g) ? (inks.get(g.id) as InkBox) : null;
      return box ? (box.top + box.bottom) / 2 : g.y;
    };
    // A fraction and an overline both have a part under the bar: a rule with none (an underline,
    // the line under it running on past its ends) is passed over before the part above is read.
    const under = parts(near.filter((g) => levelOf(g) > r.at && inside(g))).flat();
    if (under.length === 0) continue;
    const above = parts(near.filter((g) => levelOf(g) < r.at && inside(g))).flat();
    // A script stands on its line when that line is on its side of the bar.
    const keyOf = (g: Glyph) =>
      g.hostY !== undefined && (g.hostY - r.at) * (g.y - r.at) > 0 ? g.hostY : g.y;
    // The part's line nearest the bar, with the scripts set on it and the hanging glyphs whose
    // ink meets it.
    const nearest = (gs: Glyph[]) => {
      const set = gs.filter((g) => !hangs(g));
      if (set.length === 0) return gs;
      const at = set.reduce((best, g) => {
        const k = keyOf(g);
        return Math.abs(k - r.at) < Math.abs(best - r.at) ? k : best;
      }, keyOf(set[0]));
      return gs.filter((g) => {
        if (!hangs(g)) return Math.abs(keyOf(g) - at) <= PIECE_Y_EM * g.style.size;
        const box = inks.get(g.id) as InkBox;
        return box.top <= at && box.bottom >= at;
      });
    };
    // A part is centred as a whole, or by its line nearest the bar: the next line of a display
    // can stand within reach of a small denominator (arxiv-2611.24756 p2).
    const part = (gs: Glyph[]) =>
      gs.length > 0 && (centred(gs, r, tolFor(gs)) || centred(nearest(gs), r, tolFor(gs)));
    if (part(above) && part(under) && (fills(above) || fills(under))) {
      // The line the fraction stands in runs beside it, its baseline under the bar (TeX puts the
      // bar on the axis, 0.25 em over the baseline) and nearer to it than to the denominator's.
      // A script of the denominator (the limit of its sum) is read on its host's baseline when the
      // host is in the denominator too; a text-style denominator is marked a script of the line
      // the fraction stands in, and that line is no part of it.
      // When the denominator has glyphs of its own, a glyph under the bar hosted on a baseline
      // none of them stands on is a script of the line beside, no baseline of the denominator:
      // the exponent of a script-size `k²` of an inline `1/k²` is raised to within a script's
      // shift of the line and hosted there (word-eq4-arial p2: `2` at 506.54, host 503.66; `k` at
      // 508.70; bar 500.66).
      // A glyph that hangs stands on no baseline: it gives the denominator none (the radical of a
      // text-style `1/√d`, its `d` hosted on the line: arxiv-2611.21759 p8). A denominator whose
      // every glyph hangs has no baseline to measure the line beside by: only the ink of a glyph
      // beside the bar tells then.
      const standing = under.filter((g) => !hangs(g));
      const own = new Set(standing.filter((g) => g.hostY === undefined).map((g) => g.y));
      const lows = standing
        .filter((g) => own.size === 0 || g.hostY === undefined || own.has(g.hostY))
        .map((g) => (own.has(lineOf(g)) ? lineOf(g) : g.y));
      const low = lows.length > 0 ? Math.min(...lows) : null;
      // Or a glyph beside it whose ink spans the bar: a big operator or a tall delimiter, whose
      // ink TeX centres on the axis the bar lies on.
      const inLine =
        (low !== null && near.some((g) => beside(g) && g.y > r.at && g.y - r.at < low - g.y)) ||
        inked().some((g) => {
          const box = inks.get(g.id) as InkBox;
          return beside(g) && box.top <= r.at && box.bottom >= r.at;
        });
      if (inLine || holdsFraction) bars.set(r, "fraction");
      else pending.push(r);
      continue;
    }
    if (near.some((g) => g.y < r.at && inside(g))) continue;
    const over = under.filter(
      (g) =>
        r.at < g.y - STRIKE_TO_EM * g.style.size &&
        r.at >= textTop(g.y, g.style.size) - ACCENT_GAP * g.style.size,
    );
    // The line the overlined text stands in runs on beside it.
    if (part(over) && fills(over) && near.some((g) => beside(g) && onBaseline(g, over)))
      bars.set(r, "overline");
  }
  // Fractions side by side stand on one axis: a rule with both parts of a fraction and no line
  // beside it is one when a fraction bar lies at its height (within the larger of the two
  // rules' thicknesses) and within reach of its end, until no more is found. A fraction's parts
  // are no line of text: in a product of fractions the line's text stands beside the first only
  // (nist-tn2342 p10 (6), `ΔP = f (Δz/D) (ρV²/2)`: the second bar, 291.5–312.1 at 272.99).
  for (let grew = pending.length > 0; grew; ) {
    grew = false;
    for (const r of pending) {
      if (bars.has(r)) continue;
      for (const [o, kind] of bars) {
        if (kind !== "fraction" || Math.abs(o.at - r.at) > Math.max(o.width, r.width)) continue;
        const gap = Math.max(o.from - r.to, r.from - o.to);
        if (gap < 0 || gap > reach) continue;
        bars.set(r, "fraction");
        grew = true;
        break;
      }
    }
  }
  // The bars in the order of the page's rules, the radicals' first, whatever order they were
  // read in.
  const out = new Map<Rule, Bar["kind"]>();
  for (const r of radicals) out.set(r, bars.get(r) as Bar["kind"]);
  for (const r of free) {
    const kind = bars.get(r);
    if (kind && !out.has(r)) out.set(r, kind);
  }
  return out;
}

/**
 * Whether a glyph hangs from its origin: its ink, where its font gives it, reaches under the
 * origin past a text descent and rises at most HANG_TOP_EM over it (TeX's radicals, big operators
 * and delimiters: their origin is at their top). It has no baseline. A glyph as deep that rises
 * over its origin (URW Palladio's `g`, STIX's text integral) stands on its baseline.
 */
export function glyphHangs(g: Glyph, inks: ReadonlyMap<number, InkBox>): boolean {
  const box = inks.get(g.id);
  return box !== undefined && inkHangs(g, box);
}

/** `glyphHangs` for a glyph whose ink is known. */
export function inkHangs(g: Glyph, box: InkBox): boolean {
  const size = g.style.size;
  return box.bottom - g.y > HANG_DEPTH_EM * size && g.y - box.top <= HANG_TOP_EM * size;
}

/**
 * Whether the ink a font gives a glyph (bottom and top, em, over its origin) is kept: when
 * it leaves a line, deeper than HANG_DEPTH_EM or higher than INK_RISE_EM, or
 * when the glyph is a piece of a tall delimiter (`PIECES`) or a bar a stack of pieces draws
 * (`BAR_PIECES`), whatever its extent: STIX's pieces stand on a baseline (`uni007C.x`,
 * −0.051 … 0.550 em; the bracket pieces −0.051 … 0.959), and a stack is read by its pieces' inks
 * meeting (arxiv-2611.24756 p7, `|∫₀ᴸ x(ωf₁ + ηf₂) dx|`). Any other glyph keeps the box of its
 * size, so that no letter changes its box.
 */
export function keepsInk(c: string, ink: readonly [number, number]): boolean {
  return -ink[0] > HANG_DEPTH_EM || ink[1] > INK_RISE_EM || PIECES.has(c) || BAR_PIECES.has(c);
}

/**
 * A sign built of pieces is one sign. Past its largest size variant an
 * OpenType math font builds a parenthesis, a brace or a radical of the pieces of its `MATH`
 * assembly, one over another at one x, each standing on its origin and reaching up (Cambria
 * Math: 0 … 1.221 em, 0 … 2.311 em), and Word's ToUnicode gives the sign's character to the
 * bottom piece and a space to every other one (word-eq6-wide (A.1), the parenthesis of a 5×5
 * matrix, and (A.2), the brace of five cases). A glyph whose text is a space and whose ink was
 * kept (`keepsInk`) is such a piece: a space has no outline. Its ink goes to the glyph of the
 * same font and size at its x (PIECE_X_EM) whose text is not a space and whose ink it meets
 * (the pieces overlap by the connector), and so on up the column; then no space keeps an ink. The
 * carrier ends with the ink of the whole column and is read as a size variant is. A piece that
 * finds no carrier is the space it was (the horizontal pieces of the under-brace of
 * word-eq2-times (2.18)). Changes `raw.inks` only.
 */
function joinPieces(raw: Raw): void {
  if (raw.inks.size === 0) return;
  const carriers: Glyph[] = [];
  const blanks: Glyph[] = [];
  for (const g of raw.glyphs)
    if (raw.inks.has(g.id)) (NON_BLANK.test(g.c) ? carriers : blanks).push(g);
  if (blanks.length === 0) return;
  let left = blanks;
  for (let joined = carriers.length > 0; joined; ) {
    joined = false;
    left = left.filter((b) => {
      const ink = raw.inks.get(b.id) as InkBox;
      const tol = PIECE_X_EM * b.style.size;
      const carrier = carriers.find((k) => {
        const kink = raw.inks.get(k.id) as InkBox;
        return (
          k.style.font === b.style.font &&
          k.style.size === b.style.size &&
          Math.abs(k.x - b.x) <= tol &&
          ink.top <= kink.bottom + tol &&
          ink.bottom >= kink.top - tol
        );
      });
      if (!carrier) return true;
      const kink = raw.inks.get(carrier.id) as InkBox;
      raw.inks.set(carrier.id, {
        top: Math.min(kink.top, ink.top),
        bottom: Math.max(kink.bottom, ink.bottom),
      });
      joined = true;
      return false;
    });
  }
  for (const b of blanks) raw.inks.delete(b.id);
}

/**
 * A row of hanging glyphs only has no baseline: it is no line of text to measure a line step by
 * (it would stand between two lines of text, at the tops of the glyphs).
 */
export function rowHangs(row: Row, inks: ReadonlyMap<number, InkBox>): boolean {
  if (inks.size === 0) return false;
  let any = false;
  for (const w of row.words)
    for (const g of w.glyphs) {
      if (g.c.trim() === "") continue;
      if (!glyphHangs(g, inks)) return false;
      any = true;
    }
  return any;
}

/** The width of what glyphs cover along the line. */
function span(gs: Glyph[]): number {
  return Math.max(...gs.map((g) => g.x + g.w)) - Math.min(...gs.map((g) => g.x));
}

/** Whether glyphs are centred on a rule within `tol`. */
function centred(gs: Glyph[], r: Rule, tol: number): boolean {
  const x0 = Math.min(...gs.map((g) => g.x));
  const x1 = Math.max(...gs.map((g) => g.x + g.w));
  return Math.abs((x0 + x1) / 2 - (r.from + r.to) / 2) <= tol;
}

/** Glyphs grouped by baseline: next ones within PIECE_Y_EM of the size, in order of height. */
function baselineGroups(gs: Glyph[]): Glyph[][] {
  const out: Glyph[][] = [];
  for (const g of [...gs].sort((a, b) => a.y - b.y)) {
    const last = out[out.length - 1];
    if (last && g.y - last[last.length - 1].y <= PIECE_Y_EM * g.style.size) last.push(g);
    else out.push([g]);
  }
  return out;
}

/** Whether a glyph stands on the baseline of one of `line` (within PIECE_Y_EM). */
function onBaseline(g: Glyph, line: Glyph[]): boolean {
  return line.some((o) => Math.abs(o.y - g.y) <= PIECE_Y_EM * o.style.size);
}

/**
 * Joins collinear pieces of rules: many producers draw a border one cell at a time. Pieces of a
 * border abut end to end, or lie on one another; a rule inside another's extent, short of an
 * end of it, and apart from it (the two half widths) is another rule: the bar of a root under a
 * fraction's, 1.06 pt over it (arxiv-2611.21759 p3).
 */
function mergeRules(rules: Rule[]): Rule[] {
  const sorted = [...rules].sort((a, b) => a.at - b.at || a.from - b.from);
  const out: Rule[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    const group: Rule[] = [];
    while (j < sorted.length && sorted[j].at - sorted[i].at <= 1.2) group.push(sorted[j++]);
    group.sort((a, b) => a.from - b.from);
    const open: Rule[] = [];
    for (const r of group) {
      const cur = open.find(
        (o) =>
          r.from <= o.to + 2 &&
          (Math.abs(r.at - o.at) <= (r.width + o.width) / 2 ||
            r.to > o.to + 2 ||
            (r.from <= o.from + 2 && r.to >= o.to - 2)),
      );
      if (cur) {
        cur.to = Math.max(cur.to, r.to);
        cur.width = Math.max(cur.width, r.width);
      } else {
        const piece = { ...r };
        open.push(piece);
        out.push(piece);
      }
    }
    i = j;
  }
  return out;
}

/** Values within `tol` of the mean of the run they join, as the means of the runs. */
function cluster(values: number[], tol: number): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  let sum = 0;
  let n = 0;
  for (const v of sorted) {
    if (n > 0 && v - sum / n > tol) {
      out.push(sum / n);
      sum = 0;
      n = 0;
    }
    sum += v;
    n++;
  }
  if (n > 0) out.push(sum / n);
  return out;
}

/**
 * The lattices the rules draw: rules that cross or meet within `tol` (RULE_REACH_PT, or the
 * page's tolX on a page of larger type) are one lattice; its column and row edges are the rules'
 * places clustered within `tol`, and a wall between two cells is drawn when rules within `tol` of
 * its place cover most of it.
 */
function findGrids(h: Rule[], v: Rule[], fills: Fill[], page: Box, tol: number): Grid[] {
  if (h.length < 2 || v.length < 1 || h.length * v.length > 4_000_000) return [];
  const parent = Array.from({ length: h.length + v.length }, (_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    let cur = i;
    while (parent[cur] !== r) {
      const next = parent[cur];
      parent[cur] = r;
      cur = next;
    }
    return r;
  };
  for (let i = 0; i < h.length; i++) {
    for (let j = 0; j < v.length; j++) {
      const a = h[i];
      const b = v[j];
      if (b.at >= a.from - tol && b.at <= a.to + tol && a.at >= b.from - tol && a.at <= b.to + tol)
        parent[find(i)] = find(h.length + j);
    }
  }
  const groups = new Map<number, { h: Rule[]; v: Rule[] }>();
  for (let i = 0; i < h.length + v.length; i++) {
    const root = find(i);
    const g = groups.get(root) ?? { h: [], v: [] };
    if (i < h.length) g.h.push(h[i]);
    else g.v.push(v[i - h.length]);
    groups.set(root, g);
  }

  const grids: Grid[] = [];
  for (const g of groups.values()) {
    if (g.h.length < 2 || g.v.length < 1) continue;
    const places = (rules: Rule[]) => rules.map((r) => r.at);
    const xs = cluster(places(g.v), tol);
    const ys = cluster(places(g.h), tol);
    // A table without its outer side borders: the horizontal rules show how wide it is.
    const left = Math.min(...g.h.map((r) => r.from));
    const right = Math.max(...g.h.map((r) => r.to));
    if (left < xs[0] - 6) xs.unshift(left);
    if (right > xs[xs.length - 1] + 6) xs.push(right);
    const top = Math.min(...g.v.map((r) => r.from));
    const bottom = Math.max(...g.v.map((r) => r.to));
    if (top < ys[0] - 6) ys.unshift(top);
    if (bottom > ys[ys.length - 1] + 6) ys.push(bottom);
    const cols = xs.length - 1;
    const rows = ys.length - 1;
    if (cols < 1 || rows < 1 || cols > 60 || rows > 400) continue;

    const covered = (rules: Rule[], at: number, from: number, to: number) => {
      let sum = 0;
      for (const r of rules)
        if (Math.abs(r.at - at) <= tol) sum += spanOverlap(r.from, r.to, from, to);
      return sum >= (to - from) * 0.6;
    };
    const owner = Array.from({ length: rows * cols }, (_, i) => i);
    const top2 = (i: number): number => {
      let r = i;
      while (owner[r] !== r) r = owner[r];
      return r;
    };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = r * cols + c;
        if (c + 1 < cols && !covered(g.v, xs[c + 1], ys[r], ys[r + 1]))
          owner[top2(id + 1)] = top2(id);
        if (r + 1 < rows && !covered(g.h, ys[r + 1], xs[c], xs[c + 1]))
          owner[top2(id + cols)] = top2(id);
      }
    }
    const members = new Map<number, number[]>();
    for (let i = 0; i < rows * cols; i++) {
      const root = top2(i);
      members.set(root, [...(members.get(root) ?? []), i]);
    }
    const cells: GridCell[] = [];
    const push = (r0: number, c0: number, rowSpan: number, colSpan: number) => {
      const cell: GridCell = {
        row: r0,
        col: c0,
        rowSpan,
        colSpan,
        x0: xs[c0],
        x1: xs[c0 + colSpan],
        y0: ys[r0],
        y1: ys[r0 + rowSpan],
        shade: "",
      };
      for (const f of fills) {
        const w = spanOverlap(f.x0, f.x1, cell.x0, cell.x1);
        const hh = spanOverlap(f.y0, f.y1, cell.y0, cell.y1);
        if (w * hh > 0.7 * (cell.x1 - cell.x0) * (cell.y1 - cell.y0))
          cell.shade = isNearWhite(f.color) ? "" : f.color;
      }
      cells.push(cell);
    };
    for (const ids of members.values()) {
      const rr = ids.map((i) => Math.floor(i / cols));
      const cc = ids.map((i) => i % cols);
      const r0 = Math.min(...rr);
      const c0 = Math.min(...cc);
      const rs = Math.max(...rr) - r0 + 1;
      const cs = Math.max(...cc) - c0 + 1;
      if (rs * cs === ids.length) push(r0, c0, rs, cs);
      else for (const i of ids) push(Math.floor(i / cols), i % cols, 1, 1);
    }
    cells.sort((a, b) => a.row - b.row || a.col - b.col);
    const box: Box = { x0: xs[0], y0: ys[0], x1: xs[cols], y1: ys[rows] };
    // One big box around the page is a frame, not a table.
    if (cells.length === 1 && area(box) > 0.5 * area(page)) continue;
    if (box.x1 - box.x0 < 12 || box.y1 - box.y0 < 6) continue;
    const visible = [...g.h, ...g.v].find((r) => !isNearWhite(r.color));
    grids.push({
      ...box,
      xs,
      ys,
      cells,
      color: visible ? (visible.color === "000000" ? "auto" : visible.color) : "FFFFFF",
      width: Math.max(0.25, Math.min(3, median([...g.h, ...g.v].map((r) => r.width)))),
      rules: { h: g.h.map((r) => ruleBox(r, true)), v: g.v.map((r) => ruleBox(r, false)) },
    });
    for (const r of [...g.h, ...g.v]) r.used = true;
  }
  return grids;
}

/* ------------------------------------------------------------------ *
 * Glyphs to words to rows
 * ------------------------------------------------------------------ */

interface Line {
  y: number;
  size: number;
  glyphs: Glyph[];
}

/** Where a glyph's line is: its own baseline, or its host's for a script. */
const lineY = (g: Glyph) => g.hostY ?? g.y;

/**
 * Groups glyphs by baseline; scripts by their host's (see _pdf-scripts.ts). A blank glyph has no
 * ink and founds no line: one within reach of no line above it waits for the next line founded
 * and joins it when that line's baseline is within reach under its own, else the blanks are lines
 * among themselves. Word sets the space that ends a display 0.17 em over the display's baseline
 * (word-eq1-calibri p1 (1): the space at 137.09, `(` and `)` of the number at 139.01, `𝑥 = 1` at
 * 139.73); founding the line, it took the number's parentheses and left the equation a row of its
 * own.
 */
function baselines(glyphs: Glyph[]): Line[] {
  // Glyphs mostly come down the page in drawing order: the sort is passed over then.
  const sorted = sortInPlace([...glyphs], (a, b) => lineY(a) - lineY(b));
  const lines: Line[] = [];
  let cur: Line | null = null;
  let held: Glyph[] = [];
  // The blanks held, settled when `line` is founded (null: at the end). The blank's baseline is
  // the first of `joinsLine`'s: a blank joins a line under it, never one over it.
  const settle = (line: Line | null) => {
    let blank: Line | null = null;
    for (const g of held) {
      const y = lineY(g);
      const size = g.style.size;
      if (line && joinsLine(y, size, line.y, line.size)) line.glyphs.push(g);
      else if (blank && joinsLine(blank.y, blank.size, y, size)) blank.glyphs.push(g);
      else {
        blank = { y, size, glyphs: [g] };
        lines.push(blank);
      }
    }
    held = [];
  };
  for (const g of sorted) {
    const size = g.style.size;
    if (cur && joinsLine(cur.y, cur.size, lineY(g), size)) {
      cur.glyphs.push(g);
      if (size > cur.size) cur.size = size;
    } else if (g.c.trim() === "") {
      held.push(g);
    } else {
      cur = { y: lineY(g), size, glyphs: [g] };
      if (held.length > 0) settle(cur);
      lines.push(cur);
    }
  }
  if (held.length > 0) settle(null);
  const settled = (line: Line) => {
    // The size most of the line is set in: a stray large initial must not decide it.
    const sizes = line.glyphs.filter((g) => g.c.trim() !== "").map((g) => g.style.size);
    if (sizes.length) line.size = median(sizes);
    line.y = median(line.glyphs.map(lineY));
  };
  for (const line of lines) settled(line);
  if (toNearerLines(lines)) for (const line of lines) settled(line);
  for (const line of lines) sortInPlace(line.glyphs, (a, b) => a.x - b.x);
  return lines;
}

/**
 * A glyph moves to the line beside its own when it lies this close to that line's ink along the
 * line, in em of its size (`toNearerLines`)…
 */
const NEAR_LINE_REACH_EM = 0.5;
/** …and at least this far from the ink of its own: it stands in another column. */
const OWN_LINE_APART_EM = 2;

/**
 * Moves the glyphs that lie nearer the baseline of a line next to their own, within reach of it
 * (`joinsLine`'s tolerance), to that line, when they also stand next to a CJK character of that
 * line (NEAR_LINE_REACH_EM, `isUnspacedChar`) and apart from their own line's ink
 * (OWN_LINE_APART_EM); neighbours move together, a blank only to a line under it, the pieces of a
 * tall bracket never. Founding goes
 * down the page and a glyph joins the first line within reach: beside a column whose baselines
 * lie a little higher, the figures a Word document sets 0.08 em over its Han (another font) joined
 * the other column's line (tw-gov-175492-18 p65, `加以6月`: the `6` 0.9 pt over its line and
 * 0.84 pt after its `以`, 2.1 pt under the line beside it, 130 pt from that line's ink). Whether a
 * glyph moved.
 */
function toNearerLines(lines: Line[]): boolean {
  if (lines.length < 2) return false;
  const byY = sortInPlace([...lines], (a, b) => a.y - b.y);
  // The glyphs nearer the baseline of a line beside their own, by their line and that one.
  const off = new Map<Line, Map<Line, Glyph[]>>();
  for (const [k, line] of byY.entries())
    for (const g of line.glyphs) {
      // The pieces of a tall bracket stay where the formula set them.
      if (PIECES.has(g.c) || BAR_PIECES.has(g.c)) continue;
      const y = lineY(g);
      let best = Math.abs(y - line.y);
      let to: Line | null = null;
      for (const o of [byY[k - 1], byY[k + 1]]) {
        if (!o) continue;
        const d = Math.abs(y - o.y);
        if (d >= best || d > BASELINE_TOLERANCE_EM * Math.min(g.style.size, o.size)) continue;
        if (g.c.trim() === "" && o.y < y) continue;
        best = d;
        to = o;
      }
      if (!to) continue;
      const byTo = off.get(line) ?? new Map<Line, Glyph[]>();
      off.set(line, byTo);
      const list = byTo.get(to);
      if (list) list.push(g);
      else byTo.set(to, [g]);
    }
  // The ink of `glyphs` nearest the stretch x0–x1 along the line, `out` left out, and how far.
  const nearest = (x0: number, x1: number, glyphs: Glyph[], out: Set<Glyph>) => {
    let best = Number.POSITIVE_INFINITY;
    let at: Glyph | null = null;
    for (const o of glyphs) {
      if (out.has(o) || o.c.trim() === "") continue;
      const d = Math.max(0, o.x - x1, x0 - (o.x + o.w));
      if (d < best) {
        best = d;
        at = o;
      }
    }
    return { at, d: best };
  };
  const moves: Array<[Glyph[], Line, Line]> = [];
  for (const [from, byTo] of off)
    for (const [to, list] of byTo) {
      const out = new Set(list);
      sortInPlace(list, (a, b) => a.x - b.x);
      // Neighbouring glyphs move together: the figures of a number, the space after them.
      for (let i = 0; i < list.length; ) {
        const size = list[i].style.size;
        let j = i + 1;
        let x1 = list[i].x + list[i].w;
        while (j < list.length && list[j].x - x1 <= NEAR_LINE_REACH_EM * size) {
          x1 = Math.max(x1, list[j].x + list[j].w);
          j++;
        }
        const x0 = list[i].x;
        const near = nearest(x0, x1, to.glyphs, out);
        if (
          near.at !== null &&
          isUnspacedChar(near.at.c) &&
          near.d <= NEAR_LINE_REACH_EM * size &&
          nearest(x0, x1, from.glyphs, out).d >= OWN_LINE_APART_EM * size
        )
          moves.push([list.slice(i, j), from, to]);
        i = j;
      }
    }
  if (moves.length === 0) return false;
  for (const [glyphs, from, to] of moves) {
    const gone = new Set(glyphs);
    from.glyphs = from.glyphs.filter((g) => !gone.has(g));
    to.glyphs.push(...glyphs);
  }
  return true;
}

function cellAt(grids: Grid[], x: number, y: number): [number, number] {
  for (let g = 0; g < grids.length; g++) {
    const grid = grids[g];
    if (!pointInBox(grid, x, y)) continue;
    for (let c = 0; c < grid.cells.length; c++) {
      if (pointInBox(grid.cells[c], x, y)) return [g, c];
    }
  }
  return [-1, -1];
}

/** A grid's cells are put in at most this many bins across and as many down (`cellFinder`). */
const CELL_BINS = 32;

/**
 * `cellAt` for many points on the same grids: each grid's cells are put once in bins of x and y
 * over the grid's box (a cell in every bin it reaches, edges included), and a point inside the
 * grid reads the cells of its own bin, in their order. Every cell that holds the point is in that
 * bin, so the first that holds it is the one `cellAt` finds. A grid whose box is not finite is
 * read cell by cell.
 */
function cellFinder(grids: Grid[]): (x: number, y: number) => [number, number] {
  const finders = grids.map((grid) => {
    const across = Math.min(CELL_BINS, Math.ceil(Math.sqrt(grid.cells.length)));
    const wide = (grid.x1 - grid.x0) / across;
    const high = (grid.y1 - grid.y0) / across;
    if (!(Number.isFinite(wide) && Number.isFinite(high) && wide > 0 && high > 0)) return null;
    // Never decreasing in x (and y), so a cell and a point inside it share the point's bin.
    const binX = (x: number) => Math.min(across - 1, Math.max(0, Math.floor((x - grid.x0) / wide)));
    const binY = (y: number) => Math.min(across - 1, Math.max(0, Math.floor((y - grid.y0) / high)));
    const bins: number[][] = Array.from({ length: across * across }, () => []);
    grid.cells.forEach((cell, c) => {
      // A cell with an edge that is no number holds no point.
      if (!(cell.x0 <= cell.x1 && cell.y0 <= cell.y1)) return;
      for (let by = binY(cell.y0); by <= binY(cell.y1); by++)
        for (let bx = binX(cell.x0); bx <= binX(cell.x1); bx++) bins[by * across + bx].push(c);
    });
    return (x: number, y: number) => bins[binY(y) * across + binX(x)];
  });
  return (x, y) => {
    for (let g = 0; g < grids.length; g++) {
      const grid = grids[g];
      if (!pointInBox(grid, x, y)) continue;
      const near = finders[g];
      if (!near) {
        for (let c = 0; c < grid.cells.length; c++)
          if (pointInBox(grid.cells[c], x, y)) return [g, c];
        continue;
      }
      for (const c of near(x, y)) if (pointInBox(grid.cells[c], x, y)) return [g, c];
    }
    return [-1, -1];
  };
}

/**
 * The drawn cell a word stands in: the cell that holds most of its ink, as grid and cell index
 * into `grids`. A word whose ink is mostly outside every cell has none (null). `at` finds the cell
 * of a point (`cellAt`, or a `cellFinder` of the same grids).
 */
function drawnCell(
  w: Word,
  grids: Grid[],
  at: (x: number, y: number) => [number, number] = (x, y) => cellAt(grids, x, y),
): [number, number] | null {
  if (grids.length === 0) return null;
  // The ink in each cell, in the order the cells are first met (most words stand in one).
  const ink: Array<{ at: [number, number]; w: number }> = [];
  for (const g of w.glyphs) {
    const cell = at(glyphCentreX(g), glyphCentreY(g));
    const sum = ink.find((v) => v.at[0] === cell[0] && v.at[1] === cell[1]);
    if (sum) sum.w += g.w;
    else ink.push({ at: cell, w: g.w });
  }
  let best: { at: [number, number]; w: number } | null = null;
  for (const v of ink) if (!best || v.w > best.w) best = v;
  return best && best.at[0] >= 0 ? best.at : null;
}

/** The drawn cell of each word of `rows` that stands in one (`drawnCell`). */
function drawnCells(rows: Row[], grids: Grid[]): Map<Word, [number, number]> {
  const out = new Map<Word, [number, number]>();
  if (grids.length === 0) return out;
  const find = cellFinder(grids);
  for (const row of rows)
    for (const w of row.words) {
      const at = drawnCell(w, grids, find);
      if (at) out.set(w, at);
    }
  return out;
}

/**
 * A drop cap: a large initial that stands beside the first lines of a paragraph and sits on the
 * baseline of the last of them. It goes back to the start of the first line, joined to the rest
 * of its word, in the size of the text; the lines beside it start where it starts.
 */
function dropCaps(rows: Row[]): Row[] {
  const sorted = [...rows].sort((a, b) => a.y - b.y);
  let moved = false;
  for (const row of sorted) {
    const lead = row.words[0];
    if (!lead) continue;
    // The initial may stand in a word of its own or touch the first word of its line.
    let n = 0;
    while (n < lead.glyphs.length && lead.glyphs[n].style.size >= 2 * row.size) n++;
    const capText = lead.glyphs
      .slice(0, n)
      .map((g) => g.c)
      .join("");
    if (n === 0 || !/^\p{Lu}\p{L}?$/u.test(capText)) continue;
    const last = lead.glyphs[n - 1];
    const cap: Word = {
      ...lead,
      glyphs: lead.glyphs.slice(0, n),
      text: capText,
      x1: last.x + last.w,
      size: Math.max(...lead.glyphs.slice(0, n).map((g) => g.style.size)),
    };
    const tail = lead.glyphs.slice(n);
    const own: Word[] = tail.length
      ? [{ ...lead, glyphs: tail, text: tail.map((g) => g.c).join(""), x0: tail[0].x }]
      : [];
    // Lines beside it: above its baseline, below its top, starting just right of it.
    const beside = sorted.filter(
      (r) =>
        r !== row &&
        r.y < row.y &&
        r.y > row.y - 1.1 * cap.size &&
        Math.abs(r.size - row.size) < 0.15 * row.size &&
        r.words[0].x0 >= cap.x1 - 1 &&
        r.words[0].x0 < cap.x1 + 1.5 * row.size &&
        !r.words.some((w) => w.x0 < cap.x0),
    );
    if (beside.length === 0) continue;
    moved = true;
    const first = beside[0];
    const head = first.words[0];
    const glyphs = cap.glyphs.map((g) => ({
      ...g,
      y: head.y,
      style: { ...g.style, size: head.glyphs[0].style.size },
    }));
    row.words = [...own, ...row.words.slice(1)];
    if (head.x0 - cap.x1 < 0.25 * row.size) {
      first.words[0] = {
        ...head,
        glyphs: [...glyphs, ...head.glyphs],
        x0: cap.x0,
        text: cap.text + head.text,
      };
    } else first.words.unshift({ ...cap, glyphs, y: head.y, size: head.size });
    for (const r of [...beside.slice(1), row])
      if (r.words.length) r.words[0] = { ...r.words[0], x0: Math.min(r.words[0].x0, cap.x0) };
  }
  // Rows are pushed with words, so only a moved initial can leave one empty.
  return moved ? rows.filter((r) => r.words.length > 0) : rows;
}

/** A word that stands for something drawn: a bullet or a tick box. */
function drawnWord(c: string, box: Box, next: Word): Word {
  const style = { ...next.glyphs[0].style, underline: false, strike: false, link: "" };
  const w = box.x1 - box.x0;
  const glyph: Glyph = {
    id: SYNTHETIC_GLYPH,
    c,
    x: box.x0,
    y: next.y,
    w,
    style,
    mono: false,
    hidden: false,
    run: next.glyphs[0].run,
    adv: w,
    sw: next.glyphs[0].sw,
  };
  return { ...next, glyphs: [glyph], x0: box.x0, x1: box.x1, text: c };
}

/** The bullets `drawnBullets` writes for a filled dot, a ring and a square. */
const DRAWN_BULLETS = ["•", "◦", "▪"];

/** A word `drawnBullets` made of a dot. */
const isDrawnBullet = (w: Word) =>
  w.glyphs.length === 1 && w.glyphs[0].id === SYNTHETIC_GLYPH && DRAWN_BULLETS.includes(w.text);

/**
 * Browsers draw list bullets as small circles and squares rather than as text. A dot that
 * `drawn` holds is part of a drawing and no bullet. Whether a bullet was put in a row.
 */
function drawnBullets(raw: Raw, rows: Row[], drawn: (dot: Box) => boolean): boolean {
  const dots = [
    ...raw.shapes.map((s) => ({ ...s, round: true })),
    ...raw.fills.map((f) => ({ ...f, round: false, filled: true })),
  ].filter((s) => {
    const w = s.x1 - s.x0;
    const h = s.y1 - s.y0;
    return w >= 1.2 && w <= 9 && Math.abs(w - h) < 0.35 * w && !drawn(s);
  });
  if (dots.length === 0 || dots.length > 4000) return false;
  const used = new Set<Box>();
  for (const row of rows) {
    for (const d of dots) {
      if (used.has(d)) continue;
      const size = row.size;
      const cy = centreY(d);
      if (d.x1 - d.x0 > 0.7 * size || cy > row.y - 0.1 * size || cy < row.y - 0.62 * size) continue;
      const at = row.words.findIndex((w) => w.x0 >= d.x1 - 0.5);
      if (at < 0) continue;
      const next = row.words[at];
      const prev = row.words[at - 1];
      const gap = next.x0 - d.x1;
      if (gap > 2.2 * size || (prev && d.x0 - prev.x1 < 1.2 * size)) continue;
      if (prev && gap > d.x0 - prev.x1) continue;
      used.add(d);
      const [disc, ring, square] = DRAWN_BULLETS;
      row.words.splice(at, 0, drawnWord(d.round ? (d.filled ? disc : ring) : square, d, next));
    }
  }
  if (used.size === 0) return false;
  raw.shapes = raw.shapes.filter((s) => ![...used].some((u) => sameBox(u, s)));
  raw.fills = raw.fills.filter((s) => ![...used].some((u) => sameBox(u, s)));
  return true;
}

/** Empty squares in front of a word are tick boxes. Whether a tick box was put in a row. */
function checkBoxes(boxes: Grid[], rows: Row[]): boolean {
  let put = false;
  for (const b of boxes) {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    if (w < 4 || w > 16 || Math.abs(w - h) > 0.35 * w) continue;
    for (const row of rows) {
      if (row.y < b.y0 || row.y > b.y1 + 0.5 * row.size) continue;
      const at = row.words.findIndex((x) => x.x0 >= b.x1 - 0.5);
      if (at < 0 || row.words[at].x0 - b.x1 > 2 * row.size) continue;
      row.words.splice(at, 0, drawnWord("☐", b, row.words[at]));
      put = true;
      break;
    }
  }
  return put;
}

/* ------------------------------------------------------------------ *
 * Vector drawings
 * ------------------------------------------------------------------ */

/**
 * Bars of a chart stand apart from each other, but on one line and as wide as each other. The
 * shading of table rows does not count: it has words on it.
 */
function barGroups(fills: Fill[]): Shape[] {
  const out: Shape[] = [];
  for (const upright of [true, false]) {
    const foot = (f: Fill) => (upright ? f.y1 : f.x0);
    const long = (f: Fill) => (upright ? f.y1 - f.y0 : f.x1 - f.x0);
    const thick = (f: Fill) => (upright ? f.x1 - f.x0 : f.y1 - f.y0);
    const from = (f: Fill) => (upright ? f.x0 : f.y0);
    const sorted = [...fills].sort((a, b) => foot(a) - foot(b) || from(a) - from(b));
    for (let i = 0; i < sorted.length; ) {
      let j = i;
      while (j < sorted.length && foot(sorted[j]) - foot(sorted[i]) < 1) j++;
      const row = sorted.slice(i, j).sort((a, b) => from(a) - from(b));
      i = j;
      let run: Fill[] = [];
      const flush = () => {
        const lengths = run.map(long);
        if (run.length >= 3 && Math.max(...lengths) - Math.min(...lengths) > 2) {
          const box = run.reduce<Box>(union, run[0]);
          out.push({ ...box, weight: run.length, filled: true });
        }
        run = [];
      };
      for (const f of row) {
        const prev = run[run.length - 1];
        if (prev) {
          const gap = from(f) - (from(prev) + thick(prev));
          const alike = Math.abs(thick(f) - thick(prev)) < 0.15 * thick(prev);
          if (!alike || gap < -0.5 || gap > 2.5 * thick(prev)) flush();
        }
        run.push(f);
      }
      flush();
    }
  }
  return out;
}

/** Charts, diagrams and drawn logos: clusters of paths that are not table rules or fills. */
function findDrawings(raw: Raw, grids: Grid[], rows: Row[], page: Box): Box[] {
  const inGrid = (b: Box) => grids.some((g) => contains(g, b));
  const wordsIn = (b: Box) => {
    const found: Word[] = [];
    for (const row of rows) {
      if (row.y < b.y0 || row.y > b.y1 + row.size) continue;
      for (const w of row.words) {
        if (pointInBox(b, centreX(w), wordCentreY(w))) found.push(w);
      }
    }
    return found;
  };
  const pageArea = area(page);

  let regions: Shape[] = [];
  for (const s of raw.shapes) {
    if (inGrid(s) || area(s) > 0.9 * pageArea) continue;
    regions.push({ ...s });
  }
  const coloured = raw.fills.filter(
    (f) => !isNearWhite(f.color) && !inGrid(f) && area(f) <= 0.5 * pageArea,
  );
  // A shade under text, and every fill of its colour joined to it: the background of a panel
  // running on past its text is no drawing (crs-r48887 p2, the empty foot of a shaded sidebar).
  const shade = new Set(coloured.filter((f) => wordsIn(f).length > 0));
  for (const queue = [...shade]; queue.length > 0; ) {
    const s = queue.pop() as Fill;
    for (const f of coloured)
      if (!shade.has(f) && f.color === s.color && touches(s, f, CONTAINS_SLACK_PT)) {
        shade.add(f);
        queue.push(f);
      }
  }
  const bare = coloured.filter((f) => !shade.has(f));
  for (const f of bare) regions.push({ ...f, weight: 1, filled: true });
  if (bare.length >= 3 && bare.length < 2000) regions.push(...barGroups(bare));
  if (regions.length === 0 || regions.length > 6000) return [];

  // Merge until nothing touches any more.
  for (let pass = 0; pass < 8; pass++) {
    regions.sort((a, b) => a.y0 - b.y0);
    const next: typeof regions = [];
    let changed = false;
    for (const r of regions) {
      let hit: (typeof regions)[number] | undefined;
      for (let i = next.length - 1; i >= 0 && !hit; i--) if (touches(next[i], r, 6)) hit = next[i];
      if (hit) {
        Object.assign(hit, union(hit, r));
        hit.weight += r.weight;
        changed = true;
      } else next.push({ ...r });
    }
    regions = next;
    if (!changed) break;
  }

  const out: Box[] = [];
  for (const r of regions) {
    if (r.weight < 3) continue;
    let box: Box = r;
    // Axes, gridlines and tick labels belong to the drawing too.
    for (const line of [...raw.h, ...raw.v]) {
      if (line.used) continue;
      const b = ruleBox(line, raw.h.includes(line));
      if (touches(box, b, 2) && area(union(box, b)) < 0.6 * pageArea) box = union(box, b);
    }
    // The labels around the paths are the matter of the figure zone (_pdf-figures.ts), not of
    // the drawing: a drawing is its paths.
    // Boxes of a diagram look like one-cell tables: they go where the drawing goes.
    for (const g of grids)
      if (g.cells.length <= 6 && overlaps(box, g) && area(g) < 3 * Math.max(area(box), 400))
        box = union(box, g);
    if (box.x1 - box.x0 < 14 || box.y1 - box.y0 < 10) continue;
    const words = wordsIn(box);
    const chars = words.reduce((n, w) => n + w.text.length, 0);
    if (chars > 500 || (area(box) > 0.8 * pageArea && chars > 0)) continue;
    // Prose inside means the paths are decoration around text. Tick labels are not prose.
    const prose = new Map<number, number>();
    for (const w of words)
      if (/\p{L}{3}/u.test(w.text))
        prose.set(Math.round(w.y), (prose.get(Math.round(w.y)) ?? 0) + 1);
    if ([...prose.values()].filter((n) => n >= 6).length >= 2) continue;
    out.push({
      x0: Math.max(page.x0, box.x0 - 2),
      y0: Math.max(page.y0, box.y0 - 2),
      x1: Math.min(page.x1, box.x1 + 2),
      y1: Math.min(page.y1, box.y1 + 2),
    });
  }
  return out.slice(0, 24);
}

/* ------------------------------------------------------------------ *
 * The frame of a scan's text
 * ------------------------------------------------------------------ */

/** The share of the page a picture covers to be the page's scan. */
const SCAN_SHARE = 0.5;

/**
 * The page turned so that its text stands upright, when that text is a hidden layer (the words
 * recognised on a scan) drawn at a quarter or a half turn on a page whose visible content is a
 * picture: a scan set sideways by the page's /Rotate (crs-ip371s p3, a landscape newspaper page
 * shown upright in portrait), or a scan of a sideways page with its OCR layer along the print.
 * Read sideways, such a layer is a heap of turned lines, each a paragraph of its own and the
 * columns run together; read in its own frame it is an OCR layer like any other, and the page
 * becomes a page of that frame (landscape for a quarter turn). The turned layer must outnumber
 * every other glyph of the page, and a picture must cover at least SCAN_SHARE of the page or be
 * one the reader cannot decode. Otherwise, or when the page is not read for its text, the page
 * itself.
 */
export function textFrame(page: RenderedPage): RenderedPage {
  const vp = pageViewport(page, 1);
  const base = vp.transform;
  let pictured = (page.skippedImages ?? 0) > 0;
  for (const op of page.ops) {
    if (pictured) break;
    if (op.t !== "image") continue;
    const m = mul(op.m, base);
    if (Math.abs(m[0] * m[3] - m[1] * m[2]) >= SCAN_SHARE * vp.width * vp.height) pictured = true;
  }
  if (!pictured) return page;
  // Non-space glyphs: hidden ones by quarter turns from upright (0-3), and all the others.
  const byTurn = [0, 0, 0, 0];
  let others = 0;
  for (const op of page.ops) {
    if (op.t !== "text") continue;
    let n = 0;
    for (const g of op.glyphs) if (cleanChar(g.c).trim() !== "") n++;
    if (n === 0) continue;
    if (!op.hidden) {
      others += n;
      continue;
    }
    const m = mul(op.m, base);
    const flip = op.size < 0 ? -1 : 1;
    const turns = Math.atan2(m[1] * flip, m[0] * flip) / (Math.PI / 2);
    const q = Math.round(turns);
    if (Math.abs(turns - q) < 0.06) byTurn[(q + 4) % 4] += n;
    else others += n;
  }
  let best = 1;
  for (const q of [2, 3]) if (byTurn[q] > byTurn[best]) best = q;
  const rest = others + byTurn.reduce((s, n, q) => (q === best ? s : s + n), 0);
  if (byTurn[best] <= rest) return page;
  // Text at a turn of q quarters on the page shown is upright on the page turned back by as much.
  return { ...page, rotate: (((page.rotate - best * 90) % 360) + 360) % 360 };
}

/* ------------------------------------------------------------------ *
 * Page
 * ------------------------------------------------------------------ */

/** Glyphs left out, grouped by reason, each group in id order. */
function dropsByReason(page: number, drops: Map<number, DropReason>): DroppedGlyphs[] {
  const groups = new Map<DropReason, number[]>();
  for (const [id, reason] of drops) {
    const list = groups.get(reason) ?? [];
    list.push(id);
    groups.set(reason, list);
  }
  return [...groups].map(([reason, ids]) => ({ page, reason, ids: ids.sort((a, b) => a - b) }));
}

export interface AnalyzeOptions {
  links?: LinkArea[];
  /** The structure tags of the page, by marked content. */
  tags?: PageTags;
  /**
   * Find charts and drawings: the seeds of figure zones (_pdf-figures.ts). Their words stay on
   * the page, where the figure zones take them as labels.
   */
  drawings?: boolean;
}

/** An OCR layer is only worth reading when it is the page's text, not a copy of it. */
function isOcrLayer(raw: Raw): boolean {
  let hidden = 0;
  let visible = 0;
  for (const g of raw.glyphs) {
    if (!g.c.trim()) continue;
    if (g.hidden) hidden++;
    else visible++;
  }
  return hidden > visible;
}

/**
 * The share of a picture's area its recognised text must cover for the picture to be the scan under
 * an OCR layer, each hidden glyph over it counting its advance by its size: about one full line of
 * 12 pt type on a page. On the scans of the benchmark's dev set a page of text covers 0.025 to
 * 0.58; the pages under it are figures with a number or a few labels recognised (0.0002 to 0.0096),
 * which keep their picture.
 */
const OCR_COVER = 0.01;

/**
 * The page image under an OCR layer is the same text once more: a picture over most of the page
 * whose hidden text covers some of it. A hidden word or two (a label, a caption kept for search)
 * do not make a photograph a scan.
 */
function scanUnderText(raw: Raw, p: Box, pageArea: number): boolean {
  const a = area(p);
  if (a <= 0.6 * pageArea) return false;
  let covered = 0;
  for (const g of raw.glyphs)
    if (g.hidden && g.c.trim() && pointInBox(p, g.x + g.w / 2, g.y))
      covered += Math.abs(g.w) * g.style.size;
  return covered >= OCR_COVER * a;
}

/**
 * The images of a page that `analyzePage` leaves out as the scan under the page's OCR layer
 * (none when its text is no OCR layer), by their source: they need not be decoded.
 */
export function scansUnderOcr(page: RenderedPage, tags?: PageTags): Set<ImageSource> {
  const vp = pageViewport(page, 1);
  const raw = readPage(page, tags);
  joinPieces(raw);
  const out = new Set<ImageSource>();
  if (!isOcrLayer(raw)) return out;
  for (const p of raw.pictures)
    if (p.source && scanUnderText(raw, p, vp.width * vp.height)) out.add(p.source);
  return out;
}

/** Reads a page rendered with `{ text: true }`. */
export function analyzePage(page: RenderedPage, options: AnalyzeOptions = {}): PageContent {
  const vp = pageViewport(page, 1);
  const pageBox: Box = { x0: 0, y0: 0, x1: vp.width, y1: vp.height };
  const pageArea = vp.width * vp.height;
  const raw = readPage(page, options.tags);
  joinPieces(raw);
  const arabicLetters = foldPresentationForms([...raw.all, ...raw.rotated]);

  const ocrLayer = isOcrLayer(raw);
  const used = ocrLayer ? raw.glyphs : raw.glyphs.filter((g) => !g.hidden);

  const h = mergeRules(raw.h);
  const v = mergeRules(raw.v);

  classifyScripts(used, ocrLayer);
  const lines = baselines(used);
  // Text drawn over text: copies go, other text becomes lines of its own.
  const parts = new Map(lines.map((l) => [l, overlapsApart(l, raw.drops)]));
  const built = lines.flatMap((line) =>
    (parts.get(line) ?? []).map((part) => ({
      y: part.y,
      size: part.size,
      words: buildWords(part),
    })),
  );
  let rows: Row[] = [];
  readLines(built).forEach((words, k) => {
    if (words.length > 0) rows.push({ y: built[k].y, size: built[k].size, words });
  });
  // Rules meet in a lattice within RULE_REACH_PT, or the page's tolX (in the em of its text as
  // first read) when that is more.
  const measured = (list: Row[]) => measurePage(list.filter((r) => !rowHangs(r, raw.inks)));
  const firstRead = measured(rows);
  const em = firstRead.em || 10;
  let grids = findGrids(h, v, raw.fills, pageBox, Math.max(RULE_REACH_PT, TOL_X_EM * em));
  // The cells words stand in, before bullets and tick boxes drawn in front of words join them.
  const placed = drawnCells(rows, grids);

  // A grid with next to no text in it is a chart or a frame around other things.
  const textCells = grids.map(() => new Set<number>());
  const held = grids.map(() => new Set<Row>());
  for (const row of rows)
    for (const w of row.words) {
      const at = placed.get(w);
      if (!at) continue;
      textCells[at[0]].add(at[1]);
      held[at[0]].add(row);
    }
  const keep = grids.filter((g, i) => {
    const filled = textCells[i].size;
    if (filled === 0) return false;
    // A line that runs across a good part of the grid is a curve on a chart's axes.
    const plotted = raw.shapes.some(
      (s) =>
        contains(g, s) && s.x1 - s.x0 > 0.3 * (g.x1 - g.x0) && s.y1 - s.y0 > 0.1 * (g.y1 - g.y0),
    );
    if (plotted) return false;
    if (g.cells.length === 1) {
      const inside = held[i].size;
      // A boxed word inside a line loses its box and stays in the line.
      const [first] = held[i];
      if (inside === 1 && g.y1 - g.y0 < 2.4 * first.size && g.x1 - g.x0 < 0.4 * vp.width)
        return false;
      return inside <= 12 && !grids.some((o) => o !== g && contains(g, o));
    }
    return filled / g.cells.length >= 0.08;
  });
  const dropped = grids.filter((g) => !keep.includes(g));
  // Tick boxes, bullets and drop caps are the only changes to the rows from their first read.
  let changed = false;
  if (dropped.length > 0) {
    const boxes: Grid[] = [];
    for (const g of dropped) {
      if (g.cells.length === 1) boxes.push(g);
      for (const r of [...h, ...v]) {
        if (contains(g, ruleBox(r, h.includes(r)))) r.used = false;
      }
    }
    grids = keep;
    changed = checkBoxes(boxes, rows);
  }
  // A dot inside a dropped lattice (the axes of a chart, a frame of drawings) is a legend key or
  // a plot mark: it stays drawn there. Any other dot in front of a word is a bullet.
  if (drawnBullets(raw, rows, (d) => dropped.some((g) => contains(g, d)))) changed = true;

  const capped = dropCaps(rows);
  if (capped !== rows) changed = true;
  rows = capped;
  // The rows are final from here: measured for the bars and for the page, again only when they
  // changed since their first read.
  const metrics = changed ? measured(rows) : firstRead;
  const barRules = mayHoldBars(h, rows)
    ? findBars(h, rows, metrics, raw.inks)
    : new Map<Rule, Bar["kind"]>();

  for (const row of rows) {
    for (const w of row.words) {
      const cx = centreX(w);
      const cy = wordCentreY(w);
      // Underlines and strike-outs are ordinary rules that hug a word.
      for (const r of h) {
        if (r.used || barRules.has(r) || r.width > 0.2 * w.size) continue;
        const dy = r.at - w.y;
        const wide = spanOverlap(r.from, r.to, w.x0, w.x1) > 0.7 * (w.x1 - w.x0);
        if (!wide || r.to - r.from > (row.words[row.words.length - 1].x1 - row.words[0].x0) * 1.15)
          continue;
        const under = dy >= UNDER_FROM_EM * w.size && dy <= UNDER_TO_EM * w.size;
        const strike = dy >= -STRIKE_TO_EM * w.size && dy <= -STRIKE_FROM_EM * w.size;
        if (!under && !strike) continue;
        for (const g of w.glyphs)
          g.style = { ...g.style, ...(under ? { underline: true } : { strike: true }) };
      }
      const link = options.links?.find(
        (l) => l.url !== "" && cx >= l.x0 && cx <= l.x1 && cy >= l.y0 - 1 && cy <= l.y1 + 1,
      );
      if (link) for (const g of w.glyphs) g.style = { ...g.style, link: link.url };
      // White text needs the colour it was printed on.
      if (isNearWhite(w.glyphs[0].style.color)) {
        let shade = "";
        for (const f of raw.fills) if (pointInBox(f, cx, cy)) shade = f.color;
        // The cell is looked up for white words only: the rest of the page needs none.
        const at = drawnCell(w, grids);
        const cell = at ? grids[at[0]].cells[at[1]] : null;
        const dark = shade !== "" && !isNearWhite(shade);
        const inCell = cell !== null && cell.shade !== "" && !isNearWhite(cell.shade);
        if (!inCell)
          for (const g of w.glyphs) {
            g.style = { ...g.style, ...(dark ? { shade } : { color: "" }) };
            if (!dark) g.white = true;
          }
      }
      if (ocrLayer) for (const g of w.glyphs) if (g.hidden) g.style = { ...g.style, color: "" };
    }
  }

  // Sideways text (a margin stamp, a turned label) is read along its own baseline and kept
  // apart from the page's lines. Diagonal text is a watermark and is left out.
  const turned: Row[] = [];
  for (const line of baselines(raw.rotated).flatMap((l) => overlapsApart(l, raw.drops))) {
    const words = buildWords(line);
    const text = words.reduce((n, w) => n + w.text.length, 0);
    if (text >= 2) turned.push({ y: line.y, size: line.size, words });
    else for (const w of words) for (const g of w.glyphs) raw.drops.set(g.id, "turned-short");
  }

  const pictures = raw.pictures;
  const chars = rows.reduce((n, r) => n + r.words.reduce((m, w) => m + w.text.length, 0), 0);
  const textIn = (b: Box) => {
    let n = 0;
    for (const r of rows)
      for (const w of r.words)
        if (pointStrictlyInBox(b, centreX(w), wordCentreY(w))) n += w.text.length;
    return n;
  };
  const kept: Picture[] = [];
  for (const p of pictures) {
    if (ocrLayer && scanUnderText(raw, p, pageArea)) continue;
    // Recognised text over a picture kept under an OCR layer was read from it: the picture goes
    // behind its words, however few.
    const over = chars > 0 ? textIn(p) : 0;
    p.behind = over >= 12 || (ocrLayer && over > 0);
    kept.push(p);
  }

  const scanned = chars < 3 && (kept.length > 0 || raw.shapes.length > 8);
  if (!scanned && options.drawings) {
    for (const b of findDrawings({ ...raw, h, v }, grids, rows, pageBox)) {
      // Anything drawn over a picture, or already one, stays with the picture.
      if (kept.some((p) => contains(p, b))) continue;
      kept.push({
        ...b,
        source: null,
        ref: null,
        rotate: 0,
        flip: false,
        crop: null,
        behind: false,
        vector: true,
      });
      // A lattice inside a drawing is part of it.
      grids = grids.filter((g) => !contains(b, g));
    }
    // A dot in front of a label inside a drawing is a mark of it (a legend key, a plot mark): the
    // drawing shows it, and the label is no list item.
    const drawings = kept.filter((p) => p.vector);
    if (drawings.length > 0)
      for (const row of rows)
        row.words = row.words.filter(
          (w) =>
            !isDrawnBullet(w) || !drawings.some((p) => pointInBox(p, centreX(w), wordCentreY(w))),
        );
  }

  // A rule on a drawing, or inside a picture, is no bar: the axis of a chart over its tick labels
  // starts on the drawing's edge (arxiv-2611.16444 p12, 1.4 pt outside it). Text set over a
  // picture keeps its bars unless they lie inside it.
  for (const r of [...barRules.keys()]) {
    const box = ruleBox(r, true);
    if (kept.some((p) => contains(p, box) || (p.vector && touches(p, box, 0)))) barRules.delete(r);
  }

  // Labels set at an angle belong to the picture they stand on.
  const loose = raw.diagonal.filter(([x, y]) => !kept.some((p) => pointInBox(p, x, y)));

  return {
    index: page.index,
    width: vp.width,
    height: vp.height,
    rows,
    lattices: grids,
    rules: h
      .filter((r) => !r.used && !barRules.has(r) && r.to - r.from >= 24)
      .map((r) => ruleBox(r, true)),
    bars: [...barRules].map(([r, kind]) => ({ box: ruleBox(r, true), kind })),
    vrules: v.filter((r) => !r.used).map((r) => ruleBox(r, false)),
    shades: raw.fills
      .filter((f) => !isNearWhite(f.color) && !kept.some((p) => contains(p, f)))
      .map(boxOf),
    frames: raw.shapes
      .filter(
        (s) => !s.filled && !grids.some((g) => contains(g, s)) && !kept.some((p) => contains(p, s)),
      )
      .map(boxOf),
    pictures: kept,
    turned,
    chars,
    scanned,
    ocrLayer,
    lostGlyphs: page.lostGlyphs ?? 0,
    skippedImages: page.skippedImages ?? 0,
    partialImages: page.partialImages ?? 0,
    drawnWords: 0,
    stamped: !scanned && loose.length > 2,
    metrics,
    glyphs: raw.all,
    links: options.links ?? [],
    dropped: dropsByReason(page.index, raw.drops),
    ...(raw.unclipped ? { unclipped: true } : {}),
    inks: raw.inks,
    ...(arabicLetters ? { arabicLetters } : {}),
  };
}
