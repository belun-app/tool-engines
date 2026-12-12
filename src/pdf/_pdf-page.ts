/**
 * Reads the display list of a PDF page (see pdf-to-jpg.ts) as content rather than drawing:
 * words on baselines, ruled table grids, pictures, vector drawings and underlines.
 *
 * All coordinates are in points in the upright page a reader sees, with the origin at the
 * top left and y growing downwards.
 */

import type { PageTags, Tag } from "./_pdf-tags.js";
import {
  type ImageSource,
  type Matrix,
  type PathCmd,
  type RenderedPage,
  pageViewport,
} from "./pdf-to-jpg.js";

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** How a piece of text looks. Colours are RRGGBB; "" means automatic (black). */
export interface TextStyle {
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  /** Colour behind white text, so that it stays readable on a white Word page. */
  shade: string;
  underline: boolean;
  strike: boolean;
  vert: "" | "superscript" | "subscript";
  link: string;
}

export interface Glyph {
  c: string;
  x: number;
  y: number;
  w: number;
  style: TextStyle;
  mono: boolean;
  hidden: boolean;
  tag?: Tag;
  /** The note this superscript mark leads to. */
  note?: number;
  /** Where a sideways glyph really is on the page. */
  at?: [number, number];
}

export interface Word {
  glyphs: Glyph[];
  x0: number;
  x1: number;
  /** Baseline. */
  y: number;
  size: number;
  text: string;
  /** Index of the grid cell the word sits in, or -1. */
  grid: number;
  cell: number;
  tag?: Tag;
}

/** Words sharing a baseline, left to right. */
export interface Row {
  y: number;
  size: number;
  words: Word[];
}

export interface GridCell extends Box {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  shade: string;
}

export interface Grid extends Box {
  xs: number[];
  ys: number[];
  cells: GridCell[];
  color: string;
  width: number;
  /**
   * Ruled across only, with no rules between the columns: the number of rows of its head
   * (above the first rule inside). Undefined for a grid of drawn cells.
   */
  open?: number;
}

export interface Picture extends Box {
  source: ImageSource | null;
  ref: number | null;
  /** Clockwise, degrees. */
  rotate: number;
  flip: boolean;
  /** Fractions cut off each side by the clip path. */
  crop: { l: number; t: number; r: number; b: number } | null;
  /** Drawn behind text. */
  behind: boolean;
  /** A region of vector drawing to be rasterised; `source` is null. */
  vector: boolean;
}

export interface LinkArea extends Box {
  url: string;
}

export interface PageContent {
  index: number;
  width: number;
  height: number;
  rows: Row[];
  grids: Grid[];
  /** Horizontal rules that are no part of a table. */
  rules: Box[];
  pictures: Picture[];
  /** Sideways text, one row per baseline. */
  turned: Row[];
  /** Characters of text found, spaces excluded. */
  chars: number;
  /** No text at all, but something is drawn: a scan or text converted to curves. */
  scanned: boolean;
  /** The text came from an invisible OCR layer. */
  ocrLayer: boolean;
  lostGlyphs: number;
  skippedImages: number;
  /** Words inside a drawing: they go into the document as part of its picture. */
  drawnWords: number;
  /** Diagonal text (a watermark), which is left out. */
  stamped: boolean;
  /** The text was recognised: words are as wide as their ink and edges are a little off. */
  recognized?: boolean;
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function mul(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** "rgb(12,34,56)" to "0C2238"; near-black becomes "" (automatic). */
export function hexColor(css: string | null): string {
  const m = css?.match(/(\d+)\D+(\d+)\D+(\d+)/);
  if (!m) return "";
  const rgb = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (rgb.every((v) => v < 0x28)) return "";
  return rgb.map((v) => Math.min(255, v).toString(16).padStart(2, "0").toUpperCase()).join("");
}

function isNearWhite(hex: string): boolean {
  return hex !== "" && [0, 2, 4].every((i) => Number.parseInt(hex.slice(i, i + 2), 16) >= 0xf0);
}

/** Widely used PostScript names whose Word family name cannot be guessed from the spelling. */
const FONT_ALIASES: Array<[RegExp, string]> = [
  [/^(arial|helvetica|liberationsans|nimbussan)/, "Arial"],
  [/^(timesnewroman|times|liberationserif|nimbusrom|termes)/, "Times New Roman"],
  [/^(couriernew|courier|liberationmono|nimbusmon)/, "Courier New"],
  [/^(cmtt|sftt|lmmono)/, "Courier New"],
  [/^(cmss|sfss|lmsans)/, "Arial"],
  [/^(cm[a-z]*\d|sfrm|sfbx|sfti|lmroman|lmmath|computermodern|msbm|msam|rsfs)/, "Times New Roman"],
  [/^calibri/, "Calibri"],
  [/^cambria/, "Cambria"],
  [/^georgia/, "Georgia"],
  [/^verdana/, "Verdana"],
  [/^tahoma/, "Tahoma"],
  [/^garamond/, "Garamond"],
  [/^segoeui/, "Segoe UI"],
];

/** A family name Word understands for a PDF /BaseFont. `family` is the renderer's CSS guess. */
export function wordFontName(baseFont: string, family: string): string {
  const fallback = family.includes("Courier")
    ? "Courier New"
    : family.includes("Times")
      ? "Times New Roman"
      : "Arial";
  const bare = baseFont.replace(/^[A-Z]{6}\+/, "").split(/[-,]/)[0];
  const key = bare.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const [re, name] of FONT_ALIASES) if (re.test(key)) return name;
  const name = bare
    .replace(/(PSMT|PS|MT|Std|Pro)$/, "")
    .replace(/(Regular|Bold|Italic|Oblique|Light|Medium|SemiBold|Semibold)+$/, "")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  // "F1", "TT0", "T3_2" and machine-made names say nothing about the typeface.
  if (!/^[A-Za-z][A-Za-z ]{2,30}( ?\d{1,2})?$/.test(name) || /^(font|untitled|unnamed)/i.test(name))
    return fallback;
  return name;
}

const PUA: Record<number, string> = {
  61623: "•",
  61607: "▪",
  61608: "◻",
  61551: "o",
  61558: "❖",
  61656: "➢",
  61664: "→",
  61692: "✓",
};

const LIGATURES: Record<number, string> = {
  64256: "ff",
  64257: "fi",
  64258: "fl",
  64259: "ffi",
  64260: "ffl",
  64261: "st",
  64262: "st",
};

function cleanChar(c: string): string {
  let out = "";
  for (const ch of c) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0xfffd || code === 0x200b || code === 0xfeff) continue;
    out += PUA[code] ?? LIGATURES[code] ?? (code === 0xa0 ? " " : ch);
  }
  return out;
}

const isRtl = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x590 && c <= 0x8ff) || (c >= 0xfb1d && c <= 0xfdff) || (c >= 0xfe70 && c <= 0xfefc);
};

export function hasRtl(text: string): boolean {
  for (const ch of text) if (isRtl(ch)) return true;
  return false;
}

const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/* ------------------------------------------------------------------ *
 * Reading the display list
 * ------------------------------------------------------------------ */

interface Rule {
  /** Position across the line (y of a horizontal rule, x of a vertical one). */
  at: number;
  from: number;
  to: number;
  width: number;
  color: string;
  used: boolean;
}

interface Fill extends Box {
  color: string;
}

interface Shape extends Box {
  weight: number;
  filled: boolean;
}

interface Raw {
  glyphs: Glyph[];
  /** Text at 90, 180 or 270 degrees, in coordinates turned upright. */
  rotated: Glyph[];
  /** Where visible text at any other angle stands. */
  diagonal: Array<[number, number]>;
  h: Rule[];
  v: Rule[];
  fills: Fill[];
  shapes: Shape[];
  pictures: Picture[];
}

function pathBox(path: PathCmd[], m: Matrix): Box {
  const b: Box = {
    x0: Number.POSITIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
  };
  for (const cmd of path) {
    if (cmd.c === "h") continue;
    for (let i = 0; i < cmd.p.length; i += 2) {
      const [x, y] = apply(m, cmd.p[i], cmd.p[i + 1]);
      b.x0 = Math.min(b.x0, x);
      b.y0 = Math.min(b.y0, y);
      b.x1 = Math.max(b.x1, x);
      b.y1 = Math.max(b.y1, y);
    }
  }
  return b;
}

