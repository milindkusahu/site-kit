import { describe, expect, it } from "vitest";
import { checkNearDuplicateTitles, titleKey } from "../checks/audit/onpage.mjs";

function run(titles) {
  const problems = [];
  const ctx = { fail: (rule, url, message) => problems.push({ rule, url, message }) };
  checkNearDuplicateTitles(ctx, titles.map((title, i) => ({ url: `https://x.test/p${i}`, title })));
  return problems;
}

describe("near-duplicate titles", () => {
  it("ignores word order, case, punctuation and stop words", () => {
    expect(titleKey("PNG to JPG Converter")).toBe(titleKey("Converter: png to jpg!"));
    expect(titleKey("The Best Font Generator")).toBe(titleKey("font generator best"));
  });

  it("keeps conversion direction", () => {
    expect(titleKey("PNG to JPG")).not.toBe(titleKey("JPG to PNG"));
    expect(titleKey("Convertir PNG a JPG")).not.toBe(titleKey("Convertir JPG a PNG"));
    expect(titleKey("A vs B")).not.toBe(titleKey("B vs A"));
  });

  it("keeps conversion direction in Portuguese", () => {
    // quickvideocutter.com, 2026-12-23: two opposite converters failed as one title.
    expect(run(["Converter MP4 para MOV sem perda | Site", "Converter MOV para MP4 sem perda | Site", "Crop | Site"])).toEqual([]);
    expect(run(["Converter MP4 para MOV | Site", "MP4 para MOV: converter | Site", "Crop | Site"])).toHaveLength(1);
  });

  it("keeps direction after a leading how-to", () => {
    expect(titleKey("How to Convert PNG to JPG")).not.toBe(titleKey("How to Convert JPG to PNG"));
    expect(titleKey("Cómo convertir PNG a JPG")).not.toBe(titleKey("Cómo convertir JPG a PNG"));
    expect(run(["How to Convert PNG to JPG | Site", "How to Convert JPG to PNG | Site", "Crop | Site"])).toEqual([]);
    expect(run(["PNG to JPG Converter | Site", "Converter: PNG to JPG | Site", "Crop | Site"])).toHaveLength(1);
  });

  it("flags two pages with the same words", () => {
    const problems = run(["PNG to JPG Converter | Site", "Converter png to jpg | Site", "Resize Photos | Site"]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ rule: "onpage/near-duplicate-title", url: "https://x.test/p1" });
    expect(problems[0].message).toContain("https://x.test/p0");
  });

  it("passes opposite directions and different words", () => {
    expect(run(["PNG to JPG | Site", "JPG to PNG | Site", "PNG to WebP | Site"])).toEqual([]);
  });

  it("removes the shared site-name suffix", () => {
    expect(run(["Resize Photos | Acme", "Crop | Acme", "Rotate | Acme", "Photos Resize"])).toHaveLength(1);
    expect(run(["Resize Photos | Acme", "Photos Resize | Other", "Crop | Acme"])).toHaveLength(0);
  });

  it("leaves exact duplicates to onpage/duplicate-title", () => {
    expect(run(["Resize Photos", "Resize Photos"])).toEqual([]);
  });
});
