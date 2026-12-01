import { describe, expect, it } from "vitest";
import {
  BULK_MAX_ROWS,
  GA4_RULES,
  GA4_SOURCE_COUNT,
  UTM_PRESETS,
  type UtmCampaignUrlInput,
  buildBulk,
  buildUtmUrl,
  bulkCsv,
  campaignKit,
  checkTaggedLink,
  cleanUtmValue,
  collectParams,
  decodeForm,
  encodeForm,
  encodeUtmValue,
  findMacros,
  ga4Channel,
  ga4ChannelForMedium,
  lintUtmValues,
  listedSource,
  macroProblem,
  parseDelimited,
  sourceCategory,
  utmKeyFor,
  utmPresetsFor,
  utmQuery,
} from "./utm-campaign-url-builder.js";

const base: UtmCampaignUrlInput = {
  baseUrl: "https://example.com/landing",
  source: "",
  medium: "",
  campaign: "",
  term: "",
  content: "",
};
const build = (o: Partial<UtmCampaignUrlInput>) => buildUtmUrl({ ...base, ...o });

describe("buildUtmUrl", () => {
  it("returns the invalid empty result for empty or whitespace URL", () => {
    for (const baseUrl of ["", "   "]) {
      expect(build({ baseUrl, source: "x" })).toEqual({
        url: "",
        isValid: false,
        utmParamCount: 0,
        urlLength: 0,
        existingUtm: [],
      });
    }
  });

  it("builds a URL with all params in Google's order (id first)", () => {
    const r = build({
      id: "abc123",
      source: "google",
      medium: "cpc",
      campaign: "spring_sale",
      term: "running shoes",
      content: "logolink",
    });
    const expected =
      "https://example.com/landing?utm_id=abc123&utm_source=google&utm_medium=cpc" +
      "&utm_campaign=spring_sale&utm_term=running%20shoes&utm_content=logolink";
    expect(r.url).toBe(expected);
    expect(r.isValid).toBe(true);
    expect(r.utmParamCount).toBe(6);
    expect(r.urlLength).toBe(expected.length);
  });

  it("omits empty and whitespace-only fields and trims values", () => {
    const r = build({ source: "  newsletter  ", medium: "   ", campaign: "may" });
    expect(r.url).toBe("https://example.com/landing?utm_source=newsletter&utm_campaign=may");
    expect(r.utmParamCount).toBe(2);
  });

  it("returns the bare URL (still valid) when no params are given", () => {
    const r = build({});
    expect(r.url).toBe("https://example.com/landing");
    expect(r.isValid).toBe(true);
    expect(r.utmParamCount).toBe(0);
  });

  it("adds https:// when the scheme is missing", () => {
    expect(build({ baseUrl: "example.com", source: "fb" }).url).toBe(
      "https://example.com/?utm_source=fb",
    );
  });

  it("keeps an http:// scheme", () => {
    expect(build({ baseUrl: "http://example.com/a", source: "x" }).url).toBe(
      "http://example.com/a?utm_source=x",
    );
  });

  it("rejects non-http(s) schemes and hosts without a dot", () => {
    expect(build({ baseUrl: "ftp://example.com", source: "x" }).isValid).toBe(false);
    expect(build({ baseUrl: "mailto://example.com", source: "x" }).isValid).toBe(false);
    expect(build({ baseUrl: "intranet", source: "x" }).isValid).toBe(false);
    // Chrome percent-encodes such a host instead of refusing it.
    for (const bad of ["https://exa mple.com", "exa mple.com/a", "https://exa%20mple.com/"])
      expect(build({ baseUrl: bad, source: "x" }).isValid, bad).toBe(false);
    expect(build({ baseUrl: "https://example.com/a b", source: "x" }).isValid).toBe(true);
    expect(build({ baseUrl: "https://u%20s:p@example.com/", source: "x" }).isValid).toBe(true);
  });

  it("allows localhost", () => {
    expect(build({ baseUrl: "http://localhost:3000/x", source: "t" }).url).toBe(
      "http://localhost:3000/x?utm_source=t",
    );
  });

  it("keeps existing query params and puts the fragment after the query", () => {
    expect(build({ baseUrl: "https://example.com/p?ref=1#top", source: "x" }).url).toBe(
      "https://example.com/p?ref=1&utm_source=x#top",
    );
  });

  it("overwrites an existing utm param instead of duplicating it", () => {
    expect(build({ baseUrl: "https://example.com/?utm_source=old", source: "new" }).url).toBe(
      "https://example.com/?utm_source=new",
    );
  });

  it("percent-encodes Cyrillic, spaces, & and = in values", () => {
    // encodeURIComponent("весна") = %D0%B2%D0%B5%D1%81%D0%BD%D0%B0
    const r = build({ campaign: "весна 2026", content: "a&b=c" });
    expect(r.url).toBe(
      "https://example.com/landing?utm_campaign=%D0%B2%D0%B5%D1%81%D0%BD%D0%B0%202026&utm_content=a%26b%3Dc",
    );
    expect(r.url).not.toContain("+");
  });

  it("encodes a literal plus sign so it is not read back as a space", () => {
    const r = build({ source: "c++" });
    expect(new URL(r.url).searchParams.get("utm_source")).toBe("c++");
  });

  it("round-trips emoji values", () => {
    const r = build({ campaign: "🔥sale" });
    expect(new URL(r.url).searchParams.get("utm_campaign")).toBe("🔥sale");
  });

  it("treats a missing id as empty", () => {
    const r = buildUtmUrl({ ...base, source: "a" });
    expect(r.url).not.toContain("utm_id");
  });

  it("adds the three newer GA4 parameters after utm_content", () => {
    const r = build({
      source: "google",
      content: "hero",
      sourcePlatform: "Search Ads 360",
      creativeFormat: "native",
      marketingTactic: "remarketing",
    });
    expect(r.url).toBe(
      "https://example.com/landing?utm_source=google&utm_content=hero&utm_source_platform=Search%20Ads%20360&utm_creative_format=native&utm_marketing_tactic=remarketing",
    );
    expect(r.utmParamCount).toBe(5);
  });

  // Regression: the whole query was re-serialised (q=a+b → q=a%20b, flag → flag=).
  it("keeps the existing query string byte for byte", () => {
    expect(build({ baseUrl: "https://example.com/p?q=a+b&flag", source: "x" }).url).toBe(
      "https://example.com/p?q=a+b&flag&utm_source=x",
    );
    const signed = "https://bucket.s3.amazonaws.com/f.pdf?X-Amz-Signature=ab%2Fcd&X-Amz-Expires=60";
    expect(build({ baseUrl: signed, source: "x" }).url).toBe(`${signed}&utm_source=x`);
  });

  // Regression: stale utm_* from the pasted URL stayed in the link but not in the counter.
  it("takes old utm_* out of the pasted URL and reports them", () => {
    const r = build({
      baseUrl: "https://example.com/p?utm_source=old&a=1&UTM_Medium=old%20x",
      source: "new",
    });
    expect(r.url).toBe("https://example.com/p?a=1&utm_source=new");
    expect(r.utmParamCount).toBe(1);
    expect(r.existingUtm).toEqual([
      ["utm_source", "old"],
      ["utm_medium", "old x"],
    ]);
  });

  // Regression: utm_reader and other unknown utm_* keys were stripped, though only the nine
  // parameters the form owns can be moved into it.
  it("keeps unknown utm_* keys byte for byte and strips only the nine known ones", () => {
    const r = build({
      baseUrl: "https://example.com/p?utm_reader=feedly&UTM_Brand=A%2Bb&utm_campaign=old&x=1",
      source: "new",
    });
    expect(r.url).toBe(
      "https://example.com/p?utm_reader=feedly&UTM_Brand=A%2Bb&x=1&utm_source=new",
    );
    expect(r.existingUtm).toEqual([["utm_campaign", "old"]]);
  });

  // Regression: mailto:a@b.com became https://b.com/ (the "mailto:a" part read as a login).
  it("rejects mailto:, tel: and other schemes without //, but not host:port", () => {
    for (const baseUrl of [
      "mailto:a@b.com",
      "tel:+123456",
      "javascript:alert(1)",
      "data:text/html,x",
    ]) {
      expect(build({ baseUrl, source: "x" }).isValid, baseUrl).toBe(false);
    }
    expect(build({ baseUrl: "example.com:8080/a", source: "x" }).url).toBe(
      "https://example.com:8080/a?utm_source=x",
    );
  });

  it("keeps a user:password@ part instead of dropping it", () => {
    expect(build({ baseUrl: "https://user:pw@example.com/a", source: "x" }).url).toBe(
      "https://user:pw@example.com/a?utm_source=x",
    );
  });

  it("does not leave a double ? after a bare trailing ?", () => {
    expect(build({ baseUrl: "https://example.com/a?", source: "x" }).url).toBe(
      "https://example.com/a?utm_source=x",
    );
  });
});

