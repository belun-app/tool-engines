/**
 * Robust measures of the text of a page and of a document: the scale against which the layout
 * thresholds of the PDF → Word reader can be expressed.
 *
 * Most thresholds of _pdf-page.ts and _pdf-blocks.ts are written in points or in em of the line
 * at hand (see THRESHOLDS.md). The measures here are computed once per page (`measurePage`, kept
 * on `PageContent.metrics`) and once per document (`measureDocument`, kept on the layout context
 * and on `DocumentBlocks.metrics`), so that later steps can tie a threshold to the type of the
 * document instead of to a number of points.
 *
 * Only medians, modes and quantiles are used: a few stray glyphs (a drop cap, a stamp, a
 * superscript) must not move them.
 *
 * This module imports nothing at run time.
 */

/*
 * The values are sorted as a Float64Array: numerically, without a comparator called for each pair
 * of a page's glyph sizes, widths and gaps (11% of the CPU profile of a long document with a
 * comparator).
 */

/**
 * Lists of up to this many values are copied into one buffer kept from call to call (`copied`):
 * a page takes thousands of small medians, and a typed array made for each cost more than the
 * selection in it. A longer list gets an array of its own, so that the buffer stays small.
 */
const SCRATCH_MAX = 4096;
const scratch = new Float64Array(SCRATCH_MAX);

/**
 * The values as float64s, in their order, in the first `values.length` places of the shared
 * buffer (or of an array of their own when longer than SCRATCH_MAX). The places past them hold
 * whatever an earlier call left there.
 */
function copied(values: number[]): Float64Array {
  const n = values.length;
  const s = n <= SCRATCH_MAX ? scratch : new Float64Array(n);
  for (let i = 0; i < n; i++) s[i] = values[i];
  return s;
}

/** Middle value (the upper one of an even count); 0 for no values. */
export function median(values: number[]): number {
  const n = values.length;
  if (n === 0) return 0;
  // One or two values need no array: the upper of two is their larger (+0 over -0, and NaN, which
  // sorts last, when there is one).
  if (n === 1) return +values[0];
  if (n === 2) return Math.max(values[0], values[1]);
  const s = copied(values);
  // Selection gives the sorted order's value where `<` orders the values as the sort does: with
  // no NaN and no zero (the sort puts -0 before +0).
  for (let i = 0; i < n; i++)
    if (Number.isNaN(s[i]) || s[i] === 0) return s.subarray(0, n).sort()[n >> 1];
  return nth(s, n, n >> 1);
}

/**
 * The value at `k` of the first `n` values of `a` once sorted (Hoare's selection, in place); no
 * NaN among them. Each pass reads only places inside its range, so nothing past the first `n`
 * is read.
 */
function nth(a: Float64Array, n: number, k: number): number {
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) {
        const t = a[i];
        a[i] = a[j];
        a[j] = t;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return a[k];
  }
  return a[k];
}

/**
 * `list.sort(compare)`, without the sort's copy of the list when the list is in order already:
 * when no element compares below the one before it, the sort reads the list as one ascending run
 * and leaves it as it is, so it is given back as it is.
 */
export function sortInPlace<T>(list: T[], compare: (a: T, b: T) => number): T[] {
  for (let i = 1; i < list.length; i++)
    if (!(compare(list[i], list[i - 1]) >= 0)) return list.sort(compare);
  return list;
}

/** The value at fraction `q` (0 to 1) of the sorted values, rounded down to one of them. */
export function quantile(values: number[], q: number): number {
  const n = values.length;
  const s = copied(values).subarray(0, n).sort();
  return s[Math.min(n - 1, Math.max(0, Math.floor(q * (n - 1))))];
}

/**
 * Width of the bins in which a line step is counted, points: baselines are rarely placed exactly,
 * and steps of 13.9 and 14.1 points are one leading.
 */
export const STEP_BIN_PT = 0.5;

