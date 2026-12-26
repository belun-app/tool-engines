/**
 * Glyphs of one line to words.
 *
 * Whether the gap between two glyphs is a word space is judged in units of the font's own space
 * (`Glyph.sw`), after taking out the line's tracking (Tc, letter-spaced headings): `r = (gap −
 * track) / sw`. A drawn space glyph is evidence for the one gap it lies in and lowers the bar
 * there; it never splits a word by itself, since producers pull spaces back with TJ until they
 * overlap the letters ("fra mew o r k").
 */

import type { DropReason } from "./_pdf-ids.js";
import { median, quantile, sortInPlace } from "./_pdf-metrics.js";
import type { Glyph, Row, Word } from "./_pdf-page.js";
import { PIECE_Y_EM } from "./_pdf-scripts.js";

/** Glyphs sharing a baseline. */
export interface GlyphLine {
  y: number;
  size: number;
  glyphs: Glyph[];
}

/**
 * A gap of half a space breaks a word. Justified text shrinks spaces to about 0.6–0.7 of a
 * space; kerning stays under 0.15.
 */
export const SPACE_SHARE = 0.5;

/** With a space drawn in it, a gap of 0.3 of a space breaks: producers draw one, then tighten. */
const DRAWN_SPACE_SHARE = 0.3;

/**
 * With this many gaps of one size a line shows its own break: the middle of the widest empty
 * stretch between two of its gap shares, where that middle lies between NATURAL_LOW and
 * NATURAL_HIGH. Fewer gaps do not show a valley.
 */
const NATURAL_MIN_GAPS = 8;
const NATURAL_LOW = 0.15;
const NATURAL_HIGH = 0.8;

/** A stretch narrower than this (in spaces) is not a valley between letters and words. */
const NATURAL_MIN_STRETCH = 0.15;

/** A break below SPACE_SHARE needs this many gaps between it and SPACE_SHARE. */
const NATURAL_MIN_SPACES = 2;

/**
 * Tracking is the median of the gaps inside a run (or, for runs too short to tell, inside the
 * other short runs of the line at that size). Most gaps are between letters, so the median is Tc: word spaces
 * sit above it and kerned pairs ("Ta", -1 pt) below it. A lower quantile lands on the kerning.
 */
const TRACK_QUANTILE = 0.5;

/** Fewer gaps inside runs than this say nothing about tracking. */
const TRACK_MIN_GAPS = 4;

/**
 * A run of short words ("let G be a k", arxiv-2611.19326 p3) has about as many word spaces as
 * gaps between letters, and its median gap can be a word space. When at least TRACK_TIGHT_MIN
 * gaps, and TRACK_TIGHT_SHARE of all, lie more than SPACE_SHARE of a space under the median, those
 * are the gaps between letters and the tracking is theirs: letter-spaced text has its letter gaps
 * at the median and next to none that far under it.
 */
const TRACK_TIGHT_MIN = 3;
const TRACK_TIGHT_SHARE = 0.4;

/** A font that reports no usable space is taken to space words by a quarter em. */
export const FALLBACK_SPACE_EM = 0.25;

/**
 * CJK typesetting sets white of its own between a Han or Kana character and a Latin letter or
 * digit: Word's autospace, about a quarter em of the CJK font, and the quarter em of JIS X 4051.
 * On a document grid the rest of a cell comes on top (un-zh-4122394: 0.15-0.30 em, up to
 * 0.51 em on its grid; tw-gov-174568-0 up to 0.57 em). That white is no character: with no space
 * drawn in it and less than this, in em of the CJK glyph and with the CJK run's tracking out, the
 * two words are written with no space between (`Word.tightAfter`). A typed space is drawn (Word
 * draws every one) or wider: undrawn spaces at such a boundary measured 0.65 em and more.
 */
export const CJK_LATIN_GAP_EM = 0.6;

/**
 * Of the letters of a line, at least this share are Han or Kana for the line to be set in an
 * unspaced script (as two lines are joined, _pdf-blocks.ts `unspacedJoin`): a Chinese name in
 * Latin prose keeps the spaces around it.
 */
const UNSPACED_LINE_SHARE = 0.5;

/** Han, Hiragana and Katakana letters (the prolonged sound mark too: Hiragana and Katakana by use). */
const UNSPACED_LETTER = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;
const HANGUL = /^\p{Script=Hangul}/u;
const LETTER_ONLY = /^\p{L}/u;
/**
 * A letter, or a CJK or Kangxi radical (U+2E80-2FDF), a symbol by its category: a ToUnicode that
 * maps 月 or 小 to its radical writes the radical for the character (jp-gov-cd5f2e0c, "平成26年6⽉").
 */
const isLetter = (c: string) => {
  const code = c.charCodeAt(0);
  return (code >= 0x2e80 && code <= 0x2fdf) || LETTER_ONLY.test(c);
};

/** A Latin letter or a digit, its full-width forms left out (they are set as CJK characters). */
const LATIN_OR_DIGIT = /^[\p{Script=Latin}\p{Nd}]/u;
const isLatinOrDigit = (c: string) => {
  const code = c.charCodeAt(0);
  return !(code >= 0xff00 && code <= 0xffef) && LATIN_OR_DIGIT.test(c);
};
const isUnspacedLetter = (c: string) => isLetter(c) && UNSPACED_LETTER.test(c);

/**
 * A character set with no space around it: a Han or Kana letter, or CJK punctuation (U+3001–303F)
 * or a full-width form (U+FF01–FFEF), which carry their own white (`，`, `「`, `（`).
 */
export const isUnspacedChar = (c: string) => {
  const code = c.charCodeAt(0);
  return (
    (code > 0x3000 && code <= 0x303f) || (code > 0xff00 && code <= 0xffef) || isUnspacedLetter(c)
  );
};

/** How a line is set: in an unspaced script, and whether it holds Hangul (`lineScript`). */
interface LineScript {
  unspaced: boolean;
  hangul: boolean;
}

/**
 * Whether a line is set in an unspaced script, no Hangul (Korean spaces its words, its Hanja
 * too) and UNSPACED_LINE_SHARE of its letters Han or Kana, and whether it holds Hangul.
 */
function lineScript(ink: readonly Glyph[]): LineScript {
  let letters = 0;
  let unspaced = 0;
  for (const g of ink) {
    if (!isLetter(g.c)) continue;
    if (HANGUL.test(g.c)) return { unspaced: false, hangul: true };
    letters++;
    if (isUnspacedLetter(g.c)) unspaced++;
  }
  return { unspaced: letters > 0 && unspaced >= UNSPACED_LINE_SHARE * letters, hangul: false };
}

/** The space between two neighbouring glyphs of a line. */
interface Gap {
  gap: number;
  /** A space glyph of either side's run lies between them in its run's stream order. */
  drawn: boolean;
  /**
   * The PDF drew a space as an operation of its own between the two glyphs' runs: the producer
   * meant a word space, whatever the pen did.
   */
  own: boolean;
  /**
   * One glyph is raised and the other lowered: the two halves of a stack of scripts (x_i^N,
   * limits of a sum), which are not one word: each stays readable (x_i^N gives "xi N").
   */
  stack: boolean;
  /** Both glyphs are letters or digits: only such gaps show the tracking. */
  letters: boolean;
  /** The same sign twice, not a letter (leader dots). */
  repeat: boolean;
  /** The runs of the glyphs before and after the gap. */
  runA: number;
  runB: number;
  /** The size the gap is judged at: that of the larger glyph. */
  size: number;
  /** The space width the gap is measured in. */
  sw: number;
}

