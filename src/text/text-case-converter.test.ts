import { describe, expect, it } from "vitest";
import {
  CASE_TYPES,
  IDENTIFIER_CASES,
  TITLE_MINOR_WORDS,
  convertCase,
  identifierWords,
} from "./text-case-converter.js";

const c = (text: string, type: Parameters<typeof convertCase>[1]) => convertCase(text, type).output;

describe("convertCase: basics", () => {
  it("returns empty output for empty input", () => {
    for (const t of CASE_TYPES) expect(c("", t)).toBe("");
  });

  it("upper/lower handle Latin, Cyrillic and ß", () => {
    expect(c("Hello Мир", "upper")).toBe("HELLO МИР");
    expect(c("Hello МИР", "lower")).toBe("hello мир");
    expect(c("straße", "upper")).toBe("STRASSE");
  });

  it("returns the input unchanged for an unknown case type", () => {
    expect(c("AbC", "nope" as never)).toBe("AbC");
  });

  it("text styles keep every line break, including CRLF", () => {
    const text = "one two\r\nthree\n\nfour\n";
    for (const t of CASE_TYPES.filter((x) => !IDENTIFIER_CASES.includes(x))) {
      const out = c(text, t);
      expect(out.match(/\r\n/g)?.length).toBe(1);
      expect(out.split(/\r\n|\n/).length).toBe(5);
    }
  });

  it("counts lines without the final line break", () => {
    expect(convertCase("a\nb\n", "upper").lines).toBe(2);
    expect(convertCase("a", "upper").lines).toBe(1);
    expect(convertCase("", "upper").lines).toBe(0);
  });
});

describe("Title Case", () => {
  it("keeps articles, short conjunctions and prepositions small inside the title", () => {
    expect(c("the lord of the rings", "title")).toBe("The Lord of the Rings");
    expect(c("a tale of two cities", "title")).toBe("A Tale of Two Cities");
    expect(c("10 tips for a better sleep", "title")).toBe("10 Tips for a Better Sleep");
  });

  it("capitalises verbs and pronouns of any length and words of four letters or more", () => {
    expect(c("what it is and why it matters", "title")).toBe("What It Is and Why It Matters");
    expect(c("life with and without sugar", "title")).toBe("Life With and Without Sugar");
  });

  it("capitalises a minor word after a colon, a dash or end punctuation", () => {
    expect(c("nasa and the iphone: a history", "title")).toBe("Nasa and the Iphone: A History");
    expect(c("war — the end of it", "title")).toBe("War — The End of It");
    expect(c("why? the answer", "title")).toBe("Why? The Answer");
  });

  it("capitalises both parts of a hyphenated word and names after O'", () => {
    expect(c("it's o'neil's well-known co-op", "title")).toBe("It's O'Neil's Well-Known Co-Op");
    expect(c("an up-to-date guide", "title")).toBe("An Up-to-Date Guide");
    expect(c("o's and x's", "title")).toBe("O's and X's");
  });

  it("leaves acronyms and words with inner capitals as typed", () => {
    expect(c("NASA and the iPhone", "title")).toBe("NASA and the iPhone");
    expect(c("how McDonald's uses JavaScript", "title")).toBe("How McDonald's Uses JavaScript");
  });

  it("reads a line typed in capitals as lower case first", () => {
    expect(c("THE LORD OF THE RINGS", "title")).toBe("The Lord of the Rings");
    expect(c("THE QUICK FOX\nnasa is here", "title")).toBe("The Quick Fox\nNasa Is Here");
  });

  it("does not read the dot of an abbreviation as the end of a part", () => {
    expect(c("batman vs. the joker", "title")).toBe("Batman vs. the Joker");
    expect(c("U.S. and the world", "title")).toBe("U.S. and the World");
    expect(c("e.g. this and i.e. that", "title")).toBe("E.g. This and i.e. That");
    expect(c("the end. the start", "title")).toBe("The End. The Start");
    expect(c("part 2. the end", "title")).toBe("Part 2. The End");
  });

  it("capitalises a minor word at the end of the line", () => {
    expect(c("turn the lights off", "title")).toBe("Turn the Lights Off");
    expect(c("what is it for?", "title")).toBe("What Is It For?");
    expect(c("sign up\nlog in", "title")).toBe("Sign Up\nLog In");
  });

  it("treats each line as its own title", () => {
    expect(c("the hobbit\nof mice and men", "title")).toBe("The Hobbit\nOf Mice and Men");
  });

  it("title-cases Cyrillic and accented words", () => {
    expect(c("привет мир", "title")).toBe("Привет Мир");
    expect(c("élan vital", "title")).toBe("Élan Vital");
  });

  it("exports the minor-word list sorted and in lower case", () => {
    expect([...TITLE_MINOR_WORDS].sort()).toEqual(TITLE_MINOR_WORDS);
    for (const w of TITLE_MINOR_WORDS) {
      expect(w).toBe(w.toLowerCase());
      expect(w.length).toBeLessThanOrEqual(3);
    }
  });
});

describe("Capitalize Each Word", () => {
  it("capitalises every word, after hyphens too, and lowercases the rest", () => {
    expect(c("the lord of the rings", "capitalized")).toBe("The Lord Of The Rings");
    expect(c("ИВАНОВА АННА-МАРИЯ ПЕТРОВНА", "capitalized")).toBe("Иванова Анна-Мария Петровна");
    expect(c("it's NASA", "capitalized")).toBe("It's Nasa");
  });
});

