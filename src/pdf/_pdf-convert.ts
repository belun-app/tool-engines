/**
 * Layout-aware PDF → .docx conversion: reads pages, encodes pictures, lays out, writes.
 * The public entry point is re-exported by pdf-to-word.ts.
 */

import { crc32 } from "../_zip.js";
import { type Media, writeDocx } from "./_docx.js";
import { foldSharedForms, readsAsArabic } from "./_pdf-arabic.js";
import {
  type Block,
  type DocumentBlocks,
  type LayoutOptions,
  type LayoutTrace,
  type Paragraph,
  blankParagraph,
  blockText,
  layoutDocument,
} from "./_pdf-blocks.js";
import { glyphInkOf } from "./_pdf-font-ink.js";
import { isFrontPage } from "./_pdf-front.js";
import { boxOf } from "./_pdf-geom.js";
import {
  PASSWORD_REQUIRED,
  type PVal,
  type PdfDocument,
  type PdfInflate,
  UNSUPPORTED_ENCRYPTION,
  WRONG_PASSWORD,
  dictOf,
  nameOf,
  parsePageRanges,
} from "./_pdf-lib.js";
import { forgetFormulas } from "./_pdf-math.js";
import { type OcrPage, ocrContent, ocrSizes } from "./_pdf-ocr.js";
import {
  type LinkArea,
  type PageContent,
  type Picture,
  analyzePage,
  scansUnderOcr,
  textFrame,
} from "./_pdf-page.js";
import { destinationPages, readOutline, readTags } from "./_pdf-tags.js";
import { texEncoding, texNames } from "./_tex-encodings.js";
import {
  ImageMemo,
  type ImageSource,
  type LostGlyphs,
  type OneBitRows,
  type PathCmd,
  type RenderOp,
  type RenderOptions,
  type RenderedPage,
  openPdf,
  pageViewport,
  renderPage,
  resolveImages,
} from "./pdf-to-jpg.js";

/**
 * `password`: the PDF needs a password and none was given; `wrong-password`: the one given does
 * not open it; `encrypted`: an encryption this reader lacks; `range`: the page list is not valid;
 * `no-text`: nothing that can be put into a document was found on the selected pages.
 */
