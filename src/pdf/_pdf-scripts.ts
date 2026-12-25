/**
 * Raised and lowered text (footnote marks, exponents, chemical indices), found run by run before
 * the page's lines are built: a script belongs to the line of the text it is set against, which
 * page-wide baseline groups cannot tell when two columns' lines sit a point apart (fr-2026-21024
 * p2: a 6 pt "5" 2.3 pt above its column-1 host and 0.8 pt below a column-2 note line).
 */

import { sortInPlace } from "./_pdf-metrics.js";
import type { Glyph } from "./_pdf-page.js";

/**
 * A script is set at most this share of its host's size (8/10, 6/8, 7/9.5 in the corpus; a
 * script of a script 6.5/8 in arxiv-2611.19326).
 */
export const SCRIPT_SIZE_SHARE = 0.85;

/**
 * Inside a group that is itself at a script's size (a part of a fraction set in a line of text),
 * a script is at most this share of the group's size: the script of a script is nearer to a
 * script than a script is to text. Cambria Math scales scripts to 73% and their scripts to 60%
 * (0.82 of the first), which Word rounds to whole points: 7 and 6 pt at 10 pt (0.857), 8 and 7 pt
 * at 11 pt (0.875): word-eq3-cambria-2col p2, `k²` of an inline `1/k²` and `π²` of `π²/6`.
 * TeX's 7 and 5 pt are 0.71, under SCRIPT_SIZE_SHARE.
 */
export const SCRIPT_OF_SCRIPT_SHARE = 0.9;

/**
 * A script's baseline is shifted from its host's by this much, in em of the host: the corpus has
 * 0.26, 0.33, 0.36 and 0.41. More is another line. A smaller run beside its host shifted less is
 * on the host's line but no script: it keeps its size and position (small capitals, shifted 0;
 * nist-fips197's centred "•", 0.086 em). Measured on every smaller run beside a host of the 73
 * benchmark PDFs: under 0.01 em 2,170 runs, 0.01–0.10 78, 0.10–0.145 590 (indices:
 * fr-2026-20435 "F₄₀%SPR" at 0.116 em, "Sₙ", "xᵢ"), 0.145–0.155 1,480, above 10,742. 0.10 is the
 * floor of the trough.
 */
export const SHIFT_MIN_EM = 0.1;
export const SHIFT_MAX_EM = 0.6;

/**
 * The host stands this close (em of the host) beside the script; the middle of the script is
 * not under or over one of the host's glyphs.
 */
const BESIDE_EM = 0.5;

/** Hosts other than the runs drawn just before or after are looked for this far up and down. */
const SEARCH_EM = 1;

/**
 * A Ts rise of at least this (em of the run), with a smaller size than the text on the baseline
 * the rise left, makes a script. A rise alone positions things (the label of an icon).
 */
const RISE_MIN_EM = 0.1;

/**
 * Scripts are short: marks ("12", "*,†"), exponents, indices. A longer run set smaller beside
 * larger text is a line of its own, such as the lines beside a drop cap (crs-r49525: the 10 pt
 * text beside a 2-line "T" is 0.5 em of the initial below it).
 */
const SCRIPT_MAX_GLYPHS = 8;

/**
 * Glyphs drawn one after another along one baseline at one size are one piece, whether one
 * text operation drew them or one each (arxiv-2611.23459 draws a figure's "m_model" glyph by
 * glyph): they stay together, the piece raised or lowered as a whole. Same baseline within this
 * share of the size, next glyph within PIECE_GAP_EM of the last.
 */
export const PIECE_Y_EM = 0.05;
const PIECE_GAP_EM = 0.5;

/** Stream-consecutive glyphs of one size along one baseline, with their extent. */
interface Run {
  index: number;
  glyphs: Glyph[];
  x0: number;
  x1: number;
  y: number;
  size: number;
}