describe("ga4ChannelForMedium", () => {
  it("maps the documented mediums to GA4 channels", () => {
    const ch = (m: string) => {
      const v = ga4ChannelForMedium(m);
      return v.kind === "channel" ? v.channel : v.kind;
    };
    expect(ch("cpc")).toBe("paid");
    expect(ch("paid_social")).toBe("paid");
    expect(ch("Social")).toBe("Organic Social");
    expect(ch("email")).toBe("Email");
    expect(ch("cpm")).toBe("Display");
    expect(ch("banner")).toBe("Display");
    expect(ch("affiliate")).toBe("Affiliates");
    expect(ch("referral")).toBe("Referral");
    expect(ch("organic")).toBe("Organic Search");
    expect(ch("audio")).toBe("Audio");
    expect(ch("sms")).toBe("SMS");
    expect(ch("push")).toBe("Mobile Push Notifications");
    expect(ch("retargeting")).toBe("paid");
    expect(ch("paid_video")).toBe("paid");
    expect(ch("  ")).toBe("empty");
  });

  it("flags plausible values GA4 cannot classify", () => {
    for (const m of ["qr", "qrcode", "newsletter", "affiliates", "telegram", "banner_ad", "blog"]) {
      expect(ga4ChannelForMedium(m).kind, m).toBe("unassigned");
    }
  });
});

