/**
 * Encodes 14 barcode formats as bar patterns (Code 128, GS1-128, EAN, UPC, ISBN, ITF, Code 39,
 * Code 93, Codabar, MSI, Pharmacode), checking lengths, characters and check digits.
 */

import { type Decoded, decodeRow } from "./_barcode-decode.js";
import { type Drawing, scanRow } from "./_barcode-draw.js";
import {
  type CheckDigitStep,
  type Gs1Element,
  type Gs1ErrorCode,
  type GtinForms,
  compressUpcA,
  expandUpcE,
  gs1CheckDigit,
  gs1CheckSteps,
  gtinForms,
  isbn10Check,
  parseGs1,
  splitGs1,
} from "./_barcode-gs1.js";
import {
  ADDON2_PARITY,
  ADDON5_PARITY,
  CODABAR_PATTERNS,
  CODE39_CHARS,
  CODE39_PATTERNS,
  CODE93_CHARS,
  CODE93_PATTERNS,
  CODE128_PATTERNS,
  EAN13_PARITY,
  G_CODE,
  ITF_PATTERNS,
  L_CODE,
  R_CODE,
  UPCE_PARITY,
  shiftPair,
} from "./_barcode-tables.js";

export * from "./_barcode-bulk.js";
export { type ImportedList, importList } from "./_barcode-csv.js";
export * from "./_barcode-decode.js";
export * from "./_barcode-draw.js";
export * from "./_barcode-gs1.js";

export type BarcodeSymbology =
  | "code128"
  | "gs1128"
  | "ean13"
  | "ean8"
  | "upca"
  | "upce"
  | "isbn"
  | "itf14"
  | "itf"
  | "code39"
  | "code93"
  | "codabar"
  | "msi"
  | "pharmacode";

export const BARCODE_SYMBOLOGIES: readonly BarcodeSymbology[] = [
  "code128",
  "gs1128",
  "ean13",
  "ean8",
  "upca",
  "upce",
  "isbn",
  "itf14",
  "itf",
  "code39",
  "code93",
  "codabar",
  "msi",
  "pharmacode",
];

/**
 * Why a value was refused. Pages show their own text for each code (data-msg-*); the
 * English `error` is a fallback.
 */
export type BarcodeErrorCode =
  | "ean13-length"
  | "ean8-length"
  | "upca-length"
  | "upce-length"
  | "upce-system"
  | "isbn-length"
  | "isbn-prefix"
  | "itf14-length"
  | "itf-odd"
  | "digits-only"
  | "check-digit"
  | "too-long"
  | "non-ascii"
  | "set-a"
  | "set-b"
  | "set-c"
  | "code39-chars"
  | "codabar-chars"
  | "pharmacode-range"
  | "addon"
  | Gs1ErrorCode;

export type Code128Set = "auto" | "A" | "B" | "C";

export interface BarcodeOptions {
  /** Code 128: force one code set; "auto" picks the shortest mix. */
  set?: Code128Set;
  /** Code 128: read \t, \r, \n, \\ and \xHH as control characters. */
  escapes?: boolean;
  /** Code 39: add the mod-43 check character. ITF: add the mod-10 digit. */
  check?: boolean;
  /** Code 39: write lowercase and signs as shift pairs (Full ASCII). */
  fullAscii?: boolean;
  /** EAN-13, UPC-A, UPC-E, ISBN: a 2- or 5-digit add-on to the right. */
  addon?: string;
}

export interface BarcodeResult {
  ok: boolean;
  error: string | null;
  errorCode: BarcodeErrorCode | null;
  /** Values for the placeholders of the message: {expected}, {typed}, {ai}, {need}… */
  errorParams?: Record<string, string>;
  /** For "check-digit": the digit the other digits call for, and the one typed. */
  expectedCheckDigit?: string;
  typedCheckDigit?: string;
  symbology: BarcodeSymbology;
  /** The exact value encoded, including any computed check digit */
  text: string;
  /** Human-friendly grouped version of `text` for display under the bars */
  displayText: string;
  /** Widths of alternating bar/space runs in modules, starting with a bar (index 0) */
  widths: number[];
  /** Quiet zone to the left of the bars, in modules */
  quietZoneModules: number;
  /** Quiet zone to the right of the bars, in modules */
  quietZoneRightModules: number;
  /** Code 128 and GS1-128: symbol values from start to stop. */
  symbols?: number[];
  /** Code 39: the characters as drawn (shift pairs written out). */
  raw?: string;
  /** GS1-128: the parsed application identifiers. */
  elements?: Gs1Element[];
  /** A 2- or 5-digit add-on: its digits and bar widths. */
  addon?: { text: string; widths: number[] };
}

/**
 * Quiet zones in modules, left / right. GS1 General Specifications 5.2.3.4: EAN-13 11 / 7,
 * UPC-A 9 / 9, EAN-8 7 / 7, UPC-E 9 / 7, GS1-128 and ITF-14 10 / 10. Code 128, Code 39 and the
 * rest need 10 / 10. EAN-13 gets 11 / 9 and UPC-A 10 / 10 so both symbols are 115 modules wide.
 */
