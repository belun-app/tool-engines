/**
 * Aspect ratio arithmetic: reduces a width and height to a ratio, solves a missing
 * dimension, names the closest standard format, reads a format typed as text
 * ("16 на 9", "1920x1080", "4K") and works out what crop, bars or stretch it takes
 * to move a frame into another format.
 */

import { type NumLang, parseDecimal } from "../_num.js";

export interface AspectRatioResult {
  ratioWidth: number;
  ratioHeight: number;
  ratioString: string;
  /** Whole pixels; null when there is no new width or the height rounds to 0. */
  scaledHeight: number | null;
  /** Whole pixels; null when there is no new height or the width rounds to 0. */
  scaledWidth: number | null;
  /** Width ÷ height (1.7778 for 16:9), or 0 for invalid input. */
  decimal: number;
  /**
   * The named format this ratio is sold as, when it differs from the reduced
   * ratio: 64:27 → ≈ 21:9, 8:5 → = 16:10. Null when the reduced ratio already
   * is the name (16:9) or nothing common is close.
   */
  nearest: NearestAspectRatio | null;
}

export interface NearestAspectRatio {
  label: string;
  /** True when the ratio is exactly this format (8:5 is exactly 16:10). */
  exact: boolean;
}

/** Formats people name screens, video and photos by (landscape and portrait). */
export const COMMON_ASPECT_RATIOS: ReadonlyArray<{ label: string; w: number; h: number }> = [
  { label: "16:9", w: 16, h: 9 },
  { label: "16:10", w: 16, h: 10 },
  { label: "21:9", w: 21, h: 9 },
  { label: "32:9", w: 32, h: 9 },
  // Phone screens held sideways.
  { label: "19.5:9", w: 19.5, h: 9 },
  { label: "20:9", w: 20, h: 9 },
  { label: "4:3", w: 4, h: 3 },
  { label: "3:2", w: 3, h: 2 },
  { label: "5:4", w: 5, h: 4 },
  { label: "1:1", w: 1, h: 1 },
  { label: "9:16", w: 9, h: 16 },
  { label: "10:16", w: 10, h: 16 },
  { label: "3:4", w: 3, h: 4 },
  { label: "2:3", w: 2, h: 3 },
  { label: "4:5", w: 4, h: 5 },
  { label: "9:19.5", w: 9, h: 19.5 },
  { label: "9:20", w: 9, h: 20 },
];

/**
 * How far (relative) a ratio may be from a named format and still be called
 * by its name. 3 % covers the "21:9" family (2560×1080 is 2.370, 3440×1440 is
 * 2.389, 21:9 itself is 2.333) and 1366×768 as 16:9, while 16:9 vs 16:10 (11 %)
 * and 4:3 vs 5:4 (6.7 %) stay apart.
 */
export const NEAREST_TOLERANCE = 0.03;

/** The closest named format within NEAREST_TOLERANCE, or null. */
export function nearestAspectRatio(width: number, height: number): NearestAspectRatio | null {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width / height)) return null;
  const ratio = width / height;
  let best: { label: string; diff: number } | null = null;
  for (const c of COMMON_ASPECT_RATIOS) {
    const diff = Math.abs(ratio - c.w / c.h) / (c.w / c.h);
    if (diff <= NEAREST_TOLERANCE && (!best || diff < best.diff)) best = { label: c.label, diff };
  }
  if (!best) return null;
  return { label: best.label, exact: best.diff < 1e-9 };
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function calcAspectRatio(
  origWidth: number,
  origHeight: number,
  newWidth: number | null = null,
  newHeight: number | null = null,
): AspectRatioResult {
  if (
    !Number.isFinite(origWidth) ||
    !Number.isFinite(origHeight) ||
    origWidth <= 0 ||
    origHeight <= 0
  ) {
    return {
      ratioWidth: 0,
      ratioHeight: 0,
      ratioString: "—",
      scaledHeight: null,
      scaledWidth: null,
      decimal: 0,
      nearest: null,
    };
  }

  // Decimal sizes (1.5 × 2.5 in, 0.4 × 1 m) are scaled to whole numbers before the gcd,
  // so the ratio is their true one (3:5), not that of the rounded values (2:3, 0:1).
  const decimals = (n: number) => {
    const s = String(n);
    if (s.includes("e")) return 6;
    return Math.min(6, s.split(".")[1]?.length ?? 0);
  };
  const scale = 10 ** Math.max(decimals(origWidth), decimals(origHeight));
  const iw = Math.round(origWidth * scale);
  const ih = Math.round(origHeight * scale);
  const d = gcd(iw, ih);
  const rw = iw / d;
  const rh = ih / d;

  let scaledHeight: number | null = null;
  let scaledWidth: number | null = null;

  if (newWidth !== null && Number.isFinite(newWidth) && newWidth > 0) {
    scaledHeight = Math.round((newWidth * origHeight) / origWidth) || null;
  }

  if (newHeight !== null && Number.isFinite(newHeight) && newHeight > 0) {
    scaledWidth = Math.round((newHeight * origWidth) / origHeight) || null;
  }

  const ratioString = `${rw}:${rh}`;
  const near = nearestAspectRatio(origWidth, origHeight);

  return {
    ratioWidth: rw,
    ratioHeight: rh,
    ratioString,
    scaledHeight,
    scaledWidth,
    decimal: origWidth / origHeight,
    nearest: near && near.label !== ratioString ? near : null,
  };
}

