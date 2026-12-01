import { describe, expect, it } from "vitest";
import {
  DEFAULT_SLIDE_SECONDS,
  VOICE_TEST,
  WINDOWS_VOICES,
  checkLimit,
  clockOf,
  markedScript,
  measuredVoice,
  minuteMarks,
  parseLength,
  parseScript,
  readCue,
  rehearsalLines,
  scriptSections,
  scriptTiming,
  speechTime,
  speedShare,
  voiceFactor,
  voicePace,
  voiceSeconds,
  wordsForTarget,
} from "./words-to-minutes-calculator.js";

const words = (n: number, word = "word") => Array(n).fill(word).join(" ");
const at140 = { wpm: 140 };

describe("parseScript: what is said", () => {
  it("counts plain text as the calculator always did", () => {
    const p = parseScript("Dear friends, thank you all — for coming today. 👋");
    expect(p.words).toBe(8);
    expect(p.writtenWords).toBe(8);
    expect(p.cues).toEqual([]);
  });

  it("is empty for empty text", () => {
    const p = parseScript("");
    expect([p.words, p.tokens.length, p.skipped.length]).toEqual([0, 0, 0]);
  });

  it("leaves [directions] out and keeps their word count", () => {
    const p = parseScript("Good [walk to the window] evening {smile} all.");
    expect(p.words).toBe(3);
    expect(p.skippedWords.direction).toBe(5);
    expect(parseScript("Good [walk on] evening", { skipBrackets: false }).words).toBe(4);
  });

  it("keeps (parentheses) unless asked, but (pause) is always a cue", () => {
    expect(parseScript("We won (again) today").words).toBe(4);
    expect(parseScript("We won (again) today", { skipParentheses: true }).words).toBe(3);
    const p = parseScript("We won (pause) today");
    expect(p.words).toBe(3);
    expect(p.cues.map((c) => c.kind)).toEqual(["pause"]);
  });

  it("leaves speaker labels out: capitals, roles and names that repeat", () => {
    const p = parseScript("ANNA: Good evening.\nSpeaker 1: Hello there.\nAnna: One.\nAnna: Two.");
    expect(p.words).toBe(6);
    expect(p.speakers.map((s) => [s.name, s.words])).toEqual([
      ["ANNA", 2],
      ["Speaker 1", 2],
      ["Anna", 2],
    ]);
  });

  it("does not take a sentence with a colon for a label", () => {
    expect(parseScript("Remember: we have ten minutes.").words).toBe(5);
    expect(parseScript("There are three things we need: time and money.").words).toBe(9);
    expect(parseScript("At 10:30 we start").speakers).toEqual([]);
  });

  it("reads a label with a note in parentheses", () => {
    expect(parseScript("ANNA (V.O.): Good evening.").words).toBe(2);
  });

  it("takes # headings as titles that are not said", () => {
    const p = parseScript("# The opening\nGood evening.");
    expect(p.words).toBe(2);
    expect(p.skippedWords.heading).toBe(2);
    expect(p.headings).toEqual([{ at: 0, title: "The opening" }]);
  });

  it("strips subtitle numbers, times and tags and reports the run time", () => {
    const srt =
      "1\n00:00:01,000 --> 00:00:03,500\n<i>Good evening.</i>\n\n2\n00:00:04,000 --> 00:01:01,000\nIt is 2026.\n";
    const p = parseScript(srt);
    expect(p.writtenWords).toBe(5);
    expect(p.words).toBe(7);
    expect(p.subtitleSeconds).toBe(60);
    const vtt = "WEBVTT\n\n00:01.000 --> 00:31.000\nHello there";
    expect(parseScript(vtt).words).toBe(2);
    expect(parseScript(vtt).subtitleSeconds).toBe(30);
  });

  it("leaves a plain text with a lone number line alone", () => {
    expect(parseScript("7\nwonders").words).toBe(2);
  });

  it("keeps token offsets in the original text, skipped parts included", () => {
    const text = "ANNA: Good [pause] evening, all.";
    const p = parseScript(text);
    for (const t of p.tokens) expect(text.slice(t.start, t.end)).toBe(t.raw);
    expect(p.tokens.map((t) => t.raw)).toEqual(["Good", "evening,", "all."]);
  });

  it("joins a figure with its scale into one token", () => {
    const p = parseScript("It cost $48.6 million.");
    expect(p.tokens.map((t) => t.raw)).toEqual(["It", "cost", "$48.6 million."]);
    expect(p.writtenWords).toBe(4);
    expect(p.words).toBe(8);
    expect(parseScript("It cost $48.6 million.", { sayNumbers: false }).words).toBe(4);
  });

  it("handles Windows line ends", () => {
    const p = parseScript("ANNA: One two.\r\nBEN: Three.\r\n");
    expect(p.words).toBe(3);
    expect(p.speakers.map((s) => s.name)).toEqual(["ANNA", "BEN"]);
  });

  it("reads a text of 400,000 words without a quadratic step", () => {
    const run = (n: number) => {
      const text = words(n, "time [pause] 2026 and");
      const t0 = performance.now();
      expect(parseScript(text).cues).toHaveLength(n);
      return performance.now() - t0;
    };
    run(5000);
    const small = Math.min(run(10000), run(10000));
    expect(run(100000)).toBeLessThan(small * 60 + 500);
  }, 60000);
});

