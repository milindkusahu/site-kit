// The macro layer of the plan: source context, core and outer sections, attribute coverage (EAV),
// query templates and release batches. Every rule here is about optional fields: a silo without
// "version": 2 is only checked on the fields it has, so plans written before 1.42.0 pass unchanged.
import { arr, isDate, isUrl, words } from "./util.mjs";

export const TEMPLATE_CAP = 6;
export const RELEASE_CAP = 6;
const SECTIONS = new Set(["core", "outer"]);
const TRUST_TYPES = new Set(["about", "contact", "author", "legal", "changelog", "utility"]);
const CONTENT_TYPES = new Set(["home", "tool", "howto", "comparison", "explainer", "hub"]);
const SILO = "docs/silo.json";

const isV2 = (silo) => silo?.version === 2;
const sectionOf = (page) => page.section ?? (TRUST_TYPES.has(page.type) ? "outer" : undefined);

function checkSourceContext(ctx, silo) {
  const sc = silo.sourceContext;
  if (!sc) return isV2(silo) ? ctx.fail("silo", SILO, "Version 2 needs sourceContext: purpose, earns, centralEntity, centralIntent and attributes.") : undefined;
  for (const key of ["purpose", "earns", "centralEntity", "centralIntent"]) {
    const min = key === "centralEntity" ? 1 : 4;
    if (words(sc[key]) < min) ctx.fail("silo", SILO, `sourceContext.${key}: ${min === 1 ? "name the one entity every page relates to" : "4+ words"}.`);
  }
  const attributes = arr(sc.attributes);
  if (attributes.length < 3) ctx.fail("silo", SILO, `sourceContext.attributes: ${attributes.length}, at least 3 attributes of ${sc.centralEntity ?? "the central entity"}.`);
  for (const a of attributes) if (!a.name || !SECTIONS.has(a.section)) ctx.fail("silo", SILO, `Attribute "${a.name ?? "(no name)"}": needs a name and section core or outer.`);
  if (attributes.length > 0 && !attributes.some((a) => a.section === "core")) ctx.fail("silo", SILO, "sourceContext.attributes: at least one core attribute (where traffic and money come from).");
  return undefined;
}

function checkPageSection(ctx, silo, page, attributes) {
  const section = sectionOf(page);
  if (page.section !== undefined && !SECTIONS.has(page.section)) ctx.fail("silo", SILO, `Page ${page.path}: section must be core or outer.`);
  else if (isV2(silo) && !section) ctx.fail("silo", SILO, `Page ${page.path}: section core or outer is required in version 2.`);
  if (page.type === "home" && page.section === "outer") ctx.fail("silo", SILO, "The homepage is a core page.");
  if (page.attribute !== undefined && attributes && !attributes.has(page.attribute)) ctx.fail("silo", SILO, `Page ${page.path}: attribute "${page.attribute}" isn't in sourceContext.attributes.`);
}

function checkPageRelease(ctx, silo, page) {
  if (page.release === undefined) return isV2(silo) ? ctx.fail("silo", SILO, `Page ${page.path}: release (1, 2, ...) is required in version 2.`) : undefined;
  if (!Number.isInteger(page.release) || page.release < 1) return ctx.fail("silo", SILO, `Page ${page.path}: release must be a whole number from 1.`);
  if (TRUST_TYPES.has(page.type) && page.release !== 1) ctx.fail("silo", SILO, `Page ${page.path}: trust pages ship in release 1.`);
  return undefined;
}

// Template variants extend a core tool that ships in release 1, so they may follow outer pages.
function checkCoreFirst(ctx, pages) {
  const content = pages.filter((p) => CONTENT_TYPES.has(p.type) && Number.isInteger(p.release));
  const core = content.filter((p) => sectionOf(p) === "core" && !p.template);
  const outer = content.filter((p) => sectionOf(p) === "outer");
  if (core.length === 0 || outer.length === 0) return;
  const lastCore = core.reduce((a, b) => (b.release > a.release ? b : a));
  const firstOuter = outer.reduce((a, b) => (b.release < a.release ? b : a));
  if (lastCore.release > firstOuter.release) ctx.fail("silo", SILO, `Core pages ship first: ${lastCore.path} (core) is in release ${lastCore.release}, after ${firstOuter.path} (outer) in release ${firstOuter.release}.`);
}

