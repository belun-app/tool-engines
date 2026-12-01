import { detectBot } from "./_ua-bots.js";

/**
 * Parses a User-Agent string into browser, engine, operating system and device type, and
 * refines it with User-Agent Client Hints where the string is frozen.
 */

/** Device class as a code; pages map it to their own words. */
export type DeviceKind = "" | "desktop" | "mobile" | "tablet" | "tv" | "console" | "bot" | "script";

export interface UserAgentResult {
  browserName: string;
  browserVersion: string;
  engineName: string;
  osName: string;
  /** "" when unknown or when the string only carries a frozen placeholder (see osFrozen) */
  osVersion: string;
  /**
   * True when the OS token is a placeholder browsers send for every version
   * ("Mac OS X 10_15_7", Chrome's reduced "Android 10; K", "Windows NT 10.0" for 10 and 11).
   */
  osFrozen: boolean;
  /**
   * True when `osVersion` is only a lower bound: since iOS 26 Safari sends a frozen
   * "18_6"/"18_7" token and adds its real "Version/26.x"; Firefox sends the same token
   * without it. Chrome still reports the real system version. Pages show "18.6 or later".
   */
  osAtLeast: boolean;
  /** English label, kept for callers without page texts; prefer `deviceKind` */
  deviceType: string;
  deviceKind: DeviceKind;
  /** CPU architecture and bitness, e.g. "x86 64-bit" (from the string or Client Hints) */
  architecture: string;
  /** Device model, e.g. "SM-S918B" or "Pixel 8" */
  model: string;
  /** App whose built-in browser opened the page ("Instagram"), "" in a normal browser */
  inApp: string;
}

const EMPTY: UserAgentResult = {
  browserName: "",
  browserVersion: "",
  engineName: "",
  osName: "",
  osVersion: "",
  osFrozen: false,
  osAtLeast: false,
  deviceType: "",
  deviceKind: "",
  architecture: "",
  model: "",
  inApp: "",
};

const DEVICE_LABELS: Record<DeviceKind, string> = {
  "": "",
  desktop: "Desktop",
  mobile: "Mobile",
  tablet: "Tablet",
  tv: "Smart TV",
  console: "Game console",
  bot: "Bot / Crawler",
  script: "Script / HTTP client",
};

/** Real user agents are a few hundred characters; longer input is cut before any regex. */
export const MAX_UA_LENGTH = 2048;

/** HTTP libraries, command-line clients and headless browsers. */
const SCRIPT_PATTERN =
  /^(curl|libcurl|wget|python-requests|python-urllib|python-httpx|python|aiohttp|scrapy|go-http-client|okhttp|axios|node-fetch|undici|node|deno|bun|got|java|java-http-client|libwww-perl|postmanruntime|apache-httpclient|httpie|insomnia|guzzlehttp|ruby|k6|dalvik)\/([\d.]+)/i;
const HEADLESS_PATTERN =
  /(HeadlessChrome|PhantomJS|Puppeteer|Playwright|WindowsPowerShell|PowerShell)\/([\d.]+)/;
/** An iPhone or Mac app calling its server: "AppName/1.0 CFNetwork/1410.1 Darwin/22.6.0". */
const CFNETWORK_PATTERN = /^([^/]{1,60})\/([\d.]{1,20})[^/]{0,20} CFNetwork\//;

interface BrowserRule {
  name: string;
  pattern: RegExp;
}

