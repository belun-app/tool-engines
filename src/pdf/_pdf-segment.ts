/**
 * Region segmenter of the PDF → Word layout: cuts the free text of a page into regions that are each read
 * as one flow (a column, a title above columns, a panel beside them).
 *
 * The method is whitespace cover restricted to vertical strips. A gutter between two columns is a
 * strip of white space that stays empty over several lines on both sides: a gap between two words
 * of one line does not persist (a river of a justified column runs for a line or two), a gutter
 * does. Columns of one band need not share baselines, so no horizontal valley is looked for;
 * horizontal structure comes from what blocks a strip: a title or a figure across the columns, an
 * h-rule, the edge of a frame. A strip is then classified by what stands on its two sides: prose
 * on both is a pair of columns, and so are long lines on both sides that keep their own
 * baselines (formulas or an index fill their lines less than prose does); prose beside short
 * lines that do not pair with it is a sidebar, and anything else the columns of a table, which is
 * left whole for the table finder. (A margin of line numbers is such a table too: told by
 * geometry alone it cannot be told from a two-column list of names and values, so it is left to
 * the tables step.)
 *
 * `cut` takes the tallest strip of a box as a band, with every strip that covers most of it as a
 * further gutter of the band, and recurses on what is above the band, on each column and on what
 * is below. There is no depth limit: every step leaves fewer atoms in each part.
 *
 * Every threshold is in units of the box's `Scale` (_pdf-model.ts): em, word gap or line step of
 * the document, scaled to the size of the text in the box.
 */

import {
  BASELINE_TOLERANCE_EM,
  type Box,
  SEG_DESCENT_EM,
  TOL_X_EM,
  textBottom,
  textTop,
} from "./_pdf-geom.js";
import { MARKER_GAP_EM, isMarker } from "./_pdf-lines.js";
import { lineMath } from "./_pdf-math.js";
import { median, quantile } from "./_pdf-metrics.js";
import {
  type Band,
  DEFAULT_EM,
  type Decision,
  type Evidence,
  type Gutter,
  type Obstacle,
  type PageModel,
  type Region,
  type RegionRole,
  type Scale,
  type Segmentation,
  type Span,
  regionIds,
  scaleOf,
} from "./_pdf-model.js";
import { type Word, hasRtl } from "./_pdf-page.js";

/* ------------------------------------------------------------------ *
 * Thresholds
 * ------------------------------------------------------------------ */

/**
 * Narrowest gutter, in word gaps and in em (the larger wins): between the widest gaps inside a
 * justified line (2.5 gaps at the 99th percentile) and the narrowest gutter measured (3.3 gaps).
 */
export const W_MIN_GAPS = 2.75;
export const W_MIN_EM = 0.6;
/**
 * …but the word-gap term no wider than this, em: OCR text has gaps of 0.42 em, which would ask
 * 1.16 em of a gutter, more than the 1.12 em gutters of the same scans (crs-ip371s).
 */
export const W_MIN_MAX_EM = 1;
/** Lines on each side of a strip that make it a gutter: a river does not persist so long. */
export const N_SIDE = 4;
/** Lines on each side of a strip at least WIDE_STRIP × W_MIN wide: a wide gap needs less proof. */
export const N_SIDE_WIDE = 2;
export const WIDE_STRIP = 2;
/** Least height of a gutter, in line steps: the extent of N_SIDE lines. */
export const H_MIN_STEPS = 4;
/**
 * A drawn vertical separator needs only this much clear space across it, em (half on each side):
 * it waives W_MIN, and a rule in a gutter of 0.4 em still separates.
 */
export const V_RULE_CLEAR_EM = 0.3;
/** Prose: lines fill this share of the side's width on average… */
export const PROSE_FILL = 0.62;
/** …hold at least this many characters (median)… */
export const PROSE_CHARS = 16;
/** …and the side is at least this wide, em. */
export const PROSE_WIDTH_EM = 8;
/**
 * Lines opposite each other are paired when their baselines are this close, in em of the smaller
 * of the two: the cells of a table row share a baseline, a title beside lines of text does not
 * pair with whichever of them it happens to be near.
 */
export const PAIR_EM = BASELINE_TOLERANCE_EM;
/**
 * The lines of the shorter side pair with lines opposite at most this often in a sidebar beside
 * prose, and in columns of text that does not fill its lines; table rows pair (0.89-1.0 on the
 * dev corpus), columns of a two-column paper or an index do not (0.31-0.45).
 */
export const UNPAIRED_MAX = 0.5;
/** The extent of a side of a strip runs between these quantiles of its starts and ends. */
export const SIDE_EXTENT_Q = 0.1;
/**
 * A title runs on from one line to the next below it when their baselines are at most this far
 * apart, in em of the smaller type: the leading of a block of lines (1.0-1.3), less than the space
 * before the next block…
 */
export const RUN_ON_STEP_EM = 1.5;
/** …their type sizes differ by at most this share of the larger… */
export const RUN_ON_SIZE = 0.1;
/**
 * …and both are set in type at least this many times the body's size: display type, a title's (IRS
 * Pub. 505 p1 of the benchmark: 26.5 pt over a body of 8 pt). Text in body type beside a zone is a
 * column over the zone's height and flows on below it.
 */
export const RUN_ON_TITLE = 1.2;
/**
 * A gutter runs on through a zone set across the columns on both sides of it (a table or a
 * figure) when the narrower of its parts above and below the zone lies within the wider, give or
 * take this much, em: the runs between such zones count together towards a gutter's height and
 * lines.
 */
export const THROUGH_ZONE_EM = 1;
/** Starts of line pieces closer than this are one candidate, em; their ends likewise. */
export const START_CLUSTER_EM = 0.25;
/**
 * A line of the ragged side of a gutter (the side its candidate was not taken from) may reach this
 * share of the least gutter into the probe and still stand beside it, not across it: the ends of
 * an OCR column's lines wander by a point or two around a gutter barely wider than W_MIN
 * (crs-ip371s p3: 10.4-12.6 pt against 11). The gutter must still hold W_MIN at the median of
 * its lines, and a line at either end of it that reaches into the probe with less than
 * RAGGED_TRIM of that median is no part of it (Tesseract's tab vectors: the median gutter, and
 * the ends trimmed at half of it; oss/THIRD_PARTY_NOTICES.md).
 */
export const INTRUDE_SHARE = 0.5;
export const RAGGED_TRIM = 0.5;
/**
 * A gutter found from the ends of lines (a column justified on its right, with text set ragged on
 * its left beside it: figures, centred lines) asks more than one found from their starts: this
 * many lines on each side whatever its width, and this many W_MIN of white (Tesseract asks a
 * ragged tab stop for more points and a wider gutter than an aligned one; its tab stops are found
 * at right edges too: oss/THIRD_PARTY_NOTICES.md).
 */
export const N_SIDE_RAGGED = 5;
export const RAGGED_GUTTER = 1.5;
/**
 * The column next to a gutter: the facing lines that start (on its right) or end (on its left)
 * within this many em of it. A facing line wholly past that column (a line of the next column
 * facing the gutter where the near one has stopped, or white across the page beside a picture of
 * a scan) stands beside other white and is no line of the strip, when the near column has N_SIDE
 * lines (crs-ip371s p3: the columns over a photograph that has no box of its own).
 */
export const NEAR_COLUMN_EM = 4;
/**
 * A line piece reaching across a probe is cut there only where the white at the probe is this many
 * times the median white between its words (`cutsAt`).
 */
export const CUT_GAP = 2;
/** Strips whose extents are this close (line steps) and whose gutters meet are one strip. */
export const MERGE_STEPS = 1.5;
/** A strip is a further gutter of a band when it covers this share of the band's height. */
export const BAND_COVER = 0.8;
/**
 * White space across the whole of a band at least this many line steps tall stacks it into two
 * bands of the same gutters, each read column by column (arxiv-2611.21227 p4, a summary in two
 * columns over references in two columns, 4.2 steps apart; the space between paragraphs and
 * around headings is under 2 steps).
 */
export const VALLEY_STEPS = 3;
/**
 * Side heads: a band of two columns whose left column, at most HEAD_COLUMN_RATIO of the right
 * one's width (a margin column, not a column of a page set in two: arxiv-2611.23934 p7, whose
 * right column is set smaller), holds only type at least HEAD_SIZE_RATIO times the size of the
 * right column's (headings in the margin column), is stacked at the top of each block of that
 * column that starts HEAD_WHITE_STEPS line steps or more below the block before it, where a line
 * of the right column starts within HEAD_ALIGN_EM of the block's top and none runs across it:
 * each head is read with the text it heads (gao-08-447sp p28, four heads beside one column).
 * A head ends in no stop, comma or colon (a lead paragraph or a pull quote in larger type beside
 * the text is read whole, before it; a head of the margin column runs to seven lines and more,
 * gao-08-447sp p22), and the line beside its top opens a paragraph: PARAGRAPH_WHITE_STEPS line
 * steps of white over it.
 */
export const HEAD_COLUMN_RATIO = 0.6;
export const HEAD_SIZE_RATIO = 1.05;
export const HEAD_WHITE_STEPS = 1;
export const HEAD_ALIGN_EM = 0.5;
export const PARAGRAPH_WHITE_STEPS = 0.5;
/**
 * Columns are of one width when the distances between their starts differ by no more than this,
 * em: a strip classed as a table's next to another gutter of the same band, with three columns of
 * one width, is a gutter of that band too (`besideColumns`).
 */
export const COLUMN_MATCH_EM = 1;
/**
 * …and the last of the three columns, ragged, reaches at least this share of the pitch (the
 * index of irs-p596 p41: 0.86).
 */
export const LAST_COLUMN_SHARE = 0.5;
/**
 * A piece hides another from the gutter only when it reaches the other's height; pieces that start
 * more than this many em above it (three lines of type) cannot, and the search stops there.
 */
export const FACING_LOOKBACK_EM = 3;

/* ------------------------------------------------------------------ *
 * Atoms and pieces
 * ------------------------------------------------------------------ */

/** Something solid on the page: a word, an obstacle, or a horizontal rule of no thickness. */
interface Atom extends Box {
  word?: Word;
  obstacle?: Obstacle;
}

/** Words of one line with no gap of W_MIN or more between them. */
interface Piece extends Box {
  words: Word[];
  y: number;
  size: number;
  chars: number;
}

const wordAtom = (w: Word): Atom => ({
  x0: w.x0,
  x1: w.x1,
  y0: textTop(w.y, w.size),
  y1: textBottom(w.y, w.size, SEG_DESCENT_EM),
  word: w,
});

const centreY = (b: Box) => (b.y0 + b.y1) / 2;

/** Least width of a gutter in a box of scale `s`, points. */
export const minGutter = (s: Scale) =>
  Math.max(Math.min(W_MIN_GAPS * s.gap, W_MIN_MAX_EM * s.em), W_MIN_EM * s.em);

