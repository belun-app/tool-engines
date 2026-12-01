import { describe, expect, it, vi } from "vitest";
import {
  SITEMAP_CHECK_CODES,
  type SitemapCheckCode,
  type SitemapInput,
  buildHtmlSitemap,
  buildUrlList,
  checkSitemap,
  cleanFileName,
  crawlScript,
  detectSource,
  generateSitemap,
  isStaticPage,
  parseLocales,
  parseRobots,
  readSource,
  readStaticSite,
  robotsChecker,
  sectionOf,
  stripTrackingParams,
} from "./xml-sitemap-generator.js";

// Files at the protocol limits outlast the default timeout on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const input = (o: Partial<SitemapInput>): SitemapInput => ({
  urls: "",
  baseUrl: "",
  lastmodMode: "none",
  lastmodValue: "",
  changefreq: "",
  priorityMode: "none",
  priorityValue: "",
  today: "2026-11-24",
  ...o,
});
const locs = (o: Partial<SitemapInput>) => generateSitemap(input(o)).entries.map((e) => e.loc);
const issue = (o: Partial<SitemapInput>, code: string) =>
  generateSitemap(input(o)).issues.find((i) => i.code === code);

const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const DECL = '<?xml version="1.0" encoding="UTF-8"?>\n';
const sitemap = (body: string, attrs = "") => `${DECL}<urlset ${NS}${attrs}>\n${body}\n</urlset>\n`;
const XHTML = ' xmlns:xhtml="http://www.w3.org/1999/xhtml"';
const url = (inner: string) => `<url>${inner}</url>`;
const codesOf = (xml: string, options = {}) => checkSitemap(xml, options).issues.map((i) => i.code);

