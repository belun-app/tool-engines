/** Captions, seeds and bands of figures (_pdf-figures.ts) on hand-made pages. */
import { describe, expect, it } from "vitest";
import {
  CAPTION_RE,
  type CaptionSides,
  bindCaptions,
  captionCandidates,
  captionOptions,
  claimedBox,
  closedBox,
  countSides,
  findBands,
  holdsTable,
  isFigureLead,
  isPanel,
  joinPairs,
  mergeOverlapping,
  pageLines,
  pagePieces,
  seedsOf,
  usualSide,
  withFrames,
  withKey,
  withSides,
} from "./_pdf-figures.js";
import { type Box, overlaps, union } from "./_pdf-geom.js";
import type { Row, Word } from "./_pdf-page.js";
import type { Cell, TableZone } from "./_pdf-zones.js";

const SIZE = 10;
const STEP = 12;
/** Advance of one character, and the space between words (a quarter em). */
const CHAR = 5;
const SPACE = 2.5;

const word = (text: string, x0: number, y: number, size = SIZE): Word => ({
  glyphs: [],
  x0,
  x1: x0 + CHAR * text.length * (size / SIZE),
  y,
  size,
  text,
});

/** A row of `text` from `x0` at baseline `y`, its words a space apart. */
function row(y: number, x0: number, text: string, size = SIZE): Row {
  const words: Word[] = [];
  let x = x0;
  for (const t of text.split(" ")) {
    const w = word(t, x, y, size);
    words.push(w);
    x = w.x1 + SPACE * (size / SIZE);
  }
  return { y, size, words };
}

/** Running text: `n` full lines from 50 to 550 a step apart, from baseline `y`. */
function body(y: number, n: number): Row[] {
  const text = Array.from({ length: 40 }, (_, i) => (i % 2 ? "text" : "running")).join(" ");
  return Array.from({ length: n }, (_, i) => row(y + i * STEP, 50, text));
}

const linesOf = (rows: Row[]) =>
  pageLines(
    pagePieces(
      [...rows].sort((a, b) => a.y - b.y),
      new Set(),
    ),
    STEP,
  );

/** The lines of a page whose running text is set at SIZE (`isProse`). */
const proseLinesOf = (rows: Row[]) =>
  pageLines(
    pagePieces(
      [...rows].sort((a, b) => a.y - b.y),
      new Set(),
    ),
    STEP,
    SIZE,
  );

/** A column of prose: `n` lines of eight words, about 240 wide, from `x0`. */
const column = (y: number, n: number, x0: number) =>
  Array.from({ length: n }, (_, i) =>
    row(y + i * STEP, x0, "running text running text running text running text"),
  );

const pic = (x0: number, y0: number, x1: number, y1: number, vector = true) => ({
  x0,
  y0,
  x1,
  y1,
  vector,
});

const all = () => true;

describe("CAPTION_RE", () => {
  it.each([
    ["Figure 2. A plot", "Figure", "2"],
    ["Fig. 3. Panels", "Fig.", "3"],
    ["Fig.3: Panels", "Fig.", "3"],
    ["TABLE I: Results", "TABLE", "I"],
    ["Table A-1. Positions", "Table", "A-1"],
    ["Рисунок 3 – Схема", "Рисунок", "3"],
    ["Appendix A. Notes", "Appendix", "A"],
  ])("opens a caption: %s", (text, lead, number) => {
    expect(CAPTION_RE.exec(text)?.slice(1, 3)).toEqual([lead, number]);
  });

  it.each([
    "Figure 2 shows the plot",
    "EEG–MEG results",
    "GROUP-LEVEL effects",
    "A. Introduction",
    "II. RELATED WORK",
    "U.S. Senate",
    "Per P.L. 112-166",
  ])("opens none: %s", (text) => {
    expect(CAPTION_RE.exec(text)).toBeNull();
  });
});

describe("captionCandidates", () => {
  it("a caption paragraph of two lines; a line inside a paragraph is none", () => {
    const rows = [
      row(100, 50, "Figure 1. The first line of the caption runs on"),
      row(112, 50, "to a second line"),
      row(200, 50, "the text goes on and Figure 2 shows it"),
      row(212, 50, "Figure 2. here is no caption: the line above runs on into it"),
    ];
    const found = captionCandidates(linesOf(rows));
    expect(found.map((c) => [c.lead, c.number, c.lines.length])).toEqual([["Figure", "1", 2]]);
  });
});

