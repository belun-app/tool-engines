import { describe, expect, it } from "vitest";
import {
  AI_CRAWLERS,
  ROBOTS_PRESETS,
  type RobotsTxtInput,
  generateRobotsTxt,
  robotsTestPath,
  testRobotsUrl,
} from "./robots-txt-generator.js";

const HEADER_TEXT = "robots.txt — generated with example.com";
const HEADER = `# ${HEADER_TEXT}`;
const input = (o: Partial<RobotsTxtInput>): RobotsTxtInput => ({
  headerComment: HEADER_TEXT,
  mode: "allow-all",
  disallow: "",
  allow: "",
  crawlDelay: "",
  blockAiCrawlers: false,
  blockedBots: [],
  sitemaps: "",
  ...o,
});
const codes = (r: ReturnType<typeof generateRobotsTxt>) => r.issues.map((i) => i.code);

describe("generateRobotsTxt", () => {
  it("writes no header comment by default", () => {
    const r = generateRobotsTxt(input({ headerComment: undefined }));
    expect(r.content).toBe("User-agent: *\nDisallow:\n");
    expect(generateRobotsTxt(input({ headerComment: false })).content).toBe(r.content);
    expect(generateRobotsTxt(input({ headerComment: "  " })).content).toBe(r.content);
  });

  it("writes a multi-line header comment as # lines", () => {
    const r = generateRobotsTxt(input({ headerComment: "Line one\n\n# Line two" }));
    expect(r.content).toBe("# Line one\n#\n# Line two\n\nUser-agent: *\nDisallow:\n");
  });

  it("allow-all writes an empty Disallow and warns about the missing sitemap", () => {
    const r = generateRobotsTxt(input({}));
    expect(r.content).toBe(`${HEADER}\n\nUser-agent: *\nDisallow:\n`);
    expect(r).toMatchObject({ groupCount: 1, ruleCount: 1, sitemapCount: 0 });
    expect(codes(r)).toEqual(["no-sitemap"]);
  });

  it("disallow-all blocks the whole site with a warning", () => {
    const r = generateRobotsTxt(input({ mode: "disallow-all", sitemaps: "https://a.com/s.xml" }));
    expect(r.content).toBe(
      `${HEADER}\n\nUser-agent: *\nDisallow: /\n\nSitemap: https://a.com/s.xml\n`,
    );
    expect(codes(r)).toEqual(["block-all"]);
  });

  it("custom mode normalises pasted paths, URLs and directive lines", () => {
    const r = generateRobotsTxt(
      input({
        mode: "custom",
        disallow:
          "/admin\nprivate/\nDisallow: /tmp\nhttps://ex.com/cgi-bin/\n# comment\n\n/admin\n*.pdf$",
        allow: "/admin/public",
        crawlDelay: "2,5",
        blockAiCrawlers: true,
        blockedBots: ["AhrefsBot", "  ", "AhrefsBot"],
        sitemaps: "example.com/sitemap.xml\nSitemap: https://example.com/s2.xml",
      }),
    );
    expect(r.content).toBe(
      [
        HEADER,
        "",
        "User-agent: *",
        "Disallow: /admin",
        "Disallow: /private/",
        "Disallow: /tmp",
        "Disallow: /cgi-bin/",
        "Disallow: *.pdf$",
        "Allow: /admin/public",
        "Crawl-delay: 2.5",
        "",
        "# AI training and AI search crawlers",
        ...AI_CRAWLERS.map((a) => `User-agent: ${a}`),
        "Disallow: /",
        "",
        "# Blocked crawlers",
        "User-agent: AhrefsBot",
        "Disallow: /",
        "",
        "Sitemap: https://example.com/sitemap.xml",
        "Sitemap: https://example.com/s2.xml",
        "",
      ].join("\n"),
    );
    // 5 disallow + 1 allow + AI group + blocked group
    expect(r).toMatchObject({ groupCount: 3, ruleCount: 8, sitemapCount: 2 });
    expect(codes(r)).toEqual(["crawl-delay-google", "sensitive-path"]);
    expect(r.issues[1].value).toBe("/admin");
  });

  it("a whole URL without a path becomes the root", () => {
    const r = generateRobotsTxt(input({ mode: "custom", disallow: "https://ex.com" }));
    expect(r.content).toContain("Disallow: /\n");
  });

  it("custom mode with no paths allows everything and warns", () => {
    const r = generateRobotsTxt(input({ mode: "custom" }));
    expect(r.content).toContain("User-agent: *\nDisallow:\n");
    expect(codes(r)).toContain("no-rules");
  });

  it("flags a path listed under both Allow and Disallow", () => {
    const r = generateRobotsTxt(input({ mode: "custom", disallow: "/x", allow: "x" }));
    expect(r.issues).toContainEqual(
      expect.objectContaining({ code: "conflict", level: "warning", value: "/x" }),
    );
    // Google, Bing and Yandex side with Allow on a tie, so the result is not "undefined".
    const message = r.issues.find((i) => i.code === "conflict")?.message ?? "";
    expect(message).toContain("follow Allow");
    expect(message).not.toMatch(/undefined/);
  });

  it("rejects invalid crawl delays and leaves the directive out", () => {
    for (const crawlDelay of ["abc", "0", "-1", "0.04"]) {
      const r = generateRobotsTxt(input({ crawlDelay }));
      expect(codes(r)).toContain("crawl-delay-invalid");
      expect(r.content).not.toContain("Crawl-delay");
    }
  });

  it("reads the crawl delay in the page language", () => {
    // A naive comma swap would read EN "1,000" as 1.
    expect(generateRobotsTxt(input({ crawlDelay: "1,000", lang: "en" })).content).toContain(
      "Crawl-delay: 1000",
    );
    expect(generateRobotsTxt(input({ crawlDelay: "1,000", lang: "ru" })).content).toContain(
      "Crawl-delay: 1\n",
    );
    expect(generateRobotsTxt(input({ crawlDelay: "2,5", lang: "ru" })).content).toContain(
      "Crawl-delay: 2.5",
    );
  });

  it("rounds the crawl delay to one decimal", () => {
    expect(generateRobotsTxt(input({ crawlDelay: "1.26" })).content).toContain("Crawl-delay: 1.3");
  });

  it("keeps an empty pasted Disallow line from becoming a block-all rule", () => {
    const r = generateRobotsTxt(input({ mode: "custom", disallow: "Disallow:" }));
    expect(r.content).not.toContain("Disallow: /\n");
  });

  it("does not turn a sitemap path into a host name", () => {
    const r = generateRobotsTxt(input({ sitemaps: "/sitemap.xml" }));
    expect(r.content).not.toContain("Sitemap: https://sitemap.xml");
    expect(r.sitemapCount).toBe(0);
    expect(r.issues.find((i) => i.code === "sitemap-relative")?.value).toBe("/sitemap.xml");
  });
});

