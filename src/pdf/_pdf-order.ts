/**
 * Reading order of the regions of a page: an explicit graph whose edges say "read A before B", sorted
 * topologically.
 *
 * - `above`: A ends above where B starts and the two share some width (a title over a column,
 *   a paragraph over the next one);
 * - `column`: A is in a column of a band and B in the next column of the same band;
 * - `tag`: a tagged PDF puts A's text before B's in its structure tree, and the document's tags
 *   are trusted (they follow the lines of the page nearly everywhere).
 *
 * Kahn's algorithm takes, among the regions that are ready, the one the walk of `_pdf-walk.ts`
 * reaches next: down from the region just read, after what stands over it, so that one vertical
 * chain is read before the next. Where the walk has nowhere to go it starts again from the region
 * whose band starts highest, then the highest, then the leftmost. `above` is tested on the boxes
 * as the walk widens them. When nothing is ready the regions left form a cycle: the
 * lightest edge of the cycle that holds the top-most region is removed, recorded as a decision,
 * and the sort goes on. `above` weighs most: what ends above a region and shares its width is read
 * before it, whatever the tags say (a page whose tags put the headings of a panel after the text
 * below them reads them where they stand). Tags outweigh `column`, so a trusted tag order places
 * a sidebar beside the body; and `above` outweighs `column`, so a column never jumps over a title
 * above it. A side head is the exception: a region the tags call a heading, in the column before
 * a region whose top it stands beside, that the tags put after that region, keeps no tag edges
 * (producers that tag the heads of the margin column after the page's text: gao-08-705 p36,
 * gao-08-447sp p13); it is read where it stands, before the text it heads.
 */

import type { Box } from "./_pdf-geom.js";
import { quantile } from "./_pdf-metrics.js";
import {
  type Decision,
  type Edge,
  type OrderGraph,
  type Region,
  type Segmentation,
  bandPath,
} from "./_pdf-model.js";
import { walkLinks, walkNext } from "./_pdf-walk.js";

/** A ends above B when A's bottom is at most this far below B's top, em. */
export const ABOVE_SLACK_EM = 0.3;
/** …and they share at least this share of the narrower one's width. */
export const ABOVE_OVERLAP = 0.1;
/** A region takes part in tag edges when this share of its words is tagged. */
export const TAGGED_SHARE = 0.8;
/** The tag blocks of a region are its words' blocks from this quantile… */
export const TAG_LOW_Q = 0.1;
/** …to this one. */
export const TAG_HIGH_Q = 0.9;
/** Tags are trusted when this share of neighbouring lines in regions follow their order… */
export const TAG_TRUST = 0.95;
/** …measured on at least this many pairs of lines: a few lines say nothing. */
export const TAG_MIN_PAIRS = 10;

/** A region is a heading by its tags when this share of its words is tagged as one. */
export const HEAD_SHARE = 0.5;

export const WEIGHTS: Record<Edge["kind"], number> = { above: 5, column: 2, tag: 3 };

const width = (b: Box) => b.x1 - b.x0;

/** P10–P90 of the tag blocks of a region's words, or null when too few are tagged. */
function tagRange(region: Region): [number, number] | null {
  const blocks = region.words.flatMap((w) => (w.tag ? [w.tag.block] : []));
  if (blocks.length === 0 || blocks.length < TAGGED_SHARE * region.words.length) return null;
  return [quantile(blocks, TAG_LOW_Q), quantile(blocks, TAG_HIGH_Q)];
}

export interface OrderOptions {
  /** The document's tags follow its lines (see `tagsTrusted`): add tag edges. */
  tags: boolean;
  /** Width of the page, points: how far the walk may widen a box. */
  width: number;
  /** Drawn vertical rules of the page: the walk reads no row across one nor widens past one. */
  vrules?: readonly Box[];
}

/** A ends above B (boxes `a`, `b`, measured in the smaller em of the two) and shares its width. */
function standsAbove(a: Box, b: Box, em: number): boolean {
  const shared = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  return (
    a.y1 <= b.y0 + ABOVE_SLACK_EM * em &&
    shared >= ABOVE_OVERLAP * Math.min(width(a), width(b)) &&
    shared > 0
  );
}

