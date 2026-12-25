/**
 * Converts JSON to YAML and YAML back to JSON.
 *
 * JSON is read by the JSON to CSV converter's parser, which keeps every number as written
 * (a 19-digit ID keeps its digits) and reports errors with a code, line and column. Several
 * top-level JSON values (JSON Lines) become several YAML documents separated by "---".
 *
 * YAML is read by a parser of its own for YAML 1.2 (core schema): block and flow
 * collections, plain scalars over several lines, single- and double-quoted strings with
 * every escape (\x41, \u00e9, \N …), literal and folded block scalars, comments, anchors,
 * aliases and merge keys (<<), the standard !!str tag, and files with several documents
 * ("---"), which become a JSON array. Numbers reach the JSON digit for digit.
 *
 * Errors and notes come back in English or Russian.
 */

import {
  type JsonErrorInfo,
  JsonNumber,
  type JsonObject,
  JsonSyntaxError,
  type JsonValue,
  MAX_DEPTH as MAX_JSON_DEPTH,
  parseJsonValues,
} from "./json-to-csv-converter.js";

export { JsonNumber };
export type { JsonObject, JsonValue };

export type JsonYamlDirection = "json-to-yaml" | "yaml-to-json";
export type JsonYamlLang = "en" | "ru";

/** Spaces per nesting level in the output, YAML and JSON alike. */
export type JsonYamlIndent = 2 | 4;
export const JSON_YAML_INDENTS: readonly JsonYamlIndent[] = [2, 4];

export interface JsonYamlOptions {
  /** 2 (default) or 4 spaces per level. */
  indent?: JsonYamlIndent;
}

export interface JsonYamlResult {
  output: string;
  /** The error in words, in the requested language; "" when the conversion worked. */
  error: string;
  /** "json:<code>" or "yaml:<code>" of the error, for tests and analytics; "" when none. */
  errorCode: string;
  /** Line of the error (1-based), 0 when it has none. */
  errorLine: number;
  /** Things the reader should know about a correct result (several documents, .inf). */
  notice: string;
  /** Documents (YAML) or top-level values (JSON) in the input. */
  documents: number;
  outputLines: number;
  outputCharacters: number;
}

const EMPTY_RESULT: JsonYamlResult = {
  output: "",
  error: "",
  errorCode: "",
  errorLine: 0,
  notice: "",
  documents: 0,
  outputLines: 0,
  outputCharacters: 0,
};

/** Deepest nesting of sequences and mappings the YAML parser accepts. */
export const MAX_YAML_DEPTH = 1000;
/** Deepest nesting of JSON the JSON to YAML direction accepts (the shared JSON parser). */
export { MAX_JSON_DEPTH };
/**
 * Values in the JSON built from YAML that uses aliases; aliases that expand past this are
 * refused. Without an alias the JSON is no bigger than the YAML, so no limit applies.
 */
export const MAX_JSON_NODES = 1_000_000;
/** Characters of the JSON built from YAML: an alias of one long string can repeat it. */
export const MAX_JSON_CHARS = 50_000_000;

export function convertJsonYaml(
  input: string,
  direction: JsonYamlDirection,
  lang: JsonYamlLang = "en",
  options: JsonYamlOptions = {},
): JsonYamlResult {
  const indent = options.indent === 4 ? 4 : 2;
  if (!input.trim()) {
    return { ...EMPTY_RESULT };
  }

  try {
    let output: string;
    let documents: number;
    const notices: string[] = [];
    if (direction === "json-to-yaml") {
      const values = parseJsonValues(input);
      documents = values.length;
      const ind = makeIndent(indent);
      const lines: string[] = [];
      values.forEach((v, i) => {
        if (i) lines.push("---");
        writeNode(fromPlain(v), 0, ind, lines);
      });
      output = yamlText(lines, endsInBlock(fromPlain(values[values.length - 1])));
      if (values.length > 1) notices.push(fill(NOTES[lang].values, { n: values.length }));
      const dup = firstRepeatedKey(input);
      if (dup) notices.push(fill(NOTES[lang].repeatedKey, dup));
    } else {
      const parsed = parseYamlDocuments(input);
      documents = parsed.documents.length;
      const value =
        documents === 0 ? null : documents === 1 ? parsed.documents[0] : parsed.documents;
      output = stringifyJsonPretty(value, indent, parsed.aliases > 0);
      if (documents > 1) notices.push(fill(NOTES[lang].documents, { n: documents }));
      for (const special of parsed.specials) notices.push(fill(NOTES[lang].special, special));
    }
    return {
      ...EMPTY_RESULT,
      output,
      notice: notices.join(" "),
      documents,
      outputLines: output ? output.split("\n").length : 0,
      outputCharacters: output.length,
    };
  } catch (err) {
    if (err instanceof JsonSyntaxError) {
      const hint = looksLikeYaml(input) ? ` ${NOTES[lang].looksYaml}` : "";
      return {
        ...EMPTY_RESULT,
        error: jsonErrorText(err.info, lang) + hint,
        errorCode: `json:${err.info.code}`,
        errorLine: err.info.line,
      };
    }
    if (err instanceof YamlError) {
      return {
        ...EMPTY_RESULT,
        error: yamlErrorText(err.info, lang),
        errorCode: `yaml:${err.info.code}`,
        errorLine: err.info.line,
      };
    }
    // Anything else is a fault of this converter, not of the text: say so in the page's
    // language instead of showing the engine's own English message.
    return { ...EMPTY_RESULT, error: NOTES[lang].internal, errorCode: "internal" };
  }
}

/**
 * The first key repeated inside one object of valid JSON text. The shared JSON parser keeps
 * the last value, as JSON.parse does, so the YAML would lose the earlier one without a word.
 */
export function firstRepeatedKey(text: string): { key: string; line: number } | null {
  const objects: (Set<string> | null)[] = [];
  let expectKey = false;
  let line = 1;
  const n = text.length;
  for (let i = 0; i < n; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 10) line += 1;
    else if (c === 123) {
      objects.push(new Set());
      expectKey = true;
    } else if (c === 91) {
      objects.push(null);
      expectKey = false;
    } else if (c === 125 || c === 93) {
      objects.pop();
      expectKey = false;
    } else if (c === 44) {
      expectKey = objects.length > 0 && objects[objects.length - 1] !== null;
    } else if (c === 34) {
      const start = i;
      let escaped = false;
      for (i += 1; i < n; i += 1) {
        const d = text.charCodeAt(i);
        if (d === 92) {
          escaped = true;
          i += 1;
        } else if (d === 34) break;
      }
      if (!expectKey) continue;
      expectKey = false;
      const raw = text.slice(start + 1, i);
      const key = escaped ? (JSON.parse(text.slice(start, i + 1)) as string) : raw;
      const keys = objects[objects.length - 1];
      if (!keys) continue;
      if (keys.has(key)) return { key, line };
      keys.add(key);
    }
  }
  return null;
}

export type DecodedTextFile =
  | { text: string; encoding: "utf-8" | "utf-16le" | "utf-16be" }
  | { error: "binary" | "not-utf8" };

/**
 * The text of an opened .json / .yaml file. JSON (RFC 8259 §8.1) must be UTF-8 and YAML
 * (1.2 §5.2) UTF-8 or UTF-16, so a file in another code page is refused rather than turned
 * into U+FFFD marks; UTF-16 needs its byte order mark. A UTF-8 BOM is dropped.
 */
export function decodeTextFile(bytes: Uint8Array): DecodedTextFile {
  const utf16 =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : null;
  let text: string;
  let encoding: "utf-8" | "utf-16le" | "utf-16be";
  if (utf16) {
    text = new TextDecoder(utf16).decode(bytes.subarray(2));
    encoding = utf16;
  } else {
    // NUL bytes at the start: an image, an archive, UTF-16 without its mark.
    if (bytes.subarray(0, 8192).includes(0)) return { error: "binary" };
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return { error: "not-utf8" };
    }
    encoding = "utf-8";
  }
  if (text.includes("\u0000")) return { error: "binary" };
  return { text, encoding };
}

