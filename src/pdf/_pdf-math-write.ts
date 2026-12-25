/**
 * The two writers of a formula's tree: its linear text, in the notation `_docx-read.ts` reads Word
 * equations in (`_math-linear.ts`, one function per structure for both), and Office Math (OMML)
 * as the content of an `m:oMath` element.
 *
 * OMML follows the schema (ECMA-376 `shared-math.xsd`) and what Word and LibreOffice need:
 *
 * - children in the order of the schema, properties first;
 * - a visible argument with nothing in it holds U+200B (Word draws a dashed box for an empty
 *   one); a hidden one (`m:degHide`, `m:subHide`, `m:supHide`) stays empty;
 * - `m:limLoc` is always written: its default depends on the document's `m:mathPr`;
 * - an upright letter or function name is `m:sty p` (the math font, math spacing), a word of
 *   text `m:nor` (normal text);
 * - LibreOffice reads `m:nary` for the integrals, sum, product and coproduct only and drops the
 *   others' operator: those are written as `m:limLow`/`m:limUpp` around the operator in the name
 *   of an `m:func`, the operand its argument, which Word draws the same way;
 * - a matrix's rows all have as many cells as its widest, and its column groups count them all.
 *
 * The rules for matrices (rows padded to the widest, `m:mcs` groups with `m:count`) and the
 * properties Word assumes (`m:barPr` `bot`, `m:accPr` U+0302) follow quirekit's
 * `@quirekit/math-omml` (MIT; THIRD_PARTY_NOTICES.md): its rules, written anew for `MathNode`;
 * none of its code is copied.
 *
 * Spaces: the linear text keeps the PDF's word spaces (the words of a run joined by a space,
 * two items of a row by a space where the white between them is a word space, as `buildWords`
 * judges it: SPACE_SHARE of the font's space). Word spaces an equation by itself, so a run of
 * mathematics is written without them; a run of text (`m:nor`) keeps them.
 */

import {
  EMPTY_ARG,
  linearAccent,
  linearFence,
  linearFrac,
  linearGrid,
  linearNary,
  linearRoot,
  linearRun,
  linearScript,
} from "./_math-linear.js";
import {
  type MathAtom,
  type MathNode,
  Memo,
  OPERATOR_NAMES,
  childNodes,
  edgeGlyph,
  glyphsOf,
  leavesOf,
  nodeBox,
} from "./_pdf-math.js";
import type { Glyph, TextStyle, Word } from "./_pdf-page.js";
import { SHIFT_MIN_EM } from "./_pdf-scripts.js";
import { FALLBACK_SPACE_EM, SPACE_SHARE } from "./_pdf-words.js";
import { type XmlNode, child, parseXml, textOf } from "./_xml.js";

/* ------------------------------------------------------------------ *
 * Linear text
 * ------------------------------------------------------------------ */

/**
 * The words of a run, a space between two. Words of one line are cut where the page has a space;
 * two of different lines are apart only where the page has white (SPACE_SHARE of the larger
 * space, as `spaced` between items): a script's glyph on a line of its own is a word of its own,
 * `)` of `r^{(x)}` 0.26 pt after `x` (arxiv-2611.21759 p2 (2)). The equation
 * (`runOmml`) writes no space there either.
 */
const runText = (words: readonly Word[]) => {
  let out = "";
  for (const [k, w] of words.entries()) {
    const prev = words[k - 1];
    if (prev) {
      const l = prev.glyphs[prev.glyphs.length - 1];
      const r = w.glyphs[0];
      const apart =
        prev.y === w.y || !l || !r || w.x0 - prev.x1 >= SPACE_SHARE * Math.max(l.sw, r.sw);
      if (apart) out += " ";
    }
    out += w.text;
  }
  return out;
};

/** The glyph of a node nearest its left or right edge. */
const edge = edgeGlyph;

/**
 * TeX's thin space, `\,` (3 mu: 1/6 em), less a margin for the rounding of the positions: the
 * white that sets a differential apart from the operand before it (`\sin x\,dx`). Word space is
 * SPACE_SHARE of the font's space, more than this.
 */
export const THIN_SPACE_EM = 0.15;

/** Whether `b` stands a thin space (THIN_SPACE_EM of its size) or more after `a`. */
const thinApart = (a: Glyph, b: Glyph): boolean =>
  b.x - (a.x + a.w) >= THIN_SPACE_EM * b.style.size;

/** Whether the white between two items of a row is a word space (SPACE_SHARE of the space). */
export function spaced(a: MathNode, b: MathNode): boolean {
  const l = edge(a, "right");
  const r = edge(b, "left");
  if (!l || !r) return false;
  const gap = nodeBox(b).x0 - nodeBox(a).x1;
  return gap >= SPACE_SHARE * Math.max(l.sw, r.sw);
}

/** Whether the white between two items of a row is a thin space or more (THIN_SPACE_EM). */
function itemsThinApart(a: MathNode, b: MathNode): boolean {
  const r = edge(b, "left");
  if (!r || !edge(a, "right")) return false;
  return nodeBox(b).x0 - nodeBox(a).x1 >= THIN_SPACE_EM * r.style.size;
}

