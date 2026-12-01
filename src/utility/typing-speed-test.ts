/**
 * Typing speed test logic: random English or Russian word lists, per-character comparison of
 * typed words, and net and raw words per minute with accuracy.
 */

import { PASSAGES_EN, PASSAGES_RU } from "./_typing-texts.js";

export * from "./_typing-norms.js";
export { PASSAGES_EN, PASSAGES_RU, type TypingPassage } from "./_typing-texts.js";

export type TestLanguage = "en" | "ru";

/** 200 common English words, weighted toward short everyday vocabulary like classic typing tests. */
const WORDS_EN: string[] = [
  "the",
  "of",
  "and",
  "a",
  "to",
  "in",
  "is",
  "you",
  "that",
  "it",
  "he",
  "was",
  "for",
  "on",
  "are",
  "as",
  "with",
  "his",
  "they",
  "at",
  "be",
  "this",
  "have",
  "from",
  "or",
  "one",
  "had",
  "by",
  "word",
  "but",
  "not",
  "what",
  "all",
  "were",
  "we",
  "when",
  "your",
  "can",
  "said",
  "there",
  "use",
  "an",
  "each",
  "which",
  "she",
  "do",
  "how",
  "their",
  "if",
  "will",
  "up",
  "other",
  "about",
  "out",
  "many",
  "then",
  "them",
  "these",
  "so",
  "some",
  "her",
  "would",
  "make",
  "like",
  "him",
  "into",
  "time",
  "has",
  "look",
  "two",
  "more",
  "write",
  "go",
  "see",
  "number",
  "no",
  "way",
  "could",
  "people",
  "my",
  "than",
  "first",
  "water",
  "been",
  "call",
  "who",
  "oil",
  "its",
  "now",
  "find",
  "long",
  "down",
  "day",
  "did",
  "get",
  "come",
  "made",
  "may",
  "part",
  "over",
  "new",
  "sound",
  "take",
  "only",
  "little",
  "work",
  "know",
  "place",
  "year",
  "live",
  "me",
  "back",
  "give",
  "most",
  "very",
  "after",
  "thing",
  "our",
  "just",
  "name",
  "good",
  "sentence",
  "man",
  "think",
  "say",
  "great",
  "where",
  "help",
  "through",
  "much",
  "before",
  "line",
  "right",
  "too",
  "mean",
  "old",
  "any",
  "same",
  "tell",
  "boy",
  "follow",
  "came",
  "want",
  "show",
  "also",
  "around",
  "form",
  "three",
  "small",
  "set",
  "put",
  "end",
  "does",
  "another",
  "well",
  "large",
  "must",
  "big",
  "even",
  "such",
  "because",
  "turn",
  "here",
  "why",
  "ask",
  "went",
  "men",
  "read",
  "need",
  "land",
  "different",
  "home",
  "us",
  "move",
  "try",
  "kind",
  "hand",
  "picture",
  "again",
  "change",
  "off",
  "play",
  "spell",
  "air",
  "away",
  "animal",
  "house",
  "point",
  "page",
  "letter",
  "mother",
  "answer",
  "found",
  "study",
  "still",
  "learn",
  "should",
  "world",
  "high",
  "every",
];

