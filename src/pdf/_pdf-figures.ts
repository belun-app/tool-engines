/**
 * Figure zones and captions. A figure zone is a band of a column that holds
 * graphics and their labels and no running text: its seeds are the pictures that do not float and
 * the drawings `findDrawings` found, joined while no line of running text and no caption lies
 * between them; the words inside it and the loose lines next to it are its labels (its alternative
 * text, not text of the flow). A caption is the paragraph directly above or below a zone that
 * opens with a lead word and a number ("Figure 2.", "Table A-1.", "Рисунок 3 –") or is tagged as a
 * caption; a caption with a lead word of the document's figures and no seed next to it claims the
 * drawn space beside it.
 *
 * Everything here works on the lines of a page cut into pieces at wide gaps (`pagePieces`), before
 * segmentation: the zones are atoms the segmenter cuts around.
 */

import {
  type Box,
  centreInside,
  centreX,
  centreY,
  overlaps,
  spanOverlap,
  union,
} from "./_pdf-geom.js";
import { CONTINUE_EM, LEADER_RE } from "./_pdf-lattice.js";
import {
  MEASURE_SIZE_SHARE,
  type RegionLine,
  SEGMENT_GAP_EM,
  TOL_X_EM,
  lineOf,
  partOf,
  segments,
} from "./_pdf-lines.js";
import { median } from "./_pdf-metrics.js";
import { DEFAULT_STEP_EM } from "./_pdf-model.js";
import type { Row, Word } from "./_pdf-page.js";
import { SENTENCE_END } from "./_pdf-words.js";
import type { TableZone } from "./_pdf-zones.js";

/** A caption stands at most this many steps (of its lines) from its zone. */
export const CAPTION_GAP = 3;
/** The space a caption with no seed claims is at least this many steps tall (= VALLEY_STEPS). */
export const FIG_MIN = 3;
/**
 * Lines of prose narrower than half a caption end its claim (`claimedBox`) when they stand in a
 * stack of at least this many, each joined to the next: a column of running text. A title of two
 * lines under a chart's axis, set in the text's size, is the chart's (arxiv-physics-2612.10733
 * p11, usgs-dr1232 p22).
 */
export const PROSE_STACK = 3;
/** A drawing smaller than this many em on each side, with no caption, is no figure (an icon). */
export const ICON_EM = 2.5;
/**
 * Words on a piece of a line that make it running text in a drawn box, checked
 * against the labels of the figures of the benchmark.
 */
export const PANEL_WORDS = 4;
/**
 * Share of a band's pieces of lines that are phrases (PANEL_WORDS words or more) from which the
 * band is a panel. Fragile: it stands in the middle of the gap measured on the benchmark's 177
 * figure zones (panels 0.5 and up, the uncaptioned figures 0.25 and under); no more than that.
 */
export const PANEL_SHARE = 0.375;
/**
 * Most pairs of bands the joins of a page test, each pair once (`joinPairs`): past it the bands
 * stay as they are and the caller is told (work bound: a page of thousands of drawn pieces; about
 * 448 seeds of which none join reach JOIN_TESTS_MAX). `findBands` tests a pair by the lines in the
 * box around it (`clear`); `mergeOverlapping` by the two boxes alone.
 */
export const JOIN_TESTS_MAX = 100_000;
export const MERGE_TESTS_MAX = 4_000_000;

/**
 * The start of a caption: a capitalised word of 2 to 12 letters (an initial, as in "U.S.", is no
 * word), ended by its abbreviation dot
 * or a space (so that "GROUP-LEVEL" or "EEG–MEG" give no lead and number), a number, a
 * letter-number label or a Roman numeral, then `.`, `:` or a dash before a space or the end (so
 * that "Per P.L. 112" is none). No word list: a lead word counts where it stands next to a zone.
 */
export const CAPTION_RE =
  /^(\p{Lu}\p{L}{1,11}\.?)(?:(?<=\.)\s*|\s+)((?:\p{Lu}[-–.]?)?\d+(?:[-–.]\d+)*|[IVXLC]+|\p{Lu})\s*[.:–—-](?=\s|$)/u;

/** One step of a line: the default distance between its baselines. */
export const stepOf = (size: number) => DEFAULT_STEP_EM * size;

const textOf = (l: RegionLine) => l.words.map((w) => w.text).join(" ");

/** The lead word and number of a caption line, or null; a line tagged as a caption counts too. */
export function captionOf(line: RegionLine): { lead: string; number: string } | null {
  const m = textOf(line).match(CAPTION_RE);
  if (m) return { lead: m[1], number: m[2] };
  if (line.words[0]?.tag?.caption) return { lead: line.words[0].text, number: "" };
  return null;
}

/* ------------------------------------------------------------------ *
 * Lines of the page
 * ------------------------------------------------------------------ */

/** The pieces of the rows (runs of words with no wide gap inside) as lines, top down. */
export function pagePieces(rows: readonly Row[], skip: ReadonlySet<Word>): RegionLine[] {
  const out: RegionLine[] = [];
  for (const row of rows) {
    const free = row.words.filter((w) => !skip.has(w));
    if (free.length === 0) continue;
    for (const s of segments(row, free)) {
      const words = s.words;
      out.push(lineOf(row, words.length === row.words.length ? row : partOf(words), words));
    }
  }
  return out.sort((a, b) => a.row.y - b.row.y || a.x0 - b.x0);
}

/**
 * Two lines of one paragraph: `b` under `a`, of one size, overlapping across, with no more white
 * between them than lines of one paragraph have (CONTINUE_EM, as table notes).
 */
