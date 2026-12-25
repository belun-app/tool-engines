/**
 * Client-side PDF splitter.
 *
 * Reads one PDF and writes new PDFs from chosen pages, entirely in the browser. Modes:
 *   - "ranges":    every range ("1-3, 4-8, 9-") becomes its own file, in the order typed.
 *   - "extract":   the chosen pages ("1-3, 7") go into one file, in page order.
 *   - "every":     fixed chunks of N pages.
 *   - "each":      one file per page.
 *   - "bookmarks": a file per top-level bookmark (chapter), named after it.
 *   - "size":      as many pages per file as fit under a size limit.
 *
 * Page content is copied byte for byte by the shared PDF core. Bookmarks, internal links, form
 * fields, page labels and the document title come along for the pages each file keeps. Files
 * that only restrict printing or copying (an owner password) open; a file that needs a password
 * to open, or one that was cut short, is refused with a reason.
 */

import {
  PASSWORD_REQUIRED,
  type PVal,
  type PdfDocument,
  type PdfInflate,
  UNREADABLE_PARTS,
  UNSUPPORTED_ENCRYPTION,
  WRONG_PASSWORD,
  buildPdf,
  buildZip,
  dictOf,
  findEncryption,
  missingPageContent,
  nameOf,
  parseDocument,
} from "./_pdf-lib.js";
import { readOutline } from "./_pdf-tags.js";

export type { PdfInflate, PdfDocument } from "./_pdf-lib.js";
export { formatFileSize, parsePageRanges, buildZip } from "./_pdf-lib.js";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** Why a file could not be read or split; the page turns the code into words. */
export type SplitError =
  | "empty"
  | "not_pdf"
  | "damaged"
  | "password"
  | "encryption"
  | "no_pages"
  | "no_ranges"
  | "bad_range"
  | "out_of_range"
  | "bad_every"
  | "bad_size"
  | "no_bookmarks"
  | "failed";

export type SplitMode = "ranges" | "extract" | "every" | "each" | "bookmarks" | "size";

/** A top-level bookmark that starts a part. */
export interface Chapter {
  title: string;
  /** 1-based first page. */
  page: number;
}

export interface PdfInfo {
  ok: boolean;
  error?: SplitError;
  pageCount: number;
  /** The file had an owner password only (no printing, copying…); the parts open freely. */
  restricted: boolean;
  /** Top-level bookmarks with a page, in page order; one per page at most. */
  chapters: Chapter[];
  /** How many bookmarks the file has at all levels. */
  bookmarkCount: number;
  /** The file has fillable form fields. */
  hasForm: boolean;
}

/** A parsed file, kept between reading it and splitting it. */
export interface OpenedPdf {
  doc: PdfDocument;
  info: PdfInfo;
}

export interface SplitOptions {
  mode: SplitMode;
  /** "ranges" and "extract": the pages, e.g. "1-3, 7". */
  ranges?: string;
  /** "every": pages per file. */
  everyN?: number;
  /** "size": the largest file allowed, in bytes. */
  maxBytes?: number;
  /** The source file name; outputs are named after it. */
  baseName?: string;
  /** Called after each written file; awaited, so the page can repaint. */
  onProgress?: (done: number, total: number) => void | Promise<void>;
}

export interface SplitOutputFile {
  name: string;
  bytes: Uint8Array;
  /** 1-based source pages in this file. */
  pages: number[];
  pageCount: number;
  sizeBytes: number;
  /** "size" mode: a single page that is larger than the limit on its own. */
  oversize?: boolean;
}

export interface PdfSplitResult {
  ok: boolean;
  error?: SplitError;
  /** The part of the input that is wrong, for "bad_range". */
  errorToken?: string;
  files: SplitOutputFile[];
  totalPages: number;
  /** Name for a ZIP holding all files. */
  zipName: string;
}

/** One planned output file: its 1-based pages and, for bookmarks, the chapter title. */
export interface PlannedPart {
  pages: number[];
  title?: string;
}

export type PlanResult =
  | { ok: true; parts: PlannedPart[] }
  | { ok: false; error: SplitError; errorToken?: string };

/** The smallest size limit accepted, in bytes. */
export const MIN_PART_BYTES = 50_000;

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

function errorCode(message: string | undefined): SplitError {
  if (message === "not a PDF file") return "not_pdf";
  if (message === PASSWORD_REQUIRED || message === WRONG_PASSWORD) return "password";
  if (message === UNSUPPORTED_ENCRYPTION) return "encryption";
  if (message === "no pages found") return "no_pages";
  return "damaged";
}

