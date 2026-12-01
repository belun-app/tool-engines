/**
 * Many barcodes at once: lists, sequences, random numbers, label sheets and a vector PDF.
 */
import type { RandomSource } from "../_random.js";
import { isHeader, joinCells, quotedAt, splitCells } from "./_barcode-csv.js";
import { type Drawing, drawBarcode, snapModule } from "./_barcode-draw.js";
import { randomBarcodeValue } from "./_barcode-gs1.js";
import {
  type BarcodeOptions,
  type BarcodeResult,
  type BarcodeSymbology,
  code128FontText,
  detectSymbology,
  generateBarcode,
} from "./barcode-generator.js";

export { buildZip } from "../_zip.js";

export const BULK_MAX = 2000;

export interface BulkRow {
  /** Line number in the text, from 1. */
  line: number;
  value: string;
  caption: string;
  result: BarcodeResult;
  /** An earlier line with the same encoded value. */
  duplicateOf: number | null;
}

export interface BulkList {
  rows: BulkRow[];
  /** Lines left out because there are more than BULK_MAX. */
  dropped: number;
  /** The first line when it is the name of the column and not a value. */
  header: string | null;
}

/**
 * Splits one line into value and caption. A quoted value ends at its quote, whatever delimiter
 * comes next; otherwise a tab parts them, or the first semicolon or pipe. A bare comma does not:
 * it may belong to the value.
 */
export function splitLine(line: string): { value: string; caption: string } {
  const quoted = quotedAt(line, 0);
  const delimiter = quoted
    ? (line[quoted.end] ?? "")
    : line.includes("\t")
      ? "\t"
      : (/[;|]/.exec(line)?.[0] ?? "");
  if (!delimiter) return { value: (quoted?.text ?? line).trim(), caption: "" };
  const [value, ...rest] = splitCells(line, delimiter);
  return { value, caption: joinCells(rest, delimiter) };
}

/**
 * The format of a line whose type is to be detected. 12, 13 and 14 digits are product numbers
 * even with a wrong check digit: that is a typo to report, not a Code 128 to print silently.
 * Eight digits are as often a serial number, so there the check digit decides.
 */
function formatByLength(value: string): BarcodeSymbology {
  const digits = value.trim().replace(/[\s-]/g, "");
  if (/^\d{12}$/.test(digits)) return "upca";
  if (/^\d{13}$/.test(digits)) return /^97[89]/.test(digits) ? "isbn" : "ean13";
  if (/^\d{14}$/.test(digits)) return "itf14";
  return detectSymbology(value);
}

export function parseBulk(
  text: string,
  symbology: BarcodeSymbology | "auto",
  options: BarcodeOptions = {},
): BulkList {
  const rows: BulkRow[] = [];
  const seen = new Map<string, number>();
  let dropped = 0;
  let header: string | null = null;
  const lines = text.split(/\r\n|\r|\n/);
  const start = lines.findIndex((l) => l.trim() !== "");
  // A name on its own is a value being typed; with lines under it, the head of a pasted column.
  const headed = lines.some((l, i) => i > start && l.trim() !== "");
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    if (rows.length >= BULK_MAX) {
      dropped++;
      return;
    }
    const { value, caption } = splitLine(raw);
    if (i === start && headed && isHeader(value, symbology)) {
      header = value;
      return;
    }
    const format = symbology === "auto" ? formatByLength(value) : symbology;
    const result = generateBarcode(value, format, options);
    const key = `${format}:${result.text}`;
    const first = result.ok ? seen.get(key) : undefined;
    if (result.ok && first === undefined) seen.set(key, i + 1);
    rows.push({ line: i + 1, value, caption, result, duplicateOf: first ?? null });
  });
  return { rows, dropped, header };
}

export interface SequenceOptions {
  prefix?: string;
  suffix?: string;
  /** First number; may hold leading zeros that set the width ("0001"). */
  start: string;
  step?: number;
  count: number;
}

/** "A-0001", "A-0002"…: big numbers keep every digit. */
export function sequenceLines(o: SequenceOptions): string[] {
  if (!/^\d{1,30}$/.test(o.start) || !Number.isInteger(o.count) || o.count < 1) return [];
  const step = BigInt(Math.trunc(o.step ?? 1) || 1);
  let n = BigInt(o.start);
  const out: string[] = [];
  for (let i = 0; i < Math.min(o.count, BULK_MAX); i++) {
    if (n < 0n) break;
    out.push(`${o.prefix ?? ""}${String(n).padStart(o.start.length, "0")}${o.suffix ?? ""}`);
    n += step;
  }
  return out;
}