describe("seeds and bands", () => {
  it("four panels and one caption: one band of four pictures, the caption bound below", () => {
    const rows = [...body(60, 3), row(330, 50, "Figure 1. Four panels."), ...body(380, 3)];
    const p = linesOf(rows);
    const candidates = captionCandidates(p);
    const panels = [
      pic(60, 110, 290, 200),
      pic(310, 110, 540, 200),
      pic(60, 220, 290, 310),
      pic(310, 220, 540, 310),
    ];
    const seeds = seedsOf(panels, all, candidates, p, SIZE);
    expect(seeds).toHaveLength(4);
    const bands = findBands(seeds, p, new Set(candidates.flatMap((c) => c.lines)), []);
    expect(bands).toHaveLength(1);
    expect(bands[0].pictures).toEqual([0, 1, 2, 3]);
    const bound = bindCaptions(
      captionOptions(
        bands.map((b) => b.box),
        candidates,
        p,
      ),
      candidates,
      new Map(),
    );
    expect(bound.map((o) => [o.zone, o.side])).toEqual([[0, "below"]]);
  });

  it("running text between two drawings keeps them apart", () => {
    const rows = [...body(150, 3)];
    const p = linesOf(rows);
    const seeds = seedsOf([pic(60, 60, 540, 130), pic(60, 200, 540, 300)], all, [], p, SIZE);
    expect(findBands(seeds, p, new Set(), [])).toHaveLength(2);
  });

  it("twenty icons with no caption are no seeds", () => {
    const icons = Array.from({ length: 20 }, (_, i) =>
      pic(
        60 + (i % 10) * 40,
        100 + Math.floor(i / 10) * 40,
        72 + (i % 10) * 40,
        112 + 40 * Math.floor(i / 10),
      ),
    );
    expect(seedsOf(icons, all, [], linesOf(body(300, 2)), SIZE)).toEqual([]);
  });

  it("a drawing set in a line of running text is no seed, a raster picture is", () => {
    // A paragraph whose second line runs on both sides of a mark 30 wide.
    const rows = [
      row(100, 50, "running text running text running text running text running text running"),
      {
        y: 112,
        size: SIZE,
        words: [
          ...row(112, 50, "text running text").words,
          ...row(112, 175, "running text running text running text").words,
        ],
      },
      row(124, 50, "running text running text running text running text running text running"),
    ];
    const p = linesOf(rows);
    const mark = pic(140, 104, 170, 114);
    expect(seedsOf([mark], all, [], p, SIZE)).toEqual([]);
    expect(seedsOf([{ ...mark, vector: false }], all, [], p, SIZE)).toHaveLength(1);
  });

  it("a plot takes its labels beside it, not the paragraph under it", () => {
    const ticks = [0, 1, 2, 3].map((i) => row(110 + 30 * i, 40, `${i}.0`, 7));
    const rows = [...ticks, row(222, 120, "time (s)", 7), ...body(260, 3)];
    const p = linesOf(rows);
    const seeds = seedsOf([pic(60, 100, 300, 210)], all, [], p, SIZE);
    const [band] = findBands(seeds, p, new Set(), []);
    expect(band.box.x0).toBe(40);
    expect(band.box.y1).toBeGreaterThan(222);
    expect(band.box.y1).toBeLessThan(250);
  });

  it("a band takes in the lattice under it with nothing between", () => {
    const p = linesOf(body(300, 2));
    const seeds = seedsOf([pic(100, 60, 400, 150)], all, [], p, SIZE);
    const bands = findBands(seeds, p, new Set(), []);
    const lattice: Box = { x0: 150, y0: 170, x1: 350, y1: 230 };
    const apart: Box = { x0: 150, y0: 340, x1: 350, y1: 400 };
    const joined = withFrames(bands, [lattice, apart], [true, true], p, new Set(), []);
    expect([...joined.taken]).toEqual([0]);
    expect(joined.bands[0].box.y1).toBe(230);
  });
});

