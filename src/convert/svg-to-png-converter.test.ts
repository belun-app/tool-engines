import { describe, expect, it } from "vitest";
import {
  MAX_SIDE,
  SAFE_CANVAS_AREA,
  buildZip,
  findExternalRefs,
  getPngFilename,
  isSvgFile,
  looksLikeSvg,
  mayExceedCanvas,
  outputSize,
  parseHexColor,
  parseSideInput,
  parseSvgMeta,
  parseWidthInput,
  prepareSvgForRender,
  resolveIntrinsicSize,
  scaledSize,
  sizeFromWidth,
  usesCurrentColor,
} from "./svg-to-png-converter.js";

// Rasterisation itself (Image + canvas.toBlob) lives in the mount and is DOM-bound;
// everything below is the pure sizing / markup logic.

describe("looksLikeSvg", () => {
  it("needs both an opening and a closing svg tag", () => {
    expect(looksLikeSvg('<svg xmlns="x"><rect/></svg>')).toBe(true);
    expect(looksLikeSvg("<SVG></SVG >")).toBe(true);
    expect(looksLikeSvg("<svg>")).toBe(false);
    expect(looksLikeSvg("<svgx></svgx>")).toBe(false);
    expect(looksLikeSvg("")).toBe(false);
  });
});

describe("parseSvgMeta", () => {
  it("returns nulls when there is no svg tag", () => {
    expect(parseSvgMeta("<div/>")).toEqual({ width: null, height: null, viewBox: null });
  });

  it("converts absolute units to CSS px at 96 dpi", () => {
    const px = (w: string) => parseSvgMeta(`<svg width="${w}" height="1">`).width;
    expect(px("120")).toBe(120);
    expect(px("120px")).toBe(120);
    expect(px("72pt")).toBe(96);
    expect(px("1in")).toBe(96);
    expect(px("1pc")).toBe(16);
    expect(px("2.54cm")).toBeCloseTo(96, 10);
    expect(px("25.4mm")).toBeCloseTo(96, 10);
  });

  it("ignores relative, zero, negative and junk lengths", () => {
    const px = (w: string) => parseSvgMeta(`<svg width='${w}'>`).width;
    expect(px("100%")).toBeNull();
    expect(px("2em")).toBeNull();
    expect(px("0")).toBeNull();
    expect(px("-5")).toBeNull();
    expect(px("abc")).toBeNull();
  });

  it("parses a viewBox with spaces or commas", () => {
    expect(parseSvgMeta('<svg viewBox="0 0 24 24">').viewBox).toEqual([0, 0, 24, 24]);
    expect(parseSvgMeta('<svg viewBox="-1,-2, 10,20">').viewBox).toEqual([-1, -2, 10, 20]);
    expect(parseSvgMeta('<svg viewBox="0 0 24">').viewBox).toBeNull();
    expect(parseSvgMeta('<svg viewBox="a b c d">').viewBox).toBeNull();
  });
});

describe("resolveIntrinsicSize", () => {
  it("prefers explicit width and height", () => {
    expect(resolveIntrinsicSize({ width: 10, height: 20, viewBox: [0, 0, 1, 1] })).toEqual({
      width: 10,
      height: 20,
    });
  });

  it("derives the missing dimension from the viewBox aspect ratio", () => {
    expect(resolveIntrinsicSize({ width: 100, height: null, viewBox: [0, 0, 200, 50] })).toEqual({
      width: 100,
      height: 25,
    });
    expect(resolveIntrinsicSize({ width: null, height: 100, viewBox: [0, 0, 200, 50] })).toEqual({
      width: 400,
      height: 100,
    });
    expect(resolveIntrinsicSize({ width: null, height: null, viewBox: [0, 0, 24, 48] })).toEqual({
      width: 24,
      height: 48,
    });
  });

  it("falls back to the 300x150 replaced-element default", () => {
    expect(resolveIntrinsicSize({ width: null, height: null, viewBox: null })).toEqual({
      width: 300,
      height: 150,
    });
    expect(resolveIntrinsicSize({ width: 50, height: null, viewBox: null })).toEqual({
      width: 50,
      height: 150,
    });
    expect(resolveIntrinsicSize({ width: null, height: 50, viewBox: [0, 0, 0, 10] })).toEqual({
      width: 300,
      height: 50,
    });
  });
});

