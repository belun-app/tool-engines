import { describe, expect, it } from "vitest";
import {
  type AiTextCleanerOptions,
  DEFAULT_OPTIONS,
  INVISIBLE_NAMES,
  cleanAiText,
  cleanAiTextWithStats,
  codePointLabel,
  countAiMarkers,
  findAiMarkers,
  totalMarkers,
} from "./ai-text-cleaner.js";

const OFF: AiTextCleanerOptions = {
  dashMode: "keep",
  quoteMode: "keep",
  removeZeroWidth: false,
  fixUnicodeSpaces: false,
  normalizeEllipsis: false,
  normalizeBullets: false,
  removeBoldMarkers: false,
  removeEmoji: false,
  tidyWhitespace: false,
};
const clean = (text: string, o: Partial<AiTextCleanerOptions>) =>
  cleanAiText(text, { ...OFF, ...o });

describe("countAiMarkers / totalMarkers", () => {
  it("returns zeros for empty text", () => {
    expect(totalMarkers(countAiMarkers(""))).toBe(0);
  });

  it("counts each marker type (hand-counted)", () => {
    const c = countAiMarkers("It’s — “great”… **x**  \u{1F680}");
    expect(c).toEqual({
      emDashes: 1,
      enDashes: 0,
      smartQuotes: 3,
      zeroWidth: 0,
      unicodeSpaces: 0,
      ellipses: 1,
      bullets: 0,
      boldMarkers: 1,
      emoji: 1,
      doubleSpaces: 1,
    });
    expect(totalMarkers(c)).toBe(8);
  });

  it("does not count (c), (R), TM signs as emoji", () => {
    expect(countAiMarkers("© ® ™").emoji).toBe(0);
  });
});

