import { pageAlternates } from "./alternates.js";
import { indexable } from "./pages.js";
import { siteUrl } from "./url.js";
function escapeXml(value) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function urlExtras(site, page) {
    const links = pageAlternates(site, page).map((a) => `\n    <xhtml:link rel="alternate" hreflang="${escapeXml(a.hreflang)}" href="${escapeXml(a.href)}"/>`);
    const images = (page.images ?? []).map((src) => `\n    <image:image><image:loc>${escapeXml(siteUrl(site, src))}</image:loc></image:image>`);
    return [...links, ...images].join("");
}
function urlsetOpen(pages) {
    const xhtml = pages.some((p) => Object.keys(p.alternates ?? {}).length > 1) ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : "";
    const image = pages.some((p) => (p.images ?? []).length > 0) ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : "";
    return `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${xhtml}${image}>`;
}
export function sitemapXml(site, pages) {
    const listed = indexable(pages);
    const urls = listed.map((p) => `  <url>\n    <loc>${escapeXml(siteUrl(site, p.path))}</loc>\n    <lastmod>${p.lastUpdated}</lastmod>${urlExtras(site, p)}\n  </url>`);
    return `<?xml version="1.0" encoding="UTF-8"?>\n${urlsetOpen(listed)}\n${urls.join("\n")}\n</urlset>\n`;
}
export const DEFAULT_CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=yes";
export function robotsTxt(site) {
    return `User-agent: *\nAllow: /\nDisallow: /offline/\nContent-Signal: ${site.contentSignal?.trim() || DEFAULT_CONTENT_SIGNAL}\n\nSitemap: ${siteUrl(site, "/sitemap.xml")}\n`;
}
function listSection(heading, items = []) {
    return items.length > 0 ? `## ${heading}\n\n${items.map((item) => `- ${item}`).join("\n")}\n\n` : "";
}
export function llmsTxt(site, pages) {
    const lines = indexable(pages).map((p) => `- [${p.title}](${siteUrl(site, p.path)}): ${p.description}`);
    const whenToUse = listSection("When to use", site.whenToUse);
    const notes = listSection("Notes for agents", site.agentNotes);
    return `# ${site.name}\n\n> ${site.description}\n\n${whenToUse}${notes}## Pages\n\n${lines.join("\n")}\n`;
}
export function webManifest(site) {
    return `${JSON.stringify({
        id: "/",
        name: site.name,
        short_name: site.name,
        description: site.description,
        start_url: "/",
        scope: "/",
        display: "standalone",
        theme_color: site.themeColor,
        background_color: site.backgroundColor,
        icons: [
            { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
            { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
    }, null, 2)}\n`;
}
