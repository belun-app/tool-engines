import type { Face, FontSource } from "./_docx-layout.js";
/**
 * Which font a Word document's font becomes in the PDF.
 *
 * Order: a font embedded in the .docx or added by the user, then a built-in font. The built-in
 * families are subsets of Tinos, Arimo, Carlito and Cousine (SIL OFL), whose letters are exactly
 * as wide as those of Times New Roman, Arial, Calibri and Courier New, so lines break in the
 * same places. Other fonts get the closest family, stretched to the original's average width.
 *
 * The width and line-height figures were measured from the original font files: the advance
 * widths of a Russian sample text divided by those of the built-in family, and the line metrics
 * from the OS/2 and hhea tables.
 */
import type { DocxModel, EmbeddedFont, Inline, RunProps } from "./_docx-read.js";
import type { Block } from "./_docx-read.js";
import { type SfntFont, deobfuscateFont, parseFont } from "./_sfnt.js";

export type BuiltinFamily = "serif" | "sans" | "calib" | "mono";
export type BuiltinStyle = "r" | "b" | "i" | "bi";
/** File name of a built-in face without its extension, for example "serif-bi". */
export type BuiltinFace = `${BuiltinFamily}-${BuiltinStyle}`;

/** How close the font in the PDF is to the one in the document. */
export type FontMatch = "embedded" | "added" | "metric" | "similar" | "unknown";

/** The open fonts the built-in families are subsets of. */
export const BUILTIN_SOURCE: Record<BuiltinFamily, string> = {
  serif: "Tinos",
  sans: "Arimo",
  calib: "Carlito",
  mono: "Cousine",
};

/** Fonts whose letter widths the built-in family reproduces exactly. */
export const METRIC_FONTS: Array<{ name: string; use: BuiltinFamily; aliases: string[] }> = [
  {
    name: "Times New Roman",
    use: "serif",
    aliases: ["times", "timesnewromanpsmt", "times new roman cyr", "liberation serif", "tinos"],
  },
  {
    name: "Arial",
    use: "sans",
    aliases: ["helvetica", "helvetica neue", "arialmt", "arial cyr", "liberation sans", "arimo"],
  },
  {
    name: "Calibri",
    use: "calib",
    aliases: ["carlito", "calibri (body)", "calibri (основной текст)"],
  },
  {
    name: "Courier New",
    use: "mono",
    aliases: ["courier", "couriernewpsmt", "courier new cyr", "liberation mono", "cousine"],
  },
];

export interface SimilarFont {
  name: string;
  use: BuiltinFamily;
  /** Width of the original relative to the built-in family: regular and bold. */
  width: number;
  boldWidth: number;
  /** Ascent, descent, line gap of the original, in em. */
  line: [number, number, number];
}

const similar = (
  name: string,
  use: BuiltinFamily,
  width: number,
  boldWidth: number,
  line: [number, number, number],
): SimilarFont => ({ name, use, width, boldWidth, line });

