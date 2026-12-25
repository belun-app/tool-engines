/**
 * Turns any text into a URL slug. Cyrillic (Russian, Ukrainian, Belarusian, Bulgarian,
 * Kazakh, Serbian, Macedonian) and Greek are transliterated by the table of their language,
 * Latin diacritics are dropped, apostrophes inside words vanish, and every run of other
 * characters becomes one separator. Letters that have no Latin form here (Chinese, Arabic,
 * Hindi…) are listed in `unconverted` instead of disappearing without a word.
 */

export type SlugSeparator = "-" | "_" | ".";

/** Scheme for Russian letters. */
export type RussianScheme = "simple" | "passport" | "gost";

/** Cyrillic languages with a table of their own. */
export type CyrillicAlphabet = "ru" | "uk" | "be" | "bg" | "kk" | "sr" | "mk";

/** Non-Latin tables a slug can be built with. */
export type SlugAlphabet = CyrillicAlphabet | "el";

export interface SlugOptions {
  /** Character that joins words: `"-"` (default), `"_"` or `"."`. Any other value means `"-"`. */
  separator?: SlugSeparator;
  /** Lowercase the whole slug. Default `true`; pass `false` to keep the letter case. */
  lowercase?: boolean;
  /** Russian scheme: `"simple"` (default), `"passport"` (ICAO 9303) or `"gost"` (ГОСТ 7.79-2000 B). */
  scheme?: RussianScheme;
  /** Cyrillic language: `"auto"` (default, guessed from the letters) or a fixed one. */
  alphabet?: CyrillicAlphabet | "auto";
  /** Longest slug, cut at the last whole word. `0` or absent: no limit. */
  maxLength?: number;
  /** Drop articles, conjunctions and short prepositions (English, Russian, Ukrainian). */
  stopWords?: boolean;
  /** Keep letters that have no Latin form here (CJK, Arabic…) instead of dropping them. */
  keepUnicode?: boolean;
}

export interface SlugResult {
  slug: string;
  length: number;
  /** Non-Latin tables that were used, in the order they were met. */
  alphabets: SlugAlphabet[];
  /** Letters and digits with no Latin form here, each once, in the order they were met. */
  unconverted: string[];
  /** The slug was cut to `maxLength`. */
  truncated: boolean;
  /** Stop words that were dropped, as written in the text. */
  removedWords: string[];
}

const EMPTY: SlugResult = {
  slug: "",
  length: 0,
  alphabets: [],
  unconverted: [],
  truncated: false,
  removedWords: [],
};

// ---------------------------------------------------------------- Cyrillic tables

/** Russian, readable form common in URLs: х → h, ц → ts, щ → shch, й → y, ё → e, ъ ь vanish. */
const RU_SIMPLE: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

/** Russian foreign passports (ICAO Doc 9303): й → i, х → kh, ъ → ie, ю → iu, я → ia. */
const RU_PASSPORT: Record<string, string> = {
  ...RU_SIMPLE,
  й: "i",
  х: "kh",
  ъ: "ie",
  ю: "iu",
  я: "ia",
};

/**
 * ГОСТ 7.79-2000, system B, with its apostrophes dropped as a URL needs (ы y', э e' → y, e;
 * ъ ``, ь ` → nothing). ц is "c" before е, ё, и, й, ы, э, ю, я and "cz" elsewhere.
 */
const RU_GOST: Record<string, string> = {
  ...RU_SIMPLE,
  ё: "yo",
  й: "j",
  х: "x",
  ц: "cz",
  щ: "shh",
};

/** Ukrainian national transliteration (Cabinet of Ministers resolution No. 55, 2010). */
const UK: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "h",
  ґ: "g",
  д: "d",
  е: "e",
  є: "ie",
  ж: "zh",
  з: "z",
  и: "y",
  і: "i",
  ї: "i",
  й: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ь: "",
  ю: "iu",
  я: "ia",
};

/** At the start of a word these Ukrainian letters take their "y" form: Євген → Yevhen. */
const UK_WORD_START: Record<string, string> = { є: "ye", ї: "yi", й: "y", ю: "yu", я: "ya" };

