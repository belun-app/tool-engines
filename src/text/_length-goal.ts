/**
 * A length goal as people write it: "650" (no more than), "250-650", "250+" (at least),
 * "2000 ±10%".
 */

export interface LengthGoal {
  /** Lowest allowed length; null when there is none. */
  min: number | null;
  /** Highest allowed length; null when there is none. */
  max: number | null;
}

export type GoalState = "below" | "within" | "reached" | "over";

export interface GoalProgress {
  used: number;
  state: GoalState;
  /**
   * below: units missing to the minimum (or to the limit, when there is only one);
   * within: units left to the maximum; reached: units past the minimum; over: units too many.
   */
  count: number;
  /** 0–100, for a progress bar. */
  percent: number;
}

const NUMBER = "\\d{1,3}(?:[ ,.\\u00a0\\u202f]\\d{3})+|\\d+";
const RANGE = new RegExp(`^(${NUMBER})\\s*(?:-|–|—|to|до)\\s*(${NUMBER})$`, "i");
const AT_LEAST = new RegExp(
  `^(?:(?:at least|min\\.?|minimum|от|не менее|минимум|>=|≥)\\s*(${NUMBER})|(${NUMBER})\\s*\\+)$`,
  "i",
);
const AT_MOST = new RegExp(
  `^(?:at most|max\\.?|maximum|up to|до|не более|максимум|<=|≤)?\\s*(${NUMBER})$`,
  "i",
);
const MARGIN = new RegExp(
  `^(${NUMBER})\\s*(±|\\+\\s*/?\\s*-|\\+\\/−|\\+)\\s*(\\d{1,2}(?:[.,]\\d)?)\\s*%$`,
);

const value = (s: string) => Number(s.replace(/\D/g, ""));

/** Reads a goal; null when the text is not one or a number is zero. */
export function parseGoal(input: string): LengthGoal | null {
  const text = input.trim().replace(/\s+/g, " ");
  const range = RANGE.exec(text);
  if (range) {
    const a = value(range[1]);
    const b = value(range[2]);
    return a > 0 && b >= a ? { min: a, max: b } : null;
  }
  const margin = MARGIN.exec(text);
  if (margin) {
    const base = value(margin[1]);
    const part = Number(margin[3].replace(",", ".")) / 100;
    if (base <= 0) return null;
    // The limits are whole words inside the margin.
    return {
      min: margin[2] === "+" ? null : Math.ceil(base * (1 - part) - 1e-9),
      max: Math.floor(base * (1 + part) + 1e-9),
    };
  }
  const least = AT_LEAST.exec(text);
  if (least) {
    const min = value(least[1] ?? least[2]);
    return min > 0 ? { min, max: null } : null;
  }
  const most = AT_MOST.exec(text);
  if (most) {
    const max = value(most[1]);
    return max > 0 ? { min: null, max } : null;
  }
  return null;
}

/** Where a text of `used` units stands against the goal. */
export function goalProgress(used: number, goal: LengthGoal): GoalProgress {
  const { min, max } = goal;
  const end = max ?? min ?? 0;
  const percent = end > 0 ? Math.min(100, (used / end) * 100) : 0;
  if (max !== null && used > max) return { used, state: "over", count: used - max, percent };
  if (min !== null && used < min) return { used, state: "below", count: min - used, percent };
  if (max === null) return { used, state: "reached", count: used - (min ?? 0), percent };
  if (used === max) return { used, state: "reached", count: 0, percent };
  return { used, state: min === null ? "below" : "within", count: max - used, percent };
}
