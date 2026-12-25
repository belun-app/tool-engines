import { describe, expect, it } from "vitest";
import {
  ECB_CODES,
  HISTORY_START,
  POPULAR_CURRENCIES,
  PROVIDERS,
  TABLE_AMOUNTS,
  WIDE_HISTORY_START,
  WITHDRAWN,
  checkDate,
  conversionRows,
  convertCurrency,
  currenciesOf,
  currencyName,
  formatAmount,
  formatRate,
  formatTableDate,
  hasRatesBeforeReplacement,
  isCurrencyOn,
  isIsoDate,
  parseAmount,
  parseRates,
  pickCurrency,
  rateSources,
  restoreOldUnits,
  todayIso,
  utcTodayIso,
} from "./currency-converter.js";

// No network: rates are given inline. fetch lives in the mount, not the engine.
const RATES = { USD: 1, EUR: 0.8, GBP: 0.5, JPY: 150, VND: 26000 };
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("dates and sources", () => {
  it("accepts only real YYYY-MM-DD dates", () => {
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2023-02-29")).toBe(false);
    expect(isIsoDate("2024-13-01")).toBe(false);
    expect(isIsoDate("20.12.2026")).toBe(false);
    expect(isIsoDate(20261220)).toBe(false);
    expect(checkDate("1998-12-31")).toBe("too-early");
    expect(checkDate(HISTORY_START)).toBe("ok");
    expect(checkDate("")).toBe("invalid");
  });

  it("gives the local calendar date for today", () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("dates 'the latest table' in UTC, the way the tables are dated", () => {
    // 20 Dec 2026, 21:00 in New York is already 21 Dec in UTC: 20 Dec has its own table.
    expect(utcTodayIso(new Date(Date.UTC(2026, 11, 21, 2, 0)))).toBe("2026-12-21");
    expect(rateSources("2026-12-20", "2026-12-21")[0].url).toContain("currency-api@2026-12-20/");
  });

  it("skips the pages.dev mirror for the days it does not have (before 6 March 2024)", () => {
    const today = "2026-12-21";
    expect(rateSources("2024-03-02", today).map((x) => x.provider)).toEqual([
      "exchange-api",
      "ecb",
    ]);
    expect(rateSources("2024-03-05", today)).toHaveLength(2);
    expect(rateSources("2024-03-06", today)[1].url).toBe(
      "https://2024-03-06.currency-api.pages.dev/v1/currencies/usd.min.json",
    );
  });

  it("asks for the latest table today and in the future, mirrors first", () => {
    const today = "2026-12-21";
    for (const d of [today, "2027-01-01"]) {
      const s = rateSources(d, today);
      expect(s.map((x) => x.provider)).toEqual(["exchange-api", "exchange-api", "er-api", "ecb"]);
      expect(s[0].url).toBe(
        "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json",
      );
      expect(s[1].url).toBe("https://latest.currency-api.pages.dev/v1/currencies/usd.min.json");
      expect(s[3].url).toBe("https://api.frankfurter.dev/v1/latest?base=USD");
    }
  });

  it("asks for the table of a past date (wide history from 2 March 2024, ECB before)", () => {
    const today = "2026-12-21";
    const wide = rateSources("2025-06-30", today);
    expect(wide.map((x) => x.provider)).toEqual(["exchange-api", "exchange-api", "ecb"]);
    expect(wide[0].url).toContain("currency-api@2025-06-30/");
    expect(wide[1].url).toContain("//2025-06-30.currency-api.pages.dev/");
    expect(wide[2].url).toBe("https://api.frankfurter.dev/v1/2025-06-30?base=USD");
    expect(rateSources(WIDE_HISTORY_START, today)[0].provider).toBe("exchange-api");
    expect(rateSources("2024-03-01", today)).toEqual([
      { provider: "ecb", url: "https://api.frankfurter.dev/v1/2024-03-01?base=USD" },
    ]);
    expect(rateSources("1998-12-31", today)).toEqual([]);
    expect(rateSources("not a date", today)).toEqual([]);
  });

  it("names every provider with a link", () => {
    for (const p of Object.values(PROVIDERS)) expect(p.url).toMatch(/^https:\/\//);
  });
});

describe("parseRates", () => {
  it("reads the Exchange API shape (lower-case codes under the base key)", () => {
    expect(
      parseRates({
        date: "2026-12-20",
        usd: { usd: 1, eur: 0.93, btc: 0.00001, bad: -1, "1inch": 3 },
      }),
    ).toEqual({ rates: { USD: 1, EUR: 0.93, BTC: 0.00001 }, date: "2026-12-20" });
  });

  it("reads open.er-api.com and dates the table by its UTC update time", () => {
    expect(
      parseRates({
        base_code: "USD",
        time_last_update_unix: 1797811351, // Mon, 21 Dec 2026 00:02:31 +0000
        time_last_update_utc: "Mon, 21 Dec 2026 00:02:31 +0000",
        rates: { USD: 1, EUR: 0.9, BAD: -1, xyz: 2, ZZZ: "abc", RUB: "95.5" },
      }),
    ).toEqual({ rates: { USD: 1, EUR: 0.9, XYZ: 2, RUB: 95.5 }, date: "2026-12-21" });
  });

  it("adds the missing base currency for the frankfurter shape", () => {
    expect(parseRates({ base: "EUR", date: "2026-11-13", rates: { USD: 1.1 } })).toEqual({
      rates: { USD: 1.1, EUR: 1 },
      date: "2026-11-13",
    });
  });

  it("puts ECB tables before 2005 back in TRL and ROL (Frankfurter rescales them)", () => {
    // Frankfurter on 1999-01-04: TRY 0.31578 and RON 1.1121 per USD, i.e. TRL 315,780, ROL 11,121.
    const t = parseRates({
      base: "USD",
      date: "1999-01-04",
      rates: { EUR: 0.84825, RON: 1.1121, TRY: 0.31578 },
    });
    expect(Object.keys(t.rates).sort()).toEqual(["EUR", "ROL", "TRL", "USD"]);
    expect(t.rates.TRL).toBeCloseTo(315780, 6);
    expect(t.rates.ROL).toBeCloseTo(11121, 6);
    expect(convertCurrency(1_000_000, "TRL", "USD", t.rates).converted).toBeCloseTo(3.1668, 3);
    expect(currenciesOf(t)).toEqual(["EUR", "ROL", "TRL", "USD"]);
    // TRY from 2005-01-01, RON from 2005-07-01.
    const mid = restoreOldUnits({ date: "2005-03-01", rates: { USD: 1, TRY: 1.3, RON: 2.9 } });
    expect(mid.rates).toEqual({ USD: 1, TRY: 1.3, ROL: 29000 });
    const late = { date: "2005-07-01", rates: { USD: 1, TRY: 1.3, RON: 2.9 } };
    expect(restoreOldUnits(late)).toBe(late);
  });

  it("returns an empty table for malformed input", () => {
    const empty = { rates: {}, date: "" };
    expect(parseRates(null)).toEqual(empty);
    expect(parseRates("x")).toEqual(empty);
    expect(parseRates([])).toEqual(empty);
    expect(parseRates({})).toEqual(empty);
    expect(parseRates({ rates: 5 })).toEqual(empty);
    expect(parseRates({ rates: {}, base: "eur" })).toEqual(empty);
    expect(parseRates({ date: "2026-01-01", usd: { eur: "x" } })).toEqual(empty);
    expect(parseRates({ rates: { EUR: 1 }, date: "2026-02-30" }).date).toBe("");
  });
});

describe("which currencies a date has", () => {
  it("drops withdrawn currencies from their successor's first day", () => {
    expect(isCurrencyOn("HRK", "2022-12-31")).toBe(true);
    expect(isCurrencyOn("HRK", "2023-01-01")).toBe(false);
    expect(isCurrencyOn("BGN", "2025-12-31")).toBe(true);
    expect(isCurrencyOn("BGN", "2026-12-20")).toBe(false);
    expect(isCurrencyOn("SLL", "2026-12-20")).toBe(false);
    expect(isCurrencyOn("ZWL", "2026-12-20")).toBe(false);
    expect(isCurrencyOn("ANG", "2026-12-20")).toBe(false);
    expect(isCurrencyOn("ANG", "2025-01-02")).toBe(true);
    expect(isCurrencyOn("LTL", "2010-05-04")).toBe(true);
  });

  it("drops successors before they existed, coins, metals and unknown codes", () => {
    expect(isCurrencyOn("XCG", "2025-01-02")).toBe(false);
    expect(isCurrencyOn("XCG", "2026-12-20")).toBe(true);
    expect(isCurrencyOn("ZWG", "2024-03-02")).toBe(false);
    for (const code of ["BTC", "ETH", "XAU", "XAG", "MXV", "ADA", "QQQ"]) {
      expect(isCurrencyOn(code, "2026-12-20")).toBe(false);
    }
  });

  it("lists a table's currencies sorted and filtered for its date", () => {
    const table = {
      date: "2026-12-20",
      rates: { USD: 1, HRK: 7, EUR: 0.9, BTC: 0.00001, XCG: 1.79, ANG: 1.79, BGN: 1.8 },
    };
    expect(currenciesOf(table)).toEqual(["EUR", "USD", "XCG"]);
    expect(currenciesOf({ ...table, date: "2022-06-01" })).toEqual([
      "ANG",
      "BGN",
      "EUR",
      "HRK",
      "USD",
    ]);
  });

  it("knows which replaced currencies some source can serve", () => {
    const served = Object.keys(WITHDRAWN).filter(hasRatesBeforeReplacement);
    expect(served).toEqual([
      "GRD",
      "TRL",
      "ROL",
      "SIT",
      "CYP",
      "MTL",
      "SKK",
      "EEK",
      "LVL",
      "LTL",
      "HRK",
      "ZWL",
      "ANG",
      "BGN",
    ]);
    for (const code of ["ZMK", "BYR", "MRO", "STD", "VEF", "CUC", "SLL", "USD", "XYZ"]) {
      expect(hasRatesBeforeReplacement(code), code).toBe(false);
    }
    // An ECB code is either a current currency or a replaced one: nothing the page would drop.
    for (const code of ECB_CODES) {
      expect(isCurrencyOn(code, "2026-12-20") || Object.hasOwn(WITHDRAWN, code), code).toBe(true);
    }
  });

  it("every withdrawn code names a successor that is a current currency", () => {
    for (const [code, w] of Object.entries(WITHDRAWN)) {
      expect(isCurrencyOn(w.successor, "2026-12-20"), code).toBe(true);
    }
  });

  it("picks a replacement when the wanted currency is not in the table", () => {
    const ecb = ["EUR", "GBP", "JPY", "USD"];
    expect(pickCurrency(ecb, "RUB", POPULAR_CURRENCIES.ru, "USD")).toBe("EUR");
    expect(pickCurrency(ecb, "GBP", POPULAR_CURRENCIES.ru, "USD")).toBe("GBP");
    expect(pickCurrency(["USD"], "RUB", ["USD"], "USD")).toBe("USD");
    expect(pickCurrency([], "RUB", [])).toBe("");
  });
});

describe("names", () => {
  it("names the codes Intl leaves bare", () => {
    for (const code of [
      "TRL",
      "ROL",
      "CLF",
      "CNH",
      "FOK",
      "GGP",
      "IMP",
      "JEP",
      "KID",
      "SLE",
      "TVD",
      "XCG",
      "ZWG",
    ]) {
      expect(currencyName(code), code).not.toBe(code);
      expect(currencyName(code, "ru"), code).not.toBe(code);
    }
    expect(currencyName("CNH")).toBe("Chinese Yuan (offshore)");
    expect(currencyName("XCG", "ru")).toBe("карибский гульден");
  });

  it("uses Intl for the rest and falls back to the code", () => {
    expect(currencyName("EUR")).toBe("Euro");
    expect(currencyName("USD", "ru")).toBe("доллар США");
    expect(currencyName("not-a-code")).toBe("not-a-code");
    // Russian names start in lower case, as in Russian prose; abbreviations stay.
    expect(currencyName("LTL", "ru-RU")).toBe("литовский лит");
    expect(currencyName("XDR", "ru")).toMatch(/^СДР/);
  });
});

describe("parseAmount", () => {
  it("reads both number styles", () => {
    expect(parseAmount("1 234,5", "ru")).toEqual({ ok: true, value: 1234.5 });
    expect(parseAmount("1,234.5", "en")).toEqual({ ok: true, value: 1234.5 });
    expect(parseAmount("0", "en")).toEqual({ ok: true, value: 0 });
  });

  it("says why an amount is rejected", () => {
    expect(parseAmount("-50", "en")).toEqual({ ok: false, error: "negative" });
    expect(parseAmount("abc", "en")).toEqual({ ok: false, error: "invalid" });
    expect(parseAmount("1e3", "en")).toEqual({ ok: false, error: "invalid" });
    expect(parseAmount("  ", "ru")).toEqual({ ok: false, error: "empty" });
  });
});

describe("convertCurrency", () => {
  it("converts through the common base (cross rate = to / from)", () => {
    const r = convertCurrency(100, "EUR", "GBP", RATES);
    expect(r.rate).toBeCloseTo(0.625, 12);
    expect(r.inverseRate).toBeCloseTo(1.6, 12);
    expect(r.converted).toBeCloseTo(62.5, 10);
    expect(r).not.toHaveProperty("error");
  });

  it("is exactly the identity for the same currency", () => {
    expect(convertCurrency(42.1, "JPY", "JPY", RATES)).toMatchObject({ converted: 42.1, rate: 1 });
  });

  it("keeps the rate when the amount is invalid", () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = convertCurrency(bad, "USD", "EUR", RATES);
      expect(r.error).toBe("invalid-amount");
      expect(r.rate).toBeCloseTo(0.8, 12);
      expect(r.inverseRate).toBeCloseTo(1.25, 12);
      expect(Number.isNaN(r.converted)).toBe(true);
    }
  });

  it("names the code that has no rate", () => {
    expect(convertCurrency(1, "USD", "XXX", RATES)).toMatchObject({
      error: "unknown-currency",
      unknownCurrency: "XXX",
      rate: 0,
    });
    expect(convertCurrency(1, "XXX", "USD", RATES).unknownCurrency).toBe("XXX");
    expect(convertCurrency(1, "constructor", "USD", RATES).error).toBe("unknown-currency");
    expect(convertCurrency(1, "USD", "EUR", null as unknown as Record<string, number>).error).toBe(
      "unknown-currency",
    );
  });
});

