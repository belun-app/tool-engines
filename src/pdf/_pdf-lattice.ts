/**
 * The lattice of a table zone: the columns and rows of a box of the page, each
 * axis from its best evidence (drawn rules, the tags of a tagged PDF, white space), the cells on
 * them, and the vetting that says whether the box holds a table at all. Also the evidence of
 * stage A that needs no layout: rules that run on most pages (`runningRules`), frames of rules
 * across (`ruleFrames`) and the tables of a tagged PDF (`tagTables`).
 *
 * Every finder hands a box, its lines and its evidence to `latticeOf`; the zone it returns is
 * what `tableBlock` (_pdf-blocks.ts) writes.
 */

import { inReadingOrder, readsRtl } from "./_pdf-bidi.js";
import {
  type Box,
  SEG_DESCENT_EM,
  boxOf,
  centreInside,
  overlaps,
  textBottom,
  textTop,
} from "./_pdf-geom.js";
import {
  BULLET_RE,
  DASH_RE,
  ROMAN_RE,
  type RegionLine,
  STEP_LIMIT,
  TOL_X_EM,
  TOL_X_RECOGNIZED_EM,
  isMarker,
  lineOf,
  partOf,
  usualSteps,
} from "./_pdf-lines.js";
import { lineMathOf } from "./_pdf-math.js";
import { median } from "./_pdf-metrics.js";
import type { Decision, Evidence, TableStrip } from "./_pdf-model.js";
import type { Grid, PageContent, Row, Word } from "./_pdf-page.js";
import { LOWER_START, SENTENCE_END, firstUnit, oneSpace } from "./_pdf-words.js";
import type { AxisSource, Cell, ColumnAlign, TableZone, ZoneEvidence } from "./_pdf-zones.js";

/** The narrowest white strip between two columns of text, em. */
export const COL_STRIP_EM = 0.5;
/** A strip is a column gap only when at least this many lines leave it free. */
export const TABLE_MIN_LINES = 4;
/** A table found by tags, a frame or strips alone has at least this many rows. */
export const TABLE_MIN_ROWS = 3;
/** At most this share of a zone's lines may cross a column strip (group lines, spanning cells). */
export const SPAN_SHARE = 0.4;
/** A table of strips alone is regular: this share of its rows fill the same number of cells. */
export const REGULAR = 0.6;
/**
 * A zone whose rows are found by space is running text, not a table, when at least half of its
 * row edges cut through a paragraph (`proseCuts`): the majority. On the tables of the dev corpus
 * read with their tag rows the share is at most 0.44.
 */
export const PROSE_CUT = 0.5;
/**
 * Rows are the bands between rules unless one band holds more than this share of the zone's full
 * lines, TABLE_MIN_ROWS at least: a body of rows that no rule divides (design T4).
 */
export const ROW_BODY = 0.5;
/** A rule is an edge of an axis when it runs this share of the zone (drawn in pieces or not). */
export const AXIS_RULED = 0.8;
/** A line less than this share of the usual step below the line above is in its row. */
export const SUB_STEP = 0.6;
/**
 * With one usual step, a line within this share of the row step by regularity below the line
 * above is in its row (img2table starts a row where the step passes 0.75 of its row step).
 */
export const ROW_STEP_SHARE = 0.75;
/**
 * The rules of a drawn lattice group its rows when its bands number fewer than this share of its
 * aligned rows (Camelot's hybrid parser trusts a lattice's rows from 0.55 to 1.5 times them).
 */
export const BAND_ROWS = 0.55;
/** Stubs closed by leader dots in this many rows of a band make it a band of dotted stubs. */
export const DOTTED_ROWS = 2;
/** A wall that cuts the ink of this many words is no wall: its cells merge. */
export const WALL_CUT = 2;
/** A tagged table is vetted when this many of its rows hold two cells side by side… */
export const TAG_ROWS = 2;
/** …and at most this share of the words in its box are of something else. */
export const INTRUDERS = 0.02;
/** A rule is a running rule when it stands at one place on this share of the pages… */
export const RUNNING_RULE_SHARE = 0.5;
/** …and on this many pages at least. */
export const RUNNING_RULE_MIN = 3;
/** A column is aligned right, centred or on a decimal mark when this share of its body cells is. */
export const ALIGN_SHARE = 0.8;
/** A wall between two slots of a lattice is drawn when rules cover this share of its side. */
export const WALL_DRAWN = 0.6;
/**
 * A rule or an edge of shading this close to the white between two columns stands in it, pt
 * (pdf2docx's `MINOR_DIST`, the slack of a border's valid range).
 */
export const WALL_SLACK = 1;

/**
 * A table between rules whose rows fill unlike numbers of cells is regular when this share of
 * its rows are keyed by the first column and fit the columns (a sparse table of values; a listing
 * with line numbers has lines across its columns).
 */
export const KEYED_ROWS = 0.8;
/**
 * A table is connected: this share of its filled cells stand in a row and a column that each hold
 * two filled cells or more (img2table's network connectivity rejects under 0.35).
 */
export const CONNECTED = 0.35;
/**
 * Text set in columns, no table: this share of the lines of its cells fill FULL_LINE of their
 * column's text, and its phrases are TEXT_ITEM characters long on average (img2table's
 * `full_text_score`, 2/3, 0.9 and 25 characters).
 */
export const TEXT_LINES = 2 / 3;
export const FULL_LINE = 0.9;
export const TEXT_ITEM = 25;

/**
 * Lines side by side (a column set a point or two off the others' baselines) read as one line for
 * the line step while under this share of the steps between lines are steps between such lines.
 */
export const SIDE_LINES = 0.5;

/** Words whose edges lie this close stand on one alignment edge, pt (pdfplumber's 1 pt). */
export const ALIGN_PT = 1;

/** Leader dots: four or more dots or periods, or an ellipsis. */
export const LEADER_RE = /^(?:[.·∙•]{4,}|…+)$/u;

/** A leader of dots or dashes: four or more of them, or an ellipsis. */
const LEADER_RUN_RE = /^(?:[.·∙•\-‐‑–—―]{4,}|…+)$/u;

const test = (
  rule: string,
  value: number,
  limit: number,
  unit: Evidence["unit"],
  pass: boolean,
) => ({
  rule,
  value,
  limit,
  unit,
  pass,
});

/* ------------------------------------------------------------------ *
 * Words and intervals
 * ------------------------------------------------------------------ */

const wordTop = (w: Word) => textTop(w.y, w.size);
const wordBottom = (w: Word) => textBottom(w.y, w.size, SEG_DESCENT_EM);
const centreX = (w: { x0: number; x1: number }) => (w.x0 + w.x1) / 2;

/** Positions within `tol` of each other, as clusters (sorted), each with its members. */
function clusters(values: number[], tol: number): number[][] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[][] = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last && v - last[last.length - 1] <= tol) last.push(v);
    else out.push([v]);
  }
  return out;
}

/** Length of the union of intervals, clipped to [lo, hi]. */
function covered(spans: Array<[number, number]>, lo: number, hi: number): number {
  const parts = spans
    .map(([a, b]): [number, number] => [Math.max(a, lo), Math.min(b, hi)])
    .filter(([a, b]) => b > a)
    .sort((p, q) => p[0] - q[0]);
  let total = 0;
  let end = Number.NEGATIVE_INFINITY;
  for (const [a, b] of parts) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}

/**
 * The positions across which rules of one direction run `share` of an extent: rules at one
 * position (within `tol`) are added up, so a rule drawn cell by cell counts whole.
 */
