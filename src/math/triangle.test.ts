import { describe, expect, it } from "vitest";
import {
  type TriangleInput,
  type TriangleResult,
  calculateTriangle,
  exactArea,
  formatAngle,
  formatSolutionText,
  formatSurd,
  formatTriangleValue,
  parseAngle,
  parseLength,
  placeTriangle,
  simplifySqrt,
  solveTriangle,
  splitUnit,
  surd,
  surdValue,
  triangleGeometry,
  triangleSteps,
} from "./triangle.js";

function ok(a: number, b: number, c: number): TriangleResult {
  const r = calculateTriangle(a, b, c);
  if (!r.valid) throw new Error(`expected a valid triangle, got ${r.error}`);
  return r;
}

describe("calculateTriangle", () => {
  it("solves the 3-4-5 right triangle", () => {
    const r = ok(3, 4, 5);
    expect(r.area).toBeCloseTo(6, 10); // 3 * 4 / 2
    expect(r.perimeter).toBe(12);
    // A opposite 3: asin(3/5) = 36.8699°, B opposite 4: 53.1301°, C = 90°
    expect(r.angleA).toBeCloseTo(36.8699, 4);
    expect(r.angleB).toBeCloseTo(53.1301, 4);
    expect(r.angleC).toBeCloseTo(90, 10);
    // heights: 2 * area / side
    expect(r.heightA).toBeCloseTo(4, 10);
    expect(r.heightB).toBeCloseTo(3, 10);
    expect(r.heightC).toBeCloseTo(2.4, 10);
    expect(r.shape).toBe("scalene");
    expect(r.angleType).toBe("right");
  });

  it("solves an equilateral triangle", () => {
    const r = ok(2, 2, 2);
    expect(r.area).toBeCloseTo(Math.sqrt(3), 10); // sqrt(3)/4 * 2^2
    expect(r.angleA).toBeCloseTo(60, 10);
    expect(r.angleB).toBeCloseTo(60, 10);
    expect(r.angleC).toBeCloseTo(60, 10);
    expect(r.shape).toBe("equilateral");
    expect(r.angleType).toBe("acute");
  });

  it("classifies isosceles and obtuse triangles", () => {
    const iso = ok(5, 5, 6);
    expect(iso.shape).toBe("isosceles");
    expect(iso.area).toBeCloseTo(12, 10); // base 6, height 4
    expect(ok(5, 6, 5).shape).toBe("isosceles");
    expect(ok(6, 5, 5).shape).toBe("isosceles");
    const obtuse = ok(2, 3, 4);
    // C = acos((4 + 9 - 16) / 12) = acos(-0.25) = 104.4775°
    expect(obtuse.angleC).toBeCloseTo(104.4775, 4);
    expect(obtuse.angleType).toBe("obtuse");
  });

  it("angles always sum to 180", () => {
    const r = ok(7, 8.5, 11.2);
    expect(r.angleA + r.angleB + r.angleC).toBeCloseTo(180, 10);
  });

  it("recognises an isosceles right triangle with irrational sides", () => {
    const r = ok(1, 1, Math.SQRT2);
    expect(r.angleType).toBe("right");
    expect(r.shape).toBe("isosceles");
    expect(r.area).toBeCloseTo(0.5, 10);
  });

  it("rejects zero and negative sides", () => {
    for (const sides of [
      [0, 4, 5],
      [3, -4, 5],
      [3, 4, 0],
    ]) {
      const r = calculateTriangle(sides[0], sides[1], sides[2]);
      expect(r.valid).toBe(false);
    }
  });

  it("rejects sides that violate the triangle inequality, including degenerate ones", () => {
    expect(calculateTriangle(1, 2, 3).valid).toBe(false); // 1 + 2 = 3, degenerate
    expect(calculateTriangle(1, 2, 10).valid).toBe(false);
    expect(calculateTriangle(10, 1, 2).valid).toBe(false);
  });

  it("works for very small and very large sides", () => {
    expect(ok(3e-6, 4e-6, 5e-6).angleType).toBe("right");
    expect(ok(3e8, 4e8, 5e8).area).toBeCloseTo(6e16, -4);
  });

  it("rejects NaN and Infinity sides", () => {
    expect(calculateTriangle(Number.NaN, 4, 5).valid).toBe(false);
    const inf = Number.POSITIVE_INFINITY;
    expect(calculateTriangle(inf, inf, inf).valid).toBe(false);
  });
});