/** Belarusian: the Russian table with г → h, х → kh, ё → io, і → i, ў → u (Магілёў → mahiliou). */
const BE: Record<string, string> = {
  ...RU_SIMPLE,
  г: "h",
  ё: "io",
  і: "i",
  ў: "u",
  х: "kh",
};

/** Bulgarian Transliteration Act (2009): ъ → a, щ → sht, ь → y, final -ия → -ia. */
const BG: Record<string, string> = {
  ...RU_SIMPLE,
  щ: "sht",
  ъ: "a",
  ь: "y",
};

/** Kazakh: the letters Russian lacks take their letter of the 2021 Latin alphabet, without marks. */
const KK: Record<string, string> = {
  ...RU_SIMPLE,
  ә: "a",
  ғ: "g",
  қ: "q",
  ң: "n",
  ө: "o",
  ұ: "u",
  ү: "u",
  һ: "h",
  і: "i",
};

/** Serbian: the Serbian Latin letter without its mark (ž → z, ć č → c), đ as "dj". */
const SR: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  ђ: "dj",
  е: "e",
  ж: "z",
  з: "z",
  и: "i",
  ј: "j",
  к: "k",
  л: "l",
  љ: "lj",
  м: "m",
  н: "n",
  њ: "nj",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  ћ: "c",
  у: "u",
  ф: "f",
  х: "h",
  ц: "c",
  ч: "c",
  џ: "dz",
  ш: "s",
};

/** Macedonian official romanization: ѓ → gj, ќ → kj, ѕ → dz, џ → dzh, ж → zh, ц → c. */
const MK: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  ѓ: "gj",
  е: "e",
  ж: "zh",
  з: "z",
  ѕ: "dz",
  и: "i",
  ј: "j",
  к: "k",
  л: "l",
  љ: "lj",
  м: "m",
  н: "n",
  њ: "nj",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  ќ: "kj",
  у: "u",
  ф: "f",
  х: "h",
  ц: "c",
  ч: "ch",
  џ: "dzh",
  ш: "sh",
};

/** A letter the chosen table lacks is looked up here: Russian first, then the others. */
const CYRILLIC_FALLBACK: Record<string, string> = {
  ...MK,
  ...SR,
  ...KK,
  ...BE,
  ...UK,
  ...RU_SIMPLE,
};

/** The letters of each alphabet, in alphabet order (for reference tables). */
export const ALPHABET_LETTERS: Record<SlugAlphabet, string> = {
  ru: "абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
  uk: "абвгґдеєжзиіїйклмнопрстуфхцчшщьюя",
  be: "абвгдеёжзійклмнопрстуўфхцчшыьэюя",
  bg: "абвгдежзийклмнопрстуфхцчшщъьюя",
  kk: "аәбвгғдеёжзийкқлмнңоөпрстуұүфхһцчшщъыіьэюя",
  sr: "абвгдђежзијклљмнњопрстћуфхцчџш",
  mk: "абвгдѓежзѕијклљмнњопрстќуфхцчџш",
  el: "αβγδεζηθικλμνξοπρστυφχψω",
};

function cyrillicTable(alphabet: CyrillicAlphabet, scheme: RussianScheme): Record<string, string> {
  switch (alphabet) {
    case "uk":
      return UK;
    case "be":
      return BE;
    case "bg":
      return BG;
    case "kk":
      return KK;
    case "sr":
      return SR;
    case "mk":
      return MK;
    default:
      return scheme === "passport" ? RU_PASSPORT : scheme === "gost" ? RU_GOST : RU_SIMPLE;
  }
}

/** Latin form of every letter of an alphabet, without the context rules (for tables). */
export function letterTable(
  alphabet: SlugAlphabet,
  scheme: RussianScheme = "simple",
): Array<[string, string]> {
  const table = alphabet === "el" ? GREEK : cyrillicTable(alphabet, scheme);
  return [...ALPHABET_LETTERS[alphabet]].map((ch) => [ch, table[ch] ?? ""]);
}

/**
 * Which Cyrillic language the text is in, from the letters only one of them uses:
 * ѓ ќ ѕ Macedonian; ђ ћ ј љ њ џ Serbian; ә ғ қ ң ө ұ ү һ Kazakh; ў, or і with ы э ё,
 * Belarusian; і ї є ґ Ukrainian; ъ before a consonant (България) Bulgarian; else Russian.
 */