/** Whether the tags make `region` a heading: HEAD_SHARE of its words are tagged as one. */
function taggedHeading(region: Region): boolean {
  const heads = region.words.filter((w) => w.tag && w.tag.heading > 0).length;
  return heads > 0 && heads >= HEAD_SHARE * region.words.length;
}

/**
 * The edges between the regions of a page, `above` tested on `boxes` (by region index). A side
 * head the tags put after the region beside it (`a` in the column before `b`, its top no lower
 * than `b`'s) takes part in no tag edge: the geometry places it.
 */
function edgesOf(seg: Segmentation, options: OrderOptions, boxes: readonly Box[]): Edge[] {
  const { regions, bands } = seg;
  const edges: Edge[] = [];
  const paths = regions.map((r) => bandPath(r, bands));
  const tags = options.tags ? regions.map(tagRange) : regions.map(() => null);
  const next = (i: number, j: number) =>
    paths[i].some((p) => paths[j].some((q) => q.band === p.band && q.col === p.col + 1));
  const sideHead = (i: number, j: number) => {
    const [a, b] = [regions[i], regions[j]];
    const ta = tags[i];
    const tb = tags[j];
    return (
      ta !== null &&
      tb !== null &&
      tb[1] < ta[0] &&
      next(i, j) &&
      a.box.y0 <= b.box.y0 + ABOVE_SLACK_EM * Math.min(a.scale.em, b.scale.em) &&
      taggedHeading(a)
    );
  };
  const heads = regions.flatMap((_, i) => (regions.some((_, j) => sideHead(i, j)) ? [i] : []));
  for (const i of heads) tags[i] = null;
  for (const [i, a] of regions.entries())
    for (const [j, b] of regions.entries()) {
      if (i === j) continue;
      if (standsAbove(boxes[i], boxes[j], Math.min(a.scale.em, b.scale.em)))
        edges.push({ from: a.id, to: b.id, kind: "above", weight: WEIGHTS.above });
      if (next(i, j)) edges.push({ from: a.id, to: b.id, kind: "column", weight: WEIGHTS.column });
      const ta = tags[i];
      const tb = tags[j];
      if (ta && tb && ta[1] < tb[0])
        edges.push({ from: a.id, to: b.id, kind: "tag", weight: WEIGHTS.tag });
    }
  return edges;
}

/** Strongly connected component of `start` in the graph of `edges` over `alive` nodes. */
function componentOf(start: number, alive: Set<number>, edges: Edge[]): Set<number> {
  const reach = (from: number, forward: boolean) => {
    const seen = new Set([from]);
    const stack = [from];
    while (stack.length) {
      const n = stack.pop() as number;
      for (const e of edges) {
        const [x, y] = forward ? [e.from, e.to] : [e.to, e.from];
        if (x === n && alive.has(y) && !seen.has(y)) {
          seen.add(y);
          stack.push(y);
        }
      }
    }
    return seen;
  };
  const ahead = reach(start, true);
  const behind = reach(start, false);
  return new Set([...ahead].filter((n) => behind.has(n)));
}

