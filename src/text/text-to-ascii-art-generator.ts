/**
 * Text → ASCII art banners.
 *
 * Two kinds of font live here. Standard, Slant, Big, Small, Lean, Script, Bubble, Digital and
 * Small Slant are the original FIGlet fonts (BSD 3-Clause, see THIRD_PARTY_NOTICES.md and
 * `_figlet-fonts.ts`), laid out with FIGlet's
 * own horizontal rules — fitting and controlled smushing — ported from figlet.c, so a word
 * comes out as the `figlet` command prints it. Pixel is a 5x7 dot grid, the glyph grid an LED
 * matrix uses, with upper and lower case Latin and Cyrillic; its fill character, size and
 * effect (drop shadow or lean) are options rather than separate fonts.
 */

import { FIGLET_FONTS, type FigletFontData } from "./_figlet-fonts.js";

export type AsciiArtAlign = "left" | "center" | "right";
export type AsciiArtBorder = "none" | "single" | "double" | "ascii" | "stars";
/**
 * Wraps the banner in a source-code comment: `//` lines (C, Java, JS, Go, Rust), `#` lines
 * (Python, shell, Ruby, YAML), a slash-star block comment (C, CSS, Java), `--` lines (SQL,
 * Lua, Haskell) or an HTML `<!-- … -->` comment.
 */
export type AsciiArtComment = "none" | "slash" | "hash" | "block" | "dash" | "html";
/** Pixel font only: a drop shadow down and right, or a lean to the right. */
export type AsciiArtEffect = "none" | "shadow" | "lean";
/** Pixel font only: large doubles every dot horizontally, small does not. */
export type AsciiArtSize = "large" | "small";

export interface AsciiArtFontInfo {
  id: string;
  name: string;
  kind: "figlet" | "pixel";
  /** Rows one line of output occupies, before a drop shadow adds its own. */
  height: number;
  /** Whether the fill character, size and effect can be changed. Only Pixel. */
  fillable: boolean;
  /** Whether the font has Cyrillic glyphs. */
  cyrillic: boolean;
  /** Whether lowercase letters have their own glyphs. */
  lowercase: boolean;
}

export interface AsciiArtOptions {
  font?: string;
  /**
   * Blank columns between glyphs. Left undefined, FIGlet fonts use their own smushing and
   * Pixel its default gap; a number makes FIGlet letters just touch (0) or stand apart.
   */
  letterSpacing?: number;
  align?: AsciiArtAlign;
  /** Wrap onto a new banner row past this many columns. 0 disables wrapping. */
  maxWidth?: number;
  border?: AsciiArtBorder;
  /** Overrides the Pixel fill character. First character wins. */
  fill?: string;
  effect?: AsciiArtEffect;
  size?: AsciiArtSize;
  comment?: AsciiArtComment;
}

export interface AsciiArtResult {
  text: string;
  lines: string[];
  /** Columns in the widest line. */
  width: number;
  /** Total rows, including blank descender rows and the border. */
  height: number;
  font: string;
  fontName: string;
  /** Characters the chosen font has no glyph for, deduplicated, in input order. */
  unsupported: string[];
  /** True when the input was longer than MAX_INPUT_LENGTH and was cut. */
  truncated: boolean;
  /**
   * The closing mark of the chosen comment (star-slash, `-->` or `--!>`) that the art itself
   * contains, so the comment would end early and the rest be read as code; "" when none.
   */
  commentClash: string;
}

/** Long enough for a headline, short enough that the output stays a banner. */
export const MAX_INPUT_LENGTH = 200;

/** Pixel fill used when the option is empty. */
export const DEFAULT_FILL = "█";

const BITMAP_HEIGHT = 7;
const BITMAP_WIDTH = 5;

