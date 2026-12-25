/**
 * Synthetic pages for the tests of the region layout (_pdf-segment.ts, _pdf-order.ts,
 * _pdf-lines.ts): `page().column(…).title(…).rule(…).build()` gives a `PageModel` whose words
 * stand exactly where the test says. Test-only; nothing in the converter imports it.
 *
 * Every word is one glyph wide `CHAR_EM` em per character; glyph ids count up in the order the
 * builder is called, so that region ids are predictable.
 *
 * `.formula(spec, x, y)` sets a formula the way TeX does: its words, one glyph per
 * character, and the bars of its fractions, roots and overlines (`bars`), placed with TeX's font
 * parameters (KaTeX's metrics, MIT; THIRD_PARTY_NOTICES.md) and marked as the reader marks them: the
 * scripts, the parts of a fraction in a line and the index of a root carry `style.vert`, the size
 * of the formula, the size they were set at (`setSize`) and `hostY` (_pdf-scripts.ts); the limits
 * of an operator and accents do not.
 */

import type { Metrics } from "./_pdf-metrics.js";
import type { Obstacle, PageModel, Ruling } from "./_pdf-model.js";
import type { Bar, Glyph, TextStyle, Word } from "./_pdf-page.js";
import type { Tag } from "./_pdf-tags.js";

/** Advance of one character, em: about that of a text face. */
export const CHAR_EM = 0.5;
/** The space of the fixtures' font, em (Times 0.25). */
export const SPACE_EM = 0.25;

const LOREM =
  "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat".split(
    " ",
  );

/** A small deterministic random source (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ColumnOptions {
  /** Baseline of the first line. */
  top?: number;
  size?: number;
  /** Distance of baselines, points (1.2 em by default). */
  step?: number;
  /** Lines run to the right edge (the last of each paragraph does not). */
  justify?: boolean;
  /** First-line indent of each paragraph, em. */
  indent?: number;
  /** Lines per paragraph; the last line of a paragraph is short. */
  paragraph?: number;
  /** Widest gap between words of a justified line, em (0.9 by default). */
  maxGap?: number;
  /** Words are not hyphenated: justified lines take up the room in wide gaps. */
  loose?: boolean;
  /** Set right to left: words are Hebrew letters. */
  rtl?: boolean;
  /** Text of every line (one word per line when it has no space), instead of filler. */
  lines?: string[];
  tag?: (line: number) => Tag | undefined;
}

const STYLE: TextStyle = {
  font: "Arial",
  size: 10,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "",
  link: "",
};

export class PageBuilder {
  words: Word[] = [];
  obstacles: Obstacle[] = [];
  rulings: Ruling[] = [];
  /** The rules of the formulas set by `formula`. */
  bars: Bar[] = [];
  private id = 0;
  private rand: () => number;

  constructor(
    public width = 612,
    public height = 792,
    seed = 1,
  ) {
    this.rand = seeded(seed);
  }

  word(text: string, x0: number, y: number, size = 10, tag?: Tag): Word {
    const w = text.length * CHAR_EM * size;
    const id = this.id++;
    const word: Word = {
      glyphs: [
        {
          id,
          c: text,
          x: x0,
          y,
          w,
          style: { ...STYLE, size },
          mono: false,
          hidden: false,
          tag,
          // Each word is a text operation of its own, its glyph as wide as its advance.
          run: id,
          adv: w,
          sw: SPACE_EM * size,
          unmapped: undefined,
          rise: undefined,
          hostY: undefined,
          note: undefined,
        },
      ],
      x0,
      x1: x0 + w,
      y,
      size,
      text,
      tag,
    };
    this.words.push(word);
    return word;
  }