describe("error codes, degenerate decimals and extremes", () => {
  it("returns error codes the page can translate", () => {
    expect(calculateTriangle(0, 4, 5)).toMatchObject({ valid: false, code: "non-positive" });
    expect(calculateTriangle(1, 2, 10)).toMatchObject({ valid: false, code: "inequality" });
  });

  it("rejects decimal sides that lie on a line (0.1 + 0.2 = 0.3)", () => {
    expect(calculateTriangle(0.1, 0.2, 0.3)).toMatchObject({ valid: false, code: "inequality" });
    expect(calculateTriangle(1.1, 2.2, 3.3)).toMatchObject({ valid: false, code: "inequality" });
    expect(calculateTriangle(0.3, 0.1, 0.2).valid).toBe(false);
  });

  it("solves huge and tiny triangles without Infinity or NaN, or reports out-of-range", () => {
    const big = calculateTriangle(1e150, 1e150, 1e150);
    expect(big.valid).toBe(true);
    if (big.valid) {
      expect(big.angleA).toBeCloseTo(60, 9);
      expect(big.shape).toBe("equilateral");
      expect(big.angleType).toBe("acute");
    }
    expect(calculateTriangle(1e200, 1e200, 1e200)).toMatchObject({ code: "out-of-range" });
    const tiny = calculateTriangle(0.01, 0.01, 0.01);
    expect(tiny.valid && tiny.area).toBeCloseTo(0.0000433013, 10);
  });

  it("adds medians, bisectors and both radii", () => {
    const r = calculateTriangle(3, 4, 5);
    if (!r.valid) throw new Error("3-4-5 invalid");
    expect(r.inradius).toBeCloseTo(1, 12);
    expect(r.circumradius).toBeCloseTo(2.5, 12);
    expect(r.medianC).toBeCloseTo(2.5, 12); // median to the hypotenuse = half of it
    expect(r.medianA).toBeCloseTo(Math.sqrt(73) / 2, 12);
    expect(r.bisectorC).toBeCloseTo((12 * Math.SQRT2) / 7, 12);
    expect(r.semiperimeter).toBe(6);
  });
});

describe("solveTriangle", () => {
  const first = (s: ReturnType<typeof solveTriangle>) => {
    if (!s.valid) throw new Error(s.code);
    return s.solutions[0];
  };

  it("SSS matches calculateTriangle", () => {
    expect(first(solveTriangle({ mode: "sss", a: 3, b: 4, c: 5 })).area).toBeCloseTo(6, 12);
  });

  it("SAS: two sides and the angle between them", () => {
    const r = first(solveTriangle({ mode: "sas", a: 3, b: 4, C: 90 }));
    expect(r.c).toBeCloseTo(5, 12);
    const r2 = first(solveTriangle({ mode: "sas", a: 6, b: 8, C: 30 }));
    expect(r2.area).toBeCloseTo(12, 10);
    expect(r2.angleC).toBeCloseTo(30, 9);
  });

  it("ASA and AAS by the law of sines", () => {
    const asa = first(solveTriangle({ mode: "asa", A: 60, B: 60, c: 6 }));
    expect(asa.a).toBeCloseTo(6, 12);
    expect(asa.shape).toBe("equilateral");
    const aas = first(solveTriangle({ mode: "aas", A: 30, B: 90, a: 1 }));
    expect(aas.b).toBeCloseTo(2, 12);
    expect(aas.c).toBeCloseTo(Math.sqrt(3), 12);
    expect(solveTriangle({ mode: "asa", A: 100, B: 80, c: 5 })).toMatchObject({
      code: "angle-sum",
    });
    expect(solveTriangle({ mode: "aas", A: 0, B: 80, a: 5 })).toMatchObject({ code: "bad-angle" });
  });

  it("SSA: two, one or no triangles", () => {
    const two = solveTriangle({ mode: "ssa", a: 6, b: 8, A: 35 });
    expect(two.valid && two.solutions.length).toBe(2);
    if (two.valid) {
      expect(two.solutions[0].angleB).toBeCloseTo(49.8864, 3);
      expect(two.solutions[1].angleB).toBeCloseTo(130.1136, 3);
    }
    const right = solveTriangle({ mode: "ssa", a: 1, b: 2, A: 30 });
    expect(right.valid && right.solutions.length).toBe(1);
    expect(first(right).angleB).toBeCloseTo(90, 9);
    const big = solveTriangle({ mode: "ssa", a: 10, b: 8, A: 35 }); // a > b: one triangle
    expect(big.valid && big.solutions.length).toBe(1);
    expect(solveTriangle({ mode: "ssa", a: 2, b: 8, A: 35 })).toMatchObject({
      code: "no-solution",
    });
  });

  it("right triangle from any two sides", () => {
    expect(first(solveTriangle({ mode: "right", a: 3, b: 4 })).c).toBeCloseTo(5, 12);
    expect(first(solveTriangle({ mode: "right", a: 5, c: 13 })).b).toBeCloseTo(12, 12);
    expect(first(solveTriangle({ mode: "right", b: 12, c: 13 })).a).toBeCloseTo(5, 12);
    expect(first(solveTriangle({ mode: "right", a: 3, b: 4, c: 5 })).angleType).toBe("right");
    expect(solveTriangle({ mode: "right", a: 13, c: 5 })).toMatchObject({ code: "hypotenuse" });
    expect(solveTriangle({ mode: "right", a: 3, b: 4, c: 6 })).toMatchObject({ code: "not-right" });
    expect(solveTriangle({ mode: "right", a: 3 })).toMatchObject({ code: "missing" });
  });

  it("asks for every value the mode needs", () => {
    expect(solveTriangle({ mode: "sas", a: 3, b: 4 })).toMatchObject({ code: "missing" });
  });
});

function solved(input: TriangleInput, index = 0): TriangleResult {
  const r = solveTriangle(input);
  if (!r.valid) throw new Error(`expected a triangle, got ${r.code}`);
  return r.solutions[index];
}

