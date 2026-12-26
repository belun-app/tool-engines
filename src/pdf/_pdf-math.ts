/**
 * Mathematics as an object of the PDF → Word reader: the evidence that a line holds a formula,
 * and the objects a formula becomes.
 *
 * Three layers. Glyphs come right from the page (characters, scripts, bars). Each
 * word of a line is a math token, a prose word or neutral, and a line has a math share; no font
 * name is read. A formula is a `MathAtom` inside a line of text or a `MathZone` in the flow of a
 * region, both holding a `MathNode` tree of the 2-D layout (`_pdf-math-parse.ts`), which
 * `_pdf-math-write.ts` writes as linear text or as a Word equation.
 *
 * This module imports nothing at run time but `_pdf-geom.ts`.
 */

import { type Box, SEG_DESCENT_EM, TOL_X_EM, textBottom, textTop } from "./_pdf-geom.js";
import type { RegionLine } from "./_pdf-lines.js";
import type { Decision } from "./_pdf-model.js";
import type { Bar, Glyph, InkBox, Word } from "./_pdf-page.js";

/* ------------------------------------------------------------------ *
 * The objects
 * ------------------------------------------------------------------ */

/**
 * Characters a delimiter draws that open, that close (`|` and `‖` do both): the parser's fences
 * (`_pdf-math-parse.ts`) and M3's sizes (`_pdf-invariants.ts`).
 */
export const OPENS: ReadonlySet<string> = new Set(["(", "[", "{", "⌈", "⌊", "|", "‖", "⟨"]);
export const CLOSES: ReadonlySet<string> = new Set([")", "]", "}", "⌉", "⌋", "|", "‖", "⟩"]);

/** What set a math zone off from the text around it. */
export type MathEvidence = "tokens" | "inset" | "label" | "stack" | "bar" | "tags";

/**
 * The 2-D layout of a formula. Layout, not semantics: juxtaposition, function names and spacing
 * are not read.
 *
 * Every glyph of the words a tree was parsed from is in exactly one leaf (`run.words`) or one
 * sign (`sign`: the glyphs that draw a root, an operator, a delimiter or an accent): invariant M2.
 * A leaf's words are words of the line, or the part of one that stands on one baseline (the base
 * of `x²` and its exponent are one word on the page and two leaves here).
 */
export type MathNode =
  /** Words on one baseline with no structure between; `upright` when no letter is italic. */
  | { readonly t: "run"; readonly words: readonly Word[]; readonly upright: boolean }
  /** Left to right. */
  | { readonly t: "row"; readonly items: readonly MathNode[] }
  | {
      readonly t: "script";
      readonly base: MathNode;
      readonly sub: MathNode | null;
      readonly sup: MathNode | null;
    }
  /** `bar` false: a stack without a rule (a binomial). */
  | { readonly t: "frac"; readonly num: MathNode; readonly den: MathNode; readonly bar: boolean }
  | {
      readonly t: "root";
      readonly body: MathNode;
      readonly index: MathNode | null;
      readonly sign: readonly Word[];
    }
  /**
   * An operator with limits: an n-ary operator (∑, ∫, ⋃) or an operator name that takes limits
   * (lim, max). `beside`: the limits stand beside it as scripts (TeX's integrals), else over and
   * under it. `body` is its operand: what follows it in its row up to the next relation sign.
   */
  | {
      readonly t: "nary";
      readonly op: string;
      readonly lower: MathNode | null;
      readonly upper: MathNode | null;
      readonly body: MathNode | null;
      readonly beside: boolean;
      readonly sign: readonly Word[];
    }
  /** Tall delimiters and what they hold; either side may be "" (a case brace). */
  | {
      readonly t: "fence";
      readonly open: string;
      readonly close: string;
      readonly body: MathNode;
      readonly sign: readonly Word[];
    }
  /** A matrix or the lines of a case: rows of cells. */
  | { readonly t: "grid"; readonly rows: readonly (readonly MathNode[])[] }
  /** `mark`: a combining character (U+0305 for an overline, drawn as a bar: no sign). */
  | {
      readonly t: "accent";
      readonly mark: string;
      readonly base: MathNode;
      readonly sign: readonly Word[];
    };

/**
 * A formula inside a line of text: a stack taller than the line
 * (`_pdf-math-lines.ts` `absorb`). It stands in its line as one word (`Word.atom`).
 */
export interface MathAtom {
  readonly box: Box;
  /** Of the line it stands in. */
  readonly baseline: number;
  /** null: not parsed, its lines written one after another in the line. */
  readonly node: MathNode | null;
  /** The words it replaces in the line, the absorbed lines' included, left to right. */
  readonly words: readonly Word[];
  /** The same words by the line they stood on, top down, each left to right. */
  readonly lines: readonly (readonly Word[])[];
  /** The bars its tree was read with: a row it is part of reads them again. */
  readonly bars: readonly Bar[];
}

/** An equation number, at the right or left edge of its row. */
export interface MathLabel {
  readonly words: readonly Word[];
  readonly side: "left" | "right";
}

/** One equation of a math zone: one paragraph in Word. */
export interface MathRow {
  readonly box: Box;
  /** Every line of the row, satellites included. */
  readonly lines: readonly RegionLine[];
  /** null: not parsed, written line by line. */
  readonly node: MathNode | null;
  /**
   * A broken equation: a row of main lines that is no one
   * tree, each line after the first going on from the ones before (a relation or an operator
   * opens it, or a fence is left open), every line read on its own. Its lines top down; null
   * otherwise, and when `node` is not.
   */
  readonly parts: readonly MathPart[] | null;
  readonly label: MathLabel | null;
}

/** A line of a broken equation: its tree and its baseline. */
export interface MathPart {
  readonly node: MathNode;
  readonly y: number;
}

