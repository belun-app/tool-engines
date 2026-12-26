/**
 * Turns freehand pen strokes into an SVG signature: stroke cleanup, smoothed path data, the
 * bounding box and the SVG document.
 */

export interface SignaturePoint {
  x: number;
  y: number;
}

export interface SignatureStroke {
  points: SignaturePoint[];
  color: string;
  width: number;
}

export interface SignatureBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  empty: boolean;
}

export interface SignatureStats {
  strokes: number;
  points: number;
  empty: boolean;
}

function isPoint(p: SignaturePoint | undefined): p is SignaturePoint {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

/** Drops non-finite points and collapses duplicates that sit closer than `minDistance`. */
export function cleanStroke(points: SignaturePoint[], minDistance = 0.6): SignaturePoint[] {
  if (!Array.isArray(points)) return [];
  const out: SignaturePoint[] = [];
  for (const point of points) {
    if (!isPoint(point)) continue;
    const last = out[out.length - 1];
    if (last) {
      const dx = point.x - last.x;
      const dy = point.y - last.y;
      if (Math.hypot(dx, dy) < minDistance) continue;
    }
    out.push({ x: point.x, y: point.y });
  }
  return out;
}

/**
 * Builds an SVG/Canvas path string for one stroke. Consecutive points are joined
 * with quadratic curves through their midpoints, which is what turns a jittery
 * mouse trail into a line that looks like ink.
 */
export function strokeToPathData(points: SignaturePoint[], precision = 2): string {
  const pts = cleanStroke(points, 0);
  if (pts.length === 0) return "";

  const n = (value: number) => Number(value.toFixed(precision)).toString();

  if (pts.length === 1) {
    const p = pts[0];
    return `M ${n(p.x)} ${n(p.y)} L ${n(p.x + 0.01)} ${n(p.y)}`;
  }

  if (pts.length === 2) {
    return `M ${n(pts[0].x)} ${n(pts[0].y)} L ${n(pts[1].x)} ${n(pts[1].y)}`;
  }

  let d = `M ${n(pts[0].x)} ${n(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const current = pts[i];
    const next = pts[i + 1];
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    d += ` Q ${n(current.x)} ${n(current.y)} ${n(midX)} ${n(midY)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${n(last.x)} ${n(last.y)}`;
  return d;
}

/** Tightest box containing every stroke, grown by half the pen width plus `padding`. */
export function signatureBounds(strokes: SignatureStroke[], padding = 0): SignatureBounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let found = false;

  for (const stroke of strokes ?? []) {
    const half = Math.max(0, Number.isFinite(stroke?.width) ? stroke.width : 0) / 2;
    for (const point of stroke?.points ?? []) {
      if (!isPoint(point)) continue;
      found = true;
      if (point.x - half < minX) minX = point.x - half;
      if (point.y - half < minY) minY = point.y - half;
      if (point.x + half > maxX) maxX = point.x + half;
      if (point.y + half > maxY) maxY = point.y + half;
    }
  }

  if (!found) return { x: 0, y: 0, width: 0, height: 0, empty: true };

  const pad = Math.max(0, padding);
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(1, maxX - minX + pad * 2),
    height: Math.max(1, maxY - minY + pad * 2),
    empty: false,
  };
}

export function signatureStats(strokes: SignatureStroke[]): SignatureStats {
  let points = 0;
  let drawn = 0;
  for (const stroke of strokes ?? []) {
    const count = (stroke?.points ?? []).filter(isPoint).length;
    if (count > 0) drawn++;
    points += count;
  }
  return { strokes: drawn, points, empty: points === 0 };
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface SvgOptions {
  /** Solid background colour; omit or pass "transparent" for no background rect. */
  background?: string;
  /** Crop the viewBox to the ink instead of exporting the whole canvas. */
  trim?: boolean;
  /** Extra space around the ink when trimming, in canvas pixels. */
  padding?: number;
}

/** Serialises the strokes as a standalone SVG document. */
export function strokesToSvg(
  strokes: SignatureStroke[],
  canvasWidth: number,
  canvasHeight: number,
  options: SvgOptions = {},
): string {
  const { background, trim = false, padding = 8 } = options;
  const bounds = trim
    ? signatureBounds(strokes, padding)
    : { x: 0, y: 0, width: canvasWidth, height: canvasHeight, empty: false };

  const viewX = bounds.empty ? 0 : bounds.x;
  const viewY = bounds.empty ? 0 : bounds.y;
  const viewW = Math.max(1, Math.round(bounds.empty ? canvasWidth : bounds.width));
  const viewH = Math.max(1, Math.round(bounds.empty ? canvasHeight : bounds.height));

  const paths: string[] = [];
  for (const stroke of strokes ?? []) {
    const d = strokeToPathData(stroke?.points ?? []);
    if (!d) continue;
    const color = escapeAttr(stroke.color || "#000000");
    const width = Math.max(0.1, Number.isFinite(stroke.width) ? stroke.width : 1);
    const caps = 'stroke-linecap="round" stroke-linejoin="round"';
    paths.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" ${caps}/>`);
  }

  const rect =
    background && background !== "transparent"
      ? `<rect x="${viewX}" y="${viewY}" width="${viewW}" height="${viewH}" fill="${escapeAttr(background)}"/>`
      : "";

  const attrs = `width="${viewW}" height="${viewH}" viewBox="${viewX} ${viewY} ${viewW} ${viewH}"`;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>`;
  return `${open}${rect}${paths.join("")}</svg>`;
}

/** Filename for a downloaded signature, e.g. `signature-2026-08-06.png`. */
export function signatureFileName(extension: string, isoDate: string): string {
  const date = /^\d{4}-\d{2}-\d{2}/.exec(isoDate)?.[0] ?? "signature";
  const ext = extension.replace(/^\./, "").toLowerCase() || "png";
  return `signature-${date}.${ext}`;
}

// ---------------------------------------------------------------------------
// Drawing: a pen recorder that keeps every point inside the drawing area.
// ---------------------------------------------------------------------------

/** A stroke as the pad keeps it: strokes of one pen-down share a group, so Undo removes both. */
export interface PadStroke extends SignatureStroke {
  group: number;
}

export interface Pen {
  color: string;
  width: number;
}

/** Moves a point onto the nearest edge of a `width` × `height` box when it lies outside. */
export function clampPoint(point: SignaturePoint, width: number, height: number): SignaturePoint {
  return {
    x: Math.min(Math.max(point.x, 0), Math.max(0, width)),
    y: Math.min(Math.max(point.y, 0), Math.max(0, height)),
  };
}

function inside(point: SignaturePoint, width: number, height: number): boolean {
  return point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height;
}

/**
 * Records pointer input as strokes. A pen that leaves the area ends its stroke on the edge
 * and starts a new one where it comes back, so nothing is recorded where nothing is shown.
 */
export class SignaturePad {
  readonly strokes: PadStroke[] = [];
  private width: number;
  private height: number;
  private current: PadStroke | null = null;
  private pen: Pen | null = null;
  private group = 0;
  private outside = false;

  constructor(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
  }

  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  get drawing(): boolean {
    return this.pen !== null;
  }

  down(point: SignaturePoint, pen: Pen): void {
    if (!isPoint(point)) return;
    this.pen = { color: pen.color, width: Math.max(0.5, pen.width) };
    this.group++;
    this.outside = !inside(point, this.width, this.height);
    this.current = null;
    if (!this.outside) this.start(point);
  }

  /** Adds a point; returns true when something visible changed. */
  move(point: SignaturePoint): boolean {
    if (!this.pen || !isPoint(point)) return false;
    const isIn = inside(point, this.width, this.height);
    if (!isIn) {
      if (this.current && !this.outside) {
        this.add(clampPoint(point, this.width, this.height));
        this.current = null;
        this.outside = true;
        return true;
      }
      this.outside = true;
      return false;
    }
    if (this.outside || !this.current) {
      this.outside = false;
      this.start(point);
      return true;
    }
    return this.add(point);
  }

  up(): void {
    this.pen = null;
    this.current = null;
    this.outside = false;
  }

  /** Removes the last pen-down (one or more strokes). */
  undo(): void {
    this.up();
    const last = this.strokes[this.strokes.length - 1];
    if (!last) return;
    while (this.strokes.length > 0 && this.strokes[this.strokes.length - 1].group === last.group) {
      this.strokes.pop();
    }
  }

  clear(): void {
    this.up();
    this.strokes.length = 0;
  }

  /**
   * Fits the drawing into a new area size: points and pen widths are scaled by the smaller of
   * the two ratios, so the signature keeps its shape and stays inside.
   */
  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const k = Math.min(w / this.width, h / this.height);
    if (Number.isFinite(k) && k > 0 && k !== 1) {
      for (const stroke of this.strokes) {
        stroke.width *= k;
        for (const p of stroke.points) {
          p.x = Math.min(p.x * k, w);
          p.y = Math.min(p.y * k, h);
        }
      }
    }
    this.width = w;
    this.height = h;
  }

  private start(point: SignaturePoint): void {
    if (!this.pen) return;
    this.current = {
      points: [{ x: point.x, y: point.y }],
      color: this.pen.color,
      width: this.pen.width,
      group: this.group,
    };
    this.strokes.push(this.current);
  }

  private add(point: SignaturePoint): boolean {
    const stroke = this.current;
    if (!stroke) return false;
    const last = stroke.points[stroke.points.length - 1];
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.7) return false;
    stroke.points.push({ x: point.x, y: point.y });
    return true;
  }
}

// ---------------------------------------------------------------------------
// Typing: the handwriting fonts and the name check.
// ---------------------------------------------------------------------------

export interface SignatureFont {
  id: string;
  /** Font name shown on the button. */
  name: string;
  /** CSS family registered by the page (FontFace). */
  family: string;
  /** woff2 files under /fonts/signature/. */
  latin: string;
  cyrillic: string;
  /** Size in CSS px at which the font's capitals are roughly as tall as the others'. */
  size: number;
}

/** Handwriting fonts with Latin and Cyrillic letters (SIL Open Font License). */
export const SIGNATURE_FONTS: readonly SignatureFont[] = [
  {
    id: "great-vibes",
    name: "Great Vibes",
    family: "Signature Great Vibes",
    latin: "great-vibes-400-latin.woff2",
    cyrillic: "great-vibes-400-cyrillic.woff2",
    size: 64,
  },
  {
    id: "marck-script",
    name: "Marck Script",
    family: "Signature Marck Script",
    latin: "marck-script-400-latin.woff2",
    cyrillic: "marck-script-400-cyrillic.woff2",
    size: 58,
  },
  {
    id: "bad-script",
    name: "Bad Script",
    family: "Signature Bad Script",
    latin: "bad-script-400-latin.woff2",
    cyrillic: "bad-script-400-cyrillic.woff2",
    size: 50,
  },
  {
    id: "caveat",
    name: "Caveat",
    family: "Signature Caveat",
    latin: "caveat-400-700-latin.woff2",
    cyrillic: "caveat-400-700-cyrillic.woff2",
    size: 62,
  },
];

/** unicode-range of the latin and cyrillic woff2 subsets. */
export const LATIN_RANGE =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
export const CYRILLIC_RANGE = "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116";

export const NAME_MAX_LENGTH = 50;

const COVERED: readonly [number, number][] = [
  [0x20, 0x7e],
  [0xa0, 0xff],
  [0x131, 0x131],
  [0x152, 0x153],
  [0x2000, 0x206f],
  [0x20ac, 0x20ac],
  [0x2116, 0x2116],
  [0x2122, 0x2122],
  [0x301, 0x301],
  [0x400, 0x45f],
  [0x490, 0x491],
  [0x4b0, 0x4b1],
];

function covered(cp: number): boolean {
  for (const [lo, hi] of COVERED) if (cp >= lo && cp <= hi) return true;
  return false;
}

export type NameCheck =
  | { ok: true; text: string }
  | { ok: false; reason: "empty"; text: string }
  | { ok: false; reason: "too-long"; text: string; length: number }
  | { ok: false; reason: "unsupported"; text: string; chars: string[] };

/**
 * Normalises a typed name (NFC, single spaces, trimmed) and checks that the handwriting
 * fonts can draw every character of it.
 */
export function checkSignatureName(input: string): NameCheck {
  const text = String(input ?? "")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
  if (text === "") return { ok: false, reason: "empty", text };
  const chars = Array.from(text);
  if (chars.length > NAME_MAX_LENGTH) {
    return { ok: false, reason: "too-long", text, length: chars.length };
  }
  const missing: string[] = [];
  for (const ch of chars) {
    const cp = ch.codePointAt(0) ?? 0;
    if (!covered(cp) && !missing.includes(ch)) missing.push(ch);
  }
  if (missing.length > 0) return { ok: false, reason: "unsupported", text, chars: missing };
  return { ok: true, text };
}

/** Measured ink box of a line of text (canvas TextMetrics actualBoundingBox*). */
export interface TextBox {
  left: number;
  right: number;
  ascent: number;
  descent: number;
}

/**
 * Size of the image for a typed signature and where its baseline starts, so the whole ink
 * box (swashes included) fits with `padding` on every side.
 */
export function typedLayout(
  box: TextBox,
  padding: number,
): { width: number; height: number; x: number; y: number } {
  const v = (n: number) => (Number.isFinite(n) ? n : 0);
  const pad = Math.max(0, v(padding));
  const inkW = Math.max(1, v(box.left) + v(box.right));
  const inkH = Math.max(1, v(box.ascent) + v(box.descent));
  return {
    width: Math.ceil(inkW + pad * 2),
    height: Math.ceil(inkH + pad * 2),
    x: pad + v(box.left),
    y: pad + v(box.ascent),
  };
}

// ---------------------------------------------------------------------------
// From a photo: lift dark ink off light paper into a transparent image.
// ---------------------------------------------------------------------------

/** Longest side a photo is worked on at; bigger photos are scaled down first. */
export const PHOTO_MAX_SIDE = 2400;
/** Smallest photo side that still holds a readable signature. */
export const PHOTO_MIN_SIDE = 32;

/** Scales `width` × `height` down (never up) so the longer side is at most `max`. */
export function fitWithin(
  width: number,
  height: number,
  max = PHOTO_MAX_SIDE,
): { width: number; height: number; scale: number } {
  const long = Math.max(width, height);
  const scale = long > max ? max / long : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

export interface InkOptions {
  /** 0–100: higher keeps fainter ink (pencil, light pen); default 50. */
  sensitivity?: number;
  /** Paint all ink in this colour (#rrggbb); omit to keep the colour from the photo. */
  color?: string | null;
}

export interface InkResult {
  /** RGBA pixels, same size as the input; paper is fully transparent. */
  data: Uint8ClampedArray;
  width: number;
  height: number;
  /** Box around the kept ink, or null when no ink was found. */
  bounds: { x: number; y: number; width: number; height: number } | null;
  /** Share of the picture covered by ink, 0–1. */
  inkShare: number;
  /** Dots of dust and paper grain that were dropped. */
  specks: number;
}

function parseHex(color: string | null | undefined): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(String(color ?? "").trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function median9(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

/**
 * Separates ink from paper. The paper's brightness is estimated per block (the bright end of
 * each block, then a 3 × 3 median over neighbouring blocks), so shadows and uneven light do
 * not turn into ink. A pixel's opacity follows how much darker than the paper it is; specks
 * smaller than a pen dot are dropped.
 */
export function extractInk(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  options: InkOptions = {},
): InkResult {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const n = w * h;
  const out = new Uint8ClampedArray(n * 4);
  if (n === 0 || src.length < n * 4) {
    return { data: out, width: w, height: h, bounds: null, inkShare: 0, specks: 0 };
  }

  const s = Math.min(100, Math.max(0, Number(options.sensitivity ?? 50))) / 100;
  const lo = 0.32 - 0.24 * s;
  const hi = lo + 0.22 - 0.06 * s;
  const tint = parseHex(options.color);

  // Flatten onto white (a transparent pixel is paper) and take the brightness.
  const flat = (i: number, c: number) => {
    const a = src[i * 4 + 3] / 255;
    return src[i * 4 + c] * a + 255 * (1 - a);
  };
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = 0.299 * flat(i, 0) + 0.587 * flat(i, 1) + 0.114 * flat(i, 2);
  }

  // Paper colour per block: the mean of the brightest tenth of its pixels.
  const size = Math.max(16, Math.round(Math.max(w, h) / 20));
  const gw = Math.ceil(w / size);
  const gh = Math.ceil(h / size);
  const blockR = new Float32Array(gw * gh);
  const blockG = new Float32Array(gw * gh);
  const blockB = new Float32Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gw; bx++) {
      hist.fill(0);
      const x0 = bx * size;
      const y0 = by * size;
      const x1 = Math.min(w, x0 + size);
      const y1 = Math.min(h, y0 + size);
      let count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          hist[Math.min(255, Math.round(L[y * w + x]))]++;
          count++;
        }
      }
      let need = Math.max(1, Math.ceil(count * 0.1));
      let cut = 255;
      for (; cut > 0; cut--) {
        need -= hist[cut];
        if (need <= 0) break;
      }
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let k = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * w + x;
          if (Math.round(L[i]) >= cut) {
            sr += flat(i, 0);
            sg += flat(i, 1);
            sb += flat(i, 2);
            k++;
          }
        }
      }
      const j = by * gw + bx;
      blockR[j] = k ? sr / k : 255;
      blockG[j] = k ? sg / k : 255;
      blockB[j] = k ? sb / k : 255;
    }
  }

  // A block filled with ink takes the paper colour of its neighbours.
  const smooth = (grid: Float32Array) => {
    const res = new Float32Array(grid.length);
    for (let by = 0; by < gh; by++) {
      for (let bx = 0; bx < gw; bx++) {
        const vals: number[] = [];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const x = bx + dx;
            const y = by + dy;
            if (x >= 0 && y >= 0 && x < gw && y < gh) vals.push(grid[y * gw + x]);
          }
        }
        res[by * gw + bx] = median9(vals);
      }
    }
    return res;
  };
  const pr = smooth(blockR);
  const pg = smooth(blockG);
  const pb = smooth(blockB);

  // Opacity from darkness relative to the interpolated paper colour.
  const alpha = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / size - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / size - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const tx = fx - x0;
      const lerp = (g: Float32Array) =>
        (g[y0 * gw + x0] * (1 - tx) + g[y0 * gw + x1] * tx) * (1 - ty) +
        (g[y1 * gw + x0] * (1 - tx) + g[y1 * gw + x1] * tx) * ty;
      const br = lerp(pr);
      const bg = lerp(pg);
      const bb = lerp(pb);
      const i = y * w + x;
      const paper = Math.max(1, 0.299 * br + 0.587 * bg + 0.114 * bb);
      const dark = (paper - L[i]) / paper;
      const t = Math.min(1, Math.max(0, (dark - lo) / (hi - lo)));
      const a = Math.round(t * t * (3 - 2 * t) * 255);
      alpha[i] = a < 8 ? 0 : a;
      if (alpha[i] > 0) {
        const o = i * 4;
        if (tint) {
          out[o] = tint[0];
          out[o + 1] = tint[1];
          out[o + 2] = tint[2];
        } else {
          out[o] = (flat(i, 0) * 255) / Math.max(1, br);
          out[o + 1] = (flat(i, 1) * 255) / Math.max(1, bg);
          out[o + 2] = (flat(i, 2) * 255) / Math.max(1, bb);
        }
      }
    }
  }

  // Connected ink (8-neighbour) smaller than a pen dot is dust or paper grain.
  const solid = 96;
  const minArea = Math.max(6, Math.round(n / 120000));
  const label = new Int32Array(n);
  const keep = new Uint8Array(n);
  const stack = new Int32Array(n);
  const members: number[] = [];
  let specks = 0;
  let inkPixels = 0;
  let next = 0;
  for (let start = 0; start < n; start++) {
    if (alpha[start] < solid || label[start] !== 0) continue;
    next++;
    members.length = 0;
    let top = 0;
    stack[top++] = start;
    label[start] = next;
    while (top > 0) {
      const i = stack[--top];
      members.push(i);
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (alpha[j] >= solid && label[j] === 0) {
            label[j] = next;
            stack[top++] = j;
          }
        }
      }
    }
    if (members.length < minArea) {
      specks++;
    } else {
      inkPixels += members.length;
      for (const i of members) keep[i] = 1;
    }
  }

  // Faint pixels survive only next to kept ink (its anti-aliased edge), 2 px at most.
  const near = new Uint8Array(n);
  const rowPass = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = 0;
      for (let dx = -2; dx <= 2 && !hit; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < w && keep[y * w + xx]) hit = 1;
      }
      rowPass[y * w + x] = hit;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = 0;
      for (let dy = -2; dy <= 2 && !hit; dy++) {
        const yy = y + dy;
        if (yy >= 0 && yy < h && rowPass[yy * w + x]) hit = 1;
      }
      near[y * w + x] = hit;
    }
  }

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let i = 0; i < n; i++) {
    const a = keep[i] || near[i] ? alpha[i] : 0;
    out[i * 4 + 3] = a;
    if (a === 0) {
      out[i * 4] = 0;
      out[i * 4 + 1] = 0;
      out[i * 4 + 2] = 0;
      continue;
    }
    if (a >= 32) {
      const x = i % w;
      const y = (i - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const bounds =
    maxX >= 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null;
  return { data: out, width: w, height: h, bounds, inkShare: inkPixels / n, specks };
}

/** The ink box grown by `padding` and kept inside the picture. */
export function padBox(
  bounds: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
  padding: number,
): { x: number; y: number; width: number; height: number } {
  const p = Math.max(0, Math.round(padding));
  const x = Math.max(0, bounds.x - p);
  const y = Math.max(0, bounds.y - p);
  const x2 = Math.min(width, bounds.x + bounds.width + p);
  const y2 = Math.min(height, bounds.y + bounds.height + p);
  return { x, y, width: Math.max(1, x2 - x), height: Math.max(1, y2 - y) };
}

/** Drawn and typed signatures are saved at this many image pixels per screen pixel. */
export const EXPORT_SCALE = 3;
/** Empty margin kept around the ink when cropping, in screen pixels. */
export const TRIM_PADDING = 12;
