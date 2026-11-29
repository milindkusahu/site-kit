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
