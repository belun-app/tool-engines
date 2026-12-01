import { detectBot } from "./_ua-bots.js";
import { MAX_UA_LENGTH, parseUserAgent } from "./_ua-parse.js";

/**
 * Splits a user agent into the parts RFC 9110 defines (product/version and comments in
 * parentheses) and says what each one means. Meanings are codes; pages hold the sentences.
 */
export type UaPartCode =
  | "mozilla"
  | "compatible"
  | "windows"
  | "windowsFrozen"
  | "win64"
  | "x64"
  | "wow64"
  | "macintosh"
  | "macVersion"
  | "macFrozen"
  | "x11"
  | "linux"
  | "linuxArch"
  | "distro"
  | "cros"
  | "tizen"
  | "android"
  | "androidFrozen"
  | "modelFrozen"
  | "model"
  | "build"
  | "webview"
  | "ios"
  | "iosSafari"
  | "iosFrozen"
  | "appleDevice"
  | "rv"
  | "formMobile"
  | "formTablet"
  | "formTv"
  | "webkit"
  | "webkitFrozen"
  | "khtml"
  | "geckoTrail"
  | "geckoVersion"
  | "chromeReduced"
  | "chromeFull"
  | "chromeEngine"
  | "browser"
  | "browserHeadless"
  | "safariVersion"
  | "versionCompat"
  | "mobile"
  | "mobileBuild"
  | "safariCompat"
  | "safariReal"
  | "trident"
  | "app"
  | "bot"
  | "url"
  | "locale"
  | "script"
  | "encryption"
  | "product"
  | "unknown";

export interface UaPart {
  /** The piece exactly as it stands in the string */
  text: string;
  code: UaPartCode;
  /** Value for the sentence: a version, a name or a model */
  value: string;
  /** True for the pieces that are the same for everyone and carry no information */
  frozen: boolean;
}

/** Parts beyond this are not explained; real strings have about ten. */
export const MAX_UA_PARTS = 60;

const FROZEN_CODES = new Set<UaPartCode>([
  "mozilla",
  "windowsFrozen",
  "macFrozen",
  "androidFrozen",
  "modelFrozen",
  "iosFrozen",
  "webkitFrozen",
  "khtml",
  "geckoTrail",
  "safariCompat",
  "versionCompat",
  "mobileBuild",
  "compatible",
]);

interface RawPart {
  text: string;
  comment: boolean;
}

/** One pass over the string: products split on spaces, comments on semicolons. */
function splitParts(ua: string): RawPart[] {
  const out: RawPart[] = [];
  let buf = "";
  let depth = 0;
  const push = (comment: boolean) => {
    const text = buf.trim();
    buf = "";
    if (text && out.length < MAX_UA_PARTS) out.push({ text, comment });
  };
  for (const ch of ua) {
    if (ch === "(") {
      if (depth === 0) push(false);
      else buf += ch;
      depth++;
    } else if (ch === ")" && depth > 0) {
      depth--;
      if (depth === 0) push(true);
      else buf += ch;
    } else if (ch === ";" && depth <= 1) {
      push(depth > 0);
    } else if (ch === " " && depth === 0) {
      push(false);
    } else {
      buf += ch;
    }
  }
  push(depth > 0);
  return out;
}

interface Context {
  ua: string;
  browserName: string;
  osVersion: string;
  isIos: boolean;
  isAndroid: boolean;
  isTizen: boolean;
  isFirefox: boolean;
  isChromium: boolean;
  botName: string;
  isScript: boolean;
}

type Meaning = [UaPartCode, string];