function intersect(a: Box, b: Box): Box {
  return {
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1),
  };
}

/** Subpaths as view-space points; `curved` when any segment is a Bézier. */
function subpaths(path: PathCmd[], m: Matrix) {
  const out: Array<{ pts: Array<[number, number]>; closed: boolean; curved: boolean }> = [];
  for (const cmd of path) {
    if (cmd.c === "m") out.push({ pts: [apply(m, ...cmd.p)], closed: false, curved: false });
    const last = out[out.length - 1];
    if (!last) continue;
    if (cmd.c === "l") last.pts.push(apply(m, ...cmd.p));
    else if (cmd.c === "b") {
      last.curved = true;
      // Control points bound the curve; its end points alone can lie on one line.
      for (let i = 0; i < 6; i += 2) last.pts.push(apply(m, cmd.p[i], cmd.p[i + 1]));
    } else if (cmd.c === "h") last.closed = true;
  }
  return out;
}

const THIN = 2.6;

function readOps(page: RenderedPage, tags?: PageTags): Raw {
  const vp = pageViewport(page, 1);
  const base = vp.transform;
  const raw: Raw = {
    glyphs: [],
    rotated: [],
    diagonal: [],
    h: [],
    v: [],
    fills: [],
    shapes: [],
    pictures: [],
  };
  const pageBox: Box = { x0: 0, y0: 0, x1: vp.width, y1: vp.height };
  let clip = pageBox;
  const clips: Box[] = [];

  const rule = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    width: number,
    color: string,
  ): boolean => {
    const c = {
      x0: Math.max(Math.min(ax, bx), clip.x0),
      x1: Math.min(Math.max(ax, bx), clip.x1),
      y0: Math.max(Math.min(ay, by), clip.y0),
      y1: Math.min(Math.max(ay, by), clip.y1),
    };
    if (Math.abs(ay - by) < 0.7) {
      if (c.x1 - c.x0 >= 2 && c.y1 - c.y0 > -1)
        raw.h.push({ at: (ay + by) / 2, from: c.x0, to: c.x1, width, color, used: false });
      return true;
    }
    if (Math.abs(ax - bx) < 0.7) {
      if (c.y1 - c.y0 >= 2 && c.x1 - c.x0 > -1)
        raw.v.push({ at: (ax + bx) / 2, from: c.y0, to: c.y1, width, color, used: false });
      return true;
    }
    return false;
  };

  for (const op of page.ops) {
    switch (op.t) {
      case "save":
        clips.push(clip);
        break;
      case "restore":
        clip = clips.pop() ?? clip;
        break;
      case "clip":
        clip = intersect(clip, pathBox(op.path, base));
        break;

      case "fill": {
        const color = hexColor(op.color) || "000000";
        for (const sub of subpaths(op.path, base)) {
          const xs = sub.pts.map((p) => p[0]);
          const ys = sub.pts.map((p) => p[1]);
          const box = intersect(clip, {
            x0: Math.min(...xs),
            y0: Math.min(...ys),
            x1: Math.max(...xs),
            y1: Math.max(...ys),
          });
          const w = box.x1 - box.x0;
          const h = box.y1 - box.y0;
          if (w < 0 || h < 0) continue;
          const straight =
            !sub.curved &&
            sub.pts.length <= 5 &&
            sub.pts.every((p, i) => {
              const q = sub.pts[(i + 1) % sub.pts.length];
              return Math.abs(p[0] - q[0]) < 0.5 || Math.abs(p[1] - q[1]) < 0.5;
            });
          if (straight && h <= THIN && w > 2 * h && w >= 3) {
            const y = (box.y0 + box.y1) / 2;
            rule(box.x0, y, box.x1, y, h, color);
          } else if (straight && w <= THIN && h > 2 * w && h >= 3) {
            const x = (box.x0 + box.x1) / 2;
            rule(x, box.y0, x, box.y1, w, color);
          } else if (straight) {
            if (w > 1 && h > 1 && op.alpha > 0.05) raw.fills.push({ ...box, color });
          } else if (w > 0.5 && h > 0.5) {
            raw.shapes.push({ ...box, weight: Math.max(1, sub.pts.length / 16), filled: true });
          }
        }
        break;
      }

      case "stroke": {
        const color = hexColor(op.color) || "000000";
        for (const sub of subpaths(op.path, base)) {
          let odd = sub.curved;
          const pts = sub.closed && sub.pts.length > 2 ? [...sub.pts, sub.pts[0]] : sub.pts;
          if (!sub.curved) {
            for (let i = 0; i + 1 < pts.length; i++) {
              if (!rule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], op.width, color))
                odd = true;
            }
          }
          if (odd) {
            const xs = pts.map((p) => p[0]);
            const ys = pts.map((p) => p[1]);
            const box = intersect(clip, {
              x0: Math.min(...xs),
              y0: Math.min(...ys),
              x1: Math.max(...xs),
              y1: Math.max(...ys),
            });
            if (box.x1 >= box.x0 && box.y1 >= box.y0)
              raw.shapes.push({ ...box, weight: Math.max(1, pts.length / 16), filled: false });
          }
        }
        break;
      }

      case "text": {
        const m = mul(op.m, base);
        const flip = op.size < 0 ? -1 : 1;
        const along = Math.hypot(m[0], m[1]) || 1;
        const size = Math.abs(op.size) * Math.hypot(m[2], m[3]);
        if (!(size > 0.5) || size > 2000) break;
        const angle = Math.atan2(m[1] * flip, m[0] * flip);
        const style: TextStyle = {
          font: wordFontName(op.fontName ?? "", op.family),
          size: Math.round(size * 2) / 2 || 0.5,
          bold: op.weight === "bold" || (op.fill !== null && op.stroke !== null),
          italic: op.style === "italic",
          color: hexColor(op.fill ?? op.stroke),
          shade: "",
          underline: false,
          strike: false,
          // Fonts that hold nothing but raised figures ("ntxsups", "MinionPro-Sups").
          vert: /sups(?:$|[-_,])|superior/i.test(op.fontName ?? "") ? "superscript" : "",
          link: "",
        };
        const mono = op.family.includes("Courier");
        // TeX hangs radicals and big operators below their baseline.
        const tex = /^cm(sy|ex)/i.test(op.fontName ?? "");
        const hang = (c: string) =>
          tex && (c === "√" || /^cmex/i.test(op.fontName ?? "")) ? 0.76 * size : 0;
        const upright = Math.abs(angle) < 0.035;
        const run: Glyph[] = [];
        const tag = op.mark ? tags?.get(op.mark) : undefined;
        for (const g of op.glyphs) {
          const c = cleanChar(g.c);
          if (c === "") continue;
          const [px, py] = apply(m, g.x, op.rise);
          const w = Math.abs(g.w ?? 0) * along;
          run.push({
            c,
            x: flip < 0 ? px - w : px,
            y: py + hang(c),
            w,
            style,
            mono,
            hidden: !!op.hidden,
            tag,
          });
        }
        if (upright) {
          for (const g of run) {
            const inside =
              g.x + g.w > -2 && g.x < vp.width + 2 && g.y > -2 && g.y - size * 0.5 < vp.height + 2;
            if (inside) raw.glyphs.push(g);
          }
        } else if (run.length > 0) {
          // Turned text: lay it out along its own baseline, starting where it starts.
          const ux = Math.cos(angle);
          const uy = Math.sin(angle);
          const turned = run.map((g) => ({
            ...g,
            x: g.x * ux + g.y * uy,
            y: g.y * ux - g.x * uy,
            at: [g.x, g.y] as [number, number],
          }));
          const quarter = Math.abs(angle / (Math.PI / 2) - Math.round(angle / (Math.PI / 2)));
          const seen = turned.filter((g) => !g.hidden);
          if (quarter < 0.06) raw.rotated.push(...seen);
          else raw.diagonal.push(...seen.filter((g) => g.c.trim()).map((g) => g.at));
        }
        break;
      }

      case "image": {
        const m = mul(op.m, base);
        const w = Math.hypot(m[0], m[1]);
        const h = Math.hypot(m[2], m[3]);
        const corners = [apply(m, 0, 0), apply(m, 1, 0), apply(m, 0, 1), apply(m, 1, 1)];
        const full: Box = {
          x0: Math.min(...corners.map((c) => c[0])),
          y0: Math.min(...corners.map((c) => c[1])),
          x1: Math.max(...corners.map((c) => c[0])),
          y1: Math.max(...corners.map((c) => c[1])),
        };
        const box = intersect(intersect(clip, pageBox), full);
        if (box.x1 - box.x0 < 4 || box.y1 - box.y0 < 4 || w < 1 || h < 1) break;
        const det = m[0] * m[3] - m[1] * m[2];
        const rotate = Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI);
        const fw = full.x1 - full.x0;
        const fh = full.y1 - full.y0;
        const cut = {
          l: (box.x0 - full.x0) / fw,
          t: (box.y0 - full.y0) / fh,
          r: (full.x1 - box.x1) / fw,
          b: (full.y1 - box.y1) / fh,
        };
        const cropped = Object.values(cut).some((v) => v > 0.01);
        raw.pictures.push({
          ...(cropped && rotate === 0 ? box : full),
          source: op.image,
          ref: op.ref ?? null,
          rotate,
          // An upright PDF image has y up, so its matrix mirrors once on the way to the screen.
          flip: det > 0,
          crop: cropped && rotate === 0 ? cut : null,
          behind: false,
          vector: false,
        });
        break;
      }
    }
  }
  return raw;
}

