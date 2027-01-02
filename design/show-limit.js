// show-limit.js — the flash limit every light-show page shares (the Show Map and the Party page).
//
// At most 3 flashes in any second, the photosensitive-seizure guideline (WCAG 2.3.1), counted together over everything
// that lights a whole screen: strobe, firework bursts, kicks on the board, and the lasers going dim and bright again
// (on their own, or in the on-off chop). Things in the same frame or the next (20 ms) are one flash. Calm allows none.
// It makes the show gentler. It does NOT make it safe for someone with photosensitive epilepsy.
//
// Use:  const limit = ShowLimit.create(() => calmIsOn);
//       limit.mayFlash(ms)  limit.laser(want, dt, ms)  limit.kick(kick, ms)  limit.dark()  limit.power()
(function (global) {
  'use strict';
  const MOST = 3, WINDOW = 1100, SAME = 20;      // a little stricter than 1 s and 50 ms: a rise spread over a few frames must not squeeze a fourth one in
  function create(calm) {
    const times = [];
    function mayFlash(ms) {
      if (calm()) return false;
      if (times.length && ms - times[times.length - 1] < SAME) return true;
      while (times.length && ms - times[0] >= WINDOW) times.shift();
      if (times.length >= MOST) return false;
      times.push(ms); return true;
    }
    // The lasers' brightness, held to that limit. A dip well below where they were, and back, reads as a flash. So they
    // dip only while the last second has room for it, and every rise of STEP above their last low must get its place from
    // mayFlash at that moment; until then they wait dimmed. Calm only ever glides (about 0.6 s).
    // (2026-12-25: gliding rises were not counted, and a stuttering sound feed could then reach 4 in a second.)
    const STEP = 0.25;
    let on = 0, top = 0, low = 0, three = 0, kLow = 0, kickOk = true;
    function laser(want, dt, ms) {
      const quiet = calm(), room = !quiet && times.filter((x) => ms - x < WINDOW).length < MOST - 1, slow = 1 - Math.exp(-dt / 0.6);
      top = Math.max(on, top + (want - top) * slow);
      if (want < on) on = room || want >= top * 0.85 ? want : Math.min(on, Math.max(want, top * 0.85));
      else if (quiet) on = on >= want * 0.8 ? want : on + (want - on) * slow;
      else if (want - low < STEP) on = want;
      else if (mayFlash(ms)) on = low = want;
      else on = Math.max(on, low + STEP * 0.9);
      low = Math.min(low, on);
      return on;
    }
    // A kick lights the board: full strength if the limit has room, else a soft pulse. Counted the same way.
    function kick(k, ms) {
      if (k - kLow >= STEP) { kickOk = mayFlash(ms); kLow = k; }
      kLow = Math.min(kLow, k);
      return k * (kickOk && !calm() ? 0.8 : 0.2);
    }
    return { mayFlash, laser, kick,
      dark() { return (on = low = 0); },                                     // a blackout: the lasers are off from here
      power() { return (three = top > (three ? 0.45 : 0.7) ? 1 : 0); }, // how strong they have been lately: 1 = three rays, 0 = one
      count(ms) { return times.filter((x) => ms - x < WINDOW).length; } };
  }
  global.ShowLimit = { create };
})(typeof window !== 'undefined' ? window : globalThis);
