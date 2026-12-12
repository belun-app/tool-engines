/**
 * Pattern matchers for the password strength estimator, after the zxcvbn model (Wheeler,
 * USENIX Security 2016): every substring that looks like something an attacker would try
 * early (a common password, a word, a name, a keyboard run, a sequence, a repeat, a date)
 * becomes a match with an estimate of how many guesses it takes. All guesses are kept as
 * log10, so long inputs never overflow.
 */

import { COMMON_PASSWORDS, ENGLISH_WORDS, NAMES, RUSSIAN_WORDS } from "./_password-dict.js";

export type MatchPattern =
  | "dictionary"
  | "spatial"
  | "sequence"
  | "repeat"
  | "date"
  | "year"
  | "wordlike"
  | "bruteforce";

export type DictionaryName = "passwords" | "english" | "names" | "russian";

export type KeyboardName = "qwerty" | "jcuken" | "keypad";

export interface Match {
  pattern: MatchPattern;
  /** First and last index of the token in the password (UTF-16 units, inclusive). */
  i: number;
  j: number;
  token: string;
  /** log10 of the number of guesses this match needs. */
  log10: number;
  dictionary?: DictionaryName;
  rank?: number;
  /** The dictionary word behind the token (Cyrillic for a translit or wrong-layout match). */
  word?: string;
  reversed?: boolean;
  l33t?: boolean;
  /** Russian word typed with the English keyboard layout ("ghbdtn" for «привет»). */
  layout?: boolean;
  /** Russian word written in Latin letters ("lyubov"). */
  translit?: boolean;
  /** Capitals only on the first letter, the last letter or all of them. */
  plainCaps?: boolean;
  keyboard?: KeyboardName;
  /** A separator (space, -, _, .) after the word that the match takes in. */
  separator?: string;
  /** For repeats: the repeated unit and how many times it occurs. */
  base?: string;
  repeatCount?: number;
}

const LOG2 = Math.log10(2);

// ---------------------------------------------------------------- dictionaries

const normalise = (s: string) => s.toLowerCase().replace(/ё/g, "е");

function ranked(list: string[]): Map<string, number> {
  const map = new Map<string, number>();
  list.forEach((w, idx) => {
    const key = normalise(w);
    if (!map.has(key)) map.set(key, idx + 1);
  });
  return map;
}

const BUILT_IN: [DictionaryName, Map<string, number>][] = [
  ["passwords", ranked(COMMON_PASSWORDS)],
  ["english", ranked(ENGLISH_WORDS)],
  ["names", ranked(NAMES)],
  ["russian", ranked(RUSSIAN_WORDS)],
];

/** How many distinct entries each built-in list has. */
export const DICTIONARY_SIZES: Record<DictionaryName, number> = {
  passwords: BUILT_IN[0][1].size,
  english: BUILT_IN[1][1].size,
  names: BUILT_IN[2][1].size,
  russian: BUILT_IN[3][1].size,
};

/** Set of the common passwords, normalised, for the whole-password check. */
export const COMMON_SET = BUILT_IN[0][1];

/**
 * A word-frequency list loaded at run time (the site's en.freq.txt / ru.freq.txt: one line
 * per frequency band, each band half as frequent as the one before). A word's rank is its
 * band's middle position in the list, since words inside a band are in alphabetical order.
 */
export interface WordList {
  readonly id: number;
  readonly lang: "en" | "ru";
  /** Words kept (letters only, three or more). */
  readonly size: number;
  readonly ranks: ReadonlyMap<string, number>;
}

let nextListId = 1;

export function parseWordList(lang: "en" | "ru", text: string): WordList {
  const letters = lang === "en" ? /^[a-z]{3,}$/ : /^[а-я]{3,}$/;
  const ranks = new Map<string, number>();
  let before = 0;
  for (const line of text.trimEnd().split("\n")) {
    const band = line.trim().split(" ").filter(Boolean);
    const rank = before + Math.ceil(band.length / 2);
    for (const w of band) {
      const key = normalise(w);
      if (letters.test(key) && !ranks.has(key)) ranks.set(key, rank);
    }
    before += band.length;
  }
  return { id: nextListId++, lang, size: ranks.size, ranks };
}

