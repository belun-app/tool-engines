/**
 * Invariants of the region layout of the PDF → Word reader. Each check returns its violations
 * as short messages;
 * tests throw on any, the layout counts them in its trace (`PageTrace.invariants`) and the dump
 * script's `--check` reports them next to the glyph ledger.
 *
 * - I1 every word of the page model is in exactly one region;
 * - I2 the cuts of the leaf regions (`Region.cut`) do not overlap, and the centre of every word
 *   lies in its own region's cut. Boxes (`Region.box`, bounds of the words) may overlap by what a
 *   word overhangs into a gutter: words go to the side their centre is on;
 * - I3 the order is a permutation of the nodes and respects every edge that was not removed;
 * - I4 every removed edge closed a cycle of the edges left when it was removed, and an `above`
 *   edge only a cycle of `above` edges (the lightest edge of a cycle goes, and `above` weighs
 *   most, so one goes only where nothing else could);
 * - I5 the lines of each region, in the order its text is laid out, go down the page: no line
 *   comes after one that stands wholly below it;
 * - I6 the output does not depend on the order the words were read in (a property of the whole
 *   layout, checked by the tests that shuffle their input);
 * - I7 no two lines of a region are one line: none share a baseline (within the line tolerance)
 *   while their words lie apart in x (_pdf-geom.ts `oneLine`).
 *
 * Zones (tables and figures, _pdf-zones.ts):
 *
 * - Z1 the zones of a page do not overlap, and no word of the page model lies in a zone;
 * - Z2 the flow of a region is stacked: its text runs and zones have disjoint y-extents in order;
 * - Z3 every word of a table zone is in exactly one cell, the caption or a table note;
 * - Z4 the cells of a table tile its lattice;
 * - Z5 a word's centre lies inside its cell's box, and no column edge cuts the ink of a word of a
 *   cell that does not span it;
 * - Z6 column and row edges strictly increase; every column and row holds a word or is drawn;
 * - Z7 a caption is bound to one zone, a zone has at most one, and nothing lies between them;
 * - Z8 every label of a figure has the fate `figure`; a picture is in at most one figure;
 * - Z9 the parts of a joined table have the same number of columns.
 *
 * Formulas:
 *
 * - M1 a math zone overlaps no other zone, and no word of a region's flow lies in it;
 * - M2 every glyph of the words of a row or atom is in exactly one leaf or sign of its node;
 * - M3 the items of a row run left to right and overlap by at most INK_SLACK_EM; a numerator
 *   stands above its denominator, a superscript above its subscript, an upper limit above a
 *   lower one;
 * - M4 a label belongs to one row, and no word of a label is in a node;
 * - M5 an atom's words are words of its line and of the lines it absorbed, no word is in two
 *   atoms, and the atoms of a line do not overlap in x;
 * - M6 no line of a math zone has a math share under MATH_LINE unless it is a satellite or a
 *   label;
 * - M7 the linear text of a node holds the characters of its leaves once each, in order, and
 *   its OMML has no empty required argument (_pdf-math-write.ts);
 * - M8 tokens, zones, rows and nodes are the same with the words shuffled and at twice the
 *   scale (a property, checked by the tests);
 * - M9 a rule is at most one of bar, underline, strike-out, running rule, rule of a lattice;
 * - M10 the digits of two words a space apart are not adjacent in what is written: two numbers
 *   of a tree set a word space apart (`numbersApart`) are not joined by its equation or its text
 *   (_pdf-math-write.ts).
 *
 * This module imports nothing at run time but `_pdf-geom.ts`, `_pdf-math.ts` and
 * `_pdf-math-write.ts`.
 */

import {
  type Box,
  type LinePiece,
  SEG_DESCENT_EM,
  oneLine,
  overlaps,
  textBottom,
  textTop,
} from "./_pdf-geom.js";
import { LEADER_RE } from "./_pdf-lattice.js";
import type { RegionLine } from "./_pdf-lines.js";
import {
  atomRuns,
  equationOmml,
  linearBreaches,
  numbersApart,
  ommlBreaches,
} from "./_pdf-math-write.js";
import {
  CLOSES,
  MATH_LINE,
  type MathAtom,
  type MathNode,
  type MathRow,
  type MathZone,
  OPENS,
  childNodes,
  fenceHolds,
  glyphsOf,
  leavesOf,
  lineMath,
  nodeBox,
  summaryOf,
  tallDelimiters,
} from "./_pdf-math.js";
import type { Edge, OrderGraph, Region } from "./_pdf-model.js";
import type { Bar, Glyph, InkBox, Word } from "./_pdf-page.js";
import { SCRIPT_SIZE_SHARE } from "./_pdf-scripts.js";
import type { FigureZone, TableZone, Zone } from "./_pdf-zones.js";

