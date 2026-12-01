import { describe, expect, it } from "vitest";
import {
  DEFAULT_OPTIONS,
  FILLER_CODE_POINTS,
  PRESETS,
  PRESETS_EN,
  type PresetName,
  type PresetNameEn,
  UNICODE_CODE_POINTS,
  type WhitespaceOptions,
  canIndent,
  cleanWhitespace,
  convertIndent,
  countFillers,
  decodeTextFile,
  findWhitespace,
  joinHyphens,
  matchPreset,
  measure,
  placeNbsp,
  removeWhitespace,
  replaceSpaces,
  revealWhitespace,
  suggestMode,
} from "./whitespace-remover.js";

const NONE: WhitespaceOptions = {
  collapseSpaces: false,
  trimLines: false,
  removeEmptyLines: false,
  collapseBlankLines: false,
  removeAllWhitespace: false,
  tabsToSpaces: false,
  normalizeUnicode: false,
  fixPunctuation: false,
  joinLines: false,
  joinHyphens: false,
  removeSpaces: false,
  trimEnds: false,
  joinNumbers: false,
  joinLetters: false,
  addPunctuationSpaces: false,
  typographicNbsp: false,
  trimStarts: false,
  singleLine: false,
  keepTabs: false,
  removeFillers: false,
};
const opts = (o: Partial<WhitespaceOptions>) => ({ ...NONE, ...o });

describe("measure", () => {
  it("returns zeroes for empty text", () => {
    expect(measure("")).toEqual({ characters: 0, words: 0, lines: 0, whitespace: 0 });
  });

  it("counts characters, words, lines and whitespace", () => {
    // "a b\n c" -> 6 chars, 3 words, 2 lines, whitespace: " ", "\n", " " = 3
    expect(measure("a b\n c")).toEqual({ characters: 6, words: 3, lines: 2, whitespace: 3 });
  });

  it("counts zero words for whitespace-only text", () => {
    expect(measure("  \n ").words).toBe(0);
  });
});

