/**
 * Tables of values for many barcodes: quoted CSV cells, column names, files made by this tool.
 */
import type { BarcodeSymbology } from "./barcode-generator.js";

const QUOTED = /[ ]*"([^"]*(?:""[^"]*)*)"[ ]*(?=[\t,;|\r\n]|$)/y;

/** Spaces inside a value belong to it; line breaks and tabs would end it. */
const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, " ").trim();

/** The quoted cell that starts at `at` and closes before a delimiter or the end of the line. */
export function quotedAt(text: string, at: number): { text: string; end: number } | null {
  QUOTED.lastIndex = at;
  const m = QUOTED.exec(text);
  return m ? { text: oneLine(m[1].replace(/""/g, '"')), end: QUOTED.lastIndex } : null;
}

/** The cells of one row. The row may hold line breaks inside quotes. */
export function splitCells(row: string, delimiter: string): string[] {
  const cells: string[] = [];
  let at = 0;
  for (;;) {
    const quoted = quotedAt(row, at);
    let end = quoted?.end ?? -1;
    if (quoted && (end >= row.length || row[end] === delimiter)) {
      cells.push(quoted.text);
    } else {
      const next = row.indexOf(delimiter, at);
      end = next === -1 ? row.length : next;
      cells.push(oneLine(row.slice(at, end)));
    }
    if (end >= row.length) return cells;
    at = end + 1;
  }
}

/** What is left of a row after its value: more columns, or a caption that was not quoted. */
export function joinCells(cells: string[], delimiter: string): string {
  const filled = cells.filter((c) => c !== "");
  return filled.join(delimiter === "," ? ", " : delimiter === "\t" ? " " : delimiter);
}

/** Rows of a file; a line break inside a quoted cell does not end its row. */
function splitRows(text: string): string[] {
  const rows: string[] = [];
  let start = 0;
  let at = 0;
  let cellStart = true;
  while (at < text.length) {
    if (cellStart) {
      cellStart = false;
      const quoted = quotedAt(text, at);
      if (quoted) {
        at = quoted.end;
        continue;
      }
    }
    const ch = text[at];
    if (ch === "\n" || ch === "\r") {
      rows.push(text.slice(start, at));
      start = at + 1;
      cellStart = true;
    } else if (ch === "," || ch === ";" || ch === "\t" || ch === "|") cellStart = true;
    at++;
  }
  rows.push(text.slice(start));
  return rows.filter((r) => r.trim() !== "");
}

/** Names of the column with the values, best first. */
const VALUE_NAMES = [
  /^(bar ?codes?|bar ?code (value|number)|(ean|upc|gtin|isbn|itf)[ /]?(8|12|13|14|a|e|upc|ean|gtin)?|fnsku|asin)$/,
  /^(штрих ?коды?|штрих ?код товара|баркоды?|баркод товара)$/,
  /^(encoded|typed|values?|codes?|(product|item|stock) (code|number|id)|part (number|no)|serial( number)?)$/,
  /^(коды?|код товара|значени[ея]|номера?|серийный номер)$/,
  /^(sku|seller sku|article( number)?|артикул( товара| продавца)?)$/,
];
const CAPTION_NAME =
  /^(captions?|((product|item) )?names?|titles?|descriptions?|products?|подпис[ьи]|названи[ея]( товара)?|наименовани[ея]( товара)?|описани[ея]|товары?|номенклатура)$/;

const headerName = (cell: string) =>
  cell
    .toLowerCase()
    .replace(/[_\p{Pd}:.№#*\s]+/gu, " ")
    .trim();

const valueRank = (cell: string) => VALUE_NAMES.findIndex((re) => re.test(headerName(cell)));

const DIGIT_FORMATS: readonly string[] = [
  "ean13",
  "ean8",
  "upca",
  "upce",
  "isbn",
  "itf14",
  "itf",
  "msi",
  "pharmacode",
];

/** A first value that names its column, or a word where the format has digits only. */
export function isHeader(value: string, symbology: BarcodeSymbology | "auto"): boolean {
  if (valueRank(value) >= 0) return true;
  return DIGIT_FORMATS.includes(symbology) && /\p{L}/u.test(value) && !/\d/.test(value);
}

export interface ImportedList {
  /** The list as `parseBulk` reads it: a value per line, its caption after a tab. */
  text: string;
  /** The type of every row of our own export; "auto" when it has several. */
  symbology: BarcodeSymbology | "auto" | null;
  /** Names of the columns that were taken, when the file has a header row. */
  value: string | null;
  caption: string | null;
}

/** One line of the list, quoted where `splitLine` would cut the value. */
function listLine(value: string, caption: string): string {
  const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
  if (caption) return [value, caption].map((s) => (s.startsWith('"') ? quote(s) : s)).join("\t");
  return /^"|[;|]/.test(value) ? quote(value) : value;
}

/**
 * Reads a CSV, TSV or text file into a list: quoted cells, a header row, the value column by its
 * name, and our own export with the values as they were typed. In a .csv a comma is a delimiter
 * unless the first row has another one; in a text file it stays part of the value.
 */
export function importList(
  file: string,
  options: { csv?: boolean; symbology?: BarcodeSymbology | "auto" } = {},
): ImportedList {
  let text = file.replace(/^﻿/, "");
  // The first line Excel writes and reads: "sep=;".
  const sep = /^sep=([;,|\t])\r?\n/i.exec(text);
  if (sep) text = text.slice(sep[0].length);
  const rows = splitRows(text);
  const first = (rows[0] ?? "").replace(/"[^"]*(?:""[^"]*)*"/g, "");
  const known = sep?.[1] ?? /\t/.exec(first)?.[0] ?? /[;|]/.exec(first)?.[0];
  const table = rows.map((row) => {
    // Files get glued together: a row that opens with a quoted cell shows its own delimiter.
    const quoted = quotedAt(row, 0);
    const delimiter =
      (quoted && row[quoted.end]) ||
      (row.includes("\t") ? "\t" : (known ?? (options.csv ? "," : (/[;|]/.exec(row)?.[0] ?? ""))));
    const cells = delimiter ? splitCells(row, delimiter) : [quoted?.text ?? oneLine(row)];
    return { cells, delimiter };
  });
  const head = table[0]?.cells ?? [];
  const names = head.map(headerName);
  const list = (
    from: number,
    value: number,
    caption: (cells: string[], delimiter: string) => string,
  ) =>
    table
      .slice(from)
      .map(({ cells, delimiter }) => listLine(cells[value] ?? "", caption(cells, delimiter)))
      .filter((l) => l !== "")
      .join("\n");
  const column = (index: number) => (cells: string[]) => cells[index] ?? "";

  // Our own export: what was typed, in the type it had, gives the same list back.
  const [typed, encoded, type] = ["typed", "encoded", "type"].map((n) => names.indexOf(n));
  if (table.length > 1 && typed >= 0 && encoded >= 0 && type >= 0) {
    const types = new Set(table.slice(1).map((r) => r.cells[type] ?? ""));
    const caption = names.indexOf("caption");
    return {
      text: list(1, typed, column(caption)),
      symbology: types.size === 1 ? ([...types][0] as BarcodeSymbology) : "auto",
      value: head[typed],
      caption: head[caption] ?? null,
    };
  }

  const ranks = head.map(valueRank);
  const named = ranks.indexOf(Math.min(...ranks.filter((r) => r >= 0)));
  const header =
    table.length > 1 && (named >= 0 || isHeader(head[0] ?? "", options.symbology ?? "auto"));
  const value = header && named >= 0 ? named : 0;
  const caption = header ? names.findIndex((n, i) => i !== value && CAPTION_NAME.test(n)) : -1;
  return {
    text: list(
      header ? 1 : 0,
      value,
      caption >= 0
        ? column(caption)
        : (cells, delimiter) =>
            joinCells(
              cells.filter((_, i) => i !== value),
              delimiter,
            ),
    ),
    symbology: null,
    value: header ? (head[value] ?? null) : null,
    caption: caption >= 0 ? head[caption] : null,
  };
}
