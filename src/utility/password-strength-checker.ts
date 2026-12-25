/**
 * Estimates how many guesses a password takes to crack, the way cracking tools actually
 * work: common passwords and words first (with capitals, look-alike symbols, reversals,
 * Russian words in translit or typed on the English layout), then keyboard runs,
 * sequences, repeats and dates; letters that read like a word but are on no list are priced
 * by letter statistics (a Markov cracker), and brute force covers only what is left. The
 * cheapest way to cover the whole password wins (zxcvbn's model, Wheeler 2016). From the
 * guesses it derives the bits, a 0–4 score, the crack time at 10 billion guesses a second,
 * and advice. Word-frequency lists (parseWordList) can be passed in to extend the built-in
 * lists.
 */

import {
  COMMON_SET,
  type Lexicon,
  type Match,
  type WordList,
  dateMatches,
  dictionaryMatches,
  lexiconFor,
  poolSize,
  repeatMatches,
  sequenceMatches,
  spatialMatches,
  wordlikeMatches,
} from "./_password-match.js";

export type { Match, WordList } from "./_password-match.js";
export { DICTIONARY_SIZES, parseWordList } from "./_password-match.js";

export type PasswordScore = 0 | 1 | 2 | 3 | 4;

export type PasswordLabel = "very-weak" | "weak" | "fair" | "strong" | "very-strong";

export type CrackTimeUnit =
  | "instant"
  | "second"
  | "minute"
  | "hour"
  | "day"
  | "month"
  | "year"
  | "century";

export type FeedbackCode =
  | "common"
  | "word"
  | "name"
  | "wordlike"
  | "layout"
  | "reversed"
  | "l33t"
  | "capital"
  | "keyboard"
  | "sequence"
  | "repeats"
  | "date"
  | "add-length"
  | "add-words"
  | "excellent";

export interface PasswordFeedback {
  code: FeedbackCode;
  /** The pieces of the password the advice is about, in order. */
  tokens: string[];
  /** For "layout": the Russian word behind each token. */
  words?: string[];
}

export interface CrackTime {
  value: number;
  unit: CrackTimeUnit;
}

export interface PasswordStrengthResult {
  /** Length in characters (code points). */
  length: number;
  /** log10 of the estimated number of guesses. */
  guessesLog10: number;
  /** log2 of the estimated number of guesses, rounded; the score is taken from this number. */
  entropyBits: number;
  score: PasswordScore;
  label: PasswordLabel;
  /** Seconds for an offline attacker at 10 billion guesses a second (Infinity if huge). */
  crackTimeSeconds: number;
  crackTime: CrackTime;
  /** The crack time under each of the four attacks of ATTACKS, in that order. */
  attacks: AttackTime[];
  /** The cheapest split of the password into patterns. */
  sequence: Match[];
  feedback: PasswordFeedback[];
  /** True when only the first MAX_ANALYSED characters were analysed (a lower bound). */
  truncated: boolean;
}

export const GUESSES_PER_SECOND = 1e10;

export type AttackId = "online-throttled" | "online" | "offline-slow" | "offline-fast";

/**
 * zxcvbn's four attack speeds (Wheeler 2016, crack_times_seconds): a login form that locks
 * after a few tries (100 guesses an hour), one with no limit (10 a second), a stolen database
 * of slow hashes such as bcrypt (10 000 a second) and of fast ones such as MD5 or SHA-1
 * (10 billion a second, the speed used for the score's crack time).
 */
export const ATTACKS: readonly { id: AttackId; guessesPerSecond: number }[] = [
  { id: "online-throttled", guessesPerSecond: 100 / 3600 },
  { id: "online", guessesPerSecond: 10 },
  { id: "offline-slow", guessesPerSecond: 1e4 },
  { id: "offline-fast", guessesPerSecond: GUESSES_PER_SECOND },
];

