import { describe, expect, it } from "vitest";
import {
  BASE_WPM,
  PIPER_ENGINE_FILES,
  PIPER_MAX_CHARS,
  PIPER_REVISION,
  PIPER_VOICES,
  type PiperConfig,
  type VoiceLike,
  analyzeSpeech,
  audioFileName,
  chunkText,
  clampPitch,
  clampRate,
  clampVolume,
  dominantScript,
  encodeWav,
  endedWithoutSpeaking,
  formatClock,
  joinAudio,
  matchesPin,
  megabytes,
  pickDefaultVoice,
  pickPiperVoice,
  piperDownloadSizes,
  piperScales,
  piperSentenceIds,
  piperTextIssue,
  piperVoiceUrls,
  sha256Hex,
  sortVoices,
  splitSentences,
  voiceFitsScript,
  voiceFitsText,
  voiceLabel,
} from "./text-to-speech.js";

// speechSynthesis and the ONNX model are browser-bound (mount and worker); these are the pure
// helpers around them.

describe("analyzeSpeech", () => {
  it("returns zeroes for blank text", () => {
    expect(analyzeSpeech("   ")).toEqual({ words: 0, characters: 0, estimatedSeconds: 0 });
  });

  it("estimates duration at 150 wpm scaled by rate", () => {
    const words300 = Array(300).fill("word").join(" ");
    // 300 words / 150 wpm = 2 min = 120 s; at rate 2 -> 60 s; rate 0.5 -> 240 s
    expect(analyzeSpeech(words300).estimatedSeconds).toBe(120);
    expect(analyzeSpeech(words300, 2).estimatedSeconds).toBe(60);
    expect(analyzeSpeech(words300, 0.5).estimatedSeconds).toBe(240);
    // 3 words -> 1.2 s -> 1
    expect(analyzeSpeech("one two three")).toEqual({
      words: 3,
      characters: 13,
      estimatedSeconds: 1,
    });
    expect(BASE_WPM).toBe(150);
  });

  it("falls back to rate 1 for invalid rates and counts untrimmed characters", () => {
    expect(analyzeSpeech(" a b ", 0)).toEqual({ words: 2, characters: 5, estimatedSeconds: 1 });
    expect(analyzeSpeech("a b", Number.NaN).estimatedSeconds).toBe(1);
  });

  it("does not count punctuation as words", () => {
    expect(analyzeSpeech("Hello — world !").words).toBe(2);
  });

  // N8: Chinese has no spaces; it was 1 word and 0:00.
  it("estimates Chinese, Japanese and Korean by characters", () => {
    const zh = "你好世界，这是一个测试。今天天气很好。"; // 16 Han characters
    const s = analyzeSpeech(zh);
    expect(s.words).toBeGreaterThan(1);
    // 16 characters at 250 per minute = 3.84 s
    expect(s.estimatedSeconds).toBe(4);
    expect(analyzeSpeech("一".repeat(500)).estimatedSeconds).toBe(120);
  });
});

