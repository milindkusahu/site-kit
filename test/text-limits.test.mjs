import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copyWords, parsePage } from "../checks/audit/html.mjs";
import { checkLeanContent } from "../checks/audit/lean.mjs";
import { checkBriefs } from "../checks/plan/briefs.mjs";
import { checkTextLimits } from "../checks/plan/text-limits.mjs";
import { createContext } from "../checks/plan/util.mjs";

const rivals = (counts) => counts.map((wordCount, i) => ({ url: `https://rival${i}.com/tool/`, wordCount }));
const GAP = {
  what: "Whether the crop keeps the photo's original resolution",
  missingFrom: ["https://rival0.com/tool/", "https://rival1.com/tool/", "https://rival2.com/tool/"],
  evidence: { source: "gsc", text: "crop photo without losing quality" },
  filledBy: "text",
};

function project(files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "limits-"));
  for (const [rel, value] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof value === "string" ? value : JSON.stringify(value));
  }
  return createContext(dir);
}

/** What the plan says about a tool brief's ceiling (the brief is bare, so other rules fail too and are left out). */
function ceiling(brief) {
  const b = { path: "/crop/", type: "tool", competitors: rivals([800, 900, 1000]), ...brief };
  const ctx = project({ "docs/briefs/crop.json": b });
  checkBriefs(ctx, false, { pages: [{ path: "/crop/", type: b.type }] });
  return ctx.problems.map((p) => p.message).filter((m) => /maxWords|openGaps/.test(m));
}

describe("site-kit plan: room above the median for what the competitors miss", () => {
  it("allows 20% over the median with a whole gap, and not one word more", () => {
    expect(ceiling({ maxWords: 1080, openGaps: [GAP] })).toEqual([]);
    expect(ceiling({ maxWords: 1081, openGaps: [GAP] }).join()).toContain("1080");
  });

  it("allows 100 words where 20% is less", () => {
    const competitors = rivals([200, 300, 400]);
    expect(ceiling({ competitors, maxWords: 400, openGaps: [GAP] })).toEqual([]);
    expect(ceiling({ competitors, maxWords: 401, openGaps: [GAP] }).join()).toContain("400");
  });

  it("isn't moved by one very long competitor", () => {
    expect(ceiling({ competitors: rivals([800, 900, 9000]), maxWords: 1081, openGaps: [GAP] }).join()).toContain("1080");
  });

  it("keeps the median as the ceiling without gaps, and passes a brief from before this", () => {
    expect(ceiling({ maxWords: 901 }).join()).toContain("above the median competitor (900)");
    expect(ceiling({ maxWords: 901, openGaps: [] }).join()).toContain("above the median competitor (900)");
    const old = [{ topic: "browser support", coveredBy: ["https://rival0.com/tool/"], decision: "outline", heading: "Which browsers?" }];
    expect(ceiling({ maxWords: 900, gaps: old })).toEqual([]);
    expect(ceiling({ maxWords: 901, gaps: old }).join()).toContain("above the median competitor (900)");
  });

  it("names the part of a gap that is missing", () => {
    const says = (part) => ceiling({ maxWords: 1000, openGaps: [{ ...GAP, ...part }] }).join();
    expect(says({ what: "resolution" })).toContain("what:");
    expect(says({ missingFrom: GAP.missingFrom.slice(0, 2) })).toContain("missingFrom:");
    expect(says({ missingFrom: [...GAP.missingFrom.slice(0, 2), "https://rival1.com/tool"] })).toContain("missingFrom:");
    expect(says({ missingFrom: [...GAP.missingFrom, "https://nobody.com/"] })).toContain("https://nobody.com/");
    expect(says({ evidence: undefined })).toContain("evidence:");
    expect(says({ evidence: { source: "competitor", text: "they all have it" } })).toContain("evidence:");
    expect(says({ evidence: { source: "gsc", text: " " } })).toContain("evidence:");
    expect(says({ filledBy: "words" })).toContain("filledBy:");
  });

  it("matches a competitor's address with or without www, the slash, or its case", () => {
    expect(ceiling({ maxWords: 1000, openGaps: [{ ...GAP, missingFrom: ["https://WWW.rival0.com/tool", "http://rival1.com/tool/", "https://rival2.com/tool"] }] })).toEqual([]);
  });

  it("gives no extra words to gaps that a feature or an image fills", () => {
    expect(ceiling({ maxWords: 1000, openGaps: [{ ...GAP, filledBy: "feature" }, { ...GAP, filledBy: "image" }] }).join()).toContain("text or table");
    expect(ceiling({ maxWords: 1000, openGaps: [{ ...GAP, filledBy: "feature" }, { ...GAP, filledBy: "table" }] })).toEqual([]);
    expect(ceiling({ maxWords: 900, openGaps: [{ ...GAP, filledBy: "feature" }] })).toEqual([]);
  });

  it("checks a listed gap at or under the median too, and one that isn't an object", () => {
    expect(ceiling({ maxWords: 900, openGaps: [{ ...GAP, evidence: undefined }] }).join()).toContain("evidence:");
    expect(ceiling({ maxWords: 900, openGaps: [null] }).join()).toContain("what:");
    expect(ceiling({ maxWords: 900, openGaps: "resolution" }).join()).toContain("openGaps");
  });
});