const preset = (id: keyof typeof ROBOTS_PRESETS, o: Partial<RobotsTxtInput> = {}) =>
  generateRobotsTxt(input({ headerComment: undefined, ...ROBOTS_PRESETS[id], ...o }));
const verdict = (content: string, url: string, agent = "Googlebot") =>
  testRobotsUrl(content, url, [agent])?.verdicts[0];

describe("crawl-delay hint", () => {
  it("does not send people to the Search Console setting Google removed in 2024", () => {
    const r = generateRobotsTxt(input({ crawlDelay: "5" }));
    const hint = r.issues.find((i) => i.code === "crawl-delay-google")?.message ?? "";
    expect(hint).not.toMatch(/Search Console/);
    expect(hint).toMatch(/Google and Yandex ignore/);
    expect(hint).toMatch(/Bing/);
  });

  it("accepts the smallest delay that survives rounding", () => {
    expect(generateRobotsTxt(input({ crawlDelay: "0.05" })).content).toContain("Crawl-delay: 0.1");
  });
});

describe("presets", () => {
  it("WordPress keeps /wp-includes/ open and does not warn about its own /wp-admin/", () => {
    const r = preset("wordpress");
    expect(r.content).not.toContain("wp-includes");
    expect(r.issues.map((i) => i.code)).not.toContain("sensitive-path");
    expect(verdict(r.content, "/wp-includes/js/jquery/jquery.min.js")?.allowed).toBe(true);
    expect(verdict(r.content, "/wp-admin/options.php")?.allowed).toBe(false);
    expect(verdict(r.content, "/wp-admin/admin-ajax.php")?.allowed).toBe(true);
    expect(verdict(r.content, "/?s=shoes")?.allowed).toBe(false);
  });

  it("the store preset matches sort wherever it stands and leaves /cartridges/ open", () => {
    const { content } = preset("shop");
    for (const url of [
      "/catalog?page=2&sort=price",
      "/catalog?sort=price",
      "/catalog?color=red&filter=size",
      "/cart",
      "/cart/",
      "/checkout",
      "/checkout/step-2",
      "/my-account/orders/",
      "/product/x?add-to-cart=12",
    ]) {
      expect(verdict(content, url)?.allowed, url).toBe(false);
    }
    for (const url of ["/cartridges/", "/cart-covers", "/checkout-guide", "/catalog?page=2"]) {
      expect(verdict(content, url)?.allowed, url).toBe(true);
    }
  });

  it("the default custom rules raise no warning about themselves", () => {
    const r = preset("custom", { sitemaps: "https://example.com/sitemap.xml" });
    expect(r.issues).toEqual([]);
  });
});

