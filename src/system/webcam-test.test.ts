import { describe, expect, it } from "vitest";
import {
  CALL_PROFILES,
  type FrameStats,
  SCAN_SIZES,
  type ScanResult,
  type WebcamCheckInput,
  analyzeFrame,
  analyzeVideoStream,
  browserFamily,
  callCompression,
  callScale,
  cameraControls,
  checkWebcam,
  classifyCameraError,
  classifyFps,
  classifyLight,
  classifyNoise,
  controlConstraint,
  frameDifference,
  largestSmoothSize,
  measureFrameRate,
  measureNoise,
  measureSharpness,
  rawVideoBits,
  refineMediaError,
  restoreConstraint,
  usb2MaxFps,
  withCallBitrate,
} from "./webcam-test.js";

// Getting the stream itself (getUserMedia, requestVideoFrameCallback) is browser/hardware-bound
// and lives in the mount; only the analysis of the stream's settings is tested here.

describe("analyzeVideoStream", () => {
  it("describes a 720p webcam", () => {
    // 1280*720 = 921 600 px -> 0.9 MP
    expect(analyzeVideoStream({ width: 1280, height: 720, reportedFrameRate: 30 })).toEqual({
      resolution: "1280 × 720",
      resolutionLabel: "HD 720p",
      aspectRatio: "16:9",
      megapixels: 0.9,
      frameRate: 30,
    });
  });

  it("labels the common resolution classes by their short side", () => {
    const label = (w: number, h: number) =>
      analyzeVideoStream({ width: w, height: h }).resolutionLabel;
    expect(label(3840, 2160)).toBe("4K UHD");
    expect(label(2560, 1440)).toBe("QHD 1440p");
    expect(label(1920, 1080)).toBe("Full HD 1080p");
    expect(label(640, 480)).toBe("SD 480p");
    expect(label(320, 240)).toBe("240p");
    // sizes between the named ones get their line count, not the name of a smaller one
    expect(label(800, 600)).toBe("600p");
    expect(label(1600, 1200)).toBe("1200p");
    expect(label(2592, 1944)).toBe("1944p");
    // portrait (phone front camera) uses the short side too
    expect(label(720, 1280)).toBe("HD 720p");
  });

  it("computes aspect ratio and megapixels", () => {
    expect(analyzeVideoStream({ width: 640, height: 480 })).toMatchObject({
      aspectRatio: "4:3",
      megapixels: 0.3,
    });
    // 1920*1080 = 2.07 MP -> 2.1; 3840*2160 = 8.29 MP -> 8.3
    expect(analyzeVideoStream({ width: 1920, height: 1080 }).megapixels).toBe(2.1);
    expect(analyzeVideoStream({ width: 3840, height: 2160 }).megapixels).toBe(8.3);
    // tiny streams keep two decimals instead of rounding to 0 (shown as "—")
    expect(analyzeVideoStream({ width: 160, height: 120 }).megapixels).toBe(0.02);
    expect(analyzeVideoStream({ width: 320, height: 240 }).megapixels).toBe(0.08);
    expect(analyzeVideoStream({ width: 1080, height: 1080 }).aspectRatio).toBe("1:1");
    expect(analyzeVideoStream({ width: 720, height: 1280 }).aspectRatio).toBe("9:16");
    // 352x288 (CIF): gcd 32 -> 11:9
    expect(analyzeVideoStream({ width: 352, height: 288 }).aspectRatio).toBe("11:9");
    // 2560x1080 is 1.6 % from 21:9 -> 64:27 is too big -> decimal form
    expect(analyzeVideoStream({ width: 2560, height: 1080 }).aspectRatio).toBe("2.37:1");
  });

  it("rounds the reported frame rate and reports 0 when unknown", () => {
    expect(
      analyzeVideoStream({ width: 640, height: 480, reportedFrameRate: 29.97 }).frameRate,
    ).toBe(30);
    expect(
      analyzeVideoStream({ width: 640, height: 480, reportedFrameRate: 14.94 }).frameRate,
    ).toBe(14.9);
    expect(analyzeVideoStream({ width: 640, height: 480 }).frameRate).toBe(0);
    expect(analyzeVideoStream({ width: 640, height: 480, reportedFrameRate: -5 }).frameRate).toBe(
      0,
    );
  });

  it("returns the empty result for zero / negative dimensions", () => {
    for (const r of [
      analyzeVideoStream({ width: 0, height: 480 }),
      analyzeVideoStream({ width: 640, height: -1 }),
    ]) {
      expect(r).toEqual({
        resolution: "",
        resolutionLabel: "",
        aspectRatio: "",
        megapixels: 0,
        frameRate: 0,
      });
    }
  });
});

