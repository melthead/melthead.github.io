// drum-knobs.js — your own drum: nine knobs, set by ear on drums.html, kept in this browser, used by every page that
// loads this file before it builds its band (js/instruments.js asks for it). Kid mode does not load it, on purpose.
//
// A knob runs 0 to 10. `today` is where the drum as made sits: with every knob there, or nothing saved, forBand() gives
// null and the band is exactly the one it always was.
//
//   DrumKnobs.forBand()        what createBand asks for: your saved drum, or null
//   DrumKnobs.make(values)     a drum whose knobs can be turned while it plays: drum.set(values), then band.refreshDrums()
//   DrumKnobs.read() / save(values) / clear()
(function (g) {
  'use strict';
  const KEY = 'drumKnobs.v1';
  const mix = (a, b, x) => a + (b - a) * x;
  const around = (lo, now, hi, x, at) => (x <= at ? mix(lo, now, x / at) : mix(now, hi, (x - at) / (1 - at)));   // passes through `now` at the today mark
  const KNOBS = [
    { id: 'deep', name: 'Deep', about: 'Sub under the kick', today: 0 },
    { id: 'length', name: 'Length', about: 'Short thud or long boom', today: 3 },
    { id: 'body', name: 'Body', about: 'Weight in the chest', today: 0 },
    { id: 'knock', name: 'Knock', about: 'Wood on the front', today: 0 },
    { id: 'bounce', name: 'Bounce', about: 'How far the bass and chords dip on each kick', today: 8 },
    { id: 'hands', name: 'Low hands', about: 'Bottom under the hand drums', today: 0 },
    { id: 'clap', name: 'Clap', about: 'Thin or thick', today: 0 },
    { id: 'tops', name: 'Shaker + hats', about: 'The bright hiss', today: 5 },
    { id: 'room', name: 'Room', about: 'Echo around the drums', today: 0 },
  ];
  const TODAY = {}; for (const k of KNOBS) TODAY[k.id] = k.today;
  const START = {
    Today: TODAY,
    Deeper: Object.assign({}, TODAY, { deep: 6, length: 5, body: 6, bounce: 5 }),
    'Low hands': Object.assign({}, TODAY, { deep: 4, length: 4, body: 5, bounce: 4, hands: 7, clap: 5, tops: 3.5 }),
    Heavy: Object.assign({}, TODAY, { deep: 6, length: 4.5, body: 6, knock: 7, bounce: 2, hands: 5, clap: 8 }),
  };
  // Anything can be in storage: a missing or odd value falls back to today's, the rest is kept inside 0 to 10.
  const clean = (v) => { const out = {}; for (const k of KNOBS) { const x = v && typeof v === 'object' ? v[k.id] : null; out[k.id] = typeof x === 'number' && isFinite(x) ? Math.max(0, Math.min(10, x)) : k.today; } return out; };
  const isToday = (v) => KNOBS.every((k) => v[k.id] === k.today);

  function make(values) {
    let x = null;
    const drum = {
      set(v) {
        x = clean(v); for (const id in x) x[id] /= 10;
        drum.biteTop = mix(3000, 900, x.deep);
        // Low hands 0 keeps the hand drums' own path; the first third of the knob crosses over to the rounded, low one.
        drum.hand = { under: Math.max(1e-4, 5 * x.hands), drop: mix(1, 0.1, x.hands), high: mix(1, 0.5, x.hands), mix: Math.min(1, x.hands * 3) };
        drum.clap = { body: Math.max(1e-4, 6 * x.clap), level: mix(1, 2.8, x.clap) };
        drum.load = (x.deep + x.body + x.knock + x.hands + x.clap) / 3.2;      // how much is added on top of the drum as made: 0 = nothing, 1 = Heavy (js/instruments.js makes room for it)
        drum.tops = Math.max(1e-4, around(0, 1, 3, x.tops, 0.5)); drum.room = mix(1, 14, x.room);
      },
      // laid over the playing style's own kick (b), so every style keeps its character
      kick(b) {
        const hold = around(0.07, b.hold, 0.32, x.length, 0.3);
        return { hz: mix(b.hz, b.hz - 5, x.deep), dive: mix(b.dive, 115, x.deep), sub: Math.max(1e-5, 0.32 * x.deep), subHold: hold + 0.02, hold, gate: hold + (b.gate - b.hold),
          chest: Math.max(1e-4, 1.7 * x.body), chestLen: mix(0.4, 0.8, x.body), wood: 3 * x.knock, knock: mix(b.knock, b.knock + 0.25, x.knock),
          musicDip: around(1, b.depth, b.depth * 0.4, x.bounce, 0.8), lowDip: around(0.8, b.depth, b.depth * 0.4, x.bounce, 0.8), lowHold: Math.max(0.03, hold - b.hold + 0.03), lowRel: b.release };
      },
    };
    drum.set(values); return drum;
  }
  const read = () => { try { const v = JSON.parse(g.localStorage.getItem(KEY)); return v && typeof v === 'object' && !Array.isArray(v) ? clean(v) : null; } catch (e) { return null; } };
  const save = (v) => { try { g.localStorage.setItem(KEY, JSON.stringify(clean(v))); return true; } catch (e) { return false; } };
  const clear = () => { try { g.localStorage.removeItem(KEY); return true; } catch (e) { return false; } };
  const forBand = () => { const v = read(); return v && !isToday(v) ? make(v) : null; };
  g.DrumKnobs = { KEY, KNOBS, START, clean, isToday, make, read, save, clear, forBand };
})(typeof window !== 'undefined' ? window : globalThis);
