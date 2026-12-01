import { describe, expect, it } from "vitest";
import {
  APPLE_SCREENS,
  CARD_MM,
  MAC_PANELS,
  RESOLUTIONS,
  type ScreenInfoInput,
  analyzeScreen,
  breakpointAt,
  cssSize,
  detectPlatform,
  devicePanel,
  diagonalFromCard,
  estimateZoom,
  iosVersion,
  iphonePrivateSize,
  iphoneSizeUncertain,
  isScreenDiagonal,
  marketedDiagonal,
  matchApple,
  nativeCheck,
  panelWithDiagonal,
  physicalSize,
  realResolution,
  refreshRate,
  resolutionName,
  screenIsHidden,
  simplifyAspectRatio,
  systemScale,
  tierCheck,
  unmaskIphone,
  zoomFactor,
} from "./what-is-my-screen-resolution.js";

const base: ScreenInfoInput = {
  screenWidth: 1920,
  screenHeight: 1080,
  availWidth: 1920,
  availHeight: 1040,
  viewportWidth: 1903,
  viewportHeight: 969,
  devicePixelRatio: 1,
  colorDepth: 24,
};

describe("RESOLUTIONS", () => {
  it("a name that carries a ratio agrees with the computed one", () => {
    for (const { w, h, name } of RESOLUTIONS) {
      const named = /\d+:\d+/.exec(name)?.[0];
      if (named) expect(simplifyAspectRatio(w, h), name).toBe(named);
    }
  });
});

describe("simplifyAspectRatio", () => {
  it("maps common resolutions to their marketed ratio", () => {
    expect(simplifyAspectRatio(1920, 1080)).toBe("16:9");
    expect(simplifyAspectRatio(2560, 1440)).toBe("16:9");
    // 1366/768 = 1.7786, 0.05 % from 16/9 -> snaps to 16:9
    expect(simplifyAspectRatio(1366, 768)).toBe("16:9");
    expect(simplifyAspectRatio(1440, 900)).toBe("16:10");
    expect(simplifyAspectRatio(1024, 768)).toBe("4:3");
    expect(simplifyAspectRatio(1280, 1024)).toBe("5:4");
    expect(simplifyAspectRatio(1080, 1920)).toBe("9:16");
    expect(simplifyAspectRatio(500, 500)).toBe("1:1");
    expect(simplifyAspectRatio(5120, 1440)).toBe("32:9");
  });

  it("reduces by the GCD when the ratio is not a common one but small", () => {
    // 1000x700: gcd 100 -> 10:7, not within 1.2 % of any common ratio
    expect(simplifyAspectRatio(1000, 700)).toBe("10:7");
  });

  it("falls back to an N:1 decimal for large reduced terms", () => {
    // 1000x487: gcd 1, 2.053 matches no common ratio; portrait keeps the portrait form
    expect(simplifyAspectRatio(1000, 487)).toBe("2.05:1");
    expect(simplifyAspectRatio(487, 1000)).toBe("1:2.05");
  });

  it("names phone ratios the way phones are sold", () => {
    expect(simplifyAspectRatio(1170, 2532)).toBe("9:19.5");
    expect(simplifyAspectRatio(844, 390)).toBe("19.5:9");
    expect(simplifyAspectRatio(1080, 2400)).toBe("9:20");
    expect(simplifyAspectRatio(1080, 2408)).toBe("9:20");
  });

  it("names ultrawides 21:9 as they are sold, in both orientations", () => {
    // 64:27 and 43:18 are 1.6 % and 2.4 % away from 21/9 itself
    expect(simplifyAspectRatio(2560, 1080)).toBe("21:9");
    expect(simplifyAspectRatio(3440, 1440)).toBe("21:9");
    expect(simplifyAspectRatio(1080, 2560)).toBe("9:21");
    expect(simplifyAspectRatio(1440, 3440)).toBe("9:21");
  });

  it("returns an empty string for zero or negative sides", () => {
    expect(simplifyAspectRatio(0, 1080)).toBe("");
    expect(simplifyAspectRatio(1920, 0)).toBe("");
    expect(simplifyAspectRatio(-1920, 1080)).toBe("");
  });
});