/** The piece of the words `words` of one line, in order. */
function pieceFrom(words: Word[]): Piece {
  const size = median(words.map((w) => w.size));
  const y = median(words.map((w) => w.y));
  return {
    words,
    x0: Math.min(...words.map((w) => w.x0)),
    x1: Math.max(...words.map((w) => w.x1)),
    y0: textTop(y, size),
    y1: textBottom(y, size, SEG_DESCENT_EM),
    y,
    size,
    chars: words.reduce((n, w) => n + w.text.length, 0) + words.length - 1,
  };
}

/**
 * Whether piece `p` may be cut into `own` (words at one end of it) and the rest: the white between
 * the two is at least CUT_GAP times the median white between its words. A line set with wide word
 * spaces whose spaces happen to fall in the gutters stays whole (crs-ip371s p4, a footer of
 * 12.5 pt type spaced 7-9 pt over gutters of 5-8 pt); a line of one column that comes within less
 * than W_MIN of the next column's does not (p3: 9.8 pt against spaces of 3.2). Words that touch
 * or overlap leave no space to measure by: the median is that of the spaces there are.
 */
function cutsAt(p: Piece, own: readonly Word[]): boolean {
  const rest = p.words.filter((w) => !own.includes(w));
  if (rest.length === 0 || own.length === 0) return false;
  const ownX0 = Math.min(...own.map((w) => w.x0));
  const ownX1 = Math.max(...own.map((w) => w.x1));
  const restX0 = Math.min(...rest.map((w) => w.x0));
  const restX1 = Math.max(...rest.map((w) => w.x1));
  const white = restX0 >= ownX1 ? restX0 - ownX1 : ownX0 >= restX1 ? ownX0 - restX1 : null;
  if (white === null) return false;
  // The white between words: words that touch or overlap (a face whose advances overrun) leave
  // none, and a word that ends before the one ahead of it does is measured from the reach so far.
  const sorted = [...p.words].sort((a, b) => a.x0 - b.x0);
  const spaces: number[] = [];
  let reach = sorted[0].x1;
  for (const w of sorted.slice(1)) {
    if (w.x0 > reach) spaces.push(w.x0 - reach);
    reach = Math.max(reach, w.x1);
  }
  return spaces.length > 0 && white >= CUT_GAP * median(spaces);
}

/**
 * The words of `atoms` cut into pieces: lines (baselines within BASELINE_TOLERANCE_EM) split at
 * every gap of `wMin` or more.
 */
function piecesOf(atoms: readonly Atom[], wMin: number): Piece[] {
  const words = atoms
    .flatMap((a) => (a.word ? [a.word] : []))
    .sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const lines: Word[][] = [];
  let first: Word | null = null;
  for (const w of words) {
    const line = lines[lines.length - 1];
    if (first && line && w.y - first.y <= BASELINE_TOLERANCE_EM * Math.min(w.size, first.size))
      line.push(w);
    else {
      lines.push([w]);
      first = w;
    }
  }
  const out: Piece[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x0 - b.x0);
    let cur: Word[] = [];
    const flush = () => {
      if (cur.length === 0) return;
      out.push(pieceFrom(cur));
      cur = [];
    };
    // The right edge of the piece so far: a word may end before the one ahead of it does.
    let reach = Number.NEGATIVE_INFINITY;
    for (const w of line) {
      if (cur.length && w.x0 - reach >= wMin) {
        flush();
        reach = Number.NEGATIVE_INFINITY;
      }
      cur.push(w);
      reach = Math.max(reach, w.x1);
    }
    flush();
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Strips
 * ------------------------------------------------------------------ */

export type StripKind = "columns" | "sidebar" | "table";

/** A vertical strip of white space with text on both sides. */
export interface Strip {
  /** The gutter: from the right edge of the left side to the left edge of the right side. */
  x0: number;
  x1: number;
  /** Extent of what stands on its two sides. */
  y0: number;
  y1: number;
  /** A drawn rule runs down it. */
  ruled: boolean;
  /** Pieces next to the gutter on each side: one per line of the adjacent column. */
  left: Piece[];
  right: Piece[];
  kind: Decision<StripKind>;
  /** A zone found before segmentation (a table, a figure) stands on one side: no pieces there. */
  beside?: boolean;
  /** …on the left of the gutter (true) or on its right (false); unset when on both sides. */
  zoneLeft?: boolean;
  /**
   * Too short or too few lines to be a gutter on its own, it lies at a gutter of the document
   * (`SegmentOptions.gutters`): a gutter only where its sides are columns of text.
   */
  known?: boolean;
}

/**
 * A table, figure or contents zone found before segmentation: what stands beside it is a column
 * apart.
 */
const isZoneAtom = (a: Atom) => a.obstacle !== undefined && a.obstacle.kind !== "picture";

/**
 * Whether `a` stands in the white space [x0, x1]: text or an obstacle that reaches into it, or a
 * rule that runs across it. A rule that only pokes into a gutter (the top of a frame drawn a point
 * wider than its column) separates nothing. Rules are tested against the whole gutter, once it is
 * known, not against the probe that found it (`findStrips`): a rule of one column reaching into
 * the gutter blocks a probe on that side of it as little as one on the other.
 */
const crosses = (a: Atom, x0: number, x1: number) =>
  a.word || a.obstacle ? a.x0 < x1 && a.x1 > x0 : a.x0 <= x0 && a.x1 >= x1;

/** Free vertical intervals of [y0, y1] between the blockers. */
function runsBetween(blockers: Atom[], y0: number, y1: number): Array<[number, number]> {
  const sorted = [...blockers].sort((a, b) => a.y0 - b.y0);
  const out: Array<[number, number]> = [];
  let from = y0;
  for (const b of sorted) {
    if (b.y0 > from) out.push([from, b.y0]);
    from = Math.max(from, b.y1);
  }
  if (y1 > from) out.push([from, y1]);
  return out;
}

/**
 * The pieces of `side` that face the strip: on the right side, those with no other piece of the
 * side to their left at the same height (and mirrored on the left). One per line of the column
 * next to the gutter, though columns further away do not share its baselines.
 */
function facing(side: Piece[], toRight: boolean): Piece[] {
  // A side in order already is read as it is: the sort would leave it so.
  const byTop = (a: Piece, b: Piece) => a.y0 - b.y0;
  const sorted = inOrder(side, byTop) ? side : [...side].sort(byTop);
  return sorted.filter((p, i) => {
    // Pieces sorted by top: one that starts FACING_LOOKBACK_EM above `p` can no longer reach it.
    for (let k = i - 1; k >= 0 && sorted[k].y0 > p.y0 - FACING_LOOKBACK_EM * p.size; k--)
      if (hides(sorted[k], p, toRight)) return false;
    for (let k = i + 1; k < sorted.length && sorted[k].y0 < p.y1; k++)
      if (hides(sorted[k], p, toRight)) return false;
    return true;
  });
}

/** Whether no element of `list` compares below the one before it (`sortInPlace`'s test). */
function inOrder<T>(list: readonly T[], compare: (a: T, b: T) => number): boolean {
  for (let i = 1; i < list.length; i++) if (!(compare(list[i], list[i - 1]) >= 0)) return false;
  return true;
}

/** `q` stands between the strip and `p` at the same height. */
const hides = (q: Piece, p: Piece, toRight: boolean) =>
  q !== p && q.y0 < p.y1 && p.y0 < q.y1 && (toRight ? q.x1 <= p.x0 : q.x0 >= p.x1);

/**
 * The atoms whose centre lies strictly between two heights, in the order of `atoms`: the
 * function returned finds them by binary search over the centres, sorted once. (Filtering all
 * the atoms for every free run of every probe grew with the square of the lines of a box.)
 */
function byCentre(atoms: readonly Atom[]): (ya: number, yb: number) => Atom[] {
  const order = atoms.map((_, i) => i).filter((i) => !Number.isNaN(centreY(atoms[i])));
  // NaN for an atom with no centre: no comparison holds for it.
  const centres = new Float64Array(atoms.length).fill(Number.NaN);
  for (const i of order) centres[i] = centreY(atoms[i]);
  order.sort((i, j) => centres[i] - centres[j]);
  const byHeight = Int32Array.from(order);
  // A run that holds more than this many atoms is read by a scan of all of them, in order,
  // rather than by sorting its hits.
  const scanFrom = atoms.length >> 3;
  return (ya, yb) => {
    // No centre lies between bounds that are not in order (or not numbers).
    if (!(ya < yb)) return [];
    let lo = 0;
    let hi = byHeight.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (centres[byHeight[mid]] <= ya) lo = mid + 1;
      else hi = mid;
    }
    let end = lo;
    while (end < byHeight.length && centres[byHeight[end]] < yb) end++;
    if (end - lo > scanFrom) {
      const all: Atom[] = [];
      for (let i = 0; i < atoms.length; i++)
        if (centres[i] > ya && centres[i] < yb) all.push(atoms[i]);
      return all;
    }
    // A typed array sorts its numbers ascending.
    const hits = byHeight.slice(lo, end).sort();
    const out: Atom[] = new Array(hits.length);
    for (let k = 0; k < hits.length; k++) out[k] = atoms[hits[k]];
    return out;
  };
}

/** Atoms are put in this many bins of x, of equal width, for the probes of a box (`byX`). */
const X_BINS = 64;

/**
 * The atoms a probe may meet: the function returned gives, for [x0, x1], every atom whose extent
 * meets it, edges included, and every atom with an edge that is no finite number or a left edge
 * past its right one, all in the order of `atoms` (a few others may come with them). The atoms
 * are put in bins of x once, so that a probe reads the bins it spans, not every atom of the box.
 * Bounds out of order (or not numbers) give every atom.
 */
function byX(atoms: readonly Atom[]): (x0: number, x1: number) => readonly Atom[] {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  // Atoms no bin can hold: they are given for every probe.
  const always: number[] = [];
  const binned: number[] = [];
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    if (Number.isFinite(a.x0) && Number.isFinite(a.x1) && a.x0 <= a.x1) {
      lo = Math.min(lo, a.x0);
      hi = Math.max(hi, a.x1);
      binned.push(i);
    } else always.push(i);
  }
  if (binned.length === 0) return () => atoms;
  const width = (hi - lo) / X_BINS || 1;
  // Never decreasing in x, so an atom and a probe that share a point share that point's bin.
  const bin = (x: number) => Math.min(X_BINS - 1, Math.max(0, Math.floor((x - lo) / width)));
  const bins: number[][] = Array.from({ length: X_BINS }, () => []);
  for (const i of binned)
    for (let b = bin(atoms[i].x0); b <= bin(atoms[i].x1); b++) bins[b].push(i);
  // seen[i] === stamp: atom i is already among the hits of this probe.
  const seen = new Int32Array(atoms.length);
  let stamp = 0;
  return (x0, x1) => {
    if (!(x0 <= x1)) return atoms;
    stamp++;
    const found = [...always];
    for (let b = bin(x0); b <= bin(x1); b++)
      for (const i of bins[b])
        if (seen[i] !== stamp) {
          seen[i] = stamp;
          found.push(i);
        }
    // A typed array sorts its numbers ascending.
    const hits = Int32Array.from(found).sort();
    const out: Atom[] = new Array(hits.length);
    for (let k = 0; k < hits.length; k++) out[k] = atoms[hits[k]];
    return out;
  };
}

