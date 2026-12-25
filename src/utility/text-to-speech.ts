/**
 * Text-to-speech helpers.
 *
 * Listening: split text into sentence-sized chunks the Web Speech API can speak, estimate the
 * spoken length, sort and pick the browser's voices, and tell when a voice cannot read the
 * script of the text.
 *
 * Audio file: the Piper voices the page can download (pinned files and their sizes), the
 * conversion of the phonemizer's output into a voice model's input, and the WAV writer.
 * The model itself runs in the page (ONNX Runtime Web); nothing here touches the network.
 */

// ---------------------------------------------------------------------------------------------
// Text statistics

export interface SpeechStats {
  words: number;
  characters: number;
  /** Rough spoken length in seconds at the given rate (1 = normal). */
  estimatedSeconds: number;
}

/** Average speaking pace in words per minute at rate 1.0. */
export const BASE_WPM = 150;
/**
 * Pace for Chinese, Japanese and Korean, counted in characters per minute at rate 1.0:
 * these languages are written without spaces, so words cannot be counted by spaces.
 */
export const CJK_CPM = 250;

const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const CJK_CHAR_G = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

type WordSegmenter = { segment(text: string): Iterable<{ isWordLike?: boolean }> };

function wordSegmenter(): WordSegmenter | null {
  const S = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => WordSegmenter })
    .Segmenter;
  if (typeof S !== "function") return null;
  try {
    return new S(undefined, { granularity: "word" });
  } catch {
    return null;
  }
}

/**
 * Word count, character count, and an estimated spoken duration.
 * Words are counted with Intl.Segmenter where the runtime has it (so Chinese and Japanese get
 * real word counts), by spaces otherwise. The duration counts Chinese, Japanese and Korean
 * characters at {@link CJK_CPM} per minute and every other word at {@link BASE_WPM}.
 * Empty input returns all zeros; never throws.
 */
export function analyzeSpeech(text: string, rate = 1): SpeechStats {
  const trimmed = text.trim();
  if (!trimmed) {
    return { words: 0, characters: 0, estimatedSeconds: 0 };
  }
  const cjk = trimmed.match(CJK_CHAR_G)?.length ?? 0;
  let words = 0;
  let otherWords = 0;
  const seg = wordSegmenter();
  if (seg) {
    for (const s of seg.segment(trimmed)) {
      if (!s.isWordLike) continue;
      words += 1;
      const piece = (s as { segment?: string }).segment ?? "";
      if (!CJK_CHAR.test(piece)) otherWords += 1;
    }
  } else {
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    words = tokens.length;
    otherWords = tokens.filter((t) => !CJK_CHAR.test(t)).length;
  }
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const minutes = (otherWords / BASE_WPM + cjk / CJK_CPM) / safeRate;
  return { words, characters: text.length, estimatedSeconds: Math.round(minutes * 60) };
}

// ---------------------------------------------------------------------------------------------
// Sentences and chunks

/**
 * Words that end with a full stop without ending the sentence (lower case, no dot).
 * A full stop after one of them never splits the text, so "Dr. Smith", "Jan. 5",
 * "г. Москва" and "ул. Ленина" stay in one piece.
 */
const ABBREVIATIONS = new Set([
  // English
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "sr",
  "jr",
  "st",
  "mt",
  "vs",
  "etc",
  "no",
  "nos",
  "fig",
  "figs",
  "vol",
  "ch",
  "p",
  "pp",
  "inc",
  "ltd",
  "co",
  "corp",
  "approx",
  "dept",
  "est",
  "gen",
  "gov",
  "lt",
  "col",
  "capt",
  "sgt",
  "rev",
  "hon",
  "ave",
  "blvd",
  "rd",
  "jan",
  "feb",
  "mar",
  "apr",
  "jun",
  "jul",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
  // Russian
  "г",
  "гг",
  "ул",
  "д",
  "кв",
  "т",
  "е",
  "др",
  "пр",
  "просп",
  "пер",
  "стр",
  "рис",
  "см",
  "им",
  "проф",
  "акад",
  "доц",
  "тыс",
  "млн",
  "млрд",
  "трлн",
  "руб",
  "коп",
  "обл",
  "пос",
  "с",
  "ст",
  "ср",
  "св",
  "напр",
  "тел",
  "корп",
  "гл",
  "п",
  "пп",
  "ок",
  "вв",
  "в",
]);

