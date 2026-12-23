import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkMacroBriefs, checkMacroSilo, releaseOrderProblem, releaseTooEarly } from "../checks/plan/macro.mjs";
import { createContext } from "../checks/plan/util.mjs";

const attrs = (core = 3) => [
  { name: "max file size", value: "50 MB per image", source: "src/limits.ts" },
  { name: "formats in", value: "PNG, JPEG, WebP", source: "docs/SPEC.md" },
  { name: "PNG max dimensions", value: "2^31-1 px per side", source: "https://www.w3.org/TR/png-3/" },
].slice(0, core);

function silo(overrides = {}) {
  return {
    version: 2,
    sourceContext: {
      purpose: "Free in-browser tools that make PNG images fit an upload limit",
      earns: "Display ads on tool and guide pages",
      centralEntity: "PNG image",
      centralIntent: "make a PNG smaller without losing what matters",
      attributes: [{ name: "file size", section: "core" }, { name: "transparency", section: "core" }, { name: "history", section: "outer" }],
    },
    pages: [
      { path: "/", type: "home", primaryQuery: "compress png online", parent: null, section: "core", attribute: "file size", release: 1 },
      { path: "/privacy/", type: "legal", primaryQuery: "privacy", parent: null, release: 1 },
      { path: "/png-history/", type: "explainer", primaryQuery: "png history", parent: "/", section: "outer", attribute: "history", release: 2, names: ["PNG history"] },
    ],
    ...overrides,
  };
}

function project() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "macro-"));
  mkdirSync(path.join(dir, "src"), { recursive: true });
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "src", "limits.ts"), "export const MAX_MB = 50;\n");
  writeFileSync(path.join(dir, "docs", "SPEC.md"), "# Spec\n");
  return createContext(dir);
}

const messages = (ctx) => ctx.problems.map((p) => p.message);

function siloProblems(s) {
  const ctx = project();
  checkMacroSilo(ctx, s);
  return messages(ctx);
}

function briefProblems(s, briefs) {
  const ctx = project();
  checkMacroBriefs(ctx, s, briefs.map((b, i) => ({ rel: `docs/briefs/${i}.json`, b })));
  return messages(ctx);
}

const home = { path: "/", type: "home", attributes: attrs(), internalLinks: [] };
const history = { path: "/png-history/", type: "explainer", attributes: attrs(1), internalLinks: [{ to: "/", anchor: "compress your PNG online" }] };