describe("cues", () => {
  it("tells pauses, slides and reactions apart", () => {
    expect(readCue("pause")).toEqual({ kind: "pause", seconds: undefined });
    expect(readCue("pause 3s")).toEqual({ kind: "pause", seconds: 3 });
    expect(readCue("long pause, 1.5 seconds")).toEqual({ kind: "pause", seconds: 1.5 });
    expect(readCue("Beat")).toEqual({ kind: "pause", seconds: 1 });
    expect(readCue("10 sec")).toEqual({ kind: "pause", seconds: 10 });
    expect(readCue("2 min")).toEqual({ kind: "pause", seconds: 120 });
    expect(readCue("next slide")).toEqual({ kind: "slide", seconds: undefined });
    expect(readCue("slide 3")).toEqual({ kind: "slide", seconds: undefined });
    expect(readCue("slide 8s")).toEqual({ kind: "slide", seconds: 8 });
    expect(readCue("laughter")).toEqual({ kind: "reaction", seconds: undefined });
    expect(readCue("walk to the window")).toBeNull();
    expect(readCue("2026")).toBeNull();
  });

  it("adds them, slides and spare time to the speech", () => {
    const p = parseScript(`[pause] ${words(140)} [slide] [beat] [pause 4s]`);
    const t = scriptTiming(p.words, p.cues, {
      wpm: 140,
      slides: 2,
      slideSeconds: 10,
      bufferPercent: 10,
    });
    expect(t.speechSeconds).toBe(60);
    expect(t.pauseSeconds).toBe(2 + 1 + 4);
    expect(t.slideSeconds).toBe(30);
    expect(t.totalSeconds).toBeCloseTo(97 * 1.1, 9);
  });

  it("falls back on broken settings", () => {
    const p = parseScript("[slide] one");
    const t = scriptTiming(p.words, p.cues, {
      wpm: 60,
      slideSeconds: Number.NaN,
      slides: -3,
      bufferPercent: -10,
    });
    expect(t.totalSeconds).toBe(1 + DEFAULT_SLIDE_SECONDS);
  });
});

describe("the other way round", () => {
  it("takes slides and spare time out of the slot", () => {
    expect(wordsForTarget(300, at140)).toBe(700);
    expect(wordsForTarget(600, { wpm: 140, slides: 8, slideSeconds: 5 })).toBe(1307);
    expect(wordsForTarget(330, { wpm: 140, bufferPercent: 10 })).toBe(700);
    expect(wordsForTarget(30, { wpm: 140, slides: 10 })).toBe(0);
  });
});

