import { type BotInfo, detectBot } from "./_ua-bots.js";
import { type UserAgentResult, parseUserAgent } from "./_ua-parse.js";

/** Decoding many user agents at once: a pasted column, or lines of an access log. */
export const UA_LIST_LIMITS = {
  /** Lines read; the rest is reported as skipped */
  lines: 5000,
  /** Characters of one line that are looked at */
  lineLength: 4096,
} as const;

export interface UaListRow {
  ua: string;
  count: number;
  parsed: UserAgentResult;
  bot: BotInfo | null;
}

export interface UaListResult {
  rows: UaListRow[];
  /** Lines that held a user agent */
  total: number;
  /** Lines without one: an empty field ("-") or a header row */
  empty: number;
  /** Lines over the limit */
  skipped: number;
  /** True when at least one line was an access-log record */
  fromLog: boolean;
}

/**
 * The user agent of one line. An access log in the combined format keeps it in the last
 * quoted field; a spreadsheet column may be wrapped in quotes as a whole.
 */
export function userAgentOfLine(line: string): { ua: string; log: boolean } {
  const text = line.slice(0, UA_LIST_LIMITS.lineLength).trim();
  // … "GET / HTTP/1.1" 200 512 "https://ref/" "Mozilla/5.0 …"
  if (/"[A-Z]{3,10} [^"]*" \d{3} /.test(text)) {
    const quoted = text.match(/"[^"]*"/g) ?? [];
    const last = quoted.length >= 3 ? quoted[2] : "";
    return { ua: last.slice(1, -1).trim(), log: true };
  }
  if (text.length > 1 && text.startsWith('"') && text.endsWith('"'))
    return { ua: text.slice(1, -1).replace(/""/g, '"').trim(), log: false };
  return { ua: text.replace(/^user-agent:\s*/i, ""), log: false };
}

/** Parses every line, folds equal strings together, most frequent first. */
export function parseUserAgentList(text: string): UaListResult {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim());
  const used = lines.slice(0, UA_LIST_LIMITS.lines);
  const counts = new Map<string, number>();
  let empty = 0;
  let fromLog = false;
  for (const line of used) {
    const { ua, log } = userAgentOfLine(line);
    if (log) fromLog = true;
    if (!ua || ua === "-" || /^user[-_ ]?agent$/i.test(ua)) {
      empty++;
      continue;
    }
    counts.set(ua, (counts.get(ua) ?? 0) + 1);
  }
  const rows = [...counts]
    .map(([ua, count]) => {
      const parsed = parseUserAgent(ua);
      return {
        ua,
        count,
        parsed,
        bot: parsed.deviceKind === "bot" ? (detectBot(ua)?.info ?? null) : null,
      };
    })
    .sort((a, b) => b.count - a.count);
  return {
    rows,
    total: rows.reduce((sum, r) => sum + r.count, 0),
    empty,
    skipped: lines.length - used.length,
    fromLog,
  };
}

/** A spreadsheet must not run a pasted string as a formula. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV of a decoded list. `headers` are the eight column names, `device` the device words. */
export function userAgentListCsv(
  result: UaListResult,
  headers: readonly string[],
  device: (r: UserAgentResult) => string,
): string {
  const rows = result.rows.map((r) => [
    String(r.count),
    r.parsed.browserName,
    r.parsed.browserVersion,
    r.parsed.osName,
    r.parsed.osVersion,
    device(r.parsed),
    r.bot?.owner ?? "",
    r.ua,
  ]);
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}
