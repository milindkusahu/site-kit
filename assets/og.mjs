import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// One 1200 x 630 share card per page, drawn by the site's own designed layout.
// The layout module exports `cards` (each with a `slug`) and `html(card)`, a whole HTML document.
// Each card's HTML is written next to the layout as <slug>.html, so relative URLs (fonts, photos)
// resolve from the layout's folder and the source of every card can be committed and reviewed.
// Existing <slug>.html and <slug>.png files are overwritten; files of a card dropped from `cards` are left alone.
export const CARD = { width: 1200, height: 630 };
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export function cardProblems(layout) {
  if (typeof layout?.html !== "function") return ["The layout module must export html(card), returning the card's whole HTML document."];
  if (!Array.isArray(layout.cards) || layout.cards.length === 0) return ["The layout module must export cards: one entry per page, each with a slug."];
  const seen = new Set();
  const problems = [];
  for (const [i, card] of layout.cards.entries()) {
    const slug = card?.slug;
    if (typeof slug !== "string" || !SLUG.test(slug)) problems.push(`Card ${i + 1} has slug ${JSON.stringify(slug)}: use lowercase letters, digits and dashes, like "square-crop".`);
    else if (seen.has(slug)) problems.push(`Two cards share the slug "${slug}". Each page gets its own card.`);
    else seen.add(slug);
  }
  return problems;
}

const reason = (error) => (error instanceof Error ? error.message : String(error));

async function launch() {
  const playwright = await import("@playwright/test").catch((error) => {
    throw new Error(`site-kit og renders with Playwright's Chromium: add @playwright/test to the project. (${reason(error)})`);
  });
  return playwright.chromium.launch().catch((error) => {
    throw new Error(`site-kit og could not start Chromium: run "bunx playwright install chromium". (${reason(error)})`);
  });
}

async function shoot(page, { layout, layoutDir, outDir }, card) {
  const source = path.join(layoutDir, `${card.slug}.html`);
  writeFileSync(source, layout.html(card));
  await page.goto(pathToFileURL(source).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(outDir, `${card.slug}.png`), type: "png" });
}

export async function renderCards(options) {
  const { layout, outDir } = options;
  const problems = cardProblems(layout);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  mkdirSync(outDir, { recursive: true });
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: CARD });
    for (const card of layout.cards) {
      await shoot(page, options, card).catch((error) => {
        throw new Error(`Card "${card.slug}": ${reason(error)}`);
      });
    }
  } finally {
    await browser.close();
  }
  return layout.cards.map((card) => card.slug);
}
