/**
 * Displayed formulas: `mathZones` finds, among the lines of one region (after `absorb`), the formulas set
 * off from the text, as zones of the region's flow, each cut into rows (one equation, one
 * paragraph in Word) with their labels.
 *
 * 1. Seeds. A formula line is a seed when it is set off: a label at an edge of the region, both
 *    ends DISPLAY_INSET or more inside it (or centred and shorter by twice that), or a stack (an
 *    atom in it, a satellite line or a bar within its reach). The first line of a paragraph (it
 *    reaches the right edge, and the next line, one step under, starts at the left edge) is set
 *    off by a label only. A line with drawing within a line step of it (a
 *    rule, a picture, the edge of a frame or a lattice) and no label is a label of a drawing: no
 *    seed. A formula line under a line of text is a line of that
 *    text, no seed, when it stands one line step under it and starts at the left edge under a
 *    full line (to the edge, or no room there for its first word), or inside the frame where a
 *    part of that line starts (the text of a list item or of a reference, past its label); a
 *    line with a label is not tested. The first line of an item of a list (a number or a bullet,
 *    then a word of prose) or of a caption (`CAPTION_RE`) is text.
 * 2. Growth. A seed takes the line above or under it while that line is a formula line, a
 *    satellite or a label, stands less than ZONE_GAP from the zone, and overlaps the zone across,
 *    overlaps its height (the parts of a stack interleave) or is set off itself. Prose stops it.
 * 3. Rows. The formula lines top down: a line nearer to the one before than a stack's reach
 *    (`STACK_REACH`), with a satellite between them, opening with a relation or a binary
 *    operator, or after a line that leaves a fence open, is of its row, unless both carry a
 *    label; a satellite or a label line goes with the formula line nearest it. A label marks the
 *    row of its line (a label line alone: the row whose height its baseline lies in, or the
 *    nearest), and then the run of rows about it whose middle is nearest its own (a label is
 *    centred on a split equation); a row has one label, a second stays text of it. One row is
 *    parsed as one tree (`parseMath`), the label left out.
 */

import { EMPTY_ARG } from "./_math-linear.js";
import { captionOf } from "./_pdf-figures.js";
import { type Box, SEG_DESCENT_EM, TOL_X_EM, textBottom, textTop } from "./_pdf-geom.js";
import { COL_STRIP_EM } from "./_pdf-lattice.js";
import { BULLET_RE, LETTER_RE, NUMBER_RE, ROMAN_RE, type RegionLine } from "./_pdf-lines.js";
import { CLOSES_ONLY, OPENS_ONLY, parseMath } from "./_pdf-math-parse.js";
import { linearText } from "./_pdf-math-write.js";
import {
  CLOSES,
  type LineMath,
  MATH_LINE,
  type MathEvidence,
  type MathLabel,
  type MathNode,
  type MathPart,
  type MathRow,
  type MathZone,
  OPENS,
  PIECES,
  type TallDelimiter,
  fenceHolds,
  isRelation,
  lineMath,
  lineMathOf,
  neutralLine,
  proseLine,
  tallDelimiters,
} from "./_pdf-math.js";
import { STEP_BIN_PT, textStep } from "./_pdf-metrics.js";
import { DEFAULT_STEP_EM, type Evidence, type Span } from "./_pdf-model.js";
import { ACCENT_GAP, type Bar, type InkBox, type PageContent, type Word } from "./_pdf-page.js";
import { SCRIPT_SIZE_SHARE } from "./_pdf-scripts.js";

/**
 * An equation number: "(9)", "(1.4)", "(A.2)", "(12a)", "(7′)" (`LABEL_RE`: the 237 tags of
 * the twins).
 */
