/**
 * Contents lists: the entries of a table of contents (or of a list of tables, figures or
 * appendices), each a title and the page it starts on. Found on the pages as read, before the
 * table zones (`stageA`), so that neither a drawn frame nor white strips make a table of them; a
 * list is a zone (`ContentsZone`): its words are no part of the page model, its box an obstacle,
 * and it is written as one paragraph an entry (`contentsParagraph` of _pdf-blocks.ts).
 *
 * **Items and lists.** A row piece is an item when it ends in a page token (one to four digits, a
 * roman numeral, `A-1`, `3-14`), not in a decimal (`1.2`), and has text before it. Items follow each
 * other in one list when their tokens' right edges agree within `CONTENTS_EDGE_EM` of their size,
 * each lower on the page; a list holds `CONTENTS_MIN` items or more. The item test and the edge
 * test are OpenDataLoader's (`TableOfContentsProcessor.java`, Apache-2.0, at commit
 * f4993de31bf677005e37071b880fdefb4934c499; Copyright 2025-2026 Hancom Inc.; the project's NOTICE:
 * Copyright 2025-2026 Hancom, Inc.), ported in its rules, not its code, as is ODL's joining of the
 * lines between two items to the item after them (wrapped titles).
 *
 * **Our tests besides.** The values are pages the document can have: a decimal one at most its page
 * count and `CONTENTS_FRONT`, a roman one at most `CONTENTS_ROMAN`, roman ones of one case. They do
 * not fall down the page on `CONTENTS_RISE` of the steps (an index, a price list) and go up at
 * least once (a column of one value); before each number stands a leader or white of
 * `CONTENTS_GAP_EM` (justified lines that end in a year do not), on all items but `CONTENTS_BARE`;
 * the items, their wrapped lines and the heads in a look of their own are `CONTENTS_ROWS` of the
 * rows of the list's box; a wrapped title is at most `CONTENTS_WRAP` lines. A leader inside a list is `LEADER_RE`, a word that ends in
 * four dots, two lone dots or more (`. . .`: the list makes three spaced dots a leader), or a glyph
 * the PDF maps to U+FFFD alone (InDesign's tab leaders), never a glyph nothing explains (its U+FFFD
 * stays in the title). A numberless line in another size or weight
 * than the item under it, or set off from it by white, is a head of the list (`Tables`,
 * `Appendixes`). Lines that hang under an item whose number stands on its title's only line
 * (indented past it and past the next item's start, ending clear of the numbers) go on in it, the
 * number set on a title's first line. Heads set in a column beside the list (`besideOf`), each with
 * its number alone at the list's edge level with its first line, are items before the entries
 * beside them, however many lines they wrap to. Left of a title, only pieces inside the list's column in the title's look and a
 * label (`Chapter 1`, `IV`) in any look are the entry's; a wrapped title's first line may hang its
 * label left of the column; a row between items that ends in a token at the list's edge but is
 * refused (text close after its number) cuts the list; an item far from the list's other lines at either end (a header
 * or footer) is none of it, nor is a row that comes back at the edge of a page next to it
 * (`skip`). Levels are the clusters of the items' distances from the number column (at most
 * `CONTENTS_LEVELS`), over the parts of one list on following pages, mirrored pages and columns;
 * with one distance, the depth of a leading number (`6.3.`). A picture that paints the list's lines
 * again is left out (`paintsEntries`).
 *
 * A tagged PDF's contents items (`Tag.item`) tell which lines are one entry.
 */

import { CAPTION_RE } from "./_pdf-figures.js";
import { SEG_DESCENT_EM, TOL_X_EM, centreInside, textBottom, textTop } from "./_pdf-geom.js";
import type { Box } from "./_pdf-geom.js";
import { LEADER_RE } from "./_pdf-lattice.js";
import { segmentWords, segments } from "./_pdf-lines.js";
import { median } from "./_pdf-metrics.js";
import type { Decision, Evidence } from "./_pdf-model.js";
import { romanValue } from "./_pdf-page-numbers.js";
import type { Glyph, PageContent, Row, Word } from "./_pdf-page.js";

/** The page numbers of one list agree on their right edges within this many em of their size. */
export const CONTENTS_EDGE_EM = 0.3;
/** A list holds this many items at least. */
export const CONTENTS_MIN = 3;
/** White before a page number with no leader, em of its size. */
export const CONTENTS_GAP_EM = 1.5;
/** At most this share of a list's items may have neither a leader nor that white before their number. */
export const CONTENTS_BARE = 0.25;
/** The values do not fall on this share of the steps from an item to the next. */
export const CONTENTS_RISE = 0.9;
/** The items and their wrapped lines are this share of the rows of the list's box at least. */
export const CONTENTS_ROWS = 0.8;
/** An item's title has at most this many lines. */
export const CONTENTS_WRAP = 6;
/** The levels of a list: at most this many left edges. */
export const CONTENTS_LEVELS = 4;
/** A line follows the one under it with no blank line between when the white is under this many sizes. */
export const CONTENTS_LINE_GAP = 1.2;
/** Two lines are in one size when their sizes differ by at most this, points. */
export const CONTENTS_SIZE_PT = 0.5;
/** Text after a page number on its row stands this many em of its size away at least (another column). */
export const CONTENTS_AFTER_EM = 3;
/**
 * Text closer after a page number is another column when this many rows above the list or under
 * it start where that text starts (the column's edge runs past the list).
 */
export const CONTENTS_EDGE_ROWS = 2;
/** A label left of an entry's title (`Chapter 1`, `Part II`, `4.2`) is at most this many words. */
export const CONTENTS_LABEL_WORDS = 3;
/**
 * A label starts at most this many em of the item's size left of its title (a narrow column of
 * labels; a column of text beside the list starts further away), or where another item's title
 * or label starts (`Appendix I` under `Letter`, `Appendix II` under it).
 */
export const CONTENTS_LABEL_EM = 10;
/**
 * An item at either end of a list is no part of it when the white between it and the nearest line
 * of the list is more than this many times the list's median step (a header or footer at the
 * number column).
 */
export const CONTENTS_APART = 2;
/**
 * A decimal page number of a list is at most the document's page count and this many more (pages
 * the PDF lacks: a contents page saved apart from a short report, plates, covers); a list with a
 * larger one is no contents list (years, counts).
 */
export const CONTENTS_FRONT = 50;
/** A roman page number is at most this (`lx`): front matter is short; `mm`, `cm`, `DC` are no pages. */
export const CONTENTS_ROMAN = 60;
/**
 * A picture inside a list's box paints its lines again (a stencil mask over an entry) when the
 * boxes of the list's words cover this share of its area at least, and it is no taller than two
 * of the list's line steps.
 */
export const CONTENTS_PAINTED = 0.5;
/**
 * A head set beside a list (a column of chapter and appendix titles left of the entries) stands
 * level with its page number, or with the first entry under it: the ink of the two lines overlaps
 * by this share of the shorter one's height at least.
 */
export const CONTENTS_LEVEL = 0.5;
/** A line of a head beside a list goes on from the line above when the white between them is under this many em of its size. */
export const CONTENTS_SIDE_GAP = 0.5;
/** A column of heads beside a list holds this many heads with a page number at least. */
export const CONTENTS_SIDE_HEADS = 2;

/** A page token as a contents list prints it, with what orders it. */
export interface PageRef {
  text: string;
  /** "decimal", "roman", or the prefix of `A-1` / `3-14` ("A-", "3-"). */
  kind: string;
  value: number;
}

/** An entry of a list: an item with its page number, or a head of the list (no number). */
export interface ContentsEntry {
  /** The lines of its text, top down; each the pieces of one row, left to right; leaders out. */
  lines: Word[][][];
  /** The page number as printed; null for a head and for a tagged item that prints none. */
  number: Word | null;
  ref: PageRef | null;
  /** Leader glyphs between the title and the number, as words: written as a tab's leader. */
  leaders: Word[];
  /** 1 to CONTENTS_LEVELS for an item; 0 for a head. */
  level: number;
  /** The left edge of its first line. */
  x0: number;
  /** The page an internal link over it leads to (0-based); null for none. */
  to: number | null;
}

export interface ContentsZone {
  readonly kind: "contents";
  readonly box: Box;
  readonly found: Decision<"numbers">;
  readonly entries: ContentsEntry[];
  /** The right edge of the number column. */
  readonly right: number;
  /** Most items have a leader before their number: the tab to it is written with dots. */
  readonly leaders: boolean;
  /** The words of the page the list takes (whole words of `PageContent.rows`). */
  readonly words: readonly Word[];
  /** A zone has no caption; here so that every zone can be asked for one. */
  readonly caption: null;
}

/* ------------------------------------------------------------------ tokens and leaders */

/**
 * A glyph of a leader: a dot, or a glyph the PDF's own map gives as U+FFFD alone (InDesign's tab
 * leaders map the whole leader, one glyph, to a run of U+FFFD). A glyph nothing explains
 * (`unmapped`) reads U+FFFD too, but it holds the place of a character: it is never a leader, so
 * that a word of lost glyphs stays in its title and keeps its marks.
 */
