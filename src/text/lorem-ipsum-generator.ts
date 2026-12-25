/**
 * Placeholder text in Latin (lorem ipsum) or Russian («рыба»): an exact number of paragraphs,
 * sentences, words, characters or list items, as plain text or HTML.
 *
 * - Paragraphs have exactly `wordsPerParagraph` words each; words mode gives exactly `count`
 *   words; characters mode gives exactly `count` characters (spaces and punctuation
 *   included), ending on a whole word and a full stop.
 * - The text may open with the classic "Lorem ipsum dolor sit amet…" sentence, or, in
 *   Russian, with the pangram «Съешь же ещё этих мягких французских булок, да выпей же чаю.»,
 *   which has all 33 letters of the Russian alphabet.
 * - No word follows itself, and longer sentences get one or two commas.
 *
 * Counts outside the limits of `LOREM_LIMITS` are rounded and clamped (a non-number falls
 * back to the default); the result returns the values used and `clamped`.
 */
import { type RandomSource, hasSecureRandom, randomInt } from "../_random.js";

export type LoremUnit = "paragraphs" | "sentences" | "words" | "characters" | "list";
export type LoremLanguage = "la" | "ru";
export type LoremFormat = "text" | "html";

export const LOREM_UNITS: readonly LoremUnit[] = [
  "paragraphs",
  "sentences",
  "words",
  "characters",
  "list",
];

export interface LoremLimit {
  min: number;
  max: number;
  default: number;
}

/** Limits and defaults of `count` per unit. */
export const LOREM_LIMITS: Readonly<Record<LoremUnit, LoremLimit>> = {
  paragraphs: { min: 1, max: 100, default: 3 },
  sentences: { min: 1, max: 500, default: 5 },
  words: { min: 1, max: 10_000, default: 100 },
  characters: { min: 3, max: 100_000, default: 300 },
  list: { min: 1, max: 200, default: 5 },
};

/** Limits and default of `wordsPerParagraph` (paragraphs mode). */
export const WORDS_PER_PARAGRAPH: Readonly<LoremLimit> = { min: 10, max: 500, default: 100 };

/** Words per generated sentence: from SENTENCE_MIN to SENTENCE_MAX. */
export const SENTENCE_MIN = 6;
export const SENTENCE_MAX = 16;
/** Words per list item: from LIST_ITEM_MIN to LIST_ITEM_MAX. */
export const LIST_ITEM_MIN = 2;
export const LIST_ITEM_MAX = 6;

export const MIN_PARAGRAPHS = LOREM_LIMITS.paragraphs.min;
export const MAX_PARAGRAPHS = LOREM_LIMITS.paragraphs.max;
export const MIN_WORDS_PER_PARAGRAPH = WORDS_PER_PARAGRAPH.min;
export const MAX_WORDS_PER_PARAGRAPH = WORDS_PER_PARAGRAPH.max;

const LATIN_WORDS = [
  "lorem",
  "ipsum",
  "dolor",
  "sit",
  "amet",
  "consectetur",
  "adipiscing",
  "elit",
  "sed",
  "do",
  "eiusmod",
  "tempor",
  "incididunt",
  "ut",
  "labore",
  "et",
  "dolore",
  "magna",
  "aliqua",
  "enim",
  "ad",
  "minim",
  "veniam",
  "quis",
  "nostrud",
  "exercitation",
  "ullamco",
  "laboris",
  "nisi",
  "aliquip",
  "ex",
  "ea",
  "commodo",
  "consequat",
  "duis",
  "aute",
  "irure",
  "in",
  "reprehenderit",
  "voluptate",
  "velit",
  "esse",
  "cillum",
  "eu",
  "fugiat",
  "nulla",
  "pariatur",
  "excepteur",
  "sint",
  "occaecat",
  "cupidatat",
  "non",
  "proident",
  "sunt",
  "culpa",
  "qui",
  "officia",
  "deserunt",
  "mollit",
  "anim",
  "id",
  "est",
  "laborum",
  "perspiciatis",
  "unde",
  "omnis",
  "iste",
  "natus",
  "error",
  "accusantium",
  "doloremque",
  "laudantium",
  "totam",
  "rem",
  "aperiam",
  "eaque",
  "ipsa",
  "ab",
  "illo",
  "inventore",
  "veritatis",
  "quasi",
  "architecto",
  "beatae",
  "vitae",
  "dicta",
  "explicabo",
  "nemo",
  "voluptatem",
  "quia",
  "voluptas",
  "aspernatur",
  "odit",
  "fugit",
  "consequuntur",
  "magni",
  "dolores",
  "eos",
  "ratione",
  "sequi",
  "nesciunt",
  "neque",
  "porro",
  "quisquam",
  "numquam",
  "eius",
  "modi",
  "tempora",
  "incidunt",
  "magnam",
  "quaerat",
];

