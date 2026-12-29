/* ElaGo! — 3D driving avatars
   ------------------------------------------------------------------
   Four vehicles built here in code (no model files): a saloon car, an SUV, a low sports car and
   a motorbike. Soft, rounded shapes inspired by real body styles, with no brand badges or logos.

   How the rounded look works: every body is one smooth curved surface (a "loft"), described by a
   few curves along its length: how wide, how high, how low. Windows, lamps and handles are pieces
   of that same surface, lifted a few millimetres, so they follow its curves and have round corners.

   Used two ways:
   - on the map while navigating, as a MapLibre "custom layer" drawn with three.js,
     so the vehicle sits on the road in real 3D and tilts with the map;
   - in Settings → Driving avatar, as a small turning preview.

   Sizes are in metres. The front of every vehicle points to -Z, up is +Y, x > 0 is the right side.
   three.js (MIT licence) is in the three/ folder. Loaded only when a 3D vehicle is chosen. */
import * as THREE from "./three/three.module.min.js";

export const KINDS = ["car", "suv", "sports", "moto"];

/* ---------- Materials ---------- */
function materials(color, night) {
  const std = (color, metalness, roughness, more) => new THREE.MeshStandardMaterial(Object.assign({ color, metalness, roughness }, more));
  const phys = (color, metalness, roughness, more) => new THREE.MeshPhysicalMaterial(Object.assign({ color, metalness, roughness }, more));
  const lift = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };   // sits on the body without flickering
  return {
    paint: phys(new THREE.Color(color), 0.15, 0.36, { clearcoat: 1, clearcoatRoughness: 0.06 }),
    glass: phys(0x0b1119, 0.1, 0.08, Object.assign({ clearcoat: 1, clearcoatRoughness: 0.03 }, lift)),
    black: std(0x16181c, 0.1, 0.5),
    trim: std(0x16181c, 0.1, 0.45, lift),
    seam: std(0x000000, 0, 0.8, Object.assign({ transparent: true, opacity: 0.42 }, lift)),
    plastic: std(0x2b2e34, 0.05, 0.7),
    tyre: std(0x1b1c1f, 0, 0.85),
    well: std(0x07080a, 0, 1, { side: THREE.DoubleSide, envMapIntensity: 0.15 }),
    rim: std(0xd3d8de, 0.75, 0.28),
    darkRim: std(0x565c66, 0.75, 0.34),
    metal: std(0xaab1ba, 0.85, 0.3),
    gold: std(0xc9992b, 0.8, 0.32),
    white: phys(0xf2f4f6, 0.05, 0.35, { clearcoat: 0.6 }),
    head: std(0xffffff, 0, 0.2, Object.assign({ emissive: 0xfff4da, emissiveIntensity: night ? 2.4 : 0.9 }, lift)),
    tail: std(0xa00614, 0, 0.25, Object.assign({ emissive: 0xff1626, emissiveIntensity: night ? 2 : 0.75 }, lift)),
    smoke: phys(0x5d6b7a, 0, 0.08, { transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false })
  };
}

