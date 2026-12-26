/**
 * What text a character code of a PDF font stands for.
 *
 * A PDF says it in several ways, none of them reliable on its own: a /ToUnicode CMap (often
 * incomplete), the character collection of a CJK font that has none (Adobe-Japan1, -CNS1, -GB1,
 * -Korea1), glyph
 * names in /Differences, a font that TeX encodes by its name, the font program itself (a
 * TrueType `cmap`, `post` names, a CFF charset), and finally a standard base encoding.
 * `resolveGlyph` tries them per code, best first, so that a code one source misses is taken from
 * the next instead of being lost. Codes that nothing explains come back as `source: "none"`. A
 * font whose glyph names are no characters, and so neither is the ToUnicode map written from them
 * (MathTime, esint, lasy), is read by the table of its family instead (_pdf-font-family.ts).
 *
 * Used by the display-list reader (pdf-to-jpg.ts) and the text-only extractor (pdf-to-word.ts).
 * This module imports only data at run time.
 */

import { AGL_DATA } from "./_pdf-agl.js";

/** Where the text of a glyph came from, in the order the sources are tried. */
export type GlyphSource =
  | "tounicode"
  | "collection"
  | "name"
  | "builtin"
  | "cmap"
  | "base"
  | "private"
  | "none";

export interface ResolvedGlyph {
  /**
   * The text; "" for a glyph that is known to stand for nothing (a soft hyphen by name). With
   * `source` "private", the private-use value at which a symbol or icon font keeps the glyph
   * (`symbolFont`): no character, but the font, named in the output, draws it there.
   */
  text: string;
  source: GlyphSource;
  /** Why nothing names the glyph (`source` "none" only). */
  lost?: LostReason;
}

/**
 * Why a glyph has no character:
 * - "unknown": the PDF's own ToUnicode map gives U+FFFD or U+0000 for it (its producer did not
 *   know the character), and nothing else names it;
 * - "private-use": the only readings are private-use values that no table reads;
 * - "symbol": a code of a symbol or icon font that no table reads: a picture, not a character;
 * - "numbered": a glyph of a Type 3 font named only by its code ("a49"), and nothing says what the
 *   codes of the font are (pdfTeX's bitmap fonts: code 49 of a symbol font is ∞, not "1");
 * - "glyph-ids": a glyph of a composite font whose codes are glyph numbers and nothing more: its
 *   CIDs are of the Identity ordering, it has no ToUnicode map, and its embedded program has no
 *   `cmap` or glyph names (Distiller's "MS-Mincho-90ms-RKSJ-H"). What each glyph is lives only in
 *   the vendor's font, which no converter has: the text cannot be read, only drawn (a symbol
 *   font's glyphs stay "symbol");
 * - "unnamed": nothing names it: no map entry, no glyph name that is a character, nothing in the
 *   font program, or no font program.
 */
export type LostReason =
  | "unknown"
  | "private-use"
  | "symbol"
  | "numbered"
  | "glyph-ids"
  | "unnamed";

/**
 * The standard encoding a simple font's codes fall back to: WinAnsi (also for fonts that name
 * none: most producers mean it), MacRoman, Standard, the bullets of symbol and icon fonts, or
 * nothing (Type 3 and composite fonts, whose codes are no characters by themselves).
 */
export type BaseEncoding = "win" | "mac" | "standard" | "symbol" | "none";

/**
 * A composite font's codes read by the character collection its CIDs belong to
 * (_pdf-cid-collection.ts): the text of a code, and the codes that are a space.
 */
export interface CollectionText {
  get(code: number): string | undefined;
  spaces: readonly number[];
}

/** Everything a font says about its codes, read once per font. */
export interface FontDecoding {
  twoByte: boolean;
  /** /ToUnicode, without the entries that map to U+FFFD or U+0000 (see _pdf-cmap.ts). */
  toUnicode: Map<number, string> | null;
  /** The codes /ToUnicode maps to U+FFFD or U+0000: its producer did not know them. */
  unknown?: ReadonlySet<number> | null;
  /**
   * A composite font with no /ToUnicode whose CIDs are those of a character collection
   * (Adobe-Japan1, -CNS1, -GB1, -Korea1): the collection's reading of its codes.
   */
  collection?: CollectionText | null;
  /**
   * The characters some private-use values of this font stand for, by its name (`fontPua`,
   * _pdf-font-pua.ts): read as Adobe's are, in every source.
   */
  pua?: ReadonlyMap<number, string> | null;
  /**
   * The whole encoding of a font whose glyph names say nothing, by its name (`familyTable`,
   * _pdf-font-family.ts): read before every other source, since a ToUnicode map was written from
   * those names; a code it does not list is no character.
   */
  family?: ReadonlyMap<number, string> | null;
  /** /Encoding /Differences: code → glyph name. */
  differences: Map<number, string> | null;
  /** The built-in encoding of a font known by its name (TeX's Computer Modern). */
  builtin: Map<number, string> | null;
  /** Code → text read from the embedded font program (see _pdf-font-program.ts). */
  embedded: Map<number, string> | null;
  /**
   * The encoding of a font known by its name (TeX's Computer Modern), whatever base encoding it
   * names: the reading of a code its /Differences give a name that is no known character.
   */
  byName?: Map<number, string> | null;
  /** The glyph names of that encoding, code by code (`texNames`). */
  ownNames?: readonly string[] | null;
  base: BaseEncoding;
  /**
   * The font's name (its /BaseFont without the subset tag); "" or absent when it has none. It says
   * how a value of Microsoft's symbol area reads (`symbolAreaFont`).
   */
  name?: string;
  /**
   * A Type 3 font whose glyph names are a code each ("a49" at code 49): its codes are characters
   * of the base encoding after all.
   */
  numbered: boolean;
  /**
   * A composite font whose codes are glyph numbers that nothing in the PDF names (`LostReason`
   * "glyph-ids"): a glyph no source reads is lost for that reason.
   */
  glyphIds?: boolean;
}

export const NO_DECODING: FontDecoding = {
  twoByte: false,
  toUnicode: null,
  unknown: null,
  pua: null,
  differences: null,
  builtin: null,
  embedded: null,
  base: "win",
  numbered: false,
};

/**
 * Microsoft's symbol fonts put code c at U+F000 + c, and their ToUnicode maps often give that
 * value. It names no character: the code c is read as `symbolAreaChar` reads it.
 */
const SYMBOL_AREA = (c: number) => c >= 0xf000 && c <= 0xf0ff;

/**
 * The bullets and arrows Word draws in lists with the symbol area of Symbol and Wingdings, by code
 * (as `cleanChar`, _pdf-page.ts, reads them): read before the Symbol encoding, which has other
 * signs at some of these codes (♣ at 167, ¬ at 216).
 */
const LIST_BULLETS: Record<number, string> = {
  111: "o",
  118: "❖",
  167: "▪",
  168: "◻",
  183: "•",
  216: "➢",
  224: "→",
  252: "✓",
};

/**
 * Adobe's Symbol encoding by glyph name, codes 0x20–0x7E and 0xA0–0xFE (PDF 32000-1, Annex D.5);
 * "" where the code is unused.
 */
