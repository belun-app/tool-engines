/** The ink tables of TeX's fonts (_tex-metrics.ts) and the depth a glyph hangs past. */

import { describe, expect, it } from "vitest";
import { HANG_DEPTH_EM } from "./_pdf-geom.js";
import { texInk } from "./_tex-metrics.js";

describe("texInk", () => {
  it("leaves no glyph of any table within 0.03 em of the hanging depth", () => {
    const near: string[] = [];
    for (const face of ["CMEX7", "CMEX8", "CMEX9", "CMEX10", "CMSY5", "CMSY7", "CMSY10"]) {
      const ink = texInk(face);
      expect(ink).not.toBeNull();
      for (const [code, [bottom]] of ink ?? [])
        if (Math.abs(-bottom - HANG_DEPTH_EM) < 0.03) near.push(`${face} ${code} ${-bottom}`);
    }
    expect(near).toEqual([]);
  });

  it("hangs the same glyphs in every design size", () => {
    const hanging = (face: string) =>
      [...(texInk(face) ?? [])].filter(([, [bottom]]) => -bottom > HANG_DEPTH_EM).map(([c]) => c);
    const ten = hanging("CMEX10");
    for (const face of ["CMEX7", "CMEX8", "CMEX9"]) expect(hanging(face)).toEqual(ten);
    // The tips of horizontal braces (122, 123) do not hang; their extension (62) does.
    expect(ten).not.toContain(122);
    expect(ten).toContain(62);
  });
});