/* ---------- Curved surfaces ---------- */
let HI = false;            // true for the close-up preview: finer curves
const pw = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
// A smooth curve through [[z, value], ...] that never swings past its points
function curve(pts) {
  if (typeof pts === "number") return () => pts;
  const n = pts.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]));
  return (z) => {
    if (z <= pts[0][0]) return pts[0][1];
    if (z >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0; while (z > pts[i + 1][0]) i++;
    const h = pts[i + 1][0] - pts[i][0], t = (z - pts[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * pts[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}
/* A body: z0 … z1 along its length; half (half width), top, mid (height of the widest line), low: curves.
   up / down: how square the cross-section is above and below mid (2 = round, 8 = nearly square).
   plan / nose: how square the ends are, seen from above and from the side. */
function body(o) {
  const S = { half: curve(o.half), top: curve(o.top), mid: curve(o.mid), low: curve(o.low) };
  const c = (o.z0 + o.z1) / 2, L = (o.z1 - o.z0) / 2, up = o.up || 3, down = o.down || 5, plan = o.plan || 4, nose = o.nose || 3;
  S.z0 = o.z0; S.z1 = o.z1;
  const at = (z) => {
    const s = Math.min(1, Math.abs(z - c) / L), y = S.mid(z), e = Math.pow(Math.max(0, 1 - Math.pow(s, nose)), 1 / nose);
    return { w: S.half(z) * Math.pow(Math.max(0, 1 - Math.pow(s, plan)), 1 / plan), y, a: (S.top(z) - y) * e, b: (y - S.low(z)) * e };
  };
  S.inside = (x, y, z) => {
    if (z <= o.z0 || z >= o.z1) return false;
    const q = at(z), above = y > q.y, h = above ? q.a : q.b, n = above ? up : down;
    return q.w > 1e-6 && h > 1e-6 && Math.pow(Math.abs(x) / q.w, n) + Math.pow(Math.abs(y - q.y) / h, n) < 1;
  };
  // The outermost point met when coming from outside along a direction
  S.hit = (p, dir, far) => {
    const N = 48;
    let t = 0, last = 0;
    const isIn = (k) => S.inside(p[0] + dir[0] * k, p[1] + dir[1] * k, p[2] + dir[2] * k);
    for (let i = 0; i <= N; i++) { t = far * i / N; if (isIn(t)) break; last = t; if (i === N) return null; }
    let a = last, b = t;
    for (let i = 0; i < 16; i++) { const k = (a + b) / 2; if (isIn(k)) b = k; else a = k; }
    return [p[0] + dir[0] * b, p[1] + dir[1] * b, p[2] + dir[2] * b];
  };
  S.sideX = (y, z) => { const h = S.hit([3, y, z], [-1, 0, 0], 3); return h ? h[0] : 0; };
  S.mesh = (mat) => {
    const nu = HI ? 120 : 48, nv = HI ? 80 : 36, P = [], I = [];
    for (let i = 0; i <= nu; i++) {
      const f = -Math.PI / 2 + Math.PI * i / nu, z = c + L * pw(Math.sin(f), 2 / Math.max(plan, nose)) * 0.99999, q = at(z);
      for (let j = 0; j < nv; j++) {
        const t = 2 * Math.PI * (j + 0.5) / nv, s = Math.sin(t), n = s > 0 ? up : down;
        P.push(q.w * pw(Math.cos(t), 2 / n), q.y + (s > 0 ? q.a : q.b) * pw(s, 2 / n), z);
      }
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = i * nv + j, b = i * nv + (j + 1) % nv, d = a + nv, e = b + nv;
      I.push(a, b, d, b, e, d);
    }
    return meshOf(P, I, mat);
  };
  return S;
}
function meshOf(P, I, mat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}
/* A piece of a body's surface with rounded corners. `quad` has its four corners, going round, as seen from
   `from`: "front" / "back" [x, y], "left" / "right" [z, y], "top" [x, z]. round: 2 = oval, 4 = soft, 12 = nearly square */
const VIEW = {
  front: { p: (a, b) => [a, b, -4], d: [0, 0, 1] }, back: { p: (a, b) => [a, b, 4], d: [0, 0, -1] },
  right: { p: (a, b) => [3, b, a], d: [-1, 0, 0] }, left: { p: (a, b) => [-3, b, a], d: [1, 0, 0] },
  top: { p: (a, b) => [a, 4, b], d: [0, -1, 0] }
};
function piece(S, from, quad, round, mat, lift) {
  const V = VIEW[from], n = HI ? 22 : 10, P = [], I = [], ok = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    let u = Math.sin((i / n - 0.5) * Math.PI), v = Math.sin((j / n - 0.5) * Math.PI);          // more points near the edge
    const m = Math.max(Math.abs(u), Math.abs(v));
    if (m > 0) { const k = m / Math.pow(Math.pow(Math.abs(u), round) + Math.pow(Math.abs(v), round), 1 / round); u *= k; v *= k; }
    u = (u + 1) / 2; v = (v + 1) / 2;
    const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v];
    const a = w.reduce((s, k, q) => s + k * quad[q][0], 0), b = w.reduce((s, k, q) => s + k * quad[q][1], 0);
    const h = S.hit(V.p(a, b), V.d, 8);
    ok.push(!!h);
    P.push(...(h || [a, b, 0]));
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const a = i * (n + 1) + j, b = a + 1, c = a + n + 1, e = c + 1;
    if (ok[a] && ok[b] && ok[c]) I.push(a, b, c);
    if (ok[b] && ok[e] && ok[c]) I.push(b, e, c);
  }
  let m = meshOf(P, I, mat);
  const nor = m.geometry.attributes.normal, pos = m.geometry.attributes.position;
  let face = 0;
  for (let i = 0; i < nor.count; i++) face -= nor.getX(i) * V.d[0] + nor.getY(i) * V.d[1] + nor.getZ(i) * V.d[2];
  if (face < 0) { m.geometry.dispose(); for (let i = 0; i < I.length; i += 3) { const t = I[i]; I[i] = I[i + 1]; I[i + 1] = t; } m = meshOf(P, I, mat); }
  const nn = m.geometry.attributes.normal, pp = m.geometry.attributes.position, up = lift == null ? 0.008 : lift;
  for (let i = 0; i < pp.count; i++) pp.setXYZ(i, pp.getX(i) + nn.getX(i) * up, pp.getY(i) + nn.getY(i) * up, pp.getZ(i) + nn.getZ(i) * up);
  return m;
}
const both = (fn) => [-1, 1].map(fn);
// The same piece on the left and on the right
function pair(S, from, quad, round, mat, lift) {
  if (from === "side") return both((s) => piece(S, s < 0 ? "left" : "right", quad, round, mat, lift));
  return both((s) => piece(S, from, quad.map(([a, b]) => [a * s, b]), round, mat, lift));
}
// A soft box: rounded on every edge (n = 2 an egg, 4 a soft pebble, 8 a box with small round edges)
function soft(w, h, d, mat, x, y, z, n) {
  const nu = HI ? 24 : 8, nv = HI ? 32 : 12, e = 2 / (n || 4), P = [], N = [], I = [], f = 2 - e;
  for (let i = 0; i <= nu; i++) {
    const a = -Math.PI / 2 + Math.PI * i / nu, ca = Math.cos(a), sa = Math.sin(a);
    for (let j = 0; j <= nv; j++) {
      const b = 2 * Math.PI * j / nv, cb = Math.cos(b), sb = Math.sin(b);
      P.push(w / 2 * pw(ca, e) * pw(cb, e), h / 2 * pw(sa, e), d / 2 * pw(ca, e) * pw(sb, e));
      const nx = pw(ca, f) * pw(cb, f) / w, ny = pw(sa, f) / h, nz = pw(ca, f) * pw(sb, f) / d, l = Math.hypot(nx, ny, nz) || 1;
      N.push(nx / l, ny / l, nz / l);
      if (i < nu && j < nv) { const p = i * (nv + 1) + j, q = p + nv + 1; I.push(p, q, p + 1, p + 1, q, q + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  g.setIndex(I);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  return m;
}
// A round bar through a list of points
function tube(pts, r, mat, seg) {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const g = new THREE.Group(), n = (seg || 24) * (HI ? 2 : 1);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(c, n, r, HI ? 14 : 6), mat));
  [pts[0], pts[pts.length - 1]].forEach((p) => { const b = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), mat); b.position.set(p[0], p[1], p[2]); g.add(b); });
  return g;
}
// A shape turned round the wheel's axle: profile = [[radius, across], ...]
function turned(profile, mat) {
  const g = new THREE.LatheGeometry(new THREE.SplineCurve(profile.map((p) => new THREE.Vector2(p[0], p[1]))).getPoints(HI ? 40 : 12), HI ? 72 : 28);
  g.rotateZ(-Math.PI / 2);
  return new THREE.Mesh(g, mat);
}
// A car wheel: a tyre with round shoulders, a rim with soft spokes and a centre cap. out = -1 left, 1 right
function wheel(M, r, w, mat, x, z, out, spokes) {
  const g = new THREE.Group(), h = w / 2, ri = r * 0.7;
  const tyre = turned([[ri, -h * 0.8], [r * 0.86, -h], [r * 0.965, -h * 0.86], [r, -h * 0.4], [r, h * 0.4], [r * 0.965, h * 0.86], [r * 0.86, h], [ri, h * 0.8]], M.tyre);
  tyre.material.side = THREE.DoubleSide;
  g.add(tyre);
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(ri, ri, w * 0.5, 40), M.well);
  dish.rotation.z = Math.PI / 2; g.add(dish);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(ri * 0.985, r * 0.035, HI ? 14 : 6, HI ? 72 : 28), mat);
  lip.rotation.y = Math.PI / 2; lip.position.x = out * h * 0.86; g.add(lip);
  for (let i = 0; i < spokes; i++) {
    const a = 2 * Math.PI * i / spokes, sp = soft(w * 0.16, ri * 0.92, r * (spokes > 6 ? 0.1 : 0.19), mat, out * h * 0.74, Math.cos(a) * ri * 0.52, Math.sin(a) * ri * 0.52, 4);
    sp.rotation.x = a; g.add(sp);
  }
  g.add(soft(w * 0.3, r * 0.3, r * 0.3, mat, out * h * 0.74, 0, 0, 2.4));
  g.position.set(x, r, z);
  return g;
}
/* Wheel arches: a round hole in the painted body (cut while drawing, so its edge is a true circle),
   a dark tunnel behind it and a slim rounded lip. arches: [[z, y, radius], ...] */