export type Invariant =
  | "I1"
  | "I2"
  | "I3"
  | "I4"
  | "I5"
  | "I7"
  | "M1"
  | "M2"
  | "M3"
  | "M4"
  | "M5"
  | "M6"
  | "M7"
  | "M9"
  | "M10"
  | "Z1"
  | "Z2"
  | "Z3"
  | "Z4"
  | "Z5"
  | "Z6"
  | "Z7"
  | "Z8"
  | "Z9";

export interface Violation {
  invariant: Invariant;
  message: string;
}

/**
 * M9: a rule is at most one of bar, underline, strike-out, running rule and rule of a
 * lattice. A bar of a formula (`PageContent.bars`) is none of the page's running rules (`rules`)
 * and none of its lattices' rules, and no glyph over or under it, within the glyph's size, is
 * underlined or struck through.
 */
export function checkBars(
  bars: readonly Bar[],
  rules: readonly Box[],
  lattices: readonly { rules?: { h: Box[] } }[],
  glyphs: readonly Glyph[],
): Violation[] {
  const out: Violation[] = [];
  const same = (a: Box, b: Box) => Math.abs(a.y0 - b.y0) < 0.7 && a.x0 < b.x1 && b.x0 < a.x1;
  const latticeRules = lattices.flatMap((g) => g.rules?.h ?? []);
  for (const bar of bars) {
    const b = bar.box;
    const at = `${bar.kind} bar ${b.x0.toFixed(1)}–${b.x1.toFixed(1)} at ${b.y0.toFixed(1)}`;
    if (rules.some((r) => same(r, b)))
      out.push({ invariant: "M9", message: `${at} is a rule too` });
    if (latticeRules.some((r) => same(r, b)))
      out.push({ invariant: "M9", message: `${at} is a rule of a lattice too` });
    const marked = glyphs.filter(
      (g) =>
        (g.style.underline || g.style.strike) &&
        g.x + g.w / 2 > b.x0 &&
        g.x + g.w / 2 < b.x1 &&
        Math.abs(g.y - b.y0) <= g.style.size,
    );
    if (marked.length > 0)
      out.push({
        invariant: "M9",
        message: `${at} underlines or strikes "${marked.map((g) => g.c).join("")}"`,
      });
  }
  return out;
}

/** I1: each of `words` is in exactly one region, and no region holds a word not in `words`. */
export function checkPartition(regions: readonly Region[], words: readonly Word[]): Violation[] {
  const out: Violation[] = [];
  const seen = new Map<Word, number>();
  for (const r of regions)
    for (const w of r.words) {
      const before = seen.get(w);
      if (before !== undefined)
        out.push({
          invariant: "I1",
          message: `"${w.text}" in regions ${before} and ${r.id}`,
        });
      seen.set(w, r.id);
    }
  const wanted = new Set(words);
  for (const w of words)
    if (!seen.has(w)) out.push({ invariant: "I1", message: `"${w.text}" in no region` });
  for (const [w, id] of seen)
    if (!wanted.has(w))
      out.push({ invariant: "I1", message: `"${w.text}" of region ${id} unknown` });
  return out;
}

/** Slack of the containment test, points: cuts are made at the centres the test recomputes. */
const CENTRE_SLACK = 1e-6;

/** I2: the cuts of the regions do not overlap, and each word's centre lies in its own cut. */
export function checkDisjoint(regions: readonly Region[]): Violation[] {
  const out: Violation[] = [];
  for (let i = 0; i < regions.length; i++)
    for (let j = i + 1; j < regions.length; j++)
      if (overlaps(regions[i].cut, regions[j].cut))
        out.push({
          invariant: "I2",
          message: `regions ${regions[i].id} and ${regions[j].id} overlap`,
        });
  for (const r of regions) {
    const c = r.cut;
    const outside = r.words.find((w) => {
      const x = (w.x0 + w.x1) / 2;
      const y = (textTop(w.y, w.size) + textBottom(w.y, w.size, SEG_DESCENT_EM)) / 2;
      return (
        x < c.x0 - CENTRE_SLACK ||
        x > c.x1 + CENTRE_SLACK ||
        y < c.y0 - CENTRE_SLACK ||
        y > c.y1 + CENTRE_SLACK
      );
    });
    if (outside)
      out.push({ invariant: "I2", message: `"${outside.text}" lies outside the cut of ${r.id}` });
  }
  return out;
}

