/**
 * The strings current browsers send, built from each vendor's documented format and the
 * stable version of the day.
 *
 * Versions read on 24 November 2026 from chromiumdash.appspot.com (Chrome),
 * edgeupdates.microsoft.com (Edge), product-details.mozilla.org (Firefox) and Apple's Safari
 * release notes. Formats: chromium user_agent_utils.cc and ios/web/common/user_agent.mm,
 * WebKit UserAgentMac.mm / UserAgentIOS.mm, Firefox nsHttpHandler.cpp and firefox-ios
 * UserAgent.swift, Samsung's user-agent-string-format page.
 */

export const UA_VERSIONS_DATE = "2026-11-24";

export const UA_VERSIONS = {
  chrome: 159,
  /** Linux and iPhone were still on the previous milestone that day */
  chromeLinux: 158,
  chromeIos: "158.0.8127.86",
  edge: 158,
  firefox: 161,
  safari: "27.2",
  samsung: 30,
  samsungChromium: 143,
} as const;

export type UaSystem = "windows" | "macos" | "linux" | "chromeos" | "android" | "ios";

export interface UaString {
  id: string;
  browser: string;
  system: UaSystem;
  /** Form factor where one system has several */
  form: "desktop" | "phone" | "tablet" | "webview";
  ua: string;
}

const BLINK = "AppleWebKit/537.36 (KHTML, like Gecko)";
const WEBKIT = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WIN = "Windows NT 10.0; Win64; x64";
const MAC = "Macintosh; Intel Mac OS X 10_15_7";
const LINUX = "X11; Linux x86_64";
const CROS = "X11; CrOS x86_64 14541.0.0";
const ANDROID = "Linux; Android 10; K";

const chromium = (platform: string, major: number, mobile = false, extra = "") =>
  `Mozilla/5.0 (${platform}) ${BLINK} Chrome/${major}.0.0.0 ${mobile ? "Mobile " : ""}Safari/537.36${extra}`;
const firefox = (platform: string, v: number, mobile = false) =>
  `Mozilla/5.0 (${platform}; rv:${v}.0) Gecko/${mobile ? `${v}.0` : "20100101"} Firefox/${v}.0`;
const samsung = (platform: string, mobile: boolean) =>
  `Mozilla/5.0 (${platform}) ${BLINK} SamsungBrowser/${UA_VERSIONS.samsung}.0 Chrome/${UA_VERSIONS.samsungChromium}.0.0.0 ${mobile ? "Mobile " : ""}Safari/537.36`;

const v = UA_VERSIONS;

export const CURRENT_UA_STRINGS: readonly UaString[] = [
  {
    id: "chrome-windows",
    browser: "Chrome",
    system: "windows",
    form: "desktop",
    ua: chromium(WIN, v.chrome),
  },
  {
    id: "chrome-macos",
    browser: "Chrome",
    system: "macos",
    form: "desktop",
    ua: chromium(MAC, v.chrome),
  },
  {
    id: "chrome-linux",
    browser: "Chrome",
    system: "linux",
    form: "desktop",
    ua: chromium(LINUX, v.chromeLinux),
  },
  {
    id: "chrome-chromeos",
    browser: "Chrome",
    system: "chromeos",
    form: "desktop",
    ua: chromium(CROS, v.chromeLinux),
  },
  {
    id: "chrome-android",
    browser: "Chrome",
    system: "android",
    form: "phone",
    ua: chromium(ANDROID, v.chrome, true),
  },
  {
    id: "chrome-android-tablet",
    browser: "Chrome",
    system: "android",
    form: "tablet",
    ua: chromium(ANDROID, v.chrome),
  },
  {
    id: "chrome-ios",
    browser: "Chrome",
    system: "ios",
    form: "phone",
    ua: `Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) ${WEBKIT} CriOS/${v.chromeIos} Mobile/15E148 Safari/604.1`,
  },
  {
    id: "safari-macos",
    browser: "Safari",
    system: "macos",
    form: "desktop",
    ua: `Mozilla/5.0 (${MAC}) ${WEBKIT} Version/${v.safari} Safari/605.1.15`,
  },
  {
    id: "safari-ios",
    browser: "Safari",
    system: "ios",
    form: "phone",
    ua: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ${WEBKIT} Version/${v.safari} Mobile/15E148 Safari/604.1`,
  },
  {
    id: "safari-ipad",
    browser: "Safari",
    system: "ios",
    form: "tablet",
    ua: `Mozilla/5.0 (${MAC}) ${WEBKIT} Version/${v.safari} Safari/605.1.15`,
  },
  {
    id: "firefox-windows",
    browser: "Firefox",
    system: "windows",
    form: "desktop",
    ua: firefox(WIN, v.firefox),
  },
  {
    id: "firefox-macos",
    browser: "Firefox",
    system: "macos",
    form: "desktop",
    ua: firefox("Macintosh; Intel Mac OS X 10.15", v.firefox),
  },
  {
    id: "firefox-linux",
    browser: "Firefox",
    system: "linux",
    form: "desktop",
    ua: firefox(LINUX, v.firefox),
  },
  {
    id: "firefox-android",
    browser: "Firefox",
    system: "android",
    form: "phone",
    ua: firefox("Android 16; Mobile", v.firefox, true),
  },
  {
    id: "firefox-ios",
    browser: "Firefox",
    system: "ios",
    form: "phone",
    ua: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ${WEBKIT} FxiOS/${v.firefox}.0 Mobile/15E148 Safari/604.1`,
  },
  {
    id: "edge-windows",
    browser: "Microsoft Edge",
    system: "windows",
    form: "desktop",
    ua: chromium(WIN, v.edge, false, ` Edg/${v.edge}.0.0.0`),
  },
  {
    id: "edge-macos",
    browser: "Microsoft Edge",
    system: "macos",
    form: "desktop",
    ua: chromium(MAC, v.edge, false, ` Edg/${v.edge}.0.0.0`),
  },
  {
    id: "edge-android",
    browser: "Microsoft Edge",
    system: "android",
    form: "phone",
    ua: chromium(ANDROID, v.edge, true, ` EdgA/${v.edge}.0.0.0`),
  },
  {
    id: "samsung-android",
    browser: "Samsung Internet",
    system: "android",
    form: "phone",
    ua: samsung(ANDROID, true),
  },
  {
    id: "webview-android",
    browser: "Android WebView",
    system: "android",
    form: "webview",
    ua: `Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A.240905.015; wv) ${BLINK} Version/4.0 Chrome/${v.chrome}.0.0.0 Mobile Safari/537.36`,
  },
];

export function uaStringById(id: string): UaString {
  const found = CURRENT_UA_STRINGS.find((s) => s.id === id);
  if (!found) throw new Error(`no such user agent: ${id}`);
  return found;
}
