import { describe, expect, it } from "vitest";
import {
  detectBrand,
  formatCardNumber,
  getBrandInfo,
  listBrands,
  luhnCheck,
  prefixesByFirstDigit,
  validateCardNumber,
} from "./credit-card-validator.js";

/** Independent Luhn check-digit generator for building test numbers. */
function withCheckDigit(partial: string): string {
  let sum = 0;
  // The check digit will sit at the rightmost position, so the rightmost partial digit is doubled.
  for (let i = 0; i < partial.length; i++) {
    let d = Number(partial[partial.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return partial + ((10 - (sum % 10)) % 10);
}

describe("luhnCheck", () => {
  it("accepts well-known test numbers and rejects a single-digit change", () => {
    expect(luhnCheck("4111111111111111")).toBe(true);
    expect(luhnCheck("4111111111111112")).toBe(false);
    expect(luhnCheck("79927398713")).toBe(true); // the textbook Luhn example
    expect(luhnCheck("79927398710")).toBe(false);
  });

  it("rejects too-short and non-digit input", () => {
    expect(luhnCheck("")).toBe(false);
    expect(luhnCheck("0")).toBe(false);
    expect(luhnCheck("4111 1111")).toBe(false);
  });
});

describe("detectBrand", () => {
  it.each([
    ["4111111111111111", "visa"],
    ["5555555555554444", "mastercard"],
    ["2223003122003222", "mastercard"], // 2-series
    ["2720990000000000", "mastercard"],
    ["378282246310005", "amex"],
    ["341111111111111", "amex"],
    ["6011111111111117", "discover"],
    ["6500000000000000", "discover"],
    ["6440000000000000", "discover"],
    ["6221260000000000", "unionpay"], // UnionPay cards accepted on Discover
    ["6222020000000000000", "unionpay"],
    ["6200000000000000", "unionpay"],
    ["8100000000000000", "unionpay"],
    ["2200000000000000", "mir"],
    ["2204990000000000", "mir"],
    ["3530111333300000", "jcb"],
    ["3528000000000000", "jcb"],
    ["3589000000000000", "jcb"],
    ["3500000000000009", "unknown"], // JCB starts at 3528
    ["30569309025904", "diners"],
    ["36000000000000", "diners"],
    ["30950000000000", "diners"],
    ["5018000000000000", "maestro"],
    ["6759649826438453", "maestro"],
    ["6304000000000000", "maestro"],
    ["5067000000000009", "elo"], // not Maestro
    ["6500310000000000", "elo"], // inside Discover 65, the narrower range wins
    ["5061000000000000007", "verve"], // not Maestro
    ["6500020000000000", "verve"],
    ["9792000000000003", "troy"],
    ["9112000000000006", "belkart"],
    ["8600000000000007", "uzcard"],
    ["9860000000000000", "humo"],
    ["9999999999999999", "unknown"],
    ["", "unknown"],
  ])("%s -> %s", (digits, brand) => {
    expect(detectBrand(digits)).toBe(brand);
  });
});

describe("formatCardNumber", () => {
  it("groups by brand gaps and handles partial input", () => {
    expect(formatCardNumber("4111111111111111", [4, 8, 12])).toBe("4111 1111 1111 1111");
    expect(formatCardNumber("378282246310005", [4, 10])).toBe("3782 822463 10005");
    expect(formatCardNumber("41111", [4, 8, 12])).toBe("4111 1");
    expect(formatCardNumber("4111", [4, 8, 12])).toBe("4111");
    expect(formatCardNumber("", [4])).toBe("");
  });
});

describe("validateCardNumber", () => {
  it("validates known test cards of each brand", () => {
    for (const n of [
      "4111111111111111",
      "4222222222222", // 13-digit Visa
      "5555555555554444",
      "2223003122003222",
      "378282246310005",
      "6011111111111117",
      "3530111333300000",
      "30569309025904",
      withCheckDigit("220000000000000"), // Mir, 16 digits
      withCheckDigit("620000000000000"), // UnionPay, 16 digits
      withCheckDigit("67596498264384"), // Maestro, 15 digits
    ]) {
      const r = validateCardNumber(n);
      expect(r.valid, n).toBe(true);
      expect(r.issue, n).toBe("");
    }
  });

  it("strips spaces/dashes, formats, and exposes IIN and CVV length", () => {
    const r = validateCardNumber(" 3782-822463-10005 ");
    expect(r.digits).toBe("378282246310005");
    expect(r.formatted).toBe("3782 822463 10005");
    expect(r.brandLabel).toBe("American Express");
    expect(r.cvvLength).toBe(4);
    expect(r.iin).toBe("378282");
    expect(r.expectedLengths).toEqual([15]);
    expect(validateCardNumber("41111").iin).toBe("");
  });

  it("reports luhn, bad-length and unknown-brand issues in priority order", () => {
    expect(validateCardNumber("4111111111111112").issue).toBe("luhn");
    // 15-digit Visa fails length even with a valid check digit
    const bad = withCheckDigit("41111111111111");
    expect(validateCardNumber(bad).luhnValid).toBe(true);
    expect(validateCardNumber(bad).issue).toBe("bad-length");
    expect(validateCardNumber(withCheckDigit("999999999999999")).issue).toBe("unknown-brand");
  });

  it("distinguishes empty from non-digit input", () => {
    expect(validateCardNumber("").issue).toBe("empty");
    expect(validateCardNumber("   ").issue).toBe("empty");
    expect(validateCardNumber("abcd").issue).toBe("non-digits");
    expect(validateCardNumber("abcd").ignored).toBe(4);
    expect(validateCardNumber("x9999").ignored).toBe(1);
    // letters inside a recognisable number fall through to the brand checks
    expect(validateCardNumber("4111x").issue).toBe("bad-length");
  });
});

describe("unrecognised networks", () => {
  it("a Luhn-valid number with an unknown prefix is unrecognised, not invalid", () => {
    // RuPay 60xx and Laser-free 63xx prefixes are not in the table
    for (const n of [withCheckDigit("606985000000000"), withCheckDigit("639000000000000")]) {
      const r = validateCardNumber(n);
      expect(r.brand, n).toBe("unknown");
      expect(r.luhnValid, n).toBe(true);
      expect(r.status, n).toBe("unrecognised");
      expect(r.issue, n).toBe("unknown-brand");
      expect(r.valid, n).toBe(false);
    }
  });

  it("recognises regional cards and validates them", () => {
    for (const [n, brand] of [
      ["6304000000000000", "maestro"],
      ["9792000000000003", "troy"],
      ["8600000000000007", "uzcard"],
      ["30950000000000", "diners"],
      ["9112000000000006", "belkart"],
    ]) {
      const r = validateCardNumber(n);
      expect(r.luhnValid, n).toBe(true);
      expect(r.brand, n).toBe(brand);
      expect(r.status, n).toBe("valid");
    }
  });

  it("an unknown prefix still fails on the checksum and on an impossible length", () => {
    expect(validateCardNumber("9999999999999999").status).toBe("invalid");
    expect(validateCardNumber("9999999999999999").issue).toBe("luhn");
    expect(validateCardNumber(withCheckDigit("9999999999")).issue).toBe("bad-length");
  });

  it("UnionPay 622126-622925 is reported as accepted on Discover", () => {
    const r = validateCardNumber(withCheckDigit("622202000000000000"));
    expect(r.brand).toBe("unionpay");
    expect(r.acceptedOn).toBe("discover");
    expect(r.valid).toBe(true);
    expect(validateCardNumber("6200000000000000").acceptedOn).toBe("");
    expect(validateCardNumber("6221250000000000").acceptedOn).toBe("");
  });

  it("partial input names a brand only when one network can still match", () => {
    expect(detectBrand("35")).toBe("jcb");
    expect(detectBrand("3")).toBe("unknown");
    expect(detectBrand("22")).toBe("unknown"); // Mir or Mastercard
    expect(detectBrand("911")).toBe("belkart");
  });
});

describe("input clean-up", () => {
  it("converts full-width and other Unicode digits instead of dropping them", () => {
    const r = validateCardNumber("４１１１１１１１１１１１１１１１");
    expect(r.digits).toBe("4111111111111111");
    expect(r.valid).toBe(true);
    expect(r.ignored).toBe(0);
    expect(validateCardNumber("٤١١١١١١١١١١١١١١١").digits).toBe("4111111111111111");
    expect(validateCardNumber("𝟒𝟏𝟏𝟏").digits).toBe("4111");
  });

  it("counts dropped characters but not spaces, dashes or non-breaking spaces", () => {
    expect(validateCardNumber("4111\u00a01111–1111-1111").ignored).toBe(0);
    expect(validateCardNumber("4111.1111/1111").ignored).toBe(2);
  });

  it("caps the number at 19 digits and reports the cut", () => {
    const r = validateCardNumber("4".repeat(640));
    expect(r.digits).toHaveLength(19);
    expect(r.truncated).toBe(621);
    expect(validateCardNumber("4111111111111111").truncated).toBe(0);
  });

  it("groups 17-19 digit numbers 4-4-4-4-x", () => {
    expect(validateCardNumber("4111111111111111110").formatted).toBe("4111 1111 1111 1111 110");
    expect(validateCardNumber("6222020000000000000").formatted).toBe("6222 0200 0000 0000 000");
    expect(validateCardNumber("30569309025904").formatted).toBe("3056 930902 5904");
    expect(validateCardNumber(withCheckDigit("360000000000000")).formatted).toBe(
      "3600 0000 0000 0008",
    );
  });
});

describe("brand metadata", () => {
  it("returns copies and an Unknown fallback", () => {
    const list = listBrands();
    expect(list.map((b) => b.brand)).toContain("mir");
    list[0].lengths.push(99);
    expect(getBrandInfo("visa").lengths).toEqual([13, 16, 19]);
    expect(getBrandInfo("unknown").label).toBe("Unknown");
  });
});

describe("prefixesByFirstDigit", () => {
  it("covers the first digits 2 and 6 with Mir, Mastercard, Discover, UnionPay and Maestro", () => {
    const rows = prefixesByFirstDigit();
    expect(rows.map((r) => r.digit)).toEqual(["2", "3", "4", "5", "6", "8", "9"]);
    const two = rows.find((r) => r.digit === "2");
    expect(two?.networks.map((n) => n.label)).toEqual(["Mastercard", "Mir"]);
    expect(two?.networks.find((n) => n.brand === "mir")?.ranges).toEqual(["2200–2204"]);
    const six = rows.find((r) => r.digit === "6")?.networks.map((n) => n.brand) ?? [];
    for (const brand of ["discover", "unionpay", "maestro"]) expect(six).toContain(brand);
    const nine = rows.find((r) => r.digit === "9")?.networks.map((n) => n.brand);
    expect(nine).toEqual(["troy", "belkart", "humo"]);
  });
});