const SYMBOL_NAMES = [
  "space exclam universal numbersign existential percent ampersand suchthat parenleft parenright",
  "asteriskmath plus comma minus period slash zero one two three four five six seven eight nine",
  "colon semicolon less equal greater question congruent Alpha Beta Chi Delta Epsilon Phi Gamma",
  "Eta Iota theta1 Kappa Lambda Mu Nu Omicron Pi Theta Rho Sigma Tau Upsilon sigma1 Omega Xi Psi",
  "Zeta bracketleft therefore bracketright perpendicular underscore radicalex alpha beta chi delta",
  "epsilon phi gamma eta iota phi1 kappa lambda mu nu omicron pi theta rho sigma tau upsilon",
  "omega1 omega xi psi zeta braceleft bar braceright similar",
].join(" ");
const SYMBOL_HIGH_NAMES = [
  "Euro Upsilon1 minute lessequal fraction infinity florin club diamond heart spade arrowboth",
  "arrowleft arrowup arrowright arrowdown degree plusminus second greaterequal multiply",
  "proportional partialdiff bullet divide notequal equivalence approxequal ellipsis arrowvertex",
  "arrowhorizex carriagereturn aleph Ifraktur Rfraktur weierstrass circlemultiply circleplus",
  "emptyset intersection union propersuperset reflexsuperset notsubset propersubset reflexsubset",
  "element notelement angle gradient registerserif copyrightserif trademarkserif product radical",
  "dotmath logicalnot logicaland logicalor arrowdblboth arrowdblleft arrowdblup arrowdblright",
  "arrowdbldown lozenge angleleft registersans copyrightsans trademarksans summation parenlefttp",
  "parenleftex parenleftbt bracketlefttp bracketleftex bracketleftbt bracelefttp braceleftmid",
  "braceleftbt braceex .notdef angleright integral integraltp integralex integralbt parenrighttp",
  "parenrightex parenrightbt bracketrighttp bracketrightex bracketrightbt bracerighttp",
  "bracerightmid bracerightbt",
].join(" ");

let symbolEncoding: Map<number, string> | null = null;

/** Code → text of Adobe's Symbol encoding, read from its glyph names; built on first use. */
function symbolEncodingMap(): Map<number, string> {
  if (symbolEncoding) return symbolEncoding;
  symbolEncoding = new Map();
  const put = (from: number, names: string) =>
    names.split(" ").forEach((name, i) => {
      const text = name === ".notdef" ? null : glyphNameToUnicode(name);
      if (text !== null) symbolEncoding?.set(from + i, readPuaSymbols(text));
    });
  put(0x20, SYMBOL_NAMES);
  put(0xa0, SYMBOL_HIGH_NAMES);
  return symbolEncoding;
}

/**
 * What a font's codes in the symbol area are, by its name:
 * - "symbol": Symbol and its clones, a math font (Word writes Symbol's signs in Cambria Math), or
 *   a font with no telling name: codes of the Symbol encoding;
 * - "wingdings": Wingdings, whose bullets Word's lists draw;
 * - "icons": an icon font (FontAwesome and the like), whose codes are pictures of its own;
 * - "other": any other font, Webdings and Dingbats included: no table for its codes.
 */
export type SymbolAreaFont = "symbol" | "wingdings" | "icons" | "other";

export function symbolAreaFont(name: string | undefined): SymbolAreaFont {
  const key = nameKey(name);
  if (key === null) return "symbol";
  if (ICON_FONT.test(key)) return "icons";
  if (key.includes("wingding")) return "wingdings";
  if (DINGBAT_FONT.test(key)) return "other";
  if (/symbol|standardsym|math/.test(key)) return "symbol";
  return "other";
}

const ICON_FONT =
  /fontawesome|lineawesome|glyphicon|icomoon|fontello|octicon|ionicon|typicon|icofont|flaticon|icons/;
const DINGBAT_FONT = /webding|dingbat|zapfdingbat|marlett|mtextra|bookshelf/;
/** ITC Symbol, a text face despite its name. */
const SYMBOL_TEXT_FACE = /itcsymbol|symbolitc/;

/**
 * A font's name as `symbolAreaFont` reads it: lower case, letters and digits only, without the
 * subset tag; null when it says nothing about the typeface ("F1", "TT0", "T3_2", "Font12",
 * "Untitled").
 */
