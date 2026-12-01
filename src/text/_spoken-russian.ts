/**
 * Russian text the way it is said: «48,6 млн ₽» is three pieces on paper and seven words out
 * loud. The twin of _spoken-english.ts. Numerals are written out in the nominative: the case
 * of the sentence changes their endings, never how many words there are.
 */
import {
  type Gender,
  type RuUnit,
  ruDecimal,
  ruInteger,
  ruOrdinal,
  ruUnitForm,
} from "../convert/_ru-numerals.js";
import type { SpokenToken } from "./_spoken-english.js";

const unit = (one: string, few: string, many: string, gender: Gender = "m"): RuUnit => ({
  forms: [one, few, many],
  gender,
});

const RUBLE = /* @__PURE__ */ unit("рубль", "рубля", "рублей");
const KOPECK = /* @__PURE__ */ unit("копейка", "копейки", "копеек", "f");
const DOLLAR = /* @__PURE__ */ unit("доллар", "доллара", "долларов");
const EURO = /* @__PURE__ */ unit("евро", "евро", "евро");
const CENT = /* @__PURE__ */ unit("цент", "цента", "центов");
const HOUR = /* @__PURE__ */ unit("час", "часа", "часов");

/** Units read in full, as they are written after a number. */
const UNITS: Record<string, RuUnit> = {
  "%": /* @__PURE__ */ unit("процент", "процента", "процентов"),
  "₽": RUBLE,
  руб: RUBLE,
  коп: KOPECK,
  $: DOLLAR,
  "€": EURO,
  "£": /* @__PURE__ */ unit("фунт", "фунта", "фунтов"),
  "¥": /* @__PURE__ */ unit("иена", "иены", "иен", "f"),
  "₸": /* @__PURE__ */ unit("тенге", "тенге", "тенге"),
  км: /* @__PURE__ */ unit("километр", "километра", "километров"),
  м: /* @__PURE__ */ unit("метр", "метра", "метров"),
  см: /* @__PURE__ */ unit("сантиметр", "сантиметра", "сантиметров"),
  мм: /* @__PURE__ */ unit("миллиметр", "миллиметра", "миллиметров"),
  "м²": /* @__PURE__ */ unit("квадратный метр", "квадратных метра", "квадратных метров"),
  "м³": /* @__PURE__ */ unit("кубический метр", "кубических метра", "кубических метров"),
  кг: /* @__PURE__ */ unit("килограмм", "килограмма", "килограммов"),
  г: /* @__PURE__ */ unit("грамм", "грамма", "граммов"),
  мг: /* @__PURE__ */ unit("миллиграмм", "миллиграмма", "миллиграммов"),
  т: /* @__PURE__ */ unit("тонна", "тонны", "тонн", "f"),
  га: /* @__PURE__ */ unit("гектар", "гектара", "гектаров"),
  л: /* @__PURE__ */ unit("литр", "литра", "литров"),
  мл: /* @__PURE__ */ unit("миллилитр", "миллилитра", "миллилитров"),
  ч: HOUR,
  мин: /* @__PURE__ */ unit("минута", "минуты", "минут", "f"),
  сек: /* @__PURE__ */ unit("секунда", "секунды", "секунд", "f"),
  мс: /* @__PURE__ */ unit("миллисекунда", "миллисекунды", "миллисекунд", "f"),
  шт: /* @__PURE__ */ unit("штука", "штуки", "штук", "f"),
  чел: /* @__PURE__ */ unit("человек", "человека", "человек"),
  "км/ч": /* @__PURE__ */ unit("километр в час", "километра в час", "километров в час"),
  "м/с": /* @__PURE__ */ unit("метр в секунду", "метра в секунду", "метров в секунду"),
  "°": /* @__PURE__ */ unit("градус", "градуса", "градусов"),
  // Latin C and Cyrillic С look the same and are both typed.
  "°c": /* @__PURE__ */ unit("градус Цельсия", "градуса Цельсия", "градусов Цельсия"),
  "°с": /* @__PURE__ */ unit("градус Цельсия", "градуса Цельсия", "градусов Цельсия"),
  кб: /* @__PURE__ */ unit("килобайт", "килобайта", "килобайт"),
  мб: /* @__PURE__ */ unit("мегабайт", "мегабайта", "мегабайт"),
  гб: /* @__PURE__ */ unit("гигабайт", "гигабайта", "гигабайт"),
  тб: /* @__PURE__ */ unit("терабайт", "терабайта", "терабайт"),
  вт: /* @__PURE__ */ unit("ватт", "ватта", "ватт"),
  квт: /* @__PURE__ */ unit("киловатт", "киловатта", "киловатт"),
  гц: /* @__PURE__ */ unit("герц", "герца", "герц"),
  мгц: /* @__PURE__ */ unit("мегагерц", "мегагерца", "мегагерц"),
  ггц: /* @__PURE__ */ unit("гигагерц", "гигагерца", "гигагерц"),
};

