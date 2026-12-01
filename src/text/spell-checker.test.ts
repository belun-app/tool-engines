import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { EN_EXTRA_WORDS, EN_FIXES, EN_MODERN_WORDS } from "./_en-words.js";
import { Hunspell } from "./_hunspell.js";
import { RU_FIXES, RU_INVARIABLE, RU_MODERN_WORDS, RU_OBSOLETE } from "./_ru-words.js";
import { Slips } from "./_spell-slips.js";
import { formatFrequencies, parseFrequencies } from "./_word-frequency.js";
import {
  type Clock,
  MAX_SUGGEST_LENGTH,
  type Proposal,
  type Speller,
  applyFixes,
  checkRules,
  checkSpelling,
  checkText,
  createSpeller,
  languagesIn,
  tokenize,
} from "./spell-checker.js";

/**
 * The real en_US and ru_RU Hunspell dictionaries, from the unmodified npm packages
 * dictionary-en@4.0.0 and dictionary-ru@3.0.0 (dev dependencies). The suite that needs
 * them is skipped when they are not installed.
 */
const dictPath = (lang: string, ext: string): string =>
  fileURLToPath(new URL(`../../node_modules/dictionary-${lang}/index.${ext}`, import.meta.url));
const haveDicts = ["en", "ru"].every(
  (lang) => existsSync(dictPath(lang, "aff")) && existsSync(dictPath(lang, "dic")),
);
const dict = (lang: string, ext: string) => readFileSync(dictPath(lang, ext), "utf8");

/** A fake clock that moves forward by `step` ms every time it is read, and counts reads. */
function steppingClock(step = 1): Clock & { reads: number } {
  let t = 0;
  const clock = Object.assign(
    () => {
      clock.reads++;
      t += step;
      return t;
    },
    { reads: 0 },
  );
  return clock;
}

/** Wraps a speller to count the words it works out corrections for. */
function countingSpeller(inner: Speller): Speller & { suggestCalls: number } {
  const wrapped = {
    lang: inner.lang,
    suggestCalls: 0,
    correct: (word: string) => inner.correct(word),
    suggest: (word: string, max?: number, deadline?: number, now?: Clock) =>
      inner.suggest(word, max, deadline, now),
    nameFixes: (word: string, max?: number) => inner.nameFixes(word, max),
    propose: (word: string, max?: number, deadline?: number, now?: Clock) => {
      wrapped.suggestCalls++;
      return inner.propose(word, max, deadline, now);
    },
  };
  return wrapped;
}

/** Frequency list text from band → words; enough words for the sentences below. */
const bands = (list: Record<number, string>): string =>
  formatFrequencies(
    new Map(
      Object.entries(list).flatMap(([band, words]) =>
        words.split(" ").map((w): [string, number] => [w, 32768 / 2 ** Number(band)]),
      ),
    ),
  );
const FREQUENT = {
  en: bands({
    0: "the",
    6: "because world police their receive",
    7: "stop don't john",
    8: "store star story college wednesday",
    9: "policy February America March definitely",
    10: "guests government recommend Monday October weather",
    12: "colleague Jon Melanie stir",
    13: "goats Amelia",
  }),
  ru: bands({
    1: "не",
    5: "сказал здесь сейчас",
    6: "сделать делать знаю России",
    7: "помощь помощи помочь прошло",
    8: "дела пошёл пришёл Москве делаешь понять",
    9: "хорошая дело всего феврале",
    10: "привет молоко пришло дала собаки Москвы помог",
    11: "пошло",
    12: "считать небо Петербурге нельзя",
    13: "жёлтый дал",
  }),
};

