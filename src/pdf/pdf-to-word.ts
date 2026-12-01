/**
 * Client-side PDF → Word (.docx) converter.
 *
 * `convertPdf` is the layout-aware converter behind the tool page: it reads each page's display
 * list (pdf-to-jpg.ts), works out paragraphs, headings, lists, tables, columns, pictures and
 * running headers (_pdf-page.ts, _pdf-blocks.ts) and writes them as native Word structures
 * (_docx.ts). `pdfToWord` is the older text-only path: one paragraph per line.
 *
 * The text-only path is two independent pieces:
 *   1. A text extractor that parses the PDF object graph, decodes each page's content
 *      streams, and walks the text-showing operators (Tj / TJ / ' / ") while tracking the
 *      text matrix to recover line and paragraph breaks. Font bytes are mapped to Unicode
 *      through the font's /ToUnicode CMap when present, and WinAnsi otherwise.
 *   2. A minimal Office Open XML writer that packs the recovered paragraphs into a valid
 *      .docx (a ZIP of a few XML parts). Entries are stored uncompressed, which Word reads
 *      without complaint and keeps the writer free of any compression dependency.
 *
 * Flate inflation for reading is injected (browser DecompressionStream) rather than
 * implemented, exactly like the PDF merger.
 */

import {
  type DecryptOptions,
  type PDict,
  type PVal,
  type PdfDocument,
  type PdfInflate,
  PdfParser,
  UNREADABLE_PARTS,
  decodeStream,
  dictOf,
  indexOfSeq,
  isDelim,
  isDigit,
  isWs,
  latin1,
  nameOf,
  pageContent,
  parseDocument,
} from "./_pdf-lib.js";

export {
  type ConvertError,
  type ConvertOptions,
  type ConvertResult,
  type ConvertStats,
  type PageBoxArea,
  type RgbaImage,
  convertPdf,
  encodePng,
} from "./_pdf-convert.js";
export {
  type OcrLine,
  type OcrPage,
  type OcrPicture,
  type OcrWord,
  scanPictures,
  xHeightOf,
} from "./_pdf-ocr.js";
export { type SamplePdf, buildSamplePdf } from "./_pdf-sample.js";

export type { DecryptOptions, PdfInflate };

/** Document properties written into the .docx. Each is left out unless given. */
export interface PdfToWordOptions {
  /** Author in the document properties (docProps/core.xml, dc:creator). */
  creator?: string;
  /** Producing application (docProps/app.xml, Application). */
  application?: string;
}

export interface PdfToWordResult {
  ok: boolean;
  error?: string;
  docx: Uint8Array;
  pageCount: number;
  wordCount: number;
  charCount: number;
}

/* ================================================================== *
 * Encoding + font decoding
 * ================================================================== */

