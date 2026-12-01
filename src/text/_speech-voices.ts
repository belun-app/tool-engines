/**
 * How long a synthetic voice takes over a text. Words per minute is a poor guide for a
 * machine: the same voice runs at 199 wpm through Alice and at 97 through a page of figures.
 * What it does keep constant is the time per syllable and the stop at each punctuation mark.
 *
 * The seconds below were fitted on 79 passages of 100 to 250 words, each rendered by the six
 * English voices that come with Windows (Windows.Media.SpeechSynthesis, rate 1, on
 * 2026-11-24), and checked on the 78 passages left out: the mean error is 3.7 %, against
 * 8.4 % for words per minute.
 */
import { type ParsedScript, parseScript, scriptBreaks } from "./_speech-script.js";

export interface SpeechVoice {
  name: string;
  accent: "US" | "UK";
  /** Seconds per syllable. */
  syllable: number;
  /** Seconds for a comma, a colon, a closing bracket or a dash. */
  phrase: number;
  /** Seconds for the end of a sentence. */
  sentence: number;
  /** Average over all 157 passages, in words as written. */
  wpm: number;
}

export const WINDOWS_VOICES: readonly SpeechVoice[] = [
  {
    name: "Microsoft Mark",
    accent: "US",
    syllable: 0.18,
    phrase: 0.389,
    sentence: 0.831,
    wpm: 161,
  },
  {
    name: "Microsoft Zira",
    accent: "US",
    syllable: 0.194,
    phrase: 0.388,
    sentence: 0.926,
    wpm: 150,
  },
  {
    name: "Microsoft David",
    accent: "US",
    syllable: 0.196,
    phrase: 0.485,
    sentence: 1.124,
    wpm: 141,
  },
  {
    name: "Microsoft George",
    accent: "UK",
    syllable: 0.179,
    phrase: 0.349,
    sentence: 1.228,
    wpm: 154,
  },
  {
    name: "Microsoft Susan",
    accent: "UK",
    syllable: 0.225,
    phrase: 0.406,
    sentence: 1.337,
    wpm: 126,
  },
  {
    name: "Microsoft Hazel",
    accent: "UK",
    syllable: 0.225,
    phrase: 0.407,
    sentence: 1.33,
    wpm: 126,
  },
];

/** The six voices averaged: the yardstick a voice measured in the browser is compared with. */
function averageVoice(): SpeechVoice {
  const average = (pick: (v: SpeechVoice) => number) =>
    WINDOWS_VOICES.reduce((sum, v) => sum + pick(v), 0) / WINDOWS_VOICES.length;
  return {
    name: "",
    accent: "US",
    syllable: average((v) => v.syllable),
    phrase: average((v) => v.phrase),
    sentence: average((v) => v.sentence),
    wpm: average((v) => v.wpm),
  };
}

/** Speed settings offered, the ones that were measured. */
export const VOICE_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/**
 * - exact: the Windows engine itself and apps that use it, where the setting divides the time
 *   (0.5 and 2 took 2.00 and 0.50 of the time at 1);
 * - chromium: the same voices through speechSynthesis in Chromium on Windows, where it does not.
 */
export type SpeedScale = "exact" | "chromium";

/**
 * Time at a speed setting as a share of the time at 1, Chromium 158 on Windows 10, 2026-11-24:
 * 16 readings (Zira and George, two texts), the same share within half a percent.
 */
const CHROMIUM_SHARE: Record<string, number> = {
  "0.5": 1.386,
  "0.75": 1.116,
  "1": 1,
  "1.25": 1,
  "1.5": 0.898,
  "2": 0.722,
};

/** Share of the normal time a speed setting leaves. */
export function speedShare(rate: number, scale: SpeedScale = "exact"): number {
  if (!Number.isFinite(rate) || rate <= 0) return 1;
  return (scale === "chromium" ? CHROMIUM_SHARE[String(rate)] : undefined) ?? 1 / rate;
}

/** Seconds `voice` takes over the script at a speed setting. */
export function voiceSeconds(
  script: ParsedScript,
  voice: SpeechVoice,
  rate = 1,
  scale: SpeedScale = "exact",
): number {
  const { sentence, phrase } = scriptBreaks(script);
  const seconds =
    script.syllables * voice.syllable + phrase * voice.phrase + sentence * voice.sentence;
  return seconds * speedShare(rate, scale);
}

/** Seconds for a bare word count, where only the average pace of the voice is known. */
export function voicePace(
  words: number,
  voice: SpeechVoice,
  rate = 1,
  scale: SpeedScale = "exact",
): number {
  return words > 0 ? (words / voice.wpm) * 60 * speedShare(rate, scale) : 0;
}

/** Spoken to find out how fast a voice of this browser is. Plain words, no figures. */
export const VOICE_TEST =
  "This is a short test of the voice. It has plain words, a few commas, and two or three stops. Most talks are written in sentences like these, so the time it takes is a fair guide to the rest. When the last word is said, the clock stops, and the result is used for your own text.";

/** A measured voice as a multiple of the average Windows voice. */
export function voiceFactor(measuredSeconds: number): number {
  return measuredSeconds / voiceSeconds(parseScript(VOICE_TEST), averageVoice());
}

/** Scales the average voice by a factor from {@link voiceFactor}. */
export function measuredVoice(name: string, factor: number): SpeechVoice {
  const base = averageVoice();
  return {
    name,
    accent: "US",
    syllable: base.syllable * factor,
    phrase: base.phrase * factor,
    sentence: base.sentence * factor,
    wpm: base.wpm / factor,
  };
}