/** Text that does not start like JSON: a key, a "- " item, a comment or "---". */
function looksLikeYaml(input: string): boolean {
  const first = input.trimStart();
  return /^(?:[A-Za-z_][\w.-]*\s*:(?:\s|$)|- |#|---)/.test(first);
}

// --- Messages ---

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

const NOTES: Record<
  JsonYamlLang,
  {
    values: string;
    documents: string;
    special: string;
    looksYaml: string;
    repeatedKey: string;
    internal: string;
  }
> = {
  en: {
    values:
      "{n} JSON values one after another (as in JSON Lines) → {n} YAML documents separated by ---.",
    documents:
      "{n} YAML documents (separated by ---) → a JSON array of {n} items, in the order of the file.",
    special:
      'Line {line}: {value} is a YAML number that JSON cannot hold; it is written as the string "{value}".',
    looksYaml: "This looks like YAML: switch the direction to YAML → JSON.",
    repeatedKey:
      'Line {line}: the key "{key}" is repeated in one object. Only its last value is kept here, as most JSON parsers do; YAML does not allow a key twice.',
    internal:
      "The converter stopped on an error of its own while reading this text, so there is no result. The text itself may be fine: try converting it in smaller parts.",
  },
  ru: {
    values:
      "Значений JSON подряд (как в JSON Lines): {n}. Документов YAML: {n}, между ними строка ---.",
    documents:
      "Документов YAML в файле: {n} (разделены строкой ---). В JSON это массив из {n} элементов в том же порядке.",
    special:
      'Строка {line}: {value} — число YAML, которого нет в JSON; оно записано строкой "{value}".',
    looksYaml: "Похоже на YAML: переключите направление на YAML → JSON.",
    repeatedKey:
      "Строка {line}: ключ «{key}» повторяется в одном объекте. Здесь, как и в большинстве парсеров JSON, остаётся только последнее значение: повторять ключ YAML не разрешает.",
    internal:
      "Конвертер остановился на собственной ошибке, пока разбирал этот текст, поэтому результата нет. Сам текст может быть в порядке: попробуйте преобразовать его по частям.",
  },
};

const JSON_ERRORS: Record<JsonYamlLang, Record<JsonErrorInfo["code"], string> & { end: string }> = {
  en: {
    end: "the end of the text",
    "unexpected-char":
      "Unexpected “{found}” at line {line}, column {column}. A JSON value is text in double quotes, a number, true, false, null, an object or an array.",
    "unexpected-end":
      "The JSON ends too early (line {line}, column {column}): a bracket, brace or quote is not closed.",
    "trailing-comma":
      "Comma before a closing bracket at line {line}, column {column}. JSON does not allow a trailing comma: delete it.",
    "unterminated-string":
      "The text that starts at line {line}, column {column} has no closing double quote.",
    "control-char":
      "A line break or tab inside quotes at line {line}, column {column}. Write it as \\n or \\t.",
    "bad-escape":
      "Invalid backslash escape at line {line}, column {column}. JSON knows \\n, \\t, \\uXXXX and a few others; write a backslash itself as \\\\.",
    "bad-number":
      "Invalid number at line {line}, column {column}. JSON numbers have no leading zeros, no trailing dot, no + sign and no units.",
    "expected-key":
      "Expected a key in double quotes at line {line}, column {column}, found “{found}”. Single quotes and unquoted keys are JavaScript, not JSON.",
    "expected-colon":
      "Expected a colon after the key at line {line}, column {column}, found “{found}”.",
    "expected-comma":
      "Missing comma at line {line}, column {column}: found “{found}” where a comma or a closing bracket should be.",
    "too-deep": `The JSON is nested more than ${MAX_JSON_DEPTH} levels deep (line {line}, column {column}).`,
  },
  ru: {
    end: "конец текста",
    "unexpected-char":
      "Неожиданный символ «{found}» (строка {line}, символ {column}). Значение в JSON — это текст в двойных кавычках, число, true, false, null, объект или массив.",
    "unexpected-end":
      "JSON обрывается раньше времени (строка {line}, символ {column}): не закрыта скобка или кавычка.",
    "trailing-comma":
      "Лишняя запятая перед закрывающей скобкой (строка {line}, символ {column}). В JSON после последнего элемента запятой нет: удалите её.",
    "unterminated-string":
      "У текста, который начинается в строке {line}, символ {column}, нет закрывающей двойной кавычки.",
    "control-char":
      "Перенос строки или табуляция внутри кавычек (строка {line}, символ {column}). Запишите их как \\n или \\t.",
    "bad-escape":
      "Неверная последовательность с обратным слешем (строка {line}, символ {column}). В JSON есть \\n, \\t, \\uXXXX и ещё несколько; сам слеш пишется как \\\\.",
    "bad-number":
      "Неверное число (строка {line}, символ {column}). У чисел в JSON нет ведущих нулей, точки в конце, знака + и единиц измерения, а дробь отделяется точкой.",
    "expected-key":
      "Ожидался ключ в двойных кавычках (строка {line}, символ {column}), а стоит «{found}». Одинарные кавычки и ключи без кавычек — это JavaScript, а не JSON.",
    "expected-colon":
      "После ключа ожидалось двоеточие (строка {line}, символ {column}), а стоит «{found}».",
    "expected-comma":
      "Пропущена запятая (строка {line}, символ {column}): стоит «{found}», а нужна запятая или закрывающая скобка.",
    "too-deep": `Вложенность JSON больше ${MAX_JSON_DEPTH} уровней (строка {line}, символ {column}).`,
  },
};

export function jsonErrorText(info: JsonErrorInfo, lang: JsonYamlLang = "en"): string {
  const table = JSON_ERRORS[lang];
  return fill(table[info.code] ?? table["unexpected-char"], {
    line: info.line,
    column: info.column,
    found: info.found || table.end,
  });
}

export type YamlErrorCode =
  | "tab-indent"
  | "bad-indent"
  | "expected-pair"
  | "plain-colon"
  | "bad-block-header"
  | "unterminated-quote"
  | "text-after-quote"
  | "bad-escape"
  | "unknown-alias"
  | "alias-with-text"
  | "custom-tag"
  | "bad-tag"
  | "complex-key"
  | "empty-key"
  | "duplicate-key"
  | "merge-not-mapping"
  | "flow-expected-comma"
  | "flow-expected-colon"
  | "flow-trailing"
  | "too-deep"
  | "too-large"
  | "too-long";

export interface YamlErrorInfo {
  code: YamlErrorCode;
  /** 1-based line; 0 for errors of the whole file. */
  line: number;
  /** The key, alias, tag or text the message names. */
  detail: string;
}

const YAML_ERRORS: Record<JsonYamlLang, Record<YamlErrorCode, string>> = {
  en: {
    "tab-indent":
      "Line {line}: a tab in the indentation. YAML indents with spaces only: replace the tab with spaces.",
    "bad-indent":
      "Line {line}: the indentation does not fit the lines above. Keys of one mapping and items of one list start in the same column; a nested value is indented further.",
    "expected-pair": "Line {line}: expected “key: value”, found “{detail}”.",
    "plain-colon":
      "Line {line}: this line is indented under a value, so it continues that value, but it contains “: ”. If it is a key, align it with the keys above; if it is text, put the whole value in quotes.",
    "bad-block-header":
      "Line {line}: “{detail}” is not a block scalar header. Use |, |-, |+, >, >- or >+, optionally with an indentation digit (|2).",
    "unterminated-quote": "Line {line}: the quoted string that starts here is never closed.",
    "text-after-quote": "Line {line}: text after the closing quote: “{detail}”.",
    "bad-escape": "Line {line}: “{detail}” is not an escape of a double-quoted YAML string.",
    "unknown-alias":
      "Line {line}: the alias *{detail} has no anchor &{detail} above it in this document.",
    "alias-with-text": "Line {line}: an alias stands alone as a value; found “{detail}”.",
    "custom-tag":
      "Line {line}: {detail} is a custom tag: only the program that reads the file knows what it means, and JSON has no form for it. Remove the tag; for AWS CloudFormation, write the long form (Ref: name, Fn::Sub: text).",
    "bad-tag": "Line {line}: the tag {detail} cannot be applied to this value.",
    "complex-key":
      "Line {line}: complex keys (“? ” or a list or mapping as a key) have no JSON form: a JSON key is a string.",
    "empty-key": "Line {line}: a key is missing before the colon.",
    "duplicate-key":
      "Line {line}: the key “{detail}” is already in this mapping. YAML keys are unique; JSON would keep only one value.",
    "merge-not-mapping":
      "Line {line}: a merge key (<<) takes a mapping, an alias of a mapping, or a list of them.",
    "flow-expected-comma": "Line {line}: expected “,” or “{detail}” inside the brackets.",
    "flow-expected-colon": "Line {line}: expected “:” after a key inside { }.",
    "flow-trailing": "Line {line}: text after the closing bracket: “{detail}”.",
    "too-deep": `Line {line}: nesting deeper than ${MAX_YAML_DEPTH} levels is not supported.`,
    "too-large": `The JSON would hold more than ${MAX_JSON_NODES.toLocaleString("en-US")} values (each alias is a full copy of its anchor): too large to build here.`,
    "too-long": `The JSON would be longer than ${MAX_JSON_CHARS.toLocaleString("en-US")} characters (each alias is a full copy of its anchor): too large to build here.`,
  },
  ru: {
    "tab-indent":
      "Строка {line}: табуляция в отступе. В YAML отступы делают только пробелами: замените табуляцию пробелами.",
    "bad-indent":
      "Строка {line}: отступ не сходится со строками выше. Ключи одного словаря и элементы одного списка начинаются в одной колонке, вложенное значение сдвинуто правее.",
    "expected-pair": "Строка {line}: ожидалось «ключ: значение», а стоит «{detail}».",
    "plain-colon":
      "Строка {line}: строка сдвинута под значение, поэтому продолжает его, но в ней есть «: ». Если это ключ, выровняйте его с ключами выше; если текст, возьмите всё значение в кавычки.",
    "bad-block-header":
      "Строка {line}: «{detail}» — не заголовок многострочной строки. Пишут |, |-, |+, >, >- или >+, можно с цифрой отступа (|2).",
    "unterminated-quote": "Строка {line}: строка в кавычках, которая начинается здесь, не закрыта.",
    "text-after-quote": "Строка {line}: текст после закрывающей кавычки: «{detail}».",
    "bad-escape":
      "Строка {line}: «{detail}» — не управляющая последовательность строки YAML в двойных кавычках.",
    "unknown-alias": "Строка {line}: у ссылки *{detail} нет якоря &{detail} выше в этом документе.",
    "alias-with-text":
      "Строка {line}: ссылка на якорь стоит одна, без другого текста; а здесь «{detail}».",
    "custom-tag":
      "Строка {line}: {detail} — пользовательский тег: что он значит, знает только программа, которая читает файл, а в JSON для него нет записи. Уберите тег; для AWS CloudFormation напишите полную форму (Ref: name, Fn::Sub: текст).",
    "bad-tag": "Строка {line}: тег {detail} нельзя применить к этому значению.",
    "complex-key":
      "Строка {line}: составной ключ («? » или список либо словарь в роли ключа) в JSON не записать: ключ JSON — строка.",
    "empty-key": "Строка {line}: перед двоеточием нет ключа.",
    "duplicate-key":
      "Строка {line}: ключ «{detail}» уже есть в этом словаре. В YAML ключи не повторяются, а JSON оставил бы только одно значение.",
    "merge-not-mapping":
      "Строка {line}: ключ слияния (<<) принимает словарь, ссылку на словарь или список таких ссылок.",
    "flow-expected-comma": "Строка {line}: внутри скобок ожидалась «,» или «{detail}».",
    "flow-expected-colon": "Строка {line}: внутри { } после ключа ожидалось «:».",
    "flow-trailing": "Строка {line}: текст после закрывающей скобки: «{detail}».",
    "too-deep": `Строка {line}: вложенность глубже ${MAX_YAML_DEPTH} уровней не поддерживается.`,
    "too-large": `В JSON получилось бы больше ${MAX_JSON_NODES.toLocaleString("ru-RU")} значений (каждая ссылка — полная копия своего якоря): такой JSON здесь не собрать.`,
    "too-long": `JSON вышел бы длиннее ${MAX_JSON_CHARS.toLocaleString("ru-RU")} символов (каждая ссылка — полная копия своего якоря): такой JSON здесь не собрать.`,
  },
};

export function yamlErrorText(info: YamlErrorInfo, lang: JsonYamlLang = "en"): string {
  return fill(YAML_ERRORS[lang][info.code], { line: info.line, detail: info.detail });
}

export class YamlError extends Error {
  constructor(readonly info: YamlErrorInfo) {
    super(yamlErrorText(info));
    this.name = "YamlError";
  }
}

function fail(code: YamlErrorCode, line: number, detail = ""): never {
  throw new YamlError({ code, line, detail });
}

// --- JSON -> YAML ---

/**
 * Indentation of one nesting level. A collection inside a list starts on the "-" line, so the
 * dash is padded to the level width ("-   key: 1" with 4 spaces): the lines after it then sit
 * in the same column as the first key, as YAML requires.
 */
interface Indent {
  unit: string;
  dash: string;
}

function makeIndent(width: number): Indent {
  return { unit: " ".repeat(width), dash: "-".padEnd(width, " ") };
}

/** A plain JavaScript value (from JSON.parse) in the model of this engine. */
function fromPlain(value: unknown): JsonValue {
  if (value === null || value === undefined) return null;
  if (value instanceof JsonNumber || value instanceof Map) return value as JsonValue;
  if (typeof value === "number") return new JsonNumber(String(value));
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(fromPlain);
  if (typeof value === "object") {
    return new Map(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, fromPlain(v)]),
    );
  }
  return String(value);
}

