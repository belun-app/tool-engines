/**
 * CSS Grid code generation: a fixed grid with named areas, or a responsive auto-fit /
 * auto-fill grid of cards.
 *
 * Pure parsing, checking and formatting, no DOM. Every problem comes back as a code with
 * its parameters, so the page can say it in words in its own language; the engine never
 * writes CSS for input it could not read.
 */

// ---------------------------------------------------------------------------
// Track sizes
// ---------------------------------------------------------------------------

/** Length units a track size may use, besides `fr` and `%`. */
export const LENGTH_UNITS = [
  "px",
  "rem",
  "em",
  "vw",
  "vh",
  "vmin",
  "vmax",
  "svh",
  "dvh",
  "lvh",
  "ch",
  "ex",
  "pt",
  "cm",
  "mm",
  "in",
] as const;

const KEYWORDS = ["auto", "min-content", "max-content"] as const;

export type TrackErrorCode =
  /** Nothing typed. */
  | "empty"
  /** Not a track size the tool reads. */
  | "invalid"
  /** A negative size. */
  | "negative"
  /** `fr` as the first argument of minmax(), which CSS forbids. */
  | "fr-min"
  /** Two or more sizes in one field. */
  | "several"
  /** calc(), min(), max() or clamp(): valid CSS, but the tool does not evaluate them. */
  | "math";

export type TrackParse =
  | { ok: true; css: string; flexible: boolean }
  | { ok: false; error: TrackErrorCode };

interface Breadth {
  css: string;
  kind: "fr" | "length" | "percent" | "keyword";
}

const NUMBER = /^(\d+(?:\.\d+)?|\.\d+)([a-z%]*)$/;

function cleanNumber(text: string): string {
  const n = Number(text);
  return String(Math.round(n * 10000) / 10000);
}

/** One breadth: `1fr`, `240px`, `25%`, `auto`, `min-content`, `max-content`. Null when unreadable. */
function parseBreadth(raw: string): Breadth | "negative" | null {
  const text = raw.trim();
  if ((KEYWORDS as readonly string[]).includes(text)) return { css: text, kind: "keyword" };
  if (/^-\s*(\d|\.\d)/.test(text)) return "negative";
  const match = NUMBER.exec(text);
  if (!match) return null;
  const [, num, unit] = match;
  const value = cleanNumber(num);
  if (unit === "") return { css: `${value}fr`, kind: "fr" };
  if (unit === "fr") return { css: `${value}fr`, kind: "fr" };
  if (unit === "%") return { css: `${value}%`, kind: "percent" };
  if ((LENGTH_UNITS as readonly string[]).includes(unit)) {
    return { css: value === "0" ? "0" : `${value}${unit}`, kind: "length" };
  }
  return null;
}

function splitArgs(inner: string): string[] {
  return inner.split(",").map((part) => part.trim());
}

/**
 * Read one track size as a person types it. A bare number means `fr` (`2` → `2fr`), a
 * decimal comma is read as a point (`1,5fr` → `1.5fr`), units and keywords are case-blind.
 * Also reads `minmax(min, max)` and `fit-content(length)`.
 */