describe("cleanWhitespace", () => {
  it("returns empty string for empty input", () => {
    expect(cleanWhitespace("", DEFAULT_OPTIONS)).toBe("");
  });

  it("with every option off only normalises line endings", () => {
    expect(cleanWhitespace("a  b\r\nc\rd", NONE)).toBe("a  b\nc\nd");
  });

  it("collapses runs of spaces and tabs inside a line but keeps newlines", () => {
    expect(cleanWhitespace("a  \t b\n\nc", opts({ collapseSpaces: true }))).toBe("a b\n\nc");
  });

  it("trims every line", () => {
    expect(cleanWhitespace("  a  \n\tb\t", opts({ trimLines: true }))).toBe("a\nb");
  });

  it("removes empty and whitespace-only lines", () => {
    expect(cleanWhitespace("a\n\n  \nb\n", opts({ removeEmptyLines: true }))).toBe("a\nb");
  });

  it("collapses 2+ blank lines down to one blank line", () => {
    expect(cleanWhitespace("a\n\n\n\nb", opts({ collapseBlankLines: true }))).toBe("a\n\nb");
    expect(cleanWhitespace("a\n \n\t\nb", opts({ collapseBlankLines: true }))).toBe("a\n\nb");
    // a single newline is left alone
    expect(cleanWhitespace("a\nb", opts({ collapseBlankLines: true }))).toBe("a\nb");
  });

  it("removeEmptyLines takes precedence over collapseBlankLines", () => {
    expect(
      cleanWhitespace("a\n\n\nb", opts({ removeEmptyLines: true, collapseBlankLines: true })),
    ).toBe("a\nb");
  });

  it("removes all whitespace and short-circuits other rules", () => {
    expect(
      cleanWhitespace(" a b\n\tc ", opts({ removeAllWhitespace: true, trimLines: true })),
    ).toBe("abc");
  });

  it("converts tabs to single spaces", () => {
    expect(cleanWhitespace("a\t\tb", opts({ tabsToSpaces: true }))).toBe("a  b");
  });

  it("replaces Unicode spaces with a space and deletes zero-width characters", () => {
    // NBSP, thin space U+2009, narrow NBSP U+202F, ideographic U+3000 -> " "; ZWSP, BOM -> ""
    const input = "a b c d　e​f﻿g";
    expect(cleanWhitespace(input, opts({ normalizeUnicode: true }))).toBe("a b c d efg");
    expect(cleanWhitespace(input, opts({ normalizeUnicode: true }))).not.toMatch(/[​﻿]/);
  });

  it("handles all 17 space-like code points listed on the page", () => {
    const spaces = [
      0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009,
      0x200a, 0x202f, 0x205f, 0x3000, 0x180e,
    ];
    for (const cp of spaces) {
      expect(
        cleanWhitespace(`x${String.fromCodePoint(cp)}y`, opts({ normalizeUnicode: true })),
      ).toBe("x y");
    }
    for (const cp of [0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]) {
      expect(
        cleanWhitespace(`x${String.fromCodePoint(cp)}y`, opts({ normalizeUnicode: true })),
      ).toBe("xy");
    }
  });

  it("leaves Unicode spaces alone when normalisation is off", () => {
    expect(cleanWhitespace("a​b", NONE)).toBe("a​b");
  });

  it("applies the default options (collapse, trim, collapse blank lines, unicode)", () => {
    const input = "  Hello   world  \n\n\n\n  Привет  мир 👋  ";
    expect(cleanWhitespace(input, DEFAULT_OPTIONS)).toBe("Hello world\n\nПривет мир 👋");
  });

  // Regression: collapsing matched a single NBSP, so unticking "Fix invisible Unicode spaces"
  // still turned every typographic non-breaking space into a plain one.
  it("keeps single non-breaking spaces and a BOM when normalisation is off", () => {
    const off = { ...DEFAULT_OPTIONS, normalizeUnicode: false };
    expect(cleanWhitespace("10\u00a0км  и  1\u202f500\u00a0₽", off)).toBe(
      "10\u00a0км и 1\u202f500\u00a0₽",
    );
    expect(cleanWhitespace("x\ufeffy", off)).toBe("x\ufeffy");
    // A run that contains a non-breaking space is still a double space.
    expect(cleanWhitespace("a\u00a0 b", off)).toBe("a b");
    // A lone tab still becomes a space, as before.
    expect(cleanWhitespace("a\tb", opts({ collapseSpaces: true }))).toBe("a b");
  });

  // Regression: every U+200D and U+200C was deleted, breaking 👩‍💻 and Persian words.
  it("keeps emoji ZWJ sequences and a ZWNJ inside a Persian word", () => {
    const tech = "\u{1F469}\u200d\u{1F4BB}";
    const flag = "\u{1F3F3}\ufe0f\u200d\u{1F308}";
    const toned = "\u{1F469}\u{1F3FD}\u200d\u{1F4BB}";
    expect(cleanWhitespace(`dev  ${tech} ${flag} ${toned}`, DEFAULT_OPTIONS)).toBe(
      `dev ${tech} ${flag} ${toned}`,
    );
    const persian = "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645";
    expect(cleanWhitespace(persian, DEFAULT_OPTIONS)).toBe(persian);
    // Stray joiners next to Latin or Cyrillic letters are still removed.
    expect(cleanWhitespace("Acme\u200dLtd \u0414\u200c\u0430", DEFAULT_OPTIONS)).toBe(
      "AcmeLtd \u0414\u0430",
    );
  });

  // Regression: trimming was per line only, so blank lines at the edges survived.
  it("drops blank lines at the start and end of the text when trimming", () => {
    expect(cleanWhitespace("\n\n\nTitle\n\nBody\n\n\n", DEFAULT_OPTIONS)).toBe("Title\n\nBody");
    expect(cleanWhitespace("   \n\t\n  ", DEFAULT_OPTIONS)).toBe("");
    expect(cleanWhitespace("\n\nx\n", opts({ collapseSpaces: true }))).toBe("\n\nx\n");
  });

  it("removes spaces before punctuation and inside brackets and guillemets", () => {
    const fix = { ...DEFAULT_OPTIONS, fixPunctuation: true };
    expect(cleanWhitespace("слово , слово ; ( текст ) « цитата » ! Ну ...", fix)).toBe(
      "слово, слово; (текст) «цитата»! Ну...",
    );
    expect(cleanWhitespace("a , b\n( c", fix)).toBe("a, b\n(c");
    expect(cleanWhitespace("слово , слово", DEFAULT_OPTIONS)).toBe("слово , слово");
  });

  // Regression: ".NET", ".docx" and ":)" were glued to the word before them.
  it("removes the space only when the punctuation ends a word", () => {
    const fix = { ...DEFAULT_OPTIONS, fixPunctuation: true };
    expect(cleanWhitespace("I use .NET and open .docx files :) ok", fix)).toBe(
      "I use .NET and open .docx files :) ok",
    );
    expect(cleanWhitespace("Hi :)", fix)).toBe("Hi :)");
    expect(cleanWhitespace("a ,b and 1 .5", fix)).toBe("a ,b and 1 .5");
    expect(cleanWhitespace("Really ?!\nYes .\n( see above ) . Done ...", fix)).toBe(
      "Really?!\nYes.\n(see above). Done...",
    );
    expect(cleanWhitespace("«цитата » , и всё", fix)).toBe("«цитата», и всё");
  });

  it("joins the lines of a paragraph but keeps paragraph breaks", () => {
    const join = { ...DEFAULT_OPTIONS, joinLines: true };
    expect(cleanWhitespace("one\ntwo  \n  three\n\n\nfour\nfive", join)).toBe(
      "one two three\n\nfour five",
    );
    expect(cleanWhitespace("one\ntwo\n\nthree", { ...join, removeEmptyLines: true })).toBe(
      "one two three",
    );
  });

  it("keeps the indentation of the line after a blank line when trimLines is off", () => {
    expect(cleanWhitespace("x\n\n    y", opts({ collapseBlankLines: true }))).toBe("x\n\n    y");
  });
});

