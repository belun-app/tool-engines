/**
 * The ink of glyphs read from embedded font programs (_pdf-font-ink.ts), and where it is read:
 * the `FontBBox` test that decides whether a program is read, the fallback to TeX's tables, the
 * TrueType reader on fonts made here, and the two-sided test of a hanging glyph. The programs of
 * the dev corpus against TeX's tables and the outlines of other math fonts are in
 * `_pdf-font-ink.corpus.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { type InkFont, glyphInkOf, readsInk, trueTypeInk } from "./_pdf-font-ink.js";
import type { Glyph } from "./_pdf-page.js";
import { inkHangs } from "./_pdf-page.js";
import { packSfnt } from "./_sfnt.js";
import { texInk } from "./_tex-metrics.js";

const font = (over: Partial<InkFont>): InkFont => ({
  name: "F",
  subtype: "Type1",
  bbox: [0, -250, 1000, 750],
  program: { kind: "type1", data: new Uint8Array(0), length1: 0 },
  differences: null,
  baseEncoding: null,
  cidToGid: null,
  ...over,
});

const round = (ink: readonly number[] | undefined) => ink?.map((v) => Math.round(v * 1000) / 1000);

describe("readsInk", () => {
  it("reads a simple Type 1 or CFF font whose FontBBox reaches past a text font's", () => {
    // CMEX10 and STIXMathCalligraphy, by their FontBBox: one hangs, one rises.
    expect(readsInk(font({ bbox: [-24, -2960, 1454, 772] }))).toBe(true);
    expect(readsInk(font({ bbox: [-53, -455, 1965, 2157] }))).toBe(true);
    expect(
      readsInk(
        font({
          bbox: [0, -960, 944, 750],
          program: { kind: "cff", data: new Uint8Array(0), length1: 0 },
        }),
      ),
    ).toBe(true);
  });

  it("does not read a text font, a TrueType or CID font, or one without a program", () => {
    // PazoMath, the deepest math text font of the corpus that is not an extension (−0.283 em).
    expect(readsInk(font({ bbox: [-40, -283, 878, 946] }))).toBe(false);
    const deep = [-24, -2960, 1454, 772];
    expect(
      readsInk(
        font({ bbox: deep, program: { kind: "truetype", data: new Uint8Array(0), length1: 0 } }),
      ),
    ).toBe(false);
    expect(readsInk(font({ bbox: deep, subtype: "Type0" }))).toBe(false);
    expect(readsInk(font({ bbox: deep, program: null }))).toBe(false);
    expect(readsInk(font({ bbox: null }))).toBe(false);
  });

  it("leaves a font it does not read to TeX's tables", () => {
    const of = glyphInkOf(font({ name: "CMEX10", program: null }));
    expect(round(of?.(12))).toEqual(round(texInk("CMEX10")?.get(12)));
    expect(glyphInkOf(font({ name: "Times-Roman", program: null }))).toBeNull();
  });
});

/**
 * A TrueType program of `boxes` ([yMin, yMax] in font units; null for a glyph of no length), with
 * `head`, `loca`, `glyf` and, unless said, a `MATH` table. `cut` ends `glyf` inside the header of
 * the last glyph.
 */
function trueType(
  boxes: Array<[number, number] | null>,
  o: { unitsPerEm?: number; long?: boolean; math?: boolean; cut?: boolean } = {},
): Uint8Array {
  const long = o.long ?? false;
  const glyf = new Uint8Array(12 * boxes.length);
  const gv = new DataView(glyf.buffer);
  const offsets = [0];
  for (const box of boxes) {
    const at = offsets[offsets.length - 1];
    if (box) {
      gv.setInt16(at, 1); // numberOfContours
      gv.setInt16(at + 4, box[0]);
      gv.setInt16(at + 8, box[1]);
    }
    offsets.push(at + (box ? 12 : 0));
  }
  // Cut: the table ends 6 bytes into the last glyph's header.
  const end = o.cut ? offsets[offsets.length - 2] + 6 : offsets[offsets.length - 1];
  const loca = new Uint8Array(offsets.length * (long ? 4 : 2));
  const lv = new DataView(loca.buffer);
  offsets.forEach((v, i) => (long ? lv.setUint32(4 * i, v) : lv.setUint16(2 * i, v / 2)));
  const head = new Uint8Array(54);
  const hv = new DataView(head.buffer);
  hv.setUint16(18, o.unitsPerEm ?? 2048);
  hv.setInt16(50, long ? 1 : 0);
  const tables: Array<[string, Uint8Array]> = [
    ["head", head],
    ["loca", loca],
    ["glyf", glyf.slice(0, end)],
  ];
  if (o.math ?? true) tables.push(["MATH", new Uint8Array(4)]);
  return packSfnt(tables);
}