function joined(a: RegionLine, b: RegionLine): boolean {
  const size = Math.max(a.row.size, b.row.size);
  if (Math.abs(a.row.size - b.row.size) > MEASURE_SIZE_SHARE * size) return false;
  if (b.row.y - a.row.y < size / 2) return false;
  if (spanOverlap(a.x0, a.x1, b.x0, b.x1) <= 0) return false;
  return b.y0 - a.y1 <= CONTINUE_EM * size;
}

/** The lines of a page with the lines each is joined to above and below. */
export interface PageLines {
  readonly lines: readonly RegionLine[];
  /** The page's usual step between baselines: how near a label stands to its figure. */
  readonly step: number;
  /** The size of the page's running text (`isProse`); 0 when it is not known. */
  readonly body: number;
  readonly above: readonly number[][];
  readonly below: readonly number[][];
}

export function pageLines(lines: readonly RegionLine[], step: number, body = 0): PageLines {
  const above: number[][] = lines.map(() => []);
  const below: number[][] = lines.map(() => []);
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i];
      const b = lines[j];
      // Lines are top down: past two steps nothing joins any more.
      if (b.row.y - a.row.y > 2 * stepOf(Math.max(a.row.size, b.row.size))) break;
      if (joined(a, b)) {
        below[i].push(j);
        above[j].push(i);
      }
    }
  return { lines, step, body, above, below };
}

/** A line set as the page's running text: of its size, and a phrase (PANEL_WORDS words or more). */
function proseLine(l: RegionLine, body: number): boolean {
  return l.words.length >= PANEL_WORDS && l.row.size >= (1 - MEASURE_SIZE_SHARE) * body;
}

/**
 * A line of prose, whatever its width: set as the page's running text (`proseLine`) and joined to
 * another such line. A figure's labels are smaller than the text, or short; a column of prose
 * between two pictures is no label of either, however narrow it is beside them (a fact sheet's
 * text between its photo and its chart). False when the page's body size is not known.
 */
export function isProse(p: PageLines, i: number): boolean {
  if (!(p.body > 0) || !proseLine(p.lines[i], p.body)) return false;
  return [...p.above[i], ...p.below[i]].some((j) => proseLine(p.lines[j], p.body));
}

/**
 * A line of a column of prose: of prose (`isProse`), in a stack of PROSE_STACK prose lines or more
 * joined one to the next.
 */
function inProseColumn(p: PageLines, i: number): boolean {
  if (!isProse(p, i)) return false;
  const seen = new Set([i]);
  const todo = [i];
  while (todo.length && seen.size < PROSE_STACK) {
    const k = todo.pop() as number;
    for (const j of [...p.above[k], ...p.below[k]])
      if (!seen.has(j) && proseLine(p.lines[j], p.body)) {
        seen.add(j);
        todo.push(j);
      }
  }
  return seen.size >= PROSE_STACK;
}

/**
 * Joined to a line of running text for a band `width` wide: a neighbour joined to it (the
 * paragraph rules) at least half the band wide. A row of tick labels joined to the one tick
 * above it is no paragraph.
 */
function joinedWide(p: PageLines, i: number, width: number): boolean {
  return [...p.above[i], ...p.below[i]].some((j) => p.lines[j].x1 - p.lines[j].x0 >= width / 2);
}

/** A line of running text for a band `width` wide: half the band wide, joined to another such. */
function isBody(p: PageLines, i: number, width: number): boolean {
  const l = p.lines[i];
  return l.x1 - l.x0 >= width / 2 && joinedWide(p, i, width);
}

/** A loose line: neither running text nor joined to running text. */
function isLoose(p: PageLines, i: number, width: number): boolean {
  if (isBody(p, i, width)) return false;
  return ![...p.above[i], ...p.below[i]].some((j) => isBody(p, j, width));
}

/* ------------------------------------------------------------------ *
 * Captions
 * ------------------------------------------------------------------ */

export interface CaptionCandidate {
  readonly lines: readonly RegionLine[];
  readonly lead: string;
  readonly number: string;
  readonly box: Box;
  /** Index of its first line in the page's lines. */
  readonly first: number;
}

/**
 * The paragraphs of a page that open as captions: a line that matches CAPTION_RE (or is tagged
 * as a caption), holds no leader, and starts a paragraph (no line above is joined to it, or that line ends a
 * sentence), with the lines joined under it that do not open a caption of their own.
 */
export function captionCandidates(p: PageLines): CaptionCandidate[] {
  const out: CaptionCandidate[] = [];
  const opens = p.lines.map((l) => captionOf(l));
  for (const [i, line] of p.lines.entries()) {
    const found = opens[i];
    // A line with a leader is an entry of a contents list ("Appendix A. Core ..... 32").
    if (!found || line.words.some((w) => LEADER_RE.test(w.text))) continue;
    if (p.above[i].some((j) => !SENTENCE_END.test(textOf(p.lines[j])))) continue;
    const lines = [line];
    let k = i;
    for (;;) {
      const next = p.below[k]
        .filter((j) => !opens[j])
        .sort(
          (a, b) =>
            spanOverlap(p.lines[b].x0, p.lines[b].x1, p.lines[k].x0, p.lines[k].x1) -
            spanOverlap(p.lines[a].x0, p.lines[a].x1, p.lines[k].x0, p.lines[k].x1),
        )[0];
      if (next === undefined) break;
      lines.push(p.lines[next]);
      k = next;
    }
    out.push({ lines, ...found, box: lines.reduce<Box>((b, l) => union(b, l), line), first: i });
  }
  return out;
}

