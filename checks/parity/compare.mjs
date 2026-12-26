// What a moved page lost or changed. Each difference is { kind, page, was, now }; what the new page adds is no difference.
import { isDate, words } from "../plan/util.mjs";
import { FIELDS } from "./extract.mjs";

export const ACCEPTED_FILE = "docs/parity-accepted.json";
const WORDS_KEPT = 0.9;
/** A difference in one of these is accepted only in Milind's own words, never by a judge. */
export const HIS_WORDS_ONLY = /^(?:address|schema|canonical|robots|date|lastmod)\b/;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (value) => (Array.isArray(value) ? value.join(" | ") : String(value ?? "nothing"));

/** Two dates are one when they name the same moment. A day without its time isn't the moment the old site gave. */
export function sameMoment(a, b) {
  if (!a || !b) return a === b;
  const hasTime = (d) => /T\d/.test(d);
  return hasTime(a) === hasTime(b) && Date.parse(a) === Date.parse(b);
}

/** These repeat the page's own dates, which are compared as date/published and date/modified. */
const PAGE_NODES = /^(?:WebPage|FAQPage|CollectionPage|AboutPage|ContactPage|ProfilePage)$/;
/** A snapshot is read once, so it can hold fields a later release no longer compares. */
const compared = (type, field) => field === "questions" || (FIELDS.includes(field) && !PAGE_NODES.test(type));

function schemaDifferences(was, now) {
  return Object.entries(was).flatMap(([type, fields]) => {
    if (!now[type]) return [{ kind: `schema/${type}`, was: type, now: null }];
    return Object.entries(fields).filter(([field]) => compared(type, field)).flatMap(([field, values]) => {
      const mine = now[type][field] ?? [];
      const isDateField = /^(?:date|upload)/.test(field);
      const lost = values.filter((v) => !mine.some((m) => m === v || (isDateField && sameMoment(v, m))));
      return lost.length ? [{ kind: `schema-field/${type}.${field}`, was: lost, now: mine }] : [];
    });
  });
}

/** The host may be a new one; on the same host a canonical keeps its protocol and its www. */
const bareName = (origin) => new URL(origin).host.replace(/^www\./, "");
const movedOrigin = (was, now) => Boolean(was && now) && was !== now && bareName(was) === bareName(now);

/** The name as written when it holds a bare percent sign ("100%-off.png"). */
function decoded(file) {
  try {
    return decodeURIComponent(file);
  } catch {
    return file;
  }
}

/** A picture by its name: a build may store it elsewhere, in another format and size, with a hash. */
function pictureName(at) {
  const file = at.split("?")[0].split("/").pop();
  return decoded(file).toLowerCase().replace(/\.\w+$/, "").replace(/(?:-\d+x\d+|-scaled)$/, "");
}
/** What a build adds to a file's name: a width, a size, a hash. "step-2" is another picture than "step". */
const BUILD_SUFFIX = /^(?:\..+|-(?:\d{2,4}w?|\d+x\d+|[\w-]{6,})(?:[.-].*)?)$/;

function lostImages(was, now) {
  const names = now.map(pictureName);
  const rest = names.filter((name) => !was.some((at) => pictureName(at) === name));
  const isThere = (name) => names.includes(name) || rest.some((other) => other.startsWith(name) && BUILD_SUFFIX.test(other.slice(name.length)));
  return was.filter((at) => !isThere(pictureName(at)));
}

const lostLanguages = (was, now) => Object.entries(was).filter(([lang, href]) => now[lang] !== href).map(([lang, href]) => `${lang} ${href}`);

/** Every difference between a page of the old site and the same address of the build. */
export function pageDifferences(was, now) {
  const text = ["title", "description", "h1"].filter((k) => was[k]?.length && !same(was[k], now[k])).map((kind) => ({ kind, was: was[kind], now: now[kind] }));
  const languages = lostLanguages(was.hreflang, now.hreflang);
  const images = lostImages(was.images, now.images);
  return [
    ...text,
    was.canonical && was.canonical !== now.canonical && { kind: "canonical", was: was.canonical, now: now.canonical },
    was.canonical === now.canonical && movedOrigin(was.canonicalOrigin, now.canonicalOrigin) && { kind: "canonical", was: was.canonicalOrigin, now: now.canonicalOrigin },
    was.robots !== now.robots && { kind: "robots", was: was.robots || "index", now: now.robots || "index" },
    languages.length > 0 && { kind: "hreflang", was: languages, now: "missing or another address" },
    ...["published", "modified"].filter((k) => was[k] && !sameMoment(was[k], now[k])).map((k) => ({ kind: `date/${k}`, was: was[k], now: now[k] })),
    was.lastmod && !sameMoment(was.lastmod, now.lastmod) && { kind: "lastmod", was: was.lastmod, now: now.lastmod },
    ...schemaDifferences(was.schema, now.schema),
    images.length > 0 && { kind: "images", was: images, now: "not on the page" },
    now.words < was.words * WORDS_KEPT && { kind: "words", was: `${was.words} words`, now: `${now.words} words` },
  ].filter(Boolean);
}

/** Controls the new page has more of than the old one: { select: 2 }. They are no difference, and they are said. */
export const addedControls = (was, now) => Object.fromEntries(Object.entries(now.controls).map(([tag, n]) => [tag, n - (was.controls[tag] ?? 0)]).filter(([, n]) => n > 0));

/** An address with * for any part of it: "/es/*". */
export const pattern = (text) => new RegExp(`^${text.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);

function entryProblem(entry) {
  if (!entry.kind || !Array.isArray(entry.pages) || entry.pages.length === 0) return "needs a kind and the pages it covers";
  if (!isDate(entry.date)) return "needs the date it was decided (YYYY-MM-DD)";
  if (words(entry.why) < 3) return "needs why, in a few words";
  if (HIS_WORDS_ONLY.test(entry.kind)) return words(entry.milind) >= 3 ? null : "needs Milind's own words in \"milind\": a judge can't accept this kind";
  return words(entry.milind) >= 3 || entry.decision ? null : 'needs "decision" (the judge\'s id) or "milind" (his words)';
}

/** Splits the differences by docs/parity-accepted.json: { open, accepted, stale }. `stale`: entries that are wrong or
 * cover a page that no longer differs, one line each, so the list can't rot. */
export function applyAccepted(differences, entries) {
  const stale = [];
  const taken = new Set();
  for (const entry of entries) {
    const problem = entryProblem(entry);
    if (problem) {
      stale.push(`The entry for ${entry.kind ?? "?"} (${(entry.pages ?? []).slice(0, 2).join(", ")}) ${problem}.`);
      continue;
    }
    for (const page of entry.pages) {
      const matches = pattern(page);
      const hits = differences.filter((d) => d.kind === entry.kind && matches.test(d.page));
      if (hits.length === 0) stale.push(`The entry for ${entry.kind} covers ${page}, which has no such difference any more. Take it out.`);
      for (const hit of hits) taken.add(hit);
    }
  }
  return { open: differences.filter((d) => !taken.has(d)), accepted: [...taken], stale };
}

export const line = ({ kind, page, was, now }) => `${page}  ${kind}: was ${show(was).slice(0, 160)}, now ${show(now).slice(0, 160)}`;
