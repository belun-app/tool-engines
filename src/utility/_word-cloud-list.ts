/**
 * Reading a list of words with numbers, as it comes out of a spreadsheet or is typed by
 * hand: `coffee, 12`, `coffee<TAB>12`, `coffee: 12`, `coffee (12)`, `12 x coffee` (also with
 * the Cyrillic letter or ×), `"New York, NY",12`.
 */

/** Longer lines are cut before they are read: no word of a cloud is this long. */
const MAX_LINE = 240;

/** Grouped with spaces (then a comma or a dot), grouped with commas, or plain. */
const NUMBER = String.raw`\d{1,3}(?:[ \u00a0\u202f']\d{3})+(?:[.,]\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?`;
/** "Times": the Latin letter, the Cyrillic one (same key of a Russian keyboard), ×, an asterisk. */
const TIMES = "xXхХ×*";
/** word, a separator, a number with an optional percent sign or a closing bracket. */
const TAIL = new RegExp(
  String.raw`^(.+?)\s*(?:[,;:=|–—]|\s[-${TIMES}]\s?|\()\s*(${NUMBER})\s*%?\)?$`,
);
/** The same with a minus right before the number; after a mere space it may be a dash. */
const NEGATIVE_TAIL = new RegExp(String.raw`^(.+?)\s*[,;:=|(]\s*([-−–](?:${NUMBER}))\s*%?\)?$`);
/** number, a separator, word. */
const HEAD = new RegExp(String.raw`^([-−]?(?:${NUMBER}))\s*(?:[;:|×]|,\s|[xXхХ*]\s)\s*(.+)$`);
const SPACE_TAIL = new RegExp(String.raw`^(.*\S)\s+(${NUMBER})$`);
const SPACE_MINUS_TAIL = new RegExp(String.raw`^(.*[^\s,;:=|–—-])\s+([-−](?:${NUMBER}))$`);
const SPACE_HEAD = new RegExp(String.raw`^(${NUMBER})\s+(\S.*)$`);
const ONLY_NUMBER = new RegExp(String.raw`^[-−]?(?:${NUMBER})\s*%?$`);
/** word, a space, a number with a decimal comma: "вода 2,5". */
const SPACE_DECIMAL = /^(.*[^\s,;:=|(–—-])\s+(\d{1,3}(?:[\u00a0\u202f]\d{3})+,\d+|\d+,\d+)$/;
/** The word part is not over yet: "вода х 2,5", "кофе;1 234,5". */
const NOT_A_WORD = new RegExp(String.raw`\s[${TIMES}]$|[,;:=|(–—]\s*\d{1,3}(?: \d{3})*$`);
/** A comma between a word and a number without a space: commas separate the cells there. */
const COMMA_CELLS = /[^\s\d],\d+$/;

export interface ListOptions {
  /** Read "вода 2,5" as 2.5 of «вода», not as 5 of «вода 2» (languages with a decimal comma). */
  decimalComma?: boolean;
}

export function readNumber(text: string): number {
  let t = text.replace(/[\s\u00a0\u202f'%]/g, "").replace(/^[−–]/, "-");
  // A comma before three digits groups them (1,234); any other comma is a decimal one.
  t = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  return Number(t);
}

const unquote = (cell: string): string => {
  const t = cell.trim();
  return t.length > 1 && t.startsWith('"') && t.endsWith('"')
    ? t.slice(1, -1).replace(/""/g, '"').trim()
    : t;
};

/** Cells of a line with quoted fields, for the separator that follows the first quote. */
function quotedCells(line: string): string[] | null {
  if (!line.startsWith('"')) return null;
  const cells: string[] = [];
  let cell = "";
  let inside = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inside && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else inside = !inside;
    } else if (!inside && (ch === "," || ch === ";" || ch === "\t")) {
      cells.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  if (inside) return null;
  cells.push(cell.trim());
  return cells;
}

interface Pair {
  word: string;
  weight: number;
}

/** Word and number from cells, whichever comes first. */
function fromCells(cells: readonly string[]): Pair | null {
  const number = cells.findIndex((c) => ONLY_NUMBER.test(c));
  if (number < 0) return null;
  const word = cells.find((c, i) => i !== number && /[\p{L}\p{N}]/u.test(c));
  return word ? { word, weight: readNumber(cells[number]) } : null;
}

/** "вода 2,5": the comma is inside the number. */
function readDecimal(line: string): Pair | null {
  const m = SPACE_DECIMAL.exec(line);
  return m && !NOT_A_WORD.test(m[1]) ? { word: m[1], weight: readNumber(m[2]) } : null;
}

const decimalList = (lines: readonly string[], options: ListOptions): boolean =>
  options.decimalComma === true && !lines.some((l) => COMMA_CELLS.test(l));

function readLine(line: string, decimal = false): Pair | null {
  if (line.includes("\t")) return fromCells(line.split("\t").map(unquote));
  const quoted = quotedCells(line);
  if (quoted && quoted.length > 1) return fromCells(quoted);
  const spaced = decimal ? readDecimal(line) : null;
  if (spaced) return spaced;
  const tail = NEGATIVE_TAIL.exec(line) ?? TAIL.exec(line);
  if (tail) return { word: unquote(tail[1]), weight: readNumber(tail[2]) };
  const head = HEAD.exec(line);
  if (head) return { word: unquote(head[2]), weight: readNumber(head[1]) };
  return null;
}

const linesOf = (text: string): string[] =>
  text
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .map((l) => l.slice(0, MAX_LINE).trim())
    .filter((l) => l !== "");

export interface WeightedList {
  items: Pair[];
  /** Lines without a number: they count as 1. */
  withoutNumber: number;
  /** Lines left out: a number of zero or less, or nothing but a number. */
  skipped: number;
  /** True when the first line was read as the names of the columns. */
  header: boolean;
}

/** Equal words (letter case aside) are added up by the counter, not here. */
export function parseWeightedList(text: string, options: ListOptions = {}): WeightedList {
  const lines = linesOf(text);
  const decimal = decimalList(lines, options);
  const read = (line: string) => readLine(line, decimal);
  const items: Pair[] = [];
  let withoutNumber = 0;
  let skipped = 0;
  let header = false;

  // "word 12" with a space only: a number in a name ("Windows 11") looks the same, so it
  // counts as a weight only when every line of the list is written that way.
  const rest = lines.length > 1 ? lines.slice(1) : lines;
  const plainTail = (l: string) => SPACE_TAIL.test(l) && !read(l);
  const spacedTail = (l: string) =>
    plainTail(l) || SPACE_MINUS_TAIL.test(l) || (decimal && readDecimal(l) !== null);
  const loose =
    rest.length < 2
      ? null
      : rest.every(spacedTail) && rest.some(plainTail)
        ? "tail"
        : rest.every((l) => SPACE_HEAD.test(l) && !read(l))
          ? "head"
          : null;

  lines.forEach((line, i) => {
    // In a list written "word 12" a minus before the number is a minus; elsewhere a dash.
    const minus = loose === "tail" ? SPACE_MINUS_TAIL.exec(line) : null;
    let pair = minus ? { word: minus[1], weight: readNumber(minus[2]) } : read(line);
    if (!pair && loose === "tail") {
      const m = SPACE_TAIL.exec(line);
      if (m) pair = { word: m[1], weight: readNumber(m[2]) };
    } else if (!pair && loose === "head") {
      const m = SPACE_HEAD.exec(line);
      if (m) pair = { word: m[2], weight: readNumber(m[1]) };
    }
    if (pair) {
      if (pair.weight > 0 && Number.isFinite(pair.weight)) items.push(pair);
      else skipped++;
      return;
    }
    // Names of the columns over a table of numbers: "word,count".
    if (
      i === 0 &&
      lines.length > 2 &&
      (loose !== null || (/[,;\t|]/.test(line) && rest.filter(read).length >= rest.length * 0.6))
    ) {
      header = true;
      return;
    }
    if (ONLY_NUMBER.test(line) || !/[\p{L}\p{N}]/u.test(line)) {
      skipped++;
      return;
    }
    items.push({ word: unquote(line.replace(/[,;\t]+$/, "")), weight: 1 });
    withoutNumber++;
  });
  return { items, withoutNumber, skipped, header };
}

/** Names of columns: at least two cells, no digits and no sentence. */
const COLUMN_NAMES = /^[^\d.!?,;\t|]+[,;\t|][^\d.!?]+$/;

/** True for pasted text that reads as a list of words with numbers, with or without a header. */
export function looksLikeWeightedList(text: string, options: ListOptions = {}): boolean {
  if (text.length > 60_000) return false;
  const lines = linesOf(text);
  if (lines.length < 3) return false;
  const decimal = decimalList(lines, options);
  const read = lines.map((l) => readLine(l, decimal));
  // The first line of a table may name the columns: "Word,Count".
  const body = read[0] === null ? read.slice(1) : read;
  const least = read[0] === null && COLUMN_NAMES.test(lines[0]) ? 2 : 3;
  const pairs = body.filter((p): p is Pair => p !== null);
  if (pairs.length < least || pairs.length < body.length * 0.8) return false;
  const long = pairs.filter((p) => p.word.split(/\s+/).length > 4).length;
  return long <= pairs.length * 0.2;
}

const trimNumber = (n: number): string => String(Math.round(n * 1000) / 1000);

/** The list in the form `parseWeightedList` reads back exactly. */
export function formatWeightedList(items: ReadonlyArray<{ word: string; count: number }>): string {
  return items
    .map(
      ({ word, count }) =>
        `${/["\t]/.test(word) ? `"${word.replace(/"/g, '""')}"` : word}, ${trimNumber(count)}`,
    )
    .join("\n");
}