/** I3 and I4: the order is a permutation that keeps every kept edge; removals are justified. */
export function checkOrder(graph: OrderGraph): Violation[] {
  const out: Violation[] = [];
  const at = new Map<number, number>();
  for (const [i, id] of graph.order.entries()) {
    if (at.has(id)) out.push({ invariant: "I3", message: `node ${id} ordered twice` });
    at.set(id, i);
  }
  for (const id of graph.nodes)
    if (!at.has(id)) out.push({ invariant: "I3", message: `node ${id} not ordered` });
  if (graph.order.length !== graph.nodes.length)
    out.push({
      invariant: "I3",
      message: `${graph.order.length} ordered for ${graph.nodes.length} nodes`,
    });
  const removed = new Set(graph.removed.map((d) => d.value));
  for (const e of graph.edges) {
    if (removed.has(e)) continue;
    const a = at.get(e.from);
    const b = at.get(e.to);
    if (a !== undefined && b !== undefined && a > b)
      out.push({ invariant: "I3", message: `${e.kind} edge ${e.from} → ${e.to} broken` });
  }
  // The edges left when each was removed: all but those removed before it.
  const gone = new Set<Edge>();
  for (const d of graph.removed) {
    const e = d.value;
    const live = graph.edges.filter((x) => !gone.has(x) && x !== e);
    if (!reaches(live, e.to, e.from))
      out.push({ invariant: "I4", message: `${e.kind} edge ${e.from} → ${e.to} closed no cycle` });
    else if (
      e.kind === "above" &&
      !reaches(
        live.filter((x) => x.kind === "above"),
        e.to,
        e.from,
      )
    )
      out.push({
        invariant: "I4",
        message: `above edge ${e.from} → ${e.to} removed from a cycle of other kinds`,
      });
    gone.add(e);
  }
  return out;
}

/** Whether `to` can be reached from `from` along `edges`. */
function reaches(edges: readonly Edge[], from: number, to: number): boolean {
  const seen = new Set([from]);
  const stack = [from];
  while (stack.length) {
    const n = stack.pop() as number;
    if (n === to) return true;
    for (const e of edges)
      if (e.from === n && !seen.has(e.to)) {
        seen.add(e.to);
        stack.push(e.to);
      }
  }
  return false;
}

/** A line as laid out: its baseline and the extent of its text. */
export interface LaidLine {
  y: number;
  top: number;
  bottom: number;
}

/**
 * I5: the lines of each flow (a region, a cell), in the order its text is laid out, do not go
 * up: a line's baseline is not above the baseline of the line before it, unless the two stand
 * side by side (their extents overlap). Lines of a flow are taken top first, so a line of large
 * type beside small ones comes before them though its baseline is lower (the title block of a
 * bill, a raised index between two lines of a formula).
 */
export function checkBaselines(flows: readonly (readonly LaidLine[])[]): Violation[] {
  const out: Violation[] = [];
  for (const [k, lines] of flows.entries())
    for (let i = 1; i < lines.length; i++) {
      const a = lines[i - 1];
      const b = lines[i];
      if (b.y < a.y && b.bottom <= a.top) {
        out.push({ invariant: "I5", message: `flow ${k}: baseline ${b.y} after ${a.y}` });
        break;
      }
    }
  return out;
}

/**
 * I7: no two lines of a region are one line. Two lines on baselines a fraction of an em apart,
 * with no word of one over a word of the other, are the parts of one line that a page-wide
 * grouping split (_pdf-lines.ts `regionLines` joins them). Lines that stand over each other in
 * x (an index under an exponent, a fraction) are apart; so is display type beside small type,
 * except in `recognised` text (_pdf-geom.ts `oneLine`).
 */
export function checkLines(
  regions: ReadonlyMap<number, readonly LinePiece[]>,
  recognised = false,
): Violation[] {
  const out: Violation[] = [];
  for (const [id, lines] of regions)
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++)
        if (oneLine(lines[i], lines[j], recognised))
          out.push({
            invariant: "I7",
            message: `region ${id}: lines on ${lines[i].y} and ${lines[j].y} are one line`,
          });
  return out;
}

/* ------------------------------------------------------------------ *
 * Zones
 * ------------------------------------------------------------------ */

/** Box of a word's ink, as the segmenter measures it. */
const inkOf = (w: Word): Box => ({
  x0: w.x0,
  x1: w.x1,
  y0: textTop(w.y, w.size),
  y1: textBottom(w.y, w.size, SEG_DESCENT_EM),
});

