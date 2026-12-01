import { describe, expect, it } from "vitest";
import { type PageFormat, layoutPages, linesPerPage } from "./_page-layout.js";

const apa: PageFormat = { font: "times", size: 12, spacing: 2, paper: "letter", margin: 1 };
const lines = (text: string, more: Partial<PageFormat> = {}) =>
  layoutPages(text, { ...apa, ...more })?.lines;

describe("linesPerPage", () => {
  it("gives the 23 lines of a double-spaced Letter page in 12 pt Times", () => {
    expect(linesPerPage(apa)).toBe(23);
    expect(linesPerPage({ ...apa, spacing: 1 })).toBe(46);
    // A4: 841.89 - 144 = 697.89 pt; a line is 1.1499 * 24 = 27.6 pt.
    expect(linesPerPage({ ...apa, paper: "a4" })).toBe(25);
    // Courier: 648 / (1.1328 * 12) = 47.67.
    expect(linesPerPage({ ...apa, font: "courier", spacing: 1 })).toBe(47);
  });
});

describe("layoutPages", () => {
  it("breaks lines by the widths of the letters", () => {
    // "w " is 0.722 + 0.25 em = 11.664 pt; 468 pt hold 40 of them (the last space hangs).
    expect(lines("w ".repeat(40))).toBe(1);
    expect(lines("w ".repeat(41))).toBe(2);
    expect(layoutPages("w ".repeat(1500), apa)).toEqual({
      lines: 38,
      linesPerPage: 23,
      pages: 38 / 23,
    });
    // Courier: 7.2 pt a letter, 65 letters in 468 pt.
    expect(lines("a".repeat(65), { font: "courier" })).toBe(1);
    expect(lines("a".repeat(66), { font: "courier" })).toBe(2);
    expect(lines(`${"a".repeat(32)} ${"a".repeat(32)}`, { font: "courier" })).toBe(1);
    expect(lines(`${"a".repeat(33)} ${"a".repeat(32)}`, { font: "courier" })).toBe(2);
  });

  it("counts paragraphs, the indent and blank lines", () => {
    expect(lines("one\ntwo\r\nthree")).toBe(3);
    expect(lines("one\n\ntwo")).toBe(3);
    expect(lines("one\n\n  \ntwo", { skipBlank: true })).toBe(2);
    expect(lines("one\n\n\n")).toBe(1);
    // A half-inch indent takes 36 pt = 5 Courier letters.
    expect(lines("a".repeat(60), { font: "courier", indent: 0.5 })).toBe(1);
    expect(lines("a".repeat(61), { font: "courier", indent: 0.5 })).toBe(2);
  });

  it("breaks after a hyphen or a dash, and cuts a word wider than the line", () => {
    const half = "a".repeat(40);
    expect(lines(`${half}-${half}`, { font: "courier" })).toBe(2);
    expect(lines(`${"a".repeat(60)} ${half}-b`, { font: "courier" })).toBe(2);
    expect(lines("a".repeat(200), { font: "courier" })).toBe(4);
  });

  it("measures accented, typographic and foreign letters", () => {
    expect(lines("é".repeat(65), { font: "courier" })).toBe(1);
    expect(lines("’".repeat(66), { font: "courier" })).toBe(2);
    // A CJK character is a full em: 39 of them in 468 pt at 12 pt.
    expect(lines("字".repeat(39))).toBe(1);
    expect(lines("字".repeat(40))).toBe(2);
    // A combining accent has no width.
    expect(lines("e\u0301".repeat(65), { font: "courier" })).toBe(1);
  });

  it("is zero pages for an empty text and null for an impossible format", () => {
    expect(layoutPages(" \n ", apa)).toMatchObject({ lines: 0, pages: 0 });
    expect(layoutPages("x", { ...apa, margin: 5 })).toBeNull();
    expect(layoutPages("x", { ...apa, size: 0 })).toBeNull();
  });

  it("handles a book quickly", () => {
    const t0 = performance.now();
    layoutPages("Lorem ipsum dolor sit amet, consectetur. ".repeat(25_000), apa);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
