import { describe, expect, it } from "vitest";
import {
  type CurrencyCode,
  MAX_INTEGER_DIGITS,
  type NumberToWordsOptions,
  RU_CASES,
  type RuCase,
  type VatMode,
  amountsMatch,
  applyTextCase,
  contractLine,
  currencyMinorDigits,
  numberToWords,
  ruWordsToNumber,
  vatInWords,
  wordsToNumber,
} from "./number-to-words-converter.js";

const en = (s: string) => numberToWords(s).words;
const ru = (s: string) => numberToWords(s, { lang: "ru" }).words;

describe("numberToWords — English", () => {
  it.each([
    ["0", "zero"],
    ["7", "seven"],
    ["11", "eleven"],
    ["15", "fifteen"],
    ["20", "twenty"],
    ["21", "twenty-one"],
    ["99", "ninety-nine"],
    ["100", "one hundred"],
    ["101", "one hundred one"],
    ["110", "one hundred ten"],
    ["1001", "one thousand one"],
    ["1234", "one thousand two hundred thirty-four"],
    ["1000000", "one million"],
    ["1000001", "one million one"],
    ["2000000000", "two billion"],
  ])("%s -> %s", (input, words) => {
    expect(en(input)).toBe(words);
  });

  it("reads 21 digits up to the quintillions", () => {
    expect(MAX_INTEGER_DIGITS).toBe(21);
    expect(en("999999999999999999999")).toBe(
      "nine hundred ninety-nine quintillion nine hundred ninety-nine quadrillion " +
        "nine hundred ninety-nine trillion nine hundred ninety-nine billion " +
        "nine hundred ninety-nine million nine hundred ninety-nine thousand nine hundred ninety-nine",
    );
  });

  it("rejects more than 21 integer digits", () => {
    const r = numberToWords("1000000000000000000000");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/too big/);
  });

  it("reads decimals digit by digit and keeps a meaningful trailing zero", () => {
    expect(en("3.14")).toBe("three point one four");
    expect(en("1.50")).toBe("one point five zero");
    expect(en(".5")).toBe("zero point five");
    // All-zero fraction is dropped.
    expect(en("1.00")).toBe("one");
  });

  it("handles negatives (ASCII and unicode minus) but not negative zero", () => {
    const r = numberToWords("-12");
    expect(r.words).toBe("minus twelve");
    expect(r.negative).toBe(true);
    expect(r.normalized).toBe("-12");
    expect(r.grouped).toBe("−12");
    expect(en("−5")).toBe("minus five");
    const z = numberToWords("-0");
    expect(z.negative).toBe(false);
    expect(z.words).toBe("zero");
  });

  it("parses pasted formats: groups, currency signs, spaces, comma decimals", () => {
    expect(numberToWords("$1,234.56").normalized).toBe("1234.56");
    expect(numberToWords("1 234,56").normalized).toBe("1234.56");
    expect(numberToWords("1.234,56").normalized).toBe("1234.56");
    expect(numberToWords("1,5").normalized).toBe("1.5");
    expect(numberToWords("1,500").normalized).toBe("1500");
    expect(numberToWords("1.234.567").normalized).toBe("1234567");
    expect(numberToWords("+007").normalized).toBe("7");
    expect(numberToWords("1'000_000").normalized).toBe("1000000");
  });

  it("groups digits per language", () => {
    expect(numberToWords("1234567.8").grouped).toBe("1,234,567.8");
    expect(numberToWords("1234567.8", { lang: "ru" }).grouped).toBe("1 234 567,8");
  });

  it("refuses stray separators instead of gluing the digits", () => {
    for (const junk of ["1.2.3", "1,2,3", "12.34.5", "1,23.4,5", "1.2,34"]) {
      const r = numberToWords(junk);
      expect(r.ok, junk).toBe(false);
      expect(r.errorCode, junk).toBe("separators");
    }
    expect(numberToWords("1,234,567").normalized).toBe("1234567");
    expect(numberToWords("45,00,000").normalized).toBe("4500000");
    expect(numberToWords("1,23,456.78").normalized).toBe("123456.78");
  });

  it("returns an error code the page can translate", () => {
    expect(numberToWords("abc").errorCode).toBe("chars");
    expect(numberToWords("-").errorCode).toBe("empty");
    expect(numberToWords("1".repeat(22)).errorCode).toBe("too-big");
    expect(numberToWords("12").errorCode).toBe("");
    expect(numberToWords("").errorCode).toBe("");
  });

  it("formats the rounded money amount with two decimals", () => {
    expect(numberToWords("7800.5", { lang: "ru", currency: "rub" }).groupedMoney).toBe("7 800,50");
    expect(numberToWords("1234.567", { currency: "usd" }).groupedMoney).toBe("1,234.57");
    expect(numberToWords("-45000", { lang: "ru" }).groupedMoney).toBe("−45 000,00");
  });

  it("returns the blank result for empty input and an error for junk", () => {
    expect(numberToWords("").ok).toBe(false);
    expect(numberToWords("  ").error).toBe("");
    expect(numberToWords("abc").error).toMatch(/digits only/);
    expect(numberToWords("1e5").ok).toBe(false);
    expect(numberToWords("$").error).toBe("Enter a number.");
    expect(numberToWords("-").error).toBe("Enter a number.");
  });

  it("builds a cheque line and currency words with rounding to cents", () => {
    const r = numberToWords("1234.567", { currency: "usd" });
    expect(r.cheque).toBe("one thousand two hundred thirty-four dollars and 57/100");
    expect(r.currencyWords).toBe(
      "one thousand two hundred thirty-four dollars and fifty-seven cents",
    );
    expect(numberToWords("1", { currency: "usd" }).currencyWords).toBe("one dollar");
    expect(numberToWords("0.01", { currency: "usd" }).currencyWords).toBe(
      "zero dollars and one cent",
    );
    expect(numberToWords("2.01", { currency: "gbp" }).currencyWords).toBe(
      "two pounds and one penny",
    );
    expect(numberToWords("2.02", { currency: "gbp" }).currencyWords).toBe(
      "two pounds and two pence",
    );
  });

  it("carries a rounded-up fraction into the integer part", () => {
    const r = numberToWords("0.995", { currency: "usd" });
    expect(r.cheque).toBe("one dollar and 00/100");
    expect(numberToWords("9.999").cheque).toBe("ten and 00/100");
    // Plain reading keeps every digit.
    expect(numberToWords("0.995").words).toBe("zero point nine nine five");
  });

  it("does not carry past the largest supported scale", () => {
    expect(numberToWords("999999999999999999999.999").cheque).toMatch(/and 99\/100$/);
  });

  it("prefixes minus to the cheque and currency words", () => {
    const r = numberToWords("-5", { currency: "eur" });
    expect(r.cheque).toBe("minus five euros and 00/100");
    expect(r.currencyWords).toBe("minus five euros");
  });

  it("gives an ordinal for whole non-negative numbers only", () => {
    expect(numberToWords("0").ordinal).toBe("zeroth");
    expect(numberToWords("1").ordinal).toBe("first");
    expect(numberToWords("12").ordinal).toBe("twelfth");
    expect(numberToWords("21").ordinal).toBe("twenty-first");
    expect(numberToWords("40").ordinal).toBe("fortieth");
    expect(numberToWords("100").ordinal).toBe("one hundredth");
    expect(numberToWords("103").ordinal).toBe("one hundred third");
    expect(numberToWords("1000000").ordinal).toBe("one millionth");
    expect(numberToWords("1.5").ordinal).toBe("");
    expect(numberToWords("-3").ordinal).toBe("");
    expect(numberToWords("3", { lang: "ru" }).ordinal).toBe("третий");
  });
});