/* ------------------------------------------------------------------ *
 * Ruled tables
 * ------------------------------------------------------------------ */

const TOL = 3;

/** Joins collinear pieces of rules: many producers draw a border one cell at a time. */
function mergeRules(rules: Rule[]): Rule[] {
  const sorted = [...rules].sort((a, b) => a.at - b.at || a.from - b.from);
  const out: Rule[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    const group: Rule[] = [];
    while (j < sorted.length && sorted[j].at - sorted[i].at <= 1.2) group.push(sorted[j++]);
    group.sort((a, b) => a.from - b.from);
    let cur: Rule | null = null;
    for (const r of group) {
      if (cur && r.from <= cur.to + 2) {
        cur.to = Math.max(cur.to, r.to);
        cur.width = Math.max(cur.width, r.width);
      } else {
        cur = { ...r };
        out.push(cur);
      }
    }
    i = j;
  }
  return out;
}

function cluster(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  let sum = 0;
  let n = 0;
  for (const v of sorted) {
    if (n > 0 && v - sum / n > TOL) {
      out.push(sum / n);
      sum = 0;
      n = 0;
    }
    sum += v;
    n++;
  }
  if (n > 0) out.push(sum / n);
  return out;
}

function findGrids(h: Rule[], v: Rule[], fills: Fill[], page: Box): Grid[] {
  if (h.length < 2 || v.length < 1 || h.length * v.length > 4_000_000) return [];
  const parent = Array.from({ length: h.length + v.length }, (_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    let cur = i;
    while (parent[cur] !== r) {
      const next = parent[cur];
      parent[cur] = r;
      cur = next;
    }
    return r;
  };
  for (let i = 0; i < h.length; i++) {
    for (let j = 0; j < v.length; j++) {
      const a = h[i];
      const b = v[j];
      if (b.at >= a.from - TOL && b.at <= a.to + TOL && a.at >= b.from - TOL && a.at <= b.to + TOL)
        parent[find(i)] = find(h.length + j);
    }
  }
  const groups = new Map<number, { h: Rule[]; v: Rule[] }>();
  for (let i = 0; i < h.length + v.length; i++) {
    const root = find(i);
    const g = groups.get(root) ?? { h: [], v: [] };
    if (i < h.length) g.h.push(h[i]);
    else g.v.push(v[i - h.length]);
    groups.set(root, g);
  }

  const grids: Grid[] = [];
  for (const g of groups.values()) {
    if (g.h.length < 2 || g.v.length < 1) continue;
    const xs = cluster(g.v.map((r) => r.at));
    const ys = cluster(g.h.map((r) => r.at));
    // A table without its outer side borders: the horizontal rules show how wide it is.
    const left = Math.min(...g.h.map((r) => r.from));
    const right = Math.max(...g.h.map((r) => r.to));
    if (left < xs[0] - 6) xs.unshift(left);
    if (right > xs[xs.length - 1] + 6) xs.push(right);
    const top = Math.min(...g.v.map((r) => r.from));
    const bottom = Math.max(...g.v.map((r) => r.to));
    if (top < ys[0] - 6) ys.unshift(top);
    if (bottom > ys[ys.length - 1] + 6) ys.push(bottom);
    const cols = xs.length - 1;
    const rows = ys.length - 1;
    if (cols < 1 || rows < 1 || cols > 60 || rows > 400) continue;

    const covered = (rules: Rule[], at: number, from: number, to: number) => {
      let sum = 0;
      for (const r of rules) if (Math.abs(r.at - at) <= TOL) sum += overlap(r.from, r.to, from, to);
      return sum >= (to - from) * 0.6;
    };
    const owner = Array.from({ length: rows * cols }, (_, i) => i);
    const top2 = (i: number): number => {
      let r = i;
      while (owner[r] !== r) r = owner[r];
      return r;
    };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = r * cols + c;
        if (c + 1 < cols && !covered(g.v, xs[c + 1], ys[r], ys[r + 1]))
          owner[top2(id + 1)] = top2(id);
        if (r + 1 < rows && !covered(g.h, ys[r + 1], xs[c], xs[c + 1]))
          owner[top2(id + cols)] = top2(id);
      }
    }
    const members = new Map<number, number[]>();
    for (let i = 0; i < rows * cols; i++) {
      const root = top2(i);
      members.set(root, [...(members.get(root) ?? []), i]);
    }
    const cells: GridCell[] = [];
    const push = (r0: number, c0: number, rowSpan: number, colSpan: number) => {
      const cell: GridCell = {
        row: r0,
        col: c0,
        rowSpan,
        colSpan,
        x0: xs[c0],
        x1: xs[c0 + colSpan],
        y0: ys[r0],
        y1: ys[r0 + rowSpan],
        shade: "",
      };
      for (const f of fills) {
        const w = overlap(f.x0, f.x1, cell.x0, cell.x1);
        const hh = overlap(f.y0, f.y1, cell.y0, cell.y1);
        if (w * hh > 0.7 * (cell.x1 - cell.x0) * (cell.y1 - cell.y0))
          cell.shade = isNearWhite(f.color) ? "" : f.color;
      }
      cells.push(cell);
    };
    for (const ids of members.values()) {
      const rr = ids.map((i) => Math.floor(i / cols));
      const cc = ids.map((i) => i % cols);
      const r0 = Math.min(...rr);
      const c0 = Math.min(...cc);
      const rs = Math.max(...rr) - r0 + 1;
      const cs = Math.max(...cc) - c0 + 1;
      if (rs * cs === ids.length) push(r0, c0, rs, cs);
      else for (const i of ids) push(Math.floor(i / cols), i % cols, 1, 1);
    }
    cells.sort((a, b) => a.row - b.row || a.col - b.col);
    const box: Box = { x0: xs[0], y0: ys[0], x1: xs[cols], y1: ys[rows] };
    const area = (box.x1 - box.x0) * (box.y1 - box.y0);
    const pageArea = (page.x1 - page.x0) * (page.y1 - page.y0);
    // One big box around the page is a frame, not a table.
    if (cells.length === 1 && area > 0.5 * pageArea) continue;
    if (box.x1 - box.x0 < 12 || box.y1 - box.y0 < 6) continue;
    const visible = [...g.h, ...g.v].find((r) => !isNearWhite(r.color));
    grids.push({
      ...box,
      xs,
      ys,
      cells,
      color: visible ? (visible.color === "000000" ? "auto" : visible.color) : "FFFFFF",
      width: Math.max(0.25, Math.min(3, median([...g.h, ...g.v].map((r) => r.width)))),
    });
    for (const r of [...g.h, ...g.v]) r.used = true;
  }
  return grids;
}

/* ------------------------------------------------------------------ *
 * Tables ruled across only
 * ------------------------------------------------------------------ */

