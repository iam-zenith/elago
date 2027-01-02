/* ElaGo! space view
   When you zoom far out, the globe floats in real space as it is right now:
   - Stars: the brightest real stars at their true places, plus the Milky Way band, all turning
     with the Earth (from the current time).
   - Sun and Moon: their true directions now, calculated on this device. The Moon shows its real
     phase. Something behind the Earth is hidden by the globe, just like in space.
   - The International Space Station: its live position over the Earth (wheretheiss.at).
   - Asteroids: only when one is passing near the Earth these days (NASA's NeoWs list). Its place
     in the sky is calculated from NASA's orbit for it.
   Nothing here sends your location anywhere: the ISS and asteroid lists are the same for everyone. */

const RAD = Math.PI / 180;
const ISS_URL = "https://api.wheretheiss.at/v1/satellites/25544";
const NEO_KEY = "DEMO_KEY";          // NASA's free public key: no account needed, about 30 lookups an hour
const NEO_URL = "https://api.nasa.gov/neo/rest/v1/";

/* ---------- Time and the turning Earth ---------- */
const julian = (ms) => ms / 86400000 + 2440587.5;
// Greenwich sidereal angle: how far the Earth has turned under the stars
const gmst = (jd) => ((280.46061837 + 360.98564736629 * (jd - 2451545)) % 360 + 360) % 360 * RAD;
// A direction in the sky (right ascension, declination, radians) → x, y, z fixed to the Earth
function skyToEarth(ra, dec, theta) {
  const h = ra - theta, c = Math.cos(dec);
  return [c * Math.cos(h), c * Math.sin(h), Math.sin(dec)];
}
const OBLIQ = 23.4393 * RAD;
function eclToEq(x, y, z) {
  return [x, y * Math.cos(OBLIQ) - z * Math.sin(OBLIQ), y * Math.sin(OBLIQ) + z * Math.cos(OBLIQ)];
}
function vecToRaDec(v) {
  const r = Math.hypot(v[0], v[1], v[2]);
  return { ra: Math.atan2(v[1], v[0]), dec: Math.asin(v[2] / r), r };
}

/* ---------- Sun (about 0.01° accurate) ---------- */
function sunNow(jd) {
  const n = jd - 2451545;
  const g = (357.528 + 0.9856003 * n) * RAD;
  const lambda = (280.460 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD;
  const R = 1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g);      // in au
  const eq = eclToEq(Math.cos(lambda), Math.sin(lambda), 0);
  return { lambda, R, ...vecToRaDec(eq) };
}

/* ---------- Moon (a few arc-minutes accurate) ---------- */
function moonNow(jd) {
  const T = (jd - 2451545) / 36525, s = (deg) => Math.sin(deg * RAD);
  const L0 = 218.31617 + 481267.88088 * T, l = 134.96292 + 477198.86753 * T, ls = 357.52543 + 35999.04944 * T;
  const F = 93.27283 + 483202.01873 * T, D = 297.85027 + 445267.11135 * T;
  const dL = 22640 * s(l) - 4586 * s(l - 2 * D) + 2370 * s(2 * D) + 769 * s(2 * l) - 668 * s(ls) - 412 * s(2 * F)
    - 212 * s(2 * l - 2 * D) - 206 * s(l + ls - 2 * D) + 192 * s(l + 2 * D) - 165 * s(ls - 2 * D) - 125 * s(D)
    - 110 * s(l + ls) + 148 * s(l - ls) - 55 * s(2 * F - 2 * D);
  const S = F + (dL + 412 * s(2 * F) + 541 * s(ls)) / 3600, h = F - 2 * D;
  const N = -526 * s(h) + 44 * s(l + h) - 31 * s(-l + h) - 23 * s(ls + h) + 11 * s(-ls + h) - 25 * s(-2 * l + F) + 21 * s(-l + F);
  const lam = (L0 + dL / 3600) * RAD, beta = (18520 * s(S) + N) / 3600 * RAD;
  const eq = eclToEq(Math.cos(beta) * Math.cos(lam), Math.cos(beta) * Math.sin(lam), Math.sin(beta));
  return vecToRaDec(eq);
}

