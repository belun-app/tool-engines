/** Reading order of regions (_pdf-order.ts): edges, tags, cycles and tie-breaks. */
import { describe, expect, it } from "vitest";
import type { Box } from "./_pdf-geom.js";
import { checkOrder } from "./_pdf-invariants.js";
import type { Band, Region, Segmentation } from "./_pdf-model.js";
import { orderRegions, tagsTrusted } from "./_pdf-order.js";
import type { Word } from "./_pdf-page.js";
import { walkLinks } from "./_pdf-walk.js";

const SCALE = { em: 10, gap: 2.5, step: 12 };

/** A region of `n` words tagged with blocks `blocks` (cycled), at the given box. */
function region(
  id: number,
  box: [number, number, number, number],
  o: { band?: number; col?: number; blocks?: number[]; heading?: number } = {},
): Region {
  const words: Word[] = Array.from({ length: 10 }, (_, i) => {
    const block = o.blocks?.[i % o.blocks.length];
    const tag = block
      ? {
          block,
          heading: o.heading ?? 0,
          note: 0,
          reference: false,
          table: 0,
          row: 0,
          headerCell: false,
          toc: false,
          caption: 0,
          figure: 0,
        }
      : undefined;
    return {
      glyphs: [],
      x0: box[0],
      x1: box[2],
      y: box[1] + 10,
      size: 10,
      text: "w",
      tag,
    };
  });
  return {
    id,
    box: { x0: box[0], y0: box[1], x1: box[2], y1: box[3] },
    cut: { x0: box[0], y0: box[1], x1: box[2], y1: box[3] },
    frame: { x0: box[0], x1: box[2] },
    role: { value: "body", evidence: [] },
    band: o.band ?? -1,
    col: o.col ?? -1,
    words,
    obstacles: [],
    scale: SCALE,
  };
}

const band = (id: number, parent = -1, parentCol = -1): Band => ({
  id,
  parent,
  parentCol,
  spans: [
    { x0: 50, x1: 290 },
    { x0: 310, x1: 550 },
  ],
  gutters: [{ x0: 290, x1: 310, y0: 0, y1: 792 }],
  evidence: [],
});

function order(seg: Segmentation, tags = false): number[] {
  const graph = orderRegions(seg, { tags, width: 612 });
  expect(checkOrder(graph)).toEqual([]);
  return [...graph.order];
}

