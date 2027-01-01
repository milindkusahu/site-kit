// A page in the top 10 for its main query may stay over its text limit for as long as it ranks there (3.9.0, Milind
// 2026-12-27: "yes good point"). The proof is docs/seo/rank-records.json, which only the workflow plugin's rank-record.mjs
// writes, from Search Console. It covers content/tool-length and nothing else, and the audit never asks Google itself.
// A page Google has shown too little to place waits the same way (3.18.0, Milind 2027-01-02): the file's "unranked" list
// holds its reading. The next reading with enough impressions ends the wait: it ranks, or its limit applies.
import { pathKey } from "./paths.mjs";

export const RANK_RECORDS_FILE = "docs/seo/rank-records.json";
export const RECORD_DAYS = 60;
export const TOP = 10;
// 28 days with fewer impressions say little about a rank: on 10 of Milind's sites (2026-12-27) 3,141 page and query pairs stood in the top 10, and 95% had under 30.
export const MIN_IMPRESSIONS = 30;

const DAY = 86_400_000;
const REFRESH = "node ~/claude-workflow/plugins/workflow/scripts/rank-record.mjs refresh";
const flat = (query) => String(query ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const ageInDays = (readOn, today) => (Date.parse(today) - Date.parse(readOn)) / DAY;

function isWhole(record, age) {
  const numbers = [record.position, record.impressions, record.words].every((n) => Number.isFinite(n) && n > 0);
  return numbers && record.impressions >= MIN_IMPRESSIONS && age >= -1;
}

/** Why this page's reading doesn't let it wait for a place: "" when it does, null when it has none. */
function waitRefusal(unranked, { path, query, count, today }) {
  const reading = (unranked ?? []).find((r) => pathKey(String(r?.path ?? "")) === pathKey(path));
  if (!reading) return null;
  const age = ageInDays(reading.readOn, today);
  const whole = Number.isFinite(reading.impressions) && reading.impressions >= 0 && reading.impressions < MIN_IMPRESSIONS && Number.isFinite(reading.words) && reading.words > 0;
  if (!whole || !(age >= -1)) return `Its reading in ${RANK_RECORDS_FILE} can't be used: only rank-record.mjs writes it.`;
  if (flat(reading.query) !== flat(query)) return `Its reading in ${RANK_RECORDS_FILE} is for another query, "${reading.query}".`;
  if (age > RECORD_DAYS) return `The reading that said its place isn't known ran out (read ${reading.readOn}, good for ${RECORD_DAYS} days). Before you cut anything, read it again: ${REFRESH}`;
  if (count > reading.words) return `Its place isn't known yet, so it may keep the ${reading.words} words it had, but it grew.`;
  return "";
}

/** Why neither a record nor a reading lets this page stay over its limit: "" when one does, null when it has neither. A record comes first. */
export function lengthRefusal({ records, unranked }, page) {
  return recordRefusal(records, page) ?? waitRefusal(unranked, page);
}

/** Why this page's record doesn't let it stay over its limit: "" when it does, null when it has no record. */
export function recordRefusal(records, { path, query, count, today }) {
  const record = (records ?? []).find((r) => pathKey(String(r?.path ?? "")) === pathKey(path));
  if (!record) return null;
  const age = ageInDays(record.readOn, today);
  if (!isWhole(record, age)) return `Its record in ${RANK_RECORDS_FILE} can't be used: only rank-record.mjs writes it.`;
  if (flat(record.query) !== flat(query)) return `Its record in ${RANK_RECORDS_FILE} is for another query, "${record.query}".`;
  if (record.position > TOP) return `It lost its place: position ${record.position} for "${record.query}" on ${record.readOn}, so its text is due in the next /workflow:striking-distance pass.`;
  if (age > RECORD_DAYS) return `The record of its place in the top 10 ran out (read ${record.readOn}, good for ${RECORD_DAYS} days). Before you cut anything, read it again: ${REFRESH}`;
  if (count > record.words) return `It ranks in the top 10 and may keep the ${record.words} words it had, but it grew.`;
  return "";
}