/** YAML text of one value: block style, two-space indents (or 4), numbers as written. */
export function jsonToYaml(value: unknown, indent: JsonYamlIndent = 2): string {
  return yamlText(yamlLines(value, indent), endsInBlock(fromPlain(value)));
}

function yamlLines(value: unknown, indent: number): string[] {
  return renderNode(fromPlain(value), 0, makeIndent(indent));
}

/**
 * Lines to text. Text that ends inside a block scalar ends with a line break: without it a
 * reader drops the last line break of the string (|), and a last empty line (|+) is lost.
 */
function yamlText(lines: string[], blockAtEnd: boolean): string {
  const text = lines.join("\n");
  return blockAtEnd || (lines.length > 1 && lines[lines.length - 1] === "") ? `${text}\n` : text;
}

/** The last value written is a literal block scalar. */
function endsInBlock(value: JsonValue): boolean {
  let v = value;
  for (;;) {
    if (Array.isArray(v) && v.length > 0) v = v[v.length - 1];
    else if (v instanceof Map && v.size > 0) v = [...v.values()][v.size - 1];
    else break;
  }
  return typeof v === "string" && isBlockString(v);
}

function isBlockString(s: string): boolean {
  return !plainStringIsSafe(s) && s.includes("\n") && blockScalarIsSafe(s);
}

function renderNode(value: JsonValue, level: number, ind: Indent): string[] {
  const out: string[] = [];
  writeNode(value, level, ind, out);
  return out;
}

/**
 * Appends the lines of one value to `out`. Lines are pushed one by one, never spread into a
 * call: a nested value can render to hundreds of thousands of lines, more than a JS engine
 * takes as arguments (Chrome threw RangeError past about 65,000 lines, sooner in a worker).
 */
function writeNode(value: JsonValue, level: number, ind: Indent, out: string[]): void {
  if (level >= MAX_YAML_DEPTH) fail("too-deep", 0);
  const pad = ind.unit.repeat(level);

  if (Array.isArray(value)) {
    if (value.length === 0) {
      out.push(`${pad}[]`);
      return;
    }
    for (const item of value) {
      if (isScalar(item) || isEmptyCollection(item)) {
        writeScalar(item, level + 1, ind, `${pad}- `, out);
      } else {
        // The child's first line starts at the item's own indent; the dash takes its place.
        const first = out.length;
        writeNode(item, level + 1, ind, out);
        out[first] = `${pad}${ind.dash}${out[first].slice(pad.length + ind.unit.length)}`;
      }
    }
    return;
  }

  if (value instanceof Map) {
    if (value.size === 0) {
      out.push(`${pad}{}`);
      return;
    }
    for (const [key, val] of value) {
      // Brackets and commas in a plain key are valid YAML but trip simpler readers.
      const renderedKey = plainStringIsSafe(key) && !/[[\]{},]/.test(key) ? key : yamlQuote(key);
      if (isScalar(val) || isEmptyCollection(val)) {
        writeScalar(val, level + 1, ind, `${pad}${renderedKey}: `, out);
      } else {
        out.push(`${pad}${renderedKey}:`);
        writeNode(val, level + 1, ind, out);
      }
    }
    return;
  }

  writeScalar(value, level + 1, ind, pad, out);
}

/** Appends a scalar: its first line after `lead`, then any block scalar lines. */
function writeScalar(
  value: JsonValue,
  contentLevel: number,
  ind: Indent,
  lead: string,
  out: string[],
): void {
  const lines = renderScalar(value, contentLevel, ind);
  out.push(lead + lines[0]);
  for (let i = 1; i < lines.length; i += 1) out.push(lines[i]);
}

function isScalar(value: JsonValue): boolean {
  return !Array.isArray(value) && !(value instanceof Map);
}

function isEmptyCollection(value: JsonValue): boolean {
  if (Array.isArray(value)) return value.length === 0;
  if (value instanceof Map) return value.size === 0;
  return false;
}

/**
 * A scalar as YAML: the first line goes after "key: " or "- "; a literal block scalar adds
 * its content lines, indented `contentLevel` steps.
 */
