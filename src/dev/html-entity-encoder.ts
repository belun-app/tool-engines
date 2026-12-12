import { ENTITY_DATA, LEGACY_NAMES } from "./_html-entities.js";

export { ENTITY_COUNT } from "./_html-entities.js";

export interface HtmlEntityResult {
  result: string;
  error: string | null;
  /** How many character references were replaced. */
  decoded: number;
  /** Distinct `&name;` references that are not in the HTML standard, left as typed. */
  unknown: string[];
}

// The five characters that must be escaped for safe embedding in HTML markup.
const CHAR_TO_NAMED: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Escape a string for safe embedding in HTML. Always escapes the five markup
 * characters (& < > " '). When `encodeNonAscii` is true, every character above
 * U+007F is also converted to a hexadecimal numeric entity (&#xNN;), which is
 * useful for pasting international text into ASCII-only contexts like email.
 */
export function encodeHtmlEntities(input: string, encodeNonAscii = false): string {
  if (!input) return "";

  let out = "";
  // Iterate by code point so surrogate pairs (emoji, astral characters) stay intact.
  for (const ch of input) {
    const named = CHAR_TO_NAMED[ch];
    if (named) {
      out += named;
      continue;
    }
    if (encodeNonAscii) {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp > 127) {
        out += `&#x${cp.toString(16).toUpperCase()};`;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

// Name (without "&" and ";") -> characters, for all names of the HTML standard.
let namedMap: Map<string, string> | null = null;
let legacySet: Set<string> | null = null;
let longestName = 0;

function tables(): { named: Map<string, string>; legacy: Set<string> } {
  if (!namedMap || !legacySet) {
    namedMap = new Map();
    for (const line of ENTITY_DATA) {
      for (const pair of line.split(" ")) {
        const eq = pair.indexOf("=");
        const name = pair.slice(0, eq);
        const cps = pair
          .slice(eq + 1)
          .split(".")
          .map((c) => Number.parseInt(c, 36));
        namedMap.set(name, String.fromCodePoint(...cps));
        if (name.length > longestName) longestName = name.length;
      }
    }
    legacySet = new Set(LEGACY_NAMES.flatMap((line) => line.split(" ")));
  }
  return { named: namedMap, legacy: legacySet };
}

/** Looks up a name of the HTML standard (without "&" and ";"); undefined when it is not one. */
export function namedEntity(name: string): string | undefined {
  return tables().named.get(name);
}

// Numeric references to C1 control code points are read as Windows-1252, as
// the HTML standard's "numeric character reference end state" says.
const C1_TO_CP1252: Record<number, number> = {
  128: 0x20ac,
  130: 0x201a,
  131: 0x0192,
  132: 0x201e,
  133: 0x2026,
  134: 0x2020,
  135: 0x2021,
  136: 0x02c6,
  137: 0x2030,
  138: 0x0160,
  139: 0x2039,
  140: 0x0152,
  142: 0x017d,
  145: 0x2018,
  146: 0x2019,
  147: 0x201c,
  148: 0x201d,
  149: 0x2022,
  150: 0x2013,
  151: 0x2014,
  152: 0x02dc,
  153: 0x2122,
  154: 0x0161,
  155: 0x203a,
  156: 0x0153,
  158: 0x017e,
  159: 0x0178,
};

const REPLACEMENT = String.fromCharCode(0xfffd);

function numericToChar(code: number): string {
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return REPLACEMENT;
  return String.fromCodePoint(C1_TO_CP1252[code] ?? code);
}

const ALNUM = /[0-9A-Za-z]/;
const DIGIT = /[0-9]/;
const HEX = /[0-9A-Fa-f]/;

/**
 * Decode character references the way a browser does in page text (the HTML
 * standard's tokenizer): all 2,231 named references, decimal and hex numeric
 * ones with or without the semicolon, the 106 legacy names that work without a
 * semicolon (&copy 2026), C1 code points mapped through Windows-1252, and NUL,
 * surrogates and values above U+10FFFF turned into U+FFFD. Unknown names are
 * left as typed and listed in `unknown`. Decodes one level only.
 */
export function decodeHtmlEntities(input: string): HtmlEntityResult {
  if (!input) return { result: "", error: null, decoded: 0, unknown: [] };
  const { named, legacy } = tables();

  let out = "";
  let decoded = 0;
  const unknown = new Set<string>();
  let i = 0;
  const n = input.length;

  while (i < n) {
    const amp = input.indexOf("&", i);
    if (amp === -1) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, amp);
    let j = amp + 1;

    if (input[j] === "#") {
      j++;
      const hex = input[j] === "x" || input[j] === "X";
      if (hex) j++;
      const digit = hex ? HEX : DIGIT;
      const digitsStart = j;
      let code = 0;
      while (j < n && digit.test(input[j])) {
        // Stop growing past the Unicode range; the value is invalid either way.
        if (code <= 0x10ffff) code = code * (hex ? 16 : 10) + Number.parseInt(input[j], 16);
        j++;
      }
      if (j === digitsStart) {
        // "&#" or "&#x" without digits is not a reference.
        out += "&";
        i = amp + 1;
        continue;
      }
      if (input[j] === ";") j++;
      out += numericToChar(code);
      decoded++;
      i = j;
      continue;
    }

    // Named reference: the longest name of the standard that the text starts with.
    let runEnd = j;
    while (runEnd < n && runEnd - j < longestName && ALNUM.test(input[runEnd])) runEnd++;
    let matched = false;
    for (let end = runEnd; end > j; end--) {
      const name = input.slice(j, end);
      if (input[end] === ";" && named.has(name)) {
        out += named.get(name);
        i = end + 1;
        matched = true;
        break;
      }
      if (legacy.has(name)) {
        out += named.get(name);
        i = end;
        matched = true;
        break;
      }
    }
    if (matched) {
      decoded++;
      continue;
    }
    // Not a reference: keep the ampersand. A well-formed "&name;" is reported.
    let k = j;
    while (k < n && ALNUM.test(input[k])) k++;
    if (k > j && input[k] === ";") unknown.add(input.slice(amp, k + 1));
    out += "&";
    i = amp + 1;
  }

  return { result: out, error: null, decoded, unknown: [...unknown] };
}
