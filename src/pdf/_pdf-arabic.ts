/**
 * Arabic text as letters, not as the shapes a page draws. A PDF made by a producer that shapes
 * Arabic itself (Adobe Designer, older PDF libraries) maps each glyph to its presentation form:
 * "ﺍﻟﺻﺣﯾﺔ" (U+FE8D…) for "الصحية". Such text looks right but no search finds it, and Word does not
 * shape it again. Each presentation form becomes the letters it shows (the compatibility mapping
 * of Unicode, NFKC, applied to those two blocks only): a lam-alef ligature "ﻻ" becomes lam then
 * alef, "لا", in reading order, as every ligature of the blocks maps in reading order. A vowel
 * sign's form becomes the sign alone, without the space or tatweel NFKC sets before it. The
 * ligatures of whole words and phrases (U+FDF0–U+FDFC: "ﷲ", "ﷺ", the rial sign) stay as drawn:
 * NFKC spells them out as several words.
 *
 * Fonts made for Persian and Urdu as well as Arabic draw the joining forms of yeh and heh with one
 * glyph each, which a producer may name by the Persian or Urdu letter: Farsi yeh's initial and
 * medial forms (U+FBFE, U+FBFF) are yeh's, with its two dots, and heh doachashmee (U+06BE, its
 * forms U+FBAA–U+FBAD) is heh in such a font ("ھذا" for "هذا"). Which letter they are is decided
 * once for the document, as its other letters are named (`readsAsArabic`): until then, and when
 * nothing decides, they are read as named.
 */

import type { Glyph, PageContent } from "./_pdf-page.js";

/** Arabic Presentation Forms-A and -B. */
const FORMS = /[\uFB50-\uFDFF\uFE70-\uFEFF]/u;

/** Ligatures of words and phrases, kept as drawn. */
const WORDS = /[\uFDF0-\uFDFC]/u;

/** Letters and forms of the Arabic script: a glyph without one has nothing to fold or count. */
const SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/u;

/** Forms and the letter one glyph draws for the Arabic letter and the Persian or Urdu one. */
const SHARED = /[\u06BE\uFBAA-\uFBAD\uFBFE\uFBFF]/u;

/** The shared letters as read until the document decides, and as Arabic letters. */
const AS_ARABIC: Record<string, string> = { "\u06CC": "\u064A", "\u06BE": "\u0647" };
const PROVISIONAL = /[\u06CC\u06BE]/gu;

/** Letters Arabic writes and Persian and Urdu do not: teh marbuta, kaf, alef maksura, yeh. */
const ARABIC_ONLY = /[\u0629\u0643\u0649\u064A]/u;

/**
 * Letters Arabic does not write, in any form: those of Persian, Urdu, Kurdish, Pashto, Sindhi and
 * other languages written in Arabic letters (U+0672–U+06D5, U+06EE–U+06FF with the extended
 * digits, U+0750–U+077F), Farsi yeh and keheh among them; not the letters some Arabic writes
 * (dotless feh, Maghrebi feh and qaf, veh) nor heh doachashmee.
 */
const OTHER_ONLY =
  /[\u0672-\u06A0\u06A3\u06A5\u06A6\u06A9-\u06BD\u06BF-\u06D5\u06EE-\u06FF\u0750-\u077F]/u;

/** What a page's Arabic letters leave to the document (`readsAsArabic`, `foldSharedForms`). */
export interface ArabicLetters {
  /** Ids of the glyphs of a shared letter (`SHARED`), read as the Persian or Urdu letter. */
  shared: number[];
  /** Letters only Arabic writes, as the page names them. */
  arabic: number;
  /** Letters Arabic does not write, as the page names them. */
  other: number;
}

/**
 * The letters a presentation form stands for. A vowel sign's isolated form maps to a space and
 * the sign (U+FE70 "ً" is U+0020 U+064B), its medial form to a tatweel and the sign: neither is
 * part of the text, so the sign stays a mark on the letter it is drawn over.
 */
function letters(ch: string): string {
  if (WORDS.test(ch)) return ch;
  return ch.normalize("NFKC").replace(/^[ \u0640]+/u, "");
}

/**
 * Folds the presentation forms of the page's glyphs into letters, in place, and counts the
 * letters that decide how the shared ones read. Null for a page with no Arabic letter to count.
 */
export function foldPresentationForms(glyphs: readonly Glyph[]): ArabicLetters | null {
  const out: ArabicLetters = { shared: [], arabic: 0, other: 0 };
  // Turned text is read from copies of the glyphs: each glyph counts once.
  const counted = new Set<number>();
  for (const g of glyphs) {
    if (!SCRIPT.test(g.c)) continue;
    let text = "";
    let shared = false;
    for (const ch of g.c) {
      const read = FORMS.test(ch) ? letters(ch) : ch;
      text += read;
      if (SHARED.test(ch)) shared = true;
      else if (!counted.has(g.id))
        for (const c of read) {
          if (ARABIC_ONLY.test(c)) out.arabic++;
          else if (OTHER_ONLY.test(c)) out.other++;
        }
    }
    if (text !== g.c) g.c = text || g.c;
    if (shared && !counted.has(g.id)) out.shared.push(g.id);
    counted.add(g.id);
  }
  return out.shared.length || out.arabic || out.other ? out : null;
}

/**
 * Whether the shared letters of the document are Arabic: its letters only Arabic writes
 * outnumber those Arabic does not write. A name in Persian letters in Arabic text does not turn
 * the text Persian, nor an Arabic quotation a Persian text Arabic; with no such letter at all
 * nothing decides and the letters stay as named.
 */
export function readsAsArabic(pages: ReadonlyArray<Pick<PageContent, "arabicLetters">>): boolean {
  let arabic = 0;
  let other = 0;
  for (const p of pages) {
    arabic += p.arabicLetters?.arabic ?? 0;
    other += p.arabicLetters?.other ?? 0;
  }
  return arabic > other;
}

const toArabic = (s: string) => s.replace(PROVISIONAL, (c) => AS_ARABIC[c] ?? c);
const provisional = (s: string) => s.match(PROVISIONAL)?.length ?? 0;

/** Reads the shared letters of a page as the Arabic letters, in its glyphs and its words. */
export function foldSharedForms(
  page: Pick<PageContent, "arabicLetters" | "glyphs" | "rows" | "turned">,
): void {
  const ids = new Set(page.arabicLetters?.shared ?? []);
  if (ids.size === 0) return;
  const words = [...page.rows, ...page.turned]
    .flatMap((r) => r.words)
    .filter((w) => w.glyphs.some((g) => ids.has(g.id)))
    .map((w) => ({
      w,
      before: w.glyphs.map((g) => g.c).join(""),
      shared: w.glyphs.reduce((n, g) => n + (ids.has(g.id) ? provisional(g.c) : 0), 0),
    }));
  for (const g of page.glyphs) if (ids.has(g.id)) g.c = toArabic(g.c);
  for (const { w } of words) for (const g of w.glyphs) if (ids.has(g.id)) g.c = toArabic(g.c);
  for (const { w, before, shared } of words) {
    // A word's text is its glyphs' in reading order, or with brackets turned round: every
    // shared letter in it is one of its glyphs', unless the word also holds the letter itself.
    if (w.text === before) w.text = w.glyphs.map((g) => g.c).join("");
    else if (provisional(w.text) === shared) w.text = toArabic(w.text);
  }
}
