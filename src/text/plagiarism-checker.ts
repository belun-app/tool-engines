/**
 * Text-against-text comparison: which passages of one text appear word for word in the other.
 *
 * Both texts are split into words (letters of any script, digits, inner apostrophes), compared
 * case-insensitively with "ё" read as "е". A passage is a run of at least `minWords` words that
 * occurs in both texts, or a whole sentence (or line) that occurs in both. For each text the
 * result gives the share of its words that sit inside such passages (how much of it is found in
 * the other text), the character ranges to highlight, the matching sentences, the passages
 * themselves with their place in both texts, and the shared vocabulary with its Jaccard index.
 *
 * The two shares are not symmetric on purpose: a paragraph pasted whole into a long article is
 * 100% found in the article, while the article is only partly found in the paragraph. Nothing is
 * searched on the web; only the two texts are compared.
 */

/** Passage length in words: the shortest run that counts as a match, and the choices offered. */
export const MIN_WORDS = { min: 3, max: 12, default: 5 } as const;
export const MIN_WORDS_CHOICES = [3, 4, 5, 6, 8, 10, 12] as const;

/** Longest text accepted, in words, per text. Keeps the comparison well under a second. */
export const MAX_WORDS = 100_000;

/** At most this many places in the other text are tried for one starting word run. */
const MAX_CANDIDATES = 64;

export interface WordToken {
  /** Lower case, "ё" → "е", "’" → "'", NFC. */
  norm: string;
  start: number;
  end: number;
  sentence: number;
}

export interface Span {
  start: number;
  end: number;
}

export interface SideResult {
  words: number;
  distinctWords: number;
  /** Sentences and lines that contain at least one word. */
  sentences: number;
  /** Words of this text that lie inside a passage also found in the other text. */
  matchedWords: number;
  /** matchedWords / words, in percent, rounded to a whole number (never 100 unless all). */
  foundPercent: number;
  /** Sentences of this text that occur whole in the other text. */
  matchingSentences: number;
  /** Character ranges of this text to highlight, sorted and merged. */
  spans: Span[];
}

export interface Passage {
  words: number;
  /** The passage as written in the first text. */
  text: string;
  a: Span;
  b: Span;
}

export interface SharedWord {
  word: string;
  countA: number;
  countB: number;
}

export interface CompareOk {
  ok: true;
  minWords: number;
  a: SideResult;
  b: SideResult;
  /** Passages in the order of the first text. */
  passages: Passage[];
  /** Distinct words that occur in both texts, most frequent first. */
  sharedWords: SharedWord[];
  /** Shared distinct words / all distinct words of both texts, in percent (Jaccard index). */
  jaccardPercent: number;
}

export type CompareErrorCode = "empty" | "too-long";

export interface CompareError {
  ok: false;
  error: CompareErrorCode;
  /** Which text: "a" (first), "b" (second) or "both". */
  side: "a" | "b" | "both";
  /** Word count of the text that is too long. */
  words?: number;
}

export type CompareResult = CompareOk | CompareError;

