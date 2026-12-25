/**
 * Colour palettes from one base colour by the colour-wheel schemes, with a tint and shade
 * scale for every palette colour and export as CSS, SCSS, JSON or a Tailwind v4 theme.
 *
 * The base is any CSS colour of the sRGB family that the contrast checker reads: #rgb,
 * #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla() and the CSS named colours. Alpha is
 * dropped (a palette is a set of opaque colours) and reported, so the caller can say so.
 *
 * Hue schemes rotate the hue in HSL and keep the base's saturation and lightness; the base
 * swatch is the typed colour itself, never a round trip through HSL. Colours that round to
 * the same HEX are merged and counted in `merged`, so a gray (no hue to rotate) gives the base
 * alone; `gray` tells the caller why, and flags a nearly gray base whose swatches barely differ.
 *
 * Monochromatic keeps hue and saturation and spreads five lightness values 15 points apart,
 * the base among them, inside 5–95%; black and white stay at the dark or light end.
 */

import {
  type RgbColor,
  contrastRatio,
  parseColor,
  relativeLuminance,
  rgbToHsl,
  toHex,
} from "./color-contrast-checker.js";

export const SCHEMES = [
  "complementary",
  "split-complementary",
  "analogous",
  "triadic",
  "square",
  "tetradic",
  "monochromatic",
] as const;
export type Scheme = (typeof SCHEMES)[number];

/** Hue offsets in degrees from the base for every hue scheme, base first. */
export const SCHEME_OFFSETS: Record<Exclude<Scheme, "monochromatic">, readonly number[]> = {
  complementary: [0, 180],
  "split-complementary": [0, 150, 210],
  analogous: [0, -30, 30],
  triadic: [0, 120, 240],
  // Four hues 90° apart.
  square: [0, 90, 180, 270],
  // The rectangle: two complementary pairs 60° apart (double complementary).
  tetradic: [0, 60, 180, 240],
};

/** Lightness distance between monochromatic swatches, and the range they are kept in. */
export const MONO_STEP = 0.15;
export const MONO_MIN = 0.05;
export const MONO_MAX = 0.95;

/** Scale keys: 500 is the colour itself, 100–400 mix in white, 600–900 mix in black. */
export const SCALE_STEPS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export type ScaleStep = (typeof SCALE_STEPS)[number];

/** The two label colours a swatch can carry (the site's zinc-50 and zinc-900). */
export const LIGHT_TEXT = "#fafafa";
export const DARK_TEXT = "#18181b";

export interface ScaleColor {
  step: ScaleStep;
  hex: string;
  /** Text colour with the better contrast on this colour. */
  text: string;
}

export interface Swatch {
  hex: string;
  rgb: string;
  hsl: string;
  /** WCAG relative luminance 0–1. */
  luminance: number;
  /** Text colour (LIGHT_TEXT or DARK_TEXT) with the better contrast on this swatch. */
  text: string;
  /** Hue offset from the base in degrees (0 for the base and every monochromatic swatch). */
  offset: number;
  isBase: boolean;
  /** Tints, the colour itself and shades, 100 → 900. */
  scale: ScaleColor[];
}

export type PaletteError = "empty" | "invalid" | "transparent";

export interface PaletteResult {
  valid: boolean;
  error?: PaletteError;
  /** The base as #rrggbb (alpha dropped), "" when invalid. */
  baseHex: string;
  scheme: Scheme;
  colors: Swatch[];
  /** Alpha of the colour as typed, 1 = opaque. */
  alpha: number;
  /**
   * "exact": the base is a gray (R = G = B), a hue scheme has nothing to rotate. "near": its
   * channels differ by at most NEAR_GRAY_CHROMA, the hue scheme gives grays that barely differ.
   * Always "none" for monochromatic, which does not rotate the hue.
   */
  gray: "none" | "near" | "exact";
  /** Swatches dropped because they rounded to a HEX already in the palette. */
  merged: number;
}

const INPUT_MAX = 64;

