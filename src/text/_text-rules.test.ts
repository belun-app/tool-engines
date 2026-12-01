import { describe, expect, it } from "vitest";
import {
  type RuleId,
  applyFixes,
  findRuleIssues,
  unmixAlphabets,
  withoutOverlaps,
} from "./_text-rules.js";

/** A handful of Russian forms: enough for the rules that ask the dictionary. */
const RU = new Set(
  (
    "учиться учится нравиться нравится договориться договорится встретиться встретится " +
    "слово слова поздно пора спать дождь дом москва текст конец"
  ).split(" "),
);
const known = { ru: (w: string) => RU.has(w.toLowerCase()) };
const find = (text: string) => findRuleIssues(text, { known });
const rules = (text: string) => find(text).map((i) => i.rule);
const fixed = (text: string) => applyFixes(text, find(text));

/** «wrong | right | rule»: one finding, this rule, this correction, and then silence. */
const CASES: [string, string, RuleId][] = [
  ["Нужно учится каждый день.", "Нужно учиться каждый день.", "tsya-infinitive"],
  ["Не хочу больше учится.", "Не хочу больше учиться.", "tsya-infinitive"],
  ["Он может учится сам.", "Он может учиться сам.", "tsya-infinitive"],
  ["НУЖНО УЧИТСЯ", "НУЖНО УЧИТЬСЯ", "tsya-infinitive"],
  ["Мне очень нравиться город.", "Мне очень нравится город.", "tsya-person"],
  ["Она учиться в школе.", "Она учится в школе.", "tsya-person"],
  ["Пришли из за дождя.", "Пришли из-за дождя.", "hyphen"],
  ["Из под снега.", "Из-под снега.", "hyphen"],
  ["Найди что нибудь.", "Найди что-нибудь.", "hyphen"],
  ["Какой то человек.", "Какой-то человек.", "hyphen"],
  ["Говорит по русски.", "Говорит по-русски.", "hyphen"],
  ["Во первых, это дорого.", "Во-первых, это дорого.", "hyphen"],
  ["Всё таки едем.", "Всё-таки едем.", "hyphen"],
  ["Ждали пол часа.", "Ждали полчаса.", "together"],
  ["Съел пол лимона.", "Съел пол-лимона.", "hyphen"],
  ["Не смотря на дождь.", "Несмотря на дождь.", "together"],
  ["Стало на много лучше.", "Стало намного лучше.", "together"],
  ["Имейте ввиду срок.", "Имейте в виду срок.", "apart"],
  ["Имею это ввиду.", "Имею это в виду.", "apart"],
  ["Тоже самое.", "То же самое.", "apart"],
  ["Это одно и тоже.", "Это одно и то же.", "apart"],
  ["Любят друг-друга.", "Любят друг друга.", "apart"],
  ["Было так-же тихо.", "Было так же тихо.", "apart"],
  ["В течении двух часов.", "В течение двух часов.", "case"],
  ["В течении последних 10 дней.", "В течение последних 10 дней.", "case"],
  ["По окончанию работы.", "По окончании работы.", "case"],
  ["По приезду домой.", "По приезде домой.", "case"],
  ["Согласно договора.", "Согласно договору.", "case"],
  ["Согласно решения суда.", "Согласно решению суда.", "case"],
  ["Оплатите за проезд.", "Оплатите проезд.", "case"],
  ["Не разу не был.", "Ни разу не был.", "ne-ni"],
  ["Я тут не при чём.", "Я тут ни при чём.", "ne-ni"],
  ["Во что бы то не стало.", "Во что бы то ни стало.", "ne-ni"],
  ["Надо придти.", "Надо прийти.", "word"],
  ["Ихний дом.", "Их дом.", "word"],
  ["Она ложила книги.", "Она клала книги.", "word"],
  ["Он одел куртку.", "Он надел куртку.", "word"],
  ["Одень тёплую шапку.", "Надень тёплую шапку.", "word"],
  ["Это более лучше.", "Это лучше.", "word"],
  ["Это играет значение.", "Это имеет значение.", "word"],
  ["Звал но он молчал.", "Звал, но он молчал.", "comma-conjunction"],
  ["Не сегодня а завтра.", "Не сегодня, а завтра.", "comma-conjunction"],
  ["Ушёл потому что устал.", "Ушёл, потому что устал.", "comma-clause"],
  ["Звоню чтобы узнать.", "Звоню, чтобы узнать.", "comma-clause"],
  ["Приду если смогу.", "Приду, если смогу.", "comma-clause"],
  ["Сказал что придёт.", "Сказал, что придёт.", "comma-clause"],
  ["Книга которую читаю.", "Книга, которую читаю.", "comma-clause"],
  ["Дом в котором живу.", "Дом, в котором живу.", "comma-clause"],
  ["К сожалению его нет.", "К сожалению, его нет.", "comma-intro"],
  ["Его к сожалению нет.", "Его, к сожалению, нет.", "comma-intro"],
  ["Например этот.", "Например, этот.", "comma-intro"],
  ["Два  пробела.", "Два пробела.", "double-space"],
  ["Да , он.", "Да, он.", "space-before"],
  ["Да ,он.", "Да, он.", "space-before"],
  ["Текст ( в скобках).", "Текст (в скобках).", "space-before"],
  ["Сыро,холодно.", "Сыро, холодно.", "space-after"],
  ["Вот дом.Он стоит.", "Вот дом. Он стоит.", "space-after"],
  ["Ехал в в лес.", "Ехал в лес.", "repeat"],
  ["Уже поздно. пора спать.", "Уже поздно. Пора спать.", "capital"],
  ["Дождь,, ветер.", "Дождь, ветер.", "double-mark"],
  ["Вот и конец..", "Вот и конец.", "double-mark"],
  ["Найди cлово.", "Найди слово.", "homoglyph"],
];

