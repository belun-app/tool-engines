/**
 * Line diff of two texts (Myers' O(ND) algorithm in linear space), with the changed words
 * marked inside each pair of changed lines, line numbers on both sides, and options to
 * ignore whitespace and letter case.
 *
 * - One trailing line break is ignored, so "a\n" and "a" are the same text.
 * - Lines that occur in only one of the texts can never be matched, so they are taken out
 *   before the search; the result is still a shortest edit script, and two texts with
 *   nothing in common cost nothing.
 * - Every search has a work budget. Past it the remaining block is shown as removed and
 *   added in full (still a correct diff, only not the shortest) and `approximate` is set,
 *   so a huge input never freezes the tab.
 * - Only the first `MAX_LINES` lines of each text are compared; `skippedA` / `skippedB`
 *   say how many were left out, so the page can say so.
 */

export type DiffLineType = "equal" | "added" | "removed";

/** A piece of a changed line; `changed` pieces are the words that differ. */
export interface DiffSegment {
  text: string;
  changed: boolean;
}

export interface DiffLine {
  type: DiffLineType;
  text: string;
  /** 1-based line number in the original text (equal and removed lines). */
  lineA?: number;
  /** 1-based line number in the changed text (equal and added lines). */
  lineB?: number;
  /** Words inside the line, set on a removed/added line paired with a similar one. */
  segments?: DiffSegment[];
}

export interface DiffOptions {
  /** Treat runs of spaces, tabs and invisible characters as one space; ignore them at the ends. */
  ignoreWhitespace?: boolean;
  /** Compare letters regardless of case. */
  ignoreCase?: boolean;
  /** Lines compared per text (default MAX_LINES). */
  maxLines?: number;
}

export interface DiffResult {
  lines: DiffLine[];
  additions: number;
  deletions: number;
  equal: number;
  /** Lines in each text (after the one ignored trailing line break). */
  totalA: number;
  totalB: number;
  /** Lines past the limit that were not compared. */
  skippedA: number;
  skippedB: number;
  /** The work budget ran out: the diff is correct but not the shortest. */
  approximate: boolean;
}

export const MAX_LINES = 20000;

/** Work units (diagonal steps and matched lines) per line diff: well under a second on a laptop. */
const LINE_BUDGET = 15_000_000;
/** Work units for all word diffs of one comparison together. */
const WORD_BUDGET = 10_000_000;
/** Pairs whose unchanged words are less than this share of both lines are not split into words. */
const MIN_SIMILARITY = 0.4;

const EQ = 0;
const DEL = 1;
const ADD = 2;

interface Ctx {
  a: Int32Array;
  b: Int32Array;
  out: number[];
  budget: number;
  approximate: boolean;
}

function push(out: number[], op: number, count: number): void {
  for (let i = 0; i < count; i++) out.push(op);
}

/**
 * Middle snake of a[aLo..aHi) and b[bLo..bHi) (after Myers 1986 and Fraser's
 * diff-match-patch bisect). Returns the split point, "none" when the ranges have no
 * element in common (the paths only meet past maxD), or null when the budget ran out.
 */
function bisect(
  ctx: Ctx,
  aLo: number,
  aHi: number,
  bLo: number,
  bHi: number,
): [number, number] | "none" | null {
  const { a, b } = ctx;
  const n = aHi - aLo;
  const m = bHi - bLo;
  const maxD = Math.ceil((n + m) / 2);
  const off = maxD;
  const len = 2 * maxD + 2;
  const v1 = new Int32Array(len).fill(-1);
  const v2 = new Int32Array(len).fill(-1);
  v1[off + 1] = 0;
  v2[off + 1] = 0;
  const delta = n - m;
  const front = delta % 2 !== 0;
  let k1start = 0;
  let k1end = 0;
  let k2start = 0;
  let k2end = 0;
  for (let d = 0; d < maxD; d++) {
    ctx.budget -= 2 * d + 1;
    if (ctx.budget < 0) return null;
    for (let k1 = -d + k1start; k1 <= d - k1end; k1 += 2) {
      const k1o = off + k1;
      let x1: number;
      if (k1 === -d || (k1 !== d && v1[k1o - 1] < v1[k1o + 1])) x1 = v1[k1o + 1];
      else x1 = v1[k1o - 1] + 1;
      let y1 = x1 - k1;
      const s1 = x1;
      while (x1 < n && y1 < m && a[aLo + x1] === b[bLo + y1]) {
        x1++;
        y1++;
      }
      ctx.budget -= x1 - s1;
      v1[k1o] = x1;
      if (x1 > n) k1end += 2;
      else if (y1 > m) k1start += 2;
      else if (front) {
        const k2o = off + delta - k1;
        if (k2o >= 0 && k2o < len && v2[k2o] !== -1) {
          const x2 = n - v2[k2o];
          if (x1 >= x2) return [aLo + x1, bLo + y1];
        }
      }
    }
    for (let k2 = -d + k2start; k2 <= d - k2end; k2 += 2) {
      const k2o = off + k2;
      let x2: number;
      if (k2 === -d || (k2 !== d && v2[k2o - 1] < v2[k2o + 1])) x2 = v2[k2o + 1];
      else x2 = v2[k2o - 1] + 1;
      let y2 = x2 - k2;
      const s2 = x2;
      while (x2 < n && y2 < m && a[aHi - x2 - 1] === b[bHi - y2 - 1]) {
        x2++;
        y2++;
      }
      ctx.budget -= x2 - s2;
      v2[k2o] = x2;
      if (x2 > n) k2end += 2;
      else if (y2 > m) k2start += 2;
      else if (!front) {
        const k1o = off + delta - k2;
        if (k1o >= 0 && k1o < len && v1[k1o] !== -1) {
          const x1 = v1[k1o];
          const y1 = off + x1 - k1o;
          if (x1 >= n - x2) return [aLo + x1, bLo + y1];
        }
      }
    }
  }
  return "none";
}

