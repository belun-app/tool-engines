import { describe, expect, it } from "vitest";
import {
  GRADIENT_PRESETS,
  type GradientOptions,
  type Rgba,
  buildGradient,
  colorAlphaSource,
  formatColor,
  nextStop,
  parseColor,
  parseColorInput,
  parseGradient,
  repeatIsVisible,
  toHex,
} from "./css-gradient-generator.js";

const base: GradientOptions = {
  type: "linear",
  angle: 90,
  shape: "circle",
  stops: [
    { color: "#3b82f6", position: 0 },
    { color: "#ec4899", position: 100 },
  ],
};

describe("buildGradient", () => {
  it("builds a linear gradient", () => {
    expect(buildGradient(base)).toEqual({
      gradient: "linear-gradient(90deg, #3b82f6 0%, #ec4899 100%)",
      css: "background: linear-gradient(90deg, #3b82f6 0%, #ec4899 100%);",
      valid: true,
    });
  });

  it("writes stops in position order, whatever the row order (review B1/B2)", () => {
    // "+ Add stop" used to append #22d3ee 50% after the 100% stop: CSS clamps it to 100%.
    const added = buildGradient({
      ...base,
      stops: [...base.stops, { color: "#22d3ee", position: 50 }],
    });
    expect(added.gradient).toBe("linear-gradient(90deg, #3b82f6 0%, #22d3ee 50%, #ec4899 100%)");
    // Sliders dragged past each other.
    const crossed = buildGradient({
      ...base,
      stops: [
        { color: "#6366f1", position: 80 },
        { color: "#ec4899", position: 20 },
      ],
    });
    expect(crossed.gradient).toBe("linear-gradient(90deg, #ec4899 20%, #6366f1 80%)");
  });

  it("keeps the row order of stops at the same position (hard edge)", () => {
    const r = buildGradient({
      ...base,
      stops: [
        { color: "red", position: 50 },
        { color: "blue", position: 100 },
        { color: "green", position: 50 },
        { color: "black", position: 0 },
      ],
    });
    expect(r.gradient).toBe("linear-gradient(90deg, black 0%, red 50%, green 50%, blue 100%)");
  });

  it("builds radial circle and ellipse gradients (unknown shape -> circle)", () => {
    expect(buildGradient({ ...base, type: "radial" }).gradient).toBe(
      "radial-gradient(circle, #3b82f6 0%, #ec4899 100%)",
    );
    expect(buildGradient({ ...base, type: "radial", shape: "ellipse" }).gradient).toBe(
      "radial-gradient(ellipse, #3b82f6 0%, #ec4899 100%)",
    );
    expect(
      buildGradient({ ...base, type: "radial", shape: "oval" as unknown as "circle" }).gradient,
    ).toContain("radial-gradient(circle,");
  });

  it("adds radial size and centre only when they differ from the defaults", () => {
    expect(
      buildGradient({ ...base, type: "radial", size: "closest-side", x: 20, y: 75 }).gradient,
    ).toBe("radial-gradient(circle closest-side at 20% 75%, #3b82f6 0%, #ec4899 100%)");
    expect(
      buildGradient({ ...base, type: "radial", size: "farthest-corner", x: 50, y: 50 }).gradient,
    ).toBe("radial-gradient(circle, #3b82f6 0%, #ec4899 100%)");
    expect(
      buildGradient({ ...base, type: "radial", size: "huge" as unknown as "closest-side" })
        .gradient,
    ).toBe("radial-gradient(circle, #3b82f6 0%, #ec4899 100%)");
  });

  it("builds conic gradients with from-angle and centre", () => {
    expect(buildGradient({ ...base, type: "conic", angle: 0 }).gradient).toBe(
      "conic-gradient(#3b82f6 0%, #ec4899 100%)",
    );
    expect(buildGradient({ ...base, type: "conic", angle: 45, x: 30, y: 60 }).gradient).toBe(
      "conic-gradient(from 45deg at 30% 60%, #3b82f6 0%, #ec4899 100%)",
    );
  });

  it("prefixes repeating- for every type", () => {
    expect(buildGradient({ ...base, repeating: true }).gradient).toMatch(
      /^repeating-linear-gradient\(90deg,/,
    );
    expect(buildGradient({ ...base, type: "radial", repeating: true }).gradient).toMatch(
      /^repeating-radial-gradient\(circle,/,
    );
    expect(buildGradient({ ...base, type: "conic", angle: 0, repeating: true }).gradient).toMatch(
      /^repeating-conic-gradient\(#/,
    );
  });

  it("clamps angle 0..360 and positions 0..100, keeping one decimal", () => {
    const r = buildGradient({
      ...base,
      angle: 400.4,
      stops: [
        { color: " red ", position: -5 },
        { color: "blue", position: 33.64 },
        { color: "green", position: 250 },
      ],
    });
    expect(r.gradient).toBe("linear-gradient(360deg, red 0%, blue 33.6%, green 100%)");
    expect(buildGradient({ ...base, angle: 12.7 }).gradient).toMatch(/^linear-gradient\(12\.7deg/);
    expect(buildGradient({ ...base, angle: Number.NaN }).gradient).toMatch(
      /^linear-gradient\(0deg/,
    );
  });

  it("skips empty color stops and keeps a single stop", () => {
    const r = buildGradient({
      ...base,
      stops: [
        { color: "  ", position: 0 },
        { color: "rgb(0, 0, 0)", position: 50 },
      ],
    });
    expect(r.gradient).toBe("linear-gradient(90deg, rgb(0, 0, 0) 50%)");
  });

  it("returns the invalid result when no usable stops", () => {
    const invalid = { gradient: "", css: "", valid: false };
    expect(buildGradient({ ...base, stops: [] })).toEqual(invalid);
    expect(buildGradient({ ...base, stops: [{ color: "", position: 0 }] })).toEqual(invalid);
    expect(buildGradient(undefined as unknown as GradientOptions)).toEqual(invalid);
  });
});

describe("nextStop", () => {
  it("puts the new stop in the widest gap, in a colour not yet used", () => {
    const first = nextStop(base.stops);
    expect(first).toEqual({ color: "#22d3ee", position: 50 });
    const second = nextStop([...base.stops, first]);
    expect(second).toEqual({ color: "#facc15", position: 25 });
    // A gap at the edge counts too.
    expect(
      nextStop([
        { color: "#000000", position: 60 },
        { color: "#ffffff", position: 100 },
      ]),
    ).toMatchObject({ position: 30 });
  });

  it("the added stop shows up between its neighbours in the CSS", () => {
    const stops = [...base.stops];
    stops.push(nextStop(stops));
    stops.push(nextStop(stops));
    expect(buildGradient({ ...base, stops }).gradient).toBe(
      "linear-gradient(90deg, #3b82f6 0%, #facc15 25%, #22d3ee 50%, #ec4899 100%)",
    );
  });
});

describe("colours", () => {
  it("parses hex in all four lengths", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#0008")).toEqual({ r: 0, g: 0, b: 0, a: 0.53 });
    expect(parseColor("#6366F1")).toEqual({ r: 99, g: 102, b: 241, a: 1 });
    expect(parseColor("#6366f180")).toEqual({ r: 99, g: 102, b: 241, a: 0.5 });
    expect(parseColor("#12345")).toBeNull();
    expect(parseColor("6366f1")).toBeNull();
    expect(parseColorInput("6366f1")).toEqual({ r: 99, g: 102, b: 241, a: 1 });
  });

  it("parses rgb/rgba/hsl in comma and space syntax", () => {
    expect(parseColor("rgba(99, 102, 241, .5)")).toEqual({ r: 99, g: 102, b: 241, a: 0.5 });
    expect(parseColor("rgb(99 102 241 / 25%)")).toEqual({ r: 99, g: 102, b: 241, a: 0.25 });
    expect(parseColor("rgb(100%, 0%, 0%)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(toHex(parseColor("hsl(0, 100%, 50%)") as never)).toBe("#ff0000");
    expect(toHex(parseColor("hsl(240deg 100% 25%)") as never)).toBe("#000080");
    expect(parseColor("hsla(120, 100%, 50%, 0.3)")?.a).toBe(0.3);
    expect(parseColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseColor("rgb(1, 2)")).toBeNull();
    expect(parseColor("rebeccapurple")).toBeNull();
  });

  it("formats opaque colours as hex and translucent ones as rgba()", () => {
    expect(formatColor({ r: 99, g: 102, b: 241, a: 1 })).toBe("#6366f1");
    expect(formatColor({ r: 99, g: 102, b: 241, a: 0.456 })).toBe("rgba(99, 102, 241, 0.46)");
    expect(formatColor({ r: 0, g: 0, b: 0, a: 0 })).toBe("rgba(0, 0, 0, 0)");
  });
});

describe("parseGradient", () => {
  // The page resolves named colours through the browser; the tests stand in for it.
  const NAMED: Record<string, Rgba> = {
    red: { r: 255, g: 0, b: 0, a: 1 },
    blue: { r: 0, g: 0, b: 255, a: 1 },
    green: { r: 0, g: 128, b: 0, a: 1 },
  };
  const named = (t: string) => NAMED[t] ?? parseColor(t);
  const ok = (css: string) => {
    const r = parseGradient(css, named);
    if (!r.ok) throw new Error(`expected ok for ${css}: ${r.error}`);
    return r;
  };
  const roundTrip = (css: string) => buildGradient(ok(css).options).gradient;

  it("reads a full declaration and round-trips it", () => {
    const css = "background: linear-gradient(135deg, #f97316 0%, #ec4899 50%, #8b5cf6 100%);";
    expect(roundTrip(css)).toBe("linear-gradient(135deg, #f97316 0%, #ec4899 50%, #8b5cf6 100%)");
  });

  it("spreads stops without positions the way browsers do", () => {
    expect(roundTrip("linear-gradient(red, #00f, #0f0)")).toBe(
      "linear-gradient(180deg, #ff0000 0%, #0000ff 50%, #00ff00 100%)",
    );
    expect(roundTrip("linear-gradient(90deg, red 20%, blue, green, black 80%)")).toBe(
      "linear-gradient(90deg, #ff0000 20%, #0000ff 40%, #008000 60%, #000000 80%)",
    );
  });

  it("moves a stop placed before an earlier one up to it, as CSS renders it", () => {
    expect(roundTrip("linear-gradient(90deg, red 50%, blue 20%)")).toBe(
      "linear-gradient(90deg, #ff0000 50%, #0000ff 50%)",
    );
  });

  it("reads directions, angle units and legacy -webkit- syntax", () => {
    expect(ok("linear-gradient(to right, red, blue)").options.angle).toBe(90);
    expect(ok("linear-gradient(to left, red, blue)").options.angle).toBe(270);
    expect(ok("linear-gradient(0.25turn, red, blue)").options.angle).toBe(90);
    expect(ok("linear-gradient(-45deg, red, blue)").options.angle).toBe(315);
    expect(ok("-webkit-linear-gradient(left, red, blue)").options.angle).toBe(90);
    expect(ok("-webkit-linear-gradient(red, blue)").options.angle).toBe(180);
    const corner = ok("linear-gradient(to top right, red, blue)");
    expect(corner.options.angle).toBe(45);
    expect(corner.cornerKeyword).toBe("to top right");
    expect(ok("linear-gradient(to right, red, blue)").cornerKeyword).toBeUndefined();
    // The legacy start corner is just as box-dependent as "to bottom right".
    const legacyCorner = ok("-webkit-linear-gradient(top left, red, blue)");
    expect(legacyCorner.options.angle).toBe(135);
    expect(legacyCorner.cornerKeyword).toBe("top left");
    expect(ok("-webkit-linear-gradient(top, red, blue)").cornerKeyword).toBeUndefined();
    expect(ok("-webkit-linear-gradient(45deg, red, blue)").cornerKeyword).toBeUndefined();
  });

  it("reads radial shape, size and position", () => {
    expect(roundTrip("radial-gradient(circle at top left, red, blue)")).toBe(
      "radial-gradient(circle at 0% 0%, #ff0000 0%, #0000ff 100%)",
    );
    expect(roundTrip("radial-gradient(closest-side at 30% 70%, red, blue)")).toBe(
      "radial-gradient(ellipse closest-side at 30% 70%, #ff0000 0%, #0000ff 100%)",
    );
    expect(roundTrip("radial-gradient(red, blue)")).toBe(
      "radial-gradient(ellipse, #ff0000 0%, #0000ff 100%)",
    );
    expect(ok("radial-gradient(at right, red, blue)").options).toMatchObject({ x: 100, y: 50 });
  });

  it("reads conic from-angle, position and degree stops", () => {
    expect(roundTrip("conic-gradient(from 90deg at 25% 25%, red 0deg, blue 180deg)")).toBe(
      "conic-gradient(from 90deg at 25% 25%, #ff0000 0%, #0000ff 50%)",
    );
  });

  it("reads repeating gradients, rgba stops, two-position stops and extra layers", () => {
    const r = ok(
      "background-image: repeating-linear-gradient(45deg, rgba(0,0,0,.5) 0% 10%, #fff 10% 20%), url(a.png), linear-gradient(red, blue)",
    );
    expect(buildGradient(r.options).gradient).toBe(
      "repeating-linear-gradient(45deg, rgba(0, 0, 0, 0.5) 0%, rgba(0, 0, 0, 0.5) 10%, #ffffff 10%, #ffffff 20%)",
    );
    expect(r.ignoredLayers).toBe(1);
  });

  it("uses the resolver for named colours", () => {
    const resolve = (t: string) =>
      t === "rebeccapurple" ? { r: 102, g: 51, b: 153, a: 1 } : parseColor(t);
    const r = parseGradient("linear-gradient(rebeccapurple, white)", resolve);
    expect(r.ok && buildGradient(r.options).gradient).toBe(
      "linear-gradient(180deg, #663399 0%, #ffffff 100%)",
    );
  });

  it("reports what it cannot edit instead of loading a different gradient", () => {
    const err = (css: string) => {
      const r = parseGradient(css, named);
      return r.ok ? "ok" : r.error;
    };
    expect(err("   ")).toBe("empty");
    expect(err("background: #fff;")).toBe("no-gradient");
    expect(err("linear-gradient(red, blue")).toBe("unbalanced");
    expect(err("linear-gradient(to middle, red, blue)")).toBe("config");
    expect(err("radial-gradient(circle 40px at center, red, blue)")).toBe("config");
    expect(err("linear-gradient(red, notacolor)")).toBe("color");
    expect(err("linear-gradient(red 10px, blue)")).toBe("position");
    expect(err("linear-gradient(red -10%, blue 120%)")).toBe("position");
    expect(err("linear-gradient(red, 30%, blue)")).toBe("hint");
    expect(err("linear-gradient(90deg, red)")).toBe("stops");
  });

  it("every preset parses and round-trips to itself", () => {
    for (const p of GRADIENT_PRESETS) expect(roundTrip(p.css), p.id).toBe(p.css);
  });
});

describe("colorAlphaSource (stop code field)", () => {
  it("never takes alpha from the 4-digit prefix of a code being typed (acceptance blocker)", () => {
    // Typing #ff0000 key by key passes through #ff00, a valid #rgba with alpha 0.
    for (const prefix of ["#ff00", "1e3a", "#63ab"])
      expect(colorAlphaSource(prefix)).toBe("short-hex");
    for (const full of ["#ff0000", "1e3a8a", "#6366ab", "#f00", "red", "rgb(255, 0, 0)"])
      expect(colorAlphaSource(full)).toBe("none");
  });

  it("treats 8-digit hex, rgba()/hsla() with alpha and transparent as explicit", () => {
    for (const s of ["#00ff0080", "00ff00ff", "rgba(255,0,0,1)", "rgb(255 0 0 / 50%)"])
      expect(colorAlphaSource(s)).toBe("explicit");
    expect(colorAlphaSource("hsla(0, 100%, 50%, 0.3)")).toBe("explicit");
    expect(colorAlphaSource(" Transparent ")).toBe("explicit");
    expect(colorAlphaSource("rgba(255,0,0")).toBe("none");
  });
});

describe("repeatIsVisible", () => {
  it("is false when the stops span 0-100%, true when either end is inside", () => {
    expect(repeatIsVisible([{ position: 0 }, { position: 100 }])).toBe(false);
    expect(repeatIsVisible([{ position: 0 }, { position: 10 }])).toBe(true);
    expect(repeatIsVisible([{ position: 100 }, { position: 20 }])).toBe(true);
    expect(repeatIsVisible([])).toBe(false);
  });
});
