export function withTrailingSlash(path) {
    const clean = path.split(/[?#]/)[0] ?? "/";
    if (clean === "" || clean === "/")
        return "/";
    if (/\.[a-z0-9]+$/i.test(clean))
        return clean;
    return clean.endsWith("/") ? clean : `${clean}/`;
}
export function absoluteUrl(origin, path) {
    return new URL(withTrailingSlash(path), origin).href;
}
export function withoutTrailingSlash(path) {
    const clean = path.split(/[?#]/)[0] ?? "/";
    if (clean === "" || clean === "/")
        return "/";
    return clean.replace(/\/+$/, "");
}
export function sitePath(site, path) {
    return site.trailingSlash === false ? withoutTrailingSlash(path) : withTrailingSlash(path);
}
export function siteUrl(site, path) {
    return new URL(sitePath(site, path), site.origin).href;
}
