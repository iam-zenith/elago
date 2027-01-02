/* ElaGo! 3D buildings: real outlines, real heights, roofs, light and shadow.

   Where the sizes come from:
     · outlines: OpenStreetMap, the same squares the map shows;
     · heights: OpenStreetMap where somebody entered the height or the floors. Most buildings in Malaysia have none, so for
       those the files in heights/ say how high they were measured from space (Open Buildings 2.5D Temporal, Google Research,
       CC BY 4.0, made from Copernicus Sentinel-2 pictures), and for the highest towers what Wikipedia's lists of tall buildings say;
     · neither: the usual height of a building of that size.
   Small houses get a sloping roof, everything else a flat one with a raised edge. The roof shapes are a guess from the outline.

   This file works twice, like trees.js:
     · beside the page (a worker) it turns one square of the map into walls and roofs;
     · in the page it draws them on the graphics chip, with soft shadows on the ground.
   If anything goes wrong, the map's own plain blocks take over (o.failed). */
"use strict";
(function () {
  const ZOOM = 14, BLOCKS = 8;                             // the map's own squares, each cut into 8 x 8 parts, quarter by quarter
  const FINE = 4, UP = 64;                                 // places are kept in quarters of a map unit, heights in 1/64 metre
  const WIDE = 2048, ROW = WIDE * 16;                      // walls and roofs travel as pictures: 2048 dots across, 16 bytes a dot, two dots each
  const HOUSE = 0, FLATS = 1, OFFICE = 2, HALL = 3;        // what the walls look like
  if (typeof document === "undefined") helper(); else page();

  /* ---------- Beside the page: from outlines to walls and roofs ---------- */
  function helper() {
    if (typeof importScripts === "function") importScripts("places-world.js");      // ElagoWorld.read(): opens a square of the map
    const SIZE = 4096, CUT = 64;                           // map units across a square; shapes go on this far beyond its edge
    const CELLS = 256, LOWS = 16;                          // the measured heights: cells across a square, and parts with a usual height
    const STANDIN = 5;                                     // the map data says 5 m when nobody entered a height

    const dice = (a, b) => { let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

    /* ----- Shapes ----- */
    function rings(g) {                                    // whole numbers, as they are in the square: [x, y, x, y, …]
      const out = []; let x = 0, y = 0, now = null;
      const num = () => { const n = g.num(); return n % 2 ? -(n + 1) / 2 : n / 2; };
      while (g.p < g.end) {
        const c = g.num(), what = c & 7;
        if (what === 7) continue;
        for (let i = c >> 3; i > 0; i--) { x += num(); y += num(); if (what === 1) out.push(now = []); now.push(x, y); }
      }
      return out;
    }
    function points(g) { const out = []; let x = 0, y = 0; const num = () => { const n = g.num(); return n % 2 ? -(n + 1) / 2 : n / 2; }; while (g.p < g.end) { const c = g.num(); if ((c & 7) !== 1) break; for (let i = c >> 3; i > 0; i--) { x += num(); y += num(); out.push([x, y]); } } return out; }
    const HOMELY = /^(bus|railway|parking|motorcycle_parking|bicycle_parking|playground|park|pitch|garden|place_of_worship|school|college|kindergarten|toilets|swimming|entrance|information|gate|barrier|bollard|cycle_barrier|stile|lift_gate|drinking_water|fountain|picnic_site|waste_basket|recycling|post|telephone|charging_station|atm|dog_park|cemetery|monument|golf|campsite|shelter|water)$/;      // places that say nothing about a row of houses
    const area = (r) => { let a = 0; for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]; return a / 2; };
    // Without points that say nothing: twice the same, or on a straight line
    function clean(r) {
      let p = r.slice(), again = true;
      while (again && p.length > 6) {
        again = false;
        for (let i = 0; i < p.length && p.length > 6; i += 2) {
          const n = p.length, a = (i - 2 + n) % n, b = (i + 2) % n, x = p[b] - p[a], y = p[b + 1] - p[a + 1], u = p[i] - p[a], v = p[i + 1] - p[a + 1], l = Math.hypot(x, y);
          if ((!u && !v) || l < 0.01 || (Math.abs(x * v - y * u) / l < 0.75 && x * u + y * v >= 0 && Math.hypot(u, v) <= l)) { p.splice(i, 2); i -= 2; again = true; }
        }
      }
      return p;
    }
    function inside(r, x, y) {
      let is = false;
      for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) { const ay = r[i + 1], by = r[j + 1]; if (ay > y !== by > y && x < (r[j] - r[i]) * (y - ay) / (by - ay) + r[i]) is = !is; }
      return is;
    }
    // Only the part on this side of a line across the square (for very big buildings that go on in the next square)
    function cut(r, axis, edge, keepLow) {
      const out = [], n = r.length;
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n, a = r[i + axis], b = r[j + axis], ain = keepLow ? a <= edge : a >= edge, bin = keepLow ? b <= edge : b >= edge;
        if (ain) out.push(r[i], r[i + 1]);
        if (ain !== bin) { const t = (edge - a) / (b - a); out.push(axis ? r[i] + (r[j] - r[i]) * t : edge, axis ? edge : r[i + 1] + (r[j + 1] - r[i + 1]) * t); }
      }
      return out;
    }
    function fill(list, n, k, put) {                       // every cell of an n x n drawing whose middle is inside
      const rows = [];
      for (const r of list) for (let i = 0, m = r.length; i < m; i += 2) {
        let x0 = r[i] * k, y0 = r[i + 1] * k, x1 = r[(i + 2) % m] * k, y1 = r[(i + 3) % m] * k;
        if (y0 === y1) continue;
        if (y0 > y1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
        const s = (x1 - x0) / (y1 - y0), end = Math.min(n, Math.ceil(y1 - 0.5));
        for (let y = Math.max(0, Math.ceil(y0 - 0.5)); y < end; y++) (rows[y] || (rows[y] = [])).push(x0 + (y + 0.5 - y0) * s);
      }
      rows.forEach((l, y) => {
        l.sort((a, b) => a - b);
        for (let i = 0; i + 1 < l.length; i += 2) for (let x = Math.max(0, Math.ceil(l[i] - 0.5)), end = Math.min(n, Math.ceil(l[i + 1] - 0.5)); x < end; x++) put(y * n + x);
      });
    }

    /* A flat shape in triangles ("ear cutting"): takes corner after corner off. Holes are first joined to the outside by a line.
       pts: all corners; starts: where the outline and each hole begin. Gives the numbers of the corners, three by three */
    function triangles(pts, starts) {
      const n = pts.length / 2, out = [];
      if (n === 3 && starts.length === 1) return [0, 1, 2];
      const end = (k) => (k + 1 < starts.length ? starts[k + 1] : n);
      let loop = []; for (let i = 0; i < end(0); i++) loop.push(i);
      const X = (i) => pts[2 * i], Y = (i) => pts[2 * i + 1];
      const turn = (a, b, c) => (X(b) - X(a)) * (Y(c) - Y(b)) - (X(c) - X(b)) * (Y(b) - Y(a));      // above 0: an outer corner
      const holes = [];
      for (let k = 1; k < starts.length; k++) { const h = []; for (let i = starts[k]; i < end(k); i++) h.push(i); if (h.length > 2) holes.push(h); }
      const side = (p, q, r) => (X(q) - X(p)) * (Y(r) - Y(p)) - (X(r) - X(p)) * (Y(q) - Y(p)), same = (p, q) => X(p) === X(q) && Y(p) === Y(q);
      const between = (p, q, r) => side(p, q, r) === 0 && Math.min(X(p), X(q)) <= X(r) && X(r) <= Math.max(X(p), X(q)) && Math.min(Y(p), Y(q)) <= Y(r) && Y(r) <= Math.max(Y(p), Y(q));
      const crosses = (p, q, c, d) => {                    // does the line p to q touch the side c to d?
        if (same(p, c) || same(p, d) || same(q, c) || same(q, d)) return (!same(p, c) && !same(q, c) && between(p, q, c)) || (!same(p, d) && !same(q, d) && between(p, q, d));
        const a = side(p, q, c), b = side(p, q, d), e = side(c, d, p), f = side(c, d, q);
        return (((a > 0) !== (b > 0) || !a || !b) && ((e > 0) !== (f > 0) || !e || !f)) && !(a === 0 && b === 0 && !between(p, q, c) && !between(p, q, d));
      };
      holes.forEach((h, k) => {                            // the shortest line from the outline to the hole that crosses nothing
        const pairs = []; for (let i = 0; i < loop.length; i++) for (let m = 0; m < h.length; m += Math.ceil(h.length / 60)) pairs.push([(X(loop[i]) - X(h[m])) ** 2 + (Y(loop[i]) - Y(h[m])) ** 2, i, m]);
        pairs.sort((p, q) => p[0] - q[0]);
        for (const [, i, m] of pairs.slice(0, 4000)) {
          const L = loop.length, a = loop[(i + L - 1) % L], b = loop[i], c = loop[(i + 1) % L], q = h[m], in1 = side(a, b, q) > 0, in2 = side(b, c, q) > 0;
          if (turn(a, b, c) > 0 ? !(in1 && in2) : !(in1 || in2)) continue;
          let free = true; for (const l of [loop, ...holes.slice(k)]) { for (let j = 0; j < l.length && free; j++) if (crosses(b, q, l[j], l[(j + 1) % l.length])) free = false; if (!free) break; }
          if (!free) continue;
          loop = loop.slice(0, i + 1).concat(h.slice(m), h.slice(0, m + 1), loop.slice(i));
          break;
        }
      });
      let guard = loop.length * 3, i = 0, missed = 0;
      while (loop.length > 3 && guard-- > 0) {
        const L = loop.length, a = loop[(i + L - 1) % L], b = loop[i % L], c = loop[(i + 1) % L], t = turn(a, b, c);
        let ear = t > 0;
        if (ear) for (const p of loop) {
          if (p === a || p === b || p === c) continue;
          const x = X(p), y = Y(p); if ((x === X(a) && y === Y(a)) || (x === X(b) && y === Y(b)) || (x === X(c) && y === Y(c))) continue;
          if ((X(b) - X(a)) * (y - Y(a)) - (x - X(a)) * (Y(b) - Y(a)) >= 0 && (X(c) - X(b)) * (y - Y(b)) - (x - X(b)) * (Y(c) - Y(b)) >= 0 && (X(a) - X(c)) * (y - Y(c)) - (x - X(c)) * (Y(a) - Y(c)) >= 0) { ear = false; break; }
        }
        if (ear || t === 0 || missed > L) {
          if (t > 0) out.push(a, b, c);
          loop.splice(i % L, 1); missed = 0; guard = Math.max(guard, loop.length * 3);
          if (i >= loop.length) i = 0; else i = (i + 1) % loop.length;     // not the same corner again: better shaped pieces
        } else { missed++; i = (i + 1) % L; }
      }
      if (loop.length === 3 && turn(loop[0], loop[1], loop[2]) > 0) out.push(loop[0], loop[1], loop[2]);
      return out;
    }

    // The outline moved inwards (the raised edge of a flat roof). Nothing if the shape is too fine for it
    function inset(r, far) {
      const n = r.length, out = new Array(n);
      for (let i = 0; i < n; i += 2) {
        const a = (i - 2 + n) % n, b = (i + 2) % n;
        let ux = r[i] - r[a], uy = r[i + 1] - r[a + 1], vx = r[b] - r[i], vy = r[b + 1] - r[i + 1]; const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
        if (lu < 0.01 || lv < 0.01) return null;
        ux /= lu; uy /= lu; vx /= lv; vy /= lv;
        const nx = -uy - vy, ny = ux + vx, k = 1 + ux * vx + uy * vy;      // inwards: to the right of the way round, as the map draws it
        if (k < 0.3) return null;
        out[i] = r[i] + nx * far / k; out[i + 1] = r[i + 1] + ny * far / k;
      }
      for (let i = 0; i < n; i += 2) { const b = (i + 2) % n; if ((r[b] - r[i]) * (out[b] - out[i]) + (r[b + 1] - r[i + 1]) * (out[b + 1] - out[i + 1]) <= 0) return null; }
      return out;
    }

    /* ----- Roofs of houses ----- */
    // The outline as rectangles in its own direction (an L becomes two that overlap). Nothing if it isn't made of right angles
    function rectangles(r) {
      const n = r.length; let best = 0, dx = 1, dy = 0;
      for (let i = 0; i < n; i += 2) { const x = r[(i + 2) % n] - r[i], y = r[(i + 3) % n] - r[i + 1], l = Math.hypot(x, y); if (l > best) { best = l; dx = x / l; dy = y / l; } }
      for (let i = 0; i < n; i += 2) { const x = r[(i + 2) % n] - r[i], y = r[(i + 3) % n] - r[i + 1], l = Math.hypot(x, y), c = Math.abs(x * dx + y * dy) / l; if (l > 2 && c > 0.22 && c < 0.975) return null; }
      const P = []; for (let i = 0; i < n; i += 2) P.push(r[i] * dx + r[i + 1] * dy, r[i + 1] * dx - r[i] * dy);
      const lines = (k) => { const v = []; for (let i = k; i < n; i += 2) v.push(P[i]); v.sort((a, b) => a - b); const o = [[v[0], 1]]; for (const a of v.slice(1)) { const e = o[o.length - 1]; if (a - e[0] / e[1] < 1.6) { e[0] += a; e[1]++; } else o.push([a, 1]); } return o.map((e) => e[0] / e[1]); };
      const U = lines(0), V = lines(1), w = U.length - 1, h = V.length - 1;
      if (w < 1 || h < 1 || w * h > 48) return null;
      const on = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) on.push(inside(P, (U[i] + U[i + 1]) / 2, (V[j] + V[j + 1]) / 2));
      let sum = 0; on.forEach((v, k) => { if (v) sum += (U[k % w + 1] - U[k % w]) * (V[Math.floor(k / w) + 1] - V[Math.floor(k / w)]); });
      if (Math.abs(sum / area(r) - 1) > 0.07) return null;         // not close enough to the real outline
      const all = [];
      for (let a = 0; a < w; a++) for (let b = a; b < w; b++) for (let c = 0; c < h; c++) for (let d = c; d < h; d++) {
        let full = true; for (let j = c; j <= d && full; j++) for (let i = a; i <= b; i++) if (!on[j * w + i]) { full = false; break; }
        if (full) all.push({ a, b, c, d, x0: U[a], x1: U[b + 1], y0: V[c], y1: V[d + 1], size: (U[b + 1] - U[a]) * (V[d + 1] - V[c]) });
      }
      all.sort((p, q) => q.size - p.size);
      const left = on.slice(), out = [];
      for (const q of all) {
        if (out.some((o) => o.a <= q.a && o.b >= q.b && o.c <= q.c && o.d >= q.d)) continue;
        let gain = 0; for (let j = q.c; j <= q.d; j++) for (let i = q.a; i <= q.b; i++) if (left[j * w + i]) gain += (U[i + 1] - U[i]) * (V[j + 1] - V[j]);
        if (!gain) continue;
        for (let j = q.c; j <= q.d; j++) for (let i = q.a; i <= q.b; i++) left[j * w + i] = false;
        out.push(q); if (out.length > 4) return null;
      }
      const back = (u, v) => [u * dx - v * dy, u * dy + v * dx];
      return out.map((q) => [...back(q.x0, q.y0), ...back(q.x1, q.y0), ...back(q.x1, q.y1), ...back(q.x0, q.y1)]);
    }

    /* ----- The measured heights of one square ----- */
    let listed = null;
    const known = () => listed = listed || fetch("heights/index.json").then((r) => { if (!r.ok) throw new Error("heights " + r.status); return r.json(); }).then((l) => new Set(l)).catch(() => { listed = null; return new Set(); });
    async function measured(x, y) {
      if (!(await known()).has(x + "-" + y) || typeof DecompressionStream === "undefined") return null;
      const r = await fetch("heights/" + x + "-" + y + ".bin"); if (!r.ok) return null;
      return new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    }
    // The file: usual height of each part (quarter metres), then every cell (0: under 10 m, else 10 m x 1.06 each step), then exact ones
    const step = (v) => 10 * Math.pow(1.06, v - 1);

    /* ----- One square ----- */
    function make(bytes, X, Y, high) {
      const wide = 40075016.686 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - 2 * (Y + 0.5) / 2 ** ZOOM)))) / 2 ** ZOOM, M = wide / SIZE;     // metres in a map unit
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (Y + 0.5) / 2 ** ZOOM))) * 180 / Math.PI, lon = (X + 0.5) / 2 ** ZOOM * 360 - 180;
      const flatLand = lat > 9 && lat < 38 && lon > -18 && lon < 92;       // North Africa to India: houses there have flat roofs
      const LAND = 128, use = new Uint8Array(LAND * LAND);
      const KIND = { residential: 1, suburb: 1, neighbourhood: 1, quarter: 1, commercial: 2, retail: 2, industrial: 3, garages: 3, railway: 3, military: 1, school: 5, university: 4, college: 4, kindergarten: 5, hospital: 4, stadium: 3 };
      ElagoWorld.read(bytes, "landuse", (get, g) => { const k = KIND[get("class")]; if (k) fill(rings(g), LAND, LAND / SIZE, (i) => { if (use[i] < k) use[i] = k; }); });

      const list = [], whole = [];                         // whole: outlines of buildings that are also drawn in separate parts
      ElagoWorld.read(bytes, "building", (get, g) => {
        if (get("hide_3d")) { const h = +get("render_height") || STANDIN; if (h !== STANDIN) for (const r of rings(g)) if (area(r) > 2) whole.push({ r, h }); return; }
        const h = +get("render_height") || STANDIN, base = +get("render_min_height") || 0, color = get("colour"); let now = null;
        if (h <= base) return;
        for (const raw of rings(g)) {
          const r = clean(raw), a = area(r);
          if (r.length < 6 || Math.abs(a) < 2) { if (a > 0) now = null; continue; }
          if (a < 0) { if (now) now.rings.push(r); continue; }
          list.push(now = { rings: [r], h, base, color, known: h !== STANDIN || base > 0 });
        }
      });

      /* Buildings on the edge are in both squares: the one with the middle draws them. Very big ones are cut at the edge instead */
      const B = [];
      for (const b of list) {
        const r = b.rings[0]; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < r.length; i += 2) { const x = r[i], y = r[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        let mine = true;
        for (const [axis, a, z] of [[0, x0, x1], [1, y0, y1]]) for (const low of [true, false]) {        // low: the edge at 0
          const out = low ? -a : z - SIZE, in_ = low ? z : SIZE - a;      // how far outside and how far inside
          if (out <= 0) continue;
          if (in_ <= 0) { mine = false; continue; }
          if (out >= CUT || in_ >= CUT) {
            if (in_ < CUT) { if (out >= in_) mine = false; continue; }
            if (out < CUT) { if (out > in_) mine = false; if (in_ >= out) continue; }
            b.rings = b.rings.map((q) => cut(q, axis, low ? 0 : SIZE, !low)).filter((q) => q.length >= 6); b.cut = true;
          } else if (out > in_ || (out === in_ && low)) mine = false;
        }
        if (!mine || !b.rings.length) continue;
        const R = b.rings[0]; x0 = y0 = Infinity; x1 = y1 = -Infinity;
        for (let i = 0; i < R.length; i += 2) { const x = R[i], y = R[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        b.x0 = x0; b.x1 = x1; b.y0 = y0; b.y1 = y1; b.x = (x0 + x1) / 2; b.y = (y0 + y1) / 2;
        b.size = b.rings.reduce((s, q) => s + area(q), 0) * M * M;
        if (b.size < 4) continue;
        b.seed = Math.floor(dice(Math.round(b.x / 4) + X * 1024, Math.round(b.y / 4) + Y * 1024) * 256);
        b.use = use[clamp(Math.floor(b.y / SIZE * LAND), 0, LAND - 1) * LAND + clamp(Math.floor(b.x / SIZE * LAND), 0, LAND - 1)];
        B.push(b);
      }

      // Which building stands at a spot (to find houses in a row, and walls that nobody can see)
      const NET = 128, cellSize = SIZE / NET, net = new Map();
      B.forEach((b, i) => { for (let y = Math.floor(b.y0 / cellSize); y <= b.y1 / cellSize; y++) for (let x = Math.floor(b.x0 / cellSize); x <= b.x1 / cellSize; x++) { const k = (y + 4) * 1000 + x + 4; const l = net.get(k); if (l) l.push(i); else net.set(k, [i]); } });
      const standing = (x, y, not) => {
        const l = net.get((Math.floor(y / cellSize) + 4) * 1000 + Math.floor(x / cellSize) + 4); let best = -1;
        if (l) for (const i of l) { const b = B[i]; if (i === not || b.base > 0 || x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue; if (inside(b.rings[0], x, y) && (best < 0 || b.top > B[best].top)) best = i; }
        return best;
      };

      /* Heights. Each measured cell belongs to the smallest building on it: a tower on a wide base keeps its own */
      const width = (b) => {                               // the narrow side, metres
        const r = b.rings[0]; let best = Infinity;
        for (let i = 0, n = r.length; i < n; i += 2) {
          const x = r[(i + 2) % n] - r[i], y = r[(i + 3) % n] - r[i + 1], l = Math.hypot(x, y); if (l < 3) continue;
          let lo = Infinity, hi = -Infinity; for (let k = 0; k < n; k += 2) { const d = (r[k] * y - r[k + 1] * x) / l; if (d < lo) lo = d; if (d > hi) hi = d; }
          if (hi - lo < best) best = hi - lo;
        }
        return (best === Infinity ? Math.sqrt(b.size) / M : best) * M;
      };
      const low = (b) => high ? high[clamp(Math.floor(b.y / SIZE * LOWS), 0, LOWS - 1) * LOWS + clamp(Math.floor(b.x / SIZE * LOWS), 0, LOWS - 1)] / 4 : 0;
      if (high) {
        const owner = new Int32Array(CELLS * CELLS).fill(-1), order = B.map((_, i) => i).sort((a, b) => B[b].size - B[a].size);
        for (const i of order) if (!B[i].base) fill(B[i].rings, CELLS, CELLS / SIZE, (c) => { owner[c] = i; });
        const seen = new Map();
        for (let c = 0; c < CELLS * CELLS; c++) { const i = owner[c]; if (i < 0 || B[i].known) continue; const l = seen.get(i); if (l) l.push(high[LOWS * LOWS + c]); else seen.set(i, [high[LOWS * LOWS + c]]); }
        B.forEach((b, i) => {
          if (b.known) return;
          let l = seen.get(i);
          if (b.cut) {                                     // both halves have to be equally high: only what both squares can see counts
            l = []; const near = CUT / SIZE * CELLS;
            fill(b.rings, CELLS, CELLS / SIZE, (c) => { const x = c % CELLS, y = (c - x) / CELLS; if (owner[c] === i && (x < near || y < near || x >= CELLS - near || y >= CELLS - near)) l.push(high[LOWS * LOWS + c]); });
          }
          if (!l || !l.length) l = [high[LOWS * LOWS + clamp(Math.floor(b.y / SIZE * CELLS), 0, CELLS - 1) * CELLS + clamp(Math.floor(b.x / SIZE * CELLS), 0, CELLS - 1)]];
          l.sort((p, q) => p - q);
          // Three quarters up: pixels on the edge are half ground. This fits the buildings with a known height best
          const v = l[Math.floor(l.length * (b.size < 60 ? 0.5 : 0.75))]; b.most = l[Math.floor(l.length * 0.9)];
          if (v) b.tall = Math.min(step(v), Math.max(3, width(b)) * (b.size < 90 ? 1.2 : 6));
        });
        const two = new DataView(high.buffer, high.byteOffset);
        for (let p = LOWS * LOWS + CELLS * CELLS; p + 6 <= high.length; p += 6) {      // towers whose exact height is known
          const x = two.getUint16(p, true) / 8 - CUT, y = two.getUint16(p + 2, true) / 8 - CUT, h = two.getUint16(p + 4, true) / 10;
          // The top bit: the map's own height (often only floors times 3.66 m) is further off
          const sure = h > 3276.8, H = sure ? h - 3276.8 : h;
          let best = null; for (const b of B) if ((sure || !b.known) && !b.base && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && inside(b.rings[0], x, y) && (!best || b.size < best.size)) best = b;
          if (best) { if (best.known) best.h = H; else best.tall = H; best.exact = true; }
        }
        // The map knows how high the whole building is, but not its parts: the parts that reach the top get it
        for (const w of whole) {
          const in_ = B.filter((b) => !b.exact && inside(w.r, b.x, b.y)), most = Math.max(0, ...in_.map((b) => b.most || 0));
          if (!in_.length || most < 15 || in_.some((b) => b.known && b.h > w.h * 0.6)) continue;
          for (const b of in_) if (!b.known && b.most >= most - 2) b.tall = w.h;
        }
      }

      /* What kind of building, and its roof */
      // Shops and offices on the map tell a row of shops (flat roof) from a row of houses (sloping roof)
      ElagoWorld.read(bytes, "poi", (get, g) => {
        if (HOMELY.test(get("class"))) return;
        for (const [x, y] of points(g)) for (const [a, c] of [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9]]) { const i = standing(x + a, y + c, -1); if (i >= 0) { B[i].shops = (B[i].shops || 0) + 1; break; } }
      });
      const sides = (r) => { const o = []; for (let i = 0, n = r.length; i < n; i += 2) o.push(Math.hypot(r[(i + 2) % n] - r[i], r[(i + 3) % n] - r[i + 1]) * M); return o; };
      for (const b of B) {
        const top = b.known ? b.h : b.tall || 0, r = b.rings[0];
        const plain = b.size >= 22 && !b.base && !b.cut && b.rings.length === 1 && r.length <= 24 && !flatLand && b.use !== 3, shops = b.shops || 0;
        b.parts = null; b.row = false;
        if (plain && b.size < 900) {
          if (top < 13.5 && shops < 2 && !(b.use === 2 && (b.size > 260 || top > 9)) && !(b.use === 4 && b.size > 500)) b.parts = rectangles(r);
        } else if (plain && b.size < 6000 && (b.use < 2 || b.use === 5)) {      // a whole row of houses in one outline, or a long school building
          const narrow = width(b), long = b.size / narrow;
          if (narrow > 6 && narrow < (b.use === 5 ? 16 : 27) && long > narrow * 2.2 && top < (b.use === 5 ? 17 : 11.5) && shops * 25 < long) { b.parts = rectangles(r); b.row = b.use !== 5; }
        }
        if (b.parts && !b.parts.every((p) => { const s = sides(p); return Math.min(s[0], s[1]) < 27 && Math.min(s[0], s[1]) > 2.2; })) b.parts = null;
        if (!b.parts) b.row = false;
        b.kind = b.parts ? HOUSE : b.use === 3 || (b.size > 2500 && top < 16) ? HALL : top > 130 || (b.use === 2 && top > 20) || (top > 70 && b.seed < 90) ? OFFICE : top > 12 ? FLATS : HOUSE;
        // The full height, up to the top of the roof. Measured ones are the middle of the whole roof, so a little under the top
        const usual = low(b);
        b.top = top || (b.size < 40 ? 3.2 : b.parts ? (usual ? clamp(usual * 1.55, 4.6, 9.5) : 7.4) : usual ? clamp(usual * 1.3, 4.2, 9.8) : clamp(4.5 + Math.sqrt(b.size) * 0.09, 5, 9));
      }

      /* Houses in a row share walls: same height along the row, and the top of the roof runs on from house to house */
      const leader = B.map((_, i) => i), head = (i) => { while (leader[i] !== i) i = leader[i] = leader[leader[i]]; return i; };
      const touch = (i, r, k) => {                         // who stands right behind side k
        const n = r.length, x0 = r[k], y0 = r[k + 1], x1 = r[(k + 2) % n], y1 = r[(k + 3) % n], l = Math.hypot(x1 - x0, y1 - y0) || 1, ox = (y1 - y0) / l * 1.6, oy = -(x1 - x0) / l * 1.6;
        return [0.5, 0.15, 0.85].map((t) => standing(x0 + (x1 - x0) * t + ox, y0 + (y1 - y0) * t + oy, i));
      };
      B.forEach((b, i) => {
        if (!b.parts || b.parts.length !== 1) return;
        b.next = [0, 2, 4, 6].map((k) => { const t = touch(i, b.parts[0], k); return t[0] >= 0 && B[t[0]].parts && t.filter((v) => v >= 0).length > 1 ? t[0] : -1; });
        b.next.forEach((j) => { if (j >= 0 && B[j].parts && !B[j].known && !b.known) leader[head(i)] = head(j); });
      });
      const rows = new Map();
      B.forEach((b, i) => { if (b.parts && !b.known) { const k = head(i); if (rows.has(k)) rows.get(k).push(b); else rows.set(k, [b]); } });
      const middle = (l) => l.sort((p, q) => p - q)[l.length >> 1];
      const SLOPE = 0.44;                                  // about 24 degrees
      const roofOf = (b) => {                              // which way the top of the roof runs, and how high it rises
        b.roofs = b.parts.map((p) => {
          const s = sides(p), next = b.parts.length === 1 ? b.next : [-1, -1, -1, -1]; let end;      // end: the side where the top begins (it ends at the opposite one)
          const on = next.map((j) => j >= 0), many = on.filter(Boolean).length;
          if (on[0] && on[2] && !(on[1] && on[3])) end = 0; else if (on[1] && on[3] && !(on[0] && on[2])) end = 1;
          else if (many === 1 || (many === 2 && !(on[0] && on[2]))) { const a = on.map((v, k) => (v ? s[k] : 0)); end = a.indexOf(Math.max(...a)); }
          else end = s[0] <= s[1] ? 0 : 1;
          const across = s[end], along = s[(end + 1) % 4], a = on[end], z = on[(end + 2) % 4];
          // Free ends slope too, except on long rows
          const slope = along < across * 2.6 || b.parts.length > 1 ? Math.min(0.5, across / 2 / along) : 0;
          return { p, end, rise: clamp(across / 2 * SLOPE, 0.7, 3.6), hips: [a ? 0 : slope, z ? 0 : slope], free: on.map((v) => !v) };
        });
      };
      for (const b of B) if (b.parts) roofOf(b);
      for (const l of rows.values()) {
        const top = middle(l.map((b) => b.top)), rise = middle(l.map((b) => Math.max(...b.roofs.map((q) => q.rise))));
        for (const b of l) { b.eaves = Math.max(2.7, top - rise); b.top = b.eaves + Math.max(...b.roofs.map((q) => q.rise)); b.seed2 = l[0].seed; }
      }
      for (const b of B) if (b.parts && b.known) { const rise = Math.min(Math.max(...b.roofs.map((q) => q.rise)), b.top * 0.42), full = Math.max(...b.roofs.map((q) => q.rise)); b.eaves = b.top - rise; b.roofs.forEach((q) => { q.rise *= rise / full; }); }

      /* Writing it down, part by part of the square */
      for (const b of B) { const x = clamp(Math.floor(b.x / SIZE * BLOCKS), 0, BLOCKS - 1), y = clamp(Math.floor(b.y / SIZE * BLOCKS), 0, BLOCKS - 1); b.block = ((y >> 2) * 2 + (x >> 2)) * 16 + (y & 3) * 4 + (x & 3); }      // quarter by quarter
      const order = B.map((_, i) => i).sort((p, q) => B[p].block - B[q].block);
      const walls = new Words(32), roofs = new Words(32), tops = new Words(12), faces = [];
      const blocks = new Uint32Array((BLOCKS * BLOCKS + 1) * 4), highest = new Float32Array(BLOCKS * BLOCKS), of = new Float32Array(B.length * 2);
      let at = 0;
      order.forEach((i, number) => {
        const b = B[i]; if (number > 65535) return;
        while (at <= b.block) { blocks.set([walls.n, roofs.n, faces.length, number], at * 4); at++; }
        of[number * 2] = b.x / SIZE; of[number * 2 + 1] = b.y / SIZE;
        if (b.top > highest[b.block]) highest[b.block] = b.top;
        const front = !b.parts && !b.base && b.top > 5 && b.top < 32 && b.kind !== HALL && (b.shops > 0 || b.use === 2);      // shops on the ground floor
        const tint = paint(b.color), wallTop = b.parts ? b.eaves : b.top, seed = b.parts && b.seed2 !== undefined ? b.seed2 : b.seed;
        // A raised edge round flat roofs, 0.5 to 1 m wide
        const rim = !b.parts && !b.cut && b.size > 90 ? clamp(Math.sqrt(b.size) * 0.03, 0.5, 1.1) / M : 0;
        const inner = rim ? b.rings.map((r) => inset(r, rim)) : [], raised = rim > 0 && inner.every(Boolean), sunk = raised ? clamp(b.top * 0.06, 0.5, 1.1) : 0;
        b.rings.forEach((r, k) => {
          const n = r.length, q = raised ? inner[k] : r, s = sides(r);
          // Windows: whole ones along each straight piece of wall; a round wall counts as one piece
          const bend = (a) => { const p = (a - 2 + n) % n, e = (a + 2) % n, ux = r[a] - r[p], uy = r[a + 1] - r[p + 1], vx = r[e] - r[a], vy = r[e + 1] - r[a + 1]; return (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1) > 0.86; };
          let first = 0; while (first < n && bend(first)) first += 2;
          const round = first >= n; if (round) first = 0;
          for (let c = 0; c < n;) {
            const start = c; let long = s[((first + c) % n) / 2]; c += 2;
            while (c < n && (round || bend((first + c) % n))) { long += s[((first + c) % n) / 2]; c += 2; }
            const count = Math.max(1, Math.round(long / 3.4)), bay = long / count; let run = 0;
            for (let d = start; d < c; d += 2) {
              const a = (first + d) % n, e = (a + 2) % n, l = s[a / 2], u0 = run / bay, u1 = (run + l) / bay; run += l;
              if (b.cut && ((r[a] === r[e] && (r[a] === 0 || r[a] === SIZE)) || (r[a + 1] === r[e + 1] && (r[a + 1] === 0 || r[a + 1] === SIZE)))) continue;      // the cut isn't a wall
              if (!b.base && l > 1) {                      // behind a neighbour that is as high: nobody sees it
                const t = touch(i, r, a); if (t.every((j) => j >= 0 && (B[j].parts ? B[j].eaves : B[j].top) >= wallTop - 0.05) && (!raised || l < 1)) continue;
              }
              const w = walls.add();
              w.i16(r[a] * FINE, r[a + 1] * FINE, r[e] * FINE, r[e + 1] * FINE, q[a] * FINE, q[a + 1] * FINE, q[e] * FINE, q[e + 1] * FINE);
              w.u16(b.base * UP, wallTop * UP, Math.min(1023, u0) * UP, Math.min(1023, u1) * UP, tint); w.u8(seed, b.kind | (sunk ? Math.round(sunk * 10) << 2 : 0) | (front ? 128 : 0)); w.u16(number, 0);
            }
          }
        });
        if (b.parts) for (const q of b.roofs) {
          const p = q.p, c = []; for (let k = 0; k < 4; k++) { const j = (q.end + k) % 4; c.push([p[j * 2], p[j * 2 + 1]]); }
          const free = [0, 1, 2, 3].map((k) => q.free[(q.end + k) % 4]);
          // The roof sticks out a little beyond the walls, but not into the neighbour's
          const out = c.map((o) => o.slice()), OVER = 0.45 / M;
          for (let k = 0; k < 4; k++) if (free[k]) { const a = c[k], e = c[(k + 1) % 4], l = Math.hypot(e[0] - a[0], e[1] - a[1]) || 1, x = (e[1] - a[1]) / l * OVER, y = -(e[0] - a[0]) / l * OVER; for (const o of [out[k], out[(k + 1) % 4]]) { o[0] += x; o[1] += y; } }
          const w = roofs.add();
          w.i16(...out.flat().map((v) => Math.round(v * FINE))); w.u16((b.eaves - 0.15) * UP, (b.eaves + q.rise) * UP); w.u8(Math.round(q.hips[0] * 255), Math.round(q.hips[1] * 255), seed, b.kind | (b.row ? 4 : 0)); w.u16(tint, 0, number, 0);
        } else {
          const shape = raised ? inner : b.rings, flat = shape.flat(), starts = []; let k = 0; for (const r of shape) { starts.push(k); k += r.length / 2; }
          const first = tops.n, t = triangles(flat, starts);
          for (let j = 0; j < flat.length; j += 2) { const w = tops.add(); w.i16(Math.round(flat[j] * FINE), Math.round(flat[j + 1] * FINE)); w.u16((b.top - sunk) * UP, tint); w.u8(seed, b.kind); w.u16(number); }
          for (const j of t) faces.push(first + j);
        }
      });
      while (at <= BLOCKS * BLOCKS) { blocks.set([walls.n, roofs.n, faces.length, B.length], at * 4); at++; }
      return { n: [walls.n, roofs.n, tops.n], walls: walls.done(ROW), roofs: roofs.done(ROW), tops: tops.done(1), faces: Uint32Array.from(faces), blocks, highest, of, count: B.length };
    }

    // A growing list of records
    function Words(size) { this.size = size; this.n = 0; this.p = 0; this.view = new DataView(new ArrayBuffer(size * 1024)); }
    Words.prototype = {
      add() { this.p = this.n++ * this.size; if (this.p + this.size > this.view.byteLength) { const b = new Uint8Array(this.view.byteLength * 2); b.set(new Uint8Array(this.view.buffer)); this.view = new DataView(b.buffer); } return this; },
      i16(...l) { for (const v of l) { this.view.setInt16(this.p, clamp(Math.round(v), -32768, 32767), true); this.p += 2; } },
      u16(...l) { for (const v of l) { this.view.setUint16(this.p, clamp(Math.round(v), 0, 65535), true); this.p += 2; } },
      u8(...l) { for (const v of l) this.view.setUint8(this.p++, v); },
      done(row) { const long = Math.ceil(this.n * this.size / row) * row, o = new Uint8Array(long); o.set(new Uint8Array(this.view.buffer, 0, this.n * this.size)); return o; }
    };
    // A colour somebody entered in OpenStreetMap, in 2 bytes (0: none)
    function paint(c) {
      const m = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(c || "").trim()); if (!m) return 0;
      const h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1], n = parseInt(h, 16);
      return ((n >> 19 & 31) << 11 | (n >> 10 & 63) << 5 | (n >> 3 & 31)) || 1;
    }

    if (typeof module !== "undefined" && module.exports) { module.exports = { make, triangles, rectangles, inset, clean, area }; return; }
    self.onmessage = async (e) => {
      const { key, x, y, url } = e.data;
      try {
        const [square, high] = await Promise.all([fetch(url).then((r) => { if (!r.ok) throw new Error("square " + r.status); return r.arrayBuffer(); }), measured(x, y).catch(() => null)]);
        const t = make(new Uint8Array(square), x, y, high);
        postMessage(Object.assign({ key }, t), [t.walls.buffer, t.roofs.buffer, t.tops.buffer, t.faces.buffer, t.blocks.buffer, t.highest.buffer, t.of.buffer]);
      } catch (err) { postMessage({ key, failed: true, why: String(err && err.message || err) }); }
    };
  }

  /* ---------- In the page: drawing them ---------- */
  function page() {
    const RISE = [14.6, 15.4];                             // they rise between these two zooms
    const NEAR = 0.42;                                     // nothing comes nearer to the eye than this part of the way to the middle of the picture
    const FALL = 0.5, LONGEST = 64;                        // metres of shadow for every metre of height; nothing above this height makes it longer
    const ROOFS = 5, PAINTS = 7;                           // colours of tiles and of walls
    const SAME = `#version 300 es
      precision highp float; precision highp int; precision highp usampler2D; precision highp sampler2D;
      uniform mat4 u_m;                                    // from the square (0 to 1) to the screen
      uniform vec4 u_size;                                 // a metre in the square; how far risen; how deep walls go into hilly ground; the nearest to the eye
      uniform usampler2D u_data;                           // the walls or roofs: two dots of four whole numbers each
      uniform sampler2D u_own;                             // for each building: its middle and the height of the ground there
      uniform vec3 u_sun;                                  // where the light comes from (right, down, up)
      uvec4 data(int i, int half_) { return texelFetch(u_data, ivec2((i * 2 & ${WIDE - 1}) + half_, i * 2 >> ${Math.log2(WIDE)}), 0); }
      vec2 both(uint v) { return vec2(float(int(v << 16u) >> 16), float(int(v) >> 16)); }      // two whole numbers in one, also below 0
      vec2 two(uint v) { return vec2(float(v & 65535u), float(v >> 16u)); }
      float byte_(uint v, int i) { return float(v >> uint(i * 8) & 255u); }
      // The ground under a building, and how tall it may be: a tower right in front of the eye would hide everything
      vec2 stand(int i) {
        vec3 o = texelFetch(u_own, ivec2(i & 255, i >> 8), 0).xyz; float ground = u_size.z > 0.0 ? o.z : 0.0;
        float w = u_m[0][3] * o.x + u_m[1][3] * o.y + u_m[2][3] * ground * u_size.x + u_m[3][3];
        return vec2(ground, max(0.0, (w - u_size.w) / max(-u_m[2][3] * u_size.x, 1e-6)));
      }
      vec4 place(vec2 at, float up, vec2 stands) { return u_m * vec4(at / 16384.0, (stands.x + min(up * u_size.y, stands.y)) * u_size.x, 1.0); }      // at: quarters of a map unit
      vec4 tint(float t) { return vec4(floor(t / 2048.0) / 31.0, floor(mod(t, 2048.0) / 32.0) / 63.0, mod(t, 32.0) / 31.0, t > 0.0 ? 1.0 : 0.0); }
    `;
    // A wall: its foot (from, to), the inner side of the raised edge round the roof (from, to) | bottom and top, windows along it, colour and look, building
    const WALL_V = SAME + `
      out vec2 v_at; flat out vec4 v_look; flat out vec4 v_tint; flat out float v_light; flat out int v_face;
      void main() {
        int i = gl_VertexID >> 4, face = (gl_VertexID & 15) >> 2, ring = face + ((gl_VertexID & 3) >> 1); float s = float(gl_VertexID & 1);      // wall, edge, inner side
        uvec4 a = data(i, 0), b = data(i, 1);
        vec2 p0 = both(a.x), p1 = both(a.y), d = p1 - p0, n = normalize(vec2(d.y, -d.x) + 1e-6), z = two(b.x) / 64.0, bays = two(b.y) / 64.0, stands = stand(int(b.w & 65535u));
        float look = byte_(b.z, 3), shop = step(127.5, look); look -= 128.0 * shop; float kind = mod(look, 4.0), sunk = floor(look / 4.0) * 0.1;
        vec2 at = ring < 2 ? mix(p0, p1, s) : mix(both(a.z), both(a.w), s);
        float up = ring == 0 ? z.x : ring == 3 ? z.y - sunk : z.y;
        v_face = face; v_light = face == 0 ? dot(n, u_sun.xy) : face == 2 ? -dot(n, u_sun.xy) : 1.0;
        v_at = vec2(mix(bays.x, bays.y, s), min(up, max(stands.y, z.x)));
        v_look = vec4(z, byte_(b.z, 2) / 255.0, kind + 4.0 * shop);
        v_tint = tint(float(b.z & 65535u));
        gl_Position = place(at, ring == 0 && z.x == 0.0 ? -u_size.z : up, stands);
      }`;
    const PAINT = `#version 300 es
      precision highp float;
      uniform vec3 u_tone[4];                              // walls: low, higher, tall, tower
      uniform vec3 u_bright, u_shade, u_glass, u_sky, u_lamp, u_flat;
      uniform vec3 u_paint[${PAINTS}];
      uniform vec3 u_tiles[${ROOFS}];
      uniform float u_night;
      out vec4 color;
      vec3 wallTone(float tall, float seed, float kind, vec4 tint) {
        vec3 c = tall < 15.0 ? mix(u_tone[0], u_tone[1], tall / 15.0) : tall < 60.0 ? mix(u_tone[1], u_tone[2], (tall - 15.0) / 45.0) : mix(u_tone[2], u_tone[3], min((tall - 60.0) / 120.0, 1.0));
        c = mix(c, u_paint[int(mod(floor(seed * 255.0), ${PAINTS}.0))], kind == 2.0 ? 0.22 : mix(0.72, 0.5, smoothstep(40.0, 120.0, tall)));       // painted walls; offices are mostly glass
        c *= 0.96 + 0.07 * fract(seed * 3.7);
        return mix(c, tint.rgb * mix(1.0, 0.42, u_night), tint.a * 0.45);
      }
      vec3 lit(vec3 c, float light) { return c * mix(u_shade, u_bright, clamp(light, 0.0, 1.0)); }
    `;
    const WALL_F = PAINT + `
      in vec2 v_at; flat in vec4 v_look; flat in vec4 v_tint; flat in float v_light; flat in int v_face;
      float box(vec2 f, vec2 lo, vec2 hi, vec2 px) { vec2 a = smoothstep(lo - px, lo + px, f) * (1.0 - smoothstep(hi - px, hi + px, f)); return a.x * a.y; }
      void main() {
        float foot = v_look.x, top = v_look.y, seed = v_look.z, shop = step(3.5, v_look.w), kind = v_look.w - 4.0 * shop, tall = top - foot, up = v_at.y - foot, style = fract(seed * 5.37);
        vec3 wall = wallTone(top, seed, kind, v_tint);
        if (v_face == 1) { color = vec4(lit(wall, 0.98), 1.0); return; }
        float sun = 0.5 + 0.5 * v_light;
        if (v_face == 2) { color = vec4(lit(wall, sun * 0.75) * 0.92, 1.0); return; }
        #ifdef PLAIN
          color = vec4(min(lit(wall, sun) * mix(0.80, 1.0, smoothstep(0.0, min(7.0, tall * 0.8), up)), 1.0), 1.0); return;
        #endif
        // Whole floors and whole windows. What a window looks like depends on the kind of building
        float floors = max(1.0, floor(tall / (kind > 1.5 ? 3.9 : 3.2) + 0.25));
        vec2 at = vec2(v_at.x, up / tall * floors), px = max(fwidth(at), vec2(0.0001)), f = fract(at), cell = floor(at);
        vec2 lo = vec2(0.24, 0.32), hi = vec2(0.76, 0.80); float deep = 1.0;
        if (kind > 0.5) {                                  // flats: windows one by one, a band all along, or tall narrow ones
          if (style < 0.45) { lo = vec2(0.17, 0.28); hi = vec2(0.83, 0.80); }
          else if (style < 0.72) { lo = vec2(-1.0, 0.38); hi = vec2(2.0, 0.82); }
          else { lo = vec2(0.28, 0.14); hi = vec2(0.72, 0.88); }
        }
        if (kind > 1.5) { deep = 0.5; if (style < 0.5) { lo = vec2(0.05, 0.16); hi = vec2(0.95, 0.94); } else if (style < 0.75) { lo = vec2(-1.0, 0.30); hi = vec2(2.0, 0.90); } else { lo = vec2(0.14, -1.0); hi = vec2(0.86, 2.0); } }
        if (kind > 2.5) { lo = vec2(0.10, 0.62); hi = vec2(0.90, 0.86); }
        float front = shop * step(at.y, 1.0);              // the ground floor of shops: wide and open
        if (front > 0.5) { lo = vec2(0.06, -1.0); hi = vec2(0.94, 0.74); }
        vec2 seen = 1.0 - smoothstep(vec2(0.22), vec2(0.55), px); float clear = seen.x * seen.y;
        vec2 part = smoothstep(lo - px, lo + px, f) * (1.0 - smoothstep(hi - px, hi + px, f));
        vec2 w = mix(min(hi, 1.0) - max(lo, 0.0), part, seen);
        float glass = w.x * w.y * smoothstep(2.3, 3.0, tall);
        float dice = fract(sin(dot(cell + floor(top * 7.0) + seed * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
        // Windows lie a little deeper than the wall: the frame throws a shadow at the top and on the side away from the sun
        float under = smoothstep(hi.y - 0.16, hi.y - 0.02, f.y) * clear * deep;
        float shine = clamp(up / max(tall, 24.0), 0.0, 1.0);
        vec3 day = mix(u_glass, u_sky, (kind > 1.5 ? 0.25 + 0.65 * shine : 0.15 + 0.4 * shine) + 0.18 * (dice - 0.5) * clear) * mix(0.84, 1.0, sun);
        day *= (1.0 - 0.30 * under) * mix(1.0, 0.72, front);
        // At night: one window in six, some warmer, some fainter; shops are brighter
        float on = mix(mix(0.15, 0.6, front), step(mix(0.83, 0.35, front), dice), clear), much = mix(0.45, 0.85, fract(dice * 17.0)) * (front > 0.5 ? 0.9 : 1.0);
        vec3 dark = mix(u_glass, mix(u_lamp, vec3(0.78, 0.82, 0.86), step(0.93, fract(dice * 31.0)) * clear), on * much);
        vec3 c = lit(wall, sun);
        // Flats: a balcony or a line at every floor
        if (kind > 0.5 && kind < 1.5 && style < 0.72) { float slab = (1.0 - smoothstep(0.10 - px.y, 0.10 + px.y, f.y)) * seen.y, below = smoothstep(0.84, 0.99, f.y) * seen.y; c *= 1.0 + 0.07 * slab - 0.12 * below; }
        c = mix(c, mix(day, dark, u_night), glass * mix(0.86, 0.92, u_night));
        c *= mix(0.76, 1.0, smoothstep(0.0, min(7.0, tall * 0.8), up));                // darker near the ground
        float rim = max(fwidth(up), 0.0001);
        c *= 1.0 + 0.08 * smoothstep(tall - 0.8 - rim, tall - 0.8 + rim, up);
        color = vec4(min(c, 1.0), 1.0);
      }`;
    // A sloping roof: four corners, the top runs from side 0-1 to side 2-3 | edge and top, where the top begins and ends (0: at the wall), a number, the kind; colour; building
    const ROOF_V = SAME + `
      out vec2 v_up; flat out vec4 v_look; flat out vec4 v_tint; flat out vec3 v_n;       // v_up: metres up the slope, and houses along it
      void main() {
        int i = gl_VertexID >> 4, face = (gl_VertexID & 15) >> 2, k = gl_VertexID & 3;
        uvec4 a = data(i, 0), b = data(i, 1);
        vec2 c0 = both(a.x), c1 = both(a.y), c2 = both(a.z), c3 = both(a.w), z = two(b.x) / 64.0, hips = vec2(byte_(b.y, 0), byte_(b.y, 1)) / 255.0, stands = stand(int(b.w & 65535u));
        vec2 mA = (c0 + c1) * 0.5, mB = (c2 + c3) * 0.5, rA = mix(mA, mB, hips.x), rB = mix(mB, mA, hips.y);
        vec2 e0 = face == 0 ? c0 : face == 1 ? c1 : face == 2 ? c2 : c3, e1 = face == 0 ? c1 : face == 1 ? c2 : face == 2 ? c3 : c0;
        vec2 t0 = face < 2 ? rA : rB, t1 = face == 0 || face == 3 ? rA : rB;
        float unit = 1.0 / (16384.0 * u_size.x), rise = z.y - z.x, kind = byte_(b.y, 3);      // unit: metres in a quarter unit
        vec2 along = (e1 - e0) * unit, mid = ((t0 + t1) * 0.5 - (e0 + e1) * 0.5) * unit, out_ = normalize(vec2(along.y, -along.x) + 1e-6);
        float back = max(0.0, -dot(mid, out_));
        v_n = back < 0.3 ? vec3(out_, 0.0) : normalize(vec3(out_ * rise, back));          // straight up: a gable, part of the wall
        float from = face == 1 ? (k == 0 ? 0.0 : k == 1 ? 1.0 : k == 2 ? hips.x : 1.0 - hips.y) : face == 3 ? (k == 0 ? 1.0 : k == 1 ? 0.0 : k == 2 ? 1.0 - hips.y : hips.x) : face == 0 ? 0.001 : 0.999;
        v_up = vec2(k < 2 ? 0.0 : length(vec2(back, rise)), kind < 3.5 ? 0.0 : from * max(1.0, floor(length(mB - mA) * unit / 6.7 + 0.5)));
        v_look = vec4(z.y, byte_(b.y, 2) / 255.0, kind, back < 0.3 ? 1.0 : 0.0);
        v_tint = tint(float(b.z & 65535u));
        gl_Position = place(k == 0 ? e0 : k == 1 ? e1 : k == 2 ? t0 : t1, k < 2 ? z.x : z.y, stands);
      }`;
    const ROOF_F = PAINT + `
      in vec2 v_up; flat in vec4 v_look; flat in vec4 v_tint; flat in vec3 v_n; uniform vec3 u_sun;
      void main() {
        float seed = v_look.y;
        if (v_look.w > 0.5) { color = vec4(min(lit(wallTone(v_look.x, seed, 0.0, v_tint), 0.5 + 0.5 * dot(v_n.xy, u_sun.xy)), 1.0), 1.0); return; }
        vec3 c = u_tiles[int(mod(floor(seed * 255.0), ${ROOFS}.0))] * (0.94 + 0.10 * fract(seed * 5.3));
        float light = smoothstep(0.52, 1.0, dot(v_n, normalize(vec3(u_sun.xy * 0.62, 0.78))));
        if (v_look.z > 3.5) {                              // houses in one long row: a wall between them, and not all roofs equally old
          float w = fwidth(v_up.y), one = floor(v_up.y), old = fract(sin(one * 12.9898 + seed * 311.7) * 43758.5453), edge = abs(fract(v_up.y + 0.5) - 0.5), seen = 1.0 - smoothstep(0.15, 0.5, w);
          c = mix(c, old > 0.8 ? u_tiles[int(mod(one + floor(seed * 99.0), ${ROOFS}.0))] : c, 0.75 * seen) * mix(1.0, 0.93 + 0.13 * fract(old * 7.0), seen);
          c *= 1.0 - 0.16 * seen * (1.0 - smoothstep(0.02, 0.02 + max(w, 0.02), edge));
        }
        float row = v_up.x / 0.9, px = fwidth(row);        // rows of tiles, only from close by
        c *= 1.0 - 0.10 * (1.0 - smoothstep(0.0, 0.28, fract(row))) * (1.0 - smoothstep(0.12, 0.4, px));
        color = vec4(min(lit(c, 0.25 + 0.75 * light), 1.0), 1.0);
      }`;
    const TOP_V = SAME + `
      layout(location = 0) in vec2 a_at; layout(location = 1) in vec2 a_zt; layout(location = 2) in vec2 a_look; layout(location = 3) in float a_own;
      flat out vec4 v_look; flat out vec4 v_tint;
      void main() {
        v_look = vec4(a_zt.x / 64.0, a_look.x / 255.0, a_look.y, 0.0); v_tint = tint(a_zt.y);
        gl_Position = place(a_at, a_zt.x / 64.0, stand(int(a_own)));
      }`;
    const TOP_F = PAINT + `
      flat in vec4 v_look; flat in vec4 v_tint;
      void main() {
        vec3 c = mix(wallTone(v_look.x, v_look.y, 0.0, v_tint), u_flat, 0.45) * (0.96 + 0.07 * fract(v_look.y * 11.3));
        color = vec4(min(lit(c, 0.86), 1.0), 1.0);
      }`;
    /* The shadows are first drawn in a small picture of their own, so they're soft and never get darker where two of them meet.
       Every wall on the far side of the light lays a strip on the ground, as long as the building is high */
    const FALL_V = SAME + `
      uniform vec3 u_fall;                                 // which way it falls (2), the longest
      void main() {
        int i = gl_VertexID >> 4, k = gl_VertexID & 15;
        uvec4 a = data(i, 0), b = data(i, 1); vec2 z = two(b.x) / 64.0, stands = stand(int(b.w & 65535u));
        float up = clamp(min((k < 2 ? z.x : z.y) * u_size.y, stands.y), 0.0, u_fall.z);
        gl_Position = u_m * vec4(both((k & 1) == 0 ? a.x : a.y) / 16384.0 + u_fall.xy * up * u_size.x, stands.x * u_size.x, 1.0);
      }`;
    const FALL_F = `#version 300 es
      precision mediump float; out vec4 color; void main() { color = vec4(1.0); }`;
    const DARK_V = `#version 300 es
      out vec2 v_at;
      void main() { v_at = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0); gl_Position = vec4(v_at * 2.0 - 1.0, 0.0, 1.0); }`;
    const DARK_F = `#version 300 es
      precision mediump float;
      uniform sampler2D u_picture; uniform vec2 u_dot; uniform vec4 u_dark; in highp vec2 v_at; out vec4 color;
      void main() {
        float a = 0.28 * texture(u_picture, v_at).r;
        a += 0.18 * (texture(u_picture, v_at + u_dot * vec2(1.3, 0.4)).r + texture(u_picture, v_at + u_dot * vec2(-0.4, 1.3)).r + texture(u_picture, v_at + u_dot * vec2(-1.3, -0.4)).r + texture(u_picture, v_at + u_dot * vec2(0.4, -1.3)).r);
        a *= u_dark.a; color = vec4(u_dark.rgb * a, a);
      }`;

    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
    const step = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

    /* o.show(): may they be seen now? o.shadows(): with shadows? o.look(): the map's colours and { dark }; o.still(): no movement wanted;
       o.fewer: lighter phones (walls without windows, no shadows of our own); o.failed(): something went wrong, the map's own blocks are needed */
    function layer(o) {
      const KEEP = o.fewer ? 14 : 26;                      // squares kept ready
      let map, gl, G = null, worker = null, broken = false, up = 0, last = 0, frame = 0, timer = 0, asked = 0, colorKey = "", paint = null, old = null, turned = 0, finer = 0, bare = 0, now_ = null, won = false, misses = 0;
      const squares = new Map(), shaded = () => !o.fewer && o.shadows();
      const landed = (e) => { if (e.sourceId === "dem3d" && e.tile) finer++; };
      const later = () => { timer = timer || setTimeout(() => { timer = 0; map.triggerRepaint(); }, 400); };

      function start() {
        const build = (v, f) => {
          const p = gl.createProgram();
          for (const [type, code] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(type); gl.shaderSource(s, o.fewer ? code.trim().replace("\n", "\n#define PLAIN\n") : code.trim()); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }
          gl.linkProgram(p);
          return { p, u: {} };
        };
        G = { all: { wall: build(WALL_V, WALL_F), roof: build(ROOF_V, ROOF_F), top: build(TOP_V, TOP_F), fall: build(FALL_V, FALL_F), dark: build(DARK_V, DARK_F) }, busy: gl.getExtension("KHR_parallel_shader_compile"), ready: false };
      }
      function prepared() {
        if (G.ready) return true;
        const all = Object.values(G.all);
        if (G.busy && !all.every((g) => gl.getProgramParameter(g.p, G.busy.COMPLETION_STATUS_KHR))) { map.triggerRepaint(); return false; }
        for (const g of all) {
          if (!gl.getProgramParameter(g.p, gl.LINK_STATUS)) throw new Error("building program: " + gl.getProgramInfoLog(g.p));
          for (let i = gl.getProgramParameter(g.p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const n = gl.getActiveUniform(g.p, i).name; g.u[n.replace("[0]", "")] = gl.getUniformLocation(g.p, n); }
        }
        // Values that are the same all over a face: Windows takes them from a face's first corner. Asking for the last one costs it a lot of time
        G.first = gl.getExtension("WEBGL_provoking_vertex"); G.many = gl.getExtension("WEBGL_multi_draw");
        for (const g of all) { gl.useProgram(g.p); if (g.u.u_data) gl.uniform1i(g.u.u_data, 0); if (g.u.u_own) gl.uniform1i(g.u.u_own, 1); }
        G.sets = {}; G.noneV = gl.createVertexArray();
        return G.ready = true;
      }
      // The corners of walls, raised edges and roofs always come in the same order: one list for each kind, long enough for the fullest square
      function lists(walls, roofs) {
        for (const [kind, many, faces] of [["wall", walls, [0]], ["edge", walls, [1, 2]], ["roof", roofs, [0, 1, 2, 3]]]) {
          const old = G.sets[kind]; if (old && old.room >= many) continue;
          const room = Math.max(4096, 2 ** Math.ceil(Math.log2(many))), d = new Uint32Array(room * faces.length * 6); let k = 0;
          for (let i = 0; i < room; i++) for (const f of faces) for (const c of [0, 1, 2, 2, 1, 3]) d[k++] = i * 16 + f * 4 + c;
          const s = G.sets[kind] = old || { v: gl.createVertexArray(), b: gl.createBuffer(), each: faces.length * 6 }; s.room = room;
          gl.bindVertexArray(s.v); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d, gl.STATIC_DRAW); gl.bindVertexArray(null);
        }
      }
      function stop(e) {
        if (broken) return;
        broken = true; console.warn("Buildings:", e && e.message || e); if (worker) worker.terminate(); worker = null;
        if (o.failed) setTimeout(o.failed, 0);
      }

      function ask(list) {                                 // one square at a time, the nearest first
        if (asked || !list.length) return;
        const src = map.getSource("omt"), url = src && src.tiles && src.tiles[0];
        if (!url) return;
        if (!worker) {
          worker = new Worker("blocks.js");
          worker.onerror = stop;
          worker.onmessage = (e) => {
            const q = squares.get(e.data.key); asked = 0;
            if (e.data.failed) { if (q) { q.state = "failed"; q.again = performance.now() + 20000; } if (!won && navigator.onLine !== false && ++misses > 6) return stop("no squares here: " + e.data.why); }
            else { won = true; if (q) { q.state = "ready"; q.data = e.data; } }
            map.triggerRepaint();
          };
        }
        const q = list[0];
        q.state = "asked"; asked = 1;
        worker.postMessage({ key: q.key, x: q.x, y: q.y, url: url.replace("{z}", ZOOM).replace("{x}", q.x).replace("{y}", q.y) });
      }
      // Over to the graphics chip; what it has now needn't stay here
      function upload(q) {
        const d = q.data, whole = [gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL];
        whole.forEach((w) => gl.pixelStorei(w, false)); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.activeTexture(gl.TEXTURE0);
        const picture = (wide, kind, form, type, list) => {
          if (!list.length) return null;
          const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
          for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
          gl.texImage2D(gl.TEXTURE_2D, 0, kind, wide, list.length / 4 / wide, 0, form, type, list); return t;
        };
        q.own = new Float32Array(Math.ceil(d.count / 256) * 1024); for (let i = 0; i < d.count; i++) { q.own[i * 4] = d.of[i * 2]; q.own[i * 4 + 1] = d.of[i * 2 + 1]; }
        const b = q.on = { wall: picture(WIDE, gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(d.walls.buffer)), roof: picture(WIDE, gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(d.roofs.buffer)), own: picture(256, gl.RGBA32F, gl.RGBA, gl.FLOAT, q.own) };
        b.topV = gl.createVertexArray(); gl.bindVertexArray(b.topV); b.top = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b.top); gl.bufferData(gl.ARRAY_BUFFER, d.tops, gl.STATIC_DRAW);
        [[0, 2, gl.SHORT, 0], [1, 2, gl.UNSIGNED_SHORT, 4], [2, 2, gl.UNSIGNED_BYTE, 8], [3, 1, gl.UNSIGNED_SHORT, 10]].forEach(([i, many, type, off]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, many, type, false, 12, off); });
        b.face = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.face); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.faces, gl.STATIC_DRAW); gl.bindVertexArray(null);
        lists(d.n[0], d.n[1]); q.high = null; d.walls = d.roofs = d.tops = d.faces = null;
      }
      function drop(q) {
        const b = q.on; if (!b) return;
        for (const k of ["wall", "roof", "own"]) if (b[k]) gl.deleteTexture(b[k]);
        gl.deleteVertexArray(b.topV); gl.deleteBuffer(b.top); gl.deleteBuffer(b.face); q.on = null;
      }

      /* With the 3D landscape on, every building stands on the real ground. Part by part, a little in every picture;
         again when the landscape has become finer. Gives the lowest and highest ground of the part, or nothing yet */
      function level(q, b, land) {
        const d = q.data, h = q.high = q.high || { from: new Float32Array(64), to: new Float32Array(64), of: new Array(64) };
        if ((h.of[b] ? h.of[b] !== land.stamp && !land.first : true) && performance.now() < land.until) {
          const a = d.blocks[b * 4 + 3], e = d.blocks[b * 4 + 7], N = 2 ** ZOOM; let lo = Infinity, hi = -Infinity;
          for (let n = a; n < e; n++) {
            const lng = (q.x + d.of[n * 2]) / N * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (q.y + d.of[n * 2 + 1]) / N))) * 180 / Math.PI, v = land.at(lng, lat) || 0;
            if (v < lo) lo = v; if (v > hi) hi = v; q.own[n * 4 + 2] = v;
          }
          const r0 = a >> 8, r1 = e - 1 >> 8;
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, q.on.own); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, r0, 256, r1 - r0 + 1, gl.RGBA, gl.FLOAT, q.own.subarray(r0 * 1024, (r1 + 1) * 1024));
          h.from[b] = lo; h.to[b] = hi; h.of[b] = land.stamp;
        }
        if (h.of[b] !== land.stamp) map.triggerRepaint();
        if (!h.of[b]) bare++;
        return h.of[b] ? [h.from[b], h.to[b]] : null;
      }
      function forget() {
        if (squares.size <= KEEP) return;
        for (const q of [...squares.values()].sort((a, b) => a.seen - b.seen).slice(0, squares.size - KEEP)) {
          if (q.state === "asked" || q.seen === frame) continue;
          drop(q); squares.delete(q.key);
        }
      }
      // A box of the square: is any of it on the screen, and how near is its nearest corner?
      function seen(m, low, high, x0, y0, x1, y1) {
        let l = 0, r = 0, t = 0, b = 0, near = Infinity;
        for (let i = 0; i < 8; i++) {
          const x = i & 1 ? x1 : x0, y = i & 2 ? y1 : y0, z = i & 4 ? high : low;
          const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13], W = m[3] * x + m[7] * y + m[11] * z + m[15];
          if (X < -W) l++; if (X > W) r++; if (Y < -W) b++; if (Y > W) t++;
          if (W < near) near = W;
        }
        return l === 8 || r === 8 || t === 8 || b === 8 ? 0 : Math.max(near, 1e-6);
      }

      // What is there to draw in this picture?
      function look(main) {
        const now = performance.now(), show = o.show(), ground = map.isSourceLoaded("omt"), gone = last ? Math.min(100, now - last) : 0;
        up = o.still() ? (show ? 1 : 0) : Math.max(0, Math.min(1, up + (show ? gone : -gone) / 450));
        last = show || up ? now : 0;
        if (show ? up < 1 : up > 0) map.triggerRepaint();
        if (!G && (show || ground)) start();
        const risen = step(RISE[0], RISE[1], map.getZoom());
        if (!risen || (!show && !up) || !prepared()) return null;
        frame++;
        const hills = map.terrain && map.terrain.getElevationForLngLatZoom ? map.terrain : null, land = hills &&
          { at: (lng, lat) => hills.getElevationForLngLatZoom(new maplibregl.LngLat(lng, lat), map.transform.tileZoom), until: now + 4, first: bare > 0, stamp: 1 + finer + "/" + map.transform.tileZoom };
        bare = 0;
        const turn = map.getBearing() * Math.PI / 180, sin = Math.sin(turn), cos = Math.cos(turn), W = gl.drawingBufferWidth;
        const n = 2 ** ZOOM, c = map.getCenter(), s = Math.sin(c.lat * Math.PI / 180), cx = Math.floor((c.lng + 180) / 360 * n), cy = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
        const todo = [], parts = [];
        for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) {
          const m = new Float64Array(16);                  // the whole world's 0 to 1 → this square's 0 to 1
          for (let i = 0; i < 4; i++) { m[i] = main[i] / n; m[4 + i] = main[4 + i] / n; m[8 + i] = main[8 + i] / n; m[12 + i] = main[i] * x / n + main[4 + i] * y / n + main[12 + i]; }
          const metre = n / (40075016.686 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))))), dots = metre * Math.abs(m[0] * cos + m[4] * sin) * W / 2;
          const near = seen(m, land ? -200 * metre : 0, (land ? 6000 : 700) * metre, -0.016, -0.016, 1.016, 1.016);
          if (!near || dots / near < 0.10) continue;
          const key = ((x % n) + n) % n + "-" + y; let q = squares.get(key);
          if (!q) squares.set(key, q = { key, x: ((x % n) + n) % n, y, state: "new", data: null, on: null, high: null, born: 0, since: 0, seen: -1 });
          if (q.seen !== frame - 1) { q.born = 0; q.since = now; }
          q.seen = frame;
          const wait = !ground && now - q.since < 2500;    // the roads and land first
          if (!wait && (q.state === "new" || (q.state === "failed" && now > q.again))) { q.far = Math.hypot(x - cx, y - cy); todo.push(q); }
          if (wait && !q.born) { later(); continue; }
          if (q.state !== "ready" || !q.data.count) continue;
          if (!q.on) upload(q);
          if (!q.born) q.born = now === q.since ? now - 450 : now;
          const grown = o.still() ? 1 : Math.min(1, (now - q.born) / 450);
          if (grown < 1) map.triggerRepaint();
          // Parts that can be seen, next to each other in one go (a few hidden walls in between don't matter)
          const runs = [], d = q.data, B = d.blocks; let run = null, close = Infinity;
          for (let b = 0; b < BLOCKS * BLOCKS; b++) {
            let at = 0;
            if (B[b * 4 + 7] > B[b * 4 + 3]) {
              const bx = (b >> 4 & 1) * 4 + (b & 3), by = (b >> 5) * 4 + (b >> 2 & 3), E = 0.03, piece = (lo, hi) => seen(m, lo * metre, hi * metre, bx / BLOCKS - E, by / BLOCKS - E, (bx + 1) / BLOCKS + E, (by + 1) / BLOCKS + E);
              at = land ? piece(-200, 6000) : piece(0, d.highest[b] + 4);
              if (at && land) { const g = level(q, b, land); at = g && piece(g[0] - 12, g[1] + d.highest[b] + 4); }
            }
            if (!at) continue;
            if (!run || run.alone || dots / at > 0.8 || B[b * 4] - B[run.b * 4] > 900) runs.push(run = { a: b, near: at, alone: !!land || dots / at > 0.8 });
            run.b = b + 1; run.near = Math.min(run.near, at); close = Math.min(close, at);
          }
          runs.sort((a, b) => a.near - b.near);
          if (runs.length) parts.push({ q, m: new Float32Array(m), runs, dots, close, size: [metre, risen * (1 - (1 - Math.min(up, grown)) ** 3), land ? 12 : 0, NEAR * map.transform.cameraToCenterDistance] });
        }
        todo.sort((a, b) => a.far - b.far); parts.sort((a, b) => a.close - b.close);      // the nearest first: what stands behind it needn't be painted
        if (show) ask(todo);
        forget();
        layer.count = parts.reduce((a, p) => a + p.q.data.count, 0);
        // The light comes from the upper left, whichever way the map is turned (the trees have the same one)
        const fall = [0.82 * cos - 0.57 * sin, 0.82 * sin + 0.57 * cos];
        return { parts, fall, sun: [-fall[0], -fall[1], 1] };
      }

      /* One kind for all squares. which: the number of its column in the table of parts; least: only parts where a metre is this many dots */
      const long = new Int32Array(64), first = new Int32Array(64);      // of each piece of a square: how many corners, and where they begin
      function run(g, v, kind, set, which, least) {
        gl.useProgram(g.p); if (g.u.u_sun) gl.uniform3fv(g.u.u_sun, v.sun);
        if (set) gl.bindVertexArray(set.v);
        for (const p of v.parts) {
          const on = p.q.on, b = p.q.data.blocks, each = set ? set.each : 1; let many = 0;
          for (const r of p.runs) { const a = b[r.a * 4 + which], n = b[r.b * 4 + which] - a; if (n && p.dots / r.near >= least) { long[many] = n * each; first[many++] = a * each * 4; } }
          if (!many) continue;
          gl.uniformMatrix4fv(g.u.u_m, false, p.m); gl.uniform4fv(g.u.u_size, p.size); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, on.own);
          if (set) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, on[kind]); } else gl.bindVertexArray(on.topV);
          if (G.many && many > 1) G.many.multiDrawElementsWEBGL(gl.TRIANGLES, long, 0, gl.UNSIGNED_INT, first, 0, many);
          else for (let i = 0; i < many; i++) gl.drawElements(gl.TRIANGLES, long[i], gl.UNSIGNED_INT, first[i]);
        }
      }
      function colour(g) {
        gl.useProgram(g.p);
        const now = performance.now(), look = o.look(), key = JSON.stringify(look);
        if (key !== colorKey) { old = paint; paint = colors(look); colorKey = key; turned = now; }
        const k = old && !o.still() ? Math.min(1, (now - turned) / 300) : 1;
        if (k < 1) map.triggerRepaint(); else { old = null; if (g.painted === key) return; }
        g.painted = k < 1 ? "" : key;
        for (const c in paint) if (g.u["u_" + c]) { const v = k < 1 ? mix(old[c], paint[c], k) : paint[c]; if (c === "night") gl.uniform1f(g.u.u_night, v[0]); else if (c === "dark") gl.uniform4fv(g.u.u_dark, v); else gl.uniform3fv(g.u["u_" + c], v); }
      }
      // All colours come from the map's own, so every look keeps its character
      function colors(l) {
        const tone = [l.bLow, l.bMid, l.bTall, l.bTower].map(rgb);
        const paints = ["#F6F3EC", "#F0E3CB", "#E3D0B4", "#DDE0E2", "#EBCFBC", "#F4EFE2", "#CFD9E1"];
        const tiles = l.dark ? ["#4A4249", "#413D47", "#3B4551", "#463F42", "#39414B"] : ["#DDA184", "#CF8F74", "#B9A79C", "#D8AF93", "#A7AEB5"];
        return {
          night: [l.dark ? 1 : 0], tone: tone.flatMap((c) => mix(c, l.dark ? c : [1, 1, 1], 0.35)),
          paint: paints.flatMap((c) => l.dark ? mix(tone[1], mix(rgb(c), tone[0], 0.55), 0.35) : mix(rgb(c), tone[0], 0.25)), flat: l.dark ? mix(tone[2], rgb("#3A4A5C"), 0.5) : mix(tone[1], rgb("#E9EAE8"), 0.5),
          bright: l.dark ? [1.28, 1.30, 1.36] : [1.03, 1.015, 0.985], shade: l.dark ? [0.70, 0.73, 0.80] : [0.70, 0.755, 0.83],
          glass: l.dark ? rgb("#1B2A3A") : rgb("#6F879D"), sky: l.dark ? rgb("#2A3E54") : rgb("#BBD3E8"), lamp: rgb("#F2C178"),
          tiles: tiles.flatMap((c) => mix(rgb(c), tone[0], l.dark ? 0.25 : 0.22)), dark: l.dark ? [0, 0.01, 0.03, 0.42] : [0.10, 0.16, 0.20, 0.27]
        };
      }


      // The shadows, in a picture of their own half as fine as the screen
      function shadows(v) {
        const W = Math.ceil(gl.drawingBufferWidth / 2), H = Math.ceil(gl.drawingBufferHeight / 2);
        if (!G.picture || G.pw !== W || G.ph !== H) {
          if (G.picture) { gl.deleteTexture(G.picture); gl.deleteFramebuffer(G.frame); }
          G.picture = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.picture);
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, W, H);
          for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
          G.frame = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, G.frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, G.picture, 0);
          G.pw = W; G.ph = H;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, G.frame); gl.viewport(0, 0, W, H);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST); gl.colorMask(true, true, true, true);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);      // only the walls in the shade
        const g = G.all.fall; gl.useProgram(g.p); gl.uniform3f(g.u.u_fall, v.fall[0] * FALL, v.fall[1] * FALL, LONGEST);
        run(g, v, "wall", G.sets.wall, 0, 0.4 * map.getPixelRatio());
        gl.disable(gl.CULL_FACE); gl.bindVertexArray(null);
      }
      function draw(v) {
        const all = G.all;
        if (shaded()) {
          gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          colour(all.dark); gl.bindVertexArray(G.noneV);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.picture); gl.uniform1i(all.dark.u.u_picture, 0); gl.uniform2f(all.dark.u.u_dot, 1 / G.pw, 1 / G.ph);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CW);
        if (G.first) G.first.provokingVertexWEBGL(G.first.FIRST_VERTEX_CONVENTION_WEBGL);
        colour(all.wall); run(all.wall, v, "wall", G.sets.wall, 0, 0); run(all.wall, v, "wall", G.sets.edge, 0, 1.1);
        colour(all.roof); run(all.roof, v, "roof", G.sets.roof, 1, 0);
        colour(all.top); run(all.top, v, "top", null, 2, 0);
        if (G.first) G.first.provokingVertexWEBGL(G.first.LAST_VERTEX_CONVENTION_WEBGL);
        gl.bindVertexArray(null); gl.frontFace(gl.CCW); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND);
      }

      const layer = {
        id: "blocks", type: "custom", renderingMode: "3d", count: 0, squares, shadows: !o.fewer,
        get broken() { return broken; },
        onAdd(m, g) {
          map = m; gl = g;
          if (typeof WebGL2RenderingContext === "undefined" || !(gl instanceof WebGL2RenderingContext) || !window.Worker || gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) < 2) stop("not possible here");
          map.on("data", landed);
        },
        prerender(g, args) {
          now_ = null; if (broken) return;
          try { now_ = look(args.defaultProjectionData.mainMatrix); if (now_ && now_.parts.length && shaded()) shadows(now_); } catch (e) { stop(e); }
        },
        render() { if (broken || !now_ || !now_.parts.length) return; try { draw(now_); } catch (e) { stop(e); } },
        onRemove() {
          map.off("data", landed);
          if (worker) worker.terminate();
          if (G && !gl.isContextLost()) {
            squares.forEach(drop);
            if (G.ready) { for (const s of Object.values(G.sets)) { gl.deleteVertexArray(s.v); gl.deleteBuffer(s.b); } gl.deleteVertexArray(G.noneV); }
            if (G.picture) { gl.deleteTexture(G.picture); gl.deleteFramebuffer(G.frame); }
            Object.values(G.all).forEach((g) => gl.deleteProgram(g.p));
          }
          squares.clear(); worker = G = null; asked = 0;
        }
      };
      return layer;
    }
    window.ElagoBlocks = { layer };
  }
})();