describe("scaledSize / sizeFromWidth", () => {
  it("scales and rounds, never below 1 px", () => {
    expect(scaledSize({ width: 24, height: 24 }, 2)).toEqual({ width: 48, height: 48 });
    expect(scaledSize({ width: 10, height: 3 }, 0.25)).toEqual({ width: 3, height: 1 });
    expect(scaledSize({ width: 10, height: 10 }, 0)).toEqual({ width: 1, height: 1 });
  });

  it("keeps the aspect ratio for a target width", () => {
    expect(sizeFromWidth({ width: 200, height: 100 }, 51)).toEqual({ width: 51, height: 26 });
    expect(sizeFromWidth({ width: 0, height: 100 }, 10)).toEqual({ width: 10, height: 10 });
    expect(sizeFromWidth({ width: 10, height: 10 }, -5)).toEqual({ width: 1, height: 1 });
  });
});

describe("getPngFilename", () => {
  it("swaps or appends the extension", () => {
    expect(getPngFilename("logo.svg")).toBe("logo.png");
    expect(getPngFilename("LOGO.SVG")).toBe("LOGO.png");
    expect(getPngFilename("icon.xml")).toBe("icon.png");
    expect(getPngFilename("noext")).toBe("noext.png");
    expect(getPngFilename("  ")).toBe("image.png");
    expect(getPngFilename(".svg")).toBe("image.png");
  });
});

describe("prepareSvgForRender", () => {
  it("returns non-SVG input untouched", () => {
    expect(prepareSvgForRender("<div/>", 10, 10)).toBe("<div/>");
  });

  it("sets the target size, adds a viewBox and the namespace", () => {
    const out = prepareSvgForRender('<svg width="24" height="12"><rect/></svg>', 48, 24);
    expect(out).toBe(
      '<svg width="48" height="24" viewBox="0 0 24 12" xmlns="http://www.w3.org/2000/svg"><rect/></svg>',
    );
  });

  it("keeps an existing viewBox, namespace and other attributes", () => {
    const out = prepareSvgForRender(
      `<svg xmlns="http://www.w3.org/2000/svg" class="a" viewBox='0 0 5 5' width="1in"><g/></svg>`,
      100,
      100,
    );
    expect(out).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" class="a" width="100" height="100" viewBox="0 0 5 5"><g/></svg>',
    );
  });

  it("is not confused by $ patterns in the markup", () => {
    const out = prepareSvgForRender('<svg data-x="$&"><text>$1</text></svg>', 1, 1);
    expect(out).toContain('data-x="$&"');
    expect(out).toContain("<text>$1</text>");
  });
});

// The root of a Heroicons outline icon as copied from heroicons.com.
const HEROICON =
  '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="size-6"><path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>';

describe("root attributes", () => {
  it("does not read stroke-width as width: a Heroicons icon is 24 × 24", () => {
    const meta = parseSvgMeta(HEROICON);
    expect(meta).toEqual({ width: null, height: null, viewBox: [0, 0, 24, 24] });
    expect(resolveIntrinsicSize(meta)).toEqual({ width: 24, height: 24 });
  });

  it("finds the real width after stroke-width and other *-width names", () => {
    const svg =
      '<svg stroke-width="3" data-width="7" width="48" height="48" viewBox="0 0 24 24"></svg>';
    expect(resolveIntrinsicSize(parseSvgMeta(svg))).toEqual({ width: 48, height: 48 });
  });

  it("does not take an attribute name from inside another attribute's value", () => {
    const svg = '<svg aria-label="width=\'5\' > x" viewBox="0 0 10 20"></svg>';
    expect(parseSvgMeta(svg)).toEqual({ width: null, height: null, viewBox: [0, 0, 10, 20] });
  });

  it("leaves stroke-width in place when it sets the output size", () => {
    const out = prepareSvgForRender(HEROICON, 96, 96);
    expect(out).toContain('stroke-width="1.5"');
    expect(out).toMatch(/^<svg xmlns="[^"]+" fill="none" stroke-width="1.5" stroke="currentColor"/);
    expect(out).toContain(' width="96" height="96" viewBox="0 0 24 24">');
    expect(resolveIntrinsicSize(parseSvgMeta(out))).toEqual({ width: 96, height: 96 });
  });
});