/** White space only (what String.trim takes away), tested without making a string. */
const BLANK = /^\s*$/;
const isSpace = (g: Glyph) => {
  // Printable ASCII first: most glyphs, and none of them blank.
  const c = g.c.charCodeAt(0);
  return !(c > 0x20 && c < 0x7f) && BLANK.test(g.c);
};

/**
 * The scripts of one base in reading order: where subscripts and superscripts are stacked on a
 * base (their spans overlap), the subscripts come first, then the superscripts, each left to right.
 * Sorted by x alone they weave ("x_{i}^{2}_{j}" for x_{ij}^{2}). Only a plain stack is reordered:
 * all its subscripts on one baseline and all its superscripts on another (within PIECE_Y_EM). A
 * script of a script stands on a third (‖z‖²_{L²}: the "2" of L² is a superscript of L, not of
 * ‖), and putting every subscript first would join both "2"s after L; such a stretch keeps its
 * order along the line.
 */
function stacksInOrder(ink: Glyph[]): Glyph[] {
  let out: Glyph[] | null = null;
  for (let i = 0; i < ink.length; ) {
    if (!ink[i].style.vert) {
      i++;
      continue;
    }
    let j = i;
    while (j < ink.length && ink[j].style.vert) j++;
    const stretch = ink.slice(i, j);
    const subs = stretch.filter((g) => g.style.vert === "subscript");
    const sups = stretch.filter((g) => g.style.vert === "superscript");
    if (
      subs.length &&
      sups.length &&
      oneBaseline(subs) &&
      oneBaseline(sups) &&
      overlap(subs, sups)
    ) {
      out ??= [...ink];
      out.splice(i, j - i, ...subs, ...sups);
    }
    i = j;
  }
  return out ?? ink;
}

/** Whether glyphs stand on one baseline. */
function oneBaseline(gs: Glyph[]): boolean {
  return gs.every((g) => Math.abs(g.y - gs[0].y) <= PIECE_Y_EM * gs[0].style.size);
}

/** Whether the spans of two sets of glyphs overlap along the line. */
function overlap(a: Glyph[], b: Glyph[]): boolean {
  const span = (gs: Glyph[]) => [
    Math.min(...gs.map((g) => g.x)),
    Math.max(...gs.map((g) => g.x + g.w)),
  ];
  const [a0, a1] = span(a);
  const [b0, b1] = span(b);
  return a0 < b1 && b0 < a1;
}

const opposite = (a: Glyph, b: Glyph) =>
  (a.style.vert === "superscript" && b.style.vert === "subscript") ||
  (a.style.vert === "subscript" && b.style.vert === "superscript");

/**
 * Tracking is read between letters and digits only: leader dots in the run of a table of
 * contents line are spaced a word apart (crs-rl33238 "ThePublicBenefits").
 */
const LETTER = /^[\p{L}\p{N}]/u;

/**
 * Spacing accents and the combining marks they stand for (Unicode's compatibility pairs). TeX
 * and some word processors draw an accent as a glyph of its own over its letter: "T" then "ˆ"
 * read "Tˆ". Written with `String.fromCharCode`: Biome rewrites `\u` escapes.
 */
export const COMBINING_OF = new Map<string, string>(
  (
    [
      ["ˆ", 0x302],
      ["˜", 0x303],
      ["¯", 0x304],
      ["˙", 0x307],
      ["¨", 0x308],
      ["´", 0x301],
      ["ˋ", 0x300],
      ["`", 0x300],
      ["ˇ", 0x30c],
      ["˘", 0x306],
      ["˚", 0x30a],
    ] as Array<[string, number]>
  ).map(([c, mark]) => [c, String.fromCharCode(mark)]),
);

/** A combining diacritical mark (U+0300–036F, U+20D0–20FF): it follows its base in the text. */
export const isCombining = (c: string) => {
  const code = c.charCodeAt(0);
  return c.length === 1 && ((code >= 0x300 && code <= 0x36f) || (code >= 0x20d0 && code <= 0x20ff));
};

/** The code ranges of COMBINING_OF's keys and of the combining marks, by a glyph's first code. */
const mayBeAccent = (code: number) =>
  code === 0x60 ||
  (code >= 0xa8 && code <= 0xb4) ||
  (code >= 0x2c6 && code <= 0x36f) ||
  (code >= 0x20d0 && code <= 0x20ff);

/**
 * Whether a glyph is an accent: the code ranges of COMBINING_OF's keys and of the combining marks
 * (`mayBeAccent`) are tested first, so that a glyph out of them looks up no Map.
 */
export const isAccent = (g: Glyph) =>
  mayBeAccent(g.c.charCodeAt(0)) && (COMBINING_OF.has(g.c) || isCombining(g.c));

/** What `accentsOver` gives a line with no accent: shared, never written to. */
const NO_ACCENTS: ReadonlyMap<Glyph, Glyph[]> = new Map();

/** The letters whose dotless forms carry accents. */
const DOTTED = new Map([
  ["ı", "i"],
  ["ȷ", "j"],
]);

/**
 * How far below its letter's baseline an accent's may lie: arithmetic noise only (PDFs write
 * positions to 0.01 pt at best). An accent is drawn on its letter's baseline or above it.
 */
const ON_BASELINE = 1e-3;

/**
 * Accents drawn over a letter: a spacing accent or a combining mark whose centre lies inside the
 * box of another glyph of the line, on its baseline or above it. Each becomes its combining mark,
 * takes the letter's style and goes right after it, the one nearest the letter first. A dotless
 * "ı" or "ȷ" under an accent is "i" or "j": the dotless forms are there to carry accents (TeX's
 * \'{\i}), and "í" is then one character in NFC. Running twice changes nothing (a combining mark
 * stays one).
 */
function accentsOver(ink: Glyph[]): ReadonlyMap<Glyph, Glyph[]> {
  // Most lines have no accent: they allocate nothing here.
  if (!ink.some(isAccent)) return NO_ACCENTS;
  const over = new Map<Glyph, Glyph[]>();
  const bases = ink.filter((g) => !isAccent(g));
  for (const g of ink) {
    if (!isAccent(g)) continue;
    const centre = g.x + g.w / 2;
    let base: Glyph | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (const b of bases) {
      if (centre < b.x || centre > b.x + b.w || g.y > b.y + ON_BASELINE) continue;
      const off = Math.abs(b.x + b.w / 2 - centre);
      if (off < best) {
        best = off;
        base = b;
      }
    }
    if (!base) continue;
    g.c = COMBINING_OF.get(g.c) ?? g.c;
    g.style = base.style;
    base.c = DOTTED.get(base.c) ?? base.c;
    const list = over.get(base);
    if (list) list.push(g);
    else over.set(base, [g]);
  }
  for (const list of over.values()) list.sort((a, b) => b.y - a.y || a.id - b.id);
  return over;
}

