/**
 * Right-to-left lines of a page in reading order. A PDF draws a line of Hebrew or Arabic left to
 * right, glyph by glyph where each lands, so the order of the text is not in the file: it is the
 * Unicode Bidirectional Algorithm run backwards on the line (_bidi.ts `readingOrder`), glyph by
 * glyph and not word by word, so that a number or a Latin name inside the line keeps its own
 * order ("התשפ"ו-2026", not "-6202") and a bracket or a full stop goes with the text it belongs
 * to.
 *
 * A line is read in stretches cut at wide gaps (CHUNK_GAP_EM, the gap that cuts a line into
 * pieces): a gap is no space of the text, and the stretches beside it (a margin title, a list
 * marker set apart, the next column) are read one after another, right to left in a right-to-left
 * line. Each stretch takes the direction of most of its letters; one with no letter (a number, a
 * marker "1.") that of its line, and on a line with none, that of the page.
 *
 * The page reads each line once (`intoReadingOrder`): its words are made again from the text in
 * reading order, since a word glued to a bracket on the page may own it in the text (drawn
 * ")U.S. Court of Federal Claims(", read "(U.S. Court of Federal Claims)"). Lines made later from
 * parts of rows, pieces and cells are sorted left to right by the stages that measure them;
 * `inReadingOrder` puts the words of such a line back in reading order from where their glyphs
 * stand, as the page read them.
 */

import { hasRtl, mirrored, readingOrder, unitClass } from "./_bidi.js";
import { median } from "./_pdf-metrics.js";
import type { Glyph, Word } from "./_pdf-page.js";

/**
 * A gap of this many em (of the line's size) between two glyphs cuts a line into stretches read
 * apart: the gap that cuts a line into pieces (_pdf-lines.ts SEGMENT_GAP_EM).
 */
export const CHUNK_GAP_EM = 1.35;

/** A glyph that only marks the letter it is drawn over (Hebrew points, Arabic vowel signs). */
const MARK = /^\p{M}+$/u;

/** A letter with the marks drawn over it: one unit of the line. */
interface Cluster {
  word: number;
  glyphs: Glyph[];
  x0: number;
  x1: number;
}

/**
 * The glyphs of a word as drawn, each mark with its letter. A mark comes after its letter in the
 * text, so in the order the page draws the glyphs it is next to it: after it when the page draws
 * the word in reading order, before it when it draws the word turned round (Arabic drawn left to
 * right: "ا ً ي" for "يًا"). The page's order is that of the letters' ids against their places;
 * where it says nothing (a single letter), the letter whose middle is nearest.
 */
function clustersOf(word: Word, index: number): Cluster[] {
  const bases = word.glyphs.filter((g) => !MARK.test(g.c));
  const list = bases.length ? bases : word.glyphs;
  const out: Cluster[] = list.map((g) => ({ word: index, glyphs: [g], x0: g.x, x1: g.x + g.w }));
  if (list !== bases || bases.length === word.glyphs.length) return out;
  const byX = [...bases].sort((a, b) => a.x - b.x);
  let lr = 0;
  for (let k = 1; k < byX.length; k++) lr += Math.sign(byX[k].id - byX[k - 1].id);
  const inReading = lr === 0 ? null : lr > 0 !== hasRtl(word.text);
  const byId = [...word.glyphs].sort((a, b) => a.id - b.id);
  const of = new Map(out.map((c) => [c.glyphs[0], c]));
  byId.forEach((g, k) => {
    if (!MARK.test(g.c)) return;
    let best: Cluster | undefined;
    if (inReading !== null) {
      const step = inReading ? -1 : 1;
      let j = k + step;
      while (j >= 0 && j < byId.length && MARK.test(byId[j].c)) j += step;
      best = byId[j] && of.get(byId[j]);
    }
    if (!best) {
      const mid = g.x + g.w / 2;
      best = out[0];
      for (const c of out)
        if (Math.abs((c.x0 + c.x1) / 2 - mid) < Math.abs((best.x0 + best.x1) / 2 - mid)) best = c;
    }
    best.glyphs.push(g);
  });
  return out;
}

