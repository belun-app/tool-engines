import { describe, expect, it } from "vitest";
import {
  ALPHABET_LETTERS,
  STOP_WORDS,
  detectCyrillic,
  letterTable,
  slugify,
  slugifyLines,
} from "./url-slug-generator.js";

const hy = { separator: "-" as const, lowercase: true };
const us = { separator: "_" as const, lowercase: true };
const s = (text: string, options = {}) => slugify(text, options).slug;

describe("slugify: basics", () => {
  it("returns an empty slug for empty / whitespace input", () => {
    expect(slugify("", hy)).toMatchObject({ slug: "", length: 0, unconverted: [] });
    expect(slugify("   \n", hy)).toMatchObject({ slug: "", length: 0 });
  });

  it("lowercases and joins words with the separator", () => {
    expect(slugify("Hello World", hy)).toMatchObject({ slug: "hello-world", length: 11 });
    expect(s("Hello World", us)).toBe("hello_world");
    expect(s("Hello World", { separator: "." })).toBe("hello.world");
  });

  it("collapses punctuation runs and trims leading/trailing separators", () => {
    expect(s("  --Hello,   World!!  ", hy)).toBe("hello-world");
    expect(s("a___b", us)).toBe("a_b");
    expect(s("10 Tips & Tricks (2024)", hy)).toBe("10-tips-tricks-2024");
    expect(s("..a..b..", { separator: "." })).toBe("a.b");
  });

  it("keeps case when lowercase is off", () => {
    expect(s("Hello World", { lowercase: false })).toBe("Hello-World");
    // A capital Cyrillic letter gives a capital Latin one; a word in capitals stays in capitals.
    expect(s("Жук ЖУК", { lowercase: false })).toBe("Zhuk-ZHUK");
  });

  it("strips Latin diacritics and spells the letters Unicode does not split", () => {
    expect(s("Café münchen", hy)).toBe("cafe-munchen");
    expect(s("Ñandú", hy)).toBe("nandu");
    expect(s("Straße Łódź Ørsted Æsir Þór", hy)).toBe("strasse-lodz-orsted-aesir-thor");
    // A decomposed é (e + U+0301) is the same as the composed one.
    expect(s("Cafe\u0301", hy)).toBe("cafe");
  });

  it("falls back to the hyphen for an unknown separator", () => {
    // biome-ignore lint/suspicious/noExplicitAny: testing a runtime guard
    expect(s("a b", { separator: "+" as any })).toBe("a-b");
  });

  it("defaults to a lowercase hyphen slug when options are left out", () => {
    expect(s("Hello World")).toBe("hello-world");
    expect(s("Hello World", {})).toBe("hello-world");
    expect(s("Hello World", { separator: "_" })).toBe("hello_world");
  });

  it("returns an empty slug for non-string input", () => {
    for (const bad of [undefined, null, 42, {}]) {
      expect(slugify(bad as unknown as string)).toMatchObject({ slug: "", length: 0 });
    }
  });

  it("drops emoji and symbols without reporting them as letters", () => {
    expect(slugify("!!! 👍 ???", hy)).toMatchObject({ slug: "", unconverted: [] });
    expect(slugify("🎉 Party at 8 p.m.!")).toMatchObject({
      slug: "party-at-8-p-m",
      unconverted: [],
    });
  });
});

describe("apostrophes", () => {
  it("drops an apostrophe inside a word instead of splitting it", () => {
    expect(s("Don't Stop Believin'")).toBe("dont-stop-believin");
    expect(s("It’s O’Neill’s")).toBe("its-oneills");
    expect(s("‘Quoted’ words")).toBe("quoted-words");
  });
});