describe("joinPairs: the joins of the figure finder", () => {
  /** Every pair read again after each join: the first pair in order that joins, put last. */
  function everyPairAgain<T>(items: readonly T[], joined: (a: T, b: T) => T | null): T[] {
    let list = [...items];
    for (let again = true; again; ) {
      again = false;
      outer: for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const both = joined(list[i], list[j]);
          if (both === null) continue;
          list = [...list.filter((_, k) => k !== i && k !== j), both];
          again = true;
          break outer;
        }
    }
    return list;
  }
  /** Boxes of a seeded sequence, and a join that is order-dependent: a union no wider than 120. */
  function boxes(n: number, seed: number, spread = 1): Box[] {
    let r = seed;
    const next = () => {
      r = (r * 1103515245 + 12345) % 2 ** 31;
      return r / 2 ** 31;
    };
    return Array.from({ length: n }, () => {
      const x0 = next() * 500 * spread;
      const y0 = next() * 700 * spread;
      return { x0, y0, x1: x0 + 5 + next() * 60, y1: y0 + 5 + next() * 60 };
    });
  }
  const narrow = (a: Box, b: Box) => {
    const u = union(a, b);
    return u.x1 - u.x0 <= 120 && u.y1 - u.y0 <= 120 ? u : null;
  };

  it("joins what reading every pair again joins, in the same order", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const items = boxes(150, seed);
      expect(joinPairs(items, narrow, Number.POSITIVE_INFINITY)).toEqual(
        everyPairAgain(items, narrow),
      );
      const sparse = boxes(150, seed, 3);
      const touching = (a: Box, b: Box) => (overlaps(a, b) ? union(a, b) : null);
      expect(joinPairs(sparse, touching, Number.POSITIVE_INFINITY)).toEqual(
        everyPairAgain(sparse, touching),
      );
    }
  });

  it("tests each pair once, and stops at its bound", () => {
    let tests = 0;
    const none = (_a: Box, _b: Box) => {
      tests++;
      return null;
    };
    const items = boxes(300, 7);
    expect(joinPairs(items, none, Number.POSITIVE_INFINITY)).toHaveLength(300);
    expect(tests).toBe((300 * 299) / 2);
    tests = 0;
    expect(joinPairs(items, none, 1000)).toHaveLength(300);
    expect(tests).toBe(1000);
  });

  it("stopped by its bound after some joins, keeps those joins and says how many", () => {
    const sum = (a: number, b: number) => a + b;
    const stops: number[] = [];
    // 1 + 2 joins on the first test; 4 + 3 would on the second.
    expect(joinPairs([1, 2, 4], sum, 1, (joins) => stops.push(joins))).toEqual([4, 3]);
    expect(stops).toEqual([1]);
    expect(joinPairs([1, 2, 4], sum, 2, (joins) => stops.push(joins))).toEqual([7]);
    expect(stops).toEqual([1]);
    // Joins made, then pairs refused, then the bound: the list as the joins left it.
    const ab = (a: string, b: string) => (a === "a" && b === "b" ? "ab" : null);
    expect(joinPairs(["a", "b", "c", "d"], ab, 3, (joins) => stops.push(joins))).toEqual([
      "c",
      "d",
      "ab",
    ]);
    expect(stops).toEqual([1, 1]);
  });

  it("merges a chain of 3,000 overlapping bands into one", () => {
    // Each band overlaps the next only: read from the end, every join restarts the list.
    const bands = Array.from({ length: 3000 }, (_, k) => ({
      box: { x0: 3000 - k, y0: 100, x1: 3002 - k, y1: 110 },
      pictures: [k],
      drawing: true,
    }));
    const [one, ...rest] = mergeOverlapping(bands);
    expect(rest).toHaveLength(0);
    expect(one.pictures).toHaveLength(3000);
    expect(one.box.x1 - one.box.x0).toBe(3001);
  });
});

describe("what is no figure", () => {
  it("a contents line is no caption", () => {
    const p = linesOf([row(100, 50, "Appendix A. Core ................ 32")]);
    expect(captionCandidates(p)).toEqual([]);
  });

  it("a picture a line of text runs across is no seed", () => {
    const p = linesOf([row(105, 40, "Introduction to the core running across the strip")]);
    expect(seedsOf([pic(60, 98, 300, 110, false)], all, [], p, SIZE)).toEqual([]);
  });

  it("a frame of a table's rows is taken only where the band overlaps it", () => {
    const p = linesOf(body(400, 2));
    const bands = findBands(seedsOf([pic(100, 60, 400, 150)], all, [], p, SIZE), p, new Set(), []);
    const table: Box = { x0: 150, y0: 170, x1: 350, y1: 300 };
    expect(withFrames(bands, [table], [false], p, new Set(), []).taken.size).toBe(0);
  });

  it("two plots joined by tick labels under the upper one are one figure", () => {
    // A row of ticks under the upper plot is joined to the lowest tick beside it: no paragraph.
    const rows = [row(140, 85, "0", 7), row(148, 85, "-0.5 -0.4 -0.3 -0.2 -0.1 0 0.1 0.2", 7)];
    const p = linesOf(rows);
    const seeds = seedsOf([pic(95, 60, 300, 142), pic(95, 160, 300, 240)], all, [], p, SIZE);
    expect(findBands(seeds, p, new Set(), [])).toHaveLength(1);
  });
});

