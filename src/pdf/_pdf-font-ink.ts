/**
 * The ink of glyphs read from the font program a PDF embeds: for each code
 * of a simple Type 1 (`FontFile`) or bare CFF (`FontFile3` /Type1C) font, and of a composite
 * TrueType math font, the bottom and the top of its outline over its origin, in em.
 * TeX's extension fonts draw their big delimiters, radicals and operators from an origin at their
 * top, the ink hanging under it; some draw them from a baseline and rise (STIX's display
 * integral); an OpenType math font (Word's Cambria Math) centres its size variants on the axis
 * and builds a taller sign of pieces that stand on their origin and reach up; the text of the
 * page says none of this. The tables of `_tex-metrics.ts` know CMEX and the radical of CMSY only;
 * the program knows every font that embeds one (STIX, Fourier, Latin Modern, txfonts, Cambria
 * Math, …).
 *
 * Nothing is drawn. Type 1 and CFF: the charstrings are run for their points only. Type 1: the
 * eexec and charstring encryption, `hsbw`/`sbw`, the moves, lines and curves, `callsubr`, flex and
 * hint replacement through `callothersubr` 0–3, `seac`. CFF: Type 2 charstrings with their local
 * and global subroutines, the hints skipped, the four flex operators. A curve counts by its
 * extrema, not its control points. TrueType: the box in the header of the glyph's `glyf` entry,
 * which the format makes the bounds of its outline (of the composed outline, for a composite
 * glyph); no outline is run and no component followed. Not read: simple TrueType fonts (their
 * glyph is reached through the encoding and a `cmap` subtable, and a size variant, having no
 * Unicode value, cannot be reached so: Word draws every variant and piece through a composite
 * font), CID-keyed CFF and Type 3 fonts (no math font of the corpus is one).
 *
 * Read lazily and only where it can matter, for speed: a Type 1 or CFF font
 * whose `FontBBox` reaches no deeper than INK_FONT_DEPTH under its baseline and no higher than
 * INK_FONT_RISE over it is not read at all (no text font does), nor a TrueType font that is no
 * math font (`readsTrueTypeInk`); for one that is read, the program is parsed when a glyph of the
 * font is first drawn, and a charstring is run the first time its code is asked for, each answer
 * kept with the font (`glyphInkOf`'s closure, held by the renderer's font cache). A TrueType
 * glyph's box is two reads of `loca` and two of `glyf`, and is not kept.
 *
 * Written from the specifications: Adobe Type 1 Font Format (1990), The Compact Font Format
 * Specification (Technical Note #5176), The Type 2 Charstring Format (Technical Note #5177), the
 * OpenType specification (the table directory, `head`, `loca`, `glyf`, `MATH`) and ISO 32000-1
 * (9.6.6.4, 9.7.4.2 `CIDToGIDMap`, 9.7.5 the Identity CMaps).
 */

import { CFF_STANDARD_ENCODING } from "./_pdf-font-names.js";
import {
  type ProgramKind,
  cffData,
  cffDict,
  cffIndex,
  readCff,
  readSfnt,
  type1Encoding,
} from "./_pdf-font-program.js";
import { type GlyphInk, texInk } from "./_tex-metrics.js";

/**
 * A font whose `FontBBox` reaches more than this, em, under its baseline may hold a glyph that
 * hangs from its origin, and its program is read. Measured on the 769 fonts with a descriptor of
 * the 61 dev PDFs: no text font reaches deeper than 0.524 em (STIXGeneral,
 * whose `FontBBox` passes by its height), every extension font 1.81 em or more (CMEX10 −2.96,
 * STIXMathExtensions −3.009, Fourier-Math-Extension −2.959, LMMathExtension10 −2.96, txex −2.96),
 * every symbol font with a radical 0.94 em or more (CMSY5 −0.944 … CMSY10 −0.96, txsy −0.944).
 */
const INK_FONT_DEPTH = 0.6;

/**
 * A font whose `FontBBox` reaches more than this, em, over its baseline may hold a glyph that
 * rises out of its line (STIXMathCalligraphy, 2.157: its display integral `uni222B.dsp` stands
 * on its origin and reaches 2.000 em, arxiv-2611.24756). Text fonts reach 1.2 em at most with
 * their accented capitals (HelveticaWorld 1.187, TrueType and not read); STIXGeneral, 1.45.
 */
const INK_FONT_RISE = 1.4;

/** What the renderer knows of a font, for its ink: its dictionary, descriptor and program. */
export interface InkFont {
  /** `/BaseFont` without its subset prefix. */
  name: string;
  /** `/Subtype` of the font dictionary. */
  subtype: string | null;
  /** The descriptor's `FontBBox`, in glyph space (1/1000 em), or null. */
  bbox: readonly number[] | null;
  /** The embedded font program, or null. `length1` is the clear text of a Type 1 program. */
  program: { kind: ProgramKind; data: Uint8Array; length1: number } | null;
  /** The PDF's `/Differences`: code → glyph name. */
  differences: ReadonlyMap<number, string> | null;
  /** The base encoding the PDF names (`/Encoding` or its `/BaseEncoding`), or null. */
  baseEncoding: string | null;
  /**
   * A composite font's `CIDToGIDMap` stream, decoded (two bytes a CID, big-endian); null for
   * `/Identity`, for no entry (whose default is Identity) and for a simple font.
   */
  cidToGid: Uint8Array | null;
}

