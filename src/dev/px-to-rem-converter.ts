import { parseDecimal } from "../_num.js";

/** Units the converter reads and writes. `%` is a font-size percentage of the parent. */
export type CssUnit = "px" | "rem" | "em" | "pt" | "%";

export const CSS_UNITS: readonly CssUnit[] = ["px", "rem", "em", "pt", "%"];

/** Browsers' default root font size when the user has not changed it. */
export const DEFAULT_ROOT_FONT_SIZE = 16;

/** Decimals kept in every result (postcss-pxtorem uses the same default). */
export const CSS_DECIMALS = 5;

/** CSS absolute units: 1in = 96px = 72pt, so 1px = 0.75pt. */
export const PT_PER_PX = 0.75;

export interface CssUnitResult {
  px: number;
  rem: number;
  em: number;
}

export interface CssLengths extends CssUnitResult {
  pt: number;
  /** font-size percentage of the parent: 150 means `150%`. */
  percent: number;
}

export interface ConversionTableRow {
  px: number;
  rem: number;
}

const TABLE_PX_VALUES = [
  1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96, 128,
];

export type LengthError = "empty" | "invalid" | "unsupported-unit" | "not-positive";

export type ParseLengthResult =
  | { ok: true; value: number; unit: CssUnit | null }
  | { ok: false; error: LengthError; unit?: string };

const UNIT_ALIASES: Record<string, CssUnit> = {
  px: "px",
  rem: "rem",
  em: "em",
  pt: "pt",
  "%": "%",
};

const E_NOTATION = /^[+-]?(?:\d+\.?\d*|\.\d+)e[+-]?\d+$/i;

function parseNumberPart(s: string, lang: string): number {
  const t = s.trim();
  if (t === "") return Number.NaN;
  if (E_NOTATION.test(t)) return Number(t);
  const r = parseDecimal(t, lang);
  return r.ok ? r.value : Number.NaN;
}

/**
 * Reads one CSS length as typed or pasted: `24`, `24px`, `1,5rem`, `150%`, `1e3px`,
 * `font-size: 16px;`. A number without a unit gives `unit: null` (the caller keeps
 * the unit it has). A unit the converter cannot map to px without the screen or the
 * font (vw, ch, …) is `unsupported-unit` with the unit named.
 */
export function parseCssLength(input: string | null | undefined, lang = "en"): ParseLengthResult {
  let s = String(input ?? "").trim();
  if (s === "") return { ok: false, error: "empty" };
  // A pasted declaration: keep the value only.
  const colon = s.lastIndexOf(":");
  if (colon !== -1) s = s.slice(colon + 1);
  s = s
    .replace(/!important\s*$/i, "")
    .replace(/;\s*$/, "")
    .trim();
  if (s === "") return { ok: false, error: "invalid" };

  const m = /^(.*?)\s*([a-z]+|%)$/i.exec(s);
  let numberPart = s;
  let unit: CssUnit | null = null;
  // "1e3" ends in letters that are part of the number, not a unit.
  if (m && !E_NOTATION.test(s)) {
    const raw = m[2].toLowerCase();
    const known = UNIT_ALIASES[raw];
    if (!known) {
      const num = parseNumberPart(m[1], lang);
      return Number.isFinite(num)
        ? { ok: false, error: "unsupported-unit", unit: raw }
        : { ok: false, error: "invalid" };
    }
    unit = known;
    numberPart = m[1];
  }
  const value = parseNumberPart(numberPart, lang);
  if (!Number.isFinite(value)) return { ok: false, error: "invalid" };
  return { ok: true, value, unit };
}

export type ParseRootResult =
  | { ok: true; px: number; fromPercent: boolean }
  | { ok: false; error: LengthError; unit?: string };

/**
 * Reads a root (or parent) font size: `16`, `16px`, `10px`, or a percentage of the
 * browser default, `62.5%` → 10px. It must be a positive number of px.
 */