describe("cleanAiText", () => {
  it("returns an empty string for empty input", () => {
    expect(cleanAiText("", DEFAULT_OPTIONS)).toBe("");
  });

  it("with all rules off only normalises line endings", () => {
    expect(clean("a — b\r\nc\rd", {})).toBe("a — b\nc\nd");
  });

  describe("dashes", () => {
    it("comma mode turns a spaced or unspaced em dash into a comma", () => {
      expect(clean("It works — mostly.", { dashMode: "comma" })).toBe("It works, mostly.");
      expect(clean("word—word", { dashMode: "comma" })).toBe("word, word");
      expect(clean("a ― b – c", { dashMode: "comma" })).toBe("a, b, c");
    });

    it("comma mode does not double an existing punctuation mark", () => {
      expect(clean("Wait, — he said", { dashMode: "comma" })).toBe("Wait, he said");
    });

    it("hyphen and space modes", () => {
      expect(clean("a — b", { dashMode: "hyphen" })).toBe("a - b");
      expect(clean("a — b", { dashMode: "space" })).toBe("a b");
    });

    it("turns an unspaced range into a hyphen and a spaced one into a spaced hyphen", () => {
      for (const dashMode of ["comma", "hyphen", "space"] as const) {
        expect(clean("1990—2000, pages 5 – 10, 1—2—3", { dashMode })).toBe(
          "1990-2000, pages 5 - 10, 1-2-3",
        );
      }
    });

    it("does not glue numbers across a spaced dash", () => {
      expect(clean("В 2020 — 15 человек", { dashMode: "comma" })).toBe("В 2020 - 15 человек");
      expect(clean("В 2020 — 15 человек", { dashMode: "space" })).toBe("В 2020 - 15 человек");
    });

    it("leaves the minus sign alone", () => {
      const math = "−5 − 3 = −8; 5 − 3; 4−5";
      for (const dashMode of ["comma", "hyphen", "space"] as const) {
        expect(clean(math, { dashMode })).toBe(math);
      }
    });

    it("turns an unspaced en dash between words into a hyphen", () => {
      expect(
        clean("Open Monday–Friday, 9–5. The New York–London flight. See pp. A–Z.", {
          dashMode: "comma",
        }),
      ).toBe("Open Monday-Friday, 9-5. The New York-London flight. See pp. A-Z.");
      // an unspaced em dash is still the AI clause dash
      expect(clean("word—word", { dashMode: "comma" })).toBe("word, word");
    });

    it("keeps every dash of a dialogue line, not only the first", () => {
      const dialogue = "— Привет, — сказал он. — Как дела?\n— Хорошо, — ответила она.";
      for (const dashMode of ["comma", "hyphen", "space"] as const) {
        expect(clean(dialogue, { dashMode })).toBe(dialogue);
      }
      // the narration line after it is still cleaned
      expect(clean("— Да.\nОн ушёл — молча.", { dashMode: "comma" })).toBe(
        "— Да.\nОн ушёл, молча.",
      );
    });

    it("keeps a dash that opens a line (dialogue / list)", () => {
      expect(clean("— Привет!\n  — Пока.", { dashMode: "comma" })).toBe("— Привет!\n  — Пока.");
    });

    it("drops a dangling dash at the end of a line", () => {
      expect(clean("So —\nnext —", { dashMode: "comma" })).toBe("So\nnext");
    });

    it("keep mode leaves dashes alone", () => {
      expect(clean("a — b", { dashMode: "keep" })).toBe("a — b");
    });
  });

  describe("quotes", () => {
    it("straightens curly quotes and primes", () => {
      expect(
        clean("“Hi,” she said. It’s „ok“ 5′ 6″", {
          quoteMode: "straight",
        }),
      ).toBe(`"Hi," she said. It's "ok" 5' 6"`);
    });

    it("keeps inch marks after a digit straight in guillemet mode", () => {
      expect(clean("It's 5\" wide", { quoteMode: "guillemets" })).toBe("It's 5\" wide");
      expect(clean("5′10″ tall", { quoteMode: "guillemets" })).toBe(`5'10" tall`);
    });

    it("uses „лапки“ for a quote inside «ёлочки»", () => {
      expect(clean("“Он сказал: „привет“”", { quoteMode: "guillemets" })).toBe(
        "«Он сказал: „привет“»",
      );
      expect(clean('"a "b" c" "d"', { quoteMode: "guillemets" })).toBe("«a „b“ c» «d»");
    });

    it("converts to guillemets by context, not by alternation", () => {
      expect(clean("“Hi,” she said", { quoteMode: "guillemets" })).toBe("«Hi,» she said");
      // a stray closing quote does not flip later pairs
      expect(clean('x" and "y"', { quoteMode: "guillemets" })).toBe("x» and «y»");
    });
  });

  it("removes zero-width characters, soft hyphens and BOMs but not emoji ZWJ", () => {
    expect(clean("a​b­c﻿d‌e⁠f", { removeZeroWidth: true })).toBe("abcdef");
    const coder = "\u{1F469}‍\u{1F4BB}";
    expect(clean(coder, { removeZeroWidth: true })).toBe(coder);
  });

  it("keeps the zero-width non-joiner inside Persian and Indic words", () => {
    const persian = "می\u200cخواهم";
    expect(clean(persian, { removeZeroWidth: true })).toBe(persian);
    expect(countAiMarkers(persian).zeroWidth).toBe(0);
    // between Latin letters it is still junk
    expect(clean("a\u200cb", { removeZeroWidth: true })).toBe("ab");
  });

  it("removes left-to-right and right-to-left marks", () => {
    expect(clean("a\u200eb\u200fc", { removeZeroWidth: true })).toBe("abc");
    expect(countAiMarkers("a\u200eb\u200fc").zeroWidth).toBe(2);
  });

  it("turns Unicode spaces into plain spaces", () => {
    expect(clean("a b c　d e", { fixUnicodeSpaces: true })).toBe("a b c d e");
  });

  it("expands the ellipsis character", () => {
    expect(clean("Wait…", { normalizeEllipsis: true })).toBe("Wait...");
  });

  it("normalises line-start bullets to hyphens, keeping indentation", () => {
    expect(clean("• one\n  ● two\nmid • dot", { normalizeBullets: true })).toBe(
      "- one\n  - two\nmid • dot",
    );
  });

  it("strips Markdown bold and italic markers but not snake_case or arithmetic", () => {
    expect(
      clean("**bold** and __under__ and *it* but snake_case_x and 2*3*4", {
        removeBoldMarkers: true,
      }),
    ).toBe("bold and under and it but snake_case_x and 2*3*4");
  });

  it("strips _italic_ at word borders but not snake_case", () => {
    expect(
      clean("**bold** and *italic* and _under_ and __dunder__ and _слово_", {
        removeBoldMarkers: true,
      }),
    ).toBe("bold and italic and under and dunder and слово");
    expect(clean("snake_case_x, file_name_v2, снег_и_дождь", { removeBoldMarkers: true })).toBe(
      "snake_case_x, file_name_v2, снег_и_дождь",
    );
    expect(countAiMarkers("_under_").boldMarkers).toBe(1);
  });

  it("removes keycap emoji", () => {
    expect(clean("1\ufe0f\u20e3 #\ufe0f\u20e3 *\u20e3 x", { removeEmoji: true })).toBe("   x");
    expect(countAiMarkers("1\ufe0f\u20e3").emoji).toBe(1);
    // plain digits and # are not emoji
    expect(clean("#1 and 2", { removeEmoji: true })).toBe("#1 and 2");
  });

  it("removes emoji including ZWJ sequences but keeps (c)/(R)/TM", () => {
    expect(clean("Ship \u{1F680}✨ it \u{1F469}‍\u{1F4BB} ©™", { removeEmoji: true })).toBe(
      "Ship  it  ©™",
    );
  });

  it("tidies runs of spaces and trailing spaces per line", () => {
    expect(clean("a   b  \nc  ", { tidyWhitespace: true })).toBe("a b\nc");
  });

  it("keeps indentation and tabs", () => {
    const code =
      "def f():\n    if x:\n        return 1\n\n- item\n  - nested item\n\tTabbed\t\tcolumns";
    expect(clean(code, { tidyWhitespace: true })).toBe(code);
    expect(countAiMarkers(code).doubleSpaces).toBe(0);
  });

  it("removes skin-tone modifiers with their emoji", () => {
    expect(clean("Nice \u{1F44D}\u{1F3FD} job", { removeEmoji: true, tidyWhitespace: true })).toBe(
      "Nice job",
    );
  });

  it("removes flag emoji", () => {
    expect(clean("USA \u{1F1FA}\u{1F1F8} win", { removeEmoji: true, tidyWhitespace: true })).toBe(
      "USA win",
    );
  });
});