function cutArches(mat, arches) {
  const a = arches.map((q) => new THREE.Vector3(q[0], q[1], q[2]));
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.arches = { value: a };
    sh.vertexShader = "varying vec3 vBody;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvBody = position;");
    sh.fragmentShader = "varying vec3 vBody;\nuniform vec3 arches[2];\n" + sh.fragmentShader.replace("#include <clipping_planes_fragment>",
      "#include <clipping_planes_fragment>\nfor (int i = 0; i < 2; i++) if (abs(vBody.x) > 0.3 && distance(vBody.zy, arches[i].xy) < arches[i].z) discard;");
  };
  mat.customProgramCacheKey = () => "arches";
  return mat;
}
function archParts(S, M, [az, ay, r], lipMat, lipR) {
  const g = new THREE.Group(), n = HI ? 48 : 28, a0 = -0.42, a1 = Math.PI + 0.42;
  both((s) => {
    const P = [], I = [], lip = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * i / n, z = az + Math.cos(a) * r, y = ay + Math.sin(a) * r, x = S.sideX(y, z);
      if (x > 0) lip.push([s * (x + lipR * 0.15), y, z]);
      P.push(s * Math.max(0.35, x - 0.006), y, z, s * 0.35, y, z);
      if (i < n) I.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    }
    g.add(meshOf(P, I, M.well));
    if (lip.length > 3) g.add(tube(lip, lipR, lipMat, 40));
    const back = new THREE.Mesh(new THREE.CircleGeometry(r, 32, a0, a1 - a0), M.well);
    back.rotation.y = Math.PI / 2; back.position.set(s * 0.36, ay, az); g.add(back);
  });
  return g;
}
// Door lines, handles and mirrors, on both sides
function sideParts(S, M, o) {
  const g = new THREE.Group();
  o.seams.forEach(([zt, zb, y0, y1]) => g.add(...pair(S, "side", [[zb - 0.007, y0], [zb + 0.007, y0], [zt + 0.007, y1], [zt - 0.007, y1]], 14, M.seam, 0.003)));
  o.handles.forEach(([z, y]) => both((s) => g.add(soft(0.035, 0.032, 0.17, o.handle || M.paint, s * (S.sideX(y, z) + 0.008), y, z, 3))));
  const [mx, my, mz] = o.mirror;
  both((s) => {
    const m = soft(0.2, 0.13, 0.12, o.mirrorMat || M.paint, s * mx, my, mz, 2.8);
    m.rotation.y = -s * 0.2;
    const arm = soft(0.16, 0.035, 0.05, M.black, s * (mx - 0.12), my - 0.05, mz + 0.01, 3);
    const face = soft(0.15, 0.09, 0.02, M.glass, s * mx, my, mz + 0.055, 3); face.rotation.y = -s * 0.2;
    g.add(m, arm, face);
  });
  return g;
}
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/* ---------- Saloon car (four doors, smooth arched roof) ---------- */
function buildCar(M) {
  const g = new THREE.Group(), R = 0.35, fa = -1.38, ra = 1.34;
  const arches = [[fa, 0.35, 0.425], [ra, 0.35, 0.425]];
  const S = body({ z0: -2.3, z1: 2.32, plan: 5, nose: 4.4, up: 3.6, down: 4.6,
    half: [[-2.3, 0.86], [-1.4, 0.91], [0, 0.905], [1.3, 0.925], [2.3, 0.88]],
    top: [[-2.3, 0.78], [-1.7, 0.89], [-0.9, 0.98], [0.5, 1.0], [1.7, 1.03], [2.32, 1.0]],
    mid: [[-2.3, 0.56], [0, 0.6], [2.3, 0.64]], low: 0.23 });
  const T = body({ z0: -1.28, z1: 1.98, plan: 5, nose: 20, up: 2.7, down: 3, half: [[-1.28, 0.7], [-0.4, 0.78], [0.8, 0.78], [1.98, 0.66]],
    top: [[-1.28, 0.86], [-0.85, 1.12], [-0.35, 1.37], [0.1, 1.455], [0.55, 1.455], [1.1, 1.34], [1.6, 1.13], [1.98, 0.92]], mid: 0.86, low: 0.6 });
  g.add(S.mesh(cutArches(M.skin, arches)), T.mesh(M.paint));
  g.add(floor(M, 1.62, 3.5, 0.24));
  // Glass
  g.add(piece(T, "front", [[-0.66, 1.0], [0.66, 1.0], [0.5, 1.35], [-0.5, 1.35]], 6, M.glass));
  g.add(piece(T, "back", [[-0.62, 1.07], [0.62, 1.07], [0.46, 1.345], [-0.46, 1.345]], 6, M.glass));
  g.add(...pair(T, "side", [[-0.72, 1.01], [0.2, 1.02], [0.2, 1.34], [-0.2, 1.33]], 7, M.glass));
  g.add(...pair(T, "side", [[0.27, 1.02], [1.3, 1.05], [0.88, 1.31], [0.27, 1.34]], 7, M.glass));
  // Lamps, grille, bumpers
  g.add(...pair(S, "front", [[0.42, 0.64], [0.8, 0.67], [0.78, 0.755], [0.42, 0.7]], 5, M.head));
  g.add(piece(S, "front", rect(-0.5, 0.33, 0.5, 0.5), 5, M.trim));
  g.add(...pair(S, "front", rect(0.6, 0.35, 0.76, 0.46), 4, M.trim));
  g.add(piece(S, "back", rect(-0.76, 0.8, 0.76, 0.87), 7, M.tail));
  g.add(piece(S, "back", rect(-0.62, 0.3, 0.62, 0.42), 5, M.trim));
  g.add(piece(S, "back", rect(-0.26, 0.54, 0.26, 0.67), 6, M.white));
  g.add(sideParts(S, M, { seams: [[-0.78, -0.72, 0.4, 0.93], [0.24, 0.24, 0.36, 0.95], [1.12, 0.98, 0.66, 0.95]], handles: [[0.08, 0.82], [0.96, 0.84]], mirror: [0.95, 1.03, -0.66] }));
  arches.forEach((a) => g.add(archParts(S, M, a, M.paint, 0.016)));
  both((s) => { g.add(wheel(M, R, 0.24, M.rim, s * 0.775, fa, s, 5), wheel(M, R, 0.24, M.rim, s * 0.785, ra, s, 5)); });
  g.userData.lamps = [[S, "front", [[0.52, 0.585], [0.79, 0.605], [0.79, 0.645], [0.52, 0.622]]], [S, "back", rect(0.62, 0.7, 0.82, 0.775)]];
  g.userData.corner = [0.8, 2.1];
  return g;
}
// The dark underside, hidden between the wheels
function floor(M, w, l, y) { return soft(w * 0.72, 0.16, l, M.black, 0, y + 0.02, 0, 7); }

