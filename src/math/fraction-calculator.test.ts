import { describe, expect, it } from "vitest";
import {
  calculateFractions,
  decimalExpansion,
  describeSteps,
  localizeDecimal,
  parseFraction,
  primeFactors,
  simplify,
  simplifyFraction,
} from "./fraction-calculator.js";

describe("parseFraction", () => {
  it("parses integers, fractions, mixed numbers and decimals", () => {
    expect(parseFraction("3")).toEqual({ numerator: 3, denominator: 1 });
    expect(parseFraction("-3/4")).toEqual({ numerator: -3, denominator: 4 });
    expect(parseFraction("6/8")).toEqual({ numerator: 3, denominator: 4 });
    expect(parseFraction("3/-4")).toEqual({ numerator: -3, denominator: 4 });
    expect(parseFraction("1 1/2")).toEqual({ numerator: 3, denominator: 2 });
    expect(parseFraction("-2 1/3")).toEqual({ numerator: -7, denominator: 3 });
    expect(parseFraction("0.75")).toEqual({ numerator: 3, denominator: 4 });
    expect(parseFraction(".5")).toEqual({ numerator: 1, denominator: 2 });
    expect(parseFraction("-.25")).toEqual({ numerator: -1, denominator: 4 });
    expect(parseFraction(" 2 / 4 ")).toEqual({ numerator: 1, denominator: 2 });
  });

  it("rejects zero denominators, garbage and over-long decimals", () => {
    for (const v of ["", "1/0", "1 1/0", "abc", "1/2/3", "0.1234567891", "1,2,3", "½½"]) {
      expect(parseFraction(v)).toBeNull();
    }
  });
});

describe("simplify", () => {
  it("reduces and moves the sign to the numerator", () => {
    expect(simplify({ numerator: 10, denominator: -4 })).toEqual({ numerator: -5, denominator: 2 });
    expect(simplify({ numerator: 0, denominator: 5 })).toEqual({ numerator: 0, denominator: 1 });
  });
});

describe("calculateFractions", () => {
  it("adds with a common denominator", () => {
    // 1/2 + 1/3 = 5/6
    const r = calculateFractions("1/2", "add", "1/3");
    expect(r).toMatchObject({ valid: true, numerator: 5, denominator: 6, text: "5/6" });
    expect(r.decimal).toBeCloseTo(5 / 6, 12);
    expect(r.mixedText).toBe("5/6");
  });

  it("subtracts into a negative mixed number", () => {
    // 1/4 - 2 1/2 = 1/4 - 10/4 = -9/4 = -2 1/4
    const r = calculateFractions("1/4", "subtract", "2 1/2");
    expect(r).toMatchObject({ numerator: -9, denominator: 4, whole: -2, mixedNumerator: 1 });
    expect(r.text).toBe("-9/4");
    expect(r.mixedText).toBe("-2 1/4");
  });

  it("multiplies and divides", () => {
    // 2/3 * 9/4 = 18/12 = 3/2 = 1 1/2
    const m = calculateFractions("2/3", "multiply", "9/4");
    expect(m.text).toBe("3/2");
    expect(m.mixedText).toBe("1 1/2");
    // 3/4 ÷ 3/8 = 2
    const d = calculateFractions("3/4", "divide", "3/8");
    expect(d.text).toBe("2");
    expect(d.mixedText).toBe("2");
    expect(d.denominator).toBe(1);
  });

  it("mixes decimals and fractions", () => {
    // 0.5 + 1/4 = 3/4
    expect(calculateFractions("0.5", "add", "1/4").text).toBe("3/4");
  });

  it("reports empty, bad input and division by zero", () => {
    expect(calculateFractions("", "add", "1/2").error).toBe("empty");
    expect(calculateFractions("1/2", "add", "  ").error).toBe("empty");
    expect(calculateFractions("x", "add", "1/2").error).toBe("bad-input");
    expect(calculateFractions("1/2", "divide", "0").error).toBe("divide-by-zero");
    expect(calculateFractions("1/2", "divide", "0/7").error).toBe("divide-by-zero");
    const r = calculateFractions("1/2", "divide", "0");
    expect(r.valid).toBe(false);
    expect(r.text).toBe("");
  });

  it("refuses results that overflow safe integers instead of returning garbage", () => {
    const r = calculateFractions("9007199254740991/2", "multiply", "9007199254740991/3");
    expect(r.valid).toBe(false);
    expect(r.error).toBe("overflow");
    expect(calculateFractions("99999999999999999999", "add", "1").error).toBe("overflow");
    expect(calculateFractions("1/99999999999999999999", "add", "1").error).toBe("overflow");
  });

  it("is exact when intermediate products exceed 2^53 but the result fits", () => {
    // (2^53 - 1)/3 × 3/(2^53 - 1) = 1; the plain float product of the parts would round.
    expect(calculateFractions("9007199254740991/3", "multiply", "3/9007199254740991").text).toBe(
      "1",
    );
    // 1/94906267 + 1/94906267: the denominator product is above 2^53, the sum is 2/94906267.
    expect(calculateFractions("1/94906267", "add", "1/94906267").text).toBe("2/94906267");
  });

  it("reports an unknown operation and non-string operands as bad input", () => {
    expect(calculateFractions("1/2", "power" as never, "1/3").error).toBe("bad-input");
    expect(calculateFractions(undefined as unknown as string, "add", "1").error).toBe("bad-input");
  });

  it("parseFraction refuses parts beyond safe integers", () => {
    expect(parseFraction("99999999999999999999")).toBeNull();
    expect(parseFraction("2/4")).toEqual({ numerator: 1, denominator: 2 });
    expect(parseFraction(null as unknown as string)).toBeNull();
  });

  it("returns zero cleanly", () => {
    const r = calculateFractions("1/2", "subtract", "2/4");
    expect(r).toMatchObject({
      valid: true,
      numerator: 0,
      denominator: 1,
      text: "0",
      mixedText: "0",
    });
  });
});

