import { describe, expect, it } from "vitest";
import {
  calcAspectRatio,
  cropToRatio,
  evenSize,
  fitToFormat,
  isPixelSize,
  nearestAspectRatio,
  padToCanvas,
  padToRatio,
  parseFormat,
  parseSide,
  printPixels,
} from "./aspect-ratio-calculator.js";

describe("calcAspectRatio", () => {
  it("reduces common resolutions to their ratio", () => {
    expect(calcAspectRatio(1920, 1080).ratioString).toBe("16:9"); // gcd 120
    expect(calcAspectRatio(1024, 768).ratioString).toBe("4:3"); // gcd 256
    expect(calcAspectRatio(2560, 1080).ratioString).toBe("64:27"); // gcd 40
    expect(calcAspectRatio(1080, 1920).ratioString).toBe("9:16");
    expect(calcAspectRatio(500, 500).ratioString).toBe("1:1");
  });

  it("returns ratio parts as numbers", () => {
    const r = calcAspectRatio(1920, 1080);
    expect(r.ratioWidth).toBe(16);
    expect(r.ratioHeight).toBe(9);
    expect(r.scaledHeight).toBeNull();
    expect(r.scaledWidth).toBeNull();
  });

  it("scales a new width to a height and a new height to a width", () => {
    // 1280 * 1080 / 1920 = 720 ; 480 * 1920 / 1080 = 853.33 -> 853
    const r = calcAspectRatio(1920, 1080, 1280, 480);
    expect(r.scaledHeight).toBe(720);
    expect(r.scaledWidth).toBe(853);
  });

  it("ignores zero, negative and non-finite target sizes", () => {
    const r = calcAspectRatio(1920, 1080, 0, -5);
    expect(r.scaledHeight).toBeNull();
    expect(r.scaledWidth).toBeNull();
    expect(calcAspectRatio(1920, 1080, Number.NaN, null).scaledHeight).toBeNull();
  });

  it("has no size for a result that rounds to 0 pixels", () => {
    // 0.5 * 9 / 16 = 0.28 -> 0 ; 1 * 9 / 16 = 0.56 -> 1
    expect(calcAspectRatio(1920, 1080, 0.5).scaledHeight).toBeNull();
    expect(calcAspectRatio(1080, 1920, null, 0.5).scaledWidth).toBeNull();
    expect(calcAspectRatio(1920, 1080, 1).scaledHeight).toBe(1);
  });

  it("returns the invalid result for zero, negative or non-finite originals", () => {
    for (const [w, h] of [
      [0, 1080],
      [1920, 0],
      [-1920, 1080],
      [Number.NaN, 1080],
      [1920, Number.POSITIVE_INFINITY],
    ]) {
      const r = calcAspectRatio(w, h, 100, 100);
      expect(r.ratioString).toBe("—");
      expect(r.ratioWidth).toBe(0);
      expect(r.scaledHeight).toBeNull();
    }
  });

  it("handles very large and coprime sizes", () => {
    expect(calcAspectRatio(7680, 4320).ratioString).toBe("16:9");
    expect(calcAspectRatio(1366, 768).ratioString).toBe("683:384");
    expect(calcAspectRatio(1001, 1000).ratioString).toBe("1001:1000");
  });

  it("reduces decimal sizes by their true ratio", () => {
    expect(calcAspectRatio(1.5, 2.5).ratioString).toBe("3:5");
    expect(calcAspectRatio(0.4, 1).ratioString).not.toBe("0:1");
  });
});

