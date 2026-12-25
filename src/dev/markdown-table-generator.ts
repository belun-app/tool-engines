/**
 * Markdown table generation and parsing.
 *
 * Pure string work — no DOM. The visual grid editor feeds a 2D array of cells plus
 * per-column alignment in and gets GitHub-flavored Markdown out. The parser goes the
 * other way so an existing table (or a pasted CSV/TSV block) can be loaded into the grid.
 */

export type ColumnAlign = "none" | "left" | "center" | "right";

export interface MarkdownTableOptions {
  /** Row 0 is the header row. Every row is padded or truncated to the header width. */
  rows: string[][];
  /** One alignment per column. Missing entries default to "none". */
  aligns: ColumnAlign[];
  /** Pad cells with spaces so the raw source lines up in a monospace editor. */
  pretty: boolean;
  /**
   * Wrap every row in leading and trailing pipes. When off, they are still kept for a
   * table that would not render without them (see `outerPipesKept`).
   */
  outerPipes: boolean;
  /** Escape pipe characters inside cell text so they do not split the cell. */
  escapePipes: boolean;
}

export interface MarkdownTableResult {
  markdown: string;
  rowCount: number;
  columnCount: number;
  /** True when there is at least one column and one header row. */
  valid: boolean;
  /**
   * True when outer pipes were asked to be left out but had to stay: a one-column table, a
   * row whose first or last cell is empty, or a first cell that would start another block
   * (heading, list, quote, code) — GitHub would not render any of those as this table.
   */
  outerPipesKept: boolean;
}

const ALIGNS: ColumnAlign[] = ["none", "left", "center", "right"];

export function isColumnAlign(value: string): value is ColumnAlign {
  return (ALIGNS as string[]).includes(value);
}

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/** East Asian Wide and Fullwidth ranges, plus the emoji blocks, that take two columns. */
function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x1fa70 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

const VS16 = String.fromCodePoint(0xfe0f);
const ZERO_WIDTH = /^[\p{M}\p{Cf}]+$/u;

function graphemeWidth(cluster: string): number {
  if (ZERO_WIDTH.test(cluster)) return 0;
  // An emoji presentation selector (U+FE0F) makes text symbols such as ❤ two columns wide.
  if (cluster.includes(VS16) && /\p{Extended_Pictographic}/u.test(cluster)) return 2;
  const cp = cluster.codePointAt(0) ?? 0;
  return isWideCodePoint(cp) ? 2 : 1;
}

/**
 * Width of the text in a monospace editor: CJK characters and emoji take two columns,
 * combining marks none, a ZWJ emoji sequence counts once.
 */
export function displayWidth(text: string): number {
  let width = 0;
  if (segmenter) {
    for (const { segment } of segmenter.segment(text)) width += graphemeWidth(segment);
    return width;
  }
  for (const ch of text) width += graphemeWidth(ch);
  return width;
}

function padCell(text: string, width: number, align: ColumnAlign): string {
  const pad = Math.max(0, width - displayWidth(text));
  if (pad === 0) return text;
  if (align === "right") return " ".repeat(pad) + text;
  if (align === "center") {
    const left = Math.floor(pad / 2);
    return " ".repeat(left) + text + " ".repeat(pad - left);
  }
  return text + " ".repeat(pad);
}

/** Delimiter cell for one column, sized to match the padded body when pretty is on. */
function delimiterCell(align: ColumnAlign, width: number): string {
  const left = align === "left" || align === "center" ? ":" : "";
  const right = align === "right" || align === "center" ? ":" : "";
  const dashes = Math.max(3, width - left.length - right.length);
  return left + "-".repeat(dashes) + right;
}

function normalizeCell(text: string, escapePipes: boolean): string {
  const flattened = text.replace(/\r\n?|\n/g, "<br>").trim();
  return escapePipes ? flattened.replace(/\|/g, "\\|") : flattened;
}

/**
 * Line starts that open another block in CommonMark: an ATX heading, a quote, a list item,
 * a code fence, an HTML block. A table row beginning like this ends the table (or, for the
 * header row, never becomes one) unless a leading pipe comes first.
 */
