import { describe, expect, it } from "vitest";
import {
  decodeText,
  detectEncoding,
  isPalindrome,
  mirrorKind,
  reverseText,
} from "./text-reverser.js";

describe("reverseText — letter mode", () => {
  it("returns empty output for empty input in every mode", () => {
    expect(reverseText("", "letter").output).toBe("");
    expect(reverseText("", "word").output).toBe("");
    expect(reverseText("", "flip").output).toBe("");
  });

  it("reverses characters", () => {
    expect(reverseText("Hello, world", "letter").output).toBe("dlrow ,olleH");
  });

  it("reverses Cyrillic text", () => {
    expect(reverseText("Привет", "letter").output).toBe("тевирП");
  });

  it("keeps astral-plane characters (surrogate pairs) intact", () => {
    // 😀 is one code point stored as two UTF-16 units — splitting by units would corrupt it
    expect(reverseText("a😀b", "letter").output).toBe("b😀a");
  });

  it("reverses the whole text including line order", () => {
    expect(reverseText("ab\ncd", "letter").output).toBe("dc\nba");
  });

  it("is its own inverse for plain text", () => {
    const s = "The quick brown fox — 123!";
    expect(reverseText(reverseText(s, "letter").output, "letter").output).toBe(s);
  });

  // Regression: the text used to be split by code points, so a skin-tone modifier detached from its emoji
  it("keeps multi-code-point emoji together", () => {
    expect(reverseText("ab👍🏽", "letter").output).toBe("👍🏽ba");
  });

  it("keeps a stress mark on its vowel (shared grapheme segmentation)", () => {
    const o = `о${String.fromCodePoint(0x301)}`;
    expect(reverseText(`мол${o}ко`, "letter").output).toBe(`ок${o}лом`);
  });

  it("flip mode keeps a skin-tone emoji whole", () => {
    expect(reverseText("hi 👍🏽", "flip").output).toBe("👍🏽 ᴉɥ");
  });

  it("keeps ZWJ sequences, flags and combining accents together", () => {
    expect(reverseText("x👩‍💻🇩🇪é", "letter").output).toBe("é🇩🇪👩‍💻x");
  });
});

describe("reverseText — word mode", () => {
  it("reverses word order per line", () => {
    expect(reverseText("one two three\nfour five", "word").output).toBe("three two one\nfive four");
  });

  it("collapses runs of whitespace and drops leading/trailing spaces", () => {
    expect(reverseText("  one \t two  ", "word").output).toBe("two one");
  });

  it("keeps punctuation attached to its word", () => {
    expect(reverseText("Hello, world!", "word").output).toBe("world! Hello,");
  });

  it("handles Cyrillic words and empty lines", () => {
    expect(reverseText("раз два\n\nтри", "word").output).toBe("два раз\n\nтри");
  });
});

