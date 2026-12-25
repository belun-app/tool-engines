/**
 * Line numbers: the columns of rising integers printed beside the lines of bills, court papers
 * and manuscripts. They are no words of the text: found here before any finder of zones, columns,
 * lists or running lines sees the rows, they leave the rows, and the text is laid out as ordinary
 * lines (paragraphs join, divided words are joined).
 *
 * A page's **label column**: words of one to four digits that open or end their row, set apart
 * from the text beside them by a character's width or more, whose right or left edges agree
 * within `tolX`, with no text on their outer side (a column between two columns of text only when
 * the page has a second one); at least `LN_MIN` values rising down the page, `LN_STEP_SHARE` of
 * the steps equal to the median step (a multiple of it is a label missed), at a steady pitch
 * (`LN_PITCH_CV`; a heading or a figure between two lines lengthens a step of it, none falls
 * short) unless the numbering runs on from earlier pages.
 *
 * The **document** is numbered when such columns stand at one place on `LN_PAGES` pages and on
 * `LN_PAGE_SHARE` of the pages read (a document of one page: `LN_ONE_PAGE` labels). Each **place**
 * (the columns at one edge and x on their pages) is judged on its own columns, so that a table's
 * column at a place of its own neither goes with the numbers nor dilutes their count; the places
 * of the kind of the place with most labels are kept. A place's numbers count the lines (between
 * two labels that follow each other stand `countBy` lines, on `LN_EVERY_SHARE` of the pairs,
 * `LN_EVERY_SHARE_BY` when `countBy` > 1: `countBy` rows, or `countBy` steps of the text's lines,
 * which take in the empty lines Word numbers and the rows of a formula that are no lines; or, when
 * `countBy` > 1, more rows and more steps than `countBy` across a display, parts of a formula
 * among the rows), and, when every line carries a number, `LN_PROSE` of the lines beside them
 * run on to the line under them: their text runs on, in a column of text `LN_MEASURE_EM` wide or
 * more, and fills it (the first word of the line under it would not fit at its end). Those are
 * numbers through running text, not the ordinals of a list, a key or a table, whose items wrap
 * or stop short. Numbers printed every `countBy` > 1 lines that count those lines are no
 * ordinals: an item of a list or a row of a table has its own. The shares are taken over the
 * pages of the place, so a page of one-line items is carried by its neighbours. The numbering
 * counts by one step: a column at a place of its own that steps by another (not a multiple) is a
 * table's or a list's.
 *
 * Numbers printed down every page, the same set of `LN_ONE_PAGE` or more on each and each value
 * at one height (pleading paper, a bill numbered afresh on each page), stand beside lines of any
 * text: `LN_PAPER_PROSE` of their lines run on, not `LN_PROSE` (one-line items of a list or a form
 * run on hardly ever).
 *
 * Refused: a column whose labels a ruled table holds (`ruled`) is a table's column. Labels with
 * no text beside `LN_BLANK_SHARE` of them or more, the same set on every page (a label missed on
 * a page aside), are the numbers of pleading paper (printed whatever the text) when the paper
 * shows (`paperOf`): `LN_ONE_PAGE` numbers or more on every page, at the pitch of the lines of
 * text (`LN_PAPER_ROWS`), text beside `LN_PAPER_TEXT` of them, and the paper's margin rule beside
 * them or `LN_PAPER_PROSE` of the lines running on. Those are furniture, removed and reported, no
 * numbering, and the lines need not be counted. A page whose column fails while the document
 * passes keeps its numbers (`failed`); a page of fewer than `LN_MIN` lines takes the document's
 * verdict when its labels stand at the document's place and start at the value the numbering
 * gives them (going on from a page without labels: between the labels of the pages around). A
 * document that fails is not touched. A document with no numbering is read once more with each
 * number that makes a row of its own (Word's small numbers above the baseline of spaced lines)
 * on the line beside it whose box holds it.
 *
 * Clean room, from the published behaviour of pdfalto; no code of it was read.
 */

import { ASCENT_EM, SEG_DESCENT_EM, TOL_X_EM } from "./_pdf-geom.js";
import { STEP_BIN_PT, median, mode } from "./_pdf-metrics.js";
import type { PageContent, Row, Word } from "./_pdf-page.js";

/** A label column has at least this many labels. */
export const LN_MIN = 3;
/** This share of its steps equal the median step (a multiple of it is a missed label). */
export const LN_STEP_SHARE = 0.6;
/** The white per unit step varies by less than this (coefficient of variation). */
export const LN_PITCH_CV = 0.3;
/** A document has label columns at one place on this many pages… */
export const LN_PAGES = 2;
/** …a document of one page, this many labels. */
export const LN_ONE_PAGE = 10;
/** Of the labelled rows, this share at least run on to the row under them. */
export const LN_PROSE = 0.5;
/**
 * …this share when a page's worth of numbers stand at one height on every page, the same set on
 * each: the paper's numbers, beside lines of any text (not one-line items of a list or a form).
 */
