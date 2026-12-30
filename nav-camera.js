/* ElaGo! navigation camera: how close and how tilted the map is while you drive.
   Only sums in here: it never touches the map, so it can be tuned and tested by itself.
   app.js gives it your speed and whether a turn is near, and moves the map to what it answers. */
(function () {
  "use strict";

  const TUNE = {
    // By speed: [km/h, zoom, tilt]. Between two rows it blends, so there are no sudden steps.
    speed: [
      [5,   17.8, 25],     // stopped, or walking
      [15,  17.5, 35],
      [30,  17.0, 45],     // town
      [60,  16.0, 55],
      [80,  15.5, 56],     // fast road
      [110, 14.6, 60]
    ],
    // Near a turn: goes before speed
    turn: {
      zoom: 18.0, pitch: 40,
      from: 200,           // metres before the turn
      slack: 20,           // and this much further before it lets go, so GPS wobble can't flip it
      afterMs: 300         // this long after the turn it eases back
    },
    // Smaller changes than these are ignored, so GPS noise never moves the camera
    deadZoom: 0.3,
    deadSpeed: 12,         // km/h
    minGapMs: 1500,        // time between two speed changes (a turn never waits)
    moveSeconds: 1.2,      // how long a zoom, tilt or re-centre takes
    farScreens: 3          // re-centring from further away than this goes there at once
  };

  // Zoom and tilt for a speed
  function bySpeed(kmh) {
    const t = TUNE.speed, v = isFinite(kmh) ? Math.max(0, kmh) : 0;
    if (v <= t[0][0]) return { zoom: t[0][1], pitch: t[0][2] };
    for (let i = 1; i < t.length; i++) {
      if (v > t[i][0]) continue;
      const a = t[i - 1], b = t[i], f = (v - a[0]) / (b[0] - a[0]);
      return { zoom: a[1] + (b[1] - a[1]) * f, pitch: a[2] + (b[2] - a[2]) * f };
    }
    const z = t[t.length - 1];
    return { zoom: z[1], pitch: z[2] };
  }

  // What the camera should aim for now. prev: the last answer (null at the start).
  // Gives prev itself back when nothing worth moving for has changed.
  function aim(prev, now) {
    const want = now.turn ? { zoom: TUNE.turn.zoom, pitch: TUNE.turn.pitch } : bySpeed(now.kmh);
    if (prev && prev.turn === !!now.turn) {
      if (now.turn || now.t - prev.t < TUNE.minGapMs) return prev;
      if (Math.abs(want.zoom - prev.zoom) <= TUNE.deadZoom && Math.abs(now.kmh - prev.kmh) < TUNE.deadSpeed) return prev;
    }
    return { zoom: want.zoom, pitch: want.pitch, turn: !!now.turn, kmh: now.kmh, t: now.t };
  }

  // One step of a smooth move: s = { x: where it is, v: how fast it moves }. It starts and stops gently,
  // never overshoots, and a new target halfway bends the move instead of restarting it.
  function glide(s, target, dt) {
    const w = 6 / TUNE.moveSeconds, d = s.x - target, j = s.v + w * d, e = Math.exp(-w * dt);
    return { x: target + (d + j * dt) * e, v: (s.v - w * j * dt) * e };
  }

  window.ElagoNavCam = { TUNE, bySpeed, aim, glide };
})();