  /** Lines of filler text between x0 and x1. */
  column(x0: number, x1: number, count: number, o: ColumnOptions = {}): this {
    const size = o.size ?? 10;
    const step = o.step ?? 1.2 * size;
    const top = o.top ?? 72;
    const per = o.paragraph ?? 6;
    for (let i = 0; i < count; i++) {
      const y = top + i * step;
      const tag = o.tag?.(i);
      if (o.lines) {
        const parts = o.lines[i % o.lines.length].split(" ");
        let x = x0;
        for (const t of parts) {
          this.word(t, x, y, size, tag);
          x += (t.length * CHAR_EM + 0.3) * size;
        }
        continue;
      }
      const first = i % per === 0;
      const last = i % per === per - 1;
      const start = x0 + (first && o.indent ? o.indent * size : 0);
      const end = last ? start + 0.55 * (x1 - start) : x1;
      // Words until the line is full, at the usual gap.
      const texts: string[] = [];
      let used = 0;
      for (;;) {
        const t = o.rtl
          ? "אבגדה".slice(0, 2 + Math.floor(this.rand() * 4))
          : LOREM[Math.floor(this.rand() * LOREM.length)];
        const w = t.length * CHAR_EM * size;
        const gap = texts.length ? 0.25 * size : 0;
        if (used + gap + w > end - start) {
          // Hyphenate the word that does not fit, as a typesetter would, so that justified
          // lines keep gaps of about a quarter em (unless `loose`).
          const room = Math.floor((end - start - used - gap) / (CHAR_EM * size));
          if (!o.loose && !last && room >= 3) texts.push(`${t.slice(0, room - 1)}-`);
          break;
        }
        texts.push(t);
        used += gap + w;
      }
      if (texts.length === 0) continue;
      const spare = end - start - texts.reduce((n, t) => n + t.length * CHAR_EM * size, 0);
      const justified = o.justify !== false && !last && texts.length > 1;
      // Justified: the spare room spread evenly, but no gap wider than maxGap.
      const even = justified ? spare / (texts.length - 1) : 0.25 * size;
      const gap = Math.min(even, (o.maxGap ?? 0.9) * size);
      let x = start;
      for (const [k, t] of texts.entries()) {
        if (k > 0) x += gap;
        this.word(t, x, y, size, tag);
        x += t.length * CHAR_EM * size;
      }
    }
    return this;
  }

  /** A line of text centred between x0 and x1. */
  title(text: string, y: number, x0: number, x1: number, size = 14): this {
    const parts = text.split(" ");
    const w =
      parts.reduce((n, t) => n + t.length * CHAR_EM * size, 0) + (parts.length - 1) * 0.3 * size;
    let x = (x0 + x1) / 2 - w / 2;
    for (const t of parts) {
      this.word(t, x, y, size);
      x += (t.length * CHAR_EM + 0.3) * size;
    }
    return this;
  }

  rule(x0: number, y: number, x1: number): this {
    this.rulings.push({ dir: "h", x0, x1, y0: y, y1: y });
    return this;
  }

  vrule(x: number, y0: number, y1: number): this {
    this.rulings.push({ dir: "v", x0: x, x1: x, y0, y1 });
    return this;
  }

  picture(x0: number, y0: number, x1: number, y1: number): this {
    this.obstacles.push({ kind: "picture", ref: this.obstacles.length, x0, y0, x1, y1 });
    return this;
  }

  /**
   * A formula set from `spec` with its baseline at `y`, starting at `x`: its words (pushed to
   * `words`) and bars (to `bars`). Returns its box.
   */
  formula(
    spec: MathSpec,
    x: number,
    y: number,
    o: { size?: number; display?: boolean } = {},
  ): { x0: number; x1: number; y0: number; y1: number; words: Word[] } {
    const size = o.size ?? 10;
    const from = this.words.length;
    const ctx: Style = {
      size,
      root: size,
      display: o.display ?? true,
      cramped: false,
      vert: "",
    };
    const box = lay(spec, ctx);
    box.put(x, y, {
      glyph: (c, gx, gy, gsize, italic, st, w) => this.mathGlyph(c, gx, gy, gsize, italic, st, w),
      bar: (kind, x0, x1, by) => this.bars.push({ kind, box: { x0, x1, y0: by, y1: by } }),
      word: (glyphs, st, by) => this.mathWord(glyphs, st, by, y),
    });
    return { x0: x, x1: x + box.w, y0: y - box.a, y1: y + box.d, words: this.words.slice(from) };
  }