describe("quick table", () => {
  it("converts the round amounts at the rate", () => {
    const rows = conversionRows(0.8);
    expect(rows.map((r) => r.amount)).toEqual(TABLE_AMOUNTS);
    expect(rows[5]).toEqual({ amount: 100, converted: 80 });
    expect(conversionRows(0)).toEqual([]);
    expect(conversionRows(Number.NaN)).toEqual([]);
  });
});

describe("formatting", () => {
  it("formats amounts with the currency code in the page locale", () => {
    expect(norm(formatAmount(1234.5, "USD"))).toBe("USD 1,234.50");
    expect(norm(formatAmount(1234.5, "RUB", "ru"))).toBe("1 234,50 RUB");
    expect(formatAmount(Number.NaN, "USD")).toBe("—");
    expect(norm(formatAmount(1234.567, "??"))).toBe("1,234.57 ??");
  });

  it("shows significant digits below one cent instead of 0.00", () => {
    const vnd = convertCurrency(1, "VND", "USD", RATES).converted; // 1/26000
    expect(norm(formatAmount(vnd, "USD"))).toBe("USD 0.0000385");
    expect(norm(formatAmount(0.004 * 0.8, "EUR"))).toBe("EUR 0.0032");
    expect(norm(formatAmount(0.0032, "EUR", "ru"))).toBe("0,0032 EUR");
    expect(norm(formatAmount(0, "EUR"))).toBe("EUR 0.00");
  });

  it("does not round a fraction of a yen or won to zero; the quick table grows", () => {
    // IDR→JPY at 0.0094: 5, 10, 25 and 50 IDR used to show "JPY 0".
    const rows = conversionRows(0.0094).map((r) => norm(formatAmount(r.converted, "JPY")));
    expect(rows.slice(0, 7)).toEqual([
      "JPY 0.0094",
      "JPY 0.047",
      "JPY 0.094",
      "JPY 0.235",
      "JPY 0.47",
      "JPY 0.94",
      "JPY 2",
    ]);
    expect(norm(formatAmount(0.107, "JPY"))).toBe("JPY 0.107"); // 1 KRW
    expect(norm(formatAmount(150, "JPY"))).toBe("JPY 150");
    expect(norm(formatAmount(0.0005, "KWD"))).toBe("KWD 0.0005");
    expect(norm(formatAmount(0.005, "KWD"))).toBe("KWD 0.005");
  });

  it("formats rates with 4 decimals above 1 and 4 significant digits below", () => {
    expect(formatRate(150.123456)).toBe("150.1235");
    expect(formatRate(0.0066666)).toBe("0.006667");
    expect(formatRate(0.0066666, "ru")).toBe("0,006667");
    expect(formatRate(0)).toBe("—");
    expect(formatRate(Number.NaN)).toBe("—");
  });

  it("writes the table date for people, not the raw API string", () => {
    expect(formatTableDate("2026-12-02", "en-US")).toBe("December 2, 2026");
    expect(formatTableDate("2026-12-02", "ru-RU")).toBe("2 декабря 2026 г.");
    expect(formatTableDate("Wed, 02 Dec 2026", "en-US")).toBe("");
  });
});