const leaderGlyph = (g: Glyph) => /^[.·∙•…]$/u.test(g.c) || (!g.unmapped && /^\uFFFD+$/u.test(g.c));
/** The characters of some glyphs: a leader is four of them or more. */
const charsOf = (glyphs: readonly Glyph[]) => glyphs.reduce((n, g) => n + g.c.length, 0);
/** A word of four U+FFFD or more, all leader glyphs, is a leader, as one of dots (`LEADER_RE`) is. */
const leaderWord = (w: Word) => /^\uFFFD{4,}$/u.test(w.text) && w.glyphs.every(leaderGlyph);
/** The end of a word that is a page token: digits, a roman numeral, or `A-1`, `3-14`. */
const TOKEN = /^(?:[1-9]\d{0,3}|[ivxlcdm]+|[IVXLCDM]+|[A-Z]-[1-9]\d{0,2}|[1-9]\d?-[1-9]\d{0,2})$/u;

/** The page token `text` is, or null; a roman numeral above CONTENTS_ROMAN is none. */
export function pageRef(text: string): PageRef | null {
  if (!TOKEN.test(text)) return null;
  if (/^\d+$/.test(text)) return { text, kind: "decimal", value: Number(text) };
  const dash = text.indexOf("-");
  if (dash > 0) return { text, kind: text.slice(0, dash + 1), value: Number(text.slice(dash + 1)) };
  const r = romanValue(text);
  return r === null || r > CONTENTS_ROMAN ? null : { text, kind: "roman", value: r };
}

/** A word of some of the glyphs of `w`, in their order. */
function pieceOf(w: Word, glyphs: Glyph[]): Word {
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let text = "";
  for (const g of glyphs) {
    x0 = Math.min(x0, g.x);
    x1 = Math.max(x1, g.x + g.w);
    text += g.c;
  }
  return { glyphs, x0, x1, y: w.y, size: w.size, text, ...(w.tag ? { tag: w.tag } : {}) };
}

/** The word is a leader (dots or an ellipsis), or a lone dot. */
const isLeader = (w: Word) => LEADER_RE.test(w.text) || leaderWord(w);
const isDot = (w: Word) => w.text === "." || w.text === "·";

/**
 * A word cut where it ends: its text, the leader after it (four dots or more) and the page token
 * after that (`PURPOSE.......1`, `......14`, `Function....9`). Null when it holds no glued leader.
 */
function cutGlued(w: Word): { text: Word | null; dots: Word; number: Word | null } | null {
  if (w.atom) return null;
  const g = w.glyphs;
  let k = g.length;
  while (k > 0 && /^[0-9A-Za-z-]$/.test(g[k - 1].c)) k--;
  const tail = g
    .slice(k)
    .map((x) => x.c)
    .join("");
  if (tail && !pageRef(tail)) return null;
  let d = k;
  while (d > 0 && leaderGlyph(g[d - 1])) d--;
  if (charsOf(g.slice(d, k)) < 4) return null;
  return {
    text: d > 0 ? pieceOf(w, g.slice(0, d)) : null,
    dots: pieceOf(w, g.slice(d, k)),
    number: k < g.length ? pieceOf(w, g.slice(k)) : null,
  };
}

/** The last character of a page token: a digit or a roman numeral's letter (`TOKEN`). */
const TOKEN_END = /^[0-9ivxlcdmIVXLCDM]$/u;

/**
 * The word can end an item: it is a page token, or it may hold a glued leader and token
 * (`cutGlued`: it ends in a glyph that can end a token and holds a leader's glyph). A row with no
 * such word has no candidate.
 */
function mayEndItem(w: Word): boolean {
  if (pageRef(w.text)) return true;
  const g = w.glyphs;
  if (w.atom || g.length < 2 || !TOKEN_END.test(g[g.length - 1].c)) return false;
  return g.some(leaderGlyph);
}

/* ------------------------------------------------------------------ candidates */

/** A row piece that ends in a page token: an item, before the lists are known. */
interface Candidate {
  row: Row;
  /** The pieces of its row left of the number, from the nearest leftwards, words as written. */
  before: Word[][];
  number: Word;
  ref: PageRef;
  leaders: Word[];
  /** A leader or white of CONTENTS_GAP_EM stands before the number. */
  apart: boolean;
  /** Where the number's right edge is, and its size. */
  right: number;
  size: number;
  /** The whole words of the row it uses. */
  taken: Word[];
  /**
   * Where text closer than CONTENTS_AFTER_EM after the number starts: another column when that
   * column's edge runs past the list, else the row is refused (a table's cell). Null for none.
   */
  close: number | null;
  /** The lines of a head beside the list whose number this is (`besideOf`), top down. */
  side?: Word[][];
}

const lettered = (words: readonly Word[]) => words.some((w) => /\p{L}/u.test(w.text));

/** The end of a label: a number (`4.2.`, `A-1`), a roman numeral or a letter (`B`, `(c)`). */
const LABEL_END =
  /^\(?(?:(?:[A-Z][.-])?\d+(?:[.-]\d+)*|[ivxlcdm]+|[IVXLCDM]+|\p{Lu})[.:)]?$|^\(?\p{Ll}[.)]$/u;

/**
 * A piece left of a title that is the entry's label, in whatever look: at most
 * CONTENTS_LABEL_WORDS words, the last a number, a roman numeral or a single letter.
 */
function isLabel(piece: readonly Word[]): boolean {
  if (piece.length === 0 || piece.length > CONTENTS_LABEL_WORDS) return false;
  const last = piece[piece.length - 1].text;
  if (!LABEL_END.test(last)) return false;
  const bare = last.replace(/^\(|[.:)]$/gu, "");
  return bare.length === 1 || !/^[ivxlcdm]+$/iu.test(bare) || romanValue(bare) !== null;
}

/**
 * The candidates of a row: each piece (`segments`) whose last word is a page token, or a word with
 * a glued leader and token, with text before it in its own piece or the pieces left of it.
 */
function candidatesOf(row: Row, skip: (w: Word) => boolean): Candidate[] {
  const words = row.words.filter((w) => !skip(w));
  if (!words.some(mayEndItem)) return [];
  if (words.length < 2) {
    const only = words[0] && cutGlued(words[0]);
    if (!only?.number) return [];
  }
  const pieces = segmentWords(row, words);
  const out: Candidate[] = [];
  let from = 0;
  for (const [k, piece] of pieces.entries()) {
    const last = piece[piece.length - 1];
    const glued = cutGlued(last);
    let number: Word | null = null;
    let leaders: Word[] = [];
    let head: Word[] = piece.slice(0, -1);
    if (glued?.number) {
      number = glued.number;
      leaders = [glued.dots];
      if (glued.text) head = [...head, glued.text];
    } else if (pageRef(last.text) && !glued) number = last;
    if (!number) continue;
    const before: Word[][] = [head];
    for (let j = k - 1; j >= from; j--) before.push(pieces[j]);
    // Leaders between the text and the number, in the number's piece or the pieces before it:
    // dot words, two lone dots or more, and the dots a word ends in (four or more).
    while (before.length) {
      const near = before[0];
      let end = near.length;
      while (end > 0 && isLeader(near[end - 1])) end--;
      let dots = end;
      while (dots > 0 && isDot(near[dots - 1])) dots--;
      if (end - dots >= 2) end = dots;
      leaders = [...near.slice(end), ...leaders];
      let rest = near.slice(0, end);
      const tail = rest[rest.length - 1];
      if (tail && /[.·…\uFFFD]{4,}$/u.test(tail.text) && !tail.atom) {
        const g = tail.glyphs;
        let d = g.length;
        while (d > 0 && leaderGlyph(g[d - 1])) d--;
        if (d > 0 && charsOf(g.slice(d)) >= 4) {
          rest = [...rest.slice(0, -1), pieceOf(tail, g.slice(0, d))];
          leaders = [pieceOf(tail, g.slice(d)), ...leaders];
        }
      }
      if (rest.length) {
        before[0] = rest;
        break;
      }
      before.shift();
    }
    // A row of numbers is a table's: the text before a number holds letters, and no piece of
    // it is a number alone but the first (a section's number, `1⇥PURPOSE`).
    const text = before.flat();
    // A row of a leader and a number alone ends the title on the lines above it.
    if (text.length === 0 && leaders.length > 0 && k === 0) {
      out.push({
        row,
        before: [],
        number,
        ref: pageRef(number.text) as PageRef,
        leaders,
        apart: true,
        right: number.x1,
        size: number.size || row.size,
        taken: piece,
        close: null,
      });
      from = k + 1;
      continue;
    }
    const lone = (p: Word[]) => p.length === 1 && pageRef(p[0].text) !== null;
    if (!lettered(text) || before.slice(0, -1).some(lone)) continue;
    const prev = before[0]?.[before[0].length - 1] ?? null;
    const white = prev ? number.x0 - prev.x1 : 0;
    const size = number.size || row.size;
    const apart = leaders.length > 0 || white >= CONTENTS_GAP_EM * size;
    // A number with a figure after it at any distance is a table's cell, not the end of an entry:
    // a list's row goes on only with another entry. So is a number with text close after it,
    // unless the number is set apart and that text is another column (`close`, `listZone`).
    const after = pieces[k + 1];
    const next = after?.[0];
    const figure =
      after && !lettered(after) && !after.some((w) => isLeader(w) || isDot(w) || cutGlued(w));
    const close = next && next.x0 - number.x1 < CONTENTS_AFTER_EM * size ? next.x0 : null;
    if (next && (figure || (close !== null && !apart))) {
      if (apart) from = k + 1;
      continue;
    }
    out.push({
      row,
      before,
      number,
      ref: pageRef(number.text) as PageRef,
      leaders,
      apart,
      right: number.x1,
      size,
      taken: pieces.slice(from, k + 1).flat(),
      close,
    });
    // An entry set apart ends what the next one on the row may take (a second column); a
    // number in a title (`Appendix I`) does not.
    if (apart) from = k + 1;
  }
  return out;
}

