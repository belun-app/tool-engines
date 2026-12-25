/**
 * DNS lookup, the browser side: turns what a visitor types or pastes into the
 * name sent to the lookup API, and formats parts of its answer.
 *
 * The API (src/routes/dns.ts of github.com/belun-app/api) checks the name again and turns an IP
 * address into its PTR name; this side only has to send something it accepts
 * and explain a bad input without a round trip.
 */

export type DnsLang = "en" | "ru";

export type DnsInputError = "empty" | "invalid" | "too_long";

export type DnsInput =
  | { ok: true; name: string; ip: boolean }
  | { ok: false; error: DnsInputError };

const LABEL_RE = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function isIPv4(text: string): boolean {
  return IPV4_RE.test(text);
}

function isIPv6(text: string): boolean {
  if (!text.includes(":") || !/^[0-9a-f:.]+$/i.test(text)) return false;
  try {
    new URL(`http://[${text}]/`);
    return true;
  } catch {
    return false;
  }
}

/** Unicode labels → punycode (яндекс.рф → xn--d1acpjx3f.xn--p1ai); null if not a host. */
function toAscii(name: string): string | null {
  if (/^[\x21-\x7e]*$/.test(name)) return name;
  try {
    return new URL(`http://${name}/`).hostname;
  } catch {
    return null;
  }
}

/** A pasted URL, e-mail address or host:port → the host part. */
function hostOf(text: string): string {
  let t = text;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) {
    try {
      return new URL(t).hostname.replace(/^\[(.*)\]$/, "$1");
    } catch {
      t = t.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    }
  }
  t = t.replace(/^mailto:/i, "");
  t = t.split(/[/?#]/, 1)[0];
  if (t.includes("@")) t = t.slice(t.lastIndexOf("@") + 1);
  const bracketed = t.match(/^\[([^\]]*)\](?::\d+)?$/);
  if (bracketed) return bracketed[1];
  // host:port, but not a bare IPv6 address
  if ((t.match(/:/g) ?? []).length === 1) t = t.replace(/:\d*$/, "");
  return t;
}

/**
 * What the visitor typed → the name to look up. Accepts domain names (also
 * Unicode ones), underscore labels (_dmarc, selector._domainkey, _sip._tcp),
 * pasted URLs and e-mail addresses, and IPv4 / IPv6 addresses (looked up as PTR).
 */
export function normalizeDnsInput(typed: string): DnsInput {
  const raw = typed.trim();
  if (!raw) return { ok: false, error: "empty" };
  const host = hostOf(raw).trim().replace(/\.$/, "").toLowerCase();
  if (!host) return { ok: false, error: "invalid" };
  if (isIPv4(host) || isIPv6(host)) return { ok: true, name: host, ip: true };
  if (host.length > 1000) return { ok: false, error: "too_long" };
  const name = toAscii(host);
  if (!name) return { ok: false, error: "invalid" };
  if (name.length > 253) return { ok: false, error: "too_long" };
  const labels = name.split(".");
  if (labels.length < 2) return { ok: false, error: "invalid" };
  if (labels.some((l) => l.length > 63)) return { ok: false, error: "too_long" };
  if (!TLD_RE.test(labels[labels.length - 1]) || !labels.every((l) => LABEL_RE.test(l))) {
    return { ok: false, error: "invalid" };
  }
  return { ok: true, name, ip: false };
}

const UNITS = {
  en: { s: "s", min: "min", h: "h", d: "d" },
  ru: { s: "с", min: "мин", h: "ч", d: "д" },
} as const;

