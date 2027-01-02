/* ElaGo! simple 3D trees. They rise out of the ground together with the 3D buildings.
   Trees stand only where OpenStreetMap has them: in forests, parks, gardens and plantations, and at the single
   trees people have mapped (trees-my.bin, Malaysia). Never on a road, a building, water or a sports field.

   This file works twice:
     · beside the page (a worker) it finds the spots in one square of the map. It reads the same square the map
       shows, so nothing new is asked about you, and a place always gets the same trees;
     · in the page it draws them on the graphics chip. A tree is one small card with its round crown worked out
       for every dot of the screen: smooth edges, and thousands of trees cost little. */
"use strict";
(function () {
  const ZOOM = 14, BLOCKS = 8;                             // the map's own squares, each cut into 8 x 8 blocks
  const CROWN = 12.75, ROOM = 25.5;                        // the biggest crown and free space that fit in one number, metres
  if (typeof document === "undefined") helper(); else page();

  /* ---------- Beside the page: where the trees of one square stand ---------- */
  function helper() {
    importScripts("places-world.js");                      // ElagoWorld.read(): opens a square of the map
    const CELLS = 1024, RIM = 12, N = CELLS + 2 * RIM;     // the square as a drawing of cells of about 2.4 m, with a rim around it

    // Half of each road's width, in metres, as it is drawn while navigating
    const ROAD = { motorway: 12, trunk: 12, primary: 10, secondary: 10, tertiary: 8, minor: 6, street: 6, busway: 6, bus_guideway: 6, raceway: 6, service: 3.6, track: 2, path: 1.2, pier: 2, rail: 3, transit: 3 };
    // What grows where: part of the spots that get a tree, smallest and biggest crown (half its width, metres)
    const GOLF = 1, FIELD = 2, PARK = 3, GARDEN = 4, ROWS = 5, BUSH = 6, MANGROVE = 7, WOOD = 8;    // the higher one wins
    const GROWS = { [GOLF]: [0.13, 3, 4.6], [FIELD]: [0.10, 3, 4.6], [PARK]: [0.20, 3, 5], [GARDEN]: [0.34, 2.2, 3.6], [ROWS]: [0.97, 3.6, 4.3],
      [BUSH]: [0.45, 1.3, 2.2], [MANGROVE]: [0.95, 2.8, 4.2], [WOOD]: [0.95, 3.6, 5.8] };
    const GROUND = { wood: WOOD, forest: WOOD, mangrove: MANGROVE, swamp: MANGROVE, scrub: BUSH, shrubbery: BUSH, orchard: ROWS, garden: GARDEN, park: PARK,
      recreation_ground: FIELD, village_green: FIELD, golf_course: GOLF };
    const STEP = 10, ALONE = 8;                            // one spot every 10 m; where this many single trees are mapped, none are added

    // The same number every time for the same spot
    const dice = (a, b, c) => {
      let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1440662683)) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177); h = Math.imul(h ^ (h >>> 15), 1911520717);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };
    const soft = (t) => t * t * (3 - 2 * t);
    function groves(x, y) {                                // slowly changing, 0 to 1: groups of trees with open grass between them
      const a = Math.floor(x), b = Math.floor(y), u = soft(x - a), v = soft(y - b);
      return (dice(a, b, 9) * (1 - u) + dice(a + 1, b, 9) * u) * (1 - v) + (dice(a, b + 1, 9) * (1 - u) + dice(a + 1, b + 1, 9) * u) * v;
    }

    /* A little drawing of the square */
    const paths = (g, size) => {                           // lines or outlines, in cells
      const out = [], k = CELLS / size; let x = 0, y = 0, now = null;
      const num = () => { const n = g.num(); return n % 2 ? -(n + 1) / 2 : n / 2; };
      while (g.p < g.end) {
        const c = g.num(), what = c & 7;
        if (what === 7) continue;
        for (let i = c >> 3; i > 0; i--) { x += num(); y += num(); if (what === 1) out.push(now = []); now.push(x * k + RIM, y * k + RIM); }
      }
      return out;
    };
    function fill(rings, put) {                            // every cell inside
      const rows = [];
      for (const r of rings) for (let i = 0, n = r.length; i < n; i += 2) {
        let x0 = r[i], y0 = r[i + 1], x1 = r[(i + 2) % n], y1 = r[(i + 3) % n];
        if (y0 === y1) continue;
        if (y0 > y1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
        const k = (x1 - x0) / (y1 - y0), end = Math.min(N, Math.ceil(y1 - 0.5));
        for (let y = Math.max(0, Math.ceil(y0 - 0.5)); y < end; y++) (rows[y] || (rows[y] = [])).push(x0 + (y + 0.5 - y0) * k);
      }
      rows.forEach((l, y) => {
        l.sort((a, b) => a - b);
        for (let i = 0; i + 1 < l.length; i += 2) {
          const end = Math.min(N, Math.ceil(l[i + 1] - 0.5));
          for (let x = Math.max(0, Math.ceil(l[i] - 0.5)); x < end; x++) put(y * N + x);
        }
      });
    }
    function trace(line, put) {                            // every cell along a line
      for (let i = 2; i < line.length; i += 2) {
        const x0 = line[i - 2], y0 = line[i - 1], dx = line[i] - x0, dy = line[i + 1] - y0, n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))) || 1;
        for (let k = 0; k <= n; k++) {
          const x = Math.floor(x0 + dx * k / n), y = Math.floor(y0 + dy * k / n);
          if (x >= 0 && y >= 0 && x < N && y < N) put(y * N + x);
        }
      }
    }
    // Free space at every cell: metres (times 10) to the nearest road edge, building, water or field. Below 0: on it
    function spread(free, cell) {
      const a = Math.round(cell * 10), d = Math.round(cell * 14.14);
      for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
        let v = free[i];
        if (x && free[i - 1] + a < v) v = free[i - 1] + a;
        if (y) {
          if (free[i - N] + a < v) v = free[i - N] + a;
          if (x && free[i - N - 1] + d < v) v = free[i - N - 1] + d;
          if (x < N - 1 && free[i - N + 1] + d < v) v = free[i - N + 1] + d;
        }
        free[i] = v;
      }
      for (let y = N - 1, i = N * N - 1; y >= 0; y--) for (let x = N - 1; x >= 0; x--, i--) {
        let v = free[i];
        if (x < N - 1 && free[i + 1] + a < v) v = free[i + 1] + a;
        if (y < N - 1) {
          if (free[i + N] + a < v) v = free[i + N] + a;
          if (x < N - 1 && free[i + N + 1] + d < v) v = free[i + N + 1] + d;
          if (x && free[i + N - 1] + d < v) v = free[i + N - 1] + d;
        }
        free[i] = v;
      }
    }

    /* The single trees people have mapped: for each square x, y, how many, then their places in it (2 bytes each) */
    let mapped = null;
    const inMalaysia = (x, y) => x > 12700 && x < 13640 && y > 7840 && y < 8160;
    function single(x, y) {
      if (!inMalaysia(x, y)) return Promise.resolve([]);
      mapped = mapped || fetch("trees-my.bin").then((r) => { if (!r.ok) throw new Error("trees " + r.status); return r.arrayBuffer(); }).then((b) => {
        const all = new Uint16Array(b), at = new Map();
        for (let i = 0; i < all.length;) { const n = all[i + 2]; at.set(all[i] + "-" + all[i + 1], all.subarray(i + 3, i + 3 + 2 * n)); i += 3 + 2 * n; }
        return at;
      }).catch(() => { mapped = null; return new Map(); });
      return mapped.then((at) => at.get(x + "-" + y) || []);
    }

    /* bytes: the map's square x, y; singles: its mapped trees. Gives 8 bytes a tree (place, crown, free space, order, kind),
       block by block, in each block the ones to keep longest when zooming out first */
    function plant(bytes, x, y, singles) {
      const wide = 40075017 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / 2 ** ZOOM)))) / 2 ** ZOOM, cell = wide / CELLS;
      const ground = new Uint8Array(N * N), free = new Int16Array(N * N).fill(3000);
      const taken = (i) => { free[i] = -10; };
      const read = (layer, each) => ElagoWorld.read(bytes, layer, (get, g, size) => each(get, () => paths(g, size)));
      read("landcover", (get, shape) => {
        const k = GROUND[get("subclass")] || (get("class") === "wood" ? WOOD : 0);
        if (k) fill(shape(), (i) => { if (ground[i] < k) ground[i] = k; });
        else if (/^(sand|ice|rock)$/.test(get("class"))) fill(shape(), taken);
      });
      if (!singles.length && !ground.some(Boolean)) return { data: new Uint8Array(0), starts: new Uint32Array(BLOCKS * BLOCKS + 1) };
      const solid = (rings) => { fill(rings, taken); rings.forEach((r) => trace(r.concat(r[0], r[1]), taken)); };
      const along = (lines, half) => { const v = -Math.round(half * 10); lines.forEach((l) => trace(l, (i) => { if (free[i] > v) free[i] = v; })); };
      read("water", (get, shape) => { if (get("brunnel") !== "tunnel") solid(shape()); });
      read("building", (get, shape) => solid(shape()));
      read("landuse", (get, shape) => { if (/^(pitch|playground|stadium|track)$/.test(get("class"))) solid(shape()); });
      read("aeroway", (get, shape) => { const c = get("class"); if (/^(runway|taxiway)$/.test(c)) along(shape(), c === "runway" ? 35 : 14); else if (/^(apron|helipad)$/.test(c)) solid(shape()); });
      read("waterway", (get, shape) => { if (get("brunnel") !== "tunnel") along(shape(), /river|canal/.test(get("class")) ? 5 : 1.5); });
      read("transportation", (get, shape) => {
        const c = String(get("class")).replace("_construction", "");
        if (ROAD[c] && get("brunnel") !== "tunnel") along(shape(), get("ramp") ? Math.min(ROAD[c], 7) : ROAD[c]);
      });
      spread(free, cell);

      const out = [], edge = N - RIM;
      const at = (u, v) => Math.floor(v * CELLS + RIM) * N + Math.floor(u * CELLS + RIM);
      const add = (u, v, r, room, order, kind) => {
        const b = Math.min(BLOCKS - 1, Math.floor(v * BLOCKS)) * BLOCKS + Math.min(BLOCKS - 1, Math.floor(u * BLOCKS));
        out.push([b * 256 + Math.min(255, Math.floor(order * 256)), Math.round(u * 65535), Math.round(v * 65535), Math.round(r / CROWN * 255), Math.round(Math.min(room, ROOM) / ROOM * 255), kind]);
      };
      // Really mapped trees first. One that stands where the road or house is drawn moves to the nearest free spot beside it
      const PART = 32, M = Math.ceil(N / PART), many = new Uint16Array(M * M), busy = new Uint8Array(N * N);
      for (let i = 0; i < singles.length; i += 2) {
        let u = singles[i] / 65535, v = singles[i + 1] / 65535, cx = Math.floor(u * CELLS) + RIM, cy = Math.floor(v * CELLS) + RIM;
        many[Math.floor(cy / PART) * M + Math.floor(cx / PART)]++;
        if (free[cy * N + cx] < 20 || busy[cy * N + cx]) {
          let best = 99, bx = 0, by = 0;
          for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) {
            const X = cx + a, Y = cy + b, far = a * a + b * b;
            if (far < best && X >= RIM && Y >= RIM && X < edge && Y < edge && free[Y * N + X] >= 20 && !busy[Y * N + X]) { best = far; bx = X; by = Y; }
          }
          if (best > 12) continue;
          cx = bx; cy = by; u = (cx - RIM + 0.5) / CELLS; v = (cy - RIM + 0.5) / CELLS;
        }
        const room = free[cy * N + cx] / 10;
        add(u, v, Math.min(3 + 1.8 * dice(singles[i], singles[i + 1], 1), room + 1.2), room, dice(singles[i], singles[i + 1], 2) * 0.5, 0);
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) busy[(cy + b) * N + cx + a] = 1;
        for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const j = (cy + b) * N + cx + a; if (!busy[j]) busy[j] = 2; }
      }
      const known = (cx, cy) => {                          // many single trees mapped around here
        let n = 0; const p = Math.floor(cx / PART), q = Math.floor(cy / PART);
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (p + a >= 0 && q + b >= 0 && p + a < M && q + b < M) n += many[(q + b) * M + p + a];
        return n >= ALONE;
      };
      // Then the green areas: a loose pattern of spots, every second row half a step aside
      const cols = Math.max(4, Math.round(wide / STEP / 4) * 4), rows = Math.max(4, Math.round(wide / STEP / 0.866 / 4) * 4);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const X = x * cols + i, Y = y * rows + j, side = (j % 2) * 0.5;
        let u = (i + 0.25 + side) / cols, v = (j + 0.5) / rows;
        const row = ground[at(u, v)] === ROWS, loose = row ? 0.05 : 0.42;
        u += (dice(X, Y, 1) * 2 - 1) * loose / cols; v += (dice(X, Y, 2) * 2 - 1) * loose / rows;
        if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
        const c = at(u, v), k = ground[c], g = GROWS[k], room = free[c] / 10;
        if (!k || room < (k === BUSH ? 1 : 2.2) || busy[c]) continue;
        let often = g[0];
        if (k <= GARDEN) {
          if (singles.length && known(c % N, Math.floor(c / N))) continue;
          often *= 0.3 + 1.5 * soft(Math.max(0, Math.min(1, (groves(X / 5, Y / 5.8) - 0.4) / 0.25)));
        }
        if (dice(X, Y, 3) >= often) continue;
        const r = Math.min(g[1] + (g[2] - g[1]) * dice(X, Y, 4), room + 1.2);
        if (r < 1.2) continue;
        // Zooming out, every second and fourth spot stays longest, so the trees that are left stand evenly
        const d = dice(X, Y, 5), order = i % 4 === 0 && j % 4 === 0 ? d / 16 : i % 2 === 0 && j % 2 === 0 ? 1 / 16 + d * 3 / 16 : 0.25 + d * 0.75;
        add(u, v, r, room, order, k === BUSH ? 1 : 0);
      }

      out.sort((a, b) => a[0] - b[0]);
      const data = new Uint8Array(out.length * 8), two = new Uint16Array(data.buffer), starts = new Uint32Array(BLOCKS * BLOCKS + 1);
      out.forEach((t, n) => { two[n * 4] = t[1]; two[n * 4 + 1] = t[2]; data[n * 8 + 4] = t[3]; data[n * 8 + 5] = t[4]; data[n * 8 + 6] = t[0] & 255; data[n * 8 + 7] = t[5]; starts[(t[0] >> 8) + 1]++; });
      for (let b = 0; b < BLOCKS * BLOCKS; b++) starts[b + 1] += starts[b];
      return { data, starts };
    }

    self.onmessage = async (e) => {
      const { key, x, y, url } = e.data;
      try {
        const [square, singles] = await Promise.all([fetch(url).then((r) => { if (!r.ok) throw new Error("square " + r.status); return r.arrayBuffer(); }), single(x, y)]);
        const t = plant(new Uint8Array(square), x, y, singles);
        postMessage({ key, data: t.data, starts: t.starts }, [t.data.buffer]);
      } catch (err) { postMessage({ key, failed: true }); }
    };
    if (typeof module !== "undefined") module.exports = { plant };
  }

  /* ---------- In the page: drawing them ---------- */
  function page() {
    const FULL = 1.15;                                     // from this many points a metre every tree is shown; further away fewer and bigger ones
    const RISE = [14.7, 15.4], KEEP = 24, TALLEST = 30;    // zoom from and to which they rise; squares kept ready; metres
    const SAME = `#version 300 es
      precision highp float;
      layout(location = 0) in vec2 a_corner;
      layout(location = 1) in vec2 a_at;
      layout(location = 2) in vec4 a_tree;
      layout(location = 3) in float a_ground;              // height of the ground, metres (only with the 3D landscape)
      uniform mat4 u_m;                                    // from the square (0 to 1) to the screen
      uniform vec4 u_size;                                 // a metre in the square; dots a metre at distance 1; dots a metre for every tree; how far risen
      vec4 spot(vec2 at, float up) { return u_m * vec4(at, (a_ground + up) * u_size.x, 1.0); }
      float number() { return fract(sin(dot(a_at, vec2(127.1, 311.7))) * 43758.5453); }
      float crown(vec4 foot) {                             // half the crown's width here and now, metres
        if (foot.w <= 0.0) return 0.0;
        float near = u_size.y / foot.w / u_size.z, share = min(pow(near, 1.4), 1.0);
        float grown = clamp((share * 1.12 - a_tree.z) / (share * 0.12), 0.0, 1.0) * smoothstep(0.15, 0.26, near);
        float big = min(pow(max(1.0 / near, 1.0), 0.5), 1.7);      // not much bigger than they are: they stand next to real buildings
        return min(a_tree.x * ${CROWN} * big, a_tree.y * ${ROOM} + 1.2) * grown * u_size.w;
      }
      float middle(float r, float n) { return a_tree.w > 0.0 ? r * 0.7 : r * (1.45 + 0.45 * fract(n * 57.3)); }   // height of the crown's middle; bushes have no trunk
    `;
    const TREE_V = SAME + `
      uniform vec4 u_cam;                                  // the map's turn and tilt: sine and cosine of each
      uniform vec2 u_dot;                                  // one dot of the screen
      out vec2 v_p; flat out vec2 v_foot; flat out float v_dot; flat out float v_tint; flat out vec4 v_ball[5];
      vec4 ball(float turn, float out_, float up, float r) {
        float a = cos(turn) * out_, b = sin(turn) * out_;
        return vec4(a, b * u_cam.w + up * u_cam.z, up * u_cam.w - b * u_cam.z, r);
      }
      void main() {
        vec4 foot = spot(a_at, 0.0);
        float n = number(), r = crown(foot);
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        if (r < 0.2) return;
        vec4 mid = spot(a_at, middle(r, n));
        float dots = r * u_size.y / mid.w;
        v_dot = 1.0 / dots;
        v_foot = (foot.xy / foot.w - mid.xy / mid.w) / u_dot * v_dot;
        v_p = vec2(a_corner.x * (1.0 + v_dot), a_corner.y > 0.0 ? 1.0 + v_dot : min(-1.0, v_foot.y) - v_dot);
        v_tint = fract(n * 91.7);
        float t = n * 6.2832 - atan(u_cam.x, u_cam.y), tall = 0.85 + 0.4 * fract(n * 31.7);
        v_ball[0] = ball(0.0, 0.0, -0.05, 0.82);
        v_ball[1] = ball(t, 0.45, -0.20 * tall, 0.53);
        v_ball[2] = ball(t + 2.2, 0.47, 0.06 * tall, 0.49);
        v_ball[3] = ball(t + 4.1, 0.43, -0.07, 0.55);
        v_ball[4] = ball(t + 1.1, 0.22, 0.33 * tall, 0.58);
        gl_Position = vec4(mid.xy + v_p * dots * u_dot * mid.w, mid.zw);
      }`;
    const TREE_F = `#version 300 es
      precision highp float;
      uniform vec4 u_cam; uniform vec3 u_light, u_lit, u_shade, u_trunk;
      in vec2 v_p; flat in vec2 v_foot; flat in float v_dot; flat in float v_tint; flat in vec4 v_ball[5];
      out vec4 color;
      void main() {
        // Five balls make the crown: which one is in front here?
        float front = -9.0, edge = 9.0; vec3 n = vec3(0.0, 0.0, 1.0);
        for (int i = 0; i < 5; i++) {
          vec4 b = v_ball[i]; vec2 q = v_p - b.xy;
          float l = length(q), in2 = b.w * b.w - l * l, h = sqrt(max(in2, 0.0)), z = in2 > 0.0 ? b.z + h : -2.0 - l + b.w;
          edge = min(edge, l - b.w);
          if (z > front) { front = z; n = vec3(q, h) / max(l, b.w); }
        }
        float leaf = clamp(0.5 - edge / v_dot, 0.0, 1.0);
        n = normalize(n + 0.6 * vec3(v_p, sqrt(max(0.0, 1.0 - dot(v_p, v_p)))));
        float high = dot(vec3(v_p, max(front, -1.0)), vec3(0.0, u_cam.z, u_cam.w));
        float sun = smoothstep(-0.35, 1.0, dot(n, u_light)) * mix(0.62, 1.0, smoothstep(-0.8, 0.5, high));
        vec3 green = mix(u_shade, u_lit, sun) * (0.94 + 0.12 * v_tint);
        float along = clamp(dot(v_p, v_foot) / max(dot(v_foot, v_foot), 0.0001), 0.0, 1.0);
        float trunk = clamp(0.5 - (length(v_p - v_foot * along) - 0.10) / v_dot, 0.0, 1.0) * (1.0 - leaf);
        if (leaf + trunk < 0.25) discard;
        color = vec4(green * leaf + u_trunk * (0.7 + 0.3 * along) * trunk, leaf + trunk);
      }`;
    const SHADE_V = SAME + `
      uniform vec2 u_fall;                                 // which way the shadow falls
      out vec2 v_p;
      void main() {
        vec4 foot = spot(a_at, 0.0);
        float r = crown(foot), up = middle(r, number());
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        if (r < 0.2) return;
        v_p = a_corner;
        vec2 across = vec2(-u_fall.y, u_fall.x);
        vec2 at = a_at + (u_fall * (up * 0.42 + a_corner.x * (r * 1.05 + up * 0.2)) + across * a_corner.y * r * 1.05) * u_size.x;
        gl_Position = spot(at, 0.0);
      }`;
    const SHADE_F = `#version 300 es
      precision mediump float;
      uniform vec4 u_dark; in vec2 v_p; out vec4 color;
      void main() { float a = (1.0 - smoothstep(0.35, 1.0, length(v_p))) * u_dark.a; color = vec4(u_dark.rgb * a, a); }`;

    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
    const step = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

    /* o.show(): may they be seen now? o.look(): { wood, dark } of the map's colours; o.still(): no movement wanted; o.fewer: lighter devices */
    function layer(o) {
      let map, gl, G = null, worker = null, broken = false, up = 0, last = 0, frame = 0, timer = 0, asked = 0, colorKey = "", paint = null, old = null, turned = 0, finer = 0, bare = 0;
      const squares = new Map();                           // "x-y" → { x, y, state, data, starts, buf, high, born, since, seen }
      const landed = (e) => { if (e.sourceId === "dem3d" && e.tile) finer++; };
      const later = () => { timer = timer || setTimeout(() => { timer = 0; map.triggerRepaint(); }, 400); };

      function start() {                                   // the small programs: the graphics chip gets them ready meanwhile
        const build = (v, f) => {
          const p = gl.createProgram();
          for (const [type, code] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(type); gl.shaderSource(s, code.trim()); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }
          gl.linkProgram(p);
          return { p, u: {} };
        };
        G = { tree: build(TREE_V, TREE_F), shade: build(SHADE_V, SHADE_F), busy: gl.getExtension("KHR_parallel_shader_compile"), ready: false };
      }
      function prepared() {
        if (G.ready) return true;
        const both = [G.tree, G.shade];
        if (G.busy && !both.every((g) => gl.getProgramParameter(g.p, G.busy.COMPLETION_STATUS_KHR))) { map.triggerRepaint(); return false; }
        for (const g of both) {
          if (!gl.getProgramParameter(g.p, gl.LINK_STATUS)) throw new Error("tree program: " + gl.getProgramInfoLog(g.p));
          for (let i = gl.getProgramParameter(g.p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const n = gl.getActiveUniform(g.p, i).name; g.u[n] = gl.getUniformLocation(g.p, n); }
        }
        // Values that are the same all over a tree: Windows takes them from its first corner. Asking for the last one costs it a lot of time
        G.first = gl.getExtension("WEBGL_provoking_vertex");
        G.corners = gl.createBuffer(); G.vao = gl.createVertexArray();
        gl.bindBuffer(gl.ARRAY_BUFFER, G.corners);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.bindVertexArray(G.vao);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        [1, 2, 3].forEach((i) => { if (i < 3) gl.enableVertexAttribArray(i); gl.vertexAttribDivisor(i, 1); });
        gl.bindVertexArray(null);
        return G.ready = true;
      }
      function stop(e) { broken = true; console.warn("Trees:", e && e.message || e); if (worker) worker.terminate(); worker = null; }

      function ask(list) {                                 // one square at a time, the nearest first
        if (asked || !list.length) return;
        const src = map.getSource("omt"), url = src && src.tiles && src.tiles[0];
        if (!url) return;
        if (!worker) {
          worker = new Worker("trees.js");
          worker.onerror = stop;
          worker.onmessage = (e) => {
            const q = squares.get(e.data.key); asked = 0;
            if (q && e.data.failed) { q.state = "failed"; q.again = performance.now() + 20000; }
            else if (q) { q.state = "ready"; q.data = e.data.data; q.starts = e.data.starts; }
            map.triggerRepaint();
          };
        }
        const q = list[0];
        q.state = "asked"; asked = 1;
        worker.postMessage({ key: q.key, x: q.x, y: q.y, url: url.replace("{z}", ZOOM).replace("{x}", q.x).replace("{y}", q.y) });
      }
      function upload(q) {
        q.buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, q.buf);
        gl.bufferData(gl.ARRAY_BUFFER, q.data, gl.STATIC_DRAW);
      }
      const drop = (q) => { for (const b of [q.buf, q.high && q.high.buf]) if (b) gl.deleteBuffer(b); q.buf = q.high = null; };

      /* With the 3D landscape on, every tree stands on the real ground. Block by block, a little in every picture;
         again when the landscape has become finer. Gives the lowest and highest ground of the block, or nothing yet */
      function level(q, b, land) {
        const n = q.data.length / 8;
        if (!q.high) { q.high = { buf: gl.createBuffer(), from: new Float32Array(64), to: new Float32Array(64), of: new Array(64) }; gl.bindBuffer(gl.ARRAY_BUFFER, q.high.buf); gl.bufferData(gl.ARRAY_BUFFER, n * 4, gl.STATIC_DRAW); }
        const h = q.high;
        if ((h.of[b] ? h.of[b] !== land.stamp && !land.first : true) && performance.now() < land.until) {      // blocks without any height go first
          const a = q.starts[b], e = q.starts[b + 1], out = new Float32Array(e - a), two = new Uint16Array(q.data.buffer), N = 2 ** ZOOM; let lo = Infinity, hi = -Infinity;
          for (let i = a; i < e; i++) {
            const lng = (q.x + two[i * 4] / 65535) / N * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (q.y + two[i * 4 + 1] / 65535) / N))) * 180 / Math.PI;
            const v = out[i - a] = land.at(lng, lat) || 0;
            if (v < lo) lo = v; if (v > hi) hi = v;
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, h.buf); gl.bufferSubData(gl.ARRAY_BUFFER, a * 4, out);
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
          drop(q);
          squares.delete(q.key);
        }
      }

      // A flat piece of the square with room for a tree on top: is any of it on the screen, and how near is its nearest corner?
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

      function draw(main) {
        const now = performance.now(), show = o.show(), ground = map.isSourceLoaded("omt"), gone = last ? Math.min(100, now - last) : 0;
        up = o.still() ? (show ? 1 : 0) : Math.max(0, Math.min(1, up + (show ? gone : -gone) / 450));
        last = show || up ? now : 0;
        if (show ? up < 1 : up > 0) map.triggerRepaint();
        if (!G && (show || ground)) start();
        const zoom = map.getZoom(), risen = step(RISE[0], RISE[1], zoom);
        if (!risen || (!show && !up) || !prepared()) return;
        frame++;
        const hills = map.terrain && map.terrain.getElevationForLngLatZoom ? map.terrain : null, land = hills &&
          { at: (lng, lat) => hills.getElevationForLngLatZoom(new maplibregl.LngLat(lng, lat), map.transform.tileZoom), until: now + 5, first: bare > 0, stamp: 1 + finer + "/" + map.transform.tileZoom };
        bare = 0;

        const turn = map.getBearing() * Math.PI / 180, tilt = map.getPitch() * Math.PI / 180, sin = Math.sin(turn), cos = Math.cos(turn), sp = Math.sin(tilt), cp = Math.cos(tilt);
        const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, sharp = map.getPixelRatio(), full = FULL * sharp * (o.fewer ? 1.3 : 1);
        const n = 2 ** ZOOM, c = map.getCenter(), s = Math.sin(c.lat * Math.PI / 180), cx = Math.floor((c.lng + 180) / 360 * n), cy = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
        const todo = [], parts = [];
        for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) {
          const m = new Float64Array(16);                  // the whole world's 0 to 1 → this square's 0 to 1
          for (let i = 0; i < 4; i++) { m[i] = main[i] / n; m[4 + i] = main[4 + i] / n; m[8 + i] = main[8 + i] / n; m[12 + i] = main[i] * x / n + main[4 + i] * y / n + main[12 + i]; }
          const metre = n / (40075016.686 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))))), dots = metre * Math.abs(m[0] * cos + m[4] * sin) * W / 2;
          const near = seen(m, land ? -200 * metre : 0, (land ? 6000 : TALLEST) * metre, 0, 0, 1, 1);
          if (!near || dots / near / full < 0.15) continue;
          const key = ((x % n) + n) % n + "-" + y; let q = squares.get(key);
          if (!q) squares.set(key, q = { key, x: ((x % n) + n) % n, y, state: "new", data: null, starts: null, buf: null, high: null, born: 0, since: 0, seen: -1 });
          if (q.seen !== frame - 1) { q.born = 0; q.since = now; }      // it has just come into view
          q.seen = frame;
          // No trees before their ground is there (or 3 seconds, if something else keeps loading)
          const wait = !ground && now - q.since < 3000;
          if (!wait && (q.state === "new" || (q.state === "failed" && now > q.again))) { q.far = Math.hypot(x - cx, y - cy); todo.push(q); }
          if (wait && !q.born) { later(); continue; }
          if (q.state !== "ready" || !q.data.length) continue;
          if (!q.buf) upload(q);
          if (!q.born) q.born = now === q.since ? now - 450 : now;      // ready at once: no need to watch them grow
          const grown = o.still() ? 1 : Math.min(1, (now - q.born) / 450);
          if (grown < 1) map.triggerRepaint();
          const size = [metre, dots, full, risen * (1 - (1 - Math.min(up, grown)) ** 3)], list = [];
          for (let b = 0; b < BLOCKS * BLOCKS; b++) {
            const from = q.starts[b]; let to = q.starts[b + 1];
            if (from === to) continue;
            const bx = b % BLOCKS, by = (b - bx) / BLOCKS, piece = (lo, hi) => seen(m, lo * metre, hi * metre, bx / BLOCKS, by / BLOCKS, (bx + 1) / BLOCKS, (by + 1) / BLOCKS);
            let at = land ? piece(-200, 6000) : piece(0, TALLEST);
            if (at && land) { const g = level(q, b, land); at = g && piece(g[0], g[1] + TALLEST); }
            const close = at ? dots / at / full : 0;
            if (close < 0.15) continue;
            const most = Math.min(1, close ** 1.4) * 1.12 * 255;      // the later ones don't show yet from here
            if (most < 255) { let lo = from, hi = to; while (lo < hi) { const k = (lo + hi) >> 1; if (q.data[k * 8 + 6] <= most) lo = k + 1; else hi = k; } to = lo; }
            if (to > from) list.push(from, to - from, close * full);
          }
          if (list.length) parts.push({ q, m: new Float32Array(m), size, list });
        }
        todo.sort((a, b) => a.far - b.far);
        if (show) ask(todo);
        forget();
        layer.count = parts.reduce((a, p) => { for (let i = 1; i < p.list.length; i += 3) a += p.list[i]; return a; }, 0);
        if (!parts.length) return;

        const look = o.look(), key = look.wood + look.dark;
        if (key !== colorKey) { old = paint; paint = colors(look); colorKey = key; turned = now; }
        const k = old && !o.still() ? Math.min(1, (now - turned) / 300) : 1, tone = (c) => k < 1 ? mix(old[c], paint[c], k) : paint[c];
        if (k < 1) map.triggerRepaint(); else old = null;
        // The light comes from the upper left, a little from behind the trees, whichever way the map is turned
        const L = [-0.52, 0.36, 0.78], light = [L[0], L[1] * cp + L[2] * sp, L[2] * cp - L[1] * sp];
        const fall = [0.82 * cos - 0.57 * sin, 0.82 * sin + 0.57 * cos];
        gl.bindVertexArray(G.vao);
        if (land) gl.enableVertexAttribArray(3); else { gl.disableVertexAttribArray(3); gl.vertexAttrib1f(3, 0); }
        const run = (g, smallest) => {
          for (const p of parts) {
            gl.uniformMatrix4fv(g.u.u_m, false, p.m);
            gl.uniform4fv(g.u.u_size, p.size);
            gl.bindBuffer(gl.ARRAY_BUFFER, p.q.buf);
            for (let i = 0; i < p.list.length; i += 3) {
              if (p.list[i + 2] < smallest) continue;
              gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, true, 8, p.list[i] * 8);
              gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 8, p.list[i] * 8 + 4);
              if (land) { gl.bindBuffer(gl.ARRAY_BUFFER, p.q.high.buf); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 4, p.list[i] * 4); gl.bindBuffer(gl.ARRAY_BUFFER, p.q.buf); }
              gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.list[i + 1]);
            }
          }
        };
        gl.useProgram(G.shade.p);                          // shadows first, flat on the ground
        gl.depthMask(false);
        gl.uniform2fv(G.shade.u.u_fall, fall);
        gl.uniform4fv(G.shade.u.u_dark, tone("dark"));
        run(G.shade, 0.45 * sharp);
        gl.depthMask(true);
        gl.useProgram(G.tree.p);
        gl.uniform4f(G.tree.u.u_cam, sin, cos, sp, cp);
        gl.uniform2f(G.tree.u.u_dot, 2 / W, 2 / H);
        gl.uniform3fv(G.tree.u.u_light, light);
        gl.uniform3fv(G.tree.u.u_lit, tone("lit")); gl.uniform3fv(G.tree.u.u_shade, tone("shade")); gl.uniform3fv(G.tree.u.u_trunk, tone("trunk"));
        if (G.first) G.first.provokingVertexWEBGL(G.first.FIRST_VERTEX_CONVENTION_WEBGL);
        run(G.tree, 0);
        if (G.first) G.first.provokingVertexWEBGL(G.first.LAST_VERTEX_CONVENTION_WEBGL);
        gl.bindVertexArray(null);
      }
      // Greens that go with the map's own: lighter where the sun is, deeper in the shade
      function colors({ wood, dark }) {
        const w = rgb(wood);
        return dark
          ? { lit: mix(w, rgb("#5FA891"), 0.52), shade: mix(w, rgb("#0B1E20"), 0.30), trunk: rgb("#3A3F45"), dark: [0, 0.02, 0.04, 0.34] }
          : { lit: mix(w, rgb("#A2DD8E"), 0.60), shade: mix(w, rgb("#3F9157"), 0.74), trunk: rgb("#8A6B4F"), dark: [0.08, 0.26, 0.14, 0.24] };
      }

      const layer = {
        id: "trees", type: "custom", renderingMode: "3d", count: 0, squares,
        onAdd(m, g) {
          map = m; gl = g;
          broken = typeof WebGL2RenderingContext === "undefined" || !(gl instanceof WebGL2RenderingContext) || !window.Worker;
          map.on("data", landed);
        },
        render(g, args) {
          if (broken) return;
          try { draw(args.defaultProjectionData.mainMatrix); } catch (e) { stop(e); }
        },
        onRemove() {
          map.off("data", landed);
          if (worker) worker.terminate();
          if (G && !gl.isContextLost()) {
            squares.forEach(drop);
            if (G.ready) { gl.deleteBuffer(G.corners); gl.deleteVertexArray(G.vao); }
            gl.deleteProgram(G.tree.p); gl.deleteProgram(G.shade.p);
          }
          squares.clear(); worker = G = null; asked = 0;
        }
      };
      return layer;
    }
    window.ElagoTrees = { layer };
  }
})();