/** The ink of a glyph by its code: bottom and top, em, y up from its origin; undefined if unknown. */
export type InkOf = (code: number) => GlyphInk | undefined;

/**
 * Whether a font's program is read for the ink of its glyphs: a Type 1 or CFF one by its
 * `FontBBox` (INK_FONT_DEPTH, INK_FONT_RISE), a TrueType one when it is a math font
 * (`readsTrueTypeInk`).
 */
export function readsInk(font: InkFont): boolean {
  const { bbox, program } = font;
  if (!program) return false;
  if (program.kind === "truetype") return readsTrueTypeInk(font, program.data);
  if (font.subtype !== "Type1" && font.subtype !== "MMType1") return false;
  if (!bbox || bbox.length !== 4) return false;
  const low = Math.min(bbox[1], bbox[3]) / 1000;
  const high = Math.max(bbox[1], bbox[3]) / 1000;
  return low < -INK_FONT_DEPTH || high > INK_FONT_RISE;
}

/**
 * The ink of a font's glyphs by code (`RenderOptions.glyphInk`): from its program where
 * `readsInk` lets it be read, else from TeX's tables (`texInk`, a CMEX or CMSY that embeds no
 * program); null when neither knows the font.
 */
export function glyphInkOf(font: InkFont): InkOf | null {
  const table = texInk(font.name);
  const tableOf: InkOf | null = table ? (code) => table.get(code) : null;
  if (!readsInk(font)) return tableOf;
  const program = font.program as NonNullable<InkFont["program"]>;
  if (program.kind === "truetype") return trueTypeInk(program.data, font.cidToGid) ?? tableOf;
  let reader: GlyphReader | null | undefined;
  const known = new Map<number, GlyphInk | undefined>();
  return (code) => {
    if (known.has(code)) return known.get(code);
    // Parsed on the first glyph drawn; a program that cannot be read leaves the table.
    if (reader === undefined) reader = programReader(program, font);
    const ink = reader ? fontInk(reader, code) : tableOf?.(code);
    known.set(code, ink);
    return ink;
  };
}

/* ------------------------------------------------------------------ *
 * TrueType
 * ------------------------------------------------------------------ */

/** The CMaps under which a composite font's code is its CID (ISO 32000-1, 9.7.5.2). */
const IDENTITY_CMAPS: ReadonlySet<string> = new Set(["Identity-H", "Identity-V"]);

/**
 * Whether a TrueType program is read: its font is composite, its code is its
 * CID (`Identity-H` or `Identity-V`), and its program has `head`, `loca`, `glyf` and a `MATH`
 * table. `MATH` is the font's own declaration that it sets mathematics: OpenType has no size
 * variant and no assembly outside it, and those are the glyphs read for. No box tells such a font
 * from its text font: Word writes the `FontBBox` `[-1475 -222 2868 778]` for Cambria Math and for
 * Cambria alike, and the `head` box of both is −2.464 … 3.117 em (the six word-eq documents,
 * nist-tn2342, nist-tn2383, nasa-20240015613). Of the 159 composite TrueType fonts of the dev
 * PDFs, 17 have `MATH`: Cambria Math (Word) and matplotlib's DejaVu Sans and Serif, whose labels
 * draw no glyph that leaves a line. Read on all 159, the same nine documents change and no other,
 * and letters get an ink box: `y j` of EU Albertina Bold Italic (−0.274, −0.275 em) and `y p g`
 * of Palatino Linotype (−0.270 … −0.281), deeper than HANG_DEPTH_EM (_pdf-geom.ts).
 */
function readsTrueTypeInk(font: InkFont, data: Uint8Array): boolean {
  if (font.subtype !== "Type0" || !IDENTITY_CMAPS.has(font.baseEncoding ?? "")) return false;
  const tables = readSfnt(data)?.tables;
  if (!tables) return false;
  return tables.has("head") && tables.has("loca") && tables.has("glyf") && tables.has("MATH");
}

/**
 * The ink of a composite TrueType font's glyphs by CID: the glyph id through `cidToGid` (the CID
 * itself when it is null), its two `loca` entries, and `yMin` and `yMax` of its `glyf` header over
 * `head.unitsPerEm`. A glyph of no length (a space, or one the subset dropped), one past the end
 * of `loca` or of the map, or one whose header does not fit its table has no ink. Null when the
 * program has no `head` (or one shorter than its 54 bytes), `loca` or `glyf`, or a `unitsPerEm`
 * of 0: the font then has TeX's table or nothing.
 */