/** Rules of one table start and end together. */
const sameSpan = (a: Rule, b: Rule) =>
  Math.abs(a.from - b.from) <= TOL && Math.abs(a.to - b.to) <= TOL;

/** Where a word sits for the purpose of finding its cell: the middle of its letters. */
const midY = (w: Word) => w.y - 0.3 * w.size;

/** Words of one line set close together: one cell's text, or text that spans cells. */
function phrases(words: Word[]): Array<{ x0: number; x1: number; words: Word[] }> {
  const out: Array<{ x0: number; x1: number; words: Word[] }> = [];
  for (const w of [...words].sort((a, b) => a.x0 - b.x0)) {
    const last = out[out.length - 1];
    if (last && w.x0 - last.x1 <= 0.6 * Math.max(w.size, last.words[0].size)) {
      last.x1 = Math.max(last.x1, w.x1);
      last.words.push(w);
    } else out.push({ x0: w.x0, x1: w.x1, words: [w] });
  }
  return out;
}

interface OpenLine {
  y: number;
  size: number;
  words: Word[];
  /** Index of the space between two rules of the frame. */
  band: number;
}

/**
 * A table of the kind most reports and papers print: rules across the top, under the head and
 * at the bottom, none between the columns. The columns are the white strips that run down
 * through the lines of the body; a line of the head whose words cross a strip spans those
 * columns. `frame` holds rules of one length, top to bottom.
 */
function openGrid(frame: Rule[], inner: Rule[], rows: Row[]): Grid | null {
  const top = frame[0];
  const bottom = frame[frame.length - 1];
  const x0 = Math.min(...frame.map((r) => r.from));
  const x1 = Math.max(...frame.map((r) => r.to));
  const lines: OpenLine[] = [];
  for (const row of rows) {
    const words = row.words.filter((w) => {
      const cx = (w.x0 + w.x1) / 2;
      return w.grid < 0 && cx > x0 && cx < x1 && midY(w) > top.at && midY(w) < bottom.at;
    });
    if (words.length === 0) continue;
    const y = midY(words[0]);
    let band = 0;
    while (band < frame.length - 2 && y > frame[band + 1].at) band++;
    lines.push({ y: row.y, size: row.size, words, band });
  }
  lines.sort((a, b) => a.y - b.y);
  // The space under the first rule is the head when rules divide the table further.
  const headed = frame.length > 2 && lines.some((l) => l.band === 0);
  const body = headed ? lines.filter((l) => l.band > 0) : lines;
  // Lines of several pieces show the columns; a line of one piece may span them.
  const multi = body.filter((l) => phrases(l.words).length > 1);
  if (multi.length < 2 || multi.length < 0.5 * body.length) return null;
  const em = median(body.map((l) => l.size));
  const spans = multi.flatMap((l) => l.words.map((w) => [w.x0, w.x1] as [number, number]));
  spans.sort((a, b) => a[0] - b[0]);
  const strips: Array<[number, number]> = [];
  let reach = spans[0][1];
  for (const [a, b] of spans.slice(1)) {
    if (a - reach >= 0.9 * em) strips.push([reach, a]);
    reach = Math.max(reach, b);
  }
  if (strips.length === 0) return null;
  const zones = strips.length + 1;
  // Each column must be a column of cells, not of prose.
  const zoneOf = (x: number) => strips.filter(([a]) => x > a).length;
  const chars = Array.from({ length: zones }, () => ({ chars: 0, lines: 0 }));
  const pieces = Array.from({ length: zones }, () => [] as Word[][]);
  for (const l of body) {
    const per = new Map<number, Word[]>();
    for (const w of l.words) {
      const z = zoneOf((w.x0 + w.x1) / 2);
      per.set(z, [...(per.get(z) ?? []), w]);
      chars[z].chars += w.text.length + 1;
    }
    for (const [z, words] of per) {
      chars[z].lines++;
      pieces[z].push(words);
    }
  }
  if (chars.some((c) => c.lines === 0)) return null;
  if (chars.filter((c) => c.chars / c.lines > 36).length >= 2) return null;
  // A column of prose: lines of several words, each ended only because the first word of the
  // next would not have fitted. Cells are short, or figures, or end where their text ends.
  const prose = pieces.map((list) => {
    if (list.length < 4) return false;
    const edge = Math.max(...list.flat().map((w) => w.x1));
    let full = 0;
    for (let k = 0; k + 1 < list.length; k++) {
      const line = list[k];
      const next = list[k + 1][0];
      const room = edge - line[line.length - 1].x1;
      if (room < next.x1 - next.x0 + 0.5 * next.size) full++;
    }
    const worded = list.filter((ws) => ws.filter((w) => /\p{L}{2}/u.test(w.text)).length >= 3);
    return full >= 0.7 * (list.length - 1) && worded.length >= 0.7 * list.length;
  });
  // Two columns of prose are a page set in columns; between only two rules (a head and a foot
  // rule, say) there must be no prose at all.
  if (prose.filter(Boolean).length >= 2 || (frame.length === 2 && prose.some(Boolean))) return null;
  // Rows of a table hold more than one line between two rules somewhere; a rule under every
  // line is a form to fill in.
  const bands = new Map<number, number>();
  for (const l of lines) bands.set(l.band, (bands.get(l.band) ?? 0) + 1);
  if (![...bands.values()].some((n) => n >= 2)) return null;

  // Cut each strip in the widest gap between the words of the head inside it, leaving out
  // words that run over a whole strip: they span columns.
  const crossing = (l: OpenLine) =>
    phrases(l.words).filter((p) => strips.some(([a, b]) => p.x0 <= a && p.x1 >= b));
  const spanning = new Set(lines.flatMap((l) => crossing(l).flatMap((p) => p.words)));
  const headWords = lines
    .filter((l) => !body.includes(l))
    .flatMap((l) => l.words)
    .filter((w) => !spanning.has(w));
  const xs = [x0];
  for (const [a, b] of strips) {
    const taken = headWords
      .filter((w) => w.x1 > a && w.x0 < b)
      .map((w) => [Math.max(a, w.x0), Math.min(b, w.x1)] as [number, number])
      .sort((p, q) => p[0] - q[0]);
    let best: [number, number] = [a, a];
    let from = a;
    for (const [p, q] of [...taken, [b, b] as [number, number]]) {
      if (p - from > best[1] - best[0]) best = [from, p];
      from = Math.max(from, q);
    }
    // A word over the whole strip spans the columns: cut in the middle.
    xs.push(best[1] > best[0] ? (best[0] + best[1]) / 2 : (a + b) / 2);
  }
  xs.push(x1);

  // Rows: the head runs down to the first rule inside, split by short rules under part of it
  // and below a line that spans columns; in the body every line that starts a cell in the
  // first column, or fills two cells, starts a row.
  const groups: OpenLine[][] = [];
  const cuts: number[] = [];
  const head = lines.filter((l) => !body.includes(l));
  if (head.length) {
    const sep = frame[1].at;
    const under = inner.filter(
      (r) => r.at > top.at + 1 && r.at < sep - 1 && r.from >= x0 - TOL && r.to <= x1 + TOL,
    );
    const marks = under.map((r) => r.at);
    let cur: OpenLine[] = [];
    for (const [k, l] of head.entries()) {
      const prev = head[k - 1];
      const split =
        prev &&
        (marks.some((m) => m > midY(prev.words[0]) && m < midY(l.words[0])) ||
          crossing(prev).length > 0 ||
          crossing(l).length > 0);
      if (split && cur.length) {
        groups.push(cur);
        cur = [];
      }
      cur.push(l);
    }
    if (cur.length) groups.push(cur);
  }
  const headRows = groups.length;
  // A short rule under part of the head joins the columns it spans (a "cmidrule").
  const ruled = new Map<number, Set<number>>();
  for (const [r, group] of groups.entries()) {
    const low = midY(group[group.length - 1].words[0]);
    const next = groups[r + 1]?.[0];
    const rule = inner.find(
      (m) =>
        m.at > low &&
        (!next || m.at < midY(next.words[0])) &&
        m.at < frame[1].at - 1 &&
        m.from >= x0 - TOL &&
        m.to <= x1 + TOL &&
        m.to - m.from < x1 - x0 - 2 * TOL,
    );
    if (!rule) continue;
    const words = group.flatMap((l) => l.words);
    const set = new Set<number>();
    for (const [k, [a, b]] of strips.entries())
      if (a >= rule.from - TOL && b <= rule.to + TOL) set.add(k);
    // Only when the words above it stand over that part.
    if (words.every((w) => w.x0 >= rule.from - TOL && w.x1 <= rule.to + TOL)) ruled.set(r, set);
  }
  for (const [k, l] of body.entries()) {
    const prev = body[k - 1];
    const filled = new Set(l.words.map((w) => zoneOf((w.x0 + w.x1) / 2)));
    const starts =
      !prev ||
      prev.band !== l.band ||
      filled.has(0) ||
      filled.size > 1 ||
      crossing(l).length > 0 ||
      l.y - prev.y > 1.6 * Math.max(l.size, prev.size);
    if (starts || groups.length === headRows) groups.push([l]);
    else groups[groups.length - 1].push(l);
  }
  if (groups.length < 2) return null;
  const ys = [top.at];
  for (let k = 1; k < groups.length; k++) {
    const a = groups[k - 1][groups[k - 1].length - 1];
    const b = groups[k][0];
    const ya = midY(a.words[0]);
    const yb = midY(b.words[0]);
    const rule = frame.find((r) => r.at > ya && r.at < yb);
    ys.push(rule ? rule.at : (ya + yb) / 2);
  }
  ys.push(bottom.at);

  const cells: GridCell[] = [];
  for (const [r, group] of groups.entries()) {
    // Columns joined by words that cross the strip between them.
    const joined = new Set<number>(ruled.get(r) ?? []);
    for (const l of group)
      for (const p of crossing(l))
        for (const [k, [a, b]] of strips.entries()) if (p.x0 <= a && p.x1 >= b) joined.add(k);
    let c = 0;
    while (c < zones) {
      let span = 1;
      while (joined.has(c + span - 1)) span++;
      cells.push({
        row: r,
        col: c,
        rowSpan: 1,
        colSpan: span,
        x0: xs[c],
        x1: xs[c + span],
        y0: ys[r],
        y1: ys[r + 1],
        shade: "",
      });
      c += span;
    }
  }
  const visible = frame.find((r) => !isNearWhite(r.color));
  return {
    x0,
    y0: top.at,
    x1,
    y1: bottom.at,
    xs,
    ys,
    cells,
    color: visible ? (visible.color === "000000" ? "auto" : visible.color) : "FFFFFF",
    width: Math.max(0.25, Math.min(3, median(frame.map((r) => r.width)))),
    open: headRows,
  };
}