const WORD_RE = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;
/** End of a sentence: . ! ? … (with closing quotes or brackets) before a space, or a line break. */
const BOUNDARY_RE = /[.!?…]+["'»”’)\]]*(?=\s)|\r?\n|\r/gu;

const HAS_MARK = /\p{M}/u;

export function normalizeWord(word: string): string {
  const w = (HAS_MARK.test(word) ? word.normalize("NFC") : word).toLowerCase();
  return w.replaceAll("ё", "е").replaceAll("’", "'");
}

/** Words of a text with their character positions and sentence numbers. */
export function tokenize(text: string): WordToken[] {
  const boundaries: number[] = [];
  for (const m of text.matchAll(BOUNDARY_RE)) boundaries.push((m.index ?? 0) + m[0].length);
  // Lower-casing the whole text at once is much faster than word by word; it is used only when
  // no character changed length (a few letters such as "İ" do), so positions still line up.
  const folded = text.toLowerCase().replaceAll("ё", "е").replaceAll("’", "'");
  const sameLength = folded.length === text.length;
  const marks = HAS_MARK.test(text);
  const tokens: WordToken[] = [];
  let sentence = 0;
  let b = 0;
  for (const m of text.matchAll(WORD_RE)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    while (b < boundaries.length && boundaries[b] <= start) {
      b++;
      sentence++;
    }
    let norm = sameLength ? folded.slice(start, end) : normalizeWord(m[0]);
    if (marks) norm = normalizeWord(norm);
    tokens.push({ norm, start, end, sentence });
  }
  return tokens;
}

/** Quick word count for the length check, without building tokens. */
export function countWords(text: string): number {
  let n = 0;
  for (const _ of text.matchAll(WORD_RE)) n++;
  return n;
}

/** Word ids shared by both texts: equal words get equal numbers. */
function wordIds(a: WordToken[], b: WordToken[]): [Int32Array, Int32Array] {
  const ids = new Map<string, number>();
  const map = (tokens: WordToken[]) => {
    const out = new Int32Array(tokens.length);
    for (let i = 0; i < tokens.length; i++) {
      let id = ids.get(tokens[i].norm);
      if (id === undefined) {
        id = ids.size;
        ids.set(tokens[i].norm, id);
      }
      out[i] = id;
    }
    return out;
  };
  return [map(a), map(b)];
}

/** 32-bit hash of the k words from i; equal runs hash equal, collisions are checked by `same`. */
function gramHash(ids: Int32Array, i: number, k: number): number {
  let h = 2166136261;
  for (let j = i; j < i + k; j++) h = Math.imul(h ^ ids[j], 16777619);
  return h >>> 0;
}

function same(x: Int32Array, i: number, y: Int32Array, j: number, k: number): boolean {
  for (let n = 0; n < k; n++) if (x[i + n] !== y[j + n]) return false;
  return true;
}

/** Start positions of every k-word run, by hash (at most MAX_CANDIDATES per distinct run). */
class GramIndex {
  private readonly index = new Map<number, number[]>();
  constructor(
    private readonly ids: Int32Array,
    private readonly k: number,
  ) {
    for (let i = 0; i + k <= ids.length; i++) {
      const h = gramHash(ids, i, k);
      const list = this.index.get(h);
      if (!list) this.index.set(h, [i]);
      else if (list.length < MAX_CANDIDATES * 2) list.push(i);
    }
  }

  /** Positions where the run of `other` starting at `at` occurs in this text. */
  find(other: Int32Array, at: number): number[] {
    const list = this.index.get(gramHash(other, at, this.k));
    if (!list) return [];
    const out: number[] = [];
    for (const j of list) {
      if (same(other, at, this.ids, j, this.k)) {
        out.push(j);
        if (out.length === MAX_CANDIDATES) break;
      }
    }
    return out;
  }
}

interface Sentence {
  key: string;
  first: number;
  /** One past the last token. */
  last: number;
}

function sentencesOf(tokens: WordToken[]): Sentence[] {
  const out: Sentence[] = [];
  for (let i = 0; i < tokens.length; ) {
    let j = i + 1;
    let key = tokens[i].norm;
    while (j < tokens.length && tokens[j].sentence === tokens[i].sentence) {
      key += ` ${tokens[j].norm}`;
      j++;
    }
    out.push({ key, first: i, last: j });
    i = j;
  }
  return out;
}

/** Marks the words of `own` covered by a k-word run or a whole sentence found in `other`. */
function cover(
  own: Int32Array,
  ownSentences: Sentence[],
  otherGrams: GramIndex,
  otherSentenceKeys: Set<string>,
  k: number,
): { covered: Uint8Array; matchingSentences: number } {
  const covered = new Uint8Array(own.length);
  for (let i = 0; i + k <= own.length; i++) {
    if (otherGrams.find(own, i).length > 0) covered.fill(1, i, i + k);
  }
  let matchingSentences = 0;
  for (const s of ownSentences) {
    if (otherSentenceKeys.has(s.key)) {
      matchingSentences++;
      covered.fill(1, s.first, s.last);
    }
  }
  return { covered, matchingSentences };
}

function spansOf(tokens: WordToken[], covered: Uint8Array): Span[] {
  const spans: Span[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!covered[i]) continue;
    let j = i;
    while (j + 1 < tokens.length && covered[j + 1]) j++;
    spans.push({ start: tokens[i].start, end: tokens[j].end });
    i = j;
  }
  return spans;
}

