import { describe, expect, it } from "vitest";
import type { DropReason } from "./_pdf-ids.js";
import type { Glyph, Row, TextStyle, Word } from "./_pdf-page.js";
import {
  breakHeads,
  brokenWord,
  buildWords,
  hyphenLink,
  oneSpace,
  overlapsApart,
  vocabularyOf,
} from "./_pdf-words.js";

const STYLE: TextStyle = {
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

let nextId = 0;

/**
 * Glyphs of one run: each item is [text, gap before it], every glyph 5 pt wide, a space 2.5 pt
 * (the font's space).
 */
function run(runIndex: number, x: number, items: Array<[string, number]>): Glyph[] {
  const out: Glyph[] = [];
  let at = x;
  for (const [c, gap] of items) {
    at += gap;
    const w = c === " " ? 2.5 : 5;
    out.push({
      id: nextId++,
      c,
      x: at,
      y: 100,
      w,
      style: STYLE,
      mono: false,
      hidden: false,
      run: runIndex,
      adv: w,
      sw: 2.5,
    });
    at += w;
  }
  return out;
}

const letters = (s: string, gap = 0): Array<[string, number]> =>
  [...s].map((c, i) => [c, i ? gap : 0]);
const texts = (glyphs: Glyph[]) =>
  buildWords({ y: 100, size: 10, glyphs: [...glyphs].sort((a, b) => a.x - b.x) }).map(
    (w) => w.text,
  );

describe("buildWords", () => {
  it("puts an accent drawn over a letter after it, as its combining mark", () => {
    // "T" then "ˆ" over it, raised; then "x".
    const glyphs = run(0, 0, letters("Tx", 1));
    const hat = run(1, 1, [["ˆ", 0]]);
    hat[0].y = 96;
    const line = { y: 100, size: 10, glyphs: [...glyphs, ...hat].sort((a, b) => a.x - b.x) };
    const once = buildWords(line).map((w) => w.text);
    expect(once).toEqual([`T${String.fromCharCode(0x302)}x`]);
    expect(hat[0].style).toBe(glyphs[0].style);
    // Twice: the same.
    expect(buildWords(line).map((w) => w.text)).toEqual(once);
  });

  it("joins an accent to its letter after 200 glyphs without one (the flag is of the line)", () => {
    const long = run(0, 0, letters("ab".repeat(100)));
    const tail = run(1, 1005, letters("Tx", 1));
    const hat = run(2, 1006, [["ˆ", 0]]);
    hat[0].y = 96;
    const words = texts([...long, ...tail, ...hat]);
    expect(words[words.length - 1]).toBe(`T${String.fromCharCode(0x302)}x`);
  });

  it("puts the subscripts of a stack before its superscripts", () => {
    // x_{ij}^{2}: "i" at 5, "2" at 6, "j" at 8, all on the line of x.
    const x = run(0, 0, [["x", 0]]);
    const sub = run(1, 5, [["i", 0]]);
    const sup = run(2, 6, [["2", 0]]);
    const sub2 = run(3, 8, [["j", 0]]);
    const SUB = { ...STYLE, vert: "subscript" as const };
    const SUP = { ...STYLE, vert: "superscript" as const };
    for (const g of [...sub, ...sub2]) g.style = SUB;
    sup[0].style = SUP;
    const line = { y: 100, size: 10, glyphs: [...x, ...sub, ...sup, ...sub2] };
    expect(buildWords(line).flatMap((w) => w.glyphs.map((g) => g.c))).toEqual(["x", "i", "j", "2"]);
    // Scripts one after the other are no stack: x_{i} y^{2} keeps its order.
    const after = run(4, 20, [["k", 0]]);
    after[0].style = SUP;
    const line2 = { y: 100, size: 10, glyphs: [...x, ...sub, ...after] };
    expect(buildWords(line2).flatMap((w) => w.glyphs.map((g) => g.c))).toEqual(["x", "i", "k"]);
  });

  it("keeps a stack with a script of a script in its order along the line", () => {
    // ‖z‖²_{L²}: the "2" over ‖ and the L under it start together; the "2" of L² follows L,
    // on a baseline of its own.
    const bar = run(0, 0, [["‖", 0]]);
    const sup = run(1, 5, [["2", 0]]);
    const sub = run(2, 5, [["L", 0]]);
    const sup2 = run(3, 10, [["2", 0]]);
    sup[0].style = { ...STYLE, vert: "superscript" as const };
    sup[0].y = 96;
    sub[0].style = { ...STYLE, vert: "subscript" as const };
    sub[0].y = 102;
    sup2[0].style = { ...STYLE, vert: "superscript" as const };
    sup2[0].y = 99;
    const line = { y: 100, size: 10, glyphs: [...bar, ...sup, ...sub, ...sup2] };
    expect(buildWords(line).flatMap((w) => w.glyphs.map((g) => g.c))).toEqual(["‖", "2", "L", "2"]);
  });

  it("puts an accent on a dotless i as on an i", () => {
    const glyphs = run(0, 0, letters("Mart", 0));
    const i = run(1, 20, [["ı", 0]]);
    const acute = run(2, 20, [["´", 0]]);
    const rest = run(3, 25, letters("nez", 0));
    const all = [...glyphs, ...i, ...acute, ...rest];
    expect(texts(all).map((t) => t.normalize("NFC"))).toEqual(["Martínez"]);
  });

  it("leaves an accent that stands over no letter, or below one", () => {
    const glyphs = run(0, 0, [...letters("ab"), ["˜", 0], ...letters("cd")]);
    expect(texts(glyphs)).toEqual(["ab˜cd"]);
    const low = run(1, 0, letters("ab"));
    const dot = run(2, 2, [["˙", 0]]);
    dot[0].y = 102;
    expect(texts([...low, ...dot])).toEqual(["a˙b"]);
  });

  it("breaks at a gap of a space, drawn or not", () => {
    expect(texts(run(0, 0, [...letters("ab"), [" ", 0], ...letters("cd")]))).toEqual(["ab", "cd"]);
    expect(texts(run(0, 0, [...letters("ab"), ["c", 2.5], ...letters("d")]))).toEqual(["ab", "cd"]);
  });

  it("does not break at a space pulled back over the letters", () => {
    // TJ moves the pen back by the width of the space: the next letter touches the last one.
    expect(
      texts(run(0, 0, [...letters("fra"), [" ", 0], ["m", -2.5], ...letters("ework")])),
    ).toEqual(["framework"]);
  });

  it("ignores a space of another run between two letters", () => {
    const title = run(0, 0, letters("Federal"));
    const stray = run(1, 3, [[" ", 0]]);
    expect(texts([...title, ...stray])).toEqual(["Federal"]);
  });

  it("measures gaps against the run's tracking, not against leader dots beside it", () => {
    const words = run(0, 0, [...letters("Step"), [" ", 0], ["3", 0]]);
    const dots = run(1, 60, letters("..........", 2.4));
    expect(texts([...words, ...dots])).toEqual(["Step", "3", ".........."]);
  });

  it("keeps a kerned pair in its word", () => {
    expect(
      texts(
        run(0, 0, [
          ["Y", 0],
          ["o", -1],
          ["u", 0],
          ["r", 0],
        ]),
      ),
    ).toEqual(["Your"]);
  });

  it("breaks a line whose spaces are all narrow, at the valley between its gaps", () => {
    // Word gaps of 0.4 of a space, none drawn: the break lies between them and the letter gaps.
    const items: Array<[string, number]> = [];
    for (const [i, w] of ["alpha", "beta", "gamma", "delta"].entries())
      items.push(...[...w].map((c, k): [string, number] => [c, k ? 0 : i ? 1 : 0]));
    expect(texts(run(0, 0, items))).toEqual(["alpha", "beta", "gamma", "delta"]);
  });

  it("reads letter-spaced text by its own tracking", () => {
    const spaced = run(0, 0, [...letters("TITLE", 3), ["O", 6.5], ...letters("F", 3)]);
    expect(texts(spaced)).toEqual(["TITLE", "OF"]);
  });

  it("splits a run of short words whose median gap is a word space (arxiv-2611.19326 p3)", () => {
    // ",let G be a k": word spaces of about one space (2.5 pt), letters touching; no space drawn.
    const items: Array<[string, number]> = [
      ...letters(",let"),
      ["G", 2.4],
      ["b", 3.6],
      ["e", 0],
      ["a", 2.8],
      ["k", 2.7],
    ];
    expect(texts(run(0, 0, items))).toEqual([",let", "G", "be", "a", "k"]);
  });
});

describe("buildWords: Han or Kana beside Latin letters and digits", () => {
  /**
   * One run of a line at 10 pt as Word draws it, a run for each script: `gap` (pt) of white before
   * it, its glyphs `track` (pt) apart. CJK glyphs are 10 pt wide with a space of 5 pt (SimSun),
   * Latin ones 5 pt with a space of 2.5 pt; `space` draws a space glyph first.
   */
  interface Piece {
    text: string;
    gap?: number;
    track?: number;
    space?: boolean;
  }
  const isWide = (c: string) => c.charCodeAt(0) >= 0x2e80;
  function lineOf(pieces: Piece[]): Glyph[] {
    const out: Glyph[] = [];
    let at = 0;
    for (const [k, p] of pieces.entries()) {
      at += p.gap ?? 0;
      const chars = [...(p.space ? " " : ""), ...p.text];
      for (const [i, c] of chars.entries()) {
        const wide = isWide(p.text);
        const w = c === " " ? (wide ? 5 : 2.5) : wide ? 10 : 5;
        if (i > 0) at += p.track ?? 0;
        out.push({
          id: nextId++,
          c,
          x: at,
          y: 100,
          w,
          style: STYLE,
          mono: false,
          hidden: false,
          run: 100 + k,
          adv: w,
          sw: wide ? 5 : 2.5,
        });
        at += w;
      }
    }
    return out;
  }
  /** The words as the paragraph writes them: a space between two, none after `tightAfter`. */
  const written = (glyphs: Glyph[]) => {
    const words = buildWords({ y: 100, size: 10, glyphs });
    return words
      .map((w, i) => {
        const tight = i > 0 && words[i - 1].glyphs.some((g) => g.id === w.tightAfter);
        return (i === 0 || tight ? "" : " ") + w.text;
      })
      .join("");
  };

  // un-zh-4122394 p1: "关于2027年拟议方案预算第3款", Word's autospace of 1.6-2.6 pt at 10.5 pt.
  it("writes no space at the white CJK typesetting sets between Han and a digit or letter", () => {
    const line = lineOf([
      { text: "关于" },
      { text: "2027", gap: 2.5 },
      { text: "年的预算第", gap: 1.6 },
      { text: "3", gap: 2.4 },
      { text: "款用于", gap: 2 },
      { text: "ABC", gap: 7.5 },
      { text: "之", gap: 2.5 },
    ]);
    // The gap of 0.75 em before "ABC" is wider than any such white: a space.
    expect(written(line)).toBe("关于2027年的预算第3款用于 ABC之");
    // A Kangxi radical written for the character (U+2F49 for 月) is Han all the same.
    const radical = lineOf([
      { text: "令和" },
      { text: "3", gap: 2.5 },
      { text: "\u2f49", gap: 2.5 },
    ]);
    expect(written(radical)).toBe("令和3\u2f49");
    // The words stay apart: the white may still part two cells of a table.
    expect(buildWords({ y: 100, size: 10, glyphs: line }).map((w) => w.text)).toEqual([
      "关于",
      "2027",
      "年的预算第",
      "3",
      "款用于",
      "ABC",
      "之",
    ]);
  });

  // un-zh-4122394 p1: a justified line spreads Han 1.9 pt apart and the white at "第3节" to 7.3 pt.
  it("takes the tracking of the CJK run out of the white at a script boundary", () => {
    const line = lineOf([
      { text: "载于第", track: 2 },
      { text: "3", gap: 7.3 },
      { text: "节的三个", gap: 5.9, track: 2 },
    ]);
    expect(written(line)).toBe("载于第3节的三个");
  });

  it("keeps a space drawn at a script boundary, and the spaces of Hangul and of Latin prose", () => {
    // Word draws a typed space: "表 5" keeps it, "年" after "2027" has none.
    expect(
      written(
        lineOf([
          { text: "表" },
          { text: "5", gap: 0.5, space: true },
          { text: "说明", gap: 2.5 },
          { text: "2027", gap: 2.5 },
          { text: "年", gap: 2.5 },
        ]),
      ),
    ).toBe("表 5说明2027年");
    // Korean spaces its words, Hanja and all.
    expect(
      written(lineOf([{ text: "세계" }, { text: "WIPO", gap: 2.5 }, { text: "보고서", gap: 2.5 }])),
    ).toBe("세계 WIPO 보고서");
    // A Chinese name in English prose keeps the spaces around it.
    expect(
      written(
        lineOf([
          { text: "the name" },
          { text: "中国", gap: 2.5 },
          { text: "means China", gap: 2.5 },
        ]),
      ),
    ).toBe("the name 中国 means China");
  });
});

describe("buildWords: CJK characters spread over a justified line", () => {
  /**
   * Glyphs of a line at `size` pt, each item [text, gap before it (pt), run]: CJK characters one em
   * wide, Latin ones and a space half an em; the font's space is a quarter em.
   */
  function glyphsOf(items: Array<[string, number, number]>, size = 10.5): Glyph[] {
    const out: Glyph[] = [];
    let at = 72;
    for (const [c, gap, runIndex] of items) {
      at += gap;
      const w = c.charCodeAt(0) >= 0x2e80 ? size : size / 2;
      out.push({
        id: nextId++,
        c,
        x: at,
        y: 100,
        w,
        style: { ...STYLE, size },
        mono: false,
        hidden: false,
        run: runIndex,
        adv: w + gap,
        sw: size / 4,
      });
      at += w;
    }
    return out;
  }
  /** Each character of `text` after `gap` pt of white, in run `runIndex`. */
  const spaced = (text: string, gap: number, runIndex: number): Array<[string, number, number]> =>
    [...text].map((c) => [c, gap, runIndex]);
  const written = (glyphs: Glyph[]) => {
    const words = buildWords({ y: 100, size: glyphs[0].style.size, glyphs });
    return words
      .map((w, i) => {
        const tight = i > 0 && words[i - 1].glyphs.some((g) => g.id === w.tightAfter);
        return (i === 0 || tight ? "" : " ") + w.text;
      })
      .join("");
  };

  // tw-gov-175473-0 p8, one run of a line Word justified: its Latin letters 0.1 pt apart, its Han
  // 2.42 pt apart at 10.5 pt (0.23 em), a space drawn after "Manderson".
  it("writes no space between Han spread apart on a line whose Latin letters set its tracking", () => {
    const line = glyphsOf([
      ...spaced("John", 0.1, 1),
      [" ", 0.1, 1],
      ...spaced("Manderson", 0.1, 1),
      [" ", 0.1, 1],
      ["美", 0.6, 1],
      ...spaced("國海洋與大氣總署國家海洋漁業處", 2.42, 1),
      ["（", 0.1, 1],
      ...spaced("National", 0.1, 1),
      [" ", 0.1, 1],
      ...spaced("Marine", 0.1, 1),
      [" ", 0.1, 1],
      ...spaced("Fisheries", 0.1, 1),
    ]);
    expect(written(line)).toBe(
      "John Manderson 美國海洋與大氣總署國家海洋漁業處（National Marine Fisheries",
    );
  });

  // wipo-ko-40413 p55: "…条項を追加して、WIPO内部監視憲章（IOC：…", Kana and Han 0.11 em apart at
  // 9 pt, a long run and runs of a few characters, beside Latin words in runs of their own.
  it("writes no space between CJK characters of short runs spread apart, a drawn space kept", () => {
    // The line as drawn: [character, x, width, run]; MS PGothic's space is 2.75 pt, Arial's 2.5.
    const drawn: Array<[string, number, number, number]> = [
      ["従", 61.94, 9, 56],
      ["う", 71.9, 6.36, 56],
      ["手", 79.21, 9, 56],
      ["順", 89.16, 9, 56],
      ["を", 99.23, 7.7, 56],
      ["明", 107.86, 9, 56],
      ["確", 117.82, 9, 56],
      ["に", 127.77, 8.47, 56],
      ["定", 137.24, 9, 56],
      ["め", 147.19, 8.82, 56],
      ["る", 157.02, 7.77, 56],
      ["条", 165.77, 9, 56],
      ["項", 175.84, 9, 56],
      ["を", 185.79, 7.7, 56],
      ["追", 194.42, 9, 56],
      ["加", 204.38, 9, 56],
      ["し", 214.45, 6.89, 56],
      ["て", 222.24, 8.12, 56],
      ["、", 231.55, 5.98, 57],
      ["W", 238.39, 8.5, 58],
      ["I", 246.89, 2.5, 58],
      ["P", 249.07, 6.01, 58],
      ["O", 254.72, 7, 58],
      ["内", 262.63, 9, 59],
      ["部", 272.58, 9, 59],
      ["監", 282.54, 9, 59],
      ["視", 292.61, 9, 59],
      ["憲", 302.59, 9, 60],
      ["章", 312.55, 9, 60],
      ["（", 322.51, 4.5, 61],
      ["I", 328.06, 2.5, 62],
      ["O", 330.22, 7, 62],
      ["C", 336.82, 6.5, 62],
      ["：", 344.26, 4.5, 63],
      ["I", 349.78, 2.5, 64],
      ["n", 352.06, 5, 64],
      ["t", 356.74, 2.5, 64],
      ["e", 358.9, 5, 64],
      ["r", 363.69, 3, 64],
      ["n", 366.33, 5.01, 64],
      ["a", 371.01, 5.01, 64],
      ["l", 375.69, 2, 64],
      [" ", 377.5, 2.5, 65],
    ];
    const line = drawn.map(
      ([c, x, w, runIndex]): Glyph => ({
        id: nextId++,
        c,
        x,
        y: 100,
        w,
        style: { ...STYLE, size: 9 },
        mono: false,
        hidden: false,
        run: runIndex,
        adv: w,
        sw: /[A-Za-z ]/.test(c) ? 2.5 : 2.75,
      }),
    );
    expect(written(line)).toBe(
      "従う手順を明確に定める条項を追加して、WIPO内部監視憲章（IOC：Internal",
    );
    // A space drawn between CJK characters stays.
    expect(
      written(glyphsOf([...spaced("姓名", 0, 1), [" ", 0, 1], ...spaced("王小明", 0, 1)])),
    ).toBe("姓名 王小明");
    // Korean spaces its words, its Hanja too, drawn or not.
    expect(
      written(
        glyphsOf([...spaced("대한", 0, 1), ["大", 3, 2], ["韓", 0, 2], ["民", 3, 3], ["國", 0, 3]]),
      ),
    ).toBe("대한 大韓 民國");
  });
});

describe("overlapsApart", () => {
  const apart = (glyphs: Glyph[]) => {
    const drops = new Map<number, DropReason>();
    const lines = overlapsApart({ y: 100, size: 10, glyphs }, drops);
    return { lines: lines.map((l) => texts(l.glyphs)), drops: drops.size };
  };

  it("drops a copy drawn a hair to the side and makes the text bold", () => {
    const text = run(0, 0, letters("Bold"));
    const copy = run(1, 0.3, letters("Bold"));
    const { lines, drops } = apart([...text, ...copy]);
    expect(lines).toEqual([["Bold"]]);
    expect(drops).toBe(4);
    expect(text[0].style.bold).toBe(true);
  });

  it("drops a copy in another place and size, and keeps the text as it was", () => {
    const text = run(0, 0, letters("Enterprise"));
    const copy = run(1, 7, letters("Enterprise", -0.5));
    const { lines, drops } = apart([...text, ...copy]);
    expect(lines).toEqual([["Enterprise"]]);
    expect(drops).toBe(10);
    expect(text[0].style.bold).toBe(false);
  });

  it("puts different text drawn over the line on a line of its own", () => {
    const text = run(0, 0, letters("Lorem"));
    const over = run(1, 2, letters("ipsum"));
    expect(apart([...text, ...over]).lines).toEqual([["Lorem"], ["ipsum"]]);
  });

  it("keeps hats drawn first (U+02C6, a modifier letter) over their letters", () => {
    // arxiv-2611.12482 p15 "(r\u02C60, n\u02C6)": the first hat spans r and 0.
    const hat1 = run(0, 7, [["\u02C6", 0]]);
    const hat2 = run(2, 20, [["\u02C6", 0]]);
    const text = run(1, 0, letters("(r0,n)"));
    const { lines, drops } = apart([...hat1, ...hat2, ...text]);
    expect(lines).toHaveLength(1);
    expect(drops).toBe(0);
  });

  it("keeps text in its line when what it is drawn over is one or two glyphs", () => {
    const marks = run(0, 5, [
      ["*", 0],
      ["*", 5],
    ]);
    const text = run(1, 5, [
      ["b", 0],
      ["c", -1],
      ["d", 1],
    ]);
    const { lines } = apart([...marks, ...text]);
    expect(lines).toHaveLength(1);
  });

  it("keeps a kerned letter of another run in its word", () => {
    const t = run(0, 0, [["T", 0]]);
    const rest = run(1, 4, letters("able"));
    expect(apart([...t, ...rest]).lines).toEqual([["Table"]]);
  });
});

describe("hyphenLink", () => {
  const vocab = vocabularyOf([
    ["The", "moderate", "high-level", "plan", "is", "a", "high-"],
    ["level", "plan", "of", "sequence", "and", "aligned", "reads", "end"],
    ["case-insensitively", "sequence-"],
    ["aligned"],
  ]);

  it("leaves words that end in a hyphen out of the vocabulary", () => {
    expect(vocab.has("high")).toBe(false);
    expect(vocab.get("level")).toBe(1);
    expect(vocab.get("plan")).toBe(2);
    expect(vocab.has("case-insensitively")).toBe(true);
  });

  it("joins a word broken by its hyphen, and keeps a hyphen that belongs to it", () => {
    expect(hyphenLink("compen-", "sation.", vocab)).toBe("join");
    expect(hyphenLink("MOD-", "ERATE", vocab)).toBe("join");
    expect(hyphenLink("high-", "level", vocab)).toBe("keep");
    expect(hyphenLink("case-", "insensitively", vocab)).toBe("keep");
    expect(hyphenLink("sequence-", "aligned", vocab)).toBe("keep");
    expect(hyphenLink("Anglo-", "Saxon", vocab)).toBe("keep");
  });

  // A suspended hyphen at a line's end: "short-" / "and long-term", "Ein-" / "und Ausfuhr".
  it("keeps a suspended hyphen before a conjunction, a space after it", () => {
    const v = vocabularyOf([
      ["a", "short", "list", "of", "the", "short-", "and", "long-term", "plans", "Ein", "Satz"],
      ["the", "Ein-", "und", "Ausfuhr", "of", "thous-", "and", "pre-", "or", "post-war"],
      ["one", "thousand", "pre-war", "items"],
    ]);
    expect(hyphenLink("short-", "and", v)).toBe("none");
    expect(hyphenLink("Ein-", "und", v)).toBe("none");
    expect(hyphenLink("pre-", "or", v)).toBe("none");
    // Written whole elsewhere, the two are one word.
    expect(hyphenLink("thous-", "and", v)).toBe("join");
    // A tail the document does not write is a piece of a word.
    expect(hyphenLink("brig-", "and", v)).toBe("join");
    expect(brokenWord("short-", "and", v)).toBe(false);
  });

  it("keeps the hyphen of a piece of an address broken at the line's end", () => {
    // crs-r41330 p23: the second line of a govinfo address.
    expect(hyphenLink("gpo82107/pdf/GOVPUB-I29-PURL-", "gpo82107.pdf", vocab)).toBe("keep");
    expect(hyphenLink("pkg/report-", "summary.pdf", vocab)).toBe("keep");
    // A word with no slash still joins.
    expect(hyphenLink("compen-", "sation.", vocab)).toBe("join");
  });

  it("decides the hyphen of a word with one slash between words by the part after the slash", () => {
    const v = vocabularyOf([
      ["the", "employee", "and", "the", "employer", "of", "a", "server", "that", "is"],
      ["based", "on", "the", "client", "and", "the", "server", "based", "employer/em-"],
      ["ployee", "rules"],
    ]);
    expect(hyphenLink("employer/em-", "ployee", v)).toBe("join");
    expect(hyphenLink("employer/em-", "ployee", v)).toBe(hyphenLink("em-", "ployee", v));
    expect(brokenWord("employer/em-", "ployee", v)).toBe(true);
    // A compound after the slash keeps its hyphen by the ordinary rule.
    expect(hyphenLink("client/server-", "based", v)).toBe("keep");
    // An address keeps it whatever the vocabulary says: a scheme, a host, a digit, a file.
    expect(hyphenLink("https://example.org/em-", "ployee", v)).toBe("keep");
    expect(hyphenLink("www.gpo.gov/em-", "ployee", v)).toBe("keep");
    expect(hyphenLink("congress.gov/em-", "ployee", v)).toBe("keep");
    expect(hyphenLink("fy2025/em-", "ployee", v)).toBe("keep");
    // rfc9110's references: an address in angle brackets; fr-2026-20435: one with a fragment.
    expect(hyphenLink("<https://www.rfc-", "editor.org/info/rfc5234>.", v)).toBe("keep");
    expect(hyphenLink("fishing-data/recreational-fishing-data-", "glossary#pse.", v)).toBe("keep");
    // fr-2026-24218: an address over three lines, its scheme two lines up.
    const printed = "https://www.fisheries.noaa.gov/resource/document/alaska-groundfish-harvest-";
    expect(hyphenLink("document/alaska-groundfish-harvest-", "specifications", v)).toBe("join");
    expect(hyphenLink("document/alaska-groundfish-harvest-", "specifications", v, printed)).toBe(
      "keep",
    );
  });

  // bill-119s5813is: "(1) APPROPRIATE COMMITTEES OF CON-" / "GRESS.—The term", small capitals
  // whose head is run into the dash and the next word.
  it("reads a head run into a dash and the next word by the letters before the dash", () => {
    const v = vocabularyOf([
      ["the", "Congress", "and", "its", "committees", "COMMITTEES", "OF", "CON-"],
      ["GRESS.—The", "term", "COMMIT-"],
      ["TEES.—The", "term"],
    ]);
    expect(hyphenLink("CON-", "GRESS.—The", v)).toBe("join");
    expect(hyphenLink("COMMIT-", "TEES.—The", v)).toBe("join");
    expect(brokenWord("CON-", "GRESS.—The", v)).toBe(true);
    // A head that the document never writes whole after its tail stays as printed.
    expect(hyphenLink("SELF-", "HELP.—The", v)).toBe("keep");
  });

  it("keeps a compound of two words whose second half is known apart from the break", () => {
    const v = vocabularyOf([
      ["forces", "that", "were", "Iran-"],
      ["backed", "and", "the", "regime", "of", "Iran", "today", "back"],
    ]);
    expect(hyphenLink("Iran-", "backed", v)).toBe("keep");
  });

  it("joins two words whose second half the document writes only after the break", () => {
    const v = vocabularyOf([
      ["each", "part", "of", "the", "firm", "has", "part-"],
      ["ners", "and", "the", "special", "rule", "is", "special-"],
      ["ized", "and", "the", "state", "made", "state-"],
      ["ments", "that", "they", "were", "them-"],
      ["selves", "in", "them", "as", "they", "mention"],
    ]);
    expect(v.heads?.get("ners")).toBe(1);
    expect(hyphenLink("part-", "ners", v)).toBe("join");
    expect(hyphenLink("special-", "ized", v)).toBe("join");
    expect(hyphenLink("state-", "ments", v)).toBe("join");
    expect(hyphenLink("them-", "selves", v)).toBe("join");
  });

  it("keeps a long head or one after a name when the tail is a word of its own", () => {
    const v = vocabularyOf([
      ["for", "security", "the", "Gulf", "and", "the", "fail", "rate", "security-"],
      ["critical", "parts", "of", "the", "Gulf-"],
      ["wide", "plan", "and", "a", "fail-"],
      ["ure-to-pay", "rule", "on", "self-incompatible", "and", "self-"],
      ["incompatibility", "of", "self-rescue", "self-rescue"],
    ]);
    expect(hyphenLink("security-", "critical", v)).toBe("keep");
    expect(hyphenLink("Gulf-", "wide", v)).toBe("keep");
    expect(hyphenLink("fail-", "ure-to-pay", v)).toBe("join");
    // "self" is no word of its own here: the head is known by "incompatible".
    expect(hyphenLink("self-", "incompatibility", v)).toBe("keep");
  });

  // arxiv-math-2612.10479's references: "Commentarii Math-" / "ematici Helvetici", where
  // "Math." abbreviates other journals' names and the text writes "mathematical".
  it("joins a long head the document never writes apart when a solid word runs on into it", () => {
    const lines = (...more: string[]) =>
      vocabularyOf([
        ["Trans.", "Amer.", "Math.", "Soc.", "and", "Math.", "Ann.", "Commentarii", "Math-"],
        ["ematici", "Helvetici", "and", "the", "Gulf", "security", ...more],
      ]);
    expect(hyphenLink("Math-", "ematici", lines())).toBe("keep");
    expect(hyphenLink("Math-", "ematici", lines("mathematical", "surveys"))).toBe("join");
    // A solid word that runs on from the tail into other letters says nothing of this head.
    expect(hyphenLink("Gulf-", "wide", lines("gulfstream"))).toBe("keep");
    expect(hyphenLink("security-", "critical", lines("securityguard"))).toBe("keep");
    // A head written apart from the break stays a word whatever runs on from the tail.
    expect(hyphenLink("Math-", "ematici", lines("ematici", "mathematical"))).toBe("keep");
  });

  it("keeps a hyphen at parts the document writes in other compounds", () => {
    const v = vocabularyOf([
      ["three-sevenths", "in", "2000,", "four-"],
      ["sevenths", "in", "2001,", "and", "five-"],
      ["sixths", "for", "2002", "and", "rest-"],
      ["ing", "five-sevenths", "of", "four", "un-"],
      ["related", "and", "well-related", "one-sixth"],
    ]);
    expect(v.get("five-")).toBe(1);
    expect(v.get("-sevenths")).toBe(2);
    expect(hyphenLink("five-", "sixths", v)).toBe("keep");
    expect(hyphenLink("four-", "sevenths", v)).toBe("keep");
    // "un" is no word of the document: a last part alone keeps no hyphen.
    expect(hyphenLink("un-", "related", v)).toBe("join");
    expect(hyphenLink("rest-", "ing", v)).toBe("join");
  });

  it("keeps a short last part only after a tail the document writes as a first part", () => {
    const v = vocabularyOf([
      ["an", "opt-out", "of", "opt-out", "with", "the", "rule", "with-"],
      ["out", "a", "hearing", "and", "opt-"],
      ["out", "of", "four-sevenths", "with", "four-"],
      ["sevenths"],
    ]);
    // "-out" is the last part of "opt-out", but "with" is never a first part: one word.
    expect(hyphenLink("with-", "out", v)).toBe("join");
    expect(hyphenLink("opt-", "out", v)).toBe("keep");
    expect(hyphenLink("four-", "sevenths", v)).toBe("keep");
    const firsts = vocabularyOf([
      ["a", "with-profits", "fund", "with", "an", "opt-out", "with-"],
      ["out", "fees"],
    ]);
    expect(hyphenLink("with-", "out", firsts)).toBe("keep");
  });

  it("joins a first part the document writes more often as the start of solid words", () => {
    const v = vocabularyOf([
      ["pre-trained", "models", "of", "previous", "work", "pre-"],
      ["vent", "the", "present", "self-"],
      ["consistency", "and", "self-similar", "times", "for", "consistency"],
    ]);
    expect(hyphenLink("pre-", "vent", v)).toBe("join");
    expect(hyphenLink("self-", "consistency", v)).toBe("keep");
  });

  it("counts as solid starts only words of three letters more than the first part", () => {
    const lines = (...more: string[]) =>
      vocabularyOf([
        ["time-saving", "steps", "times", "timely", "times", "consuming", "time-"],
        ["consuming", "work", ...more],
      ]);
    // "times" and "timely" are "time" and an ending, not words that start with it.
    expect(hyphenLink("time-", "consuming", lines())).toBe("keep");
    expect(hyphenLink("time-", "consuming", lines("timeline", "timeline", "timeline"))).toBe(
      "join",
    );
  });

  // Each document writes the first part in compounds and never the solid word.
  const doc = (text: string) => vocabularyOf(text.split("\n").map((l) => l.trim().split(/\s+/)));

  it("joins a first part of compounds whose head the document knows only after the break", () => {
    const pairs: [string, string, string][] = [
      [
        "cross-validation cross-validation cross-entropy loss: lines cross-\ning the plane",
        "cross-",
        "ing",
      ],
      [
        "high-dimensional high-dimensional high-resolution data of high-\nway traffic",
        "high-",
        "way",
      ],
      ["low-rank low-rank low-rank matrices and low-\ner bounds", "low-", "er"],
      ["end-to-end end-to-end end-to-end training at the end-\ning", "end-", "ing"],
      ["state-of-the-art state-of-the-art models and state-\nment", "state-", "ment"],
      ["real-time real-time real-world data to real-\nize gains", "real-", "ize"],
    ];
    for (const [text, tail, head] of pairs)
      expect(`${tail}${head} ${hyphenLink(tail, head, doc(text))}`).toBe(`${tail}${head} join`);
  });

  it("keeps a first part of compounds whose head the document knows apart from the break", () => {
    // "sixths" by the form "sixth"; "hop" as the last part of "two-hop", or by "hops";
    // "describing" by "describe"; a compound head by its first part, "Bradley".
    const pairs: [string, string, string][] = [
      ["five-sevenths and the sixth part; five-\nsixths", "five-", "sixths"],
      ["multi-agent multi-agent multi-agent two-hop paths and multi-\nhop ones", "multi-", "hop"],
      ["multi-agent multi-turn: few hops in multi-\nhop ones", "multi-", "hop"],
      [
        "self-supervised self-attention: to describe a self-\ndescribing format",
        "self-",
        "describing",
      ],
      [
        "draft-ietf-oauth draft-ietf-jwt by J. Bradley in draft-\nbradley-oauth-jwt-09",
        "draft-",
        "bradley-oauth-jwt-09",
      ],
    ];
    for (const [text, tail, head] of pairs)
      expect(`${tail}${head} ${hyphenLink(tail, head, doc(text))}`).toBe(`${tail}${head} keep`);
  });

  it("counts the first word after a line that ends in a hyphen among the heads too", () => {
    const v = doc("one cross-\ning and a crossing\nthe end-\ning");
    expect(v.get("ing")).toBe(2);
    expect(v.heads?.get("ing")).toBe(2);
    expect(v.heads?.has("crossing")).toBe(false);
  });

  it("joins the lines of a word broken by a soft hyphen or written whole elsewhere", () => {
    const v = vocabularyOf([["unique", "ecosystems,", "and", "forests"]]);
    expect(brokenWord("ecosys-", "tems,", v)).toBe(true);
    expect(brokenWord("Niedo­", "zwolone", v)).toBe(true);
    expect(brokenWord("compen-", "sation", v)).toBe(false);
    expect(brokenWord("plan", "reads", v)).toBe(false);
  });

  it("takes no first half of one letter for a broken word", () => {
    const v = vocabularyOf([["the", "plan", "in", "it", "voyage"]]);
    expect(brokenWord("T-", "he", v)).toBe(false);
    expect(brokenWord("I-", "n", v)).toBe(false);
    expect(brokenWord("pl-", "an", v)).toBe(true);
    // A last half of one letter: the typesetter's break.
    expect(brokenWord("Voyag-", "e", v)).toBe(true);
  });

  it("has nothing to say without a hyphen after a letter", () => {
    expect(hyphenLink("plan", "reads", vocab)).toBe("none");
    expect(hyphenLink("10-", "12", vocab)).toBe("none");
  });
});

describe("breakHeads", () => {
  const word = (text: string, x0: number, y: number): Word => ({
    glyphs: [],
    x0,
    x1: x0 + 5 * text.length,
    y,
    size: 10,
    text,
  });
  const row = (y: number, ...words: [string, number][]): Row => ({
    y,
    size: 10,
    words: words.map(([text, x0]) => word(text, x0, y)),
  });

  it("takes the start of the next line in each column of a row", () => {
    // Columns at 50 and 300; each row holds a line of both.
    const rows = [
      row(
        100,
        ["may", 50],
        ["be", 70],
        ["author-", 85],
        ["the", 300],
        ["real", 320],
        ["seg-", 345],
      ),
      row(112, ["ized", 50], ["to", 75], ["work", 90], ["ments", 300], ["labeled", 330]),
      row(140, ["far", 50], ["below", 70]),
    ];
    const heads = breakHeads(rows);
    expect(heads).toContain("ized");
    expect(heads).toContain("ments");
    expect(heads).not.toContain("to");
    expect(heads).not.toContain("labeled");
    expect(heads).not.toContain("far");
    const v = vocabularyOf(
      rows.map((r) => r.words.map((w) => w.text)),
      heads,
    );
    expect(hyphenLink("author-", "ized", v)).toBe("join");
    expect(hyphenLink("seg-", "ments", v)).toBe("join");
  });

  it("takes a head under a hyphen whose column's line starts lower than the other's", () => {
    const rows = [
      row(100, ["the", 300], ["state-", 320]),
      row(106, ["and", 50], ["more", 70]),
      row(112, ["ments", 300], ["about", 330]),
    ];
    expect(breakHeads(rows)).toContain("ments");
  });
});

describe("oneSpace", () => {
  // Two words of a line from `run`, the glyphs monospaced (a space as wide as a letter) or not.
  const pair = (gap: number, mono: boolean) => {
    const glyphs = run(0, 0, [...letters("ab"), ["c", gap], ...letters("d")]).map((g) => ({
      ...g,
      mono,
      sw: mono ? 5 : 2.5,
    }));
    const words = buildWords({ y: 100, size: 10, glyphs });
    expect(words).toHaveLength(2);
    return oneSpace(words[0], words[1]);
  };
  it("takes the white of one monospaced space for a word space", () => {
    // 6 pt is 0.6 em at 10 pt, past COL_STRIP_EM, and one space of the font.
    expect(pair(6, true)).toBe(true);
    // Two spaces are a gutter.
    expect(pair(10, true)).toBe(false);
  });
  it("says nothing of proportional text", () => {
    expect(pair(3, false)).toBe(false);
  });
});