const QUIET_ZONES: Record<BarcodeSymbology, { left: number; right: number }> = {
  code128: { left: 10, right: 10 },
  gs1128: { left: 10, right: 10 },
  ean13: { left: 11, right: 9 },
  ean8: { left: 7, right: 7 },
  upca: { left: 10, right: 10 },
  upce: { left: 9, right: 7 },
  isbn: { left: 11, right: 9 },
  itf14: { left: 10, right: 10 },
  itf: { left: 10, right: 10 },
  code39: { left: 10, right: 10 },
  code93: { left: 10, right: 10 },
  codabar: { left: 10, right: 10 },
  msi: { left: 12, right: 12 },
  pharmacode: { left: 6, right: 6 },
};

/** A value each format accepts, for placeholders and samples. */
export const BARCODE_SAMPLES: Record<BarcodeSymbology, string> = {
  code128: "Hello World 123",
  gs1128: "(01)09521234543213(17)261231(10)ABC123",
  ean13: "400638133393",
  ean8: "9638507",
  upca: "03600029145",
  upce: "0425261",
  isbn: "978-0-306-40615-7",
  itf14: "1540014128876",
  itf: "1234567890",
  code39: "PART-1024",
  code93: "PART-1024",
  codabar: "A40156B",
  msi: "1234567",
  pharmacode: "1234",
};

/** Wide elements: 2.5 modules in ITF-14 (the GS1 target), 3 elsewhere. */
const WIDE: Partial<Record<BarcodeSymbology, number>> = { itf14: 2.5 };

function emptyResult(symbology: BarcodeSymbology): BarcodeResult {
  return {
    ok: false,
    error: null,
    errorCode: null,
    symbology,
    text: "",
    displayText: "",
    widths: [],
    quietZoneModules: QUIET_ZONES[symbology].left,
    quietZoneRightModules: QUIET_ZONES[symbology].right,
  };
}

function errorResult(
  symbology: BarcodeSymbology,
  errorCode: BarcodeErrorCode,
  error: string,
  extra: Partial<BarcodeResult> = {},
): BarcodeResult {
  return { ...emptyResult(symbology), error, errorCode, ...extra };
}

function okResult(
  symbology: BarcodeSymbology,
  text: string,
  displayText: string,
  widths: number[],
  extra: Partial<BarcodeResult> = {},
): BarcodeResult {
  return { ...emptyResult(symbology), ok: true, text, displayText, widths, ...extra };
}

/**
 * A full EAN/UPC whose last digit is not the GS1 check digit of the others is a typo
 * somewhere. Encoding the "corrected" number would print someone else's product, so it
 * is refused with the digit the first part calls for.
 */
function checkDigitError(
  symbology: BarcodeSymbology,
  typed: string,
  expected: number | string,
): BarcodeResult {
  return errorResult(
    symbology,
    "check-digit",
    `The check digit should be ${expected}, not ${typed}. Check the other digits, or leave the last one off and it will be calculated.`,
    {
      expectedCheckDigit: String(expected),
      typedCheckDigit: typed,
      errorParams: { expected: String(expected), typed },
    },
  );
}

function runLengthEncode(binary: string): number[] {
  const widths: number[] = [];
  let i = 0;
  while (i < binary.length) {
    let j = i;
    while (j < binary.length && binary[j] === binary[i]) j++;
    widths.push(j - i);
    i = j;
  }
  return widths;
}

// --- EAN / UPC ---

/** What people type between groups of digits: spaces, dashes, invisible marks of a paste. */
const SEPARATORS = /[\s\p{Pd}−\p{Cf}]/gu;

/** Names the stray character and its place in what was typed, counted from 1. */
function notDigit(
  symbology: BarcodeSymbology,
  typed: string,
  char: string,
  offset = 0,
): BarcodeResult {
  return errorResult(
    symbology,
    "digits-only",
    `"${char}" is not a digit. This format takes digits only.`,
    { errorParams: { char, pos: String([...typed].indexOf(char) + 1 + offset) } },
  );
}

/**
 * The digits of a number typed in groups. Any other character is a typo and an error: with a
 * letter O dropped, the rest would be a valid number of somebody else's product.
 */
function digitsOf(symbology: BarcodeSymbology, raw: string): string | BarcodeResult {
  const digits = raw.replace(SEPARATORS, "");
  const stray = /[^0-9]/u.exec(digits)?.[0];
  return stray === undefined ? digits : notDigit(symbology, raw.trim(), stray);
}

/** Appends the check digit, or verifies the one that was typed. */
function withCheckDigit(
  symbology: BarcodeSymbology,
  digits: string,
  length: number,
): string | BarcodeResult {
  const data = digits.slice(0, length - 1);
  const check = gs1CheckDigit(data);
  if (digits.length === length && digits[length - 1] !== String(check)) {
    return checkDigitError(symbology, digits[length - 1], check);
  }
  return data + check;
}