/** The least value of `f` over `list`, as `Math.min(...list.map(f))` gives it. */
function leastOf<T>(list: readonly T[], f: (a: T) => number): number {
  let m = Number.POSITIVE_INFINITY;
  for (const a of list) m = Math.min(m, f(a));
  return m;
}

/** The greatest value of `f` over `list`, as `Math.max(...list.map(f))` gives it. */
function mostOf<T>(list: readonly T[], f: (a: T) => number): number {
  let m = Number.NEGATIVE_INFINITY;
  for (const a of list) m = Math.max(m, f(a));
  return m;
}

/** Lines of `pieces` within [y0, y1] by their baseline. */
const linesWithin = (pieces: Piece[], y0: number, y1: number) =>
  pieces.filter((p) => p.y >= y0 && p.y <= y1).length;

/**
 * The strips of white space in `box`: for every candidate x (a column of line starts, or a drawn
 * vertical rule), the runs of the strip left of it that nothing crosses, with enough lines on both
 * sides. Strips of one gutter found from several candidates are merged.
 */
export function findStrips(
  box: Box,
  atoms: readonly Atom[],
  vrules: readonly Box[],
  scale: Scale,
  verdicts: readonly StripVerdict[] = [],
  gutters: readonly Gutter[] = [],
  through: Strip[] = [],
): Strip[] {
  const wMin = minGutter(scale);
  const pieces = piecesOf(atoms, wMin);
  const words = atoms.filter((a) => a.word);
  if (words.length === 0) return [];
  const left = Math.min(...words.map((a) => a.x0));

  // Candidates: columns of piece starts, at least N_SIDE_WIDE strong, the gutter left of them;
  // and columns of piece ends, the gutter right of them (a column justified on its right beside
  // one set ragged on its left).
  const right = Math.max(...words.map((a) => a.x1));
  const probes: Probe[] = [];
  const near = START_CLUSTER_EM * scale.em;
  const starts = pieces.map((p) => p.x0).sort((a, b) => a - b);
  for (let i = 0; i < starts.length; ) {
    let j = i + 1;
    while (j < starts.length && starts[j] - starts[j - 1] <= near) j++;
    const c = starts[i];
    if (j - i >= N_SIDE_WIDE && c - wMin > left)
      probes.push({ x0: c - wMin, x1: c, ruled: null, ragged: "left" });
    i = j;
  }
  const ends = pieces.map((p) => p.x1).sort((a, b) => b - a);
  for (let i = 0; i < ends.length; ) {
    let j = i + 1;
    while (j < ends.length && ends[j - 1] - ends[j] <= near) j++;
    const c = ends[i];
    if (j - i >= N_SIDE_RAGGED && c + wMin < right)
      probes.push({ x0: c, x1: c + wMin, ruled: null, ragged: "right" });
    i = j;
  }
  const clear = (V_RULE_CLEAR_EM / 2) * scale.em;
  for (const r of vrules)
    if (r.y1 - r.y0 >= H_MIN_STEPS * scale.step && r.x0 > box.x0 && r.x0 < box.x1)
      probes.push({ x0: r.x0 - clear, x1: r.x0 + clear, ruled: r });
  // The sides of a zone are edges like the edge of a column of text: the text beside a table or
  // a figure, over the zone's height, is a column of its own, not lines that flow after it.
  for (const a of atoms)
    if (isZoneAtom(a)) {
      probes.push({ x0: a.x1, x1: a.x1 + wMin, ruled: null, zone: a });
      probes.push({ x0: a.x0 - wMin, x1: a.x0, ruled: null, zone: a });
    }

  // A probe inside a column is blocked by each of its lines and leaves a free run between every
  // two of them: the atoms centred in a run are looked up by height, not by a scan of the box.
  const centredIn = byCentre(atoms);
  // …and the atoms a probe may cross, by x.
  const meeting = byX(atoms);
  // The pieces of one side: a piece with words on both sides of a probe is cut there (its words
  // on the probe's other side, past white of less than W_MIN, are the next column's: the OCR
  // gutters of crs-ip371s p3, 9.8-10.4 pt against 11). The same words give the same piece.
  // Pieces in `whole` are not cut, nor pieces whose white at the probe is no wider than the white
  // between their own words (`cutsAt`).
  // Each words' set of a piece is read once: its part, or the piece itself where it is not cut.
  const parts = new Map<Piece, Map<string, Piece>>();
  const wholeOf = new Map<Piece, Piece>();
  // The side's words are counted by piece (`pieceAt`), in arrays stamped per call: the pieces in
  // the order the side first meets them.
  const pieceAt = new Map<Word, number>();
  for (const [i, p] of pieces.entries()) for (const w of p.words) pieceAt.set(w, i);
  const seenAt = new Int32Array(pieces.length);
  const counts = new Int32Array(pieces.length);
  let sideStamp = 0;
  const sidePieces = (side: Atom[], whole?: ReadonlySet<Piece>) => {
    sideStamp++;
    const order: number[] = [];
    for (const a of side)
      if (a.word) {
        const i = pieceAt.get(a.word) as number;
        if (seenAt[i] !== sideStamp) {
          seenAt[i] = sideStamp;
          counts[i] = 0;
          order.push(i);
        }
        counts[i]++;
      }
    let mine: Set<Word> | null = null;
    return order.map((i) => {
      const p = pieces[i];
      if (counts[i] === p.words.length || whole?.has(p)) return p;
      mine ??= new Set(side.flatMap((a) => (a.word ? [a.word] : [])));
      const held = mine;
      const own = p.words.filter((w) => held.has(w));
      const key = own.map((w) => p.words.indexOf(w)).join(",");
      let byKey = parts.get(p);
      if (!byKey) {
        byKey = new Map();
        parts.set(p, byKey);
      }
      let part = byKey.get(key);
      if (!part) {
        part = cutsAt(p, own) ? pieceFrom(own) : p;
        byKey.set(key, part);
        if (part !== p) wholeOf.set(part, p);
      }
      return part;
    });
  };
  // The pieces whose parts among the facing pieces `near` (right of a probe when `toRight`) are a
  // lone list marker (it opens the item after it, `withItems`), or stand a gutter's width or more
  // past the extent of the other facing pieces, into the white.
  const hungParts = (near: Piece[], toRight: boolean): Piece[] => {
    const rest = near.filter((p) => !wholeOf.has(p));
    if (rest.length === near.length) return [];
    const [x0, x1] = rest.length ? sideExtent(rest) : [Number.NaN, Number.NaN];
    return near.flatMap((p) => {
      const of = wholeOf.get(p);
      const out = toRight ? p.x1 <= x0 - wMin : p.x0 >= x1 + wMin;
      return of && (loneMarker(p) || out) ? [of] : [];
    });
  };
  // A contents list is set from its column's edge: a probe at that edge has it on its right, even
  // where its box starts a hair left of the other lines.
  const edge = TOL_X_EM * scale.em;
  const atEdge = (a: Atom, probe: { x1: number }) =>
    a.obstacle?.kind === "contents" && a.x0 >= probe.x1 - edge && a.x0 < probe.x1;
  // A word of the probe's ragged side that reaches into it by less than INTRUDE_SHARE of it, in a
  // line of text: a displayed formula that reaches towards its number stands across the white
  // between them (arxiv-2611.12482 p28).
  const reach = INTRUDE_SHARE * wMin;
  const formula = new Map<Piece, boolean>();
  const inFormula = (w: Word) => {
    const p = pieces[pieceAt.get(w) as number];
    let f = formula.get(p);
    if (f === undefined) {
      const m = lineMath(p.words);
      f = m.formula || m.satellite;
      formula.set(p, f);
    }
    return f;
  };
  const intrudes = (a: Atom, probe: Probe) =>
    a.word !== undefined &&
    (probe.ragged === "left"
      ? a.x0 < probe.x0 && a.x1 <= probe.x0 + reach
      : probe.ragged === "right" && a.x1 > probe.x1 && a.x0 >= probe.x1 - reach) &&
    !inFormula(a.word);
  const found: Strip[] = [];
  const fromEnds: Strip[] = [];
  for (const probe of probes) {
    const runs: Run[] = [];
    const blockers: Atom[] = [];
    // The probe lies inside any gutter found from it: a rule across the gutter runs across it.
    const rules: Atom[] = [];
    for (const a of meeting(probe.x0, probe.x1))
      if (crosses(a, probe.x0, probe.x1) && !atEdge(a, probe) && !intrudes(a, probe))
        (a.word || a.obstacle ? blockers : rules).push(a);
    const onLeft = (a: Atom) =>
      a.x1 <= probe.x0 || (probe.ragged === "left" && a.x0 < probe.x0 && intrudes(a, probe));
    const onRight = (a: Atom) =>
      a.x0 >= probe.x1 || atEdge(a, probe) || (probe.ragged === "right" && intrudes(a, probe));
    const along = probe.ruled ?? probe.zone;
    const y0 = along ? Math.max(box.y0, along.y0) : box.y0;
    const y1 = along ? Math.min(box.y1, along.y1) : box.y1;
    // Runs read again are put at the end of the queue; it is read in order, front to back.
    const queue = runsBetween(blockers, y0, y1);
    for (let q = 0; q < queue.length; q++) {
      const [ra, rb] = queue[q];
      const inRun = centredIn(ra, rb);
      // A strip needs lines facing it on the left. With none there, no marker hangs into the
      // gutter either, and the left side stays empty: most runs, such as those of a probe at a
      // paragraph indent, end here.
      const leftOf = inRun.filter(onLeft);
      const leftPieces = sidePieces(leftOf);
      const cutLeft = facing(leftPieces, false);
      const zoneLeft = probe.zone !== undefined && leftOf.includes(probe.zone as Atom);
      if (cutLeft.length === 0 && !zoneLeft) continue;
      // A part of a piece cut at the probe that stands out in the white, a gutter's width or more
      // past where the other facing lines of its side end (a reference's number set out before
      // its text, the text's wrapped lines starting where the number's line goes on: arxiv-
      // 2611.23986 p11), opens the line on the probe's other side: that piece stays whole.
      // A side with no part of a piece has no part among its facing pieces either.
      const rightAtoms = inRun.filter(onRight);
      const rightOf = sidePieces(rightAtoms);
      const whole = new Set([
        ...hungParts(cutLeft, false),
        ...hungParts(rightOf.some((p) => wholeOf.has(p)) ? facing(rightOf, true) : [], true),
      ]);
      const nearLeft = whole.size ? facing(sidePieces(leftOf, whole), false) : cutLeft;
      const hanging = hangingMarkers(nearLeft, wMin);
      // With no piece kept whole and no marker hung, the sides are those read above.
      const plain = whole.size === 0 && hanging.size === 0;
      const ls = plain
        ? leftOf
        : inRun.filter((a) => onLeft(a) && !(a.word && hanging.has(a.word)));
      const rs = plain
        ? rightAtoms
        : inRun.filter((a) => onRight(a) || (a.word && hanging.has(a.word)));
      const lAll = plain ? leftPieces : sidePieces(ls, whole);
      const rAll = plain ? rightOf : sidePieces(rs, whole);
      // A piece with words on both sides of white space that is not cut there (`cutsAt`) stands
      // across it, as a line that reaches across does: a heading over both columns whose word
      // space at the gutter is loose but no wider than its others would be torn in two at the
      // gutter. The run is read again above and below it. A drawn rule or a zone's side parts what
      // stands on its two sides whatever their spaces, and a list marker alone on one side opens
      // the item on the other (arxiv-2611.24756 p12: "3." hung into the gutter).
      let leftWords: Set<Word> | null = null;
      const markerApart = (p: Piece) => {
        leftWords ??= new Set(ls.flatMap((a) => (a.word ? [a.word] : [])));
        const held = leftWords;
        const own = p.words.filter((w) => held.has(w));
        const rest = p.words.filter((w) => !held.has(w));
        return [own, rest].some((part) => part.length === 1 && isMarker(part[0].text));
      };
      const onBoth = lAll.length && rAll.length ? new Set(rAll) : null;
      const uncut =
        probe.ruled || probe.zone || !onBoth
          ? []
          : lAll.filter((p) => !whole.has(p) && onBoth.has(p) && !markerApart(p));
      if (uncut.length) {
        const held = new Set(uncut.flatMap((p) => p.words));
        queue.push(
          ...runsBetween(
            inRun.filter((a) => a.word && held.has(a.word)),
            ra,
            rb,
          ),
        );
        continue;
      }
      let lp = facing(lAll, false);
      let rp = facing(withItems(rAll), true);
      const zoneRight = probe.zone !== undefined && rs.includes(probe.zone as Atom);
      if ((lp.length === 0 && !zoneLeft) || (rp.length === 0 && !zoneRight)) continue;
      if (lp.length === 0 && rp.length === 0) continue;
      // The ragged side's lines that reach into the probe: the gutter holds W_MIN at the median
      // of its lines, and a line at either end with less than RAGGED_TRIM of that median is
      // trimmed off (the run is read again without it).
      if (
        probe.ragged &&
        (ls.some((a) => intrudes(a, probe)) || rs.some((a) => intrudes(a, probe)))
      ) {
        const side = probe.ragged === "left" ? lp : rp;
        const white = (p: Piece) => (probe.ragged === "left" ? probe.x1 - p.x1 : p.x0 - probe.x0);
        const usual = median(side.map(white));
        if (usual < wMin) continue;
        const sorted = [...side].sort((a, b) => a.y - b.y);
        const first = sorted[0];
        const last = sorted[sorted.length - 1];
        const trim = (p: Piece) => white(p) < wMin && white(p) < RAGGED_TRIM * usual;
        if (trim(first) || trim(last)) {
          const from = trim(first) ? Math.max(ra, first.y1) : ra;
          const to = trim(last) ? Math.min(rb, last.y0) : rb;
          if (to > from && (from > ra || to < rb)) queue.push([from, to]);
          continue;
        }
      }
      // Lines wholly past the column next to the gutter stand beside other white.
      const kept = nearColumn(lp, rp, probe, scale);
      const apart = kept.left.length < lp.length || kept.right.length < rp.length;
      // Where the lines past the near column all stand below (or above) those of it, the run is
      // read again in two parts, cut between them: in one the near columns face each other, in
      // the other the lines left face what lies beyond.
      if (apart) {
        const keep = new Set([...kept.left, ...kept.right]);
        const far = [...lp, ...rp].filter((p) => !keep.has(p));
        const near = [...keep];
        const nearTop = Math.min(...near.map((p) => p.y0));
        const nearBottom = Math.max(...near.map((p) => p.y1));
        const farTop = Math.min(...far.map((p) => p.y0));
        const farBottom = Math.max(...far.map((p) => p.y1));
        const cut =
          farTop >= nearBottom
            ? (nearBottom + farTop) / 2
            : farBottom <= nearTop
              ? (farBottom + nearTop) / 2
              : null;
        if (cut !== null && cut > ra && cut < rb) {
          queue.push([ra, cut], [cut, rb]);
          continue;
        }
      }
      lp = kept.left;
      rp = kept.right;
      const lsKept = apart ? keptAtoms(ls, lp) : ls;
      const rsKept = apart ? keptAtoms(rs, rp) : rs;
      if ((lp.length === 0 && !zoneLeft) || (rp.length === 0 && !zoneRight)) continue;
      const top = Math.max(
        leastOf(lsKept, (a) => a.y0),
        leastOf(rsKept, (a) => a.y0),
      );
      const bottom = Math.min(
        mostOf(lsKept, (a) => a.y1),
        mostOf(rsKept, (a) => a.y1),
      );
      const gx0 = mostOf(ls, (a) => a.x1);
      const gx1 = leastOf(rs, (a) => a.x0);
      // Something on one side reaches past the other side's edge: no white space runs between.
      if (gx1 <= gx0) continue;
      // White at the document's gutter (seen between columns on other pages) needs less proof:
      // N_SIDE_WIDE lines on each side, whatever its height (a side head of two lines in the
      // margin column, a few lines of columns between two tables).
      const atKnown =
        !probe.ruled &&
        !probe.zone &&
        probe.ragged !== "right" &&
        gutters.some((g) => withinGutter(g, { x0: gx0, x1: gx1, em: scale.em }));
      const need =
        probe.ragged === "right"
          ? N_SIDE_RAGGED
          : gx1 - gx0 >= WIDE_STRIP * wMin
            ? N_SIDE_WIDE
            : N_SIDE;
      const lines: [number, number] = [linesWithin(lp, top, bottom), linesWithin(rp, top, bottom)];
      // A drawn rule is a gutter as tall as itself (checked above); white space must be as tall
      // where the text on both sides of it stands. A zone's side needs no lines: the zone stands
      // there whole.
      const tooShort = (least: number, height: boolean) =>
        (height && !probe.ruled && bottom - top < H_MIN_STEPS * scale.step) ||
        (!zoneLeft && lines[0] < least) ||
        (!zoneRight && lines[1] < least) ||
        (probe.ragged === "right" && gx1 - gx0 < RAGGED_GUTTER * wMin);
      const own = !tooShort(need, true);
      const known = !own && atKnown && !tooShort(N_SIDE_WIDE, false);
      const short = !own && !known;
      // The extent of what stands on the two sides: with lines past the near columns left out,
      // the extent of the lines kept.
      const extent = apart ? [...lsKept, ...rsKept] : inRun;
      const strip: Strip = {
        x0: gx0,
        x1: gx1,
        // Within the free run: a tall atom centred in it must not stretch the band over a line that
        // blocks the gutter (nasa-19630009859 p20).
        y0: Math.max(
          ra,
          leastOf(extent, (a) => a.y0),
        ),
        y1: Math.min(
          rb,
          mostOf(extent, (a) => a.y1),
        ),
        ruled: probe.ruled !== null,
        left: lp,
        right: rp,
        kind: { value: "table", evidence: [] },
        ...(zoneLeft || zoneRight ? { beside: true } : {}),
        ...(zoneLeft !== zoneRight ? { zoneLeft } : {}),
        ...(known ? { known: true } : {}),
      };
      const across = rules.filter(
        (r) => centreY(r) > ra && centreY(r) < rb && crosses(r, strip.x0, strip.x1),
      );
      if (across.length) {
        if (!short) queue.push(...runsBetween(across, ra, rb));
        continue;
      }
      if (!probe.ruled && !probe.zone)
        runs.push({
          ra,
          rb,
          gx0,
          gx1,
          lines,
          height: bottom - top,
          x0: Math.min(...lp.map((a) => a.x0)),
          x1: Math.max(...rp.map((a) => a.x1)),
          ...(short ? { short: strip } : {}),
        });
      if (!short) (probe.ragged === "right" ? fromEnds : found).push(strip);
    }
    if (runs.some((r) => r.short))
      found.push(...throughZones(runs, blockers, scale, wMin, through));
  }
  // A strip found from the ends of lines is a gutter the starts of lines did not show (the column
  // right of it set ragged on its left): where white found from starts overlaps it, the gutter is
  // that one, measured from the column whose starts are aligned.
  found.push(
    ...fromEnds.filter(
      (e) => !found.some((s) => s.x0 < e.x1 && e.x0 < s.x1 && s.y0 < e.y1 && e.y0 < s.y1),
    ),
  );
  const merged = mergeStrips(found, atoms, wMin, scale);
  for (const s of merged) {
    if (s.beside) {
      s.kind = {
        value: "columns",
        evidence: [{ rule: "beside a zone", value: 1, limit: 1, unit: "count", pass: true }],
      };
      continue;
    }
    const rows = rowsAtGutter(s, merged, box, scale, gutters);
    const measured = classify(s, scale);
    const kind: Decision<StripKind> =
      rows && measured.value === "columns"
        ? { value: "table", evidence: [...measured.evidence, rows] }
        : measured;
    // A gutter has a column's width of text on each side (the classifier's width tests): a strip
    // beside a column of markers, symbols or equation numbers is read across.
    const wide = kind.evidence.filter((e) => e.rule.endsWith(" width")).every((e) => e.pass);
    // A strip at the document's gutter is one of its gutters only between lines of text on both
    // sides: a column's width and its characters (not the pieces of displayed formulas that leave
    // white there on a page set in one column, arxiv-2611.21759 p7).
    const text = kind.evidence
      .filter((e) => e.rule.endsWith(" width") || e.rule.endsWith(" chars"))
      .every((e) => e.pass);
    // What the layout found of a strip of a table's: its text runs down a side (stage B).
    const given =
      kind.value === "table" && wide ? verdicts.find((v) => sameStrip(v, s)) : undefined;
    // The verdict's tests name the sides (a sidebar's role is read from them, `roleOf`); the
    // segmenter's own are kept under another name.
    const classed = kind.evidence.map((e) => ({ ...e, rule: `classed ${e.rule}` }));
    if (given) s.kind = { value: given.kind, evidence: [...given.evidence, ...classed] };
    else if (
      kind.value === "table" &&
      wide &&
      text &&
      !rows &&
      gutters.some((g) => withinGutter(g, { x0: s.x0, x1: s.x1, em: scale.em }))
    )
      // The document's gutter: the white between its columns, at one place on its pages.
      s.kind = { value: "columns", evidence: [DOCUMENT_GUTTER, ...classed] };
    else s.kind = kind;
    // A strip that stands by the document's gutter alone is not one of the gutters the document's
    // are counted from.
    if (s.known && !s.kind.evidence.includes(DOCUMENT_GUTTER))
      s.kind = { ...s.kind, evidence: [DOCUMENT_GUTTER, ...s.kind.evidence] };
  }
  // …and as the columns of a table it is no strip at all.
  const strips = merged.filter((s) => !(s.known && s.kind.value === "table"));
  besideColumns(strips, scale);
  return strips;
}

