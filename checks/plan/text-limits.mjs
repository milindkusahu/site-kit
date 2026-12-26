// How long the copy around a tool may be. The median competitor is the ceiling (lean content, 3.0.0). A page gets up to
// 20% more, or 100 words where that is more, only for what the competitors leave open (3.9.0, Milind 2026-12-27: "we need to
// also fill the gaps that competitors are missing so we need to raise the limit of text a bit to standout in serp").
// The brief field is openGaps: "gaps" already holds the opposite, topics the competitors cover and our outline didn't.
import { arr, isUrl, median, words } from "./util.mjs";
import { pathKey } from "../audit/paths.mjs";

export const TEXT_LIMITS_FILE = "docs/seo/text-limits.json";
const ROOM_SHARE = 0.2;
const ROOM_WORDS = 100;
const LEAN_TYPES = new Set(["tool", "home"]);
const NEED_SOURCES = new Set(["gsc", "paa", "ai-fanout", "reddit"]);
const FILLS = new Set(["feature", "image", "table", "text"]);
const WORD_FILLS = new Set(["table", "text"]);

/** One key per competitor page: no scheme, www, query, hash or trailing slash. */
function addressOf(url) {
  if (!isUrl(url)) return null;
  try {
    const u = new URL(url);
    return `${u.host.replace(/^www\./, "")}${pathKey(u.pathname)}`;
  } catch {
    return null;
  }
}

function gapProblems(gap, competitors) {
  const g = gap ?? {};
  const known = new Set(competitors.map((c) => addressOf(c?.url)));
  const named = arr(g.missingFrom);
  const strangers = named.filter((u) => !known.has(addressOf(u)));
  const found = [];
  if (words(g.what) < 4) found.push("what: 4+ words on the question or need the top results leave open.");
  if (new Set(named.map(addressOf)).size < 3) found.push("missingFrom: the addresses of at least 3 different competitor pages you checked for it.");
  if (strangers.length > 0) found.push(`missingFrom: ${strangers.join(", ")} isn't in this page's competitors.`);
  if (!NEED_SOURCES.has(g.evidence?.source) || words(g.evidence?.text) < 1) found.push(`evidence: { "source", "text" } saying where people ask for it (source: ${[...NEED_SOURCES].join(", ")}; text: the query or question itself). Without that it isn't a gap.`);
  if (!FILLS.has(g.filledBy)) found.push(`filledBy: one of ${[...FILLS].join(", ")}.`);
  return found;
}

function checkGaps(fail, page) {
  if (page.openGaps !== undefined && !Array.isArray(page.openGaps)) fail("openGaps is a list.");
  arr(page.openGaps).forEach((gap, i) => {
    for (const problem of gapProblems(gap, arr(page.competitors))) fail(`openGaps ${i + 1}, ${problem}`);
  });
}

/** The ceiling of a tool or home page, from its brief or its entry in docs/seo/text-limits.json. */
export function checkCeiling(fail, page) {
  const mid = median(arr(page.competitors).map((c) => c?.wordCount));
  checkGaps(fail, page);
  if (typeof page.maxWords !== "number" || page.maxWords <= 0) return fail(`maxWords: a ${page.type} page needs a word ceiling for the copy around the tool, at or under the median competitor (${mid}). minWords doesn't apply.`);
  if (page.maxWords <= mid) return undefined;
  const gaps = arr(page.openGaps);
  if (gaps.length === 0) return fail(`maxWords ${page.maxWords} is above the median competitor (${mid}). Count each competitor with site-kit words <url>, which renders the page and counts it the way the audit counts yours. Only openGaps, what the top results leave open, makes room above it.`);
  if (!gaps.some((g) => WORD_FILLS.has(g?.filledBy))) return fail(`maxWords ${page.maxWords} is above the median competitor (${mid}), and no gap in openGaps is filled by text or table. A feature or an image needs no extra words.`);
  const most = mid + Math.max(ROOM_WORDS, Math.floor(mid * ROOM_SHARE));
  if (page.maxWords > most) fail(`maxWords ${page.maxWords} is above ${most}: the median competitor (${mid}) and the room for openGaps (20%, or ${ROOM_WORDS} words where that is more).`);
  return undefined;
}

export function checkCompetitorCounts(fail, page) {
  const comps = arr(page.competitors);
  if (comps.length < 3) fail(`${comps.length} competitors, at least 3 needed.`);
  for (const c of comps) if (!isUrl(c?.url) || typeof c.wordCount !== "number") fail("Each competitor needs url and wordCount.");
  for (const c of comps) if (c?.wordCount <= 0) fail(`${c.url} has no words (wordCount ${c.wordCount}). Read the page, or use the next result you can read.`);
}

function checkEntry(fail, entry, taken) {
  const key = pathKey(String(entry?.path ?? ""));
  if (!key.startsWith("/")) return fail("path: the page's path, such as /crop-photo/.");
  const say = (message) => fail(`${entry.path}: ${message}`);
  if (taken.briefs.has(key)) say("has a brief in docs/briefs/. Put maxWords and openGaps there, not here.");
  if (taken.seen.has(key)) say("is listed twice.");
  taken.seen.add(key);
  if (!LEAN_TYPES.has(entry.type)) say("type: only a tool or home page has a ceiling.");
  if (words(entry.query) < 1) say("query: the main query this page is for.");
  const measured = ["competitors", "maxWords", "openGaps"].some((field) => entry[field] !== undefined);
  if (!measured) return undefined;
  checkCompetitorCounts(say, entry);
  return checkCeiling(say, entry);
}

/** docs/seo/text-limits.json: the main query and the ceiling of pages on a site that has no briefs. */
export function checkTextLimits(ctx, briefs) {
  const file = ctx.json(TEXT_LIMITS_FILE);
  if (!file) return;
  const fail = (message) => ctx.fail("text limits", TEXT_LIMITS_FILE, message);
  if (!Array.isArray(file.pages)) return void fail('Needs "pages", a list of { "path", "type", "query", "competitors", "maxWords", "openGaps" }.');
  const taken = { briefs: new Set(briefs.map(({ b }) => pathKey(String(b.path)))), seen: new Set() };
  for (const entry of file.pages) checkEntry(fail, entry, taken);
}