describe("numberToWords — Russian", () => {
  it.each([
    ["0", "ноль"],
    ["1", "один"],
    ["2", "два"],
    ["11", "одиннадцать"],
    ["15", "пятнадцать"],
    ["21", "двадцать один"],
    ["100", "сто"],
    ["101", "сто один"],
    ["1000", "одна тысяча"],
    ["1001", "одна тысяча один"],
    ["2000", "две тысячи"],
    ["5000", "пять тысяч"],
    ["11000", "одиннадцать тысяч"],
    ["21000", "двадцать одна тысяча"],
    ["22000", "двадцать две тысячи"],
    ["1000000", "один миллион"],
    ["2000000", "два миллиона"],
    ["5000000", "пять миллионов"],
    ["1234567", "один миллион двести тридцать четыре тысячи пятьсот шестьдесят семь"],
  ])("%s -> %s", (input, words) => {
    expect(ru(input)).toBe(words);
  });

  it("reads Russian decimals as whole units plus tenths, hundredths or thousandths, and negatives", () => {
    expect(ru("3,14")).toBe("три целых четырнадцать сотых");
    expect(ru("1,5")).toBe("одна целая пять десятых");
    expect(ru("2,5")).toBe("две целых пять десятых");
    expect(ru("21,1")).toBe("двадцать одна целая одна десятая");
    expect(ru("0,125")).toBe("ноль целых сто двадцать пять тысячных");
    expect(ru("1234,56")).toBe("одна тысяча двести тридцать четыре целых пятьдесят шесть сотых");
    expect(ru("0,01")).toBe("ноль целых одна сотая");
    expect(ru("0,0002")).toBe("ноль целых две десятитысячных");
    expect(ru("0,00001")).toBe("ноль целых одна стотысячная");
    expect(ru("1,000001")).toBe("одна целая одна миллионная");
    expect(ru("-0,5")).toBe("минус ноль целых пять десятых");
    expect(ru("-7")).toBe("минус семь");
  });

  it("reads a Russian comma as the decimal separator, even before three digits", () => {
    const r = numberToWords("1,999", { lang: "ru", currency: "rub" });
    expect(r.normalized).toBe("1.999");
    expect(r.cheque).toBe("два рубля 00 копеек");
    expect(numberToWords("0,125", { lang: "ru" }).grouped).toBe("0,125");
    expect(numberToWords("3,141", { lang: "ru" }).grouped).toBe("3,141");
    // English keeps the thousands reading of a lone comma before three digits.
    expect(numberToWords("1,999").normalized).toBe("1999");
    // Both separators: the last one is the decimal point on either page.
    expect(numberToWords("1.234,56", { lang: "ru" }).normalized).toBe("1234.56");
    expect(numberToWords("$1,234.56", { lang: "ru" }).normalized).toBe("1234.56");
  });

  it("offers the thousands reading of one separator before three digits", () => {
    const ru = (s: string, currency: CurrencyCode = "rub") =>
      numberToWords(s, { lang: "ru", currency });
    // Read as a decimal, with the other reading next to it.
    expect(ru("1.000").cheque).toBe("один рубль 00 копеек");
    const offered: [string, string][] = [
      ["1.000", "1 000"],
      ["1,000", "1 000"],
      ["12.500", "12 500"],
      ["999,999", "999 999"],
      ["1.000 руб.", "1 000"],
      ["€1.000", "1 000"],
      ["-1.000", "−1 000"],
    ];
    for (const [input, thousands] of offered) {
      expect(ru(input).asThousands, input).toBe(thousands);
      expect(ru(thousands).normalized, input).toBe(thousands.replace("−", "-").replace(/ /g, ""));
    }
    expect(ru("1,000", "none").asThousands).toBe("1 000");
    // One reading only: no thousands group looks like these.
    for (const s of [
      "0,125",
      "1234,567",
      "1,5",
      "1,00",
      "1,0000",
      "1 000",
      "1.000,00",
      "1.000.000",
    ])
      expect(ru(s).asThousands, s).toBe("");
    expect(ru("").asThousands).toBe("");
    expect(ru("1.2.3").asThousands).toBe("");

    // English: only the point is ambiguous, the comma is the thousands separator.
    expect(numberToWords("1.000").asThousands).toBe("1,000");
    expect(numberToWords("125.000", { system: "indian" }).asThousands).toBe("1,25,000");
    expect(numberToWords("1.000", { currency: "jpy" }).asThousands).toBe("1,000");
    expect(numberToWords("1,000").asThousands).toBe("");
    // Three decimals are the normal form of a dinar amount.
    expect(numberToWords("1.250", { currency: "kwd" }).asThousands).toBe("");
  });

  it("does not take 0,125 for a group of thousands in English", () => {
    expect(numberToWords("0,125").normalized).toBe("0.125");
    expect(numberToWords("-0,125").normalized).toBe("-0.125");
    expect(numberToWords("10,125").normalized).toBe("10125");
  });

  it("agrees the currency in gender and number", () => {
    const rub = (s: string) => numberToWords(s, { lang: "ru", currency: "rub" });
    expect(rub("1").currencyWords).toBe("один рубль");
    expect(rub("2").currencyWords).toBe("два рубля");
    expect(rub("5").currencyWords).toBe("пять рублей");
    expect(rub("11").currencyWords).toBe("одиннадцать рублей");
    expect(rub("0").currencyWords).toBe("ноль рублей");
    // копейка is feminine: одна / две
    expect(rub("1.01").currencyWords).toBe("один рубль одна копейка");
    expect(rub("1.22").currencyWords).toBe("один рубль двадцать две копейки");
    expect(rub("1.12").currencyWords).toBe("один рубль двенадцать копеек");
    expect(rub("21.50").cheque).toBe("двадцать один рубль 50 копеек");
    // гривна is feminine
    const uah = numberToWords("2", { lang: "ru", currency: "uah" });
    expect(uah.currencyWords).toBe("две гривны");
    expect(numberToWords("1", { lang: "ru", currency: "eur" }).currencyWords).toBe("один евро");
  });

  it("writes a plain cheque line without currency", () => {
    expect(numberToWords("12.5", { lang: "ru" }).cheque).toBe("двенадцать и 50/100");
  });

  it("negates Russian cheque wording", () => {
    expect(numberToWords("-2", { lang: "ru", currency: "usd" }).currencyWords).toBe(
      "минус два доллара",
    );
  });
});

