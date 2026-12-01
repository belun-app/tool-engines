/**
 * Placing the words: biggest first, on a spiral from the centre of the frame or of a shape,
 * without overlaps.
 */

import { segmentGraphemes } from "../_graphemes.js";
import type { ShapeMask } from "./_word-cloud-shapes.js";

export interface CloudRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What a word takes up, px, measured from the start of its baseline. */
export interface InkBox {
  left: number;
  right: number;
  ascent: number;
  descent: number;
}

export interface CloudPlacement extends CloudRect {
  word: string;
  fontSize: number;
  /** Rank of the word in `entries` (0 = most frequent), for colouring. */
  index: number;
  /** Start of the baseline. A vertical word is turned 90° counter-clockwise about it. */
  baseX: number;
  baseY: number;
  vertical: boolean;
}

export type CloudRotation = "none" | "some" | "half";
export type CloudScale = "sqrt" | "linear" | "log";

export interface CloudLayoutOptions {
  width: number;
  height: number;
  minFont: number;
  maxFont: number;
  /**
   * Size of `word` drawn bold at `fontSize` px: its width (the word is then `fontSize` high),
   * or the box of its ink, which packs tighter (canvas `measureText` in the browser).
   */
  measure: (word: string, fontSize: number) => number | InkBox;
  /** Same seed, same picture: a palette change redraws the layout instead of reshuffling. */
  seed?: number;
  /** How the count turns into size. */
  scale?: CloudScale;
  /** How many words stand upright: none, about a quarter, or half. */
  rotation?: CloudRotation;
  /** Words stay inside this shape instead of the whole frame. */
  mask?: ShapeMask | null;
  /** Enlarge a short list until it fills the frame. */
  grow?: boolean;
  /** Repeat the words in small print in the room that is left. */
  repeat?: boolean;
}

export interface CloudLayout {
  placements: CloudPlacement[];
  /** Words that did not fit even at the smallest size. */
  dropped: number;
}

/** 0–1: share of the way from the smallest to the largest size for a count. */
export function sizeShare(count: number, max: number, scale: CloudScale = "sqrt"): number {
  if (!(max > 0) || !(count > 0)) return 0;
  if (scale === "linear") return Math.min(1, count / max);
  // Lists may hold fractions, so the logarithm counts from the top down, never below zero.
  if (scale === "log") return Math.min(1, Math.log1p(count) / Math.log1p(max));
  return Math.min(1, Math.sqrt(count / max));
}

/** Font size of an entry before anything is shrunk to fit. */
export function cloudFontSize(
  count: number,
  max: number,
  minFont: number,
  maxFont: number,
  scale: CloudScale = "sqrt",
): number {
  return Math.round(minFont + sizeShare(count, max, scale) * (maxFont - minFont));
}

/** Small deterministic PRNG (mulberry32): the layout only needs a repeatable spread. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function overlaps(a: CloudRect, b: CloudRect, pad: number): boolean {
  return !(
    a.x + a.w + pad < b.x ||
    b.x + b.w + pad < a.x ||
    a.y + a.h + pad < b.y ||
    b.y + b.h + pad < a.y
  );
}

const EDGE = 2;
const PAD = 2;

interface Field {
  width: number;
  height: number;
  mask: ShapeMask | null;
}

/** Side of the cells that remember what is taken, px. */
const CELL = 4;

/**
 * Words placed so far. Cells wholly covered by a word answer most questions at once: a spot
 * whose centre, corner or edge falls on one is taken, without looking through the list.
 */
class Taken {
  readonly rects: CloudRect[] = [];
  private readonly cells: Uint8Array;
  private readonly cols: number;
  private readonly rows: number;
  /** The word in the way of the previous spot is the likeliest to be in the way again. */
  private last = -1;

  constructor(field: Field) {
    this.cols = Math.ceil(field.width / CELL);
    this.rows = Math.ceil(field.height / CELL);
    this.cells = new Uint8Array(this.cols * this.rows);
  }

