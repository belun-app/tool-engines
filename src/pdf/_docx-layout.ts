/**
 * Lays out a document read by _docx-read.ts: line breaking by real advance widths, tab stops,
 * justification, lists, tables with rows that split across pages, columns, footnotes, headers
 * and footers. The result is a list of drawing operations per page, in points from the top left
 * corner, which the PDF writer and the on-screen preview both draw from.
 *
 * Fonts come in through FontSource; text no font covers (Chinese, Arabic, emoji) is measured and
 * later drawn by the caller, as a picture with a text layer over it.
 */
import { type BidiClass, bidiClass, bidiLevels, hasRtl, mirrored, visualOrder } from "./_bidi.js";
import type {
  Block,
  Border,
  Cell,
  DocxModel,
  FloatBox,
  ImageRef,
  Inline,
  Para,
  Row,
  RunProps,
  Section,
  Table,
} from "./_docx-read.js";
import { formatListNumber } from "./_docx-read.js";
import { docxText } from "./_docx-text.js";
import type { SfntFont } from "./_sfnt.js";

export interface Face {
  id: string;
  font: SfntFont;
  /** Horizontal scale that makes a substitute as wide as the original, 1 = none. */
  scale: number;
  ascent: number;
  descent: number;
  gap: number;
  /** The font has no bold / italic cut: fake it. */
  fakeBold: boolean;
  fakeItalic: boolean;
}

export interface FontSource {
  face(family: string, bold: boolean, italic: boolean): Face | null;
  fallbacks(bold: boolean, italic: boolean): Face[];
  /** Width of text no font covers. */
  rasterWidth(text: string, size: number, bold: boolean, italic: boolean): number;
}

/** Which of the East Asian fonts of the device a character is drawn with. */
export type CjkLang = "" | "zh" | "ja" | "ko";

export type Op =
  | {
      op: "text";
      x: number;
      y: number;
      size: number;
      face: Face;
      gids: number[];
      text: string;
      color: string;
      scale: number;
      charSpace: number;
      wordSpace: number;
      w: number;
    }
  | {
      op: "raster";
      x: number;
      y: number;
      w: number;
      size: number;
      text: string;
      bold: boolean;
      italic: boolean;
      color: string;
      lang: CjkLang;
      /** Right-to-left: the first character stands on the right. */
      rtl: boolean;
    }
  | { op: "rect"; x: number; y: number; w: number; h: number; color: string }
  | {
      op: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      width: number;
      color: string;
      dash: "solid" | "dashed" | "dotted";
    }
  | { op: "image"; x: number; y: number; w: number; h: number; image: ImageRef }
  | { op: "link"; x: number; y: number; w: number; h: number; href: string }
  | { op: "dest"; x: number; y: number; name: string }
  | { op: "heading"; x: number; y: number; level: number; text: string }
  | { op: "abs"; x: number; y: number; colW: number; box: FloatBox; ops: Op[] };

export interface LaidPage {
  width: number;
  height: number;
  ops: Op[];
}

export interface LayoutResult {
  pages: LaidPage[];
  headings: Array<{ level: number; text: string; page: number; y: number }>;
  dests: Map<string, { page: number; y: number }>;
}

/** An unbreakable strip of a column. Coordinates of its ops are relative to its top left corner. */
interface Atom {
  h: number;
  ops: Op[];
  gap: boolean;
  keepNext: boolean;
  notes: string[];
  breakAfter?: "page" | "column";
  breakBefore?: boolean;
  /** Room this strip wants below its top, for a picture that hangs lower than the text. */
  need?: number;
  /** Set when drawn: how many page and column breaks there had been. */
  placedAt?: number;
  /** Cuts the strip so the first part is at most this high; `force` takes a line regardless. */
  split?: (max: number, force?: boolean) => [Atom, Atom] | null;
  /** Cut it only when it is too tall for an empty page. */
  whole?: boolean;
  /** Table this row belongs to, and the header rows to repeat after a page break. */
  repeat?: Atom[];
}

const atom = (h: number, ops: Op[] = [], extra: Partial<Atom> = {}): Atom => ({
  h,
  ops,
  gap: false,
  keepNext: false,
  notes: [],
  ...extra,
});

/** What is drawn on every page must not add a bookmark each time. */
const withoutMarks = (ops: Op[]): Op[] => ops.filter((o) => o.op !== "heading" && o.op !== "dest");

function shift(o: Op, dx: number, dy: number): Op {
  if (o.op === "line") {
    return { ...o, x1: o.x1 + dx, x2: o.x2 + dx, y1: o.y1 + dy, y2: o.y2 + dy };
  }
  return { ...o, x: o.x + dx, y: o.y + dy };
}

interface Env {
  doc: DocxModel;
  fonts: FontSource;
  page: number;
  pageLabel: string;
  total: number;
  note: string;
  usesTotal: boolean;
  depth: number;
  /** Language of Chinese characters in a sentence that does not say it. */
  cjk: CjkLang;
}

/* ------------------------------------------------------------------ shaping */

interface RunStyle {
  rp: RunProps;
  face: Face | null;
  size: number;
  rise: number;
  href?: string;
}

interface Glyph {
  ch: string;
  gid: number;
  w: number;
  st: RunStyle;
  /** Embedding level, set in paragraphs that hold right-to-left text. */
  lv?: number;
  lang?: CjkLang;
}

type Unit =
  | { k: "word"; gs: Glyph[]; w: number; shy: boolean; notes: string[] }
  | { k: "space"; gs: Glyph[]; w: number }
  | { k: "tab"; rp: RunProps; to?: "left" | "center" | "right"; label?: boolean }
  | { k: "br"; kind: "line" | "page" | "column"; rp: RunProps }
  | {
      k: "box";
      w: number;
      h: number;
      image?: ImageRef;
      box?: FloatBox;
      rp: RunProps;
      href?: string;
      lv?: number;
    }
  | { k: "float"; box: FloatBox }
  | { k: "mark"; name: string };

const SUPER = 0.65;

const isCjk = (cp: number): boolean =>
  (cp >= 0x2e80 && cp <= 0x9fff) ||
  (cp >= 0xac00 && cp <= 0xd7af) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0xff00 && cp <= 0xffef) ||
  (cp >= 0x20000 && cp <= 0x3ffff);

/** Thai, Lao, Burmese, Khmer: words are not separated by spaces. */
const SPACELESS = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/;

/** Letters that join or stack: one glyph per character is not enough, they are drawn as text. */
const SHAPED =
  /[\u0620-\u065f\u066e-\u06d3\u06d5-\u06dc\u06df-\u06e8\u06ea-\u06ef\u06fa-\u07bf\u07ca-\u07f5\u0840-\u08e1\u08e3-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/;
const HEBREW_POINTS = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/;
const HEBREW = /[\u0591-\u05f4\ufb1d-\ufb4f]/;
/** Take no room, but say which way their neighbours run. */
const BIDI_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

const isRtlLetter = (c: BidiClass): boolean => c === "R" || c === "AL" || c === "NSM" || c === "BN";

/** Cuts a piece where its direction changes: letters, digits and signs are ordered apart. */
function splitTurns(piece: string): string[] {
  if (!hasRtl(piece)) return [piece];
  const out: string[] = [];
  let last = "";
  for (const ch of piece) {
    const c = bidiClass(ch.codePointAt(0) as number);
    const key = isRtlLetter(c) ? "letters" : c;
    if (key === last && (key === "letters" || key === "AN")) out[out.length - 1] += ch;
    else out.push(ch);
    last = key;
  }
  return out;
}

/** Pieces a run of uncovered characters is measured and drawn in. */
function splitUncovered(text: string): string[] {
  const unit = SPACELESS.test(text)
    ? "word"
    : /\p{Extended_Pictographic}/u.test(text)
      ? "grapheme"
      : null;
  if (unit && typeof Intl.Segmenter === "function") {
    return [...new Intl.Segmenter(undefined, { granularity: unit }).segment(text)].map(
      (x) => x.segment,
    );
  }
  const chars = [...text];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += 40) out.push(chars.slice(i, i + 40).join(""));
  return out;
}

/** A line may break on either side of this character or piece. */
function breaksAlone(g: Glyph): boolean {
  const cp = g.ch.codePointAt(0) as number;
  return isCjk(cp) || (g.gid < 0 && (cp >= 0x1f000 || SPACELESS.test(g.ch)));
}

/** Characters Word may break a line after, besides spaces. */
const BREAK_AFTER = new Set(["-", "‐", "‒", "–", "—", "­"]);
const SPACES = new Set([" ", " ", " ", " ", " ", " ", " ", " ", " ", " ", " ", "　"]);
const INVISIBLE = new Set(["​", "‌", "‍", "⁠", "﻿", "‎", "‏"]);
/** Shown with another glyph when the font lacks this one. */
const ALIAS: Record<string, string> = {
  "‑": "-",
  "‐": "-",
  " ": " ",
  " ": " ",
  " ": " ",
  "−": "–",
  ʼ: "’",
};

const familyFor = (rp: RunProps, cp: number): string => (cp < 0x80 ? rp.ascii : rp.other);

class Shaper {
  constructor(private fonts: FontSource) {}

  /** The style of the previous character: nearly always the one needed next. */
  private lastStyle: RunStyle | null = null;

  private style(rp: RunProps, face: Face | null, size: number, href?: string): RunStyle {
    const last = this.lastStyle;
    if (
      last &&
      last.rp === rp &&
      last.face === face &&
      last.size === size &&
      (last.href ?? "") === (href ?? "")
    ) {
      return last;
    }
    const st = this.findStyle(rp, face, size, href);
    this.lastStyle = st;
    return st;
  }

  private findStyle(rp: RunProps, face: Face | null, size: number, href?: string): RunStyle {
    const key = `${face?.id ?? ""}|${size}|${href ?? ""}`;
    const hit = this.byRun(rp).get(key);
    if (hit) return hit;
    const base = rp.vert === "super" ? rp.size * 0.34 : rp.vert === "sub" ? -rp.size * 0.14 : 0;
    const st: RunStyle = { rp, face, size, rise: base + rp.raise };
    if (href) st.href = href;
    this.byRun(rp).set(key, st);
    return st;
  }

  private runs = new WeakMap<RunProps, Map<string, RunStyle>>();

  private byRun(rp: RunProps): Map<string, RunStyle> {
    let m = this.runs.get(rp);
    if (!m) {
      m = new Map();
      this.runs.set(rp, m);
    }
    return m;
  }

  /** The face that has this character: the run's own, then the general fallbacks. */
  private pick(rp: RunProps, cp: number): { face: Face; gid: number } | null {
    const own = this.fonts.face(familyFor(rp, cp), rp.bold, rp.italic);
    if (own) {
      const gid = own.font.glyphOf(cp);
      if (gid > 0) return { face: own, gid };
    }
    const alias = ALIAS[String.fromCodePoint(cp)];
    if (own && alias) {
      const gid = own.font.glyphOf(alias.codePointAt(0) as number);
      if (gid > 0) return { face: own, gid };
    }
    for (const f of this.fonts.fallbacks(rp.bold, rp.italic)) {
      const gid = f.font.glyphOf(cp);
      if (gid > 0) return { face: f, gid };
    }
    return null;
  }

  glyph(ch: string, rp: RunProps, href?: string): Glyph {
    let shown = ch;
    let size = rp.vert === "base" ? rp.size : rp.size * SUPER;
    if (rp.caps) shown = ch.toUpperCase();
    else if (rp.smallCaps) {
      const up = ch.toUpperCase();
      if (up !== ch) size *= 0.8;
      shown = up;
    }
    if ([...shown].length > 1) shown = ch; // "ß" to "SS": keep one character
    const cp = shown.codePointAt(0) as number;
    const hit = this.pick(rp, cp);
    const extra = rp.spacing;
    if (!hit) {
      const st = this.style(rp, null, size, href);
      const w = INVISIBLE.has(shown)
        ? 0
        : this.fonts.rasterWidth(shown, size, rp.bold, rp.italic) + extra;
      return { ch: shown, gid: -1, w, st };
    }
    const st = this.style(rp, hit.face, size, href);
    const adv = hit.face.font.advance(hit.gid) * size * hit.face.scale * rp.scale;
    return { ch: shown, gid: hit.gid, w: adv + extra, st };
  }

