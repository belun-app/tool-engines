// Covers `assignHeadings`: a heading of two lines joined by its bookmark, labels that count and
// their titles, the span of the bookmarks, styles that come back, stacks and numbers alone,
// numbered items that head prose, the levels of series, the confirmed entries of contents lists
// and the heads such a list leaves out.
import { describe, expect, it } from "vitest";
import { type Block, type Paragraph, blankParagraph } from "./_pdf-blocks.js";
import { assignHeadings, paragraphText } from "./_pdf-headings.js";
import type { TextStyle } from "./_pdf-page.js";
import type { OutlineItem } from "./_pdf-tags.js";

const BODY: TextStyle = {
  font: "Times New Roman",
  size: 10,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "",
  link: "",
};

/** Glyph ids `from` to `to`. */
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, k) => from + k);

/** A paragraph of one page with the body's look, `before` points of room above it. */
function para(text: string, before: number, page: number, ids: number[]): Paragraph {
  return {
    ...blankParagraph(),
    runs: [{ t: "text", text, style: BODY }],
    align: "center",
    before,
    source: { page, rows: 1, style: BODY, bold: 0, italic: 0, chars: text.length, x0: 63 },
    glyphIds: [{ page, ids }],
  };
}

describe("assignHeadings: bookmarks", () => {
  // arxiv-physics-2612.06406 p21 (CC BY 4.0): an appendix heading centred on two lines, then at
  // once a heading of the level under it, each with a bookmark, then the text.
  const page = (): Block[] => [
    para("D. DETAILS OF THE THREE-DIMENSIONAL", 9.6, 20, range(1773, 1803)),
    para("MEASUREMENTS", 2.5, 20, range(1804, 1815)),
    para("D.1. Correlations and Response to Eruptions", 6.4, 20, range(1816, 1853)),
    {
      ...para(
        "For the correlations of Section 3.4 and of this appendix, we average both tilt series over 500 rg/c, subtract their means, and take the magnitude of their complex number.",
        6.4,
        20,
        range(1854, 2034),
      ),
      align: "both",
    },
  ];
  const outline: OutlineItem[] = [
    { title: "Synthetic Images and Position-Angle Measurement", level: 1, page: 17 },
    { title: "Dependence on the Observer's Azimuth", level: 1, page: 17 },
    { title: "Details of the Power Spectra and of the Tests", level: 1, page: 17 },
    { title: "Details of the Three-Dimensional Measurements", level: 1, page: 20 },
    { title: "Correlations and Response to Eruptions", level: 2, page: 20 },
  ];

  it("joins a heading's two lines and keeps the heading after them, with its glyphs", () => {
    const blocks = page();
    assignHeadings({ pages: [{ blocks }], body: BODY, outline });
    const paras = blocks.filter((b): b is Paragraph => b.t === "p");
    expect(paras.map((p) => [paragraphText(p), p.heading > 0])).toEqual([
      ["D. DETAILS OF THE THREE-DIMENSIONAL MEASUREMENTS", true],
      ["D.1. Correlations and Response to Eruptions", true],
      [expect.stringMatching(/^For the correlations/), false],
    ]);
    expect(paras.flatMap((p) => p.glyphIds.flatMap((g) => g.ids))).toEqual(range(1773, 2034));
  });
});

/** A paragraph of `look` (bold, italic, size) with `before` points above it, aligned `align`. */
function line(
  text: string,
  before: number,
  page: number,
  look: Partial<TextStyle> = {},
  align: Paragraph["align"] = "center",
): Paragraph {
  const style = { ...BODY, ...look };
  return {
    ...blankParagraph(),
    runs: [{ t: "text", text, style }],
    align,
    before,
    source: {
      page,
      rows: 1,
      style,
      bold: style.bold ? 1 : 0,
      italic: style.italic ? 1 : 0,
      chars: text.length,
      x0: align === "center" ? 280 : 63,
    },
    glyphIds: [{ page, ids: [page * 1000 + before] }],
  };
}

