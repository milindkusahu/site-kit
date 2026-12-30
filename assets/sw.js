const VERSION = "v3";
const PAGES = `pages-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const OWN_CACHE = /^(?:pages|assets)-v\d+$/;
const OFFLINE = "/offline/";
const IMPORTED = /\b(?:from|import)\s*["']([./][\w./-]*\.m?js)["']/g;
const LOCAL_FILE = /["\s](\/[\w./-]+\.(?:m?js|css|woff2?|png|jpe?g|webp|avif|svg|ico))(?=["\s])/g;

// A site with an offline page per language (/de/offline/) registers /sw.js?languages=de,ar. Without it there is one page.
const LANGUAGES = (new URL(self.location.href).searchParams.get("languages") ?? "").split(",").filter(Boolean);

function offlinePage(path) {
  const lang = path.split("/")[1];
  return LANGUAGES.includes(lang) ? `/${lang}${OFFLINE}` : OFFLINE;
}

// A visitor on /de/ who picks a language never opened before has no offline page in it: the page they came from says which one they read.
function pathCameFrom({ referrer }) {
  return referrer?.startsWith(`${self.location.origin}/`) ? new URL(referrer).pathname : "/";
}

// Only the languages a visitor opens are kept. A page that can't be fetched now is asked for again on the next one.
function keepOfflinePage(path) {
  const page = offlinePage(path);
  return caches
    .match(page)
    .then((hit) => hit ?? caches.open(PAGES).then((cache) => cache.add(page)))
    .catch(() => undefined);
}

function keepOpenPagesLanguages() {
  if (LANGUAGES.length === 0) return undefined;
  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((open) => Promise.all(open.map(({ url }) => keepOfflinePage(new URL(url).pathname))));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(PAGES)
      .then((cache) => cache.add(OFFLINE))
      .then(keepOpenPagesLanguages)
      .then(() => self.skipWaiting()),
  );
});

// A site keeps caches of its own on the same origin (a tool's AI model, 135 MB): only this worker's older ones go.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => OWN_CACHE.test(k) && k !== PAGES && k !== ASSETS).map((k) => caches.delete(k))))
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

function answerOffline(request) {
  const { pathname } = new URL(request.url);
  return caches
    .match(offlinePage(pathname))
    .then((hit) => hit ?? caches.match(offlinePage(pathCameFrom(request))))
    .then((hit) => hit ?? caches.match(OFFLINE));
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
    .catch(() =>
      caches.match(key).then((hit) => hit ?? answerOffline(request)),
    );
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

// A script's own imports are in no HTML, so they are read from the script. A module it loads only when asked
// (import("./heavy.js")) isn't fetched ahead.
async function saveFile(assets, file, seen) {
  if (seen.has(file)) return;
  seen.add(file);
  await assets.add(file);
  if (!/\.m?js$/.test(file)) return;
  const script = await (await assets.match(file)).text();
  const imports = Array.from(script.matchAll(IMPORTED), (match) => new URL(match[1], `${self.location.origin}${file}`).pathname);
  await Promise.allSettled(imports.map((next) => saveFile(assets, next, seen)));
}

// The first page of a first visit loads before this worker controls it, so that page asks to be saved.
// Its files are stored first, so a saved page always opens with its styles.
async function savePage(address) {
  const response = await fetch(address);
  if (!response.ok) return;
  const html = await response.clone().text();
  const files = new Set(Array.from(html.matchAll(LOCAL_FILE), (match) => match[1]));
  const assets = await caches.open(ASSETS);
  const seen = new Set();
  await Promise.allSettled(Array.from(files, (file) => saveFile(assets, file, seen)));
  const pages = await caches.open(PAGES);
  await pages.put(pageKey({ url: address }), response);
}

self.addEventListener("message", (event) => {
  if (event.data === "save-page" && event.source?.url) event.waitUntil(savePage(event.source.url).catch(() => undefined));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    if (LANGUAGES.length > 0) event.waitUntil(keepOfflinePage(url.pathname));
    return;
  }
  if (/\.(?:m?js|css|woff2?|png|jpe?g|webp|avif|svg|ico)$/.test(url.pathname)) event.respondWith(staleWhileRevalidate(event));
});
