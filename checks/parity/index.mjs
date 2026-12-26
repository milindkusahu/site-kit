// site-kit parity: the build compared with the live site it replaces (gcamapk_io, 2026-12-26: 39 pages had lost their
// Article schema and 40 their published date, and every other check had passed over it, because none looks at the old site).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../../bin/config.mjs";
import { fetchRaw } from "../audit/fetch.mjs";
import { git } from "../deploy/git.mjs";
import { ACCEPTED_FILE, addedControls, applyAccepted, line, pageDifferences, pattern } from "./compare.mjs";
import { factsOf, feedItems } from "./extract.mjs";
import { bareHost, entriesOf, isSitemapIndex, pooled, readOldSite, readSnapshot, SNAPSHOT_FILE, writeSnapshot } from "./snapshot.mjs";

export const RESULT_FILE = "verify/evidence/parity.json";
const LIVE_HOURS = 24;
const WIDTH = 8;

/** The live site this one replaces, or null: `"migration": { "from": "https://<domain>" }` in site-kit.config.json. */
export function movedFrom(root) {
  if (!existsSync(path.join(root, "site-kit.config.json"))) return null;
  const from = loadConfig(root).migration?.from;
  if (from === undefined) return null;
  if (!URL.canParse(from)) throw new Error('site-kit.config.json: "migration" needs "from", the address of the live site it replaces ("https://<domain>").');
  return from;
}

/** The old site's pages, by address, for the checks that treat a moved page apart. Empty on any other site. */
export const movedPages = (root) => new Set(movedFrom(root) ? Object.keys(readSnapshot(root)?.pages ?? {}) : []);

async function buildSitemap(base) {
  const lastmods = new Map();
  const hosts = new Set();
  const load = async (at) => {
    const res = await fetchRaw(new URL(at, base).href);
    if (res.status >= 300 && res.status < 400 && res.location) return load(new URL(res.location).pathname);
    if (res.status !== 200) return undefined;
    for (const { loc, lastmod } of entriesOf(res.body)) {
      const url = new URL(loc);
      hosts.add(bareHost(loc));
      if (isSitemapIndex(res.body)) await load(url.pathname + url.search);
      else lastmods.set(url.pathname, lastmod);
    }
    return undefined;
  };
  await load("/sitemap.xml");
  return { lastmods, hosts };
}

/** Where an address of the build ends: { status, res } or { problem }. One permanent redirect is allowed, no more. */
async function answer(site, at, oldTarget) {
  const res = site.crawled.get(at) ?? (await fetchRaw(site.base + at));
  if (res.status === 200) return { res };
  if (res.status < 300 || res.status >= 400 || !res.location) return { problem: `answers ${res.status}` };
  if (res.status !== 301 && res.status !== 308) return { problem: `a ${res.status} redirect, not a permanent one` };
  const to = new URL(res.location);
  const inside = site.hosts.has(bareHost(to.href)) || to.origin === site.base;
  if (!inside) return to.href === oldTarget ? {} : { problem: `redirects to another site, ${to.href}` };
  // The old site sent it somewhere itself: any one redirect to a page will do. A page that was there may not end at the home page.
  if (oldTarget === null && to.pathname === "/" && at !== "/") return { problem: "redirects to the home page, which search engines read as a missing page" };
  const end = await fetchRaw(site.base + to.pathname + to.search);
  return end.status === 200 ? {} : { problem: `redirects to ${to.pathname}, which answers ${end.status}` };
}

async function comparePage(site, at, was) {
  const { res, problem } = await answer(site, at, null);
  if (problem) return site.found.push({ kind: "address", page: at, was: "200", now: problem });
  if (!res) return site.redirected.push(at);
  const now = { ...factsOf(res.body, { url: site.from + at, hosts: site.hosts, robotsHeader: res.headers.get("x-robots-tag") }), lastmod: site.lastmods.get(at) ?? null };
  const controls = addedControls(was, now);
  if (Object.keys(controls).length > 0) site.controls[at] = controls;
  return site.found.push(...pageDifferences(was, now).map((d) => ({ ...d, page: at })));
}

async function compareOther(site, at, was) {
  const { problem } = await answer(site, at, was === 200 ? null : was);
  if (problem) site.found.push({ kind: "address", page: at, was: was === 200 ? "200" : `a redirect to ${was}`, now: problem });
}