function explainComment(text: string, c: Context, index: number): Meaning {
  if (/^KHTML, like Gecko/.test(text)) return ["khtml", ""];
  if (text === "compatible") return ["compatible", ""];
  if (c.botName && text.toLowerCase().includes(c.botName.toLowerCase())) return ["bot", c.botName];
  if (/^\+?(?:https?:\/\/|mailto:)|^\+?[\w.+-]+@[\w.-]+$/i.test(text))
    return ["url", text.replace(/^\+/, "")];
  let m = text.match(/^Windows NT ([\d.]+)$/);
  if (m) return m[1] === "10.0" ? ["windowsFrozen", m[1]] : ["windows", `${m[1]}`];
  if (text === "Win64") return ["win64", ""];
  if (text === "x64") return ["x64", ""];
  if (text === "WOW64") return ["wow64", ""];
  if (text === "Macintosh") return ["macintosh", ""];
  m = text.match(/Mac OS X ([\d_.]+)$/);
  if (m) {
    const v = m[1].replace(/_/g, ".");
    return v === "10.15.7" || v === "10.15" ? ["macFrozen", v] : ["macVersion", v];
  }
  m = text.match(/^CPU (?:iPhone |iPad )?OS ([\d_]+) like Mac OS X$/);
  if (m) {
    const token = m[1].replace(/_/g, ".");
    if (c.osVersion === token && !/^18\.[67]/.test(token)) return ["ios", token];
    if (/CriOS\//.test(c.ua)) return ["ios", token];
    return c.osVersion !== token ? ["iosSafari", c.osVersion] : ["iosFrozen", token];
  }
  if (/^(iPhone|iPad|iPod(?: touch)?)$/.test(text)) return ["appleDevice", text];
  if (text === "X11") return ["x11", ""];
  m = text.match(/^CrOS (\S+)/);
  if (m) return ["cros", m[1]];
  m = text.match(/^Tizen ([\d.]+)$/);
  if (m) return ["tizen", m[1]];
  m = text.match(/^Linux (\S+)$/);
  if (m) return ["linuxArch", m[1]];
  if (/^linux$/i.test(text)) return ["linux", ""];
  if (/^(Ubuntu|Fedora|Debian|Arch Linux)/.test(text)) return ["distro", text];
  m = text.match(/^Android ([\d.]+)$/);
  if (m) {
    return /Android 10; K[;)]/.test(c.ua) ? ["androidFrozen", m[1]] : ["android", m[1]];
  }
  if (text === "K" && c.isAndroid) return ["modelFrozen", ""];
  if (text === "wv") return ["webview", ""];
  m = text.match(/^rv:([\d.]+)$/);
  if (m) return ["rv", m[1]];
  if (text === "Mobile") return ["formMobile", ""];
  if (text === "Tablet") return ["formTablet", ""];
  if (/^(?:SMART-)?TV$/i.test(text)) return ["formTv", ""];
  m = text.match(/^Trident\/([\d.]+)$/);
  if (m) return ["trident", m[1]];
  m = text.match(/^MSIE ([\d.]+)$/);
  if (m) return ["browser", `Internet Explorer ${m[1]}`];
  if (/^[a-z]{2,3}(?:[-_][A-Za-z]{2,4})?$/.test(text)) return ["locale", text];
  if (/^[UIN]$/.test(text)) return ["encryption", text];
  if (c.isAndroid && index > 0) {
    const build = text.match(/^(.*?) ?Build\/(.+)$/);
    if (build) return ["build", build[2]];
    return ["model", text.replace(/^SAMSUNG /i, "")];
  }
  return ["unknown", ""];
}

const BROWSER_TOKENS: Record<string, string> = {
  Edg: "Microsoft Edge",
  EdgA: "Microsoft Edge (Android)",
  EdgiOS: "Microsoft Edge (iOS)",
  Edge: "Microsoft Edge Legacy",
  OPR: "Opera",
  OPT: "Opera Touch",
  OPX: "Opera GX",
  OPiOS: "Opera Mini (iOS)",
  Opera: "Opera",
  SamsungBrowser: "Samsung Internet",
  YaBrowser: "Yandex Browser",
  Vivaldi: "Vivaldi",
  Brave: "Brave",
  UCBrowser: "UC Browser",
  Firefox: "Firefox",
  FxiOS: "Firefox (iOS)",
  CriOS: "Chrome (iOS)",
  DuckDuckGo: "DuckDuckGo",
  Ddg: "DuckDuckGo",
  Silk: "Amazon Silk",
  HuaweiBrowser: "Huawei Browser",
  MiuiBrowser: "Mi Browser",
  QQBrowser: "QQ Browser",
  MQQBrowser: "QQ Browser",
  Whale: "Whale",
  coc_coc_browser: "Coc Coc",
  Focus: "Firefox Focus",
  Klar: "Firefox Klar",
  PaleMoon: "Pale Moon",
  SeaMonkey: "SeaMonkey",
  Electron: "Electron",
  Presto: "Presto",
};

