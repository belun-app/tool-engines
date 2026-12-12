/**
 * Builds a robots.txt file from allow and disallow rules, a crawl delay, Yandex Clean-param
 * rules, groups for single crawlers, sitemap URLs and bots to block (AI crawlers among them),
 * reports problems with the rules, and tests a URL against the finished file.
 */

import { type NumLang, parseDecimal } from "../_num.js";
import { parseRobots, robotsMatch } from "./_robots-match.js";

export type RobotsMode = "allow-all" | "disallow-all" | "custom";

/** A group of its own for one crawler (or several, one name per line). */
export interface RobotsGroupInput {
  agent: string;
  disallow: string;
  allow: string;
  /**
   * A crawler with a group of its own ignores the `*` group completely, so by default the
   * `*` rules and the crawl delay are copied into the group before its own rules.
   */
  inherit: boolean;
}

export interface RobotsTxtInput {
  mode: RobotsMode;
  disallow: string;
  allow: string;
  crawlDelay: string;
  /** Page language the crawl delay was typed in: "1,5" is 1.5, EN "1,000" is 1000. */
  lang?: NumLang;
  blockAiCrawlers: boolean;
  blockedBots: string[];
  sitemaps: string;
  /** Yandex Clean-param rules, one per line: `utm_source&utm_medium [/path]`. */
  cleanParam?: string;
  groups?: RobotsGroupInput[];
  /**
   * Comment written at the top of the file, one `# ` line per line of text. Off by default
   * (`undefined`, `false` or an empty string write no comment).
   */
  headerComment?: string | false;
  /** Comment lines above the AI and the blocked-crawler groups (English by default). */
  aiComment?: string;
  blockedComment?: string;
}

export type RobotsIssueCode =
  | "crawl-delay-invalid"
  | "crawl-delay-google"
  | "block-all"
  | "no-rules"
  | "conflict"
  | "sensitive-path"
  | "no-sitemap"
  | "sitemap-relative"
  | "clean-param-invalid"
  | "group-agent"
  | "group-no-agent";

export interface RobotsIssue {
  level: "warning" | "error";
  code: RobotsIssueCode;
  /** English wording; the page may swap it for a translation keyed on `code`. */
  message: string;
  /** The path or value the issue refers to, for templated translations. */
  value?: string;
}

export interface RobotsTxtResult {
  content: string;
  groupCount: number;
  ruleCount: number;
  sitemapCount: number;
  issues: RobotsIssue[];
}

/**
 * User agents that gather AI training data, index pages for AI search or fetch pages for chat
 * answers, from each vendor's crawler documentation as checked on `AI_CRAWLERS_CHECKED`.
 * Anthropic's retired `anthropic-ai` and `Claude-Web` are left out on purpose.
 */
export const AI_CRAWLERS: string[] = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "Google-Extended",
  "Applebot-Extended",
  "PerplexityBot",
  "Perplexity-User",
  "Meta-ExternalAgent",
  "Meta-ExternalFetcher",
  "FacebookBot",
  "MistralAI-User",
  "CCBot",
  "Bytespider",
  "Amazonbot",
  "cohere-ai",
  "Diffbot",
  "ImagesiftBot",
  "Omgilibot",
  "YouBot",
  "Timpibot",
];

/** ISO date the AI crawler list was last checked against the vendors' documentation. */
export const AI_CRAWLERS_CHECKED = "2026-12-02";

/** SEO crawlers people most often want to keep off a small site. */
export const OPTIONAL_BOTS: string[] = [
  "AhrefsBot",
  "SemrushBot",
  "MJ12bot",
  "DotBot",
  "BLEXBot",
  "PetalBot",
];

export type RobotsPresetId = "custom" | "allow-all" | "disallow-all" | "wordpress" | "shop";

/**
 * Starting points for the form. WordPress: the rules WordPress core writes itself plus its
 * search results (core and Yoast stopped blocking /wp-includes/ because Google needs its CSS
 * and JS to render pages). Store: cart and account pages without catching /cartridges/, and
 * sort or filter parameters wherever they stand in the query string.
 */
export const ROBOTS_PRESETS: Record<
  RobotsPresetId,
  { mode: RobotsMode; disallow: string; allow: string }