describe("resolutionName", () => {
  it("names common panels by their physical pixels, in either orientation", () => {
    expect(resolutionName(1920, 1080)).toBe("Full HD (1080p)");
    expect(resolutionName(1080, 1920)).toBe("Full HD (1080p)");
    expect(resolutionName(2560, 1440)).toBe("QHD / 2K (1440p)");
    expect(resolutionName(3840, 2160)).toBe("4K UHD (2160p)");
    // 1536 x 864 at 125 % -> 1920 x 1080 physical, float noise rounded away
    expect(resolutionName(1536 * 1.25, 864 * 1.25)).toBe("Full HD (1080p)");
  });

  it("returns an empty string for unnamed or invalid sizes", () => {
    expect(resolutionName(1170, 2532)).toBe("");
    expect(resolutionName(0, 1080)).toBe("");
  });
});

describe("estimateZoom", () => {
  it("reports a browser zoom level when the window ratio lands on one", () => {
    expect(estimateZoom(1920, 1280)).toBe(150);
    expect(estimateZoom(1920, 1536)).toBe(125);
    expect(estimateZoom(1920, 2133)).toBe(90);
  });

  it("returns 0 at 100 %, for window borders, docked panels and missing values", () => {
    expect(estimateZoom(1920, 1920)).toBe(0);
    expect(estimateZoom(1936, 1920)).toBe(0); // window border
    expect(estimateZoom(1920, 1411)).toBe(0); // DevTools docked: 1.36, no zoom level
    expect(estimateZoom(0, 1920)).toBe(0);
  });
});

describe("analyzeScreen", () => {
  it("reports a standard 1080p monitor", () => {
    const r = analyzeScreen(base);
    expect(r.resolution).toBe("1920 × 1080");
    expect(r.physicalResolution).toBe("1920 × 1080");
    expect(r.viewport).toBe("1903 × 969");
    expect(r.available).toBe("1920 × 1040");
    expect(r.aspectRatio).toBe("16:9");
    expect(r.orientation).toBe("Landscape");
    // 1920*1080 = 2 073 600 px = 2.07 MP -> one decimal
    expect(r.megapixels).toBe(2.1);
    expect(r.pixelRatio).toBe(1);
    expect(r.pixelDensityLabel).toBe("Standard (1×)");
    expect(r.colorDepth).toBe(24);
  });

  it("multiplies by devicePixelRatio for the physical resolution", () => {
    // 1280x720 CSS px at 1.5 -> 1920x1080 device px
    const r = analyzeScreen({
      ...base,
      screenWidth: 1280,
      screenHeight: 720,
      devicePixelRatio: 1.5,
    });
    expect(r.physicalResolution).toBe("1920 × 1080");
    expect(r.megapixels).toBe(2.1);
    expect(r.pixelDensityLabel).toBe("HiDPI (1.25–1.99×)");
  });

  it("labels Retina and 3x screens and keeps portrait orientation", () => {
    // iPhone: 390x844 at 3 -> 1170x2532 = 2 962 440 px -> 3.0 MP
    const r = analyzeScreen({ ...base, screenWidth: 390, screenHeight: 844, devicePixelRatio: 3 });
    expect(r.physicalResolution).toBe("1170 × 2532");
    expect(r.megapixels).toBe(3);
    expect(r.orientation).toBe("Portrait");
    expect(r.pixelDensityLabel).toBe("Super Retina (3×+)");
    expect(analyzeScreen({ ...base, devicePixelRatio: 2 }).pixelDensityLabel).toBe(
      "Retina / HiDPI (2×)",
    );
  });

  it("returns the density class as a code for the page to label", () => {
    expect(analyzeScreen({ ...base, devicePixelRatio: 1 }).pixelDensity).toBe("standard");
    expect(analyzeScreen({ ...base, devicePixelRatio: 1.9 }).pixelDensity).toBe("hidpi");
    expect(analyzeScreen({ ...base, devicePixelRatio: 2 }).pixelDensity).toBe("retina");
    expect(analyzeScreen({ ...base, devicePixelRatio: 3 }).pixelDensity).toBe("super-retina");
  });

  it("rounds the pixel ratio to two decimals and fractional physical sizes to integers", () => {
    // 1536x864 at 1.25 -> 1920x1080; dpr 1.3333 -> 1.33
    const r = analyzeScreen({
      ...base,
      screenWidth: 1536,
      screenHeight: 864,
      devicePixelRatio: 1.25,
    });
    expect(r.physicalResolution).toBe("1920 × 1080");
    expect(analyzeScreen({ ...base, devicePixelRatio: 4 / 3 }).pixelRatio).toBe(1.33);
    expect(analyzeScreen({ ...base, devicePixelRatio: 4 / 3 }).physicalResolution).toBe(
      "2560 × 1440",
    );
  });

  it("reports Square for equal sides", () => {
    expect(analyzeScreen({ ...base, screenWidth: 800, screenHeight: 800 }).orientation).toBe(
      "Square",
    );
  });

  it("treats a missing / zero devicePixelRatio as 1", () => {
    const r = analyzeScreen({ ...base, devicePixelRatio: 0 });
    expect(r.pixelRatio).toBe(1);
    expect(r.physicalResolution).toBe("1920 × 1080");
  });

  it("blanks out missing viewport / available sizes and colour depth", () => {
    const r = analyzeScreen({ ...base, viewportWidth: 0, availHeight: 0, colorDepth: -1 });
    expect(r.viewport).toBe("");
    expect(r.available).toBe("");
    expect(r.colorDepth).toBe(0);
  });

  it("returns the empty result for a zero or negative screen size", () => {
    for (const r of [
      analyzeScreen({ ...base, screenWidth: 0 }),
      analyzeScreen({ ...base, screenHeight: -5 }),
    ]) {
      expect(r.resolution).toBe("");
      expect(r.megapixels).toBe(0);
      expect(r.pixelRatio).toBe(0);
      expect(r.orientation).toBe("");
    }
  });
});

