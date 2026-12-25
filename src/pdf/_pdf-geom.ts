/**
 * Geometry of the PDF → Word reader: boxes, the boxes of text, and the tests made on them.
 *
 * Every position is in points (1/72 inch) on the upright page a reader sees, with the origin at
 * the top left and y growing downwards. Text is placed by its baseline `y` and its font size
 * `size` (the em); its box is derived from those two, since a PDF does not store how far the ink
 * of a line reaches up or down.
 *
 * The constants below are the ones these helpers need. Where two parts of the reader use the same
 * notion with different values (the depth of a line below its baseline, say), each value has its
 * own name here and the difference is kept on purpose: unifying them would change the output.
 * Thresholds that belong to one decision only stay where that decision is made; they are listed
 * in THRESHOLDS.md.
 *
 * This module imports nothing at run time, so any reader module can use it without a cycle.
 */

/** A rectangle: x0 ≤ x1 and y0 ≤ y1, in points. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Anything set on a baseline: a word, a row of words, a segment. */
export interface OnBaseline {
  /** Baseline, points from the top. */
  y: number;
  /** Font size: one em, in points. */
  size: number;
}

/* ------------------------------------------------------------------ *
 * Vertical extent of text
 * ------------------------------------------------------------------ */

/**
 * Height of a line's ink above its baseline, in em: the cap height and ascenders of common text
 * faces lie between 0.7 and 0.75 em, and accents a little higher. Used for the top of segments,
 * rows and chart labels alike.
 */
export const ASCENT_EM = 0.8;

/**
 * Two x positions closer than this many em are one (the lines of a region, _pdf-lines.ts; the
 * ends of a formula's bar, _pdf-page.ts `findBars`). Here so that both can read it.
 */
export const TOL_X_EM = 0.2;

/**
 * Depth below the baseline of a segment box (_pdf-blocks.ts `makeSeg`), in em: descenders of
 * common faces reach about 0.2 em. Segment boxes decide which items share a band of the page when
 * columns and gutters are searched.
 */
export const SEG_DESCENT_EM = 0.22;

/**
 * A glyph whose ink reaches more than this, em, under its origin hangs from it (TeX's big
 * operators, delimiters and radicals: `glyphHangs`, _pdf-page.ts). The middle of the gap every
 * table of _tex-metrics.ts leaves: the tips of
 * horizontal braces reach 0.214 em (CMEX10) to 0.231 em (CMEX7), which do not hang; the next
 * glyph, the extension of a brace, 0.310 em to 0.312 em. SEG_DESCENT_EM (0.22) split the tips by
 * design size.
 */
export const HANG_DEPTH_EM = 0.27;

/**
 * A glyph deeper than HANG_DEPTH_EM hangs only when its ink rises at most this, em, over its
 * origin. Read from the Type 1 and CFF programs of the eight formula
 * papers: the 142 glyphs deeper than HANG_DEPTH_EM that TeX hangs from their top rise 0.066 em at
 * most (CMEX and Latin Modern 0.040–0.050, Fourier 0.058, STIXMathExtensions 0.066); the 14
 * others 0.459 em or more (URW Palladio `g j p q y f`, PazoMath `η ρ`, −0.276 … −0.283 em;
 * STIX's text integral −0.320 … 0.824; CMSY's `↕` −0.271 … 0.771): letters and signs set on a
 * baseline, whose descent only is deep. Nothing between; this is the middle.
 */
export const HANG_TOP_EM = 0.25;

/**
 * A glyph whose ink rises more than this, em, over its origin leaves its line upward, as one
 * deeper than HANG_DEPTH_EM leaves it downward, and its ink is kept (`keepsInk`, _pdf-page.ts):
 * STIXMathCalligraphy's display integral (`uni222B.dsp`, −0.269 … 2.000 em, arxiv-2611.24756)
 * stands on its baseline. No other glyph of the fonts whose program is read reaches over 0.959 em
 * (STIX's bracket pieces, kept as pieces), no letter over 0.8.
 */
export const INK_RISE_EM = 1;

