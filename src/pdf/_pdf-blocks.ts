/**
 * Turns the words, grids and pictures of PDF pages (see _pdf-page.ts) into document blocks:
 * paragraphs that flow again, headings, lists, tables, columns, page headers and footers.
 *
 * Everything here is inference. A PDF stores glyphs at coordinates; where a paragraph ends has
 * to be worked out from the geometry, and the central test is the one a typesetter obeys: a line
 * ended early only if the next word would not have fitted.
 */

import { assignHeadings, numberDepth, unlist } from "./_pdf-headings.js";
import { attachMarks, findNotes, withoutMark } from "./_pdf-notes.js";
import {
  type Box,
  type Grid,
  type GridCell,
  type PageContent,
  type Picture,
  type Row,
  type TextStyle,
  type Word,
  hasRtl,
  median,
} from "./_pdf-page.js";
import { joinTables } from "./_pdf-tables.js";
import { type OutlineItem, type Tag, headingKey } from "./_pdf-tags.js";

export type Run =
  | { t: "text"; text: string; style: TextStyle }
  /** The mark of footnote `note` (an id of `DocumentBlocks.notes`). */
  | { t: "note"; note: number; text: string; style: TextStyle }
  | { t: "tab" }
  | { t: "br" };

export interface ListInfo {
  kind: "bullet" | "number";
  level: number;
  /** The bullet character, or the number's suffix style. */
  marker: string;
  format: "decimal" | "lowerLetter" | "upperLetter" | "bullet";
  /** Text pattern of the number, e.g. "%1." or "(%1)". */
  pattern: string;
  value: number;
}

/** Where a paragraph stood in the PDF. */
export interface Source {
  page: number;
  rows: number;
  /** The look of most of its text. */
  style: TextStyle;
  /** Shares of bold and italic characters. */
  bold: number;
  italic: number;
  chars: number;
  x0: number;
  /** The tag nearly all of its text has in common. */
  tag?: Tag;
}

export interface Paragraph {
  t: "p";
  runs: Run[];
  align: "left" | "center" | "right" | "both";
  /** Points from the left edge of the text area. */
  indent: number;
  /** Points from the right edge of the text area. */
  right: number;
  /** First-line indent relative to `indent`; negative hangs. */
  first: number;
  before: number;
  after: number;
  /** Baseline distance as a multiple of the font's own line height; 0 = single. */
  spacing: number;
  /** 1 to 6; 0 is no heading. */
  heading: number;
  /** The title of the document. */
  title: boolean;
  /** A line at the foot of the page that looks like a note but has no mark in the text. */
  loose: boolean;
  source?: Source;
  list: ListInfo | null;
  tabs: Array<{ pos: number; align: "left" | "right" }>;
  rtl: boolean;
  pageBreak: boolean;
  columnBreak: boolean;
}

export interface TableCell {
  blocks: Block[];
  colSpan: number;
  /** Rows this cell spans; 0 marks a slot covered from above. */
  rowSpan: number;
  shade: string;
  vAlign: "top" | "center" | "bottom";
}

export interface Table {
  t: "table";
  /** Column widths, points. */
  cols: number[];
  rows: Array<{ height: number; cells: TableCell[] }>;
  border: { color: string; width: number } | null;
  indent: number;
  before: number;
  pageBreak: boolean;
  /** Rows at the top that are the head of the table. */
  header: number;
  /** Where the table stood, for joining its parts over a page break. */
  source?: TableSource;
}

export interface TableSource {
  top: number;
  bottom: number;
  x0: number;
  /** Left edges of the columns: of their text when there are no rules. */
  lefts: number[];
  /** Table element of a tagged PDF; 0 without one. */
  tag: number;
  /** Row elements of the first and the last row. */
  firstRow: number;
  lastRow: number;
  /** Height the next row would have needed. */
  line: number;
  /** The first row is set apart from the rest by weight or shade. */
  boldTop: boolean;
}

/** A footnote: its paragraphs hang on a mark in the text. */
export interface Note {
  id: number;
  mark: string;
  page: number;
  /** Page the note ends on, when it runs over. */
  until: number;
  /** Note element of a tagged PDF; 0 without one. */
  tag: number;
  blocks: Paragraph[];
}

export interface ImageBlock {
  t: "image";
  picture: Picture;
  page: number;
  width: number;
  height: number;
  indent: number;
  before: number;
  align: "left" | "center" | "right";
  /** Anchored to the page instead of sitting in the line. */
  float: null | { x: number; y: number; behind: boolean };
  pageBreak: boolean;
  columnBreak: boolean;
}

export interface Columns {
  t: "columns";
  cols: Block[][];
  widths: number[];
  gaps: number[];
  /** Column i + 1 starts by itself because column i runs to the bottom. */
  flows: boolean[];
}

export type Block = Paragraph | Table | ImageBlock | Columns;

export interface PageBlocks {
  index: number;
  width: number;
  height: number;
  blocks: Block[];
  /** The text runs down to the bottom margin, so the next page follows on by itself. */
  full: boolean;
  /** Where the text of a full page starts and ends. */
  textTop: number;
  textEnd: number;
  /** The last PDF page in here: more than `index` when a table swallowed pages. */
  lastIndex: number;
}

export interface RunningLine {
  blocks: Paragraph[];
  /** Distance of the line from the page edge, points. */
  offset: number;
}

export interface DocumentBlocks {
  pages: PageBlocks[];
  body: TextStyle;
  /** Look of Heading 1, 2, … as far as they are used. */
  headings: TextStyle[];
  title: TextStyle | null;
  notes: Note[];
  /** Page indexes with lines that look like notes but have no mark in the text. */
  looseNotes: number[];
  margins: { left: number; right: number; top: number; bottom: number };
  header: RunningLine | null;
  footer: RunningLine | null;
  evenHeader: RunningLine | null;
  evenFooter: RunningLine | null;
  /** The first page has no header or footer of its own. */
  titlePage: boolean;
  /** Number printed on the first page, when the document's own numbering differs. */
  firstNumber: number;
  /** The PDF breaks words at line ends often enough for Word to do the same. */
  hyphenated: boolean;
  /** Characters on the pages, and how many of them went into the Word header and footer. */
  read: number;
  moved: number;
  /** Characters of table heads printed again on the next page, which Word does by itself. */
  repeats: number;
  /** Repeating lines that are in neither the text nor a header, each wording once. */
  dropped: string[];
  /** Page indexes with sideways text in the margin, which is left out. */
  margin: number[];
}

export interface LayoutOptions {
  running: "word" | "text" | "remove";
  dehyphenate: boolean;
  /** Join a paragraph that continues on the next page or in the next column. */
  joinPages: boolean;
  /** Recognised text of scanned pages, keyed by page index. */
  ocr?: Map<number, string>;
  /** The bookmarks of the PDF. */
  outline?: OutlineItem[];
}

/** Placeholder characters for page-number fields inside header and footer text. */
export const FIELD_PAGE = "";
export const FIELD_PAGES = "";

const PLAIN: TextStyle = {
  font: "Arial",
  size: 11,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "",
  link: "",
};

/* ------------------------------------------------------------------ *
 * Styles and runs
 * ------------------------------------------------------------------ */

const styleKey = (s: TextStyle) =>
  [s.font, s.size, s.bold, s.italic, s.color, s.shade, s.underline, s.strike, s.vert, s.link].join(
    "|",
  );

/** Glyphs of one run share their style object, so most comparisons end at the first test. */
export const sameStyle = (a: TextStyle, b: TextStyle) =>
  a === b ||
  (a.font === b.font &&
    a.size === b.size &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.color === b.color &&
    a.shade === b.shade &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.vert === b.vert &&
    a.link === b.link);

function pushText(runs: Run[], text: string, style: TextStyle): void {
  const last = runs[runs.length - 1];
  if (last?.t === "text" && sameStyle(last.style, style)) last.text += text;
  else runs.push({ t: "text", text, style });
}

/** Appends words to `runs`, with spaces between them. */
function pushWords(runs: Run[], words: Word[]): void {
  for (const [i, w] of words.entries()) {
    if (i > 0) {
      const prev = words[i - 1].glyphs;
      const left = prev[prev.length - 1].style;
      const right = w.glyphs[0].style;
      // An underline or link carries over the space only when both sides have it.
      const style = {
        ...left,
        vert: "" as const,
        underline: left.underline && right.underline,
        strike: left.strike && right.strike,
        link: left.link === right.link ? left.link : "",
        shade: left.shade === right.shade ? left.shade : "",
      };
      pushText(runs, " ", style);
    }
    for (const g of w.glyphs) {
      const last = runs[runs.length - 1];
      if (g.note === undefined) pushText(runs, g.c, g.style);
      else if (last?.t === "note" && last.note === g.note) last.text += g.c;
      else runs.push({ t: "note", note: g.note, text: g.c, style: g.style });
    }
  }
}

const rowText = (words: Word[]) => words.map((w) => w.text).join(" ");

/** Characters per style object, scripts left out. */
function styleCounts(words: Word[]): Map<TextStyle, number> {
  const counts = new Map<TextStyle, number>();
  for (const w of words)
    for (const g of w.glyphs)
      if (!g.style.vert) counts.set(g.style, (counts.get(g.style) ?? 0) + g.c.length);
  return counts;
}

function dominant(words: Word[]): TextStyle {
  const counts = new Map<string, { n: number; s: TextStyle }>();
  for (const [style, n] of styleCounts(words)) {
    const key = styleKey({ ...style, underline: false, strike: false, link: "" });
    const e = counts.get(key) ?? { n: 0, s: style };
    e.n += n;
    counts.set(key, e);
  }
  let best: { n: number; s: TextStyle } | null = null;
  for (const e of counts.values()) if (!best || e.n > best.n) best = e;
  return best?.s ?? words[0]?.glyphs[0]?.style ?? PLAIN;
}

const boldShare = (words: Word[]) => {
  let bold = 0;
  let all = 0;
  for (const w of words)
    for (const g of w.glyphs) {
      all += g.c.length;
      if (g.style.bold) bold += g.c.length;
    }
  return all ? bold / all : 0;
};

/* ------------------------------------------------------------------ *
 * Segments
 * ------------------------------------------------------------------ */

/** A stretch of words on one baseline with no wide gap inside. */
export interface Seg extends Box {
  kind: "seg";
  words: Word[];
  y: number;
  size: number;
}

interface Obstacle extends Box {
  kind: "grid" | "picture";
  grid?: Grid;
  gridIndex?: number;
  picture?: Picture;
}

type Item = Seg | Obstacle;

const BULLETS = "•●▪▫■□○◦‣⁃∙·◆❖➢✓✔❑◻►▸";
const BULLET_RE = new RegExp(`^[${BULLETS}]$`);
const DASH_RE = /^[-–—*]$/;
const NUMBER_RE = /^(?:\((\d{1,3})\)|(\d{1,3})([.)]))$/;
const LETTER_RE = /^(?:\(([a-zA-Z])\)|([a-zA-Z])\))$/;

function isMarker(text: string): boolean {
  return BULLET_RE.test(text) || DASH_RE.test(text) || NUMBER_RE.test(text) || LETTER_RE.test(text);
}

function makeSeg(words: Word[], row: Row): Seg {
  const x0 = Math.min(...words.map((w) => w.x0));
  const x1 = Math.max(...words.map((w) => w.x1));
  const y = median(words.map((w) => w.y));
  // The row may hold a heading of the next column: the piece is measured by itself.
  const size = words.length === row.words.length ? row.size : median(words.map((w) => w.size));
  return {
    kind: "seg",
    words,
    x0,
    x1,
    y,
    y0: y - size * 0.8,
    y1: y + size * 0.22,
    size,
  };
}

export function segments(row: Row, words: Word[]): Seg[] {
  const out: Seg[] = [];
  let cur: Word[] = [];
  const rtl = words.some((w) => hasRtl(w.text));
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev) {
      const gap = rtl ? Math.max(prev.x0 - w.x1, w.x0 - prev.x1) : w.x0 - prev.x1;
      const size = Math.max(6, row.size);
      const first = cur.length === 1 && isMarker(prev.text);
      if (gap > (first ? 4.5 : 1.35) * size) {
        out.push(makeSeg(cur, row));
        cur = [];
      }
    }
    cur.push(w);
  }
  if (cur.length) out.push(makeSeg(cur, row));
  return out;
}