/** Tables ruled across only, found between rules of one length. */
function openGrids(h: Rule[], rows: Row[], grids: Grid[]): Grid[] {
  const free = h
    .filter((r) => !r.used && r.to - r.from >= 72)
    .filter(
      (r) =>
        !grids.some(
          (g) => r.at >= g.y0 - TOL && r.at <= g.y1 + TOL && r.to > g.x0 && r.from < g.x1,
        ),
    )
    .sort((a, b) => a.at - b.at);
  const out: Grid[] = [];
  const seen = new Set<Rule>();
  for (const first of free) {
    if (seen.has(first)) continue;
    const chain = free.filter((r) => sameSpan(r, first));
    for (const r of chain) seen.add(r);
    if (chain.length < 2 || chain.length > 80) continue;
    let i = 0;
    while (i < chain.length - 1) {
      let found: Grid | null = null;
      let j = chain.length - 1;
      for (; j > i; j--) {
        found = openGrid(chain.slice(i, j + 1), free, rows);
        if (found) break;
      }
      if (!found) {
        i++;
        continue;
      }
      out.push(found);
      for (const r of free)
        if (
          r.at >= found.y0 - 0.5 &&
          r.at <= found.y1 + 0.5 &&
          r.from >= found.x0 - TOL &&
          r.to <= found.x1 + TOL
        )
          r.used = true;
      i = j + 1;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Glyphs to words to rows
 * ------------------------------------------------------------------ */

interface Line {
  y: number;
  size: number;
  glyphs: Glyph[];
}

/** Groups glyphs by baseline. */
function baselines(glyphs: Glyph[]): Line[] {
  const sorted = [...glyphs].sort((a, b) => a.y - b.y);
  const lines: Line[] = [];
  let cur: Line | null = null;
  for (const g of sorted) {
    const size = g.style.size;
    if (cur && g.y - cur.y <= 0.22 * Math.min(size, cur.size)) {
      cur.glyphs.push(g);
      if (size > cur.size) cur.size = size;
    } else {
      cur = { y: g.y, size, glyphs: [g] };
      lines.push(cur);
    }
  }
  for (const line of lines) {
    line.glyphs.sort((a, b) => a.x - b.x);
    // The size most of the line is set in: a stray large initial must not decide it.
    const sizes = line.glyphs.filter((g) => g.c.trim() !== "").map((g) => g.style.size);
    if (sizes.length) line.size = median(sizes);
    line.y = median(line.glyphs.map((g) => g.y));
  }
  return lines;
}

/** Moves small raised or lowered groups onto the line they belong to. */
function attachScripts(lines: Line[]): Line[] {
  const removed = new Set<Line>();
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i];
    if (s.glyphs.length > 40) continue;
    for (let k = -3; k <= 3; k++) {
      const main = lines[i + k];
      if (!main || main === s || removed.has(main) || s.size > 0.85 * main.size) continue;
      const dy = s.y - main.y;
      if (Math.abs(dy) > 0.6 * main.size) continue;
      const groups: Glyph[][] = [];
      for (const g of s.glyphs) {
        if (g.c.trim() === "") continue;
        const last = groups[groups.length - 1];
        const prev = last?.[last.length - 1];
        if (prev && g.x - (prev.x + prev.w) < 0.5 * s.size) last.push(g);
        else groups.push([g]);
      }
      const rest = new Set(s.glyphs);
      for (const group of groups) {
        const x0 = group[0].x;
        const x1 = group[group.length - 1].x + group[group.length - 1].w;
        let near = false;
        let covered = 0;
        for (const g of main.glyphs) {
          if (g.c.trim() === "") continue;
          covered += overlap(x0, x1, g.x, g.x + g.w);
          if (Math.abs(x0 - (g.x + g.w)) < 0.35 * main.size) near = true;
          if (Math.abs(g.x - x1) < 0.2 * main.size) near = true;
        }
        if (!near || covered > 0.3 * (x1 - x0)) continue;
        const vert = dy < 0 ? "superscript" : "subscript";
        for (const g of group) {
          rest.delete(g);
          main.glyphs.push({
            ...g,
            style: { ...g.style, vert, size: main.size },
          });
        }
        main.glyphs.sort((a, b) => a.x - b.x);
      }
      s.glyphs = [...rest];
      if (s.glyphs.every((g) => g.c.trim() === "")) {
        removed.add(s);
        break;
      }
    }
  }
  return lines.filter((l) => !removed.has(l));
}

function cellAt(grids: Grid[], x: number, y: number): [number, number] {
  for (let g = 0; g < grids.length; g++) {
    const grid = grids[g];
    if (x < grid.x0 || x > grid.x1 || y < grid.y0 || y > grid.y1) continue;
    for (let c = 0; c < grid.cells.length; c++) {
      const b = grid.cells[c];
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return [g, c];
    }
  }
  return [-1, -1];
}

function wordsOf(line: Line, grids: Grid[]): Word[] {
  const glyphs = line.glyphs;
  // Whether a gap is a space depends on the text around it: some files draw spaces, some only
  // move on, and letter-spaced text has a gap after every glyph. Pieces set far apart (columns,
  // cells) are judged separately.
  const limits: number[] = [];
  let from = 0;
  for (let i = 1; i <= glyphs.length; i++) {
    const a = glyphs[i - 1];
    const b = glyphs[i];
    if (b && b.x - (a.x + a.w) <= Math.max(1, a.style.size)) continue;
    const piece = glyphs.slice(from, i);
    const spaced = piece.some((g) => g.c === " ");
    const gaps: number[] = [];
    for (let k = 1; k < piece.length; k++)
      if (piece[k - 1].c !== " " && piece[k].c !== " ")
        gaps.push(piece[k].x - (piece[k - 1].x + piece[k - 1].w));
    const usual = gaps.length > 3 ? Math.max(0, median(gaps)) : 0;
    for (const g of piece) limits.push(usual + (spaced ? 0.2 : 0.115) * g.style.size);
    from = i;
  }

  const words: Word[] = [];
  let cur: Glyph[] = [];
  let curCell: [number, number] = [-1, -1];
  const flush = () => {
    if (cur.length === 0) return;
    let text = "";
    for (const g of cur) text += g.c;
    const last = cur[cur.length - 1];
    const own = cur.filter((g) => !g.style.vert);
    words.push({
      glyphs: cur,
      x0: cur[0].x,
      x1: last.x + last.w,
      // Lines of two columns may share a baseline group without sharing a baseline.
      y: own.length ? median(own.map((g) => g.y)) : line.y,
      size: Math.max(...cur.map((g) => g.style.size)),
      text,
      grid: curCell[0],
      cell: curCell[1],
      tag: (own[0] ?? cur[0]).tag,
    });
    cur = [];
  };
  let prev: Glyph | null = null;
  let limit = 0;
  for (const [i, g] of glyphs.entries()) {
    if (g.c.trim() === "") {
      flush();
      prev = null;
      continue;
    }
    // Poor man's bold: the same glyph drawn again a hair to the side.
    if (
      prev &&
      prev.c === g.c &&
      g.x - prev.x < 0.25 * Math.max(g.w, 1) &&
      Math.abs(g.style.size - prev.style.size) < 0.6
    ) {
      prev.style = { ...prev.style, bold: true };
      continue;
    }
    const cell = grids.length ? cellAt(grids, g.x + g.w / 2, g.y - g.style.size * 0.3) : curCell;
    const moved = grids.length > 0 && (cell[0] !== curCell[0] || cell[1] !== curCell[1]);
    if (prev && (moved || g.x - (prev.x + prev.w) > limit)) flush();
    if (cur.length === 0) curCell = cell;
    cur.push(g);
    prev = g;
    limit = limits[i];
  }
  flush();
  return words;
}

/**
 * A drop cap: a large initial that stands beside the first lines of a paragraph and sits on the
 * baseline of the last of them. It goes back to the start of the first line, joined to the rest
 * of its word, in the size of the text; the lines beside it start where it starts.
 */
function dropCaps(rows: Row[]): Row[] {
  const sorted = [...rows].sort((a, b) => a.y - b.y);
  for (const row of sorted) {
    const lead = row.words[0];
    if (!lead) continue;
    // The initial may stand in a word of its own or touch the first word of its line.
    let n = 0;
    while (n < lead.glyphs.length && lead.glyphs[n].style.size >= 2 * row.size) n++;
    const capText = lead.glyphs
      .slice(0, n)
      .map((g) => g.c)
      .join("");
    if (n === 0 || !/^\p{Lu}\p{L}?$/u.test(capText)) continue;
    const last = lead.glyphs[n - 1];
    const cap: Word = {
      ...lead,
      glyphs: lead.glyphs.slice(0, n),
      text: capText,
      x1: last.x + last.w,
      size: Math.max(...lead.glyphs.slice(0, n).map((g) => g.style.size)),
    };
    const tail = lead.glyphs.slice(n);
    const own: Word[] = tail.length
      ? [{ ...lead, glyphs: tail, text: tail.map((g) => g.c).join(""), x0: tail[0].x }]
      : [];
    // Lines beside it: above its baseline, below its top, starting just right of it.
    const beside = sorted.filter(
      (r) =>
        r !== row &&
        r.y < row.y &&
        r.y > row.y - 1.1 * cap.size &&
        Math.abs(r.size - row.size) < 0.15 * row.size &&
        r.words[0].x0 >= cap.x1 - 1 &&
        r.words[0].x0 < cap.x1 + 1.5 * row.size &&
        !r.words.some((w) => w.x0 < cap.x0),
    );
    if (beside.length === 0) continue;
    const first = beside[0];
    const head = first.words[0];
    const glyphs = cap.glyphs.map((g) => ({
      ...g,
      y: head.y,
      style: { ...g.style, size: head.glyphs[0].style.size },
    }));
    row.words = [...own, ...row.words.slice(1)];
    if (head.x0 - cap.x1 < 0.25 * row.size) {
      first.words[0] = {
        ...head,
        glyphs: [...glyphs, ...head.glyphs],
        x0: cap.x0,
        text: cap.text + head.text,
      };
    } else first.words.unshift({ ...cap, glyphs, y: head.y, size: head.size });
    for (const r of [...beside.slice(1), row])
      if (r.words.length) r.words[0] = { ...r.words[0], x0: Math.min(r.words[0].x0, cap.x0) };
  }
  return rows.filter((r) => r.words.length > 0);
}

/** Puts a right-to-left line into reading order; a PDF stores it left to right. */
function reorderRtl(words: Word[]): Word[] {
  const rtlWord = (w: Word) => hasRtl(w.text);
  if (!words.some(rtlWord)) return words;
  for (const w of words) {
    if (!rtlWord(w)) continue;
    w.glyphs.reverse();
    w.text = w.glyphs.map((g) => g.c).join("");
  }
  const rtl = words.filter(rtlWord).length * 2 >= words.length;
  const out: Word[] = [];
  const src = rtl ? [...words].reverse() : words;
  let i = 0;
  while (i < src.length) {
    const inner = rtlWord(src[i]) !== rtl;
    if (!inner) {
      out.push(src[i++]);
      continue;
    }
    const run: Word[] = [];
    while (i < src.length && rtlWord(src[i]) !== rtl) run.push(src[i++]);
    out.push(...run.reverse());
  }
  return out;
}

/** A word that stands for something drawn: a bullet or a tick box. */
function drawnWord(c: string, box: Box, next: Word): Word {
  const style = { ...next.glyphs[0].style, underline: false, strike: false, link: "" };
  const w = box.x1 - box.x0;
  const glyph: Glyph = { c, x: box.x0, y: next.y, w, style, mono: false, hidden: false };
  return { ...next, glyphs: [glyph], x0: box.x0, x1: box.x1, text: c };
}

/** Browsers draw list bullets as small circles and squares rather than as text. */
function drawnBullets(raw: Raw, rows: Row[]): void {
  const dots = [
    ...raw.shapes.map((s) => ({ ...s, round: true })),
    ...raw.fills.map((f) => ({ ...f, round: false, filled: true })),
  ].filter((s) => {
    const w = s.x1 - s.x0;
    const h = s.y1 - s.y0;
    return w >= 1.2 && w <= 9 && Math.abs(w - h) < 0.35 * w;
  });
  if (dots.length === 0 || dots.length > 4000) return;
  const used = new Set<Box>();
  for (const row of rows) {
    for (const d of dots) {
      if (used.has(d)) continue;
      const size = row.size;
      const cy = (d.y0 + d.y1) / 2;
      if (d.x1 - d.x0 > 0.7 * size || cy > row.y - 0.1 * size || cy < row.y - 0.62 * size) continue;
      const at = row.words.findIndex((w) => w.x0 >= d.x1 - 0.5);
      if (at < 0) continue;
      const next = row.words[at];
      const prev = row.words[at - 1];
      const gap = next.x0 - d.x1;
      if (gap > 2.2 * size || (prev && d.x0 - prev.x1 < 1.2 * size)) continue;
      if (prev && gap > d.x0 - prev.x1) continue;
      used.add(d);
      row.words.splice(at, 0, drawnWord(d.round ? (d.filled ? "•" : "◦") : "▪", d, next));
    }
  }
  if (used.size === 0) return;
  raw.shapes = raw.shapes.filter((s) => ![...used].some((u) => sameBox(u, s)));
  raw.fills = raw.fills.filter((s) => ![...used].some((u) => sameBox(u, s)));
}

/** Empty squares in front of a word are tick boxes. */
function checkBoxes(boxes: Grid[], rows: Row[]): void {
  for (const b of boxes) {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    if (w < 4 || w > 16 || Math.abs(w - h) > 0.35 * w) continue;
    for (const row of rows) {
      if (row.y < b.y0 || row.y > b.y1 + 0.5 * row.size) continue;
      const at = row.words.findIndex((x) => x.x0 >= b.x1 - 0.5);
      if (at < 0 || row.words[at].x0 - b.x1 > 2 * row.size) continue;
      row.words.splice(at, 0, drawnWord("☐", b, row.words[at]));
      break;
    }
  }
}

const sameBox = (a: Box, b: Box) =>
  a.x0 === b.x0 && a.x1 === b.x1 && a.y0 === b.y0 && a.y1 === b.y1;

/* ------------------------------------------------------------------ *
 * Vector drawings
 * ------------------------------------------------------------------ */

const touches = (a: Box, b: Box, pad: number) =>
  a.x0 - pad <= b.x1 && b.x0 - pad <= a.x1 && a.y0 - pad <= b.y1 && b.y0 - pad <= a.y1;

const join = (a: Box, b: Box): Box => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});