export type ConvertError =
  | "empty"
  | "not-pdf"
  | "corrupt"
  | "password"
  | "wrong-password"
  | "encrypted"
  | "no-pages"
  | "range"
  | "no-text"
  | "unreadable";

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** A rectangle on the upright page, in points from the top left. */
export interface PageBoxArea {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ConvertOptions {
  password?: string;
  /** "1-3, 5"; empty for every page. */
  pages?: string;
  /** `layout` keeps fonts, sizes, tables and pictures; `plain` keeps paragraphs and lists only. */
  mode?: "layout" | "plain";
  images?: boolean;
  /** Repeating headers, footers and page numbers: real Word ones, body text, or dropped. */
  running?: "word" | "text" | "remove";
  /**
   * Numbers printed beside the lines (bills, court papers): left out, the text flowing as
   * paragraphs (`drop`, the default), or the lines kept as printed and numbered by Word (`keep`).
   * `keep` holds only where Word's count is the PDF's: every page numbered from its first value
   * or on from the page before, every line counted; elsewhere the numbers are dropped and
   * `stats.lineNumbers.kept` is false. `text` looks for none: every number stays in the text where
   * it is printed, and `stats.lineNumbers` is null.
   */
  lines?: "drop" | "keep" | "text";
  /** New Word page after every PDF page, only where the text stops short, or nowhere. */
  pageBreaks?: "auto" | "all" | "none";
  /** Join words split by a hyphen at the end of a line. */
  dehyphenate?: boolean;
  /**
   * Internal, for tests and the benchmark scripts (not offered by the npm package): formulas the
   * reader parsed as Word equations (`word`, the default; formulas are always written so), or as
   * their linear text (`text`: `(a)/(b)`, `x^2`, `√(a)`). Plain mode writes text.
   */
  equations?: "word" | "text";
  /**
   * Internal, for tests and the benchmark scripts (not offered by the npm package): an
   * equation's number as Word's own (`hash`: an equation array with `#`, the default) or after a
   * right tab, the formula inline (`tabs`).
   */
  equationNumbers?: "hash" | "tabs";
  /** Recognised scanned pages by 1-based number: the lines with their places, or only text. */
  ocr?: Map<number, OcrPage | string>;
  creator?: string;
  application?: string;
  title?: string;
  /** zlib and raw DEFLATE compressors; without them parts and pictures are stored unpacked. */
  deflate?: (data: Uint8Array) => Promise<Uint8Array>;
  deflateRaw?: (data: Uint8Array) => Promise<Uint8Array>;
  /** Decodes a JPEG, needed only for pictures with transparency. */
  decodeJpeg?: (bytes: Uint8Array) => Promise<RgbaImage | null>;
  /** Draws parts of a page: vector charts, and whole pages that are scans. */
  rasterize?: (
    page: RenderedPage,
    boxes: PageBoxArea[],
  ) => Promise<Array<{ bytes: Uint8Array; ext: "png" | "jpeg" } | null>>;
  onPage?: (done: number, total: number) => void | Promise<void>;
  /**
   * Internal, for tests and the layout dump script (not offered by the npm
   * package): called once the layout is done with what each stage found (see _pdf-debug.ts).
   */
  debug?: (internals: ConvertInternals) => void;
  /**
   * Internal, for the table census of the dev-corpus script (not offered by
   * the npm package): debug fields of the layout (`LayoutOptions.tableTags`, `artifacts`).
   */
  debugLayout?: Pick<LayoutOptions, "tableTags" | "artifacts">;
  /**
   * Internal, for tests (not offered by the npm package): the bytes of drawing data kept from the
   * first rendering for the figures (KEEP_OPS_BYTES by default).
   */
  keepBytes?: number;
}

/** What the reader found, before the .docx is written. */
export interface ConvertInternals {
  /** The pages as read, OCR applied. */
  pages: PageContent[];
  doc: DocumentBlocks;
  trace: LayoutTrace;
  /** The glyphs with no character, by font and reason (`ConvertStats.lostBy`). */
  lostBy?: LostGlyphs[];
}

/** What was found, for the report next to the download button. */
export interface ConvertStats {
  /** Pages in the PDF and pages converted. */
  totalPages: number;
  pages: number;
  words: number;
  headings: number;
  footnotes: number;
  /** 1-based numbers of pages whose notes had no mark in the text and stayed in it. */
  looseNotes: number[];
  lists: number;
  tables: number;
  images: number;
  drawings: number;
  links: number;
  columns: number;
  header: boolean;
  footer: boolean;
  /** 1-based numbers of pages with no text layer, OCR'd or not. */
  scanned: number[];
  /** Scanned pages whose text came from `ocr`. */
  recognized: number[];
  /** Glyphs with no character code behind them: those letters are missing. */
  lostGlyphs: number;
  /**
   * Those glyphs by font and reason (`LostReason`, _pdf-font-decode.ts), largest count first;
   * the counts add up to `lostGlyphs`.
   */
  lostBy: LostGlyphs[];
  /**
   * Characters left out because they lie wholly outside the clip path, as a viewer hides them
   * (a page drawn again under a band of it, labels past a chart's plot). `missingPercent` does
   * not count them: they are not part of the text read.
   */
  clippedGlyphs: number;
  /**
   * 1-based numbers of pages where the clip path would have left out every character: their
   * text is written whole, though a viewer may show none or part of it.
   */
  unclippedPages: number[];
  /**
   * Glyphs of symbol and icon fonts (Wingdings, FontAwesome) that no character names, written at
   * the private-use value their font draws them at, in that font by name: shown where Word has
   * the font, else as empty boxes. Not in `lostGlyphs`; a symbol font Word cannot be given by name
   * loses its glyphs there instead.
   */
  symbolGlyphs: number;
  /**
   * Pictures in a compression this reader cannot decode, or whose data is broken or holds under
   * half their rows (`PARTIAL_MIN_ROWS`).
   */
  skippedImages: number;
  /**
   * Pictures written from damaged data, part of them missing: rows past the end of a stream cut
   * short, or a JPEG 2000 picture whose decoding stopped.
   */
  partialImages: number;
  /**
   * Pictures left out because they only paint again text that is written as text: the masks a
   * word processor draws over the entries of a contents list.
   */
  omittedImages: number;
  /** Words inside charts and drawings: they are part of the pictures, not text. */
  drawnWords: number;
  /** Percent of the text that went into the Word header and footer. */
  movedPercent: number;
  /** Repeating lines that are nowhere in the document, each wording once. */
  dropped: string[];
  /** 1-based numbers of pages with diagonal or margin text, which is left out. */
  edgePages: number[];
  /** Percent of the text read that is in neither the document nor the lines above. */
  missingPercent: number;
  /** 1-based numbers of pages with content in a damaged stream: part of them is missing. */
  unreadable: number[];
  /**
   * Numbers printed beside the lines (bills, court papers), left out of the text: the 1-based
   * pages that had them, how they count (Word's `restart` and `countBy`, null when neither every
   * page starts afresh nor each goes on from the one before), and whether they are pleading
   * paper's, printed whatever the text (`furniture`). Null for none.
   */
  lineNumbers: {
    pages: number[];
    restart: "newPage" | "continuous" | null;
    countBy: number;
    furniture: boolean;
    /** The lines were kept and Word numbers them (`lines: "keep"`). */
    kept: boolean;
    /** The numbers that left the text, on all the pages. */
    labels: number;
    /** 1-based pages whose numbers stay in the text: their column failed the document's tests. */
    failed: number[];
  } | null;
}

export interface ConvertResult {
  ok: boolean;
  error: ConvertError | null;
  docx: Uint8Array;
  stats: ConvertStats;
  /** Plain text of the document, for a preview. */
  text: string;
}

function errorCode(message: string | undefined): ConvertError {
  if (message === PASSWORD_REQUIRED) return "password";
  if (message === WRONG_PASSWORD) return "wrong-password";
  if (message === UNSUPPORTED_ENCRYPTION) return "encrypted";
  const m = (message ?? "").toLowerCase();
  if (m === "empty file") return "empty";
  if (m.startsWith("not a pdf")) return "not-pdf";
  if (m.startsWith("no pdf objects")) return "corrupt";
  if (m.startsWith("password")) return "encrypted";
  if (m.startsWith("no pages")) return "no-pages";
  return "unreadable";
}

/** Adds a page's lost glyphs of one font and reason to the document's, largest count first. */
function addLost(all: LostGlyphs[], lost: LostGlyphs): void {
  const same = all.find((x) => x.font === lost.font && x.reason === lost.reason);
  if (same) same.glyphs += lost.glyphs;
  else all.push({ ...lost });
  all.sort((a, b) => b.glyphs - a.glyphs);
}

function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}

/* ---------------- links ---------------- */

/** Keeps an already percent-encoded URL from being encoded a second time. */
function safeUrl(url: string): string {
  try {
    return encodeURI(decodeURI(url));
  } catch {
    return encodeURI(url.replace(/%/g, "%25"));
  }
}

/**
 * Links of a page, as rectangles on the upright page: web and mail links with their address, and
 * links inside the document (`GoTo`, `/Dest`, named destinations) with the page they lead to
 * (`destination`, read once a document; `destinationPages`).
 */