// Regression: the hint judged utm_medium alone, so vk + cpc read as Paid Search.
describe("ga4Channel", () => {
  const ch = (source: string, medium: string) => {
    const v = ga4Channel(source, medium);
    return v.kind === "channel" ? v.channel : v.kind;
  };

  it("needs a search source for Paid Search and a social source for Paid Social", () => {
    expect(ch("google", "cpc")).toBe("Paid Search");
    expect(ch("Yandex", "cpc")).toBe("Paid Search");
    expect(ch("bing", "paid_search")).toBe("Paid Search");
    expect(ch("go.mail.ru", "cpc")).toBe("Paid Search");
    expect(ch("vk.com", "cpc")).toBe("Paid Social");
    expect(ch("odnoklassniki.ru", "cpc")).toBe("Paid Social");
    expect(ch("facebook", "paid_social")).toBe("Paid Social");
    expect(ch("m.facebook.com", "cpc")).toBe("Paid Social");
    expect(ch("t.me", "cpc")).toBe("Paid Social");
    expect(ch("Twitter", "cpc")).toBe("Paid Social");
    expect(ch("youtube", "cpc")).toBe("Paid Video");
    expect(ch("amazon", "cpc")).toBe("Paid Shopping");
    // A search engine with a social medium is not Paid Social.
    expect(ch("google", "paid_social")).toBe("Paid Search");
  });

  it("leaves a paid medium undecided until the source is known", () => {
    expect(ch("", "cpc")).toBe("paid");
    expect(ch("{source}", "cpc")).toBe("paid");
    expect(ch("{{site_source_name}}", "paid_social")).toBe("paid");
    expect(ch("__PLACEMENT__", "cpc")).toBe("paid");
  });

  // Regression: the hand-written list had vk, ok, telegram, x, threads…, Google's does not.
  it("gives Paid Other to every source that is not on Google's list", () => {
    for (const s of ["vk", "vkontakte", "ok", "ok.ru", "telegram", "x", "x.com", "threads"])
      expect(ch(s, "cpc"), s).toBe("Paid Other");
    for (const s of ["discord", "rutube", "google.com", "www.facebook.com", "dzen", "newsletter"])
      expect(ch(s, "paid_social"), s).toBe("Paid Other");
  });

  it("puts display mediums in Display unless a search source makes cpm Paid Search", () => {
    expect(ch("adsense", "display")).toBe("Display");
    expect(ch("", "cpm")).toBe("Display");
    expect(ch("google", "cpm")).toBe("Paid Search");
  });

  it("uses the source for the organic channels", () => {
    expect(ch("instagram", "social")).toBe("Organic Social");
    expect(ch("vk.com", "post")).toBe("Organic Social");
    expect(ch("vk", "post")).toBe("unassigned");
    expect(ch("youtube", "video")).toBe("Organic Video");
    expect(ch("youtube", "social")).toBe("Organic Social");
    expect(ch("google", "organic")).toBe("Organic Search");
    expect(ch("google", "newsletter")).toBe("Organic Search");
    expect(ch("email", "newsletter")).toBe("Email");
    expect(ch("newsletter", "email")).toBe("Email");
    expect(ch("sms", "text")).toBe("SMS");
    expect(ch("firebase", "x")).toBe("Mobile Push Notifications");
    expect(ch("flyer", "qr")).toBe("unassigned");
    expect(ch("google", "")).toBe("empty");
  });

  it("does not read a source that merely contains a known name as that site", () => {
    expect(ch("okko", "social")).toBe("Organic Social");
    expect(ch("okko", "cpc")).toBe("Paid Other");
    expect(ch("googlexcom", "cpc")).toBe("Paid Other");
  });

  it("holds Google's list whole: 819 entries, each in one category", () => {
    expect(GA4_SOURCE_COUNT).toBe(819);
    expect(sourceCategory("Google Shopping")).toBe("shopping");
    expect(sourceCategory("IGShopping")).toBe("shopping");
    expect(sourceCategory("360.cn")).toBe("search");
    expect(sourceCategory("zen.yandex.ru")).toBe("search");
    expect(sourceCategory("youtube.com")).toBe("video");
    expect(sourceCategory("zooppa.com")).toBe("social");
    expect(sourceCategory("constructor")).toBeNull();
    expect(sourceCategory("")).toBeNull();
  });

  it("names the listed spelling of a site, and only one that is on the list", () => {
    expect(listedSource("VK")).toBe("vk.com");
    expect(listedSource("ok")).toBe("odnoklassniki.ru");
    expect(listedSource("telegram")).toBe("t.me");
    expect(listedSource("x")).toBe("twitter");
    expect(listedSource("vk.com")).toBeNull();
    expect(listedSource("my_site")).toBeNull();
    for (const s of ["vk", "ok", "tg", "x", "meta", "insta", "youtu.be", "google.com", "ya.ru"])
      expect(sourceCategory(listedSource(s) ?? ""), s).not.toBeNull();
  });
});