function ruledAt(
  rules: readonly Box[],
  dir: "h" | "v",
  lo: number,
  hi: number,
  share: number,
  tol: number,
): number[] {
  const at = (r: Box) => (dir === "h" ? (r.y0 + r.y1) / 2 : (r.x0 + r.x1) / 2);
  const span = (r: Box): [number, number] => (dir === "h" ? [r.x0, r.x1] : [r.y0, r.y1]);
  const out: number[] = [];
  for (const group of clusters(rules.map(at), tol)) {
    const lo2 = group[0] - 1e-9;
    const hi2 = group[group.length - 1] + 1e-9;
    const pieces = rules.filter((r) => at(r) >= lo2 && at(r) <= hi2).map(span);
    if (covered(pieces, lo, hi) >= share * (hi - lo)) out.push(median(group));
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Stage A evidence
 * ------------------------------------------------------------------ */

/**
 * The horizontal rules of each page that are running rules: at one height and of one length
 * (within `tol`) on RUNNING_RULE_SHARE of the pages and RUNNING_RULE_MIN at least. The length, not
 * the place across: a document with mirrored margins sets its running rules further left on one
 * side of the spread than on the other. Result: per page, the indices of its running rules in
 * `rules[page]`.
 */
export function runningRules(rules: ReadonlyArray<readonly Box[]>, tol: number): Set<number>[] {
  const all = rules.flatMap((list, page) => list.map((r, k) => ({ r, page, k })));
  all.sort((a, b) => a.r.y0 - b.r.y0);
  const need = Math.max(RUNNING_RULE_MIN, RUNNING_RULE_SHARE * rules.length);
  const out = rules.map(() => new Set<number>());
  const length = (r: Box) => r.x1 - r.x0;
  let lo = 0;
  for (const a of all) {
    while (all[lo].r.y0 < a.r.y0 - tol) lo++;
    const pages = new Set<number>();
    for (let i = lo; i < all.length && all[i].r.y0 <= a.r.y0 + tol; i++) {
      const b = all[i].r;
      if (Math.abs(length(b) - length(a.r)) <= tol) pages.add(all[i].page);
    }
    if (pages.size >= need) out[a.page].add(a.k);
  }
  return out;
}

/** A frame of rules across: two or more horizontal rules of one span, top to bottom. */
export interface RuleFrame {
  box: Box;
  /** Its rules, top down: the first and the last are its edges. */
  rules: Box[];
}

/**
 * Frames of the horizontal rules of a page (stage A): rules of one span (within
 * `tol` at both ends), none of them running (`running`, indices into `rules`), two or more.
 */
export function ruleFrames(
  rules: readonly Box[],
  running: ReadonlySet<number>,
  tol: number,
): RuleFrame[] {
  const free = rules.filter((_, k) => !running.has(k)).sort((a, b) => a.y0 - b.y0);
  const groups: Box[][] = [];
  for (const r of free) {
    const g = groups.find(
      (list) => Math.abs(list[0].x0 - r.x0) <= tol && Math.abs(list[0].x1 - r.x1) <= tol,
    );
    if (g) g.push(r);
    else groups.push([r]);
  }
  return groups
    .filter((g) => g.length >= 2 && g[g.length - 1].y0 - g[0].y0 > tol)
    .map((g) => ({
      box: {
        x0: Math.min(...g.map((r) => r.x0)),
        x1: Math.max(...g.map((r) => r.x1)),
        y0: g[0].y0,
        y1: g[g.length - 1].y1,
      },
      rules: g,
    }));
}

/** A `Table` element of a tagged PDF on one page, vetted. */
export interface TagTable {
  table: number;
  box: Box;
  words: Word[];
}

/** The `TR`s of tagged words that hold two cells side by side. */
function sideBySideRows(words: readonly Word[]): number {
  const rows = new Map<number, Map<number, { x0: number; x1: number }>>();
  for (const w of words) {
    const r = w.tag?.row ?? 0;
    const c = w.tag?.block ?? 0;
    if (r === 0 || c === 0) continue;
    const cells = rows.get(r) ?? new Map<number, { x0: number; x1: number }>();
    const box = cells.get(c);
    cells.set(
      c,
      box ? { x0: Math.min(box.x0, w.x0), x1: Math.max(box.x1, w.x1) } : { x0: w.x0, x1: w.x1 },
    );
    rows.set(r, cells);
  }
  return [...rows.values()].filter((cells) => {
    const spans = [...cells.values()].sort((a, b) => a.x0 - b.x0);
    return spans.some((s, i) => i > 0 && s.x0 >= spans[i - 1].x1);
  }).length;
}

/**
 * The tables of a tagged page (stage A): the words of one `Table` element, when at
 * least TAG_ROWS of its rows hold two cells side by side and at most INTRUDERS of the words in
 * its box (the extent of its rows' words) belong to something else (layout boxes tagged as tables
 * fail: T12).
 */
export function tagTables(words: readonly Word[]): TagTable[] {
  const byTable = new Map<number, Word[]>();
  for (const w of words) {
    const id = w.tag?.table ?? 0;
    if (id === 0) continue;
    const list = byTable.get(id);
    if (list) list.push(w);
    else byTable.set(id, [w]);
  }
  const out: TagTable[] = [];
  for (const [table, list] of byTable) {
    if (sideBySideRows(list) < TAG_ROWS) continue;
    // The table is its rows: words of the element in no `TR` (a caption or a note tagged inside
    // the table) stand outside its box.
    const rows = list.filter((w) => w.tag?.row);
    const inRows = rows.length > 0 ? rows : list;
    const box = {
      x0: Math.min(...inRows.map((w) => w.x0)),
      x1: Math.max(...inRows.map((w) => w.x1)),
      y0: Math.min(...inRows.map(wordTop)),
      y1: Math.max(...inRows.map(wordBottom)),
    };
    const own = new Set(list);
    const intruders = words.filter((w) => {
      if (own.has(w)) return false;
      const y = (wordTop(w) + wordBottom(w)) / 2;
      const x = centreX(w);
      return x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1;
    }).length;
    if (intruders > INTRUDERS * list.length) continue;
    out.push({ table, box, words: list });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * latticeOf
 * ------------------------------------------------------------------ */

/** What a finder hands to `latticeOf`. */
export interface LatticeInput {
  /** The zone's box. */
  box: Box;
  /** Its lines of text, top down. */
  lines: readonly RegionLine[];
  /** The rules in it, its edges included, as boxes of no thickness. */
  hRules: readonly Box[];
  vRules: readonly Box[];
  /** The boxes of shading in it (fills not near white): their sides are walls too. */
  shades?: readonly Box[];
  found: Decision<ZoneEvidence>;
  /** Its words carry the tags of one vetted `Table` element: rows and cells come from them. */
  tagged?: boolean;
  /** The text was recognised by OCR: positions are looser. */
  recognized?: boolean;
  /** The fill colour behind a box, "" for none. */
  shadeOf?: (box: Box) => string;
  /** The Table element, 0 without. */
  tag?: number;
  /**
   * The lattice `findGrids` drew: its edges and its cells, spanning where a wall is not drawn.
   * Taken as it is when its rows are ruled (`rowsOf`) and it has a rule between columns.
   */
  grid?: {
    xs: readonly number[];
    ys: readonly number[];
    cells: ReadonlyArray<{ row: number; col: number; rowSpan: number; colSpan: number }>;
  };
  /**
   * The column edges of the table this zone continues, and where they came from; `page` when that
   * table stands on the page before.
   */
  carried?: { xs: readonly number[]; source: AxisSource; page?: boolean };
}

const decided = <T>(value: T, evidence: Evidence[] = []): Decision<T> => ({ value, evidence });

/**
 * A box a finder handed to `latticeOf` that holds no table, with the tests that said so: the
 * trace keeps them, so that a dump can say why a box is no table.
 */
export interface RejectedBox {
  /** Stage A (before segmentation), B (a region's strips) or a carried claim. */
  stage: "A" | "B" | "carried";
  box: Box;
  found: ZoneEvidence;
  evidence: readonly Evidence[];
  /** Stage B: the strips of the group refused. */
  strips?: readonly TableStrip[];
}

/** Where a finder tells of a box that holds no table. */
export type Rejects = (box: RejectedBox) => void;

/** A zone of two columns that `twoColumns` reads as a list or a leader list, for the trace. */
function readAcross(
  stage: RejectedBox["stage"],
  found: ZoneEvidence,
  zone: TableZone,
  kind: "list" | "leaders",
): RejectedBox {
  const shape = `${zone.ys.length - 1}×${zone.xs.length - 1}`;
  return {
    stage,
    box: zone.box,
    found,
    evidence: [
      ...zone.found.evidence,
      test(`two columns read as ${kind} (${shape})`, 0, 1, "count", false),
    ],
  };
}

/** The zone of `input`, or null with the box and its tests told to `rejected`. */
function zoneOrRefusal(
  input: LatticeInput,
  stage: RejectedBox["stage"],
  rejected: Rejects | undefined,
): TableZone | null {
  const d = latticeDecision(input);
  if (d.value === null)
    rejected?.({ stage, box: input.box, found: input.found.value, evidence: d.evidence });
  return d.value;
}

/** The words of a line that are no leader dots. */
const inkWords = (l: RegionLine) => l.words.filter((w) => !LEADER_RE.test(w.text));

/**
 * The ink of a word as runs of glyphs, split where two glyphs stand `gap` or more apart: a word
 * set letter-spaced across a table (`* * * * * * *`) is no ink over the strips between its letters.
 */
function inkRuns(w: Word, gap: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const g of w.glyphs) {
    const a = g.x;
    const b = g.x + g.w;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return [[w.x0, w.x1]];
    const last = out[out.length - 1];
    if (last && a - last[1] < gap) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out.length ? out : [[w.x0, w.x1]];
}

/**
 * A drawn wall of a zone: its vertical rules at one x (within the zone's tolerance), or the
 * vertical edges of its shading there, with the heights they run over.
 */
interface Wall {
  x: number;
  spans: Array<[number, number]>;
  /** A rule; else an edge of shading. */
  rule: boolean;
}

/** The walls of a zone: its vertical rules, and the vertical edges of its shading, by x. */
function wallsOf(input: LatticeInput, tol: number): Wall[] {
  const group = (pieces: Array<{ x: number; y0: number; y1: number }>, rule: boolean): Wall[] =>
    clusters(
      pieces.map((p) => p.x),
      tol,
    ).map((xs) => ({
      x: median(xs),
      spans: pieces
        .filter((p) => p.x >= xs[0] && p.x <= xs[xs.length - 1])
        .map((p): [number, number] => [p.y0, p.y1]),
      rule,
    }));
  return [
    ...group(
      input.vRules.map((r) => ({ x: (r.x0 + r.x1) / 2, y0: r.y0, y1: r.y1 })),
      true,
    ),
    ...group(
      (input.shades ?? []).flatMap((s) => [
        { x: s.x0, y0: s.y0, y1: s.y1 },
        { x: s.x1, y0: s.y0, y1: s.y1 },
      ]),
      false,
    ),
  ];
}

/** A line of a zone for the sweep across it: its ink as spans apart, left to right, and its height. */
interface SweepLine {
  spans: Array<[number, number]>;
  /** The middle of its height; NaN when not known (no wall stands beside it). */
  y: number;
}

/**
 * A column edge as a range, as pdf2docx draws the borders of a table without rules
 * (`pdf2docx/table/Border.py` at revision 3e1c2319, MIT: its rules, not its code; see
 * THIRD_PARTY_NOTICES.md): the white between the columns beside it, the place it takes in it, and
 * the wall that settled the place, if one did.
 */
interface EdgeRange {
  x: number;
  lo: number;
  hi: number;
  wall: Wall | null;
  /** The lines the wall stands beside. */
  beside: number;
}

/** How many of `lines` stand beside the wall: their height within a piece of it. */
const besideWall = (w: Wall, lines: readonly SweepLine[]) =>
  lines.filter((l) => w.spans.some(([y0, y1]) => l.y >= y0 && l.y <= y1)).length;

/**
 * The wall that stands in the white from `lo` to `hi` (WALL_SLACK either side) beside one of
 * `lines` at least: a rule before an edge of shading, as pdf2docx settles a border by a stroke
 * first and a fill second; then the wall beside more of the lines; then the one nearer the middle.
 */
function wallIn(
  walls: readonly Wall[],
  lo: number,
  hi: number,
  lines: readonly SweepLine[],
): { wall: Wall; beside: number } | null {
  let best: { wall: Wall; beside: number } | null = null;
  const mid = (lo + hi) / 2;
  for (const wall of walls) {
    if (wall.x < lo - WALL_SLACK || wall.x > hi + WALL_SLACK) continue;
    const beside = besideWall(wall, lines);
    if (beside === 0) continue;
    const better =
      !best ||
      (wall.rule && !best.wall.rule) ||
      (wall.rule === best.wall.rule &&
        (beside > best.beside ||
          (beside === best.beside && Math.abs(wall.x - mid) < Math.abs(best.wall.x - mid))));
    if (better) best = { wall, beside };
  }
  return best;
}

/** Column edges from vertical rules running `share` of the zone, one inside at least. */
function ruledColumns(
  input: LatticeInput,
  tol: number,
  share: number,
  em: number,
): number[] | null {
  const { box } = input;
  const at = ruledAt(input.vRules, "v", box.y0, box.y1, share, tol);
  const inside = at.filter((x) => x > box.x0 + tol && x < box.x1 - tol);
  if (inside.length === 0) return null;
  // A rule drawn over part of the zone is a wall where white space parts columns along it: an
  // edge of space that the rule settles, the rule beside TABLE_MIN_ROWS lines that bridge it (a
  // cell spanning two columns cuts it, irs-p15 p52).
  const partial = (spaceRanges(input, em, tol)?.edges ?? [])
    .filter((r) => r.wall?.rule && r.beside >= TABLE_MIN_ROWS)
    .map((r) => r.x)
    .filter(
      (x) => x > box.x0 + tol && x < box.x1 - tol && inside.every((e) => Math.abs(e - x) > tol),
    );
  return [box.x0, ...[...inside, ...partial].sort((a, b) => a - b), box.x1];
}

/**
 * Column edges from the cells of a tagged table: the strips that the cells of TAG_ROWS rows leave
 * free and at most SPAN_SHARE of the rows cross (`stripEdges`), each cell its words' extent. A row
 * of one cell spans whatever columns there are: it is no evidence for or against an edge (a
 * group row centred over the columns, crs-rl30959 p49).
 */
function taggedColumns(input: LatticeInput): number[] | null {
  const rows = new Map<number, Map<number, [number, number]>>();
  for (const l of input.lines)
    for (const w of l.words) {
      const r = w.tag?.row ?? 0;
      const c = w.tag?.block ?? 0;
      if (!r || !c || !w.tag?.table) continue;
      const cells = rows.get(r) ?? new Map<number, [number, number]>();
      const span = cells.get(c);
      cells.set(c, span ? [Math.min(span[0], w.x0), Math.max(span[1], w.x1)] : [w.x0, w.x1]);
      rows.set(r, cells);
    }
  const lines = [...rows.values()]
    .filter((cells) => cells.size >= 2)
    .map((cells) => ({ spans: merged([...cells.values()]), y: Number.NaN }));
  const edges = stripEdges(lines, 0, TAG_ROWS, TAG_ROWS);
  return edges.length ? [input.box.x0, ...edges.map((e) => e.x), input.box.x1] : null;
}

/** Intervals joined where they overlap, left to right. */
function merged(spans: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const s of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else out.push([s[0], s[1]]);
  }
  return out;
}

/**
 * The edges between columns of a set of lines, each line the union of its spans: a strip is an
 * interval at least `minWidth` wide (more than nothing when 0) that at least `minFree` lines leave
 * free and that parts two columns on the evidence of the lines that bridge it, with ink on both
 * sides and none in it: at least `minBridge` lines bridge it, and of
 * the lines that bridge or cross it at most SPAN_SHARE cross. A line with no ink on one side is no
 * evidence of an edge (the ragged end of a column). A wall in the strip beside `minBridge` of the
 * lines that bridge it stands for the free lines: a rule or an edge of shading parts the columns
 * where a note under the table crosses the strip (irs-p15 p32). Each run of x that no more than
 * SPAN_SHARE of all lines cross holds at most one strip, the widest part of it crossed by the
 * fewest lines. The edge is a range, the white between the columns (`recentred`), and its place
 * in it is the wall in it, or its middle (`settled`).
 */
function stripEdges(
  lines: readonly SweepLine[],
  minWidth: number,
  minFree: number,
  minBridge: number,
  walls: readonly Wall[] = [],
): EdgeRange[] {
  const used = lines.filter((l) => l.spans.length > 0);
  const n = used.length;
  if (n === 0) return [];
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const { spans: s } of used) {
    lo = Math.min(lo, s[0][0]);
    hi = Math.max(hi, s[s.length - 1][1]);
  }
  // The pieces of x between the ends of spans, with the number of lines over each, in one sweep
  // over the ends: the spans of a line are apart, so a line covers a piece whole or not at all.
  const ends: Array<[number, number]> = [];
  for (const { spans: s } of used) for (const [a, b] of s) ends.push([a, 1], [b, -1]);
  ends.sort((p, q) => p[0] - q[0]);
  const xs: number[] = [];
  const over: number[] = [];
  let depth = 0;
  for (let i = 0; i < ends.length; ) {
    const x = ends[i][0];
    for (; i < ends.length && ends[i][0] === x; i++) depth += ends[i][1];
    xs.push(x);
    over.push(depth);
  }
  const pieces = xs.slice(1).map((x1, i) => ({ x0: xs[i], x1, depth: over[i] }));
  const most = Math.floor(SPAN_SHARE * n);
  const crossing = (a: number, b: number) =>
    used.filter((l) => l.spans.some(([p, q]) => p < b && q > a)).length;
  const bridging = (a: number, b: number) =>
    used.filter(
      ({ spans: s }) =>
        !s.some(([p, q]) => p < b && q > a) && s[0][0] < a && s[s.length - 1][1] > b,
    );
  const wide = (w: number) => (minWidth > 0 ? w >= minWidth : w > 0);
  const strips: Array<[number, number]> = [];
  for (let i = 0; i < pieces.length; ) {
    if (pieces[i].depth > most) {
      i++;
      continue;
    }
    let j = i;
    while (j < pieces.length && pieces[j].depth <= most) j++;
    const run = pieces.slice(i, j);
    const atStart = i === 0;
    const atEnd = j === pieces.length;
    i = j;
    // A run at an end of the zone parts a column from the margin only when `minFree` lines ink
    // the part beyond the strip: a lone mark is no column. Fewer, `minBridge` at least, do when
    // their ink starts (or, at the right end, ends) at one x (`ALIGN_PT`): the entries of a stub
    // column over a head that leaves it empty, set flush as a column is (pdfplumber's alignment
    // edges, MIT, a second witness beside the white).
    const inked = (a: number, b: number) => {
      const over = used.filter(({ spans: s }) => s.some(([p, q]) => p < b && q > a));
      if (over.length >= minFree) return true;
      if (over.length < minBridge || minBridge < TABLE_MIN_ROWS) return false;
      const ends = over.map(({ spans: s }) => (a <= lo ? s[0][0] : s[s.length - 1][1]));
      return Math.max(...ends) - Math.min(...ends) <= ALIGN_PT;
    };
    for (let d = 0; d <= most; d++) {
      let best: [number, number] | null = null;
      for (let k = 0; k < run.length; ) {
        if (run[k].depth > d) {
          k++;
          continue;
        }
        let m = k;
        while (m < run.length && run[m].depth <= d) m++;
        const a = run[k].x0;
        const b = run[m - 1].x1;
        const sides = (!atStart || inked(lo, a)) && (!atEnd || inked(b, hi));
        if (wide(b - a) && sides && (!best || b - a > best[1] - best[0])) best = [a, b];
        k = m;
      }
      if (!best) continue;
      const bridges = bridging(best[0], best[1]);
      const bridge = bridges.length;
      const cross = crossing(best[0], best[1]);
      const held = (wallIn(walls, best[0], best[1], bridges)?.beside ?? 0) >= minBridge;
      if (
        (n - cross >= minFree || held) &&
        bridge >= minBridge &&
        cross <= SPAN_SHARE * (bridge + cross)
      ) {
        strips.push(best);
        break;
      }
    }
  }
  return settled(recentred(strips, used), strips, walls, used);
}

/**
 * Each edge's range the gap between the text of the two columns beside it, as the full
 * lines show it (lines with ink in more than half of the columns, two at least) that do not cross
 * the middle of its strip. A line that crosses the strip (a group line, a spanning cell) is a
 * span, no evidence of where the edge lies: beside one, the narrowest part of the strip can be a
 * sliver next to a column. A gap whose middle falls outside the edges beside it leaves the strip
 * the range.
 */
function recentred(
  strips: ReadonlyArray<[number, number]>,
  lines: readonly SweepLine[],
): Array<[number, number]> {
  if (strips.length === 0) return [];
  const edges = strips.map(([a, b]) => (a + b) / 2);
  const slotOf = (x: number) => {
    let k = 0;
    while (k < edges.length && x >= edges[k]) k++;
    return k;
  };
  const full = lines.filter(({ spans: s }) => {
    const filled = new Set<number>();
    for (const [a, b] of s) for (let k = slotOf(a); k <= slotOf(b); k++) filled.add(k);
    return filled.size >= 2 && filled.size > (edges.length + 1) / 2;
  });
  return edges.map((e, i): [number, number] => {
    let left = Number.NEGATIVE_INFINITY;
    let right = Number.POSITIVE_INFINITY;
    for (const { spans: s } of full) {
      if (s.some(([a, b]) => a < e && b > e)) continue;
      for (const [a, b] of s) {
        if (b <= e) left = Math.max(left, b);
        else if (a >= e) right = Math.min(right, a);
      }
    }
    if (!Number.isFinite(left) || !Number.isFinite(right)) return strips[i];
    const mid = (left + right) / 2;
    const before = i > 0 ? edges[i - 1] : Number.NEGATIVE_INFINITY;
    const after = i + 1 < edges.length ? edges[i + 1] : Number.POSITIVE_INFINITY;
    return mid > before && mid < after ? [left, right] : strips[i];
  });
}

/**
 * The place of each edge in its range (pdf2docx `Borders.finalize`): the wall in the range or in
 * the strip it was found by (`wallIn`; a line with a word gap at the strip's middle can narrow
 * the range to that gap), else the middle of the range. A wall that would pass an edge beside it
 * leaves the middle.
 */
function settled(
  ranges: ReadonlyArray<[number, number]>,
  strips: ReadonlyArray<[number, number]>,
  walls: readonly Wall[],
  lines: readonly SweepLine[],
): EdgeRange[] {
  const mids = ranges.map(([a, b]) => (a + b) / 2);
  return ranges.map(([lo, hi], i) => {
    const found = wallIn(walls, Math.min(lo, strips[i][0]), Math.max(hi, strips[i][1]), lines);
    const before = i > 0 ? mids[i - 1] : Number.NEGATIVE_INFINITY;
    const after = i + 1 < mids.length ? mids[i + 1] : Number.POSITIVE_INFINITY;
    if (found && found.wall.x > before && found.wall.x < after)
      return { x: found.wall.x, lo, hi, wall: found.wall, beside: found.beside };
    return { x: mids[i], lo, hi, wall: null, beside: 0 };
  });
}

/**
 * The lines of a box grouped by height: a line whose ink overlaps the group's over half the
 * smaller height joins it. Cells of one row set on baselines a point or two apart (a line number
 * beside its entry, irs-p596 p7) are one line for the sweep: the row bridges the strip between
 * them, where each alone would touch one side only.
 */
function atOneHeight(lines: readonly RegionLine[]): RegionLine[][] {
  const out: Array<{ y0: number; y1: number; lines: RegionLine[] }> = [];
  for (const l of [...lines].sort((a, b) => a.y0 - b.y0 || a.y1 - b.y1)) {
    const last = out[out.length - 1];
    const shared = last ? Math.min(last.y1, l.y1) - Math.max(last.y0, l.y0) : 0;
    if (last && shared > Math.min(last.y1 - last.y0, l.y1 - l.y0) / 2) {
      last.lines.push(l);
      last.y0 = Math.min(last.y0, l.y0);
      last.y1 = Math.max(last.y1, l.y1);
    } else out.push({ y0: l.y0, y1: l.y1, lines: [l] });
  }
  return out.map((g) => g.lines);
}

/**
 * The column edges of white space as ranges: strips at least COL_STRIP_EM wide that
 * TABLE_MIN_LINES lines leave free, TABLE_MIN_ROWS lines bridge and at most SPAN_SHARE of the
 * lines that bridge or cross them cross (`stripEdges`), the lines at one height taken together
 * (`atOneHeight`), leader dots transparent, the white of one space between two words ink
 * (`oneSpace`: a word space is no strip); each edge settled by the zone's walls (`settled`).
 * Null when fewer than TABLE_MIN_LINES lines hold ink; else the edges and the lines swept.
 */
function spaceRanges(
  input: LatticeInput,
  em: number,
  tol: number,
): { edges: EdgeRange[]; lines: SweepLine[] } | null {
  const lines = atOneHeight(input.lines).map(
    (group): SweepLine => ({
      spans: merged([
        ...group.flatMap(inkWords).flatMap((w) => inkRuns(w, COL_STRIP_EM * em)),
        ...group.flatMap((l) => {
          const ws = [...inkWords(l)].sort((p, q) => p.x0 - q.x0);
          return ws
            .slice(1)
            .flatMap(
              (w, i): Array<[number, number]> => (oneSpace(ws[i], w) ? [[ws[i].x1, w.x0]] : []),
            );
        }),
      ]),
      y: (Math.min(...group.map((l) => l.y0)) + Math.max(...group.map((l) => l.y1))) / 2,
    }),
  );
  if (lines.filter((l) => l.spans.length > 0).length < TABLE_MIN_LINES) return null;
  // A strip is bridged by as many lines as the smallest table has rows: each full row bridges
  // every gutter of its table once.
  const walls = wallsOf(input, tol);
  return {
    edges: stripEdges(lines, COL_STRIP_EM * em, TABLE_MIN_LINES, TABLE_MIN_ROWS, walls),
    lines,
  };
}

/**
 * Column edges from white space (`spaceRanges`). A leader belongs to the cell it trails: an edge
 * in the leaders that no wall settled moves to the middle of the space between their ends and the
 * ink after them, when there is such space.
 */
function spacedColumns(input: LatticeInput, em: number, tol: number): number[] | null {
  const space = spaceRanges(input, em, tol);
  if (!space?.edges.length) return null;
  const ranges = space.edges;
  const edges = ranges.map((r) => r.x);
  const leaders = input.lines.flatMap((l) => l.words.filter((w) => LEADER_RE.test(w.text)));
  const ink = space.lines.flatMap((l) => l.spans);
  const moved = edges.map((x, i) => {
    const through = leaders.filter((w) => w.x0 < x && w.x1 > x);
    if (through.length === 0 || ranges[i].wall) return x;
    const end = Math.max(...through.map((w) => w.x1));
    const next = Math.min(
      i + 1 < edges.length ? edges[i + 1] : input.box.x1,
      ...ink.filter(([a]) => a >= x).map(([a]) => a),
    );
    return next > end ? (end + next) / 2 : x;
  });
  return [input.box.x0, ...moved, input.box.x1];
}

/** Ink that reaches less than this past an edge does not cross it, pt (as Z5 measures it). */
const INK_SLACK = 1e-6;

/** The column whose slot holds `x`. */
const columnOf = (xs: readonly number[], x: number) => {
  let k = 0;
  while (k < xs.length - 2 && x >= xs[k + 1]) k++;
  return k;
};

/** Edges inside the zone that cut the ink of WALL_CUT words or more go: their columns merge. */
function withoutCutWalls(
  xs: number[],
  lines: readonly RegionLine[],
  em: number,
  vRules: readonly Box[],
  tol: number,
): { xs: number[]; cut: number[] } {
  const words = lines.flatMap(inkWords).map((w) => ({
    runs: inkRuns(w, COL_STRIP_EM * em),
    y: (wordTop(w) + wordBottom(w)) / 2,
  }));
  // Only where the wall is drawn: a word of a cell spanning it stands where it is not.
  const drawnAt = (x: number, y: number) =>
    vRules.some((r) => Math.abs(r.x0 - x) <= tol && r.y0 <= y && r.y1 >= y);
  const cut = xs
    .slice(1, -1)
    .filter(
      (x) =>
        words.filter((w) => w.runs.some(([a, b]) => a < x && b > x) && drawnAt(x, w.y)).length >=
        WALL_CUT,
    );
  return { xs: xs.filter((x) => !cut.includes(x)), cut };
}

/** A line of the zone that fills more than half the columns, two at least: a row of values. */
const isFull = (l: RegionLine, xs: readonly number[]) => {
  const cols = new Set(inkWords(l).map((w) => columnOf(xs, centreX(w))));
  return cols.size >= 2 && cols.size > (xs.length - 1) / 2;
};

/**
 * The phrases of a line, left to right: its words closer than COL_STRIP_EM; a leader ends a phrase
 * and is none.
 */
function phrasesOf(l: RegionLine, em: number): Word[][] {
  const out: Word[][] = [];
  let phrase: Word[] = [];
  for (const w of [...l.words].sort((a, b) => a.x0 - b.x0)) {
    const last = phrase[phrase.length - 1];
    if (last && w.x0 - last.x1 >= COL_STRIP_EM * em) {
      out.push(phrase);
      phrase = [];
    }
    if (LEADER_RE.test(w.text)) {
      if (phrase.length) out.push(phrase);
      phrase = [];
    } else phrase.push(w);
  }
  if (phrase.length) out.push(phrase);
  return out;
}

/**
 * The columns a run of words covers: from the column its ink starts in to the one it ends in (a
 * letter-spaced word, a long label over a strip, spans the edges its ink passes).
 */
function columnsOf(words: readonly Word[], xs: readonly number[], em: number): [number, number] {
  const first = inkRuns(words[0], COL_STRIP_EM * em)[0];
  const runs = inkRuns(words[words.length - 1], COL_STRIP_EM * em);
  return [columnOf(xs, first[0] + INK_SLACK), columnOf(xs, runs[runs.length - 1][1] - INK_SLACK)];
}

/**
 * Rules under part of the zone (a `cmidrule`): a rule across no more than part of it that covers
 * more than half of each of two columns or more, with the columns it covers.
 */
function partRules(
  hRules: readonly Box[],
  box: Box,
  full: readonly number[],
  xs: readonly number[],
  tol: number,
): Array<{ y: number; cols: [number, number] }> {
  const out: Array<{ y: number; cols: [number, number] }> = [];
  for (const h of hRules) {
    if (h.y0 <= box.y0 + tol || h.y0 >= box.y1 - tol) continue;
    if (full.some((y) => Math.abs(y - h.y0) <= tol)) continue;
    const covered: number[] = [];
    for (let k = 0; k + 1 < xs.length; k++) {
      const over = Math.min(h.x1, xs[k + 1]) - Math.max(h.x0, xs[k]);
      if (over > (xs[k + 1] - xs[k]) / 2) covered.push(k);
    }
    if (covered.length < 2) continue;
    const a = covered[0];
    const b = covered[covered.length - 1];
    if (b - a + 1 === covered.length && b - a + 1 < xs.length - 1)
      out.push({ y: h.y0, cols: [a, b] });
  }
  return out;
}

/**
 * The head of a zone with rows by space, read bottom-up: the lines
 * above the first rule across the zone, over a body of TABLE_MIN_ROWS full lines. A line joins
 * the head row below it when each of its phrases stands inside one column, or inside the columns
 * of a phrase of the line below (a head cell over columns, wrapped); a phrase across other
 * columns, or a rule under part of the head between the two, opens a row above. Each head row
 * comes with the columns of the part rules right under it. With no rule there is no head band: a
 * line of values does not tell a head from body rows of text above it.
 */
function headBand(
  input: LatticeInput,
  bands: readonly RegionLine[][],
  rules: readonly number[],
  xs: readonly number[],
  em: number,
  tol: number,
): { rows: RegionLine[][]; under: Array<Array<[number, number]>> } | null {
  // A head stands over a body: TABLE_MIN_ROWS full lines below the rule. A rule with fewer
  // below it closes the body (a total, a last row set apart: gao-08-705 p17, the contents of
  // irs-p15 p1) and the band above it is no head.
  const body = bands.slice(1).reduce((n, b) => n + b.filter((l) => isFull(l, xs)).length, 0);
  if (rules.length === 0 || body < TABLE_MIN_ROWS) return null;
  const head = [...bands[0]].sort((a, b) => a.row.y - b.row.y);
  if (head.length < 2) return null;
  const parts = partRules(input.hRules, input.box, rules, xs, tol);
  // The part rules between a line and the row below, under a phrase of the line (a rule under
  // other columns leaves a cell beside it, one over both rows, alone: irs-p15 p46).
  const between = (
    above: RegionLine,
    cols: ReadonlyArray<[number, number]>,
    below: RegionLine[],
  ) => {
    const top = Math.min(...below.map((l) => l.y0));
    return parts.filter(
      (p) =>
        p.y >= above.y1 - tol &&
        p.y <= top + tol &&
        cols.some(([a, b]) => a <= p.cols[1] && b >= p.cols[0]),
    );
  };
  const rows: RegionLine[][] = [];
  const under: Array<Array<[number, number]>> = [];
  for (let i = head.length - 1; i >= 0; i--) {
    const l = head[i];
    const below = rows[0];
    const own = phrasesOf(l, em).map((p) => columnsOf(p, xs, em));
    const rulesUnder = below ? between(l, own, below) : [];
    // Each phrase inside one column, or inside the columns of a phrase right below it (the
    // next line of a head cell that spans them).
    const spans = below ? phrasesOf(below[0], em).map((p) => columnsOf(p, xs, em)) : [];
    const inOne = own.every(([a, b]) => a === b || spans.some(([c, d]) => c <= a && b <= d));
    if (below && inOne && rulesUnder.length === 0) below.unshift(l);
    else {
      rows.unshift([l]);
      under.unshift(rulesUnder.map((p) => p.cols));
    }
  }
  return { rows, under };
}

/** The `TR` most of a line's words belong to, 0 for none. */
function rowTag(l: RegionLine): number {
  const n = new Map<number, number>();
  for (const w of l.words) if (w.tag?.row) n.set(w.tag.row, (n.get(w.tag.row) ?? 0) + 1);
  let best = 0;
  for (const [r, k] of n) if (!best || k > (n.get(best) ?? 0)) best = r;
  return best;
}

/**
 * The rows of the zone: groups of its lines (top down), and the rule-drawn row edges inside it.
 * The rules cut the zone into bands; each band is a row unless the full lines that share a band
 * with other full lines are more than ROW_BODY of the full lines and TABLE_MIN_ROWS at least.
 * Otherwise each band is cut further (`splitBand`): by `TR` (tagged), else by the steps between
 * its lines, by regularity and by what the lines fill. `drawn` is the share of row
 * edges by space that cut a paragraph, when that share made the rows of a drawn lattice ruled
 * after all (`latticeOf`): the body band is a row of paragraphs, as drawn. With rows by space the
 * band above the first rule is the head, read bottom-up (`headBand`).
 */
function rowsOf(
  input: LatticeInput,
  xs: readonly number[],
  em: number,
  tol: number,
  share: number,
  given?: readonly number[],
  spanned: (band: number) => boolean = () => false,
  drawn?: number,
): {
  rows: RegionLine[][];
  rules: number[];
  source: AxisSource;
  evidence: Evidence[];
  /** Rows read as the head bottom-up, with the columns of the part rules under each. */
  head?: { rows: RegionLine[][]; under: Array<Array<[number, number]>> };
  /**
   * With rows by space: the rows as read line by line, no line taken into the row above as
   * wrapped text or as the next line of a cell (`splitBand` plain). The share of their edges that
   * cut a paragraph says whether the zone is running text.
   */
  plain?: RegionLine[][];
} {
  const { box, lines } = input;
  const rules = given
    ? [...given]
    : ruledAt(input.hRules, "h", box.x0, box.x1, share, tol).filter(
        (y) => y > box.y0 + tol && y < box.y1 - tol,
      );
  // A tagged table that no lattice draws: its rows are its `TR`s over the whole zone, whatever
  // rules it has (the rule under a stacked head made two bands of
  // crs-r41330 p24, two rows, and the table failed TABLE_MIN_ROWS). A line of no row (a note in
  // the table's box) goes with the row above.
  if (input.tagged && !input.grid && given === undefined) {
    const rows: RegionLine[][] = [];
    for (const l of [...lines].sort((a, b) => a.row.y - b.row.y)) {
      const last = rows[rows.length - 1];
      const tag = rowTag(l);
      if (last && (tag === 0 || tag === rowTag(last[last.length - 1]))) last.push(l);
      else rows.push([l]);
    }
    return {
      rows,
      rules,
      source: "tags",
      evidence: [test("rows by the tags' TR", rows.length, 1, "count", rows.length > 0)],
    };
  }
  const bandOf = (l: RegionLine) => {
    const mid = (l.y0 + l.y1) / 2;
    return rules.filter((y) => y < mid).length;
  };
  const bands: RegionLine[][] = Array.from({ length: rules.length + 1 }, () => []);
  for (const l of lines) bands[bandOf(l)].push(l);
  const fullIn = bands.map((b) => b.filter((l) => isFull(l, xs)).length);
  const full = fullIn.reduce((n, k) => n + k, 0);
  // The full lines that share a band with other full lines: rows no rule divides, in one body
  // band (T4) or in groups between the rules of a booktabs table. A band the columns' walls do
  // not run through (a drawn cell spans them) is a row as drawn.
  const body = fullIn.reduce((n, k, b) => n + (spanned(b) || k < 2 ? 0 : k), 0);
  // With no full line nothing speaks against the rules.
  const bodyShare = full ? body / full : 0;
  // A drawn lattice of one band is one row unless its lines make a body.
  const isRuled = rules.length > 0 || given !== undefined;
  const ruled =
    isRuled && (drawn !== undefined || !(body >= TABLE_MIN_ROWS && bodyShare > ROW_BODY));
  const evidence = [
    test(
      "rows ruled: full lines sharing a band",
      bodyShare,
      ROW_BODY,
      "ratio",
      drawn !== undefined || ruled,
    ),
  ];
  if (drawn !== undefined)
    evidence.push(
      test(
        "rows ruled: row edges by space cutting a paragraph",
        drawn,
        PROSE_CUT,
        "ratio",
        isRuled,
      ),
    );
  if (ruled) return { rows: bands.filter((b) => b.length > 0), rules, source: "rules", evidence };

  const spacing = rowSpacing(bands, em);
  const head = input.tagged ? null : headBand(input, bands, rules, xs, em, tol);
  const inHead = new Set(head?.rows.flat() ?? []);
  const rows: RegionLine[][] = head ? head.rows.map((r) => [...r]) : [];
  const plain: RegionLine[][] = head ? head.rows.map((r) => [...r]) : [];
  const how: BandReading = {
    xs,
    spacing,
    tagged: input.tagged === true,
    hRules: input.hRules,
    plain: false,
    drawn: input.grid !== undefined,
    ...wrapMeasures(lines, xs, em, tol),
  };
  for (const band of bands) {
    const own = band.filter((l) => !inHead.has(l));
    rows.push(...splitBand(own, how));
    plain.push(...splitBand(own, { ...how, plain: true }));
  }
  const source: AxisSource = input.tagged ? "tags" : "space";
  if (head) evidence.push(test("head rows read bottom-up", head.rows.length, 1, "count", true));
  evidence.push(...spacingEvidence(spacing, em));
  return { rows, rules, source, evidence, plain, ...(head ? { head } : {}) };
}

/** How far apart the lines of a zone's bands stand, as `splitBand` reads them. */
interface RowSpacing {
  /** The usual step between the lines of one band, and a second one (rows set further apart). */
  usual: { step: number; second: number | null };
  /** Between the two usual steps: a line within it of the line above is in its row; NaN without. */
  limit: number;
  /** The row step by regularity (`rowStep`), for bands no second step parts; NaN without steps. */
  row: number;
}

/**
 * The steps between the baselines of the lines of each band, top down. Lines side by side at one
 * height (a column set a point or two off the baseline of the others, a bullet off its item's:
 * apart across, each one's ink over half the smaller height of the first's) are one line, on the
 * baseline of the one with the most characters: else the step between them and the step from them
 * to the next line both count, and the usual step is neither. A line joins the first line of its
 * group, not the group's height, so lines staggered down a page of columns do not chain. Without
 * `join` each line stands alone.
 */
function bandSteps(bands: readonly RegionLine[][], join: boolean): number[] {
  const letters = (l: RegionLine) => inkWords(l).reduce((n, w) => n + [...w.text].length, 0);
  const steps: number[] = [];
  for (const band of bands) {
    const groups: RegionLine[][] = [];
    for (const l of band) {
      const g = groups[groups.length - 1];
      if (join && g && sideBySide(g[0], l) && g.every((m) => apartAcross(m, l))) g.push(l);
      else groups.push([l]);
    }
    const ys = groups.map((g) => g.reduce((a, b) => (letters(b) > letters(a) ? b : a)).row.y);
    for (let i = 1; i < ys.length; i++) {
      const dy = ys[i] - ys[i - 1];
      if (dy > 0) steps.push(dy);
    }
  }
  return steps;
}

/** Whether the ink of `a` and `b` shares over half the smaller of their heights. */
function sideBySide(a: RegionLine, b: RegionLine): boolean {
  const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return shared > Math.min(a.y1 - a.y0, b.y1 - b.y0) / 2;
}

/** Whether no word of `a` stands over a word of `b`. */
function apartAcross(a: RegionLine, b: RegionLine): boolean {
  return inkWords(a).every((v) => inkWords(b).every((w) => w.x1 <= v.x0 || w.x0 >= v.x1));
}

/**
 * The spacing of the lines of a zone's bands. Steps are measured between the lines of one band:
 * the step across a rule holds the rule's space (the groups of a booktabs table stand further
 * apart than its rows).
 */
function rowSpacing(bands: readonly RegionLine[][], em: number): RowSpacing {
  const stepsOf = (all: number[]) => {
    const usual = usualSteps(
      all,
      all.map(() => false),
      em,
    );
    const near = all.filter((s) => Math.abs(s - usual.step) <= (STEP_LIMIT - 1) * usual.step);
    return { all, usual, even: all.length ? near.length / all.length : 0 };
  };
  // Lines side by side read as one where that sets the lines in step (more of the steps keep to
  // the usual step so than line by line) and under SIDE_LINES of the steps line by line are the
  // white between lines side by side (under SUB_STEP of the step). Lines staggered down columns of
  // their own, each a little below the last, stand alone. So do lines whose steps line by line
  // already hold two usual steps: a line step and the white between the groups of one column,
  // which the lines of the column beside it would fill, or the steps of a head of lines set
  // tight.
  const each = stepsOf(bandSteps(bands, false));
  const grouped = each.usual.second !== null;
  const joined = grouped ? each : stepsOf(bandSteps(bands, true));
  const beside = each.all.filter((s) => s < SUB_STEP * joined.usual.step).length;
  const { all: steps, usual } =
    joined.even > each.even && beside < SIDE_LINES * each.all.length ? joined : each;
  const limit = usual.second !== null ? (usual.step + usual.second) / 2 : Number.NaN;
  return { usual, limit, row: rowStep(bands, steps, usual.step) };
}

function spacingEvidence(spacing: RowSpacing, em: number): Evidence[] {
  const { usual } = spacing;
  return [
    test("usual step", usual.step / em, SUB_STEP, "em", true),
    test(
      "second step",
      usual.second !== null ? usual.second / em : 0,
      0,
      "em",
      usual.second !== null,
    ),
    ...(usual.second === null && Number.isFinite(spacing.row)
      ? [test("row step by regularity", spacing.row / em, ROW_STEP_SHARE, "em", true)]
      : []),
  ];
}

/**
 * The row step of lines that no second usual step parts into rows (after img2table's
 * `compute_row_ranges`, MIT, @ fba48730): of the candidate steps (the median step; the usual one;
 * the usual wider step, seen twice at least) the one whose rows are the most even in height
 * (1 − the deviation of the heights over the zone's height), a row starting where a step passes
 * ROW_STEP_SHARE of the candidate. A candidate other than the median must exceed the median
 * height of a line: a smaller one would part the lines of a row. NaN when no band has two lines.
 */
function rowStep(bands: readonly RegionLine[][], steps: readonly number[], usual: number): number {
  if (steps.length === 0) return Number.NaN;
  const all = bands.flat();
  const height = median(all.map((l) => l.y1 - l.y0));
  const wider = steps.filter((s) => s > STEP_LIMIT * usual);
  const candidates = [median([...steps]), usual, ...(wider.length >= 2 ? [median(wider)] : [])];
  const top = Math.min(...all.map((l) => l.y0));
  const span = Math.max(...all.map((l) => l.y1)) - top;
  let best = candidates[0];
  let bestScore = Number.NEGATIVE_INFINITY;
  candidates.forEach((c, i) => {
    if ((i > 0 && c <= height) || candidates.indexOf(c) < i) return;
    // The rows of each band at this step, each from the middle of the gap above it to the middle
    // of the gap below it (the band's own lines at its ends).
    const heights: number[] = [];
    for (const band of bands) {
      if (band.length === 0) continue;
      let start = band[0].y0;
      for (let k = 1; k <= band.length; k++) {
        if (k < band.length && band[k].row.y - band[k - 1].row.y <= ROW_STEP_SHARE * c) continue;
        const end = k < band.length ? (band[k - 1].y1 + band[k].y0) / 2 : band[k - 1].y1;
        heights.push(end - start);
        start = end;
      }
    }
    if (heights.length < 2 || span <= 0) return;
    const mean = heights.reduce((s, h) => s + h, 0) / heights.length;
    const sd = Math.sqrt(heights.reduce((s, h) => s + (h - mean) ** 2, 0) / heights.length);
    const score = 1 - sd / span;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  });
  return best;
}

/**
 * The lines of a band (top down) in rows, when no rule parts them. Tagged: by `TR`. Else lines
 * less than SUB_STEP of the usual step apart are read as one line (a raised sign, a script, a
 * symbol set off the baseline of its words), and it in one row; a line of fewer words than the
 * line above that stands nearer the line below goes with the line below (the top of a root
 * between two rows). With a second usual step the line within the step limit stays. With one
 * step: a row keyed by its first column goes on (`stubGoesOn`); a row of values (`isFull`)
 * starts a row; a line within ROW_STEP_SHARE of the row step by regularity stays; a line further
 * than STEP_LIMIT
 * of the usual step starts a row; else a line that goes on from the row as stacked values
 * (`stackedUnder`) or wrapped text (`wrapsUnder`) stays, and a line in one column other than the
 * first goes on in the row above (the aligned-row anchor of Camelot's hybrid parser, MIT: the
 * next line of a cell); else it starts a row. A line of one value in a column other than the
 * first stays as stacked values or by the anchor only where the anchor's guards let it (not
 * between rows of one line each), else only as wrapped text. Untagged, a rule drawn between a
 * line and the line above under part of the zone (a sum line over a total) starts a row whatever
 * the steps. Plain
 * (`how.plain`): line by line, only stacked values and rows keyed by their first column go on
 * (no step by regularity, no other wrapped text, no anchor).
 */
function splitBand(band: readonly RegionLine[], how: BandReading): RegionLine[][] {
  const { xs, spacing, tagged, hRules, tol } = how;
  const { usual, limit } = spacing;
  const groups: RegionLine[][] = [];
  const near = (a: RegionLine | undefined, b: RegionLine | undefined) =>
    a !== undefined &&
    b !== undefined &&
    !tagged &&
    b.row.y - a.row.y < SUB_STEP * usual.step &&
    !ruleBetween(a, b, hRules);
  band.forEach((l, i) => {
    const g = groups[groups.length - 1];
    const last = g?.[g.length - 1];
    // A sign between two lines goes with the nearer: the top of a root over the line below.
    const next = band[i + 1];
    const lower =
      g?.length === 1 &&
      near(l, next) &&
      next !== undefined &&
      last !== undefined &&
      next.row.y - l.row.y < l.row.y - last.row.y &&
      inkWords(l).length < inkWords(last).length;
    if (near(last, l) && !lower) g.push(l);
    else groups.push([l]);
  });
  const rows: RegionLine[][] = [];
  let cur: RegionLine[] = [];
  // The first line of the last group: the step by regularity is measured from it.
  let lead: RegionLine | undefined;
  // The lines of the row `cur`, a group of lines at one baseline counted once.
  let lines = 0;
  // The last group that fills the row (`isFull`): no row of values follows it. And the edges
  // the text of each column keeps in the full rows, where its values stand.
  let lastFull = -1;
  const keptEdges = new Map<number, Array<[number, number]>>();
  const spanIn = (l: RegionLine, k: number): [number, number] | null => {
    const ws = inkWords(l).filter((w) => columnOf(xs, centreX(w)) === k);
    return ws.length ? [Math.min(...ws.map((w) => w.x0)), Math.max(...ws.map((w) => w.x1))] : null;
  };
  groups.forEach((g, i) => {
    const l = g.length === 1 ? g[0] : joinLines(g);
    if (!isFull(l, xs)) return;
    lastFull = i;
    for (let k = 0; k + 1 < xs.length; k++) {
      const span = spanIn(l, k);
      if (span) keptEdges.set(k, [...(keptEdges.get(k) ?? []), span]);
    }
  });
  // A line in one column indented past a start that the column's values keep in two full rows or
  // more, and starting at none of them: the next line of a cell. Values centred or set on a
  // decimal mark, of unlike widths, keep no start, and none of them is indented.
  const indented = (l: RegionLine, k: number) => {
    const span = spanIn(l, k);
    const starts = (keptEdges.get(k) ?? []).map(([a]) => a);
    const kept = starts.filter((a) => starts.filter((b) => Math.abs(a - b) <= tol).length >= 2);
    return (
      span !== null &&
      kept.some((a) => span[0] > a + tol) &&
      !kept.some((a) => Math.abs(a - span[0]) <= tol)
    );
  };
  // Stubs that end in leader dots: the dots close a stub, on the line where its row's values
  // stand, and a stub's lines after its first are indented past its start (a hanging indent). In
  // a band of such stubs a stub without dots runs on to the indented lines under it, and a line of
  // the first column alone, without dots and not ending in a colon, opens the row whose dotted
  // line follows indented under it (a stub set at the foot of its row); both only when the stub's
  // line is full: the first word of the line under it would not fit in the room it leaves before
  // the stubs' edge, their dots included (the paragraph rule that `wrapsUnder` measures). A short
  // line over indented items is a group line, a row of its own.
  const asLine = (g: readonly RegionLine[]) => (g.length === 1 ? g[0] : joinLines(g));
  const firstCol = (m: RegionLine) => inkWords(m).filter((w) => columnOf(xs, centreX(w)) === 0);
  const startOf = (m: RegionLine) => Math.min(...firstCol(m).map((w) => w.x0));
  const leadered = (m: RegionLine) =>
    m.words.some((w) => LEADER_RE.test(w.text) && columnOf(xs, centreX(w)) === 0);
  const dotted = !tagged && groups.filter((g) => leadered(asLine(g))).length >= DOTTED_ROWS;
  const hangs = (above: RegionLine, l: RegionLine) =>
    firstCol(above).length > 0 &&
    firstCol(l).length > 0 &&
    startOf(l) > startOf(above) + tol &&
    l.row.y - above.row.y <= STEP_LIMIT * usual.step &&
    !ruleBetween(above, l, hRules);
  // The stubs' edge: the furthest their words reach, the leader dots too.
  const stubEdge = dotted
    ? Math.max(
        ...band.flatMap((m) =>
          m.words.filter((w) => columnOf(xs, centreX(w)) === 0).map((w) => w.x1),
        ),
      )
    : Number.NaN;
  const fullBefore = (m: RegionLine, next: RegionLine) => {
    const first = openingIn(next, xs, 0);
    const end = Math.max(...firstCol(m).map((w) => w.x1));
    return first !== undefined && stubEdge - end < firstUnit(first) + how.gap + tol;
  };
  const hangsUnder = (l: RegionLine) => {
    const stub = cur.filter((m) => firstCol(m).length > 0);
    return (
      dotted &&
      stub.length > 0 &&
      !stub.some(leadered) &&
      hangs(stub[0], l) &&
      fullBefore(stub[stub.length - 1], l)
    );
  };
  const stubHead = (gi: number) => {
    const m = asLine(groups[gi]);
    const below = groups[gi + 1];
    const ink = inkWords(m);
    return (
      dotted &&
      below !== undefined &&
      ink.length > 0 &&
      ink.every((w) => columnOf(xs, centreX(w)) === 0) &&
      !/:$/u.test(ink[ink.length - 1].text) &&
      !leadered(m) &&
      leadered(asLine(below)) &&
      hangs(groups[gi][groups[gi].length - 1], asLine(below)) &&
      fullBefore(m, asLine(below))
    );
  };
  let opened = false;
  for (const [gi, g] of groups.entries()) {
    const l = g.length === 1 ? g[0] : joinLines(g);
    const prev = cur[cur.length - 1];
    let same = false;
    const hung = prev !== undefined && hangsUnder(l);
    const head = !hung && stubHead(gi);
    // A line of one value in a column other than the first goes on in the row above as stacked
    // values or by the anchor only in a row that already runs over several lines, in a table of
    // rows of several lines (a row step by regularity past the usual step), in a band of a drawn
    // lattice, a row as drawn, under the last full row, indented in its column (`indented`) or as
    // an item of a list in its cell (a bullet or a dash opens it: the next item of a list the
    // cell opened, an agenda's points under a session); else only as wrapped text (`wrapsUnder`):
    // between rows of one line each, a value in one column a usual step down is a
    // row of one value, whether the value above it reaches its column's edge or not. A line of
    // words (not of figures) stacked under the line above it in its column goes on as wrapped text
    // when that line, of one word or more, leaves no room for its first word ("Headway" over
    // "Gloucestershire" in a narrow column, a run of Japanese): a cell's text wraps at its
    // column's edge, a column's values do not. Read line by line (`how.plain`), stacked values go
    // on as before.
    const valueCol = () => {
      const cols = new Set(inkWords(l).map((w) => columnOf(xs, centreX(w))));
      const [k] = cols;
      return cols.size === 1 && k !== 0 ? k : -1;
    };
    const anchored = (k: number) =>
      k > 0 &&
      (lines > 1 ||
        how.drawn ||
        gi > lastFull ||
        spacing.row > STEP_LIMIT * usual.step ||
        indented(l, k) ||
        itemMark(openingIn(l, xs, k)));
    if (prev) {
      const dy = g[0].row.y - prev.row.y;
      if (tagged) same = rowTag(l) !== 0 && rowTag(l) === rowTag(prev);
      else if (hung || opened) same = true;
      else if (head) same = false;
      else if (ruleBetween(prev, l, hRules)) same = false;
      else if (!Number.isNaN(limit)) same = dy <= limit;
      else if (dy <= STEP_LIMIT * usual.step && stubGoesOn(l, cur, how)) same = true;
      else if (isFull(l, xs)) same = false;
      else if (!how.plain && lead && g[0].row.y - lead.row.y <= ROW_STEP_SHARE * spacing.row)
        same = true;
      // Stacked values, wrapped text and the next line of a cell follow at the usual step.
      else if (dy > STEP_LIMIT * usual.step) same = false;
      else if (
        stackedUnder(l, cur, xs) &&
        (how.plain ||
          valueCol() < 0 ||
          anchored(valueCol()) ||
          (!inkWords(l).every((w) => FIGURE_RE.test(w.text)) && wrapsUnder(l, cur, how, false, 1)))
      )
        same = true;
      else if (how.plain) same = false;
      else if (wrapsUnder(l, cur, how)) same = true;
      // The anchor: the next line of a cell.
      else same = anchored(valueCol());
    }
    lead = g[0];
    opened = head;
    if (same) {
      cur.push(...g);
      lines++;
    } else {
      if (cur.length) rows.push(cur);
      cur = [...g];
      lines = 1;
    }
  }
  if (cur.length) rows.push(cur);
  return rows;
}

/**
 * Whether the line `l` goes on in the row `cur` of a table keyed by its first column: the zone
 * has three columns or more, the row's first line holds the first column and `l` leaves it empty,
 * and `l` goes on as wrapped text, or as the next item of a list, in each column it fills
 * (`wrapsUnder`). Cells of a few lines of
 * text side by side wrap together, and each of their lines fills most of the columns; the row
 * starts where its stub does. Read line by line too, where no rows are drawn: wrapped cells are
 * no rows of their own. A drawn lattice read line by line keeps each line: its rows by space that
 * cut its cells' text tell that its drawn rows are the rows.
 */
function stubGoesOn(l: RegionLine, cur: readonly RegionLine[], how: BandReading): boolean {
  const { xs } = how;
  if (xs.length < 4 || cur.length === 0 || (how.plain && how.drawn)) return false;
  const inFirst = (m: RegionLine) => inkWords(m).some((w) => columnOf(xs, centreX(w)) === 0);
  return inFirst(cur[0]) && !inFirst(l) && inkWords(l).length > 0 && wrapsUnder(l, cur, how, true);
}

/** Lines read as one: the words of all, the box round them, the row of the first. */
function joinLines(g: readonly RegionLine[]): RegionLine {
  return {
    ...g[0],
    x0: Math.min(...g.map((l) => l.x0)),
    x1: Math.max(...g.map((l) => l.x1)),
    y0: Math.min(...g.map((l) => l.y0)),
    y1: Math.max(...g.map((l) => l.y1)),
    words: g.flatMap((l) => l.words).sort((a, b) => a.x0 - b.x0),
  };
}

/**
 * Whether a rule runs between the lines `a` and `b` below it (under the descent of `a`, over the
 * top of `b`) under a word of either.
 */
function ruleBetween(a: RegionLine, b: RegionLine, hRules: readonly Box[]): boolean {
  const words = [...inkWords(a), ...inkWords(b)];
  return hRules.some(
    (r) =>
      r.y0 >= a.y1 &&
      r.y0 <= b.y0 &&
      words.some((w) => Math.min(r.x1, w.x1) - Math.max(r.x0, w.x0) > 0),
  );
}

/** What `splitBand` reads the lines of a band by. */
interface BandReading {
  xs: readonly number[];
  spacing: RowSpacing;
  tagged: boolean;
  hRules: readonly Box[];
  /** The text edge of each column: the furthest its words reach. */
  edges: number[];
  /** The white between two words of a phrase (`wordGap`), and the tolerance of the zone. */
  gap: number;
  tol: number;
  /** Line by line: no line goes on as wrapped text or as the next line of a cell. */
  plain: boolean;
  /** The bands are the rows of a drawn lattice. */
  drawn: boolean;
}

/** The text edges of the columns `xs` over `lines`, and their word gap, for `wrapsUnder`. */
function wrapMeasures(
  lines: readonly RegionLine[],
  xs: readonly number[],
  em: number,
  tol: number,
): Pick<BandReading, "edges" | "gap" | "tol"> {
  const edges = xs.slice(1).map(() => Number.NEGATIVE_INFINITY);
  for (const l of lines)
    for (const w of inkWords(l)) {
      const k = columnOf(xs, centreX(w));
      edges[k] = Math.max(edges[k], w.x1);
    }
  return { edges, gap: wordGap(lines, em), tol };
}

/**
 * Whether every word of the line `l` stands under text of its column in the row `cur` that
 * reaches the column's edge: the room left there is less than the word (values stacked in a cell).
 */
function stackedUnder(l: RegionLine, cur: readonly RegionLine[], xs: readonly number[]): boolean {
  return inkWords(l).every((w) => {
    const k = columnOf(xs, centreX(w));
    const above = cur.flatMap(inkWords).filter((v) => columnOf(xs, centreX(v)) === k);
    if (above.length === 0) return false;
    const end = Math.max(...above.map((v) => v.x1));
    return xs[k + 1] - end < w.x1 - w.x0;
  });
}

/** The first word of the line `m` in the column `k`, if any. */
function openingIn(m: RegionLine, xs: readonly number[], k: number): Word | undefined {
  let first: Word | undefined;
  for (const w of inkWords(m))
    if (columnOf(xs, centreX(w)) === k && (!first || w.x0 < first.x0)) first = w;
  return first;
}

/** A figure: digits with signs, marks or units that are no letters ("12.5", "-3", "4%", "(7)"). */
const FIGURE_RE = /^[^\p{L}]*\p{Nd}[^\p{L}]*$/u;

/** A word that opens a list item without a number: a bullet or a dash. */
const itemMark = (w: Word | undefined) =>
  w !== undefined && (BULLET_RE.test(w.text) || DASH_RE.test(w.text));

/**
 * Whether the line `l` goes on from the row `cur` as wrapped text in each column it fills: the
 * last line of `cur` with text in that column holds `least` words or more (two by default: a
 * value of one word does not wrap), and the first unit of the first word of `l` there
 * (`firstUnit`), a word gap and `tol` would not fit in the room that line leaves before the
 * column's text edge (the paragraph rule that `wrapsInto` measures). With `items`, a column whose
 * cell in `cur` opened with a bullet goes on whatever its line: the next item of the cell's list,
 * or the next line of its item.
 */
function wrapsUnder(
  l: RegionLine,
  cur: readonly RegionLine[],
  how: BandReading,
  items = false,
  least = 2,
): boolean {
  const { xs, edges, gap, tol } = how;
  const firsts = new Map<number, Word>();
  for (const w of inkWords(l)) {
    const k = columnOf(xs, centreX(w));
    const f = firsts.get(k);
    if (!f || w.x0 < f.x0) firsts.set(k, w);
  }
  return [...firsts].every(([k, w]) => {
    if (items) {
      // The next item of a list in its cell, or the next line of its item: the cell opened with a
      // bullet.
      const top = cur.find((m) => openingIn(m, xs, k));
      if (top !== undefined && BULLET_RE.test(openingIn(top, xs, k)?.text ?? "")) return true;
      if (BULLET_RE.test(w.text)) return false;
    }
    for (let i = cur.length - 1; i >= 0; i--) {
      const above = inkWords(cur[i]).filter((v) => columnOf(xs, centreX(v)) === k);
      if (above.length === 0) continue;
      const end = Math.max(...above.map((v) => v.x1));
      return above.length >= least && edges[k] - end < firstUnit(w) + gap + tol;
    }
    return false;
  });
}

/**
 * Whether the cells of a row fit the columns: two filled or more, each one column wide, and each
 * phrase of their lines inside its column (a line of running text across the zone fits none).
 */
function fitsColumns(
  cells: ReadonlyArray<Omit<Cell, "shade" | "head">>,
  xs: readonly number[],
  em: number,
): boolean {
  if (cells.length < 2 || cells.some((c) => c.colSpan !== 1)) return false;
  return cells.every((c) =>
    c.lines.every((l) =>
      phrasesOf(l, em).every((p) => {
        const [a, b] = columnsOf(p, xs, em);
        return a === c.col && b === c.col;
      }),
    ),
  );
}

/**
 * A line of values across columns (an aligned row): each of its phrases stands in one column, and
 * they fill two columns or more.
 */
function isAligned(l: RegionLine, xs: readonly number[], em: number): boolean {
  const cols = new Set<number>();
  for (const p of phrasesOf(l, em)) {
    const [a, b] = columnsOf(p, xs, em);
    if (a !== b) return false;
    cols.add(a);
  }
  return cols.size >= 2;
}

/**
 * The rows of a drawn lattice whose rules group its rows rather than part them: the band test the
 * other way. Camelot's hybrid parser (MIT) trusts a lattice's rows only when they number 0.55 to
 * 1.5 times the aligned rows (`isAligned`), tabula-java's `isTabular` (MIT) within 0.65 of them;
 * `rowsOf` tests one side (a band holding a body of full lines). Here the bands number fewer than
 * BAND_ROWS of the aligned rows, though a drawn cell spans the columns in each (an EIC table: four
 * lines of values in each band, one drawn cell over four columns): each band that holds two
 * aligned rows or more is cut into rows by space (`splitBand`), each slot of it a cell; the other
 * bands are rows as drawn, with their drawn cells, and those above the first band cut are the
 * head. Null when the rules part the rows.
 */
function groupedRows(
  input: LatticeInput,
  grid: NonNullable<LatticeInput["grid"]>,
  em: number,
  tol: number,
): { read: GroupedRows; plain: () => GroupedRows } | null {
  const { xs } = grid;
  const n = grid.ys.length - 1;
  const bands: RegionLine[][] = Array.from({ length: n }, () => []);
  for (const l of [...input.lines].sort((a, b) => a.row.y - b.row.y)) {
    const b = slotOf(grid.ys, (l.y0 + l.y1) / 2);
    if (b >= 0 && b < n) bands[b].push(l);
  }
  const aligned = bands.map((band) => band.filter((l) => isAligned(l, xs, em)).length);
  const total = aligned.reduce((s, k) => s + k, 0);
  if (total < TABLE_MIN_ROWS || n >= BAND_ROWS * total) return null;
  const cut = aligned.map((k) => k >= 2);
  const spacing = rowSpacing(
    bands.filter((_, b) => cut[b]),
    em,
  );
  const how = wrapMeasures(input.lines, xs, em, tol);
  const evidence = [
    test("rows ruled: bands over aligned rows", n / total, BAND_ROWS, "ratio", false),
    ...spacingEvidence(spacing, em),
  ];
  const split = (b: number, plain: boolean) =>
    splitBand(bands[b], {
      xs,
      spacing,
      tagged: false,
      hRules: input.hRules,
      ...how,
      plain,
      drawn: true,
    });
  const build = (splits: ReadonlyMap<number, RegionLine[][]>): GroupedRows => {
    const rows: RegionLine[][] = [];
    const ys = [grid.ys[0]];
    // The first row of each band, and past the last.
    const start: number[] = [];
    for (let b = 0; b < n; b++) {
      start.push(rows.length);
      // A band of no word goes into the row above (the first into the row below): the rows are
      // read by space, and a row of none would be neither drawn nor filled.
      if (!cut[b] && bands[b].length === 0) {
        if (rows.length > 0) ys[ys.length - 1] = grid.ys[b + 1];
        continue;
      }
      if (!cut[b]) {
        rows.push(bands[b]);
        ys.push(grid.ys[b + 1]);
        continue;
      }
      const box = { x0: input.box.x0, x1: input.box.x1, y0: grid.ys[b], y1: grid.ys[b + 1] };
      const edged = rowEdges(box, apart(splits.get(b) ?? []), [], tol);
      rows.push(...edged.rows);
      ys.push(...edged.ys.slice(1));
    }
    start.push(rows.length);
    // The drawn cells of the bands not cut; every slot of a band cut is a cell.
    const rects: Rect[] = [];
    const cols = xs.length - 1;
    const taken = new Set<number>();
    for (const c of grid.cells) {
      if (cut.slice(c.row, c.row + c.rowSpan).some(Boolean)) continue;
      const r: Rect = {
        r0: start[c.row],
        r1: start[c.row + c.rowSpan] - 1,
        c0: c.col,
        c1: c.col + c.colSpan - 1,
      };
      if (r.r1 < r.r0) continue;
      for (let i = r.r0; i <= r.r1; i++) for (let k = r.c0; k <= r.c1; k++) taken.add(i * cols + k);
      rects.push(r);
    }
    for (let i = 0; i < rows.length; i++)
      for (let k = 0; k < cols; k++)
        if (!taken.has(i * cols + k)) rects.push({ r0: i, r1: i, c0: k, c1: k });
    const first = cut.indexOf(true);
    return {
      rows,
      ys,
      cells: rectCells(rects, xs, ys, input.lines),
      head: first > 0 && start[first] < rows.length / 2 ? start[first] : 0,
      evidence,
    };
  };
  const splits = new Map<number, RegionLine[][]>();
  for (let b = 0; b < n; b++) if (cut[b]) splits.set(b, split(b, false));
  const read = build(splits);
  // Read line by line, a band is often split as it was: then the rows and cells are the same,
  // and so is the reading.
  const plain = () => {
    const again = new Map<number, RegionLine[][]>();
    for (const b of splits.keys()) again.set(b, split(b, true));
    const same = [...splits].every(([b, groups]) => sameGroups(groups, again.get(b) ?? []));
    return same ? read : build(again);
  };
  return { read, plain };
}

/** The rows of a drawn lattice as `groupedRows` reads them. */
interface GroupedRows {
  rows: RegionLine[][];
  ys: number[];
  cells: Array<Omit<Cell, "shade" | "head">>;
  head: number;
  evidence: Evidence[];
}

/** Two splits of a band into rows of the same lines in the same order. */
function sameGroups(a: readonly RegionLine[][], b: readonly RegionLine[][]): boolean {
  return (
    a.length === b.length &&
    a.every((g, i) => g.length === b[i].length && g.every((l, k) => l === b[i][k]))
  );
}

/** The rows with each joined to the row above while their words' centres interleave. */
function apart(rows: RegionLine[][]): RegionLine[][] {
  const centre = (w: Word) => (wordTop(w) + wordBottom(w)) / 2;
  const out: RegionLine[][] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    const high = Math.min(...row.flatMap((l) => l.words.map(centre)));
    if (last && Math.max(...last.flatMap((l) => l.words.map(centre))) >= high) last.push(...row);
    else out.push([...row]);
  }
  return out;
}

/**
 * The row edges between groups of lines (the rule between them, or the middle of the gap), with
 * the groups: a row whose edge would not lie below the edge above it is joined to the row above,
 * so that every row has height (Z6) and no edge is forced.
 */
function rowEdges(
  box: Box,
  given: RegionLine[][],
  rules: readonly number[],
  tol: number,
): { rows: RegionLine[][]; ys: number[] } {
  const rows = given.map((r) => [...r]);
  const centre = (w: Word) => (wordTop(w) + wordBottom(w)) / 2;
  for (;;) {
    const ys = [box.y0];
    let stuck = -1;
    for (let r = 1; r < rows.length && stuck < 0; r++) {
      const top = Math.min(...rows[r].map((l) => l.y0));
      const bottom = Math.max(...rows[r - 1].map((l) => l.y1));
      const rule = rules.find((y) => y >= bottom - tol && y <= top + tol);
      const mid = (Math.min(top, Math.max(bottom, ys[ys.length - 1])) + Math.max(top, bottom)) / 2;
      // Between the words' centres of the two rows, so that each word lies in its row (Z5).
      const low = Math.max(...rows[r - 1].flatMap((l) => l.words.map(centre)));
      const high = Math.min(...rows[r].flatMap((l) => l.words.map(centre)));
      const y =
        rule ?? (low < high ? Math.min(high - INK_SLACK, Math.max(low + INK_SLACK, mid)) : mid);
      if (y > ys[ys.length - 1]) ys.push(y);
      else stuck = r;
    }
    if (stuck < 0 && (box.y1 > ys[ys.length - 1] || rows.length === 1)) {
      ys.push(Math.max(box.y1, ys[ys.length - 1]));
      return { rows, ys };
    }
    const r = stuck < 0 ? rows.length - 1 : stuck;
    rows[r - 1].push(...rows[r]);
    rows.splice(r, 1);
  }
}

/**
 * The cells of each row: a word goes to the column its centre is in; a phrase (words closer than
 * COL_STRIP_EM) across an edge joins the columns it covers, as does a line of one phrase across
 * all columns. Columns of a row no phrase reaches are empty cells. A head cell alone over a rule
 * under part of the head (`under`, by row) spans the rule's columns.
 */
function cellsOf(
  rows: RegionLine[][],
  xs: readonly number[],
  ys: readonly number[],
  em: number,
  spans: boolean,
  under: ReadonlyArray<ReadonlyArray<[number, number]>> = [],
): Array<Omit<Cell, "shade" | "head">> {
  const cells: Array<Omit<Cell, "shade" | "head">> = [];
  const cols = xs.length - 1;
  rows.forEach((lines, r) => {
    const ranges: Array<[number, number]> = [];
    for (const l of lines)
      for (const phrase of phrasesOf(l, em)) {
        if (spans) ranges.push(columnsOf(phrase, xs, em));
        // Between drawn walls each word on its own: from where its ink starts to where it ends.
        else for (const w of phrase) ranges.push(columnsOf([w], xs, em));
      }
    // A head cell alone over a rule under part of the head spans the columns of the rule.
    for (const [a, b] of under[r] ?? []) {
      const over = ranges.filter(([p, q]) => p >= a && q <= b);
      if (over.length === 1) {
        over[0][0] = a;
        over[0][1] = b;
      }
    }
    ranges.sort((p, q) => p[0] - q[0]);
    const merged: Array<[number, number]> = [];
    for (const [a, b] of ranges) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    let c = 0;
    const push = (a: number, b: number) => {
      const box = { x0: xs[a], x1: xs[b + 1], y0: ys[r], y1: ys[r + 1] };
      const cellLines = lines
        .map((l) => {
          const words = l.words.filter((w) => {
            const k = columnOf(xs, centreX(w));
            return k >= a && k <= b;
          });
          return words.length ? lineOf(l.source, l.row, words) : null;
        })
        .filter((l): l is RegionLine => l !== null);
      cells.push({ row: r, col: a, rowSpan: 1, colSpan: b - a + 1, box, lines: cellLines });
    };
    for (const [a, b] of merged) {
      for (; c < a; c++) push(c, c);
      push(a, b);
      c = b + 1;
    }
    for (; c < cols; c++) push(c, c);
  });
  return cells;
}

/**
 * The cells of a lattice ruled both ways: slots joined where the wall between them is not drawn
 * (rules cover less than WALL_DRAWN of its side); a joined block is its bounding rectangle.
 */
function ruledCells(
  rows: RegionLine[][],
  xs: readonly number[],
  ys: readonly number[],
  input: LatticeInput,
  tol: number,
): Array<Omit<Cell, "shade" | "head">> {
  const R = ys.length - 1;
  const C = xs.length - 1;
  const parent = Array.from({ length: R * C }, (_, i) => i);
  const find = (i: number): number => {
    let k = i;
    while (parent[k] !== k) k = parent[k];
    parent[i] = k;
    return k;
  };
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  const drawn = (rules: readonly Box[], dir: "h" | "v", at: number, lo: number, hi: number) => {
    const pieces = rules
      .filter((r) => Math.abs((dir === "h" ? r.y0 : r.x0) - at) <= tol)
      .map((r): [number, number] => (dir === "h" ? [r.x0, r.x1] : [r.y0, r.y1]));
    return covered(pieces, lo, hi) >= WALL_DRAWN * (hi - lo);
  };
  for (let r = 0; r < R; r++)
    for (let c = 0; c < C; c++) {
      if (c + 1 < C && !drawn(input.vRules, "v", xs[c + 1], ys[r], ys[r + 1]))
        join(r * C + c, r * C + c + 1);
      if (r + 1 < R && !drawn(input.hRules, "h", ys[r + 1], xs[c], xs[c + 1]))
        join(r * C + c, (r + 1) * C + c);
    }
  // Blocks as rectangles: grow each block's bounds until no block overlaps another.
  const bounds = new Map<number, { r0: number; r1: number; c0: number; c1: number }>();
  for (let i = 0; i < R * C; i++) {
    const k = find(i);
    const r = Math.floor(i / C);
    const c = i % C;
    const b = bounds.get(k);
    if (!b) bounds.set(k, { r0: r, r1: r, c0: c, c1: c });
    else
      Object.assign(b, {
        r0: Math.min(b.r0, r),
        r1: Math.max(b.r1, r),
        c0: Math.min(b.c0, c),
        c1: Math.max(b.c1, c),
      });
  }
  let rects = [...bounds.values()];
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < rects.length && !again; i++)
      for (let j = i + 1; j < rects.length && !again; j++) {
        const a = rects[i];
        const b = rects[j];
        if (a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1) {
          rects[i] = {
            r0: Math.min(a.r0, b.r0),
            r1: Math.max(a.r1, b.r1),
            c0: Math.min(a.c0, b.c0),
            c1: Math.max(a.c1, b.c1),
          };
          rects = rects.filter((_, k) => k !== j);
          again = true;
        }
      }
  }
  return rectCells(rects, xs, ys, rows.flat());
}

