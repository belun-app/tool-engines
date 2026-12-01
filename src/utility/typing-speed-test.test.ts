import { describe, expect, it } from "vitest";
import {
  CUSTOM_TEXT_LIMIT,
  HISTORY_LIMIT,
  NORMS_BY_AGE,
  NORMS_BY_FINGERS,
  NORM_MEAN_WPM,
  NORM_PAPER_MEAN_WPM,
  NORM_PARTICIPANTS,
  PASSAGES_EN,
  PASSAGES_RU,
  type TypingRun,
  addLetterStats,
  addRun,
  bestRun,
  charsPerWord,
  compareWord,
  computeStats,
  earlyFinish,
  evenness,
  fingerErrors,
  fingerOf,
  generateTextWords,
  generateWeakWords,
  generateWords,
  isCorrectPrefix,
  isWordCorrect,
  keystrokeEvents,
  manualSpeed,
  missedLetters,
  parseHistory,
  prepareText,
  runKey,
  scoreByRules,
  speedDrift,
  speedLevel,
  speedSegments,
  strokeCount,
  tallyKeystrokes,
  typingPercentile,
  weakLetters,
} from "./typing-speed-test.js";

/** A deterministic "random" that walks evenly through [0, 1). */
function sweep(n: number): () => number {
  let i = 0;
  return () => (i++ % n) / n + 0.5 / n;
}

describe("generateWords", () => {
  it("returns [] for zero, negative and non-finite counts", () => {
    expect(generateWords(0)).toEqual([]);
    expect(generateWords(-3)).toEqual([]);
    expect(generateWords(Number.NaN)).toEqual([]);
    expect(generateWords(Number.POSITIVE_INFINITY)).toEqual([]);
  });

  it("returns the requested number of words from the right bank", () => {
    const en = generateWords(50, "en", sweep(50));
    expect(en).toHaveLength(50);
    expect(en.every((w) => /^[a-z]+$/.test(w))).toBe(true);
    const ru = generateWords(50, "ru", sweep(50));
    expect(ru.every((w) => /^[а-яё]+$/.test(w))).toBe(true);
  });

  it("is deterministic with an injected random source", () => {
    expect(generateWords(5, "en", () => 0)).toEqual(generateWords(5, "en", () => 0));
    // random() = 0 always picks index 0 ("the"), then the duplicate-avoidance bumps to index 1
    expect(generateWords(4, "en", () => 0)).toEqual(["the", "of", "the", "of"]);
  });

  it("never yields the same word twice in a row", () => {
    const words = generateWords(400, "en", () => 0.37);
    for (let i = 1; i < words.length; i++) expect(words[i]).not.toBe(words[i - 1]);
  });

  it("does not index out of range when random() returns 1 or just below", () => {
    expect(generateWords(1, "en", () => 1)).toEqual(["the"]);
    expect(generateWords(1, "en", () => 0.999999)[0]).toBe("every");
  });

  it("the English bank has 200 distinct words", () => {
    expect(new Set(generateWords(200, "en", sweep(200))).size).toBe(200);
  });

  it("the Russian bank has 200 distinct words", () => {
    expect(new Set(generateWords(200, "ru", sweep(200))).size).toBe(200);
  });
});

describe("compareWord / isWordCorrect", () => {
  it("marks each target character correct, wrong or pending", () => {
    expect(compareWord("hello", "help")).toEqual({
      statuses: ["correct", "correct", "correct", "wrong", "pending"],
      extraChars: 0,
    });
  });

  it("reports extra characters beyond the target", () => {
    expect(compareWord("cat", "cats!")).toEqual({
      statuses: ["correct", "correct", "correct"],
      extraChars: 2,
    });
  });

  it("is case-sensitive and works on Cyrillic", () => {
    expect(compareWord("Дом", "дом").statuses).toEqual(["wrong", "correct", "correct"]);
    expect(isWordCorrect("дом", "дом")).toBe(true);
  });

  it("an empty target is never correct", () => {
    expect(isWordCorrect("", "")).toBe(false);
    expect(compareWord("", "ab")).toEqual({ statuses: [], extraChars: 2 });
  });
});