const emptyInfo = (error: SplitError): PdfInfo => ({
  ok: false,
  error,
  pageCount: 0,
  restricted: false,
  chapters: [],
  bookmarkCount: 0,
  hasForm: false,
});

/** Top-level bookmarks with a page, sorted by page; a page keeps its first bookmark only. */
function chaptersOf(doc: PdfDocument): { chapters: Chapter[]; count: number } {
  let items: ReturnType<typeof readOutline> = [];
  try {
    items = readOutline(doc);
  } catch {
    items = [];
  }
  const byPage = new Map<number, Chapter>();
  for (const item of items) {
    if (item.level !== 1 || item.page < 0 || item.page >= doc.pages.length) continue;
    const page = item.page + 1;
    if (!byPage.has(page)) byPage.set(page, { title: item.title.trim(), page });
  }
  return { chapters: [...byPage.values()].sort((a, b) => a.page - b.page), count: items.length };
}

/** The page tree counts more pages than the file holds: the end of the file is missing. */
function pagesLost(doc: PdfDocument): boolean {
  const resolve = (v: PVal | undefined) => (v?.k === "ref" ? doc.objects.get(v.n) : v);
  const catalog = doc.root != null ? dictOf(doc.objects.get(doc.root)) : null;
  const count = resolve(dictOf(resolve(catalog?.v.get("Pages")))?.v.get("Count"));
  return count?.k === "num" && count.v > doc.pages.length;
}

function hasFormFields(doc: PdfDocument): boolean {
  const resolve = (v: PVal | undefined) => (v?.k === "ref" ? doc.objects.get(v.n) : v);
  const catalog = doc.root != null ? dictOf(doc.objects.get(doc.root)) : null;
  const form = dictOf(resolve(catalog?.v.get("AcroForm")));
  const fields = resolve(form?.v.get("Fields"));
  return fields?.k === "arr" && fields.v.length > 0;
}

/** Parses a PDF once; the result is passed to `splitOpened` and to the page renderer. */
export async function openPdfForSplit(
  data: Uint8Array,
  inflate: PdfInflate,
): Promise<{ ok: true; value: OpenedPdf } | { ok: false; error: SplitError }> {
  if (!data || data.length === 0) return { ok: false, error: "empty" };
  let parsed: Awaited<ReturnType<typeof parseDocument>>;
  try {
    // An empty password opens files that only restrict printing or copying.
    parsed = await parseDocument(data, inflate, { password: "" });
  } catch {
    return { ok: false, error: "damaged" };
  }
  const doc = parsed.doc;
  if (!doc) return { ok: false, error: errorCode(parsed.error) };
  // A file cut short still lists its pages, but their content is gone: refuse, do not
  // write blank pages.
  if (missingPageContent(doc) || pagesLost(doc)) return { ok: false, error: "damaged" };
  const { chapters, count } = chaptersOf(doc);
  return {
    ok: true,
    value: {
      doc,
      info: {
        ok: true,
        pageCount: doc.pages.length,
        restricted: findEncryption(data, doc.objects).encrypt !== null,
        chapters,
        bookmarkCount: count,
        hasForm: hasFormFields(doc),
      },
    },
  };
}

/** Reads a PDF and reports its pages, bookmarks and restrictions. */
export async function readPdfInfo(data: Uint8Array, inflate: PdfInflate): Promise<PdfInfo> {
  const opened = await openPdfForSplit(data, inflate);
  return opened.ok ? opened.value.info : emptyInfo(opened.error);
}

/* ------------------------------------------------------------------ *
 * Page ranges
 * ------------------------------------------------------------------ */

export type RangeParse =
  | { ok: true; groups: number[][] }
  | { ok: false; error: "no_ranges" | "bad_range" | "out_of_range"; token?: string };

/**
 * Reads "1-3, 7, 10-" as groups of 1-based pages, in the order typed. Accepts commas,
 * semicolons or spaces between parts; hyphens, en and em dashes and minus signs in ranges;
 * "5-" (to the end) and "-3" (from the start). A backwards range counts up ("5-3" = 3, 4, 5).
 * Pages past the end are cut off; a part wholly past the end is skipped.
 */
