// Covers the second half of the contents reader: the levels of a list over its pages and columns
// (`levelLists`), the keys titles are compared by (`titleKey`), and the paragraphs that confirm
// an entry's target (`linkContents`).
import { describe, expect, it } from "vitest";
import {
  type ContentsEntry,
  type ContentsZone,
  type TocInfo,
  levelLists,
  linkContents,
  titleKey,
} from "./_pdf-contents.js";
import type { Word } from "./_pdf-page.js";

/* ------------------------------------------------------------------ levels */

/** A word of 11 points: only its text and size are read. */
const word = (text: string) => ({ text, size: 11 }) as unknown as Word;

/** A list whose number column ends at `right`, an item at each left edge of `xs`. */
function zone(right: number, xs: number[]): ContentsZone {
  const entries: ContentsEntry[] = xs.map((x0, k) => ({
    lines: [[[word(`Title ${k}`)]]],
    number: word(String(k + 1)),
    ref: { text: String(k + 1), kind: "decimal", value: k + 1 },
    leaders: [],
    level: 1,
    x0,
    to: null,
  }));
  return {
    kind: "contents",
    box: { x0: Math.min(...xs), y0: 0, x1: right, y1: 0 },
    found: { value: "numbers", evidence: [] },
    entries,
    right,
    leaders: false,
    words: [],
    caption: null,
  };
}
const levels = (z: ContentsZone) => z.entries.map((e) => e.level);

describe("levelLists", () => {
  it("measures indents from the number column, so a list goes on over a mirrored page", () => {
    // Odd page: margins 72 and 72; even page: 90 and 54, the whole list 18 points to the right.
    const odd = zone(523, [72, 84, 96, 84]);
    const even = zone(541, [102, 114, 102]);
    levelLists([
      { zones: [odd], tolX: 2 },
      { zones: [even], tolX: 2 },
    ]);
    expect(levels(odd)).toEqual([1, 2, 3, 2]);
    expect(levels(even)).toEqual([2, 3, 2]);
  });

  it("levels the second column of a page with the first", () => {
    const left = zone(280, [72, 84, 84]);
    const right = zone(523, [327, 327, 327]);
    levelLists([{ zones: [left, right], tolX: 2 }]);
    expect(levels(left)).toEqual([1, 2, 2]);
    expect(levels(right)).toEqual([2, 2, 2]);
  });
});

/* ------------------------------------------------------------------ keys */

describe("titleKey", () => {
  it("strips a word and its number, not a word before a word of the letters of numerals", () => {
    expect(titleKey("a mild winter")).toBe("amildwinter");
    expect(titleKey("Vitamin D deficiency")).toBe("vitaminddeficiency");
    expect(titleKey("vitamin d deficiency")).toBe("vitaminddeficiency");
    expect(titleKey("The civil service")).toBe("thecivilservice");
    expect(titleKey("Plan C overview")).toBe("plancoverview");
    expect(titleKey("The mix of rules")).toBe("themixofrules");
    expect(titleKey("Vitamin D Deficiency")).toBe("vitaminddeficiency");
    expect(titleKey("Plan B Overview")).toBe("planboverview");
    expect(titleKey("Part D Spending")).toBe("partdspending");
    // One letter is a number where the title is set apart from it: by a stop, a colon, the tab
    // of an entry whose label is a piece of its own, or the break of a head on two lines.
    expect(titleKey("Appendix I Objectives and methods")).toBe("appendixiobjectivesandmethods");
    expect(titleKey("Appendix I\tObjectives and methods")).toBe("objectivesandmethods");
    expect(titleKey("Appendix I\nObjectives and methods")).toBe("objectivesandmethods");
    expect(titleKey("Appendix B: Methods")).toBe("methods");
    expect(titleKey("Appendix B. Methods")).toBe("methods");
    expect(titleKey("Appendix I: Objectives")).toBe("objectives");
    expect(titleKey("Appendix iv. Tables")).toBe("tables");
    expect(titleKey("Part II methods")).toBe("methods");
    expect(titleKey("Chapter 1. Rules for everyone")).toBe("rulesforeveryone");
    expect(titleKey("Table A-1. Costs")).toBe("costs");
    expect(titleKey("4.6.1. Countermeasures")).toBe("countermeasures");
    // An appendix's table: its roman numeral and the table's number.
    expect(titleKey("Table VI.2: Costs")).toBe("costs");
    expect(titleKey("Figure IV-3. Costs")).toBe("costs");
  });
});

/* ------------------------------------------------------------------ targets */

type Para = Parameters<typeof linkContents>[0][number]["blocks"][number] & { t: "p" };

/** A paragraph of `page` (0-based). */
const para = (text: string, page: number, more: Partial<Para> = {}): Para => ({
  t: "p",
  runs: [{ t: "text", text }],
  heading: 0,
  glyphIds: [{ page, ids: [1] }],
  ...more,
});

/** An entry of a list on page 0 that names `title` on the page that prints `value`. */
const entry = (title: string, value: number): Para & { toc: TocInfo } =>
  para(`${title} ${value}`, 0, {
    toc: { level: 1, ref: { text: String(value), kind: "decimal", value }, to: null, title },
  }) as Para & { toc: TocInfo };

/** The text of the paragraph an entry leads to, or null. */
function targetOf(e: { toc: TocInfo }, paras: Para[]): string | null {
  const p = paras.find((q) => q.bookmark !== undefined && q.bookmark === e.toc.target);
  return p ? (p.runs[0] as { text: string }).text : null;
}

const LOREM =
  "The agency reviewed the programs it runs and the offices that run them over the five years.";