  /** A character that is not drawn. */
  control(ch: string, rp: RunProps): Glyph {
    return { ch, gid: -1, w: 0, st: this.style(rp, null, rp.size) };
  }

  text(text: string, rp: RunProps, href?: string): Glyph[] {
    const out: Glyph[] = [];
    let pending = "";
    const flush = () => {
      if (!pending) return;
      // a run of uncovered characters is measured whole: emoji sequences, joined letters
      const size = rp.vert === "base" ? rp.size : rp.size * SUPER;
      const st = this.style(rp, null, size, href);
      for (const part of splitUncovered(pending).flatMap(splitTurns)) {
        const w = this.fonts.rasterWidth(part, size, rp.bold, rp.italic) + rp.spacing;
        out.push({ ch: part, gid: -1, w, st });
      }
      pending = "";
    };
    const pointed = HEBREW_POINTS.test(text);
    for (const ch of text) {
      const cp = ch.codePointAt(0) as number;
      if (cp < 0x20 || cp === 0xfffe || cp === 0xffff) continue;
      if (cp >= 0x61c && BIDI_MARKS.test(ch)) {
        flush();
        out.push(this.control(ch, rp));
        continue;
      }
      const joiner = INVISIBLE.has(ch) || (cp >= 0xfe00 && cp <= 0xfe0f);
      if (joiner) {
        if (pending) pending += ch;
        continue;
      }
      if (SPACES.has(ch) || ch === " " || ch === "­") {
        flush();
        out.push(this.glyph(ch, rp, href));
        continue;
      }
      const drawn = (cp >= 0x620 && SHAPED.test(ch)) || (pointed && HEBREW.test(ch));
      const probe = drawn
        ? null
        : this.pick(rp, (rp.caps || rp.smallCaps ? ch.toUpperCase() : ch).codePointAt(0) as number);
      if (probe) {
        flush();
        out.push(this.glyph(ch, rp, href));
      } else if (isCjk(cp)) {
        flush();
        out.push(this.glyph(ch, rp, href));
      } else pending += ch;
    }
    flush();
    return out;
  }

  /** Line metrics of a run, at its full size (super- and subscripts do not shrink the line). */
  metrics(rp: RunProps): { asc: number; desc: number } {
    const f =
      this.fonts.face(rp.other, rp.bold, rp.italic) ?? this.fonts.fallbacks(false, false)[0];
    if (!f) return { asc: rp.size * 0.9, desc: rp.size * 0.25 };
    return { asc: f.ascent * rp.size, desc: (f.descent + f.gap) * rp.size };
  }
}

function notesLabel(env: Env, id: string): string {
  return id === "" ? env.note : (env.doc.noteLabels.get(id) ?? "");
}

function toUnits(env: Env, sh: Shaper, para: Para): Unit[] {
  const out: Unit[] = [];
  let word: Extract<Unit, { k: "word" }> | null = null;
  const endWord = () => {
    word = null;
  };
  const addGlyph = (g: Glyph, note?: string) => {
    if (SPACES.has(g.ch)) {
      endWord();
      const last = out[out.length - 1];
      if (last?.k === "space") {
        last.gs.push(g);
        last.w += g.w;
      } else out.push({ k: "space", gs: [g], w: g.w });
      return;
    }
    if (g.ch === "­") {
      if (word) word.shy = true;
      endWord();
      return;
    }
    const alone = breaksAlone(g);
    if (alone) endWord();
    if (!word) {
      word = { k: "word", gs: [], w: 0, shy: false, notes: [] };
      out.push(word);
    }
    word.gs.push(g);
    word.w += g.w;
    if (note && !word.notes.includes(note)) word.notes.push(note);
    // "кто-то" may break after the hyphen, "-5" may not
    if (alone || (BREAK_AFTER.has(g.ch) && word.gs.length > 1)) endWord();
    else if (word.gs.length >= 2000) endWord();
  };
  const addText = (text: string, rp: RunProps, href?: string, note?: string) => {
    for (const g of sh.text(text, rp, href)) addGlyph(g, note);
  };

  if (para.label) {
    const { text, rp, suffix } = para.label;
    addText(text.replace(/ /g, " "), rp);
    endWord();
    if (suffix === "tab") out.push({ k: "tab", rp, label: true });
    else if (suffix === "space") addText(" ", rp);
  }
  for (const i of para.inlines) {
    switch (i.t) {
      case "text":
        addText(i.text, i.rp, i.href);
        break;
      case "field": {
        if (i.kind === "NUMPAGES") env.usesTotal = true;
        addText(i.kind === "PAGE" ? env.pageLabel : String(env.total), i.rp);
        break;
      }
      case "note": {
        const label = notesLabel(env, i.id);
        if (label) addText(label, i.rp, undefined, i.id || undefined);
        break;
      }
      case "tab":
        endWord();
        out.push(i.to ? { k: "tab", rp: i.rp, to: i.to } : { k: "tab", rp: i.rp });
        break;
      case "br":
        endWord();
        out.push({ k: "br", kind: i.kind, rp: i.rp });
        break;
      case "image": {
        endWord();
        const u: Unit = { k: "box", w: i.w, h: i.h, image: i.image, rp: i.rp };
        if (i.href) u.href = i.href;
        out.push(u);
        break;
      }
      case "box":
        endWord();
        out.push({ k: "box", w: i.w, h: i.h, box: i.box, rp: i.rp });
        break;
      case "float":
        out.push({ k: "float", box: i.box });
        break;
      case "mark":
        out.push({ k: "mark", name: i.name });
        break;
      case "dir":
        addGlyph(sh.control(i.ch, para.mark));
        break;
    }
  }
  setCjk(out, env.cjk);
  setLevels(out, para);
  return out;
}

const KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9d]/;
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
const HAN = /\p{Script=Han}/u;
const SENTENCE_END = /[。．！？!?]$/;

let jis: Set<string> | null = null;

/** Characters Japanese fonts have: those of Shift JIS. Simplified Chinese ones are not there. */
function jisChars(): Set<string> {
  if (jis) return jis;
  const bytes: number[] = [];
  for (let a = 0x81; a <= 0xfc; a++) {
    if (a >= 0xa0 && a < 0xe0) continue;
    for (let b = 0x40; b <= 0xfc; b++) if (b !== 0x7f) bytes.push(a, b, 0x0a);
  }
  jis = new Set(new TextDecoder("shift_jis").decode(Uint8Array.from(bytes)));
  return jis;
}

/** Japanese and Korean text is told by its own letters; Chinese characters alone are Chinese. */
function cjkOf(text: string, fallback: CjkLang): CjkLang {
  let kana = 0;
  let hangul = 0;
  for (const ch of text) {
    if (KANA.test(ch)) kana++;
    else if (HANGUL.test(ch)) hangul++;
  }
  if (kana > 0 || hangul > 0) return kana >= hangul ? "ja" : "ko";
  if (fallback === "ja") for (const ch of text) if (!jisChars().has(ch)) return "zh";
  return fallback;
}

/** The language the document's Chinese characters are in when a sentence does not tell. */
function documentCjk(doc: DocxModel): CjkLang {
  let han = 0;
  let kana = 0;
  let hangul = 0;
  for (const ch of docxText(doc).text) {
    if (KANA.test(ch)) kana++;
    else if (HANGUL.test(ch)) hangul++;
    else if (ch >= "\u2e80" && HAN.test(ch)) han++;
  }
  const own = Math.max(kana, hangul);
  return own === 0 || own < han / 2 ? "zh" : kana >= hangul ? "ja" : "ko";
}

/** One font for a sentence: "日本語" and "のテスト" must not come from two. */
function setCjk(units: readonly Unit[], fallback: CjkLang): void {
  let sentence: Glyph[] = [];
  const close = () => {
    if (sentence.length === 0) return;
    const lang = cjkOf(sentence.map((g) => g.ch).join(""), fallback);
    for (const g of sentence) g.lang = HANGUL.test(g.ch) ? "ko" : KANA.test(g.ch) ? "ja" : lang;
    sentence = [];
  };
  for (const u of units) {
    if (u.k === "tab" || u.k === "br") close();
    if (u.k !== "word") continue;
    for (const g of u.gs) {
      if (g.gid < 0 && isCjk(g.ch.codePointAt(0) as number)) sentence.push(g);
      if (SENTENCE_END.test(g.ch)) close();
    }
  }
  close();
}

/** Gives every character its direction. Plain left-to-right paragraphs are left as they are. */
function setLevels(units: readonly Unit[], para: Para): void {
  const turns = units.some(
    (u) =>
      (u.k === "word" || u.k === "space") &&
      u.gs.some((g) => (g.ch >= "֐" && hasRtl(g.ch)) || g.st.rp.rtl),
  );
  if (!para.pp.bidi && !turns) return;
  const classes: BidiClass[] = [];
  const chars: string[] = [];
  const forced: boolean[] = [];
  const set: Array<(lv: number) => void> = [];
  const add = (c: BidiClass, ch: string, rtl: boolean, put: (lv: number) => void) => {
    classes.push(c);
    chars.push(ch);
    forced.push(rtl);
    set.push(put);
  };
  for (const u of units) {
    if (u.k === "word" || u.k === "space") {
      for (const g of u.gs) {
        const all = [...g.ch].map((ch) => bidiClass(ch.codePointAt(0) as number));
        const c = all.find((x) => x !== "NSM" && x !== "BN") ?? all[0] ?? "ON";
        add(c, all.length === 1 ? g.ch : "", g.st.rp.rtl, (lv) => {
          g.lv = lv;
        });
      }
    } else if (u.k === "box") {
      add("ON", "", u.rp.rtl, (lv) => {
        u.lv = lv;
      });
    } else if (u.k === "tab") add("S", "", false, () => {});
    else if (u.k === "br") add("WS", "", false, () => {});
  }
  const levels = bidiLevels({ classes, chars, forced, rtl: para.pp.bidi });
  set.forEach((put, i) => put(levels[i]));
}

/* ------------------------------------------------------------------ lines */

interface Line {
  items: Array<{ u: Unit; x: number; w: number; leader?: string }>;
  /** Left edge and room, relative to the column. */
  x0: number;
  room: number;
  /** Ink width, trailing spaces left out. */
  width: number;
  end: "wrap" | "line" | "page" | "column" | "last";
  stretchFrom: number;
}

interface Exclusion {
  left: boolean;
  width: number;
  top: number;
  bottom: number;
}

const EPS = 0.02;

function nextTab(
  para: Para,
  pos: number,
  defaultTab: number,
  right: number,
): { pos: number; align: "left" | "center" | "right" | "decimal"; leader: string } {
  const { tabs, left, first } = para.pp;
  for (const t of tabs) {
    if (t.align === "clear") continue;
    if (t.pos > pos + EPS) {
      // the hanging indent is a stop of its own
      if (first < 0 && left > pos + EPS && left < t.pos) break;
      return { pos: t.pos, align: t.align, leader: t.leader };
    }
  }
  if (first < 0 && left > pos + EPS) return { pos: left, align: "left", leader: "" };
  const n = Math.floor((pos + EPS) / defaultTab) + 1;
  return { pos: Math.min(n * defaultTab, Math.max(right, pos)), align: "left", leader: "" };
}