describe("Hunspell reader (synthetic dictionary)", () => {
  const aff = [
    "SET UTF-8",
    "TRY esiarntolcdug",
    "NOSUGGEST !",
    "ONLYINCOMPOUND c",
    "PFX U Y 1",
    "PFX U 0 un .",
    "SFX S Y 2",
    "SFX S y ies [^aeiou]y",
    "SFX S 0 s [^y]",
    "SFX D Y 2",
    "SFX D 0 d e",
    "SFX D 0 ed [^e]",
  ].join("\n");
  const dic = ["5", "city/S", "bake/DS", "lock/UDS", "1th/c", "darn/!"].join("\n");
  const h = new Hunspell(aff, dic);

  it("accepts stems and suffixed forms whose condition matches", () => {
    for (const w of ["city", "cities", "bake", "baked", "bakes", "lock", "locked", "locks"]) {
      expect(h.check(w), w).toBe(true);
    }
    expect(h.check("citys")).toBe(false); // condition [^y] fails
    expect(h.check("bakeed")).toBe(false);
  });

  it("combines a prefix and a suffix only when both allow cross products", () => {
    expect(h.check("unlock")).toBe(true);
    expect(h.check("unlocked")).toBe(true);
    expect(h.check("unbake")).toBe(false); // bake has no U flag
  });

  it("honours ONLYINCOMPOUND and NOSUGGEST", () => {
    expect(h.check("1th")).toBe(false);
    expect(h.check("darn")).toBe(true);
    expect(h.suggestable("darn")).toBe(false);
    expect(h.suggestable("city")).toBe(true);
  });
});