describe("splitSentences", () => {
  it("keeps every character", () => {
    const t = "One. Two!  Three?\nFour… Five";
    expect(splitSentences(t).join("")).toBe(t);
    expect(splitSentences(t).map((s) => s.trim())).toEqual([
      "One.",
      "Two!",
      "Three?",
      "Four…",
      "Five",
    ]);
  });

  // M4: every one of these was cut in the middle.
  it.each([
    "The value of pi is roughly 3.14159 and e is 2.71828 in every textbook.",
    "Meet Dr. Smith at 5 p.m. on Jan. 5 at the U.S. embassy please.",
    "Visit belun.app/utility/text-to-speech or www.example.com for the docs today.",
    "Version 2.0.1 costs $19.99 which is 0.5% more than v1.9.9 did.",
    "J. K. Rowling wrote it, e.g. the first book, i.e. the one with the stone.",
    "Mr. and Mrs. Brown live at 12 Baker St. London.",
  ])("does not split %s", (t) => {
    expect(splitSentences(t)).toEqual([t]);
  });

  // M2: the Russian patterns.
  it.each([
    "Он живёт в г. Москва на ул. Ленина, д. 5, кв. 12.",
    "Это стоит 3.5 млн руб. в год, т. е. немало.",
    "А. С. Пушкин родился в 1799 г. в Москве.",
    "Население — 146 млн. Человек много, т.е. очень.",
  ])("does not split the Russian %s", (t) => {
    // "г.", "ул.", "млн." and "т. е." are abbreviations: no cut, even before a capital letter
    expect(splitSentences(t)).toEqual([t]);
  });

  it("splits real sentence ends, including before digits and quotes", () => {
    expect(
      splitSentences("It works. 42 people agree! «Да», — сказал он.").map((s) => s.trim()),
    ).toEqual(["It works.", "42 people agree!", "«Да», — сказал он."]);
    expect(splitSentences("He said (fine.) Then left.").map((s) => s.trim())).toEqual([
      "He said (fine.)",
      "Then left.",
    ]);
  });

  it("does not split before a lower-case word", () => {
    const t = "Привет! — сказал он. Пока.";
    expect(splitSentences(t).map((s) => s.trim())).toEqual(["Привет! — сказал он.", "Пока."]);
  });

  it("returns [] for an empty string", () => {
    expect(splitSentences("")).toEqual([]);
  });

  // Regression: the look-back for abbreviations scanned the whole text before every
  // full stop, so 100,000 characters of Russian took 10-20 s on the main thread.
  it("splits a book-length text in linear time", () => {
    const ru =
      "В г. Москва на ул. Ленина, т. е. в центре, живут 3.5 млн человек. Это проверка! А. С. Пушкин писал стихи? Да. ";
    const text = ru.repeat(Math.ceil(100_000 / ru.length)).slice(0, 100_000);
    const t0 = performance.now();
    const parts = splitSentences(text);
    const chunks = chunkText(text, 200);
    const ms = performance.now() - t0;
    expect(parts.join("")).toBe(text);
    expect(chunks.length).toBeGreaterThan(400);
    expect(ms).toBeLessThan(500);
  });
});

describe("chunkText", () => {
  // Regression: a sentence over the limit with no comma was cut between "Dr." and the name.
  it("does not leave an abbreviation at the end of a cut inside a long sentence", () => {
    for (let pad = 0; pad < 30; pad++) {
      const head = `${"a".repeat(pad)} ${"word ".repeat(36).trim()}`;
      const text = `${head} Dr. Smith said the meeting moves to the end of the week and nobody objects to it now`;
      for (const c of chunkText(text, 200)) {
        expect(c).not.toMatch(/\bDr\.$/);
        expect(c.length).toBeLessThanOrEqual(200);
      }
    }
    const ru = `${"слово ".repeat(40).trim()} г. Москва и дальше по тексту без запятых совсем`;
    for (const c of chunkText(ru, 200)) expect(c).not.toMatch(/\sг\.$/u);
  });

  it("returns [] for blank text", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText(" \n ")).toEqual([]);
  });

  it("packs whole sentences up to the limit", () => {
    expect(chunkText("Hello world. This is a test. Another sentence here.", 30)).toEqual([
      "Hello world. This is a test.",
      "Another sentence here.",
    ]);
  });

  it("splits an over-long sentence on word boundaries", () => {
    const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa";
    const chunks = chunkText(text, 20);
    expect(chunks.join(" ")).toBe(text);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(20);
  });

  it("cuts an over-long sentence at a comma before cutting between words", () => {
    expect(chunkText("First part of it, second part of the same sentence.", 35)).toEqual([
      "First part of it,",
      "second part of the same sentence.",
    ]);
    // "10:30" and "3,14" have no space after the mark: never a cut point
    const t = "Начало в 10:30, а число пи 3,14 знают все школьники нашего города.";
    for (const c of chunkText(t, 25)) {
      expect(c).not.toMatch(/^30|^14|10:$|3,$/);
    }
  });

  it("enforces a minimum limit of 20 characters", () => {
    expect(chunkText("One two three four five six.", 5)).toEqual([
      "One two three four",
      "five six.",
    ]);
  });

  it("never exceeds the limit (except for a single over-long word) and loses no words", () => {
    const text =
      "Это первое предложение! А это второе? Третье предложение заметно длиннее остальных, чтобы проверить разбиение. Конец.";
    const chunks = chunkText(text, 40);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(40);
    expect(chunks.join(" ").split(/\s+/)).toEqual(text.split(/\s+/));
    // a single word longer than the limit is kept whole rather than cut mid-word
    expect(chunkText("x".repeat(50), 20)).toEqual(["x".repeat(50)]);
  });

  it("respects line breaks as boundaries", () => {
    expect(chunkText("Line one\nLine two", 20)).toEqual(["Line one\nLine two"]);
    expect(chunkText("First line here\nSecond line here", 20)).toEqual([
      "First line here",
      "Second line here",
    ]);
  });

  // M4: the reviewer's probes at the 200-character limit, padded so a boundary lands on them.
  it("never ends a chunk inside a number, an abbreviation or a domain", () => {
    const probes = [
      "The value of pi is roughly 3.14159 and e is 2.71828 in every textbook.",
      "Meet Dr. Smith at 5 p.m. on Jan. 5 at the U.S. embassy please.",
      "Visit belun.app/utility/text-to-speech or www.example.com for the docs today.",
      "Version 2.0.1 costs $19.99 which is 0.5% more than v1.9.9 did.",
      "Он живёт в г. Москва на ул. Ленина, это 3.5 млн руб., т. е. немало.",
    ];
    for (const probe of probes) {
      for (let pad = 100; pad <= 190; pad += 3) {
        const text = `${"a ".repeat(pad / 2).trim()}. ${probe}`;
        const chunks = chunkText(text, 200);
        expect(chunks.join(" ")).toBe(text);
        const bad = chunks.slice(0, -1).filter((c) => /(\d\.|Dr\.|belun\.|г\.|ул\.)$/.test(c));
        expect(bad).toEqual([]);
        expect(chunks.at(-1)?.endsWith(probe)).toBe(true);
      }
    }
  });
});

