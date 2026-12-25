/**
 * Formulas among the lines of a region: `absorb` brings the parts of a stack (a numerator, a
 * denominator, a root's sign, a big operator, an accent raised over its letter) into the line
 * they stand in, as one atom of that line.
 *
 * A page's rows are its baselines: the parts of a fraction set in a sentence are rows of their
 * own, and a glyph of TeX's extension font, whose origin is at its top, stands on a row above
 * its line. Each such row became a paragraph, or cut the sentence it stands in (M3, M4). Here a
 * line that is a satellite (neutral words only) or a formula line is absorbed by the line it
 * stands in when:
 *
 * - its baseline is within reach of that line's (DEFAULT_STEP_EM of the host's size, less than
 *   the page's line step by one bin of its measure: TeX sets a fraction's parts within an em of
 *   its line), or the ink of one of its glyphs reaches that line's baseline (a tall operator
 *   hanging from its origin);
 * - each of its words stands in a gap between the host's words, or over or under a math token
 *   or a bar of the host (an accent over any word but prose); the line is a formula line, the host holds a math token, or the line
 *   stands over a bar of the host (a number of a table beside a cell's text is no stack);
 * - of several lines that pass, the host holds the glyphs drawn just before or after it in the
 *   content stream (the parts of a formula are drawn with it); among those, or among all when
 *   none does, a line that is itself no candidate (a stack ends at its line of text), then the
 *   nearest.
 *
 * The parts of a fraction set in a line at a script's size are not rows of their own: the reader
 * marks them as scripts of the line (_pdf-scripts.ts). They are cut out of the line's words first
 * and made lines (`partsApart`), which the same tests then absorb. A tall delimiter of the host
 * that stands around a line also makes it stand in the host, and one just beside an atom is its
 * fence (`inFence`, FENCE_BESIDE_EM).
 *
 * Absorbed lines, the host's words they stand over and the bars between them are one `MathAtom`,
 * which stands in the host line as one word (`Word.atom`): its text is the linear text of its
 * tree (`parseMath`), or its lines top down when the tree is not read. The word keeps every glyph
 * of the atom, so the ledger and the order of the line see one thing where the formula is.
 */

import { TOL_X_EM } from "./_pdf-geom.js";
import { type RegionLine, lineOf, partOf } from "./_pdf-lines.js";
import { parseMath } from "./_pdf-math-parse.js";
import { linearText } from "./_pdf-math-write.js";
import {
  CLOSES,
  type MathAtom,
  OPENS,
  type TokenClass,
  glyphBox,
  lineMathOf,
  neutralLine,
  proseLine,
} from "./_pdf-math.js";
import { STEP_BIN_PT, median, textStep } from "./_pdf-metrics.js";
import { DEFAULT_STEP_EM } from "./_pdf-model.js";
import {
  ACCENT_GAP,
  type Bar,
  type Glyph,
  type InkBox,
  type PageContent,
  type Word,
  glyphHangs,
} from "./_pdf-page.js";
import { isAccent } from "./_pdf-words.js";

/**
 * A tall delimiter of a host line beside a formula set in it, opening this close before it or
 * closing this close after it, em of the host's size, is the formula's fence: the parentheses of a
 * matrix in a sentence can stand clear of its columns (word-eq5-tight p2, 9 pt: `(` ends 0.1 pt
 * before the first column of `(1 0; 0 1)`, and the columns without it were two atoms).
 */
export const FENCE_BESIDE_EM = 0.5;

/** What `absorb` reads of the page besides its lines. */
export type AbsorbPage = Pick<PageContent, "bars" | "inks" | "metrics"> &
  Partial<Pick<PageContent, "ocrLayer" | "recognized">>;

/**
 * A line of the region as `absorb` weighs it. What it holds (its words' classes) and which glyphs
 * it draws are found when asked: most lines of a page have no other line within reach and are
 * never asked (prose).
 */