/* ------------------------------------------------------------------ lists */

const sizeOf = (words: readonly Word[]) => median(words.map((w) => w.size));
const boldOf = (words: readonly Word[]) => {
  let bold = 0;
  let all = 0;
  for (const w of words)
    for (const g of w.glyphs) {
      all++;
      if (g.style.bold) bold++;
    }
  return all > 0 && bold / all >= 0.5;
};
const boxOfWords = (words: readonly Word[]): Box => {
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const w of words) {
    x0 = Math.min(x0, w.x0);
    x1 = Math.max(x1, w.x1);
    y0 = Math.min(y0, textTop(w.y, w.size));
    y1 = Math.max(y1, textBottom(w.y, w.size, SEG_DESCENT_EM));
  }
  return { x0, x1, y0, y1 };
};

const test = (rule: string, value: number, limit: number, unit: Evidence["unit"], pass: boolean) =>
  ({ rule, value, limit, unit, pass }) satisfies Evidence;

/**
 * The steps from an item to the next on which the value does not fall (`share`, of all steps) and
 * those on which it goes up (`rises`): steps between tokens of one kind, with no head of the list
 * between them (a list of tables after a list of figures starts again).
 */
function risesOf(entries: readonly ContentsEntry[]): { share: number; rises: number } {
  let steps = 0;
  let rising = 0;
  let rises = 0;
  let prev: PageRef | null = null;
  for (const e of entries) {
    if (!e.ref) {
      prev = null;
      continue;
    }
    if (prev && prev.kind === e.ref.kind) {
      steps++;
      if (e.ref.value >= prev.value) rising++;
      if (e.ref.value > prev.value) rises++;
    }
    prev = e.ref;
  }
  return { share: steps ? rising / steps : 1, rises };
}

/** What a list of one page is made of before its zone is built. */
interface PageList {
  items: Candidate[];
  right: number;
  /** The heads beside the list, once looked for (`besideOf`). */
  beside?: Beside;
}

/** The heads in a column beside a list: all their words, and those that print no number. */
interface Beside {
  words: ReadonlySet<Word>;
  /** Heads with no number of their own (`Figures` over a list of figures): each its lines. */
  bare: Word[][][];
}

/** The top and bottom of the ink of some words. */
function extentOf(words: readonly Word[]): { top: number; bottom: number } {
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const w of words) {
    top = Math.min(top, textTop(w.y, w.size));
    bottom = Math.max(bottom, textBottom(w.y, w.size, SEG_DESCENT_EM));
  }
  return { top, bottom };
}

/** Two lines stand level: their ink overlaps by CONTENTS_LEVEL of the shorter one's height. */
function levelWith(a: readonly Word[], b: readonly Word[]): boolean {
  const [p, q] = [extentOf(a), extentOf(b)];
  const shorter = Math.min(p.bottom - p.top, q.bottom - q.top);
  return Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) >= CONTENTS_LEVEL * shorter;
}

/**
 * The list with the heads set in a column beside it, left of its titles past a gutter (GAO's
 * reports of the 1990s: `Appendix I / Concerns Regarding / Fund Policies` on the left, its
 * sections on the right). A head is a block of lines in one look, each under the one before with
 * less than CONTENTS_SIDE_GAP of white; its page number stands alone on a row at the list's number
 * edge, level with the head's first line, and the head is an item of the list whose title is the
 * block, however many lines it wraps to (a narrow column of large type: `Chapter 4` and eight
 * lines). A block level with an entry of the list that prints no number of its own heads the entries
 * beside it (`Figures`). CONTENTS_SIDE_HEADS numbered heads at least make such a column; else, and
 * once looked for, null. The list's own items are read again without the heads' words.
 */
function besideOf(
  page: PageContent,
  list: PageList,
  free: (w: Word) => boolean,
  tolX: number,
): PageList | null {
  const items = list.items;
  const size = median(items.map((c) => c.size));
  const left = Math.min(...items.map((c) => c.before[0]?.[0].x0 ?? Number.POSITIVE_INFINITY));
  if (!Number.isFinite(left)) return null;
  const numbers = new Set(items.map((c) => c.number));
  // The lines of the column left of the titles: the pieces of rows that end a gutter before them.
  const lines = page.rows
    .flatMap((r) =>
      segments(r, r.words.filter(free))
        .filter((s) => s.words.length > 0 && s.x1 < left - CONTENTS_GAP_EM * size)
        .map((s) => s.words),
    )
    .sort((a, b) => a[0].y - b[0].y);
  if (lines.length === 0) return null;
  const inSide = new Set(lines.flat());
  // Numbers alone on their rows at the list's edge, each level with a line of that column.
  const headOf = new Map<Word[], Word>();
  for (const r of page.rows) {
    const ws = r.words.filter((w) => free(w) && !inSide.has(w));
    const n = ws.length === 1 ? ws[0] : null;
    if (!n || numbers.has(n) || !pageRef(n.text)) continue;
    if (Math.abs(n.x1 - list.right) > CONTENTS_EDGE_EM * (n.size || r.size)) continue;
    const line = lines.find((l) => !headOf.has(l) && levelWith(l, [n]));
    if (line) headOf.set(line, n);
  }
  if (headOf.size < CONTENTS_SIDE_HEADS) return null;
  // The blocks of lines, top down from the first head.
  const firsts = items.map((c) => c.before[0] ?? [c.number]);
  const blocks: { lines: Word[][]; number: Word | null }[] = [];
  let open: { lines: Word[][]; number: Word | null } | null = null;
  const headLook = lookOf([...headOf.keys()][0]);
  for (const line of lines) {
    const number = headOf.get(line) ?? null;
    const last = open?.lines[open.lines.length - 1];
    const look = lookOf(line);
    const goesOn =
      open !== null &&
      last !== undefined &&
      number === null &&
      Math.abs(line[0].x0 - open.lines[0][0].x0) <= tolX &&
      alike(look, lookOf(last)) &&
      extentOf(line).top - extentOf(last).bottom < CONTENTS_SIDE_GAP * look.size;
    if (goesOn) {
      open?.lines.push(line);
      continue;
    }
    open = null;
    const heads =
      number !== null || (alike(look, headLook) && firsts.some((f) => levelWith(f, line)));
    if (!heads || (blocks.length === 0 && number === null)) continue;
    open = { lines: [line], number };
    blocks.push(open);
  }
  const words = new Set(blocks.flatMap((b) => b.lines.flat()));
  const out: Candidate[] = [];
  // The list's own items without the heads' words.
  for (const c of items) {
    const again = candidatesOf(c.row, (w) => !free(w) || words.has(w)).find(
      (d) => d.number.x1 === c.number.x1 && d.number.text === c.number.text,
    );
    if (again) out.push(again);
  }
  for (const b of blocks) {
    const n = b.number;
    if (!n) continue;
    const row = page.rows.find((r) => r.words.includes(n)) as Row;
    const ref = pageRef(n.text) as PageRef;
    out.push({
      row,
      before: [],
      number: n,
      ref,
      leaders: [],
      apart: true,
      right: n.x1,
      size: n.size || row.size,
      taken: [n],
      close: null,
      side: b.lines,
    });
  }
  out.sort((a, b) => a.row.y - b.row.y);
  return {
    items: out,
    right: Math.max(...out.map((c) => c.right)),
    beside: { words, bare: blocks.filter((b) => !b.number).map((b) => b.lines) },
  };
}

/** The candidates of a page in lists: one list for each number column, top down. */
function columnsOf(cands: readonly Candidate[]): PageList[] {
  const lists: PageList[] = [];
  for (const c of cands) {
    const tol = CONTENTS_EDGE_EM * c.size;
    const open = lists.find((l) => Math.abs(l.items[l.items.length - 1].right - c.right) <= tol);
    if (open && open.items[open.items.length - 1].row.y < c.row.y) {
      open.items.push(c);
      open.right = Math.max(open.right, c.right);
    } else lists.push({ items: [c], right: c.right });
  }
  return lists.filter((l) => l.items.length >= CONTENTS_MIN);
}

/**
 * The contents lists of a page (`skip`: words already taken by something else, or a header or
 * footer, which no list uses) of a document of `pages` pages (the whole PDF's, for a range). Each
 * list is a zone; its items are all of level 1 until `levelLists` sets them.
 */