describe("right triangle from a side and an acute angle", () => {
  // 30-60-90 with hypotenuse 10: legs 5 and 5√3.
  const legB = 5 * Math.sqrt(3);
  it.each([[{ c: 10 }], [{ a: 5 }], [{ b: legB }]])("%j and A = 30°", (side) => {
    const r = solved({ mode: "right", ...side, A: 30 });
    expect(r.a).toBeCloseTo(5, 10);
    expect(r.b).toBeCloseTo(legB, 10);
    expect(r.c).toBeCloseTo(10, 10);
    expect(r.angleType).toBe("right");
  });
  it("rejects what cannot be", () => {
    const code = (i: Partial<TriangleInput>) => solveTriangle({ mode: "right", ...i });
    expect(code({ A: 30 })).toMatchObject({ code: "missing" });
    expect(code({ a: 3, A: 90 })).toMatchObject({ code: "not-acute" });
    expect(code({ a: 3, A: 0 })).toMatchObject({ code: "bad-angle" });
    expect(code({ a: -3, A: 30 })).toMatchObject({ code: "non-positive" });
    expect(code({ a: 3, b: 4, A: 30 })).toMatchObject({ code: "too-many" });
  });
});

describe("isosceles triangle from any two values", () => {
  // Base 6, equal sides 5, height 4; apex 2·asin(0.6) = 73.7398°, base angles 53.1301°.
  const A = 73.73979529168804;
  const B = 53.13010235415598;
  it.each([
    [{ a: 6, b: 5 }],
    [{ a: 6, h: 4 }],
    [{ b: 5, h: 4 }],
    [{ a: 6, A }],
    [{ b: 5, A }],
    [{ h: 4, A }],
    [{ a: 6, B }],
    [{ b: 5, B }],
    [{ h: 4, B }],
  ])("%j", (values) => {
    const r = solved({ mode: "iso", ...values });
    expect(r.a).toBeCloseTo(6, 9);
    expect(r.b).toBeCloseTo(5, 9);
    expect(r.c).toBe(r.b);
    expect(r.heightA).toBeCloseTo(4, 9);
    expect(r.angleA).toBeCloseTo(A, 9);
    expect(r.angleB).toBeCloseTo(B, 9);
    expect(r.area).toBeCloseTo(12, 9);
    expect(r.shape).toBe("isosceles");
  });
  it.each([
    [{ a: 10, b: 5 }, "iso-base"],
    [{ a: 11, b: 5 }, "iso-base"],
    [{ b: 5, h: 5 }, "height"],
    [{ A: 40, B: 70 }, "no-length"],
    [{ a: 6, b: 5, h: 4 }, "too-many"],
    [{ a: 6, B: 90 }, "not-acute"],
    [{ a: 6, A: 180 }, "bad-angle"],
    [{ a: 0, b: 5 }, "non-positive"],
    [{ a: 6 }, "missing"],
  ])("%j is %s", (values, code) => {
    expect(solveTriangle({ mode: "iso", ...values })).toMatchObject({ valid: false, code });
  });
});

describe("equilateral triangle from one value", () => {
  it.each([[{ a: 6 }], [{ h: 3 * Math.sqrt(3) }], [{ S: 9 * Math.sqrt(3) }]])("%j", (values) => {
    const r = solved({ mode: "equi", ...values });
    expect(r.a).toBeCloseTo(6, 10);
    expect(r.area).toBeCloseTo(9 * Math.sqrt(3), 10);
    expect(r.shape).toBe("equilateral");
  });
  it("takes exactly one", () => {
    expect(solveTriangle({ mode: "equi" })).toMatchObject({ code: "missing" });
    expect(solveTriangle({ mode: "equi", a: 6, h: 5 })).toMatchObject({ code: "too-many" });
    expect(solveTriangle({ mode: "equi", S: -1 })).toMatchObject({ code: "non-positive" });
  });
});

describe("triangle from coordinates", () => {
  const at = (...v: number[]): TriangleInput => {
    const [x1, y1, x2, y2, x3, y3] = v;
    return { mode: "coords", x1, y1, x2, y2, x3, y3 };
  };
  it("measures the sides, negative coordinates included", () => {
    const r = solved(at(-2, 1, 4, 0, 0, 3));
    expect(r.a).toBeCloseTo(5, 12); // BC: (4; 0)–(0; 3)
    expect(r.b).toBeCloseTo(Math.sqrt(8), 12);
    expect(r.c).toBeCloseTo(Math.sqrt(37), 12);
    expect(r.area).toBeCloseTo(7, 10); // ½|−2·(−3) + 4·2 + 0|
  });
  it("returns the vertices for the drawing", () => {
    const r = solveTriangle(at(0, 0, 4, 0, 0, 3));
    expect(r.valid && r.vertices).toEqual({
      A: { x: 0, y: 0 },
      B: { x: 4, y: 0 },
      C: { x: 0, y: 3 },
    });
  });
  it("a nearly flat triangle keeps its exact area, far from the origin too", () => {
    const flat = solved(at(0, 0, 1000, 0, 500, 0.01));
    expect(flat.area).toBeCloseTo(5, 12);
    expect(flat.heightC).toBeCloseTo(0.01, 12);
    expect(flat.angleA + flat.angleB + flat.angleC).toBeCloseTo(180, 9);
    const far = solved(at(1e6, 1e6, 1e6 + 4, 1e6, 1e6, 1e6 + 3));
    expect(far.area).toBe(6);
    expect(far.angleA).toBe(90);
    expect(far.circumradius).toBeCloseTo(2.5, 12);
    expect(far.inradius).toBeCloseTo(1, 12);
  });
  it("rejects points on one line, equal points and junk", () => {
    expect(solveTriangle(at(0, 0, 1, 1, 2, 2))).toMatchObject({ code: "collinear" });
    expect(solveTriangle(at(0.1, 0.1, 0.2, 0.2, 0.3, 0.3))).toMatchObject({ code: "collinear" });
    expect(solveTriangle(at(1, 1, 1, 1, 2, 5))).toMatchObject({ code: "collinear" });
    expect(solveTriangle(at(0, 0, 1, Number.POSITIVE_INFINITY, 2, 2))).toMatchObject({
      code: "bad-coordinate",
    });
    expect(solveTriangle({ mode: "coords", x1: 0, y1: 0 })).toMatchObject({ code: "missing" });
  });
});