export interface AttackTime {
  id: AttackId;
  guessesPerSecond: number;
  /** Seconds to try the estimated number of guesses at this speed (Infinity if huge). */
  seconds: number;
  crackTime: CrackTime;
}
/** Score boundaries in bits: below 30 very weak, below 45 weak, 60 fair, 80 strong. */
export const SCORE_BITS = [30, 45, 60, 80] as const;
/** Longer inputs are analysed on their first part only. */
export const MAX_ANALYSED = 64;

const SECONDS_PER_YEAR = 31_557_600;
const LOG10_2 = Math.log10(2);
/** zxcvbn's penalty per extra piece: each extra pattern costs at least 10 000 guesses. */
const LOG10_MIN_GUESSES_PER_PIECE = 4;
/** Separators people put between words; one after a word is taken into that word's match. */
const SEPARATORS = " -_.";

function log10Add(a: number, b: number): number {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return hi + Math.log10(1 + 10 ** (lo - hi));
}

const LOG10_FACTORIAL = [0];
for (let k = 1; k <= MAX_ANALYSED; k++)
  LOG10_FACTORIAL.push(LOG10_FACTORIAL[k - 1] + Math.log10(k));

interface Analysis {
  log10: number;
  sequence: Match[];
}

function bruteforce(password: string, i: number, j: number, wholeLength: number): Match {
  const token = password.slice(i, j + 1);
  let log10 = token.length * Math.log10(poolSize(token));
  if (token.length < wholeLength) log10 = Math.max(log10, Math.log10(token.length === 1 ? 11 : 51));
  return { pattern: "bruteforce", i, j, token, log10 };
}

/** The cheapest sequence of matches covering the whole password (zxcvbn's search). */
/**
 * "correct horse battery staple": a single separator between words is one more choice for
 * the whole phrase (×2), not a separate piece with its own 10 000-guess floor.
 */
function withSeparators(password: string, words: Match[]): Match[] {
  const out: Match[] = [];
  for (const m of words) {
    const sep = password[m.j + 1];
    if (sep === undefined || !SEPARATORS.includes(sep)) continue;
    if (!/\p{L}/u.test(password[m.j + 2] ?? "")) continue;
    out.push({ ...m, j: m.j + 1, token: m.token + sep, log10: m.log10 + LOG10_2, separator: sep });
  }
  return out;
}

function mostGuessable(
  password: string,
  referenceYear: number,
  lexicon: Lexicon,
  depth: number,
): Analysis {
  const n = password.length;
  if (n === 0) return { log10: 0, sequence: [] };

  const words = [...dictionaryMatches(password, lexicon), ...wordlikeMatches(password, lexicon)];
  const matches: Match[] = [
    ...words,
    ...withSeparators(password, words),
    ...spatialMatches(password),
    ...sequenceMatches(password),
    ...dateMatches(password, referenceYear),
    ...(depth < 2
      ? repeatMatches(
          password,
          (base) => mostGuessable(base, referenceYear, lexicon, depth + 1).log10,
        )
      : []),
  ];
  // A piece shorter than the whole password costs at least 10 (one char) or 50 guesses.
  for (const m of matches) {
    if (m.j - m.i + 1 < n) m.log10 = Math.max(m.log10, Math.log10(m.token.length === 1 ? 10 : 50));
  }

  const byEnd: Match[][] = Array.from({ length: n }, () => []);
  for (const m of matches) byEnd[m.j].push(m);

  // For every end position k and piece count l: the best last match, log10 of the product
  // of the pieces' guesses, and log10 of the total (l! × product + 10000^(l−1)).
  const best: Map<number, Match>[] = Array.from({ length: n }, () => new Map());
  const pi: Map<number, number>[] = Array.from({ length: n }, () => new Map());
  const g: Map<number, number>[] = Array.from({ length: n }, () => new Map());

  const update = (m: Match, l: number) => {
    const k = m.j;
    let p = m.log10;
    if (l > 1) p += pi[m.i - 1].get(l - 1) ?? 0;
    const total = log10Add(LOG10_FACTORIAL[l] + p, (l - 1) * LOG10_MIN_GUESSES_PER_PIECE);
    for (const [otherL, otherG] of g[k]) {
      if (otherL <= l && otherG <= total) return;
    }
    best[k].set(l, m);
    pi[k].set(l, p);
    g[k].set(l, total);
  };

  for (let k = 0; k < n; k++) {
    for (const m of byEnd[k]) {
      if (m.i > 0) {
        // best[m.i − 1] is never written while k > m.i − 1, so it can be iterated in place.
        for (const l of best[m.i - 1].keys()) update(m, l + 1);
      } else update(m, 1);
    }
    update(bruteforce(password, 0, k, n), 1);
    for (let i = 1; i <= k; i++) {
      const bf = bruteforce(password, i, k, n);
      for (const [l, last] of best[i - 1]) {
        if (last.pattern === "bruteforce") continue;
        update(bf, l + 1);
      }
    }
  }

  let bestL = 0;
  let bestG = Number.POSITIVE_INFINITY;
  for (const [l, total] of g[n - 1]) {
    if (total < bestG) {
      bestG = total;
      bestL = l;
    }
  }
  const sequence: Match[] = [];
  let k = n - 1;
  let l = bestL;
  while (k >= 0 && l > 0) {
    const m = best[k].get(l);
    if (!m) break;
    sequence.unshift(m);
    k = m.i - 1;
    l--;
  }
  return { log10: bestG, sequence };
}