// Russian → Latin: the usual spelling and the variant table (passport / phonetic forms).
const TRANSLIT: Record<string, [string, string]> = {
  а: ["a", "a"],
  б: ["b", "b"],
  в: ["v", "v"],
  г: ["g", "g"],
  д: ["d", "d"],
  е: ["e", "e"],
  ж: ["zh", "j"],
  з: ["z", "z"],
  и: ["i", "i"],
  й: ["y", "i"],
  к: ["k", "k"],
  л: ["l", "l"],
  м: ["m", "m"],
  н: ["n", "n"],
  о: ["o", "o"],
  п: ["p", "p"],
  р: ["r", "r"],
  с: ["s", "s"],
  т: ["t", "t"],
  у: ["u", "u"],
  ф: ["f", "f"],
  х: ["h", "kh"],
  ц: ["c", "ts"],
  ч: ["ch", "ch"],
  ш: ["sh", "sh"],
  щ: ["sch", "shch"],
  ъ: ["", ""],
  ы: ["y", "i"],
  ь: ["", ""],
  э: ["e", "e"],
  ю: ["yu", "ju"],
  я: ["ya", "ja"],
};

interface Entry {
  dictionary: DictionaryName;
  rank: number;
  /** The dictionary word (Cyrillic for a translit spelling). */
  word: string;
  translit?: boolean;
}

/** Every list merged into one map, so each substring costs a single lookup. */
export interface Lexicon {
  all: Map<string, Entry[]>;
  /** Cyrillic Russian words only, for the wrong-layout check. */
  russian: Map<string, Entry[]>;
  maxWord: number;
  markov: Markov;
}

function addEntry(map: Map<string, Entry[]>, key: string, entry: Entry): void {
  const list = map.get(key);
  if (!list) {
    map.set(key, [entry]);
    return;
  }
  const same = list.find(
    (e) => e.dictionary === entry.dictionary && !e.translit === !entry.translit,
  );
  if (!same) list.push(entry);
  else if (entry.rank < same.rank) Object.assign(same, entry);
}

const lexicons = new Map<string, Lexicon>();

/** The merged lexicon of the built-in lists plus the loaded word lists (cached). */
export function lexiconFor(lists: readonly WordList[]): Lexicon {
  const key = lists.map((l) => l.id).join(",");
  const cached = lexicons.get(key);
  if (cached) return cached;

  const sources: [DictionaryName, ReadonlyMap<string, number>][] = [
    ...BUILT_IN,
    ...lists.map((l): [DictionaryName, ReadonlyMap<string, number>] => [
      l.lang === "en" ? "english" : "russian",
      l.ranks,
    ]),
  ];
  const all = new Map<string, Entry[]>();
  const russian = new Map<string, Entry[]>();
  const markov = new MarkovCounts();
  let maxWord = 0;
  for (const [dictionary, ranks] of sources) {
    for (const [word, rank] of ranks) {
      addEntry(all, word, { dictionary, rank, word });
      markov.add(word);
      maxWord = Math.max(maxWord, word.length);
      if (dictionary !== "russian") continue;
      addEntry(russian, word, { dictionary, rank, word });
      for (const variant of [0, 1] as const) {
        let latin = "";
        for (const ch of word) latin += TRANSLIT[ch]?.[variant] ?? ch;
        if (!/^[a-z]{3,}$/.test(latin)) continue;
        addEntry(all, latin, { dictionary, rank, word, translit: true });
        maxWord = Math.max(maxWord, latin.length);
      }
    }
  }
  const lexicon: Lexicon = { all, russian, maxWord, markov: markov.model() };
  // Keep the built-in lexicon and the latest loaded one; older sets are dropped.
  if (lexicons.size > 4) lexicons.clear();
  lexicons.set(key, lexicon);
  return lexicon;
}

// ---------------------------------------------------------------- letter statistics

const LATIN = "abcdefghijklmnopqrstuvwxyz";
const CYRILLIC = "абвгдежзийклмнопрстуфхцчшщъыьэюя"; // ё folded into е

/**
 * A second-order Markov model of letters in words (each letter given the two before it,
 * backing off to the one before), per alphabet, trained on every word list the checker has.
 * Markov-model crackers (John the Ripper's --markov, OMEN) generate candidates in order of
 * this probability, so a word-like string that is on no list is still reached after about
 * 1 / P guesses, far sooner than by brute force. Costs are kept as −log10 P.
 */
interface AlphabetModel {
  size: number;
  /** First code unit of the alphabet; letters are contiguous (а…я, a…z). */
  base: number;
  start: Float64Array;
  pair: Float64Array;
  /** NaN where the two-letter context was never seen (then the pair cost is used). */
  triple: Float64Array;
}

interface Markov {
  latin: AlphabetModel;
  cyrillic: AlphabetModel;
}

/** Smoothing weights: an unseen pair or triple is unlikely, not impossible. */
const PAIR_ALPHA = 0.5;
const TRIPLE_BACKOFF = 2;

class AlphabetCounts {
  readonly start: Uint32Array;
  readonly pair: Uint32Array;
  readonly triple: Uint32Array;