/** The clusters of a line's words left to right, as drawn. */
const drawn = (words: readonly Word[]): Cluster[] =>
  words
    .flatMap((w, k) => clustersOf(w, k))
    .sort((a, b) => a.x0 - b.x0 || a.glyphs[0].id - b.glyphs[0].id);

/** Right-to-left letters less Latin (and other left-to-right) ones. */
function lean(glyphs: Iterable<Glyph>): number {
  let n = 0;
  for (const g of glyphs) {
    const c = unitClass(g.c);
    if (c === "R" || c === "AL") n++;
    else if (c === "L") n--;
  }
  return n;
}

const letters = (glyphs: Iterable<Glyph>): boolean => {
  for (const g of glyphs) {
    const c = unitClass(g.c);
    if (c === "R" || c === "AL" || c === "L") return true;
  }
  return false;
};

/** Whether most letters of a page are right-to-left ones: the direction of its lines with none. */
export function pageIsRtl(glyphs: readonly Glyph[]): boolean {
  return glyphs.some((g) => hasRtl(g.c)) && lean(glyphs) > 0;
}

/** A bracket that opens, and signs that close what stands before them. */
const OPENS = /^[([{“‘«]+$/u;
const CLOSES = /^[.,;:)\]}”’»،؛]+$/u;

const textOf = (c: Cluster) =>
  c.glyphs
    .map((g) => g.c)
    .join("")
    .trim();

/**
 * The direction of a stretch (its clusters left to right): right to left when it holds a
 * right-to-left letter and either its `context` (a right-to-left page or line) reads right to
 * left or it has at least as many of them as Latin ones ("(Form 8857, Request for Innocent Spouse"
 * after two Arabic words is a line of an Arabic paragraph). With Latin letters alone, left to
 * right, but in a right-to-left context when it ends in a bracket that opens or starts with a
 * sign that closes, which only a right-to-left paragraph sets there (a line of Arabic text
 * broken inside an English title: "Publication 556, Examination of Returns, Appeal Rights,(" is
 * read "(Publication 556, …, Appeal Rights,"). With no letter, the context's.
 */
function rtlOf(clusters: readonly Cluster[], context: boolean): boolean {
  const glyphs = clusters.flatMap((c) => c.glyphs);
  if (glyphs.some((g) => hasRtl(g.c))) return context || lean(glyphs) >= 0;
  if (!letters(glyphs)) return context;
  if (!context) return false;
  return OPENS.test(textOf(clusters[clusters.length - 1])) || CLOSES.test(textOf(clusters[0]));
}

/** A right-to-left mark: a unit read as a right-to-left letter. */
const RLM = "\u200F";

/**
 * Whether the unit at `k` is a raised mark (a note mark) drawn at the left end of a word of a
 * right-to-left stretch, against the rest of it: one set after the word in right-to-left text,
 * so read with the line, not as a digit of the number beside it ("התשס"א-2001" with its note
 * mark "1" drawn left of "2001" is read "התשס"א-2001", then "1", not "12001").
 */
function leadsWord(units: ReadonlyArray<Cluster | null>, k: number): boolean {
  const u = units[k] as Cluster;
  return (
    !units[k - 1] &&
    !!units[k + 1] &&
    u.glyphs.every((g) => g.style.vert === "superscript" && !MARK.test(g.c))
  );
}

/** One stretch of a line: its clusters left to right, and whether it reads right to left. */
interface Chunk {
  clusters: Cluster[];
  rtl: boolean;
}

/**
 * The stretches of a line, in reading order, each with its units in reading order (null for a
 * space between two words).
 */
