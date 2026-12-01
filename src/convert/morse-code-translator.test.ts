import { describe, expect, it } from "vitest";
import {
  LATIN_TRAINER_LEVELS,
  SERVICE_SIGNALS,
  TRAINER_LEVELS,
  WORD_SEPARATOR,
  codeDistance,
  detectAlphabet,
  guessPunctuation,
  isPlausibleMorse,
  looksLikeMorse,
  morseSchedule,
  morseToText,
  morseToTimeline,
  nextTrainerChar,
  renderMorseWav,
  textToMorse,
  timelineDuration,
  trainerOptions,
  trainerSet,
} from "./morse-code-translator.js";

describe("textToMorse", () => {
  it("returns empty output for empty / whitespace input", () => {
    expect(textToMorse("")).toMatchObject({ output: "", unsupported: [] });
    expect(textToMorse("  \n\t ")).toMatchObject({ output: "", unsupported: [] });
  });

  it("encodes SOS and a two-word phrase per the ITU table", () => {
    expect(textToMorse("SOS").output).toBe("... --- ...");
    // H=...., E=., L=.-.., O=---; W=.--, R=.-., D=-..
    expect(textToMorse("hello world").output).toBe(".... . .-.. .-.. --- / .-- --- .-. .-.. -..");
    expect(WORD_SEPARATOR).toBe("/");
  });

  it("is case-insensitive and collapses runs of whitespace", () => {
    expect(textToMorse("  a \n\n  b  ").output).toBe(".- / -...");
  });

  it("encodes digits and punctuation", () => {
    expect(textToMorse("0 9").output).toBe("----- / ----.");
    expect(textToMorse("?").output).toBe("..--..");
    expect(textToMorse("@").output).toBe(".--.-.");
  });

  it("reports unsupported characters once and drops them", () => {
    const r = textToMorse("a#b# ~");
    expect(r.output).toBe(".- -...");
    expect(r.unsupported).toEqual(["#", "~"]);
  });

  it("encodes Cyrillic with the Russian alphabet", () => {
    // Ш=----, Ч=---., Я=.-.-
    expect(textToMorse("шчя", "cyrillic").output).toBe("---- ---. .-.-");
  });

  it("encodes Latin and Cyrillic together whatever the alphabet", () => {
    for (const alphabet of ["latin", "cyrillic"] as const) {
      const r = textToMorse("SOS сос", alphabet);
      expect(r.output).toBe("... --- ... / ... --- ...");
      expect(r.unsupported).toEqual([]);
    }
    expect(textToMorse("привет мир", "latin").output).toBe(".--. .-. .. .-- . - / -- .. .-.");
  });

  it("encodes Ё as Е (.)", () => {
    const r = textToMorse("ёж", "cyrillic");
    expect(r.output).toBe(". ...-");
    expect(r.unsupported).toEqual([]);
    expect(textToMorse("ЁЛКА").output).toBe(". .-.. -.- .-");
  });

  it("sends accented letters as their base letter, and É with its ITU code", () => {
    const r = textToMorse("café naïve über señor");
    // ITU-R M.1677-1: é ..-.. ; N=-. A=.- I=.. V=...- U=..- B=-... R=.-. S=... O=---
    expect(r.output).toBe(
      "-.-. .- ..-. ..-.. / -. .- .. ...- . / ..- -... . .-. / ... . -. --- .-.",
    );
    expect(r.unsupported).toEqual([]);
    expect(textToMorse("cafe\u0301").output).toBe("-.-. .- ..-. ..-..");
    expect(textToMorse("èêë").output).toBe(". . .");
  });

  it("spells out letters that do not decompose: ß ł ø æ œ", () => {
    expect(textToMorse("Łódź").output).toBe(".-.. --- -.. --..");
    expect(textToMorse("Straße").output).toBe(textToMorse("STRASSE").output);
    expect(textToMorse("æøœ").output).toBe(".- . --- --- .");
    expect(textToMorse("łøþ").unsupported).toEqual([]);
  });

  it("drops a stress mark but never turns a sign into another one", () => {
    const stressed = textToMorse("за\u0301мок", "cyrillic");
    expect(stressed.output).toBe("--.. .- -- --- -.-");
    expect(stressed.unsupported).toEqual([]);
    expect(textToMorse("a≠b").unsupported).toEqual(["≠"]);
    // Й and Ё are letters of their own, not И and Е with a mark dropped.
    expect(textToMorse("йё", "cyrillic").output).toBe(".--- .");
  });

  it("does not throw on emoji input", () => {
    const r = textToMorse("a👍");
    expect(r.output).toBe(".-");
    expect(r.unsupported).toEqual(["👍"]);
  });
});

