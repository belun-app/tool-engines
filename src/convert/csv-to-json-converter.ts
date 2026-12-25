/**
 * Converts CSV to JSON: RFC 4180 quoting, delimiter auto-detection (comma, semicolon, tab,
 * pipe, an Excel "sep=" line), a header row as object keys, number and boolean typing
 * (Excel's TRUE/FALSE and ИСТИНА/ЛОЖЬ, and 1,5 or 1 234,50 where the column uses a decimal
 * comma), nested objects from dotted headers, and JSON Lines output.
 *
 * Nothing is dropped silently. A stray quote is kept as a character, a quote that is never
 * closed is re-read as a character, duplicate and empty headers get new names, cells beyond
 * the header get their own keys, and every such repair is reported in `warnings`.
 */

export type CsvWarning =
  /** Quotes that opened a field and were never closed, so they were read as characters. */
  | { code: "unclosed-quote"; count: number; line: number }
  /** Quotes inside unquoted text, or a quoted part followed by more text, kept as characters. */
  | { code: "stray-quotes"; count: number; line: number }
  /**
   * Cells such as 12,500 or 1.250 that read as different numbers with a decimal comma and with
   * a decimal point, in columns where nothing else tells which one is meant; kept as text.
   */
  | { code: "ambiguous-numbers"; count: number; line: number; example: string; keys: string[] }
  /**
   * Cells such as 12,500 or 1.250 in a semicolon file, read with the decimal comma (12.5, 1250)
   * because nothing else in their column tells which reading is meant.
   */
  | { code: "assumed-comma"; count: number; line: number; example: string; keys: string[] }
  /**
   * Cells such as 601 234 567, digits grouped by spaces in a column with no other number:
   * kept as text, since phone numbers and codes are written that way.
   */
  | { code: "grouped-text"; count: number; line: number; example: string; keys: string[] }
  /**
   * Cells such as 192.168.100.137 or 1.100.200 (beside 1.10.2) that look like IP addresses or
   * versions but were read as numbers because "comma" was chosen explicitly.
   */
  | { code: "dotted-numbers"; count: number; line: number; example: string; keys: string[] }
  /** Rows with fewer cells than the header; the missing cells became "". */
  | { code: "short-rows"; count: number; line: number }
  /** Rows with more cells than the header; the extra cells got the keys in `keys`. */
  | { code: "long-rows"; count: number; line: number; keys: string[] }
  /** Repeated column names, renamed so no value overwrites another. */
  | { code: "duplicate-headers"; renamed: Array<{ from: string; to: string }> }
  /** Empty column names, named after their position. */
  | { code: "empty-headers"; keys: string[] }
  /** Dotted names that clash with another column (a and a.b), kept as flat keys. */
  | { code: "nest-conflict"; keys: string[] };

export type CsvOutputFormat = "array" | "jsonl";

/**
 * How numbers with separators are read.
 * - "plain": only numbers without a thousands separator: 42, -0.25, 12.500 (= 12.5).
 * - "dot": 1,234.5 — the point is the decimal mark, the comma groups thousands.
 * - "comma": 1,5, 1 234,5 and 1.234,5 — the comma is the decimal mark, a space or a point
 *   groups thousands.
 * - "auto": per column. A cell that only one reading allows (3.50 or 1,234,567 for "dot";
 *   1,5, 0,500 or 1 234,50 for "comma") decides it. A column without such a cell follows the
 *   file: a comma-separated file is read "plain", a semicolon file "comma" (the way Excel saves
 *   CSV where the comma is the decimal mark, with an "assumed-comma" note when a cell would
 *   read differently with a point), and in a tab or pipe file the cells both readings allow
 *   (12,500, 1.250) stay text with an "ambiguous-numbers" warning. Whatever the delimiter, a
 *   column keeps its numbers as text when a cell has a leading zero (02134), when it holds
 *   IP addresses, versions or dates (192.168.100.137, 1.10.2, 12.03.2026), and when its only
 *   numbers are digits grouped by spaces (601 234 567, "grouped-text").
 */
export type CsvNumberFormat = "plain" | "dot" | "comma" | "auto";

