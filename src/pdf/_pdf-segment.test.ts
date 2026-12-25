/**
 * Region segmenter (_pdf-segment.ts) on synthetic pages: the hard cases, and properties
 * that must hold on any page (glyph conservation, disjoint regions, scale and translation and
 * word order not changing the result).
 */
import { describe, expect, it } from "vitest";
import { RECUT_BASE, RECUT_PER_STRIP, cutUntilSettled } from "./_pdf-blocks.js";
import { checkDisjoint, checkOrder, checkPartition } from "./_pdf-invariants.js";
import { page, seeded, transformed } from "./_pdf-model.fixture.js";
import type { PageModel, Region, Segmentation } from "./_pdf-model.js";
import { orderRegions } from "./_pdf-order.js";
import { segmentPage } from "./_pdf-segment.js";

const FRAME = { x0: 50, x1: 562 };

function segment(model: PageModel, frame = FRAME): Segmentation {
  const seg = segmentPage(model, { frame });
  const broken = [...checkPartition(seg.regions, model.words), ...checkDisjoint(seg.regions)];
  if (broken.length) throw new Error(broken.map((v) => `${v.invariant} ${v.message}`).join("\n"));
  return seg;
}

/** Regions in reading order. */
function ordered(seg: Segmentation): Region[] {
  const graph = orderRegions(seg, { tags: false, width: 612 });
  const broken = checkOrder(graph);
  if (broken.length) throw new Error(broken.map((v) => v.message).join("\n"));
  const byId = new Map(seg.regions.map((r) => [r.id, r]));
  return graph.order.map((id) => byId.get(id) as Region);
}

const firstWord = (r: Region) =>
  [...r.words].sort((a, b) => a.y - b.y || a.x0 - b.x0)[0]?.text ?? "";

/** Columns of equal width between FRAME's edges with gutters of `gutter` points. */
function columns(n: number, gutter: number): Array<[number, number]> {
  const w = (FRAME.x1 - FRAME.x0 - (n - 1) * gutter) / n;
  return Array.from({ length: n }, (_, i) => {
    const x0 = FRAME.x0 + i * (w + gutter);
    return [x0, x0 + w];
  });
}

