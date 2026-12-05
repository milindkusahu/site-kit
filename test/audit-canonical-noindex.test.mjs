import { describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkHead } from "../checks/audit/technical.mjs";

function collect() {
  const problems = [];
  const ctx = { productionUrl: (u) => u, fail: (rule, url, message) => problems.push({ rule, url, message }) };
  return { problems, ctx };
}

const page = (url, inner) => ({ url, ...parsePage(`<html lang="en"><head>${inner}</head><body></body></html>`) });
const canonicalProblems = (p) => p.filter((x) => x.rule === "tech/canonical");

describe("audit canonical on noindex pages", () => {
  it("still fails an indexable page that canonicalises elsewhere", () => {
    const { ctx, problems } = collect();
    checkHead(ctx, page("https://example.com/log/page/2/", '<link rel="canonical" href="https://example.com/log/">'));
    expect(canonicalProblems(problems)).toHaveLength(1);
  });

  it("lets a noindex page canonicalise to another page", () => {
    const { ctx, problems } = collect();
    checkHead(ctx, page("https://example.com/log/page/2/", '<meta name="robots" content="noindex, follow"><link rel="canonical" href="https://example.com/log/">'));
    expect(canonicalProblems(problems)).toEqual([]);
  });

  it("still fails a noindex page with no canonical or a relative one", () => {
    const { ctx, problems } = collect();
    checkHead(ctx, page("https://example.com/a/", '<meta name="robots" content="noindex">'));
    checkHead(ctx, page("https://example.com/b/", '<meta name="robots" content="noindex"><link rel="canonical" href="/b/">'));
    expect(canonicalProblems(problems)).toHaveLength(2);
  });
});