export function detectCyrillic(text: string): CyrillicAlphabet {
  const t = text.toLowerCase();
  if (/[ѓќѕ]/.test(t)) return "mk";
  if (/[ђћјљњџ]/.test(t)) return "sr";
  if (/[әғқңөұүһ]/.test(t)) return "kk";
  if (/ў/.test(t) || (/і/.test(t) && /[ыэё]/.test(t) && !/[иїєґ]/.test(t))) return "be";
  if (/[ієїґ]/.test(t)) return "uk";
  if (/ъ[бвгджзйклмнпрстфхцчшщ]/.test(t) && !/[ыэё]/.test(t)) return "bg";
  return "ru";
}

const LETTER = /[\p{L}\p{M}]/u;
const CYRILLIC_CHAR = /\p{Script=Cyrillic}/u;
const GREEK_CHAR = /\p{Script=Greek}/u;
/** Russian letters after which ГОСТ 7.79 writes ц as "c" (its Latin form starts with e, i, y or j). */
const GOST_SOFT = /[еёийыэюя]/;

function isUpper(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const lower = ch.toLowerCase();
  return ch !== lower && ch === ch.toUpperCase();
}

/** Applies the case of the source letter to its Latin form: Ж → Zh, ЖУК → ZHUK. */
function withCase(mapped: string, ch: string, prev: string | undefined, next: string | undefined) {
  if (!mapped || ch === mapped || !isUpper(ch)) return mapped;
  if (isUpper(prev) || isUpper(next)) return mapped.toUpperCase();
  return mapped.charAt(0).toUpperCase() + mapped.slice(1);
}

function transliterateCyrillic(
  chars: string[],
  alphabet: CyrillicAlphabet,
  scheme: RussianScheme,
): string {
  const table = cyrillicTable(alphabet, scheme);
  const gost = alphabet === "ru" && scheme === "gost";
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch.charCodeAt(0) < 0x400 || !CYRILLIC_CHAR.test(ch)) {
      out += ch;
      continue;
    }
    const lower = ch.toLowerCase();
    const prev = chars[i - 1];
    const next = chars[i + 1];
    let mapped: string | undefined;
    if (alphabet === "uk") {
      if (lower in UK_WORD_START && (prev === undefined || !LETTER.test(prev))) {
        mapped = UK_WORD_START[lower];
      } else if (lower === "г" && prev?.toLowerCase() === "з") {
        mapped = "gh"; // зг → zgh, so it is not read as zh: Згорани → Zghorany
      }
    } else if (gost && lower === "ц") {
      mapped = next !== undefined && GOST_SOFT.test(next.toLowerCase()) ? "c" : "cz";
    } else if (
      alphabet === "bg" &&
      lower === "я" &&
      prev?.toLowerCase() === "и" &&
      (next === undefined || !LETTER.test(next))
    ) {
      mapped = "a"; // final -ия → -ia: България → Balgaria
    }
    if (mapped === undefined) {
      mapped =
        table[lower] ?? CYRILLIC_FALLBACK[lower] ?? CYRILLIC_FALLBACK[lower.normalize("NFD")[0]];
    }
    out += mapped === undefined ? ch : withCase(mapped, ch, prev, next);
  }
  return out;
}

// ---------------------------------------------------------------- Greek

/** Greek, as ELOT 743 transcribes it (the system of Greek passports). */
const GREEK: Record<string, string> = {
  α: "a",
  β: "v",
  γ: "g",
  δ: "d",
  ε: "e",
  ζ: "z",
  η: "i",
  θ: "th",
  ι: "i",
  κ: "k",
  λ: "l",
  μ: "m",
  ν: "n",
  ξ: "x",
  ο: "o",
  π: "p",
  ρ: "r",
  σ: "s",
  ς: "s",
  τ: "t",
  υ: "y",
  φ: "f",
  χ: "ch",
  ψ: "ps",
  ω: "o",
};

/** After α, ε, η the letter υ is "v" before these, "f" before anything else (αυτό → afto). */
const GREEK_VOICED = /[αεηιουωβγδζλμνρ]/;

interface GreekLetter {
  base: string;
  upper: boolean;
  diaeresis: boolean;
}