/** 5x7 glyph grid: "#" is ink, "." is paper. Capitals, digits and punctuation. */
const bitmapSource = (): Record<string, string[]> => ({
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".###."],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
  " ": ["", "", "", "", "", "", ""],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "?": [".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  ",": [".....", ".....", ".....", ".....", ".##..", ".##..", ".#..."],
  ":": [".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."],
  ";": [".....", ".##..", ".##..", ".....", ".##..", ".##..", ".#..."],
  "'": ["..#..", "..#..", ".....", ".....", ".....", ".....", "....."],
  '"': [".#.#.", ".#.#.", ".....", ".....", ".....", ".....", "....."],
  "`": ["..#..", "...#.", ".....", ".....", ".....", ".....", "....."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  _: [".....", ".....", ".....", ".....", ".....", ".....", "#####"],
  "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
  "=": [".....", ".....", "#####", ".....", "#####", ".....", "....."],
  "*": [".....", "#.#.#", ".###.", "#####", ".###.", "#.#.#", "....."],
  "/": ["....#", "....#", "...#.", "..#..", ".#...", "#....", "#...."],
  "\\": ["#....", "#....", ".#...", "..#..", "...#.", "....#", "....#"],
  "|": ["..#..", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  "(": ["...#.", "..#..", ".#...", ".#...", ".#...", "..#..", "...#."],
  ")": [".#...", "..#..", "...#.", "...#.", "...#.", "..#..", ".#..."],
  "[": [".###.", ".#...", ".#...", ".#...", ".#...", ".#...", ".###."],
  "]": [".###.", "...#.", "...#.", "...#.", "...#.", "...#.", ".###."],
  "{": ["...##", "..#..", "..#..", ".#...", "..#..", "..#..", "...##"],
  "}": ["##...", "..#..", "..#..", "...#.", "..#..", "..#..", "##..."],
  "<": ["...#.", "..#..", ".#...", "#....", ".#...", "..#..", "...#."],
  ">": [".#...", "..#..", "...#.", "....#", "...#.", "..#..", ".#..."],
  "#": [".#.#.", ".#.#.", "#####", ".#.#.", "#####", ".#.#.", ".#.#."],
  "@": [".###.", "#...#", "#.###", "#.#.#", "#.###", "#....", ".###."],
  $: ["..#..", ".####", "#.#..", ".###.", "..#.#", "####.", "..#.."],
  "%": ["##..#", "##..#", "...#.", "..#..", ".#...", "#..##", "#..##"],
  "&": [".##..", "#..#.", "#.#..", ".#...", "#.#.#", "#..#.", ".##.#"],
  "^": ["..#..", ".#.#.", "#...#", ".....", ".....", ".....", "....."],
  "~": [".....", ".....", ".##.#", "#..#.", ".....", ".....", "....."],
});

/**
 * Cyrillic capitals on the same 5x7 grid. Letters drawn exactly like a Latin one are aliased
 * in CYRILLIC_ALIASES rather than redrawn; the rest are here.
 */
const cyrillicSource = (): Record<string, string[]> => ({
  Б: ["#####", "#....", "#....", "####.", "#...#", "#...#", "####."],
  Г: ["#####", "#....", "#....", "#....", "#....", "#....", "#...."],
  Д: ["..###", "..#.#", "..#.#", ".#..#", ".#..#", "#####", "#...#"],
  Ё: [".#.#.", "#####", "#....", "####.", "#....", "#....", "#####"],
  Ж: ["#.#.#", "#.#.#", ".###.", "..#..", ".###.", "#.#.#", "#.#.#"],
  З: [".###.", "#...#", "....#", "..##.", "....#", "#...#", ".###."],
  И: ["#...#", "#...#", "#..##", "#.#.#", "##..#", "#...#", "#...#"],
  Й: [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", "#...#"],
  Л: ["..###", "..#.#", ".#..#", ".#..#", ".#..#", "#...#", "#...#"],
  П: ["#####", "#...#", "#...#", "#...#", "#...#", "#...#", "#...#"],
  У: ["#...#", "#...#", ".#.#.", "..#..", "..#..", ".#...", "##..."],
  Ф: ["..#..", ".###.", "#.#.#", "#.#.#", "#.#.#", ".###.", "..#.."],
  Ц: ["#...#", "#...#", "#...#", "#...#", "#...#", "#####", "....#"],
  Ч: ["#...#", "#...#", "#...#", ".####", "....#", "....#", "....#"],
  Ш: ["#.#.#", "#.#.#", "#.#.#", "#.#.#", "#.#.#", "#.#.#", "#####"],
  Щ: ["#.#.#", "#.#.#", "#.#.#", "#.#.#", "#.#.#", "#####", "....#"],
  Ъ: ["##...", ".#...", ".#...", ".###.", ".#..#", ".#..#", ".###."],
  Ы: ["#...#", "#...#", "#...#", "##..#", "#.#.#", "#.#.#", "##..#"],
  Ь: ["#....", "#....", "#....", "####.", "#...#", "#...#", "####."],
  Э: [".###.", "#...#", "....#", "..###", "....#", "#...#", ".###."],
  Ю: ["#.###", "#.#.#", "#.#.#", "###.#", "#.#.#", "#.#.#", "#.###"],
  Я: [".####", "#...#", "#...#", ".####", "..#.#", ".#..#", "#...#"],
});

/**
 * Lowercase Latin on the same grid, in the HD44780 manner: x-height rows 2-6, ascenders from
 * row 0, and descenders (g, j, p, q, y) raised to fit inside the seven rows.
 */
const lowerLatinSource = (): Record<string, string[]> => ({
  a: [".....", ".....", ".###.", "....#", ".####", "#...#", ".####"],
  b: ["#....", "#....", "#.##.", "##..#", "#...#", "#...#", "####."],
  c: [".....", ".....", ".###.", "#....", "#....", "#...#", ".###."],
  d: ["....#", "....#", ".##.#", "#..##", "#...#", "#...#", ".####"],
  e: [".....", ".....", ".###.", "#...#", "#####", "#....", ".###."],
  f: ["..##.", ".#..#", ".#...", "###..", ".#...", ".#...", ".#..."],
  g: [".....", ".####", "#...#", "#...#", ".####", "....#", ".###."],
  h: ["#....", "#....", "#.##.", "##..#", "#...#", "#...#", "#...#"],
  i: ["..#..", ".....", ".##..", "..#..", "..#..", "..#..", ".###."],
  j: ["...#.", ".....", "..##.", "...#.", "...#.", "#..#.", ".##.."],
  k: ["#....", "#....", "#..#.", "#.#..", "##...", "#.#..", "#..#."],
  l: [".##..", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  m: [".....", ".....", "##.#.", "#.#.#", "#.#.#", "#...#", "#...#"],
  n: [".....", ".....", "#.##.", "##..#", "#...#", "#...#", "#...#"],
  o: [".....", ".....", ".###.", "#...#", "#...#", "#...#", ".###."],
  p: [".....", ".....", "####.", "#...#", "####.", "#....", "#...."],
  q: [".....", ".....", ".##.#", "#..##", ".####", "....#", "....#"],
  r: [".....", ".....", "#.##.", "##..#", "#....", "#....", "#...."],
  s: [".....", ".....", ".###.", "#....", ".###.", "....#", "####."],
  t: [".#...", ".#...", "###..", ".#...", ".#...", ".#..#", "..##."],
  u: [".....", ".....", "#...#", "#...#", "#...#", "#..##", ".##.#"],
  v: [".....", ".....", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  w: [".....", ".....", "#...#", "#...#", "#.#.#", "#.#.#", ".#.#."],
  x: [".....", ".....", "#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  y: [".....", ".....", "#...#", "#...#", ".####", "....#", ".###."],
  z: [".....", ".....", "#####", "...#.", "..#..", ".#...", "#####"],
});

/** Lowercase Cyrillic: x-height small capitals, with б and ё reaching above. */
const lowerCyrillicSource = (): Record<string, string[]> => ({
  б: ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  в: [".....", ".....", "####.", "#...#", "####.", "#...#", "####."],
  г: [".....", ".....", "#####", "#....", "#....", "#....", "#...."],
  д: [".....", ".....", ".###.", ".#.#.", ".#.#.", "#####", "#...#"],
  ё: [".#.#.", ".....", ".###.", "#...#", "#####", "#....", ".###."],
  ж: [".....", ".....", "#.#.#", ".###.", "..#..", ".###.", "#.#.#"],
  з: [".....", ".....", ".###.", "#...#", "..##.", "#...#", ".###."],
  и: [".....", ".....", "#...#", "#..##", "#.#.#", "##..#", "#...#"],
  й: [".#.#.", "..#..", "#...#", "#..##", "#.#.#", "##..#", "#...#"],
  к: [".....", ".....", "#..#.", "#.#..", "##...", "#.#..", "#..#."],
  л: [".....", ".....", "..###", "..#.#", ".#..#", ".#..#", "#...#"],
  м: [".....", ".....", "#...#", "##.##", "#.#.#", "#...#", "#...#"],
  н: [".....", ".....", "#...#", "#...#", "#####", "#...#", "#...#"],
  п: [".....", ".....", "#####", "#...#", "#...#", "#...#", "#...#"],
  т: [".....", ".....", "#####", "..#..", "..#..", "..#..", "..#.."],
  ф: [".....", "..#..", ".###.", "#.#.#", "#.#.#", ".###.", "..#.."],
  ц: [".....", ".....", "#..#.", "#..#.", "#..#.", "#####", "....#"],
  ч: [".....", ".....", "#...#", "#...#", ".####", "....#", "....#"],
  ш: [".....", ".....", "#.#.#", "#.#.#", "#.#.#", "#.#.#", "#####"],
  щ: [".....", ".....", "#.#.#", "#.#.#", "#.#.#", "#####", "....#"],
  ъ: [".....", ".....", "##...", ".#...", ".###.", ".#..#", ".###."],
  ы: [".....", ".....", "#...#", "#...#", "##..#", "#.#.#", "##..#"],
  ь: [".....", ".....", "#....", "#....", "####.", "#...#", "####."],
  э: [".....", ".....", ".###.", "#...#", "..###", "#...#", ".###."],
  ю: [".....", ".....", "#..#.", "#.#.#", "###.#", "#.#.#", "#..#."],
  я: [".....", ".....", ".####", "#...#", ".####", ".#..#", "#...#"],
});

/** Cyrillic letters drawn identically to a Latin letter — no point storing them twice. */
const CYRILLIC_ALIASES: Record<string, string> = {
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "P",
  С: "C",
  Т: "T",
  Х: "X",
  І: "I",
  Ј: "J",
  Ѕ: "S",
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
  і: "i",
  ј: "j",
  ѕ: "s",
};

const bitmapFont = (): Record<string, string[]> => {
  const table: Record<string, string[]> = {};
  for (const source of [
    bitmapSource(),
    cyrillicSource(),
    lowerLatinSource(),
    lowerCyrillicSource(),
  ]) {
    for (const [char, rows] of Object.entries(source)) {
      table[char] = rows.map((row) => row.padEnd(BITMAP_WIDTH, "."));
    }
  }
  for (const [alias, original] of Object.entries(CYRILLIC_ALIASES)) table[alias] = table[original];
  return table;
};

/* ------------------------------------------------------------------------------------------ */
/* FIGlet layout                                                                               */
/* ------------------------------------------------------------------------------------------ */

const SM_EQUAL = 1;
const SM_LOWLINE = 2;
const SM_HIERARCHY = 4;
const SM_PAIR = 8;
const SM_BIGX = 16;
const SM_HARDBLANK = 32;
const SM_KERN = 64;
const SM_SMUSH = 128;

interface FigletFont {
  data: FigletFontData;
  /** Horizontal layout bits: smushing rules 1-32, fitting 64, smushing 128. */
  mode: number;
  glyphs: Map<number, string[]>;
}

const figletCache = new Map<string, FigletFont>();

function figletFont(id: string): FigletFont {
  let font = figletCache.get(id);
  if (!font) {
    const data = FIGLET_FONTS[id];
    const glyphs = new Map<number, string[]>();
    for (const [code, block] of Object.entries(data.glyphs)) {
      const rows = block.split("\n");
      const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
      glyphs.set(
        Number(code),
        Array.from({ length: data.height }, (_, r) => (rows[r] ?? "").padEnd(width, " ")),
      );
    }
    font = { data, mode: data.layout & 0xff, glyphs };
    figletCache.set(id, font);
  }
  return font;
}

const HIERARCHY = ["|", "/\\", "[]", "{}", "()", "<>"];

/**
 * figlet.c `smushem`: the character two touching columns merge into, or null when they may
 * not merge. `prev` and `cur` are the widths of the two glyphs; "" stands for an empty
 * output position.
 */
function smushChars(
  left: string,
  right: string,
  mode: number,
  hardblank: string,
  prev: number,
  cur: number,
): string | null {
  if (left === " ") return right;
  if (right === " ") return left;
  if (prev < 2 || cur < 2) return null;
  if (!(mode & SM_SMUSH)) return null;
  if (!(mode & 63)) {
    if (left === hardblank) return right;
    if (right === hardblank) return left;
    return right;
  }
  if (mode & SM_HARDBLANK && left === hardblank && right === hardblank) return left;
  if (left === hardblank || right === hardblank) return null;
  if (mode & SM_EQUAL && left === right) return left;
  if (mode & SM_LOWLINE) {
    if (left === "_" && "|/\\[]{}()<>".includes(right)) return right;
    if (right === "_" && "|/\\[]{}()<>".includes(left)) return left;
  }
  if (mode & SM_HIERARCHY) {
    for (let level = 0; level < HIERARCHY.length; level++) {
      const higher = HIERARCHY.slice(level + 1).join("");
      if (HIERARCHY[level].includes(left) && higher.includes(right)) return right;
      if (HIERARCHY[level].includes(right) && higher.includes(left)) return left;
    }
  }
  if (mode & SM_PAIR) {
    const pair = left + right;
    if (["[]", "][", "{}", "}{", "()", ")("].includes(pair)) return "|";
  }
  if (mode & SM_BIGX) {
    if (left === "/" && right === "\\") return "|";
    if (left === "\\" && right === "/") return "Y";
    if (left === ">" && right === "<") return "X";
  }
  return null;
}

/** figlet.c `smushamt`: how many columns the next glyph may slide into the output. */
function overlapAmount(
  rows: string[],
  glyph: string[],
  mode: number,
  hardblank: string,
  prev: number,
): number {
  if (!(mode & (SM_SMUSH | SM_KERN))) return 0;
  const cur = glyph[0]?.length ?? 0;
  let best = cur;
  for (let r = 0; r < rows.length; r++) {
    const line = rows[r];
    let end = line.length;
    let left = line[end] ?? "";
    while (end > 0 && (left === "" || left === " ")) {
      end--;
      left = line[end] ?? "";
    }
    let start = 0;
    let right = glyph[r][start] ?? "";
    while (right === " ") {
      start++;
      right = glyph[r][start] ?? "";
    }
    let amount = start + line.length - 1 - end;
    if (left === "" || left === " ") amount++;
    else if (right !== "" && smushChars(left, right, mode, hardblank, prev, cur) !== null) {
      amount++;
    }
    if (amount < best) best = amount;
  }
  return best;
}

/** Lays one line of text out in a FIGlet font, the way figlet.c `addchar` does. */
function renderFiglet(
  font: FigletFont,
  chars: string[],
  spacing: number | null,
  unsupported: Set<string>,
): string[] {
  const { hardblank, height } = font.data;
  const mode = spacing === null ? font.mode : SM_KERN;
  let rows = Array.from({ length: height }, () => "");
  let prev = 0;
  for (const char of chars) {
    let glyph = figletGlyph(font, char);
    if (!glyph) {
      if (char.trim()) unsupported.add(char);
      glyph = font.glyphs.get(32) ?? Array.from({ length: height }, () => " ");
    }
    const cur = glyph[0]?.length ?? 0;
    let amount = overlapAmount(rows, glyph, mode, hardblank, prev);
    if (spacing !== null && rows[0].length > 0) {
      amount -= spacing;
      if (amount < 0) {
        const pad = " ".repeat(-amount);
        glyph = glyph.map((row) => pad + row);
        amount = 0;
      }
    }
    rows = rows.map((line, r) => {
      const cells = [...line];
      for (let k = 0; k < amount; k++) {
        const col = line.length - amount + k;
        if (col < 0) continue;
        const left = cells[col];
        const right = glyph[r][k];
        cells[col] =
          left === " "
            ? right
            : right === " "
              ? left
              : (smushChars(left, right, mode, hardblank, prev, cur) ?? left);
      }
      return cells.join("") + glyph[r].slice(amount);
    });
    prev = cur;
  }
  return rows.map((row) => row.split(hardblank).join(" "));
}

/** The glyph for a character, falling back to the unaccented letter (ő → o). */
function figletGlyph(font: FigletFont, char: string): string[] | undefined {
  const code = char.codePointAt(0) ?? 0;
  const direct = font.glyphs.get(code);
  if (direct) return direct;
  const base = stripAccents(char);
  return base === char ? undefined : font.glyphs.get(base.codePointAt(0) ?? 0);
}

/** "ő" → "o", "Ş" → "S"; characters without a decomposition come back unchanged. */
function stripAccents(char: string): string {
  const base = char.normalize("NFD").replace(/\p{M}+/gu, "");
  return [...base].length === 1 ? base : char;
}

/* ------------------------------------------------------------------------------------------ */
/* Pixel layout                                                                                */
/* ------------------------------------------------------------------------------------------ */

let pixelGlyphs: Record<string, string[]> | null = null;

function pixelGlyph(char: string): string[] | undefined {
  pixelGlyphs ??= bitmapFont();
  if (Object.hasOwn(pixelGlyphs, char)) return pixelGlyphs[char];
  const base = stripAccents(char);
  if (base !== char && Object.hasOwn(pixelGlyphs, base)) return pixelGlyphs[base];
  return undefined;
}

interface PixelStyle {
  fill: string;
  scale: number;
  effect: AsciiArtEffect;
  spacing: number;
}

function renderPixel(style: PixelStyle, chars: string[], unsupported: Set<string>): string[] {
  const height = BITMAP_HEIGHT;
  const blank = Array.from({ length: height }, () => "");
  const grid: boolean[][] = Array.from({ length: height }, () => [] as boolean[]);
  chars.forEach((char, index) => {
    let glyph = pixelGlyph(char);
    if (!glyph) {
      if (char.trim()) unsupported.add(char);
      glyph = pixelGlyph(" ") ?? blank;
    }
    if (index > 0) {
      for (let r = 0; r < height; r++) {
        for (let s = 0; s < style.spacing; s++) grid[r].push(false);
      }
    }
    for (let r = 0; r < height; r++) {
      for (const cell of glyph[r] ?? "") {
        for (let s = 0; s < style.scale; s++) grid[r].push(cell === "#");
      }
    }
  });
  let ink = grid;
  if (style.effect === "lean") {
    const lean = height - 1;
    ink = grid.map((row, r) => [
      ...Array.from({ length: lean - r }, () => false),
      ...row,
      ...Array.from({ length: r }, () => false),
    ]);
  }
  const width = ink.reduce((max, row) => Math.max(max, row.length), 0);
  const at = (r: number, c: number) => (r >= 0 && c >= 0 ? (ink[r]?.[c] ?? false) : false);
  if (style.effect !== "shadow") {
    return ink.map((_, r) =>
      Array.from({ length: width }, (_, c) => (at(r, c) ? style.fill : " ")).join(""),
    );
  }
  return Array.from({ length: height + 1 }, (_, r) =>
    Array.from({ length: width + 1 }, (_, c) => {
      if (at(r, c)) return style.fill;
      return at(r - 1, c - 1) ? "░" : " ";
    }).join(""),
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Fonts                                                                                       */
/* ------------------------------------------------------------------------------------------ */

const PIXEL = "pixel";
const FIGLET_IDS = [
  "standard",
  "slant",
  "big",
  "small",
  "lean",
  "script",
  "bubble",
  "digital",
  "smslant",
] as const;

export const DEFAULT_FONT = "standard";

export const ASCII_ART_FONTS: AsciiArtFontInfo[] = [
  ...FIGLET_IDS.map((id) => ({
    id,
    name: FIGLET_FONTS[id].name,
    kind: "figlet" as const,
    height: FIGLET_FONTS[id].height,
    fillable: false,
    cyrillic: false,
    lowercase: true,
  })),
  {
    id: PIXEL,
    name: "Pixel",
    kind: "pixel",
    height: BITMAP_HEIGHT,
    fillable: true,
    cyrillic: true,
    lowercase: true,
  },
];

/**
 * Font ids of the package before 0.x: the 5x7 styles were separate fonts. They map onto
 * Pixel with the matching options (the old pixel "slant" is now `effect: "lean"`).
 */
const LEGACY_PIXEL: Record<string, Partial<AsciiArtOptions>> = {
  block: { fill: "█" },
  banner: { fill: "#" },
  stars: { fill: "*" },
  shadow: { fill: "█", effect: "shadow" },
  mini: { fill: "#", size: "small" },
};

/** Corner and edge characters: top-left, top-right, bottom-left, bottom-right, bar, post. */
const BORDERS: Record<Exclude<AsciiArtBorder, "none">, string[]> = {
  single: ["┌", "┐", "└", "┘", "─", "│"],
  double: ["╔", "╗", "╚", "╝", "═", "║"],
  ascii: ["+", "+", "+", "+", "-", "|"],
  stars: ["*", "*", "*", "*", "*", "*"],
};

interface Layout {
  info: AsciiArtFontInfo;
  /** Blank rows between banner lines; FIGlet fonts carry their own descender rows. */
  lineGap: number;
  render: (chars: string[], unsupported: Set<string>) => string[];
}

function resolveLayout(options: AsciiArtOptions): Layout {
  let requested = options.font ?? DEFAULT_FONT;
  let opts = options;
  if (Object.hasOwn(LEGACY_PIXEL, requested)) {
    opts = { ...LEGACY_PIXEL[requested], ...options };
    if (options.fill === "" || options.fill === undefined) opts.fill = LEGACY_PIXEL[requested].fill;
    requested = PIXEL;
  }
  const info = ASCII_ART_FONTS.find((font) => font.id === requested) ?? ASCII_ART_FONTS[0];
  const spacingOption =
    typeof opts.letterSpacing === "number" && Number.isFinite(opts.letterSpacing)
      ? Math.max(0, Math.min(10, Math.trunc(opts.letterSpacing)))
      : null;
  if (info.kind === "figlet") {
    const font = figletFont(info.id);
    return {
      info,
      lineGap: 0,
      render: (chars, unsupported) => renderFiglet(font, chars, spacingOption, unsupported),
    };
  }
  const effect: AsciiArtEffect =
    opts.effect === "shadow" || opts.effect === "lean" ? opts.effect : "none";
  const scale = opts.size === "small" ? 1 : 2;
  const style: PixelStyle = {
    fill: [...(opts.fill ?? "")].find((ch) => ch.trim()) ?? DEFAULT_FILL,
    scale,
    effect,
    spacing: spacingOption ?? (scale === 1 ? 1 : effect === "shadow" ? 3 : 2),
  };
  return {
    info: effect === "shadow" ? { ...info, height: BITMAP_HEIGHT + 1 } : info,
    lineGap: 1,
    render: (chars, unsupported) => renderPixel(style, chars, unsupported),
  };
}

/** Columns a line of text takes once laid out: the ink extent, trailing blanks excluded. */
function bandWidth(rows: string[]): number {
  return rows.reduce((max, row) => Math.max(max, row.trimEnd().length), 0);
}

/** Greedy word wrap measured in output columns, not input characters. */
function wrapLine(layout: Layout, line: string, maxWidth: number): string[] {
  if (maxWidth <= 0) return [line];
  const cache = new Map<string, number>();
  const measure = (text: string) => {
    let width = cache.get(text);
    if (width === undefined) {
      width = bandWidth(layout.render([...text], new Set()));
      cache.set(text, width);
    }
    return width;
  };
  if (measure(line) <= maxWidth) return [line];
  const out: string[] = [];
  let current = "";
  const breakOverlong = () => {
    while ([...current].length > 1 && measure(current) > maxWidth) {
      const chars = [...current];
      // The widest prefix that fits; a single glyph always goes through.
      let low = 1;
      let high = chars.length - 1;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (measure(chars.slice(0, mid).join("")) <= maxWidth) low = mid;
        else high = mid - 1;
      }
      out.push(chars.slice(0, low).join(""));
      current = chars.slice(low).join("");
    }
  };
  for (const chunk of line.split(/(\s+)/)) {
    if (!chunk) continue;
    if (current.trim() && measure(current + chunk) > maxWidth) {
      out.push(current.trimEnd());
      current = chunk.trim() ? chunk : "";
    } else {
      current += chunk;
    }
    breakOverlong();
  }
  if (current.trim()) out.push(current.trimEnd());
  return out.length ? out : [""];
}

/**
 * Shifts a whole banner line as one block. Every row of a band gets the same offset, worked
 * out from the band's widest row, so the letters keep their shape.
 */
function alignBand(rows: string[], width: number, align: AsciiArtAlign): string[] {
  if (align === "left") return rows;
  const padding = width - bandWidth(rows);
  if (padding <= 0) return rows;
  const left = " ".repeat(align === "right" ? padding : Math.floor(padding / 2));
  return rows.map((row) => (row.trim() ? left + row : row));
}

/** Line prefix, and the opening and closing lines, of each comment style. */
const COMMENTS: Record<Exclude<AsciiArtComment, "none">, [string, string, string]> = {
  slash: ["// ", "", ""],
  hash: ["# ", "", ""],
  block: [" * ", "/*", " */"],
  dash: ["-- ", "", ""],
  html: ["", "<!--", "-->"],
};

/** Marks that end a comment early when they occur inside it. */
const COMMENT_ENDS: Partial<Record<AsciiArtComment, string[]>> = {
  block: ["*/"],
  html: ["-->", "--!>"],
};

function applyComment(lines: string[], style: AsciiArtComment): string[] {
  if (style === "none" || !Object.hasOwn(COMMENTS, style)) return lines;
  const [prefix, open, close] = COMMENTS[style];
  const body = lines.map((line) => (prefix + line).trimEnd());
  return [...(open ? [open] : []), ...body, ...(close ? [close] : [])];
}

function applyBorder(lines: string[], width: number, style: AsciiArtBorder): string[] {
  if (style === "none") return lines;
  const [tl, tr, bl, br, bar, post] = BORDERS[style];
  const rule = bar.repeat(width + 2);
  const body = lines.map((line) => `${post} ${line.padEnd(width, " ")} ${post}`);
  return [`${tl}${rule}${tr}`, ...body, `${bl}${rule}${br}`];
}

/**
 * Turns text into an ASCII-art banner. Empty or whitespace-only input returns an empty
 * result rather than a box full of nothing.
 */
export function generateAsciiArt(text: string, options: AsciiArtOptions = {}): AsciiArtResult {
  const layout = resolveLayout(options ?? {});
  const { info } = layout;
  const empty = (truncated: boolean): AsciiArtResult => ({
    text: "",
    lines: [],
    width: 0,
    height: 0,
    font: info.id,
    fontName: info.name,
    unsupported: [],
    truncated,
    commentClash: "",
  });
  if (typeof text !== "string") return empty(false);
  const chars = [...text];
  const truncated = chars.length > MAX_INPUT_LENGTH;
  const source = (truncated ? chars.slice(0, MAX_INPUT_LENGTH).join("") : text).replace(
    /\t/g,
    "  ",
  );
  if (!source.trim()) return empty(truncated);
  const align = options.align ?? "left";
  const border = options.border ?? "none";
  const maxWidth = Math.max(0, options.maxWidth ?? 0);
  const unsupported = new Set<string>();

  const bands = source
    .split(/\r\n|\r|\n/)
    .flatMap((line) => (line.trim() ? wrapLine(layout, line, maxWidth) : [""]))
    .map((line) =>
      line ? layout.render([...line], unsupported).map((row) => row.trimEnd()) : [""],
    );
  const width = bands.reduce((max, band) => Math.max(max, bandWidth(band)), 0);
  const gap = Array.from({ length: layout.lineGap }, () => "");
  const flat = bands
    .map((band) => alignBand(band, width, align))
    .flatMap((band, index) => (index > 0 ? [...gap, ...band] : band));
  const lines = applyBorder(flat, width, border);
  const art = border === "none" ? lines.map((line) => line.trimEnd()) : lines;
  const comment = options.comment ?? "none";
  const artText = art.join("\n");
  const commentClash = (COMMENT_ENDS[comment] ?? []).find((end) => artText.includes(end)) ?? "";
  const finished = applyComment(art, comment);
  return {
    text: finished.join("\n"),
    lines: finished,
    width: finished.reduce((max, line) => Math.max(max, line.length), 0),
    height: finished.length,
    font: info.id,
    fontName: info.name,
    unsupported: [...unsupported],
    truncated,
    commentClash,
  };
}