describe("orderRegions", () => {
  it("reads a title, then the columns of a band left to right, then what is below", () => {
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(30, [310, 100, 550, 500], { band: 0, col: 1 }),
        region(20, [50, 100, 290, 520], { band: 0, col: 0 }),
        region(10, [50, 50, 550, 80]),
        region(40, [50, 540, 550, 600]),
      ],
      bands: [band(0)],
    };
    expect(order(seg)).toEqual([10, 20, 30, 40]);
    const graph = orderRegions(seg, { tags: false, width: 612 });
    const kinds = new Set(graph.edges.map((e) => `${e.from}>${e.to}:${e.kind}`));
    expect(kinds.has("10>20:above")).toBe(true);
    expect(kinds.has("20>30:column")).toBe(true);
    expect(kinds.has("30>40:above")).toBe(true);
    expect(graph.removed).toEqual([]);
  });

  it("reads a column of a nested band within its column", () => {
    // Column 0 of band 0 holds band 1 (two narrow columns) under a heading.
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(50, [310, 100, 550, 500], { band: 0, col: 1 }),
        region(10, [50, 100, 290, 120], { band: 0, col: 0 }),
        region(20, [50, 130, 160, 500], { band: 1, col: 0 }),
        region(30, [180, 130, 290, 500], { band: 1, col: 1 }),
      ],
      bands: [band(0), band(1, 0, 0)],
    };
    expect(order(seg)).toEqual([10, 20, 30, 50]);
  });

  it("follows trusted tags over the geometry, and ignores untrusted ones", () => {
    // A sidebar on the left that the tags put after the body on the right.
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(1, [50, 100, 200, 400], { band: 0, col: 0, blocks: [90, 91, 92] }),
        region(2, [220, 100, 550, 700], { band: 0, col: 1, blocks: [10, 11, 12, 13] }),
      ],
      bands: [band(0)],
    };
    expect(order(seg, false)).toEqual([1, 2]);
    const graph = orderRegions(seg, { tags: true, width: 612 });
    expect(graph.order).toEqual([2, 1]);
    expect(graph.removed.map((d) => d.value.kind)).toEqual(["column"]);
    expect(checkOrder(graph)).toEqual([]);
  });

  it("reads a side head before the text beside it when the tags put the heads after the page", () => {
    // gao-08-705 p36: two sections, each a head in the margin column beside the top of its text;
    // the tags read both texts, then both heads.
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(1, [50, 100, 200, 140], { band: 0, col: 0, blocks: [90], heading: 2 }),
        region(2, [220, 101, 550, 380], { band: 0, col: 1, blocks: [10, 11, 12] }),
        region(3, [50, 400, 200, 460], { band: 1, col: 0, blocks: [91], heading: 2 }),
        region(4, [220, 401, 550, 700], { band: 1, col: 1, blocks: [20, 21] }),
      ],
      bands: [band(0), band(1)],
    };
    const graph = orderRegions(seg, { tags: true, width: 612 });
    expect(graph.order).toEqual([1, 2, 3, 4]);
    expect(graph.removed).toEqual([]);
    expect(graph.edges.some((e) => e.kind === "tag" && (e.to === 1 || e.to === 3))).toBe(false);
    expect(checkOrder(graph)).toEqual([]);
    // A head beside the middle of a text the tags read whole first keeps its tags.
    const middle: Segmentation = {
      gutters: [],
      regions: [
        region(1, [50, 300, 200, 340], { band: 0, col: 0, blocks: [90], heading: 2 }),
        region(2, [220, 100, 550, 700], { band: 0, col: 1, blocks: [10, 11, 12] }),
      ],
      bands: [band(0)],
    };
    expect(orderRegions(middle, { tags: true, width: 612 }).order).toEqual([2, 1]);
  });

  it("reads what stands above first, even against trusted tags", () => {
    // A heading tagged after the text under it stays above it.
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(1, [50, 100, 550, 120], { blocks: [90] }),
        region(2, [50, 130, 550, 400], { blocks: [10, 11, 12] }),
      ],
      bands: [],
    };
    const graph = orderRegions(seg, { tags: true, width: 612 });
    expect(graph.order).toEqual([1, 2]);
    expect(graph.removed.map((d) => d.value.kind)).toEqual(["tag"]);
  });

  it("breaks a cycle at its lightest edge, the same way every time", () => {
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(1, [50, 100, 290, 300], { band: 0, col: 0, blocks: [50] }),
        region(2, [310, 100, 550, 300], { band: 0, col: 1, blocks: [5] }),
        region(3, [50, 320, 550, 400], { blocks: [60] }),
      ],
      bands: [band(0)],
    };
    // tag 2 → 1 against column 1 → 2: the column edge goes; 3 is below both.
    const a = orderRegions(seg, { tags: true, width: 612 });
    const b = orderRegions(
      { ...seg, regions: [...seg.regions].reverse() },
      { tags: true, width: 612 },
    );
    expect(a.removed).toHaveLength(1);
    expect(a.removed[0].value).toMatchObject({ from: 1, to: 2, kind: "column" });
    expect(a.removed[0].evidence[0].rule).toBe("lightest edge of a cycle");
    expect(b.order).toEqual(a.order);
    expect(checkOrder(a)).toEqual([]);
  });

  it("finds the cycle when the top-most region only waits on one", () => {
    // A (right column, highest) waits on B; B and C wait on each other (above against tag).
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(1, [310, 100, 550, 250], { band: 0, col: 1 }),
        region(2, [50, 150, 290, 250], { band: 0, col: 0, blocks: [50] }),
        region(3, [50, 300, 290, 400], { blocks: [5] }),
      ],
      bands: [band(0)],
    };
    const graph = orderRegions(seg, { tags: true, width: 612 });
    expect(graph.removed.map((d) => d.value)).toMatchObject([{ from: 3, to: 2, kind: "tag" }]);
    expect(graph.order).toEqual([2, 1, 3]);
  });

  it("breaks ties by band top, then top, then left, then id", () => {
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(7, [300, 100, 400, 200]),
        region(3, [50, 100, 150, 200]),
        region(5, [50, 100, 150, 200]),
      ],
      bands: [],
    };
    expect(order(seg)).toEqual([3, 5, 7]);
  });

  it("reads one chain of boxes down before the next when they stand in no band", () => {
    // Two columns of boxes of an org chart, the right one set a little lower: by height alone
    // they interleave (1, 4, 2, 5, 3, 6).
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(1, [50, 100, 200, 150]),
        region(2, [50, 200, 200, 250]),
        region(3, [50, 300, 200, 350]),
        region(4, [300, 120, 450, 170]),
        region(5, [300, 220, 450, 270]),
        region(6, [300, 320, 450, 370]),
      ],
      bands: [],
    };
    expect(order(seg)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("reads a row of boxes from its left end, as the PDF writes it", () => {
    // Two rows of form fields, the right field of each set 2 pt higher than the left one.
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(1, [50, 100, 200, 130]),
        region(2, [250, 98, 400, 128]),
        region(3, [50, 150, 200, 180]),
        region(4, [250, 148, 400, 178]),
      ],
      bands: [],
    };
    expect(order(seg)).toEqual([1, 2, 3, 4]);
  });

  it("reads a chain down before a box beside it that starts higher than its next box", () => {
    // A short heading over its paragraph, and a box on the right starting between the two.
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(1, [50, 100, 120, 110]),
        region(2, [50, 120, 200, 200]),
        region(9, [300, 105, 450, 300]),
      ],
      bands: [],
    };
    expect(order(seg)).toEqual([1, 2, 9]);
  });
});