export function parseRangeGroups(spec: string, pageCount: number): RangeParse {
  const trimmed = (spec ?? "").trim();
  if (!trimmed) return { ok: false, error: "no_ranges" };
  const glued = trimmed.replace(/[–—−]/g, "-").replace(/\s*-\s*/g, "-");
  const groups: number[][] = [];
  for (const part of glued.split(/[,;\s]+/)) {
    if (!part) continue;
    const range = /^(\d*)-(\d*)$/.exec(part);
    let lo: number;
    let hi: number;
    if (range && (range[1] !== "" || range[2] !== "")) {
      const a = range[1] === "" ? 1 : Number.parseInt(range[1], 10);
      const b = range[2] === "" ? Math.max(a, pageCount) : Number.parseInt(range[2], 10);
      lo = Math.min(a, b);
      hi = Math.max(a, b);
    } else if (/^\d+$/.test(part)) {
      lo = Number.parseInt(part, 10);
      hi = lo;
    } else {
      return { ok: false, error: "bad_range", token: part };
    }
    lo = Math.max(1, lo);
    hi = Math.min(pageCount, hi);
    if (lo > hi) continue;
    const group: number[] = [];
    for (let p = lo; p <= hi; p++) group.push(p);
    groups.push(group);
  }
  if (groups.length === 0) return { ok: false, error: "out_of_range" };
  return { ok: true, groups };
}

