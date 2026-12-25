import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MAIL_PROVIDERS,
  classifyTxt,
  dmarcName,
  formatTtl,
  isNullMx,
  mailProviderOf,
  mxHost,
  normalizeDnsInput,
  parseDkim,
  parseDmarc,
  parseSpf,
  recordCount,
  txtProblems,
} from "./dns-lookup.js";

describe("normalizeDnsInput", () => {
  it("accepts plain and underscore names", () => {
    expect(normalizeDnsInput("example.com")).toEqual({ ok: true, name: "example.com", ip: false });
    expect(normalizeDnsInput("_dmarc.google.com")).toEqual({
      ok: true,
      name: "_dmarc.google.com",
      ip: false,
    });
    expect(normalizeDnsInput("selector1._domainkey.example.com").ok).toBe(true);
    expect(normalizeDnsInput("_sip._tcp.example.com").ok).toBe(true);
  });

  it("lowercases and drops a trailing dot and spaces", () => {
    expect(normalizeDnsInput("  Example.COM.  ")).toEqual({
      ok: true,
      name: "example.com",
      ip: false,
    });
  });

  it("sends Unicode names as punycode", () => {
    expect(normalizeDnsInput("яндекс.рф")).toEqual({
      ok: true,
      name: "xn--d1acpjx3f.xn--p1ai",
      ip: false,
    });
    expect(normalizeDnsInput("xn--d1acpjx3f.xn--p1ai").ok).toBe(true);
  });

  it("cuts a pasted URL, e-mail or host:port down to the host", () => {
    expect(normalizeDnsInput("https://github.com/belun-app")).toEqual({
      ok: true,
      name: "github.com",
      ip: false,
    });
    expect(normalizeDnsInput("http://user:pw@www.example.org:8080/a?b#c")).toMatchObject({
      name: "www.example.org",
    });
    expect(normalizeDnsInput("github.com/belun-app")).toMatchObject({ name: "github.com" });
    expect(normalizeDnsInput("hello@belun.app")).toMatchObject({ name: "belun.app" });
    expect(normalizeDnsInput("mailto:hello@belun.app")).toMatchObject({ name: "belun.app" });
    expect(normalizeDnsInput("example.com:443")).toMatchObject({ name: "example.com" });
  });

  it("marks IP addresses for a reverse lookup", () => {
    expect(normalizeDnsInput("8.8.8.8")).toEqual({ ok: true, name: "8.8.8.8", ip: true });
    expect(normalizeDnsInput("2001:4860:4860::8888")).toEqual({
      ok: true,
      name: "2001:4860:4860::8888",
      ip: true,
    });
    expect(normalizeDnsInput("[2001:db8::1]")).toMatchObject({ name: "2001:db8::1", ip: true });
    expect(normalizeDnsInput("https://[2001:db8::1]:8443/")).toMatchObject({ ip: true });
    expect(normalizeDnsInput("http://1.1.1.1/dns-query")).toMatchObject({
      name: "1.1.1.1",
      ip: true,
    });
  });

  it("explains bad input", () => {
    expect(normalizeDnsInput("")).toEqual({ ok: false, error: "empty" });
    expect(normalizeDnsInput("   ")).toEqual({ ok: false, error: "empty" });
    expect(normalizeDnsInput("localhost")).toEqual({ ok: false, error: "invalid" });
    expect(normalizeDnsInput("exa mple.com")).toEqual({ ok: false, error: "invalid" });
    expect(normalizeDnsInput("-bad.com")).toEqual({ ok: false, error: "invalid" });
    expect(normalizeDnsInput("example.c0m")).toEqual({ ok: false, error: "invalid" });
    expect(normalizeDnsInput("999.1.1.1")).toEqual({ ok: false, error: "invalid" });
    expect(normalizeDnsInput(`${"a".repeat(296)}.com`)).toEqual({ ok: false, error: "too_long" });
    expect(normalizeDnsInput(`${"a".repeat(64)}.com`)).toEqual({ ok: false, error: "too_long" });
    const long = Array.from({ length: 5 }, () => "a".repeat(60)).join(".");
    expect(normalizeDnsInput(`${long}.com`)).toEqual({ ok: false, error: "too_long" });
  });
});