const overlaps = (a: Box, b: Box) =>
  a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5;

const contains = (a: Box, b: Box) =>
  b.x0 >= a.x0 - 1 && b.x1 <= a.x1 + 1 && b.y0 >= a.y0 - 1 && b.y1 <= a.y1 + 1;

/**
 * Bars of a chart stand apart from each other, but on one line and as wide as each other. The
 * shading of table rows does not count: it has words on it.
 */
function barGroups(fills: Fill[]): Shape[] {
  const out: Shape[] = [];
  for (const upright of [true, false]) {
    const foot = (f: Fill) => (upright ? f.y1 : f.x0);
    const long = (f: Fill) => (upright ? f.y1 - f.y0 : f.x1 - f.x0);
    const thick = (f: Fill) => (upright ? f.x1 - f.x0 : f.y1 - f.y0);
    const from = (f: Fill) => (upright ? f.x0 : f.y0);
    const sorted = [...fills].sort((a, b) => foot(a) - foot(b) || from(a) - from(b));
    for (let i = 0; i < sorted.length; ) {
      let j = i;
      while (j < sorted.length && foot(sorted[j]) - foot(sorted[i]) < 1) j++;
      const row = sorted.slice(i, j).sort((a, b) => from(a) - from(b));
      i = j;
      let run: Fill[] = [];
      const flush = () => {
        const lengths = run.map(long);
        if (run.length >= 3 && Math.max(...lengths) - Math.min(...lengths) > 2) {
          const box = run.reduce<Box>(join, run[0]);
          out.push({ ...box, weight: run.length, filled: true });
        }
        run = [];
      };
      for (const f of row) {
        const prev = run[run.length - 1];
        if (prev) {
          const gap = from(f) - (from(prev) + thick(prev));
          const alike = Math.abs(thick(f) - thick(prev)) < 0.15 * thick(prev);
          if (!alike || gap < -0.5 || gap > 2.5 * thick(prev)) flush();
        }
        run.push(f);
      }
      flush();
    }
  }
  return out;
}