const TERMINAL = /[.!?…]+["'»”’)\]]*/gu;

/**
 * How far around a full stop the splitter looks, in characters. Every look is bounded, so the
 * split stays linear in the length of the text (a whole book is split in milliseconds).
 */
const LOOK = 40;

/**
 * Split text into sentences, keeping every character: joining the result gives the text back.
 *
 * A sentence ends at a line break, or at ".", "!", "?" or "…" (with any closing quote or
 * bracket) followed by white space and then a capital letter, a digit, an opening quote or a
 * dash. A full stop after a known abbreviation or a one-letter initial does not end it, and
 * a full stop inside a word ("3.14", "belun.app", "v1.9.9") never does, because no space
 * follows it.
 */
export function splitSentences(text: string): string[] {
  if (!text) return [];
  const cuts: number[] = [];
  // Line breaks: a cut after the run of line breaks.
  for (const m of text.matchAll(/\n+/g)) cuts.push((m.index ?? 0) + m[0].length);
  for (const m of text.matchAll(TERMINAL)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const space = /^[ \t\u00a0]+/.exec(text.slice(end, end + LOOK));
    if (!space) continue; // inside a word, or at the end, or before a line break (cut above)
    const next = text.charAt(end + space[0].length);
    if (!next) continue;
    if (!/[\p{Lu}\p{Nd}"'«“„(\[—–-]/u.test(next)) continue;
    // A dash or a quote before a lower-case word continues the sentence: "Привет! — сказал он."
    const ahead = end + space[0].length;
    const after = /^[\s"'«“„(\[—–-]*(\p{L})/u.exec(text.slice(ahead, ahead + LOOK));
    if (after && /\p{Ll}/u.test(after[1])) continue;
    if (m[0].startsWith(".") && !m[0].startsWith("..")) {
      const before = /([\p{L}.]+)$/u.exec(text.slice(Math.max(0, start - LOOK), start));
      const word = before ? before[1] : "";
      const last = word.split(".").filter(Boolean).pop() ?? "";
      if (ABBREVIATIONS.has(last.toLowerCase())) continue;
      // Capital initials ("J. K. Rowling", "А. С. Пушкин") and dotted ones ("U.S.").
      if (/^\p{Lu}$/u.test(last) && /\p{Lu}/u.test(next)) continue;
      if (word.includes(".") && /^(\p{L}\.)+\p{L}$/u.test(word)) continue;
    }
    cuts.push(end + space[0].length);
  }
  const sorted = [...new Set(cuts)].filter((c) => c > 0 && c < text.length).sort((a, b) => a - b);
  const out: string[] = [];
  let from = 0;
  for (const c of sorted) {
    out.push(text.slice(from, c));
    from = c;
  }
  out.push(text.slice(from));
  return out.filter((s) => s.length > 0);
}

/** A word like "Dr.", "г." or "J." that is not the end of a sentence. */
function isAbbreviation(word: string): boolean {
  const m = /^(\p{L}+)\.$/u.exec(word);
  if (!m) return false;
  return ABBREVIATIONS.has(m[1].toLowerCase()) || /^\p{Lu}$/u.test(m[1]);
}

/** Split one over-long piece at commas, semicolons, colons and dashes, then at spaces. */
function splitLong(piece: string, limit: number): string[] {
  const out: string[] = [];
  // Only punctuation followed by a space: "10:30" and "3,14" stay whole.
  const parts = piece.trim().split(/(?<=[,;:—–])\s+/u);
  const clauses = parts.map((c, i) => (i < parts.length - 1 ? `${c} ` : c));
  let current = "";
  const pushWords = (clause: string) => {
    let part = "";
    for (const word of clause.trim().split(/\s+/)) {
      if (part && part.length + 1 + word.length > limit) {
        // Keep "Dr." or "г." with the word it belongs to: carry it into the next part.
        const lastSpace = part.lastIndexOf(" ");
        const last = part.slice(lastSpace + 1);
        if (lastSpace > 0 && isAbbreviation(last)) {
          out.push(part.slice(0, lastSpace));
          part = last;
        } else {
          out.push(part);
          part = "";
        }
      }
      part += (part ? " " : "") + word;
    }
    return part;
  };
  for (const clause of clauses) {
    if (current && (current + clause).trim().length > limit) {
      out.push(current.trim());
      current = "";
    }
    if (clause.trim().length > limit) {
      current = `${pushWords(clause)} `;
      continue;
    }
    current += clause;
  }
  if (current.trim()) out.push(current.trim());
  return out.filter(Boolean);
}

/**
 * Split text into speakable chunks no longer than `maxChars` (at least 20).
 *
 * Chrome's speech synthesis can stop partway through one long utterance, so long text is fed
 * in pieces. Whole sentences ({@link splitSentences}) are packed together up to the limit; a
 * sentence that is longer on its own is cut at commas, semicolons, colons and dashes, then
 * between words. A word is never cut, so a single word longer than the limit stays whole.
 */
export function chunkText(text: string, maxChars = 200): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const limit = Math.max(20, maxChars);
  const chunks: string[] = [];
  let current = "";

  const flush = () => {
    const t = current.trim();
    if (t) chunks.push(t);
    current = "";
  };

  for (const sentence of splitSentences(trimmed)) {
    if (sentence.trim().length > limit) {
      flush();
      chunks.push(...splitLong(sentence, limit));
      continue;
    }
    if ((current + sentence).trim().length > limit) flush();
    current += sentence;
  }
  flush();
  return chunks;
}

/** Format a number of seconds as m:ss (e.g. 75 → "1:15"). */
export function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------------------------
// Scripts: can this voice read this text?

/** Writing systems the tool tells apart. */
export type TextScript =
  | "Latin"
  | "Cyrillic"
  | "Greek"
  | "Arabic"
  | "Hebrew"
  | "Devanagari"
  | "Thai"
  | "Han"
  | "Kana"
  | "Hangul";

const SCRIPT_TESTS: [TextScript, RegExp][] = [
  ["Latin", /\p{Script=Latin}/gu],
  ["Cyrillic", /\p{Script=Cyrillic}/gu],
  ["Greek", /\p{Script=Greek}/gu],
  ["Arabic", /\p{Script=Arabic}/gu],
  ["Hebrew", /\p{Script=Hebrew}/gu],
  ["Devanagari", /\p{Script=Devanagari}/gu],
  ["Thai", /\p{Script=Thai}/gu],
  ["Han", /\p{Script=Han}/gu],
  ["Kana", /[\p{Script=Hiragana}\p{Script=Katakana}]/gu],
  ["Hangul", /\p{Script=Hangul}/gu],
];

/** The script most letters of the text are written in, or null when it has no letters. */
export function dominantScript(text: string): TextScript | null {
  let best: TextScript | null = null;
  let bestCount = 0;
  for (const [name, re] of SCRIPT_TESTS) {
    const n = text.match(re)?.length ?? 0;
    if (n > bestCount) {
      best = name;
      bestCount = n;
    }
  }
  return best;
}

const LANG_SCRIPTS: Record<string, TextScript[]> = {
  ru: ["Cyrillic"],
  uk: ["Cyrillic"],
  be: ["Cyrillic"],
  bg: ["Cyrillic"],
  mk: ["Cyrillic"],
  sr: ["Cyrillic", "Latin"],
  kk: ["Cyrillic"],
  ky: ["Cyrillic"],
  mn: ["Cyrillic"],
  tg: ["Cyrillic"],
  tt: ["Cyrillic"],
  ba: ["Cyrillic"],
  el: ["Greek"],
  ar: ["Arabic"],
  fa: ["Arabic"],
  ur: ["Arabic"],
  he: ["Hebrew"],
  iw: ["Hebrew"],
  hi: ["Devanagari"],
  mr: ["Devanagari"],
  ne: ["Devanagari"],
  th: ["Thai"],
  zh: ["Han"],
  yue: ["Han"],
  ja: ["Han", "Kana"],
  ko: ["Hangul", "Han"],
};
const LATIN_LANGS =
  "en de fr es it pt nl pl cs sk sl hr bs ro hu fi sv no nb nn da is et lv lt tr id ms vi ca eu gl sq af sw fil tl az uz cy ga mt";
for (const l of LATIN_LANGS.split(" ")) LANG_SCRIPTS[l] = ["Latin"];

/** The scripts a BCP 47 language reads, or null when the tool does not know the language. */
export function langScripts(lang: string): TextScript[] | null {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  return LANG_SCRIPTS[base] ?? null;
}

/**
 * Whether a voice of the language `lang` can read the text: true when the text has no
 * letters, when the language is unknown to the tool, or when it reads the text's main script.
 */
export function voiceFitsText(lang: string, text: string): boolean {
  return voiceFitsScript(lang, dominantScript(text));
}

/**
 * {@link voiceFitsText} for a script found once ({@link dominantScript}), so a long text is
 * not scanned again for every voice in the list.
 */
export function voiceFitsScript(lang: string, script: TextScript | null): boolean {
  if (!script) return true;
  const scripts = langScripts(lang);
  return scripts ? scripts.includes(script) : true;
}

/**
 * Letters a second that no voice reaches at speed 1: about twice an ordinary voice
 * (150 words a minute ≈ 14 letters a second), so a fast voice is never taken for a silent one.
 */
export const MAX_LETTERS_PER_SECOND = 30;

/**
 * A browser voice that cannot read a language often "finishes" without a sound, in anything
 * from a few milliseconds to about a second depending on how busy the device is. True when an
 * utterance of `letters` letters ended sooner than any voice could say them at this speed
 * (`rate`, 0.5–2): 62 letters take at least 2 s at speed 1 and 1 s at speed 2. Short pieces
 * (under 8 letters) are not judged.
 */
export function endedWithoutSpeaking(letters: number, elapsedMs: number, rate = 1): boolean {
  if (letters < 8) return false;
  const fastest = MAX_LETTERS_PER_SECOND * clampRate(rate);
  return elapsedMs < (letters / fastest) * 1000;
}

// ---------------------------------------------------------------------------------------------
// Browser voices

/** Minimal structural shape of the browser's SpeechSynthesisVoice. */
export interface VoiceLike {
  name: string;
  lang: string;
  default?: boolean;
  localService?: boolean;
}

/**
 * Sort voices so the most useful ones surface first: the browser default,
 * then locally installed (offline) voices, then alphabetically by language. `locale`
 * (BCP 47) sets the alphabetical order; default the host's default locale.
 */
export function sortVoices<T extends VoiceLike>(
  voices: readonly T[],
  locale?: string | string[],
): T[] {
  const compare = textCompare(locale);
  return [...voices].sort((a, b) => {
    if (a.default !== b.default) return a.default ? -1 : 1;
    if (a.localService !== b.localService) return a.localService ? -1 : 1;
    const byLang = compare(a.lang, b.lang);
    return byLang !== 0 ? byLang : compare(a.name, b.name);
  });
}

/** String comparison for the locale; an invalid locale falls back to the host default. */
function textCompare(locale?: string | string[]): (a: string, b: string) => number {
  try {
    return new Intl.Collator(locale).compare;
  } catch {
    return new Intl.Collator().compare;
  }
}

/** True for a voice of the language (by its BCP 47 prefix, e.g. "ru" for "ru-RU"). */
export function voiceSpeaks(voice: VoiceLike, lang: string): boolean {
  const prefix = lang.toLowerCase().split(/[-_]/)[0];
  return voice.lang.toLowerCase().replace("_", "-").split("-")[0] === prefix;
}

/**
 * Pick a starting voice for a language: a local voice of that language first (it keeps the
 * text on the device), then a network voice of that language, then the browser default, then
 * the first voice. Returns null only for an empty list.
 */
export function pickDefaultVoice<T extends VoiceLike>(
  voices: readonly T[],
  preferredLang = "en",
): T | null {
  if (voices.length === 0) return null;
  const same = voices.filter((v) => voiceSpeaks(v, preferredLang));
  const local = same.find((v) => v.localService !== false);
  if (local) return local;
  if (same[0]) return same[0];
  return voices.find((v) => v.default) ?? voices[0];
}

/**
 * A short label for a voice, e.g. "Samantha — en-US". A network voice (localService false)
 * gets the suffix, e.g. "online": it sends the text to the browser maker's server.
 */
export function voiceLabel(voice: VoiceLike, onlineSuffix = "online"): string {
  const offline = voice.localService === false ? ` · ${onlineSuffix}` : "";
  return `${voice.name} — ${voice.lang}${offline}`;
}

export function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(2, Math.max(0.5, rate));
}

export function clampPitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return 1;
  return Math.min(2, Math.max(0, pitch));
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1;
  return Math.min(1, Math.max(0, volume));
}

// ---------------------------------------------------------------------------------------------
// Audio file: Piper voices run in the browser

/** A Piper voice the page can download. Sizes are of the pinned files (bytes). */
export interface PiperVoice {
  id: string;
  /** Language the voice reads (BCP 47). */
  lang: "en-US" | "ru-RU";
  name: string;
  gender: "female" | "male";
  /** Path in the rhasspy/piper-voices repository, without the .onnx / .onnx.json ending. */
  path: string;
  /** Size of the .onnx model in bytes. */
  bytes: number;
  /** SHA-256 of the .onnx model (hex), as Hugging Face lists it for the pinned commit. */
  sha256: string;
  /** Size and SHA-256 of the .onnx.json config. */
  configBytes: number;
  configSha256: string;
  /** Licence of the recordings the voice was trained on (from its model card). */
  licence: string;
  /**
   * When the voice was fine-tuned from a base model trained on other recordings under other
   * terms: those recordings and their licence (from the model card and the dataset's page).
   */
  baseData?: { name: string; licence: string; url: string };
  /** The model card. */
  card: string;
}

/** The rhasspy/piper-voices commit the voices are pinned to (2026-12-20). */
export const PIPER_REVISION = "496a42ec36e99a5b544de784a102fbbb35b9967d";
const HF = `https://huggingface.co/rhasspy/piper-voices/resolve/${PIPER_REVISION}`;
const HF_CARD = `https://huggingface.co/rhasspy/piper-voices/blob/${PIPER_REVISION}`;

const voice = (
  id: string,
  lang: PiperVoice["lang"],
  name: string,
  gender: PiperVoice["gender"],
  path: string,
  bytes: number,
  sha256: string,
  configBytes: number,
  configSha256: string,
  licence: string,
): PiperVoice => ({
  id,
  lang,
  name,
  gender,
  path,
  bytes,
  sha256,
  configBytes,
  configSha256,
  licence,
  card: `${HF_CARD}/${path.slice(0, path.lastIndexOf("/"))}/MODEL_CARD`,
});

/**
 * Only voices whose training recordings are public domain or CC0, so the audio can be used
 * for anything. (Irina's licence is unknown and Ruslan's is non-commercial: not offered.)
 */
export const PIPER_VOICES: readonly PiperVoice[] = [
  voice(
    "en_US-kristin-medium",
    "en-US",
    "Kristin",
    "female",
    "en/en_US/kristin/medium/en_US-kristin-medium",
    63_531_379,
    "5849957f929cbf720c258f8458692d6103fff2f0e3d3b19c8259474bb06a18d4",
    4_968,
    "5681426d4aead22195de70531eeeeddb46493cfaffc5764b2ea3db73428b651c",
    "public domain (LibriVox)",
  ),
  voice(
    "en_US-joe-medium",
    "en-US",
    "Joe",
    "male",
    "en/en_US/joe/medium/en_US-joe-medium",
    63_221_984,
    "abf4b998e34045cbd00eaf050de2de620f81ded6eb8b85a24b022a1c2b3f08d2",
    6_284,
    "9b91a652090ffa8a49e36569afa9acc8ead2b3a22a950e8e6ca11914f3e85d56",
    "CC0",
  ),
  voice(
    "ru_RU-denis-medium",
    "ru-RU",
    "Denis",
    "male",
    "ru/ru_RU/denis/medium/ru_RU-denis-medium",
    63_221_984,
    "879bc365cb14d1380e3f5ed6044162ccf54c99f6161871569b7f830aec3ce841",
    6_196,
    "5891b94580ae739a8cdc5d17591db6800333f85164d13599aca893883d99b9eb",
    "CC0",
  ),
  {
    // Fine-tuned from the hifi_tts_92 base model (its model card); Hi-Fi TTS is CC BY 4.0
    // (openslr.org/109), unlike the CC0 base of Joe and Denis.
    ...voice(
      "ru_RU-dmitri-medium",
      "ru-RU",
      "Dmitri",
      "male",
      "ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium",
      63_221_984,
      "9ed9941bac7373f2ec1be36627e0e71a349a59ca5522d4363fd50701db05193a",
      6_197,
      "c3741c9c1558fc38e902fd80d39155c32a7d019d7d17e3a43eac66b7bd3fbe09",
      "CC0",
    ),
    baseData: {
      name: "Hi-Fi TTS",
      licence: "CC BY 4.0",
      url: "https://openslr.org/109/",
    },
  },
];

/** URLs of a voice's model and its config. */
export function piperVoiceUrls(v: PiperVoice): { model: string; config: string } {
  return { model: `${HF}/${v.path}.onnx`, config: `${HF}/${v.path}.onnx.json` };
}

export const ORT_VERSION = "1.22.0";
const JSD = "https://cdn.jsdelivr.net/npm";

/**
 * A file of the speech engine: `bytes` as stored, `transfer` as jsDelivr sends it (Brotli),
 * `sha256` of the stored bytes. The worker runs a file only after its hash matches.
 */
export interface EngineFile {
  key: "ortModule" | "ortGlue" | "ortWasm" | "phonemizerJs" | "phonemizerWasm" | "phonemizerData";
  url: string;
  bytes: number;
  transfer: number;
  sha256: string;
}

/**
 * The engine files the worker fetches, checks and keeps (sizes and SHA-256 taken from jsDelivr,
 * 2026-12-21). ONNX Runtime Web is its ES module plus the WASM glue module it imports.
 */
export const PIPER_ENGINE_FILES: readonly EngineFile[] = [
  {
    key: "ortModule",
    url: `${JSD}/onnxruntime-web@${ORT_VERSION}/dist/ort.wasm.min.mjs`,
    bytes: 48_259,
    transfer: 14_066,
    sha256: "6ef726f355b791129f7ddf3f62e7877a16b9b777abe87004b8ab306e6b9cf265",
  },
  {
    key: "ortGlue",
    url: `${JSD}/onnxruntime-web@${ORT_VERSION}/dist/ort-wasm-simd-threaded.mjs`,
    bytes: 20_856,
    transfer: 7_543,
    sha256: "30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8",
  },
  {
    key: "ortWasm",
    url: `${JSD}/onnxruntime-web@${ORT_VERSION}/dist/ort-wasm-simd-threaded.wasm`,
    bytes: 11_210_254,
    transfer: 1_838_155,
    sha256: "71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4",
  },
  {
    key: "phonemizerJs",
    url: `${JSD}/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.js`,
    bytes: 120_714,
    transfer: 23_621,
    sha256: "fef0c2fc442d24fdef5c7c7cc37d5da2314407640fe11ab1bfe347c723dff19b",
  },
  {
    key: "phonemizerWasm",
    url: `${JSD}/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm`,
    bytes: 635_212,
    transfer: 174_668,
    sha256: "b777cd107a91d2bcc6a1ea46f2c26a662a7407394fe84589198aeaa83dd7a9d6",
  },
  {
    key: "phonemizerData",
    url: `${JSD}/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data`,
    bytes: 18_077_249,
    transfer: 6_970_748,
    sha256: "29f1025eb23a5b5c192cd14a6efbce4509402ff265405072ee6f7d1a09b78f8c",
  },
];

/** Name of the Cache Storage bucket that keeps the engine and the voices. */
export const PIPER_CACHE = "belun-tts-piper-v1";

/** SHA-256 of the bytes as lower-case hex (Web Crypto: browsers, workers, Node 20+). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  let hex = "";
  for (const b of digest) hex += b.toString(16).padStart(2, "0");
  return hex;
}

/**
 * Whether downloaded (or kept) bytes are exactly the pinned file: the size first, which is
 * free, then the SHA-256. Code and voices are run only after this says yes.
 */
export async function matchesPin(
  bytes: Uint8Array,
  size: number,
  sha256: string,
): Promise<boolean> {
  if (bytes.length !== size) return false;
  return (await sha256Hex(bytes)) === sha256.toLowerCase();
}

/** Longest text the file maker takes, in characters (about 11 minutes of speech). */
export const PIPER_MAX_CHARS = 10_000;

/**
 * Seconds a laptop needs to make one minute of speech with a medium Piper voice in ONNX Runtime
 * Web on one thread (measured on the project's test laptop in Chromium, 2026-12-21).
 */
export const PIPER_LAPTOP_SECONDS_PER_MINUTE = 20;

/** Silence between sentences in the file, seconds. */
export const PIPER_SENTENCE_GAP = 0.25;

/** Megabytes (10^6 bytes, as Hugging Face and most download dialogs count), rounded. */
export function megabytes(bytes: number): number {
  return Math.round(bytes / 1_000_000);
}

/** What the first download costs: engine transfer, voice, both, and the space kept. */
export function piperDownloadSizes(v: PiperVoice): {
  engineTransfer: number;
  engineStored: number;
  voice: number;
  total: number;
  stored: number;
} {
  const engineTransfer = PIPER_ENGINE_FILES.reduce((s, f) => s + f.transfer, 0);
  const engineStored = PIPER_ENGINE_FILES.reduce((s, f) => s + f.bytes, 0);
  return {
    engineTransfer,
    engineStored,
    voice: v.bytes,
    total: engineTransfer + v.bytes,
    stored: engineStored + v.bytes,
  };
}

/**
 * The file voice for a text: a voice of the text's language (Cyrillic → Russian, Latin →
 * English), or of the page language when the text has neither.
 */
export function pickPiperVoice(text: string, pageLang: string): PiperVoice {
  return pickPiperVoiceForScript(dominantScript(text), pageLang);
}

/** {@link pickPiperVoice} for a script already found with {@link dominantScript}. */
export function pickPiperVoiceForScript(script: TextScript | null, pageLang: string): PiperVoice {
  const lang =
    script === "Cyrillic" ? "ru" : script === "Latin" ? "en" : pageLang.slice(0, 2).toLowerCase();
  return PIPER_VOICES.find((v) => v.lang.startsWith(lang)) ?? PIPER_VOICES[0];
}

export type PiperTextIssue = "empty" | "too-long" | "wrong-language" | "unsupported-script";

/**
 * Why a text cannot be made into a file with this voice, or null when it can. A text in a
 * script neither file language reads (Chinese, Arabic…) is "unsupported-script"; Russian text
 * with an English voice and the other way round is "wrong-language".
 */
export function piperTextIssue(text: string, v: PiperVoice): PiperTextIssue | null {
  const t = text.trim();
  if (!t) return "empty";
  if (t.length > PIPER_MAX_CHARS) return "too-long";
  const script = dominantScript(t);
  if (script === null) return null;
  if (script !== "Latin" && script !== "Cyrillic") return "unsupported-script";
  return voiceFitsText(v.lang, t) ? null : "wrong-language";
}

/** The parts of a voice's .onnx.json the tool reads. */
export interface PiperConfig {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: { noise_scale: number; length_scale: number; noise_w: number };
  phoneme_id_map: Record<string, number[]>;
  /** Piper 1.5 voices read these vowel pairs as one symbol each (e.g. "aɪ"). */
  vowel_clusters?: [string, string][];
}

/**
 * Turn the phonemizer's output for one piece of text into the model input of each sentence.
 *
 * The phonemizer (piper-phonemize) numbers phonemes with the original Piper table and wraps
 * every sentence as BOS, PAD, p1, PAD, p2, PAD, …, EOS. Voices trained with Piper 1.5 use the
 * same numbers for single phonemes but read the vowel pairs in `vowel_clusters` ("aɪ", "oʊ"…)
 * as one symbol with an id of its own, so the ids are decoded back to phonemes with the voice's
 * own table, the pairs are merged, and each sentence is numbered again. Phonemes the voice does
 * not know are dropped; sentences left without phonemes are skipped.
 */
export function piperSentenceIds(
  phonemizerIds: readonly number[],
  config: PiperConfig,
): number[][] {
  const map = config.phoneme_id_map;
  const id = (p: string) => map[p]?.[0];
  const pad = id("_") ?? 0;
  const bos = id("^") ?? 1;
  const eos = id("$") ?? 2;
  const byId = new Map<number, string>();
  for (const [p, ids] of Object.entries(map)) {
    if ([...p].length === 1 && ids.length > 0 && !byId.has(ids[0])) byId.set(ids[0], p);
  }
  const clusters = new Set(
    (config.vowel_clusters ?? []).map(([a, b]) => a + b).filter((c) => id(c) !== undefined),
  );

  const sentences: string[][] = [];
  let current: string[] | null = null;
  for (const n of phonemizerIds) {
    if (n === bos) {
      current = [];
      continue;
    }
    if (n === eos) {
      if (current?.length) sentences.push(current);
      current = null;
      continue;
    }
    if (n === pad) continue;
    const p = byId.get(n);
    if (p === undefined) continue;
    if (!current) current = [];
    current.push(p);
  }
  if (current?.length) sentences.push(current);

  const out: number[][] = [];
  for (const phonemes of sentences) {
    const ids: number[] = [bos, pad];
    for (let i = 0; i < phonemes.length; i++) {
      const pair = phonemes[i] + (phonemes[i + 1] ?? "");
      let n: number | undefined;
      if (i + 1 < phonemes.length && clusters.has(pair)) {
        n = id(pair);
        i += 1;
      } else {
        n = id(phonemes[i]);
      }
      if (n === undefined) continue;
      ids.push(n, pad);
    }
    ids.push(eos);
    if (ids.length > 3) out.push(ids);
  }
  return out;
}

/** The model's `scales` input: noise, length (1 / speed), noise width. */
export function piperScales(config: PiperConfig, rate = 1): [number, number, number] {
  const r = clampRate(rate);
  const inf = config.inference;
  return [inf.noise_scale, inf.length_scale / r, inf.noise_w];
}

/**
 * Join the sentences with `gapSeconds` of silence between them and bring the loudest sample
 * to 0.9 of full scale (gain at most 4×, so near-silence is not blown up).
 */
export function joinAudio(
  parts: readonly Float32Array[],
  sampleRate: number,
  gapSeconds = PIPER_SENTENCE_GAP,
): Float32Array {
  const gap = Math.max(0, Math.round(gapSeconds * sampleRate));
  const total = parts.reduce((s, p) => s + p.length, 0) + gap * Math.max(0, parts.length - 1);
  const out = new Float32Array(total);
  let at = 0;
  let peak = 0;
  for (const [i, p] of parts.entries()) {
    if (i > 0) at += gap;
    out.set(p, at);
    at += p.length;
    for (const x of p) {
      const a = Math.abs(x);
      if (a > peak) peak = a;
    }
  }
  if (peak > 0) {
    const gain = Math.min(4, 0.9 / peak);
    for (let i = 0; i < out.length; i++) out[i] *= gain;
  }
  return out;
}

/** A 16-bit PCM mono WAV file of the samples (clipped to -1…1). */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  v.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
  }
  return new Uint8Array(buf);
}

/** Bytes per second of the WAV the tool writes (16-bit mono). */
export function wavBytesPerSecond(sampleRate: number): number {
  return sampleRate * 2;
}

/**
 * A file name from the first words of the text, e.g. "hello-world-this-is.wav"; letters of any
 * script are kept, everything else becomes a hyphen. Falls back to "speech.wav".
 */
export function audioFileName(text: string, ext = "wav"): string {
  const words = text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 5);
  let base = words.join("-");
  if (base.length > 40) base = base.slice(0, 40).replace(/-[^-]*$/, "") || base.slice(0, 40);
  return `${base || "speech"}.${ext}`;
}
