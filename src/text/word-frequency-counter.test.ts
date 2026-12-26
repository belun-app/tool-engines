import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { STOP_WORDS } from "./_stop-words.js";
import {
  Hunspell,
  classicNausea,
  countWordFrequency,
  dictionaryStems,
  isStopWord,
  matchesFilter,
  roundShare,
  stopWordCounts,
  toCsv,
  toTsv,
  tokenize,
} from "./word-frequency-counter.js";

const words = (text: string, options = {}) =>
  countWordFrequency(text, { locale: "en", ...options }).entries.map((e) => e.word);

// The site's Hunspell dictionaries sit beside its word-frequency lists (WORD_FREQ_DIR, set by
// vitest.config.ts in the monorepo); they do not ship with the package, so these tests skip there.
const DICT_DIR = process.env.WORD_FREQ_DIR ?? "";
const HAS_DICTS =
  DICT_DIR !== "" && existsSync(`${DICT_DIR}/ru.aff.txt`) && existsSync(`${DICT_DIR}/en.aff.txt`);
const dictUrl = () => pathToFileURL(`${DICT_DIR}/`);

describe("STOP_WORDS", () => {
  it("contains English and Russian function words in lower case", () => {
    for (const w of ["the", "and", "of", "и", "в", "не"]) expect(STOP_WORDS.has(w)).toBe(true);
    expect(STOP_WORDS.has("cat")).toBe(false);
    for (const w of STOP_WORDS) expect(w).toBe(w.toLowerCase());
  });
});

describe("countWordFrequency", () => {
  it("returns empty stats for empty input or punctuation only", () => {
    for (const t of ["", "  ", "... !!! —"]) {
      expect(countWordFrequency(t)).toEqual({
        totalWords: 0,
        uniqueWords: 0,
        totalPhrases: 0,
        stopWordCount: 0,
        stopWordShare: 0,
        maxCount: 0,
        topWord: null,
        nausea: 0,
        entries: [],
      });
    }
  });

  it("counts words case-insensitively, sorted by count then alphabetically", () => {
    // the,cat,and,the,hat,the,end -> 7 words; the=3 (42.9%), others 1 (14.3%)
    const r = countWordFrequency("The cat and the hat. The end.", { locale: "en" });
    expect(r.totalWords).toBe(7);
    expect(r.uniqueWords).toBe(5);
    expect(r.maxCount).toBe(3);
    expect(r.entries.map((e) => [e.word, e.count, roundShare(e.percentage)])).toEqual([
      ["the", 3, 42.9],
      ["and", 1, 14.3],
      ["cat", 1, 14.3],
      ["end", 1, 14.3],
      ["hat", 1, 14.3],
    ]);
    // stop words: the x3 + and = 4 of 7 = 57.1%
    expect(r.stopWordCount).toBe(4);
    expect(r.stopWordShare).toBe(57.1);
  });

  it("hides stop words without changing the share of the words that stay", () => {
    const r = countWordFrequency("The cat and the hat. The end.", {
      excludeStopWords: true,
      locale: "en",
    });
    expect(r.entries.map((e) => e.word)).toEqual(["cat", "end", "hat"]);
    expect(r.totalWords).toBe(7);
    expect(roundShare(r.entries[0].percentage)).toBe(14.3);
    expect(r.stopWordCount).toBe(4);
  });

  it("keeps case distinct when caseSensitive", () => {
    const r = countWordFrequency("Apple apple APPLE", { caseSensitive: true });
    expect(r.entries).toHaveLength(3);
  });

  it("filters by minimum length in letters", () => {
    expect(words("a bb ccc dddd", { minLength: 3 })).toEqual(["ccc", "dddd"]);
    // "don't" has four letters; the apostrophe is not one of them
    expect(words("don't", { minLength: 5 })).toEqual([]);
  });

  it("keeps hyphenated words and contractions together", () => {
    expect(words("don't well-known it's").sort()).toEqual(["don't", "it's", "well-known"]);
  });

  it("counts a typographic apostrophe as the straight one", () => {
    const r = countWordFrequency("I don’t know, I don't care, it’s fine.", { locale: "en" });
    const dont = r.entries.find((e) => e.word === "don't");
    expect(dont?.count).toBe(2);
    expect(r.entries.some((e) => e.word.includes("’"))).toBe(false);
  });

  it("hides contractions written with ’ or ʼ as function words", () => {
    const text = "I don’t know. It’s fine, isn’t it? We’re here. Itʼs late.";
    expect(words(text, { excludeStopWords: true })).toEqual(["fine", "know", "late"]);
  });

  it("keeps words with combining marks whole", () => {
    // Hindi: vowel signs and the virama are marks, not breaks.
    expect(countWordFrequency("हिन्दी हिन्दी").entries).toEqual([
      { word: "हिन्दी", count: 2, percentage: 100 },
    ]);
    // "naïve" typed with a combining diaeresis is the same word as the precomposed one.
    const r = countWordFrequency("nai\u0308ve naïve");
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ word: "naïve", count: 2 });
  });

  it("splits Chinese and Japanese text into words", () => {
    const r = countWordFrequency("東京は日本の首都です。東京は大きい。");
    const tokyo = r.entries.find((e) => e.word === "東京");
    expect(tokyo?.count).toBe(2);
    expect(r.entries.every((e) => e.word.length < 6)).toBe(true);
  });

  it("handles Cyrillic text and Russian stop words", () => {
    // кот, и, кот, и, пёс -> кот 2, и 2, пёс 1 ; stop words: и x2 = 40%
    const r = countWordFrequency("Кот и кот и пёс");
    expect(r.totalWords).toBe(5);
    expect(r.entries[0].count).toBe(2);
    expect(r.stopWordShare).toBe(40);
  });

  it("counts ё and е spellings of a word as one row, under the commoner spelling", () => {
    const r = countWordFrequency("ещё еще ещё ёлка елка", { locale: "ru" });
    expect(r.entries[0]).toMatchObject({ word: "ещё", count: 3, forms: ["еще"] });
    expect(r.entries[1]).toMatchObject({ word: "ёлка", count: 2, forms: ["елка"] });
  });

  it("counts digits as words and ignores emoji", () => {
    expect(countWordFrequency("2026 👍 2026").entries).toEqual([
      { word: "2026", count: 2, percentage: 100 },
    ]);
  });
});

