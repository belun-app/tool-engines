/**
 * Sorts the lines of a text alphabetically (by the alphabet of a chosen language), in natural
 * order (file2 before file10), by length, by the first number in each line, at random, or
 * reverses them, with options for case, trimming, empty lines and duplicates.
 */

export type LineSortMode =
  | "alpha-asc"
  | "alpha-desc"
  | "natural-asc"
  | "natural-desc"
  | "length-asc"
  | "length-desc"
  | "numeric-asc"
  | "numeric-desc"
  | "shuffle"
  | "reverse";

export const LINE_SORT_MODES: readonly LineSortMode[] = [
  "alpha-asc",
  "alpha-desc",
  "natural-asc",
  "natural-desc",
  "length-asc",
  "length-desc",
  "numeric-asc",
  "numeric-desc",
  "shuffle",
  "reverse",
];

/**
 * What separates the items: a line break (default), a comma, a semicolon or spaces. With the
 * last three, line breaks also separate items, each item is trimmed, empty items are dropped and
 * the result is one line joined with ", ", "; " or " ".
 */
export type ItemSeparator = "line" | "comma" | "semicolon" | "space";

const JOINERS: Record<ItemSeparator, string> = {
  line: "\n",
  comma: ", ",
  semicolon: "; ",
  space: " ",
};

const SPLITTERS: Record<Exclude<ItemSeparator, "line">, RegExp> = {
  comma: /[,\r\n]/,
  semicolon: /[;\r\n]/,
  space: /\s+/,
};

/** Which character separates the fraction in numbers such as 1.5 or 1,5. */
export type DecimalMark = "." | ",";

export interface LineSortOptions {
  /** Sort order. Default `"alpha-asc"`. */
  mode?: LineSortMode;
  /** What separates the items. Default `"line"`. */
  separator?: ItemSeparator;
  caseSensitive?: boolean;
  removeDuplicates?: boolean;
  trimLines?: boolean;
  removeEmpty?: boolean;
  /**
   * Locale (BCP 47 tag or list) for alphabetical comparison, e.g. `"en"` or `"ru"`. It decides
   * where letters such as Ё, Å or Ä go and which script comes first (Cyrillic before Latin in
   * `"ru"`). Default: the host's default locale; pass a locale for reproducible output.
   */
  locale?: string | string[];
  /**
   * Decimal mark for the numeric modes. `"auto"` (default) reads it from the list: a number such
   * as 1,5 or 1.000.000 settles it; when nothing does, `defaultDecimalMark` is used.
   */
  decimalMark?: DecimalMark | "auto";
  /** Decimal mark when `decimalMark` is `"auto"` and the list does not settle it. Default ".". */
  defaultDecimalMark?: DecimalMark;
  /** Random source for `"shuffle"`, returning [0, 1). Default `Math.random`. */
  random?: () => number;
}

export interface LineSortResult {
  output: string;
  /** Lines of the input; one line break at the very end does not open a new line. */
  inputLines: number;
  outputLines: number;
  duplicatesRemoved: number;
  emptyRemoved: number;
  /** Numeric modes: lines with no number, placed after the others. 0 in other modes. */
  withoutNumber: number;
  /** Numeric modes: the decimal mark used to read the numbers. null in other modes. */
  decimalMark: DecimalMark | null;
}

const EMPTY_RESULT: LineSortResult = {
  output: "",
  inputLines: 0,
  outputLines: 0,
  duplicatesRemoved: 0,
  emptyRemoved: 0,
  withoutNumber: 0,
  decimalMark: null,
};

// ---------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------

/**
 * A run of digits with the separators numbers are written with: . , space, no-break spaces and
 * the apostrophe (Swiss 1'000). The sign is taken only at the start of the line or after a space
 * or an opening bracket or quote, so the hyphen in item-10 or 2026-12-26 is not a minus.
 */
