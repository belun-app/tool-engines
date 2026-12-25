/**
 * Tests of the formula parser and its writers:
 * `parseMath` (_pdf-math-parse.ts) on formulas set by `PageBuilder.formula` with TeX's metrics
 * and on the formulas of real pages (`fixtures/math`); the linear text and the OMML of
 * `_pdf-math-write.ts`, read back by `_docx-read.ts`; M7.
 */
import { describe, expect, it } from "vitest";
import { mathText } from "./_docx-read.js";
import { schemaBreaches } from "./_omml-schema.fixture.js";
import { checkLeaves, checkNode, checkWritten } from "./_pdf-invariants.js";
import { MATH_DEPTH_MAX, parseMath } from "./_pdf-math-parse.js";
import {
  OMML_NAMESPACES,
  atomRuns,
  equationOmml,
  linearText,
  mostlyProse,
  numbersApart,
  ommlBreaches,
  ommlOf,
  proseOf,
} from "./_pdf-math-write.js";
import { mathFixture, mathFixtures } from "./_pdf-math.fixture.js";
import { type MathNode, childNodes, leavesOf, nodeBox } from "./_pdf-math.js";
import { type MathSpec, page, seeded } from "./_pdf-model.fixture.js";
import type { Bar, InkBox, Word } from "./_pdf-page.js";
import { type XmlNode, parseXml } from "./_xml.js";

/** A formula set at (100, 300), 10 pt, display unless said. */
function set(spec: MathSpec, display = true): { words: Word[]; bars: Bar[] } {
  const b = page();
  b.formula(spec, 100, 300, { display });
  return { words: b.words, bars: b.bars };
}

function parse(spec: MathSpec, display = true): MathNode | null {
  const { words, bars } = set(spec, display);
  return parseMath(words, bars);
}

/** The node kinds of a tree, depth first. */
function kinds(n: MathNode): string[] {
  return [n.t, ...childNodes(n).flatMap(kinds)];
}

const bare = (s: string) => s.replace(/\s+/g, "");
const NO_INKS: ReadonlyMap<number, InkBox> = new Map();

/* ------------------------------------------------------------------ *
 * One test a kind of node
 * ------------------------------------------------------------------ */

describe("parseMath: each kind of node", () => {
  for (const display of [true, false]) {
    const style = display ? "display" : "text";

    it(`reads a run and a row (${style})`, () => {
      // Glyphs with no structure between them are one run, cut where the slant changes.
      const n = parse({ t: "row", items: ["x", { t: "up", text: "=" }, "y"] }, display);
      expect(n && linearText(n)).toBe("x = y");
      expect(n?.t === "run" && n.words.map((w) => w.text)).toEqual(["x", "=", "y"]);
      const m = parse({ t: "row", items: ["x", { t: "up", text: "sin" }, "y"] }, display);
      expect(m && kinds(m)).toEqual(["row", "run", "run", "run"]);
      expect(m?.t === "row" && m.items.map((r) => r.t === "run" && r.upright)).toEqual([
        false,
        true,
        false,
      ]);
    });

    it(`reads scripts (${style})`, () => {
      const n = parse({ t: "script", base: "x", sub: "i", sup: "2" }, display) as MathNode;
      expect(linearText(n)).toBe("x_i^2");
      expect(kinds(n)).toEqual(["script", "run", "run", "run"]);
      expect(linearText(parse({ t: "script", base: "e", sup: "x" }, display) as MathNode)).toBe(
        "e^x",
      );
    });

    it(`reads a fraction (${style})`, () => {
      const n = parse({ t: "frac", num: { t: "row", items: ["a", "+", "b"] }, den: "c" }, display);
      expect(n && linearText(n)).toBe("(a + b)/c");
      expect(n?.t).toBe("frac");
    });

    it(`reads a root with an index (${style})`, () => {
      const n = parse({ t: "root", body: "x", index: "3" }, display) as MathNode;
      expect(linearText(n)).toBe("√(3&x)");
      expect(n.t === "root" && n.sign.map((w) => w.text)).toEqual(["√"]);
    });

    it(`reads a sum with limits over and under it (${style})`, () => {
      const n = parse(
        {
          t: "nary",
          op: "∑",
          lower: { t: "row", items: ["k", { t: "up", text: "=1" }] },
          upper: "n",
          body: { t: "script", base: "a", sub: "k" },
        },
        display,
      ) as MathNode;
      expect(n.t).toBe("nary");
      expect(bare(linearText(n))).toBe("∑_(k=1)^na_k");
      expect(n.t === "nary" && n.beside).toBe(false);
    });

    it(`reads an integral with its limits beside it (${style})`, () => {
      const n = parse(
        { t: "nary", op: "∫", lower: "0", upper: "L", body: "f", beside: true },
        display,
      ) as MathNode;
      expect(linearText(n)).toBe("∫_0^L f");
      expect(n.t === "nary" && n.beside).toBe(true);
    });

    it(`reads a matrix in tall parentheses (${style})`, () => {
      const n = parse(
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
        display,
      ) as MathNode;
      expect(linearText(n)).toBe("(a, b; c, d)");
      expect(kinds(n).slice(0, 2)).toEqual(["fence", "grid"]);
    });

    it(`reads the cases of a brace (${style})`, () => {
      const n = parse(
        {
          t: "row",
          items: [
            "F",
            { t: "up", text: "=" },
            {
              t: "fence",
              open: "{",
              close: "",
              body: {
                t: "grid",
                rows: [
                  ["x", { t: "up", text: "if" }],
                  ["y", { t: "up", text: "else" }],
                ],
              },
            },
          ],
        },
        display,
      ) as MathNode;
      expect(linearText(n)).toBe("F = {x, if; y, else");
    });

    it(`reads a stack without a bar in parentheses (${style})`, () => {
      const n = parse(
        { t: "fence", open: "(", close: ")", body: { t: "grid", rows: [["n"], ["k"]] } },
        display,
      ) as MathNode;
      expect(linearText(n)).toBe("(n¦k)");
      expect(kinds(n)).toEqual(["fence", "frac", "run", "run"]);
    });

    it(`reads an accent and an overline (${style})`, () => {
      const hat = parse({ t: "accent", mark: "ˆ", base: "T" }, display) as MathNode;
      expect(hat.t === "accent" && hat.mark).toBe("̂");
      expect(linearText(hat)).toBe("T̂");
      const over = parse({ t: "accent", mark: "overline", base: "x" }, display) as MathNode;
      expect(over.t === "accent" && over.mark).toBe("̅");
      expect(linearText(over)).toBe("x̅");
    });
  }
});