describe("measureFrameRate", () => {
  it("returns 0 for fewer than two frames", () => {
    expect(measureFrameRate([])).toBe(0);
    expect(measureFrameRate([123])).toBe(0);
  });

  it("measures fps from frame timestamps", () => {
    // 31 frames spread over exactly 1000 ms -> 30 intervals / 1 s = 30 fps
    const ts = Array.from({ length: 31 }, (_, i) => 5000 + (i * 1000) / 30);
    expect(measureFrameRate(ts)).toBe(30);
    // 3 frames over 100 ms -> 2 / 0.1 s = 20 fps
    expect(measureFrameRate(new Float64Array([0, 50, 100]))).toBe(20);
    // 4 frames over 300 ms -> 10 fps; uneven spacing does not matter
    expect(measureFrameRate([0, 10, 290, 300])).toBe(10);
  });

  it("rounds to one decimal", () => {
    // 2 intervals over 70 ms -> 28.571 -> 28.6
    expect(measureFrameRate([0, 35, 70])).toBe(28.6);
  });

  it("returns 0 for zero, negative or non-finite elapsed time", () => {
    expect(measureFrameRate([100, 100])).toBe(0);
    expect(measureFrameRate([200, 100])).toBe(0);
    expect(measureFrameRate([0, Number.NaN])).toBe(0);
  });
});

/** RGBA frame from a luma function (grey pixels, so luma is the value itself). */
function frame(width: number, height: number, value: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = value(x, y);
      data[i + 3] = 255;
    }
  return data;
}

describe("classifyFps", () => {
  it("puts every rate into exactly one band, limits inclusive", () => {
    expect([60, 30, 25, 24].map(classifyFps)).toEqual(Array(4).fill("full"));
    expect([23.9, 20].map(classifyFps)).toEqual(Array(2).fill("slightlyLow"));
    expect([19.9, 15].map(classifyFps)).toEqual(Array(2).fill("low"));
    expect([14.9, 5, 0.5].map(classifyFps)).toEqual(Array(3).fill("choppy"));
  });

  it("has no band without frames", () => {
    expect([0, -1, Number.NaN].map(classifyFps)).toEqual([null, null, null]);
  });
});

describe("analyzeFrame", () => {
  it("measures a flat grey frame", () => {
    // 51 / 255 = 20 %
    const s = analyzeFrame(
      frame(8, 8, () => 51),
      8,
      8,
    );
    expect(s?.brightness).toBeCloseTo(20, 5);
    expect(s?.spread).toBeCloseTo(0, 5);
    expect(s?.center).toBeCloseTo(20, 5);
    expect(s?.border).toBeCloseTo(20, 5);
    expect(s?.peak).toBeCloseTo(20, 5);
    expect(s?.blown).toBe(0);
  });

  it("separates the middle from the border", () => {
    // 8x8, middle 4x4 black, the other 48 of 64 pixels white
    const s = analyzeFrame(
      frame(8, 8, (x, y) => (x >= 2 && x < 6 && y >= 2 && y < 6 ? 0 : 255)),
      8,
      8,
    );
    expect(s?.center).toBeCloseTo(0, 5);
    expect(s?.border).toBeCloseTo(100, 5);
    expect(s?.brightness).toBeCloseTo(75, 5);
    expect(s?.blown).toBeCloseTo(0.75, 5);
    // sqrt(0.75 * 0.25) = 0.433
    expect(s?.spread).toBeCloseTo(43.3, 1);
  });

  it("weights the channels as Rec. 601 luma", () => {
    const px = (r: number, g: number, b: number) =>
      analyzeFrame([r, g, b, 255], 1, 1)?.brightness ?? 0;
    expect(px(255, 0, 0)).toBeCloseTo(29.9, 5);
    expect(px(0, 255, 0)).toBeCloseTo(58.7, 5);
    expect(px(0, 0, 255)).toBeCloseTo(11.4, 5);
  });

  it("returns null without pixels", () => {
    expect(analyzeFrame([], 0, 0)).toBeNull();
    expect(analyzeFrame([1, 2, 3, 4], 2, 2)).toBeNull();
  });
});