describe("linkContents", () => {
  it("confirms an entry by a paragraph that ends with its title, a caption or a run-in head", () => {
    const entries = [
      entry("Scope", 2),
      entry("Background", 2),
      entry("Methods", 3),
      entry("Figure 3. Costs by year", 3),
      entry("Agencies Have Varying Privacy Management Structures", 4),
      entry("Findings", 4),
      entry("Index", 4),
    ];
    const body = [
      // The head of `Scope` is missed (in a picture): sentences that open with the titles' words.
      para("Scope of this report is limited to the programs the agency runs itself.", 1),
      para("Background checks were made on every applicant for a position.", 1),
      para(LOREM, 1),
      para("Methods. We read every report the agency filed since 2010 and its budgets.", 2),
      para(
        "Figure 3. Costs by year, in constant dollars of 2020, for each of the offices of the agency",
        2,
      ),
      // A side head in two paragraphs, then the body.
      para("Agencies Have Varying Privacy", 3),
      para("Management Structures", 3),
      para(LOREM, 3),
      para("Findings", 3),
      para(LOREM, 3),
      // A head and a note set right of it, apart by a tab.
      para("Index", 3, {
        runs: [
          { t: "text", text: "Index" },
          { t: "tab" },
          { t: "text", text: "See the introduction for the ways you can reach us." },
        ],
      }),
    ];
    const printedOn = (i: number) => ({ fmt: "decimal", value: i + 1 });
    linkContents([{ blocks: entries }, { blocks: body }], printedOn);
    expect(entries.map((e) => targetOf(e, body))).toEqual([
      null,
      null,
      "Methods. We read every report the agency filed since 2010 and its budgets.",
      "Figure 3. Costs by year, in constant dollars of 2020, for each of the offices of the agency",
      "Agencies Have Varying Privacy",
      "Findings",
      "Index",
    ]);
  });

  it("looks on every page that prints a number, the nearest to the targets before it first", () => {
    // Pages 0 to 3 print 1 to 4; the annexes, pages 4 to 6, print 1 to 3 again.
    const printedOn = (i: number) => ({ fmt: "decimal", value: i < 4 ? i + 1 : i - 3 });
    const entries = [
      entry("Introduction", 1),
      entry("Tables", 3),
      entry("Methods of the survey", 2),
      entry("Tables", 3),
    ];
    const pages = [
      [para("Introduction", 0), para(LOREM, 0)],
      [para(LOREM, 1)],
      [para("Tables", 2), para(LOREM, 2)],
      [para(LOREM, 3)],
      [para(LOREM, 4)],
      [para("Methods of the survey", 5), para(LOREM, 5)],
      [para("Tables", 6), para(LOREM, 6)],
    ];
    linkContents([{ blocks: entries }, ...pages.map((blocks) => ({ blocks }))], printedOn);
    const body = pages.flat();
    const pageOf = (e: { toc: TocInfo }) =>
      body.find((q) => q.bookmark !== undefined && q.bookmark === e.toc.target)?.glyphIds[0].page;
    expect(entries.map(pageOf)).toEqual([0, 2, 5, 6]);
  });

  it("moves a number by the commonest offset when the page that prints it does not hold the title", () => {
    // The titles stand two pages after their numbers; one page prints a number of its own, 3,
    // which the list's third entry names.
    const titles = ["Introduction", "Background", "Methods of the survey", "Findings"];
    const entries = titles.map((t, k) => entry(t, k + 1));
    const pages = titles.map((t, k) => [para(t, k + 3), para(LOREM, k + 3)]);
    const printedOn = (i: number) => (i === 2 ? { fmt: "decimal", value: 3 } : null);
    linkContents(
      [{ blocks: entries }, { blocks: [para(LOREM, 1)] }, { blocks: [para(LOREM, 2)] }].concat(
        pages.map((blocks) => ({ blocks })),
      ),
      printedOn,
    );
    const body = pages.flat();
    const pageOf = (e: { toc: TocInfo }) =>
      body.find((q) => q.bookmark !== undefined && q.bookmark === e.toc.target)?.glyphIds[0].page;
    expect(entries.map(pageOf)).toEqual([3, 4, 5, 6]);
  });

  it("leads a table's entry to its caption cut after its first line, not to a caption of another number", () => {
    // Captions set beside their tables: the first line of each opens the table, the rest are read
    // into paragraphs after it; only the last caption is whole.
    const entries = [
      entry("Table VI.2: Logistic Regression Predicting Deaths in Two-Car Crashes, Unweighted", 2),
      entry("Table VI.3: Logistic Regression Predicting Deaths in One-Car Crashes, Weighted", 3),
      entry("Table VI.4: Logistic Regression Predicting Deaths in Two-Car Crashes, Weighted", 3),
    ];
    const body = [
      para("Table VI.2: Logistic Regression", 1),
      para("Variable", 1),
      para("Beta", 1),
      para(LOREM, 1),
      para("Table VI.3: Logistic Regression", 2),
      para("Variable", 2),
      para("Beta", 2),
      para("Table VI.4: Logistic Regression Predicting Deaths in Two-Car Crashes, Weighted", 2),
      para(LOREM, 2),
    ];
    const printedOn = (i: number) => ({ fmt: "decimal", value: i + 1 });
    linkContents([{ blocks: entries }, { blocks: body }], printedOn);
    expect(entries.map((e) => targetOf(e, body))).toEqual([
      "Table VI.2: Logistic Regression",
      "Table VI.3: Logistic Regression",
      "Table VI.4: Logistic Regression Predicting Deaths in Two-Car Crashes, Weighted",
    ]);
  });
});