export function pageLinks(
  doc: PdfDocument,
  index: number,
  page: RenderedPage,
  destination: () => (dest: PVal | undefined) => number = () => () => -1,
): LinkArea[] {
  const resolve = (v: PVal | undefined): PVal | undefined =>
    v?.k === "ref" ? doc.objects.get(v.n) : v;
  const annots = resolve(doc.pages[index].dict.v.get("Annots"));
  if (annots?.k !== "arr") return [];
  const m = pageViewport(page, 1).transform;
  const out: LinkArea[] = [];
  for (const item of annots.v.slice(0, 2000)) {
    const a = dictOf(resolve(item));
    if (nameOf(a, "Subtype") !== "Link") continue;
    const action = dictOf(resolve(a?.v.get("A")));
    const uri = resolve(action?.v.get("URI"));
    const rect = resolve(a?.v.get("Rect"));
    if (rect?.k !== "arr" || rect.v.length !== 4) continue;
    let url = "";
    let to: { page: number } | undefined;
    if (uri?.k === "str") {
      for (const byte of uri.v) url += String.fromCharCode(byte);
      url = url.trim();
      // Word refuses a file with a mail link that has no address ("mailto:no email").
      if (!/^(https?:|mailto:[^\s@]+@[^\s@]|ftp:|tel:)/i.test(url)) continue;
    } else {
      const dest = action
        ? nameOf(action, "S") === "GoTo"
          ? action.v.get("D")
          : undefined
        : a?.v.get("Dest");
      const target = dest ? destination()(dest) : -1;
      if (target < 0) continue;
      to = { page: target };
    }
    const n = rect.v.map((x) => {
      const r = resolve(x);
      return r?.k === "num" ? r.v : 0;
    });
    const ax = m[0] * n[0] + m[2] * n[1] + m[4];
    const ay = m[1] * n[0] + m[3] * n[1] + m[5];
    const bx = m[0] * n[2] + m[2] * n[3] + m[4];
    const by = m[1] * n[2] + m[3] * n[3] + m[5];
    out.push({
      url: to ? "" : safeUrl(url),
      ...(to ? { to } : {}),
      x0: Math.min(ax, bx),
      x1: Math.max(ax, bx),
      y0: Math.min(ay, by),
      y1: Math.max(ay, by),
    });
  }
  return out;
}

/* ---------------- pictures ---------------- */

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  let i = 0;
  while (i < data.length) {
    const end = Math.min(data.length, i + 3800);
    for (; i < end; i++) {
      a += data[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** A zlib stream of stored blocks, for platforms without a compressor. */
function storedZlib(data: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let at = 2;
  for (let i = 0; i < blocks; i++) {
    const part = data.subarray(i * 65535, (i + 1) * 65535);
    out[at++] = i === blocks - 1 ? 1 : 0;
    out[at++] = part.length & 0xff;
    out[at++] = part.length >> 8;
    out[at++] = ~part.length & 0xff;
    out[at++] = (~part.length >> 8) & 0xff;
    out.set(part, at);
    at += part.length;
  }
  new DataView(out.buffer).setUint32(at, adler32(data));
  return out;
}

/** Filters rows of one bit a pixel (a filter byte, then the row) with "Up", in place. */
function upFilterOneBit(raw: Uint8Array, row: number, height: number): Uint8Array {
  // From the last row back, while the row above is still unfiltered.
  for (let y = height - 1; y > 0; y--) {
    const start = y * (row + 1);
    raw[start] = 2;
    for (let i = 1; i <= row; i++)
      raw[start + i] = (raw[start + i] - raw[start - row - 1 + i]) & 0xff;
  }
  return raw;
}

/** Rows of one bit a pixel (1 white), "Up" filtered, from black-and-white RGBA pixels. */
function bilevelRows(width: number, height: number, data: RgbaImage["data"]): Uint8Array {
  const row = (width + 7) >> 3;
  const raw = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (row + 1);
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4] === 255) raw[start + 1 + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return upFilterOneBit(raw, row, height);
}

/** The same rows as `bilevelRows` gives for the pixels of `bits`, from the packed samples. */
function oneBitRows(width: number, height: number, bits: OneBitRows): Uint8Array {
  const row = (width + 7) >> 3;
  const raw = new Uint8Array((row + 1) * height);
  const flip = bits.white === 1 ? 0 : 0xff;
  const tail = width & 7 ? 0xff00 >> (width & 7) : 0xff;
  for (let y = 0; y < height; y++) {
    const start = y * (row + 1) + 1;
    const from = y * bits.rowBytes;
    for (let i = 0; i < row; i++) raw[start + i] = (bits.rows[from + i] ?? 0) ^ flip;
    raw[start + row - 1] &= tail;
  }
  return upFilterOneBit(raw, row, height);
}

/** A PNG file of filtered rows: bit depth and colour type as IHDR has them. */
async function pngFile(
  width: number,
  height: number,
  depth: number,
  colourType: number,
  raw: Uint8Array,
  deflate?: (data: Uint8Array) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const idat = deflate ? await deflate(raw) : storedZlib(raw);
  // The file is written in one array: the compressed rows are copied once.
  const out = new Uint8Array(8 + 25 + 12 + idat.length + 12);
  const view = new DataView(out.buffer);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8;
  const chunk = (type: string, length: number, body: (start: number) => void): void => {
    view.setUint32(at, length);
    for (let i = 0; i < 4; i++) out[at + 4 + i] = type.charCodeAt(i);
    body(at + 8);
    view.setUint32(at + 8 + length, crc32(out.subarray(at + 4, at + 8 + length)));
    at += 12 + length;
  };
  chunk("IHDR", 13, (start) => {
    view.setUint32(start, width);
    view.setUint32(start + 4, height);
    out[start + 8] = depth;
    out[start + 9] = colourType;
  });
  chunk("IDAT", idat.length, (start) => out.set(idat, start));
  chunk("IEND", 0, () => {});
  return out;
}

/**
 * Encodes RGBA pixels as PNG: one bit a pixel, grey, RGB or RGBA, whichever the pixels need. One
 * bit when every pixel is opaque black or white, as a fax or a one-bit scan: a sixteenth of the
 * raw size of grey.
 */
export async function encodePng(
  image: RgbaImage,
  deflate?: (data: Uint8Array) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const { width, height, data } = image;
  let opaque = true;
  let grey = true;
  let bilevel = true;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (data[i + 3] !== 255) opaque = false;
    if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) grey = false;
    if (data[i] !== 0 && data[i] !== 255) bilevel = false;
    if (!opaque && !grey) break;
  }
  if (bilevel && opaque && grey)
    return pngFile(width, height, 1, 0, bilevelRows(width, height, data), deflate);
  const channels = opaque ? (grey ? 1 : 3) : 4;
  const row = width * channels;
  const raw = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (row + 1);
    raw[start] = y === 0 ? 0 : 2; // "Up" predicts well on scans, screenshots and charts
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++) {
        const v = data[(y * width + x) * 4 + c];
        const up = y === 0 ? 0 : data[((y - 1) * width + x) * 4 + c];
        raw[start + 1 + x * channels + c] = (v - up) & 0xff;
      }
    }
  }
  return pngFile(width, height, 8, opaque ? (grey ? 0 : 2) : 6, raw, deflate);
}

