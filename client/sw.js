// Service worker template: client/pwa.ts fills in the build id and file list.
const BUILD = "__BUILD__";
const FILES = __FILES__;
const PAGES = ["/", "/controller.html"];
const CACHE = "racer-" + BUILD;

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all([...PAGES, ...FILES].map(async (url) => {
      // file names carry a content hash: unchanged files come from the previous version
      const old = PAGES.includes(url) ? undefined : await caches.match(url);
      const res = old ?? (await fetch(url, { cache: "no-cache" }));
      if (!res.ok) throw new Error(url + " " + res.status); // all or nothing; the browser tries again later
      await cache.put(url, res);
    }));
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    // keep one older version for a page that is still running it
    const mine = (await caches.keys()).filter((k) => k.startsWith("racer-"));
    await Promise.all(mine.slice(0, -2).map((k) => caches.delete(k)));
    await self.clients.claim();
    for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ build: BUILD });
  })());
});

self.addEventListener("message", (e) => {
  if (e.data === "activate") self.skipWaiting();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (e.request.mode === "navigate") e.respondWith(page(e.request, url.pathname === "/controller.html" ? "/controller.html" : "/"));
  else if (/^\/(assets|models|maps|icons)\//.test(url.pathname)) e.respondWith(caches.match(e.request).then((r) => r ?? fetch(e.request)));
});

/** Pages: newest from the network; the saved one when offline, slow, or in the middle of a deploy. */
async function page(req, saved) {
  const net = fetch(req).then((r) => (r.ok ? r : Promise.reject(new Error(String(r.status)))));
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error("slow")), 4000));
  try {
    return await Promise.race([net, timeout]);
  } catch {
    return (await caches.match(saved)) ?? net;
  }
}
