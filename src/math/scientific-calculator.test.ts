import { describe, expect, it } from "vitest";
import {
  type EvaluateOptions,
  closeBrackets,
  evaluateExpression,
  formatDms,
  formatNumber,
} from "./scientific-calculator.js";

const val = (expr: string, mode: "deg" | "rad" = "deg", options: EvaluateOptions = {}) =>
  evaluateExpression(expr, mode, options).value;
const fmt = (expr: string, mode: "deg" | "rad" = "deg", options: EvaluateOptions = {}) =>
  evaluateExpression(expr, mode, options).formatted;
const err = (expr: string, options: EvaluateOptions = {}) =>
  evaluateExpression(expr, "deg", options).errorCode;

describe("evaluateExpression", () => {
  it("respects operator precedence and parentheses", () => {
    expect(val("2+3*4")).toBe(14);
    expect(val("(2+3)*4")).toBe(20);
    expect(val("10-4-3")).toBe(3);
    expect(val("100/10/2")).toBe(5);
    expect(val("10 % 3")).toBe(1);
    expect(val("10 mod 3")).toBe(1);
  });

  it("handles powers: right-associative, signed exponents, unary minus binds looser", () => {
    expect(val("2^10")).toBe(1024);
    expect(val("2^2^3")).toBe(256); // 2^(2^3)
    expect(val("2^-3")).toBe(0.125);
    expect(val("-2^2")).toBe(-4);
    expect(val("(-2)^2")).toBe(4);
  });

  it("supports factorial", () => {
    expect(val("5!")).toBe(120);
    expect(val("0!")).toBe(1);
    expect(val("-3!")).toBe(-6);
    expect(err("2.5!")).toBe("factorial");
    expect(err("171!")).toBe("overflow");
    expect(val("170!")).toBeGreaterThan(7e306);
  });

  it("supports implicit multiplication and constants", () => {
    expect(val("2pi")).toBeCloseTo(2 * Math.PI, 12);
    expect(val("3(4+5)")).toBe(27);
    expect(val("(1+1)(2+2)")).toBe(8);
    expect(val("e")).toBe(Math.E);
    expect(val("tau")).toBeCloseTo(2 * Math.PI, 12);
    expect(val("phi")).toBeCloseTo(1.6180339887, 9);
    expect(val("2e3")).toBe(2000); // scientific notation, not 2 * e * 3
    expect(val("2e")).toBeCloseTo(2 * Math.E, 12);
  });

  it("normalises keypad symbols and decimal commas", () => {
    expect(val("6×7")).toBe(42);
    expect(val("84÷2")).toBe(42);
    expect(val("5−3")).toBe(2);
    expect(val("2π")).toBeCloseTo(2 * Math.PI, 12);
    expect(val("√(16)")).toBe(4);
    expect(val("1,5+1", "deg", { decimalComma: true })).toBe(2.5);
  });

  it("evaluates trig in degrees and radians", () => {
    expect(fmt("sin(30)")).toBe("0.5");
    expect(fmt("tan(45)")).toBe("1");
    expect(val("asin(1)")).toBe(90);
    expect(val("acos(0.5)")).toBeCloseTo(60, 10);
    expect(fmt("sin(30)^2")).toBe("0.25"); // squares the sine, not the angle
    expect(val("sin(pi/2)", "rad")).toBe(1);
    expect(val("atan(1)", "rad")).toBeCloseTo(Math.PI / 4, 12);
    expect(val("sec(60)")).toBeCloseTo(2, 12);
  });

  it("evaluates logs, roots and rounding functions", () => {
    expect(val("log(1000)")).toBe(3);
    expect(val("ln(e)")).toBe(1);
    expect(val("log2(8)")).toBe(3);
    expect(val("sqrt 16")).toBe(4);
    expect(val("cbrt(27)")).toBe(3);
    expect(val("abs(-3)")).toBe(3);
    expect(val("floor(2.7)+ceil(2.1)+round(2.5)")).toBe(8);
    expect(val("round(-2.5)")).toBe(-3); // half away from zero, as Excel ROUND
    expect(val("LOG(100)")).toBe(2); // case-insensitive
  });

  it("formats away float noise", () => {
    expect(fmt("0.1+0.2")).toBe("0.3");
    expect(fmt("1/3")).toBe("0.333333333333");
    expect(fmt("1e20")).toBe("1e20");
    expect(fmt("1e-12")).toBe("1e-12");
  });

  it("reports errors with a code and message instead of throwing", () => {
    expect(evaluateExpression("")).toMatchObject({ value: null, errorCode: "empty" });
    expect(evaluateExpression("   ").errorCode).toBe("empty");
    expect(err("1/0")).toBe("division-by-zero");
    expect(err("5 % 0")).toBe("division-by-zero");
    expect(err("sqrt(-1)")).toBe("domain");
    expect(err("acos(2)")).toBe("domain");
    expect(err("ln(0)")).toBe("undefined");
    expect(err("10^400")).toBe("overflow");
    expect(err("foo(2)")).toBe("unknown-function");
    expect(err("1+")).toBe("syntax");
    expect(err("2)")).toBe("syntax");
    expect(err("1 $ 2")).toBe("syntax");
    expect(err(".")).toBe("syntax");
    const r = evaluateExpression("1/0");
    expect(r.error).toBe("Division by zero");
    expect(r.formatted).toBe("");
  });
});

