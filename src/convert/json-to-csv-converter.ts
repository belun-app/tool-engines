/**
 * Converts JSON to CSV: an array of objects, one object, an API response that wraps the
 * records in a property ({"data": [...]}) or JSON Lines (one object per line). The header
 * row is the union of keys; nested objects can be flattened into dotted columns
 * (address.city); numbers are copied as written, so 19-digit IDs keep every digit.
 *
 * The input is read by a small JSON parser of its own instead of `JSON.parse`: it keeps
 * each number's source text and reports errors with a code, line and column that a page
 * can put into words in its own language.
 */

/** A JSON number kept as its source text ("1867234567890123457", "1.50", "2e3"). */
export class JsonNumber {
  constructor(readonly raw: string) {}
}

/** An object keeps its key order; a repeated key keeps its first place and its last value. */
export type JsonObject = Map<string, JsonValue>;
export type JsonValue = string | boolean | null | JsonNumber | JsonValue[] | JsonObject;

export type JsonErrorCode =
  | "unexpected-char"
  | "unexpected-end"
  | "trailing-comma"
  | "unterminated-string"
  | "control-char"
  | "bad-escape"
  | "bad-number"
  | "expected-key"
  | "expected-colon"
  | "expected-comma"
  | "too-deep";

export interface JsonErrorInfo {
  code: JsonErrorCode;
  /** 1-based line and column of the place the parser stopped. */
  line: number;
  column: number;
  /** The character found there ("" at the end of the text). */
  found: string;
}

/** Nesting deeper than this is refused instead of overflowing the stack. */
export const MAX_DEPTH = 500;

/** Excel and Google Sheets keep 15 significant digits; longer integers lose their tail there. */
export const SPREADSHEET_DIGITS = 15;

export class JsonSyntaxError extends Error {
  constructor(readonly info: JsonErrorInfo) {
    super(errorMessage(info));
    this.name = "JsonSyntaxError";
  }
}

function errorMessage({ code, line, column, found }: JsonErrorInfo): string {
  const at = `line ${line}, column ${column}`;
  const shown = found ? `"${found}"` : "the end of the text";
  switch (code) {
    case "unexpected-end":
      return `The JSON ends too early (${at}): a bracket, brace or quote is not closed.`;
    case "trailing-comma":
      return `Comma before a closing bracket at ${at}: JSON does not allow a trailing comma.`;
    case "unterminated-string":
      return `The string that starts at ${at} has no closing double quote.`;
    case "control-char":
      return `Line break or control character inside a string at ${at}: write it as \\n.`;
    case "bad-escape":
      return `Invalid escape sequence at ${at}.`;
    case "bad-number":
      return `Invalid number at ${at}.`;
    case "expected-key":
      return `Expected a key in double quotes at ${at}, found ${shown}.`;
    case "expected-colon":
      return `Expected ":" after the key at ${at}, found ${shown}.`;
    case "expected-comma":
      return `Expected a comma or a closing bracket at ${at}, found ${shown}.`;
    case "too-deep":
      return `The JSON is nested more than ${MAX_DEPTH} levels deep (${at}).`;
    default:
      return `Unexpected ${shown} at ${at}.`;
  }
}

/** Shows a character so it can be read in a message: control characters as U+000A. */
function showChar(ch: string): string {
  if (!ch) return "";
  const code = ch.codePointAt(0) ?? 0;
  return code < 32 || code === 127 ? `U+${code.toString(16).toUpperCase().padStart(4, "0")}` : ch;
}

function positionOf(text: string, index: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let k = text.indexOf("\n"); k !== -1 && k < index; k = text.indexOf("\n", k + 1)) {
    line++;
    lineStart = k + 1;
  }
  return { line, column: index - lineStart + 1 };
}

const NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

/**
 * Parses JSON text into values, keeping numbers as their source text. Several top-level
 * values (JSON Lines, or objects separated by commas without the outer brackets) come back
 * as several items. Throws `JsonSyntaxError`.
 */
