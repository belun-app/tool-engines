/**
 * A speech script with everything that is not simply words: stage directions, cues with a
 * length of their own, speaker labels, subtitle time codes, headings and figures. The script
 * is read into tokens that keep their place in the original text, and the time of the whole,
 * of every section and of every minute is taken from the same tokens.
 */
import { type SpokenToken, speakToken, syllablesOf } from "./_spoken-english.js";
import { RU_LOOKAHEAD, russianSyllables, speakRussian } from "./_spoken-russian.js";

export interface ScriptOptions {
  /** Leave out [bracketed] directions and cues such as (pause). Default true. */
  skipBrackets?: boolean;
  /** Leave out everything in (parentheses). Default false: asides are usually read. */
  skipParentheses?: boolean;
  /** Leave out "ANNA:" and "Speaker 1:" at the start of a line. Default true. */
  skipSpeakers?: boolean;
  /** Count "$48.6 million" as the six words it is when said. Default true. */
  sayNumbers?: boolean;
  /** Language the figures are read in. Cues and labels are known in both. Default "en". */
  lang?: "en" | "ru";
}

export type SkipKind = "direction" | "parentheses" | "speaker" | "timecode" | "heading";
export type CueKind = "pause" | "slide" | "reaction";

export interface SkippedRange {
  kind: SkipKind;
  start: number;
  end: number;
}

export interface Cue {
  kind: CueKind;
  at: number;
  raw: string;
  /** Seconds written in the cue itself, "[pause 3s]"; otherwise the default applies. */
  seconds?: number;
}

export interface ScriptToken {
  start: number;
  end: number;
  raw: string;
  /** Words said for this token; 0 for a lone dash or an emoji. */
  words: number;
  syllables: number;
  /** How it is said, when that differs from how it is written. */
  said?: string;
}

export interface ScriptSpeaker {
  name: string;
  words: number;
}

export interface ParsedScript {
  text: string;
  tokens: ScriptToken[];
  cues: Cue[];
  skipped: SkippedRange[];
  /** Words the usual way: pieces between spaces, in the part that is read aloud. */
  writtenWords: number;
  /** Words as said: what the time is worked out from. */
  words: number;
  syllables: number;
  /** Words left out of the count, by reason. */
  skippedWords: Record<SkipKind, number>;
  speakers: ScriptSpeaker[];
  /** Section titles found as "# Heading" lines, by position. */
  headings: { at: number; title: string }[];
  /** Run time of a pasted .srt or .vtt, from its own time codes. */
  subtitleSeconds?: number;
}

export interface TimingOptions {
  wpm: number;
  /** Seconds for a [pause] without a length of its own. */
  pauseSeconds?: number;
  /** Seconds for a [slide] or [click]. */
  slideSeconds?: number;
  /** Slides not marked in the script. */
  slides?: number;
  /** Spare time on top of everything, percent. */
  bufferPercent?: number;
}

export interface ScriptTiming {
  speechSeconds: number;
  pauseSeconds: number;
  slideSeconds: number;
  bufferSeconds: number;
  totalSeconds: number;
}

export interface ScriptSection {
  title: string;
  words: number;
  /** Whole seconds from the start of the script. */
  start: number;
  seconds: number;
}

export const DEFAULT_PAUSE_SECONDS = 2;
export const DEFAULT_SLIDE_SECONDS = 5;
/** "[beat]" is the shortest written pause. */
const BEAT_SECONDS = 1;

const hasSound = (s: string) => /[\p{L}\p{Nd}]/u.test(s);

/** Words between spaces, with the pieces that have no letter or digit left out. */
export const writtenWordCount = (text: string): number => text.split(/\s+/).filter(hasSound).length;

const CUE_UNIT = "m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?|мин(?:ут[аы]?)?|сек(?:унд[аы]?)?|с";
const CUE_SECONDS = /* @__PURE__ */ new RegExp(
  `(\\d+(?:[.,]\\d+)?)\\s*(${CUE_UNIT})?(?![\\p{L}\\p{Nd}])`,
  "iu",
);
/** A cue that is nothing but a length: "[10 sec]", «[10 с]». */
const ONLY_SECONDS = /* @__PURE__ */ new RegExp(`^\\d+(?:[.,]\\d+)?\\s*(${CUE_UNIT})\\.?$`, "iu");
/** "slide 3" is the number of the slide, "slide 3s" is a time. */
const TIMED =
  /\d\s*(?:(?:s|secs?|seconds?|mins?|minutes?)\b|(?:с|сек|секунд[аы]?|мин|минут[аы]?)(?![а-яё]))/;