function ean13Bars(full: string): number[] {
  const parity = EAN13_PARITY[Number(full[0])];
  let binary = "101";
  for (let i = 1; i <= 6; i++) binary += (parity[i - 1] === "L" ? L_CODE : G_CODE)[Number(full[i])];
  binary += "01010";
  for (let i = 7; i <= 12; i++) binary += R_CODE[Number(full[i])];
  return runLengthEncode(`${binary}101`);
}

function groupEan13(digits: string): string {
  return `${digits.slice(0, 1)} ${digits.slice(1, 7)} ${digits.slice(7, 13)}`;
}

function generateEan13(rawInput: string): BarcodeResult {
  const digits = digitsOf("ean13", rawInput);
  if (typeof digits !== "string") return digits;
  if (!digits) return emptyResult("ean13");
  if (digits.length !== 12 && digits.length !== 13) {
    return errorResult(
      "ean13",
      "ean13-length",
      "EAN-13 needs 12 digits (the 13th check digit is calculated for you).",
      { errorParams: { have: String(digits.length) } },
    );
  }
  const full = withCheckDigit("ean13", digits, 13);
  if (typeof full !== "string") return full;
  return okResult("ean13", full, groupEan13(full), ean13Bars(full));
}

function generateEan8(rawInput: string): BarcodeResult {
  const digits = digitsOf("ean8", rawInput);
  if (typeof digits !== "string") return digits;
  if (!digits) return emptyResult("ean8");
  if (digits.length !== 7 && digits.length !== 8) {
    return errorResult(
      "ean8",
      "ean8-length",
      "EAN-8 needs 7 digits (the 8th check digit is calculated for you).",
      { errorParams: { have: String(digits.length) } },
    );
  }
  const full = withCheckDigit("ean8", digits, 8);
  if (typeof full !== "string") return full;
  let binary = "101";
  for (let i = 0; i < 4; i++) binary += L_CODE[Number(full[i])];
  binary += "01010";
  for (let i = 4; i < 8; i++) binary += R_CODE[Number(full[i])];
  return okResult(
    "ean8",
    full,
    `${full.slice(0, 4)} ${full.slice(4)}`,
    runLengthEncode(`${binary}101`),
  );
}

function groupUpcA(digits: string): string {
  return `${digits.slice(0, 1)} ${digits.slice(1, 6)} ${digits.slice(6, 11)} ${digits.slice(11, 12)}`;
}

function generateUpcA(rawInput: string): BarcodeResult {
  const digits = digitsOf("upca", rawInput);
  if (typeof digits !== "string") return digits;
  if (!digits) return emptyResult("upca");
  if (digits.length !== 11 && digits.length !== 12) {
    return errorResult(
      "upca",
      "upca-length",
      "UPC-A needs 11 digits (the 12th check digit is calculated for you).",
      { errorParams: { have: String(digits.length) } },
    );
  }
  const full = withCheckDigit("upca", digits, 12);
  if (typeof full !== "string") return full;
  // Bar for bar an EAN-13 with a leading zero.
  return okResult("upca", full, groupUpcA(full), ean13Bars(`0${full}`));
}

function generateUpcE(rawInput: string): BarcodeResult {
  const digits = digitsOf("upce", rawInput);
  if (typeof digits !== "string") return digits;
  if (!digits) return emptyResult("upce");
  let short = "";
  if (digits.length === 11 || digits.length === 12) {
    // A UPC-A number: compress it when its zeros allow.
    const full = withCheckDigit("upce", digits, 12);
    if (typeof full !== "string") return full;
    short = compressUpcA(full) ?? "";
    if (!short)
      return errorResult("upce", "upce-length", "This UPC-A number has no UPC-E form.", {
        errorParams: { have: String(digits.length) },
      });
  } else if (digits.length >= 6 && digits.length <= 8) {
    const body = digits.length === 6 ? `0${digits}` : digits;
    if (body[0] !== "0")
      return errorResult("upce", "upce-system", "UPC-E numbers start with 0.", {
        errorParams: { typed: body[0] },
      });
    const expanded = expandUpcE(`${body.slice(0, 7)}0`) ?? "";
    const check = gs1CheckDigit(expanded.slice(0, 11));
    if (body.length === 8 && body[7] !== String(check))
      return checkDigitError("upce", body[7], check);
    short = body.slice(0, 7) + check;
  } else {
    return errorResult(
      "upce",
      "upce-length",
      "UPC-E needs 6, 7 or 8 digits, or a 12-digit UPC-A that can be shortened.",
      { errorParams: { have: String(digits.length) } },
    );
  }
  if (short[0] !== "0")
    return errorResult("upce", "upce-system", "UPC-E numbers start with 0.", {
      errorParams: { typed: short[0] },
    });
  const parity = UPCE_PARITY[Number(short[7])];
  let binary = "101";
  for (let i = 0; i < 6; i++) binary += (parity[i] === "L" ? L_CODE : G_CODE)[Number(short[i + 1])];
  return okResult(
    "upce",
    short,
    `${short[0]} ${short.slice(1, 7)} ${short[7]}`,
    runLengthEncode(`${binary}010101`),
  );
}