export function trueTypeInk(data: Uint8Array, cidToGid: Uint8Array | null): InkOf | null {
  const font = readSfnt(data);
  const head = font?.tables.get("head");
  const loca = font?.tables.get("loca");
  const glyf = font?.tables.get("glyf");
  if (!font || !head || !loca || !glyf || head.length < 54) return null;
  const { v } = font;
  const unitsPerEm = v.getUint16(head.offset + 18);
  if (unitsPerEm === 0) return null;
  // `indexToLocFormat`: 0, offsets in 16 bits counted in pairs of bytes; 1, in 32 bits.
  const long = v.getInt16(head.offset + 50) !== 0;
  const glyphs = Math.floor(loca.length / (long ? 4 : 2)) - 1;
  const offsetOf = (gid: number) =>
    long ? v.getUint32(loca.offset + 4 * gid) : 2 * v.getUint16(loca.offset + 2 * gid);
  return (code) => {
    let gid = code;
    if (cidToGid) {
      if (2 * code + 1 >= cidToGid.length) return undefined;
      gid = (cidToGid[2 * code] << 8) | cidToGid[2 * code + 1];
    }
    if (gid < 0 || gid >= glyphs) return undefined;
    const from = offsetOf(gid);
    // The header: numberOfContours, xMin, yMin, xMax, yMax (16 bits each).
    if (offsetOf(gid + 1) - from < 10 || from + 10 > glyf.length) return undefined;
    const yMin = v.getInt16(glyf.offset + from + 4);
    const yMax = v.getInt16(glyf.offset + from + 8);
    return yMin <= yMax ? [yMin / unitsPerEm, yMax / unitsPerEm] : undefined;
  };
}

/* ------------------------------------------------------------------ *
 * Programs
 * ------------------------------------------------------------------ */

/** A parsed program: the charstring of a code, and how to run it. */
interface GlyphReader {
  /** The glyph's charstring, decrypted, by its name or for a code; null when there is none. */
  byName: (name: string) => Uint8Array | null;
  /** The glyph name a code draws. */
  nameOf: (code: number) => string | null;
  /** Runs a charstring into `box`. */
  run: (cs: Uint8Array, box: Outline) => void;
  /** Glyph space → em (the FontMatrix). */
  matrix: readonly number[];
}

let standardNames: string[] | null = null;
const standard = () => {
  standardNames ??= CFF_STANDARD_ENCODING.trim().split(/\s+/);
  return standardNames;
};

/** Code → glyph name: the PDF's differences, then the encoding it names or the program's own. */
function namesOf(
  font: InkFont,
  own: (code: number) => string | null,
): (code: number) => string | null {
  // Only StandardEncoding has glyph names here; a code under another named base encoding with no
  // difference of its own is not read (the encodings of TeX's fonts name none).
  const base =
    font.baseEncoding === null
      ? own
      : font.baseEncoding === "StandardEncoding"
        ? (code: number) => standard()[code] ?? null
        : () => null;
  return (code) => {
    const name = font.differences?.get(code) ?? base(code);
    return name && name !== ".notdef" ? name : null;
  };
}

function programReader(
  program: NonNullable<InkFont["program"]>,
  font: InkFont,
): GlyphReader | null {
  try {
    return program.kind === "type1"
      ? readType1(program.data, program.length1, font)
      : readCffInk(program.data, font);
  } catch {
    return null;
  }
}

/**
 * The furthest a glyph's ink lies from its origin, em. The deepest glyphs of the fonts read on
 * the dev PDFs are the largest delimiters and radicals of the extension fonts, about 3 em under
 * their origin (STIXMathExtensions −3.009, CMEX10 −2.960, Fourier-Math-Extension −2.959), the
 * highest STIX's display integral, 2.000 em over it. A box further out is a broken program's (a
 * division by zero in a charstring, a FontMatrix of a huge scale), and it would stretch the line
 * or the zone the glyph stands in over the page.
 */
const INK_MAX_EM = 10;

/**
 * The ink of one code: the box of its outline in em, or undefined (no glyph, no outline, an
 * outline that cannot be run, or a box not finite or further than INK_MAX_EM from the origin).
 */
function fontInk(reader: GlyphReader, code: number): GlyphInk | undefined {
  const name = reader.nameOf(code);
  const cs = name ? reader.byName(name) : null;
  if (!cs) return undefined;
  const box = new Outline(reader.matrix);
  try {
    reader.run(cs, box);
  } catch {
    return undefined;
  }
  const { lo, hi } = box;
  return lo <= hi && lo >= -INK_MAX_EM && hi <= INK_MAX_EM ? [lo, hi] : undefined;
}

/**
 * The vertical extent of an outline in em: the points of its lines and the extrema of its curves,
 * through the FontMatrix. A move alone draws nothing: its point counts when a line or a curve
 * leaves it.
 */
class Outline {
  lo = Number.POSITIVE_INFINITY;
  hi = Number.NEGATIVE_INFINITY;
  x = 0;
  y = 0;
  /** The current point is the start of a contour not drawn yet. */
  private open = false;
  /** Shift of the glyph drawn (the accent of `seac`). */
  dx = 0;
  dy = 0;
  constructor(private readonly m: readonly number[]) {}

  private yOf(x: number, y: number): number {
    const { m } = this;
    return m[1] * (x + this.dx) + m[3] * (y + this.dy) + m[5];
  }