/** Splits a word that is wider than the line. */
function chop(u: Extract<Unit, { k: "word" }>, room: number): [Unit, Unit] | null {
  let w = 0;
  let n = 0;
  while (n < u.gs.length && (n === 0 || w + u.gs[n].w <= room + EPS)) w += u.gs[n++].w;
  if (n >= u.gs.length) return null;
  const a: Unit = { k: "word", gs: u.gs.slice(0, n), w, shy: false, notes: [] };
  const b: Unit = { ...u, gs: u.gs.slice(n), w: u.w - w };
  return [a, b];
}

function breakLines(
  sh: Shaper,
  units: Unit[],
  para: Para,
  width: number,
  defaultTab: number,
  roomAt: (lineIndex: number) => { left: number; right: number },
): Line[] {
  const { pp } = para;
  const lines: Line[] = [];
  const queue = units.slice();
  let qi = 0;
  const marginRight = width - pp.right;

  for (let li = 0; li < 1_000_000; li++) {
    const ex = roomAt(li);
    const indent = pp.left + (li === 0 ? pp.first : 0);
    const x0 = indent + ex.left;
    const right = marginRight - ex.right;
    const room = Math.max(12, right - x0);
    const line: Line = { items: [], x0, room, width: 0, end: "last", stretchFrom: 0 };
    let x = 0;
    let tab: { item: number; stop: number; align: string; start: number; dec: number } | null =
      null;
    /** Where the pen really is once a right / centre tab has pushed the text back. */
    const settle = (): number => {
      if (!tab) return x;
      const seg = x - tab.start;
      const want = tab.stop - tab.start;
      let gap = 0;
      if (tab.align === "right") gap = want - seg;
      else if (tab.align === "center") gap = want - seg / 2;
      else if (tab.align === "decimal") gap = want - (tab.dec >= 0 ? tab.dec : seg);
      gap = Math.max(0, Math.min(gap, room - tab.start - seg));
      return x + gap;
    };
    const closeTab = () => {
      if (!tab) return;
      const gap = settle() - x;
      line.items[tab.item].w += gap;
      for (let i = tab.item + 1; i < line.items.length; i++) line.items[i].x += gap;
      x += gap;
      tab = null;
    };
    let placed = false;
    while (qi < queue.length) {
      const u = queue[qi];
      if (u.k === "float" || u.k === "mark") {
        line.items.push({ u, x, w: 0 });
        qi++;
        continue;
      }
      if (u.k === "br") {
        line.items.push({ u, x, w: 0 });
        qi++;
        line.end = u.kind;
        placed = true;
        break;
      }
      if (u.k === "space") {
        line.items.push({ u, x, w: u.w });
        x += u.w;
        qi++;
        continue;
      }
      if (u.k === "tab") {
        closeTab();
        const at = x0 + x;
        let stop: { pos: number; align: string; leader: string };
        if (u.to) {
          const pos = u.to === "right" ? marginRight : u.to === "center" ? width / 2 : at;
          stop = { pos, align: u.to, leader: "" };
        } else stop = nextTab(para, at, defaultTab, marginRight);
        const inRoom = stop.pos - x0;
        if (inRoom > room + EPS && stop.align === "left" && placed) {
          // the stop is past the margin: the tab starts a new line
          if (x > room - 1) break;
        }
        const leader = stop.leader;
        if (stop.align === "left") {
          const w = Math.max(0, Math.min(inRoom, room) - x);
          line.items.push({ u, x, w, leader });
          x += w;
        } else {
          const target = Math.min(inRoom, room);
          line.items.push({ u, x, w: 0, leader });
          if (target > x + EPS) {
            tab = {
              item: line.items.length - 1,
              stop: target,
              align: stop.align,
              start: x,
              dec: -1,
            };
          }
        }
        line.stretchFrom = line.items.length;
        placed = true;
        qi++;
        continue;
      }
      const w = u.w;
      if (x + w > room + EPS && hasInk(line)) {
        line.end = "wrap";
        break;
      }
      if (u.k === "word" && x + w > room + EPS && !hasInk(line)) {
        const parts = chop(u, room - x);
        if (parts) {
          queue.splice(qi, 1, parts[0], parts[1]);
          continue;
        }
      }
      if (tab && tab.align === "decimal" && tab.dec < 0 && u.k === "word") {
        let acc = x - tab.start;
        for (const g of u.gs) {
          if (g.ch === "," || g.ch === ".") {
            tab.dec = acc;
            break;
          }
          acc += g.w;
        }
      }
      line.items.push({ u, x, w });
      x += w;
      placed = true;
      qi++;
    }
    if (qi >= queue.length && line.end === "last") line.end = "last";
    else if (line.end === "last") line.end = "wrap";
    if (line.end === "wrap") {
      // a soft hyphen at the break shows its hyphen
      const last = line.items[line.items.length - 1];
      if (last?.u.k === "word" && last.u.shy && last.u.gs.length > 0) {
        const g = last.u.gs[last.u.gs.length - 1];
        const hy = sh.glyph("-", g.st.rp, g.st.href);
        const gs = [...last.u.gs, hy];
        last.u = { ...last.u, gs, w: last.u.w + hy.w, shy: false };
        last.w += hy.w;
        x += hy.w;
      }
    }
    closeTab();
    let ink = 0;
    for (const it of line.items) {
      if (it.u.k === "word" || it.u.k === "box" || it.u.k === "tab") ink = it.x + it.w;
    }
    line.width = ink;
    // spaces at a wrap point hang outside the line; the next line starts with a word
    if (line.end === "wrap") while (qi < queue.length && queue[qi].k === "space") qi++;
    lines.push(line);
    if (qi >= queue.length && line.end !== "page" && line.end !== "column") {
      // a line break at the very end leaves an empty last line
      if (line.end === "line") {
        lines.push({ ...line, items: [], x0: pp.left, width: 0, end: "last", stretchFrom: 0 });
      }
      break;
    }
    if (qi >= queue.length) break;
  }
  return lines;
}

function hasInk(line: Line): boolean {
  return line.items.some((i) => i.u.k === "word" || i.u.k === "box" || i.u.k === "tab");
}

/* ------------------------------------------------------------------ paragraphs */

const FLOAT_MAX_SHARE = 0.7;

function dashOf(b: Border): "solid" | "dashed" | "dotted" {
  return b.style === "dashed" ? "dashed" : b.style === "dotted" ? "dotted" : "solid";
}

function edge(x1: number, y1: number, x2: number, y2: number, b: Border): Op[] {
  const mk = (d: number, width: number): Op => ({
    op: "line",
    x1: x1 + (x1 === x2 ? d : 0),
    x2: x2 + (x1 === x2 ? d : 0),
    y1: y1 + (y1 === y2 ? d : 0),
    y2: y2 + (y1 === y2 ? d : 0),
    width,
    color: b.color,
    dash: dashOf(b),
  });
  if (b.style === "double") {
    const t = Math.max(0.5, b.width);
    return [mk(-t, t), mk(t, t)];
  }
  return [mk(0, b.width)];
}

const sameBorders = (a: Para["pp"], b: Para["pp"]): boolean =>
  JSON.stringify(a.borders) === JSON.stringify(b.borders) &&
  a.left === b.left &&
  a.right === b.right &&
  Object.keys(a.borders).length > 0;

interface FlowBlock {
  /** Brings a picture that later paragraphs may flow around. */
  floats?: boolean;
  before: number;
  after: number;
  atoms: Atom[];
}

interface ParaContext {
  prev?: Para;
  next?: Para;
  /** Space taken by pictures that text of earlier paragraphs flows around. */
  carry: Exclusion[];
  /** Drawn at the top left corner of the next paragraph: a drop cap, a floating table. */
  pending: Op[];
}