describe("formatNumber", () => {
  it("renders zero, plain and exponential forms", () => {
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(123456.789)).toBe("123456.789");
    expect(formatNumber(1.5e16)).toBe("1.5e16");
    expect(formatNumber(-2.5e-10)).toBe("-2.5e-10");
    expect(formatNumber(Number.NaN)).toBe("");
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe("");
  });
});

describe("fixed defects", () => {
  it("shows cos(90°) and sin(180°) as 0", () => {
    expect(fmt("cos(90)")).toBe("0");
    expect(fmt("sin(180)")).toBe("0");
    expect(fmt("sin(pi)", "rad")).toBe("0");
  });

  it("treats tan(90°) as undefined", () => {
    expect(err("tan(90)")).toBe("undefined");
    expect(err("sec(270)")).toBe("undefined");
    expect(fmt("tan(180)")).toBe("0");
    expect(fmt("cos(-180)")).toBe("-1");
  });

  it("accepts the root sign directly before a number", () => {
    expect(val("√16")).toBe(4);
    expect(val("√(16)")).toBe(4);
    expect(val("2√16")).toBe(8);
  });

  it("rejects a number with two decimal points", () => {
    expect(err("1.2.3")).toBe("syntax");
  });
});

describe("digit groups, decimal commas and edge values", () => {
  const ru = { decimalComma: true };

  it("reads thousands groups instead of misreading them", () => {
    expect(val("1,000+1")).toBe(1001);
    expect(val("1 000 + 1")).toBe(1001);
    expect(val("1 000")).toBe(1000);
    expect(val("1,234,567.5")).toBe(1234567.5);
    expect(val("1\u00a0000+1")).toBe(1001);
  });

  it("refuses a space or comma that is not a digit group", () => {
    expect(err("2 3")).toBe("number-format");
    expect(err("1 00")).toBe("number-format");
    expect(err("1234 567")).toBe("number-format");
    expect(err("1,5")).toBe("number-format");
    expect(err("1,000 000")).toBe("number-format");
    expect(err("1.5 2")).toBe("number-format");
  });

  it("a comma inside log() separates the base, never a decimal", () => {
    expect(val("log(100,10)")).toBe(2);
    expect(val("log(100, 10)")).toBe(2);
    expect(val("log(8,2)")).toBe(3);
    expect(fmt("log(81; 3)")).toBe("4");
    expect(err("log(100,100)")).toBe("ambiguous-comma");
    expect(val("log(sqrt(1,000,000), 10)")).toBe(3);
    expect(err("log(8, 1)")).toBe("undefined");
    expect(err("log(8, -2)")).toBe("domain");
    expect(err("sin(30, 2)")).toBe("arguments");
  });

  it("Russian convention — space groups, comma is the decimal mark", () => {
    expect(fmt("12 345,67*2", "deg", ru)).toBe("24691,34");
    expect(val("1 000 + 1", "deg", ru)).toBe(1001);
    expect(val("1\u00a0000+1", "deg", ru)).toBe(1001);
    expect(val("1\u202f000,5", "deg", ru)).toBe(1000.5);
    expect(val("2,5*2", "deg", ru)).toBe(5);
    expect(err("2 3", ru)).toBe("number-format");
    expect(err("1,2,3", ru)).toBe("number-format");
    expect(fmt("log(81; 3)", "deg", ru)).toBe("4");
    expect(val("log(100, 10)", "deg", ru)).toBe(2);
    expect(fmt("log(100; 10)", "deg", ru)).toBe("2");
  });

  it("with decimalComma a comma between digits is a decimal inside log() too", () => {
    expect(fmt("log(0,5)", "deg", ru)).toBe("-0,301029995664");
    expect(fmt("20*log(0,5)", "deg", ru)).toBe("-6,02059991328");
    expect(fmt("-log(0,001)", "deg", ru)).toBe("3");
    expect(fmt("log(2,5; 2)", "deg", ru)).toBe("1,32192809489");
    expect(fmt("log(2,5, 2)", "deg", ru)).toBe("1,32192809489");
    expect(fmt("log(2,5)", "deg", ru)).toBe("0,397940008672");
    // keypad form with auto-closed bracket: log, 0, ",", 5
    expect(fmt("log(0,5", "deg", ru)).toBe("-0,301029995664");
  });

  it("decimalComma results use a comma and read back in the same mode", () => {
    expect(fmt("1/3", "deg", ru)).toBe("0,333333333333");
    expect(fmt("123456789*987654321", "deg", ru)).toBe("1,21932631113e17");
    expect(formatNumber(0.5, true)).toBe("0,5");
    expect(formatNumber(0.5)).toBe("0.5");
    expect(val(formatNumber(1 / 3, true), "deg", ru)).toBe(0.333333333333);
    expect(val(formatNumber(1.5e-12, true), "deg", ru)).toBe(1.5e-12);
  });

  it("percent, as on a handheld calculator", () => {
    expect(val("50%")).toBe(0.5);
    expect(val("200+10%")).toBe(220);
    expect(val("200-10%")).toBe(180);
    expect(val("200*10%")).toBe(20);
    expect(val("10%*200")).toBe(20);
    expect(val("10 % 3")).toBe(1); // between two operands % stays the remainder
    // before a bracket % is percent of the bracket
    expect(val("20%(30+20)")).toBe(10);
    expect(val("20% (300)")).toBe(60);
    expect(val("200+10%(50)")).toBe(205);
  });

  it("open brackets close at the end, ans holds the last result", () => {
    expect(fmt("sin(30")).toBe("0.5");
    expect(val("(1+2")).toBe(3);
    expect(val("2*(3+(4")).toBe(14);
    expect(err("2)")).toBe("syntax");
    expect(closeBrackets("sin(30")).toBe("sin(30)");
    expect(closeBrackets("2*(3+(4")).toBe("2*(3+(4))");
    expect(closeBrackets("(1))")).toBe("(1))");
    expect(val("ans+1", "deg", { ans: 41 })).toBe(42);
    expect(val("ans")).toBe(0);
    expect(val("2ans", "deg", { ans: 3 })).toBe(6);
  });

  it("degree trig reduces the angle first", () => {
    expect(fmt("sin(1e15)")).toBe("-0.984807753012");
    expect(fmt("sin(1e22)")).toBe("-0.984807753012");
    expect(fmt("sin(3600030)")).toBe("0.5");
    expect(fmt("cos(-3600060)")).toBe("0.5");
    expect(fmt("sin(1e20)", "rad")).toBe(formatNumber(Math.sin(1e20)));
  });

  it("radians snap to exact values only at real multiples of pi/2", () => {
    expect(fmt("sin(3.14159265359)", "rad")).toBe("-2.0682310711e-13");
    expect(fmt("sin(3.14159265359)", "rad")).not.toBe("0");
    expect(fmt("sin(pi)", "rad")).toBe("0");
    expect(fmt("cos(pi/2)", "rad")).toBe("0");
    expect(fmt("sin(100pi)", "rad")).toBe("0");
    expect(evaluateExpression("tan(pi/2)", "rad").errorCode).toBe("undefined");
    expect(fmt("cos(acos(0))", "rad")).toBe("0");
  });

  it("undefined values and fractional factorials say so", () => {
    expect(err("ln(0)")).toBe("undefined");
    expect(err("log(0)")).toBe("undefined");
    expect(err("cot(0)")).toBe("undefined");
    expect(err("csc(0)")).toBe("undefined");
    expect(err("0^-1")).toBe("division-by-zero");
    expect(err("3.5!")).toBe("factorial");
    expect(err("(-3)!")).toBe("factorial");
    expect(err("ln(-1)")).toBe("domain");
    expect(err("exp(1000)")).toBe("overflow");
  });

  it("12 significant digits in exponent form, whole numbers below 2^53 in full", () => {
    expect(fmt("123456789*987654321")).toBe("1.21932631113e17");
    expect(fmt("170!")).toBe("7.25741561531e306");
    expect(fmt("2^53-1")).toBe("9007199254740991");
    expect(fmt("2^53")).toBe("9.00719925474e15");
    expect(fmt("10^15")).toBe("1000000000000000");
    expect(fmt("1234567890123.5")).toBe("1.23456789012e12");
  });

  it("mod has the sign of the divisor", () => {
    expect(val("-7 mod 3")).toBe(2);
    expect(val("7 mod -3")).toBe(-2);
    expect(val("-7 % 3")).toBe(2);
    expect(val("6 mod 3")).toBe(0);
  });
});

