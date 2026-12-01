/**
 * Number → words converter for cheques, contracts, and invoices.
 *
 * English (US reading by default, British "and" on request; international or Indian
 * lakh/crore grouping) and Russian (the amount-in-words line of Russian invoices and
 * contracts, with gender, plural agreement and all six cases) share one result shape. All
 * arithmetic runs on the digit string rather than through Number(), so a 21-digit input keeps
 * every digit intact. `wordsToNumber` and `ruWordsToNumber` go the other way, so a written
 * amount can be checked against its figure.
 */

import {
  type Gender,
  RU_CASES,
  type RuCase,
  type RuUnit,
  type RuWordsResult,
  parseRuWords,
  ruDecimal,
  ruInteger,
  ruOrdinal,
  ruThree,
  ruUnitForm,
} from "./_ru-numerals.js";

export { RU_CASES };
export type { RuCase, RuWordsResult };

export type WordsLang = "en" | "ru";
export type CurrencyCode =
  | "none"
  | "usd"
  | "eur"
  | "gbp"
  | "inr"
  | "pkr"
  | "bdt"
  | "aed"
  | "sar"
  | "qar"
  | "kwd"
  | "bhd"
  | "omr"
  | "zar"
  | "ngn"
  | "kes"
  | "php"
  | "jpy"
  | "chf"
  | "rub"
  | "uah"
  | "byn"
  | "kzt"
  | "kgs"
  | "uzs"
  | "cny";
export type TextCaseStyle = "lower" | "sentence" | "title" | "upper";
/** "international": thousand, million, billion. "indian": thousand, lakh, crore (EN only). */
export type NumberSystem = "international" | "indian";
/** "us": one hundred one. "uk": one hundred and one, one thousand and five (EN only). */
export type AndStyle = "us" | "uk";

export interface NumberToWordsOptions {
  lang?: WordsLang;
  currency?: CurrencyCode;
  system?: NumberSystem;
  andStyle?: AndStyle;
  /** Close the cheque and currency lines with "only", as Indian and Gulf cheques do (EN only). */
  only?: boolean;
  /**
   * Where the cheque line names the currency (EN only): "before" the fraction ("… dollars and
   * 56/100", the default), "after" it ("… and 56/100 dollars"), or "omit" it, for US cheques
   * that print DOLLARS at the end of the line.
   */
  chequeUnit?: ChequeUnit;
  /** Grammatical case of the whole phrase, "nom" by default (RU only). */
  ruCase?: RuCase;
  /** Leave «00 копеек» out of the cheque and contract lines of a whole amount (RU only). */
  omitZeroMinor?: boolean;
}

export type ChequeUnit = "before" | "after" | "omit";

export interface NumberToWordsResult {
  ok: boolean;
  /** Human-readable problem (English), or "" when there is none. */
  error: string;
  /** Machine-readable reason for `error`; pages map it to their own language. */
  errorCode: NumberErrorCode;
  /** The value exactly as parsed, e.g. "-1234.56". */
  normalized: string;
  /** Same value with separators: "1,234.56" (en), "12,34,567" (indian), "1 234,56" (ru). */
  grouped: string;
  /**
   * The other reading of a figure like "1.000", where the only separator was taken for the
   * decimal mark: "1,000". "" when the input has one reading only.
   */
  asThousands: string;
  /** The rounded money amount with separators and two decimals: "7 800,50" (ru). */
  groupedMoney: string;
  /** The amount the cheque and currency lines spell out, rounded to cents: "-1234.56". */
  rounded: string;
  /** Plain reading: "one thousand two hundred thirty-four point five six". */
  words: string;
  /** Cheque line with a numeric minor part: "… dollars and 56/100". */
  cheque: string;
  /** Full words including the minor unit; "" when no currency is selected. */
  currencyWords: string;
  /** Ordinal form of a whole non-negative number; masculine nominative in Russian. */
  ordinal: string;
  /** «1 234 (одна тысяча …) рубля 56 копеек» in parts (RU with a currency; null otherwise). */
  contract: ContractParts | null;
  /** Field 7 of a paper payment order: "1234-56", "45000=" (RU rubles only; "" otherwise). */
  bankFigure: string;
  negative: boolean;
}

export interface ContractParts {
  /** "1 234" */
  figure: string;
  /** "одна тысяча двести тридцать четыре" */
  words: string;
  /** "рубля 56 копеек" */
  unit: string;
}

/** Longest integer part the scale names cover (up to 999 quintillion). */
export const MAX_INTEGER_DIGITS = 21;

interface CurrencyDef {
  /** Decimal places of the minor unit (ISO 4217): 2 for cents, 3 for fils, 0 for yen. */
  digits: MinorDigits;
  en: { major: readonly [string, string]; minor: readonly [string, string] };
  ru: { major: RuUnit; minor: RuUnit };
}

type MinorDigits = 0 | 2 | 3;

/** Indeclinable Russian nouns: евро, песо, кобо. */
const ruSame = (word: string, gender: Gender): RuUnit => ({
  forms: [word, word, word],
  gender,
});