describe("caption binding", () => {
  it("a caption between two zones goes to the side its lead word's captions take", () => {
    const rows = [row(200, 60, "Table 2. Between two tables.")];
    const p = linesOf(rows);
    const candidates = captionCandidates(p);
    const zones: Box[] = [
      { x0: 60, y0: 120, x1: 400, y1: 190 },
      { x0: 60, y0: 210, x1: 400, y1: 290 },
    ];
    const options = captionOptions(zones, candidates, p);
    expect(options).toHaveLength(2);
    const sides: CaptionSides = new Map([["table", { above: 3, below: 0 }]]);
    expect(usualSide(sides, "Table")).toBe("above");
    expect(bindCaptions(options, candidates, sides).map((o) => o.zone)).toEqual([1]);
  });

  it("a name's initial binds only for a lead word of the document", () => {
    const p = linesOf([row(100, 60, "Jeremy M. Sharp")]);
    const candidates = captionCandidates(p);
    const zone: Box[] = [{ x0: 60, y0: 110, x1: 300, y1: 200 }];
    const options = captionOptions(zone, candidates, p);
    expect(options).toHaveLength(1);
    expect(bindCaptions(options, candidates, new Map())).toEqual([]);
    const sides: CaptionSides = new Map([["jeremy", { above: 2, below: 0 }]]);
    expect(bindCaptions(options, candidates, sides)).toHaveLength(1);
  });

  it("a caption numbered by a letter binds for a lead word of the document", () => {
    const p = linesOf([row(100, 60, "Figure A. Tests for a Qualifying Child")]);
    const candidates = captionCandidates(p);
    const zone: Box[] = [{ x0: 60, y0: 110, x1: 300, y1: 200 }];
    const options = captionOptions(zone, candidates, p);
    // One letter is no number alone: "Jeremy M. Sharp" reads so too.
    expect(bindCaptions(options, candidates, new Map())).toEqual([]);
    const sides: CaptionSides = new Map([["figure", { above: 2, below: 0 }]]);
    expect(bindCaptions(options, candidates, sides)).toHaveLength(1);
  });

  it("only options that are the only choice both ways are counted", () => {
    const p = linesOf([row(200, 60, "Table 2. Between two tables.")]);
    const candidates = captionCandidates(p);
    const zones: Box[] = [
      { x0: 60, y0: 120, x1: 400, y1: 190 },
      { x0: 60, y0: 210, x1: 400, y1: 290 },
    ];
    const sides: CaptionSides = new Map();
    countSides(captionOptions(zones, candidates, p), candidates, sides);
    expect(sides.size).toBe(0);
  });
});

describe("isFigureLead: the lead words whose captions claim drawn space", () => {
  const counts = (bound: number, numbers: string[], near = 0, tables = 0) => ({
    near: new Map(near ? [["fig.", { above: 0, below: near }]] : []),
    bound: new Map(bound ? [["fig.", { above: 0, below: bound }]] : []),
    tables: new Map(tables ? [["fig.", tables]] : []),
    numbers: new Map([["fig.", numbers]]),
  });

  it("one binding counts for a lead whose numbers come once each", () => {
    // arxiv-2611.23986: "Fig. 2" bound to its picture, "Fig. 1", "3", "4" drawn as grids.
    expect(isFigureLead("Fig.", counts(1, ["1", "2", "3", "4"]))).toBe(true);
    expect(isFigureLead("Fig.", counts(1, ["1", "2"], 0, 1))).toBe(false);
    expect(isFigureLead("Fig.", counts(0, ["1", "2"]))).toBe(false);
  });

  it("one binding does not count for a lead that numbers paragraph after paragraph again", () => {
    // Two procedures of steps, one step beside a picture.
    expect(isFigureLead("Fig.", counts(1, ["1", "2", "3", "1", "2"]))).toBe(false);
    expect(isFigureLead("Fig.", counts(2, ["1", "2", "3", "1", "2"]))).toBe(true);
    expect(isFigureLead("Fig.", counts(0, ["1", "2", "1"], 2))).toBe(true);
  });
});