function percentOf(part: number, whole: number): number {
  if (whole === 0) return 0;
  const p = Math.round((part / whole) * 100);
  // 99.6% is not "all of it": keep 100 for a full match only, and 0 for no match only.
  if (p === 100 && part < whole) return 99;
  if (p === 0 && part > 0) return 1;
  return p;
}

function side(
  tokens: WordToken[],
  sentences: Sentence[],
  covered: Uint8Array,
  matchingSentences: number,
): SideResult {
  let matchedWords = 0;
  for (const c of covered) matchedWords += c;
  return {
    words: tokens.length,
    distinctWords: new Set(tokens.map((t) => t.norm)).size,
    sentences: sentences.length,
    matchedWords,
    foundPercent: percentOf(matchedWords, tokens.length),
    matchingSentences,
    spans: spansOf(tokens, covered),
  };
}

/**
 * Passages of the first text found in the second, left to right: at each word, the longest run
 * that starts there in both texts (at least k words), then a whole matching sentence shorter
 * than k. Each word of the first text belongs to at most one passage.
 */
function findPassages(
  textA: string,
  a: WordToken[],
  b: WordToken[],
  idsA: Int32Array,
  idsB: Int32Array,
  sentencesA: Sentence[],
  sentencesB: Sentence[],
  gramsB: GramIndex,
  k: number,
): Passage[] {
  const passages: Passage[] = [];
  const used = new Uint8Array(a.length);
  const make = (ai: number, bj: number, len: number): Passage => ({
    words: len,
    text: textA.slice(a[ai].start, a[ai + len - 1].end),
    a: { start: a[ai].start, end: a[ai + len - 1].end },
    b: { start: b[bj].start, end: b[bj + len - 1].end },
  });
  for (let i = 0; i + k <= a.length; ) {
    const candidates = gramsB.find(idsA, i);
    if (candidates.length === 0) {
      i++;
      continue;
    }
    let bestJ = candidates[0];
    let bestLen = 0;
    for (const j of candidates) {
      let len = k;
      while (i + len < idsA.length && j + len < idsB.length && idsA[i + len] === idsB[j + len])
        len++;
      if (len > bestLen) {
        bestLen = len;
        bestJ = j;
      }
    }
    passages.push(make(i, bestJ, bestLen));
    used.fill(1, i, i + bestLen);
    i += bestLen;
  }
  if (sentencesA.length && sentencesB.length) {
    const firstB = new Map<string, Sentence>();
    for (const s of sentencesB) if (!firstB.has(s.key)) firstB.set(s.key, s);
    for (const s of sentencesA) {
      const match = firstB.get(s.key);
      if (!match || used.subarray(s.first, s.last).some((u) => u === 1)) continue;
      passages.push(make(s.first, match.first, s.last - s.first));
      used.fill(1, s.first, s.last);
    }
  }
  return passages.sort((x, y) => x.a.start - y.a.start);
}

function sharedVocabulary(a: WordToken[], b: WordToken[], textA: string) {
  const countA = new Map<string, number>();
  const shown = new Map<string, string>();
  for (const t of a) {
    countA.set(t.norm, (countA.get(t.norm) ?? 0) + 1);
    if (!shown.has(t.norm)) shown.set(t.norm, textA.slice(t.start, t.end).toLowerCase());
  }
  const countB = new Map<string, number>();
  for (const t of b) countB.set(t.norm, (countB.get(t.norm) ?? 0) + 1);
  const shared: SharedWord[] = [];
  for (const [norm, ca] of countA) {
    const cb = countB.get(norm);
    if (cb) shared.push({ word: shown.get(norm) ?? norm, countA: ca, countB: cb });
  }
  shared.sort((x, y) => y.countA + y.countB - (x.countA + x.countB) || cmp(x.word, y.word));
  const union = countA.size + countB.size - shared.length;
  return { shared, jaccardPercent: percentOf(shared.length, union) };
}