/**
 * A radical sign whose ink is known and stands on its baseline (an OpenType size variant, or a
 * sign built of pieces) has its bar within this, em of the sign's size, of the top of its ink
 * (`findBars`, _pdf-page.ts). Word draws the bar as a filled rectangle
 * 0.065 em thick (Cambria Math's `RadicalRuleThickness`) from the end of the sign's advance, its
 * middle 0.016–0.047 em under the top of the sign's ink on the 12 radicals with ink of the six
 * word-eq documents (10–12 pt) and 0.037–0.039 em on the eight of nist-tn2342. The next rule that
 * starts at a sign's end is the bar of a fraction under it, on the axis: 0.6 em or more under the
 * top of the smallest variant kept (−0.278 … 0.963 em, the axis at 0.286).
 */
export const RADICAL_TOP_EM = 0.1;

/**
 * How far, em, the limits of an operator whose ink is known may stand off its centre the way its
 * slant takes them (`applyLimits`, _pdf-math-parse.ts): OpenType moves the
 * upper limit right and the lower one left by half the operator's italic correction. Cambria
 * Math's three display integrals have a correction of 0.369 em in its `MATH` table: 0.184 em each
 * way, and a one-letter limit's centring is off by up to 0.1 em more (word-eq6-wide p2, `∫_a^b`
 * at 11 pt: the lower limit 2.2 pt left of the sign's centre, past TOL_X_EM by the last digit).
 * The other way each limit keeps TOL_X_EM.
 */
export const LIMIT_SLANT_EM = 0.3;

/**
 * The pieces of a sign built of pieces (an OpenType assembly: Word's parentheses, braces and
 * radicals past the largest size variant) stand at one x and their inks meet, within this, em of
 * their size (`joinPieces`, _pdf-page.ts). Word sets them at one x to the
 * hundredth of a point and overlaps them by the connector (Cambria Math's `MinConnectorOverlap`,
 * 0.098 em): word-eq6-wide (A.1), three pieces at x 231.2, inks 120.5–146.0, 144.3–157.7,
 * 156.0–181.5 at 11 pt.
 */
export const PIECE_X_EM = 0.05;

/**
 * Depth below the baseline of a row when the text area of the page is measured
 * (_pdf-blocks.ts `layoutDocument`: top and bottom margins, where a full page ends), in em.
 * Differs from SEG_DESCENT_EM (0.22) for the same notion; kept apart so that the output stays as
 * it is.
 */
export const ROW_DESCENT_EM = 0.25;

/**
 * Where the note finder (_pdf-notes.ts) puts the top of a line, in em above the baseline: a full
 * em, higher than ASCENT_EM (0.8). Used to measure the gap between a rule and the note under it.
 */
export const NOTE_LINE_TOP_EM = 1;

/**
 * Height of the middle of the lower-case letters above the baseline, in em: half the x-height
 * (about 0.5 em in common faces) plus a little. A word's vertical centre decides which grid cell,
 * table, link, picture or drawing it is in.
 */
export const CENTRE_RISE_EM = 0.3;

/** Top of the ink of a line set on baseline `y`. */
export function textTop(y: number, size: number, ascentEm: number = ASCENT_EM): number {
  return y - size * ascentEm;
}

/** Bottom of the ink of a line set on baseline `y`, for a given depth in em. */
export function textBottom(y: number, size: number, descentEm: number): number {
  return y + size * descentEm;
}

/* ------------------------------------------------------------------ *
 * Centres of words and glyphs
 * ------------------------------------------------------------------ */

/** Horizontal middle of a box, a word or a segment. */
export function centreX(b: { x0: number; x1: number }): number {
  return (b.x0 + b.x1) / 2;
}

/** Vertical middle of a box. */
export function centreY(b: { y0: number; y1: number }): number {
  return (b.y0 + b.y1) / 2;
}

/** Vertical middle of the letters of a word (or row) on its baseline: see CENTRE_RISE_EM. */
export function wordCentreY(w: OnBaseline): number {
  return w.y - w.size * CENTRE_RISE_EM;
}

