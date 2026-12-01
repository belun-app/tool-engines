import { describe, expect, it, vi } from "vitest";
import {
  MAX_URLS_PER_FILE,
  type SitemapInput,
  checkSitemap,
  crawlerFile,
  escapeXml,
  formatPriority,
  generateSitemap,
  isBinary,
  priorityForDepth,
  readSource,
} from "./xml-sitemap-generator.js";

// Lists of 50,000 URLs outlast the default timeout on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const input = (o: Partial<SitemapInput>): SitemapInput => ({
  urls: "",
  baseUrl: "",
  lastmodMode: "none",
  lastmodValue: "",
  changefreq: "",
  priorityMode: "none",
  priorityValue: "",
  today: "2026-11-14",
  ...o,
});
const codes = (r: ReturnType<typeof generateSitemap>) => r.issues.map((i) => i.code);

describe("helpers", () => {
  it("escapeXml escapes the five XML special characters", () => {
    expect(escapeXml(`a&b<c>d"e'f`)).toBe("a&amp;b&lt;c&gt;d&quot;e&apos;f");
  });

  it("formatPriority clamps to 0..1 with one decimal", () => {
    expect(formatPriority(0.25)).toBe("0.3"); // tie rounds up per Number#toFixed
    expect(formatPriority(0.8)).toBe("0.8");
    expect(formatPriority(2)).toBe("1.0");
    expect(formatPriority(-1)).toBe("0.0");
  });

  it("priorityForDepth steps down per segment and floors at 0.3", () => {
    expect([0, 1, 2, 3, 4, 5, 10].map(priorityForDepth)).toEqual([
      "1.0",
      "0.8",
      "0.6",
      "0.5",
      "0.4",
      "0.3",
      "0.3",
    ]);
  });
});