describe("decimal form and nearest named format", () => {
  it("names ultrawide and odd laptop sizes by the format they are sold as", () => {
    expect(calcAspectRatio(2560, 1080).nearest).toEqual({ label: "21:9", exact: false });
    expect(calcAspectRatio(3440, 1440).nearest).toEqual({ label: "21:9", exact: false });
    expect(calcAspectRatio(1366, 768).nearest).toEqual({ label: "16:9", exact: false });
    expect(calcAspectRatio(2.39, 1).nearest).toEqual({ label: "21:9", exact: false });
  });

  it("marks an exact match with a different spelling (8:5 is 16:10)", () => {
    expect(calcAspectRatio(1920, 1200).nearest).toEqual({ label: "16:10", exact: true });
    expect(calcAspectRatio(1080, 1728).nearest).toEqual({ label: "10:16", exact: true });
  });

  it("returns no nearest format when the reduced ratio already is the name", () => {
    expect(calcAspectRatio(1920, 1080).nearest).toBeNull();
    expect(calcAspectRatio(1080, 1350).nearest).toBeNull(); // 4:5
    expect(calcAspectRatio(1000, 1000).nearest).toBeNull();
  });

  it("keeps neighbouring formats apart", () => {
    expect(nearestAspectRatio(1.85, 1)).toBeNull(); // 1.85:1 is not 16:9
    expect(nearestAspectRatio(1280, 1024)?.label).toBe("5:4");
    expect(nearestAspectRatio(1024, 768)?.label).toBe("4:3");
  });

  it("returns the decimal width-to-height ratio", () => {
    expect(calcAspectRatio(2560, 1080).decimal).toBeCloseTo(2.37, 3);
    expect(calcAspectRatio(1.85, 1).decimal).toBe(1.85);
    expect(calcAspectRatio(0, 1).decimal).toBe(0);
    expect(calcAspectRatio(0, 1).nearest).toBeNull();
  });
});

describe("phone formats", () => {
  it("names 19.5:9 and 20:9 screens in both orientations", () => {
    expect(calcAspectRatio(1440, 3120).nearest).toEqual({ label: "9:19.5", exact: true });
    expect(calcAspectRatio(1206, 2622).nearest).toEqual({ label: "9:19.5", exact: false });
    expect(calcAspectRatio(1080, 2400).ratioString).toBe("9:20");
    expect(calcAspectRatio(1080, 2400).nearest).toBeNull();
    expect(nearestAspectRatio(2340, 1080)?.label).toBe("19.5:9");
  });

  it("does not steal the ultrawide and cinema names", () => {
    expect(nearestAspectRatio(21, 9)).toEqual({ label: "21:9", exact: true });
    expect(nearestAspectRatio(2.39, 1)?.label).toBe("21:9");
    expect(nearestAspectRatio(2, 1)).toBeNull();
  });
});

describe("parseFormat", () => {
  const ratio = (width: number, height: number) => ({ kind: "ratio", width, height });
  const size = (width: number, height: number) => ({ kind: "size", width, height });

  it.each([
    ["16:9", ratio(16, 9)],
    ["16/9", ratio(16, 9)],
    [" 16 : 9 ", ratio(16, 9)],
    ["16 на 9", ratio(16, 9)],
    ["16 к 9", ratio(16, 9)],
    ["16 by 9", ratio(16, 9)],
    ["16 9", ratio(16, 9)],
    ["10x15 см", ratio(10, 15)],
    ["3,5х4,5 см", ratio(3.5, 4.5)],
    ["2,39:1", ratio(2.39, 1)],
    ["1.85", ratio(1.85, 1)],
    ["239:100", ratio(239, 100)],
  ])("reads the ratio %s", (text, expected) => {
    expect(parseFormat(text, "ru")).toEqual(expected);
  });

  it.each([
    ["1920x1080", size(1920, 1080)],
    ["1920х1080", size(1920, 1080)], // Cyrillic х
    ["1920×1080 px", size(1920, 1080)],
    ["1920X1080", size(1920, 1080)],
    ["1920*1080 пикселей", size(1920, 1080)],
    ["1920px x 1080px", size(1920, 1080)],
    ["1920pxx1080px", size(1920, 1080)],
    ["1 920 × 1 080", size(1920, 1080)],
    ["1920 1080", size(1920, 1080)],
    ["640 480", size(640, 480)],
    ["320:240", size(320, 240)],
    ["1080p", size(1920, 1080)],
    ["4K", size(3840, 2160)],
    ["4К", size(3840, 2160)], // Cyrillic К
    ["Full HD", size(1920, 1080)],
    ["2k", size(2560, 1440)],
    ["8K", size(7680, 4320)],
  ])("reads the size %s", (text, expected) => {
    expect(parseFormat(text, "ru")).toEqual(expected);
  });

  it("reads a thousands comma in English and a decimal comma in Russian", () => {
    expect(parseFormat("1,920x1,080", "en")).toEqual(size(1920, 1080));
    expect(parseFormat("2,390:1", "ru")).toEqual(ratio(2.39, 1));
  });

  it.each([
    "",
    "  ",
    "abc",
    "16",
    "1920",
    "1 920",
    "16:",
    ":9",
    "16:0",
    "-16:9",
    "1:2:3",
    "16x9x1",
    "0,0",
    "constructor",
    "15.5",
  ])("rejects %j", (text) => {
    expect(parseFormat(text, "ru")).toBeNull();
  });

  it("treats only whole sides of 200 and more as pixels", () => {
    expect(isPixelSize(200, 200)).toBe(true);
    expect(isPixelSize(199, 1080)).toBe(false);
    expect(isPixelSize(1920.5, 1080)).toBe(false);
    expect(isPixelSize(Number.POSITIVE_INFINITY, 1080)).toBe(false);
  });
});