describe("AI crawler list", () => {
  it("has the current Anthropic agents and none of the retired ones", () => {
    expect(AI_CRAWLERS).toEqual(
      expect.arrayContaining(["ClaudeBot", "Claude-User", "Claude-SearchBot", "Perplexity-User"]),
    );
    expect(AI_CRAWLERS).not.toContain("Claude-Web");
    expect(AI_CRAWLERS).not.toContain("anthropic-ai");
    expect(new Set(AI_CRAWLERS.map((a) => a.toLowerCase())).size).toBe(AI_CRAWLERS.length);
  });

  it("uses the comment text the page passes", () => {
    const r = generateRobotsTxt(input({ blockAiCrawlers: true, aiComment: "ИИ-роботы" }));
    expect(r.content).toContain("# ИИ-роботы\nUser-agent: GPTBot");
  });
});

describe("groups for single crawlers", () => {
  const base = {
    headerComment: undefined,
    mode: "custom" as const,
    disallow: "/tmp/",
    crawlDelay: "2",
  };

  it("copies the * rules and the delay into an inheriting group", () => {
    const r = generateRobotsTxt(
      input({
        ...base,
        groups: [{ agent: "Googlebot", disallow: "/drafts/", allow: "", inherit: true }],
      }),
    );
    expect(r.content).toBe(
      [
        "User-agent: *",
        "Disallow: /tmp/",
        "Crawl-delay: 2",
        "",
        "User-agent: Googlebot",
        "Disallow: /tmp/",
        "Disallow: /drafts/",
        "Crawl-delay: 2",
        "",
      ].join("\n"),
    );
    expect(r.groupCount).toBe(2);
    // Googlebot reads only its own group, so /tmp/ must be in it to stay closed.
    expect(verdict(r.content, "/tmp/a")?.allowed).toBe(false);
    expect(verdict(r.content, "/drafts/a")?.allowed).toBe(false);
    expect(verdict(r.content, "/drafts/a", "Bingbot")?.allowed).toBe(true);
  });

  it("a group that does not inherit and has no rules opens the whole site to that crawler", () => {
    const r = generateRobotsTxt(
      input({
        ...base,
        mode: "disallow-all",
        groups: [{ agent: "Googlebot\nBingbot", disallow: "", allow: "", inherit: false }],
      }),
    );
    expect(r.content).toContain("User-agent: Googlebot\nUser-agent: Bingbot\nDisallow:\n");
    expect(verdict(r.content, "/page", "Googlebot")?.allowed).toBe(true);
    expect(verdict(r.content, "/page", "YandexBot")?.allowed).toBe(false);
  });

  it("reports a group without a usable crawler name and leaves it out", () => {
    for (const agent of ["", "*", "Google bot"]) {
      const r = generateRobotsTxt(
        input({ ...base, groups: [{ agent, disallow: "/x/", allow: "", inherit: true }] }),
      );
      expect(r.issues.map((i) => i.code)).toContain(agent ? "group-agent" : "group-no-agent");
      expect(r.groupCount).toBe(1);
    }
  });

  it("checks the own paths of a group for conflicts and exposed folders", () => {
    const r = generateRobotsTxt(
      input({
        ...base,
        groups: [{ agent: "Bingbot", disallow: "/a/\n/backup/", allow: "/a/", inherit: false }],
      }),
    );
    expect(r.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["conflict", "sensitive-path"]),
    );
  });
});

