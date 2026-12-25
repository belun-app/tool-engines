/**
 * Currency conversion on a chosen date: which public rate table to ask for a date, how to read
 * the three table shapes, which codes were real currencies on that date (withdrawn ones such as
 * the Croatian kuna are dropped after their last day), names for codes `Intl` does not know,
 * amount parsing with reasons, the conversion itself, a table of round amounts and formatting.
 * No network here: the page fetches the URLs that `rateSources` returns.
 */

import { parseDecimal } from "../_num.js";

/** Where a table came from. */
export type RateProvider = "exchange-api" | "er-api" | "ecb";

export interface RatesTable {
  /** Units of each currency per one unit of the base (any base; only ratios are used). */
  rates: Record<string, number>;
  /** The date the table is for, YYYY-MM-DD (UTC), or "" when the response had none. */
  date: string;
}

export interface RateSource {
  provider: RateProvider;
  url: string;
}

export interface ProviderInfo {
  /** Name shown on the page next to the date. */
  name: string;
  /** Link shown with the name (ExchangeRate-API's terms require a visible link). */
  url: string;
}

export const PROVIDERS: Record<RateProvider, ProviderInfo> = {
  "exchange-api": {
    name: "Exchange API (fawazahmed0)",
    url: "https://github.com/fawazahmed0/exchange-api",
  },
  "er-api": { name: "ExchangeRate-API", url: "https://www.exchangerate-api.com" },
  ecb: {
    name: "Frankfurter, European Central Bank reference rates",
    url: "https://frankfurter.dev/",
  },
};

/** The first day of European Central Bank reference rates (the euro's first trading day). */
export const HISTORY_START = "1999-01-04";
/** The first daily table of the Exchange API: from this date every currency has history. */
export const WIDE_HISTORY_START = "2024-03-02";
/** The first dated table on the pages.dev mirror (jsDelivr has the four days before it too). */
const MIRROR_HISTORY_START = "2024-03-06";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written YYYY-MM-DD. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value;
}