const PROSE =
  "The Member States shall bring into force the laws, regulations and administrative provisions necessary to comply with this act.";

const headingsOf = (pages: Block[][], outline: OutlineItem[] = []) => {
  assignHeadings({ pages: pages.map((blocks) => ({ blocks })), body: BODY, outline });
  return pages
    .flat()
    .flatMap((b) => (b.t === "columns" ? b.cols.flat() : [b]))
    .filter((b): b is Paragraph => b.t === "p" && b.heading > 0)
    .map((p) => [paragraphText(p), p.heading]);
};

describe("assignHeadings: labels that count", () => {
  // eu-32026d2200-en: two articles, each a centred italic label in the body's size over prose.
  it("takes two centred labels that count from 1 as headings", () => {
    const page = [
      line("Article 1", 26, 1, { italic: true }),
      line(PROSE, 6, 1, {}, "both"),
      line("Article 2", 26, 1, { italic: true }),
      line(PROSE, 6, 1, {}, "both"),
    ];
    expect(headingsOf([page])).toEqual([
      ["Article 1", 1],
      ["Article 2", 1],
    ]);
  });

  it("takes no two labels that are not centred, nor labels that do not count", () => {
    const left = [
      line("Article 1", 26, 1, { italic: true }, "left"),
      line(PROSE, 6, 1, {}, "both"),
      line("Article 2", 26, 1, { italic: true }, "left"),
      line(PROSE, 6, 1, {}, "both"),
    ];
    expect(headingsOf([left])).toEqual([]);
    const jumps = [
      line("Article 3", 26, 1, { italic: true }),
      line(PROSE, 6, 1, {}, "both"),
      line("Article 7", 26, 1, { italic: true }),
      line(PROSE, 6, 1, {}, "both"),
    ];
    expect(headingsOf([jumps])).toEqual([]);
  });

  // eu-32026l2250-en: a bold title under each article, closer to it than to the text.
  it("takes the bold title under each label one level below it", () => {
    const page = [
      line("Article 1", 26, 1, { italic: true }),
      line("Amendment of Implementing Directive 2014/21/EU", 10, 1, { bold: true }),
      line(PROSE, 12, 1, {}, "both"),
      line("Article 2", 26, 1, { italic: true }),
      line("Addressees", 10, 1, { bold: true }),
      line(PROSE, 9, 1, {}, "both"),
    ];
    expect(headingsOf([page])).toEqual([
      ["Article 1", 1],
      ["Amendment of Implementing Directive 2014/21/EU", 2],
      ["Article 2", 1],
      ["Addressees", 2],
    ]);
  });

  // eu-32024r1689-en: the bookmarks name the annexes at the end; the articles before them are
  // read as in a document without bookmarks.
  it("reads the pages before the span of the bookmarks as unguided", () => {
    const articles = [1, 2, 3].map((n) => [
      line(`Article ${n}`, 26, n, { italic: true }),
      line(PROSE, 6, n, {}, "both"),
    ]);
    const annexes = ["ANNEX I", "ANNEX II", "ANNEX III"].map((t, k) => [
      line(t, 26, 10 + k, { size: 8.5 }),
      line(PROSE, 6, 10 + k, {}, "both"),
    ]);
    const outline = ["ANNEX I", "ANNEX II", "ANNEX III"].map((title, k) => ({
      title,
      level: 2,
      page: 10 + k,
    }));
    const pages = [...articles, ...annexes];
    expect(headingsOf(pages, outline).map(([t]) => t)).toEqual([
      "Article 1",
      "Article 2",
      "Article 3",
      "ANNEX I",
      "ANNEX II",
      "ANNEX III",
    ]);
  });
});

/** `n` paragraphs of prose on `page`. */
const prose = (n: number, page: number) =>
  Array.from({ length: n }, () => line(PROSE, 6, page, {}, "both"));