describe("Clean-param", () => {
  it("goes into the * group when there is no Yandex group", () => {
    const r = generateRobotsTxt(
      input({
        headerComment: undefined,
        cleanParam: "Clean-param: utm_source&utm_medium\nsid /forum/*.php\nsid /forum/*.php",
      }),
    );
    expect(r.content).toBe(
      "User-agent: *\nDisallow:\nClean-param: utm_source&utm_medium\nClean-param: sid /forum/*.php\n",
    );
  });

  it("goes into the Yandex group when there is one", () => {
    const r = generateRobotsTxt(
      input({
        headerComment: undefined,
        cleanParam: "ref",
        groups: [{ agent: "Yandex", disallow: "", allow: "", inherit: true }],
      }),
    );
    expect(r.content).toBe(
      "User-agent: *\nDisallow:\n\nUser-agent: Yandex\nDisallow:\nClean-param: ref\n",
    );
  });

  it("reports lines that do not fit the syntax", () => {
    for (const line of ["utm source&x /a /b", "a&&b", "ref path-without-slash"]) {
      const r = generateRobotsTxt(input({ cleanParam: line }));
      expect(
        r.issues.map((i) => i.code),
        line,
      ).toContain("clean-param-invalid");
      expect(r.content).not.toContain("Clean-param");
    }
  });
});

describe("testRobotsUrl", () => {
  const file =
    "User-agent: *\nDisallow: /a/\nAllow: /a/\nDisallow: /b\n\nUser-agent: GPTBot\nDisallow: /\n";

  it("takes whole URLs, drops the fragment and adds the leading slash", () => {
    expect(robotsTestPath("https://example.com/b/c?x=1#top")).toBe("/b/c?x=1");
    expect(robotsTestPath("b/c")).toBe("/b/c");
    expect(robotsTestPath("https://example.com")).toBe("/");
    expect(robotsTestPath("  ")).toBeNull();
  });

  it("names the deciding rule; Allow wins a tie; no rule means allowed", () => {
    const r = testRobotsUrl(file, "https://example.com/b/c");
    expect(r?.verdicts).toEqual([
      { agent: "Googlebot", allowed: false, rule: "Disallow: /b" },
      { agent: "Bingbot", allowed: false, rule: "Disallow: /b" },
      { agent: "YandexBot", allowed: false, rule: "Disallow: /b" },
      { agent: "GPTBot", allowed: false, rule: "Disallow: /" },
    ]);
    expect(verdict(file, "/a/x")).toEqual({
      agent: "Googlebot",
      allowed: true,
      rule: "Allow: /a/",
    });
    expect(verdict(file, "/c")).toEqual({ agent: "Googlebot", allowed: true, rule: null });
  });

  it("lets Googlebot-Image fall back to a Googlebot group", () => {
    const g = "User-agent: *\nDisallow:\n\nUser-agent: Googlebot\nDisallow: /img/\n";
    expect(verdict(g, "/img/1.png", "Googlebot-Image")?.allowed).toBe(false);
  });
});