export interface CsvToJsonResult {
  /** The JSON text: an indented or minified array, or one value per line for JSON Lines. */
  json: string;
  /**
   * The same output limited to the first `previewRecords` records, for showing on a page.
   * Equal to `json` when nothing was cut.
   */
  preview: string;
  /** True when `preview` holds fewer records than `json`. */
  truncated: boolean;
  /** Number of data records emitted (the header row is not counted in header mode). */
  rows: number;
  /** Number of columns: keys per record in header mode, the widest row otherwise. */
  columns: number;
  /** The delimiter actually used, useful when auto-detection is on. */
  delimiter: string;
  /** The column keys in header mode, after renaming; empty without a header. */
  keys: string[];
  /** Repairs made while reading; empty for a clean file. */
  warnings: CsvWarning[];
  /** Kept for API compatibility: the converter repairs and warns instead of failing. */
  error: string;
}

export interface CsvToJsonOptions {
  /**
   * Field separator, one character. Leave undefined to use an Excel "sep=" line or to
   * auto-detect from the first rows.
   */
  delimiter?: string;
  /** Treat the first row as column names. Defaults to true. */
  header?: boolean;
  /** Convert numbers and booleans to real JSON types. Defaults to true. */
  typed?: boolean;
  /** How numbers with a decimal comma or a thousands separator are read. Defaults to "plain". */
  numbers?: CsvNumberFormat;
  /** Remove spaces and tabs around unquoted cells (quoted text is kept). Defaults to false. */
  trim?: boolean;
  /** Build nested objects from dotted headers: "address.city". Defaults to false. */
  nested?: boolean;
  /** "array" (default) or "jsonl", one record per line. */
  format?: CsvOutputFormat;
  /** Two-space indentation for "array". Defaults to true. */
  pretty?: boolean;
  /** Fill `preview` with only this many records. Defaults to no limit. */
  previewRecords?: number;
}

const EMPTY: CsvToJsonResult = {
  json: "",
  preview: "",
  truncated: false,
  rows: 0,
  columns: 0,
  delimiter: ",",
  keys: [],
  warnings: [],
  error: "",
};

/** The delimiters auto-detection chooses from. */
export const CANDIDATE_DELIMITERS = [",", ";", "\t", "|"] as const;
/**
 * Preference on a tie, as indexes into CANDIDATE_DELIMITERS: tab, semicolon, pipe, comma.
 * A comma inside a cell (12,500, "Lee, Ann", 1,5) is far more common than a tab, semicolon
 * or pipe inside a cell of a comma-separated file.
 */
const TIE_ORDER = [2, 1, 3, 0] as const;

const QUOTE = 34; // "
const LF = 10;
const CR = 13;
const SPACE = 32;
const TAB = 9;

/** An Excel hint on the first line: "sep=;" sets the delimiter and is not data. */
function sepLine(input: string): { delimiter: string; rest: string } | null {
  const m = /^sep=(.)(?:\r\n|\r|\n|$)/i.exec(input);
  return m ? { delimiter: m[1], rest: input.slice(m[0].length) } : null;
}

/**
 * Picks the delimiter from the first rows, ignoring anything inside quotes. The winner
 * occurs on the first row and keeps the same count on most of the following rows; a tie
 * goes to the larger count, then to tab, semicolon, pipe and comma in that order.
 */
export function detectDelimiter(input: string): string {
  const text = input.replace(/^\uFEFF/, "");
  const sep = sepLine(text);
  if (sep) return sep.delimiter;

  const lines: number[][] = [];
  let counts = [0, 0, 0, 0];
  let inQuotes = false;
  let content = false;
  const end = Math.min(text.length, 65536);
  for (let i = 0; i < end && lines.length < 20; i++) {
    const c = text.charCodeAt(i);
    if (c === QUOTE) {
      inQuotes = !inQuotes;
      content = true;
      continue;
    }
    if (inQuotes) continue;
    if (c === LF || c === CR) {
      if (content) lines.push(counts);
      counts = [0, 0, 0, 0];
      content = false;
      continue;
    }
    if (c !== SPACE) content = true;
    const k = CANDIDATE_DELIMITERS.indexOf(text[i] as (typeof CANDIDATE_DELIMITERS)[number]);
    if (k >= 0) counts[k] += 1;
  }
  if (content) lines.push(counts);
  if (lines.length === 0) return ",";

  let best = ",";
  let bestScore = 0;
  for (const k of TIE_ORDER) {
    const first = lines[0][k];
    if (first === 0) continue;
    const same = lines.filter((row) => row[k] === first).length;
    const score = same * 100_000 + first;
    if (score > bestScore) {
      bestScore = score;
      best = CANDIDATE_DELIMITERS[k];
    }
  }
  return best;
}