function bucketCrackTime(seconds: number): CrackTime {
  if (seconds < 1) return { value: 0, unit: "instant" };
  if (seconds >= SECONDS_PER_YEAR * 100) return { value: 0, unit: "century" };
  const units: [number, CrackTimeUnit][] = [
    [SECONDS_PER_YEAR, "year"],
    [2_629_800, "month"],
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
    [1, "second"],
  ];
  for (const [size, unit] of units) {
    if (seconds >= size) return { value: Math.round(seconds / size), unit };
  }
  return { value: 0, unit: "instant" };
}

/** The crack time of log10(guesses) under each attack of ATTACKS. */
export function crackTimes(guessesLog10: number): AttackTime[] {
  return ATTACKS.map(({ id, guessesPerSecond }) => {
    const seconds = 10 ** (guessesLog10 - Math.log10(guessesPerSecond));
    return { id, guessesPerSecond, seconds, crackTime: bucketCrackTime(seconds) };
  });
}

export function scoreForBits(bits: number): PasswordScore {
  let score = 0;
  for (const boundary of SCORE_BITS) if (bits >= boundary) score++;
  return score as PasswordScore;
}

function buildFeedback(
  password: string,
  sequence: Match[],
  score: PasswordScore,
  length: number,
): PasswordFeedback[] {
  if (score === 4) return [{ code: "excellent", tokens: [] }];
  const out: PasswordFeedback[] = [];
  const add = (code: FeedbackCode, raw: string, word?: string) => {
    const token = raw.length > 1 ? raw.replace(/[ ._-]$/, "") : raw;
    let item = out.find((f) => f.code === code);
    if (!item) {
      item = { code, tokens: [], ...(code === "layout" ? { words: [] } : {}) };
      out.push(item);
    }
    if (item.tokens.includes(token)) return;
    item.tokens.push(token);
    if (word !== undefined) item.words?.push(word);
  };

  if (COMMON_SET.has(password.toLowerCase().replace(/ё/g, "е"))) add("common", password);
  for (const m of sequence) {
    switch (m.pattern) {
      case "dictionary":
        if (m.layout) add("layout", m.token, m.word);
        else if (m.dictionary === "passwords") add("common", m.token);
        else if (m.dictionary === "names") add("name", m.token);
        else if (!(out[0]?.code === "common" && out[0].tokens[0] === m.token)) add("word", m.token);
        if (m.reversed) add("reversed", m.token);
        if (m.l33t) add("l33t", m.token);
        if (m.plainCaps) add("capital", m.token);
        break;
      case "wordlike":
        add("wordlike", m.token);
        if (m.plainCaps) add("capital", m.token);
        break;
      case "spatial":
        add("keyboard", m.token);
        break;
      case "sequence":
        add("sequence", m.token);
        break;
      case "repeat":
        add("repeats", m.token);
        break;
      case "date":
      case "year":
        add("date", m.token);
        break;
      default:
        break;
    }
  }
  if (score <= 2) add(length < 12 ? "add-length" : "add-words", "");
  for (const f of out) f.tokens = f.tokens.filter(Boolean);
  return out;
}