describe("morseToText", () => {
  it("returns empty output for empty input", () => {
    expect(morseToText("")).toMatchObject({ output: "", unsupported: [] });
    expect(morseToText("   ")).toMatchObject({ output: "", unsupported: [] });
  });

  it("decodes with / and with 3+ spaces as word separators", () => {
    expect(morseToText("... --- ...").output).toBe("SOS");
    expect(morseToText(".... .. / - .... . .-. .").output).toBe("HI THERE");
    expect(morseToText(".... ..   -").output).toBe("HI T");
    expect(morseToText(".... ..//-").output).toBe("HI T");
  });

  it("reads a pipe as a word gap", () => {
    const code = ".... . .-.. .-.. --- | .-- --- .-. .-.. -..";
    expect(morseToText(code)).toMatchObject({ output: "HELLO WORLD", unsupported: [] });
    expect(morseToText(code, "cyrillic").output).toBe("ХЕЛЛО ВОРЛД");
    expect(morseToText("| .-|-... |").output).toBe("A B");
    expect(morseToTimeline(".|.", 60).filter((u) => !u.tone)).toEqual([{ tone: false, ms: 140 }]);
    expect(looksLikeMorse("... | ---")).toBe(true);
    expect(isPlausibleMorse("..|..")).toBe(true);
  });

  it("decodes the ITU code of É in Latin and Э in Cyrillic", () => {
    expect(morseToText("-.-. .- ..-. ..-..").output).toBe("CAFÉ");
    expect(morseToText("..-.. - ---", "cyrillic").output).toBe("ЭТО");
  });

  it("normalises unicode dashes, underscores, middots and asterisks", () => {
    expect(morseToText("··· ——— ···").output).toBe("SOS");
    expect(morseToText("*** ___ ***").output).toBe("SOS");
    expect(morseToText("−·").output).toBe("N");
  });

  it("marks unknown codes with ? and lists them", () => {
    const r = morseToText("....... .-");
    expect(r.output).toBe("?A");
    expect(r.unsupported).toEqual(["......."]);
    // Other run-together Morse is still not guessed at.
    expect(morseToText(".--..-...--.--").output).toBe("?");
  });

  it("decodes the same code differently per alphabet", () => {
    // .-.- has no Latin letter, is Я in Russian Morse; .-- is W / В
    expect(morseToText(".-- .-.-", "cyrillic").output).toBe("ВЯ");
    expect(morseToText(".--", "latin").output).toBe("W");
  });

  it("round-trips text through encode and decode", () => {
    const text = "THE QUICK BROWN FOX 123?";
    expect(morseToText(textToMorse(text).output).output).toBe(text);
    const ru = "ПРИВЕТ МИР";
    expect(morseToText(textToMorse(ru, "cyrillic").output, "cyrillic").output).toBe(ru);
  });
});

