import { describe, expect, it } from "vitest";
import { foldPresentationForms, foldSharedForms, readsAsArabic } from "./_pdf-arabic.js";
import type { Glyph, PageContent, Word } from "./_pdf-page.js";

type Page = Pick<PageContent, "arabicLetters" | "glyphs" | "rows" | "turned">;

/** A page of one word per string, each character a glyph, read as `analyzePage` reads it. */
const page = (...words: string[]): Page => {
  const glyphs: Glyph[] = [];
  const list: Word[] = words.map((s) => {
    const own = [...s].map((c) => ({ id: glyphs.length, c }) as Glyph);
    glyphs.push(...own);
    return { glyphs: own, text: s } as Word;
  });
  const letters = foldPresentationForms(glyphs);
  for (const w of list) w.text = w.glyphs.map((g) => g.c).join("");
  return {
    glyphs,
    rows: [{ y: 0, size: 12, words: list }],
    turned: [],
    ...(letters ? { arabicLetters: letters } : {}),
  };
};
/** The words of the pages of a document once it has decided. */
const read = (...pages: Page[]) => {
  if (readsAsArabic(pages)) for (const p of pages) foldSharedForms(p);
  return pages.map((p) => p.rows[0].words.map((w) => w.text));
};
const folded = (...chars: string[]) => read(page(...chars))[0];

describe("foldPresentationForms", () => {
  it("makes each presentation form the letters it shows, a ligature in reading order", () => {
    // "لا" drawn as one lam-alef, "على" with its lam-alef maksura ligature.
    expect(folded("\uFEFB", "\uFECB", "\uFC86")).toEqual([
      "\u0644\u0627",
      "\u0639",
      "\u0644\u0649",
    ]);
    // A vowel sign's isolated form is the sign alone, no space before it.
    expect(folded("\uFE70", "\uFE8E")).toEqual(["\u064B", "\u0627"]);
    // Other text is left as it is.
    expect(folded("a", "\u0627", "\uFB01")).toEqual(["a", "\u0627", "\uFB01"]);
  });

  it("reads a vowel sign's medial form as the sign, and keeps the ligatures of words", () => {
    // Fatha and shadda-fatha drawn as medial forms: no tatweel before them.
    expect(folded("\uFE77", "\uFCF2")).toEqual(["\u064E", "\u064E\u0651"]);
    // "ﷲ" (Allah), "ﷺ" (the blessing) and the rial sign: NFKC would write them as words.
    expect(folded("\uFDF2", "\uFDFA", "\uFDFC")).toEqual(["\uFDF2", "\uFDFA", "\uFDFC"]);
  });

  it("reads the joining forms Persian fonts share with Arabic as Arabic in an Arabic text", () => {
    // irs-arabic-f13614ca: "يرجى" with its yeh drawn as Farsi yeh's initial form, "له" with heh
    // doachashmee's final form.
    expect(folded("\uFBFE", "\uFEAE", "\uFE9F", "\uFEF0", "\uFEDF", "\uFBAB")).toEqual([
      "\u064A",
      "\u0631",
      "\u062C",
      "\u0649",
      "\u0644",
      "\u0647",
    ]);
    // In Persian (a keheh, a Farsi yeh's final form) they stay Persian letters.
    expect(folded("\uFBFE", "\uFB90", "\uFBFD")).toEqual(["\u06CC", "\u06A9", "\u06CC"]);
  });

  it("reads heh doachashmee in an Arabic text as heh", () => {
    // f13614ca, f14446ar: "هذا" coded with U+06BE, the letter itself, before an Arabic kaf.
    expect(read(page("\u06BE\u0630\u0627", "\u0643\u062A\u0627\u0628"))[0]).toEqual([
      "\u0647\u0630\u0627",
      "\u0643\u062A\u0627\u0628",
    ]);
    // In Urdu (tteh, heh goal, yeh barree) it is the letter of aspiration.
    expect(read(page("\u0628\u06BE\u0627\u0631\u062A", "\u0679\u06C1\u06D2"))[0][0]).toBe(
      "\u0628\u06BE\u0627\u0631\u062A",
    );
  });

  it("decides the shared letters once for the document, not page by page", () => {
    // A Persian title page with nothing but shared and common letters ("یمن"), then a page that
    // names its letters Persian ("کتاب یک"): the title's yeh is Farsi yeh too.
    const title = () => page("\uFBFE\uFEE4\uFEE6");
    const persian = page("\uFB90\uFE98\uFE8E\uFE8F", "\uFBFE\uFB8F");
    expect(read(title(), persian)).toEqual([
      ["\u06CC\u0645\u0646"],
      ["\u06A9\u062A\u0627\u0628", "\u06CC\u06A9"],
    ]);
    // Before an Arabic page ("كتاب") it is yeh; alone nothing decides, and it stays as named.
    expect(read(title(), page("\uFEDB\uFE98\uFE8E\uFE8F"))[0]).toEqual(["\u064A\u0645\u0646"]);
    expect(read(title())[0]).toEqual(["\u06CC\u0645\u0646"]);
    // One Persian name in an Arabic text ("گ" in "گروه") leaves it Arabic.
    const arabic = page("\uFEDB\uFE98\uFE8E\uFE8F", "\uFE93", "\uFB94\uFEAE\uFEED\uFEEA");
    expect(read(title(), arabic)[0]).toEqual(["\u064A\u0645\u0646"]);
    // The words of the page change with their glyphs, also one read with its brackets turned.
    const p = page("\uFBFE\uFEE4\uFEE6", "\u0643");
    const w = p.rows[0].words[0];
    w.text = `(${w.text})`;
    read(p);
    expect(w.text).toBe("(\u064A\u0645\u0646)");
    expect(p.glyphs[0].c).toBe("\u064A");
  });
});