describe("text rules: each mistake is found once and its correction is clean", () => {
  it.each(CASES)("%s → %s (%s)", (wrong, right, rule) => {
    expect(rules(wrong)).toEqual([rule]);
    expect(fixed(wrong)).toBe(right);
    expect(rules(right)).toEqual([]);
  });
});

describe("text rules: correct text is left alone", () => {
  it.each([
    "Он учиться не хочет, а она учиться будет.",
    "Мне учиться ещё год.",
    "Он пришёл учиться. Ему хочется нравиться.",
    "Завтра может встретится кто-то знакомый.",
    "Лодка шла в течении реки. Мысль в заключении договора.",
    "Он сел, не смотря на часы. Он ушёл, не смотря на меня.",
    "Кто бы то ни был. Какой то же самый дом.",
    "Он известен как поэт, а также как врач.",
    "Писатель, известный также как Бонтеку.",
    "Одел ребёнка. Он одел сына в куртку.",
    "По этому поводу. По моему мнению. По русскому языку.",
    "Для того чтобы успеть. Вместо того чтобы спать. Что бы ни случилось.",
    "Вариант а верный, пункт а тоже. От а до я.",
    "Никаких но. И но, и да.",
    "Только если сможешь. И если нет. Даже если да. Однако если так.",
    "Крыша, часть которой упала. Друзья, один из которых врач. Который час?",
    "Учинённое хотя и с умыслом.",
    "Знаю, что делать. Делай что угодно. Говорят что попало.",
    "Как правило. Конечно же нет. Например, так.",
    "Он сказал: «Привет!» — и ушёл. Да-да, очень-очень.",
    "Пункт 1.5 и 10:30, файл index.html, т. е. так, и т. д. и т. п.",
    "Улыбка :) и грусть :( и ещё ((",
    "Роман... Пауза?.. Ну?! Вот!!",
    "Брокгауз и И. А. Ефрон.",
    "Заметки : сборник // Наука : журнал. — М. : Мир ; СПб. : Питер.",
    "Колонка\t\tколонка",
    "Да да, чуть чуть. Had had, that that.",
    "iPhone и слово. iPhone лучше.",
    "Яндекс.Маркет и Яндекс.Диск.",
    "(скобки [внутри] «кавычки»)",
    "Стоит чуть дороже, чем если бы он шёл пешком.",
  ])("%s", (text) => {
    expect(find(text).map((i) => `${i.rule}: ${i.text}`)).toEqual([]);
  });
});

