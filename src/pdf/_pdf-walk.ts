/**
 * Which ready region the order graph reads next: the walk of Docling's rule-based reading order
 * (`docling/models/postprocessing/reading_order_rb.py`, MIT, Copyright The Docling Contributors,
 * at revision a0bd0155522ad8d058d78a642f65b7fb4335a652; see oss/THIRD_PARTY_NOTICES.md), ported
 * as a preference among the regions the graph allows, not as a graph of its own.
 *
 * Docling links each box to the boxes directly under it (above it and sharing width, with nothing
 * between) and to the box right of it in the same row; it reads from a head down, depth first,
 * and before reading a box it climbs to the highest box over it not yet read. One vertical chain
 * is finished before the next is started: the columns of a form or of an org chart that stand in
 * no band are read one by one instead of line by line across the page.
 *
 * Before the links are made a narrow box is widened to the width of the one box directly above
 * or below it (a short heading over a paragraph, a label over a field) when that adds at most
 * `DILATE_SHARE` of the page's width on each side and overlaps no other box: it then stands over
 * what its paragraph stands over.
 *
 * What is ported: the links (`_init_l2r_map`, `_init_ud_maps`), the widening
 * (`_do_horizontal_dilation` and its clamping at drawn rules), the order of links
 * (`PageElement.__lt__`) and the walk (`_depth_first_search_downwards` and `_upwards`). What is
 * ours: "above" is the order graph's `above` test, a box's place in the PDF's text is the smallest
 * glyph id in it (the region's id), columns of a band are never one row (the band orders them),
 * and the walk only chooses among the regions the graph has made ready.
 */

import type { Box } from "./_pdf-geom.js";

/** A box is widened by at most this share of the page's width on each side. */
export const DILATE_SHARE = 0.15;
/** Two boxes side by side are one row when their heights overlap by this share of their union. */
export const ROW_IOU = 0.8;

/** A region as the walk sees it. */
export interface WalkNode {
  readonly id: number;
  readonly box: Box;
  /** The bands it is a column of, outermost first (none outside bands). */
  readonly columns: readonly { readonly band: number; readonly col: number }[];
}

export interface WalkContext {
  /** Width of the page, points. */
  readonly width: number;
  /** Drawn vertical rules: no row is read across one, no box is widened past one. */
  readonly vrules: readonly Box[];
  /** Whether `a` stands above `b` (the order graph's `above` test, on the boxes given). */
  readonly above: (a: Box, b: Box, ia: number, ib: number) => boolean;
}

/** The links of the walk: what is directly under each region, and what is directly over it. */
export interface WalkLinks {
  readonly down: ReadonlyMap<number, readonly number[]>;
  readonly up: ReadonlyMap<number, readonly number[]>;
}

const sharesX = (a: Box, b: Box) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0);
const intersects = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Docling's order of the neighbours of a box: the higher of two that share width, else the left. */
function before(a: Box, b: Box): boolean {
  return sharesX(a, b) ? a.y1 < b.y1 : a.x0 < b.x0;
}

/** Share of the union of the two heights that both cover. */
function heightIou(a: Box, b: Box): number {
  const inter = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const union = Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0);
  return inter > 0 && union > 0 ? inter / union : 0;
}

/** A drawn vertical rule stands in the gap between `a` and `b` (left to right) along both. */
function ruleBetween(a: Box, b: Box, vrules: readonly Box[]): boolean {
  const top = Math.max(a.y0, b.y0);
  const bottom = Math.min(a.y1, b.y1);
  if (top >= bottom) return false;
  const left = Math.min(a.x1, b.x1);
  const right = Math.max(a.x0, b.x0);
  return vrules.some((r) => left <= r.x0 && r.x0 <= right && r.y0 < bottom && top < r.y1);
}

/** Two regions are columns of one band. */
function sideBySide(a: WalkNode, b: WalkNode): boolean {
  return a.columns.some((p) => b.columns.some((q) => q.band === p.band && q.col !== p.col));
}

/**
 * The rows: `b` follows `a` in the row when `b` is the next region in the PDF's text, stands
 * wholly right of `a` at nearly its height, and neither a region nor a drawn rule is between them.
 * Columns of one band are no row. Returns left → right.
 */