/** Largest max − min channel difference (0–255) that still counts as nearly gray. */
export const NEAR_GRAY_CHROMA = 12;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function hslToRgb(h: number, s: number, l: number): RgbColor {
  // CSS Color 4, §7.1 (hslToRgb sample code), rounded to 8-bit channels.
  const hue = ((h % 360) + 360) % 360;
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
  };
  return { r: f(0), g: f(8), b: f(4) };
}

/** LIGHT_TEXT or DARK_TEXT, whichever has the higher WCAG contrast on `color`. */
export function textColorFor(color: RgbColor): string {
  const light = contrastRatio(color, { r: 250, g: 250, b: 250 });
  const dark = contrastRatio(color, { r: 24, g: 24, b: 27 });
  return dark >= light ? DARK_TEXT : LIGHT_TEXT;
}

function mix(color: RgbColor, target: number, amount: number): RgbColor {
  const m = (c: number) => Math.round(c + (target - c) * amount);
  return { r: m(color.r), g: m(color.g), b: m(color.b) };
}

/**
 * Tints and shades of one colour: 100–400 mix in 80, 60, 40 and 20% white, 500 is the colour,
 * 600–900 mix in 20, 40, 60 and 80% black (plain sRGB mixing, as a tint and a shade are
 * defined: a colour mixed with white or with black).
 */
export function tintShadeScale(color: RgbColor): ScaleColor[] {
  return SCALE_STEPS.map((step) => {
    const c =
      step < 500
        ? mix(color, 255, (500 - step) / 500)
        : step > 500
          ? mix(color, 0, (step - 500) / 500)
          : color;
    return { step, hex: toHex(c), text: textColorFor(c) };
  });
}

function swatch(color: RgbColor, offset: number, isBase: boolean): Swatch {
  const { h, s, l } = rgbToHsl(color);
  const hue = Math.round(h) % 360;
  return {
    hex: toHex(color),
    rgb: `rgb(${color.r}, ${color.g}, ${color.b})`,
    hsl: `hsl(${hue}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`,
    luminance: relativeLuminance(color),
    text: textColorFor(color),
    offset,
    isBase,
    scale: tintShadeScale(color),
  };
}

/**
 * How many of the four other monochromatic swatches go below the base. Two below and two
 * above when they fit in MONO_MIN–MONO_MAX, else as close to that as the range allows: black
 * gets four lighter ones, white four darker ones.
 */
export function monoDarkerCount(l: number): number {
  const eps = 1e-9;
  for (const d of [2, 1, 3, 0, 4]) {
    const u = 4 - d;
    if (d > 0 && l - d * MONO_STEP < MONO_MIN - eps) continue;
    if (u > 0 && l + u * MONO_STEP > MONO_MAX + eps) continue;
    return d;
  }
  // Unreachable for 0 ≤ l ≤ 1: the window of d is two steps wide.
  return l < 0.5 ? 0 : 4;
}

function readScheme(scheme: string): Scheme {
  return (SCHEMES as readonly string[]).includes(scheme) ? (scheme as Scheme) : "complementary";
}

export function generatePalette(input: string, scheme: Scheme | string): PaletteResult {
  const chosen = readScheme(scheme);
  const fail = (error: PaletteError): PaletteResult => ({
    valid: false,
    error,
    baseHex: "",
    scheme: chosen,
    colors: [],
    alpha: 1,
    gray: "none",
    merged: 0,
  });
  const text = input.trim();
  if (!text) return fail("empty");
  if (text.length > INPUT_MAX) return fail("invalid");
  const parsed = parseColor(text);
  if (!parsed) return fail("invalid");
  if (parsed.a === 0) return fail("transparent");

  const base: RgbColor = { r: parsed.r, g: parsed.g, b: parsed.b };
  const hsl = rgbToHsl(base);
  const chroma = Math.max(base.r, base.g, base.b) - Math.min(base.r, base.g, base.b);
  const colors: Swatch[] = [];
  let merged = 0;

  if (chosen === "monochromatic") {
    const darker = monoDarkerCount(hsl.l);
    for (let i = -darker; i <= 4 - darker; i++) {
      if (i === 0) colors.push(swatch(base, 0, true));
      else colors.push(swatch(hslToRgb(hsl.h, hsl.s, clamp01(hsl.l + i * MONO_STEP)), 0, false));
    }
  } else {
    const seen = new Set<string>();
    for (const offset of SCHEME_OFFSETS[chosen]) {
      const c = offset === 0 ? base : hslToRgb(hsl.h + offset, hsl.s, hsl.l);
      const hex = toHex(c);
      if (seen.has(hex)) {
        merged++;
        continue;
      }
      seen.add(hex);
      colors.push(swatch(c, offset, offset === 0));
    }
    // Analogous reads left to right around the wheel: -30°, base, +30°.
    if (chosen === "analogous") colors.sort((a, b) => a.offset - b.offset);
  }

  return {
    valid: true,
    baseHex: toHex(base),
    scheme: chosen,
    colors,
    alpha: parsed.a,
    gray:
      chosen === "monochromatic"
        ? "none"
        : chroma === 0
          ? "exact"
          : chroma <= NEAR_GRAY_CHROMA
            ? "near"
            : "none",
    merged,
  };
}

