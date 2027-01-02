/* ElaGo! — app logic
   Stage 1: map, live GPS, compass, follow mode and problem messages.
   Stage 2: search ("Where to?"), recent places, place cards, nearby categories.
   Stage 3: routes for Walk, Cycle and Drive, last trip and recent trips.
   Stage 4: turn-by-turn navigation, spoken turns, rerouting, Home and Your traffic.
   Extras: map layers (satellite, terrain, transit, cycling, 3D) and Light/Dark settings. */
(function () {
  "use strict";

  const CFG = window.ELAGO_CONFIG;
  const TRAFFIC = window.ElagoTheme.traffic;                  // fixed colours, never changed by a look
  const $ = (id) => document.getElementById(id);

  // Words in your language (i18n.js and the lang folder). tr("Turn on") → "Hidupkan"
  const I18N = window.ElagoI18n || {
    t: (s, v) => (v ? s.replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m)) : s),
    code: "en", locale: undefined, voice: "en-US", map: "en", LANGS: [], lang: { name: "English" },
    translateDom() {}, set() {}
  };
  const tr = I18N.t;
  const LOC = I18N.locale;

  /* ---------- Small helpers ---------- */

  // Everything saved stays in this browser on this device (localStorage)
  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem("elago." + key);
        return v == null ? fallback : JSON.parse(v);
      } catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem("elago." + key, JSON.stringify(value)); } catch (e) { /* storage full or off */ }
      if (store.changed) store.changed(key);          // the account, when signed in (account.js)
    }
  };

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const ua = navigator.userAgent;
  const isIOS = /iP(hone|ad|od)/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid || /Mobi/i.test(ua);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  // Slightly lighter blur on modest phones so the glass stays smooth
  if ((navigator.deviceMemory && navigator.deviceMemory <= 4) ||
      (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4)) {
    document.documentElement.classList.add("lite");
  }

  // Our own lines and pins are cut into map squares no smaller than this. Finer squares would look the
  // same (these are already exact to about 30 cm) but there'd be 5 times as many to redraw in every frame.
  const LINE_ZOOM = 14;

  const R_EARTH = 6371008.8;
  const toRad = (d) => d * Math.PI / 180;
  function distanceM(a, b) { // a, b = [lon, lat]
    const dLat = toRad(b[1] - a[1]), dLon = toRad(b[0] - a[0]);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
    return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  const angleDiff = (a, b) => ((b - a + 540) % 360) - 180;

  // Miles in the US, UK, Liberia and Myanmar; kilometres elsewhere
  function useMiles() {
    const pref = store.get("units", null);
    if (pref) return pref === "mi";
    const region = ((navigator.language || "en-US").split("-")[1] || "").toUpperCase();
    return ["US", "GB", "LR", "MM"].includes(region);
  }
  // In right-to-left languages, keep "0.6 km" reading left to right inside the sentence
  const ISO = (I18N.rtl ? (x) => "\u2066" + x + "\u2069" : (x) => x);
  function fmtDistance(m) { return ISO(fmtDistanceRaw(m)); }
  function fmtDistanceRaw(m) {
    if (useMiles()) {
      const ft = m * 3.28084;
      if (ft < 1000) return Math.max(10, Math.round(ft / 10) * 10) + " ft";
      const mi = m / 1609.344;
      return (mi < 10 ? mi.toFixed(1) : Math.round(mi)) + " mi";
    }
    if (m < 1000) return (m < 100 ? Math.max(5, Math.round(m / 5) * 5) : Math.round(m / 10) * 10) + " m";
    const km = m / 1000;
    return (km < 10 ? km.toFixed(1) : Math.round(km)) + " km";
  }
  function fmtAccuracy(m) {
    return ISO(useMiles() ? "±" + Math.round(m * 3.28084) + " ft" : "±" + Math.round(m) + " m");
  }

  let toastTimer = 0;
  function toast(text, ms = 2600, action) {
    const el = $("toast");
    $("toastText").textContent = text;
    const btn = $("toastAction");
    btn.hidden = !action;
    btn.onclick = null;
    if (action) {
      btn.textContent = action.label;
      btn.onclick = () => { el.hidden = true; clearTimeout(toastTimer); action.run(); };
      ms = Math.max(ms, 5000); // enough time to reach the button
    }
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  /* ---------- Problem messages (one at a time, most important first) ---------- */

  const NOTICE_ORDER = ["nomap", "insecure", "nogeo", "offline", "blocked", "mapdown", "nosignal", "trip", "weak"];
  const notices = {};
  const dismissed = new Set();

  function showNotice(key, n) { notices[key] = n; renderNotice(); }
  function hideNotice(key) {
    if (!(key in notices) && !dismissed.has(key)) return;
    delete notices[key];
    dismissed.delete(key);
    renderNotice();
  }
  function renderNotice() {
    const el = $("notice");
    const key = NOTICE_ORDER.find((k) => notices[k] && !dismissed.has(k));
    if (!key) { el.hidden = true; return; }
    const n = notices[key];
    el.hidden = false;
    el.className = "glass notice is-" + (n.tone || "bad");
    $("noticeIcon").setAttribute("href", "#" + (n.icon || "i-alert"));
    $("noticeTitle").textContent = n.title;
    $("noticeText").textContent = n.text;
    const steps = $("noticeSteps");
    steps.innerHTML = "";
    (n.steps || []).forEach((s) => { const li = document.createElement("li"); li.textContent = s; steps.appendChild(li); });
    steps.hidden = !(n.steps && n.steps.length);
    const action = $("noticeAction");
    action.hidden = !n.action;
    if (n.action) {
      action.textContent = n.action.label;
      action.onclick = n.action.run;
    }
    $("noticeClose").hidden = n.sticky === true;
    $("noticeClose").onclick = () => { dismissed.add(key); renderNotice(); };
  }

  function blockedSteps() {
    if (isIOS) return [
      tr("Open the iPhone Settings app → Privacy & Security → Location Services, and make sure it is on."),
      tr("Scroll to Safari Websites and choose “While Using the App”."),
      tr("Back in ElaGo!, tap Try again.")
    ];
    if (isAndroid) return [
      tr("Make sure your phone's Location is switched on (swipe down from the top of the screen)."),
      tr("Open Chrome → ⋮ menu → Settings → Site settings → Location."),
      tr("Find this site under “Blocked”, tap it and choose Allow. Then tap Try again.")
    ];
    return [
      tr("Click the icon just left of the web address."),
      tr("Set Location to Allow, then tap Try again (or reload the page).")
    ];
  }

  /* ---------- The map ---------- */

  let map = null;
  let mapLoaded = false;
  let theme = "light";

  function initMap() {
    if (typeof maplibregl === "undefined") {
      showNotice("nomap", {
        icon: "i-map-off", title: tr("The map couldn't load"),
        text: navigator.onLine ? tr("The map program didn't download. The service may be busy.") : tr("You're offline, and the map hasn't been saved on this device yet."),
        action: { label: tr("Try again"), run: () => location.reload() }, sticky: true
      });
      return false;
    }

    const last = store.get("lastPos", null);
    if (CFG.morePlaces && window.Worker) {
      window.ElagoStyle.morePlaces = true;
      maplibregl.addProtocol("elagoplaces", async (req, stop) => {
        const [z, x, y] = req.url.slice(14).split("/").map(Number);
        return { data: await more.ask({ op: "tile", z, x, y }, stop).catch(() => new ArrayBuffer(0)) };
      });
    }
    // Keep the library's own single background helper: more of them fight with the drawing. Measured on
    // the phone: zooming fell from about 18 to 8 frames a second with four, and the start was no faster.
    try {
      map = new maplibregl.Map({
        container: "map",
        style: window.ElagoStyle.build(theme, true),
        center: last || CFG.startCenter,
        zoom: last ? 16 : CFG.startZoom   /* the same as when your position is found, so nothing is unpacked twice */,
        attributionControl: false,
        maxPitch: 70,
        fadeDuration: reduceMotion.matches ? 0 : 300,
        localIdeographFontFamily: "sans-serif",
        // Very sharp phone screens: draw the map at up to 2x (lighter phones 1.75x). It looks the
        // same to the eye and saves a lot of graphics work, so the glass and map stay smooth.
        pixelRatio: Math.min(window.devicePixelRatio || 1, document.documentElement.classList.contains("lite") ? 1.75 : 2)
      });
    } catch (err) {
      showNotice("nomap", {
        icon: "i-map-off", title: tr("This browser can't draw the map"),
        text: tr("Maps need graphics acceleration (WebGL), which seems to be off or unsupported here."),
        steps: [tr("Update your browser, or try Chrome."), tr("On a computer, turn on “Use graphics acceleration” in the browser settings.")],
        action: { label: tr("Try again"), run: () => location.reload() }, sticky: true
      });
      return false;
    }

    map.on("style.load", addAppLayers);

    // Draw place pins and road-code capsules the first time the map needs them
    map.on("styleimagemissing", (e) => {
      if (map.hasImage(e.id)) return;
      const img = window.ElagoStyle.makeImage(e.id);
      if (img) map.addImage(e.id, img.data, img.options);
    });

    // Tap a place to open its card; tap empty map to close it
    map.on("click", (e) => { if (press.done) { press.done = false; return; } onMapTap(e); });
    wireLongPress();
    map.on("mousemove", (e) => {
      const hit = placesNear(e.point, 4).length > 0 || !!areaNameAt(e.point, 3);
      map.getCanvas().style.cursor = hit ? "pointer" : "";
    });
    // Buildings and pins, once the roads are on screen (or after 4 seconds at the latest)
    const details = () => { map.off("sourcedata", whenRoads); clearTimeout(detailsTimer); if (styleReady()) window.ElagoStyle.showDetails(map); };
    const whenRoads = (e) => { if (e.sourceId === "omt" && e.tile && map.isSourceLoaded("omt")) { map.off("sourcedata", whenRoads); map.once("render", () => setTimeout(details, 30)); map.triggerRepaint(); } };
    const detailsTimer = setTimeout(details, 4000);
    map.on("sourcedata", whenRoads);
    map.once("load", () => setTimeout(startShade, 1500));
    setTimeout(startShade, 6000);
    map.once("load", () => {                    // the credit on the map: 6 seconds with the map in view, then it fades
      setTimeout(() => $("creditNote").classList.add("gone"), 6000);
      setTimeout(() => { $("creditNote").hidden = true; }, 6700);
    });
    map.on("load", () => { mapLoaded = true; hideNotice("mapdown"); updateScale(); });
    map.on("move", updateScale);
    // Far out, the globe floats in real space (space.js, loaded the first time you zoom out that far, or tilt the
    // map until the Earth's edge shows: that file draws the edge)
    let spaceLoading = null;
    const maybeSpace = () => {
      if (spaceLoading || CFG.globe === false || !(map.getZoom() <= 5.2 || (map.getZoom() < 11 && map.getPitch() > 40))) return;
      spaceLoading = import("./space.js").then((m) => m.startSpace(map, { tr, store, isDark: () => theme === "dark" })).catch(() => { spaceLoading = null; });
    };
    map.on("zoomend", maybeSpace);
    map.on("pitchend", maybeSpace);
    map.on("load", maybeSpace);
    map.on("sourcedata", (e) => { if (e.sourceId === "livetraffic" && e.dataType === "source") refreshRouteTraffic(true); });
    map.on("sourcedata", (e) => { if (e.tile && (e.sourceId === "livetraffic" || e.sourceId === "omt")) queueSnap(); });
    map.on("move", snapOnMove);

    // Map service problems
    // OpenFreeMap is sometimes slow and a few pictures fail. We quietly ask again,
    // and only show a message when nothing is arriving at all.
    let tileErrors = 0, lastTileOkAt = 0, retryTimer = 0, lastRetryAt = 0;
    const retryTilesQuietly = () => {
      if (retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = 0;
        if (Date.now() - lastRetryAt < 10000 || !navigator.onLine) return;
        lastRetryAt = Date.now();
        const s = map.getSource("omt");
        if (s && typeof s.setUrl === "function") s.setUrl(CFG.tiles);
      }, 3000);
    };
    map.on("error", (e) => {
      const msg = String((e && e.error && (e.error.message || e.error.status)) || "");
      console.warn("Map:", msg);
      // Only the main map (OpenFreeMap) counts. Satellite photos, hill shading and
      // cancelled requests are not a reason to say the map is down.
      const src = e && e.sourceId;
      if (src === "livetraffic" || /\/traffic\/map\//.test(msg + " " + ((e && e.error && e.error.url) || ""))) { onLiveTrafficError(e); return; }
      const fromTiles = src ? src === "omt" : (msg.includes("openfreemap") || /glyph|font|pbf/i.test(msg));
      if (!fromTiles || !navigator.onLine || /abort/i.test(msg)) return;
      tileErrors++;
      retryTilesQuietly();
      if (tileErrors >= 4 && Date.now() - lastTileOkAt > 10000) showMapDown();
    });
    map.on("data", (e) => {
      if (e.dataType === "source" && e.sourceId === "omt" && e.tile) {
        omtTileSeen = true;
        lastTileOkAt = Date.now();
        tileErrors = 0;
        hideNotice("mapdown");
      }
    });
    // Only complain if not a single map tile has arrived (slow but working is fine)
    let omtTileSeen = false;
    setTimeout(() => { if (!omtTileSeen && navigator.onLine) showMapDown(); }, 20000);

    // Stop following when you drag the map yourself
    map.on("dragstart", (e) => { if (e.originalEvent) { stopFollowing(); navStopFollow(); } });
    // Navigating: any move by hand pauses the camera until Re-centre. The wheel and double tap are caught
    // before the map starts moving, or the camera's next frame would cancel them.
    ["zoomstart", "rotatestart", "pitchstart"].forEach((n) => map.on(n, (e) => { if (e.originalEvent) navStopFollow(); }));
    ["wheel", "dblclick"].forEach((n) => map.on(n, navStopFollow));
    map.on("rotatestart", (e) => { if (e.originalEvent && loc.headingMode) { loc.headingMode = false; setLocateState(); } });
    map.on("rotate", updateCompassButton);
    map.on("pitch", updateCompassButton);

    // Buildings rise up when you tilt the map (if 3D buildings is on in Layers)
    map.on("pitchend", updateBuildings3D);
    map.on("style.load", () => {
      buildings3DOn = false;
      window.ElagoStyle.resetLayerState();
      window.ElagoStyle.setNavigating(map, nav.on);
      themeMapNow();
      applyMapPrefs();
    });
    map.on("movestart", () => { if (pick.on) $("pickPin").classList.add("lifted"); });
    map.on("moveend", () => {
      if (pick.on) { $("pickPin").classList.remove("lifted"); updatePick(); }
      // After the map has really stopped: starting a new slide from inside this event runs two at once,
      // and the map library then crashes and stays blank
      if (pendingPadding) setTimeout(settlePadding, 0);
      scheduleCam();
      catMoved();
    });

    keepMapSize();
    trackGestures();
    return true;
  }

  // The map must always fill its space. The map library skips the first size change it hears of, so when
  // the page settles just after the start (seen in Safari), the map would stay a small box.
  function keepMapSize() {
    const check = () => {
      const box = map.getContainer(), c = map.getCanvas();
      if (box.clientWidth && box.clientHeight && (Math.abs(parseFloat(c.style.width) - box.clientWidth) > 1 || Math.abs(parseFloat(c.style.height) - box.clientHeight) > 1)) map.resize();
    };
    const soon = () => requestAnimationFrame(check);
    if ("ResizeObserver" in window) new ResizeObserver(soon).observe(map.getContainer());
    ["load", "pageshow", "resize", "orientationchange"].forEach((n) => window.addEventListener(n, () => { soon(); setTimeout(check, 400); }));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) soon(); });
    map.once("load", check);
    [300, 1500].forEach((ms) => setTimeout(check, ms));
  }

  function showMapDown() {
    showNotice("mapdown", {
      icon: "i-map-off", title: tr("The map service isn't answering"),
      text: tr("Map pictures aren't arriving from OpenFreeMap. Parts of the map may be blank until it's back."),
      action: { label: tr("Try again"), run: retryMap }
    });
  }

  // True once the map style is in place (isStyleLoaded() also waits for tiles)
  function styleReady() { return !!(map && map.getLayer("land")); }

  function retryMap() {
    hideNotice("mapdown");
    if (!map) return location.reload();
    map.setStyle(window.ElagoStyle.build(theme), { diff: false });
    setTimeout(() => { if (!styleReady()) showMapDown(); }, 12000);
  }

  // Our own layers (accuracy circle). Re-added whenever the style reloads.
  function addAppLayers() {
    // The outline of the area or place that is open (drawArea)
    if (!map.getSource("area")) map.addSource("area", { type: "geojson", maxzoom: LINE_ZOOM, data: area.data || emptyFC() });
    if (!map.getLayer("area-fill")) {
      map.addLayer({ id: "area-fill", type: "fill", source: "area",
        paint: { "fill-color": "#E8125C", "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.13, 13, 0.08, 17, 0.12] } }, "water-name");
      map.addLayer({ id: "area-line", type: "line", source: "area", layout: { "line-join": "round" },
        paint: { "line-color": "#E8125C", "line-opacity": 0.9, "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1.6, 12, 2.8] } }, "water-name");
    }
    if (!map.getSource("accuracy")) {
      map.addSource("accuracy", { type: "geojson", maxzoom: LINE_ZOOM, data: emptyFC() });
    }
    if (!map.getLayer("accuracy-fill")) {
      map.addLayer({ id: "accuracy-fill", type: "fill", source: "accuracy",
        paint: { "fill-color": "#0A66FF", "fill-opacity": 0.10 } }, "water-name");
      map.addLayer({ id: "accuracy-line", type: "line", source: "accuracy",
        paint: { "line-color": "#0A66FF", "line-opacity": 0.35, "line-width": 1 } }, "water-name");
    }
    if (loc.fix) updateAccuracyCircle();

    // Pins for category results (Food, Coffee, ...): bigger ElaGo! pins, always shown
    if (!map.getSource("results")) map.addSource("results", { type: "geojson", maxzoom: LINE_ZOOM, data: resultsFC() });
    if (!map.getLayer("results-pins")) {
      map.addLayer({ id: "results-pins", type: "symbol", source: "results",
        layout: { "icon-image": ["concat", "poi-", ["get", "pin"]], "icon-size": 1.3,
                  "icon-anchor": "bottom", "icon-offset": [0, window.ElagoStyle.PIN_TIP_LIFT],
                  "icon-allow-overlap": true, "symbol-sort-key": ["get", "rank"],
                  "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 11.5,
                  "text-max-width": 9, "text-anchor": "top", "text-offset": [0, 0.5], "text-optional": true },
        paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(255,255,255,0.95)", "text-halo-width": 1.6 } });
    }
    addBlocks();
    addTrees();
    addRouteLayers();
    add3dLayer();                      // the 3D vehicle, on top of everything
  }

  // The 3D buildings (blocks.js): real outlines and heights, roofs and shadows. If this device can't draw them,
  // the map's own plain blocks stay
  function addBlocks() {
    if (!window.ElagoBlocks || map.getLayer("blocks")) return;
    const own = (on, shadows) => window.ElagoStyle.useOwnBlocks(map, on, shadows);
    try {
      const layer = ElagoBlocks.layer({
        show: () => buildings3DOn,
        shadows: () => prefs.type !== "satellite",
        look: () => Object.assign({ dark: theme === "dark" }, ElagoTheme[theme].map),
        still: () => reduceMotion.matches,
        fewer: isMobile && document.documentElement.classList.contains("lite"),
        failed: () => own(false)
      });
      map.addLayer(layer, "water-name-line");
      own(!layer.broken, layer.shadows);
    } catch (e) { console.warn("Buildings:", e.message); own(false); }
  }

  // Simple 3D trees (trees.js), among the 3D buildings and under every name. They come and go with the buildings;
  // satellite photos show the real ones
  function addTrees() {
    if (!window.ElagoTrees || map.getLayer("trees")) return;
    try {
      map.addLayer(ElagoTrees.layer({
        show: () => buildings3DOn && prefs.type !== "satellite",
        look: () => ({ wood: ElagoTheme[theme].map.wood, dark: theme === "dark" }),
        still: () => reduceMotion.matches,
        fewer: isMobile && document.documentElement.classList.contains("lite")
      }), "water-name-line");
    } catch (e) { console.warn("Trees:", e.message); }
  }

  const emptyFC = () => ({ type: "FeatureCollection", features: [] });

  function circlePolygon(lon, lat, r) {
    const pts = [];
    const n = 64;
    const dLat = r / 111320;
    const dLon = r / (111320 * Math.max(0.01, Math.cos(toRad(lat))));
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
    }
    return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [pts] } };
  }

  // Count fingers on the map, so automatic camera moves never fight your gestures
  let pointersDown = 0;
  function trackGestures() {
    const el = map.getCanvasContainer();
    // Each finger by its own number, and let go anywhere on the page: a missed "up" can't hold the camera for good
    const fingers = new Set();
    el.addEventListener("pointerdown", (e) => { if (e.isPrimary) fingers.clear(); fingers.add(e.pointerId); pointersDown = fingers.size; }, { passive: true });
    const up = (e) => {
      if (!fingers.delete(e.pointerId)) return;
      pointersDown = fingers.size;
      if (!pointersDown) { applyZoomAround(); scheduleCam(); if (nav.on) scheduleNavCam(); }
    };
    ["pointerup", "pointercancel"].forEach((n) => window.addEventListener(n, up, { passive: true, capture: true }));
    const none = () => { fingers.clear(); pointersDown = 0; };
    window.addEventListener("blur", none);
    document.addEventListener("visibilitychange", none);
  }

  /* ---------- Your location ---------- */

  const loc = {
    on: false,
    watchId: null,
    fix: null,            // { lon, lat, acc, speed, course, t }
    lastFixAt: 0,
    following: false,
    headingMode: false,
    compassHeading: null,
    compassAt: 0,
    compassListening: false,
    noFixTimer: 0,
    weakCount: 0
  };

  let meMarker = null;
  const meEl = document.createElement("div");
  meEl.className = "me";
  meEl.innerHTML = '<div class="me-cone"></div><div class="me-halo"></div><div class="me-dot"></div>' +
    // What you see while navigating: the puck or the chosen vehicle/emoji (drawn by avatarBody)
    '<div class="me-arrow" title=""><svg viewBox="0 0 64 64" aria-hidden="true"></svg></div>' +
    '<button type="button" class="me-hit"></button>';
  meEl.querySelector(".me-hit").addEventListener("click", (e) => { e.stopPropagation(); toggleGpsCard(); });

  // The dot slides smoothly to each new GPS reading instead of jumping
  const glide = { raf: 0, at: 0 };
  function glideMe(lon, lat) {
    cancelAnimationFrame(glide.raf);
    const now = performance.now();
    const gap = glide.at ? now - glide.at : 1000;
    glide.at = now;
    const cur = meMarker.getLngLat();
    const from = [cur.lng, cur.lat];
    const d = distanceM(from, [lon, lat]);
    // Big jumps, tiny moves, hidden page or Reduce Motion: just place it
    if (reduceMotion.matches || document.hidden || d < 0.3 || d > 400) { meMarker.setLngLat([lon, lat]); return; }
    const dur = Math.max(250, Math.min(1000, gap * 0.9));
    const t0 = now;
    const step = (t) => {
      if (nav.on || !meMarker) return;
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3); // ease out
      meMarker.setLngLat([from[0] + (lon - from[0]) * e, from[1] + (lat - from[1]) * e]);
      if (k < 1) glide.raf = requestAnimationFrame(step);
    };
    glide.raf = requestAnimationFrame(step);
  }

  function setGps(cls, text) {
    $("gpsDot").className = "gps-dot " + (cls || "");
    $("gpsText").textContent = text;
    meEl.querySelector(".me-hit").setAttribute("aria-label", tr("Your location") + ": " + text);
    if (!$("gpsCard").hidden) fillGpsCard();
  }

  /* ---------- GPS details: tap the blue dot ---------- */
  let gpsCardTimer = 0;
  const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  function toggleGpsCard(force) {
    const card = $("gpsCard");
    const open = force != null ? force : card.hidden;
    card.hidden = !open;
    clearInterval(gpsCardTimer);
    if (open) {
      fillGpsCard();
      gpsCardTimer = setInterval(fillGpsCard, 1000);
      requestAnimationFrame(keepDotAboveCard);
    }
  }
  // Keep the blue dot in view above the card (checked again whenever the card grows)
  let gpsCardH = 0;
  function keepDotAboveCard() {
    const card = $("gpsCard");
    if (!map || !meMarker || card.hidden) return;
    gpsCardH = card.offsetHeight;
    const top = card.getBoundingClientRect().top - map.getContainer().getBoundingClientRect().top;
    const p = map.project(meMarker.getLngLat());
    if (p.y > top - 56) map.panBy([0, p.y - (top - 56) + 24], { duration: reduceMotion.matches ? 0 : 350 });
  }
  /* GPS satellites above you, worked out from their published orbits.
     (Browsers never say how many satellites the phone itself is using.)
     Orbit data is asked for once a day; your location is never sent. */
  const GPS_TLE_URL = "https://tle.ivanstanojevic.me/api/tle/?search=PRN&page-size=100";
  const gpsSky = { sats: null, asking: false, failed: false };
  function parseTle(l1, l2) {
    const D2R = Math.PI / 180, yy = +l1.slice(18, 20), doy = +l1.slice(20, 32);
    return {
      epoch: Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (doy - 1) * 86400000,
      i: +l2.slice(8, 16) * D2R, node: +l2.slice(17, 25) * D2R, e: +("0." + l2.slice(26, 33).trim()),
      w: +l2.slice(34, 42) * D2R, M: +l2.slice(43, 51) * D2R, n: +l2.slice(52, 63) * 2 * Math.PI / 86400
    };
  }
  // Kepler orbit plus the Earth's flattening (J2): within 0.1° of full SGP4 for GPS
  function satEcef(s, ms) {
    const MU = 398600.4418, RE = 6378.137, J2 = 1.08262668e-3;
    const dt = (ms - s.epoch) / 1000, a = Math.cbrt(MU / (s.n * s.n)), p = a * (1 - s.e * s.e);
    const k = 1.5 * J2 * (RE / p) * (RE / p) * s.n, ci = Math.cos(s.i);
    const node = s.node - k * ci * dt, w = s.w + 0.5 * k * (5 * ci * ci - 1) * dt;
    const M = (s.M + s.n * dt) % (2 * Math.PI);
    let E = M;
    for (let j = 0; j < 8; j++) E -= (E - s.e * Math.sin(E) - M) / (1 - s.e * Math.cos(E));
    const nu = 2 * Math.atan2(Math.sqrt(1 + s.e) * Math.sin(E / 2), Math.sqrt(1 - s.e) * Math.cos(E / 2));
    const r = a * (1 - s.e * Math.cos(E)), u = w + nu, cu = Math.cos(u), su = Math.sin(u), cn = Math.cos(node), sn = Math.sin(node);
    const x = r * (cn * cu - sn * su * ci), y = r * (sn * cu + cn * su * ci), z = r * su * Math.sin(s.i);
    const jd = ms / 86400000 + 2440587.5, th = ((280.46061837 + 360.98564736629 * (jd - 2451545)) % 360) * Math.PI / 180;
    return [x * Math.cos(th) + y * Math.sin(th), -x * Math.sin(th) + y * Math.cos(th), z];
  }
  async function loadGpsSats() {
    const kept = store.get("gpsTle", null);
    const use = (k) => { gpsSky.sats = k.list.map((t) => parseTle(t[0], t[1])); };
    if (kept && Date.now() - kept.at < 86400000) { use(kept); return; }
    if (gpsSky.asking) return;
    gpsSky.asking = true;
    try {
      if (!navigator.onLine) throw new Error("offline");
      const r = await fetch(GPS_TLE_URL);
      if (!r.ok) throw new Error("http " + r.status);
      const d = await r.json();
      const list = (d.member || [])
        .filter((m) => /^GPS /.test(m.name) && m.line1 && m.line2 && Date.now() - Date.parse(m.date) < 14 * 86400000)
        .map((m) => [m.line1, m.line2]);
      if (list.length < 20) throw new Error("too few");
      store.set("gpsTle", { at: Date.now(), list });
      use({ list });
      gpsSky.failed = false;
    } catch (e) {
      // Orbits change slowly: data up to two weeks old still gives the right count
      if (kept && Date.now() - kept.at < 14 * 86400000) use(kept); else gpsSky.failed = true;
    } finally {
      gpsSky.asking = false;
      if (!$("gpsCard").hidden) fillGpsCard();
    }
  }
  function gpsSatsAbove(lat, lon) {
    const la = lat * Math.PI / 180, lo = lon * Math.PI / 180, now = Date.now();
    const up = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
    let n = 0;
    for (const s of gpsSky.sats) {
      const p = satEcef(s, now), d = [p[0] - up[0] * 6371, p[1] - up[1] * 6371, p[2] - up[2] * 6371];
      if (d[0] * up[0] + d[1] * up[1] + d[2] * up[2] > 0) n++;          // above the horizon
    }
    return n;
  }

  function fillGpsCard() {
    const f = loc.fix, rows = [];
    const none = tr("Not reported");
    const add = (k, v) => rows.push("<dt>" + esc(k) + "</dt><dd>" + v + "</dd>");
    $("gpsCardTitle").textContent = tr("Your location");
    $("gpsCopyText").textContent = tr("Copy coordinates");
    $("gpsCentreText").textContent = tr("Centre on me");
    $("gpsCardClose").setAttribute("aria-label", tr("Close"));
    if (f) {
      const a = f.acc;
      add(tr("Signal"), esc(a <= 20 ? tr("Strong") : a <= 100 ? tr("Fair") : tr("Weak")));
      add(tr("Coordinates"), esc(ISO(f.lat.toFixed(5) + ", " + f.lon.toFixed(5))));
      add(tr("Altitude"), f.alt != null && isFinite(f.alt)
        ? esc(ISO((useMiles() ? Math.round(f.alt * 3.28084) + " ft" : Math.round(f.alt) + " m") +
            (f.altAcc ? " " + (useMiles() ? "±" + Math.round(f.altAcc * 3.28084) + " ft" : "±" + Math.round(f.altAcc) + " m") : "")))
        : esc(none));
      add(tr("Speed"), f.speed != null && isFinite(f.speed)
        ? esc(ISO(useMiles() ? Math.round(f.speed * 2.23694) + " mph" : Math.round(f.speed * 3.6) + " km/h"))
        : esc(none));
      const hd = f.course != null && isFinite(f.course) && (f.speed || 0) > 0.7 ? f.course : loc.compassHeading;
      add(tr("Heading"), hd != null && isFinite(hd)
        ? '<i style="transform:rotate(' + Math.round(hd) + 'deg)" aria-hidden="true">↑</i>' + esc(ISO(Math.round(hd) + "°"))
        : esc(none));
      if (!gpsSky.sats && !gpsSky.failed) loadGpsSats();
      add(tr("GPS satellites"), esc(gpsSky.sats ? tr("{n} above you", { n: gpsSatsAbove(f.lat, f.lon) })
        : gpsSky.failed ? tr("Couldn't load") : tr("Checking…")));
      const ago = Math.max(0, Math.round((Date.now() - loc.lastFixAt) / 1000));
      add(tr("Updated"), esc(ago < 3 ? tr("Just now") : ago < 120 ? tr("{n} s ago", { n: ago }) : tr("Last seen {n} min ago", { n: Math.round(ago / 60) })));
    }
    $("gpsRows").innerHTML = rows.join("");
    $("gpsRows").hidden = !rows.length;
    $("gpsNote").hidden = !f;
    $("gpsNote").textContent = tr("Satellites are worked out from their orbits. Browsers don't share how many your phone is using.");
    if (!$("gpsCard").hidden && $("gpsCard").offsetHeight !== gpsCardH) requestAnimationFrame(keepDotAboveCard);
    $("gpsCopy").hidden = !f;
  }

  function startLocation(fromTap) {
    if (!window.isSecureContext) {
      showNotice("insecure", {
        title: tr("Location needs a secure link"),
        text: tr("Browsers only share your location with pages opened over https."),
        steps: [tr("Open ElaGo! using its https:// address.")], sticky: true
      });
      return;
    }
    if (!("geolocation" in navigator)) {
      showNotice("nogeo", {
        icon: "i-nogps", title: tr("This browser can't find your location"),
        text: tr("You can still search and browse the map."),
        steps: [tr("Try the latest Chrome or Safari.")]
      });
      return;
    }

    // iPhone asks separately for the compass, and only straight after a tap
    if (fromTap) requestCompass(); else listenCompass();

    store.set("locOn", true);
    $("turnOnCard").hidden = true;
    updateBottomCards();
    hideNotice("blocked");

    if (loc.watchId != null) navigator.geolocation.clearWatch(loc.watchId);
    loc.on = true;
    loc.following = !route.open;
    setLocateState();
    if (!loc.fix) setGps("wait", tr("Finding you…"));

    watchLocation();

    clearTimeout(loc.noFixTimer);
    loc.noFixTimer = setTimeout(() => {
      if (loc.on && !loc.fix) showNoSignal();
    }, isMobile ? 20000 : 10000);
    clearInterval(loc.nudgeTimer);
    if (!window.ElagoAndroid) loc.nudgeTimer = setInterval(nudgeLocation, 8000);
  }

  function watchLocation() {
    if (loc.watchId != null) navigator.geolocation.clearWatch(loc.watchId);
    loc.watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, {
      enableHighAccuracy: true,
      maximumAge: 0
    });
  }

  // Browsers can go silent: no position and no error (Chrome and Edge do while Windows itself hasn't
  // said yes). Until the first position arrives, also ask for a quick rough one from Wi-Fi or masts.
  function nudgeLocation() {
    if (!loc.on || loc.fix) { clearInterval(loc.nudgeTimer); return; }
    if (document.hidden) return;
    navigator.geolocation.getCurrentPosition((p) => { if (loc.on && !loc.fix) onPosition(p); }, () => {},
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 7000 });
  }

  // Back from the settings (or another tab) and still no position: start asking afresh
  function retryLocation() {
    if (document.hidden || window.ElagoAndroid || !loc.on || loc.fix) return;
    watchLocation();
    nudgeLocation();
  }

  function showNoSignal() {
    const windows = !isMobile && /Windows/.test(ua);
    if (windows) {
      showNotice("nosignal", {
        icon: "i-nogps", tone: "warn", title: tr("This computer hasn't reported a location yet."),
        text: tr("Allowing this website isn't always enough: Windows must also let your browser use your location."),
        steps: [
          tr("Open Windows Settings → Privacy & security → Location. Switch on Location services and “Let desktop apps access your location”, and your browser if it's in the list."),
          tr("Click the icon just left of the web address, reset the Location permission and reload the page. If Windows asks too, choose Yes."),
          tr("Still nothing? Check that Wi-Fi is on, then close every browser window and open it again.")
        ],
        action: { label: tr("Try again"), run: () => { hideNotice("nosignal"); startLocation(true); } }
      });
      return;
    }
    showNotice("nosignal", {
      icon: "i-nogps", tone: "warn", title: tr("No GPS signal yet"),
      text: isMobile ? tr("ElaGo! is still looking for you. Buildings and tunnels block GPS.")
                     : tr("This computer hasn't reported a location yet."),
      steps: isMobile
        ? [tr("Step outside or move near a window."), tr("Check that your phone's Location is switched on.")]
        : [tr("Check that Wi-Fi is on — computers find their location through it.")],
      action: { label: tr("Try again"), run: () => { hideNotice("nosignal"); startLocation(true); } }
    });
  }

  function onPosition(p) {
    const c = p.coords;
    const fix = {
      lon: c.longitude, lat: c.latitude, acc: c.accuracy,
      speed: c.speed, course: c.heading, t: p.timestamp || Date.now(),
      alt: c.altitude, altAcc: c.altitudeAccuracy
    };
    const first = !loc.fix, was = loc.fix;
    // A sudden rough reading (Wi-Fi or a phone mast) that still agrees with a good one from moments
    // ago tells us nothing new: keep the good one, so the dot doesn't jump away from you
    if (was && !nav.on && fix.acc > 100 && fix.acc > was.acc * 3 && Date.now() - loc.lastFixAt < 15000 &&
        distanceM([was.lon, was.lat], [fix.lon, fix.lat]) <= fix.acc + was.acc) return;
    loc.fix = fix;
    loc.lastFixAt = Date.now();
    clearTimeout(loc.noFixTimer);
    hideNotice("nosignal");
    hideNotice("blocked");
    meEl.classList.remove("stale");
    meEl.classList.toggle("low-acc", loc.fix.acc > 25);

    store.set("lastPos", [+fix.lon.toFixed(5), +fix.lat.toFixed(5)]);

    if (map) {
      if (!meMarker) {
        meMarker = new maplibregl.Marker({ element: meEl, anchor: "center", rotationAlignment: "map", pitchAlignment: "map" })
          .setLngLat([fix.lon, fix.lat]).addTo(map);
      } else if (!nav.on) {
        glideMe(fix.lon, fix.lat);
      }
      updateAccuracyCircle();
    }

    // Accuracy in the top bar
    const a = fix.acc;
    setGps(a <= 20 ? "good" : a <= 100 ? "fair" : "poor", tr("GPS {accuracy}", { accuracy: fmtAccuracy(a) }));

    // Weak accuracy: warn after two poor readings in a row, clear when it improves
    if (a > 100) {
      loc.weakCount++;
      if (loc.weakCount >= 2) {
        showNotice("weak", {
          icon: "i-nogps", tone: "warn", title: tr("Your position is rough"),
          text: tr("Accuracy is about {distance}, so the blue circle shows where you could be.", { distance: fmtDistance(a) }),
          steps: isMobile
            ? [tr("Step outside or away from tall buildings."), tr("In your phone's location settings, turn on “Improve accuracy” (Android) or Precise Location (iPhone).")]
            : [tr("Computers locate you by Wi-Fi, which is often hundreds of metres off. A phone is far more precise.")]
        });
      }
    } else if (a <= 50) {
      loc.weakCount = 0;
      hideNotice("weak");
    }

    if (first) {
      setLocateState();
      if (loc.following && map) {
        camBusy = true;
        // The app opens where you last were: if you're still there, there's nowhere to fly to
        const c = map.getCenter(), near = distanceM([c.lng, c.lat], [fix.lon, fix.lat]) < 60 && map.getZoom() > 15.9;
        map.once("moveend", () => { camBusy = false; });      // before the flight: a flight of no length ends at once
        // A rough position: stay far enough out to see the whole circle you could be in
        const box = map.getContainer(), fits = Math.log2(78271.5 * Math.cos(fix.lat * Math.PI / 180) *
          0.6 * Math.min(box.clientWidth, box.clientHeight) / (2 * Math.max(fix.acc, 1)));
        map.flyTo({ center: [fix.lon, fix.lat], zoom: fix.acc > 100 ? Math.max(3, Math.min(16, fits)) : Math.max(map.getZoom(), 16),
          duration: reduceMotion.matches || near ? 0 : 1400, essential: false });
      }
    } else {
      scheduleCam();
    }
    scheduleHeading();
    updatePlaceDistance();
    if (!$("searchSheet").hidden) refreshDistances();
    if (nav.on) { noteMoving(fix); navOnFix(fix); } else onRouteFix();
  }

  function onPositionError(err) {
    if (err.code === 1) { // PERMISSION_DENIED
      if (loc.watchId != null) navigator.geolocation.clearWatch(loc.watchId);
      loc.watchId = null;
      loc.on = false;
      loc.following = false;
      clearTimeout(loc.noFixTimer);
      setLocateState();
      setGps("poor", tr("Location blocked"));
      store.set("locOn", false);
      $("turnOnCard").hidden = false;
      updateBottomCards();
      showNotice("blocked", {
        icon: "i-nogps", title: tr("Location is blocked"),
        text: tr("ElaGo! can't see where you are, so it can't show the blue dot or guide you."),
        steps: blockedSteps(),
        action: { label: tr("Try again"), run: () => startLocation(true) }
      });
    } else { // POSITION_UNAVAILABLE or TIMEOUT
      if (!loc.fix || Date.now() - loc.lastFixAt > 15000) showNoSignal();
    }
  }

  function updateAccuracyCircle() {
    const src = map && map.getSource("accuracy");
    if (!src) return;
    // While navigating the arrow sits on the route, so the raw GPS circle would look out of place
    if (nav.on || !loc.fix) { src.setData(emptyFC()); return; }
    src.setData(circlePolygon(loc.fix.lon, loc.fix.lat, loc.fix.acc));
  }

  // Grey dot if no update for a minute (we never invent a position)
  setInterval(() => {
    if (!loc.on || !loc.fix) return;
    const age = Date.now() - loc.lastFixAt;
    // No news for 30 s. Someone standing still may simply get no new readings (computers
    // only report again when they move), so ask for a fresh position before saying anything.
    if (age > 30000 && !nav.on && !notices.nosignal && !loc.checking) checkSignal();
    if (age > 60000) {
      meEl.classList.add("stale");
      setGps("poor", tr("Last seen {n} min ago", { n: Math.round(age / 60000) }));
    }
  }, 5000);

  function checkSignal() {
    loc.checking = true;
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      loc.checking = false;
      clearTimeout(guard);
      if (!ok && loc.on && !nav.on && Date.now() - loc.lastFixAt > 30000) showSignalLost();
    };
    const guard = setTimeout(() => finish(false), 16000);
    try {
      navigator.geolocation.getCurrentPosition(
        (p) => { if (!done && loc.on) onPosition(p); finish(true); },
        () => finish(false),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    } catch (e) { finish(false); }
  }

  // Signal lost after we had it (tunnels, car parks, indoors). Navigation says so in its own bar.
  function showSignalLost() {
    const age = Date.now() - loc.lastFixAt;
    if (notices.nosignal) return;
      showNotice("nosignal", {
        icon: "i-nogps", tone: "warn", title: tr("GPS signal lost"),
        text: age < 90000
          ? tr("No new position for {n} seconds. The dot shows where you were last seen.", { n: Math.round(age / 1000) })
          : tr("No new position for {n} minutes. The dot shows where you were last seen.", { n: Math.round(age / 60000) }),
        steps: isMobile
          ? [tr("Step outside or move near a window."), tr("Check that your phone's Location is switched on.")]
          : [tr("Check that Wi-Fi is on — computers find their location through it.")],
        action: { label: tr("Try again"), run: () => { hideNotice("nosignal"); startLocation(true); } }
      });
  }

  /* ---------- Compass ---------- */

  function requestCompass() {
    const DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === "function") {
      // iPhone: must be called right inside the tap
      DOE.requestPermission()
        .then((state) => {
          if (state === "granted") { isIOSCompassGranted = true; listenCompass(); }
          else toast(tr("Compass is off. Your direction will show once you start moving."), 3600);
        })
        .catch(() => { /* not allowed outside a tap; we'll ask on the next tap */ });
    } else {
      listenCompass();
    }
  }

  function listenCompass() {
    if (loc.compassListening) return;
    const DOE = window.DeviceOrientationEvent;
    if (!DOE) return;
    if (typeof DOE.requestPermission === "function" && !isIOSCompassGranted) {
      // On iPhone, listening without permission gives nothing; wait for a tap
      return;
    }
    loc.compassListening = true;
    if ("ondeviceorientationabsolute" in window) {
      window.addEventListener("deviceorientationabsolute", onOrientation);
    } else {
      window.addEventListener("deviceorientation", onOrientation);
    }
  }
  let isIOSCompassGranted = false;

  function screenAngle() {
    if (screen.orientation && typeof screen.orientation.angle === "number") return screen.orientation.angle;
    if (typeof window.orientation === "number") return window.orientation;
    return 0;
  }

  function onOrientation(e) {
    let h = null;
    if (typeof e.webkitCompassHeading === "number" && e.webkitCompassHeading >= 0) {
      h = e.webkitCompassHeading;          // iPhone: degrees from north
    } else if (e.absolute && typeof e.alpha === "number") {
      h = 360 - e.alpha;                    // Android: alpha counts the other way
    }
    if (h == null) return;
    loc.compassHeading = (h + screenAngle() + 360) % 360;
    loc.compassAt = Date.now();
    scheduleHeading();
  }

  // While moving, GPS course is more reliable than the compass
  function currentHeading() {
    const f = loc.fix;
    if (f && f.speed != null && f.speed > 1.5 && f.course != null && !isNaN(f.course)) return f.course;
    if (loc.compassHeading != null && Date.now() - loc.compassAt < 3000) return loc.compassHeading;
    return null;
  }

  let shownHeading = null;
  let headingRaf = 0;
  function scheduleHeading() { if (!headingRaf) headingRaf = requestAnimationFrame(renderHeading); }
  function renderHeading() {
    headingRaf = 0;
    if (nav.on) return;
    const target = currentHeading();
    if (target == null) { meEl.classList.remove("has-heading"); return; }
    meEl.classList.add("has-heading");
    if (shownHeading == null || reduceMotion.matches) {
      shownHeading = target;
    } else {
      const d = angleDiff(shownHeading, target);
      shownHeading = (shownHeading + d * 0.25 + 360) % 360;
      if (Math.abs(d) > 0.5) scheduleHeading();
    }
    if (meMarker) meMarker.setRotation(shownHeading);
    if (loc.headingMode) scheduleCam();
  }

  /* ---------- Camera that follows you ---------- */

  let camRaf = 0;
  let camBusy = false, flightN = 0;
  // One flight of the map: the cameras that follow you wait until it has landed. Listening starts before the flight,
  // because one without animation lands at once; and if no landing is ever reported, the wait ends by itself.
  function fly(options, landed) {
    const n = ++flightN;
    const done = () => {
      if (n !== flightN || !camBusy) return;                    // a newer flight took over
      clearTimeout(late);
      camBusy = false;
      if (landed) landed();
      if (nav.on) scheduleNavCam();
    };
    const late = setTimeout(done, (options.duration || 0) + 1500);
    map.stop();                                                 // lands whatever was still flying
    camBusy = true;
    map.once("moveend", done);
    map.easeTo(options);
  }
  function scheduleCam() { if (!camRaf) camRaf = requestAnimationFrame(camTick); }
  function camTick() {
    camRaf = 0;
    if (nav.on) return;
    if (!map || !loc.following || !loc.fix || camBusy || pointersDown > 0 || map.isMoving()) return;
    const c = map.getCenter();
    const k = reduceMotion.matches ? 1 : 0.18;
    const lng = c.lng + (loc.fix.lon - c.lng) * k;
    const lat = c.lat + (loc.fix.lat - c.lat) * k;
    const opts = { center: [lng, lat] };
    let more = distanceM([c.lng, c.lat], [loc.fix.lon, loc.fix.lat]) > 0.3;
    if (loc.headingMode && shownHeading != null) {
      const b = map.getBearing();
      const d = angleDiff(b, shownHeading);
      if (Math.abs(d) > 0.5) { opts.bearing = b + d * (reduceMotion.matches ? 1 : 0.2); more = true; }
    }
    if (!more) return;
    map.jumpTo(opts);
    scheduleCam();
  }

  function stopFollowing() {
    if (!loc.following && !loc.headingMode) return;
    loc.following = false;
    loc.headingMode = false;
    setLocateState();
  }

  function setLocateState() {
    const btn = $("locateBtn");
    let state = "off";
    if (loc.on && !loc.fix) state = "wait";
    else if (loc.on && loc.following) state = loc.headingMode ? "heading" : "follow";
    btn.dataset.state = state;
    $("locateIcon").setAttribute("href", state === "heading" ? "#i-heading" : "#i-locate");
    btn.setAttribute("aria-label",
      state === "follow" ? tr("Following you. Tap to turn the map with you") :
      state === "heading" ? tr("Map turns with you. Tap to point north") : tr("Show my location"));
    applyZoomAround();
    updateCompassButton();
  }

  // Pinch and scroll zoom keep you in the middle while following.
  // Only switched when no finger is on the map, so a gesture is never cut short.
  let zoomAroundCenter = null;
  function applyZoomAround() {
    if (!map || pointersDown > 0) return;
    const want = loc.following;
    if (want === zoomAroundCenter) return;
    zoomAroundCenter = want;
    const opts = want ? { around: "center" } : undefined;
    map.scrollZoom.disable(); map.scrollZoom.enable(opts);
    map.touchZoomRotate.disable(); map.touchZoomRotate.enable(opts);
  }

  function onLocateTap() {
    if (!loc.on) { startLocation(true); return; }
    // Each tap is also our chance to ask for the iPhone compass
    if (!loc.compassListening) requestCompass();

    if (!loc.fix) { toast(tr("Still looking for you…")); return; }

    if (!loc.following) {
      loc.following = true;
      fly({ center: [loc.fix.lon, loc.fix.lat], zoom: Math.max(map.getZoom(), 15), duration: reduceMotion.matches ? 0 : 700 });
    } else if (!loc.headingMode) {
      if (currentHeading() == null) {
        toast(isMobile ? tr("Direction appears once your compass wakes up or you start moving.") : tr("This device has no compass."), 3200);
      } else {
        loc.headingMode = true;
        scheduleCam();
      }
    } else {
      loc.headingMode = false;
      fly({ bearing: 0, duration: reduceMotion.matches ? 0 : 500 });
    }
    setLocateState();
  }

  function updateCompassButton() {
    if (!map) return;
    if (nav.on) return;                                         // it's hidden then; navigation has its own
    const b = map.getBearing();
    const show = (Math.abs(b) > 1 || map.getPitch() > 2) && !loc.headingMode;
    $("compassBtn").hidden = !show;
    $("compassNeedle").style.transform = "rotate(" + (-b) + "deg)";
  }

  /* ---------- Places on the map ---------- */

  let place = null;          // the place whose card is open
  let placeMarker = null;    // the bigger pin on the selected place
  let addrAbort = null;

  /* Places from Overture Maps (places-worker.js): Malaysia's are kept inside the app, the rest of the world is
     read square by square where you look (places-world.js) */
  const more = {
    worker: null, jobs: new Map(), n: 0,
    ask(m, stop) {
      if (!CFG.morePlaces || !window.Worker) return Promise.resolve([]);
      if (!more.worker) {
        more.worker = new Worker("places-worker.js");
        const lessData = navigator.connection && navigator.connection.saveData;
        more.worker.postMessage({ op: "setup", world: lessData ? "" : CFG.worldPlaces || "", tiles: CFG.tiles });
        more.worker.onmessage = (e) => {
          const j = more.jobs.get(e.data.id);
          more.jobs.delete(e.data.id);
          if (j) { if (e.data.err) j[1](new Error(e.data.err)); else j[0](e.data.r); }
        };
        more.worker.onerror = () => { more.jobs.forEach((j) => j[1](new Error("places"))); more.jobs.clear(); };
      }
      m.id = ++more.n;
      const id = m.id;
      if (stop) stop.signal.addEventListener("abort", () => { if (more.jobs.has(id)) more.worker.postMessage({ op: "drop", of: id }); });
      return new Promise((ok, no) => { more.jobs.set(m.id, [ok, no]); more.worker.postMessage(m); });
    }
  };
  function fromMore(p) {
    const fam = window.ElagoStyle.familyOf(p.cls), sub = pretty(p.word);
    const plain = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const kind = fam.id === "place" ? sub || tr("Place")
      : !sub || plain(fam.label).includes(plain(sub)) || plain(sub).includes(plain(fam.label)) ? fam.label : fam.label + " · " + sub;
    return { id: "more:" + p.lat.toFixed(5) + "," + p.lon.toFixed(5) + ":" + p.name, name: p.name, cls: p.cls, kind,
             lon: p.lon, lat: p.lat, addr: p.addr || "", phone: p.phone || "", world: !!p.world };
  }
  const moreSearch = (q, bias, limit) => more.ask({ op: "search", q, bias, limit }).then((l) => mergePlaces(l.map(fromMore), [])).catch(() => []);
  // Two lists into one, taking turns, without showing the same place twice
  function mergePlaces(a, b) {
    const out = [];
    const put = (it) => {
      if (it && !out.some((o) => (Math.abs(o.lat - it.lat) < 0.002 && Math.abs(o.lon - it.lon) < 0.002 && sameName(o.name, it.name)) ||
          (o.name === it.name && hasAddr(it.addr) && o.addr === it.addr && it.addr.length > 20))) out.push(it);
    };
    for (let i = 0; i < Math.max(a.length, b.length); i++) { put(a[i]); put(b[i]); }
    return out;
  }

  function placesNear(point, pad) {
    if (!map) return [];
    const layers = ["results-pins", "poi", "poi-more"].filter((id) => map.getLayer(id));
    if (!layers.length) return [];
    return map.queryRenderedFeatures(
      [[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]], { layers });
  }

  // The names of countries, states, towns and smaller areas on the map
  const AREA_NAMES = ["place-country", "place-state", "place-city", "place-town", "place-village", "place-island", "place-neighbourhood"];
  function areaNameAt(point, pad) {
    const layers = map ? AREA_NAMES.filter((id) => map.getLayer(id)) : [];
    if (!layers.length) return null;
    return map.queryRenderedFeatures([[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]], { layers })[0] || null;
  }
  // The same card and outline as when you search for it
  function areaFrom(f) {
    const p = f.properties || {}, [lon, lat] = f.geometry.coordinates, cls = p.class;
    const names = [p["name:en"], p["name:ms"], p.name, p["name:latin"]].filter(Boolean).map(countryKey);
    const known = cls === "country" ? countries().find((c) => c.code === p.iso_a2) || countries().find((c) => c.code.length === 2 && c.keys.some((k) => names.includes(k)))
      : cls === "state" || cls === "province" ? countries().find((c) => c.code.length > 2 && c.keys.some((k) => names.includes(k)) &&
          lon > c.box[0] - 0.3 && lon < c.box[2] + 0.3 && lat > c.box[1] - 0.3 && lat < c.box[3] + 0.3) : null;
    if (known) return Object.assign(countryPlace(known), { zoomTo: true });
    const [kind, r] = { country: ["Country", 4], state: ["State", 1.2], province: ["State", 1.2], city: ["City", 0.12], town: ["Town", 0.05],
                        village: ["Village", 0.006], hamlet: ["Village", 0.005], island: ["Island", 0.06] }[cls] || ["Neighbourhood", 0.005];
    return { id: "area:" + lon.toFixed(4) + "," + lat.toFixed(4), name: p["name:" + I18N.code] || p.name || p["name:latin"], cls: "", osmKey: "place", kind: tr(kind),
             localName: p.name || "", level: r > 1 ? (cls === "country" ? "country" : "state") : ["city", "town", "village", "hamlet"].includes(cls) ? "city" : "area", around: Math.max(0.03, r), big: r > 1, addr: "", lon, lat, zoomTo: true, fitArea: true, extent: [lon - r, lat + r, lon + r, lat - r] };
  }

  function onMapTap(e) {
    if (!$("gpsCard").hidden) { toggleGpsCard(false); return; }
    if (pick.on) return;
    if (closePanels()) return;
    if (nav.on) return;
    if (route.open) {
      const r = isMobile ? 14 : 8;
      const box = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
      const alt = map.getLayer("route-alt") ? map.queryRenderedFeatures(box, { layers: ["route-alt"] }) : [];
      if (alt.length) selectAlt(Number(alt[0].properties.alt));
      return;
    }
    // Right on an area's name? Else a generous tap area for fingers: pins first, then names
    let hits = placesNear(e.point, 1), name = hits.length ? null : areaNameAt(e.point, 1);
    if (!hits.length && !name) hits = placesNear(e.point, isMobile ? 14 : 6);
    if (!hits.length && !name) name = areaNameAt(e.point, isMobile ? 8 : 3);
    if (name) { openPlace(areaFrom(name)); return; }
    if (!hits.length) { if (place) closePlace(); return; }
    const f = hits[0];
    const p = f.properties || {};
    if (f.layer && f.layer.id === "results-pins" && p.json) {
      try { openPlace(JSON.parse(p.json)); return; } catch (err) { /* fall through */ }
    }
    if (f.layer && f.layer.id === "poi-more") {
      openPlace(fromMore({ name: p.name, cls: p.class || "", word: p.word || "", addr: p.addr, phone: p.phone,
                           lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
      return;
    }
    openPlace({
      id: (p.class || "") + ":" + f.id + ":" + p.name,
      name: p.name || p["name:latin"] || tr("Unnamed place"),
      cls: p.class, subclass: p.subclass,
      lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1]
    });
  }

  /* ---------- Hold a spot on the map: a pin for directions ----------
     Works with a finger or the mouse. The pin is never kept: not in recent places, not in recent trips. */
  const press = { timer: null, at: null, done: false, place: null, lastUp: 0 };
  function wireLongPress() {
    const HOLD = 500, MOVE = 10;
    const cancel = () => { clearTimeout(press.timer); press.timer = null; };
    let touchAt = 0, from = null;
    const start = (e, touch) => {
      if (touch) touchAt = Date.now();
      else if (Date.now() - touchAt < 1000) return;                     // the browser's own mouse copy of a touch
      cancel();
      press.done = false;
      const o = e.originalEvent;
      if (o.target !== map.getCanvas()) return;                         // on a pin or a marker of ours
      if (touch ? o.touches.length !== 1 : o.button !== 0 || o.ctrlKey || o.shiftKey) return;
      if (Date.now() - press.lastUp < 350) return;                      // double tap and hold is zooming
      press.at = e.point;
      from = touch ? o.touches[0] : o;
      press.timer = setTimeout(() => { press.timer = null; longPress(press.at); }, HOLD);
    };
    const moved = (e) => {
      if (!press.timer) return;
      const p = e.touches ? e.touches[0] : e;
      if (!p || Math.hypot(p.clientX - from.clientX, p.clientY - from.clientY) > MOVE) cancel();
    };
    const end = (e) => {
      cancel();
      if (e.originalEvent) touchAt = Date.now();
      press.lastUp = Date.now();
      const pl = press.place;
      press.place = null;
      if (pl && place === pl && !route.open && !nav.on) showPlaceOnMap(pl);   // the map waits until you let go
    };
    map.on("touchstart", (e) => start(e, true));
    map.on("mousedown", (e) => start(e, false));
    // Straight from the page: the map keeps these to itself while it is being dragged
    window.addEventListener("touchmove", moved, { capture: true, passive: true });
    window.addEventListener("mousemove", moved, true);
    ["touchend", "touchcancel"].forEach((n) => map.on(n, end));
    window.addEventListener("mouseup", (e) => { if (press.timer || press.place) end(e); }, true);
    ["zoomstart", "rotatestart", "pitchstart"].forEach((n) => map.on(n, (e) => { if (e.originalEvent) cancel(); }));
  }
  function longPress(point) {
    if (pick.on || nav.on || route.open) return;
    const at = map.unproject(point), back = map.project(at);
    if (Math.hypot(back.x - point.x, back.y - point.y) > 4) return;     // the sky around the globe
    press.done = true;                                                  // letting go isn't a tap too
    closePanels();
    if (!$("gpsCard").hidden) toggleGpsCard(false);
    // On a place or a name: that place, the same as a tap
    if (placesNear(point, 1).length || areaNameAt(point, 1)) { onMapTap({ point }); return; }
    const lon = at.wrap().lng, lat = at.lat;
    if (navigator.vibrate) { try { navigator.vibrate(15); } catch (e) { /* ignore */ } }
    const pl = { id: "pin:" + lat.toFixed(6) + "," + lon.toFixed(6), name: tr("Dropped pin"), kind: plusCode(lat, lon), cls: "", lon, lat, dropped: true };
    press.place = pl;
    openPlace(pl);
  }

  /* ---------- The outline of the open area ----------
     Only areas get one, and only of their own kind: a country its country, a state its state, a city its city,
     an area (district, neighbourhood, postcode) that area. Shops, malls, streets and addresses get none.
     Countries and Malaysia's states: kept in the app (outlines.json). The rest: TomTom, or else OpenStreetMap
     (Nominatim). Only the name or number of the place is sent, never where you are. */
  const LEVEL_TT = { country: ["Country"], state: ["CountrySubdivision"], city: ["Municipality"],
                     area: ["MunicipalitySubdivision", "Neighbourhood", "CountrySecondarySubdivision", "PostalCodeArea"] };
  const levelOfOsm = (t) => (t === "country" ? "country" : /^(state|province|region|territory)$/.test(t) ? "state" : /^(city|town|village|hamlet|municipality)$/.test(t) ? "city" : "area");
  function levelOf(pl) {
    if (pl.level) return pl.level;
    if (pl.osmKey !== "place" && pl.osmKey !== "boundary") return "";
    const is = (...k) => k.some((x) => pl.kind === tr(x));                     // from an older list of recent places
    return is("Country") ? "country" : is("State") ? "state" : is("City", "Town", "Village") ? "city" : "area";
  }
  const area = { seq: 0, data: null, shapes: null, abort: null };
  function showArea() {
    const src = map && map.getSource("area");
    if (src) src.setData(area.data && place && !route.open && !nav.on ? area.data : emptyFC());
  }
  function drawArea(pl, geometry) {
    if (place !== pl) return false;
    const shapes = (geometry || []).filter((g) => g && /Polygon$/.test(g.type));
    if (!shapes.length) return false;
    area.data = { type: "FeatureCollection", features: shapes.map((g) => ({ type: "Feature", properties: {}, geometry: g })) };
    showArea();
    return true;
  }
  function clearArea() {
    area.seq++;
    area.data = null;
    if (area.abort) area.abort.abort();
    showArea();
  }
  async function highlight(pl) {
    clearArea();
    const seq = area.seq, ac = area.abort = new AbortController();
    const timer = setTimeout(() => ac.abort(), 9000);
    const json = async (url) => { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); };
    const mine = () => seq === area.seq && place === pl;
    // The whole area in view, once the card's own move is over (not if you have moved the map yourself meanwhile)
    const fitArea = ([w, s, e, n]) => {
      const go = () => { if (mine() && !route.open && !nav.on) map.fitBounds([[w, s], [e, n]], { padding: 20, maxZoom: 15, duration: reduceMotion.matches ? 0 : 500 }); };
      let touched = false;
      if (!map.isMoving()) return go();
      map.once("dragstart", () => { touched = true; });
      map.once("moveend", () => { if (!touched) go(); });
    };
    try {
      if (pl.shape) {                                      // a country or a state
        area.shapes = area.shapes || fetch("outlines.json").then((r) => r.json()).catch(() => { area.shapes = null; return {}; });
        const all = await area.shapes;
        if (mine() && all[pl.shape]) drawArea(pl, [{ type: "MultiPolygon", coordinates: all[pl.shape] }]);
        return;
      }
      const level = levelOf(pl);
      if (!level) return;
      const around = pl.around || { country: 20, state: 1.2, city: 0.12, area: 0.05 }[level], ref = osmRefOf(pl), exact = /^[RW]/.test(ref);
      if (!pl.geo && !exact && CFG.searchFast && CFG.areaShapes && CFG.trafficKey) {      // which area is it?
        try {
          const lang = TT_LANG[I18N.code];
          const d = await json(CFG.searchFast + encodeURIComponent((pl.localName || pl.name).replace(/[/\\?#]/g, " ")) + ".json?key=" + encodeURIComponent(CFG.trafficKey) + (lang ? "&language=" + lang : "") +
            "&idxSet=Geo&limit=8&lon=" + pl.lon.toFixed(3) + "&lat=" + pl.lat.toFixed(3) + "&radius=" + Math.round(Math.max(4000, around * 111000 * 1.5)));
          if (!mine()) return;
          const names = [pl.name, pl.localName].filter(Boolean).map(countryKey);
          const fits = (d.results || []).filter((x) => x.position && x.dataSources && x.dataSources.geometry && LEVEL_TT[level].includes(x.entityType));
          const hit = fits.find((x) => { const a = x.address || {};
            return [(a.freeformAddress || "").split(",")[0], level === "state" ? a.countrySubdivisionName || a.countrySubdivision : ""].some((n) => n && names.includes(countryKey(n))); }) ||
            // The same city under another name (Melaka City, Bandaraya Melaka)
            (level === "city" && around >= 0.1 ? fits.find((x) => distanceM([x.position.lon, x.position.lat], [pl.lon, pl.lat]) < 6000) : null);
          if (hit) { pl.geo = hit.dataSources.geometry.id; pl.fits = hit.viewport; }
        } catch (e) { if (ac.signal.aborted) return; }
      }
      if (pl.geo && CFG.areaShapes && CFG.trafficKey) {
        try {
          const d = await json(CFG.areaShapes + "?key=" + encodeURIComponent(CFG.trafficKey) + "&geometries=" + encodeURIComponent(pl.geo) + "&geometriesZoom=14");
          const g = ((d.additionalData || [])[0] || {}).geometryData;
          if (!mine()) return;
          if (g && drawArea(pl, (g.features || []).map((f) => f.geometry))) {
            const v = pl.fits;
            if (v) fitArea([v.topLeftPoint.lon, v.btmRightPoint.lat, v.btmRightPoint.lon, v.topLeftPoint.lat]);
            return;
          }
        } catch (e) { if (ac.signal.aborted) return; }
      }
      if (!CFG.placeDetails) return;
      // Nominatim asks apps to send at most one request a second
      const wait = details.lastAt + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (!mine()) return;
      details.lastAt = Date.now();
      const ask = "&format=json&polygon_geojson=1&polygon_threshold=0.0003";
      const found = await json(exact ? CFG.placeDetails + "?osm_ids=" + ref + ask
        : CFG.placeDetails.replace(/lookup$/, "search") + "?q=" + encodeURIComponent(pl.localName || pl.name) + "&limit=5" + ask +
            "&bounded=1&viewbox=" + [pl.lon - around, pl.lat + around, pl.lon + around, pl.lat - around].map((n) => n.toFixed(3)).join(","));
      if (!mine()) return;
      // The right one: of the same kind (never the state for a city with its name), and around this spot
      const hit = (Array.isArray(found) ? found : []).find((x) => x.geojson && /Polygon$/.test(x.geojson.type) && /^(boundary|place|landuse)$/.test(x.class) && (exact || levelOfOsm(x.addresstype) === level) &&
        x.boundingbox && pl.lat > x.boundingbox[0] - 0.05 && pl.lat < +x.boundingbox[1] + 0.05 && pl.lon > x.boundingbox[2] - 0.05 && pl.lon < +x.boundingbox[3] + 0.05);
      if (!hit || !drawArea(pl, [hit.geojson])) return;
      const b = hit.boundingbox.map(Number);
      if (pl.fitArea) fitArea([b[2], b[0], b[3], b[1]]);
    } catch (e) { /* no outline then: the pin still shows the place */ } finally { clearTimeout(timer); }
  }

  const NO_ADDR = "No address on record.";
  const hasAddr = (a) => !!a && a !== NO_ADDR && a !== tr(NO_ADDR);
  const addrText = (a) => (a === NO_ADDR ? tr(NO_ADDR) : a);
  // OpenStreetMap place types ("fast_food" → "Fast food"), in your language when we have the word
  const pretty = (s) => s ? tr((s.charAt(0).toUpperCase() + s.slice(1)).replace(/_/g, " ")) : "";

  // Big places (malls, schools, parks…): their middle can be far from the pin, so look for them by name around it,
  // to find their opening hours and phone
  const HAS_GROUNDS = /^(mall|shop|department_store|hospital|school|college|university|park|stadium|sports_centre|zoo|theme_park|attraction|golf|golf_course|airport|aerodrome|museum|castle|cemetery|place_of_worship)$/;
  async function findGrounds(pl) {
    const seq = area.seq, ac = area.abort || new AbortController();
    const timer = setTimeout(() => ac.abort(), 12000);
    try {
      const wait = details.lastAt + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (seq !== area.seq || place !== pl) return;
      details.lastAt = Date.now();
      const d = 0.008;
      const res = await fetch(CFG.placeDetails.replace(/lookup$/, "search") + "?q=" + encodeURIComponent(pl.name) + "&limit=5&bounded=1&format=json&polygon_geojson=1&viewbox=" +
        [pl.lon - d, pl.lat + d, pl.lon + d, pl.lat - d].map((n) => n.toFixed(4)).join(","), { signal: ac.signal });
      if (!res.ok) return;
      const found = await res.json();
      const hit = (Array.isArray(found) ? found : []).find((x) => x.geojson && /Polygon$/.test(x.geojson.type) && !/^(highway|boundary|place)$/.test(x.class) && sameName(x.name, pl.name));
      if (!hit || seq !== area.seq || place !== pl) return;
      pl.osmRef = hit.osm_type.charAt(0).toUpperCase() + hit.osm_id;      // now its opening hours and phone can be found too
      loadPlaceDetails(pl);
    } catch (e) { /* no outline then */ } finally { clearTimeout(timer); }
  }

  function openPlace(pl) {
    place = pl;
    const fam = window.ElagoStyle.familyOf(pl.cls);
    const card = $("placeCard");
    card.style.setProperty("--c", fam.color);
    $("placePin").src = window.ElagoStyle.pinPicture(window.ElagoStyle.pinFor(pl));
    const sub = pretty(pl.subclass);
    // Skip the detail when it only repeats the type (e.g. "Café · Cafe")
    const plain = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const same = !sub || plain(sub) === plain(fam.label) || plain(fam.label).includes(plain(sub));
    $("placeType").textContent = pl.kind || (same ? fam.label : fam.label + " · " + sub);
    $("placeName").textContent = pl.name;
    resetPlaceExtras(pl);
    updatePlaceDistance();
    updateSaveButton();
    updateHomeButton();

    // Address from Photon. Only the place's position is sent, never yours.
    $("placeAddr").textContent = pl.addr ? addrText(pl.addr) : tr("Looking up the address…");
    startPlaceDetails(pl);
    if (!pl.addr || (!osmRefOf(pl) && wantsDetails(pl))) lookUpAddress(pl);

    // Pink pin: the dot sits exactly on the place
    showDestMarker(pl);
    highlight(pl);

    card.hidden = false;
    $("bottom").classList.add("has-place");
    stopFollowing();
    if (!pl.dropped) addRecent(pl);
    if (press.place === pl) requestAnimationFrame(updateLayout);
    else showPlaceOnMap(pl);
  }
  function showPlaceOnMap(pl) {
    requestAnimationFrame(() => {
      updateLayout();
      const dur = reduceMotion.matches ? 0 : 600;
      const padding = mapPadding();
      const e = pl.extent; // [west, north, east, south] for towns, streets and areas
      if (pl.zoomTo && e && Math.abs(e[2] - e[0]) + Math.abs(e[1] - e[3]) > 0.004) {
        map.setPadding(padding);
        map.fitBounds([[e[0], e[3]], [e[2], e[1]]], { padding: pl.country ? 10 : 40, maxZoom: 16, duration: dur });
      } else if (pl.zoomTo) {
        map.easeTo({ center: [pl.lon, pl.lat], zoom: Math.max(map.getZoom(), 16), padding, duration: dur });
      } else {
        map.easeTo({ center: [pl.lon, pl.lat], padding, duration: dur });
      }
    });
  }

  function closePlace() {
    place = null;
    if (addrAbort) addrAbort.abort();
    if (details.abort) details.abort.abort();
    if (media.abort) media.abort.abort();
    if (placeMarker) placeMarker.remove();
    clearArea();
    $("placeCard").hidden = true;
    $("bottom").classList.remove("has-place");
    requestAnimationFrame(updateLayout);
  }

  function updatePlaceDistance() {
    if (!place) return;
    const el = $("placeDist");
    if (loc.fix) {
      const d = distanceM([loc.fix.lon, loc.fix.lat], [place.lon, place.lat]);
      el.textContent = fmtDistance(d);
      el.title = tr("from you");
    } else {
      el.textContent = "";
    }
  }

  // Photon first; if it doesn't answer within 6 seconds, ask Nominatim (OpenStreetMap)
  // the same question. Both answers are turned into the same shape.
  async function reverseLookup(pl, signal) {
    const q = "?lat=" + pl.lat.toFixed(6) + "&lon=" + pl.lon.toFixed(6);
    const withTimeout = async (url, ms) => {
      const ac = new AbortController();
      const stop = () => ac.abort();
      signal.addEventListener("abort", stop);
      const timer = setTimeout(stop, ms);
      try {
        const res = await fetch(url, { signal: ac.signal });
        if (!res.ok) throw new Error("HTTP " + res.status);
        return await res.json();
      } catch (err) {
        // Our own time limit ran out: that's "not answering", not "cancelled"
        if (err.name === "AbortError" && !signal.aborted) throw new Error("timeout");
        throw err;
      } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
    };
    try {
      const data = await withTimeout(CFG.searchReverse + q + "&limit=1", 6000);
      const f0 = data.features && data.features[0];
      return f0 ? { p: f0.properties, at: f0.geometry.coordinates } : null;
    } catch (err) {
      if (signal.aborted || !CFG.placeReverse) throw err;
    }
    // Backup: Nominatim (asks for at most one request a second, shared with opening hours)
    const wait = details.lastAt + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    details.lastAt = Date.now();
    const n = await withTimeout(CFG.placeReverse + q + "&format=jsonv2&zoom=18&addressdetails=1&accept-language=" +
      encodeURIComponent(navigator.language || "en"), 9000);
    if (!n || n.error) return null;
    const a = n.address || {};
    return { at: [+n.lon, +n.lat], p: {
      name: n.name, osm_type: n.osm_type ? n.osm_type.charAt(0).toUpperCase() : "", osm_id: n.osm_id,
      street: a.road || a.pedestrian || a.footway, housenumber: a.house_number,
      district: a.suburb || a.neighbourhood || a.quarter, locality: a.city_district,
      city: a.city || a.municipality, town: a.town, village: a.village, postcode: a.postcode } };
  }

  async function lookUpAddress(pl) {
    if (addrAbort) addrAbort.abort();
    addrAbort = new AbortController();
    if (!navigator.onLine) { $("placeAddr").textContent = tr("Address needs the internet."); return; }
    try {
      const hit = await reverseLookup(pl, addrAbort.signal);
      const p = hit && hit.p;
      const f0 = hit && { geometry: { coordinates: hit.at } };
      if (place !== pl) return;
      // Tapped on the map: is the nearest thing on record this very place? Then we know
      // its OpenStreetMap number and can show its opening hours, phone and website.
      if (!osmRefOf(pl) && wantsDetails(pl)) {
        if (p && p.osm_type && p.osm_id && sameName(p.name, pl.name) &&
            distanceM(f0.geometry.coordinates, [pl.lon, pl.lat]) < 80) {
          pl.osmRef = p.osm_type + p.osm_id;
          loadPlaceDetails(pl);
        } else {
          renderPlaceDetails(pl, null, "none");
          if (HAS_GROUNDS.test(pl.cls || "")) findGrounds(pl);
        }
      }
      if (pl.addr) return;
      if (!p) { $("placeAddr").textContent = tr(NO_ADDR); return; }
      const street = [p.street, p.housenumber].filter(Boolean).join(" ");
      // A town or area: what it is part of, not the street in its middle
      if (pl.around) pl.addr = (pl.big ? [p.country] : [p.city || p.county, p.state, p.country])
        .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i && v !== pl.name && v !== pl.localName).join(", ") || NO_ADDR;
      else pl.addr = [street, p.district || p.locality, p.city || p.town || p.village, p.postcode]
        .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ") || p.name || NO_ADDR;
      $("placeAddr").textContent = addrText(pl.addr);
      // Home picked from "where I am now": keep its address too
      const h = getHome();
      if (h && !h.addr && isHome(pl)) { h.addr = pl.addr; store.set("home", h); renderHome(); }
    } catch (err) {
      if (err.name === "AbortError") return;
      if (place !== pl) return;
      if (!pl.addr) $("placeAddr").textContent = tr("Address unavailable — the search service isn't answering.");
      if (!osmRefOf(pl) && wantsDetails(pl)) renderPlaceDetails(pl, null, "fail");
    }
  }

  /* ---------- Opening hours, phone and website ----------
     From OpenStreetMap, through Nominatim. Only the place's OpenStreetMap number is sent.
     What it doesn't know is looked up live as well: phone and website in Overture Maps, and the hours of
     chain shops in Malaysia from the chains' own websites (hours-my.json).
     What isn't on record is never guessed: the card says so instead. */

  const details = { cache: new Map(), abort: null, lastAt: 0 };
  const NOT_A_BUSINESS = ["place", "boundary", "highway", "landuse", "natural", "waterway", "building"];

  function osmRefOf(pl) {
    if (!pl) return "";
    if (pl.osmRef) return pl.osmRef;
    const m = /^osm:([NWR])(\d+)$/.exec(pl.id || "");
    return m ? m[1] + m[2] : "";
  }
  // Shops, cafés, museums… yes. Cities, streets and plain addresses: nothing to show.
  function wantsDetails(pl) {
    if (!CFG.placeDetails) return false;
    if (pl.phone) return true;
    if (pl.osmKey) return !NOT_A_BUSINESS.includes(pl.osmKey);
    return !!pl.cls && window.ElagoStyle.familyOf(pl.cls).id !== "place";
  }
  function sameName(a, b) {
    const n = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\u0400-\uffff]+/g, " ").trim();
    const x = n(a), y = n(b);
    return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
  }

  function startPlaceDetails(pl) {
    const box = $("placeInfo");
    box.innerHTML = "";
    box.hidden = true;
    forgetFailed();
    if (details.abort) details.abort.abort();
    if (!wantsDetails(pl)) return;
    if (osmRefOf(pl)) loadPlaceDetails(pl);
    else renderPlaceDetails(pl, null, "loading");   // the address lookup will find it
  }

  /* The other sources: phone, website, page (Overture Maps) and chain hours */
  const extra = { found: new Map(), chains: null };
  // Didn't answer last time: ask again
  const forgetFailed = () => extra.found.forEach((x, k) => { if (x.again && !x.left) extra.found.delete(k); });
  function otherDetails(pl) {
    const key = pl.name + "@" + pl.lat.toFixed(4) + "," + pl.lon.toFixed(4);
    let x = extra.found.get(key);
    if (x) return x;
    x = { left: 2 };
    extra.found.set(key, x);
    const done = () => {
      x.left--;
      if (place === pl && details.last && details.last.pl === pl) renderPlaceDetails(pl, details.last.info, details.last.state);
    };
    chainHours(pl).then((h) => { if (h) Object.assign(x, h); }).catch(() => { x.again = true; }).then(done);
    const slow = new Promise((ok, no) => setTimeout(() => no(new Error("slow")), 20000));
    Promise.race([more.ask({ op: "contact", names: [pl.name, pl.localName].filter(Boolean), lon: pl.lon, lat: pl.lat, cls: pl.cls || "" }), slow])
      .then((c) => { if (c) Object.assign(x, { phone: c.phone, web: c.web, social: c.social }); }).catch(() => { x.again = true; }).then(done);
    return x;
  }
  // A branch of a chain: its brand's name first, and the chain's own list has a branch right here
  async function chainHours(pl) {
    if (pl.lon < 99 || pl.lon > 120 || pl.lat < 0.8 || pl.lat > 7.6) return null;
    if (!extra.chains) {
      extra.chains = fetch("hours-my.json").then((r) => { if (!r.ok) throw new Error("hours"); return r.json(); });
      extra.chains.catch(() => { extra.chains = null; });
    }
    return chainMatch(await extra.chains, pl);
  }
  function chainMatch(d, pl) {
    const words = (t) => t.normalize("NFKD").replace(/[\u0300-\u036f'’`]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const starts = [];
    words(pl.name || "").reduce((t, w) => { starts.push(t + w); return t + w; }, "");
    for (const [brand, b] of Object.entries(d.brands)) {
      const names = [brand].concat(b.also || []).map((n) => words(n).join(""));
      // Small chains share their names with other things ("Next", "Apple"): only the exact name
      if (!names.some((n) => (b.more ? starts.includes(n) : starts[starts.length - 1] === n))) continue;
      const near = [];
      for (let i = 0; i < b.at.length; i += 3) {
        const far = distanceM([pl.lon, pl.lat], [b.at[i] / 1e5, b.at[i + 1] / 1e5]);
        if (far < 250) near.push({ far, h: b.at[i + 2] });
      }
      near.sort((p, q) => p.far - q.far);
      // Two branches side by side with different hours: no telling which one this is
      if (near.length && near[0].far <= 120 && near.every((n) => n.h === near[0].h)) return { hours: d.hours[near[0].h], checked: d.made };
    }
    return null;
  }

  async function loadPlaceDetails(pl) {
    const ref = osmRefOf(pl);
    if (!ref) return;
    if (details.cache.has(ref)) { const known = details.cache.get(ref); renderPlaceDetails(pl, known); return; }
    if (!navigator.onLine) { renderPlaceDetails(pl, null, "offline"); return; }
    if (details.abort) details.abort.abort();
    const ac = new AbortController();
    details.abort = ac;
    renderPlaceDetails(pl, null, "loading");
    // Nominatim asks apps to send at most one request a second
    const wait = details.lastAt + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (ac.signal.aborted || place !== pl) return;
    details.lastAt = Date.now();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ac.abort(); }, 9000);
    try {
      const res = await fetch(CFG.placeDetails + "?osm_ids=" + encodeURIComponent(ref) +
        "&format=json&extratags=1&accept-language=" + encodeURIComponent(navigator.language || "en"),
        { signal: ac.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const t = (Array.isArray(data) && data[0] && data[0].extratags) || {};
      const d0 = Array.isArray(data) && data[0];
      if (d0 && d0.type && !pl.subclass && !pl.kind && place === pl && d0.type !== "yes" && d0.class !== "building") {
        pl.subclass = d0.type;
        $("placeType").textContent = pretty(d0.type);
      }
      const first = (v) => (v || "").split(";")[0].trim();
      const info = {
        hours: (t.opening_hours || "").trim(),
        phone: first(t.phone || t["contact:phone"] || t["contact:mobile"]),
        web: first(t.website || t["contact:website"] || t.url),
        menu: first(t["website:menu"] || t["menu:url"] || t["contact:menu"]),
        tags: t
      };
      details.cache.set(ref, info);
      if (place === pl) renderPlaceDetails(pl, info);
    } catch (err) {
      if (err.name === "AbortError" && !timedOut) return;
      if (place === pl) renderPlaceDetails(pl, null, "fail");
    } finally {
      clearTimeout(timer);
    }
  }

  function renderPlaceDetails(pl, info, state) {
    if (place !== pl) return;
    // The phone number that came with a place kept inside the app, when nothing else is known
    details.last = { pl, info, state };
    const x = otherDetails(pl), ready = state !== "loading";
    const all = { hours: (info && info.hours) || x.hours || "", phone: (info && info.phone) || x.phone || (ready && pl.phone) || "",
                  web: (info && info.web) || x.web || "", social: x.social || "" };
    if (all.hours || all.phone || all.web || all.social) {
      // Malaysia's 1-300, 1-700 and 1-800 numbers don't work with +60 in front
      all.phone = all.phone.replace(/^\+?60[\s-]?(1[378]00)[\s-]?(\d\d)[\s-]?(\d{4})$/, "$1-$2-$3");
      all.checked = !(info && info.hours) && x.checked;
      info = Object.assign({ tags: {} }, info, all);
      state = undefined;
    } else if (!navigator.onLine) state = "offline";
    else if (x.left) state = "loading";
    else if (x.again && state !== "loading") state = "fail";       // not the same as nothing on record
    const box = $("placeInfo");
    box.innerHTML = "";
    const muted = (text, retry) => {
      const p = document.createElement("p");
      p.className = "info-muted";
      p.textContent = text;
      if (retry) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn-small";
        b.textContent = tr("Try again");
        b.addEventListener("click", () => (forgetFailed(), osmRefOf(pl) ? loadPlaceDetails(pl) : lookUpAddress(pl)));
        p.append(b);
      }
      box.append(p);
    };
    if (state === "loading") muted(tr("Looking up opening hours…"));
    else if (state === "offline") muted(tr("Opening hours and contact details need the internet."));
    else if (state === "fail") muted(tr("Opening hours unavailable — the details service isn't answering."), true);
    else if (state === "none" || !info || (!info.hours && !info.phone && !info.web && !info.social)) {
      muted(tr("No opening hours, phone or website on record."));
    } else {
      if (info.hours) box.append(hoursRows(pl, info.hours));
      if (info.checked) muted(tr("Hours from the shop's own website, checked {date}", { date: new Date(info.checked + "T12:00").toLocaleDateString(LOC, { day: "numeric", month: "short", year: "numeric" }) }));
      const menu = safeUrl(info.menu);
      if (menu) {
        const a = infoRow("a", "i-menu-book", tr("Menu") + " · " + menu.hostname.replace(/^www\./, ""));
        a.href = menu.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        box.append(a);
      }
      if (info.phone) {
        const a = infoRow("a", "i-phone", info.phone);
        a.href = "tel:" + info.phone.replace(/[^\d+]/g, "");
        a.setAttribute("aria-label", tr("Call {phone}", { phone: info.phone }));
        box.append(a);
      }
      const url = safeUrl(info.web);
      if (url) {
        const a = infoRow("a", "i-globe", url.hostname.replace(/^www\./, "") + (url.pathname.length > 1 && url.pathname.length < 24 ? url.pathname.replace(/\/$/, "") : ""));
        a.href = url.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.setAttribute("aria-label", tr("Website: {site} (opens in a new tab)", { site: url.hostname }));
        box.append(a);
      }
      const page = url ? null : safeUrl(info.social);
      if (page) {
        const fb = /(^|\.)facebook\.com$/.test(page.hostname);
        const a = infoRow("a", "i-globe", fb ? tr("Facebook page") : page.hostname.replace(/^www\./, ""));
        a.href = page.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        box.append(a);
      }
    }
    details.hours = info && !state ? info.hours : "";
    // "Open · closes 3 am" also sits under the name
    const now = box.querySelector(".hours-now .info-text");
    const status = $("placeStatus");
    if (now) { status.replaceChildren(...Array.from(now.cloneNode(true).childNodes)); status.hidden = false; }
    else status.hidden = true;
    const call = $("placeCall");
    if (info && info.phone) {
      call.href = "tel:" + info.phone.replace(/[^\d+]/g, "");
      call.setAttribute("aria-label", tr("Call {phone}", { phone: info.phone }));
      call.hidden = false;
    } else call.hidden = true;
    if (info && !state && ready) renderPlaceExtras(pl, info);
    box.hidden = false;
    requestAnimationFrame(updateLayout);
  }

  // Open or closed stays right while the card is open
  function refreshOpenNow() {
    const pl = place, old = $("placeInfo").querySelector(".hours-now .info-text");
    if (!pl || !old || !details.hours || document.hidden) return;
    const now = hoursRows(pl, details.hours).querySelector(".hours-now .info-text");
    if (!now || now.textContent === old.textContent) return;
    $("placeStatus").replaceChildren(...Array.from(now.cloneNode(true).childNodes));
    old.replaceChildren(...Array.from(now.childNodes));
  }
  setInterval(refreshOpenNow, 20000);
  document.addEventListener("visibilitychange", refreshOpenNow);

  // Only real web addresses become links
  function safeUrl(s) {
    if (!s) return null;
    try {
      const u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
      return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u : null;
    } catch (e) { return null; }
  }

  function infoRow(tag, icon, text) {
    const el = document.createElement(tag);
    el.className = "info-row";
    if (tag === "button") el.type = "button";
    el.innerHTML = '<svg aria-hidden="true"><use href="#' + icon + '"/></svg><span class="info-text"></span>';
    el.querySelector(".info-text").textContent = text;
    return el;
  }

  const DAY_CODE = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];       // Monday first, as in OpenStreetMap
  // Weekday names in your language, from the browser (1 Jan 2024 was a Monday)
  const DAY_NAME = DAY_CODE.map((x, d) => new Date(2024, 0, 1 + d).toLocaleDateString(LOC, { weekday: "long" }));
  const DAY_SHORT = DAY_CODE.map((x, d) => new Date(2024, 0, 1 + d).toLocaleDateString(LOC, { weekday: "short" }));
  const WEEK = 7 * 1440;

  // Reads the common forms of OpenStreetMap opening hours, such as
  // "Mo-Fr 09:00-18:00; Sa 10:00-14:00; Su off" or "24/7".
  // Anything more unusual (months, holidays only, comments) returns null,
  // and the card then shows the hours exactly as written.
  function parseHours(text) {
    const s = (text || "").trim();
    if (!s) return null;
    if (s === "24/7") return { week: DAY_CODE.map(() => [[0, 1440]]), always: true };
    const week = DAY_CODE.map(() => null);
    let used = false;
    // Rules end with ";", or with "," right before the next days ("Mo-Th 16:00-03:00, Fr,Sa 14:00-03:00")
    for (let rule of s.replace(/(\d)\s*,\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)\b)/g, "$1;").split(";")) {
      rule = rule.trim();
      if (!rule) continue;
      let days = [0, 1, 2, 3, 4, 5, 6];
      let rest = rule;
      const dm = /^((?:Mo|Tu|We|Th|Fr|Sa|Su|PH)(?:\s*[-,]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su|PH))*)(?:\s+(.*))?$/.exec(rule);
      if (dm) {
        days = [];
        for (const part of dm[1].split(",").map((x) => x.trim())) {
          if (part === "PH") continue;                       // public holidays: not known here
          const [a, b] = part.split("-").map((x) => DAY_CODE.indexOf(x.trim()));
          if (a < 0 || (b !== undefined && b < 0)) return null;
          if (b === undefined) days.push(a);
          else for (let d = a; ; d = (d + 1) % 7) { days.push(d); if (d === b) break; }
        }
        if (!days.length) continue;                          // a rule for holidays only
        rest = (dm[2] || "").trim();
      }
      let spans;
      if (/^(off|closed)$/i.test(rest)) spans = [];
      else if (rest === "24/7") spans = [[0, 1440]];
      else {
        spans = [];
        for (const part of rest.split(",")) {
          const t = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(part.trim());
          if (!t) return null;
          const a = +t[1] * 60 + +t[2];
          let b = +t[3] * 60 + +t[4];
          if (a > 1440 || b > 2880) return null;
          if (b <= a) b += 1440;                               // past midnight
          spans.push([a, b]);
        }
        if (!spans.length) return null;
      }
      for (const d of days) week[d] = spans;
      used = true;
    }
    if (!used) return null;
    return { week: week.map((x) => x || []) };
  }

  // Open now? Times are the place's own local times.
  function hoursStatus(h, now) {
    const today = (now.getDay() + 6) % 7;
    const t = today * 1440 + now.getHours() * 60 + now.getMinutes();
    const spans = [];
    h.week.forEach((list, d) => list.forEach(([a, b]) => {
      for (const shift of [-WEEK, 0, WEEK]) spans.push([d * 1440 + a + shift, d * 1440 + b + shift]);
    }));
    spans.sort((x, y) => x[0] - y[0]);
    const cur = spans.find(([a, b]) => a <= t && t < b);
    if (cur) {
      let end = cur[1];
      for (let more = true; more;) {                          // join back-to-back times
        more = false;
        for (const [a, b] of spans) if (a <= end && b > end) { end = b; more = true; }
        if (end - t > WEEK) return { open: true, always: true };
      }
      return { open: true, at: end, soon: end - t <= 60, t };
    }
    const next = spans.find(([a]) => a > t);
    return { open: false, at: next ? next[0] : null, t };
  }

  function fmtClock(min) {
    const m = ((min % 1440) + 1440) % 1440;
    return new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString(LOC, { hour: "numeric", minute: "2-digit" });
  }
  function fmtWhen(at, t) {
    const dayOf = (x) => Math.floor(x / 1440);
    const diff = dayOf(at) - dayOf(t);
    if (diff === 0) return fmtClock(at);
    if (diff === 1) return tr("tomorrow {time}", { time: fmtClock(at) });
    return DAY_SHORT[((dayOf(at) % 7) + 7) % 7] + " " + fmtClock(at);
  }

  function hoursRows(pl, text) {
    const frag = document.createDocumentFragment();
    const h = parseHours(text);
    if (!h) {
      // Unusual format: show it word for word rather than guess
      const row = infoRow("button", "i-clock", tr("Hours: {hours}", { hours: text.replace(/\s*;\s*/g, "; ") }));
      row.classList.add("info-raw");
      row.setAttribute("aria-expanded", "false");
      row.addEventListener("click", () => {
        row.setAttribute("aria-expanded", String(row.getAttribute("aria-expanded") !== "true"));
        requestAnimationFrame(updateLayout);
      });
      frag.append(row);
      return frag;
    }
    // A place far away may be in another time zone, so only say "open now" for places nearby
    const far = loc.fix && distanceM([loc.fix.lon, loc.fix.lat], [pl.lon, pl.lat]) > 500000;
    const row = infoRow("button", "i-clock", "");
    const span = row.querySelector(".info-text");
    if (h.always) {
      const b = document.createElement("b");
      b.className = "st-open";
      b.textContent = tr("Open 24 hours");
      span.append(b);
      row.classList.add("hours-now");
    } else if (far) {
      span.textContent = tr("Opening hours");
    } else {
      const st = hoursStatus(h, new Date());
      row.classList.add("hours-now");
      const b = document.createElement("b");
      if (st.open) {
        b.className = st.soon ? "st-soon" : "st-open";
        b.textContent = st.always ? tr("Open 24 hours") : st.soon ? tr("Closes soon") : tr("Open");
        span.append(b);
        if (!st.always) span.append(" · " + tr("closes {time}", { time: fmtWhen(st.at, st.t) }));
      } else {
        b.className = "st-closed";
        b.textContent = tr("Closed");
        span.append(b);
        if (st.at != null) span.append(" · " + tr("opens {time}", { time: fmtWhen(st.at, st.t) }));
      }
    }
    row.insertAdjacentHTML("beforeend", '<svg class="info-chev" aria-hidden="true"><use href="#i-chevron"/></svg>');
    row.setAttribute("aria-expanded", "false");
    const list = document.createElement("dl");
    list.className = "hours-week";
    list.hidden = true;
    const today = (new Date().getDay() + 6) % 7;
    // Days in a row with the same hours share one line ("Mon – Fri", "Every day")
    const said = h.week.map((spans) => !spans.length ? tr("Closed")
      : spans.length === 1 && spans[0][0] === 0 && spans[0][1] >= 1440 ? tr("Open 24 hours")
      : spans.map(([a, b]) => fmtClock(a) + " – " + fmtClock(b)).join(", "));
    for (let d = 0; d < 7;) {
      let e = d;
      while (e < 6 && said[e + 1] === said[d]) e++;
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = e - d === 6 ? tr("Every day") : e === d ? DAY_NAME[d]
        : DAY_SHORT[d] + (e - d === 1 ? ", " : " – ") + DAY_SHORT[e];
      dd.textContent = said[d];
      if (!far && today >= d && today <= e) { dt.className = dd.className = "today"; }
      list.append(dt, dd);
      d = e + 1;
    }
    const note = document.createElement("dd");
    note.className = "hours-note";
    note.textContent = (far ? tr("Times are local to the place. ") : "") +
      (/PH/.test(text) ? tr("Public holidays may differ. ") : "") + tr("From OpenStreetMap — may be out of date.");
    list.append(note);
    row.addEventListener("click", () => {
      const open = row.getAttribute("aria-expanded") !== "true";
      row.setAttribute("aria-expanded", String(open));
      list.hidden = !open;
      requestAnimationFrame(updateLayout);
    });
    frag.append(row, list);
    return frag;
  }

  /* ---------- More about a place ----------
     Ticks (halal, takeaway, Wi-Fi…) and the About tab come from the same OpenStreetMap
     record as the opening hours. Photos and descriptions come from Wikimedia, and only
     when the place (or its brand) is linked to Wikipedia or Wikidata in OpenStreetMap:
     never a look-alike photo, and nothing is made up. No ratings or reviews: no free,
     open source has them. */

  const media = { cache: new Map(), abort: null };

  function resetPlaceExtras(pl) {
    if (media.abort) media.abort.abort();
    const img = $("placeHeroImg");
    img.onload = img.onerror = null;
    img.removeAttribute("src");
    $("placeHero").hidden = true;
    const logo = $("placeLogo");
    logo.onload = logo.onerror = null;
    logo.removeAttribute("src");
    logo.hidden = true;
    $("placeBadge").classList.remove("has-logo");
    $("placeStatus").hidden = true;
    $("placeDesc").hidden = true;
    $("placeDesc").innerHTML = "";
    $("placeChecks").hidden = true;
    $("placeChecks").innerHTML = "";
    $("placeAbout").innerHTML = "";
    $("placeTabs").hidden = true;
    selectPlaceTab("overview");
    $("placeCall").hidden = true;
    $("placePlusCode").textContent = plusCode(pl.lat, pl.lon);
    $("placeEdit").href = "https://www.openstreetmap.org/note/new#map=19/" + pl.lat.toFixed(5) + "/" + pl.lon.toFixed(5);
    $("placeScroll").scrollTop = 0;
    setPlaceExpanded(false);
  }

  // [group, OpenStreetMap tag(s), said when yes, said when no]
  const PLACE_FEATURES = [
    ["Service options", "indoor_seating", "Dine-in", "No dine-in"],
    ["Service options", "outdoor_seating", "Outdoor seating", "No outdoor seating"],
    ["Service options", "takeaway", "Takeaway", "No takeaway"],
    ["Service options", "delivery", "Delivery", "No delivery"],
    ["Service options", "drive_through", "Drive-through", "No drive-through"],
    ["Service options", "reservation", "Takes reservations", "No reservations"],
    ["Food & drink", "diet:halal", "Halal", null],
    ["Food & drink", "diet:vegetarian", "Vegetarian options", null],
    ["Food & drink", "diet:vegan", "Vegan options", null],
    ["Accessibility", "wheelchair", "Wheelchair accessible", "Not wheelchair accessible"],
    ["Amenities", "internet_access", "Wi-Fi", "No Wi-Fi"],
    ["Amenities", "toilets", "Toilets", "No toilets"],
    ["Amenities", "air_conditioning", "Air-conditioned", null],
    ["Payments", "payment:cash", "Cash", "No cash"],
    ["Payments", ["payment:cards", "payment:credit_cards", "payment:debit_cards", "payment:visa", "payment:mastercard"], "Cards", "No cards"],
    ["Payments", "payment:contactless", "Contactless", null],
    ["Payments", ["payment:ewallet", "payment:e_wallet", "payment:qr_code", "payment:touch_n_go", "payment:grabpay", "payment:boost", "payment:duitnow", "payment:alipay", "payment:wechat"], "E-wallet & QR", null]
  ];

  function placeFeatures(t) {
    const out = [];
    for (const [group, keys, yesWord, noWord] of PLACE_FEATURES) {
      const vals = (Array.isArray(keys) ? keys : [keys]).map((k) => (t[k] || "").toLowerCase()).filter(Boolean);
      if (!vals.length) continue;
      const k0 = Array.isArray(keys) ? keys[0] : keys;
      if (k0 === "wheelchair" && vals[0] === "limited") { out.push({ group, yes: true, text: tr("Partly wheelchair accessible") }); continue; }
      if (k0 === "internet_access" && !/^(no|wlan|wifi|yes|wired|terminal)$/.test(vals[0])) continue;
      if (vals.some((v) => v !== "no")) out.push({ group, yes: true, text: tr(yesWord), key: k0 });
      else if (noWord) out.push({ group, yes: false, text: tr(noWord), key: k0 });
    }
    return out;
  }

  function featureItem(f) {
    const li = document.createElement("li");
    li.className = f.yes ? "yes" : "no";
    li.innerHTML = '<svg aria-hidden="true"><use href="#' + (f.yes ? "i-check" : "i-close") + '"/></svg><span></span>';
    li.querySelector("span").textContent = f.text;
    return li;
  }

  function renderPlaceExtras(pl, info) {
    if (place !== pl) return;
    const t = info.tags || {};
    const feats = placeFeatures(t);

    // A few ticks right on the Overview, like a shop window
    const checks = $("placeChecks");
    checks.innerHTML = "";
    feats.filter((f) => f.group === "Service options" || f.group === "Food & drink" || (f.key === "wheelchair" && f.yes))
      .slice(0, 8).forEach((f) => checks.append(featureItem(f)));
    checks.hidden = !checks.children.length;

    // About: everything on record, in groups
    const about = $("placeAbout");
    about.innerHTML = "";
    const facts = [];
    const cuisine = (t.cuisine || "").split(";").map((c) => pretty(c.trim())).filter(Boolean);
    if (cuisine.length) facts.push([tr("Cuisine"), cuisine.join(", ")]);
    if (t.brand && !sameName(t.brand, pl.name)) facts.push([tr("Brand"), t.brand]);
    if (t.operator && !sameName(t.operator, pl.name)) facts.push([tr("Operator"), t.operator]);
    if (/^[1-7](\.5)?S?$/.test(t.stars || "")) facts.push([tr("Hotel stars"), "★".repeat(parseInt(t.stars, 10))]);
    const since = /^(\d{4})/.exec(t.start_date || "");
    if (since) facts.push([tr("Since"), since[1]]);
    if (facts.length) {
      const h = document.createElement("h3"); h.textContent = tr("Details");
      const dl = document.createElement("dl"); dl.className = "about-facts";
      for (const [k, v] of facts) {
        const dt = document.createElement("dt"); dt.textContent = k;
        const dd = document.createElement("dd"); dd.textContent = v;
        dl.append(dt, dd);
      }
      about.append(h, dl);
    }
    for (const group of ["Service options", "Food & drink", "Accessibility", "Amenities", "Payments"]) {
      const list = feats.filter((f) => f.group === group);
      if (!list.length) continue;
      const h = document.createElement("h3"); h.textContent = tr(group);
      const ul = document.createElement("ul"); ul.className = "about-list";
      list.forEach((f) => ul.append(featureItem(f)));
      about.append(h, ul);
    }
    if (about.children.length) {
      const note = document.createElement("p");
      note.className = "about-note";
      note.textContent = tr("From OpenStreetMap — may be out of date.");
      about.append(note);
    }
    $("placeTabs").hidden = !about.children.length;

    // The place's own words first; Wikipedia may replace them below
    if (t.description) setPlaceDesc(pl, t.description, tr("From OpenStreetMap"));
    loadPlaceMedia(pl, t);
  }

  function setPlaceDesc(pl, text, source, link) {
    if (place !== pl || !text) return;
    const box = $("placeDesc");
    box.innerHTML = "";
    const p = document.createElement("p");
    p.textContent = text;
    p.tabIndex = 0;
    p.addEventListener("click", () => { p.classList.toggle("open"); requestAnimationFrame(updateLayout); });
    const small = document.createElement("small");
    small.textContent = source;
    if (link) {
      const a = document.createElement("a");
      a.href = link; a.target = "_blank"; a.rel = "noopener noreferrer";
      a.textContent = tr("Read more");
      small.append(" · ", a);
    }
    box.append(p, small);
    box.hidden = false;
    requestAnimationFrame(updateLayout);
  }

  async function wikiJson(url, signal) {
    const ac = new AbortController();
    const stop = () => ac.abort();
    signal.addEventListener("abort", stop);
    const timer = setTimeout(stop, 8000);
    try {
      const res = await fetch(url, { signal: ac.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
  }
  const commonsFile = (f) => (f || "").replace(/^(File|Image):/i, "").trim();
  const commonsThumb = (f, w) => CFG.commonsFile + encodeURIComponent(commonsFile(f).replace(/ /g, "_")) + "?width=" + w;
  const commonsPage = (f) => "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(commonsFile(f).replace(/ /g, "_"));
  const claimFile = (claims, prop) => {
    const c = claims && claims[prop] && claims[prop][0];
    const v = c && c.mainsnak && c.mainsnak.datavalue && c.mainsnak.datavalue.value;
    return typeof v === "string" ? v : null;
  };

  // Photos, descriptions and brand logos from Wikimedia. Only Wikipedia titles and
  // Wikidata numbers are sent: never your location.
  async function loadPlaceMedia(pl, t) {
    if (!CFG.wikidata || !navigator.onLine) return;
    const qid = /^Q\d+$/.test(t.wikidata || "") ? t.wikidata : null;
    const bid = /^Q\d+$/.test((t["brand:wikidata"] || "").split(";")[0]) ? t["brand:wikidata"].split(";")[0] : null;
    const wp = /^([a-z][a-z-]{1,11}):(.+)$/.exec(t.wikipedia || "");
    const ownFile = /^File:/i.test(t.wikimedia_commons || "") ? t.wikimedia_commons : null;
    if (!qid && !bid && !wp && !ownFile) return;
    const key = [qid, bid, t.wikipedia, ownFile].join("|");
    if (media.abort) media.abort.abort();
    const ac = new AbortController();
    media.abort = ac;
    const lang = (LOC || "en").split("-")[0].toLowerCase();
    let m = media.cache.get(key);
    if (!m) {
      m = {};
      const api = CFG.wikidata + "?format=json&origin=*&";
      try {
        let wl = wp ? wp[1] : null, title = wp ? wp[2] : null;
        if (qid) {
          const [ent, cl] = await Promise.all([
            wikiJson(api + "action=wbgetentities&ids=" + qid + "&props=descriptions%7Csitelinks&languages=" + lang + "%7Cen&sitefilter=" + lang + "wiki%7Cenwiki", ac.signal).catch(() => null),
            wikiJson(api + "action=wbgetclaims&entity=" + qid + "&property=P18", ac.signal).catch(() => null)
          ]);
          const e = ent && ent.entities && ent.entities[qid];
          if (e) {
            const d = e.descriptions || {};
            m.wdDesc = (d[lang] || d.en || {}).value || null;
            const sl = e.sitelinks || {};
            const pickWiki = sl[lang + "wiki"] ? lang : (!wl && sl.enwiki ? "en" : null);
            if (pickWiki) { wl = pickWiki; title = sl[pickWiki + "wiki"].title; }
          }
          m.photo = claimFile(cl && cl.claims, "P18");
        }
        if (!m.photo && ownFile) m.photo = commonsFile(ownFile);
        if (title && /^[a-z][a-z-]{1,11}$/.test(wl) && CFG.wikipediaSummary) {
          const sum = await wikiJson(CFG.wikipediaSummary.replace("{lang}", wl) + encodeURIComponent(title.replace(/ /g, "_")), ac.signal).catch(() => null);
          if (sum && sum.type !== "disambiguation" && sum.extract) {
            m.extract = sum.extract;
            m.wpLink = sum.content_urls && sum.content_urls.desktop && sum.content_urls.desktop.page;
            if (!m.photo && sum.thumbnail && /^https:\/\/upload\.wikimedia\.org\//.test(sum.thumbnail.source)) {
              m.photoUrl = sum.thumbnail.source;
              m.photoPage = m.wpLink;
            }
          }
        }
        if (bid) {
          const [ent, cl] = await Promise.all([
            wikiJson(api + "action=wbgetentities&ids=" + bid + "&props=labels%7Cdescriptions&languages=" + lang + "%7Cen", ac.signal).catch(() => null),
            wikiJson(api + "action=wbgetclaims&entity=" + bid + "&property=P154", ac.signal).catch(() => null)
          ]);
          const e = ent && ent.entities && ent.entities[bid];
          if (e) {
            const l = e.labels || {}, d = e.descriptions || {};
            m.brand = (l[lang] || l.en || {}).value || null;
            m.brandDesc = (d[lang] || d.en || {}).value || null;
          }
          m.logo = claimFile(cl && cl.claims, "P154");
        }
      } catch (err) {
        return;                                    // cancelled: another place was opened
      }
      if (ac.signal.aborted) return;
      media.cache.set(key, m);
    }
    if (place !== pl) return;

    if (m.extract) setPlaceDesc(pl, m.extract, tr("From Wikipedia"), m.wpLink);
    else if (!t.description && m.wdDesc) setPlaceDesc(pl, m.wdDesc.charAt(0).toUpperCase() + m.wdDesc.slice(1), tr("From Wikidata"));
    else if (!t.description && m.brand && m.brandDesc) setPlaceDesc(pl, m.brand + " — " + m.brandDesc, tr("From Wikidata"));

    const heroSrc = m.photo ? commonsThumb(m.photo, 720) : m.photoUrl;
    if (heroSrc) {
      const img = $("placeHeroImg");
      const credit = $("placeHeroCredit");
      credit.textContent = m.photo ? tr("Photo: Wikimedia Commons") : tr("Photo: Wikipedia");
      credit.href = m.photo ? commonsPage(m.photo) : m.photoPage || "https://www.wikipedia.org";
      img.onload = () => { if (place === pl) { $("placeHero").hidden = false; requestAnimationFrame(updateLayout); } };
      img.onerror = () => { $("placeHero").hidden = true; };
      img.src = heroSrc;
    }
    if (m.logo) {
      const logo = $("placeLogo");
      logo.onload = () => { if (place === pl) { logo.hidden = false; $("placeBadge").classList.add("has-logo"); } };
      logo.onerror = () => { logo.hidden = true; $("placeBadge").classList.remove("has-logo"); };
      logo.src = commonsThumb(m.logo, 96);
    }
  }

  function selectPlaceTab(which) {
    const about = which === "about";
    $("tabOverview").setAttribute("aria-selected", String(!about));
    $("tabAbout").setAttribute("aria-selected", String(about));
    $("placeOverview").hidden = about;
    $("placeAbout").hidden = !about;
    requestAnimationFrame(updateLayout);
  }

  // Phones: the card first peeks up from the bottom; swipe or tap the handle for all of it
  function setPlaceExpanded(on) {
    const card = $("placeCard");
    card.classList.toggle("expanded", on);
    $("placeGrip").setAttribute("aria-expanded", String(on));
    $("placeGrip").setAttribute("aria-label", on ? tr("Show less") : tr("Show more"));
    if (!on) $("placeScroll").scrollTop = 0;
    requestAnimationFrame(updateLayout);
  }

  // Plus Code (Open Location Code): a short code for any spot on Earth, worked out on
  // this device from the place's position.
  function plusCode(lat, lon) {
    const A = "23456789CFGHJMPQRVWX";
    let la = Math.floor((Math.min(89.9999999, Math.max(-90, lat)) + 90) * 8000);
    let lo = Math.floor((((lon + 180) % 360) + 360) % 360 * 8000);
    const dl = [], dn = [];
    for (let i = 0; i < 5; i++) { dl.unshift(A[la % 20]); dn.unshift(A[lo % 20]); la = Math.floor(la / 20); lo = Math.floor(lo / 20); }
    let code = "";
    for (let i = 0; i < 5; i++) { code += dl[i] + dn[i]; if (i === 3) code += "+"; }
    return code;
  }

  async function copyText(text, said) {
    try {
      await navigator.clipboard.writeText(text);
      toast(said || tr("Copied"));
    } catch (e) {
      toast(tr("Couldn't copy. Press and hold the text to copy it instead."));
    }
  }

  // A link that shows this place on OpenStreetMap, with a pin. It opens on any phone or computer, without
  // ElaGo! (which has no public website). Only the place's position is in it.
  function placeLink(pl) {
    const lat = pl.lat.toFixed(6), lon = pl.lon.toFixed(6);
    return "https://www.openstreetmap.org/?mlat=" + lat + "&mlon=" + lon + "#map=18/" + lat + "/" + lon;
  }
  async function sharePlace() {
    if (!place) return;
    const pl = place;
    const url = placeLink(pl);
    const text = pl.name + (hasAddr(pl.addr) ? "\n" + pl.addr : "");
    if (navigator.share) {
      try { await navigator.share({ title: pl.name, text, url }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    copyText(url, tr("Link copied"));
  }
  function openLinkedPlace() {
    const h = new URLSearchParams(location.hash.slice(1));
    const at = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(h.get("p") || "");
    if (!at || !map) return;
    const lat = +at[1], lon = +at[2];
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    const ref = /^[NWR]\d+$/.test(h.get("ref") || "") ? h.get("ref") : "";
    const pl = {
      id: ref ? "osm:" + ref : "link:" + lat.toFixed(5) + "," + lon.toFixed(5),
      name: (h.get("n") || "").slice(0, 120) || tr("Shared place"),
      cls: h.get("c") || undefined, osmKey: h.get("k") || undefined,
      lat, lon, zoomTo: true
    };
    try { history.replaceState(history.state, "", location.pathname + location.search); } catch (e) { /* ignore */ }
    const go = () => openPlace(pl);
    if (mapLoaded) go(); else map.once("load", go);
  }

  // Saved places stay in this browser on this device
  function savedList() { return store.get("saved", []); }
  function isSaved(pl) { return savedList().some((s) => s.id === pl.id); }
  function updateSaveButton() {
    const on = !!place && isSaved(place);
    $("placeSave").setAttribute("aria-pressed", String(on));
    $("placeSaveLb").textContent = on ? tr("Saved") : tr("Save");
    $("placeSave").title = on ? tr("Remove from saved") : tr("Save place");
  }
  function toggleSave() {
    if (!place) return;
    let list = savedList();
    if (isSaved(place)) {
      list = list.filter((s) => s.id !== place.id);
      toast(tr("Removed from Saved"));
    } else {
      list.unshift({ id: place.id, name: place.name, cls: place.cls, subclass: place.subclass,
                     lon: place.lon, lat: place.lat, addr: place.addr || "", t: Date.now(),
                     osmRef: osmRefOf(place) || null, osmKey: place.osmKey || "", kind: place.kind, phone: place.phone || undefined,
                     country: place.country, city: place.city, shape: place.shape, level: place.level, localName: place.localName, extent: place.extent || undefined });
      toast(tr("Saved on this device"));
    }
    store.set("saved", list.slice(0, 200));
    updateSaveButton();
  }

  /* ---------- Search: tr("Where to?") ---------- */

  const SEARCH_WAIT_MS = 250;      // pause after typing before asking the search service
  const SEARCH_TIMEOUT_MS = 9000;  // give up and say so after this long
  const search = { timer: 0, abort: null, seq: 0, mode: "search", items: [], header: null };

  // Photon's place types → the map's place types, so colours and symbols match
  function classFromOsm(key, value) {
    if (key === "shop") return value === "supermarket" ? "grocery" : "shop";
    if (key === "railway" && /station|halt|tram_stop|subway_entrance/.test(value)) return "railway";
    if (key === "public_transport" || (key === "highway" && value === "bus_stop") || value === "bus_station") return "bus";
    if (key === "tourism" && /hotel|hostel|guest_house|motel|apartment/.test(value)) return "lodging";
    if (key === "leisure" && /park|garden|nature_reserve/.test(value)) return "park";
    if (key === "amenity" && value === "food_court") return "restaurant";
    if (key === "tourism" && value === "gallery") return "art_gallery";
    if (key === "amenity" && value === "arts_centre") return "theatre";
    if (key === "amenity" && /clinic|doctors/.test(value)) return "doctors";
    if (key === "amenity" && /university|kindergarten/.test(value)) return "college";
    return value;
  }

  const AREA_KIND = { house: tr("Address"), street: tr("Street"), city: tr("City"), district: tr("Area"), locality: tr("Area"),
                      county: tr("Region"), state: tr("State"), country: tr("Country"), other: "" };

  function fromPhoton(feature) {
    const p = feature.properties || {};
    const [lon, lat] = feature.geometry.coordinates;
    const cls = classFromOsm(p.osm_key, p.osm_value);
    const fam = window.ElagoStyle.familyOf(cls);
    const street = [p.street, p.housenumber].filter(Boolean).join(" ");
    const name = p.name || street || p.city || tr("Unnamed place");
    const parts = [p.name ? street : "", p.district || p.locality, p.city || p.county, p.state, p.country];
    const addr = parts.filter(Boolean).filter((v, i, a) => a.indexOf(v) === i && v !== name).join(", ");
    // What kind of place: the map type when we know it, else what OpenStreetMap calls it
    let kind;
    if (fam.id !== "place") kind = fam.label;
    else if (p.osm_key === "place" || p.osm_key === "boundary") kind = AREA_KIND[p.type] || pretty(p.osm_value);
    else if (p.osm_key === "highway") kind = tr("Street");
    else if (p.osm_value === "yes" || (!p.name && p.type === "house")) kind = p.osm_key === "building" ? tr("Building") : tr("Address");
    else kind = pretty(p.osm_value);
    if (!kind) kind = tr("Place");
    if (fam.id !== "place" && p.osm_value) {
      const sub = pretty(p.osm_value);
      const plain = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      if (!plain(fam.label).includes(plain(sub))) kind += " · " + sub; // skip "Café · Cafe"
    }
    return {
      id: "osm:" + (p.osm_type || "") + (p.osm_id || lon.toFixed(5) + "," + lat.toFixed(5)),
      osmKey: p.osm_key || "",
      name, cls, kind, addr: addr || NO_ADDR,
      level: p.osm_key === "place" || p.osm_key === "boundary" ? { country: "country", state: "state", city: "city" }[p.type] || "area" : "",
      lon, lat, extent: p.extent || null
    };
  }

  // TomTom's place types → the map's place types, so colours and symbols match
  const TT_CLASS = {
    RESTAURANT: "restaurant", CAFE_PUB: "cafe", NIGHTLIFE: "bar", WINERY: "bar",
    SHOP: "shop", SHOPPING_CENTER: "shop", DEPARTMENT_STORE: "shop", MARKET: "grocery",
    PETROL_STATION: "fuel", ELECTRIC_VEHICLE_STATION: "fuel", PARKING_GARAGE: "parking", OPEN_PARKING_AREA: "parking",
    RAILWAY_STATION: "railway", PUBLIC_TRANSPORT_STOP: "bus", AIRPORT: "airport", FERRY_TERMINAL: "ferry_terminal",
    RENT_A_CAR_FACILITY: "car", CAR_DEALER: "car", REPAIR_FACILITY: "car",
    HOSPITAL_POLYCLINIC: "hospital", EMERGENCY_MEDICAL_SERVICE: "hospital", PHARMACY: "pharmacy",
    DOCTOR: "doctors", HEALTH_CARE_SERVICE: "doctors", DENTIST: "dentist", VETERINARIAN: "veterinary",
    SCHOOL: "school", COLLEGE_UNIVERSITY: "college", LIBRARY: "library", POLICE_STATION: "police",
    POST_OFFICE: "post", GOVERNMENT_OFFICE: "town_hall",
    MUSEUM: "museum", THEATER: "theatre", CINEMA: "cinema", PLACE_OF_WORSHIP: "place_of_worship",
    IMPORTANT_TOURIST_ATTRACTION: "attraction", AMUSEMENT_PARK: "attraction", ZOOS_ARBORETA_BOTANICAL_GARDEN: "zoo",
    PARK_RECREATION_AREA: "park", BEACH: "park", CAMPING_GROUND: "campsite", GOLF_COURSE: "golf",
    SWIMMING_POOL: "swimming", STADIUM: "stadium", SPORTS_CENTER: "pitch", HOTEL_MOTEL: "lodging"
  };
  const TT_AREA = { Country: "country", CountrySubdivision: "state", CountrySecondarySubdivision: "county",
                    Municipality: "city", MunicipalitySubdivision: "district", Neighbourhood: "district", PostalCodeArea: "locality" };
  // TomTom's names for the app's languages (others get TomTom's local names)
  const TT_LANG = { en: "en-GB", ms: "ms-MY", id: "id-ID", zh: "zh-CN", es: "es-ES", fr: "fr-FR", pt: "pt-BR", ar: "ar" };

  function fromTomTom(r) {
    const a = r.address || {}, poi = r.poi || {};
    const lon = r.position.lon, lat = r.position.lat;
    const street = a.streetNameAndNumber || [a.streetNumber, a.streetName].filter(Boolean).join(" ");
    let name, kind, cls = "", osmKey = "", extent = null;
    const geo = (r.type === "Geography" && r.dataSources && r.dataSources.geometry && r.dataSources.geometry.id) || undefined;   // its outline
    const vp = r.viewport;
    if (r.type === "POI") {
      const code = ((poi.classifications || [])[0] || {}).code || "";
      cls = TT_CLASS[code] || "";
      name = poi.name || street;
      const fam = window.ElagoStyle.familyOf(cls);
      // TomTom's detail words, minus the ones that say nothing ("General", "(sub) urban")
      const raw = (poi.categories || [])[0] || "";
      const sub = /^(general|\(sub\) urban|building|important tourist attraction|hospital\/polyclinic|other)$/i.test(raw) ? "" : pretty(raw);
      const plain = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      kind = fam.id !== "place" ? fam.label : sub || tr("Place");
      if (fam.id !== "place" && sub && !plain(fam.label).includes(plain(sub)) && !plain(sub).includes(plain(fam.label))) kind += " · " + sub;
    } else if (r.type === "Geography") {
      const t = TT_AREA[r.entityType] || "other";
      osmKey = "place";
      name = (a.freeformAddress || "").split(",")[0].trim() || a.municipality || a.country;
      kind = AREA_KIND[t] || tr("Area");
      if (vp) extent = [vp.topLeftPoint.lon, vp.topLeftPoint.lat, vp.btmRightPoint.lon, vp.btmRightPoint.lat];
    } else if (r.type === "Street" || r.type === "Cross Street") {
      osmKey = "highway";
      name = a.streetName || (a.freeformAddress || "").split(",")[0];
      kind = tr("Street");
      if (vp) extent = [vp.topLeftPoint.lon, vp.topLeftPoint.lat, vp.btmRightPoint.lon, vp.btmRightPoint.lat];
    } else {
      osmKey = "building";
      name = street || (a.freeformAddress || "").split(",")[0];
      kind = tr("Address");
    }
    if (!name) name = tr("Unnamed place");
    const parts = [r.type === "POI" ? street : "", a.municipalitySubdivision, a.municipality || a.countrySecondarySubdivision,
                   a.countrySubdivisionName || a.countrySubdivision, a.country];
    const addr = parts.filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i && v !== name).join(", ");
    return { id: "tt:" + r.id, osmKey, name, cls, kind, addr: addr || NO_ADDR, lon, lat, extent,
             geo: r.type === "Geography" ? geo : undefined,
             level: r.type === "Geography" ? Object.keys(LEVEL_TT).find((k) => LEVEL_TT[k].includes(r.entityType)) || "area" : "" };
  }

  // TomTom said no (key refused or free allowance used up): use Photon for a while
  let fastSearchOffUntil = 0;
  // Recent answers, so typing back over the same letters shows them at once
  const searchMemory = new Map();
  const SEARCH_MEMORY_MS = 5 * 60000;
  function rememberSearch(key, items) {
    searchMemory.delete(key);
    searchMemory.set(key, { at: Date.now(), items });
    if (searchMemory.size > 60) searchMemory.delete(searchMemory.keys().next().value);
  }
  function recalledSearch(key) {
    const m = searchMemory.get(key);
    if (!m) return null;
    if (Date.now() - m.at > SEARCH_MEMORY_MS) { searchMemory.delete(key); return null; }
    return m.items;
  }

  /* Countries (countries-list.js): every country in every language of the app, also without internet.
     Directions go to its capital or main city; its bigger cities are listed below it. */
  const COUNTRY_LANGS = ["en", "ms", "id", "zh", "ta", "hi", "ja", "ar", "es", "fr", "pt"];
  const countryKey = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’'.]/g, "").replace(/&/g, " and ").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  let countryList = null;
  function countries() {
    return countryList || (countryList = (window.ELAGO_COUNTRIES || []).concat(window.ELAGO_STATES || []).map(([code, lat, lon, city, box, names, also, cities]) => {
      const name = names[Math.max(0, COUNTRY_LANGS.indexOf(I18N.code))] || names[0];
      if (!city || names.concat(also).some((n) => countryKey(n) === countryKey(city))) city = name;      // Singapore, Monaco…
      return { code, lat, lon, city, box, name, cities, keys: names.concat(also).filter(Boolean).map(countryKey) };
    }));
  }
  function countryPlace(c) {
    return { id: "country:" + c.code, name: c.name, cls: "", osmKey: "place", kind: c.code.length > 2 ? tr("State") : tr("Country"),
             country: c.code.slice(0, 2), shape: c.code, city: c.city,
             addr: c.city === c.name ? "" : tr("Directions go to {city}.", { city: c.city }), lat: c.lat, lon: c.lon,
             extent: [c.box[0], c.box[3], c.box[2], c.box[1]] };
  }
  function cityPlace(name, lat, lon, c) {
    return { id: "city:" + c.code + ":" + name, name, cls: "", osmKey: "place", kind: tr("City"), addr: c.name, country: c.code.slice(0, 2), city: name, level: "city", fitArea: true,
             lat, lon, extent: [lon - 0.12, lat + 0.12, lon + 0.12, lat - 0.12] };
  }
  const exactCountry = (q) => { const k = countryKey(q); return k ? countries().find((c) => c.keys.includes(k)) || null : null; };
  // The capitals and bigger cities of that list: several with one name? The nearest ("George Town" is Penang's)
  function mainCity(k) {
    const here = biasPoint(), far = (p) => (here ? distanceM([+here[0], +here[1]], [p.lon, p.lat]) : 0), found = [];
    for (const c of countries()) {
      if (c.city && countryKey(c.city) === k) found.push(cityPlace(c.city, c.lat, c.lon, c));
      for (const x of c.cities) if (countryKey(x[0]) === k) found.push(cityPlace(x[0], x[1], x[2], c));
    }
    return found.sort((a, b) => far(a) - far(b))[0] || null;
  }
  // Puts countries that fit what you typed into a list of results
  function withCountries(q, items) {
    const k = countryKey(q);
    if (k.length < 2 || search.purpose === "home") return items;
    const exact = exactCountry(q);
    if (exact) {
      const own = [countryPlace(exact)];
      if (exact.city !== exact.name) own.push(cityPlace(exact.city, exact.lat, exact.lon, exact));
      exact.cities.forEach((x) => own.push(cityPlace(x[0], x[1], x[2], exact)));
      // The online services' own line for the same country isn't needed twice
      return own.concat(items.filter((it) => !(it.osmKey === "place" && exact.keys.includes(countryKey(it.name)))));
    }
    if (k.length < 3) return items;
    const main = mainCity(k);
    if (main) {
      const same = items.find((it) => levelOf(it) === "city" && distanceM([it.lon, it.lat], [main.lon, main.lat]) < 20000 && sameName(it.name, main.name)) || main;
      return [same].concat(items.filter((it) => it !== same));
    }
    const here = biasPoint();
    const fits = countries().map((c) => {
      const hit = c.keys.filter((n) => n.startsWith(k) || n.includes(" " + k)).sort((a, b) => a.length - b.length)[0];
      if (!hit) return null;
      const part = k.length / hit.length, far = here ? distanceM([+here[0], +here[1]], [c.lon, c.lat]) : 0;
      return { c, part, order: part - far / 3e7 };            // of similar names, the nearer country first
    }).filter(Boolean).sort((a, b) => b.order - a.order).slice(0, 2);
    if (!fits.length) return items;
    // Nearly the whole name typed: on top. Only its first letters: below the best results.
    const at = fits[0].part >= 0.5 ? 0 : 3, names = new Set(fits.flatMap((f) => f.c.keys));
    const rest = items.filter((it) => !(it.osmKey === "place" && names.has(countryKey(it.name))));
    return rest.slice(0, at).concat(fits.map((f) => countryPlace(f.c)), rest.slice(at));
  }

  // One search: the online services and the places kept inside the app, together. Resolves to a list.
  async function searchPlaces(q, bias, signal) {
    const own = moreSearch(q, bias, 14);
    let online = [], failed = null;
    try { online = await searchOnline(q, bias, signal); } catch (err) { if (signal.aborted) throw err; failed = err; }
    // On the website the list of kept places is a 9 MB download the first time: don't make the online answers wait for it
    let late = false;
    let kept = !online.length || window.ElagoAndroid ? await own
      : await Promise.race([own, new Promise((ok) => setTimeout(() => { late = true; ok([]); }, 1200))]);
    if (kept.length) late = false;
    // Several with one name ("Suria KLCC")? Those that only say a town come after those with a real address
    const plain = (it) => countryKey(it.name), vague = (it) => !/\d/.test(it.addr || "");
    const sure = new Set(online.concat(kept).filter((it) => !vague(it)).map(plain));
    const doubtful = (it) => vague(it) && sure.has(plain(it));
    kept = kept.filter((it) => !doubtful(it)).concat(kept.filter(doubtful));
    // A place called exactly what you typed goes before the ones that only contain it
    // (a city or area first of all: "Bukit Bintang" is the area, not the street Jalan Bukit Bintang)
    const want = countryKey(q), areaAt = online.findIndex((it) => it.level && plain(it) === want);
    const exact = areaAt >= 0 ? areaAt : online.findIndex((it) => it.cls && plain(it) === want);
    if (exact > 0 && (areaAt >= 0 || online[0].cls)) online.unshift(online.splice(exact, 1)[0]);
    const all = withCountries(q, mergePlaces(online, kept));
    if (failed && !all.length) throw failed;
    if (late) all.late = own;                     // they come in a moment (see runSearch)
    if (bias && /^\s*\d{4,6}\s*$/.test(q)) {      // a postcode: the areas with that number first, the nearest one on top
      const far = (it) => distanceM([+bias[0], +bias[1]], [it.lon, it.lat]);
      const areas = all.filter((it) => it.osmKey === "place" && it.name.split(/\s+/).includes(q.trim())).sort((a, b) => far(a) - far(b));
      return areas.concat(all.filter((it) => !areas.includes(it)));
    }
    return all;
  }
  // TomTom first and Photon as the backup
  async function searchOnline(q, bias, signal) {
    const fetchJson = async (url, ms) => {
      const ac = new AbortController();
      const stop = () => ac.abort();
      signal.addEventListener("abort", stop);
      const timer = ms ? setTimeout(stop, ms) : 0;
      try {
        const res = await fetch(url, { signal: ac.signal });
        if (!res.ok) { const e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
        return await res.json();
      } catch (err) {
        if (err.name === "AbortError" && !signal.aborted) throw new Error("timeout");
        throw err;
      } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
    };
    if (CFG.searchFast && CFG.trafficKey && Date.now() > fastSearchOffUntil) {
      const lang = TT_LANG[I18N.code];
      // Zoomed out to a whole continent, "near the map centre" means nothing: search everywhere
      const near = bias && map && (map.getZoom() >= 5 || /^\s*\d{4,6}\s*$/.test(q));      // a postcode: the nearest one with that number
      const url = CFG.searchFast + encodeURIComponent(q.replace(/[/\\?#]/g, " ")) + ".json?key=" + encodeURIComponent(CFG.trafficKey) +
        "&limit=12&typeahead=true" + (lang ? "&language=" + lang : "") + (near ? "&lon=" + bias[0] + "&lat=" + bias[1] : "");
      try {
        const data = await fetchJson(url, 3000);
        return (data.results || []).filter((r) => r.position).map(fromTomTom);
      } catch (err) {
        if (signal.aborted) throw err;
        // Key refused or allowance used up: give TomTom a rest for 30 minutes
        if (err.status === 401 || err.status === 403 || err.status === 429) fastSearchOffUntil = Date.now() + 30 * 60000;
        // Anything else (slow, busy, offline for a moment): just ask Photon this time
      }
    }
    const url = CFG.search + "?q=" + encodeURIComponent(q) + "&limit=12" +
      (bias ? "&lon=" + bias[0] + "&lat=" + bias[1] + "&zoom=12&location_bias_scale=0.3" : "");
    const data = await fetchJson(url, 0);
    return (data.features || []).map(fromPhoton);
  }

  // Search near what you're looking at. The map centre is rounded to about 1 km,
  // so your exact GPS position is never sent to the search service.
  function biasPoint() {
    if (!map) return null;
    const c = map.getCenter();
    return [c.lng.toFixed(2), c.lat.toFixed(2)];
  }

  function openSearch(mode, title, items, purpose) {
    search.purpose = purpose || null;
    closePanels();
    const sheet = $("searchSheet");
    if (sheet.hidden) {
      try { history.pushState({ elagoSheet: true }, ""); } catch (e) { /* ignore */ }
    }
    sheet.hidden = false;
    document.body.classList.add("sheet-open");
    $("sheetTitle").textContent = title || tr("Where to?");
    search.mode = mode || "search";
    const listOnly = search.mode === "trips" || search.mode === "saved";
    setPage(listOnly);
    if (listOnly) { setStatus(null); return; }
    if (search.mode === "category") {
      $("searchInput").value = "";
      $("searchClear").hidden = true;
      setStatus(null);
      renderList(items, { header: null });
    } else {
      $("searchInput").value = "";
      more.ask({ op: "ready" }).catch(() => { /* none in this version */ });   // open the list while you type
      onSearchInput();
      $("searchInput").focus(); // straight inside the tap, so phones open the keyboard
    }
  }

  // Recent trips and Saved: a page of their own, under the profile button and the search bar
  function setPage(on) {
    $("searchSheet").classList.toggle("page", on);
    $("searchSheet").setAttribute("aria-modal", String(!on));
    $("tripTabs").hidden = !on;
    document.body.classList.toggle("page-open", on);
    if (!on) return;
    $("resultList").scrollTop = 0;
    $("tabTrips").setAttribute("aria-selected", String(search.mode === "trips"));
    $("tabSaved").setAttribute("aria-selected", String(search.mode === "saved"));
    pageTop();
  }
  function pageTop() {
    document.documentElement.style.setProperty("--page-top", Math.round($("searchBtn").getBoundingClientRect().bottom) + "px");
  }
  function countTabs() {
    $("tabTripsN").textContent = store.get("trips", []).length || "";
    $("tabSavedN").textContent = (savedList().length + (getHome() ? 1 : 0)) || "";
  }

  function closeSearch(fromBackButton) {
    const sheet = $("searchSheet");
    if (sheet.hidden) return;
    sheet.hidden = true;
    document.body.classList.remove("sheet-open");
    setPage(false);
    closePanels();
    $("searchInput").blur();
    clearTimeout(search.timer);
    if (search.abort) search.abort.abort();
    if (!fromBackButton && history.state && history.state.elagoSheet) history.back();
    requestAnimationFrame(updateLayout);
  }

  function onSearchInput() {
    const q = $("searchInput").value.trim();
    $("searchClear").hidden = !q;
    clearTimeout(search.timer);
    if (search.abort) search.abort.abort();
    search.seq++;
    if (q.length < 2) {
      search.mode = "search";
      $("sheetTitle").textContent = search.purpose === "home" ? tr("Set your Home") : tr("Where to?");
      renderRecent();
      return;
    }
    search.mode = "search";
    const bias = biasPoint();
    const known = recalledSearch(q.toLowerCase() + "|" + (bias || ""));
    if (known) { // asked a moment ago: show it straight away
      if (!known.length) { renderList([]); setStatus("none", q); return; }
      setStatus(null);
      renderList(known, { header: null });
      return;
    }
    setStatus("searching");
    search.timer = setTimeout(() => runSearch(q), SEARCH_WAIT_MS);
  }

  async function runSearch(q) {
    if (search.abort) search.abort.abort();
    const seq = ++search.seq;
    if (!navigator.onLine) {
      const items = withCountries(q, await moreSearch(q, biasPoint(), 25));
      if (seq !== search.seq) return;
      renderList(items, { header: null });
      setStatus(items.length ? null : "offline");
      return;
    }
    const ctrl = new AbortController();
    search.abort = ctrl;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, SEARCH_TIMEOUT_MS);
    setStatus("searching");
    const bias = biasPoint();
    // The places kept inside the app are there first; the online answers join them
    let done = false;
    moreSearch(q, bias, 14).then((own) => { const items = withCountries(q, own); if (!done && seq === search.seq && items.length) renderList(items, { header: null }); });
    try {
      const items = await searchPlaces(q, bias, ctrl.signal);
      done = true;
      if (seq !== search.seq) return;
      if (items.late) items.late.then((own) => { if (own.length && seq === search.seq && !$("searchSheet").hidden) runSearch(q); });
      else rememberSearch(q.toLowerCase() + "|" + (bias || ""), items);
      if (!items.length) { renderList([]); setStatus("none", q); return; }
      setStatus(null);
      renderList(items, { header: null });
    } catch (err) {
      if (seq !== search.seq) return;
      done = true;
      if (err.name === "AbortError" && !timedOut) return;
      if (timedOut) {                                     // the internet is too slow: show what the app knows itself
        const items = withCountries(q, await moreSearch(q, bias, 25));
        if (seq !== search.seq) return;
        if (items.length) { setStatus(null); renderList(items, { header: null }); return; }
      }
      renderList([]);
      setStatus(navigator.onLine ? "error" : "offline", q);
    } finally {
      clearTimeout(timer);
    }
  }

  // Status line above the results, always with a next step
  function setStatus(kind, q) {
    const el = $("searchStatus");
    el.className = "sheet-status" + (kind ? " is-" + kind : "");
    el.innerHTML = "";
    if (!kind) { el.hidden = true; return; }
    el.hidden = false;
    const add = (tag, text, cls) => { const n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; el.appendChild(n); return n; };
    if (kind === "searching") { add("span", "", "spinner"); add("span", tr("Searching…")); return; }
    if (kind === "none") {
      add("strong", tr("No places match “{query}”", { query: q }));
      add("p", tr("Check the spelling, or add a town, like “{example}”. You can also move the map to the area first.", { example: q + ", Kuala Lumpur" }));
      return;
    }
    if (kind === "error") {
      add("strong", tr("Search isn't answering"));
      add("p", tr("The Photon search service didn't answer. It may be busy, or your connection may be weak."));
      const b = add("button", tr("Try again"), "btn-small");
      b.type = "button";
      b.onclick = () => runSearch($("searchInput").value.trim());
      return;
    }
    if (kind === "offline") {
      add("strong", tr("You're offline"));
      add("p", tr("Search needs the internet. Turn on mobile data or Wi-Fi and try again."));
      return;
    }
    if (kind === "saved-empty") {
      add("strong", tr("No saved places yet"));
      add("p", tr("Open any place and tap the bookmark to save it. Saved places stay on this device only."));
      return;
    }
    if (kind === "trips-empty") {
      add("strong", tr("No trips yet"));
      add("p", tr("Search for a place, tap Go! and pick how you travel. Your trips are kept on this device only."));
      return;
    }
    if (kind === "recent-empty") {
      add("strong", tr("Search for a place, address or town"));
      add("p", tr("Places you open will show up here. They're kept on this device only."));
    }
  }

  function renderRecent() {
    const list = store.get("recent", []);
    if (search.purpose === "home") {
      // Setting Home: you can also use where you are right now
      renderList(list, { header: list.length ? tr("Recent") : null });
      const li = document.createElement("li");
      li.className = "result-hint";
      const pickB = document.createElement("button");
      pickB.type = "button"; pickB.className = "btn-small";
      pickB.textContent = tr("Choose on the map");
      pickB.onclick = () => startPickHome();
      li.appendChild(pickB);
      if (loc.fix) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn-small ghost";
        b.textContent = tr("Use where I am now");
        b.onclick = () => {
          const pl = { id: "home", name: tr("Home"), lon: +loc.fix.lon.toFixed(6), lat: +loc.fix.lat.toFixed(6), kind: tr("Home") };
          closeSearch(); setHome(pl); openPlace(Object.assign({}, pl, { zoomTo: true }));
        };
        li.appendChild(b);
      }
      $("resultList").prepend(li);
      setStatus(null);
      return;
    }
    if (!list.length) { renderList([]); setStatus("recent-empty"); return; }
    setStatus(null);
    renderList(list, { header: tr("Recent"), clearable: true });
  }

  function renderList(items, opts) {
    opts = opts || {};
    search.items = items || [];
    search.listOpts = opts;
    const ul = $("resultList");
    ul.innerHTML = "";
    if (opts.header) {
      const li = document.createElement("li");
      li.className = "result-header";
      const h = document.createElement("span");
      h.textContent = opts.header;
      li.appendChild(h);
      const act = opts.headerAction || (opts.clearable ? { label: tr("Clear"), run: () => { store.set("recent", []); renderRecent(); } } : null);
      if (act) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "link-btn"; b.textContent = act.label;
        b.onclick = act.run;
        li.appendChild(b);
      }
      ul.appendChild(li);
    }
    search.items.forEach((it, i) => {
      const fam = window.ElagoStyle.familyOf(it.cls);
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "result";
      b.style.setProperty("--c", (opts.color && opts.color(it)) || fam.color);
      const badge = (opts.badge && opts.badge(it)) || '<img class="pin-pic" alt="" src="' + window.ElagoStyle.pinPicture(window.ElagoStyle.pinFor(it)) + '">';
      b.innerHTML = '<span class="result-badge" aria-hidden="true">' + badge + '</span>' +
        '<span class="result-text"><strong></strong><span></span></span><span class="result-dist"></span>';
      b.querySelector("strong").textContent = it.name;
      b.querySelector(".result-text span").textContent = opts.sub ? opts.sub(it)
        : [it.kind, hasAddr(it.addr) ? it.addr : ""].filter(Boolean).join(" · ");
      b.addEventListener("click", () => chooseResult(i));
      li.appendChild(b);
      // Small round buttons at the end of the row (Directions, Remove…)
      const acts = opts.actions ? opts.actions(it, i) : [];
      if (acts.length) {
        li.className = "has-actions";
        acts.forEach((a) => {
          const ab = document.createElement("button");
          ab.type = "button";
          ab.className = "row-act" + (a.cls ? " " + a.cls : "");
          ab.setAttribute("aria-label", a.label + ": " + it.name);
          ab.title = a.label;
          ab.innerHTML = '<svg aria-hidden="true"><use href="#' + a.icon + '"/></svg>';
          ab.addEventListener("click", (ev) => { ev.stopPropagation(); a.run(); });
          li.appendChild(ab);
        });
      }
      ul.appendChild(li);
    });
    if (search.items.length && !loc.fix && !opts.noHint) {
      const li = document.createElement("li");
      li.className = "result-hint";
      li.textContent = tr("Turn on location to see how far each place is.");
      ul.appendChild(li);
    }
    refreshDistances();
  }

  function refreshDistances() {
    const nodes = $("resultList").querySelectorAll(".result-dist");
    nodes.forEach((n, i) => {
      const it = search.items[i];
      n.textContent = it && loc.fix ? fmtDistance(distanceM([loc.fix.lon, loc.fix.lat], [it.lon, it.lat])) : "";
    });
  }

  function chooseResult(i) {
    const it = search.items[i];
    if (!it) return;
    if (search.purpose === "home") {
      closeSearch();
      setHome(it);
      openPlace(Object.assign({}, it, { zoomTo: true }));
      return;
    }
    if (search.mode === "trips") {
      // Swap the sheet's history step for the route's, so Back works as expected
      closeSearch(true);
      openRoute(it, { mode: it.mode, replaceHistory: true });
      return;
    }
    closeSearch();
    openPlace(Object.assign({}, it, { zoomTo: true }));
  }

  function addRecent(pl) {
    const keep = { id: pl.id, name: pl.name, cls: pl.cls, subclass: pl.subclass, kind: pl.kind,
                   addr: pl.addr, lon: pl.lon, lat: pl.lat, extent: pl.extent || null,
                   osmRef: osmRefOf(pl) || null, osmKey: pl.osmKey || "", phone: pl.phone || undefined,
                   country: pl.country, city: pl.city, shape: pl.shape, level: pl.level, localName: pl.localName };
    const list = store.get("recent", []).filter((r) => r.id !== pl.id);
    list.unshift(keep);
    store.set("recent", list.slice(0, 15));
  }

  /* ---------- Nearby categories (Food, Coffee, Transit, Parks, Culture) ---------- */

  const CATS = {
    food:    { title: tr("Food nearby"),    many: tr("places to eat"), tags: ["amenity:restaurant", "amenity:fast_food", "amenity:food_court"], own: ["restaurant", "fast_food"] },
    coffee:  { title: tr("Coffee nearby"),  many: tr("cafés"),         tags: ["amenity:cafe"], own: ["cafe"] },
    transit: { title: tr("Transit nearby"), many: tr("stops and stations"),
               tags: ["railway:station", "railway:halt", "railway:tram_stop", "highway:bus_stop", "amenity:bus_station", "public_transport:station"], own: ["railway", "bus", "ferry_terminal"] },
    parks:   { title: tr("Parks nearby"),   many: tr("parks"),         tags: ["leisure:park", "leisure:garden", "leisure:nature_reserve"], own: ["park", "garden"] },
    culture: { title: tr("Culture nearby"), many: tr("museums, galleries and theatres"),
               tags: ["tourism:museum", "tourism:gallery", "amenity:theatre", "amenity:arts_centre", "amenity:cinema"], own: ["museum", "theatre"] },
    fuel:    { title: tr("Fuel nearby"),    many: tr("petrol stations"), tags: ["amenity:fuel", "amenity:charging_station"], own: ["fuel"] },
    parking: { title: tr("Parking nearby"), many: tr("car parks"),       tags: ["amenity:parking", "amenity:motorcycle_parking"], own: ["parking"] },
    prayer:  { title: tr("Places of prayer nearby"), many: tr("places of prayer"), tags: ["amenity:place_of_worship"], own: ["place_of_worship"] }
  };
  // all: everything found, nearest first · centre, reach: the circle (metres) in which nothing was left out
  const cat = { key: null, items: [], all: [], centre: null, reach: 0, view: null, timer: 0, abort: null, seq: 0 };

  function resultsFC() {
    return {
      type: "FeatureCollection",
      features: cat.items.map((it, i) => {
        const fam = window.ElagoStyle.familyOf(it.cls);
        return { type: "Feature", geometry: { type: "Point", coordinates: [it.lon, it.lat] },
                 properties: { name: it.name, pin: window.ElagoStyle.pinFor(it), color: fam.color, rank: i, json: JSON.stringify(it) } };
      })
    };
  }
  function showCatPins() { const src = map && map.getSource("results"); if (src) src.setData(resultsFC()); }

  function setCatBar(text, withList) {
    const bar = $("catBar");
    bar.hidden = text == null;
    $("bottom").classList.toggle("has-cat", text != null);
    $("catText").textContent = text || "";
    $("catList").hidden = !withList;
    requestAnimationFrame(updateLayout);
  }

  function clearCategory() {
    cat.key = null; cat.items = []; cat.all = []; cat.centre = cat.view = null; cat.seq++;
    clearTimeout(cat.timer);
    if (cat.abort) cat.abort.abort();
    document.querySelectorAll(".chip[data-cat]").forEach((c) => c.setAttribute("aria-pressed", "false"));
    showCatPins();
    setCatBar(null);
  }

  async function runCategory(key) {
    if (!map) return;
    if (cat.key === key) { clearCategory(); return; }
    clearCategory();
    const c = CATS[key];
    cat.key = key;
    document.querySelectorAll(".chip[data-cat]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cat === key)));
    if (place) closePlace();


    // Look around you when the map is following you, otherwise around the map centre
    return findCategory(key, loc.fix && loc.following ? [loc.fix.lon, loc.fix.lat] : map.getCenter().toArray(), true);
  }

  /* Only places on the part of the map you're looking at get a pin. The nearest places come back first;
     when there are none in view, the button (first) goes to the closest ones, up to 50 km away. */
  const inView = (v, it) => it.lon >= v.w && it.lon <= v.e && it.lat >= v.s && it.lat <= v.n;
  function catView() {
    const b = map.getBounds(), m = map.getCenter();
    const v = { w: b.getWest(), e: b.getEast(), s: b.getSouth(), n: b.getNorth(), c: [m.lng, m.lat], zoom: map.getZoom() };
    v.r = Math.max(...[[v.w, v.s], [v.w, v.n], [v.e, v.s], [v.e, v.n]].map((p) => distanceM(v.c, p)));
    return v;
  }
  function showCatItems(items, v) {
    const c = CATS[cat.key];
    cat.items = items;
    cat.view = v;
    showCatPins();
    if (items.length) setCatBar(tr("{n} {what} nearby", { n: items.length, what: c.many }), true);
    else setCatBar(tr("No {what} within {distance} of here.", { what: c.many, distance: fmtDistance(Math.min(v.r, 50000)) }), false);
  }
  // You moved the map: the pins follow. What was already found is used where it covers the view,
  // otherwise the new area is looked up once the map has been still for a moment.
  function catMoved() {
    if (!cat.key || !cat.centre || place || route.open || nav.on || pick.on) return;
    clearTimeout(cat.timer);
    const v = catView(), old = cat.view;
    if (distanceM(cat.centre, v.c) + v.r <= cat.reach) { showCatItems(cat.all.filter((it) => inView(v, it)), v); return; }
    if (old && distanceM(old.c, v.c) < v.r * 0.2 && Math.abs(old.zoom - v.zoom) < 0.5) return;
    showCatItems(cat.all.filter((it) => inView(v, it)), v);          // the ones left behind go at once
    if (!cat.items.length) setCatBar(tr("Finding {what}…", { what: CATS[cat.key].many }), false);
    cat.timer = setTimeout(() => { if (cat.key && !place && !route.open && !nav.on && !pick.on) findCategory(cat.key, catView().c, false); }, 700);
  }

  async function findCategory(key, centre, first) {
    const c = CATS[key], radius = 50;
    if (cat.abort) cat.abort.abort();
    if (first) setCatBar(tr("Finding {what}…", { what: c.many }), false);

    const seq = ++cat.seq;
    cat.abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; cat.abort.abort(); }, SEARCH_TIMEOUT_MS);
    const url = CFG.searchReverse + "?lon=" + centre[0].toFixed(4) + "&lat=" + centre[1].toFixed(4) +
      "&radius=" + radius.toFixed(1) + "&limit=20" + c.tags.map((t) => "&osm_tag=" + encodeURIComponent(t)).join("");
    const own = more.ask({ op: "near", classes: c.own, lon: centre[0], lat: centre[1], radius, limit: 100 }).then((l) => l.map(fromMore)).catch(() => []);
    try {
      let data = {}, failed = null;
      try {
        const res = await fetch(url, { signal: cat.abort.signal });
        if (!res.ok) throw new Error("HTTP " + res.status);
        data = await res.json();
      } catch (err) { failed = err; }
      if (seq !== cat.seq) return;
      const kept = await own;
      if (seq !== cat.seq) return;
      if (failed && !kept.length) throw failed;           // no internet: the places kept inside the app will do
      const seen = new Set();
      const dist = (l) => l.map((it) => distanceM(centre, [it.lon, it.lat])), osm = (data.features || []).map(fromPhoton);
      // A full list stops at its farthest place: beyond that there may be more
      cat.reach = Math.min(radius * 1000, osm.length >= 20 ? Math.max(...dist(osm)) : Infinity, kept.length >= 100 ? Math.max(...dist(kept)) : Infinity);
      if (failed) cat.reach = 0;
      if (kept.some((it) => it.world)) cat.reach = Math.min(cat.reach, 1000);      // abroad only this square was read
      cat.centre = centre;
      cat.all = mergePlaces(osm, kept)
        .filter((it) => it.name !== "Unnamed place" && it.name !== tr("Unnamed place"))
        .filter((it) => { const k = it.name + "|" + it.lon.toFixed(3) + it.lat.toFixed(3); if (seen.has(k)) return false; seen.add(k); return true; })
        .map((it) => Object.assign(it, { dist: distanceM(centre, [it.lon, it.lat]) }))
        .filter((it) => it.dist <= radius * 1000)
        .sort((x, y) => x.dist - y.dist);
      const v = catView(), here = cat.all.filter((it) => inView(v, it));
      if (!first || (here.length > 2 && v.r < 12000)) { showCatItems(here, v); if (first) stopFollowing(); return; }
      if (!cat.all.length) {
        cat.view = v;
        setCatBar(tr("No {what} within {distance} of here.", { what: c.many, distance: fmtDistance(radius * 1000) }), false);
        return;
      }
      stopFollowing();
      // Show you and the closest places (not the far ones, so the map stays close)
      const near = cat.all.slice(0, 8);
      showCatItems(near, v);                              // the rest in view join when the map gets there
      const lons = near.map((i) => i.lon).concat(centre[0]);
      const lats = near.map((i) => i.lat).concat(centre[1]);
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
        { padding: 50, maxZoom: 16.5, duration: reduceMotion.matches ? 0 : 700 });
    } catch (err) {
      if (seq !== cat.seq) return;
      if (err.name === "AbortError" && !timedOut) return;
      if (!first && cat.items.length) return;             // the pins found before stay as they are
      setCatBar(navigator.onLine ? tr("Nearby search isn't answering. Tap the button again in a moment.") : tr("You're offline — nearby search needs the internet."), false);
      return "error";
    } finally {
      clearTimeout(timer);
    }
  }


  /* ---------- Map layers and settings ---------- */

  const PREF_DEFAULTS = { type: "default", transit: false, cycling: false, traffic: false, b3d: true, shade: true, terrain3d: false };
  const prefs = Object.assign({}, PREF_DEFAULTS, store.get("layers", {}));
  let appearance = store.get("appearance", "auto");          // "light" | "dark" | "auto"
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  // The one place that decides light or dark, for the map and every panel, navigating or not
  const wantedTheme = () => nav.on ? navTheme() : appearance !== "auto" ? appearance : (phoneDark != null ? phoneDark : darkQuery.matches) ? "dark" : "light";

  /* Navigation map: Day, Night, or Automatic (day colours from sunrise, night colours from
     sunset, worked out on the device for where you are; nothing is looked up online). */
  let navLook = store.get("navLook", "auto");                  // "day" | "night" | "auto"
  // How high the sun is in the sky, in degrees (below 0: under the horizon)
  function sunAltitude(date, lat, lon) {
    const rad = Math.PI / 180;
    const d = date.getTime() / 86400000 - 10957.5;            // days since 1 Jan 2000, noon UTC
    const g = (357.529 + 0.98560028 * d) * rad;
    const L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
    const e = (23.439 - 0.00000036 * d) * rad;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
    const dec = Math.asin(Math.sin(e) * Math.sin(L));
    const gmst = 18.697374558 + 24.06570982441908 * d;        // star time at Greenwich, in hours
    const ha = (gmst * 15 + lon) * rad - ra;
    return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
  }
  function isNightHere(date) {
    const at = loc.fix ? [loc.fix.lon, loc.fix.lat] : nav.dest ? [nav.dest.lon, nav.dest.lat] : map ? map.getCenter().toArray() : null;
    if (!at) { const h = date.getHours(); return h < 7 || h >= 19; }
    return sunAltitude(date, at[1], at[0]) < -0.833;         // the sun has set (or not yet risen)
  }
  const navTheme = () => navLook === "day" ? "light" : navLook === "night" ? "dark" : isNightHere(new Date()) ? "dark" : "light";
  function setNavLook(value) {
    navLook = value;
    store.set("navLook", value);
    fadeToTheme();
    syncPanels();
  }

  // Inside the Android app, Android says if the phone is in dark mode (and calls __elagoSystemDark when
  // that changes): the page there can't see it by itself
  let phoneDark = null;
  try { if (window.ElagoAndroid && ElagoAndroid.systemDark) phoneDark = !!ElagoAndroid.systemDark(); } catch (e) { /* older app */ }
  window.__elagoSystemDark = (on) => { phoneDark = !!on; followSystemTheme(); };

  // The chosen colours (Premium): only what this person may use. Without Premium the choice is kept, not shown
  function lookNow() {
    const want = store.get("look", {}) || {}, out = {};
    for (const kind in ElagoLooks.FEATURE) if (want[kind] && ElagoPremium.can(ElagoLooks.FEATURE[kind])) out[kind] = want[kind];
    return out;
  }
  function wearLook() { ElagoLooks.apply(lookNow()); setTheme(theme); }

  // Light or dark: the glass, the page colours and the map all switch together
  function setTheme(t) {
    theme = t;
    const dark = t === "dark";
    document.documentElement.classList.toggle("theme-dark", dark);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = ElagoTheme[t].page;
    // The phone's own status bar and the strip behind it
    try { if (window.ElagoAndroid && ElagoAndroid.setDark) ElagoAndroid.setDark(dark, ElagoTheme[t].page); } catch (e) { /* older app */ }
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.content = dark ? "dark" : "light";
    if (styleReady()) themeMapNow();
  }
  function themeMapNow() {
    window.ElagoStyle.applyTheme(map, theme);
    ["route-line", "route-dots"].forEach((id) => { if (map.getLayer(id)) map.setPaintProperty(id, "line-color", ElagoTheme[theme].route.line); });
    if (map.getLayer("route-case")) map.setPaintProperty("route-case", "line-color", ElagoTheme[theme].route.casing);
    if (map.getLayer("route-trail-case")) map.setPaintProperty("route-trail-case", "line-color", trailLook().casing);
    if (map.getLayer("route-trail-line")) map.setPaintProperty("route-trail-line", "line-color", trailLook().line);
    drawTrailTip(true);
    if (map.getLayer("results-pins")) {
      map.setPaintProperty("results-pins", "text-halo-color", ElagoTheme[theme].map.halo);
    }
  }

  // Apply the Layers choices to the map (also after every style reload)
  function applyMapPrefs() {
    // Over satellite photos the glass buttons are dark with light words ("over-photo" in app.css)
    document.documentElement.classList.toggle("over-photo", prefs.type === "satellite");
    if (!styleReady()) return;
    const cycling = (route.open && route.mode === "bike") || (nav.on && nav.mode === "bike");
    // Mountain shading waits until the roads are there: it comes from a slower server
    window.ElagoStyle.applyLayers(map, Object.assign({}, prefs, { cycling: prefs.cycling || cycling, shade: prefs.shade && shadeReady }), theme);
    updateBuildings3D();
    applyTerrain3D();
  }

  let shadeReady = false;
  function startShade() { if (!shadeReady) { shadeReady = true; if (prefs.shade) applyMapPrefs(); } }

  let buildings3DOn = false;
  function updateBuildings3D() {
    if (!map) return;
    const want = prefs.b3d && map.getPitch() > 8;
    if (want === buildings3DOn) return;
    buildings3DOn = want;
    window.ElagoStyle.setBuildings3D(map, want);
  }

  function applyTerrain3D() {
    const want = prefs.terrain3d && !!map.getSource("dem3d");
    const has = !!map.getTerrain();
    if (want && !has) {
      map.setTerrain({ source: "dem3d", exaggeration: 1.3 });
      if (map.getPitch() < 30) map.easeTo({ pitch: 55, duration: reduceMotion.matches ? 0 : 800 });
    } else if (!want && has) {
      map.setTerrain(null);
    }
  }

  function setPref(key, value) {
    prefs[key] = value;
    store.set("layers", prefs);
    applyMapPrefs();
    if (key === "traffic") showTraffic();
    syncPanels();
  }

  function setAppearance(value) {
    appearance = value;
    store.set("appearance", value);
    fadeToTheme();
    syncPanels();
  }
  function fadeToTheme() {
    const t = wantedTheme();
    if (t === theme) return;
    if (document.startViewTransition && !reduceMotion.matches && !document.hidden) document.startViewTransition(() => setTheme(t));
    else setTheme(t);
  }
  // The phone switched between light and dark
  function followSystemTheme() { if (appearance === "auto") fadeToTheme(); }

  /* ---------- Liquid Glass on or off (Settings → Glass) ----------
     On: one fixed look, like iOS. Off: the solid design ("solid" in app.css). On Android it needs
     Android 15 (API 35) or newer; older phones get the solid design and the switch is grey. Other devices can always choose. */
  let liquidAllowed = (() => {
    if (window.ElagoAndroid) { try { return ElagoAndroid.sdk() >= 35; } catch (e) { return false; } }
    return !/Android/.test(ua) || store.get("android15", false) === true;
  })();
  const liquidWanted = () => liquidAllowed && store.get("liquidGlass", true) !== false;
  // "Reduce transparency" on a phone or Mac: frosted glass ("frost" in app.css), unless Liquid Glass was turned on here
  // by hand. Windows doesn't count: its "Transparency effects" is often off only to make the computer faster.
  const lessSeeThrough = window.matchMedia("(prefers-reduced-transparency: reduce)");
  const frosted = () => lessSeeThrough.matches && !/Windows/.test(ua) && store.get("liquidGlass", null) !== true;
  if (lessSeeThrough.addEventListener) lessSeeThrough.addEventListener("change", () => refreshLiquid());
  function renderLiquidSwitch() {
    $("liquidSwitch").disabled = !liquidAllowed;
    $("liquidSwitch").checked = liquidWanted() && store.get("glassTooSlow", false) !== true;
    $("liquidRow").classList.toggle("is-off", !liquidAllowed);
    $("liquidNote").textContent = liquidAllowed ? tr("Clear glass that bends the map at its edges") : tr("Needs Android 15 or newer");
  }
  function refreshLiquid() {
    applyGlass();                                             // first: the shapes differ between the two designs
    if (!glassIsPlain() && !frosted()) initLiquid(); else if (liquid.on) liquidOff();
    renderLiquidSwitch();
  }
  function setLiquid(on) {
    store.set("liquidGlass", on);
    if (on) store.set("glassTooSlow", false);                 // try the real glass again, also after it was too slow
    refreshLiquid();
  }
  // Android browsers hide the version in their name, but tell it when asked
  function askAndroidVersion() {
    const d = navigator.userAgentData;
    if (window.ElagoAndroid || !/Android/.test(ua) || !d || !d.getHighEntropyValues) return;
    d.getHighEntropyValues(["platformVersion"]).then((v) => {
      const ok = parseInt(v.platformVersion, 10) >= 15;
      store.set("android15", ok);
      if (ok !== liquidAllowed) { liquidAllowed = ok; refreshLiquid(); }
    }).catch(() => { /* stays as it was */ });
  }
  // The solid design is also used where the glass turned out to be too slow (liquidGuard)
  function applyGlass() {
    document.documentElement.classList.toggle("solid", !liquidWanted() || store.get("glassTooSlow", false) === true);
    document.documentElement.classList.toggle("frost", frosted());
    if (map) requestAnimationFrame(updateLayout);
  }

  /* ---------- Liquid Glass refraction ----------
     Like iOS: thick clear glass bends the light at its rounded edge, so the rim shows the map from further
     inside, squeezed together, and the middle stays flat. Each shape gets a small "bend map" (made here, on
     the device) used by an SVG filter behind it. Only Chrome-based browsers (Android, Windows, Mac) can do
     this; elsewhere, and on modest phones, the glass looks the same but without the bending. */
  const LIQUID_SMALL = ".glass.round, .glass.chip, .glass.search-bar, .glass.zoom, .nav-side .nav-btn, .nav-speed, .nav-recenter";
  const LIQUID_BIG = ".glass.card, .glass.panel, .glass.sheet, .glass.notice, .glass.gps-card, .glass.cat-bar, .glass.pick-hint, .ask-card, .toast, .nav-main, .nav-then, .nav-bar, .nav-arrive, .avatar-sheet";
  const liquid = { on: false, defs: null, made: new Map(), tiles: new Map(), count: 0, ro: null, nodes: new Map(), timer: 0 };
  function liquidSupported() {
    if (/[?&]liquid\b/.test(location.search)) return true;                      // for testing
    return /Chrome\/\d+/.test(ua) && !/CriOS|EdgiOS|FxiOS/.test(ua) && typeof ResizeObserver === "function" &&
      !(navigator.hardwareConcurrency && navigator.hardwareConcurrency < 6) &&
      !(navigator.deviceMemory && navigator.deviceMemory < 3);
  }
  // If the map really stutters while it moves (under 25 frames a second), the bending is switched off for this
  // visit; if it still stutters, the blur goes too, and that is remembered on this device. Not sooner: on many
  // laptops the map alone draws 30 frames a second, and giving up the glass would change nothing.
  const glassIsPlain = () => document.documentElement.classList.contains("solid");
  function liquidGuard() {
    if (!map) return;
    let frames = 0, start = 0, raf = 0, slow = 0;
    const tick = () => { frames++; raf = requestAnimationFrame(tick); };
    map.on("movestart", () => { if (glassIsPlain() || nav.on) return; frames = 0; start = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); });
    map.on("moveend", () => {
      cancelAnimationFrame(raf);
      const secs = (performance.now() - start) / 1000;
      if (glassIsPlain() || nav.on || secs < 0.5) return;
      slow = frames / secs < 25 ? slow + 1 : Math.max(0, slow - 1);
      if (slow < 3) return;
      slow = 0;
      if (liquid.on) liquidOff();
      else {
        store.set("glassTooSlow", true);
        refreshLiquid();
        toast(tr("Liquid Glass is off now: it was too slow on this device"));
      }
    });
  }
  function liquidPut(node, v) { node.style.backdropFilter = node.style.webkitBackdropFilter = v; }
  function liquidOff() {
    liquid.on = false;
    document.documentElement.classList.remove("liquid");
    if (liquid.ro) liquid.ro.disconnect();
    liquid.nodes.forEach((s, n) => { clearTimeout(s.timer); liquidPut(n, ""); });
    liquid.nodes.clear();
  }
  // How strongly the light is bent, from the very edge (0) to where the flat part begins (1): Snell's law for
  // glass with the softly rounded edge y = (1 - (1 - x)^4)^(1/4). 1 = strongest.
  const LIQUID_BEND = (() => {
    const out = [];
    for (let i = 0; i <= 100; i++) {
      const u = 1 - Math.max(0.02, i / 100), y = 1 - u ** 4;
      const a = Math.atan(u ** 3 / y ** 0.75);
      out.push((1 + y ** 0.25) * Math.tan(a - Math.asin(Math.sin(a) / 1.5)));
    }
    return out.map((v) => v / out[0]);
  })();
  // The bend map: red = sideways, green = up and down, 50% = no bend. It is made of small tiles: the corners, worked
  // out dot by dot, and the straight edges, one row of dots each, stretched. (One big picture would be sent to the
  // graphics chip again for every frame: much slower.) Returns [picture, x, y, width, height], the corners on top.
  function liquidTiles(w, h, r, bezel) {
    const k = Math.ceil(Math.min(Math.max(r, bezel), w / 2, h / 2)), b = Math.min(k, Math.ceil(bezel)), key = r + "/" + bezel + "/" + k;
    let t = liquid.tiles.get(key);
    if (!t) {
      const tile = (tw, th, at) => {
        const c = document.createElement("canvas"); c.width = tw; c.height = th;
        const g = c.getContext("2d"), img = g.createImageData(tw, th), d = img.data;
        for (let y = 0, i = 0; y < th; y++) for (let x = 0; x < tw; x++, i += 4) {
          const [depth, nx, ny] = at(x + 0.5, y + 0.5), m = depth < bezel ? LIQUID_BEND[Math.round(100 * Math.max(0, depth) / bezel)] : 0;
          d[i] = 128 - 127 * nx * m; d[i + 1] = 128 - 127 * ny * m; d[i + 2] = 128; d[i + 3] = 255;
        }
        g.putImageData(img, 0, 0);
        return c.toDataURL();
      };
      const corner = (sx, sy) => tile(k, k, (x, y) => {
        const px = sx < 0 ? x : k - x, py = sy < 0 ? y : k - y, ox = r - px, oy = r - py;      // px, py: distance from the two edges
        if (ox > 0 && oy > 0) { const l = Math.hypot(ox, oy); return [r - l, sx * ox / l, sy * oy / l]; }
        return px < py ? [px, sx, 0] : [py, 0, sy];
      });
      t = { tl: corner(-1, -1), tr: corner(1, -1), bl: corner(-1, 1), br: corner(1, 1),
        top: tile(1, b, (x, y) => [y, 0, -1]), bottom: tile(1, b, (x, y) => [b - y, 0, 1]),
        left: tile(b, 1, (x) => [x, -1, 0]), right: tile(b, 1, (x) => [b - x, 1, 0]) };
      liquid.tiles.set(key, t);
    }
    // The edges reach one dot under the corners, so no thin line can show between them
    const mw = w - 2 * k, mh = h - 2 * k, out = [];
    if (mw > 0) out.push([t.top, k - 1, 0, mw + 2, b], [t.bottom, k - 1, h - b, mw + 2, b]);
    if (mh > 0) out.push([t.left, 0, k - 1, b, mh + 2], [t.right, w - b, k - 1, b, mh + 2]);
    return out.concat([[t.tl, 0, 0, k, k], [t.tr, w - k, 0, k, k], [t.bl, 0, h - k, k, k], [t.br, w - k, h - k, k, k]]);
  }
  function liquidFilter(w, h, r, big) {
    const key = w + "x" + h + "x" + r + (big ? "b" : "");
    let id = liquid.made.get(key);
    if (id) return id;
    // Bigger pieces are thicker glass: a wider edge, and more blur so the words on it stay easy to read
    const half = Math.min(w, h) / 2, bezel = Math.min(half * 0.9, big ? 30 : 24), bend = Math.min(half, big ? 38 : 26);
    const NS = "http://www.w3.org/2000/svg"; id = "lg" + liquid.count++;
    const el = (name, attrs) => { const n = document.createElementNS(NS, name); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };
    const filter = el("filter", { id, x: 0, y: 0, width: w, height: h, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
    filter.appendChild(el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: big ? 12 : 4, edgeMode: "duplicate", result: "b" }));
    filter.appendChild(el("feFlood", { "flood-color": "rgb(128,128,128)", result: "t" }));
    const map = el("feMerge", { result: "m" });
    map.appendChild(el("feMergeNode", { in: "t" }));
    liquidTiles(w, h, r, bezel).forEach(([href, x, y, width, height], i) => {
      filter.appendChild(el("feImage", { href, x, y, width, height, preserveAspectRatio: "none", result: "t" + i }));
      map.appendChild(el("feMergeNode", { in: "t" + i }));
    });
    filter.appendChild(map);
    filter.appendChild(el("feDisplacementMap", { in: "b", in2: "m", scale: Math.round(bend * 2), xChannelSelector: "R", yChannelSelector: "G" }));
    liquid.defs.appendChild(filter);
    liquid.made.set(key, id);
    if (liquid.made.size > 90) liquidTidy(key);
    return id;
  }
  // Cards come in many sizes: forget the shapes nothing on the screen uses any more
  function liquidTidy(keep) {
    const used = new Set([keep]);
    liquid.nodes.forEach((s) => used.add(s.key));
    liquid.made.forEach((id, key) => { if (!used.has(key)) { const f = document.getElementById(id); if (f) f.remove(); liquid.made.delete(key); } });
  }
  function liquidFit(node, rested) {
    const s = liquid.nodes.get(node);
    if (!s) return;
    const w = Math.round(node.offsetWidth), h = Math.round(node.offsetHeight), big = !node.matches(LIQUID_SMALL);
    clearTimeout(s.timer);
    if (!w || !h || node.classList.contains("page")) { s.size = s.key = ""; liquidPut(node, ""); return; }
    // A card that is still growing or shrinking: plain blur until it stands still
    if (big && s.size && s.size !== w + "x" + h && rested !== true) { liquidPut(node, ""); s.timer = setTimeout(() => liquidFit(node, true), 140); return; }
    const r = Math.round(Math.min(parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0, w / 2, h / 2));
    s.size = w + "x" + h; s.key = s.size + "x" + r + (big ? "b" : "");
    liquidPut(node, "url(#" + liquidFilter(w, h, r, big) + ") var(--glass-tone)");
  }
  function liquidWatch() {
    if (!liquid.on) return;
    document.querySelectorAll(LIQUID_SMALL + ", " + LIQUID_BIG).forEach((n) => {
      // Buttons lying on a glass card are a plain shade: no glass on glass
      if (liquid.nodes.has(n) || n.parentElement.closest(".glass, .nav-solid")) return;
      liquid.nodes.set(n, { size: "", key: "", timer: 0 });
      liquid.ro.observe(n);
    });
  }
  function initLiquid() {
    if (liquid.on || glassIsPlain() || frosted() || !liquidSupported()) return;
    liquid.on = true;
    document.documentElement.classList.add("liquid");
    if (liquid.defs) { liquidWatch(); return; }              // switched on again
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "0"); svg.setAttribute("height", "0"); svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
    liquid.defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    svg.appendChild(liquid.defs);
    document.body.appendChild(svg);
    liquid.ro = new ResizeObserver((entries) => entries.forEach((e) => { if (liquid.on) liquidFit(e.target); }));
    liquidWatch();
    // Buttons and chips made later (search results, the Home chip…) get it too
    new MutationObserver(() => { clearTimeout(liquid.timer); liquid.timer = setTimeout(liquidWatch, 400); })
      .observe(document.body, { childList: true, subtree: true });
  }

  /* ---------- Liquid Glass under your finger ----------
     Like iOS: a glass button grows a little when you press it, lights up under your finger, follows when you
     pull it, and springs back when you let go ("gel" in app.css). With Reduce Motion it only lights up. */
  const GEL_SEL = ".round, .gps-card-close, .glass.chip, .glass.search-bar, .glass.zoom, .nav-btn, .nav-end, .nav-recenter, .btn-small, .btn-blue, .btn-go, .ask-send";
  function wireGel() {
    let el = null, id = 0, x = 0, y = 0, box = null, frame = 0;
    // The further you pull, the less it gives. It grows by the same few pixels, whatever its size
    const give = (d) => d / (1 + Math.abs(d) / 50);
    const shape = (dx, dy) => {
      if (!el || reduceMotion.matches) return;
      const px = give(dx), py = give(dy);
      el.style.scale = (1 + (5 + Math.abs(px) * 0.3) / box.width).toFixed(4) + " " + (1 + (5 + Math.abs(py) * 0.3) / box.height).toFixed(4);
      el.style.translate = (px * 0.2).toFixed(2) + "px " + (py * 0.2).toFixed(2) + "px";
    };
    const light = (e) => { el.style.setProperty("--tx", Math.round(e.clientX - box.left) + "px"); el.style.setProperty("--ty", Math.round(e.clientY - box.top) + "px"); };
    const release = () => {
      if (!el) return;
      cancelAnimationFrame(frame);
      el.classList.remove("gel");
      el.style.scale = el.style.translate = "";
      el = null;
    };
    document.addEventListener("pointerdown", (e) => {
      release();
      if (glassIsPlain() || !e.isPrimary || e.button || !e.target.closest) return;
      const act = e.target.closest(".pa"), t = act ? act.querySelector(".pa-ic") : e.target.closest(GEL_SEL);
      if (!t || t.disabled) return;
      el = t; id = e.pointerId; x = e.clientX; y = e.clientY; box = t.getBoundingClientRect();
      el.classList.add("gel");
      light(e); shape(0, 0);
    }, { capture: true, passive: true });
    document.addEventListener("pointermove", (e) => {
      if (!el || e.pointerId !== id) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (el) { light(e); shape(e.clientX - x, e.clientY - y); } });
    }, { passive: true });
    ["pointerup", "pointercancel"].forEach((n) => document.addEventListener(n, release, { capture: true, passive: true }));
    window.addEventListener("blur", release);
  }

  function setUnits(value) {
    store.set("units", value === "auto" ? null : value); updateScale();
    syncPanels();
    // Redraw every distance on screen in the new units
    if (loc.fix) setGps(loc.fix.acc <= 20 ? "good" : loc.fix.acc <= 100 ? "fair" : "poor", tr("GPS {accuracy}", { accuracy: fmtAccuracy(loc.fix.acc) }));
    updatePlaceDistance();
    if (!$("searchSheet").hidden) refreshDistances();
    if (route.open) renderRoute();
  }

  function syncPanels() {
    renderLiquidSwitch();
    document.querySelectorAll(".type-card").forEach((b) => {
      b.setAttribute("aria-checked", String(b.dataset.type === prefs.type));
      if (b.dataset.type === "satellite") b.hidden = !CFG.satellite;
    });
    document.querySelectorAll("[data-pref]").forEach((c) => {
      c.checked = !!prefs[c.dataset.pref];
      const row = c.closest(".toggle");
      if (c.dataset.pref === "shade" || c.dataset.pref === "terrain3d") row.hidden = !CFG.elevation;
    });
    document.querySelectorAll("[data-navlook]").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.navlook === navLook)));
    document.querySelectorAll("[data-appearance]").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.appearance === appearance)));
    document.querySelectorAll("[data-roadalerts]").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.roadalerts === roadAlerts)));
    const units = store.get("units", null) || "auto";
    document.querySelectorAll("[data-units]").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.units === units)));
    const labels = store.get("mapLabels", "local");
    document.querySelectorAll("[data-maplabels]").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.maplabels === labels)));
  }

  /* ---------- Profile: a name and a few numbers, on this device only ---------- */
  let installPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();               // offered in the profile menu instead of a pop-up
    installPrompt = e;
    const b = $("menuInstall");
    if (b) b.hidden = false;
  });
  window.addEventListener("appinstalled", () => { installPrompt = null; const b = $("menuInstall"); if (b) b.hidden = true; });

  function renderAvatars() {
    const name = String(store.get("profileName", "") || "").trim();
    const letter = name ? Array.from(name)[0].toUpperCase() : "";
    const photo = store.get("profilePhoto", null);
    ["profileAvatar", "profileAvatarBig"].forEach((id) => {
      const el = $(id);
      if (photo && /^data:image\/(jpeg|png|webp);base64,/.test(photo)) {
        el.textContent = "";
        const img = document.createElement("img");
        img.alt = ""; img.src = photo;
        el.appendChild(img);
      } else if (letter) el.textContent = letter;
      else el.innerHTML = '<svg aria-hidden="true"><use href="#i-user"/></svg>';
    });
    $("photoRemove").hidden = !photo;
    $("profileAvatarBig").setAttribute("aria-label", photo ? tr("Change profile photo") : tr("Choose a profile photo"));
    $("profileBtn").setAttribute("aria-label", name ? tr("Profile and settings: {name}", { name }) : tr("Profile and settings"));
  }
  /* ---------- Profile photo: shrunk to a small square and kept on this device ---------- */
  async function setProfilePhoto(file, silent) {
    if (!file || !/^image\//.test(file.type || "image/")) return;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      if (!side) throw new Error("empty");
      const c = document.createElement("canvas");
      c.width = c.height = 256;
      c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
      store.set("profilePhoto", c.toDataURL("image/jpeg", 0.85));
      if (store.get("profilePhoto", null) == null) throw new Error("storage");
      renderAvatars();
      if (!silent) toast(tr("Photo updated"));
    } catch (e) {
      if (!silent) toast(tr("Couldn't use that picture. Try a JPG or PNG photo."));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /* ---------- Back up and restore: one file you keep, for moving to another phone ---------- */
  const BACKUP_SKIP = ["acct", "acctBase", "acctLast", "acctFlow", "spaceNeo", "gpsTle", "simSettings", "simCar", "simHud"];   // the sign-in (never in a file), downloaded data ElaGo! fetches again, and the old Drive Sim
  function backupKeys() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("elago.") && !BACKUP_SKIP.includes(k.slice(6))) keys.push(k);
    }
    return keys;
  }
  function backupNow() {
    const data = {};
    try { backupKeys().forEach((k) => { data[k.slice(6)] = localStorage.getItem(k); }); } catch (e) { /* storage off */ }
    const file = { app: "ElaGo!", kind: "backup", version: 1, created: new Date().toISOString(), data };
    const blob = new Blob([JSON.stringify(file, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "ElaGo-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast(tr("Backup saved to your Downloads. Keep it somewhere safe — it holds your saved places."), 5000);
  }
  async function restoreFrom(file) {
    if (!file) return;
    let b;
    try { b = JSON.parse(await file.text()); } catch (e) { b = null; }
    if (!b || b.app !== "ElaGo!" || b.kind !== "backup" || !b.data || typeof b.data !== "object") {
      toast(tr("That file isn't an ElaGo! backup. Choose the file named ElaGo-backup-….json."), 5000);
      return;
    }
    const when = b.created ? new Date(b.created).toLocaleDateString(LOC) : "";
    if (!window.confirm(tr("Replace the saved places, trips and settings on this device with the backup from {date}?", { date: when }))) return;
    try {
      backupKeys().forEach((k) => localStorage.removeItem(k));
      Object.entries(b.data).forEach(([k, v]) => {
        if (typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(k)) localStorage.setItem("elago." + k, v);
      });
    } catch (e) {
      toast(tr("Couldn't restore: this device's storage is full or switched off."), 5000);
      return;
    }
    location.reload();
  }

  function renderProfile() {
    renderAvatars();
    const input = $("profileName");
    if (document.activeElement !== input) input.value = store.get("profileName", "") || "";
    const st = stats();
    $("statTrips").textContent = (st.trips || 0).toLocaleString(LOC);
    const home = getHome();
    $("statSaved").textContent = (savedList().length + (home ? 1 : 0)).toLocaleString(LOC);
    const metres = st.metres || 0;
    const v = useMiles() ? metres / 1609.344 : metres / 1000;
    $("statDist").textContent = v.toLocaleString(LOC, { maximumFractionDigits: v < 100 ? 1 : 0 });
    $("statDistUnit").textContent = useMiles() ? tr("mi travelled") : tr("km travelled");
    $("menuLangValue").textContent = I18N.lang.name;
    renderVoices();
  }

  // Only one panel open at a time; tapping the map closes it
  let openPanelId = null;
  const PANEL_BUTTONS = { layersPanel: "layersBtn", settingsPanel: "profileBtn", profileMenu: "profileBtn", creditsPanel: "profileBtn", accountPanel: "profileBtn", premiumPanel: "profileBtn" };
  function togglePanel(id) {
    if (openPanelId === id) { closePanels(); return; }
    closePanels();
    openPanelId = id;
    syncPanels();
    $(id).hidden = false;
    $(PANEL_BUTTONS[id]).setAttribute("aria-expanded", "true");
    if (id === "profileMenu") renderProfile();
    if (id === "settingsPanel") { renderVoices(); if (typeof premium !== "undefined") premium.refresh(); }
  }
  // Open Settings at one of its sections (Language, Voice)
  function openSettingsAt(sectionId) {
    if (openPanelId !== "settingsPanel") togglePanel("settingsPanel");
    const sec = $(sectionId);
    if (sec) {
      const panel = $("settingsPanel");
      panel.scrollTo({ top: Math.max(0, sec.offsetTop - 64), behavior: reduceMotion.matches ? "auto" : "smooth" });
    }
  }
  function closePanels() {
    if (!openPanelId) return false;
    $(openPanelId).hidden = true;
    $(PANEL_BUTTONS[openPanelId]).setAttribute("aria-expanded", "false");
    openPanelId = null;
    return true;
  }

  function wirePanels() {
    $("layersBtn").addEventListener("click", () => togglePanel("layersPanel"));
    $("profileBtn").addEventListener("click", () => togglePanel(openPanelId && PANEL_BUTTONS[openPanelId] === "profileBtn" ? openPanelId : "profileMenu"));
    ["menuPremium", "premiumBack"].forEach((id, i) => $(id).addEventListener("click", () => togglePanel(i ? "profileMenu" : "premiumPanel")));
    ["menuAccount", "accountBack"].forEach((id, i) => $(id).addEventListener("click", () => togglePanel(i ? "profileMenu" : "accountPanel")));
    $("settingsBack").addEventListener("click", () => togglePanel("profileMenu"));
    $("menuSettings").addEventListener("click", () => togglePanel("settingsPanel"));
    $("menuLanguage").addEventListener("click", () => openSettingsAt("langSection"));
    $("menuVoice").addEventListener("click", () => openSettingsAt("voiceSection"));
    $("menuSaved").addEventListener("click", () => { closePanels(); openSaved(); });
    $("menuTrips").addEventListener("click", () => { closePanels(); openTrips(); });
    ["menuCredits", "aboutCreditsBtn", "creditNote"].forEach((id) => $(id).addEventListener("click", () => { togglePanel("creditsPanel"); $("creditsPanel").scrollTop = 0; }));
    $("creditsBack").addEventListener("click", () => togglePanel("profileMenu"));
    $("menuInstall").addEventListener("click", async () => {
      if (!installPrompt) return;
      closePanels();
      installPrompt.prompt();
      try { await installPrompt.userChoice; } catch (e) { /* ignore */ }
      installPrompt = null;
      $("menuInstall").hidden = true;
    });
    $("profileName").addEventListener("input", (e) => { store.set("profileName", e.target.value.slice(0, 30)); renderAvatars(); });
    $("profileName").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
    $("profileAvatarBig").addEventListener("click", () => $("photoInput").click());
    $("photoInput").addEventListener("change", (e) => { setProfilePhoto(e.target.files[0]); e.target.value = ""; });
    $("photoRemove").addEventListener("click", () => { store.set("profilePhoto", null); renderAvatars(); });
    $("menuBackup").addEventListener("click", backupNow);
    $("menuRestore").addEventListener("click", () => $("restoreInput").click());
    $("restoreInput").addEventListener("change", (e) => { restoreFrom(e.target.files[0]); e.target.value = ""; });
    // Language: the app restarts in the new language
    const langSel = $("langSelect");
    I18N.LANGS.forEach((l) => langSel.append(new Option(l.name, l.code)));
    langSel.value = I18N.code;
    langSel.addEventListener("change", () => {
      if (nav.on) { langSel.value = I18N.code; toast(tr("Change the language after your trip.")); return; }
      I18N.set(langSel.value);
    });
    document.querySelectorAll("[data-maplabels]").forEach((b) => b.addEventListener("click", () => {
      store.set("mapLabels", b.dataset.maplabels);
      window.ElagoStyle.setLabelLanguage(b.dataset.maplabels === "mine" ? I18N.map : null);
      syncPanels();
      if (map) map.setStyle(window.ElagoStyle.build(theme), { diff: false });
    }));
    // Voice
    $("voiceSelect").addEventListener("change", (e) => {
      voice.uri = e.target.value;
      store.set("voice", voice.uri);
      renderVoices();
      testVoice();
    });
    document.querySelectorAll("[data-rate]").forEach((b) => b.addEventListener("click", () => {
      voice.rate = +b.dataset.rate;
      store.set("voiceRate", voice.rate);
      renderVoices();
      testVoice();
    }));
    $("voiceTest").addEventListener("click", testVoice);
    if ("speechSynthesis" in window && speechSynthesis.addEventListener) speechSynthesis.addEventListener("voiceschanged", renderVoices);
    document.querySelectorAll(".panel [data-close]").forEach((b) => b.addEventListener("click", closePanels));
    document.querySelectorAll(".type-card").forEach((b) =>
      b.addEventListener("click", () => setPref("type", b.dataset.type)));
    document.querySelectorAll("[data-pref]").forEach((c) =>
      c.addEventListener("change", () => setPref(c.dataset.pref, c.checked)));
    document.querySelectorAll("[data-navlook]").forEach((b) =>
      b.addEventListener("click", () => setNavLook(b.dataset.navlook)));
    document.querySelectorAll("[data-appearance]").forEach((b) =>
      b.addEventListener("click", () => setAppearance(b.dataset.appearance)));
    document.querySelectorAll("[data-roadalerts]").forEach((b) =>
      b.addEventListener("click", () => setRoadAlerts(b.dataset.roadalerts)));
    $("raClose").addEventListener("click", () => {
      if (al.pending && al.pending.a === al.shown) al.pending = null;
      hideRoadAlert();
    });
    document.querySelectorAll("[data-units]").forEach((b) =>
      b.addEventListener("click", () => setUnits(b.dataset.units)));
    $("liquidSwitch").addEventListener("change", (e) => setLiquid(e.target.checked));
    $("clearRecentBtn").addEventListener("click", () => { store.set("recent", []); toast(tr("Recent places cleared")); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePanels(); });
    if (darkQuery.addEventListener) darkQuery.addEventListener("change", followSystemTheme);
    else if (darkQuery.addListener) darkQuery.addListener(followSystemTheme);
  }

  /* ---------- Routes: Walk, Cycle and Drive (OSRM) ---------- */

  // Your position goes only to the directions service, and only when a route is asked for.
  const MODES = {
    foot: { label: tr("Walk"),  maxKm: 100 },   // further than this is not a walk
    bike: { label: tr("Cycle"), maxKm: 300 },
    moto: { label: tr("Motorbike"), maxKm: 1500 },        // the most the motorbike directions service answers
    car:  { label: tr("Drive"), maxKm: Infinity }
  };
  const MODE_KEYS = ["foot", "bike", "moto", "car"];
  const ROUTE_TIMEOUT_MS = 25000;     // a slow connection still gets its answer
  const route = {
    open: false,
    dest: null,          // the place you're going to
    fromPlace: false,    // opened from a place card (Back returns to it)
    from: null,          // [lon, lat] the routes start from
    mode: "foot",
    picked: false,       // you chose the mode yourself
    results: {},         // mode -> { state: "loading"|"ok"|"none"|"far"|"error", r, snapStart, snapEnd }
    seq: 0,
    aborts: [],
    fitted: null,        // which mode the camera last showed in full
    askedAt: 0
  };

  function fmtDuration(sec) {
    const min = Math.max(1, Math.round(sec / 60));
    if (min < 60) return tr("{n} min", { n: min });
    const h = Math.floor(min / 60), m = min % 60;
    if (h < 24) return m ? tr("{h} h {m} min", { h, m }) : tr("{h} h", { h });
    const d = Math.floor(h / 24), hh = h % 24;
    return hh ? tr("{d} d {h} h", { d, h: hh }) : tr("{d} d", { d });
  }
  function fmtArrival(sec) {
    const at = new Date(Date.now() + sec * 1000);
    const sameDay = at.toDateString() === new Date().toDateString();
    return sameDay
      ? at.toLocaleTimeString(LOC, { hour: "numeric", minute: "2-digit" })
      : at.toLocaleString(LOC, { weekday: "short", hour: "numeric", minute: "2-digit" });
  }

  function pickDefaultMode(straightM) {
    const last = store.get("mode", null);
    if (last && MODES[last] && straightM / 1000 <= MODES[last].maxKm) return last;
    return straightM < 2500 ? "foot" : "car";
  }

  function openRoute(pl, opts) {
    opts = opts || {};
    route.open = true;
    route.dest = pl;
    route.fromPlace = !!opts.fromPlace;
    route.picked = false;
    route.results = {};
    route.from = null;
    route.fitted = null;
    route.mode = opts.mode || pickDefaultMode(loc.fix ? distanceM([loc.fix.lon, loc.fix.lat], [pl.lon, pl.lat]) : 0);
    if (opts.mode) route.picked = true;

    // Android's back button closes the route instead of leaving the app
    try {
      if (opts.replaceHistory) history.replaceState({ elagoRoute: true }, "");
      else history.pushState({ elagoRoute: true }, "");
    } catch (e) { /* ignore */ }

    if (!route.fromPlace) showDestMarker(pl);
    showArea();                                            // the outline makes room for the route
    stopFollowing();
    closePanels();
    $("routeName").textContent = pl.city && pl.city !== pl.name ? pl.name + " · " + pl.city : pl.name;
    $("routeCard").hidden = false;
    $("bottom").classList.add("has-route");
    document.body.classList.add("route-open");
    renderRoute();
    applyMapPrefs();
    requestAnimationFrame(updateLayout);
    requestRoutes();
  }

  function closeRoute(fromBackButton) {
    if (!route.open) return;
    route.open = false;
    showArea();
    route.seq++;
    route.aborts.forEach((a) => a.abort());
    route.aborts = [];
    $("routeCard").hidden = true;
    $("bottom").classList.remove("has-route");
    document.body.classList.remove("route-open");
    drawRoutes();
    applyMapPrefs();
    if (!fromBackButton && history.state && history.state.elagoRoute) history.back();
    if (!route.fromPlace) { if (placeMarker && !place) placeMarker.remove(); }
    requestAnimationFrame(updateLayout);
  }

  function requestRoutes() {
    const dest = route.dest;
    route.aborts.forEach((a) => a.abort());
    route.aborts = [];
    const seq = ++route.seq;

    if (!navigator.onLine) { route.results = {}; route.status = "offline"; renderRoute(); return; }
    if (!loc.on) { route.results = {}; route.status = "needloc"; renderRoute(); return; }
    if (!loc.fix) { route.results = {}; route.status = "finding"; renderRoute(); return; }

    // Rounded to about 1 metre: precise enough to route, nothing more
    const from = [+loc.fix.lon.toFixed(5), +loc.fix.lat.toFixed(5)];
    const to = [+dest.lon.toFixed(5), +dest.lat.toFixed(5)];
    route.from = from;
    route.askedAt = Date.now();
    const straight = distanceM(from, to);
    if (straight < 25) { route.results = {}; route.status = "here"; renderRoute(); drawRoutes(); return; }

    route.status = null;
    const keep = route.results;
    route.results = {};
    MODE_KEYS.forEach((m) => {
      if (straight / 1000 > MODES[m].maxKm) { route.results[m] = { state: "far" }; return; }
      // While refreshing, keep showing the old answer until the new one arrives
      route.results[m] = keep[m] && keep[m].state === "ok" ? Object.assign({}, keep[m], { refreshing: true }) : { state: "loading" };
    });
    if (!route.picked && route.results[route.mode].state === "far") route.mode = "car";
    // The way you're travelling first, the others a second apart: these are free services, and many
    // questions at once get refused
    MODE_KEYS.filter((m) => route.results[m].state !== "far").sort((a, b) => (b === route.mode) - (a === route.mode))
      .forEach((m, i) => { if (!i) fetchRoute(m, from, to, seq, straight); else setTimeout(() => { if (seq === route.seq && route.open) fetchRoute(m, from, to, seq, straight); }, i * 1000); });
    renderRoute();
  }

  /* Directions services, best first; the next one is a backup. OSRM and Valhalla at FOSSGIS, and OSRM's own
     server (run by others, cars only). One that failed goes to the back of the queue for five minutes. */
  const VALHALLA_AS = { foot: "pedestrian", bike: "bicycle", car: "auto", moto: "motorcycle" };
  const failedAt = {};
  function routeServices(mode) {
    const osrm = (base) => base && { id: base, kind: "osrm", base }, valhalla = { id: CFG.routing.moto + mode, kind: "valhalla" };
    const list = mode === "moto" ? [valhalla, osrm(CFG.routing.car), osrm(CFG.routing.carBackup)]
      : [osrm(CFG.routing[mode]), mode === "car" && osrm(CFG.routing.carBackup), valhalla];
    const down = (s) => (Date.now() - (failedAt[s.id] || 0) < 300000 ? 1 : 0);
    return list.filter(Boolean).sort((a, b) => down(a) - down(b));
  }
  async function askService(s, mode, pts, o, signal) {
    const usable = (d) => d && (d.code === "NoRoute" || d.code === "NoSegment" || (d.code === "Ok" && d.routes && d.routes[0]));
    let data;
    if (s.kind === "valhalla") {
      const vo = { costing: VALHALLA_AS[mode], alternates: o.alternates ? 2 : 0 };
      data = await valhallaRoute(pts, Object.assign({ heading: o.heading }, vo), signal);
      if (o.heading != null && data.code !== "Ok") data = await valhallaRoute(pts, vo, signal);
      if (data.code === "TooFar" && mode === "moto") return data;
    } else {
      const url = s.base + "/route/v1/driving/" + pts.map((p) => p.join(",")).join(";") + "?" + o.query;
      const get = async (u) => { const res = await fetch(u, { signal }); return res.json().catch(() => null); };
      const facing = o.heading != null ? "&bearings=" + Math.round(o.heading) + ",60" + ";".repeat(pts.length - 1) : "";
      data = await get(url + facing);
      // No road matches the direction you're facing (e.g. in a car park): ask again without it
      if (facing && (!data || data.code !== "Ok")) data = await get(url);
    }
    if (!usable(data)) throw new Error("no answer");
    return data;
  }
  // The first good answer. A service that fails, or takes longer than "patience", brings in the next one.
  function askRoute(mode, pts, o, signal) {
    const list = routeServices(mode);
    return new Promise((ok, no) => {
      let at = 0, open = 0, timer = 0, over = false;
      const asked = [];
      const stop = () => { over = true; clearTimeout(timer); asked.forEach((a) => a.ctrl.abort()); signal.removeEventListener("abort", quit); };
      const quit = () => { if (over) return; stop(); no(new DOMException("stopped", "AbortError")); };
      const next = () => {
        clearTimeout(timer);
        if (over || at >= list.length) return;
        const s = list[at++], ctrl = new AbortController();
        asked.push({ s, ctrl }); open++;
        if (at < list.length) timer = setTimeout(next, o.patience);
        askService(s, mode, pts, o, ctrl.signal).then((data) => {
          if (over) return;
          delete failedAt[s.id];
          asked.forEach((a) => { if (a.s !== s && asked.indexOf(a) < asked.findIndex((b) => b.s === s)) failedAt[a.s.id] = Date.now(); });   // too slow
          stop();
          ok({ data, kind: s.kind, main: s.kind === "osrm" && s.base === CFG.routing[mode] });
        }, (err) => {
          if (over) return;
          failedAt[s.id] = Date.now(); open--;
          if (at < list.length) next(); else if (!open) { stop(); no(err); }
        });
      };
      if (signal.aborted) { quit(); return; }
      signal.addEventListener("abort", quit);
      next();
    });
  }

  // Motorbike routes come from Valhalla (FOSSGIS), which can answer in the same shape as OSRM.
  // It sends real alternative routes, so no detours are needed.
  async function valhallaRoute(points, opts, signal) {
    const body = {
      locations: points.map((p, i) => Object.assign({ lon: p[0], lat: p[1] },
        i === 0 && opts.heading != null ? { heading: Math.round(opts.heading), heading_tolerance: 60 } : {})),
      costing: opts.costing || "motorcycle", format: "osrm", shape_format: "geojson",
      alternates: opts.alternates || 0, units: "kilometers"
    };
    if (opts.noTolls) body.costing_options = { [body.costing]: { use_tolls: 0 } };
    const res = await fetch(CFG.routing.moto + "/route?json=" + encodeURIComponent(JSON.stringify(body)), { signal });
    let data = null;
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (data && data.error_code) {
      // 442/443: no way through · 170/171: no road near a point · 154–157: longer than this server allows
      if ([442, 443, 170, 171].includes(data.error_code)) return { code: "NoRoute" };
      if ([154, 155, 156, 157].includes(data.error_code)) return { code: "TooFar" };
      throw new Error("Valhalla " + data.error_code);
    }
    if (!res.ok || !data) throw new Error("HTTP " + res.status);
    return data;
  }

  // On long trips the directions service sends only a rough outline of the route (a few corner
  // points joined by straight lines) and no road-by-road times. Each turn-by-turn step still has
  // its detailed shape and its time, so the line is rebuilt from the steps and each step's time is
  // shared out along it by length. The line then follows the real roads at every zoom, and live
  // traffic colours and your own traffic work on long trips just as on short ones.
  function detailFromSteps(r) {
    const pts = [], legDurs = [];
    for (const leg of r.legs || []) {
      const durs = [];
      for (const st of leg.steps || []) {
        const c = st.geometry && st.geometry.coordinates;
        if (!c) return r;                                 // a step without a shape: keep the outline
        let stepLen = 0;
        for (let i = 1; i < c.length; i++) stepLen += distanceM(c[i - 1], c[i]);
        for (const p of c) {
          const q = pts[pts.length - 1];
          if (q && q[0] === p[0] && q[1] === p[1]) continue;
          if (q) durs.push(stepLen ? (st.duration || 0) * distanceM(q, p) / stepLen : 0);
          pts.push(p);
        }
      }
      legDurs.push(durs);
    }
    if (pts.length < 2 || pts.length <= ((r.geometry && r.geometry.coordinates) || []).length) return r;
    r.geometry = { type: "LineString", coordinates: pts };
    r.legs.forEach((leg, i) => { leg.annotation = Object.assign({}, leg.annotation, { duration: legDurs[i] }); });
    return r;
  }

  async function fetchRoute(mode, from, to, seq, straight) {
    const ctrl = new AbortController();
    route.aborts.push(ctrl);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, straight > 300000 ? 40000 : ROUTE_TIMEOUT_MS);   // long trips are big answers
    const overview = straight > 300000 ? "simplified" : "full";
    const query = "overview=" + overview + "&geometries=geojson&steps=true&alternatives=" + (straight > 1000000 ? "false" : "3") +
      (overview === "full" ? "&annotations=duration" : "");
    let result;
    try {
      const { data, kind, main } = await askRoute(mode, [from, to], { query, alternates: true, patience: straight > 300000 ? 12000 : 3500 }, ctrl.signal);
      const whole = kind === "valhalla" || overview === "full";
      if (data.code === "TooFar") result = { state: "far" };
      else if (data.code === "NoRoute" || data.code === "NoSegment") result = { state: "none" };
      else {
        const routes = data.routes.slice(0, 3);
        if (!whole) routes.forEach(detailFromSteps);
        if (mode === "car") routes.forEach(withMyTraffic);
        const wp = data.waypoints || [];
        // Start on the quickest option (Valhalla doesn't always list it first)
        const fastest = routes.reduce((b, r, i) => (routeSecs(r) < routeSecs(routes[b]) ? i : b), 0);
        result = { state: "ok", routes, alt: fastest, r: routes[fastest], full: whole, detours: !main,     // other ways to go are asked from the main service only
                   snapStart: wp[0] ? wp[0].distance : 0, snapEnd: wp[1] ? wp[1].distance : 0 };
      }
    } catch (err) {
      if (err.name === "AbortError" && !timedOut) return; // replaced by a newer request
      result = { state: "error", offline: !navigator.onLine };
    } finally {
      clearTimeout(timer);
    }
    if (seq !== route.seq || !route.open) return;
    route.results[mode] = result;
    if (result.state !== "error") { if (mode === route.mode) route.retries = 0; }
    else if (!result.offline && mode === route.mode && (route.retries = (route.retries || 0) + 1) <= 3) {
      setTimeout(() => { if (seq === route.seq && route.open && route.results[route.mode].state === "error") requestRoutes(); }, 8000);   // try again by itself
    }

    // First answers: if the mode we guessed has no route, show one that works
    const allDone = MODE_KEYS.every((m) => !["loading"].includes(route.results[m].state));
    if (allDone && !route.picked && route.results[route.mode].state !== "ok") {
      const ok = MODE_KEYS.find((m) => route.results[m].state === "ok");
      if (ok) route.mode = ok;
    }
    renderRoute();
    drawRoutes();
    if (route.results[route.mode].state === "ok" && route.fitted !== route.mode) fitRoute();
    if (mode === route.mode) findDetours(mode);
  }

  /* ---------- Other ways to go ----------
     The free directions servers don't offer alternative routes, so we ask for the
     route again through a point to the left and to the right of the direct line.
     Every option is a real route from the directions service. Ones that mostly
     repeat another route, double back on themselves, or are much slower are dropped. */
  function mergeLegs(r) {
    if (!r.legs || r.legs.length < 2) return r;
    const steps = [], durs = [], names = [];
    r.legs.forEach((leg, i) => {
      let s = leg.steps || [];
      if (i > 0) s = s.slice(1);                       // no "depart" at the middle point
      if (i < r.legs.length - 1) s = s.slice(0, -1);   // no "you've arrived" at the middle point
      steps.push(...s);
      if (leg.annotation && leg.annotation.duration) durs.push(...leg.annotation.duration);
      (leg.summary || "").split(", ").forEach((n) => { if (n && !names.includes(n)) names.push(n); });
    });
    return Object.assign({}, r, { legs: [{ steps, summary: names.slice(0, 2).join(", "),
      annotation: durs.length ? { duration: durs } : undefined, distance: r.distance, duration: r.duration }] });
  }
  function doublesBack(r) {
    const c = r.geometry.coordinates, seen = new Map();
    let along = 0;
    for (let i = 0; i < c.length; i++) {
      if (i) along += distanceM(c[i - 1], c[i]);
      const k = cellOf(c[i]);
      if (seen.has(k) && along - seen.get(k) > 250) return true;
      if (!seen.has(k)) seen.set(k, along);
    }
    return false;
  }
  function sharedPart(a, b) {
    // How much of route a runs along route b (0 to 1)
    const ca = a.geometry.coordinates, cb = b.geometry.coordinates;
    const sa = Math.max(1, Math.floor(ca.length / 60)), sb = Math.max(1, Math.floor(cb.length / 200));
    let hit = 0, n = 0;
    for (let i = 0; i < ca.length; i += sa) {
      n++;
      for (let j = 0; j < cb.length; j += sb) { if (distanceM(ca[i], cb[j]) < 40) { hit++; break; } }
    }
    return n ? hit / n : 1;
  }
  async function findDetours(mode) {
    const res = route.results[mode];
    if (mode === "moto" || !res || res.state !== "ok" || res.detours || res.routes.length > 1 || !route.from) return;
    res.detours = true;
    const from = route.from, to = [+route.dest.lon.toFixed(5), +route.dest.lat.toFixed(5)];
    const straight = distanceM(from, to);
    if (straight < 1200 || straight > 1000000) return;    // too long for the free directions service to try detours
    const seq = route.seq;
    // A point off to each side of the halfway mark
    const midLat = (from[1] + to[1]) / 2;
    const kx = 111320 * Math.cos(midLat * Math.PI / 180), ky = 110540;
    const dx = (to[0] - from[0]) * kx, dy = (to[1] - from[1]) * ky;
    const len = Math.hypot(dx, dy) || 1;
    // Travel direction: the route must pass the middle point heading this way (no U-turns there)
    const heading = Math.round((Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360);
    const best = res.routes[0];
    const good = (r) => r && r.duration <= best.duration * 1.45 && !doublesBack(r) &&
      !res.routes.some((o) => sharedPart(r, o) > 0.8);
    const ask = async (via) => {
      const ctrl = new AbortController();
      route.aborts.push(ctrl);
      const timer = setTimeout(() => ctrl.abort(), ROUTE_TIMEOUT_MS);
      try {
        const url = CFG.routing[mode] + "/route/v1/driving/" + [from, via, to].map((p) => p.join(",")).join(";") +
          "?overview=" + (res.full ? "full" : "simplified") + "&geometries=geojson&steps=true" +
          "&bearings=;" + heading + ",70;&radiuses=;2000;" + (res.full ? "&annotations=duration" : "");
        const r0 = await fetch(url, { signal: ctrl.signal });
        const data = await r0.json();
        if (data.code !== "Ok" || !data.routes || !data.routes[0]) return null;
        return mergeLegs(res.full ? data.routes[0] : detailFromSteps(data.routes[0]));
      } catch (e) { return null; } finally { clearTimeout(timer); }
    };
    // Each side: try a near, a far and a middle detour until one is a sensible way to go
    let added = 0;
    const trySide = async (side) => {
      for (const f of [0.12, 0.3, 0.2]) {
        const o = Math.min(straight * f, 15000);
        const via = [+(((from[0] + to[0]) / 2) + (-dy / len) * o * side / kx).toFixed(5),
                     +(midLat + (dx / len) * o * side / ky).toFixed(5)];
        const r = await ask(via);
        if (seq !== route.seq || !route.open || route.results[mode] !== res) return;
        if (good(r)) {
          if (mode === "car") withMyTraffic(r);
          res.routes.push(r);
          added++;
          renderRoute();
          drawRoutes();
          return;
        }
      }
    };
    await Promise.all([trySide(1), trySide(-1)]);
    if (!added) return;
  }

  function selectMode(m, byTap) {
    if (!MODES[m] || route.mode === m) return;
    route.mode = m;
    if (byTap) { route.picked = true; store.set("mode", m); }
    findDetours(m);
    applyMapPrefs();   // Cycle shows the bike lanes
    renderRoute();
    drawRoutes();
    if (route.results[m] && route.results[m].state === "ok") fitRoute();
  }

  // Pick one of the route options (from the card, a time bubble, or a grey line)
  function selectAlt(i) {
    const res = route.results[route.mode];
    if (!res || res.state !== "ok" || !res.routes[i] || res.alt === i) return;
    res.alt = i;
    res.r = res.routes[i];
    renderRoute();
    drawRoutes();
  }
  // How long a route takes: with your own recorded traffic when we have it
  const routeSecs = (r) => (r.liveSecs != null ? r.liveSecs : r.mySecs != null ? r.mySecs : r.duration);

  // How a route compares with the quickest: Fastest, Similar ETA (within 2 min or 7%), or Slower
  function routeRank(res, i) {
    const all = res.routes.map(routeSecs);
    const best = Math.min(...all);
    const fastest = all.indexOf(best);
    const extra = all[i] - best;
    if (i === fastest) return { cls: "fastest", text: tr("Fastest"), extra: 0 };
    if (extra <= Math.max(120, best * 0.07)) return { cls: "similar", text: tr("Similar ETA"), extra };
    return { cls: "slower", text: tr("Slower · +{time}", { time: fmtDuration(extra) }), extra };
  }

  function renderAlts() {
    const box = $("routeAlts");
    const res = route.results[route.mode];
    box.innerHTML = "";
    const show = !route.status && res && res.state === "ok" && res.routes.length > 1;
    box.hidden = !show;
    if (!show) return;
    res.routes.forEach((r, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "alt"; b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(i === res.alt));
      const secs = routeSecs(r);
      const rank = routeRank(res, i);
      const via = r.legs && r.legs[0] && r.legs[0].summary;
      b.innerHTML = "<strong></strong><small><span class='alt-tag'></span> · </small>";
      b.querySelector("strong").textContent = fmtDuration(secs);
      const tg = b.querySelector(".alt-tag");
      tg.textContent = rank.text;
      tg.classList.add(rank.cls);
      b.querySelector("small").append(fmtDistance(r.distance) + (via ? " · " + via : ""));
      b.setAttribute("aria-label", tr("Route {n}", { n: i + 1 }) + ": " + fmtDuration(secs) + ", " + fmtDistance(r.distance) +
        (via ? ", " + tr("via {road}", { road: via }) : "") + ", " + rank.text);
      b.onclick = () => selectAlt(i);
      box.appendChild(b);
    });
  }

  function renderRoute() {
    if (!route.dest) return;
    renderAlts();
    $("routeFrom").textContent = tr("From your location to");
    MODE_KEYS.forEach((m) => {
      const b = document.querySelector('.mode[data-mode="' + m + '"]');
      const res = route.results[m];
      const sel = m === route.mode;
      b.setAttribute("aria-checked", String(sel));
      b.classList.toggle("is-loading", !!res && res.state === "loading");
      b.classList.toggle("is-off", !res || res.state !== "ok");
      const t = b.querySelector(".mode-time"), d = b.querySelector(".mode-dist"), e = b.querySelector(".mode-eta");
      let label = MODES[m].label;
      if (!res || route.status) { t.textContent = "–"; d.textContent = ""; e.textContent = ""; }
      else if (res.state === "loading") { t.textContent = "···"; d.textContent = ""; e.textContent = ""; label += tr(": finding a route"); }
      else if (res.state === "ok") {
        const secs = routeSecs(res.r);
        t.textContent = secs > 36000 ? fmtDuration(Math.round(secs / 3600) * 3600) : fmtDuration(secs);   // whole hours on long trips: it has to fit
        d.textContent = fmtDistance(res.r.distance);
        e.textContent = tr("arrive {time}", { time: fmtArrival(routeSecs(res.r)) });
        label += ", " + t.textContent + ", " + d.textContent + ", " + e.textContent;
      }
      else if (res.state === "far") { t.textContent = tr("Too far"); d.textContent = ""; e.textContent = ""; label += tr(": too far"); }
      else if (res.state === "none") { t.textContent = tr("No route"); d.textContent = ""; e.textContent = ""; label += tr(": no route found"); }
      else { t.textContent = tr("No answer"); d.textContent = ""; e.textContent = tr("tap to retry"); label += tr(": the service didn't answer"); }
      b.setAttribute("aria-label", label);
    });

    // Status: problems, always with what to do next
    const st = $("routeStatus");
    st.innerHTML = "";
    const add = (tag, text, cls) => { const n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; st.appendChild(n); return n; };
    const button = (text, run, cls) => { const b = add("button", text, cls || "btn-small"); b.type = "button"; b.onclick = run; return b; };
    const sel = route.results[route.mode];
    let problem = route.status;
    if (!problem && sel && sel.state !== "ok" && sel.state !== "loading") problem = sel.state;

    if (problem === "needloc") {
      add("strong", tr("Turn on location for directions"));
      add("p", tr("Routes start from where you are. Your position is only sent to the directions service."));
      button(tr("Turn on"), () => startLocation(true), "btn-blue btn-small");
    } else if (problem === "finding") {
      add("strong", tr("Finding you…"));
      add("p", tr("Directions appear as soon as your position is known."));
    } else if (problem === "offline") {
      add("strong", tr("You're offline"));
      add("p", tr("Directions need the internet. Turn on mobile data or Wi-Fi, then try again."));
      button(tr("Try again"), requestRoutes);
    } else if (problem === "here") {
      add("strong", tr("You're here!"));
      add("p", tr("{place} is right where you are.", { place: route.dest.name }));
    } else if (problem === "far") {
      add("strong", route.mode === "foot" ? tr("Too far to walk") : route.mode === "bike" ? tr("Too far to cycle") : tr("Too far for this directions service"));
      add("p", tr("Pick Drive instead, or choose a place nearer to you."));
    } else if (problem === "none" && route.dest.country && route.from && distanceM(route.from, [route.dest.lon, route.dest.lat]) > 100000) {
      add("strong", tr("No road to {place} from here", { place: route.dest.name }));
      add("p", tr("It's {distance} away in a straight line. You need a flight or a ferry to get there.",
        { distance: fmtDistance(distanceM(route.from, [route.dest.lon, route.dest.lat])) }));
    } else if (problem === "none") {
      add("strong", { foot: tr("No walking route found"), bike: tr("No cycling route found"),
                      moto: tr("No motorbike route found"), car: tr("No driving route found") }[route.mode]);
      add("p", route.mode === "car" || route.mode === "moto"
        ? tr("No road reaches this place from where you are (it may be across water or on a footpath). Try Walk, or pick a spot nearby.")
        : tr("The map has no path there for this way of travelling. Try another one, or pick a spot nearby."));
    } else if (problem === "error") {
      add("strong", sel && sel.offline ? tr("You're offline") : tr("Directions aren't answering"));
      add("p", sel && sel.offline
        ? tr("Directions need the internet. Turn on mobile data or Wi-Fi, then try again.")
        : tr("ElaGo! asked its main and backup directions services, and none answered. Your connection may be weak. It tries again by itself."));
      button(tr("Try again"), requestRoutes);
    }
    st.hidden = !problem;

    // Summary line and the Go! button
    const ok = sel && sel.state === "ok" && !route.status;
    $("routeGo").disabled = !ok;
    const via = $("routeVia"), note = $("routeNote");
    via.textContent = ""; note.textContent = "";
    if (ok) {
      const summary = sel.r.legs && sel.r.legs[0] && sel.r.legs[0].summary;
      via.textContent = summary ? tr("Via {road}", { road: summary }) : tr("Best route");
      const notes = [];
      const byRoad = route.mode === "car" || route.mode === "moto";
      const abroad = route.dest.country && countries().find((c) => c.code === route.dest.country);
      if (abroad && route.from && !(route.from[0] > abroad.box[0] && route.from[0] < abroad.box[2] && route.from[1] > abroad.box[1] && route.from[1] < abroad.box[3])) {
        notes.push(tr("Crosses a border: check your passport, visa and vehicle papers"));
      }
      if (sel.snapStart > 60) notes.push(byRoad ? tr("Starts {distance} from you, at the nearest road", { distance: fmtDistance(sel.snapStart) })
                                                : tr("Starts {distance} from you, at the nearest path", { distance: fmtDistance(sel.snapStart) }));
      if (sel.snapEnd > 60) notes.push(tr("Ends {distance} from the place", { distance: fmtDistance(sel.snapEnd) }));
      const r = sel.r;
      if (byRoad && r.liveSecs != null) {
        const extra = Math.round(r.live.extra / 60);
        notes.push(extra >= 1 ? tr("Includes live traffic (+{n} min)", { n: extra }) : tr("Live traffic: no delays"));
      } else if (route.mode === "moto") notes.push(tr("Motorbike times assume normal speeds"));
      else if (route.mode === "car") {
        if (r.myKm >= 0.1) {
          const diff = Math.round((r.mySecs - r.duration) / 60);
          const on = fmtDistance(r.myKm * 1000);
          notes.push(diff > 0 ? tr("Includes your traffic on {distance} (+{n} min)", { distance: on, n: diff })
            : diff < 0 ? tr("Includes your traffic on {distance} ({n} min)", { distance: on, n: diff })
            : tr("Includes your traffic on {distance}", { distance: on }));
        } else notes.push(tr("No live traffic: times assume normal speeds"));
      }
      note.textContent = notes.join(" · ");
    } else if (sel && sel.state === "loading" && !route.status) {
      via.textContent = tr("Finding routes…");
    }
    $("routeCard").querySelector(".route-actions").hidden = !!problem;
    requestAnimationFrame(updateLayout);
  }

  // The route lines on the map: the chosen one in pink, the others in grey (tap to switch)
  // A white circle marks where the line starts and where it ends
  const routeEnd = (mode, p) => ({ type: "Feature", properties: { mode, sel: true, end: true }, geometry: { type: "Point", coordinates: p } });
  function routeFC() {
    const features = [];
    if (nav.on && nav.coords.length) {
      // Only the road still ahead is drawn; the part you've driven disappears
      let todo;
      if (nav.alongMode && nav.dispAlong != null) {
        const a = Math.max(0, Math.min(nav.total, nav.dispAlong - 2)); // tucked just under the arrow
        let i = 0;
        while (i + 1 < nav.cum.length && nav.cum[i + 1] <= a) i++;
        todo = [pointAt(a)].concat(nav.coords.slice(i + 1));
      } else todo = (nav.snap ? [nav.snap] : []).concat(nav.coords.slice(nav.idx + 1));
      if (nav.arrived) return { type: "FeatureCollection", features: [] };
      if (todo.length > 1) features.push({ type: "Feature", properties: { mode: nav.mode, sel: true }, geometry: { type: "LineString", coordinates: todo } });
      if (nav.start) features.push(routeEnd(nav.mode, nav.start));      // stays where you set off, also after a new route
      features.push(routeEnd(nav.mode, nav.coords[nav.coords.length - 1]));
      return { type: "FeatureCollection", features };
    }
    if (route.open && !route.status) {
      // The other ways to go for the chosen travel mode are drawn in grey (tap to switch)
      const res = route.results[route.mode];
      if (res && res.state === "ok") {
        res.routes.forEach((r, i) => {
          features.push({ type: "Feature", properties: { mode: route.mode, alt: i, sel: i === res.alt },
                          geometry: r.geometry });
        });
        const line = res.routes[res.alt] && res.routes[res.alt].geometry.coordinates;
        if (line && line.length > 1) features.push(routeEnd(route.mode, line[0]), routeEnd(route.mode, line[line.length - 1]));
      }
    }
    // The chosen route last, so it's drawn on top
    features.sort((a, b) => (a.properties.sel ? 1 : 0) - (b.properties.sel ? 1 : 0));
    return { type: "FeatureCollection", features };
  }
  /* The way you've come while navigating: a grey line, as thick as the blue one, that ends under the arrow.
     Only on the route: nothing is drawn where you are off it.
     base = finished pieces, each its own line (an older route, or before leaving the road);
     from..along = the piece of the route driven now.
     The whole line is redrawn with the blue one; two short pieces in between are already
     in place ahead of the arrow and only change colour under it, which never waits for a busy map. */
  const TRAIL = { light: { line: "#A3ADBA", casing: "#6E7A8A" }, dark: { line: "#7D8A9B", casing: "#4A586B" } };
  const trailLook = () => TRAIL[theme] || TRAIL.light;
  const trail = { base: [], from: null, along: 0, tipT: 0, segs: [null, null], cur: 0 };
  function resetTrail() { trail.base = []; trail.from = null; trail.along = 0; trail.segs = [null, null]; }
  function routePiece(a, b) {
    const cum = nav.cum, out = [pointAt(a)];
    let lo = 0, hi = cum.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] <= a) lo = mid + 1; else hi = mid; }
    for (; lo < cum.length && cum[lo] < b; lo++) out.push(nav.coords[lo]);
    out.push(pointAt(b));
    return out;
  }
  // Leaving this route (a new one, or off the road): keep what was driven of it
  function keepTrail() {
    if (trail.from != null && trail.along - trail.from > 1) trail.base.push(routePiece(trail.from, trail.along));
    trail.from = null;
  }
  function stepTrail() {
    if (!nav.alongMode) { keepTrail(); return; }
    // Setting off: from the white circle. Joining the route further on: from where you joined it
    if (trail.from == null) trail.from = !trail.base.length && nav.dispAlong < 40 ? 0 : nav.dispAlong;
    trail.from = Math.min(trail.from, nav.dispAlong);
    trail.along = nav.dispAlong;
  }
  const trailLine = (c) => ({ type: "FeatureCollection", features: nav.on && c.length > 1
    ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c } }] : [] });
  function drawTrail() {
    const src = map && map.getSource("route-trail");
    if (!src) return;
    const lines = trail.from != null ? trail.base.concat([routePiece(trail.from, trail.along)]) : trail.base;
    src.setData({ type: "FeatureCollection", features: nav.on && lines.length
      ? [{ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: lines } }] : [] });
    drawTrailTip(true);
  }
  const SEG_M = 600, SEG_LEAD = 250;     // a piece is this long; the next one is put in place this far ahead
  function placeSeg(n, a) {
    const s = { v: nav.version, a, b: Math.min(nav.total, a + SEG_M), p: -1 };
    trail.segs[n] = s;
    map.getSource("route-trail-" + n).setData(trailLine(s.b > s.a ? routePiece(s.a, s.b) : []));
  }
  function drawTrailTip(force) {
    if (!map || !map.getSource("route-trail-0")) return;
    const along = nav.on && trail.from != null;
    if (along) {
      const at = trail.along, s = trail.segs[trail.cur], o = 1 - trail.cur, next = trail.segs[o];
      if (!s || s.v !== nav.version || at < s.a || at > s.b) placeSeg(trail.cur, Math.max(trail.from, at - 30));
      else if (s.b < nav.total && at > s.b - SEG_LEAD) {
        if (!next || next.v !== nav.version || next.b <= s.b) placeSeg(o, s.b - 60);
        else if (at > s.b - 20) trail.cur = o;
      }
    }
    trail.segs.forEach((s, n) => {
      const id = "route-trail-" + n;
      if (!map.getLayer(id + "-line")) return;
      const p = along && s && s.v === nav.version && s.b > s.a ? Math.max(0, Math.min(1, (trail.along - s.a) / (s.b - s.a))) : 0;
      if (s && !force && Math.abs(p - s.p) * SEG_M < 0.3) return;
      if (s) s.p = p;
      const look = trailLook(), grey = (c) => ["step", ["line-progress"], c, p, "rgba(0,0,0,0)"];
      map.setPaintProperty(id + "-case", "line-gradient", grey(look.casing));
      map.setPaintProperty(id + "-line", "line-gradient", grey(look.line));
    });
  }
  function drawRoutes() {
    const src = map && map.getSource("route");
    if (src) src.setData(routeFC());
    drawTrail();
    syncTrafficFeed();
    drawRouteTraffic();
    refreshRouteTraffic(false);
    drawBubbles();
  }

  // Time bubbles: placed where each route is furthest from the others, so they don't overlap
  let bubbles = [];
  function drawBubbles() {
    bubbles.forEach((m) => m.remove());
    bubbles = [];
    if (!map || nav.on || !route.open || route.status || typeof maplibregl === "undefined") return;
    const res = route.results[route.mode];
    if (!res || res.state !== "ok") return;
    const sample = (r) => {
      const c = r.geometry.coordinates;
      const step = Math.max(1, Math.floor(c.length / 80));
      const out = [];
      for (let i = 0; i < c.length; i += step) out.push(c[i]);
      return out;
    };
    const samples = res.routes.map(sample);
    const best = Math.min(...res.routes.map(routeSecs));
    const placed = [];
    res.routes.forEach((r, i) => {
      const mine = samples[i];
      let spot = mine[Math.floor(mine.length / 2)], far = -1;
      if (res.routes.length > 1) {
        // Skip the very start and end, which all routes share. Prefer spots away from the
        // other routes, and away from bubbles already placed, so they never cover each other.
        for (let k = Math.floor(mine.length * 0.15); k < mine.length * 0.85; k++) {
          let near = Infinity;
          samples.forEach((o, j) => { if (j !== i) o.forEach((p) => { const d = distanceM(mine[k], p); if (d < near) near = d; }); });
          let gap = Infinity;
          placed.forEach((p) => { const d = distanceM(mine[k], p); if (d < gap) gap = d; });
          const score = near + (placed.length ? Math.min(gap, 20000) * 0.5 : 0);
          if (score > far) { far = score; spot = mine[k]; }
        }
      }
      placed.push(spot);
      // The map moves the outer element; the inner one carries the look and the pop-in
      const el = document.createElement("button");
      el.type = "button";
      el.className = "route-bubble-pin";
      const inner = document.createElement("span");
      inner.className = "route-bubble" + (i === res.alt ? " sel" : "");
      el.appendChild(inner);
      const secs = routeSecs(r);
      inner.textContent = fmtDuration(secs);
      const rank = res.routes.length > 1 ? routeRank(res, i) : null;
      if (rank) {
        const s = document.createElement("small");
        s.className = rank.cls;
        s.textContent = rank.cls === "slower" ? "+" + fmtDuration(rank.extra) : rank.text;
        inner.appendChild(s);
      }
      el.setAttribute("aria-label", tr("Route {n}", { n: i + 1 }) + ", " + fmtDuration(secs) + (rank ? ", " + rank.text : "") +
        ", " + (i === res.alt ? tr("chosen") : tr("tap to choose")));
      el.addEventListener("click", (e) => { e.stopPropagation(); selectAlt(i); });
      const mk = new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -8] }).setLngLat(spot).addTo(map);
      bubbles.push(mk);
    });
  }
  function addRouteLayers() {
    addTrafficLayer();
    if (!map.getSource("route")) map.addSource("route", { type: "geojson", maxzoom: LINE_ZOOM, data: routeFC(), lineMetrics: false });
    if (map.getLayer("route-line")) return;
    const before = map.getLayer("road-shield") ? "road-shield" : undefined;
    const W = (a, b, c) => ["interpolate", ["linear"], ["zoom"], 5, a, 13, b, 18, c];
    map.addLayer({ id: "route-alt", type: "line", source: "route", filter: ["!", ["get", "sel"]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#8593A6", "line-opacity": 0.75, "line-width": W(3, 5, 9) } }, before);
    map.addLayer({ id: "route-case", type: "line", source: "route",
      filter: ["all", ["get", "sel"], ["!=", ["get", "mode"], "foot"]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ElagoTheme[theme].route.casing, "line-width": W(6.8, 11.5, 20) } }, before);
    map.addLayer({ id: "route-line", type: "line", source: "route",
      filter: ["all", ["get", "sel"], ["!=", ["get", "mode"], "foot"]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ElagoTheme[theme].route.line, "line-width": W(4.2, 7.3, 13.5) } }, before);
    // Walking routes are pink dots
    map.addLayer({ id: "route-dots", type: "line", source: "route",
      filter: ["all", ["get", "sel"], ["==", ["get", "mode"], "foot"]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ElagoTheme[theme].route.line, "line-width": W(4.8, 8.4, 14.4), "line-dasharray": [0, 1.7] } }, before);
    // Live traffic on the route itself: orange where it's busy, red where it's slow
    if (!map.getSource("route-traffic")) map.addSource("route-traffic", { type: "geojson", maxzoom: LINE_ZOOM, data: routeTrafficFC() });
    map.addLayer({ id: "route-traffic", type: "line", source: "route-traffic",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ["match", ["get", "cls"], 1, TRAFFIC.busyRoute, 2, TRAFFIC.slow, TRAFFIC.jam],
               "line-width": W(4.2, 7.3, 13.5) } }, before);
    // The way you've come, on top of the blue line so no blue shows behind the arrow
    const grey = trailLook(), trailSrc = ["route-trail", "route-trail-0", "route-trail-1"];
    trail.segs = [null, null];         // a fresh map: put the pieces in place again
    trailSrc.forEach((id) => { if (!map.getSource(id)) map.addSource(id, { type: "geojson", maxzoom: LINE_ZOOM, data: emptyFC(), lineMetrics: /\d$/.test(id) }); });
    trailSrc.forEach((id) => map.addLayer({ id: id + "-case", type: "line", source: id,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": grey.casing, "line-width": W(6.8, 11.5, 20) } }, before));
    trailSrc.forEach((id) => map.addLayer({ id: id + "-line", type: "line", source: id,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": grey.line, "line-width": W(4.2, 7.3, 13.5) } }, before));
    drawTrail();
    map.addLayer({ id: "route-ends", type: "circle", source: "route", filter: ["==", ["get", "end"], true],
      paint: { "circle-color": "#FFFFFF", "circle-stroke-color": "#1F1F1F", "circle-pitch-alignment": "map",
               "circle-radius": W(4, 6.8, 11), "circle-stroke-width": W(1.5, 2, 2.5) } }, before);
    addTurnArrowLayers();
    addAlertLayers();
  }

  /* ---------- Turn arrow: a white arrow drawn on the route at the next turn ---------- */
  const TURN_SKIP = new Set(["depart", "arrive", "new name"]);
  // A real turn: not just setting off, arriving, or the road going straight on
  const isTurn = (m) => !!m && !TURN_SKIP.has(m.type) && !(m.modifier === "straight" && m.type !== "roundabout" && m.type !== "rotary");
  let turnArrowKey = "", turnArrowData = null;
  function turnHeadImage() {
    // Arrowhead pointing up, white with a dark purple edge (same look as the banner arrow)
    const S = 64, c = document.createElement("canvas");
    c.width = c.height = S;
    const g = c.getContext("2d");
    g.beginPath(); g.moveTo(S / 2, 4); g.lineTo(S - 6, S - 6); g.lineTo(6, S - 6); g.closePath();
    g.lineJoin = "round"; g.lineWidth = 7; g.strokeStyle = "#0B2E6B"; g.stroke();
    g.fillStyle = "#FFFFFF"; g.fill();
    return { width: S, height: S, data: new Uint8Array(g.getImageData(0, 0, S, S).data.buffer) };
  }
  function addTurnArrowLayers(before) {
    if (!map.hasImage("turn-head")) map.addImage("turn-head", turnHeadImage(), { pixelRatio: 2 });
    if (!map.getSource("turn-arrow")) map.addSource("turn-arrow", { type: "geojson", maxzoom: LINE_ZOOM, data: turnArrowData || emptyFC() });
    if (map.getLayer("turn-arrow-line")) return;
    const T = (a, b, c) => ["interpolate", ["linear"], ["zoom"], 13, a, 16, b, 19, c];
    const shaft = ["==", ["geometry-type"], "LineString"];
    map.addLayer({ id: "turn-arrow-case", type: "line", source: "turn-arrow", filter: shaft, minzoom: 13,
      layout: { "line-join": "round", "line-cap": "butt" },
      paint: { "line-color": "#0B2E6B", "line-width": T(7, 13, 24) } }, before);
    map.addLayer({ id: "turn-arrow-line", type: "line", source: "turn-arrow", filter: shaft, minzoom: 13,
      layout: { "line-join": "round", "line-cap": "butt" },
      paint: { "line-color": "#FFFFFF", "line-width": T(3.6, 8, 16) } }, before);
    map.addLayer({ id: "turn-arrow-head", type: "symbol", source: "turn-arrow", minzoom: 13,
      filter: ["==", ["geometry-type"], "Point"],
      layout: { "icon-image": "turn-head", "icon-rotate": ["get", "b"], "icon-anchor": "bottom",
                "icon-rotation-alignment": "map", "icon-pitch-alignment": "map",
                "icon-allow-overlap": true, "icon-ignore-placement": true,
                "icon-size": T(0.6, 1.15, 2.1) } }, before);
  }
  // Called whenever the banner updates: (re)draws the arrow for the next turn
  function updateTurnArrow(k1) {
    let key = "";
    const s1 = k1 != null ? nav.steps[k1] : null;
    const m = s1 && s1.st.maneuver;
    const show = nav.on && !nav.arrived && !nav.rerouting && nav.onRoute && isTurn(m);
    if (show) key = nav.version + ":" + k1;
    if (key === turnArrowKey) return;
    turnArrowKey = key;
    if (!show) turnArrowData = emptyFC();
    else {
      const foot = nav.mode === "foot" || nav.mode === "bike";
      const before = foot ? 14 : 35, after = foot ? 12 : 28;
      const a0 = Math.max(0, s1.along - before), a1 = Math.min(nav.total, s1.along + after);
      const c = [pointAt(a0)];
      for (let i = 0; i < nav.cum.length; i++) if (nav.cum[i] > a0 && nav.cum[i] < a1) c.push(nav.coords[i]);
      const end = pointAt(a1);
      c.push(end);
      // The heading of the last few metres points the arrowhead the way you will go
      const back = pointAt(Math.max(a0, a1 - 4));
      turnArrowData = { type: "FeatureCollection", features: [
        { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c } },
        { type: "Feature", properties: { b: bearingDeg(back, end) }, geometry: { type: "Point", coordinates: end } }] };
    }
    const src = map && map.getSource("turn-arrow");
    if (src) src.setData(turnArrowData);
  }

  // Show the whole route between the top bar and the route card
  function fitRoute() {
    const res = route.results[route.mode];
    if (nav.on || !map || !res || res.state !== "ok") return;
    route.fitted = route.mode;
    const coords = res.r.geometry.coordinates.slice();
    if (route.from) coords.push(route.from);
    coords.push([route.dest.lon, route.dest.lat]);
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    coords.forEach(([x, y]) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; });
    stopFollowing();
    requestAnimationFrame(() => {
      updateLayout();
      if (!map.isMoving()) map.setPadding(mapPadding());
      map.fitBounds([[w, s], [e, n]], { padding: 36, maxZoom: 17, bearing: 0, pitch: 0,
        duration: reduceMotion.matches ? 0 : 700 });
    });
  }

  // As you move, keep the times fresh (at most every 20 seconds)
  function onRouteFix() {
    if (!route.open || nav.on) return;
    if (route.status === "finding" || route.status === "needloc") { requestRoutes(); return; }
    if (!route.from || !loc.fix) return;
    const moved = distanceM(route.from, [loc.fix.lon, loc.fix.lat]);
    const busy = MODE_KEYS.some((m) => route.results[m] && route.results[m].state === "loading");
    if (moved > 150 && !busy && Date.now() - route.askedAt > 20000) requestRoutes();
  }

  // Remember the trip for the Routes tab
  // How far you've gone with ElaGo!, for the profile card. Stays on this device.
  let travelledDirty = 0, statsCache = null;
  function stats() {
    if (!statsCache) statsCache = Object.assign({ trips: store.get("trips", []).length, metres: 0 }, store.get("stats", null) || {});
    return statsCache;
  }
  function saveStats() { if (statsCache) store.set("stats", statsCache); travelledDirty = 0; }
  function addTravelled(m) {
    if (!(m > 0 && m < 500)) return;   // a jump this big is a GPS glitch, not travel
    stats().metres += m;
    travelledDirty += m;
    if (travelledDirty >= 200) saveStats();   // saved about every 200 m, and when navigation ends
  }

  function saveTrip() {
    stats().trips += 1;
    saveStats();
    const d = route.dest;
    store.set("mode", route.mode);
    if (d.dropped) return;                     // a pin you dropped is never kept
    const trip = { id: d.id, name: d.name, cls: d.cls, subclass: d.subclass, kind: d.kind, addr: d.addr,
                   lon: d.lon, lat: d.lat, mode: route.mode, t: Date.now() };
    const trips = store.get("trips", []).filter((t) => t.id !== trip.id);
    trips.unshift(trip);
    store.set("trips", trips.slice(0, 20));
  }


  function showDestMarker(pl) {
    if (!placeMarker) {
      const el = document.createElement("div");
      el.className = "pin is-selected";
      el.innerHTML = '<img alt="" draggable="false">';
      placeMarker = new maplibregl.Marker({ element: el, anchor: "bottom" });      // the tip is the exact spot
    }
    const pin = window.ElagoStyle.pinFor(pl);     // its own kind of pin; an address or a dropped pin: the pink one
    placeMarker.getElement().querySelector("img").src = window.ElagoStyle.pinPicture(pin === "place" ? "chosen" : pin);
    placeMarker.setLngLat([pl.lon, pl.lat]).addTo(map);
  }

  /* ---------- Stage 5: Saved and Routes screens (everything stays on this device) ---------- */

  function fmtAgo(t) {
    if (!t) return "";
    const s = (Date.now() - t) / 1000;
    if (s < 60) return tr("just now");
    if (s < 3600) return tr("{n} min ago", { n: Math.floor(s / 60) });
    if (s < 86400) return tr("{n} h ago", { n: Math.floor(s / 3600) });
    const days = Math.floor(s / 86400);
    if (days === 1) return tr("yesterday");
    if (days < 7) return tr("{n} days ago", { n: days });
    return new Date(t).toLocaleDateString(LOC, { day: "numeric", month: "short" });
  }
  const MODE_ICON = { foot: "i-walk", bike: "i-bike", moto: "i-moto", car: "i-car" };
  const MODE_WORD = { foot: tr("Walked"), bike: tr("Cycled"), moto: tr("Rode"), car: tr("Drove") };
  const iconBadge = (id) => '<svg class="badge-icon"><use href="#' + id + '"/></svg>';

  // Routes: your recent trips
  function openTrips() {
    openSearch("trips", tr("Recent trips"));
    renderTrips();
  }
  function renderTrips() {
    const trips = store.get("trips", []);
    countTabs();
    renderList(trips, {
      header: trips.length ? tr("Tap a trip to go again") : null,
      headerAction: trips.length > 1 ? { label: tr("Clear all"), run: () => {
        const old = store.get("trips", []);
        store.set("trips", []); renderTrips();
        toast(tr("Trips cleared"), 5000, { label: tr("Undo"), run: () => { store.set("trips", old); if (search.mode === "trips") renderTrips(); } });
      } } : null,
      badge: (it) => iconBadge(MODE_ICON[it.mode] || "i-routes"),
      color: () => "var(--route)",
      sub: (it) => [MODE_WORD[it.mode] || tr("Trip"), fmtAgo(it.t), hasAddr(it.addr) ? it.addr : ""].filter(Boolean).join(" · "),
      actions: (it, i) => [{ icon: "i-close", label: tr("Remove"), cls: "row-act-remove", run: () => {
        const list = store.get("trips", []);
        const idx = list.findIndex((t) => t.id === it.id);
        if (idx < 0) return;
        const [gone] = list.splice(idx, 1);
        store.set("trips", list); renderTrips();
        toast(tr("Trip removed"), 5000, { label: tr("Undo"), run: () => {
          const l2 = store.get("trips", []); l2.splice(idx, 0, gone); store.set("trips", l2);
          if (search.mode === "trips") renderTrips();
        } });
      } }]
    });
    setStatus(trips.length ? null : "trips-empty");
  }

  // Saved: Home first, then your saved places
  let savedSort = store.get("savedSort", "recent");
  function openSaved() {
    openSearch("saved", tr("Saved places"));
    renderSaved();
  }
  function renderSaved() {
    const home = getHome();
    countTabs();
    let list = savedList().slice();
    if (savedSort === "near" && loc.fix) {
      const me = [loc.fix.lon, loc.fix.lat];
      list.sort((a, b) => distanceM(me, [a.lon, a.lat]) - distanceM(me, [b.lon, b.lat]));
    }
    const items = (home ? [Object.assign({}, home, { name: tr("Home"), isHomeRow: true })] : []).concat(list);
    renderList(items, {
      header: list.length ? (list.length === 1 ? tr("1 saved place") : tr("{n} saved places", { n: list.length })) : (home ? tr("Your places") : null),
      headerAction: list.length > 1 && loc.fix ? { label: savedSort === "near" ? tr("Sort: Nearest") : tr("Sort: Recent"), run: () => {
        savedSort = savedSort === "near" ? "recent" : "near"; store.set("savedSort", savedSort); renderSaved();
      } } : null,
      badge: (it) => it.isHomeRow ? iconBadge("i-home") : null,
      color: (it) => it.isHomeRow ? "var(--blue)" : null,
      sub: (it) => it.isHomeRow ? (it.addr || tr("Your Home")) :
        [hasAddr(it.addr) ? it.addr : "", it.t ? tr("saved {when}", { when: fmtAgo(it.t) }) : ""].filter(Boolean).join(" · "),
      noHint: true,
      actions: (it) => {
        const go = { icon: "i-directions", label: tr("Directions"), cls: "row-act-go", run: () => {
          closeSearch(true);
          openRoute(Object.assign({}, it), { replaceHistory: true });
        } };
        if (it.isHomeRow) return [go];
        return [go, { icon: "i-close", label: tr("Remove"), cls: "row-act-remove", run: () => {
          const all = savedList();
          const idx = all.findIndex((s) => s.id === it.id);
          if (idx < 0) return;
          const [gone] = all.splice(idx, 1);
          store.set("saved", all); renderSaved(); if (place) updateSaveButton();
          toast(tr("Removed from Saved"), 5000, { label: tr("Undo"), run: () => {
            const l2 = savedList(); l2.splice(idx, 0, gone); store.set("saved", l2);
            if (search.mode === "saved") renderSaved();
            if (place) updateSaveButton();
          } });
        } }];
      }
    });
    setStatus(items.length ? null : "saved-empty");
  }

  /* ---------- Home ---------- */

  // Your Home stays on this device only
  function getHome() { return store.get("home", null); }
  function isHome(pl) {
    const h = getHome();
    return !!(h && pl && (h.id === pl.id || distanceM([h.lon, h.lat], [pl.lon, pl.lat]) < 5));
  }
  function setHome(pl) {
    const home = { id: pl.id || "home", name: pl.name, cls: pl.cls, subclass: pl.subclass, kind: pl.kind,
                   addr: pl.addr || "", lon: pl.lon, lat: pl.lat };
    store.set("home", home);
    renderHome();
    toast(tr("Home set. Tap Home at the top for directions."), 3200);
  }
  function removeHome() {
    const old = getHome();
    if (!old) return;
    store.set("home", null);
    renderHome();
    toast(tr("Home removed"), 5000, { label: tr("Undo"), run: () => { store.set("home", old); renderHome(); toast(tr("Home is back")); } });
  }
  let homeMarker = null;
  function renderHome() {
    const h = getHome();
    $("homeName").textContent = h ? h.name : tr("Not set");
    $("homeAddr").textContent = h ? (h.addr || tr("Saved on this device")) : tr("Set your Home to get directions there in one tap.");
    $("homeRemoveBtn").hidden = !h;
    $("homeChip").setAttribute("aria-label", h ? tr("Directions home") : tr("Set your Home"));
    if (place) updateHomeButton();
    if (!map || typeof maplibregl === "undefined") return;
    if (!h) { if (homeMarker) homeMarker.remove(); return; }
    if (!homeMarker) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "home-pin";
      el.setAttribute("aria-label", tr("Home"));
      el.innerHTML = '<svg aria-hidden="true"><use href="#i-home"/></svg>';
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const hh = getHome();
        if (hh && !nav.on) openPlace(Object.assign({}, hh));
      });
      homeMarker = new maplibregl.Marker({ element: el, anchor: "center" });
    }
    homeMarker.setLngLat([h.lon, h.lat]).addTo(map);
  }
  function updateHomeButton() {
    const on = !!place && isHome(place);
    $("placeHome").setAttribute("aria-pressed", String(on));
    $("placeHome").setAttribute("aria-label", on ? tr("This is your Home. Tap to remove") : tr("Set as Home"));
  }
  function onHomeChip() {
    const h = getHome();
    if (!h) { openSearch("search", tr("Set your Home"), null, "home"); return; }
    clearCategory();
    if (place) closePlace();
    openRoute(Object.assign({}, h, { name: tr("Home") }), {});
  }

  /* ---------- Choose Home on the map ----------
     The pin stays in the middle of the screen; you move the map under it. */
  const pick = { on: false, timer: 0, abort: null, pushed: false, addr: "" };
  function pickPoint() {
    // The exact map spot under the pin's dot
    const r = map.getCanvas().getBoundingClientRect();
    const ll = map.unproject([window.innerWidth / 2 - r.left, window.innerHeight / 2 - r.top]);
    return { lon: +ll.lng.toFixed(6), lat: +ll.lat.toFixed(6) };
  }
  function startPickHome() {
    if (!map || nav.on) return;
    if (!$("searchSheet").hidden) closeSearch(true);
    closePanels();
    clearCategory();
    if (route.open) closeRoute(true);
    if (place) closePlace();
    stopFollowing();
    pick.on = true;
    pick.addr = "";
    document.body.classList.add("picking");
    ["pickPin", "pickHint", "pickBar"].forEach((id) => { $(id).hidden = false; });
    try { history.pushState({ elagoPick: true }, ""); pick.pushed = true; } catch (e) { pick.pushed = false; }
    // Start at your current Home, else where you are, else what you're looking at
    const h = getHome();
    const z = map.getZoom();
    const center = h ? [h.lon, h.lat] : loc.fix ? [loc.fix.lon, loc.fix.lat] : map.getCenter().toArray();
    const zoom = (h || loc.fix) ? Math.max(z, 17) : (z > 10 ? Math.max(z, 16) : z);
    map.easeTo({ center, zoom, pitch: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 },
                 duration: reduceMotion.matches ? 0 : 700 });
    updateLayout();
    updatePick();
    setTimeout(() => $("pickOk").focus({ preventScroll: true }), 50);
  }
  function endPick(fromHistory) {
    if (!pick.on) return;
    pick.on = false;
    clearTimeout(pick.timer);
    if (pick.abort) pick.abort.abort();
    $("pickPin").classList.remove("lifted");
    document.body.classList.remove("picking");
    ["pickPin", "pickHint", "pickBar"].forEach((id) => { $(id).hidden = true; });
    if (!fromHistory && pick.pushed && history.state && history.state.elagoPick) {
      pick.pushed = false;
      history.back();
    }
    pick.pushed = false;
    updateLayout();
  }
  function updatePick() {
    if (!pick.on) return;
    const close = map.getZoom() >= 13;
    $("pickOk").disabled = !close;
    clearTimeout(pick.timer);
    if (pick.abort) pick.abort.abort();
    pick.addr = "";
    if (!close) { $("pickAddr").textContent = tr("Zoom in closer so the pin sits exactly on your Home."); return; }
    if (!navigator.onLine) { $("pickAddr").textContent = tr("The address needs the internet, but you can still set Home here."); return; }
    $("pickAddr").textContent = tr("Finding the address…");
    pick.timer = setTimeout(async () => {
      const p0 = pickPoint();
      pick.abort = new AbortController();
      try {
        const url = CFG.searchReverse + "?lat=" + p0.lat + "&lon=" + p0.lon + "&limit=1";
        const res = await fetch(url, { signal: pick.abort.signal });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        const p = data.features && data.features[0] && data.features[0].properties;
        if (!pick.on) return;
        if (!p) { $("pickAddr").textContent = tr("No address on record here. You can still set Home here."); return; }
        const street = [p.street, p.housenumber].filter(Boolean).join(" ");
        pick.addr = [street || p.name, p.district || p.locality, p.city || p.town || p.village, p.postcode]
          .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ");
        $("pickAddr").textContent = pick.addr || tr("No address on record here. You can still set Home here.");
      } catch (err) {
        if (err.name === "AbortError" || !pick.on) return;
        $("pickAddr").textContent = tr("Address unavailable right now. You can still set Home here.");
      }
    }, 450);
  }
  function confirmPick() {
    if (!pick.on || $("pickOk").disabled) return;
    const pt = pickPoint();
    const pl = { id: "home", name: tr("Home"), kind: tr("Home"), addr: pick.addr, lon: pt.lon, lat: pt.lat };
    endPick();
    setHome(pl);
    openPlace(Object.assign({}, pl));
  }

  /* ---------- Your traffic: how fast you drove, from your own GPS ---------- */

  // Kept on this device. Each piece: { c: [[lon, lat], ...], r: speed compared with normal, d: day }
  const TRAFFIC_MAX = 3000;
  let trafficList = null;
  let trafficDirty = 0;
  function traffic() { if (!trafficList) trafficList = store.get("traffic", []); return trafficList; }
  function saveTraffic() {
    if (!trafficDirty) return;
    trafficDirty = 0;
    const cutoff = Math.floor(Date.now() / 864e5) - 60; // keep 60 days
    trafficList = traffic().filter((s) => s.d >= cutoff).slice(-TRAFFIC_MAX);
    store.set("traffic", trafficList);
  }
  function addTraffic(coords, ratio) {
    traffic().push({ c: coords.map((p) => [+p[0].toFixed(5), +p[1].toFixed(5)]), r: +ratio.toFixed(2), d: Math.floor(Date.now() / 864e5) });
    if (++trafficDirty >= 10) saveTraffic();
    drawTraffic();
  }
  // Your own traffic on a route: where you've driven before and it was slower (or faster)
  // than normal, that stretch takes longer (or shorter). Nothing here leaves the device.
  let trafficIndex = null, trafficIndexLen = -1;
  const cellOf = (p) => Math.round(p[0] * 2500) + ":" + Math.round(p[1] * 2500); // about 40 m squares
  function myTrafficIndex() {
    const list = traffic();
    if (trafficIndex && trafficIndexLen === list.length) return trafficIndex;
    const today = Math.floor(Date.now() / 864e5);
    const idx = new Map();
    list.forEach((s) => {
      const w = s.d >= today - 14 ? 2 : 1; // the last two weeks count double
      s.c.forEach((p) => {
        const k = cellOf(p);
        const a = idx.get(k) || [0, 0];
        a[0] += s.r * w; a[1] += w;
        idx.set(k, a);
      });
    });
    trafficIndex = idx; trafficIndexLen = list.length;
    return idx;
  }
  function withMyTraffic(r) {
    r.mySecs = null; r.myKm = 0;
    const ann = r.legs && r.legs[0] && r.legs[0].annotation;
    const c = r.geometry && r.geometry.coordinates;
    if (!ann || !ann.duration || !c || !traffic().length) return;
    const idx = myTrafficIndex();
    let secs = 0, metres = 0;
    for (let i = 0; i < ann.duration.length && i + 1 < c.length; i++) {
      const d = ann.duration[i];
      const a = idx.get(cellOf(c[i])) || idx.get(cellOf(c[i + 1]));
      if (a && a[1]) {
        const ratio = Math.max(0.2, Math.min(1.3, a[0] / a[1]));
        secs += d / ratio;
        metres += distanceM(c[i], c[i + 1]);
      } else secs += d;
    }
    if (metres >= 100) { r.mySecs = Math.round(secs); r.myKm = metres / 1000; }
  }

  function trafficFC() {
    return { type: "FeatureCollection",
      features: traffic().map((s) => ({ type: "Feature", properties: { r: s.r },
        geometry: { type: "LineString", coordinates: s.c } })) };
  }
  let trafficDrawPending = false;
  function drawTraffic() {
    if (trafficDrawPending) return;
    trafficDrawPending = true;
    setTimeout(() => {
      trafficDrawPending = false;
      const src = map && map.getSource("mytraffic");
      if (src && prefs.traffic) src.setData(trafficFC());
    }, 400);
  }
  /* Live traffic from TomTom (only when a key is set in config.js) */
  const LIVE_URL = CFG.trafficKey && CFG.trafficTiles
    ? CFG.trafficTiles + (CFG.trafficTiles.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(CFG.trafficKey) : "";
  let liveBad = false;          // the key was refused: fall back to your own drives
  let liveWarnAt = 0, liveFull = 0;
  const PUBLIC_SITE = !window.ElagoAndroid && !window.ElagoIOS && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const liveOn = () => !!LIVE_URL && !liveBad;
  // TomTom tells browsers to keep a traffic picture for a whole day, which is far too long for
  // live traffic. Each picture is asked for with a number that changes every 3 minutes: inside
  // those 3 minutes, panning back shows the saved picture at once; after them, fresh traffic loads.
  const LIVE_FRESH_MS = 3 * 60000;
  const liveStamp = () => Math.floor(Date.now() / LIVE_FRESH_MS);
  const liveTilesUrl = (stamp) => LIVE_URL + "&t=" + (stamp || liveStamp());
  let liveShownStamp = 0;
  function refreshLiveTraffic() {
    const src = map && map.getSource("livetraffic");
    if (!src || document.hidden || !liveOn()) return;
    const stamp = liveStamp();
    if (stamp === liveShownStamp) return;
    const shown = (id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none";
    if (!shown("live-traffic") && !shown("live-traffic-feed")) return; // nothing on screen uses it
    liveShownStamp = stamp;
    src.setTiles([liveTilesUrl(stamp)]); // the old lines stay until the new ones arrive
  }
  if (LIVE_URL) {
    setInterval(refreshLiveTraffic, 30000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshLiveTraffic(); });
  }
  function liveTrafficWidths() {
    // Same zoom steps as the roads, sized by TomTom's road type.
    // Two-way roads get one thin line per direction, each on its driving side.
    const base = window.ElagoStyle.trafficWidth({ _: 1 });
    const M = ["match", ["get", "road_type"], ["Motorway", "International road"], 2.0,
      ["Major road", "Secondary road"], 1.7, ["Connecting road", "Major local road"], 1.35, 1.0];
    const oneSide = ["==", ["get", "traffic_road_coverage"], "one_side"];
    const w = base.slice(0, 3), o = base.slice(0, 3);
    for (let i = 3; i < base.length; i += 2) {
      w.push(base[i], ["*", base[i + 1], M, ["case", oneSide, 0.42, 0.72]]);
      o.push(base[i], ["*", base[i + 1], M, ["case", oneSide, ["case", ["has", "left_hand_traffic"], -0.24, 0.24], 0]]);
    }
    return { w, o };
  }
  function addTrafficLayer() {
    if (LIVE_URL && !map.getSource("livetraffic")) {
      liveShownStamp = liveStamp();
      map.addSource("livetraffic", { type: "vector", tiles: [liveTilesUrl(liveShownStamp)], minzoom: 6, maxzoom: 16,
        attribution: "Traffic © TomTom" });
    }
    if (LIVE_URL && !map.getLayer("live-traffic")) {
      const { w, o } = liveTrafficWidths();
      map.addLayer({ id: "live-traffic", type: "line", source: "livetraffic", "source-layer": "Traffic flow", minzoom: 9, maxzoom: SNAP_Z,
        // Quiet side streets only show when they are busy, so the map stays readable
        filter: ["any", ["<", ["get", "traffic_level"], 0.75], ["has", "road_closure"],
          ["!", ["in", ["get", "road_type"], ["literal", ["Local road", "Minor local road"]]]]],
        layout: { "line-join": "round", "line-cap": "round", visibility: prefs.traffic && liveOn() ? "visible" : "none" },
        paint: { "line-color": ["case", ["has", "road_closure"], TRAFFIC.closed,
                   ["step", ["get", "traffic_level"], TRAFFIC.slow, 0.45, TRAFFIC.busy, 0.75, TRAFFIC.clear]],
                 "line-width": w, "line-offset": o, "line-opacity": 0.95 } },
        map.getLayer("road-shield") ? "road-shield" : undefined);
    }
    if (LIVE_URL && !map.getSource("livesnap")) map.addSource("livesnap", { type: "geojson", maxzoom: LINE_ZOOM, data: emptyFC(), tolerance: 0.1 });
    if (LIVE_URL && !map.getLayer("live-traffic-road")) {
      // Always narrower than the road under it: one stripe on one-way roads, one per direction on two-way roads
      const base = window.ElagoStyle.trafficWidth({ "motorway,trunk": 2.0, "primary,secondary": 1.7, tertiary: 1.35, _: 1.0 });
      const w = base.slice(0, 3), o = base.slice(0, 3);
      for (let i = 3; i < base.length; i += 2) {
        w.push(base[i], ["*", base[i + 1], ["case", ["==", ["get", "side"], 0], 0.6, 0.36]]);
        o.push(base[i], ["*", base[i + 1], 0.24, ["get", "side"]]);
      }
      map.addLayer({ id: "live-traffic-road", type: "line", source: "livesnap", minzoom: SNAP_Z,
        layout: { "line-join": "round", "line-cap": "round", visibility: prefs.traffic && liveOn() ? "visible" : "none" },
        paint: { "line-color": ["match", ["get", "cls"], 0, TRAFFIC.clear, 1, TRAFFIC.busy, 2, TRAFFIC.slow, TRAFFIC.closed],
                 "line-width": w, "line-offset": o, "line-opacity": 0.95 } },
        map.getLayer("road-shield") ? "road-shield" : undefined);
      queueSnap();
    }
    if (LIVE_URL && !map.getLayer("live-traffic-feed")) {
      map.addLayer({ id: "live-traffic-feed", type: "line", source: "livetraffic", "source-layer": "Traffic flow", minzoom: 9,
        layout: { visibility: wantFeedLayer() ? "visible" : "none" },
        paint: { "line-opacity": 0, "line-width": 1 } }, map.getLayer("road-shield") ? "road-shield" : undefined);
    }
    if (!map.getSource("mytraffic")) map.addSource("mytraffic", { type: "geojson", maxzoom: LINE_ZOOM, data: prefs.traffic ? trafficFC() : emptyFC() });
    if (map.getLayer("my-traffic")) return;
    const before = map.getLayer("road-shield") ? "road-shield" : undefined;
    map.addLayer({ id: "my-traffic", type: "line", source: "mytraffic",
      layout: { "line-join": "round", "line-cap": "round", visibility: prefs.traffic && !liveOn() ? "visible" : "none" },
      // Green: moving normally · Yellow: busy but still moving · Red: slow.
      // A little thinner than the road itself, so the road shows on both sides.
      paint: { "line-color": ["step", ["get", "r"], TRAFFIC.slow, 0.45, TRAFFIC.busy, 0.75, TRAFFIC.clear],
               "line-width": window.ElagoStyle.trafficWidth ? window.ElagoStyle.trafficWidth({ _: 1.25 }) : 3,
               "line-opacity": 0.95 } }, before);
  }
  function showTraffic() {
    if (!map || !map.getLayer("my-traffic")) return;
    map.setLayoutProperty("my-traffic", "visibility", prefs.traffic && !liveOn() ? "visible" : "none");
    ["live-traffic", "live-traffic-road"].forEach((id) => { if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", prefs.traffic && liveOn() ? "visible" : "none"); });
    queueSnap();
    syncTrafficFeed();
    drawRouteTraffic();
    const src = map.getSource("mytraffic");
    if (src) src.setData(prefs.traffic && !liveOn() ? trafficFC() : emptyFC());
    if (prefs.traffic && !liveOn() && !liveBad && !traffic().length) toast(tr("Nothing yet: Your traffic fills in as you drive with ElaGo!"), 3600);
  }

  /* ---------- Live traffic on the route ----------
     Uses the TomTom traffic pictures already loaded for the map: each 40 m of the
     route is matched to the traffic line under it, going the same way. Nothing extra is sent. */
  const byRoadMode = (m) => m === "car" || m === "moto";
  function needTrafficFeed() {
    return liveOn() && ((nav.on && byRoadMode(nav.mode)) || (!nav.on && route.open && byRoadMode(route.mode)));
  }
  // Close in, the traffic colours are drawn from this data too (see "Traffic on the real road")
  const wantFeedLayer = () => needTrafficFeed() || (prefs.traffic && liveOn());
  function syncTrafficFeed() {
    if (map && map.getLayer("live-traffic-feed")) map.setLayoutProperty("live-traffic-feed", "visibility", wantFeedLayer() ? "visible" : "none");
    refreshLiveTraffic(); // turned on after a while: show fresh traffic, not old
  }
  /* ---------- Live traffic for the whole route, at any zoom ----------
     Zoomed out, the map shows no traffic tiles, so ElaGo! asks TomTom for the
     zoom-12 traffic tiles the route passes through (about one per 10 km) and reads
     them the same way. Only those tiles are asked for: it doesn't send your position.
     Tiles are kept for 4 minutes; while driving, only the ones ahead are refreshed. */
  const ALONG_Z = 12, ALONG_TTL = 4 * 60000, ALONG_MAX = 160;
  const alongTiles = new Map();     // "x/y" -> { at, segs, busy }
  let alongQueue = [], alongActive = 0, alongVer = 0, alongCache = { ver: -1, grid: null };
  function routeTileKeys(r, fromM) {
    const c = r && r.geometry && r.geometry.coordinates;
    if (!c || c.length < 2) return [];
    const n = 2 ** ALONG_Z, keys = [], seen = new Set();
    let along = 0, since = Infinity;
    for (let i = 0; i < c.length; i++) {
      if (i) { const d = distanceM(c[i - 1], c[i]); along += d; since += d; }
      if (along < (fromM || 0) || (since < 400 && i < c.length - 1)) continue;
      since = 0;
      const p = c[i], la = toRad(Math.max(-85, Math.min(85, p[1])));
      const x = Math.floor((p[0] + 180) / 360 * n), y = Math.floor((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2 * n);
      const k = x + "/" + y;
      if (!seen.has(k)) { seen.add(k); keys.push(k); if (keys.length >= ALONG_MAX) break; }
    }
    return keys;
  }
  function wantAlongTiles(routes) {
    if (!liveOn() || !navigator.onLine || !routes.length) return;
    const now = Date.now(), want = [];
    routes.forEach((r) => routeTileKeys(r, nav.on ? nav.along : 0).forEach((k) => {
      const t = alongTiles.get(k);
      if (!want.includes(k) && (!t || (!t.busy && now - t.at > ALONG_TTL))) want.push(k);
    }));
    // Old tiles nobody needs any more
    alongTiles.forEach((t, k) => { if (!t.busy && now - t.at > 3 * ALONG_TTL) { alongTiles.delete(k); alongVer++; } });
    want.forEach((k) => { const t = alongTiles.get(k); if (t) t.busy = true; else alongTiles.set(k, { at: 0, segs: null, busy: true }); });
    alongQueue = alongQueue.concat(want);
    pumpAlong();
  }
  function pumpAlong() {
    while (alongActive < 6 && alongQueue.length) {
      const k = alongQueue.shift();
      alongActive++;
      fetchAlongTile(k).finally(() => {
        alongActive--;
        pumpAlong();
        refreshRouteTraffic(true);     // colours fill in as tiles arrive (worked out after a short pause)
      });
    }
  }
  async function fetchAlongTile(k) {
    const t = alongTiles.get(k);
    const [x, y] = k.split("/").map(Number);
    try {
      const r = await fetch(liveTilesUrl().replace("{z}", ALONG_Z).replace("{x}", x).replace("{y}", y));
      if (r.status === 401 || r.status === 403) { onLiveTrafficError({ error: { status: r.status } }); throw new Error("key"); }
      if (!r.ok) throw new Error("http " + r.status);
      const layer = decodeMvt(new Uint8Array(await r.arrayBuffer()), "Traffic flow")[0];
      const n = 2 ** ALONG_Z, segs = [];
      if (layer) {
        const ll = (px, py) => {
          const X = (x + px / layer.extent) / n, Y = (y + py / layer.extent) / n;
          return [X * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180 / Math.PI];
        };
        layer.feats.forEach((f) => {
          const pr = f.props, closed = pr.road_closure != null, lvl = closed ? 0 : +pr.traffic_level;
          if (!(lvl >= 0)) return;
          const both = pr.traffic_road_coverage !== "one_side";
          f.lines.forEach((l) => { for (let i = 0; i + 1 < l.length; i++) segs.push({ a: ll(l[i][0], l[i][1]), b: ll(l[i + 1][0], l[i + 1][1]), l: lvl, closed, both }); });
        });
      }
      if (t) { t.segs = segs; t.at = Date.now(); }
      alongVer++;
    } catch (e) {
      if (t) t.at = Date.now() - ALONG_TTL + 60000;     // try that tile again in a minute
    } finally {
      if (t) t.busy = false;
    }
  }
  function alongGrid() {
    if (alongCache.ver === alongVer) return alongCache.grid;
    let grid = null;
    alongTiles.forEach((t) => {
      if (!t.segs || !t.segs.length) return;
      if (!grid) grid = new Map();
      t.segs.forEach((sg) => gridPut(grid, sg));
    });
    alongCache = { ver: alongVer, grid };
    return grid;
  }
  // Reads the traffic tiles (Mapbox Vector Tile format): lines and their properties only
  function decodeMvt(buf, want) {
    let p = 0;
    const varint = () => { let r = 0, s = 0, b; do { b = buf[p++]; r += (b & 0x7f) * Math.pow(2, s); s += 7; } while (b >= 0x80); return r; };
    const skip = (t) => { if (t === 0) varint(); else if (t === 1) p += 8; else if (t === 2) { const l = varint(); p += l; } else if (t === 5) p += 4; };
    const str = (end) => { const s = new TextDecoder().decode(buf.subarray(p, end)); p = end; return s; };
    const layers = [];
    while (p < buf.length) {
      const tag = varint(), f = tag >> 3, t = tag & 7;
      if (f === 3 && t === 2) {
        const end = varint() + p;
        const L = { name: "", extent: 4096, keys: [], vals: [], feats: [] };
        while (p < end) {
          const tg = varint(), ff = tg >> 3, tt = tg & 7;
          if (ff === 1) { const l = varint(); L.name = str(p + l); }
          else if (ff === 3) { const l = varint(); L.keys.push(str(p + l)); }
          else if (ff === 4) {
            const ve = varint() + p; let v = null;
            while (p < ve) {
              const vt = varint(), vf = vt >> 3;
              if (vf === 1) { const l = varint(); v = str(p + l); }
              else if (vf === 2) { v = new DataView(buf.buffer, buf.byteOffset + p, 4).getFloat32(0, true); p += 4; }
              else if (vf === 3) { v = new DataView(buf.buffer, buf.byteOffset + p, 8).getFloat64(0, true); p += 8; }
              else if (vf === 4 || vf === 5) v = varint();
              else if (vf === 6) { const z = varint(); v = (z >>> 1) ^ -(z & 1); }
              else if (vf === 7) v = !!varint();
              else skip(vt & 7);
            }
            L.vals.push(v);
          }
          else if (ff === 5) L.extent = varint();
          else if (ff === 2) {
            const fe = varint() + p; const F = { tags: [], type: 0, geom: [] };
            while (p < fe) {
              const ft = varint(), fff = ft >> 3;
              if (fff === 2 || fff === 4) { const pe = varint() + p; const arr = []; while (p < pe) arr.push(varint()); if (fff === 2) F.tags = arr; else F.geom = arr; }
              else if (fff === 3) F.type = varint();
              else skip(ft & 7);
            }
            L.feats.push(F);
          }
          else skip(tt);
        }
        if (!want || L.name === want) layers.push(L);
      } else skip(t);
    }
    // Turn each line feature into lists of [tileX, tileY] points (0..extent)
    return layers.map((L) => ({ name: L.name, extent: L.extent, feats: L.feats.filter((F) => F.type === 2).map((F) => {
      const props = {}; for (let i = 0; i + 1 < F.tags.length; i += 2) props[L.keys[F.tags[i]]] = L.vals[F.tags[i + 1]];
      const lines = []; let x = 0, y = 0, cur = null, i = 0;
      while (i < F.geom.length) {
        const c = F.geom[i++], cmd = c & 7, n = c >> 3;
        if (cmd === 7) continue;
        for (let k = 0; k < n; k++) {
          const dx = F.geom[i++], dy = F.geom[i++];
          x += (dx >>> 1) ^ -(dx & 1); y += (dy >>> 1) ^ -(dy & 1);
          if (cmd === 1) { cur = [[x, y]]; lines.push(cur); } else if (cur) cur.push([x, y]);
        }
      }
      return { props, lines };
    }) }));
  }

  const TC = 0.0006; // grid squares of about 65 m
  function gridPut(grid, s) {
    {
      const x0 = Math.floor(Math.min(s.a[0], s.b[0]) / TC), x1 = Math.floor(Math.max(s.a[0], s.b[0]) / TC);
      const y0 = Math.floor(Math.min(s.a[1], s.b[1]) / TC), y1 = Math.floor(Math.max(s.a[1], s.b[1]) / TC);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) return;
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const k = x + ":" + y, l = grid.get(k);
        if (l) l.push(s); else grid.set(k, [s]);
      }
    }
  }
  function liveSegments() {
    if (!liveOn() || !map || !map.getSource("livetraffic") || map.getZoom() < 9) return null;
    let feats;
    try { feats = map.querySourceFeatures("livetraffic", { sourceLayer: "Traffic flow" }); } catch (e) { return null; }
    if (!feats || !feats.length) return null;
    const grid = new Map();
    const put = (s) => gridPut(grid, s);
    feats.forEach((f) => {
      const pr = f.properties || {}, g = f.geometry;
      const closed = pr.road_closure != null;
      const lvl = closed ? 0 : +pr.traffic_level;
      if (!(lvl >= 0) || !g) return;
      const both = pr.traffic_road_coverage !== "one_side";
      const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
      lines.forEach((c) => { for (let i = 0; i + 1 < c.length; i++) put({ a: c[i], b: c[i + 1], l: lvl, closed, both }); });
    });
    return grid;
  }
  /* ---------- Traffic on the real road ----------
     TomTom's own lines are rough: they cut corners and run up to 20 m beside the road. Close in,
     ElaGo! takes only the speeds from them and draws the colours along the map's own roads.
     Each 25 m of road looks for the traffic line beside it that goes the same way. */
  const SNAP_Z = 14, SNAP_REACH = 35;                          // from this zoom (further out the gap is too small to see); metres
  const TRAFFIC_CLASSES = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "street"]);
  let snapTimer = 0, snapBusy = false, snapAgain = false, snapArea = null;
  function queueSnap() {
    if (snapTimer || !LIVE_URL) return;
    snapTimer = setTimeout(() => {
      snapTimer = 0;
      if (snapBusy) { snapAgain = true; return; }
      snapBusy = true;
      snapTraffic().catch((e) => console.warn("Traffic on roads:", e)).finally(() => {
        snapBusy = false;
        if (snapAgain) { snapAgain = false; queueSnap(); }
      });
    }, 350);
  }
  // Moved past the area worked out last time (a little more than the screen)
  function snapOnMove() {
    if (!prefs.traffic || !liveOn() || map.getZoom() < SNAP_Z) return;
    const b = map.getBounds(), a = snapArea;
    if (!a || b.getWest() < a[0] || b.getSouth() < a[1] || b.getEast() > a[2] || b.getNorth() > a[3]) queueSnap();
  }
  const SNAP_CELL = 40, COS35 = Math.cos(35 * Math.PI / 180);
  // Lines in metres, in a grid of 40 m squares, so finding what is beside a point is quick
  function snapPut(grid, ax, ay, bx, by, info) {
    const len = Math.hypot(bx - ax, by - ay);
    if (!len) return;
    const s = { ax, ay, ux: (bx - ax) / len, uy: (by - ay) / len, len, info, seen: 0 };
    const n = Math.ceil(len / (SNAP_CELL / 2));
    let last = NaN;
    for (let i = 0; i <= n; i++) {
      const k = Math.floor((ax + (bx - ax) * i / n) / SNAP_CELL) * 100000 + Math.floor((ay + (by - ay) * i / n) / SNAP_CELL);
      if (k === last) continue;
      last = k;
      const l = grid.get(k);
      if (l) l.push(s); else grid.set(k, [s]);
    }
  }
  let snapMark = 0;
  // Nearest line to x, y running the way ux, uy. "back" says what a line running the other way costs in metres (-1: never)
  function snapNear(grid, x, y, ux, uy, back) {
    const gx = Math.floor(x / SNAP_CELL), gy = Math.floor(y / SNAP_CELL), mark = ++snapMark;
    let best = null, bs = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = grid.get((gx + i) * 100000 + gy + j);
      if (!list) continue;
      for (let q = 0; q < list.length; q++) {
        const s = list[q];
        if (s.seen === mark) continue;
        s.seen = mark;
        const c = s.ux * ux + s.uy * uy;
        if (c < COS35 && c > -COS35) continue;
        const add = c > 0 ? 0 : back(s.info);
        if (add < 0) continue;
        const rx = x - s.ax, ry = y - s.ay, t = Math.max(0, Math.min(s.len, rx * s.ux + ry * s.uy));
        const d = Math.hypot(rx - s.ux * t, ry - s.uy * t);
        if (d > SNAP_REACH || d + add >= bs) continue;
        bs = d + add;
        best = { info: s.info, d, x: s.ax + s.ux * t, y: s.ay + s.uy * t };
      }
    }
    return best;
  }
  async function snapTraffic() {
    const out = map && map.getSource("livesnap");
    if (!out || !prefs.traffic || !liveOn() || map.getZoom() < SNAP_Z - 0.3) return;
    // Work in short turns, so the map keeps moving smoothly meanwhile
    let t0 = performance.now();
    const z0 = map.getZoom();
    let gone = false;                                          // the map went somewhere else meanwhile: start again there
    const breathe = async () => {
      if (performance.now() - t0 > 8) { await new Promise((r) => setTimeout(r, 0)); t0 = performance.now(); }
      const c = map.getCenter();
      if (c.lng < area[0] || c.lat < area[1] || c.lng > area[2] || c.lat > area[3] || map.getZoom() < z0 - 0.7) gone = snapAgain = true;
      return gone;
    };
    const b = map.getBounds(), mx = (b.getEast() - b.getWest()) * 0.15, my = (b.getNorth() - b.getSouth()) * 0.15;
    const area = [b.getWest() - mx, b.getSouth() - my, b.getEast() + mx, b.getNorth() + my];
    const lon0 = area[0], lat0 = area[1], kx = 111320 * Math.cos(toRad(b.getCenter().lat)), ky = 110540;
    const W = (area[2] - area[0]) * kx, H = (area[3] - area[1]) * ky;
    const linesOf = (g) => !g ? [] : g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
    // Lines as metres from the corner of the area; null when wholly outside it
    const local = (c) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const p = c.map((q) => {
        const x = (q[0] - lon0) * kx, y = (q[1] - lat0) * ky;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        return [x, y];
      });
      return x1 < 0 || y1 < 0 || x0 > W || y0 > H ? null : p;
    };
    const flow = map.querySourceFeatures("livetraffic", { sourceLayer: "Traffic flow" });
    if (!flow.length) return;                                  // still loading: keep what is drawn
    const fg = new Map(), rg = new Map(), todo = [];
    for (const f of flow) {
      if (await breathe()) return;
      const p = f.properties, closed = p.road_closure != null, l = closed ? 0 : +p.traffic_level;
      if (!(l >= 0)) continue;
      const info = { cls: closed ? 3 : l < 0.45 ? 2 : l < 0.75 ? 1 : 0, both: p.traffic_road_coverage !== "one_side", left: !!p.left_hand_traffic };
      for (const line of linesOf(f.geometry)) {
        const c = local(line);
        if (c) for (let i = 0; i + 1 < c.length; i++) snapPut(fg, c[i][0], c[i][1], c[i + 1][0], c[i + 1][1], info);
      }
    }
    await new Promise((r) => setTimeout(r, 0)); t0 = performance.now();
    const roads = map.querySourceFeatures("omt", { sourceLayer: "transportation", filter: ["match", ["get", "class"], [...TRAFFIC_CLASSES], true, false] });
    if (!roads.length) return;
    for (const f of roads) {
      if (await breathe()) return;
      const p = f.properties, one = +p.oneway || 0, info = { one: !!one };
      for (const line of linesOf(f.geometry)) {
        const c = local(line);
        if (!c) continue;
        if (one === -1) c.reverse();
        for (let i = 0; i + 1 < c.length; i++) snapPut(rg, c[i][0], c[i][1], c[i + 1][0], c[i + 1][1], info);
        todo.push({ c, one: !!one, cls: p.class });
        if (!one) todo.push({ c: c.slice().reverse(), one: false, cls: p.class });
      }
    }
    // A traffic line for the whole road also counts the other way, but only if nothing better is near
    const flowBack = (i) => i.both ? 15 : -1, roadBack = (i) => i.one ? -1 : 0;
    const ll = (x, y) => [lon0 + x / kx, lat0 + y / ky];
    const features = [];
    for (const rd of todo) {
      if (await breathe()) return;
      const pieces = [];
      for (let i = 0; i + 1 < rd.c.length; i++) {
        const [ax, ay] = rd.c[i], [bx, by] = rd.c[i + 1], len = Math.hypot(bx - ax, by - ay);
        if (!len || Math.max(ax, bx) < 0 || Math.max(ay, by) < 0 || Math.min(ax, bx) > W || Math.min(ay, by) > H) continue;
        const ux = (bx - ax) / len, uy = (by - ay) / len, n = Math.max(1, Math.ceil(len / 25)), st = len / n;
        for (let k = 0; k < n; k++) {
          const x = ax + ux * st * (k + 0.5), y = ay + uy * st * (k + 0.5);
          let hit = snapNear(fg, x, y, ux, uy, flowBack);
          // Does that traffic belong to another road nearer to it (a street beside the highway)?
          if (hit && hit.d > 8) {
            const own = snapNear(rg, hit.x, hit.y, ux, uy, roadBack);
            if (own && own.d + 8 < hit.d) hit = null;
          }
          pieces.push({ ax: ax + ux * st * k, ay: ay + uy * st * k, bx: ax + ux * st * (k + 1), by: ay + uy * st * (k + 1),
                        len: st, cls: hit ? hit.info.cls : -1, left: !!hit && hit.info.left });
        }
      }
      // Close small holes (junctions, where TomTom's line bends away for a moment)
      for (let i = 1; i < pieces.length; i++) {
        if (pieces[i].cls >= 0) continue;
        let j = i, gap = 0;
        while (j < pieces.length && pieces[j].cls < 0) gap += pieces[j++].len;
        if (pieces[i - 1].cls >= 0 && j < pieces.length && gap <= 120) for (let k = i; k < j; k++) { pieces[k].cls = pieces[i - 1].cls; pieces[k].left = pieces[i - 1].left; }
        i = j;
      }
      const quiet = rd.cls === "minor" || rd.cls === "street"; // side streets only show when busy
      let run = null, ex = NaN, ey = NaN;
      for (const p of pieces) {
        if (p.cls < 0 || (quiet && p.cls === 0)) { run = null; continue; }
        const joined = Math.abs(p.ax - ex) < 0.5 && Math.abs(p.ay - ey) < 0.5;
        ex = p.bx; ey = p.by;
        if (run && joined && run.properties.cls === p.cls) { run.geometry.coordinates.push(ll(p.bx, p.by)); continue; }
        run = { type: "Feature", properties: { cls: p.cls, class: rd.cls, side: rd.one ? 0 : p.left ? -1 : 1 },
                geometry: { type: "LineString", coordinates: [ll(p.ax, p.ay), ll(p.bx, p.by)] } };
        features.push(run);
      }
    }
    if (map.getSource("livesnap") !== out) return;
    snapArea = area;
    out.setData({ type: "FeatureCollection", features });
  }
  function trafficUnder(grids, m, br) {
    const gx = Math.floor(m[0] / TC), gy = Math.floor(m[1] / TC);
    const kx = 111320 * Math.cos(toRad(m[1])), ky = 110540;
    let best = null, bd = 18;
    for (const grid of grids) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const list = grid.get((gx + dx) + ":" + (gy + dy));
      if (!list) continue;
      for (const s of list) {
        const ax = (s.a[0] - m[0]) * kx, ay = (s.a[1] - m[1]) * ky;
        const vx = (s.b[0] - s.a[0]) * kx, vy = (s.b[1] - s.a[1]) * ky, L2 = vx * vx + vy * vy;
        if (!L2) continue;
        const t = Math.max(0, Math.min(1, -(ax * vx + ay * vy) / L2));
        const d = Math.hypot(ax + vx * t, ay + vy * t);
        if (d >= bd) continue;
        let diff = Math.abs((((Math.atan2(vx, vy) * 180 / Math.PI) - br) % 360 + 540) % 360 - 180);
        if (s.both) diff = Math.min(diff, 180 - diff);
        if (diff > 40) continue;
        bd = d; best = s;
      }
    }
    return best;
  }
  // Each 40 m of the route: where it is, its traffic (-1 unknown, 0 moving, 1 busy, 2 slow, 3 closed)
  // and how many extra seconds the traffic adds there
  function matchRouteTraffic(r, grid) {
    const c = r.geometry && r.geometry.coordinates;
    if (!c || c.length < 2) return null;
    const ann = r.legs && r.legs[0] && r.legs[0].annotation && r.legs[0].annotation.duration;
    const s = [];
    let along = 0;
    for (let i = 0; i + 1 < c.length; i++) {
      const a = c[i], b = c[i + 1], len = distanceM(a, b);
      if (!len) continue;
      const br = bearingDeg(a, b);
      const secs = ann && ann[i] != null ? ann[i] : r.duration * len / (r.distance || 1);
      const n = Math.max(1, Math.ceil(len / 40));
      for (let k = 0; k < n; k++) {
        const p0 = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n];
        const p1 = [a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n];
        const hit = grid && grid.length ? trafficUnder(grid, [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2], br) : null;
        let cls = -1, x = 0;
        if (hit) {
          cls = hit.closed ? 3 : hit.l < 0.45 ? 2 : hit.l < 0.75 ? 1 : 0;
          const lv = hit.closed ? 0.15 : Math.max(0.2, Math.min(1, hit.l));
          if (lv < 0.9) x = (secs / n) * (1 / lv - 1);
        }
        s.push({ p0, p1, a: along, len: len / n, cls, x });
        along += len / n;
      }
    }
    return s;
  }
  // Keep what we already knew for the parts of the route that are off screen now
  function setRouteTraffic(r, grid) {
    const fresh = matchRouteTraffic(r, grid);
    if (!fresh) return false;
    const old = r.live && r.live.s.length === fresh.length ? r.live.s : null;
    let seen = 0, total = 0, extra = 0, sig = "";
    fresh.forEach((p, i) => {
      if (p.cls < 0 && old && old[i].cls >= 0) { p.cls = old[i].cls; p.x = old[i].x; }
      total += p.len;
      if (p.cls >= 0) { seen += p.len; extra += p.x; }
      sig += p.cls > 0 ? p.cls : "";
    });
    const before = r.live ? r.live.sig + "|" + r.liveSecs : "";
    r.live = { s: fresh, extra, cover: total ? seen / total : 0, sig: sig.length + ":" + sig.slice(0, 400) };
    // Only trusted once we can see at least a third of the route
    const secs = r.live.cover >= 0.3 ? Math.round(r.duration + extra) : null;
    r.liveSecs = secs == null ? null : (r.liveSecs != null && Math.abs(secs - r.liveSecs) < 30 ? r.liveSecs : secs);
    return before !== r.live.sig + "|" + r.liveSecs;
  }
  let rtTimer = 0, rtLast = 0;
  function refreshRouteTraffic(fromTiles) {
    if (!needTrafficFeed()) return;
    // While driving, once every 20 seconds is plenty
    if (nav.on && !fromTiles && Date.now() - rtLast < 20000) return;
    clearTimeout(rtTimer);
    rtTimer = setTimeout(computeRouteTraffic, 400);
  }
  function roadResults() {
    return ["car", "moto"].map((m) => route.results[m]).filter((res) => res && res.state === "ok" && res.routes);
  }
  function computeRouteTraffic() {
    if (!needTrafficFeed()) return;
    rtLast = Date.now();
    const routes = nav.on ? (nav.r ? [nav.r] : [])
      : roadResults().flatMap((res) => res.routes);
    wantAlongTiles(routes);
    const grid = [liveSegments(), alongGrid()].filter(Boolean);
    if (!grid.length) return;
    let changed = false;
    if (nav.on) { if (nav.r) changed = setRouteTraffic(nav.r, grid); }
    else {
      // Drive and Motorbike both, so their times compare fairly whichever is picked
      roadResults().forEach((res) => res.routes.forEach((r) => { if (setRouteTraffic(r, grid)) changed = true; }));
    }
    if (!changed) return;
    drawRouteTraffic();
    if (nav.on) updateNavUi(); else { renderRoute(); drawBubbles(); }
  }
  function routeTrafficFC() {
    const features = [];
    let r = null;
    if (nav.on) r = !nav.arrived && byRoadMode(nav.mode) ? nav.r : null;
    else if (route.open && !route.status && byRoadMode(route.mode)) {
      const res = route.results[route.mode];
      r = res && res.state === "ok" ? res.r : null;
    }
    if (!r || !r.live || !liveOn()) return { type: "FeatureCollection", features };
    const from = nav.on ? (nav.alongMode && nav.dispAlong != null ? nav.dispAlong - 2 : nav.along) : -1;
    let cur = null;
    r.live.s.forEach((p) => {
      if (p.a + p.len <= from || p.cls <= 0) { cur = null; return; }
      if (cur && cur.properties.cls === p.cls) cur.geometry.coordinates.push(p.p1);
      else {
        const start = nav.on && p.a < from ? pointAt(from) : p.p0;
        cur = { type: "Feature", properties: { cls: p.cls }, geometry: { type: "LineString", coordinates: [start, p.p1] } };
        features.push(cur);
      }
    });
    return { type: "FeatureCollection", features };
  }
  function drawRouteTraffic() {
    const src = map && map.getSource("route-traffic");
    if (src) src.setData(routeTrafficFC());
  }

  function onLiveTrafficError(e) {
    const err = (e && e.error) || {};
    const status = err.status || +((String(err.message || "").match(/\((\d{3})\)/) || [])[1]);
    if (!prefs.traffic || !navigator.onLine || /abort/i.test(String(e && e.error && e.error.message))) return;
    // 429: the month's free allowance is used up (one or two can also mean "too fast")
    if (status === 401 || status === 403 || (status === 429 && ++liveFull >= 8)) {
      if (liveBad) return;
      liveBad = true;
      renderTrafficText();
      showTraffic();
      if (status === 429) toast(tr("Live traffic has reached its free limit for now, so ElaGo! shows only your own drives."), 6000);
      else if (PUBLIC_SITE) toast(tr("Live traffic isn't available right now, so ElaGo! shows only your own drives."), 6000);   // a visitor can't fix a key
      else toast(tr("The TomTom traffic key wasn't accepted, so ElaGo! shows only your own drives. Check the key in config.js."), 6000);
      return;
    }
    if (status === 429) return;
    // Busy or down: say so now and then, keep trying
    if (Date.now() - liveWarnAt < 60000) return;
    liveWarnAt = Date.now();
    toast(tr("Live traffic isn't answering. Check your connection; ElaGo! keeps trying."), 4500);
  }
  // The Traffic switch explains where its lines come from
  function renderTrafficText() {
    const live = liveOn();
    $("tomtomCredit").hidden = !LIVE_URL;
    $("trafficSub").textContent = live ? tr("Live traffic on every road, from TomTom") : tr("Thin coloured lines on the roads you've driven");
    $("trafficNote").textContent = live
      ? tr("Live traffic comes from TomTom: it sees which part of the map you're looking at, never your GPS position. Your own drives still improve arrival times and stay on this device.")
      : tr("Traffic is made only from your own GPS while you drive with ElaGo!, and stays on this device. Live traffic from other drivers would need a company collecting everyone's location, so ElaGo! doesn't have it.");
  }

  /* ---------- Navigate: turn-by-turn guidance ---------- */

  const NAV_MODES = {
    // off: metres from the route before you count as off it; arrive: metres from the end;
    // say: when to speak (far, near, now); then: show the turn after next within this distance
    foot: { off: 30, arrive: 18, say: [150, 40, 12], then: 80 },
    bike: { off: 35, arrive: 25, say: [300, 80, 18], then: 120 },
    moto: { off: 40, arrive: 30, say: [700, 220, 40], then: 280 },
    car:  { off: 45, arrive: 35, say: [800, 250, 45], then: 300 }
  };
  const nav = {
    on: false, mode: null, dest: null, r: null, full: true,
    coords: [], cum: [], steps: [], total: 0, version: 0,
    along: 0, idx: 0, snap: null, onRoute: true,
    offCount: 0, lastReroute: 0, rerouting: false,
    spoken: new Set(), muted: false, arrived: false,
    follow: true, disp: null, target: null, bearing: 0, targetBearing: 0, zoom: 17, pitch: 55, cam: null, move: null,
    last: null, ema: null, wake: null, lostTimer: 0
  };

  const KY = 111320;
  // Nearest point on the route line to p, from segment "from" to "to"
  function nearestOnRoute(p, from, to, score) {
    const c = nav.coords;
    const kx = KY * Math.cos(toRad(p[1]));
    let best = null;
    for (let i = Math.max(0, from); i < Math.min(c.length - 1, to); i++) {
      const a = c[i], b = c[i + 1];
      const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * KY;
      const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * KY;
      const L = dx * dx + dy * dy;
      let t = L ? -(ax * dx + ay * dy) / L : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const x = ax + dx * t, y = ay + dy * t;
      const d = Math.sqrt(x * x + y * y);
      const along = nav.cum[i] + (nav.cum[i + 1] - nav.cum[i]) * t;
      const s = score ? score(d, along) : d;
      if (!best || s < best.s) best = { s, d, i, t, along, point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
    }
    return best;
  }
  // Roads drawn on the map near a point, for keeping the arrow on the road you're on
  const SNAP_LAYERS = ["road-motorway", "road-major", "road-minor", "road-path", "road-tunnel"];
  const DRIVE_ROADS = ["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "street", "service"];
  const SNAP_CLASSES = {
    car: DRIVE_ROADS, moto: DRIVE_ROADS,
    bike: ["trunk", "primary", "secondary", "tertiary", "minor", "street", "service", "path", "track"],
    foot: ["primary", "secondary", "tertiary", "minor", "street", "service", "path", "track"]
  };
  function roadCandidates(p, radius, mode) {
    if (!map || !styleReady()) return [];
    const layers = SNAP_LAYERS.filter((id) => map.getLayer(id));
    if (!layers.length) return [];
    const pt = map.project(p);
    const mpp = 40075016.686 * Math.cos(toRad(p[1])) / (512 * Math.pow(2, map.getZoom()));
    const r = Math.min(500, (radius / mpp) * (1 + map.getPitch() / 30));
    let feats;
    try { feats = map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers }); } catch (e) { return []; }
    const ok = SNAP_CLASSES[mode] || DRIVE_ROADS;
    const kx = KY * Math.cos(toRad(p[1]));
    const out = [];
    for (const f of feats) {
      if (!ok.includes(f.properties.class)) continue;
      const g = f.geometry;
      const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
      for (const c of lines) {
        for (let i = 0; i < c.length - 1; i++) {
          const a = c[i], b = c[i + 1];
          const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * KY;
          const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * KY;
          const L = dx * dx + dy * dy;
          let u = L ? -(ax * dx + ay * dy) / L : 0;
          u = u < 0 ? 0 : u > 1 ? 1 : u;
          const d = Math.hypot(ax + dx * u, ay + dy * u);
          if (d > radius || !L) continue;
          out.push({ d, point: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], bearing: bearingDeg(a, b) });
        }
      }
    }
    return out;
  }
  function movePoint(p, deg, m) {
    const kx = KY * Math.cos(toRad(p[1]));
    return [p[0] + Math.sin(toRad(deg)) * m / kx, p[1] + Math.cos(toRad(deg)) * m / KY];
  }
  // Off the purple line, the arrow sits on the nearest road that fits the way you're moving.
  // It stays on that road through GPS wobble, and only moves to another road once
  // three readings in a row say you're really on it. Never snaps further than 60 m.
  function snapToRoad(fix) {
    const p = [fix.lon, fix.lat];
    const radius = Math.min(60, Math.max(20, (fix.acc || 20) * 1.2));
    const cands = roadCandidates(p, radius, nav.mode);
    if (!cands.length) { nav.roadSnap = null; nav.roadSwitch = 0; return null; }
    const moving = (fix.speed || 0) > 2 && fix.course != null && !isNaN(fix.course);
    const now = fix.t || Date.now();
    const prev = nav.roadSnap && now - nav.roadSnap.t < 8000 ? nav.roadSnap : null;
    const pred = prev ? (moving ? movePoint(prev.point, fix.course, fix.speed * (now - prev.t) / 1000) : prev.point) : null;
    cands.forEach((c) => {
      let s = c.d;
      if (moving) { const a = Math.abs(angleDiff(c.bearing, fix.course)); s += (Math.min(a, 180 - a) / 90) * 25; }
      c.s = s;
    });
    cands.sort((a, b) => a.s - b.s);
    let pick = cands[0];
    if (pred) {
      const stay = cands.find((c) => distanceM(c.point, pred) <= 15 + Math.min(fix.acc || 0, 30) * 0.3);
      if (stay && stay !== pick && distanceM(stay.point, pick.point) > 8) {
        nav.roadSwitch = (nav.roadSwitch || 0) + 1;
        if (nav.roadSwitch < 3) pick = stay; else nav.roadSwitch = 0;
      } else nav.roadSwitch = 0;
    }
    // Point the arrow along the road, the way you're going
    let bearing = pick.bearing;
    const facing = moving ? fix.course : nav.targetBearing;
    if (Math.abs(angleDiff(bearing, facing)) > 90) bearing = (bearing + 180) % 360;
    nav.roadSnap = { point: pick.point, t: now, bearing, d: pick.d, name: roadNameNear(pick.point, bearing) };
    return nav.roadSnap;
  }

  function pointAt(along) {
    const cum = nav.cum, c = nav.coords;
    if (along <= 0) return c[0].slice();
    if (along >= nav.total) return c[c.length - 1].slice();
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= along) lo = mid; else hi = mid; }
    const seg = cum[hi] - cum[lo] || 1, t = (along - cum[lo]) / seg;
    return [c[lo][0] + (c[hi][0] - c[lo][0]) * t, c[lo][1] + (c[hi][1] - c[lo][1]) * t];
  }
  function bearingDeg(a, b) {
    const y = Math.sin(toRad(b[0] - a[0])) * Math.cos(toRad(b[1]));
    const x = Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) - Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(toRad(b[0] - a[0]));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  // Direction of the route just ahead, so the map turns before the bend, not after
  function routeBearingAt(along) {
    const a = pointAt(Math.max(0, along - 5)), b = pointAt(Math.min(nav.total, along + 25));
    return distanceM(a, b) > 2 ? bearingDeg(a, b) : nav.bearing;
  }

  function loadNavRoute(r, full) {
    keepTrail();                       // while the old route is still here
    nav.r = r;
    nav.full = full !== false;
    nav.coords = r.geometry.coordinates;
    nav.cum = [0];
    for (let i = 1; i < nav.coords.length; i++) nav.cum.push(nav.cum[i - 1] + distanceM(nav.coords[i - 1], nav.coords[i]));
    nav.total = nav.cum[nav.cum.length - 1] || 0;
    // Where each turn sits along the route
    nav.steps = [];
    let from = 0;
    (r.legs || []).forEach((leg) => (leg.steps || []).forEach((st) => {
      const loc = st.maneuver && st.maneuver.location;
      const hit = loc ? nearestOnRoute(loc, from, from + 4000, (d) => d) : null;
      if (hit) from = hit.i;
      nav.steps.push({ st, along: hit ? hit.along : 0 });
    }));
    nav.along = 0; nav.idx = 0; nav.snap = null; nav.onRoute = true; nav.alongMode = false; nav.dispAlong = null;
    nav.offCount = 0; nav.spoken = new Set(); nav.last = null; nav.turnDone = -1;
    nav.version++;
    rtLast = 0;
    refreshRouteTraffic(false);        // a new route: its traffic right away, not at the next 20 second check
  }

  // Turn words
  // Whole sentences, so every language can put the words in its own order
  const COMPASS = [tr("north"), tr("north-east"), tr("east"), tr("south-east"), tr("south"), tr("south-west"), tr("west"), tr("north-west")];
  function compass(deg) { return COMPASS[Math.round(deg / 45) % 8]; }
  const ROUND_EXIT = [tr("At the roundabout, take the first exit"), tr("At the roundabout, take the second exit"),
    tr("At the roundabout, take the third exit"), tr("At the roundabout, take the fourth exit"),
    tr("At the roundabout, take the fifth exit"), tr("At the roundabout, take the sixth exit")];
  const TURN = { "left": tr("Turn left"), "right": tr("Turn right"), "slight left": tr("Turn slightly left"),
    "slight right": tr("Turn slightly right"), "sharp left": tr("Turn sharp left"), "sharp right": tr("Turn sharp right"),
    "uturn": tr("Make a U-turn"), "straight": tr("Go straight") };
  const BY_SIDE = (side, left, right, neither) => (side === "left" ? left : side === "right" ? right : neither);
  function roadOf(st) {
    if (st.name && st.ref && !st.name.includes(st.ref)) return st.name + " (" + st.ref.split(";")[0] + ")";
    return st.name || (st.ref ? st.ref.split(";")[0] : "");
  }
  // Road names as a voice should say them: "Jln Ampang" becomes "Jalan Ampang",
  // "Main St" becomes "Main Street", and road codes in brackets are left out.
  const ABBR = [
    [/^(jln|jl)\.?$/i, "Jalan"], [/^lrg\.?$/i, "Lorong"], [/^lbh\.?$/i, "Lebuh"], [/^lbhraya\.?$/i, "Lebuhraya"],
    [/^tmn\.?$/i, "Taman"], [/^(psn|psrn)\.?$/i, "Persiaran"], [/^(kg|kpg)\.?$/i, "Kampung"], [/^bdr\.?$/i, "Bandar"],
    [/^bkt\.?$/i, "Bukit"], [/^sg\.?$/i, "Sungai"], [/^lbr\.?$/i, "Lebuhraya"],
    [/^rd\.?$/i, "Road"], [/^(ave|av)\.?$/i, "Avenue"], [/^blvd\.?$/i, "Boulevard"], [/^hwy\.?$/i, "Highway"],
    [/^(expy|expwy)\.?$/i, "Expressway"], [/^ln\.?$/i, "Lane"], [/^pkwy\.?$/i, "Parkway"], [/^sq\.?$/i, "Square"],
    [/^cres\.?$/i, "Crescent"], [/^ct\.?$/i, "Court"]
  ];
  function speakableRoad(st) {
    let name = st.name || (st.ref ? st.ref.split(";")[0] : "");
    const words = name.split(/\s+/).filter(Boolean);
    return words.map((w, i) => {
      for (const [re, full] of ABBR) if (re.test(w)) return full;
      // "St" and "Dr" are Street and Drive at the end of a name, Saint and Doctor before a name
      const last = i === words.length - 1;
      if (/^st\.?$/i.test(w)) return last ? "Street" : "Saint";
      if (/^dr\.?$/i.test(w)) return last ? "Drive" : "Doctor";
      return w;
    }).join(" ");
  }
  // opts.short: no road name (the reminder close to the turn) · opts.spoken: the road as said aloud
  function instruction(st, isLast, opts) {
    opts = opts || {};
    const m = st.maneuver || {};
    const mod = m.modifier || "";
    const road = opts.short ? "" : opts.spoken ? speakableRoad(st) : roadOf(st);
    const place = opts.short ? "" : st.destinations ? st.destinations.split(",")[0] : "";
    const side = mod.includes("left") ? "left" : mod.includes("right") ? "right" : "";
    const turnWord = TURN[mod] || tr("Continue");
    // "Turn left onto Jalan Ampang", "Take the exit towards KLIA"
    const onto = (action) => (road ? tr("{action} onto {road}", { action, road }) : action);
    const ontoOr = (action) => (road ? onto(action) : place ? tr("{action} towards {place}", { action, place }) : action);
    switch (m.type) {
      case "depart": {
        const direction = compass(m.bearing_after || 0);
        return road ? tr("Head {direction} on {road}", { direction, road }) : tr("Head {direction}", { direction });
      }
      case "arrive": {
        if (isLast === false) return tr("Arrive at your stop");
        const to = nav.dest ? nav.dest.name : tr("your destination");
        return BY_SIDE(side, tr("Arrive at {place}, on the left", { place: to }), tr("Arrive at {place}, on the right", { place: to }),
          tr("Arrive at {place}", { place: to }));
      }
      case "turn": return onto(turnWord);
      case "end of road": return onto(BY_SIDE(side, tr("At the end of the road, turn left"), tr("At the end of the road, turn right"), tr("At the end of the road, continue")));
      case "new name": return onto(tr("Continue"));
      case "continue":
        return onto(mod === "uturn" ? tr("Make a U-turn") : mod && mod !== "straight" ? BY_SIDE(side, tr("Keep left"), tr("Keep right"), tr("Continue straight")) : tr("Continue straight"));
      case "merge": return onto(BY_SIDE(side, tr("Merge left"), tr("Merge right"), tr("Merge")));
      case "on ramp": return ontoOr(BY_SIDE(side, tr("Take the ramp on the left"), tr("Take the ramp on the right"), tr("Take the ramp")));
      case "off ramp": return ontoOr(BY_SIDE(side, tr("Take the exit on the left"), tr("Take the exit on the right"), tr("Take the exit")));
      case "fork": return ontoOr(BY_SIDE(side, tr("Keep left at the fork"), tr("Keep right at the fork"), tr("Keep straight at the fork")));
      case "roundabout": case "rotary": {
        const n = m.exit || 1;
        return onto(ROUND_EXIT[n - 1] || tr("At the roundabout, take exit {n}", { n }));
      }
      case "roundabout turn": return onto(BY_SIDE(side, tr("At the roundabout, turn left"), tr("At the roundabout, turn right"), tr("At the roundabout, continue straight")));
      case "exit roundabout": case "exit rotary": return onto(tr("Leave the roundabout"));
      default: return onto(mod && mod !== "straight" ? turnWord : tr("Continue"));
    }
  }
  // The first words of a trip: sometimes the compass direction, sometimes the first road before your first turn
  function startWords() {
    const first = nav.steps[0] && nav.steps[0].st;
    let road = "";
    for (let i = 0; i < nav.steps.length && !road; i++) {
      const st = nav.steps[i].st, m = st.maneuver || {};
      const same = m.type === "depart" || m.type === "new name" || (m.type === "continue" && (!m.modifier || m.modifier === "straight"));
      if (!same) break;                                   // the first turn
      road = speakableRoad(st);
    }
    if (road && Math.random() < 0.5) return tr("Head towards {road}", { road });
    const b = first && first.maneuver ? first.maneuver.bearing_after : null;
    const next = nav.cum.findIndex((d) => d > 15);        // no direction on record: from the line itself
    const deg = b != null ? b : nav.coords.length > 1 ? bearingDeg(nav.coords[0], nav.coords[next > 0 ? next : nav.coords.length - 1]) : 0;
    return tr("Head {direction}", { direction: compass((deg + 360) % 360) });
  }
  // Which side of the road people drive on here. The OSRM directions service answers "right" even
  // in Malaysia, so the phone's time zone decides (it follows the country you're in, also offline).
  const LEFT_ZONES = new RegExp("^(Australia/.+|Asia/(Kuala_Lumpur|Kuching|Singapore|Brunei|Jakarta|Pontianak|Makassar|Jayapura|Bangkok|Dili|" +
    "Hong_Kong|Maca[uo]|Tokyo|Kolkata|Calcutta|Karachi|Dhaka|Colombo|Kath?mandu|Thim[pb]hu|Nicosia|Famagusta)|" +
    "Indian/(Maldives|Mauritius|Mahe|Christmas|Cocos)|Europe/(London|Dublin|Belfast|Jersey|Guernsey|Isle_of_Man|Malta)|" +
    "Africa/(Johannesburg|Maseru|Mbabane|Gaborone|Harare|Lusaka|Blantyre|Maputo|Nairobi|Dar_es_Salaam|Kampala|Windhoek)|" +
    "Pacific/(Auckland|Chatham|Port_Moresby|Bougainville|Fiji|Guadalcanal|Tongatapu|Apia|Tarawa|Kiritimati|Nauru|Funafuti|Rarotonga|Niue|Norfolk)|" +
    "America/(Jamaica|Port_of_Spain|Barbados|Nassau|Guyana|Paramaribo|Cayman|Antigua|Dominica|Grenada|St_(Kitts|Lucia|Vincent|Thomas)|Tortola|Anguilla|Montserrat|Grand_Turk)|" +
    "Atlantic/(Bermuda|Stanley|St_Helena))$");
  const sideHere = { left: false, at: -1e9 };
  function drivesLeft(st) {
    if (st.driving_side === "left") return true;
    if (Date.now() - sideHere.at > 60000) {
      sideHere.at = Date.now();
      try { sideHere.left = LEFT_ZONES.test(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch (e) { sideHere.left = false; }
    }
    return sideHere.left;
  }

  const ARRIVE_BOX = "0 0 300 373";      // the arrival pin (t-arrive in index.html): the map pin's shape, in the banner's own colour
  function arrowFor(st) {
    const m = st.maneuver || {};
    const mod = m.modifier || "straight";
    const flip = mod.includes("right");
    if (m.type === "arrive") return { id: "t-arrive", flip: false };
    if (["roundabout", "rotary", "roundabout turn", "exit roundabout", "exit rotary"].includes(m.type)) return { id: "t-roundabout", flip: false };
    if (m.type === "merge") return { id: "t-merge", flip: false };
    if (mod === "uturn") return { id: "t-uturn", flip: drivesLeft(st) };   // driving on the left, you turn round to the right
    if (mod.startsWith("slight")) return { id: "t-slight", flip };
    if (mod.startsWith("sharp")) return { id: "t-sharp", flip };
    if (mod === "left" || mod === "right") return { id: "t-turn", flip };
    return { id: "t-straight", flip: false };
  }
  function setArrow(svgId, useId, st) {
    const a = arrowFor(st);
    $(useId).setAttribute("href", "#" + a.id);
    $(svgId).classList.toggle("flip", a.flip);
    $(svgId).setAttribute("viewBox", a.id === "t-arrive" ? ARRIVE_BOX : "0 0 24 24");
  }

  // Distances rounded the way people say them
  function navDistance(m) {
    if (useMiles()) {
      const ft = m * 3.28084;
      if (ft < 1000) return Math.max(10, Math.round(ft / (ft < 300 ? 10 : 50)) * (ft < 300 ? 10 : 50)) + " ft";
      const mi = m / 1609.344;
      return (mi < 10 ? mi.toFixed(1) : Math.round(mi)) + " mi";
    }
    if (m < 1000) return Math.max(5, Math.round(m / (m < 100 ? 5 : m < 300 ? 10 : 50)) * (m < 100 ? 5 : m < 300 ? 10 : 50)) + " m";
    const km = m / 1000;
    return (km < 10 ? km.toFixed(1) : Math.round(km)) + " km";
  }
  // Round numbers for the voice: "800 metres", not "783 metres"
  function niceDistance(m) {
    if (m >= 1000) return Math.round(m / 500) * 500;
    if (m >= 300) return Math.round(m / 100) * 100;
    if (m >= 100) return Math.round(m / 50) * 50;
    return Math.max(10, Math.round(m / 10) * 10);
  }
  // "200 metres", "1.5 kilometres", "1 mile": the way the voice should say it
  function spokenDistance(m) {
    const [num, unit] = navDistance(m).split(" ");
    const n = Number(num);
    const one = n === 1;
    const words = { m: one ? tr("{n} metre") : tr("{n} metres"), km: one ? tr("{n} kilometre") : tr("{n} kilometres"),
                    ft: tr("{n} feet"), mi: one ? tr("{n} mile") : tr("{n} miles") };
    return (words[unit] || "{n} " + unit).replace("{n}", n.toLocaleString(LOC, { maximumFractionDigits: 1 }));
  }

  /* ---------- Voice for spoken directions (Settings → Voice) ----------
     Elara's own voice (below) when your language has one; otherwise, or if you choose,
     a voice from the phone or computer: ElaGo! picks the nicest one, or the one you chose. */
  // Until you pick a voice ("auto"): Google's voice where the device has it (on Android the one Google Maps
  // speaks with, in Chrome on a computer "Google US English"), and Elara's own voice everywhere else
  // (iPhone, Safari, Firefox, Edge), so those all sound the same. "device" = you chose this device's voice.
  const voice = { rate: store.get("voiceRate", 1), uri: store.get("voice", "auto") };
  if (voice.uri === "cloud") voice.uri = "auto";              // the old Google voice setting
  const voiceBase = (v) => String(v.lang || "").toLowerCase().replace("_", "-").split("-")[0];
  function voicesForLanguage() {
    if (!("speechSynthesis" in window)) return [];
    const base = I18N.voice.toLowerCase().split("-")[0];
    return (speechSynthesis.getVoices() || []).filter((v) => voiceBase(v) === base);
  }
  // Automatic picks the voice closest to Chrome's "Google US English" on every device:
  // a Google voice first (on Android the phone's own voices are Google's), then a
  // natural-sounding one, a female voice, and the accent of your language's region (US for English).
  const FEMALE = /female|woman|aria|jenny|zira|samantha|ava|allison|susan|joanna|salli|kendra|kimberly|ivy|emma|michelle|sonia|libby|natasha|clara|nancy|sara|ana\b|catherine|karen|moira|tessa|victoria|fiona|serena|nicky|zoe|yasmin|amira|siti|damayanti|tingting|meijia|xiaoxiao|kyoko|nanami|lekha|swara|pallavi|elvira|paulina|monica|denise|amelie|audrey|luciana|francisca|joana/;
  const MALE = /\bmale|\bman\b|david|mark|guy|alex\b|daniel|fred|tom\b|aaron|christopher|eric|roger|ryan|steffan|davis|tony|jason|brian|rishi|thomas|jorge|diego|alvaro|henri|antoine|felipe|keita|yunxi|kangkang|maged|hemant|ravi|valluvar|osman|ardi/;
  const IS_ANDROID = /Android/i.test(navigator.userAgent);
  function voiceScore(v) {
    const n = v.name.toLowerCase();
    let s = 0;
    if (/google/.test(n) || (IS_ANDROID && !/microsoft|samsung/.test(n))) s += 6;
    if (/natural|neural|premium|enhanced|wavenet|online/.test(n)) s += 3;
    if (FEMALE.test(n)) s += 2;
    else if (MALE.test(n)) s -= 2;
    if (String(v.lang).toLowerCase().replace("_", "-") === I18N.voice.toLowerCase()) s += 3;
    if (/novelty|whisper|bad news|bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|zarvox|albert|bahh/.test(n)) s -= 10; // Apple's joke voices
    if (v.default) s += 1;
    return s;
  }
  function chosenVoice() {
    const list = voicesForLanguage();
    if (voice.uri) { const v = list.find((x) => x.voiceURI === voice.uri); if (v) return v; }
    return list.slice().sort((a, b) => voiceScore(b) - voiceScore(a))[0] || null;
  }
  const shortVoiceName = (v) => v.name.replace(/^(Microsoft|Google|Apple)\s+/i, "").replace(/\s*[-–]\s*.*$/, "").replace(/\s*\(.*\)$/, "");

  const talk = { queued: null, timer: 0 };
  function isTalking() {
    if ("speechSynthesis" in window && (speechSynthesis.speaking || speechSynthesis.pending)) return true;
    if (own.src || Date.now() < own.speaking) return true; // Elara's voice is speaking, or about to
    return !!ask.rec;                                         // listening to your question
  }
  // opts.alert: still said in Alerts only · opts.urgent: may cut in after a short wait
  function speak(text, force, opts) {
    opts = opts || {};
    if (!force && nav.on && nav.sound === "off" && !opts.always) return;
    if (!force && nav.on && nav.sound === "alerts" && !opts.alert) return;
    if (force || !isTalking()) { talkNow(text); return; }
    talk.queued = { text, at: Date.now(), urgent: !!opts.urgent };
    if (!talk.timer) talk.timer = setInterval(runTalkQueue, 150);
  }
  function runTalkQueue() {
    const q = talk.queued;
    if (!q) { clearInterval(talk.timer); talk.timer = 0; return; }
    const age = Date.now() - q.at;
    if (!isTalking() || (q.urgent && age > 1200 && Date.now() > (talk.startUntil || 0))) {
      talk.queued = null;
      if (q.urgent || age < 6000) talkNow(q.text); // an old, unimportant message is dropped
    }
  }
  function talkNow(text) {
    stopSpeech(true);
    if (ownWanted()) {
      const ctx = own.ctx;
      if (own.state === "ready" && ctx && ctx.state === "running") { speakOwn(text); return; }
      if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
      ownStart();                         // first time: Elara's voice downloads in the background
    }
    speakDevice(text);
  }
  function stopSpeech(keepQueue) {
    if (!keepQueue) talk.queued = null;
    ownStop();
    try { if ("speechSynthesis" in window) speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  }

  /* ElaGo!'s own voice: Elara's voice, used for her answers and the spoken directions.
     The same voice on every phone and computer. It is a free Piper voice, downloaded once
     for your language (only the voice file is requested, nothing about you is sent) and kept
     on the device, so after that it works without internet. Sentences are made on the device,
     in the background (voice/voice-worker.js). Until the voice is ready, or if it can't be
     downloaded, the device's own voice speaks instead, so directions are never silent. */
  const own = { worker: null, file: "", state: "off", got: 0, total: 0, announced: false, warned: false, retryAt: 0,
                cache: new Map(), jobs: [], busy: null, seq: 0, ctx: null, src: null, speaking: 0, renderAt: 0 };
  function ownModel() {
    const m = CFG.voiceModels && CFG.voiceModels[I18N.code];
    if (!m || !CFG.voiceUrl) return null;
    return typeof m === "string" ? { file: m } : m;
  }
  const ownSupported = () => typeof Worker === "function" && typeof WebAssembly === "object" && "caches" in window &&
    !!(window.AudioContext || window.webkitAudioContext) && typeof BigInt64Array === "function";
  const ownPitch = () => { const p = ownModel() && ownModel().pitch; return p > 0.8 && p < 1.3 ? p : 1; };
  const ownAvailable = () => !!ownModel() && ownSupported();
  // The device has a voice for this language. While its voice list is still loading (the first few
  // seconds), assume it does; a browser that still lists no voices after that has none.
  const voiceListFrom = Date.now();
  const deviceSpeaks = () => {
    if (!("speechSynthesis" in window)) return false;
    if (!(speechSynthesis.getVoices() || []).length) return Date.now() - voiceListFrom < 4000;
    return voicesForLanguage().length > 0;
  };
  // Google's voice is on this device. Only Android and Chrome have it; Chrome needs a moment to list it.
  const googleSpeaks = () => deviceSpeaks() && (IS_ANDROID || (/Chrome\//.test(navigator.userAgent) &&
    (!speechSynthesis.getVoices().length || voicesForLanguage().some((v) => /google/i.test(v.name)))));
  // Elara's own voice: chosen, or nothing chosen and no Google voice, or no voice at all for this language
  const ownWanted = () => !window.__elagoCarOn && ownAvailable() && (voice.uri === "" || voice.uri === "elara" ||
    (voice.uri === "auto" && !googleSpeaks()) || (voice.uri === "device" && !deviceSpeaks()));
  const ownSize = () => tr("{n} MB", { n: ((ownModel() && ownModel().mb) || 65) + 30 });   // the voice, plus the speech engine

  function ownStart() {
    const m = ownModel();
    if (!m || !ownSupported()) return;
    const url = CFG.voiceUrl + m.file;
    if (own.worker && own.file === url) return;
    if (!own.worker && Date.now() < own.retryAt) return;
    if (own.worker) own.worker.terminate();
    own.cache.clear(); own.jobs = []; own.busy = null;
    own.file = url; own.state = "loading"; own.got = 0; own.total = 0;
    let w;
    try { w = new Worker("voice/voice-worker.js"); } catch (e) { ownFailed(null); return; }
    own.worker = w;
    w.onmessage = (e) => ownMessage(w, e.data);
    w.onerror = () => { if (w === own.worker) ownFailed(w); };
    w.postMessage({ type: "load", model: url, espeak: m.espeak, speaker: m.speaker || 0 });
    renderVoices();
  }
  function ownMessage(w, m) {
    if (w !== own.worker) return;
    if (m.type === "progress") {
      own.got = m.got; own.total = m.total;
      if (!own.announced) {
        own.announced = true;
        toast(tr("Downloading Elara's voice ({size}, once). Until it's ready, this device's voice speaks.", { size: ownSize() }), 6000);
      }
      if (Date.now() - own.renderAt > 700) { own.renderAt = Date.now(); renderVoices(); }
    } else if (m.type === "ready") {
      own.state = "ready";
      store.set("ownVoice", own.file);
      renderVoices();
      if (own.announced) toast(tr("Elara's voice is ready. It sounds the same on every device, even offline."), 4500);
      ownPump();
    } else if (m.type === "audio") {
      const job = own.busy;
      own.busy = null;
      if (job) job.done(m.pcm, m.rate);
      ownPump();
    } else if (m.type === "error") {
      if (m.phase === "load") { ownFailed(w); return; }
      const job = own.busy;
      own.busy = null;
      if (job) job.fail();
      ownPump();
    }
  }
  // Couldn't download or start: the device's voice speaks, and ElaGo! tries again in a while
  function ownFailed(w) {
    if (w) w.terminate();
    own.worker = null; own.state = "failed"; own.retryAt = Date.now() + 90000;
    own.jobs.forEach((j) => j.fail()); own.jobs = []; own.busy = null;
    renderVoices();
    if (!own.warned) {
      own.warned = true;
      toast(navigator.onLine
        ? tr("Elara's voice couldn't be downloaded right now, so this device's voice speaks. ElaGo! tries again later.")
        : tr("Elara's voice downloads when you're online. Until then, this device's voice speaks."), 6000);
    }
  }
  function ownCtx() {
    if (!own.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      try { own.ctx = new AC(); } catch (e) { return null; }
    }
    if (own.ctx.state === "suspended") own.ctx.resume().catch(() => {});
    return own.ctx;
  }
  // A sentence → sound. Directions go before sentences made in advance.
  function ownSynth(text, prio) {
    const key = I18N.code + "|" + voice.rate + "|" + text;
    const hit = own.cache.get(key);
    if (hit) return Promise.resolve(hit);
    const same = own.jobs.find((j) => j.key === key) || (own.busy && own.busy.key === key ? own.busy : null);
    if (same) { same.prio = Math.max(same.prio, prio); return same.promise; }
    const job = { key, text, prio, at: performance.now() };
    job.promise = new Promise((resolve, reject) => {
      job.done = (pcm, rate) => {
        const ctx = ownCtx();
        if (!ctx) { reject(new Error("no audio")); return; }
        const buf = ctx.createBuffer(1, pcm.length, rate);
        buf.copyToChannel ? buf.copyToChannel(pcm, 0) : buf.getChannelData(0).set(pcm);
        own.cache.set(key, buf);
        if (own.cache.size > 60) own.cache.delete(own.cache.keys().next().value);
        resolve(buf);
      };
      job.fail = () => reject(new Error("voice"));
    });
    job.promise.catch(() => {});
    own.jobs.push(job);
    ownPump();
    return job.promise;
  }
  function ownPump() {
    if (own.state !== "ready" || own.busy || !own.jobs.length) return;
    own.jobs.sort((a, b) => b.prio - a.prio || a.at - b.at);
    const job = own.jobs.shift();
    own.busy = job;
    // Made a little slower, then played a little faster: same speed, lighter voice
    own.worker.postMessage({ type: "say", id: 1, text: job.text, rate: voice.rate / ownPitch() });
  }
  // Long answers are said sentence by sentence: the first one starts while the rest are made
  // (a long sentence is split at its commas, so speaking starts sooner)
  function sentencesOf(text) {
    const out = [];
    String(text).replace(/([.!?。！？])\s+/g, "$1\u0001").split("\u0001").map((x) => x.trim()).filter(Boolean).forEach((sen) => {
      if (sen.length <= 90) { out.push(sen); return; }
      let cur = "";
      sen.replace(/([,，、;])\s*/g, "$1\u0002").split("\u0002").filter(Boolean).forEach((part) => {
        if (cur && (cur + " " + part).length > 70) { out.push(cur); cur = part; } else cur = cur ? cur + " " + part : part;
      });
      if (cur) out.push(cur);
    });
    return out;
  }
  function speakOwn(text) {
    const my = ++own.seq;
    const parts = sentencesOf(text);
    own.speaking = Date.now() + 20000;
    const made = parts.map((p) => ownSynth(p, 3));
    (async () => {
      for (let i = 0; i < made.length; i++) {
        let buf;
        try { buf = await made[i]; } catch (e) {
          if (my === own.seq) { own.speaking = 0; speakDevice(parts.slice(i).join(" ")); }
          return;
        }
        if (my !== own.seq) return;
        await ownPlay(buf, my);
        if (my !== own.seq) return;
      }
      own.speaking = 0;
      iphoneSound("auto");
    })();
  }
  // iPhone: speak even with the ring switch on silent. Only while speaking, so the microphone works after.
  function iphoneSound(type) {
    try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) { /* older iPhone */ }
  }
  function ownPlay(buf, my) {
    return new Promise((resolve) => {
      const ctx = ownCtx();
      if (!ctx || my !== own.seq) { resolve(); return; }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = ownPitch();
      src.connect(ctx.destination);
      src.onended = () => { if (own.src === src) own.src = null; resolve(); };
      own.src = src;
      iphoneSound("playback");
      src.start();
    });
  }
  function ownStop() {
    own.seq++;
    own.speaking = 0;
    if (own.src) { try { own.src.stop(); } catch (e) { /* ignore */ } own.src = null; iphoneSound("auto"); }
  }
  // Make the next sentences early, so "Turn left now" plays without a wait
  function ownPrefetch(text) {
    if (!ownWanted() || own.state !== "ready" || !text) return;
    sentencesOf(text).forEach((p) => ownSynth(p, 1));
  }
  // Phones only play sound that a tap started: wake the sound up when you tap Go!, Test voice or Elara
  function unlockAudio() {
    if (!ownWanted()) return;
    ownCtx();
    ownStart();
  }
  // Voice already downloaded on this device: have it ready before anything is said
  function ownWarmUp() {
    const m = ownModel();
    if (ownWanted() && m && store.get("ownVoice", "") === CFG.voiceUrl + m.file) ownStart();
  }

  function speakDevice(text) {
    if (!("speechSynthesis" in window)) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      const v = chosenVoice();
      if (v) u.voice = v;
      u.lang = v ? v.lang : I18N.voice;
      u.rate = voice.rate;
      u.pitch = 1;
      speechSynthesis.speak(u);
    } catch (e) { /* no voice on this device */ }
  }

  function renderVoices() {
    const sel = $("voiceSelect");
    if (!sel) return;
    const note = $("voiceNote");
    const hasDevice = "speechSynthesis" in window;
    const list = hasDevice ? voicesForLanguage().sort((a, b) => voiceScore(b) - voiceScore(a)) : [];
    const best = chosenVoice();
    document.querySelectorAll("[data-rate]").forEach((b) =>
      b.setAttribute("aria-checked", String(Math.abs(+b.dataset.rate - voice.rate) < 0.01)));
    sel.innerHTML = "";
    if (ownAvailable()) {
      sel.disabled = false;
      sel.append(new Option(tr("Elara (same on every device)"), ""));
      if (hasDevice) sel.append(new Option(best ? tr("This device: automatic ({voice})", { voice: shortVoiceName(best) }) : tr("This device: automatic"), "device"));
      list.forEach((v) => sel.append(new Option(v.name + (v.localService ? "" : " · " + tr("online")), v.voiceURI)));
      sel.value = ownWanted() ? "" : list.some((v) => v.voiceURI === voice.uri) ? voice.uri : hasDevice ? "device" : "";
      if (ownWanted()) {
        note.textContent = own.state === "ready" ? tr("Elara's voice is made on this device and sounds the same everywhere, even offline.")
          : own.state === "loading" ? (own.total ? tr("Downloading Elara's voice: {percent}%. Until it's ready, this device's voice speaks.", { percent: Math.floor(100 * own.got / own.total) })
            : tr("Getting Elara's voice ready…"))
          : own.state === "failed" ? tr("Elara's voice couldn't be downloaded right now, so this device's voice speaks. ElaGo! tries again later.")
          : tr("Elara's voice downloads once ({size}) the first time ElaGo! speaks, then works without internet. Tap Test voice to get it now.", { size: ownSize() });
        $("menuVoiceValue").textContent = "Elara";
      } else {
        note.textContent = tr("Voices come from your phone or computer.");
        $("menuVoiceValue").textContent = best ? shortVoiceName(best) : tr("Automatic");
      }
      return;
    }
    if (!hasDevice) {
      sel.append(new Option(tr("Not available in this browser"), ""));
      sel.disabled = true;
      note.textContent = tr("This browser can't speak. Directions still show on screen.");
      $("menuVoiceValue").textContent = tr("Off");
      return;
    }
    sel.disabled = false;
    sel.append(new Option(best && (!voice.uri || voice.uri === "auto" || voice.uri === "device") ? tr("Automatic ({voice})", { voice: shortVoiceName(best) }) : tr("Automatic"), ""));
    list.forEach((v) => sel.append(new Option(v.name + (v.localService ? "" : " · " + tr("online")), v.voiceURI)));
    sel.value = list.some((v) => v.voiceURI === voice.uri) ? voice.uri : "";
    note.textContent = list.length
      ? (CFG.voiceModels && !CFG.voiceModels[I18N.code] && CFG.voiceUrl ? tr("Elara's own voice isn't available in {language} yet, so voices come from your phone or computer.", { language: I18N.lang.name })
        : tr("Voices come from your phone or computer."))
      : tr("No {language} voice on this device yet. Add one in your phone's text-to-speech settings.", { language: I18N.lang.name });
    $("menuVoiceValue").textContent = best ? shortVoiceName(best) : tr("Automatic");
  }
  function testVoice() {
    const line = tr("In {distance}, turn right onto {road}.", { distance: spokenDistance(200), road: "Jalan Ampang" });
    if (ownWanted()) {
      unlockAudio();
      if (own.state !== "ready") renderVoices();
      speak(line, true);
      return;
    }
    if (!("speechSynthesis" in window)) { toast(tr("This browser can't speak.")); return; }
    if (!voicesForLanguage().length) toast(tr("No {language} voice on this device yet. Add one in your phone's text-to-speech settings.", { language: I18N.lang.name }), 5000);
    speak(line, true);
  }

  function nextSteps() {
    const out = [];
    for (let k = 1; k < nav.steps.length; k++) {
      if (nav.steps[k].along > nav.along + 3) { out.push(k); if (out.length === 2) break; }
    }
    return out;
  }

  // Time left: what's left of this stretch plus every stretch after it,
  // adjusted for how fast you're actually going right now (driving only)
  function remainingSeconds() {
    const S = nav.steps;
    if (!S.length) return nav.r ? nav.r.duration * (1 - nav.along / (nav.total || 1)) : 0;
    let sec = 0;
    for (let j = 0; j < S.length; j++) {
      const a = S[j].along, b = j + 1 < S.length ? S[j + 1].along : nav.total;
      const dur = S[j].st.duration || 0;
      if (b <= nav.along) continue;
      if (a >= nav.along) sec += dur;
      else sec += dur * (b - nav.along) / ((b - a) || 1);
    }
    if (nav.mode === "car" && nav.ema != null) {
      const left = nav.total - nav.along;
      const near = sec * Math.min(1, 3000 / (left || 1)); // the next 3 km
      const pace = Math.min(1.25, Math.max(0.35, nav.ema));
      sec += near * (1 / pace - 1);
    }
    if (nav.r && nav.r.live) {
      const skip = nav.along + (nav.ema != null ? 3000 : 0);
      nav.r.live.s.forEach((p) => { if (p.cls >= 0 && p.a >= skip) sec += p.x; });
    }
    return Math.max(0, sec);
  }
  function stepSpeed(along) {
    for (let j = nav.steps.length - 1; j >= 0; j--) {
      if (nav.steps[j].along <= along) {
        const st = nav.steps[j].st;
        if (st.duration > 2 && st.distance > 20) return st.distance / st.duration;
        break;
      }
    }
    return nav.r && nav.r.duration ? nav.r.distance / nav.r.duration : null;
  }

  function startNav() {
    const sel = route.results[route.mode];
    if (!sel || sel.state !== "ok" || nav.on) return;
    if (!loc.fix) { toast(tr("Waiting for your position…")); return; }
    unlockAudio();
    saveTrip();

    nav.on = true;
    nav.mode = route.mode;
    nav.dest = route.dest;
    nav.arrived = false;
    nav.follow = true;
    nav.disp = null;
    nav.target = null;
    nav.ema = null;
    nav.via = null; nav.noTolls = false;
    nav.speedMs = (loc.fix && loc.fix.speed) || 0; nav.fixT = 0; nav.alongMode = false; nav.dispAlong = null; nav.glideVersion = -1;
    nav.nearTurn = false; nav.cam = null; nav.move = null;      // the camera glides in from where the map is now
    clearTimeout(turnOutTimer); turnOutTimer = 0;
    nav.sound = store.get("sound", store.get("muted", false) ? "off" : "on");
    setNavZoom();
    nav.bearing = map ? map.getBearing() : 0;
    resetTrail();
    loadNavRoute(sel.r, sel.full);
    nav.start = nav.coords[0];
    resetRoadAlerts();

    // The route's history step becomes the navigation's: Back no longer leaves by accident
    try { history.replaceState({ elagoNav: true }, ""); } catch (e) { /* ignore */ }

    closePanels();
    if (!$("searchSheet").hidden) closeSearch(true);
    document.body.classList.add("navigating");
    ["navBanner", "navBar", "navSide", "navSpeed"].forEach((id) => { $(id).hidden = false; });
    $("navArrive").hidden = true;
    $("navRecenter").hidden = true;
    nav.northUp = false;
    setNavMore(false);
    renderCompass();
    renderMute();
    renderMini();
    hideNotice("trip");
    setMoving(false);                 // a dot until you move
    meEl.classList.add("nav");
    if (meMarker && meMarker.setPitchAlignment) meMarker.setPitchAlignment("map"); // arrow lies on the road and moves with the map
    nav.signal = null;
    alignAvatar();
    if (VEHICLES.includes(getAvatar().shape)) load3d().then(show3d);
    updateAccuracyCircle();
    loc.following = false;
    loc.headingMode = false;
    setLocateState();
    nav.drawnKey = ""; nav.fetched = new Set();
    navDrawing(true);
    setTheme(wantedTheme());          // Day, Night, or by the sun where you are (Settings → Navigation map)
    clearInterval(nav.themeTimer);
    nav.themeTimer = setInterval(fadeToTheme, 60000);
    clearInterval(nav.aheadTimer);
    nav.aheadTimer = setInterval(fetchRoadAhead, 15000);
    applyMapPrefs();
    keepAwake();
    talk.startUntil = Date.now() + 6000;   // a turn right at the start waits until these words are finished
    speak(startWords() + ".");   // inside the tap, so phones allow speech
    updateLayout();
    clearInterval(nav.lostTimer);
    nav.lostTimer = setInterval(updateNavUi, 2000);
    if (!nav.full) reroute(loc.fix, true);   // long trip: get the detailed line first
    navOnFix(loc.fix);
  }

  // On phones the moving map is drawn a little lighter while navigating, so it glides instead of stuttering:
  // slightly less sharp, flat instead of on the globe (close up they look the same) and with fewer pins
  const FULL_SHARP = Math.min(window.devicePixelRatio || 1, document.documentElement.classList.contains("lite") ? 1.75 : 2);
  function navDrawing(on) {
    if (!map) return;
    if (styleReady()) window.ElagoStyle.setNavigating(map, on);
    if (isMobile) map.setPixelRatio(on ? Math.min(1.5, FULL_SHARP) : FULL_SHARP);
  }

  /* ---------- Navigating while you use something else ----------
     Computers (Chrome, Edge, Firefox): a mini window with the next turn stays on top of other programs. Browsers
     give a hidden page no GPS, but the mini window counts as visible, so it asks for the position instead.
     Phones: browsers pause websites in the background and nothing can change that. Directions pick up again
     the moment you come back, also when the phone has closed the page meanwhile.
     The Android app keeps navigating by itself (CarNavService). */
  const mini = {
    win: null, watch: null, hiddenAt: 0,
    can: () => "documentPictureInPicture" in window && !window.ElagoAndroid,
    async open() {
      if (!mini.can() || !nav.on) return;
      if (mini.win) { mini.close(); return; }
      let w;
      try { w = await window.documentPictureInPicture.requestWindow({ width: 360, height: 190 }); } catch (e) { return; }
      mini.win = w;
      const d = w.document, page = document.documentElement;
      d.documentElement.className = page.className; d.documentElement.lang = page.lang; d.documentElement.dir = page.dir;
      d.title = "ElaGo!";
      const css = d.createElement("link");
      css.rel = "stylesheet"; css.href = new URL("app.css", location.href).href;
      d.head.append(css);
      d.body.className = "mini-page";
      d.body.innerHTML = '<div class="mini"><div class="mini-top"><svg class="mini-arrow" aria-hidden="true"></svg><div><span class="mini-dist"></span><span class="mini-instr"></span></div></div>' +
        '<div class="mini-low"><span class="mini-eta"><strong></strong><span></span></span><button type="button" class="mini-sound"><svg viewBox="0 0 24 24" aria-hidden="true"></svg></button></div></div>';
      d.querySelector(".mini-sound").addEventListener("click", () => { $("navMute").click(); mini.update(); });
      try {
        mini.watch = w.navigator.geolocation.watchPosition((p) => { if (document.hidden) onPosition(p); }, () => {}, { enableHighAccuracy: true, maximumAge: 0 });
      } catch (e) { /* the page's own readings still work while you can see it */ }
      // A hidden page's own timers slow down: the mini window's don't
      w.setInterval(() => { if (document.hidden && talk.queued) runTalkQueue(); }, 200);
      w.setInterval(() => { if (document.hidden) updateNavUi(); }, 2000);
      w.addEventListener("pagehide", () => { if (mini.win === w) { mini.win = null; renderMini(); } });
      mini.update();
      renderMini();
      toast(tr("Directions stay on top while you use other programs. Keep this tab open."), 4500);
    },
    close() { const w = mini.win; mini.win = null; if (w) w.close(); renderMini(); },
    // The same words and arrow as the turn card
    update() {
      if (!mini.win) return;
      const q = (s) => mini.win.document.querySelector(s), put = (s, t) => { const el = q(s); if (el && el.textContent !== t) el.textContent = t; };
      const draw = (el, href) => { if (el.dataset.now !== href) { el.dataset.now = href; const sym = document.querySelector(href); el.innerHTML = sym ? sym.innerHTML : ""; } };
      draw(q(".mini-arrow"), nav.arrived ? "#i-pin-drop" : $("navArrowUse").getAttribute("href"));
      q(".mini-arrow").setAttribute("viewBox", nav.arrived ? "0 0 24 24" : $("navArrowUse").getAttribute("href") === "#t-arrive" ? "-12 -12 300 373" : "0 0 24 24");
      q(".mini-arrow").classList.toggle("flip", !nav.arrived && $("navArrow").classList.contains("flip"));
      put(".mini-dist", nav.arrived ? tr("You're here!") : $("navDist").textContent);
      put(".mini-instr", nav.arrived ? nav.dest.name : $("navInstr").textContent);
      put(".mini-eta strong", nav.arrived ? "" : $("navLeft").textContent);
      put(".mini-eta span", nav.arrived ? "" : $("navMeta").textContent);
      draw(q(".mini-sound svg"), $("navMuteIcon").getAttribute("href"));
      q(".mini-sound").setAttribute("aria-label", $("navMute").getAttribute("aria-label"));
    }
  };
  function renderMini() {
    $("navMini").hidden = !mini.can();
    $("navMini").setAttribute("aria-pressed", String(!!mini.win));
  }
  // Left the page and came back while navigating
  function navAway() {
    if (document.hidden) {
      mini.hiddenAt = Date.now();
      if (nav.on && !nav.arrived) keepTrip();
      return;
    }
    const away = mini.hiddenAt ? Date.now() - mini.hiddenAt : 0;
    mini.hiddenAt = 0;
    if (!nav.on || nav.arrived || window.ElagoAndroid || window.ElagoIOS) return;
    if (Date.now() - loc.lastFixAt > 4000) watchLocation();         // some phones don't start the GPS again by themselves
    if (isMobile && away > 8000) toast(tr("Phones pause websites in the background. Directions are running again."), 4500);
  }
  // The trip you're on, in case the phone closes the page while you're in another app
  function keepTrip() {
    const d = nav.dest;
    if (d) store.set("onTrip", { t: Date.now(), mode: nav.mode, to: { id: d.id, name: d.name, cls: d.cls, kind: d.kind, addr: d.addr, lon: d.lon, lat: d.lat, dropped: d.dropped } });
  }
  function offerTrip() {
    const o = store.get("onTrip", null);
    store.set("onTrip", null);
    if (!o || !o.to || !(Date.now() - o.t < 45 * 60000) || !isFinite(o.to.lon) || !isFinite(o.to.lat)) return;
    showNotice("trip", { icon: "i-directions", tone: "warn", title: tr("Continue your trip?"), text: tr("You were on the way to {place}.", { place: o.to.name }),
      action: { label: tr("Continue"), run: () => { hideNotice("trip"); openRoute(o.to, { mode: o.mode }); } } });
  }

  // Exit: back to the directions for the same place, from where you are now (like Google Maps).
  // toExplore (after arriving, or going somewhere else): back to the Explore screen.
  function endNav(toExplore) {
    if (!nav.on) return;
    nav.on = false;
    mini.close();
    store.set("onTrip", null);
    roadPill.set("");
    const backToRoute = !toExplore && route.open && !!route.dest;
    clearInterval(nav.lostTimer);
    clearInterval(nav.themeTimer);
    clearInterval(nav.aheadTimer);
    navDrawing(false);
    setTheme(wantedTheme());          // back to the Appearance setting
    stopSpeech();
    resetRoadAlerts();
    if (nav.wake) { nav.wake.release().catch(() => {}); nav.wake = null; }
    saveTraffic();
    saveStats();
    updateTurnArrow(null);
    document.body.classList.remove("navigating");
    // The explore screen fades back in
    document.body.classList.add("explore-in");
    setTimeout(() => document.body.classList.remove("explore-in"), 500);
    nav.via = null;
    if (!$("navAlong").hidden) closeAlong();
    if (ask.rec) finishListening(true);
    ["navBanner", "navBar", "navSide", "navArrive", "navSpeed", "navRecenter", "avatarSheet"].forEach((id) => { $(id).hidden = true; });
    setNavMore(false);
    clearTimeout(motion.timer);
    meEl.classList.remove("nav", "sig-left", "sig-right", "is-3d");
    nav.signal = null;
    alignAvatar();
    cancelAnimationFrame(av3.raf);
    if (map) map.triggerRepaint();
    const hadPlace = route.fromPlace;
    setTimeout(updateAccuracyCircle, 0);
    if (backToRoute) {
      // The navigation's history step becomes the directions' again: Back then closes them
      try { history.replaceState({ elagoRoute: true }, ""); } catch (e) { /* ignore */ }
    } else {
      closeRoute(true);
      if (hadPlace && place) closePlace();
      if (history.state && history.state.elagoNav) history.back();
    }
    applyMapPrefs();
    drawRoutes();
    scheduleHeading();
    if (backToRoute) {
      // Fresh routes from here; the map then shows the whole way, seen from above
      route.picked = true;
      route.fitted = null;
      renderRoute();
      requestAnimationFrame(updateLayout);
      if (map) map.easeTo({ pitch: 0, bearing: 0, duration: reduceMotion.matches ? 0 : 600 });
      requestRoutes();
      return;
    }
    if (map) {
      updateLayout();
      const pad = mapPadding();
      fly({ center: loc.fix ? [loc.fix.lon, loc.fix.lat] : map.getCenter(), zoom: Math.min(map.getZoom(), 16.5),
        pitch: 0, bearing: 0, padding: pad, duration: reduceMotion.matches ? 0 : 800 },
        () => { loc.following = !!loc.fix; setLocateState(); });
    }
  }

  async function keepAwake() {
    if (!("wakeLock" in navigator)) {
      toast(tr("Keep your screen on yourself: this browser can't stop it from sleeping."), 4000);
      return;
    }
    try {
      nav.wake = await navigator.wakeLock.request("screen");
      nav.wake.addEventListener("release", () => { nav.wake = null; });
    } catch (e) { /* battery saver or not allowed right now; we try again when you come back */ }
  }

  const SOUND_NEXT = { on: "alerts", alerts: "off", off: "on" };
  function soundLabel(s) {
    return s === "off" ? tr("Sound: muted") : s === "alerts" ? tr("Sound: alerts only") : tr("Sound: all directions");
  }
  function renderMute() {
    const s = nav.sound || "on";
    $("navMute").setAttribute("aria-pressed", String(s !== "on"));
    $("navMute").dataset.sound = s;
    $("navMute").setAttribute("aria-label", soundLabel(s) + ". " + tr("Tap to change"));
    $("navMuteIcon").setAttribute("href", s === "off" ? "#i-sound-off" : s === "alerts" ? "#i-sound-alert" : "#i-sound");
  }

  // The camera while navigating. nav-camera.js decides how close and how tilted (all its numbers are there):
  // by your speed, and closer near a turn. navCamTick moves the map; moving it by hand pauses that until Re-centre.
  const CAM = window.ElagoNavCam;
  let turnOutTimer = 0;
  function atTurn() {
    if (!nav.onRoute) return !!nav.nearTurn && nav.offCount < 3;   // a wobble keeps it; really off the route, your speed decides
    // Where the arrow is drawn, so it fits what you see and doesn't wait for the next GPS reading
    const at = nav.alongMode && nav.dispAlong != null ? nav.dispAlong : nav.along;
    if (at < nav.turnDone - 60) nav.turnDone = -1;                 // really back before it
    const reach = CAM.TUNE.turn.from + (nav.nearTurn ? CAM.TUNE.turn.slack : 0);           // GPS wobble at the edge doesn't zoom in and out
    let near = false;
    for (const s of nav.steps) {
      if (!isTurn(s.st.maneuver) || s.along <= nav.turnDone) continue;
      if (s.along <= at) nav.turnDone = s.along;                   // this one is behind you now
      else if (s.along - at <= reach) near = true;
    }
    return near;
  }
  // Runs with every GPS reading and every drawn frame
  function watchTurn() {
    const near = atTurn();
    if (near) {
      clearTimeout(turnOutTimer); turnOutTimer = 0;
      if (!nav.nearTurn) { nav.nearTurn = true; setNavZoom(); }
    } else if (nav.nearTurn && !turnOutTimer) {
      turnOutTimer = setTimeout(() => {
        turnOutTimer = 0;
        if (!nav.on || atTurn()) return;
        nav.nearTurn = false;
        setNavZoom();
        scheduleNavCam();
      }, CAM.TUNE.turn.afterMs);
    }
  }
  function setNavZoom() {
    const v = nav.onRoute || !loc.fix || loc.fix.speed == null ? nav.speedMs : loc.fix.speed;
    nav.cam = CAM.aim(nav.cam, { kmh: (v || 0) * 3.6, turn: nav.nearTurn, t: performance.now() });
    nav.zoom = nav.cam.zoom;
    nav.pitch = nav.cam.pitch;
  }

  // Every GPS reading while navigating
  function navOnFix(fix) {
    if (!nav.on || nav.arrived || !fix || !nav.coords.length) return;
    const M = NAV_MODES[nav.mode];
    const p = [fix.lon, fix.lat];
    // Prefer the part of the route just ahead of you
    const best = nearestOnRoute(p, nav.idx - 40, nav.coords.length, (d, along) =>
      d + (along < nav.along - 40 ? 30 : 0) + Math.max(0, along - nav.along - 400) * 0.03);
    if (!best) return;
    const tol = M.off + Math.min(fix.acc || 0, 40) * 0.5;
    nav.onRoute = best.d <= tol;
    // GPS wobble near the route keeps the arrow on the purple line. Only once you are
    // clearly away from it does the arrow move to the road you are really on.
    let road = null;
    const weak = (fix.acc || 0) > 60;
    if (nav.onRoute && weak && best.along > nav.along + 60) {
      // Near the route, but far ahead of where you were and only a rough reading:
      // most likely the reading is off, not you. Stay where you were on the route.
      nav.offCount = 0;
    } else if (nav.onRoute) {
      nav.offCount = 0;
      const prevAlong = nav.along;
      nav.along = Math.max(best.along, nav.along - 15);
      nav.idx = best.i;
      nav.snap = best.point;
      nav.roadSnap = { point: best.point, t: fix.t || Date.now(), bearing: routeBearingAt(nav.along), d: best.d };
      noteFixSpeed(prevAlong, fix);
      addTravelled(nav.along - prevAlong);
      recordPace(prevAlong, fix);
    } else {
      // A rough reading only counts when the route is outside even its whole range of error,
      // so wobble can't reroute you, but being truly somewhere else always does
      if (!weak || best.d - (fix.acc || 0) > M.off) nav.offCount++;
      nav.last = null;
      if (!road) road = snapToRoad(fix);
    }

    // On the route: on the purple line. Off it: on the road you're on (glides there, never jumps)
    nav.target = nav.onRoute ? nav.snap : road ? road.point : p;
    const h = currentHeading();
    nav.targetBearing = nav.onRoute ? routeBearingAt(nav.along) : road ? road.bearing : (h != null ? h : nav.targetBearing);
    watchTurn();
    setNavZoom();

    // Reached the stop on the way?
    if (nav.via && (distanceM(p, [nav.via.lon, nav.via.lat]) <= M.arrive * 2 ||
        (nav.onRoute && nav.via.along != null && nav.along >= nav.via.along - M.arrive))) reachedStop();

    // Arrived?
    const dest = [nav.dest.lon, nav.dest.lat];
    if ((nav.onRoute && nav.total - nav.along <= M.arrive) || distanceM(p, dest) <= M.arrive) { arrive(); return; }

    // Off the route three times in a row: find a new one (at most every 12 seconds)
    if (nav.offCount >= 3 && !nav.rerouting && Date.now() - nav.lastReroute >= 12000) reroute(fix);

    drawRoutes();
    updateNavUi();
    speakTurns();
    updateSignal();
    checkRoadAlerts();
    scheduleNavCam();
  }

  function recordPace(prevAlong, fix) {
    const now = fix.t || Date.now();
    const last = nav.last;
    nav.last = { along: nav.along, t: now, i: nav.idx, point: nav.snap };
    if (!last) return;
    const dt = (now - last.t) / 1000;
    const moved = nav.along - last.along;
    if (dt < 1.5 || dt > 20 || moved < 0) { if (dt > 20) nav.last = null; return; }
    const expected = stepSpeed(nav.along);
    if (!expected || expected < 1) return;
    const ratio = Math.min(2, (moved / dt) / expected);
    nav.ema = nav.ema == null ? ratio : nav.ema * 0.85 + ratio * 0.15;
    // Driving only: keep a note of how fast this stretch went, for Your traffic
    if (nav.mode === "car" && moved >= 3 && moved <= 400) {
      const coords = [last.point];
      for (let i = last.i + 1; i <= nav.idx; i++) coords.push(nav.coords[i]);
      coords.push(nav.snap);
      addTraffic(coords, ratio);
    }
  }

  // The colour of the minutes left: 0 clear (green), 1 moderate (orange), 2 heavy (red).
  // From the live traffic on the part of the route still ahead: the delay against the time without traffic.
  //   heavy: more than 30% longer, or a red jam ahead that costs a minute or more
  //   moderate: 10% to 30% longer; clear: less than 10%, or less than 2 minutes in all
  // No live traffic (offline, service not answering, walking): clear.
  function trafficLevel() {
    const r = nav.r;
    if (!byRoadMode(nav.mode) || !liveOn() || !navigator.onLine || !r || !r.live || !nav.total) return 0;
    const base = r.duration * (1 - nav.along / nav.total);
    let delay = 0;
    r.live.s.forEach((p) => {
      const ahead = Math.min(p.len, p.a + p.len - nav.along);      // only the part still ahead
      if (p.cls >= 0 && ahead > 0) delay += p.x * ahead / (p.len || 1);
    });
    if (heavyTraffic(Infinity).length) return 2;
    if (delay < 120 || delay < base * 0.1) return 0;
    return delay > base * 0.3 ? 2 : 1;
  }

  function updateNavUi() {
    if (!nav.on) return;
    const banner = $("navBanner");
    const lost = Date.now() - loc.lastFixAt > 12000;
    banner.classList.toggle("is-reroute", nav.rerouting);
    const [k1, k2] = nextSteps();
    updateTurnArrow(k1);
    if (nav.rerouting) {
      $("navDist").textContent = tr("Rerouting…");
      $("navInstr").textContent = tr("Finding a new way from here");
      $("navThen").hidden = true;
    } else if (k1 != null) {
      const s1 = nav.steps[k1];
      setArrow("navArrow", "navArrowUse", s1.st);
      $("navDist").textContent = navDistance(Math.max(0, s1.along - nav.along));
      $("navInstr").textContent = !nav.onRoute && nav.offCount > 0 ? tr("Head back to the blue route") : instruction(s1.st);
      const s2 = k2 != null ? nav.steps[k2] : null;
      const showThen = s2 && s2.along - s1.along <= NAV_MODES[nav.mode].then;
      $("navThen").hidden = !showThen;
      if (showThen) {
        setArrow("navThenArrow", "navThenUse", s2.st);
        $("navThenText").textContent = instruction(s2.st);
      }
    }
    const sec = remainingSeconds();
    $("navLeft").textContent = fmtDuration(sec);
    $("navMeta").textContent = lost
      ? tr("GPS signal lost · directions resume when it's back")
      : navDistance(Math.max(0, nav.total - nav.along)) + " · " + tr("arrive {time}", { time: fmtArrival(sec) });
    // The minutes left: green, orange or red, by the traffic
    const level = trafficLevel();
    $("navLeft").className = ["", "slow", "jam"][level];
    $("navLeft").title = [tr("Moving normally"), tr("A bit slower than usual"), tr("Moving much slower than usual")][level];
    renderSpeed(lost);
    roadPill.update();
    mini.update();
    if (!$("navSteps").hidden) renderNavSteps();
    if (nav.on) {
      const top = $("navBanner").getBoundingClientRect().bottom;
      document.documentElement.style.setProperty("--top-h", Math.round(top) + "px");
    }
  }

  // "Turn left" inside a longer sentence: "In 200 metres, turn left"
  const lowerFirst = (s) => s.charAt(0).toLocaleLowerCase(LOC) + s.slice(1);
  // Where the voice speaks before a turn: far, near and now (metres before it)
  function turnSayPoints() {
    let [far, near, now] = NAV_MODES[nav.mode].say;
    // Faster roads: warn earlier, so there's time to change lanes
    const v = nav.speedMs || 0;
    if (nav.mode === "car" || nav.mode === "moto") {
      if (v > 22) { far = 1500; near = 450; }        // over 80 km/h
      else if (v > 15) { far = 1000; near = 320; }   // over 55 km/h
      now = Math.max(now, Math.min(120, v * 3));      // about 3 seconds before the turn
    }
    return [far, near, now];
  }
  // A turn is about to be spoken (within the next 8 seconds or so): road alerts wait for it
  // quick: for a short line that matters now (a speed camera), which fits in a smaller gap
  function turnCueSoon(quick) {
    if (nav.rerouting) return false;
    const [k1] = nextSteps();
    if (k1 == null) return false;
    const d = nav.steps[k1].along - nav.along;
    const soon = quick ? Math.max(50, (nav.speedMs || 0) * 4.5) : Math.max(120, (nav.speedMs || 0) * 8);
    const [far, near, now] = turnSayPoints();
    return [far, near, now].some((at, x) => !nav.spoken.has(k1 + ":" + x) && d - soon <= at && (x > 0 || d > near + 60));
  }
  function speakTurns() {
    if (nav.rerouting || !nav.onRoute) return;
    const [k1, k2] = nextSteps();
    if (k1 == null) return;
    const s1 = nav.steps[k1];
    const d = s1.along - nav.along;
    const [far, near, now] = turnSayPoints();
    const stage = d <= now ? 2 : d <= near ? 1 : d <= far && d > near + 60 ? 0 : -1;
    if (stage < 0) return;
    // Each stage of each turn is said once: GPS wobble can't repeat it
    if ([stage, stage + 1, 2].some((x) => x >= stage && nav.spoken.has(k1 + ":" + x))) return;
    const saidEarlier = nav.spoken.has(k1 + ":0") || nav.spoken.has(k1 + ":1");
    for (let x = 0; x <= stage; x++) nav.spoken.add(k1 + ":" + x);
    const m = s1.st.maneuver || {};
    const isTurn = !["continue", "new name", "depart", "arrive"].includes(m.type) || m.modifier === "uturn";
    // First warning names the road; later reminders are short
    const short = stage > 0 && saidEarlier;
    let text = instruction(s1.st, undefined, { spoken: true, short });
    if (stage < 2) text = tr("In {distance}, {instruction}", { distance: spokenDistance(niceDistance(d)), instruction: lowerFirst(text) });
    else if (isTurn && short && !/^(roundabout|rotary|arrive)/.test(m.type)) text = tr("{instruction} now", { instruction: text });
    const s2 = k2 != null ? nav.steps[k2] : null;
    if (stage === 2 && s2 && s2.along - s1.along <= NAV_MODES[nav.mode].then / 2) {
      const t2 = instruction(s2.st, undefined, { spoken: true, short: true });
      text = tr("{first}, then {second}", { first: text, second: lowerFirst(t2) });
    }
    // Alerts only: the last call before a real turn still speaks
    speak(/[.!?。！？]$/.test(text) ? text : text + ".", false, { alert: stage === 2 && isTurn, urgent: stage === 2 });
    // Elara's voice: make the next calls for this turn now, so they play on time
    if (stage < 2 && ownWanted() && own.state === "ready") {
      const later = (st2, dist) => {
        let t = instruction(s1.st, undefined, { spoken: true, short: true });
        if (st2 < 2) t = tr("In {distance}, {instruction}", { distance: spokenDistance(niceDistance(dist)), instruction: lowerFirst(t) });
        else if (isTurn && !/^(roundabout|rotary|arrive)/.test(m.type)) t = tr("{instruction} now", { instruction: t });
        if (st2 === 2 && s2 && s2.along - s1.along <= NAV_MODES[nav.mode].then / 2) {
          t = tr("{first}, then {second}", { first: t, second: lowerFirst(instruction(s2.st, undefined, { spoken: true, short: true })) });
        }
        return /[.!?。！？]$/.test(t) ? t : t + ".";
      };
      if (stage === 0) ownPrefetch(later(1, near));
      ownPrefetch(later(2, now));
    }
  }

  /* ---------- Road alerts ahead (driving) ----------
     Heavy traffic, accidents, closures, roadworks, floods, things on the road and speed cameras,
     like Waze and Google Maps: a small card under the turn card, a pin on the route and one short
     spoken line. Only what is on the road ahead of you, going your way, is announced, and each once.

     Where alerts come from is kept apart from how they're shown. Each source in ALERT_SOURCES
     returns plain alerts: { id, kind, coords: [[lon, lat], ...], delay (seconds), limit }.
     Another feed (your own server, for example) can be added there without changing anything else.
     Heavy traffic also comes from the live traffic lines already on the route (red and dark red only). */
  let roadAlerts = store.get("roadAlerts", "all");            // "all" | "nocam" | "off"
  const ALERT_KINDS = {
    // reach: how far ahead (metres) it is announced; a third more above 55 km/h, 60% more above 80 km/h
    traffic:  { title: tr("Heavy traffic ahead"), color: "#E5383B", reach: 3000 },
    accident: { title: tr("Accident ahead"), color: "#D0103A", reach: 1000 },
    closure:  { title: tr("Road closed ahead"), color: "#A3112C", reach: 2000 },
    lanes:    { title: tr("Lane closed ahead"), color: "#EE7B00", reach: 1000 },
    works:    { title: tr("Roadworks ahead"), color: "#EE7B00", reach: 800 },
    flood:    { title: tr("Flooding ahead"), color: "#1A7ED4", reach: 1000 },
    object:   { title: tr("Object on the road ahead"), color: "#8A4FE0", reach: 700 },
    hazard:   { title: tr("Hazard ahead"), color: "#D99400", reach: 800 },
    camera:   { title: tr("Speed camera ahead"), color: "#2563EB", reach: 800 }
  };
  // Icons on a 24 × 24 grid, used for the card and the map pins
  const burstPath = (n, r1, r2) => {
    let d = "";
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? r2 : r1, a = Math.PI * i / n - Math.PI / 2;
      d += (i ? "L" : "M") + (12 + r * Math.cos(a)).toFixed(2) + " " + (12 + r * Math.sin(a)).toFixed(2);
    }
    return d + "z";
  };
  const ALERT_ICONS = {
    traffic: { d: "M6.3 6.5A2 2 0 0 1 8.2 5h7.6a2 2 0 0 1 1.9 1.5L19 11c.6.3 1 .9 1 1.6V18a1 1 0 0 1-1 1h-1.5a1 1 0 0 1-1-1v-1h-9v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5.4c0-.7.4-1.3 1-1.6zM7.1 10.5h9.8l-.9-3.2a.8.8 0 0 0-.8-.6H8.8a.8.8 0 0 0-.8.6zM7.5 15.3a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6zM16.5 15.3a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z" },
    accident: { d: burstPath(9, 10.5, 7) + "M11 7.2h2v6.2h-2zM11 15h2v2.1h-2z" },
    closure: { d: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM6.5 10.6h11v2.8h-11z" },
    lanes: { d: "M3 7.5h18v6.5H3zM5 14h2.2v5.5H5zM16.8 14H19v5.5h-2.2zM7.4 7.5h3.2L7.4 14H4.2zM14.4 7.5h3.2L14.4 14h-3.2z" },
    works: { d: "M10 3.5h4l4.6 14H5.4zM8.9 9h6.2l.8 2.6H8.1zM3.5 18.5h17V21h-17z" },
    flood: { stroke: true, d: "M3 8c1.5 0 1.5-1.5 3-1.5S7.5 8 9 8s1.5-1.5 3-1.5S13.5 8 15 8s1.5-1.5 3-1.5S19.5 8 21 8M3 12.5c1.5 0 1.5-1.5 3-1.5s1.5 1.5 3 1.5 1.5-1.5 3-1.5 1.5 1.5 3 1.5 1.5-1.5 3-1.5 1.5 1.5 3 1.5M3 17c1.5 0 1.5-1.5 3-1.5s1.5 1.5 3 1.5 1.5-1.5 3-1.5 1.5 1.5 3 1.5 1.5-1.5 3-1.5 1.5 1.5 3 1.5" },
    object: { stroke: true, d: "M12 3.5 4.5 7.5v9l7.5 4 7.5-4v-9zM4.5 7.5l7.5 4 7.5-4M12 11.5v9" },
    hazard: { d: "M12 2.8 22.5 20.5h-21zM11 9h2v6.2h-2zM11 16.6h2v2h-2z" },
    camera: { d: "M3 8.5A1.5 1.5 0 0 1 4.5 7h2.8l1.4-2h6.6l1.4 2h2.8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5zM12 16.6a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2zM12 14.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z" }
  };
  // Ask Overpass (OpenStreetMap's search service). Its free servers are often too busy for a moment,
  // so each gets 10 seconds and then the next one is asked. A server that answered is asked first
  // for the next 10 minutes.
  const ovp = { good: "", at: 0 };
  async function askOverpass(query, signal) {
    let servers = [CFG.overpass].concat(CFG.overpassBackups || []).filter(Boolean);
    if (ovp.good && Date.now() - ovp.at < 600000 && servers.includes(ovp.good)) servers = [ovp.good].concat(servers.filter((s) => s !== ovp.good));
    let last = new Error("Overpass");
    for (const url of servers) {
      if (signal.aborted) break;
      const ctl = new AbortController(), stop = () => ctl.abort(), timer = setTimeout(stop, 10000);
      signal.addEventListener("abort", stop);
      try {
        const res = await fetch(url, { method: "POST", signal: ctl.signal,
          headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(query) });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        // Out of time or memory: it says so in a remark, with status 200 and part of the answer or none
        if (/error/i.test(data.remark || "")) throw new Error(data.remark);
        if (url !== ovp.good) { ovp.good = url; ovp.at = Date.now(); }
        return data.elements || [];
      } catch (err) {
        last = err.name === "AbortError" ? new Error("Overpass timed out") : err;
        if (url === ovp.good) ovp.good = "";
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
    }
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    throw last;
  }

  const al = { items: new Map(), placed: [], version: -1, said: new Set(), saidJams: [], shown: null, hideTimer: 0, pending: null, held: null,
               trip: 0, loading: {}, lastAt: {}, coverTo: {}, coverVersion: {}, failAt: {}, fails: {}, ctls: new Set(), warned: {}, sig: "", fc: null, log: [],
               // For testing: add alerts by hand, as if a source had sent them
               inject(list) { list.forEach((a) => { a.src = "test"; al.items.set(a.id, a); }); al.version = -1; checkRoadAlerts(); } };

  // TomTom's incident types → ElaGo!'s kinds (rain and wind are left out: too vague to act on)
  const TT_KIND = { 1: "accident", 2: "hazard", 3: "hazard", 5: "hazard", 6: "traffic", 7: "lanes", 8: "closure", 9: "works", 11: "flood", 14: "hazard" };
  const ALERT_SOURCES = [
    { id: "tomtom", ahead: 40000, every: 4 * 60000,
      on: () => !!(CFG.incidents && CFG.trafficKey),
      // TomTom Traffic Incidents: sent only the box around the road ahead
      async load(cor, signal) {
        const fields = "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},delay}}}";
        const url = CFG.incidents + "?key=" + encodeURIComponent(CFG.trafficKey) + "&bbox=" + cor.bbox.map((v) => v.toFixed(5)).join(",") +
          "&fields=" + encodeURIComponent(fields) + "&timeValidityFilter=present";
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        return (data.incidents || []).map((f) => {
          const p = f.properties || {}, g = f.geometry || {};
          let kind = TT_KIND[p.iconCategory];
          if (!kind) return null;
          if (kind === "traffic" && p.magnitudeOfDelay !== 3) return null;   // red only: TomTom's "major" delays
          const text = ((p.events || [])[0] || {}).description || "";
          if (kind === "hazard" && /object|debris|obstruct|spill|animal/i.test(text)) kind = "object";
          const coords = g.type === "Point" ? [g.coordinates] : g.type === "LineString" ? g.coordinates : null;
          if (!coords || !coords.length) return null;
          return { id: "tt:" + p.id, kind, coords, delay: kind === "traffic" ? +p.delay || 0 : 0 };
        }).filter(Boolean);
      } },
    { id: "cameras", ahead: 60000, every: 0,
      on: () => !!CFG.overpass && CFG.speedCameras !== false && roadAlerts === "all",
      // Fixed speed cameras mapped in OpenStreetMap, within 30 m of the road ahead
      async load(cor, signal) {
        const line = cor.pts.map((p) => p[1].toFixed(5) + "," + p[0].toFixed(5)).join(",");
        const q = "[out:json][timeout:10];node[\"highway\"=\"speed_camera\"](around:30," + line + ");out 300;";
        return (await askOverpass(q, signal)).filter((e) => e.lat != null).map((e) =>
          ({ id: "osm:n" + e.id, kind: "camera", coords: [[e.lon, e.lat]], limit: String((e.tags || {}).maxspeed || "") }));
      } }
  ];

  // Speed cameras saved inside the app (cameras-my.js: Malaysia), so they work when the camera
  // servers are busy or there's no internet. The servers' newer answer replaces them when it comes.
  function savedCameras(cor) {
    const list = (window.ELAGO_CAMERAS || {}).list || [], b = cor.bbox;
    if (CFG.speedCameras === false || roadAlerts !== "all") return [];
    return list.filter((c) => c[2] >= b[0] && c[2] <= b[2] && c[1] >= b[1] && c[1] <= b[3])
      .map((c) => ({ id: "osm:n" + c[0], kind: "camera", coords: [[c[2], c[1]]], limit: String(c[3] || ""), src: "cameras" }));
  }
  // Is all of the road ahead in the part of the world the saved list covers?
  function savedCovers(cor) {
    const boxes = (window.ELAGO_CAMERAS || {}).covers || [];
    return cor.pts.every((p) => boxes.some((b) => p[0] >= b[0] && p[1] >= b[1] && p[0] <= b[2] && p[1] <= b[3]));
  }
  // Put the saved ones for the road ahead in place, until (or unless) the servers answer
  function useSavedCameras() {
    const cover = al.savedTo || 0;
    if (al.savedVersion === nav.version && !(cover < nav.total && nav.along > cover - 15000)) return;
    const cor = alertCorridor(60000);
    al.savedVersion = nav.version; al.savedTo = cor.to;
    let added = false;
    savedCameras(cor).forEach((a) => { if (!al.items.has(a.id)) { al.items.set(a.id, a); added = true; } });
    if (added) al.version = -1;
  }

  // The road ahead: points about every 200 m, and a box around them
  function alertCorridor(ahead) {
    const a0 = Math.max(0, nav.along - 200), a1 = Math.min(nav.total, nav.along + ahead);
    const step = Math.max(200, (a1 - a0) / 150), pts = [];
    for (let a = a0; a < a1; a += step) pts.push(pointAt(a));
    pts.push(pointAt(a1));
    const lons = pts.map((p) => p[0]), lats = pts.map((p) => p[1]), pad = 0.004;
    return { pts, to: a1, bbox: [Math.min(...lons) - pad, Math.min(...lats) - pad, Math.max(...lons) + pad, Math.max(...lats) + pad] };
  }
  function refreshAlertFeeds() {
    if (!navigator.onLine) return;
    const now = Date.now();
    ALERT_SOURCES.forEach((src) => {
      if (!src.on() || al.loading[src.id]) return;
      // Failed: try again after 30 seconds, then 1, 2 and at most 4 minutes
      if (al.failAt[src.id] && now - al.failAt[src.id] < Math.min(240000, 15000 * Math.pow(2, al.fails[src.id] || 1))) return;
      const last = al.lastAt[src.id] || 0, cover = al.coverTo[src.id] || 0;
      const stale = !last || (src.every && now - last > src.every) ||
        (al.coverVersion[src.id] !== nav.version && now - last > 30000) ||   // a new route
        (cover < nav.total && nav.along > cover - src.ahead / 4);             // driving past what we asked about
      if (stale) loadAlertSource(src);
    });
  }
  async function loadAlertSource(src) {
    const cor = alertCorridor(src.ahead), version = nav.version, trip = al.trip;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 32000);
    al.loading[src.id] = true;
    al.ctls.add(ctl);
    try {
      const list = await src.load(cor, ctl.signal);
      if (trip !== al.trip) return;
      al.lastAt[src.id] = Date.now(); al.coverTo[src.id] = cor.to; al.coverVersion[src.id] = version; al.failAt[src.id] = 0; al.fails[src.id] = 0;
      for (const [id, a] of al.items) if (a.src === src.id) al.items.delete(id);
      list.forEach((a) => { a.src = src.id; al.items.set(a.id, a); });
      al.version = -1;                                  // place them on the route again
      checkRoadAlerts();
    } catch (err) {
      if (trip !== al.trip) return;
      al.failAt[src.id] = Date.now();
      if (!navigator.onLine) return;
      al.fails[src.id] = (al.fails[src.id] || 0) + 1;
      // One miss is normal and the next try usually works, so only speak up when it keeps failing,
      // and say which part: speed cameras come from another service than accidents and roadworks
      const cams = src.id === "cameras";
      if (al.warned[src.id] || al.fails[src.id] < (cams ? 3 : 2) || (cams && (al.fails.tomtom || savedCovers(cor)))) return;
      al.warned[src.id] = true;
      toast(cams ? tr("Speed camera alerts aren't answering right now. Other road alerts still work.")
        : tr("Road alerts aren't answering right now. Directions still work; ElaGo! keeps trying."), 4500);
    } finally {
      clearTimeout(timer);
      al.ctls.delete(ctl);
      if (trip === al.trip) al.loading[src.id] = false;
    }
  }

  // Which alerts lie on the route, and where along it. A line must run the same way as the route,
  // so trouble on the other side of a divided road isn't announced.
  function placeAlerts() {
    const from = Math.max(0, nav.idx - 2), placed = [];
    for (const a of al.items.values()) {
      const c = a.coords, n = Math.min(c.length, 12), hits = [];
      const tol = c.length > 1 ? 30 : a.kind === "camera" ? 25 : 30;
      for (let k = 0; k < n; k++) {
        const h = nearestOnRoute(c[Math.round(k * (c.length - 1) / Math.max(1, n - 1))], from, nav.coords.length);
        if (h && h.d <= tol) hits.push(h.along);
      }
      if (!hits.length || hits.length < Math.ceil(n / 2)) continue;
      if (hits.length > 1 && hits[hits.length - 1] < hits[0] - 5) continue;
      placed.push(Object.assign({}, a, { along: Math.min(...hits), end: Math.max(...hits) }));
    }
    al.placed = placed.sort((x, y) => x.along - y.along);
    al.version = nav.version;
  }
  // Red and dark-red stretches of the route ahead (orange and green are ignored), with the delay each adds.
  // TomTom's "major" jams on the route are added in, using the larger of the two delays.
  function heavyTraffic(to) {
    const runs = [], r = nav.r;
    if (r && r.live && liveOn()) {
      let cur = null, gap = 0;
      for (const p of r.live.s) {
        if (p.a + p.len <= nav.along) continue;
        if (p.a > to) break;
        const x = p.a < nav.along ? p.x * (p.a + p.len - nav.along) / p.len : p.x;   // only what's still ahead
        if (p.cls >= 2) {
          if (cur && p.a - cur.end <= 400) { cur.end = p.a + p.len; cur.delay += x + gap; }
          else { cur = { along: p.a, end: p.a + p.len, delay: x }; runs.push(cur); }
          gap = 0;
        } else if (cur && p.cls >= 0) gap += x;      // red stretches up to 400 m apart are one jam; the gap counts too
      }
    }
    al.placed.forEach((a) => {
      if (a.kind !== "traffic" || a.end < nav.along || a.along > to) return;
      const run = runs.find((q) => a.along <= q.end + 200 && a.end >= q.along - 200);
      if (run) { run.delay = Math.max(run.delay, a.delay); run.along = Math.min(run.along, a.along); run.end = Math.max(run.end, a.end); }
      else runs.push({ along: a.along, end: a.end, delay: a.delay });
    });
    // A minute or more, and more than a few metres of it left
    return runs.filter((q) => q.delay >= 60 && q.end - Math.max(q.along, nav.along) >= 100)
      .map((q) => ({ id: "jam:" + Math.round(q.along), kind: "traffic", along: q.along, end: q.end, delay: q.delay }));
  }
  // Each alert is announced once. Jams are remembered by where they are, since they move a little.
  function alertSaid(a) {
    if (a.kind !== "traffic") return al.said.has(a.id);
    return al.saidJams.some((sp) => {
      const h = nearestOnRoute(sp, Math.max(0, nav.idx - 5), nav.coords.length);
      return h && h.d < 40 && h.along >= a.along - 400 && h.along <= a.end + 400;
    });
  }
  function markSaid(a) {
    if (a.kind !== "traffic") { al.said.add(a.id); return; }
    al.saidJams.push(pointAt(Math.max(a.along, nav.along)), pointAt(a.end));
  }

  // Runs with every GPS update while driving
  function checkRoadAlerts() {
    if (!nav.on || nav.arrived || roadAlerts === "off" || !byRoadMode(nav.mode)) {
      if (al.shown) hideRoadAlert();
      al.pending = null; al.held = null;
      drawAlertPins([]);
      return;
    }
    useSavedCameras();
    refreshAlertFeeds();
    if (al.version !== nav.version) placeAlerts();
    const v = nav.speedMs || 0, grow = v > 22 ? 1.6 : v > 15 ? 1.3 : 1;
    const reachOf = (k) => ALERT_KINDS[k].reach * grow;
    const list = al.placed.filter((a) => a.kind !== "traffic" && a.end >= nav.along - 10 && (a.kind !== "camera" || roadAlerts === "all"))
      .concat(heavyTraffic(nav.along + 40000));
    drawAlertPins(list);
    // The nearest new one within reach. One at a time: a card stays at least 5 seconds,
    // and the next waits until the last one has been spoken.
    let next = null;
    // A speed camera doesn't wait behind something further away: it goes first, and the other
    // alert is kept and said after it
    const other = al.pending ? al.pending.a : al.shown;
    if (other && other.kind !== "camera") {
      const cam = list.filter((a) => a.kind === "camera" && a.along > nav.along + 60 && a.along < other.along &&
        a.along - nav.along <= reachOf("camera") && !alertSaid(a)).sort((a, b) => a.along - b.along)[0];
      if (cam) {
        if (al.pending) al.held = other;
        al.pending = null;
        next = cam;
      }
    }
    const busy = next || al.pending || (al.shown && Date.now() - al.shownAt < 5000);
    let again = false;
    if (!busy && al.held) {
      const h = al.held;
      al.held = null;
      // The route may have changed since, so use where it is now
      const a = h.kind === "traffic" ? (h.end > nav.along ? h : null) : al.placed.find((x) => x.id === h.id);
      if (a && (a.kind === "traffic" || a.along - nav.along > 60)) { next = a; again = true; }
    }
    if (!busy && !next) for (const a of list) {
      const d = a.along - nav.along;
      if (d > reachOf(a.kind) || (a.kind !== "traffic" && d < -10) || alertSaid(a)) continue;
      if (!next || d < next.along - nav.along) next = a;
    }
    if (next) {
      if (!again) markSaid(next);
      showRoadAlert(next);
      if (nav.sound !== "off") al.pending = { a: next, at: Date.now() };
    }
    updateRoadAlertCard();
    sayPendingAlert();
  }
  // Directions come first: an alert is never spoken when a turn is about to be. It waits for
  // silence; after 6 seconds it queues to play right after the sentence being said.
  function sayPendingAlert() {
    const q = al.pending;
    if (!q) return;
    const a = q.a, d = a.along - nav.along;
    const cam = a.kind === "camera";         // kept until it's said or you're there
    if ((!cam && Date.now() - q.at > 30000) || (a.kind === "traffic" ? a.end < nav.along : d < 60)) { al.pending = null; return; }
    if (turnCueSoon(cam) || (isTalking() && Date.now() - q.at < 6000)) return;
    al.pending = null;
    const line = alertSentence(a);
    al.log = al.log.slice(-9).concat(line);      // the last few, for testing
    speak(line, false, { alert: true });
  }
  function alertSentence(a) {
    const d = a.along - nav.along;
    if (a.kind === "traffic") {
      const time = spokenDuration(a.delay);
      return d > 50 ? tr("Heavy traffic ahead. The delay is about {time}.", { time })
                    : tr("You're in heavy traffic. The delay is about {time}.", { time });
    }
    return tr("{alert} in {distance}.", { alert: ALERT_KINDS[a.kind].title, distance: spokenDistance(niceDistance(d)) });
  }
  // "13 minutes", "1 hour 12 minutes": a delay the way the voice should say it
  function spokenDuration(sec) {
    const min = Math.max(1, Math.round(sec / 60)), h = Math.floor(min / 60), m = min % 60;
    const mins = (n) => (n === 1 ? tr("{n} minute") : tr("{n} minutes")).replace("{n}", n.toLocaleString(LOC));
    const hrs = (n) => (n === 1 ? tr("{n} hour") : tr("{n} hours")).replace("{n}", n.toLocaleString(LOC));
    if (!h) return mins(m);
    return m ? tr("{hours} {minutes}", { hours: hrs(h), minutes: mins(m) }) : hrs(h);
  }
  // "+13 min", "+1 h 12 min": the same delay, short, for the card and the map
  const delayText = (sec) => "+" + fmtDuration(sec);

  // The card under the turn card
  function setAlertIcon(svg, kind) {
    const ic = ALERT_ICONS[kind];
    svg.innerHTML = "";
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", ic.d);
    if (ic.stroke) path.setAttribute("style", "fill:none;stroke:#fff;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round");
    else path.setAttribute("style", "fill:#fff;stroke:none;fill-rule:evenodd");
    svg.appendChild(path);
  }
  function showRoadAlert(a) {
    const el = $("roadAlert"), k = ALERT_KINDS[a.kind];
    al.shown = a;
    al.shownAt = Date.now();
    el.style.setProperty("--ra", k.color);
    setAlertIcon($("raIcon"), a.kind);
    $("raTitle").textContent = a.kind === "traffic" && a.along <= nav.along + 50 ? tr("Heavy traffic") : k.title;
    el.hidden = false;
    // The thin bar runs down, then the card goes by itself
    const bar = $("raTimer");
    bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = "";
    clearTimeout(al.hideTimer);
    al.hideTimer = setTimeout(hideRoadAlert, 9000);
    updateRoadAlertCard();
  }
  function updateRoadAlertCard() {
    const a = al.shown;
    if (!a) return;
    if (a.kind === "traffic") {
      // Follow the jam as the traffic picture updates
      const now = heavyTraffic(a.end + 500).find((q) => q.along <= a.end + 200 && q.end >= a.along - 200);
      if (now) { a.delay = now.delay; a.end = now.end; }
    }
    const d = a.along - nav.along;
    if (a.kind === "traffic" ? a.end < nav.along : d < -20) { hideRoadAlert(); return; }
    const parts = [];
    if (a.kind === "traffic") parts.push(delayText(a.delay));
    if (a.kind === "camera" && a.limit) parts.push(tr("Limit {speed}", { speed: /^\d+$/.test(a.limit) ? a.limit + " km/h" : a.limit }));
    parts.push(d > 15 ? tr("in {distance}", { distance: navDistance(d) })
      : a.kind === "traffic" ? tr("for {distance}", { distance: navDistance(a.end - nav.along) }) : tr("here"));
    $("raSub").textContent = parts.join(" · ");
  }
  function hideRoadAlert() {
    clearTimeout(al.hideTimer);
    al.shown = null;
    $("roadAlert").hidden = true;
  }

  // Pins on the route: an icon for each alert ahead, with the delay beside a jam
  function alertImage(kind) {
    const S = 76, c = document.createElement("canvas");
    c.width = c.height = S;
    const g = c.getContext("2d"), ic = ALERT_ICONS[kind];
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 5, 0, Math.PI * 2);
    g.fillStyle = ALERT_KINDS[kind].color; g.fill();
    g.lineWidth = 5; g.strokeStyle = "#fff"; g.stroke();
    g.save();
    const k = (S * 0.5) / 24;
    g.translate(S / 2 - 12 * k, S / 2 - 12 * k); g.scale(k, k);
    const p = new Path2D(ic.d);
    if (ic.stroke) { g.lineWidth = 2.2; g.lineCap = g.lineJoin = "round"; g.strokeStyle = "#fff"; g.stroke(p); }
    else { g.fillStyle = "#fff"; g.fill(p, "evenodd"); }
    g.restore();
    return { width: S, height: S, data: new Uint8Array(g.getImageData(0, 0, S, S).data.buffer) };
  }
  function addAlertLayers() {
    if (typeof Path2D !== "function") return;
    Object.keys(ALERT_KINDS).forEach((k) => { if (!map.hasImage("al-" + k)) map.addImage("al-" + k, alertImage(k), { pixelRatio: 2 }); });
    if (!map.getSource("road-alerts")) map.addSource("road-alerts", { type: "geojson", maxzoom: LINE_ZOOM, data: al.fc || emptyFC() });
    if (map.getLayer("road-alerts")) return;
    map.addLayer({ id: "road-alerts", type: "symbol", source: "road-alerts",
      layout: { "icon-image": ["concat", "al-", ["get", "kind"]],
                "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 15, 1],
                "icon-allow-overlap": true, "icon-ignore-placement": true,
                "icon-pitch-alignment": "viewport", "icon-rotation-alignment": "viewport",
                "symbol-sort-key": ["get", "order"],
                "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 13,
                "text-anchor": "left", "text-offset": [1.6, 0], "text-optional": true, "text-allow-overlap": true },
      paint: { "text-color": "#C8102E", "text-halo-color": "#FFFFFF", "text-halo-width": 2 } });
  }
  function drawAlertPins(list) {
    const features = list.filter((a) => a.along > nav.along + 15).map((a, i) => ({
      type: "Feature", properties: { kind: a.kind, order: -i, label: a.kind === "traffic" ? delayText(a.delay) : "" },
      geometry: { type: "Point", coordinates: pointAt(a.along) } }));
    const sig = features.map((f) => f.properties.kind + f.properties.label + f.geometry.coordinates.map((n) => n.toFixed(4))).join("|");
    if (sig === al.sig) return;
    al.sig = sig;
    al.fc = { type: "FeatureCollection", features };
    const src = map && map.getSource("road-alerts");
    if (src) src.setData(al.fc);
  }
  // A new trip, or the end of one: forget everything
  function resetRoadAlerts() {
    al.trip++;
    al.ctls.forEach((c) => c.abort());
    al.ctls.clear();
    al.items.clear(); al.placed = []; al.version = -1; al.said.clear(); al.saidJams = []; al.pending = null; al.held = null;
    al.loading = {}; al.lastAt = {}; al.coverTo = {}; al.coverVersion = {}; al.failAt = {}; al.fails = {}; al.warned = {}; al.savedVersion = null; al.savedTo = 0;
    hideRoadAlert();
    drawAlertPins([]);
  }
  function setRoadAlerts(value) {
    roadAlerts = value;
    al.savedVersion = null;
    store.set("roadAlerts", value);
    syncPanels();
    if (nav.on) { al.version = -1; checkRoadAlerts(); }
  }

  function arrive() {
    nav.arrived = true;
    store.set("onTrip", null);
    mini.update();
    nav.target = [nav.dest.lon, nav.dest.lat];
    speak(tr("You're here!"), false, { alert: true });
    checkRoadAlerts();                  // clears the alert card and pins
    if (navigator.vibrate) { try { navigator.vibrate([120, 80, 120]); } catch (e) { /* ignore */ } }
    $("navArriveName").textContent = nav.dest.name;
    $("navBar").hidden = true;
    $("navBanner").hidden = true;
    $("navArrive").hidden = false;
    roadPill.set("");
    document.documentElement.style.setProperty("--top-h", "0px");
    nav.along = nav.total;
    drawRoutes();
    scheduleNavCam();
  }

  async function reroute(fix, quiet) {
    if (!fix) return;
    nav.rerouting = true;
    nav.lastReroute = Date.now();
    nav.offCount = 0;
    updateNavUi();
    if (!quiet) speak(tr("Rerouting."), false, { alert: true, urgent: true });
    const pts = [[+fix.lon.toFixed(5), +fix.lat.toFixed(5)], [+nav.dest.lon.toFixed(5), +nav.dest.lat.toFixed(5)]];
    if (nav.via) pts.splice(1, 0, [+nav.via.lon.toFixed(5), +nav.via.lat.toFixed(5)]);
    // Tell the service which way you're heading, so it doesn't send you into a U-turn
    const heading = fix.course != null && !isNaN(fix.course) && (fix.speed || 0) > 2 ? fix.course : null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    try {
      let data;
      // Avoiding tolls: only Valhalla can (OSRM can't)
      if (nav.noTolls && (nav.mode === "car" || nav.mode === "moto")) {
        const vo = { costing: VALHALLA_AS[nav.mode], noTolls: true };
        data = await valhallaRoute(pts, Object.assign({ heading }, vo), ctrl.signal);
        if (heading != null && data.code !== "Ok") data = await valhallaRoute(pts, vo, ctrl.signal);
      } else {
        data = (await askRoute(nav.mode, pts, { query: "overview=full&geometries=geojson&steps=true", heading, patience: 3000 }, ctrl.signal)).data;
      }
      if (!nav.on) return;
      if (data.code !== "Ok" || !data.routes || !data.routes[0]) throw new Error(data.code || "no answer");
      loadNavRoute(mergeLegs(data.routes[0]), true);
      if (nav.via) {
        const hit = nearestOnRoute([nav.via.lon, nav.via.lat], 0, nav.coords.length);
        nav.via.along = hit ? hit.along : null;
      }
      renderAlongStop();
      nav.rerouting = false;
      if (loc.fix) navOnFix(loc.fix);
    } catch (err) {
      nav.rerouting = false;
      if (!nav.on) return;
      $("navDist").textContent = navigator.onLine ? tr("No new route yet") : tr("You're offline");
      $("navInstr").textContent = navigator.onLine
        ? tr("The directions service didn't answer. ElaGo! tries again in a few seconds.")
        : tr("Rerouting needs the internet. Head back to the blue line, or reconnect.");
      if (!quiet) speak(navigator.onLine ? tr("Can't find a new route yet.") : tr("You're offline."), false, { alert: true });
    } finally {
      clearTimeout(timer);
      if (nav.on) updateNavUi();
    }
  }

  /* Smooth camera, like a satnav.
     GPS readings arrive about once a second. Between them the arrow keeps moving along
     the road at your current speed, instead of rushing to each reading and stopping.
     Everything moves by time, not by frame, so it looks the same on any screen. */
  let navRaf = 0, navLastT = 0, navDrawT = 0;
  const ease = (dt, tau) => 1 - Math.exp(-dt / tau); // share of the gap to close in dt seconds
  function noteFixSpeed(prevAlong, fix) {
    const now = performance.now();
    let v = fix.speed != null && fix.speed >= 0 ? fix.speed : null;
    if (v == null && nav.fixT) {
      const dt = (now - nav.fixT) / 1000;
      if (dt > 0.3 && dt < 5) v = Math.max(0, nav.along - prevAlong) / dt;
    }
    nav.speedMs = v == null ? (nav.speedMs || 0) : (nav.speedMs == null ? v : nav.speedMs * 0.5 + v * 0.5);
    if (nav.speedMs < 0.6) nav.speedMs = 0; // standing still: no creeping forward
    nav.fixAlong = nav.along;
    nav.fixT = now;
  }
  function scheduleNavCam() { if (!navRaf) navRaf = requestAnimationFrame(navCamTick); }
  function navCamTick(t) {
    navRaf = 0;
    if (!nav.on || !nav.target || !map) { navLastT = 0; return; }
    const dt = navLastT ? Math.min(0.25, Math.max(0.001, (t - navLastT) / 1000)) : 1 / 60;
    navLastT = t;
    const still = reduceMotion.matches;
    let more = false;

    // A new route (reroute) or coming back onto the route: glide across first, then follow the road
    if (nav.glideVersion !== nav.version) { nav.glideVersion = nav.version; nav.alongMode = false; }
    if (!nav.disp) { nav.disp = nav.target.slice(); nav.dispAlong = nav.along; nav.alongMode = nav.onRoute; }
    if (nav.onRoute && !nav.alongMode && distanceM(nav.disp, nav.target) < 3) { nav.alongMode = true; nav.dispAlong = nav.along; }
    if (!nav.onRoute) nav.alongMode = false;

    let targetBearing = nav.targetBearing;
    if (nav.alongMode) {
      // Where you should be now: the last reading, plus how far you've gone since at your speed
      // (never more than 2 seconds ahead, so a lost signal can't run away with the arrow)
      const since = nav.fixT ? Math.min(2, (performance.now() - nav.fixT) / 1000) : 0;
      const goal = Math.min(nav.total, nav.along + (nav.speedMs || 0) * since);
      const gap = goal - nav.dispAlong;
      if (still || Math.abs(gap) > 150) nav.dispAlong = goal;                           // a real jump: place it
      else if (gap > 0 || gap < -4) nav.dispAlong += gap * ease(dt, 0.45);                  // catch up smoothly
      // (less than 4 m behind: hold still, so standing at lights doesn't wobble back and forth)
      nav.disp = pointAt(nav.dispAlong);
      targetBearing = routeBearingAt(nav.dispAlong);
      more = (nav.speedMs || 0) > 0 || Math.abs(gap) > 0.05;
    } else {
      const k = still ? 1 : ease(dt, 0.18);
      nav.disp[0] += (nav.target[0] - nav.disp[0]) * k;
      nav.disp[1] += (nav.target[1] - nav.disp[1]) * k;
      more = distanceM(nav.disp, nav.target) > 0.05;
    }
    // Turning: always the short way round (350° to 10° is 20°, not 340°)
    const db = angleDiff(nav.bearing, targetBearing);
    nav.bearing = (nav.bearing + db * (still ? 1 : ease(dt, 0.3)) + 360) % 360;
    more = more || Math.abs(db) > 0.3;
    if (meMarker) { meMarker.setLngLat(nav.disp); meMarker.setRotation(getAvatar().shape === "emoji" ? 0 : nav.bearing); }

    stepTrail();
    updateSignal();
    watchTurn();
    if (nav.follow && pointersDown === 0 && !camBusy) {
      more = moveNavCam(dt) || more;
      updateBuildings3D();
      renderCompass();
    }
    // The blue line starts right at the arrow (redrawn twice a second at most, and only
    // every 8 m: the bit just driven is under the arrow)
    if (t - navDrawT > 500) {
      navDrawT = t;
      const key = nav.alongMode ? nav.version + ":" + Math.round(nav.dispAlong / 8) : "";
      if (!key || key !== nav.drawnKey) {
        nav.drawnKey = key;
        const src = map.getSource("route");
        if (src) src.setData(routeFC());
        drawTrail();
        drawRouteTraffic();
      }
      roadPill.update();
    }
    if (t - trail.tipT > 50 || !more) { trail.tipT = t; drawTrailTip(); }
    if (more) scheduleNavCam(); else navLastT = 0;
  }
  // Start (or start again) from wherever the map is now
  function startNavMove() {
    const pad = mapPadding(), el = map.getContainer();
    // The point of the map that's now where you will be on the screen
    const from = map.unproject([(pad.left + el.clientWidth - pad.right) / 2, (pad.top + el.clientHeight - pad.bottom) / 2]);
    const z = map.getZoom(), size = 512 * Math.pow(2, z);
    const a = maplibregl.MercatorCoordinate.fromLngLat(from), b = maplibregl.MercatorCoordinate.fromLngLat(nav.disp);
    let dx = (a.x - b.x) * size, dy = (a.y - b.y) * size;             // how far off you are, in screen pixels
    if (Math.hypot(dx, dy) > CAM.TUNE.farScreens * Math.max(el.clientWidth, el.clientHeight)) dx = dy = 0;
    const turned = angleDiff(nav.northUp ? 0 : nav.bearing, map.getBearing());
    map.setPadding(pad);
    nav.move = { zoom: { x: z, v: 0 }, pitch: { x: map.getPitch(), v: 0 }, off: { x: 1, v: 0 }, dx, dy, turned };
  }
  // One frame of the camera. True while it's still on its way.
  function moveNavCam(dt) {
    if (!nav.move) startNavMove();
    const m = nav.move;
    const go = (k, target, tiny) => {
      m[k] = CAM.glide(m[k], target, dt);
      if (Math.abs(m[k].x - target) < tiny && Math.abs(m[k].v) < tiny * 5) { m[k] = { x: target, v: 0 }; return false; }
      return true;
    };
    const a = go("zoom", nav.zoom, 0.003), b = go("pitch", nav.pitch, 0.05), c = go("off", 0, 0.0005);
    let center = nav.disp;
    if (m.off.x) {
      const size = 512 * Math.pow(2, m.zoom.x), at = maplibregl.MercatorCoordinate.fromLngLat(nav.disp);
      center = new maplibregl.MercatorCoordinate(at.x + m.dx * m.off.x / size, at.y + m.dy * m.off.x / size).toLngLat();
    }
    map.jumpTo({ center, bearing: (nav.northUp ? 0 : nav.bearing) + m.turned * m.off.x, zoom: m.zoom.x, pitch: m.pitch.x });
    return a || b || c;
  }
  function navStopFollow() {
    if (!nav.on || !nav.follow) return;
    nav.follow = false;
    nav.move = null;
    roadPill.set("");                       // the Re-centre button takes its place
    $("navRecenter").hidden = false;
  }
  function navRecenter() {
    nav.follow = true;
    nav.move = null;                        // glides back from where you left the map
    if (map && camBusy) { map.stop(); camBusy = false; }   // still flying to the overview: turn round now
    $("navRecenter").hidden = true;
    setNavZoom();
    roadPill.update();
    scheduleNavCam();
  }

  // Map padding while navigating: the puck sits PUCK_ABOVE_BAR pixels above the bottom bar, in the
  // lower third of the screen, with the road ahead above it. The road name goes in the gap below it.
  const PUCK_ABOVE_BAR = 92;
  // Where the bottom bar starts. Measured as if its menu were closed, so opening it leaves the map where it is
  // (offsetTop, not getBoundingClientRect: the bar's slide-in animation doesn't change it)
  function navBarTop() {
    const bar = $("navBar");
    if (!bar.hidden) return bar.offsetTop + bar.offsetHeight - $("navRow").offsetHeight - 28;
    return $("navArrive").hidden ? window.innerHeight : $("navArrive").offsetTop;
  }
  function navPadding() {
    const h = window.innerHeight, barTop = navBarTop();
    // The map centres on the middle of what's left between the two paddings: exactly where the puck should be
    return { top: Math.max(0, Math.round(barTop - 2 * PUCK_ABOVE_BAR)), bottom: Math.max(0, Math.round(h - barTop)), left: 0, right: 0 };
  }

  /* ---------- The road you're on: a blue pill under the puck ---------- */
  const roadPill = {
    shown: "", next: "", since: 0,
    // Shows a name, or hides the pill when it is empty
    set(name) {
      const el = $("roadPill");
      if (name && name !== this.shown) {
        $("roadPillText").textContent = name;
        if (this.shown && !reduceMotion.matches) $("roadPillText").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
      }
      this.shown = name;
      el.classList.toggle("on", !!name);
    },
    // A change has to hold for half a second, so GPS wobble at a junction can't make the name flicker
    update() {
      const name = currentRoadName(), now = performance.now();
      if (name !== this.next) { this.next = name; this.since = now; }
      if (name === this.shown) return;
      const wait = 500 - (now - this.since);
      if (!this.shown || wait <= 0) this.set(name);
      else { clearTimeout(this.timer); this.timer = setTimeout(() => this.update(), wait + 20); }
    }
  };
  function currentRoadName() {
    // The pill belongs to the puck: hidden after arriving, or while you look around the map
    if (!nav.on || nav.arrived || !nav.follow) return "";
    if (nav.onRoute) {
      // On the route: the name of the step the puck is on now
      const at = nav.alongMode && nav.dispAlong != null ? nav.dispAlong : nav.along;
      let st = null;
      for (const s of nav.steps) { if (s.along > at) break; st = s.st; }
      return st ? (st.name || (st.ref || "").split(";")[0]).trim() : "";
    }
    return nav.roadSnap ? nav.roadSnap.name || "" : "";
  }
  // Off the route: the name of the road the puck was placed on, read from the map already loaded
  function roadNameNear(p, bearing) {
    let feats;
    try { feats = map.querySourceFeatures("omt", { sourceLayer: "transportation_name" }); } catch (e) { return ""; }
    const kx = KY * Math.cos(toRad(p[1]));
    let best = 20, name = "";                             // never further than 20 m away
    for (const f of feats) {
      const label = f.properties.name || f.properties["name:latin"] || (f.properties.ref || "").split(";")[0];
      const g = f.geometry;
      if (!label || !g) continue;
      const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
      for (const c of lines) for (let i = 0; i < c.length - 1; i++) {
        const ax = (c[i][0] - p[0]) * kx, ay = (c[i][1] - p[1]) * KY;
        const dx = (c[i + 1][0] - c[i][0]) * kx, dy = (c[i + 1][1] - c[i][1]) * KY, L = dx * dx + dy * dy;
        if (!L) continue;
        const u = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / L)), d = Math.hypot(ax + dx * u, ay + dy * u);
        if (d >= best) continue;
        const a = Math.abs(angleDiff(bearingDeg(c[i], c[i + 1]), bearing));
        if (Math.min(a, 180 - a) > 35) continue;          // a road that only crosses this one
        best = d; name = label;
      }
    }
    return name;
  }

  /* ---------- Navigation extras: menu, compass, preview, speed, avatar ---------- */

  /* The bar grows and shrinks smoothly instead of jumping.
     change() alters what's inside; the bar slides from its old height to its new one.
     When closing, the content stays until the slide ends (then change() runs). */
  let navSlide = null;
  const NAV_EASE = "cubic-bezier(.22,.9,.24,1)";
  function slideNavBar(change, closing) {
    const bar = $("navBar");
    if (navSlide) { navSlide.cancel(); navSlide = null; }
    if (reduceMotion.matches || bar.hidden) { change(); return; }
    const from = bar.getBoundingClientRect().height;
    let to;
    if (closing) {
      // Measure the end height without showing it, then slide there with the content still in place
      const more = $("navMore"), was = more.hidden;
      more.hidden = true; to = bar.getBoundingClientRect().height; more.hidden = was;
    } else {
      change();
      to = bar.getBoundingClientRect().height;
    }
    if (Math.abs(from - to) < 2) { if (closing) change(); return; }
    bar.style.overflow = "hidden";
    const dur = Math.round(Math.min(460, 260 + Math.abs(to - from) * 0.35));
    const anim = bar.animate([{ height: from + "px" }, { height: to + "px" }], { duration: dur, easing: NAV_EASE, fill: "forwards" });
    if (closing) $("navMore").animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(10px)" }], { duration: dur * 0.6, easing: "ease-out", fill: "forwards" });
    navSlide = anim;
    let ended = false;
    const done = (finished) => {
      if (ended) return;
      ended = true;
      if (navSlide === anim) navSlide = null;
      if (!navSlide) bar.style.overflow = "";       // a newer slide may still be running
      if (closing) { if (finished) change(); $("navMore").getAnimations().forEach((a) => a.cancel()); }
      if (finished) anim.cancel();          // the held end height is no longer needed
    };
    anim.onfinish = () => done(true);
    anim.oncancel = () => done(false);
  }

  let navMoreOpen = false;            // where the bar is heading (it may still be sliding there)
  function setNavMore(open) {
    const isOpen = !$("navMore").hidden;
    navMoreOpen = open;
    if (open === isOpen && !navSlide) return;
    if (!open) { slideNavBar(() => applyNavMore(false), true); return; }
    slideNavBar(() => applyNavMore(true));
  }
  function applyNavMore(open) {
    $("navMore").hidden = !open;
    $("navGrip").setAttribute("aria-expanded", String(open));
    $("navGrip").setAttribute("aria-label", open ? tr("Fewer options") : tr("More options"));
    $("navBar").classList.toggle("open", open);
    if (!open) {
      $("navSteps").hidden = true; $("navMenu").hidden = false;
      if (!$("navAlong").hidden) closeAlong();
    }
  }

  /* ---------- Search along route ----------
     Finds places beside the road ahead (the next 30 km driving, 4 km walking or cycling)
     with one question to the Overpass API, and lists them in the order you'll reach them.
     "Add stop" sends you there first, then on to where you're going. */
  const ALONG = {
    fuel:    { many: () => tr("petrol stations"),  one: () => tr("Petrol station"),  icon: "i-fuel",    q: '["amenity"~"^(fuel|charging_station)$"]' },
    food:    { many: () => tr("places to eat"),    one: () => tr("Place to eat"),    icon: "i-food",    q: '["amenity"~"^(restaurant|fast_food|food_court)$"]' },
    coffee:  { many: () => tr("cafés"),            one: () => tr("Café"),            icon: "i-coffee",  q: '["amenity"="cafe"]' },
    prayer:  { many: () => tr("places of prayer"), one: () => tr("Place of prayer"), icon: "i-prayer",  q: '["amenity"="place_of_worship"]' },
    toilets: { many: () => tr("toilets"),          one: () => tr("Toilets"),         icon: "i-toilet",  q: '["amenity"="toilets"]' },
    parking: { many: () => tr("car parks"),        one: () => tr("Car park"),        icon: "i-parking", q: '["amenity"~"^(parking|motorcycle_parking)$"]' }
  };
  const along = { key: null, seq: 0, abort: null };
  function alongStatus(text) { $("alongStatus").textContent = text; }
  function openAlong() {
    if (!nav.on) return;
    navMoreOpen = true;
    slideNavBar(() => {
      applyNavMore(true);
      $("navMenu").hidden = true; $("navSteps").hidden = true; $("navAlong").hidden = false;
    });
    renderAlongStop();
    if (!along.key) alongStatus(tr("Pick what you need. ElaGo! looks along the road ahead of you."));
  }
  function closeAlong() {
    along.seq++;
    if (along.abort) along.abort.abort();
    along.key = null;
    $("navAlong").hidden = true;
    $("alongList").innerHTML = "";
    document.querySelectorAll("[data-along]").forEach((b) => b.setAttribute("aria-pressed", "false"));
    clearCategory();
  }
  function renderAlongStop() {
    $("alongStop").hidden = !nav.via;
    $("alongStopName").textContent = nav.via ? tr("Stop: {place}", { place: nav.via.name }) : "";
  }
  async function searchAlong(key) {
    const c = ALONG[key];
    if (!c || !nav.on) return;
    along.seq++;
    if (along.abort) along.abort.abort();
    along.key = key;
    document.querySelectorAll("[data-along]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.along === key)));
    $("alongList").innerHTML = "";
    clearCategory();
    if (!navigator.onLine) { alongStatus(tr("You're offline. Searching along the route needs the internet. Reconnect, then tap again.")); return; }
    const road = nav.mode === "car" || nav.mode === "moto";
    const reach = road ? 300 : 150;
    if (Math.min(nav.total, nav.along + (road ? 30000 : 4000)) - nav.along < 100) { alongStatus(tr("You're nearly there, so there's no road left to search.")); return; }
    alongStatus(tr("Finding {what} along your route…", { what: c.many() }));
    const seq = along.seq;
    along.abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; along.abort.abort(); }, 32000);
    try {
      const items = await alongItems(c, along.abort.signal);
      if (seq !== along.seq || !nav.on) return;
      if (!items.length) {
        alongStatus(tr("No {what} within {distance} of the road ahead. Try another kind of place.", { what: c.many(), distance: fmtDistance(reach) }));
        return;
      }
      alongStatus(tr("{n} {what} ahead, nearest first", { n: items.length, what: c.many() }));
      cat.items = items;
      showCatPins();
      renderAlongList(items, c);
    } catch (err) {
      if (seq !== along.seq) return;
      if (err.name === "AbortError" && !timedOut) return;
      alongStatus(navigator.onLine
        ? tr("The Overpass search service isn't answering. Tap the button again in a moment.")
        : tr("You're offline. Searching along the route needs the internet. Reconnect, then tap again."));
    } finally { clearTimeout(timer); }
  }
  // Places of one kind beside the road ahead, in the order you'll reach them
  async function alongItems(c, signal) {
    const road = nav.mode === "car" || nav.mode === "moto";
    const a0 = nav.along, a1 = Math.min(nav.total, a0 + (road ? 30000 : 4000));
    const reach = road ? 300 : 150;
    if (a1 - a0 < 100) return [];
    // The road ahead as a line of points about every 200 m (at most 150 points)
    const step = Math.max(200, (a1 - a0) / 150), pts = [];
    for (let a = a0; a < a1; a += step) pts.push(pointAt(a));
    pts.push(pointAt(a1));
    const line = pts.map((p) => p[1].toFixed(5) + "," + p[0].toFixed(5)).join(",");
    const query = "[out:json][timeout:10];nwr" + c.q + "(around:" + reach + "," + line + ");out center 80;";
    {
      const found = await askOverpass(query, signal);
      const from = Math.max(0, nav.idx - 5), seen = new Set();
      const items = found.map((e) => {
        const lat = e.lat != null ? e.lat : e.center && e.center.lat;
        const lon = e.lon != null ? e.lon : e.center && e.center.lon;
        if (lat == null || lon == null) return null;
        const t = e.tags || {};
        const hit = nearestOnRoute([lon, lat], from, nav.coords.length);
        if (!hit || hit.along < nav.along) return null;
        const cls = classFromOsm("amenity", t.amenity || "");
        const name = t.name || t.brand || t.operator || c.one();
        const k = name + "|" + Math.round(hit.along / 150);
        if (seen.has(k)) return null; // the same place drawn twice (e.g. a building and its point)
        seen.add(k);
        return { id: "osm:" + e.type.charAt(0).toUpperCase() + e.id, name, cls, hours: t.opening_hours || "", kind: window.ElagoStyle.familyOf(cls).label, addr: "",
                 lon, lat, ahead: hit.along - nav.along, off: hit.d };
      }).filter(Boolean).sort((a, b) => a.ahead - b.ahead).slice(0, 20);
      return items;
    }
  }
  function renderAlongList(items, c) {
    const ol = $("alongList");
    ol.innerHTML = "";
    items.forEach((it) => {
      const li = document.createElement("li");
      li.innerHTML = '<svg aria-hidden="true"><use href="#' + c.icon + '"/></svg><span class="step-text"><b></b><small></small></span><button type="button" class="along-add"></button>';
      li.querySelector("b").textContent = it.name;
      li.querySelector("small").textContent = tr("{distance} ahead", { distance: navDistance(it.ahead) }) +
        (it.off > 40 ? " · " + tr("{distance} off the route", { distance: navDistance(it.off) }) : "");
      const add = li.querySelector(".along-add");
      add.textContent = tr("Add stop");
      add.setAttribute("aria-label", tr("Add stop") + ": " + it.name);
      add.addEventListener("click", () => addStop(it));
      ol.append(li);
    });
  }
  /* ---------- Elara, ElaGo!'s own assistant ----------
     Tap the sparkle and say what you need, or type it. Elara is written into ElaGo!:
     no account, no key and no AI service. Your browser turns your speech into words
     (Chrome does this with Google's speech service). Elara reads those words here, on
     your device, and does what you asked with the same services as the rest of ElaGo!.
     She understands everyday requests in every language ElaGo! speaks. With Premium she answers
     general questions too: she works them out or looks them up on Wikipedia (elara-answers.js). */
  const ask = { rec: null, seq: 0, abort: null, items: [], focus: null, offerAt: 0, hideTimer: 0, voice: false };

  // Words → plain form: lower case, no accents or punctuation, a space at each end
  const plainText = (s) => " " + String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[.,!?;:"“”'‘’()\[\]。、，！？،؟「」…]/g, " ").replace(/-/g, " ").replace(/\s+/g, " ").trim() + " ";
  const LATIN = /^[a-z0-9 ]+$/;
  // A Latin word matches at the start of a word ("station" finds "stations");
  // a word ending in a space must match whole. Other scripts match anywhere.
  const prepWords = (list) => list.map((k) => plainText(k).trim() + (/\s$/.test(k) ? " " : ""));
  const hasAny = (t, list) => list.some((k) => (LATIN.test(k) ? t.includes(" " + k) : t.includes(k)));
  // Sounds like a general question, not something to do on the map. ASKS: surely; ASKS_MAYBE: when nothing else fits
  const ASKS = prepWords(["why", "explain", "tell me about", "tell me a ", "tell me more", "who is", "who was", "who were", "who s ", "who invented", "who made", "who wrote", "write ", "translate", "how do i ", "how do you",
    "how does", "how to", "how did", "what does", "what happens", "what happened", "what is a ", "what is an ", "what are", "give me", "teach me", "kenapa", "mengapa", "terangkan", "jelaskan", "ceritakan", "tulis", "terjemah", "siapa", "macam mana",
    "bagaimana", "cara ", "为什么", "解释", "谁", "翻译", "ஏன்", "விளக்கு", "யார்", "क्यों", "समझाओ", "कौन है", "कैसे", "なぜ", "どうして", "説明", "誰", "لماذا", "اشرح", "من هو", "من هي", "كيف",
    "por que", "explica", "quien ", "como se", "pourquoi", "explique", "qui est", "qui a ", "comment ", "quem ", "traduz", "traduce", "traduis"]);
  const ASKS_MAYBE = prepWords(["what", "which", "how", "when", "who", "whose", "is ", "are ", "do ", "does", "did ", "can ", "could", "should", "will ", "was ", "apa", "berapa", "bila", "adakah", "kapan", "什么", "几", "多少", "吗", "என்ன", "क्या",
    "कितन", "何", "ですか", "いつ", "ما ", "ماذا", "كم", "هل", "que ", "cual", "cuando", "cuant", "quel", "quoi", "est ce", "o que", "qual", "quant"]);
  const W = (o) => { const out = {}; Object.keys(o).forEach((k) => { out[k] = prepWords(o[k]); }); return out; };

  // What Elara listens for, in English, Malay, Indonesian, Chinese, Tamil, Hindi,
  // Japanese, Arabic, Spanish, French and Portuguese (all at once, so mixing is fine)
  const KINDS = W({
    fuel: ["petrol", "gas station", "gas ", "fuel", "diesel", "charging", "charger", "refuel", "filling station",
      "minyak", "stesen minyak", "isi minyak", "petronas", "shell ", "caltex", "petron", "bensin", "spbu", "pom bensin", "pertamina",
      "加油", "油站", "充电", "பெட்ரோல்", "எரிபொருள்", "पेट्रोल", "ईंधन", "डीजल", "ガソリン", "給油", "充電",
      "بنزين", "وقود", "gasolina", "gasolinera", "combustible", "essence", "carburant", "station service", "posto", "combustivel", "abastecer"],
    parking: ["parking", "car park", "carpark", "place to park", "park the car", "park my", "letak kereta", "tempat letak", "parkir",
      "停车", "பார்க்கிங்", "வாகன நிறுத்த", "पार्किंग", "駐車", "موقف سيارات", "مواقف", "aparcamiento", "estacionamiento", "aparcar",
      "estacionar", "parqueadero", "se garer", "stationner", "estacionamento"],
    toilets: ["toilet", "restroom", "bathroom", "washroom", "loo ", "wc ", "tandas", "kamar mandi", "kamar kecil",
      "厕所", "洗手间", "卫生间", "கழிப்பறை", "शौचालय", "टॉयलेट", "बाथरूम", "トイレ", "お手洗い", "مرحاض", "دورة مياه", "حمام",
      "bano", "aseo", "toilettes", "banheiro", "casa de banho", "sanitario"],
    prayer: ["pray", "mosque", "surau", "church", "temple", "musalla", "masjid", "solat", "sembahyang", "gereja", "kuil", "tokong",
      "musholla", "mushola", "musala", "sholat", "salat", "清真寺", "祈祷", "礼拜", "教堂", "寺庙", "பள்ளிவாசல்", "மசூதி", "கோயில்", "கோவில்",
      "தேவாலய", "தொழுகை", "मस्जिद", "मंदिर", "गुरुद्वारा", "चर्च", "नमाज", "प्रार्थना", "モスク", "礼拝", "教会", "お寺", "神社",
      "مسجد", "صلاة", "مصلى", "كنيسة", "جامع", "mezquita", "iglesia", "rezar", "oracion", "templo", "mosquee", "eglise", "prier", "priere",
      "mesquita", "igreja", "oracao"],
    coffee: ["coffee", "cafe", "starbucks", "latte", "kopi", "咖啡", "காபி", "காப்பி", "कॉफी", "कैफे", "コーヒー", "カフェ", "喫茶",
      "قهوة", "مقهى", "كافيه", "cafeteria"],
    food: ["food", "eat", "restaurant", "hungry", "lunch", "dinner", "breakfast", "makan", "restoran", "lapar", "warung", "mamak",
      "吃", "餐厅", "饭", "美食", "餐馆", "உணவு", "சாப்பிட", "உணவகம்", "खाना", "रेस्टोरेंट", "रेस्तरां", "भूख", "भोजन",
      "食事", "レストラン", "ご飯", "ごはん", "食べ", "طعام", "مطعم", "أكل", "جائع", "comida", "comer", "restaurante", "hambre",
      "manger", "nourriture", "faim", "dejeuner", "fome", "almoco", "jantar"],
    transit: ["bus stop", "train station", "mrt", "lrt", "monorail", "hentian bas", "halte", "stasiun", "地铁", "公交", "火车站",
      "ரயில் நிலைய", "பேருந்து நிறுத்த", "मेट्रो", "बस स्टॉप", "रेलवे स्टेशन", "駅", "バス停", "مترو", "محطة قطار", "محطة حافلات",
      "parada de autobus", "estacion de tren", "arret de bus", "gare", "ponto de onibus", "estacao de comboio", "estacao de trem"],
    parks: ["park ", "parks", "garden", "taman permainan", "公园", "பூங்கா", "पार्क ", "公園", "حديقة", "parque ", "jardin", "parc "]
  });
  const WORDS = W({
    help: ["help", "what can you do", "what can i say", "what do you do", "bantuan", "boleh buat apa", "apa yang boleh", "bisa apa",
      "帮助", "你能做什么", "உதவி", "मदद", "何ができ", "ヘルプ", "مساعدة", "ماذا يمكنك", "ayuda", "que puedes hacer", "aide ",
      "que peux tu", "que sais tu", "ajuda", "o que voce pode", "o que podes"],
    alerts: ["alerts only", "only alerts", "just alerts", "just the alerts", "amaran sahaja", "amaran saja", "peringatan saja", "hanya peringatan",
      "仅提醒", "只提醒", "எச்சரிக்கை மட்டும்", "केवल चेतावनी", "सिर्फ अलर्ट", "アラートのみ", "警告のみ", "التنبيهات فقط", "solo alertas",
      "alertes seulement", "seulement les alertes", "so alertas", "apenas alertas"],
    unmute: ["unmute", "voice on", "sound on", "turn on the voice", "turn the voice on", "turn on the sound", "talk again", "speak again",
      "hidupkan suara", "buka suara", "nyalakan suara", "aktifkan suara", "取消静音", "打开声音", "ஒலியை இயக்கு", "आवाज़ चालू", "आवाज चालू",
      "ミュート解除", "音声オン", "تشغيل الصوت", "activar sonido", "activa la voz", "active le son", "remets le son", "ativar som", "liga o som"],
    mute: ["mute", "silence", "be quiet", "quiet", "shut up", "voice off", "sound off", "no voice", "turn off the voice", "senyap", "diam",
      "bisukan", "matikan suara", "bisu", "静音", "关闭声音", "别说话", "ஒலியை அணை", "அமைதி", "म्यूट", "चुप", "आवाज़ बंद", "आवाज बंद",
      "ミュート", "静かに", "音声オフ", "كتم", "اسكت", "silencio", "silenciar", "callate", "muet", "tais toi", "coupe le son", "mudo", "cala "],
    toll: ["toll", "tol ", "收费", "过路费", "சுங்க", "टोल", "有料", "料金所", "رسوم", "peaje", "peage", "pedagio", "portagem"],
    allow: ["allow", "use toll", "use the toll", "take toll", "take the toll", "stop avoiding", "guna tol", "boleh tol", "pakai tol",
      "lewat tol", "jangan elak", "走收费", "用收费", "不再避开", "அனுமதி", "टोल ले", "टोल से", "有料道路を使", "استخدم", "usar peaje",
      "usa peaje", "dejar de evitar", "autorise", "prendre les peage", "ne plus eviter", "usar pedagio", "permitir", "parar de evitar"],
    remove: ["remove", "delete", "cancel", "skip", "drop ", "buang", "batal", "padam", "hapus", "lewati", "删除", "取消", "去掉", "跳过",
      "நீக்கு", "ரத்து", "हटा", "रद्द", "削除", "取り消", "キャンセル", "احذف", "إلغاء", "الغاء", "ازل", "quitar", "eliminar", "cancelar",
      "saltar", "supprime", "enleve", "annule", "retire", "remover", "tirar", "pular"],
    stop: ["stop", "perhentian", "hentian", "singgah", "persinggahan", "pemberhentian", "mampir", "停靠", "经停", "途经", "停留",
      "நிறுத்தம்", "स्टॉप", "पड़ाव", "経由", "立ち寄", "توقف", "parada", "escala", "arret", "etape", "paragem"],
    navWord: ["navigat", "directions", "route", "trip", "journey", "navigasi", "perjalanan", "laluan", "导航", "行程", "路线", "நேவிகேஷன்",
      "வழிசெலுத்த", "பயண", "नेविगेशन", "यात्रा", "ナビ", "案内", "ルート", "الملاحة", "الرحلة", "المسار", "navegacion", "viaje", "ruta",
      "navigation", "trajet", "itineraire", "navegacao", "viagem", "rota"],
    endVerb: ["stop", "end ", "exit", "cancel", "quit", "finish", "berhenti", "hentikan", "tamat", "keluar", "batal", "akhiri", "selesai",
      "停止", "结束", "退出", "取消", "நிறுத்து", "முடி", "बंद", "रोक", "खत्म", "終了", "止め", "やめ", "أوقف", "إنهاء", "انهاء", "detener",
      "terminar", "parar", "salir", "cancelar", "arrete", "quitter", "fin ", "encerrar", "sair", "acabar"],
    add: ["add", "stop at", "stop by", "go to", "take me to", "pull in", "tambah", "singgah", "pergi ke", "bawa saya ke", "berhenti di",
      "mampir", "添加", "停在", "带我去", "去那", "சேர்", "जोड़", "जोड़ो", "ले चलो", "追加", "寄って", "立ち寄", "أضف", "خذني",
      "anade", "agrega", "llevame", "para en", "ajoute", "emmene moi", "arrete toi", "adiciona", "leva me", "me leva", "para no"],
    it: ["it ", "that", "this one", "there ", "itu", "yang itu", "ke sana", "那个", "这个", "那里", "它", "அது", "அதை", "इसे", "उसे", "அங்கே", "वह", "वहाँ", "वहां",
      "それ", "そこ", "هذا", "هناك", "ese ", "esa ", "ahi", "celui", "la bas", "esse", "essa", "isso", "ali "],
    yes: ["yes", "yeah", "yep", "ok ", "okay", "sure", "please do", "ya ", "boleh", "baik", "好", "是的", "ஆம்", "சரி", "हाँ", "हां",
      "ठीक", "はい", "お願い", "نعم", "حسنا", "si ", "vale", "claro", "oui", "d accord", "sim", "pode"],
    first: ["first", "1st", "nearest", "closest", "pertama", "terdekat", "paling dekat", "第一", "最近", "முதல்", "पहला", "पहले",
      "सबसे नज़दीक", "सबसे पास", "最初", "一番近い", "1番", "الأول", "الاول", "الأقرب", "primer", "mas cercan", "premier", "premiere",
      "plus proche", "primeir", "mais proxim"],
    second: ["second", "2nd", "kedua", "第二", "இரண்டாவது", "दूसरा", "2番", "二番", "الثاني", "segundo", "segunda", "deuxieme"],
    third: ["third", "3rd", "ketiga", "第三", "மூன்றாவது", "तीसरा", "3番", "三番", "الثالث", "tercer", "troisieme", "terceir"],
    hours: ["close ", "closes", "closing", "closed", "open", "hours", "buka", "tutup", "waktu operasi", "jam operasi", "jam operasional", "营业", "关门", "开门",
      "几点关", "திறந்", "மூடு", "खुला", "खुलता", "बंद होता", "営業", "閉ま", "開い", "開店", "閉店", "يفتح", "يغلق", "مفتوح", "ساعات",
      "abierto", "cierra", "abre", "horario", "ouvert", "ferme", "horaires", "aberto", "fecha"],
    phone: ["phone", "number", "call ", "telefon", "nombor", "nomor", "hubungi", "电话", "தொலைபேசி", "எண்", "फ़ोन", "फोन", "नंबर",
      "電話", "هاتف", "رقم", "telefono", "numero", "llamar", "telephone", "appeler", "telefone", "ligar"],
    traffic: ["traffic", "congest", "jammed", "sesak", "kesesakan", "trafik", "lalu lintas", "macet", "堵车", "交通", "路况", "போக்குவரத்து",
      "ट्रैफिक", "ट्रैफ़िक", "जाम", "渋滞", "交通状況", "زحمة", "ازدحام", "مرور", "trafico", "atasco", "trafic", "embouteillage", "bouchon",
      "transito", "engarrafamento"],
    time: ["how long", "time left", "eta ", "arrive", "arrival", "when will i", "what time will", "how much longer", "how many minutes",
      "berapa lama", "bila sampai", "pukul berapa", "jam berapa", "tiba", "sampai bila", "kapan sampai", "还要多久", "多久", "几点到",
      "什么时候到", "到达", "எவ்வளவு நேரம்", "எப்போது", "कितना समय", "कब पहुँच", "कब पहुंच", "कितनी देर", "あとどれくらい", "何分",
      "何時に着", "到着", "متى", "كم من الوقت", "الوصول", "cuanto falta", "cuanto tiempo", "a que hora llego", "llegada", "llegar",
      "combien de temps", "quand", "arrivee", "arriver", "quanto tempo", "quando chego", "chegada", "chegar", "falta"],
    distance: ["how far", "distance", "km left", "kilometres left", "miles left", "berapa jauh", "jarak", "还有多远", "多远", "距离",
      "எவ்வளவு தூரம்", "தூரம்", "कितनी दूर", "दूरी", "どのくらい遠", "距離", "あと何キロ", "كم المسافة", "المسافة", "que distancia",
      "cuantos kilometros", "quelle distance", "a quelle distance", "quantos quilometros", "distancia"],
    next: ["next turn", "next direction", "next step", "where do i turn", "what s next", "which way", "where do i go", "belok", "seterusnya",
      "selepas ini", "simpang", "belokan", "berikutnya", "下一个", "怎么走", "下个路口", "அடுத்த", "अगला मोड़", "आगे कहाँ", "次の曲が",
      "次はどこ", "次の案内", "المنعطف التالي", "الاتجاه التالي", "proximo giro", "siguiente giro", "por donde", "prochain virage",
      "prochaine direction", "proxima curva", "proxima conversao", "por onde"],
    whereAmI: ["where am i", "my location", "what road", "which road", "what street", "which street", "di mana saya", "saya di mana",
      "lokasi saya", "jalan apa", "aku di mana", "我在哪", "这是什么路", "நான் எங்கே", "मैं कहाँ", "मैं कहां", "कौन सी सड़क", "ここはどこ",
      "今どこ", "何通り", "أين أنا", "اين انا", "ما هذا الشارع", "donde estoy", "que calle", "ou suis je", "ou je suis", "quelle rue",
      "onde estou", "que rua"],
    home: ["home", "rumah", "pulang", "回家", "家", "வீடு", "घर", "自宅", "帰る", "帰りたい", "المنزل", "البيت", "casa", "maison"],
    hello: ["hello", "hi ", "hey ", "halo", "hai ", "helo", "assalamualaikum", "selamat pagi", "selamat petang", "你好", "嗨", "வணக்கம்",
      "नमस्ते", "こんにちは", "مرحبا", "السلام عليكم", "hola", "bonjour", "salut", "ola ", "oi "],
    thanks: ["thank", "terima kasih", "makasih", "谢谢", "多谢", "நன்றி", "धन्यवाद", "शुक्रिया", "ありがとう", "شكرا", "gracias", "merci",
      "obrigad"],
    who: ["who are you", "your name", "siapa kamu", "siapa awak", "nama kamu", "nama awak", "你是谁", "你叫什么", "நீ யார்", "तुम कौन",
      "आप कौन", "あなたは誰", "名前は", "من أنت", "ما اسمك", "quien eres", "como te llamas", "qui es tu", "comment tu t appelles",
      "quem e voce", "quem es", "como se chama"],
    find: ["find", "search", "look for", "where is", "where s", "nearest", "show me", "is there", "any ", "cari", "mana ", "di mana",
      "ada tak", "ada ", "tunjuk", "找", "搜索", "哪里", "哪儿", "தேடு", "எங்கே", "ढूंढ", "ढूँढ", "खोज", "कहाँ", "कहां", "探", "検索",
      "どこ", "ابحث", "أين", "اين", "busca", "encuentra", "donde", "cherche", "trouve", "ou est", "ou y a", "procura", "encontra", "onde"],
    ahead: ["ahead", "on the way", "along", "on my route", "on the route", "di depan", "dalam perjalanan", "sepanjang", "前面", "路上",
      "沿途", "வழியில்", "முன்னால்", "रास्ते में", "आगे", "途中", "この先", "في الطريق", "امامي", "en el camino", "adelante", "en route",
      "sur la route", "devant", "no caminho", "a frente"],
    nearMe: ["near me", "around me", "near here", "around here", "where i am", "dekat sini", "sekitar sini", "dekat saya", "berhampiran saya",
      "di sini", "我附近", "这里", "இங்கே", "मेरे पास", "यहाँ", "この辺", "ここの近く", "بالقرب مني", "حولي", "cerca de mi", "aqui",
      "pres de moi", "autour de moi", "ici ", "perto de mim"],
    atDest: ["destination", "where i m going", "when i arrive", "when i get there", "destinasi", "tujuan", "目的地", "சேருமிட", "गंतव्य",
      "الوجهة", "destino", "a l arrivee"],
    never: ["never mind", "nevermind", "nothing", "tak apa", "takpe", "tidak apa", "tak jadi", "算了", "没事", "வேண்டாம்", "रहने दो",
      "कुछ नहीं", "なんでもない", "لا شيء", "انس الأمر", "olvidalo", "nada", "rien", "laisse tomber", "deixa pra la", "esquece"]
  });
  // Words that carry no meaning in a place search ("find me the nearest …")
  const FILLER = prepWords(["the", "a", "an", "me", "for", "please", "to", "is", "there", "i", "want", "need", "some", "any", "near", "nearby",
    "nearest", "closest", "around", "here", "go", "of", "in", "on", "my", "can", "you", "tolong", "saya", "aku", "nak", "mahu", "mau",
    "ingin", "yang", "ke", "di", "dekat", "berdekatan", "terdekat", "sini", "sila", "boleh", "请", "我", "想", "要", "的", "附近", "一个",
    "je", "veux", "le", "la", "les", "un", "une", "des", "du", "de", "el", "los", "las", "una", "quiero", "o", "os", "um", "uma", "quero",
    "mais", "mas", "proche", "cerca", "perto", "elara", "hey", "ok", "okay", "as", "one", "this", "and", "with", "sebagai", "satu"]);

  function showAsk(state, text, heard) {
    const card = $("askCard");
    card.hidden = false;
    card.dataset.state = state;
    $("askState").textContent = { listening: tr("Listening…"), thinking: tr("Thinking…") }[state] || "Elara";
    if (heard !== undefined) { $("askHeard").textContent = heard ? "“" + heard + "”" : ""; $("askHeard").hidden = !heard; }
    $("askReply").textContent = text || "";
    $("askReply").hidden = !text;
    setListening(state === "listening");
    if (state !== "answer") $("askList").innerHTML = "";
    armAskHide();
  }
  function setListening(on) {
    document.querySelectorAll(".elara-btn").forEach((b) => b.classList.toggle("listening", on));
  }
  // The card closes itself a little after Elara answers (not while you type)
  function armAskHide() {
    clearTimeout(ask.hideTimer);
    const card = $("askCard");
    if (card.hidden || card.dataset.state === "listening" || card.dataset.state === "thinking") return;
    if (document.activeElement === $("askInput") || $("askInput").value) return;
    ask.hideTimer = setTimeout(hideAsk, ($("askList").children.length ? 30000 : 15000) + $("askReply").textContent.length * 70);
  }
  function hideAsk() {
    clearTimeout(ask.hideTimer);
    if (ask.rec) finishListening(true);
    ask.seq++;
    if (ask.abort) ask.abort.abort();
    $("askCard").hidden = true;
    $("askInput").value = "";
    if (document.activeElement === $("askInput")) $("askInput").blur();
    setListening(false);
  }
  // Elara answers on screen, and out loud when you spoke to her
  const answers = ElagoAnswers.create({ lang: { wiki: I18N.code.split("-")[0], code: I18N.code } });
  function askSay(state, text) {
    showAsk(state, text);
    if (ask.voice) speak(text, false, { alert: true, always: true });
  }
  function openTyping(text) {
    showAsk("answer", text || "");
    clearTimeout(ask.hideTimer);
    $("askInput").focus();
  }

  function startListening() {
    if (ask.rec) { finishListening(false); return; }          // tap again: done talking
    unlockAudio();
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) { openTyping(tr("This browser can't turn speech into words. Type to Elara instead.")); return; }
    if (!navigator.onLine) { openTyping(tr("Speech needs the internet in this browser. Type to Elara instead.")); return; }
    stopSpeech();
    let r;
    try { r = new SpeechRec(); } catch (e) { openTyping(tr("This browser can't turn speech into words. Type to Elara instead.")); return; }
    r.lang = I18N.voice;
    r.interimResults = true;
    r.maxAlternatives = 3;
    r.continuous = false;
    const rec = { r, text: "", alts: [], err: "", cancel: false };
    const done = () => {
      if (ask.rec !== rec) return;
      ask.rec = null;
      setListening(false);
      if (rec.cancel) return;
      if (rec.text) { ask.voice = true; elara(rec.text, rec.alts); return; }
      const e = rec.err;
      openTyping(e === "not-allowed" || e === "service-not-allowed"
        ? (window.ElagoAndroid // the Android app asks Android, not a browser
          ? tr("Elara can't use the microphone. Allow it in Settings › Apps › ElaGo! › Permissions, or type instead.")
          : tr("Elara can't use the microphone. Allow it in your browser's site settings (the icon next to the address), or type instead."))
        : e === "network" ? tr("Speech needs the internet in this browser. Type to Elara instead.")
        : e === "audio-capture" ? tr("No microphone was found. Type to Elara instead.")
        : tr("I didn't hear anything. Tap the sparkle and try again, or type."));
    };
    r.onresult = (e) => {
      let t = "";
      for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      rec.text = t.trim();
      const last = e.results[e.results.length - 1];
      if (e.results.length === 1 && last.isFinal) rec.alts = Array.from(last).map((a) => a.transcript.trim()).filter(Boolean);
      $("askHeard").textContent = "“" + rec.text + "”";
      $("askHeard").hidden = !rec.text;
    };
    r.onerror = (e) => { rec.err = e.error || "error"; };
    r.onend = done;
    ask.rec = rec;
    try { r.start(); } catch (e) { ask.rec = null; openTyping(tr("I didn't hear anything. Tap the sparkle and try again, or type.")); return; }
    showAsk("listening", tr("Say what you need, like “find petrol ahead”."), "");
    // Safety net: stop listening after 12 s even if the browser never says it has finished
    setTimeout(() => {
      if (ask.rec !== rec) return;
      try { r.stop(); } catch (e) { /* ignore */ }
      setTimeout(done, 1500);
    }, 12000);
  }
  function finishListening(cancel) {
    const rec = ask.rec;
    if (!rec) return;
    if (cancel) {
      rec.cancel = true;
      ask.rec = null;
      setListening(false);
      try { rec.r.abort(); } catch (e) { /* ignore */ }
    } else {
      try { rec.r.stop(); } catch (e) { /* ignore */ }
    }
  }

  // Which of the places Elara just found you mean: by name, "the second one", or "it"
  function pickItem(t) {
    let best = null, bestScore = 0;
    ask.items.forEach((it) => {
      const words = plainText(it.name).trim().split(" ").filter((w) => w.length >= 3 || !LATIN.test(w));
      const score = words.filter((w) => (LATIN.test(w) ? t.includes(" " + w + " ") : t.includes(w))).length;
      if (score > bestScore) { best = it; bestScore = score; }
    });
    if (best) return best;
    const n = hasAny(t, WORDS.third) || / 3 /.test(t) ? 2 : hasAny(t, WORDS.second) || / 2 /.test(t) ? 1 : hasAny(t, WORDS.first) || / 1 /.test(t) ? 0 : -1;
    if (n >= 0 && ask.items[n]) return ask.items[n];
    return null;
  }
  const kindOf = (t) => Object.keys(KINDS).find((k) => hasAny(t, KINDS[k])) || null;
  const kindLabel = (k) => (ALONG[k] ? ALONG[k].many() : CATS[k] ? CATS[k].many : "");
  function searchWords(t) {
    let q = t;
    [].concat(WORDS.find, WORDS.ahead, WORDS.nearMe, WORDS.atDest, WORDS.add, WORDS.it, WORDS.yes, WORDS.first, WORDS.second, WORDS.third, WORDS.stop).forEach((k) => {
      q = LATIN.test(k) ? q.split(" " + k.trim() + " ").join(" ") : q.split(k).join(" ");
    });
    const kept = q.trim().split(/\s+/).filter((w) => w && !FILLER.includes(w + " ") && !FILLER.includes(w));
    return kept.join(" ").trim();
  }

  // Understand what you said, then do it
  function elara(text, alts) {
    const tries = [text].concat((alts || []).filter((a) => a && a !== text));
    // A second guess from the speech service wins only if the first meant nothing
    let t = plainText(tries[0]), said = text;
    if (!hasAny(t, ASKS)) for (const a of tries) { const p = plainText(a); if (understood(p)) { t = p; said = a; break; } }
    const seq = ++ask.seq;
    if (ask.abort) ask.abort.abort();
    ask.abort = new AbortController();
    showAsk("thinking", "", text);
    run(t, seq, ask.abort.signal, said).catch((err) => {
      if (seq !== ask.seq) return;
      askSay("answer", !navigator.onLine ? tr("You're offline, so I can't do that right now.")
        : tr("That service isn't answering right now. Try again in a moment."));
    });
  }
  const understood = (t) => !!kindOf(t) || Object.keys(WORDS).some((k) => k !== "it" && k !== "find" && hasAny(t, WORDS[k]));

  // Any question at all (Premium). true: dealt with here
  async function askAnything(q, seq, signal, say) {
    if (!ElagoPremium.shown) return false;
    const more = (...kids) => { if (seq !== ask.seq) return; const li = document.createElement("li"); li.className = "ask-more"; li.append(...kids); $("askList").append(li); armAskHide(); };
    const button = (text, run) => { const b = document.createElement("button"); b.type = "button"; b.className = "row-btn"; b.textContent = text; b.addEventListener("click", () => run(b)); return b; };
    if (!ElagoPremium.can("askAnything")) {
      say(tr("I can answer general questions with the Premium Pack."));
      if (!nav.on) more(button(tr("See the Premium Pack"), () => { hideAsk(); premium.gate("askAnything"); }));
      return true;
    }
    const a = await answers.answer(q, { short: nav.on || ask.voice, signal });
    if (seq !== ask.seq) return true;
    say(!a ? (navigator.onLine ? tr("I couldn't find an answer to that.") : tr("You're offline, so I can't look that up."))
      : a.cant ? tr("I can't do that one. I can look up facts, do sums, and help with your trip.") : a.text);
    if (a && a.from && a.from[0]) {
      const l = document.createElement("a");
      l.href = a.from[0].url; l.target = "_blank"; l.rel = "noopener"; l.className = "link-btn"; l.textContent = "Wikipedia: " + a.from[0].title;
      more(l);
    }
    return true;
  }

  async function run(t, seq, signal, raw) {
    const has = (k) => hasAny(t, WORDS[k]);
    const kind = kindOf(t);
    const say = (s) => { if (seq === ask.seq) askSay("answer", s); };
    const notNav = () => say(tr("You're not navigating right now. Pick a place, then tap Directions."));
    const words = t.trim().split(" ").length;

    if (has("never") && words <= 3) { hideAsk(); return; }
    if (has("who")) return say(tr("I'm Elara, the guide inside ElaGo!. I work right here on your device, with no account."));
    const mapWords = ["home", "next", "whereAmI", "navWord", "toll", "mute", "unmute", "alerts"].some(has) || (nav.on && (has("traffic") || has("time") || has("distance"))) || / (get|go) to /.test(t);
    if (((hasAny(t, ASKS) && !mapWords) || ElagoAnswers.calc(raw) || ElagoAnswers.units(raw)) && await askAnything(raw, seq, signal, say)) return;
    if (has("help")) return say(tr("I can find petrol, food, coffee, toilets, parking or a place to pray, add or remove a stop, tell you the time left, the next turn or the traffic, avoid tolls, change the sound, take you Home, or stop navigation."));

    // Sound
    if (has("alerts")) return setSound("alerts", say);
    if (has("unmute")) return setSound("on", say);
    if (has("mute")) return setSound("off", say);

    // Tolls
    if (has("toll")) {
      if (!nav.on) return say(tr("Start directions first, then ask me to avoid tolls."));
      if (nav.mode !== "car" && nav.mode !== "moto") return say(tr("Walking and cycling routes have no tolls."));
      nav.noTolls = !has("allow");
      if (loc.fix) reroute(loc.fix, true);
      return say(nav.noTolls ? tr("Okay, avoiding tolls.") : tr("Okay, toll roads are allowed again."));
    }

    // Stops and navigation
    if (has("remove") && has("stop") && !has("navWord")) {
      if (!nav.via) return say(tr("There's no stop to remove."));
      removeStop();
      return say(tr("Okay, the stop is removed."));
    }
    if (has("endVerb") && has("navWord") && !kind) {
      if (!nav.on) return say(tr("You're not navigating right now."));
      endNav();
      return say(tr("Okay, navigation stopped."));
    }
    const recentOffer = nav.on && ask.items.length && Date.now() - ask.offerAt < 120000;
    const wantsAdd = has("add") || (has("stop") && ask.items.length && pickItem(t)) || (recentOffer && has("yes") && words <= 4);
    if (wantsAdd && !has("hours") && !has("phone") && (nav.on || (!kind && !searchWords(t)))) {
      if (!nav.on) return say(tr("Start directions first, then I can add a stop."));
      let it = ask.items.length ? pickItem(t) : null;
      const rest = searchWords(t);
      if (!it && ask.focus && (has("it") || has("yes") || (recentOffer && rest.length <= 3))) it = ask.focus;
      if (!it && kind) return find(kind, "route", "", true, seq, signal, say);
      if (!it && rest) return find(null, "me", rest, true, seq, signal, say);
      if (!it) return say(tr("Which place? Ask me to find one first, like “find petrol ahead”."));
      addStop(it);
      ask.focus = it;
      ask.offerAt = 0;
      return say(tr("Okay, adding {place} as a stop.", { place: it.name }));
    }

    // Opening hours and phone numbers of a place Elara found, your stop, or where you're going
    if ((has("hours") || has("phone")) && !kind) {
      const it = (ask.items.length && pickItem(t)) || ask.focus || nav.via || (nav.on && nav.dest) || place;
      if (!it) return say(tr("Which place? Ask me to find one first, like “find petrol ahead”."));
      return placeInfo(it, has("phone") && !has("hours") ? "phone" : "hours", seq, signal, say);
    }

    // Places
    if (kind) {
      const where = has("atDest") && nav.on ? "destination" : has("nearMe") ? "me" : nav.on ? "route" : "me";
      return find(kind, where, "", false, seq, signal, say);
    }

    // Your trip
    if (has("traffic")) {
      if (!nav.on) return notNav();
      const live = nav.r && nav.r.live;
      if (!live || live.cover < 0.3) return say(tr("I can't see live traffic on this route right now."));
      const extra = Math.round(live.extra / 60);
      return say(extra >= 1 ? tr("Traffic adds about {n} min to your trip.", { n: extra }) : tr("No traffic delays on your route."));
    }
    if (has("next")) {
      if (!nav.on) return notNav();
      const [k1] = nextSteps();
      if (k1 == null) return say(tr("Keep going. {place} is just ahead.", { place: nav.dest.name }));
      const s1 = nav.steps[k1];
      const d = Math.max(0, s1.along - nav.along);
      const next = tr("In {distance}, {instruction}", { distance: spokenDistance(niceDistance(d)),
        instruction: lowerFirst(instruction(s1.st, k1 === nav.steps.length - 1, { spoken: true })) });
      return say(/[.!?。]$/.test(next) ? next : next + ".");
    }
    if (has("distance") && !has("time")) {
      if (!nav.on) return notNav();
      return say(tr("{distance} to go.", { distance: spokenDistance(Math.max(0, nav.total - nav.along)) }));
    }
    if (has("time")) {
      if (!nav.on) return notNav();
      const sec = remainingSeconds();
      return say(tr("{duration} left. You'll arrive at {time}.", { duration: fmtDuration(sec), time: fmtArrival(sec) }));
    }
    if (has("whereAmI")) return whereAmI(seq, signal, say);
    if (has("home") && !has("find")) {
      const h = getHome();
      if (!h) { hideAsk(); openSearch("search", tr("Set your Home"), null, "home"); return; }
      if (nav.on) endNav(true);
      onHomeChip();
      return say(tr("Here's the way Home. Tap Start when you're ready."));
    }
    if (has("thanks")) return say(tr("You're welcome."));
    if (has("hello") && words <= 4) return say(tr("Hi, I'm Elara. How can I help?"));

    if (hasAny(t, ASKS_MAYBE) && !has("find") && await askAnything(raw, seq, signal, say)) return;

    // Anything else that sounds like a place: "find Pavilion", "McDonald's"
    const q = searchWords(t);
    if (q && (has("find") || words <= 4)) {
      const where = has("atDest") && nav.on ? "destination" : "me";
      return find(null, where, q, false, seq, signal, say);
    }
    if (await askAnything(raw, seq, signal, say)) return;
    return say(tr("Sorry, I didn't catch that. Try “find petrol ahead” or “how long left”."));
  }

  function setSound(mode, say) {
    nav.sound = mode;
    store.set("sound", mode);
    renderMute();
    say(mode === "off" ? tr("Okay, voice directions are muted.") : mode === "alerts" ? tr("Okay, alerts only.") : tr("Okay, voice directions are on."));
  }

  // Look for places: beside the road ahead, around you, or around where you're going
  async function find(kind, where, query, addFirst, seq, signal, say) {
    const label = kind ? kindLabel(kind) : "";
    const abroad = query && !kind && !nav.on ? exactCountry(query.replace(/^(please )?(go|navigate|take me|drive|directions?|route|bring me|bawa saya|pergi|pandu|arah)( (to|ke))? /i, "")) : null;
    if (abroad) {
      const pl = countryPlace(abroad);
      openPlace(Object.assign({ zoomTo: true }, pl));
      ask.focus = pl; ask.items = [pl];
      return say(tr("Here is {place}. Tap Directions to go to {city}.", { place: pl.name, city: pl.city }));
    }
    if (!navigator.onLine) return say(tr("You're offline, so I can't search right now."));
    let items = [];
    if (where === "route" && kind && ALONG[kind]) {
      items = (await alongItems(ALONG[kind], signal)).slice().sort((a, b) => a.ahead - b.ahead);
    } else if (!nav.on && kind && CATS[kind] && !query) {
      // On the Explore screen the nearby buttons do the work, so the list and pins appear as usual
      clearCategory();
      if (await runCategory(kind) === "error") throw new Error("search");
      const centre = loc.fix && loc.following ? [loc.fix.lon, loc.fix.lat] : map.getCenter().toArray();
      items = cat.items.map((it) => Object.assign({}, it, { dist: distanceM(centre, [it.lon, it.lat]) })).sort((a, b) => a.dist - b.dist);
    } else {
      const at = where === "destination" && nav.dest ? [nav.dest.lon, nav.dest.lat]
        : loc.fix ? [loc.fix.lon, loc.fix.lat] : map.getCenter().toArray();
      const tags = kind === "toilets" ? ["amenity:toilets"] : kind && CATS[kind] ? CATS[kind].tags : null;
      const url = tags
        ? CFG.searchReverse + "?lon=" + at[0].toFixed(4) + "&lat=" + at[1].toFixed(4) + "&radius=3&limit=15" +
          tags.map((x) => "&osm_tag=" + encodeURIComponent(x)).join("")
        : CFG.search + "?q=" + encodeURIComponent(query) + "&limit=10&lon=" + at[0].toFixed(3) + "&lat=" + at[1].toFixed(3) +
          "&zoom=14&location_bias_scale=0.6";
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      items = (data.features || []).map(fromPhoton).filter((it) => it.name !== tr("Unnamed place") && it.name !== "Unnamed place")
        .map((it) => Object.assign(it, { dist: distanceM(at, [it.lon, it.lat]) }))
        .filter((it) => it.dist < 30000).sort((a, b) => a.dist - b.dist);
      if (items.length) {
        cat.items = items.slice(0, 10);
        showCatPins();
        if (!nav.on) {
          stopFollowing();
          const pts = cat.items.map((i) => [i.lon, i.lat]).concat([at]);
          map.fitBounds([[Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))],
            [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]],
            { padding: 60, maxZoom: 16, duration: reduceMotion.matches ? 0 : 700 });
        }
      }
    }
    if (seq !== ask.seq) return;
    const count = items.length;
    items = items.slice(0, 8);
    ask.items = items;
    ask.focus = items[0] || null;
    if (!items.length) {
      return say(query ? tr("I couldn't find “{query}” nearby.", { query })
        : where === "route" ? tr("I couldn't find any {what} ahead.", { what: label })
        : tr("I couldn't find any {what} nearby.", { what: label }));
    }
    const first = items[0];
    const howFar = (it) => it.ahead != null ? tr("{distance} ahead", { distance: spokenDistance(it.ahead) })
      : tr("{distance} away", { distance: spokenDistance(it.dist) });
    if (addFirst && nav.on) {
      addStop(first);
      ask.offerAt = 0;
      renderAskList(items);
      return say(tr("Okay, adding {place} as a stop.", { place: first.name }) + " " + howFar(first) + ".");
    }
    let s = count > 1
      ? (query ? tr("I found {count} places for “{query}”.", { count, query }) : tr("I found {count} {what}.", { count, what: label })) + " "
      : "";
    s += tr("The nearest is {place}, {distance}.", { place: first.name, distance: howFar(first) });
    if (nav.on) { s += " " + tr("Say “add it” to stop there."); ask.offerAt = Date.now(); }
    say(s);
    renderAskList(items);
  }

  // Is it open? What's the number?
  async function placeInfo(it, want, seq, signal, say) {
    let hours = it.hours || null, phone = it.phone || null;
    const ref = String(it.id || "").replace(/^osm:/, "");
    if ((want === "phone" ? !phone : !hours) && /^[NWR]\d+$/.test(ref)) {
      showAsk("thinking", "");
      const wait = details.lastAt + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      details.lastAt = Date.now();
      const res = await fetch(CFG.placeDetails + "?osm_ids=" + ref + "&format=json&extratags=1", { signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const d = (await res.json())[0];
      const x = (d && d.extratags) || {};
      hours = hours || x.opening_hours || null;
      phone = phone || x.phone || x["contact:phone"] || null;
    }
    if (seq !== ask.seq) return;
    ask.focus = it;
    if (want === "phone") {
      return say(phone ? tr("The number for {place} is {phone}.", { place: it.name, phone: phone.split(";")[0].trim() })
        : tr("I don't have a phone number for {place}.", { place: it.name }));
    }
    const h = hours && parseHours(hours);
    if (!h) return say(tr("I don't have opening hours for {place}.", { place: it.name }));
    const st = hoursStatus(h, new Date());
    if (st.always) return say(tr("{place} is open 24 hours.", { place: it.name }));
    if (st.open) return say(tr("{place} is open now, {when}.", { place: it.name, when: tr("closes {time}", { time: fmtWhen(st.at, st.t) }) }));
    if (st.at != null) return say(tr("{place} is closed now, {when}.", { place: it.name, when: tr("opens {time}", { time: fmtWhen(st.at, st.t) }) }));
    return say(tr("{place} is closed now.", { place: it.name }));
  }

  async function whereAmI(seq, signal, say) {
    if (!loc.fix) return say(tr("I don't know where you are yet. Waiting for your position…"));
    const r = await reverseLookup({ lat: loc.fix.lat, lon: loc.fix.lon }, signal);
    if (seq !== ask.seq) return;
    const p = (r && r.p) || {};
    const road = p.street || (p.osm_key === "highway" ? p.name : "");
    const area = p.district || p.locality || p.city || "";
    if (road) return say(tr("You're on {road}.", { road }) + (area && area !== road ? " " + tr("That's in {area}.", { area }) : ""));
    if (p.name || area) return say(tr("You're near {place}.", { place: p.name || area }));
    return say(tr("I can't name this spot. Your position is on the map."));
  }

  function renderAskList(items) {
    const ol = $("askList");
    ol.innerHTML = "";
    items.slice(0, 5).forEach((it) => {
      const li = document.createElement("li");
      li.innerHTML = '<svg aria-hidden="true"><use href="#i-pin-drop"/></svg><span class="step-text"><b></b><small></small></span>';
      li.querySelector("b").textContent = it.name;
      li.querySelector("small").textContent = it.ahead != null ? tr("{distance} ahead", { distance: navDistance(it.ahead) })
        : it.dist != null ? tr("{distance} away", { distance: navDistance(it.dist) }) : it.kind;
      const b = document.createElement("button");
      b.type = "button"; b.className = "along-add";
      if (nav.on) {
        b.textContent = tr("Add stop");
        b.addEventListener("click", () => { addStop(it); hideAsk(); });
      } else {
        b.textContent = tr("Open");
        b.addEventListener("click", () => { hideAsk(); openPlace(it); });
      }
      li.append(b);
      ol.append(li);
    });
    armAskHide();
  }

  function addStop(it) {
    if (!nav.on || !loc.fix) { toast(tr("Waiting for your position…")); return; }
    nav.via = { lon: it.lon, lat: it.lat, name: it.name, along: null };
    setNavMore(false);
    toast(tr("Going to {place} first", { place: it.name }));
    reroute(loc.fix, true);
  }
  function removeStop() {
    if (!nav.via) return;
    nav.via = null;
    renderAlongStop();
    if (loc.fix) reroute(loc.fix, true);
  }
  function reachedStop() {
    const name = nav.via.name;
    nav.via = null;
    speak(tr("You've reached {place}.", { place: name }), false, { alert: true });
    toast(tr("You've reached {place}. Directions carry on to where you're going.", { place: name }), 5000);
  }

  function renderCompass() {
    // Only when it really changed: this runs in every frame of the drive
    const b = map ? Math.round(map.getBearing()) : 0, key = b + "|" + !!nav.northUp + "|" + I18N.code;
    if (key === nav.compassKey) return;
    nav.compassKey = key;
    $("navNeedle").style.transform = "rotate(" + (-b).toFixed(1) + "deg)";
    $("navCompass").setAttribute("aria-pressed", String(!!nav.northUp));
    $("navCompass").setAttribute("aria-label", nav.northUp ? tr("Turn with the road") : tr("North up"));
  }

  function renderSpeed(lost) {
    const sp = loc.fix && loc.fix.speed;
    const ok = !lost && typeof sp === "number" && sp >= 0 && isFinite(sp);
    const v = ok ? (useMiles() ? sp * 2.236936 : sp * 3.6) : null;
    $("navSpeedVal").textContent = v == null ? "--" : Math.round(v).toLocaleString(LOC);
    $("navSpeedUnit").textContent = useMiles() ? "mph" : "km/h";
  }

  // The whole road still ahead, seen from above
  function previewRoute() {
    if (!nav.on || !map || !nav.coords.length) return;
    setNavMore(false);
    navStopFollow();
    const rest = nav.coords.slice(Math.max(0, nav.idx));
    if (nav.snap) rest.unshift(nav.snap);
    const b = new maplibregl.LngLatBounds(rest[0], rest[0]);
    rest.forEach((c) => b.extend(c));
    const h = window.innerHeight;
    const top = $("navBanner").getBoundingClientRect().bottom + 16;
    const bottom = h - $("navBar").getBoundingClientRect().top + 16;
    const wide = window.innerWidth >= 900;
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    const cam = map.cameraForBounds(b, { padding: { top, bottom, left: wide ? 480 : 24, right: 80 }, bearing: 0 });
    if (!cam) return;
    fly({ center: cam.center, zoom: Math.min(cam.zoom, 17), bearing: 0, pitch: 0, duration: reduceMotion.matches ? 0 : 900 }, renderCompass);
  }

  async function shareArrival() {
    if (!nav.on) return;
    const sec = remainingSeconds();
    const text = tr("I'm on my way to {place}. I should arrive around {time}.", { place: nav.dest.name, time: fmtArrival(sec) });
    if (navigator.share) {
      try { await navigator.share({ text }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    copyText(text, tr("Message copied — paste it into a chat"));
  }

  function renderNavSteps() {
    const list = $("navStepList");
    list.innerHTML = "";
    const [k1] = nextSteps();
    if (k1 == null) return;
    for (let k = k1; k < nav.steps.length; k++) {
      const st = nav.steps[k];
      const li = document.createElement("li");
      const a = arrowFor(st.st);
      li.innerHTML = '<svg aria-hidden="true" viewBox="' + (a.id === "t-arrive" ? ARRIVE_BOX : "0 0 24 24") + '"' +
        (a.flip ? ' class="flip"' : "") + '><use href="#' + a.id + '"/></svg><span class="step-text"></span><span class="step-dist"></span>';
      li.querySelector(".step-text").textContent = instruction(st.st, k === nav.steps.length - 1);
      li.querySelector(".step-dist").textContent = navDistance(Math.max(0, st.along - nav.along));
      if (k === k1) li.className = "next";
      list.append(li);
    }
  }

  /* Driving avatar: the shape and colour of you on the map while navigating.
     Drawn from above, pointing up; kept in this browser only. */
  const AVATAR_SHAPES = ["arrow", "car", "suv", "sports", "moto"];
  const AVATAR_NAMES = { arrow: "Arrow", car: "Car", suv: "SUV", sports: "Sports car", moto: "Motorbike" };
  const VEHICLES = ["car", "suv", "sports", "moto"];
  // Emoji avatars, drawn in your phone's or computer's own emoji style
  const AVATAR_EMOJI = ["🚗", "🚕", "🚙", "🏎️", "🚓", "🚑", "🚒", "🚐", "🛻", "🚚", "🚛", "🚜", "🚌", "🚎", "🏍️", "🛵",
    "🚲", "🛴", "🛹", "🦽", "🚀", "🛸", "✈️", "🚁", "⛵", "🚤", "🐶", "🐱", "🐭", "🐰", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁",
    "🐮", "🐷", "🐸", "🐵", "🐧", "🐢", "🐙", "🦖", "🦄", "🐝", "🦋", "🐬", "🐳", "🦈", "😀", "😎", "🤩", "🥳", "😺", "👻",
    "👽", "🤖", "🎃", "⭐", "🌈", "🔥", "⚡", "💎", "❤️", "🍕", "🍩", "🎈", "🎮", "👑", "🌸", "🌵"];
  const AVATAR_COLORS = ["#0A5BEF", "#7B3FE4", "#E3125C", "#E53935", "#F57C00", "#F2C200", "#1FA34A", "#00A3A3", "#F4F6F8", "#20252D"];
  const getAvatar = () => {
    const a = store.get("avatar", null) || {};
    const shape = a.shape === "dot" ? "emoji" : a.shape;            // the old Dot became the emoji choice
    return { shape: AVATAR_SHAPES.includes(shape) || shape === "emoji" ? shape : "arrow",
             color: /^#[0-9a-f]{6}$/i.test(a.color || "") ? a.color : AVATAR_COLORS[0],
             emoji: AVATAR_EMOJI.includes(a.emoji) ? a.emoji : AVATAR_EMOJI[0] };
  };
  function shade(hex, k) {             // k > 0 lighter, k < 0 darker
    const n = parseInt(hex.slice(1), 16);
    const ch = [n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.round(k > 0 ? c + (255 - c) * k : c * (1 + k)));
    return "#" + ch.map((c) => c.toString(16).padStart(2, "0")).join("");
  }
  // Indicator lamps for the drawn avatars: amber dots at the corners, or arrows beside round ones
  const SIG_DOTS = { car: [[21, 11], [21, 53]], suv: [[20.5, 9.5], [20.5, 55]], sports: [[22, 12], [22, 50]], moto: [[22, 20.5], [29, 56]] };
  function signalSvg(shape) {
    const amber = 'fill="#FFA41C" stroke="#fff" stroke-width="1"';
    if (SIG_DOTS[shape]) return SIG_DOTS[shape].map(([x, y]) =>
      '<circle class="sig sig-l" cx="' + x + '" cy="' + y + '" r="3" ' + amber + '/><circle class="sig sig-r" cx="' + (64 - x) + '" cy="' + y + '" r="3" ' + amber + '/>').join("");
    return '<path class="sig sig-l" d="M1.5 32 9 25v14Z" ' + amber + '/><path class="sig sig-r" d="M62.5 32 55 25v14Z" ' + amber + '/>';
  }
  function avatarSvg(shape, color, emoji) {
    // The puck gets a soft blue halo behind it, shown only when GPS is less exact
    return (shape === "arrow" ? '<circle class="puck-halo" cx="32" cy="32" r="42"/>' : "") + avatarBody(shape, color, emoji) + signalSvg(shape);
  }
  function avatarBody(shape, color, emoji) {
    const c = color, d = shade(color, -0.38), l = shade(color, 0.42), glass = "#17202C";
    const line = (parseInt(c.slice(1), 16) > 0xE0E0E0) ? "#5D6B7E" : "#FFFFFF";
    switch (shape) {
      case "car": return '<g class="me-arrow-shape av">' +
        '<rect x="17.5" y="24" width="4" height="4.5" rx="1.6" fill="' + d + '"/><rect x="42.5" y="24" width="4" height="4.5" rx="1.6" fill="' + d + '"/>' +
        '<rect x="20" y="8.5" width="24" height="47" rx="9.5" fill="' + c + '" stroke="' + d + '" stroke-width="1.3"/>' +
        '<path d="M22.6 23.5Q32 18.6 41.4 23.5L39.8 31H24.2Z" fill="' + glass + '"/>' +
        '<rect x="24.2" y="31" width="15.6" height="11.5" rx="2.5" fill="' + l + '"/>' +
        '<path d="M24.4 42.5H39.6L41 48Q32 51.2 23 48Z" fill="' + glass + '"/>' +
        '<rect x="22.6" y="9.6" width="5.4" height="2.6" rx="1.3" fill="#FFF4C2"/><rect x="36" y="9.6" width="5.4" height="2.6" rx="1.3" fill="#FFF4C2"/>' +
        '<rect x="22.6" y="52" width="5.4" height="2" rx="1" fill="#FF3B3B"/><rect x="36" y="52" width="5.4" height="2" rx="1" fill="#FF3B3B"/></g>';
      case "suv": return '<g class="me-arrow-shape av">' +
        '<rect x="16.5" y="21" width="4" height="5" rx="1.6" fill="' + d + '"/><rect x="43.5" y="21" width="4" height="5" rx="1.6" fill="' + d + '"/>' +
        '<rect x="19" y="7" width="26" height="50" rx="6.5" fill="' + c + '" stroke="' + d + '" stroke-width="1.3"/>' +
        '<path d="M21.8 19.5Q32 16 42.2 19.5L41 27H23Z" fill="' + glass + '"/>' +
        '<rect x="23" y="27" width="18" height="21" rx="2.5" fill="' + l + '"/>' +
        '<path d="M25.5 29v17M38.5 29v17" stroke="' + d + '" stroke-width="1.6" stroke-linecap="round"/>' +
        '<rect x="23" y="49.5" width="18" height="4.5" rx="1.5" fill="' + glass + '"/>' +
        '<rect x="21.5" y="8" width="6" height="2.6" rx="1.3" fill="#FFF4C2"/><rect x="36.5" y="8" width="6" height="2.6" rx="1.3" fill="#FFF4C2"/>' +
        '<rect x="21" y="55" width="5" height="1.6" rx=".8" fill="#FF3B3B"/><rect x="38" y="55" width="5" height="1.6" rx=".8" fill="#FF3B3B"/></g>';
      case "sports": return '<g class="me-arrow-shape av">' +
        '<path d="M32 6.5C40.5 6.5 44.5 13 44.5 22V47.5C44.5 53.5 40 57 32 57S19.5 53.5 19.5 47.5V22C19.5 13 23.5 6.5 32 6.5Z" fill="' + c + '" stroke="' + d + '" stroke-width="1.3"/>' +
        '<path d="M29.4 7.2V56.3M34.6 7.2V56.3" stroke="' + line + '" stroke-width="2.2" opacity=".85"/>' +
        '<path d="M23.4 25Q32 20.5 40.6 25L39.2 33.5H24.8Z" fill="' + glass + '"/>' +
        '<path d="M24.8 41.5H39.2L40 46Q32 48.5 24 46Z" fill="' + glass + '"/>' +
        '<path d="M22 50.5H42" stroke="' + d + '" stroke-width="2.4" stroke-linecap="round"/>' +
        '<path d="M22.5 12.5 27 10.5M41.5 12.5 37 10.5" stroke="#FFF4C2" stroke-width="2.2" stroke-linecap="round"/></g>';
      case "moto": return '<g class="me-arrow-shape av">' +
        '<rect x="29.2" y="5.5" width="5.6" height="13" rx="2.8" fill="#1B2330"/><rect x="29.2" y="45.5" width="5.6" height="13" rx="2.8" fill="#1B2330"/>' +
        '<path d="M21.5 20.5H42.5" stroke="#1B2330" stroke-width="2.8" stroke-linecap="round"/>' +
        '<path d="M32 14.5C36.6 14.5 38.5 20 38.5 27S36.6 48 32 48 25.5 34 25.5 27 27.4 14.5 32 14.5Z" fill="' + c + '" stroke="' + d + '" stroke-width="1.2"/>' +
        '<ellipse cx="32" cy="34" rx="9.5" ry="5" fill="' + d + '"/>' +
        '<circle cx="32" cy="32.5" r="5.4" fill="' + l + '" stroke="' + d + '" stroke-width="1.2"/>' +
        '<circle cx="32" cy="13.5" r="1.8" fill="#FFF4C2"/></g>';
      case "emoji": {
        const t = document.createElement("span");
        t.textContent = emoji || AVATAR_EMOJI[0];
        return '<circle class="me-arrow-ring" cx="32" cy="32" r="27"/>' +
          '<text class="av-emoji" x="32" y="34" text-anchor="middle" dominant-baseline="central" font-size="38">' + t.innerHTML + '</text>';
      }
      default: {
        // The puck: a white disc with a blue arrow (at night a blue disc with a white arrow), drawn around the exact centre (32,32) so it turns on the
        // spot. Size and colours: the --puck-… settings at the top of app.css.
        // The standard blue, and colours too pale to see against white, use the --puck-… colours.
        const n = parseInt(c.slice(1), 16), pale = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 215;
        const own = pale || c.toUpperCase() === AVATAR_COLORS[0] ? "" : ' style="--puck-own:' + c + '"';
        return '<g class="av puck"' + own + '><circle class="puck-base" cx="32" cy="32" r="24"/>' +
          '<path class="puck-arrow" d="M32 16 44.5 45 32 39.5 19.5 45Z"/><circle class="puck-dot" cx="32" cy="32" r="10.7"/></g>';
      }
    }
  }
  function applyAvatar() {
    const a = getAvatar();
    meEl.querySelector(".me-arrow svg").innerHTML = avatarSvg(a.shape, a.color, a.emoji);
    meEl.classList.toggle("is-vehicle", VEHICLES.includes(a.shape));
    meEl.classList.toggle("is-emoji", a.shape === "emoji");
    meEl.classList.toggle("is-arrow", a.shape === "arrow");
    alignAvatar();
    if (nav.on && VEHICLES.includes(a.shape)) load3d();
    show3d();
    if (map) map.triggerRepaint();
    if (!$("avatarSheet").hidden) renderAvatarSheet();
  }
  // Emoji stand upright facing you; arrows and vehicles lie on the road and turn with it
  function alignAvatar() {
    if (!meMarker || !meMarker.setPitchAlignment) return;
    const upright = nav.on && getAvatar().shape === "emoji";
    meMarker.setPitchAlignment(upright || !nav.on ? (nav.on ? "viewport" : "map") : "map");
    meMarker.setRotationAlignment(upright ? "viewport" : "map");
    if (upright) meMarker.setRotation(0);
  }

  /* ---------- 3D vehicles on the map (avatar3d.js, with three.js) ----------
     Loaded the first time a vehicle is used while navigating. If it can't load or the device
     can't draw it, the flat drawn vehicle is shown instead. */
  const av3 = { mod: null, loading: null, failed: false, preview: null, raf: 0, lastKey: "" };
  function load3d() {
    if (av3.mod || av3.failed) return Promise.resolve(av3.mod);
    if (!av3.loading) {
      av3.loading = import("./avatar3d.js").then((m) => { av3.mod = m; add3dLayer(); show3d(); return m; })
        .catch(() => { av3.failed = true; show3d(); return null; });
    }
    return av3.loading;
  }
  const use3d = () => nav.on && !nav.arrived && !!av3.mod && !av3.failed && VEHICLES.includes(getAvatar().shape) &&
    !!map && map.getZoom() >= 13 && !!meMarker;
  function pose3d() {
    if (!use3d()) return null;
    const a = getAvatar(), ll = meMarker.getLngLat();
    let alt = 0;
    try { if (map.getTerrain && map.getTerrain()) alt = map.queryTerrainElevation(ll) || 0; } catch (e) { /* flat */ }
    return { lng: ll.lng, lat: ll.lat, heading: meMarker.getRotation(), kind: a.shape, color: a.color,
             night: theme === "dark", alt, signal: nav.signal || null };
  }
  function add3dLayer() {
    if (!av3.mod || av3.failed || !map || !styleReady() || map.getLayer("avatar-3d")) return;
    const layer = av3.mod.createMapLayer(pose3d);
    const draw = layer.render;
    layer.render = function (gl, args) {
      try { draw.call(this, gl, args); } catch (e) {
        av3.failed = true; show3d();
        setTimeout(() => { try { map.removeLayer("avatar-3d"); } catch (er) { /* gone */ } }, 0);
      }
    };
    try { map.addLayer(layer); } catch (e) { av3.failed = true; }
  }
  // The flat drawing hides while the 3D vehicle is shown. The map redraws when you move,
  // even if the camera stays still (you panned away), so the vehicle never lags behind.
  function show3d() {
    meEl.classList.toggle("is-3d", use3d());
    cancelAnimationFrame(av3.raf);
    // Checked all through the drive: the 3D car only shows zoomed in, and the flat one must step aside each time
    const wanted = () => nav.on && !nav.arrived && !!av3.mod && !av3.failed && VEHICLES.includes(getAvatar().shape);
    if (!wanted()) return;
    const tick = () => {
      if (!wanted()) { meEl.classList.remove("is-3d"); return; }
      const on = use3d();
      if (on !== meEl.classList.contains("is-3d")) meEl.classList.toggle("is-3d", on);
      if (!on) { av3.raf = requestAnimationFrame(tick); return; }
      const ll = meMarker.getLngLat(), k = ll.lng.toFixed(7) + ll.lat.toFixed(7) + meMarker.getRotation().toFixed(1);
      if (k !== av3.lastKey) { av3.lastKey = k; map.triggerRepaint(); }
      av3.raf = requestAnimationFrame(tick);
    };
    av3.raf = requestAnimationFrame(tick);
  }

  /* ---------- Moving or standing still ----------
     The arrow is there while you move. Standing still, and at the start until you first move, it's a round dot
     (.me.still in app.css). Every new GPS reading of a drive comes here once. */
  const MOTION = { go: 0.8, goRough: 1.2, sure: 2,   // metres a second: three readings of "go" in a row (rough GPS: "goRough"), or one of "sure", and you move
                   stop: 0.5, calm: 2500, quiet: 8000 };   // a dot again after "calm" ms below "stop", or "quiet" ms without any news
  const motion = { hint: 0, calm: false, timer: 0, at: 0, from: null };
  function setMoving(on) {
    clearTimeout(motion.timer);
    motion.hint = 0; motion.calm = false;
    if (!on) motion.from = null;
    nav.moving = on;
    meEl.classList.toggle("still", !on);
  }
  function dotAfter(ms) { clearTimeout(motion.timer); motion.timer = setTimeout(setMoving, ms, false); }
  function noteMoving(fix) {
    const now = performance.now(), gap = now - motion.at, v = fix.speed, known = v != null && v >= 0;
    motion.at = now;
    const going = known ? v >= (nav.moving ? MOTION.stop : fix.acc > 15 ? MOTION.goRough : MOTION.go) : gettingAway(fix, now);
    if (!nav.moving) {
      if (!going) { if (known) motion.hint = 0; return; }
      if (++motion.hint < (known ? 3 : 2) && !(known && v >= MOTION.sure)) return;
      setMoving(true);
    }
    if (going) { motion.calm = false; dotAfter(Math.min(30000, Math.max(MOTION.quiet, gap * 2.5))); }   // some devices report only now and then
    else if (known && !motion.calm) { motion.calm = true; dotAfter(MOTION.calm); }
  }
  // Computers don't say how fast you go. There you move when you get further and further away from where you
  // were, by more than the reading's own error: one jump to another spot and back isn't moving.
  function gettingAway(fix, now) {
    const acc = fix.acc || 0, here = { p: [fix.lon, fix.lat], acc, d: 0, t: now }, was = motion.from;
    if (!was || acc < was.acc * 0.6) { motion.from = here; motion.hint = 0; return false; }      // the first, or a much better one
    const d = distanceM(was.p, here.p);
    if (nav.moving) {
      if (d <= Math.max(4, acc * 0.3)) return false;
      motion.from = here;
      return true;
    }
    if (d > Math.max(10, acc, was.acc) && d > was.d + Math.max(2, acc * 0.1)) { was.d = d; was.t = now; return true; }
    if (was.d && now - was.t > 8000) { motion.from = here; motion.hint = 0; }                    // no further since then: it was a jump
    return false;
  }

  /* ---------- Turn signals ----------
     Blink on the side of the next turn from 50 m before it, and stop once you've turned:
     when you're heading along the new road, or 40 m after the turn at the latest. */
  function signalSide(st) {
    const m = st.maneuver || {}, mod = m.modifier || "";
    if (["depart", "arrive"].includes(m.type) || !mod || mod === "straight") return null;
    if ((m.type === "continue" || m.type === "new name") && mod.startsWith("slight")) return null;   // the road just bends
    if (mod === "uturn") return drivesLeft(st) ? "right" : "left";
    return mod.includes("left") ? "left" : mod.includes("right") ? "right" : null;
  }
  const SIGNAL_M = 50;
  function turnSignal() {
    if (!nav.on || nav.arrived || nav.rerouting || !nav.onRoute || !byRoadMode(nav.mode)) return null;
    // Where the vehicle is drawn: it glides between GPS readings, so the blinker starts on time at any speed
    const at = nav.alongMode && nav.dispAlong != null ? nav.dispAlong : nav.along;
    for (let k = 1; k < nav.steps.length; k++) {
      const s = nav.steps[k], d = s.along - at;
      if (d > SIGNAL_M) return null;
      const side = signalSide(s.st);
      if (d <= 0) {
        // Past the turn point: still turning?
        const after = s.st.maneuver && s.st.maneuver.bearing_after;
        const done = d < -40 || (after != null && Math.abs(angleDiff(nav.bearing, after)) < 20 && d < -8);
        if (done) s.signalOff = true;                            // once off, it stays off for this turn
        if (!s.signalOff && side) return side;
        continue;
      }
      if (side) return side;
    }
    return null;
  }
  function updateSignal() {
    const side = turnSignal();
    if (side === nav.signal) return;
    nav.signal = side;
    meEl.classList.toggle("sig-left", side === "left");
    meEl.classList.toggle("sig-right", side === "right");
    if (map) map.triggerRepaint();
  }
  function setAvatar(change) {
    store.set("avatar", Object.assign(getAvatar(), change));
    applyAvatar();
  }
  function renderAvatarSheet() {
    const a = getAvatar();
    $("avatarPreview").innerHTML = avatarBody(a.shape, a.color, a.emoji);
    renderPreview3d(a);
    const shapes = $("avatarShapes");
    shapes.innerHTML = "";
    for (const sh of AVATAR_SHAPES) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "avatar-opt";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(sh === a.shape));
      b.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true">' + avatarBody(sh, a.color) + '</svg><span></span>';
      b.querySelector("span").textContent = tr(AVATAR_NAMES[sh]);
      b.addEventListener("click", () => setAvatar({ shape: sh }));
      shapes.append(b);
    }
    const emojis = $("avatarEmojis");
    emojis.innerHTML = "";
    for (const em of AVATAR_EMOJI) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "emoji-opt";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(a.shape === "emoji" && em === a.emoji));
      b.textContent = em;
      b.addEventListener("click", () => setAvatar({ shape: "emoji", emoji: em }));
      emojis.append(b);
    }
    const colors = $("avatarColors");
    colors.innerHTML = "";
    for (const col of AVATAR_COLORS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch";
      b.style.setProperty("--sw", col);
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(col.toLowerCase() === a.color.toLowerCase()));
      b.setAttribute("aria-label", col);
      b.addEventListener("click", () => setAvatar({ color: col }));
      colors.append(b);
    }
    // Any colour you like
    const custom = document.createElement("label");
    const isCustom = !AVATAR_COLORS.some((x) => x.toLowerCase() === a.color.toLowerCase());
    custom.className = "swatch swatch-custom" + (isCustom ? " on" : "");
    custom.title = tr("Pick any colour");
    custom.style.setProperty("--sw", a.color);
    custom.innerHTML = '<input type="color" aria-label="">';
    const input = custom.querySelector("input");
    input.setAttribute("aria-label", tr("Pick any colour"));
    input.value = a.color;
    input.addEventListener("input", () => {
      store.set("avatar", Object.assign(getAvatar(), { color: input.value }));
      const now = getAvatar();
      meEl.querySelector(".me-arrow svg").innerHTML = avatarSvg(now.shape, now.color, now.emoji);
      $("avatarPreview").innerHTML = avatarBody(now.shape, now.color, now.emoji);
      if (av3.preview && VEHICLES.includes(now.shape)) av3.preview.set(now.shape, now.color);
      if (map) map.triggerRepaint();
      custom.style.setProperty("--sw", now.color);
    });
    input.addEventListener("change", () => applyAvatar());
    colors.append(custom);
  }
  function openAvatar() {
    setNavMore(false);
    closePanels();
    renderAvatarSheet();
    $("avatarSheet").hidden = false;
    $("avatarDone").focus();
  }
  function closeAvatar() {
    $("avatarSheet").hidden = true;
    if (av3.preview) av3.preview.stop();
  }
  // Vehicles turn slowly in 3D at the top of the picker
  function renderPreview3d(a) {
    const canvas = $("avatarCanvas"), flat = $("avatarPreview");
    const want = VEHICLES.includes(a.shape) && !av3.failed;
    if (!want) { canvas.hidden = true; flat.toggleAttribute("hidden", false); if (av3.preview) av3.preview.stop(); return; }
    load3d().then((m) => {
      if (!m || $("avatarSheet").hidden) return;
      try {
        if (!av3.preview) av3.preview = m.createPreview(canvas);
        const now = getAvatar();
        if (!VEHICLES.includes(now.shape)) return;
        av3.preview.set(now.shape, now.color);
        canvas.hidden = false; flat.toggleAttribute("hidden", true);
        av3.preview.start();
      } catch (e) { canvas.hidden = true; flat.toggleAttribute("hidden", false); }
    });
  }

  /* ---------- Layout: keep the map's centre in the clear area ---------- */

  function updateLayout() {
    const bottom = $("bottom");
    const top = $("top");
    const h = window.innerHeight;
    const bottomTop = bottom.getBoundingClientRect().top;
    const bottomH = Math.max(0, h - bottomTop);
    document.documentElement.style.setProperty("--bottom-h", bottomH + "px");
    document.documentElement.style.setProperty("--bottom-r", Math.round(bottom.getBoundingClientRect().right) + "px");
    updateScale();
    // The place card may grow up to the top bar, never over it
    const card = $("placeCard");
    if (!card.hidden) {
      const others = bottomH - card.getBoundingClientRect().height;
      const full = Math.max(200, h - top.getBoundingClientRect().bottom - 14 - others);
      document.documentElement.style.setProperty("--place-full", Math.round(full) + "px");
    }
    const topEl = nav.on ? $("navBanner") : pick.on ? $("pickHint") : top;
    document.documentElement.style.setProperty("--top-h", Math.round(topEl.getBoundingClientRect().bottom) + "px");
    if (document.body.classList.contains("page-open")) pageTop();
    fitSideButtons(bottomTop);
    if (nav.on) document.documentElement.style.setProperty("--nav-bar-h", Math.round(h - navBarTop()) + "px");
    if (!map) return;
    const pad = mapPadding();
    const cur = map.getPadding();
    if (["top", "bottom", "left", "right"].every((k) => Math.abs(cur[k] - pad[k]) < 1)) return;
    // Changing padding mid-move would cancel the move, so wait for it to finish
    if (map.isMoving()) { pendingPadding = true; return; }
    map.setPadding(pad);
  }
  let pendingPadding = false;
  function settlePadding() {
    if (!pendingPadding || !map || map.isMoving()) return;   // still moving: the next stop tries again
    pendingPadding = false;
    if (nav.on) map.setPadding(mapPadding());                // directions move the map themselves
    else map.easeTo({ padding: mapPadding(), duration: reduceMotion.matches ? 0 : 250 });
  }

  // On short screens, map buttons that would sit under the bottom cards step aside
  function fitSideButtons(bottomTop) {
    const groups = document.querySelectorAll(".side > *");
    // No room for Elara under the location button (a card is open): she steps up beside the layers button
    const elara = $("elaraFab");
    elara.classList.remove("up");
    if (elara.getBoundingClientRect().bottom > bottomTop - 6) elara.classList.add("up");
    groups.forEach((g) => { g.style.visibility = ""; });
    groups.forEach((g) => {
      const r = g.getBoundingClientRect();
      if (r.height && r.bottom > bottomTop - 6) g.style.visibility = "hidden";
    });
  }

  // The clear part of the map, between the top bar and the bottom controls
  /* ---------- Scale bar ----------
     Shows how long a stretch of map is at the current zoom (1 km, 500 m, 2 mi …), measured where the
     bar sits, so it stays right as you zoom, tilt or move. Kilometres or miles follow Settings.
     Hidden while navigating and while picking a point. */
  let scaleQueued = false;
  function updateScale() {
    if (scaleQueued || (nav.on && $("scaleBar") && $("scaleBar").hidden)) return;
    scaleQueued = true;
    requestAnimationFrame(() => {
      scaleQueued = false;
      const el = $("scaleBar");
      if (!el || !map) return;
      const show = !nav.on && !pick.on;
      el.hidden = !show;
      if (!show) return;
      const box = map.getContainer().getBoundingClientRect(), line = $("scaleLine").getBoundingClientRect();
      const x = Math.max(0, line.left - box.left), y = Math.min(box.height - 1, Math.max(0, line.bottom - box.top));
      const MAX = 96;                                             // longest the bar may be, in pixels
      let metres;
      try { metres = distanceM(map.unproject([x, y]).toArray(), map.unproject([x + MAX, y]).toArray()); } catch (e) { return; }
      if (!(metres > 0) || !isFinite(metres)) return;
      const miles = useMiles();
      // In miles mode short distances are in feet
      const unit = miles ? (metres >= 1609.344 * 0.2 ? 1609.344 : 0.3048) : (metres >= 1000 ? 1000 : 1);
      const amount = metres / unit;
      const pow = Math.pow(10, Math.floor(Math.log10(amount)));
      const nice = [5, 2, 1].map((k) => k * pow).find((v) => v <= amount) || pow;
      const label = miles ? (unit === 1609.344 ? nice + " mi" : nice + " ft") : (unit === 1000 ? nice + " km" : nice + " m");
      $("scaleLine").style.width = Math.max(8, Math.round(MAX * nice / amount)) + "px";
      $("scaleText").textContent = label.replace(/^0\./, "0.");
    });
  }

  function mapPadding() {
    if (nav.on) return navPadding();
    if (pick.on) return { top: 0, bottom: 0, left: 0, right: 0 };
    const bottom = $("bottom");
    const h = window.innerHeight;
    const bottomH = Math.max(0, h - bottom.getBoundingClientRect().top);
    const wide = window.innerWidth >= 900;
    return {
      top: $("top").getBoundingClientRect().bottom + 8,
      bottom: wide ? 20 : Math.min(bottomH + 8, Math.max(0, h - $("top").getBoundingClientRect().bottom - 140)),
      left: wide ? Math.max(70, bottom.getBoundingClientRect().right) : 66,
      right: 0
    };
  }

  function updateBottomCards() {
    requestAnimationFrame(updateLayout);
  }

  /* ---------- Connection ---------- */

  function updateOnline() {
    if (navigator.onLine) {
      hideNotice("offline");
      if (route.open && route.status === "offline") requestRoutes();
    } else {
      showNotice("offline", {
        icon: "i-offline", title: tr("You're offline"),
        text: tr("The map only shows areas you've already looked at. Search and directions need the internet."),
        steps: [tr("Turn on mobile data or Wi-Fi."), tr("ElaGo! carries on by itself once you're back online.")]
      });
    }
  }

  /* ---------- Buttons ---------- */

  function wireUi() {
    $("turnOnBtn").addEventListener("click", () => startLocation(true));
    $("gpsCardClose").addEventListener("click", () => toggleGpsCard(false));
    $("gpsCopy").addEventListener("click", () => {
      if (loc.fix) copyText(loc.fix.lat.toFixed(6) + ", " + loc.fix.lon.toFixed(6), tr("Coordinates copied"));
    });
    $("gpsCentre").addEventListener("click", () => { toggleGpsCard(false); onLocateTap(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("gpsCard").hidden) toggleGpsCard(false); });
    $("locateBtn").addEventListener("click", onLocateTap);
    $("zoomIn").addEventListener("click", () => map && (navStopFollow(), map).zoomIn({ duration: reduceMotion.matches ? 0 : 250 }));
    $("zoomOut").addEventListener("click", () => map && (navStopFollow(), map).zoomOut({ duration: reduceMotion.matches ? 0 : 250 }));
    $("compassBtn").addEventListener("click", () => map && map.easeTo({ bearing: 0, pitch: 0, duration: reduceMotion.matches ? 0 : 400 }));


    $("placeClose").addEventListener("click", closePlace);
    $("placeSave").addEventListener("click", toggleSave);
    $("placeGo").addEventListener("click", () => { if (place) openRoute(place, { fromPlace: true }); });
    $("placeShare").addEventListener("click", sharePlace);
    $("placeNearby").addEventListener("click", () => {
      if (!place) return;
      const pl = place;
      closePlace();
      map.jumpTo({ center: [pl.lon, pl.lat] });
      openSearch("search", tr("Search near {name}", { name: pl.name }));
    });
    $("placeAddrRow").addEventListener("click", () => { if (place && hasAddr(place.addr)) copyText(place.addr); });
    $("placePlus").addEventListener("click", () => copyText($("placePlusCode").textContent));
    $("tabOverview").addEventListener("click", () => selectPlaceTab("overview"));
    $("tabAbout").addEventListener("click", () => selectPlaceTab("about"));
    $("placeGrip").addEventListener("click", () => setPlaceExpanded(!$("placeCard").classList.contains("expanded")));
    // Swipe the handle, photo or name up for more, down for less (or to close)
    let swipe = null;
    $("placeCard").addEventListener("pointerdown", (e) => {
      if (window.innerWidth >= 900 || !e.target.closest(".place-grip, .place-hero, .place-head")) return;
      swipe = { y: e.clientY, id: e.pointerId };
    });
    window.addEventListener("pointerup", (e) => {
      if (!swipe || e.pointerId !== swipe.id) return;
      const dy = e.clientY - swipe.y;
      swipe = null;
      const open = $("placeCard").classList.contains("expanded");
      if (dy < -36 && !open) setPlaceExpanded(true);
      else if (dy > 36 && open) setPlaceExpanded(false);
      else if (dy > 70 && !open) closePlace();
    });
    window.addEventListener("pointercancel", () => { swipe = null; });
    $("routeBack").addEventListener("click", () => closeRoute());
    $("routeGo").addEventListener("click", startNav);
    $("navEnd").addEventListener("click", () => endNav());
    $("navDone").addEventListener("click", () => endNav(true));      // arrived: back to Explore
    $("navRecenter").addEventListener("click", navRecenter);
    $("navGrip").addEventListener("click", () => setNavMore(!navMoreOpen));
    // Swipe the bar up for more, down for less
    let navSwipe = null;
    $("navBar").addEventListener("pointerdown", (e) => {
      if (e.target.closest(".nav-grip, .nav-eta")) navSwipe = { y: e.clientY, id: e.pointerId };
    });
    window.addEventListener("pointerup", (e) => {
      if (!navSwipe || e.pointerId !== navSwipe.id) return;
      const dy = e.clientY - navSwipe.y;
      navSwipe = null;
      if (dy < -30) setNavMore(true);
      else if (dy > 30) setNavMore(false);
    });
    $("navEnd").setAttribute("aria-label", tr("Exit navigation"));
    $("navCompass").addEventListener("click", () => {
      nav.northUp = !nav.northUp;
      renderCompass();
      if (!nav.follow) navRecenter(); else scheduleNavCam();
    });
    $("navOverview").addEventListener("click", previewRoute);
    $("navPreview").addEventListener("click", previewRoute);
    $("navShare").addEventListener("click", shareArrival);
    $("navStepsBtn").addEventListener("click", () => slideNavBar(() => { $("navMenu").hidden = true; $("navSteps").hidden = false; renderNavSteps(); }));
    $("navStepsBack").addEventListener("click", () => slideNavBar(() => { $("navSteps").hidden = true; $("navMenu").hidden = false; }));
    $("navAlongBtn").addEventListener("click", () => { if (!$("navAlong").hidden && navMoreOpen) setNavMore(false); else openAlong(); });
    $("navAlongItem").addEventListener("click", openAlong);
    $("navAlongBack").addEventListener("click", () => slideNavBar(() => { closeAlong(); $("navMenu").hidden = false; }));
    $("alongRemove").addEventListener("click", removeStop);
    // Ask ElaGo! only shows when a Gemini key is set in config.js
    document.querySelectorAll(".elara-btn").forEach((b) => b.addEventListener("click", startListening));
    $("askClose").addEventListener("click", hideAsk);
    $("askForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const v = $("askInput").value.trim();
      if (!v) return;
      $("askInput").value = "";
      ask.voice = false;                    // typed: Elara answers on screen only
      elara(v);
    });
    $("askInput").addEventListener("focus", () => clearTimeout(ask.hideTimer));
    $("askInput").addEventListener("blur", armAskHide);
    document.querySelectorAll("[data-along]").forEach((b) => b.addEventListener("click", () => searchAlong(b.dataset.along)));
    $("navSettings").addEventListener("click", () => { setNavMore(false); togglePanel("settingsPanel"); });
    $("navAvatarItem").addEventListener("click", openAvatar);
    $("avatarClose").addEventListener("click", closeAvatar);
    $("avatarDone").addEventListener("click", closeAvatar);
    // Tap your arrow on the map to change it
    meEl.addEventListener("click", (e) => { if (nav.on) { e.stopPropagation(); openAvatar(); } });
    $("navMute").addEventListener("click", () => {
      nav.sound = SOUND_NEXT[nav.sound] || "on";
      store.set("sound", nav.sound);
      renderMute();
      toast(soundLabel(nav.sound), 1800);
      if (nav.sound === "off") stopSpeech();
      else speak(nav.sound === "alerts" ? tr("Only important alerts.") : tr("Voice on."), true);
    });
    document.addEventListener("visibilitychange", () => {
      if (nav.on && document.visibilityState === "visible" && !nav.wake) keepAwake();
      navAway();
    });
    $("navMini").addEventListener("click", mini.open);
    // Home
    $("homeChip").addEventListener("click", onHomeChip);
    $("placeHome").addEventListener("click", () => {
      if (!place) return;
      if (isHome(place)) removeHome(); else setHome(place);
      updateHomeButton();
    });
    $("homeSetBtn").addEventListener("click", () => { closePanels(); openSearch("search", tr("Set your Home"), null, "home"); });
    $("homeRemoveBtn").addEventListener("click", removeHome);
    $("homePickBtn").addEventListener("click", startPickHome);
    $("pickCancel").addEventListener("click", () => endPick());
    $("pickOk").addEventListener("click", confirmPick);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && pick.on) endPick(); });
    $("clearTrafficBtn").addEventListener("click", () => {
      trafficList = []; trafficDirty = 1; saveTraffic(); drawTraffic(); toast(tr("Your traffic cleared"));
    });
    document.querySelectorAll(".mode").forEach((b) => b.addEventListener("click", () => {
      const m = b.dataset.mode;
      const res = route.results[m];
      if (m === route.mode && res && res.state === "error") { requestRoutes(); return; }
      selectMode(m, true);
    }));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.body.classList.contains("page-open")) { if (!closePanels()) closeSearch(); return; }
      if (e.key !== "Escape" || !$("searchSheet").hidden) return;
      if (nav.on || pick.on) return;
      if (route.open) closeRoute();
      else if (place) closePlace();
    });

    // Search and categories
    $("searchBtn").addEventListener("click", () => openSearch());
    $("searchClose").addEventListener("click", () => closeSearch());
    $("searchInput").addEventListener("input", onSearchInput);
    $("searchInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); const q = e.target.value.trim(); if (q.length >= 2) { clearTimeout(search.timer); runSearch(q); } }
      if (e.key === "Escape") closeSearch();
    });
    $("searchClear").addEventListener("click", () => {
      $("searchInput").value = ""; onSearchInput(); $("searchInput").focus();
    });
    window.addEventListener("popstate", () => {
      if (pick.on) { endPick(true); return; }
      if (!$("searchSheet").hidden) closeSearch(true);
      else if (nav.on) {
        try { history.pushState({ elagoNav: true }, ""); } catch (e) { /* ignore */ }
        toast(tr("Tap End to stop navigating."));
      }
      else if (route.open) closeRoute(true);
    });
    document.querySelectorAll(".chip[data-cat]").forEach((b) =>
      b.addEventListener("click", () => runCategory(b.dataset.cat)));
    $("catList").addEventListener("click", () => {
      if (cat.items.length) openSearch("category", CATS[cat.key].title, cat.items);
    });
    $("catClear").addEventListener("click", clearCategory);
    $("tabTrips").addEventListener("click", openTrips);
    $("tabSaved").addEventListener("click", openSaved);
    $("searchSheet").addEventListener("pointerdown", closePanels);      // the profile menu can be open over the page

    document.addEventListener("visibilitychange", retryLocation);
    window.addEventListener("focus", retryLocation);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    window.addEventListener("resize", updateLayout);
    if ("ResizeObserver" in window) { const ro = new ResizeObserver(updateLayout); ro.observe($("bottom")); ro.observe($("top")); ro.observe($("navRow")); }
    if (screen.orientation) screen.orientation.addEventListener("change", scheduleHeading);
  }

  /* ---------- Start ---------- */

  async function initLocation() {
    const wanted = store.get("locOn", null);     // null: never asked; false: you said no
    // The Android app: Android remembers your answer, so ask once and never again. (Inside an app the
    // browser part always says "not asked yet", even when you allowed it.)
    if (window.ElagoAndroid && ElagoAndroid.locationAllowed) {
      if (wanted !== false || ElagoAndroid.locationAllowed()) startLocation(false);
      else { $("turnOnCard").hidden = false; updateBottomCards(); }
      return;
    }
    let state = "prompt";
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const p = await navigator.permissions.query({ name: "geolocation" });
        state = p.state;
        // Allowed in the browser's own settings while the page is open: carry on by itself
        p.onchange = () => { if (p.state === "granted" && !loc.fix && store.get("locOn", null) !== null) startLocation(false); };
      }
    } catch (e) { /* not supported: treat as unknown */ }

    if ((wanted && state !== "denied") || (wanted === null && state === "granted")) {
      startLocation(false); // turned on earlier: straight on (some browsers ask again by themselves)
    } else {
      $("turnOnCard").hidden = false;
      updateBottomCards();
      if (wanted && state === "denied") onPositionError({ code: 1 });
    }
  }

  // While navigating: fetch the map squares for the next 8 km of road before you get there. They're
  // the same ones you'd need anyway; sw.js keeps them, so they appear at once, even without a signal.
  async function fetchRoadAhead() {
    const conn = navigator.connection || {}, tiles = window.ElagoStyle.tileUrl();
    if (!nav.on || nav.arrived || !tiles || !navigator.onLine || conn.saveData || nav.fetching || !nav.fetched ||
        !navigator.serviceWorker || !navigator.serviceWorker.controller) return;
    const n = 1 << 14, todo = [];
    for (let a = nav.along; a <= Math.min(nav.total, nav.along + 8000); a += 300) {
      const p = pointAt(a), r = p[1] * Math.PI / 180;
      const key = "14/" + Math.floor((p[0] + 180) / 360 * n) + "/" + Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
      if (!nav.fetched.has(key)) { nav.fetched.add(key); todo.push(key); }
    }
    if (!todo.length) return;
    nav.fetching = true;
    try {
      for (const key of todo) {                                  // one at a time, so it never holds up the map itself
        const [z, x, y] = key.split("/");
        const res = await fetch(tiles.replace("{z}", z).replace("{x}", x).replace("{y}", y), { priority: "low" });
        await res.arrayBuffer();
        if (!nav.on) break;
      }
    } catch (e) { /* no signal: the map asks again itself */ }
    nav.fetching = false;
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator && window.isSecureContext) {
      // A new version was fetched while the app was open: switch to it at once if you only just opened the app
      // and haven't touched anything yet, otherwise the next time you leave the app
      const had = !!navigator.serviceWorker.controller;
      let fresh = false, touched = false, reg = null, checked = Date.now();
      ["pointerdown", "keydown", "wheel"].forEach((e) => window.addEventListener(e, () => { touched = true; }, { once: true, capture: true, passive: true }));
      const change = () => { if (fresh && !nav.on && !route.open && !place) { fresh = false; location.reload(); } };
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        fresh = had && !window.ElagoAndroid;
        if (!touched && performance.now() < 60000) change();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) return change();
        // A tab left open for long: look for a new version when you come back to it, at most once an hour
        if (reg && !window.ElagoAndroid && Date.now() - checked > 3600000) { checked = Date.now(); reg.update().catch(() => {}); }
      });
      navigator.serviceWorker.register(window.ElagoAndroid ? "sw.js?app=android" : "sw.js").then((r) => { reg = r; }).catch(() => { /* app still works online */ });
    }
  }

  // In the Android app it's the phone, not a browser, that turns speech into words
  if (window.ElagoAndroid) {
    document.querySelectorAll(".ask-note").forEach((n) => { n.textContent = "Elara works inside ElaGo!. Your phone turns speech into words."; });
  }
  I18N.translateDom();
  ElagoLooks.apply(lookNow());
  setTheme(wantedTheme());
  applyGlass();
  initLiquid();
  renderLiquidSwitch();
  askAndroidVersion();
  renderAvatars();
  renderTrafficText();
  applyAvatar();
  wireUi();
  wirePanels();
  updateOnline();
  initMap();
  liquidGuard();
  wireGel();
  updateLayout();
  setLocateState();
  renderHome();
  initLocation();
  registerServiceWorker();
  openLinkedPlace();
  offerTrip();
  setTimeout(ownWarmUp, 2500);

  // For testing in the browser console only
  // Sign-in and the same places on every device: only when config.js has the account service (account.js)
  const account = window.ElagoAccount && ElagoAccount.create({ cfg: CFG, store, tr, toast, app: {
    native: !!(window.ElagoAndroid || window.ElagoIOS),
    busy: () => nav.on || route.open,
    setPhoto: (blob) => setProfilePhoto(blob, true),
    refresh(keys) {
      if (keys.includes("home")) renderHome();
      if (place) updateSaveButton();
      renderAvatars();
      if (openPanelId === "profileMenu") renderProfile();
    }
  } });
  // Premium Pack: what is free and what isn't is in premium.js. Elara's general answers: elara-answers.js
  const premium = ElagoPremiumUI.create({ store, tr, toast, wearLook, isDark: () => theme === "dark",
    openPanel(id, evenOpen) {
      if (id === "looksSection") { premium.refresh(); openSettingsAt(id); }
      else if (openPanelId !== id || !evenOpen) togglePanel(id);
      $(openPanelId || id).scrollTop = id === "looksSection" ? $("settingsPanel").scrollTop : 0;
    } });
  window.ElaGo = { get map() { return map; }, loc, route, nav, ask, own, alerts: al, av3 };
  // The phone apps show navigation on the car's screen (Android Auto, Apple CarPlay) with these same functions,
  // so there is only one navigation engine. Used by nav-state.js and car/car-link.js.
  if (window.ElagoAndroid || window.ElagoIOS) window.ElaGo.car = { nextSteps, instruction, roadOf, arrowFor, remainingSeconds, routeTrafficFC, searchPlaces,
    lookNow, openRoute, closeRoute, startNav, endNav, startLocation, getHome, renderMute, stopSpeech, useMiles, currentHeading, pointAt, store, tr, NO_ADDR,
    shownAlert: () => ({ title: $("raTitle").textContent, sub: $("raSub").textContent }) };
  if (window.ElaGo.car && window.ElagoNavState) window.ElaGo.state = ElagoNavState.create({ nav, loc, alerts: al, fn: window.ElaGo.car });
})();