describe("input people type on phones and paste", () => {
  it("accepts a leading plus, Unicode fractions, the fraction slash and the Unicode minus", () => {
    expect(parseFraction("+1/2")).toEqual({ numerator: 1, denominator: 2 });
    expect(parseFraction("+3")).toEqual({ numerator: 3, denominator: 1 });
    expect(parseFraction("½")).toEqual({ numerator: 1, denominator: 2 });
    expect(parseFraction("1½")).toEqual({ numerator: 3, denominator: 2 });
    expect(parseFraction("2 ¾")).toEqual({ numerator: 11, denominator: 4 });
    expect(parseFraction("−⅓")).toEqual({ numerator: -1, denominator: 3 });
    expect(parseFraction("³⁄₄")).toEqual({ numerator: 3, denominator: 4 });
    expect(parseFraction("−2 1/3")).toEqual({ numerator: -7, denominator: 3 });
    expect(calculateFractions("½", "add", "¼").text).toBe("3/4");
  });

  it("reads a decimal comma: always on RU, and on EN unless it groups thousands", () => {
    expect(parseFraction("0,75", "ru")).toEqual({ numerator: 3, denominator: 4 });
    expect(parseFraction("1,250", "ru")).toEqual({ numerator: 5, denominator: 4 });
    expect(parseFraction("0,75", "en")).toEqual({ numerator: 3, denominator: 4 });
    expect(parseFraction("1,250", "en")).toEqual({ numerator: 1250, denominator: 1 });
    const r = calculateFractions("0,75", "add", "1/4", "ru");
    expect(r).toMatchObject({ valid: true, text: "1" });
    expect(r.operands).toEqual(["0.75", "1/4"]);
  });

  it("reports a zero denominator separately from a format error", () => {
    expect(calculateFractions("1/0", "add", "1/2").error).toBe("zero-denominator");
    expect(calculateFractions("1/2", "add", "2 3/0").error).toBe("zero-denominator");
    expect(calculateFractions("1/2", "add", "x").error).toBe("bad-input");
  });
});

