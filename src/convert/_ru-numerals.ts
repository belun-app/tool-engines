/**
 * Russian numerals in all six cases: cardinals with gender and unit agreement, decimals as
 * «целых / десятых», masculine ordinals, and the way back from words to digits.
 *
 * Everything works on digit strings and groups of three, so length never costs precision.
 * Forms follow the standard paradigm (gramota.ru «Письмовник», «Как склонять числительные»):
 * «сорок», «девяносто», «сто» have one oblique form; every part of a compound declines.
 */

export type RuCase = "nom" | "gen" | "dat" | "acc" | "ins" | "prep";
export type Gender = "m" | "f";

export const RU_CASES: readonly RuCase[] = ["nom", "gen", "dat", "acc", "ins", "prep"];

export interface RuUnit {
  /** After 1, after 2–4, after 5: рубль, рубля, рублей. */
  forms: readonly [string, string, string];
  gender: Gender;
}

type Six = readonly [string, string, string, string, string, string];

const caseIndex = (c: RuCase): number => Math.max(0, RU_CASES.indexOf(c));

/** пять, пяти, пяти, пять, пятью, пяти — everything that ends in a soft sign. */
const softSign = (word: string): Six => {
  const stem = word.slice(0, -1);
  return [word, `${stem}и`, `${stem}и`, word, `${stem}ью`, `${stem}и`];
};
/** сорок, девяносто, сто: one form for every oblique case. */
const oneOblique = (word: string, oblique: string): Six => [
  word,
  oblique,
  oblique,
  word,
  oblique,
  oblique,
];
/** пятьдесят → пятидесяти, пятьюдесятью: both halves decline. */
const tensOf = (unit: Six): Six => [
  `${unit[0]}десят`,
  `${unit[1]}десяти`,
  `${unit[2]}десяти`,
  `${unit[3]}десят`,
  `${unit[4]}десятью`,
  `${unit[5]}десяти`,
];
/** пятьсот → пятисот, пятистам, пятьюстами, пятистах. */
const hundredsOf = (unit: Six, direct: string): Six => [
  direct,
  `${unit[1]}сот`,
  `${unit[2]}стам`,
  direct,
  `${unit[4]}стами`,
  `${unit[5]}стах`,
];

const ONE_M: Six = ["один", "одного", "одному", "один", "одним", "одном"];
const ONE_F: Six = ["одна", "одной", "одной", "одну", "одной", "одной"];
const TWO_M: Six = ["два", "двух", "двум", "два", "двумя", "двух"];
const TWO_F: Six = ["две", "двух", "двум", "две", "двумя", "двух"];
const THREE: Six = ["три", "трёх", "трём", "три", "тремя", "трёх"];
const FOUR: Six = ["четыре", "четырёх", "четырём", "четыре", "четырьмя", "четырёх"];
const FIVE = softSign("пять");
const SIX = softSign("шесть");
const SEVEN = softSign("семь");
const EIGHT: Six = ["восемь", "восьми", "восьми", "восемь", "восемью", "восьми"];
const NINE = softSign("девять");
const ZERO: Six = ["ноль", "нуля", "нулю", "ноль", "нулём", "нуле"];

const EMPTY_SIX: Six = ["", "", "", "", "", ""];
const ONES_M: Six[] = [EMPTY_SIX, ONE_M, TWO_M, THREE, FOUR, FIVE, SIX, SEVEN, EIGHT, NINE];
const ONES_F: Six[] = [EMPTY_SIX, ONE_F, TWO_F, THREE, FOUR, FIVE, SIX, SEVEN, EIGHT, NINE];
const TEENS: Six[] = [
  "десять",
  "одиннадцать",
  "двенадцать",
  "тринадцать",
  "четырнадцать",
  "пятнадцать",
  "шестнадцать",
  "семнадцать",
  "восемнадцать",
  "девятнадцать",
].map(softSign);
const TENS: Six[] = [
  EMPTY_SIX,
  EMPTY_SIX,
  softSign("двадцать"),
  softSign("тридцать"),
  oneOblique("сорок", "сорока"),
  tensOf(FIVE),
  tensOf(SIX),
  tensOf(SEVEN),
  tensOf(EIGHT),
  oneOblique("девяносто", "девяноста"),
];
const HUNDREDS: Six[] = [
  EMPTY_SIX,
  oneOblique("сто", "ста"),
  hundredsOf(TWO_M, "двести"),
  hundredsOf(THREE, "триста"),
  hundredsOf(FOUR, "четыреста"),
  hundredsOf(FIVE, "пятьсот"),
  hundredsOf(SIX, "шестьсот"),
  hundredsOf(SEVEN, "семьсот"),
  hundredsOf(EIGHT, "восемьсот"),
  hundredsOf(NINE, "девятьсот"),
];

