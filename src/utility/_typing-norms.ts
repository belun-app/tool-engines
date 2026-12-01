/**
 * Typing speed norms computed from the open data of Dhakal, Feit, Kristensson and Oulasvirta,
 * "Observations on Typing from 136 Million Keystrokes" (CHI 2018, doi:10.1145/3173574.3174220):
 * file metadata_participants.txt, 168 594 participants, column AVG_WPM_15 (words per minute
 * averaged over 15 English sentences).
 */

export const NORM_PARTICIPANTS = 168594;
export const NORM_MEAN_WPM = 50.647;
/** The mean printed in the paper; it differs from the mean of the published file. */
export const NORM_PAPER_MEAN_WPM = 51.56;
export const NORM_MEDIAN_WPM = 48.4;

/** Share of participants slower than 0, 5, 10, ... 150 WPM, percent. */
const PERCENT_BELOW: readonly number[] = [
  0, 0, 0.13, 1.01, 3.51, 8.45, 15.98, 24.97, 34.36, 43.75, 52.83, 61.39, 69.18, 76.15, 82.16,
  87.18, 91.11, 94.03, 96.14, 97.66, 98.63, 99.25, 99.6, 99.79, 99.9, 99.95, 99.97, 99.99, 100, 100,
  100,
];

const STEP = 5;

/** Percent of the study's participants slower than `wpm`, linear between the 5-WPM points. */
export function typingPercentile(wpm: number): number {
  if (!Number.isFinite(wpm) || wpm <= 0) return 0;
  const last = (PERCENT_BELOW.length - 1) * STEP;
  if (wpm >= last) return 100;
  const i = Math.floor(wpm / STEP);
  const part = wpm / STEP - i;
  return PERCENT_BELOW[i] + (PERCENT_BELOW[i + 1] - PERCENT_BELOW[i]) * part;
}

export type SpeedLevel = "slow" | "below" | "average" | "above" | "fast" | "top";

/** Level boundaries: the 10th, 25th, 75th, 90th and 99th percentiles of the study. */
export const SPEED_LEVELS: ReadonlyArray<{ level: SpeedLevel; from: number }> = [
  { level: "slow", from: 0 },
  { level: "below", from: 26 },
  { level: "average", from: 35 },
  { level: "above", from: 64 },
  { level: "fast", from: 79 },
  { level: "top", from: 103 },
];

export function speedLevel(wpm: number): SpeedLevel {
  let found: SpeedLevel = "slow";
  for (const { level, from } of SPEED_LEVELS) if (wpm >= from) found = level;
  return found;
}

export interface NormGroup {
  key: string;
  people: number;
  mean: number;
  median: number;
  /** The 90th percentile: one in ten types at least this fast. */
  p90: number;
}

/** By the participant's age (ages 5-90 as reported). */
export const NORMS_BY_AGE: readonly NormGroup[] = [
  { key: "5-12", people: 9284, mean: 35.2, median: 31.5, p90: 59.6 },
  { key: "13-15", people: 20444, mean: 45.1, median: 42.5, p90: 69 },
  { key: "16-19", people: 27393, mean: 52.9, median: 51, p90: 79.4 },
  { key: "20-24", people: 43206, mean: 50.5, median: 47.8, p90: 79.5 },
  { key: "25-29", people: 27757, mean: 54.2, median: 51.9, p90: 83.4 },
  { key: "30-39", people: 23703, mean: 54.6, median: 53.1, p90: 81.6 },
  { key: "40-49", people: 8905, mean: 51.9, median: 50.9, p90: 75.8 },
  { key: "50-59", people: 4901, mean: 50.6, median: 49.5, p90: 73.7 },
  { key: "60-90", people: 1440, mean: 50, median: 49.2, p90: 73.6 },
];

/** By the number of fingers the participant types with. */
export const NORMS_BY_FINGERS: readonly NormGroup[] = [
  { key: "1-2", people: 21494, mean: 40.3, median: 36.3, p90: 66.1 },
  { key: "3-4", people: 21879, mean: 41, median: 38.1, p90: 63.1 },
  { key: "5-6", people: 18157, mean: 45.7, median: 43.3, p90: 69.5 },
  { key: "7-8", people: 27024, mean: 50.1, median: 48.1, p90: 74.9 },
  { key: "9-10", people: 80039, mean: 57.4, median: 56.6, p90: 84.5 },
];

/** By the keyboard and by whether the participant has taken a typing course. */
export const NORMS_BY_SETUP: readonly NormGroup[] = [
  { key: "full", people: 73759, mean: 52, median: 50, p90: 79.6 },
  { key: "laptop", people: 91250, mean: 49.9, median: 47.5, p90: 77.6 },
  { key: "on-screen", people: 1699, mean: 36.3, median: 33.3, p90: 57.6 },
  { key: "course", people: 51712, mean: 54.3, median: 53.1, p90: 82.2 },
  { key: "no-course", people: 116882, mean: 49, median: 46.4, p90: 76.4 },
];