/** Charts, diagrams and drawn logos: clusters of paths that are not table rules or fills. */
function findDrawings(raw: Raw, grids: Grid[], rows: Row[], page: Box): Box[] {
  const inGrid = (b: Box) => grids.some((g) => contains(g, b));
  const wordsIn = (b: Box) => {
    const found: Word[] = [];
    for (const row of rows) {
      if (row.y < b.y0 || row.y > b.y1 + row.size) continue;
      for (const w of row.words) {
        const cx = (w.x0 + w.x1) / 2;
        const cy = w.y - w.size * 0.3;
        if (cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1) found.push(w);
      }
    }
    return found;
  };
  const pageArea = (page.x1 - page.x0) * (page.y1 - page.y0);
  const area = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0);

  let regions: Shape[] = [];
  for (const s of raw.shapes) {
    if (inGrid(s) || area(s) > 0.9 * pageArea) continue;
    regions.push({ ...s });
  }
  const bare = raw.fills.filter(
    (f) =>
      !isNearWhite(f.color) && !inGrid(f) && area(f) <= 0.5 * pageArea && wordsIn(f).length === 0,
  );
  for (const f of bare) regions.push({ ...f, weight: 1, filled: true });
  if (bare.length >= 3 && bare.length < 2000) regions.push(...barGroups(bare));
  if (regions.length === 0 || regions.length > 6000) return [];

  // Merge until nothing touches any more.
  for (let pass = 0; pass < 8; pass++) {
    regions.sort((a, b) => a.y0 - b.y0);
    const next: typeof regions = [];
    let changed = false;
    for (const r of regions) {
      let hit: (typeof regions)[number] | undefined;
      for (let i = next.length - 1; i >= 0 && !hit; i--) if (touches(next[i], r, 6)) hit = next[i];
      if (hit) {
        Object.assign(hit, join(hit, r));
        hit.weight += r.weight;
        changed = true;
      } else next.push({ ...r });
    }
    regions = next;
    if (!changed) break;
  }

  const out: Box[] = [];
  for (const r of regions) {
    if (r.weight < 3) continue;
    let box: Box = r;
    // Axes, gridlines and tick labels belong to the drawing too.
    for (const line of [...raw.h, ...raw.v]) {
      if (line.used) continue;
      const horizontal = raw.h.includes(line);
      const b: Box = horizontal
        ? { x0: line.from, x1: line.to, y0: line.at, y1: line.at }
        : { x0: line.at, x1: line.at, y0: line.from, y1: line.to };
      if (touches(box, b, 2) && area(join(box, b)) < 0.6 * pageArea) box = join(box, b);
    }
    for (let pass = 0; pass < 2; pass++) {
      for (const row of rows) {
        for (const w of row.words) {
          if (w.text.length > 12) continue;
          const b: Box = { x0: w.x0, x1: w.x1, y0: w.y - w.size * 0.8, y1: w.y + w.size * 0.2 };
          if (contains(box, b) || !touches(box, b, 13)) continue;
          // A label stands alone; a word inside a sentence does not.
          const lone = row.words.every(
            (o) => o === w || o.x0 - w.x1 > w.size || w.x0 - o.x1 > w.size,
          );
          if (lone) box = join(box, b);
        }
      }
    }
    // Boxes of a diagram look like one-cell tables: they go where the drawing goes.
    for (const g of grids)
      if (g.cells.length <= 6 && overlaps(box, g) && area(g) < 3 * Math.max(area(box), 400))
        box = join(box, g);
    if (box.x1 - box.x0 < 14 || box.y1 - box.y0 < 10) continue;
    const words = wordsIn(box);
    const chars = words.reduce((n, w) => n + w.text.length, 0);
    if (chars > 500 || (area(box) > 0.8 * pageArea && chars > 0)) continue;
    // Prose inside means the paths are decoration around text. Tick labels are not prose.
    const prose = new Map<number, number>();
    for (const w of words)
      if (/\p{L}{3}/u.test(w.text))
        prose.set(Math.round(w.y), (prose.get(Math.round(w.y)) ?? 0) + 1);
    if ([...prose.values()].filter((n) => n >= 6).length >= 2) continue;
    out.push({
      x0: Math.max(page.x0, box.x0 - 2),
      y0: Math.max(page.y0, box.y0 - 2),
      x1: Math.min(page.x1, box.x1 + 2),
      y1: Math.min(page.y1, box.y1 + 2),
    });
  }
  return out.slice(0, 24);
}

/* ------------------------------------------------------------------ *
 * Page
 * ------------------------------------------------------------------ */

export interface AnalyzeOptions {
  links?: LinkArea[];
  /** The structure tags of the page, by marked content. */
  tags?: PageTags;
  /** Find charts and drawings to be rasterised. */
  drawings?: boolean;
  /** Find ruled tables. */
  tables?: boolean;
}