export function parseJsonValues(text: string): JsonValue[] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const n = s.length;
  let i = 0;

  const fail = (code: JsonErrorCode, at: number): never => {
    const { line, column } = positionOf(s, at);
    throw new JsonSyntaxError({ code, line, column, found: showChar(s.charAt(at)) });
  };

  const skipSpace = (): void => {
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) i++;
      else break;
    }
  };

  const readString = (): string => {
    const start = i;
    i++;
    let out = "";
    let chunk = i;
    for (;;) {
      if (i >= n) return fail("unterminated-string", start);
      const c = s.charCodeAt(i);
      if (c === 34) {
        out += s.slice(chunk, i);
        i++;
        return out;
      }
      if (c === 92) {
        out += s.slice(chunk, i);
        const esc = s.charAt(i + 1);
        if (esc === "u") {
          const hex = s.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) return fail("bad-escape", i);
          out += String.fromCharCode(Number.parseInt(hex, 16));
          i += 6;
        } else if (esc in ESCAPES) {
          out += ESCAPES[esc];
          i += 2;
        } else {
          return fail(i + 1 >= n ? "unterminated-string" : "bad-escape", i + 1 >= n ? start : i);
        }
        chunk = i;
        continue;
      }
      if (c < 32) return fail("control-char", i);
      i++;
    }
  };

  const readNumber = (): JsonNumber => {
    NUMBER_RE.lastIndex = i;
    const m = NUMBER_RE.exec(s);
    const end = m ? i + m[0].length : i;
    // "01", "1.", "1e", "-", "12px": a number glued to more number-like characters.
    if (!m || /[0-9A-Za-z.+-]/.test(s.charAt(end))) return fail("bad-number", i);
    i = end;
    return new JsonNumber(m[0]);
  };

  const readValue = (depth: number): JsonValue => {
    if (i >= n) return fail("unexpected-end", i);
    if (depth > MAX_DEPTH) return fail("too-deep", i);
    const c = s.charCodeAt(i);
    if (c === 123) return readObject(depth + 1);
    if (c === 91) return readArray(depth + 1);
    if (c === 34) return readString();
    if (c === 45 || (c >= 48 && c <= 57)) return readNumber();
    if (s.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (s.startsWith("false", i)) {
      i += 5;
      return false;
    }
    if (s.startsWith("null", i)) {
      i += 4;
      return null;
    }
    return fail("unexpected-char", i);
  };

  /** After a comma: a closing bracket here is a trailing comma, the end is an early end. */
  const afterComma = (comma: number, close: number): void => {
    skipSpace();
    if (i >= n) fail("unexpected-end", i);
    if (s.charCodeAt(i) === close) fail("trailing-comma", comma);
  };

  const readObject = (depth: number): JsonObject => {
    i++;
    const obj: JsonObject = new Map();
    skipSpace();
    if (s.charCodeAt(i) === 125) {
      i++;
      return obj;
    }
    for (;;) {
      if (i >= n) return fail("unexpected-end", i);
      if (s.charCodeAt(i) !== 34) return fail("expected-key", i);
      const key = readString();
      skipSpace();
      if (i >= n) return fail("unexpected-end", i);
      if (s.charCodeAt(i) !== 58) return fail("expected-colon", i);
      i++;
      skipSpace();
      const value = readValue(depth);
      // A repeated key keeps its first place and takes the last value, as in JSON.parse.
      obj.set(key, value);
      skipSpace();
      if (i >= n) return fail("unexpected-end", i);
      const c = s.charCodeAt(i);
      if (c === 125) {
        i++;
        return obj;
      }
      if (c !== 44) return fail("expected-comma", i);
      const comma = i;
      i++;
      afterComma(comma, 125);
    }
  };

  const readArray = (depth: number): JsonValue[] => {
    i++;
    const arr: JsonValue[] = [];
    skipSpace();
    if (s.charCodeAt(i) === 93) {
      i++;
      return arr;
    }
    for (;;) {
      arr.push(readValue(depth));
      skipSpace();
      if (i >= n) return fail("unexpected-end", i);
      const c = s.charCodeAt(i);
      if (c === 93) {
        i++;
        return arr;
      }
      if (c !== 44) return fail("expected-comma", i);
      const comma = i;
      i++;
      afterComma(comma, 93);
    }
  };

  const values: JsonValue[] = [];
  skipSpace();
  while (i < n) {
    values.push(readValue(0));
    skipSpace();
    // Objects pasted with commas between them but without the outer [ ] are taken as a list.
    if (i < n && s.charCodeAt(i) === 44) {
      i++;
      skipSpace();
    }
  }
  return values;
}

/** Compact JSON text of a value, numbers exactly as they were written. */
export function stringifyJson(value: JsonValue): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof JsonNumber) return value.raw;
  if (Array.isArray(value)) return `[${value.map(stringifyJson).join(",")}]`;
  const parts: string[] = [];
  for (const [key, item] of value) parts.push(`${JSON.stringify(key)}:${stringifyJson(item)}`);
  return `{${parts.join(",")}}`;
}

function isObject(value: JsonValue): value is JsonObject {
  return value instanceof Map;
}

