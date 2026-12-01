import { describe, expect, it } from "vitest";
import { type EssayKind, type EssayOptions, countEssayWords } from "./_essay-words.js";
import { countWords } from "./word-counter.js";

const count = (text: string, skip: EssayKind[], more: Partial<EssayOptions> = {}) =>
  countEssayWords(text, { skip, ...more });
const pieces = (text: string, skip: EssayKind[]) =>
  count(text, skip).pieces.map((p) => text.slice(p.start, p.end));

describe("citations", () => {
  it.each([
    "(Smith, 2020)",
    "(2020)",
    "(Smith & Jones, 2019, p. 45; Lee et al., 2021)",
    "(World Health Organization [WHO], 2020)",
    "(van der Berg, 2018)",
    "(J. Smith, personal communication, May 3, 2020)",
    "(ibid., p. 4)",
    "(n.d.)",
    "(Smith, n.d.)",
    "(Smith et al. 2020: 15)",
    "(pp. 15–17)",
    "(U.S. Department of Health, 2019)",
    "(Smith, 2020, as cited in Jones, 2021)",
    "(Brown, 2015a, 2015b)",
    '("The Long Road," 2019)',
    "(see also Morrison 45)",
    "(Macbeth 1.5.17)",
    "(WHO, 2020; see also CDC, 2021)",
    "(OECD, 2021, para. 4)",
    "(Smith p. 45)",
    "(Smith, 2019 p. 45)",
    "(Smith 2019 pp. 4–5)",
    "(Smith, 2019: 45)",
    "(Genesis 1:1)",
    "(Smith 45, 67)",
    "(Smith, 45)",
    "(2019, 2021a)",
    "(Smith, 2001, 2003, 2005, 2008)",
    "(pp. 4, 9–11)",
    "[12]",
    "[3, 5–9]",
  ])("leaves out %s", (cite) => {
    const text = `It grew fast ${cite}.`;
    expect(pieces(text, ["citations"])).toEqual([cite]);
    expect(count(text, ["citations"]).words).toBe(3);
  });

  it.each([
    "(which ended in 1945)",
    "(born 1945)",
    "(May 1945)",
    "(see Figure 2)",
    "(Table 3)",
    "(Chapter 4)",
    "(first 100 people)",
    "(Paris, France)",
    "(Smith)",
    "(1)",
    "(about 2000)",
    "[sic]",
    "(the Smith 2020 study)",
    "(1990, 1991, 1992, 1993 and 1994)",
    "(1990, 1991, 1992, 1993)",
    "(1200, 1350, 980)",
    "(1,200)",
    "(Deaths: 980)",
    "(Round 2: 45)",
    "(Total: 2020)",
    "(a score of 4:1)",
    "(3 May 2020)",
  ])("keeps %s", (text) => {
    expect(pieces(`It grew ${text} fast`, ["citations"])).toEqual([]);
  });

  it("takes a bare page after a quotation only", () => {
    expect(pieces('He "left" (45).', ["citations"])).toEqual(["(45)"]);
    expect(pieces("twelve (12) people", ["citations"])).toEqual([]);
  });

  it("does not turn the punctuation that is left into a word", () => {
    expect(count("It grew (Smith, 2020).", ["citations"])).toMatchObject({ total: 4, words: 2 });
    expect(count("fact.[12] Next", ["citations"])).toMatchObject({ total: 2, words: 2 });
  });
});

const PAPER = [
  "Contents",
  "References 12",
  "Appendix A: Survey 14",
  "",
  "Introduction",
  "",
  "The tide of war turned after the battle, as Smith (2020) says.",
  "",
  "Figure 1: A map of the area",
  "",
  "References",
  "Smith, J. (2020). Book. London.",
  "",
  "Appendix A: Survey",
  "Question one.",
].join("\n");

describe("the parts of a paper", () => {
  it("finds the list and the appendix after the body, not in the contents", () => {
    const r = count(PAPER, ["references", "appendix"]);
    expect(r.pieces.map((p) => [p.kind, p.words])).toEqual([
      ["references", 6],
      ["appendix", 5],
    ]);
    expect(r.words).toBe(r.total - 11);
  });

  it("gives a piece inside the list to the list, once", () => {
    const r = count(PAPER, ["references", "appendix", "captions", "headings", "citations"]);
    expect(r.pieces.map((p) => p.kind)).toEqual([
      "headings",
      "citations",
      "captions",
      "references",
      "appendix",
    ]);
    expect(r.words).toBe(r.total - r.pieces.reduce((a, p) => a + p.words, 0));
  });

  it("takes the other order too, and the usual names of the list", () => {
    const text = "Body text.\nAppendix 1\nData here.\nWorks Cited\nA book.";
    expect(count(text, ["references", "appendix"]).words).toBe(2);
    for (const name of ["Bibliography", "5. References", "## References", "REFERENCE LIST:"]) {
      expect(count(`Body text.\n${name}\nOne, two.`, ["references"]).words).toBe(2);
    }
    expect(count("References are useful.\nMore text.", ["references"]).words).toBe(5);
  });

  it("leaves hand-wrapped text and poems alone when headings are skipped", () => {
    const wrapped =
      "The committee met on Tuesday to discuss the\nnew budget and agreed on the first\npart of it without a vote at all.";
    expect(pieces(wrapped, ["headings"])).toEqual([]);
    const body = "word ".repeat(25).trim();
    expect(pieces(`Intro para ends here.\nMain Findings\n${body}.`, ["headings"])).toEqual([
      "Main Findings",
    ]);
    expect(pieces(`- a list item\n${body}.`, ["headings"])).toEqual([]);
  });

  it("tells a caption from a sentence about a figure", () => {
    expect(pieces("Table 2. Results by year\nFigure 1 shows growth.", ["captions"])).toEqual([
      "Table 2. Results by year",
    ]);
  });
});