export const LN_PAPER_PROSE = 0.2;
/** White between a label and its row's text, em of the label: a character's width. */
export const LN_GAP_EM = 0.5;
/** Labels with no text beside them in this share or more, the same on every page: pleading paper. */
export const LN_BLANK_SHARE = 0.2;
/**
 * …and at the pitch of the lines of text: this many rows of text or fewer to a label in the span of
 * the column (a scale down a drawing has its rows of text between the marks).
 */
export const LN_PAPER_ROWS = 2;
/** …with text beside this share of the labels or more, a label's line or the lines under it. */
export const LN_PAPER_TEXT = 0.25;
/** …and the paper's margin a rule between the numbers and the text along this share of them. */
export const LN_RULE_SHARE = 0.8;
/**
 * A line runs on to the next only in a column of text this wide or more, em of its type: the
 * cells of a column and the answers of a key are no lines of running text.
 */
export const LN_MEASURE_EM = 10;
/** Of the pairs of labels that follow each other, this share hold `countBy` lines each. */
export const LN_EVERY_SHARE = 0.9;
/**
 * …this share when a label stands every `countBy` > 1 lines: no list or table steps its items by
 * a count of rows, and a heading, a figure or a display formula between two labels is no line the
 * count measures (Word counts each as the lines of its paragraph).
 */
export const LN_EVERY_SHARE_BY = 0.75;
/** A document has label columns at its place on this share of the pages read, or more. */
export const LN_PAGE_SHARE = 0.5;
/** Of the pairs of labels that follow each other, this share with a rule between: a table's. */
export const LN_RULED_SHARE = 0.5;
/** A lattice of this many rows or more around a column's labels is a table. */
export const LN_RULED_ROWS = 3;
/**
 * Two labels `countBy` lines of the text apart stand that far apart within this share of a line;
 * the heights of one value on every page of pleading paper agree within it, in lines too.
 */
export const LN_GRID_TOL = 0.25;
/**
 * A number alone on a row of its own stands on the line beside it whose box holds more than this
 * share of the number's (Word's small numbers above the baseline of spaced lines).
 */
export const LN_HOLD_SHARE = 0.5;

/** A label: a number that opens (`left`) or ends (`right`) its row. */
export interface LineLabel {
  row: Row;
  word: Word;
  value: number;
  edge: "left" | "right";
}

/** A page's column of labels. */
export interface LabelColumn {
  page: number;
  edge: "left" | "right";
  /** The edge the labels share (the right one of left labels set flush right), points. */
  x: number;
  labels: LineLabel[];
  /** The median step between labels. */
  step: number;
}

/** What the document's line numbers are. */
export interface LineNumbering {
  /** Page indexes (of the pages converted) whose labels leave the text. */
  pages: number[];
  /** The label words of those pages, by page index. */
  labels: Map<number, Set<Word>>;
  /** Word's restart: every page from the first value, on from the page before, or neither. */
  restart: "newPage" | "continuous" | null;
  /** Every how many lines a label is printed. */
  countBy: number;
  /** Between two labels that follow each other stand `countBy` rows: every line is counted. */
  everyLine: boolean;
  /** The numbers of pleading paper, printed whatever the text: furniture, no numbering. */
  furniture: boolean;
  /** Page indexes whose column failed while the document passed: their numbers stay. */
  failed: number[];
}

const DIGITS = /^\d{1,4}$/;

const rowText = (words: readonly Word[]) =>
  words
    .map((w) => w.text)
    .join(" ")
    .trim();

/**
 * Words of one to four digits that open or end their row, set apart from its text. A row that
 * spans two columns of text holds the labels of the second column inside it: a number set apart
 * on both sides opens the text it stands nearer to (`left`), or ends it (`right`).
 */
function candidates(page: PageContent): LineLabel[] {
  const out: LineLabel[] = [];
  for (const row of page.rows) {
    const ws = row.words;
    const first = ws[0];
    if (first && DIGITS.test(first.text)) {
      const next = ws[1];
      if (!next || next.x0 - first.x1 >= LN_GAP_EM * first.size)
        out.push({ row, word: first, value: Number(first.text), edge: "left" });
    }
    const last = ws[ws.length - 1];
    if (ws.length > 1 && DIGITS.test(last.text)) {
      const prev = ws[ws.length - 2];
      if (last.x0 - prev.x1 >= LN_GAP_EM * last.size)
        out.push({ row, word: last, value: Number(last.text), edge: "right" });
    }
    for (let i = 1; i < ws.length - 1; i++) {
      const word = ws[i];
      if (!DIGITS.test(word.text)) continue;
      const before = word.x0 - ws[i - 1].x1;
      const after = ws[i + 1].x0 - word.x1;
      if (Math.min(before, after) < LN_GAP_EM * word.size) continue;
      out.push({ row, word, value: Number(word.text), edge: before > after ? "left" : "right" });
    }
  }
  return out;
}

