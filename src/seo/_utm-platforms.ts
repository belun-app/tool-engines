/**
 * Ready-made UTM sets: one per ad platform with that platform's own click-time placeholders, and
 * one per place where a link is published by hand.
 */

import { type MacroStyle, type UtmField, macroStyle } from "./_utm-core.js";

type Bi = { en: string; ru: string };

export interface UtmPreset {
  id: string;
  /** "ads" presets carry placeholders; "own" presets are plain links. */
  group: "ads" | "own";
  name: Bi;
  values: Partial<Record<UtmField, string>>;
  /** Ads only: the field of the ad account the tags go into. */
  paste?: Bi;
  /** Ads only: where the placeholder names come from. */
  docs?: string;
  /** Ads only: the platform's own documentation, or a tracking partner's. */
  official?: boolean;
  note?: Bi;
}

const SUFFIX_FIELD: Bi = { en: "Final URL suffix", ru: "Суффикс конечного URL" };

export const UTM_PRESETS: readonly UtmPreset[] = [
  {
    id: "google-ads",
    group: "ads",
    name: { en: "Google Ads", ru: "Google Ads" },
    values: {
      id: "{campaignid}",
      source: "google",
      medium: "cpc",
      campaign: "{campaignid}",
      term: "{keyword}",
      content: "{creative}",
    },
    paste: SUFFIX_FIELD,
    docs: "https://support.google.com/google-ads/answer/6305348",
    official: true,
    note: {
      en: "Google has no placeholder for the campaign name: type the name into utm_campaign in each campaign's suffix, or keep the ID.",
      ru: "Подстановки с названием кампании у Google нет: впишите название в utm_campaign в суффиксе каждой кампании или оставьте ID.",
    },
  },
  {
    id: "microsoft-ads",
    group: "ads",
    name: { en: "Microsoft Ads (Bing)", ru: "Microsoft Ads (Bing)" },
    values: {
      id: "{CampaignID}",
      source: "bing",
      medium: "cpc",
      campaign: "{CampaignID}",
      term: "{Keyword}",
      content: "{AdID}",
    },
    paste: SUFFIX_FIELD,
    docs: "https://learn.microsoft.com/en-us/advertising/guides/url-tracking-upgraded-urls",
    official: true,
    note: {
      en: "IDs only, the same as in Microsoft's own example. The suffix must not start with ?, & or #.",
      ru: "Только ID, как в примере самой Microsoft. Суффикс не должен начинаться с ?, & или #.",
    },
  },
  {
    id: "meta-ads",
    group: "ads",
    name: { en: "Facebook & Instagram Ads (Meta)", ru: "Facebook и Instagram Ads (Meta)" },
    values: {
      id: "{{campaign.id}}",
      source: "facebook",
      medium: "paid_social",
      campaign: "{{campaign.name}}",
      term: "{{adset.name}}",
      content: "{{ad.name}}",
    },
    paste: {
      en: "URL parameters (ad level, Tracking)",
      ru: "Параметры URL (уровень объявления, «Отслеживание»)",
    },
    docs: "https://developers.facebook.com/documentation/ads-commerce/instagram/ads-api/guides/url-tags-for-tracking",
    official: true,
    note: {
      en: "The name placeholders keep the name from the first publication: renaming the campaign later does not change them. The ID stays exact.",
      ru: "Подстановки с названиями берут имя на момент первой публикации: переименование кампании их не меняет. ID остаётся точным.",
    },
  },
  {
    id: "tiktok-ads",
    group: "ads",
    name: { en: "TikTok Ads", ru: "TikTok Ads" },
    values: {
      id: "__CAMPAIGN_ID__",
      source: "tiktok",
      medium: "paid_social",
      campaign: "__CAMPAIGN_NAME__",
      term: "__AID_NAME__",
      content: "__CID_NAME__",
    },
    paste: { en: "URL parameters of the ad", ru: "Параметры URL объявления" },
    docs: "https://ads.tiktok.com/help/article/track-offsite-web-events-with-utm-parameters",
    official: true,
    note: {
      en: "AID is the ad group, CID the creative. There is no keyword placeholder.",
      ru: "AID — группа объявлений, CID — креатив. Подстановки с ключевым словом нет.",
    },
  },
  {
    id: "linkedin-ads",
    group: "ads",
    name: { en: "LinkedIn Ads", ru: "LinkedIn Ads" },
    values: {
      id: "{{CAMPAIGN_ID}}",
      source: "linkedin",
      medium: "paid_social",
      campaign: "{{CAMPAIGN_NAME}}",
    },
    paste: { en: "Dynamic UTM parameters", ru: "Динамические UTM-параметры" },
    docs: "https://www.linkedin.com/help/lms/answer/a5968064",
    official: true,
    note: {
      en: "Capital letters only. LinkedIn renamed its levels in October 2025, so take the ad-set and ad placeholders from your own account.",
      ru: "Только заглавными буквами. В октябре 2025 года LinkedIn переименовал уровни, поэтому подстановки группы и объявления берите из своего кабинета.",
    },
  },
  {
    id: "pinterest-ads",
    group: "ads",
    name: { en: "Pinterest Ads", ru: "Pinterest Ads" },
    values: {
      id: "{campaignid}",
      source: "pinterest",
      medium: "paid_social",
      campaign: "{campaignname}",
      term: "{adgroupname}",
      content: "{adid}",
    },
    paste: { en: "Destination URL of the ad", ru: "Целевой URL объявления" },
    docs: "https://help.pinterest.com/en/business/article/third-party-and-dynamic-tracking",
    official: true,
    note: {
      en: "{keyword} is not supported on any Pinterest ad.",
      ru: "{keyword} в объявлениях Pinterest не поддерживается.",
    },
  },
  {
    id: "reddit-ads",
    group: "ads",
    name: { en: "Reddit Ads", ru: "Reddit Ads" },
    values: {
      id: "{{CAMPAIGN_ID}}",
      source: "reddit",
      medium: "paid_social",
      term: "{{ADGROUP_NAME}}",
      content: "{{AD_NAME}}",
    },
    paste: { en: "URL parameters of the ad", ru: "Параметры URL объявления" },
    docs: "https://docs.gamesight.io/docs/reddit-ads",
    official: false,
    note: {
      en: "Names taken from a tracking partner's documentation, not Reddit's. Type the campaign name yourself and check one test click.",
      ru: "Имена взяты из документации партнёра по трекингу, а не Reddit. Название кампании впишите сами и проверьте тестовый клик.",
    },
  },
  {
    id: "yandex-direct",
    group: "ads",
    name: { en: "Yandex Direct", ru: "Яндекс.Директ" },
    values: {
      id: "{campaign_id}",
      source: "yandex",
      medium: "cpc",
      campaign: "{campaign_name_lat}",
      term: "{keyword}",
      content: "{banner_id}",
    },
    paste: { en: "URL parameters of the campaign", ru: "Параметры URL кампании" },
    docs: "https://yandex.ru/support/direct/statistics/url-tags.html",
    official: true,
    note: {
      en: "{campaign_name_lat} is the transliterated name.",
      ru: "{campaign_name_lat} — название латиницей, в отчётах не превращается в проценты.",
    },
  },
  {
    id: "vk-ads",
    group: "ads",
    name: { en: "VK Ads", ru: "VK Реклама" },
    values: { source: "vk.com", medium: "cpc" },
    paste: { en: "UTM tags of the ad", ru: "UTM-метки объявления" },
    note: {
      en: "GA4's list of social sites has vk.com, not vk. Take the placeholders from the list in your ad account.",
      ru: "Источник vk.com знают и Метрика, и GA4; vk в списке GA4 нет. Подстановки возьмите из списка в настройках объявления.",
    },
  },
  {
    id: "newsletter",
    group: "own",
    name: { en: "Email newsletter", ru: "Email-рассылка" },
    values: { source: "newsletter", medium: "email" },
  },
  {
    id: "email-signature",
    group: "own",
    name: { en: "Email signature", ru: "Подпись в письме" },
    values: { source: "email_signature", medium: "email", campaign: "signature" },
  },
  {
    id: "facebook-post",
    group: "own",
    name: { en: "Facebook post", ru: "Пост в Facebook" },
    values: { source: "facebook", medium: "social" },
  },
  {
    id: "instagram-bio",
    group: "own",
    name: { en: "Instagram bio link", ru: "Ссылка в профиле Instagram" },
    values: { source: "instagram", medium: "social", content: "bio" },
  },
  {
    id: "linkedin-post",
    group: "own",
    name: { en: "LinkedIn post", ru: "Пост в LinkedIn" },
    values: { source: "linkedin", medium: "social" },
  },
  {
    id: "x-post",
    group: "own",
    name: { en: "X (Twitter) post", ru: "Пост в X (Twitter)" },
    values: { source: "x", medium: "social" },
  },
  {
    id: "vk-post",
    group: "own",
    name: { en: "VK post", ru: "Пост во ВКонтакте" },
    values: { source: "vk.com", medium: "social" },
  },
  {
    id: "telegram-post",
    group: "own",
    name: { en: "Telegram channel post", ru: "Пост в Telegram-канале" },
    values: { source: "telegram", medium: "social" },
  },
  {
    id: "youtube-description",
    group: "own",
    name: { en: "YouTube description", ru: "Описание видео на YouTube" },
    values: { source: "youtube", medium: "video", content: "description" },
  },
  {
    id: "whatsapp",
    group: "own",
    name: { en: "WhatsApp message", ru: "Сообщение в WhatsApp" },
    values: { source: "whatsapp", medium: "social" },
  },
  {
    id: "google-business-profile",
    group: "own",
    name: { en: "Google Business Profile (GMB)", ru: "Профиль компании в Google" },
    values: { source: "google", medium: "organic", campaign: "gbp_listing" },
  },
  {
    id: "yandex-maps",
    group: "own",
    name: { en: "Yandex Maps listing", ru: "Карточка в Яндекс Картах" },
    values: { source: "yandex_maps", medium: "referral", campaign: "kartochka" },
  },
  {
    id: "qr-print",
    group: "own",
    name: { en: "QR code or print", ru: "QR-код или печать" },
    values: { source: "flyer", medium: "referral", content: "qr" },
    note: {
      en: "GA4 has no channel for qr; referral is the nearest one it knows.",
      ru: "Метрика узнаёт QR-код по utm_medium=qr, но для GA4 это Unassigned: ставьте qr, если GA4 вам не нужен.",
    },
  },
  {
    id: "affiliate",
    group: "own",
    name: { en: "Affiliate or partner", ru: "Партнёрская ссылка" },
    values: { source: "partner_name", medium: "affiliate" },
  },
  {
    id: "guest-post",
    group: "own",
    name: { en: "Guest post or PR", ru: "Гостевая статья или PR" },
    values: { source: "site_name", medium: "referral" },
  },
  {
    id: "podcast",
    group: "own",
    name: { en: "Podcast", ru: "Подкаст" },
    values: { source: "show_name", medium: "audio" },
  },
  {
    id: "sms",
    group: "own",
    name: { en: "SMS", ru: "SMS-рассылка" },
    values: { source: "sms", medium: "sms" },
  },
  {
    id: "push",
    group: "own",
    name: { en: "Push notification", ru: "Push-уведомление" },
    values: { source: "app", medium: "push" },
  },
];

