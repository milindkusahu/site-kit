import { execFile, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { heldNames, heldPaths, lockAddresses, releaseDates } from "../checks/plan/held.mjs";
import { HELD_FILE, heldFileProblem, readReleasePlan, writeHeldFile } from "../checks/plan/held-files.mjs";
import { RELEASE_CAP, checkMacroSilo, releaseOrderProblem } from "../checks/plan/macro.mjs";
import { checkReleasePlan } from "../checks/plan/release-plan.mjs";
import { runPlanChecks } from "../checks/plan/index.mjs";
import { createContext } from "../checks/plan/util.mjs";
import { tmp } from "./tmp.mjs";

const plan = (extra = {}) => ({
  pages: [
    { path: "/", release: 1 },
    { path: "/a/", release: 2, translations: ["/es/a/"], names: ["Alpha"] },
    { path: "/b/", release: 3, names: ["Beta"] },
  ],
  releases: [{ n: 1, liveOn: "2026-12-22" }],
  ...extra,
});

describe("heldPaths: one source of truth for which addresses are held", () => {
  it("holds every page of a release with no liveOn, translations included", () => {
    expect([...heldPaths(plan())].sort()).toEqual(["/a/", "/b/", "/es/a/"]);
  });

  it("releases a page when its release has a liveOn", () => {
    const live = plan({ releases: [{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-29" }] });
    expect([...heldPaths(live)]).toEqual(["/b/"]);
  });

  it("holds nothing for a site with no releases array, no plan, or only release 1", () => {
    expect(heldPaths({ pages: plan().pages }).size).toBe(0);
    expect(heldPaths(null).size).toBe(0);
    expect(heldPaths({ pages: [{ path: "/", release: 1 }], releases: [] }).size).toBe(0);
  });
});

describe("names and dates", () => {
  const p = plan({ pages: [{ path: "/", release: 1 }, { path: "/a/", release: 2, names: ["Wingdings 3 translator"], translations: ["/es/a/"] }, { path: "/c/", release: 3 }], releases: [{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-29" }] });
  it("knows a held page's names, and only while it is held", () => {
    expect(heldNames(p)).toEqual([]);
    expect(heldNames({ ...p, releases: [p.releases[0]] })).toEqual([{ path: "/a/", name: "Wingdings 3 translator" }]);
  });
  it("dates a page of a live release by its liveOn, translations included", () => {
    expect(releaseDates(p)).toEqual({ "/a/": "2026-12-29", "/es/a/": "2026-12-29" });
  });
});

describe("a translation goes live after its original", () => {
  const check = (pages) => {
    const ctx = createContext(tmp("ctx-"));
    checkReleasePlan(ctx, { releases: [{ n: 1, liveOn: "2026-12-22" }], pages });
    return ctx.problems.map((x) => x.message).join("\n");
  };
  it("passes a later release and fails the same or an earlier one", () => {
    const orig = { path: "/a/", release: 2, names: ["Alpha"] };
    expect(check([orig, { path: "/es/a/", release: 3, translationOf: "/a/" }])).toBe("");
    expect(check([orig, { path: "/es/a/", release: 2, translationOf: "/a/" }])).toMatch(/later release than its original/);
    expect(check([{ path: "/es/a/", release: 3, translationOf: "/a/" }])).toMatch(/isn't in the plan/);
  });
  it("counts a translation entry toward the cap", () => {
    const many = Array.from({ length: RELEASE_CAP + 1 }, (_, i) => ({ path: `/es/t${i}/`, release: 3, translationOf: "/a/" }));
    expect(check([{ path: "/a/", release: 2 }, ...many])).toMatch(/Release 3 has 7 pages/);
  });
});

describe("release order and the cap", () => {
  const silo = (releases) => ({ pages: plan().pages, releaseEvery: 7, releases });
  it("fails a liveOn earlier than releaseEvery days after the release before it", () => {
    expect(releaseOrderProblem(silo([{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-28" }]))).toMatch(/2026-12-29/);
    expect(releaseOrderProblem(silo([{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-29" }]))).toBeNull();
    expect(releaseOrderProblem(silo([{ n: 2, liveOn: "2026-12-29" }]))).toMatch(/release 1/);
  });

  it("counts translations against RELEASE_CAP", () => {
    const pages = [{ path: "/", type: "home", release: 1 }];
    for (let i = 0; i < 3; i += 1) pages.push({ path: `/p${i}/`, type: "explainer", release: 2, translations: [`/es/p${i}/`, `/pt/p${i}/`] });
    const ctx = createContext(tmp("ctx-"));
    checkMacroSilo(ctx, { version: 2, sourceContext: null, pages, releases: [{ n: 1, liveOn: "2026-12-22" }] });
    expect(ctx.problems.map((p) => p.message).join("\n")).toMatch(new RegExp(`Release 2 has 9 pages.*${RELEASE_CAP}`));
  });
});

function project(files) {
  const dir = tmp("held-");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof body === "string" ? body : JSON.stringify(body));
  }
  return dir;
}

describe("a page's parent is live before it or in the same batch", () => {
  const withParent = (parentRelease) => [
    { path: "/", release: 1 },
    { path: "/hub/", release: parentRelease, parent: "/", names: ["Hub"] },
    { path: "/child/", release: 2, parent: "/hub/", names: ["Child"] },
  ];
  const problems = (pages) => {
    const ctx = createContext(tmp("ctx-"));
    checkReleasePlan(ctx, { releases: [{ n: 1, liveOn: "2026-12-22" }], pages });
    return ctx.problems.map((p) => p.message).join("\n");
  };

  it("passes a parent in an earlier or the same release", () => {
    expect(problems(withParent(1))).toBe("");
    expect(problems(withParent(2))).toBe("");
  });

  it("fails a page whose parent is in a later release", () => {
    expect(problems(withParent(3))).toMatch(/\/child\/ is in release 2, but its parent \/hub\/ is in release 3/);
  });
});

describe("release plan for a site with no silo.json", () => {
  it("reads docs/releases.json, and docs/silo.json first when both exist", () => {
    expect(readReleasePlan(project({}))).toBeNull();
    expect(readReleasePlan(project({ "docs/releases.json": plan() }))?.source).toBe("releases");
    expect(readReleasePlan(project({ "docs/releases.json": plan(), "docs/silo.json": plan() }))?.source).toBe("silo");
  });

  it("validates pages, releases, order and the cap", () => {
    const check = (value) => {
      const ctx = createContext(tmp("ctx-"));
      checkReleasePlan(ctx, value);
      return ctx.problems.map((p) => p.message).join("\n");
    };
    expect(check(plan())).toBe("");
    expect(check(plan({ pages: [{ path: "/x", release: 1 }] }))).toMatch(/must start and end with \//);
    expect(check(plan({ pages: [{ path: "/x/", release: 0 }] }))).toMatch(/release must be a whole number/);
    const many = Array.from({ length: RELEASE_CAP + 1 }, (_, i) => ({ path: `/m${i}/`, release: 2, names: [`M ${i}`] }));
    expect(check(plan({ pages: many }))).toMatch(/Release 2 has 7 pages/);
    expect(check(plan({ releases: [{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-23" }] }))).toMatch(/2026-12-29/);
  });

  it("keeps src/lib/seo/held.json equal to the plan, and reports a stale one", () => {
    const dir = project({ "docs/releases.json": plan() });
    expect(heldFileProblem(dir)).toBeNull();
    writeHeldFile(dir, undefined, { shrink: false });
    expect(heldFileProblem(dir)).toBeNull();
    expect(JSON.parse(readFileSync(path.join(dir, HELD_FILE), "utf8"))).toEqual({ held: ["/a/", "/b/", "/es/a/"], liveOn: {} });
    writeFileSync(path.join(dir, "docs/releases.json"), JSON.stringify(plan({ releases: [{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-29" }] })));
    expect(heldFileProblem(dir)).toMatch(/site-kit held/);
    expect(runPlanChecks(dir).problems.map((p) => p.stage)).toContain("held");
  });
});

describe("site-kit held and releases init", () => {
  const bin = path.resolve("bin/site-kit.mjs");
  const run = (cwd, ...args) => spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8" });

  it("held writes src/lib/seo/held.json from the plan", () => {
    const dir = project({ "docs/releases.json": plan() });
    expect(run(dir, "held", "--rebuild").status).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, HELD_FILE), "utf8")).held).toEqual(["/a/", "/b/", "/es/a/"]);
  });

  it("releases init makes every live address release 1, and refuses a site that has a plan", async () => {
    const server = createServer((_req, res) => res.writeHead(200, { "content-type": "application/xml" }).end(`<urlset><url><loc>http://127.0.0.1:${server.address().port}/b/</loc></url><url><loc>http://127.0.0.1:${server.address().port}/</loc></url></urlset>`));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const dir = project({});
    const origin = `http://127.0.0.1:${server.address().port}`;
    const result = await new Promise((resolve) => execFile(process.execPath, [bin, "releases", "init", origin], { cwd: dir }, (error, stdout, stderr) => resolve({ error, stdout, stderr })));
    expect(result.error).toBeNull();
    const written = JSON.parse(readFileSync(path.join(dir, "docs/releases.json"), "utf8"));
    expect(written.pages).toEqual([{ path: "/", release: 1 }, { path: "/b/", release: 1 }]);
    expect(written.releases).toHaveLength(1);
    expect(heldPaths(written).size).toBe(0);
    expect(run(dir, "releases", "init", origin).status).toBe(1);
    server.close();
  }, 30_000);
});

describe("a site migrated from another platform", () => {
  const langs = ["ar", "bn", "de", "es", "fa", "fr", "hi", "id", "it", "ja", "ko", "pl", "pt", "ru", "th", "tr", "uk", "vi", "zh-CN", "zh-TW"];
  const keep = [{ path: "/", clicks: 9 }, ...Array.from({ length: 36 }, (_, i) => ({ path: `/page-${i}/`, clicks: 5 }))];
  const lock = { madeOn: "2026-12-22", languages: langs, keep, redirectedByCloudflare: "rules in README.md", otherClickedPaths: { "/gcam-ports/": 7, "/es/gcam-ports/": 3 } };
  const migrated = (extra = {}) => project({
    "src/lib/seo/held.json": `${JSON.stringify({ held: [], liveOn: {} }, null, 2)}\n`,
    "docs/research/url-lock.json": lock,
    "docs/releases.json": { liveFrom: ["docs/research/url-lock.json"], releases: [{ n: 1, liveOn: "2026-12-22" }], pages: [{ path: "/", release: 1 }], ...extra },
  });

  it("reads every kept path in every language, and the other live paths", () => {
    const all = lockAddresses(lock);
    expect(all).toHaveLength(37 * 21 + 2);
    expect(all).toContain("/es/page-3/");
    expect(all).toContain("/zh-TW/");
    expect(all).toContain("/gcam-ports/");
  });

  it("holds nothing among hundreds of existing translated addresses, and passes the plan check", () => {
    const dir = migrated();
    expect(readReleasePlan(dir).liveAddresses.length).toBeGreaterThan(700);
    expect(heldPaths(readReleasePlan(dir)).size).toBe(0);
    expect(runPlanChecks(dir).problems).toEqual([]);
  });

  it("holds one page added after the move, and no cap counts the old addresses", () => {
    const dir = migrated({ releases: [{ n: 1, liveOn: "2026-12-22" }], pages: [{ path: "/", release: 1 }, { path: "/lmc-9/", release: 2, names: ["LMC 9"] }] });
    expect([...heldPaths(readReleasePlan(dir))]).toEqual(["/lmc-9/"]);
    expect(runPlanChecks(dir).problems.filter((p) => p.stage === "releases")).toEqual([]);
  });

  it("fails a plan that puts a live address in a later release, and never holds it", () => {
    const dir = migrated({ pages: [{ path: "/", release: 1 }, { path: "/es/page-3/", release: 2, names: ["Page 3 es"] }] });
    expect(heldPaths(readReleasePlan(dir)).size).toBe(0);
    expect(runPlanChecks(dir).problems.map((p) => p.message).join()).toMatch(/\/es\/page-3\/ is in release 2, but it was live before/);
  });
});

describe("the build with held pages never lands in dist", () => {
  const stages = (scripts) => runPlanChecks(project({ "package.json": { scripts } })).problems.filter((p) => p.stage === "held");
  it("passes a held build written to dist-held, and fails one that isn't", () => {
    expect(stages({ "build:held": "SITE_KIT_HELD=include astro build --outDir dist-held", build: "astro build" })).toEqual([]);
    expect(stages({ "build:held": "SITE_KIT_HELD=include astro build" })[0].message).toMatch(/must never land in dist/);
  });
});

describe("E: a liveOn in the future", () => {
  const check = (liveOn, now) => {
    const ctx = createContext(tmp("ctx-"));
    ctx.now = now;
    checkReleasePlan(ctx, { releases: [{ n: 1, liveOn: "2026-12-01" }, { n: 2, liveOn }], pages: [{ path: "/", release: 1 }, { path: "/a/", release: 2, names: ["Alpha tool"] }] });
    return ctx.problems.map((p) => p.message).join("\n");
  };
  const lateEvening = Date.UTC(2026, 11, 29, 20, 0); // 29 Dec 20:00 UTC is already 30 Dec 01:30 in India

  it("fails a day that isn't today anywhere on Earth yet", () => {
    expect(check("2026-12-31", lateEvening)).toMatch(/liveOn 2026-12-31 is in the future/);
    expect(check("2027-03-01", lateEvening)).toMatch(/in the future/);
  });

  it("passes today and yesterday, whatever the time zone", () => {
    expect(check("2026-12-30", lateEvening)).toBe(""); // today in India, tomorrow in UTC
    expect(check("2026-12-29", lateEvening)).toBe("");
    expect(check("2026-12-08", lateEvening)).toBe("");
  });
});

describe("F: routes, menus and related links must read the filtered list", () => {
  const stages = (files) => runPlanChecks(project({ "src/lib/seo/held.json": `${JSON.stringify({ held: [], liveOn: {} }, null, 2)}\n`, ...files })).problems.filter((p) => p.stage === "held");
  it("fails a file that reads the unfiltered ALL_PAGES, but not the registry itself", () => {
    expect(stages({ "src/lib/seo/site-pages.ts": "export const ALL_PAGES = [];\nexport const SITE_PAGES = applyHeld(ALL_PAGES, held, 'live');\n" })).toEqual([]);
    const bad = stages({ "src/lib/seo/site-pages.ts": "export const ALL_PAGES = [];", "src/lib/nav.ts": "import { ALL_PAGES } from './seo/site-pages';\n" });
    expect(bad).toHaveLength(1);
    expect(bad[0].message).toMatch(/src\/lib\/nav\.ts reads ALL_PAGES/);
  });

  it("checks nothing on a site that hasn't adopted held pages (no held.json)", () => {
    const dir = project({ "src/lib/nav.ts": "import { ALL_PAGES } from 'x';" });
    expect(runPlanChecks(dir).problems.filter((p) => p.stage === "held")).toEqual([]);
  });
});

describe("a page of a later release needs its names", () => {
  const check = (pages) => {
    const ctx = createContext(tmp("ctx-"));
    checkReleasePlan(ctx, { releases: [{ n: 1, liveOn: "2026-12-22" }], pages });
    return ctx.problems.map((p) => p.message).join("\n");
  };
  it("fails a page with none, and exempts release 1 and translations", () => {
    expect(check([{ path: "/", release: 1 }, { path: "/a/", release: 2 }])).toMatch(/Page \/a\/ \(release 2\): names/);
    expect(check([{ path: "/a/", release: 2, names: [] }])).toMatch(/names/);
    expect(check([{ path: "/a/", release: 2, names: ["Alpha tool"] }, { path: "/es/a/", release: 3, translationOf: "/a/" }])).toBe("");
  });
});
