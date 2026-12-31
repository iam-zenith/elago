/* ElaGo! places kept inside the app (Malaysia, from Overture Maps): works beside the page, so finding one
   among about 900,000 never holds up the map. Nothing you search leaves the device here.
   The files are in the places/ folder:
     index.json   squares [x, y, how many] at zoom 12, in order, and the place types [word, map class]
     c/x-y.txt    the places of one square, best known first: name, x, y, type, score, on map, address, phone
     wide.txt     the main places to show when zoomed out (zoom 9 to 11), wide2.txt: more of them from zoom 12
     points.bin   every place in the same order: x, y, type (2 bytes each), score, on map (1 byte each; 2 = doubtful, only in the search)
     names.txt    their names in plain small letters; names2.txt the ones in other writing */
"use strict";
importScripts("places-world.js");                           // the rest of the world: ElagoWorld
const HERE = "places/";
let indexJob = null, searchJob = null, idle = 0;
const cells = new Map();                                    // squares opened lately
const CELLS_KEPT = 10;

const get = (name) => fetch(HERE + name).then((r) => { if (!r.ok) throw new Error("places " + r.status); return r; });
function index() {
  return indexJob || (indexJob = get("index.json").then((r) => r.json()).then((d) => {
    d.at = new Map(); d.start = new Uint32Array(d.cells.length + 1);
    d.cells.forEach((c, i) => { d.at.set(c[0] + "-" + c[1], i); d.start[i + 1] = d.start[i] + c[2]; });
    d.n = 2 ** d.zoom;
    return d;
  }).catch((e) => { indexJob = null; throw e; }));
}

function cell(key) {
  let job = cells.get(key);
  if (job) { cells.delete(key); cells.set(key, job); return job; }
  job = get("c/" + key + ".txt").then((r) => r.text()).then((t) => ({ lines: t.split("\n"), parts: null }));
  job.catch(() => cells.delete(key));
  cells.set(key, job);
  if (cells.size > CELLS_KEPT) cells.delete(cells.keys().next().value);
  return job;
}

const lonOf = (ix, x, u) => (x + (u + 0.5) / 65536) / ix.n * 360 - 180;
const latOf = (ix, y, v) => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + (v + 0.5) / 65536) / ix.n))) * 180 / Math.PI;
function placeFrom(ix, i, line) {
  const [name, u, v, t, c, , addr, phone] = line.split("\t"), [x, y] = ix.cells[i], [word, cls] = ix.types[t];
  return { name, lon: +lonOf(ix, x, +u).toFixed(6), lat: +latOf(ix, y, +v).toFixed(6), word, cls, addr, phone, score: +c };
}

/* ---------- Map squares ---------- */

// A tiny writer for the map's own file format (vector tiles)
function Out() { this.b = new Uint8Array(4096); this.n = 0; }
Out.prototype = {
  room(k) { if (this.n + k > this.b.length) { const b = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); b.set(this.b); this.b = b; } },
  num(v) { this.room(5); while (v > 127) { this.b[this.n++] = (v & 127) | 128; v >>>= 7; } this.b[this.n++] = v; },
  bytes(tag, a) { this.num(tag << 3 | 2); this.num(a.length); this.room(a.length); this.b.set(a, this.n); this.n += a.length; },
  done() { return this.b.subarray(0, this.n); }
};
const utf8 = new TextEncoder();
const KEYS = ["name", "class", "word", "addr", "phone", "rank"];
const SHOW = { 14: [10, 1], 15: [6, 2], 16: [6, 3], 17: [6, 5], 18: [1, 1500] };       // squares across, most pins in each of them

// Zoomed out: the main places, spread evenly (chosen beforehand, tools/places/overview.cjs)
const wide = {};
function wideList(name) {
  return wide[name] || (wide[name] = get(name).then((r) => r.text()).then((t) => {
    const at = new Map();                                   // by zoom 11 square
    for (const l of t.split("\n")) {
      const p = l.split("\t"), s = Math.sin(p[2] * Math.PI / 180);
      const o = { fx: (+p[1] + 180) / 360, fy: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI), z: +p[7], v: [p[0], p[4], p[3], p[5], p[6], +p[8]] };
      const k = Math.floor(o.fx * 2048) + "-" + Math.floor(o.fy * 2048);
      if (at.has(k)) at.get(k).push(o); else at.set(k, [o]);
    }
    return at;
  }).catch((e) => { delete wide[name]; throw e; }));
}
async function wideTile(z, x, y) {
  const lists = await Promise.all((z < 12 ? ["wide.txt"] : ["wide.txt", "wide2.txt"]).map(wideList)), n = 2 ** z, out = [];
  const a = 2 ** (11 - z), x0 = Math.floor(x * a), y0 = Math.floor(y * a), across = Math.max(1, a);
  for (const at of lists) for (let i = x0; i < x0 + across; i++) for (let j = y0; j < y0 + across; j++) {
    for (const o of at.get(i + "-" + j) || []) {
      const fx = o.fx * n - x, fy = o.fy * n - y;
      if (o.z <= z && fx >= 0 && fx < 1 && fy >= 0 && fy < 1) out.push([fx, fy, o.v]);
    }
  }
  return out;
}

