/**
 * `absorb` (_pdf-math-lines.ts): the parts of a formula set in a line of text, on rows of their
 * own, taken into that line as one atom. The formulas are laid out with TeX's numbers
 * (`.formula()`, _pdf-model.fixture.ts).
 */

import { describe, expect, it } from "vitest";
import { type RegionLine, lineOf } from "./_pdf-lines.js";
import { type AbsorbPage, absorb, sourceWord } from "./_pdf-math-lines.js";
import { atomRuns, linearText } from "./_pdf-math-write.js";
import { mathFixture } from "./_pdf-math.fixture.js";
import { type MathSpec, type PageBuilder, page } from "./_pdf-model.fixture.js";
import type { InkBox, Word } from "./_pdf-page.js";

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

const pageOf = (b: PageBuilder, inks = new Map<number, InkBox>()): AbsorbPage => ({
  bars: b.bars,
  inks,
  metrics: b.build().metrics,
});

/** Text words from `x`, left to right with a space between; returns the x after them. */
function text(b: PageBuilder, words: string[], x: number, y: number): number {
  let at = x;
  for (const t of words) at = b.word(t, at, y).x1 + 2.5;
  return at;
}

/** A sentence with a formula in it: `before`, the formula, `after`, on the baseline `y`. */
function sentence(b: PageBuilder, spec: MathSpec, y = 300, before = ["so", "we", "have"]) {
  const x = text(b, before, 72, y);
  const f = b.formula(spec, x, y);
  text(b, ["and", "then"], f.x1 + 2.5, y);
  return f;
}

const atomsOf = (lines: readonly RegionLine[]) =>
  lines.flatMap((l) => l.words.flatMap((w) => (w.atom ? [w.atom] : [])));