/** Distinct random values of a format (see randomBarcodeValue for the ranges). */
export function randomLines(symbology: string, count: number, rng?: RandomSource): string[] {
  const seen = new Set<string>();
  const want = Math.max(0, Math.min(BULK_MAX, Math.floor(count)));
  for (let tries = 0; seen.size < want && tries < want * 20; tries++)
    seen.add(randomBarcodeValue(symbology, rng));
  return [...seen];
}

const csvCell = (s: string) => (/[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The list as CSV: typed value, encoded value with its check digit, format, caption, font text. */
export function bulkCsv(rows: BulkRow[], header: string[]): string {
  const lines = rows.map((r) =>
    [
      String(r.line),
      r.value,
      r.result.text,
      r.result.symbology,
      r.caption,
      r.result.symbols ? code128FontText(r.result.symbols) : "",
      r.result.errorCode ?? "",
    ]
      .map(csvCell)
      .join(","),
  );
  return `${[header.map(csvCell).join(","), ...lines].join("\r\n")}\r\n`;
}

/** A file name from a value: safe characters only, unique within a set. */
export function uniqueName(base: string, used: Set<string>): string {
  const clean =
    base
      .replace(/[^a-zA-Z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "barcode";
  let name = clean;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${clean}-${n}`;
  used.add(name.toLowerCase());
  return name;
}

// --- label sheets ---

export interface SheetPreset {
  id: string;
  /** Page and label size in mm. */
  page: [number, number];
  label: [number, number];
  cols: number;
  rows: number;
  /** Space between labels. */
  gap: [number, number];
  /** Label stock with this layout. */
  stock: string;
}

const A4: [number, number] = [210, 297];
const LETTER: [number, number] = [215.9, 279.4];
const roll = (id: string, w: number, h: number, stock = ""): SheetPreset => ({
  id,
  page: [w, h],
  label: [w, h],
  cols: 1,
  rows: 1,
  gap: [0, 0],
  stock,
});

/** Grids are centred on the page, which is how these sheets are cut. */
export const SHEETS: readonly SheetPreset[] = [
  {
    id: "5160",
    page: LETTER,
    label: [66.675, 25.4],
    cols: 3,
    rows: 10,
    gap: [3.175, 0],
    stock: "Avery 5160, 8160",
  },
  {
    id: "5163",
    page: LETTER,
    label: [101.6, 50.8],
    cols: 2,
    rows: 5,
    gap: [3.96, 0],
    stock: "Avery 5163, 8163",
  },
  {
    id: "5167",
    page: LETTER,
    label: [44.45, 12.7],
    cols: 4,
    rows: 20,
    gap: [7.9375, 0],
    stock: "Avery 5167, 8167",
  },
  {
    id: "l7160",
    page: A4,
    label: [63.5, 38.1],
    cols: 3,
    rows: 7,
    gap: [2.54, 0],
    stock: "Avery L7160",
  },
  {
    id: "l7159",
    page: A4,
    label: [63.5, 33.9],
    cols: 3,
    rows: 8,
    gap: [2.54, 0],
    stock: "Avery L7159",
  },
  {
    id: "l7651",
    page: A4,
    label: [38.1, 21.2],
    cols: 5,
    rows: 13,
    gap: [2.5, 0],
    stock: "Avery L7651",
  },
  roll("roll-4x6", 101.6, 152.4),
  roll("roll-225x125", 57.15, 31.75),
  roll("roll-58x40", 58, 40),
  roll("roll-43x25", 43, 25),
];

/** Top left corner of label `n` (from 0) on its page. */
export function labelOrigin(sheet: SheetPreset, n: number): { page: number; x: number; y: number } {
  const per = sheet.cols * sheet.rows;
  const slot = n % per;
  const col = slot % sheet.cols;
  const row = Math.floor(slot / sheet.cols);
  const gridW = sheet.cols * sheet.label[0] + (sheet.cols - 1) * sheet.gap[0];
  const gridH = sheet.rows * sheet.label[1] + (sheet.rows - 1) * sheet.gap[1];
  return {
    page: Math.floor(n / per),
    x: (sheet.page[0] - gridW) / 2 + col * (sheet.label[0] + sheet.gap[0]),
    y: (sheet.page[1] - gridH) / 2 + row * (sheet.label[1] + sheet.gap[1]),
  };
}

export interface LabelFit {
  drawing: Drawing;
  /** Printer dots per module and the module in mm. */
  dots: number;
  xMm: number;
  mmPerDot: number;
}

/**
 * The largest drawing with whole printer dots per module that fits a label. Retail codes stop at
 * twice their nominal size and nothing grows past a 0.5 mm module, which hand scanners read from
 * a comfortable distance. Null when even one dot per module is too wide.
 */
export function fitLabel(
  result: BarcodeResult,
  label: [number, number],
  dpi: number,
  caption = "",
  showText = true,
): LabelFit | null {
  const mmPerDot = 25.4 / dpi;
  const pad = Math.min(2, label[0] * 0.04, label[1] * 0.06);
  const w = Math.floor((label[0] - 2 * pad) / mmPerDot);
  const h = Math.floor((label[1] - 2 * pad) / mmPerDot);
  const fontSize = Math.max(6, Math.round(Math.min(2.8, label[1] * 0.1) / mmPerDot));
  for (let dots = snapModule(0.5, dpi).dots; dots >= 1; dots--) {
    const probe = drawBarcode(result, { module: dots, barHeight: 1, fontSize, caption, showText });
    if (probe.width > w) continue;
    const barHeight = Math.min(h - probe.height + 1, Math.round(30 / mmPerDot));
    if (barHeight < Math.round(4 / mmPerDot) && dots > 1) continue;
    if (barHeight < 1) return null;
    const drawing = drawBarcode(result, { module: dots, barHeight, fontSize, caption, showText });
    return { drawing, dots, xMm: dots * mmPerDot, mmPerDot };
  }
  return null;
}

// --- PDF ---

/** A 1-bit picture of text the PDF's built-in fonts cannot show. */
export interface TextMask {
  width: number;
  height: number;
  /** Baseline from the top, in pixels. */
  baseline: number;
  /** Pixels per em the mask was drawn at. */
  em: number;
  /** One bit per pixel, rows padded to bytes, 1 = ink. */
  bits: Uint8Array;
}

export interface PdfItem {
  drawing: Drawing;
  /** Position of the drawing on its page, mm from the top left. */
  x: number;
  y: number;
  mmPerDot: number;
}

export interface PdfPage {
  width: number;
  height: number;
  items: PdfItem[];
}

/** True when the PDF's built-in fonts have every character. */
export function isLatin1(text: string): boolean {
  return /^[ -~ -ÿ]*$/.test(text);
}

/** Helvetica advance widths of ASCII 32 to 126, in 1/1000 em (Adobe core font metrics). */
const HELVETICA =
  "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584"
    .split(" ")
    .map(Number);

function helveticaWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += HELVETICA[ch.charCodeAt(0) - 32] ?? 556;
  return (w * size) / 1000;
}

const n3 = (v: number) => String(Math.round(v * 1000) / 1000);

function pdfString(text: string): string {
  return text.replace(/[\\()]/g, (c) => `\\${c}`);
}

/**
 * A PDF with every bar as a vector rectangle, so any printer resolution gives sharp edges. Text
 * is set in the built-in Courier and Helvetica; other alphabets come as `masks` by caption.
 */
export function barcodePdf(
  pages: PdfPage[],
  options: { color?: string; masks?: Map<string, TextMask> } = {},
): Uint8Array {
  const MM = 72 / 25.4;
  const chunks: Uint8Array[] = [];
  let length = 0;
  const latin1 = (s: string): Uint8Array => {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  };
  const put = (data: string | Uint8Array) => {
    const bytes = typeof data === "string" ? latin1(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const offsets: number[] = [];
  const object = (n: number, body: () => void) => {
    offsets[n] = length;
    put(`${n} 0 obj\n`);
    body();
    put("\nendobj\n");
  };

  const masks = [...(options.masks ?? new Map<string, TextMask>())];
  const maskIndex = new Map(masks.map(([text], i) => [text, i]));
  const hex = /^#[0-9a-f]{6}$/i.test(options.color ?? "") ? (options.color as string) : "#000000";
  const rgb = [1, 3, 5].map((i) => n3(Number.parseInt(hex.slice(i, i + 2), 16) / 255));
  // Black ink as DeviceGray: a colour black would print in four inks.
  const ink = hex.toLowerCase() === "#000000" ? "0 g" : `${rgb.join(" ")} rg`;

  put("%PDF-1.4\n");
  put(Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const firstMask = 5;
  const firstPage = firstMask + masks.length;
  const kids = pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(" ");
  object(1, () => put("<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>"));
  object(2, () => put(`<</Type/Pages/Kids[${kids}]/Count ${pages.length}>>`));
  object(3, () => put("<</Type/Font/Subtype/Type1/BaseFont/Courier/Encoding/WinAnsiEncoding>>"));
  object(4, () => put("<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>"));
  masks.forEach(([, mask], i) =>
    object(firstMask + i, () => {
      put(
        `<</Type/XObject/Subtype/Image/ImageMask true/Width ${mask.width}/Height ${mask.height}/BitsPerComponent 1/Decode[1 0]/Length ${mask.bits.length}>>\nstream\n`,
      );
      put(mask.bits);
      put("\nendstream");
    }),
  );
  const xobjects = masks.map((_, i) => `/M${i} ${firstMask + i} 0 R`).join("");
  pages.forEach((page, p) => {
    const H = page.height * MM;
    let s = `${ink}\n`;
    for (const item of page.items) {
      const k = item.mmPerDot * MM;
      const ox = item.x * MM;
      const oy = item.y * MM;
      for (const r of item.drawing.rects) {
        s += `${n3(ox + r.x * k)} ${n3(H - oy - (r.y + r.h) * k)} ${n3(r.w * k)} ${n3(r.h * k)} re\n`;
      }
      s += "f\n";
      for (const t of item.drawing.texts) {
        const mask = maskIndex.get(t.text);
        if (mask !== undefined) {
          const m = masks[mask][1];
          const scale = (t.size * k) / m.em;
          const fit = Math.min(1, ((item.drawing.width - 4) * k) / (m.width * scale));
          const w = m.width * scale * fit;
          const h = m.height * scale * fit;
          const x = ox + t.x * k - w / 2;
          const y = H - oy - t.y * k - (m.height - m.baseline) * scale * fit;
          s += `q ${n3(w)} 0 0 ${n3(h)} ${n3(x)} ${n3(y)} cm /M${mask} Do Q\n`;
          continue;
        }
        const caption = t.kind === "caption";
        const text = isLatin1(t.text) ? t.text : t.text.replace(/[^ -~ -ÿ]/g, "?");
        const size = t.size * k;
        const natural = caption ? helveticaWidth(text, size) : text.length * size * 0.6;
        const avail = (item.drawing.width - 2) * k;
        const squeeze = natural > avail ? avail / natural : 1;
        const x = ox + t.x * k - (natural * squeeze) / 2;
        const y = H - oy - t.y * k;
        s += `BT /${caption ? "F2" : "F1"} ${n3(size)} Tf ${n3(squeeze * 100)} Tz ${n3(x)} ${n3(y)} Td (${pdfString(text)}) Tj ET\n`;
      }
    }
    const data = latin1(s);
    const at = firstPage + p * 2;
    object(at, () =>
      put(
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${n3(page.width * MM)} ${n3(H)}]/Contents ${at + 1} 0 R/Resources<</Font<</F1 3 0 R/F2 4 0 R>>${xobjects ? `/XObject<<${xobjects}>>` : ""}>>>>`,
      ),
    );
    object(at + 1, () => {
      put(`<</Length ${data.length}>>\nstream\n`);
      put(data);
      put("\nendstream");
    });
  });
  const xref = length;
  const size = firstPage + pages.length * 2;
  put(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let i = 1; i < size; i++) put(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  put(`trailer\n<</Size ${size}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export interface SheetJob {
  pages: PdfPage[];
  labels: number;
  /** Rows that are invalid or too wide for the label. */
  skipped: number;
  /** Smallest module used, in mm. */
  minX: number;
}

/** Lays valid rows out on a label sheet, `copies` each, leaving the first `skip` labels empty. */
export function layoutSheet(
  rows: BulkRow[],
  sheet: SheetPreset,
  options: { dpi: number; copies?: number; skip?: number; showText?: boolean },
): SheetJob {
  const copies = Math.max(1, Math.min(100, Math.floor(options.copies ?? 1)));
  const per = sheet.cols * sheet.rows;
  let slot = Math.max(0, Math.min(per - 1, Math.floor(options.skip ?? 0)));
  const pages: PdfPage[] = [];
  let labels = 0;
  let skipped = 0;
  let minX = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    const fit = row.result.ok
      ? fitLabel(row.result, sheet.label, options.dpi, row.caption, options.showText ?? true)
      : null;
    if (!fit) {
      skipped++;
      continue;
    }
    minX = Math.min(minX, fit.xMm);
    for (let c = 0; c < copies; c++) {
      const at = labelOrigin(sheet, slot++);
      while (pages.length <= at.page)
        pages.push({ width: sheet.page[0], height: sheet.page[1], items: [] });
      pages[at.page].items.push({
        drawing: fit.drawing,
        x: at.x + (sheet.label[0] - fit.drawing.width * fit.mmPerDot) / 2,
        y: at.y + (sheet.label[1] - fit.drawing.height * fit.mmPerDot) / 2,
        mmPerDot: fit.mmPerDot,
      });
      labels++;
    }
  }
  return { pages, labels, skipped, minX: Number.isFinite(minX) ? minX : 0 };
}