// Malaysia's own list covers this box; Singapore and Brunei lie inside it, some squares are shared with them
const inBox = (z, x, y, b) => { const n = 2 ** z, lon = (x + 0.5) / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI; return lon > b[0] && lat > b[1] && lon < b[2] && lat < b[3]; };
const MALAYSIA = [99, 0.4, 120, 8], SHARED = [[103.55, 1.13, 104.12, 1.49], [113.9, 3.9, 115.5, 5.2]];
async function tile(z, x, y, who) {
  const home = inBox(z, x, y, MALAYSIA);
  if (z < 14) return pack(home ? await wideTile(z, x, y) : []);
  const main = z === 14 && home ? await wideTile(z, x, y).catch(() => []) : [];
  const own = home ? await closeTile(z, x, y) : [], up = 2 ** (z - 12);
  const listed = home && (await index()).at.has(Math.floor(x / up) + "-" + Math.floor(y / up));
  // The world's places from zoom 15: a city square can be a few MB the first time
  if (z < 15 || !ElagoWorld.on() || (listed && !SHARED.some((b) => inBox(z, x, y, b)))) return pack(main.concat(own));
  const world = await worldTile(z, x, y, listed, who).catch((e) => { if (own.length) return []; throw e; });
  return pack(own.concat(world));
}
async function worldTile(z, x, y, listed, who) {
  const up = 2 ** (z - 14), cx = Math.floor(x / up), cy = Math.floor(y / up), [grid, most] = SHOW[z], used = new Uint16Array(grid * grid), out = [];
  for (const p of await ElagoWorld.square(cx, cy, listed ? "strict" : "yes", who)) {       // best known first
    if (p[8]) continue;                                     // the map has its own pin for it
    const fx = p[1] * up - (x - cx * up), fy = p[2] * up - (y - cy * up);
    if (fx < 0 || fx >= 1 || fy < 0 || fy >= 1) continue;
    const g = Math.floor(fy * grid) * grid + Math.floor(fx * grid);
    if (used[g] >= most) continue;
    used[g]++;
    out.push([fx, fy, [p[0], p[4], p[3], p[6], p[7], 100 - p[5]]]);
  }
  return out;
}
const worldPlace = (w, p) => ({ name: p[0], lon: +((w.x + p[1]) / 16384 * 360 - 180).toFixed(6), lat: +(Math.atan(Math.sinh(Math.PI * (1 - 2 * (w.y + p[2]) / 16384))) * 180 / Math.PI).toFixed(6),
  word: p[3], cls: p[4], addr: p[6], phone: p[7], score: p[5], world: 1 });

async function closeTile(z, x, y) {
  const ix = await index(), up = 2 ** (z - ix.zoom), cx = Math.floor(x / up), cy = Math.floor(y / up), i = ix.at.get(cx + "-" + cy);
  if (i === undefined || !SHOW[z]) return [];
  const c = await cell(cx + "-" + cy);
  if (!c.parts) {                                           // sort the square's places into 16 x 16 parts, once
    c.parts = Array.from({ length: 256 }, () => []);
    for (const l of c.lines) { const p = l.split("\t"); if (p[5] === "1") c.parts[(p[2] >> 12) * 16 + (p[1] >> 12)].push(p); }
  }
  const size = 65536 / up, x0 = (x - cx * up) * size, y0 = (y - cy * up) * size, [grid, most] = SHOW[z], used = new Uint16Array(grid * grid);
  const step = 4096, pick = [], out = [];
  for (let py = Math.floor(y0 / step); py * step < y0 + size; py++) for (let px = Math.floor(x0 / step); px * step < x0 + size; px++) {
    for (const p of c.parts[py * 16 + px]) if (+p[1] >= x0 && +p[1] < x0 + size && +p[2] >= y0 && +p[2] < y0 + size) pick.push(p);
  }
  // Best known first; kinds with their own colour before the rest
  const worth = (p) => +p[4] + (ix.types[p[3]][1] ? 20 : 0);
  pick.sort((a, b) => worth(b) - worth(a));
  for (const p of pick) {
    const fx = (p[1] - x0) / size, fy = (p[2] - y0) / size, g = Math.floor(fy * grid) * grid + Math.floor(fx * grid);
    if (used[g] >= most) continue;
    used[g]++;
    const t = ix.types[p[3]];
    out.push([fx, fy, [p[0], t[1], t[0], p[6], p[7], 120 - worth(p)]]);
  }
  return out;
}