describe("removeWhitespace", () => {
  it("returns zeroed stats for empty input", () => {
    const r = removeWhitespace("");
    expect(r.text).toBe("");
    expect(r.removed).toBe(0);
    expect(r.removedPercent).toBe(0);
    expect(r.before.characters).toBe(0);
  });

  it("reports removed characters and percentage rounded to one decimal", () => {
    // "a   b" (5 chars) -> "a b" (3 chars): removed 2 = 40%
    const r = removeWhitespace("a   b");
    expect(r.text).toBe("a b");
    expect(r.removed).toBe(2);
    expect(r.removedPercent).toBe(40);
    // "a     " (6 chars) -> "a": removed 5/6 = 83.33% -> 83.3
    expect(removeWhitespace("a     ").removedPercent).toBe(83.3);
  });

  it("uses DEFAULT_OPTIONS when no options are given", () => {
    expect(removeWhitespace("  x  ").text).toBe("x");
  });

  it("never reports a negative removal", () => {
    const r = removeWhitespace("abc", NONE);
    expect(r.removed).toBe(0);
    expect(r.removedPercent).toBe(0);
  });
});

const NB = String.fromCodePoint(0xa0);
const NNB = String.fromCodePoint(0x202f);
const ZW = String.fromCodePoint(0x200b);
/** Non-breaking spaces made visible, so a failing assertion can be read. */
const vis = (s: string) => s.replaceAll(NB, "~");

describe("presets", () => {
  it("every preset sets every option and is recognised back", () => {
    const keys = Object.keys(DEFAULT_OPTIONS).sort();
    for (const name of Object.keys(PRESETS) as PresetName[]) {
      expect(Object.keys(PRESETS[name]).sort()).toEqual(keys);
      expect(matchPreset({ ...PRESETS[name] })).toBe(name);
    }
    expect(matchPreset({ ...PRESETS.extra, tabsToSpaces: true })).toBeNull();
    // The English page starts with the plain defaults, which are no Russian preset.
    expect(matchPreset(DEFAULT_OPTIONS)).toBeNull();
  });

  it("extra: double spaces, edges, spaces before punctuation", () => {
    expect(cleanWhitespace("  Привет ,   мир !  Как дела ?", PRESETS.extra)).toBe(
      "Привет, мир! Как дела?",
    );
  });

  it("the Unicode rule knows exactly the exported code points", () => {
    const spaces = UNICODE_CODE_POINTS.map((cp) => String.fromCodePoint(cp));
    expect(new Set(spaces).size).toBe(22);
    for (const c of spaces)
      expect(cleanWhitespace(`x${c}y`, opts({ normalizeUnicode: true }))).toMatch(/^x ?y$/);
  });
});

describe("removeSpaces", () => {
  it("removes every space and tab and keeps the lines", () => {
    expect(cleanWhitespace("8 (800) 555\t35 35\n4276 1234 5678 9012", PRESETS.all)).toBe(
      "8(800)5553535\n4276123456789012",
    );
  });

  it("applies only the blank-line rules on top", () => {
    const on = { ...PRESETS.all, joinLines: true, typographicNbsp: true };
    expect(cleanWhitespace("\n\na b\n \n\t\nc d\n", on)).toBe("ab\n\ncd");
    expect(cleanWhitespace("a b\n\nc d", { ...on, removeEmptyLines: true })).toBe("ab\ncd");
  });

  it("gives way to removing the line breaks as well", () => {
    expect(cleanWhitespace("a b\nc", { ...PRESETS.all, removeAllWhitespace: true })).toBe("abc");
  });
});

describe("joinNumbers", () => {
  const num = (s: string) => cleanWhitespace(s, PRESETS.numbers);

  it("closes up digit groups of exactly three, whatever space separates them", () => {
    expect(num(`1 250 000,50 ₽, 48${NB}300, 1${NNB}500`)).toBe("1250000,50 ₽, 48300, 1500");
    expect(num("12 345шт.")).toBe("12345шт.");
  });

  it("leaves phones, card numbers, dates, codes and decimals alone", () => {
    for (const s of [
      "8 800 555 35 35",
      "4276 1234 5678 9012",
      "24.11.2026 100 000",
      "в 2026 100 000",
      "A4 100 000",
      "3,5 100 000",
      "1 2 3",
    ])
      expect(num(s)).toBe(s);
  });

  it("does not join across a column gap: a tab or two spaces", () => {
    expect(num("1 500\t2 300")).toBe("1500 2300");
    expect(num("1 500  2 300")).toBe("1500 2300");
    expect(cleanWhitespace("1 500  300", opts({ joinNumbers: true }))).toBe("1500  300");
  });

  it("works with the Unicode rule off and is off by default", () => {
    expect(cleanWhitespace(`1${NB}500`, opts({ joinNumbers: true }))).toBe("1500");
    expect(cleanWhitespace("1 500", PRESETS.extra)).toBe("1 500");
  });
});