const SCALES: RuUnit[] = [
  { forms: ["", "", ""], gender: "m" },
  { forms: ["тысяча", "тысячи", "тысяч"], gender: "f" },
  { forms: ["миллион", "миллиона", "миллионов"], gender: "m" },
  { forms: ["миллиард", "миллиарда", "миллиардов"], gender: "m" },
  { forms: ["триллион", "триллиона", "триллионов"], gender: "m" },
  { forms: ["квадриллион", "квадриллиона", "квадриллионов"], gender: "m" },
  { forms: ["квинтиллион", "квинтиллиона", "квинтиллионов"], gender: "m" },
];

/** Splits a digit string into 3-digit group values, units group first. */
function splitGroups(digits: string): number[] {
  const groups: number[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.push(Number(digits.slice(Math.max(0, end - 3), end)));
  }
  return groups;
}

const endsInOne = (n: number): boolean => n % 10 === 1 && n % 100 !== 11;

/** Picks the right one of three Russian plural forms for a count. */
function pluralRu(n: number, forms: readonly [string, string, string]): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (endsInOne(n)) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

const isSki = (word: string): boolean => word.endsWith("ский");
const isAya = (word: string): boolean => word.endsWith("ая");

/**
 * One word of a unit in an oblique case, or in the accusative singular. The pattern is read off
 * the dictionary form: an adjective (белорусский, целая), -ь (рубль, юань), -ия (рупия),
 * -а (копейка), a consonant (доллар), or no change at all (евро, тенге).
 */
function declineWord(
  one: string,
  genSingular: string,
  many: string,
  c: RuCase,
  plural: boolean,
): string {
  const i = caseIndex(c);
  if (one === many) return one;
  if (isSki(one)) {
    const endings = plural
      ? ["ие", "их", "им", "ие", "ими", "их"]
      : ["ий", "ого", "ому", "ий", "им", "ом"];
    return one.slice(0, -2) + endings[i];
  }
  if (isAya(one)) {
    const endings = plural
      ? ["ые", "ых", "ым", "ые", "ыми", "ых"]
      : ["ая", "ой", "ой", "ую", "ой", "ой"];
    return one.slice(0, -2) + endings[i];
  }
  if (c === "gen") return plural ? many : genSingular;
  const last = one.slice(-1);
  const soft = last === "ь" || one.endsWith("ия");
  const stem = last === "ь" || last === "а" || last === "я" ? one.slice(0, -1) : one;
  if (plural) {
    const oblique = { dat: "м", ins: "ми", prep: "х" }[c as "dat" | "ins" | "prep"];
    return stem + (soft ? "я" : "а") + oblique;
  }
  // Unstressed endings after ж, ш, ч, щ, ц take -е-: тысячей, пойшей.
  const hush = /[жшчщц]$/.test(stem);
  if (last === "ь") {
    return stem + ["ь", "я", "ю", "ь", one === "рубль" ? "ём" : "ем", "е"][i];
  }
  if (one.endsWith("ия")) return stem + ["я", "и", "и", "ю", "ей", "и"][i];
  if (last === "а") return stem + ["а", "ы", "е", "у", hush ? "ей" : "ой", "е"][i];
  return stem + ["", "а", "у", "", hush ? "ем" : "ом", "е"][i];
}

