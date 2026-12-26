/**
 * Lines of the regions of a page.
 *
 * The page's rows (_pdf-page.ts `baselines`) group glyphs page-wide, first fit from the top, so
 * a row can hold words of two columns whose baselines happen to lie close, and a line of one
 * column can be split in two where a line of another column started the group (fr-2026-20435
 * p2: the 6 pt indices of "F40%SPR … FMSY" 1 pt below their line, cut off by a column-2 line
 * 0.4 pt above it). So the line is a fact of the region: each row is cut at the borders of the
 * regions, and the parts in one region are joined again where they are one line (_pdf-geom.ts
 * `oneLine`: close baselines, no word over another). A line made of parts gets a row of its own
 * whose baseline and size are its words' (a gap of 1.35 em of that size still splits it,
 * _pdf-blocks.ts `segments`); a row that lies in one region and joins no other stays exactly as
 * it was. Words carry their line's baseline (`Glyph.hostY`, _pdf-scripts.ts), so scripts need
 * no regrouping by glyph.
 *
 * `measureRegion` gives the measures a region's lines are split into paragraphs by:
 * the usual step and the step between paragraphs, where lines start and where full lines end,
 * all from the region's own lines and in units of its own size.
 */

import { inReadingOrder } from "./_pdf-bidi.js";
import { type Box, SEG_DESCENT_EM, TOL_X_EM, oneLine, textBottom, textTop } from "./_pdf-geom.js";
import { median, quantile } from "./_pdf-metrics.js";
import { DEFAULT_STEP_EM, type Region, type Segmentation } from "./_pdf-model.js";
import { type PageContent, type Row, type Word, hasRtl } from "./_pdf-page.js";

/** A stretch of words on one baseline with no wide gap inside. */
export interface Seg extends Box {
  kind: "seg";
  words: Word[];
  y: number;
  size: number;
}

function makeSeg(words: Word[], row: Row): Seg {
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  for (const w of words) {
    x0 = Math.min(x0, w.x0);
    x1 = Math.max(x1, w.x1);
  }
  const y = median(words.map((w) => w.y));
  // The row may hold a heading of the next column: the piece is measured by itself.
  const size = words.length === row.words.length ? row.size : median(words.map((w) => w.size));
  return {
    kind: "seg",
    words,
    x0,
    x1,
    y,
    y0: textTop(y, size),
    y1: textBottom(y, size, SEG_DESCENT_EM),
    size,
  };
}

/** A gap of this many em (of the row's size) cuts a row into pieces (`segments`). */
export const SEGMENT_GAP_EM = 1.35;

/**
 * The pieces of a line, its words given in reading order (`segmentWords`), each measured.
 */
export function segments(row: Row, words: Word[]): Seg[] {
  return segmentWords(row, words).map((g) => makeSeg(g, row));
}

/**
 * The words of the pieces of a line, its words given in reading order: runs of words with no wide
 * gap between neighbours on the page. A line holding right-to-left text is cut where it is drawn, walked from
 * the end it starts at: read, a number or a Latin name inside it runs the other way, so words
 * next in the reading may stand apart on the page ("الضرائب: 1-800-829-1040 (1-800-829-4059"
 * reads from the right edge of the first number to the left edge of the second). Each piece keeps
 * its words in reading order, and the pieces go in the order of their first words.
 */