  /**
   * A point that is no number refuses the glyph: an operator short of its operands reads
   * `undefined` off the stack and leaves NaN in the current point, and a division by zero leaves
   * Infinity; every point after it would be skipped and the box be that of the strokes before.
   */
  private add(v: number) {
    if (!Number.isFinite(v)) throw new Error("a point of the outline is no number");
    if (v < this.lo) this.lo = v;
    if (v > this.hi) this.hi = v;
  }

  private start() {
    if (this.open) return;
    this.add(this.yOf(this.x, this.y));
    this.open = true;
  }

  moveTo(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.open = false;
  }

  lineTo(x: number, y: number) {
    this.start();
    this.x = x;
    this.y = y;
    this.add(this.yOf(x, y));
  }

  curveTo(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) {
    this.start();
    const a = this.yOf(this.x, this.y);
    const b = this.yOf(x1, y1);
    const c = this.yOf(x2, y2);
    const d = this.yOf(x3, y3);
    this.x = x3;
    this.y = y3;
    this.add(d);
    const lo = Math.min(a, d);
    const hi = Math.max(a, d);
    if (b >= lo && b <= hi && c >= lo && c <= hi) return;
    // The extrema of the cubic: roots in (0, 1) of its derivative, a quadratic.
    const p = b - a;
    const q = c - b;
    const r = d - c;
    const qa = p - 2 * q + r;
    const qb = 2 * (q - p);
    const at = (t: number) => {
      if (t <= 0 || t >= 1) return;
      const s = 1 - t;
      this.add(s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d);
    };
    if (Math.abs(qa) < 1e-12) {
      if (Math.abs(qb) > 1e-12) at(-p / qb);
      return;
    }
    const disc = qb * qb - 4 * qa * p;
    if (disc < 0) return;
    const root = Math.sqrt(disc);
    at((-qb + root) / (2 * qa));
    at((-qb - root) / (2 * qa));
  }
}

/**
 * Most operators a charstring may run, its subroutines and the base and accent of `seac`
 * included: more is a loop, not a glyph.
 */
const MAX_OPS = 20000;
/**
 * Deepest nesting of subroutines (Type 2 allows 10), and apart from it of the parts of `seac` in
 * Type 2 (a part may not be an accented glyph itself; a chain of them is cut here).
 */
const MAX_DEPTH = 10;

/** The FontMatrix of a program, or TeX's and every Type 1 font's 1/1000 em. */
function matrixOf(values: readonly number[] | undefined): readonly number[] {
  return values && values.length === 6 && values.every(Number.isFinite) && values[3] !== 0
    ? values
    : [0.001, 0, 0, 0.001, 0, 0];
}

/* ------------------------------------------------------------------ *
 * Type 1
 * ------------------------------------------------------------------ */

const isSpace = (b: number) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0x0c;
const isHex = (b: number) =>
  (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);

/** Type 1 decryption (eexec: r 55665; charstrings: r 4330), the first `skip` bytes dropped. */
function decrypt(data: Uint8Array, r: number, skip: number): Uint8Array {
  const out = new Uint8Array(Math.max(0, data.length - skip));
  let key = r;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (i >= skip) out[i - skip] = c ^ (key >> 8);
    key = ((c + key) * 52845 + 22719) & 0xffff;
  }
  return out;
}

/** The encrypted part of a Type 1 program: after its clear text, binary or hexadecimal. */
function encryptedPart(data: Uint8Array, length1: number): Uint8Array {
  let at = length1 > 0 && length1 < data.length ? length1 : -1;
  if (at < 0) {
    const head = latin1(data, 0, Math.min(data.length, 65536));
    const k = head.indexOf("eexec");
    if (k < 0) return new Uint8Array(0);
    at = k + 5;
    while (at < data.length && isSpace(data[at])) at++;
  }
  const first = data.subarray(at, at + 4);
  if (first.length === 4 && first.every(isHex)) {
    // PFA: hexadecimal digits, white space between them.
    const out: number[] = [];
    let hi = -1;
    for (let i = at; i < data.length; i++) {
      const b = data[i];
      if (isSpace(b)) continue;
      if (!isHex(b)) break;
      const v = b <= 0x39 ? b - 0x30 : (b | 0x20) - 0x57;
      if (hi < 0) hi = v;
      else {
        out.push((hi << 4) | v);
        hi = -1;
      }
    }
    return new Uint8Array(out);
  }
  return data.subarray(at);
}

function latin1(d: Uint8Array, from: number, to: number): string {
  let s = "";
  for (let i = from; i < to; i += 8192)
    s += String.fromCharCode(...d.subarray(i, Math.min(to, i + 8192)));
  return s;
}

/** A reader of PostScript tokens over the decrypted private part. */
class Tokens {
  constructor(
    private readonly d: Uint8Array,
    public at: number,
  ) {}

  /** The next token (a name keeps its slash), or "" at the end. */
  next(): string {
    const { d } = this;
    while (this.at < d.length && isSpace(d[this.at])) this.at++;
    const from = this.at;
    if (from >= d.length) return "";
    if (d[from] === 0x2f) this.at++;
    while (this.at < d.length && !isSpace(d[this.at])) {
      const b = d[this.at];
      if (this.at > from && (b === 0x2f || b === 0x5b || b === 0x7b || b === 0x28)) break;
      this.at++;
    }
    return latin1(d, from, this.at);
  }

