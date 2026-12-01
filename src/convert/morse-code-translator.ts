/**
 * Translates text to and from Morse code, with the International (Latin), Russian and
 * Ukrainian alphabets, digits, both punctuation systems and service signals; detects whether
 * an input is Morse; times it (PARIS, Farnsworth) and renders it to WAV; picks the questions
 * of the ear-training quiz.
 */

import { encodeWav } from "../media/voice-recorder.js";

export type MorseAlphabet = "latin" | "cyrillic" | "ukrainian";

/**
 * Russian Morse has its own full stop, comma, exclamation mark and brackets: ".-.-.-" is a
 * comma there and a full stop internationally. "auto" picks the system from the text.
 */
export type MorsePunctuationSystem = "international" | "russian";
export type MorsePunctuation = MorsePunctuationSystem | "auto";

export interface MorseResult {
  output: string;
  /** Characters (encoding) or codes (decoding) with no mapping in the chosen alphabet. */
  unsupported: string[];
  /** Service signals (codes) found while decoding, in order of first appearance. */
  signals: string[];
  /** Which punctuation system the result was produced with. */
  punctuation: MorsePunctuationSystem;
}

export interface MorseTimelineUnit {
  tone: boolean;
  ms: number;
}

/** Word separator used on output. Decoding also accepts a bare "/" or "|", or 3+ spaces. */
export const WORD_SEPARATOR = "/";

/** Digits and punctuation are identical in both alphabets. */
const SHARED: Record<string, string> = {
  "0": "-----",
  "1": ".----",
  "2": "..---",
  "3": "...--",
  "4": "....-",
  "5": ".....",
  "6": "-....",
  "7": "--...",
  "8": "---..",
  "9": "----.",
  ".": ".-.-.-",
  ",": "--..--",
  "?": "..--..",
  "'": ".----.",
  "!": "-.-.--",
  "/": "-..-.",
  "(": "-.--.",
  ")": "-.--.-",
  "&": ".-...",
  ":": "---...",
  ";": "-.-.-.",
  "=": "-...-",
  "+": ".-.-.",
  "-": "-....-",
  _: "..--.-",
  '"': ".-..-.",
  $: "...-..-",
  "@": ".--.-.",
};

const LATIN: Record<string, string> = {
  A: ".-",
  B: "-...",
  C: "-.-.",
  D: "-..",
  E: ".",
  F: "..-.",
  G: "--.",
  H: "....",
  I: "..",
  J: ".---",
  K: "-.-",
  L: ".-..",
  M: "--",
  N: "-.",
  O: "---",
  P: ".--.",
  Q: "--.-",
  R: ".-.",
  S: "...",
  T: "-",
  U: "..-",
  V: "...-",
  W: ".--",
  X: "-..-",
  Y: "-.--",
  Z: "--..",
  // The only accented letter in ITU-R M.1677-1; the others are sent as their base letter.
  É: "..-..",
  ...SHARED,
};

/** Russian Morse (ГОСТ). Several codes collide with Latin, hence the explicit alphabet option. */
const CYRILLIC: Record<string, string> = {
  А: ".-",
  Б: "-...",
  В: ".--",
  Г: "--.",
  Д: "-..",
  Е: ".",
  Ж: "...-",
  З: "--..",
  И: "..",
  Й: ".---",
  К: "-.-",
  Л: ".-..",
  М: "--",
  Н: "-.",
  О: "---",
  П: ".--.",
  Р: ".-.",
  С: "...",
  Т: "-",
  У: "..-",
  Ф: "..-.",
  Х: "....",
  Ц: "-.-.",
  Ч: "---.",
  Ш: "----",
  Щ: "--.-",
  Ъ: "--.--",
  Ы: "-.--",
  Ь: "-..-",
  Э: "..-..",
  Ю: "..--",
  Я: ".-.-",
  ...SHARED,
};

/**
 * Ukrainian Morse: the Russian codes, except that И takes the code of Ы and the letters
 * Russian lacks have their own. Ґ is sent as Г.
 */
const UKRAINIAN: Record<string, string> = (() => {
  const { И: _i, Ы: _y, Э: _e, Ъ: _hard, ...rest } = CYRILLIC;
  return { ...rest, И: "-.--", І: "..", Ї: ".---.", Є: "..-.." };
})();

/** Signs whose code differs in the Russian system. The bracket has one code for both sides. */
export const RUSSIAN_PUNCTUATION: Record<string, string> = {
  ".": "......",
  ",": ".-.-.-",
  "!": "--..--",
  "(": "-.--.-",
  ")": "-.--.-",
};