function renderScalar(value: JsonValue, contentLevel: number, ind: Indent): string[] {
  if (value === null) return ["null"];
  if (typeof value === "boolean") return [value ? "true" : "false"];
  if (value instanceof JsonNumber) return [yamlNumber(value.raw)];
  if (Array.isArray(value)) return ["[]"];
  if (value instanceof Map) return ["{}"];
  if (plainStringIsSafe(value)) return [value];
  if (isBlockString(value)) {
    return literalBlock(value, ind.unit.repeat(contentLevel));
  }
  return [yamlQuote(value)];
}

/**
 * A JSON number for YAML readers of both versions: kept digit for digit, but "1e3" becomes
 * "1.0e+3", since YAML 1.1 readers (PyYAML) take a float only with a dot and a signed exponent.
 */
function yamlNumber(raw: string): string {
  const m = /^(-?\d+)(\.\d+)?[eE]([+-]?)(\d+)$/.exec(raw);
  if (!m) return raw;
  return `${m[1]}${m[2] ?? ".0"}e${m[3] || "+"}${m[4]}`;
}

/**
 * A character YAML cannot hold unescaped: C0 controls, DEL, C1, the line and paragraph
 * separators and the BOM. Inside a literal block scalar, tabs and line feeds are fine.
 */
function hasUnsafeChar(s: string, inBlock: boolean): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (inBlock && (c === 9 || c === 10)) continue;
    if (c < 32 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 || c === 0xfeff) {
      return true;
    }
  }
  return false;
}

/** Words that YAML 1.1 readers (PyYAML, Ansible, go-yaml v2) or YAML 1.2 turn into non-strings. */
const KEYWORDS = /^(?:y|n|yes|no|true|false|on|off|null|~|<<|=)$/i;