interface Parsed {
  rows: string[][];
  /** The line each row starts on, 1-based, counting the lines of the original input. */
  lines: number[];
  unclosedCount: number;
  unclosedLine: number;
  strayCount: number;
  strayLine: number;
}

function countBreaks(text: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) {
    const c = text.charCodeAt(i);
    if (c === LF) n += 1;
    else if (c === CR && text.charCodeAt(i + 1) !== LF) n += 1;
  }
  return n;
}

/**
 * RFC 4180 with the repairs spreadsheets expect: a quote that does not start a field is a
 * character; a quoted part followed by more text keeps its quotes ("Утро" кружка); a quote that
 * is never closed (or whose "field" runs over a line break and then into more text) is re-read
 * as a character, so one bad quote cannot swallow the rest of the file. Spaces and tabs after a
 * closing quote are not "more text": they are dropped with trim and kept without it.
 */
function parseCsv(text: string, delimiter: string, trim: boolean, firstLine: number): Parsed {
  const d = delimiter.charCodeAt(0);
  const n = text.length;
  const rows: string[][] = [];
  const lines: number[] = [];
  let unclosedCount = 0;
  let unclosedLine = 0;
  const literal = new Set<number>();
  let strayCount = 0;
  let strayLine = 0;
  let row: string[] = [];
  let line = firstLine;
  let rowLine = firstLine;
  let i = 0;

  const stray = () => {
    strayCount += 1;
    if (!strayLine) strayLine = line;
  };
  const isBlank = (c: number) => c === SPACE || (c === TAB && d !== TAB);

  while (true) {
    let field: string;
    let j = i;
    if (trim) while (j < n && isBlank(text.charCodeAt(j))) j++;

    if (j < n && text.charCodeAt(j) === QUOTE && !literal.has(j)) {
      let value = "";
      let seg = j + 1;
      let k = seg;
      let closed = false;
      while (true) {
        const q = text.indexOf('"', k);
        if (q === -1) break;
        if (text.charCodeAt(q + 1) === QUOTE) {
          value += text.slice(seg, q + 1);
          k = q + 2;
          seg = k;
          continue;
        }
        value += text.slice(seg, q);
        k = q + 1;
        closed = true;
        break;
      }
      let e = k;
      if (closed) {
        while (e < n) {
          const c = text.charCodeAt(e);
          if (c === d || c === LF || c === CR) break;
          e++;
        }
      }
      const tail = closed ? text.slice(k, e) : "";
      const blankTail = /^[ \t]*$/.test(tail);
      const spansLines = closed && !blankTail && /[\r\n]/.test(value);
      if (!closed || spansLines) {
        // Read this quote as a character and parse the field again from the same place.
        literal.add(j);
        unclosedCount += 1;
        if (!unclosedLine) unclosedLine = line;
        continue;
      }
      line += countBreaks(text, j, k);
      if (blankTail) {
        field = trim ? value : value + tail;
      } else {
        // "Утро" кружка: the quotes were part of the text, so keep the cell as written.
        field = text.slice(j, e);
        if (trim) field = field.replace(/[ \t]+$/, "");
        stray();
      }
      i = e;
    } else {
      let e = i;
      let quotes = false;
      while (e < n) {
        const c = text.charCodeAt(e);
        if (c === d || c === LF || c === CR) break;
        if (c === QUOTE) quotes = true;
        e++;
      }
      field = text.slice(i, e);
      if (trim) field = field.replace(/^[ \t]+|[ \t]+$/g, "");
      if (quotes && !literal.has(j)) stray();
      i = e;
    }

    row.push(field);
    if (i >= n) break;
    const c = text.charCodeAt(i);
    if (c === d) {
      i += 1;
      continue;
    }
    // A line break ends the row.
    rows.push(row);
    lines.push(rowLine);
    row = [];
    i += c === CR && text.charCodeAt(i + 1) === LF ? 2 : 1;
    line += 1;
    rowLine = line;
    if (i >= n) break;
  }
  if (row.length > 0) {
    rows.push(row);
    lines.push(rowLine);
  }

  // Drop blank lines and rows of empty cells (spreadsheets leave ";;;" rows behind).
  const keepRows: string[][] = [];
  const keepLines: number[] = [];
  rows.forEach((cells, r) => {
    if (cells.some((cell) => cell !== "")) {
      keepRows.push(cells);
      keepLines.push(lines[r]);
    }
  });
  return { rows: keepRows, lines: keepLines, unclosedCount, unclosedLine, strayCount, strayLine };
}