/**
 * Service signals that are sent as one unbroken group and are not letters or punctuation
 * (ITU-R M.1677-1, plus SOS). Decoded to their usual bracketed names; SOS to plain "SOS".
 */
export const SERVICE_SIGNALS: Record<string, string> = {
  "...---...": "SOS",
  "-.-.-": "<KA>",
  "...-.": "<SN>",
  "...-.-": "<SK>",
  "........": "<HH>",
};

/** Signals by the bracketed name they are typed with; SOS too, in either alphabet. */
const SIGNAL_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(SERVICE_SIGNALS).map(([code, name]) => [`<${name.replace(/[<>]/g, "")}>`, code]),
);
SIGNAL_BY_NAME["<СОС>"] = SIGNAL_BY_NAME["<SOS>"];

/** Every service signal by name, or any single character. */
const ENCODE_TOKEN = new RegExp(`${Object.keys(SIGNAL_BY_NAME).join("|")}|[^]`, "gu");

/** Typographic signs (Russian quotes and dashes above all) sent as their plain twins. */
const TYPOGRAPHY: [RegExp, string][] = [
  [/[«»„“”]/g, '"'],
  [/[‘’ʼ]/g, "'"],
  [/[‐‑‒–—―−]/g, "-"],
  [/…/g, "..."],
];

function plainText(text: string): string {
  // A decomposed letter (й typed as и + breve) must match the table's single character.
  const upper = text.trim().toUpperCase().normalize("NFC");
  return TYPOGRAPHY.reduce((out, [from, to]) => out.replace(from, to), upper);
}

/** Letters that do not decompose into a base letter plus a mark. */
const SPECIAL_LETTERS: Record<string, string> = {
  Æ: "AE",
  Œ: "OE",
  Ø: "O",
  Ł: "L",
  Đ: "D",
  Ð: "D",
  Þ: "TH",
  ẞ: "SS",
};

/** Codes of a letter without a code of its own: "Ü" as U, "Æ" as A and E; null if none. */
function foldedCodes(char: string, map: Record<string, string>): string[] | null {
  // Letters and stray accents only: "≠" must not go out as "=".
  if (!/[\p{L}\p{M}]/u.test(char)) return null;
  const plain = SPECIAL_LETTERS[char] ?? char.normalize("NFD").replace(/\p{M}/gu, "");
  const codes = [...plain].map((letter) => map[letter]);
  return codes.every((code) => code !== undefined) ? codes : null;
}

const CYRILLIC_LETTER = /[А-Яа-яЁёІіЇїЄєҐґ]/;
const UKRAINIAN_ONLY = /[ІіЇїЄєҐґ]/;

/**
 * Encoding is unambiguous (Latin and Cyrillic letters are different characters), so text is
 * encoded against both alphabets at once: "SOS сос" gives SOS twice whatever the alphabet
 * select says. The alphabet only matters when decoding, where codes collide (В = W, Я = …).
 * Russian Morse has no separate Ё: it is sent as Е.
 */
const ENCODE: Record<string, string> = { ...LATIN, ...CYRILLIC, Ё: CYRILLIC.Е };
/** The same for Ukrainian text, where И is "-.--"; Russian-only letters still encode. */
const ENCODE_UKRAINIAN: Record<string, string> = {
  ...ENCODE,
  ...UKRAINIAN,
  Ґ: CYRILLIC.Г,
};

function encodeMap(alphabet: MorseAlphabet): Record<string, string> {
  if (alphabet === "ukrainian") return UKRAINIAN;
  return alphabet === "cyrillic" ? CYRILLIC : LATIN;
}

function decodeMap(
  alphabet: MorseAlphabet,
  punctuation: MorsePunctuationSystem,
): Record<string, string> {
  const source = encodeMap(alphabet);
  const reversed: Record<string, string> = {};
  for (const [char, code] of Object.entries(source)) {
    if (reversed[code] === undefined) reversed[code] = char;
  }
  // Six dots mean nothing internationally, so they are always the Russian full stop.
  if (alphabet !== "latin") reversed[RUSSIAN_PUNCTUATION["."]] = ".";
  if (punctuation === "russian") {
    for (const [char, code] of Object.entries(RUSSIAN_PUNCTUATION)) {
      if (char !== ")") reversed[code] = char;
    }
  }
  return reversed;
}

/** Word gaps when decoding: "/" or "|" (any number), a line break, or three or more spaces. */
const WORD_GAP = /\s*[/|]+\s*|\s*\n\s*|\s{3,}/;

