/**
 * Layout-aware PDF → .docx conversion: reads pages, encodes pictures, lays out, writes.
 * The public entry point is re-exported by pdf-to-word.ts.
 */

import { crc32 } from "../_zip.js";
import { type Media, writeDocx } from "./_docx.js";
import {
  type Block,
  type DocumentBlocks,
  type Paragraph,
  blankParagraph,
  blockText,
  layoutDocument,
} from "./_pdf-blocks.js";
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
import { type OcrPage, ocrContent, ocrSizes } from "./_pdf-ocr.js";
import { type LinkArea, type PageContent, type Picture, analyzePage } from "./_pdf-page.js";
import { readOutline, readTags } from "./_pdf-tags.js";
import { texEncoding } from "./_tex-encodings.js";
import {
  type ImageSource,
  type RenderedPage,
  openPdf,
  pageViewport,
  renderPage,
} from "./pdf-to-jpg.js";
import { glyphNameToUnicode } from "./pdf-to-word.js";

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
  /** New Word page after every PDF page, only where the text stops short, or nowhere. */
  pageBreaks?: "auto" | "all" | "none";
  /** Join words split by a hyphen at the end of a line. */
  dehyphenate?: boolean;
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
  /** Pictures in a compression this reader cannot decode. */
  skippedImages: number;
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

/** Web and mail links of a page, as rectangles on the upright page. */
function pageLinks(doc: PdfDocument, index: number, page: RenderedPage): LinkArea[] {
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
    if (uri?.k !== "str" || rect?.k !== "arr" || rect.v.length !== 4) continue;
    let url = "";
    for (const byte of uri.v) url += String.fromCharCode(byte);
    url = url.trim();
    // Word refuses a file with a mail link that has no address ("mailto:no email").
    if (!/^(https?:|mailto:[^\s@]+@[^\s@]|ftp:|tel:)/i.test(url)) continue;
    const n = rect.v.map((x) => {
      const r = resolve(x);
      return r?.k === "num" ? r.v : 0;
    });
    const ax = m[0] * n[0] + m[2] * n[1] + m[4];
    const ay = m[1] * n[0] + m[3] * n[1] + m[5];
    const bx = m[0] * n[2] + m[2] * n[3] + m[4];
    const by = m[1] * n[2] + m[3] * n[3] + m[5];
    out.push({
      url: safeUrl(url),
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

/** Encodes RGBA pixels as PNG: grey, RGB or RGBA, whichever the pixels need. */
export async function encodePng(
  image: RgbaImage,
  deflate?: (data: Uint8Array) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const { width, height, data } = image;
  let opaque = true;
  let grey = true;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (data[i + 3] !== 255) opaque = false;
    if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) grey = false;
    if (!opaque && !grey) break;
  }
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
  const idat = deflate ? await deflate(raw) : storedZlib(raw);
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = opaque ? (grey ? 0 : 2) : 6;
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function encodePicture(source: ImageSource, options: ConvertOptions): Promise<Media | null> {
  if (source.kind === "jpeg") {
    const rgba = source.alpha && options.decodeJpeg ? await options.decodeJpeg(source.bytes) : null;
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
  if (source.kind === "rgba")
    return { bytes: await encodePng(source, options.deflate), ext: "png" };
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

const boxOf = (b: PageBoxArea): PageBoxArea => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });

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
        for (const r of b.runs) if (r.t === "text" && r.style.link) links.add(r.style.link);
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
}

/* ---------------- conversion ---------------- */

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
    skippedImages: 0,
    drawnWords: 0,
    movedPercent: 0,
    dropped: [],
    edgePages: [],
    missingPercent: 0,
    unreadable: [],
  };
  const fail = (error: ConvertError): ConvertResult => ({
    ok: false,
    error,
    docx: new Uint8Array(0),
    stats,
    text: "",
  });
  try {
    const opened = await openPdf(data, inflate, { password: options.password ?? "" });
    if (!opened.ok || !opened.doc) return fail(errorCode(opened.error));
    const pdf = opened.doc;
    stats.totalPages = pdf.pages.length;
    let numbers = pdf.pages.map((_, i) => i + 1);
    if (options.pages?.trim()) {
      const parsed = parsePageRanges(options.pages, pdf.pages.length);
      if (!parsed.ok) return fail("range");
      numbers = parsed.pages;
    }
    stats.pages = numbers.length;

    const layout = options.mode !== "plain";
    const wantImages = layout && options.images !== false;
    const media = new Map<Picture, Media>();
    const byRef = new Map<number, Media>();
    const pages: PageContent[] = [];
    const fontCache = new Map<object, unknown>();
    // Damaged tags or bookmarks are no reason to refuse the file.
    const attempt = <T>(read: () => T, none: T): T => {
      try {
        return read();
      } catch {
        return none;
      }
    };
    const tags = attempt(() => readTags(pdf), null);

    for (const [i, n] of numbers.entries()) {
      // Images are decoded in plain mode too: they tell a scan from a blank page.
      const rendered = await renderPage(pdf, n - 1, inflate, {
        text: true,
        glyphName: glyphNameToUnicode,
        builtinEncoding: texEncoding,
        fontCache,
      });
      if (rendered) {
        if (rendered.lostParts > 0) stats.unreadable.push(n);
        const page = analyzePage(rendered, {
          links: pageLinks(pdf, n - 1, rendered),
          tags: tags?.get(n - 1),
          drawings: wantImages && options.rasterize !== undefined,
        });
        stats.lostGlyphs += page.lostGlyphs;
        stats.skippedImages += page.skippedImages;
        stats.drawnWords += page.drawnWords;
        if (page.stamped) stats.edgePages.push(n);
        const given = options.ocr?.get(n);
        const ocr =
          typeof given === "string" ? given.trim() !== "" : (given?.lines.length ?? 0) > 0;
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

        const drawn = page.pictures.filter((p) => p.vector);
        if (drawn.length > 0 && options.rasterize) {
          const shown: RenderedPage = {
            ...rendered,
            ops: rendered.ops.filter((op) => !(op.t === "text" && op.hidden)),
          };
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
        page.pictures = page.pictures.filter((p) => media.has(p));
        pages.push(page);
      }
      if (options.onPage) await options.onPage(i + 1, numbers.length);
    }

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
    const pageBreaks = options.pageBreaks ?? "auto";
    const doc = layoutDocument(pages, {
      joinPages: pageBreaks !== "all",
      running: options.running ?? "word",
      dehyphenate: options.dehyphenate !== false,
      ocr: ocrByIndex,
      outline: attempt(() => readOutline(pdf), []),
    });
    if (!layout) doc.pages = doc.pages.map((p) => ({ ...p, blocks: plainBlocks(p.blocks) }));
    collectStats(doc, stats);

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
      deflateRaw: options.deflateRaw,
    });
    return { ok: true, error: null, docx, stats, text };
  } catch {
    return fail("unreadable");
  }
}