function generateIsbn(rawInput: string): BarcodeResult {
  const raw = rawInput.trim();
  const typed = raw.replace(/^isbn(-1[03])?:?\s*/i, "");
  const bare = typed.replace(SEPARATORS, "");
  if (!bare) return emptyResult("isbn");
  // X is the check digit 10 of an ISBN-10: only the last of ten characters.
  const stray = /[^0-9]/u.exec(/^\d{9}x$/i.test(bare) ? bare.slice(0, 9) : bare)?.[0];
  if (stray !== undefined) return notDigit("isbn", typed, stray, raw.length - typed.length);
  const chars = bare.toUpperCase();
  let full = "";
  if (/^\d{9}[\dX]$/.test(chars)) {
    const check = isbn10Check(chars.slice(0, 9));
    if (check !== chars[9]) return checkDigitError("isbn", chars[9], check);
    const data = `978${chars.slice(0, 9)}`;
    full = data + gs1CheckDigit(data);
  } else if (/^\d{12,13}$/.test(chars)) {
    if (!/^97[89]/.test(chars))
      return errorResult("isbn", "isbn-prefix", "An ISBN-13 starts with 978 or 979.");
    const checked = withCheckDigit("isbn", chars, 13);
    if (typeof checked !== "string") return checked;
    full = checked;
  } else {
    return errorResult("isbn", "isbn-length", "An ISBN has 13 digits, or 10 on older books.", {
      errorParams: { have: String(chars.length) },
    });
  }
  // Hyphens belong to the number only where the publisher put them: keep a typed ISBN-13.
  const hyphenated = /^97[89][\d -]+$/.test(typed) && chars.length === 13 ? typed : full;
  return okResult("isbn", full, `ISBN ${hyphenated}`, ean13Bars(full));
}

// --- add-ons ---

function addonBars(digits: string): number[] {
  const d = [...digits].map(Number);
  const parity =
    digits.length === 2
      ? ADDON2_PARITY[Number(digits) % 4]
      : ADDON5_PARITY[(3 * (d[0] + d[2] + d[4]) + 9 * (d[1] + d[3])) % 10];
  const body = d.map((n, i) => (parity[i] === "L" ? L_CODE : G_CODE)[n]).join("01");
  return runLengthEncode(`1011${body}`);
}

// --- Code 128 ---

const CODE128_START = { A: 103, B: 104, C: 105 } as const;
const CODE128_CODE = { A: 101, B: 100, C: 99 } as const;
const CODE128_SHIFT = 98;
const CODE128_FNC1 = 102;
const CODE128_STOP = 106;
export const CODE128_MAX_LENGTH = 80;

/** FNC1 inside the data to encode. Not a character any input can hold after validation. */
const FNC1 = "";

type Set128 = "A" | "B" | "C";

/** Symbol value of one character in set A or B, or -1. */
function value128(ch: string, set: "A" | "B"): number {
  if (ch === FNC1) return CODE128_FNC1;
  const code = ch.charCodeAt(0);
  if (code > 127) return -1;
  if (set === "B") return code >= 32 ? code - 32 : -1;
  if (code < 32) return code + 64;
  return code < 96 ? code - 32 : -1;
}

/**
 * The shortest sequence of symbols for `text`, by dynamic programming over the code sets
 * (A with control characters, B with lowercase, C with digit pairs). Ties stay in the current
 * set and start in B, as label printers do. `only` forces one set.
 */
function code128Symbols(text: string, only: Code128Set = "auto"): number[] | null {
  const n = text.length;
  const sets: Set128[] = only === "auto" ? ["B", "C", "A"] : [only];
  interface Step {
    cost: number;
    emit: number[];
    next: number;
    set: Set128;
  }
  const none: Step = { cost: Number.POSITIVE_INFINITY, emit: [], next: 0, set: "B" };
  const best: Array<Record<Set128, Step>> = new Array(n + 1);
  best[n] = {
    A: { cost: 0, emit: [], next: n, set: "A" },
    B: { cost: 0, emit: [], next: n, set: "B" },
    C: { cost: 0, emit: [], next: n, set: "C" },
  };
  for (let i = n - 1; i >= 0; i--) {
    const direct: Record<Set128, Step> = { A: none, B: none, C: none };
    for (const set of sets) {
      let emit: number[] = [];
      let used = 0;
      if (set === "C") {
        if (text[i] === FNC1) {
          emit = [CODE128_FNC1];
          used = 1;
        } else if (/^\d\d$/.test(text.slice(i, i + 2))) {
          emit = [Number(text.slice(i, i + 2))];
          used = 2;
        }
      } else {
        const v = value128(text[i], set);
        if (v >= 0) {
          emit = [v];
          used = 1;
        } else if (only === "auto") {
          const shifted = value128(text[i], set === "A" ? "B" : "A");
          if (shifted >= 0) {
            emit = [CODE128_SHIFT, shifted];
            used = 1;
          }
        }
      }
      if (used)
        direct[set] = { cost: emit.length + best[i + used][set].cost, emit, next: i + used, set };
    }
    best[i] = { A: direct.A, B: direct.B, C: direct.C };
    for (const set of sets) {
      for (const other of sets) {
        if (other === set || direct[other].cost + 1 >= best[i][set].cost) continue;
        best[i][set] = {
          cost: direct[other].cost + 1,
          emit: [CODE128_CODE[other], ...direct[other].emit],
          next: direct[other].next,
          set: other,
        };
      }
    }
  }
  let start: Set128 = sets[0];
  for (const set of sets) if (best[0][set].cost < best[0][start].cost) start = set;
  if (!Number.isFinite(best[0][start].cost)) return null;
  const symbols: number[] = [CODE128_START[start]];
  let i = 0;
  let set = start;
  while (i < n) {
    const step = best[i][set];
    symbols.push(...step.emit);
    i = step.next;
    set = step.set;
  }
  return symbols;
}