/**
 * Words of a line, left to right. Space glyphs are left out of the words; every other glyph
 * lands in exactly one.
 */
export function buildWords(line: GlyphLine): Word[] {
  // One pass: the glyphs that are no space, whether one of them may be an accent (the test
  // `isAccent` makes first) and whether one is a script, so that `accentsOver` and
  // `stacksInOrder` read only the lines that may hold what they look for, to
  // save time.
  const all: Glyph[] = [];
  let mayAccent = false;
  let script = false;
  // A glyph from U+2E80 on may be Han or Kana: only such lines are tested for an unspaced script.
  let mayCjk = false;
  for (const g of line.glyphs) {
    if (isSpace(g)) continue;
    all.push(g);
    const code = g.c.charCodeAt(0);
    if (!mayAccent && mayBeAccent(code)) mayAccent = true;
    if (code >= 0x2e80) mayCjk = true;
    if (g.style.vert) script = true;
  }
  // An accent over a letter goes with it: it neither breaks nor joins words.
  const over = mayAccent ? accentsOver(all) : NO_ACCENTS;
  const marks = over.size ? new Set([...over.values()].flat()) : null;
  const sorted = sortInPlace(
    marks ? all.filter((g) => !marks.has(g)) : all,
    (a, b) => a.x - b.x || a.id - b.id,
  );
  const ink = script ? stacksInOrder(sorted) : sorted;
  if (ink.length === 0) return [];
  // A line with no space glyph (most lines set by TeX) has no space as evidence: no glyph
  // follows or precedes a space, none covers a gap, and no run between two is all spaces.
  // (Accents taken over their letters above stay glyphs that are no spaces.)
  const spaced = all.length < line.glyphs.length;
  const { before, after } = spaced ? spaceEvidence(line.glyphs) : NO_SPACE_EVIDENCE;
  const across = spaced ? spacesAcross(line.glyphs) : noSpaceBetween;
  const spaceRunBetween = spaced ? spaceRuns(line.glyphs) : noSpaceBetween;
  const gaps: Gap[] = [];
  const letter = ink.map((g) => LETTER.test(g.c));
  let reach = ink[0].x + ink[0].w;
  for (let i = 1; i < ink.length; i++) {
    const prev = ink[i - 1];
    const next = ink[i];
    const big = next.style.size > prev.style.size ? next : prev;
    gaps.push({
      stack: opposite(prev, next),
      gap: next.x - reach,
      drawn: after.has(prev) || before.has(next) || across(reach, next.x),
      own: spaceRunBetween(prev.run, next.run),
      letters: letter[i - 1] && letter[i],
      repeat: prev.c === next.c && !letter[i - 1],
      runA: prev.run,
      runB: next.run,
      size: big.style.size,
      sw: big.sw > 0 ? big.sw : FALLBACK_SPACE_EM * big.style.size,
    });
    reach = Math.max(reach, next.x + next.w);
  }

  const shares = spaceShares(gaps);
  const set = mayCjk ? lineScript(ink) : null;
  const words: Word[] = [];
  let from = 0;
  for (let i = 1; i <= ink.length; i++) {
    if (i < ink.length && !shares.breaks(i - 1)) continue;
    const glyphs = ink.slice(from, i);
    const word = wordOf(
      marks ? glyphs.flatMap((g) => [g, ...(over.get(g) ?? [])]) : glyphs,
      line.y,
    );
    if (set && from > 0 && cjkGap(ink[from - 1], ink[from], gaps, from - 1, shares, set))
      word.tightAfter = ink[from - 1].id;
    words.push(word);
    from = i;
  }
  return words;
}

/**
 * Whether the gap between neighbouring glyphs `a` and `b` of a line is white CJK typesetting sets,
 * no space: no space drawn in it, and less than CJK_LATIN_GAP_EM of the CJK glyph's size wide
 * once the tracking of the runs is taken out (a justified line spreads its white over every gap),
 * between two characters set with no space around them (`isUnspacedChar`) on a line without
 * Hangul, or on a line set in an unspaced script (`LineScript`) between one of them and a Latin
 * letter or digit. Word justifies a line of Han by white between its CJK characters only, a tenth
 * to a quarter of an em, while the Latin words of the line keep their letters close
 * (tw-gov-175473-0 p8, `美國「海洋與大氣總署` 0.23 em apart beside `John Manderson` 0.01 em apart):
 * the run's tracking, read mostly off the Latin letters, leaves that white a word space.
 */
function cjkGap(
  a: Glyph,
  b: Glyph,
  gaps: Gap[],
  i: number,
  shares: SpaceShares,
  script: LineScript,
): boolean {
  const gap = gaps[i];
  if (gap.drawn || gap.own || gap.stack || a.id < 0) return false;
  const ua = isUnspacedChar(a.c);
  const ub = isUnspacedChar(b.c);
  let cjk: Glyph;
  let track: number;
  if (ua && ub) {
    if (script.hangul) return false;
    cjk = a.style.size >= b.style.size ? a : b;
    // Between runs the tighter of the two settings: the gap must clear it.
    track = Math.min(shares.trackIn(a.run, i), shares.trackIn(b.run, i));
  } else if (script.unspaced && ((ua && isLatinOrDigit(b.c)) || (ub && isLatinOrDigit(a.c)))) {
    cjk = ua ? a : b;
    track = shares.trackIn(cjk.run, i);
  } else return false;
  return gap.gap - track < CJK_LATIN_GAP_EM * cjk.style.size;
}

/** What `spaceEvidence` gives a line with no space glyph: shared, never written to. */
const NO_SPACE_EVIDENCE: { before: ReadonlySet<Glyph>; after: ReadonlySet<Glyph> } = {
  before: new Set(),
  after: new Set(),
};

/** What `spacesAcross` and `spaceRuns` give a line with no space glyph: never a space. */
const noSpaceBetween = (_a: number, _b: number) => false;

/**
 * Space glyphs as evidence in stream order: `after` holds the ink glyphs a space follows in their
 * run before the run's next ink, `before` those a space precedes. This finds the spaces that TJ
 * pulled back over the letters.
 */
function spaceEvidence(glyphs: Glyph[]): { before: Set<Glyph>; after: Set<Glyph> } {
  const runs = new Map<number, Glyph[]>();
  for (const g of glyphs) {
    const list = runs.get(g.run);
    if (list) list.push(g);
    else runs.set(g.run, [g]);
  }
  const before = new Set<Glyph>();
  const after = new Set<Glyph>();
  for (const list of runs.values()) {
    sortInPlace(list, (a, b) => a.id - b.id);
    let lastInk: Glyph | null = null;
    let pending = false;
    for (const g of list) {
      if (isSpace(g)) {
        if (lastInk) after.add(lastInk);
        pending = true;
        continue;
      }
      if (pending) before.add(g);
      pending = false;
      lastInk = g;
    }
  }
  return { before, after };
}

/**
 * Whether the runs drawn between run `a` and run `b` on this line are all spaces, and there is
 * at least one: "Objectives", " ", "....." as three text operations.
 */