const SLIDE =
  /^(?:next |new |change )?slide\b|^click\b|^advance\b|\bnext slide\b|^(?:следующий |новый |смена )?слайда?(?![а-яё])|следующий слайд(?![а-яё])|^(?:клик|щелчок)(?![а-яё])/;
const REACTION =
  /\bapplause\b|\blaugh(?:s|ter)?\b|\bcheer|аплодисмент|оваци|смех(?![а-яё])|смеются/;
const PAUSE =
  /^(?:long |short )?(?:pause|silence|beat|breath|breathe|wait|hold|sip)\b|^(?:(?:долгая|длинная|короткая|небольшая) )?(?:пауза|тишина|молчание|вдох|выдох|глоток|ждать)(?![а-яё])/;

/** Seconds written inside a cue: "3s", "2.5 sec", "10 seconds", "1 min", «3 с», «2 мин». */
function cueSeconds(inner: string): number | undefined {
  const m = inner.match(CUE_SECONDS);
  if (!m) return undefined;
  const value = Number(m[1].replace(",", "."));
  if (!Number.isFinite(value)) return undefined;
  const seconds = /^[mм]/i.test(m[2] ?? "") ? value * 60 : value;
  return Math.min(seconds, 3600);
}

/** What a bracketed note asks for, or null when it is an ordinary direction. */
export function readCue(inner: string): Omit<Cue, "at" | "raw"> | null {
  const t = inner.trim().toLowerCase();
  if (SLIDE.test(t)) return { kind: "slide", seconds: TIMED.test(t) ? cueSeconds(t) : undefined };
  if (REACTION.test(t)) return { kind: "reaction", seconds: cueSeconds(t) };
  if (PAUSE.test(t)) {
    const given = cueSeconds(t);
    return { kind: "pause", seconds: given ?? (/\bbeat\b/.test(t) ? BEAT_SECONDS : undefined) };
  }
  if (ONLY_SECONDS.test(t)) return { kind: "pause", seconds: cueSeconds(t) };
  return null;
}

const ROLE =
  /^(speaker|host|guest|interviewer|interviewee|moderator|narrator|voice ?over|vo|presenter|audience|q|a|mc|emcee|спикер|ведущий|ведущая|гость|гостья|интервьюер|модератор|диктор|рассказчик|докладчик|голос за кадром)( \d+)?$/i;

/** "00:01:02,500" or "01:02.500" in seconds. */
function codeSeconds(code: string): number {
  return code
    .replace(",", ".")
    .split(":")
    .reduce((sum, part) => sum * 60 + Number(part), 0);
}

const CUE_LINE =
  /^\s*((?:\d+:)?\d{1,2}:\d\d[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d\d[.,]\d{1,3}).*$/;

interface Line {
  start: number;
  text: string;
}

function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    out.push({ start: at, text: line.replace(/\r$/, "") });
    at += line.length + 1;
  }
  return out;
}

interface LabelMatch {
  name: string;
  length: number;
}