describe("assignHeadings: styles that come back, and stacks", () => {
  // fr-2026-20435 p1: a stack of bold lines over the text; the one under the first continues it.
  it("takes no line of a stack under a line of its style", () => {
    const page = [
      line("DEPARTMENT OF COMMERCE", 12, 1, { bold: true }, "left"),
      line("National Oceanic and Atmospheric Administration", 4, 1, { bold: true }, "left"),
      ...prose(2, 1),
      line("Background", 12, 1, { bold: true }, "left"),
      ...prose(2, 1),
      line("Discussion", 12, 1, { bold: true }, "left"),
      ...prose(2, 1),
    ];
    expect(headingsOf([page]).map(([t]) => t)).toEqual(["Background", "Discussion"]);
  });

  // An act's title on three lines of one bold style: the second opens in lower case and could
  // head nothing itself, and the third goes on with the stack all the same.
  it("takes no line of a stack whose line before only carries the stack on", () => {
    const page = [
      line("COMMISSION IMPLEMENTING REGULATION (EU) 2026/2250", 12, 1, { bold: true }, "left"),
      line("of 12 October 2026", 4, 1, { bold: true }, "left"),
      line("Laying Down Rules for the Fishing Fleet", 4, 1, { bold: true }, "left"),
      ...prose(2, 1),
      line("Background", 12, 1, { bold: true }, "left"),
      ...prose(2, 1),
      line("Discussion", 12, 1, { bold: true }, "left"),
      ...prose(2, 1),
    ];
    expect(headingsOf([page]).map(([t]) => t)).toEqual(["Background", "Discussion"]);
  });

  // eu-32026l2250-en p1: the act's number over the masthead, in a size of its own.
  it("drops a heading without a letter whose look is no other heading's", () => {
    const number = line("2026/2250", 12, 1, { size: 13 });
    number.heading = 1;
    const page = [number, ...prose(3, 1), line("Background", 12, 1, { bold: true }, "left")];
    page.push(...prose(2, 1), line("Discussion", 12, 1, { bold: true }, "left"), ...prose(2, 1));
    expect(headingsOf([page]).map(([t]) => t)).toEqual(["Background", "Discussion"]);
  });

  // fr-2026-20435 p3: italic lines without a number over prose, after the document's headings.
  it("takes italic lines without a number that stand over text after a heading", () => {
    const italic = (t: string) => line(t, 4, 2, { italic: true }, "left");
    const pages = [
      [
        line("Background", 12, 1, { bold: true }, "left"),
        ...prose(2, 1),
        line("Discussion", 12, 1, { bold: true }, "left"),
        ...prose(2, 1),
      ],
      [italic("Catch Limits"), ...prose(1, 2), italic("Sector Allocations"), ...prose(1, 2)],
      [italic("Seasonal Closure"), ...prose(1, 2)],
    ];
    expect(headingsOf(pages).map(([t]) => t)).toEqual([
      "Background",
      "Discussion",
      "Catch Limits",
      "Sector Allocations",
      "Seasonal Closure",
    ]);
  });

  // eu-32024r1689-en: centred lines in capitals, regular, each over text, on two pages and more.
  it("takes centred lines of a style of their own, without bold, that come back", () => {
    const head = (t: string, page: number) => line(t, 20, page);
    const pages = [
      [head("GENERAL PROVISIONS", 1), ...prose(6, 1)],
      [head("REMEDIES", 2), ...prose(6, 2)],
      [head("FINAL PROVISIONS", 3), ...prose(6, 3)],
    ];
    expect(headingsOf(pages).map(([t]) => t)).toEqual([
      "GENERAL PROVISIONS",
      "REMEDIES",
      "FINAL PROVISIONS",
    ]);
  });

  // A section that ends in a short sentence, or in a list item, in the style of the centred
  // heading in capitals under it: the sentence is text, not the first line of a stack.
  it("takes a centred heading in capitals under a short sentence of its style", () => {
    const head = (t: string, page: number) => line(t, 20, page);
    const pages = [
      [head("GENERAL PROVISIONS", 1), ...prose(6, 1)],
      [
        ...prose(5, 2),
        line("We thank the referees for their comments on the first draft.", 6, 2, {}, "left"),
        head("REMEDIES", 2),
        ...prose(6, 2),
      ],
      [head("FINAL PROVISIONS", 3), ...prose(6, 3)],
    ];
    expect(headingsOf(pages).map(([t]) => t)).toEqual([
      "GENERAL PROVISIONS",
      "REMEDIES",
      "FINAL PROVISIONS",
    ]);
  });

  it("takes a centred heading in capitals under a bulleted item", () => {
    const head = (t: string, page: number) => line(t, 20, page);
    const bullet = line("Short final item", 6, 2, {}, "left");
    bullet.list = {
      kind: "bullet",
      level: 0,
      marker: "•",
      format: "bullet",
      pattern: "•",
      value: 1,
    };
    const pages = [
      [head("GENERAL PROVISIONS", 1), ...prose(6, 1)],
      [...prose(5, 2), bullet, head("REMEDIES", 2), ...prose(6, 2)],
      [head("FINAL PROVISIONS", 3), ...prose(6, 3)],
    ];
    expect(headingsOf(pages).map(([t]) => t)).toEqual([
      "GENERAL PROVISIONS",
      "REMEDIES",
      "FINAL PROVISIONS",
    ]);
  });

  // fr-2026-20435 p3: a bold heading of 81 characters takes three rows of a column of 170 pt.
  it("does not count the rows of a short heading in a narrow column", () => {
    const long = line(
      "Management Measures in Amendment 62 That Will Not Be Codified by This Final Rule",
      12,
      1,
      { bold: true },
      "left",
    );
    if (long.source) long.source.rows = 3;
    const col = [
      line("Background", 12, 1, { bold: true }, "left"),
      ...prose(2, 1),
      long,
      ...prose(2, 1),
      line("Discussion", 12, 1, { bold: true }, "left"),
      ...prose(2, 1),
    ];
    const columns: Block = {
      t: "columns",
      cols: [col, prose(4, 1)],
      widths: [170, 170],
      gaps: [12],
      flows: [false],
    };
    expect(headingsOf([[columns]]).map(([t]) => t)).toEqual([
      "Background",
      "Management Measures in Amendment 62 That Will Not Be Codified by This Final Rule",
      "Discussion",
    ]);
  });
});