const centreOf = (w: Word) => {
  const b = inkOf(w);
  return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
};

const inBox = (b: Box, x: number, y: number) =>
  x >= b.x0 - CENTRE_SLACK &&
  x <= b.x1 + CENTRE_SLACK &&
  y >= b.y0 - CENTRE_SLACK &&
  y <= b.y1 + CENTRE_SLACK;

const wordsOf = (lines: readonly RegionLine[]) => lines.flatMap((l) => l.words);

/** Z1: the zones of a page do not overlap, and no word of the page model lies in a zone. */
export function checkZonesApart(zones: readonly Zone[], words: readonly Word[]): Violation[] {
  const out: Violation[] = [];
  for (let i = 0; i < zones.length; i++)
    for (let j = i + 1; j < zones.length; j++)
      if (overlaps(zones[i].box, zones[j].box))
        out.push({ invariant: "Z1", message: `zones ${i} and ${j} overlap` });
  for (const w of words) {
    const c = centreOf(w);
    const k = zones.findIndex(
      (z) => c.x > z.box.x0 && c.x < z.box.x1 && c.y > z.box.y0 && c.y < z.box.y1,
    );
    if (k >= 0) out.push({ invariant: "Z1", message: `"${w.text}" of the text lies in zone ${k}` });
  }
  return out;
}

/** Z2: the flow of each region is stacked: its parts have disjoint y-extents, top down. */
export function checkStacked(
  flows: ReadonlyMap<number, readonly { y0: number; y1: number }[]>,
): Violation[] {
  const out: Violation[] = [];
  for (const [id, parts] of flows)
    for (let i = 1; i < parts.length; i++)
      if (parts[i].y0 < parts[i - 1].y1 - CENTRE_SLACK) {
        out.push({
          invariant: "Z2",
          message: `region ${id}: part ${i} starts at ${parts[i].y0}, above the end of part ${i - 1} at ${parts[i - 1].y1}`,
        });
        break;
      }
  return out;
}

/** Z3: every word of a table zone is in exactly one cell, its caption or a table note. */
export function checkZoneWords(zone: TableZone, words: readonly Word[]): Violation[] {
  const out: Violation[] = [];
  const seen = new Map<Word, number>();
  const add = (w: Word) => seen.set(w, (seen.get(w) ?? 0) + 1);
  for (const c of zone.cells) for (const w of wordsOf(c.lines)) add(w);
  for (const w of wordsOf(zone.caption?.lines ?? [])) add(w);
  for (const w of wordsOf(zone.notes)) add(w);
  for (const w of words) {
    const n = seen.get(w) ?? 0;
    if (n !== 1)
      out.push({
        invariant: "Z3",
        message: `"${w.text}" is in ${n === 0 ? "no cell" : `${n} places`} of the table`,
      });
  }
  const wanted = new Set(words);
  for (const w of seen.keys())
    if (!wanted.has(w)) out.push({ invariant: "Z3", message: `"${w.text}" is not of the table` });
  return out;
}

/** Z4: the cells tile the lattice: no two share a slot, and they cover rows × columns. */
export function checkTiling(zone: TableZone): Violation[] {
  const out: Violation[] = [];
  const rows = zone.ys.length - 1;
  const cols = zone.xs.length - 1;
  const taken = new Set<number>();
  let covered = 0;
  for (const c of zone.cells) {
    if (c.row < 0 || c.col < 0 || c.row + c.rowSpan > rows || c.col + c.colSpan > cols) {
      out.push({ invariant: "Z4", message: `cell ${c.row},${c.col} reaches off the lattice` });
      continue;
    }
    for (let r = c.row; r < c.row + c.rowSpan; r++)
      for (let k = c.col; k < c.col + c.colSpan; k++) {
        const slot = r * cols + k;
        if (taken.has(slot)) out.push({ invariant: "Z4", message: `slot ${r},${k} taken twice` });
        taken.add(slot);
      }
    covered += c.rowSpan * c.colSpan;
  }
  if (covered !== rows * cols)
    out.push({ invariant: "Z4", message: `cells cover ${covered} slots of ${rows} × ${cols}` });
  return out;
}

/**
 * Z5: a word's centre lies inside its cell's box, and no column edge of space or tags passes
 * through the ink of a word of a cell that does not span that edge. A drawn wall stands where
 * fewer than WALL_CUT words cross it: a word that runs past it is an
 * overflow, `wallOverflows`, counted and not repaired.
 */