// WinAnsiEncoding (CP1252) code → Unicode. Codes 0x20-0x7E and 0xA0-0xFF map to
// the identical Unicode value; only the 0x80-0x9F band needs an explicit table.
const CP1252_HIGH: Record<number, number> = {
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

function winAnsiChar(code: number): string {
  if (code === 0) return "";
  if (code >= 0x20 && code <= 0x7e) return String.fromCharCode(code);
  if (code >= 0x80 && code <= 0x9f) {
    const u = CP1252_HIGH[code];
    return u ? String.fromCharCode(u) : "";
  }
  if (code >= 0xa0 && code <= 0xff) return String.fromCharCode(code);
  return "";
}

interface FontDecoder {
  twoByte: boolean;
  toUnicode: Map<number, string> | null;
  /** Single-byte codes the font's /Encoding /Differences re-assigns, already as Unicode. */
  differences: Map<number, string> | null;
}

/* Glyph names (Adobe Glyph List subset) for fonts that carry an /Encoding /Differences
 * array but no /ToUnicode CMap: LaTeX's Type 1 fonts are the common case. Ligatures map
 * to their letters, because the point of extraction is searchable text. */
const GLYPH_PUNCT: Record<string, number | string> = {
  space: 0x20,
  exclam: 0x21,
  quotedbl: 0x22,
  numbersign: 0x23,
  dollar: 0x24,
  percent: 0x25,
  ampersand: 0x26,
  quotesingle: 0x27,
  parenleft: 0x28,
  parenright: 0x29,
  asterisk: 0x2a,
  plus: 0x2b,
  comma: 0x2c,
  hyphen: 0x2d,
  period: 0x2e,
  slash: 0x2f,
  colon: 0x3a,
  semicolon: 0x3b,
  less: 0x3c,
  equal: 0x3d,
  greater: 0x3e,
  question: 0x3f,
  at: 0x40,
  bracketleft: 0x5b,
  backslash: 0x5c,
  bracketright: 0x5d,
  asciicircum: 0x5e,
  underscore: 0x5f,
  grave: 0x60,
  braceleft: 0x7b,
  bar: 0x7c,
  braceright: 0x7d,
  asciitilde: 0x7e,
  zero: 0x30,
  one: 0x31,
  two: 0x32,
  three: 0x33,
  four: 0x34,
  five: 0x35,
  six: 0x36,
  seven: 0x37,
  eight: 0x38,
  nine: 0x39,
  exclamdown: 0xa1,
  cent: 0xa2,
  sterling: 0xa3,
  currency: 0xa4,
  yen: 0xa5,
  brokenbar: 0xa6,
  section: 0xa7,
  dieresis: 0xa8,
  copyright: 0xa9,
  ordfeminine: 0xaa,
  guillemotleft: 0xab,
  logicalnot: 0xac,
  registered: 0xae,
  macron: 0xaf,
  degree: 0xb0,
  plusminus: 0xb1,
  twosuperior: 0xb2,
  threesuperior: 0xb3,
  acute: 0xb4,
  mu: 0xb5,
  paragraph: 0xb6,
  periodcentered: 0xb7,
  cedilla: 0xb8,
  onesuperior: 0xb9,
  ordmasculine: 0xba,
  guillemotright: 0xbb,
  onequarter: 0xbc,
  onehalf: 0xbd,
  threequarters: 0xbe,
  questiondown: 0xbf,
  multiply: 0xd7,
  divide: 0xf7,
  germandbls: 0xdf,
  AE: 0xc6,
  ae: 0xe6,
  Oslash: 0xd8,
  oslash: 0xf8,
  Eth: 0xd0,
  eth: 0xf0,
  Thorn: 0xde,
  thorn: 0xfe,
  OE: 0x152,
  oe: 0x153,
  Lslash: 0x141,
  lslash: 0x142,
  dotlessi: 0x131,
  florin: 0x192,
  circumflex: 0x2c6,
  caron: 0x2c7,
  tilde: 0x2dc,
  ring: 0x2da,
  breve: 0x2d8,
  dotaccent: 0x2d9,
  hungarumlaut: 0x2dd,
  ogonek: 0x2db,
  endash: 0x2013,
  emdash: 0x2014,
  quoteleft: 0x2018,
  quoteright: 0x2019,
  quotesinglbase: 0x201a,
  quotedblleft: 0x201c,
  quotedblright: 0x201d,
  quotedblbase: 0x201e,
  dagger: 0x2020,
  daggerdbl: 0x2021,
  bullet: 0x2022,
  ellipsis: 0x2026,
  perthousand: 0x2030,
  guilsinglleft: 0x2039,
  guilsinglright: 0x203a,
  fraction: 0x2044,
  Euro: 0x20ac,
  trademark: 0x2122,
  minus: 0x2212,
  afii61352: 0x2116,
  nbspace: 0x20,
  nonbreakingspace: 0x20,
  sfthyphen: "",
  fi: "fi",
  fl: "fl",
  ff: "ff",
  ffi: "ffi",
  ffl: "ffl",
};

/** Accent suffixes of composed Latin glyph names (eacute, Udieresis…) → combining mark. */
const GLYPH_ACCENTS: Array<[string, number]> = [
  ["acute", 0x301],
  ["grave", 0x300],
  ["circumflex", 0x302],
  ["tilde", 0x303],
  ["dieresis", 0x308],
  ["ring", 0x30a],
  ["cedilla", 0x327],
  ["caron", 0x30c],
  ["breve", 0x306],
  ["macron", 0x304],
  ["ogonek", 0x328],
  ["dotaccent", 0x307],
  ["hungarumlaut", 0x30b],
];

/* afii100xx: the Cyrillic names. 10017–10049 and 10065–10097 run А…Я / а…я with Ё / ё
 * in seventh place; the Ukrainian, Belarusian and Serbian letters are listed one by one. */
const AFII_EXTRA: Record<number, number> = {
  10050: 0x490,
  10051: 0x402,
  10052: 0x403,
  10053: 0x404,
  10054: 0x405,
  10055: 0x406,
  10056: 0x407,
  10057: 0x408,
  10058: 0x409,
  10059: 0x40a,
  10060: 0x40b,
  10061: 0x40c,
  10062: 0x40e,
  10145: 0x40f,
  10098: 0x491,
  10099: 0x452,
  10100: 0x453,
  10101: 0x454,
  10102: 0x455,
  10103: 0x456,
  10104: 0x457,
  10105: 0x458,
  10106: 0x459,
  10107: 0x45a,
  10108: 0x45b,
  10109: 0x45c,
  10110: 0x45e,
  10193: 0x45f,
};

function cyrillicAfii(n: number): string | null {
  const run = (start: number, ioAt: number, base: number): string | null => {
    const k = n - start;
    if (k < 0 || k > 32) return null;
    if (k === 6) return String.fromCharCode(ioAt);
    return String.fromCharCode(base + (k < 6 ? k : k - 1));
  };
  const upper = run(10017, 0x401, 0x410);
  if (upper !== null) return upper;
  const lower = run(10065, 0x451, 0x430);
  if (lower !== null) return lower;
  const extra = AFII_EXTRA[n];
  return extra !== undefined ? String.fromCharCode(extra) : null;
}

/** Unicode for a glyph name, or null when the name is not one we recognise. */
export function glyphNameToUnicode(rawName: string): string | null {
  const name = rawName.split(".")[0];
  if (!name) return null;
  if (name.includes("_")) {
    // f_f_i, T_h: a ligature spelled out by its components.
    const parts = name.split("_").map((p) => glyphNameToUnicode(p));
    return parts.every((p) => p !== null) ? parts.join("") : null;
  }
  if (/^[A-Za-z]$/.test(name)) return name;
  if (Object.hasOwn(GLYPH_PUNCT, name)) {
    const known = GLYPH_PUNCT[name];
    return typeof known === "string" ? known : String.fromCharCode(known);
  }

  const uni = name.match(/^uni((?:[0-9A-F]{4})+)$/);
  if (uni) {
    let out = "";
    for (let i = 0; i < uni[1].length; i += 4) {
      out += String.fromCharCode(Number.parseInt(uni[1].slice(i, i + 4), 16));
    }
    return out;
  }
  const u = name.match(/^u([0-9A-F]{4,6})$/);
  if (u) {
    const cp = Number.parseInt(u[1], 16);
    return cp <= 0x10ffff ? String.fromCodePoint(cp) : null;
  }
  const afii = name.match(/^afii(\d{5})$/);
  if (afii) return cyrillicAfii(Number(afii[1]));

  for (const [suffix, mark] of GLYPH_ACCENTS) {
    if (name.length === suffix.length + 1 && name.endsWith(suffix) && /^[A-Za-z]/.test(name)) {
      return `${name[0]}${String.fromCharCode(mark)}`.normalize("NFC");
    }
  }
  return null;
}

/** The code → text overrides a simple font's /Encoding << /Differences [...] >> defines. */
function parseDifferences(encoding: PDict | null): Map<number, string> | null {
  const diffs = encoding?.v.get("Differences");
  if (diffs?.k !== "arr") return null;
  const map = new Map<number, string>();
  let code = -1;
  for (const item of diffs.v) {
    if (item.k === "num") code = Math.trunc(item.v);
    else if (item.k === "name" && code >= 0) {
      if (code <= 255) {
        const text = glyphNameToUnicode(item.v);
        if (text !== null) map.set(code, text);
      }
      code++;
    }
  }
  return map.size > 0 ? map : null;
}

function parseHexCode(hex: string): number {
  return Number.parseInt(hex, 16);
}

function utf16beToString(hex: string): string {
  let s = "";
  for (let i = 0; i + 3 < hex.length + 1 && i + 4 <= hex.length; i += 4) {
    s += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
  }
  if (s === "" && hex.length >= 2)
    s = String.fromCharCode(Number.parseInt(hex.slice(0, 4).padEnd(4, "0"), 16));
  return s;
}

/** Parses a /ToUnicode CMap stream into a code → string map. */
/** Font subtypes whose codes are one byte, whatever their ToUnicode map looks like. */
const SIMPLE_FONT = new Set(["TrueType", "Type1", "MMType1", "Type3"]);

function parseToUnicode(text: string): { map: Map<number, string>; twoByte: boolean } {
  const map = new Map<number, string>();
  let twoByte = false;

  // Codespace tells us the byte width; <0000><FFFF> ⇒ 2-byte codes.
  const csr = text.match(/begincodespacerange([\s\S]*?)endcodespacerange/);
  if (csr) {
    const m = csr[1].match(/<([0-9A-Fa-f]+)>/);
    if (m && m[1].length >= 4) twoByte = true;
  }

  const hex = /<([0-9A-Fa-f]+)>/g;
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    const nums = [...block[1].matchAll(hex)].map((x) => x[1]);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      if (nums[i].length >= 4) twoByte = true;
      map.set(parseHexCode(nums[i]), utf16beToString(nums[i + 1]));
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    // Each entry is <lo> <hi> <dst>  OR  <lo> <hi> [<d0> <d1> ...].
    const body = block[1];
    const re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([\s\S]*?)\])/g;
    let e: RegExpExecArray | null = re.exec(body);
    while (e !== null) {
      const lo = parseHexCode(e[1]);
      const hi = parseHexCode(e[2]);
      if (e[1].length >= 4) twoByte = true;
      if (e[3] !== undefined) {
        const base = e[3];
        for (let code = lo, k = 0; code <= hi && k < 65536; code++, k++) {
          const val = (parseHexCode(base) + k).toString(16).padStart(base.length, "0");
          map.set(code, utf16beToString(val));
        }
      } else if (e[4] !== undefined) {
        const items = [...e[4].matchAll(hex)].map((x) => x[1]);
        for (let k = 0; k < items.length && lo + k <= hi; k++)
          map.set(lo + k, utf16beToString(items[k]));
      }
      e = re.exec(body);
    }
  }
  return { map, twoByte };
}