describe("claimedBox: a caption claims the drawn space beside it", () => {
  it("a caption with only paths above it claims their box", () => {
    const rows = [
      ...body(50, 2),
      row(260, 60, "Figure 3. Only paths stand above this caption, which runs wide."),
    ];
    const p = linesOf(rows);
    const [c] = captionCandidates(p);
    const page: Box = { x0: 0, y0: 0, x1: 600, y1: 800 };
    const paths: Box[] = [
      { x0: 100, y0: 100, x1: 300, y1: 101 },
      { x0: 100, y0: 100, x1: 101, y1: 240 },
    ];
    expect(claimedBox(c, "above", p, paths, page)).toEqual({ x0: 100, y0: 100, x1: 300, y1: 240 });
    expect(claimedBox(c, "above", p, [], page)).toBeNull();
  });
});

describe("claimedBox: the region a caption's figure may hold", () => {
  const page: Box = { x0: 0, y0: 0, x1: 600, y1: 800 };
  const caption = "Figure 3. A caption that runs across the width of the text column here.";

  it("ends at a wall across it: another caption, a table", () => {
    const p = linesOf([row(400, 60, caption)]);
    const [c] = captionCandidates(p);
    const paths: Box[] = [
      { x0: 100, y0: 100, x1: 300, y1: 101 },
      { x0: 100, y0: 250, x1: 300, y1: 350 },
    ];
    const table: Box = { x0: 80, y0: 150, x1: 420, y1: 200 };
    expect(claimedBox(c, "above", p, paths, page, [table])).toEqual(paths[1]);
    // A wall beside the caption's width ends nothing.
    const aside: Box = { x0: 450, y0: 150, x1: 560, y1: 200 };
    expect(claimedBox(c, "above", p, paths, page, [aside])).toEqual(union(paths[0], paths[1]));
  });

  it("ends at a table when drawing stands between it and the caption, else takes it in", () => {
    const p = linesOf([row(400, 60, caption)]);
    const [c] = captionCandidates(p);
    const table: Box = { x0: 80, y0: 100, x1: 420, y1: 180 };
    const plot: Box = { x0: 100, y0: 250, x1: 300, y1: 350 };
    expect(claimedBox(c, "above", p, [table, plot], page, [], [table])).toEqual(plot);
    // Grids joined by an arrow beside them: no drawing nearer the caption than the tables.
    const grids: Box[] = [
      { x0: 80, y0: 250, x1: 180, y1: 350 },
      { x0: 260, y0: 250, x1: 360, y1: 350 },
    ];
    const arrow: Box = { x0: 185, y0: 299, x1: 255, y1: 301 };
    expect(claimedBox(c, "above", p, [...grids, arrow], page, [], grids)).toEqual(
      union(grids[0], grids[1]),
    );
  });

  it("ends at prose narrower than half the caption, and takes no line of it", () => {
    // A caption across both columns of a page; above it two columns of prose, and over them a
    // drawing: the columns are no figure's, though each is under half the caption's width.
    const wide =
      "Figure 3. A caption set across both columns of the page, wider than either of the two columns of running text above it.";
    const rows = [...column(300, 12, 50), ...column(300, 12, 310), row(470, 50, wide)];
    const p = proseLinesOf(rows);
    const c = captionCandidates(p).find((x) => x.lead === "Figure");
    if (!c) throw new Error("no caption");
    expect(c.box.x1 - c.box.x0).toBeGreaterThan(2 * 250);
    const drawing: Box = { x0: 60, y0: 100, x1: 540, y1: 260 };
    expect(claimedBox(c, "above", p, [drawing], page)).toBeNull();
    // A note of a few words between a drawing and that caption is the figure's.
    const noted = proseLinesOf([row(440, 120, "Grey bars are ranges.", 6), row(470, 50, wide)]);
    const n = captionCandidates(noted).find((x) => x.lead === "Figure");
    if (!n) throw new Error("no caption");
    expect(claimedBox(n, "above", noted, [drawing], page)?.y1).toBeGreaterThan(440);
  });

  it("takes in an axis title of two lines in the text's size, and ends at three such lines", () => {
    // A chart over its caption; under the chart its tick labels, then the axis title in two
    // centred lines of the text's size, each a phrase and under half the caption's width.
    const plot: Box = { x0: 100, y0: 100, x1: 400, y1: 280 };
    const ticks = row(292, 110, "0 20 40 60 80", 8);
    const title = [
      row(306, 190, "angle of the state out"),
      row(318, 180, "of the plane in degrees"),
    ];
    const p = proseLinesOf([ticks, ...title, row(350, 60, caption)]);
    const c = captionCandidates(p).find((x) => x.lead === "Figure");
    if (!c) throw new Error("no caption");
    const box = claimedBox(c, "above", p, [plot], page);
    expect(box?.y0).toBe(100);
    expect(box?.y1).toBeGreaterThan(318);
    // Three lines of prose joined one to the next are a column of text: the claim ends there.
    const third = row(330, 185, "and of the text under it");
    const q = proseLinesOf([ticks, ...title, third, row(362, 60, caption)]);
    const d = captionCandidates(q).find((x) => x.lead === "Figure");
    if (!d) throw new Error("no caption");
    expect(claimedBox(d, "above", q, [plot], page)).toBeNull();
  });

  it("takes in a note between the drawing and its caption", () => {
    const p = linesOf([row(330, 120, "Grey bars are ranges.", 6), row(360, 60, caption)]);
    const c = captionCandidates(p).find((x) => x.lead === "Figure");
    if (!c) throw new Error("no caption");
    const box = claimedBox(c, "above", p, [{ x0: 100, y0: 100, x1: 300, y1: 300 }], page);
    expect(box?.y0).toBe(100);
    expect(box?.y1).toBeGreaterThan(330);
  });
});