export const SIMILAR_FONTS: SimilarFont[] = [
  similar("Cambria", "serif", 1.062, 1.068, [0.95, 0.222, 0]),
  similar("Georgia", "serif", 1.09, 1.189, [0.917, 0.219, 0]),
  similar("Palatino Linotype", "serif", 1.091, 1.107, [1.05, 0.299, 0]),
  similar("Constantia", "serif", 1.067, 1.086, [0.952, 0.269, 0]),
  similar("Sylfaen", "serif", 1.029, 1.029, [1.007, 0.31, 0]),
  similar("PT Serif", "serif", 1.098, 1.122, [1.039, 0.286, 0]),
  similar("Noto Serif", "serif", 1.183, 1.162, [1.069, 0.293, 0]),
  similar("EB Garamond", "serif", 0.931, 0.972, [1.007, 0.298, 0]),
  similar("Merriweather", "serif", 1.202, 1.167, [0.984, 0.273, 0]),
  similar("Playfair Display", "serif", 1.109, 1.087, [1.082, 0.251, 0]),
  similar("Verdana", "sans", 1.128, 1.166, [1.005, 0.21, 0]),
  similar("Tahoma", "sans", 0.996, 1.05, [1, 0.207, 0]),
  similar("Segoe UI", "sans", 0.984, 0.986, [1.079, 0.251, 0]),
  similar("Trebuchet MS", "sans", 1.001, 0.985, [0.939, 0.222, 0]),
  similar("Microsoft Sans Serif", "sans", 1.001, 1.001, [0.922, 0.21, 0]),
  similar("Franklin Gothic Medium", "sans", 0.944, 0.944, [0.917, 0.217, 0]),
  similar("Comic Sans MS", "sans", 1.042, 1.029, [1.102, 0.292, 0]),
  similar("Bahnschrift", "sans", 0.995, 0.995, [0.794, 0.206, 0.2]),
  similar("Roboto", "sans", 1.011, 0.953, [0.95, 0.25, 0]),
  similar("Open Sans", "sans", 1.046, 1.052, [1.069, 0.293, 0]),
  similar("Montserrat", "sans", 1.113, 1.092, [0.968, 0.251, 0]),
  similar("Noto Sans", "sans", 1.044, 1.033, [1.069, 0.293, 0]),
  similar("Inter", "sans", 1.06, 1.018, [0.969, 0.241, 0]),
  similar("Ubuntu", "sans", 1.01, 0.991, [0.932, 0.189, 0.028]),
  similar("Rubik", "sans", 1.034, 1.02, [0.935, 0.25, 0]),
  similar("Golos Text", "sans", 1.056, 1.006, [0.98, 0.22, 0]),
  similar("Calibri Light", "calib", 0.986, 0.986, [0.952, 0.269, 0]),
  similar("Segoe UI Light", "calib", 1.026, 1.026, [1.079, 0.251, 0]),
  similar("Candara", "calib", 1.022, 1.01, [0.952, 0.269, 0]),
  similar("Corbel", "calib", 1.014, 1.02, [0.952, 0.269, 0]),
  similar("PT Sans", "calib", 1.034, 1.018, [1.018, 0.276, 0]),
  similar("Source Sans 3", "calib", 1.031, 1.056, [1.024, 0.4, 0]),
  similar("Consolas", "mono", 0.916, 0.916, [0.92, 0.251, 0]),
  similar("Lucida Console", "mono", 1.004, 1.004, [0.789, 0.211, 0]),
  similar("PT Mono", "mono", 1, 1, [0.885, 0.235, 0]),
];

const normalized = new Map<string, string>();

/** Remembered, because it is asked once per character; emptied now and then, not to grow forever. */
function norm(s: string): string {
  let n = normalized.get(s);
  if (n === undefined) {
    n = s.trim().replace(/\s+/g, " ").toLowerCase();
    if (normalized.size > 2000) normalized.clear();
    normalized.set(s, n);
  }
  return n;
}

const METRIC_INDEX = new Map<string, BuiltinFamily>();
for (const f of METRIC_FONTS) {
  METRIC_INDEX.set(norm(f.name), f.use);
  for (const a of f.aliases) METRIC_INDEX.set(a, f.use);
}
const SIMILAR_INDEX = new Map(SIMILAR_FONTS.map((f) => [norm(f.name), f]));

export interface FontChoice {
  use: BuiltinFamily;
  match: FontMatch;
  width: number;
  boldWidth: number;
  line: [number, number, number] | null;
}

/** The built-in family that stands in for a font by name. */
export function chooseBuiltin(
  family: string,
  cls?: "serif" | "sans" | "mono" | "script" | "symbol",
): FontChoice {
  const key = norm(family);
  const metric = METRIC_INDEX.get(key);
  if (metric) return { use: metric, match: "metric", width: 1, boldWidth: 1, line: null };
  const sim = SIMILAR_INDEX.get(key);
  if (sim) {
    return {
      use: sim.use,
      match: "similar",
      width: sim.width,
      boldWidth: sim.boldWidth,
      line: sim.line,
    };
  }
  const use: BuiltinFamily =
    cls === "serif" || cls === "script"
      ? "serif"
      : cls === "mono"
        ? "mono"
        : cls === "sans"
          ? "sans"
          : /mono|console|code|typewriter/i.test(family)
            ? "mono"
            : /sans|grotesk|gothic|display/i.test(family)
              ? "sans"
              : /serif|roman|times|garamond|bodoni|baskerville|bookman|century|math/i.test(family)
                ? "serif"
                : "sans";
  return { use, match: "unknown", width: 1, boldWidth: 1, line: null };
}

export function builtinFace(use: BuiltinFamily, bold: boolean, italic: boolean): BuiltinFace {
  const style: BuiltinStyle = bold ? (italic ? "bi" : "b") : italic ? "i" : "r";
  return `${use}-${style}`;
}

/** A font file the user added or the .docx carries. */
export interface ExtraFont {
  family: string;
  bold: boolean;
  italic: boolean;
  font: SfntFont;
  source: "embedded" | "added";
}