/** Item `n` of a numbered list, its text `indent` points in, hanging its marker. */
function item(t: string, n: number, before: number, page = 1): Paragraph {
  const p = line(t, before, page, {}, "left");
  p.list = {
    kind: "number",
    level: 0,
    marker: `${n}.`,
    format: "decimal",
    pattern: "%1.",
    value: n,
  };
  p.indent = 18;
  p.first = -18;
  return p;
}

const GROUPS = [
  "Families",
  "Businesses",
  "Communities",
  "Workers",
  "Schools",
  "Farms",
  "Courts",
  "Hospitals",
  "Ports",
  "Tribes",
];

describe("assignHeadings: numbered items that head prose", () => {
  // fr-2026-21024 p8–p16: "1. Impacts on Aliens, Families, Businesses, and Communities" over
  // pages of text at the margin, then "2. …", "3. …".
  it("takes numbered items with text under them at the margin as headings", () => {
    const page = [
      item("Impacts on Aliens, Families, Businesses, and Communities", 1, 12),
      ...prose(2, 1),
      item("Impacts on Specific Populations", 2, 12),
      ...prose(2, 1),
      item("Discrimination and Value-Based Considerations", 3, 12),
      ...prose(2, 1),
    ];
    expect(headingsOf([page]).map(([t]) => t)).toEqual([
      "1. Impacts on Aliens, Families, Businesses, and Communities",
      "2. Impacts on Specific Populations",
      "3. Discrimination and Value-Based Considerations",
    ]);
    expect(page.filter((b) => b.t === "p" && b.list).length).toBe(0);
  });

  it("takes every short item of a series that heads prose, one with no prose under it too", () => {
    const page: Block[] = [];
    for (let n = 1; n <= 10; n++) {
      if (n === 7) {
        // Long and ending in a stop: an item, whatever stands under it.
        page.push(
          item("Each Member State shall lay down the rules on penalties for infringements.", n, 12),
          ...prose(2, 1),
        );
        continue;
      }
      page.push(item(`Impacts on ${GROUPS[n - 1]}`, n, 12));
      // Item 3 stands directly over item 4.
      if (n !== 3) page.push(...prose(2, 1));
    }
    const heads = headingsOf([page]).map(([t]) => t);
    expect(heads).toEqual(
      [1, 2, 3, 4, 5, 6, 8, 9, 10].map((n) => `${n}. Impacts on ${GROUPS[n - 1]}`),
    );
    const items = page.filter((b): b is Paragraph => b.t === "p" && b.list !== null);
    expect(items.map((p) => p.list?.value)).toEqual([7]);
  });

  it("leaves a list of its own elsewhere in a document whose numbered items head prose", () => {
    const page: Block[] = [];
    for (let n = 1; n <= 9; n++)
      page.push(item(`Impacts on ${GROUPS[n - 1]}`, n, 12), ...prose(2, 1));
    // Two items set apart in the last section, with the text that goes on under them at their
    // indent: their numbers count from 1 again, as a section's would.
    const after = line(PROSE, 4, 1, {}, "both");
    after.indent = 18;
    page.push(item("Collect the data", 1, 12), item("Publish the results", 2, 12), after);
    expect(headingsOf([page]).map(([t]) => t)).toEqual(
      GROUPS.slice(0, 9).map((g, k) => `${k + 1}. Impacts on ${g}`),
    );
    const items = page.filter((b): b is Paragraph => b.t === "p" && b.list !== null);
    expect(items.map((p) => paragraphText(p))).toEqual([
      "1. Collect the data",
      "2. Publish the results",
    ]);
  });

  it("leaves a list whose items follow one another, and items with their text under them", () => {
    const list = [
      item("Impacts on Aliens", 1, 12),
      item("Impacts on Specific Populations", 2, 4),
      item("Discrimination and Value-Based Considerations", 3, 4),
      ...prose(2, 1),
    ];
    expect(headingsOf([list])).toEqual([]);
    const under = (n: number) => {
      const p = line(PROSE, 4, 1, {}, "both");
      p.indent = 18;
      return [item(`Step number ${n}`, n, 12), p];
    };
    expect(headingsOf([[...under(1), ...under(2), ...under(3)]])).toEqual([]);
  });
});

