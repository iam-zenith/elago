/* ElaGo! looks: Theme Colours, Route Line Colours and Map Styles, on top of the normal colours in theme.js.
   Used by the phone and by the car map (car/car-map.html), so both always match.

   Safety, checked each time a look is put on (never only by eye):
     · a look may change only the colours in ALLOWED. Traffic, arrival times and warnings are not in it,
       and are fixed in ElagoTheme.traffic (theme.js);
     · words on the turn card and road name stay readable (4.5 to 1);
     · the route line stands out from the land and roads it lies on (3 to 1 in light; its outline helps in dark), and
       is never close to a traffic colour.
   A colour that fails is left out, and the normal one is used. */
(function () {
  "use strict";
  const T = window.ElagoTheme;
  const ALLOWED = {
    ui: ["nav-banner", "turn-card", "turn-line", "nav-then", "accent", "accent-text", "accent-press", "directions", "directions-icon", "directions-text"],
    route: ["line", "casing"],
    map: ["land", "landLow", "residential", "commercial", "industrial", "hospital", "school", "cemetery", "park", "parkEdge", "wood", "grass",
      "farmland", "sand", "wetland", "water", "waterDeep", "shore", "waterLine", "building", "buildEdge", "building3d", "bLow", "bMid", "bTall",
      "bTower", "casing", "minor", "major", "majorCase", "motorway", "motorCase", "tunnel"]
  };
  const ROUTE_LIES_ON = ["land", "residential", "commercial", "minor", "major", "motorway"];

  /* ---------- Colour sums ---------- */
  const rgb = (h) => /^#[0-9a-f]{6}$/i.test(h || "") ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) : null;
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const light = (h) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  function lab(h) {
    const [r, g, b] = rgb(h).map(lin), f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }
  const apart = (a, b) => { const p = lab(a), q = lab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };   // under about 25: could be mixed up

  /* ---------- The looks ---------- */
  // The turn card and the Directions button take the look's own colour here (normally charcoal with a thin edge, and light grey)
  const ui = (banner, then, accent, press, dBanner, dThen, dAccent, dPress, dText) => ({
    light: { ui: { "nav-banner": banner, "turn-card": banner, "turn-line": "transparent", "nav-then": then, accent, "accent-text": accent, "accent-press": press, directions: accent, "directions-icon": "#FFFFFF", "directions-text": accent } },
    dark: { ui: { "nav-banner": dBanner, "turn-card": dBanner, "turn-line": "transparent", "nav-then": dThen, accent: dAccent, "accent-text": dText, "accent-press": dPress, directions: dAccent, "directions-icon": "#FFFFFF", "directions-text": dText } }
  });
  const route = (line, casing, dLine, dCasing) => ({ light: { route: { line, casing } }, dark: { route: { line: dLine, casing: dCasing } } });
  const LOOKS = {
    theme: [
      { id: "ocean", name: "Ocean", ...ui("#0B5C8A", "#094B71", "#0B6BA8", "#08527F", "#0A3D5C", "#072D44", "#1477B8", "#0F5F94", "#7CC4F5") },
      { id: "plum", name: "Plum", ...ui("#6A2C70", "#54225A", "#8A2F92", "#6D2474", "#4A1F50", "#36163B", "#A03FA9", "#80318A", "#E3A1EA") },
      { id: "rose", name: "Rose", ...ui("#9C2C5E", "#7E234C", "#B8326E", "#962858", "#631B3C", "#4A142D", "#C23D79", "#9E3062", "#FFA3C8") },
      { id: "slate", name: "Slate", ...ui("#37474F", "#2A373D", "#455A64", "#35464E", "#2B3940", "#1F2A2F", "#546E7A", "#435963", "#B4C7D0") }
    ],
    route: [
      { id: "violet", name: "Violet", ...route("#6D28D9", "#2E1065", "#C4A7FF", "#6D28D9") },
      { id: "indigo", name: "Indigo", ...route("#3538CD", "#1E1B6B", "#A5B4FC", "#4338CA") },
      { id: "magenta", name: "Magenta", ...route("#B5179E", "#560A4B", "#FF9BEF", "#A21891") },
      { id: "teal", name: "Deep Teal", ...route("#0B6478", "#063540", "#7FE3F5", "#0E7490") }
    ],
    map: [
      { id: "paper", name: "Paper",
        light: { map: { land: "#F4F1EA", landLow: "#F1EDE4", residential: "#EFEBE1", commercial: "#F0E9DE", industrial: "#EAE8E3", park: "#CFE3BF", parkEdge: "#B5D0A2", wood: "#C4DBB3", grass: "#D8E8C8",
          farmland: "#EFEDDB", water: "#A9CFE0", waterDeep: "#98C3D7", shore: "#CBE3EC", waterLine: "#A9CFE0", building: "#E5E0D5", buildEdge: "#D5CEC0", casing: "#D9D3C6" } },
        dark: { map: { land: "#24221F", landLow: "#24221F", residential: "#282622", commercial: "#2B2823", industrial: "#272624", park: "#263227", parkEdge: "#33432F", wood: "#233024", grass: "#273428",
          farmland: "#28291F", water: "#14202A", waterDeep: "#101A22", shore: "#24333F", waterLine: "#14202A", building: "#35322C", buildEdge: "#45413A" } } },
      { id: "mist", name: "Mist",
        light: { map: { land: "#EFF2F6", landLow: "#EBEFF4", residential: "#E8ECF2", commercial: "#ECEBF1", industrial: "#E4E8ED", park: "#C5E0D2", parkEdge: "#A9CDBB", wood: "#BBD9CA", grass: "#D0E6DB",
          farmland: "#E9EFEA", water: "#A6C8EA", waterDeep: "#94BAE0", shore: "#C9DFF4", waterLine: "#A6C8EA", building: "#DFE4EB", buildEdge: "#CDD5DF", casing: "#D3DAE3" } },
        dark: { map: { land: "#171C24", landLow: "#171C24", residential: "#1A2029", commercial: "#1C212B", industrial: "#191E27", park: "#18302C", parkEdge: "#23423C", wood: "#172C29", grass: "#19312D",
          farmland: "#1A242A", water: "#0A121D", waterDeep: "#080E17", shore: "#1A293A", waterLine: "#0A121D", building: "#232B37", buildEdge: "#2E3947" } } }
    ]
  };
  const FEATURE = { theme: "themeColors", route: "routeAccents", map: "mapStyles" };
  const find = (kind, id) => (LOOKS[kind] || []).find((l) => l.id === id) || null;

  /* ---------- Putting one on ---------- */
  const copy = (o) => JSON.parse(JSON.stringify(o)), BASE = { light: copy(T.light), dark: copy(T.dark) };
  // What is wrong with these colours for one mode (empty = safe). c = { ui, route, map }, complete
  function problems(c, mode) {
    const bad = [], traffic = Object.values(T.traffic), d = mode === "dark";
    const need = (part, what, a, b, min) => { if (!rgb(a) || !rgb(b)) bad.push([part, what + ": not a plain colour"]); else if (contrast(a, b) < min) bad.push([part, what + " " + contrast(a, b).toFixed(2) + " (needs " + min + ")"]); };
    need("ui", "words on the turn card", c.ui["nav-on-banner"], c.ui["turn-card"], 4.5);
    need("ui", "words in the mini window", "#FFFFFF", c.ui["nav-banner"], 4.5);
    need("ui", "words on the Then card", c.ui["nav-on-banner"], c.ui["nav-then"], 4.5);
    if (c.ui.accent) { need("ui", "words on buttons", "#FFFFFF", c.ui.accent, 4.5); need("ui", "coloured words", c.ui["accent-text"], d ? "#1C2634" : "#FFFFFF", 4.5); }
    ROUTE_LIES_ON.forEach((k) => { if (rgb(c.map[k])) need("route", "route on " + k, c.route.line, c.map[k], 3); });
    need("route", "route and its outline", c.route.line, c.route.casing, 1.5);
    traffic.forEach((t) => { if (rgb(c.route.line) && apart(c.route.line, t) < 30) bad.push(["route", "route too close to traffic " + t]); });
    if (rgb(c.map.land)) traffic.slice(0, 4).forEach((t) => { if (apart(c.map.land, t) < 30) bad.push(["map", "land too close to traffic " + t]); });
    ["label", "labelSoft"].forEach((k) => need("map", k + " on the land", c.map[k], c.map.land, 4.5));
    return bad;
  }
  function mix(choice, mode) {
    const c = copy(BASE[mode]), out = [];
    // The map first, because the route has to stand out from it
    for (const kind of ["theme", "map", "route"]) {
      const l = find(kind, choice[kind]), part = kind === "theme" ? "ui" : kind;
      if (!l) continue;
      const had = c[part], before = problems(c, mode).length;
      c[part] = Object.assign({}, had);
      for (const k in l[mode][part]) if (ALLOWED[part].includes(k)) c[part][k] = l[mode][part][k];
      const bad = problems(c, mode);
      if (bad.length > before) { c[part] = had; out.push(kind + " " + l.id + " (" + mode + "): " + bad.map((b) => b[1]).join("; ")); }
    }
    return { c, out };
  }
  let now = {};
  // choice: { theme, route, map } with ids, or nothing for the normal colours. Says what was refused (normally nothing)
  function apply(choice) {
    now = {};
    for (const kind in LOOKS) if (choice && find(kind, choice[kind])) now[kind] = choice[kind];
    const refused = [];
    for (const mode of ["light", "dark"]) {
      const { c, out } = mix(now, mode);
      T[mode].ui = c.ui; T[mode].route = c.route; Object.assign(T[mode].map, c.map);
      refused.push(...out);
    }
    T.write();
    if (window.ElagoStyle) ElagoStyle.refreshColors();
    if (refused.length) console.warn("Look not safe, normal colours used:", refused.join(" | "));
    return refused;
  }
  window.ElagoLooks = { LOOKS, FEATURE, find, apply, problems, mix, get current() { return Object.assign({}, now); } };
})();
