/**
 * Colour picking from image pixels: HEX, RGB, HSL, HSV and CMYK conversions, readable text
 * colour on a swatch, and a dominant-colour palette by median cut.
 */

export interface PickedColor {
  r: number;
  g: number;
  b: number;
  /** Opacity 0–1 (1 = opaque). */
  a: number;
  /** #RRGGBB, or #RRGGBBAA when the pixel is not fully opaque */
  hex: string;
  /** rgb(), or rgba() when the pixel is not fully opaque */
  rgb: string;
  /** hsl(), or hsla() when the pixel is not fully opaque */
  hsl: string;
  hsv: string;
  cmyk: string;
  /** CSS oklch(), with "/ alpha" when the pixel is not fully opaque */
  oklch: string;
}

function clampChannel(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(255, Math.max(0, Math.round(value)));
}

function toHex(value: number): string {
  return value.toString(16).padStart(2, "0").toUpperCase();
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  if (delta === 0) return { h: 0, s: 0, l: Math.round(l * 100) };

  const s = delta / (1 - Math.abs(2 * l - 1));
  return { h: hue(rn, gn, bn, max, delta), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hue(rn: number, gn: number, bn: number, max: number, delta: number): number {
  let h: number;
  if (max === rn) h = ((gn - bn) / delta) % 6;
  else if (max === gn) h = (bn - rn) / delta + 2;
  else h = (rn - gn) / delta + 4;
  h = Math.round(h * 60);
  if (h < 0) h += 360;
  return h === 360 ? 0 : h;
}

export function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  return {
    h: delta === 0 ? 0 : hue(rn, gn, bn, max, delta),
    s: max === 0 ? 0 : Math.round((delta / max) * 100),
    v: Math.round(max * 100),
  };
}

/** Naive (device-independent) CMYK in percent, the usual "web" conversion. */
export function rgbToCmyk(
  r: number,
  g: number,
  b: number,
): { c: number; m: number; y: number; k: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const k = 1 - Math.max(rn, gn, bn);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  const pct = (v: number) => Math.round(((1 - v - k) / (1 - k)) * 100);
  return { c: pct(rn), m: pct(gn), y: pct(bn), k: Math.round(k * 100) };
}

/**
 * Alpha 0–255 → "0.502"-style string with at most 3 decimals: 2 decimals would show
 * alpha 1 as 0 (fully transparent) and 254 as 1 (opaque) while the hex says otherwise.
 */
function alphaText(alpha: number): string {
  return String(Math.round((alpha / 255) * 1000) / 1000);
}

export function pickColor(r: number, g: number, b: number, alpha = 255): PickedColor {
  const red = clampChannel(r);
  const green = clampChannel(g);
  const blue = clampChannel(b);
  const al = clampChannel(Number.isFinite(alpha) ? alpha : 255);
  const opaque = al === 255;
  const { h, s, l } = rgbToHsl(red, green, blue);
  const hsv = rgbToHsv(red, green, blue);
  const cmyk = rgbToCmyk(red, green, blue);
  const a = alphaText(al);

  return {
    r: red,
    g: green,
    b: blue,
    a: Number(a),
    hex: `#${toHex(red)}${toHex(green)}${toHex(blue)}${opaque ? "" : toHex(al)}`,
    rgb: opaque ? `rgb(${red}, ${green}, ${blue})` : `rgba(${red}, ${green}, ${blue}, ${a})`,
    hsl: opaque ? `hsl(${h}, ${s}%, ${l}%)` : `hsla(${h}, ${s}%, ${l}%, ${a})`,
    hsv: `hsv(${hsv.h}, ${hsv.s}%, ${hsv.v}%)`,
    cmyk: `cmyk(${cmyk.c}%, ${cmyk.m}%, ${cmyk.y}%, ${cmyk.k}%)`,
    oklch: oklchText(red, green, blue, Number(a)),
  };
}

/** Whether black or white text stays readable on top of the given color. */
export function contrastTextColor(r: number, g: number, b: number): "black" | "white" {
  const luminance = 0.2126 * clampChannel(r) + 0.7152 * clampChannel(g) + 0.0722 * clampChannel(b);
  return luminance > 140 ? "black" : "white";
}

/**
 * Size of the working canvas. Browsers (iOS Safari first) refuse canvases above
 * ~16.7 megapixels, so only images larger than that are scaled down; everything up to
 * a 5K screenshot keeps its real pixels.
 */
export const MAX_CANVAS_PIXELS = 4096 * 4096;

export function fitCanvas(
  width: number,
  height: number,
  maxPixels = MAX_CANVAS_PIXELS,
): { width: number; height: number; scale: number } {
  const w = Math.max(1, Math.round(width) || 1);
  const h = Math.max(1, Math.round(height) || 1);
  const scale = Math.min(1, Math.sqrt(maxPixels / (w * h)));
  return {
    width: Math.max(1, Math.floor(w * scale)),
    height: Math.max(1, Math.floor(h * scale)),
    scale,
  };
}

/** Move a keyboard cursor inside the image: arrows by 1 px, by 10 with Shift. */
export function moveCursor(
  x: number,
  y: number,
  key: string,
  width: number,
  height: number,
  big = false,
): { x: number; y: number } {
  const step = big ? 10 : 1;
  let nx = x;
  let ny = y;
  if (key === "ArrowLeft") nx -= step;
  else if (key === "ArrowRight") nx += step;
  else if (key === "ArrowUp") ny -= step;
  else if (key === "ArrowDown") ny += step;
  else if (key === "Home") nx = 0;
  else if (key === "End") nx = width - 1;
  return {
    x: Math.min(Math.max(0, nx), Math.max(0, width - 1)),
    y: Math.min(Math.max(0, ny), Math.max(0, height - 1)),
  };
}

export interface PaletteColor extends PickedColor {
  /** Share of the sampled opaque pixels in this color's bucket, 0–1 */
  share: number;
}

/**
 * Dominant colors of an image (median cut). `data` is RGBA as from getImageData.
 * Transparent pixels are skipped; at most `maxSamples` pixels are read, evenly spread,
 * so a 16 MP photo costs the same as a thumbnail. Result: up to `count` colors, most
 * common first, near-duplicates merged.
 */
export function extractPalette(
  data: ArrayLike<number>,
  count = 8,
  maxSamples = 40_000,
): PaletteColor[] {
  const total = Math.floor(data.length / 4);
  if (total === 0 || count <= 0) return [];
  const stride = Math.max(1, Math.floor(total / maxSamples));
  const pixels: number[][] = [];
  for (let i = 0; i < total; i += stride) {
    const o = i * 4;
    if (data[o + 3] < 128) continue;
    pixels.push([data[o], data[o + 1], data[o + 2]]);
  }
  if (pixels.length === 0) return [];

  type Box = number[][];
  const range = (box: Box, ch: number) => {
    let lo = 255;
    let hi = 0;
    for (const p of box) {
      if (p[ch] < lo) lo = p[ch];
      if (p[ch] > hi) hi = p[ch];
    }
    return hi - lo;
  };
  const boxes: Box[] = [pixels];
  // Split more boxes than asked for, then merge near-duplicates and keep the biggest.
  const target = Math.min(count * 2, pixels.length);
  while (boxes.length < target) {
    let best = -1;
    let bestScore = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      const score = Math.max(range(box, 0), range(box, 1), range(box, 2)) * Math.sqrt(box.length);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (best < 0) break;
    const box = boxes[best];
    const ranges = [range(box, 0), range(box, 1), range(box, 2)];
    const ch = ranges.indexOf(Math.max(...ranges));
    box.sort((p, q) => p[ch] - q[ch]);
    // Split at the median value, keeping equal values on one side so a flat area is
    // never cut in two and averaged with its neighbour.
    const median = box[Math.floor(box.length / 2)][ch];
    let cut = box.findIndex((p) => p[ch] >= median);
    if (cut <= 0) cut = box.findIndex((p) => p[ch] > median);
    if (cut <= 0) break;
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }

  const avg = boxes
    .filter((box) => box.length > 0)
    .map((box) => {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const p of box) {
        r += p[0];
        g += p[1];
        b += p[2];
      }
      return { r: r / box.length, g: g / box.length, b: b / box.length, n: box.length };
    })
    .sort((p, q) => q.n - p.n);

  const merged: typeof avg = [];
  for (const c of avg) {
    const near = merged.find(
      (m) => Math.abs(m.r - c.r) + Math.abs(m.g - c.g) + Math.abs(m.b - c.b) < 24,
    );
    if (near) {
      const n = near.n + c.n;
      near.r = (near.r * near.n + c.r * c.n) / n;
      near.g = (near.g * near.n + c.g * c.n) / n;
      near.b = (near.b * near.n + c.b * c.n) / n;
      near.n = n;
    } else merged.push({ ...c });
  }

  return merged
    .sort((p, q) => q.n - p.n)
    .slice(0, count)
    .map((c) => ({ ...pickColor(c.r, c.g, c.b), share: c.n / pixels.length }));
}

