import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkConsolidated } from "../checks/plan/design.mjs";
import { createContext } from "../checks/plan/util.mjs";

function problems(sections, siloPages) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "home-"));
  mkdirSync(path.join(dir, "docs", "design", "final"), { recursive: true });
  const consolidated = { canvas: "https://claude.ai/x", localCopy: "docs/design/final", directions: ["a", "b"], takes: ["hero from a"], approvedOn: "2026-12-14", homepage: { sections, toolAboveFoldMobile: true }, adSlots: [{ id: "s1", placement: "below-tool", minHeightMobile: 250, minHeightDesktop: 90 }] };
  writeFileSync(path.join(dir, "docs", "design", "consolidated.json"), JSON.stringify(consolidated));
  writeFileSync(path.join(dir, "docs", "silo.json"), JSON.stringify({ pages: siloPages }));
  const ctx = createContext(dir);
  checkConsolidated(ctx, true);
  return ctx.problems.map((p) => p.message);
}
const BASE = ["hero-tool", "result", "how-it-works", "faq", "author"];
const TOOL_SITE = [{ path: "/", type: "home" }, { path: "/crop/", type: "tool" }];

describe("homepage sections: a guides hub only where there are guides (lean content, 3.0.2)", () => {
  it("passes a lean tool site with no guides and no guides hub", () => {
    expect(problems(BASE, TOOL_SITE)).toEqual([]);
  });

  it("still needs the guides hub once the silo plans a guide", () => {
    expect(problems(BASE, [...TOOL_SITE, { path: "/guides/how/", type: "howto" }]).join()).toContain('missing "guides-hub"');
    expect(problems([...BASE, "guides-hub"], [...TOOL_SITE, { path: "/guides/how/", type: "howto" }])).toEqual([]);
  });

  it("keeps every other required section", () => {
    expect(problems(["hero-tool", "result", "how-it-works", "author"], TOOL_SITE).join()).toContain('missing "faq"');
  });
});