describe("computeStats", () => {
  it("returns zeroes for no attempts or a non-positive duration", () => {
    const attempts = [{ target: "the", typed: "the" }];
    for (const r of [
      computeStats([], 60_000),
      computeStats(attempts, 0),
      computeStats(attempts, -1),
      computeStats(attempts, Number.NaN),
    ]) {
      expect(r).toMatchObject({ wpm: 0, rawWpm: 0, accuracy: 0, elapsedSeconds: 0 });
    }
  });

  it("applies the standard net/raw WPM formulas (hand-computed)", () => {
    const r = computeStats(
      [
        { target: "the", typed: "the" },
        { target: "quick", typed: "quikc" },
        { target: "fox", typed: "fox" },
      ],
      60_000,
    );
    // net units: (3+1)+(3+1) = 8 -> 8/5/1 = 1.6 -> 2 WPM; raw units: 4+6+4 = 14 -> 2.8 -> 3
    expect(r.wpm).toBe(2);
    expect(r.rawWpm).toBe(3);
    expect(r.cpm).toBe(8);
    expect(r.rawCpm).toBe(14);
    // chars: 3 + (q,u,i = 3 correct, k/c swapped = 2 wrong) + 3 -> 9 correct, 2 wrong
    expect(r.correctChars).toBe(9);
    expect(r.wrongChars).toBe(2);
    // 9 / 11 = 81.81 % -> 81.8
    expect(r.accuracy).toBe(81.8);
    expect(r.correctWords).toBe(2);
    expect(r.wrongWords).toBe(1);
    expect(r.elapsedSeconds).toBe(60);
  });

  it("scales per minute for a 30-second run", () => {
    // 10 correct 4-letter words = 50 units in 0.5 min -> 100 cpm, 20 wpm
    const attempts = Array.from({ length: 10 }, () => ({ target: "word", typed: "word" }));
    const r = computeStats(attempts, 30_000);
    expect(r.wpm).toBe(20);
    expect(r.cpm).toBe(100);
    expect(r.accuracy).toBe(100);
    expect(r.elapsedSeconds).toBe(30);
  });

  it("counts extra characters and letters left out of a committed word as wrong", () => {
    const r = computeStats(
      [
        { target: "cat", typed: "cats" },
        { target: "house", typed: "ho" },
      ],
      60_000,
    );
    // cat/cats: 3 correct + 1 extra wrong; house/ho: 2 correct + 3 missing letters wrong
    expect(r.correctChars).toBe(5);
    expect(r.wrongChars).toBe(4);
    expect(r.wrongWords).toBe(2);
    expect(r.wpm).toBe(0);
  });

  it("lowers accuracy for a word committed with a missing letter (th for the)", () => {
    const r = computeStats(
      [
        { target: "the", typed: "th" },
        { target: "of", typed: "of" },
      ],
      60_000,
    );
    // 4 correct, 1 missing -> 80 %
    expect(r.accuracy).toBe(80);
  });

  it("does not count the word cut off by the timer as a mistake", () => {
    const r = computeStats(
      [
        { target: "the", typed: "the" },
        { target: "of", typed: "of" },
        { target: "the", typed: "th", partial: true },
      ],
      60_000,
    );
    expect(r.wrongWords).toBe(0);
    expect(r.correctWords).toBe(2);
    expect(r.accuracy).toBe(100);
    // net units: 4 + 3 + 2 letters of the unfinished word = 9
    expect(r.cpm).toBe(9);
  });

  it("still reports a wrong beginning of the cut-off word as a wrong word", () => {
    const r = computeStats([{ target: "the", typed: "tx", partial: true }], 60_000);
    expect(r.wrongWords).toBe(1);
  });

  it("takes accuracy from keystrokes when they were tracked", () => {
    const r = computeStats([{ target: "the", typed: "the" }], 60_000, { correct: 3, wrong: 1 });
    expect(r.accuracy).toBe(75);
    expect(r.correctWords).toBe(1);
  });

  it("skips attempts with nothing typed", () => {
    const r = computeStats(
      [
        { target: "a", typed: "a" },
        { target: "b", typed: "" },
      ],
      60_000,
    );
    expect(r.correctWords).toBe(1);
    expect(r.wrongWords).toBe(0);
    expect(r.rawCpm).toBe(2);
  });

  it("returns 0 accuracy (not NaN) when every attempt is blank", () => {
    const r = computeStats([{ target: "a", typed: "" }], 60_000);
    expect(r.accuracy).toBe(0);
    expect(Number.isNaN(r.wpm)).toBe(false);
  });

  it("computes CPM the way Russian tests count it (spaces included)", () => {
    // "привет мир" typed correctly in 6 s: (6+1)+(3+1) = 11 units / 0.1 min = 110 cpm
    const r = computeStats(
      [
        { target: "привет", typed: "привет" },
        { target: "мир", typed: "мир" },
      ],
      6_000,
    );
    expect(r.cpm).toBe(110);
    expect(r.wpm).toBe(22);
  });
});