describe("classifyLight", () => {
  it("uses inclusive lower limits", () => {
    expect([0, 3.9, 4, 21.9, 22, 31.9, 32, 77.9, 78, 100].map(classifyLight)).toEqual([
      "none",
      "none",
      "dark",
      "dark",
      "dim",
      "dim",
      "good",
      "good",
      "bright",
      "bright",
    ]);
  });
});

describe("frameDifference", () => {
  it("is 0 only for identical frames and ignores alpha", () => {
    expect(frameDifference([1, 2, 3, 255], [1, 2, 3, 0])).toBe(0);
    // (3 + 0 + 0) / 3
    expect(frameDifference([4, 2, 3, 255], [1, 2, 3, 255])).toBe(1);
    expect(frameDifference([], [])).toBe(0);
  });
});

describe("measureSharpness", () => {
  it("is 0 for a flat frame and for a frame without inner pixels", () => {
    expect(
      measureSharpness(
        frame(8, 8, () => 90),
        8,
        8,
      ),
    ).toBeCloseTo(0, 6);
    expect(
      measureSharpness(
        frame(2, 8, () => 90),
        2,
        8,
      ),
    ).toBe(0);
  });

  it("falls when an edge is blurred", () => {
    const sharp = frame(16, 16, (x) => (x < 8 ? 0 : 200));
    const soft = frame(16, 16, (x) => Math.min(200, Math.max(0, (x - 3) * 20)));
    expect(measureSharpness(sharp, 16, 16)).toBeGreaterThan(4 * measureSharpness(soft, 16, 16));
  });
});

describe("checkWebcam", () => {
  const normal: FrameStats = {
    brightness: 45,
    spread: 20,
    blown: 0.01,
    center: 45,
    border: 45,
    peak: 95,
  };
  const check = (stats: Partial<FrameStats>, over: Partial<WebcamCheckInput> = {}) =>
    checkWebcam({
      frames: Array(5).fill({ ...normal, ...stats }),
      changes: [1, 2, 1, 2, 1, 2],
      fps: 30,
      reportedFps: 30,
      width: 1280,
      height: 720,
      ...over,
    });

  it("passes a normal picture", () => {
    expect(check({})).toEqual({ state: "ok", issues: [] });
  });

  it("fails without frames", () => {
    expect(check({}, { frames: [] }).issues).toEqual(["noFrames"]);
    expect(check({}, { fps: 0 })).toEqual({ state: "fail", issues: ["noFrames"] });
  });

  it("calls a frame black only when nothing in it is lit", () => {
    expect(check({ brightness: 1, spread: 0.2, center: 1, border: 1, peak: 5 })).toEqual({
      state: "fail",
      issues: ["black"],
    });
    // a dark room with a lamp in it
    expect(check({ brightness: 3, spread: 6, center: 3, border: 3, peak: 90 })).toEqual({
      state: "warn",
      issues: ["dark"],
    });
  });

  it("finds a single colour and a still picture", () => {
    expect(check({ spread: 1.4 })).toEqual({ state: "fail", issues: ["flat"] });
    expect(check({}, { changes: [3, 0, 0, 0, 0, 0, 0] })).toEqual({
      state: "fail",
      issues: ["frozen"],
    });
    // one changed frame among six, or too few frames yet: not frozen
    expect(check({}, { changes: [0, 0, 0.1, 0, 0, 0] }).state).toBe("ok");
    expect(check({}, { changes: [0, 0, 0, 0, 0] }).state).toBe("ok");
  });

  it("tells a slow camera mode, a dark room and an overload apart", () => {
    expect(check({}, { fps: 5, reportedFps: 5 }).issues).toEqual(["slowMode"]);
    expect(check({}, { fps: 24, reportedFps: 60 }).issues).toEqual([]);
    expect(check({}, { fps: 12 }).issues).toEqual(["slow"]);
    expect(check({}, { fps: 12, reportedFps: 0 }).issues).toEqual(["slow"]);
    // slow because it is dark: said once
    expect(check({ brightness: 15, center: 15, border: 15 }, { fps: 15 }).issues).toEqual([
      "slowDark",
    ]);
    expect(check({ brightness: 25, center: 25, border: 25 }, { fps: 15 }).issues).toEqual([
      "slowDark",
    ]);
    expect(
      check({ brightness: 15, center: 15, border: 15 }, { fps: 5, reportedFps: 5 }).issues,
    ).toEqual(["slowMode", "dark"]);
  });

  it("reads the light", () => {
    expect(check({ brightness: 21, center: 21, border: 21 }).issues).toEqual(["dark"]);
    expect(check({ brightness: 22, center: 22, border: 22 }).issues).toEqual([]);
    expect(check({ brightness: 78, center: 78, border: 78 }).issues).toEqual(["bright"]);
    expect(check({ blown: 0.26 }).issues).toEqual(["bright"]);
    expect(check({ blown: 0.25 }).issues).toEqual([]);
    expect(check({ center: 30, border: 50 }).issues).toEqual(["backlit"]);
    expect(check({ center: 30, border: 49 }).issues).toEqual([]);
    expect(check({ center: 40, border: 70 }).issues).toEqual([]);
  });

  it("flags fewer than 480 lines, in portrait too", () => {
    expect(check({}, { width: 320, height: 240 }).issues).toEqual(["lowRes"]);
    expect(check({}, { width: 360, height: 640 }).issues).toEqual(["lowRes"]);
    expect(check({}, { width: 640, height: 480 }).issues).toEqual([]);
  });
});

