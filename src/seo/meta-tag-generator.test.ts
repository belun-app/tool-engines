import { describe, expect, it } from "vitest";
import {
  type MetaTagInput,
  collapseWhitespace,
  displayHost,
  generateMetaTags,
  imageCropPercent,
  imageSizeAdvice,
  normalizeKeywords,
  normalizeTwitterHandle,
  parseAddress,
  robotsContent,
} from "./meta-tag-generator.js";

const EMPTY: MetaTagInput = {
  title: "",
  description: "",
  url: "",
  siteName: "",
  imageUrl: "",
  twitterHandle: "",
  ogType: "",
  twitterCard: "",
};
const gen = (o: Partial<MetaTagInput>) => generateMetaTags({ ...EMPTY, ...o });

describe("normalizeTwitterHandle", () => {
  it("adds exactly one @ and trims", () => {
    expect(normalizeTwitterHandle("belun")).toBe("@belun");
    expect(normalizeTwitterHandle("  @@belun ")).toBe("@belun");
    expect(normalizeTwitterHandle("   ")).toBe("");
    expect(normalizeTwitterHandle("@")).toBe("");
  });

  it("takes the name out of a profile link", () => {
    expect(normalizeTwitterHandle("https://x.com/run_lab")).toBe("@run_lab");
    expect(normalizeTwitterHandle("twitter.com/RunLab?lang=en")).toBe("@RunLab");
  });

  it("rejects names with spaces, other characters or more than 15 characters", () => {
    expect(normalizeTwitterHandle("@@run lab")).toBeNull();
    expect(normalizeTwitterHandle("run-lab")).toBeNull();
    expect(normalizeTwitterHandle("пример")).toBeNull();
    expect(normalizeTwitterHandle("a".repeat(16))).toBeNull();
    expect(normalizeTwitterHandle("a".repeat(15))).toBe(`@${"a".repeat(15)}`);
  });
});

describe("parseAddress", () => {
  it("keeps an absolute http(s) URL, normalised", () => {
    expect(parseAddress("https://example.com/page")).toEqual({
      value: "https://example.com/page",
    });
    expect(parseAddress("HTTP://Example.com")).toEqual({ value: "http://example.com/" });
  });

  it("adds https:// to a bare host and says so", () => {
    expect(parseAddress("example.com/page")).toEqual({
      value: "https://example.com/page",
      code: "https-added",
    });
    expect(parseAddress("//cdn.example.com/a.png")).toEqual({
      value: "https://cdn.example.com/a.png",
      code: "https-added",
    });
    expect(parseAddress("localhost:3000/x").value).toBe("https://localhost:3000/x");
  });

  it("refuses javascript:, data:, mailto: and ftp://", () => {
    for (const bad of [
      "javascript:alert(1)",
      "data:image/png;base64,AA",
      "mailto:a@b.c",
      "ftp://a.com/x",
    ]) {
      expect(parseAddress(bad)).toEqual({ value: "", code: "scheme" });
    }
  });

  it("refuses a relative path when there is no base", () => {
    for (const rel of ["/img/og.png", "img/og.png", "og.png", "./og.png", "../og.png"]) {
      expect(parseAddress(rel)).toEqual({ value: "", code: "relative" });
    }
  });

  it("resolves a relative path against the base", () => {
    expect(parseAddress("/img/og.png", "https://example.com/blog/post")).toEqual({
      value: "https://example.com/img/og.png",
      code: "resolved",
    });
    expect(parseAddress("og.png", "https://example.com/blog/post").value).toBe(
      "https://example.com/blog/og.png",
    );
  });

  it("never returns a non-http(s) address, even with a base", () => {
    const base = "https://example.com/blog/post";
    for (const bad of ["javascript:1", "tel:123", "data:1", "mailto:1"]) {
      expect(parseAddress(bad, base)).toEqual({ value: "", code: "scheme" });
      expect(parseAddress(bad)).toEqual({ value: "", code: "scheme" });
    }
    // host:port still reads as an address.
    expect(parseAddress("example.com:8080/x").value).toBe("https://example.com:8080/x");
  });

  it("a dotted first segment that is not a host is a relative path", () => {
    const base = "https://example.com/blog/post";
    expect(parseAddress("v1.2/img.png", base)).toEqual({
      value: "https://example.com/blog/v1.2/img.png",
      code: "resolved",
    });
    expect(parseAddress("file.tiff", base).value).toBe("https://example.com/blog/file.tiff");
    expect(parseAddress("hero.heic", base).value).toBe("https://example.com/blog/hero.heic");
    expect(parseAddress("1.5")).toEqual({ value: "", code: "relative" });
    expect(parseAddress("v1.2/img.png")).toEqual({ value: "", code: "relative" });
    // Real hosts are still hosts.
    expect(parseAddress("192.168.1.10/og.png").value).toBe("https://192.168.1.10/og.png");
    expect(parseAddress("cdn.example.co.uk/a.png").value).toBe("https://cdn.example.co.uk/a.png");
  });

  it("a Cyrillic domain goes into the tags as Punycode, with a note", () => {
    const typed = parseAddress("https://пример.рф/страница");
    expect(typed.code).toBe("encoded");
    expect(typed.value).toBe(
      "https://xn--e1afmkfd.xn--p1ai/%D1%81%D1%82%D1%80%D0%B0%D0%BD%D0%B8%D1%86%D0%B0",
    );
    expect(parseAddress("пример.рф").code).toBe("https-added");
    expect(parseAddress("https://example.com/").code).toBeUndefined();
  });

  it("refuses addresses with spaces or without a dotted host", () => {
    expect(parseAddress("example .com")).toEqual({ value: "", code: "invalid" });
    expect(parseAddress("https://intranet/page")).toEqual({ value: "", code: "invalid" });
  });
});