  /** The `len` bytes after the single space that ends `RD` (or `-|`). */
  bytes(len: number): Uint8Array {
    const from = this.at + 1;
    this.at = from + len;
    return this.d.subarray(from, from + len);
  }
}

function readType1(data: Uint8Array, length1: number, font: InkFont): GlyphReader | null {
  const clearEnd = length1 > 0 && length1 < data.length ? length1 : Math.min(data.length, 65536);
  const clear = latin1(data, 0, clearEnd);
  const matrix = matrixOf(
    clear
      .match(/\/FontMatrix\s*\[([^\]]*)\]/)?.[1]
      .trim()
      .split(/\s+/)
      .map(Number),
  );
  const builtin = type1Encoding(data);
  const ownStandard = builtin.size === 0 && /\/Encoding\s+StandardEncoding\s+def/.test(clear);
  const own = (code: number) =>
    ownStandard ? (standard()[code] ?? null) : (builtin.get(code) ?? null);

  const priv = decrypt(encryptedPart(data, length1), 55665, 4);
  const text = latin1(priv, 0, priv.length);
  const lenIV = Number(text.match(/\/lenIV\s+(-?\d+)/)?.[1] ?? 4);
  const subrs: Uint8Array[] = [];
  const subrsAt = text.indexOf("/Subrs");
  if (subrsAt >= 0) {
    const t = new Tokens(priv, subrsAt + 6);
    const count = Number(t.next());
    t.next(); // array
    for (let k = 0; k < count; k++) {
      let tok = t.next();
      if (tok !== "dup") {
        // `ND`, `NP`, `noaccess put` and the like between entries.
        while (tok && tok !== "dup" && tok !== "/CharStrings" && tok !== "end") tok = t.next();
        if (tok !== "dup") break;
      }
      const index = Number(t.next());
      const len = Number(t.next());
      t.next(); // RD or -|
      if (!Number.isInteger(index) || !Number.isInteger(len) || len < 0) break;
      subrs[index] = t.bytes(len);
    }
  }
  const charStrings = new Map<string, Uint8Array>();
  const csAt = text.indexOf("/CharStrings");
  if (csAt < 0) return null;
  const t = new Tokens(priv, csAt + 12);
  for (let tok = t.next(); tok && tok !== "end"; tok = t.next()) {
    if (tok[0] !== "/") continue;
    const len = Number(t.next());
    const rd = t.next();
    if (!Number.isInteger(len) || len < 0 || (rd !== "RD" && rd !== "-|")) continue;
    charStrings.set(tok.slice(1), t.bytes(len));
  }
  if (charStrings.size === 0) return null;
  const plain = (cs: Uint8Array) => (lenIV < 0 ? cs : decrypt(cs, 4330, lenIV));
  const plainSubrs: Array<Uint8Array | undefined> = [];
  const subr = (n: number) => {
    if (!subrs[n]) return null;
    plainSubrs[n] ??= plain(subrs[n]);
    return plainSubrs[n] as Uint8Array;
  };
  const byName = (name: string) => {
    const cs = charStrings.get(name);
    return cs ? plain(cs) : null;
  };
  return {
    byName,
    nameOf: namesOf(font, own),
    matrix,
    run: (cs, box) => runType1(cs, box, subr, byName),
  };
}

