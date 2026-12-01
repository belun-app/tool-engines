/**
 * Answers "may this crawler fetch this URL?" from the text of a robots.txt file, the way
 * Google, Bing and Yandex document it (RFC 9309): the most specific User-agent group wins, inside
 * it the longest matching rule wins, and Allow beats Disallow on a tie.
 */

interface RobotsRule {
  allow: boolean;
  pattern: string;
}

interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

export interface RobotsFile {
  groups: RobotsGroup[];
  sitemaps: string[];
}

/** Non-ASCII characters percent-encoded and existing escapes upper-cased, so both sides compare. */
export function normalizeRobotsPath(value: string): string {
  return value
    .replace(/[^ -~]+/g, (chars) => {
      try {
        return encodeURIComponent(chars);
      } catch {
        return chars;
      }
    })
    .replace(/%[0-9a-f]{2}/gi, (code) => code.toUpperCase());
}

export function parseRobots(text: string): RobotsFile {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  // Consecutive User-agent lines share one group; a rule closes the list of agents.
  let collecting = false;
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/(^|\s)#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    if (field === "user-agent") {
      if (!current || !collecting) {
        current = { agents: [], rules: [] };
        groups.push(current);
        collecting = true;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }
    if (field !== "allow" && field !== "disallow") continue;
    collecting = false;
    // "Disallow:" with nothing after it allows everything: there is no rule to store.
    if (!current || !value) continue;
    current.rules.push({
      allow: field === "allow",
      pattern: normalizeRobotsPath(value.replace(/^https?:\/\/[^/]+/i, "")),
    });
  }
  return { groups, sitemaps };
}

/**
 * `*` matches any run of characters, `$` at the end anchors the match, anything else is a
 * prefix. Literal pieces are searched left to right, so there is no backtracking.
 */
export function matchesMask(path: string, mask: string): boolean {
  const anchored = mask.endsWith("$");
  const pieces = (anchored ? mask.slice(0, -1) : mask).split("*");
  const first = pieces[0];
  if (!path.startsWith(first)) return false;
  let at = first.length;
  if (pieces.length === 1) return !anchored || at === path.length;
  const last = pieces[pieces.length - 1];
  for (let i = 1; i < pieces.length - 1; i++) {
    const found = path.indexOf(pieces[i], at);
    if (found < 0) return false;
    at = found + pieces[i].length;
  }
  if (anchored) return path.length - last.length >= at && path.endsWith(last);
  return path.indexOf(last, at) >= 0;
}

/** Rules for the first of `tokens` that has a group of its own, else the `*` group. */
function rulesFor(robots: RobotsFile, tokens: string[]): RobotsRule[] {
  for (const token of [...tokens, "*"]) {
    const own = robots.groups.filter((g) => g.agents.includes(token));
    if (own.length > 0) return own.flatMap((g) => g.rules);
  }
  return [];
}

function allowedBy(rules: RobotsRule[], path: string): boolean {
  let best = -1;
  let allow = true;
  for (const rule of rules) {
    if (rule.pattern.length < best) continue;
    if (!matchesMask(path, rule.pattern)) continue;
    if (rule.pattern.length > best || rule.allow) allow = rule.allow;
    best = rule.pattern.length;
  }
  return allow;
}

export interface RobotsVerdict {
  google: boolean;
  yandex: boolean;
  bing: boolean;
}

/** Compiles the file once and returns a checker for `/path?query` strings. */
export function robotsChecker(text: string): (path: string) => RobotsVerdict {
  const robots = parseRobots(text);
  const google = rulesFor(robots, ["googlebot"]);
  const yandex = rulesFor(robots, ["yandexbot", "yandex"]);
  const bing = rulesFor(robots, ["bingbot"]);
  return (path) => {
    const normal = normalizeRobotsPath(path);
    return {
      google: allowedBy(google, normal),
      yandex: allowedBy(yandex, normal),
      bing: allowedBy(bing, normal),
    };
  };
}
