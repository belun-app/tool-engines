import { describe, expect, it } from "vitest";
import {
  CURRENT_UA_STRINGS,
  DOCUMENTED_BOTS,
  type SelfCheckInput,
  UA_LIST_LIMITS,
  applyClientHints,
  compareWithHints,
  describeHints,
  detectBot,
  detectIpadAsMac,
  explainUserAgent,
  headerFromTrace,
  hintsContradict,
  parseUserAgent,
  parseUserAgentList,
  selfChecks,
  uaStringById,
  userAgentListCsv,
  userAgentOfLine,
  windowsFromPlatformVersion,
} from "./what-is-my-user-agent.js";

// Real-world user-agent strings, published by the browser vendors.
const UA = {
  chromeWin:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  edgeWin:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.91",
  edgeLegacy:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.102 Safari/537.36 Edge/18.17763",
  firefoxWin: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
  firefoxMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0",
  firefoxUbuntu: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0",
  firefoxAndroid: "Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0",
  safariMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15",
  safariIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
  safariIpad:
    "Mozilla/5.0 (iPad; CPU OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
  chromeIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1",
  firefoxIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/121.0 Mobile/15E148 Safari/605.1.15",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.144 Mobile Safari/537.36",
  chromeAndroidTablet:
    "Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.144 Safari/537.36",
  samsung:
    "Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36",
  opera:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 OPR/106.0.0.0",
  yandex:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 YaBrowser/23.11.0.0 Safari/537.36",
  ie11: "Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko",
  ie8: "Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 5.1; Trident/4.0)",
  chromeOs:
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  smartTv:
    "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/76.0.3809.146 TV Safari/537.36",
  windowsPhone:
    "Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1; Microsoft; Lumia 950) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.116 Mobile Safari/537.36 Edge/15.15063",
  operaPresto: "Opera/9.80 (Windows NT 6.1; U; en) Presto/2.12.388 Version/12.16",
};

describe("parseUserAgent", () => {
  it("returns the empty result for empty / whitespace input", () => {
    for (const s of ["", "   \n"]) {
      expect(parseUserAgent(s)).toEqual({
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
      });
    }
  });

  it("parses desktop Chrome on Windows", () => {
    expect(parseUserAgent(UA.chromeWin)).toEqual({
      browserName: "Chrome",
      browserVersion: "120.0.0.0",
      engineName: "Blink",
      osName: "Windows",
      osVersion: "10 / 11",
      osFrozen: true,
      osAtLeast: false,
      deviceType: "Desktop",
      deviceKind: "desktop",
      architecture: "x86 64-bit",
      model: "",
      inApp: "",
    });
  });

  it("detects Chromium forks before Chrome", () => {
    expect(parseUserAgent(UA.edgeWin)).toMatchObject({
      browserName: "Microsoft Edge",
      browserVersion: "120.0.2210.91",
      engineName: "Blink",
    });
    expect(parseUserAgent(UA.opera)).toMatchObject({
      browserName: "Opera",
      browserVersion: "106.0.0.0",
    });
    expect(parseUserAgent(UA.yandex)).toMatchObject({
      browserName: "Yandex Browser",
      browserVersion: "23.11.0.0",
    });
    expect(parseUserAgent(UA.samsung)).toMatchObject({
      browserName: "Samsung Internet",
      browserVersion: "23.0",
      osName: "Android",
      osVersion: "13",
      deviceType: "Mobile",
    });
  });

  it("detects legacy EdgeHTML Edge", () => {
    expect(parseUserAgent(UA.edgeLegacy)).toMatchObject({
      browserName: "Microsoft Edge",
      browserVersion: "18.17763",
      engineName: "EdgeHTML",
    });
  });

  it("parses Firefox on Windows, macOS, Ubuntu and Android", () => {
    expect(parseUserAgent(UA.firefoxWin)).toMatchObject({
      browserName: "Firefox",
      browserVersion: "121.0",
      engineName: "Gecko",
      osName: "Windows",
    });
    // every macOS since Catalina sends 10.15: a placeholder, not the real version
    expect(parseUserAgent(UA.firefoxMac)).toMatchObject({
      osName: "macOS",
      osVersion: "",
      osFrozen: true,
    });
    expect(parseUserAgent(UA.firefoxUbuntu)).toMatchObject({
      osName: "Ubuntu Linux",
      deviceType: "Desktop",
    });
    expect(parseUserAgent(UA.firefoxAndroid)).toMatchObject({
      engineName: "Gecko",
      osName: "Android",
      osVersion: "14",
      deviceType: "Mobile",
    });
  });

  it("parses Safari on macOS, iPhone and iPad", () => {
    expect(parseUserAgent(UA.safariMac)).toMatchObject({
      browserName: "Safari",
      browserVersion: "17.2",
      engineName: "WebKit",
      osName: "macOS",
      osVersion: "",
      osFrozen: true,
      deviceType: "Desktop",
    });
    expect(parseUserAgent(UA.safariIphone)).toMatchObject({
      browserName: "Safari",
      osName: "iOS",
      osVersion: "17.2",
      deviceType: "Mobile",
    });
    expect(parseUserAgent(UA.safariIpad)).toMatchObject({
      osName: "iPadOS",
      osVersion: "17.2",
      deviceType: "Tablet",
    });
  });

  it("reports WebKit for Chrome and Firefox on iOS", () => {
    expect(parseUserAgent(UA.chromeIos)).toMatchObject({
      browserName: "Chrome",
      browserVersion: "120.0.6099.119",
      engineName: "WebKit",
      osName: "iOS",
    });
    expect(parseUserAgent(UA.firefoxIos)).toMatchObject({
      browserName: "Firefox",
      engineName: "WebKit",
    });
  });

  it("tells Android phones from Android tablets by the Mobile token", () => {
    expect(parseUserAgent(UA.chromeAndroid).deviceType).toBe("Mobile");
    expect(parseUserAgent(UA.chromeAndroidTablet).deviceType).toBe("Tablet");
  });

  it("maps Windows NT versions and falls back to NT x.y", () => {
    expect(parseUserAgent(UA.ie11)).toMatchObject({
      browserName: "Internet Explorer",
      browserVersion: "11.0",
      engineName: "Trident",
      osVersion: "7",
    });
    expect(parseUserAgent(UA.ie8)).toMatchObject({
      browserName: "Internet Explorer",
      browserVersion: "8.0",
      osVersion: "XP",
    });
    expect(parseUserAgent("Mozilla/5.0 (Windows NT 4.0)").osVersion).toBe("NT 4.0");
  });

  it("detects ChromeOS, Windows Phone, Smart TVs and bots", () => {
    expect(parseUserAgent(UA.chromeOs).osName).toBe("ChromeOS");
    expect(parseUserAgent(UA.windowsPhone)).toMatchObject({
      osName: "Windows Phone",
      osVersion: "10.0",
      deviceType: "Mobile",
    });
    expect(parseUserAgent(UA.smartTv)).toMatchObject({ osName: "Tizen", deviceType: "Smart TV" });
    expect(parseUserAgent(UA.googlebot).deviceType).toBe("Bot / Crawler");
  });

  it("returns blanks rather than throwing on garbage", () => {
    const r = parseUserAgent("lorem ipsum 42");
    expect(r.browserName).toBe("");
    expect(r.osName).toBe("");
    expect(r.engineName).toBe("");
    // nothing recognised: no device type rather than a made-up "Desktop"
    expect(r.deviceType).toBe("");
    expect(() => parseUserAgent("Привет 👋 \u0000")).not.toThrow();
  });

  it("detects Presto for old Opera", () => {
    expect(parseUserAgent(UA.operaPresto)).toMatchObject({
      browserName: "Opera",
      engineName: "Presto",
    });
  });

  it("reports the real version for Opera 10+ (Version/12.16)", () => {
    expect(parseUserAgent(UA.operaPresto).browserVersion).toBe("12.16");
  });
});