describe.skipIf(!haveDicts)("spell checker with the real en_US and ru_RU dictionaries", () => {
  let en: Speller;
  let ru: Speller;
  let both: { en: Speller; ru: Speller };
  const marks = (text: string) => checkSpelling(text, both).misspelled.map((m) => m.word);

  beforeAll(() => {
    en = createSpeller("en", dict("en", "aff"), dict("en", "dic"), FREQUENT.en);
    ru = createSpeller("ru", dict("ru", "aff"), dict("ru", "dic"), FREQUENT.ru);
    both = { en, ru };
  });

  it("does not flag ordinary English prose", () => {
    const prose =
      "The weather was beautiful yesterday, so we walked through the park and talked about our plans. " +
      "She opened the email, read it carefully, and replied to her colleague with a short summary " +
      "of the meeting. Thanks for the visit today; my computer and my dog say hello. The children " +
      "were running happily while their parents wondered whether the unhappy neighbors had left.";
    expect(marks(prose)).toEqual([]);
  });

  it("flags classic English typos with the right first suggestion", () => {
    const r = checkSpelling("I recieve teh package tomorow and it was definately great.", both);
    expect(r.misspelled.map((m) => [m.word, m.suggestions[0]])).toEqual([
      ["recieve", "receive"],
      ["teh", "the"],
      ["tomorow", "tomorrow"],
      ["definately", "definitely"],
    ]);
    expect(en.suggest("dont")[0]).toBe("don't");
    expect(en.suggest("alot")[0]).toBe("a lot");
    expect(en.suggest("wrold")[0]).toBe("world");
    expect(en.suggest("becuase")[0]).toBe("because");
    for (const s of ["helo", "freind", "teh"]) expect(en.suggest(s).length).toBeLessThanOrEqual(3);
  });

  it("checks Russian text and suggests the right word", () => {
    const r = checkSpelling("Превет, как дила? Сегодня харошая погода, я пашол гулять.", both);
    expect(r.misspelled.map((m) => m.word)).toEqual(["Превет", "дила", "харошая", "пашол"]);
    expect(r.checkedWords).toBe(9);
    const first = Object.fromEntries(r.misspelled.map((m) => [m.word, m.suggestions]));
    expect(first.Превет[0]).toBe("Привет");
    expect(first.дила).toContain("дела");
    expect(first.харошая[0]).toBe("хорошая");
    expect(first.пашол[0]).toBe("пошёл");
    expect(ru.suggest("малако")[0]).toBe("молоко");
    expect(ru.suggest("сабака")[0]).toBe("собака");
  });

  it("treats ё and е alike and knows hyphenated particles", () => {
    expect(marks("Ещё ёлка, еще елка. Кто-то что-нибудь сказал по-русски, кое-где.")).toEqual([]);
  });

  it("checks the first word of a sentence but leaves names mid-sentence alone", () => {
    expect(marks("Teh cat sat on the mat. Recieve it.")).toEqual(["Teh", "Recieve"]);
    expect(marks("We met Gwendolyn and Zarkowski in Kyiv.")).toEqual([]);
    expect(marks("Мы встретили Гвендолин в Тбилиси.")).toEqual([]);
  });

  it("skips URLs, e-mail addresses, numbers, short words, abbreviations", () => {
    expect(marks("Please visit https://example.com today or mail john@example.org.")).toEqual([]);
    expect(marks("Open belun.app or www.example.org/path?q=1 now.")).toEqual([]);
    expect(marks("ab xz 123abc 4th 2026 don't teh")).toEqual(["teh"]);
    expect(marks("The GDPR and NASA rules, ГОСТ and iPhone.")).toEqual([]);
  });

  it("keeps accented words whole and reports exact offsets", () => {
    expect(marks("The café sent my résumé.")).toEqual([]);
    const r = checkSpelling("-teh- word", both);
    expect(r.misspelled[0]).toMatchObject({ word: "teh", offset: 1, length: 3 });
    const t = "x «харошая» y";
    const m = checkSpelling(t, both).misspelled[0];
    expect(t.slice(m.offset, m.offset + m.length)).toBe("харошая");
  });

  it("checks each part of an unknown hyphenated word", () => {
    const r = checkSpelling("a well-knwon fact", both);
    expect(r.misspelled.map((m) => m.word)).toEqual(["knwon"]);
    expect(r.misspelled[0].offset).toBe(7);
  });

  it("counts words of a language without a dictionary as skipped, not as correct", () => {
    const r = checkSpelling("Привет мир and hello", { en });
    expect(r).toMatchObject({ misspelledCount: 0, checkedWords: 2, skippedWords: 2 });
    // Russian words with no Russian speller are "not loaded", not "other alphabets": the
    // caller can say the dictionary failed instead of blaming the text.
    expect(r.unloaded).toEqual({ ru: 2 });
    expect(checkSpelling("Привет 你好 hello", { en }).unloaded).toEqual({ ru: 1 });
    expect(languagesIn("Привет and hello")).toEqual(["en", "ru"]);
    expect(languagesIn("123 !!!")).toEqual([]);
  });

  it("ranks by what people mistype and how common the word is", () => {
    const first = (words: string, speller: Speller) =>
      words.split(" ").map((w) => speller.suggest(w, 1)[0]);
    expect(first("дила пришол помощ делаеш щитать зделать скозал сечас жолтый", ru)).toEqual(
      "дела пришёл помощь делаешь считать сделать сказал сейчас жёлтый".split(" "),
    );
    expect(first("Спосибо Ничо комне чегото што", ru)).toEqual([
      "Спасибо",
      "Ничего",
      "ко мне",
      "чего-то",
      "что",
    ]);
    // Two slips away, and one of them further than the cheap kinds.
    expect(first("goverment Wensday wensday collegue", en)).toEqual([
      "government",
      "Wednesday",
      "Wednesday",
      "colleague",
    ]);
    expect(en.suggest("stor", 3)).toContain("store");
    // Without the list the same word still gets suggestions.
    const bare = createSpeller("en", dict("en", "aff"), dict("en", "dic"));
    expect(bare.suggest("recieve", 1)).toEqual(["receive"]);
  });

  it("spells with ё what people write with ё", () => {
    expect(ru.suggest("пашол")[0]).toBe("пошёл");
    expect(ru.suggest("нибо")[0]).toBe("небо");
  });

  it("is sure only when one word stands out", () => {
    for (const w of ["teh", "recieve", "definately", "wensday", "goverment"]) {
      expect(en.propose(w).sure, w).toBe(true);
    }
    for (const w of ["policey", "goasts", "stor"]) expect(en.propose(w).sure, w).toBe(false);
    for (const w of ["Превет", "пришол", "дила", "помощ", "комне", "Спосибо"]) {
      expect(ru.propose(w).sure, w).toBe(true);
    }
    expect(ru.propose("учица").sure).toBe(false); // учиться or учится
    expect(en.propose("x".repeat(MAX_SUGGEST_LENGTH + 1))).toEqual({
      suggestions: [],
      sure: false,
    });
  });

  it("applyFixes leaves a guess to the reader and corrects the rest", () => {
    const fix = (text: string) => applyFixes(text, checkText(text, both).issues);
    expect(fix("I went to teh stor to by sum bred.")).toBe("I went to the stor to by sum bred.");
    expect(fix("Превет, как дила? Он пришол.")).toBe("Привет, как дела? Он пришёл.");
    const r = checkText("teh stor", both).issues;
    expect(r.map((i) => i.unsure ?? false)).toEqual([false, true]);
  });

  it("flags a capitalised word inside a sentence one slip away from a known name", () => {
    const r = checkSpelling(
      "We will meet on Wensday in Febuary, said Jhon from the Untied States of Amercia.",
      both,
    );
    expect(r.misspelled.map((m) => [m.word, m.suggestions[0], m.unsure ?? false])).toEqual([
      ["Wensday", "Wednesday", false],
      ["Febuary", "February", false],
      ["Jhon", "John", true],
      ["Amercia", "America", true],
    ]);
    const s = checkSpelling(
      "Мы встретимся в Маскве в Феврале, сказал Иван из Расии, он был в Санкт-Питербурге.",
      both,
    );
    expect(s.misspelled.map((m) => [m.word, m.suggestions[0]])).toEqual([
      ["Маскве", "Москве"],
      ["Расии", "России"],
      ["Питербурге", "Петербурге"],
    ]);
    // A long common word with a capital letter: «the Goverment», not a name.
    expect(marks("We wrote to the Govenrment today.")).toEqual(["Govenrment"]);
  });

  it("leaves real names alone", () => {
    expect(
      marks("He met Merkel, Zelensky, Sorokin, Fernandes, Kowalski, Bakar and Thunberg."),
    ).toEqual([]);
    expect(marks("Мы видели, как Байден, Собянин, Коваленко и Меркель вошли.")).toEqual([]);
    expect(marks("В музее Киево-Печерской лавры и в Ямало-Ненецком округе.")).toEqual([]);
    expect(marks("The team of Mirek, Janos, Wren and Dorota won.")).toEqual([]);
  });

  it("knows everyday words the dictionaries miss; leaves оффлайн to be corrected", () => {
    expect(
      marks(
        "The backend and the frontends use a config, microservices, webpages and tooltips. Crypto " +
          "vloggers livestreamed? No: the vlogs, the influencer's podcasters, upvoted and rebranded.",
      ),
    ).toEqual(["livestreamed"]);
    expect(
      marks(
        "Этот риелтор и риелторы, сторис, Яндекс и Сбер, в Яндексе, Беларусь, из Беларуси, " +
          "банкоматов, геймплея, цифровизации, госуслугами, медучреждениях, умён, офлайна.",
      ),
    ).toEqual([]);
    expect(
      checkSpelling("оффлайн, блоггер и шоппинг", both).misspelled.map((m) => m.suggestions[0]),
    ).toEqual(["офлайн", "блогер", "шопинг"]);
    expect(ru.suggest("риэлторы")[0]).toBe("риелторы");
    expect(RU_OBSOLETE.every((w) => !ru.correct(w))).toBe(true);
  });

  it("every English addition is known; its corrections are for misspellings only", () => {
    const stems = new Set(
      dict("en", "dic")
        .split("\n")
        .map((line) => line.split("/")[0].trim()),
    );
    for (const [like, words] of Object.entries(EN_MODERN_WORDS)) {
      expect(stems.has(like), like).toBe(true);
      for (const word of words.split(" ")) expect(en.correct(word), word).toBe(true);
    }
    for (const word of EN_EXTRA_WORDS) expect(en.correct(word), word).toBe(true);
    for (const [wrong, fixes] of Object.entries(EN_FIXES)) {
      expect(en.correct(wrong), wrong).toBe(false);
      expect(en.suggest(wrong, 1), wrong).toEqual([fixes[0]]);
      for (const part of fixes[0].split(" ")) expect(en.correct(part), part).toBe(true);
    }
  });

  it("returns an empty result for empty and whitespace-only input", () => {
    for (const input of ["", "   ", "\n\t"]) {
      expect(checkSpelling(input, both)).toEqual({
        misspelled: [],
        misspelledCount: 0,
        checkedWords: 0,
        skippedWords: 0,
        unloaded: {},
      });
    }
  });

  it("checks a 5000-word article and works out each unknown word's suggestions once", () => {
    const para =
      "The weather was beautiful yesterday, so we walked through the park and talked about our plans for the summer holidays. Teh end. ";
    const text = para.repeat(Math.ceil(5000 / para.split(/\s+/).length));
    const counted = countingSpeller(en);
    const r = checkSpelling(text, { en: counted, ru });
    expect(r.checkedWords).toBeGreaterThan(4500);
    expect(new Set(r.misspelled.map((m) => m.word))).toEqual(new Set(["Teh"]));
    expect(r.misspelled.length).toBeGreaterThan(30);
    expect(counted.suggestCalls).toBe(1);
    // A shared cache carries the suggestions over to the next check.
    const cache = new Map<string, Proposal>();
    checkSpelling("Teh end.", { en: counted }, { cache });
    checkSpelling("Teh end.", { en: counted }, { cache });
    expect(counted.suggestCalls).toBe(2);
  });

  it("leaves suggestions pending once the deadline has passed", () => {
    const clock = steppingClock();
    const r = checkSpelling("qwzxv plorfk", both, { deadline: 0, now: clock });
    expect(r.misspelled.map((m) => m.pending)).toEqual([true, true]);
    expect(r.misspelled.every((m) => m.suggestions.length === 0)).toBe(true);
  });

  it("stops suggesting at the deadline instead of searching exhaustively", () => {
    const word = "переквалифицировавшимисями";
    // Without a deadline the search never reads the clock.
    const idle = steppingClock();
    expect(ru.suggest("малако", 3, undefined, idle)[0]).toBe("молоко");
    expect(idle.reads).toBe(0);
    // The clock moves 1 ms per read and is read once every 500 lookups, so a 30 ms budget
    // allows about 31 reads before the search gives up and returns what it has.
    const clock = steppingClock();
    const quick = ru.suggest(word, 3, 30, clock);
    expect(clock.reads).toBeGreaterThan(0);
    expect(clock.reads).toBeLessThanOrEqual(31);
    expect(quick.length).toBeLessThanOrEqual(3);
    // Stopped before every likely word was seen, the first suggestion is a guess.
    expect(ru.propose("симпотичный").sure).toBe(true);
    expect(ru.propose("симпотичный", 3, -1, steppingClock()).sure).toBe(false);
    // A deadline already passed stops at the first look at the clock.
    const late = steppingClock();
    ru.suggest("пеереобрзоватльный", 3, -1, late);
    expect(late.reads).toBe(1);
  });

  it("caps the time spent on one word with suggestTimeoutMs", () => {
    const clock = steppingClock();
    const r = checkSpelling("переквалифицировавшимисями", both, {
      suggestTimeoutMs: 30,
      now: clock,
    });
    // One read to set the word's deadline, then at most one per 500 lookups until it passes.
    expect(clock.reads).toBeLessThanOrEqual(32);
    expect(r.misspelled).toHaveLength(1);
    expect(r.misspelled[0].pending).toBeUndefined();
  });

  it("knows words younger than the dictionary in every form", () => {
    expect(
      marks(
        "Нейросетями, маркетплейсов, подкасте, смартфонам, флешек, соцсетях, криптовалютой, " +
          "вайфаем, мерчем, видеозвонков, самозанятых, кликабельного, гуглим, забанили, запощу, " +
          "лайкнут, сервисы, нейросетевой, капучино, офлайн, айти.",
      ),
    ).toEqual([]);
    expect(ru.correct("нейросетью")).toBe(true);
    expect(ru.correct("нейросетьями")).toBe(false);
  });

  it("every borrowed word is known, and so is the stem it borrows from", () => {
    const stems = new Set(
      dict("ru", "dic")
        .split("\n")
        .map((line) => line.split("/")[0].trim()),
    );
    for (const [like, words] of Object.entries(RU_MODERN_WORDS)) {
      expect(stems.has(like), like).toBe(true);
      for (const word of words.split(" ")) expect(ru.correct(word), word).toBe(true);
    }
    for (const word of RU_INVARIABLE) expect(ru.correct(word), word).toBe(true);
  });

  it("puts the listed correction first; the list holds only misspellings", () => {
    for (const [wrong, fixes] of Object.entries(RU_FIXES)) {
      expect(ru.correct(wrong), wrong).toBe(false);
      expect(ru.suggest(wrong, 1), wrong).toEqual([fixes[0]]);
      for (const word of fixes[0].match(/[а-яё-]{3,}/gi) ?? []) {
        for (const part of word.split("-")) {
          if (part.length > 2) expect(ru.correct(part) || part === "нибудь", part).toBe(true);
        }
      }
    }
    expect(ru.suggest("Вообщем", 1)).toEqual(["В общем"]);
    expect(ru.suggest("НЕЗНАЮ", 1)).toEqual(["НЕ ЗНАЮ"]);
  });

  it("never flags the user's own words, whatever the case", () => {
    const ignore = new Set(["харошая", "кросс-бординг"]);
    const r = checkSpelling("Харошая харошая погада, кросс-бординг", both, { ignore });
    expect(r.misspelled.map((m) => m.word)).toEqual(["погада"]);
  });

  it("checkText merges spelling and rules without overlaps", () => {
    const text =
      "Здраствуйте! Мне нравиться ваш сайт , но я незнаю , как быть в течении дня. Найдите cлово.";
    const r = checkText(text, both);
    expect(r.issues.map((i) => [i.rule, i.text])).toEqual([
      ["spelling", "Здраствуйте"],
      ["tsya-person", "нравиться"],
      ["space-before", " ,"],
      ["spelling", "незнаю"],
      ["space-before", " ,"],
      ["case", "в течении"],
      ["homoglyph", "cлово"],
    ]);
    const fixed = applyFixes(text, r.issues);
    expect(fixed).toBe(
      "Здравствуйте! Мне нравится ваш сайт, но я не знаю, как быть в течение дня. Найдите слово.",
    );
    expect(checkText(fixed, both).issues).toEqual([]);
    for (const i of r.issues) expect(text.slice(i.offset, i.offset + i.length)).toBe(i.text);
  });

  it("checkText reuses rule findings and keeps web addresses untouched", () => {
    const text = "Смотри https://example.com/a,,b и почту a..b@mail.ru в течении часа";
    const rules = checkRules(text, both);
    expect(rules.map((i) => i.rule)).toEqual(["case"]);
    expect(checkText(text, both, { rules }).issues.map((i) => i.rule)).toContain("case");
    expect(checkText(text, both, { rules: [] }).issues.filter((i) => i.rule === "case")).toEqual(
      [],
    );
  });

  it("checkText marks spelling without suggestions yet as pending", () => {
    const r = checkText("qwzxv", both, { deadline: 0, now: steppingClock() });
    expect(r.issues[0]).toMatchObject({ rule: "spelling", pending: true, suggestions: [] });
  });

  it("checkText works with no dictionary at all", () => {
    const r = checkText("Матч отменили из за дождя", {});
    expect(r.checkedWords).toBe(0);
    expect(r.unloaded).toEqual({ ru: 5 });
    expect(r.issues.map((i) => i.rule)).toEqual(["hyphen"]);
  });

  it("gives no suggestions for a word longer than MAX_SUGGEST_LENGTH", () => {
    const long = "qwerty".repeat(Math.ceil((MAX_SUGGEST_LENGTH + 1) / 6));
    expect(en.suggest(long)).toEqual([]);
    const r = checkSpelling(`Hello ${long} world`, { en });
    expect(r.misspelled).toEqual([
      { word: long, offset: 6, length: long.length, suggestions: [], lang: "en" },
    ]);
  });

  it("checks a single 40 000-letter token without stalling", () => {
    const r = checkSpelling("x".repeat(40_000), both);
    expect(r.misspelledCount).toBe(1);
    expect(r.misspelled[0].suggestions).toEqual([]);
  }, 20_000);

  it("tokenizes words with apostrophes and hyphens, never digits", () => {
    expect(tokenize("don't rock-n-roll 3rd O’Neil").map((t) => t.word)).toEqual([
      "don't",
      "rock-n-roll",
      "O’Neil",
    ]);
  });
});

