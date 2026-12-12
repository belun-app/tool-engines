import { describe, expect, it } from "vitest";
import {
  ENTITY_COUNT,
  decodeHtmlEntities,
  encodeHtmlEntities,
  namedEntity,
} from "./html-entity-encoder.js";

describe("encodeHtmlEntities", () => {
  it("escapes the five markup characters", () => {
    expect(encodeHtmlEntities(`<a href="x">Tom & Jerry's</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;",
    );
  });

  it("leaves non-ASCII alone by default", () => {
    expect(encodeHtmlEntities("Привет © 😀")).toBe("Привет © 😀");
  });

  it("encodes every code point above U+007F as hex entity when asked (surrogates intact)", () => {
    // é = U+E9, П = U+41F, 😀 = U+1F600
    expect(encodeHtmlEntities("é П 😀 a<", true)).toBe("&#xE9; &#x41F; &#x1F600; a&lt;");
  });

  it("returns empty for empty input", () => {
    expect(encodeHtmlEntities("")).toBe("");
  });
});

describe("decodeHtmlEntities", () => {
  it("decodes named entities, including whitespace ones", () => {
    expect(decodeHtmlEntities("&lt;b&gt; &amp; &quot;q&quot; &apos;").result).toBe(`<b> & "q" '`);
    expect(decodeHtmlEntities("&copy;&mdash;&euro;&laquo;&raquo;").result).toBe("©—€«»");
    expect(decodeHtmlEntities("a&nbsp;b").result).toBe("a b");
    expect(decodeHtmlEntities("&Omega;&omega;").result).toBe("Ωω");
  });

  it("decodes decimal and hex numeric entities, including astral code points", () => {
    expect(decodeHtmlEntities("&#38;&#x26;&#128512;&#x1F600;").result).toBe("&&😀😀");
  });

  it("decodes hex references with an uppercase X", () => {
    expect(decodeHtmlEntities("&#X26;").result).toBe("&");
  });

  it("decodes only one level (&amp;lt; -> &lt;)", () => {
    expect(decodeHtmlEntities("&amp;lt;").result).toBe("&lt;");
  });

  it("decodes every named reference of the HTML standard", () => {
    const input =
      "caf&eacute; &Eacute; &uuml; &ouml; &ntilde; &ccedil; &szlig; &iquest; &lambda; " +
      "&theta; &mu; &rArr; &check; &shy; &minus; &asymp; &Alpha;";
    const shy = String.fromCodePoint(0xad);
    expect(decodeHtmlEntities(input).result).toBe(`café É ü ö ñ ç ß ¿ λ θ μ ⇒ ✓ ${shy} − ≈ Α`);
    expect(ENTITY_COUNT).toBe(2231);
    // Longest name, a two-code-point value and the uppercase legacy aliases.
    expect(decodeHtmlEntities("&CounterClockwiseContourIntegral;").result).toBe("∳");
    expect(decodeHtmlEntities("&NotEqualTilde;").result).toBe(String.fromCodePoint(0x2242, 0x338));
    expect(decodeHtmlEntities("&AMP;&COPY;&LT;").result).toBe("&©<");
  });

  it("decodes the legacy names without a semicolon, longest match first", () => {
    expect(decodeHtmlEntities("&amp").result).toBe("&");
    expect(decodeHtmlEntities("&copy 2026").result).toBe("© 2026");
    expect(decodeHtmlEntities("&notin; &notit;").result).toBe("∉ ¬it;");
    // Names that need the semicolon are not decoded without it.
    expect(decodeHtmlEntities("&hellip &rarr").result).toBe("&hellip &rarr");
  });

  it("maps numeric references as browsers do", () => {
    // C1 range read as Windows-1252.
    expect(decodeHtmlEntities("&#150;&#x80;&#153;&#x9F;").result).toBe("–€™Ÿ");
    // Unassigned C1 slots stay as they are.
    expect(decodeHtmlEntities("&#x81;").result).toBe(String.fromCodePoint(0x81));
    // NUL, surrogates and values above U+10FFFF become U+FFFD.
    expect(decodeHtmlEntities("&#0;&#xD800;&#xDFFF;&#x110000;&#99999999999;").result).toBe(
      String.fromCodePoint(0xfffd).repeat(5),
    );
    // The semicolon is optional for numeric references.
    expect(decodeHtmlEntities("&#38 &#x41b").result).toBe("& Л");
  });

  it("leaves unknown names and digitless references as typed and lists the unknown names", () => {
    const r = decodeHtmlEntities("&foo; &#xZZ; &#; &; & x &bogus; &foo;");
    expect(r.result).toBe("&foo; &#xZZ; &#; &; & x &bogus; &foo;");
    expect(r.unknown).toEqual(["&foo;", "&bogus;"]);
    expect(r.decoded).toBe(0);
  });

  it("is case-sensitive for names (&Amp; is not in the standard)", () => {
    expect(decodeHtmlEntities("&Amp;").result).toBe("&Amp;");
  });

  it("counts the references it replaced", () => {
    expect(decodeHtmlEntities("&lt;b&gt; &#38; &copy").decoded).toBe(4);
  });

  it("handles a large input in linear time", () => {
    const big = "&lt;p&gt;caf&eacute; &amp; &#x1F600;&lt;/p&gt;\n".repeat(20000);
    const t = performance.now();
    const r = decodeHtmlEntities(big);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(r.result.startsWith("<p>café & 😀</p>")).toBe(true);
  });

  it("round-trips with the encoder", () => {
    const s = `<p class="x">Ünïcödé & 'quotes' 👋</p>`;
    expect(decodeHtmlEntities(encodeHtmlEntities(s, true)).result).toBe(s);
    expect(decodeHtmlEntities(encodeHtmlEntities(s)).result).toBe(s);
  });

  it("returns empty for empty input and never sets error", () => {
    expect(decodeHtmlEntities("")).toEqual({ result: "", error: null, decoded: 0, unknown: [] });
    expect(decodeHtmlEntities("&#99999999999;").error).toBeNull();
  });
});

describe("namedEntity", () => {
  it("looks up names of the standard, including &apos;", () => {
    expect(namedEntity("apos")).toBe("'");
    expect(namedEntity("nbsp")).toBe(String.fromCodePoint(0xa0));
    expect(namedEntity("bogus")).toBeUndefined();
  });
});