/** One page being read; `lost` counts the parts of it that could not be decoded. */
interface PageReader {
  doc: PdfDocument;
  inflate: PdfInflate;
  lost: number;
}

function resolveIn(reader: PageReader, v: PVal | undefined): PVal | undefined {
  if (v?.k !== "ref") return v;
  const found = reader.doc.objects.get(v.n);
  if (!found && reader.doc.lostObjects) reader.lost++;
  return found;
}

async function buildFontDecoders(
  resources: PDict | null,
  reader: PageReader,
): Promise<Map<string, FontDecoder>> {
  const decoders = new Map<string, FontDecoder>();
  const resolve = (v: PVal | undefined) => resolveIn(reader, v);
  const fontDict = dictOf(resolve(resources?.v.get("Font")));
  if (!fontDict) return decoders;

  for (const [name, ref] of fontDict.v) {
    const font = dictOf(resolve(ref));
    if (!font) continue;
    const subtype = nameOf(font, "Subtype");
    let twoByte = subtype === "Type0";
    let toUnicode: Map<number, string> | null = null;

    const tuVal = resolve(font.v.get("ToUnicode"));
    if (tuVal?.k === "stream") {
      const data = await decodeStream(tuVal, reader.inflate, reader.doc.objects);
      if (data) {
        try {
          const parsed = parseToUnicode(latin1(data, 0, data.length));
          if (parsed.map.size > 0) {
            toUnicode = parsed.map;
            // Only composite fonts have two-byte codes; some writers pad a simple font's CMap.
            if (!SIMPLE_FONT.has(subtype ?? "")) twoByte = twoByte || parsed.twoByte;
          }
        } catch {
          /* ignore malformed CMap */
        }
      } else if (twoByte) reader.lost++; // without it the codes of this font say nothing
    }
    const encoding = twoByte ? null : dictOf(resolve(font.v.get("Encoding")));
    decoders.set(name, { twoByte, toUnicode, differences: parseDifferences(encoding) });
  }
  return decoders;
}