/* ---------- The brightest real stars: [name, RA hours, Dec degrees, magnitude, colour] ---------- */
const STARS = [
  ["Sirius", 6.752, -16.72, -1.46, "#cfe0ff"], ["Canopus", 6.399, -52.70, -0.74, "#fff8e8"], ["Arcturus", 14.261, 19.18, -0.05, "#ffd9a0"],
  ["Rigil Kentaurus", 14.660, -60.83, -0.27, "#fff1d0"], ["Vega", 18.616, 38.78, 0.03, "#dfe8ff"], ["Capella", 5.278, 46.00, 0.08, "#fff1c8"],
  ["Rigel", 5.242, -8.20, 0.13, "#c8d8ff"], ["Procyon", 7.655, 5.22, 0.34, "#fff6e6"], ["Achernar", 1.629, -57.24, 0.46, "#c8d8ff"],
  ["Betelgeuse", 5.919, 7.41, 0.50, "#ffb27a"], ["Hadar", 14.064, -60.37, 0.61, "#c8d8ff"], ["Altair", 19.846, 8.87, 0.76, "#f2f4ff"],
  ["Acrux", 12.443, -63.10, 0.76, "#c8d8ff"], ["Aldebaran", 4.599, 16.51, 0.86, "#ffbf86"], ["Antares", 16.490, -26.43, 0.96, "#ff9f70"],
  ["Spica", 13.420, -11.16, 0.97, "#c4d4ff"], ["Pollux", 7.755, 28.03, 1.14, "#ffd7a0"], ["Fomalhaut", 22.961, -29.62, 1.16, "#f0f4ff"],
  ["Deneb", 20.690, 45.28, 1.25, "#f4f6ff"], ["Mimosa", 12.795, -59.69, 1.25, "#c8d8ff"], ["Regulus", 10.140, 11.97, 1.35, "#dfe6ff"],
  ["Adhara", 6.977, -28.97, 1.50, "#cddcff"], ["Castor", 7.577, 31.89, 1.58, "#f0f4ff"], ["Shaula", 17.560, -37.10, 1.62, "#c8d8ff"],
  ["Gacrux", 12.519, -57.11, 1.63, "#ffb27a"], ["Bellatrix", 5.419, 6.35, 1.64, "#cddcff"], ["Elnath", 5.438, 28.61, 1.65, "#dfe6ff"],
  ["Miaplacidus", 9.220, -69.72, 1.67, "#f4f6ff"], ["Alnilam", 5.604, -1.20, 1.69, "#c8d8ff"], ["Alnair", 22.137, -46.96, 1.73, "#d4e0ff"],
  ["Alnitak", 5.679, -1.94, 1.77, "#c8d8ff"], ["Alioth", 12.900, 55.96, 1.77, "#f0f4ff"], ["Dubhe", 11.062, 61.75, 1.79, "#ffd9a0"],
  ["Mirfak", 3.405, 49.86, 1.79, "#fff1d0"], ["Wezen", 7.140, -26.39, 1.83, "#fff1d0"], ["Sargas", 17.622, -43.00, 1.86, "#fff1d0"],
  ["Kaus Australis", 18.403, -34.38, 1.85, "#dfe6ff"], ["Avior", 8.375, -59.51, 1.86, "#ffcf9a"], ["Alkaid", 13.792, 49.31, 1.86, "#c8d8ff"],
  ["Menkalinan", 5.992, 44.95, 1.90, "#f0f4ff"], ["Atria", 16.811, -69.03, 1.91, "#ffbf86"], ["Alhena", 6.629, 16.40, 1.92, "#f0f4ff"],
  ["Peacock", 20.427, -56.74, 1.94, "#c8d8ff"], ["Alsephina", 8.745, -54.71, 1.96, "#f0f4ff"], ["Mirzam", 6.378, -17.96, 1.98, "#c8d8ff"],
  ["Alphard", 9.460, -8.66, 1.98, "#ffbf86"], ["Polaris", 2.530, 89.26, 1.98, "#fff1d0"], ["Hamal", 2.120, 23.46, 2.00, "#ffcf9a"],
  ["Algieba", 10.333, 19.84, 2.08, "#ffcf9a"], ["Diphda", 0.727, -17.99, 2.04, "#ffcf9a"], ["Nunki", 18.921, -26.30, 2.05, "#c8d8ff"],
  ["Menkent", 14.111, -36.37, 2.06, "#ffcf9a"], ["Mirach", 1.162, 35.62, 2.05, "#ffb27a"], ["Alpheratz", 0.140, 29.09, 2.06, "#dfe6ff"],
  ["Rasalhague", 17.582, 12.56, 2.08, "#f4f6ff"], ["Kochab", 14.845, 74.16, 2.08, "#ffbf86"], ["Saiph", 5.796, -9.67, 2.09, "#c8d8ff"],
  ["Denebola", 11.818, 14.57, 2.14, "#f4f6ff"], ["Algol", 3.136, 40.96, 2.12, "#dfe6ff"], ["Mintaka", 5.533, -0.30, 2.23, "#c8d8ff"],
  ["Merak", 11.031, 56.38, 2.37, "#f4f6ff"], ["Phecda", 11.897, 53.69, 2.44, "#f4f6ff"], ["Megrez", 12.257, 57.03, 3.31, "#f4f6ff"],
  ["Mizar", 13.399, 54.93, 2.23, "#f4f6ff"], ["Schedar", 0.675, 56.54, 2.24, "#ffcf9a"], ["Caph", 0.153, 59.15, 2.28, "#f4f6ff"],
  ["Ruchbah", 1.430, 60.24, 2.68, "#f4f6ff"], ["Navi", 0.945, 60.72, 2.47, "#c8d8ff"], ["Segin", 1.906, 63.67, 3.37, "#c8d8ff"],
  ["Dschubba", 16.006, -22.62, 2.29, "#c8d8ff"], ["Larawag", 16.836, -34.29, 2.29, "#ffcf9a"], ["Sabik", 17.173, -15.72, 2.43, "#f4f6ff"],
  ["Enif", 21.736, 9.88, 2.39, "#ffbf86"], ["Markab", 23.079, 15.21, 2.48, "#f4f6ff"], ["Scheat", 23.063, 28.08, 2.42, "#ffb27a"],
  ["Algenib", 0.221, 15.18, 2.83, "#c8d8ff"], ["Sadr", 20.371, 40.26, 2.23, "#fff1d0"], ["Albireo", 19.512, 27.96, 3.05, "#ffcf9a"],
  ["Gienah", 20.770, 33.97, 2.48, "#ffcf9a"], ["Zubeneschamali", 15.283, -9.38, 2.61, "#c8d8ff"], ["Unukalhai", 15.738, 6.43, 2.63, "#ffcf9a"]
];