/** A speaker label at the start of a line, before any check that it really is one. */
function labelOf(line: string): LabelMatch | null {
  const m = line.match(
    /^\s*(?:\*\*)?([A-Z\p{Lu}][\p{L}\p{N}.'’ -]{0,29}?)(?:\s*\([^)]{1,20}\))?\s*:(?:\*\*)?(?=\s|$)/u,
  );
  if (!m || m[1].split(/\s+/).length > 3) return null;
  return { name: m[1].trim(), length: m[0].length };
}

export function parseScript(text: string, options: ScriptOptions = {}): ParsedScript {
  const skipBrackets = options.skipBrackets !== false;
  const skipSpeakers = options.skipSpeakers !== false;
  const sayNumbers = options.sayNumbers !== false;
  const skipParentheses = options.skipParentheses === true;
  const ru = options.lang === "ru";

  const skipped: SkippedRange[] = [];
  const cues: Cue[] = [];
  const headings: { at: number; title: string }[] = [];
  const lines = linesOf(text);

  // --- subtitles -----------------------------------------------------------------------
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  lines.forEach((line, i) => {
    const m = line.text.match(CUE_LINE);
    if (!m) return;
    first = Math.min(first, codeSeconds(m[1]));
    last = Math.max(last, codeSeconds(m[2]));
    skipped.push({ kind: "timecode", start: line.start, end: line.start + line.text.length });
    const before = lines[i - 1];
    if (before && /^\s*\d+\s*$/.test(before.text)) {
      skipped.push({
        kind: "timecode",
        start: before.start,
        end: before.start + before.text.length,
      });
    }
  });
  const isSubtitle = last > first;
  if (isSubtitle && /^﻿?WEBVTT/.test(lines[0]?.text ?? "")) {
    skipped.push({ kind: "timecode", start: 0, end: lines[0].text.length });
  }
  if (isSubtitle) {
    for (const m of text.matchAll(/<\/?[a-z][^>\n]{0,40}>|\{\\[^}\n]{0,20}\}/gi)) {
      skipped.push({ kind: "timecode", start: m.index, end: m.index + m[0].length });
    }
  }

  // --- headings and rules --------------------------------------------------------------
  for (const line of lines) {
    const m = line.text.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (m) {
      headings.push({ at: line.start, title: m[1] });
      skipped.push({ kind: "heading", start: line.start, end: line.start + line.text.length });
    }
  }

  // --- directions and cues -------------------------------------------------------------
  if (skipBrackets) {
    for (const m of text.matchAll(/\[([^[\]\n]{1,300})\]|\{([^{}\n]{1,300})\}/g)) {
      const inner = m[1] ?? m[2];
      skipped.push({ kind: "direction", start: m.index, end: m.index + m[0].length });
      const cue = readCue(inner);
      if (cue) cues.push({ ...cue, at: m.index, raw: m[0] });
    }
  }
  for (const m of text.matchAll(/\(([^()\n]{1,300})\)/g)) {
    const cue = skipBrackets ? readCue(m[1]) : null;
    if (cue) {
      cues.push({ ...cue, at: m.index, raw: m[0] });
      skipped.push({ kind: "direction", start: m.index, end: m.index + m[0].length });
    } else if (skipParentheses) {
      skipped.push({ kind: "parentheses", start: m.index, end: m.index + m[0].length });
    }
  }

  // --- speaker labels ------------------------------------------------------------------
  const labels: { at: number; name: string }[] = [];
  if (skipSpeakers) {
    const found = lines.map((line) => ({ line, label: labelOf(line.text) }));
    const times = new Map<string, number>();
    for (const { label } of found) {
      if (label) times.set(label.name, (times.get(label.name) ?? 0) + 1);
    }
    for (const { line, label } of found) {
      if (!label) continue;
      const { name } = label;
      const caps = name.length > 1 && name === name.toUpperCase() && /\p{Lu}{2}/u.test(name);
      // "Note: …" once is a sentence; "Anna: …" twice is a dialogue.
      if (!caps && !ROLE.test(name) && (times.get(name) ?? 0) < 2) continue;
      labels.push({ at: line.start, name });
      skipped.push({ kind: "speaker", start: line.start, end: line.start + label.length });
    }
  }

  // --- tokens --------------------------------------------------------------------------
  const masked = [...maskRanges(text, skipped)].join("");
  const tokens: ScriptToken[] = [];
  const known = new Map<string, number>();
  const syllables1 = (word: string): number => {
    let n = known.get(word);
    if (n === undefined) {
      n = ru && /[а-яё]/i.test(word) ? russianSyllables(word) : syllablesOf(word);
      known.set(word, n);
    }
    return n;
  };
  const matches = [...masked.matchAll(/\S+/g)];
  const say = (i: number): SpokenToken => {
    const raw = matches[i][0];
    if (!ru) return speakToken(raw, matches[i + 1]?.[0] ?? "");
    const next: string[] = [];
    // A number does not go on over a line break or past something that is left out.
    for (let k = i + 1; k < matches.length && k <= i + RU_LOOKAHEAD; k++) {
      const from = matches[k - 1].index + matches[k - 1][0].length;
      if (!/^[^\S\n]+$/.test(text.slice(from, matches[k].index))) break;
      next.push(matches[k][0]);
    }
    return speakRussian(raw, next);
  };
  let writtenWords = 0;
  let words = 0;
  let syllables = 0;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const raw = m[0];
    if (hasSound(raw)) writtenWords++;
    const spoken = sayNumbers
      ? say(i)
      : { words: hasSound(raw) ? [raw] : [], changed: false, consumed: 0 };
    let end = m.index + raw.length;
    for (let k = 0; k < spoken.consumed && i + 1 < matches.length; k++) {
      i++;
      if (hasSound(matches[i][0])) writtenWords++;
      end = matches[i].index + matches[i][0].length;
    }
    const syll = spoken.words.reduce((sum, w) => sum + syllables1(w), 0);
    words += spoken.words.length;
    syllables += syll;
    tokens.push({
      start: m.index,
      end,
      raw: text.slice(m.index, end),
      words: spoken.words.length,
      syllables: syll,
      ...(spoken.changed ? { said: spoken.words.join(" ") } : {}),
    });
  }

  // --- what was left out ---------------------------------------------------------------
  const skippedWords: Record<SkipKind, number> = {
    direction: 0,
    parentheses: 0,
    speaker: 0,
    timecode: 0,
    heading: 0,
  };
  for (const range of skipped) {
    skippedWords[range.kind] += writtenWordCount(text.slice(range.start, range.end));
  }

  // --- speakers ------------------------------------------------------------------------
  const speakers: ScriptSpeaker[] = [];
  if (labels.length > 0) {
    const byName = new Map<string, number>();
    let k = 0;
    for (const token of tokens) {
      while (k < labels.length && labels[k].at <= token.start) k++;
      const name = k > 0 ? labels[k - 1].name : "";
      byName.set(name, (byName.get(name) ?? 0) + token.words);
    }
    for (const [name, count] of byName) if (name || count) speakers.push({ name, words: count });
  }

  cues.sort((a, b) => a.at - b.at);
  return {
    text,
    tokens,
    cues,
    skipped,
    writtenWords,
    words,
    syllables,
    skippedWords,
    speakers,
    headings,
    ...(isSubtitle ? { subtitleSeconds: last - first } : {}),
  };
}