describe("assignHeadings: levels of labels that count", () => {
  // eu-32024r1689-en: SECTION 1 starts again in each CHAPTER, the articles count on through both.
  it("puts a series that starts again inside another under it, the others ranked by first appearance", () => {
    const chapter = (n: string) => line(`CHAPTER ${n}`, 26, 1);
    const section = (n: number) => line(`SECTION ${n}`, 26, 1);
    const article = (n: number) => [line(`Article ${n}`, 26, 1, { italic: true }), ...prose(1, 1)];
    const page = [
      chapter("I"),
      ...article(1),
      chapter("II"),
      section(1),
      ...article(2),
      section(2),
      ...article(3),
      chapter("III"),
      section(1),
      ...article(4),
    ];
    expect(headingsOf([page])).toEqual([
      ["CHAPTER I", 1],
      ["Article 1", 2],
      ["CHAPTER II", 1],
      ["SECTION 1", 2],
      ["Article 2", 2],
      ["SECTION 2", 2],
      ["Article 3", 2],
      ["CHAPTER III", 1],
      ["SECTION 1", 2],
      ["Article 4", 2],
    ]);
  });

  // Chapters and schedules both start again under each TITLE; the annexes stand inside nothing
  // and come after the last TITLE: a series of the TITLEs' rank, not one under the last TITLE.
  it("gives two series inside one parent its level plus one, and a series after the last parent the parent's level", () => {
    const label = (t: string) => [line(t, 26, 1), ...prose(1, 1)];
    const page = [
      ...label("TITLE I"),
      ...label("CHAPTER 1"),
      ...label("CHAPTER 2"),
      ...label("Schedule 1"),
      ...label("TITLE II"),
      ...label("Schedule 1"),
      ...label("CHAPTER 1"),
      ...label("ANNEX I"),
      ...label("ANNEX II"),
    ];
    expect(headingsOf([page])).toEqual([
      ["TITLE I", 1],
      ["CHAPTER 1", 2],
      ["CHAPTER 2", 2],
      ["Schedule 1", 2],
      ["TITLE II", 1],
      ["Schedule 1", 2],
      ["CHAPTER 1", 2],
      ["ANNEX I", 1],
      ["ANNEX II", 1],
    ]);
  });
});

