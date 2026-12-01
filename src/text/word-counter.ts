/**
 * Word, character, sentence and paragraph counts of a text, with reading and speaking time
 * and progress towards a word target.
 */

import {
  SILENT_READING_WPM,
  SILENT_READING_WPM_RU,
  SPEECH_PACE_WPM,
  SPEECH_PACE_WPM_RU,
} from "./_speech-pace.js";
import { countSyllables } from "./_syllables.js";
import {
  countLines,
  countParagraphs,
  countVisibleCharacters,
  countWordsIn,
  findSentences,
  isUnspacedText,
  splitWords,
  tallyCharacters,
  trimMarks,
} from "./_text-stats.js";

export { type ExamCount, type ExamSkip, countExamWords } from "./_exam-words.js";
export {
  ESSAY_KINDS,
  type EssayCount,
  type EssayKind,
  type EssayOptions,
  type EssayPiece,
  countEssayWords,
} from "./_essay-words.js";
export {
  type GoalProgress,
  type GoalState,
  type LengthGoal,
  goalProgress,
  parseGoal,
} from "./_length-goal.js";
export {
  type PageFont,
  type PageFormat,
  type PageLayout,
  type PagePaper,
  layoutPages,
  linesPerPage,
} from "./_page-layout.js";
export { Hunspell } from "./_hunspell.js";
export { decodeTextBytes } from "./_text-encoding.js";
export { type SentenceRange, countWordsIn, findSentences } from "./_text-stats.js";
export {
  DENSE_PAGE_CHARACTERS,
  PAGE_CHARACTERS,
  type ParsedVolume,
  type Volume,
  type VolumeRatios,
  type VolumeUnit,
  convertVolume,
  parseVolume,
} from "./_text-volume.js";
export {
  type StemLookup,
  type UniqueWord,
  type UniqueWordsOptions,
  type UniqueWordsResult,
  comparableWords,
  dictionaryStems,
  repeatedPhrases,
  uniquePerWindow,
  uniqueWords,
  uniqueWordsCsv,
} from "./_unique-words.js";

export interface WordCountResult {
  words: number;
  /** Visible characters (grapheme clusters): an emoji or an accented letter is one. */
  characters: number;
  charactersNoSpaces: number;
  sentences: number;
  paragraphs: number;
  /** Silent reading, rounded up to a whole minute; the pace depends on the language. */
  readingTimeMinutes: number;
  /** Distinct words, compared case-insensitively with surrounding punctuation stripped. */
  uniqueWords: number;
  /** Lines that contain at least one non-whitespace character. */
  lines: number;
  letters: number;
  /** Letters in the Cyrillic script — the breakdown Russian counters print. */
  cyrillic: number;
  /** Letters in the Latin script. */
  latin: number;
  digits: number;
  spaces: number;
  /**
   * Punctuation and symbols, i.e. everything that is neither letter, digit, whitespace nor
   * combining mark.
   */
  punctuation: number;
  /**
   * Exact for Russian (a Russian syllable is a vowel), approximate for English,
   * where vowel groups are counted and a silent trailing "e" is dropped (see _syllables.ts).
   */
  syllables: number;
  /** Words in the longest sentence. */
  longestSentenceWords: number;
  /** Letters and digits per word, to two decimals. */
  averageWordLength: number;
  /** Words per sentence, to two decimals. */
  averageSentenceWords: number;
  /** Said aloud at the average speaking pace (140 wpm, 120 in Russian). */
  speakingTimeMinutes: number;
  /** Mostly Chinese, Japanese, Thai or the like: no spaces between words, so `words` is off. */
  unspaced: boolean;
}

/**
 * Reading and speaking norms — the same ones the Words to Minutes calculator uses, so
 * the two tools never give different answers. Silent reading: 238 wpm for English
 * (Brysbaert 2019) and 252 wpm for Russian (MECO, Siegelman 2022); a speech: 140 wpm in
 * English and 120 in Russian.
 */
export type CountLang = "en" | "ru";

export interface ReadingNorms {
  readingWpm: number;
  speakingWpm: number;
}

export function readingNorms(lang: CountLang = "en"): ReadingNorms {
  return {
    readingWpm: lang === "ru" ? SILENT_READING_WPM_RU : SILENT_READING_WPM,
    speakingWpm: (lang === "ru" ? SPEECH_PACE_WPM_RU : SPEECH_PACE_WPM).average,
  };
}

/** Whole minutes, rounded up; any non-empty text takes at least one. */
export function minutesFor(words: number, wpm: number): number {
  return words > 0 ? Math.max(1, Math.ceil(words / wpm)) : 0;
}

