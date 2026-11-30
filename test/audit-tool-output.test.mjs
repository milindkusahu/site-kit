import { describe, expect, it } from "vitest";
import { mainText, paragraphs, parsePage } from "../checks/audit/html.mjs";
import { checkCopy } from "../checks/audit/onpage.mjs";

function page(body) {
  return { url: "http://x/", main: parsePage(`<html><body><main>${body}</main></body></html>`).main };
}

function copyProblems(body) {
  const problems = [];
  const ctx = { fail: (rule) => problems.push(rule) };
  checkCopy(ctx, page(body));
  return problems;
}

describe("audit copy skips tool output", () => {
  it("does not read a tool's rows or controls as page copy", () => {
    const body = `<h1>Small text generator</h1><p>Type once and copy.</p><div data-tool><ul><li>— small —</li></ul><select><option>Any app</option></select></div>`;
    expect(copyProblems(body)).toEqual([]);
    expect(mainText(page(body).main)).not.toContain("Any app");
  });

  it("does not read <template> contents as page copy", () => {
    const body = `<p>Real copy here.</p><template><p>Press Ctrl+C to copy — now.</p></template>`;
    expect(copyProblems(body)).toEqual([]);
    expect(paragraphs(page(body).main)).toEqual(["Real copy here."]);
  });

  it("still fails an em dash in the copy around the tool", () => {
    expect(copyProblems(`<p>Copy — paste.</p><div data-tool><p>Rows</p></div>`)).toEqual(["content/em-dash"]);
  });
});
