import { EN_EXTRA_WORDS, EN_FIXES, EN_MODERN_WORDS } from "./_en-words.js";
/**
 * Spell checking for English and Russian against Hunspell dictionaries that the caller
 * supplies as text; no dictionary is bundled.
 *
 * belun.app uses en_US from SCOWL (size 60, ~49 000 stems) and ru_RU by Alexander Lebedev
 * (~146 000 stems), the files of the `dictionary-en` and `dictionary-ru` npm packages, and
 * loads them only for the languages a text actually contains; this module is pure and
 * takes them as strings.
 *
 * What is checked: words in Latin script against English, words in Cyrillic against
 * Russian. Skipped: numbers and anything containing a digit, URLs, e-mail addresses and
 * domain names, words of one or two letters, ALL-CAPS abbreviations, CamelCase names, and
 * capitalised words in the middle of a sentence that the dictionary does not know (names),
 * unless a common name or a long common word is one slip away (Febuary, Маскве).
 * ё and е are interchangeable, as in everyday Russian writing. Words younger than
 * the dictionaries (нейросеть, backend) are added in every form, see _ru-words.ts and
 * _en-words.ts.
 *
 * `checkText` adds what a dictionary cannot see: -тся/-ться, joined and hyphenated spelling,
 * the surest commas, spacing and letters from the wrong alphabet, see _text-rules.ts.
 *
 * Case mapping uses `toLowerCase`/`toUpperCase`, which do not depend on the host locale
 * (no Turkish dotless-i surprises), and suggestions that tie are ordered with a collator
 * for the speller's own language, so the output is the same on every machine. Time
 * budgets read an injectable clock (`now`, default `performance.now()`).
 */
import { Hunspell } from "./_hunspell.js";
import { RU_FIXES, RU_INVARIABLE, RU_MODERN_WORDS, RU_OBSOLETE } from "./_ru-words.js";
import { COST, Slips } from "./_spell-slips.js";
import { RULE_KIND, type TextIssue, findRuleIssues, withoutOverlaps } from "./_text-rules.js";
import { frequencyKey, parseFrequencies } from "./_word-frequency.js";

export {
  type IssueKind,
  type RuleId,
  type TextIssue,
  RULE_KIND,
  applyFixes,
} from "./_text-rules.js";

export type SpellLang = "en" | "ru";

export interface MisspelledWord {
  word: string;
  offset: number;
  length: number;
  suggestions: string[];
  lang: SpellLang;
  /** The first suggestion is a guess: another one is nearly as likely. */
  unsure?: boolean;
  /** Suggestions not worked out yet because the time budget ran out (see `deadline`). */
  pending?: boolean;
}

export interface SpellCheckResult {
  misspelled: MisspelledWord[];
  misspelledCount: number;
  /** Words looked at: every word with a letter in it, except those in an unloaded language. */
  checkedWords: number;
  /** Words in a language whose dictionary was not supplied (or in another script). */
  skippedWords: number;
  /**
   * The part of `skippedWords` that is English or Russian but was not checked because
   * that language's speller was not supplied (its dictionary did not load), per language.
   * The rest of `skippedWords` is in other alphabets.
   */
  unloaded: Partial<Record<SpellLang, number>>;
}

export interface Speller {
  readonly lang: SpellLang;
  /** True when the word (as typed, case-insensitively for capitalised words) is known. */
  correct(word: string): boolean;
  /**
   * Up to `max` corrections, best first, in the same capitalisation as `word`. With a
   * `deadline` (a value of the clock `now`, by default `performance.now()`) the search
   * stops there and returns the best found so far: a long unknown word can take a second
   * to search exhaustively. Words longer than {@link MAX_SUGGEST_LENGTH} get none.
   */
  suggest(word: string, max?: number, deadline?: number, now?: () => number): string[];
  /** Corrections for a capitalised word that may be a name; none when it looks like one. */
  nameFixes(word: string, max?: number): Proposal;
  /** The same suggestions, and whether the first one is far enough ahead to apply unseen. */
  propose(word: string, max?: number, deadline?: number, now?: () => number): Proposal;
}

/** Corrections for a word; `sure` when the first one stands out. */
export interface Proposal {
  suggestions: string[];
  sure: boolean;
}

/** A clock in milliseconds; the default reads `performance.now()`. */
export type Clock = () => number;