describe("quotations, numbers and symbols", () => {
  it("leaves out quoted words of every quote style", () => {
    expect(count("He said “very well done” twice.", ["quotations"]).words).toBe(3);
    expect(count('He said "very well done" twice.', ["quotations"]).words).toBe(3);
    expect(count("He said ‘don’t do it’ twice.", ["quotations"]).words).toBe(3);
    expect(count('a 5" pipe and a 6" pipe', ["quotations"]).words).toBe(7);
    expect(count("Text here.\n> quoted line of three\nEnd.", ["quotations"]).words).toBe(3);
  });

  it("leaves out numbers and lone marks on request", () => {
    expect(count("In 1999 about 25% of 1,200 grew 3x", ["numbers"]).words).toBe(5);
    expect(count("Yes — he & she • left", ["symbols"]).words).toBe(4);
    expect(count("Yes — he", []).words).toBe(3);
  });
});

describe("splitting", () => {
  it("splits hyphens, dashes and slashes, but not numbers and addresses", () => {
    expect(count("a well-known fact", [], { splitHyphens: true })).toMatchObject({
      total: 3,
      words: 4,
      added: 1,
    });
    expect(count("late—too late and/or never", [], { splitDashes: true }).words).toBe(6);
    expect(
      count("12/10/2026 10-20 https://a.b/c-d me@a-b.com", [], {
        splitDashes: true,
        splitHyphens: true,
      }).words,
    ).toBe(4);
  });
});

describe("totals", () => {
  it("agrees with the plain counter when nothing is left out", () => {
    for (const t of ["", "  ", "One two — three (Smith, 2020).", PAPER, "a\u00a0b\tc\r\nd"]) {
      expect(count(t, [])).toMatchObject({
        total: countWords(t).words,
        words: countWords(t).words,
      });
    }
  });

  it("always adds up: total = words - added + left out", () => {
    const skip: EssayKind[] = [
      "references",
      "appendix",
      "captions",
      "headings",
      "quotations",
      "citations",
      "numbers",
      "symbols",
    ];
    const r = count(PAPER, skip, { splitHyphens: true, splitDashes: true });
    expect(r.words - r.added + r.pieces.reduce((a, p) => a + p.words, 0)).toBe(r.total);
  });

  it("does not choke on long lists of numbers in brackets", () => {
    const years = Array.from({ length: 60 }, (_, i) => 1960 + i);
    const small = years.map((y) => y - 1950);
    const texts = [
      `The club won (${years.join(", ")} and 2021) often.`,
      `Olympic years (${years.join(", ")}, etc.) matter.`,
      `The sample (1200, ${years.join(", ")}, 1190 dollars) was skewed.`,
      `Rain (from 2019: ${small.join(", ")} mm) fell.`,
      `Rain (Smith 2019: ${small.join(", ")} mm) fell.`,
      `Rain (Smith, p. ${small.join(", ")} mm) fell.`,
      `Rain (Smith ${small.join(", ")}, mm) fell.`,
      `Rain [${small.join(", ")} mm] fell.`,
      `Rain (${"Smith, ".repeat(50)}) fell.`,
      `Rain (${"2020: ".repeat(60)}x) fell.`,
    ];
    count(texts[0], ["citations"]);
    for (const text of texts) {
      const t0 = performance.now();
      const r = count(text, ["citations"]);
      expect(performance.now() - t0, text).toBeLessThan(250);
      expect(r.pieces, text).toEqual([]);
    }
  });

  it("does not choke on runs of marks", () => {
    for (const unit of ["-", "*", ")", "((a)", "(a", "“a", "—", "a-", "1,", "[1,", "‘", ".)"]) {
      const text = `a ${unit.repeat(20_000)} b`;
      const t0 = performance.now();
      count(text, ["citations", "quotations", "headings", "references", "symbols", "numbers"], {
        splitHyphens: true,
        splitDashes: true,
      });
      expect(performance.now() - t0, unit).toBeLessThan(1500);
    }
  });

  it("handles a book quickly", () => {
    const text = `${"It grew fast (Smith, 2020), they said. ".repeat(20_000)}(((((`;
    const t0 = performance.now();
    expect(count(text, ["citations", "references", "headings", "quotations"]).words).toBe(100_001);
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});
