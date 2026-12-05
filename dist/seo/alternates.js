import { absoluteUrl } from "./url.js";
export function pageLocale(site, page) {
    return page.locale ?? site.defaultLocale;
}
export function pageAlternates(site, page) {
    const entries = Object.entries(page.alternates ?? {});
    if (entries.length < 2)
        return [];
    const links = entries.map(([hreflang, path]) => ({ hreflang, href: absoluteUrl(site.origin, path) }));
    const fallback = page.alternates?.[site.defaultLocale];
    return fallback === undefined ? links : [...links, { hreflang: "x-default", href: absoluteUrl(site.origin, fallback) }];
}
function pairProblem(pages, page, code, path) {
    if (path === page.path)
        return null;
    const other = pages.find((p) => p.path === path);
    if (!other)
        return `${page.path}: alternate ${code} is ${path}, which isn't registered`;
    return Object.values(other.alternates ?? {}).includes(page.path) ? null : `${page.path}: alternate ${path} doesn't list ${page.path} back`;
}
export function alternateProblems(site, pages, page) {
    const alternates = page.alternates;
    if (!alternates)
        return [];
    const problems = Object.entries(alternates).map(([code, path]) => pairProblem(pages, page, code, path));
    const locale = pageLocale(site, page);
    if (alternates[locale] !== page.path)
        problems.push(`${page.path}: its alternates don't include the page itself under ${locale}`);
    return problems.filter((p) => p !== null);
}