/** Presets offered on each language's page, most useful first. */
const ORDER: Record<"en" | "ru", readonly string[]> = {
  en: [
    "google-ads",
    "meta-ads",
    "microsoft-ads",
    "tiktok-ads",
    "linkedin-ads",
    "pinterest-ads",
    "reddit-ads",
    "newsletter",
    "email-signature",
    "instagram-bio",
    "facebook-post",
    "linkedin-post",
    "x-post",
    "youtube-description",
    "whatsapp",
    "google-business-profile",
    "qr-print",
    "affiliate",
    "guest-post",
    "podcast",
    "sms",
    "push",
  ],
  ru: [
    "yandex-direct",
    "vk-ads",
    "google-ads",
    "meta-ads",
    "tiktok-ads",
    "newsletter",
    "email-signature",
    "telegram-post",
    "vk-post",
    "instagram-bio",
    "youtube-description",
    "whatsapp",
    "yandex-maps",
    "google-business-profile",
    "qr-print",
    "affiliate",
    "guest-post",
    "podcast",
    "sms",
    "push",
  ],
};

export function utmPreset(id: string): UtmPreset | undefined {
  return UTM_PRESETS.find((p) => p.id === id);
}

export function utmPresetsFor(lang: "en" | "ru"): UtmPreset[] {
  return ORDER[lang].flatMap((id) => utmPreset(id) ?? []);
}