export function checkCellWords(zone: TableZone): Violation[] {
  return cellWords(zone).filter((v) => !v.drawn);
}

/** Words whose ink runs past a drawn wall of their cell (Z5 for drawn walls): counted. */
export function wallOverflows(zone: TableZone): Violation[] {
  return cellWords(zone)
    .filter((v) => v.drawn)
    .map(({ invariant, message }) => ({ invariant, message }));
}

function cellWords(zone: TableZone): Array<Violation & { drawn?: boolean }> {
  const out: Array<Violation & { drawn?: boolean }> = [];
  const drawn = zone.cols.value === "rules";
  for (const c of zone.cells)
    for (const w of wordsOf(c.lines)) {
      const p = centreOf(w);
      if (!inBox(c.box, p.x, p.y))
        out.push({
          invariant: "Z5",
          message: `"${w.text}" lies outside its cell ${c.row},${c.col}`,
        });
      // A dot leader runs to the next column's text; the writer drops it.
      if (LEADER_RE.test(w.text)) continue;
      for (let k = 1; k < zone.xs.length - 1; k++) {
        const x = zone.xs[k];
        const spans = k > c.col && k < c.col + c.colSpan;
        if (!spans && x > w.x0 + CENTRE_SLACK && x < w.x1 - CENTRE_SLACK)
          out.push({
            invariant: "Z5",
            message: `${drawn ? "drawn wall" : "column edge"} ${k} at ${x} cuts "${w.text}" of cell ${c.row},${c.col}`,
            drawn,
          });
      }
    }
  return out;
}

/**
 * Z6: column and row edges strictly increase, and every column and every row holds a word or is
 * drawn by rules.
 */
export function checkEdges(zone: TableZone): Violation[] {
  const out: Violation[] = [];
  const axes: Array<[string, readonly number[]]> = [
    ["column", zone.xs],
    ["row", zone.ys],
  ];
  for (const [axis, edges] of axes)
    for (let i = 1; i < edges.length; i++)
      if (!(edges[i] > edges[i - 1]))
        out.push({
          invariant: "Z6",
          message: `${axis} edges ${edges[i - 1]}, ${edges[i]} do not increase`,
        });
  const filledCols = new Set<number>();
  const filledRows = new Set<number>();
  for (const c of zone.cells)
    if (c.lines.some((l) => l.words.length)) {
      for (let k = c.col; k < c.col + c.colSpan; k++) filledCols.add(k);
      for (let r = c.row; r < c.row + c.rowSpan; r++) filledRows.add(r);
    }
  if (zone.cols.value !== "rules")
    for (let k = 0; k < zone.xs.length - 1; k++)
      if (!filledCols.has(k))
        out.push({ invariant: "Z6", message: `column ${k} holds no word and is not drawn` });
  if (zone.rows.value !== "rules")
    for (let r = 0; r < zone.ys.length - 1; r++)
      if (!filledRows.has(r))
        out.push({ invariant: "Z6", message: `row ${r} holds no word and is not drawn` });
  return out;
}

/**
 * Z7: a caption is bound to one zone, a zone has at most one caption (`Zone.caption` holds one),
 * and no line lies between a zone and its caption. `lines` are the lines of the region the zones
 * stand in.
 */
export function checkCaptions(zones: readonly Zone[], lines: readonly RegionLine[]): Violation[] {
  const out: Violation[] = [];
  const owner = new Map<RegionLine, number>();
  for (const [k, z] of zones.entries()) {
    const cap = z.caption;
    if (!cap) continue;
    for (const l of cap.lines) {
      const before = owner.get(l);
      if (before !== undefined)
        out.push({
          invariant: "Z7",
          message: `a caption line is bound to zones ${before} and ${k}`,
        });
      owner.set(l, k);
    }
    const ys = cap.lines.map((l) => l.row.y);
    const top = cap.side === "above" ? Math.max(...ys) : z.box.y1;
    const bottom = cap.side === "above" ? z.box.y0 : Math.min(...ys);
    const between = lines.find(
      (l) =>
        !cap.lines.includes(l) &&
        l.row.y > top + CENTRE_SLACK &&
        textTop(l.row.y, l.row.size) < bottom - CENTRE_SLACK &&
        l.words.some((w) => w.x1 > z.box.x0 && w.x0 < z.box.x1),
    );
    if (between)
      out.push({
        invariant: "Z7",
        message: `"${between.words.map((w) => w.text).join(" ")}" lies between zone ${k} and its caption`,
      });
  }
  return out;
}