/** An array whose items are all objects: the shape that becomes rows. */
function isRecordList(value: JsonValue): value is JsonObject[] {
  return Array.isArray(value) && value.length > 0 && value.every(isObject);
}

export interface RecordsCandidate {
  /** Keys from the top-level object down to the array, e.g. ["data"] or ["response", "items"]. */
  path: string[];
  /** Number of objects in that array. */
  count: number;
}

/** Arrays of objects inside an object, up to three levels down, in document order. */
export function findRecordLists(root: JsonObject, maxLevels = 3): RecordsCandidate[] {
  const found: RecordsCandidate[] = [];
  const walk = (obj: JsonObject, path: string[]): void => {
    for (const [key, value] of obj) {
      const here = [...path, key];
      if (isRecordList(value)) found.push({ path: here, count: value.length });
      else if (isObject(value) && here.length < maxLevels) walk(value, here);
    }
  };
  walk(root, []);
  return found;
}

function valueAt(root: JsonObject, path: readonly string[]): JsonValue | undefined {
  let cur: JsonValue | undefined = root;
  for (const key of path) {
    if (!cur || !isObject(cur)) return undefined;
    cur = cur.get(key);
  }
  return cur;
}

export interface JsonToCsvOptions {
  /** Field separator. Defaults to a comma. Use ";" or "\t" for other dialects. */
  delimiter?: string;
  /** Whether to emit a header row built from the object keys. Defaults to true. */
  includeHeader?: boolean;
  /** Nested objects become columns with dotted names (address.city). Defaults to false. */
  flatten?: boolean;
  /**
   * With `flatten`: "json" keeps an array as JSON text in one cell (the default); "columns"
   * gives every item its own column (tags.0, tags.1).
   */
  arrays?: "json" | "columns";
  /** Write numbers with a decimal comma (1,5) for spreadsheets in comma-decimal locales. */
  decimalComma?: boolean;
  /**
   * Put an apostrophe before text that starts with =, +, -, @, tab or carriage return, so a
   * spreadsheet shows it as text instead of running it as a formula. Numbers are not touched.
   */
  escapeFormulas?: boolean;
  /**
   * Where the rows are when the input is one object: the path of an array of objects inside
   * it (from `candidates`), `null` for the object itself as one row, or undefined to pick
   * the largest array of objects automatically.
   */
  recordsPath?: string[] | null;
}

export type JsonToCsvSource = "array" | "object" | "wrapper" | "lines" | "value";

export interface JsonToCsvResult {
  csv: string;
  /** Number of data rows (header row not counted). */
  rows: number;
  /** Number of columns in the output. */
  columns: number;
  /** Non-empty (English) when the input could not be converted. */
  error: string;
  /** Code and position of a syntax error, for a message in the page's language. */
  errorInfo: JsonErrorInfo | null;
  /** "empty" for an empty array, "no-keys" when every object is empty. */
  notice: "" | "empty" | "no-keys";
  /** What the rows came from. */
  source: JsonToCsvSource | "";
  /** With source "wrapper": the path of the array that became the rows. */
  recordsPath: string[] | null;
  /** Arrays of objects found inside a top-level object (for a "rows from" choice). */
  candidates: RecordsCandidate[];
  /** Integers longer than 15 digits, copied exactly; spreadsheets round them on opening. */
  longNumbers: number;
}

const EMPTY: JsonToCsvResult = {
  csv: "",
  rows: 0,
  columns: 0,
  error: "",
  errorInfo: null,
  notice: "",
  source: "",
  recordsPath: null,
  candidates: [],
  longNumbers: 0,
};

const FORMULA_START = /^[=+\-@\t\r]/;

function escapeField(field: string, delimiter: string): string {
  const mustQuote =
    field.includes(delimiter) ||
    field.includes('"') ||
    field.includes("\n") ||
    field.includes("\r");
  return mustQuote ? `"${field.replace(/"/g, '""')}"` : field;
}

function isLongInteger(raw: string): boolean {
  if (/[.eE]/.test(raw)) return false;
  const digits = raw.replace(/^-?0*/, "");
  return digits.length > SPREADSHEET_DIGITS;
}

