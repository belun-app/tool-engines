/**
 * The parts of the whitespace remover that are not on/off rules: invisible characters that are
 * not spaces, indentation, a substitute for the spaces, and the guess at what was pasted.
 */

/** Characters that print nothing but take up a place: they become a plain space. */
const FILLER_SPACES = /[\u2800\u3164\uffa0]/g;
/** Soft hyphen, direction marks and embeddings, invisible math operators: deleted. */
const FILLER_MARKS = /[\u00ad\u061c\u200e\u200f\u202a-\u202e\u2061-\u2064\u2066-\u2069]/g;

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The code points of `removeFillers`: none of them is whitespace to Unicode. */
export const FILLER_CODE_POINTS: readonly number[] = [
  0x00ad,
  0x061c,
  0x200e,
  0x200f,
  ...range(0x202a, 0x202e),
  ...range(0x2061, 0x2064),
  ...range(0x2066, 0x2069),
  0x2800,
  0x3164,
  0xffa0,
];

export function removeFillers(text: string): string {
  return text.replace(FILLER_SPACES, " ").replace(FILLER_MARKS, "");
}

export function countFillers(text: string): number {
  return (text.match(FILLER_SPACES)?.length ?? 0) + (text.match(FILLER_MARKS)?.length ?? 0);
}

/**
 * Put `replacement` in place of every space. Tabs stay (they separate cells) and so does a
 * byte-order mark, which is not a space to look at.
 */
export function replaceSpaces(text: string, replacement: string): string {
  return text.replace(/[^\S\n\t\ufeff]/g, () => replacement);
}

/**
 * A hyphen that ends a line right after a letter or a digit; what stands before and after it is
 * captured. The soft hyphen and the sign U+00AC, which scan readers write for it, count too.
 */
const LINE_END_HYPHEN =
  /([-\u2010\u00ad\u00ac])(?<=([\p{L}\p{N}][\p{L}\p{N}\p{M}]*)\1)[^\S\n]*\n[^\S\n]*(?=([\p{L}\p{N}][\p{L}\p{N}\p{M}]*))/gu;
/** The same hyphen inside a line: the next word may start where this one ends. */
const INNER_HYPHEN = /(?<![\p{L}\p{M}])(?=(\p{L}[\p{L}\p{M}]*)[-\u2010](\p{L}[\p{L}\p{M}]*))/gu;
/** "pre- and post-war": the hyphen stands for a word that comes later. */
const SUSPENDED = /^(?:and|or|и)$/;
/** Russian spells -либо, -нибудь, -то after a question word, кое-, из-за, из-под with one. */
const PARTICLE = /^(?:либо|нибудь)$/;
const QUESTION_WORD =
  /^(?:кто|кого|кому|кем|ком|что|чего|чему|чем|чём|как|как(?:ой|ая|ое|ие|ого|ому|им|ом|их|ими|ую)|где|куда|откуда|когда|почему|зачем|сколько)$/;

const keepsHyphen = (left: string, right: string): boolean =>
  PARTICLE.test(right) ||
  (right === "то" && QUESTION_WORD.test(left)) ||
  (left === "из" && /^(?:за|под)$/.test(right)) ||
  left === "кое";

/**
 * Put the words broken at a line end back together: "inter-\nnational" becomes "international".
 * A compound keeps its hyphen where that can be told: the same text spells it with one inside a
 * line, a digit or a capital stands at the break ("10-\nyear", "Smith-\nJones"), or Russian
 * grammar wants it. A hyphen in front of "and" is left to the rules for lines.
 */
export function joinHyphens(text: string): string {
  let compounds: Set<string> | undefined;
  const isCompound = (word: string): boolean => {
    compounds ??= new Set(
      Array.from(text.matchAll(INNER_HYPHEN), (m) => `${m[1]}-${m[2]}`.toLowerCase()),
    );
    return compounds.has(word);
  };
  return text.replace(LINE_END_HYPHEN, (found, hyphen: string, left: string, right: string) => {
    if (hyphen === "\u00ad" || hyphen === "\u00ac") return "";
    if (SUSPENDED.test(right)) return found;
    if (!/\p{L}\p{M}*$/u.test(left) || !/^\p{Ll}/u.test(right)) return hyphen;
    const before = left.toLowerCase();
    const after = right.toLowerCase();
    return keepsHyphen(before, after) || isCompound(`${before}-${after}`) ? hyphen : "";
  });
}

