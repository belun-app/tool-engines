/**
 * Client-side PDF page numberer.
 *
 * Stamps a page number onto every chosen page of a PDF and writes a new file. The number is
 * drawn as real text, so it stays selectable, searchable, and sharp at any zoom — no
 * rasterising, no watermark, and the original page content is not re-encoded.
 *
 * A label in Latin letters uses one of the 14 built-in PDF fonts. A label with letters outside
 * WinAnsi (Cyrillic «Страница 3 из 12», Greek) needs a font the caller passes in
 * (`unicodeFont`, a TrueType file): the glyphs the labels use are embedded as a subset.
 * A character the font has no glyph for stops the run with an error naming it — nothing is
 * dropped silently.
 *
 * Placement works in the viewer's frame: pages with a /Rotate flag get a matching transform,
 * and the visible area is the CropBox, not the MediaBox, so a cropped page keeps its number
 * on the page. The stamp is written into its own content stream after a restore, which keeps
 * it in place when the original page leaves an unbalanced `q` behind. Bookmarks, links, form
 * fields, page labels and the title are carried into the new file.
 *
 * For printed books the facing layout mirrors left and right on even pages, so the number
 * stays on the outer edge; the selection can be narrowed to odd or even pages.
 */

import {
  type OverlayTrueType,
  PASSWORD_REQUIRED,
  type PageSelection,
  type PdfDocument,
  type PdfInflate,
  UNSUPPORTED_ENCRYPTION,
  WRONG_PASSWORD,
  buildPdf,
  findEncryption,
  pageRotation,
  parseDocument,
  parsePageRanges,
  sanitizeWinAnsi,
  standardTextWidth,
  viewTransform,
  visibleBox,
  winAnsiHex,
} from "./_pdf-lib.js";
import { type SfntFont, parseFont, subsetTtf } from "./_sfnt.js";

export type { PdfInflate } from "./_pdf-lib.js";
export { formatFileSize, parsePageRanges } from "./_pdf-lib.js";

/* ------------------------------------------------------------------ *
 * Options
 * ------------------------------------------------------------------ */

export type NumberStyle = "arabic" | "roman-lower" | "roman-upper" | "alpha-lower" | "alpha-upper";

export type NumberPosition =
  | "bottom-left"
  | "bottom-center"
  | "bottom-right"
  | "top-left"
  | "top-center"
  | "top-right";

export type NumberFont = "helvetica" | "helvetica-bold" | "times" | "times-bold" | "courier";

/**
 * `single`: every page uses the chosen position. `facing`: a printed book or a booklet — odd
 * pages (right-hand) use it, even pages (left-hand) get it mirrored, so a right corner becomes
 * the left one and the number always sits on the outer edge.
 */
export type PageLayout = "single" | "facing";

/** Narrows the selection to odd or even physical pages. */
export type PageParity = "all" | "odd" | "even";

/**
 * File names (without .ttf) of the bundled Belun Sans / Serif / Mono faces that stand in for
 * each built-in font when a label needs letters outside Latin-1. They are subsets of Arimo,
 * Tinos and Cousine (SIL OFL), whose letters are as wide as Helvetica, Times and Courier.
 */
export const UNICODE_FACES: Record<NumberFont, string> = {
  helvetica: "sans-r",
  "helvetica-bold": "sans-b",
  times: "serif-r",
  "times-bold": "serif-b",
  courier: "mono-r",
};

/** Lowest and highest values the engine accepts; the page shows the clamped value. */
export const LIMITS = {
  fontSize: { min: 4, max: 72 },
  margin: { min: 0, max: 200 },
  startNumber: { min: 0, max: 99999 },
} as const;

export interface PageNumberOptions {
  /** Template for the stamp. `{n}` is the page number, `{total}` the last number used. */
  format?: string;
  /** The number printed on the first page that gets one. Defaults to 1. */
  startNumber?: number;
  style?: NumberStyle;
  position?: NumberPosition;
  font?: NumberFont;
  /** Type size in points. Clamped to 4–72. */
  fontSize?: number;
  /** Distance from the page edge in points. 72 points is one inch. Clamped to 0–200. */
  margin?: number;
  /** Which pages get a number, e.g. "2-". Empty or omitted means every page. */
  ranges?: string;
  /** Only odd or only even pages of the selection. Numbers still count every page. */
  parity?: PageParity;
  /** `facing` mirrors left and right on even pages. Defaults to `single`. */
  layout?: PageLayout;
  /** Text colour as #rrggbb or #rgb. Defaults to black. */
  color?: string;
  /**
   * A TrueType font for labels with letters the built-in fonts lack (see `needsUnicodeFont`),
   * normally the `UNICODE_FACES` face of `font`. Not used for Latin labels.
   */
  unicodeFont?: Uint8Array;
}