describe("joinLetters", () => {
  const let_ = (s: string) => cleanWhitespace(s, PRESETS.spaced);

  it("closes up a letter-spaced line, with wide gaps as word boundaries", () => {
    expect(let_("П Р И К А З   о б   о т п у с к е")).toBe("ПРИКАЗ об отпуске");
    expect(let_("П Р И К А З   О   Н А З Н А Ч Е Н И И")).toBe("ПРИКАЗ О НАЗНАЧЕНИИ");
    expect(let_("д о г о в о р , т е к с т")).toBe("договор, текст");
  });

  it("closes up one spaced word inside an ordinary line and keeps short words apart", () => {
    expect(let_("это слово в а ж н о, а не и в том")).toBe("это слово важно, а не и в том");
    expect(let_("он и я в лесу")).toBe("он и я в лесу");
    expect(let_("А и Б сидели")).toBe("А и Б сидели");
  });

  it("does not glue numbers, answer keys or initials", () => {
    expect(let_("1 2 3 4 5")).toBe("1 2 3 4 5");
    expect(let_("1 а 2 б 3 в 4 г")).toBe("1 а 2 б 3 в 4 г");
    expect(let_("А. С. Пушкин")).toBe("А. С. Пушкин");
  });

  it("handles letters with combining marks", () => {
    const y = `и${String.fromCodePoint(0x306)}`;
    expect(let_(`м о ${y} д о м`)).toBe(`мо${y}дом`);
  });
});

describe("addPunctuationSpaces", () => {
  const add = (s: string) => cleanWhitespace(s, { ...PRESETS.extra, addPunctuationSpaces: true });

  it("adds the missing space between Russian words", () => {
    expect(add("слово,слово;ещё!Да?Нет:так")).toBe("слово, слово; ещё! Да? Нет: так");
    expect(add("Конец.Начало")).toBe("Конец. Начало");
    expect(add("«а»,«б»(в)")).toBe("«а», «б»(в)");
    expect(add("и т. д.,и так")).toBe("и т. д., и так");
    expect(add("слово ,слово")).toBe("слово, слово");
  });

  it("leaves numbers, times, addresses, abbreviations and closing marks alone", () => {
    for (const s of [
      "3,5 и 12:30",
      "https://ya.ru/?q=а,б",
      "www.сайт.рф/а,б",
      "имя@почта.рф,я",
      "т.е. к.т.н.",
      "А.С.Пушкин",
      "Да!» и так",
      "a,b",
    ])
      expect(add(s)).toBe(s);
  });
});

describe("placeNbsp", () => {
  it.each([
    ["А. С. Пушкин", "А.~С.~Пушкин"],
    ["Пушкин А. С.", "Пушкин~А.~С."],
    ["10 км, 25 °C, 500 ₽, 7 %", "10~км, 25~°C, 500~₽, 7~%"],
    ["10 кмышей", "10 кмышей"],
    ["1 500 000 и 8 800 555 35 35", "1~500~000 и~8 800 555 35 35"],
    ["№ 5, § 12", "№~5, §~12"],
    ["стр. 14, ул. Тверская", "стр.~14, ул.~Тверская"],
    ["в 2026 г. Компания", "в~2026~г. Компания"],
    ["т. е. и т. д.", "т.~е. и~т.~д."],
    ["XIX в. и XX вв.", "XIX~в. и~XX~вв."],
    ["в лесу и на поле", "в~лесу и~на~поле"],
    ["кто-то из нас", "кто-то из~нас"],
    ["знал бы, был ли", "знал~бы, был~ли"],
    ["быстро лить", "быстро лить"],
    ["Москва — столица", "Москва~— столица"],
    ["— Да, — сказал", "—~Да,~— сказал"],
  ])("%s", (before, after) => {
    expect(vis(placeNbsp(before))).toBe(after);
  });

  it("is stable when applied twice and never changes the letters", () => {
    const src = "А. С. Пушкин жил в Москве, до Твери 180 км — 1 500 000 ₽.";
    const once = placeNbsp(src);
    expect(placeNbsp(once)).toBe(once);
    expect(once.replaceAll(NB, " ")).toBe(src);
  });

  it("runs after the Unicode rule and the joining of lines", () => {
    const on = { ...PRESETS.typography, joinLines: true };
    expect(vis(cleanWhitespace(`в${NB}доме\nна горе`, on))).toBe("в~доме на~горе");
    expect(vis(cleanWhitespace("жил в\nдоме", on))).toBe("жил в~доме");
  });
});

