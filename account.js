/* ElaGo! account: sign in with Google or an email code, and keep the same places on every device.
   ------------------------------------------------------------------
   Switched off, and nothing of it is shown, until accountUrl and accountKey are filled in config.js.
   The service is Supabase (sign-in + one small table). Each person can read and change only their own
   row; that rule is in the database itself, so the key in config.js is safe to be public.

   Kept in the account:   Home, saved places, name, photo, and the settings in SETTINGS below.
   Never sent:            trips, recent places, driven roads, the last position.

   Changes on two devices are joined place by place (merge, below), so neither device wipes the other. */
(function () {
  "use strict";
  const PROFILE = ["home", "saved", "profileName", "profilePhoto"];
  const SETTINGS = ["lang", "appearance", "navLook", "mapLabels", "units", "roadAlerts", "avatar", "voiceRate"];
  const KEYS = PROFILE.concat(SETTINGS);
  const WAIT_MS = 12000;

  /* ---------- Joining two devices ---------- */

  // The same text for the same content, whatever order the database gives the fields back in
  function canon(v) {
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
    if (v && typeof v === "object") return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
    return JSON.stringify(v == null ? null : v);
  }
  const same = (a, b) => canon(a) === canon(b);

  // l = this device, r = the account, b = what both had last time (null at the first sign-in)
  function mergeSaved(l, r, b) {
    const by = (list) => new Map((Array.isArray(list) ? list : []).filter((p) => p && p.id != null).map((p) => [String(p.id), p]));
    const L = by(l), R = by(r), B = by(b), out = [];
    new Set([...L.keys(), ...R.keys()]).forEach((id) => {
      const x = L.get(id), y = R.get(id), z = B.get(id);
      if (x && y) out.push(z && same(x, z) ? y : x);
      else if (!z) out.push(x || y);                         // new on one side: keep it
      // else: it was on both, and one side removed it
    });
    return out.sort((p, q) => (q.t || 0) - (p.t || 0)).slice(0, 200);
  }
  function merge(L, R, B) {
    const out = {};
    KEYS.forEach((k) => {
      const l = L[k] == null ? null : L[k], r = R[k] == null ? null : R[k], b = B && B[k] != null ? B[k] : null;
      if (k === "saved") out[k] = mergeSaved(l, r, b);
      else if (same(l, r)) out[k] = l;
      else if (!B) out[k] = r == null ? l : r;
      else out[k] = same(l, b) ? r : l;
    });
    // First sign-in with a different Home here: the account's Home is used, and this one becomes a saved place
    if (!B && L.home && R.home && !same(L.home, R.home) && Array.isArray(out.saved)) {
      const id = "home-" + L.home.lon + "," + L.home.lat;
      if (!out.saved.some((p) => p.lon === L.home.lon && p.lat === L.home.lat)) out.saved = [Object.assign({}, L.home, { id, t: Date.now() })].concat(out.saved).slice(0, 200);
    }
    return out;
  }

  /* ---------- The account ---------- */

  function create(o) {
    const { cfg, store, tr, toast, app } = o;
    const base = String(cfg.accountUrl || "").replace(/\/+$/, ""), key = String(cfg.accountKey || "");
    if (!/^https?:\/\//.test(base) || !key) return null;

    const session = () => store.get("acct", null);
    const now = () => Math.floor(Date.now() / 1000);
    let quiet = false, timer = 0, running = null, again = false, lastSync = 0, state = "", stage = "email", email = "", busy = false, note = "", resendAt = 0;

    class Problem extends Error { constructor(status, code) { super("account " + status); this.status = status; this.code = code || ""; } }
    async function call(path, { method = "GET", body, token, headers } = {}) {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), WAIT_MS);
      try {
        const h = Object.assign({ apikey: key }, headers);
        if (token) h.Authorization = "Bearer " + token;
        if (body !== undefined) h["Content-Type"] = "application/json";
        const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: stop.signal, cache: "no-store" });
        const text = await r.text();
        let d = null; try { d = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
        if (!r.ok) throw new Problem(r.status, d && (d.error_code || d.code));
        return d;
      } finally { clearTimeout(t); }
    }

    function keep(d) {
      if (!d || !d.access_token || !d.refresh_token || !d.user) throw new Problem(500);
      const u = d.user, m = u.user_metadata || {};
      const s = { access: d.access_token, refresh: d.refresh_token, until: now() + (d.expires_in || 3600), id: u.id, email: u.email || "", name: m.full_name || m.name || "", photo: m.avatar_url || m.picture || "" };
      store.set("acct", s);
      return s;
    }
    function forget() { if (window.ElagoPremium) ElagoPremium.setServer(null); store.set("acct", null); store.set("acctBase", null); clearTimeout(timer); state = ""; lastSync = 0; }

    // A fresh pass when the old one runs out. One tab at a time, because each refresh code works once
    async function token(force) {
      const s0 = session();
      if (!s0) throw new Problem(401);
      if (!force && s0.until - 60 > now()) return s0.access;
      const work = async () => {
        const s = session();
        if (!s) throw new Problem(401);
        if (s.access !== s0.access) return s.access;         // another tab did it
        try { return keep(await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: s.refresh } })).access; }
        catch (e) {
          if (e.status === 400 || e.status === 401 || e.status === 403) { forget(); draw(); toast(tr("You've been signed out. Sign in again to keep syncing."), 5000); e.out = true; }
          throw e;
        }
      };
      return navigator.locks ? navigator.locks.request("elago-account", work) : work();
    }
    async function data(path, opt) {
      try { return await call("/rest/v1/" + path, Object.assign({ token: await token() }, opt)); }
      catch (e) { if (e.status !== 401 || e.out) throw e; return call("/rest/v1/" + path, Object.assign({ token: await token(true) }, opt)); }
    }

    /* ---------- Keeping in step ---------- */

    const local = () => { const d = {}; KEYS.forEach((k) => { d[k] = store.get(k, null); }); return d; };
    async function syncOnce() {
      const who = session().id;
      for (let go = 0; go < 4; go++) {
        const row = (await data("saves?select=data,updated_at"))[0] || null;
        if (!session() || session().id !== who) return [];
        const R = row && row.data && typeof row.data === "object" ? row.data : {};
        const L = local(), M = merge(L, R, store.get("acctBase", null));
        if (go === 0) premium();
        const changed = KEYS.filter((k) => !same(L[k], M[k]));
        quiet = true;
        try { changed.forEach((k) => store.set(k, M[k])); } finally { quiet = false; }
        const have = local();                                 // what really got stored (a full device keeps less)
        app.refresh(changed);
        if (!row || !KEYS.every((k) => same(M[k], R[k]))) {
          const back = { "Prefer": "return=representation" };
          try {
            const done = row
              ? await data("saves?updated_at=eq." + encodeURIComponent(row.updated_at), { method: "PATCH", body: { data: M }, headers: back })
              : await data("saves", { method: "POST", body: { data: M }, headers: back });
            if (!done || !done.length) continue;              // another device was faster: read again and join
          } catch (e) { if (e.status === 409) continue; throw e; }
        }
        if (session() && session().id === who) store.set("acctBase", have);
        return changed;
      }
      throw new Problem(409);
    }
    // Until when this person has Premium (premium.js). Asked with each sync; no answer changes nothing
    function premium() {
      if (window.ElagoPremium && ElagoPremium.shown) data("premium?select=until").then((r) => { if (session()) ElagoPremium.setServer(r && r[0] ? r[0].until : null); }).catch(() => {});
    }
    function sync() {
      if (!session()) return Promise.resolve([]);
      if (running) { again = true; return running; }
      clearTimeout(timer);
      state = "busy"; draw();
      running = syncOnce().then((c) => { state = "ok"; lastSync = Date.now(); return c; }, (e) => { state = session() ? "bad" : ""; throw e; })
        .finally(() => { running = null; draw(); if (again) { again = false; later(500); } });
      return running;
    }
    const later = (ms) => { clearTimeout(timer); timer = setTimeout(() => { timer = 0; background(); }, ms); };
    function background() {
      sync().then((c) => {
        if (c.some((k) => SETTINGS.includes(k))) toast(tr("Settings updated from your account"), 6000, { label: tr("Reload"), run: () => location.reload() });
      }).catch(() => { /* shown in the panel; tried again later */ });
    }

    /* ---------- Signing in ---------- */

    async function entered(s) {
      const last = store.get("acctLast", null), L = local();
      if (last && last !== s.id && (L.home || (L.saved || []).length)) {
        if (!window.confirm(tr("This device has places from another account. Press OK to add them to {email}, or Cancel to remove them from this device.", { email: s.email }))) {
          quiet = true; PROFILE.forEach((k) => store.set(k, k === "saved" ? [] : null)); quiet = false;
          app.refresh(PROFILE);
        }
      }
      store.set("acctLast", s.id); store.set("acctBase", null);
      stage = "email"; note = "";
      toast(tr("Signed in as {email}", { email: s.email }), 3500);
      let changed = [];
      try { changed = await sync(); } catch (e) { return; }
      if (!store.get("profileName", "") && s.name) { store.set("profileName", String(s.name).slice(0, 30)); app.refresh(["profileName"]); }
      if (!store.get("profilePhoto", null) && /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//.test(s.photo)) {
        try { const r = await fetch(s.photo, { referrerPolicy: "no-referrer" }); if (r.ok) await app.setPhoto(await r.blob()); } catch (e) { /* the letter is shown instead */ }
      }
      if (changed.some((k) => SETTINGS.includes(k)) && !app.busy()) { try { await sync(); } catch (e) { /* later */ } location.reload(); }
    }

    const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    async function google() {
      const secret = b64(crypto.getRandomValues(new Uint8Array(48)));
      const proof = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
      store.set("acctFlow", { secret, t: Date.now() });
      const back = location.origin + location.pathname.replace(/index\.html$/, "");
      location.href = base + "/auth/v1/authorize?" + new URLSearchParams({ provider: "google", redirect_to: back, code_challenge: proof, code_challenge_method: "s256", prompt: "select_account" });
    }
    // Back from Google: ?code=… is swapped for a session. Only if this device started it a moment ago
    async function returned() {
      const flow = store.get("acctFlow", null), q = new URLSearchParams(location.search);
      if (!flow || !(q.has("code") || q.has("error"))) return false;
      store.set("acctFlow", null);
      ["code", "error", "error_code", "error_description", "sb"].forEach((k) => q.delete(k));
      const code = new URLSearchParams(location.search).get("code");
      history.replaceState(history.state, "", location.pathname + (String(q) ? "?" + q : ""));
      if (!code || Date.now() - flow.t > 15 * 60000) return false;
      try { await entered(keep(await call("/auth/v1/token?grant_type=pkce", { method: "POST", body: { auth_code: code, code_verifier: flow.secret } }))); }
      catch (e) { toast(why(e), 5000); }
      return true;
    }
    function why(e) {
      if (e.status === 429) return tr("Too many tries. Wait a little and try again.");
      if (e.status >= 400 && e.status < 500 && stage === "code") return tr("That code is wrong or too old. Check it, or send a new one.");
      if (e.status === 400 && /email/.test(e.code)) return tr("That doesn't look like an email address.");
      return tr("Couldn't reach the sign-in service. Check your connection and try again.");
    }
    async function act(fn) {
      if (busy) return;
      busy = true; note = ""; draw();
      try { await fn(); } catch (e) { note = why(e); }
      busy = false; draw();
      const box = stage === "code" && $("accountBody").querySelector("input");
      if (box && !$("accountPanel").hidden) box.focus();
    }
    const sendCode = async () => {
      await call("/auth/v1/otp", { method: "POST", body: { email, create_user: true } });
      stage = "code"; resendAt = Date.now() + 60000; setTimeout(draw, 60500);
    };

    async function signOut() {
      const s = session();
      forget(); stage = "email"; draw();
      toast(tr("Signed out. Your places stay on this device."), 4000);
      if (s) try { await call("/auth/v1/logout?scope=local", { method: "POST", token: s.access }); } catch (e) { /* the pass runs out by itself */ }
    }
    async function remove() {
      if (!window.confirm(tr("Delete your ElaGo! account and everything saved in it? The places on this device stay here."))) return;
      await act(async () => { if (running) await running.catch(() => {}); await data("rpc/delete_account", { method: "POST", body: {} }); forget(); toast(tr("Account deleted"), 4000); });
    }

    /* ---------- What you see ---------- */

    const $ = (id) => document.getElementById(id);
    const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(Boolean)); return n; };
    const G = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
    const button = (cls, text, run, off) => { const n = el("button", { type: "button", className: cls, textContent: text, disabled: !!off }); n.addEventListener("click", run); return n; };
    function form(input, text, run) {
      const f = el("form", { className: "acct-form", noValidate: true }, input, el("button", { className: "btn-blue acct-main", textContent: text, disabled: busy }));
      input.disabled = busy;
      f.addEventListener("submit", (e) => { e.preventDefault(); run(input.value.trim()); });
      return f;
    }
    function draw() {
      const s = session(), row = $("menuAccount"), body = $("accountBody");
      row.hidden = false;
      row.querySelector("span").textContent = s ? tr("Account") : tr("Sign in");
      row.querySelector("small").textContent = s ? (state === "busy" ? tr("Syncing…") : "") : "";
      $("profileWhere").textContent = s ? s.email : tr("On this device only");
      $("accountTitle").textContent = s ? tr("Account") : tr("Sign in");
      const typed = body.querySelector("input"), was = typed && { name: typed.name, value: typed.value, on: document.activeElement === typed };
      const p = (text, cls) => el("p", { className: cls || "panel-note", textContent: text });
      const kids = [];
      if (s) {
        kids.push(el("p", { className: "acct-who" }, el("strong", { textContent: s.email }),
          el("small", { textContent: state === "busy" ? tr("Syncing…") : state === "bad" ? tr("Couldn't sync. Your places are safe on this device.") : state === "ok" ? tr("Up to date") : "" })));
        kids.push(button("row-btn", tr("Sync now"), () => sync().catch(() => {}), state === "busy"), button("row-btn", tr("Sign out"), signOut, busy),
          button("row-btn row-danger", tr("Delete account"), remove, busy));
      } else if (stage === "code") {
        kids.push(p(tr("We sent a code to {email}. Type it here.", { email }), "acct-lead"));
        kids.push(form(el("input", { name: "code", className: "acct-input acct-code", inputMode: "numeric", autocomplete: "one-time-code", maxLength: 12, ariaLabel: tr("Code from the email") }), tr("Sign in"), (v) => {
          const token = v.replace(/\D/g, "");
          if (token.length < 6) { note = tr("That code is wrong or too old. Check it, or send a new one."); return draw(); }
          act(async () => { const n = keep(await call("/auth/v1/verify", { method: "POST", body: { type: "email", email, token } })); entered(n).finally(draw); });
        }));
        kids.push(el("div", { className: "acct-links" }, button("link-btn", tr("Send a new code"), () => act(sendCode), busy || Date.now() < resendAt),
          button("link-btn", tr("Use another email"), () => { stage = "email"; note = ""; draw(); }, busy)));
      } else {
        kids.push(p(tr("Keep your places on all your devices"), "acct-lead"));
        if (cfg.accountGoogle && !app.native) {               // Google doesn't allow its sign-in page inside apps
          const g = button("acct-google", "", () => act(google), busy); g.innerHTML = G; g.append(el("span", { textContent: tr("Sign in with Google") })); kids.push(g);
          if (cfg.accountEmail) kids.push(p(tr("or use your email"), "acct-or"));
        }
        if (cfg.accountEmail) kids.push(form(el("input", { name: "email", type: "email", className: "acct-input", autocomplete: "email", placeholder: tr("Email address"), ariaLabel: tr("Email address"), value: email, maxLength: 200 }), tr("Send code"), (v) => {
          email = v;
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { note = tr("That doesn't look like an email address."); return draw(); }
          act(sendCode);
        }));
      }
      if (note) { const n = p(note, "acct-error"); n.setAttribute("role", "alert"); kids.push(n); }
      kids.push(p(tr("Your Home, saved places, name, photo and main settings are kept in your account. Trips, recent places and your location are not.")));
      if (!s) kids.push(p(tr("ElaGo! works without an account too.")));
      kids.push(el("a", { className: "link-btn", href: "privacy.html", target: "_blank", rel: "noopener", textContent: tr("Privacy policy") }));
      body.replaceChildren(...kids);
      const box = body.querySelector("input");
      if (box && was && was.name === box.name) { box.value = was.value; if (was.on && !box.disabled) box.focus(); }
    }

    document.querySelectorAll("[data-acct-text]").forEach((n) => { n.textContent = tr(n.dataset.acctText); });
    store.changed = (k) => { if (!quiet && session() && KEYS.includes(k)) later(3000); };
    document.addEventListener("visibilitychange", () => { if (!session()) return; if (document.hidden) { if (timer) { clearTimeout(timer); timer = 0; background(); } } else if (Date.now() - lastSync > 60000) background(); });
    window.addEventListener("online", () => { if (session()) later(2000); });
    window.addEventListener("storage", (e) => { if (e.key === "elago.acct") draw(); });
    draw();
    returned().then((done) => { if (!done && session()) later(1500); });
    return { get signedIn() { return !!session(); }, sync, signOut, token: () => token() };
  }

  window.ElagoAccount = { create, merge, KEYS };
})();
