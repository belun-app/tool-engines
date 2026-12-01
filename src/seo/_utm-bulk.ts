/**
 * Tags many links at once from a pasted list or spreadsheet, and compares the values across the
 * list: spellings that an analytics report would show as separate rows.
 */

import { type Ga4MediumVerdict, ga4Channel, isSiteName, sourceCategory } from "./_utm-channels.js";
import {
  UTM_FIELDS,
  type UtmCampaignUrlInput,
  type UtmField,
  type UtmOptions,
  buildUtmUrl,
  cleanUtmValue,
  collectParams,
  isTemplateBase,
  parseWebUrl,
} from "./_utm-core.js";
import { type UtmIssue, isMediumName, lintUtmValues } from "./_utm-lint.js";
import { utmPreset } from "./_utm-platforms.js";

export const BULK_MAX_ROWS = 5000;

type Column = UtmField | "baseUrl";

/** Column headings people use, letters only, lowercase. */
const HEADINGS = new Map<string, Column>();
const heading = (column: Column, names: string) => {
  for (const n of names.split(" ")) HEADINGS.set(n, column);
};
heading(
  "baseUrl",
  "url link website websiteurl landingpage landingpageurl page pageurl baseurl finalurl destination destinationurl адрес ссылка страница адресстраницы урл",
);
heading("id", "id utmid campaignid");
heading("source", "source utmsource campaignsource источник");
heading("medium", "medium utmmedium campaignmedium канал тип");
heading("campaign", "campaign utmcampaign campaignname name кампания названиекампании");
heading("term", "term utmterm campaignterm keyword ключ ключевоеслово");
heading("content", "content utmcontent campaigncontent содержание объявление");
heading("sourcePlatform", "sourceplatform utmsourceplatform platform платформа");
heading("creativeFormat", "creativeformat utmcreativeformat format формат");
heading("marketingTactic", "marketingtactic utmmarketingtactic tactic тактика");

/** Column order when the first row is not a heading. */
const DEFAULT_COLUMNS: readonly Column[] = [
  "baseUrl",
  "source",
  "medium",
  "campaign",
  "term",
  "content",
  "id",
];

const headingOf = (cell: string): Column | null =>
  HEADINGS.get(cell.toLowerCase().replace(/[^\p{L}]/gu, "")) ?? null;