/** The local calendar date of `now` as YYYY-MM-DD (what a date input shows as today). */
export function todayIso(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * The UTC calendar date of `now`. Rate tables are dated in UTC, so "the latest table" means any
 * date from this one on; an earlier local date (evening west of UTC) still has its own table.
 */
export function utcTodayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export type DateCheck = "ok" | "invalid" | "too-early";

/** Whether a table can be asked for on `date`. Dates after `today` mean the latest table. */
export function checkDate(date: string): DateCheck {
  if (!isIsoDate(date)) return "invalid";
  if (date < HISTORY_START) return "too-early";
  return "ok";
}

const exchangeApi = (version: string): RateSource[] => {
  const sources: RateSource[] = [
    {
      provider: "exchange-api",
      url: `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${version}/v1/currencies/usd.min.json`,
    },
  ];
  if (version === "latest" || version >= MIRROR_HISTORY_START) {
    sources.push({
      provider: "exchange-api",
      url: `https://${version}.currency-api.pages.dev/v1/currencies/usd.min.json`,
    });
  }
  return sources;
};

/**
 * The tables to try for `date`, in order; the page takes the first one that answers.
 * `today` is the UTC date (`utcTodayIso`): tables are dated in UTC.
 * - today or later: the latest Exchange API table (two mirrors), then ExchangeRate-API, then ECB;
 * - from 2 March 2024: that day's Exchange API table (pages.dev only from 6 March 2024), then ECB;
 * - from 4 January 1999: only the ECB (about 30-40 currencies; the closest earlier working day);
 * - earlier or not a date: nothing.
 */
export function rateSources(date: string, today: string): RateSource[] {
  if (checkDate(date) !== "ok") return [];
  const ecb = (d: string): RateSource => ({
    provider: "ecb",
    url: `https://api.frankfurter.dev/v1/${d}?base=USD`,
  });
  if (!isIsoDate(today) || date >= today) {
    return [
      ...exchangeApi("latest"),
      { provider: "er-api", url: "https://open.er-api.com/v6/latest/USD" },
      ecb("latest"),
    ];
  }
  if (date >= WIDE_HISTORY_START) return [...exchangeApi(date), ecb(date)];
  return [ecb(date)];
}

function utcDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

/**
 * Read a rates response into a table. Accepts the Exchange API shape ({ date, usd: { eur: … } }),
 * open.er-api.com ({ rates, base_code, time_last_update_unix }) and frankfurter.dev
 * ({ rates, base, date }). Codes are upper-cased; non-positive or non-numeric rates and keys that
 * are not three letters are dropped. Anything malformed gives an empty table.
 */
export function parseRates(json: unknown): RatesTable {
  const empty: RatesTable = { rates: {}, date: "" };
  if (!json || typeof json !== "object" || Array.isArray(json)) return empty;
  const obj = json as Record<string, unknown>;

  let raw: Record<string, unknown> | null = null;
  let base = "";
  if (obj.rates && typeof obj.rates === "object") {
    raw = obj.rates as Record<string, unknown>;
    base =
      typeof obj.base_code === "string"
        ? obj.base_code
        : typeof obj.base === "string"
          ? obj.base
          : "";
  } else {
    // Exchange API: the base currency is the one key that holds an object.
    for (const [key, value] of Object.entries(obj)) {
      if (/^[a-z]{3}$/.test(key) && value && typeof value === "object") {
        raw = value as Record<string, unknown>;
        base = key.toUpperCase();
        break;
      }
    }
  }
  if (!raw) return empty;

  const rates: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const code = key.toUpperCase();
    const num =
      typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
    if (/^[A-Z]{3}$/.test(code) && Number.isFinite(num) && num > 0) rates[code] = num;
  }
  if (Object.keys(rates).length === 0) return empty;
  // Frankfurter leaves the base out of its own table.
  if (/^[A-Z]{3}$/.test(base) && !rates[base]) rates[base] = 1;

  let date = "";
  if (isIsoDate(obj.date)) date = obj.date;
  else if (typeof obj.time_last_update_unix === "number" && obj.time_last_update_unix > 0) {
    date = utcDate(obj.time_last_update_unix);
  }
  return restoreOldUnits({ rates, date });
}

/**
 * Currencies that dropped zeros in a redenomination while the ECB quoted them. Frankfurter serves
 * the whole history under the new code in new units (TRY 0.31578 per USD on 4 January 1999,
 * when the lira in use was TRL at 315,780), so a table dated before `from` is put back in the
 * old code and units: an invoice of that date is in TRL or ROL, not in a currency that did not
 * exist yet.
 */
export const REDENOMINATED: Record<string, { from: string; old: string; factor: number }> = {
  TRY: { from: "2005-01-01", old: "TRL", factor: 1_000_000 },
  RON: { from: "2005-07-01", old: "ROL", factor: 10_000 },
};

/** A table dated before a redenomination gets the old code and units (see `REDENOMINATED`). */
export function restoreOldUnits(table: RatesTable): RatesTable {
  if (!isIsoDate(table.date)) return table;
  let rates = table.rates;
  for (const [code, r] of Object.entries(REDENOMINATED)) {
    if (table.date >= r.from || !Object.hasOwn(rates, code)) continue;
    if (rates === table.rates) rates = { ...table.rates };
    if (!Object.hasOwn(rates, r.old)) rates[r.old] = rates[code] * r.factor;
    delete rates[code];
  }
  return rates === table.rates ? table : { rates, date: table.date };
}

/**
 * Currencies replaced by another one: offered only for dates before `until` (the first day of the
 * successor, or of the euro). Rate services keep quoting some of them for years (HRK, SLL, ZWL,
 * ANG, BGN), which is why the list has to drop them.
 */
