/**
 * Crawlers and fetchers the tool can name, with what their owners publish about them.
 *
 * Sources, read on 24 November 2026 (see `docs` of every row): the owner's own documentation.
 * `hosts` are the reverse-DNS endings the owner documents, `ipList` the machine-readable list
 * of addresses (JSON; TOML for Claude-Agent). Bots without either can only be recognised, not verified.
 */

/** What the visit is for. Pages map the code to their own words. */
export type BotPurpose =
  | "search"
  | "ads"
  | "ai-training"
  | "ai-search"
  | "ai-user"
  | "preview"
  | "seo"
  | "archive"
  | "monitor"
  | "other";

export interface BotInfo {
  /** Name as it stands in the user agent */
  name: string;
  owner: string;
  purpose: BotPurpose;
  /** Reverse-DNS endings of genuine requests */
  hosts?: readonly string[];
  /** Machine-readable list of genuine addresses */
  ipList?: string;
  /** Documentation by the owner */
  docs?: string;
  /** The string as the owner documents it (W.X.Y.Z stands for a Chromium version) */
  sample?: string;
  /** The owner documents the crawler by name and publishes no whole string */
  nameOnly?: boolean;
}

interface BotRule extends BotInfo {
  pattern: RegExp;
}

const GOOGLE_HOSTS = ["googlebot.com", "google.com", "googleusercontent.com"] as const;
const GOOGLE_DOCS =
  "https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers";
const GOOGLE_IPS = "https://developers.google.com/crawling/ipranges/common-crawlers.json";
const YANDEX_HOSTS = ["yandex.ru", "yandex.net", "yandex.com"] as const;
const YANDEX_DOCS = "https://yandex.com/support/webmaster/en/robot-workings/check-yandex-robots";
const OPENAI_DOCS = "https://developers.openai.com/api/docs/bots";
const CLAUDE_DOCS = "https://support.claude.com/en/articles/8896518";
const CLAUDE_IPS = "https://claude.com/crawling/bots.json";
const PERPLEXITY_DOCS = "https://docs.perplexity.ai/guides/bots";
const META_DOCS = "https://developers.facebook.com/docs/sharing/webmasters/web-crawlers";
const BING_DOCS =
  "https://blogs.bing.com/webmaster/2022/4/Announcing-user-agent-change-for-Bing-crawler-bingbot/";