/** Runs a Type 1 charstring into `box` (Adobe Type 1 Font Format, chapter 6). */
function runType1(
  main: Uint8Array,
  box: Outline,
  subr: (n: number) => Uint8Array | null,
  byName: (name: string) => Uint8Array | null,
): void {
  const stack: number[] = [];
  const ps: number[] = [];
  let ops = 0;
  // Flex (othersubrs 0–2): where it starts, and the points of its moves (the reference point,
  // then the two curves').
  let flex: Array<[number, number]> | null = null;
  let flexStart: [number, number] = [0, 0];
  let done = false;
  // A move inside flex only marks a point of it (othersubr 2 takes it).
  const move = (x: number, y: number) => {
    if (flex) {
      box.x = x;
      box.y = y;
    } else box.moveTo(x, y);
  };
  const exec = (cs: Uint8Array, depth: number) => {
    if (depth > MAX_DEPTH) throw new Error("subrs too deep");
    for (let i = 0; i < cs.length && !done; ) {
      if (++ops > MAX_OPS) throw new Error("charstring too long");
      const v = cs[i++];
      if (v >= 32) {
        if (v <= 246) stack.push(v - 139);
        else if (v <= 250) stack.push((v - 247) * 256 + cs[i++] + 108);
        else if (v <= 254) stack.push(-(v - 251) * 256 - cs[i++] - 108);
        else {
          stack.push((cs[i] << 24) | (cs[i + 1] << 16) | (cs[i + 2] << 8) | cs[i + 3]);
          i += 4;
        }
        continue;
      }
      const at = stack.length;
      switch (v) {
        case 1: // hstem
        case 3: // vstem
        case 9: // closepath
          break;
        case 4: // vmoveto
          move(box.x, box.y + (stack[at - 1] ?? 0));
          break;
        case 5: // rlineto
          box.lineTo(box.x + stack[at - 2], box.y + stack[at - 1]);
          break;
        case 6: // hlineto
          box.lineTo(box.x + stack[at - 1], box.y);
          break;
        case 7: // vlineto
          box.lineTo(box.x, box.y + stack[at - 1]);
          break;
        case 8: {
          // rrcurveto
          const [a, b, c, d, e, f] = stack.slice(at - 6);
          const x1 = box.x + a;
          const y1 = box.y + b;
          const x2 = x1 + c;
          const y2 = y1 + d;
          box.curveTo(x1, y1, x2, y2, x2 + e, y2 + f);
          break;
        }
        case 10: {
          // callsubr
          const n = stack.pop() ?? -1;
          const s = subr(n);
          if (s) exec(s, depth + 1);
          continue; // the stack is the subroutine's
        }
        case 11: // return
          return;
        case 13: // hsbw: the side bearing is the first point
          box.moveTo(stack[at - 2] ?? 0, 0);
          break;
        case 14: // endchar
          done = true;
          return;
        case 21: // rmoveto
          move(box.x + stack[at - 2], box.y + stack[at - 1]);
          break;
        case 22: // hmoveto
          move(box.x + stack[at - 1], box.y);
          break;
        case 30: {
          // vhcurveto
          const [a, b, c, d] = stack.slice(at - 4);
          const y1 = box.y + a;
          const x2 = box.x + b;
          const y2 = y1 + c;
          box.curveTo(box.x, y1, x2, y2, x2 + d, y2);
          break;
        }
        case 31: {
          // hvcurveto
          const [a, b, c, d] = stack.slice(at - 4);
          const x1 = box.x + a;
          const x2 = x1 + b;
          const y2 = box.y + c;
          box.curveTo(x1, box.y, x2, y2, x2, y2 + d);
          break;
        }
        case 12: {
          const op = cs[i++];
          if (op === 6) {
            // seac: the base glyph, then the accent moved by (adx - asb, ady).
            const [asb, adx, ady, bchar, achar] = stack.slice(at - 5);
            const base = byName(standard()[bchar] ?? "");
            const accent = byName(standard()[achar] ?? "");
            stack.length = 0;
            if (base) exec(base, depth + 1);
            done = false;
            if (accent) {
              box.dx = adx - asb;
              box.dy = ady;
              exec(accent, depth + 1);
              box.dx = 0;
              box.dy = 0;
            }
            done = true;
            return;
          }
          if (op === 7)
            box.moveTo(stack[at - 4] ?? 0, stack[at - 3] ?? 0); // sbw
          else if (op === 12) {
            // div: its result stays on the stack
            const b = stack.pop() ?? 1;
            const a = stack.pop() ?? 0;
            stack.push(a / b);
            continue;
          } else if (op === 16) {
            // callothersubr
            const n = stack.pop() ?? 0;
            const count = stack.pop() ?? 0;
            const args = stack.splice(Math.max(0, stack.length - count), count);
            if (n === 1) {
              flex = [];
              flexStart = [box.x, box.y];
            } else if (n === 2) flex?.push([box.x, box.y]);
            else if (n === 0 && flex) {
              // Its two curves, after the reference point; the end point goes back to the
              // charstring for `pop pop setcurrentpoint`.
              const pts = flex;
              flex = null;
              box.moveTo(flexStart[0], flexStart[1]);
              if (pts.length >= 7) {
                box.curveTo(...pts[1], ...pts[2], ...pts[3]);
                box.curveTo(...pts[4], ...pts[5], ...pts[6]);
              }
              ps.push(args[2] ?? box.y, args[1] ?? box.x);
            } else for (let k = args.length - 1; k >= 0; k--) ps.push(args[k]);
            continue;
          } else if (op === 17) {
            // pop: from the PostScript stack
            stack.push(ps.pop() ?? 0);
            continue;
          } else if (op === 33) {
            // setcurrentpoint
            box.x = stack[at - 2] ?? box.x;
            box.y = stack[at - 1] ?? box.y;
          }
          // dotsection (0), vstem3 (1), hstem3 (2): hints
          break;
        }
        default:
          break;
      }
      stack.length = 0;
    }
  };
  exec(main, 0);
}

/* ------------------------------------------------------------------ *
 * CFF
 * ------------------------------------------------------------------ */

/** Subroutine numbers are biased by the size of their INDEX (Type 2, 4.7). */
const biasOf = (count: number) => (count < 1240 ? 107 : count < 33900 ? 1131 : 32768);