/** A displayed formula: a zone of the flow of a region, as a table or a figure is. */
export interface MathZone {
  readonly kind: "math";
  readonly box: Box;
  readonly found: Decision<MathEvidence>;
  readonly rows: readonly MathRow[];
  /** The `Formula` element of the tags, 0 without. */
  readonly tag: number;
}

/* ------------------------------------------------------------------ *
 * Characters
 * ------------------------------------------------------------------ */

/** Code point ranges, inclusive, sorted. */
type Ranges = ReadonlyArray<readonly [number, number]>;

const inRanges = (code: number, ranges: Ranges) => {
  for (const [a, b] of ranges) {
    if (code < a) return false;
    if (code <= b) return true;
  }
  return false;
};

/**
 * Blocks of mathematical characters: arrows to Miscellaneous Technical, Miscellaneous
 * Mathematical Symbols-A, Miscellaneous Mathematical Symbols-B to Supplemental Mathematical
 * Operators, the primes, and Mathematical Alphanumeric Symbols.
 */
const MATH_BLOCKS: Ranges = [
  [0x2032, 0x2034],
  [0x2057, 0x2057],
  [0x2190, 0x23ff],
  [0x27c0, 0x27ef],
  [0x2980, 0x2aff],
  [0x1d400, 0x1d7ff],
];

/** The letterlike symbols of mathematics: ℓ ℝ ℂ ℕ ℤ ℚ ℏ. */
const LETTERLIKE = new Set(["ℓ", "ℝ", "ℂ", "ℕ", "ℤ", "ℚ", "ℏ"]);

const SYMBOL_MATH = /\p{Sm}/u;
const GREEK = /\p{Script=Greek}/u;
/**
 * Pictographs drawn as emoji by default (Unicode's Emoji_Presentation): Miscellaneous Technical
 * holds some (⌚ ⌛ ⏩–⏬ ⏰ ⏳), none of them mathematics (nasa-20260004379 rates cost and time in
 * "$$" and "⏳⏳").
 */
const EMOJI = /\p{Emoji_Presentation}/u;

/**
 * Whether a character is of a mathematical class: Unicode's math symbols (`Sm`), Greek, the
 * blocks of arrows and operators, the letterlike symbols, a prime, a mathematical letter; an
 * emoji never.
 */
export function isMathChar(c: string): boolean {
  return (charFlags(c) & F_MATH) !== 0;
}

function mathChar(c: string): boolean {
  const code = c.codePointAt(0) ?? 0;
  if (code < 0x80) return SYMBOL_MATH.test(c);
  if (EMOJI.test(c)) return false;
  return SYMBOL_MATH.test(c) || GREEK.test(c) || LETTERLIKE.has(c) || inRanges(code, MATH_BLOCKS);
}

const F_MATH = 1;
const F_LETTER = 2;
const F_MARK = 4;
const F_ALNUM = 8;
const F_SPACE = 16;
/** A letter of the Greek script: a variable in a formula, a letter of a word in Greek prose. */
const F_GREEK = 32;
/**
 * The classes of a glyph's text, each found once: every word of every line is classified (the
 * tokens of `lineMath`), and Unicode's property tests are the most of that work. The texts come
 * from the PDFs read, so the map is emptied when it holds FLAGS_KEPT of them.
 */
const flagsOf = new Map<string, number>();
/** Most glyph texts whose classes are kept (work bound: a memo, no output depends on it). */
export const FLAGS_KEPT = 8192;
let ascii: Uint8Array | null = null;
const flagsNow = (c: string) =>
  (mathChar(c) ? F_MATH : 0) |
  (LETTER.test(c) ? F_LETTER : 0) |
  (MARK.test(c) ? F_MARK : 0) |
  (ALNUM.test(c) ? F_ALNUM : 0) |
  (c.trim() === "" ? F_SPACE : 0) |
  (GREEK.test(c) && LETTER.test(c) ? F_GREEK : 0);
function asciiFlags(): Uint8Array {
  if (!ascii) {
    ascii = new Uint8Array(0x80);
    for (let i = 0; i < 0x80; i++) ascii[i] = flagsNow(String.fromCharCode(i));
  }
  return ascii;
}
function charFlags(c: string): number {
  if (c.length === 1) {
    const k = c.charCodeAt(0);
    if (k < 0x80) return asciiFlags()[k];
  }
  let f = flagsOf.get(c);
  if (f === undefined) {
    f = flagsNow(c);
    if (flagsOf.size >= FLAGS_KEPT) flagsOf.clear();
    flagsOf.set(c, f);
  }
  return f;
}
/**
 * The classes of a character past ASCII, by code point: no string made for one found before. Of
 * the Basic Multilingual Plane a table (UNKNOWN until found), of the planes past it a map.
 */
const UNKNOWN = 0xff;
let bmp: Uint8Array | null = null;
const flagsOfCode = new Map<number, number>();
function codeFlags(cp: number): number {
  if (cp <= 0xffff) {
    bmp ??= new Uint8Array(0x10000).fill(UNKNOWN);
    let f = bmp[cp];
    if (f === UNKNOWN) {
      f = charFlags(String.fromCharCode(cp));
      bmp[cp] = f;
    }
    return f;
  }
  let f = flagsOfCode.get(cp);
  if (f === undefined) {
    f = charFlags(String.fromCodePoint(cp));
    flagsOfCode.set(cp, f);
  }
  return f;
}

/**
 * Whether a word's text holds a mathematical character (`isMathChar`), the evidence of the page
 * gate of `findBars`, for speed. Within the word a `<` and a `>` after
 * it are a pair of brackets, and neither counts: `Sep<11>2014` of the Federal Register's footer,
 * `<https://…>`; a `<` or a `>` without its pair counts (`a<b`, `3.3>`, `><`).
 */
export function holdsMathChar(text: string): boolean {
  const table = asciiFlags();
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    if (k === 0x3c) open++;
    else if (k === 0x3e) {
      if (open === 0) return true;
      open--;
    } else if (k < 0x80) {
      if (table[k] & F_MATH) return true;
    } else {
      const cp = text.codePointAt(i) ?? k;
      if (cp > 0xffff) i++;
      if (codeFlags(cp) & F_MATH) return true;
    }
  }
  return open > 0;
}