export function findContents(
  page: PageContent,
  skip: (w: Word) => boolean,
  pages: number,
): ContentsZone[] {
  const free = (w: Word) =>
    !skip(w) && !w.tag?.table && !w.glyphs.some((g) => g.artifact) && w.text.trim() !== "";
  // A number in another cell of a drawn lattice than its text is a table's.
  const ruled = (c: Candidate) =>
    page.lattices.some((g) => {
      const n = c.number;
      const start = c.before[c.before.length - 1]?.[0].x0 ?? n.x0;
      return (
        n.x0 >= g.x0 &&
        n.x1 <= g.x1 &&
        n.y >= g.y0 &&
        n.y <= g.y1 &&
        g.xs.some((x) => x > start && x < n.x0)
      );
    });
  const cands = page.rows.flatMap((r) => candidatesOf(r, (w) => !free(w))).filter((c) => !ruled(c));
  if (cands.length < CONTENTS_MIN) return [];
  const tolX = TOL_X_EM * (page.metrics.em || 10);
  const used = new Set<Word>();
  const open = (w: Word) => free(w) && !used.has(w);
  // The zones of a list, top down: those of its reading with heads beside it when that reading
  // gives one, else those of the list as it is; a list cut in parts gives the zones of its parts.
  const zonesOf = (list: PageList): ContentsZone[] => {
    if (!list.beside) {
      const beside = besideOf(page, list, open, tolX);
      list.beside = { words: new Set(), bare: [] };
      // A refused reading takes no word, so the list as it is is read on the same page.
      const zones = beside ? zonesOf(beside) : [];
      if (zones.length) return zones;
    }
    const zone = listZone(page, list, open, tolX, pages);
    if (Array.isArray(zone)) return zone.flatMap(zonesOf);
    if (!zone) return [];
    for (const w of zone.words) used.add(w);
    return [zone];
  };
  return columnsOf(cands).flatMap(zonesOf);
}

/**
 * The picture paints some lines of the list again (the masks a word processor draws over each
 * entry): its centre is in the list's box, it is no taller than two of the list's line steps, and
 * the boxes of the list's words cover CONTENTS_PAINTED of its area. A picture behind the list, a
 * logo beside its entries or a page's scan is none.
 */
export function paintsEntries(p: Box, zone: ContentsZone): boolean {
  if (!centreInside(p, zone.box)) return false;
  const ys = [...new Set(zone.words.map((w) => Math.round(w.y)))].sort((a, b) => a - b);
  const steps = ys.slice(1).map((y, k) => y - ys[k]);
  const step = steps.length ? median(steps) : sizeOf(zone.words);
  if (p.y1 - p.y0 > 2 * step) return false;
  const area = (p.x1 - p.x0) * (p.y1 - p.y0);
  if (area <= 0) return false;
  let covered = 0;
  for (const w of zone.words) {
    const dx = Math.min(p.x1, w.x1) - Math.max(p.x0, w.x0);
    const dy =
      Math.min(p.y1, textBottom(w.y, w.size, SEG_DESCENT_EM)) -
      Math.max(p.y0, textTop(w.y, w.size));
    if (dx > 0 && dy > 0) covered += dx * dy;
  }
  return covered >= CONTENTS_PAINTED * area;
}

/** The page the first internal link over one of the words leads to; null for none. */
function linkOf(page: PageContent, words: readonly Word[]): number | null {
  for (const w of words) {
    const cx = (w.x0 + w.x1) / 2;
    const link = page.links?.find(
      (l) => l.to && cx >= l.x0 && cx <= l.x1 && w.y >= l.y0 - 1 && w.y <= l.y1 + 2,
    );
    if (link?.to) return link.to.page;
  }
  return null;
}

/** The look of some words: their size and whether most of their glyphs are bold. */
const lookOf = (words: readonly Word[]) => ({ size: sizeOf(words), bold: boldOf(words) });
/** The size of some words and whether they are bold. */
type Look = ReturnType<typeof lookOf>;
/** Two looks are one: sizes within CONTENTS_SIZE_PT, both bold or neither. */
const alike = (p: Look, q: Look) =>
  Math.abs(p.size - q.size) <= CONTENTS_SIZE_PT && p.bold === q.bold;

/**
 * The zone of one number column; null when a test refuses it; or the parts it splits into where a
 * line of the page runs across the list's left edge between two of its items.
 */