/** The formula as one line of text (`_math-linear.ts`). */
export function linearText(n: MathNode): string {
  switch (n.t) {
    case "run":
      return linearRun(runText(n.words));
    case "row": {
      let out = "";
      for (const [k, item] of n.items.entries())
        out += (k > 0 && spaced(n.items[k - 1], item) ? " " : "") + linearText(item);
      return out;
    }
    case "script":
      return linearScript(
        linearText(n.base),
        n.sub ? linearText(n.sub) : "",
        n.sup ? linearText(n.sup) : "",
      );
    case "frac":
      return linearFrac(linearText(n.num), linearText(n.den), n.bar);
    case "root":
      return linearRoot(linearText(n.body), n.index ? linearText(n.index) : "");
    case "nary":
      return linearNary(
        n.op,
        n.lower ? linearText(n.lower) : "",
        n.upper ? linearText(n.upper) : "",
        n.body ? linearText(n.body) : "",
      );
    case "fence":
      return linearFence(n.open, n.close, [linearText(n.body)]);
    case "grid":
      return linearGrid(n.rows.map((r) => r.map(linearText)));
    case "accent":
      return linearAccent(linearText(n.base), n.mark);
  }
}

/** A stretch of text of one style, as a formula is written in a paragraph without OMML. */
export interface StyledText {
  text: string;
  style: TextStyle;
}

/** A glyph's style as linear text carries it: the structure is in the notation, not the style. */
const flat = (s: TextStyle): TextStyle =>
  s.vert === "" && !s.underline && !s.strike
    ? s
    : { ...s, vert: "", underline: false, strike: false };

/**
 * What a formula set in a line (`Word.atom`) is written as without OMML: the linear text of
 * its tree, each character in the style of the glyph it comes from (the notation's in the style
 * before it); without a tree, or with one that sets two numbers apart (`numbersApart`: its linear
 * text would be no formula either), its lines one after another, top down, each glyph as it was.
 */
export function atomRuns(atom: MathAtom): StyledText[] {
  const out: StyledText[] = [];
  const push = (text: string, style: TextStyle) => {
    const last = out[out.length - 1];
    if (last && last.style === style) last.text += text;
    else out.push({ text, style });
  };
  const first = atom.words[0]?.glyphs[0]?.style;
  if (!first) return out;
  if (atom.node && numbersApart(atom.node).length === 0) {
    const queue = new Map<string, Glyph[]>();
    for (const g of [...glyphsOf(atom.node)].sort((a, b) => a.x - b.x)) {
      const list = queue.get(g.c);
      if (list) list.push(g);
      else queue.set(g.c, [g]);
    }
    let style = flat(first);
    // The words beside it in its line give the spaces around it.
    const text = linearText(atom.node).trim();
    // A glyph's text may be more than one code point ("ﬁ", a letter and its mark).
    for (let i = 0; i < text.length; ) {
      let took = false;
      for (const [c, list] of queue) {
        if (list.length === 0 || !text.startsWith(c, i)) continue;
        style = flat((list.shift() as Glyph).style);
        push(c, style);
        i += c.length;
        took = true;
        break;
      }
      if (took) continue;
      const c = String.fromCodePoint(text.codePointAt(i) ?? 32);
      push(c, style);
      i += c.length;
    }
    return out;
  }
  let style = first;
  for (const [k, line] of atom.lines.entries())
    for (const [j, w] of line.entries()) {
      if (k > 0 || j > 0) push(" ", flat(style));
      for (const g of w.glyphs) {
        style = g.style;
        push(g.c, style);
      }
    }
  return out;
}

/* ------------------------------------------------------------------ *
 * OMML
 * ------------------------------------------------------------------ */

/** The operators LibreOffice reads as `m:nary`: integrals, sum, product, coproduct. */
const NARY_LO = new Set(["∫", "∬", "∭", "∮", "∯", "∰", "∑", "∏", "∐"]);

/** The combining mark of an overline: `m:bar` over its base. */
const OVERLINE = "̅";