/* ---------- Faint stars and the Milky Way, made once (same sky every time) ---------- */
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// Galactic → equatorial (J2000)
const G2E = [[-0.0548755604, -0.8734370902, -0.4838350155], [0.4941094279, -0.4448296300, 0.7469822445], [-0.8676661490, -0.1980763734, 0.4559837762]];
function galToRaDec(l, b) {
  const g = [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
  const e = [0, 1, 2].map((i) => G2E[i][0] * g[0] + G2E[i][1] * g[1] + G2E[i][2] * g[2]);
  return vecToRaDec(e);
}
function makeSky() {
  const r = rng(20261227), gauss = () => { let u = 0; for (let i = 0; i < 6; i++) u += r(); return u - 3; };
  const faint = [], glow = [];
  for (let i = 0; i < 1900; i++) {
    let ra, dec;
    if (r() < 0.62) {                                      // crowded towards the Milky Way
      const l = r() * 2 * Math.PI, near = Math.cos(l) > 0.85;
      ({ ra, dec } = galToRaDec(l, gauss() * (near ? 9 : 6) * RAD));
    } else { ra = r() * 2 * Math.PI; dec = Math.asin(r() * 2 - 1); }
    faint.push({ ra, dec, a: 0.18 + r() * 0.5, s: 0.45 + r() * 0.6, warm: r() < 0.2 });
  }
  for (let i = 0; i < 220; i++) {                          // soft glow along the band, brightest towards the centre (Sagittarius)
    const l = (r() < 0.35 ? gauss() * 22 : r() * 360) * RAD, b = gauss() * 3.2 * RAD;
    const { ra, dec } = galToRaDec(l, b);
    const centre = Math.max(0, Math.cos(l));
    glow.push({ ra, dec, size: (3 + r() * 4 + centre * 3) * RAD, a: 0.022 + r() * 0.02 + centre * 0.028, warm: centre > 0.6 });
  }
  return { faint, glow };
}

/* ---------- Asteroids: where one is now, from its orbit ---------- */
function asteroidNow(el, jd, sun) {
  const n = el.n * RAD, M = (el.M * RAD + n * (jd - el.epoch)) % (2 * Math.PI);
  let E = M;
  for (let k = 0; k < 30; k++) { const d = (E - el.e * Math.sin(E) - M) / (1 - el.e * Math.cos(E)); E -= d; if (Math.abs(d) < 1e-12) break; }
  const xp = el.a * (Math.cos(E) - el.e), yp = el.a * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
  const O = el.node * RAD, w = el.peri * RAD, i = el.i * RAD;
  const P = [Math.cos(w) * Math.cos(O) - Math.sin(w) * Math.sin(O) * Math.cos(i), Math.cos(w) * Math.sin(O) + Math.sin(w) * Math.cos(O) * Math.cos(i), Math.sin(w) * Math.sin(i)];
  const Q = [-Math.sin(w) * Math.cos(O) - Math.cos(w) * Math.sin(O) * Math.cos(i), -Math.sin(w) * Math.sin(O) + Math.cos(w) * Math.cos(O) * Math.cos(i), Math.cos(w) * Math.sin(i)];
  const helio = [0, 1, 2].map((k) => xp * P[k] + yp * Q[k]);
  const earth = [-sun.R * Math.cos(sun.lambda), -sun.R * Math.sin(sun.lambda), 0];
  const geo = [helio[0] - earth[0], helio[1] - earth[1], helio[2] - earth[2]];
  return vecToRaDec(eclToEq(geo[0], geo[1], geo[2]));     // r in au
}

/* ---------- The view ---------- */
export function startSpace(map, opts) {
  const tr = opts.tr || ((s) => s), store = opts.store;
  const canvas = document.createElement("canvas");
  canvas.className = "space-sky";
  canvas.setAttribute("aria-hidden", "true");
  map.getContainer().insertBefore(canvas, map.getContainer().firstChild);
  const ctx = canvas.getContext("2d");
  const sky = makeSky();
  const sprite = document.createElement("canvas");             // one soft round glow, reused for the Milky Way and the Sun
  sprite.width = sprite.height = 64;
  { const g = sprite.getContext("2d"), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)"); grad.addColorStop(0.35, "rgba(255,255,255,0.45)"); grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64); }
  const haze = document.createElement("canvas");             // the Milky Way's faint, bluish haze
  haze.width = haze.height = 64;
  { const g = haze.getContext("2d"), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(200,212,255,1)"); grad.addColorStop(0.5, "rgba(170,185,235,0.4)"); grad.addColorStop(1, "rgba(150,165,220,0)");
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64); }
  let iss = null, issTimer = 0, neo = null, neoAsked = false, shown = false, queued = false, tick = 0;

  // How visible space is at this zoom: full when far out, gone once the map is flat
  const amount = () => {
    if (map.getProjection && map.getProjection() && map.getProjection().type !== "globe") return 0;
    const z = map.getZoom();
    return z <= 3.2 ? 1 : z >= 5.2 ? 0 : (5.2 - z) / 2;
  };

  // The camera: which way it looks, from the map's centre, bearing and tilt
  function camera() {
    const c = map.getCenter(), lam = c.lng * RAD, phi = c.lat * RAD, b = map.getBearing() * RAD, p = map.getPitch() * RAD;
    const U = [Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi)];
    const E = [-Math.sin(lam), Math.cos(lam), 0];
    const N = [-Math.sin(phi) * Math.cos(lam), -Math.sin(phi) * Math.sin(lam), Math.cos(phi)];
    const G = [0, 1, 2].map((i) => N[i] * Math.cos(b) + E[i] * Math.sin(b));       // "up the screen", along the ground
    const R = [0, 1, 2].map((i) => E[i] * Math.cos(b) - N[i] * Math.sin(b));
    const F = [0, 1, 2].map((i) => -U[i] * Math.cos(p) + G[i] * Math.sin(p));      // where the camera looks
    const V = [0, 1, 2].map((i) => U[i] * Math.sin(p) + G[i] * Math.cos(p));       // the camera's up
    const fov = (map.getVerticalFieldOfView ? map.getVerticalFieldOfView() : 36.87) * RAD;
    const h = map.getContainer().clientHeight;
    const pp = map.transform && map.transform.centerPoint ? map.transform.centerPoint : map.project(c);
    return { F, R, V, f: (h / 2) / Math.tan(fov / 2), cx: pp.x, cy: pp.y };
  }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function project(cam, d) {
    const z = dot(d, cam.F);
    if (z <= 0.02) return null;
    return { x: cam.cx + cam.f * dot(d, cam.R) / z, y: cam.cy - cam.f * dot(d, cam.V) / z, z };
  }

  function draw() {
    queued = false;
    const k = amount();
    const want = k > 0.01;
    if (want !== shown) { shown = want; canvas.style.display = want ? "block" : "none"; if (want) refreshLive(); }
    setIssLayer(want);
    setDayNight(want);
    setOverSpace(want);
    if (!want) return;
    canvas.style.opacity = String(k);
    const w = map.getContainer().clientWidth, h = map.getContainer().clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Deep space
    const bg = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, Math.max(w, h) * 0.8);
    bg.addColorStop(0, "#0b1222"); bg.addColorStop(1, "#020409");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

    const now = Date.now(), jd = julian(now), theta = gmst(jd), cam = camera();
    const at = (ra, dec) => project(cam, skyToEarth(ra, dec, theta));
    // Milky Way glow
    ctx.globalCompositeOperation = "lighter";
    for (const g of sky.glow) {
      const p = at(g.ra, g.dec);
      if (!p) continue;
      const s = cam.f * g.size / p.z;
      if (p.x < -s || p.y < -s || p.x > w + s || p.y > h + s) continue;
      ctx.globalAlpha = g.a;
      ctx.drawImage(haze, p.x - s, p.y - s, s * 2, s * 2);
      if (g.warm) { ctx.globalAlpha = g.a * 0.5; ctx.drawImage(sprite, p.x - s * 0.5, p.y - s * 0.5, s, s); }
    }
    // Faint stars
    for (const s of sky.faint) {
      const p = at(s.ra, s.dec);
      if (!p || p.x < 0 || p.y < 0 || p.x > w || p.y > h) continue;
      ctx.globalAlpha = s.a;
      ctx.fillStyle = s.warm ? "#ffe2c0" : "#dfe8ff";
      ctx.fillRect(p.x, p.y, s.s, s.s);
    }
    // Bright real stars
    for (const [, raH, decD, mag, colour] of STARS) {
      const p = at(raH * 15 * RAD, decD * RAD);
      if (!p || p.x < -4 || p.y < -4 || p.x > w + 4 || p.y > h + 4) continue;
      const rad = Math.max(0.7, 2.3 - 0.42 * mag);
      ctx.globalAlpha = Math.min(1, 1.05 - mag * 0.14);
      ctx.fillStyle = colour;
      ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, 7); ctx.fill();
      if (mag < 1) { ctx.globalAlpha = 0.25; ctx.drawImage(sprite, p.x - rad * 4, p.y - rad * 4, rad * 8, rad * 8); }
    }
    ctx.globalAlpha = 1;
    // The Sun: a bright disc with a wide glow (peeks round the Earth's edge when it's behind)
    const sun = sunNow(jd), sunDir = skyToEarth(sun.ra, sun.dec, theta), sp = project(cam, sunDir);
    if (sp) {
      ctx.globalAlpha = 0.4; ctx.drawImage(sprite, sp.x - 110, sp.y - 110, 220, 220);
      ctx.globalAlpha = 0.9; ctx.drawImage(sprite, sp.x - 45, sp.y - 45, 90, 90);
      ctx.globalAlpha = 1; ctx.fillStyle = "#fff8e6"; ctx.beginPath(); ctx.arc(sp.x, sp.y, 11, 0, 7); ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    if (sp) label(sp.x, sp.y + 22, tr("Sun"), "#ffe9b8");
    // The Moon with its real phase
    const moon = moonNow(jd), moonDir = skyToEarth(moon.ra, moon.dec, theta), mp = project(cam, moonDir);
    if (mp) {
      const cosE = Math.max(-1, Math.min(1, dot(moonDir, sunDir)));
      const lit = (1 - cosE) / 2;                              // 0 new … 1 full (from the elongation)
      const perp = [0, 1, 2].map((i) => sunDir[i] - cosE * moonDir[i]);
      const mp2 = project(cam, [0, 1, 2].map((i) => moonDir[i] + perp[i] * 0.01));
      const ang = mp2 ? Math.atan2(mp2.y - mp.y, mp2.x - mp.x) : 0;
      drawMoon(mp.x, mp.y, 15, lit, ang);
      label(mp.x, mp.y + 26, tr("Moon · {n}% lit", { n: Math.round(lit * 100) }), "#e4e8f0");
    }
    // Asteroids passing near the Earth these days
    if (neo) for (const a of neo) {
      const pos = asteroidNow(a.el, jd, sun);
      if (!(pos.r > 0) || pos.r > 0.2) continue;
      const p = at(pos.ra, pos.dec);
      if (!p || p.x < 0 || p.y < 0 || p.x > w || p.y > h) continue;
      ctx.fillStyle = "#c9b49a"; ctx.strokeStyle = "rgba(255,210,150,0.6)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, 4, 3, 0.6, 0, 7); ctx.fill(); ctx.stroke();
      label(p.x, p.y + 14, tr("{name} · {n}× the Moon's distance", { name: a.name, n: (pos.r / 0.00257).toFixed(pos.r < 0.0257 ? 1 : 0) }), "#f0d9b8");
    }
  }
  function label(x, y, text, colour) {
    ctx.font = "600 11px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(2,4,9,0.8)"; ctx.strokeText(text, x, y);
    ctx.fillStyle = colour; ctx.fillText(text, x, y);
  }
  function drawMoon(x, y, r, lit, ang) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    ctx.fillStyle = "#2a2f3a"; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();          // the dark part, faintly lit by the Earth
    if (lit > 0.01) {
      ctx.beginPath();
      ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);                                  // the sunlit half
      ctx.ellipse(0, 0, r * Math.abs(1 - 2 * lit), r, 0, Math.PI / 2, -Math.PI / 2, lit < 0.5);
      ctx.closePath();
      const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.2, 0, 0, r);
      g.addColorStop(0, "#f4f1e8"); g.addColorStop(1, "#c9c6bd");
      ctx.fillStyle = g; ctx.fill();
      ctx.save(); ctx.clip();                                                               // dark "seas"
      ctx.fillStyle = "rgba(120,120,125,0.35)";
      [[-0.2, -0.3, 0.32], [0.25, -0.1, 0.25], [0.05, 0.35, 0.22], [-0.4, 0.15, 0.18]].forEach(([a, b, s]) => { ctx.beginPath(); ctx.arc(a * r, b * r, s * r, 0, 7); ctx.fill(); });
      ctx.restore();
    }
    ctx.restore();
  }

  // The style itself is in (tiles may still be arriving, which is fine for our own layers)
  const styleReady = () => !!(map.style && map.style._loaded);

  /* ---------- Day and night on the globe, from where the Sun really is ---------- */
  // The night side is shaded pixel by pixel on the graphics chip, so daylight fades into night in one
  // smooth sweep (through twilight, until the Sun is 18° down) with no visible steps.
  // Then the edge: the map is drawn from flat pieces, and the sea's end a little before the land colour
  // under it, so a thin bright line used to shine out round the whole Earth. The outermost hair's breadth is
  // taken away here along the exact circle, softly, which also leaves the edge smooth instead of stepped.
  let normalLight = null, sunLight = null;
  const sunDirGlobe = [0, 0, 1];                               // MapLibre's globe axes, see setDayNight
  const LOOSE = 0.00065;                                       // how far inside the true edge those flat pieces can end (Earth's radius = 1)
  // The camera's place and its lines of sight (middle of the screen, and the steps to its right and top edge), from the map's own matrix
  function sight(M) {
    const row = (i) => [M[i], M[i + 4], M[i + 8], M[i + 12]], X = row(0), Y = row(1), W = row(3);
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const right = cross(Y, W), up = cross(W, X), ahead = cross(X, Y), det = dot(X, right), k = Math.sign(det) / Math.hypot(...ahead);
    return { eye: [0, 1, 2].map((i) => -(X[3] * right[i] + Y[3] * up[i] + W[3] * ahead[i]) / det),
             right: right.map((v) => v * k), up: up.map((v) => v * k), ahead: ahead.map((v) => v * k) };
  }
  // Is any of the edge on the screen? Not when all four corners look at the ground
  function edgeShown(s) {
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].some(([x, y]) => {
      const ray = [0, 1, 2].map((i) => s.ahead[i] + x * s.right[i] + y * s.up[i]), len = Math.hypot(...ray), to = -dot(s.eye, ray) / len;
      return to <= 0 || dot(s.eye, s.eye) - to * to > (1 - 3 * LOOSE) ** 2;
    });
  }
  const shade = {
    id: "space-shade", type: "custom", renderingMode: "2d",
    onAdd(m, gl) {
      const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
      const program = (what, src, names) => {
        const p = gl.createProgram();
        gl.attachShader(p, make(gl.VERTEX_SHADER, `#version 300 es
          in vec2 a_pos; uniform vec3 u_right, u_up, u_ahead; out highp vec3 v_ray;
          void main() { v_ray = u_ahead + a_pos.x * u_right + a_pos.y * u_up; gl_Position = vec4(a_pos, 0.0, 1.0); }`));
        gl.attachShader(p, make(gl.FRAGMENT_SHADER, `#version 300 es
          precision highp float;
          in highp vec3 v_ray; out vec4 o_color; uniform vec3 u_eye;
          ` + src));
        gl.bindAttribLocation(p, 0, "a_pos");
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(what + ":", gl.getProgramInfoLog(p)); return null; }
        const u = {}; ["u_right", "u_up", "u_ahead", "u_eye", ...names].forEach((n) => { u[n] = gl.getUniformLocation(p, n); });
        return { p, u };
      };
      this.shading = program("Space shading", `
        uniform vec3 u_sun; uniform float u_dark; uniform float u_amount;
        float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5; }
        void main() {
          vec3 ray = normalize(v_ray);
          float to = -dot(u_eye, ray);
          vec3 low = u_eye + ray * to;                              // where this line of sight passes closest to the Earth's middle
          float in_ = 1.0 - dot(low, low);
          if (to < 0.0 || in_ < 0.0) discard;                       // it misses the Earth
          vec3 n = low - ray * sqrt(in_);                           // the point it meets
          float away = length(u_eye);
          float edge = 1.0 - clamp((dot(n, u_eye) - 1.0) / (away - 1.0), 0.0, 1.0);   // 0 under the camera, 1 at the edge of the Earth
          float sun = dot(n, u_sun);                                // sine of the Sun's height
          float t = clamp((sun + 0.31) / 0.49, 0.0, 1.0);
          float day = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
          float night = (1.0 - day) * mix(0.62, 0.66, u_dark);
          float haze = pow(edge, 4.0) * day * mix(0.30, 0.26, u_dark);          // thin blue air at the sunlit edge
          float round_ = pow(edge, 2.0) * mix(0.10, 0.18, u_dark) * (1.0 - haze); // the ball curves away
          float lift = day * u_dark * 0.10;                                       // dark map: daylight is a little brighter
          vec4 c = vec4(mix(vec3(0.015, 0.05, 0.14), vec3(0.008, 0.028, 0.085), u_dark), 1.0) * (1.0 - (1.0 - night) * (1.0 - round_));
          vec4 l = vec4(vec3(0.42, 0.66, 0.95), 1.0) * min(1.0, haze + lift);
          c = l + c * (1.0 - l.a);
          c += c.a * grain(gl_FragCoord.xy) / 255.0;                // hides banding in the soft fade
          o_color = c * u_amount;
        }`, ["u_sun", "u_dark", "u_amount"]);
      this.trim = program("The globe's edge", `
        uniform float u_loose;
        void main() {
          vec3 ray = normalize(v_ray);
          float to = -dot(u_eye, ray), off = length(u_eye + ray * to);
          float px = length(vec2(dFdx(off), dFdy(off)));            // one pixel, in Earth radii
          float keep = to < 0.0 ? 0.0 : clamp((1.0 - u_loose - off) / px, 0.0, 1.0);
          if (keep >= 1.0) discard;
          o_color = vec4(0.0, 0.0, 0.0, 1.0 - keep);
        }`, ["u_loose"]);
      this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
      this.vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);      // one triangle over the whole screen
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
    },
    onRemove(m, gl) {
      for (const k of ["shading", "trim"]) if (this[k]) gl.deleteProgram(this[k].p);
      if (this.vao) { gl.deleteVertexArray(this.vao); gl.deleteBuffer(this.vb); }
    },
    render(gl, args) {
      const d = args.defaultProjectionData, k = amount();
      if (d.projectionTransition < 1) return;                       // the flat map
      const s = sight(d.mainMatrix);
      const paint = (g, more) => {
        gl.useProgram(g.p);
        gl.uniform3fv(g.u.u_right, s.right); gl.uniform3fv(g.u.u_up, s.up); gl.uniform3fv(g.u.u_ahead, s.ahead); gl.uniform3fv(g.u.u_eye, s.eye);
        more(g.u);
        gl.bindVertexArray(this.vao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null);
      };
      gl.disable(gl.CULL_FACE);
      if (this.shading && k > 0.01) paint(this.shading, (u) => {
        gl.uniform3fv(u.u_sun, sunDirGlobe);
        gl.uniform1f(u.u_dark, opts.isDark && opts.isDark() ? 1 : 0);
        gl.uniform1f(u.u_amount, k);
      });
      // Close up with 3D landscape on, the mountains on the horizon may stand out over the circle
      if (!this.trim || (k <= 0.01 && map.getTerrain && map.getTerrain()) || !edgeShown(s)) return;
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);                // takes away what is there (space shows through)
      paint(this.trim, (u) => gl.uniform1f(u.u_loose, LOOSE));
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  };
  // Is dark space showing round the Earth? Then the buttons over it need light text, in light mode too.
  let overSpace = false;
  function setOverSpace(on) {
    if (on) {
      const box = map.getContainer(), lat = Math.min(80, Math.abs(map.getCenter().lat));
      const r = 512 * Math.pow(2, map.getZoom()) / (2 * Math.PI * Math.cos(lat * RAD));
      on = r < Math.hypot(box.clientWidth, box.clientHeight) / 2 * (overSpace ? 1.06 : 1);
    }
    if (on === overSpace) return;
    overSpace = on;
    document.documentElement.classList.toggle("over-space", on);
  }
  function setDayNight(on) {
    if (!styleReady()) return;
    const jd = julian(Date.now()), sun = sunNow(jd), lonS = sun.ra - gmst(jd), latS = sun.dec;
    // 1) The glow round the globe: light it from the real Sun (only while zoomed out)
    if (map.setLight && map.getLight) {
      const cur = map.getLight() || {};
      if (on) {
        if (cur.anchor !== "map") normalLight = cur;
        // MapLibre's globe axes: x = east at 0°, y = north, z = out at 0°/0°; its light points the other way
        const S = [Math.sin(lonS) * Math.cos(latS), Math.sin(latS), Math.cos(lonS) * Math.cos(latS)];
        const polar = Math.acos(-S[2]) / RAD, az = ((Math.atan2(-S[1], -S[0]) / RAD - 90) % 360 + 360) % 360;
        const p = cur.position || [];
        if (cur.anchor !== "map" || Math.abs(p[1] - az) > 0.2 || Math.abs(p[2] - polar) > 0.2) {
          sunLight = { anchor: "map", color: "#ffffff", intensity: 0.4, position: [1.5, az, polar] };
          map.setLight(sunLight);
        }
      } else if (cur.anchor === "map" && normalLight) {
        map.setLight(normalLight);
      }
    }
    // 2) The dark side of the Earth (the shading above), under the names on the map
    sunDirGlobe[0] = Math.sin(lonS) * Math.cos(latS); sunDirGlobe[1] = Math.sin(latS); sunDirGlobe[2] = Math.cos(lonS) * Math.cos(latS);
    const horizon = map.getPitch() > 40 && map.getZoom() < 11;     // tilted: the Earth's edge shows close up too
    if (map.getLayer("space-shade") || !(on || horizon)) return;
    const firstLabel = (map.getStyle().layers || []).find((l) => l.type === "symbol");
    map.addLayer(shade, firstLabel ? firstLabel.id : undefined);
  }

  /* ---------- The ISS, live, as a dot on the globe ---------- */
  function setIssLayer(on) {
    if (!styleReady()) return;
    const data = { type: "FeatureCollection", features: on && iss ? [{ type: "Feature", properties: { name: "ISS" }, geometry: { type: "Point", coordinates: [iss.lon, iss.lat] } }] : [] };
    const src = map.getSource("space-iss");
    if (src) { src.setData(data); return; }
    if (!on || !iss) return;
    map.addSource("space-iss", { type: "geojson", data });
    map.addLayer({ id: "space-iss-glow", type: "circle", source: "space-iss", paint: { "circle-radius": 10, "circle-color": "#ffd54a", "circle-opacity": 0.25, "circle-blur": 0.6 } });
    map.addLayer({ id: "space-iss", type: "circle", source: "space-iss", paint: { "circle-radius": 4, "circle-color": "#ffd54a", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } });
    map.addLayer({ id: "space-iss-label", type: "symbol", source: "space-iss",
      layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-offset": [0, 1.3], "text-anchor": "top" },
      paint: { "text-color": "#ffe38a", "text-halo-color": "rgba(2,4,9,0.85)", "text-halo-width": 1.5 } });
  }
  async function refreshIss() {
    clearTimeout(issTimer);
    if (!shown) return;
    if (navigator.onLine && document.visibilityState === "visible") {
      try {
        const r = await fetch(ISS_URL, { cache: "no-store" });
        if (r.ok) { const d = await r.json(); if (isFinite(d.latitude) && isFinite(d.longitude)) iss = { lat: d.latitude, lon: d.longitude }; }
      } catch (e) { /* no answer: keep the last place, try again soon */ }
      queue();
    }
    issTimer = setTimeout(refreshIss, 10000);
  }

  /* ---------- Nearby asteroids: asked once a day, kept on this device ---------- */
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  async function refreshNeo() {
    const today = day(Date.now());
    const kept = store && store.get("spaceNeo", null);
    if (kept && kept.day === today) { neo = kept.list; queue(); return; }
    if (neoAsked || !navigator.onLine) return;
    neoAsked = true;
    try {
      const from = day(Date.now() - 2 * 86400000), to = day(Date.now() + 2 * 86400000);
      const r = await fetch(NEO_URL + "feed?start_date=" + from + "&end_date=" + to + "&api_key=" + NEO_KEY);
      if (!r.ok) return;
      const feed = await r.json();
      const near = [];
      Object.values(feed.near_earth_objects || {}).forEach((list) => list.forEach((o) => {
        const ca = (o.close_approach_data || [])[0];
        if (!ca || ca.orbiting_body !== "Earth") return;
        const au = +ca.miss_distance.astronomical;
        if (au < 0.05) near.push({ id: o.id, name: String(o.name).replace(/[()]/g, "").trim(), au });
      }));
      near.sort((a, b) => a.au - b.au);
      const list = [];
      for (const n of near.slice(0, 3)) {
        const rr = await fetch(NEO_URL + "neo/" + n.id + "?api_key=" + NEO_KEY);
        if (!rr.ok) continue;
        const od = (await rr.json()).orbital_data || {};
        const el = { epoch: +od.epoch_osculation, e: +od.eccentricity, a: +od.semi_major_axis, i: +od.inclination,
                     node: +od.ascending_node_longitude, peri: +od.perihelion_argument, M: +od.mean_anomaly, n: +od.mean_motion };
        if (Object.values(el).every(isFinite) && el.e < 1) list.push({ name: n.name, el });
      }
      neo = list;
      if (store) store.set("spaceNeo", { day: today, list });
      queue();
    } catch (e) { /* NASA busy or over its free limit: no asteroids shown, nothing invented */ }
  }
  function refreshLive() { refreshIss(); refreshNeo(); }

  function queue() { if (!queued) { queued = true; requestAnimationFrame(draw); } }
  map.on("move", queue);
  map.on("resize", queue);
  map.on("styledata", queue);
  tick = setInterval(() => { queue(); if (shown) map.triggerRepaint(); }, 15000);                              // the sky turns slowly: redraw now and then
  queue();
  return { update: queue };
}

// For checking the sky against real almanac values
export { sunNow, moonNow, julian, gmst };