/** A block of slots of a lattice: rows r0..r1 and columns c0..c1. */
interface Rect {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

/** The slot of `x` among the edges `xs` (binary search): -1 left of them, n past them. */
function slotOf(xs: readonly number[], x: number): number {
  if (x < xs[0]) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (x >= xs[mid + 1]) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The blocks with those beside each other joined where text runs across the wall between them:
 * WALL_CUT words of their rows cross it, or a phrase does, a word across the wall and more of
 * the phrase beyond it (a line of a worksheet runs over a column drawn below it). Else the wall
 * stands, and a word that runs past it and ends its phrase stays in the cell of its centre, an
 * overflow counted by Z5. Leaders are let through. Each word is put
 * in its row once, and only blocks that meet across a wall are tested.
 */
function joinCutWalls(
  rects: Rect[],
  xs: readonly number[],
  ys: readonly number[],
  lines: readonly RegionLine[],
): Rect[] {
  const cols = xs.length - 1;
  const em = lines.length ? median(lines.map((l) => l.row.size)) : 10;
  // cut[r * cols + c]: the words of row r that run across the wall left of column c, WALL_CUT
  // when a phrase runs on across it.
  const cut = new Uint16Array((ys.length - 1) * cols);
  for (const l of lines)
    for (const phrase of phrasesOf(l, em))
      for (const w of phrase) {
        const r = slotOf(ys, (wordTop(w) + wordBottom(w)) / 2);
        if (r < 0 || r >= ys.length - 1) continue;
        for (let c = 1; c < cols; c++) {
          const x = xs[c];
          if (!(w.x0 < x - INK_SLACK && w.x1 > x + INK_SLACK)) continue;
          const left = centreX(w) < x;
          const runsOn = phrase.some((v) => (left ? v.x0 >= x : v.x1 <= x));
          cut[r * cols + c] += runsOn ? WALL_CUT : 1;
        }
      }
  let out = rects.map((r) => ({ ...r }));
  const meets = (a: Rect, b: Rect) => a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;
  const across = (a: Rect, b: Rect) => {
    let n = 0;
    for (let r = Math.max(a.r0, b.r0); r <= Math.min(a.r1, b.r1); r++) n += cut[r * cols + b.c0];
    return n >= WALL_CUT;
  };
  for (let again = true; again; ) {
    again = false;
    const byLeft = new Map<number, Rect[]>();
    for (const b of out) {
      const list = byLeft.get(b.c0);
      if (list) list.push(b);
      else byLeft.set(b.c0, [b]);
    }
    for (const a of out) {
      // b to the right of a, their rows overlapping, a word of those rows across the wall.
      const b = (byLeft.get(a.c1 + 1) ?? []).find(
        (x) => x.r0 <= a.r1 && a.r0 <= x.r1 && across(a, x),
      );
      if (!b) continue;
      // The joined cell is the rectangle round both and every block it meets.
      let u: Rect = { r0: Math.min(a.r0, b.r0), r1: Math.max(a.r1, b.r1), c0: a.c0, c1: b.c1 };
      for (let grew = true; grew; ) {
        grew = false;
        for (const c of out)
          if (meets(u, c) && (c.r0 < u.r0 || c.r1 > u.r1 || c.c0 < u.c0 || c.c1 > u.c1)) {
            u = {
              r0: Math.min(u.r0, c.r0),
              r1: Math.max(u.r1, c.r1),
              c0: Math.min(u.c0, c.c0),
              c1: Math.max(u.c1, c.c1),
            };
            grew = true;
          }
      }
      const v = u;
      out = [...out.filter((c) => !meets(v, c)), v];
      again = true;
      break;
    }
  }
  return out;
}

/** The cells of blocks of a lattice, each with the words whose centre lies in it. */
function rectCells(
  given: Rect[],
  xs: readonly number[],
  ys: readonly number[],
  lines: readonly RegionLine[],
): Array<Omit<Cell, "shade" | "head">> {
  const rects = [...joinCutWalls(given, xs, ys, lines)].sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);
  const cols = xs.length - 1;
  const owner = new Int32Array((ys.length - 1) * cols).fill(-1);
  for (const [k, b] of rects.entries())
    for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) owner[r * cols + c] = k;
  const cellLines: RegionLine[][] = rects.map(() => []);
  for (const l of lines) {
    const byOwner = new Map<number, Word[]>();
    for (const w of l.words) {
      const c = slotOf(xs, centreX(w));
      const r = slotOf(ys, (wordTop(w) + wordBottom(w)) / 2);
      if (c < 0 || c >= cols || r < 0 || r >= ys.length - 1) continue;
      const k = owner[r * cols + c];
      if (k >= 0) byOwner.set(k, [...(byOwner.get(k) ?? []), w]);
    }
    for (const [k, words] of byOwner) cellLines[k].push(lineOf(l.source, l.row, words));
  }
  return rects.map((b, k) => ({
    row: b.r0,
    col: b.c0,
    rowSpan: b.r1 - b.r0 + 1,
    colSpan: b.c1 - b.c0 + 1,
    box: { x0: xs[b.c0], x1: xs[b.c1 + 1], y0: ys[b.r0], y1: ys[b.r1 + 1] },
    lines: cellLines[k],
  }));
}