export const WITHDRAWN: Record<string, { until: string; successor: string }> = {
  GRD: { until: "2001-01-01", successor: "EUR" },
  TRL: { until: "2005-01-01", successor: "TRY" },
  ROL: { until: "2005-07-01", successor: "RON" },
  SIT: { until: "2007-01-01", successor: "EUR" },
  CYP: { until: "2008-01-01", successor: "EUR" },
  MTL: { until: "2008-01-01", successor: "EUR" },
  SKK: { until: "2009-01-01", successor: "EUR" },
  EEK: { until: "2011-01-01", successor: "EUR" },
  ZMK: { until: "2013-01-01", successor: "ZMW" },
  LVL: { until: "2014-01-01", successor: "EUR" },
  LTL: { until: "2015-01-01", successor: "EUR" },
  BYR: { until: "2016-07-01", successor: "BYN" },
  MRO: { until: "2018-01-01", successor: "MRU" },
  STD: { until: "2018-01-01", successor: "STN" },
  VEF: { until: "2018-08-20", successor: "VES" },
  CUC: { until: "2021-01-01", successor: "CUP" },
  SLL: { until: "2022-07-01", successor: "SLE" },
  HRK: { until: "2023-01-01", successor: "EUR" },
  ZWL: { until: "2024-04-08", successor: "ZWG" },
  ANG: { until: "2025-03-31", successor: "XCG" },
  BGN: { until: "2026-01-01", successor: "EUR" },
};

/** Codes that only exist from a date on (so an older table that lists them is not trusted). */
const INTRODUCED: Record<string, string> = {
  TRY: "2005-01-01",
  RON: "2005-07-01",
  SLE: "2022-07-01",
  ZWG: "2024-04-08",
  XCG: "2025-03-31",
};

// Money people pay with, plus the IMF's SDR and Chile's UF. Crypto coins, metals and fund
// codes that some tables carry are not on it.
const CURRENT_CODES =
  "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN " +
  "BZD CAD CDF CHF CLF CLP CNH CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD " +
  "FKP FOK GBP GEL GGP GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS IMP INR IQD IRR ISK " +
  "JEP JMD JOD JPY KES KGS KHR KID KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL " +
  "MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK " +
  "PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SYP " +
  "SZL THB TJS TMT TND TOP TRY TTD TVD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD " +
  "XCG XDR XOF XPF YER ZAR ZMW ZWG";
const CURRENT = new Set(CURRENT_CODES.split(" "));

/** Whether `code` was a currency the page offers on `date` (YYYY-MM-DD). */
export function isCurrencyOn(code: string, date: string): boolean {
  const withdrawn = Object.hasOwn(WITHDRAWN, code) ? WITHDRAWN[code] : undefined;
  if (withdrawn) return !isIsoDate(date) || date < withdrawn.until;
  if (!CURRENT.has(code)) return false;
  const from = Object.hasOwn(INTRODUCED, code) ? INTRODUCED[code] : undefined;
  return !from || !isIsoDate(date) || date >= from;
}

/**
 * Every code the ECB reference tables carried since 4 January 1999, as the page reads them from
 * Frankfurter (TRL and ROL restored by `restoreOldUnits`). Checked against Frankfurter on
 * 2026-12-21 for dates from 1999 to today.
 */
export const ECB_CODES: readonly string[] = (
  "ARS AUD BGN BRL CAD CHF CNY CYP CZK DKK DZD EEK EUR GBP GRD HKD HRK HUF IDR ILS INR ISK JPY " +
  "KRW LTL LVL MAD MTL MXN MYR NOK NZD PHP PLN ROL RON RUB SEK SGD SIT SKK THB TRL TRY TWD USD ZAR"
).split(" ");

/**
 * Whether a replaced currency can be converted on some date before its replacement: the ECB
 * carried it (any date from 1999), or it was replaced after the Exchange API's first table, which
 * still lists it. ZMK, BYR, MRO, STD, VEF, CUC and SLL are in neither, so no date offers them.
 */
export function hasRatesBeforeReplacement(code: string): boolean {
  const w = Object.hasOwn(WITHDRAWN, code) ? WITHDRAWN[code] : undefined;
  if (!w || w.until <= HISTORY_START) return false;
  return w.until > WIDE_HISTORY_START || ECB_CODES.includes(code);
}

/** The codes of a table that were currencies on its date, sorted. */
export function currenciesOf(table: RatesTable): string[] {
  return Object.keys(table.rates)
    .filter((code) => isCurrencyOn(code, table.date))
    .sort();
}