describe("reverseText — flip mode", () => {
  it("rotates glyphs and reverses each line", () => {
    // H->H, e->ǝ, l->l, o->o, then reversed: "ollǝH"
    expect(reverseText("Hello", "flip").output).toBe("ollǝH");
    // 6 <-> 9, ? -> ¿
    expect(reverseText("69?", "flip").output).toBe("¿69");
  });

  // Regression: lines used to keep their order, so a rotated paragraph read bottom line first
  it("reverses line order too, as a screen turned 180° shows the last line on top", () => {
    expect(reverseText("ab\ncd", "flip").output).toBe("pɔ\nqɐ");
    expect(reverseText("one\ntwo", "flip").output).toBe("oʍʇ\nǝuo");
  });

  // Regression: Г→L and г→ʟ were reflections, not rotations; D→◖ was a filled half-disc
  it("rotates Г, г and D into turned glyphs, and back", () => {
    expect(reverseText("Г", "flip").output).toBe("⅃");
    expect(reverseText("г", "flip").output).toBe("ɹ");
    expect(reverseText("D", "flip").output).toBe("ᗡ");
    expect(reverseText("⅃", "flip").output).toBe("Г");
  });

  it("flips Cyrillic letters", () => {
    // д -> ɓ, а -> ɐ ; reversed: "ɐɓ"
    expect(reverseText("да", "flip").output).toBe("ɐɓ");
    // multi-code-point rotation: ы -> "ıq"
    expect(reverseText("ы", "flip").output).toBe("ıq");
  });

  it("passes unknown characters through unchanged", () => {
    expect(reverseText("中😀", "flip").output).toBe("😀中");
  });

  it("round-trips lowercase Latin, digits and punctuation", () => {
    const s = "abcdefghijklmnopqrstuvwxyz0123456789.,?!()[]{}<>_;&";
    expect(reverseText(reverseText(s, "flip").output, "flip").output).toBe(s);
  });

  // Documents the limit stated on ROTATION_PAIRS: shared glyphs rotate back to Latin.
  it("does not restore Cyrillic letters that share a rotated glyph with Latin", () => {
    expect(reverseText(reverseText("Л", "flip").output, "flip").output).toBe("Λ");
    expect(reverseText(reverseText("М", "flip").output, "flip").output).toBe("M");
  });

  // Regression: "K" and "k" both rotated to "ʞ", which flipped back to "k"
  it("round-trips uppercase Latin letters", () => {
    const s = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    expect(reverseText(reverseText(s, "flip").output, "flip").output).toBe(s);
  });
});

describe("reverseText — mirror mode", () => {
  it("uses mirrored look-alikes and reverses each line", () => {
    expect(reverseText("Hello world", "mirror").output).toBe("blɿow ollɘH");
    expect(reverseText("bdpq", "mirror").output).toBe("pqbd");
  });

  it("mirrors Cyrillic letters that have a mirrored glyph and keeps symmetric ones", () => {
    expect(reverseText("Я И Ж", "mirror").output).toBe("Ж N R");
    expect(reverseText("гриб", "mirror").output).toBe("∂ɴqɿ");
  });

  // Regression: Г mirrored to ⅃, which is Г rotated 180°, not reflected.
  it("mirrors Г to ⅂ (bar on top) and L to ⅃ (bar at the bottom), and back", () => {
    expect(reverseText("Г", "mirror").output).toBe("⅂");
    expect(reverseText("L", "mirror").output).toBe("⅃");
    expect(reverseText("⅂", "mirror").output).toBe("Г");
    expect(reverseText("Г", "flip").output).toBe("⅃");
  });

  it("keeps line order and emoji intact", () => {
    expect(reverseText("ab\ncd 👍🏽", "mirror").output).toBe("dɒ\n👍🏽 bɔ");
  });

  it("restores Latin text when applied twice", () => {
    const s = "Peter picked a pepper (2024)?";
    expect(reverseText(reverseText(s, "mirror").output, "mirror").output).toBe(s);
  });
});

describe("reverseText — each word mode", () => {
  it("reverses letters inside words and keeps word order and spacing", () => {
    expect(reverseText("Hello big  world", "eachWord").output).toBe("olleH gib  dlrow");
    expect(reverseText("Привет,\tмир!\nдва", "eachWord").output).toBe(",тевирП\t!рим\nавд");
  });

  it("keeps emoji whole inside a word", () => {
    expect(reverseText("ok👍🏽", "eachWord").output).toBe("👍🏽ko");
  });
});

describe("isPalindrome", () => {
  it("ignores case, spaces and punctuation; ё counts as е", () => {
    expect(isPalindrome("А роза упала на лапу Азора")).toBe(true);
    expect(isPalindrome("Was it a car or a cat I saw?")).toBe(true);
    expect(isPalindrome("Ешь немытого ты меньше")).toBe(true);
    expect(isPalindrome("Ёлка аклё")).toBe(true);
  });

  it("needs at least three letters or digits", () => {
    expect(isPalindrome("aa")).toBe(false);
    expect(isPalindrome("aba")).toBe(true);
    expect(isPalindrome("!!")).toBe(false);
    expect(isPalindrome("hello")).toBe(false);
  });
});