describe("Cyrillic languages", () => {
  it("transliterates Russian", () => {
    expect(s("Привет мир")).toBe("privet-mir");
    expect(s("Щука и ёжик")).toBe("shchuka-i-ezhik");
    expect(s("подъезд мальчик")).toBe("podezd-malchik");
    expect(s("Съешь ещё этих мягких французских булок")).toBe(
      "sesh-eshche-etih-myagkih-frantsuzskih-bulok",
    );
    expect(slugify("Привет").alphabets).toEqual(["ru"]);
  });

  it("transliterates Ukrainian by the national table, with word-start forms", () => {
    expect(s("Київ")).toBe("kyiv");
    expect(s("Євген Їжак, Харків")).toBe("yevhen-yizhak-kharkiv");
    expect(s("Київ і Харків — їжа та Євген")).toBe("kyiv-i-kharkiv-yizha-ta-yevhen");
    expect(s("М'ясо від Євгена")).toBe("miaso-vid-yevhena");
    expect(s("Згорани", { alphabet: "uk" })).toBe("zghorany");
    expect(s("Химия")).toBe("himiya");
  });

  it("keeps the Kazakh letters", () => {
    expect(slugify("Қазақстан Республикасы")).toMatchObject({
      slug: "qazaqstan-respublikasy",
      alphabets: ["kk"],
      unconverted: [],
    });
    expect(s("Ұлттық банк әкімшілігі")).toBe("ulttyq-bank-akimshiligi");
    expect(s("Өңір Үкімет Һ")).toBe("onir-ukimet-h");
  });

  it("keeps the Serbian and Macedonian letters", () => {
    expect(s("Српски ћирилица Ђорђе Љубљана")).toBe("srpski-cirilica-djordje-ljubljana");
    expect(s("Џеј Његош")).toBe("dzej-njegos");
    expect(s("Македонија ѓакон ќерка ѕвезда џемпер")).toBe(
      "makedonija-gjakon-kjerka-dzvezda-dzhemper",
    );
  });

  it("keeps the Belarusian letters", () => {
    expect(slugify("Беларусь: Магілёў і ўсё")).toMatchObject({
      slug: "belarus-mahiliou-i-usio",
      alphabets: ["be"],
    });
  });

  it("writes Bulgarian ъ as a and final -ия as -ia", () => {
    expect(slugify("България")).toMatchObject({ slug: "balgaria", alphabets: ["bg"] });
    expect(s("път и щастие")).toBe("pat-i-shtastie");
  });

  it("detects the language from letters only it has", () => {
    expect(detectCyrillic("Привет")).toBe("ru");
    expect(detectCyrillic("Київ")).toBe("uk");
    expect(detectCyrillic("Магілёў")).toBe("be");
    expect(detectCyrillic("Мінск і Гомель ёсць")).toBe("be");
    expect(detectCyrillic("Қазақ")).toBe("kk");
    expect(detectCyrillic("Ђорђе")).toBe("sr");
    expect(detectCyrillic("Скопје ѓ")).toBe("mk");
    expect(detectCyrillic("България")).toBe("bg");
    // Russian ъ stands before е, ё, ю, я only.
    expect(detectCyrillic("подъезд объявление")).toBe("ru");
  });

  it("lets a fixed language override the guess", () => {
    expect(s("щука", { alphabet: "bg" })).toBe("shtuka");
    expect(s("Гомель", { alphabet: "be" })).toBe("homel");
  });

  it("maps a Cyrillic letter with an accent mark to its base letter", () => {
    expect(s("за́мок")).toBe("zamok"); // stress mark
    expect(s("ѐ ѝ")).toBe("e-i");
  });

  it("reports Cyrillic letters no table has instead of dropping them silently", () => {
    const r = slugify("Җир кешеләре");
    expect(r.unconverted).toContain("Җ");
  });

  it("has a Latin form for every letter of every alphabet", () => {
    for (const code of Object.keys(ALPHABET_LETTERS) as Array<keyof typeof ALPHABET_LETTERS>) {
      for (const [letter, latin] of letterTable(code)) {
        if (latin === "") expect("ъь").toContain(letter);
        expect(slugify(letter).unconverted).toEqual([]);
      }
    }
  });
});

describe("Russian schemes", () => {
  it("spells х, щ, й, ю, я, ъ by the chosen scheme", () => {
    const text = "Хрущёв Юрий Щукин подъезд Юлия";
    expect(s(text)).toBe("hrushchev-yuriy-shchukin-podezd-yuliya");
    expect(s(text, { scheme: "passport" })).toBe("khrushchev-iurii-shchukin-podieezd-iuliia");
    expect(s(text, { scheme: "gost" })).toBe("xrushhyov-yurij-shhukin-podezd-yuliya");
  });

  it("writes ц as c before е, и, ы, й and cz elsewhere in ГОСТ 7.79", () => {
    expect(s("Царь цирк Цыган Цех", { scheme: "gost" })).toBe("czar-cirk-cygan-cex");
    expect(s("отец", { scheme: "gost" })).toBe("otecz");
  });

  it("keeps the scheme for Russian only", () => {
    expect(s("Харків", { scheme: "gost" })).toBe("kharkiv");
  });

  it("falls back to the simple scheme for an unknown value", () => {
    // biome-ignore lint/suspicious/noExplicitAny: testing a runtime guard
    expect(s("Хаос", { scheme: "x" as any })).toBe("haos");
  });
});