describe("formatClock", () => {
  it("formats m:ss and rounds", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(75)).toBe("1:15");
    expect(formatClock(59.6)).toBe("1:00");
    expect(formatClock(3600)).toBe("60:00");
    expect(formatClock(-5)).toBe("0:00");
    expect(formatClock(Number.NaN)).toBe("0:00");
  });
});

describe("scripts", () => {
  it("finds the main script of a text", () => {
    expect(dominantScript("Привет, world")).toBe("Cyrillic");
    expect(dominantScript("Hello, мир")).toBe("Latin");
    expect(dominantScript("你好世界")).toBe("Han");
    expect(dominantScript("123, 456!")).toBeNull();
  });

  // M1, N5: a Russian text with an English voice "finished" silently.
  it("tells when a voice cannot read the text", () => {
    expect(voiceFitsText("en-GB", "Привет! Это проверка.")).toBe(false);
    expect(voiceFitsText("ru-RU", "Привет! Это проверка.")).toBe(true);
    expect(voiceFitsText("en-US", "Hello there")).toBe(true);
    expect(voiceFitsText("ja-JP", "東京へ行きます")).toBe(true);
    expect(voiceFitsText("en-US", "12345")).toBe(true);
    // a language the tool does not know is given the benefit of the doubt
    expect(voiceFitsText("xx-YY", "Привет")).toBe(true);
  });

  it("checks a voice against a script found once", () => {
    expect(voiceFitsScript("en-GB", "Cyrillic")).toBe(false);
    expect(voiceFitsScript("ru-RU", "Cyrillic")).toBe(true);
    expect(voiceFitsScript("en-GB", null)).toBe(true);
    expect(voiceFitsScript("xx-YY", "Han")).toBe(true);
  });

  it("judges an utterance that ended at once as not spoken", () => {
    expect(endedWithoutSpeaking(75, 0)).toBe(true);
    expect(endedWithoutSpeaking(75, 90)).toBe(true);
    expect(endedWithoutSpeaking(3, 0)).toBe(false);
    // ordinary speech: 75 letters take about 5 s at speed 1
    expect(endedWithoutSpeaking(75, 5000)).toBe(false);
  });

  // Regression: on a busy laptop an English voice "read" a 62-letter
  // Russian sentence in 0.3-0.9 s; a fixed 150 ms cap took that for speech and said "Готово."
  it("judges by the speech length, not a fixed cap", () => {
    const letters =
      "Привет! Это проверка синтеза речи на русском языке. Сегодня второе декабря.".match(
        /\p{L}/gu,
      )?.length;
    expect(letters).toBe(62);
    expect(endedWithoutSpeaking(62, 300)).toBe(true);
    expect(endedWithoutSpeaking(62, 900)).toBe(true);
    expect(endedWithoutSpeaking(62, 1900)).toBe(true);
    expect(endedWithoutSpeaking(62, 2200)).toBe(false);
    // at speed 2 the floor halves, at 0.5 it doubles
    expect(endedWithoutSpeaking(62, 900, 2)).toBe(true);
    expect(endedWithoutSpeaking(62, 1200, 2)).toBe(false);
    expect(endedWithoutSpeaking(62, 3000, 0.5)).toBe(true);
    expect(endedWithoutSpeaking(62, 9000, 0.5)).toBe(false);
  });
});