/** A composite TrueType font with an Identity encoding, as the renderer hands it over. */
const composite = (data: Uint8Array, over: Partial<InkFont> = {}): InkFont =>
  font({
    subtype: "Type0",
    bbox: [-1475, -222, 2868, 778],
    program: { kind: "truetype", data, length1: 0 },
    baseEncoding: "Identity-H",
    ...over,
  });

describe("TrueType math fonts", () => {
  // Cambria Math's largest parenthesis and its first radical variant, in units of 2048 (the
  // `glyf` headers of word-eq2-times), a glyph of no length, and a bracket of the text size.
  const boxes: Array<[number, number] | null> = [[-3855, 5025], [-569, 1972], null, [-452, 1445]];

  it("reads a composite font with an Identity encoding whose program has MATH", () => {
    const data = trueType(boxes);
    expect(readsInk(composite(data))).toBe(true);
    expect(readsInk(composite(data, { baseEncoding: "Identity-V" }))).toBe(true);
    // Its FontBBox, Word's for Cambria Math and Cambria alike, is not asked.
    expect(readsInk(composite(data, { bbox: null }))).toBe(true);
  });

  it("does not read a font without MATH, a simple font, a predefined CMap, a broken program", () => {
    expect(readsInk(composite(trueType(boxes, { math: false })))).toBe(false);
    expect(readsInk(composite(trueType(boxes), { subtype: "TrueType" }))).toBe(false);
    expect(readsInk(composite(trueType(boxes), { baseEncoding: "UniGB-UCS2-H" }))).toBe(false);
    expect(readsInk(composite(trueType(boxes), { baseEncoding: null }))).toBe(false);
    // The table directory cut short: no table is read.
    expect(readsInk(composite(trueType(boxes).slice(0, 40)))).toBe(false);
  });

  it("gives each glyph's yMin and yMax over unitsPerEm, by CID", () => {
    const of = glyphInkOf(composite(trueType(boxes)));
    expect(round(of?.(0))).toEqual([-1.882, 2.454]);
    expect(round(of?.(1))).toEqual([-0.278, 0.963]);
    expect(of?.(2)).toBeUndefined();
    expect(round(of?.(3))).toEqual([-0.221, 0.706]);
    // Past the end of `loca`.
    expect(of?.(4)).toBeUndefined();
    expect(of?.(70000)).toBeUndefined();
  });

  it("reads long loca offsets as short ones", () => {
    const short = trueTypeInk(trueType(boxes), null);
    const long = trueTypeInk(trueType(boxes, { long: true }), null);
    for (let gid = 0; gid < 5; gid++) expect(long?.(gid)).toEqual(short?.(gid));
  });

  it("reaches the glyph through a CIDToGIDMap", () => {
    // CID 0 → glyph 3, CID 1 → glyph 0; CID 2 is past the end of the map.
    const map = new Uint8Array([0, 3, 0, 0]);
    const of = trueTypeInk(trueType(boxes), map);
    expect(round(of?.(0))).toEqual([-0.221, 0.706]);
    expect(round(of?.(1))).toEqual([-1.882, 2.454]);
    expect(of?.(2)).toBeUndefined();
  });

  it("gives no ink for a header past the end of glyf, and none for a font of no unitsPerEm", () => {
    const of = trueTypeInk(trueType(boxes, { cut: true }), null);
    expect(round(of?.(1))).toEqual([-0.278, 0.963]);
    expect(of?.(3)).toBeUndefined();
    expect(trueTypeInk(trueType(boxes, { unitsPerEm: 0 }), null)).toBeNull();
    expect(trueTypeInk(new Uint8Array(0), null)).toBeNull();
    // A font the reader cannot read is left to TeX's tables, which do not know it.
    expect(glyphInkOf(composite(trueType(boxes, { unitsPerEm: 0 })))).toBeNull();
  });
});

/**
 * A Type 1 program of `glyphs` (name → charstring, not encrypted: `lenIV` −1), its private part
 * eexec-encrypted after the clear text, `length1` the clear text's length.
 */
function type1(glyphs: Record<string, number[]>, matrix = "0.001 0 0 0.001 0 0") {
  const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const clear = latin(`%!FontType1-1.0: T\n/FontMatrix [${matrix}] readonly def\neexec\n`);
  const parts: number[] = [0, 0, 0, 0];
  const add = (s: string) => parts.push(...latin(s));
  add("dup /Private 8 dict dup begin /lenIV -1 def\n2 index /CharStrings 4 dict dup begin\n");
  for (const [name, cs] of Object.entries(glyphs)) {
    add(`/${name} ${cs.length} RD `);
    parts.push(...cs);
    add(" ND\n");
  }
  add("end end\n");
  let r = 55665;
  const enc = parts.map((p) => {
    const c = p ^ (r >> 8);
    r = ((c + r) * 52845 + 22719) & 0xffff;
    return c;
  });
  const data = new Uint8Array(clear.length + enc.length);
  data.set(clear);
  data.set(enc, clear.length);
  return { kind: "type1" as const, data, length1: clear.length };
}

