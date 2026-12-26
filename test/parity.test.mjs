import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";
import { addedControls, applyAccepted, pageDifferences } from "../checks/parity/compare.mjs";
import { factsOf } from "../checks/parity/extract.mjs";
import { cutoverProblem, runParity } from "../checks/parity/index.mjs";
import { isPublic, readOldSite, writeSnapshot } from "../checks/parity/snapshot.mjs";
import { runPlanChecks } from "../checks/plan/index.mjs";
import { closeServers, GIT_ENV, git, live, site, write } from "./deploy-fixtures.mjs";

// 2026-12-26, gcamapk.io: WordPress moved to Astro. On the day of the cutover 39 pages had lost their Article schema, 40 their
// published date, sitemap dates had no time and the author page had become indexable. No check had looked at the old site.
Object.assign(process.env, GIT_ENV);
afterAll(closeServers);

const PUBLISHED = "2023-07-15T12:57:35+00:00";
const MODIFIED = "2026-12-14T21:04:01+00:00";
const article = (extra = {}) => ({ "@type": "Article", headline: "Guide", datePublished: PUBLISHED, dateModified: MODIFIED, author: { "@id": "#abel" }, ...extra });
const PERSON = { "@type": "Person", "@id": "#abel", name: "Abel" };

function html(origin, at, { title = `Page ${at}`, robots = "index, follow", ld = [article(), PERSON], extra = "", words = 50, main = "", published = PUBLISHED } = {}) {
  return `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="About ${at}"><meta name="robots" content="${robots}">
  <link rel="canonical" href="${origin}${at}">${published ? `<meta property="article:published_time" content="${published}">` : ""}<meta property="article:modified_time" content="${MODIFIED}">
  <link rel="alternate" type="application/rss+xml" href="${origin}/feed/">${extra}<script type="application/ld+json">${JSON.stringify({ "@graph": ld })}</script></head>
  <body><main><h1>Guide</h1><p>${"word ".repeat(words)}</p><img src="/uploads/a.png">${main}</main></body></html>`;
}
const sitemap = (origin, paths, lastmod = MODIFIED) => `<?xml version="1.0"?><urlset>${paths.map((p) => `<url><loc>${origin}${p}</loc><lastmod>${lastmod}</lastmod></url>`).join("")}</urlset>`;
const feed = (n) => `<?xml version="1.0"?><rss>${"<item><title>x</title></item>".repeat(n)}</rss>`;
const PNG = { body: "png", type: "image/png" };
const hreflang = (origin) => `<link rel="alternate" hreflang="en" href="${origin}/guide/"><link rel="alternate" hreflang="es" href="${origin}/es/guide/">`;

/** An old site: a home page, a guide and its translation (named by hreflang only), an old address that redirects. */
async function oldSite(change = () => ({})) {
  const routes = {};
  const origin = await live(routes);
  Object.assign(routes, {
    "/": html(origin, "/"),
    "/guide/": html(origin, "/guide/", { extra: hreflang(origin) }),
    "/es/guide/": html(origin, "/es/guide/", { extra: hreflang(origin) }),
    "/old/": { status: 301, location: "/guide/" },
    "/sitemap_index.xml": `<?xml version="1.0"?><sitemapindex><sitemap><loc>${origin}/page-sitemap.xml</loc></sitemap></sitemapindex>`,
    "/page-sitemap.xml": sitemap(origin, ["/", "/guide/"]),
    "/wp-json/wp/v2/posts?per_page=100&page=1&_fields=link,status,content.protected": { type: "application/json", body: JSON.stringify([{ status: "publish", link: `${origin}/old/` }, { status: "draft", link: `${origin}/secret-draft/` }, { status: "publish", link: `${origin}/?page_id=7&preview=true` }]) },
    "/secret-draft/": html(origin, "/secret-draft/"),
    "/feed/": feed(10),
    "/uploads/a.png": PNG,
  }, change(origin));
  return { origin, routes };
}