describe("formatTtl", () => {
  it("shows seconds and a readable form", () => {
    expect(formatTtl(300, "en")).toBe("300 s (5 min)");
    expect(formatTtl(300, "ru")).toBe("300 с (5 мин)");
    expect(formatTtl(45, "en")).toBe("45 s");
    expect(formatTtl(0, "en")).toBe("0 s");
    expect(formatTtl(5400, "en")).toBe("5400 s (1 h 30 min)");
    expect(formatTtl(86400, "ru")).toBe("86400 с (1 д)");
    expect(formatTtl(90061, "en")).toBe("90061 s (1 d 1 h)");
    expect(formatTtl(3601, "en")).toBe("3601 s (1 h)");
    expect(formatTtl(61, "en")).toBe("61 s (1 min 1 s)");
  });
});

describe("isNullMx", () => {
  it("recognises the null MX of RFC 7505 only", () => {
    expect(isNullMx("0 .")).toBe(true);
    expect(isNullMx("0 ")).toBe(true);
    expect(isNullMx("0")).toBe(true);
    expect(isNullMx("10 smtp.google.com")).toBe(false);
    expect(isNullMx("0 mx.example.com")).toBe(false);
  });
});

describe("recordCount", () => {
  it("uses English and Russian plurals", () => {
    expect(recordCount(1, "en")).toBe("1 record");
    expect(recordCount(0, "en")).toBe("0 records");
    expect(recordCount(2, "en")).toBe("2 records");
    expect(recordCount(1, "ru")).toBe("1 запись");
    expect(recordCount(3, "ru")).toBe("3 записи");
    expect(recordCount(5, "ru")).toBe("5 записей");
    expect(recordCount(11, "ru")).toBe("11 записей");
    expect(recordCount(12, "ru")).toBe("12 записей");
    expect(recordCount(21, "ru")).toBe("21 запись");
    expect(recordCount(22, "ru")).toBe("22 записи");
    expect(recordCount(111, "ru")).toBe("111 записей");
  });
});

describe("mailProviderOf", () => {
  // real MX / SPF hosts seen on 2026-12-23
  it("names the service from an MX host", () => {
    expect(mailProviderOf("aspmx.l.google.com")?.id).toBe("google");
    expect(mailProviderOf("gmail-smtp-in.l.google.com")?.id).toBe("google");
    expect(mailProviderOf("aspmx2.googlemail.com.")?.id).toBe("google");
    expect(mailProviderOf("microsoft-com.mail.protection.outlook.com")?.id).toBe("microsoft");
    expect(mailProviderOf("mx.yandex.net")?.id).toBe("yandex");
    expect(mailProviderOf("mxs.mail.ru")?.id).toBe("mailru");
    expect(mailProviderOf("mail.protonmail.ch")?.id).toBe("proton");
    expect(mailProviderOf("in1-smtp.messagingengine.com")?.id).toBe("fastmail");
    expect(mailProviderOf("mx1.beget.com")?.id).toBe("beget");
    expect(mailProviderOf("mxa.global.inbound.cf-emailsecurity.net")?.id).toBe("cf-security");
    expect(mailProviderOf("route1.mx.cloudflare.net")?.id).toBe("cf-routing");
  });

  it("names the service from an SPF include", () => {
    expect(mailProviderOf("_spf.google.com")?.id).toBe("google");
    expect(mailProviderOf("spf.protection.outlook.com")?.id).toBe("microsoft");
    expect(mailProviderOf("_spf.yandex.net")?.id).toBe("yandex");
    expect(mailProviderOf("servers.mcsv.net")?.id).toBe("mailchimp");
  });

  it("matches whole labels only and knows nothing else", () => {
    expect(mailProviderOf("notgoogle.com")).toBeNull();
    expect(mailProviderOf("mail.example.com")).toBeNull();
    expect(mailProviderOf("")).toBeNull();
    expect(mailProviderOf(".")).toBeNull();
  });

  it("has unique ids and no suffix shared by two services", () => {
    const ids = MAIL_PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const suffixes = MAIL_PROVIDERS.flatMap((p) => p.suffixes);
    expect(new Set(suffixes).size).toBe(suffixes.length);
  });

  it("takes the host out of an MX record", () => {
    expect(mxHost("10 aspmx.l.google.com")).toBe("aspmx.l.google.com");
    expect(mxHost("0 .")).toBe(".");
  });
});