describe("absorb: formulas set in a line", () => {
  it("takes an inline fraction with its bar into its line", () => {
    const b = page();
    sentence(b, { t: "frac", num: "a", den: "b" });
    const before = linesOf(b.words);
    expect(before.length).toBe(3);
    const after = absorb(before, pageOf(b));
    expect(after).toHaveLength(1);
    const [atom] = atomsOf(after);
    expect(atom.node?.t).toBe("frac");
    expect(atom.bars).toHaveLength(1);
    expect(after[0].words.map((w) => w.text)).toEqual(["so", "we", "have", "a/b", "and", "then"]);
    // Every glyph of the page is still in the line, once.
    const ids = after[0].words.flatMap((w) => w.glyphs.map((g) => g.id));
    expect(new Set(ids).size).toBe(b.words.flatMap((w) => w.glyphs).length);
  });

  it("takes a fraction without a bar (a binomial's parts) into its line", () => {
    const b = page();
    sentence(b, { t: "frac", num: "n", den: "k", bar: false }, 300, ["so", "x", "="]);
    const after = absorb(linesOf(b.words), pageOf(b));
    expect(after).toHaveLength(1);
    const [atom] = atomsOf(after);
    expect(atom.bars).toHaveLength(0);
    expect(atom.lines.map((l) => l.map((w) => w.text).join(" "))).toEqual(["n", "k"]);
  });

  it("takes a root sign hanging from its top, by its ink, with its bar and radicand", () => {
    const b = page();
    sentence(b, { t: "root", body: "x" });
    // TeX's sign has its origin at its top (CMSY10 radical: ink 0.96 em under it).
    const sign = b.words.flatMap((w) => w.glyphs).find((g) => g.c === "√");
    if (!sign) throw new Error("no sign");
    const top = b.bars[0].box.y0;
    sign.y = top;
    const signWord = b.words.find((w) => w.glyphs.includes(sign)) as Word;
    signWord.y = top;
    const inks = new Map([[sign.id, { top, bottom: top + 0.96 * 10 }]]);
    const after = absorb(linesOf(b.words), pageOf(b, inks));
    expect(after).toHaveLength(1);
    const [atom] = atomsOf(after);
    expect(atom.node?.t).toBe("root");
    expect(atom.bars.map((x) => x.box.y0)).toEqual([top]);
  });

  it("takes a sum's limits into the sentence it stands in", () => {
    const b = page();
    sentence(b, { t: "nary", op: "∑", lower: "k=1", upper: "n", body: "a" });
    // TeX's display sum hangs 1.4 em from its origin (CMEX10 summationdisplay).
    const op = b.words.flatMap((w) => w.glyphs).find((g) => g.c === "∑");
    if (!op) throw new Error("no sum");
    const inks = new Map([[op.id, { top: op.y, bottom: op.y + 1.4 * 10 }]]);
    const after = absorb(linesOf(b.words), pageOf(b, inks));
    expect(after).toHaveLength(1);
    const [atom] = atomsOf(after);
    // The operator and its limits; its body stands beside it in the line.
    expect(atom.node?.t).toBe("nary");
    expect(atom.lines.map((l) => l.map((w) => w.text).join(" "))).toEqual(["n", "∑", "k=1"]);
    expect(after[0].words.map((w) => w.text)).toEqual([
      "so",
      "we",
      "have",
      "∑_(k=1)^n",
      "a",
      "and",
      "then",
    ]);
  });

  it("takes a hat over a letter into its line", () => {
    const b = page();
    sentence(b, { t: "accent", mark: "ˆ", base: "x" });
    const after = absorb(linesOf(b.words), pageOf(b));
    expect(after).toHaveLength(1);
    const [atom] = atomsOf(after);
    expect(atom.node?.t).toBe("accent");
  });

  it("makes two atoms of two inline fractions apart on one line", () => {
    const b = page();
    const f = sentence(b, { t: "frac", num: "a", den: "b" });
    const g = b.formula({ t: "frac", num: "c", den: "d" }, f.x1 + 40, 300);
    text(b, ["end"], g.x1 + 2.5, 300);
    const after = absorb(linesOf(b.words), pageOf(b));
    expect(after).toHaveLength(1);
    expect(atomsOf(after).map((a) => a.node?.t)).toEqual(["frac", "frac"]);
  });

  it("gives a satellite between two text lines to the nearer one", () => {
    const b = page();
    const x = text(b, ["so"], 72, 300);
    b.formula("x", x, 300);
    const x2 = text(b, ["so"], 72, 312);
    const y = b.formula("y", x2, 312);
    // A prime over the y of the lower line, drawn apart from both (not a stream neighbour).
    const prime = b.word("2", y.x0, 309, 7);
    prime.glyphs[0].id = 10_000;
    text(b, ["is"], y.x1 + 2.5, 300);
    text(b, ["is"], y.x1 + 2.5, 312);
    const after = absorb(linesOf(b.words), pageOf(b));
    expect(after).toHaveLength(2);
    expect(after[0].words.some((w) => w.atom)).toBe(false);
    const [atom] = atomsOf(after);
    expect(atom.baseline).toBe(312);
  });

  it("leaves a satellite over a prose word where it is", () => {
    const b = page();
    text(b, ["lorem", "ipsum", "dolor"], 72, 300);
    b.word("2", 110, 294, 7);
    const lines = linesOf(b.words);
    expect(absorb(lines, pageOf(b))).toEqual(lines);
  });

  it("leaves a page without satellites as it is, line for line", () => {
    const b = page();
    text(b, ["lorem", "ipsum"], 72, 300);
    text(b, ["dolor", "sit"], 72, 312);
    const lines = linesOf(b.words);
    const after = absorb(lines, pageOf(b));
    expect(after.every((l, k) => l === lines[k])).toBe(true);
  });
});

describe("atomRuns: an atom written without OMML", () => {
  it("writes a parsed atom's linear text in its glyphs' styles, with no raised runs", () => {
    const b = page();
    sentence(b, { t: "frac", num: { t: "script", base: "a", sup: "2" }, den: "b" });
    const [atom] = atomsOf(absorb(linesOf(b.words), pageOf(b)));
    const runs = atomRuns(atom);
    expect(runs.map((r) => r.text).join("")).toBe("(a^2)/b");
    expect(runs.every((r) => r.style.vert === "")).toBe(true);
  });

  it("writes an atom whose tree is not read as its lines, top down", () => {
    const b = page();
    sentence(b, { t: "frac", num: "a", den: "b" });
    const [atom] = atomsOf(absorb(linesOf(b.words), pageOf(b)));
    const runs = atomRuns({ ...atom, node: null });
    expect(runs.map((r) => r.text).join("")).toBe("a b");
  });
});