> = {
  custom: { mode: "custom", disallow: "/tmp/", allow: "" },
  "allow-all": { mode: "allow-all", disallow: "", allow: "" },
  "disallow-all": { mode: "disallow-all", disallow: "", allow: "" },
  wordpress: {
    mode: "custom",
    disallow: "/wp-admin/\n/?s=\n/search/",
    allow: "/wp-admin/admin-ajax.php",
  },
  shop: {
    mode: "custom",
    disallow: [
      "/cart$",
      "/cart/",
      "/checkout$",
      "/checkout/",
      "/my-account/",
      "/*?sort=",
      "/*&sort=",
      "/*?filter=",
      "/*&filter=",
      "/*?add-to-cart=",
      "/*&add-to-cart=",
    ].join("\n"),
    allow: "",
  },
};

const SENSITIVE_HINTS = [
  "admin",
  "login",
  "private",
  "secret",
  "backup",
  "password",
  "config",
  "database",
  ".env",
];

/** Paths every copy of a CMS has, so listing them gives nothing away. */
const PUBLIC_CMS_PATHS = new Set(["/wp-admin/", "/wp-login.php", "/administrator/"]);

/** RFC 9309 product token: letters, digits, "_" and "-" (dots appear in real names too). */
const AGENT_TOKEN = /^[A-Za-z0-9_.-]+$/;

function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/**
 * Accepts what people actually paste: bare paths, whole URLs, and lines copied
 * straight out of an existing robots.txt with the directive still attached.
 */
function normalizePath(raw: string): string {
  let path = raw.replace(/^(?:dis)?allow\s*:\s*/i, "").trim();
  // An empty "Disallow:" / "Allow:" line means "no rule" (allow everything), not "/".
  if (!path) return "";
  const withHost = path.match(/^https?:\/\/[^/]+(\/.*)?$/i);
  if (withHost) path = withHost[1] ?? "/";
  if (!path.startsWith("/") && !path.startsWith("*")) path = `/${path}`;
  return path;
}

function paths(value: string): string[] {
  return unique(splitLines(value).map(normalizePath).filter(Boolean));
}

/**
 * Sitemap lines must be absolute URLs. A bare host ("example.com/sitemap.xml")
 * gets https:// added; a root-relative path ("/sitemap.xml") has no host to
 * resolve against, so it is returned as null and reported.
 */
