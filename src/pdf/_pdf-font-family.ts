/**
 * The characters of TeX mathematics fonts whose programs do not name their glyphs, by the font's
 * name: `FontDecoding.family` (_pdf-font-decode.ts), read before every other source.
 *
 * pdfTeX writes a font's ToUnicode map from the glyph names of its program. Where those names are
 * the characters of a text encoding at the same codes, the map says what the names say, and both
 * are wrong: MathTime Professional 2 names α "ogonek" (code 11) and "/" "equal" (61), esint names
 * its integral signs "acute" and "circumflex" (arxiv-math-2612.07451: 219 integrals read "ˆ"),
 * lasy numbers its glyphs ("a50" for □). For such a font the table here is the whole encoding: a
 * code it does not list is no character of the font.
 *
 * - MathTime Professional 2 (the `mtpro2` LaTeX package): the math italic MT2MIT, MT2MIS, MT2MIF
 *   (text, script and script-script size), the symbols MT2SYT, MT2SYS, MT2SYF and the extension
 *   font MT2EXA, through mtp2otf's data (_pdf-mtpro2.ts). Their codes 0–127 the data does not list
 *   are those of the Computer Modern font they replace (OML, OMS, OMX, _tex-encodings.ts): the
 *   data agrees with those tables on every code both list (122 math italic, 93 symbol, 49 extension
 *   codes) but where MathTime has its own glyph there (parentheses in the math italic at 46 and 47,
 *   operators and accents in the symbols at 65–90, parenthesis pieces in the extension font at
 *   56–62). The calligraphic capitals of OMS (65–90) are not taken: MathTime's symbols there are
 *   others, and the two codes of that range the data leaves out (84, 85) stay unread.
 * - esint (the `esint` LaTeX package, esint10): each integral sign at an odd code, its display size
 *   at the next (esint.dtx 1.2d, the `charlist` of its METAFONT source).
 * - lasy (LaTeX's symbol font, lasy5–lasy10 and lasyb10): the eleven symbols of the `latexsym`
 *   package (latexsym.dtx, `\DeclareMathSymbol`).
 */

import { MT2_EXA, MT2_MI, MT2_SY } from "./_pdf-mtpro2.js";
import { texEncoding } from "./_tex-encodings.js";

/**
 * esint's integral signs, text size then display size. The square double integral (17, 18) has
 * no character of its own in Unicode and is left out.
 */
const ESINT: ReadonlyArray<[number, string]> = [
  [1, "∫"],
  [3, "∬"],
  [5, "∭"],
  [7, "⨌"],
  [9, "∫⋯∫"],
  [11, "∮"],
  [13, "∯"],
  [15, "⨖"],
  // \ointctrclockwise and \varointctrclockwise: anticlockwise; \ointclockwise and
  // \varointclockwise: clockwise.
  [23, "∳"],
  [25, "∲"],
  [27, "∲"],
  [29, "∳"],
  [31, "⨏"],
  [33, "∯"],
  // \landupint and \landdownint: the upper and lower integrals.
  [35, "⨛"],
  [37, "⨜"],
];

/** latexsym's symbols in lasy. */
const LASY: ReadonlyArray<[number, string]> = [
  [0x01, "⊲"],
  [0x02, "⊴"],
  [0x03, "⊳"],
  [0x04, "⊵"],
  [0x30, "℧"],
  [0x31, "⋈"],
  [0x32, "□"],
  [0x33, "◇"],
  [0x3b, "⇝"],
  [0x3c, "⊏"],
  [0x3d, "⊐"],
];

const built = new Map<string, ReadonlyMap<number, string>>();

/**
 * A MathTime table over the codes 0–127 of the Computer Modern font of the same layout, but for
 * the codes `skip` says are MathTime's own.
 */
function mathTime(
  own: Readonly<Record<number, string>>,
  layout: string,
  skip: (code: number) => boolean = () => false,
): Map<number, string> {
  const table = new Map<number, string>();
  for (const [code, text] of texEncoding(layout) ?? [])
    if (code < 128 && !skip(code)) table.set(code, text);
  for (const [code, text] of Object.entries(own)) table.set(Number(code), text);
  return table;
}

/**
 * The whole encoding of a font by its name (without the subset tag), when it is one of the
 * families whose glyph names say nothing; null for any other font.
 */
export function familyTable(fontName: string): ReadonlyMap<number, string> | null {
  const name = fontName.replace(/^[A-Z]{6}\+/, "");
  const key = /^MT2(MI|SY)[TSF]$/i.test(name)
    ? name.slice(3, 5).toUpperCase()
    : /^MT2EXA$/i.test(name)
      ? "EXA"
      : /^esint\d+$/i.test(name)
        ? "esint"
        : /^lasyb?\d+$/i.test(name)
          ? "lasy"
          : null;
  if (key === null) return null;
  let table = built.get(key);
  if (!table) {
    switch (key) {
      case "MI":
        table = mathTime(MT2_MI, "cmmi10");
        break;
      case "SY":
        table = mathTime(MT2_SY, "cmsy10", (code) => code >= 65 && code <= 90);
        break;
      case "EXA":
        table = mathTime(MT2_EXA, "cmex10");
        break;
      case "esint":
        table = new Map(
          ESINT.flatMap(
            ([code, text]) =>
              [
                [code, text],
                [code + 1, text],
              ] as const,
          ),
        );
        break;
      default:
        table = new Map(LASY);
    }
    built.set(key, table);
  }
  return table;
}