/** The ad platform behind a utm_source, as far as its placeholder syntax goes. */
interface PlatformSyntax {
  style: MacroStyle;
  /** Placeholders people type that the platform does not have → the one to use, or null. */
  missing?: Record<string, string | null>;
}

const GOOGLE_MISSING: Record<string, string | null> = {
  "{campaignname}": "{campaignid}",
  "{campaign_name}": "{campaignid}",
  "{campaign}": "{campaignid}",
  "{campaign_id}": "{campaignid}",
  "{adgroupname}": "{adgroupid}",
  "{adgroup_name}": "{adgroupid}",
  "{adgroup}": "{adgroupid}",
  "{adid}": "{creative}",
  "{ad_id}": "{creative}",
};

const SYNTAX: ReadonlyArray<[RegExp, PlatformSyntax]> = [
  [/^google(ads|_ads|-ads)?$/, { style: "single", missing: GOOGLE_MISSING }],
  [/^(bing|microsoft|microsoft_ads|msn)$/, { style: "single" }],
  [/^(facebook|fb|instagram|ig|meta)$/, { style: "double" }],
  [/^tiktok$/, { style: "underscore", missing: { __KEYWORD__: null } }],
  [/^linkedin$/, { style: "double" }],
  [/^reddit$/, { style: "double" }],
  [/^pinterest$/, { style: "single", missing: { "{keyword}": null } }],
  [/^yandex$/, { style: "single" }],
];

export type MacroProblem =
  /** The brackets are another platform's. */
  | { kind: "style"; macro: string; expected: MacroStyle }
  /** The platform has no such placeholder. */
  | { kind: "missing"; macro: string; use: string | null };

/** What is wrong with a placeholder given the platform named in utm_source; null when unknown. */
export function macroProblem(source: string, macro: string): MacroProblem | null {
  const s = source.trim().toLowerCase();
  const syntax = SYNTAX.find(([re]) => re.test(s))?.[1];
  if (!syntax) return null;
  if (macroStyle(macro) !== syntax.style) return { kind: "style", macro, expected: syntax.style };
  const key = syntax.style === "underscore" ? macro : macro.toLowerCase();
  const use = syntax.missing?.[key];
  return use === undefined ? null : { kind: "missing", macro, use };
}