describe("bots, scripts and odd devices", () => {
  it("does not take a CUBOT phone for a bot", () => {
    const r = parseUserAgent(
      "Mozilla/5.0 (Linux; Android 11; CUBOT_X50) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    );
    expect(r).toMatchObject({ deviceKind: "mobile", osVersion: "11", model: "CUBOT_X50" });
  });

  it("names crawlers", () => {
    expect(parseUserAgent(UA.googlebot)).toMatchObject({
      deviceKind: "bot",
      browserName: "Googlebot",
      browserVersion: "2.1",
    });
    expect(
      parseUserAgent("Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)"),
    ).toMatchObject({
      deviceKind: "bot",
      browserName: "YandexBot",
    });
  });

  it("reports command-line clients and headless browsers as scripts", () => {
    expect(parseUserAgent("curl/8.4.0")).toMatchObject({
      deviceKind: "script",
      browserName: "curl",
      browserVersion: "8.4.0",
    });
    expect(parseUserAgent("python-requests/2.31.0").deviceKind).toBe("script");
    const headless = parseUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
    );
    expect(headless).toMatchObject({ deviceKind: "script", browserName: "HeadlessChrome" });
  });

  it("does not call unrecognised text a desktop", () => {
    expect(parseUserAgent("hello world")).toMatchObject({ deviceKind: "", deviceType: "" });
  });

  it("parses Opera Mini as a phone browser", () => {
    expect(
      parseUserAgent(
        "Opera/9.80 (Android; Opera Mini/36.2.2254/119.132; U; id) Presto/2.12.423 Version/12.16",
      ),
    ).toMatchObject({ browserName: "Opera Mini", deviceKind: "mobile" });
  });

  it("checks TVs before tablets (Android TV has no Mobile token)", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Linux; Android 9; BRAVIA 4K UR2 Build/PTT1.190515.001.S52) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Safari/537.36",
      ).deviceKind,
    ).toBe("tv");
  });

  it("marks Chrome's reduced Android 10; K as a placeholder", () => {
    const r = parseUserAgent(
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    );
    expect(r).toMatchObject({ osName: "Android", osVersion: "", osFrozen: true, model: "" });
  });

  it("reads iOS 26 from Safari's Version token when the OS token is frozen at 18.6", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
      ),
    ).toMatchObject({
      osName: "iOS",
      osVersion: "26.0",
      osAtLeast: false,
      browserVersion: "26.0",
    });
    // iOS 18 itself keeps its token
    expect(parseUserAgent(UA.safariIphone).osVersion).toBe("17.2");
  });

  it("marks a frozen 18.6/18.7 iOS token without Version/26 as a lower bound", () => {
    const firefoxIos =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/143.0 Mobile/15E148 Safari/605.1.15";
    expect(parseUserAgent(firefoxIos)).toMatchObject({ osVersion: "18.7", osAtLeast: true });
    const webView =
      "Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
    expect(parseUserAgent(webView)).toMatchObject({
      osName: "iPadOS",
      osVersion: "18.6",
      osAtLeast: true,
    });
    // Other iOS tokens are exact
    expect(parseUserAgent(UA.chromeIos)).toMatchObject({ osVersion: "17.2", osAtLeast: false });
    expect(
      parseUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/137.0 Mobile/15E148 Safari/604.1",
      ),
    ).toMatchObject({ osVersion: "18.5", osAtLeast: false });
  });

  it("takes Chrome's iOS token as exact: it is built from the running system", () => {
    // chromium ios/web/common/user_agent.mm: OSVersion() reads the real system version
    for (const [token, version] of [
      ["18_6", "18.6"],
      ["26_0_0", "26.0.0"],
      ["27_2", "27.2"],
    ]) {
      expect(
        parseUserAgent(
          `Mozilla/5.0 (iPhone; CPU iPhone OS ${token} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158.0.8127.86 Mobile/15E148 Safari/604.1`,
        ),
      ).toMatchObject({ browserName: "Chrome", osVersion: version, osAtLeast: false });
    }
  });

  it("names the in-app browser and the WebView behind it", () => {
    const insta = parseUserAgent(
      "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 Instagram 361.0.0.46.88 Android",
    );
    expect(insta).toMatchObject({
      browserName: "Android WebView",
      browserVersion: "131.0.6778.39",
      engineName: "Blink",
      inApp: "Instagram",
      model: "SM-S918B",
    });
    const facebook = parseUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.0.0]",
    );
    expect(facebook).toMatchObject({ browserName: "iOS WebView", inApp: "Facebook" });
    expect(parseUserAgent(UA.chromeWin).inApp).toBe("");
    expect(parseUserAgent(UA.safariIphone)).toMatchObject({ browserName: "Safari", inApp: "" });
  });

  it("reads the reduced WebView string Google announced", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.0.0 Mobile Safari/537.36",
      ),
    ).toMatchObject({
      browserName: "Android WebView",
      osVersion: "",
      osFrozen: true,
      model: "",
      deviceKind: "mobile",
    });
  });

  it("recognises consoles, HarmonyOS and app network clients", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (PlayStation; PlayStation 5/8.00) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Safari/605.1.15",
      ),
    ).toMatchObject({ osName: "PlayStation 5", deviceKind: "console" });
    expect(
      parseUserAgent("Dalvik/2.1.0 (Linux; U; Android 14; Pixel 8 Build/UQ1A.240105.004)"),
    ).toMatchObject({ browserName: "Dalvik", deviceKind: "script", osVersion: "14" });
    expect(parseUserAgent("MyApp/12 CFNetwork/1410.1 Darwin/22.6.0")).toMatchObject({
      browserName: "MyApp",
      browserVersion: "12",
      deviceKind: "script",
    });
  });

  it("parses a huge pasted string (patterns without nested quantifiers)", () => {
    // With quadratic backtracking 300 000 characters would not finish within the test
    // timeout; the result itself must stay a plain parse of the known tokens.
    const junk = `Mozilla/5.0 Trident/7.0 Version/1.0 ${"x".repeat(300_000)}`;
    const r = parseUserAgent(junk);
    expect(typeof r.browserName).toBe("string");
    expect(parseUserAgent(junk)).toEqual(r);
  });
});