describe("glyph tables", () => {
  // Regression: и mirrored to ᴎ (the letter и itself) and я to ʁ (я turned upside down).
  it("mirrors и and я into small N and R", () => {
    expect(reverseText("и", "mirror").output).toBe("ɴ");
    expect(reverseText("я", "mirror").output).toBe("ʀ");
    expect(reverseText("я", "flip").output).toBe("ʁ");
  });

  // Regression: а, б, в, у, ц, ю, ь, ъ, ы, Б, В, Ц, Ю, Ь were left unreflected.
  it("mirrors Cyrillic letters that have an exact twin", () => {
    expect(reverseText("БЬЦЮВ", "mirror").output).toBe("ᗺꙔꙠԀƋ");
    expect(reverseText("авуц", "mirror").output).toBe("ꙡγʚɒ");
    expect(reverseText("ЫЪ", "mirror").output).toBe("ԀIԀ");
  });

  // Regression: й rotated to ņ, ё lost its dots, Ш became W (the rotated М) and Ь became Q.
  it("rotates й, ё, Ш, Ь, К and В into their own glyphs", () => {
    expect([...reverseText("й", "flip").output].map((c) => c.codePointAt(0))).toEqual([
      0x438, 0x32f,
    ]);
    expect([...reverseText("ё", "flip").output].map((c) => c.codePointAt(0))).toEqual([
      0x1dd, 0x324,
    ]);
    expect(reverseText("ШЬКВ", "flip").output).toBe("ᗺꓘꟼᗰ");
    expect(reverseText("М", "flip").output).toBe("W");
  });

  it("treats a decomposed letter as the letter", () => {
    const decomposed = "й".normalize("NFD");
    expect(decomposed).toHaveLength(2);
    expect(reverseText(decomposed, "mirror").output).toBe(reverseText("й", "mirror").output);
    expect(reverseText(decomposed, "flip").output).toBe(reverseText("й", "flip").output);
  });

  it("reflects arrows, brackets and quotes", () => {
    expect(reverseText("«a» → (b)", "mirror").output).toBe("(d) ← «ɒ»");
    expect(reverseText("→ ↑ ↗", "mirror").output).toBe("↖ ↑ ←");
    expect(reverseText("→ ↑ ↗", "flip").output).toBe("↙ ↓ ←");
    expect(reverseText("➡️👉", "mirror").output).toBe("👈⬅️");
  });

  it("applying a mode twice restores the signs", () => {
    const s = "« → ↗ ≤ ⊂ ⌈ 《 ◀ ◣ 👈 ⬆️";
    for (const mode of ["flip", "mirror"] as const) {
      expect(reverseText(reverseText(s, mode).output, mode).output).toBe(s);
    }
  });

  it("classifies letters by how they survive the mirror", () => {
    expect(mirrorKind("Я")).toBe("twin");
    expect(mirrorKind("Ж")).toBe("symmetric");
    expect(mirrorKind("щ")).toBe("none");
    for (const c of "абвгдеёжзийклмнопрстуфхцчшщъыьэюяАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ") {
      expect([c, reverseText(c, "mirror").output !== c]).toEqual([c, mirrorKind(c) === "twin"]);
    }
  });
});

describe("reverseText — lines and per-line options", () => {
  it("reverses the order of lines and nothing else", () => {
    expect(reverseText("один\n\nдва три", "line").output).toBe("два три\n\nодин");
  });

  it("keeps line order in letter and flip modes when asked", () => {
    expect(reverseText("ab\ncd", "letter", { perLine: true }).output).toBe("ba\ndc");
    expect(reverseText("ab\ncd", "flip", { perLine: true }).output).toBe("qɐ\npɔ");
  });

  // Regression: a CR of a Windows text ended up inside the reversed lines.
  it("normalizes Windows line ends", () => {
    expect(reverseText("ab\r\ncd", "letter").output).toBe("dc\nba");
    expect(reverseText("ab\r\ncd", "mirror").output).toBe("dɒ\nbɔ");
    expect(reverseText("a\r\nb", "line").output).toBe("b\na");
  });
});

