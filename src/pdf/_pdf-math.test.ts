/**
 * Tests of the formula reader:
 * the token classifier and the math share of `_pdf-math.ts`, the invariants M1–M6 and M8 of
 * `_pdf-invariants.ts`, and the formula builder of `_pdf-model.fixture.ts`; the classifier on the
 * lines of real pages (`fixtures/math`).
 */
import { describe, expect, it } from "vitest";
import {
  INK_SLACK_EM,
  checkAtoms,
  checkLabels,
  checkLeaves,
  checkMathZones,
  checkNode,
  checkZoneShares,
} from "./_pdf-invariants.js";
import type { RegionLine } from "./_pdf-lines.js";
import { mathFixtures } from "./_pdf-math.fixture.js";
import {
  MATH_LINE,
  type MathAtom,
  type MathNode,
  type MathRow,
  type MathZone,
  formulaLine,
  glyphsOf,
  holdsMathChar,
  isMathChar,
  isNary,
  isRelation,
  lineMath,
  neutralLine,
  nodeBox,
  proseLine,
} from "./_pdf-math.js";
import { TEX, page, seeded } from "./_pdf-model.fixture.js";
import type { Glyph, Word } from "./_pdf-page.js";

/* ------------------------------------------------------------------ *
 * Words with a face
 * ------------------------------------------------------------------ */

interface Face {
  font?: string;
  italic?: boolean;
  mono?: boolean;
  /** The marks of the reader, one per character ("" none, "^" superscript, "_" subscript). */
  vert?: string;
  size?: number;
  y?: number;
}

let nextId = 0;

/** A word of one glyph a character, each half an em wide. */
function word(text: string, x0: number, f: Face = {}): Word {
  const size = f.size ?? 10;
  const y = f.y ?? 100;
  const glyphs: Glyph[] = [];
  let x = x0;
  for (const [k, c] of [...text].entries()) {
    const mark = f.vert?.[k] ?? " ";
    const vert = mark === "^" ? "superscript" : mark === "_" ? "subscript" : "";
    const w = 0.5 * size;
    glyphs.push({
      id: nextId++,
      c,
      x,
      y: vert === "superscript" ? y - 0.4 * size : vert === "subscript" ? y + 0.15 * size : y,
      w,
      style: {
        font: f.font ?? "Times",
        size,
        bold: false,
        italic: f.italic ?? false,
        color: "000000",
        shade: "",
        underline: false,
        strike: false,
        vert,
        link: "",
      },
      mono: f.mono ?? false,
      hidden: false,
      run: 0,
      adv: w,
      sw: 0.25 * size,
      ...(vert ? { hostY: y } : {}),
    });
    x += w;
  }
  return { glyphs, x0, x1: x, y, size, text };
}

/** Words set one after another with a space between, each with its face. */
function line(parts: Array<string | [string, Face]>, x0 = 72, y = 100): Word[] {
  const out: Word[] = [];
  let x = x0;
  for (const p of parts) {
    const [text, f] = typeof p === "string" ? [p, {}] : p;
    const w = word(text, x, { y, ...f });
    out.push(w);
    x = w.x1 + 2.5;
  }
  return out;
}

const I: Face = { italic: true };
const classes = (ws: Word[]) => lineMath(ws).classes;

/* ------------------------------------------------------------------ *
 * Characters
 * ------------------------------------------------------------------ */

