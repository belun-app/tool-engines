/**
 * Interprets a PDF page's content stream as a display list for drawing the page on a canvas.
 *
 * Reads a page's content stream and turns it into a flat display list — filled and stroked
 * paths, clips, positioned glyph runs, and decoded images — with every coordinate already
 * multiplied through the current transformation matrix. The mount replays that list onto a
 * canvas and encodes the result as JPEG or PNG.
 *
 * Splitting it this way keeps the renderer pure: matrix maths, colour conversion, sample
 * unpacking, and font metrics all live here, while the two things only a browser can do —
 * decoding a JPEG and drawing a glyph — are handled by the caller. Embedded font programs are
 * not rasterised; glyphs are drawn with a matching system font and positioned individually from
 * the font's own width table, so line breaks and column edges land where the PDF put them.
 */

import {
  UNICODE_TEXT,
  asciiWidths,
  codeWidths,
  collectionCodes,
  collectionText,
  identityOrdering,
  loadCollection,
  unicodeCMap,
} from "./_pdf-cid-collection.js";
import { parseToUnicode } from "./_pdf-cmap.js";
import { type DecodedStream, filtersLeft } from "./_pdf-filters.js";
import {
  type BaseEncoding,
  type FontDecoding,
  type LostReason,
  NO_DECODING,
  type ResolvedGlyph,
  echoReadByNames,
  echoesCodes,
  namesAreCodes,
  resolveGlyph,
  winAnsiChar,
} from "./_pdf-font-decode.js";
import { familyTable } from "./_pdf-font-family.js";
import type { InkFont, InkOf } from "./_pdf-font-ink.js";
import {
  type ProgramKind,
  cidFontText,
  cidGlyphNames,
  simpleFontText,
} from "./_pdf-font-program.js";
import { fontPua } from "./_pdf-font-pua.js";
import {
  type DecryptOptions,
  type PVal,
  type PageEntry,
  type PdfDocument,
  type PdfInflate,
  buildZip,
  decodeContent,
  decodeStream,
  decodeStreamData,
  dictOf,
  formatFileSize,
  intOf,
  nameOf,
  pageContent,
  pageRotation,
  parseDocument,
  streamFilters,
} from "./_pdf-lib.js";

export type { DecryptOptions, PdfInflate, PdfDocument, ZipEntry } from "./_pdf-lib.js";
export { formatFileSize, buildZip } from "./_pdf-lib.js";

type PDict = Extract<PVal, { k: "dict" }>;
type PStream = Extract<PVal, { k: "stream" }>;

export type Matrix = [number, number, number, number, number, number];

/* ------------------------------------------------------------------ *
 * Display list
 * ------------------------------------------------------------------ */

export type PathCmd =
  | { c: "m"; p: [number, number] }
  | { c: "l"; p: [number, number] }
  | { c: "b"; p: [number, number, number, number, number, number] }
  | { c: "h" };

export interface GlyphRun {
  /** Unicode text of a single glyph. */
  c: string;
  /** Offset along the baseline, in the run's text space. */
  x: number;
  /** Advance width in the same units. Text mode only. */
  w?: number;
  /**
   * How far the pen moves from this glyph to the next one drawn: its width plus Tc, Tw and any
   * TJ shift after it, times Tz; in the same units. Text mode only.
   */
  adv?: number;
  /**
   * Nothing tells which character the glyph is: `c` is U+FFFD, kept so that the word around it
   * stays one word. Text mode only.
   */
  unmapped?: true;
  /**
   * A glyph of a marked-content span with /ActualText after its first one: the span's text is
   * on the first glyph, this one carries "" and only its box. Text mode only.
   */
  spanned?: true;
  /**
   * The bottom and the top of the glyph's ink, in em, y up from its origin, when the font's
   * metrics are known (`RenderOptions.glyphInk`). Text mode only.
   */
  ink?: readonly [number, number];
  /**
   * A glyph of a font that writes downward (`FontInfo.vertical`): where its pen really is in
   * the run's text space, and its vertical advance (`h`, down from the pen). The run is laid
   * out along x all the same: this place is for the test against the clip. Text mode only.
   */
  vert?: { x: number; y: number; h: number };
}

export type ImageSource =
  | { kind: "jpeg"; bytes: Uint8Array; alpha: AlphaChannel | null }
  | {
      kind: "rgba";
      width: number;
      height: number;
      data: Uint8Array;
      /** Set for an image of one bit of grey: `data` is made from these rows when first read. */
      oneBit?: OneBitRows;
    }
  | { kind: "stencil"; width: number; height: number; bits: Uint8Array; color: string };

/**
 * The samples of an image of one bit of grey (a fax, a one-bit scan) as the PDF packs them:
 * rows of `rowBytes` bytes, most significant bit first; a sample equal to `white` is white, the
 * other black. A missing byte reads as 0.
 */
export interface OneBitRows {
  rows: Uint8Array;
  rowBytes: number;
  white: 0 | 1;
}

/** The RGBA pixels of one-bit rows: the eight pixels of a byte copied from a table of 256. */
function oneBitPixels(width: number, height: number, bits: OneBitRows): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const [zero, one] = bits.white === 1 ? [0, 255] : [255, 0];
  const pixel = new Uint32Array(Uint8Array.of(zero, zero, zero, 255, one, one, one, 255).buffer);
  const table = new Uint32Array(256 * 8);
  for (let b = 0; b < 256; b++)
    for (let k = 0; k < 8; k++) table[b * 8 + k] = pixel[(b >> (7 - k)) & 1];
  const words = new Uint32Array(out.buffer);
  const { rows, rowBytes } = bits;
  const whole = width >> 3;
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes;
    let at = y * width;
    for (let i = 0; i < whole; i++, at += 8) {
      const t = (rows[rowStart + i] ?? 0) * 8;
      words[at] = table[t];
      words[at + 1] = table[t + 1];
      words[at + 2] = table[t + 2];
      words[at + 3] = table[t + 3];
      words[at + 4] = table[t + 4];
      words[at + 5] = table[t + 5];
      words[at + 6] = table[t + 6];
      words[at + 7] = table[t + 7];
    }
    const t = (rows[rowStart + whole] ?? 0) * 8;
    for (let k = 0; k < (width & 7); k++) words[at + k] = table[t + k];
  }
  return out;
}

/**
 * An image of one bit of grey that keeps its packed rows: its RGBA pixels, 32 times the size,
 * are made only when something reads `data` (drawing the page), not when the converter writes
 * the rows into a one-bit PNG or drops the picture (a scan under its OCR text).
 */
function oneBitImage(width: number, height: number, bits: OneBitRows): ImageSource {
  let pixels: Uint8Array | null = null;
  return {
    kind: "rgba",
    width,
    height,
    oneBit: bits,
    get data() {
      pixels ??= oneBitPixels(width, height, bits);
      return pixels;
    },
  };
}

/** Component `c` of 8-bit samples with `components` interleaved. */
function oneComponent(data: Uint8Array, components: number, c: number): Uint8Array {
  if (components === 1) return data;
  const out = new Uint8Array(Math.floor(data.length / components));
  for (let i = 0, at = c; i < out.length; i++, at += components) out[i] = data[at];
  return out;
}

/** The one value every sample of one-bit rows has, or null when both occur. */
export function uniformBit(width: number, height: number, bits: OneBitRows): 0 | 1 | null {
  const { rows, rowBytes } = bits;
  const whole = width >> 3;
  const tail = width & 7 ? 0xff00 >> (width & 7) : 0;
  const first = ((rows[0] ?? 0) >> 7) & 1;
  const full = first ? 0xff : 0;
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes;
    for (let i = 0; i < whole; i++) if ((rows[rowStart + i] ?? 0) !== full) return null;
    if (tail && ((rows[rowStart + whole] ?? 0) & tail) !== (full & tail)) return null;
  }
  return first as 0 | 1;
}

export interface AlphaChannel {
  width: number;
  height: number;
  data: Uint8Array;
}

export type RenderOp =
  | { t: "save" }
  | { t: "restore" }
  | { t: "clip"; path: PathCmd[]; evenOdd: boolean }
  | { t: "fill"; path: PathCmd[]; color: string; alpha: number; evenOdd: boolean }
  | {
      t: "stroke";
      path: PathCmd[];
      color: string;
      alpha: number;
      width: number;
      cap: number;
      join: number;
      dash: number[];
      dashPhase: number;
    }
  | {
      t: "text";
      m: Matrix;
      size: number;
      hScale: number;
      rise: number;
      family: string;
      weight: string;
      style: string;
      fill: string | null;
      stroke: string | null;
      alpha: number;
      glyphs: GlyphRun[];
      /** /BaseFont of the run's font, without the subset prefix. Text mode only. */
      fontName?: string;
      /**
       * The advance of the font's space, in the units of `GlyphRun.w`: from the code that reads
       * as U+0020, else 0.55 of the median glyph width. Text mode only.
       */
      sw?: number;
      /** Invisible text (render mode 3 or 7), such as the OCR layer of a scan. Text mode only. */
      hidden?: boolean;
      /** The font is monospaced (see `FontInfo.mono`). Text mode only. */
      mono?: boolean;
      /**
       * Marked content the text belongs to: "12" for MCID 12 of the page, "8:12" for MCID 12 of
       * form object 8. Text mode only.
       */
      mark?: string;
      /** The text is inside a pagination artifact (`Artifact`). Text mode only. */
      artifact?: Pagination;
    }
  | {
      t: "image";
      m: Matrix;
      alpha: number;
      image: ImageSource;
      /** Object number of the image, so a picture drawn twice is recognised. Text mode only. */
      ref?: number;
      /**
       * Set while the image is not decoded (`RenderOptions.deferScans`): `image` is a stand-in of
       * its size, and this decodes it (`resolveImages`), with the parts of the file found lost.
       */
      decode?: () => Promise<{ image: ImageSource | null; lost: number; partial: number }>;
    };

/**
 * What a pagination artifact (`/Artifact <</Type /Pagination …>> BDC`) says it is: a running head
 * (`/Subtype /Header`, or attached to the top), a running foot (`/Footer`, or attached to the
 * bottom), or furniture of the page that says neither.
 */
export type Pagination = "header" | "footer" | "page";

/** Glyphs of one font lost for one reason (`LostReason`, _pdf-font-decode.ts). */
export interface LostGlyphs {
  /** /BaseFont without the subset tag; "" for a font that has none (Type 3). */
  font: string;
  reason: LostReason;
  glyphs: number;
}

export interface RenderedPage {
  index: number;
  /** MediaBox as [x0, y0, x1, y1], normalised so x0 < x1 and y0 < y1. */
  viewBox: [number, number, number, number];
  rotate: number;
  ops: RenderOp[];
  /** True when the page produced no drawing operations at all. */
  blank: boolean;
  /** Parts of the page (content streams, forms, objects) that could not be decoded. */
  lostParts: number;
  /** Glyphs whose code maps to no character (text mode only). */
  lostGlyphs?: number;
  /** Those glyphs by font and reason, largest count first (text mode only). */
  lostBy?: LostGlyphs[];
  /**
   * Glyphs of symbol and icon fonts kept at the private-use value their font draws them at
   * (`resolveGlyph`'s source "private"; text mode only): no character, shown only in that font.
   */
  symbolGlyphs?: number;
  /** Images in a compression this reader cannot decode (text mode only). */
  skippedImages?: number;
  /**
   * Images drawn from damaged data, part of them missing: rows past the end of their samples, or
   * a JPEG 2000 picture whose decoding stopped (text mode only).
   */
  partialImages?: number;
}

/** What {@link renderPage} collects beyond a plain picture of the page. */
export interface RenderOptions {
  /**
   * Collect text for extraction: spaces, advance widths, font names, invisible text and the
   * glyphs of symbol fonts are kept. Draw the result with the `hidden` runs left out.
   */
  text?: boolean;
  /** Set to false to leave images undecoded and out of the display list. */
  images?: boolean;
  /** Character for a code of a font that names no encoding (TeX's fonts, by their name). */
  builtinEncoding?: (fontName: string) => Map<number, string> | null;
  /** The glyph names of that encoding, code by code. */
  builtinNames?: (fontName: string) => readonly string[] | null;
  /**
   * The ink boxes of a font's glyphs by code (bottom and top, em, y up from the origin), from what
   * the font's dictionary, descriptor and program give, for fonts whose ink is not where text's
   * is (TeX's math extension font hangs from its origin). Text mode only.
   */
  glyphInk?: (font: InkFont) => InkOf | null;
  /** Pass the same map for every page of a document and each font is read only once. */
  fontCache?: Map<object, unknown>;
  /**
   * What each image stream was found to hold (`ImageMemo`). Pass the same memo for every page of
   * a document and a picture drawn on many pages, or many times on one, is decoded once.
   */
  imageMemo?: ImageMemo;
  /**
   * Text mode: an image (not a mask) whose box covers more than half the page is left undecoded,
   * a stand-in in its place (`RenderOp.decode`), for the caller to decode with `resolveImages`
   * once it knows whether the page needs it: the scan under an OCR layer is not used.
   */
  deferScans?: boolean;
}

/**
 * The share of its rows an image cut short must hold to be drawn: under half, most of it would
 * be the black (or, in CMYK, white) of the rows that are not there; it is skipped and counted.
 */
export const PARTIAL_MIN_ROWS = 0.5;

/** The stand-in of an image not decoded yet: no pixel of it is opaque, so it paints nothing. */
const standIn = (width: number, height: number): ImageSource => ({
  kind: "rgba",
  width,
  height,
  data: new Uint8Array(4),
});

/**
 * Decodes the images of a page left undecoded (`RenderOptions.deferScans`) for which `wanted`
 * holds; an image that cannot be decoded leaves the page, counted in `skippedImages`, and one
 * drawn from damaged data is counted in `partialImages`, as rendering it at once would have done.
 */