describe("generateSitemap", () => {
  it("returns an empty result with an 'empty' warning for blank input", () => {
    const r = generateSitemap(input({ urls: "  \n\n# comment only\n" }));
    expect(r.content).toBe("");
    expect(r.files).toEqual([]);
    expect(r.urlCount).toBe(0);
    expect(r.bytes).toBe(0);
    expect(codes(r)).toEqual(["empty"]);
  });

  it("builds a minimal valid urlset", () => {
    const r = generateSitemap(input({ urls: "https://example.com/\nhttps://example.com/about" }));
    expect(r.content).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        "  <url>",
        "    <loc>https://example.com/</loc>",
        "  </url>",
        "  <url>",
        "    <loc>https://example.com/about</loc>",
        "  </url>",
        "</urlset>",
        "",
      ].join("\n"),
    );
    expect(r.files).toEqual([{ name: "sitemap.xml", content: r.content }]);
    expect(r.urlCount).toBe(2);
    expect(r.skippedCount).toBe(0);
    expect(r.bytes).toBe(new TextEncoder().encode(r.content).length);
    expect(r.issues).toEqual([]);
  });

  it("escapes ampersands in query strings", () => {
    const r = generateSitemap(input({ urls: "https://example.com/?a=1&b=2" }));
    expect(r.content).toContain("<loc>https://example.com/?a=1&amp;b=2</loc>");
  });

  it("resolves bare paths against the base URL and bare domains with https", () => {
    const r = generateSitemap(
      input({ baseUrl: "example.com/ignored-path", urls: "/about\ncontact\nexample.com/blog" }),
    );
    expect(r.entries.map((e) => e.loc)).toEqual([
      "https://example.com/about",
      "https://example.com/contact",
      "https://example.com/blog",
    ]);
  });

  it("skips unreadable lines with one collapsed invalid-url warning", () => {
    const r = generateSitemap(input({ urls: "/about\nnot a url\nhttps://example.com/" }));
    // no base URL: "/about" and "not a url" are unreadable
    expect(r.urlCount).toBe(1);
    expect(r.skippedCount).toBe(2);
    const issue = r.issues.find((i) => i.code === "invalid-url");
    expect(issue).toMatchObject({ count: 2, value: "/about", level: "warning" });
  });

  it("strips list markers, quotes and angle brackets", () => {
    const r = generateSitemap(
      input({
        urls: '- https://example.com/a\n2. https://example.com/b\n<https://example.com/c>\n"https://example.com/d",',
      }),
    );
    expect(r.entries.map((e) => e.loc)).toEqual([
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
      "https://example.com/d",
    ]);
  });

  it("removes duplicates after normalisation and reports them", () => {
    // "https://Example.com" normalises to "https://example.com/"
    const r = generateSitemap(
      input({ urls: "https://example.com/\nhttps://Example.com\nhttps://example.com/" }),
    );
    expect(r.urlCount).toBe(1);
    expect(r.skippedCount).toBe(2);
    expect(r.issues.find((i) => i.code === "duplicate")?.count).toBe(2);
  });

  it("warns about mixed hosts and http:// URLs", () => {
    const r = generateSitemap(input({ urls: "https://example.com/\nhttp://www.example.com/" }));
    expect(codes(r)).toEqual(["mixed-host", "insecure"]);
    expect(r.issues[0].count).toBe(2);
    expect(r.issues[1].count).toBe(1);
  });

  it("percent-encodes Cyrillic paths and IDN hosts", () => {
    const r = generateSitemap(input({ urls: "https://пример.рф/статья" }));
    // пример.рф -> xn--e1afmkfd.xn--p1ai ; "статья" UTF-8 percent-encoded
    expect(r.entries[0].loc).toBe(
      "https://xn--e1afmkfd.xn--p1ai/%D1%81%D1%82%D0%B0%D1%82%D1%8C%D1%8F",
    );
  });

  it("applies per-line overrides (comma, tab or pipe separated)", () => {
    const r = generateSitemap(
      input({
        urls: [
          "https://example.com/a, 2025-01-02, weekly, 0.7",
          "https://example.com/b\t2025-03-04T10:00:00+03:00\tDAILY\t1",
          "https://example.com/c | never | 0,3",
        ].join("\n"),
      }),
    );
    expect(r.entries).toEqual([
      {
        loc: "https://example.com/a",
        lastmod: "2025-01-02",
        changefreq: "weekly",
        priority: "0.7",
      },
      {
        loc: "https://example.com/b",
        lastmod: "2025-03-04T10:00:00+03:00",
        changefreq: "daily",
        priority: "1.0",
      },
      { loc: "https://example.com/c", changefreq: "never", priority: "0.3" },
    ]);
  });

  it("keeps commas that are part of the URL", () => {
    const r = generateSitemap(input({ urls: "https://example.com/?tags=a,b,c" }));
    expect(r.entries[0].loc).toBe("https://example.com/?tags=a,b,c");
  });

  it("applies global lastmod modes: today and fixed", () => {
    const today = generateSitemap(input({ urls: "https://example.com/", lastmodMode: "today" }));
    expect(today.entries[0].lastmod).toBe("2026-11-14");
    const fixed = generateSitemap(
      input({ urls: "https://example.com/", lastmodMode: "fixed", lastmodValue: "2024-05-06" }),
    );
    expect(fixed.entries[0].lastmod).toBe("2024-05-06");
    expect(fixed.content).toContain("<lastmod>2024-05-06</lastmod>");
  });

  it("reports a bad fixed lastmod as an error and omits the element", () => {
    const r = generateSitemap(
      input({ urls: "https://example.com/", lastmodMode: "fixed", lastmodValue: "06.05.2024" }),
    );
    expect(r.issues).toContainEqual(
      expect.objectContaining({ code: "bad-lastmod", level: "error", value: "06.05.2024" }),
    );
    expect(r.entries[0].lastmod).toBeUndefined();
    expect(r.content).not.toContain("<lastmod>");
  });

  it("a per-line lastmod overrides the global one", () => {
    const r = generateSitemap(
      input({ urls: "https://example.com/, 2020-01-01", lastmodMode: "today" }),
    );
    expect(r.entries[0].lastmod).toBe("2020-01-01");
  });

  it("applies a global changefreq", () => {
    const r = generateSitemap(input({ urls: "https://example.com/", changefreq: "monthly" }));
    expect(r.content).toContain("<changefreq>monthly</changefreq>");
  });

  it("auto priority follows path depth", () => {
    const r = generateSitemap(
      input({
        priorityMode: "auto",
        urls: "https://example.com/\nhttps://example.com/blog/\nhttps://example.com/a/b/c/d/e",
      }),
    );
    expect(r.entries.map((e) => e.priority)).toEqual(["1.0", "0.8", "0.3"]);
  });

  it("fixed priority is clamped and formatted", () => {
    const r = generateSitemap(
      input({ urls: "https://example.com/", priorityMode: "fixed", priorityValue: "0.5" }),
    );
    expect(r.entries[0].priority).toBe("0.5");
    const high = generateSitemap(
      input({ urls: "https://example.com/", priorityMode: "fixed", priorityValue: "7" }),
    );
    expect(high.entries[0].priority).toBe("1.0");
  });

  it("no priority element when priorityMode is none", () => {
    const r = generateSitemap(input({ urls: "https://example.com/", priorityValue: "0.5" }));
    expect(r.content).not.toContain("<priority>");
  });

  it("splits more than 50,000 URLs into chunks plus an index", () => {
    const urls = Array.from(
      { length: MAX_URLS_PER_FILE + 1 },
      (_, i) => `https://example.com/p${i}`,
    ).join("\n");
    const r = generateSitemap(input({ urls, baseUrl: "https://example.com" }));
    expect(r.urlCount).toBe(50001);
    expect(r.files.map((f) => f.name)).toEqual(["sitemap.xml", "sitemap-1.xml", "sitemap-2.xml"]);
    expect(r.content).toContain("<sitemapindex");
    expect(r.content).toContain("<loc>https://example.com/sitemap-2.xml</loc>");
    // index lastmod falls back to today
    expect(r.content).toContain("<lastmod>2026-11-14</lastmod>");
    expect(r.files[2].content.match(/<url>/g)?.length).toBe(1);
    expect(codes(r)).toContain("over-limit");
  });

  it("accepts a decimal comma in the fixed priority", () => {
    const r = generateSitemap(
      input({ urls: "https://example.com/", priorityMode: "fixed", priorityValue: "0,5" }),
    );
    expect(r.entries[0].priority).toBe("0.5");
  });

  it("keeps a trailing ,1 inside a query string", () => {
    const r = generateSitemap(input({ urls: "https://example.com/?ids=3,1" }));
    expect(r.entries[0].loc).toBe("https://example.com/?ids=3,1");
  });

  it("rejects an impossible fixed lastmod date", () => {
    const r = generateSitemap(
      input({ urls: "https://example.com/", lastmodMode: "fixed", lastmodValue: "2024-13-45" }),
    );
    expect(codes(r)).toContain("bad-lastmod");
  });

  // Regression: without a base URL the index pointed at https://example.com/sitemap-1.xml.
  it("points the index at the URLs' own host when no base URL is given", () => {
    const urls = Array.from(
      { length: MAX_URLS_PER_FILE + 1 },
      (_, i) => `https://mysite.org/p${i}`,
    );
    urls.push("https://other.net/x");
    const r = generateSitemap(input({ urls: urls.join("\n") }));
    expect(r.content).toContain("<loc>https://mysite.org/sitemap-1.xml</loc>");
    expect(r.content).toContain("<loc>https://mysite.org/sitemap-2.xml</loc>");
    expect(r.content).not.toContain("example.com");
  });

  // Regression: /a#top was written as its own <loc>.
  it("drops #fragments and deduplicates what is left", () => {
    const r = generateSitemap(
      input({ urls: "https://ex.com/a\nhttps://ex.com/a#top\nhttps://ex.com/b#x" }),
    );
    expect(r.entries.map((e) => e.loc)).toEqual(["https://ex.com/a", "https://ex.com/b"]);
    expect(codes(r)).toContain("duplicate");
  });

  // Regression: 2026-13-45 and a time without a time zone were written as they were.
  it("validates per-row dates and leaves bad ones out with a warning", () => {
    const r = generateSitemap(
      input({
        urls: "https://ex.com/a, 2026-13-45\nhttps://ex.com/b, 2026-02-30\nhttps://ex.com/c, 2026-09-20T14:30\nhttps://ex.com/d, 2026-09-20T14:30+03:00",
      }),
    );
    expect(r.entries.map((e) => e.loc)).toEqual([
      "https://ex.com/a",
      "https://ex.com/b",
      "https://ex.com/c",
      "https://ex.com/d",
    ]);
    expect(r.entries.map((e) => e.lastmod)).toEqual([
      undefined,
      undefined,
      undefined,
      "2026-09-20T14:30+03:00",
    ]);
    const issue = r.issues.find((i) => i.code === "bad-lastmod");
    expect(issue?.value).toBe("2026-13-45");
    expect(issue?.count).toBe(3);
  });

  // Regression: in "today" mode a row with a bad date got today's date, though the
  // warning said the element was left out.
  it("leaves lastmod out for a row with a bad date even in today mode", () => {
    const r = generateSitemap(
      input({
        urls: "https://ex.com/a, 2026-13-45\nhttps://ex.com/b",
        lastmodMode: "today",
      }),
    );
    expect(r.entries.map((e) => e.lastmod)).toEqual([undefined, "2026-11-14"]);
    expect(r.content.match(/<lastmod>/g)).toHaveLength(1);
    expect(r.issues.find((i) => i.code === "bad-lastmod")?.message).toContain("left out");
  });

  // Regression: "https://example.com/c, 14.11.2026" became the URL ".../c,%2014.11.2026".
  it("reads day-first dates after a comma as lastmod, never as part of the URL", () => {
    const r = generateSitemap(
      input({
        urls: [
          "https://ex.com/a, 14.11.2026",
          "https://ex.com/b, 1.2.2026, weekly",
          "https://ex.com/c, 14/11/2026",
          "https://ex.com/d, 31.02.2026",
          "https://ex.com/e | 05.06.2025",
        ].join("\n"),
      }),
    );
    expect(r.entries.map((e) => e.loc)).toEqual([
      "https://ex.com/a",
      "https://ex.com/b",
      "https://ex.com/c",
      "https://ex.com/d",
      "https://ex.com/e",
    ]);
    expect(r.entries.map((e) => e.lastmod)).toEqual([
      "2026-11-14",
      "2026-02-01",
      "2026-11-14",
      undefined,
      "2025-06-05",
    ]);
    expect(r.entries[1].changefreq).toBe("weekly");
    const issue = r.issues.find((i) => i.code === "bad-lastmod");
    expect(issue?.value).toBe("31.02.2026");
    expect(issue?.count).toBe(1);
  });

  it("requires a time zone on a fixed timestamp", () => {
    const r = generateSitemap(
      input({ urls: "https://ex.com/", lastmodMode: "fixed", lastmodValue: "2026-09-20T14:30" }),
    );
    expect(codes(r)).toContain("bad-lastmod");
    expect(r.entries[0].lastmod).toBeUndefined();
  });

  // Regression: an emptied priority field wrote <priority>0.0</priority> everywhere.
  it("omits priority when the fixed value is empty", () => {
    const r = generateSitemap(
      input({ urls: "https://ex.com/a", priorityMode: "fixed", priorityValue: "  " }),
    );
    expect(r.entries[0].priority).toBeUndefined();
    expect(
      generateSitemap(
        input({ urls: "https://ex.com/a", priorityMode: "fixed", priorityValue: "0,7" }),
      ).entries[0].priority,
    ).toBe("0.7");
  });

  // Regression: a 2,115-character URL was written without a word.
  it("skips URLs of 2,048 characters or more with a too-long warning", () => {
    const long = `https://ex.com/${"a".repeat(2100)}`;
    const r = generateSitemap(input({ urls: `${long}\nhttps://ex.com/ok` }));
    expect(r.entries.map((e) => e.loc)).toEqual(["https://ex.com/ok"]);
    expect(codes(r)).toContain("too-long");
    expect(r.skippedCount).toBe(1);
  });

  // Regression: a list over 50 MB came out as one file with "split it yourself".
  it("splits by size as well as by count", () => {
    const path = "x".repeat(1400);
    const urls = Array.from({ length: 40000 }, (_, i) => `https://ex.com/${path}/${i}`).join("\n");
    const r = generateSitemap(input({ urls }));
    expect(r.files.length).toBeGreaterThan(2);
    expect(r.files[0].content).toContain("<sitemapindex");
    for (const f of r.files.slice(1)) expect(f.content.length).toBeLessThanOrEqual(52428800);
    expect(codes(r)).toContain("over-size");
    const total = r.files
      .slice(1)
      .reduce((n, f) => n + (f.content.match(/<url>/g)?.length ?? 0), 0);
    expect(total).toBe(40000);
  });

  it("does not parse absolute URLs again when only the base URL changes", () => {
    // Count URL parses by wrapping the global URL class the module uses.
    const RealURL = globalThis.URL;
    let parses = 0;
    vi.stubGlobal(
      "URL",
      class extends RealURL {
        constructor(url: string | URL, base?: string | URL) {
          super(url, base);
          parses++;
        }
      },
    );
    const urls = Array.from(
      { length: 5000 },
      (_, i) => `https://reparse-check.example/section/page-${i}`,
    ).join("\n");
    expect(generateSitemap(input({ urls })).urlCount).toBe(5000);
    expect(parses).toBeGreaterThanOrEqual(5000);
    parses = 0;
    const r = generateSitemap(input({ urls, baseUrl: "h" }));
    expect(r.urlCount).toBe(5000);
    // Only the base URL itself (and similar per-run work) may be parsed, not the list.
    expect(parses).toBeLessThan(50);
  });
});