const CURRENCIES: Record<Exclude<CurrencyCode, "none">, CurrencyDef> = {
  usd: {
    digits: 2,
    en: { major: ["dollar", "dollars"], minor: ["cent", "cents"] },
    ru: {
      major: { forms: ["доллар", "доллара", "долларов"], gender: "m" },
      minor: { forms: ["цент", "цента", "центов"], gender: "m" },
    },
  },
  eur: {
    digits: 2,
    en: { major: ["euro", "euros"], minor: ["cent", "cents"] },
    ru: {
      major: { forms: ["евро", "евро", "евро"], gender: "m" },
      minor: { forms: ["цент", "цента", "центов"], gender: "m" },
    },
  },
  gbp: {
    digits: 2,
    en: { major: ["pound", "pounds"], minor: ["penny", "pence"] },
    ru: {
      major: { forms: ["фунт", "фунта", "фунтов"], gender: "m" },
      minor: { forms: ["пенс", "пенса", "пенсов"], gender: "m" },
    },
  },
  inr: {
    digits: 2,
    en: { major: ["rupee", "rupees"], minor: ["paisa", "paise"] },
    ru: {
      major: { forms: ["рупия", "рупии", "рупий"], gender: "f" },
      minor: { forms: ["пайса", "пайсы", "пайс"], gender: "f" },
    },
  },
  aed: {
    digits: 2,
    en: { major: ["dirham", "dirhams"], minor: ["fils", "fils"] },
    ru: {
      major: { forms: ["дирхам", "дирхама", "дирхамов"], gender: "m" },
      minor: { forms: ["филс", "филса", "филсов"], gender: "m" },
    },
  },
  pkr: {
    digits: 2,
    en: { major: ["rupee", "rupees"], minor: ["paisa", "paisa"] },
    ru: {
      major: { forms: ["рупия", "рупии", "рупий"], gender: "f" },
      minor: { forms: ["пайса", "пайсы", "пайс"], gender: "f" },
    },
  },
  bdt: {
    digits: 2,
    en: { major: ["taka", "taka"], minor: ["poisha", "poisha"] },
    ru: { major: ruSame("така", "f"), minor: { forms: ["пойша", "пойши", "пойш"], gender: "f" } },
  },
  sar: {
    digits: 2,
    en: { major: ["riyal", "riyals"], minor: ["halala", "halalas"] },
    ru: {
      major: { forms: ["риял", "рияла", "риялов"], gender: "m" },
      minor: { forms: ["халала", "халалы", "халал"], gender: "f" },
    },
  },
  qar: {
    digits: 2,
    en: { major: ["riyal", "riyals"], minor: ["dirham", "dirhams"] },
    ru: {
      major: { forms: ["риал", "риала", "риалов"], gender: "m" },
      minor: { forms: ["дирхам", "дирхама", "дирхамов"], gender: "m" },
    },
  },
  kwd: {
    digits: 3,
    en: { major: ["dinar", "dinars"], minor: ["fils", "fils"] },
    ru: {
      major: { forms: ["динар", "динара", "динаров"], gender: "m" },
      minor: { forms: ["филс", "филса", "филсов"], gender: "m" },
    },
  },
  bhd: {
    digits: 3,
    en: { major: ["dinar", "dinars"], minor: ["fils", "fils"] },
    ru: {
      major: { forms: ["динар", "динара", "динаров"], gender: "m" },
      minor: { forms: ["филс", "филса", "филсов"], gender: "m" },
    },
  },
  omr: {
    digits: 3,
    en: { major: ["rial", "rials"], minor: ["baisa", "baisa"] },
    ru: {
      major: { forms: ["риал", "риала", "риалов"], gender: "m" },
      minor: { forms: ["байза", "байзы", "байз"], gender: "f" },
    },
  },
  ngn: {
    digits: 2,
    en: { major: ["naira", "naira"], minor: ["kobo", "kobo"] },
    ru: { major: { forms: ["найра", "найры", "найр"], gender: "f" }, minor: ruSame("кобо", "m") },
  },
  kes: {
    digits: 2,
    en: { major: ["shilling", "shillings"], minor: ["cent", "cents"] },
    ru: {
      major: { forms: ["шиллинг", "шиллинга", "шиллингов"], gender: "m" },
      minor: { forms: ["цент", "цента", "центов"], gender: "m" },
    },
  },
  php: {
    digits: 2,
    en: { major: ["peso", "pesos"], minor: ["centavo", "centavos"] },
    ru: { major: ruSame("песо", "m"), minor: ruSame("сентаво", "m") },
  },
  jpy: {
    // No coin below the yen: amounts are whole.
    digits: 0,
    en: { major: ["yen", "yen"], minor: ["", ""] },
    ru: { major: { forms: ["иена", "иены", "иен"], gender: "f" }, minor: ruSame("", "m") },
  },
  chf: {
    digits: 2,
    en: { major: ["franc", "francs"], minor: ["centime", "centimes"] },
    ru: {
      major: { forms: ["франк", "франка", "франков"], gender: "m" },
      minor: { forms: ["сантим", "сантима", "сантимов"], gender: "m" },
    },
  },
  zar: {
    digits: 2,
    // South African usage keeps "rand" unchanged in the plural: "fifty rand".
    en: { major: ["rand", "rand"], minor: ["cent", "cents"] },
    ru: {
      major: { forms: ["рэнд", "рэнда", "рэндов"], gender: "m" },
      minor: { forms: ["цент", "цента", "центов"], gender: "m" },
    },
  },
  rub: {
    digits: 2,
    en: { major: ["ruble", "rubles"], minor: ["kopeck", "kopecks"] },
    ru: {
      major: { forms: ["рубль", "рубля", "рублей"], gender: "m" },
      minor: { forms: ["копейка", "копейки", "копеек"], gender: "f" },
    },
  },
  uah: {
    digits: 2,
    en: { major: ["hryvnia", "hryvnias"], minor: ["kopiyka", "kopiykas"] },
    ru: {
      major: { forms: ["гривна", "гривны", "гривен"], gender: "f" },
      minor: { forms: ["копейка", "копейки", "копеек"], gender: "f" },
    },
  },
  byn: {
    digits: 2,
    en: { major: ["Belarusian ruble", "Belarusian rubles"], minor: ["kopeck", "kopecks"] },
    ru: {
      major: {
        forms: ["белорусский рубль", "белорусских рубля", "белорусских рублей"],
        gender: "m",
      },
      minor: { forms: ["копейка", "копейки", "копеек"], gender: "f" },
    },
  },
  kzt: {
    digits: 2,
    en: { major: ["tenge", "tenge"], minor: ["tiyn", "tiyn"] },
    // Kazakh documents keep «тиын» unchanged after a number: «50 тиын».
    ru: { major: ruSame("тенге", "m"), minor: ruSame("тиын", "m") },
  },
  kgs: {
    digits: 2,
    en: { major: ["som", "som"], minor: ["tyiyn", "tyiyn"] },
    ru: {
      major: { forms: ["сом", "сома", "сомов"], gender: "m" },
      minor: { forms: ["тыйын", "тыйына", "тыйынов"], gender: "m" },
    },
  },
  uzs: {
    digits: 2,
    en: { major: ["som", "som"], minor: ["tiyin", "tiyin"] },
    ru: {
      major: { forms: ["сум", "сума", "сумов"], gender: "m" },
      minor: { forms: ["тийин", "тийина", "тийинов"], gender: "m" },
    },
  },
  cny: {
    digits: 2,
    en: { major: ["yuan", "yuan"], minor: ["fen", "fen"] },
    ru: {
      major: { forms: ["юань", "юаня", "юаней"], gender: "m" },
      minor: { forms: ["фэнь", "фэня", "фэней"], gender: "m" },
    },
  },
};