describe("classic nausea and the top word", () => {
  it("is taken from the most frequent significant word, not from function words", () => {
    // «в» 4 times, «ключ» 3 times: function words never set the figure.
    const r = countWordFrequency("ключ в доме, ключ в саду, ключ в руке, в окне", {
      locale: "ru",
    });
    expect(r.entries[0]).toMatchObject({ word: "в", count: 4 });
    expect(r.topWord).toEqual({ word: "ключ", count: 3 });
    expect(r.nausea).toBe(1.73);
  });

  it("does not depend on the stop-word filter or the phrase mode", () => {
    const text = "the cat and the cat and the dog";
    const plain = countWordFrequency(text);
    for (const options of [{ excludeStopWords: true }, { phraseLength: 2 as const }]) {
      const r = countWordFrequency(text, options);
      expect(r.topWord).toEqual(plain.topWord);
      expect(r.nausea).toBe(plain.nausea);
    }
    expect(plain.topWord).toEqual({ word: "cat", count: 2 });
  });

  it("has no top word in a text of function words only", () => {
    expect(countWordFrequency("и в на с по").topWord).toBeNull();
  });

  it("is the square root of a count, rounded to 2 decimals", () => {
    expect(classicNausea(9)).toBe(3);
    expect(classicNausea(2)).toBe(1.41);
    expect(classicNausea(0)).toBe(0);
    expect(classicNausea(-4)).toBe(0);
  });
});

describe("phrases", () => {
  it("counts two-word phrases met at least twice, inside sentences only", () => {
    const text = "Word frequency matters. Word frequency counter. Counter word.";
    const r = countWordFrequency(text, { phraseLength: 2, locale: "en" });
    // positions: word frequency, frequency matters | word frequency, frequency counter |
    // counter word -> 5 positions; "matters word" and "counter counter" cross a full stop.
    expect(r.totalPhrases).toBe(5);
    expect(r.entries).toEqual([{ word: "word frequency", count: 2, percentage: 40 }]);
  });

  it("counts three-word phrases and drops ones hinged on a function word", () => {
    const text = "the price of oil, the price of oil, price of oil rose";
    const all = countWordFrequency(text, { phraseLength: 3, locale: "en" });
    expect(all.entries.map((e) => [e.word, e.count])).toEqual([
      ["price of oil", 3],
      ["the price of", 2],
    ]);
    const kept = countWordFrequency(text, {
      phraseLength: 3,
      excludeStopWords: true,
      locale: "en",
    });
    expect(kept.entries.map((e) => e.word)).toEqual(["price of oil"]);
  });
});

