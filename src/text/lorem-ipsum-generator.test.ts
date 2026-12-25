import { afterEach, describe, expect, it, vi } from "vitest";
import { seededRandom } from "../_random.js";
import {
  LATIN_OPENING,
  LIST_ITEM_MAX,
  LIST_ITEM_MIN,
  LOREM_LIMITS,
  LOREM_UNITS,
  MAX_PARAGRAPHS,
  MAX_WORDS_PER_PARAGRAPH,
  MIN_PARAGRAPHS,
  MIN_WORDS_PER_PARAGRAPH,
  RUSSIAN_OPENING,
  SENTENCE_MAX,
  generateLoremIpsum,
  generatePlaceholder,
  loremWords,
} from "./lorem-ipsum-generator.js";

/** A source that always returns 0. */
const zero = () => 0;

const countWords = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const sentencesOf = (s: string) => s.split(/(?<=\.)\s+/).filter(Boolean);
const bare = (w: string) => w.replace(/[.,]/g, "").toLowerCase();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("generateLoremIpsum (original API)", () => {
  it("defaults to 3 paragraphs of 100 words starting with the classic sentence", () => {
    const r = generateLoremIpsum();
    const paras = r.text.split("\n\n");
    expect(r.paragraphCount).toBe(3);
    expect(paras).toHaveLength(3);
    expect(paras[0].startsWith(LATIN_OPENING)).toBe(true);
    for (const p of paras) expect(countWords(p)).toBe(100);
    expect(r.wordCount).toBe(300);
  });

  it("produces exactly the requested words per paragraph without the classic start", () => {
    for (const wpp of [10, 11, 17, 23, 57, 500]) {
      const r = generateLoremIpsum(2, wpp, false);
      for (const p of r.text.split("\n\n")) expect(countWords(p)).toBe(wpp);
      expect(r.text.startsWith("Lorem ipsum dolor sit amet")).toBe(false);
    }
  });

  it("clamps paragraphs to 1..100 and words to 10..500, rounding", () => {
    expect([MIN_PARAGRAPHS, MAX_PARAGRAPHS]).toEqual([1, 100]);
    expect([MIN_WORDS_PER_PARAGRAPH, MAX_WORDS_PER_PARAGRAPH]).toEqual([10, 500]);
    expect(generateLoremIpsum(0, 50).paragraphCount).toBe(1);
    expect(generateLoremIpsum(-5, 50).paragraphCount).toBe(1);
    expect(generateLoremIpsum(999, 10).paragraphCount).toBe(100);
    expect(generateLoremIpsum(2.6, 50).paragraphCount).toBe(3);
    expect(generateLoremIpsum(1, 1, false).wordCount).toBe(10);
    expect(generateLoremIpsum(1, 10_000, false).wordCount).toBe(500);
  });

  it("honours a small word count when starting with Lorem ipsum", () => {
    const r = generateLoremIpsum(1, 10, true);
    expect(r.text).toBe("Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do.");
    for (const n of [19, 20, 22, 23, 24, 30]) {
      expect(generateLoremIpsum(1, n, true).wordCount).toBe(n);
    }
  });

  it("flags clamped counts and falls back to the defaults for non-numbers", () => {
    expect(generateLoremIpsum(3, 100).clamped).toBe(false);
    expect(generateLoremIpsum(999, 100).clamped).toBe(true);
    expect(generateLoremIpsum(3, 5).clamped).toBe(true);
    expect(generateLoremIpsum(2.6, 100).clamped).toBe(true);
    const junk = generateLoremIpsum(Number.NaN, Number.NaN, false);
    expect(junk).toMatchObject({ paragraphCount: 3, wordCount: 300, clamped: true, error: "" });
  });
});