describe("site-kit plan: macro layer", () => {
  it("leaves a silo without version 2 alone", () => {
    const v1 = { pages: [{ path: "/", type: "home", primaryQuery: "png compressor", parent: null }, { path: "/a/", type: "explainer", primaryQuery: "a", parent: "/" }] };
    expect(siloProblems(v1)).toEqual([]);
    expect(briefProblems(v1, [{ path: "/a/", type: "explainer", internalLinks: [] }])).toEqual([]);
  });

  it("passes a complete version 2 plan", () => {
    expect(siloProblems(silo())).toEqual([]);
    expect(briefProblems(silo(), [home, history])).toEqual([]);
  });

  it("requires the source context in version 2", () => {
    expect(siloProblems(silo({ sourceContext: undefined })).join()).toMatch(/needs sourceContext/);
    const thin = silo();
    thin.sourceContext = { ...thin.sourceContext, earns: "ads", attributes: [{ name: "history", section: "outer" }] };
    expect(siloProblems(thin).join(" | ")).toMatch(/earns: 4\+ words.*attributes: 1, at least 3.*at least one core attribute/);
  });

  it("requires section and release on every page, trust pages default to outer in release 1", () => {
    const s = silo();
    delete s.pages[2].section;
    delete s.pages[2].release;
    s.pages[1].release = 2;
    s.pages[1].names = ["Privacy notice"];
    expect(siloProblems(s)).toEqual([
      "Page /privacy/: trust pages ship in release 1.",
      "Page /png-history/: section core or outer is required in version 2.",
      "Page /png-history/: release (1, 2, ...) is required in version 2.",
    ]);
  });

  it("checks a page's attribute against the source context", () => {
    const s = silo();
    s.pages[2].attribute = "colour depth";
    expect(siloProblems(s)).toEqual(['Page /png-history/: attribute "colour depth" isn\'t in sourceContext.attributes.']);
  });

  it("ships core pages before outer pages", () => {
    const s = silo();
    s.pages.push({ path: "/png-to-webp/", type: "tool", primaryQuery: "png to webp", parent: "/", section: "core", release: 3, names: ["PNG to WebP"] });
    expect(siloProblems(s).join()).toMatch(/\/png-to-webp\/ \(core\) is in release 3, after \/png-history\/ \(outer\) in release 2/);
  });

  it("lets template variants ship in a later release, after outer pages (they extend a core tool)", () => {
    const s = templated(2);
    Object.assign(s.pages.find((p) => p.path === "/compress-png-to-20kb/"), { release: 3, names: ["Compress PNG to 20kb"] });
    expect(siloProblems(s)).toEqual([]);
  });

  it("caps each later release at 6 content pages in version 2; release 1 has no cap", () => {
    const outer = (i, release) => ({ path: `/png-fact-${i}/`, type: "explainer", primaryQuery: `png fact ${i}`, parent: "/", section: "outer", attribute: "history", release, names: [`PNG fact ${i}`] });
    const s = silo();
    for (let i = 0; i < 5; i += 1) s.pages.push(outer(i, 2));
    expect(siloProblems(s)).toEqual([]);
    s.pages.push(outer(5, 2));
    expect(siloProblems(s).join()).toMatch(/Release 2 has 7 pages/);
    const v1 = silo({ version: undefined });
    for (let i = 0; i < 9; i += 1) v1.pages.push(outer(i, 2));
    expect(siloProblems(v1).join()).not.toMatch(/Release 2 has/);
  });

  it("needs a sourced value for every attribute, and enough of them per section", () => {
    const made = { ...home, attributes: [{ name: "max file size", value: "50 MB" }, { name: "formats in", value: "PNG", source: "src/missing.ts" }, attrs()[2]] };
    expect(briefProblems(silo(), [made, history]).filter((m) => /source must be/.test(m))).toHaveLength(2);
    expect(briefProblems(silo(), [{ ...home, attributes: attrs(2) }, history])).toEqual(["2 attributes, at least 3 for a core page (name, value, source)."]);
  });

  it("makes outer pages link to a core page", () => {
    expect(briefProblems(silo(), [home, { ...history, internalLinks: [{ to: "/privacy/", anchor: "read our privacy policy" }] }]).join()).toMatch(/outer page links to at least one core page/);
  });
});

function templated(count, approved = null) {
  const s = silo();
  const variants = Array.from({ length: count }, (_, i) => ({ value: String((i + 1) * 10), keyword: `compress png to ${(i + 1) * 10}kb`, volume: 100, page: `/compress-png-to-${(i + 1) * 10}kb/` }));
  variants.push({ value: "75", keyword: "compress png to 75kb", volume: 0, page: null, reason: "No volume and no competitor page" });
  s.templates = [{ id: "Q1", pattern: "compress png to {N}kb", variants, approved }];
  for (const v of variants.filter((x) => x.page)) s.pages.push({ path: v.page, type: "tool", primaryQuery: v.keyword, parent: "/", section: "core", template: "Q1", release: 1 });
  return s;
}