/** Share of the glyphs of `words` set bold. */
function boldShare(words: Word[]): number {
  let bold = 0;
  let all = 0;
  for (const w of words)
    for (const g of w.glyphs) {
      all += g.c.length;
      if (g.style.bold) bold += g.c.length;
    }
  return all ? bold / all : 0;
}

/**
 * The rows of the head: tagged header cells from the top (when the zone reads its tags); or the
 * rows above the first rule inside an axis of space; or a first row set bold over rows that are
 * not, unless `carried`: the part of a table carried to the next page opens with its head only
 * where it prints the head again (`_pdf-tables.ts`), and a bold first row there is a group line.
 */
function headOf(
  cells: ReadonlyArray<Omit<Cell, "shade" | "head">>,
  rows: number,
  rules: readonly number[],
  ys: readonly number[],
  rowsRuled: boolean,
  tags = false,
  carried = false,
): number {
  const wordsOfRow = (r: number) =>
    cells.filter((c) => c.row === r).flatMap((c) => c.lines.flatMap((l) => l.words));
  let tagged = 0;
  while (tags && tagged < rows - 1) {
    const w = wordsOfRow(tagged);
    if (!w.length || !w.every((x) => x.tag?.headerCell)) break;
    tagged++;
  }
  if (tagged) return tagged;
  if (!rowsRuled && rules.length) {
    const head = ys.findIndex((y) => Math.abs(y - rules[0]) < 1e-6);
    if (head > 0 && head < rows) return head;
  }
  if (carried) return 0;
  const bold = Array.from({ length: rows }, (_, r) => boldShare(wordsOfRow(r)));
  return rows > 1 && bold[0] > 0.95 && bold.slice(1).some((b) => b < 0.5) ? 1 : 0;
}