describe("applyTextCase", () => {
  it("applies each style", () => {
    const s = "twenty-one dollars";
    expect(applyTextCase(s, "lower")).toBe(s);
    expect(applyTextCase(s, "sentence")).toBe("Twenty-one dollars");
    expect(applyTextCase(s, "title")).toBe("Twenty-One Dollars");
    expect(applyTextCase(s, "upper")).toBe("TWENTY-ONE DOLLARS");
    expect(applyTextCase("один рубль", "title")).toBe("Один Рубль");
  });

  it("returns empty input untouched", () => {
    expect(applyTextCase("", "upper")).toBe("");
  });
});

describe("numberToWords — Indian numbering (lakh, crore)", () => {
  const indian = (s: string) => numberToWords(s, { system: "indian" });

  it.each([
    ["100000", "one lakh", "1,00,000"],
    ["504000", "five lakh four thousand", "5,04,000"],
    ["640000", "six lakh forty thousand", "6,40,000"],
    ["4500000", "forty-five lakh", "45,00,000"],
    ["10000000", "one crore", "1,00,00,000"],
    [
      "12345678",
      "one crore twenty-three lakh forty-five thousand six hundred seventy-eight",
      "1,23,45,678",
    ],
    ["1000000000", "one hundred crore", "1,00,00,00,000"],
    ["1000000000000", "one lakh crore", "10,00,00,00,00,000"],
    ["999", "nine hundred ninety-nine", "999"],
    ["0", "zero", "0"],
  ])("%s -> %s", (input, words, grouped) => {
    const r = indian(input);
    expect(r.words).toBe(words);
    expect(r.grouped).toBe(grouped);
  });

  it("parses pasted Indian grouping and spaces the way people type them", () => {
    expect(indian("45,00,000").words).toBe("forty-five lakh");
    expect(indian("45 00 000").words).toBe("forty-five lakh");
    expect(indian("6,40,000.50").grouped).toBe("6,40,000.50");
  });

  it("strips rupee, dirham and rand markers around the figure", () => {
    for (const raw of [
      "₹45,00,000",
      "Rs. 45,00,000",
      "Rs 4500000/-",
      "INR 4500000",
      "4500000 INR",
    ]) {
      expect(indian(raw).words, raw).toBe("forty-five lakh");
    }
    expect(numberToWords("AED 1,250.50").normalized).toBe("1250.50");
    expect(numberToWords("R 350").normalized).toBe("350");
    expect(numberToWords("rs").error).toBe("Enter a number.");
  });

  it("names rupees and paise, singular and plural", () => {
    expect(numberToWords("1.01", { currency: "inr" }).currencyWords).toBe(
      "one rupee and one paisa",
    );
    expect(numberToWords("4500000.50", { currency: "inr", system: "indian" }).currencyWords).toBe(
      "forty-five lakh rupees and fifty paise",
    );
  });

  it("is ignored on the Russian side", () => {
    expect(numberToWords("4500000", { lang: "ru", system: "indian" }).words).toBe(
      "четыре миллиона пятьсот тысяч",
    );
  });
});

describe("numberToWords — British and", () => {
  const uk = (s: string, system: "international" | "indian" = "international") =>
    numberToWords(s, { andStyle: "uk", system }).words;

  it.each([
    ["101", "one hundred and one"],
    ["115", "one hundred and fifteen"],
    ["200", "two hundred"],
    ["1005", "one thousand and five"],
    ["1100", "one thousand one hundred"],
    ["2350", "two thousand three hundred and fifty"],
    ["1000001", "one million and one"],
    ["1000100", "one million one hundred"],
    ["5", "five"],
  ])("%s -> %s", (input, words) => {
    expect(uk(input)).toBe(words);
  });

  it("works with Indian grouping and in ordinals", () => {
    expect(uk("1200005", "indian")).toBe("twelve lakh and five");
    expect(numberToWords("101", { andStyle: "uk" }).ordinal).toBe("one hundred and first");
  });

  it("leaves US style untouched by default", () => {
    expect(numberToWords("1005").words).toBe("one thousand five");
  });
});

describe("numberToWords — rupees, dirhams, rand and the word only", () => {
  it.each([
    ["aed", "1.01", "one dirham and one fils"],
    ["aed", "2.50", "two dirhams and fifty fils"],
    ["zar", "1", "one rand"],
    ["zar", "50.05", "fifty rand and five cents"],
    ["inr", "2.5", "two rupees and fifty paise"],
  ] as const)("%s %s -> %s", (currency, input, words) => {
    expect(numberToWords(input, { currency }).currencyWords).toBe(words);
  });

  it("appends only to the cheque and currency lines, not to the plain reading", () => {
    const r = numberToWords("5000", { currency: "inr", only: true });
    expect(r.cheque).toBe("five thousand rupees and 00/100 only");
    expect(r.currencyWords).toBe("five thousand rupees only");
    expect(r.words).toBe("five thousand");
    expect(numberToWords("12", { only: true }).cheque).toBe("twelve and 00/100 only");
  });

  it("declines the new currencies in Russian", () => {
    expect(numberToWords("2.02", { lang: "ru", currency: "inr" }).currencyWords).toBe(
      "две рупии две пайсы",
    );
    expect(numberToWords("5", { lang: "ru", currency: "aed" }).currencyWords).toBe("пять дирхамов");
  });

  it("reports the rounded amount the money lines spell out", () => {
    expect(numberToWords("3.999").rounded).toBe("4.00");
    expect(numberToWords("-1234.5").rounded).toBe("-1234.50");
  });
});