/* ------------------------------------------------------------------ *
 * The design's trees
 * ------------------------------------------------------------------ */

describe("parseMath: the design's trees", () => {
  it("x_i^2", () => {
    const n = parse({ t: "script", base: "x", sub: "i", sup: "2" }) as MathNode;
    expect(n.t === "script" && [n.base, n.sub, n.sup].map((c) => c && linearText(c))).toEqual([
      "x",
      "i",
      "2",
    ]);
  });

  it("x^{y^z}", () => {
    const n = parse({ t: "script", base: "x", sup: { t: "script", base: "y", sup: "z" } });
    expect(n && linearText(n)).toBe("x^(y^z)");
    expect(n && kinds(n)).toEqual(["script", "run", "script", "run", "run"]);
  });

  it("a fraction in a fraction", () => {
    const n = parse({ t: "frac", num: { t: "frac", num: "a", den: "b" }, den: "c" }) as MathNode;
    expect(linearText(n)).toBe("(a/b)/c");
    expect(kinds(n)).toEqual(["frac", "frac", "run", "run", "run"]);
  });

  it("∫_0^L f dx with a fraction after it", () => {
    const n = parse({
      t: "row",
      items: [
        { t: "nary", op: "∫", lower: "0", upper: "L", beside: true, body: "f" },
        "dx",
        { t: "up", text: "=" },
        { t: "frac", num: "1", den: "2" },
      ],
    }) as MathNode;
    expect(linearText(n)).toBe("∫_0^L f dx = 1/2");
    // The operand runs to the relation sign.
    expect(n.t === "row" && n.items[0].t === "nary" && linearText(n.items[0])).toBe("∫_0^L f dx");
  });

  it("a root with an index", () => {
    const n = parse({ t: "root", body: { t: "row", items: ["x", "+", "1"] }, index: "n" });
    expect(n && linearText(n)).toBe("√(n&x + 1)");
  });

  it("refuses two words over each other in x", () => {
    const b = page();
    b.formula({ t: "row", items: ["a", "+", "b"] }, 100, 300);
    const w = b.words[0];
    const over: Word = {
      ...w,
      glyphs: w.glyphs.map((g) => ({ ...g, id: g.id + 1000, x: g.x + 1 })),
      x0: w.x0 + 1,
      x1: w.x1 + 1,
    };
    expect(parseMath([...b.words, over], b.bars)).toBeNull();
  });

  it("refuses a line over a line with no bar between them", () => {
    const b = page();
    b.formula("ab", 100, 300);
    b.formula("cd", 100, 288);
    expect(parseMath(b.words, b.bars)).toBeNull();
  });

  it("refuses a radical bar with no sign", () => {
    const { words, bars } = set({ t: "root", body: "x" });
    expect(
      parseMath(
        words.filter((w) => w.text !== "√"),
        bars,
      ),
    ).toBeNull();
  });

  it("reads ∼ set over = as one ≅, and . over = as one ≐", () => {
    for (const [top, sign] of [
      ["∼", "≅"],
      [".", "≐"],
    ]) {
      const b = page();
      b.formula({ t: "row", items: ["G", { t: "up", text: "=" }, "K"] }, 100, 300);
      const eq = b.words.find((w) => w.text === "=") as Word;
      // The upper sign over the `=`, its glyph as wide, 0.4 em over its baseline (`\cong` of
      // arxiv-2611.19326 p4: 4 pt at 11 pt).
      const over: Word = {
        ...eq,
        glyphs: eq.glyphs.map((g) => ({ ...g, id: g.id + 1000, c: top, y: g.y - 4 })),
        y: eq.y - 4,
        text: top,
      };
      const words = [...b.words, over];
      const n = parseMath(words, b.bars) as MathNode;
      expect(bare(linearText(n))).toBe(`G${sign}K`);
      expect(checkLeaves(n, words)).toEqual([]);
      expect(checkWritten(n)).toEqual([]);
      // Further up than COMPOSED_RISE_EM it is no part of the sign: a mark over an item without
      // limits, refused.
      const far: Word = {
        ...over,
        glyphs: over.glyphs.map((g) => ({ ...g, y: g.y - 4 })),
        y: over.y - 4,
      };
      expect(parseMath([...b.words, far], b.bars)).toBeNull();
    }
  });

  it("refuses nothing and returns null for no glyph", () => {
    expect(parseMath([], [])).toBeNull();
  });
});

describe("checkWritten: the checks of what is written", () => {
  it("keeps the breaches of a tree: a tree checked again is not written and parsed again", () => {
    const n = parse({ t: "frac", num: { t: "row", items: ["a", "+", "b"] }, den: "c" }) as MathNode;
    const first = checkWritten(n);
    expect(first).toEqual([]);
    expect(checkWritten(n)).toBe(first);
  });
});