function nameKey(name: string | undefined): string | null {
  const bare = (name ?? "").replace(/^[A-Z]{6}\+/, "").trim();
  if (bare === "" || /^[A-Za-z]{0,4}\d+(_\d+)*$/.test(bare) || /^(untitled|unnamed)/i.test(bare))
    return null;
  return bare.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Whether a font's name says it is a symbol, dingbat or icon font: Symbol and its clones,
 * OpenSymbol, Wingdings, Webdings, Marlett, Zapf Dingbats, FontAwesome, Glyphicons and their
 * kin. Such a font keeps a glyph that no character names at a private-use value of its own (its
 * ToUnicode map gives that value, or Microsoft's symbol area U+F000 + code), and the font, named
 * in the output (`symbolWordFont`), draws it there.
 */
export function symbolFont(name: string | undefined): boolean {
  const key = nameKey(name);
  return (
    key !== null &&
    (ICON_FONT.test(key) ||
      key.includes("wingding") ||
      DINGBAT_FONT.test(key) ||
      (key.includes("symbol") && !SYMBOL_TEXT_FACE.test(key)))
  );
}

/**
 * The family names Word knows the symbol and icon fonts by, where the PostScript name is spelled
 * otherwise (Wingdings2 is "Wingdings 2", SegoeUISymbol "Segoe UI Symbol", MT-Extra "MT Extra").
 */
const SYMBOL_FAMILIES: readonly (readonly [RegExp, string])[] = [
  [/^wingdings2/, "Wingdings 2"],
  [/^wingdings3/, "Wingdings 3"],
  [/^wingdings/, "Wingdings"],
  [/^webdings/, "Webdings"],
  [/^marlett/, "Marlett"],
  [/^(?:symbol(?:mt|ps|std)?|standardsym(?:bols)?(?:l|ps)?)(?:regular|roman|medium)?$/, "Symbol"],
  [/^segoeuisymbol/, "Segoe UI Symbol"],
  [/^segoemdl2assets/, "Segoe MDL2 Assets"],
  [/^segoefluenticons/, "Segoe Fluent Icons"],
  [/^mtextra/, "MT Extra"],
  [/^bookshelfsymbol/, "Bookshelf Symbol 7"],
  [/^msreferencespecialty/, "MS Reference Specialty"],
  [/^msoutlook/, "MS Outlook"],
  [/^opensymbol/, "OpenSymbol"],
  [/^(?:itc)?zapfdingbats/, "Zapf Dingbats"],
  [/^glyphiconshalflings/, "Glyphicons Halflings"],
  [/^materialicons/, "Material Icons"],
];

/** Widely used PostScript names whose Word family name cannot be guessed from the spelling. */
const FONT_ALIASES: readonly (readonly [RegExp, string])[] = [
  [/^(arial|helvetica|liberationsans|nimbussan)/, "Arial"],
  [/^(timesnewroman|times|liberationserif|nimbusrom|termes)/, "Times New Roman"],
  [/^(couriernew|courier|liberationmono|nimbusmon)/, "Courier New"],
  [/^(cmtt|sftt|lmmono)/, "Courier New"],
  [/^(cmss|sfss|lmsans)/, "Arial"],
  [/^(cm[a-z]*\d|sfrm|sfbx|sfti|lmroman|lmmath|computermodern|msbm|msam|rsfs)/, "Times New Roman"],
  [/^calibri/, "Calibri"],
  [/^cambria/, "Cambria"],
  [/^georgia/, "Georgia"],
  [/^verdana/, "Verdana"],
  [/^tahoma/, "Tahoma"],
  [/^garamond/, "Garamond"],
  [/^segoeui/, "Segoe UI"],
];

/**
 * The families Word knows the Chinese, Japanese and Korean fonts by, by the PostScript name
 * (`cjkKey`: lower case, letters and digits, the subset tag off), where the spelling does not give
 * it ("MingLiU" is no "Ming Li U", "MS-Gothic" no "MS"). Sources, as facts: Microsoft's lists of
 * the fonts of Windows and of its Chinese, Japanese and Korean supplemental fonts; Adobe's names of
 * the Kozuka faces and of Acrobat's Asian fonts; the families of Noto CJK and Source Han (Google's
 * and Adobe's READMEs); Apple's system fonts. A weight that is no family of its own goes, as for
 * Latin faces, with the run's bold. The fonts one family name of the PostScript spelling holds
 * (`ownFamily`: the weights of a face) get one family here too, and the fonts it keeps apart (an
 * ExtraBold face) get two: the families a document's runs and styles are told apart by stay the
 * same, only their names change.
 */
const CJK_FAMILIES: readonly (readonly [RegExp, string])[] = [
  // Traditional Chinese.
  [/^pmingliuextb/, "PMingLiU-ExtB"],
  [/^pmingliu/, "PMingLiU"],
  [/^mingliuhkscsextb/, "MingLiU_HKSCS-ExtB"],
  [/^mingliuhkscs/, "MingLiU_HKSCS"],
  [/^mingliuextb/, "MingLiU-ExtB"],
  [/^mingliu/, "MingLiU"],
  [/^dfkai(?:shu)?sb/, "DFKai-SB"],
  [/^microsoftjhengheiui/, "Microsoft JhengHei UI"],
  [/^microsoftjhenghei/, "Microsoft JhengHei"],
  // Simplified Chinese.
  [/^nsimsun/, "NSimSun"],
  [/^simsunextb/, "SimSun-ExtB"],
  [/^simsun/, "SimSun"],
  [/^simhei/, "SimHei"],
  [/^kaiti(?!sc|tc)/, "KaiTi"],
  [/^fangsong(?!sc|tc)/, "FangSong"],
  [/^microsoftyaheiui/, "Microsoft YaHei UI"],
  [/^microsoftyahei/, "Microsoft YaHei"],
  [/^dengxian/, "DengXian"],
  [/^stsong(?!std)/, "STSong"],
  [/^stzhongsong/, "STZhongsong"],
  [/^stkaiti/, "STKaiti"],
  [/^stfangsong/, "STFangsong"],
  [/^stxihei/, "STXihei"],
  [/^stheiti(?!sc|tc)/, "STHeiti"],
  // Japanese.
  [/^mspmincho/, "MS PMincho"],
  [/^msmincho/, "MS Mincho"],
  [/^mspgothic/, "MS PGothic"],
  [/^msuigothic/, "MS UI Gothic"],
  [/^msgothic/, "MS Gothic"],
  [/^meiryoui/, "Meiryo UI"],
  [/^meiryo/, "Meiryo"],
  [/^yugothic/, "Yu Gothic"],
  [/^yumincho/, "Yu Mincho"],
  [/^bizudpgothic/, "BIZ UDPGothic"],
  [/^bizudgothic/, "BIZ UDGothic"],
  [/^bizudpmincho/, "BIZ UDPMincho"],
  [/^bizudmincho/, "BIZ UDMincho"],
  [/^hirakakuprow/, "Hiragino Kaku Gothic Pro"],
  [/^hirakakupronw/, "Hiragino Kaku Gothic ProN"],
  [/^hiraminprow/, "Hiragino Mincho Pro"],
  [/^hiraminpronw/, "Hiragino Mincho ProN"],
  [/^hiraginosansw/, "Hiragino Sans"],
  // Korean.
  [/^batangche/, "BatangChe"],
  [/^batang/, "Batang"],
  [/^gulimche/, "GulimChe"],
  [/^gulim/, "Gulim"],
  [/^dotumche/, "DotumChe"],
  [/^dotum/, "Dotum"],
  [/^gungsuhche/, "GungsuhChe"],
  [/^gungsuh/, "Gungsuh"],
  [/^malgungothic/, "Malgun Gothic"],
  [/^applesdgothicneo/, "Apple SD Gothic Neo"],
  // Acrobat's Asian fonts: one weight each, named in the family.
  [/^adobemingstd/, "Adobe Ming Std L"],
  [/^adobesongstd/, "Adobe Song Std L"],
  [/^adobeheitistd/, "Adobe Heiti Std R"],
  [/^adobefangsongstd/, "Adobe Fangsong Std R"],
  [/^adobekaitistd/, "Adobe Kaiti Std R"],
  [/^adobemyungjostd/, "Adobe Myungjo Std M"],
  [/^adobegothicstd/, "Adobe Gothic Std B"],
  // Apple's Chinese system fonts.
  [/^pingfangsc/, "PingFang SC"],
  [/^pingfangtc/, "PingFang TC"],
  [/^pingfanghk/, "PingFang HK"],
];

/** Noto's and Source Han's CJK families: the face, then a region ("Noto Sans CJK JP"). */
const NOTO_CJK = /^noto(sans|serif)(mono)?(cjk)?(jp|kr|sc|tc|hk)/;
const SOURCE_HAN = /^sourcehan(sans|serif)(hw)?(sc|tc|hc|jp|kr|cn|tw|hk|j|k)?/;
/**
 * The Kozuka faces. Windows names a family per weight ("Kozuka Gothic Pr6N M"); every weight is
 * given the regular one ("Kozuka Gothic Pr6N R"), the run's bold carrying the weight.
 */
const KOZUKA = /^koz(go|min)(pr6n|pro|std)/;
/** Nanum's faces: an ExtraBold is a family of its own ("NanumMyeongjo ExtraBold"), Bold is not. */
const NANUM = /^nanum(gothic|myeongjo)(otf)?(extrabold)?(?!coding|eco|ultra)/;

/**
 * The families by their own names in Chinese, Japanese and Korean (full-width letters made narrow,
 * spaces out), as PDFs name them in a legacy code page or UTF-8 ("#CB#CE#CC#E5" is GBK for 宋体).
 */
const CJK_NATIVE_FAMILIES: Readonly<Record<string, string>> = {
  細明體: "MingLiU",
  细明体: "MingLiU",
  新細明體: "PMingLiU",
  新细明体: "PMingLiU",
  細明體_HKSCS: "MingLiU_HKSCS",
  標楷體: "DFKai-SB",
  标楷体: "DFKai-SB",
  微軟正黑體: "Microsoft JhengHei",
  微软正黑体: "Microsoft JhengHei",
  宋体: "SimSun",
  宋體: "SimSun",
  新宋体: "NSimSun",
  新宋體: "NSimSun",
  黑体: "SimHei",
  黑體: "SimHei",
  楷体: "KaiTi",
  楷体_GB2312: "KaiTi",
  仿宋: "FangSong",
  仿宋_GB2312: "FangSong",
  微软雅黑: "Microsoft YaHei",
  微軟雅黑: "Microsoft YaHei",
  等线: "DengXian",
  华文宋体: "STSong",
  华文中宋: "STZhongsong",
  华文楷体: "STKaiti",
  华文仿宋: "STFangsong",
  华文细黑: "STXihei",
  华文黑体: "STHeiti",
  MS明朝: "MS Mincho",
  MSP明朝: "MS PMincho",
  MSゴシック: "MS Gothic",
  MSPゴシック: "MS PGothic",
  MSUIゴシック: "MS UI Gothic",
  メイリオ: "Meiryo",
  游ゴシック: "Yu Gothic",
  游明朝: "Yu Mincho",
  BIZUDゴシック: "BIZ UDGothic",
  BIZUDPゴシック: "BIZ UDPGothic",
  BIZUD明朝: "BIZ UDMincho",
  BIZUDP明朝: "BIZ UDPMincho",
  바탕: "Batang",
  바탕체: "BatangChe",
  굴림: "Gulim",
  굴림체: "GulimChe",
  돋움: "Dotum",
  돋움체: "DotumChe",
  궁서: "Gungsuh",
  궁서체: "GungsuhChe",
  맑은고딕: "Malgun Gothic",
};

/** The code pages a PDF writer may have spelled a CJK font's own name in, after UTF-8. */
const NAME_CODE_PAGES = ["gbk", "big5", "shift_jis", "euc-kr"] as const;

/** A PostScript name as the CJK table reads it: lower case, letters and digits, no subset tag. */
function cjkKey(baseFont: string): string {
  return baseFont
    .replace(/^[A-Z]{6}\+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * The family of a CJK font named in its own script, its name's bytes read as UTF-8 or, failing
 * that, as each of `NAME_CODE_PAGES` (the reading the table knows wins); null for another name.
 */
function nativeFamily(baseFont: string): string | null {
  const bare = baseFont.replace(/^[A-Z]{6}\+/, "");
  if (!/[\u0080-\u00ff]/.test(bare)) return null;
  const bytes = Uint8Array.from(bare, (c) => c.charCodeAt(0) & 0xff);
  for (const label of ["utf-8", ...NAME_CODE_PAGES]) {
    let text: string;
    try {
      text = new TextDecoder(label, { fatal: true }).decode(bytes);
    } catch {
      continue;
    }
    const family = CJK_NATIVE_FAMILIES[text.normalize("NFKC").split(/[-,]/)[0].replace(/\s/g, "")];
    if (family) return family;
  }
  return null;
}

/**
 * The family Word knows a Chinese, Japanese or Korean font by (`CJK_FAMILIES`, Noto's, Source
 * Han's and Kozuka's families, `CJK_NATIVE_FAMILIES`); null for any other font. What Word is given
 * as the East Asian face of the run (`w:eastAsia`).
 */
export function cjkFamily(baseFont: string): string | null {
  const key = cjkKey(baseFont);
  for (const [pattern, family] of CJK_FAMILIES) if (pattern.test(key)) return family;
  const noto = key.match(NOTO_CJK);
  if (noto) {
    const [, face, mono, cjk, region] = noto;
    return `Noto ${face === "sans" ? "Sans" : "Serif"}${mono ? " Mono" : ""}${cjk ? " CJK" : ""} ${region.toUpperCase()}`;
  }
  const han = key.match(SOURCE_HAN);
  if (han) {
    const [, face, hw, region] = han;
    return `Source Han ${face === "sans" ? "Sans" : "Serif"}${hw ? " HW" : ""}${region ? ` ${region.toUpperCase()}` : ""}`;
  }
  const koz = key.match(KOZUKA);
  if (koz) {
    const [, face, set] = koz;
    const version = set === "pr6n" ? "Pr6N" : set === "pro" ? "Pro" : "Std";
    return `Kozuka ${face === "go" ? "Gothic" : "Mincho"} ${version} R`;
  }
  const nanum = key.match(NANUM);
  if (nanum) {
    const [, face, otf, extra] = nanum;
    return `Nanum${face === "gothic" ? "Gothic" : "Myeongjo"}${otf ? "OTF" : ""}${extra ? " ExtraBold" : ""}`;
  }
  return nativeFamily(baseFont);
}

/** Font Awesome 5 and later: one family per version and set ("Font Awesome 5 Free"). */
const FONT_AWESOME = /^fontawesome(\d+)(free|brands|pro)/;

/** The family of a symbol or icon font Word knows (`SYMBOL_FAMILIES`, Font Awesome's), or null. */
function symbolFamily(name: string): string | null {
  const key = nameKey(name);
  if (key === null || !symbolFont(name)) return null;
  for (const [pattern, family] of SYMBOL_FAMILIES) if (pattern.test(key)) return family;
  const awesome = key.match(FONT_AWESOME);
  if (awesome) {
    const set = awesome[2];
    return `Font Awesome ${awesome[1]} ${set[0].toUpperCase()}${set.slice(1)}`;
  }
  return key.startsWith("fontawesome") ? "FontAwesome" : null;
}

/**
 * The family of a PDF /BaseFont by its spelling: "OpenSans-SemiBold" is "Open Sans"; null when
 * the name says nothing about the typeface ("F1", "TT0", "T3_2" and machine-made names).
 */
function ownFamily(baseFont: string): string | null {
  const name = baseFont
    .replace(/^[A-Z]{6}\+/, "")
    .split(/[-,]/)[0]
    .replace(/(PSMT|PS|MT|Std|Pro)$/, "")
    .replace(/(Regular|Bold|Italic|Oblique|Light|Medium|SemiBold|Semibold)+$/, "")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  return !/^[A-Za-z][A-Za-z ]{2,30}( ?\d{1,2})?$/.test(name) ||
    /^(font|untitled|unnamed)/i.test(name)
    ? null
    : name;
}

/** The text family Word knows a PDF /BaseFont by under another name (`FONT_ALIASES`), or null. */
function aliasFamily(baseFont: string): string | null {
  const key = baseFont
    .replace(/^[A-Z]{6}\+/, "")
    .split(/[-,]/)[0]
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  for (const [pattern, family] of FONT_ALIASES) if (pattern.test(key)) return family;
  return null;
}

/**
 * The family name Word knows a PDF /BaseFont by: a symbol or icon font's (`symbolFamily`), a
 * text face's under another name (`FONT_ALIASES`), else the name as spelled (`ownFamily`), a CJK
 * font's spelled as Word spells it (`cjkFamily`: "MingLiU", not "Ming Li U"); null when the
 * spelling gives no family: then a CJK font ("宋体" in GBK, "MS-Gothic") keeps the renderer's face
 * for its Latin letters, and Word is given its family for the CJK ones alone (`w:eastAsia`).
 */
export function wordFamily(baseFont: string): string | null {
  const own = ownFamily(baseFont);
  return (
    symbolFamily(baseFont) ??
    aliasFamily(baseFont) ??
    (own === null ? null : (cjkFamily(baseFont) ?? own))
  );
}

/**
 * The family Word is given for a symbol or icon font (`symbolFont`), the one that draws the
 * glyphs kept at its private-use values (`resolveGlyph`): its family (`symbolFamily`), else its
 * own name when that is a family's ("icomoon"); null for any other font, for a symbol font whose
 * name says nothing ("F1", "T3_2") and for one Word is given a text face for (TeX's
 * LMMathSymbols10 is set in Times New Roman), where a private-use value would show as a box.
 */
export function symbolWordFont(name: string | undefined): string | null {
  if (!name || !symbolFont(name)) return null;
  return symbolFamily(name) ?? (aliasFamily(name) === null ? ownFamily(name) : null);
}

/**
 * The built-in encoding of the two symbolic standard fonts and their clones, by name: Adobe's
 * Symbol (Symbol, Monotype's SymbolMT, URW's StandardSymL and Standard Symbols PS) and ITC Zapf
 * Dingbats (ZapfDingbats, ITC's and Adobe's ZapfDingbatsITC and ZapfDingbatsStd, URW's Dingbats
 * and D050000L). A simple font of either with no encoding of its own in the PDF, such as one
 * not embedded (OpenOffice's /Symbol, dc-libre-2677868), has its codes in it (PDF 32000-1,
 * 9.6.6.2, Annex D.5 and D.6).
 */
function standardSymbolic(name: string | undefined): Map<number, string> | null {
  const key = nameKey(name)?.replace(/(?:regular|roman|medium)$/, "");
  if (!key) return null;
  if (/^(?:symbol(?:mt|ps|std)?|standardsym(?:bols)?(?:l|ps)?)$/.test(key))
    return symbolEncodingMap();
  if (/^(?:(?:itc)?zapfdingbats(?:itc|std|bt)?|dingbats|d050000l)$/.test(key))
    return dingbatsEncodingMap();
  return null;
}

/**
 * ITC Zapf Dingbats' built-in encoding: the character of each code 0x20–0x7E, 0x80–0x8D and
 * 0xA1–0xFE ("?" at the unused 0xF0), its glyph names (`a1` at 0x21, PDF 32000-1, Annex D.6)
 * read through Adobe's ITC Zapf Dingbats Glyph List 2.0 (agl-aglfn, BSD 3-Clause, as the Adobe
 * Glyph List of _pdf-agl.ts).
 */
const DINGBATS: readonly (readonly [number, string])[] = [
  [
    0x20,
    " ✁✂✃✄☎✆✇✈✉☛☞✌✍✎✏✐✑✒✓✔✕✖✗✘✙✚✛✜✝✞✟✠✡✢✣✤✥✦✧★✩✪✫✬✭✮✯✰✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿❀❁❂❃❄❅❆❇❈❉❊❋●❍■❏❐❑❒▲▼◆❖◗❘❙❚❛❜❝❞",
  ],
  [0x80, "❨❩❪❫❬❭❮❯❰❱❲❳❴❵"],
  [
    0xa1,
    "❡❢❣❤❥❦❧♣♦♥♠①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺❻❼❽❾❿➀➁➂➃➄➅➆➇➈➉➊➋➌➍➎➏➐➑➒➓➔→↔↕➘➙➚➛➜➝➞➟➠➡➢➣➤➥➦➧➨➩➪➫➬➭➮➯?➱➲➳➴➵➶➷➸➹➺➻➼➽➾",
  ],
];

let dingbatsEncoding: Map<number, string> | null = null;

/** Code → text of ITC Zapf Dingbats' built-in encoding (`DINGBATS`); built on first use. */
function dingbatsEncodingMap(): Map<number, string> {
  if (dingbatsEncoding) return dingbatsEncoding;
  dingbatsEncoding = new Map();
  for (const [from, chars] of DINGBATS)
    [...chars].forEach((ch, i) => {
      if (ch !== "?") dingbatsEncoding?.set(from + i, ch);
    });
  return dingbatsEncoding;
}

/**
 * The text of code `c` of the symbol area (a value U+F000 + c that no source names) in a font
 * named `name`. A Symbol-encoded font (`symbolAreaFont`): a bullet of Word's lists, else the
 * character of the Symbol encoding. Wingdings: a bullet of Word's lists. Any other font but an
 * icon font: a bullet of Word's lists only. Null when nothing fits: no Symbol letter stands for
 * another font's picture (`resolveGlyph` keeps a symbol font's value, else loses the glyph).
 */
export function symbolAreaChar(c: number, name?: string): string | null {
  let text: string | undefined;
  switch (symbolAreaFont(name)) {
    case "symbol":
      text = LIST_BULLETS[c] ?? symbolEncodingMap().get(c);
      break;
    case "wingdings":
      text = LIST_BULLETS[c] ?? SYMBOL_BULLETS[c];
      break;
    case "other":
      text = LIST_BULLETS[c];
      break;
    case "icons":
      text = undefined;
  }
  return text === undefined || privateUse(text) ? null : text;
}

/**
 * Adobe's private-use values read as the characters they draw. The Adobe Glyph List gives
 * private-use values to the pieces of Symbol's delimiters (`bracelefttp` U+F8F1), its
 * sans-serif and serif marks (`copyrightsans` U+F8E9), its small capitals and old-style
 * figures (`Asmall` U+F761, `oneoldstyle` U+F731); pdfTeX writes these values into ToUnicode,
 * and Symbol-font PDFs (Word with Symbol, the old Equation Editor) give them with no name. Each
 * value reads as its AGL name does by `glyphNameToUnicode`'s other rules (TeX's names of the
 * pieces, the plain letter of a small capital, `radicalex` as no text); a value whose name has
 * no such reading is in no entry. Built from the AGL on first use.
 */
let puaReadings: Map<number, string> | null = null;

function aglPuaReadings(): Map<number, string> {
  if (puaReadings) return puaReadings;
  puaReadings = new Map();
  for (const [name, value] of aglMap()) {
    const c = value.codePointAt(0) ?? 0;
    if (value.length !== 1 || !isPrivateUse(c) || puaReadings.has(c)) continue;
    const text = glyphNameToUnicode(name);
    if (text !== null && !privateUse(text)) puaReadings.set(c, text);
  }
  return puaReadings;
}

/**
 * A reading with the private-use values of the font's own table (`own`, `FontDecoding.pua`) and
 * Adobe's (aglPuaReadings) put as their characters.
 */
function readPuaSymbols(text: string, own?: ReadonlyMap<number, string> | null): string {
  let out = "";
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    out += isPrivateUse(c) ? (own?.get(c) ?? aglPuaReadings().get(c) ?? ch) : ch;
  }
  return out;
}

const SIZE_SELECTOR_FIRST = 0xfe01;
const SIZE_SELECTOR_LAST = 0xfe0d;
/** A sign, a delimiter or an accent: what a size of TeX's extension fonts is a glyph of. */
const SIZED = /^[\p{S}\p{P}\p{Lm}]$/u;

/**
 * A reading without the variation selectors U+FE01–FE0D that follow a sign, a delimiter or an
 * accent. Some ToUnicode maps of TeX's extension fonts tell a glyph's size so
 * (arxiv-econ-2612.14032, CMEX10: `∑` U+FE02 for the display sum, `(` U+FE01–FE04 for its four
 * sizes); the character is the sign, as a size's glyph name reads (`summationdisplay`,
 * `parenleftBigg`). No standardized sequence of a sign uses these selectors: U+FE00 (the variants
 * of mathematical signs) and U+FE0E–FE0F (text and emoji presentation) are kept, and so is a
 * selector after a letter (CJK's compatibility ideographs).
 */
function withoutSizeSelectors(text: string): string {
  let found = false;
  for (let i = 0; i < text.length && !found; i++) {
    const c = text.charCodeAt(i);
    found = c >= SIZE_SELECTOR_FIRST && c <= SIZE_SELECTOR_LAST;
  }
  if (!found) return text;
  let out = "";
  let prev = "";
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c >= SIZE_SELECTOR_FIRST && c <= SIZE_SELECTOR_LAST && SIZED.test(prev)) continue;
    out += ch;
    prev = ch;
  }
  return out;
}

/**
 * Whether a reading names no character: it holds a private-use value (Adobe's values are read
 * first, by readPuaSymbols). pdfTeX writes into ToUnicode the private-use values the Adobe Glyph
 * List gives the pieces of braces and brackets (U+F8E5–F8FE), some fonts number their extra
 * letters there (STIX's calligraphic capitals, named `uniE22D` in their own program), and
 * Microsoft's symbol fonts their codes (`SYMBOL_AREA`).
 */
function privateUse(text: string): boolean {
  for (const ch of text) if (isPrivateUse(ch.codePointAt(0) ?? 0)) return true;
  return false;
}
/**
 * Text of `code` in `font`, from the first source that knows it. A private-use reading is no
 * character: the next source is asked, and the base encoding only of a symbol font, since the
 * code of a glyph that has such a reading is no letter of WinAnsi. A value of Microsoft's symbol
 * area that no source names is read by `symbolAreaChar`. Where nothing reads a private-use value,
 * a symbol or icon font that Word can be given by name (`symbolWordFont`) keeps the glyph at it
 * (`source` "private": Wingdings' circled digits, Glyphicons' marks), as other readers do: the
 * font, named in the output, draws it; any other font's glyph is unmapped, a symbol font's
 * counted as a lost "symbol". A symbolic standard font (Symbol, Zapf
 * Dingbats) is read by its built-in encoding (`standardSymbolic`). Nor is a code that a TeX font's
 * built-in encoding does not list (CMEX 0x75, the radical's piece, is no "u"). What nothing else
 * explains is unmapped. A font with a table of its family (`family`) is read by that table alone.
 */
export function resolveGlyph(font: FontDecoding, code: number): ResolvedGlyph {
  if (font.family) {
    const text = font.family.get(code);
    return text !== undefined
      ? { text, source: "builtin" }
      : { text: "", source: "none", lost: "unnamed" };
  }
  let noCharacter = false;
  // The first value of the symbol area a source gave, as its code there.
  let symbolCode = -1;
  // The first reading a source gave that holds a private-use value (`ResolvedGlyph.text`).
  let privateReading = "";
  // Every source's reading passes the same test: Adobe's private-use values are read as their
  // characters, a size's selector after a sign is left out, and what stays private use is no
  // character.
  const take = (reading: string | null | undefined): string | null => {
    if (reading === undefined || reading === null) return null;
    const text = withoutSizeSelectors(readPuaSymbols(reading, font.pua));
    if (!privateUse(text)) return text;
    const c = text.codePointAt(0) ?? 0;
    if (symbolCode < 0 && text.length === 1 && SYMBOL_AREA(c)) symbolCode = c - 0xf000;
    if (!noCharacter) privateReading = text;
    noCharacter = true;
    return null;
  };
  // A glyph of a symbol or icon font that no character names, kept at its private-use value when
  // Word can be given the font that draws it there.
  const kept = (): ResolvedGlyph | null =>
    privateReading !== "" && symbolWordFont(font.name) !== null
      ? { text: privateReading, source: "private" }
      : null;
  const mapped = take(font.toUnicode?.get(code));
  if (mapped !== null) return { text: mapped, source: "tounicode" };
  const collected = take(font.collection?.get(code));
  if (collected !== null) return { text: collected, source: "collection" };
  const name = font.differences?.get(code);
  // A code given its own name in a font known by its name reads as the font's table says.
  if (name !== undefined && font.byName && font.ownNames?.[code] === name) {
    const own = take(font.byName.get(code));
    if (own !== null) return { text: own, source: "builtin" };
  }
  const named = name ? take(glyphNameToUnicode(name)) : null;
  if (named !== null) return { text: named, source: "name" };
  const own = take(font.builtin?.get(code));
  if (own !== null) return { text: own, source: "builtin" };
  const embedded = take(font.embedded?.get(code));
  if (embedded !== null) return { text: embedded, source: "cmap" };
  if (symbolCode >= 0) {
    const symbol = symbolAreaChar(symbolCode, font.name);
    if (symbol !== null) return { text: symbol, source: "base" };
    return kept() ?? { text: "", source: "none", lost: "symbol" };
  }
  // A code /Differences name has left the base encoding (PDF 32000-1, 9.6.6.1). In a font known by
  // its name, a name that is no known character is read by the font's own encoding, never as the
  // base encoding's letter (arxiv-2611.21227: CMSY10 on WinAnsiEncoding, "angbracketleft" at 104,
  // read "h").
  if (name !== undefined && font.byName) {
    const known = take(font.byName.get(code));
    return known !== null
      ? { text: known, source: "builtin" }
      : { text: "", source: "none", lost: lostReason(font, code, name, noCharacter) };
  }
  if (!font.twoByte && !font.builtin && (!noCharacter || font.base === "symbol")) {
    // A symbolic standard font's codes are those of its built-in encoding.
    const symbolic = font.base === "symbol" ? standardSymbolic(font.name)?.get(code) : undefined;
    if (symbolic !== undefined && !privateUse(symbolic)) return { text: symbolic, source: "base" };
    const base = baseChar(font.numbered ? "win" : font.base, code);
    if (base !== "") return { text: base, source: "base" };
  }
  const reason = lostReason(font, code, name, noCharacter);
  return (noCharacter ? kept() : null) ?? { text: "", source: "none", lost: reason };
}

/** A glyph name that is only a code: letters and the number of the code ("a49" at 49). */
const NUMBER_NAME = /^[A-Za-z]+(\d+)$/;

/**
 * Why `code` of `font` has no character (`LostReason`): `name` is its name in /Differences, and
 * `noCharacter` says a source gave a private-use value for it.
 */
function lostReason(
  font: FontDecoding,
  code: number,
  name: string | undefined,
  noCharacter: boolean,
): LostReason {
  if (noCharacter) return font.base === "symbol" ? "symbol" : "private-use";
  if (font.unknown?.has(code)) return "unknown";
  if (name !== undefined && Number(NUMBER_NAME.exec(name)?.[1] ?? -1) === code) return "numbered";
  if (font.base === "symbol") return "symbol";
  return font.glyphIds ? "glyph-ids" : "unnamed";
}

/** Whether every entry of a ToUnicode map is the character of its own code (`echoReadByNames`). */
export function echoesCodes(toUnicode: ReadonlyMap<number, string>): boolean {
  if (toUnicode.size === 0) return false;
  for (const [code, text] of toUnicode)
    if (code > 0x10ffff || text !== String.fromCodePoint(code)) return false;
  return true;
}

/** A reading with a space, a control or a format character in it (`uni00A0`, `uni00AD`). */
const INVISIBLE = /[\p{Z}\p{C}]/u;

/**
 * A ToUnicode map that only echoes its codes, read again by the glyphs' names (`names`: code →
 * glyph name, from /Differences or from the font program). Some producers write each code as the
 * character of the same number: matplotlib's subsets of Computer Modern map code 161 of Cmsy10 to
 * "¡" where the glyph drawn is named "minus", and 174 of Cmmi10 to "®" for "alpha" (its codes are
 * those of the BaKoMa fonts, not characters). The map is such an echo when every entry is its own
 * code and some one-byte code is contradicted by its glyph's name: the name reads as a visible
 * character (`glyphNameToUnicode`) that is not the entry, even after compatibility folding (NFKC).
 * Every code so contradicted then reads as its name; the others keep the map's reading. A name
 * that reads as a space or a format character (`uni00A0` at 32, `uni00AD` at 45) is no evidence
 * against the map, and a code above 255 that is its own character starts nothing: a producer that
 * numbers glyphs by Unicode writes them so (Δ at 916, named "Delta"). Returns the map unchanged
 * when it is no echo.
 */
export function echoReadByNames(
  toUnicode: Map<number, string> | null,
  names: ReadonlyMap<number, string> | null,
): Map<number, string> | null {
  if (!toUnicode || !names || !echoesCodes(toUnicode)) return toUnicode;
  const contradicted = new Map<number, string>();
  let oneByte = false;
  for (const [code, text] of toUnicode) {
    const name = names.get(code);
    const reading = name === undefined ? null : glyphNameToUnicode(name);
    if (!reading || INVISIBLE.test(reading) || privateUse(reading)) continue;
    if (reading.normalize("NFKC") === text.normalize("NFKC")) continue;
    contradicted.set(code, reading);
    if (code < 256) oneByte = true;
  }
  if (!oneByte) return toUnicode;
  const read = new Map(toUnicode);
  for (const [code, reading] of contradicted) read.set(code, reading);
  return read;
}

/** Share of a Type 3 font's glyph names that must be letters and their own code. */
const NUMBERED_SHARE = 0.9;

/**
 * The figures of a text face (`textFigures`): at least this many of the codes 48–57, each with
 * one advance in this range of em. The digits of TeX's text and italic faces are 0.5–0.57 em,
 * those of pdfTeX's bitmap copies of them 0.52–0.57 (the EC fonts of eu-pub-f9251ad8); CMSY's
 * codes 48–57 (′ ∞ ∈ ∋ △ ▽ …) have no one advance, and the six bracket pieces CMEX has at 50–55
 * one of 0.667 em.
 */
const FIGURES = 5;
const FIGURE_EM: readonly [number, number] = [0.45, 0.6];

/**
 * Whether the codes 48–57 of a font are a text face's figures: FIGURES of them or more have an
 * advance (`advance`, in em), all the same and in FIGURE_EM.
 */
function textFigures(advance: (code: number) => number | undefined): boolean {
  let count = 0;
  let first = 0;
  for (let code = 48; code <= 57; code++) {
    const w = advance(code);
    if (w === undefined || w <= 0) continue;
    if (count === 0) first = w;
    else if (Math.abs(w - first) > 0.005 * first) return false;
    count++;
  }
  return count >= FIGURES && first >= FIGURE_EM[0] && first <= FIGURE_EM[1];
}

/**
 * Whether the codes of a Type 3 font whose glyph names (those that name no character) are,
 * NUMBERED_SHARE of them, letters followed by the decimal code they stand at ("a49" at 49, "g79" at 79) are WinAnsi characters. Such names say nothing by
 * themselves: plotting tools use them for text, but pdfTeX names every glyph of its bitmap fonts
 * so too, math fonts included (code 49 of cmsy is ∞, not "1"). Wrong text is worse than U+FFFD,
 * so the font must also say what some of its codes are: through a ToUnicode entry or a glyph
 * name that is a character (not a number name), every such code its WinAnsi character; or, with
 * no such entry or name, through its numbered digits, which have the one advance of a text face's
 * figures (`textFigures`; `advance` gives a code's advance in em). Otherwise its numbered codes
 * stay unexplained.
 */
export function namesAreCodes(
  differences: Map<number, string> | null,
  toUnicode: Map<number, string> | null = null,
  advance: (code: number) => number | undefined = () => undefined,
): boolean {
  if (!differences) return false;
  let named = 0;
  let fit = 0;
  let agree = 0;
  const says = (code: number, text: string) => {
    if (text === winAnsiChar(code)) agree++;
    else agree = Number.NEGATIVE_INFINITY;
  };
  for (const [code, name] of differences) {
    if (name === ".notdef") continue;
    const m = name.match(/^[A-Za-z]+(\d+)$/);
    const text = m ? null : glyphNameToUnicode(name);
    if (text) says(code, text);
    else named++;
    if (m && Number(m[1]) === code) fit++;
  }
  for (const [code, text] of toUnicode ?? []) says(code, text);
  if (named === 0 || fit < NUMBERED_SHARE * named || agree < 0) return false;
  if (agree > 0) return true;
  const numbered = (code: number) =>
    Number(NUMBER_NAME.exec(differences.get(code) ?? "")?.[1] ?? -1) === code;
  return textFigures((code) => (numbered(code) ? advance(code) : undefined));
}

/* ------------------------------------------------------------------ *
 * Base encodings
 * ------------------------------------------------------------------ */

/** WinAnsiEncoding (CP1252): 0x20–0x7E and 0xA0–0xFF are identity; only 0x80–0x9F needs a table. */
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

/**
 * WinAnsiEncoding. The PDF specification (Annex D, note 6) maps every unused code above octal 40
 * to the bullet: Century-Book in the GAO reports draws its bullets at code 127.
 */
export function winAnsiChar(code: number): string {
  if (code >= 0x20 && code <= 0x7e) return String.fromCharCode(code);
  if (code >= 0xa0 && code <= 0xff) return String.fromCharCode(code);
  if (code >= 0x7f && code <= 0x9f) {
    const u = CP1252_HIGH[code];
    return u ? String.fromCharCode(u) : "•";
  }
  return "";
}

/** MacRomanEncoding, codes 0x80–0xFF (older macOS and InDesign exports). */
const MAC_ROMAN_HIGH =
  "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø" +
  "¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ�ÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ";

/** StandardEncoding where it differs from ASCII: the quotes and the upper half, by glyph name. */
const STANDARD_HIGH: Record<number, string> = {
  39: "’",
  96: "‘",
  161: "¡",
  162: "¢",
  163: "£",
  164: "⁄",
  165: "¥",
  166: "ƒ",
  167: "§",
  168: "¤",
  169: "'",
  170: "“",
  171: "«",
  172: "‹",
  173: "›",
  174: "fi",
  175: "fl",
  177: "–",
  178: "†",
  179: "‡",
  180: "·",
  182: "¶",
  183: "•",
  184: "‚",
  185: "„",
  186: "”",
  187: "»",
  188: "…",
  189: "‰",
  191: "¿",
  193: "`",
  194: "´",
  195: "ˆ",
  196: "˜",
  197: "¯",
  198: "˘",
  199: "˙",
  200: "¨",
  202: "˚",
  203: "¸",
  205: "˝",
  206: "˛",
  207: "ˇ",
  208: "—",
  225: "Æ",
  227: "ª",
  232: "Ł",
  233: "Ø",
  234: "Œ",
  235: "º",
  241: "æ",
  245: "ı",
  248: "ł",
  249: "ø",
  250: "œ",
  251: "ß",
};

/** Bullets as Symbol and Wingdings number them; Word writes these for its default lists. */
const SYMBOL_BULLETS: Record<number, string> = {
  108: "●",
  110: "■",
  113: "❑",
  117: "◆",
  118: "❖",
  159: "•",
  167: "▪",
  168: "◻",
  183: "•",
  216: "➢",
  224: "→",
  252: "✓",
};

/** The character of `code` in a base encoding, or "". */
export function baseChar(base: BaseEncoding, code: number): string {
  switch (base) {
    case "win":
      return winAnsiChar(code);
    case "mac":
      return code >= 0x80 ? (MAC_ROMAN_HIGH[code - 0x80] ?? "") : winAnsiChar(code);
    case "standard":
      if (code >= 0x80) return STANDARD_HIGH[code] ?? "";
      return STANDARD_HIGH[code] ?? winAnsiChar(code);
    case "symbol":
      // The other codes of an icon font are pictures: no character fits them.
      return SYMBOL_BULLETS[code] ?? (code === 32 ? " " : "");
    case "none":
      return "";
  }
}

/* ------------------------------------------------------------------ *
 * Glyph names
 * ------------------------------------------------------------------ */

let agl: Map<string, string> | null = null;

/** The Adobe Glyph List as a map, built on first use. */
function aglMap(): Map<string, string> {
  if (agl) return agl;
  agl = new Map();
  for (const entry of AGL_DATA.split(/\s+/)) {
    const at = entry.indexOf(";");
    if (at <= 0) continue;
    const points = entry
      .slice(at + 1)
      .split("_")
      .map((h) => Number.parseInt(h, 16));
    agl.set(entry.slice(0, at), String.fromCodePoint(...points));
  }
  return agl;
}

/**
 * Names whose AGL value is not what extraction wants: ligatures as their letters (the point of
 * the text is to be searched), no-break spaces as spaces, a soft hyphen as nothing.
 */
const NAME_OVERRIDES: Record<string, string> = {
  ff: "ff",
  fi: "fi",
  fl: "fl",
  ffi: "ffi",
  ffl: "ffl",
  nbspace: " ",
  nonbreakingspace: " ",
  sfthyphen: "",
};

/**
 * TeX glyph names that are not in the AGL (from the Computer Modern and AMS fonts), as LaTeX
 * PDFs spell them in /Differences.
 */
const TEX_NAMES: Record<string, string> = {
  circledot: "⊙",
  circleminus: "⊖",
  circledivide: "⊘",
  circlecopyrt: "©",
  minusplus: "∓",
  lessmuch: "≪",
  greatermuch: "≫",
  precedes: "≺",
  follows: "≻",
  precedesequal: "⪯",
  followsequal: "⪰",
  turnstileleft: "⊢",
  turnstileright: "⊣",
  latticetop: "⊤",
  bardbl: "‖",
  diamond: "⋄",
  diamondmath: "⋄",
  triangle: "△",
  triangleinv: "▽",
  mapsto: "↦",
  coproduct: "∐",
  unionsq: "⊔",
  intersectionsq: "⊓",
  unionmulti: "⊎",
  wreathproduct: "≀",
  star: "⋆",
  negationslash: "̸",
  ceilingleft: "⌈",
  ceilingright: "⌉",
  floorleft: "⌊",
  floorright: "⌋",
  epsilon1: "ϵ",
  rho1: "ϱ",
  pi1: "ϖ",
  dotlessj: "ȷ",
  vector: "⃗",
  owner: "∋",
  subsetsqequal: "⊑",
  supersetsqequal: "⊒",
  angbracketleft: "⟨",
  angbracketright: "⟩",
  angbracketleftbig: "⟨",
  angbracketrightbig: "⟩",
  checkmark: "✓",
  square: "□",
  squaresolid: "■",
  lozenge: "◊",
  lscript: "ℓ",
  radicallow: "√",
  // The wide accents of CMEX are accents over what they cover: combining marks.
  hatwide: String.fromCharCode(0x302),
  hatwider: String.fromCharCode(0x302),
  hatwidest: String.fromCharCode(0x302),
  tildewide: String.fromCharCode(0x303),
  tildewider: String.fromCharCode(0x303),
  tildewidest: String.fromCharCode(0x303),
  subsetnoteql: "⊊",
  supersetnoteql: "⊋",
  braceex: "⎪",
  bracelefttp: "⎧",
  braceleftmid: "⎨",
  braceleftbt: "⎩",
  bracerighttp: "⎫",
  bracerightmid: "⎬",
  bracerightbt: "⎭",
  // The other pieces of extensible delimiters (Unicode's block U+239B–23B3; the AGL gives them
  // private-use values) and of arrows and radicals.
  parenlefttp: "⎛",
  parenleftex: "⎜",
  parenleftbt: "⎝",
  parenrighttp: "⎞",
  parenrightex: "⎟",
  parenrightbt: "⎠",
  bracketlefttp: "⎡",
  bracketleftex: "⎢",
  bracketleftbt: "⎣",
  bracketrighttp: "⎤",
  bracketrightex: "⎥",
  bracketrightbt: "⎦",
  integralex: "⎮",
  arrowvertex: "⏐",
  arrowhorizex: "⎯",
  arrowvertexdbl: "‖",
  // The bars of CMEX and its clones (Latin Modern's) at 0x0C and 0x0D, read as CMEX's table
  // reads them (_tex-encodings.ts).
  vextendsingle: "|",
  vextenddouble: "∥",
  arrowtp: "↑",
  arrowbt: "↓",
  arrowdbltp: "⇑",
  arrowdblbt: "⇓",
  // The bottom of a tall radical built from pieces is its sign (its other pieces are no text).
  radicalbt: "√",
  // Adobe Symbol's sans-serif and serif marks, private-use in the AGL.
  registersans: "®",
  copyrightsans: "©",
  trademarksans: "™",
  registerserif: "®",
  copyrightserif: "©",
  trademarkserif: "™",
};

/**
 * Pieces that stand for no text, as a soft hyphen does: the vertical and the top corner of a tall
 * radical and the extension of its bar (the bar over the radicand), and the tips of horizontal
 * braces, which Unicode has no characters for. They are known, so not lost; "√" or a brace, which the
 * size-variant rule would read, would add a sign the PDF does not show.
 */
const NO_CHARACTER_NAMES = new Set([
  "radicaltp",
  "radicalvertex",
  "radicalex",
  "bracehtipdownleft",
  "bracehtipdownright",
  "bracehtipupleft",
  "bracehtipupright",
]);

/**
 * Size and piece variants of TeX's extensible symbols: "summationdisplay" is a summation. Only
 * symbols have them: a variant of a letter or digit ("gex", "Cmid") is a made-up name.
 */
const TEX_VARIANT = /^(.{2,}?)(?:big|Big|bigg|Bigg|BIG|display|text|tp|bt|mid|ex)$/;
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]+$/u;

