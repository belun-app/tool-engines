/**
 * Regression fixtures of the region segmenter: pages of real documents whose regions,
 * in reading order, must stay as they are (role and first word of each). The invariants I1-I3
 * hold on each.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkDisjoint, checkOrder, checkPartition } from "./_pdf-invariants.js";
import { seeded, transformed } from "./_pdf-model.fixture.js";
import type { PageModel, Region, Span } from "./_pdf-model.js";
import { orderRegions } from "./_pdf-order.js";
import { type RegionsFixture, modelOf, regionsInOrder } from "./_pdf-regions.fixture.js";
import { segmentPage } from "./_pdf-segment.js";

const DIR = fileURLToPath(new URL("./fixtures/regions/", import.meta.url));
const fixtures = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as RegionsFixture);

describe("segmentPage: regression pages", () => {
  it("has its 15 pages", () => {
    expect(fixtures.length).toBe(15);
  });

  for (const f of fixtures)
    it(`${f.source}: ${f.about}`, () => {
      const model = modelOf(f);
      const seg = segmentPage(model, { frame: f.frame });
      expect([
        ...checkPartition(seg.regions, model.words),
        ...checkDisjoint(seg.regions),
        ...checkOrder(orderRegions(seg, { tags: false, width: widthOf(model) })),
      ]).toEqual([]);
      expect(regionsInOrder(f)).toEqual(f.expect);
    });
});

/** The width of the page of `model`, points. */
const widthOf = (model: PageModel) => model.box.x1 - model.box.x0;

/** Regions as sorted glyph ids, in reading order (tags not trusted). */
function signature(model: PageModel, frame: Span): string[] {
  const seg = segmentPage(model, { frame });
  const byId = new Map<number, Region>(seg.regions.map((r) => [r.id, r]));
  return orderRegions(seg, { tags: false, width: widthOf(model) }).order.map((id) =>
    (byId.get(id) as Region).words
      .map((w) => w.glyphs[0].id)
      .sort((a, b) => a - b)
      .join(","),
  );
}

describe("segmentPage: regression pages, properties", () => {
  for (const f of fixtures)
    it(`${f.source}: the same regions and order at twice the scale, moved, and shuffled (invariant I6)`, () => {
      const model = modelOf(f);
      const base = signature(model, f.frame);
      const frame2 = { x0: f.frame.x0 * 2 + 30, x1: f.frame.x1 * 2 + 30 };
      expect(signature(transformed(model, 2, 30, 40), frame2), "scaled").toEqual(base);
      for (const seed of [1, 2, 3]) {
        const rand = seeded(seed);
        const words = [...model.words].sort(() => rand() - 0.5);
        expect(signature({ ...model, words }, f.frame), `shuffled ${seed}`).toEqual(base);
      }
    });
});