// Order matters: Chromium forks announce Chrome/Safari too, so check forks first.
const BROWSER_RULES: BrowserRule[] = [
  { name: "Microsoft Edge", pattern: /Edg(?:e|A|iOS)?\/([\d.]+)/ },
  { name: "Opera", pattern: /(?:OPR|OPT|OPX|OPiOS)\/([\d.]+)/ },
  // Opera Mini keeps "Opera/9.80" up front and its own version in "Opera Mini/x".
  { name: "Opera Mini", pattern: /Opera Mini\/([\d.]+)/ },
  // Opera 10–12 froze its token at "Opera/9.80" and moved the real version to "Version/x".
  { name: "Opera", pattern: /Opera\/9\.80.*?Version\/([\d.]+)/ },
  { name: "Opera", pattern: /Opera[/ ]([\d.]+)/ },
  { name: "Samsung Internet", pattern: /SamsungBrowser\/([\d.]+)/ },
  { name: "Yandex Browser", pattern: /YaBrowser\/([\d.]+)/ },
  { name: "Vivaldi", pattern: /Vivaldi\/([\d.]+)/ },
  { name: "Brave", pattern: /Brave\/([\d.]+)/ },
  { name: "UC Browser", pattern: /UCBrowser\/([\d.]+)/ },
  { name: "DuckDuckGo", pattern: /(?:DuckDuckGo|Ddg)\/([\d.]+)/ },
  { name: "Amazon Silk", pattern: /Silk\/([\d.]+)/ },
  { name: "Huawei Browser", pattern: /HuaweiBrowser\/([\d.]+)/ },
  { name: "Mi Browser", pattern: /MiuiBrowser\/([\d.]+)/ },
  { name: "QQ Browser", pattern: /M?QQBrowser\/([\d.]+)/ },
  { name: "Whale", pattern: /Whale\/([\d.]+)/ },
  { name: "Coc Coc", pattern: /coc_coc_browser\/([\d.]+)/ },
  { name: "Firefox Focus", pattern: /(?:Focus|Klar)\/([\d.]+)/ },
  { name: "Pale Moon", pattern: /PaleMoon\/([\d.]+)/ },
  { name: "SeaMonkey", pattern: /SeaMonkey\/([\d.]+)/ },
  { name: "Electron", pattern: /Electron\/([\d.]+)/ },
  { name: "Google app", pattern: /GSA\/([\d.]+)/ },
  { name: "Android WebView", pattern: /; wv\).*? Chrome\/([\d.]+)/ },
  { name: "Firefox", pattern: /(?:Firefox|FxiOS)\/([\d.]+)/ },
  { name: "Internet Explorer", pattern: /MSIE ([\d.]+)/ },
  { name: "Internet Explorer", pattern: /Trident\/[\d.]+;[^)]*?rv:([\d.]+)/ },
  { name: "Chrome", pattern: /(?:Chrome|CriOS)\/([\d.]+)/ },
];

/** A Samsung TV without a SamsungBrowser or Chrome token (developer.samsung.com/smarttv). */
function isTizenTv(ua: string): boolean {
  return /\bTizen [\d.]/.test(ua) && / TV Safari\//.test(ua);
}

function detectBrowser(ua: string): { name: string; version: string } {
  for (const rule of BROWSER_RULES) {
    const match = ua.match(rule.pattern);
    if (match) return { name: rule.name, version: match[1] ?? "" };
  }
  // Samsung TVs name no browser: "94.0.4606.31/7.0 TV Safari" (Chromium / Tizen) since 2020,
  // "Version/5.0 TV Safari" before, where the number is the system's.
  if (isTizenTv(ua)) return { name: "Samsung TV browser", version: "" };
  // Safari: the "Version/x" token, checked separately from "Safari/" so a long
  // string without "Safari" cannot make the regex backtrack.
  const safari = /Safari\//.test(ua) ? ua.match(/Version\/([\d.]+)/) : null;
  if (safari) return { name: "Safari", version: safari[1] };
  // Apps on iPhone and iPad show pages in WKWebView, which names no browser at all.
  if (/\((?:iPhone|iPad|iPod)[^)]*\) AppleWebKit\//.test(ua) && /Mobile\/\w/.test(ua))
    return { name: "iOS WebView", version: "" };
  return { name: "", version: "" };
}