describe("reverseText — each word options", () => {
  const s = "Привет, мир! Кто-то (тут).";

  it("keeps punctuation in place", () => {
    expect(reverseText(s, "eachWord", { keepPunctuation: true }).output).toBe(
      "тевирП, рим! ото-тК (тут).",
    );
  });

  it("keeps capitals at their positions", () => {
    expect(reverseText(s, "eachWord", { keepPunctuation: true, keepCase: true }).output).toBe(
      "Тевирп, рим! Ото-тк (тут).",
    );
    expect(reverseText("Hello, World!", "eachWord", { keepCase: true }).output).toBe(
      ",Olleh !Dlrow",
    );
  });

  it("reverses every second word; a lone dash is not a word", () => {
    expect(reverseText("один — два три четыре", "eachWord", { share: "second" }).output).toBe(
      "один — авд три ерытеч",
    );
  });

  it("picks random words by the seed, about half of them", () => {
    const text = Array.from({ length: 200 }, () => "ab").join(" ");
    const out = (seed: number) => reverseText(text, "eachWord", { share: "random", seed }).output;
    expect(out(5)).toBe(out(5));
    expect(out(5)).not.toBe(out(6));
    const turned = out(5)
      .split(" ")
      .filter((w) => w === "ba").length;
    expect(turned).toBeGreaterThan(60);
    expect(turned).toBeLessThan(140);
  });
});