export async function resolveImages(
  page: RenderedPage,
  wanted: (standIn: ImageSource) => boolean = () => true,
): Promise<void> {
  if (!page.ops.some((op) => op.t === "image" && op.decode && wanted(op.image))) return;
  const ops: RenderOp[] = [];
  for (const op of page.ops) {
    if (op.t === "image" && op.decode && wanted(op.image)) {
      const { image, lost, partial } = await op.decode();
      op.decode = undefined;
      page.lostParts += lost;
      if (partial > 0) page.partialImages = (page.partialImages ?? 0) + partial;
      if (!image) {
        page.skippedImages = (page.skippedImages ?? 0) + 1;
        continue;
      }
      op.image = image;
    }
    ops.push(op);
  }
  // In place: a page turned by `textFrame` shares the list.
  page.ops.length = 0;
  for (const op of ops) page.ops.push(op);
}

/** The decoded bytes of an image stream: its samples, or a JPEG's file. */
interface ImageBytes {
  data: Uint8Array;
  jpeg: boolean;
  /** A JPEG 2000 picture: 8-bit samples of its own size and components (`DecodedStream.jpx`). */
  jpx?: DecodedStream["jpx"];
}

/**
 * The verdict of each image stream of a document, kept by the stream: null when it cannot be
 * decoded (its filters end in JBIG2, or its data is broken), else its bytes.
 * Bytes that are the stream's own data (no filter, or a JPEG's file) cost nothing and are always
 * kept; decoded bytes are kept when they are small (`ImageMemo.ITEM_BYTES`) and the memo is
 * under its budget (`ImageMemo.BUDGET_BYTES`). A picture drawn many times is inflated once:
 * nist-sp1010 p79 draws 321 image masks 104,581 times. JPEG 2000 samples cost far more to
 * decode than to keep (a second a picture of a few million pixels), so they are kept whatever
 * their size, under a budget of their own (`ImageMemo.JPX_BUDGET_BYTES`): a page whose figures
 * are drawn again, or a picture on many pages, is not decoded again.
 */
export class ImageMemo {
  /** Bytes of one decoded image kept at most. */
  static readonly ITEM_BYTES = 64 * 1024;
  /** Decoded bytes kept at most in all. */
  static readonly BUDGET_BYTES = 16 * 1024 * 1024;
  /** Decoded JPEG 2000 samples kept at most in all. */
  static readonly JPX_BUDGET_BYTES = 64 * 1024 * 1024;
  private readonly known = new WeakMap<object, ImageBytes | null>();
  private bytes = 0;
  private jpxBytes = 0;

  /** What is known of a stream: undefined when it was never seen or not kept. */
  get(stream: object): ImageBytes | null | undefined {
    return this.known.get(stream);
  }

  /** Records a stream's verdict; decoded bytes only while they fit. */
  set(stream: { raw: Uint8Array }, found: ImageBytes | null): void {
    if (!found) {
      this.known.set(stream, null);
      return;
    }
    if (found.data.buffer === stream.raw.buffer) {
      this.known.set(stream, found);
      return;
    }
    // A view is counted by the buffer it holds: the bytes past its end are kept with it.
    const size = found.data.buffer.byteLength;
    if (found.jpx) {
      if (this.jpxBytes + size > ImageMemo.JPX_BUDGET_BYTES) return;
      this.known.set(stream, found);
      this.jpxBytes += size;
      return;
    }
    if (size > ImageMemo.ITEM_BYTES || this.bytes + size > ImageMemo.BUDGET_BYTES) return;
    this.known.set(stream, found);
    this.bytes += size;
  }
}

export interface Viewport {
  width: number;
  height: number;
  transform: Matrix;
}

export interface PdfOpenResult {
  ok: boolean;
  error?: string;
  doc: PdfDocument | null;
  pageCount: number;
}

/* ------------------------------------------------------------------ *
 * Matrix helpers
 * ------------------------------------------------------------------ */

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function mul(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

/**
 * A path built under the matrix `from`, under `to` instead: each point taken back to user space
 * and out again. A matrix that cannot be inverted leaves the path as it is.
 */
function remapPath(path: PathCmd[], from: Matrix, to: Matrix): PathCmd[] {
  const det = from[0] * from[3] - from[1] * from[2];
  if (!det || !Number.isFinite(det)) return path;
  const inverse: Matrix = [
    from[3] / det,
    -from[1] / det,
    -from[2] / det,
    from[0] / det,
    (from[2] * from[5] - from[3] * from[4]) / det,
    (from[1] * from[4] - from[0] * from[5]) / det,
  ];
  const m = mul(inverse, to);
  return path.map((cmd): PathCmd => {
    if (cmd.c === "h") return cmd;
    const p = cmd.p.slice();
    for (let i = 0; i < p.length; i += 2) [p[i], p[i + 1]] = apply(m, p[i], p[i + 1]);
    return { ...cmd, p } as PathCmd;
  });
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Average scale factor of a matrix, used to convert user-space line widths to device space. */
function matrixScale(m: Matrix): number {
  const det = Math.abs(m[0] * m[3] - m[1] * m[2]);
  return det > 0 ? Math.sqrt(det) : Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]), 1e-6);
}

/**
 * Canvas size and base transform for a page at a given scale, accounting for /Rotate.
 * Mirrors the viewport maths every PDF viewer uses: rotate about the page centre, then
 * flip the y axis so PDF's bottom-left origin lands on canvas's top-left one.
 */
export function pageViewport(page: RenderedPage, scale: number): Viewport {
  const [x0, y0, x1, y1] = page.viewBox;
  const centerX = (x0 + x1) / 2;
  const centerY = (y0 + y1) / 2;

  let a: number;
  let b: number;
  let c: number;
  let d: number;
  if (page.rotate === 90) {
    a = 0;
    b = 1;
    c = 1;
    d = 0;
  } else if (page.rotate === 180) {
    a = -1;
    b = 0;
    c = 0;
    d = 1;
  } else if (page.rotate === 270) {
    a = 0;
    b = -1;
    c = -1;
    d = 0;
  } else {
    a = 1;
    b = 0;
    c = 0;
    d = -1;
  }

  const swapped = a === 0;
  const width = Math.abs(swapped ? y1 - y0 : x1 - x0) * scale;
  const height = Math.abs(swapped ? x1 - x0 : y1 - y0) * scale;
  const offsetX = swapped ? Math.abs(centerY - y0) * scale : Math.abs(centerX - x0) * scale;
  const offsetY = swapped ? Math.abs(centerX - x0) * scale : Math.abs(centerY - y0) * scale;

  return {
    width,
    height,
    transform: [
      a * scale,
      b * scale,
      c * scale,
      d * scale,
      offsetX - a * scale * centerX - c * scale * centerY,
      offsetY - b * scale * centerX - d * scale * centerY,
    ],
  };
}

/* ------------------------------------------------------------------ *
 * Content stream lexer
 * ------------------------------------------------------------------ */

type Tok =
  | { t: "num"; v: number }
  | { t: "str"; v: Uint8Array }
  | { t: "name"; v: string }
  | { t: "arr"; v: Tok[] }
  | { t: "dict"; v: Map<string, Tok> }
  | { t: "op"; v: string }
  | { t: "other" };

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

function isWsByte(c: number): boolean {
  return WS.has(c);
}

function isDelimByte(c: number): boolean {
  return DELIM.has(c);
}