const isLetter = (c: string) => (charFlags(c) & F_LETTER) !== 0;
const isMark = (c: string) => (charFlags(c) & F_MARK) !== 0;
const isAlnum = (c: string) => (charFlags(c) & F_ALNUM) !== 0;
const isSpace = (c: string) => (charFlags(c) & F_SPACE) !== 0;

/**
 * Large operators: Unicode's math class L (MathClass.txt, UTR #25, revision 15; Unicode License
 * v3, THIRD_PARTY_NOTICES.md), the radicals
 * (U+221A–221C) left out, which are roots. They take limits.
 */
const NARY: Ranges = [
  [0x0606, 0x0607],
  [0x2140, 0x2140],
  [0x220f, 0x2211],
  [0x222b, 0x2233],
  [0x22c0, 0x22c3],
  [0x27cc, 0x27cc],
  [0x27d5, 0x27d9],
  [0x29f8, 0x29f9],
  [0x2a00, 0x2a21],
  [0x2afc, 0x2afc],
  [0x2aff, 0x2aff],
  [0x1eef0, 0x1eef1],
];

/** Whether a character is a large operator (∑ ∏ ∫ ⋃ …): see NARY. */
export function isNary(c: string): boolean {
  return [...c].length === 1 && inRanges(c.codePointAt(0) ?? 0, NARY);
}

/**
 * Relations and arrows: Unicode's math class R (MathClass.txt, UTR #25, revision 15; Unicode
 * License v3, THIRD_PARTY_NOTICES.md).
 */
const RELATION: Ranges = [
  [0x003c, 0x003e],
  [0x2020, 0x2021],
  [0x204f, 0x2050],
  [0x2190, 0x21b3],
  [0x21b6, 0x21b7],
  [0x21ba, 0x21ff],
  [0x2208, 0x220d],
  [0x221d, 0x221d],
  [0x2223, 0x2226],
  [0x2234, 0x2237],
  [0x2239, 0x223d],
  [0x2241, 0x228b],
  [0x228f, 0x2292],
  [0x22a2, 0x22a3],
  [0x22a5, 0x22b8],
  [0x22c8, 0x22c8],
  [0x22cd, 0x22cd],
  [0x22d0, 0x22d1],
  [0x22d4, 0x22ff],
  [0x2322, 0x2323],
  [0x233f, 0x233f],
  [0x237c, 0x237c],
  [0x23b0, 0x23b1],
  [0x27c2, 0x27cb],
  [0x27cd, 0x27cd],
  [0x27d2, 0x27d4],
  [0x27da, 0x27df],
  [0x27f0, 0x27ff],
  [0x2900, 0x297f],
  [0x29ce, 0x29d5],
  [0x29df, 0x29df],
  [0x29e1, 0x29e1],
  [0x29e3, 0x29e6],
  [0x29f4, 0x29f4],
  [0x2a59, 0x2a59],
  [0x2a66, 0x2a70],
  [0x2a73, 0x2ae0],
  [0x2ae2, 0x2af0],
  [0x2af2, 0x2af3],
  [0x2af7, 0x2afa],
  [0x2b00, 0x2b11],
  [0x2b30, 0x2b4c],
  [0x2b95, 0x2b95],
];

/** Whether a character is a relation sign (= < ≤ ∈ →): see RELATION. */
export function isRelation(c: string): boolean {
  return [...c].length === 1 && inRanges(c.codePointAt(0) ?? 0, RELATION);
}

/**
 * The operator names of plain TeX that take limits in display (`\lim`, `\max`; the others,
 * `\sin`, `\log`, are `
olimits`): an upright word of these with text over or under it is an
 * operator with limits.
 */
export const LIMIT_NAMES: ReadonlySet<string> = new Set([
  "det",
  "gcd",
  "inf",
  "lim",
  "liminf",
  "limsup",
  "max",
  "min",
  "Pr",
  "sup",
]);

/**
 * Every operator name of plain TeX (`\log` … `	anh`, and those of LIMIT_NAMES): an upright
 * function name, written upright in the math font (OMML `m:sty p`), not as a word of text.
 */
export const OPERATOR_NAMES: ReadonlySet<string> = new Set([
  ...LIMIT_NAMES,
  "arccos",
  "arcsin",
  "arctan",
  "arg",
  "cos",
  "cosh",
  "cot",
  "coth",
  "csc",
  "deg",
  "dim",
  "exp",
  "hom",
  "ker",
  "lg",
  "ln",
  "log",
  "sec",
  "sin",
  "sinh",
  "tan",
  "tanh",
]);

/**
 * The pieces of tall delimiters (U+239B–23B3 and the integral's U+2320, 23AE, 2321): what each
 * is a part of, and where it stands in its stack.
 */
export interface Piece {
  /** The delimiter a stack of it draws. */
  readonly of: string;
  readonly at: "top" | "ext" | "mid" | "bottom";
}

export const PIECES: ReadonlyMap<string, Piece> = new Map<string, Piece>(
  (
    [
      [0x239b, "(", "top"],
      [0x239c, "(", "ext"],
      [0x239d, "(", "bottom"],
      [0x239e, ")", "top"],
      [0x239f, ")", "ext"],
      [0x23a0, ")", "bottom"],
      [0x23a1, "[", "top"],
      [0x23a2, "[", "ext"],
      [0x23a3, "[", "bottom"],
      [0x23a4, "]", "top"],
      [0x23a5, "]", "ext"],
      [0x23a6, "]", "bottom"],
      [0x23a7, "{", "top"],
      [0x23a8, "{", "mid"],
      [0x23a9, "{", "bottom"],
      [0x23aa, "{}", "ext"],
      [0x23ab, "}", "top"],
      [0x23ac, "}", "mid"],
      [0x23ad, "}", "bottom"],
      [0x2320, "∫", "top"],
      [0x23ae, "∫", "ext"],
      [0x2321, "∫", "bottom"],
    ] as Array<[number, string, Piece["at"]]>
  ).map(([code, of, at]) => [String.fromCharCode(code), { of, at }]),
);

