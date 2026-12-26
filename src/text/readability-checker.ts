/**
 * Readability of English or Russian text: Flesch Reading Ease and grade level (Oborneva's
 * coefficients for Russian), the English grade formulas (Gunning Fog, SMOG, Coleman–Liau,
 * ARI), word, sentence and syllable counts, and the sentences that are too long.
 */

import { countSyllables } from "./_syllables.js";
import { type SentenceRange, findSentences, tallyCharacters, trimMarks } from "./_text-stats.js";

/** Below this many words the formulas say little: Flesch scored samples of 100 words. */
export const MIN_WORDS = 30;
/** A sentence longer than this is listed as one to split. */
export const LONG_SENTENCE_WORDS = 25;
/** How many different long words are returned, most frequent first. */
export const HARD_WORDS_LISTED = 20;
/** How many places in the text are kept for one long word. */
const HARD_WORD_PLACES = 100;

export type ReadabilityBand =
  | "very-easy"
  | "easy"
  | "fairly-easy"
  | "standard"
  | "fairly-difficult"
  | "difficult"
  | "very-difficult";

/**
 * Flesch's own bands (1948): the lowest score of each, its name and the school grade
 * Flesch matched it to.
 */
export const FLESCH_BANDS: readonly {
  min: number;
  max: number;
  band: ReadabilityBand;
  label: string;
  school: string;
}[] = [
  { min: 90, max: 100, band: "very-easy", label: "Very Easy", school: "5th grade" },
  { min: 80, max: 90, band: "easy", label: "Easy", school: "6th grade" },
  { min: 70, max: 80, band: "fairly-easy", label: "Fairly Easy", school: "7th grade" },
  { min: 60, max: 70, band: "standard", label: "Standard", school: "8th–9th grade" },
  {
    min: 50,
    max: 60,
    band: "fairly-difficult",
    label: "Fairly Difficult",
    school: "10th–12th grade",
  },
  { min: 30, max: 50, band: "difficult", label: "Difficult", school: "college" },
  { min: 0, max: 30, band: "very-difficult", label: "Very Difficult", school: "college graduate" },
];

/**
 * - `en`: Latin letters win; the English formulas.
 * - `ru`: Cyrillic letters win; Oborneva's Russian coefficients.
 * - `cyrillic`: Cyrillic with the Ukrainian or Belarusian letters є, і, ї, ґ, ў; the syllables
 *   are exact, but the Russian coefficients only approximate the score.
 * - `other`: most letters are in another script; the score means little.
 */
export type ReadabilityLanguage = "en" | "ru" | "cyrillic" | "other";

export interface LongSentence {
  /** The sentence as a range of the text passed in. */
  start: number;
  end: number;
  words: number;
}

export interface HardWord {
  /** Lower case, or as written for a name: capitalised inside a sentence, never in lower case. */
  word: string;
  syllables: number;
  /** Uses in the text, whatever the case. */
  count: number;
  /** Where the uses start (the first {@link HARD_WORD_PLACES}); each is `word.length` long. */
  at: number[];
}

export interface ReadabilityResult {
  /** Words with at least one letter: "123" and "$5.99" are not words here. */
  words: number;
  sentences: number;
  syllables: number;
  /** Letters in those words, for Coleman–Liau and ARI. */
  letters: number;
  fleschScore: number;
  gradeLevel: number;
  /** The English name of the band ("Fairly Easy"), "—" for empty text. */
  readabilityLabel: string;
  band: ReadabilityBand | null;
  avgWordsPerSentence: number;
  avgSyllablesPerWord: number;
  language: ReadabilityLanguage;
  /** Fewer than {@link MIN_WORDS} words: the numbers are shown, but no verdict. */
  tooShort: boolean;
  /** Words of 3 syllables or more in English, 4 or more in Cyrillic text. */
  longWords: number;
  /** How many syllables make a long word here. */
  longWordSyllables: number;
  /** Long words as a percentage of all words. */
  longWordShare: number;
  /** English grade formulas; null for Cyrillic text, which they were not made for. */
  gunningFog: number | null;
  smog: number | null;
  colemanLiau: number | null;
  ari: number | null;
  /** Sentences of more than {@link LONG_SENTENCE_WORDS} words, in text order. */
  longSentences: LongSentence[];
  /**
   * The long words (see {@link longWordSyllables}), most used first, then longest; at most
   * {@link HARD_WORDS_LISTED}.
   */
  hardWords: HardWord[];
  /** How many different long words the text has. */
  hardWordsDistinct: number;
}

/** The band of a Flesch Reading Ease score. */
export function getBand(score: number): (typeof FLESCH_BANDS)[number] {
  return FLESCH_BANDS.find((b) => score >= b.min) ?? FLESCH_BANDS[FLESCH_BANDS.length - 1];
}

const round1 = (x: number) => Math.round(x * 10) / 10;