describe("parseMath: the depth bound (MATH_DEPTH_MAX)", () => {
  /** A spec nested `n` times by `wrap`, around `x`. */
  function nested(n: number, wrap: (inner: MathSpec) => MathSpec): MathSpec {
    let spec: MathSpec = "x";
    for (let i = 0; i < n; i++) spec = wrap(spec);
    return spec;
  }

  it("refuses 5,000 nested tall parentheses without a throw: the row stays its words", () => {
    const n = 5000;
    const b = page();
    b.formula({ t: "row", items: [..."(".repeat(n), "x", ...")".repeat(n)] }, 100, 300);
    // Each pair taller than the one it holds, each taller than a line: tall delimiters.
    const glyphs = b.words.flatMap((w) => w.glyphs);
    const opens = glyphs.filter((g) => g.c === "(");
    const closes = glyphs.filter((g) => g.c === ")").reverse();
    const inks = new Map<number, InkBox>();
    for (const side of [opens, closes])
      side.forEach((g, k) => {
        const h = (1 + (n - k) * 0.01) * g.style.size;
        inks.set(g.id, { top: g.y - h, bottom: g.y + h / 2 });
      });
    expect(opens).toHaveLength(n);
    expect(() => parseMath(b.words, b.bars, inks, true)).not.toThrow();
    expect(parseMath(b.words, b.bars, inks, true)).toBeNull();
  });

  it("refuses 2,000 nested fractions and 2,000 nested exponents without a throw", () => {
    const frac = set(nested(2000, (num) => ({ t: "frac", num, den: "y" })));
    expect(() => parseMath(frac.words, frac.bars)).not.toThrow();
    expect(parseMath(frac.words, frac.bars)).toBeNull();
    const sup = set(nested(2000, (inner) => ({ t: "script", base: "x", sup: inner })));
    expect(parseMath(sup.words, sup.bars)).toBeNull();
  });

  /** A row of `n` large operators with no limits, then `x`: each operator the body of the one before. */
  const operators = (n: number): MathSpec => ({
    t: "row",
    items: [...Array.from({ length: n }, () => ({ t: "nary", op: "∑" }) as MathSpec), "x"],
  });

  it("refuses a row of 5,000 large operators without a throw", { timeout: 60_000 }, () => {
    const { words, bars } = set(operators(5000));
    let got: MathNode | null | undefined;
    expect(() => {
      got = parseMath(words, bars);
    }).not.toThrow();
    expect(got).toBeNull();
  });

  it("nests the operators of a row up to the next relation sign, the tallest tree it reads", () => {
    const three = parse({
      t: "row",
      items: ["y", "=", ...(operators(3) as { items: MathSpec[] }).items],
    });
    expect(three?.t).toBe("row");
    const items = three?.t === "row" ? three.items : [];
    expect(kinds(items[items.length - 1])).toEqual(["nary", "nary", "nary", "run"]);
    // MATH_DEPTH_MAX − 1 operators and `x`: a tree MATH_DEPTH_MAX levels tall; one more is refused.
    expect(parse(operators(MATH_DEPTH_MAX - 1))?.t).toBe("nary");
    expect(parse(operators(MATH_DEPTH_MAX))).toBeNull();
  });

  it("reads twenty nested fractions and twenty nested parentheses", () => {
    expect(parse(nested(20, (num) => ({ t: "frac", num, den: "y" })))?.t).toBe("frac");
    const fences = parse(nested(20, (body) => ({ t: "fence", open: "(", close: ")", body })));
    expect(fences && bare(linearText(fences))).toBe(`${"(".repeat(20)}x${")".repeat(20)}`);
  });
});

/* ------------------------------------------------------------------ *
 * An OpenType math font
 * ------------------------------------------------------------------ */

describe("parseMath: the script of a script in a fraction set in a line", () => {
  /**
   * `1/k²` at a script's size as Word sets it in a 10 pt line (word-eq3-cambria-2col p2): `1`
   * over a bar at 300 and `k` under it at `size`, the exponent `2` at `exp` raised 3 pt off the
   * baseline of `k`, none of them marked; `lineEm` the size of the line (0: none given).
   */
  function fraction(size: number, exp: number, lineEm: number): string | null {
    const b = page();
    const k = b.word("k", 100, 308, size);
    b.word("1", 100.5, 296, size);
    const two = b.word("2", k.x1, 305, exp);
    const bars: Bar[] = [
      { kind: "fraction", box: { x0: 99.5, x1: two.x1 + 0.5, y0: 300, y1: 300 } },
    ];
    const n = parseMath(b.words, bars, NO_INKS, false, lineEm);
    return n ? linearText(n) : null;
  }

  it("reads a 6 pt exponent of a 7 pt part in a 10 pt line as a script (SCRIPT_OF_SCRIPT_SHARE)", () => {
    expect(fraction(7, 6, 10)).toBe("1/(k^2)");
    // Without the line's size the part is at the formula's own: 6 is over 0.85 of 7.
    expect(fraction(7, 6, 0)).toBeNull();
  });

  it("keeps SCRIPT_SIZE_SHARE for a part at the line's size, and for TeX's 7 and 5 pt", () => {
    expect(fraction(10, 7, 10)).toBe("1/(k^2)");
    expect(fraction(10, 9, 10)).toBeNull();
    expect(fraction(7, 5, 10)).toBe("1/(k^2)");
    expect(fraction(7, 5, 0)).toBe("1/(k^2)");
  });
});