function isDigitByte(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  let s = "";
  for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Powers of ten a double holds exactly, by exponent: 10^0 to 10^15 (`numberAt`). */
const EXACT_TENS = Array.from({ length: 16 }, (_, k) => 10 ** k);

/**
 * The number written in bytes[start, end) as `Number.parseFloat` reads that text (NaN when it
 * reads none). A sign, then at most 15 digits with at most one point among them, is read from the
 * bytes: the digits make an integer below 2^53, held exactly, and its quotient by an exact power of
 * ten is rounded once, to the nearest double, which is what parseFloat gives. Any other text (an
 * exponent, a second point or sign, more digits) is read by parseFloat itself.
 */
function numberAt(bytes: Uint8Array, start: number, end: number): number {
  let i = start;
  const negative = bytes[i] === 0x2d;
  if (negative || bytes[i] === 0x2b) i++;
  let digits = 0;
  let value = 0;
  // Digits after the point; -1 before a point is read.
  let fraction = -1;
  for (; i < end; i++) {
    const c = bytes[i];
    if (c >= 0x30 && c <= 0x39) {
      value = value * 10 + (c - 0x30);
      digits++;
      if (fraction >= 0) fraction++;
    } else if (c === 0x2e && fraction < 0) fraction = 0;
    else return Number.parseFloat(latin1(bytes, start, end));
  }
  if (digits === 0 || digits > 15) return Number.parseFloat(latin1(bytes, start, end));
  const read = fraction > 0 ? value / EXACT_TENS[fraction] : value;
  return negative ? -read : read;
}

/**
 * The content operators by their bytes (`opKey`): an operator read is given as one of these
 * strings instead of a string made for each.
 */
const OPERATORS = new Map(
  [
    "b",
    "B",
    "b*",
    "B*",
    "BDC",
    "BI",
    "BMC",
    "BT",
    "BX",
    "c",
    "cm",
    "cs",
    "CS",
    "d",
    "d0",
    "d1",
    "Do",
    "DP",
    "EI",
    "EMC",
    "ET",
    "EX",
    "f",
    "F",
    "f*",
    "g",
    "G",
    "gs",
    "h",
    "i",
    "ID",
    "j",
    "J",
    "k",
    "K",
    "l",
    "m",
    "M",
    "MP",
    "n",
    "q",
    "Q",
    "re",
    "rg",
    "RG",
    "ri",
    "s",
    "S",
    "sc",
    "SC",
    "scn",
    "SCN",
    "sh",
    "T*",
    "Tc",
    "Td",
    "TD",
    "Tf",
    "Tj",
    "TJ",
    "TL",
    "Tm",
    "Tr",
    "Ts",
    "Tw",
    "Tz",
    "v",
    "w",
    "W",
    "W*",
    "y",
    "'",
    '"',
  ].map((op) => [
    opKey(
      Uint8Array.from(op, (ch) => ch.charCodeAt(0)),
      0,
      op.length,
    ),
    op,
  ]),
);

/** A number for the bytes of an operator of one to three bytes; -1 for a longer one. */
function opKey(bytes: Uint8Array, start: number, end: number): number {
  const n = end - start;
  if (n < 1 || n > 3) return -1;
  let key = n;
  for (let i = start; i < end; i++) key = key * 256 + bytes[i];
  return key;
}

function hexVal(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

class ContentLexer {
  pos = 0;

  constructor(readonly buf: Uint8Array) {}

  skipWs(): void {
    while (this.pos < this.buf.length) {
      const c = this.buf[this.pos];
      if (isWsByte(c)) {
        this.pos++;
      } else if (c === 0x25) {
        while (
          this.pos < this.buf.length &&
          this.buf[this.pos] !== 0x0a &&
          this.buf[this.pos] !== 0x0d
        )
          this.pos++;
      } else {
        return;
      }
    }
  }

  literalString(): Uint8Array {
    const out: number[] = [];
    let depth = 0;
    this.pos++; // "("
    while (this.pos < this.buf.length) {
      const c = this.buf[this.pos++];
      if (c === 0x5c) {
        const e = this.buf[this.pos++];
        if (e === 0x6e) out.push(0x0a);
        else if (e === 0x72) out.push(0x0d);
        else if (e === 0x74) out.push(0x09);
        else if (e === 0x62) out.push(0x08);
        else if (e === 0x66) out.push(0x0c);
        else if (e >= 0x30 && e <= 0x37) {
          let code = e - 0x30;
          for (let k = 0; k < 2; k++) {
            const d = this.buf[this.pos];
            if (d === undefined || d < 0x30 || d > 0x37) break;
            code = code * 8 + (d - 0x30);
            this.pos++;
          }
          out.push(code & 0xff);
        } else if (e === 0x0a) {
          /* line continuation */
        } else if (e === 0x0d) {
          if (this.buf[this.pos] === 0x0a) this.pos++;
        } else if (e !== undefined) {
          out.push(e);
        }
        continue;
      }
      if (c === 0x28) {
        depth++;
        out.push(c);
        continue;
      }
      if (c === 0x29) {
        if (depth === 0) break;
        depth--;
        out.push(c);
        continue;
      }
      out.push(c);
    }
    return Uint8Array.from(out);
  }

  hexString(): Uint8Array {
    const out: number[] = [];
    this.pos++; // "<"
    let hi = -1;
    while (this.pos < this.buf.length) {
      const c = this.buf[this.pos++];
      if (c === 0x3e) break;
      const v = hexVal(c);
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else {
        out.push((hi << 4) | v);
        hi = -1;
      }
    }
    if (hi >= 0) out.push(hi << 4);
    return Uint8Array.from(out);
  }

  name(): string {
    this.pos++; // "/"
    let s = "";
    while (this.pos < this.buf.length) {
      const c = this.buf[this.pos];
      if (isWsByte(c) || isDelimByte(c)) break;
      this.pos++;
      if (c === 0x23) {
        const a = hexVal(this.buf[this.pos]);
        const b = hexVal(this.buf[this.pos + 1]);
        if (a >= 0 && b >= 0) {
          s += String.fromCharCode((a << 4) | b);
          this.pos += 2;
          continue;
        }
      }
      s += String.fromCharCode(c);
    }
    return s;
  }

  /** Reads one token, or null at end of stream. */
  next(): Tok | null {
    this.skipWs();
    if (this.pos >= this.buf.length) return null;
    const c = this.buf[this.pos];

    if (c === 0x28) return { t: "str", v: this.literalString() };
    if (c === 0x3c) {
      if (this.buf[this.pos + 1] === 0x3c) return { t: "dict", v: this.dict() };
      return { t: "str", v: this.hexString() };
    }
    if (c === 0x2f) return { t: "name", v: this.name() };
    if (c === 0x5b) return { t: "arr", v: this.array() };
    if (c === 0x5d || c === 0x3e || c === 0x29 || c === 0x7b || c === 0x7d) {
      this.pos++;
      return { t: "other" };
    }
    if (c === 0x2b || c === 0x2d || c === 0x2e || isDigitByte(c)) {
      const start = this.pos;
      this.pos++;
      while (this.pos < this.buf.length) {
        const d = this.buf[this.pos];
        if (!isDigitByte(d) && d !== 0x2e && d !== 0x2d && d !== 0x2b && d !== 0x65 && d !== 0x45)
          break;
        this.pos++;
      }
      const parsed = numberAt(this.buf, start, this.pos);
      return { t: "num", v: Number.isFinite(parsed) ? parsed : 0 };
    }

    const start = this.pos;
    while (this.pos < this.buf.length) {
      const d = this.buf[this.pos];
      if (isWsByte(d) || isDelimByte(d)) break;
      this.pos++;
    }
    if (this.pos === start) {
      this.pos++;
      return { t: "other" };
    }
    const op = OPERATORS.get(opKey(this.buf, start, this.pos));
    return { t: "op", v: op ?? latin1(this.buf, start, this.pos) };
  }

  array(): Tok[] {
    this.pos++; // "["
    const items: Tok[] = [];
    while (this.pos < this.buf.length) {
      this.skipWs();
      if (this.buf[this.pos] === 0x5d) {
        this.pos++;
        break;
      }
      const tok = this.next();
      if (tok === null) break;
      items.push(tok);
    }
    return items;
  }

  dict(): Map<string, Tok> {
    this.pos += 2; // "<<"
    const map = new Map<string, Tok>();
    while (this.pos < this.buf.length) {
      this.skipWs();
      if (this.buf[this.pos] === 0x3e && this.buf[this.pos + 1] === 0x3e) {
        this.pos += 2;
        break;
      }
      if (this.buf[this.pos] !== 0x2f) {
        const skip = this.next();
        if (skip === null) break;
        continue;
      }
      const key = this.name();
      const value = this.next();
      if (value === null) break;
      map.set(key, value);
    }
    return map;
  }
}

/* ------------------------------------------------------------------ *
 * Colour
 * ------------------------------------------------------------------ */

type CsKind = "gray" | "rgb" | "cmyk" | "indexed" | "pattern" | "other";

interface ColorSpaceInfo {
  kind: CsKind;
  components: number;
  /** Indexed palettes only: RGB triplets, one per index. */
  palette?: Uint8Array;
  /** Indexed palettes only: colour space of the palette entries. */
  baseComponents?: number;
}

const CS_GRAY: ColorSpaceInfo = { kind: "gray", components: 1 };
const CS_RGB: ColorSpaceInfo = { kind: "rgb", components: 3 };
const CS_CMYK: ColorSpaceInfo = { kind: "cmyk", components: 4 };

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function cmykToRgb(c: number, m: number, y: number, k: number): [number, number, number] {
  return [
    clamp255(255 * (1 - Math.min(1, c + k))),
    clamp255(255 * (1 - Math.min(1, m + k))),
    clamp255(255 * (1 - Math.min(1, y + k))),
  ];
}

function rgbCss(r: number, g: number, b: number): string {
  return `rgb(${clamp255(r)},${clamp255(g)},${clamp255(b)})`;
}

function colorFromComponents(cs: ColorSpaceInfo, comps: number[]): string {
  if (cs.kind === "indexed" && cs.palette) {
    const base = cs.baseComponents ?? 3;
    const index = Math.max(0, Math.round(comps[0] ?? 0));
    const at = index * base;
    if (base === 3) return rgbCss(cs.palette[at], cs.palette[at + 1], cs.palette[at + 2]);
    if (base === 1) return rgbCss(cs.palette[at], cs.palette[at], cs.palette[at]);
    const [r, g, b] = cmykToRgb(
      cs.palette[at] / 255,
      cs.palette[at + 1] / 255,
      cs.palette[at + 2] / 255,
      cs.palette[at + 3] / 255,
    );
    return rgbCss(r, g, b);
  }
  if (comps.length >= 4 && cs.kind === "cmyk") {
    const [r, g, b] = cmykToRgb(comps[0], comps[1], comps[2], comps[3]);
    return rgbCss(r, g, b);
  }
  if (comps.length >= 3) return rgbCss(comps[0] * 255, comps[1] * 255, comps[2] * 255);
  if (comps.length === 1) {
    // Separation and DeviceN inks run 0 (no ink) to 1 (full ink); grey runs the other way.
    const v = cs.kind === "other" ? 1 - comps[0] : comps[0];
    return rgbCss(v * 255, v * 255, v * 255);
  }
  return "rgb(0,0,0)";
}

/* ------------------------------------------------------------------ *
 * Font metrics and mapping
 * ------------------------------------------------------------------ */

// Widths (1/1000 em) for ASCII 32–126 in Helvetica and Times-Roman, the two metric families
// almost every non-embedded font falls back to. Without these, unembedded text drifts badly.
// From the Adobe Core 14 AFM files (see THIRD_PARTY_NOTICES.md).
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const TIMES_WIDTHS = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500,
  500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444, 921, 722, 667, 667, 722, 611,
  556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722,
  722, 611, 333, 278, 333, 469, 500, 333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500,
  278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
];

/** Courier and other monospaced faces: every glyph is 600/1000 em. */
const COURIER_WIDTHS: number[] = new Array(95).fill(600);

interface FontInfo {
  family: string;
  weight: string;
  style: string;
  twoByte: boolean;
  /** How the font's codes become text (see _pdf-font-decode.ts). */
  decoding: FontDecoding;
  widths: Map<number, number>;
  defaultWidth: number;
  fallbackWidths: number[];
  /** Icon and dingbat fonts render as gibberish with a substitute face, so we skip them. */
  skip: boolean;
  /** /BaseFont without the subset prefix. */
  name: string;
  /** Type 3 widths are in glyph space; this brings them to the usual 1/1000 em. */
  widthScale: number;
  /** Advance of the font's space in 1/1000 em, found on first use (text mode). */
  spaceWidth?: number;
  /** Every glyph has the same advance (`monospaced`). */
  mono: boolean;
  /** Ink boxes by code (`RenderOptions.glyphInk`), text mode only; null when not known. */
  ink: InkOf | null;
  /** The font writes downward (`verticalMetrics`); null for a font that writes across. */
  vertical: VerticalMetrics | null;
}

/**
 * The advances of a font that writes downward (a composite font under a `-V` CMap, or one whose
 * CMap says /WMode 1), in 1/1000 em, negative down (PDF 32000-1, 9.7.4.3): /DW2's second
 * number, 1000 down by default, and /W2's by CID under Identity-V, where codes are CIDs.
 */
interface VerticalMetrics {
  dw: number;
  byCode: Map<number, number> | null;
}

const DEFAULT_FONT: FontInfo = {
  family: "Helvetica, Arial, sans-serif",
  weight: "normal",
  style: "normal",
  twoByte: false,
  decoding: NO_DECODING,
  widths: new Map(),
  defaultWidth: 500,
  fallbackWidths: HELVETICA_WIDTHS,
  skip: false,
  name: "Helvetica",
  widthScale: 1,
  spaceWidth: undefined,
  mono: false,
  ink: null,
  vertical: null,
};

/** A slant word at the end of a font's name, after a weight word or a separator. */
const SLANT_AFTER_WEIGHT =
  /(?:[-_,+ ]|bold|black|heavy|semibold|demi|medium|medi|light|regular|regu|book|thin|roman)(?:ital|it|kursiv|slanted|inclined)$/;

/** Mathematics fonts by name: TeX's, the AMS's, STIX and OpenType math faces. */
const MATH_FONT_NAME = /math|^cm(?:mi|sy|ex)\d|^ms(?:am|bm)\d|^eu(?:fm|ex|sm)\d|^rsfs|^stix/;

function classifyFont(baseFont: string, flags: number, italicAngle: number) {
  const name = baseFont.replace(/^[A-Z]{6}\+/, "");
  const lower = name.toLowerCase();
  const serifFlag = (flags & 2) !== 0;
  const fixedFlag = (flags & 1) !== 0;

  let family = "Helvetica, Arial, sans-serif";
  let fallbackWidths = HELVETICA_WIDTHS;
  if (fixedFlag || /courier|mono|consol/.test(lower)) {
    family = '"Courier New", Courier, monospace';
    fallbackWidths = COURIER_WIDTHS;
  } else if (/times|serif|georgia|garamond|book|roman|minion|cambria/.test(lower) || serifFlag) {
    family = '"Times New Roman", Times, serif';
    fallbackWidths = TIMES_WIDTHS;
  }

  // Abbreviated weights: NimbusRomNo9L-Medi, HelveticaNeueLTStd-BdIt, CMBX10.
  const weight =
    /bold|black|heavy|semibold|demi|medi(ital)?$|-(bd|blk|hv)|^cmbx|^sfbx/.test(lower) ||
    (flags & 0x40000) !== 0
      ? "bold"
      : "normal";
  const skip = /symbol|dingbat|wingding|webding|fontawesome|glyphicon|icomoon/.test(lower);
  // Abbreviated slants too: EUAlbertina-ReguItal, NimbusRomNo9L-MediItal, MinionPro-BoldIt,
  // XCharter-Slanted; a slant after a weight word or a separator. The Italic flag counts for a
  // text font only: symbol and mathematics fonts set it on upright glyphs too.
  const style =
    /italic|oblique|ital$|-(bd|blk|hv|md|lt)?(it|obl)$|^cmti|^cmsl|^cmmi/.test(lower) ||
    SLANT_AFTER_WEIGHT.test(lower) ||
    italicAngle !== 0 ||
    ((flags & 0x40) !== 0 && !skip && !MATH_FONT_NAME.test(lower))
      ? "italic"
      : "normal";

  return { family, weight, style, fallbackWidths, skip };
}

/**
 * More codes than a proportional font may give one advance: its ten digits often have one
 * (tabular figures). Measured on the 1,104 fonts of the 73 benchmark PDFs: the proportional fonts
 * whose advances are all equal have at most 10 codes with a width, every one of them the digits
 * (CMR8, LMRoman10-Bold); the monospaced ones without the FixedPitch flag have 27 or more (SFTT1000,
 * CMTT9–12, NimbusMonL, t1xtt).
 */
export const MONO_MIN_CODES = 11;

/** The Standard 14 Courier faces: monospaced by definition, with no widths of their own. */
const STANDARD_COURIER = /^Courier(-Bold|-Oblique|-BoldOblique)?$/;

/**
 * Whether a font is monospaced, from the font and not its name: the
 * descriptor's FixedPitch flag, one advance for `MONO_MIN_CODES` codes or more, or a
 * Standard 14 Courier that carries no widths.
 */
export function monospaced(name: string, flags: number, widths: Map<number, number>): boolean {
  if ((flags & 1) !== 0) return true;
  let advance = 0;
  let codes = 0;
  for (const w of widths.values()) {
    if (!(w > 0)) continue;
    const r = Math.round(w);
    if (codes > 0 && r !== advance) return false;
    advance = r;
    codes++;
  }
  if (codes >= MONO_MIN_CODES) return true;
  return codes === 0 && STANDARD_COURIER.test(name);
}

/**
 * Whether the codes of a font need its embedded program to be read: some code it has a width
 * for is explained neither by ToUnicode, nor by a glyph name, nor by a built-in table, and the
 * font's own encoding is in force (it names no base encoding, or it is a symbol font, whose
 * codes the base encoding does not describe). A font read by the table of its family needs none.
 */
function needsProgram(
  decoding: FontDecoding,
  widths: Map<number, number>,
  encodingName: string | null | undefined,
  flags: number,
  symbolName: boolean,
): boolean {
  const symbolic = (flags & 4) !== 0 || symbolName;
  if (decoding.family || (!decoding.twoByte && encodingName && !symbolic)) return false;
  if (!decoding.toUnicode && !decoding.collection && !decoding.differences && !decoding.builtin)
    return true;
  for (const [code, w] of widths) {
    if (w <= 0) continue;
    const r = resolveGlyph(decoding, code);
    if (r.source === "none" || (r.source === "base" && symbolic)) return true;
  }
  // Without widths (a composite font set entirely in its default width) nothing tells.
  return widths.size === 0 && !decoding.toUnicode;
}

/** Font subtypes whose codes are one byte, whatever their ToUnicode map looks like. */
const SIMPLE_FONT = new Set(["TrueType", "Type1", "MMType1", "Type3"]);

/* ------------------------------------------------------------------ *
 * Renderer
 * ------------------------------------------------------------------ */

interface GState {
  ctm: Matrix;
  fill: string;
  stroke: string;
  fillCs: ColorSpaceInfo;
  strokeCs: ColorSpaceInfo;
  fillAlpha: number;
  strokeAlpha: number;
  lineWidth: number;
  lineCap: number;
  lineJoin: number;
  dash: number[];
  dashPhase: number;
  font: FontInfo | null;
  fontSize: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
  renderMode: number;
}

/**
 * A font without a space glyph spaces words by about this share of its median glyph width
 * (Times: space 250, median letter about 450).
 */
const NO_SPACE_SHARE = 0.55;

function* range(n: number): Generator<number> {
  for (let i = 0; i < n; i++) yield i;
}

/** A marked-content sequence with /ActualText: its text replaces that of the glyphs inside. */
interface ActualSpan {
  text: string;
  /** Its first glyph has been drawn and carries the text. */
  started: boolean;
}

/** What a pagination artifact is, from its subtype, else the edges it is attached to. */
function paginationOf(subtype: string, attached: readonly string[]): Pagination {
  if (subtype === "Header") return "header";
  if (subtype === "Footer") return "footer";
  if (attached.includes("Top") && !attached.includes("Bottom")) return "header";
  if (attached.includes("Bottom") && !attached.includes("Top")) return "footer";
  return "page";
}

/** Text of a glyph nothing explains (see `GlyphRun.unmapped`). */
const UNMAPPED = "\uFFFD";

/** A PDF text string: UTF-16BE after a byte order mark, UTF-8 after its mark, else PDFDocEncoding. */
function textString(bytes: Uint8Array): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = "";
    for (let i = 2; i + 1 < bytes.length; i += 2)
      s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return s;
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder().decode(bytes.subarray(3));
  // PDFDocEncoding matches Latin-1 for the printable characters that matter here.
  return latin1(bytes, 0, bytes.length);
}