describe("estimateZoom with window heights", () => {
  it("accounts for the Windows border on small windows", () => {
    // 800 px window, 16 px of border: 784 / 1.2 = 653 and 784 / 1.1 = 713
    expect(estimateZoom(800, 653)).toBe(120);
    expect(estimateZoom(800, 713)).toBe(110);
    expect(estimateZoom(1920, 5760)).toBe(33);
    expect(estimateZoom(1920, 2880)).toBe(67);
  });

  it("knows the steps of Safari", () => {
    // 1440 px window: 1440 / 1.15 = 1252, 1440 / 0.85 = 1694
    const heights = (inner: number) => ({ outer: 900, inner });
    expect(estimateZoom(1440, 1252, heights(700), "webkit")).toBe(115);
    expect(estimateZoom(1440, 1694, heights(950), "webkit")).toBe(85);
    expect(estimateZoom(1440, 1252, heights(700), "chromium")).toBe(0);
    // Safari has no 110 %
    expect(estimateZoom(1440, 1309, heights(730), "webkit")).toBe(0);
    expect(estimateZoom(1440, 1309, heights(730), "chromium")).toBe(110);
  });

  it("tells a side panel from zoom by the height", () => {
    // 1920 x 1040 window, 1536 px left by a 384 px panel: 1.25, but the page is 940 px tall
    expect(estimateZoom(1920, 1536)).toBe(125);
    expect(estimateZoom(1920, 1536, { outer: 1040, inner: 940 })).toBe(0);
    // real 125 % zoom: 940 / 1.25 = 752
    expect(estimateZoom(1920, 1536, { outer: 1040, inner: 752 })).toBe(125);
    // unknown heights do not veto
    expect(estimateZoom(1920, 1536, { outer: 0, inner: 0 })).toBe(125);
  });
});

describe("zoomFactor and systemScale", () => {
  it("turns percentages into factors", () => {
    expect(zoomFactor(0)).toBe(1);
    expect(zoomFactor(150)).toBe(1.5);
    expect(zoomFactor(67)).toBeCloseTo(0.6667, 4);
    expect(zoomFactor(33)).toBeCloseTo(0.3333, 4);
  });

  it("divides page zoom out and snaps to quarter steps, never below 1", () => {
    expect(systemScale(1.5, 150)).toBe(1);
    expect(systemScale(1.875, 150)).toBe(1.25);
    expect(systemScale(2 / 3, 67)).toBe(1);
    expect(systemScale(2.625)).toBe(2.625); // Android density, no quarter step
    expect(systemScale(1.1)).toBe(1.1); // custom Windows scale
    expect(systemScale(0)).toBe(1);
  });
});