/** Apps that add their own token when they open a page inside themselves. */
const IN_APP_RULES: Array<[string, RegExp]> = [
  ["Instagram", /Instagram[ /]/],
  ["Messenger", /FBAN\/Messenger|FB_IAB\/Orca|FB_IAB\/MESSENGER/],
  ["Facebook", /\bFBA[NV]\/|FB_IAB\//],
  ["Threads", /\bBarcelona[ /]/],
  ["TikTok", /musical_ly|BytedanceWebview|\btrill_|TikTok/i],
  ["Snapchat", /Snapchat[ /]/],
  ["Pinterest", /\[Pinterest\/|Pinterest for /],
  ["LinkedIn", /LinkedInApp/],
  ["X (Twitter)", /Twitter for (?:iPhone|iPad|Android)|TwitterAndroid/],
  ["Telegram", /Telegram-Android|Telegram-iOS/],
  ["WeChat", /MicroMessenger\//],
  ["LINE", /\bLine\/\d/],
  ["VK", /VKAndroidApp|VKClient|com\.vk\./],
  ["Google", /\bGSA\//],
];

function detectInApp(ua: string): string {
  for (const [name, pattern] of IN_APP_RULES) if (pattern.test(ua)) return name;
  return "";
}

function detectEngine(ua: string, browserName: string): string {
  if (browserName === "Internet Explorer") return "Trident";
  if (/Edge\/\d/.test(ua)) return "EdgeHTML";
  if (/FxiOS|CriOS|EdgiOS/.test(ua)) return "WebKit";
  if (/Gecko\/\d/.test(ua) && /Firefox\//.test(ua)) return "Gecko";
  if (/AppleWebKit\//.test(ua)) {
    // Samsung's table of web engines: Chromium from Tizen 3.0 (2017) on.
    if (isTizenTv(ua) && Number(ua.match(/\bTizen (\d+)/)?.[1]) >= 3) return "Blink";
    return /(?:Chrome|Chromium)\//.test(ua) ? "Blink" : "WebKit";
  }
  if (/Presto\//.test(ua)) return "Presto";
  return "";
}

const WINDOWS_VERSIONS: Record<string, string> = {
  "10.0": "10 / 11",
  "6.3": "8.1",
  "6.2": "8",
  "6.1": "7",
  "6.0": "Vista",
  "5.2": "XP x64",
  "5.1": "XP",
};

interface OsInfo {
  name: string;
  version: string;
  frozen: boolean;
  atLeast?: boolean;
}

/** OS tokens iOS 26+ browsers freeze to; the real system can be this or any later one. */
const FROZEN_IOS_TOKENS = new Set(["18.6", "18.6.2", "18.7"]);

function detectOs(ua: string): OsInfo {
  const os = (name: string, version = "", frozen = false): OsInfo => ({ name, version, frozen });

  const windowsPhone = ua.match(/Windows Phone(?: OS)? ([\d.]+)/);
  if (windowsPhone) return os("Windows Phone", windowsPhone[1]);

  const windows = ua.match(/Windows NT ([\d.]+)/);
  if (windows) {
    // NT 10.0 is sent by Windows 10 and 11 alike.
    return os("Windows", WINDOWS_VERSIONS[windows[1]] ?? `NT ${windows[1]}`, windows[1] === "10.0");
  }

  const ios = ua.match(/(?:iPhone|CPU) OS ([\d_]+)/);
  if (ios) {
    const name = /iPad/.test(ua) ? "iPadOS" : "iOS";
    const token = ios[1].replace(/_/g, ".");
    // Chrome builds the token from the running system (chromium ios/web/common/user_agent.mm).
    if (/CriOS\//.test(ua)) return os(name, token);
    // Since iOS 26 Safari freezes the OS token at 18.6/18.7; its "Version/26.x" is the
    // real system version (Safari ships with the OS).
    const safari = ua.match(/Version\/(\d+)(\.\d+)?/);
    if (safari && Number(safari[1]) >= 26 && /^18\./.test(token))
      return os(name, `${safari[1]}${safari[2] ?? ""}`);
    // Firefox hard-codes 18_7 (BrowserKit UserAgent.swift) and other apps may carry the
    // frozen token without a Version/26: it only proves "18.6 or later".
    if (FROZEN_IOS_TOKENS.has(token)) return { name, version: token, frozen: true, atLeast: true };
    return os(name, token);
  }
  if (/iPhone|iPad|iPod/.test(ua)) return os("iOS");

  // Chrome's reduced user agent: "Android 10; K" for every Android version.
  if (/Android 10; K[;)]/.test(ua)) return os("Android", "", true);
  const android = ua.match(/Android ([\d.]+)/);
  if (android) return os("Android", android[1]);
  if (/Android/.test(ua)) return os("Android");

  const mac = ua.match(/Mac OS X ([\d_.]+)/);
  if (mac) {
    const version = mac[1].replace(/_/g, ".");
    // Every macOS since Catalina reports 10.15.7 (10.15 in Firefox).
    if (version === "10.15.7" || version === "10.15") return os("macOS", "", true);
    return os("macOS", version);
  }

  const playStation = ua.match(/PlayStation (?:Vita|Portable|\d)/);
  if (playStation) return os(playStation[0]);
  if (/Nintendo (?:Switch|WiiU|3DS)/.test(ua)) return os("Nintendo");
  const harmony = ua.match(/(?:OpenHarmony|HarmonyOS) ?([\d.]*)/);
  if (harmony) return os("HarmonyOS", harmony[1]);
  if (/KAIOS\//.test(ua)) return os("KaiOS");

  if (/CrOS/.test(ua)) return os("ChromeOS");
  const tizen = ua.match(/Tizen(?: ([\d.]+))?/);
  if (tizen) return os("Tizen", tizen[1] ?? "");
  if (/Ubuntu/.test(ua)) return os("Ubuntu Linux");
  if (/Fedora/.test(ua)) return os("Fedora Linux");
  if (/Linux/.test(ua)) return os("Linux");
  if (/FreeBSD/.test(ua)) return os("FreeBSD");

  return os("");
}

function detectDeviceKind(ua: string, known: boolean): DeviceKind {
  if (/Xbox|PlayStation|Nintendo/.test(ua)) return "console";
  // TV before tablet: Android TV boxes send "Android" without "Mobile".
  if (
    /Smart-?TV|AppleTV|GoogleTV|Android TV|BRAVIA|\bAFT[A-Z]|\bTV\b|Web0S|HbbTV|CrKey|Roku/i.test(
      ua,
    )
  )
    return "tv";
  if (/Opera Mini|Opera Mobi/.test(ua)) return "mobile";
  if (/iPad/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) || /Tablet/i.test(ua)) {
    return "tablet";
  }
  if (/Mobi|iPhone|iPod|Windows Phone/.test(ua)) return "mobile";
  return known ? "desktop" : "";
}

function detectArchitecture(ua: string): string {
  // Every Mac says "Intel", and Chromium freezes "Win64; x64" and "Linux x86_64".
  if (/Win64; x64|x86_64|WOW64|amd64/i.test(ua)) return "x86 64-bit";
  if (/arm_64|aarch64|arm64/i.test(ua)) return "ARM 64-bit";
  if (/armv7|armv8l/i.test(ua)) return "ARM 32-bit";
  if (/i686|i386/.test(ua)) return "x86 32-bit";
  return "";
}

function detectModel(ua: string): string {
  const android = ua.match(
    /Android [\d.]+; (?:[a-z]{2}[-_][a-z]{2}; )?([^;)]+?)(?: Build\/[^;)]*)?[;)]/i,
  );
  if (!android) return "";
  const model = android[1].replace(/^SAMSUNG /i, "").trim();
  // "K" is Chrome's reduced placeholder, "Mobile"/"wv" are not models.
  return /^(K|Mobile|Tablet|TV|wv|U|Linux)$/i.test(model) ? "" : model;
}

export function parseUserAgent(userAgent: string): UserAgentResult {
  const ua = (userAgent ?? "").trim().slice(0, MAX_UA_LENGTH);
  if (!ua) return { ...EMPTY };

  const script =
    ua.match(SCRIPT_PATTERN) ?? ua.match(HEADLESS_PATTERN) ?? ua.match(CFNETWORK_PATTERN);
  const bot = script ? null : detectBot(ua);
  const browser = script
    ? { name: script[1], version: script[2] }
    : bot?.name
      ? { name: bot.name, version: bot.version }
      : detectBrowser(ua);
  const os = detectOs(ua);
  const engineName = detectEngine(ua, browser.name);
  const known = Boolean(browser.name || os.name || engineName);
  const deviceKind = script ? "script" : bot ? "bot" : detectDeviceKind(ua, known);

  return {
    browserName: browser.name,
    browserVersion: browser.version,
    engineName,
    osName: os.name,
    osVersion: os.version,
    osFrozen: os.frozen,
    osAtLeast: os.atLeast ?? false,
    deviceType: DEVICE_LABELS[deviceKind],
    deviceKind,
    architecture: detectArchitecture(ua),
    model: detectModel(ua),
    inApp: script || bot ? "" : detectInApp(ua),
  };
}

/** The subset of `navigator.userAgentData.getHighEntropyValues()` this tool reads. */
export interface ClientHints {
  platform?: string;
  platformVersion?: string;
  architecture?: string;
  bitness?: string;
  model?: string;
  mobile?: boolean;
  fullVersionList?: Array<{ brand: string; version: string }>;
  formFactors?: string[];
  wow64?: boolean;
}

/** The hint names to request from `getHighEntropyValues`. */
export const CLIENT_HINT_NAMES = [
  "platformVersion",
  "architecture",
  "bitness",
  "model",
  "fullVersionList",
  "formFactors",
  "wow64",
] as const;

/**
 * Browsers that hide inside Chrome's user agent and give their name only in the brand list
 * of Client Hints.
 */
const HIDDEN_BRANDS: Array<[string, RegExp]> = [
  ["Brave", /^Brave$/],
  ["Microsoft Edge", /^Microsoft Edge$/],
  ["Opera", /^Opera/],
  ["Vivaldi", /^Vivaldi$/],
  ["Yandex Browser", /^(YaBrowser|Yandex)$/],
  ["Samsung Internet", /^Samsung (Internet|Browser)$/],
  ["DuckDuckGo", /^DuckDuckGo$/],
  ["Huawei Browser", /^HuaweiBrowser$/],
  ["Android WebView", /^Android WebView$/],
];

const BRAND_FOR: Record<string, RegExp> = {
  Chrome: /^Google Chrome$/,
  "Microsoft Edge": /^Microsoft Edge$/,
  Opera: /^Opera/,
  "Yandex Browser": /^(YaBrowser|Yandex)$/,
  Brave: /^Brave$/,
  Vivaldi: /^Vivaldi$/,
  "Samsung Internet": /^Samsung (Internet|Browser)$/,
  "Android WebView": /^Android WebView$/,
  DuckDuckGo: /^DuckDuckGo$/,
  "Huawei Browser": /^HuaweiBrowser$/,
};

/** Windows 11 reports platformVersion 13+, Windows 10 reports 1–10, 7/8/8.1 report 0. */
export function windowsFromPlatformVersion(platformVersion: string): string {
  const major = Number.parseInt(platformVersion, 10);
  if (!Number.isFinite(major)) return "";
  if (major >= 13) return "11";
  if (major >= 1) return "10";
  return "7 / 8 / 8.1";
}

function trimVersion(v: string): string {
  // "15.1.0" → "15.1", "14.0.0" → "14"
  return v.replace(/(\.0)+$/, "");
}

/** Platform names of Client Hints in the words of `osName`. */
const HINT_PLATFORMS: Readonly<Record<string, string>> = {
  Windows: "Windows",
  macOS: "macOS",
  Android: "Android",
  Linux: "Linux",
  "Chrome OS": "ChromeOS",
  "Chromium OS": "ChromeOS",
};

/** The system Client Hints name, when it is another one than the string names; else "". */
export function differentHintPlatform(osName: string, hintPlatform: string): string {
  const hinted = Object.hasOwn(HINT_PLATFORMS, hintPlatform) ? HINT_PLATFORMS[hintPlatform] : "";
  if (!hinted || !osName || hinted === osName) return "";
  return hinted === "Linux" && /Linux$/.test(osName) ? "" : hinted;
}

/** Systems a hint can disagree with; a TV or a console has no platform name to compare. */
const HINTED_SYSTEMS = /^(?:Windows|macOS|Android|ChromeOS|iOS|iPadOS|(?:Ubuntu |Fedora )?Linux)$/;

export interface HintedBrowser {
  browserName: string;
  browserVersion: string;
  osName: string;
  osVersion: string;
  architecture: string;
  model: string;
}

/** What Client Hints say on their own, without the string. */
export function describeHints(hints: ClientHints): HintedBrowser {
  const list = hints.fullVersionList ?? [];
  const hidden = HIDDEN_BRANDS.find(([, re]) => list.some((b) => re.test(b.brand)));
  const brand =
    (hidden && list.find((b) => hidden[1].test(b.brand))) ??
    list.find((b) => b.brand === "Google Chrome") ??
    // "Not.A/Brand" and its spellings are noise Chromium adds on purpose.
    list.find((b) => b.brand !== "Chromium" && !/Not.?A.?Brand/i.test(b.brand)) ??
    list.find((b) => b.brand === "Chromium");
  const chromeOr = brand?.brand === "Google Chrome" ? "Chrome" : (brand?.brand ?? "");
  const platform = hints.platform ?? "";
  const osName = Object.hasOwn(HINT_PLATFORMS, platform) ? HINT_PLATFORMS[platform] : platform;
  const pv = hints.platformVersion ?? "";
  let osVersion = trimVersion(pv);
  if (osName === "Windows") osVersion = windowsFromPlatformVersion(pv);
  // Linux answers nothing or the kernel release, which is not a system version.
  else if (osName === "Linux") osVersion = "";
  return {
    browserName: hidden?.[0] ?? chromeOr,
    browserVersion: brand?.version ?? "",
    osName,
    osVersion,
    architecture: hintArchitecture(hints),
    model: hints.model ?? "",
  };
}

/**
 * True when Client Hints cannot belong to the browser the string names: an extension, DevTools
 * or an emulator has replaced the string. Only Chromium has Client Hints, so a Firefox or
 * Safari string next to them is not true, and neither is another operating system.
 */
export function hintsContradict(parsed: UserAgentResult, hints: ClientHints): boolean {
  if (!hints.platform && !hints.fullVersionList?.length) return false;
  if (parsed.engineName && parsed.engineName !== "Blink") return true;
  return (
    HINTED_SYSTEMS.test(parsed.osName) &&
    differentHintPlatform(parsed.osName, hints.platform ?? "") !== ""
  );
}

function hintArchitecture(hints: ClientHints): string {
  const arch = (hints.architecture ?? "").toLowerCase();
  if (!arch) return "";
  const name = arch === "arm" ? "ARM" : arch === "x86" ? "x86" : (hints.architecture ?? "");
  return hints.bitness ? `${name} ${hints.bitness}-bit` : name;
}

/**
 * Replace the frozen parts of the visitor's own user agent with the real values
 * Chromium browsers expose through User-Agent Client Hints. A string the hints contradict
 * (see hintsContradict) is left alone: the two describe different browsers.
 */
export function applyClientHints(result: UserAgentResult, hints: ClientHints): UserAgentResult {
  const out = { ...result };
  if (hintsContradict(result, hints)) return out;
  const platform = hints.platform ?? "";
  const pv = hints.platformVersion ?? "";
  if (pv) {
    // Only the frozen "NT 10.0" (10 or 11) needs the hint; "NT 6.3" is already exactly 8.1.
    if (/windows/i.test(platform) && out.osName === "Windows" && out.osFrozen) {
      const v = windowsFromPlatformVersion(pv);
      if (v) {
        out.osVersion = v;
        out.osFrozen = false;
      }
    } else if (/mac/i.test(platform) && out.osName === "macOS") {
      out.osVersion = trimVersion(pv);
      out.osFrozen = false;
    } else if (/android/i.test(platform) && out.osName === "Android") {
      out.osVersion = trimVersion(pv);
      out.osFrozen = false;
    } else if (/chrome ?os/i.test(platform) && out.osName === "ChromeOS") {
      out.osVersion = pv;
    }
  }
  if (out.browserName === "Chrome") {
    const list = hints.fullVersionList ?? [];
    const hidden = HIDDEN_BRANDS.find(([, re]) => list.some((b) => re.test(b.brand)));
    if (hidden) out.browserName = hidden[0];
    // No vendor at all, only the project: a plain Chromium build.
    else if (
      list.some((b) => b.brand === "Chromium") &&
      !list.some((b) => b.brand === "Google Chrome")
    )
      out.browserName = "Chromium";
  }
  const brand = out.browserName === "Chromium" ? /^Chromium$/ : BRAND_FOR[out.browserName];
  const full = brand && hints.fullVersionList?.find((b) => brand.test(b.brand));
  if (full?.version) out.browserVersion = full.version;
  out.architecture = hintArchitecture(hints) || out.architecture;
  if (hints.model) out.model = hints.model;
  return out;
}

/**
 * iPadOS 13+ Safari sends a Mac user agent by default. A "Mac" with a multi-touch
 * screen is an iPad. Only Safari's own "Version/x" is the iPadOS version: Chrome on an iPad
 * sends a constant "Version/11.1.1" next to CriOS.
 */
export function detectIpadAsMac(
  result: UserAgentResult,
  ua: string,
  maxTouchPoints: number,
): UserAgentResult {
  if (!/Macintosh/.test(ua) || !(maxTouchPoints > 1)) return result;
  const version = result.browserName === "Safari" ? (ua.match(/Version\/([\d.]+)/)?.[1] ?? "") : "";
  return {
    ...result,
    osName: "iPadOS",
    osVersion: version,
    osFrozen: version === "",
    osAtLeast: false,
    deviceKind: "tablet",
    deviceType: DEVICE_LABELS.tablet,
  };
}