describe("root element after comments and the prolog", () => {
  const REAL = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect/></svg>';

  it("skips an <svg> inside a comment", () => {
    const svg = `<!-- old: <svg width="9" height="9"> --> ${REAL}`;
    expect(resolveIntrinsicSize(parseSvgMeta(svg))).toEqual({ width: 400, height: 200 });
    const out = prepareSvgForRender(svg, 800, 400);
    expect(out.startsWith('<!-- old: <svg width="9" height="9"> -->')).toBe(true);
    expect(out).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"');
  });

  it("skips the XML declaration, a DOCTYPE with a subset and CDATA", () => {
    const svg = `<?xml version="1.0"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd" [ <!ENTITY a "<svg width='1'>"> ]>
<![CDATA[<svg width="2">]]>${REAL}`;
    expect(resolveIntrinsicSize(parseSvgMeta(svg))).toEqual({ width: 400, height: 200 });
  });

  it("a comment alone is not SVG markup", () => {
    expect(looksLikeSvg("<!-- <svg></svg> -->")).toBe(false);
    expect(looksLikeSvg("<svg-icon></svg-icon>")).toBe(false);
    expect(looksLikeSvg('<svg viewBox="0 0 1 1"/>')).toBe(true);
  });

  it("keeps a self-closing root self-closing", () => {
    expect(prepareSvgForRender('<svg viewBox="0 0 2 1"/>', 20, 10)).toBe(
      '<svg width="20" height="10" viewBox="0 0 2 1" xmlns="http://www.w3.org/2000/svg"/>',
    );
  });
});

describe("outputSize keeps the proportions at the cap", () => {
  it("scales both sides when one passes 8000 px", () => {
    expect(MAX_SIDE).toBe(8000);
    // 3000 × 1000 at 4× is 12000 × 4000; 3:1 kept → 8000 × 2667.
    expect(outputSize({ width: 3000, height: 1000 }, { scale: 4 })).toEqual({
      width: 8000,
      height: 2667,
      limited: true,
    });
    // Tall picture with a width that makes the height pass the cap.
    expect(outputSize({ width: 100, height: 1000 }, { width: 2000 })).toEqual({
      width: 800,
      height: 8000,
      limited: true,
    });
  });

  it("does not touch sizes inside the cap", () => {
    expect(outputSize({ width: 24, height: 24 }, { scale: 3 })).toEqual({
      width: 72,
      height: 72,
      limited: false,
    });
    expect(outputSize({ width: 400, height: 200 }, { width: 8000 })).toEqual({
      width: 8000,
      height: 4000,
      limited: false,
    });
    expect(outputSize({ width: 200, height: 100 }, { width: 51 })).toEqual({
      width: 51,
      height: 26,
      limited: false,
    });
  });
});

describe("parseWidthInput", () => {
  it("accepts 1 to 8000 and rounds decimals", () => {
    expect(parseWidthInput("")).toEqual({ kind: "empty" });
    expect(parseWidthInput("  ")).toEqual({ kind: "empty" });
    expect(parseWidthInput("1")).toEqual({ kind: "ok", width: 1 });
    expect(parseWidthInput("512")).toEqual({ kind: "ok", width: 512 });
    expect(parseWidthInput("8000")).toEqual({ kind: "ok", width: 8000 });
    expect(parseWidthInput("12.6")).toEqual({ kind: "ok", width: 13 });
    expect(parseWidthInput("12,4")).toEqual({ kind: "ok", width: 12 });
  });

  it("rejects zero, negatives, too large and junk", () => {
    for (const raw of ["0", "-5", "0.4", "8001", "9000", "abc", "1e3"]) {
      expect(parseWidthInput(raw)).toEqual({ kind: "invalid" });
    }
  });
});