describe("Greek", () => {
  it("transliterates Greek instead of returning nothing", () => {
    expect(slugify("Ελληνικά κείμενο")).toMatchObject({
      slug: "ellinika-keimeno",
      alphabets: ["el"],
      unconverted: [],
    });
    expect(s("Θεσσαλονίκη ΑΘΗΝΑ")).toBe("thessaloniki-athina");
  });

  it("spells αυ, ευ, ου and γγ, γχ as Greek is read", () => {
    expect(s("αυτοκίνητο Ευρώπη")).toBe("aftokinito-evropi");
    expect(s("Ουρανός άγγελος Αγχίαλος")).toBe("ouranos-angelos-anchialos");
    // A diaeresis splits the pair: αϋ is a + y.
    expect(s("Ταϋγέτη")).toBe("taygeti");
  });
});

describe("scripts with no table", () => {
  it("names the characters it could not convert", () => {
    expect(slugify("日本語のタイトル")).toMatchObject({
      slug: "",
      unconverted: ["日", "本", "語", "の", "タ", "イ", "ト", "ル"],
    });
    const arabic = slugify("مرحبا بالعالم");
    expect(arabic.slug).toBe("");
    expect(arabic.unconverted).toContain("م");
    expect(slugify("中文 Chinese")).toMatchObject({ slug: "chinese", unconverted: ["中", "文"] });
  });

  it("lists each character once", () => {
    expect(slugify("日日日").unconverted).toEqual(["日"]);
  });

  it("keeps them when asked, with their vowel signs", () => {
    expect(slugify("東京タワー Tower", { keepUnicode: true })).toMatchObject({
      slug: "東京タワー-tower",
      unconverted: [],
    });
    expect(s("हिन्दी समाचार", { keepUnicode: true })).toBe("हिन्दी-समाचार");
  });
});

describe("max length", () => {
  it("cuts at the last whole word that fits", () => {
    const r = slugify("The Best Coffee Shops in the City of London", { maxLength: 20 });
    expect(r).toMatchObject({ slug: "the-best-coffee", truncated: true });
    expect(r.slug.length).toBeLessThanOrEqual(20);
  });

  it("keeps a word that ends exactly at the limit", () => {
    expect(s("hello world again", { maxLength: 11 })).toBe("hello-world");
  });

  it("cuts a single long word hard", () => {
    expect(slugify("a".repeat(100), { maxLength: 10 })).toMatchObject({
      slug: "a".repeat(10),
      truncated: true,
    });
  });

  it("does nothing for a short slug or no limit", () => {
    expect(slugify("short", { maxLength: 50 }).truncated).toBe(false);
    expect(slugify("x ".repeat(3000), { maxLength: 0 }).slug.length).toBe(5999);
  });
});

describe("stop words", () => {
  it("drops articles, conjunctions and prepositions", () => {
    expect(
      slugify("The Best Coffee Shops in the City of London", { stopWords: true }),
    ).toMatchObject({
      slug: "best-coffee-shops-city-london",
      removedWords: ["The", "in", "the", "of"],
    });
    expect(s("Купить диван в Москве и области", { stopWords: true })).toBe(
      "kupit-divan-moskve-oblasti",
    );
  });

  it("keeps a title made only of stop words, and words that merely contain one", () => {
    expect(slugify("The And Of", { stopWords: true })).toMatchObject({
      slug: "the-and-of",
      removedWords: [],
    });
    expect(s("Theory Android", { stopWords: true })).toBe("theory-android");
  });

  it("has no negation in the lists", () => {
    expect(STOP_WORDS.ru).not.toContain("не");
    expect(STOP_WORDS.en).not.toContain("not");
  });
});

describe("slugifyLines", () => {
  it("makes one slug per line and keeps blank lines", () => {
    expect(slugifyLines("Hello World\n\nКиїв\r\nПривет\n\n").map((r) => r.slug)).toEqual([
      "hello-world",
      "",
      "kyiv",
      "privet",
    ]);
  });

  it("detects the Cyrillic language per line", () => {
    const [a, b] = slugifyLines("Хліб і сіль\nХлеб и соль");
    expect(a.alphabets).toEqual(["uk"]);
    expect(b.alphabets).toEqual(["ru"]);
    expect(a.slug).toBe("khlib-i-sil");
    expect(b.slug).toBe("hleb-i-sol");
  });

  it("returns nothing for non-string input", () => {
    expect(slugifyLines(undefined as unknown as string)).toEqual([]);
  });
});

describe("large input", () => {
  it("turns a 5,000-character title into a slug in well under a second", () => {
    const text = "Съешь ещё этих мягких французских булок, Café 日本 don't ".repeat(100);
    const started = performance.now();
    const r = slugify(text);
    expect(performance.now() - started).toBeLessThan(500);
    expect(r.unconverted).toEqual(["日", "本"]);
  });
});