/* ---------- SUV (tall, friendly box with big round corners, roof rails, spare wheel) ---------- */
function buildSuv(M) {
  const g = new THREE.Group(), R = 0.41, fa = -1.45, ra = 1.4;
  const arches = [[fa, 0.41, 0.5], [ra, 0.41, 0.5]];
  const S = body({ z0: -2.32, z1: 2.32, plan: 5, nose: 5, up: 4.6, down: 5, half: [[-2.32, 0.94], [0, 0.965], [2.32, 0.95]],
    top: [[-2.32, 1.1], [-1.4, 1.17], [-0.8, 1.2], [2.32, 1.22]], mid: 0.74, low: 0.34 });
  const T = body({ z0: -1.3, z1: 2.26, plan: 6, nose: 14, up: 4.4, down: 3, half: [[-1.3, 0.82], [-0.4, 0.87], [2.26, 0.86]],
    top: [[-1.3, 1.05], [-1.05, 1.32], [-0.72, 1.7], [-0.35, 1.86], [0.6, 1.9], [1.9, 1.86], [2.26, 1.8]], mid: 1.08, low: 0.8 });
  g.add(S.mesh(cutArches(M.skin, arches)), T.mesh(M.paint));
  g.add(floor(M, 1.7, 3.6, 0.36));
  g.add(piece(T, "front", [[-0.72, 1.23], [0.72, 1.23], [0.64, 1.69], [-0.64, 1.69]], 7, M.glass));
  g.add(piece(T, "back", [[-0.66, 1.34], [0.66, 1.34], [0.6, 1.7], [-0.6, 1.7]], 6, M.glass));
  g.add(...pair(T, "side", [[-0.86, 1.25], [0.1, 1.25], [0.1, 1.7], [-0.56, 1.7]], 7, M.glass));
  g.add(...pair(T, "side", [[0.18, 1.25], [1.06, 1.25], [1.06, 1.7], [0.18, 1.7]], 7, M.glass));
  g.add(...pair(T, "side", [[1.14, 1.28], [1.9, 1.3], [1.84, 1.67], [1.14, 1.7]], 6, M.glass));
  // Face: a dark band with two round lamps, soft bumpers
  g.add(piece(S, "front", rect(-0.78, 0.8, 0.78, 1.0), 6, M.trim));
  g.add(...pair(S, "front", rect(0.54, 0.815, 0.72, 0.985), 2.2, M.head, 0.016));
  g.add(soft(1.62, 0.24, 0.3, M.plastic, 0, 0.5, -2.2, 5), soft(1.62, 0.24, 0.3, M.plastic, 0, 0.5, 2.2, 5));
  g.add(soft(0.7, 0.07, 0.12, M.metal, 0, 0.46, -2.33, 4));
  g.add(...pair(S, "back", rect(0.68, 0.8, 0.8, 1.08), 4, M.tail));
  // Spare wheel in a soft cover
  const cover = turned([[0.36, -0.1], [0.37, 0.02], [0.33, 0.09], [0.22, 0.125], [0, 0.13]], M.paint); cover.rotation.y = -Math.PI / 2; cover.position.set(0, 0.98, 2.4);
  const hub = turned([[0.13, 0.09], [0.13, 0.115], [0.1, 0.14], [0, 0.145]], M.plastic); hub.rotation.y = -Math.PI / 2; hub.position.set(0, 0.98, 2.4);
  g.add(cover, hub);
  // Roof rails
  const roof = (x, z, up) => [x, T.hit([Math.abs(x), 4, z], [0, -1, 0], 4)[1] + up, z];
  both((s) => g.add(tube([roof(s * 0.62, -0.32, 0), roof(s * 0.62, -0.18, 0.055), roof(s * 0.62, 0.2, 0.065), roof(s * 0.62, 0.8, 0.065), roof(s * 0.62, 1.4, 0.065), roof(s * 0.62, 1.78, 0.055), roof(s * 0.62, 1.92, 0)], 0.024, M.black, 40)));
  g.add(sideParts(S, M, { seams: [[-0.84, -0.84, 0.5, 1.14], [0.14, 0.14, 0.44, 1.15], [1.1, 1.0, 0.86, 1.15]], handles: [[-0.02, 1.0], [0.94, 1.0]], mirror: [1.04, 1.28, -0.8], mirrorMat: M.black, handle: M.black }));
  arches.forEach((a) => g.add(archParts(S, M, a, M.plastic, 0.05)));
  both((s) => { g.add(wheel(M, R, 0.29, M.darkRim, s * 0.82, fa, s, 6), wheel(M, R, 0.29, M.darkRim, s * 0.82, ra, s, 6)); });
  g.userData.lamps = [[S, "front", rect(0.75, 0.83, 0.86, 0.97)], [S, "back", rect(0.68, 0.68, 0.8, 0.77)]];
  g.userData.corner = [0.85, 2.1];
  return g;
}

