import { describe, expect, it } from "vitest";
import { RU_LOOKAHEAD, russianSyllables, speakRussian } from "./_spoken-russian.js";
import {
  checkLimit,
  parseLength,
  parseScript,
  readCue,
  rehearsalLines,
  scriptSections,
} from "./words-to-minutes-calculator.js";

/** What is said for a text, token by token, the way parseScript walks it. */
function said(text: string): string {
  const tokens = text.split(/\s+/);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const spoken = speakRussian(tokens[i], tokens.slice(i + 1, i + 1 + RU_LOOKAHEAD));
    out.push(...spoken.words);
    i += spoken.consumed;
  }
  return out.join(" ");
}

describe("speakRussian", () => {
  it.each([
    // whole numbers, also in groups of three
    ["14", "четырнадцать"],
    ["1998", "тысяча девятьсот девяносто восемь"],
    ["127 450 человек", "сто двадцать семь тысяч четыреста пятьдесят человек"],
    ["1 250 000 ₽", "один миллион двести пятьдесят тысяч рублей"],
    ["5 000 руб., 300 штук", "пять тысяч рублей триста штук"],
    ["007", "ноль ноль семь"],
    ["−5", "минус пять"],
    ["2 400,5 балла", "две тысячи четыреста целых пять десятых балла"],
    // percent, with and without the space Russian typography asks for
    ["12,4%", "двенадцать целых четыре десятых процента"],
    ["12,4 %", "двенадцать целых четыре десятых процента"],
    ["21 %", "двадцать один процент"],
    ["2%", "два процента"],
    ["10–12 %", "от десяти до двенадцати процентов"],
    // money and scales
    ["48,6 млн ₽", "сорок восемь целых шесть десятых миллиона рублей"],
    ["48,6 млн. руб.", "сорок восемь целых шесть десятых миллиона рублей"],
    ["$5 млн", "пять миллионов долларов"],
    ["$5 миллионов", "пять миллионов долларов"],
    ["5 тыс. руб.", "пять тысяч рублей"],
    ["19,99 ₽", "девятнадцать рублей девяносто девять копеек"],
    ["$19.99", "девятнадцать долларов девяносто девять центов"],
    ["100₽", "сто рублей"],
    // dates, years, times
    ["2026 год", "две тысячи двадцать шестой год"],
    ["2000 год", "двухтысячный год"],
    ["2000 человек", "две тысячи человек"],
    ["31 декабря", "тридцать первое декабря"],
    ["3 марта", "третье марта"],
    ["30.09.2026", "тридцатое сентября две тысячи двадцать шестого года"],
    ["2019–2021", "с две тысячи девятнадцатого по две тысячи двадцать первый"],
    ["10:30", "десять тридцать"],
    ["10:05", "десять ноль пять"],
    ["21:00", "двадцать один час"],
    // units
    ["60 км/ч", "шестьдесят километров в час"],
    ["5км", "пять километров"],
    ["20 °C", "двадцать градусов Цельсия"],
    ["2,5 м²", "две целых пять десятых квадратного метра"],
    ["5 г соли", "пять граммов соли"],
    ["км/ч", "километров в час"],
    // ordinals and Roman numerals
    ["21-го", "двадцать первый"],
    ["XXI век", "двадцать первый век"],
    ["V век", "пятый век"],
    // fractions
    ["1/2", "одна вторая"],
    ["2/3", "две трети"],
    ["1/3", "одна треть"],
    ["3/4", "три четвёртых"],
    ["24/7", "двадцать четыре на семь"],
    // phones, read by the groups they are written in
    ["8-800-555-35-35", "восемь восемьсот пятьсот пятьдесят пять тридцать пять тридцать пять"],
    ["8 800 555-35-35", "восемь восемьсот пятьсот пятьдесят пять тридцать пять тридцать пять"],
    [
      "+7 (495) 123-45-67",
      "плюс семь четыреста девяносто пять сто двадцать три сорок пять шестьдесят семь",
    ],
    // signs, abbreviations, names with numbers
    ["№ 5", "номер пять"],
    ["№5", "номер пять"],
    ["и т.д.", "и так далее"],
    ["и/или", "и или"],
    ["COVID-19", "COVID девятнадцать"],
    ["Ту-154", "Ту сто пятьдесят четыре"],
    ["belun.app/ru/", "belun точка app слэш ru"],
    ["info@mail.ru", "info собака mail точка ru"],
    ["слово—слово", "слово слово"],
  ])("%s", (text, want) => {
    expect(said(text)).toBe(want);
  });

  it.each([
    "Обычный текст без чисел, просто слова.",
    "20-летний юбилей",
    "10%-ный раствор",
    "МВД и США",
    "кто-то",
    "А. С. Пушкин",
  ])("leaves %s as it is written", (text) => {
    expect(said(text)).toBe(text);
  });

  it("does not say a lone dash or an emoji, but says a sign with a name", () => {
    expect(said("— 🙂 …")).toBe("");
    expect(said("%")).toBe("процентов");
  });

  it("a number does not run on past a full stop or into a preposition", () => {
    expect(said("Глава 5. 300 страниц")).toBe("Глава пять триста страниц");
    expect(said("5 с друзьями")).toBe("пять с друзьями");
    expect(said("корпус 3 Т")).toBe("корпус три Т");
  });

  it("survives digits no numeral has a name for", () => {
    expect(speakRussian("9".repeat(40)).words).toHaveLength(40);
    expect(speakRussian(`0,${"1".repeat(40)}`).words.length).toBeGreaterThan(0);
    expect(speakRussian(`$${"9".repeat(40)}`).words.length).toBeGreaterThan(0);
  });

  it("counts a syllable per vowel", () => {
    expect(russianSyllables("тысяча")).toBe(3);
    expect(russianSyllables("в")).toBe(1);
    expect(russianSyllables("—")).toBe(0);
  });
});