function spaceRuns(glyphs: Glyph[]): (a: number, b: number) => boolean {
  const inked = new Map<number, boolean>();
  for (const g of glyphs) inked.set(g.run, (inked.get(g.run) ?? false) || !isSpace(g));
  const order = [...inked.keys()].sort((x, y) => x - y);
  const at = new Map(order.map((r, k) => [r, k]));
  // inkBefore[k]: how many of the first k runs have ink.
  const inkBefore = [0];
  for (const r of order) inkBefore.push(inkBefore[inkBefore.length - 1] + (inked.get(r) ? 1 : 0));
  return (a, b) => {
    const i = at.get(Math.min(a, b)) ?? 0;
    const j = at.get(Math.max(a, b)) ?? 0;
    return j - i > 1 && inkBefore[j] - inkBefore[i + 1] === 0;
  };
}

/**
 * Space glyphs as evidence by place: whether some space glyph, of any run, covers part of the
 * open stretch between `from` and `to` (a space drawn as a run of its own between two words). A
 * space over the letters of a word covers no open stretch, so it says nothing about them.
 * Calls must come with `to` never decreasing.
 */
function spacesAcross(glyphs: Glyph[]): (from: number, to: number) => boolean {
  const spaces = glyphs.filter(isSpace).sort((a, b) => a.x - b.x);
  // reach[k]: the furthest right edge among the first k + 1 spaces.
  const reach: number[] = [];
  for (const s of spaces)
    reach.push(Math.max(reach[reach.length - 1] ?? Number.NEGATIVE_INFINITY, s.x + s.w));
  let k = 0;
  return (from, to) => {
    if (to <= from) return false;
    while (k < spaces.length && spaces[k].x < to) k++;
    return k > 0 && reach[k - 1] > from;
  };
}

/** Which gaps break words, and the tracking each run of the line is set with. */
interface SpaceShares {
  breaks: (i: number) => boolean;
  /** The tracking of `run`, one of the two runs of gap `i`, in points. */
  trackIn: (run: number, i: number) => number;
}

/** Which gaps break words: each size of the line has its own tracking and break point. */
function spaceShares(gaps: Gap[]): SpaceShares {
  const bySize = new Map<number, number[]>();
  gaps.forEach((g, i) => {
    const list = bySize.get(g.size);
    if (list) list.push(i);
    else bySize.set(g.size, [i]);
  });
  const runTrack = tracking(gaps);
  const share = new Array<number>(gaps.length).fill(0);
  const bar = new Array<number>(gaps.length).fill(SPACE_SHARE);
  // At each gap, the tracking of the short runs of its size.
  const lineTrackAt = new Array<number>(gaps.length).fill(0);
  for (const list of bySize.values()) {
    // Runs too short to tell share the tracking of the other short runs of the line.
    const short = list
      .map((i) => gaps[i])
      .filter((g) => g.runA === g.runB && !runTrack.has(g.runA));
    const lineTrack = trackOf(short);
    for (const i of list) lineTrackAt[i] = lineTrack;
    const trackIn = (run: number) => runTrack.get(run) ?? lineTrack;
    for (const i of list) {
      // Between runs the looser of the two settings holds: a gap must clear the tighter one.
      const { runA: a, runB: b } = gaps[i];
      share[i] = (gaps[i].gap - Math.min(trackIn(a), trackIn(b))) / gaps[i].sw;
    }
    const point = naturalBreak(list.map((i) => share[i]));
    for (const i of list) bar[i] = point;
  }
  return {
    breaks: (i) =>
      gaps[i].stack ||
      share[i] >= bar[i] ||
      (gaps[i].drawn && share[i] >= DRAWN_SPACE_SHARE) ||
      (gaps[i].own && gaps[i].gap >= 0),
    trackIn: (run, i) => runTrack.get(run) ?? lineTrackAt[i],
  };
}

/**
 * The tracking of each run with enough gaps of its own: Tc is set per text operation, and a run
 * of leader dots spaced a word apart must not make the words beside it one.
 */
function tracking(gaps: Gap[]): Map<number, number> {
  // Gaps inside each run without a drawn space: between letters, and of one sign repeated.
  const letters = new Map<number, Gap[]>();
  const repeats = new Map<number, Gap[]>();
  for (const g of gaps) {
    if (g.runA !== g.runB || g.drawn || !(g.letters || g.repeat)) continue;
    const into = g.letters ? letters : repeats;
    const list = into.get(g.runA);
    if (list) list.push(g);
    else into.set(g.runA, [g]);
  }
  const out = new Map<number, number>();
  for (const [run, list] of letters)
    if (list.length >= TRACK_MIN_GAPS) out.set(run, letterTrack(list));
  // A run of nothing but one sign repeated (leader dots, rules of underscores) has the
  // tracking of its repeats: the dots stay one word.
  for (const [run, list] of repeats)
    if (!letters.has(run) && list.length >= TRACK_MIN_GAPS)
      out.set(
        run,
        quantile(
          list.map((g) => g.gap),
          TRACK_QUANTILE,
        ),
      );
  return out;
}

/**
 * The tracking of gaps between letters (at least TRACK_MIN_GAPS): their median, or the median of
 * those well under it when enough are (TRACK_TIGHT_MIN, TRACK_TIGHT_SHARE: short words).
 */
function letterTrack(list: Gap[]): number {
  const mid = quantile(
    list.map((g) => g.gap),
    TRACK_QUANTILE,
  );
  const tight = list.filter((g) => g.gap < mid - SPACE_SHARE * g.sw).map((g) => g.gap);
  return tight.length >= TRACK_TIGHT_MIN && tight.length >= TRACK_TIGHT_SHARE * list.length
    ? quantile(tight, TRACK_QUANTILE)
    : mid;
}

/**
 * The tracking of gaps between letters inside runs: their median (`letterTrack`), drawn spaces
 * left out. Too few of them, and there is tracking only when every gap is tightened (negative
 * Tc): then the loosest of them, so that a kerned pair ("Yo", -1 pt) never sets it.
 */
function trackOf(gaps: Gap[]): number {
  const inside = gaps.filter((g) => g.letters && !g.drawn);
  if (inside.length >= TRACK_MIN_GAPS) return letterTrack(inside);
  return inside.length ? Math.min(0, Math.max(...inside.map((g) => g.gap))) : 0;
}

/**
 * The share of a space above which gaps of one size break: the middle of the widest empty
 * stretch of shares between NATURAL_LOW and NATURAL_HIGH, when the line has enough gaps to show
 * one; else SPACE_SHARE.
 */
function naturalBreak(shares: number[]): number {
  if (shares.length < NATURAL_MIN_GAPS) return SPACE_SHARE;
  // Observed values only, those beyond a bound taken at it: a bound with no gap beyond it is no
  // gap, and a stretch from a cluster of narrow spaces up to it would put the break above them
  // all; a wide gap beyond it (between formulas) must not stretch the valley past it either.
  const points = shares
    .map((s) => Math.min(NATURAL_HIGH, Math.max(NATURAL_LOW, s)))
    .sort((a, b) => a - b);
  let best = 0;
  let at = SPACE_SHARE;
  for (let k = 1; k < points.length; k++) {
    const width = points[k] - points[k - 1];
    if (width > best) {
      best = width;
      at = (points[k] + points[k - 1]) / 2;
    }
  }
  if (best < NATURAL_MIN_STRETCH) return SPACE_SHARE;
  // A break below the usual one needs word spaces there: one gap is a loose pair of letters.
  const narrow = shares.filter((s) => s > at && s <= SPACE_SHARE).length;
  return at >= SPACE_SHARE || narrow >= NATURAL_MIN_SPACES ? at : SPACE_SHARE;
}