describe("ё = е", () => {
  it("treats ё and е as the same letter, in both directions", () => {
    expect(isWordCorrect("еще", "ещё")).toBe(true);
    expect(isWordCorrect("ещё", "еще")).toBe(true);
    expect(isWordCorrect("Ёж", "Еж")).toBe(true);
    expect(compareWord("еще", "ещё").statuses).toEqual(["correct", "correct", "correct"]);
    // case still matters, and other letters are not merged
    expect(isWordCorrect("еще", "ЕЩЕ")).toBe(false);
    expect(isWordCorrect("ель", "эль")).toBe(false);
  });
});

describe("keystroke accounting", () => {
  it("scores each added character against the target letter", () => {
    expect(tallyKeystrokes("the", "", "t")).toEqual({ correct: 1, wrong: 0 });
    expect(tallyKeystrokes("the", "th", "thx")).toEqual({ correct: 0, wrong: 1 });
    // Backspace adds nothing; retyping the letter counts once more
    expect(tallyKeystrokes("the", "thx", "th")).toEqual({ correct: 0, wrong: 0 });
    expect(tallyKeystrokes("the", "th", "the")).toEqual({ correct: 1, wrong: 0 });
  });

  it("handles a whole word inserted at once (phone prediction) and extra letters", () => {
    expect(tallyKeystrokes("the", "", "the")).toEqual({ correct: 3, wrong: 0 });
    expect(tallyKeystrokes("of", "of", "ofs")).toEqual({ correct: 0, wrong: 1 });
    expect(tallyKeystrokes("еще", "", "ещё")).toEqual({ correct: 3, wrong: 0 });
  });

  it("counts missing letters and recognises correct beginnings", () => {
    expect(missedLetters("the", "th")).toBe(1);
    expect(missedLetters("the", "thex")).toBe(0);
    expect(isCorrectPrefix("the", "th")).toBe(true);
    expect(isCorrectPrefix("the", "tx")).toBe(false);
    expect(isCorrectPrefix("the", "")).toBe(false);
  });
});