describe("parseMath: fractions among fractions, cases", () => {
  const empty: MathSpec = { t: "row", items: [] };

  it("keeps a fraction nested in a denominator: one line between the two bars", () => {
    // A part ends at another fraction only where two lines stand between the bars; `b` alone is
    // the nested fraction's numerator (`partUpTo`).
    const n = parse({ t: "frac", num: "a", den: { t: "frac", num: "b", den: "c" } }) as MathNode;
    expect(linearText(n)).toBe("a/(b/c)");
    expect(kinds(n)).toEqual(["frac", "run", "frac", "run", "run"]);
    const deep = parse({
      t: "frac",
      num: "1",
      den: {
        t: "row",
        items: [
          "1",
          "+",
          {
            t: "frac",
            num: "1",
            den: { t: "row", items: ["1", "+", { t: "frac", num: "1", den: "x" }] },
          },
        ],
      },
    }) as MathNode;
    expect(linearText(deep)).toBe("1/(1 + 1/(1 + 1/x))");
  });

  it("keeps the empty cell of a matrix between a pair of delimiters, merges a cut condition of cases", () => {
    const rows = [
      ["a", "b", "c"],
      ["d", empty, "f"],
    ];
    const matrix = parse({ t: "fence", open: "(", close: ")", body: { t: "grid", rows } });
    expect(matrix && linearText(matrix)).toBe("(a, b, c; d, , f)");
    // The same lines after a brace with no partner: of the two cuts inside the gap of `d f`
    // the first (the widest, both as wide) stays.
    const cases = parse({
      t: "row",
      items: [
        "F",
        { t: "up", text: "=" },
        { t: "fence", open: "{", close: "", body: { t: "grid", rows } },
      ],
    });
    expect(cases && linearText(cases)).toBe("F = {a, b c; d, f");
  });
});

describe("operator names", () => {
  /** A run of upright words set one after another at 300, 10 pt. */
  function run(texts: string[]): MathNode {
    const b = page();
    let x = 100;
    const words = texts.map((t) => {
      const w = b.word(t, x, 300);
      x = w.x1 + 2.5;
      return w;
    });
    return { t: "run", words, upright: false };
  }

  it("gives a script after a function name to the name, not to its last letter", () => {
    // word-eq1-calibri p5 (27), `log₂(𝑥𝑦) = log₂𝑥 + log₂𝑦`: the base was `g`.
    const n = parse({
      t: "row",
      items: [{ t: "script", base: { t: "up", text: "log" }, sub: "2" }, "x"],
    }) as MathNode;
    expect(bare(linearText(n))).toBe("log_2x");
    const s = n.t === "row" ? n.items[0] : n;
    expect(s.t === "script" && s.base.t === "run" && s.base.words.map((w) => w.text)).toEqual([
      "log",
    ]);
  });

  it("reads a function name as mathematics whole and writes it as a function of its operand", () => {
    // nasa-20240015613 p17 (7): `cos` read a letter at a time was `c` and a word `os`; four such
    // words made the matrix text.
    const n = run(["𝑅(𝜓)", "=", "(cos", "𝜓", "sin", "𝜓", "−sin", "𝜓", "cos", "𝜓)"]);
    expect(proseOf(n).words).toBe(0);
    expect(mostlyProse(n)).toBe(false);
    // Each name a function of the variable after it, as Word writes one; no space of its own.
    const xml = ommlOf(n).replace(/<w:rPr>.*?<\/w:rPr>/g, "");
    expect(xml.match(/<m:func>/g)).toHaveLength(4);
    expect(xml).toContain(
      '<m:func><m:fName><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t xml:space="preserve">cos</m:t></m:r></m:fName><m:e><m:r><m:t xml:space="preserve">𝜓</m:t></m:r></m:e></m:func>',
    );
    expect(xml).not.toContain("cos ");
  });

  it("takes as a function's operand the factors set next to the name, up to a sign", () => {
    // word-alarm-a's source: `sin 𝑛𝜃`, the operand `𝑛𝜃`; word-eq6-wide's: `cos(𝜔𝑡+𝜑)`, a group
    // whose signs are inside it.
    const xml = (n: MathNode) =>
      ommlOf(n)
        .replace(/<w:rPr>.*?<\/w:rPr>/g, "")
        .replace(/ xml:space="preserve"/g, "")
        .replace(/<m:rPr><m:sty m:val="p"\/><\/m:rPr>/g, "");
    const func = (name: string, e: string) =>
      `<m:func><m:fName><m:r><m:t>${name}</m:t></m:r></m:fName><m:e><m:r><m:t>${e}</m:t></m:r></m:e></m:func>`;
    expect(xml(run(["sin", "𝑛𝜃+1"]))).toBe(`${func("sin", "𝑛𝜃")}<m:r><m:t>+1</m:t></m:r>`);
    expect(xml(run(["cos(𝜔𝑡+𝜑)−1"]))).toBe(`${func("cos", "(𝜔𝑡+𝜑)")}<m:r><m:t>−1</m:t></m:r>`);
    // A group not closed in the row is no operand: the name is written as it stands.
    expect(xml(run(["sin(𝑥"]))).not.toContain("<m:func>");
  });

  it("splits a word of TeX into a function name and its operand", () => {
    // TeX's `\sin x + y`: the upright name and the italic variable one word, `sinx`; `x` in
    // the font of the variable `y`.
    const b = page();
    const w = b.word("sinx", 100, 300);
    const g = w.glyphs[0];
    const variable = { ...g.style, font: "CMMI10", italic: true };
    const glyphs = [..."sinx"].map((c, k) => ({
      ...g,
      c,
      x: g.x + k * 5,
      w: 5,
      adv: 5,
      style: c === "x" ? variable : g.style,
    }));
    const y = b.word("y", 135, 300);
    const n: MathNode = {
      t: "run",
      words: [
        { ...w, glyphs },
        b.word("+", 125, 300),
        { ...y, glyphs: [{ ...y.glyphs[0], style: variable }] },
      ],
      upright: false,
    };
    const xml = ommlOf(n)
      .replace(/<w:rPr>.*?<\/w:rPr>/g, "")
      .replace(/ xml:space="preserve"/g, "");
    expect(xml).toBe(
      '<m:func><m:fName><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>sin</m:t></m:r></m:fName><m:e><m:r><m:t>x</m:t></m:r></m:e></m:func><m:r><m:t>+y</m:t></m:r>',
    );
  });

  it("counts a name with no operand after it as a word: a unit, the row of a table", () => {
    // arxiv-2611.16444 p2, Table 1: `∼ 1900 deg² ∼ 20 deg² ∼ 10 deg²`.
    const unit = run(["∼", "1900", "deg", "∼", "20", "deg", "∼", "10", "deg"]);
    expect(proseOf(unit).words).toBe(3);
    expect(mostlyProse(unit)).toBe(true);
    // A letter, a delimiter, a sign or a number after it: an operand, the name a function's.
    expect(
      proseOf(run(["deg", "𝑓", "=", "exp(−𝑥)", "+", "exp", "−𝑦", "+", "sin", "2"])).words,
    ).toBe(0);
  });

  it("ends a function's operand at a thin space after its first part, not at less", () => {
    // TeX's `\sin x\,dx`: the differential 1/6 em after `𝑥`, in the one word `𝑥𝑑𝑥`. Less white
    // is no stop: arxiv-2611.12482 (7), `sin²θdϕ²`, has 0.3 pt (θ's italic correction, 0.03 em)
    // between `θ` and `d`.
    const xml = (gapAfterX: number) => {
      const b = page();
      const name = b.word("sin", 100, 300);
      const w = b.word("𝑥𝑑𝑥", 118, 300);
      const g = w.glyphs[0];
      let x = 118;
      const glyphs = [..."𝑥𝑑𝑥"].map((c, k) => {
        if (k === 1) x += gapAfterX;
        const out = { ...g, c, x, w: 5, adv: 5 };
        x += 5;
        return out;
      });
      const n: MathNode = {
        t: "run",
        words: [name, { ...w, glyphs, x1: x }],
        upright: false,
      };
      return ommlOf(n)
        .replace(/<w:rPr>.*?<\/w:rPr>/g, "")
        .replace(/ xml:space="preserve"/g, "")
        .replace(/<m:rPr><m:sty m:val="p"\/><\/m:rPr>/g, "");
    };
    const func = (e: string) =>
      `<m:func><m:fName><m:r><m:t>sin</m:t></m:r></m:fName><m:e><m:r><m:t>${e}</m:t></m:r></m:e></m:func>`;
    // 1.67 pt at 10 pt: a thin space.
    expect(xml(10 / 6)).toBe(`${func("𝑥")}<m:r><m:t>𝑑𝑥</m:t></m:r>`);
    expect(xml(0.3)).toBe(func("𝑥𝑑𝑥"));
  });
});