/** 200 common Russian words for the Russian-layout test. */
const WORDS_RU: string[] = [
  "и",
  "в",
  "не",
  "на",
  "я",
  "быть",
  "он",
  "с",
  "что",
  "а",
  "по",
  "это",
  "она",
  "этот",
  "к",
  "но",
  "они",
  "мы",
  "как",
  "из",
  "у",
  "который",
  "то",
  "за",
  "свой",
  "весь",
  "год",
  "от",
  "так",
  "о",
  "для",
  "ты",
  "же",
  "все",
  "тот",
  "мочь",
  "вы",
  "человек",
  "такой",
  "его",
  "сказать",
  "только",
  "или",
  "еще",
  "бы",
  "себя",
  "один",
  "если",
  "уже",
  "день",
  "время",
  "когда",
  "другой",
  "вот",
  "говорить",
  "наш",
  "мой",
  "знать",
  "стать",
  "при",
  "чтобы",
  "дело",
  "жизнь",
  "кто",
  "первый",
  "очень",
  "два",
  "надо",
  "где",
  "хотеть",
  "слово",
  "идти",
  "большой",
  "должен",
  "место",
  "иметь",
  "ничто",
  "новый",
  "работа",
  "рука",
  "самый",
  "тут",
  "вопрос",
  "лицо",
  "друг",
  "нет",
  "теперь",
  "ни",
  "случай",
  "голова",
  "дом",
  "потом",
  "видеть",
  "под",
  "можно",
  "после",
  "сторона",
  "думать",
  "город",
  "здесь",
  "ребенок",
  "сила",
  "конец",
  "вид",
  "система",
  "часть",
  "страна",
  "начало",
  "спросить",
  "война",
  "делать",
  "земля",
  "работать",
  "просто",
  "вода",
  "жить",
  "хорошо",
  "нужно",
  "путь",
  "раз",
  "народ",
  "мир",
  "проблема",
  "хороший",
  "школа",
  "власть",
  "закон",
  "час",
  "имя",
  "область",
  "статья",
  "число",
  "компания",
  "группа",
  "развитие",
  "процесс",
  "суд",
  "давать",
  "результат",
  "право",
  "программа",
  "мама",
  "стол",
  "книга",
  "утро",
  "вечер",
  "ночь",
  "лес",
  "поле",
  "небо",
  "свет",
  "цвет",
  "звук",
  "стена",
  "окно",
  "дверь",
  "дорога",
  "машина",
  "улица",
  "село",
  "письмо",
  "ответ",
  "рассказ",
  "музыка",
  "театр",
  "фильм",
  "игра",
  "спорт",
  "команда",
  "матч",
  "погода",
  "зима",
  "лето",
  "весна",
  "осень",
  "снег",
  "дождь",
  "солнце",
  "ветер",
  "море",
  "река",
  "гора",
  "камень",
  "трава",
  "дерево",
  "птица",
  "рыба",
  "кошка",
  "собака",
  "конь",
  "хлеб",
  "молоко",
  "чай",
  "кофе",
  "сахар",
  "соль",
  "обед",
  "ужин",
  "завтрак",
  "еда",
];

/** Everyday words with the letters the 200 commonest words rarely use (weak-letter drills). */
const WORDS_RU_EXTRA: string[] =
  "шкаф фраза формат график цифра факт финал фонарь форум кофта площадь щека вещь помощь общий мощный защита щит товарищ объект подъезд съезд объем объявить съесть въезд субъект подъем разъем этап экран эпоха эффект экзамен эхо поэт электричество этаж энергия цена центр цель царь сердце цепь полиция юность любовь люди июль юрист рюкзак ключ блюдо меню воздух успех ход характер холод хвост ухо запах хозяин отдых жара важный книжка ножницы кожа художник пожар дружба шаг шум шея душа шутка ошибка карандаш шапка йод йогурт район чайник тайна герой трамвай музей зеркало зуб звезда закат база зерно роза бабушка глобус пилот март цирк песня якорь вязать чашка почта лампа".split(
    " ",
  );

const WORDS_EN_EXTRA: string[] =
  "zebra zone zero size prize quiz lazy queen quick quiet equal quote box exit extra next text taxi fix jump join joke major enjoy project voice visit value river seven glove kick black speak weekend skill bright graph phone photo fresh crowd window yellow purple simple campus magic subject object public bubble copper".split(
    " ",
  );

/** One committed word: what the test asked for and what the person actually typed. */
export interface WordAttempt {
  target: string;
  typed: string;
  /**
   * The word that was being typed when time ran out. A correct beginning earns its
   * characters but is neither a correct nor a wrong word; its untyped letters are not
   * missing letters.
   */
  partial?: boolean;
  /** The last word of a text typed to its end: no space follows it. */
  noSpace?: boolean;
}

