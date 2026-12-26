import { chromium } from "@playwright/test";
import { follow } from "./audit/fetch.mjs";
import { copyWords } from "./audit/html.mjs";

// Competitor word counts for briefs (maxWords sits at or under the median competitor). Each page is rendered in a
// browser first, so a tool built with JavaScript isn't read as empty, and counted with the same rule
// content/tool-length uses on the site's own pages. DataForSEO's parse counted about half the words (2026-12-21).

const urls = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (urls.length === 0) {
  process.stderr.write("Usage: site-kit words [--own] <url> [url ...]  render each page and print its words of copy, as content/tool-length counts them\n");
  process.exit(1);
}

// --own: one of the site's own live pages, read as the audit reads it (its HTML, not a rendered page), so the count is the audit's.
async function ownPage(url) {
  const res = await follow(url);
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  return { url: res.url, wordCount: copyWords(res.body, new URL(res.url).origin), countedWith: "site-kit words --own" };
}
if (process.argv.includes("--own")) {
  for (const url of urls) {
    const row = await ownPage(url).catch((error) => ({ url, error: error.message.split("\n")[0] }));
    if (row.error) process.exitCode = 1;
    process.stdout.write(`${JSON.stringify(row)}\n`);
  }
  process.exit();
}

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const url of urls) {
  const page = await browser.newPage();
  try {
    const response = await page.goto(url, { waitUntil: "load", timeout: 45000 });
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    const status = response?.status() ?? 0;
    if (status >= 400) throw new Error(`HTTP ${status}`);
    process.stdout.write(`${JSON.stringify({ url, wordCount: copyWords(await page.content()), countedWith: "site-kit words" })}\n`);
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ url, error: error.message.split("\n")[0] })}\n`);
    process.exitCode = 1;
  }
  await page.close();
}
await browser.close();