describe("rows that are not one clean address", () => {
  const BASE = "https://example.com";
  const locs = (urls: string, baseUrl = BASE) =>
    generateSitemap(input({ urls, baseUrl })).entries.map((e) => e.loc.replace(BASE, ""));

  // Regression: with a base URL these became pages like https://example.com/mailto:me@example.com.
  it("skips and reports lines that are not web addresses, base URL or not", () => {
    const bad = [
      "ftp://example.com/file",
      "mailto:me@example.com",
      "tel:+123",
      "javascript:alert(1)",
      "data:text/html,x",
      "http:/example.com/x",
      "localhost:3000/x",
      "me@example.com",
    ];
    for (const baseUrl of ["", BASE]) {
      const r = generateSitemap(
        input({ urls: [...bad, "https://example.com/ok"].join("\n"), baseUrl }),
      );
      expect(r.entries.map((e) => e.loc)).toEqual(["https://example.com/ok"]);
      expect(r.skippedCount).toBe(bad.length);
      expect(r.issues.find((i) => i.code === "invalid-url")).toMatchObject({
        count: bad.length,
        value: bad[0],
      });
    }
  });

  it("still resolves real paths against the base URL", () => {
    expect(locs("/a\nabout\nabout.html\n@user/post\nwiki/Talk:Main\nr?u=https://x.com/")).toEqual([
      "/a",
      "/about",
      "/about.html",
      "/@user/post",
      "/wiki/Talk:Main",
      "/r?u=https://x.com/",
    ]);
    expect(locs("пример.рф/a\nexample.com:8080/x\n//cdn.example.com/x")).toEqual([
      "https://xn--e1afmkfd.xn--p1ai/a",
      ":8080/x",
      "https://cdn.example.com/x",
    ]);
  });

  // Regression: a tab glued the two into /ahttps://example.com/b, a space and a comma into %20.
  it("makes a row of every address on a line", () => {
    for (const gap of ["\t", " ", ", ", ",", ";", " | ", ""]) {
      const urls = `${BASE}/a${gap}${BASE}/b`;
      expect(locs(urls), JSON.stringify(gap)).toEqual(["/a", "/b"]);
      const issue = generateSitemap(input({ urls })).issues.find((i) => i.code === "several-urls");
      expect(issue, JSON.stringify(gap)).toMatchObject({ count: 1, value: urls });
    }
    expect(locs(`"${BASE}/a","${BASE}/b"`)).toEqual(["/a", "/b"]);
    expect(locs(`- ${BASE}/a ${BASE}/b`)).toEqual(["/a", "/b"]);
    expect(locs("/a /b\n/c\t/d\n/e, https://example.com/f")).toEqual([
      "/a",
      "/b",
      "/c",
      "/d",
      "/e",
      "/f",
    ]);
  });

  it("gives each of them its own fields", () => {
    const r = generateSitemap(input({ urls: `${BASE}/a, 2026-01-02, ${BASE}/b, weekly` }));
    expect(r.entries).toEqual([
      { loc: `${BASE}/a`, lastmod: "2026-01-02" },
      { loc: `${BASE}/b`, changefreq: "weekly" },
    ]);
  });

  it("follows the base URL when only the second address is a path", () => {
    const urls = "https://example.com/a\t/b";
    expect(locs(urls, "https://one.com")).toEqual(["/a", "https://one.com/b"]);
    expect(locs(urls, "https://two.com")).toEqual(["/a", "https://two.com/b"]);
  });

  it("leaves an address inside another one alone", () => {
    for (const url of [
      "https://web.archive.org/web/2020/https://example.com/",
      "https://ex.com/r?url=https://a.com/",
      "https://ex.com/r?url=https://a.com/,https://b.com/",
    ]) {
      const r = generateSitemap(input({ urls: url }));
      expect(r.entries.map((e) => e.loc)).toEqual([url]);
      expect(codes(r)).toEqual([]);
    }
  });

  it("keeps pictures and named fields on their row, whatever separates them", () => {
    for (const gap of ["\t", " ", ", ", ";"]) {
      const r = generateSitemap(input({ urls: `${BASE}/a${gap}${BASE}/a.jpg` }));
      expect(r.entries, JSON.stringify(gap)).toEqual([
        { loc: `${BASE}/a`, images: [`${BASE}/a.jpg`] },
      ]);
    }
    const named = generateSitemap(
      input({ urls: `${BASE}/a, image = ${BASE}/x, de = ${BASE}/de`, partner: "bing" }),
    );
    expect(named.entries).toHaveLength(1);
    expect(named.entries[0].images).toEqual([`${BASE}/x`]);
    expect(codes(named)).toEqual([]);
  });

  // Regression: the comma in a picture's own address ended the field, and the rest of the row
  // became a page: an imported image sitemap lost its Cloudinary pictures that way.
  const CDN = "https://res.cloudinary.com/demo/image/upload";
  const PICTURES = [
    `${CDN}/c_fill,w_300,h_200/sample.jpg`,
    `${BASE}/cdn-cgi/image/width=80,quality=75/img/a.jpg`,
    `${BASE}/img/a;v=2.jpg`,
    `${BASE}/img/a.jpg?size=80;90`,
    `${BASE}/img/o'brien.png`,
  ];

  it("keeps a picture with commas in its address on its row", () => {
    for (const picture of PICTURES) {
      const entries = [{ loc: `${BASE}/a`, images: [picture] }];
      for (const gap of ["\t", ", ", ",", "; ", " "]) {
        const r = generateSitemap(input({ urls: `${BASE}/a${gap}${picture}` }));
        expect(r.entries, JSON.stringify(gap) + picture).toEqual(entries);
        expect(codes(r).filter((c) => c === "several-urls" || c === "bad-field")).toEqual([]);
      }
    }
    for (const gap of [" | ", "|", "\t"])
      for (const picture of [...PICTURES, `${BASE}/img/a|b.jpg`].slice(0, gap === "\t" ? 6 : 5)) {
        const r = generateSitemap(
          input({ urls: `${BASE}/a${gap}${picture}${gap}2026-01-02${gap}${BASE}/b.png${gap}0.5` }),
        );
        expect(r.entries, JSON.stringify(gap) + picture).toEqual([
          {
            loc: `${BASE}/a`,
            images: [picture, `${BASE}/b.png`],
            lastmod: "2026-01-02",
            priority: "0.5",
          },
        ]);
        expect(codes(r)).toEqual([]);
      }
    const comma = generateSitemap(
      input({ urls: `${BASE}/a, ${PICTURES[0]}, weekly,${BASE}/b.png,2026-01-02` }),
    );
    expect(comma.entries).toEqual([
      {
        loc: `${BASE}/a`,
        images: [PICTURES[0], `${BASE}/b.png`],
        changefreq: "weekly",
        lastmod: "2026-01-02",
      },
    ]);
  });

  it("keeps the pictures of an imported sitemap and of a crawl CSV", () => {
    const xml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${PICTURES.map(
      (src, i) =>
        `<url><loc>${BASE}/${i}</loc><lastmod>2026-11-1${i}</lastmod><image:image><image:loc>${escapeXml(src)}</image:loc></image:image></url>`,
    ).join("")}</urlset>`;
    const r = generateSitemap(
      input({ urls: readSource(xml, { partner: "bing" }).lines.join("\n") }),
    );
    expect(r.entries.map((e) => e.images)).toEqual(PICTURES.map((src) => [src]));
    expect(r.urlCount).toBe(PICTURES.length);
    const csv = readSource(
      `URL,Status Code,Images\n${BASE}/,200,"${CDN}/f_auto,q_auto/hero.jpg ${BASE}/img/logo.png"\n`,
    );
    const crawled = generateSitemap(input({ urls: csv.lines.join("\n"), partner: "yandex" }));
    expect(crawled.entries).toEqual([
      { loc: `${BASE}/`, images: [`${CDN}/f_auto,q_auto/hero.jpg`, `${BASE}/img/logo.png`] },
    ]);
  });

  it("keeps a page with commas in its address whole, next to another one", () => {
    expect(locs(`${BASE}/list/a,b;c\t${BASE}/d|e`)).toEqual(["/list/a,b;c", "/d|e"]);
    expect(locs(`${BASE}/list/a,b, ${BASE}/c,d`)).toEqual(["/list/a,b", "/c,d"]);
  });

  it("does not cut a path out of a title", () => {
    expect(locs(`${BASE}/a\tRock and /or pop\n${BASE}/b\t/c weekly /d`)).toEqual([
      "/a",
      "/b",
      "/c%20weekly",
      "/d",
    ]);
  });

  // Regression: a run of spaces was matched in three nested ways, 1,000 of them took seconds.
  it("stays fast on long runs of spaces, commas, quotes and digits", () => {
    const rows = [
      " ",
      ",",
      '"',
      ", ",
      "1",
      "/",
      '"/',
      " /",
      ",1",
      ";",
      "a.",
      "é",
      "https:/",
    ].flatMap((run) => {
      const long = run.repeat(20_000);
      return [
        `/a${long}b`,
        `${BASE}/a?q=${long}x ${BASE}/b`,
        `${BASE}/a, ${BASE}/${long}x`,
        `${BASE}/a\t${long}x\t${BASE}/b`,
        `${BASE}/a, ${long}x`,
      ];
    });
    rows.push(`/a${",https://x.io".repeat(4000)}`, `/a?b${"ahttps://x.io".repeat(4000)}`);
    const started = performance.now();
    for (const urls of rows) generateSitemap(input({ urls, baseUrl: BASE }));
    expect(performance.now() - started).toBeLessThan(15_000);
  }, 60_000);

  it("reads a decimal comma as one number", () => {
    const r = generateSitemap(
      input({
        urls: `${BASE}/a, 0,5\n${BASE}/b, 2026-01-02, weekly, 1,0\n${BASE}/c,2026-01-02,"0,3"\n${BASE}/d, 7,5\n${BASE}/e?ids=3,1`,
      }),
    );
    expect(r.entries.map((e) => e.priority)).toEqual(["0.5", "1.0", "0.3", undefined, undefined]);
    expect(r.entries[4].loc).toBe(`${BASE}/e?ids=3,1`);
    expect(r.issues).toMatchObject([{ code: "bad-priority", value: "7,5", count: 1 }]);
  });

  // After ", " a lone word or number is a field, so the address ends there; the note names it.
  it("says which word it did not read as part of the address", () => {
    const r = generateSitemap(input({ urls: `${BASE}/Smith, John\n${BASE}/s?q=a, b` }));
    expect(r.entries.map((e) => e.loc)).toEqual([`${BASE}/Smith`, `${BASE}/s?q=a`]);
    expect(r.issues).toMatchObject([{ code: "bad-field", value: "John", count: 2 }]);
    expect(locs(`${BASE}/Smith,John\n${BASE}/Smith, John and Co`)).toEqual([
      "/Smith,John",
      "/Smith,%20John%20and%20Co",
    ]);
  });

  it("does not take a file name for a domain", () => {
    expect(locs("sitemap.xml\nfeed.xml\nabout.html?x=1\nprice.xlsx")).toEqual([
      "/sitemap.xml",
      "/feed.xml",
      "/about.html?x=1",
      "/price.xlsx",
    ]);
    expect(locs("sitemap.xml\nabout.html", "")).toEqual([]);
  });

  it("does not read a title before the address as a page", () => {
    for (const urls of [
      "About us\thttps://ex.com/a",
      "About,https://ex.com/a",
      "1\thttps://ex.com/a",
    ]) {
      const r = generateSitemap(input({ urls, baseUrl: BASE }));
      expect(r.entries).toEqual([]);
      expect(codes(r)).toEqual(["invalid-url", "empty"]);
    }
  });

  // Regression: a word or a number after a tab or a comma was glued to the address.
  it("never glues a field to the address", () => {
    const r = generateSitemap(
      input({
        urls: `${BASE}/a\tAbout us\n${BASE}/b, sometimes\n${BASE}/c, 7\n${BASE}/d, 2026/09/20`,
      }),
    );
    expect(r.entries.map((e) => e.loc.replace(BASE, ""))).toEqual(["/a", "/b", "/c", "/d"]);
    expect(codes(r)).toEqual(["bad-lastmod", "bad-priority", "bad-field"]);
    expect(r.issues[2]).toMatchObject({ value: "About us", count: 2 });
  });

  it("reads the quoted fields of a spreadsheet", () => {
    const r = generateSitemap(input({ urls: `"${BASE}/a","2026-01-02","weekly","0.5"` }));
    expect(r.entries).toEqual([
      { loc: `${BASE}/a`, lastmod: "2026-01-02", changefreq: "weekly", priority: "0.5" },
    ]);
    expect(codes(r)).toEqual([]);
  });

  // Regression: these values were dropped, replaced by the defaults or clamped without a word.
  it("reports a priority and a frequency that do not exist", () => {
    const r = generateSitemap(
      input({
        urls: `${BASE}/g, 2026-11-10, weekly, 7\n${BASE}/h, 2026-11-10, sometimes, abc\n${BASE}/i, 1.5`,
        priorityMode: "auto",
        changefreq: "daily",
      }),
    );
    expect(r.entries.map((e) => [e.changefreq, e.priority])).toEqual([
      ["weekly", undefined],
      ["daily", "0.8"],
      ["daily", undefined],
    ]);
    expect(r.issues.find((i) => i.code === "bad-priority")).toMatchObject({ value: "7", count: 2 });
    expect(r.issues.find((i) => i.code === "bad-field")).toMatchObject({
      value: "sometimes",
      count: 2,
    });
  });

  it("leaves out and reports a date that has not come yet", () => {
    const r = generateSitemap(
      input({
        urls: [
          `${BASE}/a, 2126-01-01`,
          `${BASE}/b, 2026-11-14`,
          `${BASE}/c, 2026-11-15T01:00:00+12:00`,
          `${BASE}/d, 2026-11-16T01:00:00+12:00`,
        ].join("\n"),
      }),
    );
    expect(r.entries.map((e) => e.lastmod)).toEqual([
      undefined,
      "2026-11-14",
      "2026-11-15T01:00:00+12:00",
      undefined,
    ]);
    expect(r.issues).toMatchObject([{ code: "future-lastmod", value: "2126-01-01", count: 2 }]);
    const fixed = generateSitemap(
      input({ urls: `${BASE}/a`, lastmodMode: "fixed", lastmodValue: "2027-01-01" }),
    );
    expect(fixed.entries[0].lastmod).toBeUndefined();
    expect(codes(fixed)).toEqual(["future-lastmod"]);
  });

  it("writes no hreflang for a language code that does not exist, and says so", () => {
    const urls = `${BASE}/p\n${BASE}/uk/p\n${BASE}/de/p`;
    const r = generateSitemap(
      input({ urls, locales: "en=/, en-UK=/uk/, de=/de/", partner: "bing" }),
    );
    expect(r.content).not.toContain("en-UK");
    expect(r.entries[0].alternates?.map((a) => a.lang)).toEqual(["en", "de"]);
    expect(r.entries[1].alternates).toBeUndefined();
    expect(codes(r)).toEqual(["bad-hreflang"]);
    expect(r.issues[0].value).toBe("en-UK");
    const pair = generateSitemap(input({ urls, locales: "en=/, en-UK=/uk/" }));
    expect(pair.content).not.toContain("hreflang");
    expect(codes(pair)).toContain("bad-hreflang");
  });

  it("says how many hosts it did not name", () => {
    const list = (n: number) =>
      ["a", "b", "c", "d", "e"]
        .slice(0, n)
        .map((h) => `https://${h}.com/`)
        .join("\n");
    const four = generateSitemap(input({ urls: list(4) })).issues[0];
    expect(four.message).toContain("4 different hosts (a.com, b.com, c.com and 1 more)");
    expect(four.value).toBe("a.com, b.com, c.com…");
    const three = generateSitemap(input({ urls: list(3) })).issues[0];
    expect(three.message).toContain("(a.com, b.com, c.com)");
    const xml = generateSitemap(input({ urls: list(5) })).content;
    expect(checkSitemap(xml).issues.find((i) => i.code === "mixed-host")?.value).toBe(
      "a.com, b.com, c.com… (5)",
    );
  });
});

