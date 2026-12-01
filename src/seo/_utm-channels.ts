/**
 * Predicts the GA4 default channel group of a campaign link. GA4 tests utm_source, utm_medium
 * and utm_campaign against an ordered list of rules and the first match wins.
 * Rules: https://support.google.com/analytics/answer/9756891
 */

import { findMacros } from "./_utm-core.js";
import { GA4_SOURCE_CATEGORIES, type SourceCategory } from "./_utm-sources.js";

export type { SourceCategory };

/** How many sites Google's list has. */
export const GA4_SOURCE_COUNT = GA4_SOURCE_CATEGORIES.size;

/** The regex GA4 applies to utm_medium to decide whether a visit is paid. */
export const GA4_PAID_REGEX = "^(.*cp.*|ppc|retargeting|paid.*)$";

/** The regex GA4 applies to utm_campaign for the two Shopping channels. */
export const GA4_SHOP_CAMPAIGN_REGEX = "^(.*(([^a-df-z]|^)shop|shopping).*)$";

/** Which tag made the rule match. */
export type Ga4Reason = "source" | "medium" | "source+medium" | "campaign" | "campaign+medium";

export type Ga4MediumVerdict =
  | { kind: "channel"; channel: string; by: Ga4Reason }
  /** Paid, but utm_source is not known yet: Search, Social, Video or Other depends on it. */
  | { kind: "paid" }
  | { kind: "unassigned" }
  | { kind: "empty" };

const PAID = new RegExp(GA4_PAID_REGEX);
const SHOP_CAMPAIGN = new RegExp(GA4_SHOP_CAMPAIGN_REGEX);

const SITE_NAME =
  /^(?:(?:www|m|l|lm)\.)?(?:google|bing|yahoo|yandex|ya|duckduckgo|baidu|facebook|fb|instagram|ig|vk|vkontakte|ok|odnoklassniki|telegram|tg|t\.me|tiktok|linkedin|twitter|x|pinterest|reddit|threads|snapchat|whatsapp|quora|tumblr|discord|youtube|vimeo|rutube|twitch|dzen|amazon|ebay|etsy)(?:\.[a-z]{2,6}){0,2}$/i;

const SOCIAL_MEDIUM = /^(social|social-network|social-media|sm|social network|social media)$/;
const EMAIL = /^(email|e-mail|e_mail|e mail)$/;
const DISPLAY = /^(display|banner|expandable|interstitial|cpm)$/;

/** The GA4 source category of a utm_source, or null when Google's list does not have it. */
export function sourceCategory(source: string): SourceCategory | null {
  return GA4_SOURCE_CATEGORIES.get(source.trim().toLowerCase()) ?? null;
}

/**
 * Spellings people type that are not on Google's list → the entry that is. With a paid medium the
 * difference decides between Paid Social (Search, Video) and Paid Other.
 */
const LISTED_AS = new Map<string, string>();
const listedAs = (to: string, from: string) => {
  for (const name of from.split(" ")) LISTED_AS.set(name, to);
};
listedAs("vk.com", "vk vkontakte vk_ads vkads vk-ads www.vk.com");
listedAs("odnoklassniki.ru", "ok ok.ru odnoklassniki");
listedAs("t.me", "telegram tg telegram.org telegram.me telegram_ads tgads tg_ads");
listedAs("twitter", "x x.com twitter_ads www.twitter.com");
listedAs("facebook", "fb.com meta facebook_ads facebook-ads fb_ads www.facebook.com");
listedAs("instagram", "insta instagram_ads www.instagram.com");
listedAs("tiktok", "tiktok_ads tiktok-ads www.tiktok.com");
listedAs("linkedin", "linkedin_ads linkedin-ads www.linkedin.com");
listedAs("pinterest", "pinterest_ads www.pinterest.com");
listedAs("reddit", "reddit_ads www.reddit.com");
listedAs("youtube", "yt youtu.be youtube_ads www.youtube.com");
listedAs("google", "google.com google.ru www.google.com googleads google_ads google-ads adwords");
listedAs("bing", "bing.com www.bing.com bing_ads bingads microsoft_ads microsoftads");
listedAs("yandex", "ya ya.ru www.yandex.ru yandex_direct yandex-direct");