describe("realResolution", () => {
  it("multiplies exactly at whole scales", () => {
    expect(realResolution(390, 844, 3)).toEqual({ width: 1170, height: 2532, exact: true });
    expect(realResolution(1920, 1080, 1)).toEqual({ width: 1920, height: 1080, exact: true });
  });

  it("undoes the rounding of fractional scales with the nearest known panel", () => {
    // 412 x 915 at 2.625 = 1081.5 x 2401.875; the panel is 1080 x 2400
    expect(realResolution(412, 915, 2.625)).toEqual({ width: 1080, height: 2400, exact: true });
    expect(realResolution(915, 412, 2.625)).toEqual({ width: 2400, height: 1080, exact: true });
    // 384 x 832 at 2.8125 = 1080 x 2340 exactly
    expect(realResolution(384, 832, 2.8125)).toEqual({ width: 1080, height: 2340, exact: true });
    // 4K at 175 %: 2194 x 1234 -> 3839.5 x 2159.5
    expect(realResolution(2194, 1234, 1.75)).toEqual({ width: 3840, height: 2160, exact: true });
    // 2560 x 1600 at 150 %: 1707 x 1067 -> 2560.5 x 1600.5
    expect(realResolution(1707, 1067, 1.5)).toEqual({ width: 2560, height: 1600, exact: true });
  });

  it("says so when no known panel is near", () => {
    expect(realResolution(1001, 667, 1.75)).toEqual({ width: 1752, height: 1167, exact: false });
    // whole product at a quarter step, unknown panel: still exact
    expect(realResolution(1200, 760, 1.25)).toEqual({ width: 1500, height: 950, exact: true });
    // 1920 x 1080 with an unnoticed page zoom of 110 %: the product is whole but no screen
    expect(realResolution(1920, 1080, 1.1)).toEqual({ width: 2112, height: 1188, exact: false });
    expect(realResolution(0, 800, 1.5)).toEqual({ width: 0, height: 0, exact: false });
  });

  it("finds every named resolution again at every Windows scale", () => {
    for (const { w, h } of RESOLUTIONS) {
      for (const s of [1, 1.25, 1.5, 1.75, 2, 2.25]) {
        const css = cssSize(w, h, s);
        expect(realResolution(css.width, css.height, s)).toEqual({
          width: w,
          height: h,
          exact: true,
        });
      }
    }
  });
});

describe("analyzeScreen with page zoom", () => {
  it("gives the panel, not the zoomed product", () => {
    // Chrome on a 1080p monitor at 150 % zoom: screen.width stays 1920, DPR becomes 1.5
    const r = analyzeScreen({ ...base, devicePixelRatio: 1.5, zoomPercent: 150 });
    expect(r.physicalResolution).toBe("1920 × 1080");
    expect(r.resolutionName).toBe("Full HD (1080p)");
    expect(r.pixelRatio).toBe(1.5);
    expect(r.systemScale).toBe(1);
    expect(r.physicalExact).toBe(true);
  });

  it("takes the ratio from real pixels", () => {
    // 1366x768 at 125 %: 1093 x 614 -> back to 1366 x 768, 16:9
    const r = analyzeScreen({
      ...base,
      screenWidth: 1093,
      screenHeight: 614,
      devicePixelRatio: 1.25,
    });
    expect(r.physicalResolution).toBe("1366 × 768");
    expect(r.aspectRatio).toBe("16:9");
  });
});

describe("tierCheck", () => {
  it("answers 'is my screen 4K' for a 1080p, an ultrawide and a 4K screen", () => {
    const meets = (w: number, h: number) =>
      tierCheck(w, h)
        .filter((t) => t.meets)
        .map((t) => t.id);
    expect(meets(1920, 1080)).toEqual(["720p", "1080p"]);
    expect(meets(3440, 1440)).toEqual(["720p", "1080p", "1440p"]);
    expect(meets(2160, 3840)).toEqual(["720p", "1080p", "1440p", "4K"]);
    expect(meets(1024, 600)).toEqual([]);
    expect(tierCheck(1920, 1080).find((t) => t.id === "4K")?.percent).toBe(25);
    expect(tierCheck(0, 1080)).toEqual([]);
  });
});