/**
 * True when the text is made only of Morse symbols (dots, dashes and their look-alikes,
 * slashes and pipes, whitespace) and holds at least two dots/dashes. Used to switch the tool to
 * decoding when someone pastes Morse while it is set to encode.
 */
export function looksLikeMorse(text: string): boolean {
  const t = text.trim();
  if (!/^[\s.\-_·•‧°*‐‑‒–—―−/|]+$/.test(t)) return false;
  return (t.match(/[.\-_·•‧*‐‑‒–—―−]/g) ?? []).length >= 2;
}

const MORSE_SYMBOL = "[.\\-_·•‧*‐‑‒–—―−]";
const MORSE_SYMBOLS = new RegExp(MORSE_SYMBOL, "g");
/** Two symbols with a letter or word gap between them: ". -", "-- / .-". */
const MORSE_LETTER_GAP = new RegExp(`${MORSE_SYMBOL}(?:\\s+|\\s*[/|]+\\s*)${MORSE_SYMBOL}`);

/**
 * Stricter than `looksLikeMorse`, for text typed key by key: at least four dots/dashes,
 * at least one gap between letters, and no letters at all. "..." opening a sentence or a
 * dash in a list is not Morse; "... ---" is. Pasted text can use `looksLikeMorse`.
 */
export function isPlausibleMorse(text: string): boolean {
  if (!looksLikeMorse(text)) return false;
  const t = text.trim();
  return (t.match(MORSE_SYMBOLS) ?? []).length >= 4 && MORSE_LETTER_GAP.test(t);
}

/** Which alphabet a piece of plain text is written in, or null when mixed or neither. */
export function detectAlphabet(text: string): MorseAlphabet | null {
  const cyr = CYRILLIC_LETTER.test(text);
  const lat = /[A-Za-z]/.test(text);
  if (cyr && !lat) return UKRAINIAN_ONLY.test(text) ? "ukrainian" : "cyrillic";
  if (lat && !cyr) return "latin";
  return null;
}

/**
 * Accepts unicode dashes and middots so pasted Morse from anywhere decodes cleanly.
 * Underscores and asterisks are included because that is how Morse survives a copy-paste
 * through chat clients and search boxes — "_ _ _ _" is a real thing people paste.
 */
function normalizeMorse(morse: string): string {
  return morse
    .replace(/[‐‑‒–—―−_]/g, "-")
    .replace(/[·•‧°*]/g, ".")
    .trim();
}

function systemForText(
  text: string,
  alphabet: MorseAlphabet,
  punctuation: MorsePunctuation,
): MorsePunctuationSystem {
  if (punctuation !== "auto") return punctuation;
  if (CYRILLIC_LETTER.test(text)) return "russian";
  if (/[A-Za-z]/.test(text)) return "international";
  return alphabet === "latin" ? "international" : "russian";
}

/**
 * Which punctuation system a Cyrillic message uses. Only some codes tell: six dots exist in
 * the Russian system alone, "-.-.--" in the international one alone, and a message can end
 * with a full stop but not with a comma. With no such evidence the Russian table wins,
 * because the letters are Russian.
 */
export function guessPunctuation(codes: string[]): MorsePunctuationSystem {
  if (codes.includes("......")) return "russian";
  if (codes.includes("-.-.--")) return "international";
  return codes[codes.length - 1] === ".-.-.-" ? "international" : "russian";
}

/**
 * Encodes Latin and Cyrillic text together. `alphabet` does not change the letters (see
 * {@link ENCODE}), except that "ukrainian", like a Ukrainian letter in the text, gives И its
 * Ukrainian code. Accents are dropped (É has its own code). Service signals are written by
 * name: "<SK>".
 */
export function textToMorse(
  text: string,
  alphabet: MorseAlphabet = "latin",
  punctuation: MorsePunctuation = "international",
): MorseResult {
  const system = systemForText(text, alphabet, punctuation);
  if (!text.trim()) return { output: "", unsupported: [], signals: [], punctuation: system };

  const ukrainian =
    UKRAINIAN_ONLY.test(text) || (alphabet === "ukrainian" && CYRILLIC_LETTER.test(text));
  const letters = ukrainian ? ENCODE_UKRAINIAN : ENCODE;
  const map = system === "russian" ? { ...letters, ...RUSSIAN_PUNCTUATION } : letters;
  const unsupported = new Set<string>();

  const words = plainText(text)
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const codes: string[] = [];
      for (const token of word.match(ENCODE_TOKEN) ?? []) {
        const code = SIGNAL_BY_NAME[token] ?? map[token];
        const sent = code !== undefined ? [code] : foldedCodes(token, map);
        if (sent) codes.push(...sent);
        else unsupported.add(token);
      }
      return codes.join(" ");
    })
    .filter((word) => word.length > 0);

  return {
    output: words.join(` ${WORD_SEPARATOR} `),
    unsupported: [...unsupported],
    signals: [],
    punctuation: system,
  };
}

