import { headings, mainText } from "./html.mjs";
import { languageWords } from "./language.mjs";

/** Qualifiers that a searcher adds but a page need not repeat to answer the query. */
const SKIP = new Set("a an and are best can copy do does for free from get how i in is it me my of on online or paste show site the to tool top use website what when where which why with you your".split(" "));
/** Words every page here shares, so they say nothing about which page a phrase belongs to. */
const GENERIC = new Set(["font", "text", "generator", "letter", "style", "type", "fancy", "stylish"]);
const SYNONYMS = { ig: "instagram", insta: "instagram", fb: "facebook", biography: "bio", websites: "website" };
export const KEYWORDS_CHECKED = 10;

const stem = (word) => word.replace(/(ies)$/, "y").replace(/(es|s)$/, "");
export function words(text, lang = "") {
  const { stop, filler } = languageWords(lang);
  const raw = String(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).map((w) => SYNONYMS[w] ?? w);
  return [...new Set(raw.filter((w) => w.length > 1 && !SKIP.has(w) && !stop.has(w) && !filler.has(w)).map(stem))];
}
const topic = (text, lang) => words(text, lang).filter((w) => !GENERIC.has(w));

const covers = (need, have) => need.every((w) => have.has(w));

/** The silo page whose own query is inside this phrase, other than this page: the phrase is that page's to answer. */
function ownerOf(phrase, silo, self, lang) {
  const have = new Set(words(phrase, lang));
  return (silo?.pages ?? []).find((p) => p.path !== self && p.primaryQuery && topic(p.primaryQuery, lang).length > 0 && covers(topic(p.primaryQuery, lang), have)) ?? null;
}

/** A competitor's brand (the first label of its domain) in a keyword makes it that site's navigational query. */
export function brands(briefs) {
  const label = (host) => String(host).replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[./]/)[0].toLowerCase();
  const hosts = [...briefs].flatMap((b) => [...(b.aiInputs?.rankedKeywords ?? []).map((k) => k.url), ...(b.aiInputs?.aiModeCited ?? []), ...(b.aiInputs?.llmCited ?? []).map((c) => c.domain)]);
  return new Set(hosts.filter(Boolean).map(label).filter((l) => l.length > 3));
}

function internalPaths(page, pathOf) {
  return new Set([...page.main.querySelectorAll("a[href]")].map((a) => pathOf(a.getAttribute("href") ?? "")).filter(Boolean));
}

/**
 * What AI answers and the winners' keywords ask of this page (brief.aiInputs, from brief-inputs.mjs): every fan-out
 * question an AI asked and the brief's top ranked keywords by volume (on this page's topic, never a competitor's
 * brand) are covered by an h2 or h3 or by the page's own
 * words. A phrase another silo page owns is covered by a link to that page instead. A difference passes only with
 * Milind's OK in docs/research/serp-decisions.json, keyed like "ai.fanOut.<query>" or "ai.keyword.<keyword>".
 */
export function checkAiInputs(ctx, page, brief, { silo = null, waived = {}, pathOf = (href) => href, brand = brands([brief]) } = {}) {
  const ai = brief.aiInputs;
  if (!ai) return;
  const self = brief.path;
  const text = new Set(words(mainText(page.main), page.lang));
  const heads = headings(page.main).filter((h) => h.level === 2 || h.level === 3).map((h) => new Set(words(h.text, page.lang)));
  const links = internalPaths(page, pathOf);
  const answered = (phrase) => {
    const need = words(phrase, page.lang);
    const owner = ownerOf(phrase, silo, self, page.lang);
    if (owner) return links.has(owner.path) || covers(need, text);
    return covers(need, text) || heads.some((h) => covers(need, h));
  };
  for (const query of ai.fanOut ?? []) {
    if (!waived[`ai.fanOut.${query}`] && !answered(query)) ctx.fail("content/ai-fanout", page.url, `An AI answer asked "${query}", and this page neither covers it nor links to the page that does.`);
  }
  const ranked = ai.rankedKeywords ?? [];
  const mine = new Set(topic(brief.primaryQuery ?? "", page.lang));
  const relevant = (keyword) => !keyword.toLowerCase().split(/\W+/).some((w) => brand.has(w)) && (mine.size === 0 || topic(keyword, page.lang).some((w) => mine.has(w)));
  const keywords = [...ranked].filter((k) => relevant(k.keyword)).sort((a, b) => b.volume - a.volume).slice(0, KEYWORDS_CHECKED);
  for (const { keyword, volume } of keywords) {
    if (!waived[`ai.keyword.${keyword}`] && !answered(keyword)) ctx.fail("content/ai-keyword", page.url, `The top pages also rank for "${keyword}" (${volume}/mo), and this page neither covers it nor links to the page that does.`);
  }
}