  constructor(
    readonly size: number,
    readonly base: number,
  ) {
    this.start = new Uint32Array(size);
    this.pair = new Uint32Array(size * size);
    this.triple = new Uint32Array(size * size * size);
  }

  /** Counts the word if every letter belongs to this alphabet. */
  add(word: string): boolean {
    const idx: number[] = [];
    for (let k = 0; k < word.length; k++) {
      const c = word.charCodeAt(k) - this.base;
      if (c < 0 || c >= this.size) return false;
      idx.push(c);
    }
    const n = this.size;
    this.start[idx[0]]++;
    for (let k = 1; k < idx.length; k++) {
      this.pair[idx[k - 1] * n + idx[k]]++;
      if (k >= 2) this.triple[(idx[k - 2] * n + idx[k - 1]) * n + idx[k]]++;
    }
    return true;
  }

  model(): AlphabetModel {
    const n = this.size;
    const start = new Float64Array(n);
    const pair = new Float64Array(n * n);
    const triple = new Float64Array(n * n * n).fill(Number.NaN);
    let starts = 0;
    for (const v of this.start) starts += v;
    for (let a = 0; a < n; a++) {
      start[a] = -Math.log10((this.start[a] + PAIR_ALPHA) / (starts + PAIR_ALPHA * n));
      let from = 0;
      for (let b = 0; b < n; b++) from += this.pair[a * n + b];
      for (let b = 0; b < n; b++) {
        pair[a * n + b] = -Math.log10(
          (this.pair[a * n + b] + PAIR_ALPHA) / (from + PAIR_ALPHA * n),
        );
      }
    }
    // P(c | ab) = (count(abc) + k · P(c | b)) / (count(ab·) + k), for contexts seen in a word.
    for (let ab = 0; ab < n * n; ab++) {
      let ctx = 0;
      for (let c = 0; c < n; c++) ctx += this.triple[ab * n + c];
      if (ctx === 0) continue;
      const b = ab % n;
      for (let c = 0; c < n; c++) {
        const back = 10 ** -pair[b * n + c];
        triple[ab * n + c] = -Math.log10(
          (this.triple[ab * n + c] + TRIPLE_BACKOFF * back) / (ctx + TRIPLE_BACKOFF),
        );
      }
    }
    return { size: n, base: this.base, start, pair, triple };
  }
}

class MarkovCounts {
  private latin = new AlphabetCounts(26, "a".charCodeAt(0));
  private cyrillic = new AlphabetCounts(32, "а".charCodeAt(0));

  add(word: string): void {
    if (!this.latin.add(word)) this.cyrillic.add(word);
  }

  model(): Markov {
    return { latin: this.latin.model(), cyrillic: this.cyrillic.model() };
  }
}

// Russian ЙЦУКЕН on the keys of the US QWERTY layout.
const EN_KEYS = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const RU_KEYS = "ёйцукенгшщзхъфывапролджэячсмитьбю";
const LAYOUT_MAP = new Map<string, string>();
for (let k = 0; k < EN_KEYS.length; k++) LAYOUT_MAP.set(EN_KEYS[k], RU_KEYS[k]);

// Look-alike substitutions: the symbol a word's letter is often swapped for.
const L33T: Record<string, string[]> = {
  a: ["4", "@"],
  b: ["8"],
  c: ["(", "{", "[", "<"],
  e: ["3"],
  g: ["6", "9"],
  i: ["1", "!", "|"],
  l: ["1", "|", "7"],
  o: ["0"],
  s: ["$", "5"],
  t: ["+", "7"],
  x: ["%"],
  z: ["2"],
};
const L33T_REVERSE = new Map<string, string[]>();
for (const [letter, subs] of Object.entries(L33T)) {
  for (const sub of subs) L33T_REVERSE.set(sub, [...(L33T_REVERSE.get(sub) ?? []), letter]);
}

function binomLog10(n: number, k: number): number {
  if (k < 0 || k > n) return Number.NEGATIVE_INFINITY;
  let r = 0;
  for (let d = 1; d <= k; d++) r += Math.log10(n - k + d) - Math.log10(d);
  return r;
}

function log10Sum(values: number[]): number {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return 0;
  const max = Math.max(...finite);
  return max + Math.log10(finite.reduce((s, v) => s + 10 ** (v - max), 0));
}

/** Extra guesses for capitals: none, first/last/all, or any mix (zxcvbn). */
function caseVariationsLog10(token: string): { log10: number; plain: boolean } {
  const upper = [...token].filter((c) => /\p{Lu}/u.test(c)).length;
  const lower = [...token].filter((c) => /\p{Ll}/u.test(c)).length;
  if (upper === 0) return { log10: 0, plain: false };
  if (lower === 0 || /^\p{Lu}[^\p{Lu}]+$/u.test(token) || /^[^\p{Lu}]+\p{Lu}$/u.test(token)) {
    return { log10: LOG2, plain: true };
  }
  const terms: number[] = [];
  for (let k = 1; k <= Math.min(upper, lower); k++) terms.push(binomLog10(upper + lower, k));
  return { log10: log10Sum(terms), plain: false };
}