  add(rect: CloudRect): void {
    this.rects.push(rect);
    const x0 = Math.ceil(rect.x / CELL);
    const x1 = Math.min(this.cols, Math.floor((rect.x + rect.w) / CELL));
    const y0 = Math.ceil(rect.y / CELL);
    const y1 = Math.min(this.rows, Math.floor((rect.y + rect.h) / CELL));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) this.cells[y * this.cols + x] = 1;
    }
  }

  private at(x: number, y: number): boolean {
    return this.cells[Math.floor(y / CELL) * this.cols + Math.floor(x / CELL)] === 1;
  }

  free(rect: CloudRect): boolean {
    const { x, y, w, h } = rect;
    const mx = x + w / 2;
    const my = y + h / 2;
    if (this.at(mx, my) || this.at(x, y) || this.at(x + w, y)) return false;
    if (this.at(x, y + h) || this.at(x + w, y + h)) return false;
    if (this.at(x + w / 4, my) || this.at(x + (w * 3) / 4, my)) return false;
    if (this.at(x, my) || this.at(x + w, my)) return false;
    if (this.last >= 0 && overlaps(rect, this.rects[this.last], PAD)) return false;
    for (let i = this.rects.length - 1; i >= 0; i--) {
      if (overlaps(rect, this.rects[i], PAD)) {
        this.last = i;
        return false;
      }
    }
    return true;
  }
}

/**
 * Archimedean spiral from the centre with even steps along the curve; the first free spot
 * wins. An ellipse with the proportions of the field fills a wide or a tall one alike.
 */
function spiralPlace(
  w: number,
  h: number,
  field: Field,
  taken: Taken,
  angle0: number,
): CloudRect | null {
  const { width, height, mask } = field;
  const box = mask ? mask.box : { x: 0, y: 0, w: width, h: height };
  if (w > box.w || h > box.h) return null;
  const cx = mask ? mask.centre.x : width / 2;
  const cy = mask ? mask.centre.y : height / 2;
  const squash = box.h / box.w;
  const pitch = Math.min(12, Math.max(4, Math.min(w, h) * 0.45));
  // Far enough to reach every corner of the box from the centre.
  const reachX = Math.max(cx - box.x, box.x + box.w - cx);
  const reachY = Math.max(cy - box.y, box.y + box.h - cy);
  const maxRadius = Math.hypot(reachX, reachY / squash);
  let theta = 0;
  for (;;) {
    const radius = (pitch * theta) / (2 * Math.PI);
    if (radius > maxRadius) return null;
    const x = cx + radius * Math.cos(theta + angle0) - w / 2;
    const y = cy + radius * Math.sin(theta + angle0) * squash - h / 2;
    theta += pitch / Math.max(radius, pitch);
    if (x < EDGE || y < EDGE || x + w > width - EDGE || y + h > height - EDGE) continue;
    const rect = { x, y, w, h };
    if (taken.free(rect) && (!mask || mask.inside(x, y, w, h))) return rect;
  }
}

const asBox = (measured: number | InkBox, fontSize: number): InkBox =>
  typeof measured === "number"
    ? { left: 0, right: measured, ascent: fontSize * 0.8, descent: fontSize * 0.2 }
    : measured;

/** Enlargements tried for a short list, and how full the field can get. */
const GROWTH = [3.2, 2.6, 2.1, 1.7, 1.4, 1.2];
const FULL = 0.7;
const SPREADS = [1, 0.8, 0.64, 0.5, 0.38, 0.28, 0.18, 0.1, 0.04, 0];
/** Smallest font a crowded cloud may fall back to, px. */
const FLOOR_FONT = 9;
/** A layout whose ink alone takes more than this share of the field cannot work out. */
const HOPELESS = 0.95;
/** Share of upright words. */
const UPRIGHT: Readonly<Record<CloudRotation, number>> = { none: 0, some: 0.25, half: 0.5 };

/**
 * Places the words on the frame, biggest first. Font size grows with the count between
 * `minFont` and `maxFont`; a single most frequent word keeps `maxFont`. When some words do
 * not fit, every other word is shrunk step by step and the layout is tried again, so a long
 * text never loses words silently. A word wider than the frame is scaled down to fit it (not
 * below 6 px); the most frequent word is always in the picture, cut with "…" if it is still
 * too wide at 6 px.
 */