describe("Type 1 programs", () => {
  // Charstring numbers: v − 139 for one byte; 248 136 is 500, 254 124 is −1000.
  const hsbw = [139, 248, 136, 13]; // 0 500 hsbw
  const down = [139, 254, 124, 5]; // 0 −1000 rlineto
  const glyphs = {
    good: [...hsbw, ...down, 14],
    // 10 0 div vlineto: a division by zero, Infinity on the stack.
    divzero: [...hsbw, 149, 139, 12, 12, 7, 14],
    // A stroke, then rlineto with one operand of two: NaN in the current point, and every
    // point after it skipped (0 3000 rlineto would reach 3 em).
    short: [...hsbw, ...down, 189, 5, 139, 255, 0, 0, 11, 184, 5, 14],
  };
  const differences = new Map([
    [1, "good"],
    [2, "divzero"],
    [3, "short"],
  ]);
  const deep = [-24, -2960, 1454, 772];

  it("gives no ink for a broken charstring or a box further out than a glyph reaches", () => {
    const of = glyphInkOf(font({ bbox: deep, differences, program: type1(glyphs) }));
    expect(round(of?.(1))).toEqual([-1, 0]);
    expect(of?.(2)).toBeUndefined();
    expect(of?.(3)).toBeUndefined();
    // The same outline through a FontMatrix of 1: −1000 em.
    const huge = glyphInkOf(
      font({ bbox: deep, differences, program: type1(glyphs, "1 0 0 1 0 0") }),
    );
    expect(huge?.(1)).toBeUndefined();
  });
});

/**
 * A bare CFF program of `glyphs` (standard glyph names A to Z → Type 2 charstrings), after
 * `.notdef`: a charset of format 0 by the names' standard strings, the global subroutines
 * `gsubrs`, no Private DICT, the FontMatrix 1/1000.
 */