describe("site-kit plan: docs/seo/text-limits.json, for pages without a brief", () => {
  const ENTRY = { path: "/crop/", type: "tool", query: "crop photo", competitors: rivals([800, 900, 1000]), maxWords: 900 };
  const says = (entry, more = {}) => {
    const ctx = project({ "docs/seo/text-limits.json": { pages: [].concat(entry) }, ...more });
    checkTextLimits(ctx, [{ b: { path: "/briefed/" } }]);
    return ctx.problems.map((p) => p.message).join("\n");
  };

  it("passes a whole entry with no silo and no briefs, and a site without the file", () => {
    expect(says(ENTRY)).toBe("");
    expect(says({ ...ENTRY, maxWords: 1080, openGaps: [GAP] })).toBe("");
    const none = project({});
    checkTextLimits(none, []);
    expect(none.problems).toEqual([]);
  });

  it("holds the entry to the same ceiling and the same competitor rules as a brief", () => {
    expect(says({ ...ENTRY, maxWords: 901 })).toContain("above the median competitor (900)");
    expect(says({ ...ENTRY, competitors: rivals([900, 900]) })).toContain("at least 3");
    expect(says({ ...ENTRY, competitors: rivals([900, 0, 900]) })).toContain("no words");
    expect(says({ ...ENTRY, maxWords: undefined })).toContain("maxWords");
  });

  it("accepts an entry that only names the main query, and needs that query", () => {
    expect(says({ path: "/crop/", type: "tool", query: "crop photo" })).toBe("");
    expect(says({ ...ENTRY, query: "" })).toContain("query");
    expect(says({ path: "/crop/", type: "tool", query: "crop photo", maxWords: 5000 })).toContain("at least 3");
  });

  it("refuses a page that has a brief, a page twice, another page type, and a file that isn't a list", () => {
    expect(says({ ...ENTRY, path: "/briefed" })).toContain("has a brief");
    expect(says([ENTRY, { ...ENTRY, path: "/crop" }])).toContain("twice");
    expect(says({ ...ENTRY, type: "howto" })).toContain("tool or home");
    const ctx = project({ "docs/seo/text-limits.json": [ENTRY] });
    checkTextLimits(ctx, []);
    expect(ctx.problems.map((p) => p.message).join()).toContain('"pages"');
  });
});

const PROD = "https://example.com";
const TODAY = "2026-12-27";
const RECORD = { path: "/crop/", query: "crop photo", position: 4.2, impressions: 900, clicks: 40, from: "2026-11-27", to: "2026-12-24", readOn: "2026-12-20", words: 700 };

function length({ words = 700, at = "/crop/", type = "tool", brief = { path: "/crop/", primaryQuery: "crop photo", maxWords: 500 }, records = [], unranked, limits, today = TODAY }) {
  const text = Array.from({ length: words }, (_, i) => `word${i}`).join(" ");
  const parsed = parsePage(`<!doctype html><html lang="en"><body><main data-page-type="${type}"><p>${text}</p></main></body></html>`);
  const page = { url: `${PROD}${at}`, ...parsed, type, isContent: true, copy: { text, words } };
  const problems = [];
  const ctx = { fail: (rule, url, message) => problems.push({ rule, message }), mapper: { pathOf: (u) => new URL(u).pathname, isInternal: () => true } };
  checkLeanContent(ctx, [page], new Map(brief ? [[brief.path, brief]] : []), { limits, records, unranked, today });
  return problems.filter((p) => p.rule === "content/tool-length").map((p) => p.message).join();
}

