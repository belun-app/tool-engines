/**
 * Word and phrase frequency list of a text: counts and shares, an optional stop-word filter,
 * word forms merged through a dictionary, CSV export, the share of function words ("water")
 * and the "classic nausea" keyword-stuffing figure.
 */

import { STOP_WORDS } from "./_stop-words.js";
import { type StemLookup, chooseStems } from "./_unique-words.js";

export type { StemLookup } from "./_unique-words.js";
export { Hunspell } from "./_hunspell.js";
export { dictionaryStems } from "./_unique-words.js";

export interface WordFrequencyEntry {
  /** The word or phrase, in the spelling the text uses most. */
  word: string;
  count: number;
  /** Share of all words (phrases: of all phrase positions), in percent, not rounded. */
  percentage: number;
  /** Other spellings counted in this row (ещё/еще, merged word forms), most frequent first. */
  forms?: string[];
}

export interface WordFrequencyResult {
  /** All words of the text; the filters do not change it. */
  totalWords: number;
  /** Different words of the text (after case folding and merging), filters aside. */
  uniqueWords: number;
  /** Phrase positions inside sentences (phrase modes); equal to totalWords for single words. */
  totalPhrases: number;
  /** Function words in the text. */
  stopWordCount: number;
  /** Share of the text made up of function words, in percent, rounded to 0.1. */
  stopWordShare: number;
  /** Occurrences of the first row of the table. 0 for an empty table. */
  maxCount: number;
  /**
   * The most frequent significant word (function words never count), by the same merging as
   * the table, and its count. Null when the text has no significant word.
   */
  topWord: { word: string; count: number } | null;
  /** √(count of topWord), rounded to 0.01. */
  nausea: number;
  /** Rows of the table, most frequent first. */
  entries: WordFrequencyEntry[];
}

export interface WordFrequencyOptions {
  caseSensitive?: boolean;
  /** Single words shorter than this are left out of the table. Not used for phrases. */
  minLength?: number;
  /** Leave function words ("the", "и") out of the table, and phrases that start or end with one. */
  excludeStopWords?: boolean;
  /** 1: single words (default); 2 or 3: phrases of that many words inside one sentence. */
  phraseLength?: 1 | 2 | 3;
  /** Count the forms of a word together (ключ, ключа, ключом). Case is then ignored. */
  stems?: StemLookup;
  /**
   * Locale (BCP 47) used to break ties alphabetically. Default: the host's default locale,
   * so tie order can differ between machines; pass a locale for reproducible output.
   */
  locale?: string | string[];
}

/** String comparison for the locale; an invalid locale falls back to the host default. */
function textCompare(locale?: string | string[]): (a: string, b: string) => number {
  try {
    return new Intl.Collator(locale).compare;
  } catch {
    return new Intl.Collator().compare;
  }
}

/** A word: letters and digits with their combining marks, joined by ' or -. */
const WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['-][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*`;
const WORD_RE = new RegExp(WORD, "gu");
/** Scripts written without spaces: the browser's word splitter cuts them into words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Punctuation a phrase does not run across. */
const PHRASE_BREAK = /[.,!?…;:()[\]{}"«»“”„–—\r\n。、，！？；：「」]/u;

let segmenter: Intl.Segmenter | null | undefined;
function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter(undefined, { granularity: "word" })
        : null;
  }
  return segmenter;
}

/**
 * The text as the counter reads it: composed Unicode (a + ◌̈ is ä), typographic apostrophes
 * (’ ʼ) as ', Unicode hyphens as -.
 */
export function normalizeText(text: string): string {
  return text.normalize("NFC").replace(/[’ʼ‘]/g, "'").replace(/[‐‑]/g, "-");
}

export interface Token {
  text: string;
  /** A phrase may not join this token to the one before it. */
  breakBefore: boolean;
}

/** Words of a text in order, with the sentence breaks between them. */
export function tokenize(text: string): Token[] {
  const source = normalizeText(text);
  const out: Token[] = [];
  let end = 0;
  for (const m of source.matchAll(WORD_RE)) {
    const raw = m[0];
    const index = m.index ?? 0;
    let breakBefore = out.length === 0 || PHRASE_BREAK.test(source.slice(end, index));
    end = index + raw.length;
    const splitter = UNSPACED.test(raw) ? wordSegmenter() : null;
    if (splitter) {
      for (const part of splitter.segment(raw)) {
        if (!part.isWordLike) continue;
        out.push({ text: part.segment, breakBefore });
        breakBefore = false;
      }
      continue;
    }
    out.push({ text: raw, breakBefore });
  }
  return out;
}

