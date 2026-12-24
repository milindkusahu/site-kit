import { languageWords } from "./language.mjs";

// Content block kinds a page can have. The workflow plugin's serp-semantics.mjs counts them on the pages that rank
// (from their headings and, when measured in a browser, their structure); the audit finds them on ours. One
// definition for both, so a brief never asks for a block the audit can't see.
export const BLOCKS = {
  faq: { say: "an FAQ section", heading: /\b(faqs?|frequently asked|common questions)\b/i, selector: "details", min: 3 },
  steps: { say: "how-to steps", heading: /\b(how to|step \d|steps)\b/i, selector: "[data-step], ol > li", min: 2 },
  comparison: { say: "a comparison", heading: /\b(vs\.?|versus|compared?|comparison|difference)\b/i },
  examples: { say: "examples or use cases", heading: /\b(examples?|use cases?|ideas|where (to|you can|can you) use)\b/i },
  definition: { say: "a what-is explanation", heading: /^(what (is|are)|what does)\b/i },
  table: { say: "a table", selector: "table", min: 1 },
  video: { say: "a video", selector: "video, iframe[src*='youtube'], iframe[src*='vimeo']", min: 1 },
  tabs: { say: "tabs that switch the styles or examples (a tab gallery)", selector: "[role=tablist]", min: 1 },
};

/** Kinds present, from heading texts (in English or the page's language) and element counts per kind (counts[kind] is compared with that kind's min). */
export function detectBlocks({ headings = [], counts = {}, lang = "" }) {
  const local = languageWords(lang).blocks;
  return Object.keys(BLOCKS).filter((kind) => {
    const block = BLOCKS[kind];
    if ([block.heading, local[kind]].some((re) => re && headings.some((h) => re.test(h.trim())))) return true;
    return block.min !== undefined && (counts[kind] ?? 0) >= block.min;
  });
}

/** Counts per kind on a parsed page (node-html-parser), for the kinds that have a selector. */
export function countBlocks(main) {
  return Object.fromEntries(Object.entries(BLOCKS).filter(([, b]) => b.selector).map(([kind, b]) => [kind, main.querySelectorAll(b.selector).length]));
}