const EMPTY: ReadabilityResult = {
  words: 0,
  sentences: 0,
  syllables: 0,
  letters: 0,
  fleschScore: 0,
  gradeLevel: 0,
  readabilityLabel: "—",
  band: null,
  avgWordsPerSentence: 0,
  avgSyllablesPerWord: 0,
  language: "en",
  tooShort: true,
  longWords: 0,
  longWordSyllables: 3,
  longWordShare: 0,
  gunningFog: null,
  smog: null,
  colemanLiau: null,
  ari: null,
  longSentences: [],
  hardWords: [],
  hardWordsDistinct: 0,
};

/** Ukrainian and Belarusian letters that Russian does not have. */
const NON_RUSSIAN = /[єіїґўЄІЇҐЎ]/g;
/** What opens an item of a list: a bullet, a dash or a number. */
const LIST_ITEM = /[^\S\n]*(?:[-–—•·*▪◦]|\d+[.)])\s/y;
const LETTER = /\p{L}/u;

/**
 * Pieces of the text that cannot share a sentence: paragraphs, and lines that start a new
 * item ("Apples\nOranges", "- one\n- two") — a line that starts with a capital or a list
 * mark after a line that does not end with a comma, a colon or a dash. A paragraph wrapped
 * by hand ("the\nproposed changes") stays one piece.
 */
function pieces(text: string): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) {
    // The last mark of this line and the first of the next one, past spaces.
    let end = at;
    while (end > from && /\s/.test(text[end - 1])) end--;
    let next = at + 1;
    while (
      next < text.length &&
      (text[next] === " " || text[next] === "\t" || text[next] === "\r")
    ) {
      next++;
    }
    const blank = text[next] === "\n";
    LIST_ITEM.lastIndex = at + 1;
    const item = LIST_ITEM.test(text);
    const first = text.charAt(next);
    const capital = first !== first.toLowerCase() && first === first.toUpperCase();
    if (blank || item || (capital && end > from && !/[,;:–—-]/.test(text[end - 1]))) {
      out.push([from, at]);
      from = at + 1;
    }
  }
  out.push([from, text.length]);
  return out;
}

/** What one spelling of a word adds; worked out once per spelling. */
interface WordInfo {
  letters: number;
  syllables: number;
  /** Starts with a capital letter (past opening marks). */
  capital: boolean;
  /** 3+ syllables and neither a compound nor an "-es/-ed/-ing" form of a shorter word. */
  complex: boolean;
}

const isSpace = (c: number) =>
  c <= 32
    ? c === 32 || (c >= 9 && c <= 13)
    : c === 0xa0 || (c >= 0x1680 && /\s/.test(String.fromCharCode(c)));

/** Letters of a token: ASCII and basic Cyrillic by code, the rest through \p{L}. */
function countLetters(token: string): number {
  let n = 0;
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i);
    if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 0x410 && c <= 0x44f)) n++;
    else if (c > 0x7f && LETTER.test(token[i])) n++;
  }
  return n;
}