  private mathGlyph(
    c: string,
    x: number,
    y: number,
    size: number,
    italic: boolean,
    st: Style,
    w: number,
  ): Glyph {
    const id = this.id++;
    return {
      id,
      c,
      x,
      y,
      w,
      style: {
        ...STYLE,
        font: "Times New Roman",
        size: st.vert ? st.root : size,
        italic,
        vert: st.vert,
      },
      mono: false,
      hidden: false,
      tag: undefined,
      run: id,
      adv: w,
      sw: SPACE_EM * size,
      unmapped: undefined,
      rise: undefined,
      hostY: undefined,
      // A marked script keeps the size it was set at, as the reader records it.
      setSize: st.vert ? size : undefined,
      note: undefined,
    };
  }

  /** A word of the glyphs of one run; a marked script stands on the line of its formula. */
  private mathWord(glyphs: Glyph[], st: Style, y: number, line: number): void {
    if (glyphs.length === 0) return;
    if (st.vert) for (const g of glyphs) g.hostY = line;
    this.words.push({
      glyphs,
      x0: glyphs[0].x,
      x1: glyphs[glyphs.length - 1].x + glyphs[glyphs.length - 1].w,
      y: st.vert ? line : y,
      size: glyphs[0].style.size,
      text: glyphs.map((g) => g.c).join(""),
      tag: undefined,
    });
  }

  /** The median gap between neighbouring words of a line, as `measurePage` takes it. */
  private wordGap(): number {
    const byLine = new Map<number, Word[]>();
    for (const w of this.words) byLine.set(w.y, [...(byLine.get(w.y) ?? []), w]);
    const gaps: number[] = [];
    for (const line of byLine.values()) {
      line.sort((a, b) => a.x0 - b.x0);
      for (let i = 1; i < line.length; i++) {
        const gap = line[i].x0 - line[i - 1].x1;
        if (gap > 0 && gap < 2 * line[i].size) gaps.push(gap);
      }
    }
    gaps.sort((a, b) => a - b);
    return gaps.length ? gaps[gaps.length >> 1] : 2.5;
  }

  /** The model; the document's measures are those of the page unless given. */
  build(doc: Partial<Metrics> = {}): PageModel {
    const metrics: Metrics = {
      em: 10,
      bodySize: 10,
      lineStep: 12,
      wordGap: this.wordGap(),
      charWidth: 5,
      glyphs: this.words.length,
      rows: 0,
      ...doc,
    };
    return {
      index: 0,
      box: { x0: 0, y0: 0, x1: this.width, y1: this.height },
      words: this.words,
      obstacles: this.obstacles,
      rulings: this.rulings,
      turned: [],
      metrics,
      doc: metrics,
    };
  }
}

export const page = (width?: number, height?: number, seed?: number) =>
  new PageBuilder(width, height, seed);

/** The model with every coordinate and size multiplied by `k` and moved by (dx, dy). */
export function transformed(model: PageModel, k: number, dx = 0, dy = 0): PageModel {
  const X = (x: number) => x * k + dx;
  const Y = (y: number) => y * k + dy;
  const words = model.words.map((w) => ({
    ...w,
    x0: X(w.x0),
    x1: X(w.x1),
    y: Y(w.y),
    size: w.size * k,
    glyphs: w.glyphs.map((g) => ({
      ...g,
      x: X(g.x),
      y: Y(g.y),
      w: g.w * k,
      style: { ...g.style, size: g.style.size * k },
    })),
  }));
  const box = <B extends { x0: number; x1: number; y0: number; y1: number }>(b: B): B => ({
    ...b,
    x0: X(b.x0),
    x1: X(b.x1),
    y0: Y(b.y0),
    y1: Y(b.y1),
  });
  const scaled = (m: PageModel["doc"]) => ({
    ...m,
    em: m.em * k,
    bodySize: m.bodySize * k,
    lineStep: m.lineStep * k,
    wordGap: m.wordGap * k,
    charWidth: m.charWidth * k,
  });
  return {
    ...model,
    box: box(model.box),
    words,
    obstacles: model.obstacles.map(box),
    rulings: model.rulings.map(box),
    metrics: scaled(model.metrics),
    doc: scaled(model.doc),
  };
}

/* ------------------------------------------------------------------ *
 * Formulas
 * ------------------------------------------------------------------ */