function listZone(
  page: PageContent,
  list: PageList,
  open: (w: Word) => boolean,
  tolX: number,
  pages: number,
): ContentsZone | PageList[] | null {
  const all = list.items;
  const beside = list.beside;
  // The words of the heads beside the list are theirs alone.
  const free = (w: Word) => open(w) && !beside?.words.has(w);
  // Text close after a number is another column when CONTENTS_EDGE_ROWS rows above the list or
  // under it start where it starts (that column's edge runs past the list); else the row is a
  // table's, and the list is cut there into the parts between such rows.
  const first = all[0].row.y;
  const last = all[all.length - 1].row.y;
  const piecesFree = (row: Row) => segments(row, row.words.filter(free));
  const past = page.rows.filter((r) => (r.y < first || r.y > last) && r.words.some(free));
  const edgeRuns = (x: number) =>
    past.filter((r) => piecesFree(r).some((s) => Math.abs(s.x0 - x) <= tolX)).length >=
    CONTENTS_EDGE_ROWS;
  const refused = all.map((c) => c.close !== null && !edgeRuns(c.close));
  if (refused.some(Boolean)) {
    const parts: PageList[] = [];
    let start = 0;
    for (let k = 0; k <= all.length; k++) {
      if (k < all.length && !refused[k]) continue;
      const part = all.slice(start, k);
      if (part.length >= CONTENTS_MIN)
        parts.push({ items: part, right: Math.max(...part.map((c) => c.right)), beside });
      start = k + 1;
    }
    return parts;
  }

  // A list starts and ends with an entry set apart: lines before or after the list that end in a
  // token at its edge (justified text that ends in a year) are no part of it. Nor is an item that
  // stands far from the list's other lines (a header or a footer whose number ends at its edge).
  let from = 0;
  let to = all.length;
  const trim = () => {
    while (from < to && !all[from].apart) from++;
    while (to > from && !all[to - 1].apart) to--;
  };
  trim();
  const steps: number[] = [];
  for (let k = from + 1; k < to; k++) steps.push(all[k].row.y - all[k - 1].row.y);
  const step = steps.length ? median(steps) : 0;
  const spanX0 = Math.min(...all.map((c) => c.before[0]?.[0].x0 ?? c.number.x0));
  const spanX1 = Math.max(...all.map((c) => c.right));
  // A row that holds a line of a head beside the list is the list's too.
  const inSpan = (r: Row) =>
    r.words.some(
      (w) => (free(w) && w.x1 >= spanX0 && w.x0 <= spanX1) || (open(w) && beside?.words.has(w)),
    );
  /** The white between an item's row and the nearest row of the list above it (-1) or under it (1). */
  const reach = (c: Candidate, dir: -1 | 1) => {
    for (let j = page.rows.indexOf(c.row) + dir; j >= 0 && j < page.rows.length; j += dir) {
      const r = page.rows[j];
      if (!inSpan(r)) continue;
      const [upper, lower] = dir < 0 ? [r, c.row] : [c.row, r];
      return textTop(lower.y, lower.size) - textBottom(upper.y, upper.size, SEG_DESCENT_EM);
    }
    return Number.POSITIVE_INFINITY;
  };
  if (step > 0) {
    while (to - from > 1 && reach(all[to - 1], -1) > CONTENTS_APART * step) to--;
    while (to - from > 1 && reach(all[from], 1) > CONTENTS_APART * step) from++;
    trim();
  }
  const items = all.slice(from, to);
  if (items.length < CONTENTS_MIN) return null;
  const bare = items.filter((c) => !c.apart).length;
  const evidence: Evidence[] = [
    test("items", items.length, CONTENTS_MIN, "count", true),
    test(
      "no leader nor white",
      bare / items.length,
      CONTENTS_BARE,
      "ratio",
      bare <= CONTENTS_BARE * items.length,
    ),
  ];
  // The values are pages the document can have: no decimal one past its page count and
  // CONTENTS_FRONT more (a year, a count), roman ones of one case (front matter prints one).
  const highest = Math.max(0, ...items.map((c) => (c.ref.kind === "decimal" ? c.ref.value : 0)));
  evidence.push(
    test("pages", highest, pages + CONTENTS_FRONT, "count", highest <= pages + CONTENTS_FRONT),
  );
  const cases = new Set(
    items.flatMap((c) => (c.ref.kind === "roman" ? [c.ref.text === c.ref.text.toLowerCase()] : [])),
  );
  evidence.push(test("roman cases", cases.size, 1, "count", cases.size <= 1));
  if (evidence.some((e) => !e.pass)) return null;

  // An item's text: the piece before its number, the pieces left of it that start inside the
  // list's column (no further left than the least start of those pieces over the items: prose of a
  // column beside the list starts left of every title) in the look of that piece (a title's last
  // line set in two pieces), and the labels left of them (`Chapter 1`, `IV`) in whatever look; any
  // other piece to the left is not the entry's, and the item starts at its title.
  const column = Math.min(...items.map((c) => c.before[0]?.[0].x0 ?? Number.POSITIVE_INFINITY));
  const sameLook = (a: readonly Word[], b: readonly Word[]) => {
    const [p, q] = [lookOf(a), lookOf(b)];
    return Math.abs(p.size - q.size) <= CONTENTS_SIZE_PT && p.bold === q.bold;
  };
  /** The pieces of an item's title, and the label-shaped pieces left of them in order. */
  const split = items.map((c) => {
    if (!c.before.length) return { title: [] as Word[][], labels: [] as Word[][] };
    const [near, ...rest] = c.before;
    const title: Word[][] = [near];
    let k = 0;
    while (k < rest.length && rest[k][0].x0 >= column - tolX && sameLook(rest[k], near))
      title.unshift(rest[k++]);
    const labels: Word[][] = [];
    while (k < rest.length && isLabel(rest[k])) labels.push(rest[k++]);
    return { title, labels };
  });
  // A label joins when it starts within CONTENTS_LABEL_EM of its title, or where another item's
  // title or a label already taken starts (`Appendix I` under `Letter`), to a fixed point; the
  // first labels of half the items and CONTENTS_MIN at least that start at one edge are a column
  // of labels. Two label-shaped ends of lines of a column beside the list do not vouch for each
  // other.
  const titleStarts = split.map((t) => t.title[0]?.[0].x0 ?? Number.NaN);
  const accepted = split.map(() => 0);
  for (const [k, t] of split.entries()) {
    const x = t.labels[0]?.[0].x0;
    if (x === undefined) continue;
    const at = split.filter((u) => u.labels[0] && Math.abs(u.labels[0][0].x0 - x) <= tolX).length;
    if (at >= Math.max(CONTENTS_MIN, items.length / 2)) accepted[k] = 1;
  }
  const acceptedStarts = () =>
    split.flatMap((t, j) => t.labels.slice(0, accepted[j]).map((p) => ({ j, x: p[0].x0 })));
  for (let grew = true; grew; ) {
    grew = false;
    const starts = acceptedStarts();
    for (const [k, t] of split.entries()) {
      const next = t.labels[accepted[k]];
      if (!next) continue;
      const x = next[0].x0;
      const close = titleStarts[k] - x <= CONTENTS_LABEL_EM * items[k].size;
      const shared =
        titleStarts.some((s, j) => j !== k && Math.abs(s - x) <= tolX) ||
        starts.some((s) => s.j !== k && Math.abs(s.x - x) <= tolX);
      if (close || shared) {
        accepted[k]++;
        grew = true;
      }
    }
  }
  const texts = split.map((t, k) => [...t.labels.slice(0, accepted[k]).reverse(), ...t.title]);
  const left = Math.min(...texts.flatMap((t) => (t.length ? [t[0][0].x0] : [])));
  const right = Math.max(...items.map((c) => c.right));
  const inColumn = (s: { x0: number; x1: number }) => s.x1 >= left - tolX && s.x0 <= right + tolX;
  // A row may hang a label left of the column, its text going on at the column's edge or where a
  // title starts (`2.` on the first line of a wrapped title in a list of figures; `10.` set right
  // of `9.`): the row's piece that starts with the label is the column's.
  const hangOf = (row: Row): Word | null => {
    const ws = row.words.filter(free);
    const k = ws.findIndex((w) => w.x0 >= left - tolX);
    if (k <= 0 || k > CONTENTS_LABEL_WORDS) return null;
    const label = ws.slice(0, k);
    const near = label[0].x0 >= left - CONTENTS_LABEL_EM * row.size;
    const x = ws[k].x0;
    const atTitle = Math.abs(x - left) <= tolX || titleStarts.some((s) => Math.abs(x - s) <= tolX);
    return near && atTitle && isLabel(label) ? label[0] : null;
  };
  const piecesOf = (row: Row) => {
    const hung = hangOf(row);
    return piecesFree(row).filter(
      (s) => s.words.length > 0 && (inColumn(s) || s.words[0] === hung),
    );
  };
  const crosses = (row: Row) => {
    const hung = hangOf(row);
    return piecesOf(row).some((s) => s.x0 < left - tolX && s.words[0] !== hung);
  };
  // A row of the column that ends in a page token at the list's edge and is no item (a row
  // refused as a table's) is never a line of a title.
  const refusedRow = (row: Row) =>
    piecesOf(row).some((s) => {
      const end = s.words[s.words.length - 1];
      const glued = cutGlued(end);
      const number = glued ? glued.number : pageRef(end.text) ? end : null;
      return (
        number !== null &&
        Math.abs(number.x1 - right) <= CONTENTS_EDGE_EM * (number.size || row.size)
      );
    });
  const partOf = (from: number, to: number): PageList => {
    const part = items.slice(from, to);
    return { items: part, right: Math.max(...part.map((c) => c.right)), beside };
  };

  // The rows of the column from the first item to the last; a row across the left edge, or a
  // refused row, splits it.
  const top = items[0].row.y;
  const bottom = items[items.length - 1].row.y;
  const itemAt = new Map<Row, number>(items.map((c, k) => [c.row, k]));
  const tagOf = (c: Candidate) =>
    c.number.tag?.item ?? c.before.flat().find((w) => w.tag?.item)?.tag?.item ?? 0;
  const numberedTags = new Set(items.map(tagOf).filter((t) => t > 0));
  const between: Row[] = [];
  for (const row of page.rows) {
    if (row.y < top || row.y > bottom || itemAt.has(row)) continue;
    if (!row.words.some(free)) continue;
    if (crosses(row) || refusedRow(row)) {
      const cut = items.findIndex((c) => c.row.y > row.y);
      return [partOf(0, cut), partOf(cut, items.length)].filter(
        (l) => l.items.length >= CONTENTS_MIN,
      );
    }
    if (piecesOf(row).length) between.push(row);
  }
  // Rows above the first item may be the first lines of its title.
  const above: Row[] = [];
  for (let k = page.rows.indexOf(items[0].row) - 1; k >= 0 && above.length < CONTENTS_WRAP; k--) {
    const row = page.rows[k];
    if (!row.words.some(free)) continue;
    if (crosses(row) || refusedRow(row) || piecesOf(row).length === 0) break;
    above.unshift(row);
  }

  // Entries top down: the rows between two items belong to the one after them, as its title's
  // first lines when they read on into it (in its look, no blank line between, or of its tagged
  // item), else they are heads of the list. Rows that hang under the item before them are its
  // (`hang`). A head beside the list is an item whose title is its block of lines.
  const entries: ContentsEntry[] = [];
  const taken: Word[] = [];
  let itemLines = 0;
  let boxLines = 0;
  let pending: Row[] = above;
  /** The last item, its look and where its lines end, when lines may go on in it. */
  let prev: { entry: ContentsEntry; look: Look; bottom: number } | null = null;
  /**
   * How many of the rows, top down, go on in the item before them: its title goes on under the
   * line of its number. Such a row starts right of the item's first line and of where the next
   * item starts (`next`), in the item's look with no blank line above it, and ends clear of the
   * number column.
   */
  const hang = (rows: readonly Row[], next: number): number => {
    if (!prev) return 0;
    const { entry, look } = prev;
    const number = entry.number as Word;
    let n = 0;
    while (n < rows.length && entry.lines.length < CONTENTS_WRAP) {
      const r = rows[n];
      const pieces = piecesOf(r).map((s) => s.words);
      const ws = pieces.flat();
      const x = ws[0].x0;
      const goesOn =
        x > entry.x0 + tolX &&
        x > next + tolX &&
        ws[ws.length - 1].x1 < number.x0 - CONTENTS_GAP_EM * look.size &&
        alike(lookOf(ws), look) &&
        textTop(r.y, r.size) - prev.bottom <= CONTENTS_LINE_GAP * look.size;
      if (!goesOn) break;
      entry.lines.push(pieces);
      taken.push(...ws);
      itemLines++;
      boxLines++;
      prev.bottom = textBottom(r.y, r.size, SEG_DESCENT_EM);
      n++;
    }
    return n;
  };
  /** Rows written as heads of the list; one in another look than the item under it is the list's own. */
  const heads = (rows: readonly Row[], look: Look) => {
    for (const r of rows) {
      const ws = piecesOf(r).flatMap((s) => s.words);
      entries.push({
        lines: [[ws]],
        number: null,
        ref: null,
        leaders: [],
        level: 0,
        x0: ws[0].x0,
        to: null,
      });
      taken.push(...ws);
      boxLines++;
      if (!alike(lookOf(ws), look)) itemLines++;
    }
  };
  for (const row of [...between, ...items.map((c) => c.row)].sort((a, b) => a.y - b.y)) {
    const at = itemAt.get(row);
    if (at === undefined) {
      pending.push(row);
      continue;
    }
    const c = items[at];
    const own = texts[at];
    if (c.side || own.length)
      pending = pending.slice(hang(pending, c.side ? c.side[0][0].x0 : own[0][0].x0));
    // A row of a leader and a number alone takes the look of the line above it.
    const nearest = pending.length
      ? piecesOf(pending[pending.length - 1]).flatMap((x) => x.words)
      : [];
    const look = lookOf(c.side ? c.side[0] : own.length ? own[own.length - 1] : nearest);
    const tagged = tagOf(c);
    const wraps: Row[] = [];
    let under = textTop(row.y, row.size);
    for (let j = pending.length - 1; !c.side && j >= 0 && wraps.length < CONTENTS_WRAP - 1; j--) {
      const r = pending[j];
      const ws = piecesOf(r).flatMap((s) => s.words);
      const ownItem = tagged > 0 && ws.every((w) => w.tag?.item === tagged);
      // A line tagged as an item that prints no number goes on into the next one.
      const numberless = ws.every(
        (w) => (w.tag?.item ?? 0) > 0 && !numberedTags.has(w.tag?.item ?? 0),
      );
      const reads =
        alike(lookOf(ws), look) &&
        under - textBottom(r.y, r.size, SEG_DESCENT_EM) <= CONTENTS_LINE_GAP * look.size;
      // In a tagged list a line is the item's when its tags say so, or when it is an item that
      // prints no number in the item's look.
      if (tagged > 0 ? !(ownItem || (numberless && reads)) : !reads) break;
      wraps.unshift(r);
      under = textTop(r.y, r.size);
    }
    // What is left of the rows before is heads, except above the first item: no part of the list.
    if (entries.length > 0) heads(pending.slice(0, pending.length - wraps.length), look);
    pending = [];
    if (c.side) {
      const lines = c.side.map((l) => [l]);
      const entry: ContentsEntry = {
        lines,
        number: c.number,
        ref: c.ref,
        leaders: [],
        level: 1,
        x0: lines[0][0][0].x0,
        to: linkOf(page, [...c.side.flat(), c.number]),
      };
      entries.push(entry);
      taken.push(...c.side.flat(), c.number);
      itemLines += lines.length;
      boxLines += lines.length;
      prev = null;
      continue;
    }
    // The item's own row holds nothing in the column but the item: its text from where it starts,
    // its leaders and its number.
    if (!own.length && !wraps.length) return null;
    const start = own.length ? own[0][0].x0 : Number.NEGATIVE_INFINITY;
    const used = c.taken.filter((w) => w.x1 > start - tolX);
    const mine = new Set(used);
    if (piecesOf(row).some((s) => s.words.some((w) => !mine.has(w)))) return null;
    const lines: Word[][][] = wraps.map((r) => piecesOf(r).map((s) => s.words));
    if (own.length) lines.push(own);
    for (const r of wraps) taken.push(...piecesOf(r).flatMap((s) => s.words));
    taken.push(...used);
    itemLines += lines.length;
    boxLines += lines.length;
    const entry: ContentsEntry = {
      lines,
      number: c.number,
      ref: c.ref,
      leaders: c.leaders,
      level: 1,
      x0: lines[0][0][0].x0,
      to: linkOf(page, [...lines.flat(2), c.number]),
    };
    entries.push(entry);
    // Lines go on under an item whose number stands on its title's only line; a tagged item's
    // lines are told by its tags.
    prev =
      own.length && !wraps.length && tagged === 0
        ? { entry, look, bottom: textBottom(row.y, row.size, SEG_DESCENT_EM) }
        : null;
  }
  // The rows under the last item may go on in it.
  const below: Row[] = [];
  for (
    let k = page.rows.indexOf(items[items.length - 1].row) + 1;
    k < page.rows.length && below.length < CONTENTS_WRAP;
    k++
  ) {
    const row = page.rows[k];
    if (!row.words.some(free)) continue;
    if (crosses(row) || refusedRow(row) || piecesOf(row).length === 0) break;
    below.push(row);
  }
  hang(below, Number.NEGATIVE_INFINITY);
  // A head beside the list that prints no number stands before the first entry level with it or
  // under it.
  for (const head of beside?.bare ?? []) {
    const { top } = extentOf(head[0]);
    const k = entries.findIndex((e) => {
      const line = e.lines[0].flat();
      return levelWith(line, head[0]) || extentOf(line).top >= top;
    });
    if (k <= 0) continue;
    entries.splice(k, 0, {
      lines: head.map((l) => [l]),
      number: null,
      ref: null,
      leaders: [],
      level: 0,
      x0: head[0][0].x0,
      to: null,
    });
    taken.push(...head.flat());
    itemLines += head.length;
    boxLines += head.length;
  }
  // The values do not fall, and go up at least once: a column of one value (`5 5 5`) is a
  // table's. Not once in so many items: a short report lists a dozen heads on three pages.
  const { share: rise, rises } = risesOf(entries);
  evidence.push(test("values rise", rise, CONTENTS_RISE, "ratio", rise >= CONTENTS_RISE));
  if (rise < CONTENTS_RISE) return null;
  evidence.push(test("values go up", rises, 1, "count", rises >= 1));
  if (rises < 1) return null;
  const share = boxLines ? itemLines / boxLines : 0;
  evidence.push(test("rows of items", share, CONTENTS_ROWS, "ratio", share >= CONTENTS_ROWS));
  if (share < CONTENTS_ROWS) return null;
  const box = boxOfWords(taken);
  // No other word of the page stands in the box.
  const mine = new Set(taken);
  for (const r of page.rows)
    for (const w of r.words) {
      if (mine.has(w)) continue;
      const cx = (w.x0 + w.x1) / 2;
      const cy = (textTop(w.y, w.size) + textBottom(w.y, w.size, SEG_DESCENT_EM)) / 2;
      if (cx > box.x0 && cx < box.x1 && cy > box.y0 && cy < box.y1) return null;
    }
  const withLeaders = entries.filter((e) => e.leaders.length > 0).length;
  return {
    kind: "contents",
    box,
    found: { value: "numbers", evidence },
    entries,
    right,
    leaders: 2 * withLeaders > items.length,
    words: taken,
    caption: null,
  };
}