const defaultClock: Clock = () => performance.now();

/**
 * Longest word (in UTF-16 code units) that gets suggestions. Real words are far shorter;
 * the edit search is quadratic in the word length, so a pasted run of letters would
 * otherwise stall the page.
 */
export const MAX_SUGGEST_LENGTH = 64;

const ALPHABET: Record<SpellLang, string> = {
  en: "esianrtolcdugmphbyfvkwzjxq'",
  ru: "оеаинтсрвлкмдпуяыьгзбчйхжшюцщэфъё",
};
/** Dictionary lookups between two clock reads in `suggest` (reading the clock is not free). */
const LOOKUPS_PER_CLOCK_CHECK = 500;

/** Bands a pair of words is rarer by: band 0 is about once in 2^5 words. */
const PAIR_BANDS = 5;

/** Most lookups spent on two slips away from a word the common words do not explain. */
const LAST_RESORT_LOOKUPS = 25000;

/** Bands a word that is not in the list is rarer by than the last line of the list. */
const UNLISTED_BANDS = 4;

/** Russian spellings by ear, replaced in any part of a word (щитать, севодня, учица). */
const RU_BY_EAR: readonly (readonly [string, string])[] = [
  ["щ", "сч"],
  ["щ", "зч"],
  ["сч", "щ"],
  ["ово", "ого"],
  ["ова", "ого"],
  ["ево", "его"],
  ["ева", "его"],
  ["ца", "тся"],
  ["ца", "ться"],
  ["цца", "тся"],
  ["цца", "ться"],
];

/** Words of one or two letters that may stand alone when a run-together word is split. */
const SHORT_WORDS: Record<SpellLang, ReadonlySet<string>> = {
  en: new Set([
    "a",
    "i",
    "an",
    "as",
    "at",
    "be",
    "by",
    "do",
    "go",
    "if",
    "in",
    "is",
    "it",
    "me",
    "my",
    "no",
    "of",
    "on",
    "or",
    "so",
    "to",
    "up",
    "us",
    "we",
  ]),
  ru: new Set([
    "а",
    "в",
    "и",
    "к",
    "о",
    "с",
    "у",
    "я",
    "во",
    "до",
    "за",
    "из",
    "ко",
    "на",
    "не",
    "ни",
    "но",
    "об",
    "он",
    "от",
    "по",
    "со",
    "то",
    "ты",
    "мы",
    "вы",
  ]),
};

/**
 * Fix all takes the first suggestion only when the second one scores this much worse. Closer
 * candidates are a guess («помощ»: помощь or помощи), so the choice is left to the reader.
 */
const SURE_MARGIN = 1.2;
/** A first suggestion that scores worse than this is a guess even when it is the only one. */
const SURE_LIMIT = 10;
/** The same for a capitalised word. */
const SURE_LIMIT_NAME = 8;

/** Second halves of hyphenated Russian words that are not words on their own. */
const RU_PARTICLES = new Set(["то", "либо", "нибудь", "ка", "таки", "кое", "де", "с"]);

// toUpperCase/toLowerCase use the Unicode default case mapping, whatever the host locale.
const isUpper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const isCapitalized = (s: string) =>
  s.length > 1 && isUpper(s.charAt(0)) && s.slice(1) === s.slice(1).toLowerCase();

/** Russian: every way of reading some of the е letters as ё (at most 4 of them). */
function yoVariants(word: string): string[] {
  const at: number[] = [];
  for (let i = 0; i < word.length && at.length < 4; i++) {
    if (word[i] === "е" || word[i] === "Е") at.push(i);
  }
  const out: string[] = [];
  for (let mask = 1; mask < 1 << at.length; mask++) {
    const chars = word.split("");
    at.forEach((pos, bit) => {
      if (mask & (1 << bit)) chars[pos] = chars[pos] === "е" ? "ё" : "Ё";
    });
    out.push(chars.join(""));
  }
  return out;
}

/** A word of the frequency list, with its set of letters for a quick comparison. */
interface CommonWord {
  word: string;
  lower: string;
  mask: number;
  /** The dictionary has it with a capital letter; worked out when first needed. */
  name?: boolean;
}

/** Capitalised words at least this long may be misspelled common words (Goverment). */
const WORD_NOT_NAME = 7;

/** What a slip in a name of `n` letters may cost; short names resemble each other. */
const nameLimit = (n: number) => (n <= 5 ? COST.swap : n === 6 ? COST.vowel : COST.missing);

