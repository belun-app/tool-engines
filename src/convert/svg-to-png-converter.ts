/**
 * Prepares an SVG for rendering to PNG: checks the markup, reads its size from width, height
 * or viewBox, and computes the output size; the caller draws it on a canvas.
 */

export { buildZip, type ZipEntry } from "../_zip.js";

export interface SvgMeta {
  /** Width attribute resolved to CSS pixels, or null when missing/relative. */
  width: number | null;
  /** Height attribute resolved to CSS pixels, or null when missing/relative. */
  height: number | null;
  /** viewBox values [minX, minY, width, height], or null when absent. */
  viewBox: [number, number, number, number] | null;
}

export interface PixelSize {
  width: number;
  height: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const DEFAULT_WIDTH = 300;
const DEFAULT_HEIGHT = 150;

// Absolute CSS unit -> pixel multipliers (96 CSS px per inch).
const UNIT_TO_PX: Record<string, number> = {
  "": 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

/** Parse a length attribute like "120", "120px", or "10pt" into CSS pixels. */
function lengthToPx(value: string): number | null {
  const match = value.trim().match(/^(-?[\d.]+)\s*([a-z%]*)$/i);
  if (!match) return null;
  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const factor = UNIT_TO_PX[match[2].toLowerCase()];
  // Relative units (%, em, rem) need a container to resolve, so skip them.
  if (factor === undefined) return null;
  return num * factor;
}

interface RootAttr {
  name: string;
  value: string | null;
  /** Offsets of the attribute (with its leading whitespace) inside the tag string. */
  start: number;
  end: number;
}

interface RootTag {
  /** Offsets of the opening tag in the source markup. */
  start: number;
  end: number;
  tag: string;
  attrs: RootAttr[];
  selfClosing: boolean;
}

// Things that may hold a "<svg" that is not the root element: comments, CDATA, processing
// instructions (the XML prolog) and a DOCTYPE with or without an internal subset.
const SKIP_OR_ROOT =
  /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>|<svg(?=[\s/>])/gi;

/** Read the attributes of a tag starting at `from` (just after "<svg"), quote-aware. */
function readTag(svg: string, start: number, from: number): RootTag | null {
  const attrs: RootAttr[] = [];
  let i = from;
  const n = svg.length;
  while (i < n) {
    const wsStart = i;
    while (i < n && /\s/.test(svg[i])) i++;
    if (i >= n) return null;
    if (svg[i] === ">" || (svg[i] === "/" && svg[i + 1] === ">")) {
      const selfClosing = svg[i] === "/";
      const end = i + (selfClosing ? 2 : 1);
      const tag = svg.slice(start, end);
      return {
        start,
        end,
        tag,
        selfClosing,
        attrs: attrs.map((a) => ({ ...a, start: a.start - start, end: a.end - start })),
      };
    }
    const nameStart = i;
    while (i < n && !/[\s=/>]/.test(svg[i])) i++;
    if (i === nameStart) {
      // A stray "/" or "=": skip it so the loop always advances.
      i++;
      continue;
    }
    const name = svg.slice(nameStart, i);
    let j = i;
    while (j < n && /\s/.test(svg[j])) j++;
    let value: string | null = null;
    if (svg[j] === "=") {
      j++;
      while (j < n && /\s/.test(svg[j])) j++;
      const q = svg[j];
      if (q === '"' || q === "'") {
        const close = svg.indexOf(q, j + 1);
        if (close < 0) return null;
        value = svg.slice(j + 1, close);
        i = close + 1;
      } else {
        const valStart = j;
        while (j < n && !/[\s>]/.test(svg[j])) j++;
        value = svg.slice(valStart, j);
        i = j;
      }
    }
    attrs.push({ name, value, start: wsStart, end: i });
  }
  return null;
}

/** Find the root <svg> element, skipping comments, CDATA, the prolog and a DOCTYPE. */
function findRootTag(svg: string): RootTag | null {
  SKIP_OR_ROOT.lastIndex = 0;
  for (let m = SKIP_OR_ROOT.exec(svg); m; m = SKIP_OR_ROOT.exec(svg)) {
    if (m[0].length === 4 && m[0].toLowerCase() === "<svg") {
      return readTag(svg, m.index, m.index + 4);
    }
    if (m[0].length === 0) SKIP_OR_ROOT.lastIndex++;
  }
  return null;
}

function getAttr(root: RootTag, name: string): string | null {
  const lower = name.toLowerCase();
  const attr = root.attrs.find((a) => a.name.toLowerCase() === lower);
  return attr?.value ?? null;
}

/** Quick check that the input holds a complete SVG element (comments do not count). */
export function looksLikeSvg(input: string): boolean {
  const root = findRootTag(input);
  if (!root) return false;
  return root.selfClosing || /<\/svg\s*>/i.test(input.slice(root.end));
}

/** Read the root width, height, and viewBox from SVG markup without a DOM. */
export function parseSvgMeta(svg: string): SvgMeta {
  const root = findRootTag(svg);
  if (!root) return { width: null, height: null, viewBox: null };

  const widthRaw = getAttr(root, "width");
  const heightRaw = getAttr(root, "height");
  const viewBoxRaw = getAttr(root, "viewBox");

  let viewBox: [number, number, number, number] | null = null;
  if (viewBoxRaw) {
    const parts = viewBoxRaw
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      viewBox = [parts[0], parts[1], parts[2], parts[3]];
    }
  }

  return {
    width: widthRaw ? lengthToPx(widthRaw) : null,
    height: heightRaw ? lengthToPx(heightRaw) : null,
    viewBox,
  };
}

/** Resolve the intrinsic raster size of an SVG following the SVG sizing rules. */
export function resolveIntrinsicSize(meta: SvgMeta): PixelSize {
  const { width, height, viewBox } = meta;
  if (width && height) return { width, height };

  if (viewBox) {
    const [, , vbW, vbH] = viewBox;
    if (vbW > 0 && vbH > 0) {
      // A single explicit dimension keeps the viewBox aspect ratio.
      if (width && !height) return { width, height: (width * vbH) / vbW };
      if (height && !width) return { width: (height * vbW) / vbH, height };
      return { width: vbW, height: vbH };
    }
  }

  if (width && !height) return { width, height: DEFAULT_HEIGHT };
  if (height && !width) return { width: DEFAULT_WIDTH, height };
  return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
}

/** Scale a base size by a factor, rounding to whole pixels (minimum 1). */
export function scaledSize(base: PixelSize, scale: number): PixelSize {
  return {
    width: Math.max(1, Math.round(base.width * scale)),
    height: Math.max(1, Math.round(base.height * scale)),
  };
}

/** Derive the height that preserves the aspect ratio for a target width. */
export function sizeFromWidth(base: PixelSize, targetWidth: number): PixelSize {
  const width = Math.max(1, Math.round(targetWidth));
  const ratio = base.width > 0 ? base.height / base.width : 1;
  return { width, height: Math.max(1, Math.round(width * ratio)) };
}

/** Longest side of the PNG, in pixels. Bigger requests are scaled down as a whole. */
export const MAX_SIDE = 8000;

export interface OutputSize extends PixelSize {
  /** True when the requested size was scaled down to fit MAX_SIDE. */
  limited: boolean;
}

export type SizeRequest = { scale: number } | { width: number } | { height: number };

/**
 * The PNG size for a scale factor, a target width or a target height (the other side
 * follows the proportions). When the longer side would pass `max`, both sides shrink by
 * the same factor, so the proportions of the SVG are kept.
 */
export function outputSize(base: PixelSize, request: SizeRequest, max = MAX_SIDE): OutputSize {
  const ratio = base.width > 0 && base.height > 0 ? base.height / base.width : 1;
  let w: number;
  let h: number;
  if ("width" in request) {
    w = request.width;
    h = request.width * ratio;
  } else if ("height" in request) {
    h = request.height;
    w = request.height / ratio;
  } else {
    w = base.width * request.scale;
    h = base.height * request.scale;
  }
  const longest = Math.max(w, h);
  const limited = longest > max;
  if (limited) {
    w = (w * max) / longest;
    h = (h * max) / longest;
  }
  return {
    width: Math.min(max, Math.max(1, Math.round(w))),
    height: Math.min(max, Math.max(1, Math.round(h))),
    limited,
  };
}

export type WidthInput = { kind: "empty" } | { kind: "invalid" } | { kind: "ok"; width: number };

/** Read the width or height field: a number from 1 to MAX_SIDE (decimals are rounded). */
export function parseWidthInput(raw: string): WidthInput {
  const text = raw.trim();
  if (!text) return { kind: "empty" };
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) return { kind: "invalid" };
  const width = Math.round(Number(text.replace(",", ".")));
  if (width < 1 || width > MAX_SIDE) return { kind: "invalid" };
  return { kind: "ok", width };
}