/**
 * Everyday Russian words of every length from 1 to 13 letters, with all 33 letters of the
 * alphabet among them (ё, й, щ, ъ, ы, э, ю included), so fonts and hyphenation get tested.
 */
const RUSSIAN_WORDS = [
  "в",
  "и",
  "с",
  "на",
  "по",
  "за",
  "из",
  "от",
  "не",
  "же",
  "да",
  "до",
  "юг",
  "как",
  "где",
  "так",
  "уже",
  "все",
  "это",
  "тут",
  "там",
  "вот",
  "при",
  "без",
  "над",
  "под",
  "для",
  "лес",
  "дом",
  "мир",
  "сад",
  "год",
  "час",
  "эхо",
  "шаг",
  "день",
  "ночь",
  "река",
  "море",
  "поле",
  "окно",
  "гора",
  "цвет",
  "этаж",
  "люди",
  "холм",
  "роща",
  "ищет",
  "идёт",
  "ждёт",
  "тихо",
  "дверь",
  "город",
  "улица",
  "книга",
  "слово",
  "буква",
  "текст",
  "абзац",
  "шрифт",
  "утро",
  "ветер",
  "берег",
  "голос",
  "ответ",
  "конец",
  "время",
  "место",
  "макет",
  "сетка",
  "фраза",
  "объём",
  "жизнь",
  "новый",
  "белый",
  "тихий",
  "ясный",
  "синий",
  "серый",
  "рядом",
  "снова",
  "вчера",
  "стоит",
  "лежит",
  "пишет",
  "видит",
  "знает",
  "строка",
  "бумага",
  "письмо",
  "вечер",
  "солнце",
  "облако",
  "дорога",
  "остров",
  "тишина",
  "память",
  "вопрос",
  "начало",
  "работа",
  "проект",
  "задача",
  "пример",
  "отступ",
  "фонарь",
  "старый",
  "долгий",
  "первый",
  "лёгкий",
  "тёплый",
  "ровный",
  "пустой",
  "вместе",
  "всегда",
  "иногда",
  "завтра",
  "быстро",
  "читает",
  "думает",
  "помнит",
  "рисует",
  "решает",
  "строит",
  "течёт",
  "светит",
  "растёт",
  "площадь",
  "подъезд",
  "история",
  "решение",
  "порядок",
  "рисунок",
  "картина",
  "образец",
  "колонка",
  "ширина",
  "высота",
  "рассказ",
  "светлый",
  "длинный",
  "высокий",
  "широкий",
  "далёкий",
  "простой",
  "большой",
  "обычный",
  "зелёный",
  "сегодня",
  "наконец",
  "смотрит",
  "говорит",
  "слушает",
  "страница",
  "интервал",
  "разговор",
  "красивый",
  "глубокий",
  "весенний",
  "вечерний",
  "утренний",
  "осенний",
  "каменный",
  "медленно",
  "примерно",
  "особенно",
  "начинает",
  "остаётся",
  "заголовок",
  "настроение",
  "деревянный",
  "прозрачный",
  "постепенно",
  "неожиданно",
  "продолжает",
  "путешествие",
  "впечатление",
  "предложение",
  "продолжение",
  "направление",
  "возможность",
  "неожиданный",
  "обязательно",
  "появляется",
  "открывается",
  "пространство",
  "удовольствие",
  "внимательный",
  "удивительный",
  "возвращается",
  "рассказывает",
  "строительство",
  "замечательный",
  "действительно",
];