function finish128(symbols: number[]): { symbols: number[]; widths: number[] } {
  let checksum = symbols[0];
  for (let i = 1; i < symbols.length; i++) checksum += symbols[i] * i;
  const all = [...symbols, checksum % 103, CODE128_STOP];
  return { symbols: all, widths: all.flatMap((v) => [...CODE128_PATTERNS[v]].map(Number)) };
}

/** Turns \t, \r, \n, \\ and \xHH into the characters they name. */
export function readEscapes(text: string): string {
  return text.replace(/\\(?:x([0-9a-fA-F]{2})|([trn\\]))/g, (_, hex?: string, ch?: string) => {
    if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
    return ch === "t" ? "\t" : ch === "r" ? "\r" : ch === "n" ? "\n" : "\\";
  });
}

function generateCode128(rawInput: string, options: BarcodeOptions): BarcodeResult {
  const trimmed = rawInput.trim();
  if (!trimmed) return emptyResult("code128");
  const text = options.escapes ? readEscapes(trimmed) : trimmed;
  if (text.length > CODE128_MAX_LENGTH) {
    return errorResult(
      "code128",
      "too-long",
      `Text is too long — Code 128 supports up to ${CODE128_MAX_LENGTH} characters here.`,
      { errorParams: { max: String(CODE128_MAX_LENGTH), have: String(text.length) } },
    );
  }
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (ch.length > 1 || code > 127 || (!options.escapes && (code < 32 || code > 126))) {
      return errorResult(
        "code128",
        "non-ascii",
        "Code 128 only supports standard keyboard characters (ASCII 32–126).",
        { errorParams: { char: ch } },
      );
    }
  }
  const set = options.set ?? "auto";
  const symbols = code128Symbols(text, set);
  if (!symbols) {
    const message = {
      A: "Code set A has no lowercase letters.",
      B: "Code set B has no control characters.",
      C: "Code set C takes an even number of digits and nothing else.",
      auto: "",
    }[set];
    return errorResult("code128", `set-${set.toLowerCase()}` as BarcodeErrorCode, message);
  }
  const done = finish128(symbols);
  // Control characters have no glyph: a space in the line under the bars.
  const shown = [...text].map((c) => (c.charCodeAt(0) < 32 || c === "\u007f" ? " " : c)).join("");
  return okResult("code128", text, shown.trim(), done.widths, { symbols: done.symbols });
}

function generateGs1128(rawInput: string): BarcodeResult {
  if (!rawInput.trim()) return emptyResult("gs1128");
  const parsed = parseGs1(rawInput);
  if (!parsed.ok) {
    return errorResult(
      "gs1128",
      parsed.errorCode ?? "gs1-format",
      "Type application identifiers in brackets, like (01)09521234543213(10)ABC123.",
      {
        errorParams: parsed.params,
        ...(parsed.errorCode === "gs1-check"
          ? { expectedCheckDigit: parsed.params.expected, typedCheckDigit: parsed.params.typed }
          : {}),
      },
    );
  }
  const symbols = code128Symbols(FNC1 + parsed.data.split("\u001d").join(FNC1)) ?? [];
  const done = finish128(symbols);
  return okResult("gs1128", parsed.hri, parsed.hri, done.widths, {
    symbols: done.symbols,
    elements: parsed.elements,
  });
}

// --- two-width symbologies ---

const wideNarrow = (pattern: string, wide: number): number[] =>
  [...pattern].map((c) => (c === "w" ? wide : 1));

function itfWidths(digits: string, wide: number): number[] {
  const widths = [1, 1, 1, 1];
  for (let i = 0; i < digits.length; i += 2) {
    const bars = ITF_PATTERNS[Number(digits[i])];
    const spaces = ITF_PATTERNS[Number(digits[i + 1])];
    for (let k = 0; k < 5; k++) {
      widths.push(bars[k] === "w" ? wide : 1, spaces[k] === "w" ? wide : 1);
    }
  }
  return [...widths, wide, 1, 1];
}