/** The JPEG quality (IJG scale) photographs decoded to pixels are written in (`isPhoto`). */
export const JPEG_QUALITY = 90;

/**
 * What makes decoded pixels a photograph, written as JPEG rather than PNG: at least `minPixels`
 * pixels and at most `maxSide` a side (the most a JPEG holds), every one opaque, more colours than `maxColours` (more than a palette holds) or, when
 * every pixel is grey, more levels than `maxGreys`, and fewer than `maxFlat` of the pixels equal
 * to the pixel on their left or the one above them. On the pictures of our test set and of the 16
 * wild documents with JPEG 2000 pictures, photographs and scanned photographs have at most 0.58
 * of such pixels; drawings, charts, logos, maps on a white ground and colour scales at least 0.73.
 */
export const PHOTO_RULE = {
  minPixels: 4096,
  maxSide: 65535,
  maxColours: 256,
  maxGreys: 128,
  maxFlat: 0.65,
};

/** Whether RGBA pixels look like a photograph (`PHOTO_RULE`). */
export function isPhoto(image: RgbaImage): boolean {
  const { width, height, data } = image;
  if (width * height < PHOTO_RULE.minPixels || width < 2 || height < 2) return false;
  if (width > PHOTO_RULE.maxSide || height > PHOTO_RULE.maxSide) return false;
  const pixels = data.byteOffset % 4 === 0 ? data : data.slice(0, width * height * 4);
  const words = new Uint32Array(pixels.buffer, pixels.byteOffset, width * height);
  const colours = new Set<number>();
  let grey = true;
  let flat = 0;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const v = words[i];
      // A pixel equal to one already read needs no other test.
      if ((x > 0 && v === words[i - 1]) || (y > 0 && v === words[i - width])) {
        if (x > 0 && y > 0) flat++;
        continue;
      }
      const at = i * 4;
      if (data[at + 3] !== 255) return false;
      if (data[at] !== data[at + 1] || data[at] !== data[at + 2]) grey = false;
      if (colours.size <= PHOTO_RULE.maxColours) colours.add(v);
    }
  }
  const many = colours.size > (grey ? PHOTO_RULE.maxGreys : PHOTO_RULE.maxColours);
  return many && flat < PHOTO_RULE.maxFlat * (width - 1) * (height - 1);
}

async function encodePicture(source: ImageSource, options: ConvertOptions): Promise<Media | null> {
  if (source.kind === "jpeg") {
    // A mask that hides nothing leaves the JPEG as it is.
    const hides = source.alpha?.data.some((v) => v !== 255) ?? false;
    const rgba = hides && options.decodeJpeg ? await options.decodeJpeg(source.bytes) : null;
    if (!rgba || !source.alpha) return { bytes: source.bytes, ext: "jpeg" };
    const a = source.alpha;
    const data = new Uint8Array(rgba.data);
    for (let y = 0; y < rgba.height; y++) {
      const ay = Math.min(a.height - 1, Math.floor((y * a.height) / rgba.height));
      for (let x = 0; x < rgba.width; x++) {
        const ax = Math.min(a.width - 1, Math.floor((x * a.width) / rgba.width));
        data[(y * rgba.width + x) * 4 + 3] = a.data[ay * a.width + ax];
      }
    }
    return { bytes: await encodePng({ ...rgba, data }, options.deflate), ext: "png" };
  }
  // A one-bit image goes from its packed rows to a one-bit PNG, its RGBA pixels never made.
  if (source.kind === "rgba" && source.oneBit) {
    const rows = oneBitRows(source.width, source.height, source.oneBit);
    return {
      bytes: await pngFile(source.width, source.height, 1, 0, rows, options.deflate),
      ext: "png",
    };
  }
  if (source.kind === "rgba") {
    if (isPhoto(source)) {
      const { encodeJpeg } = await import("./_jpeg-encoder.js");
      return { bytes: encodeJpeg(source, JPEG_QUALITY), ext: "jpeg" };
    }
    return { bytes: await encodePng(source, options.deflate), ext: "png" };
  }
  const m = source.color.match(/(\d+)\D+(\d+)\D+(\d+)/);
  const rgb = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  const data = new Uint8Array(source.width * source.height * 4);
  for (let i = 0; i < source.bits.length; i++) {
    data.set(rgb, i * 4);
    data[i * 4 + 3] = source.bits[i] ? 255 : 0;
  }
  const image = { width: source.width, height: source.height, data };
  return { bytes: await encodePng(image, options.deflate), ext: "png" };
}