export function parseFontSize(
  input: string | null | undefined,
  lang = "en",
  percentOf = DEFAULT_ROOT_FONT_SIZE,
): ParseRootResult {
  const r = parseCssLength(input, lang);
  if (!r.ok) return r;
  let px: number;
  if (r.unit === null || r.unit === "px") px = r.value;
  else if (r.unit === "%") px = (r.value / 100) * percentOf;
  else if (r.unit === "pt") px = r.value / PT_PER_PX;
  else px = r.value * percentOf; // rem / em: a multiple of the default size
  if (!Number.isFinite(px) || px <= 0) return { ok: false, error: "not-positive" };
  return { ok: true, px, fromPercent: r.unit === "%" };
}

function toPx(value: number, unit: CssUnit, root: number, parent: number): number {
  switch (unit) {
    case "px":
      return value;
    case "rem":
      return value * root;
    case "em":
      return value * parent;
    case "%":
      return (value / 100) * parent;
    case "pt":
      return value / PT_PER_PX;
  }
}

/**
 * One length in every unit. rem follows the root font size; em and % follow the
 * parent's font size (the element's own size for properties other than font-size),
 * which defaults to the root. Returns null for a non-finite value or a size ≤ 0.
 */
export function convertCssLength(
  value: number,
  unit: CssUnit,
  rootFontSize: number,
  parentFontSize: number = rootFontSize,
): CssLengths | null {
  const ok = (n: number) => Number.isFinite(n) && n > 0;
  if (!Number.isFinite(value) || !ok(rootFontSize) || !ok(parentFontSize)) return null;
  const px = toPx(value, unit, rootFontSize, parentFontSize);
  if (!Number.isFinite(px)) return null;
  return {
    px,
    rem: px / rootFontSize,
    em: px / parentFontSize,
    pt: px * PT_PER_PX,
    percent: (px / parentFontSize) * 100,
  };
}

/**
 * Older three-unit form: em at the root size. Invalid input yields zeros.
 * Prefer `convertCssLength`, which reports invalid input as null.
 */
export function convertCssUnits(value: number, unit: CssUnit, rootFontSize: number): CssUnitResult {
  const r = convertCssLength(value, unit, rootFontSize);
  if (!r) return { px: 0, rem: 0, em: 0 };
  return { px: r.px, rem: r.rem, em: r.em };
}

/** Build a px → rem reference table of common sizes for the given root font size. */
export function buildConversionTable(
  rootFontSize: number,
  pxValues: number[] = TABLE_PX_VALUES,
): ConversionTableRow[] {
  if (!Number.isFinite(rootFontSize) || rootFontSize <= 0) return [];
  return pxValues.filter((px) => Number.isFinite(px)).map((px) => ({ px, rem: px / rootFontSize }));
}

/**
 * A number as CSS writes it: a dot, up to `maxDecimals` decimals, no trailing zeros,
 * never `-0`. Non-finite input gives "0".
 */
export function formatCssNumber(value: number, maxDecimals = CSS_DECIMALS): string {
  if (!Number.isFinite(value)) return "0";
  const n = Number(value.toFixed(maxDecimals));
  return String(n === 0 ? 0 : n);
}

/** True when `formatCssNumber` had to cut digits off `value`. */
export function isRounded(value: number, maxDecimals = CSS_DECIMALS): boolean {
  if (!Number.isFinite(value)) return false;
  const shown = Number(value.toFixed(maxDecimals));
  // Float noise (0.1 + 0.2) is not rounding anyone needs to hear about.
  return Math.abs(shown - value) > Math.abs(value) * 1e-12 + 1e-12;
}

/** `formatCssNumber` with the unit: 1.5 + "rem" → "1.5rem". */
export function formatCssLength(value: number, unit: CssUnit, maxDecimals = CSS_DECIMALS): string {
  return `${formatCssNumber(value, maxDecimals)}${unit}`;
}

// ---------------------------------------------------------------------------
// A whole stylesheet: px in declaration values → rem
// ---------------------------------------------------------------------------

export interface StylesheetOptions {
  rootFontSize: number;
  /** Leave px values of 1px and less (hairline borders, outlines) as they are. Default true. */
  keepHairlines?: boolean;
  /** Decimals in the written rem values. Default 5. */
  decimals?: number;
}

export interface StylesheetResult {
  css: string;
  /** px values rewritten as rem. */
  converted: number;
  /** px values of 1px or less left alone (`keepHairlines`). */
  keptHairlines: number;
  /** px values in at-rule conditions (@media, @container, …), never rewritten. */
  keptInQueries: number;
}

