/* ElaGo! navigation state: one plain description of the trip, for every screen outside the page itself.
   It only reads what app.js already worked out for the phone (the route, where you are on it, the next turn,
   your speed and the auto-zoom), so the phone, the notice on a locked phone, Android Auto and Apple CarPlay
   can never disagree. Nothing in here is about one phone or one kind of car. */
(function () {
  "use strict";
  const round = (n, d) => { const k = Math.pow(10, d); return Math.round(n * k) / k; };

  // app: { nav, loc, alerts, fn } where fn holds the functions listed at the end of app.js
  function create(app) {
    const { nav, loc, alerts, fn } = app;

    function step(k) {
      const s = nav.steps[k], m = s.st.maneuver || {}, a = fn.arrowFor(s.st);
      return { text: fn.instruction(s.st), road: fn.roadOf(s.st), arrow: a.id, flip: a.flip, type: m.type || "", mod: m.modifier || "",
               exit: m.exit || 0, left: s.st.driving_side === "left", dist: Math.max(0, Math.round(s.along - nav.along)) };
    }
    // km/h, or null while it isn't known
    function speed() {
      const v = nav.on && nav.onRoute || !loc.fix || loc.fix.speed == null ? (nav.on ? nav.speedMs : null) : loc.fix.speed;
      return v == null || !isFinite(v) ? null : Math.max(0, Math.round(v * 3.6));
    }
    // What the auto-zoom wants now (nav-camera.js decided it). near: a turn is close
    function camera() {
      return nav.on ? { zoom: round(nav.zoom || 15.5, 2), pitch: Math.round(nav.pitch == null ? 50 : nav.pitch), near: !!nav.nearTurn }
                    : { zoom: 15.5, pitch: 0, near: false };
    }
    // Words for the other screens, in the app's language
    function words() {
      const t = fn.tr;
      return { search: t("Where to?"), end: t("End"), here: t("You're here!"), lost: t("GPS signal lost · directions resume when it's back"),
               none: t("No places found"), finding: t("Finding a new way from here") };
    }
    // The directions: next turn, what's left, warnings
    function read() {
      const o = { nav: nav.on, miles: fn.useMiles(), sound: nav.on ? nav.sound !== "off" : fn.store.get("sound", "on") !== "off",
                  loc: !!loc.on, fix: !!loc.fix, kmh: speed(), words: words() };
      if (!nav.on) return o;
      o.dest = nav.dest ? nav.dest.name : "";
      if (nav.dest && isFinite(nav.dest.lon) && isFinite(nav.dest.lat)) o.to = [nav.dest.lon, nav.dest.lat];
      o.arrived = !!nav.arrived;
      o.rerouting = !!nav.rerouting;
      o.lost = Date.now() - loc.lastFixAt > 12000;
      if (o.arrived) return o;
      o.cam = camera();
      const k = fn.nextSteps();
      if (k[0] != null) { o.step = step(k[0]); o.stepId = nav.version + ":" + k[0]; }
      if (k[1] != null && nav.steps[k[1]].along - nav.steps[k[0]].along <= 300) o.next = step(k[1]);
      o.sec = Math.round(fn.remainingSeconds());
      o.m = Math.max(0, Math.round(nav.total - nav.along));
      // The road alert the phone is showing now (heavy red traffic with its delay, accident, speed camera…)
      const a = alerts.shown && fn.shownAlert();
      if (a) o.alert = { id: alerts.shownAt, kind: alerts.shown.kind, title: a.title, sub: a.sub };
      return o;
    }
    // Where the arrow and the camera belong on a map
    function place() {
      const f = loc.fix, at = nav.on && nav.target ? nav.target : f ? [f.lon, f.lat] : null, h = fn.currentHeading(), c = camera();
      const m = { b: Math.round(nav.on ? nav.targetBearing || 0 : h == null ? 0 : h), z: c.zoom, t: c.pitch, near: c.near, nav: nav.on && !nav.arrived };
      if (at) m.p = [round(at[0], 6), round(at[1], 6)];
      if (nav.on) { m.i = nav.idx; m.still = !nav.moving; }      // still: a dot instead of the arrow, as on the phone
      return m;
    }
    // The whole route line, and a name for it that changes when the route does
    const routeKey = () => nav.on ? "r" + nav.version + ":" + nav.total : "";
    const routeLine = () => nav.on ? nav.coords.map((p) => [round(p[0], 5), round(p[1], 5)]) : [];

    return { read, place, camera, speed, routeKey, routeLine, traffic: () => fn.routeTrafficFC(), pins: () => alerts.fc };
  }

  window.ElagoNavState = { create };
})();