describe("checkLimit", () => {
  it("says how many words to cut and what pace would do", () => {
    const c = checkLimit(1000, [], at140, 300);
    expect(Math.round(c.overSeconds)).toBe(129);
    expect(c.words).toBe(300);
    expect(c.wpmNeeded).toBe(200);
  });

  it("after the cut the script fits, and one word more does not", () => {
    for (const limit of [60, 95, 180, 301]) {
      const options = { wpm: 133, slides: 2, bufferPercent: 10 };
      const c = checkLimit(1000, [], options, limit);
      const left = 1000 - c.words;
      expect(scriptTiming(left, [], options).totalSeconds).toBeLessThanOrEqual(limit + 1e-6);
      expect(scriptTiming(left + 1, [], options).totalSeconds).toBeGreaterThan(limit);
      const fast = { ...options, wpm: c.wpmNeeded ?? 0 };
      expect(scriptTiming(1000, [], fast).totalSeconds).toBeLessThanOrEqual(limit + 1e-6);
    }
  });

  it("shows room when it fits and no pace when the pauses alone do not", () => {
    expect(checkLimit(600, [], at140, 300).words).toBe(-100);
    const { cues } = parseScript("[pause 2 min] hello");
    expect(checkLimit(1, cues, at140, 60).wpmNeeded).toBeNull();
  });
});

describe("sections", () => {
  it("uses headings when there are any", () => {
    const p = parseScript(`Hello all.\n# One\n${words(70)}\n\n# Two\n${words(140)} [pause 5s]`);
    const s = scriptSections(p, at140);
    expect(s.map((x) => [x.title, x.words])).toEqual([
      ["Hello all.", 2],
      ["One", 70],
      ["Two", 140],
    ]);
    expect(s[2].start).toBeCloseTo((72 / 140) * 60, 9);
    expect(s[2].seconds).toBeCloseTo(65, 9);
  });

  it("uses paragraphs, then lines, with the opening words as titles", () => {
    const p = parseScript("One two three four five six seven, eight.\n\nNine ten.");
    expect(scriptSections(p, at140).map((x) => x.title)).toEqual([
      "One two three four five six seven…",
      "Nine ten.",
    ]);
    expect(scriptSections(parseScript("One.\nTwo.\nThree."), at140)).toHaveLength(3);
  });

  it("adds up to the total with slides and spare time spread in", () => {
    const p = parseScript(`${words(100)}\n\n${words(50)} [pause]`);
    const options = { wpm: 140, slides: 3, bufferPercent: 15 };
    const sum = scriptSections(p, options).reduce((a, s) => a + s.seconds, 0);
    expect(sum).toBeCloseTo(scriptTiming(p.words, p.cues, options).totalSeconds, 6);
  });
});

describe("time marks", () => {
  it("stand before the word each minute falls on", () => {
    const p = parseScript(words(300));
    const marks = minuteMarks(p, at140, 60);
    expect(marks.map((m) => m.at)).toEqual([60, 120]);
    expect(marks[0].index).toBe(140 * 5);
    const text = markedScript(p, at140, 60);
    expect(text.match(/⟨\d:\d\d⟩/g)).toEqual(["⟨1:00⟩", "⟨2:00⟩"]);
    expect(text.replace(/⟨\d:\d\d⟩ /g, "")).toBe(words(300));
  });

  it("keep the directions of the original text and count long pauses", () => {
    const p = parseScript(`Hello. [pause 150s] ${words(10)}`);
    const text = markedScript(p, at140, 60);
    expect(text.startsWith("Hello. ⟨1:00⟩ ⟨2:00⟩ [pause 150s]")).toBe(true);
  });

  it("ignore an interval of zero", () => {
    expect(minuteMarks(parseScript(words(500)), at140, 0)).toEqual([]);
  });
});

