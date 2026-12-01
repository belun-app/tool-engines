import {
  type BuiltinFace,
  type ExtraFont,
  FALLBACK_FACES,
  embeddedFonts,
  fontReport,
  fontSource,
  needsFallbacks,
  requiredBuiltins,
} from "./_docx-fonts.js";
import { type LayoutResult, layoutDocx } from "./_docx-layout.js";
import { type PdfHost, type PdfOutput, writePdf } from "./_docx-pdf.js";
/**
 * Word (.docx) to PDF, entirely on the device.
 *
 * Four steps, each in its own module: _docx-read.ts reads the file into a model with every property
 * resolved, _docx-fonts.ts decides which font each text gets, _docx-layout.ts breaks lines and
 * pages, _docx-pdf.ts writes the result as a PDF with real, selectable text and embedded fonts.
 * The browser parts (inflate, deflate, picture decoding, drawing text no font covers) are
 * injected by the caller, so the whole pipeline also runs in Node.
 */
import {
  type DocxError,
  type DocxLoss,
  type DocxModel,
  type PageSetup,
  readDocx,
} from "./_docx-read.js";
import { type SfntFont, parseFont } from "./_sfnt.js";

export type {
  DocxError,
  DocxLoss,
  DocxModel,
  DocxReport,
  ImageRef,
  PageSetup,
} from "./_docx-read.js";
export { readDocx, sniffNotDocx } from "./_docx-read.js";
export { type DocxText, docxText } from "./_docx-text.js";
export type { BuiltinFace, ExtraFont, FontMatch, FontReportRow } from "./_docx-fonts.js";
export {
  BUILTIN_SOURCE,
  METRIC_FONTS,
  SIMILAR_FONTS,
  chooseBuiltin,
  fontReport,
  readAddedFont,
} from "./_docx-fonts.js";
export type { Face, LaidPage, LayoutResult, Op } from "./_docx-layout.js";
export type { Bitmap, PdfHost, RasterText } from "./_docx-pdf.js";
export { imageMime, writePdf } from "./_docx-pdf.js";
export { parseFont } from "./_sfnt.js";
export { buildZip } from "../_zip.js";
export { formatFileSize } from "./_pdf-lib.js";

/** What the converter carries over, partly carries over, or leaves out (page table and tests). */
export type Support = "full" | "partial" | "none";

export const DOCX_SUPPORT: Array<{ id: string; level: Support }> = [
  { id: "text", level: "full" },
  { id: "paragraph", level: "full" },
  { id: "lists", level: "full" },
  { id: "tables", level: "full" },
  { id: "images", level: "full" },
  { id: "headers", level: "full" },
  { id: "footnotes", level: "full" },
  { id: "columns", level: "full" },
  { id: "links", level: "full" },
  { id: "sections", level: "full" },
  { id: "fonts", level: "partial" },
  { id: "rtl", level: "partial" },
  { id: "wrap", level: "partial" },
  { id: "textboxes", level: "partial" },
  { id: "equations", level: "partial" },
  { id: "revisions", level: "partial" },
  { id: "charts", level: "none" },
  { id: "shapes", level: "none" },
  { id: "metafiles", level: "none" },
  { id: "doc", level: "none" },
];

export interface ConvertHost extends PdfHost {
  inflate(data: Uint8Array): Promise<Uint8Array>;
  /** Bytes of a built-in font file, or null when it could not be loaded. */
  loadBuiltin(face: BuiltinFace): Promise<Uint8Array | null>;
  rasterWidth(text: string, size: number, bold: boolean, italic: boolean): number;
}

export interface OpenedDocx {
  doc: DocxModel;
  layout: LayoutResult;
  fonts: ReturnType<typeof fontReport>;
  /** Fonts the document brought along or the user added. */
  extras: ExtraFont[];
}

export type OpenResult = ({ ok: true } & OpenedDocx) | { ok: false; error: DocxError | "fonts" };

const parsedBuiltins = new Map<BuiltinFace, SfntFont>();

async function ensure(host: ConvertHost, faces: BuiltinFace[]): Promise<boolean> {
  let all = true;
  for (const face of faces) {
    if (parsedBuiltins.has(face)) continue;
    const data = await host.loadBuiltin(face);
    const font = data ? parseFont(data) : null;
    if (font) parsedBuiltins.set(face, font);
    else all = false;
  }
  return all;
}

/** Reads a .docx and lays it out. `added` are font files the user supplied. */
export async function openDocx(
  data: Uint8Array,
  host: ConvertHost,
  added: ExtraFont[] = [],
): Promise<OpenResult> {
  const read = await readDocx(data, (d) => host.inflate(d));
  if (!read.ok) return read;
  const { doc } = read;
  const extras = [...added, ...embeddedFonts(doc)];
  const source = () => fontSource(doc, parsedBuiltins, extras, host.rasterWidth.bind(host));
  if (!(await ensure(host, requiredBuiltins(doc, extras)))) {
    // one family missing (offline): another may still do
    if (parsedBuiltins.size === 0 && extras.length === 0) return { ok: false, error: "fonts" };
  }
  if (needsFallbacks(doc, source())) await ensure(host, FALLBACK_FACES);
  const layout = layoutDocx(doc, source());
  return { ok: true, doc, layout, fonts: fontReport(doc, extras), extras };
}

