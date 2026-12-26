import { describe, expect, it } from "vitest";
import {
  EMOJI_GROUPS,
  EMOJI_LIST,
  SKIN_TONE_MODIFIERS,
  applySkinTone,
  emojiVersionYear,
  findEmoji,
  longestEmoji,
  searchEmoji,
  stripSkinTone,
  toCodePoints,
  toHtmlEntity,
  versionSamples,
} from "./emoji-picker.js";

/**
 * `\p{RGI_Emoji}` needs the v flag (ES2024, Node 20+). The pattern is built at run time so
 * the file still parses and type-checks for older targets; where the flag is missing,
 * the two checks that need it are skipped.
 */
const RGI = (() => {
  try {
    // biome-ignore lint/complexity/useRegexLiterals: a v-flag literal does not parse on Node 18
    return new RegExp("^\\p{RGI_Emoji}$", "v");
  } catch {
    return null;
  }
})();
const isRgi = (s: string) => (RGI as RegExp).test(s);
const MODIFIER_BASE = /^\p{Emoji_Modifier_Base}/u;

const chars = (query: string, locale: "en" | "ru" = "en") =>
  searchEmoji(query, { locale }).items.map((i) => i.char);

describe("EMOJI_LIST data", () => {
  it("covers the nine Unicode groups in Unicode's order", () => {
    expect(EMOJI_GROUPS.map((g) => g.id)).toEqual([
      "smileys",
      "people",
      "animals",
      "food",
      "travel",
      "activity",
      "objects",
      "symbols",
      "flags",
    ]);
    for (const g of EMOJI_GROUPS) expect(EMOJI_LIST.some((e) => e.group === g.id)).toBe(true);
  });

  it("holds the whole Unicode list, not a hand-picked subset", () => {
    expect(EMOJI_LIST.length).toBeGreaterThan(1900);
    const countryFlags = EMOJI_LIST.filter((e) => /^\p{Regional_Indicator}{2}$/u.test(e.char));
    // 258 country flags up to Emoji 15, Sark (🇨🇶) in Emoji 16
    expect(countryFlags.length).toBe(259);
    for (const c of ["🫶", "🫠", "🤡", "💃", "💶", "🫡", "🤌", "🇰🇿", "🏴󠁧󠁢󠁳󠁣󠁴󠁿"]) {
      expect(findEmoji(c), c).toBeDefined();
    }
  });

  it("has no duplicate characters and no skin-tone variants as entries", () => {
    const seen = new Map<string, number>();
    for (const e of EMOJI_LIST) seen.set(e.char, (seen.get(e.char) ?? 0) + 1);
    expect([...seen].filter(([, n]) => n > 1).map(([c]) => c)).toEqual([]);
    expect(EMOJI_LIST.filter((e) => stripSkinTone(e.char) !== e.char)).toEqual([]);
  });

  it("gives every emoji an English and a Russian name and a version", () => {
    const bad = EMOJI_LIST.filter((e) => !e.name || !e.nameRu || !(e.version > 0));
    expect(bad.map((e) => e.char)).toEqual([]);
    // Russian names are Russian, except the few CLDR keeps Latin ("CD", "DVD", "ATM"…)
    const latin = EMOJI_LIST.filter((e) => e.group !== "flags" && !/[а-яё]/i.test(e.nameRu));
    expect(latin.length).toBeLessThan(15);
  });

  it("gives different emoji different Russian names where Unicode does", () => {
    expect(findEmoji("👍")?.nameRu).not.toBe(findEmoji("👆")?.nameRu);
    expect(findEmoji("✅")?.nameRu).not.toBe(findEmoji("✔️")?.nameRu);
  });

  it.skipIf(!RGI)("every entry up to Emoji 16 is a fully-qualified RGI emoji", () => {
    // Node's own Unicode data may lag the newest emoji version
    const bad = EMOJI_LIST.filter((e) => e.version <= 16 && !isRgi(e.char)).map((e) => e.char);
    expect(bad).toEqual([]);
  });

  it("only marks real Emoji_Modifier_Base characters as tone-able", () => {
    // Node's own Unicode data may lag the newest emoji version
    const bad = EMOJI_LIST.filter((e) => e.tone && e.version <= 16 && !MODIFIER_BASE.test(e.char));
    expect(bad.map((e) => e.char)).toEqual([]);
    expect(findEmoji("👍")).toMatchObject({ tone: true, version: 0.6, toneVersion: 1 });
    expect(findEmoji("🔥")).toMatchObject({ tone: false, toneVersion: 0 });
    // The handshake got its tones in Emoji 14, seven years after the emoji itself
    expect(findEmoji("🤝")).toMatchObject({ tone: true, version: 3, toneVersion: 14 });
  });
});