describe("text rules: details", () => {
  it("looks for an infinitive's verb in the same clause only", () => {
    expect(rules("Мне нравиться дом но нужно учиться")).toEqual([
      "tsya-person",
      "comma-conjunction",
    ]);
    expect(rules("Если нужно учиться, мне нравиться")).toEqual(["tsya-person"]);
    expect(rules("Он учиться и не хочет")).toEqual([]);
  });

  it("reports an unpaired bracket and quote without a correction", () => {
    const issues = find("Начало (без конца и «кавычка.");
    expect(issues.map((i) => [i.rule, i.text, i.suggestions])).toEqual([
      ["bracket", "(", []],
      ["bracket", "«", []],
    ]);
    expect(rules("Лишняя кавычка» тут.")).toEqual(["bracket"]);
  });

  it("reports a double quote without a pair, one per paragraph", () => {
    const at = (text: string) =>
      findRuleIssues(text)
        .filter((i) => i.rule === "bracket")
        .map((i) => i.offset);
    expect(at('She said "hello.')).toEqual([9]);
    expect(at('She said hello."')).toEqual([15]);
    expect(at('"One" and "two. "Three" ends.')).toEqual([10]);
    expect(at("He said “hi and left.")).toEqual([8]);
    expect(at('First "a.\nSecond "b.')).toEqual([6, 17]);
    for (const ok of [
      'She said "hello." Then "bye".',
      `A 27" screen and a 5'10" man.`,
      'The "27" on the shirt, the "27".',
      '"First paragraph of a quotation.\n\n"And the last one."',
      "“One” and “two”.",
      "Он сказал „да“ и ушёл.",
      'Он сказал: "Да", и ("нет") тоже.',
      'x = "";',
    ]) {
      expect(at(ok), ok).toEqual([]);
    }
  });

  it("two dots between words are neither a stop nor an ellipsis", () => {
    const words = new Set(["wait", "what", "слово", "текст"]);
    const opts = {
      known: {
        en: (w: string) => words.has(w.toLowerCase()),
        ru: (w: string) => words.has(w.toLowerCase()),
      },
    };
    const dots = (t: string) => findRuleIssues(t, opts).filter((i) => i.rule === "double-mark");
    expect(dots("Wait..what?").map((i) => [i.text, i.suggestions])).toEqual([
      ["..", ["... ", ". "]],
    ]);
    expect(dots("Wait..What?")[0].suggestions[0]).toBe(". ");
    expect(dots("слово..текст")).toHaveLength(1);
    for (const ok of ["wait...what", "1..10", "a..b", "main..what", "wait…what", "../wait"]) {
      expect(dots(ok), ok).toEqual([]);
    }
  });

  it("finds stray capitals inside a word, not abbreviations and brands", () => {
    const words = new Set("the and cat wait ids pcs email ebook книга тесты".split(" "));
    const opts = {
      known: { en: (w: string) => words.has(w), ru: (w: string) => words.has(w) },
    };
    const found = (t: string) =>
      findRuleIssues(t, opts)
        .filter((i) => i.rule === "mixed-case")
        .map((i) => [i.text, i.suggestions[0]]);
    expect(found("THe cat. tHe cat aNd a CAt; КНига")).toEqual([
      ["THe", "The"],
      ["tHe", "The"],
      ["aNd", "and"],
      ["CAt", "Cat"],
      ["КНига", "Книга"],
    ]);
    expect(found("The cat, THE IDs and PCs, eBook, eMail, iPad, TESTы, ГОСТы, catCat")).toEqual([]);
    expect(findRuleIssues("THe").filter((i) => i.rule === "mixed-case")).toEqual([]);
  });

  it("offers both readings where the choice is the writer's", () => {
    expect(find("Вот что-бы сделать.")[0].suggestions).toEqual(["чтобы", "что бы"]);
  });

  it("keeps capitals of the original", () => {
    expect(fixed("В ТЕЧЕНИИ ЧАСА")).toBe("В ТЕЧЕНИЕ ЧАСА");
    expect(fixed("Из за угла")).toBe("Из-за угла");
  });

  it("gives the word before an inserted comma, and offsets that match the text", () => {
    const text = "Я звал но он молчал.";
    const [issue] = find(text);
    expect(issue.before).toBe("звал");
    expect(text.slice(issue.offset, issue.offset + issue.length)).toBe(issue.text);
  });

  it("says nothing about -тся/-ться and sentence starts without a dictionary", () => {
    expect(findRuleIssues("Нужно учится. Мне нравиться. Поздно. пора.")).toEqual([]);
  });

  it("reports nothing inside masked ranges", () => {
    const text = "site,ru текст";
    expect(findRuleIssues(text).length).toBe(1);
    expect(findRuleIssues(text, { masked: [[0, 7]] })).toEqual([]);
  });

  it("finds every unpaired, doubled and repeated thing in an English text too", () => {
    expect(rules("I went  to to the shop , yes.")).toEqual([
      "double-space",
      "repeat",
      "space-before",
    ]);
  });

  it("does not let findings overlap: grammar beats spelling beats spacing", () => {
    const base = { length: 4, text: "abcd", suggestions: [], before: "" };
    const out = withoutOverlaps([
      { ...base, kind: "spelling", rule: "spelling", offset: 2 },
      { ...base, kind: "usage", rule: "together", offset: 0 },
      { ...base, kind: "typography", rule: "repeat", offset: 5 },
      { ...base, kind: "typography", rule: "repeat", offset: 9 },
    ]);
    expect(out.map((i) => [i.rule, i.offset])).toEqual([
      ["together", 0],
      ["repeat", 5],
      ["repeat", 9],
    ]);
  });

  it("untangles Latin and Cyrillic look-alikes", () => {
    expect(unmixAlphabets("cлово")).toEqual({ ru: "слово", en: null });
    expect(unmixAlphabets("слово")).toBeNull();
    expect(unmixAlphabets("word")).toBeNull();
    expect(unmixAlphabets("сat")).toEqual({ ru: null, en: "cat" });
  });

  it("stays linear on degenerate input", () => {
    for (const unit of ["а ", " ", "ё-", "но ", "(", "аа..", "что ", "в течении 1 ", "aб"]) {
      const text = unit.repeat(Math.floor(30000 / unit.length));
      const t0 = performance.now();
      findRuleIssues(text, { known });
      expect(performance.now() - t0, JSON.stringify(unit)).toBeLessThan(2500);
    }
  }, 30000);

  it("applies nothing that is a guess", () => {
    const [issue] = find("Ждали пол часа.");
    expect(applyFixes("Ждали пол часа.", [{ ...issue, unsure: true }])).toBe("Ждали пол часа.");
  });

  it("applies nothing where there is no correction", () => {
    const text = "Начало (без конца";
    expect(applyFixes(text, find(text))).toBe(text);
  });
});
