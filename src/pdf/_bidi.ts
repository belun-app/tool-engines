/**
 * The Unicode Bidirectional Algorithm (UAX #9): which way each character of a paragraph runs, and
 * the order the characters of a line are drawn in. Arabic, Hebrew and the other right-to-left
 * scripts are stored in reading order, so a line of them has to be turned round when it is drawn.
 *
 * The rules X1-X8, W1-W7, N0-N2, I1-I2, L2 are all here. Character classes come from compact
 * ranges and Unicode categories instead of the full table: exact for every script in living use,
 * approximate for rare symbols.
 */

export type BidiClass =
  | "L"
  | "R"
  | "AL"
  | "EN"
  | "ES"
  | "ET"
  | "AN"
  | "CS"
  | "NSM"
  | "BN"
  | "B"
  | "S"
  | "WS"
  | "ON"
  | "LRE"
  | "LRO"
  | "RLE"
  | "RLO"
  | "PDF"
  | "LRI"
  | "RLI"
  | "FSI"
  | "PDI";

const inRanges = (cp: number, ranges: readonly number[]): boolean => {
  for (let i = 0; i < ranges.length; i += 2)
    if (cp >= ranges[i] && cp <= ranges[i + 1]) return true;
  return false;
};

const CONTROL: Record<number, BidiClass> = {
  9: "S",
  10: "B",
  11: "S",
  12: "WS",
  13: "B",
  28: "B",
  29: "B",
  30: "B",
  31: "S",
  133: "B",
  1564: "AL",
  8206: "L",
  8207: "R",
  8232: "WS",
  8233: "B",
  8234: "LRE",
  8235: "RLE",
  8236: "PDF",
  8237: "LRO",
  8238: "RLO",
  8294: "LRI",
  8295: "RLI",
  8296: "FSI",
  8297: "PDI",
};

const AN = [
  0x600, 0x605, 0x660, 0x669, 0x66b, 0x66c, 0x6dd, 0x6dd, 0x890, 0x891, 0x8e2, 0x8e2, 0x10d30,
  0x10d39, 0x10d40, 0x10d49, 0x10e60, 0x10e7e,
];
const EN = [
  0x30, 0x39, 0xb2, 0xb3, 0xb9, 0xb9, 0x6f0, 0x6f9, 0x2070, 0x2070, 0x2074, 0x2079, 0x2080, 0x2089,
  0x2488, 0x249b, 0xff10, 0xff19, 0x1d7ce, 0x1d7ff, 0x1f100, 0x1f10a, 0x1fbf0, 0x1fbf9,
];
const ES = [
  0x2b, 0x2b, 0x2d, 0x2d, 0x207a, 0x207b, 0x208a, 0x208b, 0x2212, 0x2212, 0xfb29, 0xfb29, 0xfe62,
  0xfe63, 0xff0b, 0xff0b, 0xff0d, 0xff0d,
];
const ET = [
  0x23, 0x25, 0xa2, 0xa5, 0xb0, 0xb1, 0x58f, 0x58f, 0x609, 0x60a, 0x66a, 0x66a, 0x2030, 0x2034,
  0x20a0, 0x20cf, 0x212e, 0x212e, 0x2213, 0x2213, 0xfe5f, 0xfe5f, 0xfe69, 0xfe6a, 0xff03, 0xff05,
  0xffe0, 0xffe1, 0xffe5, 0xffe6,
];
const CS = [
  0x2c, 0x2c, 0x2e, 0x2f, 0x3a, 0x3a, 0xa0, 0xa0, 0x60c, 0x60c, 0x202f, 0x202f, 0x2044, 0x2044,
  0xfe50, 0xfe50, 0xfe52, 0xfe52, 0xfe55, 0xfe55, 0xff0c, 0xff0c, 0xff0e, 0xff0f, 0xff1a, 0xff1a,
];
const WS = [0x20, 0x20, 0x1680, 0x1680, 0x2000, 0x200a, 0x205f, 0x205f, 0x3000, 0x3000];
/** Symbols among letters and digits of other classes. */
const NEUTRAL = [
  0xbc, 0xbe, 0x606, 0x607, 0x60e, 0x60f, 0x6de, 0x6de, 0x6e9, 0x6e9, 0x7f6, 0x7f9, 0xfd3e, 0xfd4f,
  0xfdcf, 0xfdcf, 0xfdfd, 0xfdff,
];
const ARABIC = [
  0x600, 0x7bf, 0x860, 0x8ff, 0xfb50, 0xfdcf, 0xfdf0, 0xfdff, 0xfe70, 0xfefc, 0x10d00, 0x10d3f,
  0x10ec0, 0x10eff, 0x10f30, 0x10f6f, 0x1ec70, 0x1ecbf, 0x1ed00, 0x1ed4f, 0x1ee00, 0x1eeff,
];
const HEBREW = [
  0x590, 0x5ff, 0x7c0, 0x85f, 0xfb1d, 0xfb4f, 0x10800, 0x10cff, 0x10d40, 0x10ebf, 0x10f00, 0x10f2f,
  0x10f70, 0x10fff, 0x1e800, 0x1ec6f, 0x1ecc0, 0x1ecff, 0x1ed50, 0x1edff, 0x1ef00, 0x1efff,
];

