/**
 * Word cloud from a text: what to count (words, phrases, whole answers, a ready list), and a
 * layout that places the words on a spiral, biggest first, without overlaps.
 */

import { STOP_WORDS } from "../text/_stop-words.js";
import { letterCount, textCompare } from "./_word-cloud-count.js";

export {
  type CloudCounts,
  type CloudEntry,
  type CloudMode,
  type CloudOptions,
  type LetterCase,
  MAX_LABEL,
  buildCloud,
  cleanAnswer,
  parseExclude,
} from "./_word-cloud-count.js";
export {
  type ListOptions,
  type WeightedList,
  formatWeightedList,
  looksLikeWeightedList,
  parseWeightedList,
} from "./_word-cloud-list.js";
export {
  type StopChoice,
  type StopLanguage,
  STOP_LANGUAGES,
  STOP_LISTS,
  detectStopLanguages,
} from "./_word-cloud-stop-words.js";
export {
  type CloudLayout,
  type CloudLayoutOptions,
  type CloudPlacement,
  type CloudRect,
  type CloudRotation,
  type CloudScale,
  type InkBox,
  cloudFontSize,
  layoutCloud,
  sizeShare,
} from "./_word-cloud-layout.js";
export {
  type CloudShape,
  type Point,
  type ShapeMask,
  CLOUD_SHAPES,
  MASK_CELL,
  maskFromCells,
  polygonArea,
  shapeAspect,
  shapeMask,
  shapeOutline,
} from "./_word-cloud-shapes.js";
export { traceContours } from "./_word-cloud-outline.js";
export {
  type ColorBy,
  type PaletteName,
  CLOUD_PALETTES,
  contrast,
  luminance,
  paletteColor,
  parseHex,
  readableColor,
  requiredContrast,
} from "./_word-cloud-color.js";
export { type StemLookup, dictionaryStems } from "../text/_unique-words.js";
export { Hunspell } from "../text/_hunspell.js";

export interface WordCloudEntry {
  word: string;
  count: number;
  /** Normalized 0..1, where 1 is the most frequent word */
  weight: number;
}

export interface WordCloudResult {
  entries: WordCloudEntry[];
  totalWords: number;
  uniqueWords: number;
}

export interface WordCloudOptions {
  /** Maximum number of distinct words to keep, ranked by frequency */
  maxWords?: number;
  /** Minimum word length (letters/digits only, ignoring internal punctuation) to include */
  minWordLength?: number;
  /** Drop common English and Russian function words (the, and, of, и, в, на, ...) */
  excludeStopWords?: boolean;
  caseSensitive?: boolean;
  /**
   * Locale (BCP 47) used to break ties alphabetically. Default: the host's default locale,
   * so tie order can differ between machines; pass a locale for reproducible output.
   */
  locale?: string | string[];
}

/** Stop-word check, case-insensitive and with typographic apostrophes (’) read as '. */
function isStopWord(word: string): boolean {
  const w = word.toLowerCase().replace(/’/g, "'");
  return STOP_WORDS.has(w) || STOP_WORDS.has(w.replace(/ё/g, "е"));
}

/** Plain word counts of a text. `buildCloud` does the same with more options. */
export function buildWordCloud(text: string, options: WordCloudOptions = {}): WordCloudResult {
  const {
    maxWords = 60,
    minWordLength = 2,
    excludeStopWords = true,
    caseSensitive = false,
    locale,
  } = options;
  const compare = textCompare(locale);

  // Combining marks (stress marks, decomposed accents) stay inside the word.
  const matches =
    text.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’-][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu) ?? [];
  const words = matches
    .map((w) => (caseSensitive ? w : w.toLowerCase()))
    .filter((w) => letterCount(w) >= Math.max(1, minWordLength))
    .filter((w) => !excludeStopWords || !isStopWord(w));

  if (words.length === 0) {
    return { entries: [], totalWords: 0, uniqueWords: 0 };
  }

  // «ещё» and «еще» are one word spelled two ways: count them together under ё → е and
  // show the spelling the text uses most (the first one seen on a tie).
  const counts = new Map<string, { count: number; forms: Map<string, number> }>();
  for (const word of words) {
    const key = word.replace(/ё/g, "е").replace(/Ё/g, "Е");
    let slot = counts.get(key);
    if (!slot) {
      slot = { count: 0, forms: new Map() };
      counts.set(key, slot);
    }
    slot.count += 1;
    slot.forms.set(word, (slot.forms.get(word) ?? 0) + 1);
  }

  const shown = (forms: Map<string, number>): string => {
    let best = "";
    let bestCount = 0;
    for (const [form, n] of forms) {
      if (n > bestCount) {
        best = form;
        bestCount = n;
      }
    }
    return best;
  };

  const sorted: Array<[string, number]> = [...counts.values()]
    .map((slot): [string, number] => [shown(slot.forms), slot.count])
    .sort((a, b) => b[1] - a[1] || compare(a[0], b[0]));
  const top = sorted.slice(0, Math.max(1, Math.round(maxWords)));
  const maxCount = top[0]?.[1] ?? 1;

  const entries: WordCloudEntry[] = top.map(([word, count]) => ({
    word,
    count,
    weight: count / maxCount,
  }));

  return { entries, totalWords: words.length, uniqueWords: sorted.length };
}