function layoutPara(
  env: Env,
  sh: Shaper,
  para: Para,
  width: number,
  around: ParaContext,
): FlowBlock {
  const { pp } = para;
  const units = toUnits(env, sh, para);
  const exclusions: Exclusion[] = around.carry.map((e) => ({ ...e }));
  const topBoxes: Array<{ box: FloatBox; ops: Op[] }> = [];
  const absolute: Op[] = around.pending;
  const floats = around.pending.length > 0 || units.some((u) => u.k === "float");
  around.pending = [];

  for (const u of units) {
    if (u.k !== "float") continue;
    const b = u.box;
    const ops = layoutBox(env, sh, b);
    const beside = b.wrap === "square" && b.w + b.dist[1] + b.dist[3] <= width * FLOAT_MAX_SHARE;
    if (b.wrap === "none") {
      absolute.push({ op: "abs", x: 0, y: 0, colW: width, box: b, ops });
    } else if (beside) {
      const inPara = b.vRel === "paragraph" || b.vRel === "line";
      const top = inPara ? Math.max(0, b.vPos) : 0;
      const x =
        b.hAlign === "right"
          ? width - b.w
          : b.hAlign === "center"
            ? (width - b.w) / 2
            : b.hRel === "column" || b.hRel === "character"
              ? b.hPos
              : b.hRel === "margin"
                ? b.hPos
                : b.hPos > width / 2
                  ? width - b.w
                  : 0;
      const at = Math.max(0, Math.min(x, width - b.w));
      const left = at + b.w / 2 < width / 2;
      const pushed = exclusions.reduce(
        (y, e) => (e.left === left ? Math.max(y, e.bottom) : y),
        top,
      );
      exclusions.push({
        left,
        width: left ? at + b.w + b.dist[1] : width - at + b.dist[3],
        top: pushed - b.dist[0],
        bottom: pushed + b.h + b.dist[2],
      });
      absolute.push(...ops.map((o) => shift(o, at, pushed)));
    } else topBoxes.push({ box: b, ops });
  }

  // how far below the first line the pictures brought here reach
  const hang = exclusions.slice(around.carry.length).reduce((m, e) => Math.max(m, e.bottom), 0);
  const baseMark = sh.metrics(para.mark);
  const measureLine = (line: Line): { asc: number; desc: number; box: number } => {
    let asc = 0;
    let desc = 0;
    let box = 0;
    const seen = new Set<RunProps>();
    for (const it of line.items) {
      const u = it.u;
      if (u.k === "box") {
        box = Math.max(box, u.h);
        continue;
      }
      const rps: RunProps[] =
        u.k === "word" || u.k === "space"
          ? u.gs.map((g) => g.st.rp)
          : u.k === "tab" || u.k === "br"
            ? [u.rp]
            : [];
      for (const rp of rps) {
        if (seen.has(rp)) continue;
        seen.add(rp);
        const m = sh.metrics(rp);
        asc = Math.max(asc, m.asc + Math.max(0, rp.raise));
        desc = Math.max(desc, m.desc + Math.max(0, -rp.raise));
      }
    }
    if (asc === 0 && box === 0) return { asc: baseMark.asc, desc: baseMark.desc, box };
    if (asc === 0) return { asc: 0, desc: baseMark.desc, box };
    return { asc, desc, box };
  };
  const lineBox = (line: Line): { h: number; base: number } => {
    const m = measureLine(line);
    const natural = m.asc + m.desc;
    if (pp.lineRule === "exact") return { h: pp.line, base: pp.line - m.desc };
    if (pp.lineRule === "atLeast") {
      const asc = Math.max(m.asc, m.box);
      const h = Math.max(asc + m.desc, pp.line);
      return { h, base: h - m.desc };
    }
    const text = natural * pp.line;
    // a line tighter than single loses the room above the letters
    const asc = pp.line < 1 ? m.asc - natural * (1 - pp.line) : m.asc;
    const h = Math.max(text, m.box > 0 ? m.box + m.desc : 0);
    return { h, base: m.box > asc ? Math.max(asc, m.box) : asc };
  };

  // line by line, because a picture beside the text narrows only the lines next to it;
  // line tops are taken from the paragraph's own line height, exact for one-size text
  let flowY = 0;
  const skips: number[] = [];
  let skipped = 0;
  const approx = (baseMark.asc + baseMark.desc) * (pp.lineRule === "auto" ? pp.line : 1);
  const plainRoom = width - Math.max(0, pp.left) - Math.max(0, pp.right);
  const roomAt = (i: number): { left: number; right: number } => {
    const start = approx * i + skipped;
    let y = start;
    for (let guard = 0; guard < 50; guard++) {
      let left = 0;
      let right = 0;
      let below = Number.POSITIVE_INFINITY;
      for (const e of exclusions) {
        if (y + approx * 0.9 <= e.top || y >= e.bottom) continue;
        below = Math.min(below, e.bottom);
        // lines of a right-to-left paragraph start on the right
        if (e.left !== pp.bidi) left = Math.max(left, e.width - Math.max(0, pp.left));
        else right = Math.max(right, e.width - Math.max(0, pp.right));
      }
      // a sliver is no place for text: go on below the picture
      if (plainRoom - left - right < Math.min(72, plainRoom * 0.4) && Number.isFinite(below)) {
        y = below + 0.01;
        continue;
      }
      skips[i] = y - start;
      skipped += y - start;
      return { left, right };
    }
    return { left: 0, right: 0 };
  };
  const lines = breakLines(
    sh,
    units,
    para,
    width,
    env.doc.defaultTab,
    exclusions.length === 0 ? () => ({ left: 0, right: 0 }) : roomAt,
  );

  const borderTop = pp.borders.top;
  const borderBottom = pp.borders.bottom;
  const joinsPrev = around.prev !== undefined && sameBorders(around.prev.pp, pp);
  const joinsNext = around.next !== undefined && sameBorders(around.next.pp, pp);
  const startEdge = pp.left + Math.min(0, pp.first);
  const boxLeft = (pp.bidi ? pp.right : startEdge) - (pp.borders.left?.space ?? 0);
  const boxRight = width - (pp.bidi ? startEdge : pp.right) + (pp.borders.right?.space ?? 0);

  const atoms: Atom[] = [];
  for (const t of topBoxes) {
    const b = t.box;
    const x =
      b.hAlign === "right"
        ? width - b.w
        : b.hAlign === "center"
          ? (width - b.w) / 2
          : b.hRel === "page"
            ? Math.max(0, Math.min(b.hPos, width - b.w))
            : Math.max(0, Math.min(b.hPos, Math.max(0, width - b.w)));
    const pad = Math.max(0, b.vRel === "paragraph" ? b.vPos : 0);
    atoms.push(
      atom(
        pad + b.h + b.dist[2],
        t.ops.map((o) => shift(o, x, pad)),
        { keepNext: true },
      ),
    );
  }

  const n = lines.length;
  const contentEmpty = para.inlines.every((i) => i.t === "mark" || i.t === "br") && !para.label;
  lines.forEach((line, li) => {
    const { h, base } = lineBox(line);
    const ops: Op[] = [];
    let padTop = skips[li] ?? 0;
    let padBottom = 0;
    if (li === 0 && borderTop && !joinsPrev) padTop += borderTop.space + borderTop.width;
    if (li === 0 && joinsPrev && pp.borders.between) padTop += pp.borders.between.space * 2 + 1;
    if (li === n - 1 && borderBottom && !joinsNext) {
      padBottom = borderBottom.space + borderBottom.width;
    }
    const full = padTop + h + padBottom;
    if (pp.shade) {
      ops.push({ op: "rect", x: boxLeft, y: 0, w: boxRight - boxLeft, h: full, color: pp.shade });
    }
    if (li === 0 && borderTop && !joinsPrev) {
      ops.push(...edge(boxLeft, borderTop.width / 2, boxRight, borderTop.width / 2, borderTop));
    } else if (li === 0 && joinsPrev && pp.borders.between) {
      const y = pp.borders.between.space;
      ops.push(...edge(boxLeft, y, boxRight, y, pp.borders.between));
    }
    if (li === n - 1 && borderBottom && !joinsNext) {
      const y = full - borderBottom.width / 2;
      ops.push(...edge(boxLeft, y, boxRight, y, borderBottom));
    }
    if (pp.borders.left) ops.push(...edge(boxLeft, 0, boxLeft, full, pp.borders.left));
    if (pp.borders.right) ops.push(...edge(boxRight, 0, boxRight, full, pp.borders.right));

    if (li === 0) {
      ops.push(...absolute.map((o) => shift(o, 0, padTop - (skips[0] ?? 0))));
      if (pp.outline > 0) {
        const text = (para.label ? `${para.label.text} ` : "") + plainText(para.inlines);
        if (text.trim())
          ops.push({ op: "heading", x: 0, y: 0, level: pp.outline, text: text.trim() });
      }
    }
    const notes = drawLine(sh, para, line, width, padTop + base, padTop, h, ops, env);
    const a = atom(full, ops, { notes });
    if (line.end === "page" || line.end === "column") a.breakAfter = line.end;
    else {
      const orphan = pp.widow && n > 2 && li === 0;
      const widow = pp.widow && n > 1 && li === n - 2;
      const pair = pp.widow && n === 3 && li < 2;
      const beside = exclusions.some((e) => e.bottom > flowY + h && e.bottom < 360);
      a.keepNext =
        (li < n - 1 && (pp.keepLines || orphan || widow || pair || beside)) ||
        (li === n - 1 && pp.keepNext);
    }
    if (li === 0 && pp.pageBreakBefore) a.breakBefore = true;
    if (li === 0 && hang > 0) a.need = hang;
    flowY += full;
    atoms.push(a);
  });
  // nothing but a page break: the empty line before it takes no room
  if (contentEmpty && n === 1 && (lines[0].end === "page" || lines[0].end === "column")) {
    const last = atoms[atoms.length - 1];
    last.h = Math.min(last.h, 0.01);
  }

  // what is left of the pictures beside this paragraph goes on beside the next one
  around.carry = exclusions
    .map((e) => ({ ...e, top: e.top - flowY, bottom: e.bottom - flowY }))
    .filter((e) => e.bottom > 1);
  return { before: pp.before, after: pp.after, atoms, floats };
}

function plainText(inlines: Inline[]): string {
  return inlines
    .map((i) => (i.t === "text" ? i.text : i.t === "tab" || i.t === "br" ? " " : ""))
    .join("")
    .replace(/[­​]/g, "")
    .replace(/\s+/g, " ");
}

function drawLine(
  sh: Shaper,
  para: Para,
  line: Line,
  width: number,
  base: number,
  top: number,
  h: number,
  ops: Op[],
  env: Env,
): string[] {
  const { pp } = para;
  const notes: string[] = [];
  let free = line.room - line.width;
  let dx = 0;
  let stretch = 0;
  // in a right-to-left paragraph "left" is where the lines start: on the right, as in Word
  const { align } = pp;
  if (align === "center") dx = free / 2;
  else if (align === "right") dx = free;
  else if (align === "justify" && (line.end === "wrap" || line.end === "line") && free > 0) {
    let spaces = 0;
    let lastInk = -1;
    line.items.forEach((it, i) => {
      if (it.u.k === "word" || it.u.k === "box") lastInk = i;
    });
    for (let i = line.stretchFrom; i < lastInk; i++) {
      const u = line.items[i].u;
      if (u.k === "space") spaces += u.gs.length;
    }
    if (spaces > 0) stretch = free / spaces;
  }
  if (free < 0) free = 0;
  if (para.label && para.label.align !== "left" && line.items[0]?.u.k === "word") {
    // a right- or centre-aligned list number hangs to the left of its position
    const first = line.items[0];
    if (line.end !== "wrap" || line.x0 === pp.left + pp.first) {
      const back = para.label.align === "right" ? first.w : first.w / 2;
      const firstText = line.items.findIndex((i) => i.u.k === "tab");
      for (let i = 0; i < (firstText < 0 ? 1 : firstText); i++) {
        line.items[i] = { ...line.items[i], x: line.items[i].x - back };
      }
    }
  }

  let x = line.x0 + Math.max(0, dx);
  const origin = x;
  let pushed = 0;
  let lastInk = -1;
  line.items.forEach((it, i) => {
    if (it.u.k === "word" || it.u.k === "box" || it.u.k === "tab") lastInk = i;
  });

  let group: Group | null = null;
  const flush = () => {
    if (group) emitGroup(sh, group, base, top, h, ops);
    group = null;
  };
  if (pp.bidi || line.items.some((i) => hasLevels(i.u))) {
    drawTurnedLine(sh, para, line, { width, origin, stretch, lastInk, base, top, h }, ops, env);
    for (const { u } of line.items) if (u.k === "word") notes.push(...u.notes);
    return notes;
  }
  line.items.forEach((it, i) => {
    const u = it.u;
    x = origin + it.x + pushed;
    if (u.k === "mark") {
      ops.push({ op: "dest", x, y: 0, name: u.name });
      return;
    }
    if (u.k === "float" || u.k === "br") return;
    if (u.k === "tab") {
      flush();
      if (it.leader && it.w > 2) drawLeader(sh, it.leader, u.rp, x, it.w, base, ops);
      else if (u.rp.underline && it.w > 0 && !u.label) {
        drawRule(u.rp, x, it.w, base, u.rp.size, 0, ops);
      }
      return;
    }
    if (u.k === "box") {
      flush();
      const y = base - u.h;
      if (u.image) ops.push({ op: "image", x, y, w: u.w, h: u.h, image: u.image });
      else if (u.box) ops.push(...layoutBox(env, sh, u.box).map((o) => shift(o, x, y)));
      if (u.href) ops.push({ op: "link", x, y, w: u.w, h: u.h, href: u.href });
      return;
    }
    if (u.k === "space" && i > lastInk) return; // trailing spaces are not drawn
    if (u.k === "word") notes.push(...u.notes);
    const own = i >= line.stretchFrom ? stretch : 0;
    const st2 = u.k === "space" ? own : 0;
    for (const g of u.gs) {
      if (g.w === 0 && !g.st.face) continue; // a control character
      const gw = g.w + st2;
      if (group && group.st === g.st && g.st.face && group.stretch === own) {
        group.gs.push(g);
        group.w += gw;
      } else {
        flush();
        group = { st: g.st, gs: [g], x, w: gw, stretch: own };
        if (!g.st.face) flush();
      }
      x += gw;
      pushed += st2;
    }
  });
  flush();
  return notes;
}

interface Group {
  st: RunStyle;
  gs: Glyph[];
  x: number;
  w: number;
  stretch: number;
}

const hasLevels = (u: Unit): boolean =>
  (u.k === "word" || u.k === "space") && u.gs.some((g) => (g.lv ?? 0) > 0);

/**
 * A line that holds right-to-left text. Positions so far run in reading order from the edge the
 * paragraph starts at; here each stretch between tabs is put into the order it is seen in, and a
 * right-to-left paragraph is turned round as a whole.
 */
