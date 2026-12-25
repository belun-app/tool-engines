/**
 * Page numbers as printed: decimal numbers and roman numerals, read and written. The running
 * finder (_pdf-blocks.ts) counts pages with them, the census (_pdf-census.ts) reads the printed
 * number of each page with them.
 */

/** How a numbering is printed; the values are Word's `w:fmt` of `w:pgNumType`. */
export type NumberFormat = "decimal" | "lowerRoman" | "upperRoman";

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
const ROMAN_STEPS: Array<[number, string]> = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

export function toRoman(n: number): string {
  let out = "";
  let rest = n;
  for (const [v, s] of ROMAN_STEPS)
    while (rest >= v) {
      out += s;
      rest -= v;
    }
  return out;
}

/**
 * The value of a roman numeral in one case, written as roman numerals are written; else null.
 * A word can be one (`mix` is 1009): only a value that counts pages makes it a page number.
 */
export function romanValue(s: string): number | null {
  if (!/^(?:[ivxlcdm]+|[IVXLCDM]+)$/.test(s)) return null;
  const t = s.toLowerCase();
  let n = 0;
  for (let i = 0; i < t.length; i++) {
    const a = ROMAN[t[i]];
    const b = ROMAN[t[i + 1]] ?? 0;
    n += a < b ? -a : a;
  }
  return n > 0 && toRoman(n) === t ? n : null;
}

/** Punctuation around a page number: `- 3 -`, `(iv)`, `12.` */
const AROUND = /^[-–—([]+|[-–—)\].,:]+$/gu;

/** A page token: a number of one to five digits not led by a zero, or a roman numeral. */
export function pageToken(text: string): { value: number; fmt: NumberFormat } | null {
  const t = text.replace(AROUND, "");
  if (/^[1-9]\d{0,4}$/.test(t)) return { value: Number(t), fmt: "decimal" };
  const r = romanValue(t);
  if (r === null) return null;
  return { value: r, fmt: t === t.toLowerCase() ? "lowerRoman" : "upperRoman" };
}

/** A number as a numbering of the format prints it. */
export const formatted = (value: number, fmt: NumberFormat): string =>
  fmt === "decimal"
    ? String(value)
    : fmt === "lowerRoman"
      ? toRoman(value)
      : toRoman(value).toUpperCase();
