/**
 * What a spelling slip costs: the likelier the slip, the cheaper. Used to rank the words a
 * misspelling may stand for, in English and Russian.
 */

type Lang = "en" | "ru";

/** Keyboard rows; keys next to each other get hit by mistake. */
const KEYBOARD: Record<Lang, readonly string[]> = {
  en: ["qwertyuiop", "asdfghjkl", "zxcvbnm"],
  ru: ["йцукенгшщзхъ", "фывапролджэ", "ячсмитьбю"],
};

const VOWELS: Record<Lang, string> = { en: "aeiouy", ru: "аеёиоуыэюя" };

/** Vowels that sound alike without stress, the commonest spelling mistake. */
const UNSTRESSED: Record<Lang, readonly string[]> = {
  en: ["aeio"],
  ru: ["ао", "еияёэ", "ыи"],
};

/**
 * Consonants that sound alike and get swapped in writing: voiced/voiceless pairs and
 * sibilants in Russian (зделать → сделать, конешно → конечно).
 */
const SOUND_ALIKE: Record<Lang, readonly string[]> = {
  en: ["ck", "sz", "cs"],
  ru: ["бп", "вф", "гкх", "дт", "жшщ", "зсц", "чщш"],
};

/** Prices, tuned on lists of real misspellings; `rarity` is one halving of the frequency. */
export const COST = {
  swap: 2,
  extra: 3.2,
  extraDouble: 2,
  missing: 3.1,
  missingDouble: 2,
  apostrophe: 1.2,
  /** Russian ь and ъ, forgotten or added. */
  sign: 1.6,
  vowel: 2.6,
  /** English vowels are mixed up less than Russian ones: they are stressed more often. */
  unstressed: { en: 2.2, ru: 1.8 },
  /** English silent e at the end, forgotten: stor, agre. */
  silentE: 2,
  /** Russian о for ё after ж, ш, ч, щ and the other way round: пришол, девчёнка. */
  afterSibilant: 0.8,
  alike: 2.6,
  nearKey: 3,
  other: 3.8,
  /** Two words run together. */
  split: 4.2,
  /** A slip the dictionary itself lists (REP in the .aff file). */
  rep: 1,
  /** Added to an edit of the first letter, which people rarely get wrong. */
  first: 0.8,
  /** Added for every edit after the first. */
  second: 0.6,
  rarity: 0.34,
};

/** Most letters two words may differ in length by to be compared. */
const REACH = 2;
const MAX_LENGTH = 64;

const yo = (c: string) => (c === "ё" ? "е" : c);

/** Costs of single slips and of the whole way from one word to another, for one language. */
export class Slips {
  readonly vowels: string;
  private readonly rows = [0, 1, 2].map(() => new Float64Array(MAX_LENGTH + 1));
  private readonly near = new Set<string>();

  constructor(private readonly lang: Lang) {
    this.vowels = VOWELS[lang];
    const rows = KEYBOARD[lang];
    rows.forEach((row, r) => {
      for (let i = 0; i < row.length; i++) {
        for (const other of [row[i + 1], rows[r + 1]?.[i], rows[r + 1]?.[i - 1]]) {
          if (other) this.near.add(row[i] + other).add(other + row[i]);
        }
      }
    });
  }

  /** Vowels `c` is confused with in an unstressed syllable. */
  soundalikes(c: string): string[] {
    return [...(UNSTRESSED[this.lang].find((g) => g.includes(c)) ?? "")].filter((v) => v !== c);
  }

  isVowel(c: string): boolean {
    return this.vowels.includes(c);
  }

  /** Letters `i` and `i + 1` of the typed word are in the wrong order. */
  swap(i: number): number {
    return COST.swap + (i === 0 ? COST.first : 0);
  }

  /** Letter `i` of the typed word should not be there. */
  extra(word: string, i: number): number {
    const c = word[i];
    const doubled = c === word[i - 1] || c === word[i + 1];
    let cost = doubled ? COST.extraDouble : COST.extra;
    if (c === "ь" || c === "ъ") cost = COST.sign;
    else if (c === "'") cost = COST.apostrophe;
    return cost + (i === 0 && !doubled ? COST.first : 0);
  }