export function layoutCloud(
  entries: ReadonlyArray<{ word: string; count: number; weight: number }>,
  options: CloudLayoutOptions,
): CloudLayout {
  const result = placeAll(entries, options);
  if (options.repeat && result.dropped === 0) {
    return { ...result, placements: [...result.placements, ...fillRest(entries, result, options)] };
  }
  return result;
}

/** Most small copies added, so that a big frame stays quick to lay out and to draw. */
const MAX_COPIES = 400;

/** Small copies of the words, in turn, until one size after another finds no more room. */
function fillRest(
  entries: ReadonlyArray<{ word: string }>,
  first: CloudLayout,
  options: CloudLayoutOptions,
): CloudPlacement[] {
  const { width, height, minFont, measure, seed = 1, rotation = "none" } = options;
  const field: Field = { width, height, mask: options.mask ?? null };
  const random = mulberry32(seed + 1);
  const taken = new Taken(field);
  for (const p of first.placements) taken.add(p);
  const out: CloudPlacement[] = [];
  const smallest = first.placements.reduce(
    (m, p) => Math.min(m, p.fontSize),
    Number.POSITIVE_INFINITY,
  );
  const sizes = [0.7, 0.5].map((k) => Math.round(smallest * k)).filter((v) => v >= minFont);
  if (sizes[sizes.length - 1] !== minFont && minFont < smallest) sizes.push(minFont);
  for (const fontSize of sizes) {
    let misses = 0;
    for (let i = 0; misses < Math.min(6, entries.length) && out.length < MAX_COPIES; i++) {
      const index = i % entries.length;
      const box = asBox(measure(entries[index].word, fontSize), fontSize);
      const upright = random() < UPRIGHT[rotation];
      const w = upright ? box.ascent + box.descent : box.left + box.right;
      const h = upright ? box.left + box.right : box.ascent + box.descent;
      const rect = spiralPlace(w, h, field, taken, random() * Math.PI * 2);
      if (!rect) {
        misses++;
        continue;
      }
      misses = 0;
      taken.add(rect);
      out.push({
        ...rect,
        word: entries[index].word,
        fontSize,
        index,
        vertical: upright,
        baseX: rect.x + (upright ? box.ascent : box.left),
        baseY: rect.y + (upright ? box.right : box.ascent),
      });
    }
  }
  return out;
}

