/**
 * Client-side PDF page rotator.
 *
 * Reads one PDF and writes it again with chosen pages turned by quarter turns. Only each page's
 * /Rotate number changes: content, images and fonts are copied byte for byte, so nothing is
 * re-rendered and nothing loses quality. Bookmarks, internal links, named destinations, form
 * fields, page labels and the document title come along. A file that only restricts printing or
 * copying (an owner password) opens; a file that needs a password to open, or one that was cut
 * short, is refused with a reason.
 */

import {
  type PdfDocument,
  type PdfInflate,
  UNREADABLE_PARTS,
  buildPdf,
  normalizeAngle,
  pageRotation,
  visibleBox,
} from "./_pdf-lib.js";
import { type OpenedPdf, baseNameOf, openPdfForSplit, parseRangeGroups } from "./pdf-splitter.js";

export type { PdfInflate } from "./_pdf-lib.js";
export { formatFileSize, parsePageRanges } from "./_pdf-lib.js";

/** Why a file could not be read or rotated; the page turns the code into words. */
export type RotateError =
  | "empty"
  | "not_pdf"
  | "damaged"
  | "password"
  | "encryption"
  | "no_pages"
  | "bad_angle"
  | "no_ranges"
  | "bad_range"
  | "out_of_range"
  | "no_match"
  | "nothing_turned"
  | "failed";

/** One page as a reader shows it before any turn. */
export interface PageShape {
  /** The page's own /Rotate (own or inherited): 0, 90, 180 or 270. */
  rotation: number;
  /** Width and height as shown, in points, after the page's own rotation. */
  width: number;
  height: number;
}

export interface PdfInfo {
  ok: boolean;
  error?: RotateError;
  pageCount: number;
  /** The file had an owner password only (no printing, copying…); the output opens freely. */
  restricted: boolean;
  /** How many bookmarks the file has at all levels. */
  bookmarkCount: number;
  /** The file has fillable form fields. */
  hasForm: boolean;
  pages: PageShape[];
}

/** A parsed file, kept between reading it and writing it. */
export interface OpenedRotatePdf {
  doc: PdfDocument;
  info: PdfInfo;
}

/** Which pages a turn applies to. */
export type PageSet = "all" | "odd" | "even" | "landscape" | "portrait" | "ranges";

export interface RotateOptions {
  /** Degrees to add clockwise: 90, 180 or 270 (-90 is a quarter turn to the left). */
  angle?: number;
  /** Which pages to turn, e.g. "2, 4-6". Empty or omitted means every page. */
  ranges?: string;
  /** Pick pages by kind instead of numbers. Default "ranges" when `ranges` is set, else "all". */
  pages?: PageSet;
  /**
   * Per-page turns instead of one angle: degrees to add to page i (0-based), clockwise.
   * Takes precedence over `angle`, `ranges` and `pages`.
   */
  turns?: readonly number[];
}

export interface PdfRotateResult {
  ok: boolean;
  error?: RotateError;
  /** The part of the input that is wrong, for "bad_range". */
  errorToken?: string;
  bytes: Uint8Array;
  pageCount: number;
  /** Pages whose orientation changed. */
  rotatedCount: number;
  sizeBytes: number;
}

export type TurnsResult =
  | { ok: true; turns: number[] }
  | { ok: false; error: RotateError; errorToken?: string };

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

const emptyInfo = (error: RotateError): PdfInfo => ({
  ok: false,
  error,
  pageCount: 0,
  restricted: false,
  bookmarkCount: 0,
  hasForm: false,
  pages: [],
});

function shapesOf(doc: PdfDocument): PageShape[] {
  return doc.pages.map((page) => {
    const rotation = pageRotation(page);
    const box = visibleBox(doc, page);
    const sideways = rotation === 90 || rotation === 270;
    return {
      rotation,
      width: sideways ? box.height : box.width,
      height: sideways ? box.width : box.height,
    };
  });
}

/** Parses a PDF once; the result is passed to `rotateOpened` and to the page renderer. */
export async function openPdfForRotate(
  data: Uint8Array,
  inflate: PdfInflate,
): Promise<{ ok: true; value: OpenedRotatePdf } | { ok: false; error: RotateError }> {
  const opened = await openPdfForSplit(data, inflate);
  if (!opened.ok) {
    const known: readonly RotateError[] = [
      "empty",
      "not_pdf",
      "password",
      "encryption",
      "no_pages",
    ];
    const error = known.find((code) => code === opened.error) ?? "damaged";
    return { ok: false, error };
  }
  const { doc, info }: OpenedPdf = opened.value;
  return {
    ok: true,
    value: {
      doc,
      info: {
        ok: true,
        pageCount: info.pageCount,
        restricted: info.restricted,
        bookmarkCount: info.bookmarkCount,
        hasForm: info.hasForm,
        pages: shapesOf(doc),
      },
    },
  };
}

/** Reads a PDF and reports its pages, their orientation, bookmarks and restrictions. */
export async function readPdfInfo(data: Uint8Array, inflate: PdfInflate): Promise<PdfInfo> {
  const opened = await openPdfForRotate(data, inflate);
  return opened.ok ? opened.value.info : emptyInfo(opened.error);
}

/* ------------------------------------------------------------------ *
 * Choosing pages and turns
 * ------------------------------------------------------------------ */

/** A whole number of quarter turns, as 0, 90, 180 or 270; null for anything else. */
export function quarterTurn(deg: number): number | null {
  if (!Number.isFinite(deg) || Math.abs(deg % 90) > 1e-9) return null;
  return normalizeAngle(deg);
}

