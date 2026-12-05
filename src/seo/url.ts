export function withTrailingSlash(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? "/";
  if (clean === "" || clean === "/") return "/";
  if (/\.[a-z0-9]+$/i.test(clean)) return clean;
  return clean.endsWith("/") ? clean : `${clean}/`;
}

export function absoluteUrl(origin: string, path: string): string {
  return new URL(withTrailingSlash(path), origin).href;
}

export function withoutTrailingSlash(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? "/";
  if (clean === "" || clean === "/") return "/";
  return clean.replace(/\/+$/, "");
}

export function sitePath(site: { readonly trailingSlash?: boolean }, path: string): string {
  return site.trailingSlash === false ? withoutTrailingSlash(path) : withTrailingSlash(path);
}

export function siteUrl(site: { readonly origin: string; readonly trailingSlash?: boolean }, path: string): string {
  return new URL(sitePath(site, path), site.origin).href;
}