class LineInfo {
  readonly line: RegionLine;
  private ids: { first: number; last: number } | null = null;
  private candidateIs: boolean | null = null;
  constructor(line: RegionLine) {
    this.line = line;
  }
  get classes(): readonly TokenClass[] {
    return lineMathOf(this.line).classes;
  }
  /** A formula line. */
  get formula(): boolean {
    return lineMathOf(this.line).formula;
  }
  /**
   * A formula line or a satellite: what may be absorbed. A line of text is decided by its first
   * words (`neutralLine`, `proseLine`).
   */
  get candidate(): boolean {
    const words = this.line.words;
    this.candidateIs ??= neutralLine(words) || (!proseLine(words) && lineMathOf(this.line).formula);
    return this.candidateIs;
  }
  /** The ids of its glyphs, lowest and highest. */
  get first(): number {
    return this.idRange().first;
  }
  get last(): number {
    return this.idRange().last;
  }
  private idRange() {
    if (!this.ids) {
      let first = Number.POSITIVE_INFINITY;
      let last = Number.NEGATIVE_INFINITY;
      for (const w of this.line.words)
        for (const g of w.glyphs) {
          if (g.id < first) first = g.id;
          if (g.id > last) last = g.id;
        }
      this.ids = { first, last };
    }
    return this.ids;
  }
}

/** Whether two spans overlap by more than `tol`. */
const overlapX = (a0: number, a1: number, b0: number, b1: number, tol: number) =>
  Math.min(a1, b1) - Math.max(a0, b0) > tol;

/** The bars that stand in a host line: between its top (one em over its baseline) and it. */
function barsOf(host: RegionLine, bars: readonly Bar[]): Bar[] {
  const top = host.row.y - host.row.size;
  return bars.filter((b) => b.box.y0 >= top && b.box.y0 <= host.row.y);
}

/**
 * Whether `line` may be absorbed by `host` (the words test of the module comment), given the
 * classes of the host's words and the host's bars.
 */
function standsIn(
  cand: LineInfo,
  host: LineInfo,
  hostBars: readonly Bar[],
  inks: ReadonlyMap<number, InkBox>,
): boolean {
  const words = host.line.words;
  // Mathematics on one side or the other: the line is a formula line, the host holds a math
  // token, or the line stands over a bar of the host.
  let math = cand.formula || host.classes.includes("math");
  // The host's leftmost right end and rightmost left end: a word is in a gap when host words
  // stand on both sides of it.
  let leftmost = Number.POSITIVE_INFINITY;
  let rightmost = Number.NEGATIVE_INFINITY;
  for (const h of words) {
    if (h.x1 < leftmost) leftmost = h.x1;
    if (h.x0 > rightmost) rightmost = h.x0;
  }
  for (const w of cand.line.words) {
    const tol = TOL_X_EM * w.size;
    const accent = w.glyphs.every(isAccent);
    let over = false;
    for (const [k, h] of words.entries()) {
      if (!overlapX(w.x0, w.x1, h.x0, h.x1, tol)) continue;
      // Over a math token (a limit over its operator); an accent over any word but prose ("Û."
      // of arxiv-2611.23934). Text over a word that is no math token is a line of its own
      // (fr-2026-23601: "$292.00." wrapped under "$283.00").
      if (host.classes[k] === "prose" || (!accent && host.classes[k] !== "math")) return false;
      over = true;
    }
    // A radical bar starts where its sign ends: met within tolX. (Looked for only when it can
    // still tell: over a word with mathematics known, the word passes either way.)
    const onBar =
      (!over || !math) &&
      hostBars.some((bar) => overlapX(w.x0, w.x1, bar.box.x0, bar.box.x1, -tol));
    if (onBar) math = true;
    if (over || onBar) continue;
    // In a gap: host words on both sides of it.
    if (leftmost > w.x0 + tol || rightmost < w.x1 - tol) return false;
  }
  return math || inFence(cand.line, words, inks);
}