/** Keystrokes typed during a run: every added character, right or wrong. */
export interface KeystrokeTally {
  correct: number;
  /** Wrong characters typed, plus letters left out of committed words */
  wrong: number;
}

export type CharStatus = "correct" | "wrong" | "pending";

export interface TypingTestStats {
  /** Net words per minute: characters of correctly typed words (plus a space each) / 5 / minutes. */
  wpm: number;
  /** Raw words per minute: every typed character counted, right or wrong. */
  rawWpm: number;
  /** Net characters per minute — the unit Russian typing tests report. */
  cpm: number;
  /** Raw characters per minute: every typed character counted, right or wrong. */
  rawCpm: number;
  /** Correct characters as a share of all typed characters, 0–100. */
  accuracy: number;
  correctWords: number;
  wrongWords: number;
  correctChars: number;
  wrongChars: number;
  elapsedSeconds: number;
}

const EMPTY_STATS: TypingTestStats = {
  wpm: 0,
  rawWpm: 0,
  cpm: 0,
  rawCpm: 0,
  accuracy: 0,
  correctWords: 0,
  wrongWords: 0,
  correctChars: 0,
  wrongChars: 0,
  elapsedSeconds: 0,
};

/**
 * Produce a random word list for the test. The random source is injected so callers
 * can seed it; it defaults to Math.random. Consecutive duplicates are avoided.
 */
export function generateWords(
  count: number,
  language: TestLanguage = "en",
  random: () => number = Math.random,
): string[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const bank = language === "ru" ? WORDS_RU : WORDS_EN;
  const words: string[] = [];
  let previous = "";
  for (let i = 0; i < count; i++) {
    let pick = bank[Math.floor(random() * bank.length) % bank.length] ?? bank[0];
    if (pick === previous) {
      pick = bank[(bank.indexOf(pick) + 1) % bank.length];
    }
    words.push(pick);
    previous = pick;
  }
  return words;
}

/** Characters a phone keyboard or a text editor puts in place of the ones on the keys. */
const KEY_CHARS: Record<string, string> = {
  "«": '"',
  "»": '"',
  "“": '"',
  "”": '"',
  "„": '"',
  "’": "'",
  "‘": "'",
  "—": "-",
  "–": "-",
  "−": "-",
};

const toKeyChar = (c: string): string => KEY_CHARS[c] ?? c;

/**
 * Same letter for the test: "ё" and "е" are interchangeable (Russian texts and phone
 * keyboards use both), so are typographic and keyboard quotes and dashes; case still matters.
 */
export function sameChar(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const norm = (c: string) => (c === "ё" ? "е" : c === "Ё" ? "Е" : toKeyChar(c));
  return norm(a) === norm(b);
}

/**
 * Position-by-position comparison of a (possibly partial) typed word against its target.
 * Returns one status per target character; extra typed characters beyond the target
 * length are reported by `extraChars`.
 */
export function compareWord(
  target: string,
  typed: string,
): { statuses: CharStatus[]; extraChars: number } {
  const t = target ?? "";
  const y = typed ?? "";
  const statuses: CharStatus[] = [];
  for (let i = 0; i < t.length; i++) {
    if (i >= y.length) statuses.push("pending");
    else statuses.push(sameChar(y[i], t[i]) ? "correct" : "wrong");
  }
  return { statuses, extraChars: Math.max(0, y.length - t.length) };
}

export function isWordCorrect(target: string, typed: string): boolean {
  const t = target ?? "";
  const y = typed ?? "";
  if (t === "" || t.length !== y.length) return false;
  for (let i = 0; i < t.length; i++) if (!sameChar(y[i], t[i])) return false;
  return true;
}

/** True when `typed` is a correct beginning of `target` (or all of it). */
export function isCorrectPrefix(target: string, typed: string): boolean {
  const t = target ?? "";
  const y = typed ?? "";
  if (y.length === 0 || y.length > t.length) return false;
  return isWordCorrect(t.slice(0, y.length), y);
}