/**
 * Z8: every label of a figure has the fate `figure` (`fate` says where a word went), and a picture
 * is in at most one figure.
 */
export function checkFigures(
  figures: readonly FigureZone[],
  fate: (w: Word) => string,
): Violation[] {
  const out: Violation[] = [];
  const owner = new Map<number, number>();
  for (const [k, f] of figures.entries()) {
    for (const p of f.pictures) {
      const before = owner.get(p);
      if (before !== undefined)
        out.push({ invariant: "Z8", message: `picture ${p} is in figures ${before} and ${k}` });
      owner.set(p, k);
    }
    for (const w of f.labels) {
      const place = fate(w);
      if (place !== "figure")
        out.push({ invariant: "Z8", message: `label "${w.text}" of figure ${k} went to ${place}` });
    }
  }
  return out;
}

/** Z9: the parts of a joined table (their column edges) have the same number of columns. */
export function checkJoined(parts: ReadonlyArray<Pick<TableZone, "xs">>): Violation[] {
  const out: Violation[] = [];
  for (let i = 1; i < parts.length; i++)
    if (parts[i].xs.length !== parts[0].xs.length)
      out.push({
        invariant: "Z9",
        message: `part ${i} has ${parts[i].xs.length - 1} columns, the first ${parts[0].xs.length - 1}`,
      });
  return out;
}

/* ------------------------------------------------------------------ *
 * Formulas
 * ------------------------------------------------------------------ */

/** M1: math zones overlap no zone, and no word of the flow has its centre in one. */
export function checkMathZones(
  zones: readonly MathZone[],
  others: readonly Box[],
  flow: readonly Word[],
): Violation[] {
  const out: Violation[] = [];
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++)
      if (overlaps(zones[i].box, zones[j].box))
        out.push({ invariant: "M1", message: `math zones ${i} and ${j} overlap` });
    for (const [k, o] of others.entries())
      if (overlaps(zones[i].box, o))
        out.push({ invariant: "M1", message: `math zone ${i} overlaps zone ${k}` });
  }
  for (const w of flow) {
    const c = centreOf(w);
    const k = zones.findIndex(
      (z) => c.x > z.box.x0 && c.x < z.box.x1 && c.y > z.box.y0 && c.y < z.box.y1,
    );
    if (k >= 0)
      out.push({ invariant: "M1", message: `"${w.text}" of the flow lies in math zone ${k}` });
  }
  return out;
}

/** M2: every glyph of `words` is in exactly one leaf or sign of `node`, and no other glyph is. */
export function checkLeaves(node: MathNode, words: readonly Word[]): Violation[] {
  const out: Violation[] = [];
  const count = new Map<Glyph, number>();
  for (const g of glyphsOf(node)) count.set(g, (count.get(g) ?? 0) + 1);
  for (const w of words)
    for (const g of w.glyphs) {
      const n = count.get(g) ?? 0;
      if (n !== 1)
        out.push({
          invariant: "M2",
          message: `"${g.c}" of "${w.text}" is in ${n === 0 ? "no leaf" : `${n} places`} of the tree`,
        });
      count.delete(g);
    }
  for (const g of count.keys())
    out.push({ invariant: "M2", message: `"${g.c}" of the tree is no glyph of its words` });
  return out;
}

/**
 * How far two items of a row may overlap, in em of the larger: TeX's negative thin space (\!,
 * −3/18 em), the most it sets one item back over another.
 */
export const INK_SLACK_EM = 3 / 18;

/** The baselines of the leaves of a node: the lowest and the highest. */
function baselines(n: MathNode): { top: number; bottom: number } {
  const { top, bottom } = summaryOf(n);
  return { top, bottom };
}

const sizeOf = (n: MathNode) => summaryOf(n).size;

/**
 * M3: the items of each row run left to right and overlap by at most INK_SLACK_EM; every
 * baseline of a numerator is above every baseline of its denominator, of a superscript above
 * those of its subscript, of an upper limit above those of the lower one; a fence holds a leaf,
 * every row of a grid a glyph of the grid's size, an operator with no operand a limit.
 */