describe("content/tool-length: a page in the top 10 keeps its text", () => {
  it("passes a page over its limit with a fresh record, up to the words it had", () => {
    expect(length({})).toContain("the limit is 500");
    expect(length({ records: [RECORD] })).toBe("");
    expect(length({ records: [RECORD], words: 701 })).toContain("grew");
    expect(length({ records: [RECORD], at: "/crop" })).toBe("");
  });

  it("runs out after 60 days", () => {
    const on = (today) => length({ records: [{ ...RECORD, readOn: "2026-10-28" }], today });
    expect(on("2026-12-27")).toBe("");
    expect(on("2026-12-28")).toContain("ran out");
    expect(on("2026-10-26")).toContain("can't be used");
  });

  it("counts position 10.0 as the top 10 and nothing after it", () => {
    expect(length({ records: [{ ...RECORD, position: 10 }] })).toBe("");
    expect(length({ records: [{ ...RECORD, position: 10.1 }] })).toContain("lost its place");
  });

  it("needs a record for this page and its main query, whole", () => {
    expect(length({ records: [{ ...RECORD, path: "/other/" }] })).toContain("the limit is 500");
    expect(length({ records: [{ ...RECORD, query: "photo editor" }] })).toContain("another query");
    for (const part of ["position", "readOn", "words", "impressions"]) expect(length({ records: [{ ...RECORD, [part]: undefined }] })).toContain("can't be used");
    expect(length({ records: [{ ...RECORD, impressions: 29 }] })).toContain("can't be used");
  });

  it("does not cover a translation of the page, which keeps the 1,000 words it had", () => {
    expect(length({ records: [RECORD], at: "/es/crop/", words: 1000 })).toBe("");
    expect(length({ records: [RECORD], at: "/es/crop/", words: 1001 })).toContain("the limit is 1000");
  });
});

describe("site-kit audit: a page whose place isn't known yet waits at the words it has", () => {
  const READING = { path: "/crop/", query: "crop photo", impressions: 12, from: "2026-11-27", to: "2026-12-24", readOn: TODAY, words: 700 };
  const waits = (change = {}, page = {}) => length({ unranked: [{ ...READING, ...change }], ...page });

  it("passes over the limit, up to the words it had, also with no impressions at all", () => {
    expect(waits()).toBe("");
    expect(waits({ impressions: 0 })).toBe("");
    expect(waits({}, { words: 701 })).toContain("grew");
  });

  it("fails without a reading, and with one for another page or query", () => {
    expect(length({})).toContain("the limit is 500");
    expect(waits({ path: "/other/" })).toContain("the limit is 500");
    expect(waits({ query: "photo editor" })).toContain("another query");
  });

  it("refuses a reading that shows enough to place the page, or isn't whole", () => {
    for (const change of [{ impressions: 30 }, { impressions: undefined }, { impressions: -1 }, { words: undefined }, { readOn: undefined }, { readOn: "2099-01-01" }]) expect(waits(change)).toContain("can't be used");
  });

  it("runs out after 60 days", () => {
    expect(waits({ readOn: "2026-10-28" }, { today: "2026-12-27" })).toBe("");
    expect(waits({ readOn: "2026-10-28" }, { today: "2026-12-28" })).toContain("ran out");
  });

  it("never outranks a record that says the page lost its place", () => {
    expect(waits({}, { records: [{ ...RECORD, position: 25 }] })).toContain("lost its place");
  });
});

describe("content/tool-length: a limit from docs/seo/text-limits.json", () => {
  const limits = [{ path: "/crop/", type: "tool", query: "crop photo", maxWords: 600 }];
  it("holds a page without a brief to it, a home page too, and takes a record for its query", () => {
    expect(length({ brief: null, limits })).toContain("the limit is 600");
    expect(length({ brief: null, limits: [{ path: "/", type: "home", query: "crop", maxWords: 600 }], at: "/", type: "home" })).toContain("the limit is 600");
    expect(length({ brief: null, limits, records: [RECORD] })).toBe("");
  });

  it("keeps the 1,000 for a page whose entry only names its query", () => {
    const named = [{ path: "/crop/", type: "tool", query: "crop photo" }];
    expect(length({ brief: null, limits: named, words: 1000 })).toBe("");
    expect(length({ brief: null, limits: named, words: 1200 })).toContain("the limit is 1000");
    expect(length({ brief: null, limits: named, words: 1200, records: [{ ...RECORD, words: 1200 }] })).toBe("");
  });
});

describe("site-kit words --own", () => {
  it("leaves out a table of files, and keeps one that links to the site's own pages", () => {
    const table = (href) => `<main><p>Two words</p><table><tbody><tr><td>Port one</td><td><a href="${href}">Download</a></td></tr></tbody></table></main>`;
    expect(copyWords(table("https://dl.example.net/1/"), PROD)).toBe(2);
    expect(copyWords(table(`${PROD}/download/1/`), PROD)).toBe(5);
  });
});