describe("morseToTimeline", () => {
  it("returns an empty timeline for empty input", () => {
    expect(morseToTimeline("")).toEqual([]);
  });

  it("uses PARIS timing: 1200/wpm ms per unit", () => {
    // 20 wpm -> 60 ms unit. ".-" = dot(1) gap(1) dash(3)
    expect(morseToTimeline(".-", 20)).toEqual([
      { tone: true, ms: 60 },
      { tone: false, ms: 60 },
      { tone: true, ms: 180 },
    ]);
  });

  it("inserts 3-unit letter gaps and 7-unit word gaps", () => {
    // ". . / ." at 12 wpm (100 ms): dot, gap3, dot, gap7, dot = 1+3+1+7+1 = 13 units
    const t = morseToTimeline(". . / .", 12);
    expect(t.map((u) => u.ms)).toEqual([100, 300, 100, 700, 100]);
    expect(timelineDuration(t)).toBe(1300);
  });

  it("measures PARIS as 50 units (the wpm definition) minus the trailing word gap", () => {
    const paris = textToMorse("PARIS").output;
    // PARIS is 50 units including a 7-unit trailing word gap -> 43 units of signal
    expect(timelineDuration(morseToTimeline(paris, 1))).toBe(43 * 1200);
  });

  it("clamps wpm below 1 to 1", () => {
    expect(morseToTimeline(".", 0)).toEqual([{ tone: true, ms: 1200 }]);
    expect(morseToTimeline(".", -5)).toEqual([{ tone: true, ms: 1200 }]);
  });

  it("ignores non-Morse symbols inside a letter", () => {
    expect(morseToTimeline(".x-", 60).map((u) => u.ms)).toEqual([20, 20, 60]);
  });

  it("timelineDuration of an empty timeline is 0", () => {
    expect(timelineDuration([])).toBe(0);
  });
});

describe("line breaks and detection helpers", () => {
  it("treats a line break between lines of Morse as a word gap", () => {
    expect(morseToText(".- -...\n-.-. -..").output).toBe("AB CD");
    expect(morseToText(".- -...\r\n  -.-. -..").output).toBe("AB CD");
    expect(morseToTimeline(".\n.", 60).filter((u) => !u.tone)[0].ms).toBe(140);
  });

  it("recognises pasted Morse but not ordinary text", () => {
    expect(looksLikeMorse("... --- ...")).toBe(true);
    expect(looksLikeMorse(".--. .-. .. .-- . - / -- .. .-.")).toBe(true);
    expect(looksLikeMorse("_ _ _")).toBe(true);
    expect(looksLikeMorse("··− ·−·")).toBe(true);
    expect(looksLikeMorse("SOS")).toBe(false);
    expect(looksLikeMorse("a.b")).toBe(false);
    expect(looksLikeMorse("-")).toBe(false);
    expect(looksLikeMorse("   ")).toBe(false);
  });

  it("only treats typed text as Morse once it plausibly is", () => {
    // An ellipsis or a dash starting a sentence must not flip the tool to decoding.
    expect(isPlausibleMorse("...")).toBe(false);
    expect(isPlausibleMorse("..")).toBe(false);
    expect(isPlausibleMorse("--")).toBe(false);
    expect(isPlausibleMorse("....")).toBe(false); // no letter gap yet
    expect(isPlausibleMorse("... Hello")).toBe(false);
    expect(isPlausibleMorse("— ..")).toBe(false); // three symbols
    expect(isPlausibleMorse("... -")).toBe(true);
    expect(isPlausibleMorse("... --- ...")).toBe(true);
    expect(isPlausibleMorse(".- / -...")).toBe(true);
    expect(isPlausibleMorse("._ _..")).toBe(true);
    expect(isPlausibleMorse("SOS")).toBe(false);
  });

  it("detects the alphabet of plain text", () => {
    expect(detectAlphabet("привет")).toBe("cyrillic");
    expect(detectAlphabet("hello 42")).toBe("latin");
    expect(detectAlphabet("SOS сос")).toBeNull();
    expect(detectAlphabet("42!")).toBeNull();
  });
});

describe("service signals", () => {
  it("reads SOS sent as one group, and names the other signals", () => {
    const sos = morseToText("...---...", "cyrillic");
    expect(sos.output).toBe("SOS");
    expect(sos.signals).toEqual(["...---..."]);
    expect(sos.unsupported).toEqual([]);
    expect(morseToText("-.-.- .-- / ...-.-").output).toBe("<KA>W <SK>");
    expect(morseToText("........", "latin").output).toBe("<HH>");
  });

  it("encodes a signal by name, and only known names", () => {
    expect(textToMorse("73 <SK>").output).toBe("--... ...-- / ...-.-");
    const unknown = textToMorse("<AB>");
    expect(unknown.output).toBe(".- -...");
    expect(unknown.unsupported).toEqual(["<", ">"]);
  });

  it("encodes every signal by the name the decoder gives it, SOS included", () => {
    const r = textToMorse("<SK> <SOS> <HH>");
    expect(r.output).toBe("...-.- / ...---... / ........");
    expect(r.unsupported).toEqual([]);
    expect(textToMorse("<сос>", "cyrillic").output).toBe("...---...");
    expect(textToMorse("SOS").output).toBe("... --- ...");
    for (const [code, name] of Object.entries(SERVICE_SIGNALS)) {
      expect(textToMorse(`<${name.replace(/[<>]/g, "")}>`).output).toBe(code);
    }
  });

  it("has no signal that is also a letter, digit or sign", () => {
    for (const code of Object.keys(SERVICE_SIGNALS)) {
      for (const alphabet of ["latin", "cyrillic", "ukrainian"] as const) {
        expect(morseToText(code, alphabet).signals, `${code} ${alphabet}`).toEqual([code]);
      }
    }
  });
});