/** True when the page as shown is wider than tall. A square page is neither. */
export function isLandscape(shape: PageShape): boolean {
  return shape.width > shape.height;
}

/** True when the page as shown is taller than wide. */
export function isPortrait(shape: PageShape): boolean {
  return shape.height > shape.width;
}

/**
 * The 1-based pages a set picks. "ranges" reads `ranges` ("2, 4-6", "5-" to the end); an empty
 * "ranges" means every page.
 */
export function pickPages(
  shapes: readonly PageShape[],
  set: PageSet,
  ranges = "",
): { ok: true; pages: number[] } | { ok: false; error: RotateError; errorToken?: string } {
  const count = shapes.length;
  if (count === 0) return { ok: false, error: "no_pages" };
  const all = Array.from({ length: count }, (_, i) => i + 1);
  let pages: number[];
  switch (set) {
    case "all":
      return { ok: true, pages: all };
    case "odd":
      pages = all.filter((p) => p % 2 === 1);
      break;
    case "even":
      pages = all.filter((p) => p % 2 === 0);
      break;
    case "landscape":
      pages = all.filter((p) => isLandscape(shapes[p - 1]));
      break;
    case "portrait":
      pages = all.filter((p) => isPortrait(shapes[p - 1]));
      break;
    case "ranges": {
      if (!ranges.trim()) return { ok: true, pages: all };
      const parsed = parseRangeGroups(ranges, count);
      if (!parsed.ok) {
        return {
          ok: false,
          error: parsed.error,
          ...(parsed.token !== undefined ? { errorToken: parsed.token } : {}),
        };
      }
      pages = [...new Set(parsed.groups.flat())].sort((a, b) => a - b);
      break;
    }
    default:
      return { ok: false, error: "failed" };
  }
  if (pages.length === 0) return { ok: false, error: "no_match" };
  return { ok: true, pages };
}

/**
 * Per-page turns for one angle applied to a set of pages, added to `base` (the turns chosen so
 * far, 0 by default). The result holds 0, 90, 180 or 270 for every page.
 */
export function turnsFor(
  shapes: readonly PageShape[],
  angle: number,
  set: PageSet,
  ranges = "",
  base: readonly number[] = [],
): TurnsResult {
  const turn = quarterTurn(angle);
  if (turn === null || turn === 0) return { ok: false, error: "bad_angle" };
  const picked = pickPages(shapes, set, ranges);
  if (!picked.ok) return picked;
  const turns = shapes.map((_, i) => normalizeAngle(base[i] ?? 0));
  for (const p of picked.pages) turns[p - 1] = normalizeAngle(turns[p - 1] + turn);
  return { ok: true, turns };
}

/* ------------------------------------------------------------------ *
 * Writing
 * ------------------------------------------------------------------ */

/** "report-rotated.pdf" for "report.pdf"; "document-rotated.pdf" when nothing is left. */
export function rotatedName(name: string | undefined): string {
  return `${baseNameOf(name)}-rotated.pdf`;
}

const failed = (error: RotateError, pageCount = 0, errorToken?: string): PdfRotateResult => ({
  ok: false,
  error,
  ...(errorToken !== undefined ? { errorToken } : {}),
  bytes: new Uint8Array(0),
  pageCount,
  rotatedCount: 0,
  sizeBytes: 0,
});

/**
 * Writes the file opened with `openPdfForRotate` with page i turned by `turns[i]` degrees
 * clockwise on top of its own rotation. Pages with no turn keep their orientation.
 */
export function rotateOpened(opened: OpenedRotatePdf, turns: readonly number[]): PdfRotateResult {
  const { doc, info } = opened;
  const pageCount = info.pageCount;
  const added: number[] = [];
  for (let i = 0; i < pageCount; i++) {
    const turn = quarterTurn(turns[i] ?? 0);
    if (turn === null) return failed("bad_angle", pageCount);
    added.push(turn);
  }
  const rotatedCount = added.filter((t) => t !== 0).length;
  if (rotatedCount === 0) return failed("nothing_turned", pageCount);

  let bytes: Uint8Array;
  try {
    bytes = buildPdf(
      doc,
      doc.pages.map((page, index) =>
        added[index] === 0
          ? { index }
          : { index, rotate: normalizeAngle(pageRotation(page) + added[index]) },
      ),
      { keepDocument: true },
    );
  } catch (e) {
    return failed(
      e instanceof Error && e.message === UNREADABLE_PARTS ? "damaged" : "failed",
      pageCount,
    );
  }
  return { ok: true, bytes, pageCount, rotatedCount, sizeBytes: bytes.length };
}

/**
 * Reads and rotates a PDF in one call: either per-page `turns`, or one `angle` for the pages
 * that `pages` / `ranges` pick (every page by default).
 */
export async function rotatePdf(
  data: Uint8Array,
  options: RotateOptions,
  inflate: PdfInflate,
): Promise<PdfRotateResult> {
  const opened = await openPdfForRotate(data, inflate);
  if (!opened.ok) return failed(opened.error);
  const { info } = opened.value;
  if (options.turns) return rotateOpened(opened.value, options.turns);

  const set: PageSet = options.pages ?? ((options.ranges ?? "").trim() ? "ranges" : "all");
  const chosen = turnsFor(info.pages, options.angle ?? Number.NaN, set, options.ranges ?? "");
  if (!chosen.ok) return failed(chosen.error, info.pageCount, chosen.errorToken);
  return rotateOpened(opened.value, chosen.turns);
}