describe("word forms through a dictionary", () => {
  const stems = (w: string): string[] =>
    (
      ({
        ключ: ["ключ"],
        ключа: ["ключ"],
        ключом: ["ключ"],
        ключевые: ["ключевой"],
        ключевых: ["ключевой"],
        слова: ["слово"],
        слов: ["слово"],
      }) as Record<string, string[]>
    )[w] ?? [];

  it("merges the forms of a word into one row under the commonest form", () => {
    const r = countWordFrequency("Ключ ключа ключом ключа дверь", { stems, locale: "ru" });
    expect(r.entries[0]).toMatchObject({ word: "ключа", count: 4, forms: ["ключ", "ключом"] });
    expect(r.uniqueWords).toBe(2);
    expect(r.topWord).toEqual({ word: "ключа", count: 4 });
    expect(r.nausea).toBe(2);
  });

  it("merges phrases whose words are forms of the same words", () => {
    const r = countWordFrequency("ключевые слова. ключевых слов. ключевых слов.", {
      stems,
      phraseLength: 2,
      locale: "ru",
    });
    expect(r.entries).toEqual([
      { word: "ключевых слов", count: 3, percentage: 100, forms: ["ключевые слова"] },
    ]);
  });

  it.skipIf(!HAS_DICTS)("works with the Russian Hunspell dictionary of the site", () => {
    const dir = dictUrl();
    const aff = readFileSync(new URL("ru.aff.txt", dir), "utf8");
    const dic = readFileSync(new URL("ru.dic.txt", dir), "utf8");
    const lookup = dictionaryStems(new Hunspell(aff, dic));
    const r = countWordFrequency("кошка кошки кошкой собака", { stems: lookup, locale: "ru" });
    expect(r.entries[0]).toMatchObject({ count: 3 });
  });
});

describe.skipIf(!HAS_DICTS)("word forms next to function words", () => {
  const dir = dictUrl();
  const load = (lang: string) =>
    dictionaryStems(
      new Hunspell(
        readFileSync(new URL(`${lang}.aff.txt`, dir), "utf8"),
        readFileSync(new URL(`${lang}.dic.txt`, dir), "utf8"),
      ),
    );
  const en = HAS_DICTS ? load("en") : () => [];
  const ru = HAS_DICTS ? load("ru") : () => [];
  const rowOf = <T extends { word: string; forms?: string[] }>(entries: T[], form: string) =>
    entries.find((e) => e.word === form || e.forms?.includes(form));

  const thingText = "The thing is that things change. One thing stays: the things we keep.";

  it("keeps a content word in the table when common words are hidden", () => {
    const r = countWordFrequency(thingText, { stems: en, excludeStopWords: true, locale: "en" });
    const row = rowOf(r.entries, "thing");
    expect(row).toBeDefined();
    expect(row?.count).toBe(4);
    expect(r.entries[0].count).toBe(4);
    expect(r.topWord?.count).toBe(4);
    expect(rowOf(r.entries, "the")).toBeUndefined();
  });

  it("never pools a function word with a content word", () => {
    const r = countWordFrequency(thingText, { stems: en, locale: "en" });
    const the = rowOf(r.entries, "the");
    expect(the).toMatchObject({ word: "the", count: 2 });
    expect(the?.forms).toBeUndefined();
    expect(rowOf(r.entries, "things")?.count).toBe(4);
  });

  it("keeps the main Russian keyword whatever order its forms come in", () => {
    const a =
      "Тем не менее выбор темы важен. Тема сайта, темы оформления, тему меняют, " +
      "темой управляют, о теме пишут, темы, темы.";
    const b =
      "Тема сайта, темы оформления. Тем не менее выбор темы важен, тему, темой, теме, темы, темы.";
    for (const text of [a, b]) {
      const r = countWordFrequency(text, { stems: ru, excludeStopWords: true, locale: "ru" });
      const row = rowOf(r.entries, "темы");
      expect(row?.count).toBe(8);
      expect(row?.forms ?? []).not.toContain("тем");
      expect(r.entries[0]).toBe(row);
      expect(r.topWord).toEqual({ word: "темы", count: 8 });
    }
    const all = countWordFrequency(a, { stems: ru, locale: "ru" });
    expect(rowOf(all.entries, "тем")).toMatchObject({ word: "тем", count: 1 });
    expect(rowOf(all.entries, "тем")?.forms).toBeUndefined();
  });

  it("applies the minimum length to every form on its own", () => {
    const r = countWordFrequency("ключ ключа ключ", {
      stems: (w) => (w.startsWith("ключ") ? ["ключ"] : []),
      minLength: 5,
      locale: "ru",
    });
    expect(r.entries).toEqual([{ word: "ключа", count: 1, percentage: (1 / 3) * 100 }]);
  });
});