/* ------------------------------------------------------------------ *
 * Columns of prose
 * ------------------------------------------------------------------ */

interface Gutter {
  x0: number;
  x1: number;
  items: Item[];
  top: number;
  bottom: number;
}

const heightOf = (b: Box) => b.y1 - b.y0;

/** Looks for a vertical white strip with prose on both sides. */
function findGutter(items: Item[]): Gutter | null {
  const segs = items.filter((i): i is Seg => i.kind === "seg");
  if (segs.length < 8) return null;
  const em = median(segs.map((s) => s.size));
  const byRow = new Map<number, Seg[]>();
  for (const s of segs) {
    const key = Math.round(s.y);
    byRow.set(key, [...(byRow.get(key) ?? []), s]);
  }
  const centres = new Map<number, number>();
  for (const row of byRow.values()) {
    row.sort((a, b) => a.x0 - b.x0);
    for (let i = 1; i < row.length; i++) {
      const c = Math.round((row[i - 1].x1 + row[i].x0) / 2 / 4) * 4;
      centres.set(c, (centres.get(c) ?? 0) + 1);
    }
  }
  // Column starts are candidates too: lines of two columns need not share baselines.
  const starts = new Map<number, number>();
  for (const s of segs) {
    const k = Math.round(s.x0 / 2) * 2;
    starts.set(k, (starts.get(k) ?? 0) + 1);
  }
  const left = Math.min(...segs.map((s) => s.x0));
  for (const [x, n] of starts) {
    if (n < 4 || x <= left + 6 * em) continue;
    centres.set(x - 4, (centres.get(x - 4) ?? 0) + n);
    // Bullets and numbers of a list hang out to the left of the column's text.
    const hang = Math.min(...segs.filter((s) => s.x0 < x && s.x0 > x - 2.5 * em).map((s) => s.x0));
    if (Number.isFinite(hang)) {
      const at = Math.round((hang - 3) / 2) * 2;
      centres.set(at, (centres.get(at) ?? 0) + n);
    }
  }

  let best: (Gutter & { score: number }) | null = null;
  const candidates = [...centres.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
  const ordered = [...items].sort((a, b) => a.y0 - b.y0);
  for (const [cx] of candidates) {
    let band: Item[] = [];
    const close = () => {
      const lefts = band.filter((i) => i.x1 <= cx);
      const rights = band.filter((i) => i.x0 >= cx);
      const ls = lefts.filter((i): i is Seg => i.kind === "seg");
      const rs = rights.filter((i): i is Seg => i.kind === "seg");
      const done = band;
      band = [];
      if (ls.length < 4 || rs.length < 4) return;
      const x0 = Math.max(...lefts.map((i) => i.x1));
      const x1 = Math.min(...rights.map((i) => i.x0));
      if (x1 - x0 < Math.max(7, 0.75 * em)) return;
      const top = Math.max(
        Math.min(...lefts.map((i) => i.y0)),
        Math.min(...rights.map((i) => i.y0)),
      );
      const bottom = Math.min(
        Math.max(...lefts.map((i) => i.y1)),
        Math.max(...rights.map((i) => i.y1)),
      );
      const shared = bottom - top;
      const shorter = Math.min(
        Math.max(...lefts.map((i) => i.y1)) - Math.min(...lefts.map((i) => i.y0)),
        Math.max(...rights.map((i) => i.y1)) - Math.min(...rights.map((i) => i.y0)),
      );
      if (shared < 0.5 * shorter || shared < 4 * em) return;
      if (!prose(ls) || !prose(rs)) {
        // A narrow sidebar of short lines beside a column of prose still reads as columns,
        // as long as its lines do not pair up with the lines opposite.
        const sidebar = prose(ls) || prose(rs);
        const ys = new Set(rs.map((s) => Math.round(s.y)));
        const paired = ls.filter((s) => [-1, 0, 1].some((d) => ys.has(Math.round(s.y) + d))).length;
        const few = Math.min(ls.length, rs.length);
        if (!sidebar || paired > 0.5 * few) return;
      }
      const score = done.reduce((n, i) => n + heightOf(i), 0);
      if (!best || score > best.score)
        best = {
          x0,
          x1,
          items: done,
          top: Math.min(...done.map((i) => i.y0)),
          bottom: Math.max(...done.map((i) => i.y1)),
          score,
        };
    };
    for (const item of ordered) {
      if (item.x0 < cx && item.x1 > cx) close();
      else band.push(item);
    }
    close();
  }
  return best;
}

/** Prose in one column, or in several columns that have yet to be told apart. */
function prose(segs: Seg[]): boolean {
  if (segs.length === 0) return false;
  if (fills(segs)) return true;
  const em = median(segs.map((s) => s.size));
  const starts: number[] = [];
  for (const x of segs.map((s) => s.x0).sort((a, c) => a - c))
    if (starts.length === 0 || x - starts[starts.length - 1] > 8 * em) starts.push(x);
  if (starts.length < 2) return false;
  let good = 0;
  for (const [i, x] of starts.entries()) {
    const part = segs.filter(
      (s) => s.x0 >= x && s.x0 < (starts[i + 1] ?? Number.POSITIVE_INFINITY),
    );
    if (fills(part)) good += part.length;
  }
  return good >= 0.75 * segs.length;
}

/** Flowing text fills its column; table cells and labels do not. */
function fills(segs: Seg[]): boolean {
  const x0 = Math.min(...segs.map((s) => s.x0));
  const x1 = Math.max(...segs.map((s) => s.x1));
  const width = x1 - x0;
  const em = median(segs.map((s) => s.size));
  if (width < 8 * em) return false;
  const fill = segs.reduce((n, s) => n + (s.x1 - s.x0), 0) / (segs.length * width);
  const chars = segs.reduce((n, s) => n + rowText(s.words).length, 0) / segs.length;
  return fill >= 0.62 && chars >= 16;
}

/* ------------------------------------------------------------------ *
 * Flow: segments of one column to blocks
 * ------------------------------------------------------------------ */

interface FlowRow {
  segs: Seg[];
  y: number;
  size: number;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}

type FlowUnit = { k: "row"; row: FlowRow } | { k: "item"; item: Obstacle };

interface FlowContext {
  page: PageContent;
  body: TextStyle;
  headings: TextStyle[];
  options: LayoutOptions;
  /** Words of each grid cell, per grid. */
  gridWords: Map<number, Map<number, Array<{ row: Row; words: Word[] }>>>;
  inCell: boolean;
  /** Words of the document, lower case. */
  vocab: Set<string>;
  /** Words of lines that look like notes but lead nowhere. */
  loose: Set<Word>;
  notes: Note[];
}

function toFlowRows(segs: Seg[]): FlowRow[] {
  const sorted = [...segs].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const rows: FlowRow[] = [];
  for (const s of sorted) {
    const last = rows[rows.length - 1];
    if (last && s.y - last.y <= 0.22 * Math.min(s.size, last.size)) {
      last.segs.push(s);
      last.x0 = Math.min(last.x0, s.x0);
      last.x1 = Math.max(last.x1, s.x1);
      last.top = Math.min(last.top, s.y0);
      last.bottom = Math.max(last.bottom, s.y1);
      last.size = Math.max(last.size, s.size);
    } else {
      rows.push({
        segs: [s],
        y: s.y,
        size: s.size,
        x0: s.x0,
        x1: s.x1,
        top: s.y0,
        bottom: s.y1,
      });
    }
  }
  for (const r of rows) r.segs.sort((a, b) => a.x0 - b.x0);
  return rows;
}

const wordsIn = (row: FlowRow): Word[] => row.segs.flatMap((s) => s.words);

/** The heading element most of a line belongs to, or 0. */
function headingTag(row: FlowRow): number {
  let own = 0;
  let all = 0;
  let block = 0;
  for (const s of row.segs)
    for (const w of s.words) {
      all += w.text.length;
      if (!w.tag?.heading) continue;
      own += w.text.length;
      block = w.tag.block;
    }
  return own > 0.8 * all ? block : 0;
}

/** Column boundaries shared by consecutive rows, or null when they do not form a table. */
function tableRun(rows: FlowRow[], start: number): { end: number; cols: Box[] } | null {
  if (rows[start].segs.length < 2 || headingTag(rows[start])) return null;
  let cols: Array<{ x0: number; x1: number }> = [];
  const merge = (
    base: Array<{ x0: number; x1: number }>,
    row: FlowRow,
  ): Array<{ x0: number; x1: number }> | null => {
    const all = [...base.map((c) => ({ ...c })), ...row.segs.map((s) => ({ x0: s.x0, x1: s.x1 }))];
    all.sort((a, b) => a.x0 - b.x0);
    const out: Array<{ x0: number; x1: number }> = [];
    for (const c of all) {
      const last = out[out.length - 1];
      if (last && c.x0 < last.x1 + 0.4 * row.size) last.x1 = Math.max(last.x1, c.x1);
      else out.push(c);
    }
    // Two pieces of one row in one column means the columns have run together.
    for (const c of out) {
      const inside = row.segs.filter((s) => s.x0 >= c.x0 - 0.1 && s.x1 <= c.x1 + 0.1).length;
      if (inside > 1) return null;
    }
    return out;
  };
  let end = start;
  let multi = 0;
  let lastMulti = start;
  for (let i = start; i < rows.length; i++) {
    const row = rows[i];
    if (i > start) {
      const gap = row.y - rows[i - 1].y;
      if (gap > 2.6 * Math.max(row.size, rows[i - 1].size) || headingTag(row)) break;
      if (row.segs.length === 1) {
        // A single piece continues a cell above it; it must sit inside one column.
        const s = row.segs[0];
        const hits = cols.filter((c) => s.x0 < c.x1 && s.x1 > c.x0);
        if (hits.length !== 1 || gap > 1.45 * row.size) break;
        if (hits[0] === cols[0] && s.x0 <= cols[0].x0 + 1 && isLineStart(rows, i, cols)) break;
        const next = merge(cols, row);
        if (!next || next.length !== cols.length) break;
        cols = next;
        continue;
      }
    }
    const next = merge(cols, row);
    if (!next || next.length < 2) break;
    if (i > start && next.length < Math.max(2, cols.length - 0)) break;
    cols = next;
    multi++;
    lastMulti = i;
    end = i;
  }
  if (multi < 2) return null;
  // Trailing single pieces belong to the last row only when they sit right of the first column.
  let stop = lastMulti;
  for (let i = lastMulti + 1; i < rows.length; i++) {
    const s = rows[i].segs;
    if (s.length !== 1 || s[0].x0 <= cols[0].x1 || s[0].x1 > cols[cols.length - 1].x1 + 1) break;
    if (rows[i].y - rows[i - 1].y > 1.45 * rows[i].size) break;
    stop = i;
  }
  end = stop;
  return { end, cols: cols.map((c) => ({ ...c, y0: 0, y1: 0 })) };
}

/** A single piece in the first column followed by more single pieces: prose, not a table. */
function isLineStart(rows: FlowRow[], i: number, cols: Array<{ x0: number; x1: number }>): boolean {
  const next = rows[i + 1];
  if (!next) return true;
  return next.segs.length === 1 && next.segs[0].x0 < cols[0].x1;
}

export function blankParagraph(): Paragraph {
  return {
    t: "p",
    runs: [],
    align: "left",
    indent: 0,
    right: 0,
    first: 0,
    before: 0,
    after: 0,
    spacing: 0,
    heading: 0,
    title: false,
    loose: false,
    list: null,
    tabs: [],
    rtl: false,
    pageBreak: false,
    columnBreak: false,
  };
}

/** Rows at the top that are the table's head: tagged so, or set apart by weight or shade. */
function headRows(rows: Table["rows"], words: Word[][]): { header: number; boldTop: boolean } {
  let tagged = 0;
  while (
    tagged < words.length - 1 &&
    words[tagged].length > 0 &&
    words[tagged].every((w) => w.tag?.headerCell)
  )
    tagged++;
  const filled = rows[0]?.cells.filter((c) => c.rowSpan > 0 && c.blocks.length > 0).length ?? 0;
  const bold = words.map((w) => (w.length ? boldShare(w) : 1));
  const boldTop =
    rows.length > 1 && filled > 1 && bold[0] > 0.95 && bold.slice(1).some((b) => b < 0.5);
  const shades = rows.slice(0, 2).map((r) => new Set(r.cells.map((c) => c.shade)));
  const shaded =
    rows.length > 1 &&
    filled > 1 &&
    shades[0].size === 1 &&
    !shades[0].has("") &&
    !shades[1].has([...shades[0]][0]);
  let header = tagged || (boldTop || shaded ? 1 : 0);
  // A head cannot end inside a merged cell.
  for (let r = 0; r < header && r < rows.length; r++)
    for (const c of rows[r].cells) header = Math.max(header, r + c.rowSpan);
  return { header: header < rows.length ? header : 0, boldTop: boldTop || shaded };
}

function tableTags(words: Word[][]): { tag: number; firstRow: number; lastRow: number } {
  const all = words.flat();
  const id = all.find((w) => w.tag?.table)?.tag?.table ?? 0;
  const same = id > 0 && all.filter((w) => w.tag?.table === id).length >= 0.8 * all.length;
  const rowOf = (list: Word[] | undefined) => list?.find((w) => w.tag?.row)?.tag?.row ?? 0;
  const lines = words.filter((l) => l.length > 0);
  return {
    tag: same ? id : 0,
    firstRow: rowOf(lines[0]),
    lastRow: rowOf(lines[lines.length - 1]),
  };
}

function tableFromRun(rows: FlowRow[], cols: Box[], L: number, R: number, ctx: FlowContext): Table {
  // Columns meet in the middle of the gaps, and the outer ones get a little room to spare, so
  // that a font with slightly wider letters does not wrap every cell.
  const last = cols.length - 1;
  const bounds: number[] = [Math.max(Math.min(L, cols[0].x0), cols[0].x0 - 6)];
  for (let i = 1; i <= last; i++) bounds.push((cols[i - 1].x1 + cols[i].x0) / 2);
  bounds.push(Math.max(cols[last].x1 + 2, Math.min(R, cols[last].x1 + 12)));
  // A cell's text is measured against its own column, so right-aligned figures stay right.
  const grouped: FlowRow[][] = [];
  for (const row of rows) {
    const startsRow =
      grouped.length === 0 || row.segs.length > 1 || row.segs[0].x0 < cols[0].x1 - 0.5;
    if (startsRow) grouped.push([row]);
    else grouped[grouped.length - 1].push(row);
  }
  const colOf = (s: Seg) => {
    const c = (s.x0 + s.x1) / 2;
    const i = cols.findIndex((b) => c >= b.x0 - 1 && c <= b.x1 + 1);
    return i < 0 ? 0 : i;
  };
  const lines = grouped.map((group) => group.flatMap(wordsIn));
  const body: Table["rows"] = grouped.map((group) => ({
    height: 0,
    cells: cols.map((col, i) => {
      const segs = group.flatMap((r) => r.segs.filter((s) => colOf(s) === i));
      const blocks = segs.length
        ? buildFlow(segs, [], col.x0, col.x1, { ...ctx, inCell: true })
        : [];
      // Paragraphs were measured against the column's own text; move them into the cell.
      for (const b of blocks) {
        if (b.t !== "p") continue;
        if (b.align === "right") b.right = Math.max(0, bounds[i + 1] - col.x1);
        else if (b.align === "center") {
          const shift = (col.x0 + col.x1) / 2 - (bounds[i] + bounds[i + 1]) / 2;
          if (shift > 1) b.indent = 2 * shift;
          else if (shift < -1) b.right = -2 * shift;
        } else b.indent += col.x0 - bounds[i];
      }
      return { blocks, colSpan: 1, rowSpan: 1, shade: "", vAlign: "top" as const };
    }),
  }));
  const { header, boldTop } = headRows(body, lines);
  return {
    t: "table",
    cols: cols.map((_, i) => bounds[i + 1] - bounds[i]),
    rows: body,
    border: null,
    indent: bounds[0] - L,
    before: 0,
    pageBreak: false,
    header,
    source: {
      top: rows[0].top,
      bottom: rows[rows.length - 1].bottom,
      x0: cols[0].x0,
      lefts: cols.map((c) => c.x0),
      ...tableTags(lines),
      line: 1.6 * Math.max(...rows.slice(-3).map((r) => r.size)),
      boldTop,
    },
  };
}

function tableFromGrid(grid: Grid, index: number, L: number, ctx: FlowContext): Table {
  const words = ctx.gridWords.get(index) ?? new Map();
  const cols = grid.xs.slice(1).map((x, i) => x - grid.xs[i]);
  const rows: Table["rows"] = grid.ys
    .slice(1)
    .map((y, i) => ({ height: y - grid.ys[i], cells: [] }));
  const byPos = new Map<string, GridCell>();
  for (const c of grid.cells) byPos.set(`${c.row},${c.col}`, c);
  const owner = new Map<string, GridCell>();
  for (const c of grid.cells)
    for (let r = 0; r < c.rowSpan; r++)
      for (let k = 0; k < c.colSpan; k++) owner.set(`${c.row + r},${c.col + k}`, c);

  const lines: Word[][] = rows.map(() => []);
  for (let r = 0; r < rows.length; r++) {
    let c = 0;
    while (c < cols.length) {
      const own = owner.get(`${r},${c}`);
      if (!own) {
        rows[r].cells.push({ blocks: [], colSpan: 1, rowSpan: 1, shade: "", vAlign: "top" });
        c++;
        continue;
      }
      if (own.row !== r) {
        rows[r].cells.push({
          blocks: [],
          colSpan: own.colSpan,
          rowSpan: 0,
          shade: own.shade,
          vAlign: "top",
        });
        c += own.colSpan;
        continue;
      }
      const list: Array<{ row: Row; words: Word[] }> = words.get(grid.cells.indexOf(own)) ?? [];
      for (const { words: w } of list) lines[r].push(...w);
      const segs = list.flatMap(({ row, words: w }) => segments(row, w));
      const pad = Math.min(5.4, (own.x1 - own.x0) * 0.08);
      const pics = ctx.page.pictures.filter((p) => insideBox(p, own) && !p.behind);
      const blocks = buildFlow(
        segs,
        pics.map((p) => ({ kind: "picture" as const, picture: p, ...boxOf(p) })),
        own.x0 + pad,
        own.x1 - pad,
        { ...ctx, inCell: true },
      );
      const first = blocks[0];
      if (first && first.t !== "columns") first.before = 0;
      const top = Math.min(...segs.map((s) => s.y0));
      const bottom = Math.max(...segs.map((s) => s.y1));
      const above = top - own.y0;
      const below = own.y1 - bottom;
      let vAlign: TableCell["vAlign"] = "top";
      if (segs.length && above > 2.4 && Math.abs(above - below) < 0.35 * (above + below))
        vAlign = "center";
      else if (segs.length && above > 3 * Math.max(2, below) && above > 8) vAlign = "bottom";
      rows[r].cells.push({
        blocks,
        colSpan: own.colSpan,
        rowSpan: own.rowSpan,
        shade: own.shade,
        vAlign,
      });
      c += own.colSpan;
    }
  }
  const found = headRows(rows, lines);
  const { boldTop } = found;
  // A table ruled across only knows its head from the rule under it.
  const header = grid.open && grid.open < rows.length ? grid.open : found.header;
  return {
    t: "table",
    cols,
    rows,
    border: grid.open === undefined ? { color: grid.color, width: grid.width } : null,
    indent: grid.x0 - L,
    before: 0,
    pageBreak: false,
    header,
    source: {
      top: grid.y0,
      bottom: grid.y1,
      x0: grid.x0,
      lefts: grid.xs.slice(0, -1),
      ...tableTags(lines),
      line: Math.min(60, Math.max(...rows.slice(-3).map((r) => r.height))),
      boldTop,
    },
  };
}

const boxOf = (b: Box): Box => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });

const insideBox = (a: Box, b: Box) => {
  const cx = (a.x0 + a.x1) / 2;
  const cy = (a.y0 + a.y1) / 2;
  return cx > b.x0 && cx < b.x1 && cy > b.y0 && cy < b.y1;
};

interface Draft {
  rows: FlowRow[];
  list: ListInfo | null;
  /** Words of the first row without the list marker. */
  firstWords: Word[] | null;
  textX: number;
  mono: boolean;
  /** Right edge the lines reach. */
  right: number;
}

/** Recognises "• item", "1. item", "a) item" at the start of a row. */
function listStart(row: FlowRow, next: FlowRow | undefined, L: number): Draft["list"] | null {
  const words = row.segs[0].words;
  if (words.length < 2 && row.segs.length < 2) return null;
  const marker = words[0].text;
  const rest = words[1] ?? row.segs[1]?.words[0];
  if (!rest || hasRtl(marker)) return null;
  const gap = rest.x0 - words[0].x1;
  const level = Math.max(0, Math.min(8, Math.round((words[0].x0 - L) / 18)));
  if (BULLET_RE.test(marker) || (marker === "o" && words[0].glyphs[0].mono && gap > 3))
    return { kind: "bullet", level, marker, format: "bullet", pattern: marker, value: 0 };
  if (DASH_RE.test(marker)) {
    // A lone dash can open a line of dialogue; a list item is indented or hangs.
    const hangs = next !== undefined && Math.abs(next.x0 - rest.x0) < 2.5;
    if (words[0].x0 - L > 5 || hangs || gap > 0.5 * row.size)
      return { kind: "bullet", level, marker, format: "bullet", pattern: marker, value: 0 };
    return null;
  }
  const num = marker.match(NUMBER_RE);
  if (num) {
    const value = Number(num[1] ?? num[2]);
    const pattern = num[1] !== undefined ? "(%1)" : `%1${num[3]}`;
    return { kind: "number", level, marker, format: "decimal", pattern, value };
  }
  const letter = marker.match(LETTER_RE);
  if (letter) {
    const ch = letter[1] ?? letter[2];
    const lower = ch >= "a";
    return {
      kind: "number",
      level,
      marker,
      format: lower ? "lowerLetter" : "upperLetter",
      pattern: letter[1] !== undefined ? "(%1)" : "%1)",
      value: ch.toLowerCase().charCodeAt(0) - 96,
    };
  }
  return null;
}

/** Blocks for one column of text between x = L and x = R. */
export function buildFlow(
  segs: Seg[],
  obstacles: Obstacle[],
  L: number,
  R: number,
  ctx: FlowContext,
): Block[] {
  const rows = toFlowRows(segs);
  const units: FlowUnit[] = [
    ...rows.map((row): FlowUnit => ({ k: "row", row })),
    ...obstacles.map((item): FlowUnit => ({ k: "item", item })),
  ];
  const topOf = (u: FlowUnit) => (u.k === "row" ? u.row.top : u.item.y0);
  units.sort((a, b) => topOf(a) - topOf(b));

  // Usual distance between baselines of neighbouring lines of the same size.
  const steps: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1];
    const b = rows[i];
    const dy = b.y - a.y;
    if (Math.abs(a.size - b.size) < 0.6 && dy > 0.8 * b.size && dy < 2.7 * b.size)
      steps.push(dy / b.size);
  }
  const usualStep = steps.length ? median(steps) : 1.2;
  const maxStep = Math.max(1.5, Math.min(2.6, usualStep * 1.12));

  const blocks: Block[] = [];
  let bottom = Number.NaN;
  let lastBaseline = Number.NaN;

  const spaceBefore = (firstBaseline: number, lineHeight: number) => {
    const ref = Number.isNaN(lastBaseline) ? bottom : lastBaseline;
    if (Number.isNaN(ref)) return 0;
    const own = Number.isNaN(lastBaseline) ? 0.8 * lineHeight : lineHeight;
    const gap = firstBaseline - ref - own;
    // Big gaps give a little back: Word's lines run slightly taller than the PDF's, and a page
    // that is full to the last point would spill onto the next one.
    if (gap > 40) return Math.min(400, 40 + (gap - 40) * 0.85);
    return gap > 1 ? gap : 0;
  };

  // A table has no space of its own in Word: the paragraph above it carries the gap.
  const pushTable = (table: Table) => {
    const last = blocks[blocks.length - 1];
    if (last?.t === "p") last.after = table.before;
    blocks.push(table);
  };

  let run: FlowRow[] = [];
  const flushRun = () => {
    if (run.length === 0) return;
    const drafts = paragraphsOf(run, L, R, maxStep, ctx);
    for (const d of drafts) {
      const size = median(d.rows.map((r) => r.size));
      const leading =
        d.rows.length > 1
          ? (d.rows[d.rows.length - 1].y - d.rows[0].y) / (d.rows.length - 1)
          : 1.17 * size;
      const p = finishParagraph(d, L, R, leading, ctx);
      p.before = spaceBefore(d.rows[0].y, Math.max(leading, 1.1 * size));
      blocks.push(p);
      lastBaseline = d.rows[d.rows.length - 1].y;
      bottom = d.rows[d.rows.length - 1].bottom;
    }
    run = [];
  };

  for (let u = 0; u < units.length; u++) {
    const unit = units[u];
    if (unit.k === "row") {
      const ahead: FlowRow[] = [];
      for (let k = u; k < units.length; k++) {
        const x = units[k];
        if (x.k !== "row") break;
        ahead.push(x.row);
      }
      const found = ctx.inCell ? null : tableRun(ahead, 0);
      if (found) {
        flushRun();
        const used = ahead.slice(0, found.end + 1);
        const table = tableFromRun(used, found.cols, L, R, ctx);
        table.before = spaceBefore(used[0].y, 1.2 * used[0].size);
        pushTable(table);
        lastBaseline = used[used.length - 1].y;
        bottom = used[used.length - 1].bottom;
        u += used.length - 1;
        continue;
      }
      run.push(unit.row);
      continue;
    }
    flushRun();
    const item = unit.item;
    if (item.kind === "grid" && item.grid) {
      const table = tableFromGrid(item.grid, item.gridIndex ?? 0, L, ctx);
      table.before = Number.isNaN(bottom) ? 0 : Math.max(0, Math.min(220, item.y0 - bottom - 2));
      pushTable(table);
    } else if (item.picture) {
      const p = item.picture;
      const turned = Math.abs(p.rotate) === 90;
      const w = p.x1 - p.x0;
      const h = p.y1 - p.y0;
      const mid = Math.abs((p.x0 + p.x1) / 2 - (L + R) / 2) < 0.04 * (R - L) + 3;
      const wide = w > 0.92 * (R - L);
      blocks.push({
        t: "image",
        picture: p,
        page: ctx.page.index,
        width: turned ? h : w,
        height: turned ? w : h,
        indent: mid || wide ? 0 : Math.max(0, p.x0 - L),
        before: Number.isNaN(bottom) ? 0 : Math.max(0, Math.min(220, p.y0 - bottom)),
        align: mid ? "center" : "left",
        float: null,
        pageBreak: false,
        columnBreak: false,
      });
    }
    bottom = item.y1;
    lastBaseline = Number.NaN;
  }
  flushRun();
  return blocks;
}

