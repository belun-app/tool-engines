/**
 * The list of different words in a text, with optional merging of word forms, and a measure
 * of lexical diversity that does not depend on the length of the text.
 */

import { STOP_WORDS } from "./_stop-words.js";
import { findSentences, splitWords, trimMarks } from "./_text-stats.js";

/**
 * The words of a text in order, lower-cased, with punctuation stripped from both ends —
 * the units the "unique words" figure of the counter is counted in. Tokens without a letter
 * or a digit (a dash on its own) are left out.
 */
export function comparableWords(text: string): string[] {
  const out: string[] = [];
  for (const token of splitWords(text)) {
    const w = trimMarks(token.toLowerCase());
    if (w) out.push(w);
  }
  return out;
}

/** ё and е are one letter when words are compared by meaning. */
const unYo = (w: string) => w.replaceAll("ё", "е");

/** Dictionary words a form can belong to; empty when the dictionary does not know it. */
export type StemLookup = (word: string) => readonly string[];

/**
 * Looks words up in a dictionary as a lower-cased text needs it: «москве» also as «Москве».
 * Adverb-from-adjective rules stay on, prefix rules are not followed (see Hunspell.stems).
 */
export function dictionaryStems(dictionary: { stems(word: string): string[] }): StemLookup {
  const cache = new Map<string, readonly string[]>();
  return (word) => {
    let found = cache.get(word);
    if (!found) {
      const own = dictionary.stems(word);
      found = own.length
        ? own
        : dictionary
            .stems(word.charAt(0).toUpperCase() + word.slice(1))
            .map((s) => s.toLowerCase());
      cache.set(word, found);
    }
    return found;
  };
}

export interface UniqueWord {
  /** The word as listed: the form itself, or the dictionary word when forms are merged. */
  word: string;
  count: number;
  /** Share of all counted words, 0–1. */
  share: number;
  /** Different forms met in the text, most frequent first. */
  forms: string[];
  /** Position of the first occurrence among the counted words, for sorting by appearance. */
  first: number;
}

export interface UniqueWordsOptions {
  /** Leave out function words ("и", "the"). */
  skipStopWords?: boolean;
  /** Leave out words without letters (numbers). */
  skipNumbers?: boolean;
  /** Merge the forms of a word; needs a dictionary. ё is then equal to е. */
  stems?: StemLookup;
}

export interface UniqueWordsResult {
  /** Words counted after the filters. */
  total: number;
  /** Different words, most frequent first; ties in the order of the text. */
  words: UniqueWord[];
  /** Words met exactly once. */
  once: number;
  /** Different words per 100 words in a row; null for a text under 100 words. */
  per100: number | null;
}

/**
 * Average number of different words in every window of `window` consecutive words (the
 * moving-average type–token ratio, Covington & McFall 2010). The plain share of unique words
 * falls as a text grows; this figure does not. Null when the text is shorter than the window.
 */
export function uniquePerWindow(words: readonly string[], window = 100): number | null {
  if (window < 1 || words.length < window) return null;
  const counts = new Map<string, number>();
  let sum = 0;
  for (let i = 0; i < words.length; i++) {
    counts.set(words[i], (counts.get(words[i]) ?? 0) + 1);
    if (i >= window) {
      const out = words[i - window];
      const left = (counts.get(out) ?? 1) - 1;
      if (left) counts.set(out, left);
      else counts.delete(out);
    }
    if (i >= window - 1) sum += counts.size;
  }
  return sum / (words.length - window + 1);
}

/**
 * Chooses one dictionary word for every form. A form can belong to several («стали»: «стать»
 * or «сталь»); the one that covers the most words of this text wins, then the one equal to
 * the form, then the first by the alphabet — so the answer does not depend on the order.
 */
export function chooseStems(
  counts: ReadonlyMap<string, number>,
  stems: StemLookup,
): Map<string, string> {
  const options = new Map<string, string[]>();
  const weight = new Map<string, number>();
  for (const [word, count] of counts) {
    const found = [...new Set(stems(word))];
    if (!found.length) continue;
    options.set(word, found);
    for (const s of found) weight.set(s, (weight.get(s) ?? 0) + count);
  }
  const chosen = new Map<string, string>();
  for (const [word, found] of options) {
    let best = found[0];
    for (const s of found) {
      const a = weight.get(s) ?? 0;
      const b = weight.get(best) ?? 0;
      if (a > b || (a === b && (s === word || (best !== word && s < best)))) best = s;
    }
    chosen.set(word, best);
  }
  return chosen;
}