// Regression: braces were percent-encoded, so a platform had nothing to replace.
describe("placeholders", () => {
  it("keeps every platform's placeholders literal in the link and in the suffix", () => {
    const r = build({
      source: "facebook",
      medium: "paid_social",
      campaign: "{{campaign.name}}",
      term: "{keyword}",
      content: "__CID_NAME__",
    });
    expect(r.url).toBe(
      "https://example.com/landing?utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_term={keyword}&utm_content=__CID_NAME__",
    );
  });

  it("encodes the text around a placeholder", () => {
    expect(encodeUtmValue("a b {keyword}&c")).toBe("a%20b%20{keyword}%26c");
    expect(encodeUtmValue("{ifmobile:m}{ifnotmobile:d}")).toBe("{ifmobile:m}{ifnotmobile:d}");
  });

  it("does not take ordinary braces or underscores for a placeholder", () => {
    expect(encodeUtmValue("{a b}")).toBe("%7Ba%20b%7D");
    expect(encodeUtmValue("{}")).toBe("%7B%7D");
    expect(findMacros("spring__sale__2026")).toEqual([]);
    expect(findMacros("{a}x{{b.c}}__AID__")).toEqual(["{a}", "{{b.c}}", "__AID__"]);
  });

  it("keeps the case of a placeholder when lowercasing", () => {
    expect(cleanUtmValue("Sale {{CAMPAIGN_NAME}} Big", { lowercase: true, spaces: "_" })).toBe(
      "sale_{{CAMPAIGN_NAME}}_big",
    );
  });

  it("survives half of an emoji", () => {
    expect(() => encodeUtmValue("\ud83d")).not.toThrow();
  });

  it("accepts {lpurl} as the base of a tracking template", () => {
    expect(build({ baseUrl: "{lpurl}", source: "google", term: "{keyword}" }).url).toBe(
      "{lpurl}?utm_source=google&utm_term={keyword}",
    );
    expect(build({ baseUrl: "{lpurl}?a=1&utm_source=x", source: "google" }).url).toBe(
      "{lpurl}?a=1&utm_source=google",
    );
    expect(build({ baseUrl: "{unescapedlpurl}", source: "g" }).isValid).toBe(true);
    expect(build({ baseUrl: "{keyword}", source: "g" }).isValid).toBe(false);
  });

  it("gives the parameters alone without a URL", () => {
    expect(utmQuery({ source: "a b", campaign: "x" })).toBe("utm_source=a%20b&utm_campaign=x");
    expect(utmQuery({})).toBe("");
  });
});

describe("options", () => {
  it("lowercases and replaces spaces only when asked", () => {
    const input = { ...base, source: "Face Book" };
    expect(buildUtmUrl(input).url).toContain("utm_source=Face%20Book");
    expect(buildUtmUrl(input, { lowercase: true, spaces: "-" }).url).toContain(
      "utm_source=face-book",
    );
  });
});

describe("GA4 rules", () => {
  const ch = (s: string, m: string, c = "") => {
    const v = ga4Channel(s, m, c);
    return v.kind === "channel" ? v.channel : v.kind;
  };

  it("has Google's 19 rules in order", () => {
    expect(GA4_RULES.map((r) => r.channel)).toEqual([
      "Direct",
      "Cross-network",
      "Paid Shopping",
      "Paid Search",
      "Paid Social",
      "Paid Video",
      "Display",
      "Paid Other",
      "Organic Shopping",
      "Organic Social",
      "Organic Video",
      "Organic Search",
      "AI Assistant",
      "Referral",
      "Email",
      "Affiliates",
      "Audio",
      "SMS",
      "Mobile Push Notifications",
    ]);
  });

  // Regression: utm_campaign was ignored, though two rules read it before the medium.
  it("lets the campaign name move a visit to Shopping or Cross-network", () => {
    expect(ch("newsletter", "email", "shopping_guide")).toBe("Organic Shopping");
    expect(ch("newsletter", "email", "Shop_Opening")).toBe("Organic Shopping");
    expect(ch("newsletter", "email", "eshop")).toBe("Organic Shopping");
    expect(ch("google", "cpc", "shop")).toBe("Paid Shopping");
    expect(ch("newsletter", "email", "cross-network_x")).toBe("Cross-network");
  });

  it("does not see a shop inside another word", () => {
    for (const c of ["workshop", "barbershop", "bishop", "photoshop"])
      expect(ch("newsletter", "email", c), c).toBe("Email");
  });

  it("knows the AI Assistant and Direct rules", () => {
    expect(ch("chatgpt.com", "ai-assistant")).toBe("AI Assistant");
    expect(ch("(direct)", "(none)")).toBe("Direct");
  });

  it("says which tag decided", () => {
    expect(ga4Channel("newsletter", "email")).toMatchObject({ by: "medium" });
    expect(ga4Channel("facebook", "post")).toMatchObject({ by: "source" });
    expect(ga4Channel("google", "cpc")).toMatchObject({ by: "source+medium" });
    expect(ga4Channel("x_site", "email", "shop")).toMatchObject({ by: "campaign" });
  });
});

describe("presets", () => {
  it("offers only existing presets, each once, with a source and a medium", () => {
    for (const lang of ["en", "ru"] as const) {
      const ids = utmPresetsFor(lang).map((p) => p.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.length).toBeGreaterThanOrEqual(20);
    }
    for (const p of UTM_PRESETS) {
      expect(p.values.source, p.id).toBeTruthy();
      expect(p.values.medium, p.id).toBeTruthy();
      expect(["channel", "paid"], p.id).toContain(
        ga4Channel(p.values.source ?? "", p.values.medium ?? "").kind,
      );
    }
  });

  it("is free of errors by its own checks", () => {
    for (const p of UTM_PRESETS) {
      const codes = lintUtmValues(collectParams(p.values))
        .map((i) => i.code)
        .filter((c) => c !== "missing-campaign" && c !== "sample");
      expect(codes, p.id).toEqual([]);
    }
  });

  it("finds placeholders written for another platform", () => {
    expect(macroProblem("google", "{{campaign.name}}")).toMatchObject({
      kind: "style",
      expected: "single",
    });
    expect(macroProblem("facebook", "{campaignid}")).toMatchObject({ kind: "style" });
    expect(macroProblem("google", "{campaignname}")).toMatchObject({
      kind: "missing",
      use: "{campaignid}",
    });
    expect(macroProblem("pinterest", "{keyword}")).toMatchObject({ kind: "missing", use: null });
    expect(macroProblem("google", "{keyword}")).toBeNull();
    expect(macroProblem("my_site", "{{x}}")).toBeNull();
  });
});