export function parseTrack(input: string): TrackParse {
  let text = String(input ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (text === "") return { ok: false, error: "empty" };
  // "1,5fr" (decimal comma) outside a function.
  if (/^\d+,\d+[a-z%]*$/.test(text)) text = text.replace(",", ".");
  // Math functions are valid in a track, but checking them needs a CSS engine.
  if (/(^|[^a-z-])(calc|min|max|clamp)\s*\(/.test(text)) return { ok: false, error: "math" };

  const fn = /^(minmax|fit-content)\s*\((.*)\)$/.exec(text);
  if (fn) {
    const [, name, inner] = fn;
    if (/[()]/.test(inner)) return { ok: false, error: "invalid" };
    const args = splitArgs(inner);
    if (name === "fit-content") {
      if (args.length !== 1) return { ok: false, error: "invalid" };
      if (args[0] === "0") return { ok: true, css: "fit-content(0)", flexible: false };
      const b = parseBreadth(args[0]);
      if (b === "negative") return { ok: false, error: "negative" };
      // fit-content() takes a length or a percentage, and a bare number is not fr here.
      if (!b || (b.kind !== "length" && b.kind !== "percent") || /^[\d.]+$/.test(args[0])) {
        return { ok: false, error: "invalid" };
      }
      return { ok: true, css: `fit-content(${b.css})`, flexible: false };
    }
    if (args.length !== 2) return { ok: false, error: "invalid" };
    // In minmax() a bare number is not a flex size: only the max may be fr, and only typed.
    if (args.some((a) => /^[\d.]+$/.test(a) && Number(a) !== 0)) {
      return { ok: false, error: "invalid" };
    }
    const min = args[0] === "0" ? ({ css: "0", kind: "length" } as Breadth) : parseBreadth(args[0]);
    const max = args[1] === "0" ? ({ css: "0", kind: "length" } as Breadth) : parseBreadth(args[1]);
    if (min === "negative" || max === "negative") return { ok: false, error: "negative" };
    if (!min || !max) return { ok: false, error: "invalid" };
    if (min.kind === "fr") return { ok: false, error: "fr-min" };
    return { ok: true, css: `minmax(${min.css}, ${max.css})`, flexible: max.kind === "fr" };
  }

  if (/[\s()]/.test(text)) {
    const parts = text.split(" ").filter(Boolean);
    if (!/[()]/.test(text) && parts.length > 1 && parts.every((p) => parseBreadth(p))) {
      return { ok: false, error: "several" };
    }
    return { ok: false, error: "invalid" };
  }
  const b = parseBreadth(text);
  if (b === "negative") return { ok: false, error: "negative" };
  if (!b) return { ok: false, error: "invalid" };
  return { ok: true, css: b.css, flexible: b.kind === "fr" };
}

/**
 * A `grid-template-*` value from track CSS. Identical tracks collapse into
 * `repeat(n, x)`, which is what most people write by hand. An empty list yields `none`.
 */
export function buildTrackTemplate(tracks: string[]): string {
  const list = (tracks ?? []).filter((t) => typeof t === "string" && t !== "");
  if (list.length === 0) return "none";
  const first = list[0];
  if (list.length > 1 && list.every((track) => track === first)) {
    return `repeat(${list.length}, ${first})`;
  }
  return list.join(" ");
}

// ---------------------------------------------------------------------------
// Areas
// ---------------------------------------------------------------------------

export const MAX_TRACKS = 12;

/**
 * A rectangle of cells. Lines are 1-based like in CSS; the end lines are exclusive, so an
 * area over columns 1 to 3 has colStart 1 and colEnd 4 (`grid-column: 1 / 4`).
 */
export interface GridArea {
  name: string;
  rowStart: number;
  colStart: number;
  rowEnd: number;
  colEnd: number;
}

export type AreaErrorCode =
  | "name-empty"
  | "name-invalid"
  | "name-digit"
  | "name-reserved"
  | "name-duplicate";

/** Words CSS does not accept as an area name. */
export const RESERVED_NAMES = [
  "auto",
  "span",
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
  "default",
  "none",
];

/** Check one area name. Letters of any alphabet, digits, `-` and `_`; not a digit first. */
export function checkAreaName(name: string): AreaErrorCode | null {
  const text = String(name ?? "");
  if (text.trim() === "") return "name-empty";
  if (/^-?\d/.test(text) || text.startsWith("--")) return "name-digit";
  if (!/^-?[\p{L}_][\p{L}\p{N}_-]*$/u.test(text)) return "name-invalid";
  if (RESERVED_NAMES.includes(text.toLowerCase())) return "name-reserved";
  return null;
}

/** The rectangle between two clicked cells (1-based row and column of each), in any order. */
export function areaFromCells(
  a: { row: number; col: number },
  b: { row: number; col: number },
): Omit<GridArea, "name"> {
  return {
    rowStart: Math.min(a.row, b.row),
    colStart: Math.min(a.col, b.col),
    rowEnd: Math.max(a.row, b.row) + 1,
    colEnd: Math.max(a.col, b.col) + 1,
  };
}

function overlaps(a: Omit<GridArea, "name">, b: Omit<GridArea, "name">): boolean {
  return (
    a.colStart < b.colEnd && b.colStart < a.colEnd && a.rowStart < b.rowEnd && b.rowStart < a.rowEnd
  );
}

/** The areas a new rectangle would cover, in list order. Empty when it is free. */
export function findOverlaps(areas: GridArea[], rect: Omit<GridArea, "name">): GridArea[] {
  return (areas ?? []).filter((area) => overlaps(area, rect));
}

/** First free default name: item1, item2, … */
export function nextAreaName(areas: GridArea[], base = "item"): string {
  const taken = new Set((areas ?? []).map((a) => a.name.toLowerCase()));
  for (let i = 1; ; i++) {
    const name = `${base}${i}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export interface FitResult {
  areas: GridArea[];
  /** Names of areas cut down to the new size. */
  clipped: string[];
  /** Names of areas that fell outside entirely and were removed. */
  removed: string[];
}

/** Fit areas into a grid that was made smaller: cut what sticks out, drop what is outside. */
export function fitAreas(areas: GridArea[], columns: number, rows: number): FitResult {
  const result: FitResult = { areas: [], clipped: [], removed: [] };
  for (const area of areas ?? []) {
    if (area.colStart > columns || area.rowStart > rows) {
      result.removed.push(area.name);
      continue;
    }
    const colEnd = Math.min(area.colEnd, columns + 1);
    const rowEnd = Math.min(area.rowEnd, rows + 1);
    if (colEnd !== area.colEnd || rowEnd !== area.rowEnd) result.clipped.push(area.name);
    result.areas.push({ ...area, colEnd, rowEnd });
  }
  return result;
}

/** Areas in reading order: by start row, then start column. The HTML lists them this way. */
export function readingOrder(areas: GridArea[]): GridArea[] {
  return [...(areas ?? [])].sort((a, b) => a.rowStart - b.rowStart || a.colStart - b.colStart);
}

// ---------------------------------------------------------------------------
// The fixed grid
// ---------------------------------------------------------------------------

export type GridAlign = "stretch" | "start" | "end" | "center";
const ALIGN_VALUES: GridAlign[] = ["stretch", "start", "end", "center"];

export type Placement = "areas" | "lines";

export interface FixedGridOptions {
  /** One typed size per column, e.g. ["200px", "1fr"]. */
  columns: string[];
  rows: string[];
  columnGap: number;
  rowGap: number;
  justifyItems?: GridAlign;
  alignItems?: GridAlign;
  areas?: GridArea[];
  /** Named areas (grid-template-areas) or line numbers (grid-area: 1 / 1 / 2 / 3). */
  placement?: Placement;
  /** Stack every area into one column at this width and narrower; 0 = off. */
  stackBelow?: number;
  /** Class of the container. */
  container?: string;
}

export type GridIssue =
  | { code: "track"; kind: "column" | "row"; index: number; error: TrackErrorCode }
  | { code: "area-name"; index: number; name: string; error: AreaErrorCode }
  | { code: "area-outside"; index: number; name: string }
  | { code: "area-overlap"; index: number; name: string; other: string }
  | { code: "count"; kind: "column" | "row" };

export interface GridResult {
  ok: boolean;
  issues: GridIssue[];
  columnTemplate: string;
  rowTemplate: string;
  /** grid-template-areas strings, one per row; empty when there are no named areas. */
  areaRows: string[];
  css: string;
  html: string;
}

export const DEFAULT_CONTAINER = "grid-container";
export const MAX_GAP = 200;
export const MAX_STACK_BELOW = 4000;

function clampGap(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_GAP, Math.max(0, Math.round(value)));
}

function gapLines(rowGap: number, columnGap: number): string[] {
  if (rowGap === columnGap) return rowGap > 0 ? [`gap: ${rowGap}px;`] : [];
  return [`gap: ${rowGap}px ${columnGap}px;`];
}

function alignLines(justify?: GridAlign, align?: GridAlign): string[] {
  const lines: string[] = [];
  const j = justify && ALIGN_VALUES.includes(justify) ? justify : "stretch";
  const a = align && ALIGN_VALUES.includes(align) ? align : "stretch";
  if (j !== "stretch") lines.push(`justify-items: ${j};`);
  if (a !== "stretch") lines.push(`align-items: ${a};`);
  return lines;
}

function rule(selector: string, lines: string[], indent = ""): string {
  return `${indent}${selector} {\n${lines.map((l) => `${indent}  ${l}`).join("\n")}\n${indent}}`;
}

/** Rows of grid-template-areas, padded so the columns line up. "." marks an empty cell. */
export function buildAreaRows(areas: GridArea[], columns: number, rows: number): string[] {
  const cells: string[][] = Array.from({ length: rows }, () => Array(columns).fill("."));
  for (const area of areas ?? []) {
    for (let r = area.rowStart; r < area.rowEnd; r++) {
      for (let c = area.colStart; c < area.colEnd; c++) {
        if (r >= 1 && r <= rows && c >= 1 && c <= columns) cells[r - 1][c - 1] = area.name;
      }
    }
  }
  const widths = Array.from({ length: columns }, (_, c) =>
    Math.max(...cells.map((row) => row[c].length)),
  );
  return cells.map((row) =>
    row
      .map((name, c) => name.padEnd(widths[c]))
      .join(" ")
      .trimEnd(),
  );
}

function validClass(name: string): string {
  return /^[A-Za-z_][\w-]*$/.test(name) ? name : DEFAULT_CONTAINER;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Check the whole grid and build its CSS and HTML. With any issue, `ok` is false and the
 * CSS and HTML are empty: the page shows the issues instead of code that does not match.
 */
export function buildFixedGrid(options: FixedGridOptions): GridResult {
  const empty: GridResult = {
    ok: false,
    issues: [],
    columnTemplate: "",
    rowTemplate: "",
    areaRows: [],
    css: "",
    html: "",
  };
  if (!options || typeof options !== "object") return empty;

  const issues: GridIssue[] = [];
  const columns = Array.isArray(options.columns) ? options.columns : [];
  const rows = Array.isArray(options.rows) ? options.rows : [];
  if (columns.length < 1 || columns.length > MAX_TRACKS)
    issues.push({ code: "count", kind: "column" });
  if (rows.length < 1 || rows.length > MAX_TRACKS) issues.push({ code: "count", kind: "row" });

  const colCss: string[] = [];
  columns.forEach((text, index) => {
    const parsed = parseTrack(text);
    if (parsed.ok) colCss.push(parsed.css);
    else issues.push({ code: "track", kind: "column", index, error: parsed.error });
  });
  const rowCss: string[] = [];
  rows.forEach((text, index) => {
    const parsed = parseTrack(text);
    if (parsed.ok) rowCss.push(parsed.css);
    else issues.push({ code: "track", kind: "row", index, error: parsed.error });
  });

  const areas = options.areas ?? [];
  const seen = new Map<string, string>();
  areas.forEach((area, index) => {
    const nameError = checkAreaName(area.name);
    if (nameError) {
      issues.push({ code: "area-name", index, name: area.name, error: nameError });
    } else {
      const key = area.name.toLowerCase();
      const first = seen.get(key);
      // Class names and area names are case-sensitive, but two names that differ only in
      // case are almost always a typo, so they count as the same.
      if (first !== undefined) {
        issues.push({ code: "area-name", index, name: area.name, error: "name-duplicate" });
      } else seen.set(key, area.name);
    }
    const inside =
      Number.isInteger(area.colStart) &&
      Number.isInteger(area.rowStart) &&
      Number.isInteger(area.colEnd) &&
      Number.isInteger(area.rowEnd) &&
      area.colStart >= 1 &&
      area.rowStart >= 1 &&
      area.colEnd > area.colStart &&
      area.rowEnd > area.rowStart &&
      area.colEnd <= columns.length + 1 &&
      area.rowEnd <= rows.length + 1;
    if (!inside) {
      issues.push({ code: "area-outside", index, name: area.name });
      return;
    }
    const other = areas.slice(0, index).find((prev) => overlaps(prev, area));
    if (other) issues.push({ code: "area-overlap", index, name: area.name, other: other.name });
  });

  if (issues.length > 0) return { ...empty, issues };

  const container = validClass(options.container ?? DEFAULT_CONTAINER);
  const placement: Placement = options.placement === "lines" ? "lines" : "areas";
  const columnTemplate = buildTrackTemplate(colCss);
  const rowTemplate = buildTrackTemplate(rowCss);
  const ordered = readingOrder(areas);
  const areaRows =
    placement === "areas" && ordered.length > 0
      ? buildAreaRows(ordered, columns.length, rows.length)
      : [];

  const lines = ["display: grid;", `grid-template-columns: ${columnTemplate};`];
  lines.push(`grid-template-rows: ${rowTemplate};`);
  if (areaRows.length > 0) {
    const pad = "    ";
    lines.push(`grid-template-areas:\n${areaRows.map((r) => `${pad}"${r}"`).join("\n")};`);
  }
  lines.push(...gapLines(clampGap(options.rowGap), clampGap(options.columnGap)));
  lines.push(...alignLines(options.justifyItems, options.alignItems));

  const blocks = [rule(`.${container}`, lines)];
  for (const area of ordered) {
    const value =
      placement === "areas"
        ? area.name
        : `${area.rowStart} / ${area.colStart} / ${area.rowEnd} / ${area.colEnd}`;
    blocks.push(rule(`.${area.name}`, [`grid-area: ${value};`]));
  }

  const stack = Math.round(Number(options.stackBelow) || 0);
  if (stack > 0 && columns.length > 1) {
    const width = Math.min(MAX_STACK_BELOW, stack);
    const inner = ["grid-template-columns: 1fr;", "grid-template-rows: none;"];
    if (areaRows.length > 0) {
      inner.push(`grid-template-areas:\n${ordered.map((a) => `      "${a.name}"`).join("\n")};`);
    }
    const media = [rule(`.${container}`, inner, "  ")];
    if (placement === "lines" && ordered.length > 0) {
      media.push(rule(ordered.map((a) => `.${a.name}`).join(",\n  "), ["grid-area: auto;"], "  "));
    }
    blocks.push(`@media (max-width: ${width}px) {\n${media.join("\n\n")}\n}`);
  }

  const children =
    ordered.length > 0
      ? ordered.map((a) => `  <div class="${escapeHtml(a.name)}">${escapeHtml(a.name)}</div>`)
      : Array.from({ length: columns.length * rows.length }, (_, i) => `  <div>${i + 1}</div>`);
  const html = `<div class="${container}">\n${children.join("\n")}\n</div>`;

  return {
    ok: true,
    issues: [],
    columnTemplate,
    rowTemplate,
    areaRows,
    css: blocks.join("\n\n"),
    html,
  };
}

// ---------------------------------------------------------------------------
// The responsive grid: repeat(auto-fit | auto-fill, minmax(min, 1fr))
// ---------------------------------------------------------------------------

export type AutoRepeat = "auto-fit" | "auto-fill";

export interface AutoGridOptions {
  repeat: AutoRepeat;
  /** Smallest card width in px. */
  minWidth: number;
  /** Number of cards in the HTML. */
  items: number;
  columnGap: number;
  rowGap: number;
  /** Wrap the minimum in min(…, 100%) so one card never overflows a narrower container. */
  guard?: boolean;
  justifyItems?: GridAlign;
  alignItems?: GridAlign;
  container?: string;
}

export type AutoIssue =
  | { code: "min-width"; min: number; max: number }
  | { code: "items"; min: number; max: number };

export interface AutoGridResult {
  ok: boolean;
  issues: AutoIssue[];
  columnTemplate: string;
  css: string;
  html: string;
}

export const AUTO_MIN_WIDTH = { min: 40, max: 1200 };
export const AUTO_ITEMS = { min: 1, max: 48 };

export function buildAutoGrid(options: AutoGridOptions): AutoGridResult {
  const issues: AutoIssue[] = [];
  const min = Number(options?.minWidth);
  const items = Number(options?.items);
  if (!Number.isFinite(min) || min < AUTO_MIN_WIDTH.min || min > AUTO_MIN_WIDTH.max) {
    issues.push({ code: "min-width", ...AUTO_MIN_WIDTH });
  }
  if (!Number.isInteger(items) || items < AUTO_ITEMS.min || items > AUTO_ITEMS.max) {
    issues.push({ code: "items", ...AUTO_ITEMS });
  }
  if (issues.length > 0) return { ok: false, issues, columnTemplate: "", css: "", html: "" };

  const repeat: AutoRepeat = options.repeat === "auto-fill" ? "auto-fill" : "auto-fit";
  const minCss = `${cleanNumber(String(min))}px`;
  const lower = options.guard ? `min(${minCss}, 100%)` : minCss;
  const columnTemplate = `repeat(${repeat}, minmax(${lower}, 1fr))`;
  const container = validClass(options.container ?? DEFAULT_CONTAINER);
  const lines = [
    "display: grid;",
    `grid-template-columns: ${columnTemplate};`,
    ...gapLines(clampGap(options.rowGap), clampGap(options.columnGap)),
    ...alignLines(options.justifyItems, options.alignItems),
  ];
  const children = Array.from({ length: items }, (_, i) => `  <div class="card">${i + 1}</div>`);
  return {
    ok: true,
    issues: [],
    columnTemplate,
    css: rule(`.${container}`, lines),
    html: `<div class="${container}">\n${children.join("\n")}\n</div>`,
  };
}

export interface AutoLayout {
  /** Column tracks the browser creates (auto-fill keeps the empty ones). */
  tracks: number;
  /** Tracks that hold cards; with auto-fit the empty ones collapse to 0. */
  filled: number;
  /**
   * Columns a reader sees: with auto-fit the collapsed empty tracks do not count
   * (2 cards in room for 3 → 2 columns), with auto-fill every track does.
   */
  columns: number;
  /** Width of one card in px. */
  cardWidth: number;
  rows: number;
  /** The cards are wider than the container (only without the min() guard). */
  overflow: boolean;
}

/**
 * How many columns a repeat(auto-…, minmax(min, 1fr)) grid gets at a container width, by
 * the CSS Grid spec: the most repetitions that fit with their minimum, gaps included, at
 * least one; auto-fit then collapses the empty tracks and their gaps.
 */
export function autoLayout(
  width: number,
  minWidth: number,
  gap: number,
  items: number,
  repeat: AutoRepeat,
  guard = false,
): AutoLayout {
  const w = Math.max(0, width);
  const g = Math.max(0, gap);
  const min = guard ? Math.min(minWidth, w) : minWidth;
  const tracks = Math.max(1, Math.floor((w + g) / (min + g)));
  const count = Math.max(0, Math.floor(items));
  const filled = Math.min(tracks, count);
  const shared = repeat === "auto-fit" ? Math.max(1, filled) : tracks;
  const fit = (w - (shared - 1) * g) / shared;
  const cardWidth = Math.max(min, fit);
  return {
    tracks,
    filled,
    columns: shared,
    cardWidth: Math.round(cardWidth * 100) / 100,
    rows: count === 0 ? 0 : Math.ceil(count / tracks),
    overflow: cardWidth > w + 0.01,
  };
}
