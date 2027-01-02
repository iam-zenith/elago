/* ElaGo! colours: every Light and Dark colour of the navigation screen, the route and the map.
   Change a colour here and it changes everywhere (also on the Android Auto map).

   ui    → CSS colours: "nav-banner" is used in app.css as var(--nav-banner)
   route → the route line and its outline
   page  → behind the map, and the phone's status bar
   map   → the map itself (used by map-style.js)

   Which one shows is decided in one place: setTheme() in app.js. */
window.ElagoTheme = {
  // Live traffic: clear, busy, slow, jam, closed, and the busy orange on the route. The same in Light and Dark, and no
  // look or theme may change them or come close to them (premium-looks.js checks)
  traffic: Object.freeze({ clear: "#1FB35B", busy: "#F2C200", slow: "#E5383B", busyRoute: "#F5921E", jam: "#8E1020", closed: "#7A1020" }),
  light: {
    ui: {
      "nav-banner": "#00796B",                                  // mini window (the turn card has its own colours, below)
      "turn-card": "#2A2A2D",                                   // turn card: charcoal, by day and by night
      "turn-line": "rgba(255,255,255,0.08)",                    // … its thin edge
      "nav-then": "#212124",                                    // "Then" strip under it: a little darker
      "nav-on-banner": "#FFFFFF",                               // words and arrows on both
      "nav-surface": "#FFFFFF",                                 // arrival bar, speed, cards
      "nav-text": "#202124",
      "nav-text-2": "#5F6368",
      "nav-btn": "#FFFFFF",                                     // round buttons, Exit, Elara
      "nav-icon": "#3C4043",
      "nav-line": "rgba(60,64,67,0.12)",                        // thin edge round panels and buttons
      "nav-shadow": "0 1px 3px rgba(60,64,67,0.28), 0 4px 12px rgba(60,64,67,0.16)",
      "eta-clear": "#137333",                                   // minutes left: roads clear
      "eta-slow": "#E37400",                                    // … moderate traffic
      "eta-jam": "#C5221F",                                     // … heavy traffic
      "nav-clear": "#188038",                                   // next step in the list
      "nav-slow": "#B45309",                                    // sound button: alerts only
      "nav-jam": "#D93025",                                     // sound button: off
      "road-pill": "#1A73E8",                                   // road name under the puck
      "road-pill-text": "#FFFFFF"
    },
    route: { line: "#1A73E8", casing: "#000080" },
    page: "#EEF3EA",
    map: {
      land: "#EEF3EA", landLow: "#E9F0E3", residential: "#E7EDE2", commercial: "#EEEAE3", industrial: "#E5E8E8",
      hospital: "#F5E7EA", school: "#F1EEDD", cemetery: "#DCE8D6", park: "#93DE8F", parkEdge: "#7ACF76",
      wood: "#8FD58B", grass: "#A6E3A2", farmland: "#E8F0D8", sand: "#F4EBD2", ice: "#FFFFFF", wetland: "#C9EBD5",
      water: "#4DB6E4", waterDeep: "#3FA9DA", shore: "#9ADCF6", waterLine: "#4DB6E4", runway: "#E1E6E9",
      building: "#E1E6DC", buildEdge: "#D0D7CB", building3d: "#E9ECE6", bLow: "#E6E9E2", bMid: "#EEF0EC",
      bTall: "#F3F6F8", bTower: "#E7EFF8", bShadow: "rgba(30,45,40,0.13)", pitch: "#BFE8B4", pitchEdge: "#A0D995",
      playground: "#F2E9C6", casing: "#CFD9E3", minor: "#CFD9E3", major: "#D8E0E7", majorCase: "#BDC8D0",
      motorway: "#8AA4C0", motorCase: "#7090B2", tunnel: "#DCE4EB", path: "#AFBDAA", rail: "#AEB6BF",
      railDash: "#FFFFFF", boundary: "#9C8FB5", boundaryGlow: "rgba(156,143,181,0.18)", label: "#0E1B2C",
      labelSoft: "#4C5C70", labelFaint: "#7A8798", waterText: "#1B6F98", parkText: "#2F7A3A",
      halo: "rgba(255,255,255,0.95)", shadeDark: "rgba(60,90,80,0.40)", shadeLight: "rgba(255,255,255,0.55)",
      shadeAccent: "rgba(70,100,90,0.25)", dotStroke: "#FFFFFF", transitLine: "#16968A", cycleLine: "#0E9F4E",
      cycleCase: "rgba(255,255,255,0.95)", detailCase: "rgba(255,255,255,0.9)"
    }
  },
  dark: {
    ui: {
      "nav-banner": "#0B4F4A",
      "turn-card": "#2A2A2D",
      "turn-line": "rgba(255,255,255,0.08)",
      "nav-then": "#212124",
      "nav-on-banner": "#FFFFFF",
      "nav-surface": "#121212",
      "nav-text": "#FFFFFF",
      "nav-text-2": "#B0B3B8",
      "nav-btn": "#1A1A1A",
      "nav-icon": "#FFFFFF",
      "nav-line": "rgba(255,255,255,0.12)",
      "nav-shadow": "0 1px 3px rgba(0,0,0,0.40), 0 4px 14px rgba(0,0,0,0.35)",
      "eta-clear": "#81C995",
      "eta-slow": "#FDD663",
      "eta-jam": "#F28B82",
      "nav-clear": "#5BD68A",
      "nav-slow": "#FFB04D",
      "nav-jam": "#FF7369",
      "road-pill": "#1A73E8",
      "road-pill-text": "#FFFFFF"
    },
    route: { line: "#4FC3F7", casing: "#1A73E8" },
    page: "#1D2C3A",
    map: {
      land: "#1D2C3A", landLow: "#1D2C3A", residential: "#1F2F3E", commercial: "#212F3D", industrial: "#1E2D3B",
      hospital: "#2A2F40", school: "#25323B", cemetery: "#1E3636", park: "#1C3B37", parkEdge: "#28504A",
      wood: "#1B3834", grass: "#1D3A36", farmland: "#1F303B", sand: "#2A3138", ice: "#2B3D4F", wetland: "#1A3640",
      water: "#0E1A26", waterDeep: "#0B1620", shore: "#1E3448", waterLine: "#0E1A26", runway: "#2B3D4E",
      building: "#26374A", buildEdge: "#30455A", building3d: "#2B3E52", bLow: "#243545", bMid: "#293C4F",
      bTall: "#31475D", bTower: "#3A536D", bShadow: "rgba(0,0,0,0.30)", pitch: "#21443E", pitchEdge: "#2C5850",
      playground: "#2A3A3F", casing: "#17232F", minor: "#2C3E50", major: "#384D63", majorCase: "#17232F",
      motorway: "#4F6880", motorCase: "#14202B", tunnel: "#253546", path: "#4A637B", rail: "#3D5268",
      railDash: "#1D2C3A", boundary: "#6A7F96", boundaryGlow: "rgba(106,127,150,0.22)", label: "#F1F3F4",
      labelSoft: "#C3CDD8", labelFaint: "#93A3B4", waterText: "#7FB2D9", parkText: "#7FC8A0",
      halo: "rgba(16,25,34,0.95)", shadeDark: "rgba(0,0,0,0.45)", shadeLight: "rgba(120,150,185,0.10)",
      shadeAccent: "rgba(0,0,0,0.30)", dotStroke: "#1D2C3A", transitLine: "#3CC2B2", cycleLine: "#3DDC84",
      cycleCase: "rgba(16,25,34,0.9)", detailCase: "rgba(16,25,34,0.9)"
    }
  }
};

// Hand the "ui" colours to the page. Both sets are written once; the class "theme-dark" on <html>
// picks between them, so every panel switches in the same moment, without a restart.
(function () {
  "use strict";
  const css = (sel, ui) => sel + "{" + Object.keys(ui).map((k) => "--" + k + ":" + ui[k]).join(";") + "}";
  const style = document.createElement("style");
  style.id = "elago-theme";
  // Again after a look changed the colours (premium-looks.js)
  ElagoTheme.write = () => { style.textContent = css(":root", ElagoTheme.light.ui) + css(":root.theme-dark", ElagoTheme.dark.ui); };
  ElagoTheme.write();
  document.head.appendChild(style);
})();