describe("voices", () => {
  const voices: VoiceLike[] = [
    { name: "Zira", lang: "en-US", localService: true },
    { name: "Google русский", lang: "ru-RU", localService: false },
    { name: "Google US English", lang: "en-US", localService: false, default: true },
    { name: "Irina", lang: "ru-RU", localService: true },
    { name: "Anna", lang: "de-DE", localService: true },
  ];

  it("sorts default first, then offline voices, then by language and name", () => {
    expect(sortVoices(voices).map((v) => v.name)).toEqual([
      "Google US English",
      "Anna",
      "Zira",
      "Irina",
      "Google русский",
    ]);
    // does not mutate the input
    expect(voices[0].name).toBe("Zira");
  });

  it("sorts names in the given locale", () => {
    const local: VoiceLike[] = [
      { name: "Zoe", lang: "sv-SE", localService: true },
      { name: "Äda", lang: "sv-SE", localService: true },
      { name: "Anna", lang: "sv-SE", localService: true },
    ];
    expect(sortVoices(local, "sv").map((v) => v.name)).toEqual(["Anna", "Zoe", "Äda"]);
    expect(sortVoices(local, "de").map((v) => v.name)).toEqual(["Äda", "Anna", "Zoe"]);
  });

  // M3: a network voice was the default when a local one of the language existed.
  it("prefers a local voice of the language, then a network one", () => {
    expect(pickDefaultVoice(voices, "ru")?.name).toBe("Irina");
    expect(
      pickDefaultVoice(
        voices.filter((v) => v.name !== "Irina"),
        "ru",
      )?.name,
    ).toBe("Google русский");
    expect(pickDefaultVoice(voices, "en-GB")?.name).toBe("Zira");
    expect(pickDefaultVoice(voices, "fr")?.name).toBe("Google US English");
    expect(pickDefaultVoice([], "en")).toBeNull();
    expect(pickDefaultVoice([{ name: "X", lang: "ja-JP" }], "fr")?.name).toBe("X");
    // "en" must not match "enx" or similar prefixes
    expect(
      pickDefaultVoice(
        [
          { name: "Y", lang: "eo" },
          { name: "Z", lang: "en_GB" },
        ],
        "en",
      )?.name,
    ).toBe("Z");
  });

  it("labels online voices with the page's word", () => {
    expect(voiceLabel(voices[0])).toBe("Zira — en-US");
    expect(voiceLabel(voices[1])).toBe("Google русский — ru-RU · online");
    expect(voiceLabel(voices[1], "сетевой")).toBe("Google русский — ru-RU · сетевой");
  });
});

describe("clamps", () => {
  it("clamps rate to 0.5..2, pitch to 0..2 and volume to 0..1, defaulting to 1", () => {
    expect([clampRate(0.1), clampRate(1.3), clampRate(9), clampRate(Number.NaN)]).toEqual([
      0.5, 1.3, 2, 1,
    ]);
    expect([clampPitch(-1), clampPitch(0), clampPitch(3), clampPitch(Number.NaN)]).toEqual([
      0, 0, 2, 1,
    ]);
    expect([clampVolume(-1), clampVolume(0.4), clampVolume(2), clampVolume(Number.NaN)]).toEqual([
      0, 0.4, 1, 1,
    ]);
  });
});