describe("skin tones", () => {
  it("lists the five Fitzpatrick modifiers after the default", () => {
    expect(SKIN_TONE_MODIFIERS.map((m) => m.codePointAt(0)?.toString(16))).toEqual([
      undefined,
      "1f3fb",
      "1f3fc",
      "1f3fd",
      "1f3fe",
      "1f3ff",
    ]);
  });

  it("puts the modifier right after the base code point", () => {
    expect(applySkinTone("👍", 3)).toBe("👍\u{1F3FD}");
    expect(applySkinTone("👩‍💻", 1)).toBe("👩\u{1F3FB}‍💻");
  });

  it("tones both people of a couple, not the handshake between them", () => {
    expect(applySkinTone("🧑‍🤝‍🧑", 2)).toBe("🧑\u{1F3FC}‍🤝‍🧑\u{1F3FC}");
    expect(applySkinTone("👩‍❤️‍👨", 4)).toBe("👩\u{1F3FE}‍❤️‍👨\u{1F3FE}");
  });

  it("drops the emoji presentation selector when toning (✌️ -> ✌🏽)", () => {
    expect(applySkinTone("✌️", 3)).toBe("✌\u{1F3FD}");
  });

  it("keeps the FE0F of the last ZWJ component (👩‍⚕️ + tone -> 👩🏽‍⚕️)", () => {
    expect(applySkinTone("👩‍⚕️", 3)).toBe("👩\u{1F3FD}‍⚕️");
  });

  it("replaces an existing tone and strips it for tone 0 / unknown tones", () => {
    expect(applySkinTone("👍\u{1F3FB}", 5)).toBe("👍\u{1F3FF}");
    expect(applySkinTone("👍\u{1F3FB}", 0)).toBe("👍");
    expect(applySkinTone("👍", 9)).toBe("👍");
    expect(applySkinTone("", 2)).toBe("");
  });

  it.skipIf(!RGI)("produces RGI sequences for every tone-able emoji up to Emoji 16", () => {
    const bad = EMOJI_LIST.filter((e) => e.tone && e.toneVersion <= 16)
      .flatMap((e) => [1, 2, 3, 4, 5].map((t) => applySkinTone(e.char, t)))
      .filter((s) => !isRgi(s));
    expect(bad).toEqual([]);
  });

  it("strips modifiers and finds toned or unqualified emoji", () => {
    expect(stripSkinTone("👍\u{1F3FE}")).toBe("👍");
    expect(findEmoji("👍\u{1F3FE}")?.name).toBe("thumbs up");
    expect(findEmoji("❤")?.char).toBe("❤️");
    expect(findEmoji("not an emoji")).toBeUndefined();
    expect(findEmoji("")).toBeUndefined();
  });
});

describe("longestEmoji", () => {
  it("finds the emoji with the most code points, with and without a skin tone", () => {
    // 👩‍❤️‍💋‍👨: two people, a heart with FE0F, a kiss mark and three joiners
    const plain = longestEmoji();
    expect(Array.from(plain)).toHaveLength(8);
    expect(plain).toBe("👩‍❤️‍💋‍👨");
    expect(EMOJI_LIST.every((e) => Array.from(e.char).length <= 8)).toBe(true);
    // A tone on each person adds two code points and drops nothing: the FE0F belongs to ❤
    const toned = longestEmoji(3);
    expect(Array.from(toned)).toHaveLength(10);
    expect(toned.length).toBe(15);
    expect(new TextEncoder().encode(toned).length).toBe(35);
    const tonedLengths = EMOJI_LIST.filter((e) => e.tone).map(
      (e) => Array.from(applySkinTone(e.char, 3)).length,
    );
    expect(Math.max(...tonedLengths)).toBe(10);
  });
});

