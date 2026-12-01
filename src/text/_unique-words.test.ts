import { describe, expect, it } from "vitest";
import { Hunspell } from "./_hunspell.js";
import {
  comparableWords,
  dictionaryStems,
  repeatedPhrases,
  uniquePerWindow,
  uniqueWords,
  uniqueWordsCsv,
} from "./_unique-words.js";
import { countWords } from "./word-counter.js";

const AFF = `SET UTF-8
SFX K Y 4
SFX K   0   а   [^а]
SFX K   0   е   [^а]
SFX K   а   у   а
SFX K   а   и   а
SFX S Y 2
SFX S   ь   и   ь
SFX S   ть  ли  ть`;
const DIC = "6\nдом/K\nрека/K\nсталь/S\nстать/S\nМосква\nещё\n";
const dictionary = () => dictionaryStems(new Hunspell(AFF, DIC));

describe("comparableWords", () => {
  it("lower-cases, strips punctuation at the ends and drops lone signs", () => {
    expect(comparableWords("«Дом» — ДОМ, из-за 5%!")).toEqual(["дом", "дом", "из-за", "5"]);
    expect(comparableWords("")).toEqual([]);
  });
});

describe("uniqueWords", () => {
  it("agrees with the «unique words» figure of the counter", () => {
    const text = "Дом дом ДОМ, «дом» дома — и 5 раз. Из-за дома!";
    expect(uniqueWords(text).words).toHaveLength(countWords(text).uniqueWords);
  });

  it("lists words by count, ties in the order of the text", () => {
    const r = uniqueWords("кот и пёс и кот");
    expect(r.total).toBe(5);
    expect(r.words.map((w) => [w.word, w.count])).toEqual([
      ["кот", 2],
      ["и", 2],
      ["пёс", 1],
    ]);
    expect(r.once).toBe(1);
    expect(r.words[0].share).toBeCloseTo(0.4);
    expect(r.words.map((w) => w.first)).toEqual([0, 1, 2]);
  });

  it("leaves out function words and numbers on request", () => {
    const r = uniqueWords("кот и 5 псов и the dog", { skipStopWords: true, skipNumbers: true });
    expect(r.words.map((w) => w.word)).toEqual(["кот", "псов", "dog"]);
    expect(r.total).toBe(3);
  });

  it("is empty for an empty text, without NaN", () => {
    expect(uniqueWords("")).toEqual({ total: 0, words: [], once: 0, per100: null });
    expect(uniqueWords("— !").words).toEqual([]);
  });

  it("merges the forms of a word with a dictionary", () => {
    const r = uniqueWords("Дом дома доме река реку камень", { stems: dictionary() });
    expect(r.words.map((w) => [w.word, w.count, w.forms])).toEqual([
      ["дом", 3, ["дом", "дома", "доме"]],
      ["река", 2, ["река", "реку"]],
      ["камень", 1, ["камень"]],
    ]);
  });

  it("gives an ambiguous form to the word that covers more of the text", () => {
    // «стали» is a form of «стать» and of «сталь».
    expect(uniqueWords("стали сталь сталь", { stems: dictionary() }).words).toMatchObject([
      { word: "сталь", count: 3 },
    ]);
    expect(uniqueWords("стали стать стать", { stems: dictionary() }).words).toMatchObject([
      { word: "стать", count: 3 },
    ]);
  });

  it("takes ё for е when forms are merged, and finds proper names", () => {
    const r = uniqueWords("ещё еще москва Москва", { stems: dictionary() });
    expect(r.words.map((w) => [w.word, w.count])).toEqual([
      ["ещё", 2],
      ["москва", 2],
    ]);
    expect(uniqueWords("ещё еще").words).toHaveLength(2);
  });
});

describe("Hunspell.stems", () => {
  it("returns every stem a form can come from, and nothing for an unknown word", () => {
    const h = new Hunspell(AFF, DIC);
    expect(h.stems("стали").sort()).toEqual(["сталь", "стать"]);
    expect(h.stems("дом")).toEqual(["дом"]);
    expect(h.stems("абвг")).toEqual([]);
    expect(h.stems("")).toEqual([]);
    expect(h.stems("доме", "K")).toEqual([]);
  });
});

describe("uniquePerWindow", () => {
  it("averages different words over a sliding window", () => {
    // Windows of 2: ab, ba, aa → 2, 2, 1.
    expect(uniquePerWindow(["a", "b", "a", "a"], 2)).toBeCloseTo(5 / 3);
    expect(uniquePerWindow(["a", "b"], 2)).toBe(2);
  });

  it("is null when the text is shorter than the window", () => {
    expect(uniquePerWindow(["a"], 2)).toBeNull();
    expect(uniquePerWindow([], 0)).toBeNull();
  });

  it("does not fall as the same text is repeated, unlike the share of unique words", () => {
    const words = Array.from({ length: 100 }, (_, i) => `w${i}`);
    expect(uniquePerWindow(words)).toBe(100);
    expect(uniquePerWindow([...words, ...words, ...words])).toBe(100);
  });
});

describe("repeatedPhrases", () => {
  it("lists phrases met at least twice, not across commas or sentences", () => {
    const r = repeatedPhrases("The red cat sat. The red cat ran, the red dog. Cat the red", 2);
    expect(r.words.map((w) => [w.word, w.count])).toEqual([
      ["the red", 4],
      ["red cat", 2],
    ]);
    // the red, red cat, cat sat / the red, red cat, cat ran / the red, red dog / cat the, the red
    expect(r.total).toBe(10);
    expect(r.words[0].share).toBeCloseTo(0.4);
    expect(repeatedPhrases("sat. The cat sat, the", 2).words).toEqual([]);
  });

  it("does not begin or end with a function word on request", () => {
    const text = "state of the art and state of the art";
    expect(repeatedPhrases(text, 2, { skipStopWords: true }).words).toEqual([]);
    expect(repeatedPhrases(text, 4, { skipStopWords: true }).words.map((w) => w.word)).toEqual([
      "state of the art",
    ]);
  });

  it("breaks at quotes, brackets and lone dashes, and is empty for an empty text", () => {
    expect(repeatedPhrases("a (b a (b a (b", 2).words.map((w) => w.word)).toEqual(["b a"]);
    expect(repeatedPhrases("red — cat red — cat red — cat", 2).words.map((w) => w.word)).toEqual([
      "cat red",
    ]);
    expect(repeatedPhrases("", 2)).toMatchObject({ total: 0, words: [] });
  });
});

describe("uniqueWordsCsv in English", () => {
  it("writes commas and a decimal point", () => {
    const csv = uniqueWordsCsv(uniqueWords("a,b cat cat").words, ["W", "N", "S", "F"], "en");
    expect(csv.slice(1).split("\r\n")).toEqual([
      "W,N,S,F",
      "cat,2,66.67,cat",
      '"a,b",1,33.33,"a,b"',
      "",
    ]);
  });
});

describe("uniqueWordsCsv", () => {
  it("writes a BOM, semicolons and a decimal comma, and quotes what needs quoting", () => {
    const csv = uniqueWordsCsv(uniqueWords("a;b кот кот").words, ["Слово", "Раз", "Доля", "Формы"]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split("\r\n")).toEqual([
      "Слово;Раз;Доля;Формы",
      "кот;2;66,67;кот",
      '"a;b";1;33,33;"a;b"',
      "",
    ]);
  });
});