function drawTurnedLine(
  sh: Shaper,
  para: Para,
  line: Line,
  at: {
    width: number;
    origin: number;
    stretch: number;
    lastInk: number;
    base: number;
    top: number;
    h: number;
  },
  ops: Op[],
  env: Env,
): void {
  const { bidi } = para.pp;
  const { base, top, h } = at;
  const level0 = bidi ? 1 : 0;
  const physical = (x: number, w: number) => (bidi ? at.width - x - w : x);
  type Piece = { lv: number; w: number; stretch: number; g?: Glyph; u?: Unit };
  let pieces: Piece[] = [];
  let start = 0;
  let pushed = 0;
  let level = level0;

  const draw = (p: Piece, x: number): void => {
    const u = p.u;
    if (u?.k !== "box") return;
    const y = base - u.h;
    if (u.image) ops.push({ op: "image", x, y, w: u.w, h: u.h, image: u.image });
    else if (u.box) ops.push(...layoutBox(env, sh, u.box).map((o) => shift(o, x, y)));
    if (u.href) ops.push({ op: "link", x, y, w: u.w, h: u.h, href: u.href });
  };
  const close = () => {
    // spaces at the end of a line or before a tab run with the paragraph
    for (let i = pieces.length - 1; i >= 0; i--) {
      const { g } = pieces[i];
      if (!g || !(SPACES.has(g.ch) || BIDI_MARKS.test(g.ch))) break;
      pieces[i].lv = level0;
    }
    let x = physical(
      start,
      pieces.reduce((s, p) => s + p.w, 0),
    );
    let group: Group | null = null;
    const flush = () => {
      if (group) emitGroup(sh, group, base, top, h, ops);
      group = null;
    };
    for (const i of visualOrder(pieces.map((p) => p.lv))) {
      const p = pieces[i];
      if (!p.g) {
        flush();
        draw(p, x);
      } else if (p.w > 0 || p.g.st.face) {
        let { g } = p;
        const other = p.lv % 2 === 1 ? mirrored(g.ch) : g.ch;
        if (other !== g.ch) g = { ...sh.glyph(other, g.st.rp, g.st.href), w: g.w, lv: g.lv };
        if (group && group.st === g.st && g.st.face && group.stretch === p.stretch) {
          group.gs.push(g);
          group.w += p.w;
        } else {
          flush();
          group = { st: g.st, gs: [g], x, w: p.w, stretch: p.stretch };
          if (!g.st.face) flush();
        }
      }
      x += p.w;
    }
    flush();
    pieces = [];
  };

  line.items.forEach((it, i) => {
    const u = it.u;
    const x = at.origin + it.x + pushed;
    if (u.k === "mark") {
      ops.push({ op: "dest", x: physical(x, 0), y: 0, name: u.name });
      return;
    }
    if (u.k === "float" || u.k === "br") return;
    if (u.k === "tab") {
      close();
      const left = physical(x, it.w);
      if (it.leader && it.w > 2) drawLeader(sh, it.leader, u.rp, left, it.w, base, ops);
      else if (u.rp.underline && it.w > 0 && !u.label) {
        drawRule(u.rp, left, it.w, base, u.rp.size, 0, ops);
      }
      return;
    }
    if (u.k === "space" && i > at.lastInk) return; // trailing spaces are not drawn
    if (pieces.length === 0) start = x;
    if (u.k === "box") {
      level = u.lv ?? level;
      pieces.push({ lv: level, w: u.w, stretch: 0, u });
      return;
    }
    const own = i >= line.stretchFrom ? at.stretch : 0;
    const extra = u.k === "space" ? own : 0;
    for (const g of u.gs) {
      level = g.lv ?? level; // the hyphen of a broken word goes with the word
      pieces.push({ lv: level, w: g.w + extra, stretch: own, g });
      pushed += extra;
    }
  });
  close();
}

function drawRule(
  rp: RunProps,
  x: number,
  w: number,
  base: number,
  size: number,
  rise: number,
  ops: Op[],
): void {
  const t = Math.max(0.4, size / 20) * (rp.underline === "thick" ? 2 : 1);
  const y = base - rise + size * 0.11;
  if (rp.underline === "dotted" || rp.underline === "dash") {
    ops.push({
      op: "line",
      x1: x,
      x2: x + w,
      y1: y,
      y2: y,
      width: t,
      color: rp.color,
      dash: rp.underline === "dotted" ? "dotted" : "dashed",
    });
    return;
  }
  ops.push({ op: "rect", x, y: y - t / 2, w, h: t, color: rp.color });
  if (rp.underline === "double") {
    ops.push({ op: "rect", x, y: y + t * 1.5, w, h: t, color: rp.color });
  }
}

function drawLeader(
  sh: Shaper,
  ch: string,
  rp: RunProps,
  x: number,
  w: number,
  base: number,
  ops: Op[],
): void {
  const g = sh.glyph(ch, { ...rp, spacing: 0, caps: false, smallCaps: false, vert: "base" });
  if (!g.st.face || g.w <= 0) return;
  const n = Math.floor((w - g.w) / g.w);
  if (n < 1) return;
  // dots of different lines stand under each other: count them from the column's edge
  const start = Math.ceil(x / g.w) * g.w;
  const fit = Math.max(0, Math.floor((x + w - start) / g.w));
  if (fit < 1) return;
  ops.push({
    op: "text",
    x: start,
    y: base,
    size: g.st.size,
    face: g.st.face,
    gids: Array.from({ length: fit }, () => g.gid),
    text: ch.repeat(fit),
    color: rp.color,
    scale: g.st.face.scale,
    charSpace: 0,
    wordSpace: 0,
    w: fit * g.w,
  });
}

function emitGroup(
  _sh: Shaper,
  group: Group,
  base: number,
  top: number,
  h: number,
  ops: Op[],
): void {
  const { st, gs, x, w } = group;
  const { rp } = st;
  if (rp.back) ops.push({ op: "rect", x, y: top, w, h, color: rp.back });
  const y = base - st.rise;
  const text = gs.map((g) => g.ch).join("");
  if (st.face) {
    ops.push({
      op: "text",
      x,
      y,
      size: st.size,
      face: st.face,
      gids: gs.map((g) => g.gid),
      text,
      color: rp.color,
      scale: st.face.scale * rp.scale,
      charSpace: rp.spacing,
      wordSpace: group.stretch,
      w,
    });
  } else if (gs[0].w > 0) {
    ops.push({
      op: "raster",
      x,
      y,
      w,
      size: st.size,
      text,
      bold: rp.bold,
      italic: rp.italic,
      color: rp.color,
      lang: gs[0].lang ?? "",
      rtl: (gs[0].lv ?? 0) % 2 === 1,
    });
  }
  if (rp.underline) drawRule(rp, x, w, base, st.size, st.rise > 0 ? 0 : st.rise, ops);
  if (rp.strike) {
    const t = Math.max(0.4, st.size / 20);
    ops.push({ op: "rect", x, y: y - st.size * 0.26 - t / 2, w, h: t, color: rp.color });
  }
  if (st.href) {
    ops.push({ op: "link", x, y: y - st.size * 0.8, w, h: st.size * 1.05, href: st.href });
  }
}

/** A picture or text box with its top left corner at 0,0. */
function layoutBox(env: Env, sh: Shaper, box: FloatBox): Op[] {
  const ops: Op[] = [];
  if (box.fill) ops.push({ op: "rect", x: 0, y: 0, w: box.w, h: box.h, color: box.fill });
  if (box.stroke) {
    const b = box.stroke;
    ops.push(...edge(0, 0, box.w, 0, b), ...edge(0, box.h, box.w, box.h, b));
    ops.push(...edge(0, 0, 0, box.h, b), ...edge(box.w, 0, box.w, box.h, b));
  }
  if (box.image) ops.push({ op: "image", x: 0, y: 0, w: box.w, h: box.h, image: box.image });
  if (box.blocks && env.depth < 8) {
    const [t, r, , l] = box.inset ?? [3.6, 7.2, 3.6, 7.2];
    env.depth++;
    let y = t;
    for (const a of stack(env, sh, box.blocks, Math.max(12, box.w - l - r))) {
      ops.push(...a.ops.map((o) => shift(o, l, y)));
      y += a.h;
    }
    env.depth--;
  }
  return ops;
}

/* ------------------------------------------------------------------ stacking blocks */

function gapBetween(
  prev: Para | undefined,
  prevAfter: number,
  next: Block,
  before: number,
): number {
  let a = prevAfter;
  let b = before;
  if (prev && next.t === "p" && prev.pp.styleId === next.pp.styleId) {
    if (prev.pp.contextual) a = 0;
    if (next.pp.contextual) b = 0;
  }
  // Word uses the larger of the two, it does not add them up
  return Math.max(a, b);
}

/** Blocks one under another, gaps included: cells, headers, footers, notes, text boxes. */
function stack(env: Env, sh: Shaper, blocks: Block[], width: number): Atom[] {
  const out: Atom[] = [];
  let after = 0;
  let prev: Para | undefined;
  const around: ParaContext = { carry: [], pending: [] };
  blocks.forEach((b, i) => {
    const before = b.t === "p" ? b.pp.before : 0;
    const gap = i === 0 ? before : gapBetween(prev, after, b, before);
    const fb = blockAtoms(env, sh, b, width, around, prev, blocks[i + 1], gap);
    if (!fb) return;
    if (gap > 0) out.push(atom(gap, [], { gap: true }));
    out.push(...fb.atoms);
    after = fb.after;
    prev = b.t === "p" ? b : undefined;
  });
  if (after > 0) out.push(atom(after, [], { gap: true }));
  // a picture that text flows around may be taller than the text
  const rest = around.carry.reduce((m, e) => Math.max(m, e.bottom - after), 0);
  if (rest > 0) out.push(atom(rest, [], { gap: true }));
  return out;
}

/** Null: the block floats and is drawn with the paragraph that follows it. */
function blockAtoms(
  env: Env,
  sh: Shaper,
  b: Block,
  width: number,
  around: ParaContext,
  prev: Para | undefined,
  next: Block | undefined,
  gap: number,
): FlowBlock | null {
  around.carry = around.carry
    .map((e) => ({ ...e, top: e.top - gap, bottom: e.bottom - gap }))
    .filter((e) => e.bottom > 1);
  if (b.t === "p") {
    if (b.pp.dropCap > 0 && next?.t === "p") return dropCap(env, sh, b, next, width, around);
    around.prev = prev;
    around.next = next?.t === "p" ? next : undefined;
    return layoutPara(env, sh, b, width, around);
  }
  const atoms = layoutTable(env, sh, b, width);
  if (b.float !== "" && next?.t === "p") {
    const w = columnWidths(b, width).reduce((s, x) => s + x, 0);
    const h = atoms.reduce((s, a) => s + a.h, 0);
    if (w <= width * FLOAT_MAX_SHARE && h < 320 && atoms.every((a) => a.notes.length === 0)) {
      const dx = b.float === "right" ? width - w : 0;
      let y = 0;
      for (const a of atoms) {
        around.pending.push(...a.ops.map((o) => shift(o, dx, y)));
        y += a.h;
      }
      around.carry.push({ left: b.float === "left", width: w + 9, top: 0, bottom: h + 2 });
      return null;
    }
  }
  // a table does not flow around pictures: it starts below them
  const rest = carryLeft(around);
  around.carry = [];
  if (rest > 0) atoms.unshift(atom(rest, [], { gap: true, keepNext: true }));
  return { before: 0, after: 0, atoms };
}

const carryLeft = (around: ParaContext): number =>
  around.carry.reduce((m, e) => Math.max(m, e.bottom), 0);

/** A drop cap: one big letter the first lines of the next paragraph go around. */
function dropCap(
  env: Env,
  sh: Shaper,
  cap: Para,
  next: Para,
  width: number,
  around: ParaContext,
): null {
  const rtl = next.pp.bidi;
  const plain: Para = {
    ...cap,
    pp: { ...cap.pp, dropCap: 0, first: 0, left: 0, right: 0, bidi: false },
  };
  const fb = layoutPara(env, sh, plain, width, { carry: [], pending: [] });
  let w = 0;
  let top = Number.POSITIVE_INFINITY;
  const m = sh.metrics(next.mark);
  const line = (m.asc + m.desc) * (next.pp.lineRule === "auto" ? next.pp.line : 1);
  const h = line * cap.pp.dropCap;
  for (const a of fb.atoms) {
    for (const o of a.ops) {
      if (o.op !== "text" && o.op !== "raster") continue;
      w = Math.max(w, o.x + o.w);
      top = Math.min(top, o.y);
    }
  }
  if (!Number.isFinite(top)) return null;
  // the letter stands on the baseline of the last line it takes
  const dy = h - m.desc - top;
  const dx = rtl ? width - w : 0;
  for (const a of fb.atoms) around.pending.push(...a.ops.map((o) => shift(o, dx, dy)));
  around.carry.push({ left: !rtl, width: w + 3, top: 0, bottom: h - 1 });
  return null;
}

