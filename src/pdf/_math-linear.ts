/**
 * The linear notation of a formula: how an equation reads as one line of plain text. One notation
 * for both directions of the converters: `_docx-read.ts` writes a Word equation (OMML) in it when
 * Word → PDF and Word → text read one, and `_pdf-math-write.ts` writes a formula found in a PDF in
 * it when PDF → Word writes text. Each structure has one function here, and both
 * callers use it, so a formula read from a PDF, written to Word as an equation and read back reads
 * the same.
 *
 * The forms are UnicodeMath's where it has a plain one (Word builds them up when pasted into an
 * equation): `(a)/(b)`, `a_b^c`, `√(a)`, `√(n&a)`, `a¦b` for a stack without a bar. Matrices and
 * cases are rows joined by "; ", cells by ", " (UnicodeMath's `■(…)` is noise in plain text).
 *
 * This module imports nothing.
 */

/**
 * A part of more than one token is put in brackets: "a+b" → "(a+b)", "a/b" → "(a/b)", "y^z" →
 * "(y^z)"; "ab" stays.
 */
export function wrap(s: string): string {
  return s.length > 1 && /[\s+\-−=/_^]/.test(s) ? `(${s})` : s;
}

/** A fraction; without a bar, a stack (UnicodeMath's `¦`). */
export function linearFrac(num: string, den: string, bar = true): string {
  return `${wrap(num)}${bar ? "/" : "¦"}${wrap(den)}`;
}

/** A base with a subscript, a superscript or both (empty strings for none). */
export function linearScript(base: string, sub: string, sup: string): string {
  return `${base}${sub ? `_${wrap(sub)}` : ""}${sup ? `^${wrap(sup)}` : ""}`;
}

/** A root; with an index, UnicodeMath's `√(n&a)`. */
export function linearRoot(body: string, index: string): string {
  return index ? `√(${index}&${body})` : `√(${body})`;
}

/**
 * An operator with limits (an n-ary operator, `lim`), then its operand after a space: the
 * limits are written as scripts whether they stand over and under it or beside it.
 */
export function linearNary(op: string, lower: string, upper: string, operand: string): string {
  return `${linearScript(op, lower, upper)} ${operand}`;
}

/** Delimiters around their content; either may be "". Several parts are joined by ", ". */
export function linearFence(open: string, close: string, parts: readonly string[]): string {
  return `${open}${parts.join(", ")}${close}`;
}

/**
 * A matrix or the lines of a case: cells joined by ", ", rows by "; ", every row as wide as the
 * widest (OMML's rows are: `_pdf-math-write.ts`).
 */
export function linearGrid(rows: readonly (readonly string[])[]): string {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => Array.from({ length: width }, (_, k) => r[k] ?? "").join(", ")).join("; ");
}

/** A base with a mark over or under it: the combining mark after the base. */
export function linearAccent(base: string, mark: string): string {
  return `${base}${mark}`;
}

/**
 * The filler of a visible argument that has nothing in it: Word draws a dashed
 * box for an empty one. It is no text, and the linear form leaves it out.
 */
export const EMPTY_ARG = String.fromCharCode(0x200b);

/** Text of a run of an equation, the filler of empty arguments left out. */
export function linearRun(text: string): string {
  return text.includes(EMPTY_ARG) ? text.split(EMPTY_ARG).join("") : text;
}