/** "1-3, 7, 9-12" for a sorted list of pages. */
export function formatPageList(pages: readonly number[]): string {
  return pageRuns(pages)
    .map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`))
    .join(", ");
}

function pageRuns(pages: readonly number[]): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  for (const p of pages) {
    const last = runs[runs.length - 1];
    if (last && p === last[1] + 1) last[1] = p;
    else runs.push([p, p]);
  }
  return runs;
}

/** The ranges that split 1..pageCount into parts starting at the given pages. */
export function rangesFromStarts(starts: readonly number[], pageCount: number): string {
  const sorted = [...new Set([1, ...starts])]
    .filter((p) => p >= 1 && p <= pageCount)
    .sort((a, b) => a - b);
  return sorted
    .map((start, i) => {
      const end = i + 1 < sorted.length ? sorted[i + 1] - 1 : pageCount;
      return start === end ? `${start}` : `${start}-${end}`;
    })
    .join(", ");
}

/** Two halves ("1-5, 6-10"): what most people want when they split a file in two. */
export function halvesRanges(pageCount: number): string {
  if (pageCount < 2) return "1";
  return rangesFromStarts([Math.ceil(pageCount / 2) + 1], pageCount);
}

/* ------------------------------------------------------------------ *
 * Planning
 * ------------------------------------------------------------------ */

/**
 * Turns the options into output parts without writing anything, so the page can show which
 * file each page goes to. "size" cannot be planned before writing and gives one part.
 */
export function planSplit(
  pageCount: number,
  options: Pick<SplitOptions, "mode" | "ranges" | "everyN">,
  chapters: readonly Chapter[] = [],
): PlanResult {
  if (pageCount <= 0) return { ok: false, error: "no_pages" };
  const all = Array.from({ length: pageCount }, (_, i) => i + 1);

  switch (options.mode) {
    case "ranges":
    case "extract": {
      const parsed = parseRangeGroups(options.ranges ?? "", pageCount);
      if (!parsed.ok) return { ok: false, error: parsed.error, errorToken: parsed.token };
      if (options.mode === "ranges")
        return { ok: true, parts: parsed.groups.map((pages) => ({ pages })) };
      const pages = [...new Set(parsed.groups.flat())].sort((a, b) => a - b);
      return { ok: true, parts: [{ pages }] };
    }
    case "each":
      return { ok: true, parts: all.map((p) => ({ pages: [p] })) };
    case "every": {
      const n = Math.floor(Number(options.everyN));
      if (!Number.isFinite(n) || n < 1) return { ok: false, error: "bad_every" };
      const parts: PlannedPart[] = [];
      for (let start = 0; start < pageCount; start += n)
        parts.push({ pages: all.slice(start, start + n) });
      return { ok: true, parts };
    }
    case "bookmarks": {
      const starts = chapters.filter((c) => c.page >= 1 && c.page <= pageCount);
      if (starts.length === 0) return { ok: false, error: "no_bookmarks" };
      const parts: PlannedPart[] = [];
      // Pages before the first chapter (a cover, a contents page) make their own part.
      if (starts[0].page > 1) parts.push({ pages: all.slice(0, starts[0].page - 1) });
      starts.forEach((c, i) => {
        const end = i + 1 < starts.length ? starts[i + 1].page - 1 : pageCount;
        parts.push({ pages: all.slice(c.page - 1, end), title: c.title });
      });
      return { ok: true, parts };
    }
    case "size":
      return { ok: true, parts: [{ pages: all }] };
    default:
      return { ok: false, error: "failed" };
  }
}

/* ------------------------------------------------------------------ *
 * File names
 * ------------------------------------------------------------------ */

/** Characters Windows, macOS and Android refuse in a file name. */
const FORBIDDEN = /[<>:"/\\|?*]+/g;

/** Drops control characters (tabs, line breaks…), which a file name cannot hold. */
const printable = (s: string) => [...s].filter((c) => c.charCodeAt(0) >= 32).join("");

/** The source name without ".pdf", safe for a file name; "document" when nothing is left. */
export function baseNameOf(name: string | undefined): string {
  const stripped = printable((name ?? "").replace(/\.pdf$/i, ""));
  const cleaned = stripped
    .replace(FORBIDDEN, "_")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  return [...cleaned].slice(0, 80).join("").trim() || "document";
}

function titleForName(title: string): string {
  const cleaned = printable(title)
    .replace(FORBIDDEN, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  return [...cleaned].slice(0, 40).join("").trim();
}

/** "p1-3_7" for pages 1, 2, 3 and 7. */
function pagesLabel(pages: readonly number[]): string {
  return `p${pageRuns(pages)
    .map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`))
    .join("_")}`;
}

/** Name of one output file. Parts are numbered so they sort in order in a folder. */
export function partName(
  base: string,
  mode: SplitMode,
  part: PlannedPart,
  index: number,
  total: number,
): string {
  const label = pagesLabel(part.pages);
  if (mode === "extract") {
    return label.length <= 24 ? `${base}-${label}.pdf` : `${base}-${part.pages.length}-pages.pdf`;
  }
  const width = String(total).length;
  if (mode === "each") return `${base}-p${String(part.pages[0]).padStart(width, "0")}.pdf`;
  const no = String(index + 1).padStart(width, "0");
  if (mode === "bookmarks") {
    const title = part.title ? titleForName(part.title) : "";
    if (title) return `${base}-${no} ${title}.pdf`;
  }
  return `${base}-${no}-${label}.pdf`;
}

/** Name of the ZIP with every part. */
export function zipNameOf(base: string): string {
  return `${base}-split.zip`;
}

/* ------------------------------------------------------------------ *
 * Splitting
 * ------------------------------------------------------------------ */

const yieldNow = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Rough written size of a value, not following references. */
function approxSize(v: PVal, depth = 0): number {
  if (depth > 32) return 8;
  switch (v.k) {
    case "num":
      return 8;
    case "name":
      return v.v.length + 2;
    case "str":
      return v.v.length * 2 + 3;
    case "ref":
      return 9;
    case "arr":
      return v.v.reduce((sum, item) => sum + approxSize(item, depth + 1) + 1, 2);
    case "dict": {
      let sum = 4;
      for (const [key, value] of v.v) sum += key.length + 2 + approxSize(value, depth + 1);
      return sum;
    }
    case "stream":
      return approxSize(v.d, depth + 1) + v.raw.length + 40;
    default:
      return 6;
  }
}

/** For "size": the objects each page needs, and their written sizes. */
function pageCosts(doc: PdfDocument) {
  const sizes = new Map<number, number>();
  const sizeOf = (n: number) => {
    let s = sizes.get(n);
    if (s === undefined) {
      const v = doc.objects.get(n);
      s = v ? approxSize(v) + 24 : 0;
      sizes.set(n, s);
    }
    return s;
  };
  const needs = (index: number): number[] => {
    const page = doc.pages[index];
    const found = new Set<number>();
    const stack: PVal[] = [];
    for (const [key, value] of page.dict.v) if (key !== "Parent") stack.push(value);
    for (const value of page.inherited.values()) stack.push(value);
    while (stack.length > 0) {
      const v = stack.pop() as PVal;
      if (v.k === "ref") {
        if (found.has(v.n)) continue;
        const target = doc.objects.get(v.n);
        const type = nameOf(dictOf(target), "Type");
        if (!target || type === "Page" || type === "Pages" || type === "Catalog") continue;
        found.add(v.n);
        stack.push(target);
      } else if (v.k === "arr") stack.push(...v.v);
      else if (v.k === "dict") stack.push(...v.v.values());
      else if (v.k === "stream") stack.push(...v.d.v.values());
    }
    return [...found];
  };
  return { sizeOf, needs, pageSize: (index: number) => approxSize(doc.pages[index].dict) + 24 };
}

/** Writes one part; null when the source is damaged where this part needs it. */
function writePart(doc: PdfDocument, pages: readonly number[]): Uint8Array {
  return buildPdf(
    doc,
    pages.map((p) => ({ index: p - 1 })),
    { keepDocument: true },
  );
}

/** "size": the longest runs of pages whose file stays under the limit. */
async function splitBySize(
  doc: PdfDocument,
  maxBytes: number,
  base: string,
  onProgress?: SplitOptions["onProgress"],
): Promise<SplitOutputFile[]> {
  const pageCount = doc.pages.length;
  const costs = pageCosts(doc);
  const pageCost = (index: number, seen: Set<number>) => {
    let cost = costs.pageSize(index);
    for (const n of costs.needs(index)) if (!seen.has(n)) cost += costs.sizeOf(n);
    return cost;
  };
  // Bookmarks, names, form data and the file structure go into every file: measured once, as
  // a one-page file minus that page.
  const overhead = Math.max(500, writePart(doc, [1]).length - pageCost(0, new Set()));
  const files: Array<Omit<SplitOutputFile, "name">> = [];
  let start = 1;
  while (start <= pageCount) {
    const seen = new Set<number>();
    let estimate = overhead;
    let end = start;
    for (let p = start; p <= pageCount; p++) {
      const added = pageCost(p - 1, seen);
      if (p > start && estimate + added > maxBytes * 0.97) break;
      for (const n of costs.needs(p - 1)) seen.add(n);
      estimate += added;
      end = p;
    }
    let bytes = writePart(doc, range(start, end));
    // The estimate is close but not exact: shrink until the written file fits.
    while (bytes.length > maxBytes && end > start) {
      const len = end - start + 1;
      let next = Math.floor((len * maxBytes) / bytes.length);
      if (next >= len) next = len - 1;
      end = start + Math.max(1, next) - 1;
      bytes = writePart(doc, range(start, end));
    }
    const pages = range(start, end);
    files.push({
      bytes,
      pages,
      pageCount: pages.length,
      sizeBytes: bytes.length,
      ...(bytes.length > maxBytes ? { oversize: true } : {}),
    });
    await onProgress?.(end, pageCount);
    start = end + 1;
  }
  return files.map((f, i) => ({
    ...f,
    name: partName(base, "size", { pages: f.pages }, i, files.length),
  }));
}

function range(a: number, b: number): number[] {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** Splits a file opened with `openPdfForSplit`. */
export async function splitOpened(
  opened: OpenedPdf,
  options: SplitOptions,
): Promise<PdfSplitResult> {
  const base = baseNameOf(options.baseName);
  const zipName = zipNameOf(base);
  const fail = (error: SplitError, errorToken?: string): PdfSplitResult => ({
    ok: false,
    error,
    ...(errorToken !== undefined ? { errorToken } : {}),
    files: [],
    totalPages: 0,
    zipName,
  });
  const { doc, info } = opened;

  try {
    if (options.mode === "size") {
      const max = Number(options.maxBytes);
      if (!Number.isFinite(max) || max < MIN_PART_BYTES) return fail("bad_size");
      const files = await splitBySize(doc, max, base, options.onProgress);
      return { ok: true, files, totalPages: info.pageCount, zipName };
    }

    const plan = planSplit(info.pageCount, options, info.chapters);
    if (!plan.ok) return fail(plan.error, plan.errorToken);

    const files: SplitOutputFile[] = [];
    let totalPages = 0;
    for (const [index, part] of plan.parts.entries()) {
      const bytes = writePart(doc, part.pages);
      files.push({
        name: partName(base, options.mode, part, index, plan.parts.length),
        bytes,
        pages: part.pages,
        pageCount: part.pages.length,
        sizeBytes: bytes.length,
      });
      totalPages += part.pages.length;
      await options.onProgress?.(index + 1, plan.parts.length);
      // Hand the thread back now and then so a long split does not freeze the tab.
      if (!options.onProgress && index % 20 === 19) await yieldNow();
    }
    return { ok: true, files, totalPages, zipName };
  } catch (e) {
    return fail(e instanceof Error && e.message === UNREADABLE_PARTS ? "damaged" : "failed");
  }
}

/** Reads and splits a PDF in one call. */
export async function splitPdf(
  data: Uint8Array,
  options: SplitOptions,
  inflate: PdfInflate,
): Promise<PdfSplitResult> {
  const opened = await openPdfForSplit(data, inflate);
  if (!opened.ok) {
    return {
      ok: false,
      error: opened.error,
      files: [],
      totalPages: 0,
      zipName: zipNameOf(baseNameOf(options.baseName)),
    };
  }
  return splitOpened(opened.value, options);
}

/** Bundles the output PDFs into one ZIP for a one-click download. */
export function zipPdfFiles(files: SplitOutputFile[]): Uint8Array {
  return buildZip(files.map((f) => ({ name: f.name, data: f.bytes })));
}