/**
 * The Form XObjects a resource dictionary names, each with its decoded content, its own
 * fonts (falling back to the parent's resources) and its nested forms. `chain` holds the
 * object numbers of the enclosing forms, so a form that draws itself is not followed.
 */
async function buildForms(
  resources: PDict | null,
  reader: PageReader,
  chain: number[] = [],
): Promise<Map<string, FormSource>> {
  const forms = new Map<string, FormSource>();
  if (chain.length >= MAX_FORM_DEPTH) return forms;
  const resolve = (v: PVal | undefined) => resolveIn(reader, v);
  const xobjects = dictOf(resolve(resources?.v.get("XObject")));
  if (!xobjects) return forms;

  for (const [name, ref] of xobjects.v) {
    if (ref?.k === "ref" && chain.includes(ref.n)) continue;
    const xo = resolve(ref);
    if (xo?.k !== "stream" || nameOf(xo.d, "Subtype") !== "Form") continue;
    const content = await decodeStream(xo, reader.inflate, reader.doc.objects);
    if (!content) {
      reader.lost++;
      continue;
    }
    const own = dictOf(resolve(xo.d.v.get("Resources")));
    const formResources = own ?? resources;
    const nextChain = ref?.k === "ref" ? [...chain, ref.n] : [...chain, -1];
    forms.set(name, {
      content,
      fonts: await buildFontDecoders(formResources, reader),
      forms: await buildForms(formResources, reader, nextChain),
    });
  }
  return forms;
}