export function segmentWords(row: Row, words: Word[]): Word[][] {
  const rtl = words.some((w) => hasRtl(w.text));
  const fromRight = rtl && words.length > 1 && words[0].x0 > words[words.length - 1].x0;
  // Places along the way the line is walked: mirrored on a line read from the right.
  const start = (w: Word) => (fromRight ? -w.x1 : w.x0);
  const end = (w: Word) => (fromRight ? -w.x0 : w.x1);
  const drawn = rtl ? [...words].sort((a, b) => start(a) - start(b)) : words;
  const size = Math.max(6, row.size);
  const groups: Word[][] = [];
  let cur: Word[] = [];
  // How far the piece reaches: a word whose bracket is drawn at the far end of its run (a Latin
  // title in Arabic text, "(Office" with the "(" right of "Appeals)") spans the words between.
  let reach = 0;
  for (const w of drawn) {
    const prev = cur[cur.length - 1];
    if (prev) {
      const gap = start(w) - (rtl ? reach : end(prev));
      const first = cur.length === 1 && isMarker(prev.text);
      if (gap > (first ? MARKER_GAP_EM : SEGMENT_GAP_EM) * size) {
        groups.push(cur);
        cur = [];
      }
    }
    reach = cur.length ? Math.max(reach, end(w)) : end(w);
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  if (!rtl) return groups;
  const rank = new Map(words.map((w, k) => [w, k]));
  const at = (w: Word) => rank.get(w) ?? 0;
  return groups.map((g) => g.sort((a, b) => at(a) - at(b))).sort((a, b) => at(a[0]) - at(b[0]));
}

/**
 * The part of a row of the page that lies in one region, or a line of a region's flow; its box
 * is the bounds of its pieces' text.
 */
export interface RegionLine extends Box {
  /** The row of the page the line is part of (the first, for a line joined from several). */
  source: Row;
  /**
   * The line as a row: `source` itself, or a row of its own when `source` spans regions or the
   * line is joined from parts of several rows.
   */
  row: Row;
  words: Word[];
  /**
   * Runs of its words with no wide gap inside (`segments`), in reading order: left to right, but
   * right to left on a line of a right-to-left paragraph (_pdf-bidi.ts).
   */
  pieces: Seg[];
}

/**
 * The line of `words` on `row`, with its pieces and box: its words in reading order
 * (_pdf-bidi.ts `inReadingOrder`; left to right as given when the line holds no right-to-left
 * letter).
 */
export function lineOf(source: Row, row: Row, words: Word[]): RegionLine {
  const read = inReadingOrder(words);
  return withPieces(source, row, read, segments(row, read));
}

/**
 * The pieces of one line in reading order, each with its words in reading order: as given on a
 * line with no right-to-left letter. Pieces gathered from several lines and sorted left to right
 * (`flowLines`) are read as one line.
 */
export function piecesInReadingOrder(pieces: Seg[]): Seg[] {
  const words = pieces.flatMap((p) => p.words);
  const read = inReadingOrder(words);
  if (read.every((w, k) => w === words[k])) return pieces;
  const rank = new Map(read.map((w, k) => [w, k]));
  const at = (w: Word) => rank.get(w) ?? 0;
  for (const p of pieces) p.words = [...p.words].sort((a, b) => at(a) - at(b));
  const first = (p: Seg) => Math.min(...p.words.map(at));
  return [...pieces].sort((a, b) => first(a) - first(b));
}

/** A line made of given pieces: its box is theirs. */
export function withPieces(source: Row, row: Row, words: Word[], pieces: Seg[]): RegionLine {
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const p of pieces) {
    x0 = Math.min(x0, p.x0);
    x1 = Math.max(x1, p.x1);
    y0 = Math.min(y0, p.y0);
    y1 = Math.max(y1, p.y1);
  }
  return { source, row, words, pieces, x0, x1, y0, y1 };
}

/** The lines of each region (by `Region.id`), top down, and the region of every word. */
export interface RegionLines {
  lines: Map<number, RegionLine[]>;
  regionOf: Map<Word, Region>;
}

/** A row of its own for the part of a page row in one region: baseline and size are its words'. */
export function partOf(words: Word[]): Row {
  return { y: median(words.map((w) => w.y)), size: median(words.map((w) => w.size)), words };
}

const pieceOf = (l: RegionLine) => ({ y: l.row.y, size: l.row.size, words: l.words });

