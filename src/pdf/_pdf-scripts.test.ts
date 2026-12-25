import { describe, expect, it } from "vitest";
import type { Glyph, TextStyle } from "./_pdf-page.js";
import { classifyScripts } from "./_pdf-scripts.js";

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

/** One text operation: `text` set from `x` on baseline `y` at `size`, each glyph 0.5 em wide. */
function run(
  runIndex: number,
  text: string,
  x: number,
  y: number,
  size: number,
  rise?: number,
): Glyph[] {
  return [...text].map((c, i) => ({
    id: nextId++,
    c,
    x: x + i * 0.5 * size,
    y,
    w: 0.5 * size,
    style: { ...STYLE, size },
    mono: false,
    hidden: false,
    run: runIndex,
    adv: 0.5 * size,
    sw: 0.25 * size,
    ...(rise !== undefined ? { rise } : {}),
  }));
}

describe("classifyScripts", () => {
  it("raises a smaller run set above the text it follows", () => {
    const host = run(0, "word", 100, 200, 10);
    const mark = run(1, "12", 120, 197, 7);
    classifyScripts([...host, ...mark]);
    expect(mark.map((g) => [g.style.vert, g.hostY, g.style.size])).toEqual([
      ["superscript", 200, 10],
      ["superscript", 200, 10],
    ]);
    expect(host.every((g) => g.style.vert === "" && g.hostY === undefined)).toBe(true);
  });

  it("records the size a script was set at before it takes its host's", () => {
    // word-eq3-cambria-2col p2: the numerator `𝜋` of an inline `π²/6`, 7 pt, raised 6 pt beside
    // 10 pt text.
    const host = run(0, "to", 100, 667.42, 10);
    const mark = run(1, "𝜋", 112, 661.42, 7);
    classifyScripts([...host, ...mark]);
    expect(mark.map((g) => [g.style.vert, g.style.size, g.setSize])).toEqual([
      ["superscript", 10, 7],
    ]);
    expect(host.every((g) => g.setSize === undefined)).toBe(true);
  });

  it("takes the host beside the script, not the line of another column a point away", () => {
    // fr-2026-21024 p2: the mark sits 2.3 pt above its host and 0.8 pt below a note line.
    const host = run(0, "duty.", 100, 365, 9);
    const other = run(1, "A note line", 300, 361.9, 6);
    const mark = run(2, "5", 122.5, 362.7, 6);
    classifyScripts([...host, ...other, ...mark]);
    expect(mark[0].style.vert).toBe("superscript");
    expect(mark[0].hostY).toBe(365);
    expect(other.every((g) => g.hostY === undefined)).toBe(true);
  });

  it("takes no host by a shift in the text layer of a scan, only by a rise", () => {
    // nasa-19630009859: recognised words at sizes of their own, baselines 0.1-0.5 em apart.
    const word = run(0, "obtained", 100, 200, 10);
    const next = run(1, "at", 140, 201.5, 8);
    const risen = run(2, "2", 160, 197, 7, 3);
    classifyScripts([...word, ...next, ...risen], true);
    expect(next.every((g) => g.style.vert === "" && g.hostY === undefined)).toBe(true);
    // The rise is the producer's own word: a script there too.
    const page = run(3, "x", 150, 200, 10);
    const sup = run(4, "2", 155, 197, 7, 3);
    classifyScripts([...page, ...sup], true);
    expect(sup[0].style.vert).toBe("superscript");
    expect(sup[0].hostY).toBe(200);
    // Not a scan: the same words make a subscript.
    const again = run(5, "obtained", 100, 300, 10);
    const lower = run(6, "at", 140, 301.5, 8);
    classifyScripts([...again, ...lower]);
    expect(lower[0].style.vert).toBe("subscript");
  });

  it("makes an index set 0.10 em low or more a subscript", () => {
    // fr-2026-20435 p2: "F" at 9 pt on 679.8, its index "40%SPR" at 6 pt on 680.84 (0.116 em).
    const host = run(0, "F", 45, 679.8, 9);
    const index = run(1, "40%SPR", 50.5, 680.84, 6);
    classifyScripts([...host, ...index]);
    expect(index.map((g) => [g.style.vert, g.hostY, g.style.size])).toEqual(
      [...index].map(() => ["subscript", 679.8, 9]),
    );
  });

  it("puts a smaller run barely off the baseline on its host's line without making it a script", () => {
    // nist-fips197: a centred "•" 0.086 em below the text's baseline.
    const host = run(0, "x", 100, 200, 10);
    const dot = run(1, "•", 105, 200.86, 7);
    classifyScripts([...host, ...dot]);
    expect([dot[0].style.vert, dot[0].hostY, dot[0].style.size]).toEqual(["", 200, 7]);
  });

  it("follows a Ts rise when the risen run is smaller than its neighbour", () => {
    const host = run(0, "x", 100, 200, 10);
    const exp = run(1, "2", 105, 196, 7, 4);
    classifyScripts([...host, ...exp]);
    expect(exp[0].style.vert).toBe("superscript");
    expect(exp[0].hostY).toBe(200);
  });

  it("leaves a risen run of the same size alone: the rise only positions it", () => {
    const host = run(0, "Label", 100, 200, 10);
    const moved = run(1, "Icon", 130, 196, 10, 4);
    classifyScripts([...host, ...moved]);
    expect(moved.every((g) => g.hostY === undefined && g.style.vert === "")).toBe(true);
  });

  it("does not take a long smaller line beside a drop cap for a script", () => {
    const cap = run(0, "T", 100, 220, 24);
    const line = run(1, "he committee proposed a rule", 112, 210, 10);
    classifyScripts([...cap, ...line]);
    expect(line.every((g) => g.hostY === undefined)).toBe(true);
  });

  it("keeps a script drawn glyph by glyph together and puts a script of a script on the root line", () => {
    // K_{n_k}: "n" lowered from "K", "k" lowered from "n"; "model" drawn one glyph per run.
    const k = run(0, "K", 100, 200, 10);
    const n = run(1, "n", 105, 202, 8);
    const kk = run(2, "k", 109, 203.8, 6.5);
    const m = run(3, "m", 200, 200, 10);
    const model = [..."model"].flatMap((c, i) => run(4 + i, c, 205 + 4 * i, 201.6, 8));
    classifyScripts([...k, ...n, ...kk, ...m, ...model]);
    expect(n[0].style.vert).toBe("subscript");
    expect(kk[0].style.vert).toBe("subscript");
    expect(kk[0].hostY).toBe(200);
    expect(model.map((g) => g.hostY)).toEqual([200, 200, 200, 200, 200]);
  });

  it("does not take a label under a glyph for a script", () => {
    const icon = run(0, "W", 100, 200, 10);
    const label = run(1, "a", 101.5, 203, 6);
    classifyScripts([...icon, ...label]);
    expect(label[0].hostY).toBeUndefined();
  });

  it("puts a vowel sign drawn on a baseline of its own on the line of its letter", () => {
    // irs-arabic-f15080ar p1: the damma of "أُدخلت" 3.6 pt above its 9 pt line, drawn between
    // the runs of the letters on either side; a tanween 0.9 pt below its line at an alef's edge.
    const before = run(0, "تلخد", 100, 352.43, 9);
    const damma = run(1, "\u064F", 119, 348.81, 9).map((g) => ({ ...g, w: 0, adv: 0 }));
    const after = run(2, "أ", 120, 352.43, 9);
    const alef = run(3, "اح", 200, 138.37, 9);
    const tanween = run(4, "\u064B", 209.05, 139.31, 9).map((g) => ({ ...g, w: 0, adv: 0 }));
    const rest = run(5, "رصم", 209, 138.37, 9);
    // A mark that stands over no letter of the runs beside it has no line but its own.
    const apart = run(6, "\u064F", 300, 134, 9).map((g) => ({ ...g, w: 0, adv: 0 }));
    // A formula's tilde drawn over its symbol is no vowel sign (arxiv-2611.24756: "𝑈̃").
    const symbol = run(7, "U", 400, 500, 9);
    const tilde = run(8, "\u0303", 401, 496, 9).map((g) => ({ ...g, w: 0, adv: 0 }));
    classifyScripts([
      ...before,
      ...damma,
      ...after,
      ...alef,
      ...tanween,
      ...rest,
      ...apart,
      ...symbol,
      ...tilde,
    ]);
    expect(damma[0].hostY).toBe(352.43);
    expect(tanween[0].hostY).toBe(138.37);
    expect([damma[0].style.vert, tanween[0].style.vert]).toEqual(["", ""]);
    expect(apart[0].hostY).toBeUndefined();
    expect(tilde[0].hostY).toBeUndefined();
  });
});