const RU_WITH_PARTICLE =
  /^(кто|кого|кому|кем|что|чего|чему|чем|где|куда|откуда|когда|как|почему|зачем|отчего|сколько|как(?:ой|ая|ое|ие|их|им|ими|ого|ому|ую)|чей|чья|чьё|чьи)(то|либо|нибудь)$/;

function letterMask(word: string): number {
  let mask = 0;
  for (let i = 0; i < word.length; i++) mask |= 1 << (word.charCodeAt(i) & 31);
  return mask;
}

function bitCount(mask: number): number {
  let n = 0;
  for (let rest = mask; rest !== 0; rest &= rest - 1) n++;
  return n;
}

class HunspellSpeller implements Speller {
  private readonly alphabet: string;
  private readonly slips: Slips;
  /** Band of every common word (0 is the commonest); empty without a list. */
  private readonly bands = new Map<string, number>();
  /** Words of the list that are usually written with ё, by their spelling with е. */
  private readonly withYo = new Map<string, string>();
  /** Band of the words that are not in the list. */
  private readonly rareBand: number;
  /** The words of the list by length, for the search two slips away. */
  private readonly byLength = new Map<number, CommonWord[]>();
  private readonly collator: Intl.Collator;

  constructor(
    readonly lang: SpellLang,
    private readonly hun: Hunspell,
    frequencies: string,
  ) {
    this.alphabet = ALPHABET[lang];
    this.slips = new Slips(lang);
    let last = 0;
    for (const [word, band] of parseFrequencies(frequencies)) {
      last = Math.max(last, band);
      const key = frequencyKey(word);
      this.bands.set(key, band);
      if (key !== word) this.withYo.set(key, word);
      const lower = word.toLowerCase();
      const entry = { word, lower, mask: letterMask(frequencyKey(lower)) };
      const list = this.byLength.get(word.length);
      if (list) list.push(entry);
      else this.byLength.set(word.length, [entry]);
    }
    this.rareBand = this.bands.size ? last + UNLISTED_BANDS : 0;
    this.collator = new Intl.Collator(lang);
    for (const [like, words] of Object.entries(lang === "ru" ? RU_MODERN_WORDS : EN_MODERN_WORDS)) {
      for (const word of words.split(" ")) hun.addLike(word, like);
    }
    // Only next to a real dictionary: a test dictionary of five words stays as given.
    if (lang === "ru" && hun.hasStem("код")) {
      for (const word of RU_INVARIABLE) hun.addWord(word);
      for (const word of RU_OBSOLETE) hun.removeStem(word);
    }
    if (lang === "en" && hun.hasStem("snapshot")) {
      for (const word of EN_EXTRA_WORDS) hun.addWord(word);
    }
  }

  /**
   * The dictionary spelling of `word` in this exact case, or null. With `yo`, a Russian
   * word written with е where the dictionary has ё is found too (ru_RU lists most such
   * pairs itself; this catches the rest). Suggestions skip it: it multiplies the lookups.
   */
  private form(word: string, yo: boolean): string | null {
    if (this.hun.check(word)) return word;
    if (yo && this.lang === "ru" && /[еЕ]/.test(word)) {
      for (const v of yoVariants(word)) if (this.hun.check(v)) return v;
    }
    return null;
  }

  /** Case-tolerant lookup: "The" is "the", "NASA" may be "NASA", "Nasa" or "nasa". */
  private known(word: string, yo = true): string | null {
    const w = this.hun.normalize(word);
    const exact = this.form(w, yo);
    if (exact) return exact;
    const lower = w.toLowerCase();
    if (lower === w) return null;
    if (isCapitalized(w)) return this.form(lower, yo);
    if (isUpper(w)) return this.form(lower, yo) ?? this.form(capitalize(lower), yo);
    return this.form(lower, yo);
  }

  correct(word: string): boolean {
    return this.known(word) !== null;
  }

  suggest(word: string, max = 3, deadline?: number, now: Clock = defaultClock): string[] {
    return this.propose(word, max, deadline, now).suggestions;
  }