/** Adobe's private-use small capitals and figures, named "Asmall", "oneoldstyle", "asuperior". */
const PUA_VARIANT = /^(.+?)(small|oldstyle|superior|inferior)$/;

/** A code point of the Basic Multilingual Plane's Private Use Area. */
export const isPrivateUse = (c: number) => c >= 0xe000 && c <= 0xf8ff;

/** Unicode of an AGL name, with Adobe's private-use variants read as their plain letters. */
function aglValue(name: string): string | null {
  const value = aglMap().get(name);
  if (value === undefined) return null;
  if (!isPrivateUse(value.codePointAt(0) ?? 0)) return value;
  const m = name.match(PUA_VARIANT);
  if (!m) return null;
  const plain = m[1].length === 1 ? m[1] : (aglMap().get(m[1]) ?? null);
  if (plain === null || isPrivateUse(plain.codePointAt(0) ?? 0)) return null;
  return m[2] === "small" ? plain.toLowerCase() : plain;
}

/**
 * Unicode for a glyph name, following the AGL specification: the part after the first "." is a
 * variant ("a.sc"), "_" joins the names of a ligature ("f_f_i"), "uniXXXX…" and "uXXXX[XX]" spell
 * code points; then the AGL itself, TeX's names and TeX's size variants. Null when the name is
 * not one of these ("g123", the made-up names of subset fonts).
 */
