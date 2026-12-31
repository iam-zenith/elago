/* ElaGo! Premium Pack: what is free, what is Premium, and who has Premium. This is the only place that decides.

   ElagoPremium.can("routeAccents")   may this person use it? FREE: always. PREMIUM: only with isPremium. Not listed: never.
   ElagoPremium.isPremium             the entitlement
   ElagoPremium.onChange(fn)          called when it changes

   Where isPremium comes from:
     1. the account service (setServer, below): the date until which someone has Premium. Nothing sells it yet.
     2. the test switch: only on localhost (canTest), so nobody can use it on the public website or in the apps.
   A person can always change code in their own browser, so this hides things but does not protect them. Nothing in the
   pack costs money to run: Elara's brain works on the person's own device. */
(function () {
  "use strict";
  const FREE = "free", PREMIUM = "premium";

  // kind: "look" = colours · "elara" = her brain on this device (elara-brain.js) · "ai" = will use that brain too · ready: false = the feature itself isn't built yet
  const FEATURES = {
    navigation:       { tier: FREE, title: "Turn-by-turn navigation" },
    autoZoom:         { tier: FREE, title: "Automatic zoom" },
    recenter:         { tier: FREE, title: "Move the map yourself, then re-centre" },
    carScreens:       { tier: FREE, title: "Android Auto and Apple CarPlay" },
    lightDark:        { tier: FREE, title: "Light, Dark and Auto" },

    askAnything:      { tier: PREMIUM, group: "daily", kind: "elara", ready: true, title: "Ask Elara Anything", text: "Any question, out loud or typed. She answers on your device." },
    landmarks:        { tier: PREMIUM, group: "daily", kind: "ai", ready: false, title: "Landmark Directions", text: "“Turn left after the mosque”, not only “in 200 metres”." },
    roadAdvisor:      { tier: PREMIUM, group: "daily", kind: "ai", ready: false, title: "Weather & Hazard Advisor", text: "Rain, floods and trouble on your route, explained before you go." },
    bestTime:         { tier: PREMIUM, group: "daily", kind: "ai", ready: false, title: "Best Time to Leave", text: "When to set off to miss the worst traffic." },

    tripPlanner:      { tier: PREMIUM, group: "weekend", kind: "ai", ready: false, title: "Multi-Stop Trip Planner", text: "Say what you want to do, and get a day with stops in a good order." },
    placeSummary:     { tier: PREMIUM, group: "weekend", kind: "ai", ready: false, title: "Place & Parking Summaries", text: "What a place is like and where to park, in a few lines." },
    parkingGuide:     { tier: PREMIUM, group: "weekend", kind: "ai", ready: false, title: "Smart Parking & Last Mile", text: "Park nearby, then walk the last part with directions." },
    localFlavor:      { tier: PREMIUM, group: "weekend", kind: "ai", ready: false, title: "Local Flavour & Mood", text: "“Quiet and near the sea”: places that fit how you feel." },
    tripRecap:        { tier: PREMIUM, group: "weekend", kind: "ai", ready: false, title: "Trip Recap & Habits", text: "Your trips in a short story, with ideas for the next one." },

    themeColors:      { tier: PREMIUM, group: "looks", kind: "look", ready: true, title: "Theme Colours", text: "A colour for the highlights and the turn card." },
    routeAccents:     { tier: PREMIUM, group: "looks", kind: "look", ready: true, title: "Route Line Colours", text: "Your own colour for the way ahead." },
    mapStyles:        { tier: PREMIUM, group: "looks", kind: "look", ready: true, title: "Map Styles", text: "Hand-picked colours for the whole map." }
  };
  const GROUPS = [
    { id: "daily", title: "Daily AI", text: "Smart driving" },
    { id: "weekend", title: "Weekend Planning", text: "Trips and discovery" },
    { id: "looks", title: "Custom Themes", text: "Make it yours" }
  ];
  Object.values(FEATURES).forEach(Object.freeze);
  Object.freeze(FEATURES); GROUPS.forEach(Object.freeze); Object.freeze(GROUPS);

  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && !window.ElagoAndroid && !window.ElagoIOS;
  const mode = (window.ELAGO_CONFIG || {}).premiumPack;       // config.js: false, "test" (localhost only) or true
  const TEST_KEY = "elago.premiumTest", listeners = [];
  let until = 0, timer = 0, test = false;
  if (local) try { test = localStorage.getItem(TEST_KEY) === "true"; } catch (e) { /* storage off */ }

  const paid = () => until > Date.now();
  const now = () => paid() || (local && test);
  let was = now();
  function check() { const is = now(); if (is !== was) { was = is; listeners.forEach((f) => { try { f(is); } catch (e) { console.warn("Premium:", e); } }); } }

  window.ElagoPremium = {
    FEATURES, GROUPS,
    shown: mode === true || (mode === "test" && local),       // may anything about Premium be seen here at all?
    canTest: local,
    get isPremium() { return now(); },
    get source() { return paid() ? "account" : local && test ? "test" : "none"; },
    can(id) {
      const f = Object.prototype.hasOwnProperty.call(FEATURES, id) ? FEATURES[id] : null;
      return !!f && (f.tier === FREE || (this.shown && now()));
    },
    setTest(on) {
      if (!local) return false;
      test = !!on;
      try { localStorage.setItem(TEST_KEY, String(test)); } catch (e) { /* only until the page closes */ }
      check();
      return true;
    },
    // From the account service: until when (ISO date, or null). Ends by itself on that moment
    setServer(date) {
      until = Date.parse(date || "") || 0;
      clearTimeout(timer);
      if (paid()) timer = setTimeout(check, Math.min(until - Date.now() + 50, 2 ** 31 - 1));
      check();
    },
    onChange(f) { listeners.push(f); }
  };
})();