const TRUE_WORDS = new Set(["true", "TRUE", "True", "ИСТИНА", "Истина", "истина"]);
const FALSE_WORDS = new Set(["false", "FALSE", "False", "ЛОЖЬ", "Ложь", "ложь"]);

const INTEGER = /^-?(0|[1-9]\d*)$/;
/** 12,500 or 1.250: a decimal with three places, or a thousand with a separator. */
const AMBIGUOUS = /^(-?)([1-9]\d{0,2})([.,])(\d{3})$/;
const POINT_DECIMAL = /^-?(0|[1-9]\d*)\.\d+$/;
const COMMA_DECIMAL = /^-?(0|[1-9]\d*),\d+$/;
/** 1,234,567 or 1,234.50. */
const COMMA_GROUPED = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;
/** 1 234,50, 1.234.567 or 1.234,50, one kind of separator per number. */
const POINT_SPACE_GROUPED = /^-?[1-9]\d{0,2}([. \u00a0\u202f])\d{3}(\1\d{3})*(,\d+)?$/;
/** 601 234 567: a whole number grouped by spaces, also the way phone numbers are written. */
const SPACE_INTEGER = /^-?[1-9]\d{0,2}([ \u00a0\u202f])\d{3}(\1\d{3})*$/;
/** Digits joined by two or more points: 192.168.1.5, 1.10.2, 12.03.2026. */
const MULTI_DOT = /^\d+(\.\d+){2,}$/;
const DOTTED_QUAD = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
/** A digit after a leading zero: 02134, 007, 0123,5. */
const LEADING_ZERO = /^-?0\d/;

/** An IPv4 address: exactly four groups of 0–255. */
export function isDottedQuad(cell: string): boolean {
  const m = DOTTED_QUAD.exec(cell);
  return (
    m !== null &&
    Number(m[1]) <= 255 &&
    Number(m[2]) <= 255 &&
    Number(m[3]) <= 255 &&
    Number(m[4]) <= 255
  );
}

/**
 * What a cell can be as a number. "any": the same value in every reading (42, 3.25).
 * "dot"/"comma": a number only in that reading. "both": 12,500 or 1.250, a number in either
 * reading but not the same one. `value` is the number in JavaScript form.
 */
type Shape =
  | { kind: "any" | "dot" | "comma"; value: string }
  | { kind: "both"; dot: string; comma: string };

function shapeOf(cell: string): Shape | null {
  const c = cell.charCodeAt(cell.length - 1);
  if (!(c >= 48 && c <= 57)) return null; // every number ends in a digit
  if (INTEGER.test(cell)) return { kind: "any", value: cell };
  const m = AMBIGUOUS.exec(cell);
  if (m) {
    const [, sign, int, sep, frac] = m;
    const grouped = `${sign}${int}${frac}`;
    const decimal = `${sign}${int}.${frac}`;
    return sep === "."
      ? { kind: "both", dot: decimal, comma: grouped }
      : { kind: "both", dot: grouped, comma: decimal };
  }
  if (POINT_DECIMAL.test(cell)) return { kind: "any", value: cell };
  if (COMMA_DECIMAL.test(cell)) return { kind: "comma", value: cell.replace(",", ".") };
  if (COMMA_GROUPED.test(cell)) return { kind: "dot", value: cell.replace(/,/g, "") };
  if (POINT_SPACE_GROUPED.test(cell)) {
    return { kind: "comma", value: cell.replace(/[. \u00a0\u202f]/g, "").replace(",", ".") };
  }
  return null;
}

/**
 * The reading applied to one column. "unsure": a cell that is a number in only one reading is
 * typed by it, and a cell that differs between them stays text. "text": no cell becomes a
 * number (booleans are still read).
 */
export type CsvColumnReading = "plain" | "dot" | "comma" | "unsure" | "text";

function toNumber(plain: string, original: string): unknown {
  // More than 15 significant digits (long IDs, order numbers, 20-digit account codes)
  // cannot survive a JS number, so those stay strings instead of silently losing digits.
  const significant = plain.replace(/^-/, "").replace(".", "").replace(/^0+/, "");
  if (significant.length > 15) return original;
  const num = Number(plain);
  return Number.isFinite(num) ? num : original;
}