describe("helpers", () => {
  it("collapses line breaks and runs of spaces", () => {
    expect(collapseWhitespace("  Line one\n\nLine\ttwo  ")).toBe("Line one Line two");
  });

  it("keywords: split on commas, trimmed, repeats dropped", () => {
    expect(normalizeKeywords(" мета теги, SEO ,,seo; генератор\nтеги ")).toBe(
      "мета теги, SEO, генератор, теги",
    );
    expect(normalizeKeywords(" , ")).toBe("");
    expect(gen({ title: "T", keywords: "a, b" }).html).toContain(
      '<meta name="keywords" content="a, b">',
    );
    expect(gen({ title: "T" }).html).not.toContain("keywords");
  });

  it("robots content only for non-default values", () => {
    expect(robotsContent()).toBe("");
    expect(robotsContent(false, true)).toBe("noindex");
    expect(robotsContent(true, false)).toBe("nofollow");
    expect(robotsContent(false, false)).toBe("noindex, nofollow");
  });

  it("image size advice follows Meta's 200 × 200 and 600 × 315 thresholds", () => {
    expect(imageSizeAdvice(199, 400)).toBe("too-small");
    expect(imageSizeAdvice(200, 200)).toBe("small");
    expect(imageSizeAdvice(599, 400)).toBe("small");
    expect(imageSizeAdvice(600, 314)).toBe("small");
    expect(imageSizeAdvice(600, 315)).toBe("ok");
    expect(imageSizeAdvice(1200, 630)).toBe("ok");
  });

  it("crop share for a 1.91:1 frame", () => {
    expect(imageCropPercent(1910, 1000)).toBe(0);
    expect(imageCropPercent(1000, 1000)).toBe(48);
    expect(imageCropPercent(0, 10)).toBe(0);
  });
});

