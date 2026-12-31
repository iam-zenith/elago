/* ElaGo! AI: the only place in the app that talks to an AI, and only through our own backend (ElaGo-Backend).
   There is no AI key in the app and there must never be one: anything in here can be read by anyone.

   ElagoAI.create({ cfg, tr, lang, account }).ask("bestTime", { route: "...", times: "..." }) → { text, test }
   It throws an Error with .code: locked · setup · signin · slow · day · offline · busy, and .message in plain words.
   What each feature may send is listed in the backend (core.mjs). Names and words only, never coordinates. */
(function () {
  "use strict";
  const WAIT_MS = 25000;
  function create({ cfg, tr, lang, account }) {
    const P = window.ElagoPremium;
    const url = () => P.source === "test" ? cfg.aiTestUrl || "" : cfg.aiUrl || "";
    const WORDS = {
      locked: "This is part of the Premium Pack.", setup: "AI isn't connected yet.", signin: "Sign in to use Premium AI.",
      slow: "Too many questions. Wait a minute and try again.", day: "That's all the AI questions for today. Try again tomorrow.",
      offline: "Couldn't reach ElaGo!'s AI. Check your connection and try again.", busy: "The AI isn't answering right now. Try again soon."
    };
    const fail = (code) => Object.assign(new Error(tr(WORDS[code])), { code });

    async function ask(feature, input, opt = {}) {
      const f = P.FEATURES[feature];
      if (!f || f.kind !== "ai" || !P.can(feature)) throw fail("locked");
      const test = P.source === "test", to = url();
      if (!to) throw fail("setup");
      const headers = { "Content-Type": "application/json" };
      if (test) headers["X-ElaGo-Test"] = "premium";         // believed only by the test server on this computer
      else {
        const pass = account() && await account().token().catch(() => null);
        if (!pass) throw fail("signin");
        headers.Authorization = "Bearer " + pass; headers.apikey = cfg.accountKey;
      }
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), WAIT_MS), cancel = () => stop.abort();
      if (opt.signal) opt.signal.addEventListener("abort", cancel, { once: true });
      try {
        let r;
        try { r = await fetch(to, { method: "POST", headers, body: JSON.stringify({ feature, input, lang }), signal: stop.signal, cache: "no-store" }); }
        catch (e) { throw opt.signal && opt.signal.aborted ? e : fail("offline"); }
        const d = await r.json().catch(() => null), why = d && d.error;
        if (r.ok && d && typeof d.text === "string") return { text: d.text, test: !!d.test };
        throw fail({ premium: "locked", signin: "signin", slow: "slow", day: "day", not_set_up: "setup" }[why] || "busy");
      } finally { clearTimeout(t); if (opt.signal) opt.signal.removeEventListener("abort", cancel); }
    }
    return { ask, get ready() { return !!url(); } };
  }
  window.ElagoAI = { create };
})();