/**
 * Where the decimal mark of a cell's text stands: before the digits after the last `.` or `,` of
 * its last word, or at its end when it has none.
 */
export function decimalMark(words: readonly Word[]): number {
  const last = words[words.length - 1];
  const i = last.text.search(/[.,]\d+\D*$/u);
  if (i < 0) return last.x1;
  // A glyph can hold several characters (a ligature): the glyph whose text starts at the mark.
  let at = 0;
  for (const g of last.glyphs) {
    if (at >= i) return g.x;
    at += g.c.length;
  }
  return last.x1;
}

/** How the text of each column stands in its body cells. */
function alignsOf(
  cells: ReadonlyArray<Omit<Cell, "shade" | "head">>,
  cols: number,
  head: number,
  tol: number,
): ColumnAlign[] {
  return Array.from({ length: cols }, (_, k) => {
    const body = cells.filter(
      (c) => c.col === k && c.colSpan === 1 && c.row >= head && c.lines.length,
    );
    if (body.length < 2) return "left";
    const words = body.map((c) => c.lines.flatMap((l) => l.words));
    const agree = (xs: number[]) => {
      const m = median(xs);
      return xs.filter((x) => Math.abs(x - m) <= tol).length >= ALIGN_SHARE * xs.length;
    };
    const lefts = agree(words.map((w) => Math.min(...w.map((x) => x.x0))));
    const rights = agree(words.map((w) => Math.max(...w.map((x) => x.x1))));
    const centres = agree(
      words.map((w) => (Math.min(...w.map((x) => x.x0)) + Math.max(...w.map((x) => x.x1))) / 2),
    );
    const marks = words.map(decimalMark);
    if (rights && !lefts) return "right";
    if (centres && !lefts && !rights) return "center";
    if (agree(marks) && !lefts && !rights) return "decimal";
    return "left";
  });
}

/** The cells `findGrids` drew, a slot no cell covers a cell of its own. */
function gridCells(
  grid: NonNullable<LatticeInput["grid"]>,
  ys: readonly number[],
  lines: readonly RegionLine[],
): Array<Omit<Cell, "shade" | "head">> {
  const cols = grid.xs.length - 1;
  const rows = ys.length - 1;
  const taken = new Set<number>();
  const rects: Rect[] = grid.cells.map((c) => {
    for (let r = c.row; r < c.row + c.rowSpan; r++)
      for (let k = c.col; k < c.col + c.colSpan; k++) taken.add(r * cols + k);
    return { r0: c.row, r1: c.row + c.rowSpan - 1, c0: c.col, c1: c.col + c.colSpan - 1 };
  });
  for (let r = 0; r < rows; r++)
    for (let k = 0; k < cols; k++)
      if (!taken.has(r * cols + k)) rects.push({ r0: r, r1: r, c0: k, c1: k });
  return rectCells(rects, grid.xs, ys, lines);
}

/** The white between two words of a phrase in `lines`: their median gap under COL_STRIP_EM. */
function wordGap(lines: readonly RegionLine[], em: number): number {
  const gaps: number[] = [];
  for (const l of lines) {
    const ws = [...inkWords(l)].sort((p, q) => p.x0 - q.x0);
    for (let i = 1; i < ws.length; i++) {
      const g = ws[i].x0 - ws[i - 1].x1;
      if (g > 0 && g < COL_STRIP_EM * em) gaps.push(g);
    }
  }
  return gaps.length ? median(gaps) : 0;
}

/** A word of running text: two letters in a row. */
const WORD_RE = /\p{L}{2}/u;

/** A line that starts with a letter of a script without case (Han, Arabic, Hebrew, Thai, ...). */
const CASELESS_START = /^\p{Lo}/u;

/**
 * Whether the words `a` of a line (left to right) wrap into the line `b` (its words left to
 * right): `a` is running text of two words or more set as one phrase (a word holds two letters
 * running: a number, a sign or a lone letter of a formula is none), it is full by paragraph
 * rule 4 (the room it leaves before `edge`, the text edge of its column, is less than the first
 * unit of `b`, a word gap and `tol`), and `b` goes on: it starts in lower case. A capital or a
 * digit after a line that ends no sentence is no sign: a column of names or labels is set so
 * (`PROSE_CUT`); nor is a letter of a script without case (Han, Arabic, Hebrew, Thai), whose
 * lines this test cannot read: the cells of such text fill their columns (`textColumns`). With
 * `caseless`, where a reading of drawn rows is at stake and not a refusal, a line of such a
 * script goes on after a line that ends no sentence when it opens with no list marker; read in
 * its own order: a right-to-left line (Hebrew, Arabic) ends at its left, so the room it leaves is
 * measured there, before `start`, the furthest left its column's text starts, against the first
 * word of `b` as read (its rightmost). A
 * phrase has no gap of COL_STRIP_EM; or it is justified: a justified line stretches every gap the
 * same (within `tol`), and its wide gaps do not all lie over gaps of `b` as the white between
 * columns runs down a table. One word, a number or a value, does not wrap: whether a cell of one
 * word is full says nothing.
 */
function wrapsInto(
  a: readonly Word[],
  b: readonly Word[],
  edge: number,
  gap: number,
  tol: number,
  em: number,
  caseless = false,
  start = Number.NaN,
): boolean {
  const rtl = caseless && !Number.isNaN(start) && readsRtl([...a, ...b]);
  const first = rtl ? inReadingOrder(b)[0] : b[0];
  if (first === undefined) return false;
  const last = rtl ? inReadingOrder(a).at(-1) : a[a.length - 1];
  const goesOn =
    LOWER_START.test(first.text) ||
    (caseless &&
      CASELESS_START.test(first.text) &&
      !SENTENCE_END.test(last?.text ?? ".") &&
      !isMarker(first.text));
  if (!goesOn) return false;
  if (a.filter((w) => WORD_RE.test(w.text)).length < 2) return false;
  const wideGap = COL_STRIP_EM * em;
  const gaps = a.slice(1).map((w, i) => [a[i].x1, w.x0] as const);
  const wide = gaps.filter(([x0, x1]) => x1 - x0 >= wideGap);
  if (wide.length > 0) {
    const widths = gaps.map(([x0, x1]) => x1 - x0);
    if (Math.max(...widths) - Math.min(...widths) > tol) return false;
    const below = b.slice(1).map((w, i) => [b[i].x1, w.x0] as const);
    const down = ([x0, x1]: readonly [number, number]) =>
      below.some(([y0, y1]) => y1 - y0 >= wideGap && y0 < x1 && y1 > x0);
    if (wide.every(down)) return false;
  }
  const room = rtl ? a[0].x0 - start : edge - a[a.length - 1].x1;
  return room < firstUnit(first) + gap + tol;
}

/**
 * The row edges of the cells that cut through a paragraph: in some column the last line of the
 * cell above wraps into the first line of the cell below (`wrapsInto`), measured against the
 * text edge of that column (the furthest its cells' text reaches): `cut`. Read as a table keyed
 * by its first column (`keyed`), an edge where the first column opens the row below, under a row
 * that went on past its own first cell (`stubGoesOn`), is the next entry: its cells end there. A
 * drawn lattice has its own rows to read instead: there every cut counts, text without case too
 * (`wrapsInto`): drawn rows to read in place of rows by space are no refusal of a table.
 */
function proseCuts(
  cells: ReadonlyArray<Omit<Cell, "shade" | "head">>,
  rows: number,
  em: number,
  tol: number,
): { cut: number; keyed: number } {
  const sorted = (l: RegionLine) => [...inkWords(l)].sort((p, q) => p.x0 - q.x0);
  const key = (c: Pick<Cell, "col" | "colSpan">) => `${c.col}/${c.colSpan}`;
  const edges = new Map<string, number>();
  const starts = new Map<string, number>();
  for (const c of cells) {
    const k = key(c);
    for (const l of c.lines)
      for (const w of inkWords(l)) {
        edges.set(k, Math.max(edges.get(k) ?? w.x1, w.x1));
        starts.set(k, Math.min(starts.get(k) ?? w.x0, w.x0));
      }
  }
  const gap = wordGap(
    cells.flatMap((c) => c.lines),
    em,
  );
  const cols = new Set(cells.map((c) => c.col)).size;
  // The cells by their first row and by their last, in the order of `cells`.
  type Of = (typeof cells)[number];
  const byRow = new Map<number, Of[]>();
  const byEnd = new Map<number, Of[]>();
  const add = (m: Map<number, Of[]>, k: number, c: Of) => {
    const list = m.get(k);
    if (list) list.push(c);
    else m.set(k, [c]);
  };
  for (const c of cells) {
    add(byRow, c.row, c);
    add(byEnd, c.row + c.rowSpan - 1, c);
  }
  const NONE: Of[] = [];
  const filled = (c: Pick<Cell, "lines">) => c.lines.some((l) => inkWords(l).length > 0);
  const stub = (r: number) => (byRow.get(r) ?? NONE).find((c) => c.col === 0 && filled(c));
  const opens = (r: number) => {
    const own = stub(r);
    if (cols < 3 || !own || !stub(r + 1)) return false;
    return (byRow.get(r) ?? NONE).some((c) => c.lines.length > own.lines.length);
  };
  let cut = 0;
  let keyed = 0;
  const wrapsAt = (r: number, caseless: boolean) =>
    (byEnd.get(r) ?? NONE).some((a) => {
      if (a.lines.length === 0) return false;
      const b = (byRow.get(r + 1) ?? NONE).find((c) => c.col === a.col && c.lines.length > 0);
      if (!b) return false;
      const edge = edges.get(key(a));
      return (
        edge !== undefined &&
        wrapsInto(
          sorted(a.lines[a.lines.length - 1]),
          sorted(b.lines[0]),
          edge,
          gap,
          tol,
          em,
          caseless,
          starts.get(key(a)),
        )
      );
    });
  for (let r = 0; r + 1 < rows; r++) {
    if (wrapsAt(r, false)) {
      cut++;
      if (!opens(r)) keyed++;
    } else if (wrapsAt(r, true)) cut++;
  }
  return { cut, keyed };
}

/** The share of a table zone's row edges that cut through a paragraph (`proseCuts`). */
export function proseShare(zone: Pick<TableZone, "cells" | "ys">, recognized = false): number {
  const rows = zone.ys.length - 1;
  if (rows < 2) return 0;
  const sizes = zone.cells.flatMap((c) => c.lines.map((l) => l.row.size));
  const em = sizes.length ? median(sizes) : 10;
  const tol = (recognized ? TOL_X_RECOGNIZED_EM : TOL_X_EM) * em;
  return proseCuts(zone.cells, rows, em, tol).keyed / (rows - 1);
}

/**
 * The network connectivity of a table's cells (img2table, MIT, @ fba48730,
 * `tables/borderless/tables/filter/metrics/content.py`): the share of its filled cells whose row
 * and column each hold two filled cells or more. Text beside a stray word, or words scattered
 * over a figure, leave most cells alone in their row or column.
 */
export function connectivity(cells: ReadonlyArray<Pick<Cell, "row" | "col" | "lines">>): number {
  const filled = cells.filter((c) => c.lines.some((l) => inkWords(l).length > 0));
  if (filled.length === 0) return 0;
  const rows = new Map<number, number>();
  const cols = new Map<number, number>();
  for (const c of filled) {
    rows.set(c.row, (rows.get(c.row) ?? 0) + 1);
    cols.set(c.col, (cols.get(c.col) ?? 0) + 1);
  }
  const held = filled.filter((c) => (rows.get(c.row) ?? 0) >= 2 && (cols.get(c.col) ?? 0) >= 2);
  return held.length / filled.length;
}

/**
 * How much a table's cells read as text set in columns (img2table, MIT, @ fba48730,
 * `full_text_score` and its use in `tables/borderless/tables/filter/model.py`): the share of the
 * lines of its cells of one column that fill FULL_LINE of the column's text (from the furthest
 * left its words start to the furthest right they end), and the mean width of their phrases in
 * characters (the zone's mean width of a character). A paragraph cut into rows fills its column
 * line after line with long phrases, in any script and with no case or sentence end to read; the
 * cells of a table, values or labels or wrapped notes of a few words, do not.
 */
export function textColumns(
  cells: ReadonlyArray<Pick<Cell, "col" | "colSpan" | "lines">>,
  em: number,
): { full: number; item: number; lines: number } {
  const byCol = new Map<number, Word[][]>();
  for (const c of cells) {
    if (c.colSpan !== 1) continue;
    for (const l of c.lines) {
      const ws = inkWords(l);
      // A line led by a run of dashes or dots to its number is a contents entry, no running text.
      if (ws.some((w) => LEADER_RUN_RE.test(w.text))) continue;
      if (ws.length) byCol.set(c.col, [...(byCol.get(c.col) ?? []), ws]);
    }
  }
  let lines = 0;
  let full = 0;
  let width = 0;
  let chars = 0;
  const items: number[] = [];
  for (const ls of byCol.values()) {
    const all = ls.flat();
    const from = Math.min(...all.map((w) => w.x0));
    const span = Math.max(...all.map((w) => w.x1)) - from;
    for (const ws of ls) {
      lines++;
      const x0 = Math.min(...ws.map((w) => w.x0));
      const x1 = Math.max(...ws.map((w) => w.x1));
      if (span > 0 && x1 - x0 >= FULL_LINE * span) full++;
      const sorted = [...ws].sort((p, q) => p.x0 - q.x0);
      let start = sorted[0];
      let end = sorted[0];
      for (const w of sorted.slice(1)) {
        if (w.x0 - end.x1 >= COL_STRIP_EM * em) {
          items.push(end.x1 - start.x0);
          start = w;
        }
        end = w;
      }
      items.push(end.x1 - start.x0);
    }
    for (const w of all) {
      width += w.x1 - w.x0;
      chars += [...w.text].length;
    }
  }
  if (lines === 0 || chars === 0) return { full: 0, item: 0, lines: 0 };
  const char = width / chars;
  return {
    full: full / lines,
    item: items.reduce((s, x) => s + x, 0) / items.length / char,
    lines,
  };
}

/**
 * The number of a point or a line, its dot or bracket optional: "4.3.", "12)", "A.1.", "2.1",
 * "1.2.6", "(a)", "28".
 */
const POINT_RE = /^\(?(?:\d{1,3}|[A-Za-z])(?:\.\d{1,3})*[.)]?$/;
/** A roman number in one case, bare or with a dot or brackets: "iii", "IV.", "(ii)", "xii)". */
const ROMAN_POINT_RE =
  /^\(?(?:(?=[ivxlc])c{0,3}(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})|(?=[IVXLC])C{0,3}(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3}))[.)]?$/;
const pointMark = (t: string) =>
  isMarker(t) || POINT_RE.test(t) || ROMAN_RE.test(t) || ROMAN_POINT_RE.test(t);

/**
 * Whether a table's cells are text set in columns: every column is running text by
 * `textColumns`, each measured on its own (TEXT_LINES of its lines fill it, its phrases TEXT_ITEM
 * characters long on average). A column of entries beside text (terms, names, dates, ids) is no
 * running text, and the text beside it is the cells of a table: a glossary, a table of symbols
 * and meanings, a CV. A column of list marks, where the text's lines start (the first column, the
 * last read right to left), opens the lines of the text beside it: such a zone is measured whole,
 * the marks with the text, as img2table measures a block of text. A mark is a bullet, `o`, `a.`,
 * a number of a point or a line with its dot or bracket or without ("4.3.", "2.1", "1.2.6",
 * "(iv)", "iii", "12"), or one word of at most two characters; a cell of marks holds one, or
 * numbers of points or lines alone (line numbers run together: "25 26 27 28"). Every cell of the
 * column holds marks, but for its top one (the head or the lead line of the list). `full` and
 * `item` are those of the least textual column, or of the whole.
 */