/** Why a file could not be read or numbered; the page turns the code into words. */
export type NumberError =
  | "empty"
  | "not_pdf"
  | "damaged"
  | "password"
  | "encryption"
  | "no_pages"
  | "no_n"
  | "format_empty"
  | "bad_range"
  | "out_of_range"
  | "parity_empty"
  | "color"
  | "glyphs"
  | "font"
  | "failed";

/** Size of a page as the reader sees it (after /Rotate), in points. */
export interface PageSize {
  width: number;
  height: number;
}

export interface PdfInfo {
  ok: boolean;
  error?: NumberError;
  pageCount: number;
  /** Visible size of every page, for a preview of where the number goes. */
  pages: PageSize[];
  /** Opens without a password but carries an owner password (print or copy restrictions). */
  restricted: boolean;
}

export interface AddPageNumbersResult {
  ok: boolean;
  error?: NumberError;
  /** The offending part of the input: a range token, or the characters without a glyph. */
  errorToken?: string;
  bytes: Uint8Array;
  pageCount: number;
  numberedCount: number;
  /** What was stamped on the first numbered page, for a confirmation line in the UI. */
  firstLabel: string;
  /** What was stamped on the last numbered page. */
  lastLabel: string;
  sizeBytes: number;
  /** True when the labels were set in the embedded `unicodeFont`. */
  embeddedFont: boolean;
}

const DEFAULTS = {
  format: "{n}",
  startNumber: 1,
  style: "arabic" as NumberStyle,
  position: "bottom-center" as NumberPosition,
  font: "helvetica" as NumberFont,
  fontSize: 11,
  margin: 36,
  color: "#000000",
};

const BASE_FONTS: Record<NumberFont, string> = {
  helvetica: "Helvetica",
  "helvetica-bold": "Helvetica-Bold",
  times: "Times-Roman",
  "times-bold": "Times-Bold",
  courier: "Courier",
};

/** Resource name for the stamp font. Deliberately odd so it cannot collide with the page's own. */
const FONT_RESOURCE = "PageNumberFont";

/* ------------------------------------------------------------------ *
 * Number formatting
 * ------------------------------------------------------------------ */

const ROMAN: Array<[number, string]> = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

function toRoman(value: number): string {
  // Roman numerals have no zero and get silly past 3999, so fall back to digits outside that.
  if (value < 1 || value > 3999) return String(value);
  let left = value;
  let out = "";
  for (const [weight, glyphs] of ROMAN) {
    while (left >= weight) {
      out += glyphs;
      left -= weight;
    }
  }
  return out;
}

/** Spreadsheet-column lettering: a…z, then aa, ab, and so on. */
function toAlpha(value: number): string {
  if (value < 1) return String(value);
  let left = value;
  let out = "";
  while (left > 0) {
    const rem = (left - 1) % 26;
    out = String.fromCharCode(97 + rem) + out;
    left = Math.floor((left - 1) / 26);
  }
  return out;
}

function renderNumber(value: number, style: NumberStyle): string {
  switch (style) {
    case "roman-lower":
      return toRoman(value);
    case "roman-upper":
      return toRoman(value).toUpperCase();
    case "alpha-lower":
      return toAlpha(value);
    case "alpha-upper":
      return toAlpha(value).toUpperCase();
    default:
      return String(value);
  }
}

/**
 * The template as it will be drawn: tabs become spaces, other control characters go, and it is
 * cut to 80 characters.
 */
function cleanFormat(format: string | undefined): string {
  return Array.from((format ?? DEFAULTS.format).replace(/\t/g, " "))
    .filter((ch) => {
      const c = ch.codePointAt(0) ?? 0;
      return c >= 32 && !(c >= 0x7f && c <= 0x9f);
    })
    .slice(0, 80)
    .join("");
}

/**
 * Fills `{n}` and `{total}` in the template. Anything else in the template is kept verbatim,
 * which is what lets people write "Page 3 of 12", «Стр. 3», "— 3 —", or a section prefix.
 */
function fillTemplate(format: string, value: string, total: string): string {
  return format.replace(/\{n\}/g, value).replace(/\{total\}/g, total);
}