/** Raised or lowered characters push a line away from its neighbours. */
const hasScript = (row: FlowRow) =>
  row.segs.some((s) => s.words.some((w) => w.glyphs.some((g) => g.style.vert !== "")));

function centred(row: FlowRow, L: number, R: number): boolean {
  const l = row.x0 - L;
  const r = R - row.x1;
  return l > 0.8 * row.size && r > 0.8 * row.size && Math.abs(l - r) < Math.max(3, 0.02 * (R - L));
}

/** Splits consecutive rows into paragraphs. */
function paragraphsOf(
  rows: FlowRow[],
  L: number,
  R: number,
  maxStep: number,
  ctx: FlowContext,
): Draft[] {
  const drafts: Draft[] = [];
  const styles = rows.map((r) => dominant(wordsIn(r)));
  const bold = rows.map((r) => boldShare(wordsIn(r)));
  const mono = rows.map((r) => {
    const gl = wordsIn(r).flatMap((w) => w.glyphs);
    return gl.filter((g) => g.mono).length > 0.8 * gl.length;
  });

  // The right edge lines really reach: narrower than R inside an indented block.
  const rights: number[] = rows.map(() => R);
  for (let i = 0; i < rows.length; ) {
    let j = i + 1;
    while (
      j < rows.length &&
      rows[j].segs.length === 1 &&
      rows[j].y - rows[j - 1].y <= maxStep * rows[j].size &&
      Math.abs(rows[j].size - rows[i].size) < 0.12 * rows[i].size
    )
      j++;
    const block = rows.slice(i, j);
    if (block.length >= 4) {
      const edge = Math.max(...block.map((r) => r.x1));
      const near = block.filter(
        (r) => edge - r.x1 < 0.13 * (edge - Math.min(...block.map((b) => b.x0))),
      );
      if (near.length >= 0.6 * (block.length - 1) && edge < R - 4)
        for (let k = i; k < j; k++) rights[k] = edge;
    }
    i = j;
  }

  let cur: Draft | null = null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prev = cur ? rows[i - 1] : undefined;
    let list = listStart(row, rows[i + 1], L);
    // "(1)" at the start of a line in the middle of a running sentence is no list item: the
    // line above is full, ends without a stop, and the line starts where the lines above do.
    if (list?.kind === "number" && cur && !cur.list && prev && row.segs.length === 1) {
      const tail = rowText(wordsIn(prev)).trimEnd();
      const marker = row.segs[0].words[0];
      const room = Math.min(rights[i - 1], R) - prev.x1;
      const next = rows[i + 1];
      const hangs = next !== undefined && next.segs.length === 1 && Math.abs(next.x0 - row.x0) > 3;
      // The next number further down at the same place makes it a list after all.
      const value = list.value;
      const goesOn = rows.slice(i + 1, i + 30).some((r) => {
        const m = r.segs[0]?.words[0]?.text.match(NUMBER_RE);
        return m != null && Number(m[1] ?? m[2]) === value + 1 && Math.abs(r.x0 - row.x0) < 3;
      });
      if (
        !goesOn &&
        !/[.:;!?]$/.test(tail) &&
        room < marker.x1 - marker.x0 + 0.2 * row.size &&
        Math.abs(row.x0 - prev.x0) < 3 &&
        !hangs
      )
        list = null;
    }
    let joins = false;
    // One heading element is one paragraph, and no other text is part of it.
    const own = headingTag(row);
    const above = prev ? headingTag(prev) : 0;
    if (cur && prev && (own || above)) {
      const dy = row.y - prev.y;
      joins =
        own === above &&
        dy > 0 &&
        dy < 2.2 * Math.max(row.size, prev.size) &&
        Math.abs(row.size - prev.size) < 0.25 * row.size;
    } else if (cur && prev && !list && row.segs.length === 1 && prev.segs.length === 1) {
      const dy = row.y - prev.y;
      const size = Math.max(row.size, prev.size);
      const sameSize = Math.abs(row.size - prev.size) <= 0.12 * size;
      const boldBreak =
        (bold[i - 1] > 0.95 && boldShare(row.segs[0].words.slice(0, 1)) < 0.5) ||
        (bold[i] > 0.95 && bold[i - 1] < 0.05);
      const lead =
        cur.rows.length > 1
          ? Math.abs(dy - (prev.y - cur.rows[cur.rows.length - 2].y)) <
            (hasScript(row) || hasScript(prev) ? 0.55 : 0.32) * size
          : dy <= maxStep * size;
      const right = Math.min(rights[i - 1], R);
      const nextWord = row.segs[0].words[0];
      const need =
        (hasRtl(nextWord.text) ? nextWord.x1 - nextWord.x0 : nextWord.x1 - nextWord.x0) +
        0.2 * size;
      const bothCentred =
        centred(row, L, R) && centred(prev, L, R) && Math.abs(row.x0 - prev.x0) > 1.5;
      const rtl = hasRtl(rowText(wordsIn(row)));
      const room = bothCentred
        ? R - L - (prev.x1 - prev.x0)
        : rtl
          ? Math.max(prev.x0 - L, right - prev.x1)
          : right - prev.x1;
      const tail = prev.segs[0].words[prev.segs[0].words.length - 1].text;
      const slack = ctx.page.recognized ? 0.35 * size : 0;
      const full =
        room < need + 0.5 + slack || (HYPHEN_END.test(tail) && LOWER_START.test(nextWord.text));
      const left = cur.rows.length > 1 ? cur.rows[cur.rows.length - 1].x0 : Number.NaN;
      let aligned: boolean;
      if (bothCentred) aligned = true;
      else if (rtl) aligned = Math.abs(row.x1 - prev.x1) < 4 * size;
      else if (cur.list)
        aligned =
          Math.abs(row.x0 - cur.textX) < 3.5 ||
          (cur.rows.length > 1 && Math.abs(row.x0 - left) < 3);
      else if (!Number.isNaN(left)) aligned = Math.abs(row.x0 - left) < 3;
      else {
        const shift = row.x0 - prev.x0;
        const after = rows[i + 1];
        // One line so far: the second may go back to the margin (first-line indent) or hang.
        const hangs =
          after !== undefined &&
          after.segs.length === 1 &&
          Math.abs(after.x0 - row.x0) < 2.5 &&
          Math.abs(after.y - row.y - dy) < 0.2 * size;
        aligned =
          Math.abs(shift) < 3 || (shift < 0 && shift > -6 * size) || (shift < 6 * size && hangs);
      }
      const code = mono[i] && mono[i - 1];
      // A bold lead-in that fills the first line of a list item goes on in the next line.
      const runIn = boldBreak && cur.list !== null && cur.rows.length === 1 && full;
      joins = sameSize && (!boldBreak || runIn) && lead && dy > 0 && (code || (full && aligned));
      // A heading set on two lines: same large size, tight leading.
      const big = ctx.headings.some((h) => Math.abs(h.size - styles[i].size) < 0.6);
      if (!joins && big && !ctx.inCell && sameSize && !boldBreak && dy > 0 && dy < 1.4 * size) {
        const centre = Math.abs(row.x0 + row.x1 - prev.x0 - prev.x1) < 6;
        const flush = Math.abs(row.x0 - prev.x0) < 3;
        // Two bold lines set tight, or a small letter on the next line: broken by hand.
        const text = rowText(wordsIn(row));
        const heavy = bold[i] > 0.95 && bold[i - 1] > 0.95;
        const tight =
          dy <= 1.3 * size &&
          cur.rows.length < 3 &&
          numberDepth(text) === 0 &&
          (heavy || LOWER_START.test(text));
        joins = bothCentred || ((centre || flush) && (full || tight));
      }
    }
    if (joins && cur) {
      cur.rows.push(row);
      continue;
    }
    const words = row.segs[0].words;
    const rest = words[1] ?? row.segs[1]?.words[0];
    cur = {
      rows: [row],
      list,
      firstWords: list ? words.slice(1) : null,
      textX: list && rest ? rest.x0 : row.x0,
      mono: mono[i],
      right: rights[i],
    };
    drafts.push(cur);
  }
  return drafts;
}

/** Single line spacing as a multiple of the font size, per font. */
const LINE_HEIGHTS: Record<string, number> = {
  Arial: 1.15,
  "Times New Roman": 1.15,
  "Courier New": 1.133,
  Calibri: 1.22,
  Cambria: 1.172,
  Georgia: 1.136,
  Verdana: 1.215,
  Tahoma: 1.207,
  Garamond: 1.125,
  "Segoe UI": 1.33,
};

const lineHeight = (font: string) => LINE_HEIGHTS[font] ?? 1.18;

const HYPHEN_END = /[A-Za-zÀ-ɏЀ-ӿ][-‐­]$/;
const LOWER_START = /^[a-zß-öø-ÿа-џ]/;

const bare = (s: string) => s.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");

/** "high-" + "level" stays hyphenated when the document writes "high-level" elsewhere. */
function isCompound(tail: string, head: string, vocab: Set<string>): boolean {
  const a = bare(tail);
  const b = bare(head);
  if (vocab.has(a + b)) return false;
  if (vocab.has(`${a}-${b}`)) return true;
  // Two whole words of the document that are never written as one: "sequence-aligned".
  return a.length > 3 && b.length > 3 && vocab.has(a) && vocab.has(b);
}

/**
 * A web address broken at the end of a line goes on in the next one without a space, and a
 * hyphen in it is part of it: typesetters break addresses, they do not hyphenate them.
 */