describe("Apple screens", () => {
  it("matches a size and scale in either orientation", () => {
    expect(matchApple("iphone", 874, 402, 3).map((d) => d.models)).toEqual([
      "iPhone 16 Pro, 17, 17 Pro, 18 Pro",
    ]);
    // one size in points, two different panels
    expect(matchApple("iphone", 375, 812, 3)).toHaveLength(2);
    expect(matchApple("iphone", 414, 896, 2)[0]?.ppi).toBe(326);
    expect(matchApple("iphone", 834, 1194, 2)).toEqual([]);
    expect(matchApple("ipad", 834, 1194, 2)).toHaveLength(1);
  });

  it("every ppi agrees with the pixels and the diagonal within 3 %", () => {
    for (const d of APPLE_SCREENS) {
      const [pw, ph] = d.panel ?? [d.w * d.scale, d.h * d.scale];
      const ppi = Math.hypot(pw, ph) / d.inches;
      expect(Math.abs(ppi - d.ppi) / d.ppi, d.models).toBeLessThan(0.03);
    }
    for (const m of MAC_PANELS) {
      const ppi = Math.hypot(m.w, m.h) / m.inches;
      expect(Math.abs(ppi - m.ppi) / m.ppi, m.models).toBeLessThan(0.03);
    }
  });

  it("knows the fixed sizes of private tabs", () => {
    expect(iphonePrivateSize(402)).toEqual([414, 896]);
    expect(iphonePrivateSize(440)).toEqual([414, 896]);
    expect(iphonePrivateSize(390)).toEqual([390, 844]);
    expect(iphonePrivateSize(375)).toEqual([375, 667]);
  });

  it("recovers the real iPhone behind a fixed size from the layout width", () => {
    // iPhone 17 in a private tab: reports 414 x 896, lays out 402 px wide
    expect(unmaskIphone(414, 896, 402, 3)?.h).toBe(874);
    expect(unmaskIphone(414, 896, 440, 3)?.h).toBe(956);
    // an iPhone XR reports its own size
    expect(unmaskIphone(414, 896, 414, 2)).toBeNull();
    // page zoom: a layout width no iPhone has
    expect(unmaskIphone(414, 896, 473, 3)).toBeNull();
    // a real size of another phone is not a mask
    expect(unmaskIphone(402, 874, 393, 3)).toBeNull();
    // 390 wide would be masked as 390 x 844, not as 414 x 896
    expect(unmaskIphone(414, 896, 390, 3)).toBeNull();
    // iPhone XS Max and 11 Pro Max: the fixed size is their own, and the iPhone 8 Plus, as
    // wide at the same scale, never had the fixed sizes
    expect(unmaskIphone(414, 896, 414, 3)).toBeNull();
    // iPhone 11 Pro in a private tab
    expect(unmaskIphone(375, 667, 375, 3)?.h).toBe(812);
  });

  it("never replaces a size some iPhone of that width really has", () => {
    for (const d of APPLE_SCREENS.filter((x) => x.kind === "iphone")) {
      const real = unmaskIphone(d.w, d.h, d.w, d.scale);
      expect(real, d.models).toBeNull();
    }
  });

  it("gives every iPhone with fixed sizes its own screen back in portrait", () => {
    for (const d of APPLE_SCREENS.filter((x) => x.kind === "iphone" && !x.noPrivateSize)) {
      const [w, h] = iphonePrivateSize(d.w);
      const real = unmaskIphone(w, h, d.w, d.scale);
      const seen = real ? [real.w, real.h] : [w, h];
      expect(seen, d.models).toEqual([d.w, d.h]);
    }
  });

  it("knows when a fixed size cannot be traced to a phone", () => {
    // landscape, layout width unknown: XS Max or any private iPhone wider than 390
    expect(iphoneSizeUncertain(414, 896, 0, 3)).toBe(true);
    // page zoom 115 % on a 414-point phone
    expect(iphoneSizeUncertain(414, 896, 360, 3)).toBe(true);
    expect(iphoneSizeUncertain(414, 896, 414, 3)).toBe(false);
    // only an iPhone XR or 11 is 414 x 896 at 2x
    expect(iphoneSizeUncertain(414, 896, 0, 2)).toBe(false);
    // 390 x 844 is given out to 390-point iPhones only, whose own size it is
    expect(iphoneSizeUncertain(390, 844, 0, 3)).toBe(false);
    // no iPhone has 375 x 667 at 3x of its own
    expect(iphoneSizeUncertain(375, 667, 0, 3)).toBe(true);
    expect(iphoneSizeUncertain(402, 874, 0, 3)).toBe(false);
  });

  it("reads the iOS version the fixed sizes depend on", () => {
    expect(
      iosVersion("Mozilla/5.0 (iPhone; CPU iPhone OS 16_7_2 like Mac OS X) AppleWebKit/605.1.15"),
    ).toBe(16);
    expect(
      iosVersion("Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15"),
    ).toBe(18);
    // "Mac OS X 10_15_7" is not an iOS version
    expect(iosVersion("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(0);
    expect(iosVersion("")).toBe(0);
  });
});

describe("detectPlatform", () => {
  const chromeWin =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
  const safariMac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
  it("reads system and engine", () => {
    expect(detectPlatform(chromeWin)).toEqual({ os: "windows", browser: "chromium" });
    expect(detectPlatform(safariMac, 0)).toEqual({ os: "macos", browser: "webkit" });
    expect(detectPlatform(safariMac, 5)).toEqual({ os: "ipad", browser: "webkit" });
    expect(
      detectPlatform(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0 Mobile/15E148 Safari/604.1",
      ),
    ).toEqual({ os: "iphone", browser: "webkit" });
    expect(
      detectPlatform("Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0"),
    ).toEqual({ os: "linux", browser: "firefox" });
    expect(
      detectPlatform(
        "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",
      ),
    ).toEqual({ os: "android", browser: "chromium" });
    expect(detectPlatform("Mozilla/5.0 (X11; CrOS x86_64 1) Chrome/141.0.0.0").os).toBe("chromeos");
    expect(detectPlatform("")).toEqual({ os: "", browser: "" });
  });
});

describe("screenIsHidden", () => {
  const firefox = { os: "windows", browser: "firefox" } as const;
  it("flags a screen equal to the window only where browsers do that", () => {
    const size = { width: 1400, height: 800 };
    expect(screenIsHidden(firefox, size, size)).toBe(true);
    expect(screenIsHidden({ os: "macos", browser: "webkit" }, size, size)).toBe(true);
    expect(screenIsHidden({ os: "windows", browser: "chromium" }, size, size)).toBe(false);
    expect(screenIsHidden(firefox, size, size, true)).toBe(false); // full screen (F11)
    expect(screenIsHidden(firefox, { width: 1920, height: 1080 }, size)).toBe(false);
    expect(screenIsHidden({ os: "iphone", browser: "webkit" }, size, size)).toBe(false);
  });
});

describe("physicalSize and diagonalFromCard", () => {
  it("computes density and dimensions of a 24-inch Full HD monitor", () => {
    const p = physicalSize(1920, 1080, 24);
    // sqrt(1920^2 + 1080^2) = 2202.9; / 24 = 91.79 ppi; 25.4 / 91.79 = 0.2767 mm
    expect(p?.ppi).toBeCloseTo(91.79, 2);
    expect(p?.pitchMm).toBeCloseTo(0.2767, 4);
    expect(p?.widthMm).toBeCloseTo(531.3, 1);
    expect(p?.heightMm).toBeCloseTo(298.9, 1);
    // one arcminute: 0.2767 / tan(1/60 deg) = 951 mm
    expect(p?.sharpCm).toBeCloseTo(95.1, 1);
    expect(physicalSize(1920, 1080, 0)).toBeNull();
    expect(physicalSize(0, 1080, 24)).toBeNull();
  });

  it("inverts itself: a card drawn at the true density gives the diagonal back", () => {
    for (const [w, h, d] of [
      [1920, 1080, 15.6],
      [3840, 2160, 27],
      [1170, 2532, 6.1],
    ] as const) {
      const ppi = physicalSize(w, h, d)?.ppi ?? 0;
      expect(diagonalFromCard(w, h, (CARD_MM.long / 25.4) * ppi)).toBeCloseTo(d, 6);
      expect(diagonalFromCard(w, h, (CARD_MM.short / 25.4) * ppi, CARD_MM.short)).toBeCloseTo(d, 6);
    }
    expect(diagonalFromCard(1920, 1080, 0)).toBe(0);
  });

  it("names the nearest size on sale within 3 %", () => {
    expect(marketedDiagonal(15.5)).toBe(15.6);
    expect(marketedDiagonal(26.7)).toBe(27);
    expect(marketedDiagonal(23.9)).toBe(23.8);
    expect(marketedDiagonal(9.2)).toBe(0);
    expect(marketedDiagonal(0)).toBe(0);
  });
});

describe("isScreenDiagonal", () => {
  it("takes 1 to 300 inches and nothing else", () => {
    expect([1, 1.2, 6.1, 27, 300].every(isScreenDiagonal)).toBe(true);
    expect([0.1, 0.99, 0, -5, 300.1, Number.NaN].some(isScreenDiagonal)).toBe(false);
  });
});

describe("devicePanel and panelWithDiagonal", () => {
  const phone = (models: string) => {
    const d = APPLE_SCREENS.find((x) => x.models.includes(models));
    if (!d) throw new Error(models);
    return d;
  };

  it("gives the diagonal Apple publishes for the rectangle", () => {
    // support.apple.com/en-us/111850 (iPhone 14): "the screen is 6.06 inches diagonally"
    expect(devicePanel(phone("iPhone 12, 12 Pro")).inches).toBeCloseTo(6.06, 2);
    // 8 Plus: its 1080 x 1920 panel, not the 1242 x 2208 it draws
    expect(devicePanel(phone("iPhone 8 Plus"))).toMatchObject({ width: 1080, height: 1920 });
  });

  it("the size on the box and the exact one both give the published PPI", () => {
    for (const d of [...APPLE_SCREENS, ...MAC_PANELS]) {
      const exact = Math.round(devicePanel(d).inches * 100) / 100;
      for (const inches of [d.inches, exact]) {
        const p = panelWithDiagonal([d], inches);
        const size = physicalSize(p?.width ?? 0, p?.height ?? 0, p?.inches ?? 0);
        expect(Math.round(size?.ppi ?? 0), `${d.models} at ${inches}`).toBe(d.ppi);
      }
    }
  });

  it("tells two devices of one size apart and leaves other diagonals alone", () => {
    const both = matchApple("iphone", 375, 812, 3);
    expect(both).toHaveLength(2);
    expect(panelWithDiagonal(both, 5.8)).toMatchObject({ width: 1125, height: 2436 });
    expect(panelWithDiagonal(both, 5.4)).toMatchObject({ width: 1080, height: 2340 });
    expect(panelWithDiagonal(both, 27)).toBeNull();
    expect(panelWithDiagonal([], 6.1)).toBeNull();
  });
});

describe("refreshRate", () => {
  const frames = (ms: number, n = 60) => Array.from({ length: n }, () => ms);
  it("snaps to real rates", () => {
    expect(refreshRate(frames(16.67))).toBe(60);
    expect(refreshRate(frames(6.94))).toBe(144);
    expect(refreshRate(frames(6.06))).toBe(165);
    expect(refreshRate(frames(13.33))).toBe(75);
  });

  it("survives dropped frames and millisecond timestamps", () => {
    expect(refreshRate([...frames(16.67), 33.3, 50, 120])).toBe(60);
    // 240 Hz rounded to whole ms: 4 4 4 4 4 5 -> mean 4.1667
    expect(refreshRate(Array.from({ length: 60 }, (_, i) => (i % 6 === 5 ? 5 : 4)))).toBe(240);
  });

  it("gives an unlisted rate as measured and 0 for too few frames", () => {
    expect(refreshRate(frames(1000 / 67))).toBe(67);
    // a jittery 60 Hz screen reads about 62
    expect(refreshRate(frames(1000 / 62))).toBe(60);
    expect(refreshRate(frames(16.67, 10))).toBe(0);
    expect(refreshRate([])).toBe(0);
  });
});

describe("breakpointAt", () => {
  it("names the active breakpoint on both sides of each edge", () => {
    expect(breakpointAt("tailwind", 639)).toBe("");
    expect(breakpointAt("tailwind", 640)).toBe("sm");
    expect(breakpointAt("tailwind", 1535)).toBe("xl");
    expect(breakpointAt("tailwind", 1536)).toBe("2xl");
    expect(breakpointAt("bootstrap", 575)).toBe("");
    expect(breakpointAt("bootstrap", 992)).toBe("lg");
    expect(breakpointAt("bootstrap", 1400)).toBe("xxl");
  });
});

describe("nativeCheck", () => {
  const fhd = { width: 1920, height: 1080 };
  it("compares the size in use with the specification", () => {
    expect(nativeCheck(fhd, fhd)).toEqual({ state: "native", percent: 100 });
    expect(nativeCheck({ width: 1080, height: 1920 }, fhd)?.state).toBe("native");
    expect(nativeCheck({ width: 1921, height: 1081 }, fhd)?.state).toBe("native");
    expect(nativeCheck(fhd, { width: 3840, height: 2160 })).toEqual({
      state: "below",
      percent: 25,
    });
    expect(nativeCheck({ width: 3840, height: 2160 }, fhd)?.state).toBe("above");
    expect(nativeCheck(fhd, { width: 3440, height: 1440 })?.state).toBe("shape");
    expect(nativeCheck(fhd, { width: 0, height: 0 })).toBeNull();
  });
});