/**
 * Joins the parts of one region's rows that are one line (`oneLine`; `recognised`: the page's
 * text was recognised), top down. A line that takes in a part gets a new baseline and size, so it
 * is tried against the other lines again until none is one line with it (nasa-19650017747 p53,
 * OCR text of very mixed sizes).
 */
function joinParts(parts: RegionLine[], recognised: boolean): RegionLine[] {
  const out: RegionLine[] = [];
  for (const part of parts) {
    let k = out.findIndex((o) => oneLine(pieceOf(o), pieceOf(part), recognised));
    if (k < 0) {
      out.push(part);
      continue;
    }
    let add = part;
    while (k >= 0) {
      const words = [...out[k].words, ...add.words].sort((a, b) => a.x0 - b.x0);
      out[k] = lineOf(out[k].source, partOf(words), words);
      const line = out[k];
      const j = out.findIndex((o) => o !== line && oneLine(pieceOf(o), pieceOf(line), recognised));
      if (j < 0) break;
      add = out[j];
      out.splice(j, 1);
      k = out.indexOf(line);
    }
  }
  return out;
}

/**
 * The text of the page was recognised (an OCR layer, or words read off a picture): its type
 * sizes and places are the recogniser's.
 */
export const isRecognised = (page: Pick<PageContent, "ocrLayer" | "recognized">) =>
  page.ocrLayer || page.recognized === true;

/**
 * Cuts the free words of each row of `page` at the borders of the regions of `seg`, and joins
 * the parts of one region that are one line.
 */
export function regionLines(page: PageContent, seg: Segmentation): RegionLines {
  const regionOf = new Map<Word, Region>();
  for (const r of seg.regions) for (const w of r.words) regionOf.set(w, r);
  const lines = new Map<number, RegionLine[]>(seg.regions.map((r) => [r.id, []]));
  for (const row of page.rows) {
    const parts = new Map<Region, Word[]>();
    for (const w of row.words) {
      const r = regionOf.get(w);
      if (!r) continue;
      const list = parts.get(r);
      if (list) list.push(w);
      else parts.set(r, [w]);
    }
    for (const [r, words] of parts)
      lines.get(r.id)?.push(lineOf(row, parts.size > 1 ? partOf(words) : row, words));
  }
  const recognised = isRecognised(page);
  for (const [id, list] of lines) lines.set(id, joinParts(list, recognised));
  return { lines, regionOf };
}

/* ------------------------------------------------------------------ *
 * List markers
 * ------------------------------------------------------------------ */

const BULLETS = "•●▪▫■□○◦‣⁃∙·◆❖➢✓✔❑◻►▸";
export const BULLET_RE = new RegExp(`^[${BULLETS}]$`);
export const DASH_RE = /^[-–—*]$/;
export const NUMBER_RE = /^(?:\((\d{1,3})\)|(\d{1,3})([.)]))$/;
export const LETTER_RE = /^(?:\(([a-zA-Z])\)|([a-zA-Z])\))$/;
/** "(ii)", "iv)", "(XII)": a roman number of two letters or more, in one case (one letter is LETTER_RE's). */
export const ROMAN_RE = /^(?:\(([ivxlc]{2,6}|[IVXLC]{2,6})\)|([ivxlc]{2,6}|[IVXLC]{2,6})\))$/;

/** A word that can open a list item: a bullet, a dash, "1." / "1)" / "(1)", "a)" / "(a)". */
export function isMarker(text: string): boolean {
  return BULLET_RE.test(text) || DASH_RE.test(text) || NUMBER_RE.test(text) || LETTER_RE.test(text);
}

/**
 * A marker that starts a line and the text it opens stay together across a gap of up to this many
 * em (the size of the line): in line pieces (`segments`), and in the pieces right of a strip that
 * the segmenter measures (_pdf-segment.ts `withItems`).
 */
export const MARKER_GAP_EM = 4.5;

/* ------------------------------------------------------------------ *
 * Measures of a region's lines
 * ------------------------------------------------------------------ */