/** The text with every skipped range turned into spaces; offsets stay the same. */
function* maskRanges(text: string, ranges: SkippedRange[]): Generator<string> {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  let at = 0;
  for (const range of sorted) {
    if (range.end <= at) continue;
    const start = Math.max(range.start, at);
    yield text.slice(at, start);
    yield text.slice(start, range.end).replace(/[^\n]/g, " ");
    at = range.end;
  }
  yield text.slice(at);
}

const positive = (n: number | undefined, fallback: number) =>
  n !== undefined && Number.isFinite(n) && n >= 0 ? n : fallback;

/** Seconds one cue takes with these settings. */
export function cueTime(cue: Cue, options: Omit<TimingOptions, "wpm">): number {
  if (cue.seconds !== undefined) return cue.seconds;
  if (cue.kind === "slide") return positive(options.slideSeconds, DEFAULT_SLIDE_SECONDS);
  return positive(options.pauseSeconds, DEFAULT_PAUSE_SECONDS);
}

/** Time of `words` words plus cues, slides and spare time. */
export function scriptTiming(
  words: number,
  cues: readonly Cue[],
  options: TimingOptions,
): ScriptTiming {
  const speechSeconds = words > 0 ? (words / options.wpm) * 60 : 0;
  let pause = 0;
  let slide = positive(options.slides, 0) * positive(options.slideSeconds, DEFAULT_SLIDE_SECONDS);
  for (const cue of cues) {
    if (cue.kind === "slide") slide += cueTime(cue, options);
    else pause += cueTime(cue, options);
  }
  const base = speechSeconds + pause + slide;
  const buffer = (base * Math.min(positive(options.bufferPercent, 0), 100)) / 100;
  return {
    speechSeconds,
    pauseSeconds: pause,
    slideSeconds: slide,
    bufferSeconds: buffer,
    totalSeconds: base + buffer,
  };
}