describe("isBinary", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it("tells pictures, documents and archives from text", () => {
    expect(isBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe(true);
    expect(isBinary(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(isBinary(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]))).toBe(true);
    expect(isBinary(bytes("%PDF-1.7\n"))).toBe(true);
    expect(isBinary(new Uint8Array([0x61, 0x00, 0x62]))).toBe(true);
  });

  it("lets every text format through", () => {
    expect(isBinary(bytes("<?xml version='1.0'?>"))).toBe(false);
    expect(isBinary(new Uint8Array([0xef, 0xbb, 0xbf, 0x68]))).toBe(false);
    // windows-1251
    expect(isBinary(new Uint8Array([0xe0, 0xe1, 0x0a]))).toBe(false);
    expect(isBinary(new Uint8Array())).toBe(false);
  });
});

describe("crawlerFile for the Russian page", () => {
  it("prints Russian and is the same program otherwise", () => {
    const options = { start: "https://ex.com", max: 0, pause: 0 };
    const ru = crawlerFile({ ...options, ru: true });
    const en = crawlerFile(options);
    expect(ru).toContain("Запрошено страниц: ");
    expect(ru).not.toContain("Stopping");
    expect(en).not.toMatch(/[а-я]/i);
    const code = (text: string) =>
      text
        .split("\n")
        .filter((l) => !/console\.|^\/\/|^ {2}\+ \((?:files|shared)/.test(l))
        .join("\n");
    expect(code(ru)).toBe(code(en));
  });
});