function cloneState(s: GState): GState {
  return { ...s, dash: [...s.dash] };
}

const MAX_OPS = 300000;

class PageRenderer {
  ops: RenderOp[] = [];
  private objects: Map<number, PVal>;
  private inflate: PdfInflate;
  /** Keyed by the font's dictionary: two forms may use one resource name for two fonts. */
  private fontCache: Map<object, unknown>;
  private images: ImageMemo;
  private truncated = false;
  lostGlyphs = 0;
  /** The lost glyphs by font and reason, keyed "reason font". */
  lostBy = new Map<string, LostGlyphs>();
  /** Glyphs kept at a symbol font's private-use value (`RenderedPage.symbolGlyphs`). */
  symbolGlyphs = 0;
  skippedImages = 0;
  /** Images drawn with part of their data missing (`RenderedPage.partialImages`). */
  partialImages = 0;
  lostParts = 0;
  /** The area of the page's box (`RenderOptions.deferScans`). */
  pageArea = 0;
  /** Marked content around the current operator, innermost last. */
  private marks: string[] = [];
  /** The /ActualText of each open marked-content sequence (null without one), innermost last. */
  private spans: Array<ActualSpan | null> = [];
  /** The pagination artifact each open marked-content sequence is in (null for none). */
  private artifacts: Array<Pagination | null> = [];
  /** What each code of a font reads as, once per font: a font's decoding is fixed once loaded. */
  private resolved = new WeakMap<FontInfo, Map<number, ResolvedGlyph>>();
  /** Object number of the form being run; 0 on the page itself. */
  private formNumber = 0;

  constructor(
    private doc: PdfDocument,
    inflate: PdfInflate,
    private options: RenderOptions = {},
  ) {
    this.objects = doc.objects;
    this.inflate = inflate;
    this.fontCache = options.fontCache ?? new Map();
    this.images = options.imageMemo ?? new ImageMemo();
  }

  private resolve(v: PVal | undefined): PVal | undefined {
    let cur = v;
    for (let i = 0; i < 32 && cur?.k === "ref"; i++) cur = this.objects.get(cur.n);
    if (!cur && v && this.doc.lostObjects) this.lostParts++;
    return cur;
  }

  private numOf(d: PDict | null, key: string, fallback: number): number {
    const v = this.resolve(d?.v.get(key));
    return v?.k === "num" ? v.v : fallback;
  }

  private emit(op: RenderOp): void {
    if (this.ops.length >= MAX_OPS) {
      this.truncated = true;
      return;
    }
    this.ops.push(op);
  }

  /* ---------------- colour spaces ---------------- */

  private async colorSpace(
    value: PVal | undefined,
    resources: PDict | null,
  ): Promise<ColorSpaceInfo> {
    const v = this.resolve(value);
    if (!v) return CS_GRAY;

    if (v.k === "name") {
      const name = v.v;
      if (name === "DeviceGray" || name === "G" || name === "CalGray") return CS_GRAY;
      if (name === "DeviceRGB" || name === "RGB" || name === "CalRGB") return CS_RGB;
      if (name === "DeviceCMYK" || name === "CMYK") return CS_CMYK;
      if (name === "Pattern") return { kind: "pattern", components: 1 };
      const table = dictOf(this.resolve(resources?.v.get("ColorSpace")));
      const named = table?.v.get(name);
      if (named) return this.colorSpace(named, null);
      return CS_GRAY;
    }

    if (v.k === "arr" && v.v.length > 0) {
      const head = this.resolve(v.v[0]);
      const family = head?.k === "name" ? head.v : "";

      if (family === "ICCBased") {
        const stream = this.resolve(v.v[1]);
        const n = stream?.k === "stream" ? (intOf(stream.d, "N") ?? 3) : 3;
        if (n === 1) return CS_GRAY;
        if (n === 4) return CS_CMYK;
        return CS_RGB;
      }
      if (family === "CalRGB" || family === "Lab") return CS_RGB;
      if (family === "CalGray") return CS_GRAY;
      if (family === "Pattern") return { kind: "pattern", components: 1 };
      if (family === "Separation" || family === "DeviceN") {
        const names = this.resolve(v.v[1]);
        const count = family === "DeviceN" && names?.k === "arr" ? names.v.length : 1;
        return { kind: "other", components: count };
      }
      if (family === "Indexed" || family === "I") {
        const base = await this.colorSpace(v.v[1], resources);
        const lookup = this.resolve(v.v[3]);
        let raw: Uint8Array | null = null;
        if (lookup?.k === "str") raw = lookup.v;
        else if (lookup?.k === "stream")
          raw = await decodeStream(lookup, this.inflate, this.objects);
        const baseComponents = base.kind === "cmyk" ? 4 : base.kind === "gray" ? 1 : 3;
        return {
          kind: "indexed",
          components: 1,
          palette: raw ?? new Uint8Array(0),
          baseComponents,
        };
      }
      return this.colorSpace(v.v[0], resources);
    }

    return CS_GRAY;
  }

  /* ---------------- fonts ---------------- */

  private async loadFont(fontRef: PVal | undefined): Promise<FontInfo> {
    const font = dictOf(this.resolve(fontRef));
    if (!font) return DEFAULT_FONT;
    const cached = this.fontCache.get(font) as FontInfo | undefined;
    if (cached) return cached;

    const subtype = nameOf(font, "Subtype");
    const isType0 = subtype === "Type0";
    const descendant = isType0
      ? dictOf(
          this.resolve(
            (this.resolve(font.v.get("DescendantFonts")) as PVal | undefined)?.k === "arr"
              ? (this.resolve(font.v.get("DescendantFonts")) as Extract<PVal, { k: "arr" }>).v[0]
              : undefined,
          ),
        )
      : null;
    const metricsSource = descendant ?? font;

    const descriptor = dictOf(this.resolve(metricsSource.v.get("FontDescriptor")));
    const flags = intOf(descriptor, "Flags") ?? 0;
    const italicAngle = this.numOf(descriptor, "ItalicAngle", 0);
    const ownName = nameOf(font, "BaseFont") ?? nameOf(metricsSource, "BaseFont");
    const baseName = ownName ?? "Helvetica";
    const classified = classifyFont(baseName, flags, italicAngle);

    let toUnicode: Map<number, string> | null = null;
    let unknown: Set<number> | null = null;
    let twoByte = isType0;
    const tu = this.resolve(font.v.get("ToUnicode"));
    if (tu?.k === "stream") {
      const data = await decodeStream(tu, this.inflate, this.objects);
      if (data) {
        try {
          const parsed = parseToUnicode(latin1(data, 0, data.length));
          if (parsed.unknown.size > 0) unknown = parsed.unknown;
          if (parsed.map.size > 0) {
            toUnicode = parsed.map;
            // Only composite fonts have two-byte codes; some writers pad a simple font's CMap.
            if (!SIMPLE_FONT.has(subtype ?? "")) twoByte = twoByte || parsed.twoByte;
          }
        } catch {
          /* malformed CMap — fall back to the encoding */
        }
      } else if (isType0) this.lostParts++; // without it the codes of this font say nothing
    }

    // /Differences remaps individual codes to glyph names for simple fonts.
    let differences: Map<number, string> | null = null;
    const encoding = this.resolve(font.v.get("Encoding"));
    const encDict = dictOf(encoding);
    const diffArr = this.resolve(encDict?.v.get("Differences"));
    if (diffArr?.k === "arr") {
      differences = new Map();
      let code = 0;
      for (const item of diffArr.v) {
        const el = this.resolve(item);
        if (el?.k === "num") code = Math.round(el.v);
        else if (el?.k === "name") differences.set(code++, el.v);
      }
    }
    // A map that echoes the codes is read by the glyph names it contradicts.
    if (!isType0) toUnicode = echoReadByNames(toUnicode, differences);

    const widths = new Map<number, number>();
    let defaultWidth = this.numOf(descriptor, "MissingWidth", 0);

    if (isType0 && descendant) {
      defaultWidth = this.numOf(descendant, "DW", 1000);
      const w = this.resolve(descendant.v.get("W"));
      if (w?.k === "arr") {
        const items = w.v.map((x) => this.resolve(x));
        let i = 0;
        while (i < items.length) {
          const first = items[i];
          if (first?.k !== "num") break;
          const next = items[i + 1];
          if (next?.k === "arr") {
            let code = Math.round(first.v);
            for (const entry of next.v) {
              const e = this.resolve(entry);
              if (e?.k === "num") widths.set(code, e.v);
              code++;
            }
            i += 2;
          } else if (next?.k === "num") {
            const third = items[i + 2];
            if (third?.k !== "num") break;
            const lo = Math.round(first.v);
            const hi = Math.round(next.v);
            for (let code = lo; code <= hi && code - lo < 65536; code++) widths.set(code, third.v);
            i += 3;
          } else break;
        }
      }
    } else {
      const firstChar = intOf(font, "FirstChar") ?? 0;
      const w = this.resolve(font.v.get("Widths"));
      if (w?.k === "arr") {
        w.v.forEach((item, i) => {
          const e = this.resolve(item);
          if (e?.k === "num") widths.set(firstChar + i, e.v);
        });
      }
    }

    // A CJK font with no ToUnicode map is read by the collection its CIDs are of; under a
    // Unicode CMap (of any collection) its codes are characters, and its widths, given by CID,
    // move to them: through Adobe-Japan1's table, else for the ASCII codes alone.
    const codes =
      isType0 && !toUnicode ? collectionCodes(font, descendant, (v) => this.resolve(v)) : null;
    const collection = codes ? await loadCollection(codes.collection) : null;
    const unicode = isType0 && !toUnicode && unicodeCMap(font, (v) => this.resolve(v));
    if (unicode) {
      const byCode =
        codes?.codes === "utf16" && collection
          ? codeWidths(widths, collection)
          : asciiWidths(widths);
      widths.clear();
      for (const [code, w] of byCode) widths.set(code, w);
    }

    const fontMatrix = this.resolve(font.v.get("FontMatrix"));
    const matrixX = fontMatrix?.k === "arr" ? this.resolve(fontMatrix.v[0]) : undefined;
    const encodingName = encoding?.k === "name" ? encoding.v : nameOf(encDict, "BaseEncoding");
    const name = baseName.replace(/^[A-Z]{6}\+/, "");
    // Icon and symbol fonts draw pictures at their codes; Type 3 codes are whatever the producer
    // chose. Neither falls back to a text encoding. A font flagged nonsymbolic that names its base
    // encoding has its codes there whatever its name (PDF 32000-1, 9.6.6.1; Word's subsets of
    // Segoe UI Symbol under WinAnsiEncoding, egusphere-2026-5299).
    const nonsymbolic = !!encodingName && (flags & 4) === 0 && (flags & 32) !== 0;
    const base: BaseEncoding =
      classified.skip && !nonsymbolic
        ? "symbol"
        : subtype === "Type3"
          ? "none"
          : encodingName === "MacRomanEncoding"
            ? "mac"
            : encodingName === "StandardEncoding"
              ? "standard"
              : "win";

    const info: FontInfo = {
      family: classified.family,
      weight: classified.weight,
      style: classified.style,
      twoByte,
      decoding: {
        twoByte,
        toUnicode,
        unknown,
        collection: unicode
          ? UNICODE_TEXT
          : codes && collection
            ? collectionText(codes.codes, collection)
            : null,
        pua: fontPua(name),
        family: twoByte ? null : familyTable(name),
        differences,
        // A font that names its base encoding has given up its own (PDF 32000-1, 9.6.6.2).
        builtin: encodingName ? null : (this.options.builtinEncoding?.(name) ?? null),
        embedded: null,
        byName: differences ? (this.options.builtinEncoding?.(name) ?? null) : null,
        ownNames: differences ? (this.options.builtinNames?.(name) ?? null) : null,
        base,
        name: ownName ? name : "",
        // A Type 3 font's widths are in glyph space: its matrix brings them to em.
        numbered:
          subtype === "Type3" &&
          namesAreCodes(differences, toUnicode, (code) => {
            const w = widths.get(code);
            return w === undefined || matrixX?.k !== "num" ? undefined : w * Math.abs(matrixX.v);
          }),
      },
      widths,
      defaultWidth: defaultWidth || (isType0 ? 1000 : 0),
      fallbackWidths: classified.fallbackWidths,
      skip: classified.skip || subtype === "Type3",
      name,
      widthScale: subtype === "Type3" && matrixX?.k === "num" ? Math.abs(matrixX.v) * 1000 : 1,
      // There from the start (found on first use): fonts of one shape keep showText fast.
      spaceWidth: undefined,
      mono: monospaced(name, flags, widths),
      ink: null,
      vertical: null,
    };
    if (this.options.text) {
      if (isType0) info.vertical = await this.verticalMetrics(encoding, descendant);
      const program = descriptor ? await this.fontProgram(descriptor) : null;
      const needs =
        program !== null &&
        needsProgram(info.decoding, widths, encodingName, flags, classified.skip);
      // A composite TrueType font's CIDToGIDMap, decoded once for the text and the ink.
      const cidToGid =
        (needs || this.options.glyphInk) && program?.kind === "truetype" && descendant
          ? await this.cidToGid(descendant)
          : null;
      if (program && needs)
        info.decoding.embedded = this.programText(program, info.decoding, cidToGid);
      // A composite font's map that echoes its CIDs is read by the names its program gives them.
      if (program && descendant && toUnicode && echoesCodes(toUnicode)) {
        const glyphMap =
          cidToGid ?? (program.kind === "truetype" ? await this.cidToGid(descendant) : null);
        const names = cidGlyphNames(program.kind, program.data, glyphMap, toUnicode.keys());
        info.decoding.toUnicode = echoReadByNames(toUnicode, names);
      }
      // CIDs that are glyph numbers of a program that names none of them: what nothing reads is
      // lost as such.
      info.decoding.glyphIds =
        isType0 &&
        program !== null &&
        !info.decoding.toUnicode &&
        !info.decoding.collection &&
        (info.decoding.embedded?.size ?? 0) === 0 &&
        identityOrdering(descendant, (v) => this.resolve(v));
      const bbox = this.resolve(descriptor?.v.get("FontBBox"));
      info.ink =
        this.options.glyphInk?.({
          name,
          subtype: subtype ?? null,
          bbox:
            bbox?.k === "arr"
              ? bbox.v.map((v) => {
                  const n = this.resolve(v);
                  return n?.k === "num" ? n.v : 0;
                })
              : null,
          program,
          differences,
          baseEncoding: encodingName ?? null,
          cidToGid,
        }) ?? null;
    }
    this.fontCache.set(font, info);
    return info;
  }