/**
 * A formula to set: a string is a run of italic letters (digits and signs upright, as TeX sets
 * them), `up` an upright run; the rest as `MathNode` (_pdf-math.ts). A fence whose body is no
 * taller than a line is set with plain brackets, which the parser reads as text.
 */
export type MathSpec =
  | string
  | { t: "up"; text: string }
  | { t: "row"; items: MathSpec[] }
  | { t: "script"; base: MathSpec; sub?: MathSpec; sup?: MathSpec }
  | { t: "frac"; num: MathSpec; den: MathSpec; bar?: boolean }
  | { t: "root"; body: MathSpec; index?: MathSpec }
  | { t: "nary"; op: string; lower?: MathSpec; upper?: MathSpec; body?: MathSpec; beside?: boolean }
  | { t: "fence"; open: string; close: string; body: MathSpec }
  | { t: "grid"; rows: MathSpec[][] }
  /** `mark`: a spacing accent (ˆ ˜ ¯ ˙) set over the base, or "overline" (a bar). */
  | { t: "accent"; mark: string; base: MathSpec };

/** TeX's font parameters, em of the style's size (KaTeX `src/fontMetrics`, MIT; THIRD_PARTY_NOTICES.md). */
export const TEX = {
  axis: 0.25,
  num1: 0.677,
  num2: 0.394,
  denom1: 0.686,
  denom2: 0.345,
  sup1: 0.413,
  sup2: 0.363,
  sup3: 0.289,
  sub1: 0.15,
  sub2: 0.247,
  supDrop: 0.386,
  subDrop: 0.05,
  xHeight: 0.431,
  rule: 0.04,
  bigOpSpacing1: 0.111,
  bigOpSpacing2: 0.166,
  bigOpSpacing3: 0.2,
  bigOpSpacing4: 0.6,
  /** Sizes of the script and script-script styles. */
  script: 0.7,
  scriptScript: 0.5,
} as const;

/** Ink of a character above and below its baseline, em: cap height and descender. */
const CAP_EM = 0.7;
const DESC_EM = 0.2;
/** Space between the items of a row (a medium space and a little: the words stay apart). */
const ITEM_GAP_EM = 0.3;
/** Height and depth of an operator about the axis in display and in text style, em. */
const OP_HALF_DISPLAY = 0.7;
const OP_HALF_TEXT = 0.5;
/** Height of the extension pieces of a tall delimiter, em (CMEX). */
const PIECE_EM = 0.3;
/** The gap between the columns of a grid (2 × \arraycolsep), and its line step, em. */
const GRID_COL_EM = 1;
const GRID_STEP_EM = 1.2;

interface Style {
  /** Size of the glyphs in this style. */
  size: number;
  /** Size of the formula: what the reader gives a marked script (_pdf-scripts.ts). */
  root: number;
  display: boolean;
  cramped: boolean;
  /** How the reader marks the glyphs: "" on the formula's line. */
  vert: "" | "superscript" | "subscript";
}

interface Sink {
  glyph(
    c: string,
    x: number,
    y: number,
    size: number,
    italic: boolean,
    st: Style,
    w: number,
  ): Glyph;
  bar(kind: Bar["kind"], x0: number, x1: number, y: number): void;
  word(glyphs: Glyph[], st: Style, y: number): void;
}

/** A laid-out part: width, height and depth about its baseline, and how to place it. */
interface Laid {
  w: number;
  a: number;
  d: number;
  put(x: number, y: number, sink: Sink): void;
}

/** The style of a script of `st`: script size, then script-script size, no smaller. */
const smaller = (st: Style, vert: Style["vert"], cramped = st.cramped): Style => ({
  ...st,
  size: st.root * (st.size < st.root ? TEX.scriptScript : TEX.script),
  display: false,
  cramped,
  vert: st.vert || vert,
});

const LETTER_RE = /\p{L}/u;