export function textInColumns(
  cells: ReadonlyArray<Pick<Cell, "col" | "colSpan" | "lines">>,
  em: number,
): { text: boolean; full: number; item: number } {
  const own = cells.filter((c) => c.colSpan === 1 && c.lines.some((l) => inkWords(l).length > 0));
  const cols = [...new Set(own.map((c) => c.col))].sort((a, b) => a - b);
  const mark = (c: Pick<Cell, "lines">) => {
    const ws = c.lines.flatMap(inkWords);
    if (ws.length === 1) return pointMark(ws[0].text) || [...ws[0].text].length <= 2;
    return ws.length > 1 && ws.every((w) => pointMark(w.text));
  };
  const top = (c: Pick<Cell, "lines">) => Math.min(...c.lines.map((l) => l.row.y));
  // The column the lines start in: the last when most of the lines read right to left.
  const lines = own.flatMap((c) => c.lines).filter((l) => inkWords(l).length > 0);
  const rtl = lines.filter((l) => readsRtl(inkWords(l))).length * 2 > lines.length;
  const lead = rtl ? cols[cols.length - 1] : cols[0];
  const marked = own.filter((c) => c.col === lead).sort((a, b) => top(a) - top(b));
  const marks =
    cols.length >= 2 && marked.some(mark) && marked.every((c) => c === marked[0] || mark(c));
  const groups = marks ? [cols] : cols.map((k) => [k]);
  let text = false;
  let full = Number.POSITIVE_INFINITY;
  let item = Number.POSITIVE_INFINITY;
  for (const g of groups) {
    const m = textColumns(
      own.filter((c) => g.includes(c.col)),
      em,
    );
    if (m.lines === 0) continue;
    const running = m.full >= TEXT_LINES && m.item >= TEXT_ITEM;
    if (!running) return { text: false, full: m.full, item: m.item };
    text = true;
    full = Math.min(full, m.full);
    item = Math.min(item, m.item);
  }
  return text ? { text, full, item } : { text, full: 0, item: 0 };
}

/** How a box is read again: its drawn rows kept. */
interface Reading {
  /** The share of row edges by space that cut a paragraph, when that made the drawn rows stand. */
  drawn?: number;
}

/**
 * The table zone of a box: columns and rows each from their best evidence, the cells
 * on them, and the vetting; null when the box holds no table.
 */
export function latticeOf(input: LatticeInput): TableZone | null {
  return latticeDecision(input).value;
}

/**
 * The table zone of a box, or null, with the tests that decided it: the trace can say why a box
 * holds no table. The box is read once, and again at most once: a drawn lattice whose bands
 * read as bodies is cut into rows by space, and when those row edges cut paragraphs (PROSE_CUT)
 * the body bands are rows of paragraphs and the rows are the drawn ones.
 */
export function latticeDecision(input: LatticeInput): Decision<TableZone | null> {
  let reading: Reading = {};
  for (;;) {
    const r = readLattice(input, reading);
    if ("again" in r) reading = { ...reading, ...r.again };
    else return r;
  }
}

function readLattice(
  input: LatticeInput,
  reading: Reading,
): Decision<TableZone | null> | { again: Reading } {
  const { box, lines } = input;
  const { drawn } = reading;
  const sizes = lines.map((l) => l.row.size);
  const em = sizes.length ? median(sizes) : 10;
  const tol = (input.recognized ? TOL_X_RECOGNIZED_EM : TOL_X_EM) * em;
  const none = (evidence: Evidence[]) => ({ value: null, evidence });

  // Displayed formulas (the stage B hook): a box whose lines are formula lines by
  // PROSE_CUT or more holds no table, unless rules, tags or a drawn lattice make one (a ruled
  // table of formulas is a table).
  if (!input.grid && !input.tagged && input.hRules.length === 0 && input.vRules.length === 0) {
    const share = lines.length
      ? lines.filter((l) => lineMathOf(l).formula).length / lines.length
      : 0;
    if (share >= PROSE_CUT)
      return none([...input.found.evidence, test("mathematics", share, PROSE_CUT, "ratio", false)]);
  }

  // A lattice ruled both ways: every rule is an edge, as `findGrids` drew its cells; a rule that
  // runs across part of it ends at a cell spanning the rest (`ruledCells`). A drawn lattice of one
  // column with ruled rows is a table of one column when no evidence parts its text in columns.
  let xs: number[] | null = null;
  let colsFrom: AxisSource = "rules";
  let found: ReturnType<typeof rowsOf> | null = null;
  let oneColumnRows: ReturnType<typeof rowsOf> | null = null;
  const grid = input.grid;
  if (grid && grid.xs.length >= 2) {
    const rows = rowsOf(
      input,
      grid.xs,
      em,
      tol,
      0,
      grid.ys.slice(1, -1),
      (r) => grid.cells.some((c) => c.colSpan > 1 && c.row <= r && r < c.row + c.rowSpan),
      drawn,
    );
    if (rows.source === "rules" && grid.xs.length > 2) {
      xs = [...grid.xs];
      found = rows;
    } else if (rows.source === "rules" && rows.rows.length >= 2) oneColumnRows = rows;
  }
  if (!xs && input.carried) {
    xs = [...input.carried.xs];
    colsFrom = input.carried.source;
  }
  if (!xs) xs = ruledColumns(input, tol, AXIS_RULED, em);
  if (!xs && input.tagged) {
    xs = taggedColumns(input);
    colsFrom = "tags";
  }
  if (!xs) {
    xs = spacedColumns(input, em, tol);
    colsFrom = "space";
  }
  if (!xs && grid && oneColumnRows) {
    xs = [...grid.xs];
    colsFrom = "rules";
    found = oneColumnRows;
  }
  if (!xs) return none([...input.found.evidence, test("columns", 0, 2, "count", false)]);
  // Walls are drawn rules: an edge of space or tags runs where no word is.
  const walls =
    colsFrom === "rules"
      ? withoutCutWalls(xs, lines, em, input.vRules, tol)
      : { xs, cut: [] as number[] };
  xs = walls.xs;
  const oneColumn = xs.length === 2 && found !== null && grid !== undefined;
  const colsWhy = [
    test("columns", xs.length - 1, 2, "count", xs.length - 1 >= 2 || oneColumn),
    test("walls cutting words", walls.cut.length, WALL_CUT, "count", walls.cut.length === 0),
  ];
  if (xs.length - 1 < 2 && !oneColumn) return none([...input.found.evidence, ...colsWhy]);

  found ??= rowsOf(input, xs, em, tol, AXIS_RULED);
  const latticeRuled = colsFrom === "rules" && found.source === "rules";
  const asDrawn =
    latticeRuled && grid !== undefined && walls.cut.length === 0 && xs.length === grid.xs.length;
  // A drawn lattice whose rules group its rows: the grouping bands cut into rows by space.
  const bandings =
    asDrawn && grid !== undefined && drawn === undefined ? groupedRows(input, grid, em, tol) : null;
  const banded = bandings?.read ?? null;
  if (banded) found = { ...found, source: "space", evidence: banded.evidence };
  // Rows no edge can part (their words' centres interleave: a skewed scan) are one row.
  const grouped = found.source === "rules" || banded ? found.rows : apart(found.rows);
  if (grouped.length === 0)
    return none([...input.found.evidence, ...colsWhy, test("rows", 0, 1, "count", false)]);
  const edged = banded
    ? banded
    : found.source === "rules"
      ? {
          rows: grouped,
          ys: [box.y0, ...found.rules, box.y1].filter((y, i, a) => i === 0 || y > a[i - 1]),
        }
      : rowEdges(box, grouped, found.rules, tol);
  const { ys } = edged;
  const rowLines = edged.rows;
  // The head read bottom-up: its rows, and the part rules under each.
  const headLines = new Map<RegionLine, Array<[number, number]>>();
  found.head?.rows.forEach((r, i) => {
    for (const l of r) headLines.set(l, found.head?.under[i] ?? []);
  });
  const under = rowLines.map((r) => [...new Set(r.flatMap((l) => headLines.get(l) ?? []))]);
  // Rows by rules can be empty bands: each band is a row.
  const bands = () =>
    ys
      .slice(1)
      .map((_, r) =>
        lines.filter((l) => (l.y0 + l.y1) / 2 >= ys[r] && (l.y0 + l.y1) / 2 < ys[r + 1]),
      );
  const raw = banded
    ? banded.cells
    : asDrawn
      ? gridCells(grid, ys, lines)
      : latticeRuled
        ? ruledCells(bands(), xs, ys, input, tol)
        : found.source === "rules"
          ? cellsOf(bands(), xs, ys, em, colsFrom !== "rules")
          : cellsOf(rowLines, xs, ys, em, colsFrom !== "rules", under);
  const rows = ys.length - 1;
  const cols = xs.length - 1;
  const filled = raw.filter((c) => c.lines.length > 0);
  if (latticeRuled && raw.length === 1)
    return none([...input.found.evidence, test("cells", 1, 2, "count", false)]);
  if (filled.length === 0)
    return none([...input.found.evidence, test("filled cells", 0, 1, "count", false)]);

  // The rows by space as read line by line: no line taken into the row above as wrapped text or
  // as the next line of a cell. A table is vetted, and running text told, on them: the rows that
  // take such lines in make the text of a figure or a listing look as regular as a table.
  const lineByLine = (): { cells: typeof raw; rows: number } => {
    if (found?.source !== "space") return { cells: raw, rows };
    const p = banded && grid ? (bandings?.plain() ?? null) : null;
    if (p) return { cells: p.cells, rows: p.ys.length - 1 };
    if (banded || !found.plain) return { cells: raw, rows };
    const e = rowEdges(box, apart(found.plain), found.rules, tol);
    const u = e.rows.map((r) => [...new Set(r.flatMap((l) => headLines.get(l) ?? []))]);
    return {
      cells: cellsOf(e.rows, xs, e.ys, em, colsFrom !== "rules", u),
      rows: e.ys.length - 1,
    };
  };
  const plain = lineByLine();

  // Vetting: a table found by a frame or strips alone. A carried table is a guess about the page:
  // vetted as strips are. A `Table` element that passed `tagTables` is a table whatever its
  // number of rows.
  const vetted = input.found.value === "lattice" || input.found.value === "tags";
  const plainFilled = plain.cells.filter((c) => c.lines.length > 0);
  // The filled cells that start in each row, in their order.
  const filledIn = Array.from({ length: plain.rows }, (): typeof plainFilled => []);
  for (const c of plainFilled) filledIn[c.row]?.push(c);
  const perRow = filledIn.map((own) => own.length);
  const counts = new Map<number, number>();
  for (const n of perRow) counts.set(n, (counts.get(n) ?? 0) + 1);
  // The usual row: the number of filled cells most rows have (the larger on a tie).
  let usual = 0;
  let modal = 0;
  for (const [n, k] of counts)
    if (k > modal || (k === modal && n > usual)) {
      usual = n;
      modal = k;
    }
  const regular = modal / plain.rows;
  const byShape =
    input.found.value === "strips" ||
    input.found.value === "frame" ||
    input.found.value === "carried";
  const foundWhy = [
    ...input.found.evidence,
    test("rows", plain.rows, TABLE_MIN_ROWS, "count", vetted || plain.rows >= TABLE_MIN_ROWS),
  ];
  // A table between rules across (a frame) whose rows leave cells empty here and there is regular
  // in another way: its rows fit its columns, each phrase in one column, each row's entry stands
  // in the first column with its values beside it where they exist, and its filled cells hold
  // together in rows and columns (`connectivity`).
  if (byShape && regular < REGULAR && input.found.value === "frame") {
    const fit = filledIn.filter(
      (own) => own.some((c) => c.col === 0) && fitsColumns(own, xs, em),
    ).length;
    const joined = connectivity(plainFilled);
    foundWhy.push(
      test(
        "rows keyed by the first column that fit the columns",
        fit / plain.rows,
        KEYED_ROWS,
        "ratio",
        fit / plain.rows >= KEYED_ROWS,
      ),
      test("connectivity", joined, CONNECTED, "ratio", joined >= CONNECTED),
    );
  } else
    foundWhy.push(test("regular rows", regular, REGULAR, "ratio", !byShape || regular >= REGULAR));
  // Rows that are one cell across the columns use none of them: text beside a margin column.
  foundWhy.push(test("cells of the usual row", usual, 2, "count", !byShape || usual >= 2));
  // Text set in columns is no table, in any script (`textInColumns`).
  if (byShape) {
    const text = textInColumns(plainFilled, em);
    foundWhy.push(test("lines filling their column", text.full, TEXT_LINES, "ratio", !text.text));
  }
  // Running text is no table: row edges by space (not by rules, not by the tags' rows) that cut
  // its paragraphs (line numbers left the rows before: _pdf-line-numbers.ts).
  if (found.source === "space" && rows > 1) {
    const cuts = plain.rows > 1 ? proseCuts(plain.cells, plain.rows, em, tol) : null;
    const share = cuts ? cuts.keyed / (plain.rows - 1) : 0;
    // Rows by space that cut the paragraphs of a drawn lattice, read either way: its rows are
    // the drawn ones (a cell's wrapped text that the rows took in leaves its manual breaks cut).
    // The cells read line by line are often the cells read: their cuts are known then.
    const rawCuts = () =>
      cuts && plain.cells === raw && plain.rows === rows ? cuts : proseCuts(raw, rows, em, tol);
    const read =
      drawn === undefined && grid && grid.xs.length > 2
        ? Math.max(cuts ? cuts.cut / (plain.rows - 1) : 0, rawCuts().cut / (rows - 1))
        : 0;
    if (read >= PROSE_CUT && drawn === undefined && grid && grid.xs.length > 2)
      return { again: { drawn: read } };
    foundWhy.push(
      test("row edges cutting a paragraph", share, PROSE_CUT, "ratio", share < PROSE_CUT),
    );
  }
  if (foundWhy.some((e) => !e.pass)) return none([...colsWhy, ...foundWhy]);

  const headRows = banded
    ? banded.head
    : headOf(
        raw,
        rows,
        found.rules,
        ys,
        found.source === "rules",
        input.tagged,
        input.carried?.page === true,
      );
  const shade = input.shadeOf ?? (() => "");
  const cells: Cell[] = raw.map((c) => ({ ...c, shade: shade(c.box), head: c.row < headRows }));
  const zone: TableZone = {
    kind: "table",
    box,
    found: decided(input.found.value, foundWhy),
    xs,
    ys,
    cols: decided(colsFrom, colsWhy),
    rows: decided(found.source, found.evidence),
    cells,
    headRows,
    aligns: alignsOf(cells, cols, headRows, tol),
    border: null,
    notes: [],
    caption: null,
    tag: input.tag ?? 0,
    ...(input.carried?.page ? { continued: true } : {}),
  };
  return { value: zone, evidence: foundWhy };
}

/* ------------------------------------------------------------------ *
 * Labels and leaders
 * ------------------------------------------------------------------ */

/** A label column or a leader list holds its kind in this share of the rows. */
export const LABEL_SHARE = 0.9;
export const LEADER_SHARE = 0.9;

/** A line with a dot leader: a word of dots, a word ending in four, or four dots set apart. */
const hasLeader = (l: RegionLine) =>
  l.words.some((w) => LEADER_RE.test(w.text) || /\.{4,}$/u.test(w.text)) ||
  l.words.filter((w) => w.text === ".").length >= 4;

/** The text of a cell, its words joined. */
const cellText = (c: Pick<Cell, "lines">) =>
  c.lines.flatMap((l) => l.words.map((w) => w.text)).join(" ");

/**
 * What two columns of a zone of white strips are: a list (markers
 * in the first column, in LABEL_SHARE of its own cells and in as many rows as a table needs), a
 * leader list (the rows that reach the last column bound by dot leaders: a contents page), or a
 * table (a column of ordinals beside values). Line numbers left the rows before any zone was
 * found (_pdf-line-numbers.ts).
 */
export function twoColumns(zone: TableZone): "list" | "leaders" | "table" {
  // Markers in the first column's own cells: a row one cell across (a paragraph of a boxed panel)
  // or with nothing there (a heading over the items) is no row of the marker column.
  const own = zone.cells.filter((c) => c.col === 0 && c.colSpan === 1 && c.lines.length > 0);
  const markers = own.filter((c) => c.lines.length === 1 && isMarker(cellText(c))).length;
  if (markers >= TABLE_MIN_ROWS && markers >= LABEL_SHARE * own.length) return "list";
  // Leaders bind the rows that reach the last column; a heading of the list stays in the first.
  const last = zone.xs.length - 2;
  const reach = zone.ys
    .slice(1)
    .map((_, r) => zone.cells.filter((c) => c.row === r && c.lines.length > 0))
    .filter((cs) => cs.some((c) => c.col + c.colSpan - 1 === last));
  const leaders = reach.filter((cs) => cs.some((c) => c.lines.some(hasLeader))).length;
  if (reach.length > 0 && leaders >= LEADER_SHARE * reach.length) return "leaders";
  return "table";
}

/* ------------------------------------------------------------------ *
 * Stage A: the table zones of a page before segmentation
 * ------------------------------------------------------------------ */

/** Which evidence wins when two finders found one zone: the first in this list. */
const EVIDENCE_ORDER: readonly ZoneEvidence[] = ["lattice", "tags", "frame"];

interface Candidate {
  box: Box;
  found: ZoneEvidence[];
  hRules: Box[];
  vRules: Box[];
  tag: number;
  grid: Grid | null;
  /** The words of a tagged table. */
  words?: Word[];
}

/**
 * The shade of the first cell of a drawn lattice (in its order) that holds the centre of a box or
 * whose centre the box holds, "" when none does. Both tests need the two boxes to share a height
 * (the centre lies in both), so only the cells in the bands of height the box spans are tried, in
 * their order: what `grid.cells.find` gives. A lattice without shades gives "" at once.
 */
function shadeOfGrid(grid: Grid): (b: Box) => string {
  const cells = grid.cells;
  if (cells.every((c) => c.shade === "")) return () => "";
  const finite = (b: Box) =>
    [b.y0, b.y1].every((y) => Number.isFinite(y) && Math.abs(y) < BAND_COORD_MAX);
  const first = (b: Box) =>
    cells.find((cell) => centreInside(b, cell) || centreInside(cell, b))?.shade ?? "";
  if (cells.length < SHADE_BANDS_FROM || !cells.every(finite)) return first;
  const top = Math.min(...cells.map((c) => Math.min(c.y0, c.y1)));
  const bottom = Math.max(...cells.map((c) => Math.max(c.y0, c.y1)));
  // About one band a row of the lattice.
  const count = Math.max(1, grid.ys.length - 1);
  const height = (bottom - top) / count || 1;
  const band = (y: number) => Math.min(count - 1, Math.max(0, Math.floor((y - top) / height)));
  const bands: number[][] = Array.from({ length: count }, () => []);
  cells.forEach((c, k) => {
    const last = band(Math.max(c.y0, c.y1));
    for (let i = band(Math.min(c.y0, c.y1)); i <= last; i++) bands[i].push(k);
  });
  return (b: Box) => {
    if (!finite(b)) return first(b);
    const last = band(Math.max(b.y0, b.y1));
    let best = cells.length;
    for (let i = band(Math.min(b.y0, b.y1)); i <= last; i++)
      for (const k of bands[i])
        if (k < best && (centreInside(b, cells[k]) || centreInside(cells[k], b))) best = k;
    return best < cells.length ? cells[best].shade : "";
  };
}

/** Coordinates past this are left to a plain search (their centres could overflow). */
const BAND_COORD_MAX = 1e300;
/** Lattices of fewer cells are searched cell by cell. */
const SHADE_BANDS_FROM = 16;

/** The two boxes are one zone: the centre of the smaller lies inside the larger. */
function sameZone(a: Box, b: Box): boolean {
  const area = (x: Box) => (x.x1 - x.x0) * (x.y1 - x.y0);
  const [small, large] = area(a) <= area(b) ? [a, b] : [b, a];
  return centreInside(small, large);
}

const within = (r: Box, b: Box, tol: number) =>
  r.x0 >= b.x0 - tol && r.x1 <= b.x1 + tol && r.y0 >= b.y0 - tol && r.y1 <= b.y1 + tol;

/** The centre of a word's text lies inside `box`: the word is the zone's. */
export const inZone = (w: Word, box: Box) => {
  const x = centreX(w);
  const y = (wordTop(w) + wordBottom(w)) / 2;
  return x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1;
};

/** The rows of a page by height, for looking up the rows that meet a box (`linesIn`). */
export interface RowIndex {
  rows: Row[];
  /** The largest size of a row: a word's centre lies within one size of its baseline. */
  size: number;
}

export function rowIndex(rows: readonly Row[]): RowIndex {
  return {
    rows: [...rows].sort((a, b) => a.y - b.y),
    size: rows.reduce((m, r) => Math.max(m, r.size), 0),
  };
}

/** The rows of `index` with a baseline in [y0, y1], top down (binary search). */
function rowsBetween(index: RowIndex, y0: number, y1: number): Row[] {
  const { rows } = index;
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].y < y0) lo = mid + 1;
    else hi = mid;
  }
  const out: Row[] = [];
  for (let k = lo; k < rows.length && rows[k].y <= y1; k++) out.push(rows[k]);
  return out;
}

/** The lines of the rows inside `box`, top down: the words of each row whose centre is inside. */
function linesIn(index: RowIndex, box: Box): RegionLine[] {
  const out: RegionLine[] = [];
  for (const row of rowsBetween(index, box.y0 - index.size, box.y1 + index.size)) {
    const words = row.words.filter((w) => inZone(w, box));
    if (words.length === 0) continue;
    out.push(lineOf(row, words.length === row.words.length ? row : partOf(words), words));
  }
  return out.sort((a, b) => a.row.y - b.row.y || a.x0 - b.x0);
}

/**
 * Lines that run as text: at least two, and PROSE_CUT of the steps from one to the next are a
 * line wrapping into the next (`wrapsInto`, against the furthest their text reaches).
 */
export function runsAsText(lines: readonly RegionLine[], em: number, tol: number): boolean {
  if (lines.length < 2) return false;
  const sorted = lines.map((l) => [...inkWords(l)].sort((p, q) => p.x0 - q.x0));
  const edge = Math.max(...sorted.flatMap((ws) => ws.map((w) => w.x1)));
  const gap = wordGap(lines, em);
  let wraps = 0;
  for (let i = 1; i < sorted.length; i++)
    if (wrapsInto(sorted[i - 1], sorted[i], edge, gap, tol, em)) wraps++;
  return wraps >= PROSE_CUT * (lines.length - 1);
}