describe("assignHeadings: contents entries", () => {
  // Heads set in the body's look, which only a contents list names: no size, weight or number
  // tells them from the text.
  const heads = ["Introduction", "Scope of the review", "Findings", "Costs of the program"];
  const levels = [1, 2, 1, 2];
  const pageOf = (k: number) => 1 + (k >> 1);
  const pages = () => {
    const at = heads.map((h, k) => line(h, 24, pageOf(k), {}, "left"));
    const prose = (page: number) => line(PROSE, 6, page, {}, "both");
    // The words of a head again in the text, on the head's page: no entry was confirmed by it.
    const again = line("Findings", 12, 2, {}, "left");
    return {
      at,
      again,
      blocks: [
        [at[0], prose(1), at[1], prose(1)],
        [at[2], prose(2), again, prose(2), at[3], prose(2)],
      ] as Block[][],
    };
  };

  it("makes the paragraph an entry was confirmed by a heading of the entry's level", () => {
    const { at, again, blocks } = pages();
    const contents = heads.map((title, k) => ({
      title,
      level: levels[k],
      p: at[k],
      page: pageOf(k),
    }));
    assignHeadings({
      pages: blocks.map((b) => ({ blocks: b })),
      body: BODY,
      outline: [],
      contents,
    });
    const made = blocks.flat().filter((b): b is Paragraph => b.t === "p" && b.heading > 0);
    expect(made.map((p) => [paragraphText(p), p.heading])).toEqual([
      ["Introduction", 1],
      ["Scope of the review", 2],
      ["Findings", 1],
      ["Costs of the program", 2],
    ]);
    expect(again.heading).toBe(0);
  });

  it("counts an entry the bookmarks name already once in the outline", () => {
    const { at, blocks } = pages();
    // Three heads bookmarked, four bookmarks of pages far away; the list names the three and one
    // more. Counted twice, the three would leave four matches of eleven items: under 0.4.
    const outline: OutlineItem[] = [
      ...heads.slice(0, 3).map((title, k) => ({ title, level: levels[k], page: pageOf(k) })),
      ...["Annex A", "Annex B", "Annex C", "Annex D"].map((title) => ({
        title,
        level: 1,
        page: 40,
      })),
    ];
    const contents = heads.map((title, k) => ({
      title,
      level: levels[k],
      p: at[k],
      page: pageOf(k),
    }));
    assignHeadings({ pages: blocks.map((b) => ({ blocks: b })), body: BODY, outline, contents });
    expect(at.map((p) => p.heading)).toEqual(levels);
  });
});