/* ------------------------------------------------------------------ tables */

interface LaidCell {
  cell: Cell;
  x: number;
  w: number;
  atoms: Atom[];
  h: number;
  skipTop: boolean;
  skipBottom: boolean;
}

export function columnWidths(t: Table, avail: number, nested = false): number[] {
  let grid = t.grid.slice();
  const sum = () => grid.reduce((a, b) => a + b, 0);
  if (grid.length === 0) return [];
  if (sum() <= 0) grid = grid.map(() => avail / grid.length);
  else if (grid.some((g) => g <= 0)) {
    const known = grid.filter((g) => g > 0);
    const mean = known.reduce((a, b) => a + b, 0) / known.length;
    grid = grid.map((g) => (g > 0 ? g : mean));
  }
  const target =
    t.width.kind === "pct" && t.width.value > 0
      ? t.width.value * avail
      : t.width.kind === "pt" && t.width.value > 0
        ? t.width.value
        : sum();
  // the grid is what Word drew last; a preferred width far from it means the grid is stale
  const drift = Math.abs(target - sum()) / Math.max(1, sum());
  if (drift > 0.02) {
    const k = target / sum();
    grid = grid.map((g) => g * k);
  }
  const limit = avail + (nested ? 0.5 : 24);
  if (sum() > limit) {
    const k = avail / sum();
    grid = grid.map((g) => g * k);
  }
  return grid;
}

/** Widens columns whose longest word does not fit, at the expense of columns with room. */
function fitWords(sh: Shaper, t: Table, widths: number[], avail: number): number[] {
  if (t.fixed || widths.length < 2) return widths;
  const need = widths.map(() => 0);
  // columns that hold pictures, tables or nothing keep the width they have
  const firm = new Set<number>();
  for (const row of t.rows) {
    let col = row.skip;
    for (const cell of row.cells) {
      const at = col;
      col += cell.span;
      if (cell.span !== 1 || at >= widths.length) continue;
      const pad = cell.margin[1] + cell.margin[3];
      for (const b of cell.blocks) {
        if (b.t !== "p") {
          firm.add(at);
          continue;
        }
        const indent = Math.max(0, b.pp.left) + Math.max(0, b.pp.right) + Math.max(0, b.pp.first);
        for (const i of b.inlines) {
          if (i.t === "image" || i.t === "box" || i.t === "float") firm.add(at);
          if (i.t !== "text") continue;
          for (const word of i.text.split(/[\s\-\u2010-\u2014]+/)) {
            if (word === "" || word.length > 40) continue;
            const w = sh.text(word, i.rp).reduce((s, g) => s + g.w, 0);
            need[at] = Math.max(need[at], w + indent + pad + 0.5);
          }
        }
      }
    }
  }
  const out = widths.slice();
  let missing = 0;
  let room = 0;
  widths.forEach((w, i) => {
    if (need[i] === 0 || firm.has(i)) need[i] = Math.max(need[i], w);
    if (need[i] > w) missing += need[i] - w;
    else room += w - need[i];
  });
  if (missing <= 0) return out;
  // a table of no set width may grow up to the text width
  const total = widths.reduce((s, w) => s + w, 0);
  const grow = t.width.kind === "auto" ? Math.max(0, Math.min(avail - total, missing - room)) : 0;
  if (room + grow <= 0) return out;
  const share = room > 0 ? Math.min(1, missing / room) : 0;
  const grant = Math.min(1, (room + grow) / missing);
  widths.forEach((w, i) => {
    out[i] = need[i] > w ? w + (need[i] - w) * grant : w - (w - need[i]) * share;
  });
  return out;
}

/** In a right-to-left table the "left" border and margin of a cell are on its right. */
function turnedCell(c: Cell): Cell {
  const { left, right, ...rest } = c.borders;
  const borders: Cell["borders"] = { ...rest };
  if (right) borders.left = right;
  if (left) borders.right = left;
  return { ...c, borders, margin: [c.margin[0], c.margin[3], c.margin[2], c.margin[1]] };
}

function layoutTable(env: Env, sh: Shaper, t: Table, avail: number): Atom[] {
  if (t.rows.length === 0) return [];
  const widths = fitWords(sh, t, columnWidths(t, avail, env.depth > 0), avail);
  const total = widths.reduce((a, b) => a + b, 0);
  const xs: number[] = [0];
  for (const w of widths) xs.push(xs[xs.length - 1] + w);
  const firstCell = t.rows[0].cells[0];
  let indent = t.indent;
  // up to Word 2010 the text of the first cell lines up with the paragraphs, not the border
  if (env.doc.compat < 15 && env.depth === 0 && firstCell) indent -= firstCell.margin[3];
  // a right-to-left table starts at the right edge
  let left = t.rtl ? avail - total - indent : indent;
  if (t.align === "center") left = (avail - total) / 2;
  else if (t.align === "right") left = t.rtl ? 0 : avail - total;

  const contAt = (r: number, col: number): boolean => {
    const row = t.rows[r];
    if (!row) return false;
    let c = row.skip;
    for (const cell of row.cells) {
      if (c === col) return cell.vMerge === "cont";
      c += cell.span;
    }
    return false;
  };

  env.depth++;
  const laid: LaidCell[][] = t.rows.map((row, r) => {
    let col = row.skip;
    return row.cells.map((read) => {
      const cell = t.rtl ? turnedCell(read) : read;
      const at = col;
      col += cell.span;
      const from = xs[Math.min(at, xs.length - 1)];
      const w = xs[Math.min(at + cell.span, xs.length - 1)] - from;
      const x = t.rtl ? total - from - w : from;
      const inner = Math.max(6, w - cell.margin[1] - cell.margin[3]);
      const atoms = cell.vMerge === "cont" ? [] : stack(env, sh, cell.blocks, inner);
      // the text stands below the top border, not across it
      const rule = cell.vMerge === "cont" ? 0 : (cell.borders.top?.width ?? 0);
      if (rule > 0) atoms.unshift(atom(rule, [], { gap: true }));
      const h = atoms.reduce((a, b) => a + b.h, 0) + cell.margin[0] + cell.margin[2];
      return {
        cell,
        x,
        w,
        atoms,
        h,
        skipTop: cell.vMerge === "cont",
        skipBottom: cell.vMerge !== "none" && contAt(r + 1, at),
      };
    });
  });
  env.depth--;

  const heights = t.rows.map((row, r) => {
    const own = laid[r].reduce((m, c) => (c.cell.vMerge === "none" ? Math.max(m, c.h) : m), 0);
    if (row.exact && row.height > 0) return row.height;
    const h = Math.max(own, row.height);
    return h > 0 ? h : 12;
  });
  const keepRows = new Set<number>();
  // merged cells: the last row grows until the content fits
  t.rows.forEach((row, r) => {
    let col = row.skip;
    row.cells.forEach((cell, i) => {
      const at = col;
      col += cell.span;
      if (cell.vMerge !== "start") return;
      let end = r;
      while (contAt(end + 1, at)) end++;
      let sum = 0;
      for (let k = r; k <= end; k++) sum += heights[k];
      const need = laid[r][i].h;
      if (need > sum && !t.rows[end].exact) heights[end] += need - sum;
      if (end === r) return;
      // hand the lines out to the rows they fall on, so the cell can cross a page break
      const atoms = laid[r][i].atoms.slice();
      const spanH = Math.max(sum, need);
      const free = spanH - need;
      let y =
        cell.margin[0] +
        (cell.vAlign === "center" ? free / 2 : cell.vAlign === "bottom" ? free : 0);
      const perRow: Atom[][] = [];
      const offset: number[] = [];
      let rowTop = 0;
      let k = r;
      for (let n = 0; n < atoms.length; n++) {
        while (k < end && y >= rowTop + heights[k] - 0.5) {
          rowTop += heights[k];
          k++;
        }
        // a row of a nested table is cut where the outer row ends
        const edgeY = rowTop + heights[k] - y;
        const cut = k < end && atoms[n].h > edgeY + 0.5 ? atoms[n].split?.(edgeY) : null;
        if (cut) atoms.splice(n, 1, cut[0], cut[1]);
        const a = atoms[n];
        const slot = k - r;
        if (!perRow[slot]) {
          perRow[slot] = [];
          offset[slot] = y - rowTop;
        }
        perRow[slot].push(a);
        // a picture higher than its row must not be cut by a page break
        if (a.h > 30) {
          let below = rowTop + heights[k];
          for (let m = k; m < end && y + a.h > below + 0.5; m++) {
            keepRows.add(m);
            below += heights[m + 1];
          }
        }
        y += a.h;
      }
      for (let s = 0; s <= end - r; s++) {
        let c2 = t.rows[r + s].skip;
        const j = t.rows[r + s].cells.findIndex((c) => {
          const hit = c2 === at;
          c2 += c.span;
          return hit;
        });
        const target = laid[r + s][j];
        if (!target) continue;
        target.atoms = perRow[s]
          ? [atom(Math.max(0, offset[s] - target.cell.margin[0]), [], { gap: true }), ...perRow[s]]
          : [];
        target.cell = { ...target.cell, vAlign: "top" };
      }
    });
  });

  const rows = t.rows.map((row, r) => rowAtom(row, laid[r], heights[r], left));
  let headerCount = 0;
  while (headerCount < rows.length - 1 && t.rows[headerCount].header) headerCount++;
  const repeat = rows
    .slice(0, headerCount)
    .map((a) => ({ ...a, keepNext: false, ops: withoutMarks(a.ops) }));
  rows.forEach((a, i) => {
    if (i < headerCount || keepRows.has(i)) a.keepNext = true;
    if (i >= headerCount && repeat.length > 0) a.repeat = repeat;
  });
  return rows;
}

function rowAtom(row: Row, cells: LaidCell[], h: number, left: number): Atom {
  const ops: Op[] = [];
  const notes: string[] = [];
  for (const c of cells) {
    const x = left + c.x;
    if (c.cell.shade) ops.push({ op: "rect", x, y: 0, w: c.w, h, color: c.cell.shade });
  }
  for (const c of cells) {
    const x = left + c.x;
    const free = h - c.h;
    let y = c.cell.margin[0];
    if (free > 0 && c.cell.vMerge === "none") {
      if (c.cell.vAlign === "center") y += free / 2;
      else if (c.cell.vAlign === "bottom") y += free;
    }
    for (const a of c.atoms) {
      for (const o of a.ops) ops.push(shift(o, x + c.cell.margin[3], y));
      notes.push(...a.notes);
      y += a.h;
    }
    const b = c.cell.borders;
    if (b.top && !c.skipTop) ops.push(...edge(x, 0, x + c.w, 0, b.top));
    if (b.bottom && !c.skipBottom) ops.push(...edge(x, h, x + c.w, h, b.bottom));
    if (b.left) ops.push(...edge(x, 0, x, h, b.left));
    if (b.right) ops.push(...edge(x + c.w, 0, x + c.w, h, b.right));
  }
  const out = atom(h, ops, { notes });
  if (!row.exact && h > 24) {
    out.split = (max, force) => splitRow(row, cells, h, left, max, force);
    // "do not break the row across pages" holds only while it fits on one
    out.whole = row.cantSplit;
  }
  return out;
}