/** The build that replaces it, on its own port, with the addresses it was built for. */
async function newSite(origin, change = () => ({})) {
  const routes = {};
  const base = await live(routes);
  Object.assign(routes, {
    "/": html(origin, "/"),
    "/guide/": html(origin, "/guide/", { extra: hreflang(origin) }),
    "/es/guide/": html(origin, "/es/guide/", { extra: hreflang(origin) }),
    "/old/": { status: 301, location: "/guide/" },
    "/sitemap.xml": sitemap(origin, ["/", "/guide/", "/es/guide/"]),
    "/sitemap_index.xml": { status: 301, location: "/sitemap.xml" },
    "/page-sitemap.xml": { status: 301, location: "/sitemap.xml" },
    "/feed/": feed(10),
    "/uploads/a.png": PNG,
  }, change(origin));
  return base;
}

async function moved({ old, now, accepted } = {}) {
  const { origin, routes } = await oldSite(old);
  const { dir } = site({ "site-kit.config.json": { migration: { from: origin } }, ...(accepted ? { "docs/parity-accepted.json": { accepted } } : {}) });
  const snapshot = await readOldSite(origin, { retryMs: 1 });
  writeSnapshot(dir, snapshot);
  const base = await newSite(origin, now);
  return { dir, origin, routes, snapshot, base, run: (options) => runParity(base, { root: dir, ...options }) };
}
const kinds = (r) => r.problems.map((p) => `${p.kind} ${p.page}`);