describe("wordsToNumber", () => {
  it.each([
    ["One thousand two hundred thirty-four and 56/100", "1234.56"],
    ["One thousand two hundred thirty-four dollars and 56/100", "1234.56"],
    ["five dollars and fifty-six cents", "5.56"],
    ["fifty cents", "0.50"],
    ["one hundred and one", "101"],
    ["ONE HUNDRED ONE", "101"],
    ["a hundred", "100"],
    ["twelve hundred", "1200"],
    ["three point one four", "3.14"],
    ["minus seven", "-7"],
    ["zero", "0"],
    ["forty-five lakh", "4500000"],
    ["Rupees forty-five lakh and paise fifty only", "4500000.50"],
    ["one lakh crore", "1000000000000"],
    ["five thousand crore twenty lakh", "50002000000"],
    ["two million five hundred thousand", "2500000"],
    ["two thousand pounds and five pence", "2000.05"],
    ["fifty rand and 5/100", "50.05"],
  ])("%s -> %s", (text, value) => {
    const r = wordsToNumber(text);
    expect(r.error).toBe("");
    expect(r.value).toBe(value);
  });

  it.each([
    ["one one", /can't follow/],
    ["five twenty", /can't follow/],
    ["hello", /isn't a number word/],
    ["thousand", /needs a number/],
    ["one thousand two thousand", /twice/],
    ["five dollars and one hundred cents", /under 100/],
    ["five and 50/100 and fifty cents", /after the \/100/],
    ["five dollars and fifty cents and 50/100", /twice/],
    ["five dollars and fifty cents and three", /after the end/],
    ["three point fourteen", /one by one/],
    ["five dollars and 50/100 point five", /not both/],
    ["dollars", /No number words/],
  ])("rejects %s", (text, error) => {
    const r = wordsToNumber(text);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(error);
  });

  it("returns a silent blank for empty input", () => {
    expect(wordsToNumber("   ")).toEqual({ ok: false, error: "", value: "" });
  });

  it("reads back every line the converter writes, in every style", () => {
    const samples = [
      "0.01",
      "7",
      "19.99",
      "101",
      "1005.5",
      "4462.50",
      "45000",
      "504000",
      "1234567.89",
      "100000000",
      "-250.75",
      "999999999999999999999.99",
    ];
    const currencies: CurrencyCode[] = ["none", "usd", "gbp", "inr", "aed", "zar"];
    for (const sample of samples) {
      for (const currency of currencies) {
        for (const system of ["international", "indian"] as const) {
          for (const andStyle of ["us", "uk"] as const) {
            const r = numberToWords(sample, { currency, system, andStyle, only: true });
            for (const line of [r.cheque, r.currencyWords].filter(Boolean)) {
              const back = wordsToNumber(line);
              expect(back.error, `${sample} ${currency} ${system} ${andStyle}: ${line}`).toBe("");
              expect(amountsMatch(back.value, r.rounded), line).toBe(true);
            }
            if (!r.words.includes("point")) {
              expect(amountsMatch(wordsToNumber(r.words).value, r.normalized), r.words).toBe(true);
            }
          }
        }
      }
    }
  });
});

describe("amountsMatch", () => {
  it("ignores trailing fraction zeros and leading integer zeros", () => {
    expect(amountsMatch("1234.5", "1234.50")).toBe(true);
    expect(amountsMatch("0100", "100.00")).toBe(true);
    expect(amountsMatch("-0.00", "0")).toBe(true);
  });

  it("tells different amounts apart", () => {
    expect(amountsMatch("1234.56", "1243.56")).toBe(false);
    expect(amountsMatch("-5", "5")).toBe(false);
    expect(amountsMatch("1.5", "15")).toBe(false);
  });
});

describe("defaults and non-string input", () => {
  it("uses English, no currency and international grouping without options", () => {
    const r = numberToWords("1234");
    expect(r.words).toBe("one thousand two hundred thirty-four");
    expect(r.currencyWords).toBe("");
    expect(numberToWords("1234", null as unknown as undefined).words).toBe(r.words);
  });

  it("treats an unknown currency code as no currency", () => {
    const r = numberToWords("5", { currency: "constructor" as CurrencyCode });
    expect(r.ok).toBe(true);
    expect(r.currencyWords).toBe("");
  });

  it("reads a finite number as its decimal string and ignores other types", () => {
    expect(numberToWords(21 as unknown as string).words).toBe("twenty-one");
    expect(numberToWords(undefined as unknown as string).ok).toBe(false);
    expect(numberToWords({} as unknown as string).ok).toBe(false);
    expect(wordsToNumber(null as unknown as string).ok).toBe(false);
  });
});

describe("numberToWords — more currencies, fils and yen", () => {
  it.each([
    ["1.01", "pkr", "one rupee and one paisa"],
    ["2.50", "pkr", "two rupees and fifty paisa"],
    ["2.50", "bdt", "two taka and fifty poisha"],
    ["1.01", "sar", "one riyal and one halala"],
    ["2.50", "qar", "two riyals and fifty dirhams"],
    ["2.50", "ngn", "two naira and fifty kobo"],
    ["1.01", "kes", "one shilling and one cent"],
    ["2.50", "php", "two pesos and fifty centavos"],
    ["1.01", "chf", "one franc and one centime"],
  ] as [string, CurrencyCode, string][])("%s %s -> %s", (input, currency, words) => {
    expect(numberToWords(input, { currency }).currencyWords).toBe(words);
  });

  it("reads three-decimal dinars and rials in fils and baisa", () => {
    const r = numberToWords("1234.5", { currency: "kwd" });
    expect(r.cheque).toBe("one thousand two hundred thirty-four dinars and 500/1000");
    expect(r.currencyWords).toBe(
      "one thousand two hundred thirty-four dinars and five hundred fils",
    );
    expect(r.rounded).toBe("1234.500");
    expect(r.groupedMoney).toBe("1,234.500");
    expect(numberToWords("1.001", { currency: "bhd" }).currencyWords).toBe(
      "one dinar and one fils",
    );
    expect(numberToWords("0.25", { currency: "omr" }).currencyWords).toBe(
      "zero rials and two hundred fifty baisa",
    );
  });

  it("rounds to the currency's own minor unit, carrying into the whole part", () => {
    expect(numberToWords("2.0005", { currency: "kwd" }).rounded).toBe("2.001");
    expect(numberToWords("2.9996", { currency: "kwd" }).rounded).toBe("3.000");
    // Two-decimal currencies keep rounding to cents.
    expect(numberToWords("2.0005", { currency: "usd" }).rounded).toBe("2.00");
  });

  it("writes yen as whole amounts with no fraction", () => {
    const r = numberToWords("1234.5", { currency: "jpy" });
    expect(r.cheque).toBe("one thousand two hundred thirty-five yen");
    expect(r.currencyWords).toBe("one thousand two hundred thirty-five yen");
    expect(r.rounded).toBe("1235");
    expect(r.groupedMoney).toBe("1,235");
    expect(numberToWords("1", { currency: "jpy" }).cheque).toBe("one yen");
    expect(numberToWords("1500", { currency: "jpy", only: true }).cheque).toBe(
      "one thousand five hundred yen only",
    );
  });

  it("declines the new currencies in Russian", () => {
    const ruc = (v: string, currency: CurrencyCode) =>
      numberToWords(v, { lang: "ru", currency }).currencyWords;
    expect(ruc("21.001", "kwd")).toBe("двадцать один динар один филс");
    expect(ruc("2.5", "omr")).toBe("два риала пятьсот байз");
    expect(ruc("22", "jpy")).toBe("двадцать две иены");
    expect(numberToWords("5.5", { lang: "ru", currency: "jpy" }).cheque).toBe("шесть иен");
    expect(ruc("5", "php")).toBe("пять песо");
  });

  it("knows each currency's minor digits", () => {
    expect(currencyMinorDigits("usd")).toBe(2);
    expect(currencyMinorDigits("kwd")).toBe(3);
    expect(currencyMinorDigits("bhd")).toBe(3);
    expect(currencyMinorDigits("omr")).toBe(3);
    expect(currencyMinorDigits("jpy")).toBe(0);
    expect(currencyMinorDigits("none")).toBe(2);
    expect(currencyMinorDigits("constructor" as CurrencyCode)).toBe(2);
  });

  it("strips the new codes and symbols around the figure", () => {
    for (const raw of [
      "KWD 1,250.5",
      "1250.5 kwd",
      "SAR1250.50",
      "¥1,250",
      "₦1,250.5",
      "₱1250.5",
    ]) {
      const r = numberToWords(raw);
      expect(r.ok, raw).toBe(true);
      expect(r.normalized.startsWith("1250"), raw).toBe(true);
    }
  });
});

describe("numberToWords — where the cheque names the currency", () => {
  it("puts the unit before the fraction by default", () => {
    expect(numberToWords("1234.56", { currency: "usd" }).cheque).toBe(
      "one thousand two hundred thirty-four dollars and 56/100",
    );
  });

  it("puts it after the fraction on request", () => {
    const unitAfter = (v: string) =>
      numberToWords(v, { currency: "usd", chequeUnit: "after", only: true }).cheque;
    expect(unitAfter("1234.56")).toBe(
      "one thousand two hundred thirty-four and 56/100 dollars only",
    );
    expect(unitAfter("1.50")).toBe("one and 50/100 dollars only");
    expect(unitAfter("1")).toBe("one and 00/100 dollar only");
    expect(numberToWords("2.5", { currency: "kwd", chequeUnit: "after" }).cheque).toBe(
      "two and 500/1000 dinars",
    );
  });

  it("leaves it out for cheques that print DOLLARS on the line", () => {
    expect(numberToWords("1234.56", { currency: "usd", chequeUnit: "omit" }).cheque).toBe(
      "one thousand two hundred thirty-four and 56/100",
    );
    expect(numberToWords("1500", { currency: "jpy", chequeUnit: "omit" }).cheque).toBe(
      "one thousand five hundred",
    );
  });

  it("ignores the option where it does not apply", () => {
    // The currency-words line and Russian never move the unit.
    const r = numberToWords("1.5", { currency: "usd", chequeUnit: "after" });
    expect(r.currencyWords).toBe("one dollar and fifty cents");
    expect(numberToWords("1.5", { lang: "ru", currency: "rub", chequeUnit: "after" }).cheque).toBe(
      "один рубль 50 копеек",
    );
    expect(numberToWords("1.5", { currency: "usd", chequeUnit: "bogus" as "after" }).cheque).toBe(
      "one dollar and 50/100",
    );
  });
});

describe("wordsToNumber — fils and thousandths", () => {
  it("reads /1000 fractions and fils up to 999", () => {
    expect(wordsToNumber("one thousand dinars and 250/1000").value).toBe("1000.250");
    expect(wordsToNumber("two dinars and 5/1000", { minorDigits: 3 }).value).toBe("2.005");
    expect(
      wordsToNumber("one thousand dinars and two hundred fifty fils", { minorDigits: 3 }).value,
    ).toBe("1000.250");
  });

  it("keeps the cents limit at 100 by default", () => {
    expect(wordsToNumber("one dollar and two hundred fifty cents").error).toBe(
      "The cents must be under 100.",
    );
    expect(wordsToNumber("one dinar and one thousand fils", { minorDigits: 3 }).error).toBe(
      "The cents must be under 1000.",
    );
  });

  it("rejects a numerator too long for its denominator", () => {
    expect(wordsToNumber("one dollar and 250/100").ok).toBe(false);
    expect(wordsToNumber("one dollar and 56/100 and 5/1000").error).toBe(
      "The cents are written twice.",
    );
  });

  it("round-trips every cheque form for every currency", () => {
    const codes: CurrencyCode[] = [
      "usd",
      "pkr",
      "bdt",
      "sar",
      "qar",
      "kwd",
      "bhd",
      "omr",
      "ngn",
      "kes",
      "php",
      "jpy",
      "chf",
    ];
    for (const currency of codes) {
      for (const chequeUnit of ["before", "after", "omit"] as const) {
        for (const sample of ["0.5", "1", "21.07", "1234.5", "4500000.999"]) {
          const r = numberToWords(sample, { currency, chequeUnit, only: true });
          const minorDigits = currencyMinorDigits(currency);
          for (const line of [r.cheque, r.currencyWords]) {
            const back = wordsToNumber(line, { minorDigits });
            expect(back.error, `${sample} ${currency} ${chequeUnit}: ${line}`).toBe("");
            expect(amountsMatch(back.value, r.rounded), `${currency}: ${line}`).toBe(true);
          }
        }
      }
    }
  });
});

describe("numberToWords — Russian cases", () => {
  const inCase = (v: string, ruCase: RuCase, currency: CurrencyCode = "rub") =>
    numberToWords(v, { lang: "ru", currency, ruCase });
  const all = (v: string) => RU_CASES.map((c) => inCase(v, c, "none").words);

  it.each([
    ["1", "один", "одного", "одному", "один", "одним", "одном"],
    ["2", "два", "двух", "двум", "два", "двумя", "двух"],
    ["3", "три", "трёх", "трём", "три", "тремя", "трёх"],
    ["4", "четыре", "четырёх", "четырём", "четыре", "четырьмя", "четырёх"],
    ["5", "пять", "пяти", "пяти", "пять", "пятью", "пяти"],
    ["8", "восемь", "восьми", "восьми", "восемь", "восемью", "восьми"],
    ["13", "тринадцать", "тринадцати", "тринадцати", "тринадцать", "тринадцатью", "тринадцати"],
    ["40", "сорок", "сорока", "сорока", "сорок", "сорока", "сорока"],
    ["50", "пятьдесят", "пятидесяти", "пятидесяти", "пятьдесят", "пятьюдесятью", "пятидесяти"],
    [
      "80",
      "восемьдесят",
      "восьмидесяти",
      "восьмидесяти",
      "восемьдесят",
      "восемьюдесятью",
      "восьмидесяти",
    ],
    ["90", "девяносто", "девяноста", "девяноста", "девяносто", "девяноста", "девяноста"],
    ["100", "сто", "ста", "ста", "сто", "ста", "ста"],
    ["200", "двести", "двухсот", "двумстам", "двести", "двумястами", "двухстах"],
    ["300", "триста", "трёхсот", "трёмстам", "триста", "тремястами", "трёхстах"],
    ["400", "четыреста", "четырёхсот", "четырёмстам", "четыреста", "четырьмястами", "четырёхстах"],
    ["500", "пятьсот", "пятисот", "пятистам", "пятьсот", "пятьюстами", "пятистах"],
    ["800", "восемьсот", "восьмисот", "восьмистам", "восемьсот", "восемьюстами", "восьмистах"],
    ["0", "ноль", "нуля", "нулю", "ноль", "нулём", "нуле"],
    [
      "1000",
      "одна тысяча",
      "одной тысячи",
      "одной тысяче",
      "одну тысячу",
      "одной тысячей",
      "одной тысяче",
    ],
    [
      "2000000",
      "два миллиона",
      "двух миллионов",
      "двум миллионам",
      "два миллиона",
      "двумя миллионами",
      "двух миллионах",
    ],
  ])("declines %s", (digits, ...forms) => {
    expect(all(digits)).toEqual(forms);
  });

  it("declines every part of a compound together with the currency", () => {
    expect(inCase("1234.56", "gen").cheque).toBe(
      "одной тысячи двухсот тридцати четырёх рублей 56 копеек",
    );
    expect(inCase("1234.56", "dat").currencyWords).toBe(
      "одной тысяче двумстам тридцати четырём рублям пятидесяти шести копейкам",
    );
    expect(inCase("21.21", "acc").currencyWords).toBe("двадцать один рубль двадцать одну копейку");
    expect(inCase("21.21", "ins").currencyWords).toBe(
      "двадцатью одним рублём двадцатью одной копейкой",
    );
    expect(inCase("3887654", "ins").currencyWords).toBe(
      "тремя миллионами восемьюстами восемьюдесятью семью тысячами шестьюстами пятьюдесятью четырьмя рублями",
    );
    expect(inCase("22", "prep").cheque).toBe("двадцати двух рублях 00 копеек");
    expect(inCase("21000", "acc").currencyWords).toBe("двадцать одну тысячу рублей");
  });

  it("keeps the genitive plural after a round thousand, whatever the case", () => {
    expect(inCase("5000", "dat").currencyWords).toBe("пяти тысячам рублей");
    expect(inCase("1000000", "ins").currencyWords).toBe("одним миллионом рублей");
    expect(inCase("5100", "dat").currencyWords).toBe("пяти тысячам ста рублям");
    expect(inCase("0.5", "dat").currencyWords).toBe("нулю рублей пятидесяти копейкам");
  });

  it("declines each currency on its own pattern", () => {
    expect(inCase("2", "ins", "uah").currencyWords).toBe("двумя гривнами");
    expect(inCase("1", "acc", "uah").currencyWords).toBe("одну гривну");
    expect(inCase("2", "dat", "eur").currencyWords).toBe("двум евро");
    expect(inCase("1.01", "ins", "usd").currencyWords).toBe("одним долларом одним центом");
    expect(inCase("2", "dat", "inr").currencyWords).toBe("двум рупиям");
    expect(inCase("1", "ins", "inr").currencyWords).toBe("одной рупией");
    expect(inCase("1", "dat", "byn").currencyWords).toBe("одному белорусскому рублю");
    expect(inCase("2", "nom", "byn").currencyWords).toBe("два белорусских рубля");
    expect(inCase("1", "gen", "byn").currencyWords).toBe("одного белорусского рубля");
    expect(inCase("5", "ins", "byn").currencyWords).toBe("пятью белорусскими рублями");
    expect(inCase("1", "ins", "cny").currencyWords).toBe("одним юанем");
    expect(inCase("3", "dat", "cny").currencyWords).toBe("трём юаням");
    expect(inCase("5", "gen", "bdt").currencyWords).toBe("пяти така");
  });

  it("declines decimals", () => {
    expect(inCase("1.5", "gen", "none").words).toBe("одной целой пяти десятых");
    expect(inCase("2.21", "ins", "none").words).toBe("двумя целыми двадцатью одной сотой");
    expect(inCase("1.1", "acc", "none").words).toBe("одну целую одну десятую");
  });

  it("falls back to the nominative for an unknown case and ignores it in English", () => {
    expect(inCase("2", "bogus" as RuCase).cheque).toBe("два рубля 00 копеек");
    expect(numberToWords("2", { ruCase: "gen" }).words).toBe("two");
  });
});

describe("numberToWords — contract line, zero kopecks, payment-order figure", () => {
  const rub = (v: string, extra: NumberToWordsOptions = {}) =>
    numberToWords(v, { lang: "ru", currency: "rub", ...extra });
  const line = (v: string, extra: NumberToWordsOptions = {}) => {
    const { contract } = rub(v, extra);
    return contract ? contractLine(contract) : "";
  };

  it("puts the words in brackets between the figure and the unit", () => {
    expect(line("1234.56")).toBe("1 234 (Одна тысяча двести тридцать четыре) рубля 56 копеек");
    expect(line("50000")).toBe("50 000 (Пятьдесят тысяч) рублей 00 копеек");
    expect(line("0.07")).toBe("0 (Ноль) рублей 07 копеек");
    expect(line("-21")).toBe("−21 (Минус двадцать один) рубль 00 копеек");
    expect(line("1000000", { currency: "byn" })).toBe(
      "1 000 000 (Один миллион) белорусских рублей 00 копеек",
    );
    expect(line("2", { ruCase: "gen" })).toBe("2 (Двух) рублей 00 копеек");
  });

  it("is absent without a currency and in English", () => {
    expect(rub("5", { currency: "none" }).contract).toBeNull();
    expect(numberToWords("5", { currency: "usd" }).contract).toBeNull();
  });

  it("capitalises the words, and the unit only in title and upper case", () => {
    const { contract } = rub("2");
    if (!contract) throw new Error("no contract");
    expect(contractLine(contract, "lower")).toBe("2 (два) рубля 00 копеек");
    expect(contractLine(contract, "upper")).toBe("2 (ДВА) РУБЛЯ 00 КОПЕЕК");
    expect(contractLine(contract, "title")).toBe("2 (Два) Рубля 00 Копеек");
  });

  it("leaves «00 копеек» out on request, but never real kopecks", () => {
    expect(rub("45000", { omitZeroMinor: true }).cheque).toBe("сорок пять тысяч рублей");
    expect(line("45000", { omitZeroMinor: true })).toBe("45 000 (Сорок пять тысяч) рублей");
    expect(rub("1.05", { omitZeroMinor: true }).cheque).toBe("один рубль 05 копеек");
  });

  it("writes field 7 of a paper payment order the way 762-П asks", () => {
    expect(rub("1234.56").bankFigure).toBe("1234-56");
    expect(rub("45000").bankFigure).toBe("45000-00");
    expect(rub("45000", { omitZeroMinor: true }).bankFigure).toBe("45000=");
    expect(rub("-5").bankFigure).toBe("");
    expect(rub("5", { currency: "usd" }).bankFigure).toBe("");
  });
});

describe("numberToWords — Russian ordinals", () => {
  it.each([
    ["0", "нулевой"],
    ["1", "первый"],
    ["3", "третий"],
    ["4", "четвёртый"],
    ["7", "седьмой"],
    ["8", "восьмой"],
    ["10", "десятый"],
    ["13", "тринадцатый"],
    ["21", "двадцать первый"],
    ["40", "сороковой"],
    ["90", "девяностый"],
    ["99", "девяносто девятый"],
    ["100", "сотый"],
    ["111", "сто одиннадцатый"],
    ["200", "двухсотый"],
    ["360", "триста шестидесятый"],
    ["500", "пятисотый"],
    ["1000", "тысячный"],
    ["1234", "тысяча двести тридцать четвёртый"],
    ["2000", "двухтысячный"],
    ["2026", "две тысячи двадцать шестой"],
    ["21000", "двадцатиоднотысячный"],
    ["25000", "двадцатипятитысячный"],
    ["40000", "сорокатысячный"],
    ["90000", "девяностотысячный"],
    ["100000", "стотысячный"],
    ["113000", "стотринадцатитысячный"],
    ["200000", "двухсоттысячный"],
    ["1000000", "миллионный"],
    ["1100000", "миллион стотысячный"],
    ["5000000", "пятимиллионный"],
  ])("%s is %s", (digits, want) => {
    expect(numberToWords(digits, { lang: "ru" }).ordinal).toBe(want);
  });

  it("is blank for fractions and negatives", () => {
    expect(numberToWords("1,5", { lang: "ru" }).ordinal).toBe("");
    expect(numberToWords("-3", { lang: "ru" }).ordinal).toBe("");
  });
});

describe("numberToWords — Russian units pasted with the figure", () => {
  it.each([
    ["1 234,56 руб.", "1234.56"],
    ["1234 рубля", "1234"],
    ["5000 тенге", "5000"],
    ["700 р.", "700"],
    ["700р", "700"],
    ["1 234 руб. 56 коп.", "1234.56"],
    ["5 рублей 5 копеек", "5.05"],
    ["12 500,00 ₸", "12500"],
    ["300 BYN", "300"],
  ])("reads %s", (raw, want) => {
    expect(numberToWords(raw, { lang: "ru" }).normalized).toBe(want);
  });

  it("still refuses other words and does not touch English", () => {
    expect(numberToWords("5 рубанков", { lang: "ru" }).errorCode).toBe("chars");
    expect(numberToWords("руб.", { lang: "ru" }).ok).toBe(false);
    expect(numberToWords("1,5 руб. 5 коп.", { lang: "ru" }).ok).toBe(false);
    expect(numberToWords("5 руб.").ok).toBe(false);
  });
});

describe("vatInWords", () => {
  const vat = (v: string, mode: VatMode, rate: number, extra: NumberToWordsOptions = {}) =>
    vatInWords(v, { currency: "rub", mode, rate, ...extra });

  it("takes the tax out of an amount that already contains it", () => {
    expect(vat("122", "included", 22)).toEqual({
      ok: true,
      net: "100.00",
      tax: "22.00",
      gross: "122.00",
      line: "сто двадцать два рубля 00 копеек, в том числе НДС 22% — двадцать два рубля 00 копеек",
    });
    const r = vat("1234,56", "included", 22);
    expect([r.net, r.tax]).toEqual(["1011.93", "222.63"]);
  });

  it("adds the tax on top", () => {
    const r = vat("1000", "added", 22);
    expect([r.net, r.tax, r.gross]).toEqual(["1000.00", "220.00", "1220.00"]);
    expect(r.line).toBe(
      "одна тысяча двести двадцать рублей 00 копеек, в том числе НДС 22% — двести двадцать рублей 00 копеек",
    );
  });

  it("rounds to the kopeck once, so the parts always add up", () => {
    const kopecks = (s: string) => BigInt(s.replace(".", ""));
    for (const rate of [5, 7, 10, 16, 20, 22]) {
      for (let k = 1; k < 4000; k += 37) {
        const v = (k / 100).toFixed(2);
        for (const mode of ["included", "added"] as const) {
          const r = vat(v, mode, rate);
          expect(kopecks(r.net) + kopecks(r.tax)).toBe(kopecks(r.gross));
        }
      }
    }
    expect(vat("0.01", "included", 22).tax).toBe("0.00");
    expect(vat("0.03", "included", 22).tax).toBe("0.01");
  });

  it("keeps every digit of a large amount and the minus of a correction", () => {
    expect(vat("122000000000000000000", "included", 22).tax).toBe("22000000000000000000.00");
    const r = vat("-122", "included", 22);
    expect([r.net, r.tax, r.gross]).toEqual(["-100.00", "-22.00", "-122.00"]);
  });

  it("follows the case of the main amount and the zero-kopeck option", () => {
    expect(vat("122", "included", 22, { ruCase: "gen", omitZeroMinor: true }).line).toBe(
      "ста двадцати двух рублей, в том числе НДС 22% — двадцать два рубля",
    );
  });

  it("works in whole-unit and three-digit currencies", () => {
    expect(vat("122", "included", 22, { currency: "jpy" }).tax).toBe("22");
    expect(vat("1.22", "included", 22, { currency: "kwd" }).tax).toBe("0.220");
  });

  it("refuses bad rates, bad input and a missing currency", () => {
    for (const rate of [0, -5, 100, 7.5, Number.NaN]) {
      expect(vat("100", "included", rate).ok, String(rate)).toBe(false);
    }
    expect(vat("abc", "included", 22).ok).toBe(false);
    expect(vat("100", "included", 22, { currency: "none" }).ok).toBe(false);
    expect(vat("999999999999999999999", "added", 22).ok).toBe(false);
  });
});

describe("ruWordsToNumber", () => {
  it.each([
    ["тринадцать", "13"],
    ["Одна тысяча двести тридцать четыре рубля 56 копеек", "1234.56"],
    ["одна тысяча двести тридцать четыре рубля пятьдесят шесть копеек", "1234.56"],
    ["1 234 (Одна тысяча двести тридцать четыре) рубля 56 копеек", "1234.56"],
    ["1 234,56 руб. (Одна тысяча двести тридцать четыре рубля 56 копеек)", "1234.56"],
    ["сто двадцать два рубля 00 копеек, в том числе НДС 22% — двадцать два рубля", "122.00"],
    ["Пятьсот рублей, НДС не облагается", "500"],
    ["тысяча", "1000"],
    ["миллион двести тысяч", "1200000"],
    ["пять тыс. руб.", "5000"],
    ["не более двухсот тысяч рублей", "200000"],
    ["к одной тысяче ста рублям", "1100"],
    ["восьмьюдесятью рублями", "80"],
    ["четырех рублей", "4"],
    ["четырёх рублей", "4"],
    ["пятьдесят копеек", "0.50"],
    ["ноль рублей 07 копеек", "0.07"],
    ["минус пять", "-5"],
    ["одна целая пять десятых", "1.5"],
    ["ноль целых сто двадцать пять тысячных", "0.125"],
    ["одна целая пять десятых рубля", "1.5"],
    ["два белорусских рубля 10 копеек", "2.10"],
    ["сто долларов США", "100"],
  ])("reads %s", (text, want) => {
    expect(ruWordsToNumber(text)).toEqual({ ok: true, error: "", value: want });
  });

  it.each([
    ["пять двадцать", "не может стоять"],
    ["десять пять", "не может стоять"],
    ["сто двести", "не может стоять"],
    ["две тысячи три тысячи", "не может стоять"],
    ["тысяча миллион", "не может стоять"],
    ["ноль пять", "не может стоять"],
    ["одинадцать рублей", "такого числительного нет"],
    ["рублей", "нет числа"],
    ["сто рублей 5", "не хватает"],
    ["сто рублей сто копеек", "меньше 100"],
    ["сто рублей 50 копеек пять", "лишнее слово"],
    ["5 рублей", "запишите сумму словами"],
    ["одна целая", "После «целых»"],
    ["одна целая двенадцать десятых", "Числитель"],
    ["сто рублей пять рублей", "не на месте"],
    ["пять минус", "не на месте"],
    ["и", "нет числительных"],
  ])("refuses %s", (text, want) => {
    const r = ruWordsToNumber(text);
    expect(r.ok).toBe(false);
    expect(r.error).toContain(want);
  });

  it("returns a silent blank for empty and non-string input", () => {
    for (const v of ["", "   ", "—", undefined, 5]) {
      expect(ruWordsToNumber(v as string)).toEqual({ ok: false, error: "", value: "" });
    }
  });

  it("reads back every line the converter writes, in every case and currency", () => {
    const codes: CurrencyCode[] = [
      "none",
      "rub",
      "byn",
      "kzt",
      "kgs",
      "uzs",
      "uah",
      "usd",
      "eur",
      "gbp",
      "cny",
      "inr",
      "kwd",
    ];
    const amounts = [
      "0",
      "0.07",
      "1",
      "2.02",
      "11.11",
      "21.21",
      "40",
      "90.5",
      "114",
      "200",
      "378.99",
      "1000",
      "1001",
      "5000",
      "21000.01",
      "445689",
      "1000000",
      "-12345678.9",
      "900000000000",
      "999999999999999999999.99",
    ];
    for (const currency of codes) {
      const minorDigits = currencyMinorDigits(currency);
      for (const ruCase of RU_CASES) {
        for (const amount of amounts) {
          const r = numberToWords(amount, { lang: "ru", currency, ruCase });
          const lines = [r.words];
          if (currency !== "none") lines.push(r.cheque, r.currencyWords);
          if (r.contract) lines.push(contractLine(r.contract));
          for (const text of lines) {
            const back = ruWordsToNumber(applyTextCase(text, "upper"), { minorDigits });
            expect(back.error, text).toBe("");
            expect(amountsMatch(back.value, amount), `${text} → ${back.value}`).toBe(true);
          }
        }
      }
    }
  });

  it("reads back decimals with up to twenty places", () => {
    for (let places = 1; places <= 20; places++) {
      const v = `3.${"0".repeat(places - 1)}7`;
      for (const ruCase of RU_CASES) {
        const { words } = numberToWords(v, { lang: "ru", ruCase });
        expect(ruWordsToNumber(words).value, words).toBe(v);
      }
    }
  });
});