/** Bars a stack of pieces draws, as one tall bar of the first or the second kind. */
export const BAR_PIECES: ReadonlyMap<string, string> = new Map([
  ["|", "|"],
  ["‖", "‖"],
  ["∥", "‖"],
]);

/* ------------------------------------------------------------------ *
 * Tokens and lines
 * ------------------------------------------------------------------ */

/**
 * A line is a formula line when this share of its math tokens and prose words or more are math
 * tokens: the majority. The share has two modes on the 16 documents dumped: of 15,026
 * lines 10,962 under 0.1, 1,783 at 0.9 or more; of the lines the font names call mathematics, 3
 * of 1,458 fall under 0.5.
 */
export const MATH_LINE = 0.5;

/**
 * A prose word has at least this share of letters among its characters: "x+y" is no word,
 * "(see" and "it's" are; "e.g." (two letters of four) is neither.
 */
export const PROSE_LETTERS = 0.6;

export type TokenClass = "math" | "prose" | "neutral";

/** What a line holds, word by word. */
export interface LineMath {
  /** Of each word, in the order the words were given. */
  readonly classes: readonly TokenClass[];
  readonly tokens: number;
  readonly prose: number;
  /** tokens ÷ (tokens + prose); 0 for a line with neither. */
  readonly share: number;
  /** A share of MATH_LINE or more and a math token. */
  readonly formula: boolean;
  /** Neutral words only: it is what the line beside it is. */
  readonly satellite: boolean;
}

const LETTER = /\p{L}/u;
const MARK = /\p{M}/u;

const isScript = (g: Glyph) => g.style.vert !== "";
const isPrime = (c: string) =>
  (c.codePointAt(0) ?? 0) >= 0x2032 && (c.codePointAt(0) ?? 0) <= 0x2034;

/** The glyphs a word stands on: its scripts, primes and marks left out. */
function baseGlyphs(w: Word): Glyph[] {
  return w.glyphs.filter((g) => !isScript(g) && !isPrime(g.c) && !isMark(g.c));
}

/** Font and slant of a glyph, which is what sets a variable apart from the words around it. */
const faceOf = (g: Glyph) => `${g.style.font}\u0000${g.style.italic ? 1 : 0}`;

/** One base glyph of one letter: a word of one letter, with or without a superscript or a prime. */
function oneLetter(base: Glyph | undefined, count: number): boolean {
  if (count !== 1 || !base) return false;
  let letters = 0;
  let others = 0;
  for (const c of base.c) {
    if (isMark(c)) continue;
    if (isLetter(c)) letters++;
    else others++;
  }
  return letters === 1 && others === 0;
}

/** Whether every word beside `w` on its line (there is one or two) is set in another face. */
function setApart(w: Word, prev: Word | undefined, next: Word | undefined): boolean {
  const own = baseGlyphs(w)[0];
  if (!own || (!prev && !next)) return false;
  const near = (n: Word, side: "prev" | "next") => {
    const gs = baseGlyphs(n);
    const list = gs.length ? gs : n.glyphs;
    return side === "prev" ? list[list.length - 1] : list[0];
  };
  return (
    (!prev || faceOf(near(prev, "prev")) !== faceOf(own)) &&
    (!next || faceOf(near(next, "next")) !== faceOf(own))
  );
}

/** The high surrogate of every character of U+1D400–1D7FF, the Mathematical Alphanumeric Symbols. */
const MATH_ALNUM_HIGH = String.fromCharCode(0xd835);

/** The longest operator name (`arccos`). */
const MAX_NAME = 6;

/**
 * Whether a word is an operator name (`OPERATOR_NAMES`) with no other letters but variables of
 * the Mathematical Alphanumeric Symbols: `max`, `log₂`, `sin(𝑥)`.
 */
function operatorWord(text: string): boolean {
  // Every name is two to six ASCII letters: a word of text is left at its seventh letter or at a
  // letter past ASCII, before any lookup (most words of a page pass here).
  let end = 0;
  for (; end < text.length && end <= MAX_NAME; end++) {
    const k = text.charCodeAt(end) | 0x20;
    if (k < 0x61 || k > 0x7a) break;
  }
  if (end < 2 || end > MAX_NAME) return false;
  if (end < text.length && codeFlags(text.codePointAt(end) ?? 0) & F_LETTER) return false;
  if (!OPERATOR_NAMES.has(text.slice(0, end))) return false;
  for (let i = end; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    if (cp > 0xffff) i++;
    if (cp >= 0x1d400 && cp <= 0x1d7ff) continue;
    if (codeFlags(cp) & F_LETTER) return false;
  }
  return true;
}