function generateItf14(rawInput: string): BarcodeResult {
  const digits = digitsOf("itf14", rawInput);
  if (typeof digits !== "string") return digits;
  if (!digits) return emptyResult("itf14");
  if (digits.length !== 13 && digits.length !== 14) {
    return errorResult(
      "itf14",
      "itf14-length",
      "ITF-14 needs 13 digits (the 14th check digit is calculated for you).",
      { errorParams: { have: String(digits.length) } },
    );
  }
  const full = withCheckDigit("itf14", digits, 14);
  if (typeof full !== "string") return full;
  return okResult(
    "itf14",
    full,
    `${full[0]} ${full.slice(1, 3)} ${full.slice(3, 8)} ${full.slice(8, 13)} ${full[13]}`,
    itfWidths(full, WIDE.itf14 ?? 3),
  );
}

const TEXT_MAX = 48;

const tooLong = (symbology: BarcodeSymbology, have: number, max = TEXT_MAX) =>
  errorResult(symbology, "too-long", `Too long: up to ${max} characters.`, {
    errorParams: { max: String(max), have: String(have) },
  });

function generateItf(rawInput: string, options: BarcodeOptions): BarcodeResult {
  const text = digitsOf("itf", rawInput);
  if (typeof text !== "string") return text;
  if (!text) return emptyResult("itf");
  if (text.length > TEXT_MAX) return tooLong("itf", text.length);
  const full = options.check ? text + gs1CheckDigit(text) : text;
  if (full.length % 2 === 1)
    return errorResult(
      "itf",
      "itf-odd",
      "Interleaved 2 of 5 encodes digits in pairs: add a leading zero or the check digit.",
    );
  return okResult("itf", full, full, itfWidths(full, 3));
}

function generateCode39(rawInput: string, options: BarcodeOptions): BarcodeResult {
  const text = rawInput.trim();
  if (!text) return emptyResult("code39");
  if (text.length > TEXT_MAX) return tooLong("code39", text.length);
  let encoded = "";
  for (const ch of text) {
    if (CODE39_CHARS.includes(ch) && !(options.fullAscii && "$/+%".includes(ch))) {
      encoded += ch;
      continue;
    }
    const pair =
      options.fullAscii && ch.length === 1 && ch.charCodeAt(0) < 128
        ? shiftPair(ch.charCodeAt(0))
        : null;
    if (!pair)
      return errorResult(
        "code39",
        "code39-chars",
        "Code 39 has capital letters, digits, space and - . $ / + %.",
        { errorParams: { char: ch } },
      );
    encoded += pair.join("");
  }
  let shown = text;
  if (options.check) {
    let sum = 0;
    for (const ch of encoded) sum += CODE39_CHARS.indexOf(ch);
    encoded += CODE39_CHARS[sum % 43];
    shown = text + CODE39_CHARS[sum % 43];
  }
  const widths = [...`*${encoded}*`].flatMap((ch, i) => [
    ...(i ? [1] : []),
    ...wideNarrow(CODE39_PATTERNS[ch], 3),
  ]);
  return okResult("code39", shown, shown, widths, { raw: encoded });
}

function generateCode93(rawInput: string): BarcodeResult {
  const text = rawInput.trim();
  if (!text) return emptyResult("code93");
  if (text.length > TEXT_MAX) return tooLong("code93", text.length);
  const shiftChar: Record<string, string> = { $: "a", "%": "b", "/": "c", "+": "d" };
  const values: number[] = [];
  for (const ch of text) {
    const direct = /[0-9A-Z\-. $/+%]/.test(ch) ? CODE93_CHARS.indexOf(ch) : -1;
    if (direct >= 0) {
      values.push(direct);
      continue;
    }
    const pair = ch.length === 1 && ch.charCodeAt(0) < 128 ? shiftPair(ch.charCodeAt(0)) : null;
    if (!pair)
      return errorResult("code93", "non-ascii", "Code 93 takes keyboard characters (ASCII).", {
        errorParams: { char: ch },
      });
    values.push(CODE93_CHARS.indexOf(shiftChar[pair[0]]), CODE93_CHARS.indexOf(pair[1]));
  }
  const weighted = (list: number[], max: number) =>
    list.reduce((sum, v, i) => sum + v * (((list.length - 1 - i) % max) + 1), 0) % 47;
  const c = weighted(values, 20);
  const k = weighted([...values, c], 15);
  const widths = [47, ...values, c, k, 47].flatMap((v) => [...CODE93_PATTERNS[v]].map(Number));
  return okResult("code93", text, text, [...widths, 1]);
}

function generateCodabar(rawInput: string): BarcodeResult {
  const typed = rawInput.trim().toUpperCase();
  if (!typed) return emptyResult("codabar");
  if (typed.length > TEXT_MAX) return tooLong("codabar", typed.length);
  // Start and stop letters may be left out: A…A then.
  const text = /^[A-D].*[A-D]$/.test(typed) && typed.length > 2 ? typed : `A${typed}A`;
  if (!/^[A-D][0-9\-$:/.+]+[A-D]$/.test(text))
    return errorResult(
      "codabar",
      "codabar-chars",
      "Codabar takes digits and - $ : / . + between two letters A to D.",
    );
  const widths = [...text].flatMap((ch, i) => [
    ...(i ? [1] : []),
    ...wideNarrow(CODABAR_PATTERNS[ch], 3),
  ]);
  return okResult("codabar", text, text, widths);
}

