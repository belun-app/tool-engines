/**
 * `mathZones` (_pdf-math-zones.ts): displayed formulas among a region's lines, cut into rows with
 * their labels (M4, M6).
 */

import { describe, expect, it } from "vitest";
import { checkLabels, checkZoneShares } from "./_pdf-invariants.js";
import { type RegionLine, lineOf } from "./_pdf-lines.js";
import { absorb } from "./_pdf-math-lines.js";
import { linearText } from "./_pdf-math-write.js";
import { type ZonePage, labelText, mathZones, rowWords } from "./_pdf-math-zones.js";
import { type PageBuilder, page } from "./_pdf-model.fixture.js";
import type { Word } from "./_pdf-page.js";

/** The words of a page as region lines, one per baseline, top down. */
function linesOf(words: readonly Word[]): RegionLine[] {
  const by = new Map<number, Word[]>();
  for (const w of words) by.set(w.y, [...(by.get(w.y) ?? []), w]);
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([y, ws]) => {
      ws.sort((a, b) => a.x0 - b.x0);
      const row = { y, size: Math.max(...ws.map((w) => w.size)), words: ws };
      return lineOf(row, row, ws);
    });
}

const pageOf = (b: PageBuilder, drawing: Partial<ZonePage> = {}): ZonePage => ({
  bars: b.bars,
  inks: new Map(),
  metrics: b.build().metrics,
  rules: [],
  vrules: [],
  frames: [],
  pictures: [],
  lattices: [],
  ...drawing,
});

/** The column the lines are set in. */
const FRAME = { x0: 72, x1: 540 };

/** Words from `x`, left to right with a space between; returns the x after them. */
function text(b: PageBuilder, words: string[], x: number, y: number): number {
  let at = x;
  for (const t of words) at = b.word(t, at, y).x1 + 2.5;
  return at;
}

/** A line of prose across the column. */
const prose = (b: PageBuilder, y: number) =>
  text(b, ["lorem", "ipsum", "dolor", "sit", "amet", "consectetur", "adipiscing", "elit"], 72, y);

/** A label at the right edge of the column. */
const label = (b: PageBuilder, t: string, y: number) => b.word(t, FRAME.x1 - 5 * t.length, y);

const textOf = (l: RegionLine) => l.words.map((w) => w.text).join(" ");