function diffRange(ctx: Ctx, aLo: number, aHi: number, bLo: number, bHi: number): void {
  const { a, b, out } = ctx;
  let pre = 0;
  while (aLo + pre < aHi && bLo + pre < bHi && a[aLo + pre] === b[bLo + pre]) pre++;
  push(out, EQ, pre);
  const lo1 = aLo + pre;
  const lo2 = bLo + pre;
  let suf = 0;
  while (aHi - suf > lo1 && bHi - suf > lo2 && a[aHi - 1 - suf] === b[bHi - 1 - suf]) suf++;
  const hi1 = aHi - suf;
  const hi2 = bHi - suf;

  if (lo1 === hi1) push(out, ADD, hi2 - lo2);
  else if (lo2 === hi2) push(out, DEL, hi1 - lo1);
  else {
    const split = ctx.budget > 0 ? bisect(ctx, lo1, hi1, lo2, hi2) : null;
    // Out of budget: the block is shown as replaced (correct, maybe not the shortest).
    if (split === null) ctx.approximate = true;
    const point = split === null || split === "none" ? null : split;
    // A split at either corner would recurse forever; never expected, guarded anyway.
    if (
      point === null ||
      (point[0] === lo1 && point[1] === lo2) ||
      (point[0] === hi1 && point[1] === hi2)
    ) {
      push(out, DEL, hi1 - lo1);
      push(out, ADD, hi2 - lo2);
    } else {
      diffRange(ctx, lo1, point[0], lo2, point[1]);
      diffRange(ctx, point[0], hi1, point[1], hi2);
    }
  }
  push(out, EQ, suf);
}

/**
 * Edit script (EQ / DEL / ADD per element) turning `a` into `b`. Elements present in only
 * one sequence are set aside before the search and merged back after it.
 */
function editScript(
  a: Int32Array,
  b: Int32Array,
  budget: number,
): { ops: number[]; approximate: boolean; spent: number } {
  const countA = new Map<number, number>();
  const countB = new Map<number, number>();
  for (const x of a) countA.set(x, 1);
  for (const x of b) countB.set(x, 1);
  const keptA: number[] = [];
  const keptB: number[] = [];
  for (let i = 0; i < a.length; i++) if (countB.has(a[i])) keptA.push(i);
  for (let j = 0; j < b.length; j++) if (countA.has(b[j])) keptB.push(j);
  const ra = Int32Array.from(keptA, (i) => a[i]);
  const rb = Int32Array.from(keptB, (j) => b[j]);

  const ctx: Ctx = { a: ra, b: rb, out: [], budget, approximate: false };
  diffRange(ctx, 0, ra.length, 0, rb.length);

  // Merge the set-aside elements back in, in their places.
  const ops: number[] = [];
  let i = 0;
  let j = 0;
  let ia = 0;
  let ib = 0;
  for (const op of ctx.out) {
    if (op !== ADD) {
      const target = keptA[ia++];
      while (i < target) {
        ops.push(DEL);
        i++;
      }
    }
    if (op !== DEL) {
      const target = keptB[ib++];
      while (j < target) {
        ops.push(ADD);
        j++;
      }
    }
    ops.push(op);
    if (op !== ADD) i++;
    if (op !== DEL) j++;
  }
  while (i++ < a.length) ops.push(DEL);
  while (j++ < b.length) ops.push(ADD);

  // Inside each block of changes, removals first, then additions (a readable unified diff).
  const sorted: number[] = [];
  let dels = 0;
  let adds = 0;
  for (const op of ops) {
    if (op === DEL) dels++;
    else if (op === ADD) adds++;
    else {
      push(sorted, DEL, dels);
      push(sorted, ADD, adds);
      dels = 0;
      adds = 0;
      sorted.push(EQ);
    }
  }
  push(sorted, DEL, dels);
  push(sorted, ADD, adds);

  return { ops: sorted, approximate: ctx.approximate, spent: budget - ctx.budget };
}

const INVISIBLE = /[\u200b\u200c\u2060\ufeff]|\u200d/g;
const SPACE_RUN = /\s+/g;