/** What `measureRegion` needs of a line. */
export interface LineGeometry {
  x0: number;
  x1: number;
  /** Baseline. */
  y: number;
  size: number;
  /** The line is one piece (no gap of 1.35 em in it). */
  single: boolean;
  /** The line carries a raised or lowered character, which may push it off its usual step. */
  script?: boolean;
  /** The line starts a list item (a marker the list detector accepts). */
  item?: boolean;
}

/** The measures a region's paragraphs are split by, all in points. */
export interface RegionMeasure {
  /** Median size of the region's lines. */
  em: number;
  /** The usual distance between baselines of neighbouring lines of one paragraph. */
  step: number;
  /** Neighbouring lines further apart than this are in different paragraphs. */
  stepLimit: number;
  /**
   * The same for a pair of lines one of which carries a raised or lowered character: SCRIPT_STEP
   * further, but at most half way from `stepLimit` to the space between paragraphs.
   */
  scriptLimit: number;
  /** Two x positions this close are one. */
  tolX: number;
  /** Positions where lines start, left to right: the margin, indents, hanging indents. */
  lefts: number[];
  /** Where full lines end; infinite when the region has too few lines to tell (its frame then). */
  right: number;
  /**
   * Where full lines end, per line (the region's lines, in order): `right`, or the edge of the
   * run of lines the line is in when that run is set narrower (a list or a quotation with a right
   * indent).
   */
  ends: number[];
}

/** Lines whose size is within this share of the region's em are measured. */
export const MEASURE_SIZE_SHARE = 0.12;
/**
 * Lines of another size get measures of their own when there are at least this many of them (a
 * bibliography or notes set smaller in the region); fewer are measured by the region's lines.
 */
export const SIZE_GROUP_MIN_LINES = 5;
/** Baseline steps are counted in bins of this many em (scale-free, unlike a bin in points). */
export const STEP_BIN_EM = 0.05;
/** Without a second usual step, lines further apart than this many steps break a paragraph. */
export const STEP_LIMIT = 1.15;
/** A second usual step (the space between paragraphs) is at most this many em… */
export const SECOND_STEP_MAX_EM = 2.7;
/** …and is seen at least this many times. */
export const SECOND_STEP_MIN = 3;
/** A line with a raised or lowered character may stand this many steps further off. */
export const SCRIPT_STEP = 0.25;
/** Two x positions closer than this many em are one (defined in _pdf-geom.ts)… */
export { TOL_X_EM };
/** …or this many on a page read by OCR. */
export const TOL_X_RECOGNIZED_EM = 0.5;
/** A position where lines start is shared by this share of the lines, and by two at least. */
export const LEFT_SHARE = 0.05;
export const LEFT_MIN_LINES = 2;
/** Full lines end at this quantile of the ends of the lines that wrap… */
export const RIGHT_Q = 0.95;
/**
 * …measured on at least this many lines: the end of one line that wraps (the first of two lines of
 * an address) says nothing of where full lines end, and the region's frame stands for it (`right`
 * is infinite).
 */
export const RIGHT_MIN_LINES = 2;
/**
 * An edge is one where full lines end only when this share of the lines that wrap end within
 * EDGE_RAGGED of it, before or past it: prose does, a contents page, an address or a list of short
 * entries does not (and the frame stands for them)…
 */
export const EDGE_SHARE = 0.6;
/** …a share of the width from the lines' left to the edge (ragged lines end that close to it). */
export const EDGE_RAGGED = 0.13;
/**
 * A run of lines set in from the region's margin (neighbours at most SECOND_STEP_MAX_EM apart) has
 * an edge of its own, the furthest end of its lines that wrap, when it holds at least
 * RUN_MIN_LINES lines and LEFT_MIN_LINES lines that wrap, and that edge passes EDGE_SHARE.
 */
export const RUN_MIN_LINES = 4;

