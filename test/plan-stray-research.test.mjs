import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkStrayResearch, seedMatches } from "../checks/plan/stray.mjs";
import { createContext } from "../checks/plan/util.mjs";

const inventory = { topics: [{ keyword: "cursive font generator" }, { keyword: "copy and paste fonts" }] };

function problemsFor(files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "stray-"));
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), JSON.stringify(data));
  }
  const ctx = createContext(dir);
  checkStrayResearch(ctx, inventory);
  return ctx.problems.map((p) => p.file);
}

describe("site-kit plan: research from another site", () => {
  it("fails a keyword file whose seeds match nothing in the inventory", () => {
    expect(problemsFor({ "research/keyword-planner/merge-jpg.json": { seeds: ["merge jpg", "combine jpg"] } })).toEqual(["research/keyword-planner/merge-jpg.json"]);
  });

  it("accepts a file when one seed is an inventory keyword, in any word order", () => {
    expect(problemsFor({ "research/keyword-planner/fonts.json": { seeds: ["merge jpg", "font generator cursive"] } })).toEqual([]);
  });

  it("also looks in docs/research and ignores files without seeds", () => {
    const files = { "docs/research/raw/x.json": { seeds: ["circle crop image"] }, "docs/research/raw/y.json": { tasks: [] } };
    expect(problemsFor(files)).toEqual(["docs/research/raw/x.json"]);
  });

  it("matches a seed only when all its words are in one keyword", () => {
    const sets = [new Set(["copy", "and", "paste", "fonts"])];
    expect(seedMatches("paste fonts", sets)).toBe(true);
    expect(seedMatches("paste images", sets)).toBe(false);
    expect(seedMatches("", sets)).toBe(false);
  });
});