/** The font most of the text is set in. */
function commonFont(pages: PageContent[]): string | null {
  const counts = new Map<string, number>();
  for (const p of pages)
    for (const r of p.rows)
      for (const w of r.words) {
        const f = w.glyphs[0].style.font;
        counts.set(f, (counts.get(f) ?? 0) + w.text.length);
      }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** The whole page as one picture, for pages that are a scan or text turned into curves. */
function pagePicture(page: PageContent): Picture {
  return {
    x0: 0,
    y0: 0,
    x1: page.width,
    y1: page.height,
    source: null,
    ref: null,
    rotate: 0,
    flip: false,
    crop: null,
    behind: false,
    vector: true,
  };
}

/* ---------------- figures ---------------- */

/**
 * The pictures of `blocks` at any depth (columns, table cells, the lines of a paragraph), with no
 * file yet, by page.
 */
function undrawn(blocks: Block[], media: Map<Picture, Media>, out: Map<number, Picture[]>): void {
  for (const b of blocks) {
    const images =
      b.t === "image"
        ? [b]
        : b.t === "p"
          ? b.runs.flatMap((r) => (r.t === "picture" ? [r.image] : []))
          : [];
    for (const image of images)
      if (image.picture.vector && !media.has(image.picture)) {
        const list = out.get(image.page) ?? [];
        if (!list.includes(image.picture)) list.push(image.picture);
        out.set(image.page, list);
      }
    if (b.t === "columns") for (const c of b.cols) undrawn(c, media, out);
    else if (b.t === "table")
      for (const row of b.rows) for (const c of row.cells) undrawn(c.blocks, media, out);
  }
}

/**
 * The drawing data of a page with a drawing among its figure seeds is kept from its first
 * rendering for the figures drawn after the layout while the data kept stays under this many
 * bytes (`KeptPages`); a page beyond it, and every page after the first that does not fit, is
 * rendered again. The output is the same either way: the budget only trades memory for time.
 */
export const KEEP_OPS_BYTES = 64 * 2 ** 20;

/**
 * Heap bytes of a kept page per op and per glyph, its typed arrays (packed paths, images) apart
 * (measured on the pages the dev corpus draws figures on).
 */
export const OP_BYTES = { op: 500, glyph: 140 };

/** The commands of a path as typed arrays: a code a command, its points in a row. */
interface PackedPath {
  codes: Uint8Array;
  points: Float64Array;
}

const PATH_CODES = ["m", "l", "b", "h"] as const;
const PATH_POINTS = { m: 2, l: 2, b: 6, h: 0 } as const;

function packPath(path: readonly PathCmd[]): PackedPath {
  let n = 0;
  for (const cmd of path) n += PATH_POINTS[cmd.c];
  const codes = new Uint8Array(path.length);
  const points = new Float64Array(n);
  let k = 0;
  for (const [i, cmd] of path.entries()) {
    codes[i] = PATH_CODES.indexOf(cmd.c);
    if (cmd.c !== "h") for (const v of cmd.p) points[k++] = v;
  }
  return { codes, points };
}

function unpackPath({ codes, points }: PackedPath): PathCmd[] {
  const out: PathCmd[] = [];
  let k = 0;
  for (const code of codes) {
    const c = PATH_CODES[code];
    if (c === "h") out.push({ c });
    else if (c === "b") {
      out.push({
        c,
        p: [...points.subarray(k, k + 6)] as [number, number, number, number, number, number],
      });
      k += 6;
    } else {
      out.push({ c, p: [points[k], points[k + 1]] });
      k += 2;
    }
  }
  return out;
}

/**
 * The first rendering of a page kept for its figures: its ops as drawn (invisible text left out),
 * the commands of each path packed into typed arrays (a third of the memory of the objects on
 * arxiv-2611.16444), and its estimated size.
 */
interface KeptPage {
  page: RenderedPage;
  paths: Map<number, PackedPath>;
  bytes: number;
}

/** The bytes of an image's typed arrays. */
const imageBytes = (s: ImageSource) =>
  s.kind === "jpeg"
    ? s.bytes.byteLength + (s.alpha?.data.byteLength ?? 0)
    : s.kind === "rgba"
      ? (s.oneBit?.rows.byteLength ?? s.data.byteLength)
      : s.bits.byteLength;

const NO_PATH: PathCmd[] = [];

/** A rendered page kept for its figures, with the memory it is estimated to hold (`OP_BYTES`). */
export function keepPage(rendered: RenderedPage): KeptPage {
  const paths = new Map<number, PackedPath>();
  let bytes = 0;
  const ops = shownPage(rendered).ops.map((op, i): RenderOp => {
    bytes += OP_BYTES.op;
    if (op.t === "text") bytes += OP_BYTES.glyph * op.glyphs.length;
    else if (op.t === "image") bytes += imageBytes(op.image);
    if (op.t !== "fill" && op.t !== "stroke" && op.t !== "clip") return op;
    const packed = packPath(op.path);
    bytes += packed.codes.byteLength + packed.points.byteLength;
    paths.set(i, packed);
    return { ...op, path: NO_PATH };
  });
  return { page: { ...rendered, ops }, paths, bytes };
}

/** The page of `kept` as the rasteriser takes it: its paths unpacked. */
export const keptOps = (kept: KeptPage): RenderedPage => ({
  ...kept.page,
  ops: kept.page.ops.map((op, i) => {
    const packed = kept.paths.get(i);
    return packed && (op.t === "fill" || op.t === "stroke" || op.t === "clip")
      ? { ...op, path: unpackPath(packed) }
      : op;
  }),
});

/** The ops of a rendered page as they are drawn: invisible text left out. */
export const shownPage = (rendered: RenderedPage): RenderedPage => ({
  ...rendered,
  ops: rendered.ops.filter((op) => !(op.t === "text" && op.hidden)),
});

/**
 * The first renderings kept for the figures drawn after the layout, under a budget of bytes
 * (KEEP_OPS_BYTES; one that is not a number of bytes, NaN or negative, keeps none). Only a page
 * with a drawing among its pictures is kept: a page of raster pictures alone (a logo, a slide's
 * background on every page) would spend the budget on pages with no figure to draw. A figure of
 * raster pictures is drawn after the layout too (several panels, or one with its labels), and its
 * page is rendered again: 8 pages of 6 documents of the benchmark's sets, the most time on
 * nist-cswp29 (p1 and p4, 3 and 4 pictures: about 0.2 s of 1.7 s). Once a page does not fit, no
 * page after it is packed.
 */
export class KeptPages {
  private readonly pages = new Map<number, KeptPage>();
  private bytes = 0;
  private readonly budget: number;
  /** A page did not fit: the pages after it are not packed. */
  full = false;
  constructor(budget: number = KEEP_OPS_BYTES) {
    this.budget = budget >= 0 ? budget : 0;
  }

  /** Keeps a page whose pictures hold a drawing while it fits; whether it was kept. */
  offer(rendered: RenderedPage, pictures: readonly { vector: boolean }[]): boolean {
    if (this.full || !pictures.some((p) => p.vector)) return false;
    const page = keepPage(rendered);
    if (this.bytes + page.bytes > this.budget) {
      this.full = true;
      return false;
    }
    this.pages.set(rendered.index, page);
    this.bytes += page.bytes;
    return true;
  }

  /** The page kept at `index` as it is drawn, its data let go; undefined when it was not kept. */
  take(index: number): RenderedPage | undefined {
    const own = this.pages.get(index);
    if (!own) return undefined;
    this.pages.delete(index);
    this.bytes -= own.bytes;
    return keptOps(own);
  }

  /** Lets go of every page but those of `indices`. */
  keepOnly(indices: ReadonlySet<number>): void {
    for (const [index, own] of [...this.pages])
      if (!indices.has(index)) {
        this.pages.delete(index);
        this.bytes -= own.bytes;
      }
  }

  clear(): void {
    this.pages.clear();
    this.bytes = 0;
  }
}

/**
 * Draws the figures of the layout: a figure zone is drawn as one picture of its box,
 * known only once the layout has found the figure. A page is drawn from its first rendering when
 * that was kept (`kept`, dropped page by page as it is drawn), else rendered again. `tick` is
 * called after each page drawn.
 */
async function drawFigures(
  pdf: PdfDocument,
  inflate: PdfInflate,
  doc: DocumentBlocks,
  media: Map<Picture, Media>,
  rasterize: NonNullable<ConvertOptions["rasterize"]>,
  reading: RenderOptions,
  kept: KeptPages,
  tick: () => void | Promise<void>,
): Promise<void> {
  const byPage = new Map<number, Picture[]>();
  for (const page of doc.pages) undrawn(page.blocks, media, byPage);
  kept.keepOnly(new Set(byPage.keys()));
  // One page drawn: its rendering is let go when the call returns, before the next is rendered.
  const drawOne = async (index: number, pictures: Picture[]): Promise<void> => {
    let shown = kept.take(index);
    if (!shown) {
      const rendered = await renderPage(pdf, index, inflate, reading);
      if (!rendered) return;
      shown = shownPage(textFrame(rendered));
    }
    const packed = await rasterize(shown, pictures);
    for (const [k, p] of pictures.entries()) {
      const file = packed[k];
      if (file) media.set(p, file);
    }
    await tick();
  };
  for (const [index, pictures] of byPage) await drawOne(index, pictures);
}

/* ---------------- plain mode and statistics ---------------- */

const PLAIN_STYLE = {
  font: "Calibri",
  size: 11,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "" as const,
  link: "",
};

/** Drops tables and pictures for `plain`: table rows become lines with tabs. */
function plainBlocks(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.t === "p") out.push(b);
    else if (b.t === "columns") for (const c of b.cols) out.push(...plainBlocks(c));
    else if (b.t === "table") {
      for (const line of blockText(b).split("\n")) {
        const runs: Paragraph["runs"] = [];
        for (const [i, part] of line.split("\t").entries()) {
          if (i > 0) runs.push({ t: "tab" });
          if (part) runs.push({ t: "text", text: part, style: PLAIN_STYLE });
        }
        if (runs.length) out.push({ ...blankParagraph(), runs });
      }
    }
  }
  return out;
}