const EDGE_PUNCT = /^[.,;:!?"'“”‘’]+|[.,;:!?"'“”‘’]+$/gu;
const ALNUM = /[\p{L}\p{N}]/u;

/**
 * A word of letters and digits (two letters or more, PROSE_LETTERS of its characters letters or
 * digits) whose mathematical characters, sentence punctuation aside, stand only at its ends or
 * between two letters on each side: they bracket words or join them, no operator of variables
 * (`<https://www.rfc-editor.org/info/rfc6749>.` in a reference, `text/plain;format=flowed`).
 */
function joinsWords(w: Word): boolean {
  // A letter of the Mathematical Alphanumeric Symbols is a variable wherever it stands, no sign
  // that brackets a word or joins two: Word sets `sin𝑥` as one word (word-eq1-calibri p5 (24),
  // `lim sin𝑥/𝑥 = 1`, whose numerator was a word of prose and stayed out of its display).
  if (w.text.includes(MATH_ALNUM_HIGH)) return false;
  const all = [...w.text].filter((c) => !isSpace(c));
  const letters = all.filter(isLetter).length;
  if (letters < 2 || all.filter(isAlnum).length < PROSE_LETTERS * all.length) return false;
  const core = [...w.text.replace(EDGE_PUNCT, "")];
  const letter = (k: number) => k >= 0 && k < core.length && isLetter(core[k]);
  let signs = 0;
  for (const [k, c] of core.entries()) {
    if (!isMathChar(c)) continue;
    signs++;
    if (k === 0 || k === core.length - 1) continue;
    if (!(letter(k - 1) && letter(k - 2) && letter(k + 1) && letter(k + 2))) return false;
  }
  return signs > 0 && core.length >= 3;
}

/**
 * What a word is by itself: its class, and whether it is one letter, which its neighbours make a
 * math token when they are of another face. Found once a word: the lines of a page are made again
 * on every cut of it, and `absorb`, `mathZones` and the stage B hook read the same words.
 */
interface OwnClass {
  readonly cls: TokenClass;
  readonly letter: boolean;
  /** A word that may be of Greek prose (`greekWord`), which its line weighs (`greekContext`). */
  readonly greek: GreekWord | null;
  /**
   * What the word is on a line of Greek prose, when its Greek letters are all that made it a
   * math token: they are letters of words there, not variables.
   */
  readonly inGreek?: OwnClass;
}
const ownClasses = new WeakMap<Word, OwnClass>();

/**
 * Of a word between its neighbours on the line (in x order). `greek` says whether the line is
 * Greek prose (`greekContext`), asked only of a word its Greek letters made a math token.
 */
function classOf(
  w: Word,
  prev: Word | undefined,
  next: Word | undefined,
  greek: () => boolean,
): TokenClass {
  let own = ownClass(w);
  if (own.inGreek && greek()) own = own.inGreek;
  return own.letter && setApart(w, prev, next) ? "math" : own.cls;
}

/**
 * Whether a line is Greek prose: among the words of Greek letters set in the line's main size
 * (`greekWord`, `mainSize`), one has a letter of prose (`GREEK_PROSE_LETTER`: an accent, or a
 * letter mathematics does not set), or two have `GREEK_WORD_LETTERS` letters or more. Greek letters there are letters of words, as Latin ones are; elsewhere they are
 * variables. A script, not a language: a Greek paper's display `α = β + γ` stays a formula, and
 * so do a token of four Greek letters (`αβγδ = εζ + η`) and a symbol with Greek indices
 * (`Γ^α_βγ`, whose scripts are not counted) on a line of mathematics; the recitals of a Greek
 * regulation are prose (the Greek EUR-Lex acts of the benchmark's wild PDFs).
 */
function greekContext(words: readonly Word[]): () => boolean {
  let greek: boolean | undefined;
  return () => {
    if (greek !== undefined) return greek;
    greek = false;
    let size = 0;
    let long = 0;
    for (const w of words) {
      const g = ownClass(w).greek;
      if (!g) continue;
      size ||= mainSize(words);
      if (Math.abs(g.size - size) > MAIN_SIZE_SLACK * size) continue;
      if (g.proseLetter || ++long >= 2) {
        greek = true;
        break;
      }
    }
    return greek;
  };
}

/** How far a word's size may be from its line's main size and still be of it: a share of it. */
const MAIN_SIZE_SLACK = 0.1;

/** The size most of a line's base glyphs are set in (scripts, primes and marks left out). */
function mainSize(words: readonly Word[]): number {
  const counts = new Map<number, number>();
  for (const w of words)
    for (const g of w.glyphs)
      if (!isScript(g) && !isPrime(g.c) && !isMark(g.c))
        counts.set(g.style.size, (counts.get(g.style.size) ?? 0) + 1);
  let main = 0;
  let most = 0;
  for (const [size, n] of counts)
    if (n > most || (n === most && size > main)) {
      main = size;
      most = n;
    }
  return main;
}

function ownClass(w: Word): OwnClass {
  let own = ownClasses.get(w);
  if (!own) {
    own = ownClassOf(w);
    ownClasses.set(w, own);
  }
  return own;
}

/**
 * Greek letters only prose writes. Those with a tonos or a dialytika, of the Greek block, and the
 * letters of Greek Extended: mathematics never sets an accent of these on a variable; the letters
 * with a vrachy or a macron (U+1FB0–1FB1, 1FB8–1FB9, 1FD0–1FD1, 1FD8–1FD9, 1FE0–1FE1,
 * 1FE8–1FE9) are left out, as NFC makes them of a variable with a bar or a breve (`ᾱ`). And the
 * letters drawn as Latin ones (Α Β Ε Ζ Η Ι Κ Μ Ν Ο Ρ Τ Υ Χ, ο): mathematics writes the Latin
 * letter, so they come from Greek words, as the headings of capitals that drop the tonos
 * (`ΠΑΡΑΡΤΗΜΑ`, `ΜΕΡΟΣ II` alone on their line).
 */
const GREEK_PROSE_LETTER =
  /[\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a5\u03a7\u03bf\u0386\u0388-\u038a\u038c\u038e-\u0390\u03aa-\u03b0\u03ca-\u03ce\u1f00-\u1faf\u1fb2-\u1fb7\u1fba-\u1fcf\u1fd2-\u1fd7\u1fda-\u1fdf\u1fe2-\u1fe7\u1fea-\u1fff]/u;
/**
 * Greek letters a word of prose holds at least, unaccented, on its base glyphs. The pure-Greek
 * words of the formulas of the benchmark's sets have two or three (`σν`, `ηζ`, `αβγ`); Greek
 * prose has words of every length, and its short ones are read by the line they stand on.
 */
export const GREEK_WORD_LETTERS = 4;

/** A word that may be of Greek prose: the size of its base glyphs, and a letter of prose. */
interface GreekWord {
  readonly size: number;
  readonly proseLetter: boolean;
}

/**
 * Whether a word may be of Greek prose (`greekContext` weighs it with its line): all its letters
 * Greek, no other mathematical character, and on its base glyphs (scripts, primes and marks left
 * out) two letters or more, with a letter of prose (`GREEK_PROSE_LETTER`) or
 * `GREEK_WORD_LETTERS` letters. Null when it is none.
 */
function greekWord(w: Word, letters: number, greek: number, otherMath: boolean): GreekWord | null {
  if (otherMath || letters < 2 || greek < letters) return null;
  let base = 0;
  let size = 0;
  for (const g of w.glyphs) {
    if (isScript(g) || isPrime(g.c) || isMark(g.c)) continue;
    size ||= g.style.size;
    for (const c of g.c) if (charFlags(c) & F_GREEK) base++;
  }
  if (base < 2) return null;
  const proseLetter = GREEK_PROSE_LETTER.test(w.text.normalize("NFC"));
  return proseLetter || base >= GREEK_WORD_LETTERS ? { size, proseLetter } : null;
}

function ownClassOf(w: Word): OwnClass {
  // One pass over the glyphs: the base ones (scripts, primes and marks left out), whether they
  // (or, without any, all glyphs) are monospaced, and a subscript.
  let count = 0;
  let first: Glyph | undefined;
  let baseMono = true;
  let allMono = true;
  let sub = false;
  for (const g of w.glyphs) {
    if (!g.mono) allMono = false;
    if (g.style.vert === "subscript") sub = true;
    if (isScript(g) || isPrime(g.c) || isMark(g.c)) continue;
    count++;
    first ??= g;
    if (!g.mono) baseMono = false;
  }
  // One pass over the text, by code point (ASCII from a table): a mathematical character, and
  // the letters among the characters, marks and spaces left out.
  const table = asciiFlags();
  const text = w.text;
  let math = false;
  let otherMath = false;
  let chars = 0;
  let letters = 0;
  let greek = 0;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    let f: number;
    if (k < 0x80) f = table[k];
    else {
      const cp = text.codePointAt(i) ?? k;
      if (cp > 0xffff) i++;
      f = charFlags(String.fromCodePoint(cp));
    }
    if (f & F_MATH) {
      math = true;
      if (!(f & F_GREEK)) otherMath = true;
    }
    if (f & (F_MARK | F_SPACE)) continue;
    chars++;
    if (f & F_LETTER) letters++;
    if (f & F_GREEK) greek++;
  }
  // An upright operator name is neutral, no word of prose: arxiv-2611.21759 p3 (7),
  // `max Tr(M_{a|x} M_{a′|x′}) ≤ max Tr(…) + 6τ − τ². (7)`, fills its column from the left edge
  // with its number unseparated, and would open with a word of prose (`LineInfo.sentence`).
  const prose =
    letters >= 2 &&
    letters >= PROSE_LETTERS * chars &&
    !(first && !first.style.italic && operatorWord(text));
  // A word of a monospaced font is never a math token (ABNF and code: RFC 9110 of the benchmark).
  const cls = prose ? "prose" : "neutral";
  const isGreek = greekWord(w, letters, greek, otherMath);
  if (count > 0 ? baseMono : allMono) return { cls, letter: false, greek: isGreek };
  const letter = oneLetter(first, count);
  if (sub || (math && !joinsWords(w))) {
    // Greek letters alone made it a math token: on a line of Greek prose it is what its letters
    // make it, as a Latin word is.
    const inGreek: OwnClass | undefined =
      !sub && !otherMath ? { cls, letter, greek: isGreek } : undefined;
    return { cls: "math", letter: false, greek: isGreek, ...(inGreek ? { inGreek } : {}) };
  }
  return { cls, letter, greek: isGreek };
}

