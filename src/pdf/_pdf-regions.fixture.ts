/**
 * Regression fixtures of the region segmenter: a page model saved from a real document, rebuilt
 * here, and the regions made of it in reading order. Shared by the script that saves the
 * fixtures (to write `expect`) and `_pdf-regions.test.ts` (to check it).
 */

import type { Box } from "./_pdf-geom.js";
import type { Metrics } from "./_pdf-metrics.js";
import { SPACE_EM } from "./_pdf-model.fixture.js";
import type { PageModel, Region, Span } from "./_pdf-model.js";
import { orderRegions } from "./_pdf-order.js";
import type { TextStyle, Word } from "./_pdf-page.js";
import { segmentPage } from "./_pdf-segment.js";
import type { Tag } from "./_pdf-tags.js";

export interface RegionsFixture {
  source: string;
  about: string;
  frame: Span;
  model: {
    index: number;
    box: Box;
    metrics: Metrics;
    doc: Metrics;
    /** text, x0, x1, baseline, size, tag block (null when untagged) */
    words: Array<[string, number, number, number, number, number | null]>;
    obstacles: Array<["table" | "figure" | "picture", number, number, number, number]>;
    rulings: Array<["h" | "v", number, number, number, number]>;
  };
  /** Regions in reading order: role and first word. */
  expect?: Array<[string, string]>;
}

const STYLE: TextStyle = {
  font: "Arial",
  size: 10,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "",
  link: "",
};

/** The page model of a fixture: one glyph per word, numbered in the order the words were saved. */
export function modelOf(f: RegionsFixture): PageModel {
  const words: Word[] = f.model.words.map(([text, x0, x1, y, size, block], id) => {
    const tag: Tag | undefined =
      block === null
        ? undefined
        : {
            block,
            heading: 0,
            note: 0,
            reference: false,
            table: 0,
            row: 0,
            headerCell: false,
            toc: false,
            caption: 0,
            figure: 0,
          };
    return {
      glyphs: [
        {
          id,
          c: text,
          x: x0,
          y,
          w: x1 - x0,
          style: { ...STYLE, size },
          mono: false,
          hidden: false,
          tag,
          // A saved word is a text operation of its own.
          run: id,
          adv: x1 - x0,
          sw: SPACE_EM * size,
          unmapped: undefined,
          rise: undefined,
          hostY: undefined,
          note: undefined,
        },
      ],
      x0,
      x1,
      y,
      size,
      text,
      tag,
    };
  });
  return {
    index: f.model.index,
    box: f.model.box,
    words,
    obstacles: f.model.obstacles.map(([kind, x0, y0, x1, y1], ref) => ({
      kind,
      ref,
      x0,
      y0,
      x1,
      y1,
    })),
    rulings: f.model.rulings.map(([dir, x0, y0, x1, y1]) => ({ dir, x0, y0, x1, y1 })),
    turned: [],
    metrics: f.model.metrics,
    doc: f.model.doc,
  };
}

/** The regions of a fixture's page in reading order (tags not trusted): role and first word. */
export function regionsInOrder(f: RegionsFixture): Array<[string, string]> {
  const seg = segmentPage(modelOf(f), { frame: f.frame });
  const graph = orderRegions(seg, {
    tags: false,
    width: f.model.box.x1 - f.model.box.x0,
    vrules: f.model.rulings.flatMap(([dir, x0, y0, x1, y1]) =>
      dir === "v" ? [{ x0, y0, x1, y1 }] : [],
    ),
  });
  const byId = new Map<number, Region>(seg.regions.map((r) => [r.id, r]));
  return graph.order.map((id) => {
    const r = byId.get(id) as Region;
    const first = [...r.words].sort((a, b) => a.y - b.y || a.x0 - b.x0)[0];
    return [r.role.value, first ? first.text : "(no text)"];
  });
}