/** Labels whose edge agrees within `tolX` of the first of the group, groups of `LN_MIN` or more. */
function clusters(list: LineLabel[], edgeOf: (l: LineLabel) => number): LineLabel[][] {
  const sorted = [...list].sort((a, b) => edgeOf(a) - edgeOf(b));
  const out: LineLabel[][] = [];
  let cur: LineLabel[] = [];
  for (const l of sorted) {
    if (cur.length && edgeOf(l) - edgeOf(cur[0]) > TOL_X_EM * l.word.size) {
      if (cur.length >= LN_MIN) out.push(cur);
      cur = [];
    }
    cur.push(l);
  }
  if (cur.length >= LN_MIN) out.push(cur);
  return out;
}

/** The labels rise down the page by a steady step at a steady pitch; the median step, or 0. */
function sequenceStep(col: readonly LineLabel[], rows: number): number {
  for (let i = 1; i < col.length; i++) if (col[i].value <= col[i - 1].value) return 0;
  const steps = col.slice(1).map((l, i) => l.value - col[i].value);
  const g = median(steps);
  if (g < 1) return 0;
  const multiples = steps.filter((d) => d > g && d % g === 0).length;
  const equal = steps.filter((d) => d === g).length;
  if (equal < LN_STEP_SHARE * Math.max(1, steps.length - multiples)) return 0;
  const pitch = col.slice(1).map((l, i) => (l.row.y - col[i].row.y) / (l.value - col[i].value));
  const mean = pitch.reduce((a, b) => a + b, 0) / pitch.length;
  const sd = Math.sqrt(pitch.reduce((a, b) => a + (b - mean) ** 2, 0) / pitch.length);
  if ((mean > 0 && sd / mean < LN_PITCH_CV) || col[0].value > rows) return g;
  // A heading, a figure or a display between two lines lengthens a step, never shortens one: the
  // pitch is steady when `LN_STEP_SHARE` of the steps keep the median pitch and none falls short.
  const m = median(pitch);
  const near = pitch.filter((p) => Math.abs(p - m) < LN_PITCH_CV * m).length;
  const short = pitch.some((p) => p <= (1 - LN_PITCH_CV) * m);
  return m > 0 && !short && near >= LN_STEP_SHARE * pitch.length ? g : 0;
}

/** Text on the outer side of a column, in the rows between its first label and its last. */
function textOutside(page: PageContent, col: LabelColumn): boolean {
  const own = new Set(col.labels.map((l) => l.word));
  const y0 = col.labels[0].row.y;
  const y1 = col.labels[col.labels.length - 1].row.y;
  const x0 = Math.min(...col.labels.map((l) => l.word.x0));
  const x1 = Math.max(...col.labels.map((l) => l.word.x1));
  return page.rows.some(
    (r) =>
      r.y >= y0 &&
      r.y <= y1 &&
      r.words.some((w) => !own.has(w) && (col.edge === "left" ? w.x1 <= x0 : w.x0 >= x1)),
  );
}

/**
 * A ruled table holds the labels: a horizontal rule lies across the column between
 * `LN_RULED_SHARE` of the pairs of labels that follow each other, or a lattice of `LN_RULED_ROWS`
 * rows or more encloses them all. Pleading paper has vertical rules beside its numbers and none
 * between them.
 */
function ruled(page: PageContent, labels: readonly LineLabel[]): boolean {
  const x0 = Math.min(...labels.map((l) => l.word.x0));
  const x1 = Math.max(...labels.map((l) => l.word.x1));
  const y0 = labels[0].row.y - labels[0].word.size;
  const y1 = labels[labels.length - 1].row.y;
  const across: Array<{ y: number; x0: number; x1: number }> = page.rules.map((r) => ({
    y: (r.y0 + r.y1) / 2,
    x0: r.x0,
    x1: r.x1,
  }));
  for (const g of page.lattices) {
    if (g.x0 <= x0 && g.x1 >= x1 && g.y0 <= y0 && g.y1 >= y1 && g.ys.length > LN_RULED_ROWS)
      return true;
    const hs = g.rules?.h ?? g.ys.map((y) => ({ x0: g.x0, y0: y, x1: g.x1, y1: y }));
    for (const h of hs) across.push({ y: (h.y0 + h.y1) / 2, x0: h.x0, x1: h.x1 });
  }
  const lines = across.filter((r) => r.x0 <= x1 && r.x1 >= x0);
  if (lines.length === 0) return false;
  let split = 0;
  for (let i = 1; i < labels.length; i++) {
    const a = labels[i - 1].row.y;
    const b = labels[i].row.y;
    if (lines.some((r) => r.y > a && r.y < b)) split++;
  }
  return split >= LN_RULED_SHARE * (labels.length - 1);
}