// A list of [across, down, values of KEYS] as one map square
function pack(list) {
  const layer = new Out(), values = [], seen = new Map();
  const val = (v) => { let k = seen.get(v); if (k === undefined) { k = values.length; values.push(v); seen.set(v, k); } return k; };
  layer.num(15 << 3); layer.num(2); layer.bytes(1, utf8.encode("places"));
  let id = 0;
  for (const [fx, fy, v6] of list) {
    const f = new Out(), tags = new Out(), geo = new Out();
    v6.forEach((v, k) => { if (v !== "" && v !== undefined) { tags.num(k); tags.num(val(v)); } });
    geo.num(9); geo.num(Math.round(fx * 4096) * 2); geo.num(Math.round(fy * 4096) * 2);
    f.num(1 << 3); f.num(++id); f.bytes(2, tags.done()); f.num(3 << 3); f.num(1); f.bytes(4, geo.done());
    layer.bytes(2, f.done());
  }
  if (!id) return new ArrayBuffer(0);
  for (const k of KEYS) layer.bytes(3, utf8.encode(k));
  for (const v of values) {
    const o = new Out();
    if (typeof v === "number") { o.num(5 << 3); o.num(v); } else o.bytes(1, utf8.encode(v));
    layer.bytes(4, o.done());
  }
  layer.num(5 << 3); layer.num(4096);
  const all = new Out(); all.bytes(3, layer.done());
  return all.b.slice(0, all.n).buffer;
}

/* ---------- Finding places ---------- */

// The same small plain letters the names were saved in
const fold = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’'`´.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function searchData() {
  clearTimeout(idle);
  idle = setTimeout(() => { searchJob = null; }, 4 * 60000);           // about 30 MB: let go when not searching
  return searchJob || (searchJob = Promise.all([index(), points(), get("names.txt").then((r) => r.arrayBuffer()), get("names2.txt").then((r) => r.text())])
    .then(([ix, pts, buf, other]) => {
      const b = new Uint8Array(buf), at = new Uint32Array(ix.count + 1);
      let k = 1;
      for (let i = b.indexOf(10); i >= 0; i = b.indexOf(10, i + 1)) at[k++] = i + 1;
      at[ix.count] = b.length + 1;
      return { ix, pts, at, names: "\n" + new TextDecoder("latin1").decode(b), other: other.split("\n").map((l) => { const c = l.indexOf("\t"); return [+l.slice(0, c), l.slice(c + 1)]; }) };
    }).catch((e) => { searchJob = null; throw e; }));
}
let pointsJob = null;
function points() { return pointsJob || (pointsJob = get("points.bin").then((r) => r.arrayBuffer()).then((b) => new DataView(b)).catch((e) => { pointsJob = null; throw e; })); }

function below(a, v) { let lo = 0, hi = a.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= v) lo = m; else hi = m - 1; } return lo; }
function spot(ix, pts, row) {
  const i = below(ix.start, row), c = ix.cells[i];
  return { i, lon: lonOf(ix, c[0], pts.getUint16(row * 8, true)), lat: latOf(ix, c[1], pts.getUint16(row * 8 + 2, true)), score: pts.getUint8(row * 8 + 6) };
}
const km = (a, b, c, d) => { const x = (a - c) * 111.3 * Math.cos(b * Math.PI / 180), y = (b - d) * 110.6; return Math.sqrt(x * x + y * y); };
async function details(ix, rows) {
  return Promise.all(rows.map(async (r) => { if (r.place) return r.place; const c = ix.cells[r.i], d = await cell(c[0] + "-" + c[1]); return placeFrom(ix, r.i, d.lines[r.row - ix.start[r.i]]); }));
}
function best(list, limit) { return list.sort((a, b) => a.cost - b.cost).slice(0, limit); }

