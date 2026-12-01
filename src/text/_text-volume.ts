/**
 * Converts the volume of a text between characters, words, pages and sentences with averages
 * measured on a corpus ("1500 characters is about 228 words"). An estimate by nature: the
 * caller passes the averages and shows them.
 */

export type VolumeUnit = "characters" | "noSpaces" | "words" | "pages" | "sentences";

export interface VolumeRatios {
  /** Characters with spaces per word. */
  perWord: number;
  /** Characters without spaces per word. */
  perWordNoSpaces: number;
  /** Words per sentence. */
  perSentence: number;
  /**
   * Words on a page, when pages are measured in words (an English page is named by its type
   * and spacing). Without them the pages are the Russian ones, in characters.
   */
  pageWords?: number;
  densePageWords?: number;
}

export interface Volume {
  characters: number;
  noSpaces: number;
  words: number;
  sentences: number;
  /**
   * Translation pages of 1800 characters with spaces (A4, 14 pt, 1.5 spacing is about the
   * same), or pages of `pageWords`.
   */
  pages: number;
  /** A4 pages set in 12 pt with single spacing, 3750 characters, or of `densePageWords`. */
  densePages: number;
}

/** Characters with spaces on a translation page. */
export const PAGE_CHARACTERS = 1800;
/** Characters with spaces on an A4 page in 12 pt type with single spacing (3500–4000). */
export const DENSE_PAGE_CHARACTERS = 3750;

/** Converts `value` of `unit`; null for a value that is not a positive finite number. */
export function convertVolume(
  value: number,
  unit: VolumeUnit,
  ratios: VolumeRatios,
): Volume | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  let words: number;
  switch (unit) {
    case "characters":
      words = value / ratios.perWord;
      break;
    case "noSpaces":
      words = value / ratios.perWordNoSpaces;
      break;
    case "pages":
      words = ratios.pageWords
        ? value * ratios.pageWords
        : (value * PAGE_CHARACTERS) / ratios.perWord;
      break;
    case "sentences":
      words = value * ratios.perSentence;
      break;
    default:
      words = value;
  }
  const characters = words * ratios.perWord;
  return {
    characters,
    noSpaces: words * ratios.perWordNoSpaces,
    words,
    sentences: words / ratios.perSentence,
    pages: ratios.pageWords ? words / ratios.pageWords : characters / PAGE_CHARACTERS,
    densePages: ratios.densePageWords
      ? words / ratios.densePageWords
      : characters / DENSE_PAGE_CHARACTERS,
  };
}

export interface ParsedVolume {
  value: number;
  /** Null when the text names no unit. */
  unit: VolumeUnit | null;
}

/**
 * Reads "1500", "1 500 символов", "3,5 тыс. знаков без пробелов", "10к", "2 страницы",
 * "250 слов", "12 предложений", "1,700 characters", "7k characters without spaces". Null when
 * there is no number at the start or when what follows the number is not understood. A comma
 * is a decimal one, except before every three digits in English.
 */
export function parseVolume(input: string, lang: "en" | "ru" = "ru"): ParsedVolume | null {
  let text = input.trim().toLowerCase().replace(/ё/g, "е");
  if (lang === "en") text = text.replace(/^\d{1,3}(?:,\d{3})+(?!\d)/, (n) => n.replace(/,/g, ""));
  const m = /^(\d[\d\s]*(?:[.,]\d+)?)\s*(тыс(?:яч[аи]?)?\.?|к(?![а-я])|k(?![a-z]))?\s*(.*)$/u.exec(
    text,
  );
  if (!m) return null;
  const value = Number(m[1].replace(/\s/g, "").replace(",", ".")) * (m[2] ? 1000 : 1);
  if (!Number.isFinite(value) || value <= 0) return null;
  const rest = m[3];
  if (rest === "") return { value, unit: null };
  if (!/^[а-яa-z(]/.test(rest)) return null;
  if (/^(?:слов|words?\b)/.test(rest)) return { value, unit: "words" };
  if (/^(?:страниц|стр(?![а-я])|лист|pages?\b)/.test(rest)) return { value, unit: "pages" };
  if (/^(?:предложен|sentences?\b)/.test(rest)) return { value, unit: "sentences" };
  if (/^(?:символ|знак|збп|букв|char|letters?\b)/.test(rest)) {
    const bare = /без пробел|збп|^букв|without spaces?|no spaces?|^letter/.test(rest);
    return { value, unit: bare ? "noSpaces" : "characters" };
  }
  return null;
}