describe("decimal form", () => {
  it("shows a terminating decimal in full up to 12 places", () => {
    const t = (text: string) => ({ text, exact: true, repeating: false });
    expect(decimalExpansion(1n, 128n)).toEqual(t("0.0078125"));
    expect(decimalExpansion(1n, 4096n)).toEqual(t("0.000244140625"));
    expect(decimalExpansion(-9n, 4n)).toEqual(t("-2.25"));
    expect(decimalExpansion(7n, 1n)).toEqual(t("7"));
    // Not reduced on the way in: 6/8 is 3/4.
    expect(decimalExpansion(6n, 8n)).toEqual(t("0.75"));
    const r = calculateFractions("1/128", "add", "0");
    expect(r.decimalText).toBe("0.0078125");
    expect(r.decimalExact).toBe(true);
  });

  it("shows a repeating decimal exactly with the period in brackets", () => {
    const r = (text: string) => ({ text, exact: true, repeating: true });
    expect(decimalExpansion(1n, 3n)).toEqual(r("0.(3)"));
    expect(decimalExpansion(-2n, 3n)).toEqual(r("-0.(6)"));
    expect(decimalExpansion(1n, 6n)).toEqual(r("0.1(6)"));
    expect(decimalExpansion(7n, 3n)).toEqual(r("2.(3)"));
    expect(decimalExpansion(1n, 7n)).toEqual(r("0.(142857)"));
    expect(decimalExpansion(5n, 12n)).toEqual(r("0.41(6)"));
    expect(decimalExpansion(1n, 11n)).toEqual(r("0.(09)"));
    // 1/17: a 16-digit period still fits.
    expect(decimalExpansion(1n, 17n)).toEqual(r("0.(0588235294117647)"));
    const res = calculateFractions("1/6", "add", "0");
    expect(res.decimalText).toBe("0.1(6)");
    expect(res.decimalExact).toBe(true);
  });

  it("rounds long periods and over-long decimals to six places, half away from zero", () => {
    const a = (text: string) => ({ text, exact: false, repeating: false });
    // 1/23 has a 22-digit period, over the 20-digit limit.
    expect(decimalExpansion(1n, 23n)).toEqual(a("0.043478"));
    expect(decimalExpansion(-2n, 97n)).toEqual(a("-0.020619"));
    expect(decimalExpansion(1n, 8192n)).toEqual(a("0.000122"));
    expect(decimalExpansion(-1n, 23000000n)).toEqual(a("0"));
    // Six zeros and a one-digit period fit: shown exactly.
    expect(decimalExpansion(-1n, 3000000n).text).toBe("-0.000000(3)");
  });

  it("localizes the separator and the grouping", () => {
    expect(localizeDecimal("-1234.5", "en")).toBe("-1,234.5");
    expect(localizeDecimal("1.125", "ru")).toBe("1,125");
    expect(localizeDecimal("-1234.1(6)", "ru").replace(/\s/g, " ")).toBe("-1 234,1(6)");
    expect(localizeDecimal("0.(3)", "en")).toBe("0.(3)");
    expect(localizeDecimal("12345.5", "ru").replace(/\s/g, " ")).toBe("12 345,5");
  });
});

