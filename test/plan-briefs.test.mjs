import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkBriefs } from "../checks/plan/briefs.mjs";
import { createContext } from "../checks/plan/util.mjs";

function zeroWordProblems(counts) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "briefs-"));
  mkdirSync(path.join(dir, "docs", "briefs"), { recursive: true });
  const competitors = counts.map((wordCount, i) => ({ url: `https://example.com/${i}/`, wordCount }));
  writeFileSync(path.join(dir, "docs", "briefs", "tool.json"), JSON.stringify({ path: "/tool/", type: "tool", minWords: 900, competitors }));
  const ctx = createContext(dir);
  checkBriefs(ctx, false, { pages: [{ path: "/tool/", type: "tool" }] });
  return JSON.stringify(ctx.problems).match(/has no words/g) ?? [];
}

describe("site-kit plan: brief competitors", () => {
  it("fails a competitor with 0 words or a negative count", () => {
    expect(zeroWordProblems([800, 0, 900])).toHaveLength(1);
    expect(zeroWordProblems([0, -1, 0])).toHaveLength(3);
  });

  it("accepts competitors that were really read", () => {
    expect(zeroWordProblems([1, 800, 900])).toHaveLength(0);
  });
});

function planProblems(briefs, pages) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "briefs-"));
  mkdirSync(path.join(dir, "docs", "briefs"), { recursive: true });
  briefs.forEach((b, i) => writeFileSync(path.join(dir, "docs", "briefs", `b${i}.json`), JSON.stringify(b)));
  const ctx = createContext(dir);
  checkBriefs(ctx, false, { pages });
  return ctx.problems.map((p) => p.message);
}
const competitors = [600, 700, 800].map((wordCount, i) => ({ url: `https://example.com/${i}/`, wordCount }));
const TOOL = { path: "/trim/", type: "tool" };
const guide = (n, extra = {}) => ({ path: `/guides/g${n}/`, type: "howto", competitors, minWords: 700, servesTool: "/trim/", internalLinks: [{ to: "/trim/", anchor: "open the video trimmer" }], approved: { on: "2026-12-14", by: "plan-judge j-12" }, ...extra });
const guidePages = (n) => [TOOL, ...Array.from({ length: n }, (_, i) => ({ path: `/guides/g${i}/`, type: "howto" }))];

describe("site-kit plan: lean tool pages", () => {
  it("needs maxWords at or under the median competitor, not minWords", () => {
    expect(planProblems([{ ...TOOL, competitors }], [TOOL]).join()).toContain("maxWords");
    expect(planProblems([{ ...TOOL, competitors, maxWords: 900 }], [TOOL]).join()).toContain("above the median competitor (700)");
    const ok = planProblems([{ ...TOOL, competitors, maxWords: 650 }], [TOOL]).join();
    expect(ok).not.toContain("maxWords");
    expect(ok).not.toContain("minWords");
  });
});

describe("site-kit plan: guides serve a tool and are approved", () => {
  it("fails a guide with no servesTool, a servesTool that isn't a tool, or no link to it", () => {
    expect(planProblems([guide(0, { servesTool: undefined })], guidePages(1)).join()).toContain("servesTool");
    expect(planProblems([guide(0, { servesTool: "/guides/g0/" })], guidePages(1)).join()).toContain("isn't a tool page");
    expect(planProblems([guide(0, { internalLinks: [] })], guidePages(1)).join()).toContain("internalLinks has no link to /trim/");
  });

  it("fails a guide with no approval", () => {
    expect(planProblems([guide(0, { approved: undefined })], guidePages(1)).join()).toContain("approved");
  });

  it("allows 2 guides per tool, not 3", () => {
    const msgs = (n) => planProblems(Array.from({ length: n }, (_, i) => guide(i)), guidePages(n)).filter((m) => m.includes("guides serve /trim/"));
    expect(msgs(2)).toEqual([]);
    expect(msgs(3)).toHaveLength(1);
  });
});