describe("parseSpf", () => {
  it("reads the closing all, includes and lookups", () => {
    expect(parseSpf("v=spf1 include:_spf.google.com include:servers.mcsv.net ~all")).toEqual({
      all: "~",
      redirect: null,
      includes: ["_spf.google.com", "servers.mcsv.net"],
      lookups: 2,
    });
    expect(parseSpf("v=spf1 ip4:192.0.2.0/24 a mx -all")?.lookups).toBe(2);
    expect(parseSpf("v=spf1 -all")?.all).toBe("-");
    expect(parseSpf("v=spf1 +all")?.all).toBe("+");
    expect(parseSpf("v=spf1 all")?.all).toBe("+");
    expect(parseSpf("V=SPF1 ?ALL")?.all).toBe("?");
  });

  it("follows redirect= (gmail.com publishes one)", () => {
    expect(parseSpf("v=spf1 redirect=_spf.google.com")).toEqual({
      all: null,
      redirect: "_spf.google.com",
      includes: [],
      lookups: 1,
    });
  });

  it("is not SPF without v=spf1 first", () => {
    expect(parseSpf("google-site-verification=abc")).toBeNull();
    expect(parseSpf("v=spf10 -all")).toBeNull();
  });
});

describe("parseDmarc", () => {
  it("reads policy, subdomain policy, pct and report addresses", () => {
    expect(
      parseDmarc(
        "v=DMARC1; p=none; fo=1; rua=mailto:dmarc_agg@auth.returnpath.net,mailto:dmarc-rua@yandex.ru",
      ),
    ).toEqual({
      policy: "none",
      subdomainPolicy: null,
      pct: 100,
      reports: ["dmarc_agg@auth.returnpath.net", "dmarc-rua@yandex.ru"],
    });
    expect(parseDmarc("v=DMARC1;p=quarantine;sp=reject;pct=25")).toMatchObject({
      policy: "quarantine",
      subdomainPolicy: "reject",
      pct: 25,
      reports: [],
    });
  });

  it("flags a record without a valid p= as having no policy", () => {
    expect(parseDmarc("v=DMARC1; rua=mailto:a@example.com")?.policy).toBeNull();
    expect(parseDmarc("v=DMARC1; p=block")?.policy).toBeNull();
  });

  it("is not DMARC without v=DMARC1", () => {
    expect(parseDmarc("v=spf1 -all")).toBeNull();
    expect(parseDmarc("p=reject")).toBeNull();
  });
});

// RSA key generation takes about a second when the machine is busy.
describe("parseDkim", { timeout: 30_000 }, () => {
  const b64 = (der: Buffer) => der.toString("base64");
  const key = (bits: number) => generateKeyPairSync("rsa", { modulusLength: bits }).publicKey;

  it("reads the RSA key size from a SubjectPublicKeyInfo key", () => {
    for (const bits of [1024, 2048]) {
      const p = b64(key(bits).export({ type: "spki", format: "der" }));
      expect(parseDkim(`v=DKIM1; k=rsa; p=${p}`)).toEqual({ keyType: "rsa", bits });
    }
  });

  it("reads a PKCS#1 key and a key split by spaces, with k= left out", () => {
    const p = b64(key(1024).export({ type: "pkcs1", format: "der" }));
    expect(parseDkim(`v=DKIM1; p=${p}`)?.bits).toBe(1024);
    const spki = b64(key(2048).export({ type: "spki", format: "der" }));
    const split = `${spki.slice(0, 200)} ${spki.slice(200)}`;
    expect(parseDkim(`v=DKIM1; k=rsa; p=${split}`)?.bits).toBe(2048);
  });

  it("an empty p= is a revoked key, Ed25519 is 256 bits, broken base64 is unknown", () => {
    expect(parseDkim("v=DKIM1; p=")).toEqual({ keyType: "rsa", bits: 0 });
    expect(parseDkim("v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=")).toEqual(
      { keyType: "ed25519", bits: 256 },
    );
    expect(parseDkim("v=DKIM1; k=rsa; p=@@@")).toEqual({ keyType: "rsa", bits: null });
    expect(parseDkim("v=DKIM1; k=rsa; p=AAAA")?.bits).toBeNull();
  });
});