/**
 * Whether `line` stands inside a fence of the host's `words`: between an opening delimiter and a
 * closing one whose ink is taller than a line of their size and spans the middle of the line's
 * box. A fence is drawn tall for what it holds: the rows of a matrix set in a sentence, with no
 * mathematics in the sentence or in the rows (word-eq3-cambria-2col p3, `the matrix (1 0; 0 1)
 * is the identity.`: the baseline of the lower row, 277.06, is under the bottom of the
 * parentheses' ink, 276.25, so the middle of the row is tested, not its baseline).
 */
function inFence(
  line: RegionLine,
  words: readonly Word[],
  inks: ReadonlyMap<number, InkBox>,
): boolean {
  if (inks.size === 0) return false;
  const y = (line.y0 + line.y1) / 2;
  let open = false;
  let close = false;
  for (const h of words)
    for (const g of h.glyphs) {
      const opens = OPENS.has(g.c);
      const closes = CLOSES.has(g.c);
      if (!opens && !closes) continue;
      const ink = inks.get(g.id);
      const b = glyphBox(g);
      if (!ink || ink.bottom - ink.top <= b.y1 - b.y0 || ink.top > y || ink.bottom < y) continue;
      const tol = TOL_X_EM * g.style.size;
      if (opens && g.x + g.w <= line.x0 + tol) open = true;
      if (closes && g.x >= line.x1 - tol) close = true;
    }
  return open && close;
}

/** Whether the ink of a glyph of `line` reaches the baseline `y`. */
function inkReaches(line: RegionLine, y: number, inks: ReadonlyMap<number, InkBox>): boolean {
  if (inks.size === 0) return false;
  for (const w of line.words)
    for (const g of w.glyphs) {
      const ink = inks.get(g.id);
      if (ink && ink.top <= y && ink.bottom >= y) return true;
    }
  return false;
}

/** The word each piece of a word was cut from (`partsApart`). */
const cutFrom = new WeakMap<Word, Word>();

/** The word of the page that `w` was cut from by `absorb`, if it is a piece of one. */
export function sourceWord(w: Word): Word | undefined {
  return cutFrom.get(w);
}

/** A word of some of the glyphs of `w`, in their order, on baseline `y`. */
function pieceOf(w: Word, glyphs: Glyph[], y: number): Word {
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let size = 0;
  let text = "";
  for (const g of glyphs) {
    x0 = Math.min(x0, g.x);
    x1 = Math.max(x1, g.x + g.w);
    size = Math.max(size, g.style.size);
    text += g.c;
  }
  const piece: Word = { glyphs, x0, x1, y, size, text, ...(w.tag ? { tag: w.tag } : {}) };
  cutFrom.set(piece, cutFrom.get(w) ?? w);
  return piece;
}

/** A part of a fraction is no script of the line: its glyph as it was set, unmarked. */
function unmarked(g: Glyph): Glyph {
  const { hostY: _host, setSize, ...rest } = g;
  return { ...rest, style: { ...g.style, vert: "", size: setSize ?? g.style.size } };
}

/**
 * The parts of fractions set in a line of text at a script's size, as lines of their own. The
 * reader gives them the line as their host (the numerator raised beside the word before it is a
 * superscript by every test of a script, the denominator a subscript: word-eq3-cambria-2col p2,
 * `π²/6`, `𝜋` at 661.42 and `6` at 672.46, both hosted at 667.42), so they are glyphs of the line
 * and no lines; written as its scripts they come out denominator first (`ab ≤ ₄ ¹`, word-eq5-tight
 * p2). A fraction bar that stands in the line (between an em over its baseline and the baseline)
 * has as its parts the glyphs of the line the reader marked as scripts within the bar's extent,
 * over the bar or under it (by the baseline; a glyph that hangs from its origin, TeX's radical
 * sign, by the middle of its ink: arxiv-2611.21759 p8, `1/√d`), when
 *
 * 1. no glyph of the line that the reader did not mark lies within the bar's extent: the line is
 *    then a part itself (a denominator with subscripts has the bar within an em over it:
 *    arxiv-2611.23934 p7 (9), `Δ_{ki}Δ_{kj}` under a bar);
 * 2. every glyph under the bar that has a baseline stands under the line's: a fraction whose
 *    parts both stand over the line is raised, an exponent (arxiv-2611.24756 p9, `(t−s)^{1/4}`);
 * 3. both parts are there: glyphs of the line on that side, or a line on that side within
 *    DEFAULT_STEP_EM of the bar with a word within its extent.
 *
 * Those glyphs are cut from their words (each run of a word's glyphs of one kind a word, the
 * kept runs staying in the line) and make a line over and a line under it, unmarked at the sizes
 * they were set at (`Glyph.setSize`), which `absorb` takes back into the line as an atom with
 * the bar. A cut glyph is a copy with the original's id. Lines with no such bar are returned as
 * they are.
 */