describe("code points and HTML", () => {
  it("lists U+ code points, padded to 4 hex digits", () => {
    expect(toCodePoints("👩‍💻")).toBe("U+1F469 U+200D U+1F4BB");
    expect(toCodePoints("❤️")).toBe("U+2764 U+FE0F");
    expect(toCodePoints("A")).toBe("U+0041");
    expect(toCodePoints("")).toBe("");
  });

  it("writes HTML numeric references for every code point", () => {
    expect(toHtmlEntity("😀")).toBe("&#x1F600;");
    expect(toHtmlEntity("❤️")).toBe("&#x2764;&#xFE0F;");
    expect(toHtmlEntity("")).toBe("");
  });
});

describe("emojiVersionYear", () => {
  it("knows the year of every version in the catalogue", () => {
    const unknown = [...new Set(EMOJI_LIST.map((e) => e.version))].filter(
      (v) => emojiVersionYear(v) === 0,
    );
    expect(unknown).toEqual([]);
    expect(emojiVersionYear(0.6)).toBe(2010);
    expect(emojiVersionYear(14)).toBe(2021);
    expect(emojiVersionYear(99)).toBe(0);
  });
});

describe("versionSamples", () => {
  it("gives one drawable test emoji per version, newest first", () => {
    const samples = versionSamples();
    const versions = samples.map((s) => s.version);
    expect(versions).toEqual([...versions].sort((a, b) => b - a));
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions).toContain(0.6);
    for (const s of samples) expect(findEmoji(s.char)?.version).toBe(s.version);
    // A single code point is preferred to a sequence; flags are never the sample of 0.6
    const v14 = samples.find((s) => s.version === 14)?.char ?? "";
    expect(Array.from(v14.replace("\uFE0F", ""))).toHaveLength(1);
    expect(samples.find((s) => s.version === 0.6)?.char).not.toMatch(/\p{Regional_Indicator}/u);
  });
});