function rowsOf(nodes: readonly WalkNode[], boxes: readonly Box[], vrules: readonly Box[]) {
  const right = new Map<number, number>();
  const order = nodes
    .map((n, i) => [n.id, i] as const)
    .filter(([id]) => id >= 0)
    .sort((p, q) => p[0] - q[0]);
  for (let k = 0; k + 1 < order.length; k++) {
    const i = order[k][1];
    const j = order[k + 1][1];
    const a = boxes[i];
    const b = boxes[j];
    if (!(a.x1 <= b.x0) || heightIou(a, b) < ROW_IOU) continue;
    if (sideBySide(nodes[i], nodes[j])) continue;
    if (ruleBetween(a, b, vrules)) continue;
    const top = Math.max(a.y0, b.y0);
    const bottom = Math.min(a.y1, b.y1);
    const between = boxes.some(
      (w, m) => m !== i && m !== j && a.x1 < w.x1 && w.x0 < b.x0 && top < w.y1 && w.y0 < bottom,
    );
    if (!between) right.set(i, j);
  }
  return right;
}

/** Up and down links by index, over `boxes`, with the rows `right` (by index). */
function linksOf(
  nodes: readonly WalkNode[],
  boxes: readonly Box[],
  right: ReadonlyMap<number, number>,
  above: WalkContext["above"],
): { up: number[][]; down: number[][] } {
  const n = nodes.length;
  const up: number[][] = Array.from({ length: n }, () => []);
  const down: number[][] = Array.from({ length: n }, () => []);
  const link = (i: number, j: number) => {
    if (!down[i].includes(j)) down[i].push(j);
    if (!up[j].includes(i)) up[j].push(i);
  };
  const left = new Map([...right].map(([i, j]) => [j, i]));
  const over: boolean[][] = boxes.map((a, i) => boxes.map((b, j) => i !== j && above(a, b, i, j)));
  for (let j = 0; j < n; j++) {
    const partner = left.get(j);
    if (partner !== undefined) link(partner, j);
    for (let i = 0; i < n; i++) {
      if (!over[i][j]) continue;
      // Nothing between: no region under `i` and over `j` that shares the width of either.
      const cut = boxes.some(
        (w, m) =>
          m !== i &&
          m !== j &&
          over[i][m] &&
          over[m][j] &&
          (sharesX(w, boxes[i]) || sharesX(w, boxes[j])),
      );
      if (cut) continue;
      // A row is entered from its left end and left from its right end.
      let k = i;
      while (right.has(k)) k = right.get(k) as number;
      if (k !== j) link(k, j);
    }
  }
  const order = (list: number[]) =>
    list.sort((p, q) =>
      before(boxes[p], boxes[q]) ? -1 : before(boxes[q], boxes[p]) ? 1 : nodes[p].id - nodes[q].id,
    );
  for (const list of up) order(list);
  for (const list of down) order(list);
  return { up, down };
}

/** `x0`, `x1` clamped at the drawn rules beside `box` along its height. */
function clamp(box: Box, x0: number, x1: number, vrules: readonly Box[]): [number, number] {
  let lo = x0;
  let hi = x1;
  for (const r of vrules) {
    if (r.y1 <= box.y0 || box.y1 <= r.y0) continue;
    if (lo < r.x0 && r.x0 <= box.x0) lo = Math.max(lo, r.x0);
    if (box.x1 <= r.x0 && r.x0 < hi) hi = Math.min(hi, r.x0);
  }
  return [lo, hi];
}

/**
 * The boxes widened: each to the width of the one box directly over it and the one directly under
 * it, where the link is one to one both ways, the box grows by at most `DILATE_SHARE` of the page
 * on each side, and the widened box overlaps no other region.
 */