describe("lintUtmValues", () => {
  const codes = (o: Record<string, string>, len = 0) =>
    lintUtmValues(
      Object.entries(o).map(([k, v]): [string, string] => [`utm_${k}`, v]),
      len,
    ).map((i) => i.code);
  const ok = { source: "newsletter", medium: "email", campaign: "may" };

  it("is silent for nothing and for a good set", () => {
    expect(lintUtmValues([])).toEqual([]);
    expect(codes(ok)).toEqual([]);
  });

  it("names the missing tags", () => {
    expect(codes({ campaign: "may" })).toEqual(["missing-source", "missing-medium"]);
    expect(codes({ source: "a", medium: "email" })).toEqual(["missing-campaign"]);
  });

  it("suggests the medium GA4 knows", () => {
    const fix = (medium: string) =>
      lintUtmValues([
        ["utm_source", "flyer"],
        ["utm_medium", medium],
        ["utm_campaign", "x"],
      ]).find((i) => i.code === "unassigned")?.to;
    expect(fix("qr")).toBe("referral");
    expect(fix("newsletter")).toBe("email");
    expect(fix("affiliates")).toBe("affiliate");
    expect(fix("Telegram")).toBe("social");
    expect(fix("zzz")).toBeUndefined();
    expect(fix("constructor")).toBeUndefined();
    expect(fix("{medium}")).toBeUndefined();
  });

  it("every suggested medium has a GA4 channel", () => {
    for (const m of [
      "qr",
      "newsletter",
      "affiliates",
      "facebook",
      "native",
      "podcast",
      "text",
      "sem",
    ]) {
      const to = lintUtmValues([
        ["utm_source", "s"],
        ["utm_medium", m],
      ]).find((i) => i.code === "unassigned")?.to;
      expect(to, m).toBeTruthy();
      expect(ga4ChannelForMedium(to ?? "").kind, m).not.toBe("unassigned");
    }
  });

  it("spots swapped source and medium", () => {
    const i = lintUtmValues([
      ["utm_source", "cpc"],
      ["utm_medium", "google"],
    ]).find((x) => x.code === "swapped");
    expect(i?.fix).toEqual({ utm_source: "google", utm_medium: "cpc" });
    expect(codes({ ...ok, source: "email", medium: "email" })).toEqual([]);
  });

  it("does not call a swap what only Google's list would", () => {
    // "social" and "line" are entries of Google's list of social sites.
    expect(codes({ ...ok, source: "email", medium: "social" })).toEqual([]);
    expect(codes({ ...ok, source: "social", medium: "facebook" })).toContain("swapped");
  });

  it("offers the spelling on Google's list when a paid link would be Paid Other", () => {
    const issue = (source: string, medium: string) =>
      lintUtmValues([
        ["utm_source", source],
        ["utm_medium", medium],
        ["utm_campaign", "x"],
      ]).find((i) => i.code === "source-list");
    expect(issue("vk", "cpc")).toMatchObject({ to: "vk.com", fix: { utm_source: "vk.com" } });
    expect(issue("telegram", "cpc")).toMatchObject({ to: "t.me" });
    expect(issue("telegram", "cpc")?.fix).toBeUndefined();
    expect(issue("vk.com", "cpc")).toBeUndefined();
    expect(issue("vk", "social")).toBeUndefined();
    expect(issue("dzen", "cpc")).toBeUndefined();
  });

  it("warns about a campaign name that changes the channel", () => {
    const i = lintUtmValues([
      ["utm_source", "newsletter"],
      ["utm_medium", "email"],
      ["utm_campaign", "shopping_guide"],
    ]);
    expect(i).toMatchObject([{ code: "campaign-channel", value: "Organic Shopping", to: "Email" }]);
  });

  it("finds an email address, a sample value and an address as a source", () => {
    expect(codes({ ...ok, content: "anna@example.com" })).toEqual(["email"]);
    expect(codes({ ...ok, source: "partner_name", medium: "affiliate" })).toEqual(["sample"]);
    const i = lintUtmValues([
      ["utm_source", "https://www.blog.example.com/post"],
      ["utm_medium", "referral"],
      ["utm_campaign", "x"],
    ]);
    expect(i).toMatchObject([{ code: "source-url", to: "blog.example.com" }]);
  });

  it("flags capitals and spaces, except where they are normal", () => {
    expect(codes({ ...ok, campaign: "Spring Sale" })).toEqual(["uppercase", "spaces"]);
    expect(codes({ ...ok, id: "ABC", term: "running shoes" })).toEqual([]);
    expect(codes({ ...ok, source_platform: "Search Ads 360" })).toEqual([]);
    expect(codes({ ...ok, campaign: "{{CAMPAIGN_NAME}}" })).toEqual([]);
  });

  it("offers Latin letters for Cyrillic and keeps placeholders", () => {
    const fix = (v: string) =>
      lintUtmValues([
        ["utm_source", "s"],
        ["utm_medium", "email"],
        ["utm_campaign", v],
      ]).find((i) => i.code === "non-ascii")?.to;
    expect(fix("весенняя распродажа")).toBe("vesennyaya_rasprodazha");
    expect(fix("акция_{keyword}")).toBe("aktsiya_{keyword}");
    expect(fix("東京")).toBeUndefined();
  });

  it("warns above 1,000 characters", () => {
    expect(codes(ok, 1000)).toEqual([]);
    expect(codes(ok, 1001)).toEqual(["long"]);
  });

  it("reaches a clean set when fixes are applied one after another", () => {
    let params: Array<[string, string]> = [
      ["utm_source", "CPC"],
      ["utm_medium", "Google"],
      ["utm_campaign", "Весна 2026"],
    ];
    for (let i = 0; i < 20; i++) {
      const fix = lintUtmValues(params).find((x) => x.fix)?.fix;
      if (!fix) break;
      params = params.map(([k, v]) => [k, fix[k] ?? v]);
    }
    expect(lintUtmValues(params)).toEqual([]);
    expect(params).toEqual([
      ["utm_source", "google"],
      ["utm_medium", "cpc"],
      ["utm_campaign", "vesna_2026"],
    ]);
  });
});