describe("site-kit plan: query templates", () => {
  it("caps a template at 6 pages without Milind's recorded OK", () => {
    expect(siloProblems(templated(6))).toEqual([]);
    expect(siloProblems(templated(7)).join()).toMatch(/Template Q1 makes 7 pages/);
    expect(siloProblems(templated(7, { max: 7, on: "2026-12-08", by: "Milind" }))).toEqual([]);
  });

  it("makes a page only from a variant with volume or a competitor page", () => {
    const s = templated(2);
    s.templates[0].variants[0].volume = 0;
    expect(siloProblems(s).join()).toMatch(/needs search volume or a competitor page/);
    s.templates[0].variants[0].competitor = "https://example.com/png-10kb/";
    expect(siloProblems(s)).toEqual([]);
    s.templates[0].variants[2].reason = "";
    expect(siloProblems(s).join()).toMatch(/no page needs a reason/);
  });

  it("fails a variant page whose silo entry doesn't match it", () => {
    const s = templated(1);
    s.pages.at(-1).primaryQuery = "png 10kb";
    expect(siloProblems(s).join()).toMatch(/set template "Q1" and primaryQuery "compress png to 10kb"/);
  });

  it("needs each variant's own results, chart and FAQ", () => {
    const s = templated(2);
    const brief = (n, data = {}) => ({
      path: `/compress-png-to-${n}kb/`, type: "tool", attributes: attrs(),
      questions: [{ q: `Can a screenshot fit in ${n} KB?` }, { q: "Is PNG lossless?" }],
      variantData: { value: String(n), results: `docs/research/tests/png-${n}kb.csv`, chart: `/images/png-${n}kb.webp`, notes: `At ${n} KB a 1920 px screenshot keeps its text sharp while photos need resizing first`, ...data },
    });
    expect(briefProblems(s, [brief(10), brief(20)])).toEqual([]);
    expect(briefProblems(s, [brief(10), { ...brief(20), variantData: undefined }]).join()).toMatch(/variantData \(value, results, notes\)/);
    const same = briefProblems(s, [brief(10), brief(20, { results: "docs/research/tests/png-10kb.csv", chart: "/images/png-10kb.webp" })]);
    expect(same).toHaveLength(2);
    const sameFaq = { ...brief(20), questions: brief(10).questions };
    expect(briefProblems(s, [brief(10), sameFaq]).join()).toMatch(/2 questions are the same/);
  });
});

describe("release order", () => {
  const s = { pages: [{ path: "/a/", release: 1 }, { path: "/b/", release: 2 }], releases: [{ n: 1, liveOn: "2026-12-10" }, { n: 2, liveOn: "2026-12-17" }] };

  it("lets release 2 go live releaseEvery days after release 1", () => {
    expect(releaseOrderProblem(s)).toBeNull();
    expect(releaseOrderProblem({ ...s, releases: [s.releases[0], { n: 2, liveOn: "2026-12-16" }] })).toMatch(/before 2026-12-17/);
    expect(releaseOrderProblem({ ...s, releaseEvery: 14 })).toMatch(/before 2026-12-24/);
  });

  it("fails a live release 2 without release 1, and skips sites without releases", () => {
    expect(releaseOrderProblem({ ...s, releases: [s.releases[1]] })).toMatch(/release 1 isn't/);
    expect(releaseOrderProblem({ pages: s.pages })).toBeNull();
    expect(releaseOrderProblem({ ...s, releases: [] })).toBeNull();
  });
});

describe("site-kit audit: release gate", () => {
  const s = { pages: [{ path: "/a/", release: 1 }, { path: "/b/", release: 2 }], releases: [{ n: 1, liveOn: "2026-12-10" }] };

  it("lets a release 2 page exist 7 days after release 1 went live", () => {
    expect(releaseTooEarly(s, "/b/", new Date("2026-12-16T12:00:00Z"))).toMatch(/due 2026-12-17/);
    expect(releaseTooEarly(s, "/b/", new Date("2026-12-17T00:00:00Z"))).toBeNull();
    expect(releaseTooEarly({ ...s, releaseEvery: 14 }, "/b/", new Date("2026-12-20T00:00:00Z"))).toMatch(/due 2026-12-24/);
  });

  it("fails a release 2 page before release 1 is live, and skips sites without releases", () => {
    expect(releaseTooEarly({ ...s, releases: [] }, "/b/")).toMatch(/isn't live yet/);
    expect(releaseTooEarly({ pages: s.pages }, "/b/")).toBeNull();
    expect(releaseTooEarly(s, "/a/")).toBeNull();
  });
});