/** The height field reads the same way as the width field. */
export const parseSideInput = parseWidthInput;

/**
 * Canvas area every current browser allocates: 4096 × 4096. Safari on iOS 17 and older
 * refuses a bigger canvas, so a failure above it is reported as "too big", not as bad markup.
 */
export const SAFE_CANVAS_AREA = 4096 * 4096;

/** True when a canvas of this size may be refused by a browser for its area alone. */
export function mayExceedCanvas(size: PixelSize): boolean {
  return size.width * size.height > SAFE_CANVAS_AREA;
}

/** Files taken in one batch; the rest are left out with a note. */
export const MAX_FILES = 50;

/** An SVG by MIME type or by the .svg extension (some systems give SVG files no type). */
export function isSvgFile(name: string, type: string): boolean {
  return type === "image/svg+xml" || /\.svg$/i.test(name.trim());
}

/** "#abc", "abc", "#AABBCC" → "#aabbcc"; anything else → null. */
export function parseHexColor(raw: string): string | null {
  const m = raw.trim().match(/^#?([\da-f]{3}|[\da-f]{6})$/i);
  if (!m) return null;
  const hex = m[1].toLowerCase();
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex}`;
}

/**
 * True when the SVG paints with currentColor (Heroicons, Lucide, Feather, Bootstrap Icons).
 * Drawn as an image, such an SVG has no page around it to inherit a colour from, so
 * currentColor is black unless the root sets `color`.
 */
export function usesCurrentColor(svg: string): boolean {
  return /currentcolor/i.test(svg.replace(/<!--[\s\S]*?(?:-->|$)/g, ""));
}

const LOCAL_REF = /^\s*(?:#|data:)/i;
const RESOURCE_TAG = /<(?:image|use|feImage|script)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const HREF_ATTR = /(?<![\w:-])(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
const CSS_IMPORT = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;

/**
 * Files the SVG pulls in from outside: images and <use> targets by href, CSS url() and
 * @import (web fonts, background images). A browser that draws an SVG as an image does
 * not load any of them, so they are missing from the PNG. data: URIs and #fragments
 * are part of the file and are not listed.
 */
export function findExternalRefs(svg: string): string[] {
  const text = svg.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const found = new Set<string>();
  const add = (ref: string | undefined) => {
    const value = ref?.trim();
    if (value && !LOCAL_REF.test(value)) found.add(value);
  };
  for (const m of text.matchAll(RESOURCE_TAG)) {
    const href = m[0].match(HREF_ATTR);
    if (href) add(href[1] ?? href[2]);
  }
  for (const m of text.matchAll(CSS_URL)) add(m[1] ?? m[2] ?? m[3]);
  for (const m of text.matchAll(CSS_IMPORT)) add(m[1] ?? m[2]);
  return [...found];
}

/** Replace the source extension with .png (or append it when absent). */
export function getPngFilename(svgName: string): string {
  const trimmed = svgName.trim();
  if (!trimmed) return "image.png";
  const base = /\.svg$/i.test(trimmed)
    ? trimmed.replace(/\.svg$/i, "")
    : trimmed.replace(/\.[^.]+$/, "");
  return `${base || "image"}.png`;
}

export interface RenderOptions {
  /** Colour for currentColor, written as the root `color` attribute (replaces the SVG's own). */
  color?: string;
}

/**
 * Return SVG markup ready to rasterise at an exact pixel size: the root width
 * and height are set to the target, a viewBox is guaranteed, and the SVG
 * namespace is present so the browser can render it as an <img> source.
 */
export function prepareSvgForRender(
  svg: string,
  width: number,
  height: number,
  options: RenderOptions = {},
): string {
  const root = findRootTag(svg);
  if (!root) return svg;

  const meta = parseSvgMeta(svg);
  const intrinsic = resolveIntrinsicSize(meta);
  const viewBox = meta.viewBox
    ? meta.viewBox.join(" ")
    : `0 0 ${intrinsic.width} ${intrinsic.height}`;

  const color = options.color ? parseHexColor(options.color) : null;
  // Drop the root's own width, height and viewBox (not stroke-width or data-width), and its
  // color when a new one is set.
  let inner = root.tag.slice(4, root.end - root.start - (root.selfClosing ? 2 : 1));
  const drop = color ? /^(?:width|height|viewbox|color)$/i : /^(?:width|height|viewbox)$/i;
  const sized = root.attrs.filter((a) => drop.test(a.name));
  for (const a of [...sized].reverse()) {
    inner = inner.slice(0, a.start - 4) + inner.slice(a.end - 4);
  }
  inner = inner.replace(/\s+$/, "");

  let attrs = ` width="${width}" height="${height}" viewBox="${viewBox}"`;
  if (color) attrs += ` color="${color}"`;
  if (!root.attrs.some((a) => a.name === "xmlns")) attrs += ` xmlns="${SVG_NS}"`;

  const open = `<svg${inner}${attrs}${root.selfClosing ? "/>" : ">"}`;
  return svg.slice(0, root.start) + open + svg.slice(root.end);
}
