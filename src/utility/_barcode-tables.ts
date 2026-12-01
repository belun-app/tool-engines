/**
 * Bar patterns of the symbologies, as data. Widths are in modules, starting with a bar.
 *
 * Code 128: ISO/IEC 15417 (the same table as GS1 General Specifications 5.4.3). EAN/UPC:
 * GS1 General Specifications 5.2.1. Code 39: ISO/IEC 16388. Code 93: AIM BC5.
 * Interleaved 2 of 5: ISO/IEC 16390. Codabar: AIM BC3.
 */

const words = (s: string): string[] => s.trim().split(/\s+/);

/** Code 128 symbol values 0 to 106; the last one is the stop pattern with its final bar. */
export const CODE128_PATTERNS: readonly string[] = words(`
  212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212
  112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131
  311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321
  112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121
  313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111
  314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114
  122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212
  124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113
  114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112
`);

/** EAN/UPC number set A ("L"): odd parity, left half. */
export const L_CODE: readonly string[] = words(
  "0001101 0011001 0010011 0111101 0100011 0110001 0101111 0111011 0110111 0001011",
);
const flip = (s: string) => s.replace(/./g, (b) => (b === "0" ? "1" : "0"));
const mirror = (s: string) => [...s].reverse().join("");
/** Number set C ("R"): the complement of A. */
export const R_CODE: readonly string[] = L_CODE.map(flip);
/** Number set B ("G"): C mirrored. */
export const G_CODE: readonly string[] = R_CODE.map(mirror);

/** Number sets of the six left digits of EAN-13, by its first digit. */
export const EAN13_PARITY: readonly string[] = words(
  "LLLLLL LLGLGG LLGGLG LLGGGL LGLLGG LGGLLG LGGGLL LGLGLG LGLGGL LGGLGL",
);
/** Number sets of the six UPC-E digits, by the check digit (number system 0). */
export const UPCE_PARITY: readonly string[] = words(
  "GGGLLL GGLGLL GGLLGL GGLLLG GLGGLL GLLGGL GLLLGG GLGLGL GLGLLG GLLGLG",
);
/** Number sets of a two-digit add-on, by its value mod 4. */
export const ADDON2_PARITY: readonly string[] = words("LL LG GL GG");
/** Number sets of a five-digit add-on, by its check value. */
export const ADDON5_PARITY: readonly string[] = words(
  "GGLLL GLGLL GLLGL GLLLG LGGLL LLGGL LLLGG LGLGL LGLLG LLGLG",
);

/** Code 39: nine elements per character, bar first, "w" is wide. */
export const CODE39_PATTERNS: Readonly<Record<string, string>> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  ".": "wwnnnnwnn",
  " ": "nwwnnnwnn",
  $: "nwnwnwnnn",
  "/": "nwnwnnnwn",
  "+": "nwnnnwnwn",
  "%": "nnnwnwnwn",
  "*": "nwnnwnwnn",
};
/** Characters of Code 39 in check-value order (0 to 42). */
export const CODE39_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";

/** Code 93, values 0 to 46 and the start/stop pattern (47). */
export const CODE93_PATTERNS: readonly string[] = words(`
  131112 111213 111312 111411 121113 121212 121311 111114 131211 141111 211113 211212
  211311 221112 221211 231111 112113 112212 112311 122112 132111 111123 111222 111321
  121122 131121 212112 212211 211122 211221 221121 222111 112122 112221 122121 123111
  121131 311112 311211 321111 112131 113121 211131 121221 312111 311121 122211 111141
`);
/** Characters of Code 93 in value order; a, b, c, d stand for the shifts ($) (%) (/) (+). */
export const CODE93_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%abcd";

/** Interleaved 2 of 5: five elements per digit, "w" is wide. */
export const ITF_PATTERNS: readonly string[] = words(
  "nnwwn wnnnw nwnnw wwnnn nnwnw wnwnn nwwnn nnnww wnnwn nwnwn",
);

/** Codabar: seven elements per character, bar first, "w" is wide. */
export const CODABAR_PATTERNS: Readonly<Record<string, string>> = {
  "0": "nnnnnww",
  "1": "nnnnwwn",
  "2": "nnnwnnw",
  "3": "wwnnnnn",
  "4": "nnwnnwn",
  "5": "wnnnnwn",
  "6": "nwnnnnw",
  "7": "nwnnwnn",
  "8": "nwwnnnn",
  "9": "wnnwnnn",
  "-": "nnnwwnn",
  $: "nnwwnnn",
  ":": "wnnnwnw",
  "/": "wnwnnnw",
  ".": "wnwnwnn",
  "+": "nnwnwnw",
  A: "nnwwnwn",
  B: "nwnwnnw",
  C: "nnnwnww",
  D: "nnnwwwn",
};

/**
 * Characters outside the basic set of Code 39 and Code 93 as a shift plus a letter, by ASCII
 * code: "$" control, "/" punctuation, "+" lowercase, "%" the rest.
 */
export function shiftPair(code: number): [shift: string, letter: string] | null {
  const letter = (n: number) => String.fromCharCode(n);
  if (code === 0) return ["%", "U"];
  if (code <= 26) return ["$", letter(64 + code)];
  if (code <= 31) return ["%", letter(38 + code)];
  if (code >= 33 && code <= 44) return ["/", letter(32 + code)];
  if (code === 47) return ["/", "O"];
  if (code === 58) return ["/", "Z"];
  if (code >= 59 && code <= 63) return ["%", letter(11 + code)];
  if (code === 64) return ["%", "V"];
  if (code >= 91 && code <= 95) return ["%", letter(code - 16)];
  if (code === 96) return ["%", "W"];
  if (code >= 97 && code <= 122) return ["+", letter(code - 32)];
  if (code >= 123 && code <= 127) return ["%", letter(code - 43)];
  return null;
}
