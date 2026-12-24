// The audit reads page text in English word lists. A site whose main language is Indonesian (rulercm.com,
// 2026-12-25) got no FAQ, steps or definition from its headings, and "cm ke inci" passed for "inci ke cm".
import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import { checkAiInputs } from "../checks/audit/ai-inputs.mjs";
import { detectBlocks } from "../checks/audit/blocks.mjs";
import { checkBrief } from "../checks/audit/content.mjs";
import { checkNearDuplicateTitles, titleKey } from "../checks/audit/onpage.mjs";

function run(check) {
  const failures = [];
  check({ fail: (rule, url, message) => failures.push({ rule, message }) });
  return failures;
}
const pageOf = (html, lang) => {
  const root = parse(`<html lang="${lang}"><body><main>${html}</main></body></html>`);
  return { url: "https://x.test/", root, main: root.querySelector("main"), lang, type: "tool", copy: { words: 500, paragraphs: [] }, title: "", h1: "" };
};

describe("content blocks from Indonesian headings", () => {
  const kinds = (...headings) => detectBlocks({ headings, lang: "id" });
  it("finds each kind", () => {
    expect(kinds("Pertanyaan yang sering diajukan")).toEqual(["faq"]);
    expect(kinds("Pertanyaan umum")).toEqual(["faq"]);
    expect(kinds("Cara menggunakan penggaris online")).toEqual(["steps"]);
    expect(kinds("Bagaimana cara mengukur di layar HP?")).toEqual(["steps"]);
    expect(kinds("Apa itu penggaris online?")).toEqual(["definition"]);
    expect(kinds("Perbedaan cm dan inci")).toEqual(["comparison"]);
    expect(kinds("Contoh penggunaan")).toEqual(["examples"]);
  });
  it("still reads the English words Indonesian pages use", () => {
    expect(kinds("FAQ", "Penggaris vs meteran")).toEqual(["faq", "comparison"]);
  });
  it("doesn't take 'how it works' or 'by means of' for steps", () => {
    expect(kinds("Cara kerja penggaris online", "Mengukur dengan cara manual", "Secara akurat")).toEqual([]);
  });
  it("takes the page's full language tag, and changes nothing for another language", () => {
    expect(detectBlocks({ headings: ["Apa itu penggaris?"], lang: "id-ID" })).toEqual(["definition"]);
    expect(detectBlocks({ headings: ["Cara lavada con jabón", "Contoh"], lang: "es" })).toEqual([]);
    expect(detectBlocks({ headings: ["Cara menggunakan penggaris"] })).toEqual([]);
  });
});

describe("Indonesian titles", () => {
  it("keeps the direction of a conversion", () => {
    expect(titleKey("Konversi cm ke inci", "id")).not.toBe(titleKey("Konversi inci ke cm", "id"));
    expect(titleKey("Ubah PNG menjadi JPG", "id")).toBe(titleKey("Ubah PNG ke JPG", "id"));
  });
  it("drops function words, as in English", () => {
    expect(titleKey("Cara mengukur dengan penggaris", "id")).toBe(titleKey("Mengukur penggaris", "id"));
    expect(titleKey("cm ke inci", "en")).toBe(titleKey("inci ke cm", "en"));
  });
  it("reads each page in its own language", () => {
    const pages = ["Konversi cm ke inci", "Konversi inci ke cm"].map((title, i) => ({ url: `https://x.test/${i}`, title, lang: "id" }));
    expect(run((ctx) => checkNearDuplicateTitles(ctx, pages))).toEqual([]);
  });
});

describe("Indonesian questions", () => {
  const brief = (q) => ({ questions: [{ q }], originalData: [], images: [] });
  const asked = (q, heading, lang = "id") => run((ctx) => checkBrief(ctx, pageOf(`<h2>${heading}</h2>`, lang), brief(q))).filter((f) => f.rule === "content/question").length;
  it("are answered by a heading with the same topic words, not the same function words", () => {
    expect(asked("Bagaimana cara mengkalibrasi penggaris?", "Kalibrasi: mengkalibrasi penggaris")).toBe(0);
    expect(asked("Apa itu mistar?", "Apa itu inci?")).toBe(1);
  });
  it("fan-out queries need their topic words only", () => {
    const page = pageOf("<h2>Mengukur benda</h2><p>Mengukur benda pada layar HP.</p>", "id");
    const ai = (q) => run((ctx) => checkAiInputs(ctx, page, { path: "/", primaryQuery: "penggaris online", aiInputs: { fanOut: [q] } })).length;
    expect(ai("bagaimana cara mengukur benda dengan layar")).toBe(0);
    expect(ai("bagaimana cara mengukur kertas")).toBe(1);
  });
});