describe("rehearsalLines", () => {
  it("is one line per sentence and per cue, in time", () => {
    const p = parseScript("Good evening. [pause 3s] Thank you all.\n\nNext.");
    const lines = rehearsalLines(p, { wpm: 60 });
    expect(lines.map((l) => [l.text, l.cue, l.start, l.opens])).toEqual([
      ["Good evening.", false, 0, true],
      ["[pause 3s]", true, 2, false],
      ["Thank you all.", false, 5, false],
      ["Next.", false, 8, true],
    ]);
  });

  it("breaks a paragraph without a full stop at the new line", () => {
    const lines = rehearsalLines(parseScript("One two\nthree"), at140);
    expect(lines.map((l) => l.text)).toEqual(["One two", "three"]);
  });
});

describe("parseLength", () => {
  it("reads the ways people type a length", () => {
    expect(parseLength("5")).toBe(300);
    expect(parseLength("5:30")).toBe(330);
    expect(parseLength("1:02:03")).toBe(3723);
    expect(parseLength("90s")).toBe(90);
    expect(parseLength("2.5 min")).toBe(150);
    expect(parseLength("2,5")).toBe(150);
    expect(parseLength("1 h")).toBe(3600);
    for (const bad of ["", "abc", "5:", "-3", "5 parsecs"]) expect(parseLength(bad)).toBeNaN();
  });
});

describe("clocks", () => {
  it("round to the second", () => {
    expect(clockOf(428.6)).toBe("7:09");
    expect(clockOf(3600)).toBe("1:00:00");
    expect(clockOf(-4)).toBe("0:00");
    expect(speechTime(428.57, 140)).toMatchObject({ clock: "7:09", minutes: 7, seconds: 9 });
    expect(speechTime(0.2, 140).totalSeconds).toBe(1);
    expect(speechTime(0, 140).totalSeconds).toBe(0);
  });
});

describe("voices", () => {
  it("take longer over figures than over the same number of plain words", () => {
    const plain = parseScript(`${words(8, "time")}.`);
    const figures = parseScript("Sales rose 12.4% to $48.6 million in 2026.");
    for (const v of WINDOWS_VOICES) {
      expect(voiceSeconds(figures, v)).toBeGreaterThan(voiceSeconds(plain, v) * 1.5);
    }
  });

  it("scale with the speed setting", () => {
    const p = parseScript(VOICE_TEST);
    const [v] = WINDOWS_VOICES;
    expect(voiceSeconds(p, v, 2)).toBeCloseTo(voiceSeconds(p, v) / 2, 9);
    expect(voiceSeconds(p, v, 0)).toBe(voiceSeconds(p, v));
    expect(voiceSeconds(p, v, 2, "chromium")).toBeCloseTo(voiceSeconds(p, v) * 0.722, 9);
    expect(voicePace(300, v, 0.5, "chromium")).toBeCloseTo(voicePace(300, v) * 1.386, 9);
    expect(voicePace(v.wpm, v, 1)).toBeCloseTo(60, 9);
    expect(voicePace(0, v)).toBe(0);
  });

  it("know that a browser does not scale time as the setting says", () => {
    expect(speedShare(2)).toBe(0.5);
    expect(speedShare(2, "chromium")).toBe(0.722);
    expect(speedShare(1.25, "chromium")).toBe(1);
    expect(speedShare(1, "chromium")).toBe(1);
    // a setting that was not measured falls back to the sum
    expect(speedShare(4, "chromium")).toBe(0.25);
    expect(speedShare(Number.NaN)).toBe(1);
  });

  it("turn a measured passage into a voice that reads it in exactly that time", () => {
    const p = parseScript(VOICE_TEST);
    const voice = measuredVoice("Mine", voiceFactor(20));
    expect(voiceSeconds(p, voice)).toBeCloseTo(20, 9);
  });
});