  /** The font program a descriptor embeds, with its kind; null when there is none. */
  private async fontProgram(
    descriptor: PDict,
  ): Promise<{ kind: ProgramKind; data: Uint8Array; length1: number } | null> {
    for (const [key, kind] of [
      ["FontFile2", "truetype"],
      ["FontFile3", "cff"],
      ["FontFile", "type1"],
    ] as const) {
      const stream = this.resolve(descriptor.v.get(key));
      if (stream?.k !== "stream") continue;
      const data = await decodeStream(stream, this.inflate, this.objects);
      if (!data) return null;
      // FontFile3 /OpenType may hold TrueType outlines.
      const sfnt = data[0] === 0 && data[1] === 1 && data[2] === 0 && data[3] === 0;
      // A Type 1 program's clear text is its first Length1 bytes.
      return { kind: sfnt ? "truetype" : kind, data, length1: this.numOf(stream.d, "Length1", 0) };
    }
    return null;
  }

  /**
   * The vertical advances of a composite font whose CMap writes downward (`VerticalMetrics`),
   * or null when it writes across: a CMap named `…-V`, or an embedded one that says /WMode 1.
   */
  private async verticalMetrics(
    encoding: PVal | undefined,
    descendant: PDict | null,
  ): Promise<VerticalMetrics | null> {
    let downward = false;
    if (encoding?.k === "name") downward = encoding.v.endsWith("-V");
    else if (encoding?.k === "stream") {
      const mode = this.resolve(encoding.d.v.get("WMode"));
      if (mode?.k === "num") downward = mode.v === 1;
      else {
        const data = await decodeStream(encoding, this.inflate, this.objects);
        downward = !!data && /\/WMode\s+1\b/.test(latin1(data, 0, Math.min(data.length, 4096)));
      }
    }
    if (!downward) return null;
    const dw2 = this.resolve(descendant?.v.get("DW2"));
    const second = dw2?.k === "arr" ? this.resolve(dw2.v[1]) : undefined;
    const dw = second?.k === "num" ? second.v : -1000;
    let byCode: Map<number, number> | null = null;
    const w2 = this.resolve(descendant?.v.get("W2"));
    if (encoding?.k === "name" && encoding.v === "Identity-V" && w2?.k === "arr") {
      // `c [w1y v1x v1y …]` gives CIDs from c on; `first last w1y v1x v1y` a range.
      byCode = new Map();
      const items = w2.v.map((x) => this.resolve(x));
      let i = 0;
      while (i < items.length) {
        const first = items[i];
        const next = items[i + 1];
        if (first?.k !== "num") break;
        if (next?.k === "arr") {
          const entries = next.v.map((x) => this.resolve(x));
          for (let k = 0; k + 2 < entries.length; k += 3) {
            const e = entries[k];
            if (e?.k === "num") byCode.set(Math.round(first.v) + k / 3, e.v);
          }
          i += 2;
        } else if (next?.k === "num") {
          const w1 = items[i + 2];
          if (w1?.k !== "num") break;
          const lo = Math.round(first.v);
          const hi = Math.round(next.v);
          for (let code = lo; code <= hi && code - lo < 65536; code++) byCode.set(code, w1.v);
          i += 5;
        } else break;
      }
    }
    return { dw, byCode };
  }

  /** A CIDFont's `CIDToGIDMap` stream, decoded; null for `/Identity` or no entry. */
  private async cidToGid(descendant: PDict): Promise<Uint8Array | null> {
    const map = this.resolve(descendant.v.get("CIDToGIDMap"));
    return map?.k === "stream" ? await decodeStream(map, this.inflate, this.objects) : null;
  }

  /**
   * Code → text from the font program: by code for simple fonts, by CID for composite ones
   * (`cidToGid`, the decoded `CIDToGIDMap` of a TrueType one).
   */
  private programText(
    program: { kind: ProgramKind; data: Uint8Array },
    decoding: FontDecoding,
    cidToGid: Uint8Array | null,
  ): Map<number, string> {
    if (!decoding.twoByte) return simpleFontText(program.kind, program.data);
    return cidFontText(program.kind, program.data, cidToGid);
  }

  /** Counts a glyph of `font` that has no character, with the reason. */
  private lose(font: FontInfo, reason: LostReason): void {
    this.lostGlyphs++;
    // A font with no name of its own (Type 3) is "", not the face it is drawn with.
    const name = font.decoding.name ?? "";
    const key = `${reason} ${name}`;
    const entry = this.lostBy.get(key);
    if (entry) entry.glyphs++;
    else this.lostBy.set(key, { font: name, reason, glyphs: 1 });
  }

  /** The innermost open /ActualText span, if any. */
  private actualSpan(): ActualSpan | null {
    for (let i = this.spans.length - 1; i >= 0; i--) {
      const span = this.spans[i];
      if (span) return span;
    }
    return null;
  }

  /** The advance of a font's space in 1/1000 em (see `sw` on text ops). */
  private spaceWidth(font: FontInfo): number {
    if (font.spaceWidth !== undefined) return font.spaceWidth;
    let space: number | null = null;
    // A composite font's codes are only known where something maps them.
    const { toUnicode, collection, embedded } = font.decoding;
    const codes = font.twoByte
      ? [...(toUnicode?.keys() ?? []), ...(collection?.spaces ?? []), ...(embedded?.keys() ?? [])]
      : [32, ...range(256)];
    for (const code of codes) {
      // CID 0 is .notdef, which Word's ToUnicode maps to a space at the width of a box.
      if ((font.twoByte && code === 0) || resolveGlyph(font.decoding, code).text !== " ") continue;
      const w = this.widthFor(font, code, " ");
      // Code 32 is the space of a simple font; else the narrowest of the codes read as one.
      if (w > 0 && (space === null || w < space)) space = w;
      if (space !== null && !font.twoByte && code === 32) break;
    }
    if (space === null) {
      const all = [...font.widths.values()].map((w) => w * font.widthScale).filter((w) => w > 0);
      const median = all.length
        ? all.sort((a, b) => a - b)[all.length >> 1]
        : font.defaultWidth || 500;
      space = NO_SPACE_SHARE * median;
    }
    font.spaceWidth = space;
    return space;
  }

  /** The codes of a font read so far, each by the decoding chain of _pdf-font-decode.ts. */
  private glyphsOf(font: FontInfo): Map<number, ResolvedGlyph> {
    let codes = this.resolved.get(font);
    if (!codes) {
      codes = new Map();
      this.resolved.set(font, codes);
    }
    return codes;
  }

  private widthFor(font: FontInfo, code: number, ch: string): number {
    const explicit = font.widths.get(code);
    if (explicit !== undefined) return explicit * font.widthScale;
    if (font.defaultWidth > 0) return font.defaultWidth;
    const point = ch.charCodeAt(0);
    if (point >= 32 && point <= 126) return font.fallbackWidths[point - 32];
    return font.fallbackWidths === COURIER_WIDTHS ? 600 : 500;
  }

  /* ---------------- images ---------------- */

  /**
   * The samples of an image stream, or a JPEG's bytes; null when they cannot be had. A JPEG is
   * handed to the browser; CCITT fax data is decoded to one-bit samples (`_pdf-ccitt.ts`), JPEG
   * 2000 data to 8-bit samples (`_pdf-jpx.ts`); JBIG2 images cannot be drawn, and a stream whose
   * filters end in JBIG2 is refused from its /Filter names, before any byte is inflated.
   * The verdict is kept in the document's memo (`RenderOptions.imageMemo`) unless `remember` is
   * false: an inline image is a new stream on every draw, so its entry could never be read. The
   * bytes returned may be shared by every draw of the stream: they are read, never written.
   */
  private async imageBytes(stream: PStream, remember = true): Promise<ImageBytes | null> {
    const known = this.images.get(stream);
    if (known !== undefined) return known;
    const left = filtersLeft(streamFilters(stream, this.objects));
    const jpeg = left.length === 1 && (left[0] === "DCTDecode" || left[0] === "DCT");
    const decoded =
      left.length === 0 || jpeg
        ? await decodeStreamData(stream, this.inflate, this.objects, { keepCut: true })
        : null;
    const found = decoded
      ? { data: decoded.data, jpeg, ...(decoded.jpx ? { jpx: decoded.jpx } : {}) }
      : null;
    if (remember) this.images.set(stream, found);
    return found;
  }

  /** Reads one sample of `bpc` bits from a packed, row-aligned buffer. */
  private static sample(data: Uint8Array, rowStart: number, index: number, bpc: number): number {
    if (bpc === 8) return data[rowStart + index] ?? 0;
    if (bpc === 16) return data[rowStart + index * 2] ?? 0;
    const bitPos = index * bpc;
    const byte = data[rowStart + (bitPos >> 3)] ?? 0;
    const shift = 8 - bpc - (bitPos & 7);
    return (byte >> shift) & ((1 << bpc) - 1);
  }

  private async alphaFrom(stream: PStream): Promise<AlphaChannel | null> {
    const width = intOf(stream.d, "Width") ?? 0;
    const height = intOf(stream.d, "Height") ?? 0;
    if (width <= 0 || height <= 0) return null;
    const decoded = await this.imageBytes(stream);
    if (!decoded || decoded.jpeg) return null;
    // A JPEG 2000 mask: its first component, as decoded (its /Decode does not apply).
    if (decoded.jpx) {
      const { width: w, height: h, components } = decoded.jpx;
      return { width: w, height: h, data: oneComponent(decoded.data, components, 0) };
    }

    const bpc = intOf(stream.d, "BitsPerComponent") ?? 8;
    const max = (1 << Math.min(bpc, 8)) - 1;
    const rowBytes = Math.ceil((width * bpc) / 8);
    const out = new Uint8Array(width * height);
    const decode = this.resolve(stream.d.v.get("Decode"));
    const inverted = decode?.k === "arr" && decode.v[0]?.k === "num" && decode.v[0].v === 1;

    for (let y = 0; y < height; y++) {
      const rowStart = y * rowBytes;
      for (let x = 0; x < width; x++) {
        const raw = PageRenderer.sample(decoded.data, rowStart, x, bpc);
        const v = bpc === 16 ? raw : Math.round((raw / max) * 255);
        out[y * width + x] = inverted ? 255 - v : v;
      }
    }
    return { width, height, data: out };
  }

  /**
   * Whether an image is left undecoded for now (`RenderOptions.deferScans`): not a mask, of a size
   * `decodeImage` takes, in filters this reader undoes itself, its box over half the page.
   */
  private deferred(stream: PStream, m: Matrix): boolean {
    if (!this.options.text || !this.options.deferScans || this.pageArea <= 0) return false;
    const width = intOf(stream.d, "Width") ?? 0;
    const height = intOf(stream.d, "Height") ?? 0;
    if (width <= 0 || height <= 0 || width * height > 50_000_000) return false;
    const mask = this.resolve(stream.d.v.get("ImageMask"));
    if (mask?.k === "bool" && mask.v) return false;
    // A JPEG costs nothing to read, and a filter this reader lacks is refused at once.
    if (filtersLeft(streamFilters(stream, this.objects)).length > 0) return false;
    const xs = [m[4], m[0] + m[4], m[2] + m[4], m[0] + m[2] + m[4]];
    const ys = [m[5], m[1] + m[5], m[3] + m[5], m[1] + m[3] + m[5]];
    const box = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    return box > 0.5 * this.pageArea;
  }