describe("cleanAiTextWithStats", () => {
  it("reports no fixes for blank input", () => {
    expect(cleanAiTextWithStats("   \n  ").fixes).toBe(0);
  });

  it("returns zero stats for empty input", () => {
    const r = cleanAiTextWithStats("");
    expect(r.text).toBe("");
    expect(r.fixes).toBe(0);
    expect(r.words).toBe(0);
    expect(r.charactersBefore).toBe(0);
  });

  it("cleans with default options and reports fixes", () => {
    const input = "It’s — “great”… **x**  \u{1F680}";
    const r = cleanAiTextWithStats(input);
    expect(r.text).toBe(`It's, "great"... **x** \u{1F680}`);
    // before 8 markers; after: bold 1 + emoji 1 = 2 (default keeps both) -> 6 fixes
    expect(totalMarkers(r.after)).toBe(2);
    expect(r.fixes).toBe(6);
    expect(r.charactersBefore).toBe(input.length);
    expect(r.charactersAfter).toBe(r.text.length);
    expect(r.words).toBe(4);
  });
});

describe("Markdown headings and rule lines", () => {
  it("strips the # of a heading and keeps its words and indentation", () => {
    expect(clean("### Summary\n## Two words\n   # Indented", { removeBoldMarkers: true })).toBe(
      "Summary\nTwo words\n   Indented",
    );
  });

  it("leaves a hashtag, a #1 and a # with nothing after it", () => {
    const text = "#hashtag\nItem #1\n#\n####### seven";
    expect(clean(text, { removeBoldMarkers: true })).toBe(text);
    expect(countAiMarkers(text).boldMarkers).toBe(0);
  });

  it("drops a rule line together with one of the blank lines around it", () => {
    expect(clean("one\n\n---\n\ntwo", { removeBoldMarkers: true })).toBe("one\n\ntwo");
    expect(clean("one\n***\ntwo\n_ _ _", { removeBoldMarkers: true })).toBe("one\ntwo");
  });

  it("does not read *** as italic or a table separator as a rule", () => {
    expect(clean("a\n***\nb", { removeBoldMarkers: true })).toBe("a\nb");
    const table = "| a | b |\n|---|---|\n| 1 | 2 |";
    expect(clean(table, { removeBoldMarkers: true })).toBe(table);
  });

  it("counts a heading and a rule as Markdown markers", () => {
    expect(countAiMarkers("## Title\n\n---\n\n**bold**").boldMarkers).toBe(3);
    expect(countAiMarkers("a\n***\nb").boldMarkers).toBe(1);
  });
});