describe("trimEnds", () => {
  it("keeps the indentation and the final line break", () => {
    expect(cleanWhitespace(`def f():\n    return${NB}1  \n\n\n\nx\t\n`, PRESETS.code)).toBe(
      "def f():\n    return 1\n\nx\n",
    );
    expect(cleanWhitespace("\n\n  x\n\n\n", PRESETS.code)).toBe("  x\n");
  });

  it("trimming whole lines wins when both are on", () => {
    expect(cleanWhitespace("  x  \n", { ...PRESETS.code, trimLines: true })).toBe("x");
  });
});

describe("findWhitespace", () => {
  it("is all zeroes for empty and clean text", () => {
    for (const s of ["", "Чистый текст, без лишнего.\n\nАбзац.\n", "👩‍💻 ок"])
      expect(Object.values(findWhitespace(s)).every((n) => n === 0)).toBe(true);
  });

  it("counts each kind once", () => {
    const thin = String.fromCodePoint(0x2009);
    expect(findWhitespace(`  a  b , c${NB}d\te${thin}f${ZW}\n\n\n\nx ( y )\r\n\r\n`)).toEqual({
      doubleSpaces: 1,
      edgeLines: 1,
      tabs: 1,
      nonBreaking: 1,
      otherSpaces: 1,
      zeroWidth: 1,
      // before the comma, after "(", before ")"
      aroundPunctuation: 3,
      // three blank lines between (two too many) and one after the last line
      extraBlankLines: 3,
    });
  });

  it("does not count a BOM as an edge space", () => {
    const f = findWhitespace(`${String.fromCodePoint(0xfeff)}a`);
    expect(f.edgeLines).toBe(0);
    expect(f.zeroWidth).toBe(1);
  });
});

describe("revealWhitespace", () => {
  it("marks spaces by kind and keeps emoji joiners as text", () => {
    const { segments, truncated } = revealWhitespace(` a  b c${NB}d\te${ZW}f 👩‍💻\nx `);
    expect(truncated).toBe(false);
    expect(segments.map((s) => `${s.kind}:${s.mark}`)).toEqual([
      "extra:·",
      "text:a",
      "extra:··",
      "text:b",
      "space:·",
      "text:c",
      "nbsp:°",
      "text:d",
      "tab:→",
      "text:e",
      "zero:U+200B",
      "text:f",
      "space:·",
      "text:👩‍💻",
      "newline:¶\n",
      "text:x",
      "extra:·",
    ]);
  });

  it("names every code point of the Unicode rule except the non-breaking two", () => {
    for (const cp of UNICODE_CODE_POINTS) {
      const { segments } = revealWhitespace(`x${String.fromCodePoint(cp)}y`);
      expect(segments).toHaveLength(3);
      const hex = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
      expect(segments[1].mark).toBe(cp === 0xa0 || cp === 0x202f ? "°" : hex);
    }
  });

  it("stops at the limit", () => {
    const r = revealWhitespace("a".repeat(50), 10);
    expect(r.truncated).toBe(true);
    expect(r.segments).toEqual([{ kind: "text", mark: "a".repeat(10) }]);
  });
});

describe("decodeTextFile", () => {
  it("reads UTF-8, UTF-16 and Windows-1251", () => {
    expect(decodeTextFile(new TextEncoder().encode("Привет"))).toEqual({
      text: "Привет",
      encoding: "utf-8",
    });
    // "Да" in Windows-1251, then in UTF-16 with both byte orders
    expect(decodeTextFile(Uint8Array.of(0xc4, 0xe0))).toEqual({
      text: "Да",
      encoding: "windows-1251",
    });
    expect(decodeTextFile(Uint8Array.of(0xff, 0xfe, 0x14, 0x04, 0x30, 0x04))?.text).toBe("Да");
    expect(decodeTextFile(Uint8Array.of(0xfe, 0xff, 0x04, 0x14, 0x04, 0x30))?.text).toBe("Да");
  });

  it("refuses a binary file and accepts an empty one", () => {
    expect(decodeTextFile(Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0x00))).toBeNull();
    expect(decodeTextFile(new Uint8Array())?.text).toBe("");
  });
});

describe("decodeTextFile, files that are not text", () => {
  it("refuses control characters in what is not UTF-8, keeps the DOS end mark and ESC", () => {
    // The first eight bytes of a PNG: no zero byte among them.
    expect(decodeTextFile(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 0x1a, 10))).toBeNull();
    expect(decodeTextFile(Uint8Array.of(0xc4, 0xe0, 0x01))).toBeNull();
    expect(decodeTextFile(Uint8Array.of(0xc4, 0x1f, 0xe0))).toBeNull();
    const dos = Uint8Array.of(0xc4, 0xe0, 0x09, 0x0a, 0x0c, 0x0d, 0x1b, 0x1a);
    expect(decodeTextFile(dos)?.encoding).toBe("windows-1251");
  });
});

