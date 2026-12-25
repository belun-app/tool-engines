import { describe, expect, it } from "vitest";
import { checkGrammar } from "./grammar-checker.js";

const cats = (text: string) => checkGrammar(text).issues.map((i) => i.category);

describe("checkGrammar", () => {
  it("returns no issues for empty or whitespace input", () => {
    expect(checkGrammar("")).toEqual({ issues: [], issueCount: 0 });
    expect(checkGrammar("   \n")).toEqual({ issues: [], issueCount: 0 });
  });

  it("returns no issues for a clean sentence", () => {
    expect(checkGrammar("I have an apple and a banana, thanks.").issueCount).toBe(0);
  });

  it("flags double spaces with offset and length", () => {
    // "Hello   world": three spaces at index 5
    const [i] = checkGrammar("Hello   world").issues;
    expect(i).toMatchObject({ offset: 5, length: 3, suggestion: " ", category: "style" });
  });

  it("flags repeated words case-insensitively", () => {
    // "This is the The end" -> "the The" at index 8, length 7
    const [i] = checkGrammar("This is the The end").issues;
    expect(i).toMatchObject({ offset: 8, length: 7, suggestion: "the", category: "grammar" });
    expect(i.message).toBe('Repeated word: "the"');
  });

  it("flags 'a' before a vowel sound, with exceptions for consonant sounds", () => {
    const r = checkGrammar("I ate a apple.");
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ offset: 6, length: 1, suggestion: "an" });
    expect(checkGrammar("It is a unique university and a user.").issueCount).toBe(0);
  });

  it("flags 'an' before a consonant, but not before h-words", () => {
    const r = checkGrammar("It was an car.");
    expect(r.issues[0]).toMatchObject({ offset: 7, length: 2, suggestion: "a" });
    expect(checkGrammar("Wait an hour or an honest minute.").issueCount).toBe(0);
  });

  it("flags lowercase pronoun i but not i.e. or list markers", () => {
    expect(checkGrammar("Yes i can").issues[0]).toMatchObject({
      offset: 4,
      suggestion: "I",
      category: "grammar",
    });
    expect(checkGrammar("Fruit, i.e. apples").issueCount).toBe(0);
    expect(checkGrammar("i) first item").issueCount).toBe(0);
  });

  it("flags a missing space after comma or semicolon", () => {
    const [i] = checkGrammar("red,green").issues;
    expect(i).toMatchObject({ offset: 4, length: 0, category: "punctuation" });
    expect(cats("one;two")).toEqual(["punctuation"]);
  });

  it("sorts issues by offset", () => {
    const offsets = checkGrammar("a apple  and,then i").issues.map((i) => i.offset);
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect(offsets.length).toBe(4);
  });

  it("does not throw on Cyrillic or emoji", () => {
    expect(() => checkGrammar("Привет  мир 👋")).not.toThrow();
    expect(checkGrammar("Привет  мир 👋").issueCount).toBe(1); // the double space
  });

  it("does not flag a comma inside a number", () => {
    expect(checkGrammar("It costs 1,000 dollars.").issueCount).toBe(0);
  });

  it("does not flag a trailing comma at end of text", () => {
    expect(checkGrammar("Dear John,").issueCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Handling the Harper server's answer. The issues below are the real answers of
// api.belun.app (Harper 2.0.0, American dialect) for these texts, checked 2026-12-22.
// ---------------------------------------------------------------------------------------------

import {
  GRAMMAR_MAX_CHARS,
  GRAMMAR_MAX_RUN,
  type HarperIssue,
  applyFixes,
  findLongRun,
  fixRisk,
  harperMessageRu,
  issueContext,
  issueKind,
  replacementFor,
  textLength,
  textVerdict,
} from "./grammar-checker.js";

/** An issue for `fragment` (its n-th occurrence) in `text`. */
function at(text: string, fragment: string, suggestion: string, message: string, nth = 0) {
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = text.indexOf(fragment, offset + 1);
  if (offset < 0) throw new Error(`no "${fragment}" in the text`);
  return { message, offset, length: fragment.length, suggestion, category: "grammar" };
}

const kindOf = (text: string, i: HarperIssue) =>
  issueKind(i.message, text.slice(i.offset, i.offset + i.length), i.suggestion);

describe("findLongRun: texts that would crash Harper are not sent", () => {
  it("finds a pasted token, key or a run of one letter", () => {
    const token = `Token: ${"q7".repeat(400)} end.`;
    expect(findLongRun(token)).toEqual({
      offset: 7,
      end: 807,
      length: 800,
      start: "q7q7q7q7q7q7",
    });
    expect(findLongRun("a".repeat(10_000))?.length).toBe(10_000);
    // Apostrophes join a word for Harper; accented letters count as letters.
    expect(findLongRun("ab'".repeat(150))).not.toBeNull();
    expect(findLongRun("é".repeat(GRAMMAR_MAX_RUN + 1))).not.toBeNull();
  });

  it("lets real text, URLs, hyphenated and split runs through", () => {
    expect(findLongRun("Pneumonoultramicroscopicsilicovolcanoconiosis is a word.")).toBeNull();
    expect(findLongRun(`x ${"a".repeat(GRAMMAR_MAX_RUN)} y`)).toBeNull();
    expect(findLongRun("abcd-".repeat(500))).toBeNull();
    expect(findLongRun("https://example.com/a/b?c=d ".repeat(500))).toBeNull();
    // Counted in code points, as the server counts: 150 decomposed "é" are 300.
    expect(findLongRun("e\u0301".repeat(150))).toBeNull();
    expect(findLongRun("😀".repeat(400))).toBeNull();
  });
});

describe("textLength and the limit", () => {
  it("counts code points like the server (an emoji is one character)", () => {
    expect(textLength("😀😀 ab")).toBe(5);
    expect("😀😀 ab".length).toBe(7);
    expect(GRAMMAR_MAX_CHARS).toBe(20_000);
  });
});

describe("replacementFor", () => {
  it("turns an inserted comma into a replacement that keeps the word (However I → However, I)", () => {
    const t = "However I think so.";
    const issue = at(
      t,
      "However",
      ",",
      "Discourse markers at the beginning of a sentence should be followed by a comma.",
    );
    expect(replacementFor(t, issue)).toBe("However,");
    const r = applyFixes(t, [{ ...issue, suggestion: replacementFor(t, issue) }], () => true);
    expect(r.text).toBe("However, I think so.");
  });
  it("leaves ordinary replacements and deletions alone", () => {
    const t = "Hello , world. I has it. Wait...";
    expect(
      replacementFor(
        t,
        at(t, " ,", ", ", "Don't use a space before a comma. Use a space after a comma."),
      ),
    ).toBe(", ");
    expect(replacementFor(t, at(t, "has", "have", "agree"))).toBe("have");
    expect(replacementFor(t, at(t, "...", "…", "Use the Unicode ellipsis character (…)."))).toBe(
      "…",
    );
    expect(replacementFor(t, { message: "x", offset: 5, length: 1, suggestion: "" })).toBe("");
  });
  it("is unchanged when the server already sends the whole replacement", () => {
    const t = "However I think so.";
    expect(replacementFor(t, at(t, "However", "However,", "Discourse markers…"))).toBe("However,");
  });
});

describe("issueKind", () => {
  const cases: [string, string, string, string][] = [
    ["Did you mean to spell `tomorow` this way?", "tomorow", "tomorrow", "spelling"],
    ["Did you mean `Hefner`?", "Hetzner", "Hefner", "spelling"],
    ["Did you mean `Regardless`?", "Irregardless", "Regardless", "spelling"],
    ["Did you mean `they're`?", "their", "they're", "grammar"],
    ["Did you mean `than`?", "then", "than", "grammar"],
    [
      "`informations` should probably be written as `in formations`.",
      "informations",
      "in formations",
      "spelling",
    ],
    ["`a lot` should be written as two words.", "alot", "a lot", "spelling"],
    ["This sentence does not start with a capital letter", "analyse", "Analyse", "spelling"],
    ["The canonical dictionary spelling is `TypeScript`.", "typescript", "TypeScript", "spelling"],
    ["Did you mean to repeat this word?", "the the", "the", "grammar"],
    ["`advices` has a missing space between words.", "advices", "adv ices", "spelling"],
    ['Use the base form of the verb with "did".', "saw", "see", "grammar"],
    [
      "Discourse markers at the beginning of a sentence should be followed by a comma.",
      "However",
      ",",
      "punctuation",
    ],
    ["Incorrect indefinite article.", "a", "an", "grammar"],
    [
      "The form of the verb must agree in grammatical number with the pronoun.",
      "has",
      "have",
      "grammar",
    ],
    ["Use `have` rather than `of` here.", "should of", "should have", "grammar"],
    [
      "Use `it's` (short for `it has` or `it is`) here, not the possessive `its`.",
      "Its",
      "It's",
      "grammar",
    ],
    ["There are 2 spaces where there should be only one.", "  ", " ", "punctuation"],
    ["Don't use a space before a comma.", " ", "", "punctuation"],
    ["Replace these two hyphens with an en dash (–).", "--", "–", "punctuation"],
    ["Use the Unicode ellipsis character (…).", "...", "…", "punctuation"],
    ["This sentence is 47 words long.", "In order…", "", "style"],
    [
      "Using `more` and the comparative form of the adjective together is redundant.",
      "more taller",
      "taller",
      "style",
    ],
    [
      "`Unique` is absolute, so consider using `unique` alone or a more precise adjective such as `special`, `rare`, or `unusual`.",
      "Very unique",
      "Very special",
      "style",
    ],
  ];
  it.each(cases)("%s → %s", (message, fragment, suggestion, kind) => {
    expect(issueKind(message, fragment, suggestion)).toBe(kind);
  });
});

describe("fixRisk: what fix all leaves for the user", () => {
  it("keeps names, brands and their 'fixes' out (Oksana → Osaka, Hetzner → Hefner)", () => {
    const t = "Then Dmitriy and Oksana deployed Kubernetes on Hetzner.";
    expect(
      fixRisk(t, at(t, "Dmitriy", "Dmitri", "Did you mean to spell `Dmitriy` this way?")),
    ).toBe("name");
    expect(fixRisk(t, at(t, "Oksana", "Osaka", "Did you mean to spell `Oksana` this way?"))).toBe(
      "name",
    );
    expect(fixRisk(t, at(t, "Hetzner", "Hefner", "Did you mean `Hefner`?"))).toBe("name");
  });

  it("calls a typo at the start of a sentence a guess, not a name (Wich one, Im free)", () => {
    const t = "Wich one? Im free today.\n\nWhos coming";
    const spell = (w: string, fix: string) =>
      at(t, w, fix, `Did you mean to spell \`${w}\` this way?`);
    expect(fixRisk(t, spell("Wich", "Wish"))).toBe("guess");
    expect(fixRisk(t, spell("Im", "I'm"))).toBe("guess");
    expect(fixRisk(t, spell("Whos", "Who's"))).toBe("guess");
    // Inside a sentence a capital still says "name"; so does a second capital at the start.
    const u = "We met Oksana. NYork is far.";
    expect(fixRisk(u, at(u, "Oksana", "Osaka", "Did you mean to spell `Oksana` this way?"))).toBe(
      "name",
    );
    expect(fixRisk(u, at(u, "NYork", "York", "Did you mean `York`?"))).toBe("name");
  });

  it("keeps commands as they are (npm install --save-dev typescript)", () => {
    const t = "Run this:\nnpm install --save-dev typescript\nThen restart.";
    expect(fixRisk(t, at(t, "--", "–", "Replace these two hyphens with an en dash (–)."))).toBe(
      "code",
    );
    expect(
      fixRisk(
        t,
        at(t, "typescript", "TypeScript", "The canonical dictionary spelling is `TypeScript`."),
      ),
    ).toBe("code");
    const u = "Open belun.app/text and see.";
    expect(fixRisk(u, at(u, "belun.app/text", "Belun", "Did you mean `Belun`?"))).toBe("code");
  });

  it("does not lowercase a word at the start of a sentence (Who's → who's)", () => {
    const t = "Who's book is this?";
    expect(
      fixRisk(t, at(t, "Who's", "who's", "The canonical dictionary spelling is `who's`.")),
    ).toBe("lowercases");
  });

  it("treats a word-form guess for an unknown word as unsure (programme → programmed)", () => {
    const t = "analyse the programme";
    expect(
      fixRisk(t, at(t, "programme", "programmed", "Did you mean to spell `programme` this way?")),
    ).toBe("guess");
  });

  // Recorded from Harper 2.0.0 (American, first suggestion, as the server sends it).
  it.each([
    ["ok, see you tomorow.", "ok", "oak"],
    ["ok, see you tomorow.", "tomorow", "tomorrow"],
    ["I will send my cv by email.", "cv", "co"],
    ["the json file with the api url.", "json", "son"],
    ["the json file with the api url.", "api", "ape"],
    ["Our seo team fixed the html and css.", "seo", "sea"],
    ["Our seo team fixed the html and css.", "html", "hail"],
    ["and the wifi works again.", "wifi", "wife"],
    ["We use nginx and kubectl on the server.", "nginx", "nine"],
    ["We use nginx and kubectl on the server.", "kubectl", "puberty"],
    ["Write me on gmail, I live in minsk.", "gmail", "grail"],
    ["Write me on gmail, I live in minsk.", "minsk", "mink"],
    ["I paid by cheque for the maths course.", "cheque", "cheese"],
    ["I paid by cheque for the maths course.", "maths", "moths"],
    ["Add it to the catalogue.", "catalogue", "catalog's"],
    ["The colour is grey.", "colour", "color"],
    ["He is'nt here.", "nt", "net"],
  ])("never bulk-applies a spelling guess for an unknown word: %s (%s → %s)", (t, frag, fix) => {
    expect(fixRisk(t, at(t, frag, fix, `Did you mean to spell \`${frag}\` this way?`))).toBe(
      "guess",
    );
    const r = applyFixes(
      t,
      [at(t, frag, fix, `Did you mean to spell \`${frag}\` this way?`)],
      (i) => fixRisk(t, i) === null,
    );
    expect(r.text).toBe(t);
  });

  it("still bulk-applies Harper's fixed spelling rules (alot → a lot, iphone → iPhone)", () => {
    const t = "I want alot of apples. I have an iphone.";
    expect(
      fixRisk(t, at(t, "alot", "a lot", "`a lot` should be written as two words.")),
    ).toBeNull();
    expect(
      fixRisk(t, at(t, "iphone", "iPhone", "The canonical dictionary spelling is `iPhone`.")),
    ).toBeNull();
  });

  it("does not take a sentence starting with make/go/node for a command", () => {
    const t = "make sure you has a pen.";
    expect(
      fixRisk(
        t,
        at(
          t,
          "has",
          "have",
          "The form of the verb must agree in grammatical number with the pronoun.",
        ),
      ),
    ).toBeNull();
    const c = "make -j4 && i think it builds";
    expect(
      fixRisk(c, at(c, "i", "I", "The first-person singular subject pronoun must be capitalized.")),
    ).toBe("code");
    const n = "node ./server.js a elephant";
    expect(
      fixRisk(n, {
        message: "Incorrect indefinite article.",
        offset: n.indexOf(" a ") + 1,
        length: 1,
        suggestion: "an",
      }),
    ).toBe("code");
  });

  it("treats Harper's hedged splits as guesses (informations → in formations, advices → adv ices)", () => {
    const t = "The informations is wrong. She gave me many advices.";
    expect(
      fixRisk(
        t,
        at(
          t,
          "informations",
          "in formations",
          "`informations` should probably be written as `in formations`.",
        ),
      ),
    ).toBe("word-form");
    expect(
      fixRisk(t, at(t, "advices", "adv ices", "`advices` has a missing space between words.")),
    ).toBe("word-form");
    const u = "alot of people";
    expect(
      fixRisk(u, at(u, "alot", "a lot", "`a lot` should be written as two words.")),
    ).toBeNull();
  });

  it("flags fixes that drop a word (Your the best → Your best), but not a repeated word", () => {
    const t = "Your the best. Check the the list.";
    expect(
      fixRisk(
        t,
        at(
          t,
          "Your the",
          "Your",
          "Use either the definite article 'the' or the possessive. Using both together is ungrammatical in English.",
        ),
      ),
    ).toBe("drops-word");
    expect(fixRisk(t, at(t, "the the", "the", "Did you mean to repeat this word?"))).toBeNull();
  });

  it("applies plain fixes: articles, agreement, capitals, spaces", () => {
    const t = "i has a elephant and go tomorow.  ok , fine";
    expect(
      fixRisk(t, at(t, "i", "I", "The first-person singular subject pronoun must be capitalized.")),
    ).toBeNull();
    expect(
      fixRisk(
        t,
        at(
          t,
          "has",
          "have",
          "The form of the verb must agree in grammatical number with the pronoun.",
        ),
      ),
    ).toBeNull();
    const article = t.indexOf(" a ") + 1;
    expect(
      fixRisk(t, {
        message: "Incorrect indefinite article.",
        offset: article,
        length: 1,
        suggestion: "an",
      }),
    ).toBeNull();
    expect(
      fixRisk(t, at(t, "  ", " ", "There are 2 spaces where there should be only one.")),
    ).toBeNull();
    expect(fixRisk(t, at(t, " ,", ",", "Don't use a space before a comma."))).toBeNull();
  });

  it("has nothing to apply when Harper gives no replacement", () => {
    const t = "A very long sentence.";
    expect(
      fixRisk(t, {
        message: "This sentence is 4 words long.",
        offset: 0,
        length: 21,
        suggestion: "",
      }),
    ).toBe("no-fix");
  });
});

describe("applyFixes", () => {
  const t = "I has a elephant. Your the best. Oksana went tomorow.";
  const issues = [
    at(t, "has", "have", "The form of the verb must agree in grammatical number with the pronoun."),
    {
      message: "Incorrect indefinite article.",
      offset: t.indexOf(" a ") + 1,
      length: 1,
      suggestion: "an",
    },
    at(t, "Your the", "Your", "Use either the definite article 'the' or the possessive."),
    at(t, "Oksana", "Osaka", "Did you mean to spell `Oksana` this way?"),
    at(t, "tomorow", "tomorrow", "Did you mean to spell `tomorow` this way?"),
  ];

  it("fix all applies only sure fixes and keeps the rest at their new offsets", () => {
    const r = applyFixes(t, issues, (i) => fixRisk(t, i) === null);
    expect(r.text).toBe("I have an elephant. Your the best. Oksana went tomorow.");
    expect(r.applied).toBe(2);
    expect(r.changes).toEqual([
      { from: "has", to: "have" },
      { from: "a", to: "an" },
    ]);
    expect(r.issues.map((i) => r.text.slice(i.offset, i.offset + i.length))).toEqual([
      "Your the",
      "Oksana",
      "tomorow",
    ]);
  });

  it("applies one fix and moves the later issues by its length change", () => {
    const r = applyFixes(t, issues, (_, i) => i === 0);
    expect(r.text.startsWith("I have a elephant.")).toBe(true);
    expect(r.issues).toHaveLength(4);
    for (const i of r.issues) {
      const before = issues.find((o) => o.message === i.message);
      expect(r.text.slice(i.offset, i.offset + i.length)).toBe(
        t.slice(before?.offset, (before?.offset ?? 0) + (before?.length ?? 0)),
      );
    }
  });

  it("drops an issue whose span overlaps an applied one (two space rules on one gap)", () => {
    const u = "End.  Next";
    const two = [
      at(u, "  ", " ", "French spaces are generally not recommended."),
      at(u, "  ", " ", "There are 2 spaces where there should be only one."),
    ];
    const r = applyFixes(u, two, () => true);
    expect(r.text).toBe("End. Next");
    expect(r.applied).toBe(1);
    expect(r.issues).toEqual([]);
  });

  it("keeps UTF-16 offsets right after an emoji (the server counts the same way)", () => {
    const u = "😀😀 I has a dog.";
    const r = applyFixes(
      u,
      [{ message: "m", offset: 7, length: 3, suggestion: "have" }],
      () => true,
    );
    expect(r.text).toBe("😀😀 I have a dog.");
  });
});

describe("issueContext", () => {
  it("quotes the words around the issue, cut at spaces and lines", () => {
    const t = "Me and him went there yesterday, we seen a elephant in the big zoo near the river.";
    const a = {
      message: "Incorrect indefinite article.",
      offset: t.indexOf(" a ") + 1,
      length: 1,
      suggestion: "an",
    };
    const c = issueContext(t, a, 16);
    expect(c.fragment).toBe("a");
    expect(c.before).toBe("…we seen ");
    expect(c.after).toBe(" elephant in the…");
    const two = "First line here.\nI has it.";
    const d = issueContext(two, at(two, "has", "have", "agree"));
    expect(d.before).toBe("I ");
    expect(d.after).toBe(" it.");
  });
});

describe("textVerdict: English only, said in words", () => {
  it("says Russian text is not checked instead of 'no issues'", () => {
    expect(textVerdict("Я пошол в магазин и купил малако. Карова дает малоко.")).toBe(
      "other-script",
    );
  });
  it("checks English with a few Russian words", () => {
    expect(textVerdict("We met at the café called Ромашка and it was fine.")).toBe("english");
  });
  it("warns on Latin-script text that is not English", () => {
    expect(
      textVerdict(
        "Der schnelle braune Fuchs springt über den faulen Hund, weil heute Montag ist und alle müde sind.",
      ),
    ).toBe("not-english");
    expect(textVerdict("This are a test of the grammar checker.")).toBe("english");
  });
  it("has nothing to check without letters", () => {
    expect(textVerdict("123 456 — !!!")).toBe("empty");
  });
});

describe("harperMessageRu", () => {
  it("translates the frequent messages, with the words from the message", () => {
    expect(harperMessageRu("Did you mean to spell `tomorow` this way?")).toBe(
      "Возможно, опечатка в слове «tomorow».",
    );
    expect(harperMessageRu("Use `have` rather than `of` here.")).toBe(
      "Здесь нужно «have», а не «of».",
    );
    expect(harperMessageRu("This sentence is 47 words long.")).toBe(
      "Длинное предложение: слов в нём — 47.",
    );
    expect(
      harperMessageRu("The form of the verb must agree in grammatical number with the pronoun."),
    ).toBe("Глагол не согласован с подлежащим по числу.");
  });
  it("keeps quoted words from the message in the translation", () => {
    expect(harperMessageRu("`About` is redundant")).toBe("Слово «About» здесь лишнее.");
    expect(harperMessageRu("`advices` has a missing space between words.")).toBe(
      "Похоже, в «advices» пропущен пробел.",
    );
    expect(
      harperMessageRu("Use `it's` (short for `it has` or `it is`) here, not the possessive `its`."),
    ).toBe("Здесь нужно «it's» (сокращение от it is / it has), а не притяжательное «its».");
    expect(harperMessageRu('Use the base form of the verb with "did".')).toBe(
      "После did нужна начальная форма глагола.",
    );
  });

  it("returns null for a message it does not know", () => {
    expect(harperMessageRu("Some rare rule.")).toBeNull();
    // Harper's hedge stays a hedge in Russian.
    expect(harperMessageRu("`informations` should probably be written as `in formations`.")).toBe(
      "Возможно, имелось в виду «in formations», а не «informations».",
    );
  });
});

// The API's answer for a long sentence (2026-12-23): Harper's own length rule is off and the
// route adds "This sentence is N words long." over the sentence, so the other issues inside it
// come too. Recorded on a local Harper 2.0.0.
describe("a length remark over a sentence with mistakes inside", () => {
  const text =
    "Yesterday my team said that I has finished the the report early because we worked together on it for many hours every evening of the week and nobody stopped until the whole job was done and checked twice by everyone in the office.";
  const at = (s: string) => text.indexOf(s);
  const lengthRemark: HarperIssue = {
    message: "This sentence is 43 words long.",
    offset: 0,
    length: text.length,
    suggestion: "",
    category: "style",
  };
  const has: HarperIssue = {
    message: "The form of the verb must agree in grammatical number with the pronoun.",
    offset: at("has"),
    length: 3,
    suggestion: "have",
    category: "grammar",
  };
  const theThe: HarperIssue = {
    message: "Did you mean to repeat this word?",
    offset: at("the the"),
    length: 7,
    suggestion: "the",
    category: "grammar",
  };
  const issues = [lengthRemark, has, theThe];

  it("is a style remark that waits for the user, never a fix", () => {
    expect(issueKind(lengthRemark.message, text, "")).toBe("style");
    expect(fixRisk(text, lengthRemark)).toBe("no-fix");
  });

  it("does not stop the fixes inside the sentence and stays over the new sentence", () => {
    const r = applyFixes(text, issues, (i) => fixRisk(text, i) === null);
    expect(r.applied).toBe(2);
    expect(r.text).toContain("I have finished the report early");
    expect(r.issues).toHaveLength(1);
    const kept = r.issues[0];
    expect(kept.message).toBe(lengthRemark.message);
    expect(kept.offset).toBe(0);
    expect(r.text.slice(kept.offset, kept.offset + kept.length)).toBe(r.text);
  });

  it("is dropped when a fix crosses its edge", () => {
    const part: HarperIssue = { ...lengthRemark, offset: at("the the") + 4, length: 20 };
    const r = applyFixes(text, [part, theThe], (i) => i === theThe);
    expect(r.issues).toHaveLength(0);
  });
});

describe("issueKind for two Harper messages that named the wrong kind", () => {
  it("files its/it's under Grammar and a vocabulary suggestion under Style", () => {
    expect(
      issueKind(
        "Use the possessive pronoun `its` (without an apostrophe) to show ownership.",
        "it's",
        "its",
      ),
    ).toBe("grammar");
    expect(
      issueKind(
        "Vocabulary enhancement: use `excellent` instead of `very good`",
        "very good",
        "excellent",
      ),
    ).toBe("style");
  });
});