function decodeString(bytes: Uint8Array, font: FontDecoder | null): string {
  if (font?.toUnicode) {
    const width = font.twoByte ? 2 : 1;
    let out = "";
    for (let i = 0; i + width - 1 < bytes.length; i += width) {
      const code = width === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
      const mapped = font.toUnicode.get(code);
      out += mapped !== undefined ? mapped : "";
    }
    return out;
  }
  if (font?.twoByte) {
    // Composite font with no ToUnicode — we cannot recover glyphs reliably.
    return "";
  }
  const differences = font?.differences;
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const remapped = differences?.get(bytes[i]);
    out += remapped !== undefined ? remapped : winAnsiChar(bytes[i]);
  }
  return out;
}

/* ================================================================== *
 * Content stream text extraction
 * ================================================================== */

type COp =
  | { t: "num"; v: number }
  | { t: "str"; v: Uint8Array }
  | { t: "name"; v: string }
  | { t: "arr"; v: COp[] }
  | { t: "other" };

function isContentWs(c: number): boolean {
  return isWs(c);
}

/** A Form XObject's content with the fonts and nested forms its resources name. */
interface FormSource {
  content: Uint8Array;
  fonts: Map<string, FontDecoder>;
  forms: Map<string, FormSource>;
}

/** Nesting limit for forms drawing forms; real files rarely go past two levels. */
const MAX_FORM_DEPTH = 8;

/**
 * Extracts a single page's text, inserting line and paragraph breaks from the text matrix.
 * Text drawn through a Form XObject (`/Fm0 Do`) is walked in place, with the form's own fonts.
 */
