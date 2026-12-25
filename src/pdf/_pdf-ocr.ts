/**
 * Puts recognised text where it stands on a scanned page, so that the layout code can tell
 * headings, lists and columns as it does on any other page, and finds the pictures of a scan.
 */

import { centreInside, centreX, centreY } from "./_pdf-geom.js";
import { measurePage, median } from "./_pdf-metrics.js";
import {
  type Box,
  type Glyph,
  type PageContent,
  type Row,
  type TextStyle,
  type Word,
  hasRtl,
} from "./_pdf-page.js";

/** Positions are in points on the upright page, from the top left. */
export interface OcrWord extends Box {
  text: string;
}

export interface OcrLine {
  words: OcrWord[];
  /** Baseline as a straight line through two points. */
  baseline: Box;
  /** Height of the letters without ascenders and descenders; 0 when unknown. */
  xHeight: number;
}

export interface OcrPicture extends Box {
  bytes: Uint8Array;
  ext: "png" | "jpeg";
}

export interface OcrPage {
  lines: OcrLine[];
  /** Pictures cut out of the scan. */
  pictures?: OcrPicture[];
}

/** The x-height of common text faces is about half of the type size. */
const X_HEIGHT = 0.49;

/** A word space of common text faces, in em (Times 0.25, Helvetica 0.28). */
const OCR_SPACE_EM = 0.25;

/** Letters as high as an x, and letters as high as a capital. */
const SMALL = /^[acemnorsuvwxzавгежзиклмнопстхчшъыьэюяαεικνοπσςτυω]$/u;
const TALL = /^[A-Zbdfhkl0-9А-ЕЖ-ИК-ФХЧШЪ-Яäöü]$/u;

/**
 * Height of the small letters of a line, from the boxes of its letters: a far better measure than
 * the height of the line, which depends on what letters happen to be in it. 0 when there are none.
 */
export function xHeightOf(letters: Array<{ text: string; y0: number; y1: number }>): number {
  const heights = (re: RegExp) =>
    letters.filter((l) => re.test(l.text) && l.y1 > l.y0).map((l) => l.y1 - l.y0);
  const small = heights(SMALL);
  if (small.length >= 3) return median(small);
  const tall = heights(TALL);
  if (tall.length >= 2) return median(tall) / 1.43;
  return small.length ? median(small) : 0;
}

const charsOf = (l: OcrLine) => l.words.reduce((n, w) => n + w.text.length, 0);

/** How far the scan is turned: rise of the lines per point of width. */
function skewOf(lines: OcrLine[]): number {
  const slopes: number[] = [];
  for (const l of lines) {
    const dx = l.baseline.x1 - l.baseline.x0;
    if (dx > 120) slopes.push((l.baseline.y1 - l.baseline.y0) / dx);
  }
  const s = slopes.length >= 3 ? median(slopes) : 0;
  return Math.abs(s) < 0.09 ? s : 0;
}

/**
 * Type sizes of all recognised lines. One line is measured to within a tenth or so; what is close
 * to the body size gets it, and the rest is evened out among lines of about the same size.
 */