/** True when the format has characters the built-in PDF fonts cannot draw (Cyrillic, Greek…). */
export function needsUnicodeFont(format: string): boolean {
  return sanitizeWinAnsi(cleanFormat(format)).dropped;
}

/** The label this configuration stamps on the nth numbered page (0-based). For UI previews. */
export function pageNumberLabel(
  options: PageNumberOptions,
  offset: number,
  numberedCount: number,
): string {
  const start = clampInt(options.startNumber, DEFAULTS.startNumber, LIMITS.startNumber);
  const style = options.style ?? DEFAULTS.style;
  const total = renderNumber(start + Math.max(1, numberedCount) - 1, style);
  return fillTemplate(cleanFormat(options.format), renderNumber(start + offset, style), total);
}

function clampInt(
  value: number | undefined,
  fallback: number,
  range: { min: number; max: number },
): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(range.min, Math.min(range.max, Math.round(value)));
}

function clamp(
  value: number | undefined,
  fallback: number,
  range: { min: number; max: number },
): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(range.min, Math.min(range.max, value));
}

/**
 * The values the engine will really use for size, margin and first number, for the page to
 * show in its fields instead of a number it silently ignores.
 */
export function clampedValues(options: PageNumberOptions): {
  fontSize: number;
  margin: number;
  startNumber: number;
} {
  return {
    fontSize: clamp(options.fontSize, DEFAULTS.fontSize, LIMITS.fontSize),
    margin: clamp(options.margin, DEFAULTS.margin, LIMITS.margin),
    startNumber: clampInt(options.startNumber, DEFAULTS.startNumber, LIMITS.startNumber),
  };
}