export const EXPORT_FORMATS = ["css", "scss", "json", "tailwind"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** Variable name of palette colour `i` (0-based): palette-1, palette-2, … */
export function colorName(i: number): string {
  return `palette-${i + 1}`;
}

/**
 * The palette as code. `withScale` adds the 100–900 tints and shades of every colour.
 * JSON is the shape Tailwind v3 takes in theme.extend.colors; "tailwind" is a v4 @theme block.
 */
export function exportPalette(colors: Swatch[], format: ExportFormat, withScale: boolean): string {
  const entries: [string, string][] = [];
  colors.forEach((c, i) => {
    const name = colorName(i);
    entries.push([name, c.hex]);
    if (withScale) for (const s of c.scale) entries.push([`${name}-${s.step}`, s.hex]);
  });
  switch (format) {
    case "scss":
      return entries.map(([n, v]) => `$${n}: ${v};`).join("\n");
    case "json": {
      const obj: Record<string, string | Record<string, string>> = {};
      colors.forEach((c, i) => {
        obj[colorName(i)] = withScale
          ? Object.fromEntries([["DEFAULT", c.hex], ...c.scale.map((s) => [String(s.step), s.hex])])
          : c.hex;
      });
      return JSON.stringify(obj, null, 2);
    }
    case "tailwind":
      return `@theme {\n${entries.map(([n, v]) => `  --color-${n}: ${v};`).join("\n")}\n}`;
    default:
      return `:root {\n${entries.map(([n, v]) => `  --${n}: ${v};`).join("\n")}\n}`;
  }
}

/**
 * A random base that gives a usable palette: any hue, saturation 45–90%, lightness 35–65%
 * (fully random RGB is mostly muddy). `rng` returns numbers in [0, 1).
 */
export function randomBaseHex(rng: () => number): string {
  const h = rng() * 360;
  const s = 0.45 + rng() * 0.45;
  const l = 0.35 + rng() * 0.3;
  return toHex(hslToRgb(h, s, l));
}

/** "?color=…&scheme=…" for the share link; the colour without "#" when it is a HEX. */
export function paletteQuery(color: string, scheme: Scheme): string {
  const c = color.trim().slice(0, INPUT_MAX).replace(/^#/, "");
  return `?${new URLSearchParams({ color: c, scheme }).toString()}`;
}

/** Reads paletteQuery() back; a bare HEX gets its "#" again. Unknown values are left out. */
export function readPaletteQuery(search: string): { color?: string; scheme?: Scheme } {
  const params = new URLSearchParams(search);
  const out: { color?: string; scheme?: Scheme } = {};
  const color = params.get("color")?.trim().slice(0, INPUT_MAX);
  if (color) {
    const hex = /^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) ? `#${color}` : color;
    if (parseColor(hex)) out.color = hex;
  }
  const scheme = params.get("scheme");
  if (scheme && (SCHEMES as readonly string[]).includes(scheme)) out.scheme = scheme as Scheme;
  return out;
}