describe("texts to type", () => {
  it("turns typographic characters into the ones on the keys and cuts at a whole word", () => {
    expect(prepareText("«Да» —  нет…\n\nо’кей­").words).toEqual(['"Да"', "-", "нет...", "о'кей"]);
    expect(prepareText("  ")).toEqual({ words: [], cut: false });
    const exact = `${"а".repeat(CUSTOM_TEXT_LIMIT - 2)} б`;
    expect(prepareText(exact)).toMatchObject({ cut: false });
    const long = prepareText(`${exact} в`);
    expect(long.cut).toBe(true);
    expect(long.words.join(" ")).toBe(exact);
  });

  it("every passage types on its own layout and needs no clean-up", () => {
    for (const p of PASSAGES_RU) {
      expect(p.text).toMatch(/^[А-Яа-яёЁ ,.!?:;"()-]+$/);
      expect(prepareText(p.text).words.join(" ")).toBe(p.text);
    }
    for (const p of PASSAGES_EN) {
      expect(p.text).toMatch(/^[A-Za-z ,.!?:;"'()-]+$/);
      expect(prepareText(p.text).words.join(" ")).toBe(p.text);
    }
  });

  it("gives whole passages, at least the words asked for", () => {
    const words = generateTextWords(120, "ru", () => 0);
    expect(words.length).toBeGreaterThanOrEqual(120);
    const text = words.join(" ");
    expect(text.startsWith(PASSAGES_RU[0].text)).toBe(true);
    expect(text).toContain(PASSAGES_RU[1].text);
    expect(generateTextWords(0, "ru")).toEqual([]);
    expect(generateTextWords(5, "en", () => 0)[0]).toBe("Alice");
  });

  it("does not repeat a passage across the end of the list", () => {
    const total = PASSAGES_RU.reduce((n, p) => n + p.text.split(" ").length, 0);
    let i = 0;
    const seq = () => [0.99, 0.5, 0.01][i++ % 3];
    const words = generateTextWords(total * 3, "ru", seq);
    const starts = PASSAGES_RU.map((p) => p.text.split(" ").slice(0, 4).join(" "));
    const text = words.join(" ");
    const order = starts
      .flatMap((s, k) =>
        [...text.matchAll(new RegExp(s.replace(/[()?.]/g, "\\$&"), "g"))].map((m) => [m.index, k]),
      )
      .sort((a, b) => a[0] - b[0])
      .map(([, k]) => k);
    for (let k = 1; k < order.length; k++) expect(order[k]).not.toBe(order[k - 1]);
  });

  it("builds a drill only from words with the weak letters", () => {
    const words = generateWeakWords(60, "ru", ["ф", "Щ"], sweep(60));
    expect(words).toHaveLength(60);
    for (const w of words) expect(w).toMatch(/[фщ]/);
    for (let i = 1; i < words.length; i++) expect(words[i]).not.toBe(words[i - 1]);
    expect(new Set(words).size).toBeGreaterThan(10);
    // every letter of both alphabets has enough words (ё counts as е)
    for (const c of "абвгдежзийклмнопрстуфхцчшщъыьэюя") {
      for (const w of generateWeakWords(20, "ru", [c], sweep(20))) expect(w).toContain(c);
    }
    for (const c of "abcdefghijklmnopqrstuvwxyz") {
      for (const w of generateWeakWords(20, "en", [c], sweep(20))) expect(w).toContain(c);
    }
    expect(generateWeakWords(4, "en", ["ф", "1"], () => 0)).toEqual(["the", "of", "the", "of"]);
  });

  it("measures words of its own passages", () => {
    expect(charsPerWord("ru")).toBeCloseTo(6.47, 1);
    expect(charsPerWord("en")).toBeCloseTo(5.46, 1);
  });
});

describe("typographic input", () => {
  it("accepts the quotes and dashes phones put in", () => {
    expect(isWordCorrect('"Да"', "«Да»")).toBe(true);
    expect(isWordCorrect("-", "—")).toBe(true);
    expect(isWordCorrect("don't", "don’t")).toBe(true);
    expect(isWordCorrect("-", "_")).toBe(false);
  });
});

describe("the end of an own text", () => {
  it("adds no space after the last word", () => {
    const r = computeStats(
      [
        { target: "привет", typed: "привет" },
        { target: "мир", typed: "мир", noSpace: true },
      ],
      6_000,
    );
    expect(r.cpm).toBe(100);
    expect(r.rawCpm).toBe(100);
    expect(r.correctWords).toBe(2);
  });

  it("a wrong word cut off by the timer has no space in the raw speed", () => {
    const r = computeStats([{ target: "the", typed: "tx", partial: true }], 60_000);
    expect(r.rawCpm).toBe(2);
  });
});

describe("letters and fingers", () => {
  it("counts hits and misses per expected letter, case and ё folded", () => {
    const stats = new Map();
    addLetterStats(stats, keystrokeEvents("Ёж", "", "Еш"));
    addLetterStats(stats, keystrokeEvents("ж", "", "жж"));
    addLetterStats(stats, [], "ж");
    expect(stats.get("е")).toEqual({ hits: 1, misses: 0 });
    expect(stats.get("ж")).toEqual({ hits: 1, misses: 2 });
    expect(stats.has("")).toBe(false);
  });

  it("lists weak letters by mistakes, then by share; punctuation is not a letter", () => {
    const stats = new Map([
      ["а", { hits: 8, misses: 2 }],
      ["б", { hits: 1, misses: 2 }],
      ["в", { hits: 1, misses: 3 }],
      [",", { hits: 0, misses: 9 }],
      ["г", { hits: 5, misses: 0 }],
    ]);
    expect(weakLetters(stats)).toEqual([
      { letter: "в", misses: 3, total: 4 },
      { letter: "б", misses: 2, total: 3 },
      { letter: "а", misses: 2, total: 10 },
    ]);
    expect(weakLetters(stats, 1)).toHaveLength(1);
  });

  it("knows the finger of every letter", () => {
    expect(fingerOf("ф")).toBe("lp");
    expect(fingerOf("Ё")).toBe(fingerOf("е"));
    expect(fingerOf("о")).toBe("ri");
    expect(fingerOf("ъ")).toBe("rp");
    expect(fingerOf("s")).toBe("lr");
    expect(fingerOf("P")).toBe("rp");
    expect(fingerOf(",")).toBeNull();
    expect(fingerOf("")).toBeNull();
    for (const c of "абвгдежзийклмнопрстуфхцчшщъыьэюяabcdefghijklmnopqrstuvwxyz") {
      expect(fingerOf(c), c).not.toBeNull();
    }
  });

  it("sums mistakes per finger", () => {
    const stats = new Map([
      ["ф", { hits: 1, misses: 1 }],
      ["й", { hits: 0, misses: 1 }],
      ["о", { hits: 9, misses: 1 }],
      ["л", { hits: 9, misses: 0 }],
    ]);
    expect(fingerErrors(stats)).toEqual([
      { finger: "lp", misses: 2, total: 3 },
      { finger: "ri", misses: 1, total: 10 },
    ]);
  });
});

describe("key strokes", () => {
  it("counts Shift for capitals and for the comma of the Russian layout", () => {
    expect(strokeCount("привет как дела", "ru")).toBe(15);
    expect(strokeCount("Привет, как дела?", "ru")).toBe(20);
    expect(strokeCount("a, b.", "en")).toBe(5);
    expect(strokeCount("а, б.", "ru")).toBe(6);
    expect(strokeCount("1+1=2", "ru")).toBe(6);
    expect(strokeCount("«а»", "ru")).toBe(5);
    expect(strokeCount("", "ru")).toBe(0);
  });

  it("holds Shift over a run of capitals", () => {
    expect(strokeCount("ВНИМАНИЕ!", "ru")).toBe(10);
    expect(strokeCount("МГУ и МГУ", "ru")).toBe(11);
  });
});

describe("speed over the run", () => {
  const typing = (perSecond: number, from: number, to: number) =>
    Array.from({ length: (to - from) * perSecond }, (_, i) => ({
      t: from * 1000 + (i * 1000) / perSecond,
      ok: true,
    }));

  it("cuts 15, 30, 60 and 600 seconds into 5, 6, 12 and 12 parts", () => {
    for (const [sec, parts] of [
      [15, 5],
      [30, 6],
      [60, 12],
      [600, 12],
      [2, 1],
    ]) {
      expect(speedSegments([], sec * 1000)).toHaveLength(parts);
    }
    expect(speedSegments([], 0)).toEqual([]);
  });

  it("gives the speed and the mistakes of each part", () => {
    const keys = [...typing(5, 0, 3), ...typing(2, 3, 9), { t: 7000, ok: false }];
    expect(speedSegments(keys, 9_000)).toEqual([
      { fromSec: 0, toSec: 3, cpm: 300, errors: 0 },
      { fromSec: 3, toSec: 6, cpm: 120, errors: 0 },
      { fromSec: 6, toSec: 9, cpm: 120, errors: 1 },
    ]);
    // a key on the very last millisecond is in the last part, one after it is dropped
    expect(speedSegments([{ t: 9_000, ok: true }], 9_000)[2].cpm).toBe(20);
    expect(speedSegments([{ t: 9_001, ok: true }], 9_000)[2].cpm).toBe(0);
  });

  it("evenness: 100 for a steady run, lower for a ragged one, null when too short", () => {
    const steady = speedSegments(typing(5, 0, 30), 30_000);
    expect(evenness(steady)).toBe(100);
    const ragged = steady.map((s, i) => ({ ...s, cpm: i % 2 ? 400 : 200 }));
    // mean 300, deviation 100 -> 100 - 33.3
    expect(evenness(ragged)).toBe(67);
    expect(evenness(steady.slice(0, 2))).toBeNull();
    expect(evenness(steady.map((s) => ({ ...s, cpm: 0 })))).toBeNull();
  });

  it("drift: last third against the first", () => {
    const seg = (cpm: number) => ({ fromSec: 0, toSec: 1, cpm, errors: 0 });
    expect(speedDrift([300, 300, 250, 250, 240, 240].map(seg))).toBe(-20);
    expect(speedDrift([200, 250, 300].map(seg))).toBe(50);
    expect(speedDrift([0, 250, 300].map(seg))).toBeNull();
    expect(speedDrift([300, 300].map(seg))).toBeNull();
  });
});

describe("rules of other tests", () => {
  it("scores one run four ways (hand-computed)", () => {
    const stats = computeStats(
      [
        { target: "the", typed: "thx" },
        { target: "quick", typed: "quick" },
        { target: "fox", typed: "fox" },
      ],
      30_000,
    );
    // text 4 + 6 + 4 = 14 chars in half a minute, one error left, two typos fixed
    expect(scoreByRules(stats, 16, 30_000)).toEqual([
      { rule: "net", cpm: 20, wpm: 4 },
      { rule: "errorsOff", cpm: 18, wpm: 4 },
      { rule: "gross", cpm: 28, wpm: 6 },
      { rule: "everyKey", cpm: 32, wpm: 6 },
    ]);
    expect(scoreByRules(stats, 16, 0)).toEqual([]);
  });

  it("never goes below zero", () => {
    const stats = computeStats([{ target: "the", typed: "xyz" }], 60_000);
    expect(scoreByRules(stats, 4, 60_000)[1]).toEqual({ rule: "errorsOff", cpm: 0, wpm: 0 });
  });

  it("counts a speed by hand: 300 characters, a minute, 4 errors", () => {
    expect(manualSpeed(300, 60, 4)).toMatchObject({ cpm: 300, wpm: 60, netCpm: 280, netWpm: 56 });
    expect(manualSpeed(300, 60, 4)?.accuracy).toBeCloseTo(98.67, 2);
    expect(manualSpeed(1500, 300)).toMatchObject({ cpm: 300, netCpm: 300, accuracy: 100 });
    for (const bad of [
      [0, 60, 0],
      [10, 0, 0],
      [10, 60, 11],
      [10, 60, -1],
      [Number.NaN, 60, 0],
    ] as const) {
      expect(manualSpeed(bad[0], bad[1], bad[2])).toBeNull();
    }
  });
});

describe("norms", () => {
  it("gives the study's percentiles and interpolates between them", () => {
    expect(typingPercentile(0)).toBe(0);
    expect(typingPercentile(Number.NaN)).toBe(0);
    expect(typingPercentile(40)).toBe(34.36);
    expect(typingPercentile(42.5)).toBeCloseTo((34.36 + 43.75) / 2, 5);
    expect(typingPercentile(60)).toBe(69.18);
    expect(typingPercentile(150)).toBe(100);
    expect(typingPercentile(900)).toBe(100);
    for (let w = 1; w <= 160; w++) {
      expect(typingPercentile(w)).toBeGreaterThanOrEqual(typingPercentile(w - 1));
    }
  });

  it("levels start at their own boundary", () => {
    expect([0, 25.9, 26, 34, 35, 63, 64, 78, 79, 102, 103].map(speedLevel)).toEqual([
      "slow",
      "slow",
      "below",
      "below",
      "average",
      "average",
      "above",
      "above",
      "fast",
      "fast",
      "top",
    ]);
  });

  it("keeps the mean of the data file (50.6466) apart from the paper's 51.56", () => {
    expect(NORM_MEAN_WPM.toFixed(1)).toBe("50.6");
    expect(NORM_MEAN_WPM.toFixed(2)).toBe("50.65");
    expect(NORM_PAPER_MEAN_WPM).toBe(51.56);
  });

  it("groups cover the participants", () => {
    const sum = (rows: readonly { people: number }[]) => rows.reduce((n, r) => n + r.people, 0);
    expect(sum(NORMS_BY_FINGERS)).toBeLessThanOrEqual(NORM_PARTICIPANTS + 1);
    expect(sum(NORMS_BY_AGE)).toBeLessThanOrEqual(NORM_PARTICIPANTS);
    expect(sum(NORMS_BY_AGE)).toBeGreaterThan(NORM_PARTICIPANTS * 0.98);
  });
});

describe("history", () => {
  const run = (cpm: number, over: Partial<TypingRun> = {}): TypingRun => ({
    at: 1,
    language: "ru",
    source: "words",
    duration: 60,
    cpm,
    wpm: Math.round(cpm / 5),
    accuracy: 97,
    ...over,
  });

  it("reads back what it wrote and drops junk", () => {
    const list = [run(300), run(200, { source: "text" })];
    expect(parseHistory(JSON.stringify(list))).toEqual(list);
    expect(parseHistory(null)).toEqual([]);
    expect(parseHistory("{oops")).toEqual([]);
    expect(parseHistory('{"a":1}')).toEqual([]);
    expect(
      parseHistory(
        JSON.stringify([null, 5, { ...run(1), cpm: "x" }, { ...run(1), source: "y" }, run(7)]),
      ),
    ).toEqual([run(7)]);
  });

  it("keeps the real time of an own text and drops a broken one", () => {
    const own = run(953, { source: "custom", duration: 30, seconds: 2.5 });
    expect(parseHistory(JSON.stringify([own]))).toEqual([own]);
    for (const seconds of ["2.5", -1, null]) {
      expect(parseHistory(JSON.stringify([{ ...own, seconds }]))).toEqual([]);
    }
  });

  it("tells an own text that ended before the timer", () => {
    const own = { source: "custom", duration: 30 } as const;
    expect(earlyFinish({ ...own, seconds: 2.5 })).toBe(2.5);
    expect(earlyFinish({ ...own, seconds: 30 })).toBeNull();
    expect(earlyFinish(own)).toBeNull();
    expect(earlyFinish({ source: "words", duration: 30, seconds: 2.5 })).toBeNull();
  });

  it("keeps records apart by language, content and length", () => {
    const list = [run(300), run(350), run(500, { duration: 30 }), run(400, { language: "en" })];
    expect(bestRun(list, runKey(run(0)))?.cpm).toBe(350);
    expect(bestRun(list, runKey(run(0, { duration: 30 })))?.cpm).toBe(500);
    expect(bestRun(list, runKey(run(0, { duration: 15 })))).toBeNull();
  });

  it("an own text or a drill sets no record", () => {
    const list = [run(900, { source: "custom" }), run(900, { source: "weak" })];
    expect(bestRun(list, runKey(list[0]))).toBeNull();
    expect(bestRun(list, runKey(list[1]))).toBeNull();
  });

  it("keeps the last runs and every record", () => {
    let list: TypingRun[] = [];
    list = addRun(list, run(999));
    list = addRun(list, run(111, { duration: 600 }));
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) list = addRun(list, run(100 + i));
    expect(list).toHaveLength(HISTORY_LIMIT + 2);
    expect(list[0].cpm).toBe(100 + HISTORY_LIMIT + 9);
    expect(bestRun(list, runKey(run(0)))?.cpm).toBe(999);
    expect(bestRun(list, runKey(run(0, { duration: 600 })))?.cpm).toBe(111);
  });
});