/** Where a gutter is looked for: a strip of white of the least width, or along a rule or a zone. */
interface Probe {
  x0: number;
  x1: number;
  ruled: Box | null;
  zone?: Box;
  /**
   * The side of the gutter that was not the candidate (`left` for a probe at the starts of a
   * column, `right` at its ends): its lines may reach into the probe (INTRUDE_SHARE).
   */
  ragged?: "left" | "right";
}

/**
 * The facing pieces of each side that belong to the column next to the gutter: on the right,
 * those that start before that column ends, the column being the pieces that start within
 * NEAR_COLUMN_EM of the probe (its end at the median of their ends: where gutters are barely
 * W_MIN wide, as in a scan, a piece may run on across the next gutter); on the left, mirrored.
 * A side whose near column has fewer than N_SIDE lines keeps every piece, and so does a side with
 * fewer than N_SIDE pieces past it: a few cells of a table beyond its next column are no column.
 */
function nearColumn(
  left: Piece[],
  right: Piece[],
  probe: { x0: number; x1: number },
  scale: Scale,
): { left: Piece[]; right: Piece[] } {
  const reach = NEAR_COLUMN_EM * scale.em;
  const keepRight = () => {
    const column = right.filter((p) => p.x0 >= probe.x0 && p.x0 - probe.x1 <= reach);
    if (column.length < N_SIDE) return right;
    const end = median(column.map((p) => p.x1));
    const kept = right.filter((p) => p.x0 < end);
    return right.length - kept.length < N_SIDE ? right : kept;
  };
  const keepLeft = () => {
    const column = left.filter((p) => p.x1 <= probe.x1 && probe.x0 - p.x1 <= reach);
    if (column.length < N_SIDE) return left;
    const start = median(column.map((p) => p.x0));
    const kept = left.filter((p) => p.x1 > start);
    return left.length - kept.length < N_SIDE ? left : kept;
  };
  return { left: keepLeft(), right: keepRight() };
}