export function ocrSizes(pages: OcrPage[]): Map<OcrLine, number> {
  const lines = pages.flatMap((p) => p.lines).filter((l) => l.words.length > 0);
  const raw = (l: OcrLine) => {
    if (l.xHeight > 0) return l.xHeight / X_HEIGHT;
    const h = Math.max(...l.words.map((w) => w.y1 - w.y0));
    return h / 0.95;
  };
  const weighted: number[] = [];
  for (const l of lines)
    for (let i = 0; i < Math.min(200, charsOf(l)); i += 8) weighted.push(raw(l));
  const body = Math.max(5, Math.round(median(weighted) * 2) / 2);
  const out = new Map<OcrLine, number>();
  const other: OcrLine[] = [];
  for (const l of lines) {
    const ratio = raw(l) / body;
    // Figures and signs alone have no x-height to measure.
    const letters =
      l.words
        .map((w) => w.text)
        .join("")
        .match(/\p{Ll}/gu)?.length ?? 0;
    // A line that stands taller than it is wide is sideways text in the margin.
    const tall =
      Math.max(...l.words.map((w) => w.y1)) - Math.min(...l.words.map((w) => w.y0)) >
      1.5 * (l.words[l.words.length - 1].x1 - l.words[0].x0);
    if (tall && charsOf(l) > 3) {
      out.set(l, body);
      continue;
    }
    const near = ratio > 0.88 && ratio < 1.12;
    if (near || (letters < 3 && ratio > 0.6 && ratio < 1.6)) out.set(l, body);
    else other.push(l);
  }
  other.sort((a, b) => raw(a) - raw(b));
  for (let i = 0; i < other.length; ) {
    let j = i;
    while (j < other.length && raw(other[j]) < raw(other[i]) * 1.14) j++;
    const size = Math.round(median(other.slice(i, j).map(raw)) * 2) / 2;
    for (const l of other.slice(i, j)) out.set(l, Math.max(4, size));
    i = j;
  }
  return out;
}

const BULLET_LIKE = /^[•●▪■□○◦·*¢«»©®°eеы+>~-]$/u;
/** A bullet run into the word after it: "«rain", "ыБольше". */
const GLUED = /^(?:[•●▪■·*¢«©®°+>~]\p{L}|\p{Ll}\p{Lu}\p{Ll})/u;

/** Recognition reads a bullet as some other sign, but always at the start of a hanging line. */
function bullets(lines: Array<{ line: OcrLine; size: number }>): Set<OcrWord> {
  const starts = lines.filter(({ line, size }) => {
    const [first, second] = line.words;
    if (!first || !second || !BULLET_LIKE.test(first.text)) return false;
    return second.x0 - first.x1 > 0.45 * size && first.x1 - first.x0 < size;
  });
  const left = Math.min(...lines.map((l) => l.line.words[0]?.x0 ?? Number.POSITIVE_INFINITY));
  const out = new Set<OcrWord>();
  const at: number[] = [];
  for (const { line, size } of starts) {
    const [first, second] = line.words;
    const alike = starts.filter((o) => Math.abs(o.line.words[0].x0 - first.x0) < 0.5 * size).length;
    const hangs = lines.some(
      (o) => o.line !== line && Math.abs((o.line.words[0]?.x0 ?? 0) - second.x0) < 0.4 * size,
    );
    if (alike < 2 || (first.x0 <= left + 0.4 * size && !hangs)) continue;
    out.add(first);
    at.push(first.x0);
  }
  for (const { line, size } of lines) {
    const [first] = line.words;
    if (!first || out.has(first) || !GLUED.test(first.text) || first.text.includes("»")) continue;
    if (!at.some((x) => Math.abs(x - first.x0) < 0.4 * size)) continue;
    const bullet = { ...first, x1: first.x0 + 0.4 * size, text: "•" };
    line.words[0] = { ...first, x0: first.x0 + size, text: first.text.slice(1) };
    line.words.unshift(bullet);
    out.add(bullet);
  }
  return out;
}