const BLOCK_START =
  /^(?:#{1,6}(?:[ \t]|$)|>|[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|`{3}|~{3}|<[A-Za-z/!?])/;

function needsOuterPipes(rendered: string[][], columnCount: number): boolean {
  // One column without pipes is a paragraph and a setext heading, not a table.
  if (columnCount < 2) return true;
  return rendered.some((cells) => {
    const first = cells[0];
    const last = cells[cells.length - 1];
    // An empty first cell leaves the line starting with the separator pipe, which GFM reads
    // as the outer one; an empty last cell does the same at the end. Four spaces of padding
    // start an indented code block.
    if (first.trim() === "" || last.trim() === "") return true;
    if (/^ {4}/.test(first)) return true;
    return BLOCK_START.test(first.trimStart());
  });
}

export function generateMarkdownTable(options: MarkdownTableOptions): MarkdownTableResult {
  const { rows, aligns, pretty, outerPipes, escapePipes } = options;

  const columnCount = rows[0]?.length ?? 0;
  if (columnCount === 0 || rows.length === 0) {
    return { markdown: "", rowCount: 0, columnCount: 0, valid: false, outerPipesKept: false };
  }

  const grid = rows.map((row) => {
    const cells: string[] = [];
    for (let c = 0; c < columnCount; c += 1) {
      cells.push(normalizeCell(row[c] ?? "", escapePipes));
    }
    return cells;
  });

  const columnAligns: ColumnAlign[] = [];
  for (let c = 0; c < columnCount; c += 1) {
    columnAligns.push(aligns[c] ?? "none");
  }

  const widths: number[] = [];
  for (let c = 0; c < columnCount; c += 1) {
    // Room for at least three dashes plus the alignment colons (":---:" is 5 wide), so the
    // delimiter row is never wider than the padded cells in pretty mode.
    const colons = { left: 1, right: 1, center: 2, none: 0 }[columnAligns[c]] ?? 0;
    let width = pretty ? 3 + colons : 3;
    if (pretty) {
      for (const row of grid) width = Math.max(width, displayWidth(row[c]));
    }
    widths.push(width);
  }

  const rendered = grid.map((row) =>
    row.map((cell, c) => (pretty ? padCell(cell, widths[c], columnAligns[c]) : cell)),
  );
  const keepOuter = outerPipes || needsOuterPipes(rendered, columnCount);

  const joinRow = (cells: string[]): string => {
    // A backslash right before a pipe escapes it and merges two cells: in compact mode a cell
    // ending in "\" gets one space, which GFM trims from the cell.
    const safe = pretty
      ? cells
      : cells.map((cell, c) =>
          cell.endsWith("\\") && (keepOuter || c < cells.length - 1) ? `${cell} ` : cell,
        );
    const inner = pretty ? safe.join(" | ") : safe.join("|");
    if (!keepOuter) return inner;
    return pretty ? `| ${inner} |` : `|${inner}|`;
  };

  const lines: string[] = [];
  lines.push(joinRow(rendered[0]));
  lines.push(joinRow(columnAligns.map((align, c) => delimiterCell(align, pretty ? widths[c] : 3))));
  for (let r = 1; r < rendered.length; r += 1) lines.push(joinRow(rendered[r]));

  return {
    markdown: lines.join("\n"),
    rowCount: grid.length,
    columnCount,
    valid: true,
    outerPipesKept: keepOuter && !outerPipes,
  };
}

export type TableDelimiter = "\t" | ";" | "," | "|";

export interface ParsedTable {
  rows: string[][];
  aligns: ColumnAlign[];
  /** How the input was read: an existing Markdown table, or a delimited paste. */
  source: "markdown" | "delimited" | "empty";
  /**
   * The separator a delimited paste was split on; "" when no line had one, so every line
   * became a row of a single column.
   */
  delimiter: TableDelimiter | "";
}

const EMPTY: ParsedTable = { rows: [], aligns: [], source: "empty", delimiter: "" };

function alignFromDelimiter(cell: string): ColumnAlign {
  const trimmed = cell.trim();
  const left = trimmed.startsWith(":");
  const right = trimmed.endsWith(":");
  if (left && right) return "center";
  if (left) return "left";
  if (right) return "right";
  return "none";
}

function isDelimiterRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()));
}

/** Split one Markdown table line into cells, honouring backslash-escaped pipes. */
function splitPipeRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "\\" && line[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current);

  if (cells.length > 1 && cells[0].trim() === "") cells.shift();
  if (cells.length > 1 && cells[cells.length - 1].trim() === "") cells.pop();
  return cells.map((cell) => cell.trim());
}

/** A line break inside a cell: the grid is single-line, so it becomes the HTML break GFM keeps. */
function cellText(raw: string): string {
  return raw.trim().replace(/[ \t]*(?:\r\n?|\n)[ \t]*/g, "<br>");
}

/**
 * Splits delimited text into rows. A field that starts with a double quote runs to the
 * closing quote, across delimiters and line breaks ("" is a literal quote), as Excel, Google
 * Sheets and RFC 4180 write it. A quote that is never closed is read as an ordinary character.
 * An empty delimiter splits lines only: one column.
 */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const parse = (quotes: boolean): string[][] | null => {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let quoted = false;
    let wasQuoted = false;
    const endField = () => {
      row.push(wasQuoted ? cellText(field) : field.trim());
      field = "";
      wasQuoted = false;
    };
    const endRow = () => {
      endField();
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
    };
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else if (ch === '"') {
          quoted = false;
        } else {
          field += ch;
        }
        continue;
      }
      if (quotes && ch === '"' && field.trim() === "" && !wasQuoted) {
        quoted = true;
        wasQuoted = true;
        field = "";
        continue;
      }
      if (ch === delimiter && delimiter !== "") {
        endField();
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i += 1;
        endRow();
        continue;
      }
      field += ch;
    }
    if (quoted) return null;
    endRow();
    return rows;
  };
  return parse(true) ?? parse(false) ?? [];
}