describe("decode", () => {
  const decode = (text: string, mode: "letter" | "flip" | "mirror") => {
    const result = reverseText(reverseText(text, mode).output, "decode", { prefer: "cyrillic" });
    return [result.output, result.decoded];
  };

  it("restores Russian text from upside down and mirrored", () => {
    for (const text of [
      "Привет, мир!",
      "Мама мыла раму\nв субботу.",
      "МОСКВА 2030, д. 6",
      "Зачем? Ёж юлил",
      "Йод и «чай»",
    ]) {
      expect(decode(text, "flip")).toEqual([text, "flip"]);
    }
    for (const text of ["Привет, мир!", "ЯБЛОКО", "Чёрный Йод", "Ёж (юный)\nшумел", "РИМ"]) {
      expect(decode(text, "mirror")).toEqual([text, "mirror"]);
    }
  });

  it("restores Latin text", () => {
    for (const mode of ["flip", "mirror"] as const) {
      expect(decode("Hello, World 69!", mode)).toEqual(["Hello, World 69!", mode]);
    }
  });

  it("reads plain text as backwards", () => {
    expect(decode("привет", "letter")).toEqual(["привет", "letter"]);
    expect(reverseText("тевирп", "decode").output).toBe("привет");
    expect(reverseText("ab\ncd", "decode", { perLine: true }).output).toBe("ba\ndc");
  });

  it("restores capitals without their own glyph in an all-capitals word", () => {
    expect(decode("ЯБЛОКО", "flip")).toEqual(["ЯБЛОКО", "flip"]);
  });

  it("keeps digits and the letter З apart", () => {
    expect(decode("333 Зима", "flip")).toEqual(["333 Зима", "flip"]);
  });

  it("loses only ъ and щ", () => {
    expect(decode("объём щука", "flip")[0]).toBe("обьём шука");
    expect(decode("объём щука", "mirror")[0]).toBe("обьём щука");
  });

  it("reads the glyphs other generators use", () => {
    expect(decodeText("ņɐɯ", { prefer: "cyrillic" }).output).toBe("тай");
    expect(decodeText("Һǝʚ", { prefer: "cyrillic" }).output).toBe("веч");
  });

  it("prefers the given alphabet for words that fit both", () => {
    expect(decodeText("ɐɯ", { prefer: "latin" }).output).toBe("ma");
    expect(decodeText("ɐɯ", { prefer: "cyrillic" }).output).toBe("та");
  });

  it("reads the whole text in the alphabet its unambiguous words have", () => {
    // «Съешь щуку, Юля»: only ʁvOI (Юля) cannot be Latin, the other words fit both alphabets.
    expect(decodeText("ʁvOI 'ʎʞʎm qmǝqƆ", { prefer: "latin" }).output).toBe("Сьешь шуку, Юля");
    expect(decodeText("ɐɯ ʁvOI", { prefer: "latin" }).output).toBe("Юля та");
    expect(decodeText("ɐɯ ollǝH", { prefer: "cyrillic" }).output).toBe("Hello ma");
    // Every line counts, not just the one the word is on.
    expect(decodeText("ɐɯ\nʁvOI", { prefer: "latin", perLine: true }).output).toBe("та\nЮля");
    expect(decodeText("ɒɔ ʀлꙔ", { prefer: "latin" }).output).toBe("Юля са");
  });

  it("lets the longer side win in a mixed text", () => {
    const mixed = "ɐɯ ʁvOI uʍop ǝpısdn ollǝH";
    expect(decodeText(mixed, { prefer: "cyrillic" }).output).toMatch(/ ma$/);
  });

  it("reads in the alphabet set by hand", () => {
    expect(decodeText("ɐɯ", { prefer: "latin", alphabet: "cyrillic" }).output).toBe("та");
    expect(decodeText("ɐɯ ʁvOI", { alphabet: "latin" }).output).toBe("Юля ma");
    // A word that cannot be Latin stays Cyrillic.
    expect(decodeText("ʁvOI", { alphabet: "latin" }).output).toBe("Юля");
    expect(reverseText("ɐɯ", "decode", { alphabet: "cyrillic" }).output).toBe("та");
  });

  it("names the words whose letters share a glyph", () => {
    const doubts = (text: string, mode: "flip" | "mirror") =>
      reverseText(reverseText(text, mode).output, "decode", { prefer: "cyrillic" }).doubts;
    expect(doubts("Съешь щуку, Юля", "flip")).toEqual({
      pairs: ["ш/щ", "ь/ъ"],
      words: ["Сьешь", "шуку"],
    });
    // щ has a glyph of its own in the mirror mode (it stays as it is).
    expect(doubts("Съешь щуку, Юля", "mirror")).toEqual({ pairs: ["ь/ъ"], words: ["Сьешь"] });
    expect(doubts("ОБЪЁМ ЩИ", "flip")).toEqual({ pairs: ["ш/щ", "ь/ъ"], words: ["ОБЬЁМ", "ШИ"] });
    // In reading order, without repeats, over several lines.
    expect(doubts("щи\nи каша, щи", "flip")?.words).toEqual(["ши", "каша"]);
  });

  it("does not doubt ь where ъ cannot stand, nor letters that differ in case only", () => {
    const doubts = (text: string) =>
      reverseText(reverseText(text, "flip").output, "decode", { prefer: "cyrillic" }).doubts;
    for (const text of ["день, письмо, ночь", "Яблоко, Бок", "333 Зима", "Hello, World 69!"]) {
      expect(doubts(text)).toBeUndefined();
    }
    expect(doubts("семья")).toEqual({ pairs: ["ь/ъ"], words: ["семья"] });
    expect(reverseText("ьеш", "decode").doubts).toBeUndefined();
  });

  it("does not take ordinary text for an encoded one", () => {
    for (const text of ["Обычный текст", "Plain text, ok?", "Привіт, Європо: є!", "a → b, «c»"]) {
      expect(detectEncoding(text)).toBe("letter");
    }
  });

  it("is empty for empty input", () => {
    expect(reverseText("", "decode")).toEqual({ output: "" });
  });
});