function urlBreak(tail: string, head: string): boolean {
  if (!/^(?:\(?[a-z][a-z+.-]*:\/\/|www\.)\S+$/i.test(tail)) return false;
  if (tail.endsWith("-")) return true;
  if (!tail.endsWith("/")) return false;
  // After a slash only what looks like more of the address: a path ("fy2025/report.pdf"), a
  // query, or a file name ("report.pdf"); not a word of the sentence ("U.S.", "e.g.,",
  // "non-profit", "2026-27").
  if (/^\p{L}{1,4}\/\p{L}{1,4}[.,;:]?$/u.test(head)) return false; // "and/or"
  return (
    /^[\w~%.-]*[\w~%-][/?#=&]\S*$/.test(head) || /^[\w~%-]{2,}\.[a-z0-9]{1,5}[.,;)]?$/.test(head)
  );
}

function trimHyphen(runs: Run[]): void {
  const last = runs[runs.length - 1];
  if (last?.t !== "text") return;
  last.text = last.text.slice(0, -1);
  if (last.text === "") runs.pop();
}

function sourceOf(d: Draft, words: Word[], style: TextStyle, page: number): Source {
  const blocks = new Map<number, { n: number; tag: Tag }>();
  let chars = 0;
  let italic = 0;
  for (const w of words) {
    chars += w.text.length;
    for (const g of w.glyphs) if (g.style.italic) italic += g.c.length;
    if (!w.tag) continue;
    const b = blocks.get(w.tag.block) ?? { n: 0, tag: w.tag };
    b.n += w.text.length;
    blocks.set(w.tag.block, b);
  }
  const tag = [...blocks.values()].find((b) => b.n >= 0.8 * chars)?.tag;
  return {
    page,
    rows: d.rows.length,
    style,
    bold: boldShare(words),
    italic: chars ? italic / chars : 0,
    chars,
    x0: Math.min(...d.rows.map((r) => r.x0)),
    tag,
  };
}

function finishParagraph(
  d: Draft,
  L: number,
  R: number,
  leading: number,
  ctx: FlowContext,
): Paragraph {
  const p = blankParagraph();
  const size = median(d.rows.map((r) => r.size));
  const all = d.rows.flatMap(wordsIn);
  const text = rowText(all);
  const style = dominant(all);
  p.rtl = hasRtl(text) && all.filter((w) => hasRtl(w.text)).length * 2 >= all.length;

  // Heading?
  if (!ctx.inCell && text.length <= 220 && d.rows.length <= 4) {
    const level = ctx.headings.findIndex(
      (h) =>
        Math.abs(h.size - style.size) < 0.6 && (h.bold === style.bold || h.size !== ctx.body.size),
    );
    if (level >= 0 && /[\p{L}\p{N}]/u.test(text)) p.heading = level + 1;
  }
  p.loose = ctx.loose.has(all[0]);
  if (!ctx.inCell) p.source = sourceOf(d, all, style, ctx.page.index);
  const list = p.heading ? null : d.list;
  p.list = list;

  // Code keeps its line breaks and its indentation.
  if (d.mono && d.rows.length > 1) {
    const charW = median(all.flatMap((w) => w.glyphs.map((g) => g.w))) || size * 0.6;
    const base = Math.min(...d.rows.map((r) => r.x0));
    for (const [i, row] of d.rows.entries()) {
      if (i > 0) p.runs.push({ t: "br" });
      const pad = Math.max(0, Math.round((row.x0 - base) / charW));
      if (pad > 0) pushText(p.runs, " ".repeat(pad), row.segs[0].words[0].glyphs[0].style);
      for (const [k, w] of wordsIn(row).entries()) {
        const prev = wordsIn(row)[k - 1];
        if (prev) {
          const n = Math.max(1, Math.round((w.x0 - prev.x1) / charW));
          pushText(p.runs, " ".repeat(n), prev.glyphs[prev.glyphs.length - 1].style);
        }
        for (const g of w.glyphs) pushText(p.runs, g.c, g.style);
      }
    }
    p.indent = Math.max(0, base - L);
    return p;
  }

  const lefts = d.rows.map((r) => r.x0);
  const bothCentred =
    d.rows.every((r) => centred(r, L, R)) &&
    (d.rows.length === 1 || Math.max(...lefts) - Math.min(...lefts) > 1.5);
  for (const [i, row] of d.rows.entries()) {
    const words = i === 0 && list && d.firstWords ? d.firstWords : row.segs[0].words;
    if (i > 0) {
      const prevRow = d.rows[i - 1];
      const prevWords = prevRow.segs[prevRow.segs.length - 1].words;
      const tail = prevWords[prevWords.length - 1];
      const head = words[0];
      const soft = tail.text.endsWith("­");
      const hyphen = HYPHEN_END.test(tail.text) && LOWER_START.test(head.text);
      const breaks =
        bothCentred &&
        p.heading > 0 &&
        R - L - (prevRow.x1 - prevRow.x0) > head.x1 - head.x0 + size;
      if (urlBreak(tail.text, head.text)) {
        // Joined as printed.
      } else if (
        soft ||
        (hyphen && ctx.options.dehyphenate && !isCompound(tail.text, head.text, ctx.vocab))
      )
        trimHyphen(p.runs);
      else if (breaks) p.runs.push({ t: "br" });
      else if (!hyphen)
        pushText(p.runs, " ", {
          ...tail.glyphs[tail.glyphs.length - 1].style,
          vert: "",
          underline: false,
          strike: false,
          link: "",
        });
    }
    pushWords(p.runs, words);
    // Wide gaps inside a single line become tab stops.
    for (let k = 1; k < row.segs.length; k++) {
      const seg = row.segs[k];
      if (i === 0 && list && k === 1 && d.firstWords?.length === 0) {
        pushWords(p.runs, seg.words);
        continue;
      }
      const right = k === row.segs.length - 1 && R - seg.x1 < Math.max(6, 0.03 * (R - L));
      p.tabs.push(right ? { pos: R - L, align: "right" } : { pos: seg.x0 - L, align: "left" });
      p.runs.push({ t: "tab" });
      pushWords(p.runs, seg.words);
    }
  }

  // Alignment.
  const single = d.rows.length === 1;
  const x0 = Math.min(...d.rows.map((r) => r.x0));
  const x1 = Math.max(...d.rows.map((r) => r.x1));
  const body = d.rows.slice(0, -1);
  if (p.tabs.length === 0 && !list) {
    if (bothCentred) p.align = "center";
    else if (
      d.rows.every((r) => R - r.x1 < 3) &&
      (single ? x0 - L > 0.25 * (R - L) : d.rows.slice(1).some((r, i) => r.x0 - lefts[i] > size))
    )
      p.align = p.rtl ? "left" : "right";
  }
  if (p.align === "left" && body.length >= 1) {
    const edge = x1;
    const flush = body.filter((r) => edge - r.x1 < 1.2).length;
    // Hanging punctuation makes a justified edge uneven by a point or two.
    const near = body.filter((r) => edge - r.x1 < 3).length;
    if (flush === body.length && (body.length >= 2 || edge > R - 2)) p.align = "both";
    else if (body.length >= 3 && near >= 0.9 * body.length && flush >= 0.3 * body.length)
      p.align = "both";
  }

  if (p.align === "left" || p.align === "both") {
    if (list) {
      p.indent = Math.max(6, d.textX - L);
      p.first = Math.min(-4, d.rows[0].x0 - d.textX);
    } else if (p.rtl) {
      p.indent = Math.max(0, R - x1) > 3 ? R - x1 : 0;
    } else {
      const rest = d.rows.length > 1 ? Math.min(...d.rows.slice(1).map((r) => r.x0)) : d.rows[0].x0;
      p.indent = Math.max(0, rest - L);
      const first = d.rows[0].x0 - rest;
      if (Math.abs(first) > 2) p.first = first;
    }
    if (p.indent < 2) p.indent = 0;
    // A block set narrower than the text area keeps its right edge too.
    if (!p.rtl && d.rows.length >= 3 && R - x1 > 8 && d.right < R - 8) p.right = R - x1;
  }
  if (d.rows.length > 1) {
    const ratio = leading / (lineHeight(style.font) * size);
    if (ratio > 1.03 || ratio < 0.985) p.spacing = Math.max(0.85, Math.min(3, ratio));
  }
  return p;
}

/* ------------------------------------------------------------------ *
 * Page: columns, tables, pictures
 * ------------------------------------------------------------------ */

function layoutRegion(
  items: Item[],
  L: number,
  R: number,
  ctx: FlowContext,
  depth: number,
): Block[] {
  const gutter = depth < 3 ? findGutter(items) : null;
  if (!gutter) {
    return buildFlow(
      items.filter((i): i is Seg => i.kind === "seg"),
      items.filter((i): i is Obstacle => i.kind !== "seg"),
      L,
      R,
      ctx,
    );
  }
  const inBand = new Set(gutter.items);
  const above = items.filter((i) => !inBand.has(i) && i.y0 < gutter.top);
  const below = items.filter((i) => !inBand.has(i) && i.y0 >= gutter.top);
  const mid = (gutter.x0 + gutter.x1) / 2;
  const left = gutter.items.filter((i) => i.x1 <= mid);
  const right = gutter.items.filter((i) => i.x0 >= mid);
  const out: Block[] = [];
  if (above.length) out.push(...layoutRegion(above, L, R, ctx, depth));
  const onlySegs = (list: Item[]) => list.filter((i): i is Seg => i.kind === "seg");
  // The right edge of a column of short lines is unknown: it may use most of the gutter.
  const edge = prose(onlySegs(left)) ? gutter.x0 : gutter.x1 - 6;
  const lr: [number, number] = [L, Math.max(edge, gutter.x0)];
  const rr: [number, number] = [gutter.x1, R];
  const a = layoutRegion(left, lr[0], lr[1], ctx, depth + 1);
  const b = layoutRegion(right, rr[0], rr[1], ctx, depth + 1);
  const cols: Block[][] = [];
  const spans: Array<[number, number]> = [];
  for (const [blocks, span] of [
    [a, lr],
    [b, rr],
  ] as Array<[Block[], [number, number]]>) {
    const only = blocks.length === 1 && blocks[0].t === "columns" ? blocks[0] : null;
    if (only) {
      let x = span[0];
      for (const [i, c] of only.cols.entries()) {
        cols.push(c);
        spans.push([x, x + only.widths[i]]);
        x += only.widths[i] + (only.gaps[i] ?? 0);
      }
    } else {
      // Nested columns that do not fill their side are read one after the other.
      cols.push(blocks.flatMap((bl) => (bl.t === "columns" ? bl.cols.flat() : [bl])));
      spans.push(span);
    }
  }
  // Space above the columns belongs to the paragraph before them, and inside a column to its
  // own first paragraph when the columns start at different heights.
  const prev = out[out.length - 1];
  const start = Math.min(...gutter.items.map((i) => i.y0));
  if (prev?.t === "p" && above.length) {
    const end = Math.max(...above.map((i) => i.y1));
    prev.after = Math.max(0, Math.min(120, start - end - 2));
  }
  for (const [blocks, list] of [
    [cols[0], left],
    [cols.length === 2 ? cols[1] : undefined, right],
  ] as Array<[Block[] | undefined, Item[]]>) {
    const first = blocks?.find((bl) => !(bl.t === "image" && bl.float));
    const top = Math.min(...list.map((i) => i.y0));
    if (first?.t === "p" && top - start > 3) first.before = Math.min(300, top - start);
  }
  const end = Math.max(...gutter.items.map((i) => i.y1));
  const bottomOf = (list: Item[]) => Math.max(...list.map((i) => i.y1));
  const reaches = (list: Item[]) =>
    end - bottomOf(list) < 4 * median(onlySegs(list).map((s) => s.size));
  const flows = cols.length === 2 ? [reaches(left)] : cols.slice(1).map(() => reaches(left));
  out.push({
    t: "columns",
    flows,
    cols,
    widths: spans.map(([x0, x1]) => x1 - x0),
    gaps: spans.slice(1).map(([x0], i) => x0 - spans[i][1]),
  });
  if (below.length) {
    const next = layoutRegion(below, L, R, ctx, depth);
    const first = next[0];
    const top = Math.min(...below.map((i) => i.y0));
    if (first?.t === "p") first.before = Math.max(0, Math.min(200, top - end - 2));
    out.push(...next);
  }
  return out;
}

function ocrBlocks(text: string, body: TextStyle): Block[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((part) =>
      part
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .reduce((acc, line) => {
          if (acc === "") return line;
          if (HYPHEN_END.test(acc) && LOWER_START.test(line)) return acc.slice(0, -1) + line;
          return `${acc} ${line}`;
        }, ""),
    )
    .filter(Boolean)
    .map((line) => {
      const p = blankParagraph();
      p.runs = [{ t: "text", text: line, style: { ...body } }];
      p.before = 6;
      p.rtl = hasRtl(line);
      return p;
    });
}

/**
 * Takes the footnotes out of the lines of a page and ties them to their marks. What looks like a
 * note but has no mark in the text is left where it is.
 */
function takeNotes(page: PageContent, segs: Seg[], ctx: FlowContext): Seg[] {
  const found = findNotes(page, segs, ctx.body);
  const taken = new Set<Seg>();
  const paragraphs = (list: Seg[]): Paragraph[] => {
    const L = Math.min(...list.map((s) => s.x0));
    const R = Math.max(...list.map((s) => s.x1));
    const out: Paragraph[] = [];
    for (const b of buildFlow(list, [], L, R, { ...ctx, inCell: true, headings: [] })) {
      if (b.t !== "p") continue;
      unlist(b);
      const p: Block[] = [{ ...b, indent: 0, right: 0, first: 0, before: 0, spacing: 0, tabs: [] }];
      joinAcross(out, p, { vocab: ctx.vocab, dehyphenate: ctx.options.dehyphenate });
      for (const x of p) if (x.t === "p") out.push(x);
    }
    return out;
  };
  const open = ctx.notes[ctx.notes.length - 1];
  if (found.lead.length > 0) {
    const end = open?.blocks.length ? blockText(open.blocks[open.blocks.length - 1]) : "";
    const same = found.leadTag > 0 && found.leadTag === open?.tag;
    const cut = found.leadTag === 0 && end !== "" && !SENTENCE_END.test(end.trimEnd());
    if (open?.until === page.index - 1 && (same || cut)) {
      const rest: Block[] = paragraphs(found.lead);
      joinAcross(open.blocks, rest, {
        vocab: ctx.vocab,
        dehyphenate: ctx.options.dehyphenate,
        sure: same,
      });
      for (const b of rest) if (b.t === "p") open.blocks.push(b);
      open.until = page.index;
      for (const s of found.lead) taken.add(s);
    }
  }
  for (const n of found.notes) {
    if (!n.matched) {
      for (const s of n.segs) for (const w of s.words) ctx.loose.add(w);
      continue;
    }
    const blocks = paragraphs(withoutMark(n.segs));
    if (blocks.length === 0) continue;
    const id = ctx.notes.length + 1;
    for (const g of n.glyphs) g.note = id;
    const mark = n.glyphs
      .map((g) => g.c)
      .join("")
      .normalize("NFKC");
    ctx.notes.push({ id, mark, page: page.index, until: page.index, tag: n.tag, blocks });
    for (const s of n.segs) taken.add(s);
  }
  return segs.filter((s) => !taken.has(s));
}

/** A box drawn around a heading is decoration, not a table of one cell. */
function unboxHeadings(page: PageContent, outline: Set<string>): PageContent {
  const boxed = page.grids.map((g, i) => {
    if (g.cells.length !== 1) return false;
    const words = page.rows.flatMap((r) => r.words.filter((w) => w.grid === i));
    if (words.length === 0) return false;
    return words.every((w) => w.tag?.heading) || outline.has(headingKey(rowText(words)));
  });
  if (!boxed.includes(true)) return page;
  const at = new Map<number, number>();
  for (const [i, b] of boxed.entries()) if (!b) at.set(i, at.size);
  const shades = page.grids.map((g) => g.cells[0]?.shade ?? "");
  return {
    ...page,
    grids: page.grids.filter((_, i) => !boxed[i]),
    rows: page.rows.map((r) => ({
      ...r,
      words: r.words.map((w) => {
        if (w.grid < 0) return w;
        const grid = at.get(w.grid) ?? -1;
        if (grid >= 0) return { ...w, grid };
        // White letters keep the colour they were printed on.
        const shade = shades[w.grid];
        const glyphs = w.glyphs.map((g) =>
          shade && g.style.color ? { ...g, style: { ...g.style, shade } } : g,
        );
        return { ...w, glyphs, grid: -1, cell: -1 };
      }),
    })),
  };
}

function pageBlocks(page: PageContent, L: number, R: number, base: FlowContext): Block[] {
  const ctx: FlowContext = { ...base, page, gridWords: new Map() };
  let segs: Seg[] = [];
  for (const row of page.rows) {
    const free: Word[] = [];
    const cells = new Map<string, Word[]>();
    for (const w of row.words) {
      if (w.grid < 0) free.push(w);
      else cells.set(`${w.grid},${w.cell}`, [...(cells.get(`${w.grid},${w.cell}`) ?? []), w]);
    }
    for (const [key, words] of cells) {
      const [g, c] = key.split(",").map(Number);
      const grid = ctx.gridWords.get(g) ?? new Map();
      grid.set(c, [...(grid.get(c) ?? []), { row, words }]);
      ctx.gridWords.set(g, grid);
    }
    if (free.length) segs.push(...segments(row, free));
  }
  segs = takeNotes(page, attachMarks(segs), ctx);

  const floats: ImageBlock[] = [];
  const items: Item[] = [...segs];
  for (const [i, g] of page.grids.entries())
    items.push({ kind: "grid", grid: g, gridIndex: i, ...boxOf(g) });
  for (const p of page.pictures) {
    if (page.grids.some((g) => g.cells.some((c) => insideBox(p, c))) && !p.behind) continue;
    // Text beside a picture: the picture floats and the text wraps around it.
    const beside = segs.some(
      (s) => s.y0 < p.y1 - 2 && s.y1 > p.y0 + 2 && (s.x0 >= p.x1 - 2 || s.x1 <= p.x0 + 2),
    );
    const column = segs.some(
      (s) => s.y1 <= p.y0 + 2 && s.x0 < p.x1 && s.x1 > p.x0 && p.y0 - s.y1 < 40,
    );
    if (p.behind || (beside && !column)) {
      const turned = Math.abs(p.rotate) === 90;
      floats.push({
        t: "image",
        picture: p,
        page: page.index,
        width: turned ? p.y1 - p.y0 : p.x1 - p.x0,
        height: turned ? p.x1 - p.x0 : p.y1 - p.y0,
        indent: 0,
        before: 0,
        align: "left",
        float: { x: p.x0, y: p.y0, behind: p.behind },
        pageBreak: false,
        columnBreak: false,
      });
    } else items.push({ kind: "picture", picture: p, ...boxOf(p) });
  }

  const blocks = layoutRegion(items, L, R, ctx, 0);
  for (const row of page.turned) {
    // A stamp in the margin would cut into the text anywhere it went.
    if (inMargin(row, L, R)) continue;
    const p = blankParagraph();
    pushWords(p.runs, row.words);
    for (const r of p.runs)
      if (r.t === "text" && r.style.size > base.body.size)
        r.style = { ...r.style, size: base.body.size };
    p.before = 6;
    const last = blocks[blocks.length - 1];
    if (last?.t === "columns") last.cols[last.cols.length - 1].push(p);
    else blocks.push(p);
  }
  return [...floats, ...blocks];
}

function inMargin(row: Row, L: number, R: number): boolean {
  const x = row.words[0].glyphs[0].at?.[0] ?? -1;
  return x < L - 2 || x > R + 2;
}

/* ------------------------------------------------------------------ *
 * Page headers and footers
 * ------------------------------------------------------------------ */

interface Candidate {
  page: PageContent;
  order: number;
  row: Row;
  words: Word[];
  text: string;
  key: string;
}

const BAND = 0.115;

function findRunning(pages: PageContent[]): { top: Candidate[][]; bottom: Candidate[][] } {
  const result = { top: [] as Candidate[][], bottom: [] as Candidate[][] };
  if (pages.length < 2) return result;
  for (const side of ["top", "bottom"] as const) {
    const groups = new Map<string, Candidate[]>();
    for (const [order, page] of pages.entries()) {
      const rows = page.rows.filter((r) => r.words.every((w) => w.grid < 0));
      const band = rows.filter((r) =>
        side === "top" ? r.y < BAND * page.height : r.y > (1 - BAND) * page.height,
      );
      const edge = side === "top" ? band.slice(0, 3) : band.slice(-3);
      for (const row of edge) {
        // Piece by piece: a chapter title may change beside a page number that repeats.
        for (const seg of segments(row, row.words)) {
          const text = rowText(seg.words);
          const key = text.replace(/\d+/g, "#").toLowerCase();
          const c: Candidate = { page, order, row, words: seg.words, text, key };
          groups.set(key, [...(groups.get(key) ?? []), c]);
        }
      }
    }
    for (const list of groups.values()) {
      const y = median(list.map((c) => c.row.y));
      // A page with other margins (contents, a page set in landscape) carries the line a little
      // higher or lower, but still as its outermost line.
      const outermost = (c: Candidate) => {
        const rows = c.page.rows.filter((r) => r.words.every((w) => w.grid < 0));
        return c.row === (side === "top" ? rows[0] : rows[rows.length - 1]);
      };
      const near = list.filter((c) => Math.abs(c.row.y - y) < 8 || outermost(c));
      const seen = new Set(near.map((c) => c.order)).size;
      // Two pages are enough only when both carry the line; of three, two.
      const enough =
        pages.length === 2
          ? seen === 2
          : pages.length === 3
            ? seen >= 2
            : seen >= 3 && seen >= 0.4 * pages.length;
      if (enough) result[side].push(near);
    }
    result[side].sort((a, b) => a[0].row.y - b[0].row.y);
  }
  return result;
}

const lettersIn = (words: Word[]) => words.filter((w) => /\p{L}/u.test(w.text));
const charsIn = (words: Word[]) => words.reduce((n, w) => n + w.text.length, 0);

/** "3-14" or "Page 2 of 5": numbers that count pages, though not from the first page on. */
function countsPages(list: Candidate[]): boolean {
  const tokens = list.map((c) => [...c.text.matchAll(/\d+/g)].map((m) => Number(m[0])));
  const n = tokens[0].length;
  if (tokens.some((t) => t.length !== n)) return false;
  const before = list[0].key.split("#");
  let counting = false;
  for (let k = 0; k < n; k++) {
    const values = tokens.map((t) => t[k]);
    if (values.every((v) => v === values[0])) continue;
    // Pages of one document among several: "of 5" follows the document.
    if (k > 0 && /(^|\P{L})(of|из|von|de|di|sur|\/)\s*$/u.test(before[k])) continue;
    const steps = list.slice(1).map((c, i) => ({
      by: values[i + 1] - values[i],
      pages: c.order - list[i].order,
      value: values[i + 1],
    }));
    if (steps.every((s) => s.by === s.pages || s.value <= s.pages)) counting = true;
    // A chapter number stays or goes up by one.
    else if (!steps.every((s) => s.by >= 0 && s.by <= s.pages) || values.some((v) => v > 99))
      return false;
  }
  return counting;
}

/**
 * Keeps the lines that really are headers and footers. A line whose numbers change in a way that
 * is not page counting (an invoice number, a date) is content, and so are a numbered heading, a
 * line that is most of its page, and everything at the edges of a page that holds little else.
 */
function vetRunning(
  running: { top: Candidate[][]; bottom: Candidate[][] },
  pages: PageContent[],
): void {
  if (running.top.length + running.bottom.length === 0) return;
  const total = pages.length ? Math.max(...pages.map((p) => p.index + 1)) : 0;
  const read = new Map(pages.map((p) => [p, p.rows.flatMap((r) => r.words)]));
  const even = (c: Candidate) => c.page.index % 2 === 0;
  // One PAGE field, one numbering: the line that is little but a number decides it.
  const numbering = new Map<Candidate[], number>();

  const good = (g: Candidate[]): boolean => {
    const letters = g.some((c) => /\p{L}/u.test(c.text));
    const varies = new Set(g.map((c) => c.text)).size > 1;
    if (varies) {
      const halves = [g.filter(even), g.filter((c) => !even(c))].filter((h) => h.length > 0);
      const fits = (l: Candidate[]) => {
        if (new Set(l.map((c) => c.text)).size === 1) return true;
        const f = numberFields(l, total);
        if (f.template) numbering.set(g, f.offset);
        return f.template !== null;
      };
      if (!fits(g) && !halves.every(fits) && !countsPages(g)) return false;
    }
    if (!letters) return true;
    const share = g.map((c) => charsIn(c.words) / Math.max(1, charsIn(read.get(c.page) ?? [])));
    if (median(share) >= 0.5) return false;
    if (!varies) return true;
    // "Chapter 3", "Invoice 17" in large type.
    const own = median(g.map((c) => c.words[0].size));
    const rest = g.flatMap((c) => {
      const mine = new Set(c.words);
      return (read.get(c.page) ?? []).filter((w) => !mine.has(w)).slice(0, 200);
    });
    return rest.length === 0 || own < 1.3 * median(rest.map((w) => w.size));
  };
  for (const side of ["top", "bottom"] as const) running[side] = running[side].filter(good);

  const sparse = (groups: Candidate[][]) => {
    const taken = new Map<PageContent, number>();
    for (const g of groups)
      for (const c of g) taken.set(c.page, (taken.get(c.page) ?? 0) + charsIn(lettersIn(c.words)));
    const share = [...taken].map(
      ([p, n]) => n / Math.max(1, charsIn(lettersIn(read.get(p) ?? []))),
    );
    return share.length > 0 && median(share) >= 0.5;
  };
  const worded = (g: Candidate[]) => g.some((c) => /\p{L}/u.test(c.text));
  for (const side of ["top", "bottom"] as const)
    if (sparse(running[side])) running[side] = running[side].filter((g) => !worded(g));
  if (sparse([...running.top, ...running.bottom]))
    for (const side of ["top", "bottom"] as const)
      running[side] = running[side].filter((g) => !worded(g));

  const all = [...running.top, ...running.bottom].filter((g) => numbering.has(g));
  const bare = all.find((g) => !worded(g));
  const natural = all.find((g) => numbering.get(g) === 0);
  const first = bare ?? natural ?? all[0];
  if (!first) return;
  const other = (g: Candidate[]) => numbering.has(g) && numbering.get(g) !== numbering.get(first);
  for (const side of ["top", "bottom"] as const)
    running[side] = running[side].filter((g) => !other(g));
}

/** Replaces the page number inside a running line by a field, when there is one. */
function numberFields(
  list: Candidate[],
  total: number,
): { template: string[] | null; offset: number } {
  const tokens = list.map((c) => [...c.text.matchAll(/\d+/g)].map((m) => m[0]));
  const n = tokens[0].length;
  if (n === 0 || tokens.some((t) => t.length !== n)) return { template: null, offset: 0 };
  const template: string[] = [];
  let offset = 0;
  let found = false;
  for (let k = 0; k < n; k++) {
    const diffs = list.map((c, i) => Number(tokens[i][k]) - (c.page.index + 1));
    if (!found && diffs.every((d) => d === diffs[0]) && list.length > 1) {
      template.push(FIELD_PAGE);
      offset = diffs[0];
      found = true;
    } else if (found && tokens.every((t) => Number(t[k]) === total)) template.push(FIELD_PAGES);
    else if (tokens.every((t) => t[k] === tokens[0][k])) template.push(tokens[0][k]);
    else return { template: null, offset: 0 };
  }
  return { template, offset };
}

function runningLine(
  groups: Candidate[][],
  side: "top" | "bottom",
  L: number,
  R: number,
  total: number,
  ctx: Omit<FlowContext, "page" | "gridWords">,
): { line: RunningLine | null; offset: number } {
  if (groups.length === 0) return { line: null, offset: 0 };
  const blocks: Paragraph[] = [];
  let offset = 0;
  // Groups on one baseline form one line with tab stops.
  const lines: Candidate[][][] = [];
  for (const g of groups) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[0][0].row.y - g[0].row.y) < 2) last.push(g);
    else lines.push([g]);
  }
  for (const line of lines) {
    const words: Word[] = [];
    const row = line[0][0].row;
    for (const g of line) {
      const fields = numberFields(g, total);
      if (fields.template) offset = fields.offset || offset;
      let k = 0;
      for (const w of g[0].words) {
        const marks = [...w.text.matchAll(/\d+/g)];
        if (!fields.template || marks.length === 0) {
          words.push(w);
          continue;
        }
        let text = "";
        let at = 0;
        for (const m of marks) {
          text += w.text.slice(at, m.index) + fields.template[k++];
          at = (m.index ?? 0) + m[0].length;
        }
        text += w.text.slice(at);
        const style = w.glyphs[0].style;
        const g0 = w.glyphs[0];
        words.push({ ...w, text, glyphs: [{ ...g0, c: text, w: w.x1 - w.x0, style }] });
      }
    }
    words.sort((a, b) => a.x0 - b.x0);
    const segs = segments({ ...row, words }, words);
    const page = line[0][0].page;
    const built = buildFlow(segs, [], L, R, {
      ...ctx,
      page,
      gridWords: new Map(),
      headings: [],
      inCell: true,
    });
    for (const b of built) {
      if (b.t !== "p") continue;
      b.list = null;
      blocks.push(b);
    }
  }
  const page = groups[0][0].page;
  const ys = groups.map((g) => g[0].row.y);
  const at =
    side === "top"
      ? Math.min(...ys) - groups[0][0].row.size
      : page.height - Math.max(...ys) - 0.3 * groups[0][0].row.size;
  return { line: blocks.length ? { blocks, offset: Math.max(8, at) } : null, offset };
}