export function morseToText(
  morse: string,
  alphabet: MorseAlphabet = "latin",
  punctuation: MorsePunctuation = "international",
): MorseResult {
  const normalized = normalizeMorse(morse);
  const codeWords = normalized
    ? normalized.split(WORD_GAP).map((word) => word.split(/\s+/).filter(Boolean))
    : [];
  const system: MorsePunctuationSystem =
    punctuation !== "auto"
      ? punctuation
      : alphabet === "latin"
        ? "international"
        : guessPunctuation(codeWords.flat());

  const map = decodeMap(alphabet, system);
  const unsupported = new Set<string>();
  const signals = new Set<string>();
  let bracketOpen = false;

  const words = codeWords.map((codes) =>
    codes
      .map((code) => {
        // One code for both brackets: they take turns.
        if (system === "russian" && code === RUSSIAN_PUNCTUATION["("]) {
          bracketOpen = !bracketOpen;
          return bracketOpen ? "(" : ")";
        }
        const char = map[code];
        if (char !== undefined) return char;
        const signal = SERVICE_SIGNALS[code];
        if (signal !== undefined) {
          signals.add(code);
          return signal;
        }
        unsupported.add(code);
        return "?";
      })
      .join(""),
  );

  return {
    output: words.filter(Boolean).join(" "),
    unsupported: [...unsupported],
    signals: [...signals],
    punctuation: system,
  };
}

/** Gap lengths in milliseconds for a character speed and an (optionally slower) overall one. */
function gaps(wpm: number, spacingWpm?: number): { unit: number; letter: number; word: number } {
  const c = Math.max(1, wpm);
  const unit = 1200 / c;
  const s = Math.max(1, spacingWpm ?? c);
  if (s >= c) return { unit, letter: unit * 3, word: unit * 7 };
  // Farnsworth (ARRL): characters at c, and the rest of the time goes into the gaps so that
  // the overall speed is s. 37.2 = the 31 units of PARIS spent inside its letters × 1.2 s.
  const extra = ((60 * c - 37.2 * s) / (s * c)) * 1000;
  return { unit, letter: (extra * 3) / 19, word: (extra * 7) / 19 };
}

/** One group of dots and dashes with its place on the time axis. */
export interface MorseScheduleItem {
  code: string;
  startMs: number;
  endMs: number;
}

interface Walk {
  timeline: MorseTimelineUnit[];
  schedule: MorseScheduleItem[];
}

function walk(morse: string, wpm: number, spacingWpm?: number): Walk {
  const gap = gaps(wpm, spacingWpm);
  const normalized = normalizeMorse(morse);
  const timeline: MorseTimelineUnit[] = [];
  const schedule: MorseScheduleItem[] = [];
  if (!normalized) return { timeline, schedule };

  let at = 0;
  const push = (tone: boolean, ms: number) => {
    timeline.push({ tone, ms });
    at += ms;
  };
  const words = normalized.split(WORD_GAP).filter((word) => word.trim().length > 0);

  words.forEach((word, wordIndex) => {
    if (wordIndex > 0) push(false, gap.word);

    const letters = word.split(/\s+/).filter(Boolean);
    letters.forEach((letter, letterIndex) => {
      if (letterIndex > 0) push(false, gap.letter);

      const startMs = at;
      const symbols = [...letter].filter((symbol) => symbol === "." || symbol === "-");
      symbols.forEach((symbol, symbolIndex) => {
        if (symbolIndex > 0) push(false, gap.unit);
        push(true, symbol === "." ? gap.unit : gap.unit * 3);
      });
      if (symbols.length > 0) schedule.push({ code: symbols.join(""), startMs, endMs: at });
    });
  });

  return { timeline, schedule };
}

/**
 * Turns Morse into on/off durations using PARIS timing:
 * dot = 1 unit, dash = 3, intra-character gap = 1, letter gap = 3, word gap = 7.
 * A `spacingWpm` below `wpm` stretches the letter and word gaps (Farnsworth).
 */