describe("working", () => {
  it("adds through the least common denominator and the GCD", () => {
    const r = calculateFractions("1/2", "add", "1/3");
    expect(describeSteps(r.steps, "en")).toEqual([
      "Least common denominator (LCD) of 2 and 3: 6",
      "Rewrite with the denominator 6: 1/2 = (1 × 3)/(2 × 3) = 3/6; 1/3 = (1 × 2)/(3 × 2) = 2/6",
      "Add the numerators, keep the denominator: 3/6 + 2/6 = (3 + 2)/6 = 5/6",
      "5/6 is already in lowest terms: GCD(5, 6) = 1",
    ]);
  });

  it("uses the least common denominator, not the product, and simplifies", () => {
    // 3/4 - 1/6: LCD 12, not 24. 9/12 - 2/12 = 7/12.
    const sub = describeSteps(calculateFractions("3/4", "subtract", "1/6").steps, "en");
    expect(sub[0]).toBe("Least common denominator (LCD) of 4 and 6: 12");
    expect(sub[2]).toBe(
      "Subtract the numerators, keep the denominator: 9/12 - 2/12 = (9 - 2)/12 = 7/12",
    );
    // 1/6 + 1/3 = 1/6 + 2/6 = 3/6 = 1/2: only the second fraction is rewritten.
    const add = describeSteps(calculateFractions("1/6", "add", "1/3").steps, "en");
    expect(add[1]).toBe("Rewrite with the denominator 6: 1/3 = (1 × 2)/(3 × 2) = 2/6");
    expect(add[3]).toBe("Simplify by the GCD(3, 6) = 3: 3/6 = 1/2");
  });

  it("converts mixed numbers and decimals first, then gives the mixed result", () => {
    const r = calculateFractions("1 1/2", "multiply", "0.75");
    expect(r.text).toBe("9/8");
    expect(describeSteps(r.steps, "ru")).toEqual([
      "Смешанное число переводим в неправильную дробь: 1 1/2 = (1 × 2 + 1)/2 = 3/2",
      "Десятичную дробь записываем обыкновенной: 0,75 = 75/100 = 3/4",
      "Умножаем числитель на числитель, знаменатель на знаменатель: 3/2 × 3/4 = (3 × 3)/(2 × 4) = 9/8",
      "Дробь 9/8 несократимая: НОД(9, 8) = 1",
      "Выделяем целую часть: 9/8 = 1 1/8 (9 ÷ 8 = 1, остаток 1)",
    ]);
  });

  it("divides by multiplying by the reciprocal, with negatives in brackets", () => {
    const r = calculateFractions("-2 1/3", "divide", "-7/6");
    expect(r.text).toBe("2");
    expect(describeSteps(r.steps, "en")).toEqual([
      "Mixed number to an improper fraction: -2 1/3 = -(2 × 3 + 1)/3 = -7/3",
      "Dividing is multiplying by the reciprocal, -6/7: -7/3 ÷ (-7/6) = -7/3 × (-6/7)",
      "Multiply the numerators and the denominators: (-7/3) × (-6/7) = (-7 × (-6))/(3 × 7) = 42/21",
      "Prime factors: 42 = 2 · 3 · 7; 21 = 3 · 7; GCD = 3 · 7 = 21",
      "Simplify by the GCD(42, 21) = 21: 42/21 = 2",
    ]);
  });

  it("every step chain ends at the result", () => {
    const cases: [string, "add" | "subtract" | "multiply" | "divide", string][] = [
      ["5/8", "add", "7/12"],
      ["1/4", "subtract", "2 1/2"],
      ["3", "divide", "0.6"],
      ["2/3", "multiply", "9/4"],
    ];
    for (const [a, op, b] of cases) {
      const r = calculateFractions(a, op, b);
      const lines = describeSteps(r.steps, "en");
      const last = r.mixedText === r.text ? lines.at(-1) : lines.at(-2);
      const simplified = last?.endsWith(`= ${r.text}`);
      const lowest = last?.startsWith(`${r.text} is already in lowest terms`);
      expect(simplified || lowest, `${a} ${op} ${b}: ${last}`).toBe(true);
      if (r.mixedText !== r.text) expect(lines.at(-1)).toContain(`= ${r.mixedText} (`);
    }
  });
});

describe("repeating decimals on input", () => {
  it("reads school notation with a point or a comma", () => {
    expect(parseFraction("0.(3)")).toEqual({ numerator: 1, denominator: 3 });
    expect(parseFraction("0,(3)", "ru")).toEqual({ numerator: 1, denominator: 3 });
    expect(parseFraction("0,1(6)", "ru")).toEqual({ numerator: 1, denominator: 6 });
    expect(parseFraction("2.(142857)")).toEqual({ numerator: 15, denominator: 7 });
    expect(parseFraction("-1.2(3)")).toEqual({ numerator: -37, denominator: 30 });
    expect(parseFraction(".(9)")).toEqual({ numerator: 1, denominator: 1 });
    expect(parseFraction("0.( 3 )")).toEqual({ numerator: 1, denominator: 3 });
  });

  it("refuses an empty or too long period", () => {
    for (const v of ["0.()", "0.(3", "0.3)", "(3)", "0.12345(67890)", "0.(3)(3)"]) {
      expect(parseFraction(v), v).toBeNull();
    }
  });

  it("calculates with them and shows the conversion", () => {
    const r = calculateFractions("0.(3)", "add", "0.1(6)");
    expect(r.text).toBe("1/2");
    expect(r.kinds).toEqual(["repeating", "repeating"]);
    expect(describeSteps(r.steps, "ru").slice(0, 2)).toEqual([
      "Периодическую дробь записываем обыкновенной: 0,(3) = (3 - 0)/9 = 3/9 = 1/3",
      "Периодическую дробь записываем обыкновенной: 0,1(6) = (16 - 1)/90 = 15/90 = 1/6",
    ]);
    const neg = calculateFractions("-2.(3)", "multiply", "3");
    expect(neg.text).toBe("-7");
    expect(describeSteps(neg.steps, "en")[0]).toBe(
      "Repeating decimal to a fraction: -2.(3) = -(23 - 2)/9 = -21/9 = -7/3",
    );
  });
});

