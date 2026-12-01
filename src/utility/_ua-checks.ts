import {
  type ClientHints,
  type UserAgentResult,
  applyClientHints,
  describeHints,
  differentHintPlatform,
  hintsContradict,
} from "./_ua-parse.js";

/** What one line of "the string against Client Hints" is about. */
export type HintField = "browser" | "os" | "architecture" | "model" | "formFactor";

export interface HintRow {
  field: HintField;
  /** What the string alone says ("" = nothing) */
  said: string;
  /** What the browser answers through Client Hints ("" = not answered) */
  real: string;
  same: boolean;
}

const joined = (...parts: string[]) => parts.filter(Boolean).join(" ");

/** The string against the Client Hints answer. Fields neither side knows are left out. */
export function compareWithHints(parsed: UserAgentResult, hints: ClientHints): HintRow[] {
  // Hints of another browser than the string's are shown as they are, not merged into it.
  const spoofed = hintsContradict(parsed, hints);
  const real = spoofed ? describeHints(hints) : applyClientHints(parsed, hints);
  const rows: HintRow[] = [];
  const add = (field: HintField, said: string, value: string) => {
    if (!said && !value) return;
    rows.push({ field, said, real: value, same: said === value });
  };
  add(
    "browser",
    joined(parsed.browserName, parsed.browserVersion),
    hints.fullVersionList?.length ? joined(real.browserName, real.browserVersion) : "",
  );
  add(
    "os",
    joined(parsed.osName, parsed.osVersion),
    hints.platformVersion || spoofed ? joined(real.osName, real.osVersion) : "",
  );
  add("architecture", parsed.architecture, hints.architecture ? real.architecture : "");
  add("model", parsed.model, hints.model ?? "");
  add("formFactor", "", (hints.formFactors ?? []).join(", "));
  return rows;
}

/** Everything the page reads to see whether the browser tells one story. */
export interface SelfCheckInput {
  ua: string;
  parsed: UserAgentResult;
  /** User-Agent header as the server received it; null = not asked or not readable */
  header: string | null;
  /** navigator.platform */
  platform: string;
  /** navigator.userAgentData, "" / [] when the browser has none */
  hintPlatform: string;
  hintBrands: Array<{ brand: string; version: string }>;
  maxTouchPoints: number;
  webdriver: boolean;
  /** The running engine is Gecko (found by a feature only Gecko has) */
  gecko: boolean;
}

export type SelfCheckCode =
  | "headerSame"
  | "headerDiffers"
  | "headerUnknown"
  | "platformSame"
  | "platformDiffers"
  | "desktopSite"
  | "ipadAsMac"
  | "engineSame"
  | "engineDiffers"
  | "versionSame"
  | "versionDiffers"
  | "automationOff"
  | "automationOn";

export interface SelfCheck {
  code: SelfCheckCode;
  /** ok = agrees, note = explained by a normal setting, warn = the string is not the truth */
  level: "ok" | "note" | "warn";
  /** Values for the sentence */
  said: string;
  actual: string;
}

const PLATFORM_FAMILIES: Record<string, RegExp> = {
  Windows: /^Win/i,
  macOS: /^Mac/i,
  iOS: /^(iPhone|iPod|iPad)/i,
  iPadOS: /^(iPad|Mac)/i,
  Android: /^(Linux|Android|arm|aarch)/i,
  ChromeOS: /^(Linux|CrOS)/i,
  Linux: /^(Linux|X11)/i,
  "Ubuntu Linux": /^(Linux|X11)/i,
  "Fedora Linux": /^(Linux|X11)/i,
};

/** Chrome on an Android phone or tablet with "Desktop site" on, or an Android desktop window. */
function isAndroidDesktopSite(i: SelfCheckInput): boolean {
  if (!/Linux|ChromeOS/.test(i.parsed.osName)) return false;
  return i.hintPlatform === "Android" || (/arm|aarch/i.test(i.platform) && i.maxTouchPoints > 1);
}

function platformCheck(i: SelfCheckInput): SelfCheck | null {
  const said = i.parsed.osName;
  if (!said) return null;
  if (/Macintosh/.test(i.ua) && i.maxTouchPoints > 1 && /^(Mac|iPad|iPhone)/.test(i.platform))
    return { code: "ipadAsMac", level: "note", said: "Mac", actual: "iPad" };
  if (isAndroidDesktopSite(i))
    return { code: "desktopSite", level: "note", said, actual: "Android" };
  const hinted = differentHintPlatform(said, i.hintPlatform);
  if (hinted) return { code: "platformDiffers", level: "warn", said, actual: hinted };
  const family = Object.hasOwn(PLATFORM_FAMILIES, said) ? PLATFORM_FAMILIES[said] : null;
  if (!family || !i.platform) return null;
  // Firefox with resistFingerprinting and Android WebViews leave platform empty or generic.
  return family.test(i.platform)
    ? { code: "platformSame", level: "ok", said, actual: i.platform }
    : { code: "platformDiffers", level: "warn", said, actual: i.platform };
}

/** Compares the string with everything else the browser says about itself. */
export function selfChecks(i: SelfCheckInput): SelfCheck[] {
  const out: SelfCheck[] = [];
  if (i.header === null) out.push({ code: "headerUnknown", level: "note", said: i.ua, actual: "" });
  else if (i.header === i.ua)
    out.push({ code: "headerSame", level: "ok", said: i.ua, actual: i.header });
  else out.push({ code: "headerDiffers", level: "warn", said: i.ua, actual: i.header });

  const platform = platformCheck(i);
  if (platform) out.push(platform);

  const saysGecko = /Firefox\/|Gecko\/20100101/.test(i.ua);
  // Only Chromium has Client Hints, so a WebKit string next to them is not true.
  const hiddenBlink = i.parsed.engineName === "WebKit" && i.hintBrands.length > 0;
  if (i.parsed.engineName) {
    out.push(
      saysGecko === i.gecko && !hiddenBlink
        ? {
            code: "engineSame",
            level: "ok",
            said: i.parsed.engineName,
            actual: i.parsed.engineName,
          }
        : {
            code: "engineDiffers",
            level: "warn",
            said: i.parsed.engineName,
            actual: i.gecko ? "Gecko" : hiddenBlink ? "Blink" : "",
          },
    );
  }

  const chrome = i.ua.match(/ Chrome\/(\d+)/)?.[1];
  const brand = i.hintBrands.find((b) => b.brand === "Chromium")?.version.split(".")[0];
  if (chrome && brand) {
    out.push({
      code: chrome === brand ? "versionSame" : "versionDiffers",
      level: chrome === brand ? "ok" : "warn",
      said: chrome,
      actual: brand,
    });
  }

  out.push({
    code: i.webdriver ? "automationOn" : "automationOff",
    level: i.webdriver ? "note" : "ok",
    said: "",
    actual: "",
  });
  return out;
}

/** The User-Agent header in the answer of Cloudflare's /cdn-cgi/trace ("uag=…" line). */
export function headerFromTrace(text: string): string | null {
  const m = text.match(/^uag=(.*)$/m);
  const value = m?.[1].replace(/\r$/, "") ?? "";
  return value ? value : null;
}