const MARK = /^[\p{Mn}\p{Me}]$/u;
const LETTER = /^[\p{L}\p{N}\p{Mc}\p{Co}]$/u;
/** Punctuation and symbols that belong to no script in particular. */
const COMMON = /^[\p{Script=Common}\p{Script=Inherited}\p{Script=Greek}]$/u;
const IGNORED = /^[\p{Cc}\p{Cf}]$/u;

export function bidiClass(cp: number): BidiClass {
  if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) return "L";
  if (cp >= 0x400 && cp <= 0x482) return "L";
  const control = CONTROL[cp];
  if (control) return control;
  if (inRanges(cp, WS)) return "WS";
  if (inRanges(cp, EN)) return "EN";
  if (inRanges(cp, CS)) return "CS";
  if (inRanges(cp, ES)) return "ES";
  if (inRanges(cp, ET)) return "ET";
  if (inRanges(cp, AN)) return "AN";
  const ch = String.fromCodePoint(cp);
  if (MARK.test(ch)) return "NSM";
  if (inRanges(cp, NEUTRAL)) return "ON";
  if (inRanges(cp, ARABIC)) return "AL";
  if (inRanges(cp, HEBREW)) return "R";
  if (IGNORED.test(ch)) return "BN";
  return LETTER.test(ch) || !COMMON.test(ch) ? "L" : "ON";
}