export function jsonToCsv(input: string, options: JsonToCsvOptions = {}): JsonToCsvResult {
  const delimiter = options.delimiter ?? ",";
  const includeHeader = options.includeHeader ?? true;
  const flatten = options.flatten ?? false;
  const arraysAsColumns = flatten && options.arrays === "columns";
  const decimalComma = options.decimalComma ?? false;
  const escapeFormulas = options.escapeFormulas ?? false;

  if (!input.trim()) return EMPTY;

  let values: JsonValue[];
  try {
    values = parseJsonValues(input);
  } catch (err) {
    if (err instanceof JsonSyntaxError)
      return { ...EMPTY, error: err.message, errorInfo: err.info };
    throw err;
  }
  if (values.length === 0) return EMPTY;

  // Normalise the input into a list of rows.
  let items: JsonValue[];
  let source: JsonToCsvSource;
  let recordsPath: string[] | null = null;
  let candidates: RecordsCandidate[] = [];
  const [first] = values;
  if (values.length > 1) {
    items = values;
    source = "lines";
  } else if (Array.isArray(first)) {
    items = first;
    source = "array";
  } else if (isObject(first)) {
    candidates = findRecordLists(first);
    let path: string[] | null = null;
    if (options.recordsPath === undefined) {
      // The largest array of objects; the first one on a tie.
      let best: RecordsCandidate | null = null;
      for (const c of candidates) if (!best || c.count > best.count) best = c;
      path = best ? best.path : null;
    } else if (options.recordsPath !== null) {
      const wanted = options.recordsPath.join("\u0000");
      path = candidates.some((c) => c.path.join("\u0000") === wanted) ? options.recordsPath : null;
    }
    const list = path ? valueAt(first, path) : undefined;
    if (path && list && isRecordList(list)) {
      items = list;
      source = "wrapper";
      recordsPath = path;
    } else {
      items = [first];
      source = "object";
    }
  } else {
    items = [first];
    source = "value";
  }

  const base = { ...EMPTY, source, recordsPath, candidates };
  if (items.length === 0) return { ...base, notice: "empty" };

  let longNumbers = 0;
  const countLong = (value: JsonValue): void => {
    if (value instanceof JsonNumber) {
      if (isLongInteger(value.raw)) longNumbers++;
    } else if (Array.isArray(value)) {
      for (const item of value) countLong(item);
    } else if (isObject(value)) {
      for (const item of value.values()) countLong(item);
    }
  };
  const cellText = (value: JsonValue): string => {
    if (value === null) return "";
    if (typeof value === "string") {
      return escapeFormulas && FORMULA_START.test(value) ? `'${value}` : value;
    }
    if (typeof value === "boolean") return value ? "true" : "false";
    if (value instanceof JsonNumber) {
      if (isLongInteger(value.raw)) longNumbers++;
      return decimalComma ? value.raw.replace(".", ",") : value.raw;
    }
    // Nested objects and arrays stay JSON text so a cell never loses data.
    countLong(value);
    return stringifyJson(value);
  };

  const flattenInto = (row: Map<string, string>, prefix: string, value: JsonValue): void => {
    if (isObject(value) && value.size > 0) {
      for (const [key, item] of value) flattenInto(row, prefix ? `${prefix}.${key}` : key, item);
      return;
    }
    if (Array.isArray(value) && arraysAsColumns && value.length > 0) {
      value.forEach((item, idx) => flattenInto(row, `${prefix}.${idx}`, item));
      return;
    }
    // Empty objects and arrays keep their column, with an empty cell.
    const empty =
      (isObject(value) && value.size === 0) || (Array.isArray(value) && arraysAsColumns);
    row.set(prefix, empty ? "" : cellText(value));
  };

  const allObjects = items.every(isObject);
  const headers: string[] = [];
  const rowCells: Map<string, string>[] = [];

  if (allObjects) {
    const seen = new Set<string>();
    for (const item of items as JsonObject[]) {
      const row = new Map<string, string>();
      if (flatten) {
        for (const [key, value] of item) flattenInto(row, key, value);
      } else {
        for (const [key, value] of item) row.set(key, cellText(value));
      }
      for (const key of row.keys()) {
        if (!seen.has(key)) {
          seen.add(key);
          headers.push(key);
        }
      }
      rowCells.push(row);
    }
    if (headers.length === 0) return { ...base, notice: "no-keys" };
  } else {
    // Mixed or primitive/array data collapses to a single "value" column.
    headers.push("value");
    for (const item of items) rowCells.push(new Map([["value", cellText(item)]]));
  }

  const escapeHeader = (h: string): string =>
    escapeField(escapeFormulas && FORMULA_START.test(h) ? `'${h}` : h, delimiter);
  const lines: string[] = [];
  if (includeHeader) lines.push(headers.map(escapeHeader).join(delimiter));
  for (const row of rowCells) {
    lines.push(headers.map((h) => escapeField(row.get(h) ?? "", delimiter)).join(delimiter));
  }

  return {
    ...base,
    csv: lines.join("\r\n"),
    rows: rowCells.length,
    columns: headers.length,
    longNumbers,
  };
}
