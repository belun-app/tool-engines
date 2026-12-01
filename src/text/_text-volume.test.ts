import { describe, expect, it } from "vitest";
import { convertVolume, parseVolume } from "./_text-volume.js";

const ratios = { perWord: 6.5, perWordNoSpaces: 5.5, perSentence: 10 };

describe("convertVolume", () => {
  it("converts characters with and without spaces to words", () => {
    expect(convertVolume(1300, "characters", ratios)?.words).toBeCloseTo(200);
    expect(convertVolume(1100, "noSpaces", ratios)?.words).toBeCloseTo(200);
  });

  it("converts words to everything else", () => {
    const v = convertVolume(1000, "words", ratios);
    expect(v?.characters).toBeCloseTo(6500);
    expect(v?.noSpaces).toBeCloseTo(5500);
    expect(v?.sentences).toBeCloseTo(100);
    expect(v?.pages).toBeCloseTo(6500 / 1800);
    expect(v?.densePages).toBeCloseTo(6500 / 3750);
  });

  it("converts pages and sentences back to the same volume", () => {
    expect(convertVolume(2, "pages", ratios)?.characters).toBeCloseTo(3600);
    expect(convertVolume(5, "sentences", ratios)?.words).toBeCloseTo(50);
    expect(convertVolume(5, "sentences", ratios)?.sentences).toBeCloseTo(5);
  });

  it("is null for a value that is not a positive number", () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(convertVolume(bad, "words", ratios)).toBeNull();
    }
  });
});

describe("convertVolume with pages in words", () => {
  const en = { ...ratios, pageWords: 350, densePageWords: 700 };
  it("measures pages in words and keeps the rest", () => {
    const v = convertVolume(700, "words", en);
    expect(v?.pages).toBeCloseTo(2);
    expect(v?.densePages).toBeCloseTo(1);
    expect(v?.characters).toBeCloseTo(4550);
    expect(convertVolume(3, "pages", en)?.words).toBeCloseTo(1050);
  });
});

describe("parseVolume in English", () => {
  it.each([
    ["1,700", 1700, null],
    ["1,700 characters", 1700, "characters"],
    ["12,000 characters without spaces", 12000, "noSpaces"],
    ["7k chars", 7000, "characters"],
    ["1,5", 1.5, null],
    ["40 letters", 40, "noSpaces"],
    ["3 pages", 3, "pages"],
  ])("reads «%s»", (input, value, unit) => {
    expect(parseVolume(input, "en")).toEqual({ value, unit });
  });
  it("leaves a Russian decimal comma alone", () => {
    expect(parseVolume("1,700", "ru")).toEqual({ value: 1.7, unit: null });
  });
});

describe("parseVolume", () => {
  it.each([
    ["1500", 1500, null],
    ["1 500", 1500, null],
    ["1 500", 1500, null],
    ["3,5", 3.5, null],
    ["3.5", 3.5, null],
    ["1500 символов", 1500, "characters"],
    ["1500 знаков с пробелами", 1500, "characters"],
    ["3,5 тыс. знаков без пробелов", 3500, "noSpaces"],
    ["3 тысячи символов", 3000, "characters"],
    ["10к", 10000, null],
    ["10k", 10000, null],
    ["5 к символов", 5000, "characters"],
    ["4000 збп", 4000, "noSpaces"],
    ["250 слов", 250, "words"],
    ["2 страницы", 2, "pages"],
    ["2 стр.", 2, "pages"],
    ["2 стр", 2, "pages"],
    ["12 предложений", 12, "sentences"],
    ["500 words", 500, "words"],
    ["500 characters", 500, "characters"],
  ])("reads «%s»", (input, value, unit) => {
    expect(parseVolume(input)).toEqual({ value, unit });
  });

  it.each(["", "слов", "0", "-5", "1,5,5", "12 слонов", "1/2", "1e5", "abc", "5 авторских листов"])(
    "does not guess at «%s»",
    (input) => {
      expect(parseVolume(input)).toBeNull();
    },
  );
});