describe("mathZones: displayed formulas", () => {
  it("finds a labelled display between two lines of prose, its label out of its tree", () => {
    const b = page();
    prose(b, 300);
    text(b, ["x", "=", "a", "+", "b"], 260, 324);
    label(b, "(1)", 324);
    prose(b, 348);
    const zones = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zones).toHaveLength(1);
    const [zone] = zones;
    expect(zone.rows).toHaveLength(1);
    const [row] = zone.rows;
    expect(row.label?.words.map((w) => w.text)).toEqual(["(1)"]);
    expect(row.label?.side).toBe("right");
    expect(row.node).not.toBeNull();
    expect(rowWords(row).map((w) => w.text)).toEqual(["x", "=", "a", "+", "b"]);
    expect(checkLabels(zone.rows)).toEqual([]);
    expect(checkZoneShares(zone)).toEqual([]);
  });

  it("takes a display's fraction with its parts into one row", () => {
    const b = page();
    prose(b, 280);
    const x = text(b, ["y", "="], 250, 312);
    b.formula({ t: "frac", num: "a", den: "b" }, x, 312);
    label(b, "(2)", 312);
    prose(b, 344);
    const lines = absorb(linesOf(b.words), pageOf(b));
    const zones = mathZones(lines, FRAME, pageOf(b));
    expect(zones).toHaveLength(1);
    expect(zones[0].rows).toHaveLength(1);
    expect(zones[0].rows[0].node?.t).toBe("row");
    expect(zones[0].rows[0].label?.words[0].text).toBe("(2)");
  });

  it("cuts two labelled equations into two rows", () => {
    const b = page();
    prose(b, 300);
    text(b, ["x", "=", "a"], 260, 324);
    label(b, "(3)", 324);
    text(b, ["y", "=", "b"], 260, 338);
    label(b, "(4)", 338);
    prose(b, 362);
    const [zone] = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zone.rows.map((r) => r.label?.words[0].text)).toEqual(["(3)", "(4)"]);
  });

  it("keeps the lines of one equation in one row: a relation or an operator opens the next, a fence left open goes on", () => {
    const b = page();
    prose(b, 300);
    text(b, ["x", "=", "(a", "+", "b"], 240, 324);
    text(b, ["+", "c)"], 260, 344);
    text(b, ["=", "d"], 260, 364);
    label(b, "(7)", 364);
    text(b, ["y", "=", "(e"], 240, 384);
    text(b, ["f)"], 260, 404);
    label(b, "(8)", 404);
    prose(b, 428);
    const [zone] = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zone.rows.map((r) => [r.lines.length, r.label?.words[0].text])).toEqual([
      [3, "(7)"],
      [2, "(8)"],
    ]);
  });

  it("reads a broken equation whose lines hold fractions by bands: a bar ties its parts' lines (D)", () => {
    // Six lines: a numerator, a main line and a denominator twice. Not absorbed (a display's
    // fraction often is not: arxiv-2611.12482 p9 (25)), so each part is a line of the row.
    const b = page();
    prose(b, 280);
    let x = text(b, ["x", "="], 230, 320);
    b.formula({ t: "frac", num: { t: "row", items: ["a", "+", "b"] }, den: "c" }, x, 320);
    x = text(b, ["+"], 245, 350);
    b.formula({ t: "frac", num: "d", den: { t: "row", items: ["e", "+", "f"] } }, x, 350);
    label(b, "(1)", 350);
    prose(b, 390);
    const [zone] = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zone.rows).toHaveLength(1);
    const [row] = zone.rows;
    expect(row.lines).toHaveLength(6);
    expect(row.node).toBeNull();
    expect(row.parts?.map((p) => linearText(p.node))).toEqual(["x = (a + b)/c", "+ d/(e + f)"]);
    expect(row.parts?.map((p) => p.y)).toEqual([320, 350]);
    expect(row.label?.words[0].text).toBe("(1)");
  });

  it("gives a label on a line of its own the equation it is centred on", () => {
    const b = page();
    prose(b, 300);
    text(b, ["x", "=", "a"], 260, 324);
    text(b, ["y", "=", "b"], 260, 344);
    label(b, "(9)", 334);
    prose(b, 368);
    const [zone] = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zone.rows).toHaveLength(1);
    expect(zone.rows[0].label?.words[0].text).toBe("(9)");
    // Level with its first line, it is that line's: the second is an equation of its own.
    const c = page();
    text(c, ["lorem", "ipsum."], 72, 300);
    text(c, ["x", "=", "a"], 260, 324);
    label(c, "(9)", 324);
    text(c, ["y", "=", "b"], 260, 344);
    prose(c, 368);
    const [other] = mathZones(linesOf(c.words), FRAME, pageOf(c));
    expect(other.rows.map((r) => r.label?.words[0].text ?? null)).toEqual(["(9)", null]);
  });

  it("takes no line beside drawing for a display: labels of a diagram drawn with rules", () => {
    const b = page();
    prose(b, 300);
    text(b, ["x", "=", "a", "+", "b"], 240, 324);
    prose(b, 360);
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b))).toHaveLength(1);
    // A box of the diagram drawn under it, 2.4 pt down: no zone.
    const rule = { x0: 230, y0: 329, x1: 330, y1: 329 };
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b, { rules: [rule] }))).toEqual([]);
    // A frame that holds the line is a boxed equation: its edges do not count.
    const frame = { x0: 230, y0: 312, x1: 330, y1: 330 };
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b, { frames: [frame] }))).toHaveLength(1);
  });

  it("stops at prose: two displays apart are two zones", () => {
    const b = page();
    text(b, ["x", "=", "a"], 260, 300);
    label(b, "(5)", 300);
    prose(b, 314);
    text(b, ["y", "=", "b"], 260, 328);
    label(b, "(6)", 328);
    const zones = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zones).toHaveLength(2);
    expect(zones.every((z) => z.rows.length === 1)).toBe(true);
  });

  it("leaves a formula line wrapped from a full line of prose in its paragraph", () => {
    const b = page();
    prose(b, 300);
    text(b, ["x", "=", "a", "+", "b"], 72, 312);
    const zones = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zones).toEqual([]);
  });

  it("finds nothing on a page of prose", () => {
    const b = page();
    for (let y = 300; y < 400; y += 12) prose(b, y);
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b))).toEqual([]);
  });

  it("gives a row one label: a second label on it stays text of the row (invariant M4)", () => {
    const b = page();
    prose(b, 300);
    text(b, ["x", "=", "a"], 260, 324);
    label(b, "(7)", 324);
    // A second number at the right edge, a little under the row's baseline, within its height.
    label(b, "(8)", 326);
    prose(b, 350);
    const zones = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zones).toHaveLength(1);
    const [row] = zones[0].rows;
    expect(zones[0].rows).toHaveLength(1);
    expect(row.label?.words.map((w) => w.text)).toEqual(["(7)"]);
    expect(rowWords(row).map((w) => w.text)).toContain("(8)");
    expect(checkLabels(zones[0].rows)).toEqual([]);
  });

  it("reads a number set as mathematics in two words, `(𝐴.` and `1)`, as one label", () => {
    // word-eq6-wide: `(𝐴.1)` in the math font, the thin space after the point 1.7 pt (0.15 em),
    // `𝐴` U+1D434.
    const b = page();
    prose(b, 300);
    text(b, ["x", "=", "a"], 260, 324);
    const one = b.word("1)", FRAME.x1 - 10, 324);
    b.word("(𝐴.", one.x0 - 1.7 - "(𝐴.".length * 5, 324);
    prose(b, 348);
    const zones = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zones).toHaveLength(1);
    const [row] = zones[0].rows;
    expect(row.label?.words.map((w) => w.text)).toEqual(["(𝐴.", "1)"]);
    expect(labelText(row.label?.words ?? [])).toBe("(A.1)");
    expect(rowWords(row).map((w) => w.text)).toEqual(["x", "=", "a"]);
    // Words of a formula before a number are no part of it: `𝑎 (1)` with `𝑎` 1.7 pt before.
    const c = page();
    prose(c, 300);
    text(c, ["x", "=", "a"], 260, 324);
    const n = c.word("(1)", FRAME.x1 - 15, 324);
    c.word("𝑏", n.x0 - 1.7 - 10, 324);
    prose(c, 348);
    const [other] = mathZones(linesOf(c.words), FRAME, pageOf(c));
    expect(other?.rows[0].label ?? null).toBeNull();
  });

  it("reads a numbered array of numbers between tall parentheses as a display", () => {
    // `(1 2 3; 4 5 6) (B.5)` as Word sets it: the parentheses and the number on the main
    // baseline, the rows over and under it. Once the number is a label every word left is
    // neutral; the parentheses' ink, taller than a line, is the evidence.
    const matrix = (tall: boolean) => {
      const b = page();
      prose(b, 290);
      // Columns 10 pt apart: more than a column strip.
      const row = (digits: string[], y: number) =>
        digits.forEach((d, k) => b.word(d, 272 + 15 * k, y));
      row(["1", "2", "3"], 318);
      const open = b.word("(", 262, 326);
      const close = b.word(")", 309, 326);
      label(b, "(B.5)", 326);
      row(["4", "5", "6"], 334);
      prose(b, 362);
      const inks = new Map(
        tall ? [open, close].map((w) => [w.glyphs[0].id, { top: 308, bottom: 342 }] as const) : [],
      );
      return mathZones(linesOf(b.words), FRAME, pageOf(b, { inks }));
    };
    const zones = matrix(true);
    expect(zones).toHaveLength(1);
    expect(zones[0].rows).toHaveLength(1);
    const [row] = zones[0].rows;
    expect(row.label?.words.map((w) => w.text)).toEqual(["(B.5)"]);
    expect(row.node && linearText(row.node)).toBe("(1, 2, 3; 4, 5, 6)");
    // Without the drawn fence, three lines of digits and a number are text.
    expect(matrix(false)).toEqual([]);
  });

  it("leaves a numbered line of digits without tall delimiters as text", () => {
    const b = page();
    prose(b, 300);
    text(b, ["(", "1", "2", "3", ")"], 260, 324);
    label(b, "(4)", 324);
    prose(b, 348);
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b))).toEqual([]);
  });

  it("takes no scale of a plot for a display: its axis is drawn over it", () => {
    const b = page();
    prose(b, 300);
    for (const [k, t] of ["−2", "−1", "0", "1", "µ", "2"].entries()) b.word(t, 120 + 40 * k, 324);
    prose(b, 348);
    const axis = { x0: 110, y0: 313, x1: 340, y1: 313 };
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b, { rules: [axis] }))).toEqual([]);
  });

  it("takes a line at a script's size within a display's height into its row", () => {
    const b = page();
    prose(b, 300);
    text(b, ["F", "=", "a", "+", "b"], 260, 324);
    label(b, "(9)", 324);
    // The words of a script set as a line of their own, under the formula's F, inside its height.
    b.word("detection", 262, 326, 7);
    prose(b, 350);
    const zones = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zones).toHaveLength(1);
    expect(zones[0].rows).toHaveLength(1);
    expect(rowWords(zones[0].rows[0]).map((w) => w.text)).toContain("detection");
    expect(checkZoneShares(zones[0])).toEqual([]);
  });

  it("leaves no zone around a word of the text: parts of a formula set in the text", () => {
    const b = page();
    // A text line with a parenthesis pair set apart under it, inside its height and width.
    text(b, ["we", "find", "that", "the", "value", "is", "large"], 120, 300);
    text(b, ["(", "x", "+", "1", ")", "(", "y", ")"], 150, 305);
    prose(b, 330);
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b))).toEqual([]);
  });

  it("splits a display at a line of text level with one of its lines", () => {
    const b = page();
    prose(b, 280);
    text(b, ["x", "=", "a", "+", "b"], 240, 304);
    label(b, "(1)", 304);
    // A line of the display level with a line of text beside it, in the same region.
    text(b, ["(", "y", ")"], 250, 326);
    text(b, ["so", "that"], 72, 324);
    text(b, ["z", "=", "c", "+", "d"], 240, 348);
    label(b, "(2)", 348);
    prose(b, 372);
    const zones = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zones.map((z) => z.rows.map((r) => r.label?.words[0].text))).toEqual([["(1)"], ["(2)"]]);
  });

  it("leaves an item of a list and a caption as text, whatever their share", () => {
    const b = page();
    prose(b, 300);
    text(b, ["4.", "Return", "Z", "=", "x", "+", "y"], 120, 324);
    text(b, ["Figure", "1:", "G", "=", "Y", "+", "X"], 200, 348);
    prose(b, 372);
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b))).toEqual([]);
  });

  // arxiv-2611.19326 p4: "(i) if k = (n choose 2), then", an item of a definition's list.
  it("leaves an item with a letter or a roman number as its marker as text", () => {
    const b = page();
    prose(b, 300);
    text(b, ["(i)", "if", "Z", "=", "x", "+", "y"], 120, 324);
    text(b, ["(ii)", "if", "Z", "=", "x", "−", "y"], 120, 348);
    text(b, ["b)", "if", "Z", "=", "x", "·", "y"], 120, 372);
    prose(b, 396);
    expect(mathZones(linesOf(b.words), FRAME, pageOf(b))).toEqual([]);
  });

  it("leaves a sentence dense with formulas at the left edge out of the display under it", () => {
    // word-eq1-calibri p5: `A set 𝐴 ⊆ ℝ is bounded when |𝑥| ≤ 𝑀 for all 𝑥 ∈ 𝐴 and some 𝑀 > 0.`
    // (a share of 0.58) over (23), whose row it made a sentence and refused.
    const math = ["x+y≤M", "+", "y≥N", "+", "z∈A", "−", "w=v", "+", "u≤t", "+", "s=r", "−", "q≥p"];
    const display = (b: PageBuilder, first: string[]) => {
      text(b, ["lorem", "ipsum."], 72, 300);
      text(b, [...first, ...math], 72, 324);
      text(b, ["E", "=", "m", "+", "p"], 280, 344);
      label(b, "(23)", 344);
      prose(b, 368);
      return mathZones(linesOf(b.words), FRAME, pageOf(b)).flatMap((z) => z.rows);
    };
    const sentence = display(page(), ["A", "set", "R", "is"]);
    expect(sentence.map((r) => r.lines.map(textOf))).toEqual([["E = m + p (23)"]]);
    // Opening with mathematics, the same line is a formula line of the display.
    const formula = display(page(), ["R", "≅", "S", "∪", "T"]);
    expect(formula.flatMap((r) => r.lines.map(textOf))).toContain(`R ≅ S ∪ T ${math.join(" ")}`);
  });

  it("finds a centred display without a label by its inset", () => {
    const b = page();
    prose(b, 300);
    text(b, ["E", "=", "m", "+", "p"], 280, 324);
    prose(b, 348);
    const zones = mathZones(linesOf(b.words), FRAME, pageOf(b));
    expect(zones).toHaveLength(1);
    expect(zones[0].found.value).toBe("inset");
    expect(zones[0].rows[0].label).toBeNull();
    expect(zones[0].rows[0].lines.map(textOf)).toEqual(["E = m + p"]);
  });
});