function read(
  words: readonly Word[],
  size: number,
  pageRtl: boolean,
  turned = false,
): Array<{ units: Array<Cluster | null>; odd: boolean[]; rtl: boolean }> {
  const all = drawn(words);
  const lineRtl = rtlOf(all, pageRtl || words.some((w) => w.rtl));
  const chunks: Chunk[] = [];
  let reach = Number.NEGATIVE_INFINITY;
  for (const c of all) {
    const last = chunks[chunks.length - 1];
    if (last && c.x0 - reach <= CHUNK_GAP_EM * size) last.clusters.push(c);
    else chunks.push({ clusters: [c], rtl: false });
    reach = Math.max(reach, c.x1);
  }
  for (const ch of chunks) ch.rtl = rtlOf(ch.clusters, lineRtl);
  if (lineRtl) chunks.reverse();
  return chunks.map(({ clusters, rtl }) => {
    const units: Array<Cluster | null> = [];
    for (const c of clusters) {
      const prev = units[units.length - 1];
      if (prev && prev.word !== c.word) units.push(null);
      units.push(c);
    }
    const text = units.map((u, k) =>
      !u ? " " : rtl && leadsWord(units, k) ? RLM : u.glyphs.map((g) => g.c).join(""),
    );
    const { order, odd } = readingOrder(text, rtl, turned);
    return { units: order.map((i) => units[i]), odd: order.map((i) => odd[i]), rtl };
  });
}

/** Whether a line needs reading: it holds a right-to-left letter or lies on a right-to-left page. */
const turns = (words: readonly Word[], pageRtl: boolean): boolean =>
  pageRtl || words.some((w) => w.rtl || hasRtl(w.text));

/** A word of glyphs in reading order. */
function wordOf(glyphs: Glyph[], lineY: number, rtl: boolean): Word {
  const own = glyphs.filter((g) => !g.style.vert);
  const word: Word = {
    glyphs,
    x0: Math.min(...glyphs.map((g) => g.x)),
    x1: Math.max(...glyphs.map((g) => g.x + g.w)),
    y: own.length ? median(own.map((g) => g.y)) : lineY,
    size: Math.max(...glyphs.map((g) => g.style.size)),
    text: glyphs.map((g) => g.c).join(""),
    tag: (own[0] ?? glyphs[0]).tag,
  };
  if (rtl) word.rtl = true;
  return word;
}

/**
 * Puts a line read off the page (its words left to right, as `buildWords` makes them) into
 * reading order: its words are made again from the text in reading order. A line with no
 * right-to-left letter on a page whose letters are mostly left-to-right is left as it is.
 */
function intoReadingOrder(
  words: Word[],
  line: { y: number; size: number },
  pageRtl: boolean,
  turned: boolean,
): Word[] {
  if (words.length === 0 || !turns(words, pageRtl)) return words;
  const out: Word[] = [];
  for (const { units, odd, rtl } of read(words, line.size, pageRtl, turned)) {
    let glyphs: Glyph[] = [];
    const flush = () => {
      if (glyphs.length) out.push(wordOf(glyphs, line.y, rtl || pageRtl));
      glyphs = [];
    };
    units.forEach((u, k) => {
      if (!u) return flush();
      if (odd[k]) for (const g of u.glyphs) turnSigns(g, turned);
      glyphs.push(...u.glyphs);
    });
    flush();
  }
  return out;
}

/**
 * A glyph of signs alone that stands for more than one character (" ." for the full stop of a
 * list number) gives them as drawn: read right to left, they go the other way round, and the
 * space it carries at its end is no part of the word (the gap after it is the word's end). On a
 * page that codes brackets by their shape (`turned`), a bracket read right to left is the other.
 */
function turnSigns(g: Glyph, turned: boolean): void {
  const chars = [...g.c];
  if (chars.length > 1 && !letters([g])) g.c = chars.reverse().join("").trim() || g.c;
  else if (turned && chars.length === 1) g.c = mirrored(g.c);
}

/**
 * The words of a line in reading order, whatever order they come in: as given for a line with no
 * right-to-left letter that the page read left to right, else in the order of their glyphs read
 * as `intoReadingOrder` reads them. The words themselves are not changed.
 */
