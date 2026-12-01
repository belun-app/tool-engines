import { describe, expect, it } from "vitest";
import {
  countLines,
  countParagraphs,
  countVisibleCharacters,
  countWordsIn,
  findSentences,
  isUnspacedText,
  splitSentences,
  splitWords,
  tallyCharacters,
  trimMarks,
} from "./_text-stats.js";

describe("trimMarks", () => {
  it.each([
    ["(don't),", "don't"],
    ["«Ёлка»…", "Ёлка"],
    ["25%", "25"],
    ["—", ""],
    ["", ""],
    ["👋hi👋", "hi"],
    ["𝒜b", "𝒜b"],
    ["b𝒜!", "b𝒜"],
    ["!𝒜!", "𝒜"],
    ["a-b", "a-b"],
  ])("%s → %s", (word, bare) => {
    expect(trimMarks(word)).toBe(bare);
  });

  it("walks a long run of marks once", () => {
    const word = `a${"-".repeat(200_000)}b`;
    const t0 = performance.now();
    expect(trimMarks(word)).toBe(word);
    expect(trimMarks(`${word}${"-".repeat(200_000)}`)).toBe(word);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe("tallyCharacters", () => {
  it("returns zeros for an empty string", () => {
    expect(tallyCharacters("")).toEqual({
      characters: 0,
      charactersNoSpaces: 0,
      letters: 0,
      cyrillic: 0,
      latin: 0,
      digits: 0,
      spaces: 0,
      punctuation: 0,
    });
  });

  it("splits mixed Cyrillic and Latin text into its classes", () => {
    expect(tallyCharacters("Привет, world 42!")).toEqual({
      characters: 17,
      charactersNoSpaces: 15,
      letters: 11,
      cyrillic: 6,
      latin: 5,
      digits: 2,
      spaces: 2,
      punctuation: 2,
    });
  });

  it("counts Ё/ё and Cyrillic letters outside the basic Russian block as Cyrillic", () => {
    const t = tallyCharacters("Ёлка ёж їжак");
    expect(t.cyrillic).toBe(10);
    expect(t.latin).toBe(0);
    expect(t.letters).toBe(10);
    expect(t.spaces).toBe(2);
  });

  it("counts accented Latin letters as Latin and other scripts as plain letters", () => {
    const t = tallyCharacters("café 日本 αβ");
    expect(t.latin).toBe(4);
    expect(t.cyrillic).toBe(0);
    expect(t.letters).toBe(8);
    expect(t.punctuation).toBe(0);
  });

  it("treats tabs, newlines, NBSP and thin spaces as whitespace", () => {
    const t = tallyCharacters("a\tb\nc d e\r\n");
    expect(t.spaces).toBe(6);
    expect(t.latin).toBe(5);
    expect(t.characters).toBe(11);
    expect(t.charactersNoSpaces).toBe(5);
  });

  it("counts non-ASCII decimal digits as digits", () => {
    const t = tallyCharacters("٣٤ ४");
    expect(t.digits).toBe(3);
    expect(t.punctuation).toBe(0);
  });

  it("counts code points, so an emoji with a skin tone is two", () => {
    expect(tallyCharacters("👋").characters).toBe(1);
    expect(tallyCharacters("👋🏽").characters).toBe(2);
    expect(tallyCharacters("👋").punctuation).toBe(1);
  });

  it("keeps combining marks out of the punctuation count", () => {
    const t = tallyCharacters("моло́ко");
    expect(t.characters).toBe(7);
    expect(t.cyrillic).toBe(6);
    expect(t.punctuation).toBe(0);
  });

  it("counts a lone surrogate as one character", () => {
    expect(tallyCharacters("a\ud83d").characters).toBe(2);
    expect(tallyCharacters("\ud83da").characters).toBe(2);
  });

  it("gives the same answer when a code point is seen again (cached classification)", () => {
    const first = tallyCharacters("ßßß—");
    const second = tallyCharacters("ßßß—");
    expect(second).toEqual(first);
    expect(first.latin).toBe(3);
    expect(first.punctuation).toBe(1);
  });
});

describe("countVisibleCharacters", () => {
  it("returns zeros for an empty string", () => {
    expect(countVisibleCharacters("")).toEqual({ characters: 0, charactersNoSpaces: 0 });
  });

  it("counts plain Latin and Cyrillic text unit by unit", () => {
    expect(countVisibleCharacters("abc где")).toEqual({ characters: 7, charactersNoSpaces: 6 });
  });

  it("counts CR LF as a single whitespace cluster", () => {
    expect(countVisibleCharacters("a\r\nb")).toEqual({ characters: 3, charactersNoSpaces: 2 });
    expect(countVisibleCharacters("a\rb\nc")).toEqual({ characters: 5, charactersNoSpaces: 3 });
  });

  it("treats NBSP and NEL as whitespace", () => {
    expect(countVisibleCharacters("a b\u0085")).toEqual({
      characters: 4,
      charactersNoSpaces: 2,
    });
  });

  it("joins a combining accent to the letter before it", () => {
    expect(countVisibleCharacters("é")).toEqual({ characters: 1, charactersNoSpaces: 1 });
    expect(countVisibleCharacters("моло́ко")).toEqual({
      characters: 6,
      charactersNoSpaces: 6,
    });
  });

  it("counts a combining mark on a space as a visible character", () => {
    expect(countVisibleCharacters(" ́")).toEqual({ characters: 1, charactersNoSpaces: 1 });
  });

  it("counts a leading combining mark as its own cluster", () => {
    expect(countVisibleCharacters("́a")).toEqual({ characters: 2, charactersNoSpaces: 2 });
  });

  it("counts emoji sequences as one character each", () => {
    expect(countVisibleCharacters("👋🏽").characters).toBe(1);
    expect(countVisibleCharacters("🇩🇪").characters).toBe(1);
    expect(countVisibleCharacters("👨‍👩‍👧").characters).toBe(1);
    expect(countVisibleCharacters("👋👋").characters).toBe(2);
  });

  it("keeps a space before an emoji counted as a space", () => {
    expect(countVisibleCharacters("hi 👋 there")).toEqual({
      characters: 10,
      charactersNoSpaces: 8,
    });
  });

  it("counts whitespace outside the simple range, such as the ideographic space", () => {
    expect(countVisibleCharacters("a　b")).toEqual({ characters: 3, charactersNoSpaces: 2 });
  });

  it("counts CJK characters one per cluster", () => {
    expect(countVisibleCharacters("日本語")).toEqual({ characters: 3, charactersNoSpaces: 3 });
  });

  it("does not count Cyrillic combining marks as separate characters", () => {
    // U+0483 (titlo) is a combining mark inside the Cyrillic block.
    expect(countVisibleCharacters("г҃д").characters).toBe(2);
  });
});

describe("splitWords", () => {
  it("returns nothing for empty or blank text", () => {
    expect(splitWords("")).toEqual([]);
    expect(splitWords(" \n\t ")).toEqual([]);
  });

  it("splits on any run of whitespace", () => {
    expect(splitWords("  one  two\tthree\nчетыре ")).toEqual(["one", "two", "three", "четыре"]);
  });

  it("keeps hyphenated words whole and splits space-grouped numbers", () => {
    expect(splitWords("state-of-the-art")).toEqual(["state-of-the-art"]);
    expect(splitWords("1 200")).toEqual(["1", "200"]);
  });

  it("splits on non-breaking spaces too", () => {
    expect(splitWords("a b")).toEqual(["a", "b"]);
  });
});

describe("countWordsIn", () => {
  it("and splitWords agree with \\s+ on every kind of whitespace", () => {
    const spaces = [32, 9, 10, 13, 0xa0, 0x1680, 0x2009, 0x202f, 0x3000, 0xfeff];
    for (const code of spaces) {
      const s = String.fromCharCode(code);
      const text = `${s}один${s}${s}two — 3.5${s}`;
      expect(countWordsIn(text), `U+${code.toString(16)}`).toBe(4);
      expect(splitWords(text)).toEqual(text.trim().split(/\s+/));
    }
    expect(countWordsIn("")).toBe(0);
    expect(countWordsIn("раз два три", 4, 7)).toBe(1);
  });
});
describe("splitSentences", () => {
  it("returns nothing for empty or blank text", () => {
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("   ")).toEqual([]);
    expect(splitSentences("...")).toEqual([]);
  });

  it("splits at full stops, question and exclamation marks", () => {
    const s = splitSentences("Hi. How are you? Fine!");
    expect(s.map((x) => x.trim())).toEqual(["Hi", "How are you", "Fine"]);
  });

  it("treats a run of terminators and the ellipsis character as one boundary", () => {
    expect(splitSentences("Wait... What?!")).toEqual(["Wait", "What"]);
    expect(splitSentences("Ну… Ладно")).toEqual(["Ну", "Ладно"]);
  });

  it("counts text without a final terminator as a sentence", () => {
    expect(splitSentences("Привет. Как дела")).toHaveLength(2);
    expect(splitSentences("no terminator")).toHaveLength(1);
  });

  it("does not split at decimal points or version numbers", () => {
    expect(splitSentences("It weighs 3.5 kg. Version 1.2.3 is out.")).toHaveLength(2);
  });

  it("still splits after a number that ends a sentence", () => {
    expect(splitSentences("I have 3. You have 4.")).toHaveLength(2);
  });
});

// Review finding: "in the U.S. now" was two sentences, "3 p.m. today" and "Sec. 3" too.
describe("splitSentences: abbreviations", () => {
  it.each([
    ["He lives in the U.S. now.", 1],
    ["Mr. Brown went to the U.S. in 1999. He came back.", 2],
    ["See Fig. 2 and Sec. 3 for details.", 1],
    ["It costs $5.99 at approx. 3 p.m. today.", 1],
    ["It was approx. $5 a kilo.", 1],
    ["The U.S. Army came. It left.", 2],
    ["He moved to the U.S. She stayed.", 2],
    ["He is in the U.S. (He was born there.)", 2],
    ["The U.S. — and the U.K. — agree.", 1],
    ["A U.S.-based firm won.", 1],
    ["J.R.R. Tolkien wrote it.", 1],
    ["She has a Ph.D. in physics.", 1],
    ["She has a Ph.D. She teaches.", 2],
    ["The soil has a low pH. Water it.", 2],
    ["We meet at 3 p.m. Monday. Come.", 2],
    ["We met at 3 p.m. He left.", 2],
    ["We met at 3 P.M. Everyone left.", 2],
    ["The house is No. 5 and no. 6.", 1],
    ["He said no. Then he left.", 2],
    ["Cats vs. dogs, cats vs. Dogs.", 1],
    ["Roe v. Wade was decided. It mattered.", 2],
    ["Smith et al. (2019) agree. Others do not.", 2],
    ["On Jan. 5 we left. He sat. 3 men came.", 3],
    ["Gen. Lee met Sen. Smith. A sales rep. He sold.", 3],
    ["St. Louis is here. It is on Main St. The shop too.", 3],
    ["Acme Inc. is big. He left Acme Inc. The end.", 3],
    ["Moved to the U.S.\n\nNew York came first.", 2],
    ["Visit x.com. Then go.", 2],
  ])("%s → %i", (text, n) => {
    expect(splitSentences(text)).toHaveLength(n);
  });

  it("keeps the Russian rules", () => {
    expect(splitSentences("Это стоит 5 тыс. руб. и т. д. Мы согласны.")).toHaveLength(2);
    expect(splitSentences("Она пришла в 5 ч. вечера, т. е. поздно. Он ушёл.")).toHaveLength(2);
    expect(splitSentences("А. С. Пушкин родился в 1799 г. в Москве.")).toHaveLength(1);
    expect(splitSentences("И т.д. и т.п. Потом.")).toHaveLength(2);
    expect(splitSentences("Хлеб, соль и т. д. — это еда.")).toHaveLength(1);
  });

  it("ends a sentence at full-width, Arabic and Indic marks", () => {
    expect(splitSentences("日本語のテキストです。これは二つ目の文。")).toEqual([
      "日本語のテキストです",
      "これは二つ目の文",
    ]);
    expect(splitSentences("何？はい！")).toHaveLength(2);
    expect(splitSentences("「何？」と彼は言った。")).toHaveLength(1);
    expect(splitSentences("कैसे हो। ठीक है।")).toHaveLength(2);
  });

  it("stays linear on runs of abbreviations", () => {
    const t0 = performance.now();
    for (const junk of ["U.S. ", "a.", "Dr. ", ". (", "e.g. - ", "x.y"]) {
      splitSentences(junk.repeat(20_000));
    }
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe("isUnspacedText", () => {
  const unspaced = (text: string) => isUnspacedText(text, tallyCharacters(text));
  it("is for scripts without spaces between words, when they are most of the letters", () => {
    expect(unspaced("日本語のテキストです。")).toBe(true);
    expect(unspaced("ภาษาไทยไม่มีช่องว่าง")).toBe(true);
    expect(unspaced("한국어 텍스트")).toBe(false);
    expect(unspaced("The word 日本 is Japanese.")).toBe(false);
    expect(unspaced("Привет, 日本!")).toBe(false);
    expect(unspaced("12 345")).toBe(false);
    expect(unspaced("")).toBe(false);
  });
});

describe("countParagraphs", () => {
  it("returns 0 for empty or blank text", () => {
    expect(countParagraphs("")).toBe(0);
    expect(countParagraphs("\n\n  \n")).toBe(0);
  });

  it("counts blocks separated by a blank line", () => {
    expect(countParagraphs("one\ntwo")).toBe(1);
    expect(countParagraphs("one\n\ntwo")).toBe(2);
    expect(countParagraphs("one\n   \n\n\ntwo\n\nthree\n\n")).toBe(3);
  });

  it("handles Windows line endings", () => {
    expect(countParagraphs("one\r\n\r\ntwo")).toBe(2);
  });
});

describe("countLines", () => {
  it("returns 0 for empty text", () => {
    expect(countLines("")).toBe(0);
    expect(countLines("\n\n")).toBe(0);
  });

  it("counts non-blank lines with any line ending", () => {
    expect(countLines("a\nb\r\nc\rd")).toBe(4);
  });

  it("skips blank and whitespace-only lines", () => {
    expect(countLines("a\n\n   \nb\n")).toBe(2);
  });

  it("keeps the sentence going after an ellipsis and a lower-case letter", () => {
    expect(splitSentences("Ну… ладно. Иди.")).toEqual(["Ну… ладно", "Иди"]);
    expect(splitSentences("Wait... what?!")).toHaveLength(1);
  });

  it("does not end a sentence at an abbreviation", () => {
    expect(splitSentences("Мы взяли хлеб, молоко и т. д. на завтра.")).toHaveLength(1);
    expect(splitSentences("Мы взяли хлеб и т. д. Потом ушли.")).toHaveLength(2);
    expect(splitSentences("Мы взяли хлеб, молоко и т. д.")).toHaveLength(1);
    expect(splitSentences("Живу на ул. Ленина, д. 5, кв. 7.")).toHaveLength(1);
    expect(splitSentences("Родился в г. Москве. Вырос там же.")).toHaveLength(2);
    expect(splitSentences("Это было в 1999 г. Потом он уехал.")).toHaveLength(2);
    expect(splitSentences("Это было в XIX в. Москва горела.")).toHaveLength(2);
    expect(splitSentences("Цена 5 тыс. руб. за штуку.")).toHaveLength(1);
    expect(splitSentences("Dr. Smith met Mr. Jones, e.g. Tom.")).toHaveLength(1);
    expect(splitSentences("Apples, pears, etc. Then home.")).toHaveLength(2);
    expect(splitSentences("It was I. Then we left.")).toHaveLength(2);
  });

  it("does not end a sentence at initials", () => {
    expect(splitSentences("Роман написал А. С. Пушкин. Мы его читали.")).toHaveLength(2);
    expect(splitSentences("Роман написал А.С. Пушкин.")).toEqual(["Роман написал А.С. Пушкин"]);
  });

  it("does not end a sentence inside a word, an address or a list number", () => {
    expect(splitSentences("Пишите на ivan@mail.ru или на belun.app сегодня.")).toHaveLength(1);
    expect(splitSentences("1. Купить хлеб.\n2. Купить молоко.")).toEqual([
      "1. Купить хлеб",
      "2. Купить молоко",
    ]);
  });

  it("ends a sentence where the space after the dot was lost", () => {
    expect(splitSentences("Он пришёл.Она ушла.")).toHaveLength(2);
  });

  it("keeps quoted speech with the author's words and the quote with its sentence", () => {
    expect(splitSentences("«Куда?» — спросил он. «Домой!»")).toEqual([
      "«Куда?» — спросил он",
      "«Домой",
    ]);
    expect(splitSentences('"Why?" she asked. Nobody knew.')).toHaveLength(2);
    expect(splitSentences("(Он ушёл.) Она осталась.")).toEqual(["(Он ушёл", "Она осталась"]);
  });

  it("gives ranges that point into the text", () => {
    const text = "  Раз. Два!  ";
    expect(findSentences(text).map((r) => text.slice(r.start, r.end))).toEqual(["Раз", "Два"]);
  });
});