export const LABEL_RE = /^\([0-9A-Za-z.\-′']{1,8}\)$/;
/** A label stands this far, em, from the rest of its line (`LABEL_GAP`: `COL_STRIP`). */
export const LABEL_GAP_EM = COL_STRIP_EM;
/** A display is set in by this much, em, from each edge of its column. */
export const DISPLAY_INSET_EM = 1;
/** The lines of one display stand less than this many line steps apart (`ZONE_GAP`). */
export const ZONE_GAP_STEPS = 1;

/** What `mathZones` reads of the page besides the region's lines. */
export type ZonePage = Pick<
  PageContent,
  "bars" | "inks" | "metrics" | "rules" | "vrules" | "frames" | "pictures" | "lattices"
>;

const test = (rule: string, value: number, limit: number, pass: boolean): Evidence => ({
  rule,
  value,
  limit,
  unit: "em",
  pass,
});

/**
 * A number is at most this many words: one set as mathematics is cut at the thin space after its
 * point (word-eq6-wide, `(𝐴.` and `10)` 1.7 pt, 0.15 em, apart: two words).
 */
export const LABEL_WORDS = 3;

/**
 * The text of a number: its words together, letters of the mathematical alphabets folded to
 * their letters (NFKC: `(𝐴.` `1)` is "(A.1)", as Word's own source of word-eq6-wide has it).
 */
export const labelText = (words: readonly Word[]): string => {
  const text = words.length === 1 ? words[0].text : words.map((w) => w.text).join("");
  for (let k = 0; k < text.length; k++)
    if (text.charCodeAt(k) > 0x7f) return text.normalize("NFKC");
  return text;
};

/**
 * The label of a line at an edge of the frame, apart from the rest of the line, or null: the
 * last (or first) words of the line, LABEL_WORDS at most and less than LABEL_GAP apart, read
 * together (`labelText`); the gap before (after) the label is measured from its first (last)
 * word. A number closes with `)` and opens with `(`: no other line is read further.
 */
function labelOf(words: readonly Word[], frame: Span): MathLabel | null {
  if (words.length === 0) return null;
  const last = words[words.length - 1];
  const first = words[0];
  const tol = (w: Word) => TOL_X_EM * w.size;
  const gap = (w: Word) => LABEL_GAP_EM * w.size;
  if (last.text.endsWith(")") && last.x1 >= frame.x1 - DISPLAY_INSET_EM * last.size - tol(last)) {
    for (let n = 1; n <= LABEL_WORDS && n <= words.length; n++) {
      const from = words.length - n;
      // The words of a label stand less than LABEL_GAP apart.
      if (n > 1 && words[from + 1].x0 - words[from].x1 >= gap(last)) break;
      const part = words.slice(from);
      if (!LABEL_RE.test(labelText(part))) continue;
      const before = words[from - 1];
      if (!before || words[from].x0 - before.x1 >= gap(last)) return { words: part, side: "right" };
      break;
    }
  }
  if (first.text.startsWith("(") && first.x0 <= frame.x0 + tol(first)) {
    for (let n = 1; n <= LABEL_WORDS && n < words.length; n++) {
      if (n > 1 && words[n - 1].x0 - words[n - 2].x1 >= gap(first)) break;
      const part = words.slice(0, n);
      if (!LABEL_RE.test(labelText(part))) continue;
      if (words[n].x0 - words[n - 1].x1 >= gap(first)) return { words: part, side: "left" };
      break;
    }
  }
  return null;
}

/**
 * A line of the region as `mathZones` weighs it. Its place (label, inset) is found at once; what
 * its words hold (classes, share, whether it opens an item) when asked: a line is read only once
 * its place could set it off, so prose is never classed.
 */
class LineInfo {
  readonly line: RegionLine;
  /** The words without the label. */
  readonly words: readonly Word[];
  readonly label: MathLabel | null;
  /** A label and nothing else. */
  readonly labelOnly: boolean;
  /** Set off from the text by its place (label, inset): the tests passed. */
  readonly setOff: MathEvidence[] = [];
  readonly em: number;
  private math: LineMath | null = null;
  private itemIs: boolean | null = null;
  private proseIs: boolean | null = null;
  private satelliteIs: boolean | null = null;
  private sentenceIs: boolean | null = null;
  /** It starts at the left edge of its frame. */
  private readonly atLeft: boolean = false;
  /** The tall delimiters of the region's lines, found when first asked (`fencedNumber`). */
  private readonly tall: () => readonly TallDelimiter[];
  private fencedIs: boolean | null = null;
  private depthIs: number | null = null;

  constructor(line: RegionLine, frame: Span, tall: () => readonly TallDelimiter[] = () => []) {
    this.line = line;
    this.tall = tall;
    this.em = line.row.size;
    const label = labelOf(line.words, frame);
    const own = label ? new Set(label.words) : null;
    const words = own ? line.words.filter((w) => !own.has(w)) : line.words;
    this.label = label;
    this.words = words;
    this.labelOnly = label !== null && words.length === 0;
    if (label && words.length > 0) this.setOff.push("label");
    if (words.length > 0) {
      const x0 = words[0].x0;
      const x1 = words[words.length - 1].x1;
      const inset = DISPLAY_INSET_EM * this.em;
      const tol = TOL_X_EM * this.em;
      this.atLeft = x0 - frame.x0 <= tol;
      const width = frame.x1 - frame.x0;
      const centred =
        Math.abs((x0 + x1) / 2 - (frame.x0 + frame.x1) / 2) <= tol && x1 - x0 <= width - 2 * inset;
      if ((x0 - frame.x0 >= inset && frame.x1 - x1 >= inset) || centred) this.setOff.push("inset");
    }
  }

  /** The fences its words open and leave open, less those they close (`fenceDepth`). */
  get depth(): number {
    this.depthIs ??= fenceDepth(this);
    return this.depthIs;
  }
  private get m(): LineMath {
    this.math ??= this.label ? lineMath(this.words) : lineMathOf(this.line);
    return this.math;
  }
  /**
   * The first line of an item of a list (its number, letter, roman number or bullet, then a word
   * of prose) or of a caption ("Figure 1:", "Algorithm 2:"): text, whatever its share. Its number
   * is the list's or the caption's, no equation's (nist-sp800-38d, its algorithms: "4. Return
   * Z128.", "Algorithm 2: GHASHH (X)", "Figure 1: GHASHH (X1 || X2 || ... || Xm) = Ym."; an item
   * "(i) if k = (n choose 2), then" of arxiv-2611.19326 and its stack).
   */
  get item(): boolean {
    const words = this.words;
    const marker = words[0]?.text ?? "";
    this.itemIs ??=
      (words.length > 1 &&
        (NUMBER_RE.test(marker) ||
          BULLET_RE.test(marker) ||
          LETTER_RE.test(marker) ||
          ROMAN_RE.test(marker)) &&
        this.m.classes[1] === "prose") ||
      (!this.label && captionOf(this.line) !== null);
    return this.itemIs;
  }
  /** Prose for certain, from its first words (`proseLine`): no formula line, no satellite. */
  private get prose(): boolean {
    this.proseIs ??= this.math ? !this.math.formula && this.math.prose > 0 : proseLine(this.words);
    return this.proseIs;
  }
  get formula(): boolean {
    return (!this.prose && this.m.formula && !this.item && !this.sentence) || this.fencedNumber;
  }
  /**
   * A numbered line of neutral words inside a tall fence: an array of numbers set between tall
   * delimiters, `(1 2 3; 4 5 6) (B.5)`. Its number read as a label, every word left is neutral
   * (digits) and no word tells mathematics; the fence does, drawn taller than a line of its size
   * for what it holds. A formula line when it lies between (or holds) an opening and a closing
   * delimiter of the region whose ink is taller than a line of their size and spans the middle of
   * the line's box (as `inFence` of `_pdf-math-lines.ts` tests a line in a sentence). A numbered
   * line of digits without that drawing stays text.
   */
  private get fencedNumber(): boolean {
    if (this.fencedIs === null)
      this.fencedIs = this.label !== null && this.satellite && betweenFences(this, this.tall());
    return this.fencedIs;
  }
  /**
   * A line of a sentence: it starts at the left edge of its frame, carries no label, and its
   * first word that is not neutral is a word of prose. Text, whatever its share: a sentence dense
   * with mathematics is no display (word-eq1-calibri p5, `A set 𝐴 ⊆ ℝ is bounded when |𝑥| ≤ 𝑀
   * for all 𝑥 ∈ 𝐴 and some 𝑀 > 0.`, a share of 0.58, was a line of the zone of (23) under it
   * and the row was refused; p4 (19) the same under `If 𝑓(𝑥) = 𝑥³ then …`).
   */
  private get sentence(): boolean {
    if (this.sentenceIs === null) {
      this.sentenceIs = false;
      if (!this.label && this.atLeft) {
        const first = this.m.classes.find((c) => c !== "neutral");
        this.sentenceIs = first === "prose";
      }
    }
    return this.sentenceIs;
  }
  /** Neutral words only, decided by its first word that is not (`neutralLine`). */
  get satellite(): boolean {
    this.satelliteIs ??=
      this.words.length > 0 && (this.math ? this.math.satellite : neutralLine(this.words));
    return this.satelliteIs;
  }
  get share(): number {
    return this.m.share;
  }
}

/**
 * Whether a line lies between an opening and a closing delimiter of `tall` whose ink spans the
 * middle of its box: the opener ends at the left of its other words, the closer starts at the
 * right of them (within tolX of the delimiter's size), the opener before the closer. Delimiters
 * of the line itself count: it holds the fence.
 */
function betweenFences(i: LineInfo, tall: readonly TallDelimiter[]): boolean {
  if (tall.length === 0) return false;
  const y = (i.line.y0 + i.line.y1) / 2;
  const fence = new Set(tall.map((d) => d.g));
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  for (const w of i.words)
    for (const g of w.glyphs)
      if (!fence.has(g)) {
        x0 = Math.min(x0, g.x);
        x1 = Math.max(x1, g.x + g.w);
      }
  let open = Number.POSITIVE_INFINITY;
  let close = Number.NEGATIVE_INFINITY;
  for (const { g, ink } of tall) {
    if (ink.top > y || ink.bottom < y) continue;
    const tol = TOL_X_EM * g.style.size;
    if (OPENS.has(g.c) && g.x + g.w <= x0 + tol) open = Math.min(open, g.x);
    if (CLOSES.has(g.c) && g.x >= x1 - tol) close = Math.max(close, g.x);
  }
  return open < close;
}

/** Where the parts of a line start: its first word, and each word a column strip after another. */
function partStarts(line: RegionLine): number[] {
  const out: number[] = [];
  for (const [k, w] of line.words.entries())
    if (k === 0 || w.x0 - line.words[k - 1].x1 >= LABEL_GAP_EM * w.size) out.push(w.x0);
  return out;
}

const boxOfLines = (lines: readonly RegionLine[]): Box => ({
  x0: Math.min(...lines.map((l) => l.x0)),
  y0: Math.min(...lines.map((l) => l.y0)),
  x1: Math.max(...lines.map((l) => l.x1)),
  y1: Math.max(...lines.map((l) => l.y1)),
});

/** Whether `a` holds `b`. */
const holds = (a: Box, b: Box) => a.x0 <= b.x0 && a.x1 >= b.x1 && a.y0 <= b.y0 && a.y1 >= b.y1;

/**
 * Whether drawing stands within `step` of a line: a free rule (no bar), a vertical rule, or an
 * edge of a picture, a frame or a lattice (a plot's frame is one). A box that holds the line (a
 * background, a boxed equation) has no edge near it that counts; a rule across the whole of the
 * region's `frame` separates (a footnote's rule), and draws nothing.
 */
function drawnNear(line: Box, em: number, frame: Span, step: number, page: ZonePage): boolean {
  const near: Box = {
    x0: line.x0 - step,
    y0: line.y0 - step,
    x1: line.x1 + step,
    y1: line.y1 + step,
  };
  const meets = (b: Box) =>
    b.x0 <= near.x1 && b.x1 >= near.x0 && b.y0 <= near.y1 && b.y1 >= near.y0;
  const tol = TOL_X_EM * em;
  const across = (r: Box) => r.x0 <= frame.x0 + tol && r.x1 >= frame.x1 - tol;
  return (
    page.rules.some((r) => meets(r) && !across(r)) ||
    page.vrules.some(meets) ||
    [...page.frames, ...page.pictures, ...page.lattices].some((f) => meets(f) && !holds(f, line))
  );
}

/**
 * The math zones of one region: `lines` its lines top down (after `absorb`), `frame` its extent
 * across. Lines of a zone are no part of the region's flow (the caller takes them out).
 */
export function mathZones(lines: readonly RegionLine[], frame: Span, page: ZonePage): MathZone[] {
  if (lines.length === 0) return [];
  let tall: TallDelimiter[] | null = null;
  const tallOf = () => {
    tall ??= tallDelimiters(lines, page.inks);
    return tall;
  };
  const infos = lines.map((l) => new LineInfo(l, frame, tallOf));
  // A step under the page's em is its stacks', not its text's (`textStep`).
  const step = textStep(page.metrics) || DEFAULT_STEP_EM * page.metrics.em;
  const reachOf = (i: LineInfo) => Math.min(DEFAULT_STEP_EM * i.em, step);
  const barIn = (i: LineInfo) =>
    page.bars.some(
      (b) =>
        b.box.x0 < i.line.x1 &&
        b.box.x1 > i.line.x0 &&
        b.box.y0 >= i.line.row.y - reachOf(i) &&
        b.box.y0 <= i.line.row.y + reachOf(i),
    );
  // A neighbour of a line within its reach that is a satellite (asked of both neighbours of every
  // line: no array made for them).
  const satelliteNear = (i: LineInfo, n: LineInfo | undefined) =>
    n !== undefined && Math.abs(n.line.row.y - i.line.row.y) < reachOf(i) && n.satellite;
  // Seeds.
  const evidenceOf = (k: number): MathEvidence[] | null => {
    const i = infos[k];
    // What sets a line off, its place or a stack, is found before its words are classed: a
    // line of prose has neither, and is never classed.
    const stack =
      i.words.some((w) => w.atom) ||
      barIn(i) ||
      satelliteNear(i, infos[k - 1]) ||
      satelliteNear(i, infos[k + 1]);
    if (i.setOff.length === 0 && !stack) return null;
    // The first line of a paragraph: it reaches the right edge, and under it a line of text
    // starts at the left edge, one line step under its lowest part (its atoms' included: the
    // gap between two lines of text one step apart). It is set off by a label only, not by a
    // stack or an inset (a sentence with a tall formula in it:
    // arxiv-2611.19326 p3). The mirror of the rule for the line above, further on.
    const below = infos[k + 1];
    if (
      !i.label &&
      below &&
      frame.x1 - i.line.x1 <= DISPLAY_INSET_EM * i.em &&
      below.line.x0 <= frame.x0 + TOL_X_EM * below.em &&
      below.line.y0 - heightOf([i.line]).y1 <=
        step - (below.line.y1 - below.line.y0) + STEP_BIN_PT &&
      !below.formula &&
      !below.satellite &&
      !below.labelOnly
    )
      return null;
    if (!i.formula) return null;
    // A display stands clear of drawing: a line with a rule, a picture or the edge of a frame or
    // of a lattice within one line step of it is a label of a drawing (a diagram drawn with
    // rules, the ticks of a plot's axis), no seed, unless one frame holds it (a boxed equation).
    // The bars of formulas are not drawing; a label still seeds: a drawing's labels carry no
    // equation number (nist-sp800-38d p21, Figure 1).
    if (!i.label && drawnNear(i.line, i.em, frame, step, page)) return null;
    // A line of a paragraph: one line step under a line of text, at the left edge when that line
    // is full (it reaches the edge, or this line's first word would not have fit after it), or
    // inside the frame where a part of that line starts (an indented block, the text of a list
    // item or a reference). A line with a label is a display wherever it stands
    // (arxiv-2611.21227 (19), set in by as much as the paragraph's first line).
    const above = infos[k - 1];
    const tol = TOL_X_EM * i.em;
    if (
      above &&
      !i.label &&
      !above.formula &&
      !above.satellite &&
      !above.labelOnly &&
      i.line.row.y - above.line.row.y <= step + STEP_BIN_PT
    ) {
      const head = i.line.words[0];
      const room = frame.x1 - above.line.x1;
      const full =
        room <= DISPLAY_INSET_EM * above.em || room < head.x1 - head.x0 + page.metrics.wordGap;
      const starts = partStarts(above.line);
      if (above.item) starts.push(above.words[1].x0);
      if (i.line.x0 <= frame.x0 + tol ? full : starts.some((x) => Math.abs(x - i.line.x0) <= tol))
        return null;
    }
    const found = [...i.setOff];
    if (stack) found.push("stack");
    return found.length > 0 ? found : null;
  };

  const zoneOf = new Array<number>(infos.length).fill(-1);
  const groups: Array<{ from: number; to: number; evidence: MathEvidence[] }> = [];
  for (let k = 0; k < infos.length; k++) {
    if (zoneOf[k] >= 0) continue;
    const evidence = evidenceOf(k);
    if (!evidence) continue;
    const id = groups.length;
    let from = k;
    let to = k;
    zoneOf[k] = id;
    const box = () => boxOfLines(infos.slice(from, to + 1).map((i) => i.line));
    const joins = (n: LineInfo, side: "up" | "down") => {
      const b = box();
      // A line under the zone that goes on from it (it opens with a relation or a binary
      // operator, or the zone leaves a fence open: the evidence that joins the lines of a row) is
      // measured from the zone's height and its own with their atoms: a
      // line of a derivation stands under the denominators of the one before (arxiv-2611.24756
      // p10, `V′ + λV ≤ [L²/2π² (…) − 3μ₁/2` and `+ K‖η‖]‖∇U‖²`, 13.3 pt apart by their lines'
      // boxes, their atoms meeting). Not a line over the zone: a line of text over a display
      // that opens with a sign stands that close to it too (arxiv-2611.24756 p3, "Then μ₁L < 1
      // and" over `−α + Lμ₁/2 (1 + α²) < 0`).
      let open = 0;
      if (side === "down") for (let k = from; k <= to; k++) open += infos[k].depth;
      const goesOn = side === "down" && (continues(n) || open > 0);
      const z = goesOn ? heightOf(infos.slice(from, to + 1).map((i) => i.line)) : b;
      const h = goesOn ? heightOf([n.line]) : n.line;
      const gap = side === "up" ? z.y0 - h.y1 : h.y0 - z.y1;
      // A line set at a script's size whose height overlaps the zone's is a part of its stack,
      // whatever its words (arxiv-2611.16444 (1): "detection" under its F, unmarked).
      const em = Math.max(...infos.slice(from, to + 1).map((i) => i.em));
      if (gap < 0 && n.em <= SCRIPT_SIZE_SHARE * em) return true;
      // A line inside a fence of the zone (right of a tall opener or left of a tall closer whose
      // ink holds its height) is a part of it, whatever its words: a row of
      // a matrix (arxiv-2611.23934 p20, `T = (sI p; 0ᵀ 1)`, whose first row of bold upright
      // letters the classes read as prose, 40% of it mathematics).
      if (
        gap < 0 &&
        fenceHolds(
          tallDelimiters(
            infos.slice(from, to + 1).map((i) => i.line),
            page.inks,
          ),
          n.line,
          n.em,
        )
      )
        return true;
      if (!(n.formula || n.satellite || n.labelOnly)) return false;
      if (gap >= ZONE_GAP_STEPS * step) return false;
      // A line of a label, or one whose height overlaps the zone's (the parts of a stack
      // interleave with its lines), is the zone's.
      if (n.labelOnly || gap < 0) return true;
      return (n.line.x0 < b.x1 && n.line.x1 > b.x0) || n.setOff.length > 0;
    };
    while (from > 0 && zoneOf[from - 1] < 0 && joins(infos[from - 1], "up")) {
      from--;
      zoneOf[from] = id;
    }
    while (to + 1 < infos.length && zoneOf[to + 1] < 0 && joins(infos[to + 1], "down")) {
      to++;
      zoneOf[to] = id;
    }
    groups.push({ from, to, evidence });
  }

  // A display stands on lines of its own: a zone's line level with a line no zone took (that
  // line's middle within its height) is a part of a formula set in that line,
  // which `absorb` did not take (arxiv-2611.19326 p10: the parentheses of "(13) and obtain …"),
  // and stays text. The zone is split there (a zone of 27
  // rows is not lost for one line level with it); a part with no seed left is text too. Its
  // lines left, another zone may be level with them: until none is.
  const live = new Set(groups);
  const middle = (i: LineInfo) => (i.line.y0 + i.line.y1) / 2;
  const within = (y: number, i: LineInfo) => y > i.line.y0 && y < i.line.y1;
  for (let changed = true; changed; ) {
    changed = false;
    const loose = infos.filter((_, k) => zoneOf[k] < 0 || !live.has(groups[zoneOf[k]]));
    for (const g of [...live]) {
      const level = (k: number) => loose.some((l) => within(middle(l), infos[k]));
      const gone: number[] = [];
      for (let k = g.from; k <= g.to; k++) if (level(k)) gone.push(k);
      if (gone.length === 0) continue;
      live.delete(g);
      changed = true;
      for (const k of gone) zoneOf[k] = -1;
      // The parts above, between and under the lines that go, each a zone if a seed is in it.
      let from = g.from;
      for (const end of [...gone, g.to + 1]) {
        const seed = infos.slice(from, end).findIndex((_, j) => evidenceOf(from + j) !== null);
        if (end > from && seed >= 0) {
          const part = { from, to: end - 1, evidence: evidenceOf(from + seed) as MathEvidence[] };
          for (let k = from; k < end; k++) zoneOf[k] = groups.length;
          groups.push(part);
          live.add(part);
        } else for (let k = from; k < end; k++) zoneOf[k] = -1;
        from = end + 1;
      }
    }
  }

  return [...live].map((g) => {
    const members = infos.slice(g.from, g.to + 1);
    const rows = rowsOf(members, page);
    const box = boxOfLines(members.map((i) => i.line));
    return {
      kind: "math",
      box,
      found: {
        value: g.evidence[0],
        evidence: [
          ...g.evidence.map((e) => test(e, 1, 1, true)),
          test("share", Math.max(...members.map((m) => m.share)), MATH_LINE, true),
        ],
      },
      rows,
      tag: 0,
    };
  });
}

/**
 * The words a row's tree is read from: its lines' words but the label's, an atom's own words in
 * its place (the tree reads the stack again).
 */
export function rowWords(row: Pick<MathRow, "lines" | "label">): Word[] {
  const own = new Set(row.label?.words ?? []);
  return row.lines
    .flatMap((l) => l.words)
    .filter((w) => !own.has(w))
    .flatMap((w) => (w.atom ? [...w.atom.words] : [w]));
}

/**
 * Signs that open the next line of a broken equation besides the relations (`isRelation`): the
 * binary operators TeX breaks a display at (TeXbook, chapter 19), the hyphen-minus of fonts that
 * draw the minus with it.
 */
const BINARY_OPS = new Set(["+", "−", "-", "±", "∓", "×", "÷", "·", "⋅", "∗", "∘"]);

/** Whether a line goes on from the line before: it opens with a relation or a binary operator. */
const continues = (m: LineInfo): boolean => {
  const c = [...(m.words[0]?.text ?? "")][0] ?? "";
  return isRelation(c) || BINARY_OPS.has(c);
};

/** Fences a line opens and leaves open (less those it closes): the next line goes on with it. */
const fenceDepth = (m: LineInfo): number => {
  let depth = 0;
  for (const w of m.words)
    for (const g of w.glyphs) {
      if (OPENS_ONLY.has(g.c)) depth++;
      else if (CLOSES_ONLY.has(g.c)) depth--;
    }
  return depth;
};

/** The middle of a label's text, as a line's box is measured (`withPieces`). */
const middleOf = (label: MathLabel): number => {
  const w = label.words[0];
  return (textTop(w.y, w.size) + textBottom(w.y, w.size, SEG_DESCENT_EM)) / 2;
};

/** The top and bottom of lines, their atoms' included (the lines an atom took in are gone). */
const heightOf = (lines: readonly RegionLine[]): { y0: number; y1: number } => {
  let y0 = Number.POSITIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const l of lines) {
    y0 = Math.min(y0, l.y0);
    y1 = Math.max(y1, l.y1);
    for (const w of l.words)
      if (w.atom) {
        y0 = Math.min(y0, w.atom.box.y0);
        y1 = Math.max(y1, w.atom.box.y1);
      }
  }
  return { y0, y1 };
};

/** Whether a tree is a sign or two of fences, or nothing: no line of an equation. */
const fenceOnly = (n: MathNode): boolean => {
  const text = [...linearText(n)].filter((c) => c.trim() !== "" && c !== EMPTY_ARG);
  return (
    text.length === 0 ||
    text.every((c) => OPENS_ONLY.has(c) || CLOSES_ONLY.has(c) || FENCE_SIGNS.has(c))
  );
};

/** Signs that are fences either way. */
const FENCE_SIGNS = new Set(["|", "‖", "(", ")", "[", "]", "{", "}"]);

/** A line of a row with its words, the label's left out (`rowWords`). */
interface OwnLine {
  m: LineInfo;
  words: Word[];
}

/**
 * The bands of a row's lines: the lines one tree is read from. A fraction
 * or radical bar ties the line nearest over it (the line that holds it in an atom, whose part over
 * the bar the atom took in) and the lines within DEFAULT_STEP_EM of the row's size under it, among
 * the lines with a word in its extent; lines whose heights overlap are of one band, as the lines
 * of a stack interleave (arxiv-2611.12482 p9 (25): `∆T =[…]` ends 1.2 pt left of the bar of the
 * fraction after it, whose numerator and denominator it stands between; arxiv-2611.24756 p10,
 * `V′ + λV ≤ ½ (a b) Ψ (a; b)`: the line of the column's parentheses, their origin at their top,
 * over its numerator's). A part (a satellite, a line of a script's size) goes with the main line
 * nearest it; a band of parts alone with the main line nearest its middle. A delimiter drawn in
 * pieces is one sign: the lines whose baselines its pieces' ink spans are of one band
 * (arxiv-2611.21759 p8 (B4), a case brace of pieces whose cases were read as two bands, the
 * relation `r ≥` given to the second; the design keeps it a refusal). Top down, each band's lines
 * top down.
 */
function bandsOf(
  own: readonly OwnLine[],
  part: (m: LineInfo) => boolean,
  bars: readonly Bar[],
  inks: ReadonlyMap<number, InkBox>,
  em: number,
): OwnLine[][] {
  const up = own.map((_, k) => k);
  const find = (k: number): number => {
    let r = k;
    while (up[r] !== r) r = up[r];
    up[k] = r;
    return r;
  };
  const join = (a: number, b: number) => {
    up[find(a)] = find(b);
  };
  const y = (k: number) => own[k].m.line.row.y;
  for (const b of bars) {
    if (b.kind === "overline") continue;
    const bar = b.box.y0;
    const at: number[] = [];
    for (const [k, x] of own.entries())
      if (x.m.line.words.some((w) => w.x0 < b.box.x1 && w.x1 > b.box.x0)) at.push(k);
    const holder = at.find((k) => own[k].m.line.words.some((w) => w.atom?.bars.includes(b)));
    let over = holder ?? -1;
    if (over < 0) for (const k of at) if (y(k) < bar && (over < 0 || y(k) > y(over))) over = k;
    const tied = at.filter((k) => y(k) > bar && y(k) - bar <= DEFAULT_STEP_EM * em);
    if (over >= 0) tied.push(over);
    for (const k of tied.slice(1)) join(k, tied[0]);
  }
  for (let a = 0; a < own.length; a++)
    for (let b = a + 1; b < own.length; b++) {
      const la = own[a].m.line;
      const lb = own[b].m.line;
      if (la.y1 > lb.y0 && lb.y1 > la.y0) join(a, b);
    }
  // The pieces of the row with their ink, by column: pieces within tolX of one another's x whose
  // inks touch (a gap of tolX at most) draw one delimiter.
  const tol = TOL_X_EM * em;
  const pieces: Array<{ x: number; top: number; bottom: number }> = [];
  for (const x of own)
    for (const w of x.words)
      for (const g of w.glyphs) {
        const ink = PIECES.has(g.c) ? inks.get(g.id) : undefined;
        if (ink) pieces.push({ x: g.x, top: ink.top, bottom: ink.bottom });
      }
  pieces.sort((a, b) => a.top - b.top);
  const columns: Array<{ x: number; top: number; bottom: number; n: number }> = [];
  for (const p of pieces) {
    const col = columns.find((c) => Math.abs(c.x - p.x) <= tol && p.top <= c.bottom + tol);
    if (col) {
      col.bottom = Math.max(col.bottom, p.bottom);
      col.n++;
    } else columns.push({ ...p, n: 1 });
  }
  for (const c of columns) {
    if (c.n < 2) continue;
    const spanned = own.flatMap((_, k) => (y(k) >= c.top && y(k) <= c.bottom ? [k] : []));
    for (const k of spanned.slice(1)) join(k, spanned[0]);
  }
  const main = own.map((x, k) => (part(x.m) ? -1 : k)).filter((k) => k >= 0);
  if (main.length === 0) return [];
  const sets = new Map<number, number[]>();
  for (const k of own.keys()) {
    const r = find(k);
    const list = sets.get(r);
    if (list) list.push(k);
    else sets.set(r, [k]);
  }
  for (const list of sets.values()) {
    if (list.some((k) => !part(own[k].m))) continue;
    const mid = list.reduce((s, k) => s + y(k), 0) / list.length;
    const near = main.reduce((a, b) => (Math.abs(y(b) - mid) < Math.abs(y(a) - mid) ? b : a));
    join(list[0], near);
  }
  const out = new Map<number, OwnLine[]>();
  for (const k of own.keys()) {
    const r = find(k);
    const list = out.get(r);
    if (list) list.push(own[k]);
    else out.set(r, [own[k]]);
  }
  return [...out.values()];
}

/**
 * The lines of a row as a broken equation (`MathRow.parts`), or null. The row's lines are cut
 * into bands (`bandsOf`), each read whole as one tree with the bars of its height (up to the top
 * of its glyphs' inks, `inkTop`); the row has two
 * bands or more, each after the first opens with a relation or a binary operator (its leftmost
 * word), follows a band that leaves a fence open, or holds a relation of its own (the equations
 * of a system under one number, arxiv-2611.12482 (50)), and none is a fence alone. A limit, a
 * sign or a fence on a line of its own is none of these. A part's baseline is its leftmost
 * word's line's (the main line, where its number is level with it).
 */
function brokenEquation(
  members: readonly LineInfo[],
  part: (m: LineInfo) => boolean,
  label: MathLabel | null,
  bars: readonly Bar[],
  page: ZonePage,
  em: number,
): MathPart[] | null {
  const own: OwnLine[] = [...members]
    .sort((a, b) => a.line.row.y - b.line.row.y)
    .map((m) => ({ m, words: rowWords({ lines: [m.line], label }) }))
    .filter((x) => x.words.length > 0);
  if (own.length < 2) return null;
  const bands = bandsOf(own, part, bars, page.inks, em);
  if (bands.length < 2) return null;
  let depth = 0;
  const out: MathPart[] = [];
  for (const [k, band] of bands.entries()) {
    const words = band.flatMap((x) => x.words);
    let first = band[0];
    for (const x of band) if (x.words[0].x0 < first.words[0].x0) first = x;
    const relation = words.some((w) => [...w.text].some(isRelation));
    if (k > 0 && !continues(first.m) && depth <= 0 && !relation) return null;
    for (const x of band) depth += x.m.depth;
    const lines = band.map((x) => x.m.line);
    const atoms = new Set(lines.flatMap((l) => l.words.flatMap((w) => w.atom?.bars ?? [])));
    const y0 = Math.min(...lines.map((l) => l.y0), inkTop(lines, page.inks));
    const y1 = Math.max(...lines.map((l) => l.y1));
    const mine = bars.filter(
      (b) => atoms.has(b) || (b.box.y0 >= y0 - ACCENT_GAP * em && b.box.y0 <= y1),
    );
    const node = parseMath(words, mine, page.inks, true);
    if (!node || fenceOnly(node)) return null;
    out.push({ node, y: first.m.line.row.y });
  }
  return out;
}

/**
 * The top of the known inks of the lines' glyphs (`PageContent.inks`), or +∞. A row's bars reach
 * up to it as to its lines' tops: the bar of an OpenType radical lies over
 * the top of its sign's ink, which stands near the main baseline and reaches over every line of
 * the row (word-eq1-calibri (6): the row's box from 126.8, the bars at 113.9 and 120.9).
 */
function inkTop(lines: readonly RegionLine[], inks: ReadonlyMap<number, InkBox>): number {
  let top = Number.POSITIVE_INFINITY;
  if (inks.size === 0) return top;
  for (const l of lines)
    for (const w of l.words)
      for (const g of w.glyphs) {
        const ink = inks.get(g.id);
        if (ink && ink.top < top) top = ink.top;
      }
  return top;
}

/** The rows of a zone's lines (top down), each with its label and tree. */
function rowsOf(members: readonly LineInfo[], page: ZonePage): MathRow[] {
  // Rows of the main lines (top down). A line goes on with the row before (the lines of one
  // equation) when it is nearer to the line before than a stack's reach or has a satellite
  // between them (the parts of one equation interleave), when it opens with a relation or a
  // binary operator, or when the row leaves a fence open. A line with a label of its own starts a
  // row when the row has one already.
  const em = Math.max(...members.map((m) => m.em));
  const part = (m: LineInfo) => m.satellite || m.labelOnly || m.em <= SCRIPT_SIZE_SHARE * em;
  const main = members.filter((m) => !part(m));
  const step = (textStep(page.metrics) || Number.POSITIVE_INFINITY) - STEP_BIN_PT;
  // A fence holds what lies on its height: a tall delimiter of the zone
  // whose ink reaches over the line before and under this one holds both (arxiv-2611.24756 p2,
  // the brace of the transport equation: a line of its own, a satellite, so no fence of a main
  // line was left open, and the second case was a row of its own).
  const tall = tallDelimiters(
    members.map((m) => m.line),
    page.inks,
  );
  const groups: LineInfo[][] = [];
  let depth = 0;
  for (const [k, m] of main.entries()) {
    const last = groups[groups.length - 1];
    const prev = main[k - 1];
    const y = m.line.row.y;
    const near =
      prev !== undefined &&
      (y - prev.line.row.y < Math.min(DEFAULT_STEP_EM * m.em, step) ||
        members.some((s) => part(s) && s.line.row.y > prev.line.row.y && s.line.row.y < y) ||
        continues(m) ||
        depth > 0 ||
        tall.some((d) => d.ink.top < prev.line.row.y && d.ink.bottom > y));
    if (last && near && !(m.label && last.some((n) => n.label))) {
      last.push(m);
      depth += m.depth;
    } else {
      groups.push([m]);
      depth = m.depth;
    }
  }
  if (groups.length === 0) groups.push([]);
  const groupOf = new Map<LineInfo, number>();
  for (const [k, g] of groups.entries()) for (const m of g) groupOf.set(m, k);
  const nearestOf = (y: number) => {
    let best = 0;
    let d = Number.POSITIVE_INFINITY;
    for (const m of main) {
      const dm = Math.abs(m.line.row.y - y);
      if (dm < d) {
        d = dm;
        best = groupOf.get(m) ?? 0;
      }
    }
    return best;
  };
  // A satellite, a label line or a line of a script's size goes with the main line nearest it.
  for (const m of members)
    if (part(m)) {
      const k = nearestOf(m.line.row.y);
      groups[k].push(m);
      groupOf.set(m, k);
    }
  // The labels: a label on a line marks that line's row; a line of a label alone marks the row
  // whose lines' height its baseline lies in, or the nearest. A row has one label (M4): a second
  // one stays text of its row.
  const labelOf = new Map<number, MathLabel>();
  for (const m of members) {
    if (!m.label) continue;
    const y = m.line.row.y;
    let at = m.labelOnly ? -1 : (groupOf.get(m) ?? -1);
    if (at < 0)
      for (const [k, g] of groups.entries())
        if (g.some((n) => n !== m && n.line.y0 <= y && y <= n.line.y1)) at = k;
    if (at < 0) at = nearestOf(y);
    if (!labelOf.has(at)) labelOf.set(at, m.label);
  }
  // A label is centred on its equation (TeX's `equation` with `split` or `aligned`): of the runs
  // of rows about its own with no other label, it marks the one whose height (`heightOf`) has its
  // middle nearest the label's, the longest of those as near. The run is one row. A single
  // row's label is level with it, and the row stays alone.
  const labelled = (k: number) => labelOf.has(k) || groups[k].some((n) => n.label);
  const runs: Array<[number, number]> = [];
  for (const [at, label] of labelOf) {
    const mid = middleOf(label);
    let best: [number, number] = [at, at];
    let off = Number.POSITIVE_INFINITY;
    for (let a = at; a >= 0 && (a === at || !labelled(a)); a--)
      for (let b = at; b < groups.length && (b === at || !labelled(b)); b++) {
        const box = heightOf(groups.slice(a, b + 1).flatMap((g) => g.map((n) => n.line)));
        const d = Math.abs((box.y0 + box.y1) / 2 - mid);
        if (d < off || (d === off && b - a > best[1] - best[0])) {
          best = [a, b];
          off = d;
        }
      }
    // Runs that meet are left to the first label's.
    if (best[1] > best[0] && !runs.some(([a, b]) => best[0] <= b && best[1] >= a)) runs.push(best);
  }
  for (const [a, b] of runs.sort((x, y) => y[0] - x[0])) {
    const label = [...labelOf].find(([k]) => k >= a && k <= b)?.[1] as MathLabel;
    const moved = [...labelOf]
      .filter(([k]) => k < a || k > b)
      .map(([k, l]): [number, MathLabel] => [k > b ? k - (b - a) : k, l]);
    labelOf.clear();
    for (const [k, l] of moved) labelOf.set(k, l);
    labelOf.set(a, label);
    groups.splice(a, b - a + 1, groups.slice(a, b + 1).flat());
  }
  return groups.map((g, k) => {
    const lines = [...g].sort((a, b) => a.line.row.y - b.line.row.y).map((m) => m.line);
    const label = labelOf.get(k) ?? null;
    const words = rowWords({ lines, label });
    const box = boxOfLines(lines);
    // The bars of the row: its atoms', and those over its
    // lines, or over the top of its glyphs' inks (`inkTop`), as far as an atom's reach (a
    // radical's bar stands over the text's top: arxiv-2611.21227 (11), `√(4J² − ω²)`), down to
    // its bottom. The row is read whole: a fraction bar with one part refuses it (`parseMath`).
    const em = Math.max(...lines.map((l) => l.row.size));
    const atoms = new Set(lines.flatMap((l) => l.words.flatMap((w) => w.atom?.bars ?? [])));
    const top = Math.min(box.y0, inkTop(lines, page.inks));
    const bars: Bar[] = page.bars.filter(
      (b) =>
        atoms.has(b) ||
        (b.box.x0 < box.x1 &&
          b.box.x1 > box.x0 &&
          b.box.y0 >= top - ACCENT_GAP * em &&
          b.box.y0 <= box.y1),
    );
    const node = words.length ? parseMath(words, bars, page.inks, true) : null;
    // A broken equation: the lines read one by one, when the row is one by
    // the rule that joined its lines: main lines only, each after the first going on from the
    // ones before. A line's parse sees the bars of its own
    // height only.
    const parts = node ? null : brokenEquation(g, part, label, bars, page, em);
    return { box, lines, node, parts, label };
  });
}