export function checkNode(node: MathNode): Violation[] {
  const out: Violation[] = [];
  const above = (a: MathNode, b: MathNode, what: string) => {
    const hi = baselines(a);
    const lo = baselines(b);
    if (hi.bottom >= lo.top)
      out.push({
        invariant: "M3",
        message: `${what}: baseline ${hi.bottom.toFixed(2)} not above ${lo.top.toFixed(2)}`,
      });
  };
  const walk = (n: MathNode) => {
    if (n.t === "row")
      for (let i = 1; i < n.items.length; i++) {
        const a = nodeBox(n.items[i - 1]);
        const b = nodeBox(n.items[i]);
        const em = Math.max(sizeOf(n.items[i - 1]), sizeOf(n.items[i]));
        if (b.x0 < a.x0 || a.x1 - b.x0 > INK_SLACK_EM * em)
          out.push({
            invariant: "M3",
            message: `items ${i - 1} and ${i} of a row overlap: ${a.x0.toFixed(2)}–${a.x1.toFixed(2)}, ${b.x0.toFixed(2)}–${b.x1.toFixed(2)}`,
          });
      }
    else if (n.t === "frac") above(n.num, n.den, "numerator over denominator");
    else if (n.t === "script" && n.sub && n.sup) above(n.sup, n.sub, "superscript over subscript");
    else if (n.t === "nary" && n.lower && n.upper)
      above(n.upper, n.lower, "upper limit over lower");
    // What an empty fence, a grid of limits and a bare operator would be. A
    // fence holds a leaf (`||M||` is `‖M‖`); every row of a grid holds a glyph of the grid's size
    // (over SCRIPT_SIZE_SHARE of its largest: a limit or a script is no row). Sizes of the glyphs
    // the reader did not mark (a marked one carries its host's), but a delimiter's (its fence's
    // size, not the text's: Word's 15 pt parentheses around 12 pt letters, nist-sp800-38d p20).
    // An operator with no operand has a limit.
    if (n.t === "fence" && !leavesOf(n.body).some((l) => l.words.length > 0))
      out.push({ invariant: "M3", message: `a fence ${n.open}${n.close} with an empty body` });
    if (n.t === "grid") {
      const own = (g: Glyph) => g.style.vert === "" && !OPENS.has(g.c) && !CLOSES.has(g.c);
      let top = 0;
      for (const g of glyphsOf(n)) if (own(g)) top = Math.max(top, g.style.size);
      const full = (c: MathNode) =>
        leavesOf(c).some((l) =>
          l.words.some((w) =>
            w.glyphs.some((g) => own(g) && g.style.size > SCRIPT_SIZE_SHARE * top),
          ),
        );
      for (const [k, r] of n.rows.entries())
        if (!r.some(full))
          out.push({ invariant: "M3", message: `row ${k} of a grid holds no glyph of its size` });
    }
    if (n.t === "nary" && n.body === null && n.lower === null && n.upper === null)
      out.push({ invariant: "M3", message: `an operator ${n.op} with no operand and no limit` });
    for (const c of childNodes(n)) walk(c);
  };
  walk(node);
  return out;
}

/** M4: a label belongs to one row and none of its words is in a node. */
export function checkLabels(rows: readonly MathRow[]): Violation[] {
  const out: Violation[] = [];
  const owner = new Map<Word, number>();
  for (const [k, r] of rows.entries())
    for (const w of r.label?.words ?? []) {
      if (owner.has(w))
        out.push({
          invariant: "M4",
          message: `label word "${w.text}" in rows ${owner.get(w)} and ${k}`,
        });
      owner.set(w, k);
    }
  const labelGlyphs = new Set([...owner.keys()].flatMap((w) => w.glyphs));
  for (const [k, r] of rows.entries())
    if (r.node)
      for (const g of glyphsOf(r.node))
        if (labelGlyphs.has(g))
          out.push({ invariant: "M4", message: `label glyph "${g.c}" in the node of row ${k}` });
  return out;
}

/**
 * M5: the words of each atom are words of its line or of the lines it absorbed, no word is in two
 * atoms, and the atoms of the line do not overlap in x. A piece cut from a word (`sourceOf`: the
 * parts of a fraction set in a line among its glyphs, `absorb`) counts as the word it was cut from.
 */
export function checkAtoms(
  atoms: readonly MathAtom[],
  line: readonly Word[],
  absorbed: readonly Word[],
  sourceOf: (w: Word) => Word | undefined = () => undefined,
): Violation[] {
  const out: Violation[] = [];
  const allowed = new Set([...line, ...absorbed]);
  const seen = new Set<Word>();
  for (const [k, a] of atoms.entries())
    for (const w of a.words) {
      const source = sourceOf(w);
      if (!allowed.has(w) && !(source && allowed.has(source)))
        out.push({ invariant: "M5", message: `"${w.text}" of atom ${k} is not of its line` });
      if (seen.has(w)) out.push({ invariant: "M5", message: `"${w.text}" is in two atoms` });
      seen.add(w);
    }
  const byX = [...atoms].sort((a, b) => a.box.x0 - b.box.x0);
  for (let i = 1; i < byX.length; i++)
    if (byX[i].box.x0 < byX[i - 1].box.x1)
      out.push({
        invariant: "M5",
        message: `atoms at ${byX[i - 1].box.x0.toFixed(2)} and ${byX[i].box.x0.toFixed(2)} overlap`,
      });
  return out;
}

