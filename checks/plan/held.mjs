// Which addresses are held: the one function every other part (the build, the audit, the weekly publisher) asks.
// A page is held while its release (2 or later) has no liveOn. It is finished and in the repo, and the public can't
// tell it exists. Pure and free of file access, so a site's client code may import it.
// plan: { pages: [{ path, release, translations?: [path] }], releases: [{ n, liveOn }] }.
// A plan with no releases array holds nothing: a site that hasn't adopted release plans builds as before.
import { addressKey, arr, isDate } from "./util.mjs";

/** The addresses a site's own lock file (see liveFrom in the README) says were live before the plan: every kept path in every language, and the other paths that earned clicks. A plain { "paths": [...] } file works too. */
export function lockAddresses(lock) {
  const langs = arr(lock?.languages);
  const prefixed = (lang, p) => (p === "/" ? `/${lang}/` : `/${lang}${p}`);
  const kept = arr(lock?.keep).map((k) => k.path);
  return [...new Set([...arr(lock?.paths), ...kept, ...kept.flatMap((p) => langs.map((l) => prefixed(l, p))), ...Object.keys(lock?.otherClickedPaths ?? {})])].sort();
}

/** The set of held paths, translations of held pages included. */
export function heldPaths(plan) {
  if (!Array.isArray(plan?.releases)) return new Set();
  const live = new Set(plan.releases.filter((r) => isDate(r.liveOn)).map((r) => r.n));
  const old = new Set(arr(plan.liveAddresses).map(addressKey));
  const held = new Set();
  for (const page of arr(plan.pages)) {
    if (!Number.isInteger(page.release) || page.release < 2 || live.has(page.release)) continue;
    // An address that was live before (liveFrom) is release 1 whatever the plan says: holding it would take a live page down.
    for (const path of [page.path, ...arr(page.translations)]) if (!old.has(addressKey(path))) held.add(path);
  }
  return held;
}

const heldKeys = (plan) => new Set([...heldPaths(plan)].map(addressKey));

/** The held pages' names ({ path, name }), from each plan page's optional `names`: words only that page's topic uses ("Morse code translator"). The leak check looks for them as well as for the address. */
export function heldNames(plan) {
  const held = heldKeys(plan);
  return arr(plan?.pages).filter((p) => held.has(addressKey(p.path))).flatMap((p) => arr(p.names).filter((n) => typeof n === "string" && n.trim()).map((name) => ({ path: p.path, name })));
}

/** { path: liveOn } for every page of a live release after the first, translations included. A page's "published" date is its liveOn, never the day it was built. */
export function releaseDates(plan) {
  const dates = new Map();
  const live = new Map(arr(plan?.releases).filter((r) => isDate(r.liveOn)).map((r) => [r.n, r.liveOn]));
  for (const page of arr(plan?.pages)) {
    if (!Number.isInteger(page.release) || page.release < 2 || !live.has(page.release)) continue;
    for (const path of [page.path, ...arr(page.translations)]) dates.set(path, live.get(page.release));
  }
  return Object.fromEntries([...dates].sort(([a], [b]) => a.localeCompare(b)));
}

/** Files a held page owns ({ path, file }): its plan entry's optional `files` (site paths: share card, images, downloads). */
export function heldFiles(plan) {
  const held = heldKeys(plan);
  return arr(plan?.pages).filter((p) => held.has(addressKey(p.path))).flatMap((p) => arr(p.files).map((file) => ({ path: p.path, file })));
}