/** Ten pairs people convert most, per page language. */
export const POPULAR_CURRENCIES: Record<"en" | "ru", string[]> = {
  en: ["USD", "EUR", "GBP", "JPY", "CNY", "INR", "CAD", "AUD", "CHF", "MXN"],
  ru: ["RUB", "USD", "EUR", "CNY", "BYN", "KZT", "UAH", "TRY", "AED", "GBP"],
};

/**
 * `wanted` when the list has it; otherwise the first of `fallbacks` that is in the list and is not
 * `avoid`, otherwise the first code that is not `avoid`.
 */
export function pickCurrency(
  codes: string[],
  wanted: string,
  fallbacks: string[],
  avoid = "",
): string {
  if (codes.includes(wanted)) return wanted;
  return (
    fallbacks.find((c) => c !== avoid && codes.includes(c)) ??
    codes.find((c) => c !== avoid) ??
    codes[0] ??
    ""
  );
}

// Codes that browsers' Intl data does not name (or names as a bare code).
const NAMES: Record<string, { en: string; ru: string }> = {
  CLF: { en: "Chilean Unit of Account (UF)", ru: "чилийская расчётная единица (UF)" },
  CNH: { en: "Chinese Yuan (offshore)", ru: "китайский юань (офшорный)" },
  FOK: { en: "Faroese Króna", ru: "фарерская крона" },
  GGP: { en: "Guernsey Pound", ru: "гернсийский фунт" },
  IMP: { en: "Manx Pound", ru: "фунт острова Мэн" },
  JEP: { en: "Jersey Pound", ru: "джерсийский фунт" },
  KID: { en: "Kiribati Dollar", ru: "доллар Кирибати" },
  ROL: { en: "Romanian Leu (old, before July 2005)", ru: "старый румынский лей (до июля 2005)" },
  SLE: { en: "Sierra Leonean Leone", ru: "леоне Сьерра-Леоне" },
  SLL: { en: "Sierra Leonean Leone (old, before July 2022)", ru: "старый леоне (до июля 2022)" },
  TRL: { en: "Turkish Lira (old, before 2005)", ru: "старая турецкая лира (до 2005)" },
  TVD: { en: "Tuvaluan Dollar", ru: "доллар Тувалу" },
  XCG: { en: "Caribbean Guilder", ru: "карибский гульден" },
  ZMK: { en: "Zambian Kwacha (1968–2012)", ru: "замбийская квача (1968–2012)" },
  ZWG: { en: "Zimbabwe Gold (ZiG)", ru: "зимбабвийский золотой (ZiG)" },
  ZWL: { en: "Zimbabwean Dollar (2009–2024)", ru: "доллар Зимбабве (2009–2024)" },
};

/** Display name of a currency code in `locale`; the code itself when nothing names it. */
export function currencyName(code: string, locale = "en"): string {
  const own = Object.hasOwn(NAMES, code) ? NAMES[code] : undefined;
  if (own) return locale.toLowerCase().startsWith("ru") ? own.ru : own.en;
  try {
    const name = new Intl.DisplayNames([locale], { type: "currency" }).of(code);
    if (!name || name === code) return code;
    // Russian ICU data capitalises some names ("Литовский лит") and not others ("евро").
    if (locale.toLowerCase().startsWith("ru") && /^\p{Lu}\p{Ll}/u.test(name)) {
      return name[0].toLowerCase() + name.slice(1);
    }
    return name;
  } catch {
    return code;
  }
}

export type AmountError = "empty" | "invalid" | "negative";

export type AmountResult = { ok: true; value: number } | { ok: false; error: AmountError };

/** Read the amount field: "1 234,5" and "1,234.5" work; "-5", "abc" and "1e3" say why not. */
export function parseAmount(text: string | null | undefined, lang: string): AmountResult {
  const r = parseDecimal(text, lang);
  if (!r.ok) return r;
  if (r.value < 0) return { ok: false, error: "negative" };
  return r;
}