const esc = (s: string) =>
  /[&<>"]/.test(s)
    ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    : s;

const FONT = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';

/** A run of math text; `sty` an `m:sty` value, `nor` normal text. */
function mr(text: string, o: { sty?: "p"; nor?: boolean } = {}): string {
  const pr = o.nor
    ? "<m:rPr><m:nor/></m:rPr>"
    : o.sty
      ? `<m:rPr><m:sty m:val="${o.sty}"/></m:rPr>`
      : "";
  return `<m:r>${pr}${FONT}<m:t xml:space="preserve">${esc(text)}</m:t></m:r>`;
}

/** An argument: its content, or U+200B when it is visible and empty. */
const arg = (name: string, content: string) => `<m:${name}>${content || mr(EMPTY_ARG)}</m:${name}>`;

/** An argument that is hidden when empty. */
const hiddenArg = (name: string, content: string) =>
  content ? `<m:${name}>${content}</m:${name}>` : `<m:${name}/>`;

const LETTER = /\p{L}/u;

/**
 * A letter a word of text is made of: no Greek (a product of Greek variables is set upright in
 * many fonts) and no Mathematical Alphanumeric Symbol (its style is in its code: a variable).
 */
const isProseLetter = (c: string): boolean => {
  if (!LETTER.test(c)) return false;
  const code = c.codePointAt(0) ?? 0;
  return !(
    (code >= 0x370 && code <= 0x3ff) ||
    (code >= 0x1f00 && code <= 0x1fff) ||
    (code >= 0x1d400 && code <= 0x1d7ff)
  );
};

/**
 * A piece of a run: a word of text (`prose`, `m:nor`) or mathematics; `gap`: a word space before;
 * `thin`: no word space but a thin space or more (THIN_SPACE_EM) before, within a word.
 */
interface Piece {
  readonly text: string;
  readonly prose: boolean;
  readonly gap: boolean;
  readonly thin?: true;
  /** An operator name (`OPERATOR_NAMES`): mathematics, upright, a piece of its own. */
  readonly name?: true;
}

/**
 * The fonts of a formula's variables: of its italic words of one letter, and of its Mathematical
 * Alphanumeric Symbols. An italic word in another font is text set in italic (a theorem's
 * statement, arxiv-2611.24756), not a product of variables. Set while a tree is written.
 */
let VARIABLE_FONTS: ReadonlySet<string> | null = null;

function variableFonts(n: MathNode): Set<string> {
  const out = new Set<string>();
  for (const leaf of leavesOf(n))
    for (const w of leaf.words) {
      const letters = w.glyphs.filter((g) => LETTER.test(g.c));
      for (const g of letters)
        if ((letters.length === 1 && g.style.italic) || !isProseLetter(g.c)) out.add(g.style.font);
    }
  return out;
}

/**
 * `f` of `n` with the fonts of its variables known (`VARIABLE_FONTS`). Entered again inside
 * another tree's call, it keeps the outer tree's fonts: what `f` gives then depends on the tree it
 * is called in, and a cache of it per node (`equationOmml`) would keep that answer for every
 * caller. Nothing enters it twice today.
 */
function withFonts<T>(n: MathNode, f: () => T): T {
  if (VARIABLE_FONTS) return f();
  VARIABLE_FONTS = variableFonts(n);
  try {
    return f();
  } finally {
    VARIABLE_FONTS = null;
  }
}

/** Signs a word of text holds between and after its letters ("satisfies,", "don't"). */
const PROSE_SIGNS = new Set([",", ".", ";", ":", "!", "?", "'", "’", "-"]);

/**
 * The pieces of a run, word by word. In a word, two letters
 * of text or more in a row (`isProseLetter`), with the signs of text between and after them, are
 * text when the word's letters of text are upright and they are no operator name; the rest of
 * the word is mathematics ("𝐻,and𝑓∈": "𝐻," "and" "𝑓∈"). An upright operator name is one piece
 * of mathematics (`name`). Words of a page stand apart by a word space; the pieces of one word do
 * not.
 */
function piecesOf(n: MathNode & { t: "run" }): readonly Piece[] {
  const known = PIECES_OF.get(n);
  if (known && known.fonts === VARIABLE_FONTS) return known.pieces;
  const pieces = piecesNow(n);
  PIECES_OF.set(n, { fonts: VARIABLE_FONTS, pieces });
  return pieces;
}

/**
 * The pieces of each run read, with the fonts of the variables they were read with: the writers
 * of a tree ask for the pieces of its runs again and again.
 */
const PIECES_OF = new Memo<
  MathNode,
  { fonts: ReadonlySet<string> | null; pieces: readonly Piece[] }
>();

function piecesNow(n: MathNode & { t: "run" }): Piece[] {
  const out: Piece[] = [];
  const push = (text: string, prose: boolean, gap: boolean, thin = false) => {
    const last = out[out.length - 1];
    if (last && last.prose === prose && !gap && !thin && !last.name)
      out[out.length - 1] = { ...last, text: last.text + text };
    else out.push(thin ? { text, prose, gap, thin } : { text, prose, gap });
  };
  for (const [k, w] of n.words.entries()) {
    const chars = [...w.text];
    // A glyph of a variable: an italic letter of text in a font a variable of the formula is in.
    const variable = (g: Glyph) =>
      g.style.italic && isProseLetter(g.c) && (VARIABLE_FONTS?.has(g.style.font) ?? true);
    // The glyph of each character when the word is its glyphs' characters, else none: the word
    // is then judged whole.
    const glyphAt = w.glyphs.map((g) => g.c).join("") === w.text ? w.glyphs : null;
    const wholeUpright = !w.glyphs.some(variable);
    const upright = (from: number, to: number) =>
      glyphAt ? !glyphAt.slice(from, to).some(variable) : wholeUpright;
    let gap = k > 0;
    let at = 0;
    while (at < chars.length) {
      // A stretch of text: letters of text, signs of text inside or after it.
      let end = at;
      let letters = 0;
      let stretchEnd = at;
      while (end < chars.length) {
        if (isProseLetter(chars[end])) {
          letters++;
          end++;
          stretchEnd = end;
        } else if (PROSE_SIGNS.has(chars[end]) && letters > 0) end++;
        else break;
      }
      // Signs after the last letter go with it only up to the next letter that is no text.
      const sign = chars.slice(stretchEnd, end).join("");
      const core = chars.slice(at, stretchEnd).join("");
      // An italic word of three letters or more standing apart is text whatever its font: in a
      // PDF made with Word the variables and the italic text are one font (arxiv-2611.23934,
      // "for k = 1, 2, 3"); a product of variables is no word of its own, and indices
      // (`C^{ab}_{cd}`) are no text.
      const alone =
        letters >= 3 &&
        !(glyphAt ? glyphAt.slice(at, stretchEnd) : w.glyphs).some((g) => g.style.vert !== "") &&
        chars.slice(0, at).every((c) => !LETTER.test(c)) &&
        chars.slice(end).every((c) => !LETTER.test(c));
      const letterPair = letters >= 2 && /\p{L}\p{L}/u.test(core);
      const named = letterPair && OPERATOR_NAMES.has(core.replace(/\P{L}+$/u, ""));
      // A name set upright and a variable set italic after it with no space of the font between
      // them are one word (TeX's `\sin x`, `sinx`): the name is a piece of its own. A letter set
      // upright before it makes it part of a longer word.
      const head =
        named || !glyphAt || (at > 0 && LETTER.test(chars[at - 1]) && upright(at - 1, at))
          ? 0
          : nameHead(chars, at, stretchEnd, upright);
      const prose = (upright(at, stretchEnd) || alone) && letterPair && !named && head === 0;
      if (prose) {
        push(core + sign, true, gap);
        at = end;
      } else if (named && upright(at, stretchEnd)) {
        // An operator name is mathematics whole: read a letter at a time, its letters after the
        // first were a word of text (`cos` as `c` + `os`, `log` as `l` + `og`), and three such
        // made a formula text (nasa-20240015613 p17 (7), `𝑅(𝜓) = (cos 𝜓, sin 𝜓; − sin 𝜓, cos 𝜓)`;
        // nist-tn2383 p10 (7), `exp(−πR_A/R_xx) + exp(−πR_B/R_xx) = 1`).
        out.push({ text: core, prose: false, gap, name: true });
        at = stretchEnd;
      } else if (head > 0) {
        out.push({ text: chars.slice(at, at + head).join(""), prose: false, gap, name: true });
        at += head;
      } else {
        // A glyph of mathematics a thin space or more after the one before it opens a piece:
        // TeX's `\,` before a differential is white within a word (`sin𝑥 𝑑𝑥`).
        const thin =
          at > 0 &&
          glyphAt !== null &&
          glyphAt.length === chars.length &&
          thinApart(glyphAt[at - 1], glyphAt[at]);
        push(chars[at], false, gap, thin);
        at++;
      }
      gap = false;
    }
  }
  return out;
}

/**
 * The length of the operator name (`OPERATOR_NAMES`, the longest, at most six letters) that opens `chars` at `at`
 * within a stretch of letters ending at `end`, set upright and followed by a letter that is not:
 * 0 for none.
 */
function nameHead(
  chars: readonly string[],
  at: number,
  end: number,
  upright: (from: number, to: number) => boolean,
): number {
  for (let k = Math.min(6, end - at - 1); k >= 2; k--)
    if (
      OPERATOR_NAMES.has(chars.slice(at, at + k).join("")) &&
      upright(at, at + k) &&
      !upright(at + k, at + k + 1)
    )
      return k;
  return 0;
}

/**
 * Words of text and their characters in a tree, and the characters of its mathematics. A name
 * (all capitals, "RMSE") and a word in an index or a limit ("lim" of `M_lim`, "test" of
 * `z_test`) are the formula's, not text (arxiv-2611.23459, arxiv-2611.16444).
 */
export function proseOf(n: MathNode): { words: number; prose: number; math: number } {
  return withFonts(n, () => {
    const out = { words: 0, prose: 0, math: 0 };
    proseCount(n, false, out, false);
    return out;
  });
}

/** Whether a character can open an operand: no relation, punctuation or closing delimiter. */
const OPERAND_START = /^[\p{L}\p{N}([{|‖⟨⌈⌊√∑∏∫∂∇∞+\-−±]/u;

/** Whether a node opens with an operand (`OPERAND_START`): what an operator name applies to. */
function startsOperand(n: MathNode): boolean {
  if (n.t === "run") return OPERAND_START.test(n.words[0]?.text ?? "");
  if (n.t === "row") return n.items.length > 0 && startsOperand(n.items[0]);
  if (n.t === "script" || n.t === "accent") return startsOperand(n.base);
  return true;
}

/**
 * `operandAfter`: whether an operand follows `n` in its row (at the end of a row, whether one
 * follows the row; none follows the formula). An operator name followed by none is a word: before
 * a relation, a comma, a closing delimiter or the end of the formula it is a unit or a label
 * (arxiv-2611.16444 p2, a row of Table 1, `∼ 1900 deg² ∼ 20 deg² ∼ 10 deg²`), not a function.
 * The base of a script asks the script's place in its row; names in scripts are not counted.
 */
function proseCount(
  n: MathNode,
  inScript: boolean,
  out: { words: number; prose: number; math: number },
  operandAfter = true,
): void {
  if (n.t === "run") {
    const pieces = piecesOf(n);
    for (const [k, p] of pieces.entries()) {
      let length = 0;
      let letters = "";
      for (const c of p.text) {
        if (c.trim() !== "") length++;
        if (LETTER.test(c)) letters += c;
      }
      const word =
        p.name === true &&
        !(k + 1 < pieces.length ? OPERAND_START.test(pieces[k + 1].text) : operandAfter);
      if ((p.prose || word) && !inScript && letters !== letters.toUpperCase()) {
        out.words++;
        out.prose += length;
      } else out.math += length;
    }
    return;
  }
  if (n.t === "row") {
    for (const [k, c] of n.items.entries())
      proseCount(
        c,
        inScript,
        out,
        k + 1 < n.items.length ? startsOperand(n.items[k + 1]) : operandAfter,
      );
    return;
  }
  if (n.t === "script") {
    proseCount(n.base, inScript, out, operandAfter);
    if (n.sub) proseCount(n.sub, true, out);
    if (n.sup) proseCount(n.sup, true, out);
    return;
  }
  if (n.t === "nary") {
    if (n.lower) proseCount(n.lower, true, out);
    if (n.upper) proseCount(n.upper, true, out);
    if (n.body) proseCount(n.body, inScript, out);
    return;
  }
  for (const c of childNodes(n)) proseCount(c, inScript, out);
}

/**
 * Whether a tree is mostly text: three words of text or
 * more, or more characters of text than of mathematics. Such a formula is written as text: an
 * equation object would make prose of a sentence a formula's.
 */
export function mostlyProse(n: MathNode): boolean {
  const { words, prose, math } = proseOf(n);
  return words >= 3 || prose > math;
}

/**
 * A run in OMML: its words of text one `m:nor` run with the PDF's word spaces, on both sides of
 * them too; its mathematics without spaces (Word spaces it), upright (`m:sty p`) when no letter
 * of the run is italic; an operator name with its operand a function (`unitsOmml`).
 */
function runOmml(n: MathNode & { t: "run" }, spaceBefore: boolean, spaceAfter: boolean): string {
  return unitsOmml(unitsOf([n], spaceBefore, spaceAfter));
}

/** Pieces of one run in OMML (`runOmml`): a whole run, or the part of one around a function. */
function piecesOmml(
  pieces: readonly Piece[],
  upright: boolean,
  spaceBefore: boolean,
  spaceAfter: boolean,
): string {
  const out: string[] = [];
  let math = "";
  const flush = () => {
    // Mathematics of empty arguments only (U+200B) is no run: the argument holding it is
    // filled by `arg`, and no run is written empty (M7 by construction).
    const text = linearRun(math);
    if (text) out.push(mr(text, upright ? { sty: "p" } : {}));
    math = "";
  };
  let k = 0;
  while (k < pieces.length) {
    const p = pieces[k];
    if (p.prose) {
      flush();
      let text = p.text;
      let j = k + 1;
      for (; j < pieces.length && pieces[j].prose; j++)
        text += (pieces[j].gap ? " " : "") + pieces[j].text;
      const lead = k === 0 ? spaceBefore : p.gap;
      const trail = j === pieces.length ? spaceAfter : pieces[j].gap;
      out.push(mr(`${lead ? " " : ""}${text}${trail ? " " : ""}`, { nor: true }));
      k = j;
      continue;
    }
    // An operator name with no operand keeps the space after it: mathematics is otherwise
    // joined, and `cos𝜓` in one upright run would read as one name.
    math += (k > 0 && p.gap && pieces[k - 1].name === true ? " " : "") + p.text;
    k++;
  }
  flush();
  return out.join("");
}

/**
 * A part of a row as it is written: a piece of a run (`run` the run's index, `upright` its
 * style), or a node other than a run, whole. `before` and `after`: a word space of the PDF on
 * that side.
 */
type Unit =
  | {
      readonly kind: "piece";
      readonly piece: Piece;
      readonly run: number;
      readonly upright: boolean;
      readonly before: boolean;
      readonly after: boolean;
      /** A thin space or more before it, no word space (THIN_SPACE_EM). */
      readonly thin: boolean;
    }
  | {
      readonly kind: "node";
      readonly node: MathNode;
      readonly before: boolean;
      readonly thin: boolean;
    };

/** The units of a row's items (`Unit`), the spaces before and after the row given. */
function unitsOf(items: readonly MathNode[], spaceBefore = false, spaceAfter = false): Unit[] {
  const out: Unit[] = [];
  for (const [k, item] of items.entries()) {
    const before = k > 0 ? spaced(items[k - 1], item) : spaceBefore;
    const after = k < items.length - 1 ? spaced(item, items[k + 1]) : spaceAfter;
    const thin = k > 0 && !before && itemsThinApart(items[k - 1], item);
    if (item.t !== "run") {
      out.push({ kind: "node", node: item, before, thin });
      continue;
    }
    const pieces = piecesOf(item);
    for (const [j, piece] of pieces.entries())
      out.push({
        kind: "piece",
        piece,
        run: k,
        upright: item.upright,
        before: j === 0 ? before : piece.gap,
        after: j === pieces.length - 1 ? after : pieces[j + 1].gap,
        thin: j === 0 ? thin : piece.thin === true,
      });
  }
  return out;
}

/**
 * A function: an operator name applied to its operand, as Word writes one (word-eq1-calibri's
 * source: (24) `sin𝑥`, `m:fName` the upright `sin`, `m:e` the `𝑥`; (26) `sin²𝜃`, the name in
 * an `m:sSup`; (27) `log₂(𝑥𝑦)`, the name in an `m:sSub`). Word sets the space between a
 * function's name and its operand itself.
 */
const funcOmml = (name: string, operand: string) =>
  `<m:func>${arg("fName", name)}${arg("e", operand)}</m:func>`;

const nameOmml = (text: string) => mr(text, { sty: "p" });

/** The OMML of the name a unit is, alone or with its scripts (`log₂`, `sin²`); null for none. */
function unitName(u: Unit): string | null {
  if (u.kind === "piece") return u.piece.name ? nameOmml(u.piece.text) : null;
  if (u.node.t !== "script") return null;
  const name = nameOf(u.node.base);
  return name === null ? null : scriptOmml(u.node, nameOmml(name));
}

/** The operator name a node is, alone: a run of one piece, that name (`OPERATOR_NAMES`). */
function nameOf(n: MathNode): string | null {
  if (n.t !== "run") return null;
  const pieces = piecesOf(n);
  return pieces.length === 1 && pieces[0].name ? pieces[0].text : null;
}

/** Units in OMML: pieces of one run together (`piecesOmml`), a name and its operand a function. */
function unitsOmml(all: readonly Unit[]): string {
  const out: string[] = [];
  let units = all;
  let group: (Unit & { kind: "piece" })[] = [];
  const flush = () => {
    if (group.length === 0) return;
    const pieces = group.map((u) => u.piece);
    out.push(piecesOmml(pieces, group[0].upright, group[0].before, group[group.length - 1].after));
    group = [];
  };
  let k = 0;
  while (k < units.length) {
    const u = units[k];
    const name = unitName(u);
    const operand = name === null ? null : operandOf(units, k + 1);
    if (name !== null && operand) {
      flush();
      out.push(funcOmml(name, unitsOmml(operand.operand)));
      units = operand.rest;
      k = 0;
      continue;
    }
    if (u.kind === "piece") {
      if (group.length > 0 && group[0].run !== u.run) flush();
      group.push(u);
    } else {
      flush();
      out.push(omml(u.node, false, false));
    }
    k++;
  }
  flush();
  return out.join("");
}

/** Delimiters that open a group, and the one that closes each (`|` and `‖` do both). */
const GROUP_CLOSE = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  ["⟨", "⟩"],
  ["⌈", "⌉"],
  ["⌊", "⌋"],
  ["|", "|"],
  ["‖", "‖"],
]);
const GROUP_CLOSES = new Set(GROUP_CLOSE.values());

/** A character that goes on a product of factors: a letter, a number, a mark, a prime. */
const FACTOR = /[\p{L}\p{N}\p{M}′″‴'\u200b]/u;

/**
 * The operand of a function whose name is the unit before `from`: what is set next to it, as
 * Word reads one (word-eq1-calibri's source: `max 𝑓(𝑥)`, `log₂(𝑥𝑦)`; word-eq6-wide's:
 * `cos(𝜔𝑡+𝜑)`; word-alarm-a's: `sin 𝑛𝜃`): letters, numbers, groups in delimiters and nodes
 * (scripts, fractions, radicals, fences) one after another, up to a sign, a relation or a
 * punctuation mark outside a group (`log₂𝑥 + log₂𝑦`: `𝑥`), a word space of the PDF or a thin
 * space after its first part (TeX's `\sin x\,dx`: `𝑥`), a word of text, another operator name or
 * an n-ary operator. A group still open at the end of the row is no part of it. Null when
 * nothing is.
 */
function operandOf(units: readonly Unit[], from: number): { operand: Unit[]; rest: Unit[] } | null {
  // The end of the operand: a unit, and a UTF-16 offset into it (0: before it whole).
  let endUnit = from;
  let endAt = 0;
  const open: string[] = [];
  scan: for (let i = from; i < units.length; i++) {
    const u = units[i];
    const top = open.length === 0;
    if (top && i > from && (u.before || u.thin)) break;
    if (u.kind === "node") {
      if (top && (unitName(u) !== null || u.node.t === "nary")) break;
      if (top) [endUnit, endAt] = [i + 1, 0];
      continue;
    }
    const p = u.piece;
    if (top && (p.prose || p.name)) break;
    if (p.prose || p.name) continue;
    const text = p.text;
    for (let o = 0; o < text.length; ) {
      const c = String.fromCodePoint(text.codePointAt(o) ?? 0);
      const next = o + c.length;
      if (open.length > 0 && c === GROUP_CLOSE.get(open[open.length - 1])) open.pop();
      else if (GROUP_CLOSE.has(c)) open.push(c);
      else if (open.length === 0) {
        const decimal =
          c === "." && /\p{N}/u.test(text[o - 1] ?? "") && /\p{N}/u.test(text[next] ?? "");
        if (GROUP_CLOSES.has(c) || !(FACTOR.test(c) || decimal)) break scan;
      }
      o = next;
      if (open.length === 0) [endUnit, endAt] = next === text.length ? [i + 1, 0] : [i, next];
    }
  }
  if (endUnit === from && endAt === 0) return null;
  const operand = units.slice(from, endUnit);
  const rest = units.slice(endUnit);
  if (endAt > 0) {
    const u = units[endUnit] as Unit & { kind: "piece" };
    operand.push({ ...u, piece: { ...u.piece, text: u.piece.text.slice(0, endAt) }, after: false });
    rest[0] = {
      ...u,
      piece: { ...u.piece, text: u.piece.text.slice(endAt), gap: false },
      before: false,
      thin: false,
    };
  }
  return { operand, rest };
}

/** The content of an `m:oMath` element for a tree: its OMML, no wrapper. */
export function ommlOf(n: MathNode): string {
  return withFonts(n, () => omml(n, false, false));
}

/**
 * An equation: `m:oMathPara` holding one `m:oMath` when displayed (a paragraph of its own), an
 * `m:oMath` in the line otherwise. The `m` and `w` namespaces are the document's.
 */
export function ommlMath(n: MathNode, display: boolean): string {
  const math = `<m:oMath>${ommlOf(n)}</m:oMath>`;
  return display ? `<m:oMathPara>${math}</m:oMathPara>` : math;
}

function omml(n: MathNode, spaceBefore: boolean, spaceAfter: boolean): string {
  switch (n.t) {
    case "run":
      return runOmml(n, spaceBefore, spaceAfter);
    case "row":
      return unitsOmml(unitsOf(n.items));
    case "script":
      return scriptOmml(n, ommlOf(n.base));
    case "frac":
      return `<m:f>${n.bar ? "" : '<m:fPr><m:type m:val="noBar"/></m:fPr>'}${arg("num", ommlOf(n.num))}${arg("den", ommlOf(n.den))}</m:f>`;
    case "root":
      return n.index
        ? `<m:rad>${arg("deg", ommlOf(n.index))}${arg("e", ommlOf(n.body))}</m:rad>`
        : `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${arg("e", ommlOf(n.body))}</m:rad>`;
    case "nary":
      return nary(n);
    case "fence":
      return `<m:d><m:dPr><m:begChr m:val="${esc(n.open)}"/><m:endChr m:val="${esc(n.close)}"/></m:dPr>${arg("e", ommlOf(n.body))}</m:d>`;
    case "grid":
      return grid(n.rows);
    case "accent":
      if (n.mark === OVERLINE)
        return `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr>${arg("e", ommlOf(n.base))}</m:bar>`;
      return `<m:acc><m:accPr><m:chr m:val="${esc(n.mark)}"/></m:accPr>${arg("e", ommlOf(n.base))}</m:acc>`;
  }
}

/** A script node in OMML, its base written as `base`. */
function scriptOmml(n: MathNode & { t: "script" }, base: string): string {
  const e = arg("e", base);
  if (n.sub && n.sup)
    return `<m:sSubSup>${e}${arg("sub", ommlOf(n.sub))}${arg("sup", ommlOf(n.sup))}</m:sSubSup>`;
  if (n.sub) return `<m:sSub>${e}${arg("sub", ommlOf(n.sub))}</m:sSub>`;
  return `<m:sSup>${e}${arg("sup", ommlOf(n.sup as MathNode))}</m:sSup>`;
}

function nary(n: MathNode & { t: "nary" }): string {
  const lower = n.lower ? ommlOf(n.lower) : "";
  const upper = n.upper ? ommlOf(n.upper) : "";
  const body = n.body ? ommlOf(n.body) : "";
  if (NARY_LO.has(n.op)) {
    const pr = [
      `<m:chr m:val="${esc(n.op)}"/>`,
      `<m:limLoc m:val="${n.beside ? "subSup" : "undOvr"}"/>`,
      lower ? "" : '<m:subHide m:val="1"/>',
      upper ? "" : '<m:supHide m:val="1"/>',
    ].join("");
    return `<m:nary><m:naryPr>${pr}</m:naryPr>${hiddenArg("sub", lower)}${hiddenArg("sup", upper)}${arg("e", body)}</m:nary>`;
  }
  // An operator LibreOffice does not know, or a name (lim, max): its limits around it, in the
  // name of a function whose argument is the operand.
  let name = mr(n.op, OPERATOR_NAMES.has(n.op) ? { sty: "p" } : {});
  if (n.beside && lower && upper)
    name = `<m:sSubSup>${arg("e", name)}${arg("sub", lower)}${arg("sup", upper)}</m:sSubSup>`;
  else if (n.beside && lower) name = `<m:sSub>${arg("e", name)}${arg("sub", lower)}</m:sSub>`;
  else if (n.beside && upper) name = `<m:sSup>${arg("e", name)}${arg("sup", upper)}</m:sSup>`;
  else {
    if (lower) name = `<m:limLow>${arg("e", name)}${arg("lim", lower)}</m:limLow>`;
    if (upper) name = `<m:limUpp>${arg("e", name)}${arg("lim", upper)}</m:limUpp>`;
  }
  return `<m:func>${arg("fName", name)}${arg("e", body)}</m:func>`;
}

/**
 * A matrix: every row padded to the widest, one column group counting every column: the rule of
 * quirekit `@quirekit/math-omml` `matrix.ts` (MIT, THIRD_PARTY_NOTICES.md), not its code.
 */
function grid(rows: readonly (readonly MathNode[])[]): string {
  const count = Math.max(1, ...rows.map((r) => r.length));
  const mcs = `<m:mcs><m:mc><m:mcPr><m:count m:val="${count}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs>`;
  const mrs = rows
    .map(
      (r) =>
        `<m:mr>${Array.from({ length: count }, (_, k) => arg("e", r[k] ? ommlOf(r[k]) : "")).join("")}</m:mr>`,
    )
    .join("");
  return `<m:m><m:mPr>${mcs}</m:mPr>${mrs}</m:m>`;
}

/* ------------------------------------------------------------------ *
 * M7
 * ------------------------------------------------------------------ */

/** Characters the linear notation adds: brackets, operators of the notation, separators. */
const NOTATION = new Set(["(", ")", "/", "_", "^", "√", "&", "¦", ",", ";", " "]);

/**
 * M7, the linear text: it holds every character of the leaves of `n` once, in order; every other
 * character of it is the notation's or a sign's (an operator, a delimiter, an accent).
 */
export function linearBreaches(n: MathNode): string[] {
  const text = [...linearText(n)];
  const leaves = leavesOf(n).flatMap((l) => [...l.words.map((w) => w.text).join("")]);
  const signs = new Set<string>();
  const walk = (m: MathNode) => {
    if (m.t === "nary") for (const c of m.op) signs.add(c);
    if (m.t === "fence") for (const c of m.open + m.close) signs.add(c);
    if (m.t === "accent") signs.add(m.mark);
    for (const c of childNodes(m)) walk(c);
  };
  walk(n);
  const out: string[] = [];
  let k = 0;
  for (const c of text) {
    if (k < leaves.length && c === leaves[k]) k++;
    else if (!NOTATION.has(c) && !signs.has(c)) out.push(`"${c}" of the linear text is no leaf's`);
  }
  if (k < leaves.length) out.push(`"${leaves[k]}" of a leaf is missing from the linear text`);
  return out;
}

/* ------------------------------------------------------------------ *
 * Numbers set apart
 * ------------------------------------------------------------------ */

const ENDS_DIGIT = /\p{Nd}$/u;
const OPENS_DIGIT = /^\p{Nd}/u;

/** The space of a glyph's font, or FALLBACK_SPACE_EM of its size where the font gives none. */
const spaceOf = (g: Glyph) => (g.sw > 0 ? g.sw : FALLBACK_SPACE_EM * g.style.size);

const APART = new WeakMap<MathNode, readonly (readonly [Word, Word])[]>();

/**
 * Two numbers of a tree set a word space apart, as pairs of words, left to right: on one
 * baseline (closer than SHIFT_MIN_EM of the larger size: less is no script), a word space apart
 * (SPACE_SHARE of the larger space, as `spaced` judges it), the left word ending in a digit and
 * the right one opening with one, no glyph of the tree between them, in one cell when the tree
 * holds a grid (the cells of a grid are written apart). No formula sets two numbers side by
 * side: a product of numbers has its sign (`×`, `·`), and an equation would join them into one
 * number, as it joins every other piece of mathematics. Numbers a column apart are the cells of
 * a table whose rows were read as formulas (arxiv-2611.16444 p2, Table 1, a table without rules:
 * a band's name with its camera set as a subscript, `u_{CFHT/MegaCam}`, then its depths
 * `0.372   23.2`, written as an equation `0.37223.2`). A tree with such a pair is no equation
 * (`equationOmml`) and has no linear text (`atomRuns`): it is written as its words.
 */
export function numbersApart(n: MathNode): readonly (readonly [Word, Word])[] {
  const known = APART.get(n);
  if (known) return known;
  const cellOf = new Map<Word, number>();
  let cells = 0;
  const walk = (m: MathNode, cell: number) => {
    if (m.t === "run") for (const w of m.words) cellOf.set(w, cell);
    else if (m.t === "grid") for (const r of m.rows) for (const c of r) walk(c, ++cells);
    else for (const c of childNodes(m)) walk(c, cell);
  };
  walk(n, 0);
  const words = [...cellOf.keys()];
  const out: Array<readonly [Word, Word]> = [];
  // A pair needs a word that opens with a digit.
  const opens = words.some((w) => OPENS_DIGIT.test(w.text));
  for (const a of opens ? words : []) {
    if (!ENDS_DIGIT.test(a.text)) continue;
    const cell = cellOf.get(a);
    // The next word on its baseline, in its cell.
    let b: Word | null = null;
    for (const w of words)
      if (
        w.x0 > a.x0 &&
        cellOf.get(w) === cell &&
        Math.abs(w.y - a.y) < SHIFT_MIN_EM * Math.max(w.size, a.size) &&
        (!b || w.x0 < b.x0)
      )
        b = w;
    if (!b || !OPENS_DIGIT.test(b.text)) continue;
    // The digits themselves on one baseline: an index set in its word (`b0` of `{b7 … b0 0}`,
    // nist-fips197 (4.5), a bit string) is no number beside the next.
    const l = a.glyphs[a.glyphs.length - 1];
    const r = b.glyphs[0];
    if (!l || !r || Math.abs(l.y - r.y) >= SHIFT_MIN_EM * Math.max(l.style.size, r.style.size))
      continue;
    if (b.x0 - a.x1 < SPACE_SHARE * Math.max(spaceOf(l), spaceOf(r))) continue;
    const own = new Set([...a.glyphs, ...b.glyphs]);
    const right = b;
    if (!glyphsOf(n).some((g) => !own.has(g) && g.x < right.x0 && g.x + g.w > a.x1))
      out.push([a, b]);
  }
  out.sort((p, q) => p[0].x0 - q[0].x0);
  APART.set(n, out);
  return out;
}

const EQUATIONS = new WeakMap<MathNode, string | null>();

/**
 * The OMML of a tree to be written as an equation, or null when it is to be written as text: it
 * is mostly text (`mostlyProse`), it sets two numbers apart (`numbersApart`), or it is empty or
 * holds an empty run (M7: `arg` fills every visible empty argument and no run is written empty,
 * so the XML is not parsed again here; `ommlBreaches` checks M7 in full for the invariants). Kept
 * per tree, as `parseMath` keeps its trees: a paragraph is built again on every layout pass.
 */
export function equationOmml(n: MathNode): string | null {
  let out = EQUATIONS.get(n);
  if (out === undefined) {
    out = withFonts(n, () => {
      if (mostlyProse(n) || numbersApart(n).length > 0) return null;
      const xml = ommlOf(n);
      return xml === "" || xml.includes('<m:t xml:space="preserve"></m:t>') ? null : xml;
    });
    EQUATIONS.set(n, out);
  }
  return out;
}

/**
 * Whether a tree holds a stack, what an inline formula is an equation object for: a fraction, a
 * root, a matrix, an accent, or a large operator with a limit or an operand. Runs, scripts and
 * fences alone are text: a flat formula is already right as text runs, stays editable as text,
 * and a misread letter of a sentence does not become an equation.
 */
export function holdsStack(n: MathNode): boolean {
  switch (n.t) {
    case "frac":
    case "root":
    case "grid":
    case "accent":
      return true;
    case "nary":
      if (n.lower || n.upper || n.body) return true;
      break;
  }
  return childNodes(n).some(holdsStack);
}

/** The namespaces of the `m` and `w` prefixes the OMML is written with. */
export const OMML_NAMESPACES =
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** Arguments Word draws whatever they hold: an empty one shows a dashed box. */
const REQUIRED = new Set(["m:num", "m:den", "m:e", "m:lim", "m:fName"]);

/** The property that hides an argument when on: `m:sub` of an `m:nary` by `m:subHide`… */
const HIDES: Record<string, [string, string]> = {
  "m:sub": ["m:naryPr", "m:subHide"],
  "m:sup": ["m:naryPr", "m:supHide"],
  "m:deg": ["m:radPr", "m:degHide"],
};

/**
 * M7, the OMML: the XML of `ommlOf(n)` reads, and no argument is empty that is not hidden (an
 * empty visible one holds U+200B).
 */
export function ommlBreaches(n: MathNode): string[] {
  const root = parseXml(`<m:oMath ${OMML_NAMESPACES}>${ommlOf(n)}</m:oMath>`);
  if (!root) return ["the OMML does not read as XML"];
  const out: string[] = [];
  const walk = (node: XmlNode, parent: XmlNode | null) => {
    const hide = HIDES[node.name];
    const hidden = hide && parent && child(child(parent, hide[0]), hide[1])?.attrs["m:val"] === "1";
    const visible = REQUIRED.has(node.name) || (hide !== undefined && !hidden);
    if (visible && textOf(node) === "")
      out.push(`an empty ${node.name} in ${parent?.name ?? "the equation"}`);
    for (const c of node.children) walk(c, node);
  };
  walk(root, null);
  return out;
}
