/**
 * Rule-based checks for English text: repeated words, "a" versus "an" by the next word's
 * sound, a lowercase pronoun "i", multiple spaces, and no space after punctuation.
 */

export interface GrammarIssue {
  message: string;
  offset: number;
  length: number;
  suggestion: string;
  category: "grammar" | "style" | "punctuation";
}

export interface GrammarCheckResult {
  issues: GrammarIssue[];
  issueCount: number;
}

function findDoubleSpaces(text: string): GrammarIssue[] {
  const issues: GrammarIssue[] = [];
  for (const m of text.matchAll(/ {2,}/g)) {
    issues.push({
      message: "Multiple consecutive spaces",
      offset: m.index ?? 0,
      length: m[0].length,
      suggestion: " ",
      category: "style",
    });
  }
  return issues;
}

function findRepeatedWords(text: string): GrammarIssue[] {
  const issues: GrammarIssue[] = [];
  for (const m of text.matchAll(/\b(\w+)\s+\1\b/gi)) {
    issues.push({
      message: `Repeated word: "${m[1].toLowerCase()}"`,
      offset: m.index ?? 0,
      length: m[0].length,
      suggestion: m[1],
      category: "grammar",
    });
  }
  return issues;
}

function findAAnMisuse(text: string): GrammarIssue[] {
  const issues: GrammarIssue[] = [];

  const consonantSoundVowelStarts = new Set([
    "one",
    "once",
    "european",
    "unique",
    "unit",
    "units",
    "united",
    "union",
    "unions",
    "uniform",
    "uniforms",
    "unicorn",
    "unicorns",
    "university",
    "universities",
    "use",
    "used",
    "user",
    "users",
    "using",
    "useful",
    "usually",
    "usual",
    "ukulele",
    "unanimous",
  ]);

  const vowelSoundConsonantStarts = new Set([
    "hour",
    "hours",
    "honest",
    "honesty",
    "honor",
    "honours",
    "honors",
    "heir",
    "heirs",
  ]);

  // lowercase "a" before a vowel-starting word → should be "an"
  for (const m of text.matchAll(/\ba\s+([a-z]\w*)/g)) {
    const word = m[1].toLowerCase();
    if (!/^[aeiou]/.test(word)) continue;
    if (consonantSoundVowelStarts.has(word)) continue;
    issues.push({
      message: `Use "an" before "${m[1]}" (vowel sound)`,
      offset: m.index ?? 0,
      length: 1,
      suggestion: "an",
      category: "grammar",
    });
  }

  // lowercase "an" before a consonant-starting word (excluding h) → should be "a"
  for (const m of text.matchAll(/\ban\s+([a-z]\w*)/g)) {
    const word = m[1].toLowerCase();
    if (/^[aeiou]/.test(word)) continue;
    if (word.startsWith("h")) continue;
    if (vowelSoundConsonantStarts.has(word)) continue;
    issues.push({
      message: `Use "a" before "${m[1]}" (consonant sound)`,
      offset: m.index ?? 0,
      length: 2,
      suggestion: "a",
      category: "grammar",
    });
  }

  return issues;
}

function findLowercaseI(text: string): GrammarIssue[] {
  const issues: GrammarIssue[] = [];
  for (const m of text.matchAll(/\bi\b/g)) {
    const idx = m.index ?? 0;
    // Skip "i.e." abbreviation
    if (text[idx + 1] === ".") continue;
    // Skip list markers like "i)" at line start
    const prev = idx > 0 ? text[idx - 1] : "\n";
    if (
      (prev === "\n" || prev === " " || idx === 0) &&
      (text[idx + 1] === ")" || text[idx + 1] === ".")
    )
      continue;
    issues.push({
      message: 'The pronoun "I" should be capitalized',
      offset: idx,
      length: 1,
      suggestion: "I",
      category: "grammar",
    });
  }
  return issues;
}