function wordOf(glyphs: Glyph[], lineY: number): Word {
  let text = "";
  let x1 = Number.NEGATIVE_INFINITY;
  let size = 0;
  for (const g of glyphs) {
    text += g.c;
    x1 = Math.max(x1, g.x + g.w);
    size = Math.max(size, g.style.size);
  }
  const own = glyphs.filter((g) => !g.style.vert);
  return {
    glyphs,
    x0: glyphs[0].x,
    x1,
    // Lines of two columns may share a baseline group without sharing a baseline.
    y: own.length ? median(own.map((g) => g.y)) : lineY,
    size,
    text,
    tag: (own[0] ?? glyphs[0]).tag,
  };
}

/* ------------------------------------------------------------------ *
 * Overlapping runs
 * ------------------------------------------------------------------ */

/**
 * Glyphs of different runs overlap when their boxes share more than this share of the line's
 * median glyph width: the sidebearings of italics overlap by less.
 */
const OVERLAP_SHARE = 0.15;

/** ... and their baselines are within this share of the smaller size of each other. */
const OVERLAP_Y_SHARE = 0.3;

/** A copy offset by less than this (em) is a shadow or fake bold: the text it doubles is bold. */
const SHADOW_EM = 0.15;

/**
 * Text drawn over other text is a copy of it when its letters, read in order, appear among the
 * letters below it within COPY_REACH_EM plus COPY_REACH_SHARE of its width of its ends: copies
 * in another font or size do not line up glyph by glyph (gao-08-705 p30: an Arial 14 pt label
 * 1 em right of the Impact 16 pt one, 20% narrower).
 */
const COPY_REACH_EM = 2;
const COPY_REACH_SHARE = 0.25;

/**
 * A copy matched as text needs this many glyphs: shorter strings turn up in any text by chance,
 * and one or two glyphs over the line are kerning or accents, which stay in it.
 */
const COPY_MIN_CHARS = 3;

/** Layer-1 glyphs this far apart (em) belong to separate pieces of overprinted text. */
const OVERPRINT_GAP_EM = 1;

/**
 * Accents a producer draws over their letter in a run of their own: combining marks, modifier
 * symbols, and the spacing modifier letters U+02B0–U+02FF, which the glyph names circumflex and
 * caron resolve to (U+02C6, U+02C7: letters by category, accents by role).
 */
const ACCENT = /^[\p{M}\p{Sk}\u{02B0}-\u{02FF}]+$/u;

/**
 * Takes a line apart where runs are drawn over each other. A copy of text already there (a
 * shadow, fake bold, or a second label in another font) is dropped into `drops` as "overprint",
 * and the text it doubles turns bold when the copy is a hair off. Different text drawn over the
 * line comes back as lines of its own, so that the two are not read letter by letter in turn
 * ("EEnntteer"). The first line returned holds what was drawn first.
 */
export function overlapsApart(line: GlyphLine, drops: Map<number, DropReason>): GlyphLine[] {
  const ink = line.glyphs.filter((g) => !isSpace(g));
  // Glyphs of one run never overlap each other here: most lines are one run.
  if (ink.length < 2 || ink.every((g) => g.run === ink[0].run)) return [line];
  const conflicts = overlaps(ink);
  if (conflicts.size === 0) return [line];

  // In drawing order, each glyph takes the lowest layer where nothing of another run covers it.
  const layer = new Map<Glyph, number>();
  for (const g of [...ink].sort((a, b) => a.id - b.id)) {
    const taken = new Set<number>();
    for (const h of conflicts.get(g) ?? []) {
      const l = layer.get(h);
      if (l !== undefined) taken.add(l);
    }
    let l = 0;
    while (taken.has(l)) l++;
    layer.set(g, l);
  }

  const base = ink.filter((g) => layer.get(g) === 0).sort((a, b) => a.x - b.x);
  const out: GlyphLine[] = [];
  const dropped = new Set<Glyph>();
  const layers = Math.max(...layer.values());
  const over: Glyph[][] = [];
  // Each layer by itself: two copies over one text must not be read in turn.
  for (let l = 1; l <= layers; l++) over.push(...pieces(ink.filter((g) => layer.get(g) === l)));
  for (const piece of over) {
    const twin = copyOf(piece, base);
    if (twin === null) {
      // One or two glyphs over the line, or over one or two of its glyphs, are kerning or accents,
      // not other text.
      const covered = new Set(piece.flatMap((g) => conflicts.get(g) ?? []));
      if (piece.length >= COPY_MIN_CHARS && covered.size >= COPY_MIN_CHARS)
        out.push({ y: line.y, size: line.size, glyphs: piece });
      continue;
    }
    for (const g of piece) {
      drops.set(g.id, "overprint");
      dropped.add(g);
    }
    if (twin.shadow) for (const g of twin.glyphs) g.style = { ...g.style, bold: true };
  }
  const placed = new Set(out.flatMap((l) => l.glyphs));
  // Spaces stay with the base line: they are evidence there, and nowhere else.
  const rest = line.glyphs.filter((g) => !dropped.has(g) && !placed.has(g));
  return [{ ...line, glyphs: rest }, ...out];
}

/** For each ink glyph, the glyphs of other runs whose boxes overlap it. */
function overlaps(ink: Glyph[]): Map<Glyph, Glyph[]> {
  const sorted = sortInPlace([...ink], (a, b) => a.x - b.x);
  const tol = OVERLAP_SHARE * median(ink.map((g) => g.w));
  const out = new Map<Glyph, Glyph[]>();
  const add = (a: Glyph, b: Glyph) => {
    const list = out.get(a);
    if (list) list.push(b);
    else out.set(a, [b]);
  };
  const active: Glyph[] = [];
  for (const g of sorted) {
    // The glyphs still reaching past g's left edge, kept in place and in order.
    let kept = 0;
    for (const h of active) if (h.x + h.w > g.x + tol) active[kept++] = h;
    active.length = kept;
    for (const h of active) {
      if (h.run === g.run || ACCENT.test(h.c) || ACCENT.test(g.c)) continue;
      // A raised glyph over a lowered one (the limits of a sum) is a stack, not a copy.
      if (Math.abs(h.y - g.y) > OVERLAP_Y_SHARE * Math.min(h.style.size, g.style.size)) continue;
      if (Math.min(h.x + h.w, g.x + g.w) - g.x > tol) {
        add(g, h);
        add(h, g);
      }
    }
    active.push(g);
  }
  return out;
}