/** Extra guesses for look-alike substitutions inside the token (zxcvbn). */
function l33tVariationsLog10(token: string, subs: Map<string, string>): number {
  let total = 0;
  const lower = token.toLowerCase();
  for (const [sub, letter] of subs) {
    const s = [...lower].filter((c) => c === sub).length;
    if (s === 0) continue;
    const u = [...lower].filter((c) => c === letter).length;
    if (u === 0) {
      total += LOG2;
      continue;
    }
    const terms: number[] = [];
    for (let k = 1; k <= Math.min(s, u); k++) terms.push(binomLog10(s + u, k));
    total += log10Sum(terms);
  }
  return total;
}

/** The password with look-alike symbols read as letters, one text per reading (at most 32). */
function l33tTranslations(lower: string): { combo: Map<string, string>; translated: string }[] {
  const present = [...new Set(lower)].filter((c) => L33T_REVERSE.has(c));
  if (present.length === 0) return [];
  let combos: Map<string, string>[] = [new Map()];
  for (const sub of present) {
    const next: Map<string, string>[] = [];
    for (const combo of combos) {
      for (const letter of L33T_REVERSE.get(sub) ?? []) {
        next.push(new Map([...combo, [sub, letter]]));
      }
    }
    combos = next.slice(0, 32);
  }
  return combos.map((combo) => {
    let translated = "";
    for (const ch of lower) translated += combo.get(ch) ?? ch;
    return { combo, translated };
  });
}

interface DictHit {
  i: number;
  j: number;
  dictionary: DictionaryName;
  rank: number;
  word: string;
  translit?: boolean;
}

/** All dictionary words (and Russian translit spellings) inside `text`. */
function lookup(text: string, map: Map<string, Entry[]>, maxWord: number): DictHit[] {
  const hits: DictHit[] = [];
  const n = text.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < Math.min(n, i + maxWord); j++) {
      const entries = map.get(text.slice(i, j + 1));
      if (entries) for (const e of entries) hits.push({ i, j, ...e });
    }
  }
  return hits;
}

function dictionaryMatch(password: string, hit: DictHit, extraLog10: number): Match {
  const token = password.slice(hit.i, hit.j + 1);
  const caps = caseVariationsLog10(token);
  return {
    pattern: "dictionary",
    i: hit.i,
    j: hit.j,
    token,
    log10: Math.log10(hit.rank) + caps.log10 + extraLog10 + (hit.translit ? LOG2 : 0),
    dictionary: hit.dictionary,
    rank: hit.rank,
    word: hit.word,
    translit: hit.translit,
    plainCaps: caps.plain,
  };
}

