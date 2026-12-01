import { describe, expect, it } from "vitest";
import { integerWords, speakToken, syllablesOf, yearWords } from "./_spoken-english.js";

const said = (token: string, next = "") => speakToken(token, next).words.join(" ");

describe("integerWords and yearWords", () => {
  it("say whole numbers the American way", () => {
    expect(integerWords("0").join(" ")).toBe("zero");
    expect(integerWords("100").join(" ")).toBe("one hundred");
    expect(integerWords("1250").join(" ")).toBe("one thousand two hundred fifty");
    expect(integerWords("17350000").join(" ")).toBe(
      "seventeen million three hundred fifty thousand",
    );
    expect(integerWords("1000000").join(" ")).toBe("one million");
    expect(integerWords("1234567890123456")).toHaveLength(16);
  });

  it("say years in pairs", () => {
    expect(yearWords(1999).join(" ")).toBe("nineteen ninety nine");
    expect(yearWords(1900).join(" ")).toBe("nineteen hundred");
    expect(yearWords(1905).join(" ")).toBe("nineteen oh five");
    expect(yearWords(2000).join(" ")).toBe("two thousand");
    expect(yearWords(2005).join(" ")).toBe("two thousand five");
    expect(yearWords(2026).join(" ")).toBe("twenty twenty six");
  });
});

describe("speakToken", () => {
  it.each([
    ["$48.6", "million", "forty eight point six million dollars"],
    ["$17,350,000", "", "seventeen million three hundred fifty thousand dollars"],
    ["$6.4M", "", "six point four million dollars"],
    ["$19.99", "", "nineteen dollars ninety nine"],
    ["$5.00", "", "five dollars"],
    ["$1", "", "one dollar"],
    ["£20", "", "twenty pounds"],
    ["12.4%", "", "twelve point four percent"],
    ["-5%", "", "minus five percent"],
    ["−5%", "", "minus five percent"],
    ["2026", "", "twenty twenty six"],
    ["(2026),", "", "twenty twenty six"],
    ["2,026", "", "two thousand twenty six"],
    ["1990s", "", "nineteen nineties"],
    ["10:30", "", "ten thirty"],
    ["10:00", "", "ten o'clock"],
    ["9:05pm", "", "nine oh five P M"],
    ["3am", "", "three A M"],
    ["22nd", "", "twenty second"],
    ["1st", "", "first"],
    ["20th", "", "twentieth"],
    ["9/30/2026", "", "September thirtieth twenty twenty six"],
    ["30/9/2026", "", "September thirtieth twenty twenty six"],
    ["2026-09-30", "", "September thirtieth twenty twenty six"],
    ["555-123-4567", "", "five five five one two three four five six seven"],
    ["2019–2021", "", "twenty nineteen to twenty twenty one"],
    ["10-15%", "", "ten to fifteen percent"],
    ["1/2", "", "one half"],
    ["3/4", "", "three quarters"],
    ["2/3", "", "two thirds"],
    ["24/7", "", "twenty four seven"],
    ["5km", "", "five kilometers"],
    ["1km", "", "one kilometer"],
    ["5G", "", "five G"],
    ["5g", "", "five grams"],
    ["5M", "", "five million"],
    ["100mph", "", "one hundred miles per hour"],
    ["3.14", "", "three point one four"],
    ["007", "", "zero zero seven"],
    ["#1", "", "number one"],
    ["Q3", "", "Q three"],
    ["COVID-19", "", "COVID nineteen"],
    ["R&D", "", "R and D"],
    ["FBI", "", "F B I"],
    ["CEOs", "", "C E O"],
    ["U.S.", "", "U S"],
    ["e.g.", "", "for example"],
    ["vs.", "", "versus"],
    ["&", "", "and"],
    ["and/or", "", "and or"],
    ["ground—and", "", "ground and"],
    ["www.belun.app/text/", "", "belun dot app slash text"],
    ["me@example.com", "", "me at example dot com"],
  ])("%s %s → %s", (token, next, expected) => {
    expect(said(token, next)).toBe(expected);
    expect(speakToken(token, next).changed).toBe(true);
  });

  it("takes the scale word after money only", () => {
    expect(speakToken("$48.6", "million.").consumed).toBe(1);
    expect(speakToken("$48.6", "more").consumed).toBe(0);
    expect(speakToken("48.6", "million").consumed).toBe(0);
    expect(said("1500", "million")).toBe("one thousand five hundred");
  });

  it.each([
    "hello",
    "well-known",
    "I'm",
    "café",
    "it",
    "us",
    "NASA",
    "A",
    "привет",
    "你好",
    "“Yes,”",
  ])("reads %s as written", (token) => {
    const s = speakToken(token);
    expect(s.changed).toBe(false);
    expect(s.words).toHaveLength(1);
  });

  it("does not spell out a sentence in capitals", () => {
    expect(said("IT", "IS")).toBe("IT");
    expect(said("US", "EPA")).toBe("U S");
    expect(said("IT", "department")).toBe("I T");
  });

  it("says twenty-six in two words, written or in figures", () => {
    expect(said("twenty-six")).toBe("twenty six");
    expect(said("26")).toBe("twenty six");
  });

  it("does not say a lone dash, dots or an emoji", () => {
    for (const t of ["—", "...", "🙂", "*", "--"]) expect(speakToken(t).words).toEqual([]);
  });

  it("never throws or hangs on junk", () => {
    for (const t of [
      "$",
      "%",
      "#",
      "1/0",
      "0/0",
      "99:99",
      "13/45/2026",
      "$1,2",
      "1.2.3.4",
      "((",
      "9".repeat(400),
      "a/b/c",
      "//",
      "@@",
      ":::",
      "+-+",
      "1e9",
      "١٢",
    ]) {
      expect(Array.isArray(speakToken(t).words)).toBe(true);
    }
  });
});

describe("syllablesOf", () => {
  it.each([
    ["the", 1],
    ["time", 1],
    ["table", 2],
    ["walked", 1],
    ["wanted", 2],
    ["nation", 2],
    ["special", 2],
    ["dedicated", 4],
    ["government", 3],
    ["created", 3],
    ["idea", 3],
    ["radio", 3],
    ["million", 2],
    ["seventeen", 3],
    ["homes", 1],
    ["houses", 2],
    ["little", 2],
    ["people", 2],
    ["going", 2],
    ["W", 3],
    ["B", 1],
    ["—", 0],
    ["constructor", 3],
  ])("%s has %i", (word, n) => {
    expect(syllablesOf(word)).toBe(n);
  });
});