/** Function word in either list, whatever the case and the ё/е spelling. */
export function isStopWord(word: string): boolean {
  const w = word.toLowerCase();
  return STOP_WORDS.has(w) || STOP_WORDS.has(w.replace(/ё/g, "е"));
}

/** Size of the function-word list, in all and by alphabet. */
export function stopWordCounts(): { total: number; russian: number; english: number } {
  let russian = 0;
  for (const w of STOP_WORDS) if (/\p{Script=Cyrillic}/u.test(w)) russian++;
  return { total: STOP_WORDS.size, russian, english: STOP_WORDS.size - russian };
}

const unYo = (w: string): string => w.replace(/ё/g, "е").replace(/Ё/g, "Е");

/** Letters a reader sees in a word: ' and - aside, combining marks with their letter. */
function letterLength(word: string): number {
  return word.replace(/['\-\p{M}]/gu, "").length;
}

/** Share in percent as it is shown: one decimal, two significant digits below 0.1 %. */
export function roundShare(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  if (percent >= 0.1) return Math.round(percent * 10) / 10;
  return Number(percent.toPrecision(2));
}

/** Row keys of function words start with this, so no dictionary word can share their row. */
const STOP_KEY = "#";

interface Tally {
  count: number;
  forms: Map<string, number>;
}

function tallyUp(map: Map<string, Tally>, key: string, form: string): void {
  let t = map.get(key);
  if (!t) {
    t = { count: 0, forms: new Map() };
    map.set(key, t);
  }
  t.count++;
  t.forms.set(form, (t.forms.get(form) ?? 0) + 1);
}

/** Spellings by count; the first one met wins a tie (Map keeps insertion order). */
function rankForms(forms: Map<string, number>): string[] {
  return [...forms].sort((a, b) => b[1] - a[1]).map(([form]) => form);
}

export function countWordFrequency(
  text: string,
  options: WordFrequencyOptions = {},
): WordFrequencyResult {
  const {
    caseSensitive = false,
    minLength = 1,
    excludeStopWords = false,
    phraseLength = 1,
    stems,
    locale,
  } = options;
  const compare = textCompare(locale);
  const tokens = tokenize(text);
  const size = phraseLength === 2 || phraseLength === 3 ? phraseLength : 1;

  const lower = tokens.map((t) => t.text.toLowerCase());
  const stop = lower.map((w) => isStopWord(w));
  const stopWordCount = stop.reduce((n, s) => n + (s ? 1 : 0), 0);
  const stopWordShare =
    tokens.length === 0 ? 0 : Math.round((stopWordCount / tokens.length) * 1000) / 10;

  // Dictionary word of every significant form, chosen once for the whole text. Function words
  // neither weigh in the choice nor share a row with significant words: the dictionary gives
  // "the" as a stem of "things" and «тот» of «тем», and a pooled row would hide or show its
  // content words with the function word.
  let stemOf: Map<string, string> | null = null;
  if (stems) {
    const counts = new Map<string, number>();
    for (let i = 0; i < lower.length; i++) {
      if (!stop[i]) counts.set(lower[i], (counts.get(lower[i]) ?? 0) + 1);
    }
    stemOf = chooseStems(counts, (w) => stems(w).map(unYo));
  }
  const shown = tokens.map((t, i) => (caseSensitive && !stems ? t.text : lower[i]));
  const keys = shown.map((w, i) =>
    stop[i] ? STOP_KEY + unYo(w) : (stemOf?.get(lower[i]) ?? unYo(w)),
  );

  // Words of the text, and the most frequent significant one.
  const words = new Map<string, Tally>();
  const significant = new Map<string, Tally>();
  for (let i = 0; i < tokens.length; i++) {
    tallyUp(words, keys[i], shown[i]);
    if (!stop[i]) tallyUp(significant, stemOf?.get(lower[i]) ?? unYo(lower[i]), lower[i]);
  }
  let topWord: WordFrequencyResult["topWord"] = null;
  for (const t of significant.values()) {
    const word = rankForms(t.forms)[0];
    const better =
      !topWord ||
      t.count > topWord.count ||
      (t.count === topWord.count && compare(word, topWord.word) < 0);
    if (better) topWord = { word, count: t.count };
  }

  // The table: single words or phrases.
  const table = new Map<string, Tally>();
  let totalPhrases = tokens.length;
  if (size === 1) {
    // Each word is judged on its own, so a filter never takes another form of a row with it.
    const min = Math.max(1, minLength);
    for (let i = 0; i < tokens.length; i++) {
      if (excludeStopWords && stop[i]) continue;
      if (letterLength(lower[i]) < min) continue;
      tallyUp(table, keys[i], shown[i]);
    }
  } else {
    totalPhrases = 0;
    for (let i = 0; i + size <= tokens.length; i++) {
      let inside = true;
      for (let j = 1; j < size; j++) if (tokens[i + j].breakBefore) inside = false;
      if (!inside) continue;
      totalPhrases++;
      if (excludeStopWords && (stop[i] || stop[i + size - 1])) continue;
      tallyUp(table, keys.slice(i, i + size).join(" "), shown.slice(i, i + size).join(" "));
    }
  }

  const denominator = size === 1 ? tokens.length : totalPhrases;
  const entries: WordFrequencyEntry[] = [];
  for (const t of table.values()) {
    if (size > 1 && t.count < 2) continue; // a phrase met once is not a pattern
    const forms = rankForms(t.forms);
    const entry: WordFrequencyEntry = {
      word: forms[0],
      count: t.count,
      percentage: (t.count / denominator) * 100,
    };
    if (forms.length > 1) entry.forms = forms.slice(1);
    entries.push(entry);
  }
  entries.sort((a, b) => b.count - a.count || compare(a.word, b.word));

  return {
    totalWords: tokens.length,
    uniqueWords: words.size,
    totalPhrases,
    stopWordCount,
    stopWordShare,
    maxCount: entries[0]?.count ?? 0,
    topWord,
    nausea: classicNausea(topWord?.count ?? 0),
    entries,
  };
}

/**
 * "Classic nausea" (klassicheskaya toshnota), a Russian SEO keyword-stuffing metric as
 * Advego defines it: the square root of the occurrence count of the most frequent word.
 * Pass the count of a significant word: function words would make it grow with any text.
 */
export function classicNausea(maxCount: number): number {
  return Math.round(Math.sqrt(Math.max(0, maxCount)) * 100) / 100;
}

/**
 * Frequency table as CSV — word, count, percentage — for Excel or Google Sheets. "ru" writes
 * what Russian Excel opens in columns: ; between fields and a decimal comma.
 */
export function toCsv(
  entries: WordFrequencyEntry[],
  header: [string, string, string],
  lang: "en" | "ru" = "en",
): string {
  const sep = lang === "ru" ? ";" : ",";
  const special = lang === "ru" ? /[";\r\n]/ : /[",\r\n]/;
  const quote = (v: string) => (special.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const share = (e: WordFrequencyEntry) => {
    const v = String(roundShare(e.percentage));
    return lang === "ru" ? v.replace(".", ",") : v;
  };
  const rows = entries.map((e) => [quote(e.word), String(e.count), share(e)].join(sep));
  return [header.map(quote).join(sep), ...rows].join("\r\n");
}

/** Rows as tab-separated text (word, count, percentage), ready to paste into a sheet. */
export function toTsv(entries: WordFrequencyEntry[], decimalComma = false): string {
  return entries
    .map((e) => {
      const share = String(roundShare(e.percentage));
      return `${e.word}\t${e.count}\t${decimalComma ? share.replace(".", ",") : share}`;
    })
    .join("\n");
}

/** Does a row match what the user typed into the filter? Case, ё/е and ’/' are ignored. */
export function matchesFilter(entry: WordFrequencyEntry, query: string): boolean {
  const q = unYo(normalizeText(query).trim().toLowerCase());
  if (!q) return true;
  const hay = [entry.word, ...(entry.forms ?? [])];
  return hay.some((w) => unYo(w.toLowerCase()).includes(q));
}
