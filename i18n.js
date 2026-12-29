/* ElaGo! languages
   ------------------------------------------------------------------
   Every word on screen and every spoken direction goes through here.
   The words for each language live in the "lang" folder, one file per
   language (lang/ms.js, lang/zh.js, ...). English is built in.

   To add a language: copy lang/ms.js, translate the right-hand side of
   each line, add the language to LANGS below, and upload both files.
   Anything not translated simply stays in English.
   ------------------------------------------------------------------ */
(function () {
  "use strict";

  // code: file name · name: as people write it · locale: dates and times
  // voice: spoken directions · map: label language on the map · dir: rtl for right-to-left
  const LANGS = [
    { code: "en", name: "English",          locale: "en",    voice: "en-US", map: "en" },
    { code: "ms", name: "Bahasa Melayu",    locale: "ms-MY", voice: "ms-MY", map: "ms" },
    { code: "id", name: "Bahasa Indonesia", locale: "id-ID", voice: "id-ID", map: "id" },
    { code: "zh", name: "中文（简体）",      locale: "zh-CN", voice: "zh-CN", map: "zh" },
    { code: "ta", name: "தமிழ்",             locale: "ta-IN", voice: "ta-IN", map: "ta" },
    { code: "hi", name: "हिन्दी",             locale: "hi-IN", voice: "hi-IN", map: "hi" },
    { code: "ja", name: "日本語",            locale: "ja-JP", voice: "ja-JP", map: "ja" },
    { code: "ar", name: "العربية",           locale: "ar",    voice: "ar-SA", map: "ar", dir: "rtl" },
    { code: "es", name: "Español",          locale: "es-ES", voice: "es-ES", map: "es" },
    { code: "fr", name: "Français",         locale: "fr-FR", voice: "fr-FR", map: "fr" },
    { code: "pt", name: "Português",        locale: "pt-BR", voice: "pt-BR", map: "pt" }
  ];

  const read = (k, d) => { try { const v = localStorage.getItem("elago." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };

  // Your choice, or else the first of your device's languages that ElaGo! speaks
  function pick() {
    const saved = read("lang", null);
    if (saved && LANGS.some((l) => l.code === saved)) return saved;
    const wanted = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || "en"]);
    for (const w of wanted) {
      const c = String(w).toLowerCase().split("-")[0];
      if (LANGS.some((l) => l.code === c)) return c;
    }
    return "en";
  }

  const code = pick();
  const lang = LANGS.find((l) => l.code === code);
  const dicts = {};
  let dict = null;

  // t("Turn on") → "Hidupkan"; t("{n} min ago", { n: 5 }) → "5 minit lalu"
  function t(key, vars) {
    let s = (dict && dict[key]) || key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m));
    return s;
  }

  // Words already on the page (index.html) are matched by their English text
  const ATTRS = ["aria-label", "placeholder", "title"];
  function translateDom(root) {
    if (!dict) return;
    const skip = (el) => el.closest && el.closest("svg, script, style, #map, .test-panel, [data-no-translate]");
    const walker = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    nodes.forEach((n) => {
      const raw = n.nodeValue, key = raw.trim();
      if (!key || !dict[key] || skip(n.parentElement)) return;
      n.nodeValue = raw.replace(key, dict[key]);
    });
    (root || document.body).querySelectorAll("[" + ATTRS.join("],[") + "]").forEach((el) => {
      if (skip(el)) return;
      ATTRS.forEach((a) => {
        const v = el.getAttribute(a);
        if (v && dict[v.trim()]) el.setAttribute(a, dict[v.trim()]);
      });
    });
    const meta = document.querySelector('meta[name="description"]');
    if (meta && dict[meta.content]) meta.content = dict[meta.content];
  }

  // For checking translations: every English text on the page
  function collectDom() {
    const out = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const k = n.nodeValue.trim();
      if (k && /[A-Za-z]/.test(k) && !(n.parentElement && n.parentElement.closest("svg, script, style, #map, .test-panel"))) out.add(k);
    }
    document.querySelectorAll("[" + ATTRS.join("],[") + "]").forEach((el) => {
      if (el.closest("svg, #map, .test-panel")) return;
      ATTRS.forEach((a) => { const v = el.getAttribute(a); if (v && /[A-Za-z]/.test(v)) out.add(v.trim()); });
    });
    return [...out];
  }

  document.documentElement.lang = lang.locale;
  if (lang.dir) document.documentElement.dir = lang.dir;

  window.ElagoI18n = {
    LANGS, code, lang, locale: lang.locale, voice: lang.voice, map: lang.map, rtl: lang.dir === "rtl",
    t, translateDom, collectDom,
    // Language files call this: ElagoI18n.add("ms", { "Turn on": "Hidupkan", ... })
    add(c, words) { dicts[c] = words; if (c === code) dict = words; },
    has: (key) => !!(dict && dict[key]),
    set(c) {
      try { localStorage.setItem("elago.lang", JSON.stringify(c)); } catch (e) { /* storage off */ }
      location.reload();
    }
  };

  // Load the chosen language's words before the app starts (English needs no file)
  if (code !== "en") document.write('<script src="lang/' + code + '.js"><\/script>');
})();