// Release 1 is the launch, with no cap. Each later release is a small batch, so the index gate can tell which pages hold it back.
/** A page of a later release carries `names` (words only its topic uses): the leak check looks for them. A translation entry is exempt. */
export function checkNames(ctx, pages, file = SILO) {
  for (const p of pages) {
    if (!Number.isInteger(p.release) || p.release < 2 || p.translationOf !== undefined) continue;
    if (arr(p.names).filter((n) => typeof n === "string" && n.trim()).length === 0) ctx.fail("silo", file, `Page ${p.path} (release ${p.release}): names is required, one or more phrases only this page's topic uses ("Morse code translator"), so the leak check can find them before the page is live.`);
  }
}

/** The home page is live from the first day: it can't wait for a later release. */
export function checkHomeFirst(ctx, pages, file = SILO) {
  for (const p of pages) if (p.path === "/" && Number.isInteger(p.release) && p.release > 1) ctx.fail("silo", file, `The home page / is release 1, not ${p.release}: nothing can be live without it.`);
}

export function checkReleaseSize(ctx, pages, file = SILO) {
  const counts = new Map();
  for (const p of pages) if (Number.isInteger(p.release) && p.release > 1) counts.set(p.release, (counts.get(p.release) ?? 0) + 1 + arr(p.translations).length);
  for (const [n, count] of [...counts].sort((a, b) => a[0] - b[0])) {
    if (count > RELEASE_CAP) ctx.fail("silo", file, `Release ${n} has ${count} pages. A later release ships up to ${RELEASE_CAP} outer pages or template variants: move the rest to the next release.`);
  }
}

// A page's parent (hub) is live before it or in the same batch, never in a later one.
export function checkParentOrder(ctx, pages, file = SILO) {
  const releaseOf = new Map(pages.filter((p) => Number.isInteger(p.release)).map((p) => [p.path, p.release]));
  for (const p of pages) {
    const parent = releaseOf.get(p.parent);
    if (Number.isInteger(p.release) && parent > p.release) ctx.fail("silo", file, `Page ${p.path} is in release ${p.release}, but its parent ${p.parent} is in release ${parent}. A page's parent is live before it or in the same release.`);
  }
}

// A translation entry (translationOf: the page it translates) goes live in a later batch than its original, once that is indexed.
export function checkTranslationOrder(ctx, pages, file = SILO) {
  const releaseOf = new Map(pages.filter((p) => Number.isInteger(p.release)).map((p) => [p.path, p.release]));
  for (const p of pages.filter((x) => x.translationOf !== undefined)) {
    const original = releaseOf.get(p.translationOf);
    if (original === undefined) ctx.fail("silo", file, `Page ${p.path}: translationOf ${p.translationOf} isn't in the plan.`);
    else if (!(p.release > original)) ctx.fail("silo", file, `Page ${p.path} is a translation in release ${p.release}, with its original ${p.translationOf} in release ${original}. A translation goes live in a later release than its original.`);
  }
}

export function checkReleases(ctx, silo, file = SILO) {
  if (silo.releaseEvery !== undefined && (!Number.isInteger(silo.releaseEvery) || silo.releaseEvery < 1)) ctx.fail("silo", file, "releaseEvery: whole days between releases (7 if left out).");
  for (const r of arr(silo.releases)) if (!Number.isInteger(r.n) || !isDate(r.liveOn)) ctx.fail("silo", file, "Each releases entry needs n (the release number) and liveOn (YYYY-MM-DD).");
  if (!ctx.adopted && file === SILO) return;
  const late = releaseOrderProblem(silo);
  if (late) ctx.fail("silo", file, late);
  // A liveOn is a day that has begun somewhere: the latest time zone (UTC+14) decides, so a date that is today in India never fails.
  if (ctx.simulated) return;
  const today = new Date((ctx.now ?? Date.now()) + 14 * 3_600_000).toISOString().slice(0, 10);
  for (const r of arr(silo.releases)) if (isDate(r.liveOn) && r.liveOn > today) ctx.fail("silo", file, `Release ${r.n}: liveOn ${r.liveOn} is in the future. Set it on the day the release goes live (the publisher does).`);
}

