/**
 * Text as a picture reflected in a mirror, top to bottom or turned 180°, at a physical size:
 * layout in millimetres, SVG markup, the transform matrix and a PNG density patch.
 *
 * Pure and DOM-free: the browser mount measures the text with canvas and passes the widths in.
 */

import { crc32 } from "../_zip.js";

export type Reflection = "mirror" | "vertical" | "rotate" | "none";

export const REFLECTIONS: readonly Reflection[] = ["mirror", "vertical", "rotate", "none"];

/** Canvas / SVG matrix (a, b, c, d, e, f) that reflects a box of the given size onto itself. */
export function reflectionMatrix(
  reflection: Reflection,
  width: number,
  height: number,
): [number, number, number, number, number, number] {
  switch (reflection) {
    case "mirror":
      return [-1, 0, 0, 1, width, 0];
    case "vertical":
      return [1, 0, 0, -1, 0, height];
    case "rotate":
      return [-1, 0, 0, -1, width, height];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

/** Measurements of the text at a font size of 1 unit. */
export interface FontMetrics {
  /** Height of a capital letter, e.g. 0.716 for Arial. */
  capHeight: number;
  /** How far the tallest glyph reaches above the baseline. */
  ascent: number;
  /** How far the lowest glyph reaches below the baseline. */
  descent: number;
  /** Ink of every line relative to its start: left edge (may be negative) and right edge. */
  lines: ReadonlyArray<{ left: number; right: number }>;
}

export interface PictureLayout {
  /** Font size in millimetres. */
  fontMm: number;
  widthMm: number;
  heightMm: number;
  /** Baseline and start of every line inside the box, millimetres, before the reflection. */
  lines: ReadonlyArray<{ x: number; y: number }>;
}

const LINE_HEIGHT = 1.25;
/** Margin around the ink, as a share of the capital height. */
const MARGIN = 0.12;

/** Centred lines, sized so that a capital letter is `letterMm` tall. */
export function layoutPicture(metrics: FontMetrics, letterMm: number): PictureLayout {
  const fontMm = letterMm / metrics.capHeight;
  const margin = letterMm * MARGIN;
  const inner = Math.max(...metrics.lines.map((l) => l.right - l.left), 0) * fontMm;
  const step = LINE_HEIGHT * fontMm;
  const rows = Math.max(metrics.lines.length, 1);
  return {
    fontMm,
    widthMm: inner + margin * 2,
    heightMm: (metrics.ascent + metrics.descent) * fontMm + step * (rows - 1) + margin * 2,
    lines: metrics.lines.map((l, i) => ({
      x: margin + (inner - (l.right - l.left) * fontMm) / 2 - l.left * fontMm,
      y: margin + metrics.ascent * fontMm + step * i,
    })),
  };
}

export const MM_PER_INCH = 25.4;
/** Canvas limits every current browser accepts (iOS Safari is the strictest on area). */
const MAX_SIDE_PX = 8192;
const MAX_AREA_PX = 16_000_000;

/** Pixel size at the wanted density, lowered when the canvas would be too big. */
export function pixelSize(
  widthMm: number,
  heightMm: number,
  wantedDpi = 300,
): { width: number; height: number; dpi: number } {
  const wIn = widthMm / MM_PER_INCH;
  const hIn = heightMm / MM_PER_INCH;
  const dpi = Math.min(
    wantedDpi,
    MAX_SIDE_PX / wIn,
    MAX_SIDE_PX / hIn,
    Math.sqrt(MAX_AREA_PX / (wIn * hIn)),
  );
  return {
    width: Math.max(1, Math.floor(wIn * dpi)),
    height: Math.max(1, Math.floor(hIn * dpi)),
    dpi,
  };
}

const escapeXml = (s: string): string =>
  s
    // Control characters other than tab are not allowed in XML 1.0 at all.
    .replace(/\p{Cc}/gu, (c) => (c === "\t" ? " " : ""))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const num = (n: number): string => String(Math.round(n * 1000) / 1000);

export interface SvgStyle {
  fontFamily: string;
  bold: boolean;
  color: string;
  /** Background colour, or null for a transparent one. */
  background: string | null;
}

/** SVG in millimetres: every letter is a real reflection, not a look-alike character. */
export function buildPictureSvg(
  lines: readonly string[],
  layout: PictureLayout,
  reflection: Reflection,
  style: SvgStyle,
): string {
  const w = num(layout.widthMm);
  const h = num(layout.heightMm);
  const matrix = reflectionMatrix(reflection, layout.widthMm, layout.heightMm).map(num).join(" ");
  const rows = lines.map((line, i) => {
    const at = layout.lines[i];
    return `<text x="${num(at.x)}" y="${num(at.y)}" xml:space="preserve">${escapeXml(line)}</text>`;
  });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">`,
    ...(style.background
      ? [`<rect width="${w}" height="${h}" fill="${escapeXml(style.background)}"/>`]
      : []),
    `<g transform="matrix(${matrix})" fill="${escapeXml(style.color)}" font-family="${escapeXml(
      style.fontFamily,
    )}" font-size="${num(layout.fontMm)}" font-weight="${style.bold ? 700 : 400}">`,
    ...rows,
    "</g>",
    "</svg>",
    "",
  ].join("\n");
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Writes the density into a PNG (pHYs chunk), so Word and printers open it at its physical size.
 * Returns the input unchanged if it is not a PNG.
 */
export function setPngDpi(png: Uint8Array, dpi: number): Uint8Array {
  if (png.length < 33 || PNG_SIGNATURE.some((b, i) => png[i] !== b)) return png;
  const perMetre = Math.max(1, Math.round((dpi / MM_PER_INCH) * 1000));
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  view.setUint32(8, perMetre);
  view.setUint32(12, perMetre);
  chunk[16] = 1; // pixels per metre
  view.setUint32(17, crc32(chunk.subarray(4, 17)));

  // Drop a density chunk the encoder may have written, then insert ours right after IHDR.
  const parts: Uint8Array[] = [png.subarray(0, 33), chunk];
  const source = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let pos = 33;
  while (pos + 12 <= png.length) {
    const end = pos + 12 + source.getUint32(pos);
    if (end > png.length) break;
    if (String.fromCharCode(...png.subarray(pos + 4, pos + 8)) !== "pHYs") {
      parts.push(png.subarray(pos, end));
    }
    pos = end;
  }
  if (pos < png.length) parts.push(png.subarray(pos));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
