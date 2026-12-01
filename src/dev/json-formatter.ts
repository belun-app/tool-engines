/**
 * JSON pretty-printer, minifier and validator that never changes the data.
 *
 * The input is re-indented token by token, so numbers (big integers, `1.0`, `1e400`, `-0`)
 * and strings (including backslash-u escapes) are copied exactly as written, and duplicate
 * keys and key order are kept. `JSON.parse` is the judge of validity; a strict parser of our
 * own explains a failure (code, line, column, plain-English message) and builds a lossless
 * tree for sorting keys and the tree view. `repairJSON` turns almost-JSON (JS object
 * literals, Python dicts, comments, trailing commas, a truncated response) into JSON and
 * lists what it changed.
 */

export interface FormatResult {
  formatted: string | null;
  error: string | null;
  isValid: boolean;
  /**
   * Set when the input is valid JSON but its pretty-printed text would be longer than
   * `MAX_PRETTY_LENGTH`: "depth" when indentation fills it (thousands of nested brackets),
   * "size" when the data itself is that long. `formatted` is null then; the compact form is
   * still available.
   */
  limit?: "depth" | "size";
}

/**
 * Longest pretty-printed text, in UTF-16 code units. Indentation grows with the square of the
 * nesting depth, so a few kilobytes of brackets can ask for a string no JavaScript engine can
 * hold (V8 stops at 2^29 - 24, its 32-bit builds at 2^28 - 16).
 */
export const MAX_PRETTY_LENGTH = 2 ** 27;

const LIMIT_ERRORS: Record<NonNullable<FormatResult["limit"]>, string> = {
  depth: "Valid JSON, but too deeply nested to pretty-print.",
  size: "Valid JSON, but too large to pretty-print.",
};

/** `JSON.parse` error message for invalid input, or null when the input is valid JSON. */
function parseError(input: string): string | null {
  try {
    JSON.parse(input);
    return null;
  } catch (e) {
    if (e instanceof SyntaxError) return e.message;
    // Not a verdict on the input: the built-in parser ran out of stack on deep nesting
    // (a RangeError; InternalError in Firefox). Our parser has no recursion, so it decides.
    const parsed = parseJSON(input);
    return parsed.ok ? null : parsed.error.message;
  }
}

/** Indent unit the way `JSON.stringify` reads its `space` argument (at most 10 characters). */
function indentUnit(indent: number | string): string {
  if (typeof indent === "string") return indent.slice(0, 10);
  const n = Math.min(10, Math.max(0, Math.floor(Number.isFinite(indent) ? indent : 0)));
  return " ".repeat(n);
}

const isWs = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;

/** Offset just past the string that opens at `i` (valid JSON, so the closing quote exists). */
function stringEnd(input: string, i: number): number {
  let j = i + 1;
  while (true) {
    const quote = input.indexOf('"', j);
    if (quote < 0) return input.length;
    let k = quote - 1;
    while (k > i && input.charCodeAt(k) === 0x5c) k--;
    if ((quote - k) % 2 === 1) return quote + 1;
    j = quote + 1;
  }
}

/**
 * Re-indent valid JSON text. One linear pass with no recursion, so any nesting depth that
 * `JSON.parse` accepts is fine. Layout matches `JSON.stringify(value, null, unit)`. Returns
 * the limit it hit instead when the text would be longer than `MAX_PRETTY_LENGTH`.
 */
function reindent(input: string, unit: string): string | { limit: "depth" | "size" } {
  const out: string[] = [];
  const n = input.length;
  // Line break plus indentation, by depth.
  const breaks: string[] = [];
  let length = 0;
  let indentation = 0;
  let depth = 0;
  let i = 0;
  // After an opening bracket the line break is written lazily, so that `{}` and `[]`
  // stay on one line as JSON.stringify writes them.
  let pendingOpen = false;
  const newline = () => {
    if (!unit) return;
    let text = breaks[depth];
    if (text === undefined) {
      text = `\n${unit.repeat(depth)}`;
      breaks[depth] = text;
    }
    indentation += text.length;
    out.push(text);
  };
  const flushOpen = () => {
    if (pendingOpen) {
      pendingOpen = false;
      newline();
    }
  };
  while (i < n) {
    const c = input.charCodeAt(i);
    if (isWs(c)) {
      i++;
      continue;
    }
    if (c === 0x7b || c === 0x5b) {
      flushOpen();
      out.push(c === 0x7b ? "{" : "[");
      length++;
      depth++;
      pendingOpen = true;
      i++;
    } else if (c === 0x7d || c === 0x5d) {
      depth--;
      if (pendingOpen) pendingOpen = false;
      else newline();
      out.push(c === 0x7d ? "}" : "]");
      length++;
      i++;
    } else if (c === 0x2c) {
      out.push(",");
      length++;
      newline();
      i++;
    } else if (c === 0x3a) {
      out.push(unit ? ": " : ":");
      length += unit ? 2 : 1;
      i++;
    } else {
      // A string, a number or a literal (true / false / null): copy the lexeme verbatim.
      flushOpen();
      let j = i;
      if (c === 0x22) j = stringEnd(input, i);
      else while (j < n && !isWs(input.charCodeAt(j)) && !",:]}".includes(input[j])) j++;
      out.push(input.slice(i, j));
      length += j - i;
      i = j;
    }
    // The compact form is never longer than the input, so only indented text can overflow.
    if (unit && length + indentation > MAX_PRETTY_LENGTH)
      return { limit: indentation > length ? "depth" : "size" };
  }
  return out.join("");
}