const EN_ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const EN_TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];
const EN_SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion", "quintillion"];

const EN_ORDINALS: Record<string, string> = {
  zero: "zeroth",
  one: "first",
  two: "second",
  three: "third",
  four: "fourth",
  five: "fifth",
  six: "sixth",
  seven: "seventh",
  eight: "eighth",
  nine: "ninth",
  ten: "tenth",
  eleven: "eleventh",
  twelve: "twelfth",
  thirteen: "thirteenth",
  fourteen: "fourteenth",
  fifteen: "fifteenth",
  sixteen: "sixteenth",
  seventeen: "seventeenth",
  eighteen: "eighteenth",
  nineteen: "nineteenth",
  twenty: "twentieth",
  thirty: "thirtieth",
  forty: "fortieth",
  fifty: "fiftieth",
  sixty: "sixtieth",
  seventy: "seventieth",
  eighty: "eightieth",
  ninety: "ninetieth",
  hundred: "hundredth",
  thousand: "thousandth",
  million: "millionth",
  billion: "billionth",
  trillion: "trillionth",
  quadrillion: "quadrillionth",
  quintillion: "quintillionth",
};

const EMPTY: NumberToWordsResult = {
  ok: false,
  error: "",
  errorCode: "",
  asThousands: "",
  groupedMoney: "",
  normalized: "",
  grouped: "",
  words: "",
  cheque: "",
  currencyWords: "",
  rounded: "",
  ordinal: "",
  contract: null,
  bankFigure: "",
  negative: false,
};

/** Splits a digit string into 3-digit group values, units group first. */
function splitGroups(digits: string): number[] {
  const groups: number[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.push(Number(digits.slice(Math.max(0, end - 3), end)));
  }
  return groups;
}

function enThree(n: number, uk = false): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds) parts.push(`${EN_ONES[hundreds]} hundred`);
  if (hundreds && rest && uk) parts.push("and");
  if (rest < 20) {
    if (rest) parts.push(EN_ONES[rest]);
  } else {
    const tens = Math.floor(rest / 10);
    const ones = rest % 10;
    parts.push(ones ? `${EN_TENS[tens]}-${EN_ONES[ones]}` : EN_TENS[tens]);
  }
  return parts.join(" ");
}

interface EnPart {
  words: string;
  /** The group's own value, before its scale word; tested by the British "and" rule. */
  value: number;
  scaled: boolean;
}

/**
 * Joins the groups of a number. British English adds "and" before a final group under
 * one hundred when something bigger comes first: "one thousand and five".
 */
function joinEnParts(parts: EnPart[], uk: boolean): string {
  const last = parts[parts.length - 1];
  if (uk && parts.length > 1 && !last.scaled && last.value < 100) {
    return [...parts.slice(0, -1).map((p) => p.words), "and", last.words].join(" ");
  }
  return parts.map((p) => p.words).join(" ");
}

function enInternationalParts(digits: string, uk: boolean): EnPart[] {
  const groups = splitGroups(digits);
  const out: EnPart[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i];
    if (!group) continue;
    const words = enThree(group, uk);
    out.push({
      words: EN_SCALES[i] ? `${words} ${EN_SCALES[i]}` : words,
      value: group,
      scaled: i > 0,
    });
  }
  return out;
}

/** Indian grouping: crore (1,00,00,000), lakh (1,00,000), thousand, then the last three. */
function enIndianParts(digits: string, uk: boolean): EnPart[] {
  const trimmed = digits.replace(/^0+/, "");
  if (!trimmed) return [];
  const out: EnPart[] = [];
  if (trimmed.length > 7) {
    // Crores are counted in Indian words themselves: "one lakh crore", "five thousand crore".
    const high = enIndianParts(trimmed.slice(0, -7), uk);
    if (high.length) out.push({ words: `${joinEnParts(high, uk)} crore`, value: 0, scaled: true });
  }
  const low = Number(trimmed.slice(-7));
  const lakh = Math.floor(low / 100_000);
  const thousand = Math.floor(low / 1000) % 100;
  const rest = low % 1000;
  if (lakh) out.push({ words: `${enThree(lakh, uk)} lakh`, value: lakh, scaled: true });
  if (thousand) {
    out.push({ words: `${enThree(thousand, uk)} thousand`, value: thousand, scaled: true });
  }
  if (rest) out.push({ words: enThree(rest, uk), value: rest, scaled: false });
  return out;
}