async function compareFeed(site, feed) {
  if (!feed) return;
  const res = await fetchRaw(site.base + feed.path);
  const to = res.location ? await fetchRaw(site.base + new URL(res.location).pathname) : res;
  const items = to.status === 200 ? feedItems(to.body) : 0;
  if (items < feed.items) site.found.push({ kind: "feed", page: feed.path, was: `${feed.items} items`, now: `${items} items` });
}

/** Compares the running build at `base` with a snapshot. Returns every difference, before any is accepted. `crawled`: answers
 * the audit already has, by path, so a page isn't asked for twice. */
export async function compareSite(base, snapshot, crawled = new Map()) {
  const { lastmods, hosts } = await buildSitemap(base);
  // A relative address on a page means the public one, not the preview's.
  const site = { base: new URL(base).origin, from: new URL(snapshot.from).origin, hosts: hosts.add(bareHost(snapshot.from)), lastmods, crawled, found: [], redirected: [], controls: {} };
  const images = [...new Set(Object.values(snapshot.pages).flatMap((p) => p.images))];
  await pooled(Object.entries(snapshot.pages), WIDTH, ([at, was]) => comparePage(site, at, was), "Parity, pages");
  await pooled(Object.entries(snapshot.others), WIDTH, ([at, was]) => compareOther(site, at, was), "Parity, other addresses");
  await pooled(images, WIDTH, async (at) => {
    const { problem } = await answer(site, at, null);
    if (problem) site.found.push({ kind: "image", page: at, was: "200", now: problem });
  }, "Parity, images");
  await compareFeed(site, snapshot.feed);
  const order = (d) => `${d.kind} ${d.page}`;
  const newPages = [...lastmods.keys()].filter((at) => !(at in snapshot.pages) && !(at in snapshot.others)).sort();
  return { differences: site.found.sort((a, b) => (order(a) < order(b) ? -1 : 1)), controls: site.controls, newPages, redirected: site.redirected.sort() };
}

function readAccepted(root) {
  const file = path.join(root, ACCEPTED_FILE);
  if (!existsSync(file)) return [];
  const { accepted } = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(accepted)) throw new Error(`${ACCEPTED_FILE} needs "accepted": a list of { kind, pages, why, date, and decision or milind }.`);
  return accepted;
}

const isMissing = (d) => (["address", "image"].includes(d.kind) && d.now === "answers 404") || (d.kind === "feed" && d.now === "0 items");

/** Splits off the old addresses the move hasn't reached yet: `migration.later` in site-kit.config.json ("/es/*"), for a site
 * built in steps. Only an address with nothing there yet counts; a page that is there is compared, and no cutover goes past the list. */
function splitLater(root, differences) {
  const later = (loadConfig(root).migration.later ?? []).map(pattern);
  const waits = (d) => isMissing(d) && later.some((p) => p.test(d.page));
  return { found: differences.filter((d) => !waits(d)), waiting: differences.filter(waits), listed: later.length };
}

const without = (map, keys) => Object.keys(map).filter((k) => !keys.has(k));

function resultOf(snapshot, { open, accepted, waiting, controls, newPages, redirected }) {
  const failing = new Set([...open, ...waiting].map((d) => d.page));
  const pages = Object.keys(snapshot.pages);
  return { from: snapshot.from, snapshot: snapshot.takenOn, pages: pages.length, equal: without(snapshot.pages, new Set([...failing, ...redirected, ...accepted.map((d) => d.page)])).length, passing: without(snapshot.pages, failing).length, accepted: accepted.length, open: open.length, later: waiting.length, redirected, newPages, newControls: Object.fromEntries(Object.entries(controls).sort(([a], [b]) => (a < b ? -1 : 1))) };
}