/**
 * One cell as a JSON value under a column reading. Exported for the reference tables of the
 * pages. Leading zeros ("007"), a plus sign, exponents and more than 15 digits stay text.
 */
export function typeCell(
  value: string,
  typed = true,
  reading: CsvColumnReading = "plain",
): unknown {
  if (!typed || value === "") return value;
  if (TRUE_WORDS.has(value)) return true;
  if (FALSE_WORDS.has(value)) return false;
  if (reading === "text") return value;
  const shape = shapeOf(value);
  if (!shape) return value;
  if (shape.kind === "both") {
    if (reading === "dot" || reading === "plain") {
      // "plain" keeps the old meaning of 12.500 (12.5) but never reads 12,500.
      if (reading === "plain" && value.includes(",")) return value;
      return toNumber(shape.dot, value);
    }
    return reading === "comma" ? toNumber(shape.comma, value) : value;
  }
  if (shape.kind === "any") return toNumber(shape.value, value);
  if (reading === "plain") return value;
  if (reading === "unsure" || reading === shape.kind) return toNumber(shape.value, value);
  return value;
}

/** What one column holds, gathered in a single pass over its cells. */
interface ColumnStats {
  /** A cell only the decimal point allows (3.50, 1,234,567). */
  dot: boolean;
  /** A cell only the decimal comma allows (1,5, 1 234,50, 1.234.567). */
  comma: boolean;
  /** 02134, 007: a code, not a number. */
  leadingZero: boolean;
  /** 192.168.100.137 */
  quad: boolean;
  /** Digits with two or more points that are no number: 1.10.2, 192.168.1.5, 12.03.2026. */
  badDots: boolean;
  /** 601 234 567 */
  spaceInteger: boolean;
  /** A number in some reading that is neither a dotted quad nor a space-grouped integer. */
  otherNumber: boolean;
  /** 12,500 or 1.250 */
  both: boolean;
}

function columnStats(rows: string[][], from: number, width: number): ColumnStats[] {
  const stats: ColumnStats[] = Array.from({ length: width }, () => ({
    dot: false,
    comma: false,
    leadingZero: false,
    quad: false,
    badDots: false,
    spaceInteger: false,
    otherNumber: false,
    both: false,
  }));
  for (let r = from; r < rows.length; r++) {
    const cells = rows[r];
    for (let c = 0; c < width && c < cells.length; c++) {
      const cell = cells[c];
      if (cell === "") continue;
      const first = cell.charCodeAt(0);
      if (!((first >= 48 && first <= 57) || first === 45)) continue; // a digit or "-"
      const st = stats[c];
      if (LEADING_ZERO.test(cell)) st.leadingZero = true;
      const shape = shapeOf(cell);
      if (MULTI_DOT.test(cell)) {
        if (isDottedQuad(cell)) {
          st.quad = true;
          continue; // an address is no evidence for any reading
        }
        if (!shape) st.badDots = true;
      }
      if (!shape) continue;
      if (shape.kind === "both") {
        st.both = true;
        st.otherNumber = true;
        continue;
      }
      if (SPACE_INTEGER.test(cell)) st.spaceInteger = true;
      else st.otherNumber = true;
      if (shape.kind === "dot") st.dot = true;
      else if (shape.kind === "comma") st.comma = true;
      else if (cell.length >= 3 && POINT_DECIMAL.test(cell)) st.dot = true;
    }
  }
  return stats;
}

/**
 * The reading of each column under `numbers`. In "auto", only the cells that one reading
 * alone allows count as evidence; a column with evidence for both is "unsure".
 */
function columnReadings(
  stats: ColumnStats[],
  width: number,
  numbers: CsvNumberFormat,
  delimiter: string,
): CsvColumnReading[] {
  if (numbers !== "auto") return new Array(width).fill(numbers);
  const fallback: CsvColumnReading =
    delimiter === "," ? "plain" : delimiter === ";" ? "comma" : "unsure";
  return stats.map((st) => {
    // Codes, addresses, versions and dates: the column is text, so none of it turns into a
    // number beside cells that stay strings.
    if (st.leadingZero || st.badDots || (st.quad && !st.otherNumber && !st.spaceInteger)) {
      return "text";
    }
    if (delimiter === ",") return "plain";
    // 601 234 567 with no other number in the column: phone numbers or codes.
    if (st.spaceInteger && !st.otherNumber) return "text";
    if (st.dot && st.comma) return "unsure";
    if (st.dot) return "dot";
    if (st.comma) return "comma";
    return fallback;
  });
}