describe("joinHyphens", () => {
  const join = (s: string) => cleanWhitespace(s, opts({ joinHyphens: true }));
  const pdf = (s: string) => cleanWhitespace(s, PRESETS.pdf);

  it("puts words broken at a line end back together, in both PDF modes", () => {
    const broken = "inter-\nnational agree-\nment";
    expect(pdf(broken)).toBe("international agreement");
    expect(cleanWhitespace(broken, PRESETS_EN.pdf)).toBe("international agreement");
    expect(pdf("дого-\nвор всту-  \r\n  пает в силу\nс даты")).toBe(
      "договор вступает в силу с даты",
    );
    expect(pdf("один-\nна-\nдцать")).toBe("одиннадцать");
    expect(pdf("при\u00ac\nказ, ука\u00ad\nз, inter\u2010\nnational")).toBe(
      "приказ, указ, international",
    );
  });

  it("is off in the other modes and joins nothing but words", () => {
    expect(cleanWhitespace("inter-\nnational", PRESETS.extra)).toBe("inter-\nnational");
    expect(join("a -\nb")).toBe("a -\nb");
    expect(join("a--\nb")).toBe("a--\nb");
    expect(join("inter-\n\nnational")).toBe("inter-\n\nnational");
    expect(join("- one\n- two-\n- three")).toBe("- one\n- two-\n- three");
    expect(join("inter-national a\nb")).toBe("inter-national a\nb");
  });

  it("keeps the hyphen of a compound where that can be told", () => {
    expect(pdf("a well-\nknown fact; Well-known")).toBe("a well-known fact; Well-known");
    expect(pdf("state-\nof-the-art, state-of-the-art")).toBe("state-of-the-art, state-of-the-art");
    expect(pdf("10-\nлетний Санкт-\nПетербург COVID-\n19")).toBe(
      "10-летний Санкт-Петербург COVID-19",
    );
    expect(pdf("какой-\nто, когда-\nнибудь, из-\nза, кое-\nгде")).toBe(
      "какой-то, когда-нибудь, из-за, кое-где",
    );
    expect(pdf("золо-\nто, кой-\nка")).toBe("золото, койка");
  });

  it("leaves a hanging hyphen apart from the next word", () => {
    expect(pdf("pre-\nand post-war")).toBe("pre- and post-war");
    expect(pdf("одно-\nи двухкомнатные")).toBe("одно- и двухкомнатные");
  });

  it("keeps the rows of a spreadsheet and the lines of «Все пробелы»", () => {
    expect(cleanWhitespace("a\tb-\nc\td", { ...PRESETS.sheet, joinHyphens: true })).toBe(
      "a\tb-\nc\td",
    );
    expect(cleanWhitespace("a b-\nc", { ...PRESETS.all, joinHyphens: true })).toBe("ab-\nc");
  });
});

describe("Russian modes for lines and spreadsheets", () => {
  it("line, blank and sheet", () => {
    expect(cleanWhitespace("ул. Мира , 5\n  Тверь\n\n170000", PRESETS.line)).toBe(
      "ул. Мира, 5 Тверь 170000",
    );
    expect(cleanWhitespace("а\n \n  б  в\n\nг", PRESETS.blank)).toBe("а\n  б  в\nг");
    expect(cleanWhitespace(" Анна  Ли \t42 \n\nИван\t\t 17", PRESETS.sheet)).toBe(
      "Анна Ли\t42\n\nИван\t\t17",
    );
  });
});