/**
 * The atoms of one side of a run at the height of the facing pieces kept (`nearColumn`), and every
 * obstacle of it.
 */
function keptAtoms(side: Atom[], kept: Piece[]): Atom[] {
  return side.filter((a) => !a.word || kept.some((p) => a.y0 < p.y1 && a.y1 > p.y0));
}

// A free run of a probe with white space between lines on both sides.
interface Run {
  ra: number;
  rb: number;
  gx0: number;
  gx1: number;
  lines: [number, number];
  height: number;
  /** The strip of a run too short to stand alone, kept if the runs it continues make it tall. */
  short?: Strip;
  /** The columns next to the gutter reach from `x0` to `x1`. */
  x0: number;
  x1: number;
}

/**
 * The strips of the short runs of one probe (`runs`, top down) that the same gutter continues
 * above or below, through zones set across the columns beside it (over half of each)
 * and nothing else (`blockers` of the probe): the runs of such a chain count together for its height and lines.
 * Full-width tables set between the parts of a page in columns leave the gutter a few lines
 * between each two of them (fr-2026-23601 p5: three lines of three columns between tables). The
 * strips let through are added to `through`; a run that one of them covers is let through alone.
 */
function throughZones(
  runs: Run[],
  blockers: readonly Atom[],
  scale: Scale,
  wMin: number,
  through: Strip[],
): Strip[] {
  const tol = THROUGH_ZONE_EM * scale.em;
  const sorted = [...runs].sort((a, b) => a.ra - b.ra);
  // One gutter within the other: the edge of a column of a few lines may fall short of it.
  const same = (a: Box, b: Box) =>
    Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) >= Math.min(a.x1 - a.x0, b.x1 - b.x0) - tol;
  const gutterOf = (r: Run): Box => ({ x0: r.gx0, x1: r.gx1, y0: r.ra, y1: r.rb });
  const joined = (a: Run, b: Run) => {
    if (!same(gutterOf(a), gutterOf(b))) return false;
    const between = blockers.filter((z) => z.y1 > a.rb - tol && z.y0 < b.ra + tol);
    return (
      between.length > 0 &&
      between.every(
        (z) =>
          isZoneAtom(z) &&
          z.x0 <= (Math.max(a.x0, b.x0) + Math.min(a.gx0, b.gx0)) / 2 &&
          z.x1 >= (Math.max(a.gx1, b.gx1) + Math.min(a.x1, b.x1)) / 2,
      )
    );
  };
  // Chains of runs joined through zones.
  const chains: Run[][] = [];
  for (const r of sorted) {
    const last = chains[chains.length - 1];
    if (last && joined(last[last.length - 1], r)) last.push(r);
    else chains.push([r]);
  }
  const out: Strip[] = [];
  for (const chain of chains) {
    // A run of a gutter let through in a box this one was cut from: the runs it was joined with
    // may lie outside this box.
    if (
      chain.length === 1 &&
      chain[0].short &&
      through.some((s) => same(s, gutterOf(chain[0])) && s.y0 < chain[0].rb && s.y1 > chain[0].ra)
    ) {
      out.push(chain[0].short);
      continue;
    }
    if (chain.length < 2 || !chain.some((r) => r.short)) continue;
    const height = chain.reduce((n, r) => n + r.height, 0);
    const left = chain.reduce((n, r) => n + r.lines[0], 0);
    const right = chain.reduce((n, r) => n + r.lines[1], 0);
    const need =
      Math.min(...chain.map((r) => r.gx1 - r.gx0)) >= WIDE_STRIP * wMin ? N_SIDE_WIDE : N_SIDE;
    if (height < H_MIN_STEPS * scale.step || left < need || right < need) continue;
    for (const r of chain) if (r.short) out.push(r.short);
  }
  through.push(...out);
  return out;
}

const sharesWidth = (a: Box, b: Box) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0);

/**
 * Line `b` below line `a` goes on with its title: display type of one size (`body`, the body's
 * size), the leading of a block.
 */
const runsOn = (a: Piece, b: Piece, body: number) =>
  b.y > a.y &&
  Math.min(a.size, b.size) >= RUN_ON_TITLE * body &&
  Math.abs(a.size - b.size) <= RUN_ON_SIZE * Math.max(a.size, b.size) &&
  b.y - a.y <= RUN_ON_STEP_EM * Math.min(a.size, b.size);

/**
 * The extent of a band (`extent`) cut at a strip beside a zone (`strip`, the zone on the left of
 * its gutter when `zoneLeft`), and past its bottom or above its top the lines of the text beside
 * the zone that go on with a title of it, as long as nothing stands in the gutter or runs across it
 * there and that side is one column there (no other gutter of `others` on it). A band beside a zone
 * does not cut a title (IRS Pub. 505 p1 of the benchmark: the title beside the logo, "Tax" beside
 * it and "Withholding and Estimated Tax" under it).
 */
function runOver(
  strip: Strip,
  zoneLeft: boolean,
  pieces: readonly Piece[],
  atoms: readonly Atom[],
  scale: Scale,
  body: number,
  extent: readonly [number, number],
  others: readonly Strip[],
): [number, number] {
  // The lines next to the gutter, one per line of the column beside the zone (the gutter's edge
  // is the edge of those lines, so they are taken by the gutter's middle).
  const mid = (strip.x0 + strip.x1) / 2;
  const side = facing(
    pieces.filter((p) => (zoneLeft ? p.x0 >= mid : p.x1 <= mid)),
    zoneLeft,
  ).sort((a, b) => a.y - b.y);
  let [y0, y1] = extent;
  const inside = side.filter((p) => centreY(p) > y0 && centreY(p) < y1);
  if (inside.length === 0) return [y0, y1];
  // The gutter less the starts of the text column's lines (one candidate's spread).
  const edge = START_CLUSTER_EM * scale.em;
  const [gx0, gx1] = zoneLeft ? [strip.x0, strip.x1 - edge] : [strip.x0 + edge, strip.x1];
  // Another gutter on the text side there: the side is columns, the line one column's.
  const split = (from: number, to: number) =>
    others.some(
      (s) => s !== strip && (zoneLeft ? s.x0 >= mid : s.x1 <= mid) && s.y0 < to && s.y1 > from,
    );
  const free = (from: number, to: number) =>
    !split(from, to) &&
    !atoms.some(
      (a) =>
        crosses(a, gx0, gx1) &&
        (a.word || a.obstacle ? a.y0 < to && a.y1 > from : centreY(a) > from && centreY(a) < to),
    );
  for (let last = inside[inside.length - 1]; ; ) {
    const from = last;
    const next = side.find((p) => p.y > from.y && centreY(p) >= y1 && sharesWidth(p, from));
    if (!next || !runsOn(from, next, body) || !free(y1, next.y1)) break;
    y1 = Math.max(y1, next.y1);
    last = next;
  }
  for (let first = inside[0]; ; ) {
    const from = first;
    const prev = [...side]
      .reverse()
      .find((p) => p.y < from.y && centreY(p) <= y0 && sharesWidth(p, from));
    if (!prev || !runsOn(prev, from, body) || !free(prev.y0, y0)) break;
    y0 = Math.min(y0, prev.y0);
    first = prev;
  }
  return [y0, y1];
}

/**
 * A strip classed as a table's that the layout read again (_pdf-blocks.ts `preparePage`): the
 * table finder found no table between its sides and the text of one side or both runs as text, so
 * the strip is a gutter after all.
 */
export interface StripVerdict {
  /** The gutter and the extent of its sides, as the strip had them. */
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly kind: "columns" | "sidebar";
  /** `left …` and `right …` tests: a sidebar's prose side is the one whose tests pass. */
  readonly evidence: readonly Evidence[];
}

/** The evidence of a strip classed `columns` because the document's gutter runs there. */
const DOCUMENT_GUTTER: Evidence = {
  rule: "document gutter",
  value: 1,
  limit: 1,
  unit: "count",
  pass: true,
};