function declineUnit(unit: RuUnit, c: RuCase, plural: boolean): string {
  const [one, two, many] = unit.forms.map((f) => f.split(" "));
  return one.map((word, k) => declineWord(word, two[k], many[k], c, plural)).join(" ");
}

/**
 * The unit word after a count: «21 рубль», «к двадцати двум рублям». `n` is the last group of
 * three; a zero group takes the genitive plural whatever the case («к пяти тысячам рублей»).
 */
export function ruUnitForm(n: number, unit: RuUnit, c: RuCase = "nom"): string {
  if (c === "nom") return pluralRu(n, unit.forms);
  if (c === "acc") return endsInOne(n) ? declineUnit(unit, c, false) : pluralRu(n, unit.forms);
  if (n % 1000 === 0) return unit.forms[2];
  return declineUnit(unit, c, !endsInOne(n));
}

/** 1–999 in words; "" for 0. */
export function ruThree(n: number, gender: Gender, c: RuCase = "nom"): string {
  const i = caseIndex(c);
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds) parts.push(HUNDREDS[hundreds][i]);
  if (rest >= 10 && rest < 20) {
    parts.push(TEENS[rest - 10][i]);
  } else {
    const tens = Math.floor(rest / 10);
    const ones = rest % 10;
    if (tens) parts.push(TENS[tens][i]);
    if (ones) parts.push((gender === "f" ? ONES_F : ONES_M)[ones][i]);
  }
  return parts.join(" ");
}

/** A whole number in words, optionally followed by its unit: «двадцати одного рубля». */
export function ruInteger(digits: string, unit?: RuUnit, c: RuCase = "nom"): string {
  const groups = splitGroups(digits);
  const out: string[] = [];
  if (groups.every((g) => g === 0)) {
    out.push(ZERO[caseIndex(c)]);
  } else {
    for (let i = groups.length - 1; i >= 0; i--) {
      const group = groups[i];
      if (!group) continue;
      if (i === 0) {
        out.push(ruThree(group, unit ? unit.gender : "m", c));
      } else {
        out.push(ruThree(group, SCALES[i].gender, c), ruUnitForm(group, SCALES[i], c));
      }
    }
  }
  if (unit) out.push(ruUnitForm(groups[0], unit, c));
  return out.join(" ");
}

/** Root of the Russian fraction name for a denominator of 10^n: десят-, сот-, тысячн-, … */
const FRACTION_SCALES = [
  "",
  "тысячн",
  "миллионн",
  "миллиардн",
  "триллионн",
  "квадриллионн",
  "квинтиллионн",
];
/** Longest fraction the names above cover: стоквинтиллионных, 20 decimal places. */
const MAX_FRACTION_PLACES = 20;

function ruFractionUnit(places: number): RuUnit {
  let root: string;
  if (places === 1) root = "десят";
  else if (places === 2) root = "сот";
  else root = ["", "десяти", "сто"][places % 3] + FRACTION_SCALES[Math.floor(places / 3)];
  return { forms: [`${root}ая`, `${root}ых`, `${root}ых`], gender: "f" };
}

const WHOLE: RuUnit = { forms: ["целая", "целых", "целых"], gender: "f" };

/** «одна целая пять десятых», «ноль целых сто двадцать пять тысячных». */
export function ruDecimal(int: string, frac: string, c: RuCase = "nom"): string {
  const fracDigits = frac.replace(/^0+(?=\d)/, "");
  return `${ruInteger(int, WHOLE, c)} ${ruInteger(fracDigits, ruFractionUnit(frac.length), c)}`;
}

const ORDINAL_ONES = [
  "",
  "первый",
  "второй",
  "третий",
  "четвёртый",
  "пятый",
  "шестой",
  "седьмой",
  "восьмой",
  "девятый",
];
const ORDINAL_TENS = [
  "",
  "",
  "двадцатый",
  "тридцатый",
  "сороковой",
  "пятидесятый",
  "шестидесятый",
  "семидесятый",
  "восьмидесятый",
  "девяностый",
];
const ORDINAL_SCALES = [
  "",
  "тысячный",
  "миллионный",
  "миллиардный",
  "триллионный",
  "квадриллионный",
  "квинтиллионный",
];