/** Format result for text known to be valid. */
function layOut(input: string, unit: string): FormatResult {
  const r = reindent(input, unit);
  if (typeof r === "string") return { formatted: r, error: null, isValid: true };
  return { formatted: null, error: LIMIT_ERRORS[r.limit], isValid: true, limit: r.limit };
}

function run(input: string, unit: string): FormatResult {
  const error = parseError(input);
  if (error !== null) return { formatted: null, error, isValid: false };
  return layOut(input, unit);
}

/**
 * Pretty-print JSON with `indent` spaces (or an indent string, as `JSON.stringify` takes
 * it); 0 gives the compact form. Number and string lexemes are kept verbatim.
 */
export function formatJSON(input: string, indent: number | string = 2): FormatResult {
  return run(input, indentUnit(indent));
}

/** Remove all insignificant whitespace; number and string lexemes are kept verbatim. */
export function minifyJSON(input: string): FormatResult {
  return run(input, "");
}

export function validateJSON(input: string): { isValid: boolean; error: string | null } {
  const error = parseError(input);
  return { isValid: error === null, error };
}

// ---------------------------------------------------------------------------------------------
// Locating errors: a strict JSON parser that says where the input breaks and why, in words a
// person can act on ("Trailing comma", "Single quotes"), with a line and column. `JSON.parse`
// stays the judge of validity; this parser only explains the failure and builds a lossless tree
// (raw lexemes) for the tree view and for sorting keys.
// ---------------------------------------------------------------------------------------------

export type JsonErrorCode =
  | "empty"
  | "unexpected-end"
  | "trailing-comma"
  | "extra-comma"
  | "missing-comma"
  | "missing-colon"
  | "missing-value"
  | "single-quote"
  | "smart-quote"
  | "unquoted-key"
  | "unquoted-string"
  | "bad-literal"
  | "non-json-value"
  | "comment"
  | "bad-number"
  | "unclosed-string"
  | "control-char"
  | "bad-escape"
  | "invisible-char"
  | "mismatched-bracket"
  | "extra-data"
  | "unexpected-char";

export interface JsonError {
  code: JsonErrorCode;
  /** Plain-English explanation (templates in `JSON_ERROR_TEMPLATES`). */
  message: string;
  /** The offending text: `'`, `True`, `012`, `U+00A0`; "" at the end of the input. */
  token: string;
  /** What fits instead: `null` for `None`, `}]` for an early end, `"key"` for an unquoted key. */
  expected: string;
  /** UTF-16 offset of the problem in the input. */
  offset: number;
  /** 1-based line and column (column counted in UTF-16 code units, as editors do). */
  line: number;
  column: number;
}

/** English messages; `{t}` is the token and `{e}` the expected text. */
export const JSON_ERROR_TEMPLATES: Record<JsonErrorCode, string> = {
  empty: "The input is empty.",
  "unexpected-end": "The JSON ends too early: close it with {e}.",
  "trailing-comma": "Trailing comma: JSON allows no comma after the last item. Delete it.",
  "extra-comma": "Extra comma with no value before it. Delete it.",
  "missing-comma": "Missing comma before {t}.",
  "missing-colon": 'Expected ":" after the property name, found {t}.',
  "missing-value": 'A value is missing after ":". Write one, or null.',
  "single-quote": "Single quotes are not JSON: put strings and keys in double quotes.",
  "smart-quote": 'Curly quote {t}: JSON needs straight double quotes (").',
  "unquoted-key": "The property name {t} is not in double quotes: write {e}.",
  "unquoted-string": "{t} is not a JSON value: text goes in double quotes, {e}.",
  "bad-literal": "{t} is not JSON: write {e} in lowercase.",
  "non-json-value": "{t} is not allowed in JSON: use null or a string.",
  comment: "Comments (// and /* */) are not allowed in JSON.",
  "bad-number":
    "{t} is not a valid JSON number: no leading zeros, plus sign, hex or bare decimal point.",
  "unclosed-string": 'This string is never closed: add the closing ".',
  "control-char":
    "A raw {t} inside a string must be escaped (\\n for a line break, \\t for a tab).",
  "bad-escape": '{t} is not a JSON escape: use \\" \\\\ \\/ \\b \\f \\n \\r \\t or \\uXXXX.',
  "invisible-char": "Invisible character {t} between tokens: replace it with a normal space.",
  "mismatched-bracket": "{t} does not close the open bracket: expected {e}.",
  "extra-data": "Unexpected {t} after the end of the JSON. Remove it, or wrap the values in [ ].",
  "unexpected-char": "Unexpected character {t}.",
};

/** Fill an error template (English or a translation) with the error's token and expected text. */
export function fillErrorTemplate(
  template: string,
  error: Pick<JsonError, "token" | "expected">,
): string {
  return template.replace(/\{t\}/g, error.token).replace(/\{e\}/g, error.expected);
}

export type JsonNode =
  | { type: "object"; entries: JsonEntry[] }
  | { type: "array"; items: JsonNode[] }
  | { type: "string" | "number" | "boolean" | "null"; raw: string };

/** An object member. `key` is the raw key with its quotes and escapes, as written. */
export interface JsonEntry {
  key: string;
  value: JsonNode;
}

export type ParseResult = { ok: true; root: JsonNode } | { ok: false; error: JsonError };

/** 1-based line and column of a UTF-16 offset. */
export function lineColumn(input: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  const end = Math.min(offset, input.length);
  for (let i = 0; i < end; i++) {
    if (input.charCodeAt(i) === 0x0a) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: end - lineStart + 1 };
}