/** Two gutters at one place: each side within COLUMN_MATCH_EM (of the smaller em) of the other's. */
export function sameGutter(a: Gutter, b: Gutter): boolean {
  const tol = COLUMN_MATCH_EM * Math.min(a.em, b.em);
  return Math.abs(a.x0 - b.x0) <= tol && Math.abs(a.x1 - b.x1) <= tol;
}

/**
 * A strip at a document gutter `g`: within it, give or take COLUMN_MATCH_EM, with one side at the
 * gutter's. A line of one column that runs long (an overfull line, arxiv-2611.21227 p4) narrows
 * the white space from its side; the other column's edge stays where it is.
 */
export function withinGutter(g: Gutter, s: Gutter): boolean {
  const tol = COLUMN_MATCH_EM * Math.min(g.em, s.em);
  if (s.x0 < g.x0 - tol || s.x1 > g.x1 + tol) return false;
  return Math.abs(s.x0 - g.x0) <= tol || Math.abs(s.x1 - g.x1) <= tol;
}

/** A strip found again in a cut of the page: its gutter and its extent meet the verdict's. */
const sameStrip = (v: StripVerdict, s: Box) =>
  s.x0 < v.x1 && v.x0 < s.x1 && s.y0 < v.y1 && v.y0 < s.y1;

/**
 * Gutters of one band are classed together. A strip taken for a table's that is a near thing,
 * text on both sides (both pass the width test and one the characters test, but not both) whose
 * lines keep their own baselines (`paired` passes), and that stands beside a columns strip, or
 * another such strip, over most of its height (BAND_COVER), with columns of one width
 * (COLUMN_MATCH_EM) across both, is a columns strip. Whether short lines are a table's cells or a
 * column's ragged text is a near thing for one strip alone (an index of 15-17 characters a line
 * against CHARS_MIN 16, irs-p596 p41); three equal columns whose rows do not line up settle it.
 * The labels of a plot's axes (3 characters a line) are no near thing (arxiv-2611.21227 p3).
 */
function besideColumns(strips: Strip[], scale: Scale): void {
  const near = (a: number, b: number) => Math.abs(a - b) <= COLUMN_MATCH_EM * scale.em;
  const passes = (s: Strip, rule: string) =>
    s.kind.evidence.filter((e) => e.rule.endsWith(rule)).map((e) => e.pass);
  const unpaired = (s: Strip) =>
    s.kind.value === "columns" ||
    (s.kind.value === "table" &&
      passes(s, "paired").includes(true) &&
      !passes(s, " width").includes(false) &&
      passes(s, " chars").includes(true));
  for (let changed = true; changed; ) {
    changed = false;
    for (const t of strips) {
      if (t.kind.value !== "table" || !unpaired(t)) continue;
      const c = strips.find((s) => {
        if (s === t || !unpaired(s)) return false;
        const cover = Math.min(s.y1, t.y1) - Math.max(s.y0, t.y0);
        if (cover < BAND_COVER * Math.min(s.y1 - s.y0, t.y1 - t.y0)) return false;
        const [l, r] = s.x0 >= t.x1 ? [t, s] : t.x0 >= s.x1 ? [s, t] : [null, null];
        if (!l || !r) return false;
        // Columns start at one pitch (ragged ends, as in an index, make widths unequal), and the
        // last column fills no more than a pitch and at least LAST_COLUMN_SHARE of one.
        const pitch = r.x1 - l.x1;
        const last = sideExtent(r.right)[1] - r.x1;
        return (
          near(l.x1 - sideExtent(l.left)[0], pitch) &&
          last <= pitch + COLUMN_MATCH_EM * scale.em &&
          last >= LAST_COLUMN_SHARE * pitch
        );
      });
      if (!c) continue;
      t.kind = {
        value: "columns",
        evidence: [
          ...t.kind.evidence,
          { rule: "beside columns", value: c.x0, limit: COLUMN_MATCH_EM, unit: "em", pass: true },
        ],
      };
      changed = true;
    }
  }
}

const loneMarker = (p: Piece): boolean => {
  let lone = lonePieces.get(p);
  if (lone === undefined) {
    lone = p.words.length === 1 && isMarker(p.words[0].text);
    lonePieces.set(p, lone);
  }
  return lone;
};
/** `loneMarker` of each piece read: a piece's words do not change. */
const lonePieces = new WeakMap<Piece, boolean>();

/**
 * Pieces right of a strip, with each lone list marker joined to the item it opens (the next piece
 * of its line, at most MARKER_GAP_EM away): the line beside the gutter is the item, a bullet and
 * its text, not a bullet alone (irs-p505 p13). Only the side right of the strip: a marker ending
 * a line left of it (an equation number) is never joined across the strip.
 */
function withItems(pieces: Piece[]): Piece[] {
  const used = new Set<Piece>();
  const out: Piece[] = [];
  const sorted = [...pieces].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  for (const p of sorted) {
    if (used.has(p)) continue;
    const next = loneMarker(p)
      ? sorted.find(
          (q) =>
            !used.has(q) &&
            q !== p &&
            Math.abs(q.y - p.y) <= BASELINE_TOLERANCE_EM * Math.min(p.size, q.size) &&
            q.x0 >= p.x1 &&
            q.x0 - p.x1 <= MARKER_GAP_EM * p.size,
        )
      : undefined;
    if (!next) {
      out.push(p);
      continue;
    }
    used.add(next);
    out.push({
      ...next,
      words: [...p.words, ...next.words],
      x0: p.x0,
      chars: p.chars + next.chars,
    });
  }
  return out;
}

/**
 * Lone list markers among the pieces facing a probe on its left that stand out in the white space,
 * a gutter's width or more past where the other facing lines end (their extent, SIDE_EXTENT_Q):
 * bullets hung left of the items of the next column, which belong to that column. Equation numbers
 * set flush with the column's edge stand within it and stay (arxiv-2611.21759 p4).
 */
function hangingMarkers(left: Piece[], wMin: number): Set<Word> {
  const text = left.filter((p) => !loneMarker(p));
  if (text.length === 0) return new Set();
  const edge = sideExtent(text)[1];
  return new Set(left.filter((p) => loneMarker(p) && p.x0 >= edge + wMin).map((p) => p.words[0]));
}

/**
 * The gutter [x0, x1] left free by `inside`, the atoms standing in it between two strips: all of
 * it when there are none; when they are words of one line that reach in from one side (a word
 * overhanging its column, arxiv-2611.21227 p4: "(2013)." 14 pt into a 18 pt gutter), the part
 * past them, if a word gap of it is left; else null.
 */
function narrowed(inside: Atom[], x0: number, x1: number, s: Scale): [number, number] | null {
  if (inside.length === 0) return [x0, x1];
  if (!inside.every((t) => t.word)) return null;
  const ys = inside.map((t) => (t.word as Word).y);
  const size = Math.min(...inside.map((t) => (t.word as Word).size));
  if (Math.max(...ys) - Math.min(...ys) > BASELINE_TOLERANCE_EM * size) return null;
  const mid = (x0 + x1) / 2;
  const fromLeft = inside.every((t) => (t.x0 + t.x1) / 2 < mid);
  const fromRight = inside.every((t) => (t.x0 + t.x1) / 2 > mid);
  const a = fromLeft ? Math.max(x0, ...inside.map((t) => t.x1)) : x0;
  const b = fromRight ? Math.min(x1, ...inside.map((t) => t.x0)) : x1;
  return (fromLeft || fromRight) && b - a >= s.gap ? [a, b] : null;
}

/**
 * Strips of one gutter found from several candidates (indents, list markers) become one, and so do
 * strips of one gutter above and below a line that interrupts them (see `narrowed`).
 */
function mergeStrips(strips: Strip[], atoms: readonly Atom[], wMin: number, scale: Scale): Strip[] {
  const list = [...strips].sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0);
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const x0 = Math.max(a.x0, b.x0);
        const x1 = Math.min(a.x1, b.x1);
        const shared = x1 - x0;
        if (shared < Math.min(wMin, a.x1 - a.x0, b.x1 - b.x0) || shared <= 0) continue;
        const apart = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
        if (apart > MERGE_STEPS * scale.step) continue;
        // A zone's side and a gutter in text are evidence of two kinds: kept apart.
        if (Boolean(a.beside) !== Boolean(b.beside)) continue;
        const y0 = Math.min(a.y0, b.y0);
        const y1 = Math.max(a.y1, b.y1);
        const gutter = narrowed(
          atoms.filter((t) => crosses(t, x0, x1) && t.y0 < y1 && t.y1 > y0),
          x0,
          x1,
          scale,
        );
        if (!gutter) continue;
        list[i] = {
          x0: gutter[0],
          x1: gutter[1],
          y0,
          y1,
          ruled: a.ruled || b.ruled,
          left: [...new Set([...a.left, ...b.left])],
          right: [...new Set([...a.right, ...b.right])],
          kind: a.kind,
          ...(a.beside || b.beside ? { beside: true } : {}),
          ...(a.zoneLeft !== undefined && a.zoneLeft === b.zoneLeft
            ? { zoneLeft: a.zoneLeft }
            : {}),
          ...(a.known && b.known ? { known: true } : {}),
        };
        list.splice(j, 1);
        changed = true;
        break outer;
      }
  }
  return list;
}

/* ------------------------------------------------------------------ *
 * What stands beside a strip
 * ------------------------------------------------------------------ */

/**
 * The extent of a side: from the SIDE_EXTENT_Q quantile of its starts to the opposite quantile of
 * its ends, so that a line of the next column facing the strip where the near column has a gap
 * (between body and notes, say) does not widen it. A side of fewer than N_SIDE lines has no such
 * line to leave out: its extent is that of all its lines (the quantile of the ends, rounded down,
 * was the shorter line of a side of two, the last line of a paragraph: fr-2026-23601 p5, a column
 * of two lines measured 3.7 em wide).
 */
function sideExtent(pieces: Piece[]): [number, number] {
  if (pieces.length < N_SIDE)
    return [Math.min(...pieces.map((p) => p.x0)), Math.max(...pieces.map((p) => p.x1))];
  return [
    quantile(
      pieces.map((p) => p.x0),
      SIDE_EXTENT_Q,
    ),
    quantile(
      pieces.map((p) => p.x1),
      1 - SIDE_EXTENT_Q,
    ),
  ];
}

function sideWidth(pieces: Piece[]): number {
  const [x0, x1] = sideExtent(pieces);
  return x1 - x0;
}