/** Characters that make a paragraph need reordering: letters, digits and marks of direction. */
const TURNS =
  /[\u0590-\u08ff\u200f\u202b\u202e\u2067\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

export const hasRtl = (text: string): boolean => TURNS.test(text);

/* ------------------------------------------------------------------ brackets and mirrors */

/** Opening brackets whose closing one is the next character. */
const NEXT_BRACKETS = "(༺༼᚛⁅⁽₍⌈⌊〈❨❪❬❮❰❲❴⟅⟦⟨⟪⟬⟮⦃⦅⦇⦉⦋⦑⦓⦕⦗⧘⧚⧼⸢⸤⸦⸨⹕⹗⹙⹛〈《「『【〔〖〘〚﹙﹛﹝";
const PAIRS = "[]{}⦍⦐⦏⦎（）［］｛｝｟｠｢｣";

const OPENING = new Map<string, string>();
for (const o of NEXT_BRACKETS) OPENING.set(o, String.fromCodePoint((o.codePointAt(0) ?? 0) + 1));
for (let i = 0; i < PAIRS.length; i += 2) OPENING.set(PAIRS[i], PAIRS[i + 1]);
const CLOSING = new Map([...OPENING].map(([o, c]) => [c, o]));

/** The two angle brackets that exist twice are the same bracket. */
const sameBracket = (c: string): string => (c === "〈" ? "〈" : c === "〉" ? "〉" : c);

const MIRROR = new Map<string, string>();
const OTHER_MIRRORS = "<>«»‹›≤≥≦≧≪≫≮≯≰≱≺≻⊂⊃⊆⊇∈∋∉∌⟵⟶";
for (const [o, c] of [...OPENING]) {
  if (o === "༺" || o === "༼" || o === "᚛") continue;
  MIRROR.set(o, c);
  MIRROR.set(c, o);
}
for (let i = 0; i < OTHER_MIRRORS.length - 2; i += 2) {
  MIRROR.set(OTHER_MIRRORS[i], OTHER_MIRRORS[i + 1]);
  MIRROR.set(OTHER_MIRRORS[i + 1], OTHER_MIRRORS[i]);
}

/** The character drawn instead of this one in right-to-left text: "(" becomes ")". */
export const mirrored = (ch: string): string => MIRROR.get(ch) ?? ch;

/* ------------------------------------------------------------------ levels */

export interface BidiText {
  /** Class of each character. */
  classes: readonly BidiClass[];
  /** Direction of the paragraph. */
  rtl: boolean;
  /** The characters themselves, for pairing brackets. */
  chars?: readonly string[];
  /** Characters of a run Word marks right-to-left: its signs go with the letters next to them. */
  forced?: readonly boolean[];
}

const isIsolate = (c: BidiClass): boolean => c === "LRI" || c === "RLI" || c === "FSI";
const isRemoved = (c: BidiClass): boolean =>
  c === "BN" || c === "PDF" || c === "LRE" || c === "LRO" || c === "RLE" || c === "RLO";
const MAX_DEPTH = 125;

/** Pairs every isolate initiator with its PDI (BD9). */
function matchIsolates(classes: readonly BidiClass[]): Map<number, number> {
  const out = new Map<number, number>();
  const open: number[] = [];
  classes.forEach((c, i) => {
    if (isIsolate(c)) open.push(i);
    else if (c === "PDI") {
      const o = open.pop();
      if (o !== undefined) out.set(o, i);
    }
  });
  return out;
}

/** Direction of the first strong character (P2, P3), 0 when there is none. */
function firstStrong(
  classes: readonly BidiClass[],
  from: number,
  to: number,
  pdi: Map<number, number>,
): 0 | 1 {
  for (let i = from; i < to; i++) {
    const c = classes[i];
    if (c === "L") return 0;
    if (c === "R" || c === "AL") return 1;
    if (isIsolate(c)) i = pdi.get(i) ?? to;
  }
  return 0;
}

/** Embedding level of every character: even runs left to right, odd right to left. */
export function bidiLevels({ classes, rtl, chars, forced }: BidiText): Uint8Array {
  const n = classes.length;
  const base = rtl ? 1 : 0;
  const levels = new Uint8Array(n).fill(base);
  const types: BidiClass[] = classes.slice();
  const pdi = matchIsolates(classes);
  const opener = new Map([...pdi].map(([o, c]) => [c, o]));

  // X1-X8: explicit embeddings, overrides and isolates
  interface Entry {
    level: number;
    override: "" | "L" | "R";
    isolate: boolean;
  }
  const stack: Entry[] = [{ level: base, override: "", isolate: false }];
  let badIsolates = 0;
  let badEmbeddings = 0;
  let validIsolates = 0;
  for (let i = 0; i < n; i++) {
    const c = classes[i];
    const top = stack[stack.length - 1];
    const next = (toRtl: boolean) => (toRtl ? (top.level + 1) | 1 : (top.level + 2) & ~1);
    if (c === "RLE" || c === "LRE" || c === "RLO" || c === "LRO") {
      levels[i] = top.level;
      const level = next(c === "RLE" || c === "RLO");
      if (level <= MAX_DEPTH && badIsolates === 0 && badEmbeddings === 0) {
        stack.push({ level, override: c === "RLO" ? "R" : c === "LRO" ? "L" : "", isolate: false });
      } else if (badIsolates === 0) badEmbeddings++;
    } else if (isIsolate(c)) {
      levels[i] = top.level;
      if (top.override) types[i] = top.override;
      const toRtl =
        c === "RLI" || (c === "FSI" && firstStrong(classes, i + 1, pdi.get(i) ?? n, pdi) === 1);
      const level = next(toRtl);
      if (level <= MAX_DEPTH && badIsolates === 0 && badEmbeddings === 0) {
        validIsolates++;
        stack.push({ level, override: "", isolate: true });
      } else badIsolates++;
    } else if (c === "PDI") {
      if (badIsolates > 0) badIsolates--;
      else if (validIsolates > 0) {
        badEmbeddings = 0;
        while (!stack[stack.length - 1].isolate) stack.pop();
        stack.pop();
        validIsolates--;
      }
      const now = stack[stack.length - 1];
      levels[i] = now.level;
      if (now.override) types[i] = now.override;
    } else if (c === "PDF") {
      levels[i] = top.level;
      if (badIsolates === 0) {
        if (badEmbeddings > 0) badEmbeddings--;
        else if (!top.isolate && stack.length > 1) stack.pop();
      }
    } else if (c === "B") levels[i] = base;
    else {
      levels[i] = top.level;
      if (top.override && c !== "BN") types[i] = top.override;
    }
  }

  // X10: isolating run sequences
  const kept: number[] = [];
  for (let i = 0; i < n; i++) if (!isRemoved(classes[i])) kept.push(i);
  const runs: number[][] = [];
  for (const i of kept) {
    const run = runs[runs.length - 1];
    if (run && levels[run[run.length - 1]] === levels[i]) run.push(i);
    else runs.push([i]);
  }
  const runFrom = new Map(runs.map((run) => [run[0], run]));
  const pos = new Map(kept.map((i, k) => [i, k]));
  const explicit = levels.slice();
  for (const first of runs) {
    if (classes[first[0]] === "PDI" && opener.has(first[0])) continue;
    const seq: number[] = [];
    let run: number[] | undefined = first;
    while (run) {
      for (const i of run) seq.push(i);
      const last: number = run[run.length - 1];
      const close: number | undefined = isIsolate(classes[last]) ? pdi.get(last) : undefined;
      run = close === undefined ? undefined : runFrom.get(close);
    }
    const level = explicit[seq[0]];
    const at0 = pos.get(seq[0]) ?? 0;
    const at1 = pos.get(seq[seq.length - 1]) ?? 0;
    const before = at0 > 0 ? explicit[kept[at0 - 1]] : base;
    const lastIsolate = isIsolate(classes[seq[seq.length - 1]]);
    const after = !lastIsolate && at1 + 1 < kept.length ? explicit[kept[at1 + 1]] : base;
    const dir = (l: number): "L" | "R" => (l % 2 === 1 ? "R" : "L");
    resolveSequence(
      seq,
      types,
      levels,
      dir(Math.max(level, before)),
      dir(Math.max(level, after)),
      chars,
      forced,
    );
  }
  // removed characters go along with what stands before them
  for (let i = 0; i < n; i++) {
    if (isRemoved(classes[i])) levels[i] = i > 0 ? levels[i - 1] : base;
  }
  return levels;
}

const isNeutral = (c: BidiClass): boolean =>
  c === "B" || c === "S" || c === "WS" || c === "ON" || c === "PDI" || isIsolate(c);

/** W1-W7, N0-N2 and I1-I2 for one isolating run sequence. */
function resolveSequence(
  seq: readonly number[],
  types: BidiClass[],
  levels: Uint8Array,
  sos: "L" | "R",
  eos: "L" | "R",
  chars: readonly string[] | undefined,
  forced: readonly boolean[] | undefined,
): void {
  const n = seq.length;
  const own = levels[seq[0]];
  const embedding: "L" | "R" = own % 2 === 1 ? "R" : "L";
  const t = seq.map((i) => types[i]);
  const original = t.slice();
  let prev: BidiClass = sos;
  for (let k = 0; k < n; k++) {
    if (t[k] === "NSM") t[k] = prev === "PDI" || isIsolate(prev) ? "ON" : prev;
    prev = t[k];
  }
  let strong: BidiClass = sos;
  for (let k = 0; k < n; k++) {
    if (t[k] === "L" || t[k] === "R" || t[k] === "AL") strong = t[k];
    else if (t[k] === "EN" && strong === "AL") t[k] = "AN";
  }
  for (let k = 0; k < n; k++) if (t[k] === "AL") t[k] = "R";
  for (let k = 1; k + 1 < n; k++) {
    if (t[k] === "ES" && t[k - 1] === "EN" && t[k + 1] === "EN") t[k] = "EN";
    else if (t[k] === "CS" && t[k - 1] === t[k + 1] && (t[k - 1] === "EN" || t[k - 1] === "AN")) {
      t[k] = t[k - 1];
    }
  }
  for (let k = 0; k < n; k++) {
    if (t[k] !== "ET") continue;
    let end = k;
    while (end < n && t[end] === "ET") end++;
    if ((k > 0 && t[k - 1] === "EN") || (end < n && t[end] === "EN")) t.fill("EN", k, end);
    k = end - 1;
  }
  for (let k = 0; k < n; k++) if (t[k] === "ES" || t[k] === "ET" || t[k] === "CS") t[k] = "ON";
  strong = sos;
  for (let k = 0; k < n; k++) {
    if (t[k] === "L" || t[k] === "R") strong = t[k];
    else if (t[k] === "EN" && strong === "L") t[k] = "L";
  }
  if (chars) pairBrackets(seq, t, original, chars, embedding, sos, forced);

  const side = (c: BidiClass): "L" | "R" => (c === "L" ? "L" : "R");
  for (let k = 0; k < n; k++) {
    if (!isNeutral(t[k])) continue;
    let end = k;
    while (end < n && isNeutral(t[end])) end++;
    const lead = k > 0 ? side(t[k - 1]) : sos;
    const trail = end < n ? side(t[end]) : eos;
    for (let m = k; m < end; m++) {
      t[m] = lead === trail ? lead : forced?.[seq[m]] ? "R" : embedding;
    }
    k = end - 1;
  }
  for (let k = 0; k < n; k++) {
    const odd = own % 2 === 1;
    if (t[k] === "R") levels[seq[k]] = odd ? own : own + 1;
    else if (t[k] === "L") levels[seq[k]] = odd ? own + 1 : own;
    else levels[seq[k]] = odd ? own + 1 : own + 2;
  }
}

/** N0: both brackets of a pair take the same direction. */
function pairBrackets(
  seq: readonly number[],
  t: BidiClass[],
  original: readonly BidiClass[],
  chars: readonly string[],
  embedding: "L" | "R",
  sos: "L" | "R",
  forced: readonly boolean[] | undefined,
): void {
  const open: Array<{ want: string; at: number }> = [];
  const pairs: Array<[number, number]> = [];
  for (let k = 0; k < seq.length; k++) {
    if (t[k] !== "ON") continue;
    const ch = sameBracket(chars[seq[k]]);
    const close = OPENING.get(ch);
    if (close !== undefined) {
      if (open.length >= 63) break;
      open.push({ want: close, at: k });
    } else if (CLOSING.has(ch)) {
      for (let s = open.length - 1; s >= 0; s--) {
        if (open[s].want !== ch) continue;
        pairs.push([open[s].at, k]);
        open.length = s;
        break;
      }
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  const strongOf = (c: BidiClass): "L" | "R" | "" =>
    c === "L" ? "L" : c === "R" || c === "EN" || c === "AN" ? "R" : "";
  for (const [a, b] of pairs) {
    if (forced?.[seq[a]] && forced[seq[b]]) continue;
    let inside: "" | "L" | "R" = "";
    for (let k = a + 1; k < b; k++) {
      const s = strongOf(t[k]);
      if (s === embedding) {
        inside = embedding;
        break;
      }
      if (s) inside = s;
    }
    if (!inside) continue;
    let set: "L" | "R" = embedding;
    if (inside !== embedding) {
      let context: "L" | "R" = sos;
      for (let k = a - 1; k >= 0; k--) {
        const s = strongOf(t[k]);
        if (!s) continue;
        context = s;
        break;
      }
      set = context === inside ? inside : embedding;
    }
    for (const k of [a, b]) {
      t[k] = set;
      for (let m = k + 1; m < seq.length && original[m] === "NSM"; m++) t[m] = set;
    }
  }
}

/* ------------------------------------------------------------------ reading a drawn line */

/**
 * The class of a drawn unit, whose text may hold several characters (a ligature, an Arabic
 * lam-alef, a full stop with a space): that of its first strong character, else that of its
 * first character other than a space.
 */
export function unitClass(text: string): BidiClass {
  let first: BidiClass | null = null;
  for (const ch of text) {
    const c = bidiClass(ch.codePointAt(0) as number);
    if (c === "L" || c === "R" || c === "AL") return c;
    if (first === null || first === "WS") first = c;
  }
  return first ?? "ON";
}

/**
 * A number next to a Latin word, as a Latin word: its digits, the signs inside it ("1,250.50",
 * "1-800-829-1040", "15/11/2026") and the signs that go with it ("50%", "$12"), when a Latin
 * letter stands right beside it or past one space or sign ("Form 8857", "W-2", "1\u200e-800").
 * On a turned line such a number stands before the word it follows ("7588 mroF"), where the rule
 * that a number after a Latin word is Latin (W7) cannot see it. A number among right-to-left
 * words keeps its class, so that brackets around Latin text after it ("8857 (Form 8857)") still
 * take the line's direction (N0).
 */
function numbersBesideLatin(chars: readonly string[], classes: BidiClass[]): void {
  const n = classes.length;
  const digit = classes.map((c) => c === "EN");
  for (let k = 1; k + 1 < n; k++)
    if ((classes[k] === "ES" || classes[k] === "CS") && digit[k - 1] && digit[k + 1])
      digit[k] = true;
  for (let k = 0; k < n; k++) {
    if (classes[k] !== "ET") continue;
    let end = k;
    while (end < n && classes[end] === "ET") end++;
    if ((k > 0 && digit[k - 1]) || (end < n && digit[end])) digit.fill(true, k, end);
    k = end - 1;
  }
  const latin = (k: number, step: number): boolean => {
    if (k < 0 || k >= n) return false;
    if (classes[k] === "L") return true;
    const between = chars[k] === " " || ["ES", "CS", "ET", "ON"].includes(classes[k]);
    const next = k + step;
    return between && next >= 0 && next < n && classes[next] === "L";
  };
  for (let k = 0; k < n; k++) {
    if (!digit[k]) continue;
    let end = k;
    while (end < n && digit[end]) end++;
    if (latin(k - 1, -1) || latin(end, 1)) for (let m = k; m < end; m++) classes[m] = "L";
    k = end - 1;
  }
}

/** Signs that close what stands before them in the text: a full stop, a comma, a bracket. */
const CLOSING_SIGNS = /^[.,;:!?)\]}%’”»…،؛؟]+$/u;