describe("base and height", () => {
  it("gives the area and no triangle", () => {
    expect(solveTriangle({ mode: "base", a: 10, h: 4.5 })).toEqual({
      valid: true,
      mode: "base",
      solutions: [],
      area: 22.5,
    });
    expect(solveTriangle({ mode: "base", a: 10, h: 0 })).toMatchObject({ code: "non-positive" });
    expect(solveTriangle({ mode: "base", a: 1e200, h: 1e200 })).toMatchObject({
      code: "out-of-range",
    });
  });
});

describe("parseAngle", () => {
  it.each([
    ["30", 30],
    ["36,5°", 36.5],
    ["36.5", 36.5],
    ["90 °", 90],
    ["36°52′", 36 + 52 / 60],
    ["36° 52'", 36 + 52 / 60],
    ["36 52", 36 + 52 / 60],
    ["36°52′12″", 36.87],
    ["36° 52' 12\"", 36.87],
    ["36\u00a052", 36 + 52 / 60],
    ["π", 180],
    ["π/6", 30],
    ["2π/3", 120],
    ["2pi/3", 120],
    ["1,5π", 270],
    ["0,5 рад", (0.5 * 180) / Math.PI],
    ["1 rad", 180 / Math.PI],
    ["cos = 0,6", (Math.acos(0.6) * 180) / Math.PI],
    ["cos C = 3/5", (Math.acos(0.6) * 180) / Math.PI],
    ["arccos(-1/2)", 120],
    ["cos √3/2", 30],
    ["cos=0", 90],
    ["tg = 1", 45],
    ["arctg(-1)", 135],
    ["tan 0,75", (Math.atan(0.75) * 180) / Math.PI],
  ])("%s", (text, degrees) => {
    expect(parseAngle(text, "ru")).toBeCloseTo(degrees, 9);
  });
  it.each([
    "",
    "  ",
    "abc",
    "36°70′",
    "36°10′75″",
    "π/0",
    "рад",
    "cos = 1",
    "cos 2",
    "cos",
    "tg 0",
    "sin = 0,5",
    null,
    undefined,
  ])("%s is not an angle", (text) => {
    expect(parseAngle(text, "ru")).toBeNaN();
  });
});

describe("parseLength", () => {
  it.each([
    ["3,5", 3.5],
    ["3.5", 3.5],
    ["3/4", 0.75],
    ["1 1/2", 1.5],
    ["0,5/2", 0.25],
    ["√2", Math.SQRT2],
    ["5√3", 5 * Math.sqrt(3)],
    ["5 · √3", 5 * Math.sqrt(3)],
    ["2*sqrt(3)", 2 * Math.sqrt(3)],
    ["√3/2", Math.sqrt(3) / 2],
    ["1,5√(2)", 1.5 * Math.SQRT2],
    ["-√2", -Math.SQRT2],
    ["−3/4", -0.75],
    ["-2", -2],
    ["корень из 3", Math.sqrt(3)],
    ["1 250,5", 1250.5],
  ])("%s", (text, value) => {
    expect(parseLength(text, "ru")).toBeCloseTo(value, 12);
  });
  it.each(["", " ", "abc", "√", "5√", "√(3", "√3)", "1/0", "√2/0", "√-2", "3//4", null, undefined])(
    "%s is not a length",
    (text) => {
      expect(parseLength(text, "ru")).toBeNaN();
    },
  );
});

describe("formatAngle", () => {
  it("degrees, degrees with minutes, radians", () => {
    expect(formatAngle(36.8699, "deg", "ru")).toBe("36,87°");
    expect(formatAngle(36.8699, "deg", "en")).toBe("36.87°");
    expect(formatAngle(36.8699, "dms", "ru")).toBe("36°52′");
    expect(formatAngle(5.05, "dms", "ru")).toBe("5°03′");
    expect(formatAngle(90, "dms", "ru")).toBe("90°");
    expect(formatAngle(180, "rad", "en")).toBe("3.1416 rad");
    expect(formatAngle(36.8699, "rad", "ru")).toBe("0,6435 рад");
  });
  it("carries rounded minutes into the degree", () => {
    expect(formatAngle(59.9999, "dms", "ru")).toBe("60°");
  });
  it("keeps a tiny angle visible", () => {
    expect(formatAngle(0.000123, "deg", "en")).toBe("0.000123°");
    expect(formatAngle(Number.NaN, "deg", "en")).toBe("—");
  });
});

