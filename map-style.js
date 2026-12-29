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

  // The colours themselves are in theme.js, one set for light and one for dark
  const PAL = window.ElagoTheme, C = {};
  for (const k in PAL.light.map) C[k] = T(PAL.light.map[k], PAL.dark.map[k]);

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
  const POI_SIDES = ["literal", ["left", [1.1, -1.85], "right", [-1.1, -1.85], "top", [0, 0.6]]];   // where a pin's name may go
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
  const roadSize = (id, steps) => roadWidth(ROAD_SIZES[id][0], ROAD_SIZES[id][1] || 0, steps);
  function wideRoads(map, on) {
    for (const id in ROAD_SIZES) if (map.getLayer(id)) map.setPaintProperty(id, "line-width", roadSize(id, on ? NAV_STEPS : ZOOM_STEPS));
  }
  // Live traffic stays slimmer than the roads, so the white and yellow show on both sides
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

  // Place pins: drawn in a 24 x 40 box, shown 20 css px wide.
  // The image is a whole number of css px tall, and PIN_DOT_LIFT is the exact distance
  // from its bottom edge to the centre of the ground dot, so the dot sits on the place at every zoom.
  const PIN_W = 20, PIN_SCALE = PIN_W / 24, PIN_PAD = 2, PIN_DOT_Y = 36.2;
  const PIN_H = Math.ceil(40 * PIN_SCALE + PIN_PAD * 2);
  const PIN_DOT_LIFT = +(PIN_H - (PIN_PAD + PIN_DOT_Y * PIN_SCALE)).toFixed(3);
  // Sharp on every screen: drawn at the screen's own pixel density (2x, 3x, up to 4x)
  const IMG_PR = Math.min(4, Math.max(2, Math.ceil(window.devicePixelRatio || 1)));

  // Buildings grow up out of the ground as you zoom in (never thinner than a 1-storey shed)
  const BUILD_H = ["max", ["coalesce", ["get", "render_height"], 6], 3.5];
  const HEIGHT_3D = ["interpolate", ["cubic-bezier", 0.42, 0, 0.58, 1], ["zoom"], 14.6, 0, 16.2, BUILD_H];
  const BASE_3D = ["coalesce", ["get", "render_min_height"], 0];

  // Place types: colour, name shown on the place card, and OpenMapTiles classes
  const FAMILIES = [
    ["food",    "#E8833A", "Food & drink", ["restaurant", "fast_food", "bar", "beer", "ice_cream"]],
    ["cafe",    "#A8754C", "Café",         ["cafe"]],
    ["shop",    "#8B6BC8", "Shop",         ["shop", "grocery", "clothing_store", "bakery", "alcohol_shop", "convenience", "hairdresser", "jewelry", "mobile_phone", "furniture", "hardware", "laundry"]],
    ["transit", "#16968A", "Transit",      ["bus", "railway", "ferry_terminal", "aerialway", "airport", "car", "fuel", "parking", "bicycle_rental"]],
    ["park",    "#3E9E4A", "Outdoors",     ["park", "garden", "campsite", "playground", "zoo", "golf", "swimming", "stadium", "pitch"]],
    ["culture", "#C4932A", "Culture",      ["museum", "art_gallery", "theatre", "cinema", "library", "monument", "castle", "attraction", "music", "place_of_worship"]],
    ["health",  "#D2504C", "Health",       ["hospital", "doctors", "pharmacy", "dentist", "veterinary"]],
    ["edu",     "#5D7FA8", "Education",    ["school", "college", "town_hall", "police", "post"]],
    ["stay",    "#7C67C9", "Stay",         ["lodging"]]
  ];
  const PLACE = ["place", "#4C6584", "Place"];
  const FAMILY_EXPR = ["match", ["get", "class"]];
  for (const [id, , , classes] of FAMILIES) FAMILY_EXPR.push(classes, id);
  FAMILY_EXPR.push("place");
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
        paint: { "line-color": ["match", ["get", "class"], ["primary", "secondary"], C.majorCase, C.casing],
                 "line-width": roadSize("road-casing"),
                 "line-opacity": fadeIn(11, 13) } },
      { id: "road-motorway-casing", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 8, filter: ["all", notTunnel, isClass("motorway", "trunk")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.motorCase, "line-width": roadSize("road-motorway-casing") } },

      { id: "road-path", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 15, filter: ["all", notTunnel, isClass("path", "track")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.path, "line-dasharray": [0.1, 2.4], "line-opacity": fadeIn(15, 16, 0.8),
                 "line-width": ["interpolate", ["linear"], ["zoom"], 15, 1, 18, 2.4] } },

      { id: "road-minor", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 12, filter: ["all", notTunnel, isClass("minor", "street", "service")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.minor, "line-width": roadSize("road-minor") } },

      { id: "road-major", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 7, filter: ["all", notTunnel, isClass("primary", "secondary", "tertiary")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.major,
                 "line-width": roadSize("road-major") } },

      { id: "road-motorway", type: "line", source: "omt", "source-layer": "transportation",
        minzoom: 5, filter: ["all", notTunnel, isClass("motorway", "trunk")],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.motorway, "line-width": roadSize("road-motorway") } },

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
        paint: { "fill-color": C.bShadow,
                 "fill-translate": ["interpolate", ["exponential", 1.6], ["zoom"], 15, ["literal", [0.6, 0.8]], 18, ["literal", [2.5, 3.5]], 20, ["literal", [6, 8]]],
                 "fill-translate-anchor": "viewport",
                 "fill-opacity": fadeIn(15, 16) } },
      { id: "building-flat", type: "fill", source: "omt", "source-layer": "building",
        minzoom: 14,
        paint: { "fill-color": C.building, "fill-outline-color": C.buildEdge,
                 "fill-opacity": fadeIn(14, 15.5) } },
      { id: "buildings", type: "fill-extrusion", source: "omt", "source-layer": "building",
        minzoom: 14.5,
        paint: { "fill-extrusion-color": ["interpolate", ["linear"], BUILD_H,
                    0, C.bLow, 15, C.bMid, 60, C.bTall, 180, C.bTower],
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
      // The pin's dot sits exactly on the place. Tap one to open its card.
      // First the extra places kept inside the app (places-worker.js): they give way to the map's own.
      { id: "poi-more", type: "symbol", source: "more", "source-layer": "places", minzoom: 9.4,
        layout: { "icon-image": ["concat", "poi-", FAMILY_EXPR],
                  "icon-anchor": "bottom", "icon-offset": [0, PIN_DOT_LIFT],
                  "icon-size": ["interpolate", ["linear"], ["zoom"], 9.5, 0.7, 15, 0.85, 17, 1],
                  "symbol-sort-key": ["get", "rank"],
                  "text-field": ["get", "name"], "text-font": REG, "text-size": 11.5, "text-max-width": 9,
                  "text-line-height": 1.15, "text-optional": true, "text-justify": "left", "text-anchor": "left", "text-offset": [1.1, -1.85] },
        paint: { "text-color": POI_TEXT, "text-halo-color": C.halo, "text-halo-width": 1.5,
                 "icon-opacity": fadeIn(9.4, 9.7), "text-opacity": fadeIn(9.4, 9.7) } },
      { id: "poi", type: "symbol", source: "omt", "source-layer": "poi",
        minzoom: 14, filter: ["all", ["has", "name"], ["<=", ["get", "rank"], POI_RANK]],
        layout: { "icon-image": ["concat", "poi-", FAMILY_EXPR],
                  "icon-anchor": "bottom", "icon-offset": [0, PIN_DOT_LIFT],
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
    if (withMore()) s.more = { type: "vector", tiles: ["elagoplaces://{z}/{x}/{y}"], minzoom: 9, maxzoom: 18, bounds: [99.5, 0.8, 119.4, 7.5] };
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
      if (!map.getLayer(id) || (satOn && SAT_HIDE.includes(id)) || (id === "building-shadow" && blocksOn)) continue;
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
    map.setLayoutProperty("poi", "text-offset", on ? [1.1, -1.85] : [0, 0]);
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
    if (satOn) { satOn = false; setSatelliteLook(map, true, theme); }
  }

  // How the drawn map changes on top of the satellite photo:
  // land colours go, roads become fine see-through lines, labels turn white
  const SAT_HIDE = ["landuse", "landuse-sport", "building-shadow", "landcover", "park", "park-edge", "water", "water-shore", "waterway",
    "building-flat", "road-casing", "road-motorway-casing", "road-tunnel", "road-path", "rail-hatch", "boundary-glow"];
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
      if (!on && id === "building-shadow" && map.getLayer("buildings") && blocksOn) continue;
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
    if (map.getLayer("building-flat") && !satOn) map.setPaintProperty("building-flat", "fill-opacity", on ? FLAT_UNDER_3D : FLAT);
    // The flat shadows would show through the 3D blocks, so they step aside
    if (map.getLayer("building-shadow") && !satOn && !detailsWait) map.setLayoutProperty("building-shadow", "visibility", on ? "none" : "visible");
  }

  /* ---------- Drawn map images ---------- */

  const PIN_PATH = "M12 1.5c5.3 0 9 3.6 9 8.6 0 4.6-4.6 12.6-7.6 18.4a1.6 1.6 0 0 1-2.8 0C7.6 22.7 3 14.7 3 10.1 3 5.1 6.7 1.5 12 1.5z";
  const GLYPHS = {
    food:    "M7 3v18M4.5 3v5.5a2.5 2.5 0 0 0 5 0V3M17 21V3c-2.4 1.3-3.5 4-3.5 7.5V13H17",
    cafe:    "M4 9.5h12V14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9.5zM16 11h1.5a2.5 2.5 0 0 1 0 5H16",
    shop:    "M5.5 8h13l-1.2 12.5H6.7zM9 8V6.5a3 3 0 0 1 6 0V8",
    transit: "M7 3.5h10a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 17 17.5H7A2.5 2.5 0 0 1 4.5 15V6A2.5 2.5 0 0 1 7 3.5zM4.5 11h15M8 17.5 6.5 21M16 17.5l1.5 3.5",
    park:    "M12 21v-5M12 3 6.5 11h2.8L6 16h12l-3.3-5h2.8z",
    culture: "M3.5 9 12 4l8.5 5h-17zM6 9.5v8M10 9.5v8M14 9.5v8M18 9.5v8M3.5 20h17",
    health:  "M12 5v14M5 12h14",
    edu:     "M2.5 9.5 12 5l9.5 4.5L12 14zM6.5 11.5v4.5c3 2.4 8 2.4 11 0v-4.5",
    stay:    "M3 18V7M3 14h18v4M21 14v-2.5a3 3 0 0 0-3-3h-7v5.5M7 11.5a1.8 1.8 0 1 0 0-.01",
    place:   "M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5z"
  };

  function canvas(w, h, pr) {
    const c = document.createElement("canvas");
    c.width = Math.ceil(w * pr); c.height = Math.ceil(h * pr);
    const ctx = c.getContext("2d");
    ctx.scale(pr, pr);
    return { c, ctx };
  }

  function drawPin(family) {
    const f = FAMILIES.find(x => x[0] === family) || PLACE;
    const color = f[1];
    const pr = IMG_PR, w = PIN_W + PIN_PAD * 2, h = PIN_H;
    const { c, ctx } = canvas(w, h, pr);
    ctx.translate(PIN_PAD, PIN_PAD);
    ctx.scale(PIN_SCALE, PIN_SCALE);
    const drop = new Path2D(PIN_PATH);
    // Ground dot, a small gap below the tip: its centre is the exact spot
    const dot = new Path2D(); dot.arc(12, PIN_DOT_Y, 3.2, 0, Math.PI * 2);
    // soft shadow
    ctx.save();
    ctx.shadowColor = "rgba(14,27,44,0.35)"; ctx.shadowBlur = 3 / PIN_SCALE * pr / 2; ctx.shadowOffsetY = 1 / PIN_SCALE;
    ctx.fillStyle = color; ctx.fill(drop); ctx.fill(dot);
    ctx.restore();
    // glossy top, like a drop of glass
    const g = ctx.createLinearGradient(0, 1.5, 0, 20);
    g.addColorStop(0, "rgba(255,255,255,0.45)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fill(drop);
    // Crisp white edge: 2 css px round the pin, 1.5 round the dot
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2 / PIN_SCALE; ctx.stroke(drop);
    ctx.lineWidth = 1.5 / PIN_SCALE; ctx.stroke(dot);
    // white symbol inside the head
    ctx.save();
    const gs = 11 / 24;
    ctx.translate(12 - 12 * gs, 10.3 - 12 * gs); ctx.scale(gs, gs);
    ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 2.6; ctx.lineCap = "round"; ctx.lineJoin = "round";
    const glyph = new Path2D(GLYPHS[f[0]] || GLYPHS.place);
    if (f[0] === "place") { ctx.fillStyle = "#FFFFFF"; ctx.fill(glyph); } else ctx.stroke(glyph);
    ctx.restore();
    return { data: ctx.getImageData(0, 0, c.width, c.height), options: { pixelRatio: pr } };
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

  // Called by the map whenever a style asks for an image it doesn't have yet
  function makeImage(id) {
    if (id.startsWith("poi-")) return drawPin(id.slice(4));
    if (id.startsWith("shield-")) return drawShield(id.slice(7));
    return null;
  }

  window.ElagoStyle = { setNavigating, showDetails, tileUrl: () => tileNow, build, applyTheme, applyLayers, resetLayerState, setBuildings3D, makeImage, familyOf, PIN_DOT_LIFT,
                        setLabelLanguage, trafficWidth, wideRoads };
})();