describe("simplifyFraction", () => {
  it("reduces one fraction through its prime factors", () => {
    const r = simplifyFraction("12/18");
    expect(r).toMatchObject({ valid: true, text: "2/3", operands: ["12/18"], kinds: ["fraction"] });
    expect(describeSteps(r.steps, "ru")).toEqual([
      "Раскладываем на простые множители: 12 = 2 · 2 · 3; 18 = 2 · 3 · 3; НОД = 2 · 3 = 6",
      "Сокращаем на НОД(12, 18) = 6: 12/18 = 2/3",
    ]);
    expect(describeSteps(simplifyFraction("6/9").steps, "en")[0]).toBe(
      "Prime factors: 6 = 2 · 3; 9 = 3 · 3; GCD = 3",
    );
  });

  it("gives the mixed number and the decimal of an improper fraction", () => {
    const r = simplifyFraction("-42/8");
    expect(r).toMatchObject({ text: "-21/4", mixedText: "-5 1/4", decimalText: "-5.25" });
    expect(describeSteps(r.steps, "en")).toEqual([
      "Prime factors: 42 = 2 · 3 · 7; 8 = 2 · 2 · 2; GCD = 2",
      "Simplify by the GCD(-42, 8) = 2: -42/8 = -21/4",
      "As a mixed number: -21/4 = -5 1/4 (21 ÷ 4 = 5 remainder 1)",
    ]);
  });

  it("says when a fraction is already in lowest terms", () => {
    const r = simplifyFraction("8/15");
    expect(r.text).toBe("8/15");
    expect(describeSteps(r.steps, "en")).toEqual([
      "8/15 is already in lowest terms: GCD(8, 15) = 1",
    ]);
  });

  it("turns decimals into a reduced fraction step by step", () => {
    const r = simplifyFraction("0,75", "ru");
    expect(r.text).toBe("3/4");
    expect(describeSteps(r.steps, "ru")).toEqual([
      "Десятичную дробь записываем обыкновенной: 0,75 = 75/100",
      "Раскладываем на простые множители: 75 = 3 · 5 · 5; 100 = 2 · 2 · 5 · 5; НОД = 5 · 5 = 25",
      "Сокращаем на НОД(75, 100) = 25: 75/100 = 3/4",
    ]);
    expect(simplifyFraction("0.(6)").text).toBe("2/3");
    expect(simplifyFraction("1 4/6").mixedText).toBe("1 2/3");
  });

  it("factors only when both numbers are composite and small enough", () => {
    // 5 is prime: the GCD is plain, no factor line.
    expect(simplifyFraction("5/10").steps.map((s) => s.kind)).toEqual(["simplify"]);

    expect(describeSteps(simplifyFraction("96/1024").steps, "en")[0]).toBe(
      "Prime factors: 96 = 2⁵ · 3; 1024 = 2¹⁰; GCD = 2⁵ = 32",
    );
    const big = simplifyFraction("2000000000/4000000000");
    expect(big.text).toBe("1/2");
    expect(big.steps.map((s) => s.kind)).toEqual(["simplify"]);
  });

  it("reports errors like the two-fraction calculation", () => {
    expect(simplifyFraction("").error).toBe("empty");
    expect(simplifyFraction("5/0").error).toBe("zero-denominator");
    expect(simplifyFraction("abc").error).toBe("bad-input");
    expect(simplifyFraction("99999999999999999999/3").error).toBe("overflow");
    expect(simplifyFraction("7")).toMatchObject({ valid: true, text: "7" });
  });
});

describe("primeFactors", () => {
  it("factors with repeats, smallest first", () => {
    expect(primeFactors(1)).toEqual([]);
    expect(primeFactors(97)).toEqual([97]);
    expect(primeFactors(360)).toEqual([2, 2, 2, 3, 3, 5]);
    expect(primeFactors(999999937)).toEqual([999999937]);
  });
});