describe("Russian punctuation", () => {
  // Russian table: . ...... , .-.-.- ! --..-- ( ) -.--.-
  it("encodes with the Russian signs when asked or when the text is Cyrillic", () => {
    expect(textToMorse("да, нет.", "cyrillic", "auto").output).toBe(
      "-.. .- .-.-.- / -. . - ......",
    );
    expect(textToMorse("ура!", "latin", "auto").punctuation).toBe("russian");
    expect(textToMorse("ура!", "latin", "russian").output).toBe("..- .-. .- --..--");
    expect(textToMorse("(а)", "cyrillic", "russian").output).toBe("-.--.- .- -.--.-");
    expect(textToMorse("а.", "cyrillic", "international").output).toBe(".- .-.-.-");
  });

  it("keeps international signs for Latin text and the international default", () => {
    expect(textToMorse("OK, go!", "cyrillic", "auto").output).toBe(
      "--- -.- --..-- / --. --- -.-.--",
    );
    expect(textToMorse("а.").output).toBe(".- .-.-.-");
    expect(textToMorse("12.", "latin", "auto").punctuation).toBe("international");
    expect(textToMorse("12.", "cyrillic", "auto").punctuation).toBe("russian");
  });

  it("reads the same code differently in the two systems", () => {
    expect(morseToText("-.. .- .-.-.-", "cyrillic", "russian").output).toBe("ДА,");
    expect(morseToText("-.. .- .-.-.-", "cyrillic", "international").output).toBe("ДА.");
    expect(morseToText("--..--", "cyrillic", "russian").output).toBe("!");
    expect(morseToText("-.--.- .- -.--.-", "cyrillic", "russian").output).toBe("(А)");
  });

  it("always reads six dots as a full stop in Cyrillic, never in Latin", () => {
    expect(morseToText(".- ......", "cyrillic").output).toBe("А.");
    expect(morseToText(".- ......", "latin").output).toBe("A?");
  });

  it("guesses the system from codes that only one of them has", () => {
    expect(guessPunctuation(["-..", ".-.-.-", "......"])).toBe("russian");
    expect(guessPunctuation(["-..", "-.-.--", "-"])).toBe("international");
    expect(guessPunctuation(["-..", ".-.-.-"])).toBe("international"); // no message ends in a comma
    expect(guessPunctuation(["-..", ".-.-.-", "-"])).toBe("russian");
    expect(guessPunctuation(["-..", "--..--"])).toBe("russian");
    expect(guessPunctuation([])).toBe("russian");
    expect(morseToText(".- .-.-.- -...", "latin", "auto").output).toBe("A.B");
  });

  it("round-trips Russian text with every differing sign", () => {
    const text = "ДА, НЕТ! (МОЖЕТ БЫТЬ) НЕ ЗНАЮ.";
    const code = textToMorse(text, "cyrillic", "auto").output;
    expect(morseToText(code, "cyrillic", "auto").output).toBe(text);
  });

  it("sends typographic quotes, dashes and the ellipsis as their plain twins", () => {
    expect(textToMorse("«а» — б", "cyrillic").output).toBe(".-..-. .- .-..-. / -....- / -...");
    expect(textToMorse("а…", "cyrillic", "russian").output).toBe(".- ...... ...... ......");
    expect(textToMorse("don’t").output).toBe(textToMorse("don't").output);
  });

  it("accepts й typed as и plus a combining breve", () => {
    expect(textToMorse("и\u0306").output).toBe(".---");
  });
});

