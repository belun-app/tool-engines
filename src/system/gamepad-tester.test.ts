import { describe, expect, it } from "vitest";
import {
  DRIFT_CLEAN_BELOW,
  DRIFT_MINOR_BELOW,
  RIM_SECTORS,
  STANDARD_BUTTONS,
  STANDARD_STICKS,
  autoStyle,
  axisMoved,
  buttonLabel,
  createRimTrace,
  describeGamepad,
  detectStyle,
  driftVerdict,
  readStick,
  recordRim,
  rimSector,
  summarizeDrift,
  summarizeProgress,
  summarizeRim,
} from "./gamepad-tester.js";

// Polling navigator.getGamepads() and rumble are hardware-bound (mount only);
// everything below operates on plain Gamepad-shaped objects.

describe("STANDARD_BUTTONS / STANDARD_STICKS", () => {
  it("follows the W3C Standard Gamepad order (17 buttons)", () => {
    expect(STANDARD_BUTTONS.map((b) => b.index)).toEqual([...Array(17).keys()]);
    expect(STANDARD_BUTTONS.map((b) => b.xbox)).toEqual([
      "A",
      "B",
      "X",
      "Y",
      "LB",
      "RB",
      "LT",
      "RT",
      "View",
      "Menu",
      "LS",
      "RS",
      "D-pad ↑",
      "D-pad ↓",
      "D-pad ←",
      "D-pad →",
      "Guide",
    ]);
    // PlayStation: the printed symbols, the same in every language; Nintendo swaps A/B and X/Y
    expect(STANDARD_BUTTONS.slice(0, 4).map((b) => b.playstation)).toEqual(["×", "○", "□", "△"]);
    expect(STANDARD_BUTTONS.slice(0, 4).map((b) => b.nintendo)).toEqual(["B", "A", "Y", "X"]);
    expect(STANDARD_BUTTONS.filter((b) => b.analog).map((b) => b.index)).toEqual([6, 7]);
  });

  it("maps the sticks to axes 0/1 and 2/3 with clicks on 10/11", () => {
    expect(STANDARD_STICKS).toEqual([
      { axisX: 0, axisY: 1, standard: "Left stick", clickButton: 10 },
      { axisX: 2, axisY: 3, standard: "Right stick", clickButton: 11 },
    ]);
  });
});

describe("readStick", () => {
  it("treats anything inside the radial dead zone as centred", () => {
    const r = readStick(0.05, -0.05);
    expect(r).toMatchObject({
      x: 0,
      y: 0,
      magnitude: 0,
      angleDegrees: null,
      direction: "",
      active: false,
    });
    expect(r.rawMagnitude).toBe(0.07);
    expect(readStick(0, 0).active).toBe(false);
  });

  it("reports compass bearings with up = N (negative y)", () => {
    expect(readStick(0, -1)).toMatchObject({
      angleDegrees: 0,
      direction: "N",
      magnitude: 1,
      y: -1,
    });
    expect(readStick(1, 0)).toMatchObject({ angleDegrees: 90, direction: "E", x: 1 });
    expect(readStick(0, 1)).toMatchObject({ angleDegrees: 180, direction: "S" });
    expect(readStick(-1, 0)).toMatchObject({ angleDegrees: 270, direction: "W" });
    expect(readStick(0.5, 0.5).direction).toBe("SE");
    expect(readStick(-0.5, -0.5)).toMatchObject({ angleDegrees: 315, direction: "NW" });
  });

  it("rescales past the dead zone so the edge reads 0 and the rim reads 1", () => {
    // (0.5, 0.5): |v| = 0.7071, scaled (0.7071 - 0.1) / 0.9 = 0.6746; x = 0.7071 * 0.6746 = 0.477
    const r = readStick(0.5, 0.5);
    expect(r.rawMagnitude).toBe(0.71);
    expect(r.magnitude).toBe(0.67);
    expect(r.x).toBe(0.48);
    expect(r.y).toBe(0.48);
    // 0.55 on the x axis: (0.55 - 0.1) / 0.9 = 0.5
    expect(readStick(0.55, 0).x).toBe(0.5);
  });

  it("caps magnitude at 1 on a square-clamped corner", () => {
    const r = readStick(1, 1);
    expect(r.rawMagnitude).toBe(1.41);
    expect(r.magnitude).toBe(1);
    expect(r.x).toBe(0.71);
  });

  it("clamps out-of-range axes and the dead zone, and zeroes non-finite input", () => {
    expect(readStick(5, 0)).toMatchObject({ rawX: 1, x: 1 });
    expect(readStick(Number.NaN, Number.POSITIVE_INFINITY)).toMatchObject({
      rawX: 0,
      rawY: 0,
      active: false,
    });
    // dead zone 0 -> any movement is active; negative clamps to 0
    expect(readStick(0.01, 0, -1).active).toBe(true);
    // dead zone 2 clamps to 0.95
    expect(readStick(0.9, 0, 2).active).toBe(false);
    expect(readStick(1, 0, 2).active).toBe(true);
  });
});