function layRun(text: string, upright: boolean, st: Style, wide = 1): Laid {
  const chars = [...text];
  const w = chars.length * CHAR_EM * st.size * wide;
  return {
    w,
    a: CAP_EM * st.size,
    d: DESC_EM * st.size,
    put(x, y, sink) {
      const glyphs = chars.map((c, k) =>
        sink.glyph(
          c,
          x + k * CHAR_EM * st.size * wide,
          y,
          st.size,
          !upright && LETTER_RE.test(c),
          st,
          CHAR_EM * st.size * wide,
        ),
      );
      sink.word(glyphs, st, y);
    },
  };
}

function lay(spec: MathSpec, st: Style): Laid {
  if (typeof spec === "string") return layRun(spec, false, st);
  switch (spec.t) {
    case "up":
      return layRun(spec.text, true, st);
    case "row":
      return layRow(
        spec.items.map((s) => lay(s, st)),
        st,
      );
    case "script":
      return layScript(lay(spec.base, st), spec.sub, spec.sup, st);
    case "frac":
      return layFrac(spec, st);
    case "root":
      return layRoot(spec, st);
    case "nary":
      return layNary(spec, st);
    case "fence":
      return layFence(spec, st);
    case "grid":
      return layGrid(spec.rows, st);
    case "accent":
      return layAccent(spec, st);
  }
}

function layRow(parts: Laid[], st: Style): Laid {
  const gap = ITEM_GAP_EM * st.size;
  return {
    w: parts.reduce((n, p) => n + p.w, 0) + gap * Math.max(0, parts.length - 1),
    a: Math.max(0, ...parts.map((p) => p.a)),
    d: Math.max(0, ...parts.map((p) => p.d)),
    put(x, y, sink) {
      let at = x;
      for (const p of parts) {
        p.put(at, y, sink);
        at += p.w + gap;
      }
    },
  };
}

/** TeX's rule 18: a script's shift from the box of its base. */
function layScript(
  base: Laid,
  sub: MathSpec | undefined,
  sup: MathSpec | undefined,
  st: Style,
): Laid {
  const supSt = smaller(st, "superscript");
  const subSt = smaller(st, "subscript", true);
  const p = sup === undefined ? null : lay(sup, supSt);
  const b = sub === undefined ? null : lay(sub, subSt);
  const s = st.size;
  let u = 0;
  let v = 0;
  if (p) {
    const k = st.display ? TEX.sup1 : st.cramped ? TEX.sup3 : TEX.sup2;
    u = Math.max(k * s, base.a - TEX.supDrop * supSt.size, p.d + 0.25 * TEX.xHeight * s);
  }
  if (b) {
    v = Math.max(
      (p ? TEX.sub2 : TEX.sub1) * s,
      base.d + TEX.subDrop * subSt.size,
      b.a - 0.8 * TEX.xHeight * s,
    );
    if (p) {
      const clear = u - p.d - (b.a - v);
      if (clear < 4 * TEX.rule * s) v += 4 * TEX.rule * s - clear;
    }
  }
  const w = base.w + Math.max(p?.w ?? 0, b?.w ?? 0);
  return {
    w,
    a: Math.max(base.a, p ? u + p.a : 0),
    d: Math.max(base.d, b ? v + b.d : 0),
    put(x, y, sink) {
      base.put(x, y, sink);
      b?.put(x + base.w, y + v, sink);
      p?.put(x + base.w, y - u, sink);
    },
  };
}

/** TeX's rule 15: a fraction about the axis, numerator and denominator centred on the bar. */
function layFrac(spec: Extract<MathSpec, { t: "frac" }>, st: Style): Laid {
  const s = st.size;
  const display = st.display;
  const partSt: Style = display ? { ...st, display: false } : smaller(st, "superscript");
  const num = lay(spec.num, partSt);
  const den = lay(
    spec.den,
    display ? { ...partSt, cramped: true } : smaller(st, "subscript", true),
  );
  const bar = spec.bar !== false;
  const theta = TEX.rule * s;
  const phi = display ? 3 * theta : theta;
  const u = Math.max((display ? TEX.num1 : TEX.num2) * s, TEX.axis * s + theta / 2 + phi + num.d);
  const v = Math.max(
    (display ? TEX.denom1 : TEX.denom2) * s,
    phi + theta / 2 - TEX.axis * s + den.a,
  );
  const w = Math.max(num.w, den.w) + 2 * 0.12 * s;
  return {
    w,
    a: u + num.a,
    d: v + den.d,
    put(x, y, sink) {
      num.put(x + (w - num.w) / 2, y - u, sink);
      den.put(x + (w - den.w) / 2, y + v, sink);
      if (bar) sink.bar("fraction", x, x + w, y - TEX.axis * s);
    },
  };
}