describe("resolutions", () => {
  it("lists sizes from small to large without repeats", () => {
    const areas = SCAN_SIZES.map((s) => s.width * s.height);
    expect(areas).toEqual([...areas].sort((a, b) => a - b));
    expect(new Set(areas).size).toBe(areas.length);
  });

  it("computes uncompressed bandwidth and the USB 2.0 limit", () => {
    // 1920 * 1080 * 16 bit * 30 = 995 328 000 bit/s
    expect(rawVideoBits(1920, 1080, 30)).toBe(995_328_000);
    // 196 608 000 bit/s: 640x480 -> 40.0, 1280x720 -> 13.33, 1920x1080 -> 5.93
    expect(usb2MaxFps(640, 480)).toBe(40);
    expect(usb2MaxFps(1280, 720)).toBe(13.3);
    expect(usb2MaxFps(1920, 1080)).toBe(5.9);
    expect(usb2MaxFps(0, 480)).toBe(0);
  });
});

describe("classifyCameraError", () => {
  it("reads the layer that refused from the Chromium message", () => {
    expect(classifyCameraError("NotAllowedError", "Permission denied by system")).toBe(
      "blockedSystem",
    );
    expect(classifyCameraError("NotAllowedError", "Permission dismissed")).toBe("dismissed");
    expect(classifyCameraError("NotAllowedError", "Permission denied")).toBe("blocked");
    expect(classifyCameraError("NotAllowedError")).toBe("blocked");
  });

  it("maps the other names", () => {
    expect(classifyCameraError("NotFoundError")).toBe("notFound");
    expect(classifyCameraError("OverconstrainedError")).toBe("notFound");
    expect(classifyCameraError("NotReadableError", "Could not start video source")).toBe("busy");
    expect(classifyCameraError("AbortError")).toBe("failed");
    expect(classifyCameraError("")).toBe("failed");
  });
});

describe("refineMediaError", () => {
  it("calls an unexplained rejection with an empty device list a missing device", () => {
    expect(refineMediaError("failed", 0)).toBe("notFound");
  });

  it("keeps the failure when a device is listed or the list is unavailable", () => {
    expect(refineMediaError("failed", 1)).toBe("failed");
    expect(refineMediaError("failed", null)).toBe("failed");
  });

  it("never overrides a cause the browser named", () => {
    for (const code of ["blocked", "dismissed", "blockedSystem", "busy", "notFound"] as const)
      expect(refineMediaError(code, 0)).toBe(code);
  });
});

describe("browserFamily", () => {
  it("recognises the browsers with their own permission steps", () => {
    const win = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)";
    expect(browserFamily(`${win} Chrome/140.0.0.0 Safari/537.36`)).toBe("chromium");
    expect(browserFamily(`${win} Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0`)).toBe("chromium");
    expect(browserFamily(`${win} Chrome/140.0.0.0 YaBrowser/25.8.0 Safari/537.36`)).toBe("yandex");
    expect(
      browserFamily("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"),
    ).toBe("firefox");
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15";
    expect(browserFamily(mac)).toBe("safari");
    expect(browserFamily(mac, 5)).toBe("ios"); // iPadOS
    expect(browserFamily("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) CriOS/140.0 Safari/604.1")).toBe(
      "ios",
    );
    expect(
      browserFamily(
        "Mozilla/5.0 (Linux; Android 15) Chrome/140.0 YaBrowser/25.8 Mobile Safari/537.36",
      ),
    ).toBe("android");
  });
});

