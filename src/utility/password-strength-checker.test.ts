import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ATTACKS,
  DICTIONARY_SIZES,
  MAX_ANALYSED,
  PWNED_RANGE_URL,
  SCORE_BITS,
  checkPasswordStrength,
  countInPwnedRange,
  crackTimes,
  parseWordList,
  pwnedCount,
  scoreForBits,
  sha1Hex,
} from "./password-strength-checker.js";

const YEAR = 2026;
const check = (p: string) => checkPasswordStrength(p, YEAR);

// The word-frequency lists (`en.freq.txt`, `ru.freq.txt`: the 20,000 and 25,000 commonest
// words, in bands) are large and do not ship with the package. Point WORD_FREQ_DIR at a
// folder that has them to run the tests that need them; without it those tests are skipped
// and the rest run on the built-in lists only.
const FREQ_DIR = process.env.WORD_FREQ_DIR ?? "";
const HAVE_LISTS =
  FREQ_DIR !== "" &&
  existsSync(join(FREQ_DIR, "en.freq.txt")) &&
  existsSync(join(FREQ_DIR, "ru.freq.txt"));
const freqText = (lang: "en" | "ru") => readFileSync(join(FREQ_DIR, `${lang}.freq.txt`), "utf8");
const LISTS = HAVE_LISTS
  ? [parseWordList("en", freqText("en")), parseWordList("ru", freqText("ru"))]
  : [];
const itFull = it.runIf(HAVE_LISTS);
const checkFull = (p: string) => checkPasswordStrength(p, YEAR, LISTS);
const fullCodes = (p: string) => checkFull(p).feedback.map((f) => f.code);
const codes = (p: string) => check(p).feedback.map((f) => f.code);
const patterns = (p: string) =>
  check(p).sequence.map((m) => `${m.pattern}:${m.token}${m.l33t ? "+l33t" : ""}`);

describe("checkPasswordStrength — empty and basic output", () => {
  it("returns the empty result for an empty password", () => {
    expect(check("")).toMatchObject({
      length: 0,
      entropyBits: 0,
      score: 0,
      label: "very-weak",
      crackTime: { value: 0, unit: "instant" },
      sequence: [],
      feedback: [],
    });
  });

  it("counts length in characters, not UTF-16 units", () => {
    expect(check("😀ab").length).toBe(3);
  });

  it("maps score boundaries 30 / 45 / 60 / 80 bits", () => {
    expect(SCORE_BITS).toEqual([30, 45, 60, 80]);
    expect([29.9, 30, 44.9, 45, 59.9, 60, 79.9, 80].map(scoreForBits)).toEqual([
      0, 1, 1, 2, 2, 3, 3, 4,
    ]);
  });

  it("uses brute force over the real alphabet for random strings", () => {
    // 16 random characters of all four ASCII classes: 16 × log2(95) = 105.1 bits
    const r = check("k#9Lm$2xQw!7Rt@5");
    expect(r.entropyBits).toBe(105);
    expect(r.label).toBe("very-strong");
    expect(r.crackTime.unit).toBe("century");
    expect(r.feedback.map((f) => f.code)).toEqual(["excellent"]);
    // 8 random: 8 × log2(95) = 52.6 → fair, about 8 days at 1e10/s
    const short = check("xK9#mQ2$");
    expect(short.entropyBits).toBe(53);
    expect(short.label).toBe("fair");
    expect(short.crackTime).toEqual({ value: 8, unit: "day" });
    expect(short.feedback.map((f) => f.code)).toEqual(["add-length"]);
  });

  it("buckets crack times into human units", () => {
    // n random lowercase letters (no word-like run): 26^n guesses at 1e10 a second
    const secs = (n: number) => 26 ** n / 1e10;
    expect(check("koxbqxs").crackTime).toEqual({ value: 0, unit: "instant" }); // 0.8 s
    const cases: Array<[string, number, string, number]> = [
      ["ksevlgyn", 1, "second", 21],
      ["qwxlmiwxi", 60, "minute", 9],
      ["mxcdtimhwd", 3_600, "hour", 4],
      ["ostzapfphmq", 86_400, "day", 4],
      ["glbdoycohbqa", 2_629_800, "month", 4],
      ["vwnabxvunmyvm", 31_557_600, "year", 8],
    ];
    for (const [pw, size, unit, value] of cases) {
      expect(Math.round(secs(pw.length) / size)).toBe(value);
      expect(check(pw).sequence.map((m) => m.pattern)).toEqual(["bruteforce"]);
      expect(check(pw).crackTime).toEqual({ value, unit });
    }
    // 204 years: shown as "over 100 years"
    expect(check("jojninbmazfmeu").crackTime).toEqual({ value: 0, unit: "century" });
  });

  it("takes the label from the bits as shown, not the unrounded ones", () => {
    // 17 random lowercase letters: 79.91 bits, shown as 80, and 80 is very strong
    const r = check("jxqzvkwpghrtcfmbd");
    expect(r.guessesLog10 / Math.log10(2)).toBeCloseTo(79.91, 1);
    expect(r.entropyBits).toBe(80);
    expect(r.label).toBe("very-strong");
    // 59.57 bits, shown as 60: strong, not fair
    expect(check("m89ml3wp4mmv")).toMatchObject({ entropyBits: 60, label: "strong" });
    for (const p of ["Instagram1", "correct horse battery staple", "@a#euh5k@re", "#!l00ivbe"]) {
      const res = check(p);
      expect(res.score).toBe(scoreForBits(res.entropyBits));
    }
  });
});