/** Flowing text fills its column; table cells and labels do not. */
function proseEvidence(pieces: Piece[], side: string, scale: Scale): Evidence[] {
  const [x0, x1] = sideExtent(pieces);
  const width = x1 - x0;
  const covered = (p: Piece) => Math.max(0, Math.min(p.x1, x1) - Math.max(p.x0, x0));
  const fill = pieces.reduce((n, p) => n + covered(p), 0) / (pieces.length * width || 1);
  const chars = median(pieces.map((p) => p.chars));
  return [
    {
      rule: `${side} width`,
      value: width / scale.em,
      limit: PROSE_WIDTH_EM,
      unit: "em",
      pass: width >= PROSE_WIDTH_EM * scale.em,
    },
    {
      rule: `${side} fill`,
      value: fill,
      limit: PROSE_FILL,
      unit: "ratio",
      pass: fill >= PROSE_FILL,
    },
    {
      rule: `${side} chars`,
      value: chars,
      limit: PROSE_CHARS,
      unit: "count",
      pass: chars >= PROSE_CHARS,
    },
  ];
}

const allPass = (list: Evidence[]) => list.every((e) => e.pass);

/** Share of `of` with a baseline of `to` within PAIR_EM of the smaller size of the two. */
function pairedShare(of: Piece[], to: Piece[]): number {
  if (of.length === 0) return 0;
  const sorted = [...to].sort((a, b) => a.y - b.y);
  let n = 0;
  for (const p of of) {
    const reach = PAIR_EM * p.size;
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid].y < p.y - reach) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < sorted.length && sorted[k].y <= p.y + reach; k++)
      if (Math.abs(sorted[k].y - p.y) <= PAIR_EM * Math.min(p.size, sorted[k].size)) {
        n++;
        break;
      }
  }
  return n / of.length;
}

/**
 * Whether the lines of a side run on as text to the column's edge `edge`: at least half of them,
 * the last aside, leave less room before the edge than the first word of the line below and a word
 * space (`gap`) would take there (the paragraph rule). Cells of a table end where their phrase ends.
 */
function wrapsTo(pieces: readonly Piece[], edge: number, gap: number): boolean {
  const sorted = [...pieces].sort((a, b) => a.y - b.y);
  let wraps = 0;
  for (let i = 1; i < sorted.length; i++) {
    const first = leastOf(sorted[i].words, (w) => w.x0);
    const word = sorted[i].words.find((w) => w.x0 === first) as Word;
    if (edge - sorted[i - 1].x1 < gap + (word.x1 - word.x0)) wraps++;
  }
  return sorted.length > 1 && 2 * wraps >= sorted.length - 1;
}

/**
 * At a gutter of the document (`gutters`), white with fewer than N_SIDE lines on a side is the
 * space between the columns of a table, not between two columns of the page, when the lines of
 * each side pair with those of the other (more than UNPAIRED_MAX of each: rows) and the lines of a
 * side do not run on as text to its column's edge (`wrapsTo`; the right column ends at the next
 * strip of `strips` beside it, else at the box's edge): a table of two rows of phrases without
 * rules set where the gutter runs. Columns of a few full lines (fr-2026-23601 p8, three lines of
 * three columns between two tables) and a side head beside the text it heads, whose lines the
 * text's do not pair with, are columns. Returns the evidence, or null.
 */
function rowsAtGutter(
  s: Strip,
  strips: readonly Strip[],
  box: Box,
  scale: Scale,
  gutters: readonly Gutter[],
): Evidence | null {
  if (s.ruled || s.beside || Math.min(s.left.length, s.right.length) >= N_SIDE) return null;
  if (!gutters.some((g) => withinGutter(g, { x0: s.x0, x1: s.x1, em: scale.em }))) return null;
  const paired = Math.min(pairedShare(s.left, s.right), pairedShare(s.right, s.left));
  if (paired <= UNPAIRED_MAX) return null;
  const next = strips.filter((t) => t !== s && t.x0 >= s.x1 && t.y0 < s.y1 && s.y0 < t.y1);
  const edge = next.length ? leastOf(next, (t) => t.x0) : box.x1;
  if (wrapsTo(s.left, s.x0, scale.gap) && wrapsTo(s.right, edge, scale.gap)) return null;
  return { rule: "rows at gutter", value: paired, limit: UNPAIRED_MAX, unit: "ratio", pass: true };
}

/**
 * The pieces of a side that measure how its text fills the side: its lines of prose, without the
 * displayed formulas and the numbers beside them (`lineMath`), which fill no column's width
 * (arxiv-2611.24756 p6-p7: two columns whose pieces beside the gutter are mostly displays). A side
 * with fewer than N_SIDE such lines is measured whole: a column of a table's figures stays one.
 */
function textOf(pieces: Piece[]): Piece[] {
  const prose = pieces.filter((p) => {
    const m = lineMath(p.words);
    return !m.formula && !m.satellite;
  });
  return prose.length >= N_SIDE ? prose : pieces;
}

/** Columns, a sidebar, or the columns of a table. */
function classify(s: Strip, scale: Scale): Decision<StripKind> {
  // A strip merged from runs of one gutter may face one column over part of its height and a
  // column beyond white over the rest (crs-ip371s p3: the first column of a scan beside the
  // second, then beside the fifth across a photograph): a side is measured on the column next to
  // the gutter.
  const near = nearColumn(s.left, s.right, s, scale);
  const lp = proseEvidence(textOf(near.left), "left", scale);
  const rp = proseEvidence(textOf(near.right), "right", scale);
  const leftProse = allPass(lp);
  const rightProse = allPass(rp);
  const evidence = [...lp, ...rp];
  if (leftProse && rightProse) return { value: "columns", evidence };
  const shorter = s.left.length <= s.right.length ? s.left : s.right;
  const paired = pairedShare(shorter, shorter === s.left ? s.right : s.left);
  const pairing: Evidence = {
    rule: "paired",
    value: paired,
    limit: UNPAIRED_MAX,
    unit: "ratio",
    pass: paired <= UNPAIRED_MAX,
  };
  if (pairing.pass) {
    // Long lines on both sides that keep their own baselines: two flows of text whose lines do
    // not fill (display formulas, an index), not the rows of a table.
    const text = (side: string) =>
      evidence.filter((e) => e.rule === `${side} width` || e.rule === `${side} chars`);
    if (allPass(text("left")) && allPass(text("right")))
      return { value: "columns", evidence: [...evidence, pairing] };
    if (leftProse || rightProse) return { value: "sidebar", evidence: [...evidence, pairing] };
  }
  return { value: "table", evidence: [...evidence, pairing] };
}

/* ------------------------------------------------------------------ *
 * Cutting
 * ------------------------------------------------------------------ */

interface Leaf {
  box: Box;
  frame: Span;
  atoms: Atom[];
  band: number;
  col: number;
  role: Decision<RegionRole>;
  strips: Strip[];
}

const BODY: Decision<RegionRole> = { value: "body", evidence: [] };

/** The scale of a set of atoms: the median size of its words. */
function scaleOfAtoms(atoms: readonly Atom[], doc: PageModel["doc"], fallback: Scale): Scale {
  const sizes = atoms.flatMap((a) => (a.word ? [a.word.size] : []));
  return sizes.length ? scaleOf(median(sizes), doc) : fallback;
}

function boundsOf(atoms: readonly Atom[]): Box {
  return {
    x0: Math.min(...atoms.map((a) => a.x0)),
    y0: Math.min(...atoms.map((a) => a.y0)),
    x1: Math.max(...atoms.map((a) => a.x1)),
    y1: Math.max(...atoms.map((a) => a.y1)),
  };
}

export interface SegmentOptions {
  /** The text area of the page: what a region that is no column is measured against. */
  frame: Span;
  /** Strips of a table's that the layout found to be gutters (`StripVerdict`). */
  verdicts?: readonly StripVerdict[];
  /**
   * The document's gutters: those seen between columns on RUNNING_RULE_MIN pages or more (the
   * layout counts them). A strip of a table's at one of them is a gutter; a table drawn or tagged
   * there is found before segmentation all the same.
   */
  gutters?: readonly Gutter[];
}