interface Vocabulary {
  words: readonly string[];
  /** Words by length in letters. */
  byLength: ReadonlyMap<number, readonly string[]>;
  minLength: number;
  maxLength: number;
  /** The opening sentence, ending with a full stop. */
  opening: string;
}

function vocabulary(words: readonly string[], opening: string): Vocabulary {
  const byLength = new Map<number, string[]>();
  for (const w of words) {
    const list = byLength.get(w.length);
    if (list) list.push(w);
    else byLength.set(w.length, [w]);
  }
  const lengths = [...byLength.keys()];
  return {
    words,
    byLength,
    minLength: Math.min(...lengths),
    maxLength: Math.max(...lengths),
    opening,
  };
}

/** The classic opening of lorem ipsum: 19 words. */
export const LATIN_OPENING =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.";
/** A Russian pangram with all 33 letters: 10 words. */
export const RUSSIAN_OPENING = "Съешь же ещё этих мягких французских булок, да выпей же чаю.";

const VOCABULARIES: Record<LoremLanguage, Vocabulary> = {
  la: vocabulary(LATIN_WORDS, LATIN_OPENING),
  ru: vocabulary(RUSSIAN_WORDS, RUSSIAN_OPENING),
};

/** The words a language draws from (for tests and the page). */
export function loremWords(language: LoremLanguage): readonly string[] {
  return VOCABULARIES[language].words;
}

const capitalize = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
const stripEnd = (w: string) => w.replace(/[.,]$/, "");

/** Draws words so that no word directly follows itself. */
class WordSource {
  private prev = "";
  constructor(
    private readonly vocab: Vocabulary,
    private readonly rng: RandomSource | undefined,
  ) {}

  next(): string {
    const words = this.vocab.words;
    let i = randomInt(words.length, this.rng);
    if (words[i] === this.prev) i = (i + 1 + randomInt(words.length - 1, this.rng)) % words.length;
    this.prev = words[i];
    return words[i];
  }

  /** A word of exactly `length` letters, or null when the vocabulary has none. */
  ofLength(length: number): string | null {
    const all = this.vocab.byLength.get(length);
    if (!all) return null;
    const pool = all.length > 1 ? all.filter((w) => w !== this.prev) : all;
    const w = pool[randomInt(pool.length, this.rng)];
    this.prev = w;
    return w;
  }

  /** Records a word that came from elsewhere (the opening), so it is not repeated next. */
  saw(word: string): void {
    this.prev = stripEnd(word).toLowerCase();
  }

  int(n: number): number {
    return randomInt(n, this.rng);
  }
}

/** Positions (word indexes) after which a sentence of `len` words gets a comma. */
function commaPositions(len: number, src: WordSource): Set<number> {
  const at = new Set<number>();
  if (len < 8 || src.int(3) === 0) return at;
  // First comma after word 2 .. len-4 (0-based), so neither part is shorter than 3 words.
  const first = 2 + src.int(len - 5);
  at.add(first);
  if (len >= 13 && src.int(2) === 0 && len - 4 >= first + 3) {
    at.add(first + 3 + src.int(len - 4 - (first + 3) + 1));
  }
  return at;
}