function splitRow(
  row: Row,
  cells: LaidCell[],
  h: number,
  left: number,
  max: number,
  force = false,
): [Atom, Atom] | null {
  let moved = false;
  let ink = false;
  let firstH = 0;
  let restH = 0;
  const a: LaidCell[] = [];
  const b: LaidCell[] = [];
  for (const c of cells) {
    const pad = c.cell.margin[0] + c.cell.margin[2];
    let used = pad;
    let i = 0;
    let some = !force;
    const head: Atom[] = [];
    while (i < c.atoms.length) {
      const next = c.atoms[i];
      if (used + next.h > max + EPS) {
        if (some || next.split) break;
        if (next.gap) {
          i++; // empty space is the first thing to give up
          continue;
        }
      }
      some = some || !next.gap;
      head.push(next);
      used += next.h;
      i++;
    }
    // a nested table's row or a tall line can be cut as well
    let cut: [Atom, Atom] | null = null;
    if (i < c.atoms.length) cut = c.atoms[i].split?.(max - used) ?? null;
    if (!cut && !some) cut = c.atoms[i]?.split?.(max - used, true) ?? null;
    const tail = c.atoms.slice(i);
    if (cut) {
      head.push(cut[0]);
      tail.splice(0, 1, cut[1]);
      used += cut[0].h;
    }
    while (tail[0]?.gap) tail.shift();
    if (head.some((x) => !x.gap)) ink = true;
    if (tail.length > 0) moved = true;
    const tailH = tail.reduce((s, x) => s + x.h, 0) + pad;
    const top = { ...c.cell, vAlign: "top" as const };
    a.push({ ...c, cell: top, atoms: head, h: used });
    b.push({ ...c, cell: top, atoms: tail, h: tailH, skipTop: c.skipTop });
    firstH = Math.max(firstH, used);
    restH = Math.max(restH, tailH);
  }
  if (!moved || !ink || (firstH > max + EPS && !force)) return null;
  const restRow: Row = { ...row, height: 0 };
  const needed = Math.max(restH, Math.min(row.height, h) - max > 24 ? h - max : 0);
  return [rowAtom(row, a, Math.max(max, firstH), left), rowAtom(restRow, b, needed, left)];
}

/* ------------------------------------------------------------------ pages */

const NOTE_GAP = 6;

interface PageState {
  section: Section;
  ops: Op[];
  back: Op[];
  number: number;
  label: string;
  top: number;
  bottom: number;
  notes: Atom[];
  notesH: number;
  first: boolean;
}

class Flow {
  pages: PageState[] = [];
  private cur: PageState | null = null;
  private col = 0;
  private y = 0;
  private regionTop = 0;
  private regionBottom = 0;
  private maxY = 0;
  /** Nothing can be gained by breaking again: the column starts at the top of the page. */
  private fresh = true;
  /** Nothing is placed in this column yet. */
  private top = true;
  private balanced = false;
  private region: { st: PageState; section: Section; top: number } | null = null;
  /** Page and column breaks so far. */
  breaks = 0;
  private pendingNotes: Atom[] = [];
  private counter = 0;

  constructor(
    private env: Env,
    private sh: Shaper,
    private section: Section,
  ) {}

  private hf(
    kind: "headers" | "footers",
    s: Section,
    first: boolean,
    number: number,
  ): Block[] | undefined {
    const set = s[kind];
    if (first && s.titlePage) return set.first;
    if (this.env.doc.evenOdd && number % 2 === 0) return set.even;
    return set.default;
  }

  private headerAtoms(
    kind: "headers" | "footers",
    s: Section,
    first: boolean,
    number: number,
    label: string,
  ): Atom[] {
    const blocks = this.hf(kind, s, first, number);
    if (!blocks || blocks.length === 0) return [];
    const { env } = this;
    const saved = [env.page, env.pageLabel] as const;
    env.page = number;
    env.pageLabel = label;
    const atoms = stack(env, this.sh, blocks, this.inner(s));
    for (const a of atoms) a.ops = withoutMarks(a.ops);
    env.page = saved[0];
    env.pageLabel = saved[1];
    return atoms;
  }

  private inner(s: Section): number {
    return s.page.widthPt - s.page.marginLeftPt - s.page.marginRightPt;
  }

  newPage(first = false, blank = false): void {
    this.finishNotes();
    if (this.cur) this.closeRegion(this.cur.bottom);
    this.breaks++;
    const s = this.section;
    this.counter = first && s.pageStart !== null ? s.pageStart : this.counter + 1;
    const number = this.counter;
    const label = formatListNumber(number, s.pageFormat);
    const header = this.headerAtoms("headers", s, first, number, label);
    const footer = this.headerAtoms("footers", s, first, number, label);
    const hh = header.reduce((a, b) => a + b.h, 0);
    const fh = footer.reduce((a, b) => a + b.h, 0);
    const { page } = s;
    let top = page.marginTopPt;
    let bottom = page.heightPt - page.marginBottomPt;
    if (hh > 0) top = Math.max(top, s.headerPt + hh);
    if (fh > 0) bottom = Math.min(bottom, page.heightPt - s.footerPt - fh);
    // an oversized header must not eat the page
    if (bottom - top < page.heightPt * 0.2) {
      top = Math.min(top, page.heightPt * 0.4);
      bottom = Math.max(bottom, page.heightPt * 0.6);
    }
    const st: PageState = {
      section: s,
      ops: [],
      back: [],
      number,
      label,
      top,
      bottom,
      notes: [],
      notesH: 0,
      first,
    };
    this.pages.push(st);
    this.cur = st;
    this.drawAtoms(header, page.marginLeftPt, s.headerPt, st);
    this.drawAtoms(footer, page.marginLeftPt, page.heightPt - s.footerPt - fh, st);
    this.env.page = number;
    this.env.pageLabel = label;
    this.col = 0;
    this.y = top;
    this.regionTop = top;
    this.regionBottom = bottom;
    this.maxY = top;
    this.fresh = true;
    this.top = true;
    this.balanced = false;
    this.region = { st, section: s, top };
    if (!blank) {
      const carried = this.pendingNotes;
      this.pendingNotes = [];
      // leave some room for the text as well
      this.addNotes(carried, (bottom - top) * 0.8);
    }
  }

  /** Draws the line between the columns of the region that ends here. */
  private closeRegion(bottom: number): void {
    const { region } = this;
    this.region = null;
    if (!region) return;
    const { cols, colLine, page } = region.section;
    if (!colLine || cols.widths.length < 2 || bottom <= region.top) return;
    let x = page.marginLeftPt;
    for (let i = 0; i + 1 < cols.widths.length; i++) {
      x += cols.widths[i] + cols.gap;
      const at = x - cols.gap / 2;
      region.st.ops.push({
        op: "line",
        x1: at,
        x2: at,
        y1: region.top,
        y2: bottom,
        width: 0.5,
        color: "000000",
        dash: "solid",
      });
    }
  }

  private drawAtoms(atoms: Atom[], x: number, y: number, st: PageState): void {
    let at = y;
    for (const a of atoms) {
      this.commit(a, x, at, st);
      at += a.h;
    }
  }

  private commit(a: Atom, x: number, y: number, st: PageState): void {
    const { page } = st.section;
    for (const raw of a.ops) {
      const o = shift(raw, x, y);
      if (o.op !== "abs") {
        st.ops.push(o);
        continue;
      }
      const b = o.box;
      const ml = page.marginLeftPt;
      const mw = page.widthPt - ml - page.marginRightPt;
      const areaH: Record<string, [number, number]> = {
        page: [0, page.widthPt],
        margin: [ml, mw],
        leftMargin: [0, ml],
        rightMargin: [page.widthPt - page.marginRightPt, page.marginRightPt],
      };
      const [hx, hw] = Object.hasOwn(areaH, b.hRel) ? areaH[b.hRel] : [o.x, o.colW];
      const px =
        b.hAlign === "center"
          ? hx + (hw - b.w) / 2
          : b.hAlign === "right" || b.hAlign === "outside"
            ? hx + hw - b.w
            : b.hAlign
              ? hx
              : hx + b.hPos;
      const mt = page.marginTopPt;
      const mh = page.heightPt - mt - page.marginBottomPt;
      const areaV: Record<string, [number, number]> = {
        page: [0, page.heightPt],
        margin: [mt, mh],
        topMargin: [0, mt],
        bottomMargin: [page.heightPt - page.marginBottomPt, page.marginBottomPt],
      };
      const [vy, vh] = Object.hasOwn(areaV, b.vRel) ? areaV[b.vRel] : [o.y, 0];
      const py =
        b.vAlign === "center"
          ? vy + (vh - b.h) / 2
          : b.vAlign === "bottom" || b.vAlign === "outside"
            ? vy + vh - b.h
            : b.vAlign
              ? vy
              : vy + b.vPos;
      const target = b.behind ? st.back : st.ops;
      for (const inner of o.ops) target.push(shift(inner, px, py));
    }
  }

  private colX(): number {
    const { widths, gap } = this.section.cols;
    let x = this.section.page.marginLeftPt;
    for (let i = 0; i < this.col; i++) x += widths[i] + gap;
    return x;
  }

  get width(): number {
    return this.section.cols.widths[this.col] ?? this.inner(this.section);
  }

  private limit(): number {
    const page = (this.cur?.bottom ?? 0) - (this.cur?.notesH ?? 0);
    // the last of the evened-out columns takes what the estimate left over
    const last = this.col === this.section.cols.widths.length - 1;
    return this.balanced && last ? page : Math.min(this.regionBottom, page);
  }

  private nextColumn(): void {
    if (this.col + 1 < this.section.cols.widths.length) {
      this.col++;
      this.y = this.regionTop;
      this.fresh = this.regionTop <= (this.cur?.top ?? 0) + EPS;
      this.top = true;
      this.breaks++;
    } else this.newPage();
  }

  startSection(s: Section, first: boolean): void {
    const prev = this.section;
    const same =
      prev.page.widthPt === s.page.widthPt && prev.page.heightPt === s.page.heightPt && !first;
    this.section = s;
    if (this.cur) this.closeRegion(this.maxY);
    if (s.type === "continuous" && same && this.cur) {
      this.col = 0;
      this.balanced = false;
      this.top = false;
      this.region = { st: this.cur, section: s, top: this.maxY };
      this.regionTop = this.maxY;
      this.y = this.maxY;
      this.regionBottom = this.cur.bottom;
      this.fresh = this.maxY <= this.cur.top + EPS;
      this.cur.section = this.cur.first && this.fresh ? s : this.cur.section;
      return;
    }
    if (!first && (s.type === "oddPage" || s.type === "evenPage")) {
      const next = s.pageStart ?? this.counter + 1;
      const wantOdd = s.type === "oddPage";
      if ((next % 2 === 1) !== wantOdd) this.newPage(false, true);
    }
    this.newPage(true);
    this.atStart = true;
  }

  private noteAtoms(ids: string[]): Atom[] {
    const { env } = this;
    const out: Atom[] = [];
    for (const id of ids) {
      if (id[0] !== "f") continue; // endnotes go to the end of the document
      const blocks = env.doc.notes.get(id);
      if (!blocks) continue;
      env.note = env.doc.noteLabels.get(id) ?? "";
      out.push(...stack(env, this.sh, blocks, this.inner(this.section)));
      env.note = "";
    }
    return out;
  }

  /** Adds footnotes under the text placed so far; what does not fit waits for the next page. */
  private addNotes(atoms: Atom[], most = Number.POSITIVE_INFINITY): void {
    const st = this.cur;
    if (!st || atoms.length === 0) return;
    const room = Math.min(most, st.bottom - this.maxY);
    for (const a of atoms) {
      const sep = st.notes.length === 0 ? NOTE_GAP * 2 : 0;
      const forced = st.notes.length === 0 && this.maxY <= st.top + EPS;
      const fits = st.notesH + sep + a.h <= room + EPS;
      if (this.pendingNotes.length > 0 || (!fits && !forced)) {
        this.pendingNotes.push(a);
        continue;
      }
      st.notes.push(a);
      st.notesH += sep + a.h;
    }
  }