interface CellNote {
  count: number;
  line: number;
  example: string;
  keys: string[];
}

/** Counts the cells of the chosen columns that `pick` selects, for one warning. */
function noteCells(
  grid: string[][],
  lines: number[],
  first: number,
  columns: number[],
  keyOf: (c: number) => string,
  pick: (cell: string, c: number) => boolean,
): CellNote | null {
  let count = 0;
  let line = 0;
  let example = "";
  const keys: string[] = [];
  for (const c of columns) {
    let found = false;
    for (let r = first; r < grid.length; r++) {
      const cell = grid[r][c];
      if (cell === undefined || !pick(cell, c)) continue;
      count += 1;
      found = true;
      if (!line || lines[r] < line) {
        line = lines[r];
        example = cell;
      }
    }
    if (found) keys.push(keyOf(c));
  }
  return count ? { count, line, example, keys } : null;
}

/** Sets an own property; a "__proto__" key must stay an ordinary key, not the prototype. */
function setOwn(obj: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    obj[key] = value;
  }
}

/**
 * `base`, or `base_2`, `base_3`… when taken. `next` remembers the next suffix to try for each
 * name, so a row of 40,000 equal headers is renamed in linear time.
 */
function uniqueKey(base: string, taken: Set<string>, next: Map<string, number>): string {
  if (!taken.has(base)) return base;
  let k = next.get(base) ?? 2;
  while (taken.has(`${base}_${k}`)) k++;
  next.set(base, k + 1);
  return `${base}_${k}`;
}

/** Splits "a.b.c" into a path, or null when the name is not a clean dotted path. */
function dottedPath(key: string): string[] | null {
  if (!key.includes(".")) return null;
  const parts = key.split(".");
  return parts.every((p) => p !== "") ? parts : null;
}

function serialize(records: unknown[], format: CsvOutputFormat, pretty: boolean): string {
  if (format === "jsonl") return records.map((r) => JSON.stringify(r)).join("\n");
  return JSON.stringify(records, null, pretty ? 2 : 0);
}

