/**
 * Private-use values that a font family gives letters Unicode has, by the font's name: what they
 * read as (`FontDecoding.pua`, _pdf-font-decode.ts). A ToUnicode map or a glyph name that gives
 * such a value names the character after all.
 *
 * - STIX 1 (the `stix` LaTeX package): the calligraphic capitals of `\mathcal` are the codes
 *   A–Z of STIXMathCalligraphy, named `uniE22D` … `uniE246` in its program, and mapped to
 *   U+E22D–E246 by the ToUnicode map pdfTeX writes from those names (`TeX-stix-mathcal-builtin`). They read as
 *   Unicode's mathematical script capitals, as `\mathcal` of CMSY does (_tex-encodings.ts).
 */

import { SCRIPT_CAPITALS } from "./_tex-encodings.js";

/** STIX 1's calligraphic capitals A–Z start here. */
const STIX_CALLIGRAPHIC = 0xe22d;

let stix: Map<number, string> | null = null;

/** The private-use readings of a font by its name (without the subset tag), or null. */
export function fontPua(fontName: string): ReadonlyMap<number, string> | null {
  if (!/^STIXMathCalligraphy\b/i.test(fontName.replace(/^[A-Z]{6}\+/, ""))) return null;
  stix ??= new Map(SCRIPT_CAPITALS.map((c, i) => [STIX_CALLIGRAPHIC + i, c]));
  return stix;
}