/** TeX's rule 11: the radical sign, the bar over the body from its top, the index at its hook. */
function layRoot(spec: Extract<MathSpec, { t: "root" }>, st: Style): Laid {
  const s = st.size;
  const body = lay(spec.body, { ...st, cramped: true });
  const index =
    spec.index === undefined
      ? null
      : lay(spec.index, {
          ...smaller(smaller(st, "superscript"), "superscript"),
          vert: st.vert || "superscript",
        });
  const sign = layRun("\u221a", true, st, 1.6);
  const clear = TEX.rule * s + (st.display ? TEX.xHeight / 4 : TEX.rule) * s;
  const top = body.a + clear;
  const w = sign.w + body.w;
  return {
    w,
    a: Math.max(top + TEX.rule * s, index ? 0.6 * (top + body.d) + index.a : 0),
    d: Math.max(body.d, sign.d),
    put(x, y, sink) {
      sign.put(x, y, sink);
      body.put(x + sign.w, y, sink);
      sink.bar("radical", x + sign.w, x + w, y - top);
      index?.put(x + (5 / 18) * s, y - 0.6 * (top + body.d), sink);
    },
  };
}

/** TeX's rule 13: a large operator about the axis, its limits over and under it or beside it. */
function layNary(spec: Extract<MathSpec, { t: "nary" }>, st: Style): Laid {
  const s = st.size;
  const half = (st.display ? OP_HALF_DISPLAY : OP_HALF_TEXT) * s;
  const opTop = TEX.axis * s + half;
  const opBottom = half - TEX.axis * s;
  const beside = spec.beside === true;
  const opW = 2 * CHAR_EM * s;
  const limSt = (vert: Style["vert"]) =>
    beside ? smaller(st, vert, vert === "subscript") : { ...smaller(st, vert), vert: st.vert };
  const lo = spec.lower === undefined ? null : lay(spec.lower, limSt("subscript"));
  const hi = spec.upper === undefined ? null : lay(spec.upper, limSt("superscript"));
  const body = spec.body === undefined ? null : lay(spec.body, st);
  const gap = ITEM_GAP_EM * s;
  const head = beside
    ? opW + Math.max(lo?.w ?? 0, hi?.w ?? 0)
    : Math.max(opW, lo?.w ?? 0, hi?.w ?? 0);
  const hiShift = hi
    ? beside
      ? opTop - TEX.supDrop * s
      : opTop + TEX.bigOpSpacing3 * s + hi.d
    : 0;
  const loShift = lo
    ? beside
      ? opBottom + TEX.subDrop * s
      : opBottom + Math.max(TEX.bigOpSpacing2 * s, TEX.bigOpSpacing4 * s - lo.a) + lo.a
    : 0;
  return {
    w: head + (body ? gap + body.w : 0),
    a: Math.max(opTop, hi ? hiShift + hi.a : 0, body?.a ?? 0),
    d: Math.max(opBottom, lo ? loShift + lo.d : 0, body?.d ?? 0),
    put(x, y, sink) {
      const opX = beside ? x : x + (head - opW) / 2;
      // The origin of a glyph of an extension font is at its top.
      const g = sink.glyph(spec.op, opX, y - opTop, s, false, { ...st, vert: st.vert }, opW);
      sink.word([g], st, y - opTop);
      const limX = (p: Laid) => (beside ? x + opW : x + (head - p.w) / 2);
      if (hi) hi.put(limX(hi), y - hiShift, sink);
      if (lo) lo.put(limX(lo), y + loShift, sink);
      body?.put(x + head + gap, y, sink);
    },
  };
}