/** A format read from text: a shape (16:9) or an exact size in pixels (1920×1080). */
export interface ParsedFormat {
  kind: "ratio" | "size";
  width: number;
  height: number;
}

/**
 * Both sides whole and at least this big: the text is a size in pixels, not a ratio.
 * 320×240 is a size; 16:9, 10×15 (paper) and 239:100 are ratios.
 */
export const MIN_PIXEL_SIDE = 200;

const NAMED_SIZES: ReadonlyMap<string, readonly [number, number]> = new Map([
  ["360p", [640, 360]],
  ["480p", [854, 480]],
  ["720p", [1280, 720]],
  ["hd", [1280, 720]],
  ["1080p", [1920, 1080]],
  ["fhd", [1920, 1080]],
  ["fullhd", [1920, 1080]],
  ["фуллхд", [1920, 1080]],
  ["1440p", [2560, 1440]],
  ["qhd", [2560, 1440]],
  ["2k", [2560, 1440]],
  ["2к", [2560, 1440]],
  ["2160p", [3840, 2160]],
  ["uhd", [3840, 2160]],
  ["4k", [3840, 2160]],
  ["4к", [3840, 2160]],
  ["4320p", [7680, 4320]],
  ["8k", [7680, 4320]],
  ["8к", [7680, 4320]],
] as const);

// ":" "/" "×" "*", Latin x and Cyrillic х between numbers, or a word: "16 на 9", "16 by 9".
const PAIR_SEPARATOR = /\s*[:/×*xх]\s*|\s+(?:на|к|by|to)\s+/i;
// Units are dropped before the split: the x in "1920px" is not a separator.
const UNITS = /(\d)\s*(?:px|pixels?|пкс|пикс(?:ел(?:ь|я|ей|и))?|cm|см|mm|мм)\.?(?=$|[\s:/×*xх])/gi;
/** "640 480": two whole numbers of 3–5 digits, the first one at least 200. */
const SPACED_SIZE = /^([2-9]\d{2}|\d{4,5})\s+(\d{3,5})$/;

/** True for a whole-pixel size (both sides integer and ≥ MIN_PIXEL_SIDE). */
export function isPixelSize(width: number, height: number): boolean {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= MIN_PIXEL_SIDE &&
    height >= MIN_PIXEL_SIDE
  );
}

/** One side: "1920", "1080px", "1 920 px", "3,5 см". Null when it is not a number above zero. */
export function parseSide(text: string, lang: NumLang = "en"): number | null {
  const r = parseDecimal(text.trim().replace(UNITS, "$1"), lang);
  return r.ok && r.value > 0 ? r.value : null;
}

/**
 * Reads "16:9", "16/9", "16 на 9", "1920x1080", "1920×1080 px", "1920 1080",
 * "2,39:1", "1.85" (= 1.85:1), "1080p", "4K", "Full HD". Null when it is none of these.
 */
export function parseFormat(text: string, lang: NumLang = "en"): ParsedFormat | null {
  const s = text.trim().replace(UNITS, "$1").trim();
  if (s === "") return null;

  const named = NAMED_SIZES.get(s.toLowerCase().replace(/[\s-]+/g, ""));
  if (named) return { kind: "size", width: named[0], height: named[1] };

  const num = (part: string): number => {
    const r = parseDecimal(part, lang);
    return r.ok && r.value > 0 ? r.value : Number.NaN;
  };
  const pair = (a: string, b: string): ParsedFormat | null => {
    const width = num(a);
    const height = num(b);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    return { kind: isPixelSize(width, height) ? "size" : "ratio", width, height };
  };

  const parts = s.split(PAIR_SEPARATOR);
  if (parts.length === 2) return pair(parts[0], parts[1]);
  if (parts.length > 2) return null;

  // Two numbers with only a space between: "640 480" is a size, but "1 920" is one
  // grouped number and says nothing; "16 9" cannot be grouped, so it is a pair.
  const spaced = SPACED_SIZE.exec(s);
  if (spaced) return pair(spaced[1], spaced[2]);
  const whole = num(s);
  if (!Number.isFinite(whole)) {
    const words = s.split(/\s+/);
    return words.length === 2 ? pair(words[0], words[1]) : null;
  }

  // A lone decimal is a ratio to one: "1,85" → 1.85:1. A lone integer says nothing.
  if (/[.,]/.test(s) && whole <= 10) return { kind: "ratio", width: whole, height: 1 };
  return null;
}

/** Largest crop of a frame that has the target shape. */
export interface CropResult {
  width: number;
  height: number;
  /** Which side gets shorter; null when the shapes already match. */
  axis: "width" | "height" | null;
  /** Pixels cut from that side, both edges together. */
  removed: number;
  /** Share of the picture that is lost, 0…1 (exact, before rounding). */
  lost: number;
}