describe("a Russian script", () => {
  const ru = { lang: "ru" } as const;

  it("counts figures as they are said and as they are written", () => {
    const p = parseScript("В 2026 году мы собрали 48,6 млн ₽.", ru);
    expect(p.writtenWords).toBe(7);
    expect(p.words).toBe(15);
    expect(p.tokens[p.tokens.length - 1].raw).toBe("48,6 млн ₽.");
    expect(parseScript("В 2026 году", { ...ru, sayNumbers: false }).words).toBe(3);
  });

  it("does not join numbers across a line break or a direction", () => {
    expect(parseScript("Итог 12\n300 человек", ru).words).toBe(4);
    expect(parseScript("Итог 12 [пауза] 300 человек", ru).words).toBe(4);
    expect(parseScript("Итог 12 300 человек", ru).words).toBe(5);
  });

  it("leaves out directions, names and headings, as the English one does", () => {
    const p = parseScript(
      "# Вступление\nАННА: Добрый вечер. [подойти к окну]\nВедущий: Спасибо (всем).",
      ru,
    );
    expect(p.words).toBe(4);
    expect(p.skippedWords).toMatchObject({ heading: 1, speaker: 2, direction: 3 });
    expect(parseScript("Запомните: у нас десять минут.", ru).words).toBe(5);
    expect(p.speakers.map((s) => s.name)).toEqual(["АННА", "Ведущий"]);
  });

  it("knows Russian cues and their lengths", () => {
    expect(readCue("пауза")).toEqual({ kind: "pause", seconds: undefined });
    expect(readCue("Пауза 3 с")).toEqual({ kind: "pause", seconds: 3 });
    expect(readCue("долгая пауза, 1,5 сек")).toEqual({ kind: "pause", seconds: 1.5 });
    expect(readCue("10 секунд")).toEqual({ kind: "pause", seconds: 10 });
    expect(readCue("2 мин")).toEqual({ kind: "pause", seconds: 120 });
    expect(readCue("слайд 3")).toEqual({ kind: "slide", seconds: undefined });
    expect(readCue("следующий слайд")).toEqual({ kind: "slide", seconds: undefined });
    expect(readCue("слайд 8 с")).toEqual({ kind: "slide", seconds: 8 });
    expect(readCue("аплодисменты 4 с")).toEqual({ kind: "reaction", seconds: 4 });
    expect(readCue("смех в зале")).toEqual({ kind: "reaction", seconds: undefined });
    for (const other of ["подойти к окну", "слайдер", "2026", "паузами", "смехотворно"]) {
      expect(readCue(other), other).toBeNull();
    }
  });

  it("reads a limit typed in Russian", () => {
    expect(parseLength("5 мин")).toBe(300);
    expect(parseLength("2,5 минуты")).toBe(150);
    expect(parseLength("90 с")).toBe(90);
    expect(parseLength("90 сек.")).toBe(90);
    expect(parseLength("1 час")).toBe(3600);
    for (const bad of ["скоро", "5 слов", "с"]) expect(parseLength(bad), bad).toBeNaN();
  });

  it("times sections and ends a sentence at a closing «ёлочка»", () => {
    const text = `# Раз\n${"слово ".repeat(120)}\n# Два\n${"слово ".repeat(60)}[пауза 10 с]`;
    const p = parseScript(text, ru);
    expect(scriptSections(p, { wpm: 120 }).map((s) => [s.title, s.words, s.seconds])).toEqual([
      ["Раз", 120, 60],
      ["Два", 60, 40],
    ]);
    expect(checkLimit(p.words, p.cues, { wpm: 120 }, 70).words).toBe(60);
    const lines = rehearsalLines(parseScript("Он сказал: «Хватит.» Все встали.", ru), { wpm: 120 });
    expect(lines.map((l) => l.text)).toEqual(["Он сказал: «Хватит.»", "Все встали."]);
  });

  it("reads 200,000 words without a quadratic step", () => {
    const run = (n: number) => {
      const text = "время 127 450 человек [пауза] и ".repeat(n);
      const t0 = performance.now();
      expect(parseScript(text, ru).cues).toHaveLength(n);
      return performance.now() - t0;
    };
    run(3000);
    const small = Math.min(run(4000), run(4000));
    expect(run(40000)).toBeLessThan(small * 60 + 1000);
  }, 60000);
});