describe("generatePlaceholder", () => {
  it("has a limit and a default for every unit", () => {
    for (const unit of LOREM_UNITS) {
      const { min, max, default: d } = LOREM_LIMITS[unit];
      expect(min).toBeLessThanOrEqual(d);
      expect(d).toBeLessThanOrEqual(max);
      const r = generatePlaceholder({ unit });
      expect(r.count).toBe(d);
      expect(r.clamped).toBe(false);
    }
  });

  it("gives exactly N words, in both languages, with and without the opening", () => {
    for (const language of ["la", "ru"] as const) {
      for (const startClassic of [true, false]) {
        for (const n of [1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 21, 22, 23, 50, 100, 200, 333]) {
          const r = generatePlaceholder({ unit: "words", count: n, language, startClassic });
          expect(countWords(r.text)).toBe(n);
          expect(r.wordCount).toBe(n);
          expect(r.text.endsWith(".")).toBe(true);
        }
      }
    }
  });

  it("gives exactly N characters, ending with a full stop on a whole word", () => {
    for (const language of ["la", "ru"] as const) {
      for (const startClassic of [true, false]) {
        for (let n = 3; n <= 400; n++) {
          const r = generatePlaceholder({ unit: "characters", count: n, language, startClassic });
          expect(r.text.length, `${language} ${startClassic} ${n}: ${r.text}`).toBe(n);
          expect(r.characterCount).toBe(n);
          expect(r.text.endsWith(".")).toBe(true);
          expect(r.text).not.toMatch(/ {2}|\s$|^\s|[.,][.,]/);
          if (n >= 40 && !startClassic) {
            // The closing word joins a sentence instead of standing alone ("Elit.").
            expect(countWords(sentencesOf(r.text).at(-1) ?? ""), r.text).toBeGreaterThan(1);
          }
          const words = loremWords(language);
          for (const w of r.text.split(" ")) {
            const b = bare(w);
            if (startClassic) continue; // the opening has words outside the list
            expect(words.includes(b), `${b} in ${r.text}`).toBe(true);
          }
        }
      }
    }
    const big = generatePlaceholder({ unit: "characters", count: 100_000, language: "ru" });
    expect(big.text.length).toBe(100_000);
  });

  it("starts the characters text with the opening when it fits, and capitalises after a cut", () => {
    const r = generatePlaceholder({ unit: "characters", count: 300 });
    expect(r.text.startsWith(LATIN_OPENING)).toBe(true);
    for (const n of [30, 60, 100]) {
      const cut = generatePlaceholder({ unit: "characters", count: n });
      expect(cut.text.startsWith("Lorem ipsum")).toBe(true);
      // Drawn words that carry on a cut opening are not capitalised mid-sentence.
      const first = sentencesOf(cut.text)[0].split(" ");
      for (const w of first.slice(1)) expect(w).toBe(w.toLowerCase());
    }
  });

  it("gives N sentences that start with a capital and end with a full stop", () => {
    for (const language of ["la", "ru"] as const) {
      const r = generatePlaceholder({
        unit: "sentences",
        count: 40,
        language,
        startClassic: false,
      });
      const s = sentencesOf(r.text);
      expect(s).toHaveLength(40);
      for (const one of s) {
        expect(one.charAt(0)).toBe(one.charAt(0).toUpperCase());
        expect(one.charAt(0)).not.toBe(one.charAt(0).toLowerCase());
        expect(countWords(one)).toBeLessThanOrEqual(SENTENCE_MAX);
      }
    }
    const ru = generatePlaceholder({ unit: "sentences", count: 3, language: "ru" });
    expect(ru.text.startsWith(RUSSIAN_OPENING)).toBe(true);
  });

  it("never puts a word right after itself and puts commas in long sentences", () => {
    for (const language of ["la", "ru"] as const) {
      const r = generatePlaceholder({
        unit: "paragraphs",
        count: 20,
        wordsPerParagraph: 200,
        language,
        startClassic: false,
      });
      const words = r.text.split(/\s+/).map(bare);
      for (let i = 1; i < words.length; i++) expect(words[i]).not.toBe(words[i - 1]);
      const commas = (r.text.match(/,/g) ?? []).length;
      // 4,000 words in sentences of 6-16 words: about 360 sentences, two thirds of the long
      // ones get a comma. The old engine gave 6.
      expect(commas).toBeGreaterThan(100);
      expect(r.text).not.toMatch(/,\./);
    }
    // Even a source that always returns 0 does not repeat a word.
    const z = generatePlaceholder({ unit: "words", count: 6, startClassic: false, rng: zero });
    expect(z.text).toBe("Lorem ipsum lorem ipsum lorem ipsum.");
  });

  it("writes Russian text from Cyrillic words with all 33 letters in the vocabulary", () => {
    const alphabet = "абвгдеёжзийклмнопрстуфхцчшщъыьэюя";
    const vocab = loremWords("ru");
    for (const ch of alphabet)
      expect(
        vocab.some((w) => w.includes(ch)),
        ch,
      ).toBe(true);
    for (const ch of alphabet) expect(RUSSIAN_OPENING.toLowerCase().includes(ch), ch).toBe(true);
    expect(new Set(vocab).size).toBe(vocab.length);
    expect(new Set(loremWords("la")).size).toBe(loremWords("la").length);
    const r = generatePlaceholder({
      unit: "words",
      count: 300,
      language: "ru",
      startClassic: false,
    });
    expect(r.text).toMatch(/^[А-ЯЁа-яё ,.]+$/);
    expect(r.text).not.toMatch(/[a-z]/i);
  });

  it("covers every word length the characters mode may need", () => {
    for (const language of ["la", "ru"] as const) {
      const lengths = new Set(loremWords(language).map((w) => w.length));
      const min = Math.min(...lengths);
      const max = Math.max(...lengths);
      for (let l = min; l <= max; l++) expect(lengths.has(l), `${language} ${l}`).toBe(true);
    }
  });

  it("makes list items of a few words without a full stop", () => {
    const r = generatePlaceholder({ unit: "list", count: 30, startClassic: false });
    expect(r.blocks).toHaveLength(30);
    expect(r.text.split("\n")).toHaveLength(30);
    for (const item of r.blocks) {
      const n = countWords(item);
      expect(n).toBeGreaterThanOrEqual(LIST_ITEM_MIN);
      expect(n).toBeLessThanOrEqual(LIST_ITEM_MAX);
      expect(item).not.toMatch(/[.,]$/);
      expect(item).toMatch(/^[A-Z]/);
    }
    const first = generatePlaceholder({ unit: "list", count: 2 }).blocks[0];
    expect(first).toBe("Lorem ipsum dolor sit amet");
  });

  it("wraps paragraphs in <p> and list items in <ul><li> in HTML format", () => {
    const p = generatePlaceholder({ unit: "paragraphs", count: 3, format: "html" });
    expect(p.text.split("\n")).toHaveLength(3);
    for (const line of p.text.split("\n")) expect(line).toMatch(/^<p>[^<>]+<\/p>$/);
    expect(p.plain).not.toContain("<");
    expect(p.wordCount).toBe(300);
    const l = generatePlaceholder({ unit: "list", count: 4, format: "html" });
    expect(l.text).toMatch(/^<ul>\n( {2}<li>[^<>]+<\/li>\n){4}<\/ul>$/);
    const w = generatePlaceholder({ unit: "words", count: 12, format: "html" });
    expect(w.text).toMatch(/^<p>[^<>]+<\/p>$/);
  });

  it("clamps the count per unit and says so", () => {
    expect(generatePlaceholder({ unit: "words", count: 50_000 })).toMatchObject({
      count: 10_000,
      clamped: true,
    });
    expect(generatePlaceholder({ unit: "characters", count: 1 })).toMatchObject({
      count: 3,
      clamped: true,
    });
    expect(generatePlaceholder({ unit: "sentences", count: 2.4 })).toMatchObject({
      count: 2,
      clamped: true,
    });
    const nan = generatePlaceholder({ unit: "list", count: Number.NaN });
    expect(nan).toMatchObject({ count: LOREM_LIMITS.list.default, clamped: true });
    // wordsPerParagraph only matters in paragraphs mode.
    expect(generatePlaceholder({ unit: "words", count: 5, wordsPerParagraph: 1 }).clamped).toBe(
      false,
    );
  });

  it("generates the largest outputs quickly", () => {
    const t = performance.now();
    const r = generatePlaceholder({ unit: "paragraphs", count: 100, wordsPerParagraph: 500 });
    expect(r.wordCount).toBe(50_000);
    expect(performance.now() - t).toBeLessThan(3000);
  });

  it("does not use Math.random", () => {
    const spy = vi.spyOn(Math, "random");
    generatePlaceholder({ unit: "characters", count: 500, language: "ru" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("is reproducible with a seeded source", () => {
    const opts = { unit: "sentences", count: 8, language: "ru" } as const;
    const a = generatePlaceholder({ ...opts, rng: seededRandom(11) }).text;
    expect(generatePlaceholder({ ...opts, rng: seededRandom(11) }).text).toBe(a);
  });

  it("reports missing Web Crypto instead of throwing", () => {
    vi.stubGlobal("crypto", undefined);
    expect(generatePlaceholder({ unit: "words", count: 20 })).toMatchObject({
      text: "",
      error: "no-secure-random",
    });
    expect(generateLoremIpsum(1, 20, false, { rng: zero }).wordCount).toBe(20);
  });
});