describe("parseMath: the layout of an OpenType math font", () => {
  /**
   * Cambria Math's display integral at 11 pt as Word sets it (word-eq1-calibri (16)): the sign at
   * x 265.8 with an advance of 8.9 pt, its ink −0.792 … 1.358 em over its baseline at 300, and
   * `f = 1` after it. `glyphs` adds words: [text, x, baseline, size, width].
   */
  function integral(glyphs: Array<[string, number, number, number, number]>, inked = true) {
    const b = page();
    const word = (c: string, x: number, y: number, size: number, w: number) => {
      const out = b.word(c, x, y, size);
      out.glyphs[0].w = w;
      out.glyphs[0].adv = w;
      out.x1 = x + w;
      return out;
    };
    const sign = word("∫", 265.8, 300, 11, 8.9);
    for (const [c, x, y, size, w] of [
      ...glyphs,
      ["f", 281, 300, 11, 5.5] as const,
      ["=", 289, 300, 11, 6.2] as const,
      ["1", 298, 300, 11, 5.5] as const,
    ])
      word(c, x, y, size, w);
    const inks = new Map<number, InkBox>(
      inked ? [[sign.glyphs[0].id, { top: 300 - 1.358 * 11, bottom: 300 + 0.792 * 11 }]] : [],
    );
    const n = parseMath(b.words, [], inks);
    return n ? linearText(n) : null;
  }
  // The limits beside it at script size (7.7 pt): `0` 4.07 pt (the italic correction, 0.369 em)
  // left of the end of the advance, its centre right of the sign's; `∞` after the advance.
  const lower: [string, number, number, number, number] = ["0", 270.6, 304, 7.7, 3.9];
  const upper: [string, number, number, number, number] = ["∞", 274.7, 293, 7.7, 5];

  it("reads a script cut into an operator's advance as its script", () => {
    expect(integral([lower, upper])).toBe("∫_0^∞ f = 1");
  });

  it("refuses it left of the operator's centre, at full size, or with no ink known", () => {
    expect(integral([["0", 264, 304, 7.7, 3.9], upper])).toBeNull();
    expect(integral([["0", 270.6, 304, 11, 5.5], upper])).toBeNull();
    // TeX's integral, whose ink is not read: its scripts stand after its advance.
    expect(integral([lower, upper], false)).toBeNull();
  });

  it("refuses it under an operator that has taken a limit", () => {
    // `n` centred under the sign, past its ink: a limit under it.
    expect(integral([["n", 268.3, 318, 7.7, 3.9], lower, upper])).toBeNull();
  });

  it("reads limits apart by the slant: the upper one right, the lower one left", () => {
    // Off the sign's centre (270.25) by 2.5 pt each: past TOL_X_EM (2.2 pt), within
    // LIMIT_SLANT_EM (3.3 pt) (word-eq6-wide p2, `∫_a^b`: 1.8 and 2.2 pt at 11 pt).
    const b: [string, number, number, number, number] = ["b", 270.8, 283, 7.7, 3.9];
    const a: [string, number, number, number, number] = ["a", 265.8, 316, 7.7, 3.9];
    expect(integral([b, a])).toBe("∫_a^b f = 1");
    // The other way round, each is off by 2.5 pt against its tolerance of 2.2.
    expect(
      integral([
        ["b", 265.8, 283, 7.7, 3.9],
        ["a", 270.8, 316, 7.7, 3.9],
      ]),
    ).toBeNull();
    // With no ink known, both keep tolX.
    expect(integral([b, a], false)).toBeNull();
  });

  it("reads an index of a root by its size, not a letter of full size over the sign", () => {
    const { words, bars } = set({ t: "root", body: { t: "row", items: ["x", "+", "1"] } });
    const sign = words.find((w) => w.text === "√") as Word;
    const g = sign.glyphs[0];
    const over = (size: number): Word => ({
      ...sign,
      glyphs: [{ ...g, id: g.id + 1000, c: "3", y: g.y - 6, w: 2, style: { ...g.style, size } }],
      x0: g.x,
      x1: g.x + 2,
      y: g.y - 6,
      size,
      text: "3",
    });
    const small = parseMath([...words, over(5)], bars);
    expect(small && linearText(small)).toBe("√(3&x + 1)");
    // A letter of the line over it (word-eq2-times (2.14), cases with a root in the second).
    const full = parseMath([...words, over(10)], bars);
    expect(full === null || !linearText(full).includes("&")).toBe(true);
  });

  it("refuses a whole row with a fraction bar of one part, and passes the bar over in an atom", () => {
    // A bar over `y` with nothing over it: the numerator is on a line the words do not hold.
    const { words } = set({ t: "row", items: ["x", { t: "up", text: "=" }, "y"] });
    const y = words.find((w) => w.text === "y") as Word;
    const bar: Bar = { kind: "fraction", box: { x0: y.x0, x1: y.x1, y0: y.y - 8, y1: y.y - 8 } };
    const atom = parseMath(words, [bar]);
    expect(atom && bare(linearText(atom))).toBe("x=y");
    expect(parseMath(words, [bar], NO_INKS, true)).toBeNull();
    // A fraction with both parts is read either way.
    const frac = set({
      t: "row",
      items: ["x", { t: "up", text: "=" }, { t: "frac", num: "a", den: "b" }],
    });
    const whole = parseMath(frac.words, frac.bars, NO_INKS, true);
    expect(whole && bare(linearText(whole))).toBe("x=a/b");
  });
});