describe("character classes", () => {
  it("knows the signs of mathematics and none of the text's", () => {
    for (const c of ["+", "=", "≤", "∑", "α", "∂", "\u{1d465}", "ℝ"])
      expect(isMathChar(c), c).toBe(true);
    for (const c of ["a", "Z", "1", ",", ".", "(", "-", "é"]) expect(isMathChar(c), c).toBe(false);
  });

  it("finds the evidence of the page gate of findBars, brackets of < > left out", () => {
    for (const t of ["=", "μ", "a<b", "3.3>", "><", "<<a>", "x\u{1d465}"])
      expect(holdsMathChar(t), t).toBe(true);
    for (const t of ["x", "1", "Sep<11>2014", "<https://a.b>", "<tag>", "Директива", "é"])
      expect(holdsMathChar(t), t).toBe(false);
  });

  it("takes large operators and relations from Unicode's MathClass", () => {
    for (const c of ["∑", "∏", "∫", "∮", "⋃", "⨁"]) expect(isNary(c), c).toBe(true);
    for (const c of ["√", "+", "×", "a"]) expect(isNary(c), c).toBe(false);
    for (const c of ["=", "<", "≤", "∈", "→", "≡"]) expect(isRelation(c), c).toBe(true);
    for (const c of ["+", "∑", "(", "x"]) expect(isRelation(c), c).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Tokens
 * ------------------------------------------------------------------ */

describe("tokens", () => {
  it("makes an italic letter among upright words a token", () => {
    expect(classes(line(["where", ["x", I], "is", "the", "width"]))).toEqual([
      "prose",
      "math",
      "prose",
      "prose",
      "prose",
    ]);
  });

  it("does not make a letter among italic words a token: it is prose", () => {
    const ws = line([
      ["such", I],
      ["a", I],
      ["case", I],
    ]);
    expect(classes(ws)[1]).toBe("neutral");
    expect(lineMath(ws).tokens).toBe(0);
  });

  it("makes + and = tokens in the text's own font", () => {
    expect(classes(line(["1", "+", "2", "=", "3"]))).toEqual([
      "neutral",
      "math",
      "neutral",
      "math",
      "neutral",
    ]);
  });

  it("makes nothing of a monospaced line a token", () => {
    const m = { mono: true, font: "Courier" };
    const ws = line([
      ["a", m],
      ["=", m],
      ["b", m],
      ["/", m],
      ["c", m],
    ]);
    expect(lineMath(ws).tokens).toBe(0);
    expect(formulaLine(ws)).toBe(false);
  });

  it("makes a word with a subscript a token", () => {
    expect(classes(line(["the", ["xi", { italic: true, vert: " _" }], "value"]))[1]).toBe("math");
  });

  it("does not make a footnote mark a token", () => {
    const ws = line(["as", ["shown1", { vert: "     ^" }], "before"]);
    expect(classes(ws)).toEqual(["prose", "prose", "prose"]);
    expect(lineMath(ws).tokens).toBe(0);
  });

  it("does not make a word whose signs bracket or join words a token: a URL, a media type", () => {
    const ws = line([
      "2012,",
      "<https://www.rfc-editor.org/info/rfc6749>.",
      "text/plain;format=flowed",
      "<x>",
      "x=y",
      "q=0.3",
    ]);
    expect(classes(ws)).toEqual(["neutral", "prose", "prose", "math", "math", "math"]);
  });

  it("makes a word with a letter of the mathematical alphabets a token: no word it joins", () => {
    // Word sets `sin𝑥` with no space (word-eq1-calibri p5 (24)); the `𝑥` at its end is a variable,
    // no sign that brackets the word.
    expect(classes(line(["lim", "sin𝑥", "the", "value"]))[1]).toBe("math");
    expect(classes(line(["text/plain;format=flowed"]))).toEqual(["prose"]);
  });

  it("makes an upright operator name neutral, no word of prose", () => {
    // arxiv-2611.21759 (7) opens with `max`: no sentence by its first word.
    expect(classes(line(["max", "Tr(", "log₂", "sin(𝑥)", "deg"]))).toEqual([
      "neutral",
      "prose",
      "neutral",
      "math",
      "neutral",
    ]);
    // Not a name: more letters, another word, italic letters, letters after the name.
    expect(classes(line(["maximum", "sine", ["max", I], "sin(x)", "Pr", "pr"]))).toEqual([
      "prose",
      "prose",
      "prose",
      "prose",
      "neutral",
      "prose",
    ]);
  });

  it("counts a word of letters and signs as no prose", () => {
    expect(classes(line(["x+y", "(see", "it's", "e.g."]))).toEqual([
      "math",
      "prose",
      "prose",
      "neutral",
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * Lines
 * ------------------------------------------------------------------ */

describe("the math share of a line", () => {
  it("answers neutralLine by a word of prose or mathematics, in x order or not", () => {
    // Out of x order, the first word prose: false at once, as `lineMath` says.
    const prose = line(["1.2", "the", "3"]);
    const shuffled = [prose[1], prose[0], prose[2]];
    expect(neutralLine(shuffled)).toBe(false);
    expect(lineMath(shuffled).satellite).toBe(false);
    // All neutral and out of x order: as `lineMath` says.
    const neutral = line(["1.2", "(3)", "4"]);
    const back = [neutral[2], neutral[0], neutral[1]];
    expect(neutralLine(back)).toBe(lineMath(back).satellite);
    expect(neutralLine(back)).toBe(true);
  });

  it("keeps a sentence with three inline variables under MATH_LINE", () => {
    const ws = line([
      "Let",
      ["a", I],
      "and",
      ["b", I],
      "be",
      "two",
      "sides",
      "and",
      ["c", I],
      "the",
      "third",
    ]);
    const m = lineMath(ws);
    expect(m.tokens).toBe(3);
    expect(m.share).toBeLessThan(MATH_LINE);
    expect(m.formula).toBe(false);
  });

  it("finds a formula line", () => {
    const ws = line([["E", I], "=", ["m", I], ["c2", { italic: true, vert: " ^" }]], 250);
    const m = lineMath(ws);
    expect(m.share).toBe(1);
    expect(m.formula).toBe(true);
  });

  it("does not make a paragraph's line that starts with x = 1 a formula line", () => {
    const ws = line([
      ["x", I],
      "=",
      "1",
      "is",
      "the",
      "value",
      "every",
      "parameter",
      "takes",
      "here",
    ]);
    expect(lineMath(ws).formula).toBe(false);
  });

  it("reads Greek letters as letters of words on a line of Greek prose, as variables elsewhere", () => {
    // eurlex-el-32026r2684-el p1, recital (1): Greek prose, its words of every length.
    const prose = line([
      "Σύμφωνα",
      "με",
      "τον",
      "κανονισμό",
      "(ΕΕ)",
      "2022/2371,",
      "ο",
      "Οργανισμός",
      "και",
      "η",
      "Επιτροπή",
    ]);
    const m = lineMath(prose);
    expect(m.tokens).toBe(0);
    expect(m.formula).toBe(false);
    expect(proseLine(prose)).toBe(true);
    // A heading of capitals, its tonos dropped: long words of Greek letters only.
    expect(lineMath(line(["ΕΚΤΕΛΕΣΤΙΚΟΣ", "ΚΑΝΟΝΙΣΜΟΣ"])).formula).toBe(false);
    expect(lineMath(line(["Άρθρο", "1"])).formula).toBe(false);
    // A heading alone on its line, of capitals without the tonos: letters drawn as Latin ones.
    expect(lineMath(line(["ΠΑΡΑΡΤΗΜΑ"])).formula).toBe(false);
    expect(lineMath(line(["ΜΕΡΟΣ", "II"])).formula).toBe(false);
    // Greek variables: no word of Greek prose on the line, so they stay math tokens.
    const display = line([["α", I], "=", ["β", I], "+", ["γ", I]], 250);
    expect(lineMath(display).formula).toBe(true);
    expect(classes(line([["σν", I], "=", ["ηζ", I], "+", ["αβγ", I]], 250))).toEqual([
      "math",
      "math",
      "math",
      "math",
      "math",
    ]);
    // A word with another sign of mathematics stays a math token on a Greek line.
    const mixed = line(["Σύμφωνα", "με", "τον", ["α+β", I]]);
    expect(classes(mixed)).toEqual(["prose", "prose", "prose", "math"]);
  });

  it("keeps Greek tokens of mathematics math tokens beside a long or barred Greek token", () => {
    const tokens = (ws: Word[]) => lineMath(ws).tokens;
    // One token of four Greek letters is no line of Greek prose.
    const display = line([["αβγδ", I], "=", ["εζ", I], "+", ["η", I]], 250);
    expect(tokens(display)).toBe(5);
    expect(lineMath(display).formula).toBe(true);
    // A symbol with Greek indices: its scripts are no letters of a word.
    const christoffel = line(
      [
        ["Γαβγ", { italic: true, vert: " ^__" }],
        "=",
        ["δαμ", { italic: true, vert: " ^^" }],
        ["σν", I],
      ],
      250,
    );
    expect(tokens(christoffel)).toBe(4);
    // Inline tokens on an English line of a physics paper.
    const levi = line([
      "where",
      ["εμνρσ", { italic: true, vert: " ____" }],
      "and",
      ["ξμ", { italic: true, vert: " ^" }],
      "contract",
      "with",
      ["σν", I],
      "here",
    ]);
    expect(classes(levi)).toEqual([
      "prose",
      "math",
      "prose",
      "math",
      "prose",
      "prose",
      "math",
      "prose",
    ]);
    // A letter with a bar, precomposed (U+1FB1) or made so by NFC, is no accent of prose.
    expect(classes(line(["the", "mean", ["\u1fb1β", I], "and", ["γδ", I]]))).toEqual([
      "prose",
      "prose",
      "math",
      "prose",
      "math",
    ]);
    expect(classes(line(["the", "mean", ["α\u0304β", I], "and", ["γδ", I]]))[4]).toBe("math");
    // One long token is not enough: a line of Greek prose has two, or one with an accent.
    expect(tokens(line(["the", "fields", ["μμττ", I], "and", ["γγ", I], "couple"]))).toBe(2);
    expect(tokens(line(["ΕΚΤΕΛΕΣΤΙΚΟΣ", "ΚΑΝΟΝΙΣΜΟΣ", ["αβ", I]]))).toBe(0);
    // A Greek word in another size than the line's is not weighed with it.
    const small = line(["the", "term", ["Λάμδα", { size: 6 }], "with", ["γδ", I], "drops"]);
    expect(classes(small)[4]).toBe("math");
  });

  it("calls a line of neutral words a satellite and a line of nothing no formula", () => {
    expect(lineMath(line(["1", "2"])).satellite).toBe(true);
    expect(lineMath(line(["1", "2"])).formula).toBe(false);
    expect(lineMath([]).share).toBe(0);
    expect(lineMath([]).satellite).toBe(false);
  });

  it("M8: gives the same classes with the words shuffled and at twice the scale", () => {
    const rand = seeded(7);
    const ws = line(["where", ["x", I], "=", ["y", I], "+", "1", "and", ["z", I], "is", "free"]);
    const base = lineMath(ws);
    for (let k = 0; k < 20; k++) {
      const order = ws.map((w, i) => ({ w, i, r: rand() })).sort((a, b) => a.r - b.r);
      const m = lineMath(order.map((o) => o.w));
      expect(order.map((o) => base.classes[o.i])).toEqual(m.classes);
      expect(m.share).toBe(base.share);
    }
    const scaled = ws.map((w) => ({
      ...w,
      x0: 2 * w.x0,
      x1: 2 * w.x1,
      y: 2 * w.y,
      size: 2 * w.size,
      glyphs: w.glyphs.map((g) => ({
        ...g,
        x: 2 * g.x,
        y: 2 * g.y,
        w: 2 * g.w,
        style: { ...g.style, size: 2 * g.style.size },
      })),
    }));
    expect(lineMath(scaled)).toEqual(base);
  });
});

/* ------------------------------------------------------------------ *
 * The formula builder
 * ------------------------------------------------------------------ */

describe("the formula builder (TeX's metrics)", () => {
  it("raises a superscript by sup1 and lowers a subscript by sub2 in display", () => {
    const b = page();
    b.formula({ t: "script", base: "x", sub: "i", sup: "2" }, 100, 300);
    const g = b.words.flatMap((w) => w.glyphs);
    const by = (c: string) => g.find((x) => x.c === c) as Glyph;
    expect(by("x").y).toBe(300);
    expect(by("x").style.vert).toBe("");
    expect(by("2").style.vert).toBe("superscript");
    expect(by("i").style.vert).toBe("subscript");
    expect(by("2").y).toBeLessThan(300 - TEX.sup3 * 10);
    expect(by("i").y).toBeGreaterThan(300 + TEX.sub1 * 10 - 1e-9);
    // The reader gives a marked script the size of its host and the host's baseline.
    expect(by("2").style.size).toBe(10);
    expect(by("2").hostY).toBe(300);
  });

  it("sets a fraction's bar at the axis, numerator over it, denominator under it", () => {
    const b = page();
    b.formula({ t: "frac", num: "a", den: "b" }, 100, 300);
    expect(b.bars).toHaveLength(1);
    expect(b.bars[0].kind).toBe("fraction");
    expect(b.bars[0].box.y0).toBeCloseTo(300 - TEX.axis * 10, 6);
    const g = b.words.flatMap((w) => w.glyphs);
    const a = g.find((x) => x.c === "a") as Glyph;
    const d = g.find((x) => x.c === "b") as Glyph;
    expect(a.y).toBeLessThan(b.bars[0].box.y0);
    expect(d.y).toBeGreaterThan(b.bars[0].box.y0);
    expect(a.x + a.w / 2).toBeCloseTo(d.x + d.w / 2, 6);
  });

  it("marks the parts of a fraction in text style as scripts, as the reader does", () => {
    const b = page();
    b.formula({ t: "frac", num: "a", den: "b" }, 100, 300, { display: false });
    const g = b.words.flatMap((w) => w.glyphs);
    expect(g.find((x) => x.c === "a")?.style.vert).toBe("superscript");
    expect(g.find((x) => x.c === "b")?.style.vert).toBe("subscript");
  });

  it("draws a root with its sign meeting its bar, a tall fence with pieces", () => {
    const b = page();
    b.formula({ t: "root", body: "x" }, 100, 300);
    const sign = b.words.flatMap((w) => w.glyphs).find((g) => g.c === "√") as Glyph;
    expect(b.bars[0].kind).toBe("radical");
    expect(sign.x + sign.w).toBeCloseTo(b.bars[0].box.x0, 6);
    const f = page();
    f.formula(
      {
        t: "fence",
        open: "(",
        close: ")",
        body: {
          t: "grid",
          rows: [
            ["a", "b"],
            ["c", "d"],
          ],
        },
      },
      100,
      300,
    );
    const chars = f.words.flatMap((w) => w.glyphs).map((g) => g.c);
    expect(chars).toContain("⎛");
    expect(chars).toContain("⎝");
    expect(chars).toContain("⎞");
  });
});

/* ------------------------------------------------------------------ *
 * Invariants
 * ------------------------------------------------------------------ */

const run = (...words: Word[]): MathNode => ({ t: "run", words, upright: false });
const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
const regionLine = (words: Word[]): RegionLine => {
  const row = { y: words[0]?.y ?? 0, size: 10, words };
  return {
    x0: Math.min(...words.map((w) => w.x0)),
    x1: Math.max(...words.map((w) => w.x1)),
    y0: row.y - 8,
    y1: row.y + 2,
    source: row,
    row,
    words,
    pieces: [],
  };
};
const zone = (rows: MathRow[], b = box(200, 90, 400, 110)): MathZone => ({
  kind: "math",
  box: b,
  found: { value: "tokens", evidence: [] },
  rows,
  tag: 0,
});

describe("M1: math zones", () => {
  it("passes zones apart from each other, from other zones and from the flow", () => {
    const z = zone([]);
    expect(checkMathZones([z], [box(50, 200, 500, 300)], line(["text"], 72, 150))).toEqual([]);
  });

  it("finds two zones that overlap, a zone over a table, a word of the flow in a zone", () => {
    const z = zone([]);
    const z2 = zone([], box(390, 100, 450, 120));
    const out = checkMathZones([z, z2], [box(300, 105, 350, 130)], line(["in"], 250, 100));
    expect(out.map((v) => v.invariant)).toEqual(["M1", "M1", "M1"]);
  });
});

describe("M2: every glyph in one leaf", () => {
  it("passes a tree that holds each glyph once", () => {
    const ws = line([["x", I], "=", "1"]);
    expect(checkLeaves({ t: "row", items: ws.map((w) => run(w)) }, ws)).toEqual([]);
  });

  it("finds a glyph left out, a glyph taken twice and a glyph of no word", () => {
    const ws = line([["x", I], "=", "1"]);
    const other = word("y", 300);
    const tree: MathNode = { t: "row", items: [run(ws[0]), run(ws[0]), run(other)] };
    const out = checkLeaves(tree, ws);
    expect(out.map((v) => v.message)).toEqual([
      '"x" of "x" is in 2 places of the tree',
      '"=" of "=" is in no leaf of the tree',
      '"1" of "1" is in no leaf of the tree',
      '"y" of the tree is no glyph of its words',
    ]);
  });

  it("counts the glyphs of a sign", () => {
    const [s, x] = line(["√", ["x", I]]);
    const root: MathNode = { t: "root", body: run(x), index: null, sign: [s] };
    expect(checkLeaves(root, [s, x])).toEqual([]);
    expect(glyphsOf(root)).toHaveLength(2);
  });
});

describe("M3: the geometry of a tree", () => {
  it("passes a row left to right and a fraction with its numerator above", () => {
    const [a, b] = line([
      ["a", I],
      ["b", I],
    ]);
    const n = word("n", 100, { y: 95 });
    const d = word("d", 100, { y: 105 });
    const tree: MathNode = {
      t: "row",
      items: [run(a), run(b), { t: "frac", num: run(n), den: run(d), bar: true }],
    };
    expect(checkNode({ ...tree, items: [run(a), run(b)] })).toEqual([]);
    expect(checkNode({ t: "frac", num: run(n), den: run(d), bar: true })).toEqual([]);
  });

  it("allows a row's items to overlap by TeX's negative thin space, no more", () => {
    const a = word("a", 100);
    const near = word("b", a.x1 - INK_SLACK_EM * 10 + 0.01);
    const far = word("b", a.x1 - INK_SLACK_EM * 10 - 0.5);
    expect(checkNode({ t: "row", items: [run(a), run(near)] })).toEqual([]);
    expect(checkNode({ t: "row", items: [run(a), run(far)] })[0].invariant).toBe("M3");
    expect(checkNode({ t: "row", items: [run(near), run(a)] })[0].invariant).toBe("M3");
  });

  it("finds a numerator under its denominator, a subscript over its superscript", () => {
    const hi = word("p", 100, { y: 95 });
    const lo = word("q", 100, { y: 105 });
    const base = word("x", 90);
    expect(checkNode({ t: "frac", num: run(lo), den: run(hi), bar: true })[0].message).toMatch(
      /numerator over denominator/,
    );
    expect(
      checkNode({ t: "script", base: run(base), sub: run(hi), sup: run(lo) })[0].message,
    ).toMatch(/superscript over subscript/);
    expect(
      checkNode({
        t: "nary",
        op: "∑",
        lower: run(hi),
        upper: run(lo),
        body: null,
        beside: false,
        sign: [],
      })[0].message,
    ).toMatch(/upper limit over lower/);
  });

  it("finds an empty fence, a grid row of scripts and an operator with nothing", () => {
    const m = word("M", 100);
    const fence = (body: MathNode): MathNode => ({
      t: "fence",
      open: "‖",
      close: "‖",
      body,
      sign: [],
    });
    expect(checkNode(fence(run(m)))).toEqual([]);
    expect(checkNode(fence(run()))[0].message).toMatch(/fence ‖‖ with an empty body/);
    // A limit (7 pt, under SCRIPT_SIZE_SHARE of 10 pt) is no row of a grid.
    const a = word("a", 100, { y: 95 });
    const b = word("b", 100, { y: 110 });
    const lim = word("k", 100, { y: 110, size: 7 });
    expect(checkNode({ t: "grid", rows: [[run(a)], [run(b)]] })).toEqual([]);
    expect(checkNode({ t: "grid", rows: [[run(a)], [run(lim)]] })[0].message).toMatch(
      /row 1 of a grid holds no glyph of its size/,
    );
    const bare: MathNode = {
      t: "nary",
      op: "∑",
      lower: null,
      upper: null,
      body: null,
      beside: false,
      sign: [],
    };
    expect(checkNode(bare)[0].message).toMatch(/operator ∑ with no operand and no limit/);
    expect(checkNode({ ...bare, lower: run(lim) })).toEqual([]);
  });

  it("measures a node by its glyphs", () => {
    const [a, b] = line([
      ["a", I],
      ["b", I],
    ]);
    const bx = nodeBox({ t: "row", items: [run(a), run(b)] });
    expect(bx.x0).toBe(a.x0);
    expect(bx.x1).toBe(b.x1);
  });
});

describe("M4: labels", () => {
  const formula = line([["x", I], "=", "1"], 200);
  const label = word("(1)", 450);
  const row = (lbl: Word[], node: MathNode | null): MathRow => ({
    box: box(200, 90, 470, 110),
    lines: [regionLine([...formula, ...lbl])],
    node,
    parts: null,
    label: lbl.length ? { words: lbl, side: "right" } : null,
  });

  it("passes a row with its own label, out of its node", () => {
    expect(checkLabels([row([label], { t: "row", items: formula.map((w) => run(w)) })])).toEqual(
      [],
    );
  });

  it("finds a label in two rows and a label inside a node", () => {
    const out = checkLabels([row([label], null), row([label], run(label))]);
    expect(out.map((v) => v.message)).toEqual([
      'label word "(1)" in rows 0 and 1',
      'label glyph "(" in the node of row 1',
      'label glyph "1" in the node of row 1',
      'label glyph ")" in the node of row 1',
    ]);
  });
});

describe("M5: atoms", () => {
  const ws = line(["so", ["a", I], "and", ["b", I]]);
  const atom = (words: Word[], x0: number, x1: number): MathAtom => ({
    box: box(x0, 90, x1, 110),
    baseline: 100,
    node: { t: "row", items: words.map((w) => run(w)) },
    words,
    lines: [words],
    bars: [],
  });

  it("passes atoms of the line's words, apart", () => {
    expect(
      checkAtoms([atom([ws[1]], ws[1].x0, ws[1].x1), atom([ws[3]], ws[3].x0, ws[3].x1)], ws, []),
    ).toEqual([]);
  });

  it("finds a word of no line, a word in two atoms, atoms that overlap", () => {
    const stray = word("z", 400);
    const out = checkAtoms([atom([ws[1], stray], 70, 90), atom([ws[1]], 85, 95)], ws, []);
    expect(out.map((v) => v.message)).toEqual([
      '"z" of atom 0 is not of its line',
      '"a" is in two atoms',
      "atoms at 70.00 and 85.00 overlap",
    ]);
  });

  it("accepts the words of an absorbed line", () => {
    const above = word("n", ws[1].x0, { y: 92 });
    expect(checkAtoms([atom([ws[1], above], ws[1].x0, ws[1].x1)], ws, [above])).toEqual([]);
  });
});

describe("M6: the lines of a math zone", () => {
  const f = line([["x", I], "=", ["y", I], "+", "1"], 200);
  const n = line(["2"], 230, 110);
  const prose = line(["which", "holds", "for", "every", ["x", I]], 200, 120);
  const label = word("(3)", 450);

  it("passes formula lines, satellites and a label line", () => {
    const z = zone([
      {
        box: box(200, 90, 470, 125),
        lines: [regionLine([...f, label]), regionLine(n), regionLine([label])],
        node: null,
        parts: null,
        label: { words: [label], side: "right" },
      },
    ]);
    expect(checkZoneShares(z)).toEqual([]);
  });

  it("finds a line of prose in a math zone", () => {
    const z = zone([
      {
        box: box(200, 90, 470, 125),
        lines: [regionLine(prose)],
        node: null,
        parts: null,
        label: null,
      },
    ]);
    const out = checkZoneShares(z);
    expect(out).toHaveLength(1);
    expect(out[0].message).toMatch(/math share of 0\.20/);
  });
});

/* ------------------------------------------------------------------ *
 * Real lines
 * ------------------------------------------------------------------ */

describe("the classifier on real pages (fixtures/math)", () => {
  const fixtures = mathFixtures();

  it("reads every line of a listed formula as a formula line or a satellite", () => {
    const missed: string[] = [];
    let lines = 0;
    for (const fx of fixtures)
      for (const l of fx.lines) {
        const inFormula = fx.formulas.some(
          (f) =>
            l.words.length > 0 &&
            l.words.every((w) => f.words.includes(w) || /^\(.{1,8}\)$/.test(w.text)),
        );
        if (!inFormula) continue;
        lines++;
        const m = lineMath(l.words);
        if (!m.formula && !m.satellite)
          missed.push(`${fx.name} ${l.y}: ${l.words.map((w) => w.text).join(" ")}`);
      }
    expect(lines).toBe(356);
    // The second case of nasa-20240015613 p19, `0, otherwise`, is prose by its words: the zone
    // takes it by the brace whose ink holds its height (`fenceHolds`), not by its words.
    expect(missed).toEqual(["nasa-20240015613-p19 218.33: 0, otherwise"]);
  });

  it("keeps the sentences around them under MATH_LINE, but four", () => {
    // Every line with four prose words or more and no word of a listed formula: 66 lines (17 of
    // the Word pages at 0, four of the pages of inline stacks at 0.45 or less: word-eq5-tight p2
    // "In the same way 𝑎2 + 𝑏2 ≥ 2 1 and √𝑎 …" the highest; word-eq1-calibri p5 "The norm ‖𝑣‖
    // of a vector 𝑣 = (𝑣1,𝑣2) is √𝑣1 2 + 𝑣2 2 in the plane." at 0.47). Four are at MATH_LINE,
    // sentences as much formula as prose: arxiv-2611.24756 p5 "which allows, for instance, 𝜆 = 0.01
    // > 𝜆∗."; arxiv-2611.19326 p7 "mG (1) = 0 ≤ n − since n ≥ nk = and k ≥ 0; and otherwise, then
    // by", whose two ceilings stand on lines of their own (`absorb` takes their denominators by the
    // line whose bar they stand under); and arxiv-2611.21759 p8 "− log maxa,a′ Tr(Ma|0 Ma|1′) . For
    // this purpose, we first observe", 0.47 while `log` and `max` were words of prose, 0.5 since an
    // operator name is neutral (`ownClassOf`). Its line "where |ej⟩ = √1 d (∑k=0 d−1 ωjk|k⟩) …", at
    // 0.5, holds the listed `1/√d`. And nasa-20240015613 p19 "The function 𝚰(𝑝𝑖,𝑘 𝑚, 𝑝𝑗,𝑙 𝑛) is
    // represented:", at 0.5, a sentence at the left edge of its column (`sentence` of
    // `_pdf-math-zones.ts`: no formula line).
    const shares: number[] = [];
    for (const fx of fixtures)
      for (const l of fx.lines) {
        if (fx.formulas.some((f) => l.words.some((w) => f.words.includes(w)))) continue;
        const m = lineMath(l.words);
        if (m.prose >= 4) shares.push(m.share);
      }
    expect(shares).toHaveLength(66);
    expect(shares.filter((s) => s >= MATH_LINE)).toEqual([11 / 17, 0.5, 0.5, 0.5]);
    expect(Math.max(...shares.filter((s) => s < MATH_LINE))).toBeCloseTo(0.47, 2);
  });
});