function greekLetter(ch: string | undefined): GreekLetter | null {
  if (ch === undefined || ch.charCodeAt(0) < 0x370 || !GREEK_CHAR.test(ch)) return null;
  const nfd = ch.normalize("NFD");
  const base = nfd[0].toLowerCase();
  if (!(base in GREEK)) return null;
  return { base, upper: isUpper(nfd[0]), diaeresis: nfd.includes("\u0308") };
}

function transliterateGreek(chars: string[]): string {
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const g = greekLetter(chars[i]);
    if (!g) {
      out += chars[i];
      continue;
    }
    const n = greekLetter(chars[i + 1]);
    const after = greekLetter(chars[i + 2]);
    let mapped: string;
    let used = 1;
    if (g.base === "ο" && n?.base === "υ" && !n.diaeresis) {
      mapped = "ou";
      used = 2;
    } else if ("αεη".includes(g.base) && n?.base === "υ" && !n.diaeresis) {
      mapped = GREEK[g.base] + (after && GREEK_VOICED.test(after.base) ? "v" : "f");
      used = 2;
    } else if (g.base === "γ" && n && "γξχ".includes(n.base)) {
      mapped = `n${GREEK[n.base]}`; // γγ → ng, γξ → nx, γχ → nch
      used = 2;
    } else {
      mapped = GREEK[g.base];
    }
    const upper = g.upper;
    const nextUpper = n?.upper || after?.upper;
    if (upper) {
      mapped = nextUpper ? mapped.toUpperCase() : mapped.charAt(0).toUpperCase() + mapped.slice(1);
    }
    out += mapped;
    i += used - 1;
  }
  return out;
}

// ---------------------------------------------------------------- Latin and the rest

/** Latin letters that Unicode does not split into a base letter + mark. */
const LATIN_EXTRA: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "dj",
  ł: "l",
  þ: "th",
  ð: "d",
  ı: "i",
  ħ: "h",
  ŧ: "t",
  ŋ: "ng",
  ſ: "s",
};

/** Words dropped by the stop-word option, per language (lowercase). */
export const STOP_WORDS: Record<"en" | "ru" | "uk", readonly string[]> = {
  en: [
    "a",
    "an",
    "the",
    "and",
    "or",
    "but",
    "nor",
    "of",
    "in",
    "on",
    "at",
    "to",
    "for",
    "with",
    "by",
    "from",
    "as",
    "into",
    "onto",
  ],
  ru: [
    "и",
    "а",
    "но",
    "или",
    "в",
    "во",
    "на",
    "с",
    "со",
    "к",
    "ко",
    "по",
    "о",
    "об",
    "обо",
    "от",
    "до",
    "для",
    "из",
    "за",
    "у",
    "при",
    "про",
    "без",
    "над",
    "под",
    "через",
  ],
  uk: ["і", "й", "та", "або", "з", "із", "зі", "від", "для", "у", "в", "на", "до", "по", "про"],
};

const STOP_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[...new Set(Object.values(STOP_WORDS).flat())].join("|")})(?![\\p{L}\\p{N}])`,
  "giu",
);

/** An apostrophe between two letters or digits: don't → dont, м'ясо → мясо. */
const INNER_APOSTROPHE = /(?<=[\p{L}\p{N}])['’ʼ‘`´](?=[\p{L}\p{N}])/gu;
const ASCII_ALNUM = /[A-Za-z0-9]/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const MARK = /\p{M}/u;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Cuts a slug to `max` characters at the last whole word that fits. */
function cut(slug: string, max: number, separator: string): string {
  if (slug.length <= max) return slug;
  let s = slug.slice(0, max);
  if (slug[max] !== separator) {
    const at = s.lastIndexOf(separator);
    if (at > 0) s = s.slice(0, at);
  }
  while (s.endsWith(separator)) s = s.slice(0, -separator.length);
  return s;
}

/**
 * URL slug from any text. A non-string or blank `text` gives an empty slug.
 *
 *   slugify("Don't Stop Believin'")        → "dont-stop-believin"
 *   slugify("Київ і Харків")               → "kyiv-i-kharkiv"
 *   slugify("Ελληνικά κείμενο")            → "ellinika-keimeno"
 *   slugify("Хоккей", { scheme: "gost" })  → "xokkej"
 */
