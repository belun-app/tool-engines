/**
 * Draws an encoded barcode: bars and text on a grid of whole dots (screen pixels or printer
 * dots), as SVG, with the print sizes GS1 asks for and an estimate of how a red-light scanner
 * sees the colours.
 */
import { crc32 } from "../_zip.js";
import type { BarcodeResult, BarcodeSymbology } from "./barcode-generator.js";

export interface DrawOptions {
  /** Dots per module (the narrowest bar), a whole number. */
  module: number;
  /** Height of the bars in dots, without guard bars and text. */
  barHeight: number;
  showText?: boolean;
  /** A line of your own under the code. */
  caption?: string;
  /** Type size of the line under the bars, in dots (EAN/UPC digits follow the module). */
  fontSize?: number;
  /** ITF-14: bearer bars along the top and the bottom. */
  bearer?: boolean;
}

export interface DrawRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DrawText {
  /** Centre of the text. */
  x: number;
  /** Baseline. */
  y: number;
  size: number;
  text: string;
  /** Set when the text must be squeezed into this width. */
  fit?: number;
  kind: "digit" | "line" | "caption";
}

export interface Drawing {
  width: number;
  height: number;
  rects: DrawRect[];
  texts: DrawText[];
  /** A row that crosses every bar of the main symbol. */
  scanY: number;
  module: number;
}

/** Rough advance width of a monospace glyph, in em, plus room for the font's side bearings. */
const MONO_EM = 0.62;
/** Average advance of a proportional glyph in a caption, in em (estimate on the wide side). */
const CAPTION_EM = 0.6;

interface RetailLayout {
  /** Module ranges drawn taller, from the first bar. */
  tall: Array<[number, number]>;
  /** Digits: centre in modules from the first bar, and scale of the type. */
  digits: (text: string) => Array<{ ch: string; at: number; small?: boolean }>;
}

const run = (text: string, from: number, start: number) =>
  [...text].map((ch, i) => ({ ch, at: from + i * 7 + 3.5, i: start + i }));

const RETAIL: Partial<Record<BarcodeSymbology, RetailLayout>> = {
  ean13: {
    tall: [
      [0, 3],
      [45, 50],
      [92, 95],
    ],
    digits: (t) => [{ ch: t[0], at: -5 }, ...run(t.slice(1, 7), 3, 1), ...run(t.slice(7), 50, 7)],
  },
  ean8: {
    tall: [
      [0, 3],
      [31, 36],
      [64, 67],
    ],
    digits: (t) => [...run(t.slice(0, 4), 3, 0), ...run(t.slice(4), 36, 4)],
  },
  upca: {
    // GS1 also extends the bars of the first and the last digit.
    tall: [
      [0, 10],
      [45, 50],
      [85, 95],
    ],
    digits: (t) => [
      { ch: t[0], at: -5, small: true },
      ...run(t.slice(1, 6), 10, 1),
      ...run(t.slice(6, 11), 50, 6),
      { ch: t[11], at: 100, small: true },
    ],
  },
  upce: {
    tall: [
      [0, 3],
      [45, 51],
    ],
    digits: (t) => [
      { ch: t[0], at: -5, small: true },
      ...run(t.slice(1, 7), 3, 1),
      { ch: t[7], at: 54.5, small: true },
    ],
  },
};
RETAIL.isbn = RETAIL.ean13;

/** A wide element in dots: 2.5 modules of 1 dot are drawn as 3. */
const dots = (modules: number, module: number) => Math.max(1, Math.round(modules * module));