describe("Sentence case", () => {
  it("capitalises after . ! ? and at the start", () => {
    expect(c("HELLO there. how ARE you? fine! ok", "sentence")).toBe(
      "Hello there. How are you? Fine! Ok",
    );
    expect(c("  leading space", "sentence")).toBe("  Leading space");
  });

  it("capitalises the pronoun I and its contractions", () => {
    expect(c("today i went to Paris. i'm happy and i'll stay", "sentence")).toBe(
      "Today I went to paris. I'm happy and I'll stay",
    );
    expect(c("see i.e. this", "sentence")).toBe("See i.e. this");
  });

  it("starts every line with a capital", () => {
    expect(c("first name\nlast name", "sentence")).toBe("First name\nLast name");
    expect(c("- one\n- two", "sentence")).toBe("- One\n- Two");
  });

  it("capitalises after closing quotes and before opening ones", () => {
    expect(c('he said "STOP." «next one»', "sentence")).toBe('He said "stop." «Next one»');
  });

  it("stays fast on many lines that hold only bullets or spaces", () => {
    const big = "- \n".repeat(50_000);
    const t0 = performance.now();
    expect(c(big, "sentence")).toBe(big);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("sentence-cases Cyrillic text", () => {
    expect(c("ПРИВЕТ. КАК ДЕЛА?", "sentence")).toBe("Привет. Как дела?");
  });
});

describe("aLtErNaTiNg and iNVERSE", () => {
  it("alternates letters only, starting small", () => {
    expect(c("hello world", "alternating")).toBe("hElLo WoRlD");
    expect(c("a1 b-c", "alternating")).toBe("a1 B-c");
  });

  it("inverse swaps the case of every letter", () => {
    expect(c("hELLO wORLD", "inverse")).toBe("Hello World");
    expect(c("пРИВЕТ, мИР", "inverse")).toBe("Привет, Мир");
  });
});

describe("code styles", () => {
  it("camel / pascal / snake / constant / kebab from words with mixed separators", () => {
    const s = "Hello world-foo_bar.baz";
    expect(c(s, "camel")).toBe("helloWorldFooBarBaz");
    expect(c(s, "pascal")).toBe("HelloWorldFooBarBaz");
    expect(c(s, "snake")).toBe("hello_world_foo_bar_baz");
    expect(c(s, "constant")).toBe("HELLO_WORLD_FOO_BAR_BAZ");
    expect(c(s, "kebab")).toBe("hello-world-foo-bar-baz");
  });

  it("treats punctuation as a separator and drops apostrophes inside words", () => {
    const s = "Hello, world! It's (really) 100% done";
    expect(c(s, "snake")).toBe("hello_world_its_really_100_done");
    expect(c(s, "camel")).toBe("helloWorldItsReally100Done");
    expect(c(s, "kebab")).toBe("hello-world-its-really-100-done");
    expect(c("rock 'n' roll", "snake")).toBe("rock_n_roll");
  });

  it("converts each line separately and keeps the line breaks", () => {
    const s = "first name\nlast name\ndate of birth";
    expect(c(s, "snake")).toBe("first_name\nlast_name\ndate_of_birth");
    expect(c(s, "camel")).toBe("firstName\nlastName\ndateOfBirth");
    expect(convertCase(s, "camel").names).toBe(3);
    expect(c("a b\r\nc d\n", "kebab")).toBe("a-b\r\nc-d\n");
  });

  it("reports lines with no letters or digits and leaves them empty", () => {
    const r = convertCase("user id\n---\n\n%%", "snake");
    expect(r.output).toBe("user_id\n\n\n");
    expect(r.emptyLines).toEqual([2, 4]);
    expect(r.names).toBe(1);
  });

  it("reports names that start with a digit, except in kebab-case", () => {
    expect(convertCase("3d model\nmodel 3d", "camel").digitStart).toEqual([1]);
    expect(convertCase("3d model", "kebab").digitStart).toEqual([]);
  });

  it("splits existing camelCase and keeps acronym runs together", () => {
    expect(c("someVariableName", "kebab")).toBe("some-variable-name");
    expect(c("XMLHttpRequest", "snake")).toBe("xml_http_request");
    expect(c("parseHTTPResponse", "snake")).toBe("parse_http_response");
    expect(c("user_account_settings", "pascal")).toBe("UserAccountSettings");
    expect(c("version2Update", "snake")).toBe("version2_update");
    expect(c("maxRetries", "constant")).toBe("MAX_RETRIES");
  });

  it("whitespace-only input gives empty identifier output", () => {
    expect(c("   ", "camel")).toBe("");
    expect(c("   ", "snake")).toBe("");
  });

  it("handles Cyrillic words and Cyrillic camelCase", () => {
    expect(c("привет мир", "camel")).toBe("приветМир");
    expect(c("привет мир", "pascal")).toBe("ПриветМир");
    expect(c("привет мир", "snake")).toBe("привет_мир");
    expect(c("приветМир", "snake")).toBe("привет_мир");
    expect(c("ПриветМир", "kebab")).toBe("привет-мир");
  });

  it("identifierWords keeps combining marks with their letter", () => {
    expect(identifierWords("и\u0306од тест")).toEqual(["и\u0306од", "тест"]);
  });

  it("stays fast on one long run of capitals", () => {
    for (const ch of ["A", "Б"]) {
      const run = ch.repeat(40_000);
      const t0 = performance.now();
      expect(c(`${run} id`, "snake")).toBe(`${run.toLowerCase()}_id`);
      expect(performance.now() - t0).toBeLessThan(1000);
    }
  });

  it("converts a large list quickly", () => {
    const big = Array.from({ length: 50_000 }, (_, i) => `Field Name ${i}, (draft)`).join("\n");
    const t0 = performance.now();
    const r = convertCase(big, "snake");
    expect(r.names).toBe(50_000);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