/** A caption's step: that of its first line. */
const captionStep = (c: CaptionCandidate) => stepOf(c.lines[0].row.size);

/** Distance between two boxes: the larger of the white across and the white down. */
function distance(a: Box, b: Box): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.max(dx, dy);
}

/**
 * The caption stands over or under the zone, aligned with it: across the zone's centre (centred
 * on it, or wider than it), or with its own centre across the zone and opening at or before the
 * zone's left edge. A paragraph of one column under a table across the columns is neither
 * (irs-p505 p6: "Step 3." of the third column).
 */
const stacked = (zone: Box, c: CaptionCandidate) =>
  (centreX(zone) > c.box.x0 && centreX(zone) < c.box.x1) ||
  (centreX(c.box) > zone.x0 &&
    centreX(c.box) < zone.x1 &&
    c.box.x0 <= zone.x0 + TOL_X_EM * c.lines[0].row.size);

/** A caption that a zone may take: which one, on which side, and how far, in steps. */
export interface CaptionOption {
  readonly zone: number;
  readonly candidate: number;
  readonly side: "above" | "below";
  readonly gap: number;
}

/**
 * The captions each zone of `boxes` may take: candidates directly above or below it, within
 * CAPTION_GAP steps, with no other line of `p` between them or beside the caption's lines: no
 * line whose ink reaches over the zone's width, as Z7 has it (a banner's `Keep for Your Records`
 * at the right of a worksheet's title, over the table's last column: irs-p505 p26 under the
 * title, p33 beside its last line).
 */
export function captionOptions(
  boxes: readonly Box[],
  candidates: readonly CaptionCandidate[],
  p: PageLines,
): CaptionOption[] {
  const out: CaptionOption[] = [];
  for (const [z, box] of boxes.entries())
    for (const [k, c] of candidates.entries()) {
      if (!stacked(box, c)) continue;
      const side = centreY(c.box) < box.y0 ? "above" : centreY(c.box) > box.y1 ? "below" : null;
      if (!side) continue;
      const top = side === "above" ? c.box.y1 : box.y1;
      const bottom = side === "above" ? box.y0 : c.box.y0;
      const gap = Math.max(0, bottom - top) / captionStep(c);
      if (gap > CAPTION_GAP) continue;
      const own = new Set(c.lines);
      // From the caption's far edge to the zone: the caption's own rows included.
      const from = side === "above" ? c.box.y0 : top;
      const to = side === "above" ? bottom : c.box.y1;
      const between = p.lines.some(
        (l) =>
          !own.has(l) && centreY(l) > from && centreY(l) < to && l.x1 > box.x0 && l.x0 < box.x1,
      );
      if (!between) out.push({ zone: z, candidate: k, side, gap });
    }
  return out;
}

/** How often the captions of each lead word stand above and below their zones, document-wide. */
export type CaptionSides = Map<string, { above: number; below: number }>;

const leadKey = (lead: string) => lead.toLowerCase();

/**
 * Adds to `sides` the options that are the only choice both ways: the zone has no other caption
 * to take and the caption no other zone.
 */
export function countSides(
  options: readonly CaptionOption[],
  candidates: readonly CaptionCandidate[],
  sides: CaptionSides,
): void {
  for (const o of options) {
    if (options.some((x) => x !== o && (x.zone === o.zone || x.candidate === o.candidate)))
      continue;
    const key = leadKey(candidates[o.candidate].lead);
    const n = sides.get(key) ?? { above: 0, below: 0 };
    n[o.side]++;
    sides.set(key, n);
  }
}

/** The side the captions of a lead word take most, or null when neither does. */
export function usualSide(sides: CaptionSides, lead: string): "above" | "below" | null {
  const n = sides.get(leadKey(lead));
  if (!n || n.above === n.below) return null;
  return n.above > n.below ? "above" : "below";
}

/** What the document's captions show of a lead word (`isFigureLead`), by lead word in lower case. */
export interface LeadCounts {
  /** Captions that are the only choice of a figure, and it theirs (`countSides`). */
  readonly near: CaptionSides;
  /** Captions bound to figures… */
  readonly bound: CaptionSides;
  /** …and to tables. */
  readonly tables: ReadonlyMap<string, number>;
  /** The numbers of all the captions of the lead word. */
  readonly numbers: ReadonlyMap<string, readonly string[]>;
}

/**
 * Whether `lead` is a figure's lead word, so that its captions bound to no figure claim the drawn
 * space beside them (`claimedBox`): two of its captions stand next to figures, or its captions are
 * bound to figures more often than to tables. One binding alone counts only when no number of the
 * lead word comes twice: a figure is numbered once in a document (a paper whose one other figure
 * is a picture, its plots drawn as grids), while "Step 1.", "Line 4." open paragraph after
 * paragraph, and one of them next to a picture makes no lead word of a figure.
 */
export function isFigureLead(lead: string, counts: LeadCounts): boolean {
  const key = leadKey(lead);
  const n = counts.near.get(key);
  if (n !== undefined && n.above + n.below >= 2) return true;
  const b = counts.bound.get(key);
  const bound = b ? b.above + b.below : 0;
  if (bound <= (counts.tables.get(key) ?? 0)) return false;
  if (bound >= 2) return true;
  const numbers = counts.numbers.get(key) ?? [];
  return new Set(numbers).size === numbers.length;
}

/**
 * One caption to a zone and one zone to a caption: options of the document's lead words come
 * first, then those on the side the captions of their lead word take most, then the nearest. A
 * caption numbered by one letter binds only for a lead word of the document: CAPTION_RE takes the
 * initial of a name for a number ("Jeremy M. Sharp"), and the letter of "Appendix B. Scope" too.
 */