export function inReadingOrder(words: readonly Word[]): Word[] {
  if (!turns(words, false)) return [...words];
  const size = median(words.map((w) => w.size)) || 10;
  const rank = new Map<number, number>();
  let n = 0;
  for (const { units } of read(words, size, false))
    for (const u of units) {
      n++;
      if (u && !rank.has(u.word)) rank.set(u.word, n);
    }
  return words
    .map((w, k) => ({ w, r: rank.get(k) ?? 0 }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.w);
}

/** Whether a line, its words in any order, reads right to left (as `inReadingOrder` reads it). */
export function readsRtl(words: readonly Word[]): boolean {
  if (!turns(words, false)) return false;
  return rtlOf(
    drawn(words),
    words.some((w) => w.rtl),
  );
}

/**
 * Whether a right-to-left line ends, read, in a Latin word: an English title broken inside
 * Arabic text, whose next line holds the rest of it and may hold no Arabic letter at all
 * (irs-arabic-p1ar p2: "… (Publication 556, Examination of Returns, Appeal" then "Rights, and
 * Claims for Refund)."). That next line is a line of the same right-to-left paragraph.
 */
export function endsInLatin(words: readonly Word[]): boolean {
  if (!readsRtl(words)) return false;
  const read = inReadingOrder(words);
  return /\p{Script=Latin}/u.test(read[read.length - 1].text);
}

const BRACKET = /[()[\]{}]/;

/** Brackets of a text that close none or are never closed. */
function unbalanced(text: string): number {
  const open: string[] = [];
  let bad = 0;
  for (const ch of text) {
    if (ch === "(" || ch === "[" || ch === "{") open.push(ch);
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (open.length && mirrored(open[open.length - 1]) === ch) open.pop();
      else bad++;
    }
  }
  return bad + open.length;
}

/** The text of a line read as `intoReadingOrder` would read it, without changing its glyphs. */
function readText(words: readonly Word[], size: number, pageRtl: boolean, turned: boolean): string {
  let text = "";
  for (const { units, odd } of read(words, size, pageRtl, turned))
    units.forEach((u, k) => {
      if (!u) text += " ";
      else
        for (const g of u.glyphs)
          text += turned && odd[k] && g.c.length === 1 ? mirrored(g.c) : g.c;
    });
  return text;
}

/**
 * Whether a page codes the brackets it draws turned round in right-to-left text by their shape
 * (Adobe Designer: ")" for the "(" that opens "(SIDN)" in Arabic text) rather than by the
 * character of the text (Word and Adobe PDF Library: "(" whatever is drawn). Its right-to-left
 * lines are read both ways, and the way that leaves fewer brackets unpaired wins; a tie keeps the
 * characters as coded.
 */
function codesBracketsByShape(
  lines: ReadonlyArray<{ words: Word[]; size: number }>,
  pageRtl: boolean,
): boolean {
  let asCoded = 0;
  let byShape = 0;
  for (const { words, size } of lines) {
    if (!turns(words, pageRtl) || !words.some((w) => BRACKET.test(w.text))) continue;
    asCoded += unbalanced(readText(words, size, pageRtl, false));
    byShape += unbalanced(readText(words, size, pageRtl, true));
  }
  return byShape < asCoded;
}

/**
 * The lines of a page, each its words left to right as `buildWords` makes them, in reading
 * order (`intoReadingOrder`), with the page's direction (`pageIsRtl`) and its way of coding
 * brackets (`codesBracketsByShape`).
 */
export function readLines(
  lines: ReadonlyArray<{ words: Word[]; y: number; size: number }>,
): Word[][] {
  // A page with no right-to-left glyph reads left to right; with no line to turn it is read as
  // it stands.
  const anyRtl = lines.some((l) => l.words.some((w) => w.glyphs.some((g) => hasRtl(g.c))));
  const pageRtl = anyRtl && pageIsRtl(lines.flatMap((l) => l.words.flatMap((w) => w.glyphs)));
  if (!pageRtl && !lines.some((l) => turns(l.words, false))) return lines.map((l) => l.words);
  const turned = codesBracketsByShape(lines, pageRtl);
  return lines.map((l) => intoReadingOrder(l.words, l, pageRtl, turned));
}