/* ---------- Sports car (low, long bonnet, round hips, sloping back) ---------- */
function buildSports(M) {
  const g = new THREE.Group(), R = 0.355, fa = -1.42, ra = 1.36;
  const arches = [[fa, 0.35, 0.405], [ra, 0.35, 0.415]];
  const S = body({ z0: -2.32, z1: 2.24, plan: 4, nose: 3.6, up: 3.5, down: 4.4, half: [[-2.32, 0.9], [-1.42, 0.945], [-0.2, 0.9], [1.35, 0.99], [2.24, 0.93]],
    top: [[-2.32, 0.68], [-1.42, 0.87], [-0.6, 0.9], [0.4, 0.9], [1.35, 0.98], [2.24, 0.95]], mid: [[-2.3, 0.45], [0, 0.5], [2.2, 0.58]], low: 0.17 });
  const T = body({ z0: -1.05, z1: 2.05, plan: 4, nose: 20, up: 2.35, down: 3, half: [[-1.05, 0.68], [-0.1, 0.76], [0.8, 0.72], [2.05, 0.5]],
    top: [[-1.05, 0.74], [-0.6, 1.0], [-0.1, 1.2], [0.3, 1.27], [0.7, 1.25], [1.3, 1.1], [2.05, 0.84]], mid: 0.76, low: 0.5 });
  g.add(S.mesh(cutArches(M.skin, arches)), T.mesh(M.paint));
  g.add(floor(M, 1.6, 3.3, 0.18));
  g.add(piece(T, "front", [[-0.62, 0.9], [0.62, 0.9], [0.44, 1.17], [-0.44, 1.17]], 6, M.glass));
  g.add(piece(T, "top", [[-0.36, 0.78], [0.36, 0.78], [0.3, 1.55], [-0.3, 1.55]], 5, M.glass));
  g.add(...pair(T, "side", [[-0.5, 0.92], [0.98, 0.98], [0.66, 1.13], [0.0, 1.16]], 4.5, M.glass));
  g.add(...pair(S, "front", [[0.42, 0.52], [0.8, 0.58], [0.74, 0.655], [0.44, 0.585]], 4, M.head));
  g.add(piece(S, "front", rect(-0.46, 0.25, 0.46, 0.4), 4, M.trim));
  g.add(...pair(S, "front", [[0.58, 0.26], [0.78, 0.28], [0.76, 0.42], [0.6, 0.38]], 4, M.trim));
  g.add(piece(S, "back", rect(-0.78, 0.76, 0.78, 0.82), 6, M.tail));
  g.add(piece(S, "back", rect(-0.62, 0.25, 0.62, 0.42), 5, M.trim));
  both((s) => { const p = turned([[0.035, -0.06], [0.05, -0.05], [0.055, 0.05], [0.045, 0.07]], M.metal); p.material.side = THREE.DoubleSide; p.rotation.y = -Math.PI / 2; p.position.set(s * 0.42, 0.36, S.hit([s * 0.42, 0.36, 4], [0, 0, -1], 4)[2] - 0.01); g.add(p); });
  g.add(...pair(S, "side", [[0.62, 0.52], [0.9, 0.56], [0.86, 0.76], [0.7, 0.74]], 4, M.trim));                 // side air intake
  // A slim, soft lip at the back
  const lipAt = (x, z) => [x, S.hit([x, 3, z], [0, -1, 0], 3)[1] + 0.012, z];
  g.add(tube([lipAt(-0.72, 1.9), lipAt(-0.4, 2.0), lipAt(0, 2.03), lipAt(0.4, 2.0), lipAt(0.72, 1.9)], 0.028, M.paint, 30));
  g.add(sideParts(S, M, { seams: [[-0.62, -0.7, 0.34, 0.78], [0.5, 0.42, 0.34, 0.82]], handles: [[0.3, 0.72]], mirror: [0.93, 0.93, -0.5] }));
  arches.forEach((a) => g.add(archParts(S, M, a, M.paint, 0.016)));
  both((s) => { g.add(wheel(M, R, 0.27, M.darkRim, s * 0.79, fa, s, 10), wheel(M, R, 0.3, M.darkRim, s * 0.82, ra, s, 10)); });
  g.userData.lamps = [[S, "front", [[0.54, 0.475], [0.79, 0.505], [0.79, 0.548], [0.54, 0.513]]], [S, "back", rect(0.58, 0.65, 0.78, 0.72)]];
  g.userData.corner = [0.85, 2.05];
  return g;
}