describe("Ukrainian", () => {
  it("encodes Ukrainian letters and gives И its Ukrainian code", () => {
    expect(textToMorse("її").output).toBe(".---. .---.");
    expect(textToMorse("мир і").output).toBe("-- -.-- .-. / ..");
    expect(textToMorse("мир", "ukrainian").output).toBe("-- -.-- .-.");
    expect(textToMorse("мир", "cyrillic").output).toBe("-- .. .-.");
    expect(textToMorse("ґє").output).toBe("--. ..-..");
  });

  it("decodes with the Ukrainian table", () => {
    expect(morseToText("-- -.-- .-. / .. / .---. ..-..", "ukrainian").output).toBe("МИР І ЇЄ");
    expect(morseToText(".. -.--", "cyrillic").output).toBe("ИЫ");
    const text = "КИЇВ І ЄВРОПА";
    expect(morseToText(textToMorse(text).output, "ukrainian").output).toBe(text);
  });

  it("is detected from its own letters", () => {
    expect(detectAlphabet("привіт")).toBe("ukrainian");
    expect(detectAlphabet("привет")).toBe("cyrillic");
  });
});

describe("Farnsworth spacing and the letter schedule", () => {
  it("keeps characters at full speed and stretches only the gaps", () => {
    const t = morseToTimeline(". . / .-", 20, 10);
    expect(t.filter((u) => u.tone).map((u) => u.ms)).toEqual([60, 60, 60, 180]);
    const off = t.filter((u) => !u.tone).map((u) => u.ms);
    expect(off[0]).toBeGreaterThan(180); // letter gap
    expect(off[1] / off[0]).toBeCloseTo(7 / 3, 10); // word gap keeps the proportion
    expect(off[2]).toBe(60); // inside a letter: unchanged
  });

  it("makes PARIS with its word gap last one minute divided by the overall speed", () => {
    const paris = `${textToMorse("PARIS").output} / ${textToMorse("PARIS").output}`;
    for (const [c, s] of [
      [18, 5],
      [20, 10],
      [15, 15],
    ]) {
      const total = timelineDuration(morseToTimeline(paris, c, s));
      const one = timelineDuration(morseToTimeline(textToMorse("PARIS").output, c, s));
      expect(total - one).toBeCloseTo(60000 / s, 6);
    }
  });

  it("ignores a spacing speed above the character speed", () => {
    expect(morseToTimeline(". .", 12, 30)).toEqual(morseToTimeline(". .", 12));
  });

  it("lists each letter with its start and end on the same clock", () => {
    // ". - / ." at 12 wpm (100 ms): E 0-100, gap 300, T 400-700, gap 700, E 1400-1500
    expect(morseSchedule(". - / .", 12)).toEqual([
      { code: ".", startMs: 0, endMs: 100 },
      { code: "-", startMs: 400, endMs: 700 },
      { code: ".", startMs: 1400, endMs: 1500 },
    ]);
    expect(morseSchedule("")).toEqual([]);
  });
});

describe("renderMorseWav", () => {
  const read = (bytes: Uint8Array) => {
    const view = new DataView(bytes.buffer);
    const ascii = (at: number) => String.fromCharCode(...bytes.slice(at, at + 4));
    return {
      riff: ascii(0),
      wave: ascii(8),
      channels: view.getUint16(22, true),
      rate: view.getUint32(24, true),
      frames: view.getUint32(40, true) / 2,
      sample: (i: number) => view.getInt16(44 + i * 2, true),
    };
  };

  it("is a mono WAV as long as the signal plus 100 ms at each end", () => {
    const timeline = morseToTimeline("... --- ...", 15); // 27 units x 80 ms = 2160 ms
    const wav = read(renderMorseWav(timeline));
    expect([wav.riff, wav.wave, wav.channels, wav.rate]).toEqual(["RIFF", "WAVE", 1, 22050]);
    expect(wav.frames).toBe(Math.round(2.36 * 22050));
  });

  it("has sound in the tones, silence in the gaps, and the requested pitch", () => {
    // ". ." at 12 wpm, 8000 Hz: silence 0-800, tone 800-1600, gap 1600-4000, tone 4000-4800
    const wav = read(renderMorseWav(morseToTimeline(". .", 12), { toneHz: 800, sampleRate: 8000 }));
    const peak = (from: number, to: number) => {
      let max = 0;
      for (let i = from; i < to; i++) max = Math.max(max, Math.abs(wav.sample(i)));
      return max;
    };
    expect(peak(0, 800)).toBe(0);
    expect(peak(800, 1600)).toBeGreaterThan(15000);
    expect(peak(1600, 4000)).toBe(0);
    expect(peak(4000, 4800)).toBeGreaterThan(15000);
    let rising = 0;
    for (let i = 801; i < 1600; i++) if (wav.sample(i - 1) < 0 && wav.sample(i) >= 0) rising++;
    expect(rising).toBeGreaterThanOrEqual(78); // 100 ms of 800 Hz = 80 periods
    expect(rising).toBeLessThanOrEqual(81);
  });

  it("is an empty file for an empty timeline", () => {
    expect(renderMorseWav([]).length).toBe(44);
  });
});