/** Words that fit `targetSeconds` once slides and spare time are taken out. */
export function wordsForTarget(targetSeconds: number, options: TimingOptions): number {
  const buffer = 1 + Math.min(positive(options.bufferPercent, 0), 100) / 100;
  const slides =
    positive(options.slides, 0) * positive(options.slideSeconds, DEFAULT_SLIDE_SECONDS);
  const speech = targetSeconds / buffer - slides;
  return speech > 0 ? Math.round((speech / 60) * options.wpm) : 0;
}

interface Event {
  at: number;
  seconds: number;
  words: number;
}

/**
 * Every token and cue with the seconds it takes, in order, so that the last one ends at the
 * total. Slides that are not marked in the text and the spare time are spread evenly.
 */
function timeline(script: ParsedScript, options: TimingOptions): Event[] {
  const events: Event[] = [
    ...script.tokens.map((t) => ({
      at: t.start,
      seconds: (t.words / options.wpm) * 60,
      words: t.words,
    })),
    ...script.cues.map((c) => ({ at: c.at, seconds: cueTime(c, options), words: 0 })),
  ].sort((a, b) => a.at - b.at);
  const own = events.reduce((sum, e) => sum + e.seconds, 0);
  const total = scriptTiming(script.words, script.cues, options).totalSeconds;
  const scale = own > 0 ? total / own : 1;
  return events.map((e) => ({ ...e, seconds: e.seconds * scale }));
}

/** Start of each section: "# headings" when there are any, else paragraphs, else lines. */
function sectionStarts(script: ParsedScript): { at: number; title?: string }[] {
  const { text, headings } = script;
  if (headings.length > 0) {
    const starts: { at: number; title?: string }[] = headings.map((h) => ({ ...h }));
    if (/\S/.test(text.slice(0, headings[0].at))) starts.unshift({ at: 0 });
    return starts;
  }
  const at: { at: number }[] = [{ at: 0 }];
  const gap = /\n[^\S\n]*\n\s*(?=\S)/.test(text) ? /\n[^\S\n]*\n\s*/g : /\n\s*/g;
  for (const m of text.matchAll(gap)) at.push({ at: m.index + m[0].length });
  return at;
}

/** First words of a stretch of tokens, as a title for a section without one. */
function openingWords(tokens: ScriptToken[]): string {
  const first = tokens.slice(0, 7).map((t) => t.raw);
  const line = first.join(" ");
  return tokens.length > 7 ? `${line.replace(/[,;:.]$/, "")}…` : line;
}

export function scriptSections(script: ParsedScript, options: TimingOptions): ScriptSection[] {
  const starts = sectionStarts(script);
  const events = timeline(script, options);
  const out: ScriptSection[] = [];
  let clock = 0;
  let e = 0;
  let k = 0;
  for (let i = 0; i < starts.length; i++) {
    const end = starts[i + 1]?.at ?? Number.POSITIVE_INFINITY;
    let seconds = 0;
    let words = 0;
    while (e < events.length && events[e].at < end) {
      seconds += events[e].seconds;
      words += events[e].words;
      e++;
    }
    const from = k;
    while (k < script.tokens.length && script.tokens[k].start < end) k++;
    if (words > 0 || seconds > 0) {
      const title = starts[i].title ?? openingWords(script.tokens.slice(from, k));
      out.push({ title: title || "…", words, start: clock, seconds });
      clock += seconds;
    }
  }
  return out;
}

export interface MinuteMark {
  /** Seconds from the start. */
  at: number;
  /** Offset in the original text. */
  index: number;
}

/** Where in the text each multiple of `everySeconds` falls. */
export function minuteMarks(
  script: ParsedScript,
  options: TimingOptions,
  everySeconds: number,
): MinuteMark[] {
  if (!(everySeconds > 0)) return [];
  const marks: MinuteMark[] = [];
  let clock = 0;
  let next = everySeconds;
  for (const event of timeline(script, options)) {
    // The word being said when the minute turns.
    while (clock + event.seconds > next + 1e-9) {
      marks.push({ at: next, index: event.at });
      next += everySeconds;
    }
    clock += event.seconds;
  }
  return marks;
}

