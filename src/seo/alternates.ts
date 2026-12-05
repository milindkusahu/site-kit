import type { SiteConfig, SitePage } from "./types.ts";
import { absoluteUrl } from "./url.ts";

export type Alternate = { readonly hreflang: string; readonly href: string };

export function pageLocale(site: SiteConfig, page: SitePage): string {
  return page.locale ?? site.defaultLocale;
}

export function pageAlternates(site: SiteConfig, page: SitePage): readonly Alternate[] {
  const entries = Object.entries(page.alternates ?? {});
  if (entries.length < 2) return [];
  const links = entries.map(([hreflang, path]) => ({ hreflang, href: absoluteUrl(site.origin, path) }));
  const fallback = page.alternates?.[site.defaultLocale];
  return fallback === undefined ? links : [...links, { hreflang: "x-default", href: absoluteUrl(site.origin, fallback) }];
}

type Pair = { readonly pages: readonly SitePage[]; readonly page: SitePage; readonly locale: string };

function pairProblem(pair: Pair, [code, path]: readonly [string, string]): string | null {
  const { pages, page, locale } = pair;
  if (path === page.path) return null;
  const other = pages.find((p) => p.path === path);
  if (!other) return `${page.path}: alternate ${code} is ${path}, which isn't registered`;
  return other.alternates?.[locale] === page.path ? null : `${page.path}: alternate ${path} doesn't list ${page.path} back under ${locale}`;
}

export function alternateProblems(site: SiteConfig, pages: readonly SitePage[], page: SitePage): readonly string[] {
  const alternates = page.alternates;
  if (!alternates) return [];
  const locale = pageLocale(site, page);
  const problems = Object.entries(alternates).map((entry) => pairProblem({ pages, page, locale }, entry));
  if (alternates[locale] !== page.path) problems.push(`${page.path}: its alternates don't include the page itself under ${locale}`);
  return problems.filter((p): p is string => p !== null);
}
