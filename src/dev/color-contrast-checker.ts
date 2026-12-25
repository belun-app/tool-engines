/**
 * WCAG 2 contrast ratio between two colours, with the AA and AAA verdicts for normal and
 * large text and the 3:1 non-text check.
 *
 * Input is any CSS colour of the sRGB family: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba()
 * and hsl()/hsla() in comma or space syntax, and the CSS named colours. A colour with alpha is
 * flattened before it is measured: the text over the background, the background over white
 * (what is under a see-through background is unknown, white is the page default). The ratio is
 * truncated to two decimals, never rounded up, so "4.50:1" is shown only for a pair that passes
 * the 4.5:1 threshold (WCAG: 4.499:1 does not meet 4.5:1).
 */

import { CSS_NAMED_COLORS } from "../image/image-color-picker.js";

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/** A parsed colour: 0–255 integer channels and alpha 0–1. */
export interface RgbaColor extends RgbColor {
  a: number;
}

export interface ContrastResult {
  /** Both colours were understood. */
  valid: boolean;
  foregroundValid: boolean;
  backgroundValid: boolean;
  /** Ratio truncated to two decimals (4.4983 → 4.49). */
  ratio: number;
  /** The unrounded ratio the verdicts are taken from. */
  exactRatio: number;
  ratioText: string;
  aaNormal: boolean;
  aaLarge: boolean;
  aaaNormal: boolean;
  aaaLarge: boolean;
  uiComponents: boolean;
  /** The colours that were measured, after flattening any alpha. */
  foregroundHex: string;
  backgroundHex: string;
  /** Alpha of the colours as typed (1 = opaque). */
  foregroundAlpha: number;
  backgroundAlpha: number;
}

export const THRESHOLDS = {
  aaNormal: 4.5,
  aaLarge: 3,
  aaaNormal: 7,
  aaaLarge: 4.5,
  uiComponents: 3,
} as const;

const NAMED = new Map<string, string>(CSS_NAMED_COLORS.map(([name, hex]) => [name, hex]));

const NUMBER = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/;

interface Token {
  value: number;
  unit: string;
}

function token(text: string): Token | null {
  const m = text.match(NUMBER);
  if (!m) return null;
  const value = Number(m[1]);
  return Number.isFinite(value) ? { value, unit: m[2] ?? "" } : null;
}

/** "10, 20, 30, 0.5" or "10 20 30 / 50%" → the argument strings, or null. */
function splitArgs(body: string): string[] | null {
  const text = body.trim();
  if (!text) return null;
  if (text.includes(",")) {
    const parts = text.split(",").map((p) => p.trim());
    if (parts.length < 3 || parts.length > 4 || parts.some((p) => !p || /\s/.test(p))) return null;
    return parts;
  }
  const [main, alpha, ...rest] = text.split("/");
  if (rest.length) return null;
  const parts = main.trim().split(/\s+/);
  if (parts.length !== 3 || !parts[0]) return null;
  if (alpha !== undefined) {
    const a = alpha.trim();
    if (!a || /\s/.test(a)) return null;
    parts.push(a);
  }
  return parts;
}

function alphaOf(text: string | undefined): number | null {
  if (text === undefined) return 1;
  const t = token(text);
  if (!t || (t.unit && t.unit !== "%")) return null;
  const a = t.unit === "%" ? t.value / 100 : t.value;
  return a >= 0 && a <= 1 ? a : null;
}

function rgbChannel(text: string): number | null {
  const t = token(text);
  if (!t || (t.unit && t.unit !== "%")) return null;
  const v = t.unit === "%" ? (t.value / 100) * 255 : t.value;
  if (t.unit === "%" ? t.value < 0 || t.value > 100 : v < 0 || v > 255) return null;
  return Math.round(v);
}

function hue(text: string): number | null {
  const t = token(text);
  if (!t || t.unit === "%") return null;
  const deg =
    t.unit === "turn"
      ? t.value * 360
      : t.unit === "rad"
        ? (t.value * 180) / Math.PI
        : t.unit === "grad"
          ? t.value * 0.9
          : t.value;
  return ((deg % 360) + 360) % 360;
}

function percent(text: string): number | null {
  const t = token(text);
  if (!t || (t.unit && t.unit !== "%")) return null;
  return t.value >= 0 && t.value <= 100 ? t.value / 100 : null;
}

