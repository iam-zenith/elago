/* ElaGo! Premium: what people see. Every locked thing uses the same window:

     ui.gate("tripPlanner", () => openPlanner())   runs it with Premium; without, shows the PremiumGate window

   Also here: the Premium Pack page (from the profile menu) and the colour pickers (Settings → Colours).
   Nothing of it exists on the page unless ElagoPremium.shown. The test buttons exist only on localhost. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(Boolean)); return n; };
  const icon = (id, cls) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use"); s.setAttribute("aria-hidden", "true"); if (cls) s.setAttribute("class", cls); u.setAttribute("href", "#" + id); s.append(u); return s; };
  const button = (cls, text, run) => { const b = el("button", { type: "button", className: cls, textContent: text }); b.addEventListener("click", run); return b; };

  function create({ store, tr, toast, ai, openPanel, isDark, wearLook }) {
    const P = window.ElagoPremium, L = window.ElagoLooks;
    if (!P.shown) return { gate: (id, run) => { if (P.can(id)) run(); }, refresh() {} };

    /* ---------- PremiumGate: the one locked window ---------- */
    const box = el("dialog", { className: "premium-gate" });
    box.setAttribute("aria-labelledby", "premiumGateTitle");
    box.addEventListener("click", (e) => { if (e.target === box) box.close(); });      // a tap beside it closes it
    document.body.append(box);
    function show(...kids) { box.replaceChildren(el("div", { className: "pg-in" }, ...kids)); if (!box.open) box.showModal(); }
    const head = (ic, title, text) => [icon(ic, "pg-icon"), el("h2", { id: "premiumGateTitle", textContent: title }), el("p", { textContent: text })];
    function gate(id, run) {
      const f = P.FEATURES[id];
      if (!f) return;
      if (P.can(id)) { if (run) run(); return; }
      show(...head("i-lock", tr(f.title), tr(f.text)),
        el("p", { className: "pg-small", textContent: tr("Part of the Premium Pack. It isn't on sale yet. Getting around stays free.") }),
        button("btn-blue pg-main", tr("See the Premium Pack"), () => { box.close(); openPanel("premiumPanel", true); }),
        button("row-btn pg-later", tr("Not now"), () => box.close()),
        P.canTest && button("link-btn pg-test", "Toggle Premium (Test)", () => { box.close(); P.setTest(true); if (run) run(); }));
    }

    // An AI feature with Premium on. The features come later: for now it says so, and the connection can be tried on localhost
    const SAMPLE = { coPilot: { question: "How long until I arrive?", minutesLeft: 12 }, landmarks: { turn: "Turn left onto Jalan Ampang", nearby: "a mosque, a petrol station" }, roadAdvisor: { route: "Home to work", weather: "Heavy rain at 17:00" },
      bestTime: { route: "Home to work", times: "8:00 40 min; 9:30 25 min" }, tripPlanner: { wish: "A quiet Saturday", area: "Kuala Lumpur" }, placeSummary: { place: "City park", facts: "Open air, car park beside it" },
      parkingGuide: { place: "City park", parking: "Car park A, 200 m" }, localFlavor: { mood: "Quiet", area: "Kuala Lumpur" }, tripRecap: { trips: "3 trips, 42 km" } };
    function openAi(id) {
      const f = P.FEATURES[id], out = el("p", { className: "pg-answer", hidden: true });
      out.setAttribute("role", "status");
      const b = P.canTest && button("btn-blue pg-main", "Try the connection (Test)", async () => {
        b.disabled = true; out.hidden = false; out.textContent = "…";
        try { out.textContent = (await ai.ask(id, SAMPLE[id])).text; } catch (e) { out.textContent = e.message; }
        b.disabled = false;
      });
      show(...head("i-spark", tr(f.title), tr(f.text)), el("p", { className: "pg-small", textContent: tr("Coming soon. This feature is still being built.") }), b, out, button("row-btn pg-later", tr("Close"), () => box.close()));
    }

    /* ---------- The Premium Pack page ---------- */
    function openFeature(id) { gate(id, () => P.FEATURES[id].kind === "look" ? openPanel("looksSection") : openAi(id)); }
    function drawPage() {
      const on = P.isPremium, kids = [
        el("p", { className: "pp-state" + (on ? " on" : "") }, icon(on ? "i-check" : "i-lock"), el("span", { textContent: on ? P.source === "test" ? tr("Premium is on") + " (Test)" : tr("Premium is on") : tr("You have ElaGo! Free") })),
        el("p", { className: "panel-note", textContent: tr("Extras on top of ElaGo!. Everything you need to get there stays free.") })];
      P.GROUPS.forEach((g) => {
        kids.push(el("h3", { className: "panel-sub", textContent: tr(g.title) }));
        const list = el("div", { className: "pp-list" });
        Object.entries(P.FEATURES).filter(([, f]) => f.group === g.id).forEach(([id, f]) => {
          const b = button("pp-row", "", () => openFeature(id));
          b.append(el("span", { className: "pp-text" }, el("strong", { textContent: tr(f.title) }), el("small", { textContent: tr(f.text) })),
            f.ready ? "" : el("em", { textContent: tr("Soon") }), icon(on ? "i-chevron-right" : "i-lock"));
          if (!on) b.setAttribute("aria-description", tr("Locked"));
          b.dataset.feature = id;
          list.append(b);
        });
        kids.push(list);
      });
      kids.push(el("h3", { className: "panel-sub", textContent: tr("Always free") }),
        el("ul", { className: "pp-free" }, ...Object.values(P.FEATURES).filter((f) => f.tier === "free").map((f) => el("li", {}, icon("i-check"), el("span", { textContent: tr(f.title) })))));
      if (P.canTest) kids.push(button("row-btn pp-test", "Toggle Premium (Test): " + (on ? "ON" : "OFF"), () => P.setTest(!P.isPremium)), el("p", { className: "panel-note", textContent: "Only on this computer (localhost). Nobody else sees this button." }));
      const had = document.activeElement && document.activeElement.classList.contains("pp-test");
      $("premiumBody").replaceChildren(...kids);
      if (had) $("premiumBody").querySelector(".pp-test").focus();
    }

    /* ---------- Settings → Colours ---------- */
    const KINDS = [["theme", "Theme Colours"], ["route", "Route Line Colours"], ["map", "Map Styles"]];
    function swatch(kind, l) {
      const m = isDark() ? "dark" : "light", c = L.mix(l ? { [kind]: l.id } : {}, m).c, s = el("span", { className: "look-dot" });
      s.style.background = kind === "theme" ? "linear-gradient(135deg," + c.ui["nav-banner"] + " 50%," + (c.ui.accent || "#7E2EEE") + " 50%)"
        : kind === "route" ? "linear-gradient(90deg," + c.route.casing + " 0 22%," + c.route.line + " 22% 78%," + c.route.casing + " 78%)"
        : "linear-gradient(135deg," + c.map.land + " 0 45%," + c.map.park + " 45% 68%," + c.map.water + " 68%)";
      return s;
    }
    function drawLooks() {
      const want = store.get("look", {}) || {}, kids = [el("h3", { className: "panel-sub", textContent: tr("Colours") })];
      KINDS.forEach(([kind, title]) => {
        const open = P.can(L.FEATURE[kind]), chosen = open && L.find(kind, want[kind]) ? want[kind] : "";
        const row = el("div", { className: "look-row" });
        row.setAttribute("role", "group"); row.setAttribute("aria-label", tr(title));
        [null, ...L.LOOKS[kind]].forEach((l) => {
          const id = l ? l.id : "", b = button("look", "", () => {
            const wear = () => { store.set("look", Object.assign({}, store.get("look", {}), { [kind]: id })); wearLook(); drawLooks(); const n = $("looksSection").querySelector('[data-look="' + kind + ":" + id + '"]'); if (n) n.focus(); };
            if (l) gate(L.FEATURE[kind], wear); else if (open) wear();
          });
          b.dataset.look = kind + ":" + id;
          b.setAttribute("aria-pressed", String(id === chosen));
          b.append(swatch(kind, l), el("span", { textContent: l ? tr(l.name) : tr("Normal") }));
          if (l && !open) { b.append(icon("i-lock", "look-lock")); b.setAttribute("aria-description", tr("Locked")); }
          row.append(b);
        });
        kids.push(el("p", { className: "look-title", textContent: tr(title) }), row);
      });
      kids.push(el("p", { className: "panel-note", textContent: tr("Traffic colours never change, so green, yellow and red always mean the same.") }));
      $("looksSection").replaceChildren(...kids);
    }

    function refresh() {
      $("menuPremium").hidden = $("looksSection").hidden = false;
      $("menuPremiumState").textContent = P.isPremium ? tr("On") : "";
      drawPage(); drawLooks();
    }
    P.onChange((on) => { wearLook(); refresh(); if (P.canTest) toast(on ? "Premium is on (Test)" : "Back to Free (Test)"); });
    refresh();
    return { gate, refresh };
  }
  window.ElagoPremiumUI = { create };
})();