export function csvToJson(input: string, options: CsvToJsonOptions = {}): CsvToJsonResult {
  let text = input.replace(/^\uFEFF/, "");
  if (!text.trim()) return EMPTY;

  const header = options.header ?? true;
  const typed = options.typed ?? true;
  const trim = options.trim ?? false;
  const pretty = options.pretty ?? true;
  const format = options.format ?? "array";

  let firstLine = 1;
  const sep = sepLine(text);
  if (sep) {
    text = sep.rest;
    firstLine = 2;
  }
  const delimiter = options.delimiter || sep?.delimiter || detectDelimiter(text);
  const numbers = typed ? (options.numbers ?? "plain") : "plain";

  const parsed = parseCsv(text, delimiter, trim, firstLine);
  const grid = parsed.rows;
  if (grid.length === 0) return { ...EMPTY, delimiter };

  const warnings: CsvWarning[] = [];
  if (parsed.unclosedCount) {
    warnings.push({
      code: "unclosed-quote",
      count: parsed.unclosedCount,
      line: parsed.unclosedLine,
    });
  }
  let readings: CsvColumnReading[] = [];
  let stats: ColumnStats[] = [];
  // The cells only matter to the readings that look at whole columns.
  const needStats = numbers === "auto" || numbers === "comma";

  let records: unknown[];
  let columns: number;
  let keys: string[] = [];

  if (header) {
    const headers = grid[0];
    const taken = new Set<string>();
    const nextSuffix = new Map<string, number>();
    const renamed: Array<{ from: string; to: string }> = [];
    const empty: string[] = [];
    keys = headers.map((raw, col) => {
      const base = raw === "" ? `column_${col + 1}` : raw;
      const key = uniqueKey(base, taken, nextSuffix);
      taken.add(key);
      if (raw === "") empty.push(key);
      else if (key !== raw) renamed.push({ from: raw, to: key });
      return key;
    });

    // Cells beyond the header get keys of their own, unless every one of them is empty.
    const width = headers.length;
    let extraWidth = 0;
    let longCount = 0;
    let longLine = 0;
    let shortCount = 0;
    let shortLine = 0;
    for (let r = 1; r < grid.length; r++) {
      const cells = grid[r];
      if (cells.length < width) {
        shortCount += 1;
        if (!shortLine) shortLine = parsed.lines[r];
      } else if (cells.length > width) {
        let last = cells.length - 1;
        while (last >= width && cells[last] === "") last--;
        if (last >= width) {
          extraWidth = Math.max(extraWidth, last + 1 - width);
          longCount += 1;
          if (!longLine) longLine = parsed.lines[r];
        }
      }
    }
    const extraKeys: string[] = [];
    for (let x = 0; x < extraWidth; x++) {
      const key = uniqueKey(`column_${width + x + 1}`, taken, nextSuffix);
      taken.add(key);
      extraKeys.push(key);
    }
    keys = keys.concat(extraKeys);

    if (empty.length) warnings.push({ code: "empty-headers", keys: empty });
    if (renamed.length) warnings.push({ code: "duplicate-headers", renamed });
    if (shortCount) warnings.push({ code: "short-rows", count: shortCount, line: shortLine });
    if (longCount) {
      warnings.push({ code: "long-rows", count: longCount, line: longLine, keys: extraKeys });
    }

    // Nested paths, except those that clash with another column: "a" and "a.b", or
    // "a.b" and "a.b.c", cannot both be kept in one object.
    const paths: Array<string[] | null> = keys.map((k) => (options.nested ? dottedPath(k) : null));
    if (options.nested) {
      // A clash: a column's full path is a proper prefix of another's, or the other way round.
      const full = new Set<string>();
      const prefixes = new Set<string>();
      keys.forEach((k, c) => {
        const path = paths[c] ?? [k];
        full.add(path.join("\u0000"));
        for (let p = 1; p < path.length; p++) prefixes.add(path.slice(0, p).join("\u0000"));
      });
      const conflicts: string[] = [];
      paths.forEach((path, c) => {
        if (!path) return;
        let clash = prefixes.has(path.join("\u0000"));
        for (let p = 1; p < path.length && !clash; p++) {
          clash = full.has(path.slice(0, p).join("\u0000"));
        }
        if (clash) {
          conflicts.push(keys[c]);
          paths[c] = null;
        }
      });
      if (conflicts.length) warnings.push({ code: "nest-conflict", keys: conflicts });
    }

    stats = needStats ? columnStats(grid, 1, keys.length) : [];
    readings = columnReadings(stats, keys.length, numbers, delimiter);
    records = new Array(grid.length - 1);
    for (let r = 1; r < grid.length; r++) {
      const cells = grid[r];
      const obj: Record<string, unknown> = {};
      for (let c = 0; c < keys.length; c++) {
        const value = typeCell(cells[c] ?? "", typed, readings[c]);
        const path = paths[c];
        if (!path) {
          setOwn(obj, keys[c], value);
          continue;
        }
        let node = obj;
        for (let p = 0; p < path.length - 1; p++) {
          const seg = path[p];
          let next = Object.hasOwn(node, seg) ? node[seg] : undefined;
          if (next === undefined) {
            next = {};
            setOwn(node, seg, next);
          }
          node = next as Record<string, unknown>;
        }
        setOwn(node, path[path.length - 1], value);
      }
      records[r - 1] = obj;
    }
    columns = keys.length;
  } else {
    columns = grid.reduce((max, cells) => Math.max(max, cells.length), 0);
    stats = needStats ? columnStats(grid, 0, columns) : [];
    readings = columnReadings(stats, columns, numbers, delimiter);
    records = grid.map((cells) => cells.map((cell, c) => typeCell(cell, typed, readings[c])));
  }

  const first = header ? 1 : 0;
  const keyOf = (c: number) => (header ? keys[c] : `column_${c + 1}`);
  const columnsWhere = (test: (c: number) => boolean) =>
    readings.map((_, c) => c).filter((c) => test(c));
  const note = (
    code: "ambiguous-numbers" | "assumed-comma" | "grouped-text" | "dotted-numbers",
    columns: number[],
    pick: (cell: string, c: number) => boolean,
  ) => {
    if (!columns.length) return;
    const found = noteCells(grid, parsed.lines, first, columns, keyOf, pick);
    if (found) warnings.push({ code, ...found });
  };
  const isBoth = (cell: string) => cell.length >= 5 && shapeOf(cell)?.kind === "both";
  // Cells left as text because the column does not say which reading it uses.
  note(
    "ambiguous-numbers",
    columnsWhere((c) => readings[c] === "unsure"),
    isBoth,
  );
  if (numbers === "auto" && delimiter === ";") {
    // The semicolon habit decided these columns; say so, as a tab file would.
    note(
      "assumed-comma",
      columnsWhere((c) => readings[c] === "comma" && !stats[c].comma),
      isBoth,
    );
  }
  if (numbers === "auto" && delimiter !== ",") {
    note(
      "grouped-text",
      columnsWhere((c) => readings[c] === "text" && stats[c].spaceInteger && !stats[c].otherNumber),
      (cell) => SPACE_INTEGER.test(cell),
    );
  }
  if (numbers === "comma") {
    // An explicit 1.234,5 reads 192.168.100.137 as a number: say so.
    note(
      "dotted-numbers",
      columnsWhere((c) => stats[c].quad || stats[c].badDots),
      (cell) => MULTI_DOT.test(cell) && typeof typeCell(cell, true, "comma") === "number",
    );
  }

  if (parsed.strayCount) {
    warnings.push({ code: "stray-quotes", count: parsed.strayCount, line: parsed.strayLine });
  }

  const json = serialize(records, format, pretty);
  const limit = options.previewRecords;
  const truncated = limit !== undefined && records.length > limit;
  return {
    json,
    preview: truncated ? serialize(records.slice(0, limit), format, pretty) : json,
    truncated,
    rows: records.length,
    columns,
    delimiter,
    keys,
    warnings,
    error: "",
  };
}