export function slugify(text: string, options: SlugOptions = {}): SlugResult {
  const separator: SlugSeparator =
    options?.separator === "_" || options?.separator === "." ? options.separator : "-";
  const lowercase = options?.lowercase !== false;
  const scheme: RussianScheme =
    options?.scheme === "passport" || options?.scheme === "gost" ? options.scheme : "simple";
  const maxLength =
    typeof options?.maxLength === "number" && options.maxLength > 0
      ? Math.floor(options.maxLength)
      : 0;

  if (typeof text !== "string" || !text.trim()) return { ...EMPTY };

  let source = text.normalize("NFC").replace(INNER_APOSTROPHE, "");

  const removedWords: string[] = [];
  if (options?.stopWords) {
    const stripped = source.replace(STOP_RE, (word) => {
      removedWords.push(word);
      return " ";
    });
    if (LETTER_OR_DIGIT.test(stripped)) source = stripped;
    else removedWords.length = 0; // nothing but stop words: keep them
  }

  const chars = [...source];
  const alphabets: SlugAlphabet[] = [];
  const hasCyrillic = /(?=\p{Script=Cyrillic})\p{L}/u.test(source);
  const hasGreek = /(?=\p{Script=Greek})\p{L}/u.test(source);
  let s = source;
  if (hasCyrillic) {
    const fixed = options?.alphabet;
    const alphabet: CyrillicAlphabet =
      fixed && fixed !== "auto" && fixed in ALPHABET_LETTERS && fixed !== ("el" as string)
        ? fixed
        : detectCyrillic(source);
    s = transliterateCyrillic(chars, alphabet, scheme);
    alphabets.push(alphabet);
  }
  if (hasGreek) {
    s = transliterateGreek([...s]);
    alphabets.push("el");
  }

  // What is left: ASCII, Latin letters with marks, and scripts with no table here.
  const unconverted: string[] = [];
  let ascii = "";
  let keptUnicode = false; // the last letter was kept as is, so its marks stay with it
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (code < 0x80) {
      ascii += ASCII_ALNUM.test(ch) ? ch : " ";
      keptUnicode = false;
      continue;
    }
    if (MARK.test(ch)) {
      // A stray accent or stress mark is dropped (а́ → a); the vowel signs of a kept
      // Devanagari or Thai word are part of it.
      if (keptUnicode) ascii += ch;
      continue;
    }
    keptUnicode = false;
    if (!LETTER_OR_DIGIT.test(ch)) {
      ascii += " ";
      continue;
    }
    const lower = ch.toLowerCase();
    const extra = LATIN_EXTRA[lower];
    let latin: string;
    if (extra !== undefined) {
      latin = ch === lower ? extra : extra.charAt(0).toUpperCase() + extra.slice(1);
    } else {
      latin = ch.normalize("NFKD").replace(/\p{M}/gu, "");
    }
    if (!/\P{ASCII}/u.test(latin)) {
      ascii += latin;
    } else if (options?.keepUnicode) {
      ascii += ch;
      keptUnicode = true;
    } else {
      if (!unconverted.includes(ch)) unconverted.push(ch);
      ascii += " ";
    }
  }

  if (lowercase) ascii = ascii.toLowerCase();
  const sep = escapeRegExp(separator);
  let slug = ascii
    .replace(options?.keepUnicode ? /[^\p{L}\p{N}\p{M}]+/gu : /[^a-zA-Z0-9]+/g, separator)
    .replace(new RegExp(`${sep}{2,}`, "g"), separator)
    .replace(new RegExp(`^${sep}+|${sep}+$`, "g"), "");

  let truncated = false;
  if (maxLength && slug.length > maxLength) {
    slug = cut(slug, maxLength, separator);
    truncated = true;
  }

  return { slug, length: slug.length, alphabets, unconverted, truncated, removedWords };
}

/** One slug per line: blank lines stay blank, so the output lines up with the input. */
export function slugifyLines(text: string, options: SlugOptions = {}): SlugResult[] {
  if (typeof text !== "string") return [];
  const lines = text.split(/\r\n|\r|\n/);
  while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
  return lines.map((line) => slugify(line, options));
}
