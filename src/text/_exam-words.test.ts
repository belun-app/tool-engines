import { describe, expect, it } from "vitest";
import { countExamWords } from "./_exam-words.js";

const words = (text: string) => countExamWords(text).words;
const skipped = (text: string) => countExamWords(text).skipped.map((s) => `${s.kind}:${s.text}`);

describe("countExamWords", () => {
  it("counts nothing in an empty text", () => {
    expect(countExamWords("")).toEqual({ words: 0, skipped: [] });
    expect(words(" \n\n ")).toBe(0);
  });

  // ФИПИ, «Методические рекомендации… ЕГЭ 2026. Русский язык», pp. 6–7.
  it.each([
    ["для того чтобы", 3],
    ["А.С. Пушкин", 1],
    ["Александр Сергеевич Пушкин", 3],
    ["Белогорская крепость", 2],
    ["«Война и мир»", 3],
    ["Мамин-Сибиряк", 1],
    ["что-нибудь", 1],
    ["всё-таки", 1],
    ["пример-иллюстрация", 1],
    ["весна-красавица", 1],
    ["22 года", 1],
    ["двадцать два года", 3],
    ["влесу", 1],
    ["чёрно белый", 2],
    ["смотрите на обороте", 0],
    ["Сочинение", 0],
  ])("ЕГЭ: «%s» is %i", (text, n) => {
    expect(words(text)).toBe(n);
  });

  // ФИПИ, «Методические материалы… ОГЭ 2026. Русский язык».
  it.each([
    ["всё же", 2],
    ["М.Ю. Лермонтов", 1],
    ["5 лет", 1],
    ["пять лет", 2],
    ["русско японский", 2],
    ["Изложение", 0],
  ])("ОГЭ: «%s» is %i", (text, n) => {
    expect(words(text)).toBe(n);
  });

  it("takes initials with spaces, before or after the surname, as one word with it", () => {
    expect(words("А. С. Пушкин")).toBe(1);
    expect(words("Пушкин А. С.")).toBe(1);
    expect(words("А.С.Пушкин")).toBe(1);
    expect(skipped("Роман А. С. Пушкина")).toEqual(["initials:А. С."]);
  });

  it("counts a hero named by one letter", () => {
    expect(words("герой А. уходит")).toBe(3);
    expect(words("встретил А.")).toBe(2);
  });

  it("leaves out figures, with a percent sign, a fraction or a range too", () => {
    expect(words("в 1812 году")).toBe(2);
    expect(words("на 10% и 3,5 раза")).toBe(3);
    expect(words("1941–1945 годы")).toBe(1);
    expect(skipped("в 1812 году")).toEqual(["number:1812"]);
  });

  it("leaves out shortened words, not words that end a sentence", () => {
    expect(words("хлеб и т. д.")).toBe(2);
    expect(words("хлеб и т.д.")).toBe(2);
    expect(words("Толстой и др.")).toBe(2);
    expect(words("5 млн человек")).toBe(1);
    expect(skipped("хлеб и т. д.")).toEqual(["abbreviation:т.", "abbreviation:д."]);
    // «в» and «с» before a full stop are shortened; as plain words they count.
    expect(words("он живёт в доме с садом")).toBe(6);
  });

  it("leaves out a dash on its own and keeps punctuation out of words", () => {
    expect(words("Москва — столица.")).toBe(2);
    expect(words("— Да, — сказал он.")).toBe(3);
    expect(skipped("Москва — столица.")).toEqual(["sign:—"]);
  });

  it("does not drop the word «сочинение» inside a sentence", () => {
    expect(words("Моё сочинение готово.")).toBe(3);
    expect(words("Сочинение\nПервое слово.")).toBe(2);
  });

  it("counts Latin words and a one-letter word", () => {
    expect(words("я читаю Harry Potter")).toBe(4);
  });

  it("is fast on a whole book", () => {
    const text = "Он всё-таки пришёл в 1812 году, и А. С. Пушкин — тоже. ".repeat(12_000);
    const t0 = performance.now();
    expect(words(text)).toBe(12_000 * 8);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