describe("checkPasswordStrength — breached passwords are not rated strong", () => {
  it.each([
    "Password1!",
    "P@ssw0rd123!",
    "passwordpassword",
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "iloveyou1",
  ])("%s is very weak and cracked instantly", (p) => {
    const r = check(p);
    expect(r.label).toBe("very-weak");
    expect(r.crackTime.unit).toBe("instant");
    expect(r.feedback.length).toBeGreaterThan(0);
    expect(r.feedback.map((f) => f.code)).not.toContain("excellent");
  });

  it("tells Password1! from a random string of the same classes", () => {
    expect(check("Password1!").score).toBe(0);
    expect(check("k#9Lm$2xQw").score).toBeGreaterThanOrEqual(3);
  });

  it("explains Password1!: a common password with a capital", () => {
    expect(patterns("Password1!")).toEqual(["dictionary:Password1", "bruteforce:!"]);
    expect(codes("Password1!")).toEqual(["common", "capital", "add-length"]);
  });

  it("sees through look-alike substitutions", () => {
    expect(patterns("P@ssw0rd123!")).toEqual([
      "dictionary:P@ssw0rd+l33t",
      "sequence:123",
      "bruteforce:!",
    ]);
    expect(codes("P@ssw0rd123!")).toEqual(
      expect.arrayContaining(["common", "l33t", "capital", "sequence"]),
    );
    expect(check("m0nk3y").label).toBe("very-weak");
  });

  it("scores a repeat by its unit, not its length", () => {
    const r = check("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(r.sequence).toHaveLength(1);
    expect(r.sequence[0]).toMatchObject({ pattern: "repeat", base: "a", repeatCount: 30 });
    // 26 guesses for "a" × 30 repeats
    expect(r.entropyBits).toBe(10);
    expect(check("passwordpassword").sequence[0]).toMatchObject({ base: "password" });
  });

  it("catches keyboard runs, sequences, dates and reversed words", () => {
    expect(check("zxcvbnm,./").sequence[0]).toMatchObject({
      pattern: "spatial",
      keyboard: "qwerty",
    });
    expect(codes("abcdefgh")).toContain("sequence");
    expect(codes("zyxwvu")).toContain("sequence");
    expect(check("01011990").sequence[0].pattern).toBe("date");
    expect(check("31/12/1999").sequence[0].pattern).toBe("date");
    expect(codes("Summer2024!")).toContain("date");
    expect(codes("poiuytrewq")).toContain("reversed");
  });

  it("prices a four-word passphrase by its words, with or without spaces", () => {
    for (const run of [check, checkFull]) {
      const spaced = run("correct horse battery staple");
      const joined = run("correcthorsebatterystaple");
      expect(spaced.sequence.filter((m) => m.pattern === "dictionary")).toHaveLength(4);
      expect(joined.sequence.filter((m) => m.pattern === "dictionary")).toHaveLength(4);
      // a single space between words is one choice (x2), not a 10 000-guess piece
      expect(Math.abs(spaced.entropyBits - joined.entropyBits)).toBeLessThanOrEqual(4);
      expect(spaced.feedback.find((f) => f.code === "word")?.tokens).toEqual([
        "correct",
        "horse",
        "battery",
        "staple",
      ]);
    }
    for (const sep of ["-", "_", "."]) {
      const r = check(`correct${sep}horse${sep}battery${sep}staple`);
      expect(r.entropyBits).toBeLessThanOrEqual(check("correcthorsebatterystaple").entropyBits + 4);
    }
  });
});

describe("checkPasswordStrength — Russian passwords", () => {
  it("knows the ЙЦУКЕН rows and the Russian common passwords", () => {
    for (const p of ["йцукен", "пароль", "йцукенгшщз"]) {
      expect(check(p).label).toBe("very-weak");
      expect(codes(p)).toContain("common");
    }
  });

  it("detects a ЙЦУКЕН keyboard run that is not on any list", () => {
    const r = check("ывапролд");
    expect(r.sequence[0]).toMatchObject({ pattern: "spatial", keyboard: "jcuken" });
    expect(codes("ывапролд")).toContain("keyboard");
  });

  it("counts Cyrillic letters as letters, not symbols", () => {
    // 8 random lowercase Cyrillic letters: 8 × log2(33) = 40.4 bits
    expect(check("жщфэъюыц").entropyBits).toBe(40);
  });

  it("finds Russian words in Cyrillic, translit and the wrong layout", () => {
    const r = check("МойПароль2024");
    expect(r.label).toBe("very-weak");
    expect(codes("МойПароль2024")).toEqual(expect.arrayContaining(["word", "capital", "date"]));
    expect(check("lyubov1990").sequence[0]).toMatchObject({ translit: true, word: "любовь" });
    const layout = check("ghbdtn");
    expect(layout.sequence[0]).toMatchObject({ layout: true, word: "привет" });
    expect(layout.feedback[0]).toEqual({ code: "layout", tokens: ["ghbdtn"], words: ["привет"] });
    expect(check("gfhjkm").sequence[0]).toMatchObject({ word: "пароль" });
  });

  it("treats ё and е as the same letter", () => {
    expect(check("артем").label).toBe("very-weak");
    expect(check("артём").label).toBe("very-weak");
  });
});

describe.runIf(HAVE_LISTS)("checkPasswordStrength — words off the built-in lists", () => {
  const EN = ["Security1!", "Dinosaur1!", "Absolute1!", "Government1!", "congratulations"];
  const RU = ["Человек1!", "Пожалуйста1", "Здравствуйте1!", "Безопасность1!"];

  it.each([...EN, ...RU])("%s is very weak with the frequency lists and names the word", (p) => {
    const r = checkFull(p);
    expect(r.label).toBe("very-weak");
    expect(r.crackTime.unit).toBe("instant");
    expect(fullCodes(p)).toContain("word");
    expect(fullCodes(p)).not.toContain("excellent");
  });

  it("parses the frequency lists by band", () => {
    const [en, ru] = LISTS;
    expect(en.size).toBeGreaterThan(15000);
    expect(ru.size).toBeGreaterThan(20000);
    // band 0 is the commonest: "the" ranks first; later bands rank later
    expect(en.ranks.get("the")).toBe(1);
    expect(ru.ranks.get("человек") ?? 0).toBeLessThan(ru.ranks.get("безопасность") ?? 0);
    // letters only, ё folded into е, case folded
    expect(en.ranks.has("i'm")).toBe(false);
    expect(ru.ranks.has("всё")).toBe(false);
    expect(ru.ranks.has("все")).toBe(true);
    const tiny = parseWordList("en", "the and\nzebra\n");
    expect([...tiny.ranks]).toEqual([
      ["the", 1],
      ["and", 1],
      ["zebra", 3],
    ]);
  });

  it("rates no frequent word with a capital and a digit/symbol suffix strong", () => {
    for (const [lang, list] of [
      ["en", LISTS[0]],
      ["ru", LISTS[1]],
    ] as const) {
      const words = [...list.ranks.keys()].filter((w) => w.length >= 6).slice(0, 1500);
      const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
      for (const w of words) {
        for (const p of [`${cap(w)}1!`, `${cap(w)}2024!`, w]) {
          const r = checkFull(p);
          if (r.score >= 3)
            throw new Error(`${lang}: ${p} rated ${r.label} (${r.entropyBits} bits)`);
        }
      }
    }
  });

  itFull("prices a word that is on no list by letter statistics, not as random letters", () => {
    // without the frequency lists the built-in lists miss these words
    for (const p of ["Security1!", "Dinosaur1!", "Albuquerque1!"]) {
      const r = check(p);
      expect(r.sequence[0]).toMatchObject({ pattern: "wordlike", plainCaps: true });
      expect(r.score).toBeLessThan(3);
      expect(codes(p)).toEqual(expect.arrayContaining(["wordlike", "capital"]));
    }
    // a place name the lists do not have: «санкт» is priced by letters, «петербург» is a word
    const spb = checkFull("санктпетербург");
    expect(spb.sequence.map((m) => m.pattern)).toEqual(["wordlike", "dictionary"]);
    expect(spb.score).toBeLessThan(3);
    // look-alike swaps inside an unknown word: Tr0ub4dor&3 is not strong
    const troub = checkFull("Tr0ub4dor&3");
    expect(troub.score).toBeLessThan(3);
    expect(troub.sequence.some((m) => m.pattern === "wordlike" && m.l33t)).toBe(true);
  });

  itFull("keeps random strings at the brute-force price with the lists loaded", () => {
    expect(checkFull("k#9Lm$2xQw!7Rt@5")).toMatchObject({ entropyBits: 105, label: "very-strong" });
    expect(checkFull("xK9#mQ2$").entropyBits).toBe(53);
    let seed = 12345;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let t = 0; t < 100; t++) {
      let s = "";
      for (let k = 0; k < 16; k++) s += "abcdefghijklmnopqrstuvwxyz"[Math.floor(next() * 26)];
      const r = checkFull(s);
      // 16 random lowercase letters: 75 bits by brute force
      expect(r.guessesLog10).toBeGreaterThan(0.75 * 16 * Math.log10(26));
      expect(r.score).toBeGreaterThanOrEqual(3);
    }
  });

  itFull("does not read three look-alike characters as a word (w!7 is not wit)", () => {
    const r = checkFull("k#9Lm$2xQw!7Rt@5");
    expect(r.sequence.every((m) => m.pattern === "bruteforce")).toBe(true);
  });
});