export function dictionaryMatches(password: string, lexicon: Lexicon): Match[] {
  const lower = normalise(password);
  const n = password.length;
  const out: Match[] = [];
  const { all, russian, maxWord } = lexicon;

  for (const hit of lookup(lower, all, maxWord)) out.push(dictionaryMatch(password, hit, 0));

  // Reversed words ("drowssap").
  const reversed = [...lower].reverse().join("");
  if (reversed.length === lower.length) {
    for (const hit of lookup(reversed, all, maxWord)) {
      const i = n - 1 - hit.j;
      const j = n - 1 - hit.i;
      if (j - i < 3 || lower.slice(i, j + 1) === hit.word) continue; // short, or a palindrome
      out.push({ ...dictionaryMatch(password, { ...hit, i, j }, LOG2), reversed: true });
    }
  }

  // Russian words typed on the English layout ("ghbdtn" → «привет»).
  let mapped = "";
  for (const ch of lower) mapped += LAYOUT_MAP.get(ch) ?? ch;
  if (mapped !== lower) {
    for (const hit of lookup(normalise(mapped), russian, maxWord)) {
      const token = password.slice(hit.i, hit.j + 1);
      if (/[а-яё]/i.test(token) || !/[a-z]/i.test(token)) continue;
      out.push({ ...dictionaryMatch(password, hit, LOG2), layout: true });
    }
  }

  // Look-alike substitutions ("p@ssw0rd"). Each ambiguous symbol is tried as each letter.
  for (const { combo, translated } of l33tTranslations(lower)) {
    for (const hit of lookup(translated, all, maxWord)) {
      const tokenLower = lower.slice(hit.i, hit.j + 1);
      const used = new Map([...combo].filter(([sub]) => tokenLower.includes(sub)));
      if (used.size === 0) continue;
      // "w!7" is not "wit": a look-alike word needs four characters, at most half swapped.
      const swapped = [...tokenLower].filter((ch) => used.has(ch)).length;
      if (tokenLower.length < 4 || swapped * 2 > tokenLower.length) continue;
      out.push({
        ...dictionaryMatch(password, hit, l33tVariationsLog10(tokenLower, used)),
        l33t: true,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- word-like runs

/**
 * Runs of four or more letters of one alphabet, priced by the letter model instead of brute
 * force: a word that is on no list ("Dinosaur", «санктпетербург») is still generated early by
 * a Markov cracker. A random run such as "xqzk" is unlikely under the model, so it keeps the
 * brute-force price (the match is only offered when it is cheaper).
 */
export function wordlikeMatches(password: string, lexicon: Lexicon): Match[] {
  const out: Match[] = [];
  const lower = normalise(password);
  const ctx = wordlikeContext(password);
  wordlikeIn(ctx, lower, null, lexicon.markov, out);
  // The same through look-alike swaps ("Tr0ub4dor"), when the swaps are a minority.
  for (const { combo, translated } of l33tTranslations(lower)) {
    wordlikeIn(ctx, translated, combo, lexicon.markov, out);
  }
  return out;
}

/** Prefix counts over the password, so each candidate run is priced in O(1). */
interface WordlikeContext {
  password: string;
  lower: string;
  upper: Int32Array;
  lowerCase: Int32Array;
  /** Per character class of poolSize(): how many of the first k characters are in it. */
  classes: Int32Array[];
  /** Per character (lowercase): how many of the first k characters are that character. */
  chars: Map<string, Int32Array>;
}

const POOL_CLASSES: [RegExp, number][] = [
  [/[a-z]/, 26],
  [/[A-Z]/, 26],
  [/[0-9]/, 10],
  [/[а-яё]/, 33],
  [/[А-ЯЁ]/, 33],
  [/[^a-zA-Z0-9а-яёА-ЯЁ]/, 33],
];

function prefix(n: number, test: (k: number) => boolean): Int32Array {
  const out = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) out[k + 1] = out[k] + (test(k) ? 1 : 0);
  return out;
}

function wordlikeContext(password: string): WordlikeContext {
  const n = password.length;
  const lower = normalise(password);
  const chars = new Map<string, Int32Array>();
  for (const ch of new Set(lower))
    chars.set(
      ch,
      prefix(n, (k) => lower[k] === ch),
    );
  return {
    password,
    lower,
    upper: prefix(n, (k) => /\p{Lu}/u.test(password[k])),
    lowerCase: prefix(n, (k) => /\p{Ll}/u.test(password[k])),
    classes: POOL_CLASSES.map(([re]) => prefix(n, (k) => re.test(password[k]))),
    chars,
  };
}

const binomSums = new Map<number, number>();
/** log10 of Σ C(a + b, k) for k = 1 … min(a, b) (zxcvbn's case and l33t variations). */
function binomSumLog10(a: number, b: number): number {
  const key = a * 1000 + b;
  let v = binomSums.get(key);
  if (v === undefined) {
    const terms: number[] = [];
    for (let k = 1; k <= Math.min(a, b); k++) terms.push(binomLog10(a + b, k));
    v = log10Sum(terms);
    binomSums.set(key, v);
  }
  return v;
}

function wordlikeIn(
  ctx: WordlikeContext,
  text: string,
  combo: Map<string, string> | null,
  markov: Markov,
  out: Match[],
): void {
  const n = text.length;
  const count = (arr: Int32Array, i: number, j: number) => arr[j + 1] - arr[i];
  let start = 0;
  while (start < n) {
    const first = text.charCodeAt(start);
    const model = [markov.latin, markov.cyrillic].find(
      (m) => first >= m.base && first < m.base + m.size,
    );
    if (!model) {
      start++;
      continue;
    }
    const { size, base } = model;
    let end = start;
    while (end + 1 < n) {
      const c = text.charCodeAt(end + 1) - base;
      if (c < 0 || c >= size) break;
      end++;
    }
    if (end - start >= 3) {
      const idx = (k: number) => text.charCodeAt(k) - base;
      // cost(i..j) = start(i) + pair(i, i+1) + Σ triple(k−2..k) for k = i+2..j.
      const tri = new Float64Array(end - start + 2);
      for (let k = start; k <= end; k++) {
        let t = 0;
        if (k - start >= 2) {
          const ab = idx(k - 2) * size + idx(k - 1);
          t = model.triple[ab * size + idx(k)];
          if (Number.isNaN(t)) t = model.pair[idx(k - 1) * size + idx(k)];
        }
        tri[k - start + 1] = tri[k - start] + t;
      }
      const at = (k: number) => tri[k - start + 1];
      for (let i = start; i <= end - 3; i++) {
        const head = model.start[idx(i)] + model.pair[idx(i) * size + idx(i + 1)];
        for (let j = i + 3; j <= end; j++) {
          const len = j - i + 1;
          const upper = count(ctx.upper, i, j);
          const lowerCase = count(ctx.lowerCase, i, j);
          // Capitals: none, first or last only, all of them, or any mix (zxcvbn).
          let caps = 0;
          let plain = false;
          if (upper > 0) {
            const edge =
              upper === 1 && (count(ctx.upper, i, i) === 1 || count(ctx.upper, j, j) === 1);
            plain = lowerCase === 0 || edge;
            caps = plain ? LOG2 : binomSumLog10(upper, lowerCase);
          }
          let extra = caps;
          if (combo) {
            if (!plain && upper > 0) continue;
            let swapped = 0;
            let l33t = 0;
            for (const [sub, letter] of combo) {
              const s = count(ctx.chars.get(sub) as Int32Array, i, j);
              if (s === 0) continue;
              swapped += s;
              const u = ctx.chars.has(letter)
                ? count(ctx.chars.get(letter) as Int32Array, i, j)
                : 0;
              l33t += u === 0 ? LOG2 : binomSumLog10(s, u);
            }
            if (swapped === 0 || swapped * 3 > len) continue;
            extra += l33t;
          }
          let pool = 0;
          POOL_CLASSES.forEach(([, size], c) => {
            if (count(ctx.classes[c], i, j) > 0) pool += size;
          });
          const log10 = head + at(j) - at(i + 1) + extra;
          if (log10 >= len * Math.log10(Math.max(pool, 1))) continue;
          out.push({
            pattern: "wordlike",
            i,
            j,
            token: ctx.password.slice(i, j + 1),
            log10,
            plainCaps: plain,
            ...(combo ? { l33t: true } : {}),
          });
        }
      }
    }
    start = end + 1;
  }
}

// ---------------------------------------------------------------- keyboards

interface Keyboard {
  name: KeyboardName;
  /** char → key index and whether Shift is needed */
  keys: Map<string, [number, boolean]>;
  neighbours: Set<number>[];
  startLog10: number;
  degree: number;
}

function buildKeyboard(
  name: KeyboardName,
  rows: string[],
  offsets: number[],
  slanted: boolean,
): Keyboard {
  const keys = new Map<string, [number, boolean]>();
  const pos: [number, number][] = [];
  rows.forEach((row, r) => {
    row.split(" ").forEach((key, c) => {
      const idx = pos.length;
      pos.push([r, c + offsets[r]]);
      const [plain, shifted] = [...key];
      keys.set(plain, [idx, false]);
      if (shifted && !keys.has(shifted)) keys.set(shifted, [idx, true]);
    });
  });
  const neighbours = pos.map(([r, x], a) => {
    const set = new Set<number>();
    pos.forEach(([r2, x2], b) => {
      if (a === b) return;
      const dx = Math.abs(x - x2);
      if (r === r2 && dx === 1) set.add(b);
      if (Math.abs(r - r2) === 1 && dx <= (slanted ? 0.75 : 1)) set.add(b);
    });
    return set;
  });
  const degree = neighbours.reduce((s, n) => s + n.size, 0) / neighbours.length;
  return { name, keys, neighbours, startLog10: Math.log10(pos.length), degree };
}

const KEYBOARDS: Keyboard[] = [
  buildKeyboard(
    "qwerty",
    [
      "`~ 1! 2@ 3# 4$ 5% 6^ 7& 8* 9( 0) -_ =+",
      "qQ wW eE rR tT yY uU iI oO pP [{ ]} \\|",
      "aA sS dD fF gG hH jJ kK lL ;: '\"",
      "zZ xX cC vV bB nN mM ,< .> /?",
    ],
    [0, 1.5, 1.75, 2.25],
    true,
  ),
  buildKeyboard(
    "jcuken",
    [
      'ёЁ 1! 2" 3№ 4; 5% 6: 7? 8* 9( 0) -_ =+',
      "йЙ цЦ уУ кК еЕ нН гГ шШ щЩ зЗ хХ ъЪ \\/",
      "фФ ыЫ вВ аА пП рР оО лЛ дД жЖ эЭ",
      "яЯ чЧ сС мМ иИ тТ ьЬ бБ юЮ .,",
    ],
    [0, 1.5, 1.75, 2.25],
    true,
  ),
  buildKeyboard("keypad", ["7 8 9", "4 5 6", "1 2 3", "0"], [0, 0, 0, 0], false),
];

function spatialLog10(kb: Keyboard, length: number, turns: number, shifted: number): number {
  const terms: number[] = [];
  for (let i = 2; i <= length; i++) {
    for (let j = 1; j <= Math.min(turns, i - 1); j++) {
      terms.push(binomLog10(i - 1, j - 1) + kb.startLog10 + j * Math.log10(kb.degree));
    }
  }
  let total = log10Sum(terms);
  const unshifted = length - shifted;
  if (shifted > 0) {
    if (unshifted === 0) total += LOG2;
    else {
      const t: number[] = [];
      for (let k = 1; k <= Math.min(shifted, unshifted); k++) t.push(binomLog10(length, k));
      total += log10Sum(t);
    }
  }
  return total;
}

export function spatialMatches(password: string): Match[] {
  const out: Match[] = [];
  const chars = [...password];
  if (chars.length !== password.length) return out; // astral characters: no keyboard runs
  for (const kb of KEYBOARDS) {
    let i = 0;
    while (i < password.length - 2) {
      let j = i;
      let turns = 0;
      let lastDir = "";
      let shifted = kb.keys.get(password[i])?.[1] ? 1 : 0;
      while (j + 1 < password.length) {
        const a = kb.keys.get(password[j]);
        const b = kb.keys.get(password[j + 1]);
        if (!a || !b || !kb.neighbours[a[0]].has(b[0])) break;
        // The key-index step stands for the direction: same step, same line on the board.
        const step = String(b[0] - a[0]);
        if (step !== lastDir) turns++;
        lastDir = step;
        if (b[1]) shifted++;
        j++;
      }
      const length = j - i + 1;
      // Three neighbouring keys alone ("qwe") count only as the whole password: inside a
      // longer one they turn up in ordinary words (оль in «несколько», авс in «здравствуйте»).
      if (length >= 4 || (length === 3 && i === 0 && j === password.length - 1)) {
        out.push({
          pattern: "spatial",
          i,
          j,
          token: password.slice(i, j + 1),
          log10: spatialLog10(kb, length, turns, shifted),
          keyboard: kb.name,
        });
        i = j + 1;
      } else i++;
    }
  }
  return out;
}

// ---------------------------------------------------------------- sequences

const SEQ_CLASSES = [/^[a-z]+$/, /^[A-Z]+$/, /^[0-9]+$/, /^[а-я]+$/, /^[А-Я]+$/];

export function sequenceMatches(password: string): Match[] {
  const out: Match[] = [];
  const n = password.length;
  const push = (i: number, j: number, delta: number) => {
    if (j - i < 2 || delta === 0 || Math.abs(delta) > 2) return;
    const token = password.slice(i, j + 1);
    if (!SEQ_CLASSES.some((re) => re.test(token))) return;
    // Letters only in alphabet order (abc, cba); digits also by two (13579, 2468).
    if (Math.abs(delta) === 2 && !/^\d+$/.test(token)) return;
    const first = token[0];
    let base: number;
    if ("aAzZ019аАяЯ".includes(first)) base = 4;
    else if (/\d/.test(first)) base = 10;
    else if (/[а-яА-Я]/.test(first)) base = 33;
    else base = 26;
    if (delta < 0) base *= 2;
    out.push({ pattern: "sequence", i, j, token, log10: Math.log10(base * token.length) });
  };
  if (n < 3) return out;
  let i = 0;
  let last: number | null = null;
  for (let k = 1; k < n; k++) {
    const delta = password.charCodeAt(k) - password.charCodeAt(k - 1);
    if (last === null) last = delta;
    if (delta === last) continue;
    push(i, k - 1, last);
    i = k - 1;
    last = delta;
  }
  push(i, n - 1, last ?? 0);
  return out;
}

// ---------------------------------------------------------------- repeats

export function repeatMatches(password: string, baseLog10: (base: string) => number): Match[] {
  const out: Match[] = [];
  const greedy = /(.+)\1+/gsu;
  const lazy = /(.+?)\1+/gsu;
  const anchored = /^(.+?)\1+$/su;
  let last = 0;
  while (last < password.length) {
    greedy.lastIndex = last;
    lazy.lastIndex = last;
    const g = greedy.exec(password);
    const l = lazy.exec(password);
    if (!g || !l) break;
    let match: RegExpExecArray;
    let base: string;
    if (g[0].length > l[0].length) {
      match = g;
      base = anchored.exec(g[0])?.[1] ?? g[1];
    } else {
      match = l;
      base = l[1];
    }
    const i = match.index;
    const j = i + match[0].length - 1;
    const repeatCount = match[0].length / base.length;
    out.push({
      pattern: "repeat",
      i,
      j,
      token: match[0],
      log10: baseLog10(base) + Math.log10(repeatCount),
      base,
      repeatCount,
    });
    last = j + 1;
  }
  return out;
}

// ---------------------------------------------------------------- dates

const MIN_YEAR_SPACE = 20;
const DATE_SPLITS: Record<number, [number, number][]> = {
  4: [
    [1, 2],
    [2, 3],
  ],
  5: [
    [1, 3],
    [2, 3],
  ],
  6: [
    [1, 2],
    [2, 4],
    [4, 5],
  ],
  7: [
    [1, 3],
    [2, 3],
    [4, 5],
    [4, 6],
  ],
  8: [
    [2, 4],
    [4, 6],
  ],
};

function dayMonth(a: number, b: number): boolean {
  return (a >= 1 && a <= 31 && b >= 1 && b <= 12) || (b >= 1 && b <= 31 && a >= 1 && a <= 12);
}

/** The year of a day-month-year triple in any order, or null if it is not a date. */
function dateYear(ints: number[]): number | null {
  if (ints[1] > 31 || ints[1] <= 0) return null;
  let over12 = 0;
  let over31 = 0;
  let under1 = 0;
  for (const v of ints) {
    if ((v > 99 && v < 1000) || v > 2050) return null;
    if (v > 31) over31++;
    if (v > 12) over12++;
    if (v <= 0) under1++;
  }
  if (over31 >= 2 || over12 === 3 || under1 >= 2) return null;
  const splits: [number, number, number][] = [
    [ints[2], ints[0], ints[1]],
    [ints[0], ints[1], ints[2]],
  ];
  for (const [y, a, b] of splits) {
    if (y >= 1000 && y <= 2050) return dayMonth(a, b) ? y : null;
  }
  for (const [y, a, b] of splits) {
    if (dayMonth(a, b)) return y > 50 ? 1900 + y : 2000 + y;
  }
  return null;
}

export function dateMatches(password: string, referenceYear: number): Match[] {
  const out: Match[] = [];
  const n = password.length;
  const yearLog10 = (y: number) =>
    Math.log10(Math.max(Math.abs(y - referenceYear), MIN_YEAR_SPACE));

  for (let i = 0; i <= n - 4; i++) {
    const t = password.slice(i, i + 4);
    if (/^(19|20)\d\d$/.test(t)) {
      out.push({ pattern: "year", i, j: i + 3, token: t, log10: yearLog10(Number(t)) });
    }
  }

  // Digits only: 4–8 digits split into day, month and year.
  for (let i = 0; i <= n - 4; i++) {
    for (let j = i + 3; j <= Math.min(n - 1, i + 7); j++) {
      const t = password.slice(i, j + 1);
      if (!/^\d+$/.test(t)) break;
      let best: number | null = null;
      for (const [k, l] of DATE_SPLITS[t.length] ?? []) {
        const y = dateYear([Number(t.slice(0, k)), Number(t.slice(k, l)), Number(t.slice(l))]);
        if (
          y !== null &&
          (best === null || Math.abs(y - referenceYear) < Math.abs(best - referenceYear))
        )
          best = y;
      }
      if (best !== null) {
        out.push({ pattern: "date", i, j, token: t, log10: yearLog10(best) + Math.log10(365) });
      }
    }
  }

  // With separators: 1.1.90, 01/01/1990, 1990-01-01.
  const sep = /^(\d{1,4})([\s/\\_.-])(\d{1,2})\2(\d{1,4})$/;
  for (let i = 0; i <= n - 6; i++) {
    for (let j = i + 5; j <= Math.min(n - 1, i + 9); j++) {
      const t = password.slice(i, j + 1);
      const m = sep.exec(t);
      if (!m) continue;
      const y = dateYear([Number(m[1]), Number(m[3]), Number(m[4])]);
      if (y !== null) {
        out.push({
          pattern: "date",
          i,
          j,
          token: t,
          log10: yearLog10(y) + Math.log10(365 * 4),
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- brute force

/** Size of the alphabet an attacker must cover for this piece of the password. */
export function poolSize(segment: string): number {
  let pool = 0;
  if (/[a-z]/.test(segment)) pool += 26;
  if (/[A-Z]/.test(segment)) pool += 26;
  if (/[0-9]/.test(segment)) pool += 10;
  if (/[а-яё]/.test(segment)) pool += 33;
  if (/[А-ЯЁ]/.test(segment)) pool += 33;
  if (/[^a-zA-Z0-9а-яёА-ЯЁ]/.test(segment)) pool += 33;
  return Math.max(pool, 1);
}