/** The page as the layout code reads it. */
export function ocrContent(
  page: PageContent,
  ocr: OcrPage,
  sizes: Map<OcrLine, number>,
  look: { font: string },
): PageContent {
  const skew = skewOf(ocr.lines);
  const turn = (x: number, y: number): [number, number] => [x + skew * y, y - skew * x];
  // Words on a picture are part of it.
  let drawnWords = 0;
  const free = (w: OcrWord) => {
    const on = page.pictures.some((p) => centreInside(w, p));
    if (on) drawnWords++;
    return !on;
  };
  const lines = ocr.lines
    .map((l) => ({ ...l, words: l.words.filter((w) => w.text.trim() !== "" && free(w)) }))
    .map((line, i) => ({ line, size: sizes.get(ocr.lines[i]) ?? 11 }))
    .filter(({ line }) => line.words.length > 0);
  const marks = bullets(lines);
  const rows: Row[] = [];
  const all: Glyph[] = [];
  let chars = 0;
  let runs = 0;
  for (const { line, size } of lines) {
    const style: TextStyle = {
      font: look.font,
      size,
      bold: false,
      italic: false,
      color: "",
      shade: "",
      underline: false,
      strike: false,
      vert: "",
      link: "",
    };
    const b = line.baseline;
    const y = turn(centreX(b), centreY(b))[1];
    const words: Word[] = line.words.map((w) => {
      const text = marks.has(w) ? "•" : w.text.trim();
      const letters = [...text];
      const [x0] = turn(w.x0, w.y1);
      const x1 = x0 + (w.x1 - w.x0);
      const step = (x1 - x0) / letters.length;
      const glyphs = letters.map((c, k): Glyph => {
        // Recognised letters are the glyphs of the page now, numbered in reading order.
        const glyph: Glyph = {
          id: all.length,
          c,
          x: x0 + k * step,
          y,
          w: step,
          style,
          mono: false,
          hidden: false,
          tag: undefined,
          // Each recognised word is a run of its own, its letters spaced evenly.
          run: runs,
          adv: step,
          sw: OCR_SPACE_EM * size,
          // The fields of every glyph of a page, unset (see readOps in _pdf-page.ts).
          unmapped: undefined,
          rise: undefined,
          hostY: undefined,
          note: undefined,
        };
        all.push(glyph);
        return glyph;
      });
      chars += text.length;
      runs++;
      return { glyphs, x0, x1, y, size, text, grid: -1, cell: -1 };
    });
    if (words.some((w) => hasRtl(w.text))) {
      // Recognised words come in reading order already.
      rows.push({ y, size, words });
      continue;
    }
    rows.push({ y, size, words: words.sort((p, q) => p.x0 - q.x0) });
  }
  rows.sort((p, q) => p.y - q.y);
  return {
    ...page,
    rows,
    rules: [],
    vrules: [],
    bars: [],
    frames: [],
    turned: [],
    chars,
    scanned: false,
    ocrLayer: true,
    drawnWords: page.drawnWords + drawnWords,
    stamped: false,
    recognized: true,
    metrics: measurePage(rows),
    glyphs: all,
    dropped: [],
  };
}

/** Pixels of a page, four bytes each. */
export interface PagePixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/**
 * Pictures of a scan, in pixels: dark areas of some size with no recognised text on them. Rules,
 * frames, tables and the shadow along the edge of the paper are not pictures.
 */