function findMissingSpaceAfterPunctuation(text: string): GrammarIssue[] {
  const issues: GrammarIssue[] = [];
  // Not at the end of the text ("Dear John,"), and not a comma between digits — a
  // thousands separator or decimal comma ("1,000", "3,5").
  for (const m of text.matchAll(/[,;](?!["\s\n]|$)/g)) {
    const at = m.index ?? 0;
    if (m[0] === "," && /\d/.test(text[at - 1] ?? "") && /\d/.test(text[at + 1] ?? "")) continue;
    issues.push({
      message: `Missing space after "${m[0]}"`,
      offset: (m.index ?? 0) + 1,
      length: 0,
      suggestion: " ",
      category: "punctuation",
    });
  }
  return issues;
}

export function checkGrammar(text: string): GrammarCheckResult {
  if (!text.trim()) return { issues: [], issueCount: 0 };

  const allIssues: GrammarIssue[] = [
    ...findDoubleSpaces(text),
    ...findRepeatedWords(text),
    ...findAAnMisuse(text),
    ...findLowercaseI(text),
    ...findMissingSpaceAfterPunctuation(text),
  ];

  const seen = new Set<number>();
  const issues = allIssues
    .filter((issue) => {
      if (seen.has(issue.offset)) return false;
      seen.add(issue.offset);
      return true;
    })
    .sort((a, b) => a.offset - b.offset);

  return { issues, issueCount: issues.length };
}

// ---------------------------------------------------------------------------------------------
// Working with the answers of a Harper server (belun.app's /api/grammar-check).
//
// Harper does the checking; these functions are what the page does with its answer: the
// length limit, an alphabet check before sending, the kind of each issue, which fixes are safe
// to apply in bulk, applying fixes with the other issues kept in place, and Russian
// explanations for the messages Harper gives most often.
// ---------------------------------------------------------------------------------------------

/** The server refuses longer texts; it counts Unicode code points, as `textLength` does. */
export const GRAMMAR_MAX_CHARS = 20_000;

/** Length as the server counts it, in code points: "é" or "😀" is one, a flag is two. */
export function textLength(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/**
 * The longest run of letters, digits and apostrophes the page sends, in code points. Harper
 * 2.0.0 panics on a run of a few thousand (a pasted token or key), and a panic takes the
 * checker down for every visitor until the server restarts; English words stay under 50. The
 * API refuses the same runs (src/routes/grammar.ts of github.com/belun-app/api).
 */
export const GRAMMAR_MAX_RUN = 300;

/**
 * The first run of letters, digits and apostrophes longer than `max` code points: where it
 * starts and ends (UTF-16 offsets, as in JS), its length in code points and its first characters.
 * Hyphens, dots, slashes and other punctuation end a run, as they end a word for Harper.
 */
export function findLongRun(
  text: string,
  max = GRAMMAR_MAX_RUN,
): { offset: number; end: number; length: number; start: string } | null {
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}'’]+/gu)) {
    if (m[0].length <= max) continue;
    const length = textLength(m[0]);
    if (length > max) {
      const offset = m.index ?? 0;
      const start = Array.from(m[0]).slice(0, 12).join("");
      return { offset, end: offset + m[0].length, length, start };
    }
  }
  return null;
}

/** One issue as the server sends it. Offsets and lengths are in UTF-16 units, as in JS. */
export interface HarperIssue {
  message: string;
  offset: number;
  length: number;
  /** Harper's first suggestion; "" when it has none (or when the fix is a deletion). */
  suggestion: string;
  category?: string;
}

/**
 * The text that replaces the issue's span. Harper has "insert after" suggestions ("However" +
 * ","), and a server that sends only the inserted text would turn "However I think" into
 * ", I think". A suggestion of punctuation alone for a span with letters is such an insertion.
 */
export function replacementFor(text: string, issue: HarperIssue): string {
  const fragment = text.slice(issue.offset, issue.offset + issue.length);
  const fix = issue.suggestion;
  if (/^[\p{P}]+$/u.test(fix) && /\p{L}/u.test(fragment) && !fragment.endsWith(fix)) {
    return fragment + fix;
  }
  return fix;
}

export type GrammarKind = "spelling" | "grammar" | "punctuation" | "style";
export const GRAMMAR_KINDS: readonly GrammarKind[] = [
  "spelling",
  "grammar",
  "punctuation",
  "style",
];

/** Pairs of real words Harper reports as "Did you mean `x`?": a wrong word, not a typo. */
const CONFUSABLE = new Set(
  (
    "their there theyre your youre its then than to too two lose loose affect effect accept " +
    "except weather whether were where we're of off quiet quite whose who's advice advise " +
    "breath breathe passed past principal principle complement compliment stationary " +
    "stationery desert dessert led lead brake break peace piece sight site cite"
  ).split(" "),
);

/**
 * The kind of an issue, from Harper's message: the server sends every issue as "grammar", but
 * Harper's messages say what they are about.
 */
export function issueKind(message: string, fragment: string, suggestion: string): GrammarKind {
  if (
    /\bspell|should (?:probably )?be written as|missing space between words|canonical dictionary spelling|capital/i.test(
      message,
    )
  ) {
    return "spelling";
  }
  if (/^Did you mean [`"“][^`"”]+[`"”]\?$/.test(message)) {
    const word = fragment.toLowerCase().replace(/[’']/g, "");
    if (CONFUSABLE.has(word) || /['’]/.test(fragment + suggestion)) return "grammar";
    return "spelling";
  }
  if (
    /\bwords long\b|redundan|\bconsider\b|wordy|\bavoid\b|clich|passive voice|vocabulary enhancement/i.test(
      message,
    )
  ) {
    return "style";
  }
  // "Use the possessive pronoun `its` (without an apostrophe)": a grammar choice, though the
  // message names the apostrophe.
  if (/possessive/i.test(message)) return "grammar";
  if (
    /\bspaces?\b|comma|hyphen|\bdash|ellipsis|quot|apostrophe|period|full stop|punctuation|semicolon|colon|exclamation|question mark|parenthes|bracket/i.test(
      message,
    )
  ) {
    return "punctuation";
  }
  return "grammar";
}

/** Why a fix is left out of "fix all": the user has to look at it first. */
export type FixRisk =
  | "no-fix"
  | "name"
  | "guess"
  | "lowercases"
  | "code"
  | "word-form"
  | "drops-word";

// A prompt sign, a command name that is not an English word, or an English-looking one ("go",
// "make", "node") only when a flag or a path follows it: "make sure you…" is a sentence.
const SHELL_LINE =
  /^\s*(?:[$>#]\s|(?:npm|npx|pnpm|yarn|git|pip3?|python3?|sudo|cd|ls|docker|kubectl|brew|apt(?:-get)?|curl|wget|ssh|cargo)\s|(?:node|go|make)\s+(?:-|\S*[./]))/;
const CODE_TOKEN = /[/\\_=<>{}@#$`|~]|^-{1,2}\p{L}|\p{L}\.\p{L}{2,}|\p{Ll}\p{Lu}/u;

/** The run of non-space characters around [start, end). */
function tokenAround(text: string, start: number, end: number): string {
  let a = start;
  let b = end;
  while (a > 0 && !/\s/.test(text[a - 1])) a--;
  while (b < text.length && !/\s/.test(text[b])) b++;
  return text.slice(a, b);
}

function lineAround(text: string, at: number): string {
  const a = text.lastIndexOf("\n", at - 1) + 1;
  const b = text.indexOf("\n", at);
  return text.slice(a, b === -1 ? text.length : b);
}

const words = (s: string) => s.split(/\s+/).filter(Boolean);

/**
 * null when Harper's suggestion can be applied without looking; otherwise the reason it can
 * not. Harper does not know most names, brands and commands, and its first spelling
 * suggestion for an unknown word is a guess ("Oksana" → "Osaka", "programme" → "programmed").
 */
export function fixRisk(text: string, issue: HarperIssue): FixRisk | null {
  const fragment = text.slice(issue.offset, issue.offset + issue.length);
  const fix = issue.suggestion;
  if (fix === "" && !/^\s+$/.test(fragment)) return "no-fix";
  if (fix === fragment) return "no-fix";
  const end = issue.offset + issue.length;
  const token = tokenAround(text, issue.offset, end);
  if (
    SHELL_LINE.test(lineAround(text, issue.offset)) ||
    (/\S/.test(token) && CODE_TOKEN.test(token))
  ) {
    return "code";
  }
  const kind = issueKind(issue.message, fragment, fix);
  // Harper's own hedge: "`informations` should probably be written as `in formations`",
  // "`advices` has a missing space between words" ("adv ices").
  if (/\bprobably\b|missing space between words/i.test(issue.message)) return "word-form";
  if (fix.toLowerCase() === fragment.toLowerCase()) {
    // Only the case changes: capitalising is safe, lowercasing a capital is not ("Who's" at the
    // start of a sentence → "who's").
    for (let i = 0; i < fragment.length; i++) {
      if (fragment[i] !== fix[i] && fragment[i] === fragment[i].toUpperCase()) return "lowercases";
    }
    return null;
  }
  // A capital only because the word starts a sentence ("Wich one", "Im free") says nothing
  // about a name: such a word is an ordinary guess.
  if (kind === "spelling" && /\p{Lu}/u.test(fragment)) {
    const capitalOnlyFirst = !/\p{Lu}/u.test(fragment.slice(1));
    return capitalOnlyFirst && atSentenceStart(text, issue.offset) ? "guess" : "name";
  }
  // A word Harper's dictionary does not have: its first suggestion is the nearest known word,
  // not a correction ("api" → "ape", "json" → "son", "gmail" → "grail", "cheque" → "cheese").
  // Only Harper's fixed rules ("alot" → "a lot", "iphone" → "iPhone") go into "fix all".
  if (
    kind === "spelling" &&
    !/canonical dictionary spelling|written as two words/i.test(issue.message)
  ) {
    return "guess";
  }
  const repeated = /^(\S+)\s+\1$/i.test(fragment);
  if (!repeated && /\S/.test(fragment) && words(fix).length < words(fragment).length) {
    return "drops-word";
  }
  return null;
}

/** Is `at` the first word of the text, a line or a sentence? */
function atSentenceStart(text: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - 40), at).replace(/[\s"'“‘(«]+$/u, "");
  return before === "" || /[.!?…\n]$/.test(before) || /\n\s*$/.test(text.slice(0, at));
}

/** Does b start inside a, or touch it at the same point? */
function overlaps(a: HarperIssue, b: HarperIssue): boolean {
  if (a.offset === b.offset) return true;
  return a.offset < b.offset + b.length && b.offset < a.offset + a.length;
}

export interface Applied<T extends HarperIssue> {
  text: string;
  /** The issues not applied and not overlapping an applied one, with offsets moved. */
  issues: T[];
  applied: number;
  /** What each applied fix replaced, in text order, so the page can show it. */
  changes: { from: string; to: string }[];
}

/**
 * Applies the suggestion of every issue `pick` accepts, in text order; an issue overlapping
 * one already applied is dropped (its span no longer exists). The other issues are kept with
 * their offsets moved, so the list stays right without asking the server again.
 */
export function applyFixes<T extends HarperIssue>(
  text: string,
  issues: readonly T[],
  pick: (issue: T, index: number) => boolean,
): Applied<T> {
  const order = issues.map((issue, index) => ({ issue, index }));
  order.sort((x, y) => x.issue.offset - y.issue.offset || x.index - y.index);
  const chosen: T[] = [];
  for (const { issue, index } of order) {
    if (!pick(issue, index)) continue;
    if (chosen.some((c) => overlaps(c, issue))) continue;
    chosen.push(issue);
  }
  let out = "";
  let at = 0;
  for (const c of chosen) {
    out += text.slice(at, c.offset) + c.suggestion;
    at = c.offset + c.length;
  }
  out += text.slice(at);
  const kept: T[] = [];
  for (const { issue } of order) {
    if (chosen.includes(issue)) continue;
    // An issue that holds the fixes made inside it (the length remark over a whole sentence)
    // stays, stretched or shrunk with them; any other overlap means its span is gone.
    const touching = chosen.filter((c) => overlaps(c, issue));
    const holds = (c: T) =>
      c.length < issue.length &&
      c.offset >= issue.offset &&
      c.offset + c.length <= issue.offset + issue.length;
    if (touching.length && !touching.every(holds)) continue;
    let shift = 0;
    for (const c of chosen) {
      if (c.offset + c.length <= issue.offset && !touching.includes(c)) {
        shift += c.suggestion.length - c.length;
      }
    }
    const grow = touching.reduce((n, c) => n + c.suggestion.length - c.length, 0);
    kept.push({ ...issue, offset: issue.offset + shift, length: issue.length + grow });
  }
  const changes = chosen.map((c) => ({
    from: text.slice(c.offset, c.offset + c.length),
    to: c.suggestion,
  }));
  return { text: out, issues: kept, applied: chosen.length, changes };
}

/** A few words of the text around an issue, for the list: "…we seen [a] elephant…". */
export function issueContext(
  text: string,
  issue: HarperIssue,
  room = 28,
): { before: string; fragment: string; after: string } {
  const end = issue.offset + issue.length;
  const lineStart = text.lastIndexOf("\n", issue.offset - 1) + 1;
  const nl = text.indexOf("\n", end);
  const lineEnd = nl === -1 ? text.length : nl;
  let a = Math.max(lineStart, issue.offset - room);
  let b = Math.min(lineEnd, end + room);
  // Cut at a space, so no word is shown in half; never inside a surrogate pair.
  if (a > lineStart) {
    const sp = text.indexOf(" ", a);
    if (sp !== -1 && sp < issue.offset) a = sp + 1;
    else if (/[\uDC00-\uDFFF]/.test(text[a])) a++;
  }
  if (b < lineEnd) {
    const sp = text.lastIndexOf(" ", b);
    if (sp >= end) b = sp;
    else if (/[\uD800-\uDBFF]/.test(text[b - 1])) b--;
  }
  return {
    before: (a > lineStart ? "…" : "") + text.slice(a, issue.offset),
    fragment: text.slice(issue.offset, end),
    after: text.slice(end, b) + (b < lineEnd ? "…" : ""),
  };
}

export interface TextAlphabet {
  /** Words written in Latin letters (what Harper reads). */
  latin: number;
  /** Words in any other alphabet: Harper skips them without a word. */
  other: number;
  /** Share of the Latin words that are common English function words (0 to 1). */
  englishShare: number;
}

const ENGLISH_FUNCTION_WORDS = new Set(
  (
    "the a an and or but of to in on at for with from by as is are was were be been it its this " +
    "that these those i you he she we they me him her us them my your his our their not no do " +
    "does did have has had will would can could should there here what which who when if so"
  ).split(" "),
);

/** Counts words by alphabet, so the page can say "English only" instead of "no issues". */
export function textAlphabet(text: string): TextAlphabet {
  let latin = 0;
  let other = 0;
  let common = 0;
  for (const m of text.matchAll(/\p{L}[\p{L}\p{M}'’]*/gu)) {
    const w = m[0];
    if (/^\p{Script=Latin}/u.test(w)) {
      latin++;
      if (ENGLISH_FUNCTION_WORDS.has(w.toLowerCase())) common++;
    } else {
      other++;
    }
  }
  return { latin, other, englishShare: latin ? common / latin : 0 };
}

/**
 * What the page should do with a text before sending it: `empty` (nothing to check),
 * `other-script` (mostly non-Latin, e.g. Russian: Harper would answer "no issues"),
 * `not-english` (Latin letters, but almost none of the commonest English words), or `english`.
 */
export function textVerdict(text: string): "empty" | "other-script" | "not-english" | "english" {
  const a = textAlphabet(text);
  if (a.latin + a.other === 0) return "empty";
  if (a.other > a.latin) return "other-script";
  if (a.latin >= 12 && a.englishShare < 0.08) return "not-english";
  return "english";
}

/** Russian for the messages Harper gives most often; null for the others. */
export function harperMessageRu(message: string): string | null {
  const q = '[`"“]([^`"”]+)[`"”]';
  const rules: [RegExp, (m: RegExpMatchArray) => string][] = [
    [
      new RegExp(`^Did you mean to spell ${q} this way\\?$`),
      (m) => `Возможно, опечатка в слове «${m[1]}».`,
    ],
    [new RegExp(`^Did you mean ${q}\\?$`), (m) => `Возможно, имелось в виду «${m[1]}».`],
    [/^Did you mean to repeat this word\?$/, () => "Слово повторяется два раза подряд."],
    [
      /^Incorrect indefinite article\.$/,
      () => "Не тот артикль: a ставят перед согласным звуком, an — перед гласным.",
    ],
    [
      /^The form of the verb must agree in grammatical number with the (?:pronoun|subject)\.$/,
      () => "Глагол не согласован с подлежащим по числу.",
    ],
    [
      /^This sentence does not start with a capital letter\.?$/,
      () => "Предложение начинается со строчной буквы.",
    ],
    [
      /^The first-person singular subject pronoun must be capitalized\.$/,
      () => "Местоимение I всегда пишется с заглавной буквы.",
    ],
    [
      new RegExp(`^The canonical dictionary spelling is ${q}\\.$`),
      (m) => `По словарю это слово пишется так: «${m[1]}».`,
    ],
    [
      /^There are (\d+) spaces where there should be only one\.$/,
      (m) => `Пробелов подряд: ${m[1]}, нужен один.`,
    ],
    [
      /^French spaces are generally not recommended\.$/,
      () => "Двойной пробел после точки не нужен.",
    ],
    [
      /^Unnecessary space at the end of the sentence\.$/,
      () => "Лишний пробел в конце предложения.",
    ],
    [
      /^Don't use a space before a comma\.(?: Use a space after a comma\.)?$/,
      () => "Перед запятой пробел не ставят, после неё — ставят.",
    ],
    [
      /^Use the Unicode ellipsis character \(…\)\.$/,
      () => "Три точки лучше заменить символом многоточия (…).",
    ],
    [
      /^Replace these two hyphens with an en dash \(–\)\.$/,
      () => "Два дефиса лучше заменить коротким тире (–).",
    ],
    [/^This sentence is (\d+) words long\.$/, (m) => `Длинное предложение: слов в нём — ${m[1]}.`],
    [
      new RegExp(`^${q} should probably be written as ${q}\\.$`),
      (m) => `Возможно, имелось в виду «${m[2]}», а не «${m[1]}».`,
    ],
    [
      new RegExp(`^${q} should be written as ${q}\\.$`),
      (m) => `Правильно писать «${m[2]}», а не «${m[1]}».`,
    ],
    [
      new RegExp(`^${q} should be written as two words\\.$`),
      (m) => `«${m[1]}» пишется в два слова.`,
    ],
    [
      new RegExp(`^Use ${q} rather than ${q} here\\.$`),
      (m) => `Здесь нужно «${m[1]}», а не «${m[2]}».`,
    ],
    [
      /^Use either the definite article 'the' or the possessive\./,
      () => "Нельзя ставить вместе артикль the и притяжательное слово (your, my…).",
    ],
    [
      /^Use the base form of the verb with "did"\.$/,
      () => "После did нужна начальная форма глагола.",
    ],
    [
      /^Discourse markers at the beginning of a sentence should be followed by a comma\.$/,
      () => "После вводного слова в начале предложения нужна запятая.",
    ],
    [
      new RegExp(`^${q} has a missing space between words\\.$`),
      (m) => `Похоже, в «${m[1]}» пропущен пробел.`,
    ],
    [new RegExp(`^${q} is redundant\\.?$`), (m) => `Слово «${m[1]}» здесь лишнее.`],
    [
      new RegExp(`^Use ${q} \\(short for [^)]*\\) here, not the possessive ${q}\\.$`),
      (m) => `Здесь нужно «${m[1]}» (сокращение от it is / it has), а не притяжательное «${m[2]}».`,
    ],
    [
      new RegExp(`^Use the past participle ${q} instead of ${q}`),
      (m) => `После have/has нужна третья форма: «${m[1]}», а не «${m[2]}».`,
    ],
  ];
  for (const [re, ru] of rules) {
    const m = message.match(re);
    if (m) return ru(m);
  }
  return null;
}