function readCffInk(data: Uint8Array, font: InkFont): GlyphReader | null {
  const d = cffData(data);
  if (d.length < 4) return null;
  const cff = readCff(d);
  // A CID-keyed font names no glyphs; its codes are not a simple font's.
  if (!cff || cff.cids) return null;
  const names = cffIndex(d, d[2]);
  const top = cffIndex(d, names.end);
  const strings = cffIndex(d, top.end);
  const gsubrs = cffIndex(d, strings.end);
  const dict = cffDict(d, ...top.at(0));
  const csAt = dict.get(17)?.[0];
  if (csAt === undefined) return null;
  const charStrings = cffIndex(d, csAt);
  const [privSize, privAt] = dict.get(18) ?? [0, 0];
  const priv = privSize > 0 ? cffDict(d, privAt, privAt + privSize) : new Map<number, number[]>();
  const subrsOff = priv.get(19)?.[0];
  const lsubrs = subrsOff ? cffIndex(d, privAt + subrsOff) : null;
  const gid = new Map<string, number>();
  cff.names.forEach((n, g) => {
    if (!gid.has(n)) gid.set(n, g);
  });
  const own = (code: number) => {
    const g = cff.encoding.get(code);
    return g === undefined ? null : (cff.names[g] ?? null);
  };
  const glyph = (g: number) =>
    g > 0 && g < charStrings.count ? d.subarray(...charStrings.at(g)) : null;
  const byName = (name: string) => {
    const g = gid.get(name);
    return g === undefined ? null : glyph(g);
  };
  const sub = (index: ReturnType<typeof cffIndex> | null) => {
    if (!index) return () => null;
    const bias = biasOf(index.count);
    return (n: number) => {
      const k = n + bias;
      return k >= 0 && k < index.count ? d.subarray(...index.at(k)) : null;
    };
  };
  const local = sub(lsubrs);
  const global = sub(gsubrs);
  return {
    byName,
    nameOf: namesOf(font, own),
    matrix: matrixOf(dict.get(1207)),
    run: (cs, box) => runType2(cs, box, local, global, byName),
  };
}

/**
 * Runs a Type 2 charstring into `box` (Technical Note #5177). The base and the accent of `seac`
 * are runs of their own: their subroutines nest from the start, as a glyph's do; they share the
 * operators counted with the glyph that builds them (`count`), and `parts` counts how many `seac`
 * parts this run is nested in, so a glyph that names itself, or a chain of accented glyphs, ends
 * past MAX_DEPTH parts.
 */