  propose(word: string, max = 3, deadline?: number, now: Clock = defaultClock): Proposal {
    const typed = this.hun.normalize(word);
    if (typed.length > MAX_SUGGEST_LENGTH) return { suggestions: [], sure: false };
    const base = typed.toLowerCase();
    const listed = this.listed(base);
    const scores = new Map<string, number>();
    let budget = 60000;
    let sinceClock = 0;
    let timedOut = false;

    const consider = (cand: string, cost: number) => {
      if (budget-- <= 0 || cand === base || !cand) return;
      if (deadline !== undefined && ++sinceClock >= LOOKUPS_PER_CLOCK_CHECK) {
        sinceClock = 0;
        if (now() > deadline) {
          budget = 0; // out of time: keep what was found, stop looking
          timedOut = true;
          return;
        }
      }
      let found: string | null;
      if (cand.includes(" ")) {
        const short = SHORT_WORDS[this.lang];
        const parts = cand.split(" ");
        found = parts.every((p) => (p.length > 2 || short.has(p)) && this.known(p, false))
          ? cand
          : null;
      } else {
        found = this.known(cand, false);
      }
      if (!found || !this.hun.suggestable(found)) return;
      if (found.toLowerCase() === base) return;
      const score = cost + this.rarity(found);
      const prev = scores.get(found);
      if (prev === undefined || score < prev) scores.set(found, score);
    };

    const n = base.length;
    const slips = this.slips;
    const edits: string[] = [];

    // Known typing slips from the dictionary (en_US: "alot" → "a lot", ei/ie …).
    for (const [from, to] of this.lang === "ru" ? RU_BY_EAR : this.hun.rep) {
      let at = base.indexOf(from);
      while (at >= 0) {
        const e = base.slice(0, at) + to.replace(/_/g, " ") + base.slice(at + from.length);
        consider(e, COST.rep);
        at = base.indexOf(from, at + 1);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      // Swapped neighbours: teh → the, recieve → receive.
      if (base[i] === base[i + 1]) continue;
      const e = base.slice(0, i) + base[i + 1] + base[i] + base.slice(i + 2);
      edits.push(e);
      consider(e, slips.swap(i));
    }
    for (let i = 0; i < n; i++) {
      // A letter too many; a doubled one is the likelier slip.
      const e = base.slice(0, i) + base.slice(i + 1);
      edits.push(e);
      consider(e, slips.extra(base, i));
    }
    for (let i = 0; i <= n; i++) {
      for (const c of this.alphabet) {
        // A letter missing: tomorow → tomorrow, dont → don't.
        const e = base.slice(0, i) + c + base.slice(i);
        edits.push(e);
        consider(e, slips.missing(base, i, c));
      }
    }
    for (let i = 0; i < n; i++) {
      for (const c of this.alphabet) {
        if (c === base[i] || c === "'") continue;
        // A wrong letter; a vowel for a vowel is the commonest (definately, харошая).
        const e = base.slice(0, i) + c + base.slice(i + 1);
        edits.push(e);
        consider(e, slips.wrong(base, i, c));
      }
    }
    // Two words run together: вообщем → в общем, alot → a lot.
    for (let i = 1; i < n; i++) consider(`${base.slice(0, i)} ${base.slice(i)}`, COST.split);

    // Two slips or more, among the common words.
    if (n >= 4 && listed.length === 0) {
      const limit = n >= 9 ? 9 : n >= 6 ? 7.5 : 6;
      const letters = letterMask(frequencyKey(base));
      for (let length = n - 2; length <= n + 2; length++) {
        for (const common of this.byLength.get(length) ?? []) {
          if (bitCount(common.mask ^ letters) > 5) continue;
          const cost = slips.distance(base, common.lower, limit);
          if (cost < Number.POSITIVE_INFINITY) consider(common.word, cost);
        }
      }
    }

    // Two wrong vowels in a rarer word — the unstressed-vowel slip that dominates Russian
    // spelling (малако → молоко, пашол → пошел).
    // Out of time before every likely word was seen: the best so far may be a wrong one.
    const cutShort = timedOut;
    const vowelAt: number[] = [];
    for (let i = 0; i < n && listed.length === 0; i++) if (slips.isVowel(base[i])) vowelAt.push(i);
    for (let a = 0; a < vowelAt.length; a++) {
      for (let b = a + 1; b < vowelAt.length; b++) {
        const [i, j] = [vowelAt[a], vowelAt[b]];
        for (const v of slips.soundalikes(base[i])) {
          const one = slips.wrong(base, i, v) + COST.second;
          for (const w of slips.soundalikes(base[j])) {
            consider(
              base.slice(0, i) + v + base.slice(i + 1, j) + w + base.slice(j + 1),
              one + slips.wrong(base, j, w),
            );
          }
        }
      }
    }

    // Nothing close yet: try two edits, but only the cheap kinds — a vowel swap or a
    // doubled letter — on top of every first edit.
    if (scores.size === 0 && listed.length === 0) {
      budget = Math.min(budget, LAST_RESORT_LOOKUPS);
      for (const e of edits) {
        if (budget <= 0) break;
        for (let i = 0; i < e.length; i++) {
          if (slips.isVowel(e[i])) {
            for (const v of slips.vowels) {
              if (v !== e[i]) consider(e.slice(0, i) + v + e.slice(i + 1), 7);
            }
          }
          if (e[i] === e[i + 1]) consider(e.slice(0, i) + e.slice(i + 1), 7.5);
          else consider(e.slice(0, i) + e[i] + e.slice(i), 7.5);
        }
      }
    }

    const sorted = [...scores.entries()].sort(
      (a, b) =>
        a[1] - b[1] ||
        Math.abs(a[0].length - n) - Math.abs(b[0].length - n) ||
        Number(b[0][0]?.toLowerCase() === base[0]) - Number(a[0][0]?.toLowerCase() === base[0]) ||
        this.collator.compare(a[0], b[0]),
    );
    // ru_RU lists many words both with ё and with е: offer one, the ё spelling unless the
    // frequency list says that people mean another word by it (небо, not нёбо).
    const byPlainE = new Map<string, [word: string, score: number]>();
    for (const [w, score] of sorted) {
      const key = frequencyKey(w);
      const prev = byPlainE.get(key);
      if (prev === undefined) byPlainE.set(key, [this.spelled(w), score]);
      else if (!this.bands.has(key) && !/[ёЁ]/.test(prev[0]) && /[ёЁ]/.test(w)) prev[0] = w;
    }
    const merged = [...byPlainE.values()];
    const ranked = [...listed, ...merged.map(([w]) => w)];
    const [first, second] = merged;
    // A capitalised word may be a name the dictionary does not know (Яндекс is not Индекс).
    const limit = isCapitalized(typed) ? SURE_LIMIT_NAME : SURE_LIMIT;
    const sure =
      listed.length > 0 ||
      (first !== undefined &&
        !cutShort &&
        first[1] <= limit &&
        (second === undefined || second[1] - first[1] >= SURE_MARGIN));

    const recase = (w: string) => {
      if (isCapitalized(typed) || (isUpper(typed) && typed.length === 1)) return capitalize(w);
      return isUpper(typed) ? w.toUpperCase() : w;
    };
    return { suggestions: [...new Set(ranked.map(recase))].slice(0, max), sure };
  }

  /** The spelling in use of a Russian word the dictionary has with е and with ё. */
  private spelled(word: string): string {
    const key = frequencyKey(word);
    return this.bands.has(key) ? (this.withYo.get(key) ?? word) : word;
  }

  /** Corrections written down in a table, for slips no search finds. */
  private listed(base: string): readonly string[] {
    const table = this.lang === "ru" ? RU_FIXES : EN_FIXES;
    if (Object.hasOwn(table, base)) return table[base];
    const particle = this.lang === "ru" && RU_WITH_PARTICLE.exec(base);
    return particle ? [`${particle[1]}-${particle[2]}`] : [];
  }

  /**
   * What a capitalised word the dictionary does not know was meant to be: a common name one
   * slip away (Amercia, Маскве), or a long common word. Nothing for a real name.
   */
  nameFixes(word: string, max = 3): Proposal {
    const base = this.hun.normalize(word).toLowerCase();
    const n = base.length;
    const listed = this.listed(base);
    if (listed.length) return { suggestions: listed.map(capitalize), sure: true };
    if (n < 4 || n > MAX_SUGGEST_LENGTH) return { suggestions: [], sure: false };
    const letters = letterMask(frequencyKey(base));
    const found: [string, number][] = [];
    for (let length = n - 1; length <= n + 1; length++) {
      for (const common of this.byLength.get(length) ?? []) {
        if (bitCount(common.mask ^ letters) > 3) continue;
        common.name ??= this.hun.check(capitalize(common.lower));
        const limit = common.name ? nameLimit(n) : n >= WORD_NOT_NAME ? COST.swap : -1;
        if (limit < 0) continue;
        const cost = this.slips.distance(base, common.lower, limit);
        if (cost < Number.POSITIVE_INFINITY)
          found.push([common.word, cost + this.rarity(common.word)]);
      }
    }
    found.sort((a, b) => a[1] - b[1] || this.collator.compare(a[0], b[0]));
    return { suggestions: found.slice(0, max).map(([w]) => capitalize(w)), sure: false };
  }

  /** How much being rare costs a candidate; two words are as rare as their product. */
  private rarity(word: string): number {
    if (!this.bands.size) return 0;
    const parts = word.split(" ");
    let band = PAIR_BANDS * (parts.length - 1);
    for (const part of parts) {
      band += part.length < 2 ? 0 : (this.bands.get(frequencyKey(part)) ?? this.rareBand);
    }
    return band * COST.rarity;
  }
}

/**
 * Builds a speller from the text of a Hunspell .aff and .dic file. With `frequencies` (see
 * _word-frequency.ts) suggestions are also ranked by how common the words are.
 */
export function createSpeller(
  lang: SpellLang,
  aff: string,
  dic: string,
  frequencies = "",
): Speller {
  return new HunspellSpeller(lang, new Hunspell(aff, dic), frequencies);
}

interface Token {
  word: string;
  offset: number;
  lang: SpellLang | null;
  sentenceStart: boolean;
}

/*
 * URLs, e-mail addresses and domain names are blanked before words are read. The three
 * patterns are tried at each position in this order, as one regex alternation would, but
 * by hand: tried by a plain global regex, a long run such as "a-a-a-…" or "x.y.z.…" is
 * rescanned from every position inside it, which is quadratic in its length.
 */
const URL_AT = /\b(?:https?:\/\/|ftp:\/\/|www\.)\S+/iuy;
/**
 * The local part starts where a run of characters other than whitespace and "@" starts:
 * a start further inside that run would reach the same "@", so it is never the leftmost.
 */
const EMAIL_AT = /(?<![^\s@])[^\s@]+@[^\s@]+\.[^\s@]+/iuy;
const DOMAIN_AT =
  /\b[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:com|org|net|ru|рф|io|dev|app|info|biz|edu|gov|uk|de|by|kz|ua|me|co|ai)\b/iuy;
/** Where a domain-name match can start (DOMAIN_AT without what follows the first letter). */
const DOMAIN_HEAD_AT = /\b[\p{L}\p{N}-]/iuy;
const DOMAIN_CHAR = /^[\p{L}\p{N}-]$/u;

/** End of the match of a sticky regex at `at`, or -1. */
function endOf(re: RegExp, text: string, at: number): number {
  re.lastIndex = at;
  return re.test(text) ? re.lastIndex : -1;
}

/**
 * Are two neighbouring characters part of one dotted name ("a-b.c")? A domain match that
 * fails from one position also fails from every later position of the same name, because
 * it can only reach the "." + TLD endings the earlier position could reach.
 */
function sameName(a: string, b: string): boolean {
  const da = DOMAIN_CHAR.test(a);
  const db = DOMAIN_CHAR.test(b);
  return (da && db) || (da && b === ".") || (a === "." && db);
}

/** Where the URLs, e-mail addresses and domain names of a text are. Linear time. */
function urlRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let nameTried = false; // a domain match was already tried in the current dotted name
  let prev = "";
  let i = 0;
  while (i < text.length) {
    const ch = String.fromCodePoint(text.codePointAt(i) as number);
    if (!sameName(prev, ch)) nameTried = false;
    let end = endOf(URL_AT, text, i);
    if (end < 0) end = endOf(EMAIL_AT, text, i);
    if (end < 0 && !nameTried && endOf(DOMAIN_HEAD_AT, text, i) >= 0) {
      nameTried = true;
      end = endOf(DOMAIN_AT, text, i);
    }
    if (end < 0) {
      prev = ch;
      i += ch.length;
      continue;
    }
    ranges.push([i, end]);
    const last = text.codePointAt(end - 1) as number;
    prev = String.fromCodePoint(
      last >= 0xdc00 && last <= 0xdfff ? (text.codePointAt(end - 2) as number) : last,
    );
    i = end;
  }
  return ranges;
}