/** Horizontal middle of one glyph drawn at `x` with advance `w`. */
export function glyphCentreX(g: { x: number; w: number }): number {
  return g.x + g.w / 2;
}

/** Vertical middle of one glyph on its baseline, in its own size: see CENTRE_RISE_EM. */
export function glyphCentreY(g: { y: number; style: { size: number } }): number {
  return g.y - g.style.size * CENTRE_RISE_EM;
}

/* ------------------------------------------------------------------ *
 * Boxes
 * ------------------------------------------------------------------ */

/** A copy of the four sides only, without the other fields of the object. */
export function boxOf(b: Box): Box {
  return { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
}

export function width(b: Box): number {
  return b.x1 - b.x0;
}

export function height(b: Box): number {
  return b.y1 - b.y0;
}

export function area(b: Box): number {
  return (b.x1 - b.x0) * (b.y1 - b.y0);
}

/** Length of the common part of the spans a0..a1 and b0..b1; 0 when they are apart. */
export function spanOverlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** The smallest box holding both. */
export function union(a: Box, b: Box): Box {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

/** The common part of two boxes; inverted (x1 < x0 or y1 < y0) when they do not meet. */
export function intersect(a: Box, b: Box): Box {
  return {
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1),
  };
}

/** The same four sides, exactly. */
export function sameBox(a: Box, b: Box): boolean {
  return a.x0 === b.x0 && a.x1 === b.x1 && a.y0 === b.y0 && a.y1 === b.y1;
}

/** The boxes meet or come within `pad` points of each other. */
export function touches(a: Box, b: Box, pad: number): boolean {
  return a.x0 - pad <= b.x1 && b.x0 - pad <= a.x1 && a.y0 - pad <= b.y1 && b.y0 - pad <= a.y1;
}

/**
 * Slack of the containment test, points: a box drawn around text or a cell sits on the same
 * coordinates as its contents, and rounding in the producer moves either by a fraction of a point.
 */
export const CONTAINS_SLACK_PT = 1;

/** `b` lies inside `a`, give or take CONTAINS_SLACK_PT. */
export function contains(a: Box, b: Box): boolean {
  const s = CONTAINS_SLACK_PT;
  return b.x0 >= a.x0 - s && b.x1 <= a.x1 + s && b.y0 >= a.y0 - s && b.y1 <= a.y1 + s;
}

/**
 * How far two boxes must reach into each other to overlap, points: boxes that only share an
 * edge (neighbouring cells, a frame and what it frames) do not.
 */
export const OVERLAP_INSET_PT = 0.5;

/** The boxes overlap by more than OVERLAP_INSET_PT on both axes. */
export function overlaps(a: Box, b: Box): boolean {
  const s = OVERLAP_INSET_PT;
  return a.x0 < b.x1 - s && b.x0 < a.x1 - s && a.y0 < b.y1 - s && b.y0 < a.y1 - s;
}

/** The centre of `a` lies strictly inside `b`. */
export function centreInside(a: Box, b: Box): boolean {
  const cx = centreX(a);
  const cy = centreY(a);
  return cx > b.x0 && cx < b.x1 && cy > b.y0 && cy < b.y1;
}

/** The point lies in the box or on its edge. */
export function pointInBox(b: Box, x: number, y: number): boolean {
  return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
}

/**
 * The point lies inside the box, not on its edge. Differs from `pointInBox` only on the edge;
 * `analyzePage` counts the text on a picture with this one and the words of a drawing with that.
 */
export function pointStrictlyInBox(b: Box, x: number, y: number): boolean {
  return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
}

/* ------------------------------------------------------------------ *
 * Lines: which text shares a row
 * ------------------------------------------------------------------ */

/**
 * How far a baseline may lie below the first baseline of a line and still belong to it, in em
 * of the smaller of the two sizes. Below a quarter em: a raised or lowered script (about 0.33 em)
 * and the next line (more than 1 em) stay apart. Used where glyphs are grouped into lines
 * (_pdf-page.ts `baselines`) and pieces into the lines of a region (_pdf-blocks.ts `flowLines`).
 */
export const BASELINE_TOLERANCE_EM = 0.22;

/**
 * Text on baseline `y` joins a line that started on baseline `firstY`. The callers walk text
 * sorted from the top down, so `y` is never above `firstY`.
 */
export function joinsLine(firstY: number, firstSize: number, y: number, size: number): boolean {
  return y - firstY <= BASELINE_TOLERANCE_EM * Math.min(size, firstSize);
}

/** A piece of a line: its baseline, size and the x extents of its words. */
export interface LinePiece {
  y: number;
  size: number;
  words: readonly { x0: number; x1: number }[];
}

/**
 * Two pieces of text in one region are one line: their baselines lie within
 * BASELINE_TOLERANCE_EM of the larger size, and no word of one stands over a word of the other.
 * Stacked text (x with an index below and an exponent above, a fraction) overlaps in x and stays
 * apart. Display type beside small type stays apart too (`displayBeside`), except in `recognised`
 * text: its sizes are the recogniser's guesses, not the type's. Used to join a region's lines
 * (_pdf-lines.ts `regionLines`) and to check them (I7, _pdf-invariants.ts `checkLines`).
 */
export function oneLine(a: LinePiece, b: LinePiece, recognised = false): boolean {
  if (Math.abs(a.y - b.y) > BASELINE_TOLERANCE_EM * Math.max(a.size, b.size)) return false;
  if (a.words.some((u) => b.words.some((v) => u.x0 < v.x1 && v.x0 < u.x1))) return false;
  return recognised || !displayBeside(a, b);
}

/**
 * Display type: a piece this many times the size of a piece beside it on another baseline, with
 * white of the larger's size between them, is a line of its own (`oneLine`; front pages,
 * _pdf-front.ts, read the same ratio).
 */
export const DISPLAY_RATIO = 1.5;
/** The white, in ems of the larger piece, that sets display type apart from the piece beside it. */
export const DISPLAY_WHITE_EM = 1;

/**
 * Display type beside small type on another baseline (a bill's 36 pt number beside the two small
 * lines of its session): the larger is `DISPLAY_RATIO` times the smaller's size or more, their
 * baselines are apart for the smaller, and `DISPLAY_WHITE_EM` of the larger's size stands
 * between them.
 */
function displayBeside(a: LinePiece, b: LinePiece): boolean {
  const [big, small] = a.size >= b.size ? [a, b] : [b, a];
  if (big.size < DISPLAY_RATIO * small.size) return false;
  if (Math.abs(a.y - b.y) <= BASELINE_TOLERANCE_EM * small.size) return false;
  let white = Number.POSITIVE_INFINITY;
  for (const u of a.words)
    for (const v of b.words) white = Math.min(white, Math.max(u.x0 - v.x1, v.x0 - u.x1));
  return white >= DISPLAY_WHITE_EM * big.size;
}

/**
 * Same row for the note finder (_pdf-notes.ts `findByLook`), in em of the line tested: wider than
 * BASELINE_TOLERANCE_EM (0.22) and strict, because notes are matched line by line after the rows
 * have been cut into segments.
 */
export const NOTE_ROW_EM = 0.35;

/**
 * Same row for a raised note mark that stands alone before its note (_pdf-notes.ts
 * `attachMarks`), in em of the note's line. A third value besides NOTE_ROW_EM (0.35) and
 * BASELINE_TOLERANCE_EM (0.22).
 */
export const MARK_ROW_EM = 0.3;

/** Two baselines are on one row: closer than `toleranceEm` × `size`. */
export function sameRow(y: number, otherY: number, size: number, toleranceEm: number): boolean {
  return Math.abs(y - otherY) < toleranceEm * size;
}

/**
 * Same baseline in absolute points, where no size is at hand: running lines put together from
 * pieces (_pdf-blocks.ts `runningLine`) and the word before a note mark (_pdf-notes.ts `marksIn`).
 * Independent of the type size, unlike the tests above.
 */
export const SAME_BASELINE_PT = 2;

/** Two baselines closer than SAME_BASELINE_PT. */
export function sameBaselinePt(y: number, otherY: number): boolean {
  return Math.abs(y - otherY) < SAME_BASELINE_PT;
}