function luhn(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = Number(digits[digits.length - 1 - i]);
    const doubled = i % 2 === 0 ? d * 2 : d;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return (10 - (sum % 10)) % 10;
}

function generateMsi(rawInput: string): BarcodeResult {
  const text = digitsOf("msi", rawInput);
  if (typeof text !== "string") return text;
  if (!text) return emptyResult("msi");
  if (text.length > TEXT_MAX) return tooLong("msi", text.length);
  const full = text + luhn(text);
  const bits = [...full].map((d) => Number(d).toString(2).padStart(4, "0")).join("");
  const body = [...bits].flatMap((b) => (b === "1" ? [2, 1] : [1, 2]));
  return okResult("msi", full, full, [2, 1, ...body, 1, 2, 1]);
}

function generatePharmacode(rawInput: string): BarcodeResult {
  const text = rawInput.trim();
  if (!text) return emptyResult("pharmacode");
  const n = /^\d{1,6}$/.test(text) ? Number(text) : Number.NaN;
  if (!(n >= 3 && n <= 131070))
    return errorResult(
      "pharmacode",
      "pharmacode-range",
      "Pharmacode takes a whole number from 3 to 131070.",
    );
  const bars: number[] = [];
  let z = n;
  while (z > 0) {
    if (z % 2 === 0) {
      bars.unshift(3);
      z = (z - 2) / 2;
    } else {
      bars.unshift(1);
      z = (z - 1) / 2;
    }
  }
  const widths = bars.flatMap((b, i) => (i ? [2, b] : [b]));
  return okResult("pharmacode", String(n), String(n), widths);
}

/** Formats that can carry a 2- or 5-digit add-on. */
export const ADDON_SYMBOLOGIES: readonly BarcodeSymbology[] = ["ean13", "upca", "upce", "isbn"];

export function generateBarcode(
  rawInput: string,
  symbology: BarcodeSymbology,
  options: BarcodeOptions = {},
): BarcodeResult {
  const result = (() => {
    switch (symbology) {
      case "ean13":
        return generateEan13(rawInput);
      case "ean8":
        return generateEan8(rawInput);
      case "upca":
        return generateUpcA(rawInput);
      case "upce":
        return generateUpcE(rawInput);
      case "isbn":
        return generateIsbn(rawInput);
      case "itf14":
        return generateItf14(rawInput);
      case "itf":
        return generateItf(rawInput, options);
      case "code39":
        return generateCode39(rawInput, options);
      case "code93":
        return generateCode93(rawInput);
      case "codabar":
        return generateCodabar(rawInput);
      case "msi":
        return generateMsi(rawInput);
      case "pharmacode":
        return generatePharmacode(rawInput);
      case "gs1128":
        return generateGs1128(rawInput);
      default:
        return generateCode128(rawInput, options);
    }
  })();
  const addon = options.addon?.replace(/\s/g, "") ?? "";
  if (!result.ok || !addon || !ADDON_SYMBOLOGIES.includes(symbology)) return result;
  if (!/^(\d{2}|\d{5})$/.test(addon))
    return errorResult(symbology, "addon", "An add-on has 2 or 5 digits.");
  return { ...result, addon: { text: addon, widths: addonBars(addon) } };
}

/**
 * Reads a drawing back the way a red-light scanner would, with its colours, and compares the
 * value. Null means no scanner would read it.
 */
export function readBack(
  result: BarcodeResult,
  drawing: Drawing,
  color = "#000000",
  background = "#ffffff",
): { decoded: Decoded; same: boolean } | null {
  const { symbology } = result;
  const decoded = decodeRow(scanRow(drawing, color, background), {
    also: symbology === "msi" || symbology === "pharmacode" ? symbology : undefined,
  });
  if (!decoded) return null;
  let text = decoded.text;
  let expected = result.raw ?? result.text;
  if (symbology === "gs1128")
    text = (splitGs1(text) ?? []).map((e) => `(${e.ai})${e.value}`).join("");
  // A 13-digit number with a leading zero has the same bars as its UPC-A.
  if ((symbology === "ean13" || symbology === "isbn") && decoded.format === "upca")
    expected = expected.replace(/^0/, "");
  return { decoded, same: text === expected };
}