function partsApart(lines: readonly RegionLine[], page: AbsorbPage): readonly RegionLine[] {
  const fractions = page.bars.filter((b) => b.kind === "fraction");
  if (fractions.length === 0) return lines;
  let out: RegionLine[] | null = null;
  for (const [k, line] of lines.entries()) {
    const y = line.row.y;
    const em = line.row.size;
    const over = new Set<Glyph>();
    const under = new Set<Glyph>();
    for (const b of fractions) {
      if (b.box.y0 < y - em || b.box.y0 > y || b.box.x0 >= line.x1 || b.box.x1 <= line.x0) continue;
      const up: Glyph[] = [];
      const down: Glyph[] = [];
      let own = false;
      for (const w of line.words) {
        if (w.atom) continue;
        for (const g of w.glyphs) {
          const tol = TOL_X_EM * g.style.size;
          if (g.x < b.box.x0 - tol || g.x + g.w > b.box.x1 + tol) continue;
          if (g.style.vert === "" || g.hostY === undefined) {
            if (g.c.trim() !== "") own = true;
            continue;
          }
          const ink = page.inks.get(g.id);
          const level = ink && glyphHangs(g, page.inks) ? (ink.top + ink.bottom) / 2 : g.y;
          (level < b.box.y0 ? up : down).push(g);
        }
      }
      if (own || (up.length === 0 && down.length === 0)) continue;
      if (down.some((g) => g.y <= y && !glyphHangs(g, page.inks))) continue;
      const reach = DEFAULT_STEP_EM * em;
      const tol = TOL_X_EM * em;
      const lineOn = (above: boolean) =>
        lines.some(
          (l) =>
            l !== line &&
            (above ? l.row.y < b.box.y0 : l.row.y > y) &&
            Math.abs(l.row.y - b.box.y0) <= reach &&
            l.words.some((w) => w.x0 >= b.box.x0 - tol && w.x1 <= b.box.x1 + tol),
        );
      if ((up.length === 0 && !lineOn(true)) || (down.length === 0 && !lineOn(false))) continue;
      for (const g of up) over.add(g);
      for (const g of down) under.add(g);
    }
    if (over.size === 0 && under.size === 0) {
      out?.push(line);
      continue;
    }
    out ??= lines.slice(0, k);
    const kept: Word[] = [];
    const num: Word[] = [];
    const den: Word[] = [];
    for (const w of line.words) {
      if (w.atom || !w.glyphs.some((g) => over.has(g) || under.has(g))) {
        kept.push(w);
        continue;
      }
      // Runs of the word's glyphs of one kind (0 kept, 1 over, 2 under), in their order.
      let run: Glyph[] = [];
      let kind = 0;
      const flush = () => {
        if (run.length === 0) return;
        if (kind === 0) kept.push(pieceOf(w, run, w.y));
        else {
          const set = run.map(unmarked);
          (kind === 1 ? num : den).push(pieceOf(w, set, median(set.map((g) => g.y))));
        }
        run = [];
      };
      for (const g of w.glyphs) {
        const next = over.has(g) ? 1 : under.has(g) ? 2 : 0;
        if (next !== kind) flush();
        kind = next;
        run.push(g);
      }
      flush();
    }
    const lineOfWords = (words: Word[]) => {
      words.sort((a, b) => a.x0 - b.x0);
      return lineOf(line.source, partOf(words), words);
    };
    if (num.length > 0) out.push(lineOfWords(num));
    if (kept.length > 0) {
      kept.sort((a, b) => a.x0 - b.x0);
      out.push(lineOf(line.source, { ...line.row, words: kept }, kept));
    }
    if (den.length > 0) out.push(lineOfWords(den));
  }
  return out ?? lines;
}