describe("generateMetaTags", () => {
  it("returns empty html and 'empty' statuses for empty input", () => {
    const r = gen({});
    expect(r.html).toBe("");
    expect(r.tagCount).toBe(0);
    expect(r.titleStatus).toBe("empty");
    expect(r.descriptionStatus).toBe("empty");
    expect(r.issues).toEqual([]);
  });

  it("generates the full tag set with defaults for og:type and twitter:card", () => {
    const r = gen({
      title: "  My Page  ",
      description: "About it",
      url: "https://ex.com/",
      siteName: "Ex",
      imageUrl: "https://ex.com/i.png",
      twitterHandle: "ex",
    });
    expect(r.html).toBe(
      [
        "<title>My Page</title>",
        '<meta name="description" content="About it">',
        '<link rel="canonical" href="https://ex.com/">',
        "",
        "<!-- Open Graph -->",
        '<meta property="og:type" content="website">',
        '<meta property="og:title" content="My Page">',
        '<meta property="og:description" content="About it">',
        '<meta property="og:url" content="https://ex.com/">',
        '<meta property="og:site_name" content="Ex">',
        '<meta property="og:image" content="https://ex.com/i.png">',
        "",
        "<!-- Twitter / X -->",
        '<meta name="twitter:card" content="summary_large_image">',
        '<meta name="twitter:title" content="My Page">',
        '<meta name="twitter:description" content="About it">',
        '<meta name="twitter:image" content="https://ex.com/i.png">',
        '<meta name="twitter:site" content="@ex">',
      ].join("\n"),
    );
    expect(r.titleLength).toBe(7);
    expect(r.tagCount).toBe(14);
  });

  it("honours a custom og:type and twitter:card, ignores unknown ones", () => {
    const r = gen({ title: "T", ogType: "article", twitterCard: "summary" });
    expect(r.html).toContain('<meta property="og:type" content="article">');
    expect(r.html).toContain('<meta name="twitter:card" content="summary">');
    const odd = gen({ title: "T", ogType: '"><script>', twitterCard: "player" });
    expect(odd.html).toContain('<meta property="og:type" content="website">');
    expect(odd.html).toContain('<meta name="twitter:card" content="summary_large_image">');
  });

  it("escapes &, <, > and quotes", () => {
    const r = gen({ title: 'Tom & "Jerry" <3' });
    expect(r.html).toContain("<title>Tom &amp; &quot;Jerry&quot; &lt;3</title>");
    expect(r.html).toContain('content="Tom &amp; &quot;Jerry&quot; &lt;3"');
  });

  it("a scheme-less page URL gets https:// in canonical and og:url", () => {
    const r = gen({ title: "T", url: "example.com/page" });
    expect(r.html).toContain('<link rel="canonical" href="https://example.com/page">');
    expect(r.html).toContain('<meta property="og:url" content="https://example.com/page">');
    expect(r.html).not.toContain('href="example.com/page"');
    expect(r.issues).toEqual([
      { field: "url", code: "https-added", value: "https://example.com/page" },
    ]);
  });

  it("a javascript: URL never reaches the output", () => {
    const r = gen({ title: "T", url: "javascript:alert(1)", imageUrl: "javascript:alert(2)" });
    expect(r.html).not.toContain("javascript:");
    expect(r.html).not.toContain("canonical");
    expect(r.url).toBe("");
    expect(r.issues.map((i) => `${i.field}:${i.code}`)).toEqual(["url:scheme", "imageUrl:scheme"]);
  });

  it("a relative image is resolved against the page URL, or left out without one", () => {
    const withPage = gen({ title: "T", url: "https://example.com/blog/", imageUrl: "/img/og.png" });
    expect(withPage.html).toContain(
      '<meta property="og:image" content="https://example.com/img/og.png">',
    );
    expect(withPage.issues).toContainEqual({
      field: "imageUrl",
      code: "resolved",
      value: "https://example.com/img/og.png",
    });
    const alone = gen({ title: "T", imageUrl: "/img/og.png" });
    expect(alone.html).not.toContain("og:image");
    expect(alone.html).not.toContain("twitter:image");
    expect(alone.issues).toEqual([{ field: "imageUrl", code: "relative" }]);
  });

  it("a relative canonical is left out and reported", () => {
    const r = gen({ title: "T", url: "/page" });
    expect(r.html).not.toContain("canonical");
    expect(r.html).not.toContain("og:url");
    expect(r.issues).toEqual([{ field: "url", code: "relative" }]);
  });

  it("line breaks in the description become spaces in all three tags", () => {
    const r = gen({ description: "Line one\nLine two\r\n\r\nthree" });
    expect(r.html.match(/content="Line one Line two three"/g)?.length).toBe(3);
    expect(r.description).toBe("Line one Line two three");
  });

  it("an invalid handle is not emitted and is reported", () => {
    const r = gen({ title: "T", twitterHandle: "@@run lab" });
    expect(r.html).not.toContain("twitter:site");
    expect(r.issues).toEqual([{ field: "twitterHandle", code: "handle" }]);
  });

  it("robots, locale, image alt and basic tags", () => {
    const r = gen({
      title: "T",
      imageUrl: "https://ex.com/i.png",
      imageAlt: " Logo\non white ",
      locale: "ru_RU",
      index: false,
      basics: true,
    });
    const lines = r.html.split("\n");
    expect(lines[0]).toBe('<meta charset="utf-8">');
    expect(lines[1]).toBe('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(r.html).toContain('<meta name="robots" content="noindex">');
    expect(r.html).toContain('<meta property="og:locale" content="ru_RU">');
    expect(r.html).toContain('<meta property="og:image:alt" content="Logo on white">');
    expect(r.html).toContain('<meta name="twitter:image:alt" content="Logo on white">');
    expect(gen({ title: "T", locale: "xx_YY" }).html).not.toContain("og:locale");
    expect(gen({ title: "T", imageAlt: "Alt" }).html).not.toContain("image:alt");
  });

  it("statuses follow the pixel width of the desktop snippet, not a character count", () => {
    // 60 narrow letters fit in 580 px; 45 wide capitals do not.
    expect(gen({ title: "i".repeat(60) }).titleStatus).not.toBe("long");
    expect(gen({ title: "W".repeat(45) }).titleStatus).toBe("long");
    expect(gen({ title: "Short" }).titleStatus).toBe("short");
    expect(gen({ title: "Meta Tag Generator for SEO, Open Graph and X" }).titleStatus).toBe("ok");
  });

  it("the preview cuts a 106-character title and a 399-character description", () => {
    const title =
      "How to Write Meta Tags That Get Clicks: Titles, Descriptions, Open Graph and Twitter Cards";
    const r = gen({
      title: `${title} Explained`,
      description: "Word ".repeat(80),
      url: "example.com/blog/meta-tags",
    });
    expect(r.serp.title.truncated).toBe(true);
    expect(r.serp.title.display.endsWith("…")).toBe(true);
    expect(r.serp.title.display.length).toBeLessThan(r.title.length);
    expect(r.serp.description.truncated).toBe(true);
    expect(r.serp.url.breadcrumb).toBe("example.com › blog › meta-tags");
    expect(r.titleStatus).toBe("long");
  });

  it("previews show a Cyrillic domain in Unicode, as Google does", () => {
    const r = gen({ url: "пример.рф/страница", title: "Т" });
    expect(r.url).toMatch(/^https:\/\/xn--e1afmkfd\.xn--p1ai\//);
    expect(r.serp.url.domain).toBe("пример.рф");
    expect(r.serp.url.breadcrumb).toBe("пример.рф › страница");
    expect(displayHost(r.url)).toBe("пример.рф");
    expect(displayHost("https://www.example.com/a")).toBe("www.example.com");
    expect(displayHost("not a url")).toBe("");
  });

  it("keeps Cyrillic text intact and counts characters, not UTF-16 units", () => {
    const r = gen({ title: "Привет мир 😀" });
    expect(r.html).toContain("<title>Привет мир 😀</title>");
    expect(r.titleLength).toBe(12);
  });

  it("handles a 100 000-character description quickly", () => {
    const start = performance.now();
    const r = gen({ description: "слово ".repeat(20_000) });
    expect(r.descriptionStatus).toBe("long");
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