/** One sentence of exactly `len` words, capitalised, commas inside, a full stop at the end. */
function sentence(len: number, src: WordSource): string[] {
  const commas = commaPositions(len, src);
  const words: string[] = [];
  for (let i = 0; i < len; i++) {
    let w = src.next();
    if (i === 0) w = capitalize(w);
    if (commas.has(i)) w += ",";
    words.push(w);
  }
  words[len - 1] += ".";
  return words;
}

const sentenceLength = (src: WordSource) => SENTENCE_MIN + src.int(SENTENCE_MAX - SENTENCE_MIN + 1);

/** Exactly `target` words in sentences, optionally starting with the opening sentence. */
function wordsBlock(target: number, withOpening: boolean, src: WordSource, vocab: Vocabulary) {
  const tokens: string[] = [];
  let remaining = target;
  if (withOpening) {
    const opening = vocab.opening.split(" ");
    if (target <= opening.length) {
      const cut = opening.slice(0, target);
      cut[cut.length - 1] = `${stripEnd(cut[cut.length - 1])}.`;
      src.saw(cut[cut.length - 1]);
      return cut.join(" ");
    }
    tokens.push(...opening);
    src.saw(opening[opening.length - 1]);
    remaining -= opening.length;
  }
  while (remaining > 0) {
    if (remaining < 4 && tokens.length > 0) {
      // Too few words for a sentence of their own: they close the previous one after a comma.
      tokens[tokens.length - 1] = `${stripEnd(tokens[tokens.length - 1])},`;
      for (let i = 0; i < remaining; i++) tokens.push(src.next());
      tokens[tokens.length - 1] += ".";
      break;
    }
    let len = Math.min(remaining, sentenceLength(src));
    // Never leave a tail of 1-3 words: the last sentence takes it instead.
    if (remaining - len > 0 && remaining - len < 4) len = remaining;
    tokens.push(...sentence(len, src));
    remaining -= len;
  }
  return tokens.join(" ");
}

/** `count` sentences, the first one the opening when asked. */
function sentencesBlock(count: number, withOpening: boolean, src: WordSource, vocab: Vocabulary) {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    if (i === 0 && withOpening) {
      out.push(vocab.opening);
      src.saw(vocab.opening.slice(vocab.opening.lastIndexOf(" ") + 1));
    } else out.push(sentence(sentenceLength(src), src).join(" "));
  }
  return out.join(" ");
}

/** `count` list items of a few words, capitalised, without a full stop. */
function listItems(count: number, withOpening: boolean, src: WordSource, vocab: Vocabulary) {
  const items: string[] = [];
  for (let i = 0; i < count; i++) {
    if (i === 0 && withOpening) {
      const head = vocab.opening.split(" ").slice(0, 5).map(stripEnd);
      src.saw(head[head.length - 1]);
      items.push(head.join(" "));
      continue;
    }
    const len = LIST_ITEM_MIN + src.int(LIST_ITEM_MAX - LIST_ITEM_MIN + 1);
    const words = Array.from({ length: len }, () => src.next());
    words[0] = capitalize(words[0]);
    items.push(words.join(" "));
  }
  return items;
}

/**
 * Exactly `n` characters: whole words in sentences, the last word picked by its length so the
 * text ends with a full stop on the n-th character.
 */