  private finishNotes(): void {
    const st = this.cur;
    if (!st || st.notes.length === 0) return;
    const x = st.section.page.marginLeftPt;
    const room = st.bottom - st.top;
    // notes longer than the page continue on the next one
    let h = st.notesH;
    while (h > room && st.notes.length > 1) {
      const last = st.notes.pop() as Atom;
      this.pendingNotes.unshift(last);
      h -= last.h;
    }
    const top = st.bottom - h;
    st.ops.push({
      op: "line",
      x1: x,
      y1: top + NOTE_GAP,
      x2: x + Math.min(144, this.inner(st.section)),
      y2: top + NOTE_GAP,
      width: 0.5,
      color: "000000",
      dash: "solid",
    });
    this.drawAtoms(st.notes, x, top + NOTE_GAP * 2, st);
    st.notes = [];
  }

  /** Puts strips that must stay together on the page, breaking before them when they do not fit. */
  placeGroup(group: Atom[]): void {
    const column = this.regionBottom - this.regionTop;
    let need = 0;
    let hang = 0;
    for (const a of group) {
      if (a.need) hang = Math.max(hang, need + a.need);
      need += a.h;
    }
    if (hang <= column) need = Math.max(need, hang);
    const notes = this.noteAtoms(group.flatMap((a) => a.notes));
    const sep = notes.length > 0 && (this.cur?.notes.length ?? 0) === 0 ? NOTE_GAP * 2 : 0;
    const all = notes.reduce((s, a) => s + a.h, sep);
    // a long note starts here and goes on on the next page
    const notesH = all > column * 0.4 && notes.length > 1 ? sep + notes[0].h : all;
    const fits = need + notesH <= this.limit() - this.y + EPS;
    const breakable = group.length === 1 && group[0].split !== undefined;
    if (!fits && !this.fresh && need + notesH <= column + EPS && !breakable) this.nextColumn();
    else if (!fits && !breakable && group.length > 1) {
      // too tall to keep together: place strip by strip
      for (const a of group) this.placeGroup([a]);
      return;
    }
    if (breakable && !fits) {
      this.placeSplit(group[0], notesH);
      this.addNotes(notes);
      return;
    }
    // a column that starts low on the page may have no room either: go on to one that has
    while (!this.fresh && this.limit() - this.y < need + notesH - EPS) this.nextColumn();
    if (!this.headerDone.has(group[0])) this.leadIn(group[0].repeat);
    if (breakable && this.limit() - this.y < need + notesH - EPS) {
      this.placeSplit(group[0], notesH);
      this.addNotes(notes);
      return;
    }
    for (const a of group) this.put(a);
    this.addNotes(notes);
  }

  private placeSplit(a: Atom, notesH: number): void {
    let rest: Atom | null = a;
    for (let guard = 0; rest && guard < 20_000; guard++) {
      const room = this.limit() - notesH - this.y;
      if (rest.h <= room + EPS) {
        this.put(rest);
        return;
      }
      // a couple of lines at the bottom of the page are worth keeping there, less is not
      const cut: [Atom, Atom] | null | undefined =
        this.fresh || (room > 30 && !rest.whole)
          ? (rest.split?.(room) ?? (this.fresh ? rest.split?.(room, true) : null))
          : null;
      if (cut) {
        this.put(cut[0]);
        const repeat: Atom[] | undefined = rest.repeat;
        rest = cut[1];
        if (repeat) rest.repeat = repeat;
        this.breakColumn(repeat);
        continue;
      }
      if (this.fresh) {
        this.put(rest); // cannot be cut: let it run off the page rather than loop
        return;
      }
      this.breakColumn(rest.repeat);
    }
  }

  private breakColumn(repeat?: Atom[]): void {
    this.nextColumn();
    this.leadIn(repeat);
  }

  /** Header rows of a table that goes on at the top of a column; not when they would fill it. */
  private leadIn(repeat?: Atom[]): void {
    if (!repeat || !this.cur || !this.top || this.y > this.regionTop + EPS) return;
    const h = repeat.reduce((s, a) => s + a.h, 0);
    if (h > (this.limit() - this.regionTop) * 0.5) return;
    for (const r of repeat) {
      this.commit(r, this.colX(), this.y, this.cur);
      this.y += r.h;
    }
    this.maxY = Math.max(this.maxY, this.y);
    this.top = false;
  }

  private put(a: Atom): void {
    if (!this.cur) return;
    if (!this.headerDone.has(a)) this.leadIn(a.repeat);
    this.commit(a, this.colX(), this.y, this.cur);
    a.placedAt = this.breaks;
    this.y += a.h;
    this.maxY = Math.max(this.maxY, this.y);
    if (a.h > 0.5) {
      this.fresh = false;
      this.top = false;
    }
  }

  /** First body rows of tables: their header rows are right above them. */
  headerDone = new WeakSet<Atom>();

  gap(h: number): void {
    // space before a paragraph is dropped at the top of a page the text flowed onto
    if (this.top && !this.atStart) return;
    if (this.y + h > this.limit()) {
      this.y = this.limit();
      return;
    }
    this.y += h;
    this.maxY = Math.max(this.maxY, this.y);
  }

  atStart = true;

  hardBreak(kind: "page" | "column"): void {
    if (kind === "column") this.nextColumn();
    else this.newPage();
    this.atStart = true;
  }

  isFresh(): boolean {
    return this.fresh;
  }

  /** Evens out the columns of a section that a continuous break ends. */
  balance(atoms: Atom[]): void {
    const n = this.section.cols.widths.length;
    const total = atoms.reduce((s, a) => s + a.h, 0);
    const room = this.limit() - this.regionTop;
    if (n < 2 || total > room * n || atoms.some((a) => a.breakAfter || a.breakBefore)) return;
    // what the flow keeps together stays together here as well
    const groups: Array<{ h: number; gap: boolean }> = [];
    let open = false;
    for (const a of atoms) {
      if (open) groups[groups.length - 1].h += a.h;
      else groups.push({ h: a.h, gap: a.gap });
      open = a.gap ? open : a.keepNext;
    }
    let h = total / n;
    for (; h < room; h += 2) {
      let used = 0;
      let cols = 1;
      for (const g of groups) {
        if (g.gap) {
          if (used > 0) used = Math.min(h, used + g.h);
          continue;
        }
        if (used + g.h > h + EPS && used > 0) {
          cols++;
          used = 0;
        }
        used += g.h;
      }
      if (cols <= n) break;
    }
    this.regionBottom = Math.min(this.regionBottom, this.regionTop + h + 1);
    this.balanced = true;
  }

  finish(): LaidPage[] {
    this.closeRegion(this.maxY);
    this.finishNotes();
    while (this.pendingNotes.length > 0) {
      this.newPage();
      this.finishNotes();
    }
    return this.pages.map((p) => ({
      width: p.section.page.widthPt,
      height: p.section.page.heightPt,
      ops: [...p.back, ...p.ops],
    }));
  }
}

function flowBlocks(env: Env, sh: Shaper, flow: Flow, blocks: Block[]): void {
  let prev: Para | undefined;
  let after = 0;
  const around: ParaContext = { carry: [], pending: [] };
  let group: Atom[] = [];
  let gapBefore = 0;
  /** First strip of the paragraph whose picture the text flows around. */
  let anchor: Atom | null = null;
  /** The picture stayed on an earlier page or column. */
  const dropCarry = () => {
    if (anchor?.placedAt !== undefined && anchor.placedAt !== flow.breaks) around.carry = [];
  };
  const release = () => {
    if (group.length === 0) return;
    // the gap inside a kept group travels with it
    const g = group;
    group = [];
    if (gapBefore > 0) flow.gap(gapBefore);
    gapBefore = 0;
    flow.placeGroup(g);
    flow.atStart = false;
  };
  blocks.forEach((b, i) => {
    const before = b.t === "p" ? b.pp.before : 0;
    const gap = i === 0 ? before : gapBetween(prev, after, b, before);
    dropCarry();
    if (b.t === "p" && b.pp.pageBreakBefore) around.carry = [];
    const fb = blockAtoms(env, sh, b, flow.width, around, prev, blocks[i + 1], gap);
    if (!fb) {
      anchor = null; // the next paragraph brings the drop cap or the floating table
      return;
    }
    if (fb.floats) anchor = fb.atoms[0] ?? null;
    if (b.t === "table" && fb.atoms.length > 0) {
      const body = fb.atoms.find((a) => a.repeat);
      if (body) flow.headerDone.add(body);
    }
    fb.atoms.forEach((a, k) => {
      if (k === 0 && gap > 0) {
        if (group.length > 0) group.push(atom(gap, [], { gap: true, keepNext: true }));
        else gapBefore = gap;
      }
      if (a.breakBefore && !(flow.isFresh() && group.length === 0 && flow.atStart)) {
        release();
        flow.hardBreak("page");
      }
      // a table row with footnotes or a split is its own group
      group.push(a);
      if (!a.keepNext) release();
      if (a.breakAfter) {
        release();
        flow.hardBreak(a.breakAfter);
        around.carry = [];
      }
      if (group.length > 400) release();
    });
    // a paragraph that ends in a page break leaves no space at the top of the next page
    const broke = fb.atoms[fb.atoms.length - 1]?.breakAfter !== undefined;
    after = broke ? 0 : fb.after;
    prev = b.t === "p" ? b : undefined;
  });
  release();
  // the next section starts below a picture that hangs lower than the text
  dropCarry();
  const rest = Math.max(after, carryLeft(around));
  if (rest > 0) flow.gap(rest);
}

/** All strips of a section, for evening out its columns. */
function sectionAtoms(env: Env, sh: Shaper, s: Section): Atom[] {
  return stack(env, sh, s.blocks, s.cols.widths[0]);
}

function run(doc: DocxModel, fonts: FontSource, total: number): { env: Env; pages: LaidPage[] } {
  const env: Env = {
    doc,
    fonts,
    page: 1,
    pageLabel: "1",
    total,
    note: "",
    usesTotal: false,
    depth: 0,
    cjk: documentCjk(doc),
  };
  const sh = new Shaper(fonts);
  const flow = new Flow(env, sh, doc.sections[0]);
  doc.sections.forEach((s, i) => {
    flow.startSection(s, i === 0);
    const next = doc.sections[i + 1];
    if (next?.type === "continuous" && s.cols.widths.length > 1) {
      flow.balance(sectionAtoms(env, sh, s));
    }
    flowBlocks(env, sh, flow, s.blocks);
  });
  if (doc.endnotes.length > 0) {
    for (const id of doc.endnotes) {
      const blocks = doc.notes.get(id);
      if (!blocks) continue;
      env.note = doc.noteLabels.get(id) ?? "";
      flowBlocks(env, sh, flow, blocks);
    }
    env.note = "";
  }
  return { env, pages: flow.finish() };
}

/** Lays the document out. A "page X of Y" field needs the page count, hence the second pass. */
export function layoutDocx(doc: DocxModel, fonts: FontSource): LayoutResult {
  let pass = run(doc, fonts, 1);
  for (let i = 0; i < 2 && pass.env.usesTotal && pass.env.total !== pass.pages.length; i++) {
    pass = run(doc, fonts, pass.pages.length);
  }
  const headings: LayoutResult["headings"] = [];
  const dests: LayoutResult["dests"] = new Map();
  pass.pages.forEach((p, page) => {
    for (const o of p.ops) {
      if (o.op === "heading") headings.push({ level: o.level, text: o.text, page, y: o.y });
      else if (o.op === "dest" && !dests.has(o.name)) dests.set(o.name, { page, y: o.y });
    }
  });
  return { pages: pass.pages, headings, dests };
}