export interface DecodedCsv {
  text: string;
  /** "utf-8", "utf-16le", "utf-16be", "windows-1251" or "windows-1252". */
  encoding: string;
}

/**
 * Reads the bytes of a .csv file. UTF-8 (with or without a BOM) and UTF-16 with a BOM are
 * read as they are. Anything else is a legacy code page: Russian Excel saves "CSV" in
 * Windows-1251, Western Excel in Windows-1252. The two are told apart by where the bytes
 * 0xC0–0xFF stand: a Cyrillic word is made of them alone ("Да", "ИП"), while an accented Latin
 * letter sits inside a word of ASCII letters ("Chloé", "Åsa"). Returns null for a binary file
 * (NUL bytes without a UTF-16 BOM).
 */
export function decodeCsvFile(bytes: Uint8Array): DecodedCsv | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  }
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    // TextDecoder drops a UTF-8 BOM by itself.
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    const encoding = looksCyrillic(bytes.subarray(0, 1 << 20)) ? "windows-1251" : "windows-1252";
    return { text: new TextDecoder(encoding).decode(bytes), encoding };
  }
}

/** A letter byte of Windows-1251 Cyrillic: А–я (0xC0–0xFF), Ё (0xA8), ё (0xB8). */
const isHighLetter = (b: number) => b >= 0xc0 || b === 0xa8 || b === 0xb8;
const isAsciiLetter = (b: number) => (b >= 65 && b <= 90) || (b >= 97 && b <= 122);

function looksCyrillic(sample: Uint8Array): boolean {
  let cyrillic = 0;
  let latin = 0;
  // Runs break a tie of letters: Åsa, Malmö, Örjan and one "ÅÄÖ" are three Latin runs to one.
  let cyrillicRuns = 0;
  let latinRuns = 0;
  let i = 0;
  while (i < sample.length) {
    if (!isHighLetter(sample[i])) {
      i++;
      continue;
    }
    const start = i;
    while (i < sample.length && isHighLetter(sample[i])) i++;
    const touchesAscii =
      (start > 0 && isAsciiLetter(sample[start - 1])) ||
      (i < sample.length && isAsciiLetter(sample[i]));
    if (touchesAscii) {
      latin += i - start;
      latinRuns += 1;
    } else {
      cyrillic += i - start;
      cyrillicRuns += 1;
    }
  }
  if (cyrillic === 0) return false;
  return cyrillic > latin || (cyrillic === latin && cyrillicRuns >= latinRuns);
}

/** "orders.csv" → "orders.json" (or ".jsonl"); no name gives "data.json". */
export function jsonFileName(name: string, format: CsvOutputFormat = "array"): string {
  const base = name.replace(/\.(csv|tsv|txt)$/i, "").trim();
  return `${base || "data"}.${format === "jsonl" ? "jsonl" : "json"}`;
}