describe("checkPasswordStrength — advice tokens", () => {
  it("reports only alphabet-order sequences (step 1), and digits by two", () => {
    expect(codes("ilovemydog")).not.toContain("sequence");
    expect(codes("aceg")).not.toContain("sequence");
    expect(codes("13579")).toContain("sequence");
    expect(codes("abcdef")).toContain("sequence");
  });

  it("does not report three neighbouring keys inside a longer word", () => {
    for (const p of ["Здравствуйте", "Несколько", "здравствуйте2024"]) {
      expect(codes(p)).not.toContain("keyboard");
      expect(fullCodes(p)).not.toContain("keyboard");
    }
    expect(check("qwe").sequence[0].pattern).not.toBe("bruteforce");
    expect(codes("zxcv9")).toContain("keyboard");
  });
});

describe("checkPasswordStrength — limits", () => {
  it("analyses only the first MAX_ANALYSED characters, quickly", () => {
    let random = "";
    for (let i = 0; i < 5000; i++) random += String.fromCharCode(33 + ((i * 7919) % 94));
    checkFull("x"); // build the merged lexicon once
    const t = performance.now();
    const r = checkFull(random);
    const long = checkFull("a".repeat(1000));
    const swaps = checkFull("@4$5!1|0+3".repeat(7));
    expect(performance.now() - t).toBeLessThan(1000);
    expect(swaps.truncated).toBe(true);
    expect(r.truncated).toBe(true);
    expect(r.length).toBe(5000);
    expect(r.label).toBe("very-strong");
    expect(long.label).toBe("very-weak");
    expect(MAX_ANALYSED).toBe(64);
  });

  it("reports the size of each built-in list", () => {
    expect(DICTIONARY_SIZES.passwords).toBeGreaterThan(300);
    expect(DICTIONARY_SIZES.english).toBeGreaterThan(1000);
    expect(DICTIONARY_SIZES.russian).toBeGreaterThan(300);
    expect(DICTIONARY_SIZES.names).toBeGreaterThan(250);
  });

  it("never returns a negative or non-finite estimate", () => {
    for (const p of ["a", "1", " ", "😀😀😀😀", "!!!", "1.1.90"]) {
      const r = check(p);
      expect(Number.isFinite(r.guessesLog10)).toBe(true);
      expect(r.guessesLog10).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("crack time per attack", () => {
  it("uses zxcvbn's four speeds, the last one being the score's crack time", () => {
    expect(ATTACKS.map((a) => a.id)).toEqual([
      "online-throttled",
      "online",
      "offline-slow",
      "offline-fast",
    ]);
    const r = check("k#9Lm$2xQw");
    expect(r.attacks).toHaveLength(4);
    expect(r.attacks[3].seconds).toBeCloseTo(r.crackTimeSeconds, 6);
    expect(r.attacks[3].crackTime).toEqual(r.crackTime);
  });

  it("divides the guesses by each speed", () => {
    // 10^6 guesses: 36 000 000 s throttled (~1 year), 100 000 s online (1 day),
    // 100 s offline slow (2 minutes), 0.0001 s offline fast.
    const [throttled, online, slow, fast] = crackTimes(6);
    expect(throttled.seconds).toBeCloseTo(3.6e7, 0);
    expect(throttled.crackTime).toEqual({ value: 1, unit: "year" });
    expect(online.crackTime).toEqual({ value: 1, unit: "day" });
    expect(slow.crackTime).toEqual({ value: 2, unit: "minute" });
    expect(fast.crackTime).toEqual({ value: 0, unit: "instant" });
  });

  it("gives the empty password instant times everywhere but the throttled login", () => {
    const r = check("");
    expect(r.attacks.map((a) => a.crackTime.unit)).toEqual([
      "second",
      "instant",
      "instant",
      "instant",
    ]);
  });
});

describe("breach check (Pwned Passwords range API)", () => {
  // SHA-1 of "Password1!", checked with sha1sum; 585,195 hits on 2026-12-17.
  const HASH = "32CA9FC1A0F5B6330E3F4C8C1BBECDE9BEDB9573";
  const RANGE = [
    "FC0FFEE0000000000000000000000000000:3",
    "FC1A0F5B6330E3F4C8C1BBECDE9BEDB9573:585195",
    "FC1A0F5B6330E3F4C8C1BBECDE9BEDB9574:0",
  ].join("\r\n");

  it("hashes with SHA-1 in upper-case hex, over UTF-8", async () => {
    expect(await sha1Hex("Password1!")).toBe(HASH);
    // printf 'пароль' | sha1sum (UTF-8 bytes)
    expect(await sha1Hex("пароль")).toBe("5670B4358AE287FE8E74C2FF6F6293F905409077");
  });

  it("finds the suffix in a CRLF response, any case, and ignores padding rows", () => {
    expect(countInPwnedRange(RANGE, HASH.slice(5))).toBe(585195);
    expect(countInPwnedRange(RANGE, HASH.slice(5).toLowerCase())).toBe(585195);
    expect(countInPwnedRange(RANGE, "FC1A0F5B6330E3F4C8C1BBECDE9BEDB9574")).toBe(0);
    expect(countInPwnedRange(RANGE, "0000000000000000000000000000000000A")).toBe(0);
    expect(countInPwnedRange("", HASH.slice(5))).toBe(0);
  });

  it("sends only the 5-character prefix and returns the count", async () => {
    const urls: string[] = [];
    const n = await pwnedCount("Password1!", async (url) => {
      urls.push(url);
      return RANGE;
    });
    expect(n).toBe(585195);
    expect(urls).toEqual([`${PWNED_RANGE_URL}32CA9`]);
  });

  it("passes a network error on instead of reporting 'not found'", async () => {
    await expect(
      pwnedCount("Password1!", async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
  });

  it("does not ask for an empty password", async () => {
    let called = false;
    expect(
      await pwnedCount("", async () => {
        called = true;
        return "";
      }),
    ).toBe(0);
    expect(called).toBe(false);
  });
});