/** Overprinted glyphs in pieces: runs of them left to right, no wider apart than OVERPRINT_GAP_EM. */
function pieces(glyphs: Glyph[]): Glyph[][] {
  const sorted = [...glyphs].sort((a, b) => a.x - b.x);
  const out: Glyph[][] = [];
  let cur: Glyph[] = [];
  let reach = Number.NEGATIVE_INFINITY;
  for (const g of sorted) {
    if (cur.length && g.x - reach > OVERPRINT_GAP_EM * g.style.size) {
      out.push(cur);
      cur = [];
      reach = Number.NEGATIVE_INFINITY;
    }
    cur.push(g);
    reach = Math.max(reach, g.x + g.w);
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * The glyphs of `base` that `piece` copies: its letters in order among the base letters near
 * its ends. `shadow` when the copy lies within SHADOW_EM of them.
 */
function copyOf(piece: Glyph[], base: Glyph[]): { glyphs: Glyph[]; shadow: boolean } | null {
  const text = piece.map((g) => g.c).join("");
  const em = Math.max(...piece.map((g) => g.style.size));
  if (piece.length < COPY_MIN_CHARS) {
    // Too short to match as text: a copy only glyph by glyph, a hair off (a bullet drawn twice).
    const twins = piece.map((g) =>
      base.find((b) => b.c === g.c && Math.abs(b.x - g.x) < SHADOW_EM * em),
    );
    return twins.every((t) => t !== undefined) ? { glyphs: twins as Glyph[], shadow: true } : null;
  }
  const right = Math.max(...piece.map((g) => g.x + g.w));
  const reach = COPY_REACH_EM * em + COPY_REACH_SHARE * (right - piece[0].x);
  const x0 = piece[0].x - reach;
  const x1 = right + reach;
  const near = base.filter((g) => g.x >= x0 && g.x + g.w <= x1);
  const at = near
    .map((g) => g.c)
    .join("")
    .indexOf(text);
  if (at < 0) return null;
  // Characters, not glyphs, were matched: find the glyphs that hold them.
  const glyphs: Glyph[] = [];
  let pos = 0;
  for (const g of near) {
    if (pos >= at && pos < at + text.length) glyphs.push(g);
    pos += g.c.length;
  }
  const offset = Math.abs((glyphs[0]?.x ?? 0) - piece[0].x);
  return { glyphs, shadow: offset < SHADOW_EM * em };
}

/* ------------------------------------------------------------------ *
 * Hyphens at the end of a line
 * ------------------------------------------------------------------ */

/**
 * How often each word occurs in the document, lower case without the punctuation around it
 * (see vocabularyOf). `heads` counts again the words that start a line after a line that ends in
 * a hyphen: a word seen only there is the second half of the break, no evidence of its own.
 */
export type Vocabulary = Map<string, number> & { heads?: Map<string, number> };

export type HyphenLink = "join" | "keep" | "none";

/** Halves this long that are words by themselves make a compound ("sequence-aligned"). */
const COMPOUND_MIN_LETTERS = 4;
/**
 * A head this long after a tail that is a word is taken for the second word of a compound even
 * when the document writes it only there ("security-" "critical", "attention-" "grabbing"):
 * the pieces a typesetter breaks off words are mostly shorter ("ments", "selves", "ners").
 */
const HEAD_WORD_LETTERS = 7;

/** A line that ends in a letter and a hyphen (a soft hyphen too). */
export const HYPHEN_END = /\p{L}[-‐­]$/u;
/** A line that starts in lower case. */
export const LOWER_START = /^\p{Ll}/u;
/** A word that starts in upper case. */
const UPPER_START = /^\p{Lu}/u;
/** A slash between two characters of a word ("gpo82107/pdf/GOVPUB-I29-PURL-", "employer/em-"). */
const URL_PIECE = /[\w.~%-]\/[\w.~%-]/u;

/**
 * Whether the white between two words of monospaced text, `a` left of `b`, is one space: it rounds
 * to one space of their font (under one and a half of its advance, `sw`). One space is a word
 * space, never a gutter between columns, but a space of a monospaced font is as wide as a letter
 * (0.6 em), past the narrowest gutter of proportional text (the ABNF of RFC 9110 of the benchmark).
 * Both words must be monospaced: a proportional space is a quarter to a third of an em, and one and
 * a half of it stays under every gutter floor; between two fonts, or in a formula of a math font,
 * whose white no space glyph sets, the advance of a space says nothing. Both must be drawn, too:
 * the invisible text of an OCR layer is set in a stand-in font at the places the scan has its
 * words, so the advance of its space says nothing of the white on the page (nasa-19630009859 p5,
 * a list of symbols whose OCR layer is Courier).
 */
export function oneSpace(a: Word, b: Word): boolean {
  const left = a.glyphs[a.glyphs.length - 1];
  const right = b.glyphs[0];
  if (!left?.mono || !right?.mono || left.hidden || right.hidden) return false;
  if (!(left.sw > 0) || !(right.sw > 0)) return false;
  return b.x0 - a.x1 < 1.5 * Math.max(left.sw, right.sw);
}

/** The end of a sentence: a line that ends so may be followed by a new paragraph. */
export const SENTENCE_END = /[.!?:;]["”’)\]]?$/u;

/** A word without the punctuation around it, lower case: how the vocabulary knows it. */
export const bareWord = (s: string) => s.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");

/**
 * The vocabulary of `lines`, each the word texts of one line, in reading order. A word that ends
 * in a hyphen is left out (anywhere: rows may hold two columns): it is the first half of a broken
 * word or of a compound, no word by itself. The word after it counts, and in `heads` as well:
 * as evidence for its own break it counts only when the document writes it, or a form of its
 * stem, apart from the heads of breaks (`headKnown`: "Iran-" "backed" beside "back", not "part-"
 * "ners"). Whole words at line ends count: a short document may write "case-insensitively" there
 * only. The first and the last part of a compound written whole count too, with their hyphen
 * ("five-" and "-sevenths" from "five-sevenths"). The heads of breaks are `breaks`, the word
 * texts `breakHeads` finds by place; without them, the first word of each line after a line that
 * ends in a hyphen.
 */
export function vocabularyOf(lines: Iterable<string[]>, breaks?: Iterable<string>): Vocabulary {
  const heads = new Map<string, number>();
  const out: Vocabulary = Object.assign(new Map<string, number>(), { heads });
  const add = (w: string) => out.set(w, (out.get(w) ?? 0) + 1);
  const addHead = (text: string) => {
    const w = bareWord(text);
    if (w) heads.set(w, (heads.get(w) ?? 0) + 1);
  };
  let broken = false;
  for (const words of lines) {
    for (const [i, text] of words.entries()) {
      if (HYPHEN_END.test(text)) continue;
      const w = bareWord(text);
      if (!w) continue;
      add(w);
      if (i === 0 && broken && !breaks) addHead(text);
      const first = COMPOUND_FIRST_RE.exec(w);
      if (first) add(`${first[1]}-`);
      const last = COMPOUND_LAST_RE.exec(w);
      if (last) add(`-${last[1]}`);
    }
    if (words.length > 0) broken = HYPHEN_END.test(words[words.length - 1]);
  }
  for (const text of breaks ?? []) addHead(text);
  return out;
}

/** How far below a line that ends in a hyphen its next line may lie, in its size. */
const HEAD_REACH_EM = 2.5;
/** White before a word that starts a line of another column in the same row, in the row's size. */
const HEAD_GAP_EM = 1;

/**
 * The words of a page's `rows` that may start the line after a line that ends in a hyphen: in
 * each row below the hyphen within HEAD_REACH_EM of its size, each word that starts its row or
 * follows a white of HEAD_GAP_EM, and starts before the hyphened word ends (a row may hold two
 * columns, whose baselines need not meet). More than the heads may be taken; a head is seldom
 * missed, save after a break at the foot of a column or page.
 */
export function breakHeads(rows: readonly Row[]): string[] {
  const out: string[] = [];
  for (const row of rows)
    for (const tail of row.words) {
      if (!HYPHEN_END.test(tail.text)) continue;
      for (const below of rows) {
        if (below.y <= tail.y || below.y - tail.y > HEAD_REACH_EM * tail.size) continue;
        for (const [i, w] of below.words.entries()) {
          if (w.x0 > tail.x1) break;
          const prev = below.words[i - 1];
          if (!prev || w.x0 - prev.x1 >= HEAD_GAP_EM * below.size) out.push(w.text);
        }
      }
    }
  return out;
}

/** The first part of a compound written whole: the letters before its first hyphen. */
const COMPOUND_FIRST_RE = /^(\p{L}+)-\p{L}/u;
/** The last part of a compound written whole: the letters after its last hyphen. */
const COMPOUND_LAST_RE = /\p{L}-(\p{L}+)$/u;

/** An address's scheme or its "www." */
const URL_START = /^[^\p{L}\p{N}]*(?:[a-z][a-z+.-]*:\/\/|www\.)/iu;
/** A host of dotted names before an address's first slash, the last of letters ("www.gpo.gov"). */
const DOTTED_HOST = /^[^\p{L}\p{N}]*[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/iu;
/** A file's extension at the end of a part of an address ("report.pdf", "gpo82107.pdf."). */
const FILE_EXTENSION = /\.[a-z0-9]{1,5}[.,;:)]?$/iu;

/**
 * Whether a word broken at a line's end, its two lines' pieces put together (`piece`), has the
 * shape of an address: a scheme or "www.", or a slash between two of its characters and a dotted
 * host before it, two slashes or more, a query or a fragment, or a part with a digit or a file's
 * extension ("gpo82107/pdf/GOVPUB-I29-PURL-gpo82107.pdf"). One slash between two words is no
 * address ("employer/employee", "and/or", "client/server-based").
 */
function addressShape(piece: string): boolean {
  if (URL_START.test(piece)) return true;
  if (!URL_PIECE.test(piece)) return false;
  const parts = piece.split("/");
  if (parts.length > 2 || DOTTED_HOST.test(parts[0]) || /[?#=&]/u.test(piece)) return true;
  return parts.some((part) => /\d/u.test(part) || FILE_EXTENSION.test(part));
}

/**
 * The part of a word at a line's break that the vocabulary is asked of: of a tail, what follows
 * its last slash or dash, of a head, what comes before its first one ("employer/em-" "ployee" as
 * "em-" "ployee", "CON-" "GRESS.—The" as "CON-" "GRESS."). A slash or a dash between two words
 * is no letter of either.
 */
const TAIL_PART = /[^/–—]*$/u;
const HEAD_PART = /^[^/–—]*/u;

/**
 * What a hyphen at the end of a line does to the word broken there (`tail`, with its hyphen, and
 * `head`, on the next line):
 * - `join`: the hyphen only broke the word: its solid form is in the document ("MOD-" "ERATE"
 *   when "moderate" is written elsewhere), or else the head starts in lower case ("compen-"
 *   "sation");
 * - `keep`: the hyphen is part of the word: the document writes it so ("high-level"); or writes
 *   the tail as the first part of other compounds more often than as the start of solid words
 *   and the head is known apart from the break (`prefixKept` and `headKnown`: "five-" "sixths"
 *   by "five-sevenths" and "one-sixth"; not "pre-" "vent" beside "previous" and "present", nor
 *   "cross-" "ing" beside "cross-validation"); or the head is their last part after a tail that
 *   is a word of its own ("four-" "sevenths" by "three-sevenths" and "four"), a last part of
 *   COMPOUND_MIN_LETTERS letters or one after a tail the document writes as a first part (not
 *   "with-" "out" by "opt-out": short last parts are particles, glued to function words in
 *   "without", "within", "herein"); or both halves are words of at least COMPOUND_MIN_LETTERS
 *   letters never written as one, the head known apart from the break, of HEAD_WORD_LETTERS
 *   letters or after a tail in upper case, and no bare
 *   ending (BARE_ENDING) ("sequence-aligned", "security-" "critical", "Gulf-" "wide"; not
 *   "them-" "selves" where "selves" is written only there); a head of those letters or after a
 *   tail in upper case that the document never writes apart is no word when the document writes
 *   a solid word that runs on from the tail into it (`runsOnSolid`: not "Math-" "ematici"
 *   beside "mathematical"); or the head starts in upper case ("Anglo-" "Saxon");
 * - `keep` too: the broken word is an address (`addressShape`), whose hyphens are its own;
 * - `none`: no hyphen after a letter, or no letters on one side ("pages 10-"); or a suspended
 *   hyphen: the head is a conjunction (SUSPENDED_BY) after a tail the document writes as a word or
 *   a first part ("short-" "and long-term", "Ein-" "und Ausfuhr"), the hyphen kept and a space
 *   after it, unless the two are written whole ("thous-" "and" where "thousand" is).
 * The halves are read by their parts at the break (TAIL_PART, HEAD_PART): "employer/em-" "ployee"
 * is decided as "em-" "ployee", "CON-" "GRESS.—The" as "CON-" "GRESS". `printed` is the broken
 * word as the lines before have written it, when they ran it on without a space (an address over
 * three lines, "…/resource/" / "document/alaska-groundfish-harvest-" / "specifications-…").
 */
export function hyphenLink(
  tail: string,
  head: string,
  vocab: Vocabulary,
  printed = tail,
): HyphenLink {
  if (!HYPHEN_END.test(tail)) return "none";
  // The hyphen of an address is a character of it, wherever the line breaks it.
  if (addressShape(printed + head)) return "keep";
  const a = bareWord(TAIL_PART.exec(tail)?.[0] ?? tail);
  const b = bareWord(HEAD_PART.exec(head)?.[0] ?? head);
  if (!a || !b) return "none";
  const has = (w: string) => (vocab.get(w) ?? 0) > 0;
  if (has(a + b)) return "join";
  if (SUSPENDED_BY.has(b) && bareWord(head) === b && (has(a) || has(`${a}-`))) return "none";
  const known = headKnown(b, vocab);
  const lastPart = has(`-${b}`) && (b.length >= COMPOUND_MIN_LETTERS || has(`${a}-`));
  if (has(`${a}-${b}`) || (prefixKept(a, vocab) && known) || (has(a) && lastPart)) return "keep";
  // After a tail that is a word, a long head or one after a name is a word too, unless its first
  // part is a bare ending ("fail-" "ure-to-pay").
  const part = COMPOUND_FIRST_RE.exec(b)?.[1] ?? b;
  const word =
    known ||
    (!BARE_ENDING.test(part) &&
      (part.length >= HEAD_WORD_LETTERS || UPPER_START.test(tail)) &&
      !runsOnSolid(a, b, vocab));
  if (a.length >= COMPOUND_MIN_LETTERS && b.length >= COMPOUND_MIN_LETTERS && has(a) && word)
    return "keep";
  return LOWER_START.test(head) ? "join" : "keep";
}

/**
 * Conjunctions after a suspended hyphen, the first part of a compound whose second part is written
 * once, after the second compound ("short- and long-term", "Ein- und Ausfuhr", "pré- ou
 * post-opératoire", "до- и послевоенный").
 */
const SUSPENDED_BY = new Set(["and", "or", "to", "und", "oder", "et", "ou", "и", "или"]);

/**
 * Letters a solid word goes on with after a first part to count as a word that starts with it
 * ("prevent" after "pre"): fewer are endings of the part itself ("times", "none").
 */
const PREFIX_MORE_LETTERS = 3;

/** Of each vocabulary, the solid words that start with a first part, by the part. */
const solidStarts = new WeakMap<Vocabulary, Map<string, number>>();

/**
 * Whether the document writes `part` as the first part of hyphened compounds ("five-sevenths")
 * more often than as the start of solid words of PREFIX_MORE_LETTERS letters more ("previous").
 */
function prefixKept(part: string, vocab: Vocabulary): boolean {
  const hyphened = vocab.get(`${part}-`) ?? 0;
  if (hyphened === 0) return false;
  const starts = solidStarts.get(vocab) ?? new Map<string, number>();
  solidStarts.set(vocab, starts);
  let solid = starts.get(part);
  if (solid === undefined) {
    solid = 0;
    for (const [w, n] of vocab)
      if (
        w.length >= part.length + PREFIX_MORE_LETTERS &&
        w.startsWith(part) &&
        /^\p{L}+$/u.test(w)
      )
        solid += n;
    starts.set(part, solid);
  }
  return hyphened > solid;
}

/** Of each vocabulary, whether it writes a solid word that starts with a string, by the string. */
const solidRuns = new WeakMap<Vocabulary, Map<string, boolean>>();

/**
 * Whether the document writes a solid word that starts with the tail of a break (`a`) and goes on
 * with the first PREFIX_MORE_LETTERS letters of its head (`b`): "mathematical" for "Math-"
 * "ematici". A head the document never writes apart is then a piece of such a word, broken
 * inside it, not a word of its own.
 */
function runsOnSolid(a: string, b: string, vocab: Vocabulary): boolean {
  const start = a + b.slice(0, PREFIX_MORE_LETTERS);
  const runs = solidRuns.get(vocab) ?? new Map<string, boolean>();
  solidRuns.set(vocab, runs);
  let found = runs.get(start);
  if (found === undefined) {
    found = false;
    for (const w of vocab.keys())
      if (w.startsWith(start) && /^\p{L}+$/u.test(w)) {
        found = true;
        break;
      }
    runs.set(start, found);
  }
  return found;
}

/** Letters a stem keeps once an ending is taken off ("hop" of "hops"); fewer are no stem. */
const STEM_MIN_LETTERS = 3;

/** Endings a stem takes to make the words of one stem ("describ" + "e", "ed", "ing"). */
const ENDINGS = [
  ...["", "e", "s", "es", "d", "ed", "ing", "er", "ers", "ly"],
  ...["al", "ion", "ions", "le", "ility", "ilities"],
];

/** Endings that are no words: a head that is one only broke a word ("state-" "ments"). */
const BARE_ENDING =
  /^(?:ings?|ers?|ments?|i[sz]e[ds]?|(?:i[sz]a|a)?tions?|sions?|ness|ity|ities|[ae]nce|ism|ists?|ures?|[ai]ble|ous|ive|al|ly)$/u;

/**
 * Whether the head of a break is known to the document apart from the break: it, or a word of
 * its stem ("sixth" for "sixths", "describe" for "describing", "rank" or "ranking" for
 * "ranked", "generates" for "generation", "incompatible" for "incompatibility"), is a word written outside the heads of breaks (`Vocabulary.heads`), or the last
 * part of a compound written whole ("one-sixth"). A head that is a compound itself is known by
 * its first part ("draft-" "bradley-oauth-jwt" beside "Bradley"). A bare ending (BARE_ENDING:
 * "ing", "er", "ments") has no support, whatever words share its letters ("mention").
 */
function headKnown(head: string, vocab: Vocabulary): boolean {
  // The head under test is one of the heads of breaks, found among them or not.
  const apart = (w: string) => {
    const heads = Math.max(vocab.heads?.get(w) ?? 0, w === head ? 1 : 0);
    return (vocab.get(w) ?? 0) - heads > 0 || (vocab.get(`-${w}`) ?? 0) > 0;
  };
  const known = (word: string) =>
    !BARE_ENDING.test(word) &&
    (apart(word) ||
      ENDINGS.some((end) => {
        if (!word.endsWith(end) || word.length - end.length < STEM_MIN_LETTERS) return false;
        const stem = word.slice(0, word.length - end.length);
        return ENDINGS.some((other) => other !== end && apart(stem + other));
      }));
  const first = COMPOUND_FIRST_RE.exec(head);
  return known(head) || (first !== null && known(first[1]));
}

/** Letters the first half of a word broken by a hyphen has, at least, to be read by the vocabulary. */
const BROKEN_HALF_LETTERS = 2;

/**
 * Whether `tail`, which ends in a hyphen, and `head`, the first word of the next line, are one word
 * by the document's own marks: a soft hyphen ends the tail, or the document writes the two whole
 * elsewhere ("ecosys-" "tems," where "ecosystems" is written) and the first half has
 * BROKEN_HALF_LETTERS letters (not "T-" "he", "I-" "n": a letter and a dash are a label or a
 * range; a last half of one letter is a typesetter's break, "Voyag-" "e"). The two lines are then
 * one text, whatever their starts.
 */
export function brokenWord(tail: string, head: string, vocab: Vocabulary): boolean {
  if (!HYPHEN_END.test(tail)) return false;
  const a = bareWord(TAIL_PART.exec(tail)?.[0] ?? tail);
  const b = bareWord(HEAD_PART.exec(head)?.[0] ?? head);
  if (a === "" || b === "") return false;
  if (tail.endsWith("\u00ad")) return true;
  if (a.length < BROKEN_HALF_LETTERS) return false;
  return (vocab.get(a + b) ?? 0) > 0;
}

/** A line may break after an en or em dash inside a word… */
const DASH_BREAK = /[–—]$/;
/** …and after a hyphen between two letters (not in "1-85912-041-5" or "SHA-256"). */
const HYPHEN_BREAK = /[-‐]$/;
const LETTER_END = /\p{L}$/u;
const LETTER_START = /^\p{L}/u;

/**
 * Width of what of `word` could have ended the line before: up to its first dash, or hyphen
 * between letters, for a compound a typesetter breaks there (an office title of hyphenated words
 * and an em dash, crs-rl30959 p28), else the whole word.
 */
export function firstUnit(word: Word): number {
  const glyphs = word.glyphs.filter((g) => !g.hidden);
  for (let i = 1; i < glyphs.length - 1; i++) {
    const g = glyphs[i];
    const hyphen =
      HYPHEN_BREAK.test(g.c) &&
      LETTER_END.test(glyphs[i - 1].c) &&
      LETTER_START.test(glyphs[i + 1].c);
    if (hyphen || DASH_BREAK.test(g.c)) return g.x + g.w - word.x0;
  }
  return word.x1 - word.x0;
}