/** First half of «двадцатипятитысячный»: genitives run together, but сто, девяносто, одно. */
function ordinalPrefix(n: number): string {
  if (n === 1) return "";
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const tens = Math.floor(rest / 10);
  const ones = rest % 10;
  let out = hundreds === 1 ? "сто" : HUNDREDS[hundreds][1];
  if (rest >= 10 && rest < 20) return out + TEENS[rest - 10][1];
  out += tens === 9 ? "девяносто" : TENS[tens][1];
  return out + (ones === 1 ? "одно" : ONES_M[ones][1]);
}

/** Masculine nominative ordinal: «двадцать первый», «тысяча двести тридцать четвёртый». */
export function ruOrdinal(digits: string): string {
  const groups = splitGroups(digits);
  const low = groups.findIndex((g) => g !== 0);
  if (low < 0) return "нулевой";
  let high = groups.length - 1;
  while (groups[high] === 0) high--;
  const out: string[] = [];
  for (let i = high; i > low; i--) {
    const group = groups[i];
    if (!group) continue;
    // A leading single thousand is usually read without «одна»: «тысяча девятьсот первый».
    if (!(i === high && group === 1)) out.push(ruThree(group, SCALES[i].gender));
    out.push(ruUnitForm(group, SCALES[i]));
  }
  const group = groups[low];
  if (low > 0) {
    out.push(ordinalPrefix(group) + ORDINAL_SCALES[low]);
    return out.join(" ");
  }
  const hundreds = Math.floor(group / 100);
  const rest = group % 100;
  if (rest === 0) {
    out.push(hundreds === 1 ? "сотый" : `${HUNDREDS[hundreds][1]}ый`);
    return out.join(" ");
  }
  if (hundreds) out.push(HUNDREDS[hundreds][0]);
  const tens = Math.floor(rest / 10);
  const ones = rest % 10;
  if (tens === 1) out.push(`${TEENS[ones][0].slice(0, -1)}ый`);
  else if (!ones) out.push(ORDINAL_TENS[tens]);
  else {
    if (tens) out.push(TENS[tens][0]);
    out.push(ORDINAL_ONES[ones]);
  }
  return out.join(" ");
}

/* ── words back to digits ─────────────────────────────────────────────────────────────── */

export interface RuWordsResult {
  ok: boolean;
  /** Human-readable problem in Russian, or "" when there is none (or the input is empty). */
  error: string;
  /** The amount as plain digits: "1234.56", "-5", "4500000". */
  value: string;
}

const plain = (word: string): string => word.toLowerCase().replace(/ё/g, "е");

/** Every case form of a unit, plain-spelled, one entry per word of the unit. */
function unitWords(unit: RuUnit): string[] {
  const out = new Set<string>();
  for (const c of RU_CASES) {
    for (const n of [1, 2, 5]) {
      for (const word of ruUnitForm(n, unit, c).split(" ")) out.add(plain(word));
    }
  }
  return [...out].filter(Boolean);
}

interface Lexicon {
  values: Map<string, number>;
  scales: Map<string, number>;
  whole: Set<string>;
  /** Fraction name → decimal places: сотых → 2. */
  fractions: Map<string, number>;
}

let lexicon: Lexicon | null = null;