describe("ear trainer", () => {
  const letters = "АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ";

  it("teaches every letter and digit exactly once", () => {
    const all = TRAINER_LEVELS.join("");
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort().join("")).toBe([...`${letters}0123456789`].sort().join(""));
  });

  it("builds cumulative sets and clamps the level", () => {
    expect(trainerSet(0)).toEqual([..."ЕТИМАН"]);
    expect(trainerSet(1).length).toBe(13);
    expect(trainerSet(99).length).toBe(42);
    expect(trainerSet(-1)).toEqual(trainerSet(0));
    expect(trainerSet(Number.NaN)).toEqual(trainerSet(0));
  });

  it("has a Latin set with the 26 letters and ten digits, each once", () => {
    const all = LATIN_TRAINER_LEVELS.join("");
    expect([...all].sort().join("")).toBe("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    expect(trainerSet(0, LATIN_TRAINER_LEVELS)).toEqual([..."ETIMAN"]);
    expect(trainerSet(99, LATIN_TRAINER_LEVELS).length).toBe(36);
    const options = trainerOptions("V", trainerSet(3, LATIN_TRAINER_LEVELS), 4, () => 0);
    for (const option of options) {
      expect(option).toMatch(/[A-Z]/);
      expect(codeDistance("...-", textToMorse(option).output)).toBeLessThanOrEqual(1);
    }
  });

  it("measures how close two codes are", () => {
    expect(codeDistance(".-", ".-")).toBe(0);
    expect(codeDistance("...-", "....")).toBe(1);
    expect(codeDistance(".", "-----")).toBe(5);
    expect(codeDistance("", "..")).toBe(2);
  });

  it("never repeats the last character and favours missed ones", () => {
    const set = trainerSet(0);
    for (let i = 0; i < 20; i++) {
      expect(nextTrainerChar(set, {}, "Е", () => i / 20)).not.toBe("Е");
    }
    // Pool Т И М А Н: И weighs 1 + 2*3 = 7 of 11, i.e. rolls from 1/11 to 8/11.
    expect(nextTrainerChar(set, { И: 3 }, "Е", () => 0.05)).toBe("Т");
    expect(nextTrainerChar(set, { И: 3 }, "Е", () => 0.1)).toBe("И");
    expect(nextTrainerChar(set, { И: 3 }, "Е", () => 0.7)).toBe("И");
    expect(nextTrainerChar(set, { И: 3 }, "Е", () => 0.75)).toBe("М");
    expect(nextTrainerChar(["Е"], {}, "Е")).toBe("Е");
    expect(nextTrainerChar([])).toBe("");
  });

  it("offers the answer once among its closest-sounding neighbours", () => {
    const set = trainerSet(4);
    for (const answer of set) {
      const options = trainerOptions(answer, set, 4);
      expect(options.length).toBe(4);
      expect(new Set(options).size).toBe(4);
      expect(options).toContain(answer);
    }
    // Ж ...- : one edit away are У ..- , Х .... , С ... , Ф ..-. (two away) and so on.
    const near = trainerOptions("Ж", set, 4, () => 0);
    for (const option of near) {
      const code = textToMorse(option).output;
      expect(codeDistance("...-", code)).toBeLessThanOrEqual(1);
    }
  });
});