export function bindCaptions(
  options: readonly CaptionOption[],
  candidates: readonly CaptionCandidate[],
  sides: CaptionSides,
): CaptionOption[] {
  // The document's lead words are those found next to zones twice or more.
  const known = (o: CaptionOption) => {
    const n = sides.get(leadKey(candidates[o.candidate].lead));
    return n && n.above + n.below >= 2 ? 0 : 1;
  };
  const usual = (o: CaptionOption) =>
    usualSide(sides, candidates[o.candidate].lead) === o.side ? 0 : 1;
  const letter = (o: CaptionOption) => /^\p{Lu}$/u.test(candidates[o.candidate].number);
  const sorted = [...options]
    .filter((o) => !(letter(o) && known(o)))
    .sort((a, b) => known(a) - known(b) || usual(a) - usual(b) || a.gap - b.gap);
  const zones = new Set<number>();
  const taken = new Set<number>();
  const out: CaptionOption[] = [];
  for (const o of sorted) {
    if (zones.has(o.zone) || taken.has(o.candidate)) continue;
    zones.add(o.zone);
    taken.add(o.candidate);
    out.push(o);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Bands
 * ------------------------------------------------------------------ */

/** A seed of a figure: a picture of the page (index) and its box. */
export interface Seed {
  readonly box: Box;
  /** Index in the page's pictures; null for a table zone that holds a drawing. */
  readonly picture: number | null;
  /** A drawing of paths (`findDrawings`), not a picture with bytes of its own. */
  readonly drawing: boolean;
}

/** A figure's band: its box (with its labels' lines) and its seeds. */
export interface Band {
  readonly box: Box;
  readonly pictures: readonly number[];
  readonly drawing: boolean;
}

/**
 * A box set in a line of running text: a row of lines of running text for its width (`isBody`)
 * reaches past it on both sides, each within the gap that cuts a row into pieces (an icon in the
 * text, such as an author's ORCID mark, not a figure beside it).
 */
export function inline(box: Box, p: PageLines): boolean {
  const rows = new Map<object, { left: boolean; right: boolean }>();
  for (const [i, l] of p.lines.entries()) {
    if (l.row.y < box.y0 || l.row.y > box.y1) continue;
    if (!isBody(p, i, box.x1 - box.x0)) continue;
    const gap = SEGMENT_GAP_EM * l.row.size;
    const side = rows.get(l.source) ?? { left: false, right: false };
    if (l.x0 < box.x0 && l.x1 >= box.x0 - gap) side.left = true;
    if (l.x1 > box.x1 && l.x0 <= box.x1 + gap) side.right = true;
    rows.set(l.source, side);
  }
  return [...rows.values()].some((s) => s.left && s.right);
}

/**
 * A mark set at the side of a paragraph: a box that holds no line, with lines of running text for
 * its width (`isBody`) that start right after it or end right before it, within the gap that
 * cuts a row into pieces, on rows across its height (the caution sign at the head of a
 * paragraph whose first lines run beside it). Such a mark is part of the text, as one set in a
 * line is (`inline`), not a figure that would cut the page across.
 */
export function besideText(box: Box, p: PageLines): boolean {
  if (p.lines.some((l) => centreInside(l, box))) return false;
  return p.lines.some((l, i) => {
    if (l.row.y < box.y0 || l.row.y > box.y1) return false;
    const gap = SEGMENT_GAP_EM * l.row.size;
    const after = l.x0 >= box.x1 && l.x0 <= box.x1 + gap;
    const before = l.x1 <= box.x0 && l.x1 >= box.x0 - gap;
    return (after || before) && isBody(p, i, box.x1 - box.x0);
  });
}

/**
 * A picture that a line of text runs across: the line crosses one of its sides (a backdrop or a
 * highlight under text, not a figure; the text over a figure's picture stays inside it).
 */
function underText(box: Box, p: PageLines): boolean {
  return p.lines.some(
    (l) =>
      centreY(l) > box.y0 &&
      centreY(l) < box.y1 &&
      ((l.x0 < box.x0 && l.x1 > box.x0) || (l.x0 < box.x1 && l.x1 > box.x1)),
  );
}

/**
 * The seeds of a page: of `pictures` (those that do not float, outside table zones), every
 * picture, and every drawing with a caption candidate within CAPTION_GAP steps, or else at least
 * ICON_EM on a side, set in no line of text (`inline`) and at the side of none (`besideText`).
 * The indices of the drawings left out as marks at the side of a paragraph go into `marks`: they
 * float in the text, which runs on beside them.
 */
export function seedsOf(
  pictures: ReadonlyArray<Box & { vector: boolean }>,
  usable: (k: number) => boolean,
  candidates: readonly CaptionCandidate[],
  p: PageLines,
  em: number,
  marks?: Set<number>,
): Seed[] {
  const out: Seed[] = [];
  for (const [k, pic] of pictures.entries()) {
    if (!usable(k)) continue;
    const captioned = candidates.some((c) => distance(c.box, pic) <= CAPTION_GAP * captionStep(c));
    if (pic.vector && !captioned) {
      if (pic.x1 - pic.x0 < ICON_EM * em && pic.y1 - pic.y0 < ICON_EM * em) continue;
      if (inline(pic, p)) continue;
    }
    // A caption of a mark at the side of a paragraph stands over or under it: a candidate in the
    // next column ("Line 4." of a worksheet's steps) makes it none.
    const own = (c: CaptionCandidate) =>
      stacked(pic, c) && distance(c.box, pic) <= CAPTION_GAP * captionStep(c);
    if (pic.vector && besideText(pic, p) && !candidates.some(own)) {
      marks?.add(k);
      continue;
    }
    if (!pic.vector && underText(pic, p)) continue;
    out.push({
      box: { x0: pic.x0, y0: pic.y0, x1: pic.x1, y1: pic.y1 },
      picture: k,
      drawing: pic.vector,
    });
  }
  return out;
}

/**
 * A panel, not a figure: a band of drawings alone with no caption
 * bound to it and no caption candidate outside it within CAPTION_GAP steps (what makes a drawing
 * a seed whatever its size), PANEL_SHARE of whose pieces of lines at least are phrases of
 * PANEL_WORDS words or more: running text on a drawn box (a banner over a worksheet, a boxed
 * checklist, a letterhead), where a figure's labels are mostly short pieces. Pieces, not words:
 * the wrapped sub-captions of a figure hold most of its words (arxiv-2611.23934 p15, design,
 * Deviations).
 */
export function isPanel(
  box: Box,
  words: ReadonlySet<Word>,
  candidates: readonly CaptionCandidate[],
  p: PageLines,
): boolean {
  const outside = (c: CaptionCandidate) => !c.lines.some((l) => centreInside(l, box));
  if (candidates.some((c) => outside(c) && distance(c.box, box) <= CAPTION_GAP * captionStep(c)))
    return false;
  let all = 0;
  let long = 0;
  for (const l of p.lines) {
    if (!l.words.some((w) => words.has(w))) continue;
    all++;
    if (l.words.length >= PANEL_WORDS) long++;
  }
  return all > 0 && long >= PANEL_SHARE * all;
}

/**
 * Whether a box may hold a figure: no line of running text of its width, no caption line and no
 * table zone in it, and no line of prose (`isProse`) outside the boxes of its seeds (`parts`).
 * With `pictures` (a join of pictures alone), no line at all outside them.
 */
function clear(
  box: Box,
  p: PageLines,
  captionLines: ReadonlySet<RegionLine>,
  tables: readonly Box[],
  pictures?: readonly Box[],
  parts?: readonly Box[],
): boolean {
  if (tables.some((t) => overlaps(t, box))) return false;
  const free = (l: RegionLine, seeds: readonly Box[]) =>
    centreX(l) > box.x0 &&
    centreX(l) < box.x1 &&
    centreY(l) > box.y0 &&
    centreY(l) < box.y1 &&
    !seeds.some((b) => centreInside(l, b));
  // Between pictures alone any line is text: a picture has no labels beside it.
  if (pictures && p.lines.some((l) => free(l, pictures))) return false;
  if (parts && p.lines.some((l, i) => free(l, parts) && isProse(p, i))) return false;
  const width = box.x1 - box.x0;
  // A line wider than the box counts by the part of it inside the box.
  return !p.lines.some((l, i) => {
    const y = centreY(l);
    const across = spanOverlap(l.x0, l.x1, box.x0, box.x1);
    if (y <= box.y0 || y >= box.y1 || across <= 0) return false;
    if (captionLines.has(l)) return true;
    return across >= width / 2 && joinedWide(p, i, width);
  });
}

/**
 * The band grown by its labels: loose lines (`isLoose`) within one step of it, again and again,
 * as long as the band takes in no table zone. Each pass takes a line or is the last. With
 * `headings`, a loose line set larger than the page's text is no label: the figure claimed by a
 * caption alone has no drawing of its own to bound it, and the heads of the text column beside it
 * would lead it into that column (a chart of a column's width beside "Conclusions").
 */
export function withLabels(
  box: Box,
  p: PageLines,
  captionLines: ReadonlySet<RegionLine>,
  tables: readonly Box[],
  headings = false,
): Box {
  let out = box;
  const taken = new Set<number>();
  for (let grown = true; grown; ) {
    grown = false;
    const width = out.x1 - out.x0;
    for (const [i, l] of p.lines.entries()) {
      if (taken.has(i) || captionLines.has(l) || isProse(p, i)) continue;
      // A line inside the band is a label whatever it is but prose; the band's box is its labels'
      // ink too. Prose stretches no band: a band grown along a column would take the column.
      const inside = centreX(l) > out.x0 && centreX(l) < out.x1 && centreY(l) > out.y0;
      if (!(inside && centreY(l) < out.y1)) {
        if (distance(out, l) > Math.max(p.step, stepOf(l.row.size)) || !isLoose(p, i, width))
          continue;
        if (headings && p.body > 0 && l.row.size > (1 + MEASURE_SIZE_SHARE) * p.body) continue;
      }
      const next = union(out, l);
      if (tables.some((t) => overlaps(t, next))) continue;
      out = next;
      taken.add(i);
      grown = true;
    }
  }
  return out;
}

/**
 * A captioned figure's box grown on its far side (away from its caption, which stands on `side`)
 * by its key and its title: rows of loose lines (`isLoose`) set smaller than the page's body text
 * (`body`, the size), every piece of the row across the box, each within CAPTION_GAP of its own
 * steps of the box with no other line between, as long as the box takes in none of `others` (the
 * page's other zones). pdffigures2
 * gives a figure all but body text up to the next text; the size keeps a heading over a figure,
 * and the page's running lines (`skip`, with the caption's) stay out.
 */
export function withKey(
  box: Box,
  side: "above" | "below",
  p: PageLines,
  body: number,
  skip: ReadonlySet<RegionLine>,
  others: readonly Box[],
): Box {
  let out = box;
  const taken = new Set<number>();
  const far = (l: Box) => (side === "below" ? out.y0 - l.y1 : l.y0 - out.y1);
  const across = (l: Box) => centreX(l) > out.x0 && centreX(l) < out.x1;
  for (let grown = true; grown; ) {
    grown = false;
    const width = out.x1 - out.x0;
    let best = -1;
    for (const [i, l] of p.lines.entries()) {
      if (taken.has(i) || skip.has(l) || l.row.size >= body || !across(l)) continue;
      const gap = far(l);
      if (gap < 0 || gap > CAPTION_GAP * stepOf(l.row.size) || !isLoose(p, i, width)) continue;
      if (best < 0 || gap < far(p.lines[best])) best = i;
    }
    if (best < 0) break;
    const l = p.lines[best];
    const gap = far(l);
    // The pieces of its row come with it, each across the box: a running head with its page
    // number beside the figure's width is no key.
    const row = [...p.lines.entries()].filter(([, m]) => m.source === l.source);
    const between = p.lines.some(
      (m, j) => m.source !== l.source && !taken.has(j) && across(m) && far(m) >= 0 && far(m) < gap,
    );
    const next = row.reduce<Box>((b, [, m]) => union(b, m), out);
    if (
      between ||
      row.some(([j, m]) => skip.has(m) || !across(m) || !isLoose(p, j, width)) ||
      others.some((b) => overlaps(b, next))
    )
      break;
    out = next;
    for (const [j] of row) taken.add(j);
    grown = true;
  }
  return out;
}

/**
 * A captioned figure's box grown across to its caption's width (an em to spare): the strip beside
 * it, on each side, from its top or bottom to its caption (`side`, where the caption stands), when
 * that strip holds no running text (every line there loose, `isLoose`, no prose, `isProse`, none
 * of `skip`, none reaching out of the caption's width by more than the em), takes in its lines and
 * the paths and pictures (`ink`) that lie in it. The panels of a figure under one caption are
 * several, and its labels (tick labels and panel letters set beside a plot, the axis titles of a
 * second panel no seed was found for) stand beside the seed found: in pdffigures2 a figure is all
 * but body text between its caption's edges. The caption's width is that of most of its lines
 * (its last line aside, which may be short): a number set close to one of its lines (an
 * equation's of the next column) widens none. The box grows by no side whose union takes in any of
 * `others` (the page's other zones).
 */
export function withSides(
  box: Box,
  c: CaptionCandidate,
  side: "above" | "below",
  p: PageLines,
  skip: ReadonlySet<RegionLine>,
  ink: readonly Box[],
  others: readonly Box[],
): Box {
  const size = c.lines[0].row.size;
  const left = median(c.lines.map((l) => l.x0)) - size;
  const ends = c.lines.length > 1 ? c.lines.slice(0, -1) : c.lines;
  const right = median(ends.map((l) => l.x1)) + size;
  const y0 = side === "above" ? c.box.y1 : box.y0;
  const y1 = side === "above" ? box.y1 : c.box.y0;
  const strips: Array<Box & { outside: (b: Box) => boolean }> = [
    { x0: left, x1: box.x0, y0, y1, outside: (b) => b.x0 < left },
    { x0: box.x1, x1: right, y0, y1, outside: (b) => b.x1 > right },
  ];
  let out = box;
  for (const strip of strips) {
    if (strip.x1 - strip.x0 <= size) continue;
    const width = strip.x1 - strip.x0;
    const centred = (b: Box) =>
      centreX(b) > strip.x0 &&
      centreX(b) < strip.x1 &&
      centreY(b) > strip.y0 &&
      centreY(b) < strip.y1;
    const lines = [...p.lines.entries()].filter(([, l]) => centred(l));
    if (
      lines.some(
        ([i, l]) => skip.has(l) || isProse(p, i) || !isLoose(p, i, width) || strip.outside(l),
      )
    )
      continue;
    // Ink of the strip: a path that reaches past it (a rule under the text) is no part of it.
    const within = (b: Box) => !strip.outside(b) && b.y0 >= y0 - size && b.y1 <= y1 + size;
    const found = [...lines.map(([, l]) => l), ...ink.filter((b) => centred(b) && within(b))];
    if (found.length === 0) continue;
    const next = found.reduce<Box>((b, l) => union(b, l), out);
    if (others.some((b) => overlaps(b, next))) continue;
    out = next;
  }
  return out;
}

/**
 * `items` joined in pairs until no pair joins: the first pair in the list's order (by the first
 * item, then the second) that `joined` makes one is replaced by the one item, put last, and the
 * list is read again from its start. A pair refused once is refused again, since neither item has
 * changed, so it is not tested again: an item's row goes on from the first item made after the
 * row was last read (items are put last, so the list stays in the order they were made), and each
 * pair is tested once. The joins are those of reading every pair again each time. At most
 * `maxTests` tests: then the list stays as the joins made so far left it, and `bound` is told how
 * many joins were made.
 */
export function joinPairs<T>(
  items: readonly T[],
  joined: (a: T, b: T) => T | null,
  maxTests: number,
  bound?: (joins: number) => void,
): T[] {
  interface Entry {
    item: T;
    /** The order it was made in. */
    made: number;
    /** Its row has been tested against every item after it made before this. */
    read: number;
  }
  let list: Entry[] = items.map((item, k) => ({ item, made: k, read: k + 1 }));
  let made = items.length;
  let tests = 0;
  // The first entry from `from` on made at `read` or later (the list is in the order made).
  const firstFrom = (from: number, read: number) => {
    let lo = from;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].made < read) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  rows: for (;;) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = firstFrom(i + 1, a.read); j < list.length; j++) {
        if (++tests > maxTests) {
          bound?.(made - items.length);
          break rows;
        }
        const both = joined(a.item, list[j].item);
        if (both === null) continue;
        list = [...list.filter((_, k) => k !== i && k !== j), { item: both, made, read: made + 1 }];
        made++;
        continue rows;
      }
      a.read = made;
    }
    break;
  }
  return list.map((e) => e.item);
}