/**
 * The classes of the words of one line, and its share. The words are taken in x order whatever
 * order they come in (invariant M8); the classes come back in the order given.
 */
export function lineMath(words: readonly Word[]): LineMath {
  const classes: TokenClass[] = new Array(words.length);
  // Words come in x order almost always: they are classed in place, and a list in x order is
  // made only for words that are not.
  let inOrder = true;
  for (let k = 1; k < words.length && inOrder; k++) inOrder = xOrder(words[k - 1], words[k]) <= 0;
  const greek = greekContext(words);
  if (inOrder)
    for (let k = 0; k < words.length; k++)
      classes[k] = classOf(words[k], words[k - 1], words[k + 1], greek);
  else {
    const order = words.map((w, i) => ({ w, i })).sort((a, b) => xOrder(a.w, b.w));
    for (let k = 0; k < order.length; k++)
      classes[order[k].i] = classOf(order[k].w, order[k - 1]?.w, order[k + 1]?.w, greek);
  }
  let tokens = 0;
  let prose = 0;
  for (const c of classes) {
    if (c === "math") tokens++;
    else if (c === "prose") prose++;
  }
  const share = tokens + prose > 0 ? tokens / (tokens + prose) : 0;
  return {
    classes,
    tokens,
    prose,
    share,
    formula: tokens > 0 && share >= MATH_LINE,
    satellite: words.length > 0 && tokens === 0 && prose === 0,
  };
}

/**
 * Whether a line is prose for certain before all its words are classed: read in x order, its
 * prose words outnumber its math tokens even if every word left were one, so it is no formula
 * line and no satellite, whatever the rest holds. A long line of prose is decided by about half
 * its words (the recitals of a regulation, each with its number at the left edge).
 * Words out of x order are read whole (`lineMath`).
 */