export function drawBarcode(result: BarcodeResult, options: DrawOptions): Drawing {
  const m = Math.max(1, Math.round(options.module));
  const barHeight = Math.max(1, Math.round(options.barHeight));
  const showText = options.showText ?? true;
  const lineSize = options.fontSize ?? 16;
  const left = result.quietZoneModules * m;
  const right = result.quietZoneRightModules * m;
  const body = result.widths.reduce((a, w) => a + dots(w, m), 0);
  const retail = showText ? RETAIL[result.symbology] : undefined;
  const texts: DrawText[] = [];
  const rects: DrawRect[] = [];

  const addonBody = result.addon ? result.addon.widths.reduce((a, b) => a + b, 0) * m : 0;
  const width = Math.max(1, left + body + right + (result.addon ? addonBody + 5 * m : 0));

  // One line of text, shrunk to the image when it is too long.
  const line = (text: string, y: number, size: number, kind: "line" | "caption"): number => {
    const em = kind === "line" ? MONO_EM : CAPTION_EM;
    const chars = [...text].length;
    const avail = width - 4;
    const fits = chars * size * em <= avail;
    const used = fits ? size : Math.max(4, Math.floor((avail / (chars * em)) * 10) / 10);
    const squeeze = !fits && chars * used * em > avail;
    texts.push({
      x: width / 2,
      y: y + Math.round(used),
      size: used,
      text,
      kind,
      ...(squeeze ? { fit: avail } : {}),
    });
    return Math.round(used * 1.35);
  };

  let top = 0;
  if (retail && result.symbology === "isbn") {
    const size = Math.min(10 * m, (95 * m) / (result.displayText.length * MONO_EM));
    texts.push({
      x: left + (95 * m) / 2,
      y: Math.round(size),
      size: Math.floor(size * 10) / 10,
      text: result.displayText,
      kind: "line",
    });
    top = Math.round(size * 1.35);
  }

  const bearer = result.symbology === "itf14" && (options.bearer ?? true) ? 2 * m : 0;
  const barTop = top + bearer;
  const guard = retail ? 5 * m : 0;

  let x = left;
  let modules = 0;
  result.widths.forEach((w, i) => {
    const px = dots(w, m);
    if (i % 2 === 0) {
      const at = modules;
      const tall = retail?.tall.some(([a, b]) => at >= a && at < b) ?? false;
      rects.push({ x, y: barTop, w: px, h: barHeight + (tall ? guard : 0) });
    }
    x += px;
    modules += w;
  });

  let y = barTop + barHeight;
  if (bearer) {
    rects.push({ x: 0, y: top, w: width, h: bearer });
    rects.push({ x: 0, y, w: width, h: bearer });
    y += bearer;
  }

  if (result.addon) {
    // The add-on ends level with the guard bars and carries its digits on top.
    const digitLine = 10 * m;
    const start = left + body + right;
    let ax = start;
    result.addon.widths.forEach((w, i) => {
      if (i % 2 === 0)
        rects.push({
          x: ax,
          y: barTop + digitLine,
          w: w * m,
          h: Math.max(m, barHeight + guard - digitLine),
        });
      ax += w * m;
    });
    [...result.addon.text].forEach((ch, i) => {
      texts.push({
        x: start + (4 + i * 9 + 3.5) * m,
        y: barTop + Math.round(8 * m),
        size: 10 * m,
        text: ch,
        kind: "digit",
      });
    });
  }

  if (retail) {
    for (const d of retail.digits(result.text)) {
      const size = (d.small ? 8 : 10) * m;
      texts.push({
        x: left + d.at * m,
        y: y + Math.round(8.5 * m),
        size,
        text: d.ch,
        kind: "digit",
      });
    }
    y += 10 * m;
  } else if (showText && result.displayText) {
    y += Math.max(2, Math.round(lineSize * 0.15));
    y += line(result.displayText, y, lineSize, "line");
  }
  if (options.caption) {
    y += Math.max(2, Math.round(lineSize * 0.15));
    y += line(options.caption, y, lineSize, "caption");
  }
  // A little air below, as above a cut line.
  const height = y + (showText || options.caption ? Math.max(2, m) : 0);

  return { width, height, rects, texts, scanY: barTop + Math.floor(barHeight / 2), module: m };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export interface SvgOptions {
  color?: string;
  /** Null: transparent. */
  background?: string | null;
  /** Accessible name. */
  label?: string;
  /** Millimetres per dot: the SVG then has a physical size. */
  mmPerDot?: number;
}

export const BARCODE_FONT = "'OCR-B','OCR B','Courier New',ui-monospace,monospace";
export const CAPTION_FONT = "system-ui,Arial,sans-serif";

export function drawingToSvg(d: Drawing, options: SvgOptions = {}): string {
  const color = options.color ?? "#000000";
  const background = options.background === undefined ? "#ffffff" : options.background;
  const size = options.mmPerDot
    ? `width="${round(d.width * options.mmPerDot)}mm" height="${round(d.height * options.mmPerDot)}mm"`
    : `width="${d.width}" height="${d.height}"`;
  const label = options.label ? ` role="img" aria-label="${escapeXml(options.label)}"` : "";
  const bg = background
    ? `<rect x="0" y="0" width="${d.width}" height="${d.height}" fill="${background}"/>`
    : "";
  const bars = d.rects
    .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"/>`)
    .join("");
  const texts = d.texts
    .map((t) => {
      const font = t.kind === "caption" ? CAPTION_FONT : BARCODE_FONT;
      const fit = t.fit ? ` textLength="${t.fit}" lengthAdjust="spacingAndGlyphs"` : "";
      return `<text x="${round(t.x)}" y="${t.y}" font-family="${font}" font-size="${round(t.size)}"${fit}>${escapeXml(t.text)}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${d.width} ${d.height}" ${size}${label}>${bg}<g fill="${color}" shape-rendering="crispEdges">${bars}</g><g fill="${color}" text-anchor="middle">${texts}</g></svg>`;
}

// --- how a scanner sees it ---

function channel(hex: string, at: number): number {
  return Number.parseInt(hex.slice(at, at + 2), 16);
}

/**
 * Share of red light (about 660 nm, what laser scanners and verifiers use) a screen colour
 * would reflect, 0 to 1: its red channel, linearised. An estimate: printed ink differs.
 */
export function redReflectance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0;
  const c = channel(m[1], 0) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export type ContrastGrade = "A" | "B" | "C" | "D" | "F";

export interface ScanContrast {
  bars: number;
  background: number;
  /** Symbol contrast, 0 to 1. */
  contrast: number;
  grade: ContrastGrade;
  reason: "" | "inverted" | "bars-light" | "low";
}

/**
 * Symbol contrast under red light with the ISO/IEC 15416 limits (70, 55, 40, 20 %), and the rule
 * that a bar may reflect at most half of what the background does.
 */
export function scanContrast(color: string, background: string): ScanContrast {
  const bars = redReflectance(color);
  const bg = redReflectance(background);
  const contrast = Math.round((bg - bars) * 1000) / 1000;
  let grade: ContrastGrade =
    contrast >= 0.7
      ? "A"
      : contrast >= 0.55
        ? "B"
        : contrast >= 0.4
          ? "C"
          : contrast >= 0.2
            ? "D"
            : "F";
  let reason: ScanContrast["reason"] = "";
  if (bars > bg) {
    grade = "F";
    reason = "inverted";
  } else if (grade === "F") reason = "low";
  else if (bars > bg / 2) {
    grade = "F";
    reason = "bars-light";
  }
  return { bars, background: bg, contrast, grade, reason };
}

/** One row of the drawing as a scanner would measure it: reflectance per dot, 0 to 255. */
export function scanRow(d: Drawing, color = "#000000", background = "#ffffff"): Uint8Array {
  const row = new Uint8Array(d.width).fill(Math.round(redReflectance(background) * 255));
  const dark = Math.round(redReflectance(color) * 255);
  for (const r of d.rects)
    if (d.scanY >= r.y && d.scanY < r.y + r.h) row.fill(dark, r.x, r.x + r.w);
  return row;
}

// --- print sizes ---

export interface PrintSpec {
  /** Where the symbol is scanned: at a shop checkout or in a warehouse. */
  use: "retail" | "logistics";
  /** X-dimension (module) in mm. */
  min: number;
  target: number;
  max: number;
  /** Bar height in mm at the minimum, target and maximum module. */
  heights: [number, number, number];
}

const RETAIL_SPEC: PrintSpec = {
  use: "retail",
  min: 0.264,
  target: 0.33,
  max: 0.66,
  heights: [18.28, 22.85, 45.7],
};
const LOGISTICS_SPEC: PrintSpec = {
  use: "logistics",
  min: 0.495,
  target: 0.495,
  max: 1.016,
  heights: [31.75, 31.75, 31.75],
};

/** GS1 General Specifications 26.0, symbol specification tables 1 (retail) and 2 (logistics). */
export const PRINT_SPECS: Partial<Record<BarcodeSymbology, PrintSpec>> = {
  ean13: RETAIL_SPEC,
  upca: RETAIL_SPEC,
  upce: RETAIL_SPEC,
  isbn: RETAIL_SPEC,
  ean8: { ...RETAIL_SPEC, heights: [14.58, 18.23, 36.46] },
  itf14: LOGISTICS_SPEC,
  gs1128: LOGISTICS_SPEC,
};

export interface PrintSize {
  /** Printer dots per module, and the module that makes. */
  dots: number;
  xMm: number;
  widthMm: number;
  heightMm: number;
}

/** A module snapped to whole printer dots. */
export function snapModule(xMm: number, dpi: number): { dots: number; xMm: number } {
  const n = Math.max(1, Math.round((xMm * dpi) / 25.4));
  return { dots: n, xMm: (n * 25.4) / dpi };
}

export type PrintVerdict = "none" | "ok" | "small" | "large" | "low";

/** Compares a printed size with the GS1 limits. The height limit grows with the module. */
export function printVerdict(
  symbology: BarcodeSymbology,
  xMm: number,
  barHeightMm: number,
): { verdict: PrintVerdict; minHeight: number; spec: PrintSpec | null } {
  const spec = PRINT_SPECS[symbology] ?? null;
  if (!spec) return { verdict: "none", minHeight: 0, spec };
  const eps = 0.0005;
  const scale = Math.max(spec.min, Math.min(spec.max, xMm)) / spec.target;
  // Retail heights are proportional to the module; warehouse height is fixed.
  const minHeight =
    spec.use === "retail" ? Math.max(spec.heights[0], spec.heights[1] * scale) : spec.heights[0];
  let verdict: PrintVerdict = "ok";
  if (xMm < spec.min - eps) verdict = "small";
  else if (xMm > spec.max + eps) verdict = "large";
  else if (barHeightMm < minHeight - 0.05) verdict = "low";
  return { verdict, minHeight, spec };
}

/** Adds (or replaces) the resolution of a PNG, so it prints at its real size. */
export function withPngDpi(png: Uint8Array, dpi: number): Uint8Array {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const perMetre = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const cv = new DataView(chunk.buffer);
  cv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);
  cv.setUint32(8, perMetre);
  cv.setUint32(12, perMetre);
  chunk[16] = 1;
  cv.setUint32(17, crc32(chunk.subarray(4, 17)));
  const parts: Uint8Array[] = [png.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= png.length) {
    const len = view.getUint32(at) + 12;
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type !== "pHYs") parts.push(png.subarray(at, at + len));
    if (type === "IHDR") parts.push(chunk);
    at += len;
  }
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}