describe("assignHeadings: headings a contents list leaves out", () => {
  const chapters = ["Background", "Methods of the survey", "Results", "Policy options"];
  const subheads = [
    ["Earlier studies", "Sources of data"],
    ["Sample design", "Weighting"],
    ["Enrolment", "Completion rates"],
    ["Grants to states", "Tax credits"],
  ];
  /** A chapter head on page `k + 1`, in 14 pt bold. */
  const chapter = (k: number) => line(chapters[k], 24, k + 1, { size: 14, bold: true }, "left");
  /**
   * Runs `assignHeadings` with a confirmed entry for each of `heads` at its level in `levels`
   * (1 when left out) and no bookmarks; the headings made, with their levels.
   */
  const guidedBy = (pages: Block[][], heads: Paragraph[], levels: number[] = []) => {
    const contents = heads.map((p, k) => ({
      title: paragraphText(p),
      level: levels[k] ?? 1,
      p,
      page: p.source?.page ?? 0,
    }));
    assignHeadings({
      pages: pages.map((blocks) => ({ blocks })),
      body: BODY,
      outline: [],
      contents,
    });
    return pages
      .flat()
      .filter((b): b is Paragraph => b.t === "p" && b.heading > 0)
      .map((p) => [paragraphText(p), p.heading]);
  };

  // A printed list that names only the chapters, while bold lines of the body's size head the
  // sections inside them.
  it("takes bold lines of body size over prose one level below the chapters the list names", () => {
    const heads = chapters.map((_, k) => chapter(k));
    const pages = heads.map((head, k) => [
      head,
      ...prose(2, k + 1),
      ...subheads[k].flatMap((t) => [
        line(t, 12, k + 1, { bold: true }, "left"),
        ...prose(2, k + 1),
      ]),
    ]);
    expect(guidedBy(pages, heads)).toEqual(
      chapters.flatMap((t, k) => [[t, 1], ...subheads[k].map((s) => [s, 2])]),
    );
  });

  // Heads of two levels in the body's look, which the list alone tells from the text: a bold
  // line is one level below the entry before it, not of the level its size fits.
  it("puts a heading the list leaves out one level below the entry before it", () => {
    const heads = chapters.map((t, k) => line(t, 24, 1 + (k >> 1), {}, "left"));
    const pages: Block[][] = [[], []];
    for (const [k, head] of heads.entries()) {
      const page = 1 + (k >> 1);
      pages[page - 1].push(head, ...prose(1, page));
      for (const t of subheads[k])
        pages[page - 1].push(line(t, 12, page, { bold: true }, "left"), ...prose(2, page));
    }
    const levels = [1, 2, 1, 2];
    expect(guidedBy(pages, heads, levels)).toEqual(
      chapters.flatMap((t, k) => [[t, levels[k]], ...subheads[k].map((s) => [s, levels[k] + 1])]),
    );
  });

  // A line in large bold type over the text after the last chapter (a back cover's banner) is
  // no head under that chapter, and the bold subheads stay one level below their chapters.
  it("leaves a line larger than the chapters out of the heads below them", () => {
    const heads = chapters.map((_, k) => chapter(k));
    const pages = heads.map((head, k) => [
      head,
      ...prose(2, k + 1),
      ...subheads[k].flatMap((t) => [
        line(t, 12, k + 1, { bold: true }, "left"),
        ...prose(2, k + 1),
      ]),
    ]);
    pages[3].push(line("Further reading online", 40, 4, { size: 18, bold: true }, "left"));
    pages[3].push(...prose(2, 4));
    expect(guidedBy(pages, heads)).toEqual([
      ...chapters.flatMap((t, k) => [[t, 1], ...subheads[k].map((s) => [s, 2])]),
      ["Further reading online", 1],
    ]);
  });

  // A scan's subheads of one look, read as 13 and 13.5 pt: one level.
  it("ranks heads the list leaves out whose sizes differ by a fraction of a point as one", () => {
    const heads = chapters.map((_, k) => chapter(k));
    const pages = heads.map((head, k) => [
      head,
      ...subheads[k].flatMap((t, n) => [
        line(t, 12, k + 1, { bold: true, size: n === 0 ? 10 : 10.5 }, "left"),
        ...prose(2, k + 1),
      ]),
    ]);
    expect(guidedBy(pages, heads)).toEqual(
      chapters.flatMap((t, k) => [[t, 1], ...subheads[k].map((s) => [s, 2])]),
    );
  });

  // The articles of an act count through its chapters, and the list names only the chapters.
  it("takes labels that count between the chapters the list names, one level below them", () => {
    const heads = chapters.map((_, k) => chapter(k));
    const pages = heads.map((head, k) => [
      head,
      ...[1, 2].flatMap((n) => [
        line(`Article ${2 * k + n}`, 20, k + 1, { italic: true }),
        ...prose(2, k + 1),
      ]),
    ]);
    expect(guidedBy(pages, heads)).toEqual(
      chapters.flatMap((t, k) => [
        [t, 1],
        [`Article ${2 * k + 1}`, 2],
        [`Article ${2 * k + 2}`, 2],
      ]),
    );
  });

  // Numbered items over prose at the margin, counting from 1 again in each chapter.
  it("takes numbered items that head prose inside the chapters the list names, one level below them", () => {
    const heads = chapters.map((_, k) => chapter(k));
    const pages = heads.map((head, k) => [
      head,
      ...subheads[k].flatMap((t, n) => [item(t, n + 1, 12, k + 1), ...prose(2, k + 1)]),
    ]);
    expect(guidedBy(pages, heads)).toEqual(
      chapters.flatMap((t, k) => [[t, 1], ...subheads[k].map((s, n) => [`${n + 1}. ${s}`, 2])]),
    );
  });
});