export function checkReadability(text: string): ReadabilityResult {
  if (!text.trim()) return { ...EMPTY, longSentences: [], hardWords: [] };

  const tally = tallyCharacters(text);
  const cyrillic = tally.cyrillic > tally.latin;
  let language: ReadabilityLanguage = cyrillic ? "ru" : "en";
  if (tally.letters - tally.cyrillic - tally.latin > Math.max(tally.cyrillic, tally.latin)) {
    language = "other";
  } else if (cyrillic && (text.match(NON_RUSSIAN) ?? []).length * 200 >= tally.cyrillic) {
    // Half a percent of the letters: і alone is about 5% of a Ukrainian text, while a
    // Russian text quoting one Ukrainian word stays Russian.
    language = "cyrillic";
  }
  const longWordSyllables = cyrillic ? 4 : 3;

  // Sentences of the whole text, in order.
  const ranges: SentenceRange[] = [];
  for (const [from, to] of pieces(text)) {
    const piece = from === 0 && to === text.length ? text : text.slice(from, to);
    for (const r of findSentences(piece)) ranges.push({ start: from + r.start, end: from + r.end });
  }
  // Text with letters always has a sentence; this only guards the indexing below.
  if (!ranges.length) ranges.push({ start: 0, end: text.length });
  /** Words of each sentence. */
  const perSentence = new Array<number>(ranges.length).fill(0);

  let syllables = 0;
  let letters = 0;
  let longWords = 0;
  /** Gunning's complex words: 3+ syllables, not names, compounds or "-es/-ed/-ing" forms. */
  let complexWords = 0;
  /** Long words by their lower-case form. */
  const hard = new Map<
    string,
    HardWord & { spelling: string; name: boolean; lower: boolean; first: number }
  >();
  // Words repeat, so each spelling is worked out once.
  const seen = new Map<string, WordInfo | null>();
  const infoOf = (token: string): WordInfo | null => {
    let info = seen.get(token);
    if (info !== undefined) return info;
    const n = countLetters(token);
    if (!n) info = null;
    else {
      const lower = token.toLowerCase();
      const syl = countSyllables(lower);
      let complex = false;
      if (syl >= 3) {
        const compound = /\p{L}[-‐‑]\p{L}/u.test(token);
        const stem = /^(.*\p{L}{2})(?:es|ed|ing)(?=\P{L}*$)/u.exec(lower);
        complex = !compound && !(stem !== null && countSyllables(stem[1]) < 3);
      }
      info = {
        letters: n,
        syllables: syl,
        capital: /^\P{L}*\p{Lu}/u.test(token),
        complex,
      };
    }
    seen.set(token, info);
    return info;
  };

  // One pass over the words ("runs of non-space", as in the word counter); a word belongs to
  // the last sentence that starts at or before it.
  let k = 0;
  for (let i = 0; i < text.length; ) {
    if (isSpace(text.charCodeAt(i))) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < text.length && !isSpace(text.charCodeAt(j))) j++;
    const info = infoOf(text.slice(i, j));
    if (info) {
      while (k + 1 < ranges.length && ranges[k + 1].start <= i) k++;
      const first = perSentence[k] === 0;
      perSentence[k]++;
      syllables += info.syllables;
      letters += info.letters;
      if (info.syllables >= longWordSyllables) {
        longWords++;
        const token = text.slice(i, j);
        const bare = trimMarks(token);
        const key = bare.toLowerCase();
        const at = i + token.indexOf(bare);
        // A capital at the start of a sentence says nothing; inside one it marks a name.
        const name = info.capital && !first;
        const entry = hard.get(key);
        if (!entry) {
          hard.set(key, {
            word: key,
            spelling: bare,
            name,
            lower: !info.capital,
            syllables: info.syllables,
            count: 1,
            at: [at],
            first: at,
          });
        } else {
          entry.count++;
          if (name && !entry.name) {
            entry.name = true;
            entry.spelling = bare;
          }
          if (!info.capital) entry.lower = true;
          if (entry.at.length < HARD_WORD_PLACES) entry.at.push(at);
        }
      }
      // A capital inside a sentence is a name, which Gunning did not count.
      if (!cyrillic && info.complex && (first || !info.capital)) complexWords++;
    }
    i = j;
  }

  let words = 0;
  let sentences = 0;
  const longSentences: LongSentence[] = [];
  for (let r = 0; r < ranges.length; r++) {
    const n = perSentence[r];
    if (!n) continue;
    sentences++;
    words += n;
    if (n > LONG_SENTENCE_WORDS) longSentences.push({ ...ranges[r], words: n });
  }

  if (!words) {
    return { ...EMPTY, language, longWordSyllables, longSentences: [], hardWords: [] };
  }

  const avgWordsPerSentence = words / sentences;
  const avgSyllablesPerWord = syllables / words;

  // Russian words are longer in syllables, so mostly-Cyrillic text uses Oborneva's (2006)
  // adaptation of both formulas; English text keeps the original coefficients.
  const rawFlesch = cyrillic
    ? 206.835 - 1.3 * avgWordsPerSentence - 60.1 * avgSyllablesPerWord
    : 206.835 - 1.015 * avgWordsPerSentence - 84.6 * avgSyllablesPerWord;
  const fleschScore = Math.max(0, Math.min(100, rawFlesch));

  // Flesch–Kincaid Grade Level (Kincaid et al., 1975).
  const rawGrade = cyrillic
    ? 0.5 * avgWordsPerSentence + 8.4 * avgSyllablesPerWord - 15.59
    : 0.39 * avgWordsPerSentence + 11.8 * avgSyllablesPerWord - 15.59;

  const grade = (x: number) => round1(Math.max(0, x));
  const hardWords = [...hard.values()]
    .sort((a, b) => b.count - a.count || b.syllables - a.syllables || a.first - b.first)
    .slice(0, HARD_WORDS_LISTED)
    .map(({ word, spelling, name, lower, syllables, count, at }) => ({
      word: name && !lower ? spelling : word,
      syllables,
      count,
      at,
    }));
  const band = getBand(fleschScore);

  return {
    words,
    sentences,
    syllables,
    letters,
    fleschScore: round1(fleschScore),
    gradeLevel: grade(rawGrade),
    readabilityLabel: band.label,
    band: band.band,
    avgWordsPerSentence: round1(avgWordsPerSentence),
    avgSyllablesPerWord: Math.round(avgSyllablesPerWord * 100) / 100,
    language,
    tooShort: words < MIN_WORDS,
    longWords,
    longWordSyllables,
    longWordShare: round1((longWords / words) * 100),
    // Gunning (1952): 0.4 × (words per sentence + percentage of complex words).
    gunningFog: cyrillic ? null : grade(0.4 * (avgWordsPerSentence + (100 * complexWords) / words)),
    // McLaughlin (1969): words of 3+ syllables, scaled to 30 sentences.
    smog: cyrillic ? null : grade(1.043 * Math.sqrt((longWords * 30) / sentences) + 3.1291),
    // Coleman and Liau (1975): letters and sentences per 100 words.
    colemanLiau: cyrillic
      ? null
      : grade(0.0588 * ((letters / words) * 100) - 0.296 * ((sentences / words) * 100) - 15.8),
    // Senter and Smith (1967): letters per word and words per sentence.
    ari: cyrillic ? null : grade(4.71 * (letters / words) + 0.5 * avgWordsPerSentence - 21.43),
    longSentences,
    hardWords,
    hardWordsDistinct: hard.size,
  };
}