function getLexicon(): Lexicon {
  if (lexicon) return lexicon;
  const values = new Map<string, number>();
  const add = (six: Six, value: number) => {
    for (const form of six) if (form) values.set(plain(form), value);
  };
  add(ZERO, 0);
  values.set("нуль", 0);
  for (let i = 1; i < 10; i++) {
    add(ONES_M[i], i);
    add(ONES_F[i], i);
    add(HUNDREDS[i], i * 100);
    if (i > 1) add(TENS[i], i * 10);
  }
  TEENS.forEach((six, i) => add(six, i + 10));
  // Variant instrumentals, both standard: восьмью, восьмьюдесятью, восьмьюстами.
  values.set("восьмью", 8);
  values.set("восьмьюдесятью", 80);
  values.set("восьмьюстами", 800);

  const scales = new Map<string, number>();
  for (let i = 1; i < SCALES.length; i++) {
    for (const word of unitWords(SCALES[i])) scales.set(word, i * 3);
  }
  scales.set("тысячью", 3);
  scales.set("тыс", 3);
  scales.set("млн", 6);
  scales.set("млрд", 9);
  scales.set("трлн", 12);

  const fractions = new Map<string, number>();
  for (let places = 1; places <= MAX_FRACTION_PLACES; places++) {
    for (const word of unitWords(ruFractionUnit(places))) fractions.set(word, places);
  }
  lexicon = { values, scales, whole: new Set(unitWords(WHOLE)), fractions };
  return lexicon;
}

/** Running total of one amount; BigInt so every digit survives. */
class RuAccumulator {
  total = 0n;
  current = 0;
  lastScale = Number.POSITIVE_INFINITY;
  used = false;
  private zero = false;

  /** False when the word cannot follow what came before it («пять двадцать»). */
  addValue(v: number): boolean {
    if (this.zero) return false;
    const rest = this.current % 100;
    if (v === 0) {
      if (this.used) return false;
      this.zero = true;
    } else if (v >= 100) {
      if (this.current) return false;
    } else if (v >= 10) {
      if (rest) return false;
    } else if (rest % 10 || (rest > 0 && rest < 20)) {
      return false;
    }
    this.current += v;
    this.used = true;
    return true;
  }

  addScale(zeros: number): boolean {
    if (this.zero || zeros >= this.lastScale) return false;
    // «тысяча» on its own means one thousand.
    this.total += BigInt(this.current || 1) * 10n ** BigInt(zeros);
    this.current = 0;
    this.lastScale = zeros;
    this.used = true;
    return true;
  }

  value(): bigint {
    return this.total + BigInt(this.current);
  }
}

/** Words that carry no value in a written amount, prepositions included. */
const FILLER = new Set(
  "и всего ровно итого сумма сумму сша стерлингов не более менее свыше о об от до в на с со к ко из по около".split(
    " ",
  ),
);
const FILLER_STEM = /^(?:российск|белорусск|китайск)/;
const SHORT_MAJOR = new Set(["руб", "р", "тг"]);
const SHORT_MINOR = new Set(["коп"]);

export interface RuWordsOptions {
  /** Currency units to recognise besides the abbreviations «руб.» and «коп.». */
  major?: readonly RuUnit[];
  minor?: readonly RuUnit[];
  /** Decimal places of the minor unit: 2 (kopecks, the default) or 3. */
  minorDigits?: number;
}

const unitSets = new WeakMap<readonly RuUnit[], Set<string>>();

function unitSet(units: readonly RuUnit[] | undefined): Set<string> {
  if (!units) return new Set();
  let set = unitSets.get(units);
  if (!set) {
    set = new Set(units.flatMap(unitWords));
    unitSets.set(units, set);
  }
  return set;
}