/** The most common value after rounding to `bin`; ties go to the smaller value; 0 for none. */
export function mode(values: number[], bin: number): number {
  const counts = new Map<number, number>();
  for (const v of values) {
    const k = Math.round(v / bin) * bin;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best = 0;
  let most = 0;
  for (const [k, n] of [...counts].sort((a, b) => a[0] - b[0]))
    if (n > most) {
      best = k;
      most = n;
    }
  return best;
}

/** Measures of the text of one page, or of a document. All lengths in points. */
export interface Metrics {
  /** Median size of the glyphs that are not spaces: the em of the page. */
  em: number;
  /** The size that carries the most characters (raised and lowered scripts left out). */
  bodySize: number;
  /**
   * The most common distance between the baselines of neighbouring rows of about one size
   * (see `stepsOf`); 0 when no two rows qualify.
   */
  lineStep: number;
  /** Median gap between neighbouring words of a row. */
  wordGap: number;
  /** Median advance width of a glyph that is not a space. */
  charWidth: number;
  /** Glyphs (not spaces) and rows measured. */
  glyphs: number;
  rows: number;
}

/**
 * The step of a page's lines of text, for the reach of a formula's parts: its line step, or 0
 * (none known) when that is under its em. Lines of text of one size stand
 * an em apart or more; a smaller mode is the step of the page's stacks, not of its text
 * (arxiv-2611.24756 p7: 8 pt for 10 pt text, its denominators 9.5 pt under their bars, so that
 * none of its 28 rules was read as a bar). Not a new constant: the em itself.
 */
export function textStep(m: Pick<Metrics, "em" | "lineStep">): number {
  return m.lineStep >= m.em ? m.lineStep : 0;
}

/** The parts of a row the measures read: structural, so that this module imports nothing. */
interface MeasuredRow {
  y: number;
  size: number;
  words: Array<{
    x0: number;
    x1: number;
    glyphs: Array<{ c: string; w: number; style: { size: number; vert: string } }>;
  }>;
}

/** Raw samples of one or more pages, pooled before the medians are taken. */
interface Samples {
  sizes: number[];
  widths: number[];
  gaps: number[];
  steps: number[];
  /** Characters per size, in the order the sizes are first met. */
  bySize: Map<number, number>;
  rows: number;
}

/**
 * Neighbouring rows of about one size count toward the line step when they are between 0.8 and
 * 2.7 of that size apart: closer is a script or an overprint, farther a gap between paragraphs.
 * The same window `buildFlow` (_pdf-blocks.ts) uses for its usual step.
 */
const STEP_MIN_EM = 0.8;
const STEP_MAX_EM = 2.7;
/** Rows whose sizes differ by less than this many points are of one size. */
const SAME_SIZE_PT = 0.6;

function stepsOf(rows: MeasuredRow[]): number[] {
  const sorted = [...rows].sort((a, b) => a.y - b.y);
  const steps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    const dy = b.y - a.y;
    if (
      Math.abs(a.size - b.size) < SAME_SIZE_PT &&
      dy > STEP_MIN_EM * b.size &&
      dy < STEP_MAX_EM * b.size
    )
      steps.push(dy);
  }
  return steps;
}

function collect(rows: MeasuredRow[], into: Samples): void {
  into.rows += rows.length;
  into.steps.push(...stepsOf(rows));
  // Characters of a run of glyphs of one size, added to `bySize` at once when the size changes
  // (so the sizes still come in the order they are first met).
  let size = Number.NaN;
  let chars = 0;
  let pending = false;
  for (const row of rows) {
    const words = row.words;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (i > 0) {
        const gap = w.x0 - words[i - 1].x1;
        if (gap > 0) into.gaps.push(gap);
      }
      for (const g of w.glyphs) {
        if (g.c.trim() === "") continue;
        into.sizes.push(g.style.size);
        into.widths.push(g.w);
        if (g.style.vert) continue;
        if (!pending || g.style.size !== size) {
          if (pending) into.bySize.set(size, (into.bySize.get(size) ?? 0) + chars);
          size = g.style.size;
          chars = 0;
          pending = true;
        }
        chars += g.c.length;
      }
    }
  }
  if (pending) into.bySize.set(size, (into.bySize.get(size) ?? 0) + chars);
}

function summarise(s: Samples): Metrics {
  let bodySize = 0;
  let most = -1;
  for (const [size, n] of s.bySize)
    if (n > most) {
      most = n;
      bodySize = size;
    }
  return {
    em: median(s.sizes),
    bodySize,
    lineStep: mode(s.steps, STEP_BIN_PT),
    wordGap: median(s.gaps),
    charWidth: median(s.widths),
    glyphs: s.sizes.length,
    rows: s.rows,
  };
}

const noSamples = (): Samples => ({
  sizes: [],
  widths: [],
  gaps: [],
  steps: [],
  bySize: new Map(),
  rows: 0,
});

/** Measures of one page, from its rows of words. */
export function measurePage(rows: MeasuredRow[]): Metrics {
  const s = noSamples();
  collect(rows, s);
  return summarise(s);
}

/**
 * Measures of a document, from the samples of all its pages pooled (not a median of the pages'
 * medians, which a few short pages would sway).
 */
export function measureDocument(pages: Array<{ rows: MeasuredRow[] }>): Metrics {
  const s = noSamples();
  for (const p of pages) collect(p.rows, s);
  return summarise(s);
}