/* ------------------------------------------------------------------ levels */

/**
 * The levels of the lists of a document, given page by page in order. An item's indent is measured
 * from its list's number column (`reach`: the column's right edge less the item's left edge), which
 * a page mirrored against the one before keeps where both edges move. A list continues the list
 * before it, on its page (the next column) or on the page before, when they share a reach within
 * `tolX`; the reaches over a list and its parts, clustered within `tolX`, are its levels (the
 * longest the first, at most CONTENTS_LEVELS); with one reach, the depth of a leading number.
 */
export function levelLists(pages: ReadonlyArray<{ zones: ContentsZone[]; tolX: number }>): void {
  let chain: ContentsZone[] = [];
  let tol = 0;
  const flush = () => {
    if (chain.length) setLevels(chain, tol);
    chain = [];
  };
  let last: ContentsZone | null = null;
  for (const { zones, tolX } of pages) {
    for (const z of zones) {
      const before = last === null ? [] : reachesOf(last);
      const goesOn = reachesOf(z).some((d) => before.some((e) => Math.abs(d - e) <= tolX));
      if (!goesOn) flush();
      chain.push(z);
      tol = tolX;
      last = z;
    }
    if (zones.length === 0) {
      flush();
      last = null;
    }
  }
  flush();
}

/** How far an item's left edge stands from its list's number column. */
const reach = (z: ContentsZone, e: ContentsEntry) => z.right - e.x0;
const reachesOf = (z: ContentsZone) => z.entries.filter((e) => e.number).map((e) => reach(z, e));

/** The depth of a leading section number: `6.3.` is 2, `A.1` 2; 0 for none. */
function depthOf(e: ContentsEntry): number {
  const first = e.lines[0]?.[0]?.[0]?.text ?? "";
  const m = /^(?:\d+|[A-Z])(?:\.\d+)*\.?$/u.exec(first);
  return m ? first.replace(/\.$/, "").split(".").length : 0;
}

function setLevels(chain: readonly ContentsZone[], tolX: number): void {
  const items = chain.flatMap((z) =>
    z.entries.filter((e) => e.number).map((e) => ({ e, d: reach(z, e) })),
  );
  const ds = [...new Set(items.map((i) => i.d))].sort((a, b) => b - a);
  const reaches: number[] = [];
  for (const d of ds)
    if (!reaches.length || reaches[reaches.length - 1] - d > tolX) reaches.push(d);
  if (reaches.length > 1) {
    for (const { e, d } of items) {
      let k = 0;
      while (k + 1 < reaches.length && d < reaches[k + 1] + tolX) k++;
      e.level = Math.min(CONTENTS_LEVELS, k + 1);
    }
    return;
  }
  for (const { e } of items) e.level = Math.min(CONTENTS_LEVELS, Math.max(1, depthOf(e)));
}

/* ------------------------------------------------------------------ targets */

