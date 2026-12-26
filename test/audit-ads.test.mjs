import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../bin/config.mjs";
import { checkAds } from "../checks/audit/onpage.mjs";

const AD = '<aside data-ad-slot="1" style="--ad-min-mobile: 250px"></aside>';
const TOOL = "<div data-tool>tool</div>";

function problems(html, adAboveTool) {
  const found = [];
  checkAds({ fail: (rule, _url, message) => found.push(`${rule}: ${message}`) }, { url: "/", root: parse(html) }, adAboveTool);
  return found;
}

describe("an ad above the tool", () => {
  it("fails by default", () => {
    expect(DEFAULTS.adAboveTool).toBe(false);
    expect(problems(AD + TOOL)).toEqual(["ads/placement: An ad slot comes before the tool."]);
    expect(problems(TOOL + AD)).toEqual([]);
  });

  it("passes on a site that sets adAboveTool", () => {
    expect(problems(AD + TOOL, true)).toEqual([]);
  });

  it("never lets an ad into the tool, or one without a reserved height", () => {
    expect(problems(`<div data-tool>${AD}</div>`, true)).toEqual(["ads/placement: An ad slot is inside the tool."]);
    expect(problems(`<aside data-ad-slot="1"></aside>${TOOL}`, true)).toEqual(["ads/reserve: Ad slot 1 reserves no height."]);
  });
});