export interface CurrencyConversionResult {
  amount: number;
  from: string;
  to: string;
  /** amount × rate; NaN when the amount was invalid (the rates are still given). */
  converted: number;
  /** Units of `to` for one `from`; 0 only with `unknown-currency`. */
  rate: number;
  inverseRate: number;
  /**
   * - `invalid-amount`: not a finite number, or below 0; `rate` and `inverseRate` are still set.
   * - `unknown-currency`: `from` or `to` has no rate in the table (see `unknownCurrency`).
   */
  error?: CurrencyErrorCode;
  unknownCurrency?: string;
}

export type CurrencyErrorCode = "invalid-amount" | "unknown-currency";

/** Convert through the table's common base: rate = rates[to] / rates[from]. Never throws. */
export function convertCurrency(
  amount: number,
  from: string,
  to: string,
  rates: Record<string, number>,
): CurrencyConversionResult {
  const rateOf = (code: string): number => {
    if (!rates || typeof code !== "string" || !Object.hasOwn(rates, code)) return 0;
    const r = rates[code];
    return typeof r === "number" && Number.isFinite(r) && r > 0 ? r : 0;
  };
  const fromRate = rateOf(from);
  const toRate = rateOf(to);
  const unknown = !fromRate ? from : !toRate ? to : undefined;
  if (unknown !== undefined) {
    return {
      amount: 0,
      from,
      to,
      converted: 0,
      rate: 0,
      inverseRate: 0,
      error: "unknown-currency",
      unknownCurrency: String(unknown),
    };
  }
  const rate = from === to ? 1 : toRate / fromRate;
  const inverseRate = from === to ? 1 : fromRate / toRate;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    return {
      amount: Number.NaN,
      from,
      to,
      converted: Number.NaN,
      rate,
      inverseRate,
      error: "invalid-amount",
    };
  }
  return { amount, from, to, converted: amount * rate, rate, inverseRate };
}

/** The round amounts of the quick table under the result. */
export const TABLE_AMOUNTS = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 5000, 10000];

/** Rows of the quick table: each amount and what it converts to at `rate`. */
export function conversionRows(
  rate: number,
  amounts: number[] = TABLE_AMOUNTS,
): { amount: number; converted: number }[] {
  if (!Number.isFinite(rate) || rate <= 0) return [];
  return amounts.map((amount) => ({ amount, converted: amount * rate }));
}

/** Decimals a currency is usually written with: 2 for USD, 0 for JPY, 3 for KWD. */
function minorDigits(code: string, locale: string): number {
  try {
    const d = new Intl.NumberFormat(locale, { style: "currency", currency: code }).resolvedOptions()
      .maximumFractionDigits;
    return typeof d === "number" ? d : 2;
  } catch {
    return 2;
  }
}

/**
 * An amount with its currency code: "USD 1,234.56" / "1 234,56 USD". Amounts below the smallest
 * unit the currency is written in (one cent, one yen) show three significant digits instead of
 * rounding to zero: "USD 0.0000384", "JPY 0.47".
 */
export function formatAmount(value: number, code: string, locale = "en"): string {
  if (!Number.isFinite(value)) return "—";
  const tiny = value !== 0 && Math.abs(value) < 10 ** -minorDigits(code, locale);
  const digits: Intl.NumberFormatOptions = tiny
    ? { maximumSignificantDigits: 3 }
    : Math.abs(value) >= 1e15
      ? { maximumFractionDigits: 0 }
      : {};
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      currencyDisplay: "code",
      ...digits,
    }).format(value);
  } catch {
    const body = value.toLocaleString(locale, tiny ? digits : { maximumFractionDigits: 2 });
    return `${body} ${code}`;
  }
}

/** An exchange rate: 4 decimals from 1 up, 4 significant digits below 1. */
export function formatRate(value: number, locale = "en"): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1) return value.toLocaleString(locale, { maximumFractionDigits: 4 });
  return value.toLocaleString(locale, { maximumSignificantDigits: 4 });
}

/** A table date for people: "December 20, 2026" / "20 декабря 2026 г.". */
export function formatTableDate(iso: string, locale = "en"): string {
  if (!isIsoDate(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}