/** Order matters: the more specific name of one owner stands before the general one. */
const BOT_RULES: readonly BotRule[] = [
  {
    name: "Googlebot-Image",
    owner: "Google",
    purpose: "search",
    pattern: /Googlebot-Image(?:\/([\d.]+))?/i,
    hosts: GOOGLE_HOSTS,
    ipList: GOOGLE_IPS,
    docs: GOOGLE_DOCS,
    sample: "Googlebot-Image/1.0",
  },
  {
    name: "Google-InspectionTool",
    owner: "Google",
    purpose: "search",
    pattern: /Google-InspectionTool(?:\/([\d.]+))?/i,
    hosts: GOOGLE_HOSTS,
    ipList: GOOGLE_IPS,
    docs: GOOGLE_DOCS,
  },
  {
    name: "GoogleOther",
    owner: "Google",
    purpose: "other",
    pattern: /GoogleOther(?:-[A-Za-z]+)?(?:\/([\d.]+))?/,
    hosts: GOOGLE_HOSTS,
    ipList: GOOGLE_IPS,
    docs: GOOGLE_DOCS,
  },
  {
    name: "AdsBot-Google",
    owner: "Google",
    purpose: "ads",
    pattern: /AdsBot-Google(?:-Mobile)?/i,
    hosts: GOOGLE_HOSTS,
    docs: GOOGLE_DOCS,
  },
  {
    name: "Mediapartners-Google",
    owner: "Google",
    purpose: "ads",
    pattern: /Mediapartners-Google(?:\/([\d.]+))?/i,
    hosts: GOOGLE_HOSTS,
    docs: GOOGLE_DOCS,
  },
  {
    name: "Googlebot",
    owner: "Google",
    purpose: "search",
    pattern: /Googlebot(?:\/([\d.]+))?/i,
    hosts: GOOGLE_HOSTS,
    ipList: GOOGLE_IPS,
    docs: GOOGLE_DOCS,
    sample:
      "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/W.X.Y.Z Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  },
  {
    name: "bingbot",
    owner: "Microsoft",
    purpose: "search",
    pattern: /bingbot(?:\/([\d.]+))?/i,
    hosts: ["search.msn.com"],
    ipList: "https://www.bing.com/toolbox/bingbot.json",
    docs: BING_DOCS,
    sample:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/W.X.Y.Z Safari/537.36",
  },
  {
    name: "BingPreview",
    owner: "Microsoft",
    purpose: "preview",
    pattern: /BingPreview(?:\/([\w.]+))?/i,
    hosts: ["search.msn.com"],
    docs: BING_DOCS,
  },
  {
    name: "YandexBot",
    owner: "Yandex",
    purpose: "search",
    pattern: /YandexBot(?:\/([\d.]+))?/i,
    hosts: YANDEX_HOSTS,
    docs: YANDEX_DOCS,
    sample: "Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)",
  },
  {
    name: "YandexMobileBot",
    owner: "Yandex",
    purpose: "search",
    pattern: /YandexMobileBot(?:\/([\d.]+))?/i,
    hosts: YANDEX_HOSTS,
    docs: YANDEX_DOCS,
    sample:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 8_1 like Mac OS X) AppleWebKit/600.1.4 (KHTML, like Gecko) Version/8.0 Mobile/12B411 Safari/600.1.4 (compatible; YandexMobileBot/3.0; +http://yandex.com/bots)",
  },
  {
    name: "Applebot",
    owner: "Apple",
    purpose: "search",
    pattern: /Applebot(?:\/([\d.]+))?/i,
    hosts: ["applebot.apple.com"],
    ipList: "https://search.developer.apple.com/applebot.json",
    docs: "https://support.apple.com/en-us/119829",
    sample:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  },
  {
    name: "GPTBot",
    owner: "OpenAI",
    purpose: "ai-training",
    pattern: /GPTBot(?:\/([\d.]+))?/i,
    ipList: "https://openai.com/gptbot.json",
    docs: OPENAI_DOCS,
    sample:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.4; +https://openai.com/gptbot",
  },
  {
    name: "OAI-SearchBot",
    owner: "OpenAI",
    purpose: "ai-search",
    pattern: /OAI-SearchBot(?:\/([\d.]+))?/i,
    ipList: "https://openai.com/searchbot.json",
    docs: OPENAI_DOCS,
    sample:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36; compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot",
  },
  {
    name: "OAI-AdsBot",
    owner: "OpenAI",
    purpose: "ads",
    pattern: /OAI-AdsBot(?:\/([\d.]+))?/i,
    docs: OPENAI_DOCS,
  },
  {
    name: "ChatGPT-User",
    owner: "OpenAI",
    purpose: "ai-user",
    pattern: /ChatGPT-User(?:\/([\d.]+))?/i,
    ipList: "https://openai.com/chatgpt-user.json",
    docs: OPENAI_DOCS,
    sample:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  },
  {
    name: "ClaudeBot",
    owner: "Anthropic",
    purpose: "ai-training",
    pattern: /ClaudeBot(?:\/([\d.]+))?/i,
    ipList: CLAUDE_IPS,
    docs: CLAUDE_DOCS,
    nameOnly: true,
  },
  {
    name: "Claude-SearchBot",
    owner: "Anthropic",
    purpose: "ai-search",
    pattern: /Claude-SearchBot(?:\/([\d.]+))?/i,
    ipList: CLAUDE_IPS,
    docs: CLAUDE_DOCS,
    nameOnly: true,
  },
  {
    name: "Claude-User",
    owner: "Anthropic",
    purpose: "ai-user",
    pattern: /Claude-User(?:\/([\d.]+))?/i,
    ipList: CLAUDE_IPS,
    docs: CLAUDE_DOCS,
    nameOnly: true,
  },
  {
    name: "Claude-Agent",
    owner: "Anthropic",
    purpose: "ai-user",
    pattern: /Claude-Agent(?:\/([\d.]+))?/i,
    ipList: "https://claude.com/.well-known/sail",
    docs: "https://support.claude.com/en/articles/18234133",
    sample:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-Agent/1.0) Chrome/154.0.0.0 Safari/537.36",
  },
  {
    name: "PerplexityBot",
    owner: "Perplexity",
    purpose: "ai-search",
    pattern: /PerplexityBot(?:\/([\d.]+))?/i,
    ipList: "https://www.perplexity.ai/perplexitybot.json",
    docs: PERPLEXITY_DOCS,
    sample: "Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  },
  {
    name: "Perplexity-User",
    owner: "Perplexity",
    purpose: "ai-user",
    pattern: /Perplexity-User(?:\/([\d.]+))?/i,
    docs: PERPLEXITY_DOCS,
    sample: "Mozilla/5.0 (compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)",
  },
  {
    name: "meta-externalagent",
    owner: "Meta",
    purpose: "ai-training",
    pattern: /meta-externalagent(?:\/([\d.]+))?/i,
    docs: META_DOCS,
    sample:
      "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/web-crawlers)",
  },
  {
    name: "meta-externalfetcher",
    owner: "Meta",
    purpose: "ai-user",
    pattern: /meta-externalfetcher(?:\/([\d.]+))?/i,
    docs: META_DOCS,
  },
  {
    name: "facebookexternalhit",
    owner: "Meta",
    purpose: "preview",
    pattern: /facebookexternalhit(?:\/([\d.]+))?/i,
    docs: META_DOCS,
    sample: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  },
  {
    name: "Amazonbot",
    owner: "Amazon",
    purpose: "ai-training",
    pattern: /Amazonbot(?:\/([\d.]+))?/i,
    docs: "https://developer.amazon.com/amazonbot",
    sample:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1) Chrome/W.X.Y.Z Safari/537.36",
  },
  {
    name: "CCBot",
    owner: "Common Crawl",
    purpose: "archive",
    pattern: /CCBot(?:\/([\d.]+))?/i,
    hosts: ["crawl.commoncrawl.org"],
    ipList: "https://index.commoncrawl.org/ccbot.json",
    docs: "https://commoncrawl.org/ccbot",
    sample: "CCBot/2.0 (https://commoncrawl.org/faq/)",
  },
  // Recognised by name only: no primary source was read for these.
  { name: "Bytespider", owner: "ByteDance", purpose: "ai-training", pattern: /Bytespider/i },
  {
    name: "DuckDuckBot",
    owner: "DuckDuckGo",
    purpose: "search",
    pattern: /DuckDuckBot(?:\/([\d.]+))?/i,
  },
  {
    name: "DuckAssistBot",
    owner: "DuckDuckGo",
    purpose: "ai-user",
    pattern: /DuckAssistBot(?:\/([\d.]+))?/i,
  },
  {
    name: "Baiduspider",
    owner: "Baidu",
    purpose: "search",
    pattern: /Baiduspider(?:\/([\d.]+))?/i,
  },
  { name: "PetalBot", owner: "Huawei", purpose: "search", pattern: /PetalBot/i },
  { name: "Slurp", owner: "Yahoo", purpose: "search", pattern: /Yahoo! Slurp/i },
  { name: "AhrefsBot", owner: "Ahrefs", purpose: "seo", pattern: /AhrefsBot(?:\/([\d.]+))?/i },
  {
    name: "SemrushBot",
    owner: "Semrush",
    purpose: "seo",
    pattern: /SemrushBot(?:\/([\d.~a-z]+))?/i,
  },
  { name: "MJ12bot", owner: "Majestic", purpose: "seo", pattern: /MJ12bot(?:\/v?([\d.]+))?/i },
  { name: "DotBot", owner: "Moz", purpose: "seo", pattern: /DotBot(?:\/([\d.]+))?/i },
  // Before Twitterbot: Telegram sends exactly "TelegramBot (like TwitterBot)".
  { name: "TelegramBot", owner: "Telegram", purpose: "preview", pattern: /TelegramBot/i },
  { name: "Twitterbot", owner: "X", purpose: "preview", pattern: /Twitterbot(?:\/([\d.]+))?/i },
  {
    name: "LinkedInBot",
    owner: "LinkedIn",
    purpose: "preview",
    pattern: /LinkedInBot(?:\/([\d.]+))?/i,
  },
  { name: "WhatsApp", owner: "Meta", purpose: "preview", pattern: /^WhatsApp\/([\d.]+)/i },
  {
    name: "Slackbot",
    owner: "Slack",
    purpose: "preview",
    pattern: /Slackbot(?:-LinkExpanding)?(?: |\/)?([\d.]+)?/i,
  },
  {
    name: "Discordbot",
    owner: "Discord",
    purpose: "preview",
    pattern: /Discordbot(?:\/([\d.]+))?/i,
  },
  {
    name: "ia_archiver",
    owner: "Internet Archive",
    purpose: "archive",
    pattern: /ia_archiver|archive\.org_bot/i,
  },
  {
    name: "UptimeRobot",
    owner: "UptimeRobot",
    purpose: "monitor",
    pattern: /UptimeRobot(?:\/([\d.]+))?/i,
  },
  { name: "Chrome-Lighthouse", owner: "Google", purpose: "monitor", pattern: /Chrome-Lighthouse/i },
];