function placeAll(
  entries: ReadonlyArray<{ word: string; count: number; weight: number }>,
  options: CloudLayoutOptions,
): CloudLayout {
  const { width, height, minFont, maxFont, seed = 1, scale = "sqrt", rotation = "none" } = options;
  if (entries.length === 0) return { placements: [], dropped: 0 };

  const field: Field = { width, height, mask: options.mask ?? null };
  const measure = (word: string, size: number) => asBox(options.measure(word, size), size);
  const widthOf = (b: InkBox) => b.left + b.right;
  const heightOf = (b: InkBox) => b.ascent + b.descent;
  const max = entries[0].count;
  const soleTop = entries.length === 1 || entries[0].count > entries[1].count;
  const maxWidth = width - 8;
  const maxHeight = height - 8;
  const room = field.mask ? field.mask.area : width * height;

  /**
   * The most frequent word must be in the picture. Still too wide at 6 px (a very long
   * word in a narrow frame, or a measure that rounds up), it first loses a pixel at a
   * time down to 6 px, then is cut with "…" to the longest prefix that fits; only a
   * frame too narrow even for one letter and "…" makes it smaller than 6 px.
   */
  const fitTopWord = (word: string, start: number) => {
    let fontSize = start;
    let box = measure(word, fontSize);
    while (widthOf(box) > maxWidth && fontSize > 6) box = measure(word, --fontSize);
    if (widthOf(box) <= maxWidth) return { label: word, fontSize, box };
    const chars = segmentGraphemes(word);
    const cut = (k: number) => `${chars.slice(0, k).join("")}…`;
    let lo = 1;
    let hi = chars.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (widthOf(measure(cut(mid), fontSize)) <= maxWidth) lo = mid;
      else hi = mid - 1;
    }
    const label = cut(lo);
    box = measure(label, fontSize);
    while (widthOf(box) > maxWidth && fontSize > 1) box = measure(label, --fontSize);
    return { label, fontSize, box };
  };

  const sized = (i: number, spread: number, growth: number, smallest: number) => {
    const full = i === 0 && soleTop ? 1 : spread;
    const share = sizeShare(entries[i].count, max, scale);
    const low = smallest * Math.min(growth, 1.6);
    let fontSize = Math.round(low + share * (maxFont * growth - low) * full);
    fontSize = Math.max(1, Math.min(fontSize, Math.floor(maxHeight)));
    let label = entries[i].word;
    let box = measure(label, fontSize);
    if (widthOf(box) > maxWidth) {
      // Too wide for the frame at this size: shrink it until it fits (not below 6 px).
      fontSize = Math.max(6, Math.floor((fontSize * maxWidth) / widthOf(box)));
      box = measure(label, fontSize);
    }
    if (i === 0 && widthOf(box) > maxWidth)
      ({ label, fontSize, box } = fitTopWord(label, fontSize));
    return { label, fontSize, box };
  };

  const attempt = (
    spread: number,
    growth: number,
    last: boolean,
    smallest = minFont,
  ): CloudLayout | null => {
    const random = mulberry32(seed);
    const items = entries.map((_, i) => sized(i, spread, growth, smallest));
    if (!last) {
      const ink = items.reduce((s, { box }) => s + (widthOf(box) + PAD) * (heightOf(box) + PAD), 0);
      if (ink > room * (growth > 1 ? FULL : HOPELESS)) return null;
    }
    const taken = new Taken(field);
    const placements: CloudPlacement[] = [];
    let dropped = 0;
    for (let i = 0; i < items.length; i++) {
      let { label, fontSize, box } = items[i];
      const angle = random() * Math.PI * 2;
      let upright = i > 0 && random() < UPRIGHT[rotation];
      let rect: CloudRect | null = null;
      const tryPlace = (vertical: boolean) => {
        const w = vertical ? heightOf(box) : widthOf(box);
        const h = vertical ? widthOf(box) : heightOf(box);
        return w <= maxWidth && h <= maxHeight ? spiralPlace(w, h, field, taken, angle) : null;
      };
      rect = tryPlace(upright);
      if (!rect && rotation !== "none" && i > 0) {
        rect = tryPlace(!upright);
        if (rect) upright = !upright;
      }
      // A narrow shape: the top word gives way until it fits.
      while (!rect && i === 0 && fontSize > 6) {
        fontSize = Math.max(6, Math.floor(fontSize * 0.88));
        box = measure(label, fontSize);
        rect = tryPlace(false);
      }
      if (!rect) {
        if (!last) return null;
        dropped++;
        continue;
      }
      taken.add(rect);
      placements.push({
        ...rect,
        word: label,
        fontSize,
        index: i,
        vertical: upright,
        baseX: rect.x + (upright ? box.ascent : box.left),
        baseY: rect.y + (upright ? box.right : box.ascent),
      });
    }
    return { placements, dropped };
  };

  // From the largest sizes to the smallest. Trying them one by one is slow for a crowded
  // cloud (a layout that fails does so late), so the first that fits is found by halving.
  const steps = [
    ...(options.grow ? GROWTH.map((growth) => ({ spread: 1, growth })) : []),
    ...SPREADS.map((spread) => ({ spread, growth: 1 })),
  ];
  let best: CloudLayout | null = null;
  let from = 0;
  let to = steps.length - 1;
  while (from <= to) {
    const middle = (from + to) >> 1;
    const tried = attempt(steps[middle].spread, steps[middle].growth, false);
    if (tried) {
      best = tried;
      to = middle - 1;
    } else from = middle + 1;
  }
  if (best) return best;
  // Every word at the smallest size and still no room: go below it, then leave words out.
  const floor = Math.min(minFont, FLOOR_FONT);
  const result = attempt(0, 1, true, floor);
  if (result) return result;
  return { placements: [], dropped: entries.length };
}
