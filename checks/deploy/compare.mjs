// The deploy check's rules, free of file and network access: what a build may add to the live site, and what it may not take away.
import { heldPaths } from "../plan/held.mjs";
import { RELEASE_CAP } from "../plan/macro.mjs";
import { addressKey, arr, isDate } from "../plan/util.mjs";

const CODES = [/\bGTM-[A-Z0-9]{4,12}\b/g, /\bG-[A-Z0-9]{6,12}\b/g, /\bca-pub-\d{10,20}\b/g];
const VERIFY = /<meta[^>]+name=["'](google-site-verification|msvalidate\.01|yandex-verification|p:domain_verify|facebook-domain-verification)["'][^>]*>/gi;

/** The Analytics, ads and verification codes in a page: GTM-…, G-…, ca-pub-… and the content of each verification meta tag. */
export function trackingCodes(text) {
  const source = String(text);
  const tags = [...source.matchAll(VERIFY)].map((m) => /content=["']([^"']+)["']/i.exec(m[0])?.[1]).filter(Boolean);
  return [...new Set([...CODES.flatMap((re) => source.match(re) ?? []), ...tags])];
}

const pathOnly = (value) => (/^https?:\/\//i.test(value) ? new URL(value).pathname : value);
const escaped = (text) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

// "/old/*" and "/blog/:slug" are Cloudflare's splat and placeholder; the address is tried with and without its last slash.
function patternOf(source) {
  const body = escaped(source.replace(/\/+$/, "")).replace(/\*/g, ".*").replace(/:[A-Za-z]\w*/g, "[^/]+");
  return new RegExp(`^${body}/?$`);
}

/**
 * A _redirects file as a question: does a rule send this address somewhere else? A rule from an address to itself
 * (the trailing-slash rules `site-kit redirects` writes: /page to /page/) is not a redirect away, so it doesn't count.
 */
export function redirectTest(text) {
  const exact = new Set();
  const patterns = [];
  for (const line of String(text).split("\n")) {
    const [from, to] = line.trim().split(/\s+/);
    if (!from || from.startsWith("#") || !to) continue;
    const source = pathOnly(from);
    // To itself: the same path apart from the last slash, also as a pattern (/* to /:splat/) or on another host (www to the apex).
    const same = addressKey(source) === addressKey(pathOnly(to).replace(/:splat\b/g, "*"));
    if (same) continue;
    if (/[*:]/.test(source)) patterns.push(patternOf(source));
    else exact.add(addressKey(source));
  }
  return (address) => {
    const key = addressKey(address);
    return exact.has(key) || patterns.some((re) => re.test(key) || re.test(`${key}/`));
  };
}

const keys = (list) => new Set(arr(list).map(addressKey));
const some = (list, max = 30) => (list.length > max ? `${list.slice(0, max).join(", ")} and ${list.length - max} more` : list.join(", "));

/** The launch: nothing is live to compare a batch with, or the plan says release 1 was never recorded as live. */
export function isLaunch(liveSitemap, plan, recorded = false) {
  if (recorded) return false;
  if (liveSitemap === null) return true;
  return Array.isArray(plan?.releases) && !plan.releases.some((r) => r.n === 1 && isDate(r.liveOn));
}

// A site its plan calls live (release 1 has a liveOn) that answers with no sitemap isn't launching: there is nothing to compare the build with.
export function noSitemapProblems(live, plan, recorded = false) {
  const planned = arr(plan?.releases).some((r) => r.n === 1 && isDate(r.liveOn));
  if (live !== null || (!planned && !recorded)) return [];
  return [`${planned ? "The release plan says this site is live (release 1 has a liveOn)" : "A deploy of this site was recorded (the live tag is on origin)"}, and the live site answers with no sitemap (/sitemap.xml, /sitemap-index.xml, /sitemap_index.xml, or one named in robots.txt), so the build can't be compared with what is live. Put the sitemap back first.`];
}

function capProblems(added, launch) {
  if (launch || added.length <= RELEASE_CAP) return [];
  return [`The build adds ${added.length} addresses the live site doesn't have (${some(added)}). A deploy adds at most ${RELEASE_CAP}: only the launch may add more. Publish them in batches (each with its release in the plan), or pull if this folder is behind.`];
}

// Only for a site that has adopted held pages: there, a page is public in the build only once its release has a liveOn.
function planProblems(added, plan) {
  if (!Array.isArray(plan?.releases)) return [];
  const held = keys([...heldPaths(plan)]);
  const releaseOf = new Map(arr(plan.pages).flatMap((p) => [p.path, ...arr(p.translations)].map((a) => [addressKey(a), p.release])));
  return added.flatMap((address) => {
    const key = addressKey(address);
    if (held.has(key)) return [`${address} is new in the build, but its release ${releaseOf.get(key)} has no liveOn: a held page got out. Run \`bunx site-kit held\` and build again; it goes live when its release does.`];
    if (!releaseOf.has(key)) return [`${address} is new in the build and isn't in the release plan. Add it to the plan with its release first.`];
    return [];
  });
}

function goneProblems({ live, lock, isBuilt, redirected }) {
  const missing = (key) => !isBuilt(key) && !redirected(key);
  const dropped = [...live].filter(([key]) => missing(key)).map(([, address]) => address);
  const locked = [...lock].filter(([key]) => !live.has(key) && missing(key)).map(([, address]) => address);
  const one = (list) => (list.length === 1 ? `${list[0]} is` : `${list.length} addresses are`);
  const names = (list) => (list.length === 1 ? "" : ` (${some(list)})`);
  return [
    ...(dropped.length ? [`${one(dropped)} in the live sitemap and missing from the build, with no redirect${names(dropped)}: this deploy would turn ${dropped.length === 1 ? "it into a 404" : "them into 404s"}. If a page was removed on purpose, redirect it in _redirects (a 301 to the page that replaces it); if this folder is behind, pull and build again.`] : []),
    ...(locked.length ? [`${one(locked)} in the plan's liveFrom list (live before the move) and neither built nor redirected${names(locked)}. Build each one, or redirect it in _redirects.`] : []),
  ];
}

// One entry per address (addressKey), keeping the address as the site writes it for the messages.
const byKey = (list) => new Map(arr(list).map((address) => [addressKey(address), address]));

/**
 * What stands between a build and its deploy, one line per problem, and the addresses the build adds.
 * live: the live sitemap's paths, or null when the live site has no sitemap. built: the build's sitemap paths.
 * isBuilt(key): the build serves the address. Left out, that is "its sitemap lists it"; the command asks the built files instead.
 * redirected(key): _redirects sends it elsewhere. plan: the release plan or null. adopted: the site has adopted held pages.
 */
export function deployProblems({ live, built, isBuilt, redirected = () => false, plan = null, adopted = false, recorded = false }) {
  const [liveMap, lockMap, builtMap] = [byKey(live), byKey(plan?.liveAddresses), byKey(built)];
  const added = [...builtMap].filter(([key]) => !liveMap.has(key) && !lockMap.has(key)).map(([, address]) => address).sort();
  return {
    added,
    problems: [
      ...capProblems(added, isLaunch(live, plan, recorded)),
      ...(adopted ? planProblems(added, plan) : []),
      ...goneProblems({ live: liveMap, lock: lockMap, isBuilt: isBuilt ?? ((key) => builtMap.has(key)), redirected }),
    ],
  };
}