function normalizer(options: DiffOptions): (s: string) => string {
  const ws = options.ignoreWhitespace === true;
  const ci = options.ignoreCase === true;
  return (s) => {
    let k = s;
    if (ws) k = k.replace(INVISIBLE, "").replace(SPACE_RUN, " ").trim();
    if (ci) k = k.toLowerCase();
    return k;
  };
}

function toIds(items: string[], key: (s: string) => string, ids: Map<string, number>): Int32Array {
  const out = new Int32Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const k = key(items[i]);
    let id = ids.get(k);
    if (id === undefined) {
      id = ids.size;
      ids.set(k, id);
    }
    out[i] = id;
  }
  return out;
}

/** Words, runs of whitespace, and single other characters (punctuation, symbols). */
const TOKEN = /\s+|[\p{L}\p{M}\p{N}_]+|[^\s\p{L}\p{M}\p{N}_]/gu;

export function tokenize(line: string): string[] {
  return line.match(TOKEN) ?? [];
}

function mergeSegments(parts: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && last.changed === p.changed) last.text += p.text;
    else out.push({ ...p });
  }
  return out;
}

/**
 * The changed words of two similar lines, or null when the lines share too little for a
 * word-level view to help (or the budget is spent).
 */
export function diffWords(
  lineA: string,
  lineB: string,
  options: DiffOptions = {},
  budget = WORD_BUDGET,
): { a: DiffSegment[]; b: DiffSegment[]; spent: number } | null {
  const ta = tokenize(lineA);
  const tb = tokenize(lineB);
  const base = normalizer({ ignoreCase: options.ignoreCase });
  const key =
    options.ignoreWhitespace === true ? (t: string) => (/^\s+$/.test(t) ? " " : base(t)) : base;
  const ids = new Map<string, number>();
  const { ops, approximate, spent } = editScript(toIds(ta, key, ids), toIds(tb, key, ids), budget);
  if (approximate) return null;
  const sa: DiffSegment[] = [];
  const sb: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  let common = 0;
  for (const op of ops) {
    if (op === EQ) {
      common += ta[i].length + tb[j].length;
      sa.push({ text: ta[i++], changed: false });
      sb.push({ text: tb[j++], changed: false });
    } else if (op === DEL) sa.push({ text: ta[i++], changed: true });
    else sb.push({ text: tb[j++], changed: true });
  }
  const total = lineA.length + lineB.length;
  if (total === 0 || common / total < MIN_SIMILARITY) return { a: [], b: [], spent };
  return { a: mergeSegments(sa), b: mergeSegments(sb), spent };
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  let t = text.replace(/\r\n?/g, "\n");
  if (t.endsWith("\n")) t = t.slice(0, -1);
  return t.split("\n");
}

export function diffTexts(textA: string, textB: string, options: DiffOptions = {}): DiffResult {
  const max = options.maxLines ?? MAX_LINES;
  const allA = splitLines(textA);
  const allB = splitLines(textB);
  const linesA = allA.slice(0, max);
  const linesB = allB.slice(0, max);

  const key = normalizer(options);
  const ids = new Map<string, number>();
  const { ops, approximate } = editScript(
    toIds(linesA, key, ids),
    toIds(linesB, key, ids),
    LINE_BUDGET,
  );

  const lines: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  let equal = 0;
  let i = 0;
  let j = 0;
  let wordBudget = WORD_BUDGET;
  let k = 0;
  while (k < ops.length) {
    if (ops[k] === EQ) {
      lines.push({ type: "equal", text: linesA[i], lineA: i + 1, lineB: j + 1 });
      i++;
      j++;
      equal++;
      k++;
      continue;
    }
    // A block of changes: removals, then additions. Pair them up in order for word marks.
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (k < ops.length && ops[k] === DEL) {
      removed.push({ type: "removed", text: linesA[i], lineA: i + 1 });
      i++;
      k++;
    }
    while (k < ops.length && ops[k] === ADD) {
      added.push({ type: "added", text: linesB[j], lineB: j + 1 });
      j++;
      k++;
    }
    const pairs = Math.min(removed.length, added.length);
    for (let p = 0; p < pairs && wordBudget > 0; p++) {
      const words = diffWords(removed[p].text, added[p].text, options, wordBudget);
      if (!words) {
        wordBudget = 0;
        break;
      }
      wordBudget -= words.spent + words.a.length + words.b.length;
      if (words.a.length > 0) {
        removed[p].segments = words.a;
        added[p].segments = words.b;
      }
    }
    deletions += removed.length;
    additions += added.length;
    lines.push(...removed, ...added);
  }

  return {
    lines,
    additions,
    deletions,
    equal,
    totalA: allA.length,
    totalB: allB.length,
    skippedA: allA.length - linesA.length,
    skippedB: allB.length - linesB.length,
    approximate,
  };
}

/** The diff as plain text in unified style: "-" removed, "+" added, " " unchanged. */
export function formatUnified(lines: readonly DiffLine[]): string {
  return lines
    .map((l) => `${l.type === "added" ? "+" : l.type === "removed" ? "-" : " "} ${l.text}`)
    .join("\n");
}