describe("segmentPage: columns", () => {
  it("leaves one column whole", () => {
    const seg = segment(page().column(50, 562, 30).build());
    expect(seg.regions).toHaveLength(1);
    expect(seg.bands).toHaveLength(0);
  });

  for (const n of [2, 3, 4]) {
    it(`finds ${n} columns in one band`, () => {
      const b = page();
      for (const [x0, x1] of columns(n, 18)) b.column(x0, x1, 40, { indent: 1 });
      const seg = segment(b.build());
      expect(seg.bands).toHaveLength(1);
      expect(seg.regions).toHaveLength(n);
      expect(ordered(seg).map((r) => r.col)).toEqual(Array.from({ length: n }, (_, i) => i));
    });
  }

  it("splits at a 1 em gutter beside justified gaps of up to 0.9 em", () => {
    // Word gap 0.36 em as in the Federal Register: W_MIN is 0.99 em.
    const b = page();
    for (const [x0, x1] of columns(3, 10)) b.column(x0, x1, 45, { maxGap: 0.9, loose: true });
    const seg = segment(b.build({ wordGap: 3.6 }));
    expect(seg.regions).toHaveLength(3);
  });

  it("keeps columns whose baselines are 0.29 em apart", () => {
    const b = page();
    const [l, r] = columns(2, 14);
    b.column(l[0], l[1], 40, { top: 72 });
    b.column(r[0], r[1], 40, { top: 74.9 });
    const seg = segment(b.build());
    expect(seg.regions).toHaveLength(2);
    expect(seg.regions.every((x) => x.band === 0)).toBe(true);
  });

  it("reads a title across the columns between two bands", () => {
    const b = page();
    const cols = columns(2, 18);
    for (const [x0, x1] of cols) b.column(x0, x1, 20, { top: 72 });
    b.title("Section two", 340, FRAME.x0, FRAME.x1);
    for (const [x0, x1] of cols) b.column(x0, x1, 20, { top: 370 });
    const seg = segment(b.build());
    const order = ordered(seg);
    expect(seg.bands).toHaveLength(2);
    expect(order.map((r) => (r.band < 0 ? "title" : `${r.band}.${r.col}`))).toEqual([
      "0.0",
      "0.1",
      "title",
      "1.0",
      "1.1",
    ]);
    expect(firstWord(order[2])).toBe("Section");
  });

  /**
   * Two columns (gutter 315 pt) with a 14 pt heading across them between two blocks of lines; the
   * heading's word space at the gutter, 5.5 pt, is wider than its others but under CUT_GAP of
   * them, and its word left of the gutter reaches a little into the white (`intrudes`). `overlap`
   * sets the heading's other words touching, their boxes 0.5 pt into each other.
   */
  function headingAcross(overlap: boolean): PageModel {
    const b = page();
    const cols = columns(2, 18);
    for (const [x0, x1] of cols) b.column(x0, x1, 15, { top: 72 });
    const y = 272;
    const space = overlap ? -0.5 : 4.2;
    // Left of the gutter: "Results of", "of" ending at 310.
    b.word("Results", 310 - 14 - space - 49, y, 14);
    b.word("of", 296, y, 14);
    // Right of it: "the Survey" from 315.5.
    b.word("the", 315.5, y, 14);
    b.word("Survey", 336.5 + space, y, 14);
    for (const [x0, x1] of cols) b.column(x0, x1, 15, { top: 300 });
    return b.build({ wordGap: 2.5 });
  }

  for (const overlap of [false, true])
    it(`keeps a heading across two columns whole where its word space at the gutter is loose${
      overlap ? ", its other words touching" : ""
    }`, () => {
      const seg = segment(headingAcross(overlap));
      const heading = seg.regions.find((r) => r.words.some((w) => w.text === "Results")) as Region;
      expect(heading.words.map((w) => w.text).sort()).toEqual(["Results", "Survey", "of", "the"]);
      // Read after both columns above it and before both below it.
      const order = ordered(seg);
      const at = order.indexOf(heading);
      for (const [k, r] of order.entries()) if (r !== heading) expect(k < at).toBe(r.box.y1 < 272);
    });

  it("reads a figure over columns 2-3 of 3 after the columns above it", () => {
    const b = page();
    const [c1, c2, c3] = columns(3, 18);
    b.column(c1[0], c1[1], 50, { top: 72 });
    b.column(c2[0], c2[1], 20, { top: 72 });
    b.column(c3[0], c3[1], 20, { top: 72 });
    b.picture(c2[0], 330, c3[1], 460);
    b.column(c2[0], c2[1], 15, { top: 480 });
    b.column(c3[0], c3[1], 15, { top: 480 });
    const seg = segment(b.build());
    const order = ordered(seg);
    const names = order.map((r) =>
      r.obstacles.length ? "figure" : `${Math.round(r.box.x0)}@${Math.round(r.box.y0)}`,
    );
    const fig = names.indexOf("figure");
    // Column 1 first; then columns 2 and 3 above the figure, the figure, the two below.
    expect(order[0].box.x0).toBeCloseTo(c1[0], 0);
    expect(fig).toBe(3);
    expect(order[1].box.x0).toBeCloseTo(c2[0], 0);
    expect(order[2].box.x0).toBeCloseTo(c3[0], 0);
    expect(order[4].box.x0).toBeCloseTo(c2[0], 0);
    expect(order[5].box.x0).toBeCloseTo(c3[0], 0);
  });
});

describe("segmentPage: beside a zone", () => {
  it("keeps a title beside a picture whole where it runs on below the picture", () => {
    // IRS Publication 505 p1: the title beside the logo goes on two lines below it.
    const b = page();
    b.obstacles.push({ kind: "figure", ref: 0, x0: 50, y0: 40, x1: 95, y1: 100 });
    b.column(135, 300, 1, { size: 12, top: 52, lines: ["Publication 505"] });
    b.column(135, 400, 4, {
      size: 26,
      step: 27,
      top: 87,
      lines: ["Tax", "Withholding", "and Estimated", "Tax"],
    });
    b.column(135, 562, 30, { top: 220 });
    const seg = segment(b.build());
    const title = seg.regions.filter((r) => r.words.some((w) => w.size === 26));
    expect(title).toHaveLength(1);
    expect(title[0].words.filter((w) => w.size === 26).map((w) => w.text)).toEqual([
      "Tax",
      "Withholding",
      "and",
      "Estimated",
      "Tax",
    ]);
    expect(title[0].words.some((w) => w.size === 10)).toBe(false);
  });
});

describe("segmentPage: gutters through zones", () => {
  it("finds the gutters of a few lines of columns between tables set across them", () => {
    // fr-2026-23601 p5: three lines of three columns between full-width tables.
    const b = page();
    const cols = columns(3, 12);
    const zone = (y0: number, y1: number) =>
      b.obstacles.push({ kind: "table", ref: b.obstacles.length, x0: 60, y0, x1: 552, y1 });
    zone(60, 150);
    for (const [x0, x1] of cols) b.column(x0, x1, 3, { top: 170 });
    zone(210, 300);
    for (const [x0, x1] of cols) b.column(x0, x1, 3, { top: 320 });
    zone(360, 450);
    for (const [x0, x1] of cols) b.column(x0, x1, 25, { top: 470 });
    const seg = segment(b.build());
    const text = seg.regions.filter((r) => r.words.length > 0);
    // Each part of the text is cut into its three columns.
    expect(text).toHaveLength(9);
    for (const r of text) expect(r.box.x1 - r.box.x0).toBeLessThan(cols[0][1] - cols[0][0] + 1);
  });
});