/* ------------------------------------------------------------------ *
 * Properties
 * ------------------------------------------------------------------ */

const LETTERS = "abcxyzfgnk";

/** A random formula of the kinds the parser reads, `depth` levels deep at most. */
function randomSpec(rand: () => number, depth: number, inScript = false, display = true): MathSpec {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const letter = () => pick([...LETTERS]);
  const atom = (): MathSpec => (rand() < 0.2 ? pick(["1", "2", "0"]) : letter());
  if (depth === 0) return atom();
  const sub = () => randomSpec(rand, depth - 1, inScript, display);
  const kinds = inScript
    ? ["atom", "row", "script"]
    : ["atom", "row", "script", "frac", "root", "nary", "fence", "accent"];
  switch (pick(kinds)) {
    case "row": {
      const items: MathSpec[] = [sub()];
      const n = 1 + Math.floor(rand() * 2);
      for (let k = 0; k < n; k++) items.push(pick(["+", { t: "up", text: "=" }]), sub());
      return { t: "row", items };
    }
    case "script": {
      const base = atom();
      const s = () => randomSpec(rand, Math.min(1, depth - 1), true, display);
      const r = rand();
      return r < 0.4
        ? { t: "script", base, sup: s() }
        : r < 0.7
          ? { t: "script", base, sub: s() }
          : { t: "script", base, sub: s(), sup: s() };
    }
    case "frac": {
      // In text style a fraction's parts are set at script size, and the reader marks them as
      // scripts: they hold what a script holds. A fraction's parts are in text style at most,
      // so a fraction in them is one of those. (Not read: a large operator with scripts first in
      // a group of marked glyphs, as in a fraction in text style: the parse refuses it.)
      const part = () => randomSpec(rand, depth - 1, inScript || !display, false);
      return { t: "frac", num: part(), den: part() };
    }
    case "root":
      return rand() < 0.5 ? { t: "root", body: sub() } : { t: "root", body: sub(), index: "3" };
    case "nary":
      return rand() < 0.5
        ? { t: "nary", op: "∑", lower: letter(), upper: "n", body: atom() }
        : { t: "nary", op: "∫", lower: "0", upper: "1", beside: true, body: atom() };
    case "fence":
      return {
        t: "fence",
        open: "(",
        close: ")",
        body: {
          t: "grid",
          rows: [
            [atom(), atom()],
            [atom(), atom()],
          ],
        },
      };
    case "accent":
      return { t: "accent", mark: rand() < 0.5 ? "ˆ" : "overline", base: letter() };
    default:
      return atom();
  }
}

/** The linear text a spec should read as (whitespace aside). */
function specText(s: MathSpec): string {
  if (typeof s === "string") return s;
  const wrap = (x: string) => (x.length > 1 && /[\s+\-−=/_^]/.test(x) ? `(${x})` : x);
  switch (s.t) {
    case "up":
      return s.text;
    case "row":
      return s.items.map(specText).join(" ");
    case "script":
      return `${specText(s.base)}${s.sub ? `_${wrap(specText(s.sub))}` : ""}${s.sup ? `^${wrap(specText(s.sup))}` : ""}`;
    case "frac":
      return `${wrap(specText(s.num))}${s.bar === false ? "¦" : "/"}${wrap(specText(s.den))}`;
    case "root":
      return s.index ? `√(${specText(s.index)}&${specText(s.body)})` : `√(${specText(s.body)})`;
    case "nary":
      return `${s.op}${s.lower ? `_${wrap(specText(s.lower))}` : ""}${s.upper ? `^${wrap(specText(s.upper))}` : ""} ${s.body ? specText(s.body) : ""}`;
    case "fence":
      return `${s.open}${specText(s.body)}${s.close}`;
    case "grid":
      return s.rows.map((r) => r.map(specText).join(", ")).join("; ");
    case "accent":
      return `${specText(s.base)}${s.mark === "overline" ? "̅" : "̂"}`;
  }
}