const SCALES: Record<string, RuUnit> = {
  тыс: /* @__PURE__ */ unit("тысяча", "тысячи", "тысяч", "f"),
  млн: /* @__PURE__ */ unit("миллион", "миллиона", "миллионов"),
  млрд: /* @__PURE__ */ unit("миллиард", "миллиарда", "миллиардов"),
  трлн: /* @__PURE__ */ unit("триллион", "триллиона", "триллионов"),
};
/** The same written in full: «$5 миллионов». */
const SCALE_WORD = /^(тысяч[аиу]?|миллион(а|ов)?|миллиард(а|ов)?|триллион(а|ов)?)$/;

const MONTHS =
  /* @__PURE__ */ "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(
    " ",
  );
const YEAR_WORD = /^(год|года|году|годом|годе|г)$/;
/** Nouns a lone Roman letter is a numeral before: «V век», «I квартал». */
const ROMAN_NOUN =
  /^(век|века|веке|веков|в|вв|квартал|квартала|квартале|полугоди[еяи]|тысячелети[еяи]|съезд|съезда|съезде|степени|место|глава|том|тома|томе|этап|этапа|этапе|группы|категории)$/;

/** Abbreviations that take more words to say than to write. */
const ABBREVIATIONS: Record<string, string> = {
  "т.д": "так далее",
  "т.п": "тому подобное",
  "т.е": "то есть",
  "т.к": "так как",
  "т.н": "так называемый",
  "т.о": "таким образом",
  "и.о": "исполняющий обязанности",
  "н.э": "нашей эры",
  "к.т.н": "кандидат технических наук",
  "д.т.н": "доктор технических наук",
  "&": "и",
  "+": "плюс",
  "=": "равно",
  "№": "номер",
  "§": "параграф",
};

const hasSound = (s: string) => /[\p{L}\p{Nd}]/u.test(s);
const split = (phrase: string) => phrase.split(" ");
const own = <T>(table: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

/** «1998» is «тысяча девятьсот…», without «одна». */
const whole = (digits: string, u?: RuUnit): string[] =>
  split(ruInteger(digits, u).replace(/^одна тысяча/, "тысяча"));

/** «05» is «ноль пять»; nothing past квинтиллионы has a name, so it is read digit by digit. */
function plain(digits: string): string[] {
  if (digits.length > 21) return [...digits].flatMap((d) => whole(d));
  const zeros = (digits.match(/^0+(?=\d)/) ?? [""])[0].length;
  return [...Array<string>(zeros).fill("ноль"), ...whole(digits.slice(zeros))];
}

interface Amount {
  int: string;
  frac: string;
}
function amount(raw: string): Amount {
  const [int, frac = ""] = raw.split(/[.,]/);
  return { int, frac };
}

/** «от десяти», «до двенадцати целых пяти десятых»: the genitive of a number. */
const genitive = (a: Amount): string[] =>
  a.int.length > 21 || a.frac.length > 20
    ? plain(a.int)
    : split(a.frac ? ruDecimal(a.int, a.frac, "gen") : ruInteger(a.int, undefined, "gen"));

/** «квадратных метра» after a fraction is «квадратного метра». */
const afterFraction = (u: RuUnit) => split(u.forms[1].replace(/ых(?= )/, "ого"));

function counted(a: Amount, u?: RuUnit): string[] {
  if (a.frac && a.int.length <= 21 && a.frac.length <= 20) {
    return [...split(ruDecimal(a.int, a.frac)), ...(u ? afterFraction(u) : [])];
  }
  if (!u || a.int.length > 21) return [...plain(a.int), ...(u ? split(u.forms[2]) : [])];
  return whole(a.int, u);
}

const ordinal = (digits: string): string[] => split(ruOrdinal(digits));
/** первый → первое, первого; третий → третье, третьего. */
function ordinalAs(digits: string, ending: "ое" | "ого"): string[] {
  const words = ordinal(digits);
  const last = words[words.length - 1];
  const end = last === "третий" ? (ending === "ое" ? "ье" : "ьего") : ending;
  return [...words.slice(0, -1), last.slice(0, -2) + end];
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
const ROMAN_FORM = /^(?=.)M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;
function romanValue(s: string): number {
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i]];
    total += v < (ROMAN[s[i + 1]] ?? 0) ? -v : v;
  }
  return total;
}