describe("measureNoise", () => {
  const W = 64;
  const H = 32;
  /** Grey RGBA frame from a per-pixel level. */
  const frame = (level: (x: number, y: number) => number) => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        data.fill(level(x, y), i, i + 3);
        data[i + 3] = 255;
      }
    return data;
  };
  /** Checkerboard of +d / -d: the difference of the two frames has a deviation of exactly 2d. */
  const board = (d: number, sign: number) =>
    frame((x, y) => 128 + sign * ((x + y) % 2 === 0 ? d : -d));

  it("is the deviation of the difference over root 2, in percent of white", () => {
    // frames differ by +-2d -> sigma of the difference 10 -> 10 / sqrt(2) = 7.07 -> 2.77 %
    expect(measureNoise(board(5, 1), board(5, -1), W, H)).toBeCloseTo(2.773, 2);
    expect(measureNoise(board(1, 1), board(1, -1), W, H)).toBeCloseTo(0.5546, 3);
  });

  it("is zero for the same frame and for a pure change of exposure", () => {
    const a = frame(() => 100);
    expect(measureNoise(a, a, W, H)).toBe(0);
    expect(
      measureNoise(
        a,
        frame(() => 112),
        W,
        H,
      ),
    ).toBeCloseTo(0, 6);
  });

  it("does not count movement in part of the frame", () => {
    // the right three quarters change completely, the left quarter is a still wall with noise 1
    const a = frame((x, y) => (x < 16 ? 128 + ((x + y) % 2 ? 1 : -1) : (x * 37 + y * 91) % 200));
    const b = frame((x, y) => (x < 16 ? 128 - ((x + y) % 2 ? 1 : -1) : (x * 53 + y * 17) % 200));
    expect(measureNoise(a, b, W, H)).toBeCloseTo(0.5546, 3);
  });

  it("returns null when everything is clipped or the frame is too small", () => {
    const black = frame(() => 0);
    expect(measureNoise(black, black, W, H)).toBeNull();
    const white = frame(() => 255);
    expect(measureNoise(white, white, W, H)).toBeNull();
    expect(measureNoise(black, black, 8, 8)).toBeNull();
    expect(measureNoise([], [], W, H)).toBeNull();
  });

  it("bands", () => {
    expect(classifyNoise(0.4)).toBe("low");
    expect(classifyNoise(0.99)).toBe("low");
    expect(classifyNoise(1)).toBe("visible");
    expect(classifyNoise(2.49)).toBe("visible");
    expect(classifyNoise(2.5)).toBe("strong");
  });
});

describe("largestSmoothSize", () => {
  const row = (width: number, height: number, measured: number, ok = true): ScanResult => ({
    width,
    height,
    ok,
    measured,
    reported: 30,
  });

  it("takes the biggest size at full rate, not the biggest size", () => {
    const rows = [row(640, 480, 30), row(1280, 720, 29.8), row(1920, 1080, 5)];
    expect(largestSmoothSize(rows)).toMatchObject({ width: 1280, height: 720 });
  });

  it("ignores refused and unmeasured sizes and does not depend on the order", () => {
    const rows = [
      row(1920, 1080, 30, false),
      row(1280, 720, 0),
      row(800, 600, 24),
      row(640, 480, 60),
    ];
    expect(largestSmoothSize(rows)).toMatchObject({ width: 800, height: 600 });
    expect(largestSmoothSize([row(640, 480, 23.9)])).toBeNull();
    expect(largestSmoothSize([])).toBeNull();
  });
});

