const VERSION = "v2";
const PAGES = `pages-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const OFFLINE = "/offline/";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(PAGES).then((cache) => cache.add(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== PAGES && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Pages are kept under their path alone. A static page's HTML doesn't change with the query, and
// a query can carry what the visitor typed (a share link's ?text=), which must not sit in the cache
// or grow it by one copy per link. Offline, /tool/?text=hi gets the saved /tool/.
function pageKey(request) {
  const url = new URL(request.url);
  return `${url.origin}${url.pathname}`;
}

function networkFirst(request) {
  const key = pageKey(request);
  return fetch(request)
    .then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(PAGES).then((cache) => cache.put(key, copy));
      }
      // A server error (outage, mid-deploy) shows the last good copy if there is one; a 404 means the page is gone.
      if (response.status >= 500) return caches.match(key).then((hit) => hit ?? response);
      return response;
    })
    .catch(() => caches.match(key).then((hit) => hit ?? caches.match(OFFLINE)));
}

// Answer from the cache, then refresh it in the background, so a file rebuilt at the same URL
// (an image, a font, an icon) reaches the reader on the next view instead of never. The refresh
// goes through the HTTP cache, so an immutable hashed asset costs no network request.
function staleWhileRevalidate(event) {
  const { request } = event;
  const refresh = fetch(request).then((response) => {
    if (!response.ok) return response;
    const copy = response.clone();
    return caches
      .open(ASSETS)
      .then((cache) => cache.put(request, copy))
      .then(() => response);
  });
  event.waitUntil(refresh.catch(() => undefined));
  return caches.match(request).then((hit) => hit ?? refresh);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }
  if (/\.(?:js|css|woff2?|png|jpe?g|webp|avif|svg|ico)$/.test(url.pathname)) event.respondWith(staleWhileRevalidate(event));
});