/** The entry of Google's list that stands for a site whose name is written differently, or null. */
export function listedSource(source: string): string | null {
  const s = source.trim().toLowerCase();
  return GA4_SOURCE_CATEGORIES.has(s) ? null : (LISTED_AS.get(s) ?? null);
}

/**
 * Whether a word is the name of a site people publish links on. Google's list is of no use here:
 * it has "social", "ask" and "line".
 */
export function isSiteName(word: string): boolean {
  return SITE_NAME.test(word.trim());
}

interface RuleInput {
  s: string;
  m: string;
  c: string;
  cat: SourceCategory | null;
  paid: boolean;
}

export interface Ga4Rule {
  channel: string;
  /** Google's condition, shortened. */
  condition: { en: string; ru: string };
  match: (x: RuleInput) => Ga4Reason | null;
}

const when = (cond: boolean, by: Ga4Reason): Ga4Reason | null => (cond ? by : null);

/** GA4's rules for manually tagged traffic, in the order Google evaluates them. */
export const GA4_RULES: readonly Ga4Rule[] = [
  {
    channel: "Direct",
    condition: {
      en: "source is (direct) and medium is (none) or (not set)",
      ru: "source равен (direct), а medium — (none) или (not set)",
    },
    match: (x) => when(x.s === "(direct)" && /^\((none|not set)\)$/.test(x.m), "source+medium"),
  },
  {
    channel: "Cross-network",
    condition: { en: "campaign contains cross-network", ru: "campaign содержит cross-network" },
    match: (x) => when(x.c.includes("cross-network"), "campaign"),
  },
  {
    channel: "Paid Shopping",
    condition: {
      en: "source is a shopping site or campaign matches the shop regex, and medium is paid",
      ru: "source — торговая площадка или campaign подходит под шаблон shop, и medium платный",
    },
    match: (x) => {
      if (!x.paid) return null;
      return (
        when(x.cat === "shopping", "source+medium") ??
        when(SHOP_CAMPAIGN.test(x.c), "campaign+medium")
      );
    },
  },
  {
    channel: "Paid Search",
    condition: {
      en: "source is a search site and medium is paid",
      ru: "source — поисковик и medium платный",
    },
    match: (x) => when(x.paid && x.cat === "search", "source+medium"),
  },
  {
    channel: "Paid Social",
    condition: {
      en: "source is a social site and medium is paid",
      ru: "source — соцсеть и medium платный",
    },
    match: (x) => when(x.paid && x.cat === "social", "source+medium"),
  },
  {
    channel: "Paid Video",
    condition: {
      en: "source is a video site and medium is paid",
      ru: "source — видеосайт и medium платный",
    },
    match: (x) => when(x.paid && x.cat === "video", "source+medium"),
  },
  {
    channel: "Display",
    condition: {
      en: "medium is display, banner, expandable, interstitial or cpm",
      ru: "medium равен display, banner, expandable, interstitial или cpm",
    },
    match: (x) => when(DISPLAY.test(x.m), "medium"),
  },
  {
    channel: "Paid Other",
    condition: {
      en: "medium is paid, with any other source",
      ru: "medium платный, source любой другой",
    },
    match: (x) => when(x.paid, "medium"),
  },
  {
    channel: "Organic Shopping",
    condition: {
      en: "source is a shopping site or campaign matches the shop regex",
      ru: "source — торговая площадка или campaign подходит под шаблон shop",
    },
    match: (x) => when(x.cat === "shopping", "source") ?? when(SHOP_CAMPAIGN.test(x.c), "campaign"),
  },
  {
    channel: "Organic Social",
    condition: {
      en: "source is a social site, or medium is social, social-network, social-media, sm, social network or social media",
      ru: "source — соцсеть либо medium равен social, social-network, social-media, sm, social network или social media",
    },
    match: (x) => when(x.cat === "social", "source") ?? when(SOCIAL_MEDIUM.test(x.m), "medium"),
  },
  {
    channel: "Organic Video",
    condition: {
      en: "source is a video site or medium contains video",
      ru: "source — видеосайт либо medium содержит video",
    },
    match: (x) => when(x.cat === "video", "source") ?? when(x.m.includes("video"), "medium"),
  },
  {
    channel: "Organic Search",
    condition: {
      en: "source is a search site or medium is organic",
      ru: "source — поисковик либо medium равен organic",
    },
    match: (x) => when(x.cat === "search", "source") ?? when(x.m === "organic", "medium"),
  },
  {
    channel: "AI Assistant",
    condition: { en: "medium is ai-assistant", ru: "medium равен ai-assistant" },
    match: (x) => when(x.m === "ai-assistant", "medium"),
  },
  {
    channel: "Referral",
    condition: {
      en: "medium is referral, app or link",
      ru: "medium равен referral, app или link",
    },
    match: (x) => when(/^(referral|app|link)$/.test(x.m), "medium"),
  },
  {
    channel: "Email",
    condition: {
      en: "source or medium is email, e-mail, e_mail or e mail",
      ru: "source или medium равен email, e-mail, e_mail или e mail",
    },
    match: (x) => when(EMAIL.test(x.s), "source") ?? when(EMAIL.test(x.m), "medium"),
  },
  {
    channel: "Affiliates",
    condition: { en: "medium is affiliate", ru: "medium равен affiliate" },
    match: (x) => when(x.m === "affiliate", "medium"),
  },
  {
    channel: "Audio",
    condition: { en: "medium is audio", ru: "medium равен audio" },
    match: (x) => when(x.m === "audio", "medium"),
  },
  {
    channel: "SMS",
    condition: { en: "source or medium is sms", ru: "source или medium равен sms" },
    match: (x) => when(x.s === "sms", "source") ?? when(x.m === "sms", "medium"),
  },
  {
    channel: "Mobile Push Notifications",
    condition: {
      en: "medium ends with push or contains mobile or notification, or source is firebase",
      ru: "medium заканчивается на push либо содержит mobile или notification, или source равен firebase",
    },
    match: (x) =>
      when(/push$|mobile|notification/.test(x.m), "medium") ?? when(x.s === "firebase", "source"),
  },
];

