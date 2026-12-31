/* ElaGo! settings
   ------------------------------------------------------------------
   Every outside service the app talks to is listed here, and only here.
   To swap a service, change the address between the quotes and upload
   this file again. Nothing else needs to change.

   The map library itself (MapLibre GL JS 5.24.2) is loaded in index.html,
   in the two lines marked "MAP LIBRARY".
   ------------------------------------------------------------------ */
window.ELAGO_CONFIG = {
  // Map tiles (vector, OpenMapTiles layout) and the label fonts
  tiles:  "https://tiles.openfreemap.org/planet",
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",

  // Elevation for the soft mountain shading (free AWS Terrain Tiles, no key).
  // Set to "" to switch the shading off.
  elevation: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",

  // Satellite photos for Layers → Satellite: Esri World Imagery (sharp aerial
  // photos, no key). Esri allows this for personal, non-commercial use with
  // credit; for a business app, check Esri's terms or swap in another source.
  // Lower-detail alternative with an open licence (Sentinel-2 cloudless by EOX):
  //   "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"
  // Set to "" to hide the Satellite option.
  satellite: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  satelliteMaxZoom: 19,
  satelliteCredit: "Esri, Maxar, Earthstar Geographics, and the GIS User Community",

  // About 559,000 places in Malaysia, kept with ElaGo! (Overture Maps, December 2026):
  // more pins on the map, and search and the nearby buttons find them without internet.
  // Set to false to leave them out.
  morePlaces: true,

  // The same for the rest of the world: Overture's free public file (over 20 GB). ElaGo! reads only the
  // small squares you look at, from zoom 15, and keeps the checked places on the device. Overture says this
  // file is meant for trying out, so it may change or stop one day: then the map simply shows its usual pins.
  // It sees which square of the map is asked for, never your position. Set to "" to leave it out.
  worldPlaces: "https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/",

  // Show the Earth as a 3D globe when zoomed far out (false = flat map)
  globe: true,

  // Place search: TomTom Search first (fast, knows shops and brands well; it uses the
  // same free TomTom key as traffic, below). If TomTom doesn't answer quickly, or the free
  // allowance runs out, the search box asks Photon instead, by itself.
  // TomTom is sent what you type and the map centre rounded to about 1 km, never your GPS position.
  // Set searchFast to "" to search with Photon only.
  searchFast:    "",

  // The outline of a town, district or postcode you searched for (TomTom, the same free key).
  // Only the number of that area is sent. Set to "" to ask OpenStreetMap (Nominatim) instead.
  areaShapes:    "",

  // Place search (Photon): the backup for the search box, and used for the category buttons.
  // "reverse" is used for the category buttons.
  search:        "https://photon.komoot.io/api/",
  searchReverse: "https://photon.komoot.io/reverse",

  // Opening hours, phone and website on the place card (Nominatim, run by the
  // OpenStreetMap Foundation). Only the place's OpenStreetMap number is sent,
  // never your location. Set to "" to leave these details out.
  placeDetails:  "https://nominatim.openstreetmap.org/lookup",
  // Backup for a tapped place's address when Photon isn't answering (also Nominatim).
  // Only the tapped spot is sent. Set to "" to have no backup.
  placeReverse:  "https://nominatim.openstreetmap.org/reverse",

  // Place photos, descriptions and brand logos (Wikimedia, no key). Used only when the
  // place itself, or its brand, is linked to Wikipedia or Wikidata in OpenStreetMap.
  // Only that link (like "Q83063") is sent, never your location.
  // Set wikidata to "" to leave photos and descriptions out.
  wikidata:         "https://www.wikidata.org/w/api.php",
  wikipediaSummary: "https://{lang}.wikipedia.org/api/rest_v1/page/summary/",
  commonsFile:      "https://commons.wikimedia.org/wiki/Special:FilePath/",

  // Directions (OSRM run by FOSSGIS), one server per way of travelling
  routing: {
    foot: "https://routing.openstreetmap.de/routed-foot",
    bike: "https://routing.openstreetmap.de/routed-bike",
    car:  "https://routing.openstreetmap.de/routed-car",
    // Motorbike routes: Valhalla, also run by FOSSGIS (no key). OSRM has no motorbike profile.
    moto: "https://valhalla1.openstreetmap.de",
    // Backup for cars: OSRM's own free server, run by other people than the ones above
    carBackup: "https://router.project-osrm.org"
  },

  // Live traffic (TomTom). Free: 200,000 traffic tiles a month, no credit card.
  //   1. Sign up at https://developer.tomtom.com (email only).
  //   2. Copy your API key from the dashboard and paste it between the quotes below.
  //   3. Upload this file again.
  // TomTom only sees which part of the map is on screen, never your GPS position.
  // Leave the key empty ("") and Traffic shows only the roads you have driven yourself.
  trafficTiles: "https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf?roadTypes=[0,1,2,3,4,5,6,7]",
  // THE WEBSITE'S OWN KEY. Everyone can read it, so it must be locked to iam-zenith.github.io at TomTom and allowed only
  // for Traffic. Never the app's key. Put in by ElaGo-Android/tools/website-key.mjs, which checks the lock first.
  trafficKey: "zQAajtziO2GYzimAdl8zTdTDbdPZ4ty6",

  // Road alerts while driving: accidents, closed roads and lanes, roadworks, floods and big
  // traffic jams on the road ahead (TomTom Traffic Incidents, the same free key as above).
  // ElaGo! asks about once every 4 minutes while you drive, well inside TomTom's free daily allowance.
  // TomTom is sent only a box around the next 40 km of your route, never your GPS position.
  // Set to "" to switch these alerts off (heavy traffic from the live traffic lines still works).
  incidents: "",

  // Speed cameras ahead: fixed cameras that volunteers have put on OpenStreetMap, found through
  // Overpass (below), which is sent the line of the road ahead. Set to false to leave them out.
  speedCameras: true,

  // Elara's voice: one voice for Elara and the spoken directions, the same on every device.
  // Free Piper voices (https://github.com/OHF-Voice/piper1-gpl), downloaded once per language from
  // Hugging Face and then kept on the device, so they work offline. Only the voice file is
  // requested; nothing about you is sent. The sentences are made on the device itself.
  // pitch = how much higher Elara sounds than the voice as recorded (1 = as recorded, 1.08 = a little
  // lighter). Her talking speed stays the same.
  // mb = download size. Malay uses the Indonesian voice (there is no Malay one yet).
  // Japanese has no voice that works in a browser yet, so it uses the device's voice.
  // Leave voiceUrl empty ("") and every phone or computer uses its own voice instead.
  voiceUrl: "https://huggingface.co/rhasspy/piper-voices/resolve/6992629d6fdfcf57cbf19cae34e747a532a390f6/",
  voiceModels: {
    en: { file: "en/en_US/kristin/medium/en_US-kristin-medium.onnx", mb: 64, pitch: 1.08 },
    ms: { file: "id/id_ID/news_tts/medium/id_ID-news_tts-medium.onnx", espeak: "ms", mb: 63 },
    id: { file: "id/id_ID/news_tts/medium/id_ID-news_tts-medium.onnx", mb: 63 },
    zh: { file: "zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx", mb: 63 },
    ta: { file: "ta/ta_IN/google/medium/ta_IN-google-medium.onnx", speaker: 0, mb: 77 },
    hi: { file: "hi/hi_IN/priyamvada/medium/hi_IN-priyamvada-medium.onnx", mb: 64 },
    ar: { file: "ar/ar_JO/clartts/medium/ar_JO-clartts-medium.onnx", mb: 63 },
    es: { file: "es/es_ES/sharvard/medium/es_ES-sharvard-medium.onnx", speaker: 1, mb: 77 },
    fr: { file: "fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx", mb: 63 },
    pt: { file: "pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx", mb: 63 }
  },

  // Search along route (Overpass API, free, no key). Only used when you tap Search along route:
  // it is sent the road ahead of you, to find places beside it.
  // (overpass-api.de refuses requests from this app's address, so it isn't used. Private.coffee's
  // server is free and open to any project.)
  overpass: "https://overpass.private.coffee/api/interpreter",
  // Other free Overpass servers, asked in this order only when the one above is too busy.
  // They are sent the same thing: the road ahead of you. Use [] for none.
  overpassBackups: ["https://overpass.kumi.systems/api/interpreter"],

  // Accounts (Supabase): sign in, and the same Home, saved places and settings on every device.
  // Empty = no accounts at all, and nothing about them is shown. The steps are in ElaGo-Account.
  // accountKey is the PUBLISHABLE key (sb_publishable_…). It is safe in public; never put a secret key here.
  accountUrl: "",
  accountKey: "",
  accountGoogle: true,    // Sign in with Google (websites only: Google doesn't allow it inside apps)
  accountEmail: true,     // sign in with a code sent by email (needs the email sender to be set up)

  // Premium Pack: "test" = seen only on localhost, with a test switch · true = seen by everyone · false = nowhere.
  // What is free and what is Premium is listed in premium.js.
  premiumPack: "test",
  // (When this becomes true: also add Elara's brain and her Wikipedia questions to privacy.html.)
  // Elara's brain (Premium): an open AI model (Qwen3.5, Apache-2.0) that runs on the person's own device. No key, no AI
  // company. Downloaded once from Hugging Face, always this exact version. The first one that fits the device is used.
  brainModels: [
    { id: "qwen3.5-2b", mb: 1082, phone: false, lib: "qwen3.5-2B.wasm", stop: [248046, 248044],
      url: "https://huggingface.co/mlc-ai/Qwen3.5-2B-q4f16_1-MLC/resolve/dd74e9c8a20c4546df85c844103bff87b6dcacad/" },
    { id: "qwen3.5-0.8b", mb: 447, phone: true, lib: "qwen3.5-0.8B.wasm", stop: [248046, 248044],
      url: "https://huggingface.co/mlc-ai/Qwen3.5-0.8B-q4f16_1-MLC/resolve/0ec138972555613c1d7812a821778ad0398c8790/" }
  ],

  // Where the map opens before your location is known
  // (after the first fix, ElaGo! remembers your last position on this device)
  startCenter: [10, 30],   // [longitude, latitude]
  startZoom: 1.6
};