function enInteger(digits: string, system: NumberSystem = "international", uk = false): string {
  const parts = system === "indian" ? enIndianParts(digits, uk) : enInternationalParts(digits, uk);
  if (!parts.length) return "zero";
  return joinEnParts(parts, uk);
}

/** Reads a run of digits one at a time: "56" → "five six". */
function digitsToWords(digits: string): string {
  return digits
    .split("")
    .map((d) => EN_ONES[Number(d)])
    .join(" ");
}

/** Adds one to a digit string without going through Number(). */
function incrementDigits(digits: string): string {
  const chars = digits.split("");
  let i = chars.length - 1;
  while (i >= 0) {
    if (chars[i] === "9") {
      chars[i] = "0";
      i--;
    } else {
      chars[i] = String(Number(chars[i]) + 1);
      break;
    }
  }
  if (i < 0) chars.unshift("1");
  return chars.join("");
}

/**
 * Rounds the fractional digits to `places` (2 for cents, 3 for fils, 0 for yen), carrying
 * into the integer part if needed. `minor` has exactly `places` digits ("" for 0).
 */
function toMinorUnits(
  intDigits: string,
  frac: string,
  places: MinorDigits = 2,
): { int: string; minor: string } {
  const padded = `${frac}0000`.slice(0, places + 1);
  let minor = places ? Number(padded.slice(0, places)) : 0;
  if (Number(padded[places]) >= 5) minor += 1;
  const limit = 10 ** places;
  if (minor < limit) {
    return { int: intDigits, minor: places ? String(minor).padStart(places, "0") : "" };
  }

  const carried = incrementDigits(intDigits);
  // A carry past the last supported scale would have nothing to read it with.
  if (carried.length > MAX_INTEGER_DIGITS) {
    return { int: intDigits, minor: "9".repeat(places) };
  }
  return { int: carried, minor: "0".repeat(places) };
}

/** Decimal places of a currency's minor unit: 2 (cents), 3 (fils, baisa) or 0 (yen). */
export function currencyMinorDigits(code: CurrencyCode): MinorDigits {
  if (code === "none" || !Object.hasOwn(CURRENCIES, code)) return 2;
  return CURRENCIES[code].digits;
}

function groupDigits(digits: string, separator: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

/** Indian grouping: the last three digits, then pairs — 1,23,45,678. */
function groupDigitsIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${head},${digits.slice(-3)}`;
}

/** English ordinal of a cardinal phrase: "thirty-four" → "thirty-fourth". */
function toOrdinal(cardinal: string): string {
  const words = cardinal.split(" ");
  const last = words[words.length - 1];
  const segments = last.split("-");
  const tail = segments[segments.length - 1];
  const ordinal = EN_ORDINALS[tail];
  if (!ordinal) return "";
  segments[segments.length - 1] = ordinal;
  words[words.length - 1] = segments.join("-");
  return words.join(" ");
}

/**
 * Why an input was refused. The pages show their own text for each code (the English
 * `error` string is a fallback), so a Russian visitor never sees an English message.
 */
export type NumberErrorCode = "" | "empty" | "chars" | "separators" | "too-big";

const ERROR_TEXT: Record<Exclude<NumberErrorCode, "">, string> = {
  empty: "Enter a number.",
  chars: "Use digits only, with an optional decimal point.",
  separators: "That number has stray separators — check the commas and points.",
  "too-big": `That's too big — up to ${MAX_INTEGER_DIGITS} digits before the decimal point.`,
};

interface Parsed {
  negative: boolean;
  int: string;
  frac: string;
  /** A lone decimal mark before exactly three digits: 1.000 could also be one thousand. */
  ambiguous: boolean;
  error: string;
  errorCode: NumberErrorCode;
}

/** ISO codes people type around the figure: "AED 1,250", "1250 KWD". */
const CODE_PATTERN = Object.keys(CURRENCIES).join("|");
const LEADING_CODE = new RegExp(String.raw`^(?:rs\.?|${CODE_PATTERN}|r(?=\s*\d))\s*`, "i");
const TRAILING_CODE = new RegExp(String.raw`\s*(?:\/-|${CODE_PATTERN})$`, "i");
/** Russian unit words people paste with the figure: «1 234 руб. 56 коп.», «5000 тенге». */
const RU_RUBLES = String.raw`(?:руб(?:\.|л(?:ь|я|ей))?|р\.?)`;
const RU_RUB_KOP = new RegExp(
  String.raw`^([\d\s]*\d)\s*${RU_RUBLES}\s*(\d{1,2})\s*коп(?:\.|ейка|ейки|еек)?$`,
  "i",
);
const RU_TRAILING_UNIT = new RegExp(String.raw`(\d)\s*(?:${RU_RUBLES}|тенге|тг\.?|грн\.?)$`, "i");

/** Thousands grouping written with `sep`: 1,234,567 — or the Indian 12,34,567 for commas. */
function isGrouping(intPart: string, sep: "," | "."): boolean {
  const s = sep === "," ? "," : "\\.";
  if (new RegExp(`^\\d{1,3}(${s}\\d{3})+$`).test(intPart)) return true;
  return sep === "," && /^\d{1,2}(,\d{2})+,\d{3}$/.test(intPart);
}

/**
 * Accepts the shapes people actually paste: "1234.56", "1,234.56", "1 234,56",
 * "$1,234.56", "-12". In English a lone comma followed by exactly three digits is a
 * thousands separator ("1,999" = 1999), unless it follows a zero ("0,125"); in Russian the
 * comma is the decimal separator, so "1,999" is one point nine nine nine. Repeated separators must form real digit
 * groups: "1.2.3" is refused rather than read as 123.
 */