/** A figure in front of the brackets: «1 234,56 руб. (», «50 000 (». */
const LEADING_FIGURE = /^[-−–]?[\d\s.,₽$€£₴₸]*(?:руб[а-я]*\.?|р\.)?\s*\(/;
/** Everything from the tax remark on: «, в том числе НДС 22% — …», «, без НДС». */
const TAX_TAIL = /[,;(]?\s*(?:в\s+том\s+числе|в\s+т\.\s*ч\.|кроме\s+того|без\s+ндс|ндс)[\s\S]*$/;

/**
 * Reads a Russian amount in words back into digits, in any case: «одна тысяча двести рублей
 * 50 копеек», «одной целой пяти десятых», «1 200 (одна тысяча двести) рублей». A leading
 * figure before the bracket and a trailing «в том числе НДС …» are skipped.
 */
export function parseRuWords(text: string, options: RuWordsOptions = {}): RuWordsResult {
  const fail = (error: string): RuWordsResult => ({ ok: false, error, value: "" });
  if (typeof text !== "string") return fail("");
  const { values, scales, whole, fractions } = getLexicon();
  const majorWords = unitSet(options.major);
  const minorWords = unitSet(options.minor);
  const places = options.minorDigits === 3 ? 3 : 2;

  const tokens = plain(text)
    .trim()
    .replace(LEADING_FIGURE, "")
    .replace(TAX_TAIL, "")
    .replace(/[^а-я0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return fail("");

  const misplaced = (word: string) => fail(`Слово «${word}» стоит не на месте.`);
  const noNumber = (word: string) => fail(`Перед словом «${word}» нет числа.`);

  let negative = false;
  let acc = new RuAccumulator();
  /** What is being read: the whole part, the digits after «целых», or the kopecks. */
  let segment: "int" | "frac" | "minor" = "int";
  let int: string | null = null;
  let frac = "";
  let minorFigure: string | null = null;
  let done = false;

  for (const word of tokens) {
    if (FILLER.has(word) || FILLER_STEM.test(word)) continue;
    if (word === "минус") {
      if (negative || acc.used || int !== null) return misplaced(word);
      negative = true;
      continue;
    }
    const isMajor = majorWords.has(word) || SHORT_MAJOR.has(word);
    const isMinor = minorWords.has(word) || SHORT_MINOR.has(word);
    if (isMajor && int === null) {
      // «дирхам» is a coin in one country and a banknote in another: the first one is major.
      if (!acc.used) return noNumber(word);
      int = String(acc.value());
      acc = new RuAccumulator();
      segment = "minor";
      continue;
    }
    if (isMajor && frac && !acc.used) continue; // «одна целая пять десятых рубля»
    if (isMinor && segment !== "frac" && !frac && !done) {
      if (!acc.used && minorFigure === null) return noNumber(word);
      if (minorFigure === null) minorFigure = String(acc.value());
      int ??= "0";
      done = true;
      continue;
    }
    if (isMajor || isMinor) return misplaced(word);
    if (done) return fail(`После копеек лишнее слово «${word}».`);
    if (/^\d+$/.test(word)) {
      if (segment !== "minor" || frac || acc.used || minorFigure !== null) {
        return fail(`«${word}»: запишите сумму словами, цифрами допустимы только копейки.`);
      }
      minorFigure = word;
      continue;
    }
    if (whole.has(word)) {
      if (int !== null || !acc.used) return misplaced(word);
      int = String(acc.value());
      acc = new RuAccumulator();
      segment = "frac";
      continue;
    }
    const fractionPlaces = fractions.get(word);
    if (fractionPlaces !== undefined) {
      if (segment !== "frac" || !acc.used) return noNumber(word);
      frac = String(acc.value()).padStart(fractionPlaces, "0");
      if (frac.length > fractionPlaces) return fail(`Числитель слишком велик для «${word}».`);
      acc = new RuAccumulator();
      segment = "minor";
      continue;
    }
    const value = values.get(word);
    const zeros = scales.get(word);
    if (value === undefined && zeros === undefined) {
      return fail(`«${word}» — такого числительного нет.`);
    }
    if (frac || minorFigure !== null) return misplaced(word);
    const fits = value !== undefined ? acc.addValue(value) : acc.addScale(zeros ?? 0);
    if (!fits) return fail(`«${word}» не может стоять после предыдущего слова.`);
  }

  if (segment === "frac") return fail("После «целых» нужны десятые, сотые или тысячные.");
  if (int === null) {
    if (!acc.used) return fail("Здесь нет числительных.");
    int = String(acc.value());
  } else if (!done && (acc.used || minorFigure !== null)) {
    return fail("После рублей не хватает слова «копеек».");
  }
  if (minorFigure !== null) {
    const coins = minorFigure.replace(/^0+(?=\d)/, "");
    if (coins.length > places) return fail(`Копеек должно быть меньше ${10 ** places}.`);
    frac = coins.padStart(places, "0");
  }
  return { ok: true, error: "", value: (negative ? "-" : "") + int + (frac ? `.${frac}` : "") };
}