describe("Piper voices and files", () => {
  it("pins every file to a version or a commit", () => {
    expect(PIPER_REVISION).toMatch(/^[0-9a-f]{40}$/);
    for (const v of PIPER_VOICES) {
      const u = piperVoiceUrls(v);
      expect(u.model).toContain(`/resolve/${PIPER_REVISION}/`);
      expect(u.model.endsWith(".onnx")).toBe(true);
      expect(u.config).toBe(`${u.model}.json`);
      expect(v.card).toContain(PIPER_REVISION);
      expect(v.card.endsWith("/MODEL_CARD")).toBe(true);
    }
    for (const f of PIPER_ENGINE_FILES) expect(f.url).toMatch(/@\d+\.\d+\.\d+\//);
  });

  // Regression: fetched engine code was run unchecked. Every file is pinned by hash.
  it("pins a SHA-256 for every engine file, voice and config", () => {
    const hashes = [
      ...PIPER_ENGINE_FILES.map((f) => f.sha256),
      ...PIPER_VOICES.flatMap((v) => [v.sha256, v.configSha256]),
    ];
    for (const h of hashes) expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(PIPER_ENGINE_FILES.map((f) => f.key)).toEqual([
      "ortModule",
      "ortGlue",
      "ortWasm",
      "phonemizerJs",
      "phonemizerWasm",
      "phonemizerData",
    ]);
    for (const v of PIPER_VOICES) expect(v.configBytes).toBeGreaterThan(4_000);
  });

  it("accepts only the exact pinned bytes", async () => {
    const abc = new TextEncoder().encode("abc");
    const sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    expect(await sha256Hex(abc)).toBe(sha);
    expect(await matchesPin(abc, 3, sha)).toBe(true);
    expect(await matchesPin(abc, 3, sha.toUpperCase())).toBe(true);
    expect(await matchesPin(new TextEncoder().encode("abd"), 3, sha)).toBe(false);
    expect(await matchesPin(new TextEncoder().encode("abcd"), 3, sha)).toBe(false);
    // a view into a larger buffer is hashed as the view, not the whole buffer
    const big = new TextEncoder().encode("xxabcxx");
    expect(await matchesPin(big.subarray(2, 5), 3, sha)).toBe(true);
  });

  it("offers only voices free to use, in English and Russian", () => {
    expect(PIPER_VOICES.map((v) => v.licence)).not.toContain("unknown");
    for (const v of PIPER_VOICES) expect(v.licence).toMatch(/^(CC0|public domain)/);
    expect(PIPER_VOICES.some((v) => v.lang === "en-US")).toBe(true);
    expect(PIPER_VOICES.some((v) => v.lang === "ru-RU")).toBe(true);
  });

  it("counts the first download in megabytes", () => {
    const s = piperDownloadSizes(PIPER_VOICES[2]);
    expect(megabytes(s.voice)).toBe(63);
    expect(megabytes(s.engineTransfer)).toBe(9);
    expect(megabytes(s.total)).toBe(72);
    expect(megabytes(s.stored)).toBe(93);
    expect(megabytes(1_499_999)).toBe(1);
  });

  it("picks a voice by the script of the text", () => {
    expect(pickPiperVoice("Привет", "en").lang).toBe("ru-RU");
    expect(pickPiperVoice("Hello", "ru").lang).toBe("en-US");
    expect(pickPiperVoice("12345", "ru").lang).toBe("ru-RU");
    expect(pickPiperVoice("", "en").lang).toBe("en-US");
  });

  it("names what stops a text from being made into a file", () => {
    const en = PIPER_VOICES[0];
    const ru = PIPER_VOICES[2];
    expect(piperTextIssue("  ", en)).toBe("empty");
    expect(piperTextIssue("a".repeat(PIPER_MAX_CHARS + 1), en)).toBe("too-long");
    expect(piperTextIssue("Привет", en)).toBe("wrong-language");
    expect(piperTextIssue("Hello", ru)).toBe("wrong-language");
    expect(piperTextIssue("你好世界", ru)).toBe("unsupported-script");
    expect(piperTextIssue("Привет, мир", ru)).toBeNull();
    expect(piperTextIssue("2026", ru)).toBeNull();
  });
});

describe("piperSentenceIds", () => {
  // The original table for the symbols used here, plus the Piper 1.5 vowel pairs.
  const base: Record<string, number[]> = {
    _: [0],
    "^": [1],
    $: [2],
    " ": [3],
    ".": [10],
    a: [14],
    h: [20],
    l: [24],
    o: [27],
    ə: [59],
    ɪ: [74],
    ʊ: [100],
    ˈ: [120],
  };
  const old: PiperConfig = {
    audio: { sample_rate: 22050 },
    espeak: { voice: "en" },
    inference: { noise_scale: 0.667, length_scale: 1, noise_w: 0.8 },
    phoneme_id_map: base,
  };
  const v15: PiperConfig = {
    ...old,
    phoneme_id_map: { ...base, aɪ: [161], oʊ: [165] },
    vowel_clusters: [
      ["a", "ɪ"],
      ["o", "ʊ"],
      ["e", "ɪ"],
    ],
  };
  // "həlˈoʊ." then "hˈaɪ." as piper-phonemize numbers them (two sentences)
  const fromPhonemizer = [
    1, 0, 20, 0, 59, 0, 24, 0, 120, 0, 27, 0, 100, 0, 10, 0, 2, 1, 0, 20, 0, 120, 0, 14, 0, 74, 0,
    10, 0, 2,
  ];

  it("keeps the ids for a voice without vowel pairs and splits sentences", () => {
    expect(piperSentenceIds(fromPhonemizer, old)).toEqual([
      [1, 0, 20, 0, 59, 0, 24, 0, 120, 0, 27, 0, 100, 0, 10, 0, 2],
      [1, 0, 20, 0, 120, 0, 14, 0, 74, 0, 10, 0, 2],
    ]);
  });

  it("merges the vowel pairs of a Piper 1.5 voice into one symbol", () => {
    expect(piperSentenceIds(fromPhonemizer, v15)).toEqual([
      [1, 0, 20, 0, 59, 0, 24, 0, 120, 0, 165, 0, 10, 0, 2],
      [1, 0, 20, 0, 120, 0, 161, 0, 10, 0, 2],
    ]);
  });

  it("drops unknown ids and empty sentences", () => {
    expect(piperSentenceIds([1, 0, 999, 0, 2, 1, 0, 14, 0, 2], old)).toEqual([[1, 0, 14, 0, 2]]);
    expect(piperSentenceIds([], old)).toEqual([]);
  });

  it("turns speed into the length scale", () => {
    expect(piperScales(v15, 1)).toEqual([0.667, 1, 0.8]);
    expect(piperScales(v15, 2)).toEqual([0.667, 0.5, 0.8]);
    expect(piperScales(v15, 9)).toEqual([0.667, 0.5, 0.8]);
  });
});

describe("audio", () => {
  it("joins sentences with a gap and normalises the peak to 0.9", () => {
    const out = joinAudio([new Float32Array([0.5, -0.25]), new Float32Array([0.1])], 4, 0.5);
    // 2 samples + 2 gap + 1 sample
    expect(out.length).toBe(5);
    expect(Array.from(out).map((x) => Math.round(x * 1000) / 1000)).toEqual([
      0.9, -0.45, 0, 0, 0.18,
    ]);
    // gain is capped at 4x
    expect(joinAudio([new Float32Array([0.01])], 8000)[0]).toBeCloseTo(0.04);
    expect(joinAudio([], 8000).length).toBe(0);
  });

  it("writes a valid 16-bit mono WAV", () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 2]), 22050);
    const v = new DataView(wav.buffer);
    const tag = (at: number) => String.fromCharCode(...wav.slice(at, at + 4));
    expect(tag(0)).toBe("RIFF");
    expect(tag(8)).toBe("WAVE");
    expect(tag(36)).toBe("data");
    expect(v.getUint32(4, true)).toBe(36 + 8);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(22050);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true))).toEqual([
      0, 32767, -32768, 32767,
    ]);
  });

  it("names the file after the first words", () => {
    expect(audioFileName("Hello, world! This is a test of it.")).toBe("hello-world-this-is-a.wav");
    expect(audioFileName("Привет, мир!")).toBe("привет-мир.wav");
    expect(audioFileName("!!!")).toBe("speech.wav");
    expect(audioFileName("x".repeat(60)).length).toBeLessThanOrEqual(44);
  });
});