describe("tokenize: URLs, e-mail addresses and domain names", () => {
  const words = (text: string) => tokenize(text).map((t) => t.word);

  it("blanks URLs, addresses and domains wherever they start in a run", () => {
    expect(words("see https://example.com/a-b?q=1 now")).toEqual(["see", "now"]);
    expect(words("mail john.doe@mail.example.org today")).toEqual(["mail", "today"]);
    expect(words("open belun.app or WWW.Example.ORG")).toEqual(["open", "or"]);
    // A domain that starts after a hyphen or right after a non-ASCII letter.
    expect(words("-foo.com мойsite.com")).toEqual(["мой"]);
    // The first "." + TLD ending is not the end: the longest dotted name is blanked.
    expect(words("a sub.example.com.ru b")).toEqual(["a", "b"]);
    // Text after the last TLD of a dotted run stays readable.
    expect(words("x.com-tail")).toEqual(["tail"]);
    expect(words("a@b.c@x.com")).toEqual([]);
    expect(words("zzz-http://x.y")).toEqual(["zzz"]);
  });

  it("keeps offsets of words after a blanked URL", () => {
    const t = tokenize("https://x.org and word");
    expect(t.map((x) => [x.word, x.offset])).toEqual([
      ["and", 14],
      ["word", 18],
    ]);
  });

  it("handles long runs that look almost like names in linear time", () => {
    const n = 40_000;
    for (const text of [
      "a".repeat(n),
      "a-".repeat(n / 2),
      "a.".repeat(n / 2),
      `x.com${".a".repeat(n / 2)}`,
      "a@".repeat(n / 2),
      `${"я".repeat(n)}.com`,
    ]) {
      expect(Array.isArray(tokenize(text))).toBe(true);
    }
    const tail = tokenize(`x.com${"-a".repeat(1000)}`);
    expect(tail.map((t) => [t.offset, t.word.length])).toEqual([[6, 1999]]);
  }, 20_000);
});