/** A colour component with three decimals, enough for 8-bit channels. */
function fmt3(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

/**
 * A CSS hex colour as PDF fill components 0–1, or null when it is not one. Accepts #rgb and
 * #rrggbb, with or without the hash.
 */
export function parseHexColor(value: string | undefined): [number, number, number] | null {
  const raw = (value ?? DEFAULTS.color).trim().replace(/^#/, "");
  const hex = /^[0-9a-f]{3}$/i.test(raw)
    ? raw.replace(/./g, (c) => c + c)
    : /^[0-9a-f]{6}$/i.test(raw)
      ? raw
      : null;
  if (!hex) return null;
  return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
}

/** The position mirrored left to right: bottom-left becomes bottom-right; centres stay. */
export function mirrorPosition(position: NumberPosition): NumberPosition {
  if (position.endsWith("-left")) return position.replace("-left", "-right") as NumberPosition;
  if (position.endsWith("-right")) return position.replace("-right", "-left") as NumberPosition;
  return position;
}

/**
 * Where the number goes on physical page `page` (1-based). In a facing layout even pages are
 * left-hand pages and get the mirror image of the chosen position.
 */
export function positionForPage(
  position: NumberPosition,
  layout: PageLayout | undefined,
  page: number,
): NumberPosition {
  return layout === "facing" && page % 2 === 0 ? mirrorPosition(position) : position;
}

/* ------------------------------------------------------------------ *
 * Stamp placement
 * ------------------------------------------------------------------ */

/** Where a label of `width` points goes on a page of the given visible size, in view space. */
export function stampPosition(
  position: NumberPosition,
  width: number,
  fontSize: number,
  margin: number,
  viewWidth: number,
  viewHeight: number,
): { x: number; y: number } {
  let x: number;
  if (position.endsWith("-left")) x = margin;
  else if (position.endsWith("-right")) x = viewWidth - margin - width;
  else x = (viewWidth - width) / 2;

  // A tall type size at the top edge would otherwise sit with its ascenders off the paper.
  const y = position.startsWith("top-") ? viewHeight - margin - fontSize : margin;

  return {
    x: Math.max(0, Math.min(x, Math.max(0, viewWidth - width))),
    y: Math.max(0, Math.min(y, Math.max(0, viewHeight - fontSize))),
  };
}

/** How one label is drawn: its width in points and the hex body of the `Tj` string. */
interface Shaped {
  width: number;
  hex: string;
}

function stampContent(
  shaped: Shaped,
  placement: { position: NumberPosition; fontSize: number; margin: number; fill: string },
  rotation: number,
  box: { x0: number; y0: number; width: number; height: number },
): string {
  const { matrix, viewWidth, viewHeight } = viewTransform(rotation, box);
  const { fontSize, margin, position, fill } = placement;
  const { x, y } = stampPosition(position, shaped.width, fontSize, margin, viewWidth, viewHeight);

  return [
    "q",
    `${matrix.map(fmt).join(" ")} cm`,
    "BT",
    `/${FONT_RESOURCE} ${fmt(fontSize)} Tf`,
    fill,
    `${fmt(x)} ${fmt(y)} Td`,
    `<${shaped.hex}> Tj`,
    "ET",
    "Q",
    "",
  ].join("\n");
}

/** Six capital letters marking a font subset, derived from the glyphs it holds. */
function subsetTag(gids: number[]): string {
  let h = 2166136261;
  for (const g of gids) h = Math.imul(h ^ g, 16777619) >>> 0;
  let tag = "";
  for (let i = 0; i < 6; i++) {
    tag += String.fromCharCode(65 + (h % 26));
    h = Math.floor(h / 26) + i * 7919;
  }
  return tag;
}

function embeddedFont(font: SfntFont, used: Map<number, string>): OverlayTrueType {
  const gids = [...used.keys()].sort((a, b) => a - b);
  const k = 1000 / font.unitsPerEm;
  const widths = new Map<number, number>();
  for (const g of gids) widths.set(g, font.advance(g) * 1000);
  const clean = font.postScriptName.replace(/[^A-Za-z0-9-]/g, "") || "Font";
  return {
    baseFont: `${subsetTag(gids)}+${clean}`,
    program: subsetTtf(font, gids),
    widths,
    unicode: used,
    bbox: font.bbox.map((v) => Math.round(v * k)) as [number, number, number, number],
    ascent: Math.round(font.ascent * 1000),
    descent: Math.round(-font.descent * 1000),
    capHeight: Math.round(font.capHeight * 1000),
    italicAngle: font.italicAngle,
    flags: (font.fixedPitch ? 1 : 0) | 4,
    stemV: font.bold ? 140 : 80,
  };
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

function errorCode(message: string | undefined): NumberError {
  if (message === "not a PDF file") return "not_pdf";
  if (message === PASSWORD_REQUIRED || message === WRONG_PASSWORD) return "password";
  if (message === UNSUPPORTED_ENCRYPTION) return "encryption";
  if (message === "no pages found") return "no_pages";
  return "damaged";
}

/** Opens a PDF, trying the empty user password that restriction-only files carry. */
async function open(
  data: Uint8Array,
  inflate: PdfInflate,
): Promise<{ doc: PdfDocument | null; error?: NumberError }> {
  try {
    const { doc, error } = await parseDocument(data, inflate, { password: "" });
    return doc ? { doc } : { doc: null, error: errorCode(error) };
  } catch {
    return { doc: null, error: "damaged" };
  }
}

/** Reads a single PDF and reports its pages. */
export async function readPdfInfo(data: Uint8Array, inflate: PdfInflate): Promise<PdfInfo> {
  const fail = (error: NumberError): PdfInfo => ({
    ok: false,
    error,
    pageCount: 0,
    pages: [],
    restricted: false,
  });
  if (!data || data.length === 0) return fail("empty");
  const { doc, error } = await open(data, inflate);
  if (!doc) return fail(error ?? "damaged");
  const pages = doc.pages.map((page) => {
    const { viewWidth, viewHeight } = viewTransform(pageRotation(page), visibleBox(doc, page));
    return { width: viewWidth, height: viewHeight };
  });
  return {
    ok: true,
    pageCount: doc.pages.length,
    pages,
    restricted: findEncryption(data, doc.objects).encrypt !== null,
  };
}

/**
 * Stamps page numbers onto a PDF and returns the new file. Pages outside the selection are
 * copied through untouched; bookmarks, internal links, form fields, page labels and the
 * document's title and author are kept.
 */
export async function addPageNumbers(
  data: Uint8Array,
  options: PageNumberOptions,
  inflate: PdfInflate,
): Promise<AddPageNumbersResult> {
  const empty: AddPageNumbersResult = {
    ok: false,
    bytes: new Uint8Array(0),
    pageCount: 0,
    numberedCount: 0,
    firstLabel: "",
    lastLabel: "",
    sizeBytes: 0,
    embeddedFont: false,
  };

  if (!data || data.length === 0) return { ...empty, error: "empty" };

  const style = options.style ?? DEFAULTS.style;
  const format = cleanFormat(options.format);
  const { fontSize, margin, startNumber: start } = clampedValues(options);
  const font = options.font ?? DEFAULTS.font;
  const position = options.position ?? DEFAULTS.position;
  const rgb = parseHexColor(options.color);

  if (!format.includes("{n}")) return { ...empty, error: "no_n" };
  if (!rgb) return { ...empty, error: "color", errorToken: options.color ?? "" };
  const fill = rgb.every((c) => c === 0) ? "0 g" : `${rgb.map(fmt3).join(" ")} rg`;

  const parsed = await open(data, inflate);
  if (!parsed.doc) return { ...empty, error: parsed.error ?? "damaged" };

  const doc = parsed.doc;
  const pageCount = doc.pages.length;

  let targets: number[];
  const spec = (options.ranges ?? "").trim();
  if (spec) {
    const ranges = parsePageRanges(spec, pageCount);
    if (!ranges.ok) {
      const token = /^"(.*)" is not/.exec(ranges.error ?? "")?.[1];
      return token !== undefined
        ? { ...empty, pageCount, error: "bad_range", errorToken: token }
        : { ...empty, pageCount, error: "out_of_range" };
    }
    targets = ranges.pages;
  } else {
    targets = Array.from({ length: pageCount }, (_, i) => i + 1);
  }
  const parity = options.parity ?? "all";
  if (parity !== "all") {
    targets = targets.filter((page) => page % 2 === (parity === "odd" ? 1 : 0));
    if (targets.length === 0) return { ...empty, pageCount, error: "parity_empty" };
  }

  // Numbers advance with the physical page, not with the selection, so skipping a cover page
  // leaves the body reading 1, 2, 3 instead of jumping.
  const firstPage = targets[0];
  const lastPage = targets[targets.length - 1];
  const totalLabel = renderNumber(start + (lastPage - firstPage), style);

  const labels = new Map<number, string>();
  for (const page of targets) {
    labels.set(
      page,
      fillTemplate(format, renderNumber(start + (page - firstPage), style), totalLabel),
    );
  }
  if (![...labels.values()].some((label) => label.trim())) {
    return { ...empty, pageCount, error: "format_empty" };
  }

  // Latin labels use the built-in font; anything else is set in the embedded font.
  const unicode = needsUnicodeFont(format);
  let shape: (label: string) => Shaped;
  let trueType: OverlayTrueType | undefined;
  if (unicode) {
    const ttf = options.unicodeFont ? parseFont(options.unicodeFont) : null;
    if (!ttf || ttf.kind !== "ttf" || !ttf.embeddable)
      return { ...empty, pageCount, error: "font" };
    const used = new Map<number, string>();
    const missing = new Set<string>();
    for (const label of labels.values()) {
      for (const ch of label) {
        const gid = ttf.glyphOf(ch.codePointAt(0) ?? 0);
        if (gid === 0) missing.add(ch);
        else if (!used.has(gid)) used.set(gid, ch);
      }
    }
    if (missing.size > 0) {
      return { ...empty, pageCount, error: "glyphs", errorToken: [...missing].join("") };
    }
    try {
      trueType = embeddedFont(ttf, used);
    } catch {
      return { ...empty, pageCount, error: "font" };
    }
    shape = (label) => {
      let width = 0;
      let hex = "";
      for (const ch of label) {
        const gid = ttf.glyphOf(ch.codePointAt(0) ?? 0);
        width += ttf.advance(gid) * fontSize;
        hex += gid.toString(16).padStart(4, "0");
      }
      return { width, hex };
    };
  } else {
    shape = (label) => ({
      width: standardTextWidth(label, BASE_FONTS[font], fontSize),
      hex: winAnsiHex(label),
    });
  }

  const overlayFont = { name: FONT_RESOURCE, baseFont: BASE_FONTS[font], trueType };
  const selections: PageSelection[] = doc.pages.map((page, i) => {
    const label = labels.get(i + 1);
    if (label === undefined || !label.trim()) return { index: i };
    const placement = {
      position: positionForPage(position, options.layout, i + 1),
      fontSize,
      margin,
      fill,
    };
    const content = stampContent(
      shape(label),
      placement,
      pageRotation(page),
      visibleBox(doc, page),
    );
    return { index: i, overlay: { content, fonts: [overlayFont] } };
  });

  let bytes: Uint8Array;
  try {
    bytes = buildPdf(doc, selections, { keepDocument: true });
  } catch {
    return { ...empty, pageCount, error: "failed" };
  }

  return {
    ok: true,
    bytes,
    pageCount,
    numberedCount: [...labels.values()].filter((label) => label.trim()).length,
    firstLabel: labels.get(firstPage) ?? "",
    lastLabel: labels.get(lastPage) ?? "",
    sizeBytes: bytes.length,
    embeddedFont: unicode,
  };
}