const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const isWordStart = (c: string | undefined) => c !== undefined && /[A-Za-z_$]/.test(c);
const isSmartQuote = (c: number) =>
  c === 0x201c || c === 0x201d || c === 0x201e || c === 0x2018 || c === 0x2019;
/** Characters that look like a space but are not JSON whitespace. */
const isInvisible = (c: number) =>
  c === 0xa0 ||
  c === 0xfeff ||
  c === 0x2028 ||
  c === 0x2029 ||
  c === 0x3000 ||
  (c >= 0x2000 && c <= 0x200b);
const codePoint = (c: number) => `U+${c.toString(16).toUpperCase().padStart(4, "0")}`;

const LITERAL_FIX: Record<string, string> = {
  True: "true",
  TRUE: "true",
  False: "false",
  FALSE: "false",
  None: "null",
  NULL: "null",
  Null: "null",
  nil: "null",
  Nil: "null",
};
const NON_JSON = new Set(["NaN", "Infinity", "-Infinity", "+Infinity", "undefined"]);

/** Run of number-ish characters from `i` (for error tokens). */
function numberRun(s: string, i: number): string {
  const m = /^[+-]?[0-9A-Za-z._]*/.exec(s.slice(i, i + 40));
  return m?.[0] || (s[i] ?? "");
}

/** The lexeme at `i`, shortened, for messages: a string, a word, a number or one character. */
function lexemeAt(s: string, i: number): string {
  if (s[i] === '"') {
    const close = s.indexOf('"', i + 1);
    const text = close < 0 ? s.slice(i, i + 24) : s.slice(i, close + 1);
    return text.length > 24 ? `${text.slice(0, 23)}…` : text;
  }
  if (/[A-Za-z0-9_$+.-]/.test(s[i] ?? "")) return numberRun(s, i);
  return s[i] ?? "";
}

/** End offset of a strict JSON number starting at `i`, or -1. */
function strictNumberEnd(s: string, i: number): number {
  let j = i;
  if (s[j] === "-") j++;
  if (s[j] === "0") {
    j++;
    if (isDigit(s[j])) return -1;
  } else if (isDigit(s[j])) {
    while (isDigit(s[j])) j++;
  } else return -1;
  if (s[j] === ".") {
    j++;
    if (!isDigit(s[j])) return -1;
    while (isDigit(s[j])) j++;
  }
  if (s[j] === "e" || s[j] === "E") {
    j++;
    if (s[j] === "+" || s[j] === "-") j++;
    if (!isDigit(s[j])) return -1;
    while (isDigit(s[j])) j++;
  }
  if (j < s.length && !isWs(s.charCodeAt(j)) && !",]}:".includes(s[j])) return -1;
  return j;
}

const HEX4 = /^[0-9A-Fa-f]{4}$/;

/**
 * Strict parse with a precise, explained error. Iterative (an explicit stack), so any nesting
 * depth works. The tree keeps every lexeme as written.
 */