/** The text with URLs, e-mail addresses and domain names replaced by spaces. */
function maskUrls(text: string): string {
  let out = "";
  let copied = 0;
  for (const [start, end] of urlRanges(text)) {
    out += text.slice(copied, start) + " ".repeat(end - start);
    copied = end;
  }
  return copied ? out + text.slice(copied) : text;
}

const WORD = /[\p{L}\p{M}\p{N}]+(?:['’\-‐][\p{L}\p{M}\p{N}]+)*/gu;

function scriptOf(word: string): SpellLang | null {
  if (/\p{Script=Cyrillic}/u.test(word)) return "ru";
  if (/\p{Script=Latin}/u.test(word)) return "en";
  return null;
}

/** Is the word the first one of a sentence (or of the text, or of a line)? */
function startsSentence(text: string, offset: number): boolean {
  for (let i = offset - 1; i >= 0; i--) {
    const c = text[i];
    if (/[\s"'«»“”„()[\]—–-]/.test(c)) {
      if (c === "\n") return true;
      continue;
    }
    return /[.!?…:;]/.test(c);
  }
  return true;
}

/** Splits text into words, blanking URLs and e-mail addresses so they are never read. */
export function tokenize(text: string): Token[] {
  const masked = maskUrls(text);
  const tokens: Token[] = [];
  for (const m of masked.matchAll(WORD)) {
    const word = m[0];
    if (/\p{N}/u.test(word)) continue;
    const offset = m.index ?? 0;
    tokens.push({
      word,
      offset,
      lang: scriptOf(word),
      sentenceStart: startsSentence(text, offset),
    });
  }
  return tokens;
}

/** The dictionaries a text needs: English for Latin words, Russian for Cyrillic ones. */
export function languagesIn(text: string): SpellLang[] {
  const out: SpellLang[] = [];
  if (/\p{Script=Latin}/u.test(text)) out.push("en");
  if (/\p{Script=Cyrillic}/u.test(text)) out.push("ru");
  return out;
}

export type SuggestionCache = Map<string, Proposal>;

export interface CheckOptions {
  /** Corrections worked out so far; pass the same map again to reuse them across checks. */
  cache?: SuggestionCache;
  /** Most suggestions per word. */
  maxSuggestions?: number;
  /**
   * Clock value (see `now`) after which new suggestions are left for later (`pending`),
   * so a long text with many unknown words is highlighted at once.
   */
  deadline?: number;
  /**
   * Most milliseconds spent on the suggestions for one word; the best found by then are
   * kept. Without it a long unknown word («маркетплейсами») is searched exhaustively,
   * which takes up to a second.
   */
  suggestTimeoutMs?: number;
  /** Words never flagged (the user's own list), in lower case. */
  ignore?: ReadonlySet<string>;
  /** Clock for `deadline` and `suggestTimeoutMs`, in milliseconds; default `performance.now()`. */
  now?: Clock;
}

export function checkSpelling(
  text: string,
  spellers: Partial<Record<SpellLang, Speller>>,
  options: CheckOptions = {},
): SpellCheckResult {
  const cache = options.cache ?? new Map<string, Proposal>();
  const max = options.maxSuggestions ?? 3;
  const now = options.now ?? defaultClock;
  const misspelled: MisspelledWord[] = [];
  let checkedWords = 0;
  let skippedWords = 0;
  const unloaded: Partial<Record<SpellLang, number>> = {};
  const verdicts = new Map<string, boolean>();

  const isKnown = (speller: Speller, word: string) => {
    const key = `${speller.lang}:${word}`;
    let ok = verdicts.get(key);
    if (ok === undefined) {
      ok = speller.correct(word);
      verdicts.set(key, ok);
    }
    return ok;
  };

  const flag = (speller: Speller, word: string, offset: number) => {
    const key = `${speller.lang}:${word}`;
    const found: MisspelledWord = {
      word,
      offset,
      length: word.length,
      suggestions: [],
      lang: speller.lang,
    };
    let proposal = cache.get(key);
    if (!proposal) {
      if (options.deadline !== undefined && now() > options.deadline) {
        misspelled.push({ ...found, pending: true });
        return;
      }
      const timeout = options.suggestTimeoutMs;
      proposal = speller.propose(
        word,
        max,
        timeout === undefined ? undefined : now() + timeout,
        now,
      );
      cache.set(key, proposal);
    }
    found.suggestions = proposal.suggestions;
    if (proposal.suggestions.length && !proposal.sure) found.unsure = true;
    misspelled.push(found);
  };

  /** A capitalised word inside a sentence: a name, unless it is a slip away from a known one. */
  const flagName = (speller: Speller, word: string, offset: number) => {
    const key = `name:${speller.lang}:${word}`;
    let fixes = cache.get(key);
    if (!fixes) {
      fixes = speller.nameFixes(word, max);
      cache.set(key, fixes);
    }
    const { suggestions, sure } = fixes;
    if (!suggestions.length) return;
    const found: MisspelledWord = {
      word,
      offset,
      length: word.length,
      suggestions,
      lang: speller.lang,
    };
    if (!sure) found.unsure = true;
    misspelled.push(found);
  };

  /** One word (or one part of a hyphenated word): decide whether to flag it. */
  const judge = (speller: Speller, word: string, offset: number, sentenceStart: boolean) => {
    const letters = word.replace(/['’]/g, "");
    if (letters.length < 3) return;
    if (isUpper(letters)) return; // NASA, ГОСТ
    if (isKnown(speller, word)) return;
    if (options.ignore?.has(word.toLowerCase())) return;
    const rest = word.slice(1);
    if (rest !== rest.toLowerCase()) return; // iPhone, McDonald, CamelCase
    if (isUpper(word.charAt(0)) && !sentenceStart) flagName(speller, word, offset);
    else flag(speller, word, offset);
  };

  for (const token of tokenize(text)) {
    const speller = token.lang ? spellers[token.lang] : undefined;
    if (!speller) {
      skippedWords++;
      if (token.lang) unloaded[token.lang] = (unloaded[token.lang] ?? 0) + 1;
      continue;
    }
    checkedWords++;
    const word = token.word.replace(/’/g, "'");
    if (!/[-‐]/.test(word)) {
      judge(speller, token.word, token.offset, token.sentenceStart);
      continue;
    }
    if (isKnown(speller, word) || options.ignore?.has(word.toLowerCase())) continue;
    // A hyphenated compound the dictionary does not list: check each part on its own.
    let at = 0;
    for (const part of token.word.split(/[-‐]/)) {
      const isParticle = speller.lang === "ru" && at > 0 && RU_PARTICLES.has(part.toLowerCase());
      // «Киево-Печерская», «Ямало-Ненецкий»: a stem, not a name.
      const isStem =
        speller.lang === "ru" &&
        /^\p{Lu}\p{Ll}+о$/u.test(part) &&
        /-./.test(token.word.slice(at + part.length));
      if (!isParticle && !isStem) {
        judge(speller, part, token.offset + at, at === 0 && token.sentenceStart);
      }
      at += part.length + 1;
    }
  }

  return {
    misspelled,
    misspelledCount: misspelled.length,
    checkedWords,
    skippedWords,
    unloaded,
  };
}

export interface TextCheckResult extends SpellCheckResult {
  /** Misspelled words and everything the rules found, in text order, without overlaps. */
  issues: TextIssue[];
}

/** The rule findings alone; pass them to `checkText` to reuse them between time slices. */
export function checkRules(
  text: string,
  spellers: Partial<Record<SpellLang, Speller>>,
): TextIssue[] {
  const lookup = (speller: Speller | undefined) =>
    speller ? (word: string) => speller.correct(word) : undefined;
  return findRuleIssues(text, {
    known: { ru: lookup(spellers.ru), en: lookup(spellers.en) },
    masked: urlRanges(text),
  });
}

/** Spelling and rules together. */
export function checkText(
  text: string,
  spellers: Partial<Record<SpellLang, Speller>>,
  options: CheckOptions & { rules?: readonly TextIssue[] } = {},
): TextCheckResult {
  const result = checkSpelling(text, spellers, options);
  const rules = options.rules ?? checkRules(text, spellers);
  const spelling = result.misspelled.map((m): TextIssue => {
    const issue: TextIssue = {
      kind: RULE_KIND.spelling,
      rule: "spelling",
      offset: m.offset,
      length: m.length,
      text: m.word,
      suggestions: m.suggestions,
      before: "",
    };
    if (m.pending) issue.pending = true;
    if (m.unsure) issue.unsure = true;
    return issue;
  });
  return { ...result, issues: withoutOverlaps([...spelling, ...rules]) };
}