/** What a paragraph written for an entry knows of it (`Paragraph.toc`). */
export interface TocInfo {
  /** 1 to CONTENTS_LEVELS for an item; 0 for a head of the list. */
  level: number;
  /** The page number as printed; null for a head. */
  ref: PageRef | null;
  /** The page an internal link over the entry leads to (0-based); null for none. */
  to: number | null;
  /** The entry's title as printed, without its leaders and number. */
  title: string;
  /** The bookmark of the paragraph the entry leads to, once confirmed (`markContents`). */
  target?: string;
}

/** The fields of a paragraph that `confirmContents` and `markContents` read and set. */
interface Linkable {
  t: "p";
  runs: ReadonlyArray<{ t: string; text?: unknown }>;
  heading: number;
  caption?: boolean;
  toc?: TocInfo;
  bookmark?: string;
  /** A numbered item's marker is printed before its text (`4.6.1.`). */
  list?: { kind: string; marker: string } | null;
  glyphIds: ReadonlyArray<{ page: number; ids: readonly number[] }>;
}
type LinkBlock =
  | Linkable
  | { t: "table"; rows: ReadonlyArray<{ cells: ReadonlyArray<{ blocks: LinkBlock[] }> }> }
  | { t: "columns"; cols: LinkBlock[][] }
  | { t: "image" };

/** An entry's title and a paragraph's text are alike from this share of the title on. */
export const CONTENTS_LIKE = 0.8;
/** A title is looked for in a paragraph and at most this many after it. */
export const CONTENTS_PARTS = 2;
/**
 * A paragraph stands for an entry when its key is at most this many times as long as the title's:
 * a head ends where its title ends (give or take a few words); a sentence that opens with the
 * title's words goes on. A caption may go on past its title, and a run-in head is read up to its
 * stop or colon, a head with a piece set apart after it up to the tab.
 */
export const CONTENTS_OVER = 1.5;

/** A section number a title opens with: `4.6.1.`, `A.2`, `2.`, `IV.`. */
const SECTION = /^(?:(?:\d+|[a-z])(?:\.\d+)+\.?|\d+\.?|[ivxlcdm]+\.)\s+/iu;
/** A word and what may be its number, in the text's own case (`labelOf` tells). */
const LABELLED = /^(\p{L}+)\s+((?:\d+|\p{L}+)(?:[.-]\d+)*)([.:])?(\s+)(?=\S)/u;
/**
 * The end of a run-in head: a stop or a colon before the text goes on, or a tab, after which a
 * piece of the line stands apart (`Index⇥See "Comments and Suggestions"…`, a note set right).
 */
const RUN_IN = /[.:!?](?=\s)|\t/gu;

/**
 * A word and its number a title opens with (`Chapter 1.`, `Part II`, `Table A-1.`, `Appendix B`),
 * whose word a head may not print (irs-p596's chapters are headed `1.` over `Rules for Everyone`),
 * read before the case is folded. The number is digits (`1`, `2-3`), a capital and digits (`A-1`),
 * a roman numeral `romanValue` reads, in capitals or after a capitalised word, a roman numeral in
 * capitals and digits after a stop or a hyphen (`VI.2`), or one capital. One
 * letter is a number only where the title is set apart from it: by a stop, a colon, a tab (the
 * label of an entry in a piece of its own) or a line break (a head whose label is on a line of
 * its own); a numeral in small letters there or before a capitalised word. So `a mild winter`,
 * `Vitamin D Deficiency`, `Plan B Overview` and `The mix of rules` open with none, and a title
 * that prints its label in a run (`Appendix B Methods`) keeps it on both sides. `marked`: a stop
 * or a colon follows the number (`Table VI.2:`).
 */
function labelOf(text: string): { length: number; number: string; marked: boolean } | null {
  const m = LABELLED.exec(text);
  if (!m) return null;
  const [all, word, number, mark, space] = m;
  const apart = mark !== undefined || /[\t\n]/u.test(space);
  const marked = apart || /[\p{Lu}\d]/u.test(text[all.length] ?? "");
  const upper = number === number.toUpperCase();
  const roman = romanValue(number) !== null && (upper || /^\p{Lu}/u.test(word));
  const single = /^\p{Lu}$/u.test(number) || (roman && number.length === 1);
  // A roman numeral in capitals and a number after it, as appendixes number their tables (`VI.2`).
  const part = /^([IVXLCDM]+)[.-]\d/u.exec(number);
  const is =
    /^\d/u.test(number) ||
    /^\p{Lu}[.-]\d/u.test(number) ||
    (part !== null && romanValue(part[1]) !== null) ||
    (single && apart) ||
    (roman && !single && (upper || marked));
  return is ? { length: all.length, number, marked: mark !== undefined } : null;
}

/** A text without the number it opens with (`SECTION`, `labelOf`). */
function unnumbered(text: string): string {
  const t = text.normalize("NFKC").trim().replace(SECTION, "");
  return t.slice(labelOf(t)?.length ?? 0);
}

const squashed = (text: string) => text.toLowerCase().replace(/[\s\-‐-―:]+/gu, "");

/** A title as it is compared: lower case, no leading number, no spaces, hyphens or colons. */
export function titleKey(text: string): string {
  return squashed(unnumbered(text));
}

/**
 * A title as it is compared with its label kept (`Appendix I`): the key of a head that sets its
 * label apart (`Appendix I: Objectives`) and of an entry that runs it on (`Appendix I Objectives`)
 * agree here, where `titleKey` strips the label of the one and not of the other.
 */
function labelledKey(text: string): string {
  return squashed(text.normalize("NFKC").trim().replace(SECTION, ""));
}

/**
 * The keys of a text as entries and paragraphs are compared (`Read`), its normal form, its number
 * and its label read once: `titleKey`, `labelledKey`; the number it opens with in small letters
 * without its last dot, else its label's, else null (`section`); and the number of its label when
 * a stop or a colon follows it, in small letters (`label`).
 */
function keysOf(text: string): Pick<Read, "key" | "labelled" | "section" | "label"> {
  const t = text.normalize("NFKC").trim();
  const bare = t.replace(SECTION, "");
  const label = labelOf(bare);
  const section = SECTION.exec(t);
  return {
    key: squashed(bare.slice(label?.length ?? 0)),
    labelled: squashed(bare),
    // Without a number `bare` is `t`: its label is the text's.
    section: section
      ? section[0].trim().replace(/\.$/u, "").toLowerCase()
      : (label?.number.toLowerCase() ?? null),
    label: label?.marked ? label.number.toLowerCase() : null,
  };
}