export function glyphNameToUnicode(rawName: string): string | null {
  const name = rawName.split(".")[0];
  if (!name) return null;
  if (NO_CHARACTER_NAMES.has(name)) return "";
  if (name.includes("_")) {
    const parts = name.split("_").map((p) => glyphNameToUnicode(p));
    return parts.every((p) => p !== null) ? parts.join("") : null;
  }
  if (Object.hasOwn(NAME_OVERRIDES, name)) return NAME_OVERRIDES[name];
  if (/^[A-Za-z]$/.test(name)) return name;
  const listed = aglValue(name);
  if (listed !== null) return listed;
  const uni = name.match(/^uni((?:[0-9A-Fa-f]{4})+)$/);
  if (uni) {
    let out = "";
    for (let i = 0; i < uni[1].length; i += 4)
      out += String.fromCharCode(Number.parseInt(uni[1].slice(i, i + 4), 16));
    return out;
  }
  const u = name.match(/^u([0-9A-Fa-f]{4,6})$/);
  if (u) {
    const cp = Number.parseInt(u[1], 16);
    return cp <= 0x10ffff ? String.fromCodePoint(cp) : null;
  }
  if (Object.hasOwn(TEX_NAMES, name)) return TEX_NAMES[name];
  const variant = name.match(TEX_VARIANT);
  if (variant) {
    const plain = variant[1];
    const text = Object.hasOwn(TEX_NAMES, plain) ? TEX_NAMES[plain] : aglValue(plain);
    return text !== null && !LETTER_OR_DIGIT.test(text) ? text : null;
  }
  return null;
}