function hslToRgb(h: number, s: number, l: number): RgbColor {
  // CSS Color 4, §7.1 (hslToRgb sample code).
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
  };
  return { r: f(0), g: f(8), b: f(4) };
}

function fromHex(hex: string): RgbaColor {
  const full =
    hex.length <= 4
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
    a: full.length === 8 ? Number.parseInt(full.slice(6, 8), 16) / 255 : 1,
  };
}

/**
 * Reads one CSS colour. Returns null for anything else, including out-of-range channels
 * (rgb(256, 0, 0)), an unclosed bracket and colour spaces outside sRGB (oklch(), lab()).
 */
export function parseColor(input: string): RgbaColor | null {
  const value = input.trim().toLowerCase();
  if (!value) return null;

  if (value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const named = NAMED.get(value);
  if (named) return fromHex(named.slice(1).toLowerCase());

  const hexMatch = value.match(/^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hexMatch) return fromHex(hexMatch[1]);

  const fn = value.match(/^(rgba?|hsla?)\((.*)\)$/);
  if (!fn) return null;
  const args = splitArgs(fn[2]);
  if (!args) return null;
  const a = alphaOf(args[3]);
  if (a === null) return null;

  if (fn[1].startsWith("rgb")) {
    const [r, g, b] = args.slice(0, 3).map(rgbChannel);
    if (r === null || g === null || b === null) return null;
    return { r, g, b, a };
  }
  const h = hue(args[0]);
  const s = percent(args[1]);
  const l = percent(args[2]);
  if (h === null || s === null || l === null) return null;
  return { ...hslToRgb(h, s, l), a };
}

export function toHex(color: RgbColor): string {
  const part = (n: number) => Math.round(n).toString(16).padStart(2, "0");
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}

/** Source-over compositing of `top` (with its alpha) onto an opaque `bottom`, 8-bit result. */
export function blend(top: RgbaColor, bottom: RgbColor): RgbColor {
  const mix = (t: number, b: number) => Math.round(t * top.a + b * (1 - top.a));
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b) };
}

export function relativeLuminance(color: RgbColor): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

export function contrastRatio(a: RgbColor, b: RgbColor): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

// The display truncation and the verdicts use the same tolerance for float noise
// (white on black is 20.999999999999996 in floating point), so a shown "4.50:1" always passes.
const EPS = 1e-9;

/** 4.4983 → 4.49: the shown ratio never reaches a threshold the pair misses. */
export function truncateRatio(raw: number): number {
  return Math.floor((raw + EPS) * 100) / 100;
}

const WHITE: RgbColor = { r: 255, g: 255, b: 255 };

export function checkContrast(foreground: string, background: string): ContrastResult {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  if (!fg || !bg) {
    return {
      valid: false,
      foregroundValid: fg !== null,
      backgroundValid: bg !== null,
      ratio: 0,
      exactRatio: 0,
      ratioText: "—",
      aaNormal: false,
      aaLarge: false,
      aaaNormal: false,
      aaaLarge: false,
      uiComponents: false,
      foregroundHex: "",
      backgroundHex: "",
      foregroundAlpha: fg?.a ?? 1,
      backgroundAlpha: bg?.a ?? 1,
    };
  }

  const bgFlat = bg.a < 1 ? blend(bg, WHITE) : bg;
  const fgFlat = fg.a < 1 ? blend(fg, bgFlat) : fg;
  const raw = contrastRatio(fgFlat, bgFlat);
  const ratio = truncateRatio(raw);
  const pass = (threshold: number) => raw + EPS >= threshold;

  return {
    valid: true,
    foregroundValid: true,
    backgroundValid: true,
    ratio,
    exactRatio: raw,
    ratioText: `${ratio.toFixed(2)}:1`,
    aaNormal: pass(THRESHOLDS.aaNormal),
    aaLarge: pass(THRESHOLDS.aaLarge),
    aaaNormal: pass(THRESHOLDS.aaaNormal),
    aaaLarge: pass(THRESHOLDS.aaaLarge),
    uiComponents: pass(THRESHOLDS.uiComponents),
    foregroundHex: toHex(fgFlat),
    backgroundHex: toHex(bgFlat),
    foregroundAlpha: fg.a,
    backgroundAlpha: bg.a,
  };
}

/** sRGB 0–255 → HSL: hue in degrees, saturation and lightness 0–1, unrounded. */
export function rgbToHsl(color: RgbColor): { h: number; s: number; l: number } {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: Math.min(1, s), l };
}