function normalizeSitemap(raw: string): string | null {
  const value = raw.replace(/^sitemap\s*:\s*/i, "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return null;
  return `https://${value}`;
}

/** Seconds rounded to one decimal; null when empty, not a number, or 0 after rounding. */
function parseCrawlDelay(raw: string, lang: NumLang = "en"): number | null {
  const value = raw.trim();
  if (!value) return null;
  const result = parseDecimal(value, lang);
  if (!result.ok) return null;
  const rounded = Math.round(result.value * 10) / 10;
  return rounded > 0 ? rounded : null;
}

/**
 * Yandex syntax: `Clean-param: p0[&p1&...&pn] [path]`, at most 500 characters. Returns the
 * cleaned rule, or null when it does not fit that shape.
 */
function normalizeCleanParam(raw: string): string | null {
  const value = raw
    .replace(/^clean-param\s*:\s*/i, "")
    .trim()
    .replace(/\s+/g, " ");
  const parts = value.split(" ");
  if (parts.length > 2) return null;
  const [params, path] = parts;
  if (!params.split("&").every((p) => /^[A-Za-z0-9_.[\]-]+$/.test(p))) return null;
  if (path !== undefined && !/^[/*][A-Za-z0-9.\-/*_$%]*$/.test(path)) return null;
  return value.length <= 500 ? value : null;
}

interface Rules {
  disallow: string[];
  allow: string[];
}

function conflictIssues(rules: Rules): RobotsIssue[] {
  return rules.disallow
    .filter((path) => rules.allow.includes(path))
    .map((path) => ({
      level: "warning" as const,
      code: "conflict" as const,
      message: `"${path}" is listed under both Allow and Disallow. Google, Bing and Yandex then follow Allow, so the Disallow line has no effect.`,
      value: path,
    }));
}

export function generateRobotsTxt(input: RobotsTxtInput): RobotsTxtResult {
  const issues: RobotsIssue[] = [];

  const sitemapLines = splitLines(input.sitemaps);
  const sitemaps = unique(
    sitemapLines.map(normalizeSitemap).filter((url): url is string => Boolean(url)),
  );
  for (const line of sitemapLines) {
    if (normalizeSitemap(line) !== null) continue;
    const value = line.replace(/^sitemap\s*:\s*/i, "").trim();
    issues.push({
      level: "error",
      code: "sitemap-relative",
      message: `Sitemap "${value}" must be a full URL, such as https://example.com${value}. The line was left out.`,
      value,
    });
  }
  const crawlDelay = parseCrawlDelay(input.crawlDelay, input.lang);
  const blockedBots = unique(input.blockedBots.map((bot) => bot.trim()).filter(Boolean));

  if (input.crawlDelay.trim() && crawlDelay === null) {
    issues.push({
      level: "error",
      code: "crawl-delay-invalid",
      message: "Crawl-delay must be a number of seconds, 0.1 or more. The directive was left out.",
    });
  }
  if (crawlDelay !== null) {
    issues.push({
      level: "warning",
      code: "crawl-delay-google",
      message:
        "Google and Yandex ignore Crawl-delay. Bing and some other crawlers read it as seconds between requests.",
    });
  }

  const cleanParams: string[] = [];
  for (const line of splitLines(input.cleanParam ?? "")) {
    const rule = normalizeCleanParam(line);
    if (rule) {
      if (!cleanParams.includes(rule)) cleanParams.push(rule);
      continue;
    }
    issues.push({
      level: "error",
      code: "clean-param-invalid",
      message: `Clean-param "${line}" does not follow the form param1&param2 /path. The line was left out.`,
      value: line,
    });
  }

  // The rules of the * group, shared with every crawler group that inherits them.
  const common: Rules = { disallow: [], allow: [] };
  if (input.mode === "disallow-all") {
    common.disallow.push("/");
    issues.push({
      level: "warning",
      code: "block-all",
      message:
        "This blocks every crawler from the whole site. Pages already indexed will drop out of search results.",
    });
  } else if (input.mode === "custom") {
    common.disallow.push(...paths(input.disallow));
    common.allow.push(...paths(input.allow));
    if (common.disallow.length === 0 && common.allow.length === 0) {
      issues.push({
        level: "warning",
        code: "no-rules",
        message: "No paths listed, so this file allows everything. Add a path or pick a preset.",
      });
    }
    issues.push(...conflictIssues(common));
  }

  const groups: { agents: string[]; rules: Rules; delay: boolean }[] = [];
  for (const group of input.groups ?? []) {
    const agents = unique(
      group.agent
        .split(/[\r\n,]+/)
        .map((a) => a.replace(/^user-agent\s*:\s*/i, "").trim())
        .filter(Boolean),
    );
    const bad = agents.find((a) => a === "*" || !AGENT_TOKEN.test(a));
    if (agents.length === 0 || bad !== undefined) {
      issues.push(
        bad === undefined
          ? {
              level: "error",
              code: "group-no-agent",
              message: "A crawler group has no user agent, so it was left out.",
            }
          : {
              level: "error",
              code: "group-agent",
              message: `"${bad}" is not a crawler name for a group of its own. That group was left out.`,
              value: bad,
            },
      );
      continue;
    }
    const own: Rules = { disallow: paths(group.disallow), allow: paths(group.allow) };
    const rules: Rules = group.inherit
      ? {
          disallow: unique([...common.disallow, ...own.disallow]),
          allow: unique([...common.allow, ...own.allow]),
        }
      : own;
    issues.push(...conflictIssues(own));
    groups.push({ agents, rules, delay: group.inherit });
  }

  const exposed = unique([...common.disallow, ...groups.flatMap((g) => g.rules.disallow)]).filter(
    (path) =>
      !PUBLIC_CMS_PATHS.has(path) &&
      SENSITIVE_HINTS.some((hint) => path.toLowerCase().includes(hint)),
  );
  if (exposed.length > 0) {
    issues.push({
      level: "warning",
      code: "sensitive-path",
      message: `robots.txt is public, so listing ${exposed[0]} tells everyone where it is. Use authentication or noindex for anything private.`,
      value: exposed[0],
    });
  }

  const lines: string[] = [];
  if (typeof input.headerComment === "string" && input.headerComment.trim()) {
    for (const line of input.headerComment.trim().split(/\r?\n/)) {
      lines.push(line.trim() ? `# ${line.trim().replace(/^#\s*/, "")}` : "#");
    }
    lines.push("");
  }
  let groupCount = 0;
  let ruleCount = 0;

  // Clean-param may stand anywhere (Yandex reads it across groups); it goes into the Yandex
  // group when there is one, so the file reads naturally, and into the * group otherwise.
  const yandexAt = groups.findIndex((g) => g.agents.some((a) => /^yandex/i.test(a)));

  const writeGroup = (agents: string[], rules: Rules, delay: boolean, clean: boolean) => {
    if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
    for (const agent of agents) lines.push(`User-agent: ${agent}`);
    for (const path of rules.disallow) lines.push(`Disallow: ${path}`);
    for (const path of rules.allow) lines.push(`Allow: ${path}`);
    if (rules.disallow.length === 0 && rules.allow.length === 0) lines.push("Disallow:");
    ruleCount += Math.max(1, rules.disallow.length + rules.allow.length);
    groupCount += 1;
    if (delay && crawlDelay !== null) lines.push(`Crawl-delay: ${crawlDelay}`);
    if (clean) for (const rule of cleanParams) lines.push(`Clean-param: ${rule}`);
  };

  writeGroup(["*"], common, true, yandexAt < 0);
  groups.forEach((group, i) => {
    writeGroup(group.agents, group.rules, group.delay, i === yandexAt);
  });

  const blockGroup = (comment: string, agents: string[]) => {
    lines.push("");
    lines.push(`# ${comment}`);
    for (const agent of agents) lines.push(`User-agent: ${agent}`);
    lines.push("Disallow: /");
    groupCount += 1;
    ruleCount += 1;
  };
  if (input.blockAiCrawlers) {
    blockGroup(input.aiComment ?? "AI training and AI search crawlers", AI_CRAWLERS);
  }
  if (blockedBots.length > 0) {
    blockGroup(input.blockedComment ?? "Blocked crawlers", blockedBots);
  }

  if (sitemaps.length > 0) {
    lines.push("");
    for (const url of sitemaps) lines.push(`Sitemap: ${url}`);
  } else {
    issues.push({
      level: "warning",
      code: "no-sitemap",
      message: "No sitemap declared. Adding one helps search engines find every page you publish.",
    });
  }

  return {
    content: `${lines.join("\n").trim()}\n`,
    groupCount,
    ruleCount,
    sitemapCount: sitemaps.length,
    issues,
  };
}

/** Crawlers the URL test always answers for; the page adds the agents of the user's groups. */
export const TEST_AGENTS: string[] = ["Googlebot", "Bingbot", "YandexBot", "GPTBot"];

export interface RobotsUrlVerdict {
  agent: string;
  allowed: boolean;
  /** The deciding line, such as "Disallow: /*&sort=", or null when no rule matches. */
  rule: string | null;
}

/**
 * Turns what people type into the path robots.txt rules are matched against: a whole URL
 * loses its scheme, host and fragment, a bare path gets its leading slash. Null when empty.
 */
export function robotsTestPath(raw: string): string | null {
  let value = raw.trim();
  if (!value) return null;
  const withHost = value.match(/^(?:https?:)?\/\/[^/?#]+(.*)$/i);
  if (withHost) value = withHost[1];
  value = value.replace(/#.*$/, "");
  if (!value.startsWith("/")) value = `/${value}`;
  return value;
}

/** Whether each crawler may fetch `url` under `content`, with the rule that decided. */
export function testRobotsUrl(
  content: string,
  url: string,
  agents: string[] = TEST_AGENTS,
): { path: string; verdicts: RobotsUrlVerdict[] } | null {
  const path = robotsTestPath(url);
  if (path === null) return null;
  const robots = parseRobots(content);
  const seen = new Set<string>();
  const verdicts: RobotsUrlVerdict[] = [];
  for (const agent of agents) {
    const key = agent.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const match = robotsMatch(robots, agent, path);
    verdicts.push({
      agent: agent.trim(),
      allowed: match.allowed,
      rule: match.rule ? `${match.rule.allow ? "Allow" : "Disallow"}: ${match.rule.pattern}` : null,
    });
  }
  return { path, verdicts };
}