function parseNumber(raw: string, lang: WordsLang = "en"): Parsed | null {
  const fail = (negative: boolean, errorCode: Exclude<NumberErrorCode, "">): Parsed => ({
    negative,
    int: "",
    frac: "",
    ambiguous: false,
    error: ERROR_TEXT[errorCode],
    errorCode,
  });
  let s = raw.trim();
  if (!s) return null;

  let negative = false;
  if (/^[-−–]/.test(s)) {
    negative = true;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }

  // Currency codes and the rupee/rand abbreviations people type around the figure.
  s = s.replace(LEADING_CODE, "").replace(TRAILING_CODE, "");
  if (lang === "ru") {
    s = s
      .replace(RU_RUB_KOP, (_, rub: string, kop: string) => `${rub},${kop.padStart(2, "0")}`)
      .replace(RU_TRAILING_UNIT, "$1");
  }
  s = s.replace(/[\s'_$€£₽₴₸₹¥₦₱৳]/g, "");
  if (!s) return fail(negative, "empty");
  if (!/^[0-9.,]+$/.test(s)) return fail(negative, "chars");

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let decimalAt = -1;

  if (lastComma >= 0 && lastDot >= 0) {
    // Both kinds: the last one is the decimal point, the other must group the digits.
    decimalAt = Math.max(lastComma, lastDot);
    const groupChar = decimalAt === lastComma ? "." : ",";
    if (!isGrouping(s.slice(0, decimalAt), groupChar)) return fail(negative, "separators");
    const removedBefore = s.slice(0, decimalAt).split(groupChar).length - 1;
    s = s.split(groupChar).join("");
    decimalAt -= removedBefore;
  } else if (lastComma >= 0) {
    const commas = s.split(",").length - 1;
    const tail = s.slice(lastComma + 1);
    if (commas === 1 && (lang === "ru" || tail.length !== 3 || /^0+,/.test(s))) {
      decimalAt = lastComma;
    } else if (isGrouping(s, ",")) {
      s = s.split(",").join("");
    } else {
      return fail(negative, "separators");
    }
  } else if (lastDot >= 0) {
    const dots = s.split(".").length - 1;
    if (dots === 1) {
      decimalAt = lastDot;
    } else if (isGrouping(s, ".")) {
      s = s.split(".").join("");
    } else {
      return fail(negative, "separators");
    }
  }

  // One separator of one kind, read as the decimal mark, in the shape of a thousands group.
  const ambiguous = decimalAt >= 0 && /^[1-9]\d{0,2}[.,]\d{3}$/.test(s);

  let int = s;
  let frac = "";
  if (decimalAt >= 0) {
    int = s.slice(0, decimalAt);
    frac = s.slice(decimalAt + 1);
  }
  if (/[.,]/.test(int) || /[.,]/.test(frac)) return fail(negative, "separators");

  int = int.replace(/^0+(?=\d)/, "");
  if (!int) int = "0";
  // "1.50" keeps its trailing zero (people type cents that way), but "1.00" is just 1.
  if (/^0*$/.test(frac)) frac = "";

  if (int.length > MAX_INTEGER_DIGITS) {
    return fail(negative, "too-big");
  }
  if (frac.length > 20) frac = frac.slice(0, 20);

  return { negative, int, frac, ambiguous, error: "", errorCode: "" };
}

/** Applies a capitalisation style to a finished phrase. */
export function applyTextCase(text: string, style: TextCaseStyle): string {
  if (!text) return text;
  const capFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  if (style === "upper") return text.toUpperCase();
  if (style === "sentence") return capFirst(text);
  if (style === "title") {
    return text
      .split(" ")
      .map((word) => word.split("-").map(capFirst).join("-"))
      .join(" ");
  }
  return text;
}

/**
 * Converts a number written as text into words, currency wording, and an ordinal. Every
 * option has a default (English, no currency, international grouping, US "and"). A number
 * is read as its decimal string form; other non-string input gives the empty result.
 */
export function numberToWords(
  input: string,
  options: NumberToWordsOptions = {},
): NumberToWordsResult {
  const opts: NumberToWordsOptions = options ?? {};
  const lang: WordsLang = opts.lang === "ru" ? "ru" : "en";
  const currencyCode =
    opts.currency && Object.hasOwn(CURRENCIES, opts.currency) ? opts.currency : "none";
  const system: NumberSystem =
    lang === "en" && opts.system === "indian" ? "indian" : "international";
  const uk = lang === "en" && opts.andStyle === "uk";
  const ruCase: RuCase = opts.ruCase && RU_CASES.includes(opts.ruCase) ? opts.ruCase : "nom";
  const text =
    typeof input === "string"
      ? input
      : typeof input === "number" && Number.isFinite(input)
        ? String(input)
        : "";
  const parsed = parseNumber(text, lang);
  if (!parsed) return { ...EMPTY };
  if (parsed.error) return { ...EMPTY, error: parsed.error, errorCode: parsed.errorCode };

  const { int, frac, ambiguous } = parsed;
  const isZero = int === "0" && frac === "";
  const negative = parsed.negative && !isZero;
  const minusWord = lang === "ru" ? "минус " : "minus ";
  const currency = currencyCode === "none" ? null : CURRENCIES[currencyCode];

  const groupSeparator = lang === "ru" ? " " : ",";
  const decimalSeparator = lang === "ru" ? "," : ".";
  const grouped =
    (negative ? "−" : "") +
    (system === "indian" ? groupDigitsIndian(int) : groupDigits(int, groupSeparator)) +
    (frac ? decimalSeparator + frac : "");

  // Plain reading. English speaks every fractional digit ("point five six"); Russian reads
  // a decimal fraction as a number of tenths, hundredths…: «одна целая пять десятых».
  const intWords = lang === "ru" ? ruInteger(int, undefined, ruCase) : enInteger(int, system, uk);
  let words = intWords;
  if (frac)
    words =
      lang === "ru" ? ruDecimal(int, frac, ruCase) : `${intWords} point ${digitsToWords(frac)}`;
  if (negative) words = minusWord + words;

  // Cheque / currency wording — rounded to the currency's minor unit (cents: two decimals,
  // fils: three, yen: none), the way an amount is written.
  const places: MinorDigits = currency ? currency.digits : 2;
  const { int: payInt, minor } = toMinorUnits(int, frac, places);
  const minorValue = Number(minor || "0");
  const fraction = places ? `${minor}/${10 ** places}` : "";
  let cheque: string;
  let currencyWords = "";
  let contract: ContractParts | null = null;
  let bankFigure = "";

  if (lang === "ru") {
    if (currency) {
      const { major, minor: coin } = currency.ru;
      const majorPhrase = ruInteger(payInt, major, ruCase);
      const coinWord = ruUnitForm(minorValue, coin, ruCase);
      const dropCoins = !places || (opts.omitZeroMinor && minorValue === 0);
      const coins = dropCoins ? "" : ` ${minor} ${coinWord}`;
      cheque = majorPhrase + coins;
      currencyWords =
        minorValue === 0
          ? majorPhrase
          : `${majorPhrase} ${ruThree(minorValue, coin.gender, ruCase)} ${coinWord}`;
      const majorWord = ruUnitForm(Number(payInt.slice(-3)), major, ruCase);
      contract = {
        figure: (negative ? "−" : "") + groupDigits(payInt, groupSeparator),
        words: (negative ? minusWord : "") + majorPhrase.slice(0, -majorWord.length - 1),
        unit: majorWord + coins,
      };
      if (currencyCode === "rub" && !negative) bankFigure = payInt + (coins ? `-${minor}` : "=");
    } else {
      cheque = `${ruInteger(payInt, undefined, ruCase)} и ${fraction}`;
    }
  } else {
    const majorWords = enInteger(payInt, system, uk);
    if (currency) {
      const majorUnit = payInt === "1" ? currency.en.major[0] : currency.en.major[1];
      const minorUnit = minorValue === 1 ? currency.en.minor[0] : currency.en.minor[1];
      const position: ChequeUnit =
        opts.chequeUnit === "after" || opts.chequeUnit === "omit" ? opts.chequeUnit : "before";
      if (!places) {
        cheque = position === "omit" ? majorWords : `${majorWords} ${majorUnit}`;
      } else if (position === "after") {
        // The unit now names the whole amount: "one and 50/100 dollars", but "one and 00/100 dollar".
        const unit =
          payInt === "1" && minorValue === 0 ? currency.en.major[0] : currency.en.major[1];
        cheque = `${majorWords} and ${fraction} ${unit}`;
      } else if (position === "omit") {
        cheque = `${majorWords} and ${fraction}`;
      } else {
        cheque = `${majorWords} ${majorUnit} and ${fraction}`;
      }
      currencyWords =
        minorValue === 0
          ? `${majorWords} ${majorUnit}`
          : `${majorWords} ${majorUnit} and ${enInteger(minor)} ${minorUnit}`;
    } else {
      cheque = `${majorWords} and ${fraction}`;
    }
    if (opts.only) {
      cheque += " only";
      if (currencyWords) currencyWords += " only";
    }
  }
  if (negative) {
    cheque = minusWord + cheque;
    if (currencyWords) currencyWords = minusWord + currencyWords;
  }

  // Three decimals are ordinary for a currency that has them: KWD 1.250 has one reading.
  const asThousands =
    ambiguous && places !== 3
      ? (negative ? "−" : "") +
        (system === "indian"
          ? groupDigitsIndian(int + frac.padEnd(3, "0"))
          : groupDigits(int + frac.padEnd(3, "0"), groupSeparator))
      : "";

  // Ordinals only make sense for a whole, non-negative count.
  let ordinal = "";
  if (!frac && !negative) ordinal = lang === "ru" ? ruOrdinal(int) : toOrdinal(intWords);

  return {
    ok: true,
    error: "",
    normalized: (negative ? "-" : "") + int + (frac ? `.${frac}` : ""),
    errorCode: "",
    grouped,
    asThousands,
    groupedMoney:
      (negative ? "−" : "") +
      (system === "indian" ? groupDigitsIndian(payInt) : groupDigits(payInt, groupSeparator)) +
      (places ? decimalSeparator + minor : ""),
    rounded: `${negative ? "-" : ""}${payInt}${places ? `.${minor}` : ""}`,
    words,
    cheque,
    currencyWords,
    ordinal,
    contract,
    bankFigure,
    negative,
  };
}

/** The contract line in one string, with the words in the given capitalisation. */
export function contractLine(parts: ContractParts, style: TextCaseStyle = "sentence"): string {
  const unit =
    style === "upper" || style === "title" ? applyTextCase(parts.unit, style) : parts.unit;
  return `${parts.figure} (${applyTextCase(parts.words, style)}) ${unit}`;
}

/** "included": the amount already contains the tax. "added": the tax comes on top. */
export type VatMode = "included" | "added";

export interface VatResult {
  ok: boolean;
  /** Plain-digit amounts in the currency's minor precision: "1011.93". */
  net: string;
  tax: string;
  gross: string;
  /** «одна тысяча … рубля 56 копеек, в том числе НДС 22% — двести … рубля 63 копейки». */
  line: string;
}

/** VAT rates are whole per cents below one hundred. */
function isVatRate(rate: number): boolean {
  return Number.isInteger(rate) && rate > 0 && rate < 100;
}

/**
 * A Russian amount in words with its VAT: the tax inside the amount (rate / (100 + rate)) or on
 * top of it. Counted in whole minor units, so kopecks are rounded once and net + tax = gross.
 */
export function vatInWords(
  input: string,
  options: NumberToWordsOptions & { mode: VatMode; rate: number },
): VatResult {
  const empty: VatResult = { ok: false, net: "", tax: "", gross: "", line: "" };
  const opts = { ...options, lang: "ru" as const };
  const base = numberToWords(input, opts);
  if (!base.ok || !base.contract || !isVatRate(options.rate)) return empty;

  const places = currencyMinorDigits(opts.currency ?? "none");
  const rate = BigInt(options.rate);
  const units = BigInt(base.rounded.replace(/[-.]/g, ""));
  const roundDiv = (a: bigint, b: bigint) => (a * 2n + b) / (b * 2n);
  const added = options.mode === "added";
  const tax = roundDiv(units * rate, added ? 100n : 100n + rate);
  const gross = added ? units + tax : units;
  const sign = base.negative ? "-" : "";
  const amount = (n: bigint) => {
    const digits = String(n).padStart(places + 1, "0");
    if (!places) return sign + digits;
    return `${sign}${digits.slice(0, -places)}.${digits.slice(-places)}`;
  };

  const total = numberToWords(amount(gross), opts);
  // The total can outgrow the scale names when the tax is added to a 21-digit amount.
  if (!total.ok) return empty;
  // After «в том числе НДС 22% —» the tax stands in the nominative whatever the main case.
  const taxWords = numberToWords(amount(tax), { ...opts, ruCase: "nom" });
  return {
    ok: true,
    net: amount(gross - tax),
    tax: amount(tax),
    gross: amount(gross),
    line: `${total.cheque}, в том числе НДС ${options.rate}% — ${taxWords.cheque}`,
  };
}

const RU_MAJOR = Object.values(CURRENCIES).map((c) => c.ru.major);
const RU_MINOR = Object.values(CURRENCIES)
  .map((c) => c.ru.minor)
  .filter((unit) => unit.forms[0]);

/**
 * Reads a Russian amount in words, in any case and with any supported currency, back into
 * digits. The mirror of `wordsToNumber`, with its error messages in Russian.
 */
export function ruWordsToNumber(text: string, options: WordsToNumberOptions = {}): RuWordsResult {
  return parseRuWords(text, {
    major: RU_MAJOR,
    minor: RU_MINOR,
    minorDigits: options?.minorDigits,
  });
}

export interface WordsToNumberResult {
  ok: boolean;
  /** Human-readable problem, or "" when there is none (or the input is empty). */
  error: string;
  /** The amount as plain digits: "1234.56", "-5", "4500000". */
  value: string;
}

const WORD_VALUES: Record<string, number> = Object.fromEntries([
  ...EN_ONES.map((w, i) => [w, i] as const),
  ...EN_TENS.slice(2).map((w, i) => [w, (i + 2) * 10] as const),
]);

const SCALE_ZEROS: Record<string, number> = {
  thousand: 3,
  thousands: 3,
  lakh: 5,
  lakhs: 5,
  lac: 5,
  lacs: 5,
  million: 6,
  millions: 6,
  crore: 7,
  crores: 7,
  billion: 9,
  billions: 9,
  trillion: 12,
  quadrillion: 15,
  quintillion: 18,
};

const MAJOR_UNITS = new Set<string>(
  [
    // "Belarusian rubles" → "rubles": the adjective is filler.
    ...Object.values(CURRENCIES).flatMap((c) => c.en.major.map((w) => w.split(" ").at(-1) ?? w)),
    "rouble",
    "roubles",
    "rs",
  ].map((w) => w.toLowerCase()),
);
const MINOR_UNITS = new Set<string>([
  ...Object.values(CURRENCIES)
    .flatMap((c) => [...c.en.minor])
    .filter(Boolean),
  "kopek",
  "kopeks",
  "paisas",
  "pennies",
]);
/** Words that carry no value in a written amount. */
const FILLER = new Set(["and", "only", "exactly", "of", "us", "usd", "belarusian"]);

/** Adds words to a running total; BigInt so 21 digits survive. */
class Accumulator {
  total = 0n;
  current = 0n;
  lastScale = 0;
  used = false;

  /** Returns an error message, or "" when the word fits. */
  add(word: string, next: string | undefined): string {
    if (word === "a") {
      // "a hundred", "a thousand" — otherwise just an article.
      if (next === "hundred" || (next && next in SCALE_ZEROS)) return this.add("one", next);
      return "";
    }
    if (word in WORD_VALUES) {
      const v = BigInt(WORD_VALUES[word]);
      const clash = v >= 10n ? this.current % 100n !== 0n : this.current % 10n !== 0n;
      if (clash || (v === 0n && this.used)) return `"${word}" can't follow the word before it.`;
      this.current += v;
      this.used = true;
      return "";
    }
    if (word === "hundred" || word === "hundreds") {
      if (this.current === 0n) this.current = 1n;
      if (this.current >= 100n || this.current % 100n === 0n) {
        return `"${word}" can't follow the word before it.`;
      }
      this.current *= 100n;
      this.used = true;
      return "";
    }
    const zeros = SCALE_ZEROS[word];
    if (zeros) {
      if (this.current === 0n && this.total === 0n) return `"${word}" needs a number before it.`;
      if (zeros === this.lastScale) return `"${word}" appears twice in a row.`;
      const scale = 10n ** BigInt(zeros);
      // A bigger scale multiplies everything so far: "one lakh crore", "five thousand crore".
      if (zeros > this.lastScale) this.total = (this.total + this.current) * scale;
      else this.total += this.current * scale;
      this.current = 0n;
      this.lastScale = zeros;
      this.used = true;
      return "";
    }
    return `"${word}" isn't a number word.`;
  }

  value(): bigint {
    return this.total + this.current;
  }
}

export interface WordsToNumberOptions {
  /**
   * Decimal places of the minor unit the words may name: 2 (cents, the default) or 3 for
   * fils and baisa, where "two hundred fifty fils" is 0.250 and "and 250/1000" is allowed.
   */
  minorDigits?: number;
}

/**
 * Reads an English amount written in words back into digits — the check that the line on
 * a cheque says what the figure says. Understands US and British "and", hyphens, lakh and
 * crore, "point five six", "and 56/100" (or "and 250/1000"), "and fifty-six cents",
 * currency names and "only".
 */
export function wordsToNumber(
  text: string,
  options: WordsToNumberOptions = {},
): WordsToNumberResult {
  const fail = (error: string): WordsToNumberResult => ({ ok: false, error, value: "" });
  const minorPlaces = options?.minorDigits === 3 ? 3 : 2;
  const minorLimit = 10n ** BigInt(minorPlaces);
  if (typeof text !== "string") return fail("");
  const tokens = text
    .toLowerCase()
    .replace(/[-–—]/g, " ")
    .replace(/[^a-z0-9/\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return fail("");

  let negative = false;
  if (tokens[0] === "minus" || tokens[0] === "negative") {
    negative = true;
    tokens.shift();
  }

  const major = new Accumulator();
  const minor = new Accumulator();
  let segment: "major" | "minor" | "point" = "major";
  let pointDigits = "";
  let fraction: string | null = null;
  let sawMajorUnit = false;
  let sawMinorUnit = false;
  let done = false;

  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i];
    if (FILLER.has(word)) continue;
    if (done) {
      if (MAJOR_UNITS.has(word) || MINOR_UNITS.has(word)) continue;
      if (/^\d{1,3}\/1000?$/.test(word)) return fail("The cents are written twice.");
      return fail(`"${word}" comes after the end of the amount.`);
    }
    // "56/100" for cents, "250/1000" for fils: the numerator must fit the denominator.
    const fractionMatch = /^(\d{1,3})\/(1000?)$/.exec(word);
    if (fractionMatch) {
      if (fraction !== null || minor.used) return fail("The cents are written twice.");
      const places = fractionMatch[2].length - 1;
      if (fractionMatch[1].length > places) return fail(`"${word}" is not a valid fraction.`);
      fraction = fractionMatch[1].padStart(places, "0");
      continue;
    }
    if (MAJOR_UNITS.has(word)) {
      if (sawMajorUnit && !major.used) continue; // "rupees five thousand rupees"
      sawMajorUnit = true;
      if (major.used) segment = "minor";
      continue;
    }
    if (MINOR_UNITS.has(word)) {
      if (minor.used || fraction !== null) {
        done = true; // "… fifty-six cents" — the amount is complete
        continue;
      }
      if (sawMajorUnit) {
        segment = "minor"; // Indian style: "rupees five thousand and paise fifty"
        continue;
      }
      sawMinorUnit = true; // "fifty cents" — what came before was the minor part
      done = true;
      continue;
    }
    if (word === "point" || word === "dot") {
      if (segment === "point") return fail('"point" appears twice.');
      segment = "point";
      continue;
    }
    if (segment === "point") {
      const digit = WORD_VALUES[word];
      if (digit === undefined || digit > 9) {
        return fail(`After "point", spell the digits one by one: "point five six".`);
      }
      pointDigits += String(digit);
      continue;
    }
    if (/^\d+$/.test(word)) {
      if (segment !== "minor" || minor.used) return fail(`"${word}" — write the amount in words.`);
      minor.current = BigInt(word);
      minor.used = true;
      continue;
    }
    if (fraction !== null) return fail(`"${word}" comes after the /100 cents.`);
    const error = (segment === "minor" ? minor : major).add(word, tokens[i + 1]);
    if (error) return fail(error);
  }

  // "fifty cents" with no dollars: everything read so far was the minor part.
  if (sawMinorUnit && !sawMajorUnit && !minor.used) {
    minor.total = major.total;
    minor.current = major.current;
    minor.used = major.used;
    major.total = 0n;
    major.current = 0n;
    major.used = false;
  }
  if (!major.used && !minor.used && fraction === null) return fail("No number words found.");

  let frac = "";
  if (fraction !== null) frac = fraction;
  if (minor.used) {
    if (fraction !== null) return fail("The cents are written twice.");
    const cents = minor.value();
    if (cents >= minorLimit) return fail(`The cents must be under ${minorLimit}.`);
    frac = String(cents).padStart(minorPlaces, "0");
  }
  if (pointDigits) {
    if (frac) return fail("Use either cents or a decimal point, not both.");
    frac = pointDigits;
  }

  const int = String(major.value());
  return { ok: true, error: "", value: (negative ? "-" : "") + int + (frac ? `.${frac}` : "") };
}

/** True when two plain-digit amounts are the same number: "1234.5" and "1234.50". */
export function amountsMatch(a: string, b: string): boolean {
  const norm = (s: string) => {
    const negative = s.startsWith("-");
    const [int = "", frac = ""] = s.replace(/^-/, "").split(".");
    const i = int.replace(/^0+(?=\d)/, "") || "0";
    const f = frac.replace(/0+$/, "");
    const zero = /^0*$/.test(i) && !f;
    return `${negative && !zero ? "-" : ""}${i}${f ? `.${f}` : ""}`;
  };
  return norm(a) === norm(b);
}