export function proseLine(words: readonly Word[]): boolean {
  for (let k = 1; k < words.length; k++)
    if (xOrder(words[k - 1], words[k]) > 0) {
      const m = lineMath(words);
      return !m.formula && m.prose > 0;
    }
  let tokens = 0;
  let prose = 0;
  const greek = greekContext(words);
  for (let k = 0; k < words.length; k++) {
    const c = classOf(words[k], words[k - 1], words[k + 1], greek);
    if (c === "math") tokens++;
    else if (c === "prose") prose++;
    const most = tokens + words.length - 1 - k;
    if (prose > 0 && most < MATH_LINE * (most + prose)) return true;
  }
  return false;
}

/**
 * Whether a line is a satellite (neutral words only), read in x order up to its first word that
 * is not neutral: a line of text is decided by its first word.
 */
export function neutralLine(words: readonly Word[]): boolean {
  // A word of prose or of mathematics by itself is no neutral word wherever it stands: on prose
  // the first word answers, before the order is read, for speed.
  for (const w of words) if (ownClass(w).cls !== "neutral") return false;
  for (let k = 1; k < words.length; k++)
    if (xOrder(words[k - 1], words[k]) > 0) return lineMath(words).satellite;
  // A word of Greek letters is no neutral word by itself (a math token, or prose in a monospaced
  // font) and answers above, so the Greek context (`greekContext`) changes nothing here.
  const greek = () => false;
  for (let k = 0; k < words.length; k++)
    if (classOf(words[k], words[k - 1], words[k + 1], greek) !== "neutral") return false;
  return words.length > 0;
}

const firstId = (w: Word) => w.glyphs[0]?.id ?? 0;
/** The order of two words along a line: by left edge, then by the stream. */
const xOrder = (a: Word, b: Word) => a.x0 - b.x0 || firstId(a) - firstId(b);

/** Whether the words of a line make a formula line. */
export function formulaLine(words: readonly Word[]): boolean {
  return lineMath(words).formula;
}

/**
 * `lineMath` of a region line's words, found once a line: `absorb`, `mathZones` and the stage B
 * hook ask for the same lines.
 */
const ofLine = new WeakMap<RegionLine, LineMath>();
export function lineMathOf(line: RegionLine): LineMath {
  let m = ofLine.get(line);
  if (!m) {
    m = lineMath(line.words);
    ofLine.set(line, m);
  }
  return m;
}

/* ------------------------------------------------------------------ *
 * Walking a tree
 * ------------------------------------------------------------------ */

/** The child nodes of a node, in reading order. */
export function childNodes(n: MathNode): MathNode[] {
  switch (n.t) {
    case "run":
      return [];
    case "row":
      return [...n.items];
    case "script":
      return [n.base, ...(n.sub ? [n.sub] : []), ...(n.sup ? [n.sup] : [])];
    case "frac":
      return [n.num, n.den];
    case "root":
      return [...(n.index ? [n.index] : []), n.body];
    case "nary":
      return [n.lower, n.upper, n.body].filter((c): c is MathNode => c !== null);
    case "fence":
      return [n.body];
    case "grid":
      return n.rows.flat();
    case "accent":
      return [n.base];
  }
}

/** The words of a node's own sign: none for a run, a row, a script, a fraction or a grid. */
export function signOf(n: MathNode): readonly Word[] {
  return "sign" in n ? n.sign : [];
}

/** The leaves of a tree, in reading order. */
export function leavesOf(n: MathNode): Array<MathNode & { t: "run" }> {
  if (n.t === "run") return [n];
  return childNodes(n).flatMap(leavesOf);
}

/** Most keys a `Memo` holds before it starts again (work bound: no output depends on it). */
export const MEMO_KEPT = 4096;

/**
 * Values found once a key, for keys read again soon after they are made (the nodes of a tree as
 * it is built and written): a map emptied when it holds MEMO_KEPT keys. A value is a function of
 * its key alone, found again the same when it was let go. A WeakMap over the keys of a whole
 * document cost more to write than the values it saved. Every memo is emptied when a conversion
 * ends (`forgetFormulas`): its keys are that conversion's nodes, never asked for again.
 */
export class Memo<K, V> {
  /** Every memo made, for `forgetFormulas`. */
  static readonly all = new Set<Memo<unknown, unknown>>();
  private readonly kept = new Map<K, V>();
  constructor() {
    Memo.all.add(this as Memo<unknown, unknown>);
  }
  get(key: K): V | undefined {
    return this.kept.get(key);
  }
  set(key: K, value: V): void {
    if (this.kept.size >= MEMO_KEPT) this.kept.clear();
    this.kept.set(key, value);
  }
  get size(): number {
    return this.kept.size;
  }
  clear(): void {
    this.kept.clear();
  }
}

/**
 * Lets go of the values every `Memo` holds: the nodes of a document's formulas, and through them
 * its glyphs, are not kept after its conversion. A value is found again the same when asked for.
 */
export function forgetFormulas(): void {
  for (const memo of Memo.all) memo.clear();
}

/**
 * Every glyph of a tree: of its leaves and of its signs. Found once a node (a tree is read only,
 * and the parser and the writers ask for the glyphs of the same nodes again and again).
 */
const glyphsMemo = new Memo<MathNode, readonly Glyph[]>();
export function glyphsOf(n: MathNode): readonly Glyph[] {
  let out = glyphsMemo.get(n);
  if (!out) {
    const all: Glyph[] = [];
    pushGlyphs(n, all);
    out = all;
    glyphsMemo.set(n, out);
  }
  return out;
}

/** The glyphs of a tree pushed to `out` in `glyphsOf`'s order: its signs', then its children's. */
function pushGlyphs(n: MathNode, out: Glyph[]): void {
  if (n.t === "run") {
    for (const w of n.words) for (const g of w.glyphs) out.push(g);
    return;
  }
  for (const w of signOf(n)) for (const g of w.glyphs) out.push(g);
  for (const c of childNodes(n)) {
    const known = glyphsMemo.get(c);
    if (known) for (const g of known) out.push(g);
    else pushGlyphs(c, out);
  }
}