/** The pieces of tall delimiters: top, extension, middle (braces), bottom. */
const PIECES: Record<string, [string, string, string, string]> = {
  "(": ["\u239b", "\u239c", "", "\u239d"],
  ")": ["\u239e", "\u239f", "", "\u23a0"],
  "[": ["\u23a1", "\u23a2", "", "\u23a3"],
  "]": ["\u23a4", "\u23a5", "", "\u23a6"],
  "{": ["\u23a7", "\u23aa", "\u23a8", "\u23a9"],
  "}": ["\u23ab", "\u23aa", "\u23ac", "\u23ad"],
};

/** A delimiter as tall as `a` + `d` about the baseline: a stack of pieces, or a character. */
function layDelimiter(c: string, a: number, d: number, st: Style): Laid {
  const s = st.size;
  const pieces = PIECES[c];
  if (!c) return { w: 0, a: 0, d: 0, put() {} };
  if (!pieces || a + d <= (CAP_EM + DESC_EM) * s * 1.2) return layRun(c, true, st);
  const [top, ext, mid, bottom] = pieces;
  const step = PIECE_EM * s;
  const count = Math.max(2, Math.ceil((a + d) / step));
  const list: string[] = [];
  for (let k = 0; k < count; k++)
    list.push(k === 0 ? top : k === count - 1 ? bottom : mid && k === count >> 1 ? mid : ext);
  return {
    w: CHAR_EM * s,
    a,
    d,
    put(x, y, sink) {
      // Each piece has its origin at its top, as CMEX's do.
      for (const [k, p] of list.entries()) {
        const py = y - a + k * step;
        sink.word([sink.glyph(p, x, py, s, false, st, CHAR_EM * s)], st, py);
      }
    },
  };
}

function layFence(spec: Extract<MathSpec, { t: "fence" }>, st: Style): Laid {
  const body = lay(spec.body, st);
  const s = st.size;
  // TeX centres a tall delimiter on the axis.
  const half = Math.max(body.a - TEX.axis * s, body.d + TEX.axis * s);
  const open = layDelimiter(spec.open, half + TEX.axis * s, half - TEX.axis * s, st);
  const close = layDelimiter(spec.close, half + TEX.axis * s, half - TEX.axis * s, st);
  return layRow(
    [open, body, close].filter((p) => p.w > 0),
    st,
  );
}

function layGrid(rows: MathSpec[][], st: Style): Laid {
  const s = st.size;
  const cells = rows.map((r) => r.map((c) => lay(c, { ...st, display: false })));
  const cols = Math.max(...cells.map((r) => r.length));
  const widths = Array.from({ length: cols }, (_, k) =>
    Math.max(0, ...cells.map((r) => r[k]?.w ?? 0)),
  );
  const step = GRID_STEP_EM * s;
  const height = (rows.length - 1) * step;
  // The middle of the rows on the axis.
  const first = -TEX.axis * s - height / 2;
  const w = widths.reduce((n, x) => n + x, 0) + GRID_COL_EM * s * (cols - 1);
  return {
    w,
    a: -first + CAP_EM * s,
    d: first + height + DESC_EM * s,
    put(x, y, sink) {
      for (const [i, r] of cells.entries()) {
        let at = x;
        for (const [k, c] of r.entries()) {
          c.put(at + (widths[k] - c.w) / 2, y + first + i * step, sink);
          at += widths[k] + GRID_COL_EM * s;
        }
      }
    },
  };
}

function layAccent(spec: Extract<MathSpec, { t: "accent" }>, st: Style): Laid {
  const base = lay(spec.base, st);
  const s = st.size;
  if (spec.mark === "overline")
    return {
      w: base.w,
      a: base.a + 3 * TEX.rule * s,
      d: base.d,
      put(x, y, sink) {
        base.put(x, y, sink);
        sink.bar("overline", x, x + base.w, y - base.a - 3 * TEX.rule * s);
      },
    };
  // TeX raises an accent by the height of its base over the x-height.
  const raise = Math.max(0, base.a - TEX.xHeight * s);
  const mark = layRun(spec.mark, true, { ...st, vert: st.vert });
  return {
    w: base.w,
    a: base.a + raise,
    d: base.d,
    put(x, y, sink) {
      base.put(x, y, sink);
      mark.put(x + (base.w - mark.w) / 2, y - raise, sink);
    },
  };
}