describe("tokenize", () => {
  it("marks the places a phrase may not cross", () => {
    expect(tokenize("a b, c. d\ne f").map((t) => t.breakBefore)).toEqual([
      true,
      false,
      true,
      true,
      true,
      false,
    ]);
  });
});

describe("isStopWord", () => {
  it("ignores case and the ё/е spelling", () => {
    expect(isStopWord("The")).toBe(true);
    expect(isStopWord("ЕЩЁ")).toBe(true);
    expect(isStopWord("cat")).toBe(false);
  });
});

describe("stopWordCounts", () => {
  it("splits the list into Russian and English words", () => {
    const c = stopWordCounts();
    expect(c.total).toBe(STOP_WORDS.size);
    expect(c.russian + c.english).toBe(c.total);
    expect(c.russian).toBeGreaterThan(200);
    expect(c.english).toBeGreaterThan(150);
  });
});

describe("roundShare", () => {
  it("keeps two significant digits for shares under 0.1 %", () => {
    expect(roundShare(42.857)).toBe(42.9);
    expect(roundShare(0.1)).toBe(0.1);
    expect(roundShare(0.02)).toBe(0.02);
    expect(roundShare(0.012345)).toBe(0.012);
    expect(roundShare(0)).toBe(0);
  });

  it("shows a rare word in a long text as a non-zero share", () => {
    // 5,000 different words, 40 times each: 200,000 words, 0.02 % per word
    const text = Array.from({ length: 5000 }, (_, i) => `w${i}`).join(" ");
    const r = countWordFrequency(Array(40).fill(text).join(" "));
    expect(r.totalWords).toBe(200_000);
    expect(r.entries).toHaveLength(5000);
    expect(roundShare(r.entries[4999].percentage)).toBe(0.02);
  });
});

describe("toCsv and toTsv", () => {
  it("writes a header plus rows with CRLF and quotes fields that need it", () => {
    const csv = toCsv(
      [
        { word: "plain", count: 2, percentage: 50 },
        { word: 'say "hi", ok', count: 1, percentage: 100 / 3 },
      ],
      ["word", "count", "percent"],
    );
    expect(csv).toBe('word,count,percent\r\nplain,2,50\r\n"say ""hi"", ok",1,33.3');
  });

  it("writes semicolons and decimal commas for Russian Excel", () => {
    const csv = toCsv(
      [
        { word: "ключ", count: 2, percentage: 100 / 3 },
        { word: "a;b", count: 1, percentage: 0.025 },
      ],
      ["Слово", "Повторов", "Процент"],
      "ru",
    );
    expect(csv).toBe('Слово;Повторов;Процент\r\nключ;2;33,3\r\n"a;b";1;0,025');
  });

  it("writes only the header for no entries", () => {
    expect(toCsv([], ["a", "b", "c"])).toBe("a,b,c");
  });

  it("writes tab-separated rows, with a decimal comma when asked", () => {
    const rows = [{ word: "кот", count: 3, percentage: 12.345 }];
    expect(toTsv(rows)).toBe("кот\t3\t12.3");
    expect(toTsv(rows, true)).toBe("кот\t3\t12,3");
  });
});

describe("matchesFilter", () => {
  it("finds a row by part of the word or of one of its forms", () => {
    const row = { word: "ещё", count: 2, percentage: 1, forms: ["Don't"] };
    expect(matchesFilter(row, "ЕЩЕ")).toBe(true);
    expect(matchesFilter(row, "don’t")).toBe(true);
    expect(matchesFilter(row, "кот")).toBe(false);
    expect(matchesFilter(row, "  ")).toBe(true);
  });
});

describe("locale option", () => {
  it("breaks count ties alphabetically in the given locale", () => {
    const list = (locale: string) =>
      countWordFrequency("zebra ärger apple", { locale }).entries.map((e) => e.word);
    expect(list("sv")).toEqual(["apple", "zebra", "ärger"]);
    expect(list("de")).toEqual(["apple", "ärger", "zebra"]);
    expect(countWordFrequency("b a", { locale: "not a locale!" }).entries[0].word).toBe("a");
  });
});