describe("call preview", () => {
  it("scales the short side down to the profile and never up", () => {
    expect(callScale(1920, 1080, 720)).toBe(1.5);
    expect(callScale(1080, 1920, 360)).toBe(3); // phone held upright
    expect(callScale(640, 480, 720)).toBe(1);
    expect(callScale(0, 0, 720)).toBe(1);
  });

  it("compares with uncompressed YUY2", () => {
    // 1280*720*16*30 = 442 368 000 bit/s; / 1 200 000 = 368.64
    expect(callCompression(1280, 720, 30, 1200)).toBe(369);
    expect(callCompression(1280, 720, 30, 0)).toBe(0);
  });

  it("adds the start bit rate to every video codec of the answer, and only there", () => {
    const sdp = [
      "v=0",
      "m=video 9 UDP/TLS/RTP/SAVPF 96 97 102",
      "a=rtpmap:96 VP8/90000",
      "a=rtpmap:97 rtx/90000",
      "a=fmtp:97 apt=96",
      "a=rtpmap:102 H264/90000",
      "a=fmtp:102 profile-level-id=42e01f",
      "",
    ].join("\r\n");
    const extra = "x-google-start-bitrate=1200;x-google-min-bitrate=1200";
    expect(withCallBitrate(sdp, 1200).split("\r\n")).toEqual([
      "v=0",
      "m=video 9 UDP/TLS/RTP/SAVPF 96 97 102",
      "a=rtpmap:96 VP8/90000",
      `a=fmtp:96 ${extra}`,
      "a=rtpmap:97 rtx/90000",
      "a=fmtp:97 apt=96",
      "a=rtpmap:102 H264/90000",
      `a=fmtp:102 profile-level-id=42e01f;${extra}`,
      "",
    ]);
  });

  it("profiles grow in size and bit rate, the id is the number of lines", () => {
    for (const [i, p] of CALL_PROFILES.entries()) {
      expect(p.id).toBe(String(p.lines));
      if (i) expect(p.kbps).toBeGreaterThan(CALL_PROFILES[i - 1].kbps);
    }
  });
});

describe("camera controls", () => {
  const capabilities = {
    width: { min: 1, max: 1920 },
    brightness: { min: 0, max: 255, step: 1 },
    contrast: { min: 5, max: 5, step: 1 }, // nothing to choose
    exposureMode: ["manual", "continuous"],
    exposureTime: { min: 10, max: 1000, step: 10 },
    whiteBalanceMode: ["continuous"],
    colorTemperature: { min: 2800, max: 6500, step: 10 }, // no manual mode: cannot be set
    focusMode: ["manual"],
    focusDistance: { min: 0, max: 1 }, // no step reported
    zoom: { min: 100, max: 400, step: 10 },
    torch: true,
  };
  const settings = {
    brightness: 300, // out of range: some drivers do this
    exposureMode: "continuous",
    exposureTime: 250,
    focusMode: "manual",
    zoom: 100,
    torch: false,
  };
  const controls = cameraControls(capabilities, settings);
  const byId = (id: string) => {
    const control = controls.find((c) => c.id === id);
    if (!control) throw new Error(id);
    return control;
  };

  it("offers only what can be changed", () => {
    expect(controls.map((c) => c.id)).toEqual([
      "exposureMode",
      "brightness",
      "exposureTime",
      "focusDistance",
      "zoom",
      "torch",
    ]);
  });

  it("keeps values in range and fills in what the driver left out", () => {
    expect(byId("brightness")).toMatchObject({ value: 255, step: 1, mode: null });
    expect(byId("exposureTime")).toMatchObject({ value: 250, mode: "exposureMode" });
    expect(byId("focusDistance")).toMatchObject({ value: 0.5, step: 0.01 });
    expect(byId("exposureMode")).toMatchObject({ kind: "auto", on: true });
    expect(byId("torch")).toMatchObject({ kind: "torch", on: false });
  });

  it("torch: array form, and an empty list is no torch", () => {
    expect(cameraControls({ torch: [false, true] }, {}).map((c) => c.id)).toEqual(["torch"]);
    expect(cameraControls({ torch: [] }, {})).toEqual([]);
    expect(cameraControls({}, {})).toEqual([]);
  });

  it("a value under an automatic mode switches the mode off", () => {
    expect(controlConstraint(byId("exposureTime"), 500)).toEqual({
      exposureMode: "manual",
      exposureTime: 500,
    });
    expect(controlConstraint(byId("brightness"), 10)).toEqual({ brightness: 10 });
    expect(controlConstraint(byId("exposureMode"), true)).toEqual({ exposureMode: "continuous" });
    expect(controlConstraint(byId("exposureMode"), false)).toEqual({ exposureMode: "manual" });
    expect(controlConstraint(byId("torch"), true)).toEqual({ torch: true });
  });

  it("restores the first settings without switching an automatic mode off", () => {
    expect(restoreConstraint(controls, settings)).toEqual({
      exposureMode: "continuous",
      brightness: 255,
      zoom: 100,
      torch: false,
    });
    expect(restoreConstraint(controls, { exposureMode: "manual", exposureTime: 250 })).toEqual({
      exposureMode: "manual",
      exposureTime: 250,
    });
  });
});