describe("exact roots", () => {
  it("simplifies square roots", () => {
    expect(simplifySqrt(720)).toEqual({ k: 12, m: 5 });
    expect(simplifySqrt(13)).toEqual({ k: 1, m: 13 });
    expect(simplifySqrt(49)).toEqual({ k: 7, m: 1 });
    expect(simplifySqrt(1)).toEqual({ k: 1, m: 1 });
    // A squared prime above the cube root, and two different large primes.
    expect(simplifySqrt(2 * 9973 * 9973)).toEqual({ k: 9973, m: 2 });
    expect(simplifySqrt(9967 * 9973)).toEqual({ k: 1, m: 9967 * 9973 });
    expect(simplifySqrt(0)).toBeNull();
    expect(simplifySqrt(1.5)).toBeNull();
    expect(simplifySqrt(2 ** 60)).toBeNull();
  });
  it.each([
    [7, 8, 9, "12√5"],
    [6, 6, 6, "9√3"],
    [1, 1, 1, "√3/4"],
    [2, 3, 4, "3√15/4"],
  ])("area of %d, %d, %d is %s", (a, b, c, text) => {
    const s = exactArea(a, b, c);
    expect(s && formatSurd(s)).toBe(text);
    expect(s && surdValue(s)).toBeCloseTo(ok(a, b, c).area, 10);
  });
  it("keeps the root for sides that are roots themselves", () => {
    const s = exactArea(Math.SQRT2, Math.sqrt(3), 2);
    expect(s && formatSurd(s)).toBe("√23/4");
    expect(s && surdValue(s)).toBeCloseTo(ok(Math.SQRT2, Math.sqrt(3), 2).area, 10);
    expect(exactArea(Math.SQRT2, Math.SQRT2, 2)).toBeNull(); // a right triangle, area 1
    expect(exactArea(1.7321, 2, 3)).toBeNull(); // rounded by hand: not roots
    expect(exactArea(3e9, 4e9, 6e9)).toBeNull(); // past exact integers
  });
  it("has nothing to keep for a rational area or decimal sides", () => {
    expect(exactArea(3, 4, 5)).toBeNull();
    expect(exactArea(1.5, 2, 2)).toBeNull();
    expect(surd(16, 4)).toBeNull();
  });
});

describe("triangleGeometry", () => {
  it("places the triangle and finds feet, centres and circles", () => {
    // Right angle at C: C(0;0), B(3;0), A(0;4).
    const r = ok(3, 4, 5);
    const p = placeTriangle(r);
    expect(p.A.x).toBeCloseTo(0, 9);
    expect(p.A.y).toBeCloseTo(4, 9);
    const g = triangleGeometry(r);
    expect(g.feet.A.x).toBeCloseTo(0, 9); // the height from A falls on C
    expect(g.feet.C.x).toBeCloseTo(1.92, 9);
    expect(g.feet.C.y).toBeCloseTo(1.44, 9);
    expect(g.circumcenter.x).toBeCloseTo(1.5, 9); // the middle of the hypotenuse
    expect(g.circumcenter.y).toBeCloseTo(2, 9);
    expect(g.incenter.x).toBeCloseTo(1, 9); // r = 1
    expect(g.incenter.y).toBeCloseTo(1, 9);
    expect(g.centroid.x).toBeCloseTo(1, 9);
    expect(g.middles.C.x).toBeCloseTo(1.5, 9);
    // The bisector of C (45°) meets AB where x = y = 12/7.
    expect(g.bisectorFeet.C.x).toBeCloseTo(12 / 7, 9);
    expect(g.bisectorFeet.C.y).toBeCloseTo(12 / 7, 9);
  });
  it("puts the foot outside the side of an obtuse triangle", () => {
    const g = triangleGeometry(ok(2, 3, 4)); // C is obtuse
    expect(g.feet.A.x).toBeLessThan(0);
  });
  it("keeps given vertices, the circumcentre equally far from all three", () => {
    const r = solved({ mode: "coords", x1: -2, y1: 1, x2: 4, y2: 0, x3: 0, y3: 3 });
    const at = { A: { x: -2, y: 1 }, B: { x: 4, y: 0 }, C: { x: 0, y: 3 } };
    const g = triangleGeometry(r, at);
    for (const v of [at.A, at.B, at.C]) {
      expect(Math.hypot(v.x - g.circumcenter.x, v.y - g.circumcenter.y)).toBeCloseTo(
        r.circumradius,
        9,
      );
    }
  });
});