function collectStats(doc: DocumentBlocks, stats: ConvertStats): void {
  const links = new Set<string>();
  const walk = (blocks: Block[]) => {
    let inList = false;
    for (const b of blocks) {
      if (b.t === "p") {
        if (b.heading || b.title) stats.headings++;
        if (b.list && !inList) stats.lists++;
        inList = b.list !== null;
        for (const r of b.runs) {
          if (r.t === "text" && r.style.link) links.add(r.style.link);
          if (r.t === "picture" && r.image.picture.vector) stats.drawings++;
          else if (r.t === "picture") stats.images++;
        }
        continue;
      }
      inList = false;
      if (b.t === "table") {
        stats.tables++;
        for (const row of b.rows) for (const c of row.cells) walk(c.blocks);
      } else if (b.t === "image") {
        if (b.picture.vector) stats.drawings++;
        else stats.images++;
      } else {
        stats.columns++;
        for (const c of b.cols) walk(c);
      }
    }
  };
  for (const p of doc.pages) walk(p.blocks);
  for (const n of doc.notes)
    for (const p of n.blocks)
      for (const r of p.runs) if (r.t === "text" && r.style.link) links.add(r.style.link);
  stats.links = links.size;
  stats.footnotes = doc.notes.filter((n) => n.blocks.length > 0).length;
  stats.looseNotes = doc.looseNotes.map((i) => i + 1);
  stats.header = doc.header !== null || doc.evenHeader !== null;
  stats.footer = doc.footer !== null || doc.evenFooter !== null;
  stats.omittedImages = doc.omitted.length;
  const ln = doc.lineNumbers;
  stats.lineNumbers = ln && {
    pages: ln.pages.map((i) => i + 1),
    restart: ln.restart,
    countBy: ln.countBy,
    furniture: ln.furniture,
    kept: ln.kept,
    labels: ln.count,
    failed: ln.failed.map((i) => i + 1),
  };
}

/* ---------------- conversion ---------------- */

/**
 * Pages read on each side of every run of a page range, as evidence only: the running lines and
 * rules, the line numbers and the slugs of the pages converted are found over them too, so that a page converted alone loses its
 * header as the whole document does. Odd and even heads meet their like within two pages. 0
 * reads the range alone.
 */
export const RUN_NEIGHBOURS = 2;

/** The pages within RUN_NEIGHBOURS of `numbers` (1-based) that are not among them. */
export function neighbourPages(numbers: readonly number[], total: number): number[] {
  const own = new Set(numbers);
  const out = new Set<number>();
  for (const n of numbers)
    for (let d = 1; d <= RUN_NEIGHBOURS; d++)
      for (const m of [n - d, n + d]) if (m >= 1 && m <= total && !own.has(m)) out.add(m);
  return [...out].sort((a, b) => a - b);
}

/**
 * Converts a PDF to a .docx with its structure: paragraphs that reflow, headings, lists, tables,
 * columns, pictures, links, headers and footers. Never throws; a file that cannot be converted
 * comes back with `ok: false` and an error code.
 */