function checkVariant(ctx, t, v, pages) {
  if (!v.page) return words(v.reason) < 3 ? ctx.fail("silo", SILO, `Template ${t.id} variant "${v.keyword}": no page needs a reason.`) : undefined;
  if (!(v.volume > 0) && !isUrl(v.competitor)) ctx.fail("silo", SILO, `Template ${t.id} variant "${v.keyword}": a page needs search volume or a competitor page (competitor URL).`);
  const page = pages.get(v.page);
  if (!page) return ctx.fail("silo", SILO, `Template ${t.id} variant "${v.keyword}": page ${v.page} isn't in pages.`);
  if (page.template !== t.id || page.primaryQuery !== v.keyword) ctx.fail("silo", SILO, `Page ${v.page}: set template "${t.id}" and primaryQuery "${v.keyword}" to match its variant.`);
  return undefined;
}

function checkTemplate(ctx, t, pages) {
  if ((String(t.pattern ?? "").match(/\{[^}]+\}/g) ?? []).length !== 1) ctx.fail("silo", SILO, `Template ${t.id}: pattern needs exactly one {slot}, like "compress png to {N}kb".`);
  const variants = arr(t.variants);
  for (const v of variants) checkVariant(ctx, t, v, pages);
  const count = variants.filter((v) => v.page).length;
  const approved = t.approved && isDate(t.approved.on) && Number.isInteger(t.approved.max) ? t.approved.max : TEMPLATE_CAP;
  if (count > Math.max(approved, TEMPLATE_CAP)) ctx.fail("silo", SILO, `Template ${t.id} makes ${count} pages. More than ${TEMPLATE_CAP} needs Milind's OK in approved: { "max": ${count}, "on": "YYYY-MM-DD", "by": "Milind" }.`);
}

export function checkMacroSilo(ctx, silo) {
  if (!silo) return;
  checkSourceContext(ctx, silo);
  const scAttributes = silo.sourceContext ? new Set(arr(silo.sourceContext.attributes).map((a) => a.name)) : null;
  const pages = arr(silo.pages);
  for (const page of pages) {
    checkPageSection(ctx, silo, page, scAttributes);
    checkPageRelease(ctx, silo, page);
  }
  checkCoreFirst(ctx, pages);
  if (ctx.adopted) {
    checkParentOrder(ctx, pages);
    checkTranslationOrder(ctx, pages);
    checkNames(ctx, pages);
    checkHomeFirst(ctx, pages);
  }
  if (isV2(silo)) checkReleaseSize(ctx, pages.filter((p) => CONTENT_TYPES.has(p.type)));
  checkReleases(ctx, silo);
  const byPath = new Map(pages.map((p) => [p.path, p]));
  for (const t of arr(silo.templates)) checkTemplate(ctx, t, byPath);
  for (const p of pages) if (p.template && !arr(silo.templates).some((t) => t.id === p.template)) ctx.fail("silo", SILO, `Page ${p.path}: template "${p.template}" isn't in templates.`);
}

function checkAttributes(ctx, rel, b, page, v2) {
  const attributes = arr(b.attributes);
  for (const a of attributes) {
    if (!a.name || !a.value) ctx.fail("briefs", rel, `Attribute "${a.name ?? "(no name)"}": name and a real value are required.`);
    const sourced = isUrl(a.source) || (typeof a.source === "string" && a.source.length > 0 && ctx.exists(a.source.split("#")[0]));
    if (!sourced) ctx.fail("briefs", rel, `Attribute "${a.name}": source must be a URL or a file in this repo (our tool's code, docs/SPEC.md). Never a value from memory.`);
  }
  if (!v2 || !CONTENT_TYPES.has(b.type)) return;
  const min = sectionOf(page) === "core" ? 3 : 1;
  if (attributes.length < min) ctx.fail("briefs", rel, `${attributes.length} attributes, at least ${min} for a ${sectionOf(page) ?? ""} page (name, value, source).`);
}

function checkOuterLinksToCore(ctx, rel, b, page, pages) {
  if (sectionOf(page) !== "outer" || !CONTENT_TYPES.has(b.type)) return;
  const toCore = arr(b.internalLinks).some((l) => sectionOf(pages.get(l.to) ?? {}) === "core");
  if (!toCore) ctx.fail("briefs", rel, "An outer page links to at least one core page (internalLinks), so its value flows to the pages that earn.");
}