export function uniqueWords(text: string, options: UniqueWordsOptions = {}): UniqueWordsResult {
  const all = comparableWords(text).filter(
    (w) =>
      !(options.skipNumbers && !/\p{L}/u.test(w)) && !(options.skipStopWords && STOP_WORDS.has(w)),
  );
  const forms = new Map<string, number>();
  for (const w of all) forms.set(w, (forms.get(w) ?? 0) + 1);

  const chosen = options.stems ? chooseStems(forms, options.stems) : null;
  const keyOf = (w: string) => (chosen ? unYo(chosen.get(w) ?? w) : w);

  const entries = new Map<string, UniqueWord>();
  const keys: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const w = all[i];
    const key = keyOf(w);
    keys.push(key);
    const e = entries.get(key);
    if (e) {
      e.count++;
    } else {
      entries.set(key, { word: chosen?.get(w) ?? w, count: 1, share: 0, forms: [], first: i });
    }
  }
  const byCount = [...forms].sort((a, b) => b[1] - a[1]);
  for (const [form] of byCount) entries.get(keyOf(form))?.forms.push(form);

  const words = [...entries.values()];
  for (const e of words) e.share = e.count / all.length;
  words.sort((a, b) => b.count - a.count || a.first - b.first);
  return {
    total: all.length,
    words,
    once: words.filter((w) => w.count === 1).length,
    per100: uniquePerWindow(keys),
  };
}

/** U+FEFF: without it Excel reads a UTF-8 file as ANSI. */
const BOM = String.fromCharCode(0xfeff);

/**
 * Phrases of `size` words met at least twice, most frequent first. A phrase does not run over
 * the end of a sentence or a comma; with `skipStopWords` it does not begin or end with a
 * function word. `share` is the share of all phrases of this length.
 */
export function repeatedPhrases(
  text: string,
  size: number,
  options: Pick<UniqueWordsOptions, "skipStopWords" | "skipNumbers"> = {},
): UniqueWordsResult {
  const entries = new Map<string, UniqueWord>();
  let total = 0;
  const bad = (w: string) =>
    (options.skipStopWords && STOP_WORDS.has(w)) || (options.skipNumbers && !/\p{L}/u.test(w));
  for (const s of findSentences(text)) {
    let run: string[] = [];
    for (const token of splitWords(text.slice(s.start, s.end))) {
      const w = trimMarks(token.toLowerCase());
      if (!w || /^[("“«[]/.test(token)) run = [];
      if (!w) continue;
      run.push(w);
      if (run.length >= size) {
        const parts = run.slice(-size);
        if (!bad(parts[0]) && !bad(parts[size - 1])) {
          const key = parts.join(" ");
          const e = entries.get(key);
          if (e) e.count++;
          else entries.set(key, { word: key, count: 1, share: 0, forms: [key], first: total });
          total++;
        }
      }
      if (/[,;:)\]”»"]$/.test(token)) run = [];
    }
  }
  const words = [...entries.values()].filter((e) => e.count > 1);
  for (const e of words) e.share = e.count / total;
  words.sort((a, b) => b.count - a.count || a.first - b.first);
  return { total, words, once: entries.size - words.length, per100: null };
}

const CSV_SPECIAL = { ru: /[";\r\n]/, en: /[",\r\n]/ };

/**
 * The list as CSV with a BOM, in the form the Excel of that language opens by itself:
 * semicolons and decimal commas for Russian, commas and points for English.
 */
export function uniqueWordsCsv(
  words: readonly UniqueWord[],
  header: readonly [string, string, string, string],
  lang: "en" | "ru" = "ru",
): string {
  const line = (cells: readonly string[]) =>
    cells
      .map((v) => (CSV_SPECIAL[lang].test(v) ? `"${v.replace(/"/g, '""')}"` : v))
      .join(lang === "ru" ? ";" : ",");
  const rows = words.map((w) => {
    const share = (w.share * 100).toFixed(2);
    return line([
      w.word,
      String(w.count),
      lang === "ru" ? share.replace(".", ",") : share,
      w.forms.join(", "),
    ]);
  });
  return `${BOM}${[line(header), ...rows].join("\r\n")}\r\n`;
}