function cff(
  glyphs: Record<string, number[]>,
  gsubrList: number[][] = [],
): { kind: "cff"; data: Uint8Array; length1: number } {
  // The standard strings of A to Z are 34 to 59.
  const sid = (name: string) => 34 + name.charCodeAt(0) - 65;
  // An INDEX of no object is its count alone.
  const index = (objects: number[][]) => {
    if (objects.length === 0) return [0, 0];
    const out = [objects.length >> 8, objects.length & 0xff, 4];
    let at = 1;
    const offset = (v: number) => out.push(v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
    offset(at);
    for (const o of objects) {
      at += o.length;
      offset(at);
    }
    for (const o of objects) out.push(...o);
    return out;
  };
  const int = (v: number) => [29, v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  const names = Object.keys(glyphs);
  const header = [1, 0, 4, 4];
  const nameIndex = index([[0x46]]);
  // Top DICT: charset (15) and CharStrings (17), offsets written in five bytes each.
  const topSize = index([new Array(12).fill(0)]).length;
  const strings = index([]);
  const gsubrs = index(gsubrList);
  const charsetAt = header.length + nameIndex.length + topSize + strings.length + gsubrs.length;
  const charset = [0, ...names.flatMap((n) => [0, sid(n)])];
  const charStringsAt = charsetAt + charset.length;
  const top = index([[...int(charsetAt), 15, ...int(charStringsAt), 17]]);
  const charStrings = index([[14], ...names.map((n) => glyphs[n])]);
  const data = Uint8Array.from([
    ...header,
    ...nameIndex,
    ...top,
    ...strings,
    ...gsubrs,
    ...charset,
    ...charStrings,
  ]);
  return { kind: "cff", data, length1: 0 };
}

describe("CFF programs", () => {
  // Type 2 numbers: v − 139 for one byte; 28 hi lo for 16 bits.
  const num = (v: number) => [28, (v >> 8) & 0xff, v & 0xff];
  const down = (v: number) => [...num(0), ...num(-v), 5]; // 0 −v rlineto
  const moveTo = [...num(0), ...num(0), 21]; // 0 0 rmoveto
  /** `n` numbers on the stack and dropped by a hint (an even count: no width). */
  const busy = (n: number) => [...new Array(n).fill(139), 1];
  /** `endchar` with the operands of `seac`: the base and the accent by standard code. */
  const seac = (base: string, accent: string) => [
    ...num(0),
    ...num(0),
    ...num(base.charCodeAt(0)),
    ...num(accent.charCodeAt(0)),
    14,
  ];
  const deep = [-24, -2960, 1454, 772];
  /** Codes 1 to 26 are the glyphs A to Z. */
  const letters = new Map(
    Array.from({ length: 26 }, (_, k) => [k + 1, String.fromCharCode(65 + k)]),
  );
  const inkOf = (glyphs: Record<string, number[]>, gsubrs: number[][] = []) =>
    glyphInkOf(font({ bbox: deep, program: cff(glyphs, gsubrs), differences: letters }));

  it("draws the base and the accent of seac, the accent moved", () => {
    const of = inkOf({
      A: [...num(0), ...num(300), ...num(66), ...num(67), 14],
      // The base ends where it starts: the accent's moves are from that point.
      B: [...moveTo, ...down(200), ...down(-200), 14],
      C: [...moveTo, ...down(100), 14],
    });
    expect(round(of?.(2))).toEqual([-0.2, 0]);
    expect(round(of?.(3))).toEqual([-0.1, 0]);
    // The base from 0 to −0.2 em, the accent 0.3 em up: 0.2 to 0.3.
    expect(round(of?.(1))).toEqual([-0.2, 0.3]);
  });

  it("gives no ink for a glyph whose move is short of an operand", () => {
    // rmoveto with one operand of two after the width is read: NaN in the current point, and
    // every point after it would be skipped (0 −3000 rlineto reaches 3 em under the origin).
    const of = inkOf({ A: [...moveTo, ...down(200), ...num(50), 21, ...down(3000), 14] });
    expect(of?.(1)).toBeUndefined();
    expect(round(inkOf({ A: [...moveTo, ...down(200), 14] })?.(1))).toEqual([-0.2, 0]);
  });

  it("ends a glyph that names itself as its base and its accent with no ink", () => {
    const of = inkOf({ A: [...moveTo, ...down(200), ...seac("A", "A")] });
    expect(of?.(1)).toBeUndefined();
  });

  it("ends a chain of twelve accented glyphs, each the base of the one before (MAX_DEPTH)", () => {
    // A is built on B, B on C, … K on L, each with the accent M: L is the eleventh part down.
    // L and M end where they start: the next part's moves are from that point.
    const glyphs: Record<string, number[]> = {
      L: [...moveTo, ...down(200), ...down(-200), 14],
      M: [...moveTo, ...down(100), ...down(-100), 14],
    };
    for (let k = 0; k < 11; k++)
      glyphs[String.fromCharCode(65 + k)] = seac(String.fromCharCode(66 + k), "M");
    const of = inkOf(glyphs);
    expect(round(of?.(11))).toEqual([-0.2, 0]);
    // B: ten parts down to L, read; A: eleven, refused.
    expect(round(of?.(2))).toEqual([-0.2, 0]);
    expect(of?.(1)).toBeUndefined();
  });

  it("reads a part of seac whose subroutines nest ten deep, as the glyph alone is read", () => {
    // Global subroutines 0 to 9, each calling the next (operand k + 1 − 107, the bias of a
    // small INDEX); the last draws. B calls the first: its tenth subroutine is ten deep.
    const gsubrs = Array.from({ length: 10 }, (_, k) =>
      k < 9 ? [...num(k + 1 - 107), 29, 11] : [...moveTo, ...down(200), ...down(-200), 11],
    );
    const of = inkOf(
      { A: seac("B", "C"), B: [...num(-107), 29, 14], C: [...moveTo, ...down(100), 14] },
      gsubrs,
    );
    expect(round(of?.(2))).toEqual([-0.2, 0]);
    expect(round(of?.(1))).toEqual([-0.2, 0]);
  });

  it("counts the operators of the base and the accent of seac with the glyph's (MAX_OPS)", () => {
    // Each part runs 12,000 operators, under MAX_OPS alone and over it together.
    const glyphs = {
      A: seac("B", "C"),
      B: [...busy(12000), ...moveTo, ...down(200), 14],
      C: [...busy(12000), ...moveTo, ...down(100), 14],
    };
    const of = inkOf(glyphs);
    expect(round(of?.(2))).toEqual([-0.2, 0]);
    expect(round(of?.(3))).toEqual([-0.1, 0]);
    expect(of?.(1)).toBeUndefined();
  });
});

describe("inkHangs", () => {
  const glyph = (y: number, size: number) => ({ y, style: { size } }) as unknown as Glyph;

  it("hangs a glyph whose ink is deep under its origin and starts at it", () => {
    // CMEX10's `parenleftbig` at 10 pt: −1.159 … 0.040 em.
    expect(inkHangs(glyph(100, 10), { top: 99.6, bottom: 111.59 })).toBe(true);
  });

  it("does not hang a glyph that also stands over its origin", () => {
    // PazoMath's `g` descends 0.283 em, deeper than HANG_DEPTH_EM, and rises 0.469 em; STIX's
    // text integral −0.320 … 0.824.
    expect(inkHangs(glyph(100, 10), { top: 95.31, bottom: 102.83 })).toBe(false);
    expect(inkHangs(glyph(100, 10), { top: 91.76, bottom: 103.2 })).toBe(false);
  });
});
