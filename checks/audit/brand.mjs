import sharp from "sharp";
import { GENERIC_MARKER } from "../../assets/icons.mjs";
import { fetchRaw } from "./fetch.mjs";
import { isNoindex, meta } from "./html.mjs";

// Brand images a visitor sees outside the page: the tab icon and the card a share link unfurls into.
// The kit's own placeholders (an initial, a text-only card) carry GENERIC_MARKER. Like `[Replace:` text, a placeholder
// fails with --launch: Step 1 and every deploy run it, so no site gets past its foundation or goes live with one.

const SHARE_TAGS = ["og:title", "og:description", "og:url", "og:image", "og:image:alt", "og:image:width", "og:image:height", "og:logo"];

export function checkBrandHead(ctx, { root, url }) {
  const svg = root.querySelector('link[rel~="icon"][type="image/svg+xml"]');
  if (!svg) ctx.fail("tech/favicon", url, 'No SVG favicon link. Add <link rel="icon" href="/favicon.svg" type="image/svg+xml">: site-kit 1.43.0+ puts the 16 px cut inside it, so linking it never costs the small icon.');
  for (const tag of SHARE_TAGS) if (!meta(root, `meta[property="${tag}"]`)) ctx.fail("brand/og-tags", url, `No ${tag} meta.`);
}

export async function checkSvgFavicon(ctx) {
  const res = await fetchRaw(new URL("/favicon.svg", ctx.base).href);
  if (res.status !== 200 || !res.type.includes("image/svg+xml")) return ctx.fail("tech/favicon", "/favicon.svg", `/favicon.svg returned ${res.status} ${res.type}, want 200 image/svg+xml.`);
  if (ctx.launch && res.body.includes(GENERIC_MARKER)) ctx.fail("brand/generic-icon", "/favicon.svg", "The favicon is site-kit's placeholder initial. Design the mark in the design gate and set icon (and icon16) in site-kit.config.json.");
  return undefined;
}

async function imageFacts(url) {
  const response = await fetch(url, { headers: { "User-Agent": "workflow-site-audit" } });
  const type = response.headers.get("content-type") ?? "";
  if (response.status !== 200 || !type.startsWith("image/")) return { error: `returned ${response.status} ${type}` };
  const bytes = Buffer.from(await response.arrayBuffer());
  const { width, height } = await sharp(bytes).metadata();
  return { width, height, generic: bytes.includes(GENERIC_MARKER) };
}

function shareImages(pages) {
  const byImage = new Map();
  for (const page of pages) {
    const image = !isNoindex(page) && meta(page.root, 'meta[property="og:image"]');
    if (image) byImage.set(image, [...(byImage.get(image) ?? []), page.url]);
  }
  return byImage;
}

async function checkShareImage(ctx, image, urls) {
  const facts = await imageFacts(ctx.mapper.toLocal(image));
  if (facts.error) return ctx.fail("brand/og-image", image, `The share image ${facts.error}.`);
  if (facts.width !== 1200 || facts.height !== 630) ctx.fail("brand/og-image", image, `The share image is ${facts.width} x ${facts.height}, want 1200 x 630.`);
  if (ctx.launch && facts.generic) ctx.fail("brand/og-generic", image, "The share image is site-kit's placeholder text card. Design the card in the design gate (ogCard, or a card per page).");
  if (ctx.launch && urls.length > 1) ctx.fail("brand/og-shared", image, `${urls.length} indexable pages share one share image (${urls.slice(0, 3).join(", ")}${urls.length > 3 ? ", ..." : ""}). Give each page its own card, drawn from the designed template with that page's own content.`);
  return undefined;
}

export async function checkShareImages(ctx, pages) {
  for (const [image, urls] of shareImages(pages)) await checkShareImage(ctx, image, urls);
}
