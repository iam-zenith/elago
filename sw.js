/* ElaGo! service worker
   Keeps the app's own files on the device so it opens without a connection.
   It never stores your searches, routes or location, and never caches
   search or directions answers.

   When you upload a new version, raise the number below by one. */
const VERSION = "elago-v189";
const PLACES = "places-6";                // the extra places: raise the number when the files in places/ change
const HEIGHTS = "heights-1";              // how high buildings are: raise the number when the files in heights/ change
const VOICE_ENGINE = "voice-engine-1";   // Elara's voice: see the fetch handler below

const APP_FILES = [
  "./",
  "index.html",
  "app.css",
  "app.js",
  "config.js",
  "cameras-my.js",
  "hours-my.json",
  "countries-list.js",
  "outlines.json",
  "theme.js",
  "nav-camera.js",
  "nav-state.js",
  "account.js",
  "premium.js",
  "premium-looks.js",
  "premium-ui.js",
  "elara-answers.js",
  "map-style.js",
  "blocks.js",
  "trees.js",
  "trees-my.bin",
  "places-worker.js",
  "places-world.js",
  "test-mode.js",
  "avatar3d.js",
  "space.js",
  "three/three.module.min.js",
  "i18n.js",
  "lang/ms.js",
  "lang/id.js",
  "lang/zh.js",
  "lang/ta.js",
  "lang/hi.js",
  "lang/ja.js",
  "lang/ar.js",
  "lang/es.js",
  "lang/fr.js",
  "lang/pt.js",
  "manifest.webmanifest",
  "fonts/inter.woff2",
  "fonts/nunito.woff2",
  "icons/favicon-32.png",
  "icons/favicon-48.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
  "icons/maskable-192.png",
  "icons/maskable-512.png",
  "maplibre/maplibre-gl.js",
  "maplibre/maplibre-gl.css"
];

/* Saved map squares. Only public map pictures are kept, on this device, never where you are or what you
   searched. The map comes out in a new edition about once a week: an older square is shown at once and
   its newer one is fetched for next time. */
const MAP_STORE = "elago-map-1", MAP_KEEP = 900;     // about 900 squares: roughly 100 MB at most
// The Android app (app.js says so when it starts this helper) and the test website on this computer
const ALWAYS_LATEST = /[?&]app=android/.test(self.location.search) || /^(localhost|127\.0\.0\.1)$/.test(self.location.hostname);
let mapPuts = 0;
async function mapPiece(event, url) {
  const parts = url.pathname.split("/");             // /planet/<edition>/z/x/y.pbf or /fonts/<name>/<range>.pbf
  const isTile = parts[1] === "planet", edition = isTile ? parts[2] : "";
  const key = url.origin + (isTile ? "/planet/" + parts.slice(3).join("/") : url.pathname);
  let cache = null, hit = null;
  try { cache = await caches.open(MAP_STORE); hit = await cache.match(key); } catch (e) { /* storage full or off */ }
  const get = async () => {
    const res = await fetch(event.request);
    if (res.ok && cache) {
      const copy = res.clone();
      event.waitUntil(copy.arrayBuffer().then((body) => cache.put(key, new Response(body, { headers: {
        "Content-Type": res.headers.get("Content-Type") || "application/x-protobuf", "X-Edition": edition } })))
        .then(() => ++mapPuts % 50 === 0 ? trimMap(cache) : 0).catch(() => {}));
    }
    return res;
  };
  if (!hit) return get();
  if (isTile && hit.headers.get("X-Edition") !== edition) event.waitUntil(get().catch(() => {}));
  return hit;
}
async function trimMap(cache) {
  const keys = (await cache.keys()).filter((r) => r.url.includes("/planet/"));   // oldest first
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAP_KEEP)).map((k) => cache.delete(k)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(APP_FILES.map((f) => new Request(f, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => (k.startsWith("elago-v") && k !== VERSION) || (k.startsWith("places-") && k !== PLACES) || (k.startsWith("heights-") && k !== HEIGHTS)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const isOwnFile = url.origin === self.location.origin;
  const isMapLibrary = isOwnFile && url.pathname.includes("/maplibre/");
  const isVoiceEngine = isOwnFile && url.pathname.includes("/voice/");

  // Map squares and label letters: the saved copy at once, so places you've seen appear instantly and
  // work without internet
  if (url.host === "tiles.openfreemap.org" && /\.pbf$/.test(url.pathname)) { event.respondWith(mapPiece(event, url)); return; }

  // Everything else (search, directions, traffic) goes straight to the network
  if (!isOwnFile) return;
  if (/\/(about|privacy|terms)\.html$/.test(url.pathname)) return;   // pages of their own, always the newest ones

  // The extra places and the heights of buildings. Inside the Android app they're on the phone already: no second copy of them.
  // On the website each piece is kept once fetched, so it's quick the next time and works offline.
  const pieces = url.pathname.includes("/places/") ? PLACES : url.pathname.includes("/heights/") ? HEIGHTS : "";
  if (pieces) {
    if (!ALWAYS_LATEST) event.respondWith(caches.open(pieces).then((cache) => cache.match(req).then((hit) => hit ||
      fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); event.waitUntil(cache.put(req, copy).catch(() => {})); } return res; }))));
    return;
  }

  // Elara's voice engine (about 30 MB): kept in its own store, so a new app version
  // doesn't download it again. Raise the number if the files in voice/ ever change.
  if (isVoiceEngine) {
    event.respondWith(caches.open(VOICE_ENGINE).then((cache) => cache.match(req).then((hit) => hit ||
      fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }))));
    return;
  }

  if (isMapLibrary) {
    // A pinned version never changes: use the saved copy first
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
    return;
  }

  // On the website and iPhone: the saved copy first, so the app opens at once. A new version replaces all
  // the files together (see "install"), and shows the next time the app is opened.
  if (!ALWAYS_LATEST) {
    event.respondWith(caches.open(VERSION).then((cache) => cache.match(req.mode === "navigate" ? "index.html" : req, { ignoreSearch: true }))
      .then((hit) => hit || fetch(req)).catch(() => new Response("Offline", { status: 503, statusText: "Offline" })));
    return;
  }

  // In the Android app the files are already on the phone: always the ones from the installed version.
  // The test website always shows the files as they are now.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })
        .then((hit) => hit || (req.mode === "navigate" ? caches.match("index.html") : undefined))
        .then((hit) => hit || new Response("Offline", { status: 503, statusText: "Offline" })))
  );
});