export async function convertPdf(
  data: Uint8Array,
  inflate: PdfInflate,
  options: ConvertOptions = {},
): Promise<ConvertResult> {
  const stats: ConvertStats = {
    totalPages: 0,
    pages: 0,
    words: 0,
    headings: 0,
    footnotes: 0,
    looseNotes: [],
    lists: 0,
    tables: 0,
    images: 0,
    drawings: 0,
    links: 0,
    columns: 0,
    header: false,
    footer: false,
    scanned: [],
    recognized: [],
    lostGlyphs: 0,
    lostBy: [],
    clippedGlyphs: 0,
    unclippedPages: [],
    symbolGlyphs: 0,
    skippedImages: 0,
    partialImages: 0,
    omittedImages: 0,
    drawnWords: 0,
    movedPercent: 0,
    dropped: [],
    edgePages: [],
    missingPercent: 0,
    unreadable: [],
    lineNumbers: null,
  };
  const fail = (error: ConvertError): ConvertResult => ({
    ok: false,
    error,
    docx: new Uint8Array(0),
    stats,
    text: "",
  });
  try {
    // The pages as read, the parsed file, its fonts and pictures live only while the document is
    // read and laid out: the .docx is written from the layout alone.
    const read = await readDocument(data, inflate, options, stats);
    if (typeof read === "string") return fail(read);
    const { doc, media } = read;
    const layout = options.mode !== "plain";
    if (!layout) doc.pages = doc.pages.map((p) => ({ ...p, blocks: plainBlocks(p.blocks) }));
    collectStats(doc, stats);
    const pageBreaks = options.pageBreaks ?? "auto";

    const notesOf = (from: number, to: number) =>
      doc.notes
        .filter((n) => n.blocks.length > 0 && n.page >= from && n.page <= to)
        .map((n) => `${n.mark} ${n.blocks.map(blockText).join("\n")}`);
    const text = doc.pages
      .map((p) =>
        [...p.blocks.map(blockText), ...notesOf(p.index, p.lastIndex)].filter(Boolean).join("\n"),
      )
      .join("\n\n")
      .trim();
    stats.words = countWords(text);
    const flat = (s: string) => s.replace(/\s+/g, "").toLowerCase();
    const inText = flat(text);
    stats.dropped = doc.dropped.filter((line) => !inText.includes(flat(line)));
    stats.edgePages = [...new Set([...stats.edgePages, ...doc.margin.map((i) => i + 1)])].sort(
      (a, b) => a - b,
    );
    if (doc.read > 0) {
      const percent = (n: number) => Math.round((100 * n) / doc.read);
      stats.movedPercent = percent(doc.moved);
      // Removing the lines is the user's choice, so the rest of the sum cannot be checked then.
      if (options.running !== "remove")
        stats.missingPercent = Math.max(
          0,
          percent(doc.read - inText.length - doc.moved - doc.repeats),
        );
    }
    if (stats.words === 0 && media.size === 0)
      return fail(stats.unreadable.length > 0 ? "unreadable" : "no-text");

    const docx = await writeDocx(doc, media, {
      creator: options.creator,
      application: options.application,
      title: options.title,
      pageBreaks,
      formatting: layout,
      equations: layout && options.equations !== "text",
      equationNumbers: options.equationNumbers ?? "hash",
      deflateRaw: options.deflateRaw,
    });
    return { ok: true, error: null, docx, stats, text };
  } catch {
    return fail("unreadable");
  } finally {
    forgetFormulas();
  }
}

/**
 * Reads the pages of a PDF, lays them out and draws their figures: the layout and the files of
 * its pictures, or the error that stops the conversion. Counts what it finds into `stats`.
 */