async function search(q, bias, limit) {
  const want = fold(q);
  if (want.length < 2) return [];
  const { ix, pts, at, names, other } = await searchData();
  const words = want.split(" "), hits = [];
  for (const w of ElagoWorld.loaded()) for (const p of w.list) {       // around the places abroad you've looked at
    const name = ElagoWorld.fold(p[0]);
    if (!words.every((k) => (" " + name).includes(" " + k) || (/[^\x00-\x7f]/.test(k) && name.includes(k)))) continue;
    const place = worldPlace(w, p), far = bias ? km(+bias[0], +bias[1], place.lon, place.lat) : 0;
    hits.push({ place, cost: Math.log2(1 + far / 2) + (100 - p[5]) / 25 + Math.min(2, (name.length - want.length) / 20) - (name === want ? 4 : name.startsWith(want) ? 1.5 : 0) });
  }
  const add = (row, name) => {
    const s = spot(ix, pts, row);
    if (!s.score) return;                                   // address and pin don't agree (tools/places/misplaced.cjs)
    const far = bias ? km(+bias[0], +bias[1], s.lon, s.lat) : 0;
    // Nearness, how well known it is, and how closely the name fits
    hits.push({ row, i: s.i, cost: Math.log2(1 + far / 2) + (100 - s.score) / 25 + Math.min(2, (name.length - want.length) / 20) - (name === want ? 4 : name.startsWith(want) ? 1.5 : name.includes(want) ? 0.7 : 0) });
  };
  if (/[^\x00-\x7f]/.test(want)) {
    for (const [row, name] of other) if (words.every((w) => name.includes(w))) add(row, name);
  } else {
    const starts = (name, w) => name.startsWith(w) || name.includes(" " + w);
    const main = words.reduce((a, b) => (b.length > a.length ? b : a)), rest = words.filter((w) => w !== main);
    let last = -1;
    for (let p = names.indexOf(main); p >= 0; p = names.indexOf(main, p + 1)) {
      const before = names.charCodeAt(p - 1);
      if (before !== 32 && before !== 10) continue;         // only at the start of a word
      const row = below(at, p - 1);
      if (row === last || row >= ix.count) continue;
      last = row;
      const name = names.slice(at[row] + 1, at[row + 1]);
      if (rest.every((w) => starts(name, w))) add(row, name);
    }
  }
  return details(ix, best(hits, limit));
}

async function near(classes, lon, lat, radius, limit) {
  const n = 16384, tx = Math.floor((lon + 180) / 360 * n), s0 = Math.sin(lat * Math.PI / 180), ty = Math.floor((0.5 - Math.log((1 + s0) / (1 - s0)) / (4 * Math.PI)) * n);
  const mine = inBox(14, tx, ty, MALAYSIA) && (await index().then((d) => d.at.has((tx >> 2) + "-" + (ty >> 2)), () => true));
  if (!mine) {
    if (!ElagoWorld.on()) return [];
    // The square you're in: waited for a moment only, the usual search answers meanwhile
    await Promise.race([ElagoWorld.square(tx, ty, "yes", "near").catch(() => {}), new Promise((r) => setTimeout(r, 3500))]);
    const found = [];
    for (const w of ElagoWorld.loaded()) for (const p of w.list) if (classes.includes(p[4])) { const place = worldPlace(w, p), far = km(lon, lat, place.lon, place.lat); if (far <= radius) found.push({ place, cost: far }); }
    return best(found, limit).map((h) => h.place);
  }
  const [ix, pts] = await Promise.all([index(), points()]);
  const ok = ix.types.map((t) => classes.includes(t[1]) && !/^(beach|mountain|lake|hiking_trail|auditorium|performing_arts_venue)$/.test(t[0])), hits = [];
  const dx = radius / 110, x0 = (lon - dx + 180) / 360 * ix.n, x1 = (lon + dx + 180) / 360 * ix.n;
  const row = (a) => { const s = Math.sin(a * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * ix.n; };
  const y0 = row(lat + dx), y1 = row(lat - dx);
  ix.cells.forEach((c, i) => {
    if (c[0] + 1 < x0 || c[0] > x1 || c[1] + 1 < y0 || c[1] > y1) return;
    for (let r = ix.start[i]; r < ix.start[i + 1]; r++) {
      if (!ok[pts.getUint16(r * 8 + 4, true)] || pts.getUint8(r * 8 + 6) < 60 || pts.getUint8(r * 8 + 7) === 2) continue;
      const far = km(lon, lat, lonOf(ix, c[0], pts.getUint16(r * 8, true)), latOf(ix, c[1], pts.getUint16(r * 8 + 2, true)));
      if (far <= radius) hits.push({ row: r, i, cost: far });
    }
  });
  return details(ix, best(hits, limit));
}

const JOBS = { tile: (m) => tile(m.z, m.x, m.y, m.id), search: (m) => search(m.q, m.bias, m.limit), near: (m) => near(m.classes, m.lon, m.lat, m.radius, m.limit), contact: (m) => ElagoWorld.contact(m.names, m.lon, m.lat, m.cls), ready: () => searchData().then(() => true) };
if (typeof self !== "undefined" && typeof window === "undefined") self.onmessage = (e) => {
  const m = e.data;
  if (m.op === "setup") { ElagoWorld.setup(m); return; }
  if (m.op === "drop") { ElagoWorld.drop(m.of); return; }
  JOBS[m.op](m).then((r) => self.postMessage({ id: m.id, r }, r instanceof ArrayBuffer ? [r] : []), (err) => self.postMessage({ id: m.id, err: String(err) }));
};