/** Same shape within a rounding error: cross products instead of two divisions. */
function sameShape(w: number, h: number, rw: number, rh: number): boolean {
  const a = w * rh;
  const b = h * rw;
  return Math.abs(a - b) <= 1e-9 * Math.max(a, b);
}

function valid(...values: number[]): boolean {
  return values.every((v) => Number.isFinite(v) && v > 0);
}

export function cropToRatio(w: number, h: number, rw: number, rh: number): CropResult | null {
  if (!valid(w, h, rw, rh)) return null;
  if (sameShape(w, h, rw, rh)) return { width: w, height: h, axis: null, removed: 0, lost: 0 };
  if (rw * h > rh * w) {
    // Target is wider: keep the width, cut the height.
    const exact = (w * rh) / rw;
    const height = Math.max(1, Math.round(exact));
    return { width: w, height, axis: "height", removed: h - height, lost: 1 - exact / h };
  }
  const exact = (h * rw) / rh;
  const width = Math.max(1, Math.round(exact));
  return { width, height: h, axis: "width", removed: w - width, lost: 1 - exact / w };
}

/** A frame placed whole on a canvas, with bars on two sides. */
export interface PadResult {
  canvasWidth: number;
  canvasHeight: number;
  frameWidth: number;
  frameHeight: number;
  /** "sides" = left and right (pillarbox), "topBottom" = letterbox, null = no bars. */
  bars: "sides" | "topBottom" | null;
  /** The two bars; they differ by one pixel when the free space is odd. */
  before: number;
  after: number;
}

function withBars(cw: number, ch: number, fw: number, fh: number): PadResult {
  const freeX = Math.max(0, cw - fw);
  const freeY = Math.max(0, ch - fh);
  const free = Math.max(freeX, freeY);
  const before = Math.floor(free / 2);
  return {
    canvasWidth: cw,
    canvasHeight: ch,
    frameWidth: fw,
    frameHeight: fh,
    bars: free === 0 ? null : freeX > freeY ? "sides" : "topBottom",
    before,
    after: free - before,
  };
}

/** Fits the whole frame into a canvas of exactly cw × ch. */
export function padToCanvas(w: number, h: number, cw: number, ch: number): PadResult | null {
  if (!valid(w, h, cw, ch)) return null;
  if (sameShape(w, h, cw, ch)) return withBars(cw, ch, cw, ch);
  if (w * ch > h * cw) return withBars(cw, ch, cw, Math.max(1, Math.round((cw * h) / w)));
  return withBars(cw, ch, Math.max(1, Math.round((ch * w) / h)), ch);
}

/** The smallest canvas of shape rw:rh that holds the frame at its own size. */
export function padToRatio(w: number, h: number, rw: number, rh: number): PadResult | null {
  if (!valid(w, h, rw, rh)) return null;
  if (sameShape(w, h, rw, rh)) return withBars(w, h, w, h);
  if (rw * h > rh * w) return withBars(Math.round((h * rw) / rh), h, w, h);
  return withBars(w, Math.round((w * rh) / rw), w, h);
}

export interface FitResult {
  /** The shapes match: nothing to crop, pad or stretch. */
  same: boolean;
  crop: CropResult;
  pad: PadResult;
  /** How many times wider (> 1) or narrower (< 1) things look when stretched. */
  stretch: number;
  /**
   * For an exact target size: how much the crop must be enlarged (> 1, sharpness drops)
   * or reduced (< 1) to reach it. Null for a bare ratio.
   */
  cropScale: number | null;
}

/** Everything it takes to move a w × h frame into another format. */
export function fitToFormat(w: number, h: number, target: ParsedFormat): FitResult | null {
  const { width: tw, height: th } = target;
  const crop = cropToRatio(w, h, tw, th);
  const isSize = target.kind === "size";
  const pad = isSize ? padToCanvas(w, h, tw, th) : padToRatio(w, h, tw, th);
  if (!crop || !pad) return null;
  return {
    same: crop.axis === null,
    crop,
    pad,
    stretch: (tw * h) / (th * w),
    cropScale: isSize ? Math.max(tw / w, th / h) : null,
  };
}

/**
 * The closest size with both sides even, which 4:2:0 video (H.264, HEVC, most MP4)
 * needs. One side is given, the other follows the ratio; null for invalid input.
 */
export function evenSize(
  ratioWidth: number,
  ratioHeight: number,
  target: { width: number } | { height: number },
): { width: number; height: number } | null {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  if ("width" in target) {
    if (!valid(ratioWidth, ratioHeight, target.width)) return null;
    const width = even(target.width);
    return { width, height: even((width * ratioHeight) / ratioWidth) };
  }
  if (!valid(ratioWidth, ratioHeight, target.height)) return null;
  const height = even(target.height);
  return { width: even((height * ratioWidth) / ratioHeight), height };
}

/** Pixels needed to print `cm` centimetres at `dpi`. */
export function printPixels(cm: number, dpi: number): number {
  return Math.round((cm / 2.54) * dpi);
}