  /** `c` is missing before letter `i` of the typed word. */
  missing(word: string, i: number, c: string): number {
    const doubled = c === word[i - 1] || c === word[i];
    let cost = doubled ? COST.missingDouble : COST.missing;
    if (c === "ь" || c === "ъ") cost = COST.sign;
    else if (c === "'") cost = COST.apostrophe;
    else if (c === "e" && i === word.length && !doubled) cost = COST.silentE;
    return cost + (i === 0 && !doubled ? COST.first : 0);
  }

  /** Letter `i` of the typed word stands for `c`. */
  wrong(word: string, i: number, c: string): number {
    const typed = word[i];
    const alike = (groups: readonly string[]) =>
      groups.some((g) => g.includes(c) && g.includes(typed));
    const sibilantBefore = this.lang === "ru" && i > 0 && "жшчщ".includes(word[i - 1]);
    let cost = COST.other;
    if (sibilantBefore && "оё".includes(c) && "оёе".includes(typed)) cost = COST.afterSibilant;
    else if (alike(UNSTRESSED[this.lang])) cost = COST.unstressed[this.lang];
    else if (this.isVowel(typed) && this.isVowel(c)) cost = COST.vowel;
    // A prefix by ear (зделать) is as common as a slip further on.
    else if (alike(SOUND_ALIKE[this.lang])) return COST.alike;
    else if (this.near.has(typed + c)) cost = COST.nearKey;
    return cost + (i === 0 ? COST.first : 0);
  }

  /**
   * Cheapest way from the typed word to `right`, or Infinity when it costs more than
   * `limit`. ё and е are one letter.
   */
  distance(typed: string, right: string, limit: number): number {
    const n = typed.length;
    const m = right.length;
    if (Math.abs(n - m) > REACH || m > MAX_LENGTH || n > MAX_LENGTH)
      return Number.POSITIVE_INFINITY;
    let [before, prev, row] = this.rows;
    prev.fill(Number.POSITIVE_INFINITY, 0, m + 1);
    prev[0] = 0;
    let bestBefore = 0;
    for (let j = 1; j <= Math.min(m, REACH); j++) {
      prev[j] = prev[j - 1] + this.missing(typed, 0, right[j - 1]) + COST.second;
    }
    for (let i = 1; i <= n; i++) {
      const extra = this.extra(typed, i - 1) + COST.second;
      const t = yo(typed[i - 1]);
      row.fill(Number.POSITIVE_INFINITY, 0, m + 1);
      let best = Number.POSITIVE_INFINITY;
      // Only near the diagonal: further away the words differ in length by too much.
      for (let j = Math.max(0, i - REACH); j <= Math.min(m, i + REACH); j++) {
        let d = prev[j] + extra;
        if (j > 0) {
          const c = right[j - 1];
          const same = t === yo(c);
          if (same) d = Math.min(d, prev[j - 1]);
          else if (prev[j - 1] < d) {
            d = Math.min(d, prev[j - 1] + this.wrong(typed, i - 1, c) + COST.second);
          }
          if (row[j - 1] < d) d = Math.min(d, row[j - 1] + this.missing(typed, i, c) + COST.second);
          if (!same && i > 1 && j > 1 && typed[i - 1] === right[j - 2] && typed[i - 2] === c) {
            d = Math.min(d, before[j - 2] + this.swap(i - 2) + COST.second);
          }
        }
        row[j] = d;
        if (d < best) best = d;
      }
      // A swap reaches two rows back, so both must be too far.
      if (Math.min(best, bestBefore) - COST.second > limit) return Number.POSITIVE_INFINITY;
      bestBefore = best;
      [before, prev, row] = [prev, row, before];
    }
    const total = Math.max(0, prev[m] - COST.second);
    return total > limit + 1e-6 ? Number.POSITIVE_INFINITY : total;
  }
}