/**
 * The lines of one region (top down) with the satellites and formula lines that stand in another
 * line taken into it as atoms, the parts of a fraction set in a line among its glyphs taken out
 * first (`partsApart`). Lines not absorbed and hosting nothing are returned as they are.
 */
export function absorb(given: readonly RegionLine[], page: AbsorbPage): RegionLine[] {
  // Recognised text has no stacks: its baselines are the recogniser's, its glyphs no font's (a
  // shift is no evidence there either).
  if (page.ocrLayer || page.recognized) return [...given];
  const lines = partsApart(given, page);
  if (lines.length < 2) return [...lines];
  const infos = lines.map((line) => new LineInfo(line));
  // The line step is known to one bin of its measure (a step of 13.74 pt falls in the bin under
  // that of 13.8): a line within one bin of it is a line of text (nist-sp800-38d p23). A step
  // under the page's em is its stacks', not its text's (`textStep`).
  const step = (textStep(page.metrics) || Number.POSITIVE_INFINITY) - STEP_BIN_PT;
  const hostBars = new Map<LineInfo, Bar[]>();
  const barsFor = (h: LineInfo) => {
    let list = hostBars.get(h);
    if (!list) {
      list = barsOf(h.line, page.bars);
      hostBars.set(h, list);
    }
    return list;
  };
  const sorted = [...infos].sort((a, b) => a.line.row.y - b.line.row.y);

  // The hosts looked at for a line: those within the longest reach of its baseline, or whose
  // baseline its ink reaches (the others pass no test below).
  const longest = Math.min(DEFAULT_STEP_EM * Math.max(...infos.map((i) => i.line.row.size)), step);
  const ys = sorted.map((i) => i.line.row.y);
  const firstAt = (y: number) => {
    let lo = 0;
    let hi = ys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ys[mid] < y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const passingOf = new Map<LineInfo, LineInfo[]>();
  for (const cand of infos) {
    const y = cand.line.row.y;
    let top = y - longest;
    let bottom = y + longest;
    if (page.inks.size > 0)
      for (const w of cand.line.words)
        for (const g of w.glyphs) {
          const ink = page.inks.get(g.id);
          if (!ink) continue;
          top = Math.min(top, ink.top);
          bottom = Math.max(bottom, ink.bottom);
        }
    const passing: LineInfo[] = [];
    let known = false;
    for (let k = firstAt(top); k < sorted.length && ys[k] <= bottom; k++) {
      const host = sorted[k];
      if (host === cand) continue;
      const reach = Math.min(DEFAULT_STEP_EM * host.line.row.size, step);
      const dy = Math.abs(host.line.row.y - y);
      if (dy >= reach && !inkReaches(cand.line, host.line.row.y, page.inks)) continue;
      // Across: the host's words or its fraction bars meet the line (a fraction that opens a
      // line of a sentence stands left of its words but its bar: arxiv-2611.19326 p11, the
      // denominator `2` of `⌈(3+√(8k+1))/2⌉` at the start of a line). A
      // radical bar is not counted: it stands over the line it roots, which is the stack's part,
      // not its line (arxiv-2611.12482 (24): the line of `√` would take its radicand).
      const apart = (x0: number, x1: number) => x1 <= cand.line.x0 || x0 >= cand.line.x1;
      if (
        apart(host.line.x0, host.line.x1) &&
        (page.bars.length === 0 ||
          barsFor(host).every((b) => b.kind !== "fraction" || apart(b.box.x0, b.box.x1)))
      )
        continue;
      // Geometry first: the words of a line are classed only when another line is within its
      // reach across and down.
      if (!known) {
        if (!cand.candidate) break;
        known = true;
      }
      if (standsIn(cand, host, barsFor(host), page.inks)) passing.push(host);
    }
    if (passing.length > 0) passingOf.set(cand, passing);
  }
  if (passingOf.size === 0) return [...lines];
  // The host of a line, of those it passes for but `without`.
  const choose = (cand: LineInfo, without: ReadonlySet<LineInfo>): LineInfo | null => {
    const all = (passingOf.get(cand) ?? []).filter((h) => !without.has(h));
    if (all.length === 0) return null;
    const y = cand.line.row.y;
    // A part of a fraction goes with the line whose bar it stands over or under, when one does
    // (arxiv-2611.19326 p7, the denominators `2` of `⌈(3+√(8k+1))/2⌉` in a
    // line of a sentence that is itself a candidate, taken by the line of prose under it).
    const atBar = all.filter((h) =>
      barsFor(h).some((bar) =>
        cand.line.words.some((w) =>
          overlapX(w.x0, w.x1, bar.box.x0, bar.box.x1, TOL_X_EM * w.size),
        ),
      ),
    );
    const passing = atBar.length > 0 ? atBar : all;
    // Drawn with it: the host holds the glyph drawn just before or just after it.
    const drawn = passing.filter((h) =>
      h.line.words.some((w) =>
        w.glyphs.some((g) => g.id === cand.first - 1 || g.id === cand.last + 1),
      ),
    );
    // A stack ends at a line that is not itself a part of one: of the lines drawn with it, or
    // else of all, one that is no candidate goes first (an operator between its upper limit and
    // its line is taken by its line), then the nearest.
    const pool = drawn.length > 0 ? drawn : passing;
    const rank = (h: LineInfo) => (h.candidate ? 1 : 0);
    let best = pool[0];
    for (const h of pool) {
      const d = rank(h) - rank(best);
      if (d < 0 || (d === 0 && Math.abs(h.line.row.y - y) < Math.abs(best.line.row.y - y)))
        best = h;
    }
    return best;
  };
  const hostOf = new Map<LineInfo, LineInfo>();
  for (const cand of passingOf.keys()) {
    const h = choose(cand, new Set());
    if (h) hostOf.set(cand, h);
  }

  // A cycle (two parts of a stack that stand in each other: the pieces of a brace) is broken at
  // the line of the most glyphs in it (the highest of equals), which takes the host it would
  // have outside the cycle, if any. Each break leaves its line one host fewer: it ends.
  const glyphCount = (i: LineInfo) => i.line.words.reduce((n, w) => n + w.glyphs.length, 0);
  const excluded = new Map<LineInfo, Set<LineInfo>>();
  for (let broken = true; broken; ) {
    broken = false;
    for (const start of hostOf.keys()) {
      const path: LineInfo[] = [];
      let at = start;
      while (hostOf.has(at) && !path.includes(at)) {
        path.push(at);
        at = hostOf.get(at) as LineInfo;
      }
      if (!path.includes(at)) continue;
      const cycle = path.slice(path.indexOf(at));
      let root = cycle[0];
      for (const c of cycle)
        if (
          glyphCount(c) > glyphCount(root) ||
          (glyphCount(c) === glyphCount(root) && c.line.row.y < root.line.row.y)
        )
          root = c;
      const without = excluded.get(root) ?? new Set<LineInfo>();
      for (const c of cycle) without.add(c);
      excluded.set(root, without);
      const next = choose(root, without);
      if (next) hostOf.set(root, next);
      else hostOf.delete(root);
      broken = true;
      break;
    }
  }
  // Each absorbed line goes to the line at the end of its chain.
  const rootOf = (start: LineInfo): LineInfo => {
    let at = start;
    while (hostOf.has(at)) at = hostOf.get(at) as LineInfo;
    return at;
  };
  const groups = new Map<LineInfo, LineInfo[]>();
  for (const cand of hostOf.keys()) {
    const root = rootOf(cand);
    const list = groups.get(root);
    if (list) list.push(cand);
    else groups.set(root, [cand]);
  }

  const gone = new Set<RegionLine>();
  const replaced = new Map<RegionLine, RegionLine>();
  for (const [host, absorbed] of groups) {
    for (const a of absorbed) gone.add(a.line);
    replaced.set(
      host.line,
      withAtoms(
        host.line,
        absorbed.map((a) => a.line),
        page,
      ),
    );
  }
  const out: RegionLine[] = [];
  for (const l of lines) {
    if (gone.has(l)) continue;
    out.push(replaced.get(l) ?? l);
  }
  return out;
}

/**
 * The tall delimiters words open and leave open (`tallDelimiters`: their ink known and taller than
 * a line of their size), less those they close.
 */
function fenceDepth(words: readonly Word[], inks: ReadonlyMap<number, InkBox>): number {
  let depth = 0;
  for (const w of words)
    for (const g of w.glyphs) {
      if (!OPENS.has(g.c) && !CLOSES.has(g.c)) continue;
      const ink = inks.get(g.id);
      const b = glyphBox(g);
      if (!ink || ink.bottom - ink.top <= b.y1 - b.y0) continue;
      if (OPENS.has(g.c) && !CLOSES.has(g.c)) depth++;
      else if (CLOSES.has(g.c) && !OPENS.has(g.c)) depth--;
    }
  return depth;
}

/**
 * Whether host word `h` is one tall delimiter (its ink taller than a line of its size) that
 * opens before `span` and ends within FENCE_BESIDE_EM of it, or closes after it and starts within
 * that of its end.
 */
function fences(
  h: Word,
  span: { x0: number; x1: number },
  em: number,
  inks: ReadonlyMap<number, InkBox>,
): boolean {
  if (h.glyphs.length !== 1) return false;
  const g = h.glyphs[0];
  const opens = OPENS.has(g.c) && h.x1 <= span.x0 && span.x0 - h.x1 < FENCE_BESIDE_EM * em;
  const closes = CLOSES.has(g.c) && h.x0 >= span.x1 && h.x0 - span.x1 < FENCE_BESIDE_EM * em;
  if (!opens && !closes) return false;
  const ink = inks.get(g.id);
  const box = glyphBox(g);
  return ink !== undefined && ink.bottom - ink.top > box.y1 - box.y0;
}

/** The host line with the words of `absorbed` and the host words they stand over as atoms. */
function withAtoms(
  host: RegionLine,
  absorbed: readonly RegionLine[],
  page: AbsorbPage,
): RegionLine {
  const taken = absorbed.flatMap((l) => l.words);
  // Spans of the atoms along the line: the absorbed words, merged where they overlap or touch,
  // grown by the host words and the bars they meet until nothing more is met.
  const spans = taken.map((w) => ({ x0: w.x0, x1: w.x1, words: [w] })).sort((a, b) => a.x0 - b.x0);
  const merged: Array<{ x0: number; x1: number; words: Word[] }> = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.x0 <= last.x1) {
      last.x1 = Math.max(last.x1, s.x1);
      last.words.push(...s.words);
    } else merged.push({ x0: s.x0, x1: s.x1, words: [...s.words] });
  }
  const own = new Set<Word>();
  const bars = page.bars;
  // Bars between the highest and the lowest of the lines, as a row's are (a
  // fraction in a denominator has its bar under the host line).
  const top = Math.min(...absorbed.map((l) => l.y0), host.y0);
  const bottom = Math.max(...absorbed.map((l) => l.y1), host.y1);
  const em = host.row.size;
  const atomBars = merged.map(() => [] as Bar[]);
  // The bars of any span: spans joined keep theirs.
  const held = new Set<Bar>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const [k, s] of merged.entries()) {
      for (const h of host.words) {
        if (own.has(h) || !overlapX(s.x0, s.x1, h.x0, h.x1, 0)) continue;
        own.add(h);
        s.words.push(h);
        s.x0 = Math.min(s.x0, h.x0);
        s.x1 = Math.max(s.x1, h.x1);
        changed = true;
      }
      // A tall delimiter of the host just before the span or just after it, with nothing
      // between, is its fence (FENCE_BESIDE_EM).
      if (page.inks.size > 0)
        for (const h of host.words) {
          if (own.has(h) || !fences(h, s, em, page.inks)) continue;
          own.add(h);
          s.words.push(h);
          s.x0 = Math.min(s.x0, h.x0);
          s.x1 = Math.max(s.x1, h.x1);
          changed = true;
        }
      for (const b of bars) {
        if (held.has(b)) continue;
        // A radical bar starts where its sign ends: met within tolX.
        if (!overlapX(s.x0, s.x1, b.box.x0, b.box.x1, -TOL_X_EM * em)) continue;
        if (b.box.y0 < top - ACCENT_GAP * em || b.box.y0 > bottom) continue;
        atomBars[k].push(b);
        held.add(b);
        s.x0 = Math.min(s.x0, b.box.x0);
        s.x1 = Math.max(s.x1, b.box.x1);
        changed = true;
      }
    }
    // Spans grown into each other are one, and so are the spans of a fence: one that leaves a
    // tall delimiter open and the next, which closes one, with no word of the host between them
    // (arxiv-2611.19326 p1, `⌈(3 + √(8k+1))/2⌉` in a sentence, whose `⌉`
    // stands 1.3 pt right of the end of its fraction's bar and was a formula of its own).
    for (let k = merged.length - 1; k > 0; k--) {
      const a = merged[k - 1];
      const b = merged[k];
      if (
        b.x0 > a.x1 &&
        !(
          fenceDepth(a.words, page.inks) > 0 &&
          fenceDepth(b.words, page.inks) < 0 &&
          !host.words.some((h) => !own.has(h) && h.x0 >= a.x1 && h.x1 <= b.x0)
        )
      )
        continue;
      a.x1 = Math.max(a.x1, b.x1);
      a.x0 = Math.min(a.x0, b.x0);
      a.words.push(...b.words);
      atomBars[k - 1].push(...atomBars[k]);
      merged.splice(k, 1);
      atomBars.splice(k, 1);
      changed = true;
    }
  }
  const lineOfWord = new Map<Word, number>();
  for (const w of host.words) lineOfWord.set(w, host.row.y);
  for (const l of absorbed) for (const w of l.words) lineOfWord.set(w, l.row.y);
  const atomWords: Word[] = merged.map((s, k) => {
    const words = [...s.words].sort((a, b) => a.x0 - b.x0);
    // Its lines, top down, each left to right: what is written when the tree is not read.
    const byLine = new Map<number, Word[]>();
    for (const w of words) {
      const y = lineOfWord.get(w) ?? w.y;
      const list = byLine.get(y);
      if (list) list.push(w);
      else byLine.set(y, [w]);
    }
    const atomLines = [...byLine.entries()].sort((a, b) => a[0] - b[0]).map(([, ws]) => ws);
    const node = parseMath(words, atomBars[k], page.inks, false, host.row.size);
    let y0 = Number.POSITIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const l of [host, ...absorbed])
      if (l.words.some((w) => words.includes(w))) {
        y0 = Math.min(y0, l.y0);
        y1 = Math.max(y1, l.y1);
      }
    const atom: MathAtom = {
      box: { x0: s.x0, x1: s.x1, y0, y1 },
      baseline: host.row.y,
      node,
      words,
      lines: atomLines,
      bars: atomBars[k],
    };
    return {
      glyphs: atomLines.flatMap((ws) => ws.flatMap((w) => w.glyphs)),
      x0: s.x0,
      x1: s.x1,
      y: host.row.y,
      size: host.row.size,
      text: node
        ? linearText(node).trim()
        : atomLines.map((ws) => ws.map((w) => w.text).join(" ")).join(" "),
      atom,
    };
  });
  const words = [...host.words.filter((w) => !own.has(w)), ...atomWords].sort(
    (a, b) => a.x0 - b.x0,
  );
  return lineOf(host.source, host.row, words);
}