function plainStringIsSafe(s: string): boolean {
  if (s === "" || /^\s|\s$/.test(s)) return false;
  if (hasUnsafeChar(s, false)) return false;
  if (/^[-?:,[\]{}#&*!|>%@`"']/.test(s)) return false;
  if (s.startsWith("...")) return false;
  if (s.includes(": ") || s.endsWith(":") || s.includes(" #")) return false;
  if (KEYWORDS.test(s)) return false;
  // Numbers of both YAML versions: 42, 1.5, 1e3, 1_000, .inf, .nan, 0x1F, 0o17, 0b101.
  if (/^[+-]?(\d[\d_]*)?(\.\d*)?([eE][+-]?\d+)?$/.test(s) && /\d/.test(s)) return false;
  if (/^[-+]?\.(?:inf|nan)$/i.test(s)) return false;
  if (/^[-+]?0[xob][0-9a-f_]+$/i.test(s)) return false;
  // YAML 1.1 base-60 numbers: PyYAML reads 12:30 as 750.
  if (/^[-+]?\d[\d_]*(?::[0-5]?\d)+(?:\.\d*)?$/.test(s)) return false;
  // YAML 1.1 timestamps (PyYAML, js-yaml's default schema) would read back as a date.
  if (/^\d{4}-\d{1,2}-\d{1,2}(?:[Tt ]|$)/.test(s)) return false;
  return true;
}

/** A string with line breaks that a literal block scalar (|) gives back exactly. */
function blockScalarIsSafe(s: string): boolean {
  if (hasUnsafeChar(s, true)) return false;
  const body = s.replace(/\n+$/, "");
  if (body === "") return false;
  const lines = body.split("\n");
  const first = lines.find((line) => line !== "") ?? "";
  // A first line that starts with a space would need an indentation indicator.
  if (/^[ \t]/.test(first)) return false;
  // A line of spaces only is read back as an empty line by many parsers.
  return !lines.some((line) => line !== "" && line.trim() === "");
}

function literalBlock(s: string, pad: string): string[] {
  const body = s.replace(/\n+$/, "");
  const trailing = s.length - body.length;
  const header = trailing === 0 ? "|-" : trailing === 1 ? "|" : "|+";
  const lines = body.split("\n").map((line) => (line === "" ? "" : pad + line));
  for (let k = 1; k < trailing; k += 1) lines.push("");
  return [header, ...lines];
}

/** A double-quoted YAML string; JSON escapes are valid YAML escapes. */
function yamlQuote(s: string): string {
  return JSON.stringify(s).replace(
    /[\u007f-\u009f\u2028\u2029\ufeff]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

// --- JSON text with numbers as written ---

/**
 * JSON as JSON.stringify(v, null, indent) writes it, numbers exactly as kept. `limited`
 * refuses output past MAX_JSON_NODES / MAX_JSON_CHARS: aliases share one value many times,
 * so a short YAML text can stand for a huge JSON one.
 */
export function stringifyJsonPretty(
  value: JsonValue,
  indent: JsonYamlIndent = 2,
  limited = true,
): string {
  const step = " ".repeat(indent);
  const out: string[] = [];
  let nodes = 0;
  let chars = 0;
  const walk = (v: JsonValue, pad: string, depth: number): void => {
    nodes += 1;
    if (limited && nodes > MAX_JSON_NODES) fail("too-large", 0);
    if (typeof v === "string") {
      // Brackets and indents are bounded by the node count; long strings are not.
      chars += v.length;
      if (limited && chars > MAX_JSON_CHARS) fail("too-long", 0);
    }
    // Aliases can nest anchored values deeper than any single line did.
    if (depth > MAX_YAML_DEPTH * 4) fail("too-deep", 0);
    if (v === null) out.push("null");
    else if (typeof v === "string") out.push(JSON.stringify(v));
    else if (typeof v === "boolean") out.push(v ? "true" : "false");
    else if (v instanceof JsonNumber) out.push(v.raw);
    else if (Array.isArray(v)) {
      if (v.length === 0) {
        out.push("[]");
        return;
      }
      const inner = pad + step;
      out.push("[\n");
      v.forEach((item, i) => {
        out.push(inner);
        walk(item, inner, depth + 1);
        out.push(i < v.length - 1 ? ",\n" : "\n");
      });
      out.push(`${pad}]`);
    } else {
      if (v.size === 0) {
        out.push("{}");
        return;
      }
      const inner = pad + step;
      out.push("{\n");
      let i = 0;
      for (const [key, item] of v) {
        out.push(`${inner}${JSON.stringify(key)}: `);
        walk(item, inner, depth + 1);
        i += 1;
        out.push(i < v.size ? ",\n" : "\n");
      }
      out.push(`${pad}}`);
    }
  };
  walk(value, "", 0);
  return out.join("");
}

// --- YAML -> JSON ---

export interface YamlDocuments {
  /** The documents that have content, in file order ("---" between them). */
  documents: JsonValue[];
  /** .inf / .nan values, written to JSON as strings. */
  specials: { line: number; value: string }[];
  /** How many aliases (*name) the stream uses; each one copies its anchor in the JSON. */
  aliases: number;
}

/** Parses a YAML stream into its documents. Throws `YamlError`. */
export function parseYamlDocuments(input: string): YamlDocuments {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // The line break that ends the last line does not start another one.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const ranges: [number, number][] = [];
  let start = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^---(?:[ \t]|$)/.test(line)) {
      ranges.push([start, i]);
      // "--- |", "--- {a: 1}": the rest of the marker line is the start of the document.
      const rest = line.slice(3).trim();
      lines[i] = rest.startsWith("#") ? "" : rest;
      start = i;
    } else if (/^\.\.\.(?:[ \t]|$)/.test(line)) {
      ranges.push([start, i]);
      lines[i] = "";
      start = i + 1;
    } else if (line.startsWith("%")) {
      // A directive (%YAML 1.2, %TAG): a plain value cannot start with "%".
      lines[i] = "";
    }
  }
  ranges.push([start, lines.length]);

  const documents: JsonValue[] = [];
  const specials: YamlDocuments["specials"] = [];
  let aliases = 0;
  for (const [from, to] of ranges) {
    const parser = new YamlParser(lines, from, to, specials);
    if (parser.hasContent()) documents.push(parser.parseDocument());
    aliases += parser.aliasCount;
  }
  return { documents, specials, aliases };
}

/** Plain JavaScript value of a YAML text: one document, or an array of several. */
export function parseYaml(input: string): unknown {
  const { documents } = parseYamlDocuments(input);
  return toPlain(documents.length === 1 ? documents[0] : documents.length ? documents : null);
}

function toPlain(value: JsonValue): unknown {
  if (value instanceof JsonNumber) return Number(value.raw);
  if (Array.isArray(value)) return value.map(toPlain);
  if (value instanceof Map) {
    const obj: Record<string, unknown> = {};
    for (const [k, v] of value) {
      Object.defineProperty(obj, k, {
        value: toPlain(v),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return obj;
  }
  return value;
}

/** The standard (core) tag of a node; "other" is a standard tag JSON has no reading for. */
type Tag =
  | ""
  | "str"
  | "int"
  | "float"
  | "bool"
  | "null"
  | "binary"
  | "timestamp"
  | "map"
  | "set"
  | "seq"
  | "omap"
  | "pairs"
  | "other";

interface Props {
  anchor: string;
  tag: Tag;
  rest: string;
}

function isExplicitKey(text: string): boolean {
  return text === "?" || text.startsWith("? ");
}

function isSeqLine(text: string): boolean {
  return text === "-" || text.startsWith("- ");
}

class YamlParser {
  private pos: number;
  private depth = 0;
  readonly anchors = new Map<string, JsonValue>();
  aliasCount = 0;

  constructor(
    private readonly lines: string[],
    start: number,
    private readonly end: number,
    readonly specials: YamlDocuments["specials"],
  ) {
    this.pos = start;
  }

  hasContent(): boolean {
    this.skipIgnorable();
    return this.pos < this.end;
  }

  parseDocument(): JsonValue {
    const value = this.parseNode(this.indentAt(this.pos));
    this.skipIgnorable();
    if (this.pos < this.end) fail("bad-indent", this.pos + 1);
    return value;
  }

  private indentAt(pos: number): number {
    const line = this.lines[pos];
    const indent = line.length - line.trimStart().length;
    if (line.slice(0, indent).includes("\t")) fail("tab-indent", pos + 1);
    return indent;
  }

  private isIgnorable(pos: number): boolean {
    const trimmed = this.lines[pos].trim();
    return trimmed === "" || trimmed.startsWith("#");
  }

  private skipIgnorable(): void {
    while (this.pos < this.end && this.isIgnorable(this.pos)) this.pos += 1;
  }

  private content(pos: number): string {
    return stripInlineComment(this.lines[pos].trim());
  }

  /** The line had a comment after its content ("key: value # note"). */
  private hasComment(pos: number, content: string): boolean {
    return this.lines[pos].trim() !== content;
  }

  private parseNode(indent: number): JsonValue {
    if (this.depth >= MAX_YAML_DEPTH) fail("too-deep", this.pos + 1);
    this.depth += 1;
    try {
      return this.parseNodeAt(indent);
    } finally {
      this.depth -= 1;
    }
  }

  private parseNodeAt(indent: number): JsonValue {
    const lineNo = this.pos + 1;
    const text = this.content(this.pos);
    if (isSeqLine(text)) return this.parseSequence(indent);
    if (isExplicitKey(text) || findMappingColon(text) !== -1) return this.parseMapping(indent);
    const commented = this.hasComment(this.pos, text);
    const props = takeProps(text, lineNo);
    this.pos += 1;
    const value =
      props.rest === ""
        ? this.parseChildBlock(indent - 1, false)
        : this.parseValueText(
            props.rest,
            lineNo,
            indent - 1,
            Math.max(indent - 2, 0),
            props.tag,
            commented,
          );
    return this.finish(value, props, lineNo);
  }

  private parseSequence(indent: number): JsonValue[] {
    const items: JsonValue[] = [];
    while (this.pos < this.end) {
      this.skipIgnorable();
      if (this.pos >= this.end || this.indentAt(this.pos) !== indent) break;
      const text = this.content(this.pos);
      if (!isSeqLine(text)) break;

      if (text === "-") {
        this.pos += 1;
        items.push(this.parseChildBlock(indent, false));
      } else {
        // The raw line keeps a trailing comment, so the item knows where its value ends.
        const raw = this.lines[this.pos].trim();
        const rest = raw.slice(2).trimStart();
        const restCol = indent + (raw.length - rest.length);
        this.lines[this.pos] = " ".repeat(restCol) + rest;
        items.push(this.parseNode(restCol));
      }
    }
    return items;
  }

  private parseMapping(indent: number): JsonObject {
    const result: JsonObject = new Map();
    const explicit = new Set<string>();
    while (this.pos < this.end) {
      this.skipIgnorable();
      if (this.pos >= this.end || this.indentAt(this.pos) !== indent) break;
      const text = this.content(this.pos);
      if (isSeqLine(text)) break;
      let lineNo = this.pos + 1;
      let rawKey: string;
      let key: string;
      let after: string;
      let commented: boolean;
      if (isExplicitKey(text)) {
        // "? key" and, on the next line, ": value" (PyYAML writes it for an empty key and for
        // keys over 128 characters, which it wraps over lines). A JSON key is a scalar.
        rawKey = text.slice(1).trim();
        key = this.readExplicitKey(rawKey, indent, lineNo);
        this.skipIgnorable();
        const next =
          this.pos < this.end && this.indentAt(this.pos) === indent ? this.content(this.pos) : "";
        if (next !== ":" && !next.startsWith(": ")) {
          this.setEntry(result, explicit, rawKey, key, null, lineNo);
          continue;
        }
        lineNo = this.pos + 1;
        after = next.slice(1).trim();
        if (isSeqLine(after) || isExplicitKey(after) || findMappingColon(after) !== -1) {
          // ": - a" or ": k: v" starts a block collection in the column after ": ", as "- "
          // does in a list.
          const raw = this.lines[this.pos].trim();
          const rest = raw.slice(1).trimStart();
          const restCol = indent + (raw.length - rest.length);
          this.lines[this.pos] = " ".repeat(restCol) + rest;
          this.setEntry(result, explicit, rawKey, key, this.parseNode(restCol), lineNo);
          continue;
        }
        commented = this.hasComment(this.pos, next);
      } else {
        const colon = findMappingColon(text);
        if (colon === -1) fail("expected-pair", lineNo, truncate(text));
        rawKey = text.slice(0, colon).trim();
        after = text.slice(colon + 1).trim();
        commented = this.hasComment(this.pos, text);
        key = this.parseKey(rawKey, lineNo);
      }
      this.pos += 1;

      const props = takeProps(after, lineNo);
      const value =
        props.rest === ""
          ? this.parseChildBlock(indent, true)
          : this.parseValueText(props.rest, lineNo, indent, indent, props.tag, commented);
      this.setEntry(result, explicit, rawKey, key, this.finish(value, props, lineNo), lineNo);
    }
    return result;
  }

  private setEntry(
    result: JsonObject,
    explicit: Set<string>,
    rawKey: string,
    key: string,
    finished: JsonValue,
    lineNo: number,
  ): void {
    if (rawKey === "<<") {
      mergeInto(result, finished, lineNo);
      return;
    }
    if (explicit.has(key)) fail("duplicate-key", lineNo, truncate(key));
    explicit.add(key);
    result.set(key, finished);
  }

  /** The key after "? ": a scalar, also one that goes on over more-indented lines. */
  private readExplicitKey(rawKey: string, indent: number, lineNo: number): string {
    const commented = this.hasComment(this.pos, this.content(this.pos));
    this.pos += 1;
    const props = takeProps(rawKey, lineNo);
    const k = props.rest;
    if (
      k === "" ||
      isSeqLine(k) ||
      isExplicitKey(k) ||
      k.startsWith("[") ||
      k.startsWith("{") ||
      findMappingColon(k) !== -1
    ) {
      fail("complex-key", lineNo);
    }
    // Read as text (the "str" tag): the key is the text as written, as for "key: value".
    const value = this.parseValueText(k, lineNo, indent, indent, "str", commented);
    if (Array.isArray(value) || value instanceof Map) fail("complex-key", lineNo);
    const key = value instanceof JsonNumber ? value.raw : value === null ? "" : String(value);
    if (props.anchor) this.anchors.set(props.anchor, key);
    return key;
  }

  private parseKey(rawKey: string, lineNo: number): string {
    const props = takeProps(rawKey, lineNo);
    const k = props.rest;
    let key: string;
    if (k === "") fail("empty-key", lineNo);
    if (isExplicitKey(k) || k.startsWith("[") || k.startsWith("{")) fail("complex-key", lineNo);
    if (k.startsWith("*")) {
      const target = this.alias(k, lineNo);
      if (Array.isArray(target) || target instanceof Map) fail("complex-key", lineNo);
      key = target instanceof JsonNumber ? target.raw : String(target);
    } else if (k.startsWith('"') || k.startsWith("'")) {
      if (findQuoteEnd(k, k[0]) !== k.length - 1) fail("text-after-quote", lineNo, truncate(k));
      key = decodeQuoted(k, lineNo);
    } else {
      key = k;
    }
    if (props.anchor) this.anchors.set(props.anchor, key);
    return key;
  }

  private parseChildBlock(parentIndent: number, allowSameIndentSequence: boolean): JsonValue {
    this.skipIgnorable();
    if (this.pos >= this.end) return null;
    const indent = this.indentAt(this.pos);
    if (indent > parentIndent) return this.parseNode(indent);
    if (allowSameIndentSequence && indent === parentIndent && isSeqLine(this.content(this.pos))) {
      return this.parseSequence(indent);
    }
    return null;
  }

  /** Applies a node's anchor and tag once its value is known. */
  private finish(value: JsonValue, props: Props, lineNo: number): JsonValue {
    const out = this.applyTag(props.tag, value, lineNo);
    if (props.anchor) this.anchors.set(props.anchor, out);
    return out;
  }

  alias(text: string, lineNo: number): JsonValue {
    const name = text.slice(1);
    if (!/^[^\s,[\]{}]+$/.test(name)) fail("alias-with-text", lineNo, truncate(text));
    if (!this.anchors.has(name)) fail("unknown-alias", lineNo, name);
    this.aliasCount += 1;
    return this.anchors.get(name) ?? null;
  }

  /**
   * A value written after "key:" or "- ". Lines indented more than `threshold` continue a
   * plain, quoted or flow value; `n` is the indentation an explicit |2 header counts from.
   */
  private parseValueText(
    text: string,
    lineNo: number,
    threshold: number,
    n: number,
    tag: Tag,
    commented: boolean,
  ): JsonValue {
    if (text.startsWith("*")) return this.alias(text, lineNo);
    if (text.startsWith("|") || text.startsWith(">")) {
      return this.parseBlockScalar(text, threshold, n, lineNo);
    }
    if (text.startsWith("[") || text.startsWith("{")) {
      // Each line is scanned on its own and the text joined once: growing one string and
      // reading it again on every line was quadratic for pretty-printed JSON.
      // Inside open brackets indentation means nothing: the closing bracket may stand in the
      // key's column and pasted JSON may be indented with tabs. Lines are joined with line
      // breaks, so quoted and plain scalars fold over them as YAML says.
      const parts = [text];
      const scan: FlowScan = { depth: 0, inSingle: false, inDouble: false, last: "" };
      scanFlowLine(text, scan);
      while (!flowClosed(scan) && this.pos < this.end) {
        parts.push(scanFlowLine(this.lines[this.pos].trim(), scan));
        this.pos += 1;
      }
      return new FlowParser(parts.join("\n"), lineNo, this).parse();
    }
    if (text.startsWith('"') || text.startsWith("'")) return this.readQuotedValue(text, lineNo);
    const plain = this.readPlainLines(text, threshold, commented);
    // Under a tag the text is read by the tag (finish), not by the plain-scalar rules.
    return tag ? plain : this.resolvePlain(plain, lineNo);
  }

  /** A plain scalar and the more-indented lines that continue it, folded into one line. */
  private readPlainLines(first: string, threshold: number, commented: boolean): string {
    if (commented) return first;
    let out = first;
    let p = this.pos;
    let blanks = 0;
    while (p < this.end) {
      const trimmed = this.lines[p].trim();
      if (trimmed === "") {
        blanks += 1;
        p += 1;
        continue;
      }
      if (trimmed.startsWith("#") || this.indentAt(p) <= threshold) break;
      // A quote inside plain text opens nothing, also at the start of a continued line.
      const part = stripInlineComment(trimmed, "x");
      if (/:(?:\s|$)/.test(part)) fail("plain-colon", p + 1);
      out += blanks ? "\n".repeat(blanks) : " ";
      out += part;
      blanks = 0;
      p += 1;
      this.pos = p;
      if (part !== trimmed) break;
    }
    return out;
  }

  /** A quoted scalar, also one that goes on over several lines. */
  private readQuotedValue(text: string, lineNo: number): string {
    const quote = text[0];
    // Only the new line is scanned for the closing quote, and the text is joined once:
    // growing one string and reading it again on every line was quadratic.
    const parts = [text];
    let last = text;
    let end = findQuoteEnd(text, quote);
    while (end === -1) {
      if (this.pos >= this.end) fail("unterminated-quote", lineNo);
      last = this.lines[this.pos].trim();
      parts.push(last);
      this.pos += 1;
      end = findQuoteEnd(last, quote, 0);
    }
    const tail = last.slice(end + 1).trim();
    if (tail !== "" && !tail.startsWith("#")) fail("text-after-quote", this.pos, truncate(tail));
    parts[parts.length - 1] = last.slice(0, end + 1);
    return decodeQuoted(parts.join("\n"), lineNo);
  }

  /** YAML 1.2 core schema: null, booleans, integers and floats; anything else is a string. */
  resolvePlain(s: string, lineNo: number): JsonValue {
    if (s === "" || s === "~" || s === "null" || s === "Null" || s === "NULL") return null;
    if (s === "true" || s === "True" || s === "TRUE") return true;
    if (s === "false" || s === "False" || s === "FALSE") return false;
    if (/^[-+]?\d+$/.test(s)) {
      const sign = s.startsWith("-") ? "-" : "";
      return new JsonNumber(sign + s.replace(/^[-+]/, "").replace(/^0+(?=\d)/, ""));
    }
    if (/^0o[0-7]+$/.test(s) || /^0x[0-9a-fA-F]+$/.test(s)) {
      return new JsonNumber(BigInt(s).toString());
    }
    const float = floatText(s);
    if (float) return new JsonNumber(float);
    if (isInfOrNan(s)) this.specials.push({ line: lineNo, value: s });
    return s;
  }

  /**
   * Applies a standard tag to a node: !!int "8080" is the number 8080, !!bool "true" is true.
   * A plain scalar under a tag arrives as its text; a tag that does not fit is an error.
   */
  applyTag(tag: Tag, value: JsonValue, lineNo: number): JsonValue {
    if (!tag) return value;
    const bad = (): never => fail("bad-tag", lineNo, `!!${tag === "other" ? "merge" : tag}`);
    if (tag === "map" || tag === "set") return value instanceof Map ? value : bad();
    if (tag === "seq" || tag === "omap" || tag === "pairs")
      return Array.isArray(value) ? value : bad();
    if (tag === "other" || Array.isArray(value) || value instanceof Map) return bad();
    if (tag === "str" && value === null) return "";
    const text = value === null ? "" : value instanceof JsonNumber ? value.raw : String(value);
    switch (tag) {
      case "str":
        return text;
      case "null":
        return /^(?:~|null|Null|NULL|)$/.test(text) ? null : bad();
      case "bool":
        if (/^(?:true|yes|on)$/i.test(text)) return true;
        if (/^(?:false|no|off)$/i.test(text)) return false;
        return bad();
      case "int": {
        const n = intText(text);
        return n ? new JsonNumber(n) : bad();
      }
      case "float": {
        if (isInfOrNan(text)) {
          this.specials.push({ line: lineNo, value: text });
          return text;
        }
        const t = text.replace(/_/g, "");
        const f = floatText(t) || intText(t);
        if (!f) return bad();
        // A float keeps its point: !!float "2" is 2.0, as PyYAML reads it.
        return new JsonNumber(/[.eE]/.test(f) ? f : `${f}.0`);
      }
      case "binary": {
        // JSON has no bytes: the Base64 text stays, without the line breaks.
        const b64 = text.replace(/\s+/g, "");
        return /^[A-Za-z0-9+/]*={0,2}$/.test(b64) ? b64 : bad();
      }
      case "timestamp":
        // JSON has no dates: the date stays as text.
        return /^\d{4}-\d\d?-\d\d?(?:$|[Tt ])/.test(text) ? text : bad();
    }
    return bad();
  }

  private parseBlockScalar(header: string, keyIndent: number, n: number, lineNo: number): string {
    const match = /^([|>])(?:([1-9])([+-]?)|([+-])([1-9]?))?$/.exec(header);
    if (!match) fail("bad-block-header", lineNo, truncate(header));
    const folded = match[1] === ">";
    const indicator = match[2] || match[5];
    const chomp = match[3] || match[4] || "";

    const raw: string[] = [];
    let blockIndent = indicator ? n + Number(indicator) : -1;
    while (this.pos < this.end) {
      const line = this.lines[this.pos];
      if (line.trim() === "") {
        raw.push("");
        this.pos += 1;
        continue;
      }
      const spaces = /^ */.exec(line)?.[0].length ?? 0;
      if (spaces <= keyIndent) break;
      if (blockIndent === -1) blockIndent = spaces;
      if (spaces < blockIndent) break;
      raw.push(line.slice(blockIndent));
      this.pos += 1;
    }
    let trailingBlank = 0;
    while (raw.length > 0 && raw[raw.length - 1] === "") {
      raw.pop();
      trailingBlank += 1;
    }
    if (raw.length === 0) return chomp === "+" ? "\n".repeat(trailingBlank) : "";

    const body = folded ? foldLines(raw) : raw.join("\n");
    if (chomp === "-") return body;
    // "+" (keep) keeps the trailing blank lines as newlines; the default (clip) keeps one.
    if (chomp === "+") return `${body}\n${"\n".repeat(trailingBlank)}`;
    return `${body}\n`;
  }
}

/** Folded (>) block content: line breaks become spaces, except around more-indented lines. */
function foldLines(raw: string[]): string {
  let out = "";
  let started = false;
  let empties = 0;
  let prevMore = false;
  for (const line of raw) {
    if (line === "") {
      empties += 1;
      continue;
    }
    const more = /^[ \t]/.test(line);
    if (!started) {
      out += "\n".repeat(empties) + line;
      started = true;
    } else if (more || prevMore) {
      out += "\n".repeat(empties + 1) + line;
    } else {
      out += (empties ? "\n".repeat(empties) : " ") + line;
    }
    empties = 0;
    prevMore = more;
  }
  return out;
}

/** Copies the keys of a merge source (<<) that the mapping does not have yet. */
function mergeInto(result: JsonObject, value: JsonValue, lineNo: number): void {
  const sources = Array.isArray(value) ? value : [value];
  for (const src of sources) {
    if (!(src instanceof Map)) fail("merge-not-mapping", lineNo);
  }
  for (const src of sources as JsonObject[]) {
    for (const [k, v] of src) if (!result.has(k)) result.set(k, v);
  }
}

function takeProps(text: string, lineNo: number): Props {
  let rest = text;
  let anchor = "";
  let tag: Tag = "";
  for (let k = 0; k < 2; k += 1) {
    if (rest.startsWith("&") && !anchor) {
      const m = /^&([^\s,[\]{}]+)(?:\s+|$)/.exec(rest);
      if (!m) break;
      anchor = m[1];
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith("!")) {
      const m = /^(!\S*)(?:\s+|$)/.exec(rest);
      if (!m) break;
      tag = classifyTag(m[1], lineNo);
      rest = rest.slice(m[0].length);
    }
  }
  return { anchor, tag, rest };
}

const CORE_TAGS: Record<string, Tag> = {
  str: "str",
  int: "int",
  float: "float",
  bool: "bool",
  null: "null",
  binary: "binary",
  timestamp: "timestamp",
  map: "map",
  set: "set",
  seq: "seq",
  omap: "omap",
  pairs: "pairs",
  merge: "other",
  value: "other",
};

function classifyTag(tag: string, lineNo: number): Tag {
  if (tag === "!") return "str";
  const core = /^(?:!!|!<tag:yaml\.org,2002:)(\w+)>?$/.exec(tag);
  if (core && Object.hasOwn(CORE_TAGS, core[1])) return CORE_TAGS[core[1]];
  return fail("custom-tag", lineNo, truncate(tag));
}

/** Text of an integer (42, -7, 0x1F, 0o17, 0b101, 1_000) as a JSON number, or "". */
function intText(s: string): string {
  const m = /^([-+]?)(0x[0-9a-f_]+|0o[0-7_]+|0b[01_]+|[0-9][0-9_]*)$/i.exec(s);
  if (!m) return "";
  const digits = m[2].replace(/_/g, "");
  if (/^0[xob]$/i.test(digits)) return "";
  const abs = /^0[xob]/i.test(digits)
    ? BigInt(digits.toLowerCase()).toString()
    : digits.replace(/^0+(?=\d)/, "");
  return m[1] === "-" && abs !== "0" ? `-${abs}` : abs;
}

/** Text of a YAML float (1.5, .5, 1e3, 2.) as a JSON number, or "". */
function floatText(s: string): string {
  const m = /^([-+]?)(\d*)(?:(\.)(\d*))?([eE][-+]?\d+)?$/.exec(s);
  if (!m || !/^[-+]?(?:\.\d|\d)/.test(s)) return "";
  const int = (m[2] || "0").replace(/^0+(?=\d)/, "");
  const frac = m[3] ? `.${m[4] || "0"}` : "";
  return `${m[1] === "-" ? "-" : ""}${int}${frac}${m[5] ?? ""}`;
}

function isInfOrNan(s: string): boolean {
  return /^[-+]?\.(?:inf|Inf|INF)$/.test(s) || /^\.(?:nan|NaN|NAN)$/.test(s);
}

const isBlank = (ch: string | undefined): boolean => ch === " " || ch === "\t";

/**
 * A quote opens a quoted string only where a scalar starts: at the start, after "[", "{",
 * ",", ":", after "- " or "? ", or after a property (&a, !!str). Inside plain text it is a
 * character like any other (it's, echo 'a). `before` is the last character before the line
 * ("" when the line itself starts a scalar).
 */
function opensQuote(text: string, i: number, before = ""): boolean {
  let j = i - 1;
  while (j >= 0 && isBlank(text[j])) j -= 1;
  if (j < 0) return before === "" || "[{,:".includes(before);
  const prev = text[j];
  if ("[{,:".includes(prev)) return true;
  const gap = j < i - 1;
  if ((prev === "-" || prev === "?") && gap && (j === 0 || isBlank(text[j - 1]))) return true;
  if (!gap) return false;
  let k = j;
  while (k > 0 && !isBlank(text[k - 1])) k -= 1;
  return text[k] === "&" || text[k] === "!";
}

/** The line without its comment; `before` as for opensQuote ("x" for text that goes on). */
function stripInlineComment(text: string, before = ""): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\" && inDouble) {
      i += 1;
    } else if (ch === '"' && !inSingle && (inDouble || opensQuote(text, i, before))) {
      inDouble = !inDouble;
    } else if (ch === "'" && !inDouble && (inSingle || opensQuote(text, i, before))) {
      if (inSingle && text[i + 1] === "'") i += 1;
      else inSingle = !inSingle;
    } else if (ch === "#" && !inSingle && !inDouble && i > 0 && /\s/.test(text[i - 1])) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text;
}

/** Index of the quote that closes the string opened by text[0], or -1. */
function findQuoteEnd(text: string, quote: string, from = 1): number {
  let i = from;
  while (i < text.length) {
    const ch = text[i];
    if (quote === '"' && ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) {
      if (quote === "'" && text[i + 1] === "'") {
        i += 2;
        continue;
      }
      return i;
    }
    i += 1;
  }
  return -1;
}

/** Index of the colon of "key: value", or -1 when the line is not a mapping entry. */
function findMappingColon(text: string): number {
  let i = 0;
  let rest = text;
  // Properties of the key (&anchor, !tag) come first.
  while (rest.startsWith("&") || rest.startsWith("!")) {
    const m = /^\S+\s+/.exec(rest);
    if (!m) return -1;
    i += m[0].length;
    rest = rest.slice(m[0].length);
  }
  if (rest.startsWith('"') || rest.startsWith("'")) {
    const end = findQuoteEnd(rest, rest[0]);
    // An unclosed quote is a string that goes on to the next line, not a key.
    if (end === -1) return -1;
    i += end + 1;
  }
  let depth = 0;
  for (; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "[" || ch === "{") depth += 1;
    else if (ch === "]" || ch === "}") depth -= 1;
    else if (ch === ":" && depth === 0 && (i === text.length - 1 || /\s/.test(text[i + 1]))) {
      return i;
    }
  }
  return -1;
}

const SIMPLE_ESCAPES: Record<string, string> = {
  "0": "\0",
  a: "\x07",
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\x1b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\x85",
  _: "\xa0",
  L: "\u2028",
  P: "\u2029",
};

const HEX_ESCAPES: Record<string, number> = { x: 2, u: 4, U: 8 };

/**
 * The value of a quoted scalar, quotes included in `token`. Line breaks inside it fold as
 * YAML says: one break is a space, each further empty line a newline.
 */
function decodeQuoted(token: string, lineNo: number): string {
  const quote = token[0];
  const body = token.slice(1, -1);
  let out = "";
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === "\n") {
      let breaks = 0;
      while (body[i] === "\n") {
        breaks += 1;
        i += 1;
      }
      out += breaks === 1 ? " " : "\n".repeat(breaks - 1);
      continue;
    }
    if (quote === "'") {
      out += ch;
      i += ch === "'" ? 2 : 1;
      continue;
    }
    if (ch !== "\\") {
      out += ch;
      i += 1;
      continue;
    }
    const esc = body[i + 1] ?? "";
    if (esc === "\n") {
      // An escaped line break joins the lines without a space.
      i += 2;
      while (body[i] === "\n") i += 1;
      continue;
    }
    if (esc in SIMPLE_ESCAPES) {
      out += SIMPLE_ESCAPES[esc];
      i += 2;
      continue;
    }
    const width = HEX_ESCAPES[esc];
    const hex = width ? body.slice(i + 2, i + 2 + width) : "";
    if (!width || !new RegExp(`^[0-9a-fA-F]{${width}}$`).test(hex)) {
      fail("bad-escape", lineNo, `\\${esc}${hex}`.slice(0, 10));
    }
    const code = Number.parseInt(hex, 16);
    if (code > 0x10ffff) fail("bad-escape", lineNo, `\\${esc}${hex}`);
    out += width === 8 ? String.fromCodePoint(code) : String.fromCharCode(code);
    i += 2 + width;
  }
  return out;
}

