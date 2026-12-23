import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";
import { mentions } from "../checks/audit/held.mjs";
import { readReleasePlan, writeHeldFile } from "../checks/plan/held-files.mjs";
import { runPlanChecks } from "../checks/plan/index.mjs";
import { tmp } from "./tmp.mjs";

const bin = path.resolve("bin/site-kit.mjs");
const HELD = "src/lib/seo/held.json";
const project = (files) => {
  const dir = tmp("sixth-");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof body === "string" ? body : JSON.stringify(body, null, 2));
  }
  return dir;
};
const cli = (cwd, args, env = {}) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr })));
const heldJson = (held = [], liveOn = {}) => `${JSON.stringify({ held, liveOn }, null, 2)}\n`;
const plan = (extra = {}) => ({ releaseEvery: 7, releases: [{ n: 1, liveOn: "2026-12-01" }], pages: [{ path: "/", release: 1 }, { path: "/a/", release: 2, names: ["Alpha tool"] }], ...extra });
const messages = (dir) => runPlanChecks(dir).problems.map((p) => p.message).join("\n");

const LONG = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
const page = (title, body = "") => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main data-page-type="explainer"><h1>${title}</h1><p>${LONG}</p>${body}</main></body></html>`;
let server;
let base;
let routes = {};
beforeAll(async () => {
  server = createServer((req, res) => {
    const hit = routes[req.url];
    if (!hit) return res.writeHead(404, { "content-type": "text/html" }).end("<html><body><main>Not found</main></body></html>");
    return res.writeHead(200, { "content-type": hit.type ?? "text/html" }).end(hit.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());
const sitemap = (...urls) => ({ type: "application/xml", body: `<urlset>${urls.map((u) => `<url><loc>${u.startsWith("http") ? u : base + u}</loc></url>`).join("")}</urlset>` });
const live = (extra = {}) => { routes = { "/": { body: page("Home", '<a href="/contact/">c</a>') }, "/contact/": { body: page("Contact", '<a href="/">h</a>') }, "/sitemap.xml": sitemap("/", "/contact/"), ...extra }; };
const tree = (files) => {
  const dir = tmp("dist6-");
  for (const [rel, body] of Object.entries({ "index.html": "x", "contact/index.html": "x", ...files })) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), body);
  }
  return dir;
};
const site = (p, held = ["/community/"]) => project({ "docs/releases.json": p, [HELD]: heldJson(held) });
const where = (r, rule = "plan/held-page-leak") => r.problems.filter((x) => x.rule === rule).map((x) => x.url.replace(base, ""));

describe("1: the slug alone is a leak only as a whole value in a data file", () => {
  const WORDS = ["community", "guide", "about", "color"];
  const p = plan({ pages: [{ path: "/", release: 1 }, { path: "/contact/", release: 1 }, ...WORDS.map((w) => ({ path: `/${w}/`, release: 2, names: [`The ${w} tool kit`] }))] });
  const run = (files) => { live(); const root = site(p, WORDS.map((w) => `/${w}/`)); return runAudit(base, { root, dist: tree(files) }); };

  it("leaves ordinary words in prose, llms.txt and script text alone", async () => {
    const r = await run({
      "contact/index.md": "Our community of users helps too. Read the guide about color.",
      "llms.txt": "- Contact: our community, the guide, all about color",
      "app.js": 'var t = "community guide about color"; render("Our community");',
      "data.json": '{"title":"Our community of users","note":"guide to color"}',
    });
    expect(where(r)).toEqual([]);
  });

  it("flags a slug that is a whole value in a JSON data file or search index", async () => {
    const r = await run({ "search/index.json": '[{"s":"community","t":"x"}]', "tags.json": '{"slug":"Color"}', "nested.json": '{"a":[{"b":"about"}]}' });
    expect(where(r)).toEqual(expect.arrayContaining(["search/index.json", "tags.json", "nested.json"]));
  });
});

describe("2: a plan that holds pages needs its held.json", () => {
  it("fails plan, audit and the build when docs/releases.json exists and held.json doesn't, even if the page is built", async () => {
    const dir = project({ "docs/releases.json": plan() });
    expect(messages(dir)).toMatch(/held\.json is missing/);
    routes = { "/": { body: page("Home", '<a href="/a/">a</a>') }, "/a/": { body: page("Alpha tool") }, "/sitemap.xml": sitemap("/", "/a/") };
    const { problems } = await runAudit(base, { root: dir });
    expect(problems.some((p) => p.rule === "plan/release-plan" && /held\.json is missing/.test(p.message))).toBe(true);
  });

  it("lets `site-kit held --rebuild` create it, and a plain `site-kit held` refuses to guess the old list", async () => {
    const dir = project({ "docs/releases.json": plan() });
    expect((await cli(dir, ["held"])).code).toBe(1);
    expect((await cli(dir, ["held", "--rebuild"])).code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual(["/a/"]);
    expect(messages(dir)).toBe("");
  });

  it("fails an adopted silo site whose held.json is gone (deleted or git-ignored) while the source still uses it", () => {
    const silo = { pages: [{ path: "/", type: "home", release: 1 }], releases: [{ n: 1, liveOn: "2026-12-01" }] };
    const uses = project({ "docs/silo.json": silo, "src/lib/seo/site-pages.ts": 'import held from "./held.json";\nexport const SITE_PAGES = applyHeld(ALL_PAGES, held, "live");\n' });
    expect(messages(uses)).toMatch(/held\.json is missing/);
    const alone = project({ "docs/silo.json": silo, "src/lib/seo/site-pages.ts": "export const SITE_PAGES = [];\n" });
    expect(messages(alone)).not.toMatch(/held\.json/);
  });
});

describe("3: links to a held page's index.md and index.html, though no such file exists", () => {
  it("are found", () => {
    expect(mentions('<a href="/held-guide/index.md">x</a>', "/held-guide/")).toBe(true);
    expect(mentions('<a href="/held-guide/index.html">x</a>', "/held-guide/")).toBe(true);
    expect(mentions("see /held-guide.html and /HELD-GUIDE/INDEX.MD", "/held-guide/")).toBe(true);
    expect(mentions('<a href="/held-guide/indexes/">x</a>', "/held-guide/")).toBe(false);
    expect(mentions('<a href="/held-guide-extras/index.md">x</a>', "/held-guide/")).toBe(false);
  });
});

describe("rules that no test noticed when broken", () => {
  const p = plan({ pages: [{ path: "/", release: 1 }, { path: "/contact/", release: 1 }, { path: "/tools/es-about/", release: 1 }, { path: "/es/about/", release: 2, names: ["Acerca nosotros"] }] });

  it("a site that hasn't adopted gets no leak, dist or plan check from the audit, whatever is built", async () => {
    live({ "/es/about/": { body: page("Acerca") }, "/sitemap.xml": sitemap("/", "/contact/", "/es/about/") });
    const root = project({ "docs/silo.json": { pages: [{ path: "/", type: "home", release: 1 }, { path: "/es/about/", type: "explainer", release: 2 }], releases: [{ n: 1, liveOn: "2026-12-01" }] }, "dist/search.json": '{"u":"/es/about/"}' });
    const { problems } = await runAudit(base, { root, held: undefined });
    expect(problems.filter((x) => /^plan\/held-|^plan\/release-plan|^plan\/published/.test(x.rule))).toEqual([]);
    const second = await runAudit(base, { root, held: "include" });
    expect(second.problems.filter((x) => x.rule === "plan/held-page-missing" || x.rule === "plan/held-page-orphan")).toEqual([]);
  });

  it("the audit of an adopted site reports its plan's own problems", async () => {
    live();
    const root = project({ "docs/releases.json": { ...plan(), release: [] , pages: plan().pages }, [HELD]: heldJson(["/a/"]) });
    const { problems } = await runAudit(base, { root, dist: tree({}) });
    expect(problems.some((x) => x.rule === "plan/release-plan" && /unknown key "release"/.test(x.message))).toBe(true);
  });

  it("writeHeldFile writes nothing without a plan", () => {
    const dir = project({});
    expect(() => writeHeldFile(dir)).toThrow(/no release plan/i);
    expect(() => writeHeldFile(dir, null)).toThrow(/no release plan/i);
    expect(existsSync(path.join(dir, HELD))).toBe(false);
  });

  it("a live page's own copy is never reported, even when its name carries a held page's words", async () => {
    live({ "/tools/es-about/": { body: page("Tools about", '<a href="/">h</a>') }, "/": { body: page("Home", '<a href="/contact/">c</a> <a href="/tools/es-about/">t</a>') }, "/sitemap.xml": sitemap("/", "/contact/", "/tools/es-about/") });
    const dir = tree({ "tools/es-about/index.html": "x", "tools/es-about/index.md": "# live", "es/about/index.md": "# held" });
    const found = where(await runAudit(base, { root: project({ "docs/releases.json": p, [HELD]: heldJson(["/es/about/"]) }), dist: dir }));
    expect(found).toContain("es/about/index.md");
    expect(found).not.toContain("tools/es-about/index.md");
    expect(found).not.toContain("tools/es-about/index.html");
  });

  it("a built file with the address written with www is found, though the site's own origin has none", async () => {
    routes = { "/": { body: page("Home", '<a href="/contact/">c</a>') }, "/contact/": { body: page("Contact", '<a href="/">h</a>') }, "/sitemap.xml": sitemap("https://example.com/", "https://example.com/contact/") };
    const found = where(await runAudit(base, { root: project({ "docs/releases.json": p, [HELD]: heldJson(["/es/about/"]) }), dist: tree({ "data/links.json": '{"u":"https://www.example.com/es/about/"}', "data/other.json": '{"u":"https://www.elsewhere.com/es/about/"}' }) }));
    expect(found).toContain("data/links.json");
    expect(found).not.toContain("data/other.json");
  });
});

describe("6: a plan file named by the environment counts only inside the run's own copy", () => {
  it("is ignored when SITE_KIT_BATCHES and SITE_KIT_RELEASE_PLAN are both left in a shell", async () => {
    const dir = project({ "docs/releases.json": plan(), [HELD]: heldJson(["/a/"]) });
    const stray = path.join(project({ "releases.json": plan({ pages: [{ path: "/", release: 1 }] }) }), "releases.json");
    const env = { SITE_KIT_BATCHES: "1", SITE_KIT_RELEASE_PLAN: stray };
    const result = await cli(dir, ["held"], env);
    expect(result.code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual(["/a/"]);
    expect(readReleasePlan(dir).pages).toHaveLength(2);
  });

  it("is used when the named lock is alive and the plan lies in its copy", () => {
    const copy = tmp("copy6-");
    const file = path.join(copy, "releases.json");
    writeFileSync(file, JSON.stringify(plan({ pages: [{ path: "/", release: 1 }] })));
    const lock = path.join(tmp("lock6-"), "run.lock");
    writeFileSync(lock, JSON.stringify({ pid: process.pid, tmp: copy, servers: [] }));
    const dir = project({ "docs/releases.json": plan() });
    const before = { ...process.env };
    Object.assign(process.env, { SITE_KIT_BATCHES: "1", SITE_KIT_RELEASE_PLAN: file, SITE_KIT_BATCHES_LOCK: lock });
    try {
      expect(readReleasePlan(dir).pages).toHaveLength(1);
      writeFileSync(lock, JSON.stringify({ pid: 999999, tmp: copy, servers: [] }));
      expect(readReleasePlan(dir).pages).toHaveLength(2); // a dead run's lock proves nothing
    } finally {
      for (const k of ["SITE_KIT_BATCHES", "SITE_KIT_RELEASE_PLAN", "SITE_KIT_BATCHES_LOCK"]) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k];
    }
  });
});

describe("7: a broken or shrunk held.json says what to do, and can't be bypassed by deleting it", () => {
  it("tells a merge conflict how to rebuild, and --rebuild prints what becomes public", async () => {
    const dir = project({ "docs/releases.json": plan(), [HELD]: "<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> main\n" });
    const broken = await cli(dir, ["held"]);
    expect(broken.code).toBe(1);
    expect(broken.stderr).toMatch(/site-kit held --rebuild/);
    const rebuilt = await cli(dir, ["held", "--rebuild"]);
    expect(rebuilt.code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual(["/a/"]);
  });

  it("names --rebuild when a page was moved to release 1, and lists the pages that become public", async () => {
    const moved = plan({ pages: [{ path: "/", release: 1 }, { path: "/a/", release: 1 }] });
    const dir = project({ "docs/releases.json": moved, [HELD]: heldJson(["/a/"]) });
    const refused = await cli(dir, ["held"]);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toMatch(/site-kit held --rebuild/);
    const rebuilt = await cli(dir, ["held", "--rebuild"]);
    expect(rebuilt.code).toBe(0);
    expect(rebuilt.stdout).toMatch(/become public:\s*\/a\//);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual([]);
  });

  it("refuses when held.json was deleted but git still has the held list", async () => {
    const moved = plan({ pages: [{ path: "/", release: 1 }, { path: "/a/", release: 1 }] });
    const dir = project({ "docs/releases.json": moved, [HELD]: heldJson(["/a/"]) });
    const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
    git("init", "-q");
    git("-c", "user.email=a@b.c", "-c", "user.name=t", "add", "-A");
    git("-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-qm", "x");
    spawnSync("rm", [path.join(dir, HELD)]);
    const result = await cli(dir, ["held"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/\/a\/ was held and no longer is/);
    expect(existsSync(path.join(dir, HELD))).toBe(false);
  });
});

describe("8: a Next.js site can't adopt yet", () => {
  const next = { "package.json": { dependencies: { next: "^16.0.0" } }, "docs/releases.json": plan() };
  it("stops `site-kit held` and `releases init`, and fails plan once held.json exists", async () => {
    const dir = project(next);
    const held = await cli(dir, ["held"]);
    expect(held.code).toBe(1);
    expect(held.stderr).toMatch(/Next\.js .* not supported yet/);
    expect(existsSync(path.join(dir, HELD))).toBe(false);
    expect(messages(project({ ...next, [HELD]: heldJson(["/a/"]) }))).toMatch(/not supported yet/);
  });
  it("does not touch an Astro site", async () => {
    expect((await cli(project({ "package.json": { dependencies: { astro: "^7" } }, "docs/releases.json": plan() }), ["held", "--rebuild"])).code).toBe(0);
  });
});