describe("triangleSteps", () => {
  const text = (input: TriangleInput, lang: "en" | "ru" = "en", index = 0) => {
    const r = solveTriangle(input);
    if (!r.valid) throw new Error(r.code);
    const s = triangleSteps(input, r.solutions[index], { lang, solutions: r.solutions, index });
    if (!s) throw new Error("no steps");
    return formatSolutionText(s);
  };

  it("three sides: cosines, Heron with the root kept", () => {
    const t = text({ mode: "sss", a: 7, b: 8, c: 9 });
    expect(t).toContain("Given: a = 7, b = 8, c = 9");
    expect(t).toContain("(8² + 9² − 7²) / (2 · 8 · 9) ≈ 0.6667");
    expect(t).toContain("A = arccos 0.6667 ≈ 48.19°");
    expect(t).toContain("√(12 · 5 · 4 · 3) = √720 = 12√5 ≈ 26.8328");
    expect(t).toContain("C = 180° − 48.19° − 58.41° ≈ 73.4°");
  });

  it("uses = for exact values and ≈ for rounded ones", () => {
    const t = text({ mode: "sss", a: 3, b: 4, c: 5 });
    expect(t).toContain("= √36 = 6\n");
    expect(t).toContain("A = arccos 0.8 ≈ 36.87°");
    expect(t).toContain("C = 180° − 36.87° − 53.13° = 90°");
    expect(t).toContain("P = 12");
  });

  it("two sides and the angle: exact third side and area", () => {
    const t = text({ mode: "sas", a: 4, b: 6, C: 60 });
    expect(t).toContain("cos 60° = 28");
    expect(t).toContain("c = √28 = 2√7 ≈ 5.2915");
    expect(t).toContain("sin 60° = 6√3 ≈ 10.3923");
    expect(text({ mode: "sas", a: 1, b: 1, C: 45 })).toContain("sin 45° = √2/4 ≈ 0.3536");
    // No root for an ordinary angle or decimal sides.
    expect(text({ mode: "sas", a: 4, b: 6, C: 50 })).not.toMatch(/√3 ≈ /);
  });

  it("a side and two angles: law of sines", () => {
    expect(text({ mode: "asa", c: 6, A: 45, B: 60 })).toContain(
      "a = c · sin A / sin C = 6 · sin 45° / sin 75° ≈ 4.3923",
    );
    expect(text({ mode: "aas", a: 5, A: 30, B: 105 })).toContain(
      "b = a · sin B / sin A = 5 · sin 105° / sin 30° ≈ 9.6593",
    );
  });

  it("ambiguous case: says which triangle it is, or why there is one", () => {
    const two = { mode: "ssa", a: 6, b: 8, A: 35 } as const;
    expect(text(two, "ru", 0)).toContain("Здесь треугольник 1");
    expect(text(two, "ru", 1)).toContain("Здесь треугольник 2");
    expect(text(two, "ru", 1)).toContain(
      "c = a · sin C / sin A = 6 · sin 14,89° / sin 35° ≈ 2,6874",
    );
    expect(text({ mode: "ssa", a: 10, b: 8, A: 35 }, "ru")).toContain("≈ 152,69°, не подходит");
    expect(text({ mode: "ssa", a: 4, b: 8, A: 30 }, "ru")).toContain("угол прямой");
  });

  it("right triangle: tg / arctg wording by language, roots kept", () => {
    expect(text({ mode: "right", a: 2, b: 4 })).toContain("= √20 = 2√5 ≈ 4.4721");
    expect(text({ mode: "right", a: 5, c: 13 })).toContain(
      "b = √(c² − a²) = √(13² − 5²) = √144 = 12",
    );
    expect(text({ mode: "right", b: 12, c: 13 })).toContain("a = √(c² − b²)");
    expect(text({ mode: "right", a: 5, A: 30 }, "ru")).toContain("b = a / tg A = 5 / tg 30°");
    expect(text({ mode: "right", b: 5, A: 30 })).toContain("a = b · tan A");
    expect(text({ mode: "right", c: 10, A: 30 })).toContain("a = c · sin A = 10 · sin 30° = 5");
    expect(text({ mode: "right", a: 3, b: 4, c: 5 })).toContain("a² + b² = 3² + 4² = 25");
  });

  it("isosceles, equilateral, coordinates, base", () => {
    expect(text({ mode: "iso", a: 6, b: 5 })).toContain(
      "h = √(b² − (a/2)²) = √(5² − 3²) = √16 = 4",
    );
    expect(text({ mode: "iso", a: 6, h: 4 })).toContain("= √25 = 5");
    expect(text({ mode: "iso", b: 5, h: 4 })).toContain("a = 2 · 3 = 6");
    expect(text({ mode: "iso", h: 4, B: 40 })).toContain("A = 180° − 2B = 180° − 2 · 40° = 100°");
    expect(text({ mode: "iso", b: 5, A: 60 })).toContain(
      "a = 2b · sin (A/2) = 2 · 5 · sin 30° = 5",
    );
    expect(text({ mode: "iso", a: 6, A: 90 })).toContain("h = (a/2) / tan (A/2) = 3 / tan 45° = 3");
    expect(text({ mode: "equi", a: 6 })).toContain("= 9√3 ≈ 15.5885");
    expect(text({ mode: "equi", h: 3 })).toContain("a = 2h / √3");
    const byArea = text({ mode: "equi", S: 10 });
    expect(byArea).toContain("a = √(4S / √3) = √(4 · 10 / √3) ≈ 4.8056");
    expect(byArea).not.toContain("S = a²"); // the area was given, not found
    const c = text({ mode: "coords", x1: -2, y1: 1, x2: 4, y2: 0, x3: 0, y3: 3 });
    expect(c).toContain("Given: A(−2; 1), B(4; 0), C(0; 3)");
    expect(c).toContain("c = AB = √((4 − (−2))² + (0 − 1)²) = √37 ≈ 6.0828");
    expect(c).toContain("= 7\n");
  });

  it("root lengths stay roots in the given line, the area and the answer", () => {
    const t = text({ mode: "right", a: Math.SQRT2, b: Math.sqrt(3) });
    expect(t).toContain("Given: a = √2 ≈ 1.4142, b = √3 ≈ 1.7321, C = 90°");
    expect(t).toContain("= √5 ≈ 2.2361");
    expect(t).toContain("= √6/2 ≈ 1.2247");
    expect(t).toContain("c = √5 ≈ 2.2361");
    expect(text({ mode: "right", c: 10, A: 30 })).toContain("25√3/2 ≈ 21.6506");
    // A hand-rounded side is not turned into a root.
    expect(text({ mode: "sss", a: 1.7321, b: 2, c: 2 })).toContain("Given: a = 1.7321, b = 2");
  });

  it("never prints a rounded radicand after an equals sign", () => {
    const t = text({ mode: "sss", a: 1.23, b: 2.34, c: 3.11 });
    expect(t).toMatch(/S = √\(p\(p − a\)\(p − b\)\(p − c\)\) = √\([^)]+\) ≈ [\d.]+\n/);
  });

  it("base and height: the area and why nothing else", () => {
    const s = triangleSteps({ mode: "base", a: 10, h: 4.5 }, undefined, { lang: "en" });
    expect(s?.answer).toEqual(["S = 22.5"]);
    expect(s?.steps[0].lines[1]).toMatch(/infinitely many/);
  });

  it("angle notation follows the chosen unit", () => {
    const input: TriangleInput = { mode: "sss", a: 3, b: 4, c: 5 };
    const r = solved(input);
    const dms = triangleSteps(input, r, { lang: "ru", unit: "dms" });
    expect(dms?.answer).toContain("A ≈ 36°52′");
    expect(dms?.answer).toContain("C = 90°");
    const rad = triangleSteps(input, r, { lang: "ru", unit: "rad" });
    expect(rad?.answer).toContain("A ≈ 0,6435 рад");
    expect(formatSolutionText(rad as NonNullable<typeof rad>)).toContain("C = π − 0,6435 рад");
  });

  it("splits off the common tail", () => {
    const input: TriangleInput = { mode: "sss", a: 7, b: 8, c: 9 };
    const s = triangleSteps(input, solved(input), { lang: "en" });
    expect(s?.core).toBe(4);
    expect(s?.steps[s.core].title).toBe("Perimeter and semi-perimeter");
    expect(s?.exactArea).toBe("12√5");
  });

  it("does not write out numbers nobody can read", () => {
    const huge: TriangleInput = { mode: "sss", a: 3e9, b: 4e9, c: 5e9 };
    expect(triangleSteps(huge, solved(huge), { lang: "en" })).toBeNull();
    const tiny: TriangleInput = { mode: "sss", a: 3e-9, b: 4e-9, c: 5e-9 };
    expect(triangleSteps(tiny, solved(tiny), { lang: "en" })).toBeNull();
    expect(triangleSteps({ mode: "base", a: 1e9, h: 1 }, undefined, { lang: "en" })).toBeNull();
    expect(triangleSteps({ mode: "sss" }, undefined, { lang: "en" })).toBeNull();
  });

  it("formats values: four places, more for tiny numbers", () => {
    expect(formatTriangleValue(26.83281573, "ru")).toBe("26,8328");
    expect(formatTriangleValue(0.0000433, "en")).toBe("0.0000433");
    expect(formatTriangleValue(6, "en")).toBe("6");
  });
});