/** Open brackets and quotes of a flow collection after the lines scanned so far. */
interface FlowScan {
  depth: number;
  inSingle: boolean;
  inDouble: boolean;
  /** The last character outside quotes on the lines so far. */
  last: string;
}

function flowClosed(scan: FlowScan): boolean {
  return scan.depth <= 0 && !scan.inSingle && !scan.inDouble;
}

/**
 * Scans one more (trimmed) line of a flow collection, carrying the open quotes over from the
 * line before, and returns it without its comment. A "#" inside a quoted string that goes on
 * over lines is text.
 */
function scanFlowLine(text: string, scan: FlowScan): string {
  let { depth, inSingle, inDouble, last } = scan;
  let end = text.length;
  const startsInQuote = inSingle || inDouble;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\" && inDouble) i += 1;
    else if (ch === '"' && !inSingle && (inDouble || opensQuote(text, i, last || "["))) {
      inDouble = !inDouble;
      last = ch;
    } else if (ch === "'" && !inDouble && (inSingle || opensQuote(text, i, last || "["))) {
      if (inSingle && text[i + 1] === "'") i += 1;
      else inSingle = !inSingle;
      last = ch;
    } else if (!inSingle && !inDouble) {
      if (ch === "#" && (i === 0 ? !startsInQuote : isBlank(text[i - 1]))) {
        end = i;
        break;
      }
      if (ch === "[" || ch === "{") depth += 1;
      else if (ch === "]" || ch === "}") depth -= 1;
      if (!isBlank(ch)) last = ch;
    }
  }
  Object.assign(scan, { depth, inSingle, inDouble, last });
  return end === text.length ? text : text.slice(0, end).trimEnd();
}

