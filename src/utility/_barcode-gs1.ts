/**
 * GS1 numbers: check digits, the GTIN family (EAN, UPC, ISBN), prefixes, random-weight labels
 * and GS1-128 element strings. Rules: GS1 General Specifications, release 26.0 (January 2026).
 */
import { type RandomSource, randomInt } from "../_random.js";
import { GS1_AI_TABLE } from "./_barcode-ai.js";

/** GS1 mod-10 check digit: weight of the rightmost data digit is 3, alternating leftward. */
export function gs1CheckDigit(dataDigits: string): number {
  let sum = 0;
  for (let i = 0; i < dataDigits.length; i++) {
    const posFromRight = dataDigits.length - 1 - i;
    sum += Number(dataDigits[i]) * (posFromRight % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** True when the last digit is the GS1 check digit of the others. */
export function gs1CheckOk(digits: string): boolean {
  return /^\d{2,}$/.test(digits) && gs1CheckDigit(digits.slice(0, -1)) === Number(digits.slice(-1));
}

export interface CheckDigitStep {
  digit: number;
  weight: number;
  product: number;
}

/** The check-digit sum, digit by digit, for showing the arithmetic. */
export function gs1CheckSteps(dataDigits: string): {
  steps: CheckDigitStep[];
  sum: number;
  check: number;
} {
  const steps = [...dataDigits].map((d, i) => {
    const weight = (dataDigits.length - 1 - i) % 2 === 0 ? 3 : 1;
    return { digit: Number(d), weight, product: Number(d) * weight };
  });
  const sum = steps.reduce((a, s) => a + s.product, 0);
  return { steps, sum, check: gs1CheckDigit(dataDigits) };
}

// --- UPC-E ---

/** The 12 digits behind a UPC-E code (number system, six digits, check digit). */
export function expandUpcE(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null;
  const ns = upce[0];
  const [a, b, c, d, e, f] = upce.slice(1, 7);
  const check = upce[7];
  if (f <= "2") return `${ns}${a}${b}${f}0000${c}${d}${e}${check}`;
  if (f === "3") return `${ns}${a}${b}${c}00000${d}${e}${check}`;
  if (f === "4") return `${ns}${a}${b}${c}${d}00000${e}${check}`;
  return `${ns}${a}${b}${c}${d}${e}0000${f}${check}`;
}

/** UPC-E form of a UPC-A number, or null when its zeros do not allow one. */
export function compressUpcA(upca: string): string | null {
  if (!/^[01]\d{11}$/.test(upca)) return null;
  const [ns, check] = [upca[0], upca[11]];
  const m = upca.slice(1, 6);
  const p = upca.slice(6, 11);
  if (/^\d\d[0-2]00$/.test(m) && /^00\d\d\d$/.test(p))
    return `${ns}${m.slice(0, 2)}${p.slice(2)}${m[2]}${check}`;
  if (/^\d\d[3-9]00$/.test(m) && /^000\d\d$/.test(p))
    return `${ns}${m.slice(0, 3)}${p.slice(3)}3${check}`;
  if (/^\d{3}[1-9]0$/.test(m) && /^0000\d$/.test(p)) return `${ns}${m.slice(0, 4)}${p[4]}4${check}`;
  if (/^\d{4}[1-9]$/.test(m) && /^0000[5-9]$/.test(p)) return `${ns}${m}${p[4]}${check}`;
  return null;
}

// --- ISBN ---

/** Check character of the first nine digits of an ISBN-10 ("X" is ten). */
export function isbn10Check(nine: string): string {
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(nine[i]) * (10 - i);
  const c = (11 - (sum % 11)) % 11;
  return c === 10 ? "X" : String(c);
}

/** ISBN-10 of a 978 ISBN-13; 979 numbers have none. */
export function isbn10From13(isbn13: string): string | null {
  if (!/^978\d{10}$/.test(isbn13)) return null;
  const nine = isbn13.slice(3, 12);
  return nine + isbn10Check(nine);
}

// --- prefixes ---

/**
 * GS1 member organisation by the first three digits of the 13-digit number, as ISO 3166 codes.
 * It is where the company got its number, not where the product was made.
 */
const PREFIX_ORGS =
  "001-019 US,030-039 US,060-099 US,100-139 US,300-379 FR+MC,380 BG,381 XK,383 SI,385 HR,387 BA,389 ME,400-440 DE,450-459 JP,460-469 RU,470 KG,471 TW,474 EE,475 LV,476 AZ,477 LT,478 UZ,479 LK,480 PH,481 BY,482 UA,483 TM,484 MD,485 AM,486 GE,487 KZ,488 TJ,489 HK,490-499 JP,500-509 GB,520-521 GR,528 LB,529 CY,530 AL,531 MK,535 MT,539 IE,540-549 BE+LU,560 PT,569 IS,570-579 DK+FO+GL,590 PL,594 RO,599 HU,600-601 ZA,603 GH,604 SN,605 UG,606 AO,607 OM,608 BH,609 MU,611 MA,612 SO,613 DZ,615 NG,616 KE,617 CM,618 CI,619 TN,620 TZ,621 SY,622 EG,624 LY,625 JO,626 IR,627 KW,628 SA,629 AE,630 QA,631 NA,632 RW,640-649 FI,680-681 CN,690-699 CN,700-709 NO,729 IL,730-739 SE,740 GT,741 SV,742 HN,743 NI,744 CR,745 PA,746 DO,750 MX,754-755 CA,759 VE,760-769 CH+LI,770-771 CO,773 UY,775 PE,777 BO,778-779 AR,780 CL,784 PY,786 EC,789-790 BR,800-839 IT+SM+VA,840-849 ES+AD,850 CU,858 SK,859 CZ,860 RS,865 MN,867 KP,868-869 TR,870-879 NL,880-881 KR,883 MM,884 KH,885 TH,887 LA,888 SG,890 IN,893 VN,894 BD,896 PK,899 ID,900-919 AT,930-939 AU,940-949 NZ,955 MY,958 MO";

export interface PrefixRange {
  from: number;
  to: number;
  /** ISO 3166 alpha-2 codes of the member organisation's territory. */
  regions: string[];
}

export const GS1_PREFIXES: readonly PrefixRange[] = PREFIX_ORGS.split(",").map((row) => {
  const [range, regions] = row.split(" ");
  const [from, to = from] = range.split("-");
  return { from: Number(from), to: Number(to), regions: regions.split("+") };
});

export type PrefixKind =
  | "org"
  | "company"
  | "region"
  | "demo"
  | "issn"
  | "isbn"
  | "refund"
  | "coupon"
  | "reserved"
  | "other";

export interface PrefixInfo {
  prefix: string;
  kind: PrefixKind;
  regions: string[];
}

/** What the first three digits of a 13-digit GS1 number say about it. */
export function prefixInfo(ean13: string): PrefixInfo {
  const prefix = ean13.slice(0, 3);
  const n = Number(prefix);
  const of = (kind: PrefixKind, regions: string[] = []): PrefixInfo => ({ prefix, kind, regions });
  if (ean13.startsWith("0000000") || prefix.startsWith("04")) return of("company");
  if (prefix.startsWith("02") || (n >= 200 && n <= 299)) return of("region");
  if (n === 952) return of("demo");
  if (n === 977) return of("issn");
  if (n === 978 || n === 979) return of("isbn");
  if (n === 980) return of("refund");
  if ((n >= 981 && n <= 983) || n >= 990) return of("coupon");
  if ((n >= 984 && n <= 989) || (n >= 50 && n <= 59)) return of("reserved");
  const range = GS1_PREFIXES.find((r) => n >= r.from && n <= r.to);
  return range ? of("org", range.regions) : of("other");
}

/** The same for an eight-digit number, which has its own prefix list. */
export function prefixInfo8(ean8: string): PrefixInfo {
  const n = Number(ean8.slice(0, 3));
  if (n <= 99 || (n >= 200 && n <= 299))
    return { prefix: ean8.slice(0, 3), kind: "company", regions: [] };
  if (n >= 977) return { prefix: ean8.slice(0, 3), kind: "reserved", regions: [] };
  return prefixInfo(`${ean8.slice(0, 3)}0000000000`);
}

// --- one number, every form ---

export interface GtinForms {
  gtin14: string;
  ean13: string | null;
  upca: string | null;
  upce: string | null;
  ean8: string | null;
  isbn10: string | null;
  info: PrefixInfo;
}

/** Every way to write one GTIN (8, 12, 13 or 14 digits with the check digit). */
export function gtinForms(digits: string): GtinForms | null {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits) || !gs1CheckOk(digits)) return null;
  if (digits.length === 8) {
    return {
      gtin14: digits.padStart(14, "0"),
      ean13: null,
      upca: null,
      upce: null,
      ean8: digits,
      isbn10: null,
      info: prefixInfo8(digits),
    };
  }
  const gtin14 = digits.padStart(14, "0");
  const ean13 = gtin14[0] === "0" ? gtin14.slice(1) : null;
  const upca = ean13?.startsWith("0") ? ean13.slice(1) : null;
  // The check digit does not matter for the prefix, so a case GTIN is read the same way.
  return {
    gtin14,
    ean13,
    upca,
    upce: upca ? compressUpcA(upca) : null,
    ean8: null,
    isbn10: ean13 ? isbn10From13(ean13) : null,
    info: prefixInfo(gtin14.slice(1)),
  };
}

// --- random-weight (variable measure) labels ---

const WEIGHTED = {
  "2-": [0, 2, 4, 6, 8, 9, 1, 3, 5, 7],
  "3": [0, 3, 6, 9, 2, 5, 8, 1, 4, 7],
  "5+": [0, 5, 1, 6, 2, 7, 3, 8, 4, 9],
  "5-": [0, 5, 9, 4, 8, 3, 7, 2, 6, 1],
} as const;

/** Price (or weight) check digit of a four- or five-digit field, GS1 7.9.3 and 7.9.4. */
export function priceCheckDigit(field: string): number | null {
  if (!/^\d{4,5}$/.test(field)) return null;
  const factors =
    field.length === 4
      ? (["2-", "2-", "3", "5-"] as const)
      : (["5+", "2-", "5-", "5+", "2-"] as const);
  const sum = factors.reduce((acc, f, i) => acc + WEIGHTED[f][Number(field[i])], 0);
  if (field.length === 4) return (sum * 3) % 10;
  return (WEIGHTED["5-"] as readonly number[]).indexOf((10 - (sum % 10)) % 10);
}

export type WeightLayout = "upca" | "ean13-plain" | "ean13-verified";

export interface WeightLabel {
  /** The finished number with its check digit. */
  digits: string;
  symbology: "upca" | "ean13";
  prefix: string;
  item: string;
  verifier: string;
  field: string;
}

/** Digits of the item number and of the price or weight in each layout. */
export const WEIGHT_FIELDS: Record<WeightLayout, { item: number; field: number }> = {
  upca: { item: 5, field: 4 },
  "ean13-plain": { item: 5, field: 5 },
  "ean13-verified": { item: 4, field: 5 },
};

/**
 * A label for goods sold by weight: 2 + item + price check digit + price (UPC-A, the GS1 US
 * structure), or the EAN-13 layouts shop scales print (a two-digit prefix 20 to 29).
 */
export function weightLabel(
  layout: WeightLayout,
  item: string,
  field: string,
  prefix = "20",
): WeightLabel | null {
  const spec = WEIGHT_FIELDS[layout];
  if (!/^\d+$/.test(item) || !/^\d+$/.test(field)) return null;
  if (item.length > spec.item || field.length > spec.field) return null;
  if (layout !== "upca" && !/^2\d$/.test(prefix)) return null;
  const itemDigits = item.padStart(spec.item, "0");
  const fieldDigits = field.padStart(spec.field, "0");
  const verifier = layout === "ean13-plain" ? "" : String(priceCheckDigit(fieldDigits));
  const lead = layout === "upca" ? "2" : prefix;
  const data = `${lead}${itemDigits}${verifier}${fieldDigits}`;
  return {
    digits: data + gs1CheckDigit(data),
    symbology: layout === "upca" ? "upca" : "ean13",
    prefix: lead,
    item: itemDigits,
    verifier,
    field: fieldDigits,
  };
}

// --- random numbers ---

const digitsOf = (n: number, rng?: RandomSource): string => {
  let out = "";
  for (let i = 0; i < n; i++) out += String(randomInt(10, rng));
  return out;
};

/**
 * A random number that cannot be somebody's product: ranges GS1 keeps for use inside a shop or
 * a company (UPC-A 4, EAN-13 20 to 29, EAN-8 2xx). Other formats get a plain random value.
 */
export function randomBarcodeValue(symbology: string, rng?: RandomSource): string {
  switch (symbology) {
    case "ean13": {
      const data = `2${digitsOf(11, rng)}`;
      return data + gs1CheckDigit(data);
    }
    case "upca": {
      const data = `4${digitsOf(10, rng)}`;
      return data + gs1CheckDigit(data);
    }
    case "ean8": {
      const data = `2${digitsOf(6, rng)}`;
      return data + gs1CheckDigit(data);
    }
    case "upce": {
      // Six digits whose last one is 0: company 0xx00, item 00000 to 00999.
      const six = `${1 + randomInt(9, rng)}${digitsOf(4, rng)}0`;
      const full = expandUpcE(`0${six}0`) ?? "";
      return `0${six}${gs1CheckDigit(full.slice(0, 11))}`;
    }
    case "itf14": {
      const data = `${1 + randomInt(8, rng)}2${digitsOf(11, rng)}`;
      return data + gs1CheckDigit(data);
    }
    case "gs1128": {
      const data = `2${digitsOf(11, rng)}`;
      return `(01)0${data}${gs1CheckDigit(data)}(21)${digitsOf(8, rng)}`;
    }
    case "itf":
      return digitsOf(10, rng);
    case "msi":
      return digitsOf(8, rng);
    case "pharmacode":
      return String(3 + randomInt(131068, rng));
    case "codabar":
      return `A${digitsOf(10, rng)}B`;
    default: {
      // No letters that look like digits.
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      let out = "";
      for (let i = 0; i < 10; i++) out += chars[randomInt(chars.length, rng)];
      return out;
    }
  }
}

// --- GS1-128 ---

interface AiPart {
  type: "N" | "X";
  min: number;
  max: number;
  optional: boolean;
  check: boolean;
  date: "" | "d" | "D";
}

export interface AiSpec {
  ai: string;
  title: string;
  /** "N14", "X..20", "N3+X..9" */
  format: string;
  needsFnc1: boolean;
  parts: AiPart[];
}

function parseFormat(format: string): AiPart[] {
  return format.split("+").map((p) => {
    const m = /^(\??)([NXYZ])(\.\.)?(\d+)([cdD]?)$/.exec(p);
    if (!m) return { type: "X", min: 1, max: 90, optional: false, check: false, date: "" };
    const max = Number(m[4]);
    return {
      type: m[2] === "N" ? "N" : "X",
      min: m[3] ? 1 : max,
      max,
      optional: m[1] === "?",
      check: m[5] === "c",
      date: m[5] === "d" ? "d" : m[5] === "D" ? "D" : "",
    };
  });
}

let specs: Map<string, AiSpec> | null = null;

/** Every application identifier of the GS1 list. */
export function aiSpecs(): Map<string, AiSpec> {
  if (specs) return specs;
  specs = new Map();
  for (const line of GS1_AI_TABLE.trim().split("\n")) {
    const [id, raw, ...title] = line.split(" ");
    const needsFnc1 = raw.startsWith("~");
    const format = raw.replace("~", "");
    const [first, lastDigit] = id.split("-");
    const last = lastDigit ? first.slice(0, -1) + lastDigit : first;
    for (let n = Number(first); n <= Number(last); n++) {
      const ai = String(n).padStart(first.length, "0");
      specs.set(ai, {
        ai,
        title: title.join(" "),
        format: format.replace(/[cdD?]/g, ""),
        needsFnc1,
        parts: parseFormat(format),
      });
    }
  }
  return specs;
}

export type Gs1ErrorCode =
  | "gs1-format"
  | "gs1-unknown"
  | "gs1-length"
  | "gs1-digits"
  | "gs1-chars"
  | "gs1-check"
  | "gs1-date"
  | "gs1-long";

export interface Gs1Element {
  ai: string;
  value: string;
  title: string;
}

export interface Gs1Parse {
  ok: boolean;
  errorCode: Gs1ErrorCode | null;
  params: Record<string, string>;
  elements: Gs1Element[];
  /** Data with FNC1 as U+001D where a separator is needed; no leading FNC1. */
  data: string;
  /** "(01)09501101530003(10)AB" */
  hri: string;
}

const GS = "\u001d";

const GS1_128_MAX = 48;

function validDate(v: string, dayZero: boolean): boolean {
  const month = Number(v.slice(2, 4));
  const day = Number(v.slice(4, 6));
  if (month < 1 || month > 12) return false;
  if (day === 0) return dayZero;
  const year = 2000 + Number(v.slice(0, 2));
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Checks one value against its AI; returns an error or null. */
function checkValue(
  spec: AiSpec,
  value: string,
): { code: Gs1ErrorCode; params: Record<string, string> } | null {
  const base = { ai: spec.ai, title: spec.title, format: spec.format };
  const min = spec.parts.reduce((a, p) => a + (p.optional ? 0 : p.min), 0);
  const max = spec.parts.reduce((a, p) => a + p.max, 0);
  if (value.length < min || value.length > max) {
    const len = min === max ? String(max) : `${min}–${max}`;
    const last = spec.parts[0];
    // A key typed without its check digit is the most common case: name the digit.
    const missing =
      last.check && spec.parts.length === 1 && value.length === max - 1 && /^\d+$/.test(value)
        ? String(gs1CheckDigit(value))
        : "";
    return {
      code: "gs1-length",
      params: { ...base, need: len, have: String(value.length), digit: missing },
    };
  }
  let at = 0;
  for (const part of spec.parts) {
    const piece = value.slice(at, at + part.max);
    at += piece.length;
    if (part.optional && piece === "") continue;
    if (part.type === "N" && !/^\d*$/.test(piece)) return { code: "gs1-digits", params: base };
    if (part.type === "X" && !/^[A-Za-z0-9!"%&'()*+,\-./:;<=>?_]*$/.test(piece))
      return { code: "gs1-chars", params: base };
    if (part.check && !gs1CheckOk(piece))
      return {
        code: "gs1-check",
        params: {
          ...base,
          expected: String(gs1CheckDigit(piece.slice(0, -1))),
          typed: piece.slice(-1),
        },
      };
    if (part.date && !validDate(piece, part.date === "d"))
      return { code: "gs1-date", params: { ...base, value: piece } };
  }
  return null;
}

/** Reads "(01)09501101530003(17)261231(10)ABC123" and puts FNC1 where GS1-128 needs it. */
export function parseGs1(input: string): Gs1Parse {
  const fail = (errorCode: Gs1ErrorCode, params: Record<string, string> = {}): Gs1Parse => ({
    ok: false,
    errorCode,
    params,
    elements: [],
    data: "",
    hri: "",
  });
  const text = input.trim();
  const matches = [...text.matchAll(/\((\d{2,4})\)([^(]*)/g)];
  if (matches.length === 0 || matches.map((m) => m[0]).join("") !== text) return fail("gs1-format");
  const table = aiSpecs();
  const elements: Gs1Element[] = [];
  for (const m of matches) {
    const spec = table.get(m[1]);
    if (!spec) return fail("gs1-unknown", { ai: m[1] });
    const raw = m[2].trim();
    // Digits are often typed in groups; spaces are never part of a GS1 value.
    const value = raw.replace(/\s+/g, "");
    const bad = checkValue(spec, value);
    if (bad) return fail(bad.code, bad.params);
    elements.push({ ai: spec.ai, value, title: spec.title });
  }
  const data = elements
    .map((e, i) => {
      const sep = table.get(e.ai)?.needsFnc1 && i < elements.length - 1 ? GS : "";
      return e.ai + e.value + sep;
    })
    .join("");
  if (data.length > GS1_128_MAX)
    return fail("gs1-long", { max: String(GS1_128_MAX), have: String(data.length) });
  return {
    ok: true,
    errorCode: null,
    params: {},
    elements,
    data,
    hri: elements.map((e) => `(${e.ai})${e.value}`).join(""),
  };
}

/** Splits scanned GS1 data (FNC1 as U+001D) back into application identifiers. */
export function splitGs1(data: string): Gs1Element[] | null {
  const table = aiSpecs();
  const out: Gs1Element[] = [];
  let i = 0;
  while (i < data.length) {
    if (data[i] === GS) {
      i++;
      continue;
    }
    let spec: AiSpec | undefined;
    for (let n = 2; n <= 4 && !spec; n++) spec = table.get(data.slice(i, i + n));
    if (!spec) return null;
    i += spec.ai.length;
    const max = spec.parts.reduce((a, p) => a + p.max, 0);
    const gs = data.indexOf(GS, i);
    const end = Math.min(i + max, gs === -1 ? data.length : gs);
    out.push({ ai: spec.ai, value: data.slice(i, end), title: spec.title });
    i = end;
  }
  return out;
}