  /** `remember` false: an inline image, kept out of the document's memo (`imageBytes`). */
  private async decodeImage(
    stream: PStream,
    resources: PDict | null,
    fillColor: string,
    remember = true,
  ): Promise<ImageSource | null> {
    const width = intOf(stream.d, "Width") ?? 0;
    const height = intOf(stream.d, "Height") ?? 0;
    if (width <= 0 || height <= 0 || width * height > 50_000_000) return null;

    const isMask = this.resolve(stream.d.v.get("ImageMask"));
    if (isMask?.k === "bool" && isMask.v) {
      const decoded = await this.imageBytes(stream, remember);
      if (!decoded || decoded.jpeg || decoded.jpx) return null;
      const rowBytes = Math.ceil(width / 8);
      const bits = new Uint8Array(width * height);
      const decode = this.resolve(stream.d.v.get("Decode"));
      const invert = decode?.k === "arr" && decode.v[0]?.k === "num" && decode.v[0].v === 1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const bit = PageRenderer.sample(decoded.data, y * rowBytes, x, 1);
          // Sample 0 paints by default; /Decode [1 0] flips that.
          bits[y * width + x] = (invert ? bit === 1 : bit === 0) ? 1 : 0;
        }
      }
      return { kind: "stencil", width, height, bits, color: fillColor };
    }

    const decoded = await this.imageBytes(stream, remember);
    if (!decoded) return null;

    let alpha: AlphaChannel | null = null;
    const smask = this.resolve(stream.d.v.get("SMask"));
    if (smask?.k === "stream") alpha = await this.alphaFrom(smask);
    if (!alpha) {
      const mask = this.resolve(stream.d.v.get("Mask"));
      if (mask?.k === "stream") {
        const stencil = await this.alphaFrom(mask);
        // A stencil mask marks the pixels to hide, so its sense is the opposite of an SMask.
        if (stencil) {
          for (let i = 0; i < stencil.data.length; i++) stencil.data[i] = 255 - stencil.data[i];
          alpha = stencil;
        }
      }
    }

    if (decoded.jpeg) return { kind: "jpeg", bytes: decoded.data, alpha };
    if (decoded.jpx) return this.jpxImage(stream, resources, decoded.data, decoded.jpx, alpha);

    const cs = await this.colorSpace(
      stream.d.v.get("ColorSpace") ?? stream.d.v.get("CS"),
      resources,
    );
    const bpc = intOf(stream.d, "BitsPerComponent") ?? 8;
    const decodeArr = this.resolve(stream.d.v.get("Decode"));
    const flip = decodeArr?.k === "arr" && decodeArr.v[0]?.k === "num" && decodeArr.v[0].v === 1;
    return this.samplesImage(width, height, decoded.data, cs, bpc, flip, alpha);
  }

  /**
   * A JPEG 2000 picture: drawn at the size of its own data, in the image's /ColorSpace, else in
   * the one the file names, else by its component count. Components past those of the colour
   * space are dropped, except the next one when /SMaskInData asks for it as the alpha channel
   * (and no /SMask is given). /Decode does not apply to JPEG 2000 data.
   */
  private async jpxImage(
    stream: PStream,
    resources: PDict | null,
    data: Uint8Array,
    jpx: NonNullable<ImageBytes["jpx"]>,
    alpha: AlphaChannel | null,
  ): Promise<ImageSource | null> {
    const { width, height, components } = jpx;
    const given = stream.d.v.get("ColorSpace") ?? stream.d.v.get("CS");
    const own = jpx.colorSpace ?? (components >= 4 ? "cmyk" : components >= 3 ? "rgb" : "gray");
    const cs = this.resolve(given)
      ? await this.colorSpace(given, resources)
      : own === "cmyk"
        ? CS_CMYK
        : own === "rgb"
          ? CS_RGB
          : CS_GRAY;
    const comps = cs.kind === "indexed" ? 1 : cs.components;
    if (components < comps) return null;
    if (jpx.partial) this.partialImages++;
    let samples = data;
    let mask = alpha;
    if (components > comps) {
      const inData = this.resolve(stream.d.v.get("SMaskInData"));
      if (!mask && inData?.k === "num" && inData.v > 0)
        mask = { width, height, data: oneComponent(data, components, comps) };
      samples = new Uint8Array(width * height * comps);
      for (let i = 0, j = 0; j < samples.length; i += components)
        for (let c = 0; c < comps; c++) samples[j++] = data[i + c];
    }
    return this.samplesImage(width, height, samples, cs, 8, false, mask);
  }

  /** The RGBA pixels (or packed one-bit rows) of decoded samples in a colour space. */
  private samplesImage(
    width: number,
    height: number,
    data: Uint8Array,
    cs: ColorSpaceInfo,
    bpc: number,
    flip: boolean,
    alpha: AlphaChannel | null,
  ): ImageSource | null {
    const comps = cs.kind === "indexed" ? 1 : cs.components;
    const rowBytes = Math.ceil((width * comps * bpc) / 8);
    // Rows past the end of the data (a stream cut short) are drawn as zero samples, as other
    // readers draw them; a picture with fewer than PARTIAL_MIN_ROWS of its rows is left out.
    const rows = Math.floor(data.length / rowBytes);
    if (rows < height) {
      if (rows < 1 || rows < PARTIAL_MIN_ROWS * height) return null;
      this.partialImages++;
    }

    // One bit of grey, a fax or a one-bit scan of millions of pixels: kept packed, with the
    // values the loop below gives (`oneBitImage`).
    if (comps === 1 && bpc === 1 && cs.kind !== "indexed" && !alpha) {
      const white = flip !== (cs.kind === "other") ? 0 : 1;
      return oneBitImage(width, height, { rows: data, rowBytes, white });
    }

    const max = (1 << Math.min(bpc, 8)) - 1;
    const out = new Uint8Array(width * height * 4);

    for (let y = 0; y < height; y++) {
      const rowStart = y * rowBytes;
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        if (cs.kind === "indexed" && cs.palette) {
          const idx = PageRenderer.sample(data, rowStart, x, bpc);
          const base = cs.baseComponents ?? 3;
          const at = idx * base;
          if (base === 1) {
            r = g = b = cs.palette[at] ?? 0;
          } else if (base === 4) {
            const [cr, cg, cb] = cmykToRgb(
              (cs.palette[at] ?? 0) / 255,
              (cs.palette[at + 1] ?? 0) / 255,
              (cs.palette[at + 2] ?? 0) / 255,
              (cs.palette[at + 3] ?? 0) / 255,
            );
            r = cr;
            g = cg;
            b = cb;
          } else {
            r = cs.palette[at] ?? 0;
            g = cs.palette[at + 1] ?? 0;
            b = cs.palette[at + 2] ?? 0;
          }
        } else if (comps === 1) {
          const raw = PageRenderer.sample(data, rowStart, x, bpc);
          const v = bpc === 16 ? raw : (raw / max) * 255;
          // Separation/DeviceN samples are ink amounts (1 = full ink, dark), the opposite of
          // grey — the same rule fillColor applies to fills in these spaces.
          const ink = cs.kind === "other";
          r = g = b = flip !== ink ? 255 - v : v;
        } else if (comps === 3) {
          const base = x * 3;
          r = (PageRenderer.sample(data, rowStart, base, bpc) / max) * 255;
          g = (PageRenderer.sample(data, rowStart, base + 1, bpc) / max) * 255;
          b = (PageRenderer.sample(data, rowStart, base + 2, bpc) / max) * 255;
        } else if (comps === 4) {
          const base = x * 4;
          const [cr, cg, cb] = cmykToRgb(
            PageRenderer.sample(data, rowStart, base, bpc) / max,
            PageRenderer.sample(data, rowStart, base + 1, bpc) / max,
            PageRenderer.sample(data, rowStart, base + 2, bpc) / max,
            PageRenderer.sample(data, rowStart, base + 3, bpc) / max,
          );
          r = cr;
          g = cg;
          b = cb;
        } else {
          const raw = PageRenderer.sample(data, rowStart, x * comps, bpc);
          r = g = b = 255 - (raw / max) * 255;
        }

        let a = 255;
        if (alpha) {
          const ax = Math.min(alpha.width - 1, Math.floor((x * alpha.width) / width));
          const ay = Math.min(alpha.height - 1, Math.floor((y * alpha.height) / height));
          a = alpha.data[ay * alpha.width + ax];
        }
        const at = (y * width + x) * 4;
        out[at] = clamp255(r);
        out[at + 1] = clamp255(g);
        out[at + 2] = clamp255(b);
        out[at + 3] = a;
      }
    }

    return { kind: "rgba", width, height, data: out };
  }

  /* ---------------- content stream execution ---------------- */

  async run(
    content: Uint8Array,
    resources: PDict | null,
    state: GState,
    depth: number,
  ): Promise<void> {
    if (depth > 12 || this.truncated) return;

    const lexer = new ContentLexer(content);
    const stack: Tok[] = [];
    const gsStack: GState[] = [];
    let gs = state;

    let path: PathCmd[] = [];
    let startX = 0;
    let startY = 0;
    let curX = 0;
    let curY = 0;
    let pendingClip: false | "nz" | "eo" = false;

    let tm: Matrix = IDENTITY;
    let tlm: Matrix = IDENTITY;
    // Where the pen of a font that writes downward really is, from the pen laid along x (`tm`),
    // in text space: the drift since a text operator other than a show last set `tm`
    // (`GlyphRun.vert`).
    let drift: [number, number] = [0, 0];
    let driftOf: Matrix | null = null;

    const num = (i: number): number => {
      const tok = stack[i];
      return tok?.t === "num" ? tok.v : 0;
    };
    const numsFromEnd = (count: number): number[] => {
      const out: number[] = [];
      for (let i = count; i >= 1; i--) out.push(num(stack.length - i));
      return out;
    };

    const moveTo = (x: number, y: number) => {
      const p = apply(gs.ctm, x, y);
      path.push({ c: "m", p });
      startX = x;
      startY = y;
      curX = x;
      curY = y;
    };
    const lineTo = (x: number, y: number) => {
      path.push({ c: "l", p: apply(gs.ctm, x, y) });
      curX = x;
      curY = y;
    };
    const curveTo = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
      const a = apply(gs.ctm, x1, y1);
      const b = apply(gs.ctm, x2, y2);
      const c = apply(gs.ctm, x3, y3);
      path.push({ c: "b", p: [a[0], a[1], b[0], b[1], c[0], c[1]] });
      curX = x3;
      curY = y3;
    };

    const endPath = () => {
      // A clip with no current path sets no clip, as PDFium reads it (MuPDF clips everything
      // away): the text under it is kept. A lone point or a path of no area does clip.
      if (pendingClip !== false && path.length > 0)
        this.emit({ t: "clip", path, evenOdd: pendingClip === "eo" });
      pendingClip = false;
      path = [];
    };

    const paint = (fill: boolean, stroke: boolean, evenOdd: boolean, close: boolean) => {
      if (close && path.length > 0) path.push({ c: "h" });
      if (path.length > 0) {
        if (fill && gs.fillAlpha > 0.004) {
          this.emit({ t: "fill", path, color: gs.fill, alpha: gs.fillAlpha, evenOdd });
        }
        if (stroke && gs.strokeAlpha > 0.004) {
          const scale = matrixScale(gs.ctm);
          this.emit({
            t: "stroke",
            path,
            color: gs.stroke,
            alpha: gs.strokeAlpha,
            width: Math.max(gs.lineWidth * scale, 0.35),
            cap: gs.lineCap,
            join: gs.lineJoin,
            dash: gs.dash.map((d) => d * scale),
            dashPhase: gs.dashPhase * scale,
          });
        }
      }
      endPath();
    };

    const showText = (bytes: Uint8Array, adjustments: Array<{ at: number; by: number }> = []) => {
      const font = gs.font ?? DEFAULT_FONT;
      const forText = this.options.text === true;
      const hidden = gs.renderMode === 3 || gs.renderMode === 7;
      if (!forText && (font.skip || hidden)) {
        // Invisible text (the OCR layer of a scanned page) still has to advance the matrix.
        tm = mul([1, 0, 0, 1, this.advanceOnly(bytes, gs, font, adjustments), 0], tm);
        return;
      }

      const runMatrix = mul(tm, gs.ctm);
      const glyphs: GlyphRun[] = [];
      const step = font.twoByte ? 2 : 1;
      const known = this.glyphsOf(font);
      // Marked content changes between operators only: one span holds for the whole string.
      const span = forText ? this.actualSpan() : null;
      // A font that writes downward: its pen goes down by the vertical advance, plus Tc as the
      // standard has it (PDF 32000-1, 9.4.4), and TJ shifts move it down.
      const down = forText ? font.vertical : null;
      if (down && tm !== driftOf) drift = [0, 0];
      let y = drift[1];
      let x = 0;
      let index = 0;
      let nextAdj = 0;

      for (let i = 0; i + step - 1 < bytes.length; i += step) {
        while (nextAdj < adjustments.length && adjustments[nextAdj].at <= index) {
          x += (-adjustments[nextAdj].by / 1000) * gs.fontSize * gs.hScale;
          y -= (adjustments[nextAdj].by / 1000) * gs.fontSize;
          nextAdj++;
        }
        const code = step === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
        let found = known.get(code);
        if (!found) {
          found = resolveGlyph(font.decoding, code);
          known.set(code, found);
        }
        const ch = found.text;
        const w = this.widthFor(font, code, ch || " ") / 1000;
        const drawn = glyphs.length;
        if (forText) {
          const advance = w * gs.fontSize * gs.hScale;
          if (span) {
            // The span's text stands for all its glyphs: it goes on the first, the rest keep boxes.
            if (span.started) glyphs.push({ c: "", x, w: advance, spanned: true });
            else glyphs.push({ c: span.text, x, w: advance });
            span.started = true;
          } else if (found.source === "none") {
            glyphs.push({ c: UNMAPPED, x, w: advance, unmapped: true });
            this.lose(font, found.lost ?? "unnamed");
          } else if (ch) {
            if (found.source === "private") this.symbolGlyphs++;
            const ink = font.ink?.(code);
            glyphs.push(ink ? { c: ch, x, w: advance, ink } : { c: ch, x, w: advance });
          }
        } else if (ch && ch !== " " && ch !== " " && found.source !== "private")
          // A symbol font's private-use value is drawn only by that font, which is not at hand.
          glyphs.push({ c: ch, x });
        if (down) {
          const h = (-(down.byCode?.get(code) ?? down.dw) / 1000) * gs.fontSize;
          if (glyphs.length > drawn) glyphs[drawn].vert = { x: drift[0], y, h };
          y += gs.charSpacing - h;
        }
        const wordSpace = step === 1 && code === 32 ? gs.wordSpacing : 0;
        x += (w * gs.fontSize + gs.charSpacing + wordSpace) * gs.hScale;
        index++;
      }
      while (nextAdj < adjustments.length) {
        x += (-adjustments[nextAdj].by / 1000) * gs.fontSize * gs.hScale;
        y -= (adjustments[nextAdj].by / 1000) * gs.fontSize;
        nextAdj++;
      }

      if (forText) {
        // Each glyph's pen advance reaches the next glyph drawn, or the end of the string.
        for (let k = 0; k < glyphs.length; k++)
          glyphs[k].adv = (glyphs[k + 1]?.x ?? x) - glyphs[k].x;
      }
      if (glyphs.length > 0) {
        const strokeOnly = gs.renderMode === 1 || gs.renderMode === 5;
        this.emit({
          t: "text",
          m: runMatrix,
          size: gs.fontSize,
          hScale: gs.hScale,
          rise: gs.rise,
          family: font.family,
          weight: font.weight,
          style: font.style,
          fill: strokeOnly ? null : gs.fill,
          stroke:
            gs.renderMode === 1 || gs.renderMode === 2 || gs.renderMode === 5 ? gs.stroke : null,
          alpha: gs.fillAlpha,
          glyphs,
          ...(forText
            ? {
                fontName: font.name,
                hidden,
                mono: font.mono,
                sw: (this.spaceWidth(font) / 1000) * gs.fontSize * gs.hScale,
              }
            : {}),
          ...(forText && this.marks.length ? { mark: this.marks[this.marks.length - 1] } : {}),
          ...(forText && this.artifacts[this.artifacts.length - 1]
            ? { artifact: this.artifacts[this.artifacts.length - 1] ?? undefined }
            : {}),
        });
      }
      tm = mul([1, 0, 0, 1, x, 0], tm);
      if (down) {
        drift = [drift[0] - x, y];
        driftOf = tm;
      }
    };

    while (this.ops.length < MAX_OPS) {
      const tok = lexer.next();
      if (tok === null) break;
      if (tok.t !== "op") {
        stack.push(tok);
        if (stack.length > 64) stack.shift();
        continue;
      }

      switch (tok.v) {
        case "q":
          gsStack.push(cloneState(gs));
          this.emit({ t: "save" });
          break;
        case "Q": {
          // A Q with no q of this stream before it restores nothing: a form cannot undo the
          // state (the clip) of the stream that draws it.
          const restored = gsStack.pop();
          if (restored) {
            gs = restored;
            this.emit({ t: "restore" });
          }
          break;
        }
        case "cm": {
          const [a, b, c, d, e, f] = numsFromEnd(6);
          const ctm = mul([a, b, c, d, e, f], gs.ctm);
          // A path is in user space until it is painted or clipped: one built before the matrix
          // changes takes the new one (`re cm W n`).
          if (path.length > 0) path = remapPath(path, gs.ctm, ctm);
          gs.ctm = ctm;
          break;
        }
        case "w":
          gs.lineWidth = num(stack.length - 1);
          break;
        case "J":
          gs.lineCap = num(stack.length - 1);
          break;
        case "j":
          gs.lineJoin = num(stack.length - 1);
          break;
        case "d": {
          const arr = stack[stack.length - 2];
          gs.dash =
            arr?.t === "arr"
              ? arr.v.filter((x): x is { t: "num"; v: number } => x.t === "num").map((x) => x.v)
              : [];
          if (gs.dash.every((x) => x === 0)) gs.dash = [];
          gs.dashPhase = num(stack.length - 1);
          break;
        }
        case "gs": {
          const nameTok = stack[stack.length - 1];
          if (nameTok?.t === "name") {
            const extg = dictOf(this.resolve(resources?.v.get("ExtGState")));
            const entry = dictOf(this.resolve(extg?.v.get(nameTok.v)));
            if (entry) {
              const ca = this.resolve(entry.v.get("ca"));
              if (ca?.k === "num") gs.fillAlpha = ca.v;
              const CA = this.resolve(entry.v.get("CA"));
              if (CA?.k === "num") gs.strokeAlpha = CA.v;
              const lw = this.resolve(entry.v.get("LW"));
              if (lw?.k === "num") gs.lineWidth = lw.v;
            }
          }
          break;
        }

        case "m":
          moveTo(num(stack.length - 2), num(stack.length - 1));
          break;
        case "l":
          lineTo(num(stack.length - 2), num(stack.length - 1));
          break;
        case "c": {
          const [x1, y1, x2, y2, x3, y3] = numsFromEnd(6);
          curveTo(x1, y1, x2, y2, x3, y3);
          break;
        }
        case "v": {
          const [x2, y2, x3, y3] = numsFromEnd(4);
          curveTo(curX, curY, x2, y2, x3, y3);
          break;
        }
        case "y": {
          const [x1, y1, x3, y3] = numsFromEnd(4);
          curveTo(x1, y1, x3, y3, x3, y3);
          break;
        }
        case "h":
          if (path.length > 0) {
            path.push({ c: "h" });
            curX = startX;
            curY = startY;
          }
          break;
        case "re": {
          const [x, y, w, h] = numsFromEnd(4);
          moveTo(x, y);
          lineTo(x + w, y);
          lineTo(x + w, y + h);
          lineTo(x, y + h);
          path.push({ c: "h" });
          curX = x;
          curY = y;
          break;
        }

        case "S":
          paint(false, true, false, false);
          break;
        case "s":
          paint(false, true, false, true);
          break;
        case "f":
        case "F":
          paint(true, false, false, false);
          break;
        case "f*":
          paint(true, false, true, false);
          break;
        case "B":
          paint(true, true, false, false);
          break;
        case "B*":
          paint(true, true, true, false);
          break;
        case "b":
          paint(true, true, false, true);
          break;
        case "b*":
          paint(true, true, true, true);
          break;
        case "n":
          endPath();
          break;
        case "W":
          pendingClip = "nz";
          break;
        case "W*":
          pendingClip = "eo";
          break;

        case "g":
          gs.fillCs = CS_GRAY;
          gs.fill = colorFromComponents(CS_GRAY, [num(stack.length - 1)]);
          break;
        case "G":
          gs.strokeCs = CS_GRAY;
          gs.stroke = colorFromComponents(CS_GRAY, [num(stack.length - 1)]);
          break;
        case "rg":
          gs.fillCs = CS_RGB;
          gs.fill = colorFromComponents(CS_RGB, numsFromEnd(3));
          break;
        case "RG":
          gs.strokeCs = CS_RGB;
          gs.stroke = colorFromComponents(CS_RGB, numsFromEnd(3));
          break;
        case "k":
          gs.fillCs = CS_CMYK;
          gs.fill = colorFromComponents(CS_CMYK, numsFromEnd(4));
          break;
        case "K":
          gs.strokeCs = CS_CMYK;
          gs.stroke = colorFromComponents(CS_CMYK, numsFromEnd(4));
          break;
        case "cs":
        case "CS": {
          const nameTok = stack[stack.length - 1];
          const cs =
            nameTok?.t === "name"
              ? await this.colorSpace({ k: "name", v: nameTok.v }, resources)
              : CS_GRAY;
          const initial = cs.kind === "cmyk" ? "rgb(0,0,0)" : "rgb(0,0,0)";
          if (tok.v === "cs") {
            gs.fillCs = cs;
            gs.fill = initial;
          } else {
            gs.strokeCs = cs;
            gs.stroke = initial;
          }
          break;
        }
        case "sc":
        case "scn":
        case "SC":
        case "SCN": {
          const isFill = tok.v === "sc" || tok.v === "scn";
          const cs = isFill ? gs.fillCs : gs.strokeCs;
          const comps: number[] = [];
          for (const item of stack) if (item.t === "num") comps.push(item.v);
          let color: string;
          if (comps.length === 0 || cs.kind === "pattern") {
            // Tiling and shading patterns are not rasterised; mid grey reads better than black.
            color = "rgb(128,128,128)";
          } else {
            color = colorFromComponents(cs, comps.slice(-Math.max(1, cs.components)));
          }
          if (isFill) gs.fill = color;
          else gs.stroke = color;
          break;
        }

        case "BT":
          tm = IDENTITY;
          tlm = IDENTITY;
          break;
        case "ET":
          break;
        case "Tf": {
          const nameTok = stack[stack.length - 2];
          gs.fontSize = num(stack.length - 1);
          if (nameTok?.t === "name") {
            const fontRes = dictOf(this.resolve(resources?.v.get("Font")));
            gs.font = await this.loadFont(fontRes?.v.get(nameTok.v));
          }
          break;
        }
        case "Td": {
          const [tx, ty] = numsFromEnd(2);
          tlm = mul([1, 0, 0, 1, tx, ty], tlm);
          tm = tlm;
          break;
        }
        case "TD": {
          const [tx, ty] = numsFromEnd(2);
          gs.leading = -ty;
          tlm = mul([1, 0, 0, 1, tx, ty], tlm);
          tm = tlm;
          break;
        }
        case "Tm": {
          const [a, b, c, d, e, f] = numsFromEnd(6);
          tlm = [a, b, c, d, e, f];
          tm = tlm;
          break;
        }
        case "T*":
          tlm = mul([1, 0, 0, 1, 0, -gs.leading], tlm);
          tm = tlm;
          break;
        case "TL":
          gs.leading = num(stack.length - 1);
          break;
        case "Tc":
          gs.charSpacing = num(stack.length - 1);
          break;
        case "Tw":
          gs.wordSpacing = num(stack.length - 1);
          break;
        case "Tz":
          gs.hScale = num(stack.length - 1) / 100;
          break;
        case "Ts":
          gs.rise = num(stack.length - 1);
          break;
        case "Tr":
          gs.renderMode = Math.round(num(stack.length - 1));
          break;
        case "Tj": {
          const s = stack[stack.length - 1];
          if (s?.t === "str") showText(s.v);
          break;
        }
        case "'": {
          tlm = mul([1, 0, 0, 1, 0, -gs.leading], tlm);
          tm = tlm;
          const s = stack[stack.length - 1];
          if (s?.t === "str") showText(s.v);
          break;
        }
        case '"': {
          gs.wordSpacing = num(stack.length - 3);
          gs.charSpacing = num(stack.length - 2);
          tlm = mul([1, 0, 0, 1, 0, -gs.leading], tlm);
          tm = tlm;
          const s = stack[stack.length - 1];
          if (s?.t === "str") showText(s.v);
          break;
        }
        case "TJ": {
          const arr = stack[stack.length - 1];
          if (arr?.t === "arr") {
            // Flatten the array into one run: bytes concatenated, kerning recorded by index.
            const chunks: Uint8Array[] = [];
            const adjustments: Array<{ at: number; by: number }> = [];
            const step = (gs.font ?? DEFAULT_FONT).twoByte ? 2 : 1;
            let count = 0;
            for (const el of arr.v) {
              if (el.t === "str") {
                chunks.push(el.v);
                count += Math.floor(el.v.length / step);
              } else if (el.t === "num") {
                adjustments.push({ at: count, by: el.v });
              }
            }
            let total = 0;
            for (const c of chunks) total += c.length;
            const joined = new Uint8Array(total);
            let at = 0;
            for (const c of chunks) {
              joined.set(c, at);
              at += c.length;
            }
            showText(joined, adjustments);
          }
          break;
        }

        case "Do": {
          const nameTok = stack[stack.length - 1];
          if (nameTok?.t === "name") {
            const xobjects = dictOf(this.resolve(resources?.v.get("XObject")));
            const entry = xobjects?.v.get(nameTok.v);
            const target = this.resolve(entry);
            if (target?.k === "stream") {
              const subtype = nameOf(target.d, "Subtype");
              if (subtype === "Image") {
                if (this.options.images === false) break;
                const ref = this.options.text && entry?.k === "ref" ? { ref: entry.n } : {};
                if (this.deferred(target, gs.ctm)) {
                  const fill = gs.fill;
                  const width = intOf(target.d, "Width") ?? 0;
                  const height = intOf(target.d, "Height") ?? 0;
                  const decode = async () => {
                    const before = this.lostParts;
                    const partial = this.partialImages;
                    const image = await this.decodeImage(target, resources, fill);
                    return {
                      image,
                      lost: this.lostParts - before,
                      partial: this.partialImages - partial,
                    };
                  };
                  const op = { t: "image", m: gs.ctm, alpha: gs.fillAlpha, ...ref } as const;
                  this.emit({ ...op, image: standIn(width, height), decode });
                  break;
                }
                const image = await this.decodeImage(target, resources, gs.fill);
                if (image) this.emit({ t: "image", m: gs.ctm, alpha: gs.fillAlpha, image, ...ref });
                else this.skippedImages++;
              } else if (subtype === "Form") {
                const open = this.marks;
                const spans = this.spans;
                const artifacts = this.artifacts;
                const form = this.formNumber;
                this.marks = open.slice(-1);
                // A form drawn inside a pagination artifact is part of it.
                this.artifacts = artifacts.slice(-1);
                // A form drawn inside an /ActualText span is part of it.
                const span = this.actualSpan();
                this.spans = span ? [span] : [];
                this.formNumber = entry?.k === "ref" ? entry.n : 0;
                await this.runForm(target, resources, gs, depth);
                this.marks = open;
                this.spans = spans;
                this.artifacts = artifacts;
                this.formNumber = form;
              }
            }
          }
          break;
        }

        case "BI": {
          await this.inlineImage(lexer, resources, gs);
          break;
        }

        case "BMC":
          this.marks.push(this.marks[this.marks.length - 1] ?? "");
          this.spans.push(null);
          this.artifacts.push(this.artifacts[this.artifacts.length - 1] ?? null);
          break;
        case "BDC": {
          const props = stack[stack.length - 1];
          const tag = stack[stack.length - 2];
          let id: number | null = null;
          let actual: Uint8Array | null = null;
          // The names a pagination artifact is described by: its type, subtype and edges.
          let kind: { type: string; subtype: string; attached: string[] } | null = null;
          const artifact = tag?.t === "name" && tag.v === "Artifact";
          if (props?.t === "dict") {
            const v = props.v.get("MCID");
            if (v?.t === "num") id = v.v;
            const a = props.v.get("ActualText");
            if (a?.t === "str") actual = a.v;
            if (artifact) {
              const name = (t: Tok | undefined) => (t?.t === "name" ? t.v : "");
              const edges = props.v.get("Attached");
              kind = {
                type: name(props.v.get("Type")),
                subtype: name(props.v.get("Subtype")),
                attached: edges?.t === "arr" ? edges.v.map(name) : [],
              };
            }
          } else if (props?.t === "name") {
            // Not `resolve`: a lost property list is not lost content.
            const look = (v: PVal | undefined) => (v?.k === "ref" ? this.objects.get(v.n) : v);
            const list = dictOf(look(resources?.v.get("Properties")));
            const entry = dictOf(look(list?.v.get(props.v)));
            const v = look(entry?.v.get("MCID"));
            if (v?.k === "num") id = v.v;
            const a = look(entry?.v.get("ActualText"));
            if (a?.k === "str") actual = a.v;
            if (artifact && entry) {
              const edges = look(entry.v.get("Attached"));
              kind = {
                type: nameOf(entry, "Type") ?? "",
                subtype: nameOf(entry, "Subtype") ?? "",
                attached: edges?.k === "arr" ? edges.v.map((e) => (e.k === "name" ? e.v : "")) : [],
              };
            }
          }
          this.artifacts.push(
            kind?.type === "Pagination"
              ? paginationOf(kind.subtype, kind.attached)
              : (this.artifacts[this.artifacts.length - 1] ?? null),
          );
          const outer = this.marks[this.marks.length - 1] ?? "";
          const own = this.formNumber ? `${this.formNumber}:${id}` : String(id);
          this.marks.push(id === null ? outer : own);
          this.spans.push(
            actual && this.options.text ? { text: textString(actual), started: false } : null,
          );
          break;
        }
        case "EMC":
          this.marks.pop();
          this.spans.pop();
          this.artifacts.pop();
          break;

        case "sh":
        case "BX":
        case "EX":
        case "MP":
        case "DP":
        case "d0":
        case "d1":
        case "ri":
        case "i":
        case "M":
          break;

        default:
          break;
      }

      // Emptied by popping: setting the length to 0 drops the array's storage, and the next
      // operands would make it again.
      while (stack.length > 0) stack.pop();
    }
    // A q left open at the end of the stream is closed with it: the state (the clip) of a form
    // ends with the form.
    for (let open = gsStack.length; open > 0; open--) this.emit({ t: "restore" });
  }

  /** Advance for text that is not drawn, so following runs still land in the right place. */
  private advanceOnly(
    bytes: Uint8Array,
    gs: GState,
    font: FontInfo,
    adjustments: Array<{ at: number; by: number }>,
  ): number {
    const step = font.twoByte ? 2 : 1;
    let x = 0;
    for (let i = 0; i + step - 1 < bytes.length; i += step) {
      const code = step === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
      const w = this.widthFor(font, code, winAnsiChar(code) || " ") / 1000;
      const wordSpace = step === 1 && code === 32 ? gs.wordSpacing : 0;
      x += (w * gs.fontSize + gs.charSpacing + wordSpace) * gs.hScale;
    }
    for (const adj of adjustments) x += (-adj.by / 1000) * gs.fontSize * gs.hScale;
    return x;
  }

  private async runForm(
    form: PStream,
    parentResources: PDict | null,
    gs: GState,
    depth: number,
  ): Promise<void> {
    const decoded = await decodeContent(form, this.inflate, this.objects);
    if (!decoded || decoded.cut) this.lostParts++;
    if (!decoded) return;
    const content = decoded.data;

    const inner = cloneState(gs);
    const matrix = this.resolve(form.d.v.get("Matrix"));
    if (matrix?.k === "arr" && matrix.v.length === 6) {
      const m = matrix.v.map((x) => {
        const n = this.resolve(x);
        return n?.k === "num" ? n.v : 0;
      }) as Matrix;
      inner.ctm = mul(m, inner.ctm);
    }

    this.emit({ t: "save" });

    const bbox = this.resolve(form.d.v.get("BBox"));
    if (bbox?.k === "arr" && bbox.v.length === 4) {
      const [a, b, c, d] = bbox.v.map((x) => {
        const n = this.resolve(x);
        return n?.k === "num" ? n.v : 0;
      });
      const corners: Array<[number, number]> = [
        apply(inner.ctm, a, b),
        apply(inner.ctm, c, b),
        apply(inner.ctm, c, d),
        apply(inner.ctm, a, d),
      ];
      this.emit({
        t: "clip",
        path: [
          { c: "m", p: corners[0] },
          { c: "l", p: corners[1] },
          { c: "l", p: corners[2] },
          { c: "l", p: corners[3] },
          { c: "h" },
        ],
        evenOdd: false,
      });
    }

    const own = dictOf(this.resolve(form.d.v.get("Resources")));
    await this.run(content, own ?? parentResources, inner, depth + 1);
    this.emit({ t: "restore" });
  }

  /**
   * Parses a BI … ID … EI inline image. Getting the length right matters even when the image
   * cannot be drawn: guessing wrong leaves the lexer reading pixel bytes as operators.
   */
  private async inlineImage(
    lexer: ContentLexer,
    resources: PDict | null,
    gs: GState,
  ): Promise<void> {
    const dict = new Map<string, Tok>();
    while (lexer.pos < lexer.buf.length) {
      lexer.skipWs();
      if (lexer.buf[lexer.pos] === 0x2f) {
        const key = lexer.name();
        const value = lexer.next();
        if (value === null) return;
        dict.set(key, value);
        continue;
      }
      const tok = lexer.next();
      if (tok === null) return;
      if (tok.t === "op" && tok.v === "ID") break;
      if (tok.t === "op" && tok.v === "EI") return;
    }

    lexer.pos++; // single whitespace byte after ID
    const start = lexer.pos;

    // Scan for "EI" delimited by whitespace on both sides — the conventional terminator test.
    let end = -1;
    for (let i = start; i + 1 < lexer.buf.length; i++) {
      if (lexer.buf[i] !== 0x45 || lexer.buf[i + 1] !== 0x49) continue;
      const before = lexer.buf[i - 1];
      const after = lexer.buf[i + 2];
      if (!isWsByte(before)) continue;
      if (after !== undefined && !isWsByte(after) && !isDelimByte(after)) continue;
      end = i;
      break;
    }
    if (end < 0) {
      lexer.pos = lexer.buf.length;
      return;
    }
    const data = lexer.buf.subarray(start, end - 1 >= start ? end - 1 : start);
    lexer.pos = end + 2;

    const get = (...keys: string[]): Tok | undefined => {
      for (const k of keys) {
        const v = dict.get(k);
        if (v !== undefined) return v;
      }
      return undefined;
    };
    const numKey = (fallback: number, ...keys: string[]): number => {
      const v = get(...keys);
      return v?.t === "num" ? v.v : fallback;
    };

    const width = numKey(0, "Width", "W");
    const height = numKey(0, "Height", "H");
    if (width <= 0 || height <= 0) return;

    // Rebuild the inline dictionary as a regular stream dict and reuse the XObject path.
    const streamDict: PDict = { k: "dict", v: new Map<string, PVal>() };
    streamDict.v.set("Width", { k: "num", v: width });
    streamDict.v.set("Height", { k: "num", v: height });
    streamDict.v.set("BitsPerComponent", { k: "num", v: numKey(8, "BitsPerComponent", "BPC") });
    const mask = get("ImageMask", "IM");
    if (mask?.t === "op" && mask.v === "true")
      streamDict.v.set("ImageMask", { k: "bool", v: true });
    const filter = get("Filter", "F");
    if (filter?.t === "name") streamDict.v.set("Filter", { k: "name", v: filter.v });
    else if (filter?.t === "arr") {
      streamDict.v.set("Filter", {
        k: "arr",
        v: filter.v
          .filter((x): x is { t: "name"; v: string } => x.t === "name")
          .map((x) => ({ k: "name", v: x.v }) as PVal),
      });
    }
    const parms = get("DecodeParms", "DP");
    const parmsDict = (tok: Tok | undefined): PVal => {
      const out: PDict = { k: "dict", v: new Map() };
      if (tok?.t === "dict")
        for (const [key, v] of tok.v) {
          if (v.t === "num") out.v.set(key, { k: "num", v: v.v });
          // The switches of CCITT fax data (/BlackIs1, /EncodedByteAlign …).
          else if (v.t === "op" && (v.v === "true" || v.v === "false"))
            out.v.set(key, { k: "bool", v: v.v === "true" });
        }
      return out;
    };
    if (parms?.t === "dict") streamDict.v.set("DecodeParms", parmsDict(parms));
    else if (parms?.t === "arr")
      streamDict.v.set("DecodeParms", { k: "arr", v: parms.v.map(parmsDict) });
    const cs = get("ColorSpace", "CS");
    if (cs?.t === "name") {
      const expand: Record<string, string> = {
        G: "DeviceGray",
        RGB: "DeviceRGB",
        CMYK: "DeviceCMYK",
        I: "Indexed",
      };
      streamDict.v.set("ColorSpace", { k: "name", v: expand[cs.v] ?? cs.v });
    }

    if (this.options.images === false) return;
    const stream: PStream = { k: "stream", d: streamDict, raw: new Uint8Array(data) };
    const image = await this.decodeImage(stream, resources, gs.fill, false);
    if (image) this.emit({ t: "image", m: gs.ctm, alpha: gs.fillAlpha, image });
  }
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