describe("parseSide", () => {
  it.each([
    [" 1920 ", 1920],
    ["1080px", 1080],
    ["1080 PX", 1080],
    ["1080 пикселей", 1080],
    ["1080 пкс.", 1080],
    ["1 920 px", 1920],
    ["1.85", 1.85],
    ["3,5 см", 3.5],
  ])("reads %j", (text, expected) => {
    expect(parseSide(text, "ru")).toBe(expected);
  });

  it("reads a thousands comma in English", () => {
    expect(parseSide("1,920px", "en")).toBe(1920);
  });

  it.each(["", " ", "px", "abc", "0", "0px", "-5px", "1920x1080", "1080p", "1e21"])(
    "rejects %j",
    (text) => {
      expect(parseSide(text)).toBeNull();
    },
  );
});

describe("cropToRatio", () => {
  it("cuts the height when the target is wider", () => {
    // 4032 * 9 / 16 = 2268; 3024 - 2268 = 756 = 25 %
    expect(cropToRatio(4032, 3024, 16, 9)).toEqual({
      width: 4032,
      height: 2268,
      axis: "height",
      removed: 756,
      lost: 0.25,
    });
  });

  it("cuts the width when the target is narrower", () => {
    // 1080 * 9 / 16 = 607.5 -> 608; 1 - 607.5 / 1920 = 68.36 %
    const r = cropToRatio(1920, 1080, 9, 16);
    expect(r).toMatchObject({ width: 608, height: 1080, axis: "width", removed: 1312 });
    expect(r?.lost).toBeCloseTo(0.68359, 5);
  });

  it("removes nothing when the shapes match, even with float sides", () => {
    expect(cropToRatio(1920, 1080, 16, 9)).toMatchObject({ axis: null, removed: 0, lost: 0 });
    expect(cropToRatio(0.3, 0.1, 3, 1)?.axis).toBeNull();
  });

  it("rejects zero, negative and non-finite sides", () => {
    expect(cropToRatio(0, 1080, 16, 9)).toBeNull();
    expect(cropToRatio(1920, -1, 16, 9)).toBeNull();
    expect(cropToRatio(1920, 1080, Number.NaN, 9)).toBeNull();
    expect(cropToRatio(1920, 1080, 16, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("padToCanvas and padToRatio", () => {
  it("adds bars at the top and bottom of a taller canvas", () => {
    // 1080 * 1080 / 1920 = 607.5 -> 608; (1920 - 608) / 2 = 656
    expect(padToCanvas(1920, 1080, 1080, 1920)).toMatchObject({
      frameWidth: 1080,
      frameHeight: 608,
      bars: "topBottom",
      before: 656,
      after: 656,
    });
  });

  it("adds bars at the sides of a wider canvas", () => {
    expect(padToCanvas(1920, 1080, 3440, 1440)).toMatchObject({
      frameWidth: 2560,
      frameHeight: 1440,
      bars: "sides",
      before: 440,
      after: 440,
    });
  });

  it("splits an odd remainder so frame and bars add up to the canvas", () => {
    const r = padToCanvas(1920, 1080, 1366, 768);
    expect(r).toMatchObject({ frameWidth: 1365, bars: "sides", before: 0, after: 1 });
    const c = padToRatio(1920, 1080, 9, 16); // 1920 * 16 / 9 = 3413.33 -> 3413
    expect(c).toMatchObject({ canvasWidth: 1920, canvasHeight: 3413, before: 1166, after: 1167 });
  });

  it("reports no bars when the shapes match", () => {
    expect(padToCanvas(1280, 720, 1920, 1080)).toMatchObject({ frameWidth: 1920, bars: null });
    expect(padToRatio(1920, 1080, 16, 9)).toMatchObject({ canvasWidth: 1920, bars: null });
  });

  it("widens the canvas for a wider target ratio", () => {
    // 1080 * 16 / 9 = 1920
    expect(padToRatio(1080, 1080, 16, 9)).toMatchObject({
      canvasWidth: 1920,
      canvasHeight: 1080,
      bars: "sides",
      before: 420,
      after: 420,
    });
  });

  it("rejects invalid sides", () => {
    expect(padToCanvas(1920, 0, 1080, 1920)).toBeNull();
    expect(padToRatio(1920, 1080, 0, 16)).toBeNull();
  });
});

describe("fitToFormat", () => {
  it("gives the enlargement of the crop for an exact size", () => {
    const r = fitToFormat(1920, 1080, { kind: "size", width: 1080, height: 1920 });
    expect(r?.cropScale).toBeCloseTo(1920 / 1080, 10);
    expect(r?.stretch).toBeCloseTo((9 / 16) * (9 / 16), 10);
    expect(r?.same).toBe(false);
  });

  it("gives a scale below 1 when the source is larger than the target", () => {
    const r = fitToFormat(4032, 3024, { kind: "size", width: 1920, height: 1080 });
    expect(r?.cropScale).toBeCloseTo(1920 / 4032, 10);
    expect(r?.pad).toMatchObject({ frameWidth: 1440, frameHeight: 1080, before: 240 });
  });

  it("has no scale for a bare ratio and stretches 4:3 to 16:9 by a third", () => {
    const r = fitToFormat(1024, 768, { kind: "ratio", width: 16, height: 9 });
    expect(r?.cropScale).toBeNull();
    expect(r?.stretch).toBeCloseTo(4 / 3, 10);
  });

  it("says when nothing has to change, and rejects invalid input", () => {
    expect(fitToFormat(1280, 720, { kind: "ratio", width: 16, height: 9 })?.same).toBe(true);
    expect(fitToFormat(0, 720, { kind: "ratio", width: 16, height: 9 })).toBeNull();
  });
});

describe("evenSize", () => {
  it("rounds both sides to even numbers along the ratio", () => {
    expect(evenSize(16, 9, { width: 1000 })).toEqual({ width: 1000, height: 562 }); // 562.5
    expect(evenSize(1366, 768, { width: 1920 })).toEqual({ width: 1920, height: 1080 }); // 1079.47
    expect(evenSize(16, 9, { height: 480 })).toEqual({ width: 854, height: 480 }); // 853.33
    expect(evenSize(3, 2, { width: 1001 })).toEqual({ width: 1002, height: 668 });
  });

  it("never returns zero and rejects invalid input", () => {
    expect(evenSize(16, 9, { width: 0.4 })).toEqual({ width: 2, height: 2 });
    expect(evenSize(16, 9, { width: 0 })).toBeNull();
    expect(evenSize(0, 9, { height: 100 })).toBeNull();
  });
});

describe("printPixels", () => {
  it("converts centimetres to pixels at a print density", () => {
    expect([printPixels(10, 300), printPixels(15, 300)]).toEqual([1181, 1772]);
    expect([printPixels(3, 300), printPixels(4, 300)]).toEqual([354, 472]);
    expect([printPixels(21, 300), printPixels(29.7, 300)]).toEqual([2480, 3508]);
  });
});