const collator = new Intl.Collator("ru");
function cmp(x: string, y: string): number {
  return collator.compare(x, y);
}

/** Clamps a passage length to MIN_WORDS; anything that is not a number gives the default. */
export function clampMinWords(n: number): number {
  if (!Number.isFinite(n)) return MIN_WORDS.default;
  return Math.min(MIN_WORDS.max, Math.max(MIN_WORDS.min, Math.round(n)));
}

export function compareTexts(
  textA: string,
  textB: string,
  minWords: number = MIN_WORDS.default,
): CompareResult {
  const k = clampMinWords(minWords);
  // A word takes at least two characters with its space: longer than this cannot fit the limit
  // in most texts, so it is counted before the slower tokenizing.
  const nA = textA.length > MAX_WORDS * 2 ? countWords(textA) : 0;
  if (nA > MAX_WORDS) return { ok: false, error: "too-long", side: "a", words: nA };
  const nB = textB.length > MAX_WORDS * 2 ? countWords(textB) : 0;
  if (nB > MAX_WORDS) return { ok: false, error: "too-long", side: "b", words: nB };
  const a = tokenize(textA);
  const b = tokenize(textB);
  if (a.length === 0 || b.length === 0) {
    const both = a.length === 0 && b.length === 0;
    return { ok: false, error: "empty", side: both ? "both" : a.length === 0 ? "a" : "b" };
  }
  const sentencesA = sentencesOf(a);
  const sentencesB = sentencesOf(b);
  const [idsA, idsB] = wordIds(a, b);
  const gramsA = new GramIndex(idsA, k);
  const gramsB = new GramIndex(idsB, k);
  const keysA = new Set(sentencesA.map((s) => s.key));
  const keysB = new Set(sentencesB.map((s) => s.key));
  const coverA = cover(idsA, sentencesA, gramsB, keysB, k);
  const coverB = cover(idsB, sentencesB, gramsA, keysA, k);
  const { shared, jaccardPercent } = sharedVocabulary(a, b, textA);

  return {
    ok: true,
    minWords: k,
    a: side(a, sentencesA, coverA.covered, coverA.matchingSentences),
    b: side(b, sentencesB, coverB.covered, coverB.matchingSentences),
    passages: findPassages(textA, a, b, idsA, idsB, sentencesA, sentencesB, gramsB, k),
    sharedWords: shared,
    jaccardPercent,
  };
}

/** The result of the earlier API, kept for `checkPlagiarism`. */
export interface PlagiarismResult {
  /** Jaccard index of the distinct words, in percent. */
  similarityPercent: number;
  matchingSentences: number;
  totalSentencesA: number;
  commonWords: number;
  /** Distinct words of each text (not words unique to it). */
  uniqueWordsA: number;
  uniqueWordsB: number;
}

/**
 * @deprecated Use `compareTexts`: it also reports passages, highlights and how much of each
 * text is found in the other. Kept with the same result shape; sentences now also end at line
 * breaks, and "ё" is read as "е". An empty text gives all zeros.
 */
export function checkPlagiarism(textA: string, textB: string): PlagiarismResult {
  const r = compareTexts(textA, textB);
  if (!r.ok) {
    return {
      similarityPercent: 0,
      matchingSentences: 0,
      totalSentencesA: 0,
      commonWords: 0,
      uniqueWordsA: 0,
      uniqueWordsB: 0,
    };
  }
  return {
    similarityPercent: r.jaccardPercent,
    matchingSentences: r.a.matchingSentences,
    totalSentencesA: r.a.sentences,
    commonWords: r.sharedWords.length,
    uniqueWordsA: r.a.distinctWords,
    uniqueWordsB: r.b.distinctWords,
  };
}
