/**
 * Colours of a word cloud: the palettes, and the correction that keeps every word readable on
 * the chosen background.
 */

export type PaletteName =
  | "zinc"
  | "ocean"
  | "sunset"
  | "forest"
  | "berry"
  | "vivid"
  | "colorblind"
  | "ink";

/** Darkest first: with "by frequency" the most frequent words take the first colours. */
export const CLOUD_PALETTES: Readonly<Record<PaletteName, readonly string[]>> = {
  zinc: ["#18181b", "#3f3f46", "#52525b", "#71717a", "#a1a1aa"],
  ocean: ["#0c4a6e", "#0369a1", "#0284c7", "#0ea5e9", "#38bdf8"],
  sunset: ["#7c2d12", "#c2410c", "#ea580c", "#f97316", "#fb923c"],
  forest: ["#14532d", "#166534", "#15803d", "#16a34a", "#22c55e"],
  berry: ["#4a044e", "#86198f", "#be185d", "#db2777", "#7c3aed"],
  vivid: ["#1d4ed8", "#dc2626", "#15803d", "#7e22ce", "#c2410c", "#0e7490"],
  // Blue, vermilion, green, purple and black keep apart for the common kinds of colour blindness.
  colorblind: ["#000000", "#0072b2", "#d55e00", "#009e73", "#cc79a7"],
  ink: ["#18181b"],
};

type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const full = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

const toHex = (rgb: Rgb): string =>
  `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** Relative luminance, WCAG 2. */
export function luminance(hex: string): number {
  const rgb = parseHex(hex) ?? [0, 0, 0];
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** WCAG 2 AA: 4.5:1, or 3:1 for bold text from 14 pt (18.66 px). */
export const requiredContrast = (fontSize: number): number => (fontSize >= 18.66 ? 3 : 4.5);

/**
 * The colour itself when it stands out enough from the background; otherwise the nearest mix
 * of it with black or white (whichever the background is further from) that does.
 */
export function readableColor(color: string, background: string, ratio: number): string {
  const rgb = parseHex(color);
  if (!rgb) return luminance(background) > 0.18 ? "#000000" : "#ffffff";
  const own = toHex(rgb);
  if (contrast(own, background) >= ratio) return own;
  const end = contrast("#000000", background) >= contrast("#ffffff", background) ? 0 : 255;
  for (let step = 1; step <= 20; step++) {
    const k = step / 20;
    const mixed = toHex(rgb.map((v) => v + (end - v) * k) as Rgb);
    if (contrast(mixed, background) >= ratio) return mixed;
  }
  return end === 0 ? "#000000" : "#ffffff";
}

export type ColorBy = "word" | "frequency";

/** Colour of an entry: in turn through the palette, or by its place in the ranking. */
export function paletteColor(
  palette: readonly string[],
  index: number,
  total: number,
  by: ColorBy,
): string {
  const i =
    by === "frequency"
      ? Math.min(palette.length - 1, Math.floor((index / Math.max(1, total)) * palette.length))
      : index % palette.length;
  return palette[i];
}