export function dilate(
  boxes: readonly Box[],
  links: { up: number[][]; down: number[][] },
  ctx: Pick<WalkContext, "width" | "vrules">,
): Box[] {
  const limit = DILATE_SHARE * ctx.width;
  const oneToOne = (hi: number, lo: number) =>
    links.down[hi].length === 1 &&
    links.down[hi][0] === lo &&
    links.up[lo].length === 1 &&
    links.up[lo][0] === hi;
  return boxes.map((box, i) => {
    let x0 = box.x0;
    let x1 = box.x1;
    for (const [hi, lo, other] of [
      [links.up[i][0], i, links.up[i][0]],
      [i, links.down[i][0], links.down[i][0]],
    ] as const) {
      if (other === undefined || !oneToOne(hi, lo)) continue;
      const [a, b] = clamp(
        box,
        Math.min(x0, boxes[other].x0),
        Math.max(x1, boxes[other].x1),
        ctx.vrules,
      );
      if (x0 - a > limit || b - x1 > limit) return box;
      x0 = a;
      x1 = b;
    }
    if (x0 === box.x0 && x1 === box.x1) return box;
    const wide = { x0, y0: box.y0, x1, y1: box.y1 };
    return boxes.some((b, j) => j !== i && intersects(b, wide)) ? box : wide;
  });
}

/**
 * The walk's links over the regions: rows, then the links over the boxes as they are, the
 * widening, and the links again over the widened boxes. Returns them by region id with the
 * widened boxes (by index), which the order graph's `above` edges are taken from.
 */
export function walkLinks(
  nodes: readonly WalkNode[],
  ctx: WalkContext,
): { links: WalkLinks; boxes: Box[] } {
  const plain = nodes.map((n) => n.box);
  const right = rowsOf(nodes, plain, ctx.vrules);
  const first = linksOf(nodes, plain, right, ctx.above);
  const boxes = dilate(plain, first, ctx);
  const { up, down } = linksOf(nodes, boxes, right, ctx.above);
  const byId = (lists: number[][]) =>
    new Map(lists.map((list, i) => [nodes[i].id, list.map((j) => nodes[j].id)]));
  return { links: { up: byId(up), down: byId(down) }, boxes };
}

/** What the walk needs to know of the regions still to read. */
export interface WalkState {
  readonly alive: ReadonlySet<number>;
  /** The regions that still wait on another. */
  readonly blocked: ReadonlySet<number>;
  /** What a region waits on, best first. */
  readonly waitsOn: (n: number) => number[];
  /** The bands a region is a column of (`WalkNode.columns`), by id. */
  readonly bands: (n: number) => readonly number[];
  /** A band of the page above the region's own is still to read. */
  readonly early: (n: number) => boolean;
}

/**
 * The next region of the walk among those still to read, null when none is ready. `path` is the
 * walk's stack of regions read, the last on top; regions whose links lead to nothing readable are
 * taken off it. When the stack is empty the walk starts again from `head`, the ready region the
 * order graph's own key prefers, or from the left end of its row. `read` lists the regions read.
 * The walk does not go from a band it has begun to a region outside it while a column of the band
 * is still to read: the band is a stripe of the page read whole (a column of it shares no width
 * with the next one, so no edge says so). Nor does it go into a band while one above it is still
 * to read (`early`): bands are read down the page.
 */
export function walkNext(
  path: number[],
  read: readonly number[],
  links: WalkLinks,
  state: WalkState,
  head: () => number | null,
): number | null {
  const { alive, blocked, waitsOn, bands, early } = state;
  // The bands begun and not finished: the walk stays in them.
  const open = new Set<number>();
  for (const n of alive) for (const b of bands(n)) open.add(b);
  const begun = new Set<number>();
  for (const n of read) for (const b of bands(n)) if (open.has(b)) begun.add(b);
  const outside = (n: number) => {
    const own = bands(n);
    return [...begun].some((b) => !own.includes(b)) || early(n);
  };
  const climb = (start: number): number | null => {
    const walked = new Set([start]);
    let k = start;
    for (;;) {
      // Climb to the highest region over it not yet read, as Docling does…
      const over = (links.up.get(k) ?? []).find((p) => alive.has(p) && !walked.has(p));
      if (over !== undefined) {
        walked.add(over);
        k = over;
        continue;
      }
      if (!blocked.has(k)) return k;
      // …and on through what the graph makes it wait on.
      const wait = waitsOn(k).find((p) => !walked.has(p));
      if (wait === undefined) return null;
      walked.add(wait);
      k = wait;
    }
  };
  while (path.length) {
    const top = path[path.length - 1];
    for (const child of links.down.get(top) ?? []) {
      if (!alive.has(child) || outside(child)) continue;
      const k = climb(child);
      if (k !== null && !outside(k)) return k;
    }
    path.pop();
  }
  const start = head();
  return start === null ? null : (climb(start) ?? start);
}
