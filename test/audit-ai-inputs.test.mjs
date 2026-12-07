import { describe, expect, it } from "vitest";
import { checkAiInputs, words } from "../checks/audit/ai-inputs.mjs";
import { parsePage } from "../checks/audit/html.mjs";

const silo = { pages: [{ path: "/", primaryQuery: "font generator" }, { path: "/cursive-font-generator/", primaryQuery: "cursive font generator" }] };
const brief = {
  path: "/",
  primaryQuery: "font generator",
  aiInputs: {
    fanOut: ["how to use custom fonts on instagram", "best cursive font generator to copy and paste"],
    rankedKeywords: [{ keyword: "cursive font generator", volume: 49500 }, { keyword: "ig font generator", volume: 18100 }, { keyword: "tiny", volume: 10 }],
  },
};

function run(html, waived = {}) {
  const { main } = parsePage(`<html><body><main>${html}</main></body></html>`);
  const failures = [];
  const ctx = { fail: (rule, url, message) => failures.push({ rule, message }) };
  checkAiInputs(ctx, { url: "https://x.test/", main }, brief, { silo, waived });
  return failures;
}

describe("AI answers and the winners' keywords in the audit", () => {
  it("passes a page that covers each question and keyword, or links to the page that owns it", () => {
    const html = `<h1>Font generator</h1><h2>How do you use custom fonts on Instagram?</h2><p>Paste them in your IG bio with this font generator.</p><p>For cursive, open <a href="/cursive-font-generator/">the cursive page</a>.</p><p>Tiny text too.</p>`;
    expect(run(html)).toEqual([]);
  });

  it("fails what is neither covered nor linked, each with its own rule", () => {
    const failures = run("<h1>Font generator</h1><p>Type once.</p>");
    expect(failures.map((f) => f.rule).sort()).toEqual(["content/ai-fanout", "content/ai-fanout", "content/ai-keyword", "content/ai-keyword", "content/ai-keyword"]);
  });

  it("skips what Milind waived", () => {
    const html = `<h1>Font generator</h1><h2>How do you use custom fonts on Instagram?</h2><p>IG font generator, tiny. <a href="/cursive-font-generator/">Cursive</a>.</p>`;
    expect(run(html, {})).toEqual([]);
    expect(run("<p>tiny</p>", { "ai.fanOut.how to use custom fonts on instagram": "no", "ai.fanOut.best cursive font generator to copy and paste": "no", "ai.keyword.cursive font generator": "no", "ai.keyword.ig font generator": "no" })).toEqual([]);
  });

  it("ignores qualifiers a searcher adds, folds plurals and expands shorthand", () => {
    expect(words("Best free fonts to copy and paste online")).toEqual(["font"]);
    expect(words("ig font generator")).toEqual(["instagram", "font", "generator"]);
  });

  it("skips a competitor's brand and keywords on another topic", () => {
    const local = { path: "/bold-text-generator/", primaryQuery: "bold text generator", aiInputs: { fanOut: [], rankedKeywords: [{ keyword: "yaytext bold text generator", volume: 1000, url: "https://yaytext.com/bold/" }, { keyword: "shaky text", volume: 140, url: "https://a.com/" }, { keyword: "bold text generator fb", volume: 4400, url: "https://b.com/" }] } };
    const { main } = parsePage("<html><body><main><h1>Bold text</h1><p>A bold text generator for Facebook.</p></main></body></html>");
    const failures = [];
    checkAiInputs({ fail: (rule, url, message) => failures.push(message) }, { url: "https://x.test/bold-text-generator/", main }, local, { silo });
    expect(failures).toEqual([]);
  });
});