/** "s4" writes the indentation with spaces, "t4" with tabs; the number is the tab width. */
export const INDENT_MODES = ["s2", "s4", "s8", "t2", "t4", "t8"] as const;
export type IndentMode = (typeof INDENT_MODES)[number];

/** Rewrite the indentation of every line. The text after it is left alone. */
export function convertIndent(text: string, mode: IndentMode): string {
  const size = Number(mode.slice(1));
  return text
    .split("\n")
    .map((line) => {
      const lead = /^[ \t]+/.exec(line)?.[0] ?? "";
      if (lead === "") return line;
      let width = 0;
      for (const ch of lead)
        width = ch === "\t" ? (Math.floor(width / size) + 1) * size : width + 1;
      const indent =
        mode[0] === "s"
          ? " ".repeat(width)
          : "\t".repeat(Math.floor(width / size)) + " ".repeat(width % size);
      return indent + line.slice(lead.length);
    })
    .join("\n");
}

/** What the pasted text looks like, when the default mode would not be the best one for it. */
export type Suggestion = "sheet" | "code" | "spaced" | "pdf";

/** How much of the text the guess reads. */
const SAMPLE = 20_000;

const CODE_LINE =
  /[{};]\s*$|^\s*(?:def|function|const|let|var|elif|#include)\s|^\s*<\/?[a-z][^>]*>\s*$/;
const SINGLE_LETTER = /^\p{L}\p{M}*\p{P}*$/u;
const indentOf = (line: string): number => line.length - line.trimStart().length;

function isSheet(lines: string[]): boolean {
  if (lines.length < 2) return false;
  const columns = lines[0].split("\t").length;
  return (
    columns > 1 &&
    lines.every((line) => line.split("\t").length === columns) &&
    // Tabs between cells, not just in front of an indented line.
    lines.some((line) => /\S *\t *\S/.test(line))
  );
}

function isCode(lines: string[]): boolean {
  const indented = lines.filter((line) => /^(?: {2,}|\t)\s*\S/.test(line)).length;
  if (indented < 1) return false;
  const syntax = lines.filter(
    (line, i) =>
      CODE_LINE.test(line) ||
      (/:\s*$/.test(line) && i + 1 < lines.length && indentOf(lines[i + 1]) > indentOf(line)),
  ).length;
  // One "word:" over an indented line is an address block as often as it is YAML.
  return indented + syntax >= 4 && syntax >= 2;
}

function isSpaced(lines: string[]): boolean {
  return lines.some((line) => {
    const tokens = line.trim().split(/\s+/);
    const single = tokens.filter((token) => SINGLE_LETTER.test(token)).length;
    return tokens.length >= 6 && single / tokens.length >= 0.8;
  });
}

function isPdf(lines: string[]): boolean {
  let inner = 0;
  let broken = 0;
  for (let i = 0; i + 1 < lines.length; i++) {
    const line = lines[i].trim();
    const next = lines[i + 1].trim();
    if (line === "" || next === "") continue;
    inner++;
    if (
      line.length >= 30 &&
      line.length <= 120 &&
      /[\p{L}\p{N},-]$/u.test(line) &&
      /^\p{Ll}/u.test(next)
    )
      broken++;
  }
  return broken >= 2 && broken / inner >= 0.4;
}

export function suggestMode(text: string): Suggestion | null {
  const all = text.slice(0, SAMPLE).split(/\r\n?|\n/);
  // The last line of a cut sample is half a line.
  if (text.length > SAMPLE && all.length > 1) all.pop();
  const lines = all.filter((line) => line.trim() !== "");
  if (isSheet(all.filter((line) => line !== ""))) return "sheet";
  if (isCode(lines)) return "code";
  if (isSpaced(lines)) return "spaced";
  if (isPdf(all)) return "pdf";
  return null;
}