/** Kept in the repo for the next session, and written only when it says something new, so a check leaves the tree clean. */
function writeResult(root, result) {
  const file = path.join(root, RESULT_FILE);
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (existsSync(file) && readFileSync(file, "utf8") === text) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The snapshot to compare with. With `live` the old site is read again first; when it can't be, the saved one stands. */
async function snapshotFor(root, from, live, read) {
  if (!live) return { snapshot: readSnapshot(root), fresh: false };
  try {
    const snapshot = await read(from);
    writeSnapshot(root, snapshot);
    return { snapshot, fresh: true };
  } catch (error) {
    const saved = readSnapshot(root);
    return { snapshot: saved, fresh: false, note: `The old site couldn't be read again (${error.message}).${saved ? ` Compared with the snapshot of ${saved.takenOn}.` : ""}` };
  }
}

/**
 * The parity check of the running build at `base`. Returns null on a site that replaces none, else
 * { problems: [{ kind, page, message }], summary, notes, result }.
 */
export async function runParity(base, { root = process.cwd(), live = false, read = readOldSite, crawled } = {}) {
  const from = movedFrom(root);
  if (!from) return null;
  if (live) forgetLive(root);
  const { snapshot, fresh, note } = await snapshotFor(root, from, live, read);
  const notes = note ? [note] : [];
  if (!snapshot || Object.keys(snapshot.pages).length === 0) return { problems: [{ kind: "snapshot", page: SNAPSHOT_FILE, message: `No snapshot of ${from} yet. Take it while the old site is up: bunx site-kit parity snapshot` }], summary: "no snapshot", notes, result: null };
  const { differences, controls, newPages, redirected } = await compareSite(base, snapshot, crawled);
  const { found, waiting, listed } = splitLater(root, differences);
  const { open, accepted, stale } = applyAccepted(found, readAccepted(root));
  if (live && listed > 0) stale.push('site-kit.config.json still has "later" under "migration": every page is copied before the cutover, so take the list out.');
  const result = resultOf(snapshot, { open, accepted, waiting, controls, newPages, redirected });
  writeResult(root, result);
  const problems = [...open.map((d) => ({ kind: d.kind, page: d.page, message: line(d) })), ...stale.map((message) => ({ kind: "accepted", page: ACCEPTED_FILE, message }))];
  if (fresh && problems.length === 0) noteLive(root);
  return { problems, summary: summaryOf(result), notes, result };
}

export const summaryOf = (r) => `moved from ${r.from} (read ${r.snapshot}): ${r.equal} of ${r.pages} pages equal, ${r.accepted} accepted difference(s), ${r.open} open${r.later ? `, ${r.later} address(es) not copied yet` : ""}${r.redirected.length ? `, ${r.redirected.length} old page(s) are a redirect now: ${r.redirected.slice(0, 5).join(", ")}` : ""}`;

/** The problems by kind, the largest group first, with at most `max` lines of each. */
export function formatParity(problems, max = 10) {
  const groups = Object.entries(Object.groupBy(problems, (p) => p.kind)).sort(([, a], [, b]) => b.length - a.length);
  return groups.map(([kind, list]) => `${kind} (${list.length})\n${list.slice(0, max).map((p) => `  ${p.message}`).join("\n")}${list.length > max ? `\n  and ${list.length - max} more` : ""}`).join("\n\n");
}

// The pass against the live old site, noted inside .git for the commit it was made on: the cutover waits for it.
const noteFile = (root) => {
  const rel = git(root, "rev-parse", "--git-path", "site-kit-parity-live");
  return rel.ok ? path.resolve(root, rel.out) : null;
};
// Notes, evidence and the snapshot that the check itself wrote again don't change what is served.
const SERVED = ["--", ".", ":(exclude,glob)*.md", ":(exclude)verify/evidence", `:(exclude)${SNAPSHOT_FILE}`];
const isServed = (root, commit) => git(root, "diff", "--quiet", commit, ...SERVED).ok && git(root, "ls-files", "--others", "--exclude-standard", ...SERVED).out === "";
function noteLive(root, now = new Date()) {
  const file = noteFile(root);
  if (file && isServed(root, "HEAD")) writeFileSync(file, JSON.stringify({ commit: git(root, "rev-parse", "HEAD").out, at: now.toISOString() }));
}
function forgetLive(root) {
  const file = noteFile(root);
  if (file) writeFileSync(file, "{}");
}

/** Why a cutover can't go on, or null: this commit passed no parity check against the live old site in the last day. */
export function cutoverProblem(root, now = Date.now()) {
  const from = movedFrom(root);
  if (!from) return null;
  const file = noteFile(root);
  const note = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const how = `Run \`bunx site-kit parity <address of the served build> --live\` on this commit: it reads ${from} again and compares every address, schema type and date.`;
  if (!note.commit) return `This deploy replaces ${from}, and no parity check against the live old site has passed here on committed code. ${how}`;
  if (!isServed(root, note.commit)) return `This deploy replaces ${from}, and the site changed after its parity check (on ${note.commit.slice(0, 7)}). ${how}`;
  if (now - Date.parse(note.at) > LIVE_HOURS * 3_600_000) return `This deploy replaces ${from}, and the parity check against it is over ${LIVE_HOURS} hours old. ${how}`;
  return null;
}