// ---------------------------------------------------------------- area sampling

/** Eyedropper sample sizes: one pixel or the average of an odd square around it. */
export const SAMPLE_SIZES = [1, 3, 5, 11] as const;
export type SampleSize = (typeof SAMPLE_SIZES)[number];

/**
 * A channel range above this inside the sampled square means it crosses an edge or a
 * texture, so the average is a blend that is not in the design. JPEG noise in a flat
 * fill stays well below it (a few units per channel).
 */
export const MIXED_SPREAD = 40;

/** The size×size square centred on (x, y), clipped to the image. */
export function sampleRect(
  x: number,
  y: number,
  size: number,
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number } {
  const s = Math.max(1, Math.floor(size) | 1);
  const half = (s - 1) / 2;
  const x0 = Math.min(Math.max(0, x - half), Math.max(0, width - 1));
  const y0 = Math.min(Math.max(0, y - half), Math.max(0, height - 1));
  const x1 = Math.min(width - 1, x + half);
  const y1 = Math.min(height - 1, y + half);
  return { x: x0, y: y0, width: Math.max(1, x1 - x0 + 1), height: Math.max(1, y1 - y0 + 1) };
}

export interface AreaSample {
  color: PickedColor;
  /** Largest channel range (max minus min) among the visible pixels of the square, 0–255 */
  spread: number;
  /** Pixels averaged */
  count: number;
  /** The square crosses an edge or a texture (spread above MIXED_SPREAD) */
  mixed: boolean;
}