describe("guillemets on long text", () => {
  it("handles a 1 MB paste in linear time", () => {
    const para = 'He said "it\'s fine" and "5" is "a "quote" inside".\n';
    const big = para.repeat(Math.ceil(1_000_000 / para.length));
    const start = performance.now();
    const out = cleanAiText(big, { ...OFF, quoteMode: "guillemets" });
    // Quadratic string building took over 8 s here; linear takes well under 0.5 s.
    expect(performance.now() - start).toBeLessThan(3000);
    expect(out.slice(0, para.length)).toBe("He said «it's fine» and «5» is «a „quote“ inside».\n");
  });

  it("resets nesting at a line break and reads the quote after a replaced one", () => {
    expect(clean('"open\n"next"', { quoteMode: "guillemets" })).toBe("«open\n«next»");
    expect(clean('"a "b""', { quoteMode: "guillemets" })).toBe("«a „b“»");
    expect(clean('"', { quoteMode: "guillemets" })).toBe("«");
  });
});

describe("findAiMarkers", () => {
  const show = (text: string) =>
    findAiMarkers(text).map((h) => [h.kind, text.slice(h.index, h.index + h.length)]);

  it("returns nothing for empty or clean text", () => {
    expect(findAiMarkers("")).toEqual([]);
    expect(findAiMarkers("Plain text, nothing to fix.")).toEqual([]);
  });

  it("finds each marker where it is, in order", () => {
    expect(show("It’s — “ok”…  done\u00a0now\u200b 🚀")).toEqual([
      ["smartQuotes", "’"],
      ["emDashes", "—"],
      ["smartQuotes", "“"],
      ["smartQuotes", "”"],
      ["ellipses", "…"],
      ["doubleSpaces", "  "],
      ["unicodeSpaces", "\u00a0"],
      ["zeroWidth", "\u200b"],
      ["emoji", "🚀"],
    ]);
  });

  it("marks only the Markdown markers, not the words between them", () => {
    expect(show("## Hi **bold** and _it_\n\n---")).toEqual([
      ["boldMarkers", "##"],
      ["boldMarkers", "**"],
      ["boldMarkers", "**"],
      ["boldMarkers", "_"],
      ["boldMarkers", "_"],
      ["boldMarkers", "---"],
    ]);
  });

  it("marks the bullet, not the indentation before it", () => {
    const hits = findAiMarkers("  • item");
    expect(hits).toEqual([{ index: 2, length: 1, kind: "bullets" }]);
  });

  it("skips a ZWNJ that spells a Persian word, like the counter", () => {
    const text = "می\u200cخواهم a\u200cb";
    expect(show(text)).toEqual([["zeroWidth", "\u200c"]]);
    expect(findAiMarkers(text)[0].index).toBe(text.lastIndexOf("\u200c"));
  });

  it("keeps a whole emoji sequence as one hit and never overlaps", () => {
    const text = "\u{1F469}\u200d\u{1F4BB} 1\ufe0f\u20e3 \u{1F1FA}\u{1F1F8} ©";
    expect(show(text).map((h) => h[1])).toEqual([
      "\u{1F469}\u200d\u{1F4BB}",
      "1\ufe0f\u20e3",
      "\u{1F1FA}\u{1F1F8}",
    ]);
    const hits = findAiMarkers("***x*** — “a”  b");
    for (let i = 1; i < hits.length; i += 1) {
      expect(hits[i].index).toBeGreaterThanOrEqual(hits[i - 1].index + hits[i - 1].length);
    }
  });

  it("agrees with the counter for one-character markers", () => {
    const text = "a — b – c “d” ’ … \u00a0 \u202f \u200b \u00ad \u2060 \ufeff\n• x\n· y";
    const counts = countAiMarkers(text);
    const hits = findAiMarkers(text);
    for (const kind of [
      "emDashes",
      "enDashes",
      "smartQuotes",
      "zeroWidth",
      "unicodeSpaces",
      "ellipses",
      "bullets",
    ] as const) {
      expect(hits.filter((h) => h.kind === kind).length).toBe(counts[kind]);
    }
  });
});

describe("INVISIBLE_NAMES", () => {
  it("names every character the cleaner removes or swaps unseen", () => {
    const missing: string[] = [];
    for (let cp = 0x80; cp <= 0xffff; cp += 1) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const char = String.fromCharCode(cp);
      const c = countAiMarkers(`a${char}b`);
      if (c.zeroWidth + c.unicodeSpaces > 0 && !INVISIBLE_NAMES[char]) {
        missing.push(codePointLabel(char));
      }
    }
    expect(missing).toEqual([]);
  });

  it("writes code points with four hex digits at least", () => {
    expect(codePointLabel("\u00a0")).toBe("U+00A0");
    expect(codePointLabel("\u{1F680}")).toBe("U+1F680");
  });
});