/** The reading order of the regions of `seg`. */
export function orderRegions(seg: Segmentation, options: OrderOptions): OrderGraph {
  const { regions, bands } = seg;
  const nodes = regions.map((r) => r.id);
  const columns = new Map(regions.map((r) => [r.id, bandPath(r, bands)]));
  const inBands = new Map([...columns].map(([id, path]) => [id, path.map((p) => p.band)]));
  const walk = walkLinks(
    regions.map((r) => ({ id: r.id, box: r.box, columns: columns.get(r.id) ?? [] })),
    {
      width: options.width,
      vrules: options.vrules ?? [],
      above: (a, b, i, j) => standsAbove(a, b, Math.min(regions[i].scale.em, regions[j].scale.em)),
    },
  );
  const edges = edgesOf(seg, options, walk.boxes);
  // Sort key: the top of the outermost band the region is in (its own top outside bands).
  const top = new Map<number, number>();
  const outer = regions.map((r) => bandPath(r, bands)[0]?.band ?? -1);
  for (const [i, r] of regions.entries())
    if (outer[i] >= 0) top.set(outer[i], Math.min(top.get(outer[i]) ?? r.box.y0, r.box.y0));
  const outerOf = new Map(
    regions.flatMap((r, i) => (outer[i] >= 0 ? [[r.id, outer[i]] as const] : [])),
  );
  const key = new Map(
    regions.map((r, i) => [
      r.id,
      [outer[i] >= 0 ? (top.get(outer[i]) as number) : r.box.y0, r.box.y0, r.box.x0, r.id],
    ]),
  );
  const before = (a: number, b: number) => {
    const ka = key.get(a) as number[];
    const kb = key.get(b) as number[];
    for (let k = 0; k < ka.length; k++) if (ka[k] !== kb[k]) return ka[k] < kb[k];
    return false;
  };

  let live = [...edges];
  const removed: Decision<Edge>[] = [];
  const alive = new Set(nodes);
  const order: number[] = [];
  const path: number[] = [];
  while (alive.size) {
    const blocked = new Set(live.filter((e) => alive.has(e.from)).map((e) => e.to));
    const waitsOn = (n: number) =>
      live
        .filter((e) => e.to === n && alive.has(e.from))
        .map((e) => e.from)
        .sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0));
    const head = () => {
      let best: number | null = null;
      for (const n of alive) if (!blocked.has(n) && (best === null || before(n, best))) best = n;
      return best;
    };
    // The tops of the page's bands still to read.
    const open = new Set<number>();
    for (const n of alive) if (outerOf.get(n) !== undefined) open.add(outerOf.get(n) as number);
    const early = (n: number) => {
      const own = outerOf.get(n);
      if (own === undefined) return false;
      const t = top.get(own) as number;
      return [...open].some((b) => b !== own && (top.get(b) as number) < t);
    };
    const state = { alive, blocked, waitsOn, bands: (n: number) => inBands.get(n) ?? [], early };
    const next = walkNext(path, order, walk.links, state, head);
    if (next !== null) {
      order.push(next);
      alive.delete(next);
      path.push(next);
      continue;
    }
    // A cycle: break it at its lightest edge. Every region left waits for another one, so going
    // back from the top-most region along the edges it waits on comes round to a cycle.
    let first: number | null = null;
    for (const n of alive) if (first === null || before(n, first)) first = n;
    const seen = new Set<number>();
    let at = first as number;
    while (!seen.has(at)) {
      seen.add(at);
      let back: number | null = null;
      for (const e of live)
        if (e.to === at && alive.has(e.from) && (back === null || before(e.from, back)))
          back = e.from;
      at = back as number;
    }
    const comp = componentOf(at, alive, live);
    const inside = live
      .filter((e) => comp.has(e.from) && comp.has(e.to))
      .sort((a, b) => a.weight - b.weight || a.from - b.from || a.to - b.to);
    const cut = inside[0];
    removed.push({
      value: cut,
      evidence: [
        {
          rule: "lightest edge of a cycle",
          value: cut.weight,
          limit: inside[inside.length - 1].weight,
          unit: "count",
          pass: true,
        },
      ],
    });
    live = live.filter((e) => e !== cut);
  }
  return { nodes, edges, removed, order };
}

/**
 * Whether a document's tags give its reading order: TAG_TRUST of the pairs of neighbouring lines
 * inside regions (top down) have non-decreasing tag blocks. `lines` gives, per region, the tag
 * block of each line in order (0 for a line without one).
 */
export function tagsTrusted(lines: Iterable<readonly number[]>): boolean {
  let pairs = 0;
  let good = 0;
  for (const blocks of lines)
    for (let i = 1; i < blocks.length; i++) {
      if (blocks[i - 1] <= 0 || blocks[i] <= 0) continue;
      pairs++;
      if (blocks[i] >= blocks[i - 1]) good++;
    }
  return pairs >= TAG_MIN_PAIRS && good >= TAG_TRUST * pairs;
}