/**
 * Average of RGBA pixels (as from getImageData of the sample square). Colour channels
 * are weighted by alpha, so a transparent neighbour does not darken the result; the
 * alpha is the plain mean.
 */
export function averagePixels(data: ArrayLike<number>): AreaSample {
  const n = Math.floor(data.length / 4);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  const lo = [255, 255, 255];
  const hi = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const al = data[o + 3];
    a += al;
    if (al === 0) continue;
    r += data[o] * al;
    g += data[o + 1] * al;
    b += data[o + 2] * al;
    for (let ch = 0; ch < 3; ch++) {
      const v = data[o + ch];
      if (v < lo[ch]) lo[ch] = v;
      if (v > hi[ch]) hi[ch] = v;
    }
  }
  if (n === 0) return { color: pickColor(0, 0, 0, 0), spread: 0, count: 0, mixed: false };
  if (a === 0) {
    // Fully transparent square: keep the stored RGB (as a single-pixel pick does), alpha 0.
    for (let i = 0; i < n; i++) {
      r += data[i * 4];
      g += data[i * 4 + 1];
      b += data[i * 4 + 2];
    }
    return { color: pickColor(r / n, g / n, b / n, 0), spread: 0, count: n, mixed: false };
  }
  const spread = Math.max(0, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  return {
    color: pickColor(r / a, g / a, b / a, a / n),
    spread,
    count: n,
    mixed: spread > MIXED_SPREAD,
  };
}