/**
 * @param wordLists word-frequency lists loaded at run time (parseWordList); without them only
 *   the built-in lists and the letter model are used.
 */
export function checkPasswordStrength(
  password: string,
  referenceYear: number = new Date().getFullYear(),
  wordLists: readonly WordList[] = [],
): PasswordStrengthResult {
  const length = [...password].length;
  if (!password) {
    return {
      length: 0,
      guessesLog10: 0,
      entropyBits: 0,
      score: 0,
      label: "very-weak",
      crackTimeSeconds: 0,
      crackTime: { value: 0, unit: "instant" },
      attacks: crackTimes(0),
      sequence: [],
      feedback: [],
      truncated: false,
    };
  }

  const truncated = password.length > MAX_ANALYSED;
  const analysed = truncated ? password.slice(0, MAX_ANALYSED) : password;
  const { log10, sequence } = mostGuessable(analysed, referenceYear, lexiconFor(wordLists), 0);

  // The score comes from the bits as shown, so "80 bits" is never labelled "strong".
  const entropyBits = Math.round(log10 / LOG10_2);
  const score = scoreForBits(entropyBits);
  const label: PasswordLabel = (["very-weak", "weak", "fair", "strong", "very-strong"] as const)[
    score
  ];
  const crackTimeSeconds = 10 ** (log10 - Math.log10(GUESSES_PER_SECOND));

  return {
    length,
    guessesLog10: log10,
    entropyBits,
    score,
    label,
    crackTimeSeconds,
    crackTime: bucketCrackTime(crackTimeSeconds),
    attacks: crackTimes(log10),
    sequence,
    feedback: buildFeedback(analysed, sequence, score, length),
    truncated,
  };
}

/**
 * Breach check against Have I Been Pwned's Pwned Passwords by k-anonymity: only the first
 * 5 of the 40 hex characters of the password's SHA-1 leave the device; the service returns
 * every breached hash with that prefix (about a thousand, padded with zero-count decoys when
 * asked) and the match is made here.
 * https://haveibeenpwned.com/API/v3#SearchingPwnedPasswordsByRange
 */
export const PWNED_RANGE_URL = "https://api.pwnedpasswords.com/range/";

/** Upper-case hex SHA-1 of the UTF-8 bytes (Web Crypto: browsers on HTTPS, Node 18+). */
export async function sha1Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("no-crypto");
  const digest = await subtle.digest("SHA-1", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/** How many times the hash suffix appears in a range response ("SUFFIX:COUNT" lines). */
export function countInPwnedRange(body: string, suffix: string): number {
  const want = suffix.toUpperCase();
  for (const line of body.split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    if (line.slice(0, colon).trim().toUpperCase() !== want) continue;
    const count = Number.parseInt(line.slice(colon + 1), 10);
    return Number.isFinite(count) && count > 0 ? count : 0;
  }
  return 0;
}

/**
 * Times the password appears in breach data (0 = not found).
 * @param getRange fetches the range body for a 5-character prefix; it throws on a network or
 *   HTTP error, which is passed on.
 */
export async function pwnedCount(
  password: string,
  getRange: (url: string) => Promise<string>,
): Promise<number> {
  if (!password) return 0;
  const hash = await sha1Hex(password);
  const body = await getRange(PWNED_RANGE_URL + hash.slice(0, 5));
  return countInPwnedRange(body, hash.slice(5));
}