describe("checkTaggedLink", () => {
  const good = "https://example.com/?utm_source=newsletter&utm_medium=email&utm_campaign=may";
  const codes = (u: string) => checkTaggedLink(u).issues.map((i) => i.code);

  it("passes a good link unchanged", () => {
    const c = checkTaggedLink(good);
    expect(c.issues).toEqual([]);
    expect(c.fixedUrl).toBe(good);
    expect(c.cleanUrl).toBe("https://example.com/");
    expect(c.verdict).toMatchObject({ channel: "Email" });
  });

  it.each([
    ["second-question", "https://example.com/a?utm_source=x?utm_medium=email&utm_campaign=c"],
    ["no-question", "https://example.com/a&utm_source=x&utm_medium=email&utm_campaign=c"],
    ["fragment", "https://example.com/a#?utm_source=x&utm_medium=email&utm_campaign=c"],
    ["fragment", "https://example.com/a#utm_source=x&utm_medium=email&utm_campaign=c"],
    ["html-amp", "https://example.com/a?utm_source=x&amp;utm_medium=email&amp;utm_campaign=c"],
    ["typo", "https://example.com/a?utm_sourse=x&utm_medium=email&utm_campaign=c"],
    ["typo", "https://example.com/a?utm-source=x&utm_meduim=email&utm_campain=c"],
    ["key-case", "https://example.com/a?UTM_Source=x&utm_medium=email&utm_campaign=c"],
    ["whitespace", "https://example.com/a?utm_source=x&utm_me\r\n  dium=email&utm_campaign=c"],
    ["double-encoded", "https://example.com/a?utm_source=%2578&utm_medium=email&utm_campaign=c"],
  ])("repairs %s: %s", (code, url) => {
    const c = checkTaggedLink(url);
    expect(c.issues.map((i) => i.code)).toContain(code);
    expect(c.fixedUrl).toBe("https://example.com/a?utm_source=x&utm_medium=email&utm_campaign=c");
    expect(checkTaggedLink(c.fixedUrl).issues).toEqual([]);
  });

  it("keeps a single-page route and an anchor after moving the tags", () => {
    expect(checkTaggedLink("https://example.com/#/shop?utm_source=x").fixedUrl).toBe(
      "https://example.com/?utm_source=x#/shop",
    );
    expect(checkTaggedLink("https://example.com/?a=1#top").fixedUrl).toBe(
      "https://example.com/?a=1#top",
    );
  });

  it("decodes an encoded placeholder", () => {
    const c = checkTaggedLink(
      "https://example.com/?utm_source=facebook&utm_campaign=%7B%7Bcampaign.name%7D%7D",
    );
    expect(c.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["macro-encoded", "macro-left"]),
    );
    expect(c.fixedUrl).toContain("utm_campaign={{campaign.name}}");
  });

  it("reports duplicates and empty values, keeping the last one", () => {
    const c = checkTaggedLink("https://example.com/?utm_source=a&utm_source=b&utm_term=");
    expect(codes("https://example.com/?utm_source=a&utm_source=b&utm_term=")).toEqual(
      expect.arrayContaining(["duplicate", "empty"]),
    );
    expect(c.fixedUrl).toBe("https://example.com/?utm_source=b");
  });

  // Regression: a good link with gclid came back "repaired" with its parameters reordered.
  it("has nothing to repair in a good link and keeps the order of its parameters", () => {
    const url =
      "https://example.com/?gclid=abc&utm_source=google&utm_medium=cpc&x=1&utm_campaign=sale&fbclid=z";
    expect(checkTaggedLink(url)).toMatchObject({ issues: [], repaired: false, fixedUrl: url });
    expect(checkTaggedLink(`${url}&utm_term=a+b`)).toMatchObject({ issues: [], repaired: false });
    const bad = checkTaggedLink(url.replace("sale", "Sale"));
    expect(bad).toMatchObject({ repaired: true, fixedUrl: url });
    expect(checkTaggedLink("https://example.com/?a=1&utm_sourse=x&b=2").fixedUrl).toBe(
      "https://example.com/?a=1&utm_source=x&b=2",
    );
    expect(checkTaggedLink("https://bit.ly/a?utm_source=x&utm_medium=email").repaired).toBe(false);
  });

  it("leaves foreign parameters byte for byte", () => {
    const c = checkTaggedLink("https://example.com/?q=a+b&flag&utm_reader=1&utm_source=x");
    expect(c.fixedUrl).toBe("https://example.com/?q=a+b&flag&utm_reader=1&utm_source=x");
    expect(c.issues.map((i) => i.code)).toContain("unknown");
  });

  it("does not mistake other keys for a typo", () => {
    for (const key of ["utility", "utm_cid", "utm_ad", "utm_name", "utm_reader", "um", "user"])
      expect(utmKeyFor(key), key).toBeNull();
    expect(utmKeyFor("utm_compaign")).toBe("utm_campaign");
    expect(utmKeyFor("umt_source")).toBe("utm_source");
    expect(utmKeyFor("utm source")).toBe("utm_source");
    expect(utmKeyFor("utmcontent")).toBe("utm_content");
  });

  it("warns about a link shortener", () => {
    expect(codes("https://bit.ly/abc?utm_source=x&utm_medium=email&utm_campaign=c")).toEqual([
      "shortener",
    ]);
  });

  it("rejects what is not a link, and gives nothing for an empty box", () => {
    for (const bad of ["not a url", "mailto:a@b.com", "javascript:alert(1)", "utm_source=x"])
      expect(checkTaggedLink(bad), bad).toMatchObject({
        isLink: false,
        issues: [{ code: "not-a-link" }],
      });
    expect(checkTaggedLink("  ").issues).toEqual([]);
    expect(checkTaggedLink(`https://example.com/?${"a".repeat(30000)}`).isLink).toBe(false);
  });

  it("strips the quotes a link was copied with, and checks a template", () => {
    expect(checkTaggedLink(`"${good}"`).fixedUrl).toBe(good);
    expect(checkTaggedLink("{lpurl}?utm_source=google&utm_medium=cpc").isLink).toBe(true);
  });

  it("only says there are no tags for a plain link", () => {
    const c = checkTaggedLink("https://example.com/");
    expect(c.params).toEqual([]);
    expect(c.isLink).toBe(true);
  });
});