/** Writes one PDF from one or more opened documents. */
export function toPdf(docs: OpenedDocx[], host: PdfHost): Promise<PdfOutput> {
  return writePdf(docs, host);
}

/** Losses worth telling the user about, largest first. */
export function lossList(
  doc: DocxModel,
  failedImages = 0,
): Array<{ what: DocxLoss; count: number }> {
  const lost = { ...doc.report.lost };
  if (failedImages > 0) lost.picture = (lost.picture ?? 0) + failedImages;
  return (Object.entries(lost) as Array<[DocxLoss, number]>)
    .filter(([, count]) => count > 0)
    .map(([what, count]) => ({ what, count }))
    .sort((a, b) => b.count - a.count);
}

/** "Договор.docx" to "Договор.pdf". */
export function pdfName(fileName: string): string {
  const base = fileName.replace(/\.(docx|docm|dotx|dotm)$/i, "").trim();
  return `${base || "document"}.pdf`;
}

/** A page drawn as a picture by the caller (the invoice generator writes its pages this way). */
export interface RenderedPage {
  /** Baseline JPEG bytes. */
  jpeg: Uint8Array;
  pxWidth: number;
  pxHeight: number;
}

/* ================================================================== *
 * Minimal PDF writer (one full-page image per page)
 * ================================================================== */

function encodeLatin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private size = 0;

  get length(): number {
    return this.size;
  }

  bytes(data: Uint8Array): void {
    this.chunks.push(data);
    this.size += data.length;
  }

  text(s: string): void {
    this.bytes(encodeLatin1(s));
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.size);
    let at = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  }
}

/**
 * Writes a PDF where each page is a single full-bleed JPEG at the given point size. Object layout
 * per page is fixed: image XObject, content stream, page dictionary — so object numbers are
 * predictable. The catalog is object 1 and the page tree is object 2.
 */
export function buildImagePdf(pages: RenderedPage[], page: PageSetup): Uint8Array {
  const w = new ByteWriter();
  w.text("%PDF-1.7\n");
  w.bytes(Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const total = 2 + pages.length * 3;
  const offsets = new Array<number>(total).fill(0);

  const begin = (num: number) => {
    offsets[num - 1] = w.length;
    w.text(`${num} 0 obj\n`);
  };
  const end = () => w.text("\nendobj\n");

  const wpt = fmt(page.widthPt);
  const hpt = fmt(page.heightPt);

  // 1: catalog
  begin(1);
  w.text("<</Type /Catalog /Pages 2 0 R>>");
  end();

  // 2: page tree
  begin(2);
  w.text(`<</Type /Pages /Count ${pages.length} /Kids [`);
  for (let i = 0; i < pages.length; i++) {
    if (i > 0) w.text(" ");
    w.text(`${5 + i * 3} 0 R`);
  }
  w.text("]>>");
  end();

  for (let i = 0; i < pages.length; i++) {
    const base = 3 + i * 3;
    const imgNum = base;
    const contentNum = base + 1;
    const pageNum = base + 2;
    const img = pages[i];

    // image XObject
    begin(imgNum);
    w.text(
      `<</Type /XObject /Subtype /Image /Width ${img.pxWidth} /Height ${img.pxHeight} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length}>>\nstream\n`,
    );
    w.bytes(img.jpeg);
    w.text("\nendstream");
    end();

    // content stream: scale the unit image to fill the page
    const content = `q ${wpt} 0 0 ${hpt} 0 0 cm /Im0 Do Q`;
    const contentBytes = encodeLatin1(content);
    begin(contentNum);
    w.text(`<</Length ${contentBytes.length}>>\nstream\n`);
    w.bytes(contentBytes);
    w.text("\nendstream");
    end();

    // page
    begin(pageNum);
    w.text(
      `<</Type /Page /Parent 2 0 R /MediaBox [0 0 ${wpt} ${hpt}] ` +
        `/Resources <</XObject <</Im0 ${imgNum} 0 R>>>> /Contents ${contentNum} 0 R>>`,
    );
    end();
  }

  const xrefAt = w.length;
  const size = total + 1;
  w.text("xref\n");
  w.text(`0 ${size}\n`);
  w.text("0000000000 65535 f \n");
  for (const offset of offsets) {
    w.text(`${String(offset).padStart(10, "0")} 00000 n \n`);
  }
  w.text("trailer\n");
  w.text(`<</Size ${size} /Root 1 0 R>>\n`);
  w.text(`startxref\n${xrefAt}\n%%EOF\n`);

  return w.toUint8Array();
}