describe("the snapshot of the old site", () => {
  let snapshot;
  beforeAll(async () => ({ snapshot } = await moved()));

  it("holds the sitemap's pages, the translations only hreflang names, and the old redirects", () => {
    expect(Object.keys(snapshot.pages)).toEqual(["/", "/es/guide/", "/guide/"]);
    expect(snapshot.others["/old/"]).toBe("/guide/");
    expect(snapshot.feed).toEqual({ path: "/feed/", items: 10 });
    expect(snapshot.pages["/guide/"].lastmod).toBe(MODIFIED);
  });

  it("never holds a draft or a preview address, though a public list names it", () => {
    expect(JSON.stringify(snapshot)).not.toMatch(/secret-draft|preview/);
    expect(isPublic({ status: "publish", link: "https://a.b/x/", content: { protected: true } })).toBe(false);
  });

  it("is refused when the address already answers with the new site, or a page can't be read", async () => {
    const after = await oldSite((o) => ({ "/": html(o, "/").replace("<main>", '<main data-page-type="home">') }));
    await expect(readOldSite(after.origin, { retryMs: 1 })).rejects.toThrow(/answers with the new site/);
    const broken = await oldSite(() => ({ "/es/guide/": { status: 503 } }));
    await expect(readOldSite(broken.origin, { retryMs: 1 })).rejects.toThrow(/1 address\(es\) of the old site couldn't be read/);
  });
});

describe("a moved site against its snapshot", () => {
  it("passes when nothing was lost, and says so for the next session", async () => {
    const m = await moved();
    const r = await m.run();
    expect(r.problems).toEqual([]);
    expect(JSON.parse(readFileSync(path.join(m.dir, "verify/evidence/parity.json"), "utf8"))).toMatchObject({ pages: 3, equal: 3, open: 0 });
  });

  it("fails each loss of 2026-12-26 by name", async () => {
    const m = await moved({
      old: (o) => ({ "/": html(o, "/", { robots: "noindex, follow" }) }),
      now: (o) => ({
        "/guide/": html(o, "/guide/", { ld: [PERSON], published: null, extra: hreflang(o), words: 10, title: "Other" }),
        "/sitemap.xml": sitemap(o, ["/", "/guide/", "/es/guide/"], "2026-12-14"),
        "/feed/": feed(4),
        "/uploads/a.png": { status: 404 },
        "/es/guide/": { status: 404 },
      }),
    });
    expect(kinds(await m.run())).toEqual(expect.arrayContaining(["schema/Article /guide/", "date/published /guide/", "robots /", "lastmod /guide/", "words /guide/", "title /guide/", "feed /feed/", "image /uploads/a.png", "address /es/guide/"]));
  });

  it("lets an address wait only while the move is listed as not there yet, and never at the cutover", async () => {
    const gone = { status: 404 };
    const m = await moved({ now: (o) => ({ "/es/guide/": gone, "/feed/": gone, "/guide/": html(o, "/guide/", { extra: hreflang(o), title: "Other" }) }) });
    const later = (list) => write(m.dir, { "site-kit.config.json": { migration: { from: m.origin, later: list } } });
    later(["/es/*"]);
    expect(kinds(await m.run())).toEqual(["feed /feed/", "title /guide/"]);
    later(["/*"]);
    const { problems, result } = await m.run();
    expect(problems.map((p) => p.kind)).toEqual(["title"]);
    expect(result).toMatchObject({ later: 2, equal: 1, open: 1 });
    expect((await m.run({ live: true })).problems.map((p) => p.message).join()).toMatch(/every page is copied before the cutover/);
  });

  it("names the pages the old site hadn't", async () => {
    const m = await moved({ now: (o) => ({ "/finder/": html(o, "/finder/"), "/sitemap.xml": sitemap(o, ["/", "/guide/", "/es/guide/", "/finder/"]) }) });
    expect((await m.run()).result.newPages).toEqual(["/finder/"]);
  });

  // One move per test: five in one took over 5 s on a busy machine.
  const translationAnswers = async (route) => (await moved({ now: () => ({ "/es/guide/": route, "/hop/": { status: 301, location: "/guide/" } }) })).run();
  it.each([
    ["takes one permanent redirect to a page", { status: 301, location: "/guide/" }, []],
    ["refuses a chain", { status: 301, location: "/hop/" }, ["address /es/guide/"]],
    ["refuses a trip to the home page", { status: 301, location: "/" }, ["address /es/guide/"]],
    ["refuses a 302", { status: 302, location: "/guide/" }, ["address /es/guide/"]],
  ])("an old page that redirects: %s", async (_name, route, expected) => {
    expect(kinds(await translationAnswers(route)).filter((k) => k.startsWith("address"))).toEqual(expected);
  });

  it("names the old pages that are a redirect now", async () => {
    const { result, summary } = await (await moved({ now: () => ({ "/es/guide/": { status: 301, location: "/guide/" } }) })).run();
    expect(result).toMatchObject({ equal: 2, redirected: ["/es/guide/"] });
    expect(summary).toContain("1 old page(s) are a redirect now: /es/guide/");
  });

  it("passes with the old site gone, and says the snapshot's date", async () => {
    const m = await moved();
    m.routes["/"] = { status: 503 };
    const dead = await runParity(m.base, { root: m.dir, live: true, read: () => Promise.reject(new Error("no answer")) });
    expect(dead.problems).toEqual([]);
    expect(dead.notes[0]).toContain(`Compared with the snapshot of ${m.snapshot.takenOn}`);
    expect(cutoverProblem(m.dir)).toMatch(/no parity check against the live old site has passed/);
  });

  it("asks for the snapshot when there is none, and isn't there on a site that replaces nothing", async () => {
    const { dir } = site({ "site-kit.config.json": { migration: { from: "https://old.example" } } });
    expect((await runParity("http://127.0.0.1:1", { root: dir })).problems[0].message).toContain("parity snapshot");
    expect(await runParity("http://127.0.0.1:1", { root: site({ "site-kit.config.json": {} }).dir })).toBeNull();
  });
});

describe("what counts as a difference", () => {
  const facts = (change) => factsOf(html("https://a.b", "/x/", change), { url: "https://a.b/x/", hosts: new Set(["a.b"]) });

  it("is a schema field that changed, by the author's name and not his id", () => {
    const was = facts();
    expect(pageDifferences(was, facts({ ld: [article({ author: { "@type": "Person", name: "Abel" } }), PERSON] }))).toEqual([]);
    expect(pageDifferences(was, facts({ ld: [article({ author: { name: "Eva" } }), PERSON] })).map((d) => d.kind)).toEqual(["schema-field/Article.author"]);
  });

  it("is a day without its time, and not the same moment in another time zone", () => {
    const was = facts();
    const ist = "2023-07-15T18:27:35+05:30";
    expect(pageDifferences(was, facts({ published: ist, ld: [article({ datePublished: ist }), PERSON] }))).toEqual([]);
    expect(pageDifferences(was, facts({ published: "2023-07-15" })).map((d) => d.kind)).toEqual(["date/published"]);
  });

  it("is a picture gone from the page, and not one stored elsewhere in another format and size", () => {
    const images = (...list) => ({ ...facts({}), images: list });
    const lost = (was, now) => pageDifferences(images(...was), images(...now)).map((d) => d.kind);
    expect(lost(["/uploads/a.png"], [])).toEqual(["images"]);
    expect(lost(["/u/100%-off.png"], ["/u/100%-off.png"])).toEqual([]);
    expect(lost(["/u/step.png", "/u/step-2.png"], ["/u/step-2.png"])).toEqual(["images"]);
    expect(lost(["/u/step.png"], ["/u/step-2.png"])).toEqual(["images"]);
    expect(lost(["/uploads/a-300x200.png", "/uploads/b.jpg"], ["/_astro/a.Xy12.webp", "/img/b-800.avif"])).toEqual([]);
  });

  it("is a canonical that changed its protocol or its www", () => {
    const at = (origin) => factsOf(html(origin, "/x/"), { url: "https://a.b/x/", hosts: new Set(["a.b"]) });
    expect(pageDifferences(at("https://a.b"), at("http://www.a.b")).map((d) => d.kind)).toEqual(["canonical"]);
    expect(pageDifferences(at("https://a.b"), at("https://a.b"))).toEqual([]);
  });

  it("counts a control anywhere on the page, the header and the summary of a details included", () => {
    const page = (header) => factsOf(`<html><body><header>${header}</header><main><p>x</p></main></body></html>`, { url: "https://a.b/", hosts: new Set(["a.b"]) });
    expect(addedControls(page(""), page("<button>Menu</button><details></details><a role=button>x</a>"))).toEqual({ button: 1, details: 1, "[role=button]": 1 });
  });

  it("isn't what the new page adds: another language, another schema type, more words", () => {
    const more = facts({ words: 90, ld: [article(), PERSON, { "@type": "BreadcrumbList" }], extra: '<link rel="alternate" hreflang="x-default" href="https://a.b/x/">' });
    expect(pageDifferences(facts(), more)).toEqual([]);
  });
});

describe("docs/parity-accepted.json", () => {
  const diffs = [{ kind: "title", page: "/a/", was: "A", now: "B" }, { kind: "title", page: "/es/a/", was: "A", now: "B" }, { kind: "schema/Article", page: "/a/", was: "Article", now: null }];
  const entry = (extra) => ({ kind: "title", pages: ["/a/", "/es/*"], why: "the site has a new name", decision: "2026-12-26-copy-1", date: "2026-12-26", ...extra });

  it("takes a wanted difference on the pages it names", () => {
    expect(applyAccepted(diffs, [entry()])).toMatchObject({ open: [diffs[2]], stale: [] });
  });

  it("fails an entry for a page that no longer differs", () => {
    expect(applyAccepted(diffs, [entry({ pages: ["/a/", "/es/*", "/b/"] })]).stale).toEqual([expect.stringContaining("covers /b/, which has no such difference any more")]);
  });

  it("takes schema, canonical, robots and dates only in Milind's words", () => {
    const schema = { kind: "schema/Article", pages: ["/a/"] };
    expect(applyAccepted(diffs, [entry(schema)])).toMatchObject({ stale: [expect.stringContaining("Milind's own words")], open: diffs });
    expect(applyAccepted(diffs, [entry({ ...schema, milind: "drop the Article schema there" })]).stale).toEqual([]);
    expect(applyAccepted(diffs, [entry({ decision: undefined })]).stale).toHaveLength(1);
  });
});

describe("the cutover", () => {
  it("waits for a pass against the live old site on the code that is deployed", async () => {
    const m = await moved();
    git(m.dir, "add", "-A");
    git(m.dir, "commit", "-m", "snapshot");
    expect(cutoverProblem(m.dir)).toMatch(/no parity check/);
    expect((await m.run({ live: true })).problems).toEqual([]);
    git(m.dir, "add", "-A");
    git(m.dir, "commit", "--allow-empty", "-m", "the snapshot, read again");
    expect(cutoverProblem(m.dir)).toBeNull();
    expect(cutoverProblem(m.dir, Date.now() + 25 * 3_600_000)).toMatch(/over 24 hours old/);
    write(m.dir, { "README.md": "a note" });
    git(m.dir, "add", "-A");
    git(m.dir, "commit", "-m", "a note");
    expect(cutoverProblem(m.dir)).toBeNull();
    write(m.dir, { "src/content/a.md": "emptied" });
    git(m.dir, "add", "-A");
    git(m.dir, "commit", "-m", "a change");
    expect(cutoverProblem(m.dir)).toMatch(/changed after its parity check/);
  });
});

describe("the audit of a moved site", () => {
  it("runs parity by itself, and skips the new-site content rules on the old site's pages only", async () => {
    const words = Array.from({ length: 2500 }, (_, i) => `word${i}`).join(" ");
    const tool = (o, at) => html(o, at).replace("<main>", `<main data-page-type="tool"><p>${words}</p>`);
    const m = await moved({ now: (o) => ({ "/guide/": tool(o, "/guide/").replaceAll("Article", "Thing"), "/new/": tool(o, "/new/"), "/sitemap.xml": sitemap(o, ["/", "/guide/", "/es/guide/", "/new/"]) }) });
    const { problems } = await runAudit(m.base, { root: m.dir });
    const rules = (at) => problems.filter((p) => p.url.endsWith(at) && p.url.replace(/^https?:\/\/[^/]+/, "") === at).map((p) => p.rule);
    expect(rules("/guide/")).toContain("parity/schema/Article");
    expect(rules("/guide/")).not.toContain("content/tool-length");
    expect(rules("/new/")).toContain("content/tool-length");
    expect(existsSync(path.join(m.dir, "verify/evidence/parity.json"))).toBe(true);
  });
});

describe("the plan of a moved site", () => {
  const problems = (config, spec = "# Spec") => runPlanChecks(site({ "site-kit.config.json": config, "docs/SPEC.md": spec, "docs/PROGRESS.md": "## Build steps\n\n- [ ] Step 3: 🎨 Homepage\n- [ ] Step 4: 🎨 LMC 8.4 (new page)\n- [ ] Step 5: Brand pages, moved\n" }).dir).problems.filter((p) => p.stage === "move").map((p) => p.message.slice(0, 6));
  const from = { migration: { from: "https://old.example" } };

  it("has no design step, but for a new page or a look he asked for in his words", () => {
    expect(problems(from)).toEqual(["Step 3"]);
    expect(problems(from, '# Spec\n\n## Redesign asked for\n\n- Step 3: "give the homepage a new look" (Milind, 2026-12-26)\n')).toEqual([]);
    expect(problems(from, "# Spec\n\n## Redesign asked for\n\n- Step 3: he wants it\n")).toEqual(["Step 3"]);
    expect(problems({})).toEqual([]);
  });
});