describe("findExternalRefs", () => {
  it("lists linked images, <use> files, CSS url() and @import", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
<style>@import "https://fonts.example/css"; .a { background: url(bg.png) }</style>
<image href="photo.jpg" width="10" height="10"/>
<image xlink:href='https://cdn.example/logo.png'/>
<use href="sprite.svg#star"/>
<rect fill="url(#grad)"/></svg>`;
    expect(findExternalRefs(svg).sort()).toEqual(
      [
        "bg.png",
        "https://cdn.example/logo.png",
        "https://fonts.example/css",
        "photo.jpg",
        "sprite.svg#star",
      ].sort(),
    );
  });

  it("ignores data: URIs, #fragments, hyperlinks and comments", () => {
    const svg = `<svg><!-- <image href="old.png"/> -->
<a href="https://example.com"><text>link</text></a>
<image href="data:image/png;base64,AAAA"/><use href="#icon"/>
<rect fill="url(#g)" style="fill: url('#g2')"/></svg>`;
    expect(findExternalRefs(svg)).toEqual([]);
  });
});

describe("outputSize from a target height", () => {
  it("keeps the proportions from the height", () => {
    expect(outputSize({ width: 400, height: 200 }, { height: 100 })).toEqual({
      width: 200,
      height: 100,
      limited: false,
    });
    expect(outputSize({ width: 24, height: 24 }, { height: 512 })).toEqual({
      width: 512,
      height: 512,
      limited: false,
    });
  });

  it("caps the longer side even when it is the width that follows", () => {
    // 3:1 at 4000 px tall would be 12000 wide: both shrink to 8000 × 2667.
    expect(outputSize({ width: 3000, height: 1000 }, { height: 4000 })).toEqual({
      width: 8000,
      height: 2667,
      limited: true,
    });
  });

  it("the height field reads like the width field", () => {
    expect(parseSideInput("512")).toEqual({ kind: "ok", width: 512 });
    expect(parseSideInput("0").kind).toBe("invalid");
    expect(parseSideInput("8001").kind).toBe("invalid");
    expect(parseSideInput("").kind).toBe("empty");
  });
});

describe("parseHexColor", () => {
  it("normalises short and long hex", () => {
    expect(parseHexColor("#ABC")).toBe("#aabbcc");
    expect(parseHexColor("1e293b")).toBe("#1e293b");
    expect(parseHexColor(" #FFFFFF ")).toBe("#ffffff");
  });

  it("refuses anything that is not a hex colour", () => {
    for (const bad of ["", "#12", "#12345", "red", "#ggg", '#fff" onload="x', "rgb(0,0,0)"]) {
      expect(parseHexColor(bad)).toBeNull();
    }
  });
});

describe("currentColor", () => {
  const HERO =
    '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor"><path d="M4 12l6 6 9-13"/></svg>';

  it("finds currentColor in any case, not inside comments", () => {
    expect(usesCurrentColor(HERO)).toBe(true);
    expect(usesCurrentColor('<svg><path fill="CURRENTCOLOR"/></svg>')).toBe(true);
    expect(usesCurrentColor('<svg><!-- stroke="currentColor" --><path fill="#000"/></svg>')).toBe(
      false,
    );
    expect(usesCurrentColor('<svg><path fill="#000"/></svg>')).toBe(false);
  });

  it("sets the root color, replacing the SVG's own, and only on the root", () => {
    const out = prepareSvgForRender(HERO, 48, 48, { color: "#2563EB" });
    const root = out.slice(0, out.indexOf(">") + 1);
    expect(root).toContain(' color="#2563eb"');
    expect(root).toContain('stroke-width="1.5"');
    expect(out).toContain('<path d="M4 12l6 6 9-13"/>');
    const own = prepareSvgForRender('<svg color="red" width="10" height="10"></svg>', 10, 10, {
      color: "#000",
    });
    expect(own.match(/\scolor=/g)).toHaveLength(1);
    expect(own).toContain('color="#000000"');
  });

  it("ignores a colour that is not hex, so no markup can be injected", () => {
    const out = prepareSvgForRender(HERO, 24, 24, { color: '#fff" onload="alert(1)' });
    expect(out).not.toContain("onload");
    expect(out).not.toMatch(/\scolor=/);
  });

  it("leaves the root color alone when no colour is given", () => {
    const out = prepareSvgForRender('<svg color="red" width="10" height="10"></svg>', 20, 20);
    expect(out).toContain('color="red"');
  });
});

describe("batch helpers", () => {
  it("takes SVG files by MIME type or extension", () => {
    expect(isSvgFile("logo.svg", "")).toBe(true);
    expect(isSvgFile("LOGO.SVG ", "")).toBe(true);
    expect(isSvgFile("logo", "image/svg+xml")).toBe(true);
    expect(isSvgFile("photo.png", "image/png")).toBe(false);
    expect(isSvgFile("logo.svgz", "")).toBe(false);
  });

  it("knows which canvas sizes a browser may refuse", () => {
    expect(SAFE_CANVAS_AREA).toBe(16_777_216);
    expect(mayExceedCanvas({ width: 4096, height: 4096 })).toBe(false);
    expect(mayExceedCanvas({ width: 8000, height: 2667 })).toBe(true);
  });

  it("zips PNGs with the same name under different names", () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const zip = buildZip([
      { name: getPngFilename("icon.svg"), data: png },
      { name: getPngFilename("icon.svg"), data: png },
    ]);
    const text = new TextDecoder("latin1").decode(zip);
    expect(zip[0]).toBe(0x50);
    expect(text).toContain("icon.png");
    expect(text).toContain("icon (2).png");
  });
});