/** The format a bare number most likely is; anything else is Code 128. */
export function detectSymbology(value: string): BarcodeSymbology {
  const v = value.trim();
  if (/^\(\d{2,4}\)/.test(v) && parseGs1(v).ok) return "gs1128";
  const digits = v.replace(/[\s-]/g, "");
  const full = (s: BarcodeSymbology) => generateBarcode(digits, s).ok;
  if (/^97[89]\d{10}$/.test(digits) && full("isbn")) return "isbn";
  if (/^\d{13}$/.test(digits) && full("ean13")) return "ean13";
  if (/^\d{12}$/.test(digits) && full("upca")) return "upca";
  if (/^\d{14}$/.test(digits) && full("itf14")) return "itf14";
  if (/^\d{8}$/.test(digits) && full("ean8")) return "ean8";
  return "code128";
}

// --- showing the work ---

export interface Code128Step {
  position: number;
  value: number;
  set: Set128;
  kind: "start" | "data" | "switch" | "shift" | "fnc1" | "check" | "stop";
  /** What the symbol stands for: "H", "12", "START B", "→ C". */
  label: string;
  /** Weight in the check sum, and the product. */
  weight: number;
  product: number;
}

const CONTROL_NAMES =
  "NUL SOH STX ETX EOT ENQ ACK BEL BS TAB LF VT FF CR SO SI DLE DC1 DC2 DC3 DC4 NAK SYN ETB CAN EM SUB ESC FS GS RS US".split(
    " ",
  );

/** What a Code 128 symbol value means in one code set (the printed Code 128 table). */
export function code128Meaning(value: number, set: Set128): string {
  if (value === 106) return "STOP";
  if (value >= 103) return `START ${"ABC"[value - 103]}`;
  if (value === CODE128_FNC1) return "FNC1";
  if (set === "C") {
    if (value < 100) return String(value).padStart(2, "0");
    return value === 100 ? "CODE B" : "CODE A";
  }
  if (value < 64) return value === 0 ? "space" : String.fromCharCode(value + 32);
  if (value < 96) {
    if (set === "A") return CONTROL_NAMES[value - 64];
    return value === 95 ? "DEL" : String.fromCharCode(value + 32);
  }
  if (value === 96) return "FNC3";
  if (value === 97) return "FNC2";
  if (value === 98) return set === "A" ? "SHIFT B" : "SHIFT A";
  if (value === 99) return "CODE C";
  if (set === "A") return value === 100 ? "CODE B" : "FNC4";
  return value === 100 ? "FNC4" : "CODE A";
}

/** Symbol by symbol: what each one encodes, its weight, and the check sum. */
export function explainCode128(symbols: number[]): {
  steps: Code128Step[];
  sum: number;
  check: number;
} {
  const steps: Code128Step[] = [];
  let set: Set128 = "B";
  let shifted = false;
  let sum = 0;
  symbols.forEach((value, i) => {
    const last = i === symbols.length - 1;
    const isCheck = i === symbols.length - 2;
    const weight = last || isCheck ? 0 : Math.max(1, i);
    const product = value * weight;
    sum += product;
    let kind: Code128Step["kind"] = "data";
    let shownSet: Set128 = set;
    if (last) kind = "stop";
    else if (isCheck) kind = "check";
    else if (i === 0) {
      kind = "start";
      set = (["A", "B", "C"] as const)[value - 103];
      shownSet = set;
    } else if (value === CODE128_FNC1) kind = "fnc1";
    else if (set !== "C" && value === CODE128_SHIFT) {
      kind = "shift";
      shifted = true;
    } else if (
      value === CODE128_CODE.C ||
      value === CODE128_CODE.B ||
      (value === CODE128_CODE.A && set !== "A")
    ) {
      if (!(set === "C" && value === 99)) kind = "switch";
    }
    if (kind === "data" && shifted) {
      shownSet = set === "A" ? "B" : "A";
      shifted = false;
    }
    steps.push({
      position: i,
      value,
      set: shownSet,
      kind,
      label: kind === "check" ? String(value) : code128Meaning(value, shownSet),
      weight,
      product,
    });
    if (kind === "switch")
      set = value === CODE128_CODE.C ? "C" : value === CODE128_CODE.B ? "B" : "A";
  });
  return { steps, sum, check: sum % 103 };
}

/**
 * The text to type in a Code 128 font (Libre Barcode 128 and fonts with the same mapping):
 * symbol values 0 to 94 are characters 32 to 126, 95 to 106 are 195 to 206.
 */
export function code128FontText(symbols: number[]): string {
  return symbols
    .map((v) => (v === 0 ? "Â" : String.fromCharCode(v < 95 ? v + 32 : v + 100)))
    .join("");
}

export interface NumberFacts {
  forms: GtinForms;
  steps: CheckDigitStep[];
  sum: number;
  check: number;
}

/** The other forms of an EAN/UPC/ITF-14 number and how its check digit comes out. */
export function numberFacts(result: BarcodeResult): NumberFacts | null {
  if (!result.ok) return null;
  let digits = "";
  if (["ean13", "ean8", "upca", "isbn", "itf14"].includes(result.symbology)) digits = result.text;
  if (result.symbology === "upce") digits = expandUpcE(result.text) ?? "";
  const forms = digits ? gtinForms(digits) : null;
  if (!forms) return null;
  return { forms, ...gs1CheckSteps(digits.slice(0, -1)) };
}