describe("Client Hints", () => {
  const chromeWin = () => parseUserAgent(UA.chromeWin);

  it("maps the Windows platformVersion to 10 or 11", () => {
    expect(windowsFromPlatformVersion("15.0.0")).toBe("11");
    expect(windowsFromPlatformVersion("13.0.0")).toBe("11");
    expect(windowsFromPlatformVersion("10.0.0")).toBe("10");
    expect(windowsFromPlatformVersion("0.3.0")).toBe("7 / 8 / 8.1");
    expect(windowsFromPlatformVersion("")).toBe("");
  });

  it("replaces frozen OS versions and the reduced browser version", () => {
    const r = applyClientHints(chromeWin(), {
      platform: "Windows",
      platformVersion: "15.0.0",
      architecture: "x86",
      bitness: "64",
      fullVersionList: [
        { brand: "Not_A Brand", version: "8.0.0.0" },
        { brand: "Google Chrome", version: "120.0.6099.130" },
      ],
    });
    expect(r).toMatchObject({
      osVersion: "11",
      osFrozen: false,
      browserVersion: "120.0.6099.130",
      architecture: "x86 64-bit",
    });
    const mac = applyClientHints(parseUserAgent(uaStringById("chrome-macos").ua), {
      platform: "macOS",
      platformVersion: "15.1.0",
      architecture: "arm",
      bitness: "64",
    });
    expect(mac).toMatchObject({ osVersion: "15.1", osFrozen: false, architecture: "ARM 64-bit" });
    const android = applyClientHints(
      parseUserAgent(
        "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      ),
      { platform: "Android", platformVersion: "14.0.0", model: "Pixel 8" },
    );
    expect(android).toMatchObject({ osVersion: "14", model: "Pixel 8" });
  });

  it("keeps an exact Windows version (NT 6.x) instead of the vague 7 / 8 / 8.1 hint", () => {
    const win81 = parseUserAgent(
      "Mozilla/5.0 (Windows NT 6.3; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36",
    );
    expect(win81).toMatchObject({ osName: "Windows", osVersion: "8.1", osFrozen: false });
    const r = applyClientHints(win81, { platform: "Windows", platformVersion: "0.3.0" });
    expect(r).toMatchObject({ osVersion: "8.1", osFrozen: false });
    // NT 10.0 is still resolved from the hint
    expect(
      applyClientHints(chromeWin(), { platform: "Windows", platformVersion: "10.0.0" }).osVersion,
    ).toBe("10");
  });

  it("ignores hints for another platform and empty hints", () => {
    expect(applyClientHints(chromeWin(), {})).toEqual(chromeWin());
    expect(
      applyClientHints(chromeWin(), { platform: "macOS", platformVersion: "15.0.0" }).osVersion,
    ).toBe("10 / 11");
  });
});

describe("a string that Client Hints contradict", () => {
  const windowsHints = {
    platform: "Windows",
    platformVersion: "10.0.0",
    architecture: "x86",
    bitness: "64",
    model: "",
    fullVersionList: [
      { brand: "Chromium", version: "158.0.8127.18" },
      { brand: "Not.A/Brand", version: "24.0.0.0" },
      { brand: "Google Chrome", version: "158.0.8127.18" },
    ],
  };
  const firefoxMac = () => parseUserAgent(uaStringById("firefox-macos").ua);

  it("is not mixed with the hints: no macOS 10, no processor of the real machine", () => {
    // An extension changes only the string; an emulator makes the platform agree as well.
    for (const hints of [
      windowsHints,
      { ...windowsHints, platform: "macOS", platformVersion: "10" },
    ]) {
      expect(hintsContradict(firefoxMac(), hints)).toBe(true);
      expect(applyClientHints(firefoxMac(), hints)).toEqual(firefoxMac());
    }
    const chromeMac = parseUserAgent(uaStringById("chrome-macos").ua);
    expect(applyClientHints(chromeMac, { ...windowsHints, model: "X" })).toEqual(chromeMac);
    const ios = parseUserAgent(uaStringById("safari-ios").ua);
    expect(hintsContradict(ios, windowsHints)).toBe(true);
    const bot = parseUserAgent(DOCUMENTED_BOTS.find((b) => b.name === "Googlebot")?.sample ?? "");
    expect(hintsContradict(bot, windowsHints)).toBe(true);
  });

  it("stands next to the hints in the table, never as 'same'", () => {
    expect(compareWithHints(firefoxMac(), windowsHints)).toEqual([
      {
        field: "browser",
        said: `Firefox ${firefoxMac().browserVersion}`,
        real: "Chrome 158.0.8127.18",
        same: false,
      },
      { field: "os", said: "macOS", real: "Windows 10", same: false },
      { field: "architecture", said: "", real: "x86 64-bit", same: false },
    ]);
  });

  it("finds no contradiction where there is none", () => {
    const agrees = (ua: string, platform: string, list = windowsHints.fullVersionList) =>
      !hintsContradict(parseUserAgent(ua), { platform, fullVersionList: list });
    expect(agrees(UA.chromeWin, "Windows")).toBe(true);
    expect(agrees(uaStringById("chrome-chromeos").ua, "Chrome OS")).toBe(true);
    expect(agrees(uaStringById("chrome-linux").ua, "Linux")).toBe(true);
    expect(agrees("Mozilla/5.0 (X11; Ubuntu; Linux x86_64) Chrome/158.0.0.0", "Linux")).toBe(true);
    expect(agrees(uaStringById("webview-android").ua, "Android")).toBe(true);
    // A platform name nobody has documented is no proof of anything.
    expect(agrees(UA.chromeWin, "Unknown")).toBe(true);
    expect(agrees("Tizen 8.0 Chrome/108.0.5359.1 TV Safari/537.36", "Linux")).toBe(true);
    // Firefox and Safari: no hints at all.
    expect(hintsContradict(firefoxMac(), {})).toBe(false);
    expect(hintsContradict(firefoxMac(), { platform: "", fullVersionList: [] })).toBe(false);
  });

  it("describes the hints on their own", () => {
    expect(describeHints(windowsHints)).toMatchObject({
      browserName: "Chrome",
      osName: "Windows",
      osVersion: "10",
    });
    expect(
      describeHints({
        platform: "Chrome OS",
        platformVersion: "16093.0.0",
        fullVersionList: [
          { brand: "Not)A;Brand", version: "8.0.0.0" },
          { brand: "Brave", version: "158.1.80.10" },
        ],
      }),
    ).toMatchObject({ browserName: "Brave", browserVersion: "158.1.80.10", osName: "ChromeOS" });
    expect(describeHints({ platform: "Linux", platformVersion: "6.8.0" }).osVersion).toBe("");
    expect(describeHints({})).toMatchObject({ browserName: "", osName: "", osVersion: "" });
  });
});

describe("Samsung TVs", () => {
  // developer.samsung.com/smarttv: Retrieving Platform Information, table 2.
  const tv = (tizen: string, engine: string, product: string) =>
    `Mozilla/5.0 (SMART-TV; LINUX; Tizen ${tizen}) AppleWebKit/${engine} (KHTML, like Gecko) ${product} TV Safari/${engine}`;

  it("are named with their system and engine", () => {
    for (const [tizen, engine, product, name] of [
      ["10.0", "537.36", "130.0.6723.116/10.0", "Blink"],
      ["7.0", "537.36", "94.0.4606.31/7.0", "Blink"],
      ["5.5", "537.36", "69.0.3497.106.1/5.5", "Blink"],
      ["5.0", "537.36", "Version/5.0", "Blink"],
      ["3.0", "538.1", "Version/3.0", "Blink"],
      ["2.4.0", "538.1", "Version/2.4.0", "WebKit"],
    ])
      expect(parseUserAgent(tv(tizen, engine, product)), tizen).toMatchObject({
        browserName: "Samsung TV browser",
        browserVersion: "",
        engineName: name,
        osName: "Tizen",
        osVersion: tizen,
        deviceKind: "tv",
      });
    expect(parseUserAgent(UA.smartTv).browserName).toBe("Samsung Internet");
  });

  it("every part has a meaning", () => {
    const parts = explainUserAgent(tv("7.0", "537.36", "94.0.4606.31/7.0"));
    expect(parts.map((p) => p.code)).toEqual([
      "mozilla",
      "formTv",
      "linux",
      "tizen",
      "webkitFrozen",
      "khtml",
      "chromeEngine",
      "formTv",
      "safariCompat",
    ]);
    expect(parts[6].value).toBe("94.0.4606.31");
  });
});

describe("browsers that hide behind Chrome's string", () => {
  const brands = (...names: string[]) => names.map((brand) => ({ brand, version: "158.1.80.10" }));

  it("takes the name from the brand list", () => {
    for (const [brand, name] of [
      ["Brave", "Brave"],
      ["Vivaldi", "Vivaldi"],
      ["Samsung Browser", "Samsung Internet"],
      ["Android WebView", "Android WebView"],
    ]) {
      const r = applyClientHints(parseUserAgent(UA.chromeWin), {
        fullVersionList: brands("Chromium", brand),
      });
      expect(r).toMatchObject({ browserName: name, browserVersion: "158.1.80.10" });
    }
  });

  it("calls a build without a vendor Chromium, and leaves Chrome alone", () => {
    expect(
      applyClientHints(parseUserAgent(UA.chromeWin), {
        fullVersionList: brands("Not)A;Brand", "Chromium"),
      }).browserName,
    ).toBe("Chromium");
    expect(
      applyClientHints(parseUserAgent(UA.chromeWin), {
        fullVersionList: brands("Chromium", "Google Chrome"),
      }).browserName,
    ).toBe("Chrome");
    expect(applyClientHints(parseUserAgent(UA.chromeWin), {}).browserName).toBe("Chrome");
  });
});

describe("detectIpadAsMac", () => {
  it("does not take Chrome's constant Version/11.1.1 for the iPadOS version", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158 Version/11.1.1 Safari/605.1.15";
    expect(detectIpadAsMac(parseUserAgent(ua), ua, 5)).toMatchObject({
      browserName: "Chrome",
      osName: "iPadOS",
      osVersion: "",
      osFrozen: true,
    });
  });

  it("turns a touch-screen Mac into iPadOS on a tablet", () => {
    const r = detectIpadAsMac(parseUserAgent(UA.safariMac), UA.safariMac, 5);
    expect(r).toMatchObject({ osName: "iPadOS", osVersion: "17.2", deviceKind: "tablet" });
  });

  it("leaves a real Mac (no touch) alone", () => {
    expect(detectIpadAsMac(parseUserAgent(UA.safariMac), UA.safariMac, 0).osName).toBe("macOS");
  });
});