/**
 * Ties smaller runs to the line of the text they are set beside, and marks the raised and lowered
 * ones. A run has a host when its rise says so (Ts), or when it is at most SCRIPT_SIZE_SHARE of a
 * run beside it and its baseline is at most SHIFT_MAX_EM off that run's; the runs drawn just
 * before and after are tried first, then the nearest run beside it. Every run with a host gets
 * `hostY`, the baseline of the line it belongs to, which is all the page's lines are built by.
 * Only a script, one risen by Ts or shifted at least SHIFT_MIN_EM, also gets `style.vert` and the
 * host's `style.size` (Word shrinks scripts by itself). A run of marks alone goes on the line of
 * the letters it is drawn over (`markHost`), as no script. In the hidden text layer of a scan
 * (`ocrLayer`) a shift is no evidence, of a script or of a host: recognised words are set one by
 * one, at sizes of their own, on baselines that jitter by 0.10-0.155 em (nasa-19630009859
 * "obtained", nasa-19650017747 "Reyno"), and a word of the next line 0.5 em off is "beside" a
 * larger one. A run there has a host by its rise (Ts) alone; the lines are built from the words'
 * own baselines. (Hosts by shift without the mark mixed two lines' letters into one word:
 * "oftahonbedrtained".)
 */
export function classifyScripts(glyphs: Glyph[], ocrLayer = false): void {
  const runs = runsOf(glyphs);
  const byIndex = new Map(runs.map((r) => [r.index, r]));
  const byY = [...runs].sort((a, b) => a.y - b.y);
  const maxSize = Math.max(0, ...runs.map((r) => r.size));
  const hostOf = new Map<Run, { host: Run; script: boolean }>();
  for (const run of runs) {
    const letter = markHost(run, byIndex);
    if (letter) {
      hostOf.set(run, { host: letter, script: false });
      continue;
    }
    const risen = risenHost(run, byIndex);
    const host = risen ?? (ocrLayer ? null : besideHost(run, byIndex, byY, maxSize));
    if (host)
      hostOf.set(run, {
        host,
        script: risen !== null || Math.abs(run.y - host.y) >= SHIFT_MIN_EM * host.size,
      });
  }
  for (const [run, { host, script }] of hostOf) {
    // A script of a script (K_{n_k}) goes on the line of the text the chain starts from.
    let root = host;
    for (let hops = 0; hostOf.has(root) && hops < hostOf.size; hops++)
      root = (hostOf.get(root) as { host: Run }).host;
    const vert = run.y < host.y ? "superscript" : "subscript";
    for (const g of run.glyphs) {
      g.hostY = root.y;
      if (script) {
        g.setSize = g.style.size;
        g.style = { ...g.style, vert, size: root.glyphs[0].style.size };
      }
    }
  }
}

/** A glyph that only marks the letter it is drawn over. */
const MARKS = /^\p{M}+$/u;

/**
 * Arabic vowel signs and Hebrew points: the marks `markHost` ties to their letters. A combining
 * accent of a formula (TeX's tilde over a symbol, drawn as a glyph of its own) is the formula
 * reader's.
 */
const VOWEL_SIGNS = /^[\p{Script_Extensions=Arabic}\p{Script_Extensions=Hebrew}]+$/u;

/**
 * A mark is drawn within this share of its size beside the letter it sits on: a zero-width vowel
 * sign stands at the edge of its letter (irs-arabic-f15080ar p1: a tanween 0.04 pt right of its
 * alef).
 */
const MARK_REACH_EM = 0.25;

/**
 * The letters a run of marks alone is drawn over: the run drawn just before or after it, over or
 * under whose glyphs it stands, at most SHIFT_MAX_EM off its baseline. A producer that places
 * each vowel sign by itself draws it on a baseline of its own (irs-arabic-f15080ar p1: the damma
 * of "أُدخلت" 3.6 pt above its line at 9 pt, a tanween 0.9 pt below): the mark is part of its
 * letter's line, set neither raised nor lowered.
 */
function markHost(run: Run, byIndex: Map<number, Run>): Run | null {
  if (!run.glyphs.every((g) => MARKS.test(g.c) && VOWEL_SIGNS.test(g.c))) return null;
  const mid = (run.x0 + run.x1) / 2;
  const host = [byIndex.get(run.index - 1), byIndex.get(run.index + 1)].find(
    (n) =>
      n !== undefined &&
      !n.glyphs.every((g) => MARKS.test(g.c)) &&
      Math.abs(n.y - run.y) <= SHIFT_MAX_EM * n.size &&
      n.glyphs.some(
        (g) =>
          !MARKS.test(g.c) &&
          g.x - MARK_REACH_EM * n.size <= mid &&
          mid <= g.x + g.w + MARK_REACH_EM * n.size,
      ),
  );
  return host ?? null;
}