function extractPageText(
  pageContent: Uint8Array,
  pageFonts: Map<string, FontDecoder>,
  pageForms: Map<string, FormSource> = new Map(),
): string {
  let out = "";

  let font: FontDecoder | null = null;
  let fontSize = 0;
  let leading = 0;
  let lineY = 0;
  let lastY: number | null = null;
  let movedSinceShow = false;
  let shownAnything = false;

  const num = (o: COp | undefined): number => (o && o.t === "num" ? o.v : 0);

  const breakForLine = () => {
    if (lastY === null) {
      lastY = lineY;
      return;
    }
    const dy = lastY - lineY;
    const threshold = Math.max(2, fontSize * 0.4);
    if (Math.abs(dy) > threshold) {
      if (dy > fontSize * 1.6 && fontSize > 0) out += "\n\n";
      else out += "\n";
      lastY = lineY;
      movedSinceShow = false;
    }
  };

  const show = (bytes: Uint8Array) => {
    breakForLine();
    if (shownAnything && movedSinceShow && out.length > 0 && !/\s$/.test(out)) out += " ";
    out += decodeString(bytes, font);
    movedSinceShow = false;
    shownAnything = true;
    lastY = lineY;
  };

  const run = (
    content: Uint8Array,
    fonts: Map<string, FontDecoder>,
    forms: Map<string, FormSource>,
    depth: number,
  ): void => {
    const parser = new PdfParser(content);
    const stack: COp[] = [];

    const readString = (): Uint8Array => {
      const c = content[parser.pos];
      if (c === 0x28) return parser.parseLiteralString().v;
      if (c === 0x3c) return parser.parseHexString().v;
      return new Uint8Array(0);
    };

    const readArray = (): COp[] => {
      parser.pos++; // "["
      const items: COp[] = [];
      while (parser.pos < content.length) {
        parser.skipWs();
        const c = content[parser.pos];
        if (c === 0x5d) {
          parser.pos++;
          break;
        }
        if (c === 0x28 || c === 0x3c) items.push({ t: "str", v: readString() });
        else if (c === 0x2f) items.push({ t: "name", v: parser.parseName().v });
        else {
          const tok = parser.readToken();
          if (tok === "") parser.pos++;
          else if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok))
            items.push({ t: "num", v: Number.parseFloat(tok) });
        }
      }
      return items;
    };

    while (parser.pos < content.length) {
      parser.skipWs();
      if (parser.pos >= content.length) break;
      const c = content[parser.pos];

      if (c === 0x25) {
        while (
          parser.pos < content.length &&
          content[parser.pos] !== 0x0a &&
          content[parser.pos] !== 0x0d
        )
          parser.pos++;
        continue;
      }
      if (c === 0x28 || c === 0x3c) {
        if (c === 0x3c && content[parser.pos + 1] === 0x3c) {
          parser.parseDict(0); // marked-content property dict — discard
        } else {
          stack.push({ t: "str", v: readString() });
        }
        continue;
      }
      if (c === 0x5b) {
        stack.push({ t: "arr", v: readArray() });
        continue;
      }
      if (c === 0x2f) {
        stack.push({ t: "name", v: parser.parseName().v });
        continue;
      }
      if (c === 0x2b || c === 0x2d || c === 0x2e || isDigit(c)) {
        const tok = parser.readToken();
        if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok))
          stack.push({ t: "num", v: Number.parseFloat(tok) });
        else stack.push({ t: "other" });
        continue;
      }

      // Operator keyword (letters, ', ", *, etc.).
      const start = parser.pos;
      while (parser.pos < content.length) {
        const d = content[parser.pos];
        if (isContentWs(d) || isDelim(d)) break;
        parser.pos++;
      }
      if (parser.pos === start) {
        parser.pos++;
        continue;
      }
      const op = latin1(content, start, parser.pos);

      switch (op) {
        case "BT":
          lineY = 0;
          break;
        case "Tf": {
          const nameOp = stack[stack.length - 2];
          font = fonts.get(nameOp?.t === "name" ? nameOp.v : "") ?? null;
          fontSize = num(stack[stack.length - 1]);
          break;
        }
        case "Td": {
          lineY += num(stack[1]);
          movedSinceShow = true;
          break;
        }
        case "TD": {
          leading = -num(stack[1]);
          lineY += num(stack[1]);
          movedSinceShow = true;
          break;
        }
        case "Tm": {
          lineY = num(stack[5]);
          movedSinceShow = true;
          break;
        }
        case "T*":
          lineY -= leading;
          movedSinceShow = true;
          break;
        case "TL":
          leading = num(stack[0]);
          break;
        case "Tj":
          if (stack[0]?.t === "str") show(stack[0].v);
          break;
        case "'":
          lineY -= leading;
          movedSinceShow = true;
          if (stack[0]?.t === "str") show(stack[0].v);
          break;
        case '"':
          lineY -= leading;
          movedSinceShow = true;
          if (stack[2]?.t === "str") show(stack[2].v);
          break;
        case "TJ": {
          const arr = stack[0];
          if (arr?.t === "arr") {
            breakForLine();
            if (shownAnything && movedSinceShow && out.length > 0 && !/\s$/.test(out)) out += " ";
            for (const el of arr.v) {
              if (el.t === "str") out += decodeString(el.v, font);
              else if (el.t === "num" && el.v <= -200 && !/\s$/.test(out)) out += " ";
            }
            movedSinceShow = false;
            shownAnything = true;
            lastY = lineY;
          }
          break;
        }
        case "Do": {
          const nameOp = stack[0];
          const form = nameOp?.t === "name" ? forms.get(nameOp.v) : undefined;
          if (form && depth < MAX_FORM_DEPTH) {
            // A form runs inside its own graphics state: restore the text font afterwards.
            const saved = { font, fontSize, leading };
            run(form.content, form.fonts, form.forms, depth + 1);
            ({ font, fontSize, leading } = saved);
          }
          break;
        }
        case "BI": {
          // Skip inline image data up to the EI marker.
          const ei = indexOfSeq(content, "EI", parser.pos);
          parser.pos = ei < 0 ? content.length : ei + 2;
          break;
        }
        default:
          break;
      }
      stack.length = 0;
    }
  };

  run(pageContent, pageFonts, pageForms, 0);
  return out;
}