/** The most frequent bin of `values` (points) in bins of `bin`, ties to the smaller. */
function modeOf(values: number[], bin: number): { value: number; count: number } | null {
  const counts = new Map<number, number>();
  for (const v of values) {
    const k = Math.round(v / bin);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best: { value: number; count: number } | null = null;
  for (const [k, n] of [...counts].sort((a, b) => a[0] - b[0]))
    if (!best || n > best.count) best = { value: k * bin, count: n };
  return best;
}

/**
 * The usual step between the baselines of `steps` (points) and, when one is seen
 * SECOND_STEP_MIN times among the wider steps not next to a script (`scripted`), a second usual
 * step: the space between paragraphs, or between the rows of a table.
 */
export function usualSteps(
  steps: readonly number[],
  scripted: readonly boolean[],
  em: number,
): { step: number; second: number | null } {
  const bin = STEP_BIN_EM * em;
  const step = modeOf([...steps], bin)?.value ?? DEFAULT_STEP_EM * em;
  const wider = steps.filter((s, k) => s > STEP_LIMIT * step && !scripted[k]);
  const second = modeOf(wider, bin);
  return { step, second: second && second.count >= SECOND_STEP_MIN ? second.value : null };
}

/**
 * The measures of the lines of a region, top down, taken from its lines of size `em`
 * (by default the median size of its lines).
 */
export function measureRegion(
  lines: LineGeometry[],
  recognized: boolean,
  em = lines.length ? median(lines.map((l) => l.size)) : 10,
): RegionMeasure {
  const usable = lines.map((l) => l.single && Math.abs(l.size - em) <= MEASURE_SIZE_SHARE * em);
  const steps: number[] = [];
  // Steps next to a line with a script: Word sets such lines further off, often enough to look
  // like the space between paragraphs, so they do not count for the second step.
  const scripted: boolean[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!usable[i] || !usable[i - 1]) continue;
    const dy = lines[i].y - lines[i - 1].y;
    if (dy <= 0 || dy > SECOND_STEP_MAX_EM * em) continue;
    steps.push(dy);
    scripted.push(lines[i].script === true || lines[i - 1].script === true);
  }
  const { step, second: paragraphStep } = usualSteps(steps, scripted, em);
  const stepLimit = paragraphStep !== null ? (step + paragraphStep) / 2 : STEP_LIMIT * step;
  const scriptLimit =
    stepLimit +
    Math.min(
      SCRIPT_STEP * step,
      paragraphStep !== null ? (paragraphStep - stepLimit) / 2 : Number.POSITIVE_INFINITY,
    );

  const tolX = (recognized ? TOL_X_RECOGNIZED_EM : TOL_X_EM) * em;
  const measured = lines.filter((_, i) => usable[i]);
  const starts = measured.map((l) => l.x0).sort((a, b) => a - b);
  const need = Math.max(LEFT_MIN_LINES, LEFT_SHARE * measured.length);
  const clusters: Array<[number, number]> = [];
  for (let i = 0; i < starts.length; ) {
    let j = i + 1;
    while (j < starts.length && starts[j] - starts[j - 1] <= tolX) j++;
    if (j - i >= need) clusters.push([i, j]);
    i = j;
  }
  const lefts = clusters.map(([i, j]) => median(starts.slice(i, j)));
  // Lines that wrap: the next line goes on at the usual step, starts no item and does not start
  // left of this one (a new hanging item or reference does). The last line of a paragraph followed
  // by the next one without a gap wraps too, as far as geometry can tell.
  const wraps = lines.map(
    (l, i) =>
      usable[i] &&
      i + 1 < lines.length &&
      usable[i + 1] &&
      !lines[i + 1].item &&
      lines[i + 1].x0 >= l.x0 - tolX &&
      lines[i + 1].y - l.y > 0 &&
      lines[i + 1].y - l.y <= stepLimit,
  );
  const wrapped = lines.filter((_, i) => wraps[i]);
  const p95 = wrapped.length
    ? quantile(
        wrapped.map((l) => l.x1),
        RIGHT_Q,
      )
    : 0;
  const right =
    wrapped.length >= RIGHT_MIN_LINES && endsAt(wrapped, p95) ? p95 : Number.POSITIVE_INFINITY;
  const margin = lefts[0] ?? starts[0] ?? 0;
  const ends = runEnds(lines, usable, wraps, em, margin, right, tolX);
  return { em, step, stepLimit, scriptLimit, tolX, lefts, right, ends };
}

