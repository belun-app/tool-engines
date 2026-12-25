/**
 * The formula fixtures of real pages (`fixtures/math/*.json`, each saved from one page of a
 * real document): their lines and bars as the converter's
 * words and bars, and the words of each listed formula. For the tests of `_pdf-math.ts` and
 * `_pdf-math-parse.ts`; nothing of the engine imports it.
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Bar, Glyph, InkBox, Word } from "./_pdf-page.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures/math");

/**
 * A glyph as saved: [c, x, y, w, size, face, flags, hostY, sw, id], and the size it was set at
 * (`setSize`) where the reader gave it its host's.
 */
type GlyphJson = [
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  number | null,
  number,
  number,
  number?,
];
type WordJson = [string, number, number, GlyphJson[]];

interface FixtureJson {
  source: string;
  about: string;
  faces: string[];
  lines: Array<{ y: number; size: number; words: WordJson[] }>;
  bars: Array<[Bar["kind"], number, number, number]>;
  /** [glyph id, top, bottom] of the glyphs whose ink the reader knows. */
  inks?: Array<[number, number, number]>;
  formulas: Array<{
    box: [number, number, number, number];
    about: string;
    linear: string | null;
    whole?: boolean;
  }>;
}

export interface MathFixtureFormula {
  box: [number, number, number, number];
  about: string;
  /** The expected linear text of its tree; null where the parser is to refuse it. */
  linear: string | null;
  /** A row of a display, parsed whole (`parseMath`'s `whole`). */
  whole?: boolean;
  /** Its words: those of the fixture's lines whose middle and baseline lie in the box, the equation number left out. */
  words: Word[];
}

export interface MathFixture {
  name: string;
  source: string;
  about: string;
  lines: Array<{ y: number; size: number; words: Word[] }>;
  bars: Bar[];
  /** The ink of glyphs by id (`PageContent.inks`). */
  inks: Map<number, InkBox>;
  formulas: MathFixtureFormula[];
}

/** An equation number: "(9)", "(1.4)", "(A11)" (`LABEL_RE`). */
const LABEL = /^\([0-9A-Za-z.\-′]{1,8}\)$/;

function glyphOf(g: GlyphJson, faces: readonly string[]): Glyph {
  const [c, x, y, w, size, face, flags, hostY, sw, id, setSize] = g;
  return {
    id,
    c,
    x,
    y,
    w,
    style: {
      font: faces[face],
      size,
      bold: (flags & 2) !== 0,
      italic: (flags & 1) !== 0,
      color: "000000",
      shade: "",
      underline: false,
      strike: false,
      vert: flags & 8 ? "superscript" : flags & 16 ? "subscript" : "",
      link: "",
    },
    mono: (flags & 4) !== 0,
    hidden: false,
    run: 0,
    adv: w,
    sw,
    ...(hostY === null ? {} : { hostY }),
    ...(setSize === undefined ? {} : { setSize }),
  };
}

function wordOf(w: WordJson, faces: readonly string[]): Word {
  const glyphs = w[3].map((g) => glyphOf(g, faces));
  return {
    glyphs,
    x0: Math.min(...glyphs.map((g) => g.x)),
    x1: Math.max(...glyphs.map((g) => g.x + g.w)),
    y: w[1],
    size: w[2],
    text: w[0],
  };
}

/** The fixture `name` (its file name without `.json`). */
export function mathFixture(name: string): MathFixture {
  const json = JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8")) as FixtureJson;
  const lines = json.lines.map((l) => ({
    y: l.y,
    size: l.size,
    words: l.words.map((w) => wordOf(w, json.faces)),
  }));
  const bars: Bar[] = json.bars.map(([kind, x0, x1, y]) => ({
    kind,
    box: { x0, x1, y0: y, y1: y },
  }));
  const all = lines.flatMap((l) => l.words);
  const formulas = json.formulas.map((f) => {
    const [x0, y0, x1, y1] = f.box;
    const words = all.filter((w) => {
      const x = (w.x0 + w.x1) / 2;
      return x >= x0 && x <= x1 && w.y >= y0 && w.y <= y1;
    });
    const last = words.reduce<Word | null>((a, w) => (!a || w.x1 > a.x1 ? w : a), null);
    return {
      ...f,
      words: last && LABEL.test(last.text) ? words.filter((w) => w !== last) : words,
    };
  });
  const inks = new Map((json.inks ?? []).map(([id, top, bottom]) => [id, { top, bottom }]));
  return { name, source: json.source, about: json.about, lines, bars, inks, formulas };
}

/** Every fixture, by file name. */
export function mathFixtures(): MathFixture[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => mathFixture(f.replace(/\.json$/, "")));
}