// Strings, url() and comments are matched first so that px inside them is skipped.
// A number counts only when it does not continue a word (`--gap-8px`, `.w-10px`).
const VALUE_PX =
  /url\([^)]*\)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|\/\*[\s\S]*?\*\/|(?<![\w.#-])([+-]?)(\d*\.?\d+(?:e[+-]?\d+)?)px(?![\w-])/gi;

function skipString(css: string, at: number): number {
  const q = css[at];
  let j = at + 1;
  while (j < css.length) {
    const c = css[j];
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === q || c === "\n") return j + 1;
    j++;
  }
  return j;
}

function withoutComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?(\*\/|$)/g, "");
}

function countPx(s: string): number {
  let count = 0;
  for (const m of s.matchAll(VALUE_PX)) if (m[2] !== undefined) count++;
  return count;
}

/** Index of the first `:` outside comments and strings, or -1. */
function declarationColon(chunk: string): number {
  for (let j = 0; j < chunk.length; j++) {
    const c = chunk[j];
    if (c === "/" && chunk[j + 1] === "*") {
      const e = chunk.indexOf("*/", j + 2);
      if (e === -1) return -1;
      j = e + 1;
    } else if (c === '"' || c === "'") {
      j = skipString(chunk, j) - 1;
    } else if (c === ":") {
      return j;
    }
  }
  return -1;
}

/**
 * Rewrites px as rem in the declaration values of a stylesheet (or of bare
 * declarations such as `padding: 16px; margin: 0 8px`). Selectors, property names,
 * custom-property names, comments, strings and url() are untouched. px in at-rule
 * conditions stays: rem in a media query means the browser's default size, not the
 * root font size, so the breakpoint would move.
 */
export function convertStylesheetPx(css: string, options: StylesheetOptions): StylesheetResult {
  const root = options.rootFontSize;
  const result: StylesheetResult = { css, converted: 0, keptHairlines: 0, keptInQueries: 0 };
  if (!Number.isFinite(root) || root <= 0) return result;
  const keepHairlines = options.keepHairlines !== false;
  const decimals = options.decimals ?? CSS_DECIMALS;

  const convertValue = (value: string): string =>
    value.replace(VALUE_PX, (match, sign: string | undefined, num: string | undefined) => {
      if (num === undefined) return match;
      const px = Number(`${sign ?? ""}${num}`);
      if (!Number.isFinite(px)) return match;
      if (keepHairlines && px !== 0 && Math.abs(px) <= 1) {
        result.keptHairlines++;
        return match;
      }
      result.converted++;
      return `${formatCssNumber(px / root, decimals)}rem`;
    });

  const out: string[] = [];
  const n = css.length;
  let i = 0;
  while (i < n) {
    // One statement: up to `;`, `{` or `}` outside parentheses, strings and comments.
    let j = i;
    let paren = 0;
    while (j < n) {
      const c = css[j];
      if (c === "/" && css[j + 1] === "*") {
        const e = css.indexOf("*/", j + 2);
        j = e === -1 ? n : e + 2;
        continue;
      }
      if (c === '"' || c === "'") {
        j = skipString(css, j);
        continue;
      }
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === "(") paren++;
      else if (c === ")") paren = Math.max(0, paren - 1);
      else if (paren === 0 && (c === ";" || c === "{" || c === "}")) break;
      j++;
    }
    j = Math.min(j, n);
    const chunk = css.slice(i, j);
    const end = j < n ? css[j] : "";
    const head = withoutComments(chunk).trim();

    if (head.startsWith("@")) {
      result.keptInQueries += countPx(chunk);
      out.push(chunk);
    } else if (end === "{" || head === "") {
      out.push(chunk); // a selector, or only whitespace and comments
    } else {
      const colon = declarationColon(chunk);
      out.push(
        colon === -1 ? chunk : chunk.slice(0, colon + 1) + convertValue(chunk.slice(colon + 1)),
      );
    }
    out.push(end);
    i = j + 1;
  }
  result.css = out.join("");
  return result;
}