// Needles (very thin triangles) used to come out "right" (0.01° of slack) or "impossible".
describe("needle triangles", () => {
  const DEG = 180 / Math.PI;

  it("1000000, 1000000, 1 is acute, and its angles do not print as 90°", () => {
    const r = ok(1e6, 1e6, 1);
    expect(r.angleType).toBe("acute");
    expect(r.shape).toBe("isosceles");
    // cos A = 0.5 / 1000000
    expect(90 - r.angleA).toBeCloseTo(5e-7 * DEG, 12);
    expect(r.angleC).toBeCloseTo(1e-6 * DEG, 12);
    expect(r.area).toBeCloseTo(500000, 4);
    expect(formatAngle(r.angleA, "deg", "en")).toBe("89.99997°");
    expect(formatAngle(r.angleC, "deg", "en")).toBe("0.0000573°");
    expect(formatAngle(r.angleA, "dms", "ru")).toBe("89°59′59,9″");
    expect(formatAngle(r.angleC, "dms", "en")).toBe("0°00′0.21″");
  });

  it.each([
    [123456789, 123456789, 0.0001],
    [0.0001, 123456789, 123456789],
    [1e9, 1e-6, 1e9],
  ])("%d, %d, %d is a triangle", (a, b, c) => {
    const r = ok(a, b, c);
    expect(r.angleType).toBe("acute");
    expect(r.shape).toBe("isosceles");
    const [lo, , hi] = [a, b, c].sort((p, q) => p - q);
    expect(r.area / ((lo * hi) / 2)).toBeCloseTo(1, 12);
    expect(r.angleA + r.angleB + r.angleC).toBeCloseTo(180, 9);
    for (const v of Object.values(r)) if (typeof v === "number") expect(v).toBeGreaterThan(0);
  });

  it("123456789, 123456789, 0.0001: two angles below 90° are shown as such", () => {
    const r = ok(123456789, 123456789, 0.0001);
    expect(formatAngle(r.angleA, "deg", "en")).toBe("89.99999999998°");
  });

  it("a long flat triangle keeps its angles and its area", () => {
    // Base 2, height 1e-6 in the middle: equal sides √(1 + 1e-12).
    const r = solved({ mode: "iso", a: 2, h: 1e-6 });
    expect(r.angleType).toBe("obtuse");
    expect(r.area).toBeCloseTo(1e-6, 18);
    expect(r.angleB).toBeCloseTo(1e-6 * DEG, 12);
    expect(formatAngle(r.angleA, "deg", "en")).toBe("179.9999°");
    expect(solved({ mode: "iso", a: 1e6, h: 1e-4 }).area).toBeCloseTo(50, 9);
  });

  it("scalene needles are not isosceles, a right one is right", () => {
    expect(ok(1000000, 999999.9999, 1).shape).toBe("scalene");
    const r = solved({ mode: "right", a: 1e6, b: 0.0001 });
    expect(r.angleC).toBe(90);
    expect(r.angleType).toBe("right");
    expect(r.shape).toBe("scalene");
    expect(r.area).toBeCloseTo(50, 9);
    expect(90 - r.angleA).toBeCloseTo(1e-10 * DEG, 12);
    expect(solveTriangle({ mode: "right", a: 1e6, b: 1, c: 1e6 })).toMatchObject({
      code: "not-right",
    });
  });

  it("a given angle survives: SAS, ASA and SSA needles", () => {
    const sas = solved({ mode: "sas", a: 1e6, b: 1e6, C: 1e-6 * DEG });
    expect(sas.c).toBeCloseTo(1, 10);
    expect(sas.angleC).toBeCloseTo(1e-6 * DEG, 15);
    expect(sas.angleType).toBe("acute");
    const asa = solved({ mode: "asa", c: 1, A: 90, B: 89.99999 });
    expect(asa.angleA).toBe(90);
    expect(asa.angleType).toBe("right");
    // Equal sides: B = A, where the arcsine of 0.99999999999998 would say 90°.
    const ssa = solved({ mode: "ssa", a: 1e6, b: 1e6, A: 89.99999 });
    expect(ssa.angleB).toBeCloseTo(89.99999, 7);
    expect(ssa.angleType).toBe("acute");
    const flat = solved({ mode: "sas", a: 1, b: 2, C: 179.9999 });
    expect(flat.angleType).toBe("obtuse");
    expect(flat.area / Math.sin(0.0001 / DEG)).toBeCloseTo(1, 9); // ½ · 1 · 2 · sin C
  });

  it("coordinates of a needle are not on one line", () => {
    const r = solved({
      mode: "coords",
      x1: 0,
      y1: 0,
      x2: 123456789,
      y2: 0.00005,
      x3: 123456789,
      y3: -0.00005,
    });
    expect(r.area).toBeCloseTo(123456789 * 0.00005, 6);
    const acute = solved({ mode: "coords", x1: 0, y1: 0, x2: 1e6, y2: 0.5, x3: 1e6, y3: -0.5 });
    expect(acute.angleType).toBe("acute");
  });

  it("right angles that are right stay right", () => {
    for (const [a, b, c] of [
      [3, 4, 5],
      [0.3, 0.4, 0.5],
      [1.5, 2, 2.5],
      [Math.SQRT2, Math.sqrt(3), Math.sqrt(5)],
      [1, 1, Number(Math.SQRT2.toFixed(10))],
      [20000, 1, Math.sqrt(400000001)],
    ]) {
      const r = ok(a, b, c);
      expect([a, b, c, r.angleType]).toEqual([a, b, c, "right"]);
      expect(Math.max(r.angleA, r.angleB, r.angleC)).toBe(90);
    }
    // Rounded to four places by hand: not a right angle, and shown as it is.
    const rounded = ok(1, 1, Number(Math.SQRT2.toFixed(4)));
    expect(rounded.angleType).toBe("acute");
    expect(formatAngle(rounded.angleC, "deg", "en")).toBe("89.999°");
  });

  it("the written solution keeps the cosine of a needle", () => {
    const input: TriangleInput = { mode: "sss", a: 1e7, b: 1e7, c: 1e-4 };
    const s = triangleSteps(input, solved(input), { lang: "en" });
    expect(s && formatSolutionText(s)).toContain("≈ 0.000000000005");
  });

  it("formatAngle leaves float noise and ordinary angles alone", () => {
    expect(formatAngle(90.00000000000001, "deg", "en")).toBe("90°");
    expect(formatAngle(89.99, "deg", "en")).toBe("89.99°");
    expect(formatAngle(90.004, "deg", "en")).toBe("90.004°");
    expect(formatAngle(59.9999, "deg", "en")).toBe("60°");
  });
});