/* ---------- Motorbike (smooth tank and fairing, slim tail) ---------- */
function bikeWheel(M, r, w, z) {
  const g = new THREE.Group();
  const add = (R, t, mat, sx) => { const m = new THREE.Mesh(new THREE.TorusGeometry(R, t, HI ? 20 : 8, HI ? 80 : 32), mat); m.rotation.y = Math.PI / 2; m.scale.z = sx || 1; g.add(m); };
  add(r - w * 0.5, w * 0.5, M.tyre);
  add(r - w * 1.02, w * 0.17, M.rim, 1.8);
  for (let i = 0; i < 5; i++) {
    const a = 2 * Math.PI * i / 5, l = r - w * 1.0, sp = soft(0.035, l, 0.045, M.rim, 0, Math.cos(a) * l * 0.5, Math.sin(a) * l * 0.5, 3);
    sp.rotation.x = a; g.add(sp);
  }
  both((s) => { const d = turned([[0.07, 0], [0.09, 0.006], [0.135, 0.006], [0.145, 0]], M.metal); d.material.side = THREE.DoubleSide; d.position.x = s * 0.05; g.add(d); });
  g.add(soft(0.15, 0.09, 0.09, M.black, 0, 0, 0, 2.6));
  g.position.set(0, r, z);
  return g;
}
function buildMoto(M) {
  const g = new THREE.Group(), zf = -0.76, zr = 0.72;
  g.add(bikeWheel(M, 0.34, 0.13, zf), bikeWheel(M, 0.34, 0.18, zr));
  // Front end: gold forks, a mudguard that follows the wheel
  both((s) => {
    g.add(tube([[s * 0.105, 0.34, zf], [s * 0.105, 0.72, zf + 0.17]], 0.03, M.black, 4), tube([[s * 0.105, 0.66, zf + 0.145], [s * 0.105, 1.02, zf + 0.31]], 0.026, M.gold, 4));
    g.add(tube([[s * 0.11, 0.34, zr], [s * 0.12, 0.42, 0.38], [s * 0.1, 0.5, 0.18]], 0.035, M.metal, 14));            // swingarm
  });
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.07, HI ? 16 : 10, 40, 1.9), M.paint);
  guard.rotation.set(0, Math.PI / 2, 0); guard.scale.set(1.08, 1.08, 1.05); guard.rotation.order = "YXZ"; guard.rotation.z = 0.35;
  guard.position.set(0, 0.36, zf); g.add(guard);
  // Engine and frame
  g.add(soft(0.36, 0.34, 0.46, M.plastic, 0, 0.47, 0.02, 3.6), soft(0.44, 0.17, 0.24, M.metal, 0, 0.42, 0.06, 2.6), soft(0.3, 0.26, 0.26, M.black, 0, 0.62, -0.2, 3.4));
  both((s) => g.add(tube([[s * 0.12, 0.98, -0.42], [s * 0.2, 0.82, -0.2], [s * 0.2, 0.66, 0.12], [s * 0.15, 0.5, 0.28]], 0.028, M.black, 20)));
  // Belly and side fairing in one curved shell
  const F = body({ z0: -0.68, z1: 0.36, plan: 2.4, nose: 2.2, up: 2.6, down: 2.6, half: [[-0.68, 0.17], [-0.3, 0.235], [0.36, 0.16]],
    top: [[-0.68, 1.02], [-0.3, 0.9], [0.36, 0.6]], mid: [[-0.68, 0.82], [0.36, 0.4]], low: [[-0.68, 0.66], [-0.2, 0.33], [0.36, 0.24]] });
  g.add(F.mesh(M.paint));
  g.add(...pair(F, "side", [[-0.3, 0.52], [0.05, 0.44], [0.02, 0.6], [-0.26, 0.72]], 4, M.trim));
  // Nose with the headlight
  const N = body({ z0: -0.94, z1: -0.28, plan: 2.3, nose: 2.1, up: 2.3, down: 2.5, half: [[-0.94, 0.17], [-0.55, 0.23], [-0.28, 0.2]],
    top: [[-0.94, 1.02], [-0.55, 1.17], [-0.28, 1.14]], mid: [[-0.94, 0.93], [-0.28, 0.98]], low: 0.78 });
  g.add(N.mesh(M.paint));
  g.add(...pair(N, "front", [[0.025, 0.9], [0.15, 0.95], [0.14, 1.0], [0.025, 0.96]], 4, M.head));
  // Smoked screen, curved like the nose
  const V = body({ z0: -0.76, z1: -0.2, plan: 2.4, nose: 3, up: 2.2, down: 2.2, half: [[-0.76, 0.14], [-0.3, 0.19]], top: [[-0.76, 1.06], [-0.45, 1.3], [-0.2, 1.4]], mid: 1.0, low: 0.9 });
  g.add(piece(V, "front", [[-0.13, 1.1], [0.13, 1.1], [0.1, 1.34], [-0.1, 1.34]], 4, M.smoke, 0));
  // Tank, seat, tail
  const K = body({ z0: -0.42, z1: 0.24, plan: 2.7, nose: 2.4, up: 2.5, down: 3, half: [[-0.42, 0.17], [-0.12, 0.215], [0.24, 0.13]],
    top: [[-0.42, 1.06], [-0.14, 1.12], [0.24, 0.93]], mid: 0.92, low: 0.74 });
  g.add(K.mesh(M.paint));
  g.add(soft(0.09, 0.02, 0.09, M.black, 0, 1.108, -0.16, 2.4));                       // filler cap
  const Z = body({ z0: 0.08, z1: 0.76, plan: 3, nose: 2.6, up: 2.8, down: 3, half: [[0.08, 0.12], [0.4, 0.165], [0.76, 0.11]],
    top: [[0.08, 0.93], [0.3, 0.9], [0.5, 0.94], [0.76, 1.02]], mid: 0.87, low: 0.78 });
  g.add(Z.mesh(M.black));
  const B = body({ z0: 0.18, z1: 1.1, plan: 2.4, nose: 2.4, up: 2.6, down: 2.6, half: [[0.18, 0.14], [0.6, 0.15], [1.1, 0.09]],
    top: [[0.18, 0.86], [0.7, 0.96], [1.1, 1.06]], mid: [[0.18, 0.8], [1.1, 0.98]], low: [[0.18, 0.68], [1.1, 0.88]] });
  g.add(B.mesh(M.paint));
  g.add(piece(B, "back", rect(-0.075, 0.935, 0.075, 0.99), 4, M.tail));
  g.add(tube([[0, 0.84, 0.92], [0, 0.72, 1.08]], 0.022, M.black, 6), soft(0.18, 0.12, 0.02, M.white, 0, 0.7, 1.1, 5));
  // Handlebars, grips, mirrors
  both((s) => {
    g.add(tube([[s * 0.06, 1.08, -0.42], [s * 0.2, 1.12, -0.42], [s * 0.36, 1.1, -0.34]], 0.016, M.metal, 14), soft(0.13, 0.045, 0.045, M.black, s * 0.36, 1.1, -0.34, 3));
    g.add(tube([[s * 0.17, 1.12, -0.52], [s * 0.26, 1.24, -0.52]], 0.011, M.black, 6), soft(0.13, 0.075, 0.045, M.paint, s * 0.29, 1.265, -0.52, 2.6));
    g.add(soft(0.1, 0.025, 0.05, M.metal, s * 0.22, 0.46, 0.3, 3));
  });
  // Exhaust: a pipe sweeping into a soft can on the right
  g.add(tube([[0.12, 0.4, -0.2], [0.17, 0.27, 0.05], [0.2, 0.36, 0.42]], 0.03, M.metal, 22));
  const can = soft(0.13, 0.13, 0.46, M.metal, 0.215, 0.5, 0.66, 3); can.rotation.x = -0.42; g.add(can);
  const tip = soft(0.09, 0.09, 0.05, M.black, 0.215, 0.6, 0.87, 2.6); tip.rotation.x = -0.42; g.add(tip);
  g.userData.lamps = null;
  g.userData.corner = [0.32, 0.95];
  return g;
}

