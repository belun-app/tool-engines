import { describe, expect, it } from "vitest";
import { goalProgress, parseGoal } from "./_length-goal.js";

describe("parseGoal", () => {
  it.each([
    ["650", null, 650],
    ["1,000", null, 1000],
    ["3 000", null, 3000],
    ["up to 500", null, 500],
    ["250-650", 250, 650],
    ["250 – 650", 250, 650],
    ["250 to 650", 250, 650],
    ["250+", 250, null],
    ["at least 150", 150, null],
    ["от 150", 150, null],
    ["min 250", 250, null],
    ["2000 ±10%", 1800, 2200],
    ["2,000 +/-10%", 1800, 2200],
    ["2000 + 10 %", null, 2200],
    ["1999 ±10%", 1800, 2198],
    ["650-650", 650, 650],
  ])("reads «%s»", (input, min, max) => {
    expect(parseGoal(input)).toEqual({ min, max });
  });

  it.each(["", "abc", "0", "0+", "650-250", "-5", "250-", "10%", "1.5", "250-650-900"])(
    "does not guess at «%s»",
    (input) => {
      expect(parseGoal(input)).toBeNull();
    },
  );
});

describe("goalProgress", () => {
  it("a limit: below, exactly on it, over", () => {
    const goal = { min: null, max: 650 };
    expect(goalProgress(600, goal)).toMatchObject({ state: "below", count: 50 });
    expect(goalProgress(650, goal)).toMatchObject({ state: "reached", count: 0, percent: 100 });
    expect(goalProgress(651, goal)).toMatchObject({ state: "over", count: 1, percent: 100 });
  });

  it("a range: below the minimum, within, over", () => {
    const goal = { min: 250, max: 650 };
    expect(goalProgress(249, goal)).toMatchObject({ state: "below", count: 1 });
    expect(goalProgress(250, goal)).toMatchObject({ state: "within", count: 400 });
    expect(goalProgress(650, goal)).toMatchObject({ state: "reached", count: 0 });
    expect(goalProgress(700, goal)).toMatchObject({ state: "over", count: 50 });
  });

  it("a minimum is never over", () => {
    const goal = { min: 250, max: null };
    expect(goalProgress(249, goal)).toMatchObject({ state: "below", count: 1 });
    expect(goalProgress(250, goal)).toMatchObject({ state: "reached", count: 0 });
    expect(goalProgress(400, goal)).toMatchObject({ state: "reached", count: 150, percent: 100 });
  });
});