describe("segmentPage: list markers", () => {
  it("keeps equation numbers flush with a column's edge in that column", () => {
    // arxiv-2611.21759 p4: "(12)" at the end of the left column must not open a gutter of its own.
    const b = page();
    const [l, r] = columns(2, 18);
    b.column(l[0], l[1], 14);
    for (let k = 0; k < 4; k++) {
      const y = 72 + (14 + k) * 12;
      b.word("x", l[0] + 60, y);
      b.word("=", l[0] + 70, y);
      b.word("y", l[0] + 80, y);
      b.word(`(${12 + k})`, l[1] - 20, y);
    }
    b.column(l[0], l[1], 14, { top: 72 + 18 * 12 });
    b.column(r[0], r[1], 32);
    const seg = segment(b.build());
    expect(seg.regions).toHaveLength(2);
    const left = seg.regions.find((x) => x.box.x0 < l[1]) as Region;
    expect(left.words.filter((w) => /^\(\d+\)$/.test(w.text))).toHaveLength(4);
    expect(left.box.x1).toBeLessThanOrEqual(l[1] + 0.01);
  });

  it("gives bullets hung in the gutter to the items they open", () => {
    // crs-if13363 p1: one bullet left of the next column's text, inside the gutter.
    const b = page();
    const [l, r] = columns(2, 24);
    b.column(l[0], l[1], 30);
    const text = r[0] + 14;
    b.word("•", r[0], 72 + 12 * 12);
    b.column(text, r[1], 30);
    const seg = segment(b.build());
    expect(seg.regions).toHaveLength(2);
    const right = seg.regions.find((x) => x.box.x0 > l[1]) as Region;
    expect(right.words.some((w) => w.text === "•")).toBe(true);
  });

  it("gives an item's number hung in the gutter a word space before its text to that column", () => {
    // arxiv-2611.24756 p12: under a figure across the page, the columns' third line holds "3."
    // 4.5 pt before its item's text, which starts at the column's edge, in a gutter of 43 pt. The
    // two lines above it are of the columns too.
    const b = page();
    const [l, r] = columns(2, 43);
    b.picture(l[0], 60, r[1], 200);
    b.column(l[0], l[1], 20, { top: 220, maxGap: 0.3 });
    b.column(r[0], r[1], 2, { top: 220, maxGap: 0.3 });
    b.word("3.", r[0] - 14.5, 244);
    b.column(r[0], r[1], 17, { top: 244, maxGap: 0.3 });
    const seg = segment(b.build({ wordGap: 2.5 }));
    const text = seg.regions.filter((x) => x.words.length > 0);
    expect(sidesOf({ ...seg, regions: text }, l[1] + 1).sort()).toEqual(["left", "right"]);
    const item = seg.regions.find((x) => x.words.some((w) => w.text === "3.")) as Region;
    expect(item.words.every((w) => w.x0 > l[1])).toBe(true);
  });
});