/**
 * The bands of a page: seeds join while the box around them is `clear`; each band of a drawing
 * then takes its labels (`withLabels`); bands that overlap after that are one. `bound` is told of
 * a join stopped by its cap (JOIN_TESTS_MAX, MERGE_TESTS_MAX), in words.
 */
export function findBands(
  seeds: readonly Seed[],
  p: PageLines,
  captionLines: ReadonlySet<RegionLine>,
  tables: readonly Box[],
  bound?: (line: string) => void,
): Band[] {
  const seeded: Band[] = seeds.map((s) => ({
    box: s.box,
    pictures: s.picture === null ? [] : [s.picture],
    drawing: s.drawing,
  }));
  // The boxes of each band's seeds: what text over a picture stands on.
  const parts = new Map<Band, Box[]>(seeded.map((b, i) => [b, [seeds[i].box]]));
  let bands = joinPairs(
    seeded,
    (a, b) => {
      const both: Band = {
        box: union(a.box, b.box),
        pictures: [...a.pictures, ...b.pictures].sort((x, y) => x - y),
        drawing: a.drawing || b.drawing,
      };
      const boxes = [...(parts.get(a) ?? []), ...(parts.get(b) ?? [])];
      const pictures = both.drawing ? undefined : boxes;
      if (!clear(both.box, p, captionLines, tables, pictures, boxes)) return null;
      parts.set(both, boxes);
      return both;
    },
    JOIN_TESTS_MAX,
    bound &&
      ((joins) =>
        bound(`figure seeds: ${seeds.length}, joins stopped at JOIN_TESTS_MAX after ${joins}`)),
  );
  // Only a drawing has labels beside it: a picture's text is in its pixels, and the text the
  // file sets over it is inside its box.
  bands = bands.map((b) =>
    b.drawing ? { ...b, box: withLabels(b.box, p, captionLines, tables) } : b,
  );
  return mergeOverlapping(bands, bound);
}

