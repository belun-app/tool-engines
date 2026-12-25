import { describe, expect, it } from "vitest";
import { type NotePage, type PageNote, matchNotes, parseMark } from "./_pdf-notes.js";
import type { Glyph, PageContent, TextStyle, Word } from "./_pdf-page.js";

const STYLE: TextStyle = {
  font: "Times New Roman",
  size: 9,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "",
  link: "",
};

/** Glyphs of `text`; characters at the positions in `up` are raised. */
function glyphs(text: string, up: number[] = []): Glyph[] {
  return [...text].map((c, i) => ({
    id: i,
    c,
    x: 5 * i,
    y: 100,
    w: 5,
    style: up.includes(i) ? { ...STYLE, vert: "superscript" as const } : STYLE,
    mono: false,
    hidden: false,
    run: 0,
    adv: 5,
    sw: 2.5,
  }));
}

describe("parseMark", () => {
  it("reads a raised number in brackets of the text size (EU notes)", () => {
    expect(parseMark(glyphs("(1)OJ", [1]))).toEqual({
      key: "1",
      open: "(",
      close: ")",
      raised: true,
      length: 3,
    });
  });

  it("reads plain and raised marks with their closing sign", () => {
    expect(parseMark(glyphs("12."))?.length).toBe(3);
    expect(parseMark(glyphs("4)"))?.close).toBe(")");
    expect(parseMark(glyphs("[12]"))?.key).toBe("12");
    expect(parseMark(glyphs("23Text", [0, 1]))).toMatchObject({ key: "23", raised: true });
    expect(parseMark(glyphs("∗†"))?.key).toBe("*†");
    expect(parseMark(glyphs("aText", [0]))?.key).toBe("a");
  });

  it("refuses what is no mark", () => {
    expect(parseMark(glyphs("1234"))).toBeNull();
    expect(parseMark(glyphs("1,2", [0, 1, 2]))).toBeNull();
    expect(parseMark(glyphs("(1"))).toBeNull();
    expect(parseMark(glyphs("Text"))).toBeNull();
    expect(parseMark(glyphs("(1]"))).toBeNull();
  });
});

describe("matchNotes", () => {
  /** A word "late." with raised `mark` after it, on a line at y. */
  const word = (mark: string, y: number): Word => {
    const gs = glyphs(
      `late.${mark}`,
      [...mark].map((_, i) => 5 + i),
    ).map((g) => ({ ...g, y }));
    return {
      glyphs: gs,
      x0: 0,
      x1: 5 * gs.length,
      y,
      size: 9,
      text: `late.${mark}`,
    };
  };
  const note = (mark: string): PageNote => ({
    mark,
    open: "",
    close: "",
    segs: [],
    tag: 0,
    matched: false,
    glyphs: [],
    id: 0,
  });
  const page = (index: number, marks: string[], notes: PageNote[]): NotePage => ({
    page: {
      index,
      rows: marks.map((m, i) => ({ words: [word(m, 100 + 20 * i)] })),
    } as unknown as PageContent,
    pieces: [],
    found: { notes, lead: [], leadTag: 0 },
  });

  it("ties a note set on the next page to its mark, in number order only", () => {
    const n1 = note("1");
    const n2 = note("2");
    const n7 = note("7");
    const n9 = note("9");
    // Page 1 marks 1, 7, 2; its note 1 and the next page's notes 2, 7, 9.
    matchNotes([page(0, ["1", "7", "2"], [n1]), page(1, [], [n2, n7, n9])]);
    expect(n1.matched && n2.matched).toBe(true);
    expect(n2.glyphs[0].c).toBe("2");
    // 7 stands between the tied marks 1 and 2: out of order, no note of its own here.
    expect(n7.matched).toBe(false);
    expect(n9.matched).toBe(false);
  });
});