describe("combinations and permutations", () => {
  it("counts unordered and ordered selections", () => {
    expect(val("ncr(5, 2)")).toBe(10);
    expect(val("nCr(5,2)")).toBe(10);
    expect(val("npr(5, 2)")).toBe(20);
    expect(val("nPr(10, 0)")).toBe(1);
    expect(val("ncr(49, 6)")).toBe(13983816);
    expect(val("ncr(52, 5)")).toBe(2598960);
    expect(val("ncr(3, 5)")).toBe(0);
    expect(val("npr(3, 5)")).toBe(0);
  });

  it("stays exact up to 2^53 and reports overflow", () => {
    expect(fmt("ncr(60, 30)")).toBe("1.18264581565e17");
    expect(val("ncr(56, 28)")).toBe(7648690600760440);
    expect(val("ncr(1000000, 2)")).toBe(499999500000);
    expect(err("ncr(5000, 2500)")).toBe("overflow");
    expect(err("npr(1000000000, 500000000)")).toBe("overflow");
  });

  it("refuses fractions and negatives in words", () => {
    expect(err("ncr(5.5, 2)")).toBe("combinations");
    expect(err("npr(-5, 2)")).toBe("combinations");
    expect(err("ncr(5)")).toBe("arguments");
    expect(err("ncr(5, 2, 1)")).toBe("arguments");
    expect(evaluateExpression("ncr(5.5, 2)").error).toMatch(/whole numbers/);
  });

  it("takes ';' and ', ' as the separator with a decimal comma", () => {
    expect(val("ncr(5; 2)", "deg", { decimalComma: true })).toBe(10);
    expect(val("ncr(5, 2)", "deg", { decimalComma: true })).toBe(10);
  });
});