const BUILD = { car: buildCar, suv: buildSuv, sports: buildSports, moto: buildMoto };
// Real length in metres, for sizing on the map
export const LENGTH = { car: 4.62, suv: 4.85, sports: 4.56, moto: 2.2 };

// Soft shadow under the vehicle, the shape of the vehicle with blurred edges
function shadow(kind) {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 256;
  const x = c.getContext("2d");
  x.shadowColor = "rgba(0,0,0,0.62)"; x.shadowBlur = 26; x.shadowOffsetX = 300;      // only the blurred part lands on the canvas
  x.fillStyle = "#000";
  x.beginPath(); x.roundRect ? x.roundRect(28 - 300, 28, 72, 200, 30) : x.rect(28 - 300, 28, 72, 200); x.fill();
  x.fill();
  const tex = new THREE.CanvasTexture(c);
  const w = kind === "moto" ? 0.5 : kind === "suv" ? 1.95 : 1.85, l = LENGTH[kind] * 1.0;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 128 / 72, l * 256 / 200), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.02;
  m.renderOrder = -1;
  return m;
}

/* ---------- Turn signals ----------
   Amber lamps set into the front and back corners, plus a soft amber glow on the road beside them,
   so the blinking is easy to see from above. */
function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d"), gr = x.createRadialGradient(32, 32, 2, 32, 32, 31);
  gr.addColorStop(0, "rgba(255,150,0,1)"); gr.addColorStop(0.45, "rgba(255,140,0,0.75)"); gr.addColorStop(1, "rgba(255,130,0,0)");
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function addSignals(g) {
  const sig = { left: [], right: [] }, tex = glowTexture(), { lamps, corner } = g.userData, small = !lamps;
  ["left", "right"].forEach((sideName) => {
    const s = sideName === "right" ? 1 : -1;
    const lamp = new THREE.MeshStandardMaterial({ color: 0xc98a35, metalness: 0, roughness: 0.3, emissive: 0xffa31a, emissiveIntensity: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    const glow = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });   // amber on light and dark maps
    if (lamps) lamps.forEach(([S, from, quad]) => g.add(piece(S, from, quad.map(([a, b]) => [a * s, b]), 4, lamp, 0.01)));
    else g.add(soft(0.12, 0.045, 0.06, lamp, s * 0.27, 0.95, -0.6, 2.6), soft(0.12, 0.045, 0.06, lamp, s * 0.15, 0.93, 0.98, 2.6));
    [-1, 1].forEach((end) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(small ? 1.1 : 1.8, small ? 1.1 : 1.8), glow);
      m.rotation.x = -Math.PI / 2;
      m.position.set(s * (corner[0] + (small ? 0.05 : 0.25)), 0.04, end * corner[1]);
      m.renderOrder = 2;
      g.add(m);
    });
    sig[sideName] = { lamp, glow };
  });
  g.userData.signals = sig;
}
// side: "left" | "right" | "both" (hazard lights) | null. Blinks about 80 times a minute, like a real indicator.
export function setSignal(vehicle, side, now) {
  const sig = vehicle && vehicle.userData.signals;
  if (!sig) return;
  const on = !!side && (now % 750) < 420;
  ["left", "right"].forEach((n) => {
    const lit = on && (n === side || side === "both");
    sig[n].lamp.emissiveIntensity = lit ? 3 : 0;
    sig[n].glow.opacity = lit ? 0.9 : 0;
  });
}