/* ------------------------------------------------------------------ *
 * Document
 * ------------------------------------------------------------------ */

function quantile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
}

/** Body text and up to three heading styles, by how much text is set in each size. */
function measureStyles(pages: PageContent[]): { body: TextStyle; headings: TextStyle[] } {
  const bySize = new Map<
    number,
    { chars: number; styles: Map<string, { n: number; s: TextStyle }> }
  >();
  for (const page of pages) {
    for (const row of page.rows) {
      for (const [style, n] of styleCounts(row.words)) {
        const e = bySize.get(style.size) ?? { chars: 0, styles: new Map() };
        const key = `${style.font}|${style.bold}|${style.italic}|${style.color}`;
        const st = e.styles.get(key) ?? { n: 0, s: style };
        st.n += n;
        e.styles.set(key, st);
        e.chars += n;
        bySize.set(style.size, e);
      }
    }
  }
  const top = (e: { styles: Map<string, { n: number; s: TextStyle }> }): TextStyle => {
    let best: { n: number; s: TextStyle } | null = null;
    for (const s of e.styles.values()) if (!best || s.n > best.n) best = s;
    return {
      ...(best?.s ?? PLAIN),
      shade: "",
      underline: false,
      strike: false,
      vert: "",
      link: "",
    };
  };
  let bodySize = 0;
  let most = -1;
  for (const [size, e] of bySize)
    if (e.chars > most) {
      most = e.chars;
      bodySize = size;
    }
  if (most < 0) return { body: { ...PLAIN }, headings: [] };
  const entry = bySize.get(bodySize);
  const body: TextStyle = {
    ...(entry ? top(entry) : PLAIN),
    bold: false,
    italic: false,
    color: "",
  };
  const headings = [...bySize.entries()]
    .filter(([size, e]) => size >= bodySize * 1.15 && size >= bodySize + 1 && e.chars >= 3)
    .sort((a, b) => b[0] - a[0])
    .filter(([size], i, list) => i === 0 || list[i - 1][0] - size > 0.6)
    .slice(0, 6)
    .map(([, e]) => top(e));
  return { body, headings };
}