describe("classifyTxt", () => {
  it("tells SPF, DMARC, DKIM, ownership tokens and the rest apart", () => {
    expect(classifyTxt("v=spf1 redirect=_spf.mail.ru").kind).toBe("spf");
    expect(classifyTxt("v=DMARC1; p=reject").kind).toBe("dmarc");
    expect(classifyTxt("v=DKIM1; k=rsa; p=").kind).toBe("dkim");
    expect(classifyTxt("google-site-verification=abc123")).toMatchObject({
      kind: "verification",
      service: { en: "Google Search Console / Google Workspace" },
    });
    expect(classifyTxt("yandex-verification: 6a1b2c")).toMatchObject({
      kind: "verification",
      service: { ru: "Яндекс Вебмастер" },
    });
    expect(classifyTxt("MS=ms12345678").kind).toBe("verification");
    expect(classifyTxt("ms=lowercase").kind).toBe("other");
    expect(classifyTxt("HARICA-zOgPcgJHt0kof3WT4rF").kind).toBe("verification");
    expect(classifyTxt("_n365txknyxaxmmyyn7czzugzuiap479").kind).toBe("other");
    // tokens seen at github.com and yandex.ru on 2026-12-23
    expect(classifyTxt("mailru-verification: 530c425b1458283e")).toMatchObject({
      service: { ru: "Почта Mail.ru" },
    });
    expect(classifyTxt("calendly-site-verification=at0DQARi7IZvJtXQ")).toEqual({
      kind: "verification",
      service: { en: "calendly-site-verification", ru: "calendly-site-verification" },
    });
    expect(classifyTxt("anthropic-domain-verification-4az7qn=if8YWuRR")).toMatchObject({
      kind: "verification",
    });
    expect(classifyTxt("TAILSCALE-xOzoDvFUzZr5YYVCQFuD").kind).toBe("other");
    expect(classifyTxt("00Dd0000000hHE0=1TBKg000000TN2r").kind).toBe("other");
  });

  it("finds two SPF or two DMARC records at one name", () => {
    expect(txtProblems(["v=spf1 -all", "v=spf1 include:_spf.google.com ~all"])).toEqual({
      multipleSpf: true,
      multipleDmarc: false,
    });
    expect(txtProblems(["v=spf1 -all", "google-site-verification=x"]).multipleSpf).toBe(false);
    expect(txtProblems(["v=DMARC1; p=none", "v=DMARC1; p=reject"]).multipleDmarc).toBe(true);
  });
});

describe("dmarcName", () => {
  it("puts _dmarc in front of a host name only", () => {
    expect(dmarcName("gmail.com")).toBe("_dmarc.gmail.com");
    expect(dmarcName("_dmarc.gmail.com")).toBeNull();
    expect(dmarcName("google._domainkey.gmail.com")).toBeNull();
    expect(dmarcName("_sip._tcp.example.com")).toBeNull();
    expect(dmarcName("mail.example.com")).toBe("_dmarc.mail.example.com");
    expect(dmarcName("8.8.8.8.in-addr.arpa")).toBeNull();
    expect(dmarcName("")).toBeNull();
  });
});

describe("parseDmarc wants v=DMARC1 first", () => {
  it("reads a record that starts with v=DMARC1 and refuses one where it comes later", () => {
    expect(parseDmarc("v=DMARC1; p=reject")?.policy).toBe("reject");
    expect(parseDmarc("p=none; v=DMARC1")).toBeNull();
  });
});