// opts.detail: finer curves, for the close-up preview
export function buildVehicle(kind, color, night, opts) {
  const M = materials(color, night), g = new THREE.Group();
  M.skin = M.paint.clone();                                  // the body's own paint: it has holes for the wheels
  HI = !!(opts && opts.detail);
  const v = (BUILD[kind] || buildCar)(M);
  addSignals(v);
  HI = false;
  g.add(shadow(kind), v);
  g.userData.signals = v.userData.signals;
  return g;
}
export function dispose(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
  });
}

// A soft studio around the vehicle, for shiny paint and glass reflections
export function studio(renderer) {
  const env = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true }));
  const pos = sky.geometry.attributes.position, col = [];
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) / 10 + 1) / 2;                         // 0 bottom … 1 top
    const c = new THREE.Color(0x3a3f47).lerp(new THREE.Color(0xf4f7fb), Math.pow(t, 0.8));
    col.push(c.r, c.g, c.b);
  }
  sky.geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  env.add(sky);
  const panel = (w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
  };
  panel(8, 3, 0, 9, 0); panel(4, 6, 8, 3, -3); panel(4, 6, -8, 3, 3);
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.03);
  pm.dispose();
  dispose(env);
  return rt.texture;
}
export function lights(scene) {
  const hemi = new THREE.HemisphereLight(0xffffff, 0x50555c, 0.35);
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(-3, 8, -4);
  scene.add(hemi, sun);
  scene.environmentIntensity = 0.75;                        // strong colour: reflections without a white haze
  return { hemi, sun };
}

/* ---------- On the map ---------- */
// getPose() → { lng, lat, heading (degrees), kind, color, night, alt } or null to hide.
export function createMapLayer(getPose) {
  const ml = window.maplibregl;
  let renderer, scene, camera, env, current = null, key = "", map;
  const layer = {
    id: "avatar-3d",
    type: "custom",
    renderingMode: "3d",
    onAdd(m, gl) {
      map = m;
      camera = new THREE.Camera();
      scene = new THREE.Scene();
      layer.light = lights(scene);
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      renderer.toneMapping = THREE.NeutralToneMapping;
      renderer.toneMappingExposure = 1.05;
    },
    render(gl, args) {
      const p = getPose();
      if (!p || map.getZoom() < 13) return;
      if (!env) { env = studio(renderer); scene.environment = env; }
      const k = p.kind + p.color + (p.night ? "n" : "d");
      if (k !== key) {
        if (current) { scene.remove(current); dispose(current); }
        current = buildVehicle(p.kind, p.color, p.night);
        scene.add(current);
        key = k;
        layer.light.hemi.intensity = p.night ? 0.2 : 0.35;
        layer.light.sun.intensity = p.night ? 0.8 : 1.9;
      }
      // Same size on screen at any zoom: a car about 76 px long
      const mpp = 40075016.686 * Math.cos(p.lat * Math.PI / 180) / (512 * Math.pow(2, map.getZoom()));
      const want = (p.kind === "moto" ? 54 : 76) * mpp / LENGTH[p.kind];
      const mc = ml.MercatorCoordinate.fromLngLat([p.lng, p.lat], p.alt || 0);
      const s = mc.meterInMercatorCoordinateUnits() * Math.max(1, want);
      current.rotation.y = -p.heading * Math.PI / 180;
      setSignal(current, p.signal, performance.now());
      const l = new THREE.Matrix4().makeTranslation(mc.x, mc.y, mc.z)
        .scale(new THREE.Vector3(s, -s, s))
        .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      const main = args && args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args;
      // Tell the lighting where you're looking from: above and behind, as the map is tilted and turned.
      // Left at the car itself, every top surface would count as seen edge-on: grey mirrors, no paint.
      const tilt = map.getPitch() * Math.PI / 180, turn = map.getBearing() * Math.PI / 180, far = 60;
      camera.position.set(-Math.sin(turn) * Math.sin(tilt) * far, Math.cos(tilt) * far, Math.cos(turn) * Math.sin(tilt) * far);
      camera.projectionMatrix = new THREE.Matrix4().fromArray(main).multiply(l)
        .multiply(new THREE.Matrix4().makeTranslation(camera.position));
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      renderer.resetState();
      renderer.render(scene, camera);
      if (p.signal) map.triggerRepaint();                    // keep blinking
    },
    onRemove() {
      if (current) dispose(current);
      if (env) env.dispose();
      current = null; env = null; key = "";
    }
  };
  return layer;
}

/* ---------- Turning preview in the avatar picker ---------- */
export function createPreview(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.environment = studio(renderer);
  lights(scene);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  let current = null, kind = "car", raf = 0, angle = 0.7, last = 0, running = false;
  const still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function frame(t) {
    if (!running) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w && h && (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio()))) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (!still && last) angle += (t - last) / 1000 * 0.6;
    last = t;
    if (current) { current.rotation.y = angle; }
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }
  return {
    set(k, color) {
      kind = k;
      if (current) { scene.remove(current); dispose(current); }
      current = buildVehicle(k, color, false, { detail: true });
      const L = LENGTH[k] || 4.6, a = (canvas.clientWidth || 300) / (canvas.clientHeight || 120);
      const d = L * 1.55 * Math.max(1, 1.9 / a);
      camera.position.set(0, d * 0.55, d);
      camera.lookAt(0, k === "moto" ? 0.6 : 0.7, 0);
      scene.add(current);
    },
    start() { if (running) return; running = true; last = 0; raf = requestAnimationFrame(frame); },
    stop() { running = false; cancelAnimationFrame(raf); },
    destroy() { this.stop(); if (current) dispose(current); renderer.dispose(); }
  };
}