/**
 * The frames a drawing's band takes in (`frames`: the boxes of table zones with no tags), until
 * none is left: each it overlaps, and each box (`boxes[k]`: fewer rows than a table has, a box of
 * a diagram) it stands above, below or beside with the box around both `clear` (a lattice with
 * no text being a drawing). Each pass takes a frame or is the last.
 * Returns the bands and the indices of the frames taken; `bound` as `findBands`'.
 */
export function withFrames(
  bands: readonly Band[],
  frames: readonly Box[],
  boxes: readonly boolean[],
  p: PageLines,
  captionLines: ReadonlySet<RegionLine>,
  tables: readonly Box[],
  bound?: (line: string) => void,
): { bands: Band[]; taken: Set<number> } {
  let out = [...bands];
  const taken = new Set<number>();
  for (let grown = true; grown; ) {
    grown = false;
    out = out.map((b) => {
      if (!b.drawing) return b;
      let box = b.box;
      for (const [k, f] of frames.entries()) {
        if (taken.has(k)) continue;
        // The frame and every frame the box around it and the band reaches come in together.
        const group = new Set([k]);
        let next = union(box, f);
        for (let more = true; more; ) {
          more = false;
          for (const [j, g] of frames.entries())
            if (!taken.has(j) && !group.has(j) && overlaps(g, next)) {
              group.add(j);
              next = union(next, g);
              more = true;
            }
        }
        const others = [...tables, ...frames.filter((_, j) => !taken.has(j) && !group.has(j))];
        if (!overlaps(f, box) && !(boxes[k] && clear(next, p, captionLines, others))) continue;
        box = next;
        for (const j of group) taken.add(j);
        grown = true;
      }
      return box === b.box ? b : { ...b, box };
    });
  }
  return { bands: mergeOverlapping(out, bound), taken };
}