describe("n-th root", () => {
  it("takes real roots, odd roots of negatives included", () => {
    expect(val("root(27, 3)")).toBe(3);
    expect(val("root(1000, 3)")).toBe(10);
    expect(val("root(-8, 3)")).toBe(-2);
    expect(val("root(16, 4)")).toBe(2);
    expect(val("root(2, 2)")).toBeCloseTo(Math.SQRT2, 14);
    expect(val("nthroot(32, 5)")).toBe(2);
    expect(val("root(4, -2)")).toBe(0.5);
  });

  it("says when a root is not real or undefined", () => {
    expect(err("root(-16, 4)")).toBe("domain");
    expect(err("root(-8, 1.5)")).toBe("domain");
    expect(err("root(8, 0)")).toBe("undefined");
    expect(err("root(8)")).toBe("arguments");
  });
});

describe("degrees, minutes and seconds", () => {
  it("reads an angle with minute and second marks", () => {
    expect(val("30°15′20″")).toBeCloseTo(30 + 15 / 60 + 20 / 3600, 12);
    expect(val("30°15'20\"")).toBeCloseTo(30 + 15 / 60 + 20 / 3600, 12);
    expect(val("30°15′")).toBe(30.25);
    expect(val("45′")).toBe(0.75);
    expect(val("36″")).toBe(0.01);
    expect(val("30° 15′ 20.5″")).toBeCloseTo(30 + 15 / 60 + 20.5 / 3600, 12);
    expect(val("12º")).toBe(12);
  });

  it("works inside functions and sums", () => {
    expect(fmt("sin(30°)")).toBe("0.5");
    expect(val("sin(29°59′60″)")).toBeNull();
    expect(fmt("tan(26°33′54″)")).toBe("0.49999888349");
    expect(val("90° - 30°15′")).toBe(59.75);
    expect(val("-30°15′")).toBe(-30.25);
    expect(val("2*45°")).toBe(90);
  });

  it("converts the angle to radians in radian mode", () => {
    expect(val("sin(30°)", "rad")).toBeCloseTo(0.5, 15);
    expect(val("cos(90°)", "rad")).toBe(0);
    expect(val("180°", "rad")).toBeCloseTo(Math.PI, 15);
    expect(val("sin(30)", "rad")).toBeCloseTo(-0.988031624093, 12);
  });

  it("refuses minutes or seconds of 60 and parts out of order", () => {
    expect(err("30°75′")).toBe("angle-format");
    expect(err("30°15′60″")).toBe("angle-format");
    expect(err("30°15")).toBe("angle-format");
    expect(err("30′15°")).toBe("angle-format");
    expect(err("30.5°15′")).toBe("angle-format");
  });

  it("reads a decimal comma in seconds", () => {
    expect(val("10°0′1,5″", "deg", { decimalComma: true })).toBeCloseTo(10 + 1.5 / 3600, 12);
  });
});