/** The label columns of a page. */
export function labelColumns(page: PageContent): LabelColumn[] {
  const found: LabelColumn[] = [];
  const all = candidates(page);
  for (const edge of ["left", "right"] as const) {
    let rest = all.filter((l) => l.edge === edge);
    // Labels at the left are set flush right, those at the right flush left; either is tried.
    const edges: Array<(l: LineLabel) => number> =
      edge === "left" ? [(l) => l.word.x1, (l) => l.word.x0] : [(l) => l.word.x0, (l) => l.word.x1];
    for (const edgeOf of edges)
      for (const cluster of clusters(rest, edgeOf)) {
        const labels = [...cluster].sort((a, b) => a.row.y - b.row.y);
        const step = sequenceStep(labels, page.rows.length);
        if (step === 0 || ruled(page, labels)) continue;
        found.push({ page: page.index, edge, x: median(labels.map(edgeOf)), labels, step });
        const used = new Set(cluster);
        rest = rest.filter((l) => !used.has(l));
      }
  }
  // A column with text on its outer side stands between two columns of text: taken only beside a
  // second column of the page, the other column's.
  const outside = found.filter((c) => textOutside(page, c));
  return outside.length === 0 || outside.length < found.length ? found : [];
}

/** Two columns stand at one place: the same edge, the same x within `tolX`. */
const samePlace = (a: LabelColumn, b: LabelColumn) =>
  a.edge === b.edge &&
  Math.abs(a.x - b.x) <= TOL_X_EM * Math.max(a.labels[0].word.size, b.labels[0].word.size);

/** The text of a row runs on to the row under it: it ends inside a sentence, and it ends in a
 * hyphen or the next opens in lower case. */