/** Cuts the free text of a page into regions. */
export function segmentPage(model: PageModel, options: SegmentOptions): Segmentation {
  const atoms: Atom[] = [
    ...model.words.map(wordAtom),
    ...model.obstacles.map((o): Atom => ({ x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1, obstacle: o })),
    ...model.rulings
      .filter((r) => r.dir === "h")
      .map((r): Atom => ({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 })),
  ];
  const vrules = model.rulings.filter((r) => r.dir === "v");
  const content = atoms.filter((a) => a.word || a.obstacle);
  if (content.length === 0) return { regions: [], bands: [], gutters: [] };
  const page = scaleOfAtoms(
    content,
    model.doc,
    scaleOf(model.doc.bodySize || DEFAULT_EM, model.doc),
  );
  const leaves: Leaf[] = [];
  const bands: Band[] = [];
  const gutters: Gutter[] = [];
  // The short runs of gutters let through zones (`throughZones`), for the boxes cut from theirs.
  const through: Strip[] = [];

  const cut = (
    box: Box,
    frame: Span,
    inside: Atom[],
    band: number,
    col: number,
    role: Decision<RegionRole>,
  ) => {
    if (!inside.some((a) => a.word || a.obstacle)) return;
    const scale = scaleOfAtoms(inside, model.doc, page);
    const rules = vrules.filter((r) => r.y1 > box.y0 && r.y0 < box.y1);
    const strips = findStrips(
      box,
      inside,
      rules,
      scale,
      options.verdicts,
      options.gutters,
      through,
    );
    for (const s of strips)
      if (
        s.kind.value === "columns" &&
        !s.beside &&
        !s.kind.evidence.some((e) => e === DOCUMENT_GUTTER)
      )
        gutters.push({ x0: s.x0, x1: s.x1, em: scale.em });
    const tables = strips.filter((s) => s.kind.value === "table");
    const split = bandOf(strips, inside);
    if (!split) {
      leaves.push({ box, frame, atoms: inside, band, col, role, strips: tables });
      return;
    }
    const { seps, tallest } = split;
    const [y0, y1] =
      tallest.zoneLeft === undefined
        ? [split.y0, split.y1]
        : runOver(
            tallest,
            tallest.zoneLeft,
            piecesOf(inside, minGutter(scale)),
            inside,
            scale,
            model.doc.bodySize || DEFAULT_EM,
            [split.y0, split.y1],
            strips,
          );
    const above = inside.filter((a) => centreY(a) < y0);
    const below = inside.filter((a) => centreY(a) > y1);
    if (above.length) cut({ ...box, y1: y0 }, frame, above, band, col, role);
    // A tall valley across the band stacks it into bands of the same gutters, one per zone; so
    // does the top of a side head beside a column of text.
    const tops = [
      ...new Set([
        ...valleyTops(inside, y0, y1, scale),
        ...headTops(inside, y0, y1, seps, frame, scale),
      ]),
    ].sort((a, b) => a - b);
    const edges = [y0, ...tops, y1];
    for (let z = 0; z + 1 < edges.length; z++)
      cutBand(box, frame, inside, band, col, role, seps, edges[z], edges[z + 1], z === 0);
    if (below.length) cut({ ...box, y0: y1 }, frame, below, band, col, role);
  };

  /** The zone [y0, y1] of a band cut into its columns at the gutters `seps`. */
  const cutBand = (
    box: Box,
    frame: Span,
    inside: Atom[],
    band: number,
    col: number,
    role: Decision<RegionRole>,
    seps: Strip[],
    y0: number,
    y1: number,
    first: boolean,
  ) => {
    const inBand = (a: Atom) => {
      const c = centreY(a);
      return (first ? c >= y0 : c > y0) && c <= y1;
    };
    // Columns left to right; read from the right when most of the band's words are RTL.
    const mids = seps.map((s) => (s.x0 + s.x1) / 2);
    const columns: Atom[][] = seps.map(() => []);
    columns.push([]);
    for (const a of inside.filter(inBand)) {
      const c = (a.x0 + a.x1) / 2;
      let k = 0;
      while (k < mids.length && c > mids[k]) k++;
      columns[k].push(a);
    }
    const spans: Span[] = columns.map((_, k) => ({
      x0: k === 0 ? frame.x0 : seps[k - 1].x1,
      x1: k === seps.length ? frame.x1 : seps[k].x0,
    }));
    const boxes: Box[] = columns.map((_, k) => ({
      x0: k === 0 ? box.x0 : seps[k - 1].x1,
      x1: k === seps.length ? box.x1 : seps[k].x0,
      y0,
      y1,
    }));
    const bandWords = columns.flat().filter((a) => a.word);
    const rtl =
      bandWords.filter((a) => a.word && hasRtl(a.word.text)).length * 2 >= bandWords.length;
    const order = columns.map((_, k) => (rtl ? columns.length - 1 - k : k));
    const id = bands.length;
    bands.push({
      id,
      parent: band,
      parentCol: col,
      spans: order.map((k) => spans[k]),
      gutters: seps.map((s) => ({ x0: s.x0, x1: s.x1, y0, y1 })),
      evidence: seps.flatMap((s) => s.kind.evidence),
    });
    for (const [readAt, k] of order.entries()) {
      // The side of a sidebar strip that is no prose is the sidebar.
      const sideRole = roleOf(seps, k) ?? role;
      cut(boxes[k], spans[k], columns[k], id, readAt, sideRole);
    }
  };

  const box = boundsOf(content);
  cut(
    {
      x0: Math.min(box.x0, options.frame.x0),
      x1: Math.max(box.x1, options.frame.x1),
      y0: box.y0,
      y1: box.y1,
    },
    options.frame,
    atoms,
    -1,
    -1,
    BODY,
  );

  const words = leaves.map((l) => l.atoms.flatMap((a) => (a.word ? [a.word] : [])));
  const obstacles = leaves.map((l) => l.atoms.flatMap((a) => (a.obstacle ? [a.obstacle] : [])));
  const boxes = leaves.map((l) => boundsOf(l.atoms.filter((a) => a.word || a.obstacle)));
  const ids = regionIds(leaves.map((_, i) => ({ words: words[i], box: boxes[i] })));
  const regions: Region[] = [];
  for (const [i, leaf] of leaves.entries()) {
    if (words[i].length === 0 && obstacles[i].length === 0) continue;
    regions.push({
      id: ids[i],
      box: boxes[i],
      cut: leaf.box,
      frame: leaf.frame,
      role: leaf.role,
      band: leaf.band,
      col: leaf.col,
      words: words[i],
      obstacles: obstacles[i],
      strips: leaf.strips,
      scale: scaleOfAtoms(leaf.atoms, model.doc, page),
    });
  }
  return { regions, bands, gutters };
}

/**
 * The tops of the white spaces across the whole box in the band [y0, y1], between the atoms
 * centred in it, that are VALLEY_STEPS tall, top down.
 */
function valleyTops(atoms: readonly Atom[], y0: number, y1: number, s: Scale): number[] {
  const band = atoms
    .filter((a) => {
      const c = centreY(a);
      return c >= y0 && c <= y1;
    })
    .sort((a, b) => a.y0 - b.y0);
  const tops: number[] = [];
  let bottom = Number.NEGATIVE_INFINITY;
  for (const a of band) {
    if (bottom > Number.NEGATIVE_INFINITY && a.y0 - bottom >= VALLEY_STEPS * s.step)
      tops.push(bottom);
    bottom = Math.max(bottom, a.y1);
  }
  return tops;
}

/**
 * The heights at which a band of two columns (`seps`, one gutter, in `frame`) between y0 and y1 is
 * stacked so that each side head of its left column starts a band with the text beside it, top
 * down (HEAD_SIZE_RATIO).
 */
function headTops(
  atoms: readonly Atom[],
  y0: number,
  y1: number,
  seps: readonly Strip[],
  frame: Span,
  s: Scale,
): number[] {
  if (seps.length !== 1) return [];
  const [gutter] = seps;
  if (gutter.x0 - frame.x0 > HEAD_COLUMN_RATIO * (frame.x1 - gutter.x1)) return [];
  const mid = (gutter.x0 + gutter.x1) / 2;
  const inBand = atoms
    .filter((a) => {
      const c = centreY(a);
      return (a.word || a.obstacle) && c >= y0 && c <= y1;
    })
    .sort((a, b) => a.y0 - b.y0);
  const left = inBand.filter((a) => (a.x0 + a.x1) / 2 < mid);
  const right = inBand.filter((a) => (a.x0 + a.x1) / 2 >= mid);
  const heads = left.flatMap((a) => (a.word ? [a.word] : []));
  const text = right.flatMap((a) => (a.word ? [a.word] : []));
  if (heads.length === 0 || heads.length < left.length || text.length === 0) return [];
  const body = median(text.map((w) => w.size));
  if (heads.some((w) => w.size < HEAD_SIZE_RATIO * body)) return [];
  // The blocks of the left column: a block starts HEAD_WHITE_STEPS below the one before.
  const blocks: Atom[][] = [];
  let bottom = Number.NEGATIVE_INFINITY;
  for (const a of left) {
    if (a.y0 - bottom >= HEAD_WHITE_STEPS * s.step) blocks.push([]);
    blocks[blocks.length - 1].push(a);
    bottom = Math.max(bottom, a.y1);
  }
  const align = HEAD_ALIGN_EM * s.em;
  const tops: number[] = [];
  // The bottom of the blocks above.
  let above = Number.NEGATIVE_INFINITY;
  for (const block of blocks) {
    const top = block[0].y0;
    const head = isHead(block.map((a) => a.word as Word));
    const over = above;
    above = Math.max(
      above,
      mostOf(block, (a) => a.y1),
    );
    if (!head) continue;
    // The right column: where what stands above the head ends, and the first line from its top on.
    let before = Number.NEGATIVE_INFINITY;
    let next = Number.POSITIVE_INFINITY;
    for (const r of right)
      if (r.y0 < top - align) before = Math.max(before, r.y1);
      else next = Math.min(next, r.y0);
    if (before === Number.NEGATIVE_INFINITY || Math.abs(next - top) > align) continue;
    // …which opens a paragraph: a line in the middle of one is no line a head stands beside.
    if (next - before < PARAGRAPH_WHITE_STEPS * s.step) continue;
    const from = Math.max(before, over);
    const to = Math.min(next, top);
    if (from < to) tops.push((from + to) / 2);
  }
  return tops;
}

/** The end of a sentence or of a clause: what a head does not end in. */
const PROSE_END = /[.!;,:…]["'”’)\]]*$/u;

/** Whether the words of a block of the margin column are a head: its last word ends no sentence. */
function isHead(words: readonly Word[]): boolean {
  const last = words.reduce((a, b) =>
    b.y - a.y > BASELINE_TOLERANCE_EM * Math.min(a.size, b.size) ||
    (Math.abs(b.y - a.y) <= BASELINE_TOLERANCE_EM * Math.min(a.size, b.size) && b.x1 > a.x1)
      ? b
      : a,
  );
  return !PROSE_END.test(last.text);
}

/** The role the side `k` of a band (0 = left of the first gutter) gets from its gutters. */
function roleOf(seps: Strip[], k: number): Decision<RegionRole> | null {
  for (const [i, s] of seps.entries()) {
    if (i !== k && i !== k - 1) continue;
    const isLeft = i === k;
    const kind = s.kind.value;
    if (kind !== "sidebar") continue;
    // The prose side keeps its role.
    const leftProse = s.kind.evidence
      .filter((e) => e.rule.startsWith("left "))
      .every((e) => e.pass);
    const sideIsProse = isLeft ? leftProse : !leftProse;
    if (!sideIsProse) return { value: "sidebar", evidence: s.kind.evidence };
  }
  return null;
}

/**
 * The band of columns to cut a box by: the tallest strip that is no table, with every other such
 * strip that covers BAND_COVER of its height and that nothing in the band crosses; null when the
 * box has no strip to cut by.
 */
function bandOf(
  strips: Strip[],
  atoms: Atom[],
): { y0: number; y1: number; seps: Strip[]; tallest: Strip } | null {
  const usable = strips.filter((s) => s.kind.value !== "table");
  if (usable.length === 0) return null;
  const tallest = usable.reduce((a, b) =>
    b.y1 - b.y0 > a.y1 - a.y0 || (b.y1 - b.y0 === a.y1 - a.y0 && b.x0 < a.x0) ? b : a,
  );
  const { y0, y1 } = tallest;
  const inBand = atoms.filter((a) => {
    const c = centreY(a);
    return c >= y0 && c <= y1;
  });
  const seps: Strip[] = [];
  for (const s of [...usable].sort((a, b) => a.x0 - b.x0)) {
    const cover = Math.min(s.y1, y1) - Math.max(s.y0, y0);
    if (s !== tallest && cover < BAND_COVER * (y1 - y0)) continue;
    const mid = (s.x0 + s.x1) / 2;
    if (s !== tallest && inBand.some((a) => a.x0 < mid && a.x1 > mid)) continue;
    const last = seps[seps.length - 1];
    if (last && s.x0 < last.x1) {
      // Two strips of one gutter: keep the one the band is cut by.
      if (s === tallest) seps[seps.length - 1] = s;
      continue;
    }
    // A column of nothing but list markers is the bullets of the text right of it, not a column:
    // the white space between a bullet and its item is no gutter (crs-if13363 p1-p2).
    const from = last ? last.x1 : Number.NEGATIVE_INFINITY;
    const column = inBand.filter((a) => {
      const c = (a.x0 + a.x1) / 2;
      return (a.word || a.obstacle) && c > from && c < s.x0;
    });
    if (column.length && column.every((a) => a.word && isMarker(a.word.text))) continue;
    seps.push(s);
  }
  return seps.length ? { y0, y1, seps, tallest } : null;
}