/**
 * A word ending in "bot" ("SomeBot/1.0", "robot;"), not the start of another word
 * ("bottle") and not the CUBOT phones; plus the generic crawler words.
 */
const BOT_WORD = /bot(?![a-z_\d])/i;
const CRAWLER_WORD = /crawler|spider|crawling|slurp/i;
const BOT_NAME = /([A-Za-z][\w-]{0,40}?bot)(?![a-z_\d])(?:\/([\d.]{1,20}))?/i;
/** Yandex names its robots YandexSomething; all of them link to yandex.com/bots. */
const YANDEX_ROBOT = /(Yandex[A-Z][A-Za-z]{0,40})(?:\/([\d.]{1,20}))?/;

export interface BotMatch {
  name: string;
  version: string;
  /** Present for the crawlers in the table, null for a name nobody has documented here */
  info: BotInfo | null;
}

function publicInfo({ pattern, ...info }: BotRule): BotInfo {
  return info;
}

/** The crawler a string names, or null for a browser or plain text. */
export function detectBot(ua: string): BotMatch | null {
  for (const rule of BOT_RULES) {
    const m = ua.match(rule.pattern);
    if (m) return { name: rule.name, version: m[1] ?? "", info: publicInfo(rule) };
  }
  if (/yandex\.com\/bots/i.test(ua)) {
    const m = ua.match(YANDEX_ROBOT);
    if (m) {
      return {
        name: m[1],
        version: m[2] ?? "",
        info: {
          name: m[1],
          owner: "Yandex",
          purpose: "other",
          hosts: YANDEX_HOSTS,
          docs: YANDEX_DOCS,
        },
      };
    }
  }
  if (/cubot/i.test(ua)) return null;
  if (!BOT_WORD.test(ua) && !CRAWLER_WORD.test(ua)) return null;
  const name = ua.match(BOT_NAME);
  return { name: name?.[1] ?? "", version: name?.[2] ?? "", info: null };
}

/** Crawlers whose owner publishes the string, or at least the name: the table of the page. */
export const DOCUMENTED_BOTS: readonly BotInfo[] = BOT_RULES.filter(
  (r) => r.sample || r.nameOnly,
).map(publicInfo);