function charactersBlock(n: number, withOpening: boolean, src: WordSource, vocab: Vocabulary) {
  let out = "";
  const opening = withOpening ? vocab.opening.split(" ") : [];
  let oi = 0;
  let left = 0; // words left in the current generated sentence
  let commas = new Set<number>();
  let pos = 0; // index of the next word inside the current sentence
  // Smallest room the text may be left with: a space, the shortest word and a full stop.
  const minRoom = 1 + vocab.minLength + 1;

  for (;;) {
    const sep = out ? 1 : 0;
    const room = n - out.length;
    const lastLen = room - sep - 1;
    const atStart = out === "" || out.endsWith(".");
    if (lastLen <= vocab.maxLength) {
      // Finish: one word of exactly the right length and a full stop.
      let w = src.ofLength(lastLen);
      if (w === null) {
        // No word of that length (the vocabulary covers every length; this is a guard).
        w = (src.ofLength(vocab.maxLength) ?? "").slice(0, Math.max(1, lastLen));
      }
      out += `${sep ? " " : ""}${atStart ? capitalize(w) : w}.`;
      return out;
    }
    let token: string;
    if (oi < opening.length) {
      token = opening[oi];
      if (room - sep - token.length < minRoom) {
        // The opening does not fit whole: drawn words carry on its sentence.
        oi = opening.length;
        if (!out.endsWith(".")) {
          left = 3 + src.int(6);
          commas = new Set();
          pos = 1;
        }
        continue;
      }
      oi++;
      src.saw(token);
    } else {
      if (left === 0) {
        left = sentenceLength(src);
        commas = commaPositions(left, src);
        pos = 0;
      }
      let w = src.next();
      for (let tries = 0; room - sep - w.length - 1 < minRoom && tries < 50; tries++)
        w = src.next();
      if (room - sep - w.length - 1 < minRoom) w = src.ofLength(vocab.minLength) ?? w;
      if (pos === 0) w = capitalize(w);
      // Do not end a sentence right before the closing word: it would stand alone ("Elit.").
      if (left === 1 && room - sep - w.length - 1 <= vocab.maxLength + 2) left++;
      left--;
      if (left === 0) w += ".";
      else if (commas.has(pos)) w += ",";
      pos++;
      token = w;
    }
    out += `${sep ? " " : ""}${token}`;
  }
}

export interface PlaceholderOptions {
  /** Default "paragraphs". */
  unit?: LoremUnit;
  /** How many units; clamped to `LOREM_LIMITS[unit]`, default per unit. */
  count?: number;
  /** Paragraphs mode: words in each paragraph, clamped to `WORDS_PER_PARAGRAPH`. */
  wordsPerParagraph?: number;
  /** Default "la". */
  language?: LoremLanguage;
  /** Open with "Lorem ipsum dolor sit amet…" (la) or the pangram (ru). Default true. */
  startClassic?: boolean;
  /** "text": paragraphs split by a blank line, list items one per line. "html": <p>, <ul>. */
  format?: LoremFormat;
  /** Source of random 32-bit words; defaults to `crypto.getRandomValues` (see `_random`). */
  rng?: RandomSource;
}

export interface PlaceholderResult {
  /** The output in the requested format. */
  text: string;
  /** The same content as plain text (equal to `text` in text format). */
  plain: string;
  /** Paragraphs or list items (one block for sentences, words and characters). */
  blocks: string[];
  unit: LoremUnit;
  language: LoremLanguage;
  format: LoremFormat;
  /** The count used after rounding and clamping. */
  count: number;
  /** The words per paragraph used (paragraphs mode; otherwise the default). */
  wordsPerParagraph: number;
  wordCount: number;
  /** Characters of `plain`, spaces, punctuation and line breaks included. */
  characterCount: number;
  /** True when `count` or `wordsPerParagraph` had to be rounded, clamped or replaced. */
  clamped: boolean;
  /** "no-secure-random" when there is no Web Crypto and no `rng` (text is then empty). */
  error: "" | "no-secure-random";
}

const clamp = (value: number | undefined, limit: LoremLimit) => {
  const v = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : Number.NaN;
  return Number.isNaN(v) ? limit.default : Math.min(limit.max, Math.max(limit.min, v));
};

const countWords = (s: string) => {
  const t = s.trim();
  return t ? t.split(/\s+/).length : 0;
};

/**
 * Blocks as output: in text, paragraphs split by a blank line and list items one per line;
 * in HTML, a <p> per paragraph (one for sentences, words and characters) or a <ul> list.
 * The words never contain <, > or &, so nothing needs escaping.
 */