/** Fonts embedded in the .docx ("Embed fonts in the file" in Word's options). */
export function embeddedFonts(doc: DocxModel): ExtraFont[] {
  const out: ExtraFont[] = [];
  for (const e of doc.fonts as EmbeddedFont[]) {
    const raw = doc.fontData.get(e.part);
    if (!raw) continue;
    const data = (e.key && deobfuscateFont(raw, e.key)) || raw;
    const font = parseFont(data) ?? parseFont(raw);
    if (font?.embeddable) {
      out.push({ family: e.family, bold: e.bold, italic: e.italic, font, source: "embedded" });
    }
  }
  return out;
}

/** Reads a .ttf, .otf or .ttc the user chose. Null when it cannot be embedded. */
export function readAddedFont(data: Uint8Array, name?: string): ExtraFont | null {
  const font = parseFont(data, name);
  if (!font || !font.embeddable || !font.family) return null;
  return { family: font.family, bold: font.bold, italic: font.italic, font, source: "added" };
}

/* ------------------------------------------------------------------ what a document uses */

export interface UsedFont {
  family: string;
  bold: boolean;
  italic: boolean;
}

function eachRun(blocks: Block[], visit: (rp: RunProps, text: string) => void): void {
  const inline = (i: Inline): void => {
    if (i.t === "text") visit(i.rp, i.text);
    else if (i.t === "field" || i.t === "note") visit(i.rp, "0123456789");
    else if (i.t === "float" || i.t === "box") eachRun(i.box.blocks ?? [], visit);
  };
  for (const b of blocks) {
    if (b.t === "p") {
      visit(b.mark, "");
      if (b.label) visit(b.label.rp, b.label.text);
      for (const i of b.inlines) inline(i);
    } else for (const r of b.rows) for (const c of r.cells) eachRun(c.blocks, visit);
  }
}

export function visitRuns(doc: DocxModel, visit: (rp: RunProps, text: string) => void): void {
  for (const s of doc.sections) {
    eachRun(s.blocks, visit);
    for (const set of [s.headers, s.footers]) {
      for (const blocks of Object.values(set)) eachRun(blocks ?? [], visit);
    }
  }
  for (const blocks of doc.notes.values()) eachRun(blocks, visit);
}

/** Every family and style the document's text needs, most used first. */
export function usedFonts(doc: DocxModel): UsedFont[] {
  const seen = new Map<string, UsedFont & { n: number }>();
  visitRuns(doc, (rp, text) => {
    const add = (family: string, n: number) => {
      const key = `${norm(family)}|${rp.bold}|${rp.italic}`;
      const hit = seen.get(key);
      if (hit) hit.n += n;
      else seen.set(key, { family, bold: rp.bold, italic: rp.italic, n });
    };
    let ascii = 0;
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x80) ascii++;
    if (ascii > 0) add(rp.ascii, ascii);
    if (text.length > ascii || text.length === 0) add(rp.other, text.length - ascii);
  });
  return [...seen.values()]
    .sort((a, b) => b.n - a.n)
    .map(({ family, bold, italic }) => ({ family, bold, italic }));
}

function findExtra(
  extras: ExtraFont[],
  family: string,
  bold: boolean,
  italic: boolean,
): ExtraFont | null {
  const key = norm(family);
  const same = extras.filter(
    (e) =>
      norm(e.family) === key || norm(e.font.family) === key || norm(e.font.postScriptName) === key,
  );
  if (same.length === 0) return null;
  const score = (e: ExtraFont) =>
    (e.bold === bold ? 2 : 0) + (e.italic === italic ? 1 : 0) + (e.source === "added" ? 0.5 : 0);
  return same.reduce((a, b) => (score(b) > score(a) ? b : a));
}

/** The built-in files this document needs, given the fonts it brings along. */
export function requiredBuiltins(doc: DocxModel, extras: ExtraFont[]): BuiltinFace[] {
  const out = new Set<BuiltinFace>();
  for (const u of usedFonts(doc)) {
    if (findExtra(extras, u.family, u.bold, u.italic)) continue;
    const c = chooseBuiltin(u.family, doc.fontClass.get(norm(u.family)));
    out.add(builtinFace(c.use, u.bold, u.italic));
  }
  // something always has to measure an empty line
  if (out.size === 0) out.add("serif-r");
  return [...out];
}

/** Built-in fonts tried, in this order, for a character the text's own font lacks. */
export const FALLBACK_FACES: BuiltinFace[] = ["sans-r", "serif-r"];

/** True when some character is in none of the loaded fonts, so the fallbacks are worth loading. */
export function needsFallbacks(doc: DocxModel, source: FontSource): boolean {
  let missing = false;
  visitRuns(doc, (rp, text) => {
    if (missing) return;
    for (const ch of text) {
      const cp = ch.codePointAt(0) as number;
      if (cp < 0x21 || cp === 0xa0 || cp === 0xad) continue;
      const face = source.face(cp < 0x80 ? rp.ascii : rp.other, rp.bold, rp.italic);
      if (!face || face.font.glyphOf(cp) === 0) {
        missing = true;
        return;
      }
    }
  });
  return missing;
}