function checkVariantData(ctx, rel, b, page) {
  const d = b.variantData;
  if (!d) return ctx.fail("briefs", rel, `Variant page of template ${page.template}: variantData (value, results, notes) with its own measured results is required.`);
  if (!d.value || !d.results || words(d.notes) < 12) ctx.fail("briefs", rel, "variantData: value, results (the test file or URL) and notes of 12+ words on what is true at this value only.");
  return undefined;
}

function checkSiblings(ctx, variants) {
  const qs = (b) => new Set(arr(b.questions).map((q) => String(q.q ?? "").toLowerCase().trim()));
  for (let i = 0; i < variants.length; i += 1) {
    for (let j = i + 1; j < variants.length; j += 1) {
      const [a, b] = [variants[i], variants[j]];
      for (const key of ["results", "chart"]) if (a.b.variantData?.[key] && a.b.variantData[key] === b.b.variantData?.[key]) ctx.fail("briefs", a.rel, `variantData.${key} is the same as ${b.b.path}. Each variant shows its own results.`);
      const [qa, qb] = [qs(a.b), qs(b.b)];
      const shared = [...qa].filter((q) => qb.has(q)).length;
      if (shared > Math.min(qa.size, qb.size) / 2) ctx.fail("briefs", a.rel, `${shared} questions are the same as ${b.b.path}. Each variant needs its own FAQ.`);
    }
  }
}

export function checkMacroBriefs(ctx, silo, briefs) {
  if (!silo) return;
  const pages = new Map(arr(silo.pages).map((p) => [p.path, p]));
  const byTemplate = new Map();
  for (const { rel, b } of briefs) {
    const page = pages.get(b.path);
    if (!page) continue;
    checkAttributes(ctx, rel, b, page, isV2(silo));
    if (isV2(silo)) checkOuterLinksToCore(ctx, rel, b, page, pages);
    if (!page.template) continue;
    checkVariantData(ctx, rel, b, page);
    byTemplate.set(page.template, [...(byTemplate.get(page.template) ?? []), { rel, b }]);
  }
  for (const variants of byTemplate.values()) checkSiblings(ctx, variants);
}

// Releases go live in order, releaseEvery days apart (7 by default). Returns a message for the first liveOn that
// is too early, or null. A release that is live needs the one before it live too. (This moved here from the audit:
// the audit now asks heldPaths, and the weekly publisher is what sets liveOn.)
export function releaseOrderProblem(silo) {
  const every = Number.isInteger(silo?.releaseEvery) ? silo.releaseEvery : 7;
  const releases = arr(silo?.releases).filter((r) => Number.isInteger(r.n) && isDate(r.liveOn));
  for (const r of releases.filter((x) => x.n > 1).sort((a, b) => a.n - b.n)) {
    const previous = releases.find((x) => x.n === r.n - 1);
    if (!previous) return `Release ${r.n} is live but release ${r.n - 1} isn't (no liveOn for it).`;
    const due = new Date(`${previous.liveOn}T00:00:00Z`);
    due.setUTCDate(due.getUTCDate() + every);
    if (new Date(`${r.liveOn}T00:00:00Z`) < due) return `Release ${r.n} can't be live before ${due.toISOString().slice(0, 10)} (${every} days after release ${r.n - 1} went live on ${previous.liveOn}).`;
  }
  return null;
}

// Until a site has src/lib/seo/held.json, the audit keeps the rule it always had: a page of release n > 1 may be built only once
// release n-1 has been live for releaseEvery days (7 by default). Returns a message, or null when the page may be built.
export function releaseTooEarly(silo, path, today = new Date()) {
  const page = arr(silo?.pages).find((p) => p.path === path);
  if (!page || !Number.isInteger(page.release) || page.release < 2 || !Array.isArray(silo.releases)) return null;
  const every = Number.isInteger(silo.releaseEvery) ? silo.releaseEvery : 7;
  const previous = silo.releases.find((r) => r.n === page.release - 1);
  if (!previous || !isDate(previous.liveOn)) return `Release ${page.release} page, but release ${page.release - 1} isn't live yet (no liveOn in docs/silo.json releases).`;
  const due = new Date(`${previous.liveOn}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + every);
  if (today < due) return `Release ${page.release} page, due ${due.toISOString().slice(0, 10)} (${every} days after release ${page.release - 1} went live on ${previous.liveOn}).`;
  return null;
}