describe("formatDms", () => {
  it("splits degrees into minutes and seconds, rounding seconds to hundredths", () => {
    expect(formatDms(30.25)).toBe("30°15′0″");
    expect(formatDms(36.86989764584402)).toBe("36°52′11.63″");
    expect(formatDms(-0.5)).toBe("-0°30′0″");
    expect(formatDms(0)).toBe("0°0′0″");
    expect(formatDms(59.9999999)).toBe("60°0′0″");
    expect(formatDms(36.86989764584402, true)).toBe("36°52′11,63″");
    expect(formatDms(1e13)).toBe("10000000000000°");
    expect(formatDms(Number.NaN)).toBe("");
  });

  it("reads back to the same angle", () => {
    for (const angle of [0.1, 12.3456, 36.86989764584402, 89.99, 359.5]) {
      expect(val(formatDms(angle))).toBeCloseTo(angle, 5);
    }
  });
});

describe("Russian function names", () => {
  it("reads tg, ctg, arcsin, arctg, lg and sh as the same functions", () => {
    expect(fmt("tg(45)")).toBe("1");
    expect(fmt("ctg(45)")).toBe("1");
    expect(err("tg(90)")).toBe("undefined");
    expect(fmt("arcsin(0.5)")).toBe("30");
    expect(fmt("arccos(0.5)")).toBe("60");
    expect(val("arctg(1)")).toBe(45);
    expect(val("arctan(1)")).toBe(45);
    expect(fmt("cosec(30)")).toBe("2");
    expect(val("lg(1000)")).toBe(3);
    expect(err("lg(0)")).toBe("undefined");
    expect(err("lg(8; 2)", { decimalComma: true })).toBe("arguments");
    expect(val("sh(0)")).toBe(0);
    expect(val("ch(0)")).toBe(1);
    expect(val("th(0)")).toBe(0);
    expect(fmt("TG 45")).toBe("1");
  });
});
