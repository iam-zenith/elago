/* ElaGo! map style — "Liquid"
   A light "Explore" look and a dark "Navigate" look, drawn from the
   OpenFreeMap vector tiles (OpenMapTiles layout), with soft mountain
   shading, glowing shorelines, a 3D globe when zoomed out, and coloured
   place dots. Every colour that differs between the two looks is
   written as  T(light, dark).                                         */
(function () {
  "use strict";

  const CFG = window.ELAGO_CONFIG;
  const T = (light, dark) => ({ __t: true, light, dark });
  const dayNight = (a, b) => ({ __t: true, get light() { return a.light; }, get dark() { return b.dark; } });   // one colour by day, another one at night

  // The colours themselves are in theme.js, one set for light and one for dark
  const PAL = window.ElagoTheme, C = {};
  for (const k in PAL.light.map) C[k] = T(PAL.light.map[k], PAL.dark.map[k]);
  // The same colours again after a look changed them. applyTheme() then puts them on the map
  function refreshColors() { for (const k in C) { C[k].light = PAL.light.map[k]; C[k].dark = PAL.dark.map[k]; } }

  const REG = ["Noto Sans Regular"];
  const BOLD = ["Noto Sans Bold"];
  const ITAL = ["Noto Sans Italic"];
  // Place names: as written locally, or in your language where the map has them (Settings → Language)
  const LOCAL_NAME = ["coalesce", ["get", "name"], ["get", "name:latin"]];
  let NAME = LOCAL_NAME;
  function setLabelLanguage(code) {
    NAME = code ? ["coalesce", ["get", "name:" + code], ["get", "name"], ["get", "name:latin"]] : LOCAL_NAME;
  }
  try {
    if (JSON.parse(localStorage.getItem("elago.mapLabels")) === "mine" && window.ElagoI18n) setLabelLanguage(window.ElagoI18n.map);
  } catch (e) { /* storage off: local names */ }
  const trWord = (s) => (window.ElagoI18n ? window.ElagoI18n.t(s) : s);

  const isClass = (...c) => ["match", ["get", "class"], c, true, false];
  const notTunnel = ["!=", ["get", "brunnel"], "tunnel"];
  const isTunnel = ["==", ["get", "brunnel"], "tunnel"];
  const POI_SIDES = ["literal", ["left", [1.3, -1.6], "right", [-1.3, -1.6], "top", [0, 0.4]]];   // where a pin's name may go
  const POI_RANK = ["step", ["zoom"], 4, 15, 12, 16, 18, 17, 25];   // zoomed out: only the main places, zoomed in: all
  const fadeIn = (z0, z1, max = 1) => ["interpolate", ["linear"], ["zoom"], z0, 0, z1, max];

  // Road width grows with zoom. "widths" gives a size per road class,
  // e.g. { "motorway,trunk": 2, _: 1 } where "_" is every other class.
  const ZOOM_STEPS = [[6, 0.3], [12, 1.35], [16, 7], [20, 27]];
  // While navigating the map is close up and tilted, so roads need to be wider to look as thick as on the normal map
  const NAV_STEPS = [[6, 0.3], [12, 1.6], [14, 5], [16, 12.5], [20, 42]];
  const ROAD_SIZES = {
    "road-tunnel": [{ "motorway,trunk": 2.0, "primary,secondary": 1.7, _: 1.0 }],
    "road-casing": [{ "primary,secondary": 1.7, tertiary: 1.35, service: 0.6, _: 1.0 }, 1.6],
    "road-motorway-casing": [{ _: 2.0 }, 1.8],
    "road-minor": [{ service: 0.6, _: 1.0 }],
    "road-major": [{ "primary,secondary": 1.7, _: 1.35 }],
    "road-motorway": [{ _: 2.0 }]
  };
  /* By day: blue-grey highways with a darker edge, ramps about half as wide, light main roads with a fine edge that lie
     over the ramps, and thin light blue-grey streets without an edge. The sizes above are for the night map and for the
     lines on satellite photos. Here: the zoom, then the pixels for a highway, ramp, main road, other road and street */
  const DAY_STEPS = [[6, 0.6, 0.2, 0.5, 0.4, 0.2], [12, 2.8, 0.9, 1.7, 1, 0.6], [14, 6.1, 4, 4, 2.3, 1.6], [16, 13.4, 9, 10.5, 8, 6.2], [20, 52, 34, 45, 36, 27]];
  const DAY_NAV = NAV_STEPS.map(([z, f]) => [z, 2 * f, 1.25 * f, 1.7 * f, 1.35 * f, f]);
  const MAIN = ["primary", "secondary"], RAMP = ["==", ["get", "ramp"], 1], BRIDGE = ["==", ["get", "brunnel"], "bridge"];
  const byClass = (c, a, b) => ["match", ["get", "class"], c, a, b];
  const DAY_SIZES = {
    "road-tunnel": (h, r, m, o, s) => byClass(["motorway", "trunk"], ["case", RAMP, r, h], byClass(MAIN, m, byClass("tertiary", o, s))),
    "road-casing": (h, r, m, o, s) => byClass("tertiary", ["case", RAMP, s, o], byClass(MAIN, ["case", RAMP, o, 0], 0)),   // other roads, slip roads
    "road-minor": (h, r, m, o, s) => byClass("service", 0.6 * s, s),
    "road-highway-edge": (h, r) => ["case", RAMP, r + 1.5, h + 1.5],
    "road-ramp": (h, r) => r,
    "road-main-edge": (h, r, m) => m + 1.2,
    "road-major": (h, r, m) => byClass(MAIN, ["case", RAMP, 0, m], 0),
    "road-motorway": (h, r) => ["case", RAMP, ["case", BRIDGE, r, 0], h]           // flyovers go over the main roads
  };
  let wide = false;                                     // while navigating
  function roadSize(id) {
    const day = ["interpolate", ["exponential", 1.5], ["zoom"]];
    if (DAY_SIZES[id]) for (const [z, ...px] of wide ? DAY_NAV : DAY_STEPS) day.push(z, DAY_SIZES[id](...px));
    const night = ROAD_SIZES[id] ? roadWidth(ROAD_SIZES[id][0], ROAD_SIZES[id][1] || 0, wide ? NAV_STEPS : ZOOM_STEPS) : 0;
    return T(DAY_SIZES[id] ? day : night, night);
  }
  function wideRoads(map, on) {
    wide = !!on;
    const day = lastTheme === "light" && !satOn;
    for (const id of new Set([...Object.keys(ROAD_SIZES), ...Object.keys(DAY_SIZES)])) {
      if (map.getLayer(id)) map.setPaintProperty(id, "line-width", resolve(roadSize(id), day ? "light" : "dark"));
    }
    if (map.getLayer("road-oneway")) map.setLayoutProperty("road-oneway", "visibility", day && !wide ? "visible" : "none");
  }
  // Live traffic stays slimmer than the roads, so the road shows on both sides
  const TRAFFIC_STEPS = [[6, 0.25], [12, 1], [16, 3.2], [20, 14]];
  const trafficWidth = (widths) => roadWidth(widths, 0, TRAFFIC_STEPS);
  function roadWidth(widths, extra = 0, steps = ZOOM_STEPS) {
    const expr = ["interpolate", ["exponential", 1.5], ["zoom"]];
    for (const [z, f] of steps) {
      const m = ["match", ["get", "class"]];
      for (const k in widths) if (k !== "_") m.push(k.split(","), widths[k] * f + extra);
      m.push(widths._ * f + extra);
      expr.push(z, m.length > 3 ? m : widths._ * f + extra);
    }
    return expr;
  }

  // Place pins: drawn in a 276 x 349 box, shown 24 css px wide.
  // The image is a whole number of css px tall, and PIN_TIP_LIFT is the exact distance
  // from its bottom edge to the pin's tip, so the tip sits on the place at every zoom.
  const PIN_W = 24, PIN_SCALE = PIN_W / 276, PIN_PAD = 2, PIN_TIP_Y = 348;
  const PIN_H = Math.ceil(349 * PIN_SCALE + PIN_PAD * 2);
  const PIN_TIP_LIFT = +(PIN_H - (PIN_PAD + PIN_TIP_Y * PIN_SCALE)).toFixed(3);
  // Sharp on every screen: drawn at the screen's own pixel density (2x, 3x, up to 4x)
  const IMG_PR = Math.min(4, Math.max(2, Math.ceil(window.devicePixelRatio || 1)));

  // Buildings grow up out of the ground as you zoom in (never thinner than a 1-storey shed)
  const BUILD_H = ["max", ["coalesce", ["get", "render_height"], 6], 3.5];
  const rise = (h) => ["interpolate", ["cubic-bezier", 0.42, 0, 0.58, 1], ["zoom"], 14.6, 0, 15.5, h];
  const HEIGHT_3D = rise(BUILD_H);
  const BASE_3D = rise(["coalesce", ["get", "render_min_height"], 0]);     // upper parts rise together with the rest
  // The theme's colour for its height, with a touch of the building's real colour where OpenStreetMap knows it
  const BUILD_TONE = ["interpolate", ["linear"], BUILD_H, 0, C.bLow, 15, C.bMid, 60, C.bTall, 180, C.bTower];
  const BUILD_COLOR = ["case", ["has", "colour"],
    ["interpolate", ["linear"], T(0.3, 0.12), 0, BUILD_TONE, 1, ["to-color", ["get", "colour"], "#B9BEC4"]], BUILD_TONE];

  /* Floors and windows on the 3D buildings. They're worked out on the graphics chip while it paints the walls,
     so there is nothing to download and no extra shapes to draw. MapLibre has no setting for this: its own small
     paint program for 3D blocks gets a few lines added on its way to the chip. After updating the files in
     maplibre/, check that windows still show: if its program changed, WALL_V or WALL_F has to follow.
     Skipped on lighter phones ("lite"), which keep plain blocks. */
  const WALL_V = "float t=mod(normal.x,2.0);", WALL_F = "in vec4 v_color;void main() {fragColor=v_color;";
  const WALL_OUT = "highp vec4 v_wall;", WALL_NIGHT = "highp float v_night;";
  const WALL_PAINT = `
    highp float tall = v_wall.z, up = v_wall.y;
    highp vec3 c = v_color.rgb / max(v_color.a, 0.001);
    if (v_wall.w > 0.5) {
      // Whole floors of about 3.5 m and window bays of about 3.4 m; towers get wide bands of glass
      highp float floors = max(1.0, floor(tall / 3.5 + 0.3)), tower = smoothstep(45.0, 80.0, tall);
      highp vec2 at = vec2(v_wall.x * 0.298 / 3.4, up / tall * floors);
      highp vec2 px = max(fwidth(at), vec2(0.0001)), f = fract(at), cell = floor(at);
      highp vec2 lo = mix(vec2(0.22, 0.28), vec2(0.07, 0.20), tower), hi = mix(vec2(0.78, 0.78), vec2(0.93, 0.86), tower);
      highp vec2 w = smoothstep(lo - px, lo + px, f) * (1.0 - smoothstep(hi - px, hi + px, f));
      // Too small to see one by one: fade to their average, so nothing flickers while driving
      highp vec2 seen = 1.0 - smoothstep(vec2(0.25), vec2(0.6), px);
      w = mix(hi - lo, w, seen);
      highp float glass = w.x * w.y * smoothstep(4.5, 6.0, tall);
      highp float dice = fract(sin(dot(cell + floor(tall * 7.0), vec2(12.9898, 78.233))) * 43758.5453);
      highp float clear = seen.x * seen.y;
      highp vec3 day = c * mix(vec3(0.70, 0.79, 0.88), vec3(0.62, 0.76, 0.90), tower) * mix(1.0, 0.94 + 0.12 * dice, clear);
      highp float lit = mix(0.2, step(0.8, dice), clear);
      highp vec3 dark = mix(c * 0.72, mix(vec3(0.93, 0.74, 0.45), vec3(0.72, 0.78, 0.84), step(0.95, dice) * clear), lit * 0.5);
      c = mix(c, mix(day, dark, v_night), glass * mix(0.8, 0.9, v_night));
      c *= mix(0.80, 1.0, smoothstep(0.0, min(9.0, tall), up));                       // darker near the ground
      highp float rim = max(fwidth(up), 0.0001);
      c *= 1.0 + 0.10 * smoothstep(tall - 0.9 - rim, tall - 0.9 + rim, up);           // a light edge under the roof
    }
    fragColor = vec4(min(c, 1.0) * v_color.a, v_color.a);`;
  function paintWalls() {
    const GL = window.WebGL2RenderingContext;
    if (!GL) return;
    const give = GL.prototype.shaderSource;
    GL.prototype.shaderSource = function (shader, code) {
      // "lite" is known only once app.js runs, so it is asked here. Computers always get the windows
      if (document.documentElement.classList.contains("lite") && /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent)) return give.call(this, shader, code);
      if (code.includes(WALL_F)) {
        code = code.replace(WALL_F, () => "in " + WALL_OUT + "in " + WALL_NIGHT + "in vec4 v_color;void main() {" + WALL_PAINT);
      } else if (code.includes(WALL_V) && code.includes("out vec4 v_color;")) {
        code = code.replace("out vec4 v_color;", () => "out vec4 v_color;out " + WALL_OUT + "out " + WALL_NIGHT)
          // Along the wall, height above the ground, height of the roof, and wall (1) or roof (0).
          // The night light is bluish (see LIGHT): that's how the program knows it's night
          .replace(WALL_V, () => WALL_V + "v_wall=vec4(a_normal_ed.w,(t>0.0?height:base)-height_terrain3d_offset,max(height-height_terrain3d_offset,0.1),a_normal_ed.z<8192.0?1.0:0.0);v_night=u_lightcolor.r<0.85?1.0:0.0;");
      }
      return give.call(this, shader, code);
    };
  }
  paintWalls();

  const shadowAt = (k) => ["interpolate", ["exponential", 1.6], ["zoom"], 15, ["literal", [0.6 * k, 0.8 * k]], 18, ["literal", [2.5 * k, 3.5 * k]], 20, ["literal", [6 * k, 8 * k]]];
  const SHADOW = shadowAt(1), SHADOW_3D = shadowAt(2.2), SHADOW_SEEN = fadeIn(15, 16);

  // Place types: colour, name shown on the place card, and OpenMapTiles classes
  const FAMILIES = [
    ["food",    "#E3203F", "Food & drink", ["restaurant", "fast_food", "bar", "beer", "ice_cream"]],
    ["cafe",    "#8F5038", "Café",         ["cafe"]],
    ["shop",    "#C22F8A", "Shop",         ["shop", "car", "grocery", "clothing_store", "bakery", "alcohol_shop", "convenience", "hairdresser", "jewelry", "mobile_phone", "furniture", "hardware", "laundry"]],
    ["transit", "#1259E8", "Transit",      ["bus", "railway", "ferry_terminal", "aerialway", "airport", "bicycle_rental"]],
    ["fuel",    "#DA560B", "Fuel",         ["fuel"]],
    ["parking", "#2540D6", "Parking",      ["parking"]],
    ["park",    "#14934C", "Outdoors",     ["park", "garden", "campsite", "playground", "zoo", "golf", "swimming", "stadium", "pitch"]],
    ["culture", "#8A28DC", "Culture",      ["museum", "art_gallery", "theatre", "cinema", "library", "monument", "castle", "attraction", "music"]],
    ["prayer",  "#07868F", "Place of prayer", ["place_of_worship"]],
    ["health",  "#A81C43", "Health",       ["hospital", "doctors", "pharmacy", "dentist", "veterinary"]],
    ["edu",     "#94690A", "Education",    ["school", "college", "town_hall", "police", "post"]],
    ["stay",    "#465CA0", "Stay",         ["lodging"]]
  ];
  const PLACE = ["place", "#4C6584", "Place"];
  const FAMILY_EXPR = ["match", ["get", "class"]];
  for (const [id, , , classes] of FAMILIES) FAMILY_EXPR.push(classes, id);
  FAMILY_EXPR.push("place");
  // Which pin: one per place type. Places of prayer: the mosque only for mosques and suraus,
  // a church for churches, a lamp for every other one.
  const PRAYER_PINS = [["prayer", ["muslim", "masjid", "mosque", "surau", "musholla", "musolla", "madrasah", "清真", "مسجد"]],
    ["worship", ["temple", "tokong", "kuil", "vihara", "gurdwara", "devasthan", "buddhist", "hindu", "taoist", "sikh", "寺", "宫", "宮", "庙", "廟"]],   // the name decides, some temples are filed as churches
    ["church", ["christian", "church", "gereja", "chapel", "cathedral", "katedral", "catholic", "baptist", "protestant", "anglican", "pentecostal", "教堂", "教会", "كنيسة"]]];
  const ABOUT = ["downcase", ["concat", ["coalesce", ["get", "subclass"], ""], " ", ["coalesce", ["get", "word"], ""], " ", ["coalesce", ["get", "name"], ""]]];
  const PIN_EXPR = ["concat", "poi-", ["case", ["==", ["get", "class"], "place_of_worship"],
    ["case", ...PRAYER_PINS.flatMap(([pin, words]) => [["any", ...words.map((w) => ["in", w, ABOUT])], pin]), "worship"], FAMILY_EXPR]];
  function pinFor(pl) {
    const fam = familyOf(pl.cls).id;
    if (fam !== "prayer") return fam;
    const about = [pl.subclass, pl.word, pl.kind, pl.name].join(" ").toLowerCase();
    const hit = PRAYER_PINS.find(([, words]) => words.some((w) => about.includes(w)));
    return hit ? hit[0] : "worship";
  }
  const POI_COLOR = ["match", FAMILY_EXPR];
  for (const [id, color] of FAMILIES) POI_COLOR.push(id, color);
  POI_COLOR.push(PLACE[1]);
  // The same colours mixed half with white, so the names stay easy to read on the dark map
  const pale = (hex) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.5 + 127).toString(16).padStart(2, "0")).join("");
  const POI_TEXT = T(POI_COLOR, POI_COLOR.map((v) => (typeof v === "string" && v[0] === "#" ? pale(v) : v)));

  // International route code (Asian Highway "AH2", European "E 35"), "" when none.
  // The tiles store Asian Highway codes only inside the route name, e.g. "Asian Highway AH2".
  const routeName = (i) => ["to-string", ["get", "route_" + i + "_name"]];
  const ahCode = (i) => ["slice", routeName(i), ["index-of", "AH", routeName(i)]];
  const INTL_REF = ["case",
    ["all", ["==", ["get", "route_1_network"], "AsianHighway"], ["in", "AH", routeName(1)]], ahCode(1),
    ["all", ["==", ["get", "route_2_network"], "AsianHighway"], ["in", "AH", routeName(2)]], ahCode(2),
    ["==", ["get", "route_1_network"], "e-road"], ["to-string", ["get", "route_1_ref"]],
    ["==", ["get", "route_2_network"], "e-road"], ["to-string", ["get", "route_2_ref"]],
    ""];

  function familyOf(cls) {
    for (const f of FAMILIES) if (f[3].includes(cls)) return { id: f[0], color: f[1], label: trWord(f[2]) };
    return { id: PLACE[0], color: PLACE[1], label: trWord(PLACE[2]) };
  }

  // Some roads carry two codes ("1;2"): show the first one
  const REF = ["to-string", ["get", "ref"]];
  const FIRST_REF = ["case", ["in", ";", REF], ["slice", REF, 0, ["index-of", ";", REF]], REF];

  // Road code capsules: green = international (AH2, E 35), navy = motorway,
  // white with navy edge = main road, grey = other
  const SHIELD = ["case",
    ["any", ["==", ["slice", ["get", "ref"], 0, 2], "AH"], ["==", ["slice", ["get", "ref"], 0, 2], "E "],
            ["==", ["get", "network"], "e-road"]], "intl",
    ["match", ["get", "class"], ["motorway", "trunk"], "motorway", ["primary"], "primary", "minor"]];

  // Bike lanes: paths built for bikes, and paths where bikes are welcome
  const BIKE_LANE = ["all", notTunnel, ["any", ["==", ["get", "subclass"], "cycleway"],
    ["all", ["match", ["get", "class"], ["path", "minor", "service", "track"], true, false], ["==", ["get", "bicycle"], "designated"]]]];
  const BIKE_SHARED = ["all", notTunnel, ["==", ["get", "class"], "path"], ["!=", ["get", "subclass"], "cycleway"],
    ["match", ["get", "bicycle"], ["yes", "permissive"], true, false]];
  const BIKE_ANY = ["any", BIKE_LANE, BIKE_SHARED];

  function layers() {
    return [
      { id: "land", type: "background",
        paint: { "background-color": ["interpolate", ["linear"], ["zoom"], 3, C.landLow, 8, C.land] } },

      // Land use, softly tinted
      { id: "landuse", type: "fill", source: "omt", "source-layer": "landuse",
        filter: isClass("residential", "commercial", "retail", "industrial", "hospital", "school", "university", "college", "cemetery", "railway"),
        paint: {
          "fill-color": ["match", ["get", "class"],
            ["commercial", "retail"], C.commercial,
            ["industrial", "railway"], C.industrial,
            ["hospital"], C.hospital,
            ["school", "university", "college"], C.school,
            ["cemetery"], C.cemetery,
            C.residential],
          "fill-opacity": fadeIn(8, 12, 0.85) } },

      // Sports pitches, stadiums and playgrounds
      { id: "landuse-sport", type: "fill", source: "omt", "source-layer": "landuse",
        minzoom: 13, filter: isClass("pitch", "stadium", "playground", "track"),
        paint: { "fill-color": ["match", ["get", "class"], ["playground"], C.playground, C.pitch],
                 "fill-outline-color": C.pitchEdge,
                 "fill-opacity": fadeIn(13, 14.5, 0.9) } },

      { id: "landcover", type: "fill", source: "omt", "source-layer": "landcover",
        paint: {
          "fill-color": ["match", ["get", "class"],
            ["wood", "forest"], C.wood,
            ["grass"], C.grass,
            ["farmland"], C.farmland,
            ["sand"], C.sand,
            ["ice"], C.ice,
            ["wetland"], C.wetland,
            C.grass],
          "fill-opacity": ["interpolate", ["linear"], ["zoom"],
            4, ["match", ["get", "class"], ["wood", "forest"], 0.35, ["farmland"], 0.6, ["ice", "sand"], 0.85, 0.4],
            12, ["match", ["get", "class"], ["wood", "forest"], 0.6, ["farmland"], 0.6, ["ice", "sand"], 0.85, 0.4]] } },

      // Mountain shading from open elevation data
      { id: "hillshade", type: "hillshade", source: "dem", maxzoom: 16,
        paint: {
          "hillshade-method": "igor",
          "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 3, 0.55, 10, 0.4, 15, 0.2],
          "hillshade-shadow-color": C.shadeDark,
          "hillshade-highlight-color": C.shadeLight,
          "hillshade-accent-color": C.shadeAccent } },

      { id: "relief", type: "color-relief", source: "dem", maxzoom: 16,
        layout: { visibility: "none" },
        paint: { "color-relief-opacity": 0.6,
                 "color-relief-color": ["interpolate", ["linear"], ["elevation"],
                   0, T("rgba(234,242,223,0)", "rgba(16,30,30,0)"),
                   150, T("#DDEDC8", "#14302A"),
                   500, T("#E8E4B6", "#2A3326"),
                   1000, T("#DFCB9C", "#3A3326"),
                   2000, T("#CBAA86", "#4A3A30"),
                   3000, T("#EEE8E2", "#5E5A5A"),
                   4500, T("#FFFFFF", "#8A8E96")] } },

      { id: "park", type: "fill", source: "omt", "source-layer": "park",
        paint: { "fill-color": C.park, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.35, 12, 0.65] } },
      { id: "park-edge", type: "line", source: "omt", "source-layer": "park", minzoom: 13,
        paint: { "line-color": C.parkEdge, "line-width": 1, "line-opacity": 0.7 } },

      // Water with a soft, glowing shoreline
      { id: "water", type: "fill", source: "omt", "source-layer": "water",
        filter: notTunnel,
        paint: { "fill-color": ["interpolate", ["linear"], ["zoom"], 2, C.waterDeep, 10, C.water] } },
      { id: "water-shore", type: "line", source: "omt", "source-layer": "water",
        minzoom: 9, filter: notTunnel,
        paint: { "line-color": C.shore,
                 "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.5, 14, 5, 18, 10],
                 "line-blur": ["interpolate", ["linear"], ["zoom"], 9, 1.5, 14, 4, 18, 8],
                 "line-offset": ["interpolate", ["linear"], ["zoom"], 9, 0.8, 14, 2.5, 18, 5],
                 "line-opacity": 0.75 } },
      { id: "satellite", type: "raster", source: "sat",
        layout: { visibility: "none" },
        paint: { "raster-fade-duration": 200, "raster-saturation": 0.05, "raster-contrast": 0.04 } },

      { id: "waterway", type: "line", source: "omt", "source-layer": "waterway",
        filter: notTunnel,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.waterLine,
                 "line-width": ["interpolate", ["linear"], ["zoom"], 8, ["match", ["get", "class"], "river", 1.2, 0.4], 14, ["match", ["get", "class"], "river", 4, 1.5], 18, ["match", ["get", "class"], "river", 10, 4]] } },

      { id: "aeroway", type: "line", source: "omt", "source-layer": "aeroway",
        minzoom: 11, filter: isClass("runway", "taxiway"),
        paint: { "line-color": C.runway,
                 "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 11, ["match", ["get", "class"], "runway", 3, 1], 17, ["match", ["get", "class"], "runway", 60, 18]] } },

      // Country and state borders: a faint glow under a fine dashed line
      { id: "boundary-glow", type: "line", source: "omt", "source-layer": "boundary",
        filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        layout: { "line-join": "round" },
        paint: { "line-color": C.boundaryGlow,
                 "line-width": ["interpolate", ["linear"], ["zoom"], 2, 3, 10, 9], "line-blur": 2 } },
      { id: "boundary-state", type: "line", source: "omt", "source-layer": "boundary",
        minzoom: 4, filter: ["all", [">", ["get", "admin_level"], 2], ["<=", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
        layout: { "line-join": "round" },
        paint: { "line-color": C.boundary, "line-dasharray": [3, 2], "line-opacity": 0.7,
                 "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.4, 10, 1] } },
      { id: "boundary", type: "line", source: "omt", "source-layer": "boundary",
        filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        layout: { "line-join": "round" },
        paint: { "line-color": C.boundary,
                 "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.8, 10, 1.6] } },

      // Roads in tunnels: faint
      { id: "road-tunnel", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 12, filter: ["all", isTunnel, isClass("motorway", "trunk", "primary", "secondary", "tertiary", "minor", "street")],
        layout: { "line-join": "round" },
        paint: { "line-color": C.tunnel, "line-opacity": 0.8, "line-dasharray": [2, 1],
                 "line-width": roadSize("road-tunnel") } },

      // Road casings, then fills
      { id: "road-casing", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 11,
        filter: ["all", notTunnel, isClass("primary", "secondary", "tertiary", "minor", "street", "service")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["match", ["get", "class"], MAIN, dayNight(C.casing, C.majorCase), C.casing],
                 "line-width": roadSize("road-casing"),
                 "line-opacity": fadeIn(11, 13) } },
      { id: "road-motorway-casing", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 8, filter: ["all", notTunnel, isClass("motorway", "trunk")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.motorCase, "line-width": roadSize("road-motorway-casing"), "line-opacity": T(0, 1) } },

      { id: "road-path", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 15, filter: ["all", notTunnel, isClass("path", "track")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.path, "line-dasharray": [0.1, 2.4], "line-opacity": fadeIn(15, 16, 0.8),
                 "line-width": ["interpolate", ["linear"], ["zoom"], 15, 1, 18, 2.4] } },

      { id: "road-minor", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 12, filter: ["all", notTunnel, isClass("minor", "street", "service")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.minor, "line-width": roadSize("road-minor") } },

      // By day only: the edges of highways and ramps, the ramps, then the edges of main roads
      { id: "road-highway-edge", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 8, filter: ["all", notTunnel, isClass("motorway", "trunk")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.motorCase, "line-width": roadSize("road-highway-edge"), "line-opacity": T(1, 0) } },
      { id: "road-ramp", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 5, filter: ["all", notTunnel, isClass("motorway", "trunk"), RAMP],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.motorway, "line-width": roadSize("road-ramp"), "line-opacity": T(1, 0) } },
      { id: "road-main-edge", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 9, filter: ["all", notTunnel, isClass(...MAIN), ["!", RAMP]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.majorCase, "line-width": roadSize("road-main-edge"), "line-opacity": T(1, 0) } },

      { id: "road-major", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 7, filter: ["all", notTunnel, isClass("primary", "secondary", "tertiary")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.major,
                 "line-width": roadSize("road-major") } },

      { id: "road-motorway", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 5, filter: ["all", notTunnel, isClass("motorway", "trunk")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.motorway, "line-width": roadSize("road-motorway") } },

      // By day only: small arrows on the one-way halves of main roads
      { id: "road-oneway", type: "symbol", source: "omt", "source-layer": "transportation",
        minzoom: 14, filter: ["all", notTunnel, isClass(...MAIN), ["!", RAMP], ["has", "oneway"]],
        layout: { visibility: T("visible", "none"), "symbol-placement": "line", "symbol-spacing": 220, "icon-image": "oneway", "icon-padding": 8,
                  "icon-rotate": ["match", ["get", "oneway"], -1, 180, 0], "icon-rotation-alignment": "map",
                  "icon-size": ["interpolate", ["linear"], ["zoom"], 14, 0.9, 16, 1.1, 18, 1.7] } },

      // Railways: grey line with white hatching
      { id: "rail", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 10, filter: ["all", notTunnel, isClass("rail", "transit")],
        paint: { "line-color": C.rail,
                 "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.8, 16, 3, 20, 6] } },
      { id: "rail-hatch", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 13, filter: ["all", notTunnel, isClass("rail", "transit")],
        paint: { "line-color": C.railDash, "line-dasharray": [2, 3],
                 "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.6, 16, 1.6, 20, 3.5] } },

      // Map details: public transport and cycling
      { id: "transit-lines-case", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 9, filter: isClass("rail", "transit"),
        layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
        paint: { "line-color": C.detailCase, "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2.5, 14, 5.5, 18, 9] } },
      { id: "transit-lines", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 9, filter: isClass("rail", "transit"),
        layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
        paint: { "line-color": C.transitLine,
                 "line-opacity": ["case", ["==", ["get", "brunnel"], "tunnel"], 0.65, 1],
                 "line-dasharray": ["literal", [1, 0]],
                 "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.2, 14, 3, 18, 5.5] } },
      { id: "cycle-lines-case", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 11, filter: BIKE_ANY,
        layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
        paint: { "line-color": C.cycleCase,
                 "line-width": ["interpolate", ["linear"], ["zoom"], 11, 2.4, 14, 4.6, 18, 8.5] } },
      { id: "cycle-lines", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 11, filter: BIKE_LANE,
        layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
        paint: { "line-color": C.cycleLine,
                 "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.2, 14, 2.6, 18, 5] } },
      { id: "cycle-shared", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 13, filter: BIKE_SHARED,
        layout: { visibility: "none", "line-join": "round" },
        paint: { "line-color": C.cycleLine, "line-dasharray": [2, 1.6],
                 "line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.2, 18, 4] } },

      // Buildings: flat footprints, plus 3D blocks when tilted or navigating
      // A soft shadow under each building gives the flat map some depth
      { id: "building-shadow", type: "fill", source: "omt", "source-layer": "building",
        minzoom: 15,
        filter: ["<=", ["coalesce", ["get", "render_min_height"], 0], 0],    // only parts on the ground, or stacked parts add up to black
        paint: { "fill-color": C.bShadow,
                 "fill-translate": SHADOW,
                 "fill-translate-anchor": "viewport",
                 "fill-opacity": SHADOW_SEEN } },
      { id: "building-flat", type: "fill", source: "omt", "source-layer": "building",
        minzoom: 14,
        paint: { "fill-color": C.building, "fill-outline-color": C.buildEdge,
                 "fill-opacity": fadeIn(14, 15.5) } },
      { id: "buildings", type: "fill-extrusion", source: "omt", "source-layer": "building",
        minzoom: 14.5,
        filter: ["!=", ["get", "hide_3d"], true],       // outlines of buildings that are also drawn in separate, exact parts
        paint: { "fill-extrusion-color": BUILD_COLOR,
                 "fill-extrusion-height": HEIGHT_3D,
                 "fill-extrusion-base": BASE_3D,
                 "fill-extrusion-opacity": 0,
                 "fill-extrusion-vertical-gradient": true } },

      /* ---------- Labels ---------- */
      { id: "water-name-line", type: "symbol", source: "omt", "source-layer": "waterway",
        minzoom: 12, filter: isClass("river", "canal"),
        layout: { "symbol-placement": "line", "text-field": NAME, "text-font": ITAL, "text-size": 12, "text-letter-spacing": 0.1 },
        paint: { "text-color": C.waterText, "text-halo-color": C.halo, "text-halo-width": 1.2 } },
      { id: "water-name", type: "symbol", source: "omt", "source-layer": "water_name",
        layout: { "text-field": NAME, "text-font": ITAL, "text-max-width": 8, "text-letter-spacing": 0.12,
                  "text-size": ["match", ["get", "class"], "ocean", 16, "sea", 14, 12] },
        paint: { "text-color": C.waterText, "text-halo-color": C.halo, "text-halo-width": 1.2 } },

      // Road codes in glass capsules (images drawn by makeImage below)
      { id: "road-shield", type: "symbol", source: "omt", "source-layer": "transportation_name",
        minzoom: 7, filter: ["all", ["has", "ref"], ["<=", ["get", "ref_length"], 7], isClass("motorway", "trunk", "primary")],
        layout: { "symbol-placement": "line", "symbol-spacing": ["interpolate", ["linear"], ["zoom"], 7, 300, 14, 450],
                  "icon-image": ["concat", "shield-", SHIELD], "icon-text-fit": "both",
                  "icon-rotation-alignment": "viewport", "text-rotation-alignment": "viewport",
                  "text-field": FIRST_REF, "text-font": BOLD, "text-size": 10.5, "text-letter-spacing": 0.03 },
        paint: { "text-color": ["match", SHIELD, "primary", "#17324F", "minor", "#3D4C5F", "#FFFFFF"] } },

      { id: "road-shield-intl", type: "symbol", source: "omt", "source-layer": "transportation_name",
        minzoom: 6, filter: ["all", isClass("motorway", "trunk", "primary"), ["!=", INTL_REF, ""]],
        layout: { "symbol-placement": "line", "symbol-spacing": ["interpolate", ["linear"], ["zoom"], 6, 380, 14, 600],
                  "icon-image": "shield-intl", "icon-text-fit": "both",
                  "icon-rotation-alignment": "viewport", "text-rotation-alignment": "viewport",
                  "text-field": INTL_REF, "text-font": BOLD, "text-size": 10.5, "text-letter-spacing": 0.03 },
        paint: { "text-color": "#FFFFFF" } },

      { id: "road-name", type: "symbol", source: "omt", "source-layer": "transportation_name",
        minzoom: 13,
        layout: { "symbol-placement": "line", "text-field": NAME, "text-font": REG,
                  "text-size": ["interpolate", ["linear"], ["zoom"], 13, ["match", ["get", "class"], ["primary", "secondary", "motorway", "trunk"], 11, 9.5], 18, 13.5],
                  "text-rotation-alignment": "map", "text-pitch-alignment": "viewport", "text-padding": 4 },
        paint: { "text-color": C.labelSoft, "text-halo-color": C.halo, "text-halo-width": 1.5 } },

      { id: "housenumber", type: "symbol", source: "omt", "source-layer": "housenumber",
        minzoom: 17.5,
        layout: { "text-field": ["get", "housenumber"], "text-font": REG, "text-size": 10 },
        paint: { "text-color": C.labelFaint, "text-halo-color": C.halo, "text-halo-width": 1 } },

      { id: "mountain-peak", type: "symbol", source: "omt", "source-layer": "mountain_peak",
        minzoom: 9, filter: ["all", ["has", "name"], ["has", "ele"], ["<=", ["get", "rank"], 5]],
        layout: { "text-field": ["format", "▲ ", { "font-scale": 0.8 }, NAME, {}, "\n", {},
                    ["concat", ["to-string", ["get", "ele"]], " m"], { "font-scale": 0.8 }],
                  "text-font": REG, "text-size": 11.5, "text-max-width": 8 },
        paint: { "text-color": T("#6B5A43", "#B8A58A"), "text-halo-color": C.halo, "text-halo-width": 1.3 } },

      // Places: a small ElaGo! pin in the place-type colour, name beside it.
      // The pin's tip sits exactly on the place. Tap one to open its card.
      // First the extra places kept inside the app (places-worker.js): they give way to the map's own.
      { id: "poi-more", type: "symbol", source: "more", "source-layer": "places", minzoom: 9.4,
        layout: { "icon-image": PIN_EXPR,
                  "icon-anchor": "bottom", "icon-offset": [0, PIN_TIP_LIFT],
                  "icon-size": ["interpolate", ["linear"], ["zoom"], 9.5, 0.7, 15, 0.85, 17, 1],
                  "symbol-sort-key": ["get", "rank"],
                  "text-field": ["get", "name"], "text-font": REG, "text-size": 11.5, "text-max-width": 9,
                  "text-line-height": 1.15, "text-optional": true, "text-justify": "left", "text-anchor": "left", "text-offset": [1.3, -1.6] },
        paint: { "text-color": POI_TEXT, "text-halo-color": C.halo, "text-halo-width": 1.5,
                 "icon-opacity": fadeIn(9.4, 9.7), "text-opacity": fadeIn(9.4, 9.7) } },
      { id: "poi", type: "symbol", source: "omt", "source-layer": "poi",
        minzoom: 14, filter: ["all", ["has", "name"], ["<=", ["get", "rank"], POI_RANK]],
        layout: { "icon-image": PIN_EXPR,
                  "icon-anchor": "bottom", "icon-offset": [0, PIN_TIP_LIFT],
                  "icon-size": ["interpolate", ["linear"], ["zoom"], 14, 0.8, 15, 0.85, 17, 1],
                  "symbol-sort-key": ["get", "rank"],
                  "text-field": NAME, "text-font": REG, "text-size": 11.5, "text-max-width": 9,
                  "text-line-height": 1.15, "text-optional": true, "text-justify": "auto",
                  "text-variable-anchor-offset": POI_SIDES },
        paint: { "text-color": POI_TEXT, "text-halo-color": C.halo, "text-halo-width": 1.5,
                 "icon-opacity": fadeIn(14, 14.3), "text-opacity": fadeIn(14, 14.3) } },

      { id: "park-name", type: "symbol", source: "omt", "source-layer": "park",
        minzoom: 12, filter: ["has", "name"],
        layout: { "text-field": NAME, "text-font": ITAL, "text-size": 11.5, "text-max-width": 8 },
        paint: { "text-color": C.parkText, "text-halo-color": C.halo, "text-halo-width": 1.3 } },

      { id: "place-neighbourhood", type: "symbol", source: "omt", "source-layer": "place",
        minzoom: 12, filter: isClass("suburb", "quarter", "neighbourhood"),
        layout: { "text-field": NAME, "text-font": BOLD, "text-max-width": 8,
                  "text-transform": "uppercase", "text-letter-spacing": 0.16,
                  "text-size": ["interpolate", ["linear"], ["zoom"], 12, 9.5, 16, 12] },
        paint: { "text-color": C.labelFaint, "text-halo-color": C.halo, "text-halo-width": 1.5 } },

      { id: "place-village", type: "symbol", source: "omt", "source-layer": "place",
        minzoom: 9, filter: isClass("village", "hamlet"),
        layout: { "text-field": NAME, "text-font": REG, "text-max-width": 8,
                  "text-size": ["interpolate", ["linear"], ["zoom"], 9, 10.5, 15, 13.5] },
        paint: { "text-color": C.labelSoft, "text-halo-color": C.halo, "text-halo-width": 1.5 } },

      { id: "place-town", type: "symbol", source: "omt", "source-layer": "place",
        minzoom: 6, filter: isClass("town"),
        layout: { "text-field": NAME, "text-font": BOLD, "text-max-width": 8,
                  "text-size": ["interpolate", ["linear"], ["zoom"], 6, 10.5, 12, 15] },
        paint: { "text-color": C.label, "text-halo-color": C.halo, "text-halo-width": 1.6 } },

      { id: "place-island", type: "symbol", source: "omt", "source-layer": "place",
        minzoom: 8, filter: isClass("island"),
        layout: { "text-field": NAME, "text-font": REG, "text-max-width": 8,
                  "text-size": ["interpolate", ["linear"], ["zoom"], 8, 10.5, 14, 13.5] },
        paint: { "text-color": C.labelSoft, "text-halo-color": C.halo, "text-halo-width": 1.5 } },

      // States and provinces (not Malaysia's federal territories: those are the cities themselves)
      { id: "place-state", type: "symbol", source: "omt", "source-layer": "place",
        minzoom: 5.5, maxzoom: 10,
        filter: ["all", isClass("state", "province"), ["!", ["in", "Federal Territory", ["coalesce", ["get", "name"], ""]]], ["!", ["in", "Wilayah Persekutuan", ["coalesce", ["get", "name"], ""]]]],
        layout: { "text-field": NAME, "text-font": BOLD, "text-max-width": 7,
                  "text-transform": "uppercase", "text-letter-spacing": 0.14,
                  "text-size": ["interpolate", ["linear"], ["zoom"], 5.5, 9.5, 9, 13] },
        paint: { "text-color": C.labelSoft, "text-halo-color": C.halo, "text-halo-width": 1.6 } },

      { id: "place-city", type: "symbol", source: "omt", "source-layer": "place",
        filter: isClass("city"),
        layout: { "text-field": NAME, "text-font": BOLD, "text-max-width": 8, "text-letter-spacing": 0.02,
                  "text-size": ["interpolate", ["linear"], ["zoom"], 3, ["match", ["get", "capital"], 2, 12.5, 11], 8, 16, 13, 21] },
        paint: { "text-color": C.label, "text-halo-color": C.halo, "text-halo-width": 1.8 } },

      { id: "place-country", type: "symbol", source: "omt", "source-layer": "place",
        maxzoom: 7, filter: isClass("country"),
        layout: { "text-field": NAME, "text-font": BOLD,
                  "text-size": ["interpolate", ["linear"], ["zoom"], 1, 10, 6, 15],
                  "text-transform": "uppercase", "text-letter-spacing": 0.22, "text-max-width": 7 },
        paint: { "text-color": C.labelSoft, "text-halo-color": C.halo, "text-halo-width": 1.6 } }
    ];
  }

  // Sky and atmosphere around the 3D globe, and haze on the horizon when tilted
  // Light for 3D buildings: from the upper left, so one side of each block is in shade
  const LIGHT = { anchor: "viewport", color: T("#FFFFFF", "#B4C4E6"), intensity: T(0.42, 0.34), position: [1.4, 215, 38] };

  const SKY = {
    "sky-color":      T("#8ECFF2", "#0E1A26"),
    "horizon-color":  T("#E4F3FB", "#2C3E50"),
    "fog-color":      C.land,
    "fog-ground-blend": 0.6,
    "horizon-fog-blend": 0.6,
    "sky-horizon-blend": 0.7,
    // Kept low: at full strength it is added on top of the map and bleaches the sunlit side
    "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, T(0.12, 0.34), 5, T(0.12, 0.34), 7, 0]
  };

  // Replace every T(light, dark) with the value for one theme
  function resolve(value, theme) {
    if (value && value.__t) return value[theme];
    if (Array.isArray(value)) return value.map(v => resolve(v, theme));
    if (value && typeof value === "object") {
      const out = {};
      for (const k in value) out[k] = resolve(value[k], theme);
      return out;
    }
    return value;
  }

  const withMore = () => !!(window.ElagoStyle && window.ElagoStyle.morePlaces);
  function sources() {
    const s = { omt: savedTiles() || { type: "vector", url: CFG.tiles } };
    // Places kept inside the app: app.js switches them on and answers these addresses
    if (withMore()) s.more = { type: "vector", tiles: ["elagoplaces://{z}/{x}/{y}"], minzoom: 9, maxzoom: 18 };
    if (CFG.elevation) {
      const dem = { type: "raster-dem", tiles: [CFG.elevation], encoding: "terrarium",
                    tileSize: 256, maxzoom: 15,
                    attribution: "Terrain: Mapzen, NASA SRTM, USGS and others" };
      s.dem = dem;
      s.dem3d = Object.assign({}, dem); // MapLibre wants its own source for 3D landscape
    }
    if (CFG.satellite) {
      s.sat = { type: "raster", tiles: [CFG.satellite], tileSize: 256, maxzoom: CFG.satelliteMaxZoom || 18,
                attribution: CFG.satelliteCredit || "" };
    }
    return s;
  }

  /* At the start, roads, land and water are drawn first. Buildings and place pins take a phone longer to
     work out, so they follow as soon as the roads are there (showDetails). */
  const DETAILS = ["building-shadow", "building-flat", "buildings", "poi-more", "poi", "housenumber"];
  let detailsWait = false;
  function showDetails(map) {
    if (!detailsWait) return;
    detailsWait = false;
    for (const id of DETAILS) {
      if (!map.getLayer(id) || (satOn && SAT_HIDE.includes(id)) || (id === "buildings" && ownBlocks)) continue;
      map.setLayoutProperty(id, "visibility", "visible");
    }
  }
  function build(theme, roadsFirst) {
    detailsWait = !!roadsFirst;
    lastTheme = theme;
    let ls = layers();
    if (!withMore()) ls = ls.filter(l => l.source !== "more");
    if (!CFG.elevation) ls = ls.filter(l => l.source !== "dem");
    if (!CFG.satellite) ls = ls.filter(l => l.source !== "sat");
    return {
      version: 8,
      name: "ElaGo! " + theme,
      glyphs: CFG.glyphs,
      projection: { type: CFG.globe === false ? "mercator" : "globe" },
      light: resolve(LIGHT, theme),
      sky: resolve(SKY, theme),
      sources: sources(),
      layers: resolve(roadsFirst ? ls.map((l) => DETAILS.includes(l.id) ? Object.assign({}, l, { layout: Object.assign({}, l.layout, { visibility: "none" }) }) : l) : ls, theme)
    };
  }

  // Switch an already-loaded map between "light" and "dark" without reloading
  // Colours that depend on each building or place type (not one colour for the whole layer) have to be
  // worked out again tile by tile, which takes a moment. So those layers go clear at the switch and
  // fade back in once their new colours are ready: old and new colours are never mixed.
  /* Which map edition to use is asked from the map service at every start, and the map used to wait for
     the answer. Now the last answer (up to 10 days old) is used at once, and a new one is fetched for
     the next start. */
  const TILES_KEY = "elago.mapEdition";
  let tileNow = "";
  function savedTiles() {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(TILES_KEY)); } catch (e) { /* storage off */ }
    if (!old || old.from !== CFG.tiles || !(Date.now() - old.at < 10 * 86400000) || !old.tiles) return null;
    tileNow = old.tiles[0];
    return { type: "vector", tiles: old.tiles, minzoom: old.minzoom, maxzoom: old.maxzoom, attribution: old.attribution };
  }
  let asked = false;
  function askEdition() {
    if (asked) return;
    asked = true;
    fetch(CFG.tiles).then((r) => r.json()).then((j) => {
      if (!j.tiles || !j.tiles.length) return;
      tileNow = tileNow || j.tiles[0];
      localStorage.setItem(TILES_KEY, JSON.stringify({ from: CFG.tiles, at: Date.now(), tiles: j.tiles,
        minzoom: j.minzoom || 0, maxzoom: j.maxzoom || 14, attribution: j.attribution || "" }));
    }).catch(() => { asked = false; });
  }
  setTimeout(askEdition, 5000);

  // Fewer shop and place pins while navigating: calmer to look at, and much less to draw
  const POI_FILTER = (rank) => ["all", ["has", "name"], ["<=", ["get", "rank"], rank]];
  // Small details nobody looks for while driving
  let navOn = false;
  function navSkips(map) {
    for (const id of ["landuse-sport", "park-edge", "water-shore", "rail-hatch", "boundary-state", "boundary-glow", "boundary"]) {
      if (satOn && SAT_HIDE.includes(id)) continue;       // hidden by the satellite photos already
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", navOn ? "none" : "visible");
    }
  }
  function setNavigating(map, on) {
    if (CFG.globe !== false && map.setProjection) map.setProjection({ type: on ? "mercator" : "globe" });
    wideRoads(map, on);
    if (map.getLayer("poi-more")) map.setLayoutProperty("poi-more", "visibility", on ? "none" : "visible");
    if (!map.getLayer("poi")) return;
    map.setFilter("poi", POI_FILTER(on ? 5 : POI_RANK));
    if (map.getLayer("road-name")) map.setFilter("road-name", on ? ["!", isClass("path", "track", "service")] : null);
    if (on !== navOn) { navOn = on; navSkips(map); }
    // Names always on the right of the pin: letting each one choose its side means keeping three copies
    // of every name and placing them all again in every frame
    map.setLayoutProperty("poi", "text-variable-anchor-offset", on ? null : POI_SIDES);
    map.setLayoutProperty("poi", "text-justify", on ? "left" : "auto");
    map.setLayoutProperty("poi", "text-anchor", on ? "left" : "center");
    map.setLayoutProperty("poi", "text-offset", on ? [1.3, -1.6] : [0, 0]);
  }

  // Buildings: the flat shapes are left out wherever the 3D blocks stand on them
  const FLAT = fadeIn(14, 15.5), FLAT_UNDER_3D = ["interpolate", ["linear"], ["zoom"], 14, 0, 14.5, 0.33, 14.6, 0.33, 14.9, 0];

  const SLOW = { landuse: "fill-opacity", "landuse-sport": "fill-opacity", landcover: "fill-opacity",
    "road-casing": "line-opacity", buildings: "fill-extrusion-opacity", poi: "text-opacity", "poi-more": "text-opacity" };
  let lastTheme = null, clearing = 0, turns = 0, blocksOn = false;
  function clearSlow(map) {
    const turn = clearing = ++turns, t0 = Date.now(), defs = {};
    for (const l of layers()) defs[l.id] = l;
    const paint = (id, value, ms) => {
      if (!map.getLayer(id)) return;
      map.setPaintProperty(id, SLOW[id] + "-transition", { duration: ms, delay: 0 });
      map.setPaintProperty(id, SLOW[id], value);
    };
    for (const id in SLOW) paint(id, 0, 0);
    const check = () => {
      if (turn !== clearing) return;                      // switched again meanwhile
      if (!map.isSourceLoaded("omt") && Date.now() - t0 < 8000) { setTimeout(check, 100); return; }
      clearing = 0;
      for (const id in SLOW) {
        const own = defs[id].paint[SLOW[id]];
        paint(id, id === "buildings" ? (blocksOn ? 1 : 0) : own == null ? 1 : own, 300);
      }
    };
    map.once("render", () => setTimeout(check, 100));
    map.triggerRepaint();
  }
  function applyTheme(map, theme) {
    if (lastTheme && lastTheme !== theme) clearSlow(map);
    lastTheme = theme;
    for (const layer of layers()) {
      if (!map.getLayer(layer.id)) continue;
      for (const group of ["paint", "layout"]) {
        if (!layer[group]) continue;
        for (const prop in layer[group]) {
          const raw = layer[group][prop];
          if (!JSON.stringify(raw).includes('"__t"')) continue;
          const v = resolve(raw, theme);
          if (group === "paint") map.setPaintProperty(layer.id, prop, v);
          else map.setLayoutProperty(layer.id, prop, v);
        }
      }
    }
    if (map.setSky) map.setSky(resolve(SKY, theme));
    if (map.setLight) map.setLight(resolve(LIGHT, theme));
    if (satOn) { satOn = false; setSatelliteLook(map, true, theme); } else wideRoads(map, wide);
  }

  // How the drawn map changes on top of the satellite photo:
  // land colours go, roads become fine see-through lines, labels turn white
  const SAT_HIDE = ["landuse", "landuse-sport", "building-shadow", "landcover", "park", "park-edge", "water", "water-shore", "waterway",
    "building-flat", "road-highway-edge", "road-ramp", "road-main-edge", "road-casing", "road-motorway-casing", "road-tunnel", "road-path", "rail-hatch", "boundary-glow"];
  const DARK_HALO = "rgba(0,0,0,0.72)";
  const SAT_PAINT = {
    "road-minor":    { "line-color": "#FFFFFF", "line-opacity": 0.38 },
    "road-major":    { "line-color": "#FFF4CF", "line-opacity": 0.7 },
    "road-motorway": { "line-color": "#FFD25E", "line-opacity": 0.85 },
    "rail":          { "line-color": "#E6E9ED", "line-opacity": 0.6 },
    "boundary":      { "line-color": "#FFFFFF" },
    "road-name":     { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "housenumber":   { "text-color": "#E8ECEF", "text-halo-color": DARK_HALO },
    "mountain-peak": { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "poi":           { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "poi-more":      { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "water-name":    { "text-color": "#BFE6FF", "text-halo-color": DARK_HALO },
    "water-name-line": { "text-color": "#BFE6FF", "text-halo-color": DARK_HALO },
    "park-name":     { "text-color": "#CFF5D2", "text-halo-color": DARK_HALO },
    "place-neighbourhood": { "text-color": "#F2F4F6", "text-halo-color": DARK_HALO },
    "place-village": { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "place-island":  { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "place-state":   { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "place-town":    { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "place-city":    { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO },
    "place-country": { "text-color": "#FFFFFF", "text-halo-color": DARK_HALO }
  };
  let satOn = false;
  function setSatelliteLook(map, on, theme) {
    if (on === satOn) return;
    satOn = on;
    const defs = {};
    for (const l of layers()) defs[l.id] = l;
    for (const id of SAT_HIDE) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "none" : "visible");
    }
    for (const id in SAT_PAINT) {
      if (!map.getLayer(id)) continue;
      for (const prop in SAT_PAINT[id]) {
        // Back to the normal look: the style's own value for this theme (or the default)
        const normal = defs[id] && defs[id].paint && prop in defs[id].paint ? resolve(defs[id].paint[prop], theme) : null;
        map.setPaintProperty(id, prop, on ? SAT_PAINT[id][prop] : normal);
      }
    }
    wideRoads(map, wide);
  }

  // Map type and details from the Layers panel
  //   opts = { type: "default" | "satellite" | "terrain", transit, cycling, shade }
  //   theme = "light" | "dark" (needed to restore the normal look after satellite)
  function applyLayers(map, opts, theme) {
    const vis = (id, on) => { if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none"); };
    const sat = opts.type === "satellite" && !!map.getLayer("satellite");
    const terrain = opts.type === "terrain";
    vis("satellite", sat);
    vis("relief", terrain);
    vis("hillshade", !sat && (terrain || opts.shade));
    if (map.getLayer("hillshade")) {
      map.setPaintProperty("hillshade", "hillshade-exaggeration", terrain
        ? ["interpolate", ["linear"], ["zoom"], 3, 0.75, 10, 0.6, 15, 0.35]
        : ["interpolate", ["linear"], ["zoom"], 3, 0.55, 10, 0.4, 15, 0.2]);
    }
    setSatelliteLook(map, sat, theme || "light");
    vis("transit-lines-case", !!opts.transit);
    vis("transit-lines", !!opts.transit);
    vis("cycle-lines-case", !!opts.cycling);
    vis("cycle-lines", !!opts.cycling);
    vis("cycle-shared", !!opts.cycling);
    if (navOn) navSkips(map);
  }
  // After the style reloads, every layer is back to normal
  function resetLayerState() { satOn = false; }

  // Show the 3D buildings when the map is tilted (hide them when flat)
  function setBuildings3D(map, on) {
    if (!map.getLayer("buildings")) return;
    blocksOn = on;
    if (!clearing) map.setPaintProperty("buildings", "fill-extrusion-opacity", on ? 1 : 0);   // else: when the new colours are ready
    if (map.getLayer("building-flat") && !satOn) map.setPaintProperty("building-flat", "fill-opacity", on && !ownBlocks ? FLAT_UNDER_3D : FLAT);
    // Under 3D blocks the shadow falls further, so they stand on the ground instead of floating
    if (map.getLayer("building-shadow")) map.setPaintProperty("building-shadow", "fill-translate", on ? SHADOW_3D : SHADOW);
    if (map.getLayer("building-shadow")) map.setPaintProperty("building-shadow", "fill-opacity", on && ownShadows ? 0 : SHADOW_SEEN);   // blocks.js draws its own
  }
  // The app draws its own, better buildings (blocks.js): the plain ones step aside, and come back if that fails
  let ownBlocks = false, ownShadows = false;
  function useOwnBlocks(map, on, shadows) {
    ownBlocks = on; ownShadows = on && !!shadows;
    if (!map.getLayer("buildings")) return;
    map.setLayoutProperty("buildings", "visibility", on || detailsWait ? "none" : "visible");
    setBuildings3D(map, blocksOn);
  }

  /* ---------- Drawn map images ---------- */

  /* Place pins, drawn at 276 x 349: the tip (bottom, middle) is the exact spot. c = colours: top, middle,
     low, the folded corner, the tip. d = the white symbol, line = parts of it drawn as a line. */
  const PIN_PATH = "M138 0C214 0 276 57 276 129C276 170 253 206 229 238L151 340Q138 356 125 340L47 238C23 206 0 170 0 129C0 57 62 0 138 0Z";
  const PIN_FOLD = "M276 142L60 355H276Z";
  const PINS = {
    food: { c: ["#fa4c55","#f23345","#e7153c","#e60839","#ed093c"],
      d: "M81.5 66L84 65.5L87.7 66.8L89.2 68.3L90.1 70.3L90.7 111L92 113.5L93.2 114.3L95 114.6L99.7 114.1L100.7 113.1L101.1 111.8L101.1 75L101.5 70L102.9 67.4L105.3 65.9L108.8 65.8L111.5 67L113.4 70.1L113.9 88L113.8 110.9L114.1 112.4L115 113.5L118 114.4L122.4 113.9L123.9 112.4L124.3 111L124.5 73L125.1 69.6L127.2 66.7L131 65.7L134.6 67L136 68.5L137 70.6L137.2 114L136.5 121L134.9 126.5L131.8 132.3L125.9 138.4L118.4 142.9L116.7 145.2L116.4 153L117 205.6L114.8 210.3L112.7 212.1L109.9 213.2L106 213.4L101.6 211.9L99.5 209.9L97.8 206L98.6 161L98.3 145.2L96.4 143L87.7 137.8L83.3 133.2L80 127.5L77.8 119.9L77.6 72L77.8 70.2L78.8 68.3zM175.6 66L178 65.5L182 65.4L188.5 67L193.5 70L199 75.5L203.7 82.8L207.2 91.2L209.1 99.2L209.6 107L209 116.5L207.1 123.7L204.7 129.2L199.5 136L196.9 138.5L190.6 143L188.6 146.1L188.3 160L189 205.6L188 208.5L186.7 210.2L183.9 212.4L180 213.3L176.5 213L173.2 211.3L171.4 209.1L169.9 204.9L171.2 155L171 147.3L169.5 144.1L161.1 137.4L158.2 134.3L155.4 130.1L152 121.7L150.9 116.7L150.4 111L150.5 104L152 95.5L153.9 89.4L157.8 81.3L162 75.5L165.9 71.4L171.2 67.7z" },
    cafe: { c: ["#a86344","#96543a","#78412d","#7c412f","#824533"],
      d: "M147.6 52.1L149.9 51.9L151.3 52.3L153 54.5L154 57.4L154.2 60.8L150.3 69.9L149.7 75L151.6 80.8L156.7 86.8L157.8 88.7L158.4 91L158.1 94.8L156.8 97.2L155.4 98.9L153 99.7L151 99.7L149.5 99L147 93.5L140.8 87.7L138.1 84.3L136.9 81.8L135.9 77.9L135.8 73.1L137.1 68.6L144.6 58.1L146.1 53.7zM119.6 62.1L121 61.7L123.5 62L125 63.5L125.8 66L125.4 68.9L121.9 75.3L121.7 80L122.9 83.6L128.4 91.1L129.2 95L127.9 98.4L126.8 99.3L124.7 100.1L121.6 99.9L120.4 99.1L118.6 94.8L113.4 90.1L111.6 87.9L110 84.5L109.4 82L109.4 78L111 73.5zM82.7 112.2L86 111.7L96 111.6L190.7 111.9L193.8 114.7L194.7 118.9L195.6 119.9L202 120.1L207.4 121.1L212.8 123.7L217 127.5L219.6 130.9L222 136.5L222.7 143L221.7 149.1L219.7 154.2L217.4 157.9L214.7 161.2L208.9 165.4L204.3 167.8L199.9 169.2L194 170.2L185 170.3L182.3 170.9L174.5 179L166.7 184.2L160.5 187L157 187.4L114.2 187.2L104.2 182.3L98.5 178L91.5 169.9L89.1 166.5L86.3 161.1L82 148.6L80.7 142L79.6 133L79.5 116L80 114.5zM194.3 131.7L193.7 133L193.2 140L192.2 145.9L188.8 157.2L189.3 158.3L190 158.6L194 158.5L198.9 157.4L204 154.5L207.7 150.2L209.8 144L210 141.6L209.3 138.2L207.5 135.1L205.9 133.6L203.3 132.1L201 131.5L196 131.3zM73.4 193.9L76 193.6L199 193.7L202.3 194.2L203.4 195.2L204.1 197L203.4 198.9L201.8 201.3L198.5 204L191.3 207.8L183 210.4L178 210.9L97 210.8L92 210.4L88.1 209.4L80.4 206L75.6 203L72.9 200.7L71.7 198.8L71.4 197L71.8 195.2z" },
    transit: { c: ["#2376fa","#1763f5","#0b41df","#033eea","#0345f0"],
      d: "M125.7 64L138 63.6L151.9 63.9L168 65.5L180.4 68.1L188.5 71L194.6 75L199.3 80.2L202.2 85.3L204.2 91.1L205.3 100L205.4 184L204.1 189.7L202 193.5L199.6 196.1L194.2 199.7L193.8 201L194.3 209L194 211.6L192.6 214.1L189.6 216.1L187 216.5L180 216.5L178.1 216.3L175.5 215L173.4 213.1L171.9 210.6L170.3 203.1L168.7 201L127 200.8L108.7 201.2L107.5 203L105.1 211.6L102.2 214.6L98 216.5L89.1 216.3L85.8 214.7L83.7 211.8L83.3 210L83.6 201L83.3 199.2L76 194.5L74.2 192.3L72.9 189.7L71.7 185.9L71.4 182L71.4 132L72.5 95L74 87.4L76.2 82.7L81.4 75.9L84.2 73.7L90.5 70L102 66.7L115 64.8zM122.1 75.9L113 76.7L110.4 77.9L109.5 80L109.5 82.9L110.8 84.7L113 85.5L165 85.5L167.6 84.1L168.4 82L168 78.5L166.5 77L165 76.5L144 75.5zM93.2 94.8L90.3 96.7L88.5 100L87.7 117L87.6 140L89.2 144.2L91.3 146.1L96 147.5L111 148.4L164 148.5L183 147.6L187.2 145.6L189.8 142.3L190.7 139L190.7 131L189.7 102L188.9 98.6L187.1 96.4L184.8 94.7L176 94.1L97 94.3zM93.1 165.7L90 167.5L87.5 171L86.6 175L87.2 178.2L89.6 181.9L92.7 183.8L97 184.4L100.8 183.3L103.7 181.2L105.2 178.8L105.7 175L105 170.5L102.8 167.7L99.8 165.7L97 165.2zM178.2 165.7L174.5 168L172.4 171L171.5 174L171.8 177.8L173.1 180.4L175.6 182.9L179 184.3L182.9 184.3L186.8 182.4L189.6 179.1L190.7 176L190.4 172L188.6 168.8L185.4 166.1L182 165.3z" },
    park: { c: ["#52d276","#3dc36c","#109c53","#13ac5a","#14ba60"],
      d: "M134.6 57.1L137 56.4L139 56.5L141.2 57.3L143.4 59.2L169.2 94.3L180.1 108.3L181 110.9L179.9 113.3L178.8 114.3L176 115.2L166.1 115.6L165.5 116.2L165.6 117.9L170.5 124L194 150.5L194.7 154L194.3 155.8L193.4 156.9L190.8 158.1L181.2 158.6L180.6 159.2L180.7 160.8L185.5 167L203.8 187.7L204.9 189.5L205.2 191L205 192.6L203.9 194.4L201.5 195.9L199 196.5L190.4 196L159 192.7L154 192.4L152.3 192.8L151.5 195L151.5 219L151 220.5L149.6 222.2L148.4 222.9L146 223.3L129 223.3L126.8 222.7L125.2 221.3L123.8 217L124.2 195L123.7 192.8L122 192.3L119 192.4L84.8 196.1L76 196.6L73.4 196L71.7 194.8L70.9 193.7L70.6 192L71 189.3L72 187.6L92.6 164.2L95 161.4L95.6 160L95.4 159.2L94 158.3L86 158.2L83.1 157.5L81.4 156L80.8 154.8L80.7 152.1L81.2 150.7L108.7 119.2L110.1 116.8L109.7 115.7L109 115.4L99 115.2L96.1 114.4L95.1 113.4L94.6 112L95.1 108.5L131.9 59.4z" },
    culture: { c: ["#ad40f3","#9931e8","#7719d2","#821eea","#921ce8"],
      d: "M136.7 64.1L140 63.8L142.9 64.6L209 99.5L211.2 101.3L212.2 103.1L212.4 106L211.6 108.1L210.7 109.3L208.8 110.4L204 110.9L77 111.1L71 110.9L68.4 110.1L66.2 108.3L65.4 105L65.9 102.3L68.2 99.8zM81.9 119.3L84 118.4L101 118.2L103 118.3L104.4 119.2L104.8 121L104.5 174L105 178.9L104.5 180.7L103.8 181.2L85 181.5L83 181.4L81.8 180.7L81.5 178zM127.9 119.3L130 118.4L136 118.3L148 118.4L150.2 119.3L150.4 179L149.7 181.2L130 181.4L128.2 181.2L127.2 180.1zM173.7 119.2L176 118.4L192 118.3L195 118.4L196.2 119.2L196.3 179L195.7 181.1L175 181.4L173.6 180.8L173 179.6L173.5 172L173.4 121zM70.6 189.1L76 188.7L205.4 189L209.3 190.3L212.4 194.1L213.2 197L213.1 203.9L212.7 205.2L210.8 207.3L209.5 208L207 208.3L70 208.3L67.8 207.7L65.3 205.3L64.9 198.1L65.3 195L66.6 192.1L68.5 190.1z" },
    fuel: { c: ["#fc8e2c","#fb7921","#e7560b","#fe6312","#ff660e"],
      d: "M96.3 63.9L104 63.6L159 63.6L162.3 64.2L165.8 65.7L170.7 69.7L173.9 74.7L174.7 79L175 132.6L177 133.6L183.3 134.1L187.6 135.9L190.7 137.8L194.3 142.2L195.9 146.6L196.5 150L196.8 173.8L198.5 176.9L201.1 178.4L203 178.6L205.3 177.8L206.7 176.1L207.3 173.9L207.3 123.1L206.7 121.8L205.7 120.9L199.7 118.9L196.2 115.3L195 110L196.1 102.8L195.9 100.5L194.7 98.7L186.8 90.7L185.9 88.8L186 87.4L187.2 84.7L189.3 82.8L191.3 81.9L194.3 82.2L197.6 84.9L213.8 101.6L217 106.4L218.3 111L218.4 171L218.1 175.9L217.3 178.9L213.7 185.1L210.8 187.2L207.3 188.8L202 189.3L199.3 189L195.8 187.7L190.7 183.8L188.6 180.8L186.7 175L186.4 153L185.9 149.6L184.5 147L182.4 145.1L177 144.3L175.3 144.8L174.7 147L174.8 191.9L175.3 193.2L181 194.5L182.6 195.9L183.7 197.9L184.2 201L183.9 203.4L182.9 205.4L180.9 207.4L178.9 208.2L174 208.4L80 208.4L76.8 207.7L74 205.5L73.1 204.3L72.7 202L72.9 199.3L73.7 197.3L76.8 194.3L81.7 193.2L82.6 191L82.8 78.1L84.2 73.7L87.4 68.9L91.3 65.9zM102.1 78.7L100.2 79.6L98.7 81.2L97.8 83.2L97.5 86L97.6 115L98.2 117.3L100.6 119.9L103.2 121.2L105 121.3L149 121.3L155.2 120.8L158.4 118.9L159.8 116.2L160.2 113L160.2 85L159.5 82.1L157.2 79.3L153 78.2L105 78.2z" },
    parking: { c: ["#3354ef","#2543df","#1d2ec6","#2629d5","#2f2bd8"],
      d: "M92.7 70.1L98 69.5L194 69.6L200.5 71.1L204.3 73.3L208 76.5L211.2 81.2L212.6 85L213.1 88L213.2 163L213 188.5L212.2 192.8L211.1 195.7L207.7 200.2L203.4 203.8L200.7 205.2L193 207.2L98 207.1L93 206.5L89.2 205.4L85.3 203.1L80.7 198.8L77.9 193.7L76.5 188L76.6 88L78 82.4L80.9 77.4L85.8 73.3L89.6 71.1zM97.2 81.9L94.5 83L91.6 85.1L89.6 88.1L88.8 92L88.8 184L89.7 188.8L91.3 191.2L94.9 193.7L97 194.4L100 194.6L191 194.7L194.5 194L197.6 192.1L200 188.5L200.6 184L200.6 91L200.1 88.3L198.4 85.1L195.7 82.9L191 81.7zM120.6 102.1L152 101.9L157 102.7L160.7 103.8L167.2 107.3L170.9 110.6L174.2 116.2L176.2 123.1L176.2 129.8L173.9 137.3L170.7 142.2L166 146.5L160.9 149.3L153.8 151.1L136 151.4L134.2 151.7L133.7 152.2L133.2 172.9L131.9 175.4L130 176.3L120.2 176.2L118.4 175.1L117.5 173L117.3 107L117.9 104.3zM134.3 115.9L133.5 117.1L133.3 119L133.3 135L133.6 136.8L134.2 137.4L147 137.7L151.9 137.3L156 135.5L159 132.5L160.5 129L160.5 124L159 120.5L155.9 117.5L153.1 116.3L149 115.4z" },
    prayer: { c: ["#30d3d8","#13c6cb","#03a5af","#05aeb5","#05b8bd"],
      d: "M198.6 59.1L200 58.4L200.8 58.6L201.8 59.7L203 66.5L209.4 78.1L210.8 81.7L211.4 87L209.4 93L209.2 100L209.7 101.8L213.4 103.2L214.3 105.1L213.9 108.3L213.1 109.6L210 112.4L209.5 115L209.5 188L209.9 195.7L210.8 196.7L214 198.5L215.9 201.8L215.9 206.2L214.8 209.3L212.6 211L209 211.2L160 211.3L152.8 210.8L151.7 209.8L151.2 208L151.1 186L150.1 181.3L148.5 177.9L145.3 174.2L141.1 172.3L138 171.7L134.8 172.2L130.4 174L127.8 176.3L125.7 179.2L124.1 185L124 208.5L123.5 209.9L122.5 211L111 211.3L108.1 210.5L107.4 208L106.9 187L105.8 184.7L104.7 183.9L103 183.7L101.5 184L100.4 184.9L98.9 188.2L98.7 208L97.9 210.5L96 211.2L79 211.3L72.2 211.1L70.3 210.2L69.6 208.9L69.3 206L69.4 180L69.9 176.2L71 174.5L72.2 173.7L80.9 173.2L82 172.6L82.5 170L82.5 161L83.3 156L85.2 149.8L88.1 144.6L93.8 137.3L98.2 133.7L102.2 130.8L110.7 126.1L124.7 120.2L129.5 115L132.2 112.8L133.2 113.3L138.5 120L156.4 128.1L164.9 133.5L168.8 136.7L172.7 140.7L175.2 144.2L179 150.5L181.1 156.3L181.6 159L182 194.5L183.3 196L187.8 196L189.1 195.6L190 193.5L190.1 189L190.3 117L189.5 113.1L186.1 109.4L185.5 106L185.8 104.2L186.6 103.1L190.4 101.9L191.1 100.8L191.2 95.1L189.6 89L189.2 86L189.7 81.1L190.8 78.3L196.9 67.4L197.7 61.1zM126.5 67L130 66.4L131.9 67L125.9 72.4L124 75.5L123 78.3L122.5 83L122.9 86.8L124.4 91.1L126.3 94.2L131.7 98.8L134.3 100.1L139 101.3L145.2 100.8L150.2 98.7L153.1 96.6L154.3 97.1L153 100.5L150.7 103.1L146.8 106.2L140.7 109.1L132.2 110.2L125.6 107.9L120.6 104.9L118 102.6L114.9 98.6L113 94.5L111.9 89.8L111.7 87L112.3 83L113.9 78.3L116.6 74.2L119 71.5L123.7 68.2zM143.5 76.1L146 75.3L149 75.2L150.6 76L151 77.7L147.3 81.7L146.1 82.1L144.2 81.2L142 78.9L142.3 77.7zM199.3 95L197.8 96.1L197.7 100.8L199 101.8L201.4 101.9L203 100.6L203.1 96.2L201.7 95z" },
    church: { like: "prayer", d: "M131 58h14v17h15v13h-15v16h-14V88h-15V75h15zM138 104L190 146V212H154V186a16 16 0 0 0-32 0V212H86V146Z" },
    worship: { like: "prayer", d: "M138 54C153 75 160 87 160 98A22 22 0 0 1 116 98C116 87 123 75 138 54ZM116 132H160V196H184Q192 196 192 204T184 212H92Q84 212 84 204T92 196H116Z" },
    shop: { c: ["#F36CC0", "#DB3FA0", "#B3247E", "#CB2F90", "#D63A9B"], w: 13,
      d: "M82 112H194Q201 112 202 119L209 197Q210 209 198 209H78Q66 209 67 197L74 119Q75 112 82 112Z", line: "M108 116V98a30 30 0 0 1 60 0V116" },
    health: { c: ["#D2496E", "#B01E46", "#8A1234", "#A3173F", "#AD1C44"], w: 8,
      d: "M118 74h40v46h46v40h-46v46h-40v-46H72v-40h46z", line: "M118 74h40v46h46v40h-46v46h-40v-46H72v-40h46z" },
    edu: { c: ["#D9AE3C", "#B98A14", "#94690A", "#AB7C0E", "#B58512"], w: 9,
      d: "M138 80L226 121L138 162L50 121ZM88 151L138 175L188 151V185Q138 218 88 185Z", line: "M210 128V180" },
    stay: { c: ["#7287C6", "#4B62A8", "#364A88", "#42589B", "#4860A5"],
      d: "M60 86h16v66h140v48h-16v-20H76v20H60zM98 108a18 18 0 1 0 .1 0zM126 106h62q28 0 28 28v8H126z" },
    place: { c: ["#7F97B3", "#55708F", "#3E5673", "#4B6584", "#526D8C"], d: "M138 98a40 40 0 1 0 .1 0z" },
    chosen: { c: ["#FF7DA6", "#F0407A", "#CC2560", "#E2326D", "#EC3B76"], d: "M138 98a40 40 0 1 0 .1 0z" }
  };
  const pinLook = (key) => { const p = PINS[key] || PINS.place; return p.like ? Object.assign({}, PINS[p.like], p) : p; };

  function canvas(w, h, pr) {
    const c = document.createElement("canvas");
    c.width = Math.ceil(w * pr); c.height = Math.ceil(h * pr);
    const ctx = c.getContext("2d");
    ctx.scale(pr, pr);
    return { c, ctx };
  }

  function drawPin(key) {
    const p = pinLook(key), pr = IMG_PR;
    const { c, ctx } = canvas(PIN_W + PIN_PAD * 2, PIN_H, pr);
    ctx.translate(PIN_PAD, PIN_PAD);
    ctx.scale(PIN_SCALE, PIN_SCALE);
    const drop = new Path2D(PIN_PATH);
    ctx.save();
    ctx.shadowColor = "rgba(14,27,44,0.4)"; ctx.shadowBlur = 1.5 * pr; ctx.shadowOffsetY = 0.5 * pr;
    ctx.fillStyle = p.c[1]; ctx.fill(drop);
    ctx.restore();
    const g = ctx.createLinearGradient(50, 10, 190, 260);
    g.addColorStop(0, p.c[0]); g.addColorStop(0.45, p.c[1]); g.addColorStop(1, p.c[2]);
    ctx.fillStyle = g; ctx.fill(drop);
    // The folded corner at the bottom right
    ctx.save(); ctx.clip(drop);
    const fold = ctx.createLinearGradient(230, 190, 138, 349);
    fold.addColorStop(0, p.c[3]); fold.addColorStop(1, p.c[4]);
    ctx.fillStyle = fold; ctx.fill(new Path2D(PIN_FOLD));
    ctx.restore();
    ctx.fillStyle = ctx.strokeStyle = "#FFFFFF";
    ctx.fill(new Path2D(p.d), "evenodd");
    if (p.line) { ctx.lineWidth = p.w; ctx.lineCap = ctx.lineJoin = "round"; ctx.stroke(new Path2D(p.line)); }
    return { data: ctx.getImageData(0, 0, c.width, c.height), options: { pixelRatio: pr } };
  }
  // The same pin as a picture for lists, the place card and the marker on a chosen place
  const pinPics = {};
  function pinPicture(key) {
    if (pinPics[key]) return pinPics[key];
    const p = pinLook(key), stop = (o, c) => '<stop offset="' + o + '" stop-color="' + c + '"/>';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="276" height="349" viewBox="0 0 276 349"><defs>' +
      '<linearGradient id="a" gradientUnits="userSpaceOnUse" x1="50" y1="10" x2="190" y2="260">' + stop(0, p.c[0]) + stop(0.45, p.c[1]) + stop(1, p.c[2]) + '</linearGradient>' +
      '<linearGradient id="b" gradientUnits="userSpaceOnUse" x1="230" y1="190" x2="138" y2="349">' + stop(0, p.c[3]) + stop(1, p.c[4]) + '</linearGradient>' +
      '<clipPath id="c"><path d="' + PIN_PATH + '"/></clipPath></defs><path fill="url(#a)" d="' + PIN_PATH + '"/><path fill="url(#b)" clip-path="url(#c)" d="' + PIN_FOLD + '"/>' +
      '<path fill="#fff" fill-rule="evenodd" d="' + p.d + '"/>' +
      (p.line ? '<path fill="none" stroke="#fff" stroke-width="' + p.w + '" stroke-linecap="round" stroke-linejoin="round" d="' + p.line + '"/>' : "") + '</svg>';
    return (pinPics[key] = "data:image/svg+xml," + encodeURIComponent(svg));
  }

  const SHIELD_LOOK = {
    intl:     { top: "#22B08E", bottom: "#0E7C62", edge: "#FFFFFF" },
    motorway: { top: "#2A4F78", bottom: "#132B47", edge: "#FFFFFF" },
    primary:  { top: "#FFFFFF", bottom: "#EEF2F6", edge: "#17324F" },
    minor:    { top: "#F7F9FA", bottom: "#E3E8ED", edge: "#AEB8C4" }
  };
  function drawShield(kind) {
    const look = SHIELD_LOOK[kind] || SHIELD_LOOK.minor;
    const pr = IMG_PR, w = 26, h = 20, r = 10;
    const { c, ctx } = canvas(w, h, pr);
    const pill = new Path2D();
    pill.roundRect(1, 1, w - 2, h - 2, r - 1);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, look.top); g.addColorStop(1, look.bottom);
    ctx.fillStyle = g; ctx.fill(pill);
    // glass highlight on the upper half
    const hl = new Path2D(); hl.roundRect(3, 2.5, w - 6, h / 2 - 2.5, [6, 6, 3, 3]);
    ctx.fillStyle = "rgba(255,255,255,0.22)"; ctx.fill(hl);
    ctx.lineWidth = 1.5; ctx.strokeStyle = look.edge; ctx.stroke(pill);
    return {
      data: ctx.getImageData(0, 0, c.width, c.height),
      options: { pixelRatio: pr, stretchX: [[r * pr, (w - r) * pr]], stretchY: [[(h / 2 - 1) * pr, (h / 2 + 1) * pr]],
                 content: [7 * pr, 4 * pr, (w - 7) * pr, (h - 4) * pr] }
    };
  }

  // The small arrow on one-way roads
  function drawOneway() {
    const { c, ctx } = canvas(10, 6, IMG_PR);
    ctx.fillStyle = "#7F8995";
    ctx.fill(new Path2D("M0.6 2.4H5.2V0.6L9.6 3L5.2 5.4V3.6H0.6Z"));
    return { data: ctx.getImageData(0, 0, c.width, c.height), options: { pixelRatio: IMG_PR } };
  }

  // Called by the map whenever a style asks for an image it doesn't have yet
  function makeImage(id) {
    if (id === "oneway") return drawOneway();
    if (id.startsWith("poi-")) return drawPin(id.slice(4));
    if (id.startsWith("shield-")) return drawShield(id.slice(7));
    return null;
  }

  window.ElagoStyle = { refreshColors, useOwnBlocks, setNavigating, showDetails, tileUrl: () => tileNow, build, applyTheme, applyLayers, resetLayerState, setBuildings3D, makeImage, familyOf, pinFor, pinPicture, PIN_TIP_LIFT,
                        setLabelLanguage, trafficWidth, wideRoads };
})();