/** 300 → "300 s (5 min)", 5400 → "5400 s (1 h 30 min)", 45 → "45 s". */
export function formatTtl(seconds: number, lang: DnsLang): string {
  const u = UNITS[lang];
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} ${u.s}`;
  const parts: [number, string][] = [
    [Math.floor(s / 86400), u.d],
    [Math.floor((s % 86400) / 3600), u.h],
    [Math.floor((s % 3600) / 60), u.min],
    [s % 60, u.s],
  ];
  const first = parts.findIndex(([n]) => n > 0);
  const shown = parts.slice(first, first + 2).filter(([n]) => n > 0);
  return `${s} ${u.s} (${shown.map(([n, unit]) => `${n} ${unit}`).join(" ")})`;
}

/** An MX record that says the domain takes no mail: preference 0, exchange "." (RFC 7505). */
export function isNullMx(record: string): boolean {
  return /^0\s*\.?$/.test(record.trim());
}

/** 1 → "1 record" / "1 запись", 3 → "3 записи", 5 → "5 записей". */
export function recordCount(n: number, lang: DnsLang): string {
  if (lang === "en") return `${n} ${n === 1 ? "record" : "records"}`;
  const m10 = n % 10;
  const m100 = n % 100;
  const word =
    m10 === 1 && m100 !== 11
      ? "запись"
      : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)
        ? "записи"
        : "записей";
  return `${n} ${word}`;
}

// ── Mail: who handles a domain's mail, and what its TXT records say ──────────

export interface MailProvider {
  id: string;
  name: Record<DnsLang, string>;
  /** Host names that belong to the service: an MX host or SPF include ending in one of them. */
  suffixes: string[];
  /** DKIM selectors the service sets up by default (selector._domainkey.example.com). */
  dkim?: string[];
  /** The MX record the service's setup guide asks for (example.com stands for your domain). */
  mx?: string;
  /** The SPF term the setup guide asks for. */
  spf?: string;
}

const same = (name: string): Record<DnsLang, string> => ({ en: name, ru: name });

/**
 * Mail services, told apart by the host names in their MX records and SPF includes.
 * Checked against live MX / SPF / DKIM records on 2026-12-23 where a public domain uses them;
 * `mx` and `spf` as the services' setup guides give them (Google Workspace since April 2023:
 * one MX, smtp.google.com; older accounts keep aspmx.l.google.com plus alt1-alt4.aspmx.l.google.com, which still work).
 */
export const MAIL_PROVIDERS: MailProvider[] = [
  {
    id: "google",
    name: same("Google Workspace / Gmail"),
    suffixes: ["google.com", "googlemail.com"],
    dkim: ["google"],
    mx: "1 smtp.google.com",
    spf: "include:_spf.google.com",
  },
  {
    id: "microsoft",
    name: same("Microsoft 365 (Exchange Online)"),
    suffixes: ["protection.outlook.com", "mx.microsoft"],
    dkim: ["selector1", "selector2"],
    mx: "0 example-com.mail.protection.outlook.com",
    spf: "include:spf.protection.outlook.com",
  },
  {
    id: "yandex",
    name: { en: "Yandex 360", ru: "Яндекс 360" },
    suffixes: ["yandex.net", "yandex.ru"],
    dkim: ["mail"],
    mx: "10 mx.yandex.net",
    spf: "include:_spf.yandex.net",
  },
  {
    id: "mailru",
    name: { en: "VK WorkSpace (Mail.ru)", ru: "VK WorkSpace (Почта Mail.ru)" },
    suffixes: ["mail.ru"],
    dkim: ["mailru"],
    mx: "10 emx.mail.ru",
    spf: "include:_spf.mail.ru",
  },
  {
    id: "zoho",
    name: same("Zoho Mail"),
    suffixes: ["zoho.com", "zoho.eu", "zoho.in", "zohomail.com"],
  },
  {
    id: "proton",
    name: same("Proton Mail"),
    suffixes: ["protonmail.ch"],
    dkim: ["protonmail", "protonmail2", "protonmail3"],
  },
  {
    id: "fastmail",
    name: same("Fastmail"),
    suffixes: ["messagingengine.com"],
    dkim: ["fm1", "fm2", "fm3"],
  },
  { id: "icloud", name: same("iCloud Mail"), suffixes: ["icloud.com"] },
  { id: "yahoo", name: same("Yahoo Mail"), suffixes: ["yahoodns.net"] },
  { id: "cf-routing", name: same("Cloudflare Email Routing"), suffixes: ["mx.cloudflare.net"] },
  {
    id: "cf-security",
    name: same("Cloudflare Email Security"),
    suffixes: ["cf-emailsecurity.net"],
  },
  { id: "proofpoint", name: same("Proofpoint"), suffixes: ["pphosted.com", "ppe-hosted.com"] },
  { id: "mimecast", name: same("Mimecast"), suffixes: ["mimecast.com"] },
  { id: "barracuda", name: same("Barracuda"), suffixes: ["barracudanetworks.com"] },
  { id: "amazon", name: same("Amazon SES"), suffixes: ["amazonses.com"] },
  { id: "mailgun", name: same("Mailgun"), suffixes: ["mailgun.org"] },
  { id: "sendgrid", name: same("SendGrid"), suffixes: ["sendgrid.net"] },
  {
    id: "mailchimp",
    name: same("Mailchimp / Mandrill"),
    suffixes: ["mcsv.net", "mandrillapp.com"],
  },
  { id: "unisender", name: same("Unisender"), suffixes: ["unisender.com"] },
  { id: "beget", name: same("Beget"), suffixes: ["beget.com"] },
  { id: "timeweb", name: same("Timeweb"), suffixes: ["timeweb.ru"] },
  { id: "ovh", name: same("OVHcloud"), suffixes: ["ovh.net"] },
  { id: "ionos", name: same("IONOS"), suffixes: ["1and1.com", "kundenserver.de", "ionos.com"] },
  { id: "godaddy", name: same("GoDaddy"), suffixes: ["secureserver.net"] },
  { id: "namecheap", name: same("Namecheap Private Email"), suffixes: ["privateemail.com"] },
  { id: "improvmx", name: same("ImprovMX"), suffixes: ["improvmx.com"] },
];

/** A host name (an MX exchange, an SPF include) → the mail service it belongs to, or null. */
export function mailProviderOf(host: string): MailProvider | null {
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  if (!h) return null;
  for (const p of MAIL_PROVIDERS) {
    if (p.suffixes.some((s) => h === s || h.endsWith(`.${s}`))) return p;
  }
  return null;
}

/** "10 aspmx.l.google.com" → "aspmx.l.google.com". */
export function mxHost(record: string): string {
  const parts = record.trim().split(/\s+/);
  return parts[parts.length - 1] ?? "";
}

export type SpfAll = "-" | "~" | "?" | "+";

export interface SpfInfo {
  /** The qualifier of the closing "all", or null when there is none. */
  all: SpfAll | null;
  /** redirect=…: the policy is taken from that name instead. */
  redirect: string | null;
  /** include:… names, in order. */
  includes: string[];
  /** Terms that make a receiver do a DNS lookup, counted on this record only (RFC 7208 §4.6.4). */
  lookups: number;
}

/** Parses an SPF record ("v=spf1 …"); null if the text is not one. */
export function parseSpf(text: string): SpfInfo | null {
  const terms = text.trim().split(/\s+/);
  if (terms[0]?.toLowerCase() !== "v=spf1") return null;
  const info: SpfInfo = { all: null, redirect: null, includes: [], lookups: 0 };
  for (const raw of terms.slice(1)) {
    const term = raw.toLowerCase();
    if (term.startsWith("redirect=")) {
      info.redirect = term.slice(9);
      info.lookups++;
      continue;
    }
    const q = /^[-~?+]/.test(term) ? (term[0] as SpfAll) : "+";
    const body = /^[-~?+]/.test(term) ? term.slice(1) : term;
    const mech = body.split(/[:/=]/, 1)[0];
    if (mech === "all") info.all = q;
    else if (mech === "include") {
      info.includes.push(body.slice(8));
      info.lookups++;
    } else if (mech === "a" || mech === "mx" || mech === "ptr" || mech === "exists") {
      info.lookups++;
    }
  }
  return info;
}

export interface DmarcInfo {
  /** p=: none, quarantine or reject; null when the tag is missing (the record is then invalid). */
  policy: "none" | "quarantine" | "reject" | null;
  /** sp=: the policy for subdomains, when set. */
  subdomainPolicy: string | null;
  /** pct=: the share of failing mail the policy applies to (100 when not set). */
  pct: number;
  /** rua=: where aggregate reports go. */
  reports: string[];
}

/** Parses a DMARC record ("v=DMARC1; p=…"); null if the text is not one. */
export function parseDmarc(text: string): DmarcInfo | null {
  const tags = new Map<string, string>();
  for (const part of text.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    tags.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
  }
  // RFC 7489 6.4: v=DMARC1 must be the first tag; receivers ignore a record where it is not.
  if (tags.keys().next().value !== "v" || tags.get("v")?.toUpperCase() !== "DMARC1") return null;
  const p = tags.get("p")?.toLowerCase();
  const pct = Number.parseInt(tags.get("pct") ?? "100", 10);
  return {
    policy: p === "none" || p === "quarantine" || p === "reject" ? p : null,
    subdomainPolicy: tags.get("sp")?.toLowerCase() ?? null,
    pct: Number.isFinite(pct) ? pct : 100,
    reports: (tags.get("rua") ?? "")
      .split(",")
      .map((s) => s.trim().replace(/^mailto:/i, ""))
      .filter(Boolean),
  };
}

export interface DkimInfo {
  /** k=: rsa unless set otherwise. */
  keyType: string;
  /** The key size in bits; null when it cannot be read; 0 for an empty p= (revoked key). */
  bits: number | null;
}

function derLength(b: Uint8Array, at: number): [number, number] | null {
  const first = b[at];
  if (first === undefined) return null;
  if (first < 0x80) return [first, at + 1];
  const n = first & 0x7f;
  if (n === 0 || n > 3) return null;
  let len = 0;
  for (let i = 1; i <= n; i++) {
    const byte = b[at + i];
    if (byte === undefined) return null;
    len = len * 256 + byte;
  }
  return [len, at + 1 + n];
}

/** The size in bits of the modulus of a DER RSA key (SubjectPublicKeyInfo or PKCS#1). */
function rsaBits(der: Uint8Array): number | null {
  // SEQUENCE
  if (der[0] !== 0x30) return null;
  const outer = derLength(der, 1);
  if (!outer) return null;
  let at = outer[1];
  if (der[at] === 0x30) {
    // SubjectPublicKeyInfo: skip the AlgorithmIdentifier, open the BIT STRING
    const alg = derLength(der, at + 1);
    if (!alg) return null;
    at = alg[1] + alg[0];
    if (der[at] !== 0x03) return null;
    const bit = derLength(der, at + 1);
    if (!bit) return null;
    at = bit[1] + 1; // the unused-bits byte
    if (der[at] !== 0x30) return null;
    const inner = derLength(der, at + 1);
    if (!inner) return null;
    at = inner[1];
  }
  if (der[at] !== 0x02) return null;
  const mod = derLength(der, at + 1);
  if (!mod) return null;
  let start = mod[1];
  let len = mod[0];
  while (len > 0 && der[start] === 0) {
    start++;
    len--;
  }
  if (len === 0 || start + len > der.length) return null;
  return len * 8 - (Math.clz32(der[start]) - 24);
}

/** Parses a DKIM key record ("v=DKIM1; k=rsa; p=…"); null if the text is not one. */
export function parseDkim(text: string): DkimInfo | null {
  const tags = new Map<string, string>();
  for (const part of text.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    tags.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).replace(/\s+/g, ""));
  }
  const v = tags.get("v");
  if (v !== undefined ? v.toUpperCase() !== "DKIM1" : !tags.has("p")) return null;
  const keyType = (tags.get("k") || "rsa").toLowerCase();
  const p = tags.get("p") ?? "";
  if (!p) return { keyType, bits: 0 };
  if (keyType === "ed25519") return { keyType, bits: 256 };
  if (keyType !== "rsa") return { keyType, bits: null };
  try {
    const bin = atob(p);
    const der = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return { keyType, bits: rsaBits(der) };
  } catch {
    return { keyType, bits: null };
  }
}

export interface Verification {
  /** The start of the TXT value, as the service asks to publish it. */
  prefix: string;
  service: Record<DnsLang, string>;
}

/** Domain ownership tokens services ask to publish as a TXT record at the domain itself. */
export const VERIFICATIONS: Verification[] = [
  {
    prefix: "google-site-verification=",
    service: same("Google Search Console / Google Workspace"),
  },
  { prefix: "yandex-verification:", service: { en: "Yandex Webmaster", ru: "Яндекс Вебмастер" } },
  { prefix: "MS=", service: same("Microsoft 365") },
  { prefix: "facebook-domain-verification=", service: same("Meta (Facebook)") },
  { prefix: "apple-domain-verification=", service: same("Apple") },
  { prefix: "atlassian-domain-verification=", service: same("Atlassian") },
  { prefix: "openai-domain-verification=", service: same("OpenAI") },
  { prefix: "docusign=", service: same("DocuSign") },
  { prefix: "zoho-verification=", service: same("Zoho") },
  { prefix: "yahoo-verification-key=", service: same("Yahoo") },
  { prefix: "globalsign-smime-dv=", service: same("GlobalSign") },
  { prefix: "_globalsign-domain-verification=", service: same("GlobalSign") },
  { prefix: "globalsign-domain-verification=", service: same("GlobalSign") },
  { prefix: "HARICA-", service: same("HARICA") },
  { prefix: "stripe-verification=", service: same("Stripe") },
  { prefix: "mailru-verification:", service: { en: "Mail.ru", ru: "Почта Mail.ru" } },
  { prefix: "shopify-verification-code=", service: same("Shopify") },
  { prefix: "have-i-been-pwned-verification=", service: same("Have I Been Pwned") },
  { prefix: "adobe-idp-site-verification=", service: same("Adobe") },
];

export type TxtKind =
  | { kind: "spf"; spf: SpfInfo }
  | { kind: "dmarc"; dmarc: DmarcInfo }
  | { kind: "dkim"; dkim: DkimInfo }
  | { kind: "verification"; service: Record<DnsLang, string> }
  | { kind: "other" };

/** What a TXT value is: SPF, DMARC, a DKIM key, a service's ownership token, or something else. */
export function classifyTxt(text: string): TxtKind {
  const t = text.trim();
  const spf = parseSpf(t);
  if (spf) return { kind: "spf", spf };
  const dmarc = parseDmarc(t);
  if (dmarc) return { kind: "dmarc", dmarc };
  if (/^v\s*=\s*DKIM1\b/i.test(t) || /^k\s*=\s*\w+\s*;.*\bp\s*=/i.test(t)) {
    const dkim = parseDkim(t);
    if (dkim) return { kind: "dkim", dkim };
  }
  const lower = t.toLowerCase();
  const v = VERIFICATIONS.find((x) =>
    x.prefix === "MS=" ? t.startsWith("MS=") : lower.startsWith(x.prefix.toLowerCase()),
  );
  if (v) return { kind: "verification", service: v.service };
  // calendly-site-verification=…, anthropic-domain-verification-4az7qn=…: named as written
  const generic = t.match(/^_?([a-z0-9][a-z0-9-]{0,60}verification[a-z0-9-]{0,40})\s*[=:]/i);
  if (generic) return { kind: "verification", service: same(generic[1]) };
  return { kind: "other" };
}

/**
 * Problems a set of TXT records at one name has as a whole: RFC 7208 §4.5 and RFC 7489 §6.6.3
 * make more than one SPF (or DMARC) record at a name an error, so receivers ignore them all.
 */
export function txtProblems(records: string[]): { multipleSpf: boolean; multipleDmarc: boolean } {
  const kinds = records.map((r) => classifyTxt(r).kind);
  return {
    multipleSpf: kinds.filter((k) => k === "spf").length > 1,
    multipleDmarc: kinds.filter((k) => k === "dmarc").length > 1,
  };
}

/** The name the DMARC policy of a domain lives at, or null for names that are not a host. */
export function dmarcName(name: string): string | null {
  // service names (_dmarc, selector._domainkey, _sip._tcp) and reverse names have no policy
  if (!name || name.split(".").some((l) => l.startsWith("_")) || name.endsWith(".arpa")) {
    return null;
  }
  return `_dmarc.${name}`;
}