describe("buildBulk", () => {
  const form = { source: "newsletter", medium: "email", campaign: "may" };

  it("tags a plain list with the form's values", () => {
    const r = buildBulk("https://a.com/x\n\n b.com/y \r\nnot a url", form);
    expect(r.rows.map((x) => x.url)).toEqual([
      "https://a.com/x?utm_source=newsletter&utm_medium=email&utm_campaign=may",
      "https://b.com/y?utm_source=newsletter&utm_medium=email&utm_campaign=may",
      "",
    ]);
    expect(r.valid).toBe(2);
  });

  it("keeps commas and semicolons inside addresses of a plain list", () => {
    const r = buildBulk("https://a.com/x,y.html\nhttps://b.com/z;v=1", form);
    expect(r.rows.map((x) => x.input)).toEqual(["https://a.com/x,y.html", "https://b.com/z;v=1"]);
  });

  // Regression: such a row became one broken address and was counted as ready.
  it("reads a comma or semicolon row between plain addresses", () => {
    const r = buildBulk(
      [
        "https://example.com/a",
        "https://example.com/c,newsletter,email,spring_sale,term one,content,id7",
        "https://example.com/d;vk.com;social;Весна",
        "https://example.com/e;facebook",
        "https://example.com/f,my_site,my_medium,some words",
      ].join("\n"),
      {},
    );
    expect(r.rows.map((x) => x.input)).toEqual(
      ["a", "c", "d", "e", "f"].map((p) => `https://example.com/${p}`),
    );
    expect(r.rows[1].params).toEqual([
      ["utm_id", "id7"],
      ["utm_source", "newsletter"],
      ["utm_medium", "email"],
      ["utm_campaign", "spring_sale"],
      ["utm_term", "term one"],
      ["utm_content", "content"],
    ]);
    expect(r.rows[2].params).toContainEqual(["utm_campaign", "Весна"]);
    expect(r.rows[3].params).toEqual([["utm_source", "facebook"]]);
  });

  it("reads such a row between rows of a spreadsheet", () => {
    const r = buildBulk("a.com\tvk.com\tsocial\tvesna\nb.com;facebook;social;leto", {});
    expect(r.rows[1].url).toBe(
      "https://b.com/?utm_source=facebook&utm_medium=social&utm_campaign=leto",
    );
  });

  it("leaves commas in an address alone, and says so when they may be columns", () => {
    const urls = [
      "https://example.com/?ids=1,2,3",
      "https://example.com/?a=1&tags=ai,google,news",
      "https://example.com/p;jsessionid=1;v=2",
      "https://example.com/news/2026,11,25.html",
      "https://example.com/g,a_b,c_d",
    ];
    const r = buildBulk(urls.join("\n"), form);
    expect(r.rows.map((x) => x.input)).toEqual(urls);
    expect(r.rows.map((x) => x.issues.some((i) => i.code === "separators"))).toEqual([
      false,
      false,
      true,
      true,
      true,
    ]);
    const map = "https://example.com/maps/@55.7,37.6,15z";
    expect(buildBulk(map, form).rows[0].input).toBe(map);
    const same = ["https://example.com/?ids=1,2,3", "https://example.com/?ids=4,5,6"];
    expect(buildBulk(same.join("\n"), form).rows.map((x) => x.input)).toEqual(same);
  });

  it("reads columns by heading in any order, with quotes", () => {
    const r = buildBulk(
      'Campaign name,Website URL,utm_medium\n"may, ""big""",https://a.com/,social\n,https://b.com/,',
      form,
    );
    expect(r.hasHeading).toBe(true);
    expect(r.rows[0].params).toEqual([
      ["utm_source", "newsletter"],
      ["utm_medium", "social"],
      ["utm_campaign", 'may, "big"'],
    ]);
    expect(r.rows[1].params).toContainEqual(["utm_medium", "email"]);
  });

  it("reads tab, semicolon and Russian headings, and the default order", () => {
    expect(buildBulk("a.com\tvk\tsocial\tvesna", {}).rows[0].url).toBe(
      "https://a.com/?utm_source=vk&utm_medium=social&utm_campaign=vesna",
    );
    expect(buildBulk("a.com;vk;social", {}).rows[0].params).toHaveLength(2);
    expect(buildBulk("Адрес;Источник\na.com;vk", {}).rows[0].params).toEqual([
      ["utm_source", "vk"],
    ]);
  });

  it("prefers a cell, then the form, then the tag already in the address", () => {
    const text = "url\tsource\nhttps://a.com/?utm_source=old&utm_term=kept\tcell";
    expect(buildBulk(text, form).rows[0].params).toEqual([
      ["utm_source", "cell"],
      ["utm_medium", "email"],
      ["utm_campaign", "may"],
      ["utm_term", "kept"],
    ]);
  });

  it("finds spellings that differ only in case or separators, and merges them", () => {
    const text =
      "a.com\tn\temail\tSpring_Sale\nb.com\tn\temail\tspring-sale\nc.com\tn\temail\tspring-sale";
    const r = buildBulk(text, {});
    expect(r.spellings).toEqual([
      {
        param: "utm_campaign",
        variants: [
          { value: "spring-sale", count: 2 },
          { value: "Spring_Sale", count: 1 },
        ],
      },
    ]);
    const merged = buildBulk(text, {}, { unify: true });
    expect(merged.spellings).toEqual([]);
    expect(merged.rows.every((x) => x.url.endsWith("utm_campaign=spring-sale"))).toBe(true);
  });

  it("counts repeats and drops rows over the limit", () => {
    expect(buildBulk("a.com\na.com\na.com", form).duplicates).toBe(2);
    const r = buildBulk(
      Array.from({ length: BULK_MAX_ROWS + 3 }, (_, i) => `a.com/${i}`).join("\n"),
      form,
    );
    expect(r.rows).toHaveLength(BULK_MAX_ROWS);
    expect(r.dropped).toBe(3);
  });

  it("writes CSV that a spreadsheet reads back, without live formulas", () => {
    const r = buildBulk('url\tsource\tmedium\tcampaign\na.com\t=1+1\temail\t"x, ""y"""', {});
    const rows = parseDelimited(bulkCsv(r), ",");
    expect(rows[0]).toEqual([
      "url",
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "tagged_url",
      "ga4_channel",
      "issues",
    ]);
    expect(rows[1][1]).toBe("'=1+1");
    expect(rows[1][3]).toBe('x, "y"');
    expect(rows[1][5]).toBe("Email");
  });

  it("makes one row per placement", () => {
    const kit = campaignKit("https://a.com/", "may", ["newsletter", "qr-print", "nope"]);
    const r = buildBulk(kit, {});
    expect(r.rows.map((x) => x.url)).toEqual([
      "https://a.com/?utm_source=newsletter&utm_medium=email&utm_campaign=may",
      "https://a.com/?utm_source=flyer&utm_medium=referral&utm_campaign=may&utm_content=qr",
    ]);
  });
});

describe("form link", () => {
  it("round-trips every field and option", () => {
    const input = {
      baseUrl: "https://a.com/?x=1&y=ж#z",
      id: "1",
      source: "a b",
      medium: "cpc",
      campaign: "{{campaign.name}}",
      term: "+&=",
      content: "c",
      sourcePlatform: "p",
      creativeFormat: "f",
      marketingTactic: "t",
    };
    const hash = encodeForm(input, { lowercase: true, spaces: "-" });
    expect(decodeForm(hash)).toEqual({ input, options: { lowercase: true, spaces: "-" } });
  });

  it("is empty for an empty form and ignores other fragments", () => {
    expect(encodeForm({ source: "  " })).toBe("");
    expect(decodeForm("#utm-parameters")).toBeNull();
    expect(decodeForm("")).toBeNull();
    expect(decodeForm("#utm?spaces=evil&source=%00a")?.options.spaces).toBe("keep");
  });
});