/**
 * The GA4 default channel a link's tags lead to, first matching rule wins. A paid medium gives
 * "paid" while utm_source is empty or a placeholder: Paid Search, Social, Video or Other depends
 * on it. Tags that match no rule leave the visit in Unassigned — the most common tagging mistake.
 */
export function ga4Channel(source: string, medium: string, campaign = ""): Ga4MediumVerdict {
  const m = medium.trim().toLowerCase();
  if (!m) return { kind: "empty" };
  const s = source.trim().toLowerCase();
  const x: RuleInput = {
    s,
    m,
    c: campaign.trim().toLowerCase(),
    cat: sourceCategory(s),
    paid: PAID.test(m),
  };
  for (const rule of GA4_RULES) {
    const by = rule.match(x);
    if (!by) continue;
    if (rule.channel === "Paid Other" && (!s || findMacros(source).length)) return { kind: "paid" };
    return { kind: "channel", channel: rule.channel, by };
  }
  return { kind: "unassigned" };
}

/**
 * The GA4 channel a utm_medium leads to before utm_source is known. A paid medium (cpc, ppc,
 * paid_social…) gives "paid": which paid channel depends on the source.
 */
export function ga4ChannelForMedium(medium: string): Ga4MediumVerdict {
  return ga4Channel("", medium);
}
