/* ElaGo! on a car's screen, the part Android Auto and Apple CarPlay share.
   Once a second it hands over the shared navigation state (nav-state.js), and it carries out what the driver
   taps. It has no routing, GPS or voice of its own. How the words travel is up to the phone's own small script:
   Android: elago-car.js in the ElaGo-Android project. iPhone: elago-carplay.js in the ElaGo-iOS project.

   ElagoCarLink.create({ state(json), map(json), reply(id, json) }) gives back
   { start, stop, resend, tick, search, go, end, sound }. Not loaded by the website. */
(function () {
  "use strict";
  var E = function () { return window.ElaGo; };
  var ready = function () { return !!(E() && E().car && E().state); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function create(out) {
    var timer = 0, on = false, lastState = "", lastRoute = "?", lastTraffic = "", lastLook = "?", lastPins = 0, search = null, going = 0;

    // Only what changed: the route, traffic colours and pins are big and rarely change
    function mapState() {
      var st = E().state, m = st.place(), key = st.routeKey();
      if (key !== lastRoute) { lastRoute = key; m.route = st.routeLine(); }
      // The same colours as on the phone (premium-looks.js). Already only what this person may use
      var look = JSON.stringify(E().car.lookNow());
      if (look !== lastLook) { lastLook = look; m.look = JSON.parse(look); }
      var tr = JSON.stringify(st.traffic());
      if (tr !== lastTraffic) { lastTraffic = tr; m.traffic = JSON.parse(tr); }
      var pins = st.pins();
      if (pins !== lastPins) { lastPins = pins; m.pins = pins || { type: "FeatureCollection", features: [] }; }
      return m;
    }
    function tick() {
      if (!ready()) return;
      try {
        var s = JSON.stringify(E().state.read());
        // Sent every second while driving, so the phone's side knows the page is alive
        if (s !== lastState || E().nav.on) { lastState = s; out.state(s); }
        out.map(JSON.stringify(mapState()));
      } catch (e) { console.warn("Car screen:", e); }
    }
    var reply = function (id, o) { out.reply(id, JSON.stringify(o)); };
    var place = function (p) {
      var no = E().car.NO_ADDR, f = E().loc.fix, d = -1;
      if (f) d = Math.round(Math.hypot((p.lon - f.lon) * 111320 * Math.cos(f.lat * Math.PI / 180), (p.lat - f.lat) * 110540));
      return { name: p.name, sub: p.addr && p.addr !== no ? p.addr : p.kind || "", dist: d, place: p };
    };

    return {
      tick: tick,
      start: function () {
        on = true;
        this.resend();
        if (!timer) timer = setInterval(tick, 1000);
        var go = function () {
          if (!on) return;
          if (!ready()) { setTimeout(go, 300); return; }
          if (!E().loc.on) E().car.startLocation(false);
          tick();
        };
        go();
      },
      stop: function () { on = false; clearInterval(timer); timer = 0; },
      resend: function () { lastState = lastTraffic = ""; lastRoute = lastLook = "?"; lastPins = 0; },
      // Nothing typed: Home and recent places. Otherwise the app's own search, near you
      search: async function (id, q) {
        try {
          if (!ready()) { reply(id, { error: "wait" }); return; }
          var c = E().car, f = E().loc.fix;
          if (search) search.abort();
          search = null;
          if (q.trim().length < 2) {
            var home = c.getHome();
            reply(id, { list: (home ? [Object.assign({}, home, { name: c.tr("Home") })] : []).concat(c.store.get("recent", [])).slice(0, 12).map(place) });
            return;
          }
          var ctl = search = new AbortController();
          // Rounded to about 1 km, like the phone's search: your exact position is never sent
          var look = function () { return c.searchPlaces(q.trim(), f ? [f.lon.toFixed(2), f.lat.toFixed(2)] : null, ctl.signal); }, list;
          // The free search service sometimes stumbles: one more try before bothering the driver
          try { list = await look(); } catch (e) { if (ctl.signal.aborted) throw e; await sleep(800); list = await look(); }
          reply(id, { list: list.slice(0, 12).map(place) });
        } catch (e) { reply(id, { error: e && e.name === "AbortError" ? "old" : "failed" }); }
      },
      // Directions by car to a place, started as soon as the route is ready
      go: async function (id, p) {
        if (!ready()) { reply(id, { error: "wait" }); return; }
        var mine = ++going, c = E().car, nav = E().nav, route = E().route, until = Date.now() + 25000;
        if (nav.on) { c.endNav(true); await sleep(500); }
        else if (route.open) { c.closeRoute(); await sleep(400); }
        while (!E().loc.fix && Date.now() < until) await sleep(300);
        if (mine !== going) return;
        if (!E().loc.fix) { reply(id, { error: "location" }); return; }
        c.openRoute(p, { mode: "car" });
        while (Date.now() < until) {
          await sleep(200);
          if (mine !== going) return;
          var r = route.results.car;
          if (route.status) { reply(id, { error: route.status }); return; }
          if (!r || r.state === "loading") continue;
          if (r.state !== "ok") { reply(id, { error: r.state }); return; }
          c.startNav();
          tick();
          reply(id, { ok: E().nav.on });
          return;
        }
        reply(id, { error: "error" });
      },
      end: function () { if (ready() && E().nav.on) { E().car.endNav(true); tick(); } },
      sound: function (yes) {
        if (!ready()) return;
        var c = E().car, nav = E().nav;
        nav.sound = yes ? "on" : "off";
        c.store.set("sound", nav.sound);
        if (!yes) c.stopSpeech();
        if (nav.on) c.renderMute();
        tick();
      }
    };
  }

  window.ElagoCarLink = { create: create, ready: ready };
})();