/**
 * A closing sign drawn right against a Latin letter or a digit, to its right (on the turned line,
 * just before it), ends that Latin run: "Publication 594,(" read as "(Publication 594,". Alone
 * between the run and the bracket, the sign would take the line's direction and stand before
 * the run.
 */
function closingSigns(chars: readonly string[], classes: BidiClass[]): void {
  for (let k = classes.length - 2; k >= 0; k--)
    if (classes[k + 1] === "L" && chars[k + 1] !== " " && CLOSING_SIGNS.test(chars[k].trim()))
      classes[k] = "L";
}

const LRM = "\u200E";

/**
 * Numbers after a left-to-right mark (U+200E) in the text, up to the next right-to-left letter,
 * as Latin (W7): the mark says the run goes on left to right ("1\u200E-800-829-1040
 * (1-800-829-4059" in Arabic text is one run, the bracket inside it). On a turned line what
 * follows the mark inside its run stands before it, back to the right-to-left letter that ends
 * the run.
 */
function afterLeftMark(chars: readonly string[], classes: BidiClass[]): void {
  for (let k = 0; k < chars.length; k++) {
    if (!chars[k].includes(LRM)) continue;
    for (let j = k - 1; j >= 0 && classes[j] !== "R"; j--)
      if (classes[j] === "EN") classes[j] = "L";
  }
}