/**
 * A frame of rules cut where the band between two of its rules runs as text (`runsAsText`): two
 * tables of one span with a paragraph between them are two frames, and a letterhead rule over a
 * page of text with a rule at its foot is none. The parts of two rules or more are frames.
 */
function framesApart(frame: RuleFrame, index: RowIndex, em: number, tol: number): RuleFrame[] {
  const out: RuleFrame[] = [];
  let part: Box[] = [frame.rules[0]];
  const close = () => {
    if (part.length >= 2 && part[part.length - 1].y0 - part[0].y0 > tol)
      out.push({
        box: {
          x0: Math.min(...part.map((r) => r.x0)),
          x1: Math.max(...part.map((r) => r.x1)),
          y0: part[0].y0,
          y1: part[part.length - 1].y1,
        },
        rules: part,
      });
  };
  for (let i = 1; i < frame.rules.length; i++) {
    const band = {
      x0: frame.box.x0,
      x1: frame.box.x1,
      y0: frame.rules[i - 1].y1,
      y1: frame.rules[i].y0,
    };
    if (runsAsText(linesIn(index, band), em, tol)) {
      close();
      part = [frame.rules[i]];
    } else part.push(frame.rules[i]);
  }
  close();
  return out;
}

/** The `Table` element most of the words belong to, 0 for none. */
function tableTag(lines: readonly RegionLine[]): number {
  const n = new Map<number, number>();
  for (const l of lines)
    for (const w of l.words) if (w.tag?.table) n.set(w.tag.table, (n.get(w.tag.table) ?? 0) + 1);
  let best = 0;
  for (const [t, k] of n) if (!best || k > (n.get(best) ?? 0)) best = t;
  return best;
}

/**
 * A drawn lattice out to the rule that closes a row its walls left out: a total under its last
 * row, a head over its first. The row stands between the lattice's edge and a rule across it
 * from side to side (`rules`: pieces end to end, none of them the lattice's), no further from
 * the edge than the lattice's tallest row, and its lines stand in the lattice's columns: every
 * word of them inside the lattice, every phrase (`phrasesOf`) inside one column, words in two
 * columns or more (a title set across the walls, a note under the table, is none). The row's
 * cells take the columns of the drawn row beside it. A lattice of one row is a head and gains no
 * row here (`pageZones`, `headed`). The lattice as drawn when no such row is.
 */
export function closedGrid(g: Grid, rules: readonly Box[], index: RowIndex, tol: number): Grid {
  if (g.ys.length < 3) return g;
  let tallest = 0;
  for (let i = 1; i < g.ys.length; i++) tallest = Math.max(tallest, g.ys[i] - g.ys[i - 1]);
  const inner = g.xs.slice(1, -1);
  const columnOfX = (x: number) => g.xs.findIndex((e, k) => k > 0 && x < e) - 1;
  // The nearest rule across on a side, and the lines between it and the edge, when they make a row.
  const closing = (below: boolean): { y: number; pieces: Box[] } | null => {
    const near = rules
      .filter(
        (r) =>
          r.y1 - r.y0 <= tol &&
          r.x0 >= g.x0 - tol &&
          r.x1 <= g.x1 + tol &&
          (below
            ? r.y0 > g.y1 + tol && r.y0 - g.y1 <= tallest
            : r.y1 < g.y0 - tol && g.y0 - r.y1 <= tallest),
      )
      .sort((a, b) => (below ? a.y0 - b.y0 : b.y1 - a.y1));
    for (const r of near) {
      const y = (r.y0 + r.y1) / 2;
      const pieces = near
        .filter((s) => Math.abs((s.y0 + s.y1) / 2 - y) <= tol)
        .sort((a, b) => a.x0 - b.x0);
      if (pieces[0].x0 > g.x0 + tol) continue;
      let reach = pieces[0].x1;
      let gapped = false;
      for (const s of pieces.slice(1)) {
        if (s.x0 > reach + tol) gapped = true;
        reach = Math.max(reach, s.x1);
      }
      if (gapped || reach < g.x1 - tol) continue;
      // The nearest rule across ends the search, a row between or none.
      const band = below ? { ...g, y0: g.y1, y1: y } : { ...g, y0: y, y1: g.y0 };
      const lines = linesIn(index, band);
      if (lines.length === 0) return null;
      const words = lines.flatMap((l) => l.words);
      const whole = lines.every((l) => l.words.length === l.row.words.length);
      const em = median(lines.map((l) => l.row.size));
      const cut = lines
        .flatMap((l) => phrasesOf(l, em))
        .some((ph) => inner.some((x) => ph[0].x0 < x - tol && ph[ph.length - 1].x1 > x + tol));
      const cols = new Set(words.map((w) => columnOfX(centreX(w))));
      return whole && !cut && cols.size >= 2 ? { y, pieces } : null;
    }
    return null;
  };
  let out = g;
  const after = closing(true);
  if (after) {
    const last = out.ys.length - 2;
    const cells = out.cells
      .filter((c) => c.row + c.rowSpan - 1 === last)
      .map((c) => ({ ...c, row: last + 1, rowSpan: 1, y0: out.y1, y1: after.y, shade: "" }));
    out = {
      ...out,
      y1: after.y,
      ys: [...out.ys, after.y],
      cells: [...out.cells, ...cells],
      rules: { h: [...(out.rules?.h ?? []), ...after.pieces], v: [...(out.rules?.v ?? [])] },
    };
  }
  const before = closing(false);
  if (before) {
    const cells = out.cells
      .filter((c) => c.row === 0)
      .map((c) => ({ ...c, row: 0, rowSpan: 1, y0: before.y, y1: out.y0, shade: "" }));
    out = {
      ...out,
      y0: before.y,
      ys: [before.y, ...out.ys],
      cells: [...cells, ...out.cells.map((c) => ({ ...c, row: c.row + 1 }))],
      rules: { h: [...before.pieces, ...(out.rules?.h ?? [])], v: [...(out.rules?.v ?? [])] },
    };
  }
  return out;
}

/**
 * The table zones of a page that need no layout (stage A): its rule lattices
 * (`PageContent.lattices`), the vetted tables of its tags, and the frames of its rules across
 * that are not running rules (`running`, indices into `page.rules`), cut where text runs between
 * their rules. A zone two finders found is one zone, with the evidence of both; each goes to
 * `latticeOf`. Zones come back apart: one that overlaps a zone found before it is left out. The
 * box of a drawn lattice that holds text and no table goes to `frames`: a panel, not a table.
 * Asides are found after the zones, so no word is kept out of them here.
 */
export function pageZones(
  page: PageContent,
  running: ReadonlySet<number>,
  tags = true,
  frames: Box[] = [],
  rejected?: Rejects,
): TableZone[] {
  const em = page.metrics.em || 10;
  const tol = (page.recognized ? TOL_X_RECOGNIZED_EM : TOL_X_EM) * em;
  const words = page.rows.flatMap((r) => r.words);
  const index = rowIndex(page.rows);
  const candidates: Candidate[] = [];
  const add = (c: Candidate) => {
    const same = candidates.find((o) => sameZone(o.box, c.box));
    if (!same) {
      candidates.push(c);
      return;
    }
    // A lattice draws its table's box; the words of a tagged table beyond it are its notes,
    // unless they hold rows of cells side by side outside every lattice: then the drawn part is
    // the head of a table that goes on unruled, and the zone is the whole table. A table drawn as
    // lattices side by side is those lattices.
    const drawn = (w: Word) => (page.lattices ?? []).some((g) => inZone(w, boxOf(g)));
    const beyond =
      same.grid !== null &&
      c.words !== undefined &&
      sideBySideRows(c.words.filter((w) => !inZone(w, same.box) && !drawn(w))) >= TAG_ROWS;
    // A tagged table is its rows: a frame of rules around it and more (the page's rules, when one
    // page is converted and they are not known to run) does not widen it.
    const framed = same.found.includes("tags") && c.found.includes("frame");
    if ((!same.grid || beyond) && !framed)
      same.box = {
        x0: Math.min(same.box.x0, c.box.x0),
        x1: Math.max(same.box.x1, c.box.x1),
        y0: Math.min(same.box.y0, c.box.y0),
        y1: Math.max(same.box.y1, c.box.y1),
      };
    same.found.push(...c.found);
    same.hRules.push(...c.hRules.filter((r) => !same.hRules.includes(r)));
    same.vRules.push(...c.vRules.filter((r) => !same.vRules.includes(r)));
    same.tag ||= c.tag;
    same.words ??= c.words;
  };
  const freeRules = (box: Box) => ({
    h: page.rules.filter((r, k) => !running.has(k) && within(r, box, tol)),
    v: page.vrules.filter((r) => within(r, box, tol)),
  });
  const loose = page.rules.filter((_, k) => !running.has(k));
  for (const drawnGrid of page.lattices ?? []) {
    const g = closedGrid(drawnGrid, loose, index, tol);
    add({
      box: boxOf(g),
      found: ["lattice"],
      hRules: [...(g.rules?.h ?? [])],
      vRules: [...(g.rules?.v ?? [])],
      tag: 0,
      grid: g,
    });
  }
  for (const t of tags ? tagTables(words) : []) {
    const free = freeRules(t.box);
    add({
      box: t.box,
      found: ["tags"],
      hRules: free.h,
      vRules: free.v,
      tag: t.table,
      grid: null,
      words: t.words,
    });
  }
  for (const f of ruleFrames(page.rules, running, tol).flatMap((f) =>
    framesApart(f, index, em, tol),
  )) {
    // Its rules, and the rules under part of it (a `cmidrule` under a head, B6): a rule across
    // AXIS_RULED of it that is not the frame's is no row edge of it.
    const free = freeRules(f.box);
    const width = f.box.x1 - f.box.x0;
    const part = free.h.filter((r) => !f.rules.includes(r) && r.x1 - r.x0 < AXIS_RULED * width);
    add({
      box: f.box,
      found: ["frame"],
      hRules: [...f.rules, ...part],
      vRules: free.v,
      tag: 0,
      grid: null,
    });
  }

  // A drawn lattice of one row, found by nothing else, over lines that each fit its columns is the
  // head of a table that goes on unruled (ru-gov-60570 p2): the zone is the head and the lines
  // claimed under it (`claimLines`), on the head's walls, vetted as a carried table is.
  const headed = (c: Candidate, grid: Grid): TableZone | null => {
    if (c.found.length !== 1 || grid.ys.length !== 2 || grid.xs.length < 3) return null;
    const head = boxOf(grid);
    const end = Math.min(
      ...candidates
        .filter((o) => o !== c && o.box.y0 >= head.y1 && o.box.x0 < head.x1 && o.box.x1 > head.x0)
        .map((o) => o.box.y0),
    );
    const below = page.rows.filter(
      (r) => textTop(r.y, r.size) >= head.y1 && textBottom(r.y, r.size, SEG_DESCENT_EM) <= end,
    );
    const claim = claimLines(
      page,
      below,
      new Set(),
      grid.xs,
      (head.x0 + head.x1) / 2,
      tol,
      [],
      head.y1,
    );
    if (!claim) return null;
    // A last line of one cell further below the line above than the rows of two cells stand from
    // each other is no row (a slug at the foot of the page), as `regionZones` trims its ends.
    const claimed = [...claim.claimed];
    const full = (l: RegionLine) =>
      new Set(inkWords(l).map((w) => columnOf(grid.xs, centreX(w)))).size >= 2;
    const steps = claimed
      .slice(1)
      .flatMap((l, k) => (full(l) && full(claimed[k]) ? [l.row.y - claimed[k].row.y] : []));
    const rowStep = steps.length ? Math.max(...steps) : Number.NaN;
    while (
      claimed.length > 1 &&
      !full(claimed[claimed.length - 1]) &&
      !(claimed[claimed.length - 1].row.y - claimed[claimed.length - 2].row.y <= rowStep)
    )
      claimed.pop();
    const two = claimed.filter(full).length;
    if (two < TABLE_MIN_ROWS) return null;
    const box = { ...head, y1: Math.max(head.y1, ...claimed.map((l) => l.y1)) };
    const free = freeRules(box);
    return zoneOrRefusal(
      {
        box,
        lines: linesIn(index, box),
        hRules: [...c.hRules, ...free.h.filter((r) => !c.hRules.includes(r))],
        vRules: [...c.vRules, ...free.v.filter((r) => !c.vRules.includes(r))],
        shades: (page.shades ?? []).filter((s) => within(s, box, tol)),
        found: decided("carried", [
          test(
            "lines claimed under a drawn head",
            claim.claimed.length,
            TABLE_MIN_ROWS,
            "count",
            true,
          ),
          test(`claim ended at ${claim.ended}`, two, TABLE_MIN_ROWS, "count", true),
        ]),
        recognized: page.recognized === true,
        carried: { xs: grid.xs, source: "rules" },
        tag: tags ? tableTag(linesIn(index, box)) : 0,
      },
      "A",
      rejected,
    );
  };

  const zones: TableZone[] = [];
  for (const c of candidates) {
    if (zones.some((z) => overlaps(z.box, c.box))) continue;
    const lines = linesIn(index, c.box);
    if (lines.length === 0) continue;
    const value = EVIDENCE_ORDER.find((e) => c.found.includes(e)) ?? c.found[0];
    const grid = c.grid;
    const extended = grid ? headed(c, grid) : null;
    if (extended && !zones.some((z) => overlaps(z.box, extended.box))) {
      zones.push(extended);
      continue;
    }
    const zone = zoneOrRefusal(
      {
        box: c.box,
        lines,
        hRules: c.hRules,
        vRules: c.vRules,
        shades: (page.shades ?? []).filter((s) => within(s, c.box, tol)),
        found: decided(
          value,
          c.found
            .filter((e) => e !== value)
            .map((e) => test(`also found by ${e}`, 1, 1, "count", true)),
        ),
        tagged: c.found.includes("tags"),
        recognized: page.recognized === true,
        ...(grid ? { shadeOf: shadeOfGrid(grid) } : {}),
        tag: tags ? c.tag || tableTag(lines) : 0,
        // The lattice as drawn, unless another finder widened its box.
        ...(grid &&
        c.box.x0 === grid.x0 &&
        c.box.x1 === grid.x1 &&
        c.box.y0 === grid.y0 &&
        c.box.y1 === grid.y1
          ? { grid }
          : {}),
      },
      "A",
      rejected,
    );
    if (!zone) {
      // A drawn lattice with text and no table is a panel (one cell of running text).
      if (grid && c.found.length === 1) frames.push(boxOf(grid));
      continue;
    }
    // Two columns of space with rows of space are a list or a contents page before they are a
    // table; a drawn lattice is neither.
    let kind: ReturnType<typeof twoColumns> = "table";
    if (
      zone.xs.length === 3 &&
      zone.cols.value !== "rules" &&
      zone.rows.value !== "rules" &&
      !c.found.includes("lattice")
    )
      kind = twoColumns(zone);
    if (kind === "list" || kind === "leaders") {
      rejected?.(readAcross("A", value, zone, kind));
      continue;
    }
    zones.push(
      grid && zone.cols.value === "rules"
        ? { ...zone, border: { color: grid.color, width: grid.width } }
        : zone,
    );
  }
  return zones;
}

/* ------------------------------------------------------------------ *
 * Stage B: the table zones of a region, from the segmenter's strips
 * ------------------------------------------------------------------ */

const NUMBER_TOKEN_RE = /^[([]?\d{1,4}[)\].:]?$/u;
/** The integer of a token, NaN for none. */
const integerOf = (text: string) => (/^\d{1,4}$/u.test(text) ? Number(text) : Number.NaN);
/** A key in brackets: the label of a reference in a list of references (`[RFC9110]`, `[Bujlow]`). */
const KEY_TOKEN_RE = /^\[[^\s[\]]+\]$/u;

/**
 * A strip with a column of labels on one side (design T11): list markers, recital or note numbers,
 * the keys of references on the left, page or equation numbers on the right: one
 * short token a line. Labels lead or end their lines: a token that stands between two strips (on
 * the right of one and the left of another, `between`) is a column of a table of three columns or
 * more.
 */
function labelStrip(s: TableStrip, between: ReadonlySet<Word>): boolean {
  const lone = (side: TableStrip["left"]) => {
    const tokens = side.flatMap((p) =>
      p.words.length === 1 &&
      !between.has(p.words[0]) &&
      (isMarker(p.words[0].text) ||
        NUMBER_TOKEN_RE.test(p.words[0].text) ||
        KEY_TOKEN_RE.test(p.words[0].text))
        ? [p.words[0].text]
        : [],
    );
    if (side.length === 0 || tokens.length < LABEL_SHARE * side.length) return false;
    // Integers rising by one are the ordinals of a table's rows (or a contents page's numbers):
    // a table of them is kept.
    const numbers = tokens.map(integerOf);
    const rising = numbers.slice(1).filter((n, i) => n === numbers[i] + 1).length;
    return !(
      numbers.every((n) => !Number.isNaN(n)) && rising >= LABEL_SHARE * (numbers.length - 1)
    );
  };
  return lone(s.left) || lone(s.right);
}

/** A line follows the one above with no blank line between when the gap is under this many sizes. */
export const LINE_GAP = 1.2;
const em = (ls: readonly RegionLine[]) => (ls.length ? median(ls.map((l) => l.row.size)) : 10);

/**
 * The table zones of a region's flow (stage B): the y-extents of the segmenter's table
 * strips that are no label strips, over the full width of the region [L, R], each handed with its
 * lines to `latticeOf`; strips whose tables share lines are one table, read once. Two columns
 * that are a list or a leader list make no zone. With `tags` false the zones do not read the
 * tags (the census).
 */