describe("lengths with a unit", () => {
  it.each([
    ["3 cm", 3, "cm"],
    ["4cm", 4, "cm"],
    ["3,5 см", 3.5, "cm"],
    ["5√3 м", 5 * Math.sqrt(3), "m"],
    ["3/4 in", 0.75, "in"],
    ["12 мм.", 12, "mm"],
    ["2 km", 2, "km"],
    ["10 feet", 10, "ft"],
    ["6 Метров", 6, "m"],
    ["√(3) дм", Math.sqrt(3), "dm"],
    ["1 250,5 м", 1250.5, "m"],
  ])("%s", (text, value, unit) => {
    expect(parseLength(text, "ru")).toBeCloseTo(value, 12);
    expect(splitUnit(text).unit).toBe(unit);
  });
  it("3 cm, 4cm, 5 is the 3-4-5 triangle", () => {
    const [a, b, c] = ["3 cm", "4cm", "5"].map((t) => parseLength(t, "en"));
    expect(solved({ mode: "sss", a, b, c }).area).toBe(6);
  });
  it.each(["cm", "3 cm 4", "3 xx", "3 cmm", "3 cm²", "√ см", "3 ft 4 in"])(
    "%s is not a length",
    (text) => {
      expect(parseLength(text, "en")).toBeNaN();
    },
  );
  it("an area may have a squared unit", () => {
    for (const text of ["10 cm²", "10 cm2", "10 см^2", "10 cm"]) {
      expect(parseLength(text, "en", true)).toBe(10);
    }
  });
  it("an angle or a cosine with a length unit is not an angle", () => {
    expect(parseAngle("30 cm", "en")).toBeNaN();
    expect(parseAngle("cos = 0.6 cm", "en")).toBeNaN();
  });
});