/** A plain scalar inside brackets over several lines: one break is a space, an empty line a break. */
function foldFlowPlain(s: string): string {
  if (!s.includes("\n")) return s.trim();
  let out = "";
  let blanks = 0;
  for (const line of s.split("\n")) {
    const t = line.trim();
    if (t === "") {
      if (out) blanks += 1;
      continue;
    }
    if (out) out += blanks ? "\n".repeat(blanks) : " ";
    out += t;
    blanks = 0;
  }
  return out;
}

class FlowParser {
  private i = 0;
  private depth = 0;
  /** Line breaks counted so far, up to `counted` (the text only moves forward). */
  private breaks = 0;
  private counted = 0;

  constructor(
    private readonly text: string,
    private readonly lineNo: number,
    private readonly doc: YamlParser,
  ) {}

  /** The line of the file the parser stands on. */
  private line(): number {
    const text = this.text;
    const to = Math.min(this.i, text.length);
    for (let k = this.counted; k < to; k += 1) if (text.charCodeAt(k) === 10) this.breaks += 1;
    this.counted = Math.max(this.counted, to);
    return this.lineNo + this.breaks;
  }

  parse(): JsonValue {
    const value = this.parseValue();
    this.skipSpaces();
    if (this.i < this.text.length) {
      fail("flow-trailing", this.line(), truncate(this.text.slice(this.i)));
    }
    return value;
  }