// ---------------------------------------------------------------- OKLCH

function linear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** sRGB 0–255 to OKLab (matrices by Björn Ottosson, 2020). L is 0–1. */
export function rgbToOklab(r: number, g: number, b: number): { l: number; a: number; b: number } {
  const lr = linear(clampChannel(r));
  const lg = linear(clampChannel(g));
  const lb = linear(clampChannel(b));
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** sRGB 0–255 to OKLCH: L in percent (1 decimal), chroma (3 decimals), hue in degrees. */
export function rgbToOklch(r: number, g: number, b: number): { l: number; c: number; h: number } {
  const lab = rgbToOklab(r, g, b);
  const chroma = Math.hypot(lab.a, lab.b);
  // Greys carry no hue; rounding noise would otherwise print a random angle.
  const grey = chroma < 0.0005;
  let h = grey ? 0 : (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
  if (h < 0) h += 360;
  h = Math.round(h * 10) / 10;
  return {
    l: Math.round(lab.l * 1000) / 10,
    c: grey ? 0 : Math.round(chroma * 1000) / 1000,
    h: h === 360 ? 0 : h,
  };
}

/** CSS oklch() text, with "/ alpha" when the colour is not opaque. */
export function oklchText(r: number, g: number, b: number, alpha = 1): string {
  const { l, c, h } = rgbToOklch(r, g, b);
  const base = `oklch(${l}% ${c} ${h}`;
  return alpha < 1 ? `${base} / ${alpha})` : `${base})`;
}

// ---------------------------------------------------------------- CSS named colours

/** The 148 named colours of CSS Color Module 4 (without `transparent`), in spec order. */
export const CSS_NAMED_COLORS: ReadonlyArray<readonly [name: string, hex: string]> = [
  ["aliceblue", "#F0F8FF"],
  ["antiquewhite", "#FAEBD7"],
  ["aqua", "#00FFFF"],
  ["aquamarine", "#7FFFD4"],
  ["azure", "#F0FFFF"],
  ["beige", "#F5F5DC"],
  ["bisque", "#FFE4C4"],
  ["black", "#000000"],
  ["blanchedalmond", "#FFEBCD"],
  ["blue", "#0000FF"],
  ["blueviolet", "#8A2BE2"],
  ["brown", "#A52A2A"],
  ["burlywood", "#DEB887"],
  ["cadetblue", "#5F9EA0"],
  ["chartreuse", "#7FFF00"],
  ["chocolate", "#D2691E"],
  ["coral", "#FF7F50"],
  ["cornflowerblue", "#6495ED"],
  ["cornsilk", "#FFF8DC"],
  ["crimson", "#DC143C"],
  ["cyan", "#00FFFF"],
  ["darkblue", "#00008B"],
  ["darkcyan", "#008B8B"],
  ["darkgoldenrod", "#B8860B"],
  ["darkgray", "#A9A9A9"],
  ["darkgreen", "#006400"],
  ["darkgrey", "#A9A9A9"],
  ["darkkhaki", "#BDB76B"],
  ["darkmagenta", "#8B008B"],
  ["darkolivegreen", "#556B2F"],
  ["darkorange", "#FF8C00"],
  ["darkorchid", "#9932CC"],
  ["darkred", "#8B0000"],
  ["darksalmon", "#E9967A"],
  ["darkseagreen", "#8FBC8F"],
  ["darkslateblue", "#483D8B"],
  ["darkslategray", "#2F4F4F"],
  ["darkslategrey", "#2F4F4F"],
  ["darkturquoise", "#00CED1"],
  ["darkviolet", "#9400D3"],
  ["deeppink", "#FF1493"],
  ["deepskyblue", "#00BFFF"],
  ["dimgray", "#696969"],
  ["dimgrey", "#696969"],
  ["dodgerblue", "#1E90FF"],
  ["firebrick", "#B22222"],
  ["floralwhite", "#FFFAF0"],
  ["forestgreen", "#228B22"],
  ["fuchsia", "#FF00FF"],
  ["gainsboro", "#DCDCDC"],
  ["ghostwhite", "#F8F8FF"],
  ["gold", "#FFD700"],
  ["goldenrod", "#DAA520"],
  ["gray", "#808080"],
  ["green", "#008000"],
  ["greenyellow", "#ADFF2F"],
  ["grey", "#808080"],
  ["honeydew", "#F0FFF0"],
  ["hotpink", "#FF69B4"],
  ["indianred", "#CD5C5C"],
  ["indigo", "#4B0082"],
  ["ivory", "#FFFFF0"],
  ["khaki", "#F0E68C"],
  ["lavender", "#E6E6FA"],
  ["lavenderblush", "#FFF0F5"],
  ["lawngreen", "#7CFC00"],
  ["lemonchiffon", "#FFFACD"],
  ["lightblue", "#ADD8E6"],
  ["lightcoral", "#F08080"],
  ["lightcyan", "#E0FFFF"],
  ["lightgoldenrodyellow", "#FAFAD2"],
  ["lightgray", "#D3D3D3"],
  ["lightgreen", "#90EE90"],
  ["lightgrey", "#D3D3D3"],
  ["lightpink", "#FFB6C1"],
  ["lightsalmon", "#FFA07A"],
  ["lightseagreen", "#20B2AA"],
  ["lightskyblue", "#87CEFA"],
  ["lightslategray", "#778899"],
  ["lightslategrey", "#778899"],
  ["lightsteelblue", "#B0C4DE"],
  ["lightyellow", "#FFFFE0"],
  ["lime", "#00FF00"],
  ["limegreen", "#32CD32"],
  ["linen", "#FAF0E6"],
  ["magenta", "#FF00FF"],
  ["maroon", "#800000"],
  ["mediumaquamarine", "#66CDAA"],
  ["mediumblue", "#0000CD"],
  ["mediumorchid", "#BA55D3"],
  ["mediumpurple", "#9370DB"],
  ["mediumseagreen", "#3CB371"],
  ["mediumslateblue", "#7B68EE"],
  ["mediumspringgreen", "#00FA9A"],
  ["mediumturquoise", "#48D1CC"],
  ["mediumvioletred", "#C71585"],
  ["midnightblue", "#191970"],
  ["mintcream", "#F5FFFA"],
  ["mistyrose", "#FFE4E1"],
  ["moccasin", "#FFE4B5"],
  ["navajowhite", "#FFDEAD"],
  ["navy", "#000080"],
  ["oldlace", "#FDF5E6"],
  ["olive", "#808000"],
  ["olivedrab", "#6B8E23"],
  ["orange", "#FFA500"],
  ["orangered", "#FF4500"],
  ["orchid", "#DA70D6"],
  ["palegoldenrod", "#EEE8AA"],
  ["palegreen", "#98FB98"],
  ["paleturquoise", "#AFEEEE"],
  ["palevioletred", "#DB7093"],
  ["papayawhip", "#FFEFD5"],
  ["peachpuff", "#FFDAB9"],
  ["peru", "#CD853F"],
  ["pink", "#FFC0CB"],
  ["plum", "#DDA0DD"],
  ["powderblue", "#B0E0E6"],
  ["purple", "#800080"],
  ["rebeccapurple", "#663399"],
  ["red", "#FF0000"],
  ["rosybrown", "#BC8F8F"],
  ["royalblue", "#4169E1"],
  ["saddlebrown", "#8B4513"],
  ["salmon", "#FA8072"],
  ["sandybrown", "#F4A460"],
  ["seagreen", "#2E8B57"],
  ["seashell", "#FFF5EE"],
  ["sienna", "#A0522D"],
  ["silver", "#C0C0C0"],
  ["skyblue", "#87CEEB"],
  ["slateblue", "#6A5ACD"],
  ["slategray", "#708090"],
  ["slategrey", "#708090"],
  ["snow", "#FFFAFA"],
  ["springgreen", "#00FF7F"],
  ["steelblue", "#4682B4"],
  ["tan", "#D2B48C"],
  ["teal", "#008080"],
  ["thistle", "#D8BFD8"],
  ["tomato", "#FF6347"],
  ["turquoise", "#40E0D0"],
  ["violet", "#EE82EE"],
  ["wheat", "#F5DEB3"],
  ["white", "#FFFFFF"],
  ["whitesmoke", "#F5F5F5"],
  ["yellow", "#FFFF00"],
  ["yellowgreen", "#9ACD32"],
];

export interface NamedColorGroup {
  hex: string;
  /** Every CSS name for this value: ["aqua", "cyan"], ["gray", "grey"] */
  names: string[];
  r: number;
  g: number;
  b: number;
}

/** Named colours with synonyms (aqua/cyan, gray/grey…) folded into one entry: 139 values. */
export function namedColorGroups(): NamedColorGroup[] {
  const byHex = new Map<string, NamedColorGroup>();
  for (const [name, hex] of CSS_NAMED_COLORS) {
    const group = byHex.get(hex);
    if (group) group.names.push(name);
    else {
      const n = Number.parseInt(hex.slice(1), 16);
      byHex.set(hex, { hex, names: [name], r: n >> 16, g: (n >> 8) & 255, b: n & 255 });
    }
  }
  return [...byHex.values()];
}

let namedLab: Array<{ group: NamedColorGroup; l: number; a: number; b: number }> | null = null;

export interface NearestName {
  /** CSS name(s) of the closest named colour, synonyms included */
  names: string[];
  hex: string;
  /** Distance in OKLab × 100; about 2 is the smallest difference most people notice */
  deltaE: number;
}

/** The CSS named colour closest to an sRGB colour, by Euclidean distance in OKLab. */
export function nearestNamedColor(r: number, g: number, b: number): NearestName {
  namedLab ??= namedColorGroups().map((group) => ({
    group,
    ...rgbToOklab(group.r, group.g, group.b),
  }));
  const p = rgbToOklab(r, g, b);
  let best = namedLab[0];
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of namedLab) {
    const d = (c.l - p.l) ** 2 + (c.a - p.a) ** 2 + (c.b - p.b) ** 2;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return {
    names: [...best.group.names],
    hex: best.group.hex,
    deltaE: Math.round(Math.sqrt(bestD) * 1000) / 10,
  };
}

// ---------------------------------------------------------------- palette export

export const PALETTE_FORMATS = ["hex", "css", "scss", "tailwind", "json"] as const;
export type PaletteFormat = (typeof PALETTE_FORMATS)[number];

/** A list of #RRGGBB codes as text for a stylesheet, a Tailwind v4 theme or JSON. */
export function formatPalette(hexes: readonly string[], format: PaletteFormat): string {
  const list = hexes.map((h) => h.toUpperCase());
  const vars = (prefix: string, end: string) => list.map((h, i) => `${prefix}${i + 1}: ${h}${end}`);
  switch (format) {
    case "css":
      return [":root {", ...vars("  --color-", ";"), "}"].join("\n");
    case "scss":
      return vars("$color-", ";").join("\n");
    case "tailwind":
      return ["@theme {", ...vars("  --color-image-", ";"), "}"].join("\n");
    case "json":
      return JSON.stringify(list);
    default:
      return list.join(", ");
  }
}