describe("searchEmoji", () => {
  it("returns everything for an empty query", () => {
    const r = searchEmoji("   ");
    expect(r.total).toBe(EMOJI_LIST.length);
    expect(r).toMatchObject({ group: "all", hidden: 0 });
  });

  it("finds popular emoji by their everyday names", () => {
    expect(chars("heart hands")[0]).toBe("🫶");
    expect(chars("melting")[0]).toBe("🫠");
    expect(chars("clown")[0]).toBe("🤡");
    expect(chars("dancer")).toContain("💃");
    expect(chars("euro")[0]).toBe("💶");
    expect(chars("salute")).toContain("🫡");
  });

  it("finds Russian everyday and seasonal words", () => {
    expect(chars("клоун", "ru")[0]).toBe("🤡");
    expect(chars("блестки", "ru")[0]).toBe("✨");
    expect(chars("дед мороз", "ru")).toContain("🎅");
    expect(chars("новый год", "ru")).toContain("🎄");
    expect(chars("мускул", "ru")[0]).toBe("💪");
    expect(chars("рубль", "ru").length).toBeGreaterThan(0);
  });

  it("treats е and ё as one letter on both sides", () => {
    expect(chars("елка", "ru")).toContain("🎄");
    expect(chars("ёлка", "ru")).toEqual(chars("елка", "ru"));
    expect(chars("слезы", "ru")).toEqual(chars("слёзы", "ru"));
    expect(chars("слезы", "ru")).toContain("😂");
    expect(chars("блёстки", "ru")[0]).toBe("✨");
  });

  it("matches word beginnings, not the middle of a word", () => {
    // тарЕЛКА, стрЕЛКА; chrisTMas, deparTMent
    expect(chars("елка", "ru")).not.toContain("🛸");
    expect(chars("елка", "ru")).not.toContain("⬆️");
    expect(chars("tm")[0]).toBe("™️");
    for (const c of ["🎄", "🏬", "🎅"]) expect(chars("tm")).not.toContain(c);
    expect(chars("trans").slice(0, 4).sort()).toEqual(["⚧️", "🌈", "🏳️‍⚧️", "🏳️‍🌈"].sort());
    expect(chars("trans ")).not.toContain("🚌");
    expect(chars("сер", "ru")).toContain("❤️");
  });

  it("drops longer words once the word is finished by a space", () => {
    expect(chars("череп ", "ru")).toContain("💀");
    expect(chars("череп ", "ru")).not.toContain("🐢");
    expect(chars("cat ")).toContain("🐈");
    expect(chars("cat ")).not.toContain("🐛");
    expect(chars("cry ")).not.toContain("🔮");
    expect(chars("ок ", "ru").length).toBeLessThan(10);
    // Only the word being typed keeps them: an earlier word must match whole
    expect(chars("cat face")).not.toContain("🐛");
  });

  it("keeps words that start with the word being typed after the whole-word matches", () => {
    const ranksAfter = (query: string, locale: "en" | "ru", whole: string, longer: string) => {
      const list = chars(query, locale);
      expect(list, `${query}: ${whole}`).toContain(whole);
      expect(list, `${query}: ${longer}`).toContain(longer);
      expect(list.indexOf(longer), query).toBeGreaterThan(list.indexOf(whole));
    };
    ranksAfter("birth", "en", "🍼", "🎂");
    ranksAfter("hear", "en", "👂", "❤️");
    ranksAfter("раке", "ru", "🦀", "🚀");
    ranksAfter("cat", "en", "😿", "🐛");
    ranksAfter("череп", "ru", "🏴‍☠️", "🐢");
    expect(chars("fi")).toContain("🔥");
    expect(chars("ко", "ru").length).toBeGreaterThan(5);
    // A few rows of them, not every word that starts with two letters
    expect(searchEmoji("ок", { locale: "ru" }).total).toBeLessThan(40);
    expect(chars("nail")[0]).toBe("💅");
    expect(chars("cry").indexOf("🔮")).toBeGreaterThan(chars("cry").indexOf("😢"));
  });

  it("finds holidays and everyday words in both languages", () => {
    for (const c of ["🎄", "🎆", "🎇", "🥂", "🎉"]) expect(chars("new year"), c).toContain(c);
    for (const c of ["🥚", "🐣", "🐰"]) expect(chars("пасха", "ru"), c).toContain(c);
    for (const c of ["🌸", "🌹", "🌷"]) expect(chars("цветы", "ru").slice(0, 10), c).toContain(c);
    expect(chars("8 марта", "ru")).toContain("🌷");
    expect(chars("класс", "ru")[0]).toBe("👍");
  });

  it("ranks the emoji a word means first, before emoji that only have it in the name", () => {
    expect(chars("car")[0]).toBe("🚗");
    expect(chars("машина", "ru")[0]).toBe("🚗");
    expect(chars("moon")[0]).toBe("🌙");
    expect(chars("луна", "ru")[0]).toBe("🌙");
    expect(chars("8")[0]).toBe("8️⃣");
    // Colours share the stem «цвет» with «цветы»; the flowers come first
    const flowers = chars("цветы", "ru");
    expect(flowers.indexOf("🟥")).toBeGreaterThan(flowers.indexOf("🌷"));
  });

  it("does not join different words through a three-letter stem", () => {
    // «евро» and «еврей» both cut to «евр»
    expect(chars("евро", "ru")[0]).toBe("💶");
    expect(chars("евро", "ru")).not.toContain("✡️");
    // ...while the forms of short words still meet
    expect(chars("руки", "ru")).toContain("🙏");
    expect(chars("кота", "ru")).toContain("😺");
  });

  it("matches other forms of a word", () => {
    expect(chars("кошки", "ru")).toContain("🐈");
    expect(chars("hearts")).toContain("❤️");
  });

  it("ranks the emoji the query names first", () => {
    expect(chars("fire")[0]).toBe("🔥");
    expect(chars("огонь", "ru")[0]).toBe("🔥");
    expect(chars("сердце", "ru")[0]).toBe("❤️");
    expect(chars("heart")[0]).toBe("❤️");
    expect(chars("палец вверх", "ru")[0]).toBe("👍");
    expect(chars("победа", "ru").slice(0, 2)).toContain("✌️");
    expect(chars("thumbs up")[0]).toBe("👍");
    expect(chars("red heart")[0]).toBe("❤️");
  });

  it("finds digits, emoticons and shortcodes", () => {
    expect(chars("100")[0]).toBe("💯");
    expect(chars(":)")[0]).toBe("🙂");
    expect(chars("+1")[0]).toBe("👍");
    expect(chars("<3")[0]).toBe("❤️");
    expect(chars(":)", "ru")[0]).toBe("🙂");
  });

  it("finds an emoji by the emoji itself or by its code point", () => {
    expect(chars("😀")).toEqual(["😀"]);
    expect(chars("👍🏽")).toEqual(["👍"]);
    expect(chars("U+1F600")).toEqual(["😀"]);
    expect(chars("u+200d")).toContain("👩‍💻");
  });

  it("keeps the other language searchable", () => {
    expect(chars("fire", "ru")[0]).toBe("🔥");
    expect(chars("огонь")).toContain("🔥");
  });

  it("matches a repeated word once but counts it every time it was typed", () => {
    const once = chars("red heart");
    expect(chars("red red heart").sort()).toEqual([...once].sort());
    const long = searchEmoji("heart ".repeat(20_000));
    // The pasted text ends in a space, so "heart" counts as a finished word
    expect(long.total).toBe(searchEmoji("heart ").total);
    expect(long.items[0].char).toBe(searchEmoji("heart").items[0].char);
    expect(searchEmoji(`${" ".repeat(40_000)}fire`).items[0].char).toBe("🔥");
  });

  it("stays fast on a long pasted text of distinct words", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `word${i}`).join(" ");
    const started = performance.now();
    expect(searchEmoji(`heart ${text}`).total).toBe(0);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("requires every word to match (AND) and ignores case", () => {
    expect(searchEmoji("thumbs zzzz").total).toBe(0);
    expect(chars("FIRE")[0]).toBe("🔥");
  });

  it("filters by group and limits results while reporting the total", () => {
    const flags = searchEmoji("", { group: "flags" });
    expect(flags.items.every((i) => i.group === "flags")).toBe(true);
    expect(searchEmoji("", { group: "flags", limit: 3 })).toMatchObject({ total: flags.total });
    expect(searchEmoji("", { group: "flags", limit: 3 }).items).toHaveLength(3);
    expect(searchEmoji("fire", { group: "flags" }).total).toBe(0);
    expect(searchEmoji("россия", { locale: "ru", group: "flags" }).items[0].char).toBe("🇷🇺");
  });

  it("applies the requested tone only to tone-able emoji, clamping the tone", () => {
    const thumbs = searchEmoji("thumbs up", { tone: 2 }).items[0];
    expect(thumbs).toMatchObject({ char: "👍\u{1F3FC}", base: "👍", tone: true, version: 1 });
    expect(searchEmoji("fire", { tone: 2 }).items[0].char).toBe("🔥");
    expect(searchEmoji("thumbs up", { tone: 42 }).items[0].char).toBe("👍\u{1F3FF}");
    expect(searchEmoji("thumbs up", { tone: Number.NaN }).items[0].char).toBe("👍");
  });

  it("leaves out emoji newer than the device can draw and counts them", () => {
    const all = searchEmoji("face");
    const old = searchEmoji("face", { maxVersion: 12 });
    expect(old.items.every((i) => i.version <= 12)).toBe(true);
    expect(old.total + old.hidden).toBe(all.total);
    expect(old.hidden).toBeGreaterThan(0);
    expect(searchEmoji("melting", { maxVersion: 12 })).toMatchObject({ total: 0, hidden: 1 });
  });

  it("shows the plain emoji when its skin tone is newer than the device can draw", () => {
    const shake = searchEmoji("handshake", { tone: 3, maxVersion: 13 }).items[0];
    expect(shake).toMatchObject({ char: "🤝", version: 3 });
    const toned = searchEmoji("handshake", { tone: 3, maxVersion: 14 }).items[0];
    expect(toned).toMatchObject({ char: "🤝\u{1F3FD}", version: 14 });
  });

  it("returns nothing for gibberish without throwing", () => {
    expect(searchEmoji("qqqxxxzzz")).toMatchObject({ items: [], total: 0 });
    expect(() => searchEmoji("(.*[")).not.toThrow();
    expect(() => searchEmoji("%%% ,,, ¿")).not.toThrow();
  });
});