describe("orderRegions: bands", () => {
  it("reads a band before the band below it, though a box over both leads down to the lower", () => {
    // A heading over a band whose left column is empty and a band whose left column holds the
    // number of the next item: the heading's link down goes to the number.
    const seg: Segmentation = {
      gutters: [],
      regions: [
        region(0, [68, 90, 274, 134]),
        region(1, [96, 146, 527, 181], { band: 0, col: 1 }),
        region(2, [68, 219, 82, 228], { band: 1, col: 0 }),
        region(3, [96, 219, 527, 265], { band: 1, col: 1 }),
      ],
      bands: [band(0), band(1)],
    };
    expect(order(seg)).toEqual([0, 1, 2, 3]);
  });
});

describe("walkLinks", () => {
  // The order graph's test: above, sharing a tenth of the narrower width.
  const above = (a: Box, b: Box) => {
    const shared = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    return a.y1 <= b.y0 && shared > 0 && shared >= 0.1 * Math.min(a.x1 - a.x0, b.x1 - b.x0);
  };
  const node = (id: number, x0: number, y0: number, x1: number, y1: number) => ({
    id,
    box: { x0, y0, x1, y1 },
    columns: [],
  });

  it("widens a short heading to the width of its one paragraph", () => {
    const { boxes, links } = walkLinks([node(1, 50, 100, 120, 110), node(2, 50, 120, 200, 200)], {
      width: 612,
      vrules: [],
      above,
    });
    expect(boxes[0]).toEqual({ x0: 50, y0: 100, x1: 200, y1: 110 });
    expect(links.down.get(1)).toEqual([2]);
    expect(links.up.get(2)).toEqual([1]);
  });

  it("does not widen a box by more than 0.15 of the page, past a drawn rule, or over a box", () => {
    const pair = [node(1, 50, 100, 120, 110), node(2, 50, 120, 300, 200)];
    expect(walkLinks(pair, { width: 612, vrules: [], above }).boxes[0].x1).toBe(120);
    const near = [node(1, 50, 100, 120, 110), node(2, 50, 120, 200, 200)];
    const rule = { x0: 160, y0: 90, x1: 160, y1: 210 };
    expect(walkLinks(near, { width: 612, vrules: [rule], above }).boxes[0].x1).toBe(160);
    const beside = [...near, node(3, 195, 100, 400, 115)];
    expect(walkLinks(beside, { width: 612, vrules: [], above }).boxes[0].x1).toBe(120);
  });

  it("links a row only between neighbours in the PDF's text with nothing between them", () => {
    const row = [node(1, 50, 100, 150, 130), node(2, 200, 100, 300, 130)];
    expect(walkLinks(row, { width: 612, vrules: [], above }).links.down.get(1)).toEqual([2]);
    const apart = [
      node(1, 50, 100, 150, 130),
      node(3, 200, 100, 300, 130),
      node(2, 400, 0, 500, 20),
    ];
    expect(walkLinks(apart, { width: 612, vrules: [], above }).links.down.get(1)).toEqual([]);
    const ruled = { x0: 175, y0: 90, x1: 175, y1: 140 };
    expect(walkLinks(row, { width: 612, vrules: [ruled], above }).links.down.get(1)).toEqual([]);
  });
});

describe("tagsTrusted", () => {
  it("trusts tags that follow the lines and distrusts a scramble", () => {
    const good = Array.from({ length: 4 }, (_, r) =>
      Array.from({ length: 10 }, (_, i) => r * 100 + i),
    );
    expect(tagsTrusted(good)).toBe(true);
    const bad = good.map((l) => [...l].reverse());
    expect(tagsTrusted(bad)).toBe(false);
    expect(tagsTrusted([[1, 2, 3]])).toBe(false);
  });
});