/** The box of a glyph: its advance, and the ink of text of its size about its baseline. */
export function glyphBox(g: Glyph): Box {
  return {
    x0: g.x,
    x1: g.x + g.w,
    y0: textTop(g.y, g.style.size),
    y1: textBottom(g.y, g.style.size, SEG_DESCENT_EM),
  };
}

/** A tall delimiter of a formula's lines: its glyph and its ink. */
export interface TallDelimiter {
  g: Glyph;
  ink: InkBox;
}

/**
 * The tall delimiters of lines: glyphs of `OPENS` or `CLOSES` whose ink is
 * known and taller than a line of their size, as the parser reads them (one glyph of an extension
 * font, TeX's `\big(` up to `\Bigg(`).
 */
export function tallDelimiters(
  lines: readonly RegionLine[],
  inks: ReadonlyMap<number, InkBox>,
): TallDelimiter[] {
  const out: TallDelimiter[] = [];
  for (const l of lines)
    for (const w of l.words)
      for (const g of w.glyphs) {
        if (!OPENS.has(g.c) && !CLOSES.has(g.c)) continue;
        const ink = inks.get(g.id);
        const b = glyphBox(g);
        if (ink && ink.bottom - ink.top > b.y1 - b.y0) out.push({ g, ink });
      }
  return out;
}

/**
 * Whether a fence of `tall` holds a line: an opener left of it or a closer right of it (within
 * tolX of the line's `em`) whose ink holds its height. A fence holds what lies on its height.
 */
export function fenceHolds(tall: readonly TallDelimiter[], line: Box, em: number): boolean {
  const tol = TOL_X_EM * em;
  return tall.some(
    ({ g, ink }) =>
      ink.top <= line.y0 &&
      ink.bottom >= line.y1 &&
      (OPENS.has(g.c) ? g.x + g.w <= line.x0 + tol : g.x >= line.x1 - tol),
  );
}

/** The box of a tree: of all its glyphs. */
export function nodeBox(n: MathNode): Box {
  const { x0, y0, x1, y1 } = summaryOf(n);
  return { x0, y0, x1, y1 };
}

/**
 * What a tree's glyphs come to: their box, how many there are, whether every one is raised or
 * lowered (`Style.vert`), the largest size among them (0 for none), the lowest and the highest
 * baseline of its leaves' glyphs (`top`, `bottom`; signs left out), and the glyphs nearest its
 * left and right edges as `edgeGlyph` finds them (`left`, `right`; null for none). `odd`: a
 * glyph's left or right edge is no number, and the edges are found glyph by glyph.
 */
export interface NodeGlyphs extends Box {
  count: number;
  allVert: boolean;
  size: number;
  top: number;
  bottom: number;
  left: Glyph | null;
  right: Glyph | null;
  odd: boolean;
}

/**
 * `NodeGlyphs` of a tree, found once a node from its own signs or words and its children's (a
 * tree is read only). The least and the greatest of the glyphs' values are the same however the
 * glyphs are grouped, and so is the first glyph (in `glyphsOf`'s order) at the least or the
 * greatest edge when every edge is a number.
 */
const summaries = new Memo<MathNode, NodeGlyphs>();
export function summaryOf(n: MathNode): NodeGlyphs {
  let s = summaries.get(n);
  if (s) return s;
  s = {
    x0: Number.POSITIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
    count: 0,
    allVert: true,
    size: 0,
    top: Number.POSITIVE_INFINITY,
    bottom: Number.NEGATIVE_INFINITY,
    left: null,
    right: null,
    odd: false,
  };
  if (n.t === "run")
    for (const w of n.words)
      for (const g of w.glyphs) {
        addGlyph(s, g);
        s.top = Math.min(s.top, g.y);
        s.bottom = Math.max(s.bottom, g.y);
      }
  else {
    for (const w of signOf(n)) for (const g of w.glyphs) addGlyph(s, g);
    for (const c of childNodes(n)) {
      const k = summaryOf(c);
      s.x0 = Math.min(s.x0, k.x0);
      s.y0 = Math.min(s.y0, k.y0);
      s.x1 = Math.max(s.x1, k.x1);
      s.y1 = Math.max(s.y1, k.y1);
      s.count += k.count;
      if (!k.allVert) s.allVert = false;
      s.size = Math.max(s.size, k.size);
      s.top = Math.min(s.top, k.top);
      s.bottom = Math.max(s.bottom, k.bottom);
      if (k.odd) s.odd = true;
      if (k.left && (!s.left || k.left.x < s.left.x)) s.left = k.left;
      if (k.right && (!s.right || k.right.x + k.right.w > s.right.x + s.right.w)) s.right = k.right;
    }
  }
  summaries.set(n, s);
  return s;
}

function addGlyph(s: NodeGlyphs, g: Glyph): void {
  const b = glyphBox(g);
  s.x0 = Math.min(s.x0, b.x0);
  s.y0 = Math.min(s.y0, b.y0);
  s.x1 = Math.max(s.x1, b.x1);
  s.y1 = Math.max(s.y1, b.y1);
  s.count++;
  if (g.style.vert === "") s.allVert = false;
  s.size = Math.max(s.size, g.style.size);
  if (Number.isNaN(g.x) || Number.isNaN(g.x + g.w)) s.odd = true;
  if (!s.left || g.x < s.left.x) s.left = g;
  if (!s.right || g.x + g.w > s.right.x + s.right.w) s.right = g;
}

/**
 * The glyph of a tree nearest its left or right edge: the first in `glyphsOf`'s order whose left
 * edge is the least, or whose right edge is the greatest; null for none.
 */
export function edgeGlyph(n: MathNode, side: "left" | "right"): Glyph | null {
  const s = summaryOf(n);
  if (!s.odd) return side === "left" ? s.left : s.right;
  let best: Glyph | null = null;
  for (const g of glyphsOf(n))
    if (!best || (side === "left" ? g.x < best.x : g.x + g.w > best.x + best.w)) best = g;
  return best;
}