/** Bands that overlap are one band; `bound` as `findBands`'. */
export function mergeOverlapping(bands: readonly Band[], bound?: (line: string) => void): Band[] {
  const out = joinPairs(
    bands,
    (a, b) =>
      overlaps(a.box, b.box)
        ? {
            box: union(a.box, b.box),
            pictures: [...a.pictures, ...b.pictures].sort((x, y) => x - y),
            drawing: a.drawing || b.drawing,
          }
        : null,
    MERGE_TESTS_MAX,
    bound &&
      ((joins) =>
        bound(`figure bands: ${bands.length}, merges stopped at MERGE_TESTS_MAX after ${joins}`)),
  );
  return out.sort((a, b) => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0);
}

/**
 * A table of its own, which no figure takes in: a tagged table, or one whose usual row (the
 * number of filled cells most rows have, the larger on a tie) holds two cells or more, the
 * vetting of a table found by its shape. The grid of a plot is a lattice whose rows are empty but
 * for a key or a mark.
 */
export function holdsTable(zone: TableZone): boolean {
  if (zone.tag > 0) return true;
  const rows = zone.ys.length - 1;
  const filled = Array.from({ length: rows }, () => 0);
  for (const c of zone.cells) if (c.lines.length > 0 && c.row < rows) filled[c.row]++;
  const counts = new Map<number, number>();
  for (const n of filled) counts.set(n, (counts.get(n) ?? 0) + 1);
  let usual = 0;
  let modal = 0;
  for (const [n, k] of counts)
    if (k > modal || (k === modal && n > usual)) {
      usual = n;
      modal = k;
    }
  return usual >= 2;
}