describe("word-frequency lists", () => {
  it("reads back what it writes, one band per line", () => {
    const text = formatFrequencies(
      new Map([
        ["the", 60000],
        ["of", 32768],
        ["cat", 1],
        ["Paris", 16384],
      ]),
    );
    expect(text.split("\n").slice(0, 2)).toEqual(["of the", "Paris"]);
    expect([...parseFrequencies(text)]).toEqual([
      ["of", 0],
      ["the", 0],
      ["Paris", 1],
      ["cat", 15],
    ]);
    expect(parseFrequencies("").size).toBe(0);
  });
});

describe("slip costs", () => {
  const ru = new Slips("ru");
  const en = new Slips("en");
  const none = Number.POSITIVE_INFINITY;

  it("agrees with the cost of each single slip", () => {
    expect(en.distance("teh", "the", 9)).toBeCloseTo(en.swap(1));
    expect(en.distance("wierd", "weird", 9)).toBeCloseTo(en.swap(1));
    expect(en.distance("tomorow", "tomorrow", 9)).toBeCloseTo(en.missing("tomorow", 5, "r"));
    expect(en.distance("untill", "until", 9)).toBeCloseTo(en.extra("untill", 5));
    expect(ru.distance("сабака", "собака", 9)).toBeCloseTo(ru.wrong("сабака", 1, "о"));
    expect(ru.distance("помощ", "помощь", 9)).toBeCloseTo(ru.missing("помощ", 5, "ь"));
    expect(ru.distance("еще", "ещё", 9)).toBe(0);
  });

  it("prices the typical slips below the others", () => {
    expect(ru.wrong("пришол", 4, "ё")).toBeLessThan(ru.wrong("сабака", 1, "о"));
    expect(ru.wrong("сабака", 1, "о")).toBeLessThan(ru.wrong("сабака", 1, "у"));
    expect(en.wrong("czt", 1, "a")).toBeLessThan(en.wrong("cpt", 1, "a"));
    expect(en.missing("stor", 4, "e")).toBeLessThan(en.missing("stor", 4, "k"));
    expect(en.wrong("sat", 0, "b")).toBeGreaterThan(en.wrong("asat", 1, "b"));
  });

  it("gives up beyond the limit, on far lengths and on endless words", () => {
    expect(en.distance("cat", "dog", 5)).toBe(none);
    expect(en.distance("cat", "cattle", 50)).toBe(none);
    expect(en.distance("a".repeat(70), "a".repeat(70), 50)).toBe(none);
    expect(en.distance("collegue", "colleague", 4)).toBeLessThan(4);
  });
});
