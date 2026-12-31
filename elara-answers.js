/* Elara answers general questions (Premium). No AI company, no key, no account, nothing to download:
     · sums, units, the time and the date are worked out here, exactly;
     · single facts (how tall, capital, who invented) come from Wikidata, Wikipedia's own list of facts;
     · everything else is looked up on Wikipedia, and she reads out the part that fits the question.
   She never makes an answer up: nothing found means she says so. (Small AI models that run on the device were tried on
   2026-12-31 and gave wrong, even dangerous answers, so they are not used.)

   ElagoAnswers.create({ lang }).answer(question, { short, signal }) → { text, from: [{ title, url }] }, { cant: true } or null (nothing found) */
(function () {
  "use strict";
  const TALK_MS = 300000;

  /* ---------- Sums ---------- */
  const WORDS = [[/\b(multiplied by|times|darab|kali)\b|[x×](?=\s*[\d(])/gi, "*"], [/\b(divided by|over|bahagi|dibagi)\b|÷/gi, "/"], [/\b(plus|tambah|campur)\b/gi, "+"], [/\b(minus|tolak|kurang)\b|−/gi, "-"],
    [/\b(to the power of|kuasa)\b/gi, "^"], [/([\d.]+)\s*(%|percent|peratus|persen)\s*(of|daripada|dari)\s*/gi, "($1/100)*"]];
  // "what's 17 times 23?" → "17 × 23 = 391". Not a sum: null. Read here, never run as code
  function calc(text) {
    let s = " " + String(text).replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/[?=!]/g, " ").replace(/^\s*(what'?s|what is|whats|calculate|how much is|berapa(kah)?|kira|cuánto es|combien font|quanto é)\s+/i, "") + " ";
    WORDS.forEach(([a, b]) => { s = s.replace(a, b); });
    s = s.replace(/\s+/g, "");
    if (s.length > 80 || !/^[-+*/^().\d]+$/.test(s) || !/\d[)]*[-+*/^][-(]*[\d.]/.test(s) || /^\s*\d{1,4}[-/]\d{1,2}([-/]\d{1,4})?\s*\??\s*$/.test(text)) return null;
    const parts = s.match(/\d+\.?\d*|\.\d+|[-+*/^()]/g);
    if (!parts || parts.join("") !== s) return null;
    let i = 0;
    const atom = () => { const p = parts[i++]; if (p === "(") { const v = sum(); if (parts[i++] !== ")") throw 0; return v; } if (!/\d/.test(p || "")) throw 0; return +p; };
    const power = () => { const a = atom(); if (parts[i] === "^") { i++; return Math.pow(a, sign()); } return a; };
    const sign = () => parts[i] === "-" ? (i++, -sign()) : parts[i] === "+" ? (i++, sign()) : power();
    const product = () => { let v = sign(); while (parts[i] === "*" || parts[i] === "/") v = parts[i++] === "*" ? v * sign() : v / sign(); return v; };
    const sum = () => { let v = product(); while (parts[i] === "+" || parts[i] === "-") v = parts[i++] === "+" ? v + product() : v - product(); return v; };
    try {
      const v = sum();
      if (i !== parts.length || !isFinite(v)) return null;
      return s.replace(/\*/g, " × ").replace(/\//g, " ÷ ").replace(/(.)([-+])/g, "$1 $2 ") + " = " + (Math.abs(v) < 1e15 ? +v.toPrecision(12) : v.toExponential(6)).toLocaleString("en-US", { maximumFractionDigits: 8 });
    } catch (e) { return null; }
  }

  /* ---------- Units, time and date ---------- */
  const UNITS = {};
  [["length", { "km|kilometers?|kilometres?|kilometer": 1000, "m|meters?|metres?|meter": 1, "cm|centimeters?|centimetres?|sentimeter": 0.01, "mm|millimeters?|millimetres?|milimeter": 0.001, "miles?|mi|batu": 1609.344, "ft|feet|foot|kaki": 0.3048, "inch|inches|in|inci": 0.0254, "yards?|yd|ela": 0.9144 }],
   ["weight", { "kg|kilos?|kilograms?|kilogram": 1000, "g|grams?|gram": 1, "lbs?|pounds?|paun": 453.59237, "oz|ounces?|auns": 28.349523125, "tonnes?|tan": 1e6 }],
   ["volume", { "l|liters?|litres?|liter": 1, "ml|milliliters?|millilitres?|mililiter": 0.001, "gallons?|gal|gelen": 3.785411784 }],
   ["speed", { "km/h|kmh|kph": 1, "mph": 1.609344 }]].forEach(([kind, o]) => { for (const k in o) k.split("|").forEach((p) => { UNITS[p.replace(/s\?$/, "")] = UNITS[p.replace(/\?/g, "")] = { kind, by: o[k] }; }); });
  const num = (v) => (Math.abs(v) >= 100 ? +v.toFixed(1) : +v.toPrecision(4)).toLocaleString("en-US", { maximumFractionDigits: 6 });
  function units(q) {
    const t = q.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1");
    const d = /(-?\d+(?:\.\d+)?)\s*(?:°|degrees?|darjah)?\s*(c|f|celsius|fahrenheit)\s+(?:in|to|into|ke|dalam)\s+(?:°|degrees?|darjah)?\s*(c|f|celsius|fahrenheit)\b/.exec(t);
    if (d && d[2][0] !== d[3][0]) return num(+d[1]) + " °" + d[2][0].toUpperCase() + " = " + num(d[2][0] === "c" ? +d[1] * 9 / 5 + 32 : (+d[1] - 32) * 5 / 9) + " °" + d[3][0].toUpperCase();
    let m = /(\d+(?:\.\d+)?)\s*([a-z/]+)\s+(?:in|to|into|ke|dalam)\s+([a-z/]+)/.exec(t), n, a, b;
    if (m) [, n, a, b] = m; else if ((m = /how many ([a-z/]+) (?:are |is )?(?:in|per) (?:an? )?(\d+(?:\.\d+)?)?\s*([a-z/]+)/.exec(t))) [, b, n, a] = m; else return null;
    const x = UNITS[a], y = UNITS[b];
    return x && y && x.kind === y.kind && a !== b ? num(+(n || 1)) + " " + a + " = " + num((n || 1) * x.by / y.by) + " " + b : null;
  }
  function clock(q, code) {
    if (/\bin (?!malaysia)[a-z]/i.test(q)) return null;                       // the time somewhere else: not known here
    const now = new Date();
    if (/^\W*(what('s| is) the time|what time is it|pukul berapa( sekarang)?|jam berapa( sekarang)?)\b[\s\S]{0,12}$/i.test(q)) return now.toLocaleTimeString(code, { hour: "numeric", minute: "2-digit" });
    if (/^\W*(what('s| is) (the date|today's date)|what (day|date) is (it|today)|hari ini hari apa|hari apa hari ini|berapa haribulan)\b[\s\S]{0,12}$/i.test(q)) return now.toLocaleDateString(code, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    return null;
  }

  /* ---------- Facts ---------- */
  // Things nobody can look up: making something up, opinions, news of today
  const CANT = /\b(write|poem|joke|story|wish for|translate|how are you|i feel|should i|do you (like|think|love)|tulis|pantun|lawak|cerita(kan)? (lawak|dongeng)|terjemah|buatkan|last night|yesterday|semalam|right now|latest|today'?s? (news|score|weather)|cuaca|weather|berita|price of|harga)\b/i;
  const STOP = new Set(("a an the is are was were be been do does did can could should would will of in on at to for from by with and or it its this that these those there what which who whom whose when where why how much many long big i me my we us our you your he she they them his her their " +
    "tell about explain please elara have has had get make made use used mean means called name some any than then also most " +
    "apa apakah siapa siapakah bila bilakah mana kenapa mengapa bagaimana macam berapa yang di ke dari dan itu ini ialah adalah kita saya kami perlu tentang terangkan ceritakan dengan untuk pada").split(" "));
  const stem = (w) => w.length > 4 ? w.replace(/(ies)$/, "y").replace(/(ing|ed|es|s|est|er)$/, "") : w;
  // Different words for the same thing, after stem()
  const SAME = { heavy: "weight", heavi: "weight", weigh: "weight", bigg: "big", larg: "big", large: "big" };
  const keys = (t) => (String(t).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !STOP.has(w)).map(stem).map((w) => SAME[w] || w);
  const tidy = (t) => t.replace(/\(\s*[;,]?\s*\)/g, "").replace(/\s+([,.;])/g, "$1").replace(/\s+/g, " ").trim();
  // Sentences, without cutting at "St." or "1.5"
  const sentences = (t) => tidy(t).replace(/([.!?])\s+(?=[\p{Lu}\d"“])/gu, "$1\n").replace(/([。！？])/g, "$1\n").split("\n").reduce((a, x) => { if (a.length && /(\b(St|Dr|Mr|Mrs|Ms|No|c|ca|b|d|vs|Jr|Sr|Dato|Bin)|\b\p{Lu})\.$/u.test(a[a.length - 1])) a[a.length - 1] += " " + x; else if (x.trim()) a.push(x.trim()); return a; }, []);
  const upTo = (list, n) => { let o = list[0] || ""; for (let i = 1; i < list.length && (o + " " + list[i]).length <= n; i++) o += " " + list[i]; return o.length > n * 1.7 ? o.slice(0, n).replace(/\s+\S*$/, "") + "…" : o; };

  // The encyclopedia in the question's own language, where the letters or first words give it away
  const tongue = (q, own) => /[぀-ヿ]/.test(q) ? "ja" : /[一-鿿]/.test(q) ? "zh" : /[஀-௿]/.test(q) ? "ta" : /[ऀ-ॿ]/.test(q) ? "hi" : /[؀-ۿ]/.test(q) ? "ar"
    : /\b(siapa|siapakah|apa|apakah|kenapa|mengapa|terangkan|ceritakan|berapa|bila|bilakah|bagaimana|bagaimanakah|macam mana|mana)\b/i.test(q) ? (own === "id" ? "id" : "ms")
    : /^\s*(who|what|why|how|when|where|which|tell|explain|is|are|does|did|can)\b/i.test(q) ? "en" : own;
  async function wiki(l, params, signal) {
    const r = await fetch("https://" + l + ".wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&explaintext=1&prop=extracts|info|pageprops&ppprop=disambiguation|wikibase_item&inprop=url&" + params, { signal });
    if (!r.ok) throw new Error("HTTP " + r.status);                               // busy is not the same as not found
    const d = await r.json();
    return Object.values(d.query && d.query.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0)).filter((p) => (p.extract || "").length > 40 && !(p.pageprops && "disambiguation" in p.pageprops));
  }
  const ABOUT = /^\W*(?:hey |ok(?:ay)? )?(?:elara\W+)?(?:please |tolong )?(?:can you |could you |boleh )?(?:tell me (?:more )?about|who(?:'s| is| was| are| were)|what(?:'s| is| are| was| were)|define|terangkan(?: tentang)?|ceritakan tentang|siapa(?:kah)?(?: itu)?|apa(?:kah)?(?: itu| maksud))\s+(?:an? |the )?(.+?)\W*$/i;
  // One fact about one thing: what is asked → Wikidata's properties, the first one that is filled in
  const SINGLE = [
    [["P36"], "Capital", /\b(capital( city)?|ibu (kota|negara|negeri))\b/i], [["P1082"], "Population", /\b(population|how many people( live)?( in)?|(jumlah |bilangan )?penduduk)\b/i],
    [["P2044", "P2048"], "Height", /\b(how (tall|high)|height|elevation|(berapa(kah)? )?(tinggi|ketinggian))\b/i], [["P2046"], "Area", /\b(how (big|large)|area|(berapa(kah)? )?(besar|luas|keluasan))\b/i],
    [["P2043"], "Length", /\b(how long|length|(berapa(kah)? )?(panjang))\b/i], [["P2067"], "Weight", /\b(how heavy|weigh(t|s)?|mass|(berapa(kah)? )?berat)\b/i],
    [["P6"], "Prime minister", /\b(prime minister|perdana menteri)\b/i], [["P35"], "President", /\b(president|presiden)\b/i], [["P38"], "Currency", /\b(currency|money|mata ?wang)\b/i],
    [["P37"], "Official language", /\b((official )?languages?( do they speak| spoken)?|bahasa( rasmi)?)\b/i], [["P61"], "Inventor", /\b(invent(ed|or)?|pencipta|mencipta|cipta)\b/i], [["P50"], "Author", /\b(wrote|author|penulis|menulis|tulis)\b/i],
    [["P170"], "Artist", /\b(painted|painter|pelukis|melukis)\b/i], [["P112"], "Founder", /\b(founded|founder|pengasas|mengasaskan)\b/i, /^\W*(who|siapa)/i], [["P1619", "P571"], "Started", /\b(built|founded|established|opened|dibina|ditubuhkan|dibuka)\b/i, /\b(when|bila|year|tahun)/i],
    [["P569"], "Born", /\b(born|birthday|how old|lahir|dilahirkan|umur)\b/i, /\b(when|bila|how old|birthday|umur|berapa)/i], [["P19"], "Born in", /\b(born|lahir|dilahirkan)\b/i, /\b(where|mana)/i], [["P570"], "Died", /\b(die|died|death|meninggal( dunia)?|mati)\b/i, /\b(when|bila)/i]
  ];
  async function entities(ids, props, l, signal) {
    const r = await fetch("https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&languagefallback=1&languages=" + l + "&props=" + props + "&ids=" + ids.join("|"), { signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return (await r.json()).entities || {};
  }
  async function singleFact(q, l, signal) {
    if (/\b(second|last|former|previous|next|kedua|terakhir|bekas|sebelum|why|kenapa|mengapa)\b/i.test(q)) return null;
    const first = /\b(first|pertama)\b/i.test(q), f = SINGLE.find((x) => x[2].test(q) && (!x[3] || x[3].test(q)));
    if (!f || (first && !/^P(6|35)$/.test(f[0][0]))) return null;
    const thing = q.replace(f[2], " ").replace(/\b(first|pertama)\b/i, " ").replace(/[?!."“”,]/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w.toLowerCase())).join(" ");
    if (!thing) return null;
    const page = (await wiki(l, "generator=search&gsrlimit=2&exintro=1&exlimit=2&gsrsearch=" + encodeURIComponent(thing), signal))[0], id = page && page.pageprops && page.pageprops.wikibase_item;
    const want = keys(thing), has = new Set(keys(page ? page.title + " " + page.extract.slice(0, 300) : ""));
    if (!id || !want.every((w) => has.has(w))) return null;                       // not the thing that was meant
    const claims = (await entities([id], "claims", l, signal))[id].claims || {}, pid = f[0].find((p) => claims[p]);
    if (!pid) return null;
    let c = claims[pid].filter((x) => x.rank !== "deprecated" && x.mainsnak.datavalue && (first || !(x.qualifiers && x.qualifiers.P582)));
    const year = (x) => x.qualifiers && x.qualifiers.P585 && x.qualifiers.P585[0].datavalue ? x.qualifiers.P585[0].datavalue.value.time : "";
    const since = (x) => x.qualifiers && x.qualifiers.P580 && x.qualifiers.P580[0].datavalue ? x.qualifiers.P580[0].datavalue.value.time : "";
    if (first) c = c.filter(since).sort((x, y) => since(x).localeCompare(since(y))).slice(0, 1);
    else if (c.some((x) => x.rank === "preferred")) c = c.filter((x) => x.rank === "preferred");
    c.sort((x, y) => year(y).localeCompare(year(x)));
    if (!c.length) return null;
    const v = c[0].mainsnak.datavalue.value, from = [{ title: page.title, url: page.fullurl }], name = page.title.replace(/\s*\(.*\)$/, "");
    let out = "";
    if (v.time) {
      if (v.precision < 9) return null;
      const [, sign, y, m, d] = /^([+-])0*(\d+)-(\d\d)-(\d\d)/.exec(v.time);
      if (sign === "-") return null;
      out = v.precision >= 11 ? new Date(Date.UTC(+y, m - 1, +d)).toLocaleDateString(l === "en" ? "en-GB" : l, { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }) : y;
      if (/\b(how old|umur)\b/i.test(q) && !claims.P570 && v.precision >= 11) { const n = new Date(); out += " (" + (n.getFullYear() - y - (n.getMonth() + 1 < +m || (n.getMonth() + 1 === +m && n.getDate() < +d) ? 1 : 0)) + ")"; }
    } else if (v.amount) {
      if (c.length > 1 && !year(c[0]) && f[0][0] !== "P1082") { const all = c.map((x) => +x.mainsnak.datavalue.value.amount); if (Math.max(...all) > 1.3 * Math.min(...all)) return null; }   // it depends: the page explains it better
      const unit = /Q\d+$/.exec(v.unit), u = unit && (await entities([unit[0]], "labels", l, signal))[unit[0]];
      out = (+v.amount).toLocaleString("en-US", { maximumFractionDigits: 2 }) + (u && u.labels[l] ? " " + u.labels[l].value + (l === "en" && /(metre|gram|mile|tonne)$/.test(u.labels[l].value) && +v.amount !== 1 ? "s" : "") : "") + (pid === "P1082" && year(c[0]) ? " (" + year(c[0]).slice(1, 5) + ")" : "");
    } else if (v.id) {
      const ids = c.slice(0, 4).map((x) => x.mainsnak.datavalue.value.id), e = await entities(ids, "labels", l, signal);
      out = ids.map((i) => e[i] && e[i].labels[l] && e[i].labels[l].value).filter(Boolean).join(", ");
    }
    return out ? { text: name + ": " + (l === "en" ? (first ? "first " : "") + (pid === "P1619" ? "opened" : f[1].toLowerCase()) + " " : l === "ms" ? f[2].exec(q)[0].toLowerCase().replace(/^berapa(kah)? /, "") + (first ? " pertama" : "") + " " : "") + out + ".", from } : null;
  }
  const plain = (t) => sentences(t.split("\n").filter((x) => /[.!?。]$/.test(x.trim())).join(" "));   // no headings or lists
  async function lookUp(q, l, n, signal) {
    const about = ABOUT.exec(q), subject = about && about[1], why = /^\W*(why|kenapa|mengapa)\b/i.test(q), words = keys(q).map((w) => ({ far: "distance", away: "distance", tall: "height", high: "height" })[w] || w);
    if (!words.length && /^[\x00-\x7f]*$/.test(q)) return null;
    const pages = await wiki(l, "generator=search&gsrlimit=4&exintro=1&exlimit=4&gsrsearch=" + encodeURIComponent(why ? q.replace(/[?!"“”]/g, " ").slice(0, 200) : ((subject || q).match(/[\p{L}\p{M}\p{N}'’-]+/gu) || []).filter((w) => !STOP.has(w.toLowerCase())).join(" ").slice(0, 200)), signal);
    if (!pages.length) return null;
    const foreign = !/^[\x00-\x7fÀ-ɏ]*$/.test(q);                            // no spaces between words: trust the search
    // The page whose title and first lines share the most with the question. The search's own order breaks ties
    const share = (t) => { const have = new Set(keys(t)); return words.filter((w) => have.has(w)).length / (words.length || 1); };
    const best = pages.map((p, i) => { const title = keys(p.title); return { p, score: share(p.title + " " + p.extract) + (why ? 0.1 : 0.6) * title.filter((w) => words.includes(w)).length / (title.length || 1) - i * 0.12 }; }).sort((a, b) => b.score - a.score)[0];
    if (!foreign && best.score < 0.5) return null;
    if (why) {
      for (const p of pages.slice(0, 2)) {
        const full = (await wiki(l, "pageids=" + p.pageid + "&exlimit=1&exsectionformat=plain", signal))[0], all = plain((full && full.extract) || p.extract);
        let top = null;
        all.forEach((x, k) => {
          if (!/\b(because|due to|caused?( by)?|reasons?|results? (of|from|in)|therefore|so that|prevents?|reduces?|kerana|disebabkan|supaya|mengurangkan|mengelakkan)\b/i.test(x)) return;
          const near = new Set(keys((all[k - 1] || "") + " " + x)), own = new Set(keys(x)), score = words.filter((w) => own.has(w)).length + 0.5 * words.filter((w) => near.has(w)).length - k * 0.01;
          if (words.filter((w) => near.has(w)).length / words.length >= 0.6 && (!top || score > top.score)) top = { k, score };
        });
        if (top) return { text: upTo(all.slice(top.k), n), from: [{ title: p.title, url: p.fullurl }] };
      }
      return null;
    }
    const page = best.p, from = [{ title: page.title, url: page.fullurl }], intro = sentences(page.extract), title = new Set(keys(page.title));
    const rest = words.filter((w) => !title.has(w));                               // what is asked about it
    if (foreign || !rest.length) return { text: upTo(intro, n), from };
    // Otherwise the few sentences, anywhere on the page, that fit what is asked
    const number = /\b(how (much|many|tall|high|long|big|heavy|old|far|deep|fast)|when|berapa|bila)\b/i.test(q) || /\b(biggest|largest|smallest|tallest|highest|longest|fastest|heaviest|oldest|paling|ter(besar|tinggi|panjang|kecil))\b/i.test(q);
    const record = !/\b(how|when|berapa|bila)\b/i.test(q) && number;
    // Numbers and records: only from the introduction. Deeper in, the numbers are usually about something else
    const full = number ? null : (await wiki(l, "pageids=" + page.pageid + "&exlimit=1&exsectionformat=plain", signal))[0];
    const all = plain((full && full.extract) || page.extract);
    let top = null;
    all.forEach((x, i) => {
      const have = new Set(keys(x)), hit = rest.filter((w) => have.has(w)).length;
      const score = hit / rest.length + 0.25 * words.filter((w) => title.has(w) && have.has(w)).length / (words.length || 1) + (number && /\d/.test(x) ? 0.25 : 0) + (words.some((w, k) => k && (" " + keys(x).join(" ") + " ").includes(" " + words[k - 1] + " " + w + " ") && (rest.includes(w) || rest.includes(words[k - 1]))) ? 0.3 : 0) - Math.min(i, 60) * 0.003 - (x.length > 420 ? 0.2 : 0);
      if (hit && (!/\b(how|when|berapa|bila)\b/i.test(q) || !number || /\d/.test(x)) && (!record || (" " + keys(x).join(" ") + " ").includes(" " + words.slice(0, 2).join(" ") + " ")) && (number || words.some((w) => title.has(w) && have.has(w))) && (!top || score > top.score)) top = { i, score, hit };
    });
    if (!top || top.hit / rest.length < (number ? 0.99 : 0.5)) return !number && best.score >= 0.95 ? { text: upTo(intro, n), from } : null;
    return { text: upTo(all.slice(top.i), n), from };
  }

  function create({ lang }) {
    let about = "", at = 0;
    async function answer(q, opt = {}) {
      const own = calc(q) || units(q) || clock(q, lang.code);
      if (own) return { text: own, from: [] };
      if (CANT.test(q)) return { cant: true };
      if (!navigator.onLine) return null;
      if (Date.now() - at > TALK_MS) about = "";
      // "How tall is it?": it = what we last talked about
      const it = /\b(it|he|she|they|him|them|dia|ia)\b/i, ask = about && it.test(q) && q.split(/\s+/).length < 9 ? q.replace(it, about) : q;
      const l = tongue(q, lang.wiki), n = (opt.short ? 230 : 420) * (/^(zh|ja)$/.test(l) ? 0.4 : 1);
      let a = await singleFact(ask, l, opt.signal) || await lookUp(ask, l, n, opt.signal);
      if (!a && l !== "en") a = await singleFact(ask, "en", opt.signal) || await lookUp(ask, "en", n, opt.signal);
      if (a) { about = a.from[0].title.replace(/\s*\(.*\)$/, ""); at = Date.now(); }
      return a;
    }
    return { answer };
  }
  window.ElagoAnswers = { create, calc, units };
})();
