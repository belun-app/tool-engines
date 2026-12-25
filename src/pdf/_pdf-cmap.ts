/**
 * Reads a font's /ToUnicode CMap: which text each character code of the font stands for.
 *
 * A CMap is a small PostScript program. Producers write it in many shapes: hex strings with
 * spaces inside (`<0066 0069>` for "fi", as callas pdfToolbox does), several entries on one line,
 * bfrange destinations as arrays, comments. Matching it with regular expressions drops or shifts
 * entries (a pair whose destination has a space no longer pairs up), so it is read as a stream of
 * tokens instead, and the operators decide what the operands before them mean.
 *
 * Used by the display-list reader (pdf-to-jpg.ts) and the text-only extractor (pdf-to-word.ts).
 * This module imports nothing at run time.
 */

/** A token of a CMap program: a hex string's digits, an array, or a bare word (operator, name, number). */
type CMapToken = { t: "hex"; v: string } | { t: "arr"; v: CMapToken[] } | { t: "word"; v: string };

/** Code → text of a ToUnicode CMap, and whether its codes are two bytes long. */
export interface ToUnicodeMap {
  map: Map<number, string>;
  /** A code space range or a source code is two bytes or longer. */
  twoByte: boolean;
  /** Codes the map gives as U+FFFD or U+0000: its producer did not know their characters. */
  unknown: Set<number>;
}

/**
 * A CMap may not map more codes than a two-byte code space holds, in one bfrange or in all:
 * more is a damaged or hostile program, and reading it on would cost seconds.
 */
const MAX_RANGE = 65536;

const isSpace = (c: string) =>
  c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\f" || c === "\0";
const isDelimiter = (c: string) => "<>[]()/%{}".includes(c);

/** Splits CMap text into tokens; strings `(…)`, dictionaries and comments are skipped. */
function tokenize(text: string): CMapToken[] {
  const out: CMapToken[] = [];
  const stack: CMapToken[][] = [out];
  const push = (tok: CMapToken) => stack[stack.length - 1].push(tok);
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (isSpace(c)) {
      i++;
    } else if (c === "%") {
      while (i < n && text[i] !== "\n" && text[i] !== "\r") i++;
    } else if (c === "<" && text[i + 1] === "<") {
      i += 2; // dictionary open: its contents are read as ordinary tokens
    } else if (c === ">" && text[i + 1] === ">") {
      i += 2;
    } else if (c === "<") {
      // Hex string: whitespace between the digits is allowed and means nothing.
      const end = text.indexOf(">", i + 1);
      const stop = end < 0 ? n : end;
      push({ t: "hex", v: text.slice(i + 1, stop).replace(/[^0-9A-Fa-f]/g, "") });
      i = stop + 1;
    } else if (c === "[") {
      const arr: CMapToken = { t: "arr", v: [] };
      push(arr);
      stack.push(arr.v as CMapToken[]);
      i++;
    } else if (c === "]") {
      if (stack.length > 1) stack.pop();
      i++;
    } else if (c === "(") {
      // Literal string (a CMapName, a Registry): balanced parentheses, backslash escapes.
      let depth = 0;
      while (i < n) {
        const d = text[i];
        if (d === "\\") i++;
        else if (d === "(") depth++;
        else if (d === ")" && --depth === 0) break;
        i++;
      }
      i++;
    } else {
      let j = i + (c === "/" ? 1 : 0);
      while (j < n && !isSpace(text[j]) && !isDelimiter(text[j])) j++;
      push({ t: "word", v: text.slice(i, Math.max(j, i + 1)) });
      i = Math.max(j, i + 1);
    }
  }
  return out;
}

/** A hex code as a number; odd digit counts are padded with 0 on the right, as PDF strings are. */
function codeOf(hex: string): number {
  return Number.parseInt(hex.length % 2 ? `${hex}0` : hex, 16);
}

/** UTF-16BE text of a hex string; one byte is taken as a one-byte code point. */
function textOf(hex: string): string {
  if (hex.length <= 2) return hex ? String.fromCharCode(Number.parseInt(hex, 16)) : "";
  let s = "";
  for (let i = 0; i + 4 <= hex.length; i += 4)
    s += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
  return s;
}

/** U+FFFD and U+0000 say the producer did not know the character: no mapping at all. */
const isUnknown = (s: string) => s === "" || /^[�\0]+$/.test(s);

/**
 * `hex` plus `k`, added to its last UTF-16 unit, at the same length; null past the unit's end
 * (0xFF for a one-byte destination, 0xFFFF for a longer one): the range stops there.
 */
function offsetHex(hex: string, k: number): string | null {
  if (k === 0) return hex;
  const head = hex.slice(0, -4);
  const tail = hex.slice(-4);
  const value = Number.parseInt(tail, 16) + k;
  if (value >= 16 ** tail.length) return null;
  return head + value.toString(16).padStart(tail.length, "0");
}

/** Parses a ToUnicode CMap program. Malformed parts are skipped; nothing throws. */
export function parseToUnicode(text: string): ToUnicodeMap {
  const map = new Map<number, string>();
  const unknown = new Set<number>();
  let twoByte = false;
  let budget = MAX_RANGE;
  const set = (code: number, value: string) => {
    if (!isUnknown(value)) map.set(code, value);
    else unknown.add(code);
  };
  const tokens = tokenize(text);
  // Operands collect until the operator that ends their section.
  let section: "" | "codespace" | "bfchar" | "bfrange" = "";
  let operands: CMapToken[] = [];
  for (const tok of tokens) {
    // Names (/fi) are operands too, so that the pairs of a section stay in step.
    if (tok.t !== "word" || tok.v.startsWith("/")) {
      if (section) operands.push(tok);
      continue;
    }
    switch (tok.v) {
      case "begincodespacerange":
        section = "codespace";
        operands = [];
        break;
      case "beginbfchar":
        section = "bfchar";
        operands = [];
        break;
      case "beginbfrange":
        section = "bfrange";
        operands = [];
        break;
      case "endcodespacerange":
        for (const o of operands) if (o.t === "hex" && o.v.length >= 4) twoByte = true;
        section = "";
        break;
      case "endbfchar":
        for (let i = 0; i + 1 < operands.length; i += 2) {
          const src = operands[i];
          const dst = operands[i + 1];
          if (src.t !== "hex") continue;
          if (src.v.length >= 4) twoByte = true;
          if (dst.t === "hex" && --budget >= 0) set(codeOf(src.v), textOf(dst.v));
          // A name destination (/fi) is a glyph name, which a ToUnicode CMap should not hold.
        }
        section = "";
        break;
      case "endbfrange":
        for (let i = 0; i + 2 < operands.length; i += 3) {
          const lo = operands[i];
          const hi = operands[i + 1];
          const dst = operands[i + 2];
          if (lo.t !== "hex" || hi.t !== "hex") continue;
          if (lo.v.length >= 4) twoByte = true;
          const from = codeOf(lo.v);
          const to = Math.min(codeOf(hi.v), from + MAX_RANGE - 1);
          if (dst.t === "hex") {
            for (let code = from; code <= to && --budget >= 0; code++) {
              const hex = offsetHex(dst.v, code - from);
              if (hex === null) break;
              set(code, textOf(hex));
            }
          } else if (dst.t === "arr") {
            for (const [k, item] of dst.v.entries())
              if (item.t === "hex" && from + k <= to && --budget >= 0)
                set(from + k, textOf(item.v));
          }
        }
        section = "";
        break;
      default:
        // A number before beginbfchar (the entry count) or any other operator ends nothing.
        break;
    }
  }
  return { map, twoByte, unknown };
}