/**
 * Keystrokes added to the input between two states of the current word, compared with
 * the target letter at their position. Deleting (Backspace) adds nothing, so a typo that
 * was fixed still counts once as wrong — the way monkeytype and 10fastfingers count.
 */
export function tallyKeystrokes(target: string, before: string, after: string): KeystrokeTally {
  let correct = 0;
  let wrong = 0;
  for (const e of keystrokeEvents(target, before, after)) {
    if (e.ok) correct++;
    else wrong++;
  }
  return { correct, wrong };
}

/** One character added to the input: the letter asked for ("" past the end of the word). */
export interface KeystrokeEvent {
  expected: string;
  typed: string;
  ok: boolean;
}

/** The characters added to the input between two states of the current word, in order. */
export function keystrokeEvents(target: string, before: string, after: string): KeystrokeEvent[] {
  const t = target ?? "";
  const prev = before ?? "";
  const next = after ?? "";
  let common = 0;
  while (common < prev.length && common < next.length && prev[common] === next[common]) common++;
  const events: KeystrokeEvent[] = [];
  for (let i = common; i < next.length; i++) {
    events.push({ expected: t[i] ?? "", typed: next[i], ok: sameChar(next[i], t[i]) });
  }
  return events;
}

/** Letters of the target that a committed word left out ("th" for "the" → 1). */
export function missedLetters(target: string, typed: string): number {
  return Math.max(0, (target ?? "").length - (typed ?? "").length);
}

/** Correct/wrong character counts for one word: extra and (for committed words) missing letters are wrong. */
function charCounts(attempt: WordAttempt): { correct: number; wrong: number } {
  const { statuses, extraChars } = compareWord(attempt.target, attempt.typed);
  let correct = 0;
  let wrong = extraChars;
  for (const s of statuses) {
    if (s === "correct") correct++;
    // A committed word with a letter left out is an error; the word cut off by the
    // timer simply was not finished.
    else if (s === "wrong" || (s === "pending" && !attempt.partial)) wrong++;
  }
  return { correct, wrong };
}

/**
 * Final (or live) statistics for a run. Uses the standard net-WPM formula:
 * characters of fully correct words, plus one space per word, divided by five,
 * per minute elapsed. Empty input or a non-positive duration yields zeroes.
 */
export function computeStats(
  attempts: WordAttempt[],
  elapsedMs: number,
  keystrokes?: KeystrokeTally,
): TypingTestStats {
  if (!attempts || attempts.length === 0 || !Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { ...EMPTY_STATS };
  }

  const minutes = elapsedMs / 60000;
  let correctWords = 0;
  let wrongWords = 0;
  let correctChars = 0;
  let wrongChars = 0;
  let netCharUnits = 0;
  let rawCharUnits = 0;

  for (const attempt of attempts) {
    if (!attempt || (attempt.typed ?? "") === "") continue;
    const counts = charCounts(attempt);
    correctChars += counts.correct;
    wrongChars += counts.wrong;
    if (attempt.partial && isCorrectPrefix(attempt.target, attempt.typed)) {
      // The unfinished last word: its correct letters count, no space after it.
      netCharUnits += attempt.typed.length;
      rawCharUnits += attempt.typed.length;
      continue;
    }
    const space = attempt.noSpace || attempt.partial ? 0 : 1;
    rawCharUnits += attempt.typed.length + space;
    if (isWordCorrect(attempt.target, attempt.typed)) {
      correctWords++;
      netCharUnits += attempt.target.length + space;
    } else {
      wrongWords++;
    }
  }

  // Accuracy by keystrokes when the caller tracked them (fixed typos count too),
  // otherwise by the characters of the words as committed.
  const good = keystrokes ? keystrokes.correct : correctChars;
  const typedTotal = keystrokes ? keystrokes.correct + keystrokes.wrong : correctChars + wrongChars;
  return {
    wpm: Math.round(netCharUnits / 5 / minutes),
    rawWpm: Math.round(rawCharUnits / 5 / minutes),
    cpm: Math.round(netCharUnits / minutes),
    rawCpm: Math.round(rawCharUnits / minutes),
    accuracy: typedTotal > 0 ? Math.round((good / typedTotal) * 1000) / 10 : 0,
    correctWords,
    wrongWords,
    correctChars,
    wrongChars,
    elapsedSeconds: Math.round(elapsedMs / 1000),
  };
}