const SENTENCE_END = /[.!?:;…»"”’)\]]$/;

export interface JoinOptions {
  vocab: Set<string>;
  dehyphenate: boolean;
  /** It is known to be one paragraph. */
  sure?: boolean;
}

/** One paragraph element of a tagged PDF, and nothing else of the two pages belongs to it. */
function sameElement(prev: Block[], a: Paragraph, next: Block[], b: Paragraph): boolean {
  const id = a.source?.tag?.block ?? 0;
  if (id === 0 || id !== b.source?.tag?.block || a.source?.tag?.table) return false;
  const uses = [...prev, ...next].filter((x) => x.t === "p" && x.source?.tag?.block === id).length;
  return uses === 2;
}

/** Moves the start of `next` into the paragraph `prev` ends with, when it is one sentence. */
export function joinAcross(prev: Block[], next: Block[], options: JoinOptions): void {
  const { vocab, dehyphenate } = options;
  // Lines at the foot of the page do not cut the paragraph above them.
  const a = [...prev].reverse().find((x) => !(x.t === "p" && x.loose));
  const b = next[0];
  if (a?.t !== "p" || b?.t !== "p" || a === b) return;
  if (a.heading || b.heading || a.title || b.title || b.loose || b.list) return;
  if (a.tabs.length || b.tabs.length || a.rtl !== b.rtl) return;
  const texts = a.runs.filter((r) => r.t === "text" || r.t === "note");
  const end = texts[texts.length - 1];
  const said = [...texts].reverse().find((r) => r.t === "text");
  const start = b.runs[0];
  if (end === undefined || said?.t !== "text" || start?.t !== "text") return;
  if (end.t === "note" && end !== a.runs[a.runs.length - 1]) return;
  if (Math.abs(said.style.size - start.style.size) > 0.6) return;
  const tail = end.t === "text" ? (end.text.split(/\s+/).pop() ?? "") : "";
  const head = start.text.split(/\s+/)[0] ?? "";
  const sure = options.sure || sameElement(prev, a, next, b);
  if (!sure && (SENTENCE_END.test(said.text.trimEnd()) || !LOWER_START.test(head))) return;
  if (urlBreak(tail, head)) {
    // Joined as printed.
  } else if (tail.endsWith("­")) trimHyphen(a.runs);
  else if (HYPHEN_END.test(tail)) {
    if (dehyphenate && LOWER_START.test(head) && !isCompound(tail, head, vocab)) trimHyphen(a.runs);
  } else pushText(a.runs, " ", { ...said.style, vert: "", link: "" });
  for (const r of b.runs) {
    if (r.t === "text") pushText(a.runs, r.text, r.style);
    else a.runs.push(r);
  }
  if (a.align === "left" && b.align === "both") a.align = "both";
  if (a.source && b.source) a.source = { ...a.source, page: b.source.page };
  next.shift();
}

function isHyphenated(pages: PageContent[]): boolean {
  let split = 0;
  let lines = 0;
  for (const p of pages)
    for (const r of p.rows) {
      lines++;
      if (HYPHEN_END.test(r.words[r.words.length - 1].text)) split++;
    }
  return lines > 20 && split / lines > 0.025;
}

/** Heading tags that cover whole passages are some other use of the element. */
function checkTags(pages: PageContent[]): void {
  const blocks = new Map<number, { chars: number; tags: Set<Tag> }>();
  let all = 0;
  let headed = 0;
  for (const page of pages)
    for (const row of page.rows)
      for (const w of row.words) {
        all += w.text.length;
        if (!w.tag?.heading) continue;
        headed += w.text.length;
        const b = blocks.get(w.tag.block) ?? { chars: 0, tags: new Set<Tag>() };
        b.chars += w.text.length;
        b.tags.add(w.tag);
        blocks.set(w.tag.block, b);
      }
  for (const b of blocks.values())
    if (b.chars > 260 || headed > 0.4 * all) for (const t of b.tags) t.heading = 0;
}

/** A note whose mark did not make it into the text goes back to the foot of its page. */
function restoreNotes(pages: PageBlocks[], notes: Note[], loose: number[]): void {
  const shown = new Set<number>();
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.t === "p") {
        for (const r of b.runs) if (r.t === "note") shown.add(r.note);
      } else if (b.t === "table") for (const r of b.rows) for (const c of r.cells) walk(c.blocks);
      else if (b.t === "columns") for (const c of b.cols) walk(c);
    }
  };
  for (const page of pages) walk(page.blocks);
  for (const n of notes) {
    if (shown.has(n.id) || n.blocks.length === 0) continue;
    const [first] = n.blocks;
    const start = first.runs.find((r) => r.t === "text");
    if (start?.t === "text")
      first.runs.unshift({ t: "text", text: `${n.mark} `, style: start.style });
    const page = pages.find((p) => p.index <= n.page && n.page <= p.lastIndex);
    for (const p of n.blocks) page?.blocks.push({ ...p, loose: true });
    if (!loose.includes(n.page)) loose.push(n.page);
    n.blocks = [];
  }
  loose.sort((a, b) => a - b);
}

