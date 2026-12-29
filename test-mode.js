/* ElaGo! test mode
   Only active when the address ends in ?test  (for example
   https://you.github.io/elago/?test). Without it, this file does nothing.

   It pretends to be your GPS and compass so you can try ElaGo! on a
   computer: walk in a loop anywhere on the map, or make the signal
   weak, lost or blocked. A pink "TEST" badge is always visible while it
   runs, so simulated positions can never be mistaken for real ones. */
(function () {
  "use strict";
  if (!/[?&]test\b/.test(location.search)) return;

  const sim = window.__elagoSim = {
    watchers: new Map(),  // id -> { ok, fail }
    nextId: 1,
    timer: 0,
    running: false,
    paused: false,
    path: [],             // [lon, lat] corners of the loop
    leg: 0,
    along: 0,             // metres along the current leg
    speed: 1.6,           // metres per second
    weakLeft: 0,          // how many weak fixes still to send
    silentUntil: 0,       // no fixes until this time
    blocked: false,
    follow: false,        // following the route on screen
    fAlong: 0,            // metres along that route
    fVersion: -1,
    pos: null,            // last position sent
    detour: 0,            // readings left of a "wrong turn"
    drift: 0              // readings left of "GPS drift"
  };

  /* ---------- Fake GPS ---------- */
  const realGeo = navigator.geolocation;
  const fakeGeo = {
    watchPosition(ok, fail) {
      const id = sim.nextId++;
      sim.watchers.set(id, { ok, fail });
      if (sim.blocked) setTimeout(() => fail && fail({ code: 1, message: "Blocked (test)" }), 300);
      else if (sim.running) setTimeout(tick, 300);
      else setTimeout(() => toastPanel("Fake GPS is waiting. Move the map to a spot and press “Walk here”."), 300);
      return id;
    },
    clearWatch(id) { sim.watchers.delete(id); },
    getCurrentPosition(ok, fail) {
      const id = fakeGeo.watchPosition((p) => { fakeGeo.clearWatch(id); ok(p); }, (e) => { fakeGeo.clearWatch(id); fail && fail(e); });
    }
  };
  try {
    Object.defineProperty(navigator, "geolocation", { configurable: true, get: () => fakeGeo });
  } catch (e) { console.warn("Test mode could not replace GPS", e, realGeo); }

  // Pretend location permission is already decided by the tester
  if (navigator.permissions && navigator.permissions.query) {
    const realQuery = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) =>
      d && d.name === "geolocation" ? Promise.resolve({ state: sim.blocked ? "denied" : "prompt" }) : realQuery(d);
  }

  /* ---------- Walking a loop ---------- */
  const R = 6371008.8, rad = (d) => d * Math.PI / 180, deg = (r) => r * 180 / Math.PI;
  function offset([lon, lat], east, north) {
    return [lon + deg(east / (R * Math.cos(rad(lat)))), lat + deg(north / R)];
  }
  function dist(a, b) {
    const x = rad(b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2)), y = rad(b[1] - a[1]);
    return Math.sqrt(x * x + y * y) * R;
  }
  function bearing(a, b) {
    const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
    const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }

  function startWalk() {
    const map = window.ElaGo && window.ElaGo.map;
    if (!map) return toastPanel("The map isn't ready yet.");
    const c = map.getCenter();
    const s = [c.lng, c.lat];
    // A rough 200 m × 120 m loop starting at the middle of the map
    sim.path = [s, offset(s, 200, 0), offset(s, 200, 120), offset(s, 0, 120)];
    sim.leg = 0; sim.along = 0; sim.follow = false;
    sim.running = true; sim.paused = false; sim.blocked = false;
    clearInterval(sim.timer);
    sim.timer = setInterval(tick, 1000);
    tick();
    updatePanel();
    toastPanel("Walking a loop. If ElaGo! asks, tap “Turn on”.");
  }

  /* ---------- Following the route on screen ---------- */
  function activeRoute() {
    const E = window.ElaGo;
    if (!E) return null;
    if (E.nav && E.nav.on && E.nav.coords.length > 1) return { coords: E.nav.coords, version: E.nav.version };
    const r = E.route && E.route.open && E.route.results[E.route.mode];
    if (r && r.state === "ok") return { coords: r.r.geometry.coordinates, version: -2 };
    return null;
  }
  function alongOf(coords, p) {
    let best = Infinity, at = 0, run = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i], b = coords[i + 1], len = dist(a, b);
      for (let k = 0; k <= 4; k++) {
        const q = [a[0] + (b[0] - a[0]) * k / 4, a[1] + (b[1] - a[1]) * k / 4];
        const d = dist(p, q);
        if (d < best) { best = d; at = run + len * k / 4; }
      }
      run += len;
    }
    return at;
  }
  function pointAlong(coords, m) {
    let run = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      const len = dist(coords[i], coords[i + 1]);
      if (run + len >= m) {
        const f = len ? (m - run) / len : 0;
        const a = coords[i], b = coords[i + 1];
        return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], h: bearing(a, b), end: false };
      }
      run += len;
    }
    const n = coords.length;
    return { p: coords[n - 1], h: n > 1 ? bearing(coords[n - 2], coords[n - 1]) : 0, end: true };
  }
  function startFollow() {
    const r = activeRoute();
    if (!r) return toastPanel("Open a route first (search a place, tap Go!), then press this.");
    const E = window.ElaGo;
    const mode = E.nav && E.nav.on ? E.nav.mode : E.route.mode;
    sim.speed = mode === "car" ? 14 : mode === "moto" ? 12 : mode === "bike" ? 5 : 1.6;
    sim.follow = true; sim.fVersion = -1; sim.detour = 0;
    if (!sim.pos) sim.pos = r.coords[0];
    sim.running = true; sim.paused = false; sim.blocked = false;
    clearInterval(sim.timer);
    sim.timer = setInterval(tick, 1000);
    tick();
    updatePanel();
    toastPanel("Moving along the route. Press Go! in ElaGo! to start guidance.");
  }
  function wrongTurn() {
    if (!sim.follow) return toastPanel("Press “Follow route” first.");
    sim.detour = 9;
    toastPanel("Taking a wrong turn… ElaGo! should reroute after 3 readings off the route.");
  }

  function send(pos, heading, weak) {
    sim.pos = pos;
    const position = {
      timestamp: Date.now(),
      coords: {
        longitude: pos[0], latitude: pos[1],
        accuracy: weak ? 180 + Math.random() * 120 : 5 + Math.random() * 5,
        speed: sim.paused ? 0 : sim.speed, heading,
        altitude: null, altitudeAccuracy: null
      }
    };
    sim.watchers.forEach((w) => w.ok && w.ok(position));
    try {
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute",
        { alpha: (360 - heading) % 360, beta: 0, gamma: 0, absolute: true }));
    } catch (e) { /* old browser */ }
    updatePanel();
  }

  function tick() {
    if (!sim.running || sim.paused || sim.blocked) return;
    if (Date.now() < sim.silentUntil) return;
    if (sim.follow) {
      const r = activeRoute();
      if (!r) { send(sim.pos, 0, false); return; }
      if (sim.detour > 0) {
        // Drive off sideways, away from the route
        sim.detour--;
        const here = pointAlong(r.coords, sim.fAlong);
        const h = (here.h + 75) % 360;
        const p = offset(sim.pos, Math.sin(h * Math.PI / 180) * sim.speed, Math.cos(h * Math.PI / 180) * sim.speed);
        if (sim.detour === 0) sim.fVersion = -1;   // then rejoin whatever route is on screen
        send(p, h, false);
        return;
      }
      if (r.version !== sim.fVersion) { sim.fVersion = r.version; sim.fAlong = alongOf(r.coords, sim.pos); }
      sim.fAlong += sim.speed;
      const at = pointAlong(r.coords, sim.fAlong);
      let jit = offset(at.p, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3);
      if (sim.drift > 0) {
        // GPS wobble: the reading lands 25 m to the side of the road you are really on
        sim.drift--;
        const side = (at.h + 90) * Math.PI / 180;
        jit = offset(jit, Math.sin(side) * 25, Math.cos(side) * 25);
      }
      if (at.end) sim.paused = true;
      send(jit, at.h, false);
      return;
    }
    const a = sim.path[sim.leg], b = sim.path[(sim.leg + 1) % sim.path.length];
    const len = dist(a, b);
    sim.along += sim.speed;
    if (sim.along > len) { sim.along -= len; sim.leg = (sim.leg + 1) % sim.path.length; return tick(); }
    const f = sim.along / len;
    let pos = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    const weak = sim.weakLeft > 0;
    if (weak) sim.weakLeft--;
    const jitter = weak ? 60 : 2.5;
    pos = offset(pos, (Math.random() - 0.5) * jitter, (Math.random() - 0.5) * jitter);
    send(pos, bearing(a, b), weak);
  }

  /* ---------- The TEST panel ---------- */
  let panel, statusEl, toastEl;
  function button(label, fn, title) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.title = title || label;
    b.addEventListener("click", fn);
    return b;
  }
  function toastPanel(t) { if (toastEl) { toastEl.textContent = t; } }
  function updatePanel() {
    if (!statusEl) return;
    statusEl.textContent =
      sim.blocked ? "Location blocked" :
      !sim.running ? "Fake GPS off" :
      Date.now() < sim.silentUntil ? "Signal lost (" + Math.ceil((sim.silentUntil - Date.now()) / 1000) + " s)" :
      sim.paused ? "Standing still" :
      sim.weakLeft > 0 ? "Weak signal" :
      sim.detour > 0 ? "Wrong turn!" :
      sim.drift > 0 ? "GPS drifting 25 m" :
      (sim.follow ? "Following route " : "Walking ") + (sim.speed * 3.6).toFixed(0) + " km/h";
  }

  function buildPanel() {
    const css = document.createElement("style");
    css.textContent = `
      .test-panel{position:fixed;right:calc(env(safe-area-inset-right,0px) + 12px);top:calc(env(safe-area-inset-top,0px) + 66px);z-index:20;
        width:200px;padding:10px;border-radius:18px;font:600 12.5px/1.3 var(--font-text);color:var(--ink)}
      .test-panel.closed{width:auto;padding:0}
      .test-panel.closed > :not(.test-head){display:none}
      .test-head{display:flex;align-items:center;gap:8px;min-height:36px}
      .test-badge{background:#E3125C;color:#fff;border-radius:9px;padding:3px 8px;font-weight:800;letter-spacing:.06em}
      .test-panel.closed .test-head{padding:4px 10px 4px 4px;min-height:44px}
      .test-toggle{margin-left:auto;min-width:36px;min-height:36px;border-radius:12px;background:rgba(14,27,44,.07)}
      .test-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px}
      .test-grid button{min-height:40px;border-radius:12px;background:rgba(127,140,160,.16);color:var(--ink);font-size:12.5px;font-weight:600;padding:0 6px}
      .test-grid button.wide{grid-column:1/-1;background:#0A66FF;color:#fff}
      .test-status{margin-top:8px;color:var(--ink-2)}
      .test-tip{margin-top:4px;color:var(--ink-3);font-weight:500}
      @media (max-width:420px){.test-panel{top:calc(env(safe-area-inset-top,0px) + 120px)}}`;
    document.head.appendChild(css);

    panel = document.createElement("div");
    panel.className = "glass test-panel";
    const head = document.createElement("div");
    head.className = "test-head";
    head.innerHTML = '<span class="test-badge">TEST</span><span>Fake GPS</span>';
    const toggle = button("–", () => {
      panel.classList.toggle("closed");
      toggle.textContent = panel.classList.contains("closed") ? "+" : "–";
    }, "Show or hide the test panel");
    toggle.className = "test-toggle";
    head.appendChild(toggle);

    const grid = document.createElement("div");
    grid.className = "test-grid";
    const walk = button("Walk here", startWalk, "Start a walking loop at the middle of the map");
    walk.className = "wide";
    grid.append(
      walk,
      button("Follow route", startFollow, "Move along the route shown in ElaGo!"),
      button("Wrong turn", wrongTurn, "Leave the route to test rerouting"),
      button("GPS drift", () => { sim.drift = 8; updatePanel(); }, "8 readings 25 m beside the road"),
      button("Stop / go", () => { sim.paused = !sim.paused; updatePanel(); }, "Stand still or keep walking"),
      button("Faster", () => { sim.speed = sim.speed < 3 ? 5 : sim.speed < 10 ? 14 : 1.6; updatePanel(); }, "Walk, cycle or drive speed"),
      button("Weak GPS", () => { sim.weakLeft = 12; updatePanel(); }, "12 poor readings in a row"),
      button("Lose signal", () => { sim.silentUntil = Date.now() + 70000; updatePanel(); }, "No readings for 70 seconds"),
      button("Block", () => {
        sim.blocked = true;
        sim.watchers.forEach((w) => w.fail && w.fail({ code: 1, message: "Blocked (test)" }));
        updatePanel();
      }, "Act as if location permission was refused"),
      button("Unblock", () => { sim.blocked = false; sim.silentUntil = 0; sim.weakLeft = 0; updatePanel(); }, "Allow location again")
    );

    statusEl = document.createElement("div");
    statusEl.className = "test-status";
    toastEl = document.createElement("div");
    toastEl.className = "test-tip";
    toastEl.textContent = "Move the map to any street, then press “Walk here”.";

    panel.append(head, grid, statusEl, toastEl);
    document.body.appendChild(panel);
    updatePanel();
    setInterval(updatePanel, 1000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", buildPanel);
  else buildPanel();
})();