/* ================================================================== *
 * DOCX writer (ZIP of Office Open XML parts, stored/uncompressed)
 * ================================================================== */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

function escapeXml(s: string): string {
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    // Strip characters XML 1.0 forbids (control chars except tab/newline/CR).
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) continue;
    if (ch === "&") out += "&amp;";
    else if (ch === "<") out += "&lt;";
    else if (ch === ">") out += "&gt;";
    else out += ch;
  }
  return out;
}

function paragraphXml(text: string): string {
  const t = text.trim();
  if (t === "") return "<w:p/>";
  return `<w:p><w:r><w:t xml:space="preserve">${escapeXml(t)}</w:t></w:r></w:p>`;
}

function buildDocumentXml(pages: string[]): string {
  const body: string[] = [];
  pages.forEach((pageText, pageIndex) => {
    if (pageIndex > 0) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    const lines = pageText.split("\n");
    for (const line of lines) body.push(paragraphXml(line));
  });
  if (body.length === 0) body.push("<w:p/>");
  const sect =
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
  const header =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">';
  return `${header}<w:body>${body.join("")}${sect}</w:body></w:document>`;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function buildZip(entries: ZipEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  const u16 = (n: number) => Uint8Array.from([n & 0xff, (n >>> 8) & 0xff]);
  const u32 = (n: number) =>
    Uint8Array.from([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);

  for (const entry of entries) {
    const nameBytes = utf8(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const local: Uint8Array[] = [
      u32(0x04034b50),
      u16(20), // version needed
      u16(0x0800), // UTF-8 filename flag
      u16(0), // method: stored
      u16(0), // mod time
      u16(0x21), // mod date (1980-01-01)
      u32(crc),
      u32(size),
      u32(size),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      entry.data,
    ];
    for (const part of local) chunks.push(part);

    central.push(
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0x0800),
      u16(0),
      u16(0),
      u16(0x21),
      u32(crc),
      u32(size),
      u32(size),
      u16(nameBytes.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      nameBytes,
    );

    offset += 30 + nameBytes.length + size;
  }

  let centralSize = 0;
  for (const part of central) centralSize += part.length;
  const centralOffset = offset;

  const end: Uint8Array[] = [
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(centralSize),
    u32(centralOffset),
    u16(0),
  ];

  const all = [...chunks, ...central, ...end];
  let total = 0;
  for (const part of all) total += part.length;
  const result = new Uint8Array(total);
  let at = 0;
  for (const part of all) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

function buildDocx(pages: string[], meta: PdfToWordOptions): Uint8Array {
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    "</Types>";

  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    "</Relationships>";

  const creator = meta.creator ? `<dc:creator>${escapeXml(meta.creator)}</dc:creator>` : "";
  const core = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ',
    'xmlns:dc="http://purl.org/dc/elements/1.1/">',
    "<dc:title>Converted from PDF</dc:title>",
    creator,
    "</cp:coreProperties>",
  ].join("");

  const application = meta.application
    ? `<Application>${escapeXml(meta.application)}</Application>`
    : "";
  const app = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">',
    application,
    "</Properties>",
  ].join("");

  return buildZip([
    { name: "[Content_Types].xml", data: utf8(contentTypes) },
    { name: "_rels/.rels", data: utf8(rels) },
    { name: "docProps/core.xml", data: utf8(core) },
    { name: "docProps/app.xml", data: utf8(app) },
    { name: "word/document.xml", data: utf8(buildDocumentXml(pages)) },
  ]);
}

/* ================================================================== *
 * Public API
 * ================================================================== */

function countWords(text: string): number {
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

export interface ExtractedText {
  ok: boolean;
  error?: string;
  pages: string[];
  /** 1-based numbers of pages with a part that could not be decoded. */
  unreadable: number[];
}

/**
 * Extracts the text of every page, in reading order. A page whose text is lost to a damaged
 * stream is listed in `unreadable`, and when that leaves no text at all the result is an error.
 * `onPage` runs after each page with the number done and the total; awaiting it lets a caller
 * repaint a progress line.
 */
export async function extractPdfText(
  data: Uint8Array,
  inflate: PdfInflate,
  onPage?: (done: number, total: number) => void | Promise<void>,
  decrypt?: DecryptOptions,
): Promise<ExtractedText> {
  const fail = (error: string): ExtractedText => ({ ok: false, error, pages: [], unreadable: [] });
  if (!data || data.length === 0) return fail("empty file");

  const { doc, error } = await parseDocument(data, inflate, decrypt);
  if (!doc) return fail(error ?? "could not read this PDF");

  const pages: string[] = [];
  const unreadable: number[] = [];
  for (const entry of doc.pages) {
    const reader: PageReader = { doc, inflate, lost: 0 };
    const own = resolveIn(reader, entry.dict.v.get("Resources"));
    const resources = dictOf(own ?? resolveIn(reader, entry.inherited.get("Resources")));
    const fonts = await buildFontDecoders(resources, reader);
    const { bytes: content, lost } = await pageContent(entry, doc.objects, inflate);
    const forms = await buildForms(resources, reader);
    let text = "";
    try {
      text = extractPageText(content, fonts, forms);
    } catch {
      text = "";
    }
    pages.push(
      text
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
    );
    if (lost + reader.lost > 0) unreadable.push(pages.length);
    if (onPage) await onPage(pages.length, doc.pages.length);
  }
  if (unreadable.length > 0 && pages.every((p) => p === "")) return fail(UNREADABLE_PARTS);
  return { ok: true, pages, unreadable };
}

/**
 * Converts a PDF to a downloadable .docx. Extracts selectable text only — a scanned
 * (image-only) PDF has no text layer and will produce an empty document.
 */
export async function pdfToWord(
  data: Uint8Array,
  inflate: PdfInflate,
  options: PdfToWordOptions = {},
): Promise<PdfToWordResult> {
  const empty: PdfToWordResult = {
    ok: false,
    docx: new Uint8Array(0),
    pageCount: 0,
    wordCount: 0,
    charCount: 0,
  };

  let extracted: ExtractedText;
  try {
    extracted = await extractPdfText(data, inflate);
  } catch {
    return { ...empty, error: "could not read this PDF" };
  }
  if (!extracted.ok) return { ...empty, error: extracted.error ?? "could not read this PDF" };

  const joined = extracted.pages.join("\n");
  const charCount = joined.replace(/\s/g, "").length;
  const wordCount = countWords(joined);

  if (wordCount === 0) {
    return {
      ...empty,
      pageCount: extracted.pages.length,
      error: "no selectable text found — this looks like a scanned or image-only PDF",
    };
  }

  const docx = buildDocx(extracted.pages, options);
  return {
    ok: true,
    docx,
    pageCount: extracted.pages.length,
    wordCount,
    charCount,
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