/** The reading order of a drawn line: indices of its units, and which units read right to left. */
export interface ReadLine {
  order: number[];
  /** By unit: it lies at an odd level, so its signs were drawn turned round. */
  odd: boolean[];
}

/**
 * The algorithm run backwards: the reading order of units drawn left to right on one line (a
 * page holds where each glyph is drawn, not the order of the text). L2 reversed each run of a
 * level and above, from the highest level down to the lowest odd one; undoing it reverses them
 * from the lowest up. A right-to-left line turned round as a whole is its text in reading order
 * but for the runs of higher levels (Latin words and numbers) inside it, so the levels are
 * resolved on the turned line, where brackets and the signs between digits stand as in the text,
 * with a number beside a Latin word as part of it (`numbersBesideLatin`); a left-to-right line is resolved as drawn.
 * `rtl`: the direction of the line's paragraph. `turned`: the page codes a mirrored bracket by its
 * shape (")" for the "(" drawn turned in right-to-left text), so brackets are read the other way
 * round (the units that come out at odd levels are those to turn back).
 */
export function readingOrder(units: readonly string[], rtl: boolean, turned = false): ReadLine {
  const n = units.length;
  const order = Array.from({ length: n }, (_, k) => (rtl ? n - 1 - k : k));
  const chars = order.map((i) => (turned && units[i].length === 1 ? mirrored(units[i]) : units[i]));
  // Digits after Arabic letters stay European numbers (no W2): a number the page draws left to
  // right is one run however it was typed ("(1-800-829-4059" in Arabic text), and a producer
  // that split it at its hyphens drew parts no reading can put back.
  const classes = chars.map((c) => {
    const k = unitClass(c);
    return k === "AL" ? "R" : k;
  });
  if (rtl) {
    numbersBesideLatin(chars, classes);
    closingSigns(chars, classes);
    afterLeftMark(chars, classes);
  }
  const levels = bidiLevels({ classes, chars, rtl });
  const odd = new Array<boolean>(n).fill(false);
  order.forEach((i, k) => {
    odd[i] = levels[k] % 2 === 1;
  });
  const at = Array.from(levels);
  const max = at.reduce((m, l) => Math.max(m, l), 0);
  for (let level = rtl ? 2 : 1; level <= max; level++) {
    for (let k = 0; k < n; k++) {
      if (at[k] < level) continue;
      let end = k;
      while (end < n && at[end] >= level) end++;
      for (let a = k, b = end - 1; a < b; a++, b--) {
        [order[a], order[b]] = [order[b], order[a]];
        [at[a], at[b]] = [at[b], at[a]];
      }
      k = end;
    }
  }
  return { order, odd };
}

/** L2: indices in the order they are drawn, left to right. */
export function visualOrder(levels: ArrayLike<number>): number[] {
  const order = Array.from({ length: levels.length }, (_, i) => i);
  let max = 0;
  let minOdd = Number.POSITIVE_INFINITY;
  for (let i = 0; i < levels.length; i++) {
    max = Math.max(max, levels[i]);
    if (levels[i] % 2 === 1) minOdd = Math.min(minOdd, levels[i]);
  }
  for (let level = max; level >= minOdd; level--) {
    for (let i = 0; i < order.length; i++) {
      if (levels[order[i]] < level) continue;
      let end = i;
      while (end < order.length && levels[order[end]] >= level) end++;
      for (let a = i, b = end - 1; a < b; a++, b--) {
        [order[a], order[b]] = [order[b], order[a]];
      }
      i = end;
    }
  }
  return order;
}