function runType2(
  main: Uint8Array,
  box: Outline,
  local: (n: number) => Uint8Array | null,
  global: (n: number) => Uint8Array | null,
  byName: (name: string) => Uint8Array | null,
  count: { ops: number } = { ops: 0 },
  parts = 0,
): void {
  if (parts > MAX_DEPTH) throw new Error("seac parts too deep");
  const stack: number[] = [];
  let stems = 0;
  // The first operator that clears the stack may carry the glyph's width first.
  let widthRead = false;
  let done = false;
  const width = (even: boolean) => {
    if (!widthRead && even !== (stack.length % 2 === 0)) stack.shift();
    widthRead = true;
  };
  const line = (dx: number, dy: number) => box.lineTo(box.x + dx, box.y + dy);
  const curve = (a: number, b: number, c: number, d: number, e: number, f: number) => {
    const x1 = box.x + a;
    const y1 = box.y + b;
    const x2 = x1 + c;
    const y2 = y1 + d;
    box.curveTo(x1, y1, x2, y2, x2 + e, y2 + f);
  };
  const exec = (cs: Uint8Array, depth: number) => {
    if (depth > MAX_DEPTH) throw new Error("subrs too deep");
    for (let i = 0; i < cs.length && !done; ) {
      if (++count.ops > MAX_OPS) throw new Error("charstring too long");
      const v = cs[i++];
      if (v >= 32 || v === 28) {
        if (v === 28) {
          stack.push(((cs[i] << 24) >> 16) | cs[i + 1]);
          i += 2;
        } else if (v <= 246) stack.push(v - 139);
        else if (v <= 250) stack.push((v - 247) * 256 + cs[i++] + 108);
        else if (v <= 254) stack.push(-(v - 251) * 256 - cs[i++] - 108);
        else {
          stack.push(((cs[i] << 24) | (cs[i + 1] << 16) | (cs[i + 2] << 8) | cs[i + 3]) / 65536);
          i += 4;
        }
        continue;
      }
      const s = stack;
      switch (v) {
        case 1: // hstem
        case 3: // vstem
        case 18: // hstemhm
        case 23: // vstemhm
          width(true);
          stems += s.length >> 1;
          break;
        case 19: // hintmask
        case 20: // cntrmask
          width(true);
          stems += s.length >> 1;
          i += (stems + 7) >> 3;
          break;
        case 21: // rmoveto
          width(true);
          box.moveTo(box.x + s[s.length - 2], box.y + s[s.length - 1]);
          break;
        case 22: // hmoveto
          width(false);
          box.moveTo(box.x + s[s.length - 1], box.y);
          break;
        case 4: // vmoveto
          width(false);
          box.moveTo(box.x, box.y + s[s.length - 1]);
          break;
        case 5: // rlineto
          for (let k = 0; k + 1 < s.length; k += 2) line(s[k], s[k + 1]);
          break;
        case 6: // hlineto
        case 7: // vlineto
          for (let k = 0; k < s.length; k++) {
            const horizontal = (k % 2 === 0) === (v === 6);
            if (horizontal) line(s[k], 0);
            else line(0, s[k]);
          }
          break;
        case 8: // rrcurveto
          for (let k = 0; k + 5 < s.length; k += 6)
            curve(s[k], s[k + 1], s[k + 2], s[k + 3], s[k + 4], s[k + 5]);
          break;
        case 24: {
          // rcurveline
          let k = 0;
          for (; k + 7 < s.length; k += 6)
            curve(s[k], s[k + 1], s[k + 2], s[k + 3], s[k + 4], s[k + 5]);
          line(s[k], s[k + 1]);
          break;
        }
        case 25: {
          // rlinecurve
          let k = 0;
          for (; k + 7 < s.length; k += 2) line(s[k], s[k + 1]);
          curve(s[k], s[k + 1], s[k + 2], s[k + 3], s[k + 4], s[k + 5]);
          break;
        }
        case 26: {
          // vvcurveto
          let k = 0;
          let dx1 = 0;
          if (s.length % 4 === 1) dx1 = s[k++];
          for (; k + 3 < s.length; k += 4) {
            curve(dx1, s[k], s[k + 1], s[k + 2], 0, s[k + 3]);
            dx1 = 0;
          }
          break;
        }
        case 27: {
          // hhcurveto
          let k = 0;
          let dy1 = 0;
          if (s.length % 4 === 1) dy1 = s[k++];
          for (; k + 3 < s.length; k += 4) {
            curve(s[k], dy1, s[k + 1], s[k + 2], s[k + 3], 0);
            dy1 = 0;
          }
          break;
        }
        case 30: // vhcurveto
        case 31: {
          // hvcurveto
          let horizontal = v === 31;
          for (let k = 0; k + 3 < s.length; k += 4) {
            const last = k + 8 > s.length && s.length - k === 5 ? s[k + 4] : 0;
            if (horizontal) curve(s[k], 0, s[k + 1], s[k + 2], last, s[k + 3]);
            else curve(0, s[k], s[k + 1], s[k + 2], s[k + 3], last);
            horizontal = !horizontal;
          }
          break;
        }
        case 10: // callsubr
        case 29: {
          // callgsubr
          const n = s.pop() ?? 0;
          const body = v === 10 ? local(n) : global(n);
          if (body) exec(body, depth + 1);
          continue;
        }
        case 11: // return
          return;
        case 14: {
          // endchar, with the four operands of `seac` where an accented glyph is built
          width(true);
          if (s.length >= 4) {
            const [adx, ady, bchar, achar] = s.slice(s.length - 4);
            const base = byName(standard()[bchar] ?? "");
            const accent = byName(standard()[achar] ?? "");
            stack.length = 0;
            if (base) runType2(base, box, local, global, byName, count, parts + 1);
            if (accent) {
              box.dx = adx;
              box.dy = ady;
              runType2(accent, box, local, global, byName, count, parts + 1);
              box.dx = 0;
              box.dy = 0;
            }
          }
          done = true;
          return;
        }
        case 12: {
          const op = cs[i++];
          if (op === 35) {
            // flex
            curve(s[0], s[1], s[2], s[3], s[4], s[5]);
            curve(s[6], s[7], s[8], s[9], s[10], s[11]);
          } else if (op === 34) {
            // hflex
            const y = box.y;
            curve(s[0], 0, s[1], s[2], s[3], 0);
            curve(s[4], 0, s[5], y - box.y, s[6], 0);
          } else if (op === 36) {
            // hflex1
            const y = box.y;
            curve(s[0], s[1], s[2], s[3], s[4], 0);
            curve(s[5], 0, s[6], s[7], s[8], y - box.y - s[7]);
          } else if (op === 37) {
            // flex1: the last point moves along the longer side
            const x0 = box.x;
            const y0 = box.y;
            curve(s[0], s[1], s[2], s[3], s[4], s[5]);
            const dx = s[0] + s[2] + s[4] + s[6] + s[8];
            const dy = s[1] + s[3] + s[5] + s[7] + s[9];
            const x4 = box.x + s[6];
            const y4 = box.y + s[7];
            const x5 = x4 + s[8];
            const y5 = y4 + s[9];
            if (Math.abs(dx) > Math.abs(dy)) box.curveTo(x4, y4, x5, y5, x5 + s[10], y0);
            else box.curveTo(x4, y4, x5, y5, x0, y5 + s[10]);
          } else if (op === 9) s.push(Math.abs(s.pop() ?? 0));
          else if (op === 10) s.push((s.pop() ?? 0) + (s.pop() ?? 0));
          else if (op === 11) {
            const b = s.pop() ?? 0;
            s.push((s.pop() ?? 0) - b);
          } else if (op === 12) {
            const b = s.pop() ?? 1;
            s.push((s.pop() ?? 0) / b);
          } else if (op === 14) s.push(-(s.pop() ?? 0));
          else if (op === 18) s.pop();
          else if (op === 24) s.push((s.pop() ?? 0) * (s.pop() ?? 0));
          else if (op === 27) s.push(s[s.length - 1] ?? 0);
          else if (op === 28) {
            const b = s.pop() ?? 0;
            const a = s.pop() ?? 0;
            s.push(b, a);
          } else throw new Error(`Type 2 operator 12 ${op}`);
          if (op >= 34 && op <= 37) break;
          continue;
        }
        default:
          throw new Error(`Type 2 operator ${v}`);
      }
      stack.length = 0;
    }
  };
  exec(main, 0);
}