/**
 * Picks the separator from the first lines, ignoring anything inside quotes: the one present
 * on the first line that keeps the same count on most lines wins; a tie goes to tab, then
 * semicolon (Excel with Russian or German settings), then comma, then pipe.
 */
export function detectDelimiter(text: string): TableDelimiter | "" {
  const order: TableDelimiter[] = ["\t", ";", ",", "|"];
  const lines: number[][] = [];
  let counts = [0, 0, 0, 0];
  let content = false;
  let quoted = false;
  for (let i = 0; i < text.length && lines.length < 20; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      quoted = !quoted;
      content = true;
      continue;
    }
    if (quoted) continue;
    if (ch === "\n" || ch === "\r") {
      if (content) lines.push(counts);
      counts = [0, 0, 0, 0];
      content = false;
      continue;
    }
    if (ch.trim() !== "") content = true;
    const k = order.indexOf(ch as TableDelimiter);
    if (k >= 0) counts[k] += 1;
  }
  if (content) lines.push(counts);
  if (lines.length === 0) return "";

  let best: TableDelimiter | "" = "";
  let bestScore = 0;
  order.forEach((delimiter, k) => {
    const first = lines[0][k];
    if (first === 0) return;
    const score = lines.filter((row) => row[k] === first).length * 100_000 + first;
    if (score > bestScore) {
      bestScore = score;
      best = delimiter;
    }
  });
  return best;
}

function rectangular(rows: string[][]): string[][] {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  return rows.map((row) => {
    const copy = row.slice(0, width);
    while (copy.length < width) copy.push("");
    return copy;
  });
}

/**
 * Read a Markdown table, or a CSV/TSV/semicolon paste, into a grid the editor can load.
 * Returns an empty result rather than throwing on anything it cannot make sense of.
 */
export function parseTable(input: string): ParsedTable {
  const text = input.replace(/^\uFEFF/, "");
  // Lines are not trimmed here: a TSV row pasted from a spreadsheet may start with an empty
  // cell ("\tB"), and trimming would drop it. Each splitter trims its own cells.
  const lines = text.split(/\r\n?|\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return EMPTY;

  const pipeLines = lines.filter((line) => line.includes("|"));
  if (pipeLines.length >= 2 && pipeLines.length === lines.length) {
    const parsed = lines.map(splitPipeRow);
    if (parsed.length > 1 && isDelimiterRow(parsed[1])) {
      const aligns = parsed[1].map(alignFromDelimiter);
      const rows = rectangular([parsed[0], ...parsed.slice(2)]);
      const width = rows[0]?.length ?? 0;
      while (aligns.length < width) aligns.push("none");
      return { rows, aligns: aligns.slice(0, width), source: "markdown", delimiter: "" };
    }
  }

  const delimiter = detectDelimiter(text);
  const split = delimiter === "|" ? lines.map(splitPipeRow) : parseDelimited(text, delimiter);
  const rows = rectangular(split);
  if (rows.length === 0 || (rows[0]?.length ?? 0) === 0) return EMPTY;
  // One line with no separator at all is a sentence, not a table.
  if (delimiter === "" && rows.length < 2) return EMPTY;
  return {
    rows,
    aligns: rows[0].map((): ColumnAlign => "none"),
    source: "delimited",
    delimiter,
  };
}

export interface FittedTable {
  rows: string[][];
  aligns: ColumnAlign[];
  /** Data rows (header excluded) and columns that did not fit. */
  droppedRows: number;
  droppedColumns: number;
}

/** Cut a parsed table to the editor's limits and say how much was left out. */
export function fitTable(
  rows: string[][],
  aligns: ColumnAlign[],
  maxRows: number,
  maxColumns: number,
): FittedTable {
  const width = rows[0]?.length ?? 0;
  const kept = rows.slice(0, maxRows).map((row) => row.slice(0, maxColumns));
  const keptAligns = aligns.slice(0, Math.min(width, maxColumns));
  while (keptAligns.length < Math.min(width, maxColumns)) keptAligns.push("none");
  return {
    rows: kept,
    aligns: keptAligns,
    droppedRows: Math.max(0, rows.length - maxRows),
    droppedColumns: Math.max(0, width - maxColumns),
  };
}