// ---------------------------------------------------------------------------
// What to type
// ---------------------------------------------------------------------------

/** Run lengths the test offers, seconds. */
export const TEST_DURATIONS = [15, 30, 60, 120, 180, 300, 600] as const;

export type TypingSource = "words" | "text" | "custom" | "weak";

/** Longest custom text, characters after clean-up. */
export const CUSTOM_TEXT_LIMIT = 5000;

/** Soft hyphen, zero-width characters and the byte order mark: pasted along with a text. */
const INVISIBLE = new Set([0xad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);

/**
 * A text as it can be typed: typographic quotes, dashes and dots become the characters on the
 * keys, invisible characters go, any run of spaces and line breaks is one space. Longer texts
 * are cut at the last whole word within CUSTOM_TEXT_LIMIT.
 */
export function prepareText(raw: string): { words: string[]; cut: boolean } {
  let text = "";
  for (const c of (raw ?? "").normalize("NFC")) {
    if (INVISIBLE.has(c.codePointAt(0) ?? 0)) continue;
    text += c === "…" ? "..." : toKeyChar(c);
  }
  const all = text.split(/\s+/).filter((w) => w !== "");
  const words: string[] = [];
  let length = 0;
  for (const word of all) {
    length += word.length + (words.length > 0 ? 1 : 0);
    if (length > CUSTOM_TEXT_LIMIT) return { words, cut: true };
    words.push(word);
  }
  return { words, cut: false };
}

/**
 * At least `count` words of connected text: whole passages in random order, the same one
 * never twice in a row.
 */
export function generateTextWords(
  count: number,
  language: TestLanguage = "en",
  random: () => number = Math.random,
): string[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const passages = language === "ru" ? PASSAGES_RU : PASSAGES_EN;
  const words: string[] = [];
  let queue: number[] = [];
  let previous = -1;
  while (words.length < count) {
    if (queue.length === 0) queue = passages.map((_, i) => i);
    let at = Math.floor(random() * queue.length) % queue.length;
    if (queue[at] === previous && queue.length > 1) at = (at + 1) % queue.length;
    previous = queue.splice(at, 1)[0];
    words.push(...prepareText(passages[previous].text).words);
  }
  return words;
}

/** Words that contain the given letters; more of those letters, more often picked. */
export function generateWeakWords(
  count: number,
  language: TestLanguage,
  letters: readonly string[],
  random: () => number = Math.random,
): string[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const wanted = new Set(letters.map(letterKey).filter((c) => /\p{L}/u.test(c)));
  const bank =
    language === "ru" ? [...WORDS_RU, ...WORDS_RU_EXTRA] : [...WORDS_EN, ...WORDS_EN_EXTRA];
  const weighted: string[] = [];
  for (const word of new Set(bank)) {
    if (word.length < 2) continue;
    for (const c of word) if (wanted.has(letterKey(c))) weighted.push(word);
  }
  if (new Set(weighted).size < 3) return generateWords(count, language, random);
  const words: string[] = [];
  let previous = "";
  for (let i = 0; i < count; i++) {
    let at = Math.floor(random() * weighted.length) % weighted.length;
    while (weighted[at] === previous) at = (at + 1) % weighted.length;
    previous = weighted[at];
    words.push(previous);
  }
  return words;
}

/** Average characters per word of the test's own passages, the space after it included. */
export function charsPerWord(language: TestLanguage): number {
  const passages = language === "ru" ? PASSAGES_RU : PASSAGES_EN;
  let words = 0;
  let chars = 0;
  for (const p of passages) {
    words += prepareText(p.text).words.length;
    chars += p.text.length + 1;
  }
  return chars / words;
}

// ---------------------------------------------------------------------------
// Letters and fingers
// ---------------------------------------------------------------------------

export interface LetterStat {
  hits: number;
  misses: number;
}

function letterKey(c: string): string {
  const low = c.toLowerCase();
  return low === "ё" ? "е" : low;
}

/** Adds typed characters (and letters left out of a committed word) to per-letter totals. */
export function addLetterStats(
  stats: Map<string, LetterStat>,
  events: readonly KeystrokeEvent[],
  leftOut = "",
): void {
  const at = (c: string): LetterStat => {
    const key = letterKey(c);
    const known = stats.get(key);
    if (known) return known;
    const fresh = { hits: 0, misses: 0 };
    stats.set(key, fresh);
    return fresh;
  };
  for (const e of events) {
    if (e.expected === "") continue;
    if (e.ok) at(e.expected).hits++;
    else at(e.expected).misses++;
  }
  for (const c of leftOut) at(c).misses++;
}

export interface WeakLetter {
  letter: string;
  misses: number;
  total: number;
}

/** Letters with mistakes, most mistakes first; equal counts by share of misses. */
export function weakLetters(stats: ReadonlyMap<string, LetterStat>, limit = 5): WeakLetter[] {
  return [...stats]
    .filter(([c, s]) => s.misses > 0 && /\p{L}/u.test(c))
    .map(([letter, s]) => ({ letter, misses: s.misses, total: s.hits + s.misses }))
    .sort(
      (a, b) =>
        b.misses - a.misses ||
        b.misses / b.total - a.misses / a.total ||
        a.letter.localeCompare(b.letter),
    )
    .slice(0, limit);
}

/** Hand and finger: left/right, pinky/ring/middle/index. */
export type Finger = "lp" | "lr" | "lm" | "li" | "ri" | "rm" | "rr" | "rp";

const FINGER_KEYS: Record<TestLanguage, Record<Finger, string>> = {
  ru: {
    lp: "йфя",
    lr: "цыч",
    lm: "увс",
    li: "кампеи",
    ri: "нртгоь",
    rm: "шлб",
    rr: "щдю",
    rp: "зжхэъ",
  },
  en: {
    lp: "qaz",
    lr: "wsx",
    lm: "edc",
    li: "rfvtgb",
    ri: "yhnujm",
    rm: "ik",
    rr: "ol",
    rp: "p",
  },
};

/** The finger touch typing gives to a letter (ЙЦУКЕН / QWERTY); null for anything else. */
export function fingerOf(char: string): Finger | null {
  const c = letterKey(char ?? "");
  if (c === "") return null;
  for (const map of [FINGER_KEYS.ru, FINGER_KEYS.en]) {
    for (const [finger, keys] of Object.entries(map)) {
      if (keys.includes(c)) return finger as Finger;
    }
  }
  return null;
}

/** Mistakes per finger, most first; fingers without mistakes are left out. */
export function fingerErrors(
  stats: ReadonlyMap<string, LetterStat>,
): Array<{ finger: Finger; misses: number; total: number }> {
  const sums = new Map<Finger, { misses: number; total: number }>();
  for (const [c, s] of stats) {
    const finger = fingerOf(c);
    if (!finger) continue;
    const sum = sums.get(finger) ?? { misses: 0, total: 0 };
    sum.misses += s.misses;
    sum.total += s.hits + s.misses;
    sums.set(finger, sum);
  }
  return [...sums]
    .filter(([, s]) => s.misses > 0)
    .map(([finger, s]) => ({ finger, ...s }))
    .sort((a, b) => b.misses - a.misses || b.misses / b.total - a.misses / a.total);
}

// ---------------------------------------------------------------------------
// Key strokes, Shift included
// ---------------------------------------------------------------------------

/** Non-letter characters typed without Shift. */
const PLAIN_KEYS: Record<TestLanguage, string> = {
  ru: " .-=\\0123456789",
  en: " `-=[]\\;',./0123456789",
};

/** Whether a character needs Shift on the Windows layout of the language. */
export function needsShift(char: string, language: TestLanguage): boolean {
  if (/\p{L}/u.test(char)) return char !== char.toLowerCase();
  return !PLAIN_KEYS[language].includes(toKeyChar(char));
}

/** Key presses for a text: one per character plus one Shift per run of shifted characters. */
export function strokeCount(text: string, language: TestLanguage): number {
  let strokes = 0;
  let held = false;
  for (const c of text ?? "") {
    const shift = needsShift(c, language);
    strokes += shift && !held ? 2 : 1;
    held = shift;
  }
  return strokes;
}

// ---------------------------------------------------------------------------
// Speed over the run
// ---------------------------------------------------------------------------

/** A key press at `t` ms from the start; `ok` is false for a wrong character. */
export interface TimedKey {
  t: number;
  ok: boolean;
}

export interface SpeedSegment {
  fromSec: number;
  toSec: number;
  /** Correct key presses per minute */
  cpm: number;
  errors: number;
}

/** Target length of one bar of the speed chart, seconds. */
export function segmentSeconds(elapsedSec: number): number {
  if (elapsedSec <= 15) return 3;
  if (elapsedSec <= 60) return 5;
  return elapsedSec / 12;
}

/** Equal parts of the run with the speed and the mistakes of each. */
export function speedSegments(keys: readonly TimedKey[], elapsedMs: number): SpeedSegment[] {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return [];
  const sec = elapsedMs / 1000;
  const count = Math.max(1, Math.round(sec / segmentSeconds(sec)));
  const length = sec / count;
  const out: SpeedSegment[] = Array.from({ length: count }, (_, i) => ({
    fromSec: i * length,
    toSec: (i + 1) * length,
    cpm: 0,
    errors: 0,
  }));
  for (const k of keys) {
    if (k.t < 0 || k.t > elapsedMs) continue;
    const s = out[Math.min(count - 1, Math.floor(k.t / 1000 / length))];
    if (k.ok) s.cpm++;
    else s.errors++;
  }
  for (const s of out) s.cpm = Math.round((s.cpm / length) * 60);
  return out;
}

/** 100 % minus the spread (standard deviation / mean) of segment speeds; null when too short. */
export function evenness(segments: readonly SpeedSegment[]): number | null {
  if (segments.length < 3) return null;
  const mean = segments.reduce((sum, s) => sum + s.cpm, 0) / segments.length;
  if (mean <= 0) return null;
  const variance = segments.reduce((sum, s) => sum + (s.cpm - mean) ** 2, 0) / segments.length;
  return Math.round(Math.max(0, 100 - (Math.sqrt(variance) / mean) * 100));
}

/** Change of speed from the first third of the run to the last, percent; null when too short. */
export function speedDrift(segments: readonly SpeedSegment[]): number | null {
  if (segments.length < 3) return null;
  const n = Math.floor(segments.length / 3);
  const mean = (part: readonly SpeedSegment[]) =>
    part.reduce((sum, s) => sum + s.cpm, 0) / part.length;
  const first = mean(segments.slice(0, n));
  if (first <= 0) return null;
  return Math.round((mean(segments.slice(-n)) / first - 1) * 100);
}

// ---------------------------------------------------------------------------
// Other ways to count
// ---------------------------------------------------------------------------

export type SpeedRule = "net" | "gross" | "errorsOff" | "everyKey";

export interface RuleSpeed {
  rule: SpeedRule;
  cpm: number;
  wpm: number;
}

/**
 * One run scored by the rules typing tests use: characters of correct words ("net"), the text
 * as it stands ("gross"), gross minus one word per uncorrected error a minute ("errorsOff"),
 * and every character typed, fixed typos included ("everyKey").
 */
export function scoreByRules(
  stats: TypingTestStats,
  typedChars: number,
  elapsedMs: number,
): RuleSpeed[] {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return [];
  const minutes = elapsedMs / 60000;
  const errorsOff = Math.max(0, stats.rawCpm - (stats.wrongChars / minutes) * 5);
  const row = (rule: SpeedRule, cpm: number): RuleSpeed => ({
    rule,
    cpm: Math.round(cpm),
    wpm: Math.round(cpm / 5),
  });
  return [
    row("net", stats.cpm),
    row("errorsOff", errorsOff),
    row("gross", stats.rawCpm),
    row("everyKey", typedChars / minutes),
  ];
}

/** Speed counted by hand: characters with spaces, time, errors left in the text. */
export function manualSpeed(
  chars: number,
  seconds: number,
  errors = 0,
): { cpm: number; wpm: number; netCpm: number; netWpm: number; accuracy: number } | null {
  if (![chars, seconds, errors].every(Number.isFinite)) return null;
  if (chars <= 0 || seconds <= 0 || errors < 0 || errors > chars) return null;
  const minutes = seconds / 60;
  const cpm = chars / minutes;
  const netWpm = Math.max(0, cpm / 5 - errors / minutes);
  return {
    cpm,
    wpm: cpm / 5,
    netCpm: netWpm * 5,
    netWpm,
    accuracy: ((chars - errors) / chars) * 100,
  };
}

// ---------------------------------------------------------------------------
// Results kept in the browser
// ---------------------------------------------------------------------------

export interface TypingRun {
  at: number;
  language: TestLanguage;
  source: TypingSource;
  duration: number;
  cpm: number;
  wpm: number;
  accuracy: number;
  /** Own text only: how long it really took (it can end before the timer). */
  seconds?: number;
}

export const HISTORY_LIMIT = 30;

/** Runs with the same key can be compared with each other. */
export const runKey = (r: Pick<TypingRun, "language" | "source" | "duration">): string =>
  `${r.language}-${r.source}-${r.duration}`;

/** Own text and drills change from run to run, so they set no record. */
export const countsForRecord = (r: Pick<TypingRun, "source">): boolean =>
  r.source === "words" || r.source === "text";

const isCount = (n: unknown): boolean => typeof n === "number" && Number.isFinite(n) && n >= 0;

function isRun(v: unknown): v is TypingRun {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    (r.language === "ru" || r.language === "en") &&
    ["words", "text", "custom", "weak"].includes(r.source as string) &&
    (r.seconds === undefined || isCount(r.seconds)) &&
    [r.at, r.duration, r.cpm, r.wpm, r.accuracy].every(isCount)
  );
}

/** Stored history, newest first; anything unreadable is dropped. */
export function parseHistory(raw: string | null): TypingRun[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(isRun) : [];
  } catch {
    return [];
  }
}

/** The fastest run with this key, or null. */
export function bestRun(history: readonly TypingRun[], key: string): TypingRun | null {
  let best: TypingRun | null = null;
  for (const r of history) {
    if (runKey(r) === key && countsForRecord(r) && (!best || r.cpm > best.cpm)) best = r;
  }
  return best;
}

/**
 * Seconds a run on an own text took when the text ended before the timer; null when the whole
 * length was used or the run was stored before the time was kept.
 */
export function earlyFinish(r: Pick<TypingRun, "source" | "duration" | "seconds">): number | null {
  if (r.source !== "custom" || r.seconds === undefined) return null;
  return r.seconds < r.duration ? r.seconds : null;
}

/** Adds a run in front; beyond HISTORY_LIMIT only each key's record survives. */
export function addRun(history: readonly TypingRun[], run: TypingRun): TypingRun[] {
  const all = [run, ...history];
  return all.filter((r, i) => i < HISTORY_LIMIT || bestRun(all, runKey(r)) === r);
}