/** Parses a PDF once; the returned document is passed back to `renderPage` for each page. */
export async function openPdf(
  data: Uint8Array,
  inflate: PdfInflate,
  decrypt?: DecryptOptions,
): Promise<PdfOpenResult> {
  if (!data || data.length === 0)
    return { ok: false, error: "empty file", doc: null, pageCount: 0 };
  try {
    const { doc, error } = await parseDocument(data, inflate, decrypt);
    if (!doc)
      return { ok: false, error: error ?? "could not read this PDF", doc: null, pageCount: 0 };
    return { ok: true, doc, pageCount: doc.pages.length };
  } catch {
    return { ok: false, error: "could not read this PDF", doc: null, pageCount: 0 };
  }
}

function pageBox(entry: PageEntry, objects: Map<number, PVal>): [number, number, number, number] {
  const resolve = (v: PVal | undefined): PVal | undefined =>
    v?.k === "ref" ? objects.get(v.n) : v;
  const raw = resolve(entry.dict.v.get("MediaBox") ?? entry.inherited.get("MediaBox"));
  if (raw?.k === "arr" && raw.v.length === 4) {
    const nums = raw.v.map((x) => {
      const r = resolve(x);
      return r?.k === "num" ? r.v : 0;
    });
    const x0 = Math.min(nums[0], nums[2]);
    const y0 = Math.min(nums[1], nums[3]);
    const x1 = Math.max(nums[0], nums[2]);
    const y1 = Math.max(nums[1], nums[3]);
    if (x1 - x0 > 1 && y1 - y0 > 1) return [x0, y0, x1, y1];
  }
  return [0, 0, 612, 792];
}