  private skipSpaces(): void {
    while (this.i < this.text.length && /\s/.test(this.text[this.i])) this.i += 1;
  }

  private readToken(): string {
    const start = this.i;
    while (this.i < this.text.length && !/[\s,[\]{}]/.test(this.text[this.i])) this.i += 1;
    return this.text.slice(start, this.i);
  }

  private parseValue(): JsonValue {
    this.skipSpaces();
    let anchor = "";
    let tag: Tag = "";
    for (;;) {
      const ch = this.text[this.i];
      if (ch === "&" && !anchor) {
        this.i += 1;
        anchor = this.readToken();
      } else if (ch === "!") {
        tag = classifyTag(this.readToken(), this.line());
      } else break;
      this.skipSpaces();
    }
    const line = this.line();
    const value = this.doc.applyTag(tag, this.parseBare(tag), line);
    if (anchor) this.doc.anchors.set(anchor, value);
    return value;
  }

  private parseBare(tag: Tag): JsonValue {
    const ch = this.text[this.i];
    if (ch === "[" || ch === "{") {
      if (this.depth >= MAX_YAML_DEPTH) fail("too-deep", this.line());
      this.depth += 1;
      try {
        return ch === "[" ? this.parseArray() : this.parseObject();
      } finally {
        this.depth -= 1;
      }
    }
    const line = this.line();
    if (ch === "*") {
      this.i += 1;
      return this.doc.alias(`*${this.readToken()}`, line);
    }
    if (ch === '"' || ch === "'") return decodeQuoted(this.readQuoted(ch), line);
    const plain = this.readPlain();
    return tag ? plain : this.doc.resolvePlain(plain, line);
  }

  private parseArray(): JsonValue[] {
    this.i += 1;
    const items: JsonValue[] = [];
    this.skipSpaces();
    if (this.text[this.i] === "]") {
      this.i += 1;
      return items;
    }
    for (;;) {
      const line = this.line();
      const item = this.parseValue();
      this.skipSpaces();
      if (this.text[this.i] === ":") {
        // "[k: v]": a mapping of one pair, as YAML reads it.
        if (Array.isArray(item) || item instanceof Map) fail("complex-key", line);
        this.i += 1;
        const key = item instanceof JsonNumber ? item.raw : String(item);
        items.push(new Map([[key, this.parseValue()]]));
        this.skipSpaces();
      } else {
        items.push(item);
      }
      const ch = this.text[this.i];
      if (ch === ",") {
        this.i += 1;
        this.skipSpaces();
        if (this.text[this.i] === "]") {
          this.i += 1;
          return items;
        }
      } else if (ch === "]") {
        this.i += 1;
        return items;
      } else {
        fail("flow-expected-comma", this.line(), "]");
      }
    }
  }

  private parseObject(): JsonObject {
    this.i += 1;
    const result: JsonObject = new Map();
    const explicit = new Set<string>();
    this.skipSpaces();
    if (this.text[this.i] === "}") {
      this.i += 1;
      return result;
    }
    for (;;) {
      this.skipSpaces();
      const line = this.line();
      // "{? key : value}": PyYAML marks a long or multi-line key in { } this way.
      if (this.text[this.i] === "?" && /\s/.test(this.text[this.i + 1] ?? "")) {
        this.i += 1;
        this.skipSpaces();
      }
      const ch = this.text[this.i];
      let key: string;
      let isMerge = false;
      if (ch === '"' || ch === "'") {
        key = decodeQuoted(this.readQuoted(ch), line);
      } else if (ch === "[" || ch === "{") {
        return fail("complex-key", line);
      } else {
        key = foldFlowPlain(this.readPlain(true));
        isMerge = key === "<<";
      }
      this.skipSpaces();
      let value: JsonValue = null;
      const after = this.text[this.i];
      // "{x, y}": a key without a value is a key with null.
      if (after !== "," && after !== "}") {
        if (after !== ":") fail("flow-expected-colon", this.line());
        this.i += 1;
        value = this.parseValue();
      }
      if (isMerge) mergeInto(result, value, line);
      else {
        if (explicit.has(key)) fail("duplicate-key", line, truncate(key));
        explicit.add(key);
        result.set(key, value);
      }
      this.skipSpaces();
      const next = this.text[this.i];
      if (next === ",") {
        this.i += 1;
        this.skipSpaces();
        if (this.text[this.i] === "}") {
          this.i += 1;
          return result;
        }
      } else if (next === "}") {
        this.i += 1;
        return result;
      } else {
        fail("flow-expected-comma", this.line(), "}");
      }
    }
  }

  private readQuoted(quote: string): string {
    const line = this.line();
    const end = findQuoteEnd(this.text, quote, this.i + 1);
    if (end === -1) fail("unterminated-quote", line);
    const token = this.text.slice(this.i, end + 1);
    this.i = end + 1;
    return token;
  }

  /**
   * A plain scalar: up to "," or a closing bracket, and up to a ":" that ends a key — in a
   * key any ":" (JSON writes {a:1}), in a value ": " (so [k: v] is a pair; http://x is text).
   */
  private readPlain(isKey = false): string {
    const text = this.text;
    const start = this.i;
    while (this.i < text.length) {
      const ch = text[this.i];
      if (ch === "," || ch === "]" || ch === "}") break;
      if (ch === ":") {
        if (isKey) break;
        const next = text[this.i + 1];
        if (next === undefined || /[\s,[\]{}]/.test(next)) break;
      }
      this.i += 1;
    }
    return foldFlowPlain(text.slice(start, this.i));
  }
}

function truncate(s: string): string {
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}