export interface FontReportRow {
  /** Name in the document. */
  family: string;
  match: FontMatch;
  /** What the PDF holds instead, empty when it is the same font. */
  substitute: string;
  /** Share by which the substitute is stretched to the original's width, 1 = none. */
  width: number;
}

/** One line per font family of the document: what it becomes in the PDF. */
export function fontReport(doc: DocxModel, extras: ExtraFont[]): FontReportRow[] {
  const rows = new Map<string, FontReportRow>();
  const visible = new Set<string>();
  visitRuns(doc, (rp, text) => {
    if (!text.trim()) return;
    for (const ch of text)
      visible.add(norm((ch.codePointAt(0) as number) < 0x80 ? rp.ascii : rp.other));
  });
  for (const u of usedFonts(doc)) {
    const key = norm(u.family);
    if (rows.has(key) || !visible.has(key)) continue;
    const extra = findExtra(extras, u.family, u.bold, u.italic);
    if (extra) {
      rows.set(key, { family: u.family, match: extra.source, substitute: "", width: 1 });
      continue;
    }
    const c = chooseBuiltin(u.family, doc.fontClass.get(key));
    rows.set(key, {
      family: u.family,
      match: c.match,
      substitute: BUILTIN_SOURCE[c.use],
      width: c.width,
    });
  }
  return [...rows.values()];
}

/** Puts built-in and extra fonts behind the interface the layout asks for fonts through. */
export function fontSource(
  doc: DocxModel,
  builtins: Map<BuiltinFace, SfntFont>,
  extras: ExtraFont[],
  rasterWidth: FontSource["rasterWidth"],
): FontSource {
  /** By family, then bold and italic: this is asked for every character, so no string keys. */
  const cache = new Map<string, Array<Face | null | undefined>>();
  const builtin = (
    use: BuiltinFamily,
    bold: boolean,
    italic: boolean,
  ): [SfntFont, string] | null => {
    const id = builtinFace(use, bold, italic);
    const f = builtins.get(id);
    if (f) return [f, id];
    const plain = builtins.get(`${use}-r`);
    return plain ? [plain, `${use}-r`] : null;
  };
  const build = (family: string, bold: boolean, italic: boolean): Face | null => {
    const extra = findExtra(extras, family, bold, italic);
    if (extra) {
      const { font } = extra;
      return {
        id: `x:${font.postScriptName}:${extras.indexOf(extra)}:${bold}:${italic}`,
        font,
        scale: 1,
        ascent: font.ascent,
        descent: font.descent,
        gap: font.lineGap,
        fakeBold: bold && !extra.bold && !font.bold,
        fakeItalic: italic && !extra.italic && !font.italic,
      };
    }
    const c = chooseBuiltin(family, doc.fontClass.get(norm(family)));
    const hit = builtin(c.use, bold, italic);
    if (!hit) return null;
    const [font, id] = hit;
    const scale = bold ? c.boldWidth : c.width;
    return {
      id: `${id}:${scale}:${c.line?.join(",") ?? ""}`,
      font,
      scale,
      ascent: c.line?.[0] ?? font.ascent,
      descent: c.line?.[1] ?? font.descent,
      gap: c.line?.[2] ?? font.lineGap,
      fakeBold: false,
      fakeItalic: false,
    };
  };
  const plainFace = (id: BuiltinFace, font: SfntFont): Face => ({
    id: `${id}:1:`,
    font,
    scale: 1,
    ascent: font.ascent,
    descent: font.descent,
    gap: font.lineGap,
    fakeBold: false,
    fakeItalic: false,
  });
  return {
    face(family, bold, italic) {
      let styles = cache.get(family);
      if (!styles) {
        styles = [];
        cache.set(family, styles);
      }
      const at = (bold ? 1 : 0) + (italic ? 2 : 0);
      let f = styles[at];
      if (f === undefined) {
        f = build(family, bold, italic);
        styles[at] = f;
      }
      return f;
    },
    fallbacks(bold, italic) {
      const out: Face[] = [];
      for (const use of ["sans", "serif"] as const) {
        const id = builtinFace(use, bold, italic);
        const f = builtins.get(id) ?? builtins.get(`${use}-r`);
        if (f) out.push(plainFace(builtins.has(id) ? id : `${use}-r`, f));
      }
      return out;
    },
    rasterWidth,
  };
}