describe("absorb on real pages (fixtures/math)", () => {
  /** The fixture's lines as region lines, absorbed with its bars and inks. */
  const absorbed = (name: string) => {
    const fx = mathFixture(name);
    const lines = fx.lines.map((l) => {
      const row = { y: l.y, size: l.size, words: l.words };
      return lineOf(row, row, l.words);
    });
    const metrics = {
      em: 10,
      bodySize: 10,
      lineStep: 12,
      wordGap: 2.5,
      charWidth: 5,
      glyphs: 0,
      rows: 0,
    };
    return absorb(lines, { bars: fx.bars, inks: fx.inks, metrics });
  };
  const text = (l: RegionLine) => l.words.map((w) => w.text).join(" ");

  it("arxiv-2611.19326 p3: the ceiling of a fraction with a root is one line with its sentence", () => {
    const lines = absorbed("arxiv-2611.19326-p3");
    const host = lines.find((l) => text(l).startsWith("n ≥"));
    expect(host).toBeDefined();
    const [atom] = atomsOf([host as RegionLine]);
    expect(
      atom.lines
        .flat()
        .map((w) => w.text)
        .join(" "),
    ).toContain("√");
    expect(lines.some((l) => text(l) === "√" || text(l) === "2")).toBe(false);
  });

  it("arxiv-2611.19326 p7: a ceiling's closer apart from its fraction and its denominator over a line of text are the atom's", () => {
    // The `⌉` stands 1.3 pt right of the fraction's bar: the span that leaves the tall `⌈` open
    // and the one that closes it are one atom. The `2` under the bar stands within reach of the
    // line of the sentence under it, itself a candidate: the line of the bar takes it.
    // The fixture holds the bars of the first ceiling (its listed formula) only.
    const lines = absorbed("arxiv-2611.19326-p7");
    const host = lines.find((l) => text(l).startsWith("mG"));
    const [atom] = atomsOf([host as RegionLine]);
    expect(atom.node && linearText(atom.node)).toBe("⌈(3+√(8k+1))/2⌉");
    expect(atom.lines.map((ws) => ws.map((w) => w.text).join(" "))).toEqual([
      "√",
      "⌈3+ 8k+1 ⌉",
      "2",
    ]);
  });

  it("arxiv-2611.19326 p11: a fraction opening a line is the line's, its denominator left of the line's words", () => {
    const lines = absorbed("arxiv-2611.19326-p11");
    const host = lines.find((l) => text(l).startsWith("⌈") || text(l).startsWith("⌈3+"));
    const [atom] = atomsOf([host as RegionLine]);
    // The comma after it touches the `⌉`: a word of the host met by the atom is the atom's.
    expect(atom.node && linearText(atom.node)).toBe("⌈(3+√(8k+1))/2⌉,");
    expect(lines.some((l) => text(l) === "2")).toBe(false);
  });

  /** The linear text of each atom of `line`, or its lines where its tree is not read. */
  const atomTexts = (line: RegionLine | undefined) =>
    atomsOf(line ? [line] : []).map((a) =>
      a.node
        ? linearText(a.node)
        : a.lines.map((ws) => ws.map((w) => w.text).join(" ")).join(" / "),
    );
  /** Whether any word of `lines`, or of their atoms, is a piece cut from a word of the page. */
  const anyCut = (lines: readonly RegionLine[]) =>
    lines.some((l) =>
      l.words.some((w) => sourceWord(w) || (w.atom?.words ?? []).some((x) => sourceWord(x))),
    );

  it("word-eq5-tight p2: an inline fraction whose parts are scripts of the line is one atom of it", () => {
    // `1` and `4` of `𝑎𝑏 ≤ 1/4` are marked a superscript and a subscript of the line (6.5 pt in a
    // 9 pt line): written as its scripts they came out `𝑎𝑏 ≤ ₄ ¹`.
    const lines = absorbed("word-eq5-tight-p2");
    const host = lines.find((l) => text(l).startsWith("earlier in the text. Then"));
    expect(atomTexts(host)).toEqual(["1/4"]);
    expect(text(host as RegionLine)).toContain("Then 𝑎𝑏 ≤ 1/4 , with equality");
    const glyphs = (host as RegionLine).words.flatMap((w) => (w.atom ? [] : w.glyphs));
    expect(glyphs.filter((g) => g.style.vert !== "").map((g) => g.c)).toEqual([]);
    // The atom's parts are at the size they were set at, not the line's.
    const atom = atomsOf([host as RegionLine])[0];
    expect(atom.words.flatMap((w) => w.glyphs).map((g) => [g.c, g.style.size])).toEqual([
      ["1", 6.5],
      ["4", 6.5],
    ]);
  });

  it("word-eq5-tight p2: a matrix in a sentence takes the parentheses clear of its columns", () => {
    const lines = absorbed("word-eq5-tight-p2");
    const host = lines.find((l) => text(l).startsWith("Euler's identity"));
    expect(atomTexts(host)).toEqual(["(1, 0; 0, 1)"]);
    expect(lines.some((l) => text(l) === "1 0" || text(l) === "0 1")).toBe(false);
  });

  it("word-eq3-cambria-2col p2: ∑ 1/k² and π²/6 in a sentence, no line of `𝑘` or `2` left", () => {
    // `𝑘` (7 pt) and the exponent `2` of `𝜋` (6 pt) are lines of their own, the rest of each
    // fraction scripts of the line; `𝑘` was a display equation of its own.
    const lines = absorbed("word-eq3-cambria-2col-p2");
    const host = lines.find((l) => text(l).startsWith("The series"));
    expect(atomTexts(host)).toEqual(["1/(𝑘^2)", "(𝜋^2)/6"]);
    expect(lines.some((l) => text(l) === "𝑘" || text(l) === "2")).toBe(false);
  });

  it("word-eq3-cambria-2col p3: a matrix in a sentence that holds no other mathematics", () => {
    const lines = absorbed("word-eq3-cambria-2col-p3");
    const host = lines.find((l) => text(l).startsWith("the matrix"));
    expect(atomTexts(host)).toEqual(["(1, 0; 0, 1)"]);
    expect(text(host as RegionLine)).toBe("the matrix (1, 0; 0, 1) is the identity.");
  });

  it("arxiv-2611.21759 p8: in 1/√d the radical sign, hanging from its origin, is under the bar", () => {
    const lines = absorbed("arxiv-2611.21759-p8");
    const host = lines.find((l) => text(l).startsWith("where |ej⟩"));
    expect(atomTexts(host)).toEqual(["1/√(d)"]);
  });

  it("arxiv-2611.23934 p7 (9): a denominator with subscripts under a bar keeps them", () => {
    // The bar stands within an em over the line of `∆ki∆kj`, whose own letters are under it:
    // that line is a part of the fraction, not the line it stands in. Nothing is cut.
    const lines = absorbed("arxiv-2611.23934-p7");
    expect(anyCut(lines)).toBe(false);
    const host = lines.find((l) => text(l).startsWith("νk ="));
    expect(atomTexts(host)).toEqual(["(l_i^⊤ω^∗l_j)/(∆_ki∆_kj)"]);
  });

  it("arxiv-2611.24756 p9: (t − s)^{1/4}, a fraction over the line's baseline, stays its exponent", () => {
    // The `4` under the bar is raised over the baseline of its line (615.74 against 616.86): the
    // fraction is a script, and the display row is read whole by its zone.
    const lines = absorbed("arxiv-2611.24756-p9");
    expect(anyCut(lines)).toBe(false);
    const host = lines.find((l) => text(l).startsWith("≤ 3𝐶𝑇"));
    expect(text(host as RegionLine)).toBe("≤ 3𝐶𝑇 (𝑡 − 𝑠) 4 ‖(𝜂, 𝜔)‖𝐵𝑇 + ‖(𝜂̃, 𝜔̃)‖𝐵𝑇");
    expect(lines.some((l) => text(l) === "1 ( )")).toBe(true);
  });
});