const ADDRESS =
  /^(https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.]+|[a-zа-яё\d-]+\.(ru|рф|com|org|net|io|app|su|by|kz|me|tv|info)(\/\S*)?)$/i;
const SAID_MARK: Record<string, string> = {
  ".": "точка",
  "/": "слэш",
  "@": "собака",
  "-": "дефис",
  _: "подчёркивание",
  ":": "двоеточие",
  "?": "вопросительный знак",
  "=": "равно",
  "&": "амперсанд",
  "#": "решётка",
};
/** www.belun.app/ru → belun точка app слэш ru. The protocol and "www." are not said. */
function addressWords(core: string): string[] {
  const body = core.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  const parts = body.replace(/\/$/, "").match(/\p{L}+|\d+|[^\p{L}\d]/gu) ?? [];
  return parts.flatMap((p) => (/^\d+$/.test(p) ? plain(p) : split(SAID_MARK[p] ?? p)));
}

const NUM = "\\d+(?:[.,]\\d+)?";
const PREFIX_MONEY = /* @__PURE__ */ new RegExp(`^([$€£¥₽₸])(${NUM})$`);
const ATTACHED = /* @__PURE__ */ new RegExp(`^([+−–-]?)(${NUM})([^\\d.,+-]{1,5})$`);
const PLAIN = /* @__PURE__ */ new RegExp(`^([+−–-]?)(${NUM})$`);
const RANGE = /* @__PURE__ */ new RegExp(`^(${NUM})[–—-](${NUM})([^\\d.,+-]{0,4})$`);
const PHONE = /^(\+7|8)[\s-]?\(?(\d{3,4})\)?[\s-]?(\d{2,3})[\s-](\d{2})[\s-](\d{2})(?!\d)/;