describe("segmentPage: sidebars, margins, tables", () => {
  it("finds a sidebar of short unpaired lines beside prose", () => {
    const b = page();
    b.column(50, 400, 40);
    b.column(430, 562, 9, {
      top: 80,
      step: 31,
      lines: ["Key point", "Note", "See also", "Figures", "Tip", "Rule 3", "More", "Index", "End"],
    });
    const seg = segment(b.build());
    expect(seg.regions).toHaveLength(2);
    const side = seg.regions.find((r) => r.box.x0 > 420) as Region;
    expect(side.role.value).toBe("sidebar");
  });

  it("takes a margin note beside one column for a sidebar, so asides stay out of the model", () => {
    // A body from x 150 to 500 and a margin note of six 7 pt lines from x 60 to 111. To the
    // segmenter the note is a sidebar and its gap a gutter of a band, which would make the body
    // a column of its own: the layout finds asides first and keeps their words out of the model
    // (_pdf-blocks.ts `preparePage`; pdf-to-word-structure.test.ts, asides).
    const build = (withNote: boolean) => {
      const b = page();
      b.column(150, 500, 30, { top: 100, size: 11, step: 14 });
      if (withNote)
        b.column(60, 111, 6, {
          top: 300,
          size: 7,
          step: 14,
          lines: [
            "Pub. L. 119-12",
            "sec. 4(b), 138",
            "Stat. 1021 and",
            "effective date",
            "of the terms",
            "of office.",
          ],
        });
      return segment(b.build({ bodySize: 11, lineStep: 14 }));
    };
    const noted = build(true);
    expect(noted.regions.map((r) => r.role.value)).toEqual(["sidebar", "body"]);
    expect(noted.bands).toHaveLength(1);
    expect(noted.bands[0].gutters).toEqual([expect.objectContaining({ x1: 150 })]);
    const apart = build(false);
    expect(apart.regions).toHaveLength(1);
    expect(apart.bands).toHaveLength(0);
  });

  it("leaves a margin of line numbers to the table finder, as a list of names and values", () => {
    // Line numbers beside text look like the first column of a table; neither is cut.
    const numbered = page();
    numbered.column(56, 80, 30, { lines: Array.from({ length: 30 }, (_, i) => String(i + 1)) });
    numbered.column(110, 562, 30);
    const values = page();
    values.column(70, 220, 30, { lines: Array.from({ length: 30 }, () => "Alpha region name") });
    values.column(400, 460, 30, { lines: Array.from({ length: 30 }, (_, i) => `${1000 + i}`) });
    for (const b of [numbered, values]) {
      const seg = segment(b.build());
      expect(seg.regions).toHaveLength(1);
      expect(seg.regions[0].strips?.length).toBeGreaterThan(0);
    }
  });

  it("leaves an unruled 5-column table in one region", () => {
    const b = page();
    const xs = [50, 150, 250, 350, 450];
    const rows = ["Alpha", "12.5", "7", "Beta 3", "x"];
    for (const [i, x] of xs.entries())
      b.column(x, x + 80, 20, { lines: [rows[i], `${rows[i]} 2`] });
    const seg = segment(b.build());
    expect(seg.regions).toHaveLength(1);
    expect(seg.regions[0].strips?.length).toBeGreaterThan(0);
    expect(seg.regions[0].strips?.[0].kind.evidence.length).toBeGreaterThan(0);
  });

  it("does not split stacked zones that share a gutter without a rule", () => {
    const b = page();
    const cols = columns(2, 18);
    for (const [x0, x1] of cols) b.column(x0, x1, 15, { top: 72 });
    for (const [x0, x1] of cols) b.column(x0, x1, 20, { top: 72 + 15 * 12 + 24 });
    const seg = segment(b.build());
    expect(seg.bands).toHaveLength(1);
    expect(seg.regions).toHaveLength(2);
  });

  it("splits stacked zones at an h-rule across the gutter", () => {
    const b = page();
    const cols = columns(2, 18);
    for (const [x0, x1] of cols) b.column(x0, x1, 15, { top: 72 });
    b.rule(FRAME.x0, 72 + 15 * 12 + 6, FRAME.x1);
    for (const [x0, x1] of cols) b.column(x0, x1, 20, { top: 72 + 15 * 12 + 24 });
    const seg = segment(b.build());
    expect(seg.bands).toHaveLength(2);
    expect(ordered(seg).map((r) => `${r.band}.${r.col}`)).toEqual(["0.0", "0.1", "1.0", "1.1"]);
  });

  it("splits at a drawn rule in a 0.4 em gutter", () => {
    const b = page();
    b.column(50, 304, 40, { justify: true });
    b.column(308, 562, 40, { justify: true });
    b.vrule(306, 60, 72 + 40 * 12);
    const seg = segment(b.build());
    expect(seg.regions).toHaveLength(2);
  });

  it("reads right-to-left columns from the right", () => {
    const b = page();
    const [l, r] = columns(2, 18);
    b.column(l[0], l[1], 30, { rtl: true });
    b.column(r[0], r[1], 30, { rtl: true });
    const seg = segment(b.build());
    const order = ordered(seg);
    expect(order).toHaveLength(2);
    expect(order[0].box.x0).toBeGreaterThan(order[1].box.x0);
  });

  it("copes with an empty page and a one-line page", () => {
    expect(segmentPage(page().build(), { frame: FRAME }).regions).toEqual([]);
    const seg = segment(page().column(50, 300, 1).build());
    expect(seg.regions).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ properties */

/** A random page: 1 to 4 columns, maybe a title, a rule or a picture, random lengths. */
function randomPage(seed: number): PageModel {
  const rand = seeded(seed);
  const b = page(612, 792, seed);
  const n = 1 + Math.floor(rand() * 4);
  const gutter = 12 + rand() * 20;
  let top = 72;
  if (rand() < 0.5) {
    b.title("A title of the page", top, FRAME.x0, FRAME.x1);
    top += 30;
  }
  for (const [x0, x1] of columns(n, gutter))
    b.column(x0, x1, 5 + Math.floor(rand() * 40), { top, indent: rand() < 0.5 ? 1 : 0 });
  if (rand() < 0.3) b.rule(FRAME.x0, 700, FRAME.x1);
  if (rand() < 0.3) b.picture(300, 720, 400, 760);
  return b.build();
}

/** A partition as sorted lists of glyph ids, and the order as first glyph ids. */
function signature(model: PageModel) {
  const seg = segmentPage(model, { frame: FRAME });
  const graph = orderRegions(seg, { tags: false, width: model.box.x1 - model.box.x0 });
  const ids = (r: Region) =>
    r.words
      .flatMap((w) => w.glyphs.map((g) => g.id))
      .sort((a, b) => a - b)
      .join(",");
  return {
    parts: seg.regions.map(ids).sort(),
    order: graph.order,
    roles: seg.regions.map((r) => `${r.id}:${r.role.value}:${r.band}:${r.col}`).sort(),
  };
}

describe("segmentPage: properties", () => {
  const seeds = Array.from({ length: 40 }, (_, i) => i + 1);

  it("keeps every word in exactly one of disjoint regions, in a consistent order", () => {
    for (const seed of seeds) {
      const model = randomPage(seed);
      const seg = segmentPage(model, { frame: FRAME });
      expect(checkPartition(seg.regions, model.words), `seed ${seed}`).toEqual([]);
      expect(checkDisjoint(seg.regions), `seed ${seed}`).toEqual([]);
      expect(
        checkOrder(orderRegions(seg, { tags: false, width: model.box.x1 - model.box.x0 })),
        `seed ${seed}`,
      ).toEqual([]);
    }
  });

  it("gives the same result at twice the scale, moved, and with the words shuffled", () => {
    for (const seed of seeds) {
      const model = randomPage(seed);
      const base = signature(model);
      const frame2 = { x0: FRAME.x0 * 2 + 30, x1: FRAME.x1 * 2 + 30 };
      const scaled = transformed(model, 2, 30, 40);
      const s2 = segmentPage(scaled, { frame: frame2 });
      const g2 = orderRegions(s2, { tags: false, width: scaled.box.x1 - scaled.box.x0 });
      const ids = (r: Region) =>
        r.words
          .flatMap((w) => w.glyphs.map((g) => g.id))
          .sort((a, b) => a - b)
          .join(",");
      expect(s2.regions.map(ids).sort(), `seed ${seed} scaled`).toEqual(base.parts);
      expect(g2.order, `seed ${seed} scaled`).toEqual(base.order);
      const rand = seeded(seed * 7);
      const shuffled = { ...model, words: [...model.words].sort(() => rand() - 0.5) };
      expect(signature(shuffled), `seed ${seed} shuffled`).toEqual(base);
    }
  });
});

describe("cutUntilSettled: the cuts of a page again with new verdicts", () => {
  /** A cut that gives `verdicts(k)` new verdicts on its k-th call and `strips(k)` strips. */
  function run(verdicts: (k: number) => number, strips: (k: number) => number) {
    const seen: number[] = [];
    const bounds: Array<[number, number]> = [];
    let k = 0;
    const result = cutUntilSettled<number, string>(
      (so) => {
        seen.push(so.length);
        const n = verdicts(k);
        const out = {
          result: k,
          more: Array.from({ length: n }, (_, i) => `${k}.${i}`),
          strips: strips(k),
        };
        k++;
        return out;
      },
      (left, cuts) => bounds.push([left, cuts]),
    );
    return { result, seen, bounds, cuts: k };
  }

  it("cuts again while a cut gives new verdicts, each with the verdicts so far", () => {
    const r = run(
      (k) => (k < 3 ? 2 : 0),
      () => 1,
    );
    expect(r.cuts).toBe(4);
    expect(r.seen).toEqual([0, 2, 4, 6]);
    expect(r.result).toBe(3);
    expect(r.bounds).toEqual([]);
  });

  it("stops at RECUT_BASE + RECUT_PER_STRIP × the first cut's strips, the last cut standing", () => {
    const r = run(
      () => 1,
      () => 2,
    );
    const allowed = RECUT_BASE + RECUT_PER_STRIP * 2;
    expect(r.cuts).toBe(allowed + 1);
    expect(r.result).toBe(allowed);
    // The last cut's verdict is left out, and said so once.
    expect(r.seen[r.seen.length - 1]).toBe(allowed);
    expect(r.bounds).toEqual([[1, allowed]]);
  });

  it("takes the allowance from the first cut: strips of a later cut add none", () => {
    const r = run(
      () => 3,
      (k) => (k === 0 ? 0 : 100),
    );
    expect(r.cuts).toBe(RECUT_BASE + 1);
    expect(r.bounds).toEqual([[3, RECUT_BASE]]);
  });
});

/** A line of five-letter words from x0 to x1, spaced evenly. */
function line(b: ReturnType<typeof page>, x0: number, x1: number, y: number) {
  const n = Math.max(1, Math.floor((x1 - x0 + 3) / 28));
  const gap = n > 1 ? (x1 - x0 - n * 25) / (n - 1) : 0;
  for (let k = 0; k < n; k++) b.word("lorem", x0 + k * (25 + gap), y);
}

/** Where the words of each region stand: all left of x, all right of it, or across. */
const sidesOf = (seg: Segmentation, x: number) =>
  seg.regions.map((r) =>
    r.words.every((w) => w.x1 <= x) ? "left" : r.words.every((w) => w.x0 >= x) ? "right" : "across",
  );

describe("segmentPage: gutters with a ragged side", () => {
  it("lines reaching a little into a gutter barely the least wide stand beside it", () => {
    const b = page();
    // Lines of five-letter words 3 pt apart: the white at the gutter is more than CUT_GAP word
    // spaces, so a line that reaches into it is a line of its column.
    const ending = (x1: number, y: number) => {
      for (let x = x1 - 25; x >= 60; x -= 28) b.word("lorem", x, y);
    };
    const starting = (x0: number, y: number) => {
      for (let x = x0; x + 25 <= 540; x += 28) b.word("lorem", x, y);
    };
    for (let i = 0; i < 30; i++) {
      const y = 72 + i * 12;
      // Every third line of the left column ends 7 pt short of the right column, the others 12.
      ending(i % 3 === 1 ? 293 : 288, y);
      starting(300, y);
    }
    // W_MIN 10 pt, as with the document's word gap of 4 pt.
    const seg = segment(b.build({ wordGap: 4 }));
    expect(sidesOf(seg, 296).sort()).toEqual(["left", "right"]);
  });

  it("a column beside a picture's white is one column, read before the next", () => {
    const b = page(612, 792);
    // Four columns over the top half; below it, the first and the last beside white.
    for (let i = 0; i < 40; i++) {
      const y = 72 + i * 12;
      line(b, 40, 166, y);
      if (i < 20) {
        line(b, 180, 306, y);
        line(b, 320, 446, y);
      }
      line(b, 460, 586, y);
    }
    const seg = segment(b.build(), { x0: 40, x1: 586 });
    const order = ordered(seg);
    const first = order.findIndex((r) => r.words.some((w) => w.x0 < 170));
    expect(order.filter((r) => r.words.some((w) => w.x0 < 170)).length).toBe(1);
    expect(order[first].words.every((w) => w.x1 <= 170)).toBe(true);
    expect(first).toBe(0);
  });

  it("a column set ragged on its left beside one justified on its right parts at the gutter", () => {
    const b = page();
    for (let i = 0; i < 20; i++) {
      const y = 72 + i * 12;
      line(b, 60, 280, y);
      // Starts 3.1 pt apart: no two of them a candidate.
      line(b, 300 + 3.1 * i, 550, y);
    }
    const seg = segment(b.build(), { x0: 60, x1: 550 });
    expect(sidesOf(seg, 290).sort()).toEqual(["left", "right"]);
  });
});

describe("segmentPage: at the document's gutter", () => {
  /** Segments `model` with the document's gutters `gutters` (points, em 10). */
  function atGutters(model: PageModel, gutters: Array<[number, number]>): Segmentation {
    const seg = segmentPage(model, {
      frame: FRAME,
      gutters: gutters.map(([x0, x1]) => ({ x0, x1, em: 10 })),
    });
    const broken = [...checkPartition(seg.regions, model.words), ...checkDisjoint(seg.regions)];
    if (broken.length) throw new Error(broken.map((v) => `${v.invariant} ${v.message}`).join("\n"));
    return seg;
  }
  const holding = (seg: Segmentation, text: string) =>
    seg.regions.find((r) => r.words.some((w) => w.text === text)) as Region;

  it("keeps a side head of two lines in the margin column apart from the text beside it", () => {
    // gao-08-603 p22: sections under a rule across the page, each with a head of two lines in
    // display type in the margin column and the body beside it.
    const b = page();
    b.column(210, 562, 8);
    b.rule(50, 176, 562);
    b.column(50, 190, 2, {
      size: 14,
      step: 16,
      top: 196,
      lines: ["Recommendation for", "Executive Action"],
    });
    b.column(210, 562, 5, { top: 192 });
    b.rule(50, 260, 562);
    b.column(50, 190, 2, {
      size: 14,
      step: 16,
      top: 280,
      lines: ["Agency Comments", "and Our Evaluation"],
    });
    b.column(210, 562, 20, { top: 276 });
    const seg = atGutters(b.build(), [[176, 210]]);
    const first = holding(seg, "Recommendation");
    expect(first.words.map((w) => w.text)).toEqual([
      "Recommendation",
      "for",
      "Executive",
      "Action",
    ]);
    const second = holding(seg, "Agency");
    expect(second.words.map((w) => w.text)).toEqual([
      "Agency",
      "Comments",
      "and",
      "Our",
      "Evaluation",
    ]);
    // Each head is read before the text beside it.
    const order = ordered(seg);
    const body = (y: number) =>
      order.findIndex((r) => r.words.some((w) => w.x0 >= 210 && Math.abs(w.y - y) < 1));
    expect(order.indexOf(first)).toBeLessThan(body(192));
    expect(order.indexOf(second)).toBeLessThan(body(276));
  });

  it("reads a table of two rows of phrases set at the gutter row by row, not as two columns", () => {
    // A margin column 50-185 beside the text 205-562 on the document's other pages; here a form of
    // two rows without rules between lines across the page, its columns parted where the gutter
    // runs.
    const b = page();
    b.column(50, 562, 5, { top: 72 });
    const cell = (text: string, x: number, y: number) =>
      b.column(x, 562, 1, { top: y, lines: [text] });
    cell("Name of the reporting agency", 50, 150);
    cell("Department of the Interior, Office of Policy", 205, 150);
    cell("Date the report was filed", 50, 166);
    cell("March 1, 2026, at the close of business", 205, 166);
    b.column(50, 562, 10, { top: 190 });
    const seg = atGutters(b.build(), [[185, 205]]);
    expect(holding(seg, "Name")).toBe(holding(seg, "Department"));
    expect(holding(seg, "Date")).toBe(holding(seg, "March"));
  });

  it("finds three columns of three lines between two tables with no columns above or below", () => {
    // fr-2026-23601 p8: no part in columns above the first table, one column of two lines below
    // the second.
    const b = page();
    const cols = columns(3, 12);
    const zone = (y0: number, y1: number) =>
      b.obstacles.push({ kind: "table", ref: b.obstacles.length, x0: 60, y0, x1: 552, y1 });
    zone(60, 150);
    for (const [x0, x1] of cols) b.column(x0, x1, 3, { top: 170 });
    zone(210, 300);
    b.column(cols[0][0], cols[0][1], 2, { top: 320, paragraph: 2 });
    const seg = atGutters(b.build(), [
      [cols[0][1], cols[1][0]],
      [cols[1][1], cols[2][0]],
    ]);
    const between = seg.regions.filter((r) => r.words.length > 0 && r.box.y1 < 210);
    expect(between).toHaveLength(3);
    for (const r of between) expect(r.box.x1 - r.box.x0).toBeLessThan(cols[0][1] - cols[0][0] + 1);
  });

  it("measures a column of two lines, the second short, by its longer line", () => {
    // fr-2026-23601 p5: between two tables a third column of a full line and "follows:".
    const b = page();
    const cols = columns(3, 12);
    const zone = (y0: number, y1: number) =>
      b.obstacles.push({ kind: "table", ref: b.obstacles.length, x0: 60, y0, x1: 552, y1 });
    zone(60, 150);
    for (const [x0, x1] of cols) b.column(x0, x1, 3, { top: 170 });
    zone(210, 300);
    b.column(cols[0][0], cols[0][1], 3, { top: 320 });
    b.column(cols[1][0], cols[1][1], 3, { top: 320 });
    b.column(cols[2][0], cols[2][1], 2, {
      top: 320,
      lines: ["lorem ipsum dolor sit amet conse", "follows:"],
    });
    zone(360, 450);
    for (const [x0, x1] of cols) b.column(x0, x1, 25, { top: 470 });
    const seg = atGutters(b.build(), [
      [cols[0][1], cols[1][0]],
      [cols[1][1], cols[2][0]],
    ]);
    const follows = holding(seg, "follows:");
    expect(follows.box.x0).toBeGreaterThanOrEqual(cols[2][0] - 0.01);
    expect(follows.words.every((w) => w.x0 >= cols[2][0] - 0.01)).toBe(true);
  });
});

describe("segmentPage: OCR gutters barely the least wide", () => {
  it("keeps a column's first and last lines that come within less than W_MIN of the next", () => {
    // crs-ip371s p3: the first line of a column ends 10.4 pt before the next column's, against
    // word spaces of 3.7 pt, the gutter 11 pt; the column's first line was read on its own,
    // across both columns.
    const b = page();
    // Eight words 3 pt apart, the line ending at x1.
    const tight = (x1: number, y: number) => {
      for (let k = 0; k < 8; k++) b.word("lorem", x1 - 25 - k * 28, y);
    };
    for (let i = 0; i < 30; i++) {
      const y = 72 + i * 12;
      // The gutter is 12 pt; the first and the last line come within 8 pt of the next column.
      tight(i === 0 || i === 29 ? 292 : 288, y);
      tight(521, y);
    }
    const seg = segment(b.build());
    expect(sidesOf(seg, 296).sort()).toEqual(["left", "right"]);
  });
});

describe("segmentPage: a part of a line standing out in the white", () => {
  it("keeps a reference's number set out before its text on the text's line", () => {
    // arxiv-2611.23986 p11 (8 pt): in the right column each reference's number stands out to the
    // left of its text, 6 pt before it, the wrapped lines starting where the text starts. On lines
    // set tight that white is twice the word spaces, and the probe at the text's edge cuts there.
    const b = page();
    for (let i = 0; i < 40; i++) {
      const y = 64 + i * 9;
      for (let x = 49; x + 20 <= 300; x += 22.4) b.word("lorem", x, y, 8);
      if (i % 4 === 0) {
        b.word(`[${i / 4}]`, 312, y, 8);
        // The text after the number, spaces of 0.3 em.
        for (let x = 330.2; x + 20 <= 563; x += 22.4) b.word("dolor", x, y, 8);
      } else for (let x = 330.2; x + 16 <= 563; x += 19) b.word("amet", x, y, 8);
    }
    const seg = segment(b.build({ em: 8, bodySize: 8, lineStep: 9, wordGap: 3.6 }), {
      x0: 49,
      x1: 563,
    });
    expect(sidesOf(seg, 306).sort()).toEqual(["left", "right"]);
    const right = seg.regions.find((r) => r.words.some((w) => w.x0 >= 306)) as Region;
    expect(right.words.filter((w) => w.text.startsWith("[")).length).toBe(10);
  });
});

describe("segmentPage: side heads in the margin column", () => {
  it("reads each side head with the text beside it, not all heads before the column", () => {
    // gao-08-447sp p28: four heads in larger type in the margin column, each beside the first
    // line of a paragraph of the one column of text.
    const b = page();
    const heads = [
      ["Practices Agencies", "Found Most Effective"],
      ["Periodically Reevaluating", "Projects Helps"],
      ["Oversight Bodies with", "Appropriate Authority"],
    ];
    // Paragraphs of twelve lines, a blank line between them.
    for (const [k, lines] of heads.entries()) {
      const top = 100 + k * 156;
      b.column(50, 190, 2, { size: 12, step: 15, top, lines });
      b.column(210, 562, 12, { top, paragraph: 12 });
    }
    const seg = segment(b.build());
    const order = ordered(seg);
    const at = (text: string) => order.findIndex((r) => r.words.some((w) => w.text === text));
    const body = (y: number) =>
      order.findIndex((r) => r.words.some((w) => w.x0 >= 210 && Math.abs(w.y - y) < 1));
    expect(at("Practices")).toBeLessThan(body(100));
    expect(body(100 + 11 * 12)).toBeLessThan(at("Periodically"));
    expect(at("Periodically")).toBeLessThan(body(256));
    expect(body(256 + 11 * 12)).toBeLessThan(at("Oversight"));
    expect(at("Oversight")).toBeLessThan(body(412));
    // A page set in two columns, the right one in smaller type (arxiv-2611.23934 p7): the left
    // column, its heading after white, is a column, not a margin of heads.
    const paper = page();
    paper.column(50, 290, 10, { top: 100 });
    paper.column(50, 290, 1, { size: 12, top: 240, lines: ["Methods"] });
    paper.column(50, 290, 20, { top: 262 });
    paper.column(310, 562, 40, { size: 9, step: 10.8, top: 98 });
    const cols = ordered(segment(paper.build()));
    expect(cols).toHaveLength(2);
    expect(cols[0].words.some((w) => w.text === "Methods")).toBe(true);
  });

  it("reads a lead column of two paragraphs in larger type whole, before the text beside it", () => {
    // A brochure: the narrow left column holds two paragraphs of lead text in 12 pt, a blank line
    // between them, the second beside the first line of a paragraph of the text in 10 pt.
    const b = page();
    const lead = (top: number, lines: string[]) =>
      b.column(50, 190, lines.length, { size: 12, step: 14, top, lines });
    lead(100, [
      "The county's parks",
      "open again in spring",
      "with new trails and a",
      "walk around the lake.",
    ]);
    lead(196, ["Every neighbourhood", "gets a playground of", "its own by summer."]);
    b.column(210, 562, 7, { top: 100, paragraph: 7 });
    b.column(210, 562, 30, { top: 196, paragraph: 10 });
    const order = ordered(segment(b.build()));
    const left = order.filter((r) => r.words.every((w) => w.x1 <= 190));
    const text = order.filter((r) => r.words.every((w) => w.x0 >= 210));
    expect(left.length + text.length).toBe(order.length);
    expect(text).toHaveLength(1);
    expect(order.indexOf(left[left.length - 1])).toBeLessThan(order.indexOf(text[0]));
  });

  it("stacks no band at a head beside a line inside a paragraph", () => {
    // Labels of two lines in larger type in the margin column, the second beside the seventh line
    // of a paragraph of twelve: the paragraph is read whole.
    const b = page();
    const label = (top: number, lines: string[]) =>
      b.column(50, 190, 2, { size: 12, step: 15, top, lines });
    label(100, ["Purpose of", "the Review"]);
    label(172, ["Scope and", "Methods"]);
    b.column(210, 562, 12, { top: 100, paragraph: 12 });
    const order = ordered(segment(b.build()));
    const text = order.filter((r) => r.words.every((w) => w.x0 >= 210));
    expect(text).toHaveLength(1);
  });
});