export function scanPictures(image: PagePixels, words: Box[]): Box[] {
  const { width, height, data } = image;
  const cell = Math.max(4, Math.round(width / 320));
  const cols = Math.floor(width / cell);
  const rows = Math.floor(height / cell);
  if (cols < 20 || rows < 20) return [];
  // Mean brightness of every cell, from a few of its pixels.
  const light = new Float32Array(cols * rows);
  const step = Math.max(1, Math.floor(cell / 4));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let n = 0;
      for (let y = r * cell; y < (r + 1) * cell; y += step)
        for (let x = c * cell; x < (c + 1) * cell; x += step) {
          const i = (y * width + x) * 4;
          sum += 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
          n++;
        }
      light[r * cols + c] = sum / n;
    }
  const sorted = Float32Array.from(light).sort();
  const paper = sorted[Math.floor(sorted.length * 0.8)];
  const ink = new Uint8Array(cols * rows);
  for (let i = 0; i < ink.length; i++) ink[i] = light[i] < paper - 22 ? 1 : 0;
  for (const w of words) {
    const pad = 0.35 * (w.y1 - w.y0);
    const c1 = Math.min(cols - 1, Math.floor((w.x1 + pad) / cell));
    const r1 = Math.min(rows - 1, Math.floor((w.y1 + pad) / cell));
    for (let r = Math.max(0, Math.floor((w.y0 - pad) / cell)); r <= r1; r++)
      for (let c = Math.max(0, Math.floor((w.x0 - pad) / cell)); c <= c1; c++)
        ink[r * cols + c] = 0;
  }

  // Pieces, with gaps of up to three cells bridged.
  const label = new Int32Array(cols * rows).fill(-1);
  const found: Array<{ c0: number; c1: number; r0: number; r1: number; n: number }> = [];
  const reach = 3;
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || label[start] >= 0) continue;
    const id = found.length;
    const box = { c0: cols, c1: 0, r0: rows, r1: 0, n: 0 };
    const queue = [start];
    label[start] = id;
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      const r = Math.floor(at / cols);
      const c = at % cols;
      box.n++;
      box.c0 = Math.min(box.c0, c);
      box.c1 = Math.max(box.c1, c);
      box.r0 = Math.min(box.r0, r);
      box.r1 = Math.max(box.r1, r);
      for (let dr = -reach; dr <= reach; dr++)
        for (let dc = -reach; dc <= reach; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
          const next = rr * cols + cc;
          if (!ink[next] || label[next] >= 0) continue;
          label[next] = id;
          queue.push(next);
        }
    }
    found.push(box);
  }
  // Bars of a chart and parts of a drawing stand a little apart.
  const gap = Math.round(0.035 * cols);
  const parts = found.filter(
    (f) => f.n >= 12 && (f.c1 - f.c0 > 0.02 * cols || f.r1 - f.r0 > 0.02 * rows),
  );
  for (let i = 0; i < parts.length && parts.length < 400; i++)
    for (let k = parts.length - 1; k > i; k--) {
      const a = parts[i];
      const b = parts[k];
      const near =
        a.c0 - gap <= b.c1 && b.c0 - gap <= a.c1 && a.r0 - gap <= b.r1 && b.r0 - gap <= a.r1;
      const beside = a.c0 <= b.c1 && b.c0 <= a.c1;
      const level = a.r0 <= b.r1 && b.r0 <= a.r1;
      if (!near || !(beside || level)) continue;
      a.c0 = Math.min(a.c0, b.c0);
      a.c1 = Math.max(a.c1, b.c1);
      a.r0 = Math.min(a.r0, b.r0);
      a.r1 = Math.max(a.r1, b.r1);
      a.n += b.n;
      parts.splice(k, 1);
      k = parts.length;
    }
  const out: Box[] = [];
  for (const f of parts) {
    const w = f.c1 - f.c0 + 1;
    const h = f.r1 - f.r0 + 1;
    if (w < 0.08 * cols || h < 0.035 * rows || w * h > 0.85 * cols * rows) continue;
    // The shadow of the spine or the edge of the sheet.
    const edge = f.c0 < 3 || f.r0 < 3 || f.c1 > cols - 4 || f.r1 > rows - 4;
    if (edge && (w < 0.06 * cols || h < 0.06 * rows || w > 0.9 * cols || h > 0.9 * rows)) continue;
    const box: Box = {
      x0: f.c0 * cell,
      y0: f.r0 * cell,
      x1: (f.c1 + 1) * cell,
      y1: (f.r1 + 1) * cell,
    };
    const inside = words.filter((o) => centreInside(o, box));
    const covered = inside.reduce((n, o) => n + (o.x1 - o.x0) * (o.y1 - o.y0), 0);
    if (inside.length > 5 && covered > 0.06 * (box.x1 - box.x0) * (box.y1 - box.y0)) continue;
    // Lines drawn around nothing: a frame, a form, a signature box.
    if (f.n < 0.07 * w * h && inside.length > 0) continue;
    if (f.n < 0.03 * w * h) continue;
    out.push(box);
  }
  return out.sort((a, b) => a.y0 - b.y0).slice(0, 12);
}