const EMPTY: WordCountResult = {
  words: 0,
  characters: 0,
  charactersNoSpaces: 0,
  sentences: 0,
  paragraphs: 0,
  readingTimeMinutes: 0,
  uniqueWords: 0,
  lines: 0,
  letters: 0,
  cyrillic: 0,
  latin: 0,
  digits: 0,
  spaces: 0,
  punctuation: 0,
  syllables: 0,
  longestSentenceWords: 0,
  averageWordLength: 0,
  averageSentenceWords: 0,
  speakingTimeMinutes: 0,
  unspaced: false,
};

const round2 = (n: number) => Math.round(n * 100) / 100;

const WORD_CHAR = /^[\p{L}\p{Nd}]$/u;

/** Letter or digit, with fast paths for ASCII and basic Cyrillic. */
function isWordChar(code: number): boolean {
  if (code < 0x80)
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  if ((code >= 0x410 && code <= 0x44f) || code === 0x401 || code === 0x451) return true;
  if (code >= 0xd800 && code <= 0xdfff) return false;
  return WORD_CHAR.test(String.fromCharCode(code));
}

/** A lower-cased word compared for uniqueness: punctuation stripped from both ends. */
function normaliseWord(w: string): string {
  if (isWordChar(w.charCodeAt(0)) && isWordChar(w.charCodeAt(w.length - 1))) return w;
  return trimMarks(w);
}

/**
 * Counts a text with the rules shared with the character counter (`_text-stats.ts`).
 * Characters are what a reader sees (grapheme clusters — the character counter's
 * "Visible" figure): 👋🏽 or "é" typed as e + U+0301 is one. Letters, digits, spaces and
 * punctuation are code-point tallies, as in the character counter. Whitespace-only text
 * still has characters and spaces.
 * `lang` picks the silent-reading norm (see {@link readingNorms}).
 */
export function countWords(text: string, lang: CountLang = "en"): WordCountResult {
  if (!text) return { ...EMPTY };

  const tally = tallyCharacters(text);
  const visible = countVisibleCharacters(text);
  const wordList = splitWords(text);
  const words = wordList.length;
  if (!words) {
    return {
      ...EMPTY,
      characters: visible.characters,
      charactersNoSpaces: visible.charactersNoSpaces,
      spaces: tally.spaces,
    };
  }

  const sentenceList = findSentences(text);
  const sentences = sentenceList.length;
  const { readingWpm, speakingWpm } = readingNorms(lang);

  const unique = new Set<string>();
  let syllables = 0;
  // Words repeat, so each spelling is worked out once.
  const seen = new Map<string, number>();
  for (const w of wordList) {
    let own = seen.get(w);
    if (own === undefined) {
      const lower = w.toLowerCase();
      const n = normaliseWord(lower);
      if (n) unique.add(n);
      own = countSyllables(lower);
      seen.set(w, own);
    }
    syllables += own;
  }

  let longestSentenceWords = 0;
  for (const s of sentenceList) {
    const n = countWordsIn(text, s.start, s.end);
    if (n > longestSentenceWords) longestSentenceWords = n;
  }

  return {
    words,
    characters: visible.characters,
    charactersNoSpaces: visible.charactersNoSpaces,
    sentences,
    paragraphs: countParagraphs(text),
    readingTimeMinutes: minutesFor(words, readingWpm),
    uniqueWords: unique.size,
    lines: countLines(text),
    letters: tally.letters,
    cyrillic: tally.cyrillic,
    latin: tally.latin,
    digits: tally.digits,
    spaces: tally.spaces,
    punctuation: tally.punctuation,
    syllables,
    longestSentenceWords,
    averageWordLength: round2((tally.letters + tally.digits) / words),
    averageSentenceWords: sentences ? round2(words / sentences) : 0,
    speakingTimeMinutes: minutesFor(words, speakingWpm),
    unspaced: isUnspacedText(text, tally),
  };
}

/**
 * "exam" is words by the rules of the Russian school exams (see countExamWords), "essay" is
 * words without what a limit leaves out (see countEssayWords).
 */
export type TargetUnit = "words" | "characters" | "noSpaces" | "exam" | "essay";

export interface TargetProgress {
  /** Units counted so far. */
  used: number;
  /** Units still missing; negative when the text is over the target. */
  left: number;
  /** 0–100, capped, for a progress bar. */
  percent: number;
  over: boolean;
  reached: boolean;
}

/**
 * Progress towards a length target in words or characters (with or without spaces).
 * `ownWords` is the count the "exam" and "essay" units measure. For ranges and minimums see
 * parseGoal and goalProgress.
 */
export function targetProgress(
  result: WordCountResult,
  target: number,
  unit: TargetUnit,
  ownWords = 0,
): TargetProgress | null {
  if (!Number.isFinite(target) || target <= 0) return null;
  const used =
    unit === "words"
      ? result.words
      : unit === "noSpaces"
        ? result.charactersNoSpaces
        : unit === "exam" || unit === "essay"
          ? ownWords
          : result.characters;
  const left = target - used;
  return {
    used,
    left,
    percent: Math.min(100, (used / target) * 100),
    over: left < 0,
    reached: left <= 0,
  };
}