describe("withKey: a figure's key over it", () => {
  const box: Box = { x0: 100, y0: 120, x1: 400, y1: 300 };

  it("takes a key set smaller than the text on the side away from the caption", () => {
    const p = linesOf([row(108, 150, "Sales Costs Profit", 6.5)]);
    const out = withKey(box, "below", p, SIZE, new Set(), []);
    expect(out.y0).toBeLessThan(108);
    expect({ ...out, y0: 120 }).toEqual(box);
    // On the caption's side it is no key of the figure.
    expect(withKey(box, "above", p, SIZE, new Set(), [])).toEqual(box);
  });

  it("leaves a heading of the text's size, a running line and a key past another zone", () => {
    expect(withKey(box, "below", linesOf([row(108, 150, "Results")]), SIZE, new Set(), [])).toEqual(
      box,
    );
    const p = linesOf([row(108, 150, "Sales Costs Profit", 6.5)]);
    expect(withKey(box, "below", p, SIZE, new Set(p.lines), [])).toEqual(box);
    const other: Box = { x0: 120, y0: 90, x1: 200, y1: 104 };
    expect(withKey(box, "below", p, SIZE, new Set(), [other])).toEqual(box);
    // A running head whose page number stands past the figure's width.
    const head = { ...row(108, 150, "Sales Costs Profit", 6.5) };
    head.words = [...head.words, word("12", 520, 108, 6.5)];
    expect(withKey(box, "below", linesOf([head]), SIZE, new Set(), [])).toEqual(box);
  });
});

describe("isPanel: running text on a drawn box", () => {
  it("is a panel from PANEL_SHARE of its pieces phrases", () => {
    const texts = ["one two three four", "five six seven eight", "nine ten eleven twelve"];
    const short = ["A", "B", "C", "D", "E"];
    const rows = [...texts, ...short].map((t, i) => row(100 + i * STEP, 60, t));
    const p = linesOf(rows);
    const words = new Set(rows.flatMap((r) => r.words));
    const box: Box = { x0: 50, y0: 80, x1: 300, y1: 200 };
    expect(isPanel(box, words, [], p)).toBe(true);
    const fewer = new Set(rows.slice(1).flatMap((r) => r.words));
    expect(isPanel(box, fewer, [], p)).toBe(false);
  });
});

describe("holdsTable: a table no figure takes in", () => {
  const zone = (filled: Array<[number, number]>, tag = 0): TableZone => {
    const cells: Cell[] = [];
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) {
        const lines = filled.some(([fr, fc]) => fr === r && fc === c)
          ? linesOf([row(10 + r * 10, 10 + c * 30, "x")]).lines
          : [];
        cells.push({
          row: r,
          col: c,
          rowSpan: 1,
          colSpan: 1,
          box: { x0: c * 30, y0: r * 10, x1: c * 30 + 30, y1: r * 10 + 10 },
          lines,
          shade: "",
          head: false,
        });
      }
    return { ys: [0, 10, 20, 30], xs: [0, 30, 60, 90], cells, tag } as unknown as TableZone;
  };

  it("a table whose usual row holds two cells or a tagged one; not the grid of a plot", () => {
    const rows = [0, 1, 2].flatMap(
      (r): Array<[number, number]> => [
        [r, 0],
        [r, 1],
      ],
    );
    expect(holdsTable(zone(rows))).toBe(true);
    expect(holdsTable(zone([[0, 2]]))).toBe(false);
    expect(holdsTable(zone([], 3))).toBe(true);
  });
});