export function parseJSON(input: string): ParseResult {
  const n = input.length;
  type Container = Extract<JsonNode, { type: "object" | "array" }>;
  type Frame = { node: Container; closer: "}" | "]" };
  const stack: Frame[] = [];
  type State = "value" | "key" | "colon" | "after" | "done";
  // Widened on purpose: `afterValue` sets it from a closure, which narrowing does not see.
  let state = "value" as State;
  let lastComma = -1;
  let pendingKey = "";
  let root: JsonNode | null = null;
  let i = 0;

  const fail = (code: JsonErrorCode, offset: number, token: string, expected = ""): ParseResult => {
    const { line, column } = lineColumn(input, offset);
    const message = fillErrorTemplate(JSON_ERROR_TEMPLATES[code], { token, expected });
    return { ok: false, error: { code, message, token, expected, offset, line, column } };
  };
  const add = (node: JsonNode) => {
    const top = stack[stack.length - 1];
    if (!top) root = node;
    else if (top.node.type === "object") top.node.entries.push({ key: pendingKey, value: node });
    else top.node.items.push(node);
  };
  const afterValue = () => {
    state = stack.length ? "after" : "done";
  };
  /** Scan a double-quoted string at `i`; returns its end offset or a failure. */
  const scanString = (): number | ParseResult => {
    let j = i + 1;
    while (j < n) {
      const c = input.charCodeAt(j);
      if (c === 0x22) return j + 1;
      if (c === 0x5c) {
        const e = input[j + 1];
        if (e === undefined) break;
        if (e === "u") {
          if (!HEX4.test(input.slice(j + 2, j + 6)))
            return fail("bad-escape", j, input.slice(j, Math.min(n, j + 6)));
          j += 6;
          continue;
        }
        if (!'"\\/bfnrt'.includes(e)) return fail("bad-escape", j, `\\${e}`);
        j += 2;
        continue;
      }
      if (c < 0x20) return fail("control-char", j, codePoint(c));
      j++;
    }
    return fail("unclosed-string", i, '"');
  };
  const wordAt = (from: number) =>
    /^[A-Za-z_$][\w$]*/.exec(input.slice(from, from + 40))?.[0] ?? "";

  while (true) {
    while (i < n && isWs(input.charCodeAt(i))) i++;
    if (i >= n) break;
    const ch = input[i];
    const code = input.charCodeAt(i);
    if (ch === "/" && (input[i + 1] === "/" || input[i + 1] === "*"))
      return fail("comment", i, input.slice(i, i + 2));
    if (isInvisible(code)) return fail("invisible-char", i, codePoint(code));
    const top = stack[stack.length - 1];

    if (state === "done") return fail("extra-data", i, lexemeAt(input, i));

    if (state === "after" && top) {
      if (ch === ",") {
        lastComma = i;
        state = top.node.type === "object" ? "key" : "value";
        i++;
        continue;
      }
      if (ch === "}" || ch === "]") {
        if (ch !== top.closer) return fail("mismatched-bracket", i, ch, top.closer);
        stack.pop();
        i++;
        afterValue();
        continue;
      }
      if (/["'{[\-0-9A-Za-z_$]/.test(ch) || isSmartQuote(code))
        return fail("missing-comma", i, lexemeAt(input, i));
      return fail("unexpected-char", i, ch);
    }

    if (state === "colon") {
      if (ch === ":") {
        state = "value";
        i++;
        continue;
      }
      return fail("missing-colon", i, lexemeAt(input, i));
    }

    if (state === "key") {
      if (ch === '"') {
        const end = scanString();
        if (typeof end !== "number") return end;
        pendingKey = input.slice(i, end);
        i = end;
        state = "colon";
        continue;
      }
      if (ch === "}") {
        if (lastComma >= 0) return fail("trailing-comma", lastComma, ",");
        stack.pop();
        i++;
        afterValue();
        continue;
      }
      if (ch === "'") return fail("single-quote", i, ch);
      if (isSmartQuote(code)) return fail("smart-quote", i, ch);
      if (ch === ",") return fail("extra-comma", i, ch);
      if (isWordStart(ch) || isDigit(ch) || ch === "-") {
        const word = isWordStart(ch) ? wordAt(i) : numberRun(input, i);
        return fail("unquoted-key", i, word, JSON.stringify(word));
      }
      if (ch === "]") return fail("mismatched-bracket", i, ch, "}");
      return fail("unexpected-char", i, ch);
    }

    // state === "value"
    if (ch === "{" || ch === "[") {
      const node: Container =
        ch === "{" ? { type: "object", entries: [] } : { type: "array", items: [] };
      add(node);
      stack.push({ node, closer: ch === "{" ? "}" : "]" });
      state = ch === "{" ? "key" : "value";
      lastComma = -1;
      i++;
      continue;
    }
    if (ch === '"') {
      const end = scanString();
      if (typeof end !== "number") return end;
      add({ type: "string", raw: input.slice(i, end) });
      i = end;
      afterValue();
      continue;
    }
    if (ch === "-" || isDigit(ch)) {
      if (input.startsWith("-Infinity", i)) return fail("non-json-value", i, "-Infinity", "null");
      const end = strictNumberEnd(input, i);
      if (end < 0) return fail("bad-number", i, numberRun(input, i));
      add({ type: "number", raw: input.slice(i, end) });
      i = end;
      afterValue();
      continue;
    }
    if (isWordStart(ch)) {
      const word = wordAt(i);
      if (word === "true" || word === "false" || word === "null") {
        add({ type: word === "null" ? "null" : "boolean", raw: word });
        i += word.length;
        afterValue();
        continue;
      }
      if (LITERAL_FIX[word]) return fail("bad-literal", i, word, LITERAL_FIX[word]);
      if (NON_JSON.has(word)) return fail("non-json-value", i, word, "null");
      return fail("unquoted-string", i, word, JSON.stringify(word));
    }
    if (ch === "]" && top?.node.type === "array") {
      if (lastComma >= 0) return fail("trailing-comma", lastComma, ",");
      stack.pop();
      i++;
      afterValue();
      continue;
    }
    if (ch === "}" && top?.node.type === "object") return fail("missing-value", i, ch);
    if (ch === ",")
      return fail(top?.node.type === "object" ? "missing-value" : "extra-comma", i, ch);
    if (ch === "'") return fail("single-quote", i, ch);
    if (isSmartQuote(code)) return fail("smart-quote", i, ch);
    if (ch === "+" && input.startsWith("+Infinity", i))
      return fail("non-json-value", i, "+Infinity", "null");
    if (ch === "." || ch === "+") return fail("bad-number", i, numberRun(input, i));
    if ((ch === "}" || ch === "]") && top) return fail("mismatched-bracket", i, ch, top.closer);
    return fail("unexpected-char", i, ch);
  }

  if (state === "done" && root) return { ok: true, root };
  if (!stack.length) return fail("empty", n, "");
  const closers = stack.map((f) => f.closer).reverse();
  const open =
    closers.length > 24
      ? `${closers.slice(0, 23).join("")}… (${closers.length})`
      : closers.join("");
  return fail("unexpected-end", n, "", open);
}

/** Location for a `JSON.parse` message when the strict parser disagrees (should not happen). */
function nativeError(input: string, message: string): JsonError {
  const m = /position (\d+)/.exec(message);
  const offset = m ? Math.min(Number(m[1]), input.length) : 0;
  const { line, column } = lineColumn(input, offset);
  return { code: "unexpected-char", message, token: "", expected: "", offset, line, column };
}

/** Located, explained error for invalid input; null when `JSON.parse` accepts it. */
export function locateError(input: string): JsonError | null {
  const native = parseError(input);
  if (native === null) return null;
  const parsed = parseJSON(input);
  return parsed.ok ? nativeError(input, native) : parsed.error;
}

// ---------------------------------------------------------------------------------------------
// Sorting keys
// ---------------------------------------------------------------------------------------------

/** Decoded text of a raw JSON string lexeme. */
export function decodeJsonString(raw: string): string {
  try {
    return JSON.parse(raw) as string;
  } catch {
    return raw;
  }
}

/** Compact JSON text of a tree, keys optionally sorted (code-unit order, stable). Iterative. */
export function writeCompact(root: JsonNode, sortKeys = false): string {
  const out: string[] = [];
  type Frame = { keys: (string | null)[]; values: JsonNode[]; i: number; close: string };
  const stack: Frame[] = [];
  const emit = (node: JsonNode) => {
    if (node.type === "object") {
      let entries = node.entries;
      if (sortKeys) {
        const decoded = entries.map((e) => decodeJsonString(e.key));
        const order = entries.map((_, k) => k);
        order.sort((a, b) => (decoded[a] < decoded[b] ? -1 : decoded[a] > decoded[b] ? 1 : a - b));
        entries = order.map((k) => node.entries[k]);
      }
      out.push("{");
      stack.push({
        keys: entries.map((e) => e.key),
        values: entries.map((e) => e.value),
        i: 0,
        close: "}",
      });
    } else if (node.type === "array") {
      out.push("[");
      stack.push({ keys: node.items.map(() => null), values: node.items, i: 0, close: "]" });
    } else out.push(node.raw);
  };
  emit(root);
  while (stack.length) {
    const f = stack[stack.length - 1];
    if (f.i >= f.values.length) {
      out.push(f.close);
      stack.pop();
      continue;
    }
    if (f.i > 0) out.push(",");
    const key = f.keys[f.i];
    if (key !== null) out.push(key, ":");
    emit(f.values[f.i++]);
  }
  return out.join("");
}

export interface FormatOptions {
  /** Sort object keys A→Z at every level (array order is kept). */
  sortKeys?: boolean;
}

/**
 * `formatJSON` with options, and an error that carries a line, a column and an explanation.
 * `indent` 0 gives the compact form.
 */
export function formatJSONWith(
  input: string,
  indent: number | string = 2,
  options: FormatOptions = {},
): FormatResult & { detail: JsonError | null } {
  const unit = indentUnit(indent);
  const detail = locateError(input);
  if (detail) return { formatted: null, error: detail.message, isValid: false, detail };
  if (options.sortKeys) {
    const parsed = parseJSON(input);
    if (parsed.ok) return { ...layOut(writeCompact(parsed.root, true), unit), detail: null };
  }
  return { ...layOut(input, unit), detail: null };
}

// ---------------------------------------------------------------------------------------------
// Statistics and paths
// ---------------------------------------------------------------------------------------------

export interface JsonStats {
  objects: number;
  arrays: number;
  keys: number;
  /** Scalar values: strings that are not keys, numbers, booleans and nulls. */
  values: number;
  /** Deepest nesting of objects and arrays (a lone scalar is 0). */
  depth: number;
}

/** Counts for valid JSON text, from one linear scan (duplicate keys are counted). */
export function jsonStats(input: string): JsonStats {
  const s: JsonStats = { objects: 0, arrays: 0, keys: 0, values: 0, depth: 0 };
  let depth = 0;
  const n = input.length;
  let i = 0;
  while (i < n) {
    const ch = input[i];
    if (ch === "{" || ch === "[") {
      if (ch === "{") s.objects++;
      else s.arrays++;
      depth++;
      if (depth > s.depth) s.depth = depth;
      i++;
    } else if (ch === "}" || ch === "]") {
      depth--;
      i++;
    } else if (ch === '"') {
      i = stringEnd(input, i);
      while (i < n && isWs(input.charCodeAt(i))) i++;
      if (input[i] === ":") s.keys++;
      else s.values++;
    } else if (isWs(input.charCodeAt(i)) || ch === "," || ch === ":") {
      i++;
    } else {
      s.values++;
      while (i < n && !isWs(input.charCodeAt(i)) && !",:]}".includes(input[i])) i++;
    }
  }
  return s;
}

/**
 * Path of a child in JSONPath notation (RFC 9535): `$.users[0].name`, `$["first name"]`.
 * `key` is a decoded property name or an array index.
 */
export function childPath(parent: string, key: string | number): string {
  if (typeof key === "number") return `${parent}[${key}]`;
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)
    ? `${parent}.${key}`
    : `${parent}[${JSON.stringify(key)}]`;
}

// ---------------------------------------------------------------------------------------------
// Repair: turn almost-JSON (JavaScript object literals, Python dicts, JSON with comments, LLM
// output in a code fence, a truncated response) into valid JSON, and say what was changed.
// ---------------------------------------------------------------------------------------------

export type JsonFixCode =
  | "code-fence"
  | "jsonp"
  | "comment"
  | "trailing-comma"
  | "extra-comma"
  | "missing-comma"
  | "missing-colon"
  | "missing-value"
  | "missing-key"
  | "single-quote"
  | "smart-quote"
  | "unquoted-key"
  | "unquoted-string"
  | "python-literal"
  | "non-json-value"
  | "bad-number"
  | "control-char"
  | "bad-escape"
  | "invisible-char"
  | "unclosed"
  | "unclosed-string"
  | "extra-bracket"
  | "wrapped-array"
  | "unexpected-char";

export interface JsonFix {
  code: JsonFixCode;
  count: number;
}

export interface RepairResult {
  /**
   * Repaired JSON, laid out with the requested indent (compact when that would be longer than
   * `MAX_PRETTY_LENGTH`); null when nothing valid came out.
   */
  repaired: string | null;
  /** What was changed, in order of first occurrence. Empty when the input was already valid. */
  fixes: JsonFix[];
  isValid: boolean;
  /** Error left in the repaired text (or the empty-input error); null on success. */
  error: JsonError | null;
}

type Tok =
  | { k: "p"; ch: string; start: number; end: number }
  | { k: "s"; json: string; start: number; end: number }
  | { k: "w"; text: string; start: number; end: number }
  | { k: "x"; start: number; end: number };

type FixFn = (code: JsonFixCode, count?: number) => void;

const CONTROL_ESCAPES: Record<number, string> = {
  8: "\\b",
  9: "\\t",
  10: "\\n",
  12: "\\f",
  13: "\\r",
};

/** Read a string opened by `"`, `'` or a curly quote and return it as a valid JSON string. */
function readLooseString(s: string, i: number, fix: FixFn): { json: string; end: number } {
  const open = s.charCodeAt(i);
  const curlyDouble = open === 0x201c || open === 0x201d || open === 0x201e;
  const isClose = (c: number) => {
    if (open === 0x22) return c === 0x22;
    if (open === 0x27) return c === 0x27;
    if (curlyDouble) return c === 0x201c || c === 0x201d || c === 0x22;
    return c === 0x2018 || c === 0x2019;
  };
  if (open === 0x27) fix("single-quote");
  else if (open !== 0x22) fix("smart-quote");
  const n = s.length;
  const parts: string[] = ['"'];
  let j = i + 1;
  let from = j;
  const flush = (to: number) => {
    if (to > from) parts.push(s.slice(from, to));
  };
  while (j < n) {
    const c = s.charCodeAt(j);
    if (isClose(c)) {
      flush(j);
      parts.push('"');
      return { json: parts.join(""), end: j + 1 };
    }
    if (c === 0x5c) {
      flush(j);
      const e = s[j + 1];
      if (e !== undefined && '"\\/bfnrt'.includes(e)) {
        parts.push(`\\${e}`);
        j += 2;
      } else if (e === "u" && HEX4.test(s.slice(j + 2, j + 6))) {
        parts.push(s.slice(j, j + 6));
        j += 6;
      } else if (e === "'") {
        parts.push("'");
        j += 2;
        if (open !== 0x27) fix("bad-escape");
      } else {
        parts.push("\\\\");
        j += 1;
        fix("bad-escape");
      }
      from = j;
      continue;
    }
    if (c === 0x0a || c === 0x0d) {
      // A line break inside a string usually means the closing quote is missing, when the
      // next line starts like JSON ("key", } or ]). Close the string at the line end, before a
      // trailing comma that belongs outside it.
      const nl = c === 0x0d && s.charCodeAt(j + 1) === 0x0a ? j + 2 : j + 1;
      const next = /^[ \t]*(\S)/.exec(s.slice(nl, nl + 80));
      if (next && /["}\]]/.test(next[1])) {
        let k = j;
        while (k > from && (s[k - 1] === " " || s[k - 1] === "\t")) k--;
        const end = k > from && s[k - 1] === "," ? k - 1 : k;
        flush(end);
        parts.push('"');
        fix("unclosed-string");
        return { json: parts.join(""), end };
      }
    }
    if (c === 0x22) {
      flush(j);
      parts.push('\\"');
      j++;
      from = j;
      continue;
    }
    if (c < 0x20) {
      flush(j);
      parts.push(CONTROL_ESCAPES[c] ?? `\\u${c.toString(16).padStart(4, "0")}`);
      fix("control-char");
      j++;
      from = j;
      continue;
    }
    j++;
  }
  flush(n);
  parts.push('"');
  fix("unclosed-string");
  return { json: parts.join(""), end: n };
}

const WORD = /[\p{L}\p{N}_$+.-]+/uy;

function tokenize(s: string, fix: FixFn): Tok[] {
  const toks: Tok[] = [];
  const n = s.length;
  let i = 0;
  while (i < n) {
    const c = s.charCodeAt(i);
    const ch = s[i];
    if (isWs(c)) {
      i++;
    } else if (isInvisible(c)) {
      fix("invisible-char");
      i++;
    } else if ((ch === "/" && s[i + 1] === "/") || ch === "#") {
      const e = s.indexOf("\n", i);
      i = e < 0 ? n : e;
      fix("comment");
    } else if (ch === "/" && s[i + 1] === "*") {
      const e = s.indexOf("*/", i + 2);
      i = e < 0 ? n : e + 2;
      fix("comment");
    } else if ("{}[]:,=;".includes(ch)) {
      toks.push({ k: "p", ch, start: i, end: i + 1 });
      i++;
    } else if (ch === '"' || ch === "'" || isSmartQuote(c)) {
      const r = readLooseString(s, i, fix);
      toks.push({ k: "s", json: r.json, start: i, end: r.end });
      i = r.end;
    } else {
      WORD.lastIndex = i;
      const m = WORD.exec(s);
      if (m) {
        toks.push({ k: "w", text: m[0], start: i, end: i + m[0].length });
        i += m[0].length;
      } else {
        toks.push({ k: "x", start: i, end: i + 1 });
        i++;
      }
    }
  }
  return toks;
}

const NUM_STRICT = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** A lenient number (`+1`, `.5`, `5.`, `007`, `0xFF`, `1_000`) as a JSON number, or null. */
function looseNumber(t: string): string | null {
  if (NUM_STRICT.test(t)) return t;
  let x = t.replace(/(\d)_(?=\d)/g, "$1");
  if (x.startsWith("+")) x = x.slice(1);
  const neg = x.startsWith("-");
  if (neg) x = x.slice(1);
  if (/^0[xX][0-9a-fA-F]+$/.test(x)) return `${neg ? "-" : ""}${BigInt(x).toString()}`;
  const m = /^(\d*)(?:\.(\d*))?([eE][+-]?\d+)?$/.exec(x);
  if (!m || (!m[1] && !m[2])) return null;
  const int = m[1].replace(/^0+(?=\d)/, "") || "0";
  const out = `${neg ? "-" : ""}${int}${m[2] ? `.${m[2]}` : ""}${m[3] ?? ""}`;
  return NUM_STRICT.test(out) ? out : null;
}

/** JSON for a bare word in value position, and the fix it needed (if any). */
function wordValue(text: string): { json: string; fix: JsonFixCode | null } {
  if (text === "true" || text === "false" || text === "null") return { json: text, fix: null };
  if (LITERAL_FIX[text]) return { json: LITERAL_FIX[text], fix: "python-literal" };
  if (NON_JSON.has(text)) return { json: "null", fix: "non-json-value" };
  const num = looseNumber(text);
  if (num !== null) return { json: num, fix: num === text ? null : "bad-number" };
  return { json: JSON.stringify(text), fix: "unquoted-string" };
}

/**
 * Repair almost-JSON. Valid input comes back re-indented with no fixes. Everything is local
 * and deterministic: the same input always gives the same output and the same fix list.
 */
export function repairJSON(input: string, indent: number | string = 2): RepairResult {
  const unit = indentUnit(indent);
  const laidOut = (text: string) => layOut(text, unit).formatted ?? layOut(text, "").formatted;
  if (parseError(input) === null)
    return { repaired: laidOut(input), fixes: [], isValid: true, error: null };

  const counts = new Map<JsonFixCode, number>();
  const fix: FixFn = (code, count = 1) => counts.set(code, (counts.get(code) ?? 0) + count);

  let s = input;
  // The first Markdown code block, wherever it is (chat answers put prose around it), closed
  // or not (a cut-off answer).
  const fence = /(?:^|\n)[ \t]*```[^\n]*\n([\s\S]*?)(?:\n[ \t]*```|$)/.exec(s);
  if (fence) {
    s = fence[1];
    fix("code-fence");
  }
  const jsonp = /^\s*[A-Za-z_$][\w$.]*\s*\(([\s\S]*)\)\s*;?\s*$/.exec(s);
  if (jsonp && /^\s*[[{]/.test(jsonp[1])) {
    s = jsonp[1];
    fix("jsonp");
  }
  const toks = tokenize(s, fix);

  type Ctx = { obj: boolean; state: "key" | "colon" | "value" | "after"; comma: boolean };
  const out: string[] = [];
  const stack: Ctx[] = [];
  let done = false;
  let wrapped = false;
  let topComma = false;

  const finishValue = () => {
    const top = stack[stack.length - 1];
    if (top) {
      top.state = "after";
      top.comma = false;
    } else done = true;
  };
  const closeTop = () => {
    const top = stack.pop();
    if (!top) return;
    if (top.obj && top.state === "colon") {
      out.push(":null");
      fix("missing-value");
    } else if (top.obj && top.state === "value") {
      out.push("null");
      fix("missing-value");
    } else if (top.comma) fix("trailing-comma");
    out.push(top.obj ? "}" : "]");
    finishValue();
  };
  /** A closing bracket that does not match the innermost open one. */
  const closeWith = (ch: string) => {
    const wantObj = ch === "}";
    let k = stack.length - 1;
    while (k >= 0 && stack[k].obj !== wantObj) k--;
    if (k < 0) {
      fix("extra-bracket");
      return;
    }
    fix("unclosed", stack.length - 1 - k);
    while (stack.length > k) closeTop();
  };
  /** Consecutive words on one line, separated by spaces only: `John Smith`. */
  const gather = (idx: number): [string, number] => {
    let last = idx;
    while (
      toks[last + 1]?.k === "w" &&
      /^[ \t]+$/.test(s.slice(toks[last].end, toks[last + 1].start))
    )
      last++;
    return [s.slice(toks[idx].start, toks[last].end), last];
  };
  const isValueStart = (t: Tok) =>
    t.k === "s" || t.k === "w" || (t.k === "p" && "{[".includes(t.ch));
  const emitValue = (idx: number): number => {
    const t = toks[idx];
    if (t.k === "p") {
      out.push(t.ch);
      stack.push({ obj: t.ch === "{", state: t.ch === "{" ? "key" : "value", comma: false });
      return idx;
    }
    if (t.k === "s") {
      out.push(t.json);
      finishValue();
      return idx;
    }
    if (t.k !== "w") return idx;
    let last = idx;
    let v = wordValue(t.text);
    if (v.fix === "unquoted-string") {
      const [text, end] = gather(idx);
      last = end;
      v = { json: JSON.stringify(text), fix: "unquoted-string" };
    }
    if (v.fix) fix(v.fix);
    out.push(v.json);
    finishValue();
    return last;
  };

  for (let idx = 0; idx < toks.length; idx++) {
    const t = toks[idx];
    const p = t.k === "p" ? t.ch : "";
    const isComma = p === "," || p === ";";
    if (t.k === "x") {
      fix("unexpected-char");
      continue;
    }
    const top = stack[stack.length - 1];
    if (!top) {
      if (isValueStart(t)) {
        if (done) {
          if (!wrapped) {
            out.unshift("[");
            wrapped = true;
            fix("wrapped-array");
          }
          out.push(",");
        }
        topComma = false;
        idx = emitValue(idx);
      } else if (p === "}" || p === "]") fix("extra-bracket");
      else if (isComma && done) topComma = true;
      else fix(isComma ? "extra-comma" : "unexpected-char");
      continue;
    }
    if (top.obj) {
      if (top.state === "key") {
        if (t.k === "s" || t.k === "w") {
          let key: string;
          if (t.k === "s") key = t.json;
          else {
            const [text, last] = gather(idx);
            idx = last;
            key = JSON.stringify(text);
            fix("unquoted-key");
          }
          if (top.comma) out.push(",");
          top.comma = false;
          out.push(key);
          top.state = "colon";
        } else if (p === "}") closeTop();
        else if (p === "]") closeWith(p);
        else if (isComma) fix("extra-comma");
        else if (p === "{" || p === "[") {
          if (top.comma) out.push(",");
          top.comma = false;
          out.push('"":');
          fix("missing-key");
          top.state = "value";
          idx--;
        } else fix("unexpected-char");
      } else if (top.state === "colon") {
        if (p === ":" || p === "=") {
          if (p === "=") fix("missing-colon");
          out.push(":");
          top.state = "value";
        } else if (isValueStart(t)) {
          fix("missing-colon");
          out.push(":");
          top.state = "value";
          idx--;
        } else if (p === "}") closeTop();
        else if (isComma) {
          out.push(":null");
          fix("missing-value");
          top.state = "key";
          top.comma = true;
        } else if (p === "]") closeWith(p);
        else fix("unexpected-char");
      } else if (top.state === "value") {
        if (isValueStart(t)) idx = emitValue(idx);
        else if (p === "}") closeTop();
        else if (isComma) {
          out.push("null");
          fix("missing-value");
          top.state = "key";
          top.comma = true;
        } else if (p === "]") closeWith(p);
        else fix("unexpected-char");
      } else if (isComma) {
        top.state = "key";
        top.comma = true;
      } else if (p === "}") closeTop();
      else if (p === "]") closeWith(p);
      else if (isValueStart(t)) {
        fix("missing-comma");
        top.state = "key";
        top.comma = true;
        idx--;
      } else fix("unexpected-char");
      continue;
    }
    // Array.
    if (top.state === "value") {
      if (isValueStart(t)) {
        if (top.comma) out.push(",");
        top.comma = false;
        idx = emitValue(idx);
      } else if (p === "]") closeTop();
      else if (isComma) fix("extra-comma");
      else if (p === "}") closeWith(p);
      else fix("unexpected-char");
    } else if (isComma) {
      top.state = "value";
      top.comma = true;
    } else if (p === "]") closeTop();
    else if (p === "}") closeWith(p);
    else if (isValueStart(t)) {
      fix("missing-comma");
      top.state = "value";
      top.comma = true;
      idx--;
    } else fix("unexpected-char");
  }
  if (stack.length) {
    fix("unclosed", stack.length);
    while (stack.length) closeTop();
  }
  if (topComma) fix("trailing-comma");
  if (wrapped) out.push("]");

  const compact = out.join("");
  const fixes = [...counts].map(([code, count]) => ({ code, count }));
  const error = locateError(compact);
  if (error) return { repaired: null, fixes, isValid: false, error };
  return { repaired: laidOut(compact), fixes, isValid: true, error: null };
}

/**
 * The input line around `offset`, cut to `width` characters with an ellipsis, and the caret
 * column (0-based) under the problem. Tabs become one space so the caret lines up.
 */
export function errorExcerpt(
  input: string,
  offset: number,
  width = 80,
): { text: string; caret: number } {
  const start = input.lastIndexOf("\n", offset - 1) + 1;
  let end = input.indexOf("\n", offset);
  if (end < 0) end = input.length;
  const line = input.slice(start, end).replace(/\r$/, "");
  let caret = offset - start;
  let from = 0;
  if (line.length > width) from = Math.max(0, Math.min(caret - (width >> 1), line.length - width));
  let text = line.slice(from, from + width).replace(/\t/g, " ");
  caret -= from;
  if (from > 0) {
    text = `…${text}`;
    caret += 1;
  }
  if (from + width < line.length) text += "…";
  return { text, caret: Math.min(caret, text.length) };
}

export interface TextPage {
  from: number;
  to: number;
}

/** How far a page start may move back to reach the start of its line. */
const PAGE_SNAP = 200;

/**
 * Part of a long text to put on screen: about `size` characters from `start`. It starts and
 * ends at a line break when one is near, and never splits a surrogate pair.
 */
export function textPage(text: string, start: number, size: number): TextPage {
  const n = text.length;
  const inPair = (k: number) => k > 0 && k < n && (text.charCodeAt(k) & 0xfc00) === 0xdc00;
  let from = Math.max(0, Math.min(Math.floor(start), n));
  if (from > 0) {
    const back = text.slice(Math.max(0, from - PAGE_SNAP), from);
    const lf = back.lastIndexOf("\n");
    if (lf >= 0) from -= back.length - lf - 1;
    else if (back.length === from) from = 0;
    else if (inPair(from)) from--;
  }
  let to = Math.min(n, from + size);
  if (to < n) {
    const half = from + (size >> 1);
    const lf = text.slice(half, to).lastIndexOf("\n");
    if (lf >= 0) to = half + lf + 1;
    else if (inPair(to)) to--;
  }
  return { from, to };
}