function distance(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * How much of an entry's title (its key) a paragraph's text starts with: 1 less the edits from the
 * one to the other's start, over the title's length.
 */
export function titleLikeness(title: string, text: string): number {
  return likeness(titleKey(title), titleKey(text));
}

const likeness = (a: string, b: string) =>
  a ? 1 - distance(a, b.slice(0, a.length)) / a.length : 0;

/** An entry's title as its target is looked for: read once. */
interface Title {
  key: string;
  /** `labelledKey`. */
  labelled: string;
  section: string | null;
  /** It opens with a caption's lead (`Figure 3.`). */
  caption: boolean;
  /** The number of its label when a stop or a colon follows it (`keysOf`). */
  label: string | null;
}

/**
 * How well a paragraph's text stands for an entry: `likeness` of the whole text when its key is at
 * most CONTENTS_OVER times the title's, or when the paragraph is a caption, which goes on past its
 * title; else, or when it does better, of the text up to a stop, a colon or a tab (a run-in head,
 * `Scope. This report…`), within the same bound. `gap` is how far the part read is from the title's length;
 * a score of 0 is no match. The whole text is also read with its label kept (`labelledKey`), so
 * that a label set apart on the one side and run on on the other still agree.
 */
function standsFor(
  title: Title,
  text: string,
  key: string,
  labelled: string,
  caption: boolean,
): { score: number; gap: number } {
  const most = CONTENTS_OVER * title.key.length;
  let score = 0;
  let gap = 0;
  if (caption || key.length <= most) {
    score = likeness(title.key, key);
    gap = Math.abs(key.length - title.key.length);
  }
  if (
    score < 1 &&
    (labelled !== key || title.labelled !== title.key) &&
    (caption || labelled.length <= CONTENTS_OVER * title.labelled.length)
  ) {
    const s = likeness(title.labelled, labelled);
    if (s > score) {
      score = s;
      gap = Math.abs(labelled.length - title.labelled.length);
    }
  }
  if (score === 1) return { score, gap };
  const rest = unnumbered(text);
  for (const m of rest.matchAll(RUN_IN)) {
    const head = squashed(rest.slice(0, m.index));
    if (head.length > most) break;
    const s = likeness(title.key, head);
    if (s > score) {
      score = s;
      gap = Math.abs(head.length - title.key.length);
    }
  }
  return { score, gap };
}

/** A paragraph as entries are compared with it: its text, its key and its number. */
interface Read {
  text: string;
  key: string;
  labelled: string;
  section: string | null;
  /** The number of its label when a stop or a colon follows it (`keysOf`). */
  label: string | null;
}

const paraText = (p: Linkable) => {
  const text = p.runs
    .map((r) => (r.t === "text" && typeof r.text === "string" ? r.text : r.t === "tab" ? "\t" : ""))
    .join("");
  return p.list?.kind === "number" ? `${p.list.marker} ${text}` : text;
};

/** An entry of a contents list and the paragraph it leads to (`confirmContents`). */
export interface ContentsLink {
  entry: Linkable;
  target: Linkable;
  /** The page of the target (0-based). */
  page: number;
}

/**
 * The entries of the contents lists and the paragraphs they name. An entry's target page is
 * the one its internal link leads to, else a page that prints its number (`printedOn`, the
 * document's numbering; when the numbering starts again, each page that prints it, the nearest to
 * the last confirmed target first), and last, also where pages print the number but none holds
 * the title, its number moved by the commonest offset between the numbers and the pages where the
 * titles stand. It is confirmed when a paragraph of that page or the
 * next stands for its title (`standsFor`, CONTENTS_LIKE or more): ends where the title ends, is a
 * caption, or is a run-in head. Each paragraph's text and key are read once. Nothing is set: the
 * confirmed entries are outline items for the headings, and `markContents` writes their bookmarks
 * once the pages are joined.
 */
export function confirmContents(
  pages: ReadonlyArray<{ blocks: LinkBlock[] }>,
  printedOn: (index: number) => { fmt: string; value: number } | null,
): ContentsLink[] {
  const entries: Linkable[] = [];
  // The other paragraphs, in the order of the pages, each with the page it starts on.
  const others: Array<{ p: Linkable; page: number }> = [];
  const walk = (blocks: readonly LinkBlock[]) => {
    for (const b of blocks) {
      if (b.t === "p") {
        if (b.toc) {
          if (b.toc.level > 0 && b.toc.ref) entries.push(b);
          continue;
        }
        const page = b.glyphIds.find((part) => part.ids.length > 0)?.page;
        if (page !== undefined) others.push({ p: b, page });
      } else if (b.t === "columns") for (const c of b.cols) walk(c);
      else if (b.t === "table")
        for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const page of pages) walk(page.blocks);
  const links: ContentsLink[] = [];
  if (!entries.length) return links;
  // Each paragraph's text and key, read only when there are entries to look for.
  const byPage = new Map<number, Linkable[]>();
  const read = new Map<Linkable, Read>();
  for (const { p, page } of others) {
    const text = paraText(p);
    if (!text.trim()) continue;
    read.set(p, { text, ...keysOf(text) });
    const paras = byPage.get(page);
    if (paras) paras.push(p);
    else byPage.set(page, [p]);
  }
  const readOf = (p: Linkable) => read.get(p) as Read;

  // The pages that print a number, by the document's numbering.
  const printed = new Map<string, number[]>();
  for (const i of byPage.keys()) {
    const v = printedOn(i);
    if (!v) continue;
    const kind = v.fmt === "decimal" ? "decimal" : "roman";
    const key = `${kind}:${v.value}`;
    const at = printed.get(key);
    if (at) at.push(i);
    else printed.set(key, [i]);
  }
  // The commonest offset from a decimal number to a page that holds a paragraph of the title,
  // over CONTENTS_MIN entries or more.
  const pagesOf = new Map<string, Set<number>>();
  for (const [page, paras] of byPage)
    for (const p of paras)
      for (const key of [readOf(p).key, readOf(p).labelled]) {
        const at = pagesOf.get(key);
        if (at) at.add(page);
        else pagesOf.set(key, new Set([page]));
      }
  const offsets = new Map<number, number>();
  for (const e of entries) {
    const toc = e.toc as TocInfo;
    if (toc.ref?.kind !== "decimal") continue;
    const key = titleKey(toc.title);
    if (!key) continue;
    const pages = new Set([
      ...(pagesOf.get(key) ?? []),
      ...(pagesOf.get(labelledKey(toc.title)) ?? []),
    ]);
    for (const page of pages)
      offsets.set(page - toc.ref.value, (offsets.get(page - toc.ref.value) ?? 0) + 1);
  }
  const [offset, count] = [...offsets].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];

  /** The paragraph of `page` or the next that stands best for `title`, and its page. */
  const lookOn = (title: Title, page: number): { p: Linkable; at: number } | null => {
    let best: { p: Linkable; at: number } | null = null;
    let bestScore = 0;
    let bestGap = 0;
    for (const at of [page, page + 1]) {
      const paras = byPage.get(at) ?? [];
      for (const [k, p] of paras.entries()) {
        // A caption cut after its first lines (the rest set beside its table, or read into a
        // paragraph of its own): its label is the title's, set apart by a stop or a colon, and its
        // text is the start of the title. It stands for the title as well as it matches the
        // title's start; where a whole caption matches as well, that comes first (its gap is less).
        const own = readOf(p);
        const cut =
          title.label !== null && own.label === title.label && own.key.length > 0
            ? likeness(own.labelled, title.labelled)
            : 0;
        // A title set on lines of their own (a side head) may be in several paragraphs: those
        // after it are read on while the text is shorter than the title, read with and without
        // its label.
        let { text, key, labelled, section } = readOf(p);
        for (
          let j = k + 1;
          j < paras.length &&
          j <= k + CONTENTS_PARTS &&
          key.length < title.key.length &&
          labelled.length < title.labelled.length;
          j++
        ) {
          text += `\n${readOf(paras[j]).text}`;
          ({ key, labelled, section } = keysOf(text));
        }
        // Two heads of one name (`4.6.1. Countermeasures`, `4.7.1. Countermeasures`) are told
        // apart by their numbers when both print one.
        if (title.section && section && title.section !== section) continue;
        const caption = p.caption === true || (title.caption && CAPTION_RE.test(text.trimStart()));
        let { score, gap } = standsFor(title, text, key, labelled, caption);
        if (cut >= CONTENTS_LIKE && cut > score) {
          score = cut;
          gap = title.labelled.length - own.labelled.length;
        }
        if (score > bestScore || (score === bestScore && best && gap < bestGap)) {
          best = { p, at };
          bestScore = score;
          bestGap = gap;
        }
      }
      if (best && bestScore >= CONTENTS_LIKE) break;
    }
    return best && bestScore >= CONTENTS_LIKE ? best : null;
  };

  let near: number | null = null;
  for (const e of entries) {
    const toc = e.toc as TocInfo;
    const ref = toc.ref as PageRef;
    const kind = ref.kind === "decimal" || ref.kind === "roman" ? ref.kind : "";
    const to = toc.to ?? null;
    // The pages that print the number, the nearest to the last target first, then the page
    // the commonest offset gives, where none of them holds the title.
    const pages = to !== null ? [to] : (printed.get(`${kind}:${ref.value}`) ?? []);
    const shifted = ref.value + offset;
    const { key, labelled, section, label } = keysOf(toc.title);
    const title: Title = {
      key,
      labelled,
      section,
      caption: CAPTION_RE.test(toc.title.trimStart()),
      label,
    };
    const from = near;
    const order =
      from === null
        ? [...pages]
        : [...pages].sort((a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b);
    if (to === null && kind === "decimal" && count >= CONTENTS_MIN && !pages.includes(shifted))
      order.push(shifted);
    if (!title.key || !order.length) continue;
    let found: { p: Linkable; at: number } | null = null;
    for (const page of order) {
      found = lookOn(title, page);
      if (found) break;
    }
    if (!found) continue;
    links.push({ entry: e, target: found.p, page: found.at });
    near = found.at;
  }
  return links;
}

/**
 * Bookmarks for the confirmed entries, on the pages as written: each target gets one (`_Toc<n>`,
 * in the order of the entries), each entry its name (`TocInfo.target`). A target the joins of the
 * pages merged into another paragraph keeps its bookmark only where that paragraph starts with it
 * (a copy); an entry or a target no longer written is left without a link. Returns the entries
 * linked.
 */
export function markContents(
  pages: ReadonlyArray<{ blocks: LinkBlock[] }>,
  links: readonly ContentsLink[],
): number {
  const written = new Set<Linkable>();
  const byStart = new Map<string, Linkable>();
  const startOf = (p: Linkable) => {
    const part = p.glyphIds.find((g) => g.ids.length > 0);
    return part ? `${part.page}:${part.ids[0]}` : "";
  };
  const walk = (blocks: readonly LinkBlock[]) => {
    for (const b of blocks) {
      if (b.t === "p") {
        written.add(b);
        const start = startOf(b);
        if (start && !byStart.has(start)) byStart.set(start, b);
      } else if (b.t === "columns") for (const c of b.cols) walk(c);
      else if (b.t === "table")
        for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const page of pages) walk(page.blocks);
  let named = 0;
  let linked = 0;
  for (const { entry, target } of links) {
    if (!written.has(entry) || !entry.toc) continue;
    const p = written.has(target) ? target : byStart.get(startOf(target));
    if (!p) continue;
    if (!p.bookmark) p.bookmark = `_Toc${++named}`;
    entry.toc.target = p.bookmark;
    linked++;
  }
  return linked;
}

/** The entries of the contents lists led to the paragraphs they name: confirmed and marked at once. */
export function linkContents(
  pages: ReadonlyArray<{ blocks: LinkBlock[] }>,
  printedOn: (index: number) => { fmt: string; value: number } | null,
): number {
  return markContents(pages, confirmContents(pages, printedOn));
}