describe("robots.txt matching", () => {
  it("picks the crawler's own group and ignores * when there is one", () => {
    const check = robotsChecker(
      "User-agent: *\nDisallow: /\n\nUser-agent: Yandex\nDisallow: /cart\n\nUser-agent: Googlebot\nDisallow: /tmp",
    );
    expect(check("/cart")).toEqual({ google: true, yandex: false, bing: false });
    expect(check("/tmp/x")).toEqual({ google: false, yandex: true, bing: false });
    expect(check("/about")).toEqual({ google: true, yandex: true, bing: false });
  });

  it("prefers YandexBot to Yandex", () => {
    const check = robotsChecker(
      "User-agent: Yandex\nDisallow: /a\nUser-agent: YandexBot\nDisallow: /b",
    );
    expect(check("/a").yandex).toBe(true);
    expect(check("/b").yandex).toBe(false);
  });

  it("lets the longest rule win and Allow win a tie", () => {
    const check = robotsChecker(
      "User-agent: *\nDisallow: /catalog/\nAllow: /catalog/shoes\nDisallow: /same\nAllow: /same",
    );
    expect(check("/catalog/shoes/red").google).toBe(true);
    expect(check("/catalog/hats").google).toBe(false);
    expect(check("/same").google).toBe(true);
  });

  it("understands * and $, and an empty Disallow", () => {
    const check = robotsChecker("User-agent: *\nDisallow: /*?sort=\nDisallow: /*.pdf$");
    expect(check("/list?sort=price").google).toBe(false);
    expect(check("/list?page=2").google).toBe(true);
    expect(check("/a/b.pdf").google).toBe(false);
    expect(check("/a/b.pdf?x").google).toBe(true);
    expect(robotsChecker("User-agent: *\nDisallow:")("/x").google).toBe(true);
    expect(robotsChecker("")("/x").google).toBe(true);
  });

  it("compares Cyrillic rules with percent-encoded URLs, whatever the escape case", () => {
    const check = robotsChecker("User-agent: *\nDisallow: /корзина");
    expect(check("/%D0%BA%D0%BE%D1%80%D0%B7%D0%B8%D0%BD%D0%B0/1").google).toBe(false);
    expect(check("/%d0%ba%d0%be%d1%80%d0%b7%d0%b8%d0%bd%d0%b0").google).toBe(false);
  });

  it("groups consecutive agents, drops comments and collects sitemaps", () => {
    const r = parseRobots(
      "User-agent: a # x\nUser-agent: b\nDisallow: /p # note\nUser-agent: c\nDisallow: /q\nSitemap: https://x.ru/s.xml",
    );
    expect(r.groups.map((g) => g.agents)).toEqual([["a", "b"], ["c"]]);
    expect(r.groups[0].rules).toEqual([{ allow: false, pattern: "/p" }]);
    expect(r.sitemaps).toEqual(["https://x.ru/s.xml"]);
  });

  it("does not blow up on a mask made of asterisks", () => {
    const check = robotsChecker(`User-agent: *\nDisallow: /${"*a".repeat(60)}b$`);
    const started = performance.now();
    expect(check(`/${"a".repeat(1500)}`).google).toBe(true);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("cleaning the list", () => {
  it("leaves out masks, counts them and names the first", () => {
    const o = {
      urls: "https://x.ru/a\nhttps://x.ru/tag/one\nhttps://x.ru/b?sort=up\nhttps://x.ru/tagged",
      exclude: "# comment\n/tag/\n?sort=",
    };
    expect(locs(o)).toEqual(["https://x.ru/a", "https://x.ru/tagged"]);
    expect(issue(o, "excluded")).toMatchObject({
      level: "info",
      count: 2,
      value: "https://x.ru/tag/one",
    });
    expect(generateSitemap(input(o)).skippedCount).toBe(2);
  });

  it("reads a mask typed as a full address and Cyrillic masks", () => {
    expect(
      locs({ urls: "https://x.ru/теги/1\nhttps://x.ru/b", exclude: "https://x.ru/теги/" }),
    ).toEqual(["https://x.ru/b"]);
  });

  it("drops URLs closed to both engines and keeps, with a warning, those closed to one", () => {
    const o = {
      urls: "https://x.ru/a\nhttps://x.ru/admin/1\nhttps://x.ru/ya",
      robots:
        "User-agent: *\nDisallow: /admin\nUser-agent: Yandex\nDisallow: /admin\nDisallow: /ya",
    };
    expect(locs(o)).toEqual(["https://x.ru/a", "https://x.ru/ya"]);
    expect(issue(o, "robots-blocked")?.count).toBe(1);
    expect(issue(o, "robots-partial")).toMatchObject({ count: 1, value: "https://x.ru/ya" });
  });

  it("removes tracking parameters, keeps real ones as written, and dedupes the result", () => {
    expect(stripTrackingParams("https://x.ru/a?utm_source=ya&id=1&yclid=2")).toBe(
      "https://x.ru/a?id=1",
    );
    expect(stripTrackingParams("https://x.ru/a?gclid=1")).toBe("https://x.ru/a");
    expect(stripTrackingParams("https://x.ru/a?q=%D1%8F&from=x")).toBe(
      "https://x.ru/a?q=%D1%8F&from=x",
    );
    const o = {
      urls: "https://x.ru/a\nhttps://x.ru/a?utm_medium=cpc",
      stripTracking: true,
    };
    expect(locs(o)).toEqual(["https://x.ru/a"]);
    expect(issue(o, "tracking")?.count).toBe(1);
    expect(issue(o, "duplicate")?.count).toBe(1);
  });

  it("unifies http and the trailing slash without touching files, the root or the query", () => {
    const urls = "http://x.ru\nhttp://x.ru/a\nhttp://x.ru/b/?p=1\nhttp://x.ru/c.pdf";
    expect(locs({ urls, forceHttps: true, slash: "add" })).toEqual([
      "https://x.ru/",
      "https://x.ru/a/",
      "https://x.ru/b/?p=1",
      "https://x.ru/c.pdf",
    ]);
    expect(locs({ urls, forceHttps: true, slash: "remove" })).toEqual([
      "https://x.ru/",
      "https://x.ru/a",
      "https://x.ru/b?p=1",
      "https://x.ru/c.pdf",
    ]);
    expect(issue({ urls, forceHttps: true }, "insecure")).toBeUndefined();
  });

  it("applies changed options to a list it has already seen", () => {
    const urls = "https://x.ru/a\nhttps://x.ru/b";
    expect(locs({ urls, exclude: "/a" })).toEqual(["https://x.ru/b"]);
    expect(locs({ urls, exclude: "/b" })).toEqual(["https://x.ru/a"]);
    expect(locs({ urls })).toEqual(["https://x.ru/a", "https://x.ru/b"]);
  });

  it("keeps a raw | inside an address that has no overrides", () => {
    expect(locs({ urls: "https://x.ru/?q=a|b" })).toEqual(["https://x.ru/?q=a|b"]);
  });

  it("warns about a path Yandex would reject but Google accepts", () => {
    const at = `https://x.ru/${"a".repeat(1023)}`;
    expect(issue({ urls: at }, "long-path")).toBeUndefined();
    expect(issue({ urls: `${at}b` }, "long-path")?.count).toBe(1);
    expect(locs({ urls: `${at}b` })).toHaveLength(1);
  });

  it("counts every skipped line when nothing is left", () => {
    const r = generateSitemap(input({ urls: "https://x.ru/a\nnot a url", exclude: "/" }));
    expect(r.urlCount).toBe(0);
    expect(r.skippedCount).toBe(2);
    expect(r.issues.map((i) => i.code)).toEqual(["excluded", "invalid-url", "empty"]);
  });
});

describe("sections, file names and languages", () => {
  it("names sections after the top folder", () => {
    expect(sectionOf("https://x.ru/")).toBe("");
    expect(sectionOf("https://x.ru/about")).toBe("");
    expect(sectionOf("https://x.ru/blog/")).toBe("blog");
    expect(sectionOf("https://x.ru/Blog_News/post?x=/y/")).toBe("blog-news");
  });

  it("splits by section with an index, small sections sharing one file", () => {
    const r = generateSitemap(
      input({
        urls: "https://x.ru/\nhttps://x.ru/about\nhttps://x.ru/blog/\nhttps://x.ru/blog/a\nhttps://x.ru/docs/one",
        split: "section",
        fileName: "map.xml",
      }),
    );
    expect(r.files.map((f) => f.name)).toEqual(["map.xml", "map-pages.xml", "map-blog.xml"]);
    expect(r.content).toContain("<loc>https://x.ru/map-blog.xml</loc>");
    expect(r.files[1].content.match(/<url>/g)).toHaveLength(3);
    expect(r.issues).toEqual([]);
    // Every file it wrote passes its own checker.
    for (const f of r.files) expect(codesOf(f.content)).toEqual([]);
  });

  it("keeps one file when there is only one section", () => {
    const r = generateSitemap(input({ urls: "https://x.ru/a\nhttps://x.ru/b", split: "section" }));
    expect(r.files.map((f) => f.name)).toEqual(["sitemap.xml"]);
  });

  it("cleans the file name", () => {
    expect(cleanFileName("")).toBe("sitemap.xml");
    expect(cleanFileName(undefined)).toBe("sitemap.xml");
    expect(cleanFileName("../../etc/map")).toBe("map.xml");
    expect(cleanFileName("карта.xml")).toBe("sitemap.xml");
    expect(cleanFileName("sitemap-blog.xml.gz")).toBe("sitemap-blog.xml");
    expect(cleanFileName('a"><b.xml')).toBe("a-b.xml");
  });

  it("parses language versions and refuses typos, repeats and a single language", () => {
    expect(parseLocales("ru=/, en=/en/")).toEqual([
      { lang: "ru", prefix: "/" },
      { lang: "en", prefix: "/en/" },
    ]);
    expect(parseLocales("en-GB: en-gb; ru=/")?.[0]).toEqual({ lang: "en-GB", prefix: "/en-gb/" });
    for (const bad of ["ru=/", "ru=/, ru=/en/", "russian page, en=/en/", "ru=/, x-default=/"])
      expect(parseLocales(bad), bad).toBeNull();
  });

  it("writes hreflang for pages with a counterpart, each listing itself", () => {
    const o = {
      urls: "https://x.ru/\nhttps://x.ru/en/\nhttps://x.ru/price\nhttps://x.ru/en/price\nhttps://x.ru/only",
      locales: "ru=/, en=/en/, x-default=/en/",
    };
    const r = generateSitemap(input(o));
    expect(r.entries[2].alternates).toEqual([
      { lang: "ru", href: "https://x.ru/price" },
      { lang: "en", href: "https://x.ru/en/price" },
      { lang: "x-default", href: "https://x.ru/en/price" },
    ]);
    expect(r.entries[3].alternates).toEqual(r.entries[2].alternates);
    expect(r.entries[4].alternates).toBeUndefined();
    expect(r.content).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(r.content).toContain(
      '<xhtml:link rel="alternate" hreflang="en" href="https://x.ru/en/price"/>',
    );
    expect(issue(o, "no-counterpart")).toMatchObject({ count: 1, value: "https://x.ru/only" });
    expect(issue(o, "hreflang-yandex")?.count).toBe(4);
    expect(codesOf(r.content)).toEqual(["ignored-tag"]);
  });

  it("matches languages on subdomains and a home page without the trailing slash", () => {
    const r = generateSitemap(
      input({
        urls: "https://x.ru/a\nhttps://en.x.ru/a\nhttps://x.ru/de\nhttps://x.ru/",
        locales: "ru=https://x.ru/, en=https://en.x.ru, de=https://x.ru/de/",
      }),
    );
    expect(r.entries.map((e) => e.alternates?.map((a) => a.lang))).toEqual([
      ["ru", "en"],
      ["ru", "en"],
      ["de", "ru"],
      ["de", "ru"],
    ]);
  });

  it("reports unusable language versions and writes no hreflang", () => {
    const o = { urls: "https://x.ru/", locales: "ru" };
    expect(issue(o, "bad-locales")).toMatchObject({ level: "error", value: "ru" });
    expect(generateSitemap(input(o)).content).not.toContain("xhtml");
  });

  it("writes the TXT list and an escaped HTML sitemap with known titles", () => {
    const { entries } = generateSitemap(
      input({ urls: "https://x.ru/\nhttps://x.ru/блог/a?x=1&y=2" }),
    );
    expect(buildUrlList(entries)).toBe(
      "https://x.ru/\nhttps://x.ru/%D0%B1%D0%BB%D0%BE%D0%B3/a?x=1&y=2\n",
    );
    const html = buildHtmlSitemap(entries, new Map([["/", "Главная <b>"]]), {
      lang: "ru",
      title: "Карта сайта",
      root: "Страницы",
    });
    expect(html).toContain('<li><a href="https://x.ru/">Главная &lt;b&gt;</a></li>');
    expect(html).toContain("<h2>блог</h2>");
    expect(
      buildHtmlSitemap(entries, new Map([["/блог/a?x=1&y=2", "Пост"]]), {
        lang: "ru",
        title: "К",
        root: "С",
      }),
    ).toContain(">Пост</a>");
    expect(html).toContain(">/блог/a?x=1&amp;y=2</a>");
  });
});

describe("checkSitemap", () => {
  const page = url("<loc>https://x.ru/</loc>");

  it("finds nothing in a file the generator wrote", () => {
    const r = generateSitemap(
      input({
        urls: "https://x.ru/?a=1&b=2, 2026-01-02, weekly, 0.5\nhttps://пример.рф/я",
        lastmodMode: "today",
      }),
    );
    const checked = checkSitemap(r.content, { today: "2026-11-24" });
    expect(checked.kind).toBe("urlset");
    expect(checked.issues.map((i) => i.code)).toEqual(["mixed-host"]);
    expect(checked.entries[0]).toMatchObject({
      loc: "https://x.ru/?a=1&b=2",
      lastmod: "2026-01-02",
      changefreq: "weekly",
      priority: "0.5",
    });
  });

  it("accepts a BOM, comments, CDATA, a prefix for the sitemap namespace and xsi", () => {
    expect(codesOf(`﻿${sitemap(page)}`)).toEqual([]);
    expect(
      codesOf(
        sitemap(
          `<!-- a & b -->${url("<loc><![CDATA[https://x.ru/?a=1&b=2]]></loc>")}`,
          ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="x y"',
        ),
      ),
    ).toEqual([]);
    expect(
      codesOf(
        `${DECL}<s:urlset xmlns:s="http://www.sitemaps.org/schemas/sitemap/0.9"><s:url><s:loc>https://x.ru/</s:loc></s:url></s:urlset>`,
      ),
    ).toEqual([]);
  });

  const cases: [SitemapCheckCode, string, object?][] = [
    ["empty-file", "  \n"],
    ["ampersand", sitemap(url("<loc>https://x.ru/?a=1&b=2</loc>"))],
    ["before-declaration", `\n${sitemap(page)}`],
    ["before-declaration", `Warning: PHP ${sitemap(page)}`],
    ["broken-xml", sitemap("<url><loc>https://x.ru/</url>")],
    ["broken-xml", sitemap(page).replace("</urlset>", "")],
    ["broken-xml", `${sitemap(page)}<!-- unclosed`],
    ["broken-xml", `${sitemap(page)}${sitemap(page)}`],
    ["broken-xml", sitemap(url("<loc id=1>https://x.ru/</loc>"))],
    ["undeclared-prefix", sitemap(url("<loc>https://x.ru/</loc><image:image></image:image>"))],
    ["encoding", sitemap(page).replace("UTF-8", "windows-1251")],
    ["encoding", sitemap(page), { encoding: "windows-1251" }],
    ["root", "<!doctype html><html><body>404</body></html>"],
    ["root", "just text"],
    ["namespace", sitemap(page).replace("/0.9", "/0.84")],
    ["namespace", sitemap(page).replace(` ${NS}`, "")],
    ["unknown-tag", sitemap(url("<loc>https://x.ru/</loc><title>x</title>"))],
    ["unknown-tag", sitemap(`<item>${page}</item>`)],
    [
      "duplicate-tag",
      sitemap(
        url("<loc>https://x.ru/</loc><lastmod>2026-01-01</lastmod><lastmod>2026-01-02</lastmod>"),
      ),
    ],
    ["missing-loc", sitemap(url("<lastmod>2026-01-01</lastmod>"))],
    ["empty-tag", sitemap(url("<loc></loc>"))],
    ["nested-tag", sitemap(url("<loc><b>https://x.ru/</b></loc>"))],
    ["bad-url", sitemap(url("<loc>/about</loc>"))],
    ["bad-url", sitemap(url("<loc>https://x.ru/a b</loc>"))],
    ["bad-url", sitemap(url("<loc>x.ru/a</loc>"))],
    ["location", sitemap(page), { sitemapUrl: "https://x.ru/blog/sitemap.xml" }],
    ["location", sitemap(page), { sitemapUrl: "https://y.ru/sitemap.xml" }],
    ["long-url", sitemap(url(`<loc>https://x.ru/${"a".repeat(1024)}</loc>`))],
    ["no-urls", sitemap("")],
    [
      "nested-index",
      `${DECL}<sitemapindex ${NS}><sitemap><loc>https://x.ru/sitemap_index.xml</loc></sitemap></sitemapindex>`,
    ],
    [
      "nested-index",
      `${DECL}<sitemapindex ${NS}><sitemap><loc>https://x.ru/s.xml</loc></sitemap></sitemapindex>`,
      { sitemapUrl: "https://x.ru/s.xml" },
    ],
    [
      "too-many-sitemaps",
      `${DECL}<sitemapindex ${NS}>${Array.from({ length: 50001 }, (_, i) => `<sitemap><loc>https://x.ru/${i}.xml</loc></sitemap>`).join("")}</sitemapindex>`,
    ],
    [
      "too-many-urls",
      sitemap(
        Array.from({ length: 50001 }, (_, i) => url(`<loc>https://x.ru/${i}</loc>`)).join(""),
      ),
    ],
    ["too-big", sitemap(`${page}<!--${"x".repeat(52428800)}-->`)],
    [
      "ignored-tag",
      sitemap(
        url("<loc>https://x.ru/</loc><image:image/>"),
        ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"',
      ),
    ],
    ["ignored-text", sitemap(`stray ${page}`)],
    ["ignored-attribute", sitemap(`<url id="1"><loc>https://x.ru/</loc></url>`)],
    ["bad-lastmod", sitemap(url("<loc>https://x.ru/</loc><lastmod>20.09.2026</lastmod>"))],
    ["bad-lastmod", sitemap(url("<loc>https://x.ru/</loc><lastmod>2026-02-30</lastmod>"))],
    ["bad-priority", sitemap(url("<loc>https://x.ru/</loc><priority>1.5</priority>"))],
    ["bad-changefreq", sitemap(url("<loc>https://x.ru/</loc><changefreq>Daily</changefreq>"))],
    ["duplicate-url", sitemap(page + page)],
    ["fragment", sitemap(url("<loc>https://x.ru/#a</loc>"))],
    ["insecure", sitemap(url("<loc>http://x.ru/</loc>"))],
    ["mixed-host", sitemap(page + url("<loc>https://y.ru/</loc>"))],
    [
      "future-lastmod",
      sitemap(url("<loc>https://x.ru/</loc><lastmod>2027-01-01</lastmod>")),
      { today: "2026-11-24" },
    ],
    [
      "same-lastmod",
      sitemap(
        [1, 2, 3, 4, 5]
          .map((n) => url(`<loc>https://x.ru/${n}</loc><lastmod>2026-11-24</lastmod>`))
          .join(""),
      ),
    ],
    [
      "missing-attribute",
      sitemap(
        url('<loc>https://x.ru/</loc><xhtml:link rel="alternate" href="https://x.ru/en"/>'),
        XHTML,
      ),
      { partner: "bing" },
    ],
    [
      "bad-attribute",
      sitemap(
        url(
          '<loc>https://x.ru/</loc><xhtml:link rel="alternate" hreflang="en-UK" href="https://x.ru/"/>',
        ),
        XHTML,
      ),
      { partner: "bing" },
    ],
    [
      "too-many-images",
      sitemap(
        url(
          `<loc>https://x.ru/</loc>${Array.from({ length: 1001 }, (_, i) => `<image:image><image:loc>https://x.ru/${i}.jpg</image:loc></image:image>`).join("")}`,
        ),
        ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"',
      ),
      { partner: "bing" },
    ],
    [
      "hreflang-return",
      sitemap(
        `${url('<loc>https://x.ru/</loc><xhtml:link rel="alternate" hreflang="ru" href="https://x.ru/"/><xhtml:link rel="alternate" hreflang="en" href="https://x.ru/en"/>')}${url("<loc>https://x.ru/en</loc>")}`,
        XHTML,
      ),
      { partner: "bing" },
    ],
  ];
  it.each(cases)("reports %s", (code, xml, options) => {
    expect(codesOf(xml, options)).toContain(code);
  });

  it("has a test case for every code it can report", () => {
    expect(SITEMAP_CHECK_CODES.filter((code) => !cases.some((c) => c[0] === code))).toEqual([]);
  });

  it("names the line of each problem and lists errors before warnings", () => {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<urlset ${NS}>`,
      "  <url>",
      "    <loc>http://x.ru/a</loc>",
      "  </url>",
      "  <url>",
      "    <loc>https://x.ru/?a=1&b=2</loc>",
      "  </url>",
      "</urlset>",
    ].join("\r\n");
    const checked = checkSitemap(xml);
    expect(checked.issues.map((i) => [i.level, i.code, i.lines])).toEqual([
      ["error", "ampersand", [7]],
      ["warning", "insecure", [4]],
    ]);
    expect(checked.entries.map((e) => e.loc)).toEqual(["http://x.ru/a", "https://x.ru/?a=1&b=2"]);
    expect(checked.entries[1].line).toBe(7);
  });

  it("counts repeats once per code and keeps at most five lines", () => {
    const xml = sitemap(
      Array.from({ length: 9 }, (_, i) => url(`<loc>http://x.ru/${i}</loc>`)).join("\n"),
    );
    const insecure = checkSitemap(xml).issues.find((i) => i.code === "insecure");
    expect(insecure?.count).toBe(9);
    expect(insecure?.lines).toEqual([3, 4, 5, 6, 7]);
  });

  it("keeps reading after an error", () => {
    const xml = sitemap(
      `<url><loc>https://x.ru/1</url>${url("<loc>https://x.ru/2?a&b</loc>")}< ${url("<loc>https://x.ru/3</loc>")}`,
    );
    expect(checkSitemap(xml).entries.map((e) => e.loc)).toEqual([
      "https://x.ru/1",
      "https://x.ru/2?a&b",
      "https://x.ru/3",
    ]);
  });

  it("reads 50,000 entries quickly", () => {
    const xml = sitemap(
      Array.from({ length: 50000 }, (_, i) =>
        url(`<loc>https://x.ru/p${i}</loc><lastmod>2026-01-01</lastmod>`),
      ).join("\n"),
    );
    const started = performance.now();
    expect(checkSitemap(xml).entries).toHaveLength(50000);
    expect(performance.now() - started).toBeLessThan(20_000);
  });
});

describe("readSource", () => {
  it("recognises what was pasted", () => {
    expect(detectSource("﻿<?xml version='1.0'?><urlset>")).toBe("sitemap");
    expect(detectSource("<sitemapindex>")).toBe("index");
    expect(detectSource("<!doctype html><html>")).toBe("html");
    expect(detectSource('<nav><a class="x" href="/a">A</a></nav>')).toBe("html");
    expect(detectSource("User-agent: *\nDisallow: /x")).toBe("robots");
    expect(detectSource("https://x.ru/a\n<https://x.ru/b>")).toBe("list");
    expect(detectSource(" \n ")).toBe("empty");
  });

  it("repairs an old sitemap: the rebuilt file passes the checker", () => {
    const old = `\n${DECL}<urlset>
  <url><loc>https://x.ru/?a=1&b=2</loc><lastmod>20.09.2026</lastmod><priority>7</priority></url>
  <url><loc>https://x.ru/a b</loc><lastmod>2026-13-45</lastmod><changefreq>Weekly</changefreq></url>
  <url><loc>/rel</loc></url>
  <url><loc>https://x.ru/a b</loc></url>
</urlset>`;
    const r = readSource(old);
    expect(r.kind).toBe("sitemap");
    expect(r.base).toBe("https://x.ru");
    expect(r.lines).toEqual([
      "https://x.ru/?a=1&b=2\t2026-09-20",
      "https://x.ru/a b\tweekly",
      "/rel",
      "https://x.ru/a b",
    ]);
    const rebuilt = generateSitemap(input({ urls: r.lines.join("\n"), baseUrl: r.base }));
    expect(rebuilt.entries.map((e) => e.loc)).toEqual([
      "https://x.ru/?a=1&b=2",
      "https://x.ru/a%20b",
      "https://x.ru/rel",
    ]);
    expect(codesOf(rebuilt.content)).toEqual([]);
  });

  it("does not carry a future date or one date for the whole site into the new file", () => {
    const entry = (n: number, day: string) =>
      url(`<loc>https://x.ru/${n}</loc><lastmod>${day}</lastmod>`);
    const future = readSource(sitemap(entry(1, "2027-01-01") + entry(2, "2026-11-24")), {
      today: "2026-11-24",
    });
    expect(future.lines).toEqual(["https://x.ru/1", "https://x.ru/2\t2026-11-24"]);
    const same = readSource(sitemap([1, 2, 3, 4, 5].map((n) => entry(n, "2026-11-20")).join("")));
    expect(same.droppedDates).toBe("2026-11-20");
    expect(same.lines[0]).toBe("https://x.ru/1");
  });

  it("lists the files of an index instead of pretending they are pages", () => {
    const r = readSource(
      `<sitemapindex ${NS}><sitemap><loc>https://x.ru/s1.xml</loc></sitemap></sitemapindex>`,
    );
    expect(r.kind).toBe("index");
    expect(r.lines).toEqual(["https://x.ru/s1.xml"]);
  });

  it("collects the site's own pages from HTML", () => {
    const r = readSource(
      `<html><head><link rel="canonical" href="https://x.ru/catalog/"></head><body>
      <a href="/about">О нас</a> <a href='item?id=1&amp;c=2'><b>Товар</b> 1</a>
      <a href="/about#team">ещё раз</a> <a href="https://vk.com/x">VK</a> <a href="mailto:a@x.ru">m</a>
      <a href="/photo.JPG?v=2">фото</a> <a href="/price.pdf">прайс</a> <a name="x">y</a></body></html>`,
    );
    expect(r.kind).toBe("html");
    expect(r.base).toBe("https://x.ru");
    expect(r.lines).toEqual([
      "https://x.ru/about",
      "https://x.ru/catalog/item?id=1&c=2",
      "https://x.ru/price.pdf",
    ]);
    expect(r.titles.get("https://x.ru/catalog/item?id=1&c=2")).toBe("Товар 1");
    expect(r.skipped).toMatchObject({ external: 1, files: 1 });
  });

  it("takes the base the user typed for an HTML fragment", () => {
    const r = readSource('<ul><li><a href="/a">A</a></li></ul>', { base: "https://my.ru/" });
    expect(r.lines).toEqual(["https://my.ru/a"]);
    expect(readSource('<a href="/a">A</a>').lines).toEqual(["/a"]);
    // Relative links plus an outside one: the outside site must not become the base.
    const fragment = readSource('<a href="/a">A</a><a href="https://vk.com/x">VK</a>');
    expect(fragment.base).toBe("");
    expect(fragment.lines).toEqual(["/a"]);
    expect(fragment.skipped.external).toBe(1);
    expect(readSource('<a href="https://x.ru/a">A</a><a href="https://x.ru/b">B</a>').base).toBe(
      "https://x.ru",
    );
  });

  it("reads a crawler export: quotes, status, noindex, canonical, dates", () => {
    const csv = [
      '"Address","Content Type","Status Code","Indexability","Canonical Link Element 1","Last Modified","Title 1"',
      '"https://x.ru/","text/html; charset=UTF-8","200","Indexable","https://x.ru/","Tue, 20 Oct 2026 10:00:00 GMT","Главная, ""лучшая"""',
      '"https://x.ru/old","text/html","301","Non-Indexable","","",""',
      '"https://x.ru/private","text/html","200","Non-Indexable","","",""',
      '"https://x.ru/dup","text/html","200","Non-Indexable","https://x.ru/","",""',
      '"https://x.ru/logo.png","image/png","200","Indexable","","",""',
      '"https://x.ru/a?x=1,2","text/html","200","Indexable","","2026-09-01",""',
    ].join("\r\n");
    const r = readSource(csv);
    expect(r.kind).toBe("table");
    expect(r.lines).toEqual(["https://x.ru/\t2026-10-20", "https://x.ru/a?x=1,2\t2026-09-01"]);
    expect(r.titles.get("https://x.ru/")).toBe('Главная, "лучшая"');
    expect(r.skipped).toEqual({
      status: 1,
      noindex: 1,
      canonical: 1,
      files: 1,
      external: 0,
      service: 0,
    });
  });

  it("reads a semicolon table with Russian headers", () => {
    const r = readSource(
      "Адрес;Код ответа;Дата изменения\nhttps://x.ru/a;200;05.10.2026\nhttps://x.ru/b;404;",
    );
    expect(r.lines).toEqual(["https://x.ru/a\t2026-10-05"]);
    expect(r.skipped.status).toBe(1);
  });

  it("finds the URL column under a header it does not know", () => {
    const r = readSource("Показы;Путь\n10;https://x.ru/a\n5;https://x.ru/b");
    expect(r.kind).toBe("table");
    expect(r.lines).toEqual(["https://x.ru/a", "https://x.ru/b"]);
    expect(readSource("My pages\nhttps://x.ru/a").kind).toBe("list");
  });

  it("drops dates that are the same on every page", () => {
    const rows = [1, 2, 3, 4, 5].map((n) => `https://x.ru/${n},2026-11-24`);
    const r = readSource(`url,lastmod\n${rows.join("\n")}`);
    expect(r.droppedDates).toBe("2026-11-24");
    expect(r.lines[0]).toBe("https://x.ru/1");
  });

  it("leaves a plain list alone, per-row overrides included", () => {
    const r = readSource("﻿https://x.ru/a, 2026-01-01\r\n\r\nhttps://x.ru/b");
    expect(r.kind).toBe("list");
    expect(r.lines).toEqual(["https://x.ru/a, 2026-01-01", "https://x.ru/b"]);
    expect(r.base).toBe("https://x.ru");
  });
});

describe("readStaticSite", () => {
  const html = (head = "", title = "T") =>
    `<html><head><title>${title}</title>${head}</head></html>`;
  const pages = [
    { path: "index.html", html: html("", "Дом &amp; сад"), modified: "2026-10-01" },
    { path: "blog/index.html", html: html(), modified: "2026-10-02" },
    { path: "blog/post.html", html: html(), modified: "2026-10-03" },
    {
      path: "draft.html",
      html: html('<meta name="robots" content="noindex, follow">'),
      modified: "2026-10-04",
    },
    { path: "404.html", html: html(), modified: "2026-10-04" },
    { path: "yandex_0123456789abcdef.html", html: html(), modified: "2026-10-04" },
    {
      path: "old.html",
      html: html('<meta http-equiv="refresh" content="0; url=/blog/">'),
      modified: "2026-10-04",
    },
    {
      path: "print/post.html",
      html: html('<link rel="canonical" href="/blog/post.html">'),
      modified: "2026-10-04",
    },
  ];

  it("turns files into addresses and leaves out pages that are not for the index", () => {
    const r = readStaticSite(pages);
    expect(r.lines).toEqual(["/\t2026-10-01", "/blog/\t2026-10-02", "/blog/post.html\t2026-10-03"]);
    expect(r.skipped).toMatchObject({ noindex: 1, service: 2, canonical: 2 });
    expect(r.titles.get("/")).toBe("Дом & сад");
    expect(readStaticSite(pages, { dropExtension: true }).lines[2]).toBe("/blog/post\t2026-10-03");
  });

  it("takes the domain and the spelling of the address from the canonical", () => {
    const r = readStaticSite([
      {
        path: "about.html",
        html: html('<link href="https://x.ru/about/" rel="canonical">'),
        modified: "2026-10-01",
      },
    ]);
    expect(r.base).toBe("https://x.ru");
    expect(r.lines).toEqual(["/about/\t2026-10-01"]);
  });

  it("drops file dates when a build stamped them all", () => {
    const same = Array.from({ length: 6 }, (_, i) => ({
      path: `p${i}.html`,
      html: html(),
      modified: "2026-11-24",
    }));
    const r = readStaticSite(same);
    expect(r.droppedDates).toBe("2026-11-24");
    expect(r.lines[0]).toBe("/p0.html");
  });

  it("reads only real pages of the folder", () => {
    expect(isStaticPage("blog/post.HTML")).toBe(true);
    for (const path of [
      "node_modules/x/index.html",
      ".git/a.html",
      "a/.cache/b.html",
      "style.css",
      "image.png",
    ])
      expect(isStaticPage(path), path).toBe(false);
  });
});

describe("crawlScript", () => {
  it("is valid JavaScript with the limits clamped", () => {
    const script = crawlScript({ max: 1e9, pause: -5 });
    expect(script).toContain("MAX = 50000, PAUSE = 0");
    expect(crawlScript({ max: Number.NaN, pause: Number.NaN })).toContain("MAX = 500, PAUSE = 0");
    expect(() => new Function(script)).not.toThrow();
  });

  it("writes the columns the import understands", () => {
    const head = crawlScript({ max: 10, pause: 0 }).match(/const head = (\[.*?\]);/)?.[1] ?? "[]";
    const r = readSource(
      `${JSON.parse(head).join(",")}\nhttps://x.ru/a,200,text/html,,https://x.ru/a,,Title A\nhttps://x.ru/b,200,text/html,noindex,,,\nhttps://x.ru/c,301,text/html,,,,\nhttps://x.ru/d,200,text/html,max-image-preview:none,,,`,
    );
    expect(r.lines).toEqual(["https://x.ru/a", "https://x.ru/d"]);
    expect(r.titles.get("https://x.ru/a")).toBe("Title A");
    expect(r.skipped).toMatchObject({ noindex: 1, status: 1 });
  });
});