/** Builds the display list for one page. Index is 0-based. */
export async function renderPage(
  doc: PdfDocument,
  index: number,
  inflate: PdfInflate,
  options: RenderOptions = {},
): Promise<RenderedPage | null> {
  const entry = doc.pages[index];
  if (!entry) return null;

  const viewBox = pageBox(entry, doc.objects);
  const rotate = pageRotation(entry);

  const renderer = new PageRenderer(doc, inflate, options);
  renderer.pageArea = (viewBox[2] - viewBox[0]) * (viewBox[3] - viewBox[1]);
  const resources =
    dictOf(
      entry.dict.v.get("Resources")?.k === "ref"
        ? doc.objects.get((entry.dict.v.get("Resources") as Extract<PVal, { k: "ref" }>).n)
        : entry.dict.v.get("Resources"),
    ) ??
    dictOf(
      entry.inherited.get("Resources")?.k === "ref"
        ? doc.objects.get((entry.inherited.get("Resources") as Extract<PVal, { k: "ref" }>).n)
        : entry.inherited.get("Resources"),
    );

  const initial: GState = {
    ctm: IDENTITY,
    fill: "rgb(0,0,0)",
    stroke: "rgb(0,0,0)",
    fillCs: CS_GRAY,
    strokeCs: CS_GRAY,
    fillAlpha: 1,
    strokeAlpha: 1,
    lineWidth: 1,
    lineCap: 0,
    lineJoin: 0,
    dash: [],
    dashPhase: 0,
    font: null,
    fontSize: 0,
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    leading: 0,
    rise: 0,
    renderMode: 0,
  };

  try {
    const { bytes: content, lost } = await pageContent(entry, doc.objects, inflate);
    renderer.lostParts += lost;
    if (content.length > 0) await renderer.run(content, resources, initial, 0);
  } catch {
    /* a broken page yields whatever was drawn before the failure */
  }

  return {
    index,
    viewBox,
    rotate,
    ops: renderer.ops,
    blank: renderer.ops.every((op) => op.t === "save" || op.t === "restore" || op.t === "clip"),
    lostParts: renderer.lostParts,
    ...(options.text
      ? {
          lostGlyphs: renderer.lostGlyphs,
          lostBy: [...renderer.lostBy.values()].sort((a, b) => b.glyphs - a.glyphs),
          symbolGlyphs: renderer.symbolGlyphs,
          skippedImages: renderer.skippedImages,
          partialImages: renderer.partialImages,
        }
      : {}),
  };
}

/** Zero-padded page file name, e.g. `report-page-03.jpg`. */
export function pageFileName(
  base: string,
  index: number,
  total: number,
  extension: string,
): string {
  const digits = String(total).length;
  return `${base}-page-${String(index + 1).padStart(digits, "0")}.${extension}`;
}