export function formatPlaceholder(
  blocks: readonly string[],
  unit: LoremUnit,
  format: LoremFormat,
): string {
  if (format === "text") return blocks.join(unit === "list" ? "\n" : "\n\n");
  if (unit === "list") return `<ul>\n${blocks.map((b) => `  <li>${b}</li>`).join("\n")}\n</ul>`;
  return blocks.map((b) => `<p>${b}</p>`).join("\n");
}

/** Generate placeholder text; see the module comment. */
export function generatePlaceholder(options: PlaceholderOptions = {}): PlaceholderResult {
  const unit: LoremUnit = LOREM_UNITS.includes(options.unit as LoremUnit)
    ? (options.unit as LoremUnit)
    : "paragraphs";
  const language: LoremLanguage = options.language === "ru" ? "ru" : "la";
  const format: LoremFormat = options.format === "html" ? "html" : "text";
  const limit = LOREM_LIMITS[unit];
  const count = clamp(options.count ?? limit.default, limit);
  const wpp = clamp(options.wordsPerParagraph ?? WORDS_PER_PARAGRAPH.default, WORDS_PER_PARAGRAPH);
  const clamped =
    count !== (options.count ?? limit.default) ||
    (unit === "paragraphs" && wpp !== (options.wordsPerParagraph ?? WORDS_PER_PARAGRAPH.default));
  const startClassic = options.startClassic ?? true;
  const base = { unit, language, format, count, wordsPerParagraph: wpp, clamped };

  if (!options.rng && !hasSecureRandom()) {
    return {
      ...base,
      text: "",
      plain: "",
      blocks: [],
      wordCount: 0,
      characterCount: 0,
      error: "no-secure-random",
    };
  }

  const vocab = VOCABULARIES[language];
  const src = new WordSource(vocab, options.rng);
  let blocks: string[];
  switch (unit) {
    case "paragraphs":
      blocks = Array.from({ length: count }, (_, i) =>
        wordsBlock(wpp, startClassic && i === 0, src, vocab),
      );
      break;
    case "sentences":
      blocks = [sentencesBlock(count, startClassic, src, vocab)];
      break;
    case "words":
      blocks = [wordsBlock(count, startClassic, src, vocab)];
      break;
    case "characters":
      blocks = [charactersBlock(count, startClassic, src, vocab)];
      break;
    default:
      blocks = listItems(count, startClassic, src, vocab);
  }

  const plain = formatPlaceholder(blocks, unit, "text");
  const text = formatPlaceholder(blocks, unit, format);

  return {
    ...base,
    text,
    plain,
    blocks,
    wordCount: blocks.reduce((sum, b) => sum + countWords(b), 0),
    characterCount: plain.length,
    error: "",
  };
}

export interface LoremIpsumResult {
  text: string;
  paragraphCount: number;
  wordCount: number;
  /** True when a paragraph or word count was outside the limits, fractional or not a number. */
  clamped: boolean;
  /** "no-secure-random" when there is no Web Crypto and no `rng` (text is then empty). */
  error: "" | "no-secure-random";
}

export interface LoremIpsumOptions {
  /** Source of random 32-bit words; defaults to `crypto.getRandomValues` (see `_random`). */
  rng?: RandomSource;
}

/**
 * Latin paragraphs of exactly `wordsPerParagraph` words each, as plain text (the original
 * API; `generatePlaceholder` has every option).
 */
export function generateLoremIpsum(
  paragraphs = 3,
  wordsPerParagraph = 100,
  startWithLoremIpsum = true,
  options: LoremIpsumOptions = {},
): LoremIpsumResult {
  const r = generatePlaceholder({
    unit: "paragraphs",
    count: paragraphs,
    wordsPerParagraph,
    startClassic: startWithLoremIpsum,
    rng: options.rng,
  });
  return {
    text: r.text,
    paragraphCount: r.blocks.length,
    wordCount: r.wordCount,
    clamped: r.clamped,
    error: r.error,
  };
}