/** The contrast levels the fix search aims at: large text and UI, AA, AAA. */
export const FIX_TARGETS = [3, 4.5, 7] as const;

export interface FixCandidate {
  /** Opaque #rrggbb. */
  hex: string;
  ratio: number;
  ratioText: string;
}

export interface ContrastFix {
  target: number;
  /** The pair as entered already reaches the target. */
  passes: boolean;
  /** Nearest text colour of the same hue and saturation that reaches the target, if any. */
  foreground: FixCandidate | null;
  /** Nearest background of the same hue and saturation that reaches the target, if any. */
  background: FixCandidate | null;
}

// 1/1000 of HSL lightness moves a channel by at most 0.51 of a byte, so no 8-bit colour of the
// hue is stepped over.
const L_STEP = 0.001;

/**
 * Walks the lightness of `base` away from its own, keeping hue and saturation, and returns the
 * nearest colour whose ratio (from `ratioOf`) reaches `target`, or null when no lightness of
 * that hue, black and white included, gets there. A tie between lighter and darker goes to the higher ratio.
 */
function nearestPassing(
  base: RgbColor,
  target: number,
  ratioOf: (candidate: RgbColor) => number,
): FixCandidate | null {
  const { h, s, l } = rgbToHsl(base);
  const steps = Math.ceil(1 / L_STEP);
  for (let i = 1; i <= steps; i++) {
    let best: { color: RgbColor; raw: number } | null = null;
    for (const next of [l - i * L_STEP, l + i * L_STEP]) {
      if (next < -L_STEP || next > 1 + L_STEP) continue;
      const color = hslToRgb(h, s, Math.min(1, Math.max(0, next)));
      const raw = ratioOf(color);
      if (raw + EPS >= target && (!best || raw > best.raw)) best = { color, raw };
    }
    if (best) {
      const ratio = truncateRatio(best.raw);
      return { hex: toHex(best.color), ratio, ratioText: `${ratio.toFixed(2)}:1` };
    }
    if (l - i * L_STEP < -L_STEP && l + i * L_STEP > 1 + L_STEP) break;
  }
  return null;
}

/**
 * The smallest lightness change of the text colour, and separately of the background, that
 * brings the pair to `target` (3, 4.5 or 7). Hue and saturation stay as they are, so a brand
 * colour keeps its tint. Suggestions are opaque: a see-through text colour is replaced by the
 * solid colour that passes; when only the background is changed, see-through text is blended
 * over each candidate background, as in checkContrast. Null when either colour is unreadable.
 */
export function suggestFix(
  foreground: string,
  background: string,
  target: number,
): ContrastFix | null {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  if (!fg || !bg || !(target > 1) || target > 21) return null;
  const bgFlat = bg.a < 1 ? blend(bg, WHITE) : bg;
  const fgFlat = fg.a < 1 ? blend(fg, bgFlat) : fg;
  if (contrastRatio(fgFlat, bgFlat) + EPS >= target) {
    return { target, passes: true, foreground: null, background: null };
  }
  return {
    target,
    passes: false,
    foreground: nearestPassing(fgFlat, target, (c) => contrastRatio(c, bgFlat)),
    background: nearestPassing(bgFlat, target, (c) =>
      contrastRatio(fg.a < 1 ? blend(fg, c) : fg, c),
    ),
  };
}

/** Longest colour a link may carry; longer values are ignored, not cut. */
const QUERY_MAX = 64;

/**
 * "?fg=767676&bg=ffffff" for a link to the pair. An opaque colour goes as bare hex (no "#",
 * which a URL would have to escape); one with alpha, or one that does not parse, as typed.
 */
export function pairQuery(foreground: string, background: string): string {
  const value = (input: string) => {
    const c = parseColor(input);
    return c && c.a === 1 ? toHex(c).slice(1) : input.trim();
  };
  return `?${new URLSearchParams({ fg: value(foreground), bg: value(background) })}`;
}

/** Reads `fg` and `bg` from a query string; a missing, empty or over-long value is undefined. */
export function readPairQuery(search: string): { fg?: string; bg?: string } {
  const params = new URLSearchParams(search);
  const read = (key: string) => {
    const v = params.get(key)?.trim();
    return v && v.length <= QUERY_MAX ? v : undefined;
  };
  return { fg: read("fg"), bg: read("bg") };
}