export function morseToTimeline(morse: string, wpm = 15, spacingWpm?: number): MorseTimelineUnit[] {
  return walk(morse, wpm, spacingWpm).timeline;
}

/** When each letter of the same playback starts and ends. */
export function morseSchedule(morse: string, wpm = 15, spacingWpm?: number): MorseScheduleItem[] {
  return walk(morse, wpm, spacingWpm).schedule;
}

/** Total playback length in milliseconds. */
export function timelineDuration(timeline: MorseTimelineUnit[]): number {
  return timeline.reduce((total, item) => total + item.ms, 0);
}

export interface MorseWavOptions {
  toneHz?: number;
  sampleRate?: number;
  /** Peak amplitude, 0–1. */
  gain?: number;
}

/** Silence before and after the signal, so players do not clip the first dot. */
const WAV_PAD_MS = 100;
const WAV_RAMP_MS = 4;

/** Renders a timeline to a mono 16-bit WAV file. */
export function renderMorseWav(
  timeline: MorseTimelineUnit[],
  { toneHz = 600, sampleRate = 22050, gain = 0.5 }: MorseWavOptions = {},
): Uint8Array {
  const frames = (ms: number) => Math.round((ms / 1000) * sampleRate);
  const total = timeline.length > 0 ? timelineDuration(timeline) + WAV_PAD_MS * 2 : 0;
  const pcm = new Float32Array(frames(total));
  const ramp = Math.max(1, frames(WAV_RAMP_MS));
  let ms = WAV_PAD_MS;
  for (const item of timeline) {
    // Both ends come from the running time: rounding each length on its own would drift.
    const from = frames(ms);
    ms += item.ms;
    if (!item.tone) continue;
    const to = Math.min(frames(ms), pcm.length);
    for (let i = from; i < to; i++) {
      const envelope = Math.min(1, (i - from) / ramp, (to - i) / ramp);
      pcm[i] = gain * envelope * Math.sin((2 * Math.PI * toneHz * i) / sampleRate);
    }
  }
  return encodeWav([pcm], sampleRate);
}

/* ------------------------------------------------------------------ */
/* Ear trainer                                                         */
/* ------------------------------------------------------------------ */

/**
 * Each level adds characters to the ones before: short codes first, then four-element
 * letters, the long ones, and digits. This is the Russian set.
 */
export const TRAINER_LEVELS: string[] = [
  "ЕТИМАН",
  "СОУДРГК",
  "ЛПВБЗЖ",
  "ХФЦЙЯЬЫ",
  "ШЩЧЮЭЪ",
  "1234567890",
];

/** The same for the Latin alphabet: one or two elements, three, four, digits. */
export const LATIN_TRAINER_LEVELS: string[] = [
  "ETIMAN",
  "SUORDKGW",
  "HVFLPJ",
  "BXCYZQ",
  "1234567890",
];

/** Characters in play at a level (0-based; out-of-range levels are clamped). */
export function trainerSet(level: number, levels: string[] = TRAINER_LEVELS): string[] {
  const last = Math.max(0, Math.min(levels.length - 1, Math.floor(level) || 0));
  return [...levels.slice(0, last + 1).join("")];
}

/** Edit distance between two codes: how easily the ear takes one for the other. */
export function codeDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/**
 * The next character to ask: never the one just asked, and one with open misses comes up
 * more often.
 */
export function nextTrainerChar(
  set: string[],
  misses: Record<string, number> = {},
  previous = "",
  random: () => number = Math.random,
): string {
  const pool = set.filter((char) => char !== previous);
  if (pool.length === 0) return set[0] ?? "";
  const weight = (char: string) => 1 + 2 * Math.max(0, misses[char] ?? 0);
  let roll = random() * pool.reduce((sum, char) => sum + weight(char), 0);
  for (const char of pool) {
    roll -= weight(char);
    if (roll < 0) return char;
  }
  return pool[pool.length - 1];
}

/** Answer buttons: the right character and its closest-sounding neighbours, shuffled. */
export function trainerOptions(
  answer: string,
  set: string[],
  count = 4,
  random: () => number = Math.random,
): string[] {
  const code = ENCODE[answer] ?? "";
  const others = set
    .filter((char) => char !== answer)
    .map((char) => ({ char, key: codeDistance(code, ENCODE[char] ?? "") + random() * 0.9 }))
    .sort((a, b) => a.key - b.key)
    .slice(0, Math.max(0, count - 1))
    .map((item) => item.char);
  const options = [answer, ...others];
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  return options;
}