/**
 * M6: every line of a math zone is a formula line, a satellite, a label line, a line set at a
 * script's size (a part of a stack the reader did not mark), or a line a fence of its row holds
 * (`fenceHolds`, the inks of the page given: a row of a matrix).
 */
export function checkZoneShares(
  zone: MathZone,
  inks: ReadonlyMap<number, InkBox> = new Map(),
): Violation[] {
  const out: Violation[] = [];
  const em = Math.max(...zone.rows.flatMap((r) => r.lines.map((l) => l.row.size)));
  for (const [k, row] of zone.rows.entries()) {
    const label = new Set(row.label?.words ?? []);
    const tall = tallDelimiters(row.lines, inks);
    for (const l of row.lines) {
      if (l.words.length > 0 && l.words.every((w) => label.has(w))) continue;
      if (l.row.size <= SCRIPT_SIZE_SHARE * em) continue;
      if (fenceHolds(tall, l, l.row.size)) continue;
      const m = lineMath(l.words.filter((w) => !label.has(w)));
      if (!m.satellite && m.share < MATH_LINE)
        out.push({
          invariant: "M6",
          message: `row ${k}: line at ${l.row.y.toFixed(2)} has a math share of ${m.share.toFixed(2)}`,
        });
    }
  }
  return out;
}

/** The breaches of M7 and M10 of each tree checked (`checkWritten`). */
const WRITTEN = new WeakMap<MathNode, readonly Violation[]>();

/**
 * M7: the linear text of a node holds every character of its leaves once, in order (the rest is
 * notation and signs), and its OMML has no empty argument that is not hidden. With M10
 * (`checkNumbersWritten`). Called only when a trace is asked for (`--check`, the dump): it writes
 * the OMML again and parses it, which the writer itself does not (`equationOmml`). Kept per tree,
 * as the writer keeps its OMML: a paragraph is built again on every layout pass.
 */
export function checkWritten(node: MathNode): readonly Violation[] {
  let out = WRITTEN.get(node);
  if (out === undefined) {
    out = [
      ...[...linearBreaches(node), ...ommlBreaches(node)].map((message) => ({
        invariant: "M7" as const,
        message,
      })),
      ...checkNumbersWritten(node),
    ];
    WRITTEN.set(node, out);
  }
  return out;
}

/**
 * M10: the digits of two words a space apart are not adjacent in what is written. For each pair
 * of numbers a tree sets a word space apart (`numbersApart`), neither the text of its equation
 * (`equationOmml`, the characters of its `m:t` runs in order) nor the text it is written as in a
 * line (`atomRuns`) holds the last digits of the one against the first digits of the other.
 */
export function checkNumbersWritten(node: MathNode): Violation[] {
  const pairs = numbersApart(node);
  if (pairs.length === 0) return [];
  const xml = equationOmml(node);
  const equation =
    xml === null ? "" : [...xml.matchAll(/<m:t[^>]*>([^<]*)<\/m:t>/g)].map((m) => m[1]).join("");
  const words = leavesOf(node)
    .flatMap((l) => l.words)
    .sort((a, b) => a.x0 - b.x0);
  const atom: MathAtom = {
    box: nodeBox(node),
    baseline: words[0]?.y ?? 0,
    node,
    words,
    lines: [words],
    bars: [],
  };
  const text = atomRuns(atom)
    .map((r) => r.text)
    .join("");
  const count = (s: string, part: string) => s.split(part).length - 1;
  const out: Violation[] = [];
  for (const [a, b] of pairs) {
    const joined = `${a.text.match(/\p{Nd}+$/u)?.[0] ?? ""}${b.text.match(/^\p{Nd}+/u)?.[0] ?? ""}`;
    // The same digits inside one word of the tree are that word's, not a join.
    const own = words.reduce((k, w) => k + count(w.text, joined), 0);
    for (const [what, written] of [
      ["equation", equation],
      ["text", text],
    ])
      if (written !== "" && count(written, joined) > own)
        out.push({
          invariant: "M10",
          message: `"${a.text}" and "${b.text}" a space apart are joined in its ${what}`,
        });
  }
  return out;
}