describe("closedBox: a table out to the rule that closes a row its grid left out", () => {
  // A grid of rows 14 tall from 120 to 260, 40 to 560 wide; a row of totals under it, no column
  // rules in it, closed by a rule in pieces at 274.
  const table = {
    box: { x0: 40, y0: 120, x1: 560, y1: 260 },
    ys: [120, 134, 148, 162, 176, 190, 204, 218, 232, 246, 260],
    xs: [40, 160, 560],
    cells: [],
    tag: 1,
  } as unknown as TableZone;
  const rule = (x0: number, x1: number, y = 274): Box => ({ x0, y0: y, x1, y1: y });
  const pieces = [rule(40, 160), rule(160, 240), rule(240, 420), rule(420, 560)];
  const page: Box = { x0: 0, y0: 0, x1: 600, y1: 800 };

  it("takes a rule from side to side within a row of its edge", () => {
    expect(closedBox(table, pieces, 2)).toEqual({ ...table.box, y1: 274 });
    // Farther than its tallest row, short of a side, or broken: no closing rule.
    expect(
      closedBox(
        table,
        pieces.map((r) => rule(r.x0, r.x1, 290)),
        2,
      ),
    ).toEqual(table.box);
    expect(closedBox(table, pieces.slice(1), 2)).toEqual(table.box);
    expect(closedBox(table, [pieces[0], pieces[1], pieces[3]], 2)).toEqual(table.box);
  });

  it("a caption's claim under the table ends at that rule", () => {
    // The caption under a chart, the chart under the row of totals: the claim takes the chart
    // and not the pieces of the rule over its width.
    const p = linesOf([
      row(560, 180, "Figure 7. Proportion of the plots, by the cover of shrubs."),
    ]);
    const [c] = captionCandidates(p);
    const chart: Box = { x0: 200, y0: 320, x1: 420, y1: 500 };
    const paths = [...pieces, chart];
    expect(claimedBox(c, "above", p, paths, page, [table.box])?.y0).toBe(274);
    expect(claimedBox(c, "above", p, paths, page, [closedBox(table, paths, 2)])).toEqual(chart);
  });
});

describe("prose is no figure's", () => {
  it("a column of prose between a chart and a photo keeps them apart, however narrow", () => {
    // A fact sheet: prose on the left, a chart on the right, a photo across under both.
    const rows = column(210, 14, 50);
    const p = proseLinesOf(rows);
    const seeds = seedsOf(
      [pic(320, 200, 550, 380), pic(50, 400, 550, 600, false)],
      all,
      [],
      p,
      SIZE,
    );
    expect(seeds).toHaveLength(2);
    const bands = findBands(seeds, p, new Set(), []);
    expect(bands).toHaveLength(2);
    expect(bands.every((b) => b.box.x0 >= 50 && b.box.y0 >= 200)).toBe(true);
    expect(bands.some((b) => b.box.x0 < 300 && b.box.y0 < 380)).toBe(false);
  });

  it("phrases set smaller than the text between panels join them; prose of its size does not", () => {
    // Two rows of two panels, a line of eight words under each upper panel.
    const panels = [
      pic(60, 100, 300, 200),
      pic(320, 100, 560, 200),
      pic(60, 240, 300, 340),
      pic(320, 240, 560, 340),
    ];
    const between = (size: number) =>
      [60, 320].flatMap((x) =>
        [212, 212 + size * 1.2].map((y) =>
          row(y, x, "running text running text running text running text", size),
        ),
      );
    const small = proseLinesOf(between(7));
    expect(findBands(seedsOf(panels, all, [], small, SIZE), small, new Set(), [])).toHaveLength(1);
    const prose = proseLinesOf(between(SIZE));
    expect(
      findBands(seedsOf(panels, all, [], prose, SIZE), prose, new Set(), []).length,
    ).toBeGreaterThan(1);
  });
});