/**
 * Tf plus Ts: the run drawn just before or after on the baseline the rise left, when the risen
 * run is smaller than it. (Its baseline, `run.y` less the rise, is what makes it the host.)
 */
function risenHost(run: Run, byIndex: Map<number, Run>): Run | null {
  const rise = run.glyphs[0].rise ?? 0;
  if (Math.abs(rise) < RISE_MIN_EM * run.size) return null;
  const y = run.y + rise;
  const host = [byIndex.get(run.index - 1), byIndex.get(run.index + 1)].find(
    (n) =>
      n !== undefined &&
      run.size <= SCRIPT_SIZE_SHARE * n.size &&
      Math.abs(n.y - y) < SHIFT_MIN_EM * n.size,
  );
  return host ?? null;
}

/** The host beside the run: the runs drawn just before or after, else the nearest. */
function besideHost(run: Run, byIndex: Map<number, Run>, byY: Run[], maxSize: number): Run | null {
  return (
    [byIndex.get(run.index - 1), byIndex.get(run.index + 1)].find(
      (n) => n !== undefined && hosts(n, run),
    ) ?? nearestHost(run, byY, maxSize)
  );
}

/** The page's glyphs in drawing order, cut into pieces: see PIECE_Y_EM. */
function runsOf(glyphs: Glyph[]): Run[] {
  const drawn = sortInPlace(
    glyphs.filter((g) => g.c.trim() !== ""),
    (a, b) => a.id - b.id,
  );
  const groups: Glyph[][] = [];
  let list: Glyph[] = [];
  for (const g of drawn) {
    const last = list[list.length - 1];
    if (last && !continues(last, g)) {
      groups.push(list);
      list = [];
    }
    list.push(g);
  }
  if (list.length) groups.push(list);
  return groups.map((list, index) => {
    const ys = sortInPlace(
      list.map((g) => g.y),
      (a, b) => a - b,
    );
    return {
      index,
      glyphs: list,
      x0: Math.min(...list.map((g) => g.x)),
      x1: Math.max(...list.map((g) => g.x + g.w)),
      y: ys[ys.length >> 1],
      size: Math.max(...list.map((g) => g.style.size)),
    };
  });
}

/** Whether `g`, drawn right after `last`, goes on in the same piece. */
function continues(last: Glyph, g: Glyph): boolean {
  if (last.run === g.run) return true;
  const size = last.style.size;
  return (
    g.style.size === size &&
    (g.rise ?? 0) === (last.rise ?? 0) &&
    Math.abs(g.y - last.y) <= PIECE_Y_EM * size &&
    Math.abs(g.x - (last.x + last.w)) <= PIECE_GAP_EM * size
  );
}

/** Whether `run` is set beside `host`, on its line: raised, lowered, or on its baseline. */
function hosts(host: Run, run: Run): boolean {
  if (host === run || run.size > SCRIPT_SIZE_SHARE * host.size) return false;
  if (run.glyphs.length > SCRIPT_MAX_GLYPHS) return false;
  if (Math.abs(run.y - host.y) > SHIFT_MAX_EM * host.size) return false;
  const gap = Math.max(run.x0 - host.x1, host.x0 - run.x1, 0);
  if (gap > BESIDE_EM * host.size) return false;
  // Beside its host, not under or over a glyph of it: a label under an icon is no script.
  const mid = (run.x0 + run.x1) / 2;
  return !host.glyphs.some((g) => g.x < mid && mid < g.x + g.w);
}

/** The host nearest beside `run` among the runs within SEARCH_EM above or below it. */
function nearestHost(run: Run, byY: Run[], maxSize: number): Run | null {
  const reach = SEARCH_EM * maxSize;
  let lo = 0;
  let hi = byY.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (byY[mid].y < run.y - reach) lo = mid + 1;
    else hi = mid;
  }
  let best: Run | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let k = lo; k < byY.length && byY[k].y <= run.y + reach; k++) {
    const n = byY[k];
    if (Math.abs(n.y - run.y) > SEARCH_EM * n.size || !hosts(n, run)) continue;
    const gap = Math.max(run.x0 - n.x1, n.x0 - run.x1, 0);
    if (gap < bestGap) {
      bestGap = gap;
      best = n;
    }
  }
  return best;
}
