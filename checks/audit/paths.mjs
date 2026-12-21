// A page path without its trailing slash, so /a and /a/ are one page. site-kit plan requires silo and brief paths
// to end in /, and a site may serve them either way.
export const pathKey = (path) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

/** The brief (or any value keyed by planned path) for a page path, with or without its trailing slash. */
export function byPath(map, path) {
  if (map.has(path)) return map.get(path);
  const key = pathKey(path);
  for (const [planned, value] of map) if (pathKey(planned) === key) return value;
  return undefined;
}