describe("assignHeadings: large lines before the headings a contents list names", () => {
  // crs-rl33238 (public domain): a cover with a masthead, the report's title and its date and
  // author in large type; the contents list names the headings from the text on, none before.
  const large = (t: string, page: number, size: number, bold = false) => {
    const p = line(t, 12, page, { size, bold }, "left");
    p.heading = 1;
    return p;
  };
  const heads: Array<[string, number, number]> = [
    ["Rationales for Government Support", 16, 1],
    ["The Public Benefits of Education", 16, 1],
    ["Civic Participation", 14, 2],
    ["Crime", 14, 2],
  ];
  const doc = () => {
    const masthead = large("CRS Report for Congress", 1, 28);
    const title = large("The Benefits of Education", 1, 19, true);
    const cover = [
      masthead,
      title,
      large("December 29, 2005", 1, 15, true),
      large("Linda Levine", 1, 15),
    ];
    const named = heads.map(([t, size]) => large(t, 2, size, true));
    // After the first heading named only a line in the look of one is a heading.
    const quote = large("Education pays for itself", 2, 18);
    const text = [named[0], ...prose(2, 2), quote, ...prose(1, 2)];
    for (const p of named.slice(1)) text.push(p, ...prose(2, 2));
    return { masthead, title, quote, named, pages: [cover, text] };
  };

  it("takes the top line of the front pages as the title and a line as large as a heading named before them, where no bookmark names one", () => {
    const { masthead, title, quote, named, pages } = doc();
    const contents = heads.map(([t, , level], k) => ({ title: t, level, p: named[k], page: 2 }));
    assignHeadings({
      pages: pages.map((blocks) => ({ blocks })),
      body: BODY,
      outline: [],
      contents,
    });
    const made = pages.flat().filter((b): b is Paragraph => b.t === "p" && b.heading > 0);
    expect(made.map((p) => [paragraphText(p), p.heading])).toEqual([
      ["The Benefits of Education", 1],
      ...heads.map(([t, , level]) => [t, level]),
    ]);
    // A known limit, not what is wanted: the masthead is the largest line of the front pages and
    // is taken as the title, while the report's own title becomes a heading of level 1. Nothing
    // tells a series name from a title yet (it comes back on other reports, not in this one).
    expect(masthead.title).toBe(true);
    expect(title.title).toBe(false);
    expect(quote.heading).toBe(0);
    // Where bookmarks name the headings, they speak for the cover too.
    const marked = doc();
    const outline = heads.map(([title, , level]) => ({ title, level, page: 2 }));
    expect(headingsOf(marked.pages, outline)).toEqual(heads.map(([t, , level]) => [t, level]));
    expect(marked.masthead.title).toBe(true);
  });
});
