/* ElaGo! places of the whole world (Overture Maps). Used by places-worker.js outside Malaysia.
   Overture puts all its places in one very big file on the internet. Only the small square you are looking at is
   read from it (about 2 km across), checked, and then kept on this device in a small form.
   The file's server sees which square of the map is asked for, never your position or what you search. */
"use strict";
const ElagoWorld = (() => {
  const KEEP = "elago-world-1", KEEP_MAX = 400, KEEP_DAYS = 60, WAIT = 25000;
  const txt = new TextDecoder();

  /* ---------- Reading map squares (vector tiles) ---------- */
  function Reader(b, p, end) { this.b = b; this.p = p || 0; this.end = end === undefined ? b.length : end; }
  Reader.prototype = {
    num() { let r = 0, m = 1, c; do { c = this.b[this.p++]; r += (c & 127) * m; m *= 128; } while (c > 127); return r; },
    part() { const n = this.num(), s = this.p; this.p += n; return new Reader(this.b, s, s + n); },
    skip(t) { if (t === 0) this.num(); else if (t === 1) this.p += 8; else if (t === 2) this.p += this.num(); else if (t === 5) this.p += 4; else throw new Error("tile"); },
    text() { return txt.decode(this.b.subarray(this.p, this.end)); }
  };
  function value(r) {
    while (r.p < r.end) {
      const t = r.num(), f = t >> 3;
      if (f === 1) return r.part().text();
      if (f === 2) { const v = new DataView(r.b.buffer, r.b.byteOffset + r.p, 4).getFloat32(0, true); return v; }
      if (f === 3) { const v = new DataView(r.b.buffer, r.b.byteOffset + r.p, 8).getFloat64(0, true); return v; }
      if (f === 6) { const n = r.num(); return n % 2 ? -(n + 1) / 2 : n / 2; }      // whole numbers that may be below 0 are packed like this
      if (f >= 4 && f <= 7) return r.num();
      r.skip(t & 7);
    }
    return "";
  }
  // Calls each(get, geometry, size) for everything in one layer
  function read(bytes, layerName, each) {
    const r = new Reader(bytes);
    while (r.p < r.end) {
      const t = r.num();
      if (t >> 3 !== 3) { r.skip(t & 7); continue; }
      const l = r.part(), feats = [], keys = new Map(), vals = [], known = [];
      let name = "", size = 4096;
      while (l.p < l.end) {
        const k = l.num(), f = k >> 3;
        if (f === 1) name = l.part().text();
        else if (f === 2) feats.push(l.part());
        else if (f === 3) keys.set(l.part().text(), keys.size);
        else if (f === 4) vals.push(l.part());
        else if (f === 5) size = l.num();
        else l.skip(k & 7);
      }
      if (name !== layerName) continue;
      for (const f of feats) {
        let tags = null, geo = null;
        while (f.p < f.end) { const k = f.num(); if (k >> 3 === 2) tags = f.part(); else if (k >> 3 === 4) geo = f.part(); else f.skip(k & 7); }
        if (!tags || !geo) continue;
        const has = new Map();
        while (tags.p < tags.end) { const k = tags.num(); has.set(k, tags.num()); }
        each((key) => {
          const v = has.get(keys.get(key));
          if (v === undefined || !vals[v]) return "";
          return known[v] === undefined ? (known[v] = value(vals[v])) : known[v];
        }, geo, size);
      }
    }
  }
  // Lines and points as lists of [x, y], 0 to 1 across the square
  function shape(g, size) {
    const out = []; let x = 0, y = 0, cur = null;
    const step = () => { const n = g.num(); return n % 2 ? -(n + 1) / 2 : n / 2; };
    while (g.p < g.end) {
      const c = g.num(), cmd = c & 7;
      if (cmd === 7) continue;
      for (let i = c >> 3; i > 0; i--) { x += step(); y += step(); if (cmd === 1) out.push(cur = []); cur.push([x / size, y / size]); }
    }
    return out;
  }

  /* ---------- What kind of place it is ---------- */
  // The same list as tools/places/build.cjs: Overture's type → the map's own class (colour and symbol)
  const KINDS = [[/airport|heliport/, "@air"], [/coffee|^cafe$|tea_room|bubble_tea|internet_cafe|smoothie|non_alcoholic|dessert|donut/, "cafe"], [/^bar$|pub$|_bar$|lounge|brewery|winery|distillery|beer|dance_club|night_club|nightlife/, "bar"], [/ice_cream|frozen_yogurt/, "ice_cream"], [/bakery/, "bakery"], [/fast_food|burger|pizza|chicken_rest|sandwich|food_truck/, "fast_food"], [/restaurant|food_court|diner|cafeteria|eatery|steakhouse|food_and_drink|buffet|deli/, "restaurant"],
    [/veterinar|animal_hospital/, "veterinary"], [/dental|dentist|orthodont/, "dentist"], [/pharmacy/, "pharmacy"], [/^hospital$|emergency_dep/, "@hosp"], [/clinic|doctor|outpatient|medical|medicine|health_care|family_practice|therapy|optometr|acupunct|chiropract|dialysis|specialized_health|pediatric|surgery/, "doctors"],
    [/gas_station|fueling|ev_charging/, "fuel"], [/^parking|parking_garage/, "parking"], [/train_station|light_rail|metro_station|railway/, "railway"], [/bus_station|bus_stop|transit/, "bus"], [/ferry/, "ferry_terminal"], [/dealer|automotive|auto_|car_|tire_|motorcycle|vehicle|towing/, "car"], [/bike_rental/, "bicycle_rental"],
    [/place_of_worship|mosque|church|temple|religious_org/, "place_of_worship"], [/museum/, "museum"], [/art_gallery/, "art_gallery"], [/theatre|theater|auditorium|performing/, "theatre"], [/library/, "library"], [/monument|sculpture|memorial/, "monument"], [/castle|palace|^fort$/, "castle"], [/amusement|water_park|aquarium|attraction|waterfall|arcade|planetarium/, "attraction"],
    [/kinder|preschool|day_care|elementary_school|middle_school|high_school|public_school|private_school|religious_school|^school$/, "school"], [/college|university|campus/, "college"], [/education|_school|tutoring/, "school"], [/police/, "police"], [/post_office|shipping_center/, "post"], [/government|town_hall|courthouse|embassy|fire_station/, "town_hall"],
    [/hotel|hostel|motel|lodg|resort|^inn$|bed_and_breakfast|service_apartment/, "lodging"], [/campground|rv_park/, "campsite"], [/^zoo$/, "zoo"], [/golf/, "golf"], [/swimming/, "swimming"], [/stadium|arena/, "stadium"], [/playground/, "playground"], [/garden$/, "garden"], [/^park$|national_park|nature_reserve|beach|dog_park|state_park/, "park"], [/gym$|fitness|yoga|pilates|sport|martial|skat|bowling|badminton|futsal/, "pitch"],
    [/grocery|supermarket|warehouse_club|market$|butcher|fishmonger|produce_store/, "grocery"], [/convenience/, "convenience"], [/hair|barber|beauty_salon|nail_salon/, "hairdresser"], [/laundr|dry_clean/, "laundry"], [/clothing|fashion|boutique|shoe|bridal|lingerie/, "clothing_store"], [/jewelry/, "jewelry"], [/mobile_phone/, "mobile_phone"], [/furniture|mattress/, "furniture"], [/hardware|building_supply|home_improvement/, "hardware"], [/liquor/, "alcohol_shop"], [/store|shop|shopping|mall|nursery/, "shop"]];
  const kinds = new Map();
  const kindOf = (t) => { let c = kinds.get(t); if (c === undefined) { c = (KINDS.find((k) => k[0].test(t)) || [0, ""])[1]; kinds.set(t, c); } return c; };
  const NEVER = /adult_entertainment|escort|holiday_rental|private_lodging|real_estate|home_developer|corporate|business_office|professional_service/;
  const HOME = /^(rumah|my home|my house|my room|home|home sweet home|house|chez moi|mi casa|casa|kantor|office|kost?) ?$/;
  const fold = (s) => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’'`´.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const json = (s) => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };
  function alike(a, b) {
    if (a === b) return true;
    const s = a.length < b.length ? a : b, l = s === a ? b : a;
    if (s.length >= 5 && (" " + l + " ").includes(" " + s + " ")) return true;
    if (s.length >= 4 && /[^\x00-\x7f]/.test(s) && l.includes(s)) return true;       // writing without spaces
    const A = a.split(" "), B = b.split(" ");
    if (A.length < 2 || B.length < 2) return false;
    const n = A.filter((w) => B.includes(w)).length;
    return n >= 2 && n / Math.min(A.length, B.length) >= 0.8;
  }

  /* ---------- One square: only places there's good evidence for ----------
     bytes: Overture's square, osm: the same square of the map (OpenStreetMap), y: its row, home: true = leave Malaysia out.
     Gives [name, across, down (0 to 1), type, class, score, address, phone, 1 = also on the map already] */
  function check(bytes, osm, y, home, stats) {               // home "strict": beside Malaysia, only places that say their country
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / 16384))), wide = 40075017 * Math.cos(lat) / 16384;   // metres across
    // Lists by small squares and by first word, so a city centre with 30,000 places is still quick
    const known = [], streets = new Map(), byWord = new Map(), otherNames = [], GRID = 24;
    const bin = (o) => Math.floor(o.x * GRID) + "," + Math.floor(o.y * GRID);
    const put = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
    const about = function* (m, p) { const a = Math.floor(p.x * GRID), b = Math.floor(p.y * GRID); for (let i = -2; i < 3; i++) for (let j = -2; j < 3; j++) yield* m.get((a + i) + "," + (b + j)) || []; };
    const knownAt = new Map(), keptAt = new Map();
    if (osm) {
      read(osm, "poi", (get, g, size) => { const names = [...new Set([get("name"), get("name:en"), get("name:latin")].filter(Boolean).map(fold))]; if (names.length) { const [[p]] = shape(g, size); known.push({ names, x: p[0], y: p[1] }); } });
      read(osm, "transportation_name", (get, g, size) => { const n = fold(get("name")); if (n.length > 3) { const s = shape(g, size); if (streets.has(n)) streets.get(n).push(...s); else streets.set(n, s); } });
      for (const o of known) put(knownAt, bin(o), o);
      for (const n of streets.keys()) if (/[^\x00-\x7f]/.test(n)) otherNames.push(n); else put(byWord, n.split(" ")[0], n);
    }
    const streetsOf = (road) => {
      const out = new Set(), pad = " " + road + " ";
      for (const w of new Set(road.split(" "))) for (const n of byWord.get(w) || []) if (pad.includes(" " + n + " ")) out.add(n);
      if (/[^\x00-\x7f]/.test(road)) for (const n of otherNames) if (road.includes(n)) out.add(n);
      return out;
    };
    const all = [], spots = new Map();
    read(bytes, "place", (get, g, size) => {
      const sure = +get("confidence") || 0, state = get("operating_status"), name = String(get("@name") || "");
      if (sure < 0.3 || /closed/.test(state) || !name) return;
      const [[p]] = shape(g, size), f = fold(name), k = p[0].toFixed(4) + "," + p[1].toFixed(4);
      if (!spots.has(k)) spots.set(k, new Set());
      spots.get(k).add(f);
      if (sure < 0.75 || f.length < 2 || name.length > 80 || /^\d+$/.test(f) || HOME.test(f)) return;
      const type = String(get("basic_category") || "");
      if (!type || NEVER.test(type)) return;
      let cls = kindOf(type);
      if (cls === "@air") { if (!/airport|heliport|aerodrome|aeropuerto|aeroport|bandara|空港/.test(f)) return; cls = "airport"; }
      if (cls === "@hosp") cls = "hospital";
      if (!cls) return;                                     // offices, services and the like: too often only a company's papers
      all.push({ get, f, name, type, cls, x: p[0], y: p[1], k, sure });
    });
    const gap = (list, p) => {                              // metres to the nearest piece of a street
      let best = Infinity;
      for (const l of list) for (let i = 1; i < l.length; i++) {
        const [ax, ay] = l[i - 1], dx = l[i][0] - ax, dy = l[i][1] - ay, t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy));
      }
      return best * wide;
    };
    all.sort((a, b) => b.sure - a.sure);
    const out = [];
    for (const p of all) {
      const near = (o, m) => Math.abs(o.x - p.x) * wide < m && Math.abs(o.y - p.y) * wide < m;
      let same = false;
      for (const o of about(knownAt, p)) if (near(o, 150) && o.names.some((n) => alike(n, p.f))) { same = true; break; }
      const a = (json(p.get("addresses")) || [])[0] || {}, road = fold(a.freeform || "");
      if (home && (a.country === "MY" || (home === "strict" && !a.country))) continue;
      const phone = String((json(p.get("phones")) || [])[0] || ""), web = !!p.get("websites") || !!p.get("socials"), from = String(p.get("sources"));
      let street = null;                                    // is the street of its address beside it?
      if (road && (stats || !same)) for (const n of streetsOf(road)) { const d = gap(streets.get(n), p); street = street === null ? d : Math.min(street, d); }
      const crowd = spots.get(p.k).size;                    // many names on exactly one spot: the middle of a town, not the place
      if (stats) stats({ p, same, street, crowd, phone, web, from, known, wide, road });
      if (!same) {
        if (crowd > 2 && !(street !== null && street < 60 && crowd < 9)) continue;
        if (street !== null && street > 250) continue;      // the address is somewhere else
        const beside = street !== null && street < 80;
        if (!(phone || web)) continue;
        if (!(p.sure >= 0.95 ? road : beside && crowd < 2 && p.sure >= 0.8)) continue;
        if (/Foursquare/.test(from) && !/"(meta|Microsoft|AllThePlaces)"/.test(from) && !beside) continue;
      }
      let twice = false;
      for (const o of about(keptAt, p)) if (near(o, 60) && alike(o.f, p.f)) { twice = true; break; }
      if (twice) continue;
      put(keptAt, bin(p), p);
      const town = a.locality && !road.includes(fold(a.locality)) ? a.locality : "";
      out.push([p.name.replace(/\s+/g, " ").trim(), +p.x.toFixed(5), +p.y.toFixed(5), p.type, p.cls, Math.min(99, Math.round(p.sure * 100)), [a.freeform, town].filter(Boolean).join(", "), phone, same ? 1 : 0]);
    }
    return out;
  }
  /* ---------- Getting one square out of the big file (its layout: "PMTiles") ---------- */
  let base = "", mapTiles = "", editionJob = null, mapJob = null;
  const setup = (o) => { base = o.world || ""; mapTiles = o.tiles || ""; };
  const on = () => !!base && !!mapTiles && typeof DecompressionStream !== "undefined";
  async function ask(url, range) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), WAIT);
    try {
      const r = await fetch(url, { signal: c.signal, headers: range ? { Range: "bytes=" + range[0] + "-" + (range[0] + range[1] - 1) } : {} });
      if (range ? r.status !== 206 : !r.ok) throw new Error("world " + r.status);     // never the whole 20 GB
      return range ? new Uint8Array(await r.arrayBuffer()) : r;
    } finally { clearTimeout(t); }
  }
  const unzip = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const once = (get, set, make) => get() || set(make().catch((e) => { set(null); throw e; })) || get();
  // The newest edition (there's one a month, and old ones are taken away)
  function edition() {
    return once(() => editionJob, (v) => (editionJob = v), async () => {
      const names = [...(await (await ask(base + "?list-type=2&prefix=tiles/&delimiter=/")).text()).matchAll(/<Prefix>(tiles\/\d{4}-\d\d-\d\d[^<]*)<\/Prefix>/g)].map((m) => m[1]).sort();
      for (const n of names.reverse()) {
        try {
          const url = base + n + "places.pmtiles", b = await ask(url, [0, 16384]), v = new DataView(b.buffer), big = (at) => v.getUint32(at, true) + v.getUint32(at + 4, true) * 4294967296;
          if (txt.decode(b.subarray(0, 7)) !== "PMTiles" || b[7] !== 3 || b[97] !== 2 || b[98] !== 2 || b[101] !== 14) continue;
          return { url, leaves: big(40), data: big(56), root: list(await unzip(b.subarray(big(8), big(8) + big(16)))), leaf: new Map() };
        } catch (e) { if (n === names[names.length - 1]) throw e; }
      }
      throw new Error("no places file");
    });
  }
  function list(b) {
    const r = new Reader(b), n = r.num(), out = Array.from({ length: n }, () => [0, 0, 0, 0]);   // number, how many, length, where
    let id = 0;
    for (const e of out) e[0] = id += r.num();
    for (const e of out) e[1] = r.num();
    for (const e of out) e[2] = r.num();
    out.forEach((e, i) => { const v = r.num(); e[3] = v === 0 && i ? out[i - 1][3] + out[i - 1][2] : v - 1; });
    return out;
  }
  function numberOf(x, y) {                                 // squares are in the order of a Hilbert curve
    let d = (4 ** 14 - 1) / 3;
    for (let s = 8192; s > 0; s /= 2) {
      const rx = x & s ? 1 : 0, ry = y & s ? 1 : 0;
      d += s * s * ((3 * rx) ^ ry);
      if (!ry) { if (rx) { x = s - 1 - (x & (s - 1)); y = s - 1 - (y & (s - 1)); } const t = x; x = y; y = t; }
      x &= s - 1; y &= s - 1;
    }
    return d;
  }
  function find(l, id) {
    let lo = 0, hi = l.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (l[m][0] > id) hi = m - 1; else lo = m + 1; }
    const e = l[hi];
    return e && (e[1] === 0 || id < e[0] + e[1]) ? e : null;
  }
  async function raw(x, y) {
    const f = await edition(), id = numberOf(x, y);
    let l = f.root;
    for (let i = 0; i < 4; i++) {
      const e = find(l, id);
      if (!e) return null;                                  // nothing here: sea, forest, desert
      if (e[1]) return unzip(await ask(f.url, [f.data + e[3], e[2]]));
      if (!f.leaf.has(e[3])) f.leaf.set(e[3], await unzip(await ask(f.url, [f.leaves + e[3], e[2]])).then(list));
      l = f.leaf.get(e[3]);
    }
    return null;
  }
  const mapUrl = () => once(() => mapJob, (v) => (mapJob = v), async () => (await (await ask(mapTiles)).json()).tiles[0]);

  /* Squares in use, two downloads at a time, the newest wish first. A square nobody waits for any more isn't fetched. */
  const open = new Map(), waiting = [];
  let busy = 0;
  function next() {
    while (busy < 2 && waiting.length) {
      const w = waiting.pop();
      if (!w.wanted.size) { open.delete(w.key); w.no(new Error("not needed")); continue; }
      busy++;
      make(w).then(w.ok, (e) => { setTimeout(() => open.delete(w.key), 20000); w.no(e); }).finally(() => { busy--; next(); });
    }
  }
  async function make(w) {
    const at = "elago-world/" + w.key + (w.home === "strict" ? "s" : "");
    let store = null;
    try {
      store = await caches.open(KEEP);
      const hit = await store.match(at);
      if (hit && Date.now() - +hit.headers.get("X-At") < KEEP_DAYS * 86400000) return hit.json();
    } catch (e) { /* storage off or full */ }
    const b = await raw(w.x, w.y);
    const osm = b ? new Uint8Array(await (await ask((await mapUrl()).replace("{z}", 14).replace("{x}", w.x).replace("{y}", w.y))).arrayBuffer()) : null;
    const l = b ? check(b, osm, w.y, w.home) : [];
    if (store) store.put(at, new Response(JSON.stringify(l), { headers: { "Content-Type": "application/json", "X-At": String(Date.now()) } }))
      .then(() => store.keys()).then((k) => Promise.all(k.slice(0, Math.max(0, k.length - KEEP_MAX)).map((q) => store.delete(q)))).catch(() => {});
    return l;
  }
  function square(x, y, home, who) {
    const key = x + "-" + y;
    let w = open.get(key);
    if (w) { open.delete(key); open.set(key, w); w.wanted.add(who); return w.job; }
    w = { key, x, y, home, wanted: new Set([who]), list: null };
    w.job = new Promise((ok, no) => { w.ok = (l) => { w.list = l; ok(l); }; w.no = no; });
    w.job.catch(() => {});
    open.set(key, w); waiting.push(w);
    if (open.size > 40) for (const [k, o] of open) if (o.list) { open.delete(k); break; }
    next();
    return w.job;
  }
  /* Phone, website and social page of one named place, read live from its square when its card is opened.
     Only the place itself counts, never a neighbour or another branch: the same name close by, or a longer
     form of it nearly on the same spot and of the same kind. */
  const books = new Map();
  async function book(x, y) {
    const at = "elago-world/contacts-" + x + "-" + y;
    let store = null, old = null;
    try { store = await caches.open(KEEP); old = await store.match(at); } catch (e) { /* storage off or full */ }
    if (old && Date.now() - +old.headers.get("X-At") < 14 * 86400000) return old.json();
    let b;
    try { b = await raw(x, y); } catch (e) { if (old) return old.json(); throw e; }
    const l = [];
    if (b) read(b, "place", (get, g, size) => {
      const name = fold(get("@name") || ""), first = (k) => String((json(get(k)) || [])[0] || "");
      if (name.length < 2 || (+get("confidence") || 0) < 0.5 || /closed/.test(get("operating_status"))) return;
      const phone = first("phones"), web = first("websites"), social = first("socials");
      if (!phone && !web && !social) return;
      const [[p]] = shape(g, size);
      l.push([name, +p[0].toFixed(5), +p[1].toFixed(5), kindOf(String(get("basic_category") || "")), phone, web, social]);
    });
    if (store) store.put(at, new Response(JSON.stringify(l), { headers: { "Content-Type": "application/json", "X-At": String(Date.now()) } }))
      .then(() => store.keys()).then((k) => Promise.all(k.slice(0, Math.max(0, k.length - KEEP_MAX)).map((q) => store.delete(q)))).catch(() => {});
    return l;
  }
  function pickContact(l, names, fx, fy, wide, cls) {
    const want = [...new Set(names.map(fold).filter((n) => n.length > 1))], hits = [];
    for (const p of l) {
      const far = Math.hypot(p[1] - fx, p[2] - fy) * wide;
      if (far > 400) continue;
      if (want.includes(p[0])) hits.push({ p, far, same: 1 });
      else if (far <= 60 && (!cls || !p[3] || p[3] === cls || (cls[0] === "@")) && want.some((n) => {
        const [s, b] = n.length < p[0].length ? [n, p[0]] : [p[0], n];
        return s.length >= 5 && s.includes(" ") && b.startsWith(s + " ") && b.slice(s.length + 1).split(" ").length <= 2;
      })) hits.push({ p, far, same: 0 });
    }
    hits.sort((a, b) => b.same - a.same || a.far - b.far);
    const h = hits[0];
    if (!h || h.far > 150) return null;
    // Two of the same name with different numbers, about as near: no telling which one this is
    const other = hits.find((o) => o.same === h.same && o.p[4] !== h.p[4] && o.p[4] && h.p[4]);
    if (other && other.far < Math.max(40, h.far * 2)) return { phone: "", web: other.p[5] === h.p[5] ? h.p[5] : "", social: "" };
    return { phone: h.p[4], web: h.p[5], social: h.p[6] };
  }
  async function contact(names, lon, lat, cls) {
    if (!on()) return null;
    const s = Math.sin(lat * Math.PI / 180), X = (lon + 180) / 360 * 16384, Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 16384;
    const x = Math.floor(X), y = Math.floor(Y), key = x + "-" + y;
    if (!books.has(key)) {
      const job = book(x, y);
      job.catch(() => books.delete(key));
      books.set(key, job);
      if (books.size > 4) books.delete(books.keys().next().value);
    }
    return pickContact(await books.get(key), names, X - x, Y - y, 40075017 * Math.cos(lat * Math.PI / 180) / 16384, cls);
  }
  const drop = (who) => { for (const w of open.values()) w.wanted.delete(who); };
  const loaded = () => [...open.values()].filter((w) => w.list);
  return { check, read, shape, fold, alike, setup, on, contact, pickContact, square, drop, loaded, numberOf, find, list };
})();
if (typeof module !== "undefined") module.exports = ElagoWorld;