/** The words at twice the scale, in a shuffled order. */
function scaledShuffled(words: Word[], bars: Bar[], rand: () => number) {
  const k = 2;
  const ws = words
    .map((w) => ({
      ...w,
      x0: k * w.x0,
      x1: k * w.x1,
      y: k * w.y,
      size: k * w.size,
      glyphs: w.glyphs.map((g) => ({
        ...g,
        x: k * g.x,
        y: k * g.y,
        w: k * g.w,
        sw: k * g.sw,
        ...(g.hostY === undefined ? {} : { hostY: k * g.hostY }),
        style: { ...g.style, size: k * g.style.size },
      })),
    }))
    .map((w) => ({ w, r: rand() }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.w);
  const bs = bars.map((b) => ({
    kind: b.kind,
    box: { x0: k * b.box.x0, x1: k * b.box.x1, y0: k * b.box.y0, y1: k * b.box.y1 },
  }));
  return { words: ws, bars: bs };
}

describe("mathText of an equation array", () => {
  it("reads the lines one after another and Word's # as a gap before the number", () => {
    const r = (t: string) => `<m:r><m:t>${t}</m:t></m:r>`;
    const xml = parseXml(
      `<m:oMath ${OMML_NAMESPACES}><m:eqArr><m:eqArrPr><m:maxDist m:val="1"/></m:eqArrPr><m:e>${r("a=b")}</m:e><m:e>${r("+c")}${r("#")}<m:d><m:dPr><m:begChr m:val="("/><m:endChr m:val=")"/></m:dPr><m:e><m:r><m:rPr><m:nor/></m:rPr><m:t>49</m:t></m:r></m:e></m:d></m:e></m:eqArr></m:oMath>`,
    ) as XmlNode;
    expect(mathText(xml)).toBe("a=b +c  (49)");
  });
});

/**
 * Whether a tree's text read back from its OMML is its linear text, spaces aside. A function
 * (`m:func`) is read back with a space after its name, so a part that holds one is wrapped in
 * parentheses the linear text does not have (`(sin 𝑥)/𝑥` for `sin𝑥/𝑥`): such parentheses aside.
 */
function sameText(back: string, linear: string): boolean {
  if (bare(back) === bare(linear)) return true;
  const strip = (s: string) => bare(s).replace(/[()]/g, "");
  return back.includes(" ") && strip(back) === strip(linear);
}

/** `mathText` of `_docx-read.ts` on the OMML of a tree. */
function readBack(n: MathNode): string {
  const xml = parseXml(`<m:oMath ${OMML_NAMESPACES}>${ommlOf(n)}</m:oMath>`) as XmlNode;
  return mathText(xml);
}

describe("parseMath: properties of random formulas", () => {
  const rand = seeded(5);
  const cases = Array.from({ length: 300 }, () => {
    const display = rand() < 0.7;
    return { spec: randomSpec(rand, 3, false, display), display };
  });

  it("returns the tree that was set, whole, with M2, M3 and M7", () => {
    const wrong: string[] = [];
    for (const { spec, display } of cases) {
      const { words, bars } = set(spec, display);
      const n = parseMath(words, bars);
      const want = bare(specText(spec));
      if (!n) {
        wrong.push(`refused: ${want}`);
        continue;
      }
      if (bare(linearText(n)) !== want) wrong.push(`${want} read ${linearText(n)}`);
      expect(checkLeaves(n, words)).toEqual([]);
      expect(checkNode(n)).toEqual([]);
      expect(checkWritten(n)).toEqual([]);
    }
    expect(wrong).toEqual([]);
  });

  it("M8: reads the same with the words shuffled and at twice the scale", () => {
    const r = seeded(11);
    for (const { spec, display } of cases) {
      const { words, bars } = set(spec, display);
      const a = parseMath(words, bars);
      const t = scaledShuffled(words, bars, r);
      const b = parseMath(t.words, t.bars);
      expect(b && linearText(b)).toBe(a && linearText(a));
    }
  });

  it("reads back from its OMML as its linear text (_docx-read.ts)", () => {
    for (const { spec, display } of cases) {
      const n = parse(spec, display) as MathNode;
      expect(bare(readBack(n))).toBe(bare(linearText(n)));
    }
  });
});

/* ------------------------------------------------------------------ *
 * OMML
 * ------------------------------------------------------------------ */

describe("OMML", () => {
  const rand = seeded(23);
  const trees = Array.from({ length: 200 }, () => parse(randomSpec(rand, 3)) as MathNode);

  it("writes every m: element's children in the schema's order, none missing", () => {
    for (const n of trees) {
      const xml = parseXml(`<m:oMath ${OMML_NAMESPACES}>${ommlOf(n)}</m:oMath>`) as XmlNode;
      expect(schemaBreaches(xml)).toEqual([]);
      expect(ommlBreaches(n)).toEqual([]);
    }
  });

  it("writes a sum as m:nary with its limits' place, and hides an absent limit", () => {
    const sum = parse({ t: "nary", op: "∑", lower: "k", upper: "n", body: "a" }) as MathNode;
    expect(ommlOf(sum)).toMatch(
      /^<m:nary><m:naryPr><m:chr m:val="∑"\/><m:limLoc m:val="undOvr"\/><\/m:naryPr><m:sub>/,
    );
    const int = parse({ t: "nary", op: "∫", lower: "0", body: "f", beside: true }) as MathNode;
    expect(ommlOf(int)).toContain('<m:limLoc m:val="subSup"/><m:supHide m:val="1"/>');
    expect(ommlOf(int)).toContain("<m:sup/>");
  });

  it("writes an operator LibreOffice does not read as m:nary as a function of its limits", () => {
    const n = parse({ t: "nary", op: "⋃", lower: "i", upper: "n", body: "A" }) as MathNode;
    const xml = ommlOf(n);
    expect(xml).toMatch(/^<m:func><m:fName><m:limUpp><m:e><m:limLow><m:e><m:r>/);
    expect(bare(readBack(n))).toBe(bare(linearText(n)));
  });

  it("writes a matrix with every row as wide as the widest and one column group", () => {
    const b = page();
    const [a, c, d] = ["a", "c", "d"].map((t, k) => b.word(t, 100 + 20 * k, 300));
    const leaf = (w: Word): MathNode => ({ t: "run", words: [w], upright: false });
    const grid: MathNode = { t: "grid", rows: [[leaf(a), leaf(c)], [leaf(d)]] };
    const xml = ommlOf(grid);
    expect(xml).toContain('<m:mcs><m:mc><m:mcPr><m:count m:val="2"/>');
    expect(xml.match(/<m:mr>/g)).toHaveLength(2);
    expect(xml.match(/<m:e>/g)).toHaveLength(4);
    // The padded cell holds the filler, which reads as nothing.
    expect(xml).toContain(String.fromCharCode(0x200b));
    expect(readBack(grid)).toBe("a, c; d, ");
    expect(linearText(grid)).toBe("a, c; d, ");
  });

  it("writes a function name upright in the math font, a word of text as normal text", () => {
    const n = parse({
      t: "row",
      items: [{ t: "up", text: "sin" }, "x", { t: "up", text: "=" }, "y", { t: "up", text: "if" }],
    }) as MathNode;
    const xml = ommlOf(n);
    expect(xml).toContain('<m:r><m:rPr><m:sty m:val="p"/></m:rPr><w:rPr>');
    expect(xml).toContain('<m:r><m:rPr><m:nor/></m:rPr><w:rPr><w:rFonts w:ascii="Cambria Math"');
    expect(xml).toContain('<m:t xml:space="preserve"> if</m:t>');
  });

  it("writes an overline as m:bar over its base and a hat as m:acc", () => {
    expect(ommlOf(parse({ t: "accent", mark: "overline", base: "x" }) as MathNode)).toMatch(
      /^<m:bar><m:barPr><m:pos m:val="top"\/><\/m:barPr><m:e>/,
    );
    expect(ommlOf(parse({ t: "accent", mark: "ˆ", base: "x" }) as MathNode)).toMatch(
      /^<m:acc><m:accPr><m:chr m:val="̂"\/><\/m:accPr><m:e>/,
    );
  });

  it("M7: fills a visible empty argument and leaves a hidden one empty", () => {
    const n = parse({ t: "nary", op: "∑", lower: "k" }) as MathNode;
    const xml = ommlOf(n);
    expect(xml).toContain('<m:supHide m:val="1"/>');
    expect(xml).toContain("<m:sup/>");
    expect(xml).toContain(
      `<m:e><m:r><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t xml:space="preserve">${String.fromCharCode(0x200b)}</m:t></m:r></m:e>`,
    );
    expect(checkWritten(n)).toEqual([]);
    expect(linearText(n)).toBe("∑_k ");
  });
});

/* ------------------------------------------------------------------ *
 * Real pages
 * ------------------------------------------------------------------ */

describe("parseMath on real pages (fixtures/math)", () => {
  const fixtures = mathFixtures();

  it("reads each listed formula as checked by hand, or refuses it", () => {
    const got: string[] = [];
    const want: string[] = [];
    for (const fx of fixtures)
      for (const f of fx.formulas) {
        const n = parseMath(f.words, fx.bars, fx.inks, f.whole);
        got.push(`${fx.name} ${f.about}: ${n ? linearText(n) : "refused"}`);
        want.push(`${fx.name} ${f.about}: ${f.linear ?? "refused"}`);
        if (n) {
          expect(checkWritten(n)).toEqual([]);
          expect(sameText(readBack(n), linearText(n))).toBe(true);
        }
      }
    expect(got).toEqual(want);
  });

  it("parses 86 of the 100 formulas and refuses the rest", () => {
    const all = fixtures.flatMap((fx) => fx.formulas);
    expect(all).toHaveLength(100);
    expect(all.filter((f) => f.linear !== null)).toHaveLength(86);
  });

  it("writes a tree that sets two numbers a word space apart as its words", () => {
    // arxiv-2611.16444 p2, Table 1: a band's name, its camera a subscript, then its depths a
    // column apart. As an equation `0.372` and `23.2` were one number, `0.37223.2`.
    const table = mathFixture("arxiv-2611.16444-p2");
    const pairs: string[] = [];
    for (const f of table.formulas) {
      const n = parseMath(f.words, table.bars, table.inks, f.whole) as MathNode;
      pairs.push(
        numbersApart(n)
          .map(([a, b]) => `${a.text} ${b.text}`)
          .join(", "),
      );
      expect(equationOmml(n)).toBeNull();
      const words = leavesOf(n)
        .flatMap((l) => l.words)
        .sort((a, b) => a.x0 - b.x0);
      const atom = {
        box: nodeBox(n),
        baseline: words[0].y,
        node: n,
        words,
        lines: [words],
        bars: [],
      };
      // Its words one after another, a space between them: no notation (`u_(CFHT/MegaCam)`).
      expect(
        atomRuns(atom)
          .map((r) => r.text)
          .join(""),
      ).toBe(words.map((w) => w.text).join(" "));
      expect(checkWritten(n)).toEqual([]);
    }
    expect(pairs[0]).toBe("0.372 23.");
    expect(pairs[1]).toBe("0.480 24.5, 24.5 26.4, 26.4 26.4, 26.4 27.2, 27.2 26.8");
    // The cells of a matrix are written apart: their numbers are no pair (`1 0 0` of an identity
    // matrix, word-eq2-times p2 (2.10)); nor is any formula of the other fixtures.
    for (const fx of fixtures)
      for (const f of fx.formulas) {
        const n = fx.name === table.name ? null : parseMath(f.words, fx.bars, fx.inks, f.whole);
        if (n) expect(numbersApart(n)).toEqual([]);
      }
  });
});