/** Splits delimited text into rows of cells; quotes may hold delimiters and line breaks. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((c) => c));
}

const cellsOf = (line: string, delimiter: string) => parseDelimited(line, delimiter)[0] ?? [];

/** Whether the cells after the address hold tags for sure: a known site or medium, or plain text. */
function areTagCells([source = "", medium = "", ...rest]: string[]): boolean {
  if (/[/?&=#]/.test(source + medium)) return false;
  if (isSiteName(source) || (source && sourceCategory(source))) return true;
  if (!medium) return false;
  return isMediumName(medium) || [source, medium, ...rest].some((c) => /\s|[^\p{ASCII}]/u.test(c));
}

const hasMedium = ([, medium = ""]: string[]) => !!medium && isMediumName(medium);

/**
 * One line as cells when it can only be columns; null when its commas and semicolons belong to the
 * address ("/2026,11,25.html", "?ids=1,2,3").
 */
function splitLine(line: string): string[] | null {
  for (const d of [";", ","]) {
    const [address = "", ...tags] = cellsOf(line, d);
    if (tags.length < (d === ";" ? 1 : 2)) continue;
    if (!parseWebUrl(address) && !isTemplateBase(address)) continue;
    // A list in a query ("?tags=ai,google,news") may hold site names too.
    if (address.includes("?") ? hasMedium(tags) : areTagCells(tags)) return [address, ...tags];
  }
  return null;
}

/** Commas or semicolons left in the path of an address: columns, or a site that uses them. */
const hasSeparators = (address: string) => /^[^?#]*[,;][^?#]*[,;]/.test(address);

/**
 * The delimiter of a pasted list. A comma or semicolon may also be part of an address, so without
 * a heading row it needs at least three cells (address, source, medium) in every line, and an
 * address with a query of its own needs a known medium in one line too.
 */
function detectDelimiter(text: string): string | null {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim());
  if (!lines.length) return null;
  if (lines.some((l) => l.includes("\t"))) return "\t";
  for (const d of [";", ","]) {
    const first = cellsOf(lines[0], d);
    if (first.length > 1 && first.some((c) => headingOf(c) === "baseUrl")) return d;
  }
  for (const d of [";", ","]) {
    const rows = lines.map((l) => cellsOf(l, d));
    // No letter in the source: numbers of an address ("/maps/@55.7,37.6,15z").
    if (!rows.every((r) => r.length >= 3 && (!r[1] || /\p{L}/u.test(r[1])))) continue;
    if (rows.every((r) => !r[0].includes("?")) || rows.some((r) => hasMedium(r.slice(1)))) return d;
  }
  return null;
}

export interface BulkRow {
  /** 1-based number of the data row. */
  row: number;
  /** The address as given. */
  input: string;
  url: string;
  isValid: boolean;
  params: Array<[string, string]>;
  verdict: Ga4MediumVerdict;
  issues: UtmIssue[];
}

export interface SpellingGroup {
  param: string;
  variants: Array<{ value: string; count: number }>;
}

export interface BulkResult {
  rows: BulkRow[];
  valid: number;
  /** Rows whose finished link repeats an earlier row. */
  duplicates: number;
  /** Values that differ only in case, separators or spaces. */
  spellings: SpellingGroup[];
  /** Rows beyond the limit, left out. */
  dropped: number;
  /** Whether the first row was read as column headings. */
  hasHeading: boolean;
}

export interface BulkOptions extends UtmOptions {
  /** Replace every variant spelling with the most frequent one. */
  unify?: boolean;
}

type Draft = Partial<Record<Column, string>>;

function toDraft(row: readonly string[], columns: ReadonlyArray<Column | null>): Draft {
  const draft: Draft = {};
  columns.forEach((column, i) => {
    if (column && row[i] && !draft[column]) draft[column] = row[i];
  });
  return draft;
}

function readRows(text: string): { drafts: Draft[]; hasHeading: boolean } {
  const clean = text.replace(/^﻿/, "");
  const delimiter = detectDelimiter(clean);
  if (!delimiter) {
    const lines = clean
      .split(/\r\n|\r|\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const hasHeading = lines.length > 1 && headingOf(lines[0]) === "baseUrl";
    const drafts = (hasHeading ? lines.slice(1) : lines).map(
      (line): Draft => toDraft(splitLine(line) ?? [line], DEFAULT_COLUMNS),
    );
    return { drafts, hasHeading };
  }
  const cells = parseDelimited(clean, delimiter);
  const head = (cells[0] ?? []).map(headingOf);
  const hasHeading = head.includes("baseUrl");
  const columns: ReadonlyArray<Column | null> = hasHeading ? head : DEFAULT_COLUMNS;
  const drafts = (hasHeading ? cells.slice(1) : cells).map((row) => {
    // A row pasted from another place: one cell between rows of several.
    const other = !hasHeading && row.length === 1 ? splitLine(row[0]) : null;
    return toDraft(other ?? row, columns);
  });
  return { drafts, hasHeading };
}

const spellingKey = (value: string) => value.toLowerCase().replace(/[\s_.+-]+/g, "");

const SPELLING_FIELDS: readonly UtmField[] = ["source", "medium", "campaign", "content"];

function findSpellings(
  inputs: readonly UtmCampaignUrlInput[],
): Map<UtmField, Map<string, Map<string, number>>> {
  const byField = new Map<UtmField, Map<string, Map<string, number>>>();
  for (const field of SPELLING_FIELDS) {
    const groups = new Map<string, Map<string, number>>();
    for (const input of inputs) {
      const value = (input[field] ?? "").trim();
      const key = spellingKey(value);
      if (!key) continue;
      const group = groups.get(key) ?? new Map<string, number>();
      group.set(value, (group.get(value) ?? 0) + 1);
      groups.set(key, group);
    }
    for (const [key, group] of groups) if (group.size < 2) groups.delete(key);
    byField.set(field, groups);
  }
  return byField;
}

/** The most frequent spelling; on a tie the all-lowercase one, then the first seen. */
function preferred(group: Map<string, number>): string {
  const rank = (v: string) => (v === v.toLowerCase() && !/\s/.test(v) ? 1 : 0);
  return [...group].sort((a, b) => b[1] - a[1] || rank(b[0]) - rank(a[0]))[0][0];
}

/**
 * Tags every row. A cell in the list wins over the form's value, and the form's value wins over a
 * tag already in the address.
 */
export function buildBulk(
  text: string,
  defaults: Partial<UtmCampaignUrlInput>,
  options: BulkOptions = {},
): BulkResult {
  const { drafts, hasHeading } = readRows(text);
  const used = drafts.slice(0, BULK_MAX_ROWS);

  const inputs = used.map((draft): UtmCampaignUrlInput => {
    const input: UtmCampaignUrlInput = {
      baseUrl: draft.baseUrl ?? defaults.baseUrl ?? "",
      source: "",
      medium: "",
      campaign: "",
      term: "",
      content: "",
    };
    const { existingUtm } = buildUtmUrl(input);
    for (const [field, name] of UTM_FIELDS) {
      const value =
        draft[field] ??
        ((defaults[field] ?? "").trim() || existingUtm.find(([n]) => n === name)?.[1]) ??
        "";
      input[field] = cleanUtmValue(value, options);
    }
    return input;
  });

  const groups = findSpellings(inputs);
  const spellings: SpellingGroup[] = [];
  for (const [field, name] of UTM_FIELDS) {
    for (const group of groups.get(field)?.values() ?? []) {
      spellings.push({
        param: name,
        variants: [...group]
          .map(([value, count]) => ({ value, count }))
          .sort((a, b) => b.count - a.count),
      });
    }
  }
  if (options.unify) {
    for (const input of inputs) {
      for (const field of SPELLING_FIELDS) {
        const value = (input[field] ?? "").trim();
        const group = groups.get(field)?.get(spellingKey(value));
        if (group) input[field] = preferred(group);
      }
    }
  }

  const seen = new Set<string>();
  let duplicates = 0;
  const rows = inputs.map((input, i): BulkRow => {
    const built = buildUtmUrl(input);
    const params = collectParams(input);
    const issues = lintUtmValues(params, built.urlLength);
    if (hasSeparators(input.baseUrl)) issues.unshift({ code: "separators", level: "warning" });
    if (built.isValid) {
      if (seen.has(built.url)) duplicates++;
      seen.add(built.url);
    }
    return {
      row: i + 1,
      input: input.baseUrl,
      url: built.url,
      isValid: built.isValid,
      params,
      verdict: ga4Channel(input.source, input.medium, input.campaign),
      issues,
    };
  });

  return {
    rows,
    valid: rows.filter((r) => r.isValid).length,
    duplicates,
    spellings: options.unify ? [] : spellings,
    dropped: drafts.length - used.length,
    hasHeading,
  };
}

/** A CSV cell. A leading = + - @ would run as a formula in a spreadsheet, so it is defused. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",;\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The result as CSV: address, the parameters in use, the finished link, channel and issue codes. */
export function bulkCsv(result: BulkResult): string {
  const names = UTM_FIELDS.map(([, n]) => n).filter((n) =>
    result.rows.some((r) => r.params.some(([k]) => k === n)),
  );
  const lines = [["url", ...names, "tagged_url", "ga4_channel", "issues"]];
  for (const r of result.rows) {
    const channel =
      r.verdict.kind === "channel"
        ? r.verdict.channel
        : { paid: "Paid (depends on source)", unassigned: "Unassigned", empty: "" }[r.verdict.kind];
    lines.push([
      r.input,
      ...names.map((n) => r.params.find(([k]) => k === n)?.[1] ?? ""),
      r.url,
      r.isValid ? channel : "",
      r.isValid ? [...new Set(r.issues.map((x) => x.code))].join(" ") : "not-a-link",
    ]);
  }
  return `${lines.map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/**
 * One page, one campaign, many placements: a tab-separated list for the bulk box, one row per
 * preset.
 */
export function campaignKit(
  baseUrl: string,
  campaign: string,
  presetIds: readonly string[],
): string {
  const cell = (s: string) => s.replace(/[\t\r\n]+/g, " ").trim();
  const rows = [["url", "source", "medium", "campaign", "content"]];
  for (const id of presetIds) {
    const p = utmPreset(id);
    if (!p) continue;
    rows.push([
      cell(baseUrl),
      p.values.source ?? "",
      p.values.medium ?? "",
      cell(campaign) || (p.values.campaign ?? ""),
      p.values.content ?? "",
    ]);
  }
  return rows.map((r) => r.join("\t")).join("\n");
}

const FORM_PREFIX = "#utm?";
const SPACE_CODES = { keep: "", _: "underscore", "-": "hyphen" } as const;

/** The form as a link fragment, so a team can share a filled form. "" when it is empty. */
export function encodeForm(input: Partial<UtmCampaignUrlInput>, options: UtmOptions = {}): string {
  const q = new URLSearchParams();
  const url = (input.baseUrl ?? "").trim();
  if (url) q.set("url", url);
  for (const [field, name] of UTM_FIELDS) {
    const value = (input[field] ?? "").trim();
    if (value) q.set(name.slice(4), value);
  }
  if (!q.size) return "";
  if (options.lowercase) q.set("lowercase", "1");
  const spaces = SPACE_CODES[options.spaces ?? "keep"];
  if (spaces) q.set("spaces", spaces);
  return FORM_PREFIX + q.toString();
}

/** Reads a fragment made by `encodeForm`; null for any other fragment. */
export function decodeForm(
  hash: string,
): { input: Partial<UtmCampaignUrlInput>; options: UtmOptions } | null {
  if (!hash.startsWith(FORM_PREFIX)) return null;
  const q = new URLSearchParams(hash.slice(FORM_PREFIX.length));
  const read = (key: string) =>
    (q.get(key) ?? "")
      .replace(/\p{Cc}+/gu, " ")
      .trim()
      .slice(0, 2000);
  const input: Partial<UtmCampaignUrlInput> = { baseUrl: read("url") };
  for (const [field, name] of UTM_FIELDS) input[field] = read(name.slice(4));
  const spaces = q.get("spaces");
  return {
    input,
    options: {
      lowercase: q.get("lowercase") === "1",
      spaces: spaces === "underscore" ? "_" : spaces === "hyphen" ? "-" : "keep",
    },
  };
}