const APP_TOKENS =
  /^(FBAN|FBAV|FB_IAB|\[FBAN|Instagram|musical_ly|BytedanceWebview|Snapchat|LinkedInApp|MicroMessenger|Line|GSA|Telegram-Android)/i;

function explainProduct(text: string, c: Context): Meaning {
  const slash = text.indexOf("/");
  const name = slash < 0 ? text : text.slice(0, slash);
  const version = slash < 0 ? "" : text.slice(slash + 1);
  if (name === "Mozilla") return ["mozilla", version];
  if (c.botName && text.toLowerCase().includes(c.botName.toLowerCase())) return ["bot", c.botName];
  if (c.isScript && text === c.ua.split(" ")[0]) return ["script", name];
  if (name === "HeadlessChrome") return ["browserHeadless", version];
  if (name === "AppleWebKit")
    return version === "537.36" || version === "605.1.15"
      ? ["webkitFrozen", version]
      : ["webkit", version];
  if (name === "Gecko")
    return version === "20100101" ? ["geckoTrail", version] : ["geckoVersion", version];
  if (name === "Chrome" || name === "Chromium") {
    if (c.browserName !== "Chrome" && c.browserName !== "") return ["chromeEngine", version];
    return /\.0\.0\.0$/.test(version)
      ? ["chromeReduced", version.split(".")[0]]
      : ["chromeFull", version];
  }
  if (c.isTizen) {
    // Samsung TVs: "94.0.4606.31/7.0" is Chromium / Tizen, "TV" the kind of device.
    if (/^\d+(?:\.\d+){3,4}$/.test(name)) return ["chromeEngine", name];
    if (text === "TV") return ["formTv", ""];
  }
  if (name === "Version") {
    return c.browserName === "Safari" ? ["safariVersion", version] : ["versionCompat", version];
  }
  if (name === "Mobile") return version ? ["mobileBuild", version] : ["mobile", ""];
  if (name === "Safari")
    return c.browserName === "Safari" ? ["safariReal", version] : ["safariCompat", version];
  if (Object.hasOwn(BROWSER_TOKENS, name))
    return ["browser", `${BROWSER_TOKENS[name]} ${version}`.trim()];
  if (APP_TOKENS.test(name)) return ["app", name.replace(/^\[/, "")];
  if (/^\+?https?:\/\//.test(text)) return ["url", text.replace(/^\+/, "")];
  if (text === "compatible") return ["compatible", ""];
  if (slash > 0 && version) return ["product", name];
  return ["unknown", ""];
}

/** Every part of a user agent, in order, with its meaning. */
export function explainUserAgent(userAgent: string): UaPart[] {
  const ua = (userAgent ?? "").trim().slice(0, MAX_UA_LENGTH);
  if (!ua) return [];
  const parsed = parseUserAgent(ua);
  const c: Context = {
    ua,
    browserName: parsed.browserName,
    osVersion: parsed.osVersion,
    isIos: /iPhone|iPad|iPod/.test(ua),
    isAndroid: /Android/.test(ua),
    isTizen: parsed.osName === "Tizen",
    isFirefox: parsed.browserName === "Firefox",
    isChromium: parsed.engineName === "Blink",
    botName: detectBot(ua)?.name ?? "",
    isScript: parsed.deviceKind === "script",
  };
  let index = 0;
  return splitParts(ua).map(({ text, comment }) => {
    const [code, value] = comment ? explainComment(text, c, index++) : explainProduct(text, c);
    return { text, code, value, frozen: FROZEN_CODES.has(code) };
  });
}
