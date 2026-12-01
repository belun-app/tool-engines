/**
 * The half of the sitemap engine written for Google and Bing: extensions that survive a
 * rebuild, the checks that differ from Yandex, hosted platforms and the downloadable crawler.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type SitemapInput,
  checkSitemap,
  crawlScript,
  crawlerFile,
  generateSitemap,
  imageSources,
  readSource,
  readStaticSite,
  robotsChecker,
} from "./xml-sitemap-generator.js";

vi.setConfig({ testTimeout: 60_000 });

const build = (o: Partial<SitemapInput>) =>
  generateSitemap({
    urls: "",
    baseUrl: "",
    lastmodMode: "none",
    lastmodValue: "",
    changefreq: "",
    priorityMode: "none",
    priorityValue: "",
    today: "2026-11-24",
    partner: "bing",
    ...o,
  });
const checked = (xml: string) => checkSitemap(xml, { partner: "bing", today: "2026-11-24" });
const codes = (xml: string) => checked(xml).issues.map((i) => i.code);
const issueCodes = (o: Partial<SitemapInput>) => build(o).issues.map((i) => i.code);

const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const IMG = 'xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"';
const XH = 'xmlns:xhtml="http://www.w3.org/1999/xhtml"';
const map = (body: string, attrs = "") =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${NS} ${attrs}>\n${body}\n</urlset>\n`;

describe("images in the list", () => {
  it("reads image addresses after a URL and writes them as image:image", () => {
    const { content } = build({
      urls: "https://ex.com/a, 2026-09-14, https://ex.com/a.jpg, https://cdn.ex.com/b.webp?w=1&h=2",
    });
    expect(content).toContain(`<urlset ${NS}\n        ${IMG}>`);
    expect(content).toContain(
      "    <lastmod>2026-09-14</lastmod>\n    <image:image>\n      <image:loc>https://ex.com/a.jpg</image:loc>\n    </image:image>\n",
    );
    expect(content).toContain("<image:loc>https://cdn.ex.com/b.webp?w=1&amp;h=2</image:loc>");
    expect(codes(content)).toEqual([]);
  });

  it("takes image= for pictures without an extension, resolved against the page", () => {
    expect(
      build({ urls: "https://ex.com/shop/a\timage=/img/42\timage=https://cdn.io/x" }).entries[0]
        .images,
    ).toEqual(["https://ex.com/img/42", "https://cdn.io/x"]);
  });

  it("keeps a page that is itself a picture address as a page", () => {
    const { entries } = build({ urls: "https://ex.com/photo.jpg" });
    expect(entries).toEqual([{ loc: "https://ex.com/photo.jpg" }]);
  });

  it("lists a picture once, and 1,000 per page at most", () => {
    const many = Array.from({ length: 1005 }, (_, i) => `https://ex.com/${i}.png`).join("\t");
    const r = build({ urls: `https://ex.com/\t${many}\thttps://ex.com/0.png` });
    expect(r.entries[0].images).toHaveLength(1000);
    expect(r.issues.map((i) => i.code)).toEqual(["too-many-images"]);
    expect(
      build({ urls: "https://ex.com/, https://ex.com/a.png, https://ex.com/a.png" }).entries[0]
        .images,
    ).toEqual(["https://ex.com/a.png"]);
  });

  it("does not declare namespaces nobody uses", () => {
    expect(build({ urls: "https://ex.com/a" }).content).toContain(`<urlset ${NS}>`);
  });

  it("follows the https switch for pictures of the same host only", () => {
    const { images } = build({
      urls: "http://ex.com/a, http://ex.com/a.jpg, http://old.cdn.com/b.jpg",
      forceHttps: true,
    }).entries[0];
    expect(images).toEqual(["https://ex.com/a.jpg", "http://old.cdn.com/b.jpg"]);
  });
});

describe("language versions in the list", () => {
  it("writes de=… fields as xhtml:link and drops the fragment", () => {
    const { content, entries } = build({
      urls: "https://ex.com/a, en=https://ex.com/a, de-AT=https://ex.com/de/a#x, X-DEFAULT=https://ex.com/a",
    });
    expect(entries[0].alternates).toEqual([
      { lang: "en", href: "https://ex.com/a" },
      { lang: "de-AT", href: "https://ex.com/de/a" },
      { lang: "x-default", href: "https://ex.com/a" },
    ]);
    expect(content).toContain(XH);
  });

  it("leaves out a version that names only the page itself", () => {
    expect(build({ urls: "https://ex.com/a, en=https://ex.com/a" }).content).not.toContain("xhtml");
  });

  it("reports a code Google does not know and keeps the rest of the row", () => {
    const r = build({
      urls: "https://ex.com/a, en-UK=https://ex.com/uk/a, de=https://ex.com/de/a",
    });
    expect(r.entries[0].alternates?.map((a) => a.lang)).toEqual(["de"]);
    expect(r.issues.find((i) => i.code === "bad-hreflang")?.value).toBe("en-UK");
  });

  it("cleans the versions like the pages, and forgets the ones that were left out", () => {
    const urls = [
      "http://ex.com/a?utm_source=x, en=http://ex.com/a?utm_source=x, de=http://ex.com/de/a",
      "http://ex.com/de/a, en=http://ex.com/a, de=http://ex.com/de/a",
      "http://ex.com/b, en=http://ex.com/b, de=http://ex.com/de/b",
      "http://ex.com/de/b, en=http://ex.com/b, de=http://ex.com/de/b",
    ].join("\n");
    const r = build({
      urls,
      forceHttps: true,
      stripTracking: true,
      slash: "add",
      exclude: "/de/b",
    });
    expect(r.entries.map((e) => [e.loc, e.alternates?.map((a) => a.href)])).toEqual([
      ["https://ex.com/a/", ["https://ex.com/a/", "https://ex.com/de/a/"]],
      ["https://ex.com/de/a/", ["https://ex.com/a/", "https://ex.com/de/a/"]],
      ["https://ex.com/b/", undefined],
    ]);
  });
});

describe("hreflang links that go one way", () => {
  const versions = (urls: string) =>
    build({ urls }).entries.map((e) =>
      (e.alternates ?? []).map((a) => `${a.lang}=${a.href.slice(15)}`).join(" "),
    );

  it("get the way back and the page itself, in as many pages as it takes", () => {
    const urls = [
      "https://ex.com/en, en=https://ex.com/en, de=https://ex.com/de, fr=https://ex.com/fr",
      "https://ex.com/de, de=https://ex.com/de",
      "https://ex.com/fr, en=https://ex.com/en",
    ].join("\n");
    expect(versions(urls)).toEqual(["en=en de=de fr=fr", "en=en de=de fr=fr", "en=en fr=fr de=de"]);
    const r = build({ urls });
    expect(r.issues).toMatchObject([{ code: "hreflang-completed", count: 2 }]);
    expect(codes(r.content)).toEqual([]);
  });

  it("stay as they are when nothing is missing or nothing can be known", () => {
    const pair = "en=https://ex.com/en, de=https://ex.com/de";
    expect(issueCodes({ urls: `https://ex.com/en, ${pair}\nhttps://ex.com/de, ${pair}` })).toEqual(
      [],
    );
    // Nobody says which language /page is in.
    expect(versions("https://ex.com/page, de=https://ex.com/de\nhttps://ex.com/de")).toEqual([
      "de=de",
      "",
    ]);
  });

  it("never replace a version the page names itself", () => {
    const urls =
      "https://ex.com/en, en=https://ex.com/en, de=https://ex.com/de\nhttps://ex.com/de, de=https://ex.com/de, en=https://ex.com/en2";
    expect(versions(urls)[1]).toBe("de=de en=en2");
  });
});

describe("the checker for Google", () => {
  it("does not call Google's own extensions ignored", () => {
    const xml = map(
      "<url><loc>https://ex.com/</loc><image:image><image:loc>https://ex.com/1.jpg</image:loc></image:image></url>",
      IMG,
    );
    expect(codes(xml)).toEqual([]);
    expect(checkSitemap(xml).issues.map((i) => i.code)).toEqual(["ignored-tag"]);
  });

  it("flags the image tags Google dropped, and an image without an address", () => {
    const body = (inner: string) =>
      map(`<url><loc>https://ex.com/</loc><image:image>${inner}</image:image></url>`, IMG);
    expect(
      checked(body("<image:loc>https://ex.com/1.jpg</image:loc><image:title>t</image:title>"))
        .issues,
    ).toMatchObject([{ code: "ignored-tag", value: "<image:title>", level: "warning" }]);
    expect(codes(body(""))).toEqual(["missing-loc"]);
    expect(codes(body("<image:loc/>"))).toEqual(["empty-tag"]);
    expect(codes(body("<image:loc>/1.jpg</image:loc>"))).toEqual(["bad-url"]);
  });

  it("recovers pictures under a missing or misspelled namespace", () => {
    const body =
      "<url><loc>https://ex.com/</loc><image:image><image:loc>https://ex.com/1.jpg</image:loc></image:image></url>";
    for (const [attrs, code] of [
      ["", "undeclared-prefix"],
      ['xmlns:image="https://www.google.com/schemas/sitemap-image/1.1"', "namespace"],
    ]) {
      const r = checked(map(body, attrs));
      expect(r.issues.map((i) => i.code)).toEqual([code]);
      expect(r.entries[0].images).toEqual(["https://ex.com/1.jpg"]);
    }
  });

  it("accepts a Yandex-only problem and still rejects what both reject", () => {
    const long = (n: number) => map(`<url><loc>https://ex.com/${"a".repeat(n)}</loc></url>`);
    expect(codes(long(1100))).toEqual([]);
    expect(codes(long(2100))).toEqual(["long-url"]);
  });

  it.each([
    ["en", true],
    ["en-GB", true],
    ["zh-Hant", true],
    ["zh-Hant-TW", true],
    ["x-default", true],
    ["uk", true],
    ["en-UK", false],
    ["es-EU", false],
    ["jp", false],
    ["en_US", false],
    ["english", false],
  ])("hreflang %s → %s", (lang, good) => {
    const link = (l: string, href: string) =>
      `<xhtml:link rel="alternate" hreflang="${l}" href="${href}"/>`;
    const both = `${link(lang, "https://ex.com/a")}${link("fr", "https://ex.com/fr")}`;
    const xml = map(
      `<url><loc>https://ex.com/a</loc>${both}</url><url><loc>https://ex.com/fr</loc>${both}</url>`,
      XH,
    );
    expect(codes(xml).includes("bad-attribute")).toBe(!good);
    if (good) expect(codes(xml)).toEqual([]);
  });

  it("wants hreflang links to go both ways and to name the page itself", () => {
    const link = (l: string, href: string) =>
      `<xhtml:link rel="alternate" hreflang="${l}" href="${href}"/>`;
    const en = link("en", "https://ex.com/en");
    const de = link("de", "https://ex.com/de");
    const page = (loc: string, links: string) =>
      `<url><loc>https://ex.com/${loc}</loc>${links}</url>\n`;
    expect(codes(map(page("en", en + de) + page("de", en + de), XH))).toEqual([]);
    // One-sided: "de" never mentions "en".
    const oneSided = checked(map(page("en", en + de) + page("de", de), XH));
    expect(oneSided.issues).toMatchObject([
      {
        code: "hreflang-return",
        count: 1,
        lines: [4],
        value: "https://ex.com/de → https://ex.com/en",
      },
    ]);
    // Without itself.
    expect(codes(map(page("en", de) + page("de", en + de), XH))).toEqual(["hreflang-return"]);
    // A version outside this file cannot be judged.
    expect(codes(map(page("en", en + de), XH))).toEqual([]);
  });

  it("counts entries with video or news tags instead of calling them ignored", () => {
    const r = checked(
      map(
        "<url><loc>https://ex.com/v</loc><video:video><video:title>t</video:title></video:video></url>",
        'xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"',
      ),
    );
    expect(r.issues).toEqual([]);
    expect(r.media).toBe(1);
  });
});

describe("repairing a sitemap keeps its images and languages", () => {
  const xml = map(
    `<url><loc>https://ex.com/?a=1&b=2</loc><image:image><image:loc>https://cdn.ex.com/pic</image:loc></image:image><image:image><image:loc>https://ex.com/p, 1.jpg</image:loc></image:image></url>
<url><loc>https://ex.com/de</loc><xhtml:link rel="alternate" hreflang="de" href="https://ex.com/de"/><xhtml:link rel="alternate" hreflang="en" href="https://ex.com/en"/></url>`,
    `${IMG} ${XH}`,
  );

  it("carries them through the list into the new file", () => {
    const source = readSource(xml, { partner: "bing" });
    expect([source.images, source.alternates]).toEqual([1, 2]);
    expect(source.issues.map((i) => i.code)).toEqual(["ampersand", "bad-url"]);
    const { entries, content } = build({ urls: source.lines.join("\n") });
    expect(entries[0].images).toEqual(["https://cdn.ex.com/pic"]);
    expect(entries[1].alternates).toHaveLength(2);
    expect(codes(content)).toEqual([]);
  });

  it("leaves them out for Yandex, which ignores them", () => {
    const source = readSource(xml);
    expect([source.images, source.alternates]).toEqual([0, 0]);
    expect(source.lines[1]).toBe("https://ex.com/de");
  });
});

describe("images of a static site and of the crawl CSV", () => {
  it("collects img src once, outside comments and scripts", () => {
    expect(
      imageSources(
        '<img src="/a.png"><img data-x src=b.jpg><!-- <img src="c.png"> --><script>"<img src=d.png>"</script><img src="data:image/png;base64,x"><img src="/a.png"><img alt="no">',
      ),
    ).toEqual(["/a.png", "b.jpg"]);
  });

  it("resolves them against the page, and needs to know the domain", () => {
    const page = {
      path: "blog/post.html",
      html: "<title>t</title>",
      modified: "2026-10-01",
      images: ["/a.png", "b.jpg"],
    };
    const read = (o: object) => readStaticSite([page], { images: true, ...o });
    expect(read({ base: "https://ex.com" }).lines).toEqual([
      "/blog/post.html\t2026-10-01\thttps://ex.com/a.png\thttps://ex.com/blog/b.jpg",
    ]);
    expect(read({}).lines).toEqual(["/blog/post.html\t2026-10-01"]);
    expect(read({ base: "https://ex.com", images: false }).lines).toEqual([
      "/blog/post.html\t2026-10-01",
    ]);
  });

  it("reads the Images column of the scripts and ignores a count there", () => {
    const r = readSource(
      "URL,Status Code,Images\nhttps://ex.com/a,200,https://ex.com/1.jpg https://ex.com/i/2\nhttps://ex.com/b,200,14\n",
    );
    expect(r.lines).toEqual([
      "https://ex.com/a\thttps://ex.com/1.jpg\timage=https://ex.com/i/2",
      "https://ex.com/b",
    ]);
    expect(r.images).toBe(2);
  });

  it("the console script with images is valid JavaScript with one more column", () => {
    const script = crawlScript({ max: 5, pause: 0, images: true });
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain('"Title", "Images"]');
    expect(crawlScript({ max: 5, pause: 0 })).not.toContain("Images");
  });
});

describe("Bing as the second engine", () => {
  it("reads bingbot's own group", () => {
    const check = robotsChecker("User-agent: *\nDisallow: /a\n\nUser-agent: bingbot\nDisallow: /b");
    expect(check("/a")).toMatchObject({ google: false, bing: true });
    expect(check("/b")).toMatchObject({ google: true, bing: false });
  });

  it("judges robots.txt by Google and Bing, not by Yandex", () => {
    const robots = "User-agent: *\nDisallow: /cart\n\nUser-agent: Yandex\nDisallow:";
    expect(build({ urls: "https://ex.com/cart\nhttps://ex.com/a", robots }).urlCount).toBe(1);
    const forYandex = build({ urls: "https://ex.com/cart", robots, partner: "yandex" });
    expect(forYandex.issues.map((i) => i.code)).toEqual(["robots-partial"]);
    const r = build({ urls: "https://ex.com/a", robots: "User-agent: bingbot\nDisallow: /" });
    expect(r.issues[0].message).toContain("only one of Google and Bing");
  });

  it("keeps Yandex's own limits out of the warnings", () => {
    const urls = `https://ex.com/${"a".repeat(1100)}\nhttps://ex.com/p\nhttps://ex.com/de/p`;
    expect(issueCodes({ urls, locales: "en=/, de=/de/" })).not.toContain("hreflang-yandex");
    expect(issueCodes({ urls })).not.toContain("long-path");
    expect(issueCodes({ urls, partner: "yandex" })).toContain("long-path");
  });
});

describe("hosted platforms", () => {
  it.each([
    ["https://me.blogspot.com/2026/01/a.html", "https://me.blogspot.com/sitemap.xml"],
    ["https://me.substack.com/p/a", "https://me.substack.com/sitemap.xml"],
  ])("%s already has a sitemap", (urls, value) => {
    const hit = build({ urls }).issues.find((i) => i.code === "hosted");
    expect(hit).toMatchObject({ level: "info", value });
  });

  it("stays quiet on other domains, even similar ones", () => {
    for (const urls of ["https://ex.com/a", "https://notblogspot.com/a", "https://blogspot.com/a"])
      expect(issueCodes({ urls })).not.toContain("hosted");
  });
});

describe("the downloadable crawler", () => {
  const PAGES: Record<string, [number, Record<string, string>, string]> = {
    "/": [
      200,
      { "last-modified": "Wed, 14 Oct 2026 10:00:00 GMT" },
      '<title>Home</title><img src="/h.png"><a href="/a?x=1&amp;y=2#top">a</a><a href="noindex">n</a><a href="/header">h</a><a href="/moved">m</a><a href="/copy">c</a><a href="/closed/x">r</a><a href="/closed/open">o</a><a href="/doc.pdf">d</a><a href="/pic.png">p</a><a href="https://other.example/">x</a><a href="/tag/1">t</a><!-- <a href="/commented">z</a> --><script>"<a href=/scripted>"</script><a href="mailto:a@b.c">@</a>',
    ],
    "/a?x=1&y=2": [200, {}, '<base href="/deep/"><a href="page">p</a><img src="i.webp">'],
    "/deep/page": [200, {}, "<a href='/'>home</a>"],
    "/noindex": [200, {}, '<meta name="robots" content="noindex, follow"><a href="/via">v</a>'],
    "/via": [200, {}, ""],
    "/header": [200, { "x-robots-tag": "noindex" }, ""],
    "/copy": [200, {}, '<link rel="canonical" href="/via">'],
    "/new": [200, {}, ""],
    "/closed/x": [200, {}, ""],
    "/closed/open": [200, {}, ""],
    "/doc.pdf": [200, { "content-type": "application/pdf" }, "%PDF"],
    "/robots.txt": [
      200,
      { "content-type": "text/plain" },
      "User-agent: *\nDisallow: /closed/\nAllow: /closed/open",
    ],
  };
  let server: Server;
  let site = "";
  const asked: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "belun-crawler-"));

  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = req.url ?? "";
      asked.push(path);
      if (path === "/moved") {
        res.writeHead(301, { location: "/new" });
        res.end();
        return;
      }
      const [status, headers, body] = PAGES[path] ?? [404, {}, "gone"];
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
      res.end(body);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const run = (name: string, options: Partial<Parameters<typeof crawlerFile>[0]>, args: string[]) =>
    new Promise<{ code: number | null; out: string }>((done) => {
      const file = join(dir, `${name}.mjs`);
      writeFileSync(file, crawlerFile({ start: site, max: 0, pause: 0, ...options }));
      const child = execFile(
        process.execPath,
        [file, ...args],
        { cwd: dir, timeout: 50_000 },
        (_error, stdout, stderr) => done({ code: child.exitCode, out: stdout + stderr }),
      );
    });

  it("lists the pages meant for search and reports the rest", async () => {
    const { code, out } = await run("full", { images: true, exclude: "/tag/" }, [site, "full"]);
    expect(code, out).toBe(0);
    const xml = readFileSync(join(dir, "full", "sitemap.xml"), "utf8");
    const result = checked(xml);
    expect(result.issues.map((i) => i.code)).toEqual(["insecure"]);
    expect(result.entries.map((e) => e.loc.replace(site, ""))).toEqual([
      "/",
      "/a?x=1&y=2",
      "/closed/open",
      "/deep/page",
      "/doc.pdf",
      "/new",
      "/via",
    ]);
    expect(result.entries[0].lastmod).toBe("2026-10-14");
    expect(result.entries[0].images).toEqual([`${site}/h.png`]);
    expect(result.entries[1].images).toEqual([`${site}/deep/i.webp`]);
    for (const path of ["/closed/x", "/pic.png", "/tag/1", "/commented", "/scripted"])
      expect(asked).not.toContain(path);
    // The report opens in the tool with the same verdicts.
    const report = readSource(readFileSync(join(dir, "full", "crawl-report.csv"), "utf8"));
    expect(report.kind).toBe("table");
    expect(report.lines.map((l) => l.split("\t")[0]).sort()).toEqual(
      result.entries.map((e) => e.loc).sort(),
    );
    expect(report.skipped).toMatchObject({ noindex: 2, canonical: 1 });
  });

  it("stops at the page limit and takes the start from the file itself", async () => {
    asked.length = 0;
    const { code } = await run("limited", { max: 2 }, []);
    expect(code).toBe(0);
    expect(asked.filter((p) => p !== "/robots.txt").length).toBe(3); // the opening request and two pages
    expect(checked(readFileSync(join(dir, "sitemap.xml"), "utf8")).entries).toHaveLength(2);
  });

  it("says why when the site cannot be opened and writes nothing", async () => {
    const { code, out } = await run("dead", {}, ["http://127.0.0.1:1/", "dead"]);
    expect(code).toBe(1);
    expect(out).toContain("Cannot open http://127.0.0.1:1/");
    expect(existsSync(join(dir, "dead"))).toBe(false);
  });

  it("decides on robots.txt the way the checker does", () => {
    const source = crawlerFile({ start: "https://ex.com", max: 0, pause: 0 });
    const part = source.slice(source.indexOf("const normal ="), source.indexOf("const masks"));
    const pathRules = new Function(
      "text",
      "path",
      `${part}
      let best = -1, ok = true;
      for (const [mask, allow] of readRobots(text)) {
        if (mask.length < best || !matches(normal(path), mask)) continue;
        if (mask.length > best || allow) ok = allow;
        best = mask.length;
      }
      return ok;`,
    );
    const files = [
      "User-agent: *\nDisallow: /a\nAllow: /a/b$\nDisallow: /*?sort=",
      "User-agent: Googlebot\nUser-agent: bingbot\nDisallow: /x\n\nUser-agent: *\nDisallow: /",
      "User-agent: *\nDisallow:\n# Disallow: /\nUser-agent: googlebot\nAllow: /\nDisallow: /корзина",
      "Disallow: /",
    ];
    const paths = ["/", "/a", "/a/b", "/a/bc", "/p?sort=1", "/x", "/корзина", "/%d0%ba"];
    for (const text of files)
      for (const path of paths)
        expect(pathRules(text, path), `${text} ${path}`).toBe(robotsChecker(text)(path).google);
  });

  it("clamps its numbers and quotes what it is given", () => {
    const text = crawlerFile({
      start: 'https://ex.com/"; process.exit(1); "',
      max: -1,
      pause: Number.NaN,
      exclude: '/a"b\n# note\n',
    });
    expect(text).toContain("const MAX = 0;");
    expect(text).toContain("const PAUSE = 0;");
    expect(text).toContain('const SKIP = ["/a\\"b"];');
    expect(text).toContain('|| "https://ex.com/\\"; process.exit(1); \\"";');
  });
});