/** Lays out every page. */
export function layoutDocument(all: PageContent[], given: LayoutOptions): DocumentBlocks {
  // A file that marks the breaks of its words with soft hyphens prints a hyphen at the end of
  // a line only where the word has one.
  let soft = 0;
  for (const p of all)
    for (const r of p.rows) if (r.words[r.words.length - 1]?.text.endsWith("­")) soft++;
  let hard = 0;
  for (const p of all)
    for (const r of p.rows) if (/\p{L}-$/u.test(r.words[r.words.length - 1]?.text ?? "")) hard++;
  // Only where soft hyphens make most of the breaks: a few of them in a file that breaks its
  // words with plain hyphens say nothing.
  const options = soft >= 2 && soft >= 3 * hard ? { ...given, dehyphenate: false } : given;
  const running: ReturnType<typeof findRunning> =
    options.running === "text" ? { top: [], bottom: [] } : findRunning(all);
  vetRunning(running, all);
  const taken = new Set<Word>();
  for (const g of [...running.top, ...running.bottom])
    for (const c of g) for (const w of c.words) taken.add(w);
  // What is left of such a line goes with it when it comes back on other pages (chapter titles).
  const rest = new Map<string, Word[][]>();
  for (const g of [...running.top, ...running.bottom])
    for (const c of g) {
      const words = c.row.words.filter((w) => !taken.has(w));
      if (words.length === 0) continue;
      const key = rowText(words).toLowerCase();
      rest.set(key, [...(rest.get(key) ?? []), words]);
    }
  const again = [...rest].filter(([, lists]) => lists.length > 1);
  // Names that differ on most pages are not chapter titles.
  const titles = again.reduce((n, [, l]) => n + l.length, 0);
  const beside = new Map<string, string>();
  if (titles >= 0.6 * [...rest.values()].reduce((n, l) => n + l.length, 0))
    for (const [key, lists] of again) {
      beside.set(key, rowText(lists[0]));
      for (const words of lists) for (const w of words) taken.add(w);
    }
  // Pages that hold nothing but such lines (labels, tickets) have no header: it is the text.
  const free = all.some(
    (p) => p.pictures.length > 0 || p.rows.some((r) => r.words.some((w) => !taken.has(w))),
  );
  if (!free) {
    taken.clear();
    beside.clear();
    running.top = [];
    running.bottom = [];
  }
  checkTags(all);
  const outline = options.outline ?? [];
  const bookmarks = new Set(outline.map((o) => headingKey(o.title)));
  const pages = all.map((p) =>
    unboxHeadings(
      {
        ...p,
        rows: p.rows
          .map((r) => ({ ...r, words: r.words.filter((w) => !taken.has(w)) }))
          .filter((r) => r.words.length > 0),
      },
      bookmarks,
    ),
  );

  const { body, headings } = measureStyles(pages);

  // Text area: shared by the pages of one size.
  const sizeKey = (p: PageContent) => `${Math.round(p.width)}x${Math.round(p.height)}`;
  interface Area {
    L: number;
    R: number;
    T: number;
    B: number;
    /** Where the text of a full page ends. */
    end: number;
  }
  const areas = new Map<string, Area>();
  for (const key of new Set(pages.map(sizeKey))) {
    const group = pages.filter((p) => sizeKey(p) === key);
    const W = group[0].width;
    const H = group[0].height;
    const lefts: number[] = [];
    const rights: number[] = [];
    const tops: number[] = [];
    const bottoms: number[] = [];
    for (const p of group) {
      const rows = p.rows;
      for (const r of rows) {
        const free = r.words.filter((w) => w.grid < 0);
        if (!free.length) continue;
        lefts.push(Math.min(...free.map((w) => w.x0)));
        rights.push(Math.max(...free.map((w) => w.x1)));
      }
      for (const g of p.grids) {
        lefts.push(g.x0);
        rights.push(g.x1);
      }
      const boxes = [
        ...rows.map((r) => ({ y0: r.y - 0.8 * r.size, y1: r.y + 0.25 * r.size })),
        ...p.grids,
        ...p.pictures.filter((x) => !x.behind),
      ];
      if (boxes.length) {
        tops.push(Math.min(...boxes.map((b) => b.y0)));
        bottoms.push(H - Math.max(...boxes.map((b) => b.y1)));
      }
    }
    const ends = bottoms.map((b) => H - b);
    const L = lefts.length ? Math.max(14, Math.min(0.18 * W, quantile(lefts, 0.03))) : 0.1 * W;
    const R = rights.length
      ? Math.min(W - 14, Math.max(0.82 * W, quantile(rights, 0.98)))
      : 0.9 * W;
    areas.set(key, {
      L,
      R,
      T: tops.length ? Math.max(14, Math.min(0.3 * H, Math.min(...tops))) : 0.08 * H,
      B: bottoms.length ? Math.max(14, Math.min(0.2 * H, Math.min(...bottoms) - 28)) : 0.06 * H,
      end: ends.length ? Math.max(0.75 * H, quantile(ends, 0.85)) : H,
    });
  }
  const vocab = new Set<string>();
  for (const page of pages)
    for (const row of page.rows)
      for (const [i, w] of row.words.entries())
        if (i < row.words.length - 1) vocab.add(bare(w.text));
  const notes: Note[] = [];
  const loose = new Set<Word>();
  const base = { body, headings, options, inCell: false, vocab, loose, notes };
  const main = pages.length ? areas.get(sizeKey(pages[0])) : undefined;
  const L0 = main?.L ?? 72;
  const R0 = main?.R ?? 523;

  let out: PageBlocks[] = [];
  const margin: number[] = [];
  const looseNotes: number[] = [];
  for (const page of pages) {
    const area = areas.get(sizeKey(page)) ?? { L: L0, R: R0, T: 72, B: 72, end: page.height };
    if (page.turned.some((r) => inMargin(r, area.L, area.R))) margin.push(page.index);
    const ocr = options.ocr?.get(page.index);
    let blocks: Block[];
    if (page.scanned && ocr) blocks = ocrBlocks(ocr, body);
    else
      blocks = pageBlocks(page, area.L, area.R, {
        ...base,
        page,
        gridWords: new Map(),
      });
    // Where the page's text starts below the top margin.
    const first = blocks.find((b) => !(b.t === "image" && b.float));
    const firstRow = page.rows[0];
    if (first && first.t === "p" && firstRow && !ocr) {
      const drop = firstRow.y - 0.8 * firstRow.size - area.T;
      if (drop > 3) first.before = Math.min(0.5 * page.height, drop);
    }
    const lowest = Math.max(
      0,
      ...page.rows.map((r) => r.y + 0.25 * r.size),
      ...page.grids.map((g) => g.y1),
      ...page.pictures.filter((p) => !p.behind).map((p) => p.y1),
    );
    const full = !page.scanned && lowest > area.end - 3.2 * Math.max(9, body.size);
    if (page.rows.some((r) => r.words.some((w) => loose.has(w)))) looseNotes.push(page.index);
    out.push({
      index: page.index,
      lastIndex: page.index,
      width: page.width,
      height: page.height,
      blocks,
      full,
      textTop: area.T,
      textEnd: area.end,
    });
  }
  const named = assignHeadings({ pages: out, body, outline });
  const joined = options.joinPages ? joinTables(out) : { pages: out, repeats: 0 };
  out = joined.pages;
  restoreNotes(out, notes, looseNotes);
  if (options.joinPages) {
    const join = { vocab, dehyphenate: options.dehyphenate };
    for (const [i, page] of out.entries()) {
      for (const b of page.blocks) {
        if (b.t !== "columns") continue;
        for (let c = 1; c < b.cols.length; c++) joinAcross(b.cols[c - 1], b.cols[c], join);
      }
      const next = out[i + 1];
      if (!next || !page.full || next.index !== page.lastIndex + 1) continue;
      const last = page.blocks[page.blocks.length - 1];
      const first = next.blocks[0];
      joinAcross(
        last?.t === "columns" ? last.cols[last.cols.length - 1] : page.blocks,
        first?.t === "columns" ? first.cols[0] : next.blocks,
        join,
      );
    }
  }

  // Odd and even pages may carry different running lines.
  const total = pages.length ? Math.max(...pages.map((p) => p.index + 1)) : 0;
  const parity = (groups: Candidate[][], odd: boolean) =>
    groups.filter((g) => {
      const hits = g.filter((c) => (c.page.index % 2 === 0) === odd).length;
      return hits >= 0.75 * g.length || (hits >= 0.25 * g.length && hits > 0);
    });
  let header: RunningLine | null = null;
  let footer: RunningLine | null = null;
  let evenHeader: RunningLine | null = null;
  let evenFooter: RunningLine | null = null;
  let titlePage = false;
  let firstNumber = 1;
  const shown = new Set<Candidate>();
  if (options.running === "word" && (running.top.length || running.bottom.length)) {
    const ctx = { body, headings, options, inCell: true, vocab, loose, notes };
    const make = (side: "top" | "bottom", odd: boolean) => {
      const here = (c: Candidate) => (c.page.index % 2 === 0) === odd;
      const groups = parity(running[side], odd)
        // On most of the pages it would be printed on, or its name would head other chapters.
        .filter((g) => {
          const own = g.filter(here).length >= 0.75 * g.length;
          const of = own ? pages.filter((p) => (p.index % 2 === 0) === odd).length : pages.length;
          return new Set((own ? g.filter(here) : g).map((c) => c.order)).size >= 0.6 * of;
        })
        .map((g) => {
          const same = g.filter(here);
          return same.length > 1 ? same : g;
        })
        .filter((g) => {
          // A line that changes from page to page cannot be one Word header: it is only removed.
          const texts = new Set(g.map((c) => c.text));
          return texts.size === 1 || numberFields(g, total).template !== null;
        });
      for (const g of groups) for (const c of g) shown.add(c);
      return runningLine(groups, side, L0, R0, total, ctx);
    };
    // The same text on the other side of the page is a different line too.
    const keys = (side: "top" | "bottom", odd: boolean) =>
      parity(running[side], odd)
        .map((g) => {
          const xs = g.filter((c) => (c.page.index % 2 === 0) === odd).map((c) => c.words[0].x0);
          return `${g[0].key}@${Math.round(median(xs) / 40)}`;
        })
        .join("\n");
    const split =
      pages.length > 3 &&
      (keys("top", true) !== keys("top", false) || keys("bottom", true) !== keys("bottom", false));
    const ht = make("top", true);
    const fb = make("bottom", true);
    header = ht.line;
    footer = fb.line;
    let offset = fb.offset || ht.offset;
    if (split) {
      const he = make("top", false);
      const fe = make("bottom", false);
      evenHeader = he.line;
      evenFooter = fe.line;
      offset = offset || fe.offset || he.offset;
    }
    const firstPage = pages[0];
    titlePage = ![...running.top, ...running.bottom].some((g) =>
      g.some((c) => c.page.index === firstPage?.index),
    );
    firstNumber = Math.max(0, (pages[0]?.index ?? 0) + 1 + offset);
  }

  let moved = 0;
  const dropped = new Map<string, string>();
  for (const g of [...running.top, ...running.bottom]) {
    if (g.some((c) => shown.has(c))) moved += g.reduce((n, c) => n + charsIn(c.words), 0);
    else if (options.running === "word")
      for (const c of g) dropped.set(c.text.toLowerCase(), c.text);
  }
  if (options.running === "word") for (const [key, text] of beside) dropped.set(key, text);

  return {
    pages: out,
    body,
    headings: named.headings,
    title: named.title,
    notes,
    looseNotes,
    margins: {
      left: L0,
      right: (pages[0]?.width ?? 595) - R0,
      top: main?.T ?? 72,
      bottom: main?.B ?? 72,
    },
    header,
    footer,
    evenHeader,
    evenFooter,
    titlePage,
    firstNumber,
    hyphenated: isHyphenated(pages),
    read: all.reduce((n, p) => n + p.chars, 0),
    moved,
    repeats: joined.repeats,
    dropped: [...dropped.values()],
    margin,
  };
}

/* ------------------------------------------------------------------ *
 * Plain text of blocks (preview and word counts)
 * ------------------------------------------------------------------ */

export function blockText(block: Block): string {
  if (block.t === "p") {
    const text = block.runs
      .map((r) => (r.t === "text" || r.t === "note" ? r.text : r.t === "tab" ? "\t" : "\n"))
      .join("");
    if (block.list) return `${"  ".repeat(block.list.level)}${block.list.marker} ${text}`;
    return text;
  }
  if (block.t === "table")
    return block.rows
      .map((r) =>
        r.cells
          .filter((c) => c.rowSpan > 0)
          .map((c) => c.blocks.map(blockText).join(" ").replace(/\s+/g, " ").trim())
          .join("\t"),
      )
      .join("\n");
  if (block.t === "columns") return block.cols.map((c) => c.map(blockText).join("\n")).join("\n");
  return "";
}