describe("detectBot", () => {
  it("names every documented crawler from its own sample", () => {
    expect(DOCUMENTED_BOTS.length).toBeGreaterThan(15);
    for (const bot of DOCUMENTED_BOTS) {
      // Anthropic publishes names; the token is enough to recognise the crawler.
      expect(Boolean(bot.sample) !== Boolean(bot.nameOnly), bot.name).toBe(true);
      const sample = bot.sample ?? `Mozilla/5.0 (compatible; ${bot.name}/1.0)`;
      const found = detectBot(sample);
      expect(found?.name, bot.name).toBe(bot.name);
      expect(found?.info?.owner, bot.name).toBe(bot.owner);
      const parsed = parseUserAgent(sample);
      expect(parsed.deviceKind, bot.name).toBe("bot");
      expect(parsed.browserName, bot.name).toBe(bot.name);
    }
  });

  it("lists all four Anthropic agents, each with a list of addresses", () => {
    const rows = DOCUMENTED_BOTS.filter((b) => b.owner === "Anthropic");
    expect(rows.map((b) => [b.name, b.purpose])).toEqual([
      ["ClaudeBot", "ai-training"],
      ["Claude-SearchBot", "ai-search"],
      ["Claude-User", "ai-user"],
      ["Claude-Agent", "ai-user"],
    ]);
    for (const b of rows) expect(b.ipList, b.name).toMatch(/^https:\/\/claude\.com\//);
  });

  it("names Telegram, not X, for the preview string that mentions TwitterBot", () => {
    const ua = "TelegramBot (like TwitterBot)";
    expect(detectBot(ua)).toMatchObject({ name: "TelegramBot", info: { owner: "Telegram" } });
    expect(parseUserAgent(ua)).toMatchObject({ deviceKind: "bot", browserName: "TelegramBot" });
    expect(detectBot("Twitterbot/1.0")).toMatchObject({ name: "Twitterbot", info: { owner: "X" } });
  });

  it("recognises fetchers without the word bot", () => {
    for (const [ua, name] of [
      [
        "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +x)",
        "Claude-User",
      ],
      ["meta-externalagent/1.1 (+https://developers.facebook.com/x)", "meta-externalagent"],
      ["WhatsApp/2.23.20.0", "WhatsApp"],
      ["Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)", "Google-InspectionTool"],
    ])
      expect(detectBot(ua)?.name).toBe(name);
  });

  it("names the other Yandex robots by their link", () => {
    expect(
      detectBot("Mozilla/5.0 (compatible; YandexBlogs/0.99; robot; +http://yandex.com/bots)"),
    ).toMatchObject({ name: "YandexBlogs", version: "0.99", info: { owner: "Yandex" } });
  });

  it("keeps unknown bots, browsers and the CUBOT phones apart", () => {
    expect(detectBot("MyShopBot/3.1 (+https://example.com)")).toEqual({
      name: "MyShopBot",
      version: "3.1",
      info: null,
    });
    expect(detectBot(UA.chromeWin)).toBeNull();
    expect(detectBot("CUBOT_X50")).toBeNull();
    // the Yandex browser is not a robot
    expect(detectBot(UA.yandex)).toBeNull();
  });
});

describe("explainUserAgent", () => {
  it("explains Chrome on Windows part by part, in order", () => {
    const parts = explainUserAgent(uaStringById("chrome-windows").ua);
    expect(parts.map((p) => [p.text, p.code])).toEqual([
      ["Mozilla/5.0", "mozilla"],
      ["Windows NT 10.0", "windowsFrozen"],
      ["Win64", "win64"],
      ["x64", "x64"],
      ["AppleWebKit/537.36", "webkitFrozen"],
      ["KHTML, like Gecko", "khtml"],
      ["Chrome/159.0.0.0", "chromeReduced"],
      ["Safari/537.36", "safariCompat"],
    ]);
    expect(parts.find((p) => p.code === "chromeReduced")?.value).toBe("159");
    expect(parts.filter((p) => p.frozen).map((p) => p.code)).toEqual([
      "mozilla",
      "windowsFrozen",
      "webkitFrozen",
      "khtml",
      "safariCompat",
    ]);
  });

  it("separates the frozen iOS token from the real Safari version", () => {
    const codes = explainUserAgent(uaStringById("safari-ios").ua).map((p) => [p.code, p.value]);
    expect(codes).toContainEqual(["appleDevice", "iPhone"]);
    expect(codes).toContainEqual(["iosSafari", "27.2"]);
    expect(codes).toContainEqual(["safariVersion", "27.2"]);
    const chrome = explainUserAgent(uaStringById("chrome-ios").ua).map((p) => [p.code, p.value]);
    expect(chrome).toContainEqual(["ios", "27.2"]);
    const firefox = explainUserAgent(uaStringById("firefox-ios").ua).map((p) => p.code);
    expect(firefox).toContain("iosFrozen");
  });

  it("tells Chrome's placeholder from a real Android version and model", () => {
    const chrome = explainUserAgent(uaStringById("chrome-android").ua).map((p) => p.code);
    expect(chrome).toContain("androidFrozen");
    expect(chrome).toContain("modelFrozen");
    const webview = explainUserAgent(uaStringById("webview-android").ua);
    expect(webview.map((p) => p.code)).toEqual(
      expect.arrayContaining(["android", "build", "webview", "versionCompat", "chromeEngine"]),
    );
    const firefox = explainUserAgent(uaStringById("firefox-android").ua);
    expect(firefox.map((p) => [p.code, p.value])).toContainEqual(["android", "16"]);
    expect(firefox.map((p) => p.code)).toContain("formMobile");
  });

  it("marks the crawler and its link", () => {
    const parts = explainUserAgent(UA.googlebot);
    expect(parts.map((p) => p.code)).toEqual(["mozilla", "compatible", "bot", "url"]);
    expect(parts[3].value).toBe("http://www.google.com/bot.html");
  });

  it("explains every part of every current string", () => {
    for (const s of CURRENT_UA_STRINGS)
      for (const p of explainUserAgent(s.ua))
        expect(p.code, `${s.id}: ${p.text}`).not.toBe("unknown");
  });

  it("loses no text but brackets, spaces and semicolons", () => {
    for (const s of CURRENT_UA_STRINGS) {
      const bare = (t: string) => t.replace(/[();\s]/g, "");
      expect(
        bare(
          explainUserAgent(s.ua)
            .map((p) => p.text)
            .join(""),
        ),
      ).toBe(bare(s.ua));
    }
  });

  it("survives empty input, unbalanced brackets and a flood of parts", () => {
    expect(explainUserAgent("")).toEqual([]);
    expect(explainUserAgent("a) b (c (d").length).toBeGreaterThan(0);
    expect(explainUserAgent("(".repeat(5000)).length).toBeLessThanOrEqual(60);
    expect(explainUserAgent("a ".repeat(5000)).length).toBe(60);
    expect(explainUserAgent("constructor/1 toString/2")[0].code).toBe("product");
  });
});

describe("current strings", () => {
  it("parse back to the browser, system and device they are listed under", () => {
    const os: Record<string, RegExp> = {
      windows: /^Windows$/,
      macos: /^macOS$/,
      linux: /^Linux$/,
      chromeos: /^ChromeOS$/,
      android: /^Android$/,
      ios: /^iOS$/,
    };
    for (const s of CURRENT_UA_STRINGS) {
      const r = parseUserAgent(s.ua);
      expect(r.browserName, s.id).toBe(s.browser);
      // an iPad asks for desktop sites, so its string is a Mac's
      if (s.id === "safari-ipad") expect(r.osName).toBe("macOS");
      else expect(r.osName, s.id).toMatch(os[s.system]);
      if (s.form === "phone" || s.form === "webview") expect(r.deviceKind, s.id).toBe("mobile");
      if (s.form === "desktop") expect(r.deviceKind, s.id).toBe("desktop");
    }
    expect(new Set(CURRENT_UA_STRINGS.map((s) => s.id)).size).toBe(CURRENT_UA_STRINGS.length);
    expect(() => uaStringById("nope")).toThrow();
  });
});

describe("compareWithHints", () => {
  it("lists what the string hides", () => {
    const rows = compareWithHints(parseUserAgent(UA.chromeWin), {
      platform: "Windows",
      platformVersion: "19.0.0",
      architecture: "arm",
      bitness: "64",
      formFactors: ["Desktop"],
      fullVersionList: [{ brand: "Google Chrome", version: "120.0.6099.130" }],
    });
    expect(rows).toEqual([
      { field: "browser", said: "Chrome 120.0.0.0", real: "Chrome 120.0.6099.130", same: false },
      { field: "os", said: "Windows 10 / 11", real: "Windows 11", same: false },
      { field: "architecture", said: "x86 64-bit", real: "ARM 64-bit", same: false },
      { field: "formFactor", said: "", real: "Desktop", same: false },
    ]);
  });

  it("marks what matches", () => {
    const rows = compareWithHints(parseUserAgent(UA.chromeWin), {
      architecture: "x86",
      bitness: "64",
    });
    expect(rows.find((r) => r.field === "architecture")).toMatchObject({ same: true });
    expect(rows.find((r) => r.field === "browser")).toMatchObject({ real: "" });
  });
});

describe("selfChecks", () => {
  const input = (ua: string, over: Partial<SelfCheckInput> = {}): SelfCheckInput => ({
    ua,
    parsed: parseUserAgent(ua),
    header: ua,
    platform: "Win32",
    hintPlatform: "",
    hintBrands: [],
    maxTouchPoints: 0,
    webdriver: false,
    gecko: false,
    ...over,
  });
  const codes = (i: SelfCheckInput) => selfChecks(i).map((c) => c.code);

  it("is all green for an ordinary Chrome", () => {
    const list = selfChecks(
      input(UA.chromeWin, {
        hintPlatform: "Windows",
        hintBrands: [{ brand: "Chromium", version: "120" }],
      }),
    );
    expect(list.map((c) => c.code)).toEqual([
      "headerSame",
      "platformSame",
      "engineSame",
      "versionSame",
      "automationOff",
    ]);
    expect(list.every((c) => c.level === "ok")).toBe(true);
  });

  it("catches a string changed only in JavaScript or only in the header", () => {
    expect(codes(input(UA.chromeWin, { header: UA.edgeWin }))).toContain("headerDiffers");
    expect(codes(input(UA.chromeWin, { header: null }))).toContain("headerUnknown");
  });

  it("catches a foreign system, engine and version", () => {
    expect(codes(input(UA.safariIphone, { platform: "Win32" }))).toContain("platformDiffers");
    expect(codes(input(UA.chromeWin, { hintPlatform: "macOS" }))).toContain("platformDiffers");
    expect(codes(input(UA.firefoxWin, { gecko: false }))).toContain("engineDiffers");
    expect(codes(input(UA.chromeWin, { gecko: true }))).toContain("engineDiffers");
    // Client Hints exist only in Chromium, so a Safari string next to them is not Safari
    expect(
      selfChecks(
        input(UA.safariMac, {
          platform: "MacIntel",
          hintPlatform: "macOS",
          hintBrands: [{ brand: "Chromium", version: "158" }],
        }),
      ).find((c) => c.code === "engineDiffers"),
    ).toMatchObject({ said: "WebKit", actual: "Blink" });
    expect(
      codes(input(UA.chromeWin, { hintBrands: [{ brand: "Chromium", version: "158" }] })),
    ).toContain("versionDiffers");
    expect(codes(input(UA.chromeWin, { webdriver: true }))).toContain("automationOn");
  });

  it("does not call normal setups fake", () => {
    expect(codes(input(UA.safariMac, { platform: "MacIntel", maxTouchPoints: 5 }))).toContain(
      "ipadAsMac",
    );
    expect(
      codes(
        input(
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          {
            platform: "Linux armv81",
            maxTouchPoints: 5,
            hintPlatform: "Android",
          },
        ),
      ),
    ).toContain("desktopSite");
    expect(codes(input(UA.chromeAndroid, { platform: "Linux armv81" }))).toContain("platformSame");
    expect(codes(input(UA.firefoxUbuntu, { platform: "Linux x86_64", gecko: true }))).toEqual([
      "headerSame",
      "platformSame",
      "engineSame",
      "automationOff",
    ]);
    expect(
      codes(input(UA.chromeOs, { platform: "Linux x86_64", hintPlatform: "Chrome OS" })),
    ).toContain("platformSame");
    // Firefox on iPhone is WebKit by Apple's rules, and its string says so
    expect(codes(input(UA.firefoxIos, { platform: "iPhone" }))).toContain("engineSame");
    expect(codes(input(UA.safariIphone, { platform: "iPhone" }))).toContain("platformSame");
  });

  it("reads the header out of the trace", () => {
    expect(headerFromTrace("fl=1\nh=belun.app\nuag=curl/7.82.0\r\ncolo=ARN")).toBe("curl/7.82.0");
    expect(headerFromTrace("fl=1\nuag=\n")).toBeNull();
    expect(headerFromTrace("<!doctype html>")).toBeNull();
  });
});

describe("parseUserAgentList", () => {
  it("takes the last quoted field of a combined log line", () => {
    const line = `66.249.66.1 - - [24/Nov/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 512 "-" "${UA.googlebot}"`;
    expect(userAgentOfLine(line)).toEqual({ ua: UA.googlebot, log: true });
    // extra fields after the user agent (nginx with request time) do not move it
    expect(userAgentOfLine(`${line} "1.2.3.4" 0.004`).ua).toBe(UA.googlebot);
    expect(userAgentOfLine('1.1.1.1 - - [x] "GET / HTTP/1.1" 200 5').ua).toBe("");
    expect(userAgentOfLine(`"${UA.chromeWin}"`)).toEqual({ ua: UA.chromeWin, log: false });
    expect(userAgentOfLine(`User-Agent: ${UA.chromeWin}`).ua).toBe(UA.chromeWin);
  });

  it("counts repeats, most frequent first, and reports what it left out", () => {
    const r = parseUserAgentList(
      ["user_agent", UA.chromeWin, UA.googlebot, UA.googlebot, "-", ""].join("\r\n"),
    );
    expect(r.rows.map((x) => [x.parsed.browserName, x.count])).toEqual([
      ["Googlebot", 2],
      ["Chrome", 1],
    ]);
    expect(r).toMatchObject({ total: 3, empty: 2, skipped: 0, fromLog: false });
    expect(r.rows[0].bot?.owner).toBe("Google");
  });

  it("stops at the limit and says so", () => {
    const r = parseUserAgentList(`${UA.chromeWin}\n`.repeat(UA_LIST_LIMITS.lines + 7));
    expect(r).toMatchObject({ total: UA_LIST_LIMITS.lines, skipped: 7 });
  });

  it("writes CSV that a spreadsheet cannot run", () => {
    const r = parseUserAgentList('=HYPERLINK("x")\ncurl/8.4.0');
    const csv = userAgentListCsv(
      r,
      ["n", "b", "v", "o", "ov", "d", "w", "ua"],
      (x) => x.deviceKind,
    );
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("n,b,v,o,ov,d,w,ua");
    expect(lines[1].endsWith('"\'=HYPERLINK(""x"")"')).toBe(true);
    expect(lines[2]).toBe("1,curl,8.4.0,,,script,,curl/8.4.0");
  });
});