describe("summarizeDrift", () => {
  it("is pending with no samples", () => {
    expect(summarizeDrift([])).toEqual({
      samples: 0,
      maxMagnitude: 0,
      averageMagnitude: 0,
      offCentreShare: 0,
      requiredDeadZonePercent: 0,
      verdict: "pending",
    });
  });

  it("calls a stick under 5 % clean", () => {
    const r = summarizeDrift([
      { x: 0, y: 0 },
      { x: 0.02, y: 0 },
    ]);
    expect(r).toEqual({
      samples: 2,
      maxMagnitude: 0.02,
      averageMagnitude: 0.01,
      offCentreShare: 0.5,
      requiredDeadZonePercent: 2,
      verdict: "clean",
    });
  });

  it("calls 5–15 % minor and 15 %+ drifting", () => {
    expect(summarizeDrift([{ x: 0.1, y: 0 }]).verdict).toBe("minor");
    // (0.3, 0.4) -> 0.5
    const r = summarizeDrift([{ x: 0.3, y: 0.4 }]);
    expect(r.verdict).toBe("drifting");
    expect(r.maxMagnitude).toBe(0.5);
    expect(r.requiredDeadZonePercent).toBe(50);
  });

  it("ignores junk samples", () => {
    const r = summarizeDrift([
      { x: Number.NaN, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(r.verdict).toBe("clean");
    expect(r.offCentreShare).toBe(0);
  });

  it("gives one printed offset one verdict", () => {
    // (0, 0.049) and (0.03, 0.04) both print as 0.05: both are a slight offset.
    const a = summarizeDrift([{ x: 0, y: 0.049 }]);
    const b = summarizeDrift([{ x: 0.03, y: 0.04 }]);
    expect(a.maxMagnitude).toBe(0.05);
    expect(b.maxMagnitude).toBe(0.05);
    expect(a.verdict).toBe("minor");
    expect(b.verdict).toBe("minor");
    // 0.044 prints as 0.04 and stays clean; 0.149 prints as 0.15 and is drift.
    expect(summarizeDrift([{ x: 0.044, y: 0 }]).verdict).toBe("clean");
    expect(summarizeDrift([{ x: 0.149, y: 0 }]).verdict).toBe("drifting");
  });

  it("asks for the smallest dead zone without float noise", () => {
    // 0.07 × 100 is 7.000000000000001 in floats; the dead zone is still 7 %, not 8 %.
    expect(summarizeDrift([{ x: 0.07, y: 0 }]).requiredDeadZonePercent).toBe(7);
    expect(summarizeDrift([{ x: 0, y: 0.14 }]).requiredDeadZonePercent).toBe(14);
    expect(summarizeDrift([{ x: 0.03, y: 0.04 }]).requiredDeadZonePercent).toBe(5);
    expect(summarizeDrift([{ x: 0.051, y: 0 }]).requiredDeadZonePercent).toBe(6);
    // A dead zone equal to the offset already silences it.
    expect(readStick(0.03, 0.04, 0.05).active).toBe(false);
  });
});

describe("summarizeDrift edge cases", () => {
  it("needs no dead zone when the offset prints as 0.00", () => {
    expect(summarizeDrift([{ x: 1e-7, y: 0 }])).toMatchObject({
      maxMagnitude: 0,
      requiredDeadZonePercent: 0,
      verdict: "clean",
    });
  });

  it("never asks for more than 100 %", () => {
    expect(summarizeDrift([{ x: 1, y: 1 }]).requiredDeadZonePercent).toBe(100);
  });
});

describe("readStick rounding", () => {
  it("rounds a half up as a reader does by hand", () => {
    // (0.5 − 0.2) / 0.8 = 0.375, computed as 0.37499999999999994
    expect(readStick(0.5, 0, 0.2).magnitude).toBe(0.38);
  });
});

describe("axisMoved", () => {
  it("counts travel from the first reading, so an axis resting at −1 is not tested", () => {
    expect(axisMoved(-1, -1)).toBe(false);
    expect(axisMoved(-1, -0.6)).toBe(false);
    expect(axisMoved(-1, -0.5)).toBe(true);
    expect(axisMoved(0, 0.5)).toBe(true);
    expect(axisMoved(0, -0.49)).toBe(false);
    expect(axisMoved(0, Number.NaN)).toBe(false);
  });
});

describe("driftVerdict", () => {
  it("uses the two bands printed on the page", () => {
    expect([DRIFT_CLEAN_BELOW, DRIFT_MINOR_BELOW]).toEqual([0.05, 0.15]);
    expect(driftVerdict(0)).toBe("clean");
    expect(driftVerdict(0.04)).toBe("clean");
    expect(driftVerdict(0.05)).toBe("minor");
    expect(driftVerdict(0.14)).toBe("minor");
    expect(driftVerdict(0.15)).toBe("drifting");
    expect(driftVerdict(Number.NaN)).toBe("clean");
  });
});

describe("stick edge test", () => {
  /** A full slow turn at radius r(bearing), one reading per degree. */
  const turn = (radius: (deg: number) => number) => {
    const trace = createRimTrace();
    for (let deg = 0; deg < 360; deg++) {
      const r = radius(deg);
      const rad = (deg * Math.PI) / 180;
      recordRim(trace, Math.sin(rad) * r, -Math.cos(rad) * r);
    }
    return trace;
  };

  it("puts straight up in sector 0 and right in sector 9", () => {
    expect(RIM_SECTORS).toBe(36);
    expect(rimSector(0, -1)).toBe(0);
    expect(rimSector(1, 0)).toBe(9);
    expect(rimSector(0, 1)).toBe(18);
    expect(rimSector(-1, 0)).toBe(27);
    expect(rimSector(-0.01, -1)).toBe(0);
  });

  it("is pending with nothing recorded and ignores small pushes", () => {
    const trace = createRimTrace();
    expect(recordRim(trace, 0.3, 0)).toBe(false);
    expect(summarizeRim(trace)).toMatchObject({ covered: 0, verdict: "pending", minBearing: null });
  });

  it("only reports growth, so the page redraws on change", () => {
    const trace = createRimTrace();
    expect(recordRim(trace, 0.8, 0)).toBe(true);
    expect(recordRim(trace, 0.7, 0)).toBe(false);
    expect(recordRim(trace, 0.9, 0)).toBe(true);
    expect(trace[9]).toBeCloseTo(0.9);
  });

  it("calls a full round turn a full range", () => {
    const r = summarizeRim(turn(() => 1));
    expect(r).toMatchObject({ covered: 36, minRadius: 1, maxRadius: 1, verdict: "round" });
    expect(r.averageErrorPercent).toBe(0);
  });

  it("is partial until every direction is visited", () => {
    const trace = turn((deg) => (deg < 180 ? 1 : 0));
    const r = summarizeRim(trace);
    expect(r.verdict).toBe("partial");
    expect(r.covered).toBeGreaterThan(15);
    expect(r.covered).toBeLessThan(36);
  });

  it("finds the direction a worn stick does not reach", () => {
    // Full travel except a 30° arc towards down-left (210°–240°), where it stops at 0.8.
    const r = summarizeRim(turn((deg) => (Math.abs(deg - 225) <= 15 ? 0.8 : 1)));
    expect(r.verdict).toBe("short");
    expect(r.minRadius).toBe(0.8);
    expect(r.minBearing).toBe(220);
    expect(r.averageErrorPercent).toBeGreaterThan(0);
  });

  it("calls a square-gate output square, not short", () => {
    // x and y both reach 1 at the diagonals: radius 1/max(|sin|, |cos|).
    const r = summarizeRim(
      turn((deg) => {
        const rad = (deg * Math.PI) / 180;
        return 1 / Math.max(Math.abs(Math.sin(rad)), Math.abs(Math.cos(rad)));
      }),
    );
    expect(r.verdict).toBe("square");
    expect(r.maxRadius).toBe(1.41);
    expect(r.minRadius).toBe(1);
  });

  it("survives junk in the trace", () => {
    expect(summarizeRim([Number.NaN, -1] as number[])).toMatchObject({ verdict: "pending" });
    // An impossible reading is capped at the square corner, 1.41.
    expect(summarizeRim([5] as number[])).toMatchObject({ covered: 1, maxRadius: 1.41 });
  });
});

describe("detectStyle / describeGamepad / buttonLabel", () => {
  it("detects the controller family from Chrome and Firefox ids", () => {
    expect(detectStyle("Xbox 360 Controller (XInput STANDARD GAMEPAD)")).toBe("xbox");
    expect(detectStyle("045e-0b13-Xbox Wireless Controller")).toBe("xbox");
    expect(
      detectStyle("DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)"),
    ).toBe("playstation");
    expect(detectStyle("054c-09cc-Wireless Controller")).toBe("playstation");
    expect(detectStyle("Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)")).toBe(
      "nintendo",
    );
    expect(detectStyle("Logitech Dual Action (Vendor: 046d Product: c216)")).toBe("generic");
    expect(detectStyle("")).toBe("generic");
  });

  it("parses vendor/product ids and strips the parenthetical from the name", () => {
    const info = describeGamepad({
      index: 1,
      id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
      mapping: "standard",
      buttons: Array(17).fill({ pressed: false, value: 0 }),
      axes: [0, 0, 0, 0],
      vibrationActuator: {},
    });
    expect(info).toEqual({
      index: 1,
      id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
      name: "Wireless Controller",
      vendorId: "054c",
      productId: "09cc",
      mapping: "standard",
      standardMapping: true,
      buttons: 17,
      axes: 4,
      maker: "playstation",
      style: "playstation",
      hasVibration: true,
    });
  });

  it("parses Firefox-style vendor-product prefixes", () => {
    const info = describeGamepad({ id: "045E-028E-Xbox 360 Wired Controller", mapping: "" });
    expect(info).toMatchObject({
      vendorId: "045e",
      productId: "028e",
      standardMapping: false,
      maker: "xbox",
      style: "generic",
    });
  });

  it("names a standard pad of an unknown maker by position", () => {
    for (const id of [
      "Logitech Dual Action (STANDARD GAMEPAD Vendor: 046d Product: c216)",
      "8BitDo SN30 Pro (STANDARD GAMEPAD Vendor: 2dc8 Product: 6101)",
      "USB Gamepad (STANDARD GAMEPAD Vendor: 0079 Product: 0011)",
    ]) {
      expect(autoStyle(id, "standard")).toBe("standard");
      expect(describeGamepad({ id, mapping: "standard" }).style).toBe("standard");
    }
    expect(autoStyle("Xbox 360 Controller (XInput STANDARD GAMEPAD)", "standard")).toBe("xbox");
  });

  it("keeps bare indices on a non-standard mapping, whatever the maker", () => {
    // Read without the standard mapping a DualShock 4 reports □ at index 0, not ×.
    expect(autoStyle("054c-05c4-Wireless Controller", "")).toBe("generic");
    expect(autoStyle("Logitech Dual Action", "")).toBe("generic");
    expect(describeGamepad({ id: "054c-05c4-Wireless Controller", mapping: "" })).toMatchObject({
      maker: "playstation",
      style: "generic",
    });
  });

  it("returns defaults for null / partial pads", () => {
    expect(describeGamepad(null)).toMatchObject({ id: "", buttons: 0, style: "generic" });
    expect(describeGamepad({})).toMatchObject({ index: 0, name: "", hasVibration: false });
  });

  it("labels buttons per family and falls back to the bare index", () => {
    const a = STANDARD_BUTTONS[0];
    expect(buttonLabel(a, "xbox")).toBe("A");
    expect(buttonLabel(a, "playstation")).toBe("×");
    expect(buttonLabel(a, "nintendo")).toBe("B");
    expect(buttonLabel(a, "generic")).toBe("B0");
    expect(buttonLabel(a, "standard")).toBe("Face ↓");
    expect(STANDARD_BUTTONS.map((b) => buttonLabel(b, "standard"))).toEqual([
      "Face ↓",
      "Face →",
      "Face ←",
      "Face ↑",
      "L bumper",
      "R bumper",
      "L trigger",
      "R trigger",
      "Select",
      "Start",
      "L stick",
      "R stick",
      "D-pad ↑",
      "D-pad ↓",
      "D-pad ←",
      "D-pad →",
      "Home",
    ]);
  });
});

describe("summarizeProgress (gamepad)", () => {
  it("is empty for a pad without inputs", () => {
    expect(summarizeProgress([], [], 0, 0)).toMatchObject({
      percent: 0,
      complete: false,
      remaining: [],
    });
  });

  it("measures coverage against the pad's own counts", () => {
    // 3 of 21 inputs -> 14.3 % -> 14
    const p = summarizeProgress([0, 1], [0], 17, 4, "xbox");
    expect(p).toMatchObject({
      buttonsTested: 2,
      buttonsTotal: 17,
      axesTested: 1,
      axesTotal: 4,
      percent: 14,
    });
    expect(p.remaining.slice(0, 3)).toEqual(["X", "Y", "LB"]);
    expect(p.remaining.slice(-3)).toEqual(["Axis 1", "Axis 2", "Axis 3"]);
  });

  it("names buttons past the standard 17 as on the grid and ignores out-of-range presses", () => {
    const p = summarizeProgress([99], [], 18, 0);
    expect(p.buttonsTested).toBe(0);
    expect(p.remaining.at(-1)).toBe("B17");
    expect(p.remaining[0]).toBe("B0");
  });

  it("takes the page's words for axes and extra buttons", () => {
    const p = summarizeProgress([], [], 18, 2, "playstation", {
      button: (i) => `Кнопка ${i}`,
      axis: (i) => `Ось ${i}`,
    });
    expect(p.remaining.slice(0, 4)).toEqual(["×", "○", "□", "△"]);
    expect(p.remaining.slice(-3)).toEqual(["Кнопка 17", "Ось 0", "Ось 1"]);
    expect(p.remaining.join(" ")).not.toMatch(/Axis|Button|Cross/);
  });

  it("names the position set in the page's words", () => {
    const p = summarizeProgress([], [], 3, 0, "standard", { position: (i) => `Кнопка ${i}` });
    expect(p.remaining).toEqual(["Кнопка 0", "Кнопка 1", "Кнопка 2"]);
    expect(summarizeProgress([], [], 1, 0, "standard").remaining).toEqual(["Face ↓"]);
  });

  it("completes a small arcade stick", () => {
    expect(summarizeProgress([0, 1, 2], [0, 1], 3, 2)).toMatchObject({
      percent: 100,
      complete: true,
    });
  });
});