function runsOn(text: string, next: string): boolean {
  if (text === "" || next === "" || /[.?!:;…]["'”’)\]]*$/u.test(text)) return false;
  return /[-‐]$/u.test(text) || /^[\p{Ll}(,;]/u.test(next);
}

/** The row's text without the labels of the document. */
const besides = (row: Row, labels: ReadonlySet<Word>) =>
  rowText(row.words.filter((w) => !labels.has(w)));

/** The steps between the labels of a column that follow each other. */
const stepsOf = (col: LabelColumn) =>
  col.labels.slice(1).map((l, i) => l.value - col.labels[i].value);

/** The distance down the page between labels that follow each other, per unit of their values. */
const pitchOf = (labels: readonly LineLabel[]) =>
  median(labels.slice(1).map((l, i) => (l.row.y - labels[i].row.y) / (l.value - labels[i].value)));

/**
 * The step between the lines of text beside labels (rising down the page): the most common white
 * between two rows that follow each other from the first label to the last, of half the labels'
 * pitch or more (the parts of a formula, an index or a fraction above or below a line are no line
 * of their own); 0 for none.
 */
function lineStep(rows: readonly Row[], labels: readonly LineLabel[]): number {
  const pitch = pitchOf(labels);
  const a = rows.indexOf(labels[0].row);
  const b = rows.indexOf(labels[labels.length - 1].row);
  const whites: number[] = [];
  for (let k = a + 1; k <= b; k++) {
    const white = rows[k].y - rows[k - 1].y;
    if (white >= pitch / 2) whites.push(white);
  }
  return mode(whites, STEP_BIN_PT);
}

/**
 * Two labels that follow each other count the lines between them: `by` rows, or `by` steps of
 * the text's lines (`step`), which take in the empty lines Word numbers and the rows of a formula
 * that are no lines. Labels every `by` > 1 lines count them across a display (a formula set
 * apart, a line raised by its indices): more rows than `by` and more than `by` steps between
 * them, the parts of a formula among those rows (a row less than a step under the one before,
 * `LN_GRID_TOL` aside). The items of a list or the rows of a table that step by `by` hold a row
 * or a few each, and no such parts.
 */
function countsLines(
  rows: readonly Row[],
  a: LineLabel,
  b: LineLabel,
  by: number,
  step: number,
): boolean {
  if (b.value - a.value !== by) return false;
  const from = rows.indexOf(a.row);
  const to = rows.indexOf(b.row);
  if (to - from === by) return true;
  if (step <= 0) return false;
  const lines = (b.row.y - a.row.y) / step;
  if (Math.abs(lines - by) <= LN_GRID_TOL) return true;
  if (by === 1 || to - from <= by || lines < by - LN_GRID_TOL) return false;
  for (let k = from + 1; k <= to; k++)
    if (rows[k].y - rows[k - 1].y < (1 - LN_GRID_TOL) * step) return true;
  return false;
}

/** The box of a row's ink, top and bottom, as the words of its size set it. */
const inkOf = (y: number, size: number) => [y - ASCENT_EM * size, y + SEG_DESCENT_EM * size];

/**
 * The page with each row that is a number alone moved onto the line beside it whose box holds
 * more than `LN_HOLD_SHARE` of the number's (Word's small numbers on spaced lines stand above the
 * lines' baseline, rows of their own), when the number stands clear of that line's text on its
 * left or its right; null when no row moves.
 */
function onTheirLines(page: PageContent): PageContent | null {
  const host = new Map<Row, Row>();
  const lone = (r: Row | undefined) => r?.words.length === 1 && DIGITS.test(r.words[0].text);
  for (const [k, row] of page.rows.entries()) {
    if (!lone(row)) continue;
    const label = row.words[0];
    const [top, bottom] = inkOf(label.y, label.size);
    let best: Row | null = null;
    let most = LN_HOLD_SHARE * (bottom - top);
    for (const line of [page.rows[k - 1], page.rows[k + 1]]) {
      if (!line || lone(line)) continue;
      const [t, b] = inkOf(line.y, line.size);
      const gap = LN_GAP_EM * label.size;
      const clear =
        label.x1 + gap <= line.words[0].x0 ||
        label.x0 >= line.words[line.words.length - 1].x1 + gap;
      const overlap = Math.min(bottom, b) - Math.max(top, t);
      if (clear && overlap > most) {
        best = line;
        most = overlap;
      }
    }
    if (best) host.set(row, best);
  }
  if (host.size === 0) return null;
  const guests = new Map<Row, Word[]>();
  for (const [row, line] of host) guests.set(line, [...(guests.get(line) ?? []), ...row.words]);
  const rows = page.rows
    .filter((r) => !host.has(r))
    .map((r) => {
      const more = guests.get(r);
      return more ? { ...r, words: [...more, ...r.words].sort((a, b) => a.x0 - b.x0) } : r;
    });
  return { ...page, rows };
}

/**
 * The line numbers of a document. `context` are pages around the pages converted (a page range
 * with its neighbours): they give evidence, and nothing of them is changed. When none are found,
 * the pages are read again with each number that makes a row of its own on the line it stands
 * beside (`onTheirLines`).
 */
export function findLineNumbers(
  pages: readonly PageContent[],
  context: readonly PageContent[] = [],
): LineNumbering | null {
  const found = numberingOf(pages, context);
  if (found) return found;
  const moved = new Map<PageContent, PageContent>();
  for (const p of [...pages, ...context]) {
    const on = onTheirLines(p);
    if (on) moved.set(p, on);
  }
  if (moved.size === 0) return null;
  const view = (p: PageContent) => moved.get(p) ?? p;
  return numberingOf(pages.map(view), context.map(view));
}

/**
 * The words of a row that make the line beside a column: those on its inner side, short of the
 * next column of labels in the row (a page of two columns of text numbered each on its left).
 */
function lineOf(row: Row, col: LabelColumn, labels: ReadonlySet<Word>): Word[] {
  const x0 = Math.min(...col.labels.map((l) => l.word.x0));
  const x1 = Math.max(...col.labels.map((l) => l.word.x1));
  const ws = row.words;
  if (col.edge === "left") {
    const out: Word[] = [];
    for (const w of ws) {
      if (w.x0 <= x1) continue;
      if (labels.has(w)) {
        if (out.length) break;
        continue;
      }
      out.push(w);
    }
    return out;
  }
  const out: Word[] = [];
  for (let i = ws.length - 1; i >= 0; i--) {
    const w = ws[i];
    if (w.x1 >= x0) continue;
    if (labels.has(w)) {
      if (out.length) break;
      continue;
    }
    out.unshift(w);
  }
  return out;
}

/** The text column of lines beside labels: where they start and end, and their type size. */
function measureOf(lines: readonly Word[][]): { L: number; R: number; size: number } {
  const set = lines.filter((l) => l.length > 0);
  if (set.length === 0) return { L: 0, R: 0, size: 0 };
  return {
    L: Math.min(...set.map((l) => l[0].x0)),
    R: Math.max(...set.map((l) => l[l.length - 1].x1)),
    size: median(set.map((l) => l[0].size)),
  };
}

/**
 * A line of running text runs on to the line under it: its text runs on (`runsOn`), it stands
 * in a text column `LN_MEASURE_EM` wide or more, and it is full, the first word of the line under
 * it would not fit in the white at its end, or the line under it opens an enumeration of its
 * sentence (`… is amended—` over `(1) …`, which stops short by design). The items of a list and
 * the cells of a column, short of the measure, are no such lines.
 */
function runsOnLine(
  line: readonly Word[],
  next: readonly Word[],
  m: { L: number; R: number; size: number },
): boolean {
  if (line.length === 0 || next.length === 0 || m.R - m.L < LN_MEASURE_EM * m.size) return false;
  if (!runsOn(rowText(line), rowText(next))) return false;
  const first = next[0];
  return first.text.startsWith("(") || m.R - line[line.length - 1].x1 < first.x1 - first.x0;
}

/**
 * The columns at one place on their pages, each group the columns of one place: the same edge, the
 * same x within `tolX` of the group's first.
 */
function placesOf(cols: readonly LabelColumn[]): LabelColumn[][] {
  const out: LabelColumn[][] = [];
  for (const c of [...cols].sort((a, b) => a.x - b.x)) {
    const at = out.find((g) => samePlace(g[0], c));
    if (at) at.push(c);
    else out.push([c]);
  }
  return out;
}

/** The values of the columns of each page, by page. */
const setsOf = (cols: readonly LabelColumn[]) => {
  const pages = [...new Set(cols.map((c) => c.page))];
  return pages.map(
    (page) =>
      new Set(cols.filter((c) => c.page === page).flatMap((c) => c.labels.map((l) => l.value))),
  );
};

/**
 * The evidence of pleading paper beyond the blank labels: a page's worth of numbers on every page
 * (`LN_ONE_PAGE`), set at the pitch of the lines of text, not of a scale (`LN_PAPER_ROWS` lines
 * of text or fewer to a label), with text beside `LN_PAPER_TEXT` of them, and the paper's margin
 * drawn between them and the text (a rule along `LN_RULE_SHARE` of the column on `LN_PAGE_SHARE`
 * of its pages) or `LN_PAPER_PROSE` of its lines running on. A scale down a drawing (the depths
 * of a borehole log), the ticks of a chart, a form's numbered entries or a slide's big numbers
 * have one or more of these against them.
 */
function paperOf(
  cols: readonly LabelColumn[],
  pageOf: (index: number) => PageContent | undefined,
  words: ReadonlySet<Word>,
): boolean {
  if (!setsOf(cols).every((v) => v.size >= LN_ONE_PAGE)) return false;
  let labels = 0;
  let lines = 0;
  let slots = 0;
  let filled = 0;
  let rows = 0;
  let on = 0;
  let margin = 0;
  for (const c of cols) {
    const page = pageOf(c.page);
    if (!page) continue;
    const tol = LN_GRID_TOL * pitchOf(c.labels);
    const y0 = c.labels[0].row.y - tol;
    const y1 = c.labels[c.labels.length - 1].row.y + tol;
    const beside = page.rows
      .filter((r) => r.y >= y0 && r.y <= y1)
      .map((r) => ({ y: r.y, line: lineOf(r, c, words) }))
      .filter((r) => r.line.length > 0);
    labels += c.labels.length;
    lines += beside.length;
    for (const [i, l] of c.labels.entries()) {
      const from = l.row.y - tol;
      const to = i + 1 < c.labels.length ? c.labels[i + 1].row.y - tol : l.row.y + tol;
      slots++;
      if (beside.some((r) => r.y >= from && r.y < to)) filled++;
    }
    const m = measureOf(beside.map((r) => r.line));
    for (let i = 1; i < beside.length; i++) {
      rows++;
      if (runsOnLine(beside[i - 1].line, beside[i].line, m)) on++;
    }
    const lx0 = Math.min(...c.labels.map((l) => l.word.x0));
    const lx1 = Math.max(...c.labels.map((l) => l.word.x1));
    const ruled = page.vrules.some((v) => {
      const x = (v.x0 + v.x1) / 2;
      const between =
        c.edge === "left" ? x >= lx1 && (m.size === 0 || x <= m.L) : x <= lx0 && x >= m.R;
      return between && Math.min(v.y1, y1) - Math.max(v.y0, y0) >= LN_RULE_SHARE * (y1 - y0);
    });
    if (ruled) margin++;
  }
  return (
    labels > 0 &&
    lines <= LN_PAPER_ROWS * labels &&
    filled >= LN_PAPER_TEXT * slots &&
    (margin >= LN_PAGE_SHARE * cols.length || (rows > 0 && on >= LN_PAPER_PROSE * rows))
  );
}

/**
 * What the columns of one place are: the numbers of pleading paper (`furniture`), numbers that
 * count the lines (`lines`), or neither (null, a list's or a table's).
 */
function verdictOf(
  cols: readonly LabelColumn[],
  countBy: number,
  pageOf: (index: number) => PageContent | undefined,
  words: ReadonlySet<Word>,
): "furniture" | "lines" | null {
  // Pleading paper: rows with a number alone, the same numbers on every page: each page holds
  // `LN_EVERY_SHARE` of all the values printed (a label missed on a page aside).
  const labels = cols.flatMap((c) => c.labels);
  const blank = labels.filter((l) => besides(l.row, words) === "").length;
  const sets = setsOf(cols);
  const union = new Set(sets.flatMap((v) => [...v]));
  if (
    blank >= LN_BLANK_SHARE * labels.length &&
    sets.every((v) => v.size >= LN_EVERY_SHARE * union.size) &&
    paperOf(cols, pageOf, words)
  )
    return "furniture";

  let pairs = 0;
  let counted = 0;
  for (const c of cols) {
    const page = pageOf(c.page);
    if (!page) continue;
    const step = lineStep(page.rows, c.labels);
    for (let i = 1; i < c.labels.length; i++) {
      if (c.labels[i].value - c.labels[i - 1].value !== countBy) continue;
      pairs++;
      if (countsLines(page.rows, c.labels[i - 1], c.labels[i], countBy, step)) counted++;
    }
  }
  // Numbers that do not count the lines number the items of a list or the rows of a table, whose
  // text wraps under them.
  if (pairs === 0 || counted < (countBy > 1 ? LN_EVERY_SHARE_BY : LN_EVERY_SHARE) * pairs)
    return null;
  if (countBy > 1) return "lines";

  // Numbers through running text: the labelled lines run on to the line under them.
  let rows = 0;
  let on = 0;
  for (const c of cols) {
    const page = pageOf(c.page);
    if (!page) continue;
    const lines = c.labels.map((l) => lineOf(l.row, c, words));
    const m = measureOf(lines);
    for (const [i, l] of c.labels.entries()) {
      const next = page.rows[page.rows.indexOf(l.row) + 1];
      if (!next) continue;
      rows++;
      if (runsOnLine(lines[i], lineOf(next, c, words), m)) on++;
    }
  }
  // Numbers printed down every page, the same set and each value at one height (pleading
  // paper, a bill numbered afresh on each page), stand beside lines whatever they hold.
  const heights = new Map<number, number[]>();
  for (const l of labels) heights.set(l.value, [...(heights.get(l.value) ?? []), l.row.y]);
  const pitch = median(cols.map((c) => pitchOf(c.labels)));
  const level = labels.filter((l) => {
    const at = heights.get(l.value) ?? [];
    return (
      at.length > 1 && Math.abs(l.row.y - median(at)) <= LN_GRID_TOL * Math.min(pitch, l.word.size)
    );
  }).length;
  const paper =
    sets.length >= LN_PAGES &&
    sets.every((v) => v.size >= LN_ONE_PAGE && v.size >= LN_EVERY_SHARE * union.size) &&
    level >= LN_EVERY_SHARE * labels.length;
  return rows > 0 && on >= (paper ? LN_PAPER_PROSE : LN_PROSE) * rows ? "lines" : null;
}

/** The columns pass the document's tests of pages (`LN_PAGES`, `LN_PAGE_SHARE`) or of labels. */
function enough(cols: readonly LabelColumn[], one: boolean, pages: number): boolean {
  if (one) return cols.reduce((n, c) => n + c.labels.length, 0) >= LN_ONE_PAGE;
  return new Set(cols.map((c) => c.page)).size >= Math.max(LN_PAGES, LN_PAGE_SHARE * pages);
}

function numberingOf(
  pages: readonly PageContent[],
  context: readonly PageContent[],
): LineNumbering | null {
  const every = [...pages, ...context].sort((a, b) => a.index - b.index);
  const pageOf = (index: number) => every.find((p) => p.index === index);
  const columns = new Map(every.map((p) => [p.index, labelColumns(p)]));
  const all = [...columns.values()].flat();
  // Columns at a place another page has one at too (odd and even pages each at theirs).
  const placed = all.filter((c) => all.some((o) => o.page !== c.page && samePlace(c, o)));
  const one = every.length === 1;
  // A numbering counts by one step: a column whose labels step by another, not a multiple of it,
  // is the column of a table or a list at a place of its own.
  const found = one ? all : placed;
  const by = Math.max(1, median(found.flatMap(stepsOf)));
  const steady = found.filter((c) => c.step % by === 0);
  if (!enough(steady, one, every.length)) return null;
  const words = new Set(steady.flatMap((c) => c.labels.map((l) => l.word)));

  // The facts Word needs: the step, where each page starts, whether every line is counted.
  const countBy = Math.max(1, median(steady.flatMap(stepsOf)));
  // Each place is judged on its own columns, over all their pages: a table's column at a place of
  // its own neither goes with the numbers nor dilutes their count, and a page of one-line items
  // is carried by the other pages of its place. The places of the kind of the place with most
  // labels are kept.
  const judged = placesOf(steady)
    .map((cols) => ({ cols, verdict: verdictOf(cols, countBy, pageOf, words) }))
    .filter((p) => p.verdict !== null)
    .sort(
      (a, b) =>
        b.cols.reduce((n, c) => n + c.labels.length, 0) -
        a.cols.reduce((n, c) => n + c.labels.length, 0),
    );
  if (judged.length === 0) return null;
  const furniture = judged[0].verdict === "furniture";
  const kept = judged.filter((p) => p.verdict === judged[0].verdict).flatMap((p) => p.cols);
  if (!enough(kept, one, every.length)) return null;
  const labelled = [...new Set(kept.map((c) => c.page))];

  const byPage = labelled
    .sort((a, b) => a - b)
    .map((page) => {
      const cols = kept.filter((c) => c.page === page).sort((a, b) => a.x - b.x);
      const values = cols[0].labels.map((l) => l.value);
      return { page, first: values[0], last: values[values.length - 1] };
    });
  let restart: LineNumbering["restart"] = null;
  const at = new Map(byPage.map((p) => [p.page, p]));
  const after = byPage.filter((p) => at.has(p.page - 1));
  if (byPage.every((p) => p.first === 1 || p.first === countBy)) restart = "newPage";
  else if (
    after.length > 0 &&
    after.every((p) => p.first === (at.get(p.page - 1)?.last ?? Number.NaN) + countBy)
  )
    restart = "continuous";
  const everyLine = !furniture;

  // The pages converted: those with a column at the document's place lose their labels; those
  // with numbers at that place in no column keep them, and are listed.
  const own = new Set(pages.map((p) => p.index));
  const byWord = new Map<number, Set<Word>>();
  for (const c of kept) {
    if (!own.has(c.page)) continue;
    const set = byWord.get(c.page) ?? new Set<Word>();
    for (const l of c.labels) set.add(l.word);
    byWord.set(c.page, set);
  }
  const nearOf = (p: PageContent) =>
    candidates(p)
      .filter((l) =>
        kept.some(
          (c) =>
            c.edge === l.edge &&
            Math.abs((c.edge === "left" ? l.word.x1 : l.word.x0) - c.x) <= TOL_X_EM * l.word.size,
        ),
      )
      .sort((a, b) => a.row.y - b.row.y);
  // A page of fewer than LN_MIN lines (a bill's last page, a page of figures with a caption) has
  // too few labels for a column: they are labels when they start at the value the numbering gives
  // the page and count its lines. Going on from a page without labels, the value lies past the
  // last label before by a whole number of steps, and short of the first label after.
  for (const p of pages) {
    if (byWord.has(p.index) || furniture || !restart) continue;
    const near = nearOf(p);
    if (near.length === 0 || near.length >= LN_MIN) continue;
    const first = near[0].value;
    const before = byPage.filter((b) => b.page < p.index).at(-1);
    const next = byPage.find((b) => b.page > p.index);
    const fits =
      restart === "newPage"
        ? first === 1 || first === countBy
        : at.has(p.index - 1)
          ? first === (at.get(p.index - 1)?.last ?? Number.NaN) + countBy
          : before !== undefined &&
            first > before.last &&
            (first - before.last) % countBy === 0 &&
            (next === undefined || near[near.length - 1].value < next.first);
    if (!fits) continue;
    const step = lineStep(p.rows, near);
    if (near.every((l, i) => i === 0 || countsLines(p.rows, near[i - 1], l, countBy, step)))
      byWord.set(p.index, new Set(near.map((l) => l.word)));
  }
  const failed = pages
    .filter((p) => !byWord.has(p.index) && nearOf(p).length >= LN_MIN)
    .map((p) => p.index);
  if (byWord.size === 0) return null;
  return {
    pages: [...byWord.keys()].sort((a, b) => a - b),
    labels: byWord,
    restart: furniture ? null : restart,
    countBy,
    everyLine,
    furniture,
    failed,
  };
}

/** The pages without the labels: a row that was only a label is gone. */
export function withoutLabels(pages: PageContent[], numbering: LineNumbering): PageContent[] {
  return pages.map((p) => {
    const labels = numbering.labels.get(p.index);
    if (!labels) return p;
    return {
      ...p,
      rows: p.rows
        .map((r) =>
          r.words.some((w) => labels.has(w))
            ? { ...r, words: r.words.filter((w) => !labels.has(w)) }
            : r,
        )
        .filter((r) => r.words.length > 0),
    };
  });
}