/**
 * The box of a table zone out to the rule that closes a row the zone left out: a rule from side to
 * side of the table (its pieces end to end within `tol`), past the zone's top or bottom by no more
 * than its tallest row. A row of totals under the last rule of the grid, its cells without column
 * rules, stays out of a grid (usgs-dr1232 table 8); its closing rule is the table's, and a
 * figure's claim (`claimedBox`) ends there, not at the zone's edge.
 */
export function closedBox(zone: TableZone, rules: readonly Box[], tol: number): Box {
  const box = zone.box;
  let tallest = 0;
  for (let i = 1; i < zone.ys.length; i++) tallest = Math.max(tallest, zone.ys[i] - zone.ys[i - 1]);
  const within = rules.filter(
    (r) =>
      r.y1 - r.y0 <= tol &&
      r.x0 >= box.x0 - tol &&
      r.x1 <= box.x1 + tol &&
      ((r.y0 > box.y1 && r.y0 - box.y1 <= tallest) || (r.y1 < box.y0 && box.y0 - r.y1 <= tallest)),
  );
  // Whether the pieces at the height of `r` run from side to side.
  const across = (r: Box) => {
    const at = within
      .filter((s) => Math.abs(centreY(s) - centreY(r)) <= tol)
      .sort((a, b) => a.x0 - b.x0);
    if (at[0].x0 > box.x0 + tol) return false;
    let reach = at[0].x1;
    for (const s of at.slice(1)) {
      if (s.x0 > reach + tol) return false;
      reach = Math.max(reach, s.x1);
    }
    return reach >= box.x1 - tol;
  };
  let out = box;
  for (const r of within) if (across(r)) out = union(out, r);
  return out;
}

/**
 * The space a caption with no seed claims: on its figure side, between it and the nearest
 * line of running text across its width (`isBody`, or a column of prose of any width:
 * `inProseColumn`), the nearest
 * of `walls` across it (other captions, which
 * a figure's region never takes in: pdffigures2's proposals), or the page's edge, when that space
 * is FIG_MIN steps tall; the box of the drawn paths whose centre lies in it, or null when there is
 * none. A table of `tables` (tables of their own, `holdsTable`) is a wall too when a path that is
 * no table's stands between it and the caption (a table over a figure drawn as grids); one with
 * nothing drawn nearer the caption is part of the figure (the state arrays of a diagram, joined
 * by arrows beside them).
 */
export function claimedBox(
  c: CaptionCandidate,
  side: "above" | "below",
  p: PageLines,
  paths: readonly Box[],
  page: Box,
  walls: readonly Box[] = [],
  tables: readonly Box[] = [],
): Box | null {
  const width = c.box.x1 - c.box.x0;
  const across = (l: Box) => centreX(l) > c.box.x0 && centreX(l) < c.box.x1;
  const onSide = (b: Box) => (side === "above" ? b.y1 <= c.box.y0 : b.y0 >= c.box.y1);
  // Running text ends the claim: lines of the caption's width, and columns of prose of any width
  // (the columns of a page under a caption set across them, each under half its width). Two
  // lines of an axis title in the text's size are no column.
  const running = (i: number) => isBody(p, i, width) || inProseColumn(p, i);
  const body = p.lines.filter(
    (l, i) => across(l) && running(i) && !c.lines.includes(l) && onSide(l),
  );
  const spaceOf = (stops: readonly Box[]): Box => {
    const ends = [
      ...body,
      ...stops.filter((b) => spanOverlap(b.x0, b.x1, c.box.x0, c.box.x1) > 0 && onSide(b)),
    ];
    return side === "above"
      ? {
          x0: c.box.x0,
          x1: c.box.x1,
          y0: Math.max(page.y0, ...ends.map((l) => l.y1)),
          y1: c.box.y0,
        }
      : {
          x0: c.box.x0,
          x1: c.box.x1,
          y0: c.box.y1,
          y1: Math.min(page.y1, ...ends.map((l) => l.y0)),
        };
  };
  const inside = (space: Box) => (b: Box) => {
    const x = centreX(b);
    const y = centreY(b);
    return x > space.x0 && x < space.x1 && y > space.y0 && y < space.y1;
  };
  const first = spaceOf(walls);
  const loose = paths.filter((b) => inside(first)(b) && !tables.some((t) => centreInside(b, t)));
  const nearer = (t: Box) =>
    loose.some((b) => (side === "above" ? centreY(b) > t.y1 : centreY(b) < t.y0));
  const space = spaceOf([...walls, ...tables.filter(nearer)]);
  if (space.y1 - space.y0 < FIG_MIN * captionStep(c)) return null;
  const inSpace = inside(space);
  let ink: Box | null = null;
  for (const b of paths) {
    if (!inSpace(b)) continue;
    ink = ink ? union(ink, b) : { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
  }
  if (!ink) return null;
  // Between the drawing and its caption the lines that are no running text are the figure's (its
  // axis titles, a note under its panels), as all of a region but its body text is in pdffigures2.
  const drawn = ink;
  for (const [i, l] of p.lines.entries()) {
    if (c.lines.includes(l) || !inSpace(l) || running(i)) continue;
    if (side === "above" ? centreY(l) > drawn.y1 : centreY(l) < drawn.y0) ink = union(ink, l);
  }
  return ink;
}