/** "m:ss" or "h:mm:ss". */
export function clockOf(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** The script with a time mark in front of the word each minute falls on. */
export function markedScript(
  script: ParsedScript,
  options: TimingOptions,
  everySeconds: number,
): string {
  let out = "";
  let at = 0;
  for (const mark of minuteMarks(script, options, everySeconds)) {
    out += `${script.text.slice(at, mark.index)}⟨${clockOf(mark.at)}⟩ `;
    at = mark.index;
  }
  return out + script.text.slice(at);
}

export interface RehearsalLine {
  /** What is on the screen: the words of one sentence and the cues inside it. */
  text: string;
  /** True for a line that is only a cue, such as [pause 3s]. */
  cue: boolean;
  start: number;
  seconds: number;
  /** First line of a paragraph. */
  opens: boolean;
}

const SENTENCE_END = /[.!?…]["”’'»)\]]*$/;

/** The script as sentences and cues with the moment each one starts, for reading along. */
export function rehearsalLines(script: ParsedScript, options: TimingOptions): RehearsalLine[] {
  const lines: RehearsalLine[] = [];
  const breaks = [...script.text.matchAll(/\n\s*/g)].map((m) => m.index);
  let clock = 0;
  let b = 0;
  let open = true;
  let current: RehearsalLine | null = null;
  let k = 0;
  for (const event of timeline(script, options)) {
    while (b < breaks.length && breaks[b] < event.at) {
      b++;
      open = true;
      current = null;
    }
    const token = script.tokens[k];
    if (token && token.start === event.at) {
      k++;
      if (!current) {
        current = { text: "", cue: false, start: clock, seconds: 0, opens: open };
        lines.push(current);
        open = false;
      }
      current.text += (current.text ? " " : "") + token.raw;
      current.seconds += event.seconds;
      if (SENTENCE_END.test(token.raw)) current = null;
    } else {
      const raw = script.cues.find((c) => c.at === event.at)?.raw ?? "";
      lines.push({ text: raw, cue: true, start: clock, seconds: event.seconds, opens: open });
      open = false;
      current = null;
    }
    clock += event.seconds;
  }
  return lines;
}

/** Sentence ends and shorter breaks: where a synthetic voice stops. */
export function scriptBreaks(script: ParsedScript): { sentence: number; phrase: number } {
  let sentence = 0;
  let phrase = 0;
  for (const token of script.tokens) {
    if (token.words > 0 && SENTENCE_END.test(token.raw)) sentence++;
    else if (token.words === 0 || /[,;:)]["”’')\]]*$/.test(token.raw) || /[—–]/.test(token.raw)) {
      phrase++;
    }
  }
  return { sentence, phrase };
}

export interface LimitCheck {
  /** Positive: over the limit. */
  overSeconds: number;
  /** Words to take out (positive) or words still free (negative) at the same pace. */
  words: number;
  /** Pace at which the script fits exactly; null when the cues alone do not fit. */
  wpmNeeded: number | null;
}

/** How far a script is from a time limit, and what would close the gap. */
export function checkLimit(
  words: number,
  cues: readonly Cue[],
  options: TimingOptions,
  limitSeconds: number,
): LimitCheck {
  const timing = scriptTiming(words, cues, options);
  const buffer = 1 + Math.min(positive(options.bufferPercent, 0), 100) / 100;
  const room = limitSeconds / buffer - timing.pauseSeconds - timing.slideSeconds;
  const fit = Math.max(0, Math.floor((room / 60) * options.wpm + 1e-9));
  return {
    overSeconds: timing.totalSeconds - limitSeconds,
    words: words - fit,
    wpmNeeded: room > 0 && words > 0 ? Math.ceil(words / (room / 60) - 1e-9) : null,
  };
}

/** A typed length: "5", "5:30", "1:02:03", "90s", "7.5 min", «90 с». Seconds, or NaN. */
export function parseLength(raw: string): number {
  const t = raw.trim().toLowerCase().replace(",", ".");
  if (!t) return Number.NaN;
  let m = t.match(/^(?:(\d+):)?(\d+):(\d{1,2})$/);
  if (m) return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  m = t.match(
    /^(\d*\.?\d+)\s*(h|hr|hours?|m|min|mins|minutes?|s|sec|secs|seconds?|ч|час|часа|часов|м|мин|минут[аы]?|с|сек|секунд[аы]?)?\.?$/,
  );
  if (!m) return Number.NaN;
  const value = Number(m[1]);
  const unit = m[2] ?? "m";
  if (/^[hч]/.test(unit)) return Math.round(value * 3600);
  return Math.round(/^[sс]/.test(unit) ? value : value * 60);
}