const NUMBER_RUN = /(?:(?<=^|[\s([{«"'„“=:;])([-+\u2212]))?(\d+(?:[.,'\u00A0\u202F\u2009 ]\d+)*)/u;

const GROUP_SEPS = new Set(["'", "\u00A0", "\u202F", "\u2009", " "]);

/** A number as exact digit strings, so 20-digit IDs compare exactly. */
export interface ParsedNumber {
  negative: boolean;
  /** Integer digits without leading zeros ("" for zero). */
  int: string;
  /** Fraction digits without trailing zeros. */
  frac: string;
}

/** Splits "1 000,5" into groups ["1","000","5"] and separators [" ", ","]. */
function splitRun(run: string): { groups: string[]; seps: string[] } {
  const groups: string[] = [];
  const seps: string[] = [];
  let cur = "";
  for (const ch of run) {
    if (ch >= "0" && ch <= "9") cur += ch;
    else {
      groups.push(cur);
      seps.push(ch);
      cur = "";
    }
  }
  groups.push(cur);
  return { groups, seps };
}

/**
 * What a digit run says about the decimal mark: "." or "," when it settles it (1,5 · 1.000.000 ·
 * 1,000.5), null when it does not (1,000 could be either).
 */
function evidence(run: string): DecimalMark | null {
  const { groups, seps } = splitRun(run);
  const dots = seps.filter((s) => s === ".").length;
  const commas = seps.filter((s) => s === ",").length;
  if (dots && commas) return seps.lastIndexOf(".") > seps.lastIndexOf(",") ? "." : ",";
  for (const [mark, count] of [
    [".", dots],
    [",", commas],
  ] as const) {
    if (count === 0) continue;
    const other: DecimalMark = mark === "." ? "," : ".";
    const i = seps.indexOf(mark);
    const after = groups[i + 1] ?? "";
    const allThree = seps.every((s, k) => s !== mark || groups[k + 1]?.length === 3);
    if (count >= 2 && allThree && groups[0].length <= 3) return other;
    if (count === 1 && after.length !== 3) return mark;
  }
  return null;
}

/** Reads a digit run with the given decimal mark. */
function readRun(run: string, dec: DecimalMark): { int: string; frac: string } {
  const { groups, seps } = splitRun(run);
  const groupSep = (s: string) => GROUP_SEPS.has(s) || (s !== dec && (s === "." || s === ","));
  let int = groups[0];
  let i = 0;
  // Thousands groups: a lead group of 1-3 digits, then groups of exactly 3 with one separator.
  if (int.length <= 3) {
    const first = seps[0];
    while (i < seps.length && seps[i] === first && groupSep(first) && groups[i + 1].length === 3) {
      int += groups[i + 1];
      i++;
    }
  }
  let frac = "";
  if (i < seps.length && seps[i] === dec) frac = groups[i + 1];
  return { int, frac };
}

function normalise(negative: boolean, int: string, frac: string): ParsedNumber {
  const i = int.replace(/^0+/, "");
  const f = frac.replace(/0+$/, "");
  return { negative: negative && (i !== "" || f !== ""), int: i, frac: f };
}

/** The first number in a line, read with the given decimal mark, or null. */
export function firstNumber(line: string, dec: DecimalMark = "."): ParsedNumber | null {
  const m = NUMBER_RUN.exec(line);
  if (!m) return null;
  const { int, frac } = readRun(m[2], dec);
  return normalise(m[1] === "-" || m[1] === "\u2212", int, frac);
}

/** Compares two parsed numbers by value, exactly, at any length. */
export function compareNumbers(a: ParsedNumber, b: ParsedNumber): number {
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const sign = a.negative ? -1 : 1;
  if (a.int.length !== b.int.length) return sign * (a.int.length - b.int.length);
  if (a.int !== b.int) return sign * (a.int < b.int ? -1 : 1);
  if (a.frac !== b.frac) return sign * (a.frac < b.frac ? -1 : 1);
  return 0;
}

/** The decimal mark a list of lines settles on by majority, or `fallback` on no evidence/a tie. */
export function detectDecimalMark(
  lines: readonly string[],
  fallback: DecimalMark = ".",
): DecimalMark {
  let dot = 0;
  let comma = 0;
  for (const line of lines) {
    const m = NUMBER_RUN.exec(line);
    if (!m) continue;
    const e = evidence(m[2]);
    if (e === ".") dot++;
    else if (e === ",") comma++;
  }
  if (dot === comma) return fallback;
  return dot > comma ? "." : ",";
}

// ---------------------------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------------------------

type Compare = (a: string, b: string) => number;

function makeCollator(
  locale: string | string[] | undefined,
  caseSensitive: boolean,
  numeric: boolean,
): Compare {
  // "accent" ignores case (apple = Apple, kept in input order) but not Е/Ё or A/Å.
  const opts: Intl.CollatorOptions = { numeric, sensitivity: caseSensitive ? "variant" : "accent" };
  let collator: Intl.Collator;
  try {
    collator = new Intl.Collator(locale, opts);
  } catch {
    collator = new Intl.Collator(undefined, opts);
  }
  return collator.compare;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const r = random();
    const j = Math.min(i, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * (i + 1))));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function sortNumeric(
  lines: string[],
  dec: DecimalMark,
  alpha: Compare,
  descending: boolean,
): { lines: string[]; withoutNumber: number } {
  const withNum: { line: string; index: number; n: ParsedNumber }[] = [];
  const without: { line: string; index: number }[] = [];
  lines.forEach((line, index) => {
    const n = firstNumber(line, dec);
    if (n) withNum.push({ line, index, n });
    else without.push({ line, index });
  });
  withNum.sort((a, b) => {
    const c = compareNumbers(a.n, b.n);
    if (c !== 0) return descending ? -c : c;
    return alpha(a.line, b.line) || a.index - b.index;
  });
  without.sort((a, b) => alpha(a.line, b.line) || a.index - b.index);
  return {
    lines: [...withNum, ...without].map((k) => k.line),
    withoutNumber: without.length,
  };
}

/**
 * Sort the lines of a text (alphabetically, naturally, by length, by the first number in each
 * line, at random, or reversed), optionally trimming lines and removing empty lines and
 * duplicates. Equal lines keep their input order. A non-string `text` gives the empty result.
 */
export function sortLines(text: string, options: LineSortOptions = {}): LineSortResult {
  if (typeof text !== "string" || !text) return { ...EMPTY_RESULT };
  const opts = options ?? {};
  const mode: LineSortMode = LINE_SORT_MODES.includes(opts.mode as LineSortMode)
    ? (opts.mode as LineSortMode)
    : "alpha-asc";
  const caseSensitive = opts.caseSensitive === true;

  const separator: ItemSeparator =
    opts.separator && opts.separator in JOINERS ? opts.separator : "line";
  let lines: string[];
  if (separator === "line") {
    lines = text.split(/\r\n|\r|\n/);
    // A list copied from a file or a spreadsheet ends with a line break; it does not open a line.
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  } else {
    lines = text
      .split(SPLITTERS[separator])
      .map((item) => item.trim())
      .filter(Boolean);
  }
  const inputLines = lines.length;

  if (opts.trimLines) lines = lines.map((line) => line.trim());

  let emptyRemoved = 0;
  if (opts.removeEmpty) {
    const before = lines.length;
    lines = lines.filter((line) => line.trim().length > 0);
    emptyRemoved = before - lines.length;
  }

  let duplicatesRemoved = 0;
  if (opts.removeDuplicates) {
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const line of lines) {
      const key = caseSensitive ? line : line.toLowerCase();
      if (seen.has(key)) {
        duplicatesRemoved++;
        continue;
      }
      seen.add(key);
      unique.push(line);
    }
    lines = unique;
  }

  const alpha = makeCollator(opts.locale, caseSensitive, false);
  let withoutNumber = 0;
  let decimalMark: DecimalMark | null = null;

  switch (mode) {
    case "reverse":
      lines.reverse();
      break;
    case "shuffle":
      shuffle(lines, opts.random ?? Math.random);
      break;
    case "alpha-desc":
      lines.sort((a, b) => alpha(b, a));
      break;
    case "natural-asc":
    case "natural-desc": {
      const natural = makeCollator(opts.locale, caseSensitive, true);
      lines.sort(mode === "natural-asc" ? natural : (a, b) => natural(b, a));
      break;
    }
    case "length-asc":
    case "length-desc": {
      const len = (s: string) => [...s].length;
      const keyed = lines.map((line) => ({ line, n: len(line) }));
      const dir = mode === "length-asc" ? 1 : -1;
      keyed.sort((a, b) => dir * (a.n - b.n) || alpha(a.line, b.line));
      lines = keyed.map((k) => k.line);
      break;
    }
    case "numeric-asc":
    case "numeric-desc": {
      const fallback = opts.defaultDecimalMark === "," ? "," : ".";
      decimalMark =
        opts.decimalMark === "." || opts.decimalMark === ","
          ? opts.decimalMark
          : detectDecimalMark(lines, fallback);
      const r = sortNumeric(lines, decimalMark, alpha, mode === "numeric-desc");
      lines = r.lines;
      withoutNumber = r.withoutNumber;
      break;
    }
    default:
      lines.sort(alpha);
  }

  return {
    output: lines.join(JOINERS[separator]),
    inputLines,
    outputLines: lines.length,
    duplicatesRemoved,
    emptyRemoved,
    withoutNumber,
    decimalMark,
  };
}