describe("performance", () => {
  it("line-end hyphens stay linear", () => {
    const started = performance.now();
    joinHyphens(`${"a".repeat(200_000)}-\nb`);
    joinHyphens("ab-\n".repeat(100_000));
    joinHyphens("ab-cd ".repeat(50_000) + "ab-\ncd ".repeat(50_000));
    expect(performance.now() - started).toBeLessThan(3000);
  });

  // Regression: spaces before punctuation were matched from every position of a run.
  it("long runs stay linear", () => {
    const started = performance.now();
    const run = `a${" ".repeat(100_000)}b`;
    cleanWhitespace(run, opts({ fixPunctuation: true }));
    cleanWhitespace(`a${"\n".repeat(100_000)}b`, opts({ trimLines: true }));
    findWhitespace(run);
    for (const name of Object.keys(PRESETS) as PresetName[]) {
      cleanWhitespace("1 ".repeat(50_000), PRESETS[name]);
      cleanWhitespace("а ".repeat(50_000), PRESETS[name]);
    }
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

// ── English page: modes, spreadsheet cells, indentation, replacement, suggestions ──────────────

const CP = (cp: number) => String.fromCodePoint(cp);

describe("English presets", () => {
  const names = Object.keys(PRESETS_EN) as PresetNameEn[];
  const en = (name: PresetNameEn, s: string) => cleanWhitespace(s, PRESETS_EN[name]);

  it("every preset sets every option and is recognised back", () => {
    const keys = Object.keys(DEFAULT_OPTIONS).sort();
    for (const name of names) {
      expect(Object.keys(PRESETS_EN[name]).sort()).toEqual(keys);
      expect(matchPreset({ ...PRESETS_EN[name] }, PRESETS_EN)).toBe(name);
    }
    expect(matchPreset({ ...PRESETS_EN.extra, trimStarts: true }, PRESETS_EN)).toBeNull();
    expect(matchPreset(DEFAULT_OPTIONS, PRESETS_EN)).toBe("extra");
  });

  it("extra leaves spaces before punctuation, all keeps the lines, everything does not", () => {
    expect(en("extra", "  a   b , c  ")).toBe("a b , c");
    expect(en("all", "4111 1111\n 22\t33 ")).toBe("41111111\n2233");
    expect(en("everything", "MIIB IjAN\n\tBgkq")).toBe("MIIBIjANBgkq");
  });

  it("line: one line, words apart, blank lines and padding gone", () => {
    expect(en("line", "\n 5 Main St\n\n  Springfield \r\nIL\n")).toBe("5 Main St Springfield IL");
    expect(en("line", "  \n \n")).toBe("");
  });

  it("blank: only empty lines go", () => {
    expect(en("blank", `\nMilk\n \t\n  Eggs  x${NB}y\n\n`)).toBe(`Milk\n  Eggs  x${NB}y`);
  });

  it("pdf keeps paragraphs, numbers and spaced work without Russian rules", () => {
    expect(en("pdf", "one\ntwo\n\nthree")).toBe("one two\n\nthree");
    expect(en("numbers", `1 250 000.50 and 48${NB}300, tel. 1 212 555 0100`)).toBe(
      "1250000.50 and 48300, tel. 1 212 555 0100",
    );
    expect(en("spaced", "C H A P T E R   O N E")).toBe("CHAPTER ONE");
  });
});

describe("keepTabs (spreadsheet)", () => {
  const sheet = (s: string) => cleanWhitespace(s, PRESETS_EN.sheet);

  it("cleans every cell and keeps columns and empty cells", () => {
    expect(sheet(` Anna  Lee \t42 \t\n${NB}Bo\t\t 17`)).toBe("Anna Lee\t42\t\nBo\t\t17");
  });

  it("keeps empty rows, also at the edges and in runs", () => {
    expect(sheet("\t\na \tb\n\n\n\t\nc\td\n")).toBe("\t\na\tb\n\n\n\t\nc\td\n");
  });

  it("merging of blank lines does not shift rows even when it is on", () => {
    const on = { ...PRESETS_EN.sheet, collapseBlankLines: true };
    expect(cleanWhitespace("a\n\n\nb", on)).toBe("a\n\n\nb");
  });

  it("works with the other rules cell by cell", () => {
    expect(cleanWhitespace("a b\tc d", { ...PRESETS_EN.sheet, removeSpaces: true })).toBe("ab\tcd");
    expect(cleanWhitespace("1 500\t2 300", { ...PRESETS_EN.sheet, joinNumbers: true })).toBe(
      "1500\t2300",
    );
    expect(cleanWhitespace("x ,\t, y", { ...PRESETS_EN.sheet, fixPunctuation: true })).toBe(
      "x,\t, y",
    );
    expect(cleanWhitespace("a\tb\n\nc\td", { ...PRESETS_EN.sheet, removeEmptyLines: true })).toBe(
      "a\tb\nc\td",
    );
  });
});

describe("trimStarts", () => {
  it("strips line starts and keeps line ends", () => {
    expect(cleanWhitespace("  a  \n\tb\t", opts({ trimStarts: true }))).toBe("a  \nb\t");
    expect(cleanWhitespace("  a  ", opts({ trimStarts: true, trimEnds: true }))).toBe("a");
  });
});

describe("line breaks", () => {
  it("every Unicode line break is a line break", () => {
    for (const cp of [0x0b, 0x0c, 0x85, 0x2028, 0x2029])
      expect(cleanWhitespace(`a${CP(cp)}b`, NONE)).toBe("a\nb");
    expect(measure(`a${CP(0x2028)}b\r\nc`).lines).toBe(3);
  });
});

describe("removeFillers", () => {
  it("blank fillers become spaces, marks are deleted, everything else stays", () => {
    const on = opts({ removeFillers: true });
    for (const cp of FILLER_CODE_POINTS) {
      const blank = [0x2800, 0x3164, 0xffa0].includes(cp);
      expect(cleanWhitespace(`x${CP(cp)}y`, on)).toBe(blank ? "x y" : "xy");
      expect(cleanWhitespace(`x${CP(cp)}y`, DEFAULT_OPTIONS)).toBe(`x${CP(cp)}y`);
      expect(countFillers(`x${CP(cp)}y`)).toBe(1);
    }
    expect(new Set(FILLER_CODE_POINTS).size).toBe(20);
    expect(FILLER_CODE_POINTS.some((cp) => UNICODE_CODE_POINTS.includes(cp))).toBe(false);
    expect(cleanWhitespace(`co${CP(0xad)}op ё é 👩‍💻`, on)).toBe("coop ё é 👩‍💻");
  });

  it("are shown by their codes only where the page can remove them", () => {
    const text = `a${CP(0xad)}b${CP(0x2800)}`;
    expect(revealWhitespace(text).segments).toEqual([{ kind: "text", mark: text }]);
    expect(revealWhitespace(text, 10, true).segments).toEqual([
      { kind: "text", mark: "a" },
      { kind: "zero", mark: "U+00AD" },
      { kind: "text", mark: "b" },
      { kind: "zero", mark: "U+2800" },
    ]);
  });

  it("also works in All whitespace", () => {
    const on = { ...PRESETS_EN.everything, removeFillers: true };
    expect(cleanWhitespace(`a ${CP(0x2800)}b${CP(0xad)}c`, on)).toBe("abc");
  });
});

describe("replaceSpaces", () => {
  it("replaces each space, not tabs, line breaks or a BOM", () => {
    expect(replaceSpaces(`a b${NB}c\td\ne${CP(0xfeff)}`, "_")).toBe(`a_b_c\td\ne${CP(0xfeff)}`);
    expect(replaceSpaces("a b", "$&")).toBe("a$&b");
    expect(replaceSpaces("a b c", "\n")).toBe("a\nb\nc");
  });

  it("runs after cleaning", () => {
    const r = removeWhitespace("  my  file name ", DEFAULT_OPTIONS, { replaceWith: "_" });
    expect(r.text).toBe("my_file_name");
    expect(removeWhitespace("a b", DEFAULT_OPTIONS, { replaceWith: "---" }).removed).toBe(0);
  });
});

describe("convertIndent", () => {
  it("expands tabs to tab stops and back", () => {
    expect(convertIndent("\ta\n  \tb\n\t\tc", "s4")).toBe("    a\n    b\n        c");
    expect(convertIndent("\ta", "s2")).toBe("  a");
    expect(convertIndent("    a\n      b\n  c", "t4")).toBe("\ta\n\t  b\n  c");
    expect(convertIndent("a\tb  c", "s4")).toBe("a\tb  c");
  });

  it("applies only where indentation survives the rules", () => {
    const indent = (o: WhitespaceOptions) => removeWhitespace("\ta", o, { indent: "s2" }).text;
    expect(indent(PRESETS_EN.code)).toBe("  a");
    expect(indent(PRESETS_EN.blank)).toBe("  a");
    expect(canIndent(PRESETS_EN.code)).toBe(true);
    for (const name of ["extra", "all", "everything", "line", "sheet", "pdf"] as const)
      expect(canIndent(PRESETS_EN[name])).toBe(false);
  });
});

describe("suggestMode", () => {
  it.each([
    ["sheet", "Name\tAge\nAnna\t42\n\t\nBo\t17\n"],
    ["sheet", "a\tb\nc\t"],
    ["code", "def f(x):\n    if x:\n        return 1\n"],
    ["code", "function f() {\n  return 1;\n}"],
    ["code", "server:\n  ports:\n    - 80\n"],
    ["code", "<ul>\n  <li>\n  </li>\n</ul>"],
    ["spaced", "A report\nC H A P T E R   O N E"],
    [
      "pdf",
      "The contract takes effect on the day of\nits signing by both parties and stays in\nforce until the end of the year unless\none of them cancels it.",
    ],
  ])("%s", (mode, text) => {
    expect(suggestMode(text)).toBe(mode);
  });

  it.each([
    [""],
    ["   \n\t\n"],
    ["one line\twith a tab"],
    ["Just a paragraph with  double spaces.\n\nAnd another one."],
    // Lines indented with a tab are not cells, an address block is not code.
    ["\tFirst line\n\tSecond line"],
    ["  Name: Anna\n  Phone: 555"],
    ["Invoice  No. 2026\n   Client: Acme Ltd.\n\nTotal:\t240"],
    ["- milk\n- eggs\n- bread and butter for the weekend breakfast"],
    ["Roses are red,\nViolets are blue,\nSugar is sweet,\nAnd so are you."],
    ["I a b"],
  ])("nothing for %j", (text) => {
    expect(suggestMode(text)).toBeNull();
  });

  it("reads only the start of a long text, without the half line at the cut", () => {
    const row = "Anna Lee\t42\n";
    expect(suggestMode(row.repeat(5000))).toBe("sheet");
    expect(suggestMode(`${row.repeat(1700)}no tabs here`)).toBe("sheet");
  });
});

describe("performance of the English modes", () => {
  it("long runs stay linear", () => {
    const started = performance.now();
    for (const name of Object.keys(PRESETS_EN) as PresetNameEn[]) {
      cleanWhitespace(`a${" ".repeat(100_000)}b\n`, PRESETS_EN[name]);
      cleanWhitespace("a\t b \n".repeat(40_000), PRESETS_EN[name]);
    }
    for (const s of [" ", "\t", "a ", "a\t", "\n", "{", "<a"]) suggestMode(s.repeat(20_000));
    convertIndent(" ".repeat(200_000), "t4");
    expect(performance.now() - started).toBeLessThan(8000);
  });
});