export function regionZones(
  lines: readonly RegionLine[],
  strips: readonly TableStrip[],
  L: number,
  R: number,
  recognized: boolean,
  tags = true,
  rejected?: Rejects,
): Array<{ zone: TableZone; lines: RegionLine[] }> {
  const lefts = new Set(strips.flatMap((s) => s.left.flatMap((p) => p.words)));
  const between = new Set(
    strips.flatMap((s) => s.right.flatMap((p) => p.words)).filter((w) => lefts.has(w)),
  );
  const usable = strips.filter((s) => !labelStrip(s, between)).sort((a, b) => a.y0 - b.y0);
  // Strips that overlap in y are one group: one table, read once.
  const groups: Array<{ y0: number; y1: number; strips: TableStrip[] }> = [];
  for (const s of usable) {
    const last = groups[groups.length - 1];
    if (last && s.y0 <= last.y1) {
      last.y1 = Math.max(last.y1, s.y1);
      last.strips.push(s);
    } else groups.push({ y0: s.y0, y1: s.y1, strips: [s] });
  }
  const tol = (recognized ? TOL_X_RECOGNIZED_EM : TOL_X_EM) * em(lines);
  // The box holds its words as `inZone` sees them, and a line with a word inside it joins (a
  // raised mark above the first line, a line the strips end within): the zone's words are the
  // words of its box (Z3).
  const boxOfLines = (ls: readonly RegionLine[]) => {
    const ws = ls.flatMap((l) => l.words);
    return {
      x0: Math.min(L, ...ws.map((w) => w.x0)),
      x1: Math.max(R, ...ws.map((w) => w.x1)),
      y0: Math.min(...ws.map(wordTop)),
      y1: Math.max(...ws.map(wordBottom)),
    };
  };
  const byTop = (a: RegionLine, b: RegionLine) => a.row.y - b.row.y || a.x0 - b.x0;
  const closed = (from: readonly RegionLine[]) => {
    const out = [...from];
    let box = boxOfLines(out);
    for (;;) {
      const more = lines.filter((l) => !out.includes(l) && l.words.some((w) => inZone(w, box)));
      if (more.length === 0) return { box, inside: out };
      out.push(...more);
      out.sort(byTop);
      box = boxOfLines(out);
    }
  };
  // The last box read that held no table: a group whose readings all fail is rejected by it.
  let refused: RejectedBox | null = null;
  const zoneOf = (box: Box, ls: RegionLine[]) => {
    let tried: RejectedBox | null = null;
    const zone = zoneOrRefusal(
      {
        box,
        lines: ls,
        hRules: [],
        vRules: [],
        found: decided("strips"),
        recognized,
        tag: tags ? tableTag(ls) : 0,
      },
      "B",
      (b) => {
        tried = b;
      },
    );
    refused = tried ?? refused;
    return zone;
  };
  // A group refused is told with its strips: the layout reads their sides again.
  const reject = (from: readonly TableStrip[]) => {
    if (refused) rejected?.({ ...refused, strips: from });
  };
  const textEdge = Math.max(...lines.map((l) => l.x1));
  const gap = wordGap(lines, em(lines));
  const ink = (l: RegionLine) => [...inkWords(l)].sort((p, q) => p.x0 - q.x0);
  // `a` wraps into `b`: a paragraph runs from one to the other.
  const wraps = (a: RegionLine, b: RegionLine) =>
    wrapsInto(ink(a), ink(b), textEdge, gap, tol, em([a, b]));

  /**
   * The lines of a zone without the first and last rows that are no part of it. A strip meets the
   * text around a table too (the short last line of a paragraph above it, a rule of underscores
   * under it): a row at either end stays when it fills two cells, or when its one cell lies
   * within the table's text and is centred on it (white on both sides) or stands inside one
   * column, no further from the
   * row next to it than the table's rows are from each other, and no paragraph runs between it
   * and the text outside.
   */
  const trimmed = (z: TableZone, inside: RegionLine[]): RegionLine[] => {
    const rows = z.ys.length - 1;
    const linesOf = (r: number) =>
      inside.filter((l) => {
        const y = (l.y0 + l.y1) / 2;
        return y >= z.ys[r] && (r === rows - 1 ? y <= z.ys[r + 1] : y < z.ys[r + 1]);
      });
    const filled = (r: number) => z.cells.filter((c) => c.row === r && c.lines.length > 0);
    const two = (r: number) => filled(r).length >= 2;
    const baseline = (r: number, end: "first" | "last") => {
      const ls = linesOf(r);
      return ls.length ? ls[end === "first" ? 0 : ls.length - 1].row.y : Number.NaN;
    };
    const steps: number[] = [];
    for (let r = 1; r < rows; r++)
      if (two(r) && two(r - 1)) steps.push(baseline(r, "first") - baseline(r - 1, "last"));
    const rowStep = steps.length ? Math.max(...steps) : Number.NaN;
    // The table's text (its box spans the region): of the rows of two cells.
    const body = z.cells.filter((c) => two(c.row)).flatMap((c) => c.lines.flatMap(inkWords));
    const left = body.length ? Math.min(...body.map((w) => w.x0)) : z.box.x0;
    const right = body.length ? Math.max(...body.map((w) => w.x1)) : z.box.x1;
    const centre = (left + right) / 2;
    const keep = (r: number, toward: number) => {
      if (two(r)) return true;
      const cells = filled(r);
      if (cells.length !== 1 || Number.isNaN(rowStep)) return false;
      const words = cells[0].lines.flatMap(inkWords);
      if (words.length === 0) return false;
      const x0 = Math.min(...words.map((w) => w.x0));
      const x1 = Math.max(...words.map((w) => w.x1));
      if (x0 < left - tol || x1 > right + tol) return false;
      const inOne = z.xs.slice(0, -1).some((x, k) => x0 >= x - tol && x1 <= z.xs[k + 1] + tol);
      // Centred with white on both sides: a line across the table's text is no group line.
      const centred = Math.abs((x0 + x1) / 2 - centre) <= tol && x0 > left + tol;
      if (!centred && !inOne) return false;
      const step =
        toward > 0
          ? baseline(r + 1, "first") - baseline(r, "last")
          : baseline(r, "first") - baseline(r - 1, "last");
      if (!(step <= rowStep + tol)) return false;
      // No paragraph from outside: the line beyond the row in the region does not wrap into it,
      // nor it into that line.
      const own = linesOf(r);
      const rest = lines.filter((l) => !inside.includes(l));
      if (toward > 0) {
        const above = rest.filter((l) => l.y1 <= own[0].y0).sort((p, q) => q.y1 - p.y1)[0];
        return !(above && wraps(above, own[0]));
      }
      const below = rest
        .filter((l) => l.y0 >= own[own.length - 1].y1)
        .sort((p, q) => p.y0 - q.y0)[0];
      return !(below && wraps(own[own.length - 1], below));
    };
    let first = 0;
    while (first < rows - 1 && !keep(first, 1)) first++;
    let last = rows - 1;
    while (last > first && !keep(last, -1)) last--;
    if (!two(first) && !two(last) && first === last) return [];
    if (first === 0 && last === rows - 1) return inside;
    return inside.filter((l) => {
      const y = (l.y0 + l.y1) / 2;
      return y >= z.ys[first] && (last === rows - 1 ? y <= z.ys[last + 1] : y < z.ys[last + 1]);
    });
  };

  // Each group of strips: its lines, trimmed to the rows of the table and grown over the lines
  // that fit its columns.
  const found: Array<{ inside: RegionLine[]; zone: TableZone; strips: TableStrip[] }> = [];
  for (const { y0, y1, strips: own } of groups) {
    const inside0 = lines.filter((l) => {
      const y = (l.y0 + l.y1) / 2;
      return y >= y0 && y <= y1;
    });
    if (inside0.length === 0) continue;
    let { box, inside } = closed(inside0);
    refused = null;
    let zone = zoneOf(box, inside);
    if (zone) {
      const rest = trimmed(zone, inside);
      if (rest.length > 0 && rest.length < inside.length) {
        const again = closed(rest);
        if (again.inside.length === rest.length) {
          ({ box, inside } = again);
          zone = zoneOf(box, inside);
        }
      }
    }
    // A strip ends at a line whose ink enters its gutter (a total wider than the values above
    // it, a heading centred over them): the zone goes on over the next lines up and down, with
    // no blank line between, while each of their words fits one of its columns (it reaches into
    // the text of no other column), they fill two, and words of two columns stand a column strip
    // apart (COL_STRIP_EM): a line of running text across the columns does not go on the table.
    if (zone) {
      const z = zone;
      const cols = z.xs.length - 1;
      // Leaders included: the dots belong to the column they trail.
      const inkOf = (pick: (c: Cell) => boolean) =>
        z.cells.filter(pick).flatMap((c) => c.lines.flatMap((l) => l.words));
      // Where the text of each column starts and ends, of its cells of one column.
      const starts = Array.from({ length: cols }, (_, k) => {
        const ws = inkOf((c) => c.col === k && c.colSpan === 1);
        return ws.length ? Math.min(...ws.map((w) => w.x0)) : z.xs[k];
      });
      const ends = Array.from({ length: cols }, (_, k) => {
        const ws = inkOf((c) => c.col === k && c.colSpan === 1);
        return ws.length ? Math.max(...ws.map((w) => w.x1)) : z.xs[k + 1];
      });
      const strip = COL_STRIP_EM * em(lines);
      const fits = (l: RegionLine) => {
        const words = [...inkWords(l)].sort((p, q) => p.x0 - q.x0);
        const used = new Set(words.map((w) => columnOf(z.xs, centreX(w))));
        const apart = words.every(
          (w, i) =>
            i === 0 ||
            columnOf(z.xs, centreX(w)) === columnOf(z.xs, centreX(words[i - 1])) ||
            w.x0 - words[i - 1].x1 >= strip,
        );
        return (
          used.size >= 2 &&
          apart &&
          words.every((w) => {
            const k = columnOf(z.xs, centreX(w));
            const from = k > 0 ? ends[k - 1] : z.xs[0] - tol;
            const to = k + 1 < cols ? starts[k + 1] : z.xs[cols] + tol;
            return w.x0 > from && w.x1 < to;
          })
        );
      };
      const grown = [...inside];
      for (;;) {
        const top = Math.min(...grown.map((l) => l.y0));
        const bottom = Math.max(...grown.map((l) => l.y1));
        const rest = lines.filter((l) => !grown.includes(l));
        const below = rest.filter((l) => l.y0 >= bottom).sort((p, q) => p.y0 - q.y0)[0];
        const above = rest.filter((l) => l.y1 <= top).sort((p, q) => q.y1 - p.y1)[0];
        const next = [
          below && below.y0 - bottom <= LINE_GAP * below.row.size && fits(below) ? below : null,
          above && top - above.y1 <= LINE_GAP * above.row.size && fits(above) ? above : null,
        ].filter((l): l is RegionLine => l !== null);
        if (next.length === 0) break;
        grown.push(...next);
      }
      if (grown.length > inside.length) {
        const again = closed(grown);
        const more = zoneOf(again.box, again.inside);
        if (more && more.ys.length > z.ys.length) {
          inside = again.inside;
          zone = more;
        }
      }
    }
    if (zone) found.push({ inside, zone, strips: own });
    else reject(own);
  }

  // Tables of two groups that share lines (a total between two strips, rows going on after it)
  // are one table: their lines joined, read once.
  const merged: Array<{ inside: RegionLine[]; zone: TableZone | null; strips: TableStrip[] }> = [];
  for (const f of found) {
    const meets = merged.filter((m) => m.inside.some((l) => f.inside.includes(l)));
    if (meets.length === 0) {
      merged.push({ ...f });
      continue;
    }
    const target = meets[0];
    const all = new Set([...f.inside, ...meets.flatMap((m) => m.inside)]);
    for (const m of meets.slice(1)) merged.splice(merged.indexOf(m), 1);
    const again = closed([...all].sort(byTop));
    target.inside = again.inside;
    target.strips = [...f.strips, ...meets.flatMap((m) => m.strips)];
    refused = null;
    target.zone = zoneOf(again.box, again.inside);
    if (!target.zone) reject(target.strips);
  }

  const zones: Array<{ zone: TableZone; lines: RegionLine[] }> = [];
  for (const { inside, zone } of merged) {
    if (!zone) continue;
    if (zone.xs.length - 1 === 2) {
      const kind = twoColumns(zone);
      if (kind === "list" || kind === "leaders") {
        // Read across rightly: no strips, so no verdict of a gutter is made of it.
        rejected?.(readAcross("B", "strips", zone, kind));
        continue;
      }
    }
    zones.push({ zone, lines: inside });
  }
  return zones;
}

/* ------------------------------------------------------------------ *
 * Continuation: the lattice a table carries to the next page
 * ------------------------------------------------------------------ */

/** A table ends at the foot of its page within this many steps (1.2 em of its text). */
export const PAGE_END = 2;
/** The last column of a table carried to the next page reaches this far past its edge, em. */
export const RAGGED_EM = 1;

/**
 * The lines from the top of `rows` that go on a table of columns `xs` (`carriedZone`): each whose
 * words fit one column, or which is one phrase centred on `centre`, until the first line that
 * does not fit, a rule across the table's span, or PAGE_END steps of nothing. With `under`, the
 * table's part above ends there (a head drawn alone): the first line stands within PAGE_END steps
 * of it, and a rule between closes the claim. A line that `ends` closes the claim too (a caption
 * or a heading over what follows). Null when a box of `held` stands above the first line.
 */
function claimLines(
  page: PageContent,
  rows: readonly Row[],
  skip: ReadonlySet<Word>,
  xs: readonly number[],
  centre: number,
  tol: number,
  held: readonly Box[],
  under = Number.NaN,
  ends?: (line: RegionLine) => boolean,
): { claimed: RegionLine[]; ended: string } | null {
  const x0 = xs[0];
  // The last column's text is ragged: it may reach RAGGED_EM past where it ended before.
  const x1 = xs[xs.length - 1];
  const reach = x1 + Math.max(tol, RAGGED_EM * (page.metrics.em || 10));
  const fits = (w: Word) => {
    const k = columnOf(xs, centreX(w));
    return w.x0 >= xs[k] - tol && w.x1 <= (k + 2 === xs.length ? reach : xs[k + 1] + tol);
  };
  const claimed: RegionLine[] = [];
  let bottom = under;
  let ended = "the end of the page";
  for (const row of rows) {
    const words = row.words.filter((w) => !skip.has(w));
    if (words.length === 0) continue;
    const line = lineOf(row, words.length === row.words.length ? row : partOf(words), words);
    if (claimed.length === 0 && held.some((b) => b.y1 <= line.y0)) return null;
    const step = 1.2 * row.size;
    if (!Number.isNaN(bottom) && line.y0 - bottom > PAGE_END * step) {
      ended = "a gap of PAGE_END steps";
      break;
    }
    // A rule across the table's span between the claim and this line closes the table.
    const top = Number.isNaN(bottom) ? Number.NEGATIVE_INFINITY : bottom;
    if (
      page.rules.some(
        (r) =>
          r.y0 > top &&
          r.y1 < line.y0 &&
          r.x0 <= x0 + tol &&
          r.x1 >= x1 - tol &&
          (claimed.length > 0 || r.y0 > under + tol),
      )
    ) {
      ended = "a rule across the table";
      break;
    }
    if (ends?.(line)) {
      ended = "a caption or a heading";
      break;
    }
    const ink = inkWords(line);
    const inside = ink.every((w) => w.x0 >= x0 - tol && w.x1 <= reach);
    const phrase = line.pieces.length === 1 && Math.abs((line.x0 + line.x1) / 2 - centre) <= tol;
    if (!inside || !(ink.every(fits) || phrase)) {
      ended = inside ? "a line that fits no column" : "a line beyond the table";
      break;
    }
    claimed.push(line);
    bottom = line.y1;
  }
  return { claimed, ended };
}

/** How the zone a table carries to the next page is claimed (`carriedZone`). */
export interface CarryOptions {
  /** The boxes of the zones and figures already found on the page. */
  held?: readonly Box[];
  /** How much further right the page's text stands than the page before's (mirrored margins). */
  shift?: number;
  rejected?: Rejects;
  /**
   * The white the table left under it on the page before, when it stopped short of the foot with
   * nothing under it; 0 when it ran to the foot.
   */
  room?: number;
  /** A line that closes the claim: a caption, a line in a heading's type. */
  ends?: (line: RegionLine) => boolean;
}

/**
 * The zone a table that ran to the foot of the page before continues in: from the top of the page
 * down, every line whose words each fit one of the carried columns, or which is one phrase
 * centred on the table, is claimed; the claim ends at the first line that does not fit, at a rule
 * across the table's span, at a line that `ends` (a caption, a heading), or after PAGE_END steps
 * of nothing. A phrase is centred on the text of
 * the part before, not on its lattice: a zone's box spans its region, and a group line centred on
 * the table stands off the region's middle. Three claimed lines of two cells or more make a zone of
 * the carried columns; a shorter claim is told to `rejected` with where it ended. `rows` are the
 * page's lines top down, without its running heads; `skip` holds the words already in zones, and
 * `held` their boxes: a table continues at the top of the page, so nothing is claimed below another
 * zone. The carried columns move by `shift` (the page's text stands further right by that much than
 * the page before: mirrored margins). A table that stopped short of the foot with nothing under it
 * left `room` of white there: it goes on only when the claimed part's first rows of values (two,
 * with any group line over them; the two lines a typesetter keeps together at a break) would not
 * have fitted in it. A list, an address or a second table set under a page break fits.
 */
export function carriedZone(
  prev: TableZone,
  page: PageContent,
  rows: readonly Row[],
  skip: ReadonlySet<Word>,
  options: CarryOptions = {},
): TableZone | null {
  const { held = [], shift = 0, rejected, room = 0, ends } = options;
  const xs = prev.xs.map((x) => x + shift);
  const x0 = xs[0];
  const x1 = xs[xs.length - 1];
  const em = page.metrics.em || 10;
  const tol = (page.recognized ? TOL_X_RECOGNIZED_EM : TOL_X_EM) * em;
  const text = prev.cells.flatMap((c) => c.lines.flatMap(inkWords));
  const midOf = (ws: readonly Word[]) =>
    (Math.min(...ws.map((w) => w.x0)) + Math.max(...ws.map((w) => w.x1))) / 2;
  // The group lines of the part before, cells across all its columns, are centred where the
  // group lines carried are.
  const groups = prev.cells
    .filter((c) => c.colSpan === prev.xs.length - 1 && c.lines.length === 1)
    .map((c) => inkWords(c.lines[0]))
    .filter((ws) => ws.length > 0);
  const centre = groups.length
    ? median(groups.map(midOf)) + shift
    : text.length
      ? midOf(text) + shift
      : (x0 + x1) / 2;
  const claim = claimLines(page, rows, skip, xs, centre, tol, held, Number.NaN, ends);
  if (!claim) return null;
  const { claimed, ended } = claim;
  if (claimed.length === 0) return null;
  const cells = (l: RegionLine) => new Set(inkWords(l).map((w) => columnOf(xs, centreX(w)))).size;
  const box = {
    x0,
    x1,
    y0: Math.min(...claimed.map((l) => l.y0)),
    y1: Math.max(...claimed.map((l) => l.y1)),
  };
  const two = claimed.filter((l) => cells(l) >= 2).length;
  const why = [
    test("claimed lines", claimed.length, TABLE_MIN_ROWS, "count", true),
    test(`claim ended at ${ended}`, two, TABLE_MIN_ROWS, "count", two >= TABLE_MIN_ROWS),
  ];
  if (two < TABLE_MIN_ROWS) {
    rejected?.({ stage: "carried", box, found: "carried", evidence: why });
    return null;
  }
  const zone = zoneOrRefusal(
    {
      box,
      lines: claimed,
      hRules: page.rules.filter((r) => r.y0 >= box.y0 - tol && r.y1 <= box.y1 + tol),
      vRules: page.vrules.filter((r) => r.y0 >= box.y0 - tol && r.y1 <= box.y1 + tol),
      found: decided("carried", why),
      recognized: page.recognized === true,
      carried: { xs, source: prev.cols.value, page: true },
      tag: tableTag(claimed),
    },
    "carried",
    rejected,
  );
  if (!zone || room <= 0) return zone;
  // The height of the first two rows of values, with any group line over them (a row of one cell
  // across the columns).
  const across = (r: number) => {
    const own = zone.cells.filter((c) => c.row === r && c.lines.length > 0);
    return own.length === 1 && own[0].colSpan === zone.xs.length - 1;
  };
  let values = 0;
  let r = 0;
  while (r < zone.ys.length - 1 && values < 2) {
    if (!across(r)) values++;
    r++;
  }
  const need = zone.ys[r] - zone.ys[0];
  if (need > room) return zone;
  rejected?.({
    stage: "carried",
    box,
    found: "carried",
    evidence: [...why, test("white under the table before", room / em, need / em, "em", false)],
  });
  return null;
}

/* ------------------------------------------------------------------ *
 * Table notes
 * ------------------------------------------------------------------ */

/** A table note starts at most this many steps (1.2 em of its line) under the table. */
export const NOTE_GAP = 2;
/** The lines that go on a table note stand at least this far right of its mark, em (not measured). */
export const CONTINUE_EM = 0.5;

/** A mark set apart: `(17)`, `(a)`. */
const PAREN_MARK = /^\((\d{1,3}|[a-z])\)$/u;
/** A mark that ends a word: one to three asterisks, or a dagger, a double dagger, a section sign. */
const SIGN_MARK = /(\*{1,3}|[†‡§])$/u;

/**
 * The mark a word of a cell carries, "" for none: a word that is only `(17)` and does not open its
 * line (a label, not a reference), a raised run at the end of a word, or a sign at its end
 * (`0,00007*`, `*`, `†`). A `(1)` inside a word that goes on before it (`Article 5(1)`) is a
 * citation, no mark.
 */
function endMark(w: Word, first: boolean): string {
  const paren = w.text.match(PAREN_MARK);
  if (paren) return first ? "" : paren[1];
  let k = w.glyphs.length;
  while (k > 0 && w.glyphs[k - 1].style.vert === "superscript") k--;
  if (k > 0 && k < w.glyphs.length)
    return w.glyphs
      .slice(k)
      .map((g) => g.c)
      .join("")
      .replace(/[()]/gu, "");
  return w.text.match(SIGN_MARK)?.[1] ?? "";
}

/** The marks of a zone's cells, in the order they first stand in them (rows top down). */
export function cellMarks(zone: Pick<TableZone, "cells">): string[] {
  const order: string[] = [];
  for (const c of [...zone.cells].sort((a, b) => a.row - b.row || a.col - b.col))
    for (const l of c.lines)
      for (const [i, w] of l.words.entries()) {
        const m = endMark(w, i === 0);
        if (m && !order.includes(m)) order.push(m);
      }
  return order;
}

/** The mark a note line opens with: `(17)`, a raised `17`, `*`; "" for none. */
export function leadMark(w: Word): string {
  const m = w.text.match(/^\((\d{1,3}|[a-z])\)$|^(\d{1,3}|[a-z])$|^(\*{1,3}|[†‡§])$/u);
  if (!m) return "";
  // A bare number or letter opens a note only raised: "17" at the start of a line is text.
  if (m[2] !== undefined && !w.glyphs.every((g) => g.style.vert === "superscript")) return "";
  return m[1] ?? m[2] ?? m[3] ?? "";
}

/**
 * The notes of a table zone (table notes): of `below` (the lines under the zone within
 * its width, top down), the run that starts within NOTE_GAP steps of the table. Each note opens
 * with a mark found in the cells, the marks in the order they first stand in the cells; a line
 * with no mark of its own goes on the note above it when it stands at least CONTINUE_EM right of
 * that note's mark (the note hangs) with no blank line between (LINE_GAP). The run ends at the
 * first other line: the text after the table.
 */
export function tableNotes(zone: TableZone, below: readonly RegionLine[]): RegionLine[] {
  const order = cellMarks(zone);
  if (order.length === 0) return [];
  const out: RegionLine[] = [];
  let bottom = zone.box.y1;
  let mark = Number.NaN;
  let rank = -1;
  for (const line of below) {
    const size = line.row.size;
    const gap = line.y0 - bottom;
    const lead = leadMark(line.words[0]);
    if (lead) {
      const k = order.indexOf(lead);
      if (k <= rank || gap > NOTE_GAP * 1.2 * size) break;
      rank = k;
      mark = line.x0;
    } else if (Number.isNaN(mark) || line.x0 < mark + CONTINUE_EM * size || gap > LINE_GAP * size)
      break;
    out.push(line);
    bottom = line.y1;
  }
  return out;
}

/** The lines of `rows` under `box` within its width, top down: the words whose centre is inside. */
export function linesUnder(rows: readonly Row[], box: Box, skip: ReadonlySet<Word>): RegionLine[] {
  const out: RegionLine[] = [];
  for (const row of rows) {
    if (row.y <= box.y1) continue;
    const words = row.words.filter(
      (w) => !skip.has(w) && centreX(w) > box.x0 && centreX(w) < box.x1,
    );
    if (words.length === 0) continue;
    out.push(lineOf(row, words.length === row.words.length ? row : partOf(words), words));
  }
  return out.sort((a, b) => a.row.y - b.row.y || a.x0 - b.x0);
}