/**
 * Where full lines end, per line: the edge of a run of lines set in from the margin and narrower
 * than `right` (a list or a quotation with a right indent), else `right`. A run takes in the space
 * between list items; it is a run of the lines in order, not the lines starting at one x: the last
 * lines of hanging-indented references start together and end anywhere.
 */
function runEnds(
  lines: LineGeometry[],
  usable: boolean[],
  wraps: boolean[],
  em: number,
  margin: number,
  right: number,
  tolX: number,
): number[] {
  const ends = lines.map(() => right);
  const inset = (k: number) => usable[k] && lines[k].x0 > margin + tolX;
  for (let i = 0; i < lines.length; ) {
    if (!inset(i)) {
      i++;
      continue;
    }
    let j = i + 1;
    while (
      j < lines.length &&
      inset(j) &&
      lines[j].y - lines[j - 1].y > 0 &&
      lines[j].y - lines[j - 1].y <= SECOND_STEP_MAX_EM * em
    )
      j++;
    // Only a line that goes on in the next one shows where full lines end: a list of one-line
    // items is no narrower block.
    const wrapped = lines.slice(i, j - 1).filter((_, k) => wraps[i + k]);
    if (j - i >= RUN_MIN_LINES && wrapped.length >= LEFT_MIN_LINES) {
      const edge = Math.max(...wrapped.map((l) => l.x1));
      if (endsAt(wrapped, edge) && edge < right - tolX) for (let k = i; k < j; k++) ends[k] = edge;
    }
    i = j;
  }
  return ends;
}

/**
 * The measures of a region by size: first those of its lines of the median size, then those of
 * every other size that at least SIZE_GROUP_MIN_LINES of its lines are set in.
 */
export function measureSizes(lines: LineGeometry[], recognized: boolean): RegionMeasure[] {
  const out = [measureRegion(lines, recognized)];
  const sizes = lines.map((l) => l.size).sort((a, b) => a - b);
  for (let i = 0; i < sizes.length; ) {
    let j = i + 1;
    while (j < sizes.length && sizes[j] - sizes[j - 1] <= MEASURE_SIZE_SHARE * sizes[j - 1]) j++;
    const em = median(sizes.slice(i, j));
    const known = out.some((m) => Math.abs(em - m.em) <= MEASURE_SIZE_SHARE * m.em);
    if (j - i >= SIZE_GROUP_MIN_LINES && !known) out.push(measureRegion(lines, recognized, em));
    i = j;
  }
  return out;
}

/** The measures for lines of `size`: those of their size, else the region's. */
export function measureFor(measures: RegionMeasure[], size: number): RegionMeasure {
  let best = measures[0];
  for (const m of measures)
    if (
      Math.abs(size - m.em) < Math.abs(size - best.em) &&
      Math.abs(size - m.em) <= MEASURE_SIZE_SHARE * m.em
    )
      best = m;
  return best;
}

/** Whether EDGE_SHARE of `lines` end within EDGE_RAGGED of `edge`: full lines end there. */
function endsAt(lines: LineGeometry[], edge: number): boolean {
  const ragged = EDGE_RAGGED * (edge - Math.min(...lines.map((l) => l.x0)));
  return lines.filter((l) => Math.abs(edge - l.x1) <= ragged).length >= EDGE_SHARE * lines.length;
}