describe("withSides: what stands beside a captioned figure", () => {
  const caption = "Figure 1. The wake curve: as task content grows the state moves from rest.";

  it("takes the tick labels beside a plot within its caption's width", () => {
    const ticks = [0, 1, 2, 3, 4].map((i) => row(110 + 40 * i, 150, `0.${i}`, 7));
    const rows = [...ticks, row(330, 72, caption), row(342, 72, "Four models, same trend.")];
    const p = proseLinesOf(rows);
    const [c] = captionCandidates(p);
    const plot: Box = { x0: 200, y0: 100, x1: 480, y1: 300 };
    const out = withSides(plot, c, "below", p, new Set(c.lines), [], []);
    expect(out.x0).toBe(150);
    expect({ ...out, x0: 200 }).toEqual(plot);
    // A zone beside it stops the growth on that side.
    const other: Box = { x0: 140, y0: 90, x1: 190, y1: 120 };
    expect(withSides(plot, c, "below", p, new Set(c.lines), [], [other])).toEqual(plot);
  });

  it("takes a key beside the plot down to the caption, not past the width of most caption lines", () => {
    const rows = [
      row(110, 385, "Model", 7),
      row(316, 385, "Area", 7),
      // An equation of the next column, its number set close to a line of the caption.
      row(150, 20, "W = 2", SIZE),
      row(330, 72, caption),
      {
        ...row(342, 40, "(26) four models and the same trend, the swing deepest here"),
        size: SIZE,
      },
      row(354, 72, "on the largest model."),
    ];
    const p = proseLinesOf(rows);
    const c = captionCandidates(p).find((x) => x.lead === "Figure");
    if (!c) throw new Error("no caption");
    expect(c.box.x0).toBe(40);
    const plot: Box = { x0: 200, y0: 100, x1: 380, y1: 300 };
    const out = withSides(plot, c, "below", p, new Set(c.lines), [], []);
    expect(out.x0).toBe(200);
    expect(out.x1).toBeGreaterThan(385);
    expect(out.y1).toBeGreaterThan(316);
  });

  it("takes the other panels of the figure and their labels, the pictures of the strip too", () => {
    // A seed found for the right panel only; the left panels are pictures set behind the text.
    const rows = [
      row(98, 115, "(a) snapshot A", 7),
      row(100, 90, "0.5", 7),
      row(160, 115, "(b) snapshot B", 7),
      row(162, 90, "0.5", 7),
      row(200, 200, "x/c", 7),
      row(250, 79, caption),
    ];
    const p = proseLinesOf(rows);
    const [c] = captionCandidates(p);
    const right: Box = { x0: 350, y0: 88, x1: 440, y1: 205 };
    const pictures: Box[] = [
      { x0: 108, y0: 88, x1: 310, y1: 132 },
      { x0: 108, y0: 147, x1: 310, y1: 191 },
    ];
    const out = withSides(right, c, "below", p, new Set(c.lines), pictures, []);
    expect(out.x0).toBe(90);
    expect(out.x1).toBe(440);
  });

  it("leaves a column of prose beside a figure narrower than its caption", () => {
    const rows = [...column(110, 8, 60), row(330, 60, caption)];
    const p = proseLinesOf(rows);
    const c = captionCandidates(p).find((x) => x.lead === "Figure");
    if (!c) throw new Error("no caption");
    const plot: Box = { x0: 320, y0: 100, x1: 520, y1: 300 };
    expect(withSides(plot, c, "below", p, new Set(c.lines), [], [])).toEqual(plot);
  });
});

describe("a mark at the side of a paragraph", () => {
  // A caution sign at the head of a paragraph of the second column, whose first lines run
  // beside it; the first column holds a worksheet's step that reads as a caption.
  const rows = [
    ...[0, 1, 2].map((i) => row(70 + i * STEP, 222, "running text running text running")),
    ...[0, 1, 2].map((i) => row(106 + i * STEP, 255, "running text running text runs.")),
    ...[0, 1, 2].map((i) => row(142 + i * STEP, 222, "running text running text running")),
    row(118, 42, "Line 4. Be sure to consider the"),
  ];
  const sign = pic(220, 100, 250, 130);

  it("is no seed: it floats, and the text runs beside it", () => {
    const p = proseLinesOf(rows);
    const candidates = captionCandidates(p);
    expect(candidates.map((c) => c.lead)).toEqual(["Line"]);
    const marks = new Set<number>();
    expect(seedsOf([sign], all, candidates, p, SIZE, marks)).toEqual([]);
    expect([...marks]).toEqual([0]);
  });

  it("is a seed with its own caption under it, or with text in it", () => {
    // Without them it is none (the case above).
    expect(seedsOf([sign], all, [], proseLinesOf(rows), SIZE)).toEqual([]);
    const captioned = [...rows, row(145, 215, "Figure 2. Sign.")].filter(
      (r) => !(r.y === 142 && r.words[0].x0 === 222),
    );
    const p = proseLinesOf(captioned);
    const marks = new Set<number>();
    expect(seedsOf([sign], all, captionCandidates(p), p, SIZE, marks)).toHaveLength(1);
    const lettered = proseLinesOf([...rows, row(118, 225, "!")]);
    expect(seedsOf([sign], all, [], lettered, SIZE, marks)).toHaveLength(1);
    expect(marks.size).toBe(0);
  });
});