const trimEnd = (s: string) => s.replace(/[)"”’'»\]}>*_~`,;:!?.…]+$/, "");
const trimStart = (s: string) => s.replace(/^[(«"“„‘'[{<*_~`]+/, "");
const bare = (s: string | undefined) => (s ? trimEnd(trimStart(s)) : "");
/** No full stop or comma between this token and the next: «48,6 млн», not «5. Руб». */
const open = (s: string | undefined) => !!s && /[\p{L}\d%₽$€£¥₸°²³]$/u.test(s);

/** A unit that stands apart from its number. A lone capital is a letter: «корпус 3 Т». */
const unitApart = (s: string): RuUnit | undefined =>
  /^[А-ЯЁ]$/.test(s) ? undefined : own(UNITS, s.toLowerCase());

const isYear = (a: Amount) => !a.frac && /^(1\d|20)\d\d$/.test(a.int);

interface Said {
  words: string[];
  consumed: number;
}

/** A number with what follows it: «48,6» + «млн» + «руб.». `known` is a unit already read. */
function withTail(a: Amount, isOpen: boolean, next: readonly string[], known?: RuUnit): Said {
  const first = isOpen ? bare(next[0]) : "";
  const scale = own(SCALES, first.toLowerCase());
  if (scale) {
    // «48,6 млн. руб.» goes on after the full stop of the abbreviation.
    const u = known ?? unitApart(bare(next[1]));
    const head = a.frac ? [...counted(a), scale.forms[1]] : whole(a.int, scale);
    return {
      words: [...head, ...(u ? split(u.forms[2]) : [])],
      consumed: u && !known ? 2 : 1,
    };
  }
  if (known && SCALE_WORD.test(first)) {
    return { words: [...counted(a), first, ...split(known.forms[2])], consumed: 1 };
  }
  if (known) return { words: money(a, known), consumed: 0 };
  const u = unitApart(first);
  if (!u || (first === "г" && isYear(a))) return { words: counted(a), consumed: 0 };
  return { words: money(a, u), consumed: 1 };
}

/** «19,99 ₽» is nineteen roubles ninety-nine kopecks; anything else is a number of units. */
function money(a: Amount, u: RuUnit): string[] {
  const minor = u === RUBLE ? KOPECK : u === DOLLAR || u === EURO ? CENT : undefined;
  if (!minor || a.frac.length !== 2 || a.int.length > 21) return counted(a, u);
  return [...whole(a.int, u), ...(Number(a.frac) ? whole(String(Number(a.frac)), minor) : [])];
}

const signWords = (sign: string) => (sign === "+" ? ["плюс"] : sign ? ["минус"] : []);

/** One half, three quarters: «одна вторая», «три четвёртых». */
function fractionWords(a: number, b: number): string[] {
  const last = ordinal(String(b));
  const stem = b === 3 ? "треть" : last[last.length - 1].slice(0, -2);
  const one = a % 10 === 1 && a % 100 !== 11;
  const part = b === 3 ? (one ? "треть" : "трети") : stem + (one ? "ая" : "ых");
  return whole(String(a), { forms: ["", "", ""], gender: "f" })
    .filter(Boolean)
    .concat([...last.slice(0, -1), part]);
}

/** Words of one token without its outer punctuation, or null when it is read as written. */
function expand(core: string, raw: string, next: readonly string[]): Said | null {
  let m: RegExpMatchArray | null;
  const done = (words: string[], consumed = 0): Said => ({ words, consumed });
  const isOpen = open(raw);
  const after = isOpen ? bare(next[0]).toLowerCase() : "";

  const abbreviation = own(ABBREVIATIONS, core.toLowerCase());
  if (abbreviation) return done(split(abbreviation));

  // +7 (495) 123-45-67 and 8 800 555-35-35 are said by the groups they are written in.
  m = /^[+8]/.test(core) ? [core, ...next].join(" ").match(PHONE) : null;
  if (m) {
    const first = m[1] === "8" ? ["восемь"] : ["плюс", "семь"];
    return done([...first, ...m.slice(2, 6).flatMap(plain)], (m[0].match(/\s/g) ?? []).length);
  }

  m = core.match(PREFIX_MONEY);
  if (m) return withTail(amount(m[2]), isOpen, next, UNITS[m[1]]);

  m = core.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (m) {
    const hour = String(Number(m[1]));
    if (m[2] === "00") return done([...whole(hour), ruUnitForm(Number(hour), HOUR)]);
    return done([...whole(hour), ...plain(m[2])]);
  }

  m = core.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31 && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    const month = MONTHS[Number(m[2]) - 1];
    return done([
      ...ordinalAs(String(Number(m[1])), "ое"),
      month,
      ...ordinalAs(year, "ого"),
      "года",
    ]);
  }

  // 555-35-35, 8-800-555-35-35
  if (/^\d{1,4}(-\d{2,4}){2,4}$/.test(core)) return done(core.split("-").flatMap(plain));

  // 1-й, 5-го, 90-х
  m = core.match(/^(\d{1,4})-(й|го|му|м|я|ю|е|х|ми|ый|ой|ая|ое|ые|ых|ым)$/);
  if (m) return done(ordinal(m[1]));

  m = core.match(RANGE);
  if (m) {
    const [a, b] = [amount(m[1]), amount(m[2])];
    const attached = own(UNITS, m[3].toLowerCase());
    if (!m[3] || attached) {
      const apart = m[3] || YEAR_WORD.test(after) ? undefined : unitApart(after);
      const u = attached ?? apart;
      if (isYear(a) && isYear(b) && !u) {
        return done(["с", ...ordinalAs(a.int, "ого"), "по", ...ordinal(b.int)]);
      }
      const tail = u ? (b.frac ? afterFraction(u) : split(u.forms[2])) : [];
      return done(["от", ...genitive(a), "до", ...genitive(b), ...tail], apart ? 1 : 0);
    }
  }

  m = core.match(/^(\d{1,3})\/(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 0 && a < b && b <= 20) return done(fractionWords(a, b));
    return done([...plain(m[1]), "на", ...plain(m[2])]);
  }

  m = core.match(PLAIN);
  if (m) {
    const a = amount(m[2]);
    const sign = signWords(m[1]);
    if (!a.frac && Number(a.int) <= 31 && MONTHS.includes(after)) {
      return done(ordinalAs(String(Number(a.int)), "ое"));
    }
    if (isYear(a) && YEAR_WORD.test(after)) return done(ordinal(a.int));
    const said = withTail(a, isOpen, next);
    return done([...sign, ...said.words], said.consumed);
  }

  m = core.match(ATTACHED);
  if (m) {
    const a = amount(m[2]);
    const key = m[3].toLowerCase();
    const u = own(UNITS, key);
    if (u) return done([...signWords(m[1]), ...money(a, u)]);
    if (Object.hasOwn(SCALES, key) || key === "к") {
      const scale = Object.hasOwn(SCALES, key) ? key : "тыс";
      const said = withTail(a, true, [scale, ...next]);
      return done([...signWords(m[1]), ...said.words], said.consumed - 1);
    }
  }

  m = core.match(/^№(\d{1,21})$/);
  if (m) return done(["номер", ...plain(m[1])]);

  if (ROMAN_FORM.test(core) && (/^[IVX]{2,}$/.test(core) || ROMAN_NOUN.test(after))) {
    return done(ordinal(String(romanValue(core))));
  }

  if (ADDRESS.test(core)) return done(addressWords(core));

  // COVID-19, Ту-154, 4K: the letters in one piece, the number in full. «20-летний» and
  // «10-процентный» are one word whatever the number.
  if (/\d/.test(core) && /^[\p{L}\d-]{2,14}$/u.test(core) && !/^\d+-\p{Ll}{2,}$/u.test(core)) {
    return done((core.match(/\d+|\p{L}+/gu) ?? []).flatMap((p) => (/\d/.test(p) ? plain(p) : [p])));
  }
  return null;
}

/** How many tokens after `token` belong to the same number: «127 450», «1 250 000 ₽». */
function groupsAfter(token: string, next: readonly string[]): number {
  if (!/^[(«"“„$€£¥₽+−-]*\d{1,3}$/.test(token)) return 0;
  if (/^\+?[78]$/.test(token) && PHONE.test([token, ...next].join(" "))) return 0;
  let n = 0;
  while (n < next.length) {
    // «2 400,5» and «2 400.» end the number; «12 300-й» is something else.
    const m = next[n].match(/^\d{3}((?:[.,]\d+)?[%₽$€£°]?[)»"”’'\],;:!?.…]*)$/);
    if (!m) break;
    n++;
    if (m[1]) break;
  }
  return n;
}

/** Tokens to look at after each one: the pieces of a phone number or of a long amount. */
export const RU_LOOKAHEAD = 7;

/**
 * The words said for `token`. `next` holds the tokens after it. A token with no letter or
 * digit is not said, except for a sign that has a name: «%», «₽», «№».
 */
export function speakRussian(token: string, next: readonly string[] = []): SpokenToken {
  const asIs = (): SpokenToken => ({
    words: hasSound(token) ? [token] : [],
    changed: false,
    consumed: 0,
  });

  // Most of any text.
  if (/^[«„("]?[а-яё]+[»“)"]?[,;:!?…]*$/i.test(token)) return asIs();

  // A dash without spaces joins two words; «и/или» is two as well.
  if (/\p{L}(?:[—–]|\.{3}|…)\p{L}/u.test(token) || /^\p{L}+\/\p{L}+[^\p{L}\d]*$/u.test(token)) {
    const isUnit = own(UNITS, bare(token).toLowerCase());
    if (isUnit) return { words: split(isUnit.forms[2]), changed: true, consumed: 0 };
    if (!ADDRESS.test(token)) {
      const parts = token.split(/[—–…/]|\.{3}/).filter(hasSound);
      return {
        words: parts.flatMap((p) => speakRussian(p).words),
        changed: true,
        consumed: 0,
      };
    }
  }

  const grouped = groupsAfter(token, next);
  const raw = [token, ...next.slice(0, grouped)].join("");
  const core = trimEnd(trimStart(raw));
  if (!core) return asIs();
  const said = expand(core, raw, next.slice(grouped, grouped + RU_LOOKAHEAD));
  if (said) return { words: said.words, changed: true, consumed: grouped + said.consumed };
  if (!hasSound(core) && Object.hasOwn(UNITS, core)) {
    return { words: split(UNITS[core].forms[2]), changed: true, consumed: 0 };
  }
  return asIs();
}

/** Syllables of a Russian word: as many as it has vowels. */
export function russianSyllables(word: string): number {
  const n = (word.match(/[аеёиоуыэюя]/gi) ?? []).length;
  return n || (hasSound(word) ? 1 : 0);
}