/** Reads a page rendered with `{ text: true }`. */
export function analyzePage(page: RenderedPage, options: AnalyzeOptions = {}): PageContent {
  const vp = pageViewport(page, 1);
  const pageBox: Box = { x0: 0, y0: 0, x1: vp.width, y1: vp.height };
  const pageArea = vp.width * vp.height;
  const raw = readOps(page, options.tags);

  // An OCR layer is only worth reading when it is the page's text, not a copy of it.
  const count = (list: Glyph[]) => list.reduce((n, g) => n + (g.c.trim() ? 1 : 0), 0);
  const hidden = raw.glyphs.filter((g) => g.hidden);
  const visible = raw.glyphs.filter((g) => !g.hidden);
  const ocrLayer = count(hidden) > count(visible);
  const used = ocrLayer ? raw.glyphs : visible;

  const h = mergeRules(raw.h);
  const v = mergeRules(raw.v);
  let grids = options.tables === false ? [] : findGrids(h, v, raw.fills, pageBox);

  const lines = attachScripts(baselines(used));
  const build = () => {
    const out: Row[] = [];
    for (const line of lines) {
      const words = reorderRtl(wordsOf(line, grids));
      if (words.length > 0) out.push({ y: line.y, size: line.size, words });
    }
    return out;
  };
  let rows = build();
  if (options.tables !== false) {
    const open = openGrids(h, rows, grids);
    if (open.length) {
      grids = [...grids, ...open];
      rows = build();
    }
  }

  drawnBullets(raw, rows);

  // A grid with next to no text in it is a chart or a frame around other things.
  const textCells = grids.map(() => new Set<number>());
  for (const row of rows) for (const w of row.words) if (w.grid >= 0) textCells[w.grid].add(w.cell);
  const keep = grids.filter((g, i) => {
    const filled = textCells[i].size;
    if (filled === 0) return false;
    // A line that runs across a good part of the grid is a curve on a chart's axes.
    const plotted = raw.shapes.some(
      (s) =>
        contains(g, s) && s.x1 - s.x0 > 0.3 * (g.x1 - g.x0) && s.y1 - s.y0 > 0.1 * (g.y1 - g.y0),
    );
    if (plotted) return false;
    if (g.cells.length === 1) {
      const held = rows.filter((r) => r.words.some((w) => w.grid === i));
      const inside = held.length;
      // A boxed word inside a line loses its box and stays in the line.
      if (inside === 1 && g.y1 - g.y0 < 2.4 * held[0].size && g.x1 - g.x0 < 0.4 * vp.width)
        return false;
      return inside <= 12 && !grids.some((o) => o !== g && contains(g, o));
    }
    return filled / g.cells.length >= 0.08;
  });
  if (keep.length !== grids.length) {
    const boxes: Grid[] = [];
    for (const g of grids) {
      if (keep.includes(g)) continue;
      if (g.cells.length === 1) boxes.push(g);
      for (const r of [...h, ...v]) {
        const b = h.includes(r)
          ? { x0: r.from, x1: r.to, y0: r.at, y1: r.at }
          : { x0: r.at, x1: r.at, y0: r.from, y1: r.to };
        if (contains(g, b)) r.used = false;
      }
    }
    grids = keep;
    rows = build();
    checkBoxes(boxes, rows);
    drawnBullets(raw, rows);
  }

  rows = dropCaps(rows);

  for (const row of rows) {
    for (const w of row.words) {
      const cx = (w.x0 + w.x1) / 2;
      const cy = w.y - w.size * 0.3;
      // Underlines and strike-outs are ordinary rules that hug a word.
      for (const r of h) {
        if (r.used || r.width > 0.2 * w.size) continue;
        const dy = r.at - w.y;
        const wide = overlap(r.from, r.to, w.x0, w.x1) > 0.7 * (w.x1 - w.x0);
        if (!wide || r.to - r.from > (row.words[row.words.length - 1].x1 - row.words[0].x0) * 1.15)
          continue;
        const under = dy >= -0.02 * w.size && dy <= 0.28 * w.size;
        const strike = dy >= -0.42 * w.size && dy <= -0.18 * w.size;
        if (!under && !strike) continue;
        for (const g of w.glyphs)
          g.style = { ...g.style, ...(under ? { underline: true } : { strike: true }) };
      }
      const link = options.links?.find(
        (l) => cx >= l.x0 && cx <= l.x1 && cy >= l.y0 - 1 && cy <= l.y1 + 1,
      );
      if (link) for (const g of w.glyphs) g.style = { ...g.style, link: link.url };
      // White text needs the colour it was printed on.
      if (isNearWhite(w.glyphs[0].style.color)) {
        let shade = "";
        for (const f of raw.fills)
          if (cx >= f.x0 && cx <= f.x1 && cy >= f.y0 && cy <= f.y1) shade = f.color;
        const cell = w.grid >= 0 ? grids[w.grid].cells[w.cell] : null;
        const dark = shade !== "" && !isNearWhite(shade);
        const inCell = cell !== null && cell.shade !== "" && !isNearWhite(cell.shade);
        if (!inCell)
          for (const g of w.glyphs) g.style = { ...g.style, ...(dark ? { shade } : { color: "" }) };
      }
      if (ocrLayer) for (const g of w.glyphs) if (g.hidden) g.style = { ...g.style, color: "" };
    }
  }

  // Sideways text (a margin stamp, a turned label) is read along its own baseline and kept
  // apart from the page's lines. Diagonal text is a watermark and is left out.
  let turned: Row[] = [];
  for (const line of baselines(raw.rotated)) {
    const words = wordsOf(line, []);
    const text = words.reduce((n, w) => n + w.text.length, 0);
    if (text >= 2) turned.push({ y: line.y, size: line.size, words });
  }

  const pictures = raw.pictures;
  let chars = rows.reduce((n, r) => n + r.words.reduce((m, w) => m + w.text.length, 0), 0);
  const area = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0);
  const textIn = (b: Box) => {
    let n = 0;
    for (const r of rows)
      for (const w of r.words) {
        const cx = (w.x0 + w.x1) / 2;
        const cy = w.y - w.size * 0.3;
        if (cx > b.x0 && cx < b.x1 && cy > b.y0 && cy < b.y1) n += w.text.length;
      }
    return n;
  };
  const kept: Picture[] = [];
  for (const p of pictures) {
    // The page image under an OCR layer is the same text once more.
    if (ocrLayer && area(p) > 0.6 * pageArea) continue;
    p.behind = chars > 0 && textIn(p) >= 12;
    kept.push(p);
  }

  const scanned = chars < 3 && (kept.length > 0 || raw.shapes.length > 8);
  let drawnWords = 0;
  if (!scanned && options.drawings) {
    for (const b of findDrawings({ ...raw, h, v }, grids, rows, pageBox)) {
      // Anything drawn over a picture, or already one, stays with the picture.
      if (kept.some((p) => contains(p, b))) continue;
      kept.push({
        ...b,
        source: null,
        ref: null,
        rotate: 0,
        flip: false,
        crop: null,
        behind: false,
        vector: true,
      });
      rows = rows
        .map((r) => ({
          ...r,
          words: r.words.filter((w) => {
            const cx = (w.x0 + w.x1) / 2;
            const cy = w.y - w.size * 0.3;
            const drawn = cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1;
            if (drawn) drawnWords++;
            return !drawn;
          }),
        }))
        .filter((r) => r.words.length > 0);
      const left = grids.filter((g) => !contains(b, g));
      if (left.length !== grids.length) {
        const moved = new Map(grids.map((g, i) => [i, left.indexOf(g)]));
        for (const r of rows)
          for (const word of r.words) {
            const at = moved.get(word.grid) ?? -1;
            if (at < 0) word.cell = -1;
            word.grid = at;
          }
        grids = left;
      }
      turned = turned.filter((r) => {
        const [x, y] = r.words[0].glyphs[0].at ?? [-1, -1];
        const drawn = x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
        if (drawn) drawnWords += r.words.length;
        return !drawn;
      });
    }
    chars = rows.reduce((n, r) => n + r.words.reduce((m, w) => m + w.text.length, 0), 0);
  }

  // Labels set at an angle belong to the picture they stand on.
  const loose = raw.diagonal.filter(
    ([x, y]) => !kept.some((p) => x >= p.x0 && x <= p.x1 && y >= p.y0 && y <= p.y1),
  );

  return {
    index: page.index,
    width: vp.width,
    height: vp.height,
    rows,
    grids,
    rules: h
      .filter((r) => !r.used && r.to - r.from >= 24)
      .map((r) => ({ x0: r.from, x1: r.to, y0: r.at, y1: r.at })),
    pictures: kept,
    turned,
    chars,
    scanned,
    ocrLayer,
    lostGlyphs: page.lostGlyphs ?? 0,
    skippedImages: page.skippedImages ?? 0,
    drawnWords,
    stamped: !scanned && loose.length > 2,
  };
}