async function readDocument(
  data: Uint8Array,
  inflate: PdfInflate,
  options: ConvertOptions,
  stats: ConvertStats,
): Promise<{ doc: DocumentBlocks; media: Map<Picture, Media> } | ConvertError> {
  const opened = await openPdf(data, inflate, { password: options.password ?? "" });
  if (!opened.ok || !opened.doc) return errorCode(opened.error);
  const pdf = opened.doc;
  stats.totalPages = pdf.pages.length;
  let numbers = pdf.pages.map((_, i) => i + 1);
  if (options.pages?.trim()) {
    const parsed = parsePageRanges(options.pages, pdf.pages.length);
    if (!parsed.ok) return "range";
    numbers = parsed.pages;
  }
  stats.pages = numbers.length;

  const layout = options.mode !== "plain";
  const wantImages = layout && options.images !== false;
  // Drawings are the seeds of figure zones, drawn once the layout knows each figure's box
  // (`drawFigures`).
  const media = new Map<Picture, Media>();
  const byRef = new Map<number, Media>();
  const pages: PageContent[] = [];
  // How every page is read, the first time and when its figures are drawn: fonts are read
  // and pictures decoded once a document.
  const reading: RenderOptions = {
    text: true,
    builtinEncoding: texEncoding,
    builtinNames: texNames,
    glyphInk: glyphInkOf,
    fontCache: new Map(),
    imageMemo: new ImageMemo(),
  };
  // Damaged tags or bookmarks are no reason to refuse the file.
  const attempt = <T>(read: () => T, none: T): T => {
    try {
      return read();
    } catch {
      return none;
    }
  };
  const tags = attempt(() => readTags(pdf), null);
  // Where internal links lead, read on the first page that has one.
  let destinations: ((dest: PVal | undefined) => number) | null = null;
  const destination = () => {
    destinations ??= attempt(
      () => destinationPages(pdf),
      () => -1,
    );
    return destinations;
  };
  // The first rendering of the pages whose figures are drawn after the layout, under the budget.
  const kept = new KeptPages(options.keepBytes);

  // One page read. What it rendered, decoded pictures included, is let go when the call returns,
  // before the next page is rendered.
  const readOne = async (n: number): Promise<void> => {
    // Images are decoded in plain mode too: they tell a scan from a blank page. A scan whose
    // text layer is turned is read, and its figures drawn, in the frame of that text. The scan
    // under an OCR layer is left out of the page and is not decoded.
    const found = await renderPage(pdf, n - 1, inflate, { ...reading, deferScans: true });
    if (found?.ops.some((op) => op.t === "image" && op.decode)) {
      const hidden = found.ops.some((op) => op.t === "text" && op.hidden);
      const unused = hidden ? scansUnderOcr(textFrame(found), tags?.get(n - 1)) : new Set();
      await resolveImages(found, (image) => !unused.has(image));
    }
    const rendered = found && textFrame(found);
    if (rendered) {
      if (rendered.lostParts > 0) stats.unreadable.push(n);
      const page = analyzePage(rendered, {
        links: pageLinks(pdf, n - 1, rendered, destination),
        tags: tags?.get(n - 1),
        drawings: wantImages,
      });
      stats.lostGlyphs += page.lostGlyphs;
      for (const lost of rendered.lostBy ?? []) addLost(stats.lostBy, lost);
      for (const group of page.dropped)
        if (group.reason === "clipped")
          for (const id of group.ids) if (page.glyphs[id]?.c.trim()) stats.clippedGlyphs++;
      if (page.unclipped) stats.unclippedPages.push(n);
      stats.symbolGlyphs += rendered.symbolGlyphs ?? 0;
      stats.skippedImages += page.skippedImages;
      stats.partialImages += page.partialImages;
      stats.drawnWords += page.drawnWords;
      if (page.stamped) stats.edgePages.push(n);
      const given = options.ocr?.get(n);
      const ocr = typeof given === "string" ? given.trim() !== "" : (given?.lines.length ?? 0) > 0;
      if (page.scanned || (page.chars === 0 && page.skippedImages > 0)) {
        stats.scanned.push(n);
        if (ocr) {
          stats.recognized.push(n);
          page.scanned = true;
        }
      }
      if (!wantImages || ocr) {
        page.pictures = [];
        if (wantImages && given && typeof given !== "string")
          for (const p of given.pictures ?? []) {
            const picture: Picture = { ...pagePicture(page), ...boxOf(p), vector: false };
            page.pictures.push(picture);
            media.set(picture, { bytes: p.bytes, ext: p.ext });
          }
      } else if (page.scanned && page.pictures.length !== 1 && options.rasterize)
        page.pictures = [pagePicture(page)];

      // The seeds of figure zones (drawings and pictures) are drawn as their figures, after the
      // layout: the drawing data of their page is kept for that under the budget.
      const drawn = page.pictures.filter((p) => p.vector && page.scanned);
      // Drawn or kept for drawing, the page is drawn whole, its scan included.
      const drawing =
        options.rasterize && (drawn.length > 0 || page.pictures.some((p) => p.vector));
      if (drawing) {
        await resolveImages(rendered);
        if (rendered.lostParts > 0 && stats.unreadable.at(-1) !== n) stats.unreadable.push(n);
      }
      if (!page.scanned && wantImages && options.rasterize) kept.offer(rendered, page.pictures);
      if (drawn.length > 0 && options.rasterize) {
        const shown = shownPage(rendered);
        const packed = await options.rasterize(shown, drawn);
        for (const [k, p] of drawn.entries()) {
          const file = packed[k];
          if (file) media.set(p, file);
        }
      }
      for (const p of page.pictures) {
        if (p.vector || !p.source) continue;
        const known = p.ref !== null ? byRef.get(p.ref) : undefined;
        const encoded = known ?? (await encodePicture(p.source, options));
        p.source = null; // decoded pixels are large: only the packed file is kept
        if (!encoded) continue;
        media.set(p, encoded);
        if (p.ref !== null) byRef.set(p.ref, encoded);
      }
      page.pictures = page.pictures.filter((p) => media.has(p) || (p.vector && !page.scanned));
      pages.push(page);
    }
  };
  for (const [i, n] of numbers.entries()) {
    await readOne(n);
    if (options.onPage) await options.onPage(i + 1, numbers.length);
  }
  // Yeh and heh drawn with a glyph that Persian and Urdu fonts share with Arabic read as one
  // letter over the document.
  const arabic = readsAsArabic(pages);
  if (arabic) for (const page of pages) foldSharedForms(page);

  const ocrByIndex = new Map<number, string>();
  const read = new Map<number, OcrPage>();
  for (const [n, ocr] of options.ocr ?? []) {
    if (typeof ocr !== "string") read.set(n - 1, ocr);
    else if (ocr.trim()) ocrByIndex.set(n - 1, ocr);
  }
  if (read.size > 0) {
    const sizes = ocrSizes([...read.values()]);
    const font = commonFont(pages) ?? "Arial";
    for (const [i, page] of pages.entries()) {
      const ocr = read.get(page.index);
      if (!ocr || !page.scanned || ocr.lines.length === 0) continue;
      pages[i] = ocrContent(page, ocr, sizes, { font });
      stats.drawnWords += pages[i].drawnWords - page.drawnWords;
    }
  }
  // The pages around a range: their text and rules, no pictures, no links.
  const context: PageContent[] = [];
  if (numbers.length < pdf.pages.length)
    for (const n of neighbourPages(numbers, pdf.pages.length)) {
      const found = await renderPage(pdf, n - 1, inflate, { ...reading, images: false });
      const rendered = found && textFrame(found);
      if (!rendered) continue;
      const page = analyzePage(rendered, { tags: tags?.get(n - 1) });
      if (arabic) foldSharedForms(page);
      context.push(page);
    }
  const pageBreaks = options.pageBreaks ?? "auto";
  const trace: LayoutTrace | undefined = options.debug ? { pages: [], running: [] } : undefined;
  const doc = layoutDocument(pages, {
    joinPages: pageBreaks !== "all",
    running: options.running ?? "word",
    lines: options.lines ?? "drop",
    ...(context.length ? { context } : {}),
    pageCount: pdf.pages.length,
    dehyphenate: options.dehyphenate !== false,
    ocr: ocrByIndex,
    outline: attempt(() => readOutline(pdf), []),
    trace,
    drawFigures: wantImages && options.rasterize !== undefined,
    ...options.debugLayout,
  });
  // The pages drawn again report progress as done, so the caller can still repaint or stop.
  const total = numbers.length;
  if (wantImages && options.rasterize)
    await drawFigures(pdf, inflate, doc, media, options.rasterize, reading, kept, () =>
      options.onPage?.(total, total),
    );
  kept.clear();
  // The labels of figure zones are in their pictures, as the words inside drawings were.
  stats.drawnWords += doc.ledger.figureWords;
  if (options.debug && trace) {
    for (const t of trace.pages) {
      const page = pages.find((p) => p.index === t.index);
      const width = (page?.width ?? 0) - doc.margins.left - doc.margins.right;
      t.front = page ? isFrontPage(page, doc.body, width) : false;
    }
    options.debug({ pages, doc, trace, lostBy: stats.lostBy });
  }
  return { doc, media };
}
