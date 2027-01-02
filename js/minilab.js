// minilab.js — what the pads and the pitch strip of an Arturia MiniLab 3 do beyond a single hit.
//
//   Pads, bank A   the eight drums. Keep a pad down and lean in: it rolls in time with the song, faster the harder you press.
//   Pads, bank B   effects on the music. Four are a tap (riser, snare roll, impact, rewind); four last while you hold them
//                  (echo, beat repeat, underwater, brake), and leaning in gives more of the first three.
//   Pitch strip    bends the note you hold. With no note held it sweeps the whole music instead: up = thin, down = underwater.
//   Shift          a second layer of jobs (createShift), and Tap tempo (createTaps).
//
// It knows nothing about the screen or MIDI: js/piano.js reports the touches, js/app.js supplies the sound and the painting.
// Measured on a real keyboard (2026-12-25): of 442 ordinary pad hits only 3 sent any pressure, so a hard hit is not a lean.
(function (global) {
  'use strict';

  // Pressure (0..1) in steps, so a finger that trembles does not flicker between two speeds: a step is entered at UP
  // and only left SLACK below it.
  const UP = [0.12, 0.45, 0.8], SLACK = 0.08;
  function pressStep(press, was) {
    let s = 0; for (let i = 0; i < UP.length; i++) if (press >= UP[i] - (was > i ? SLACK : 0)) s = i + 1;
    return s;
  }
  // Rolls: one entry per step. every = sixteenths between hits; level keeps a very fast roll from piling up.
  const ROLLS = [null, { every: 2, name: '1/8', level: 1 }, { every: 1, name: '1/16', level: 0.85 }, { every: 0.5, name: '1/32', level: 0.65 }];
  const AHEAD = 0.04, TICK = 10, GLIDE = 0.1;    // a roll books only its next hit, at most 40 ms early, so letting go stops it at once

  const EFFECTS = [
    { name: 'Riser', what: 'Tap: builds up to the phrase line', tap: 'riser', opts: { bars: 4 } },
    { name: 'Snare roll', what: 'Tap: speeds up into the bar', tap: 'roll', opts: { bars: 2 } },
    { name: 'Impact', what: 'Tap: a deep boom', tap: 'impact' },
    { name: 'Rewind', what: 'Tap: spins back, drops in', tap: 'rewind' },
    { name: 'Echo', what: 'Hold. Lean in: more', amount: 'echo', at: (press) => 0.5 + 0.5 * press, say: (press) => Math.round(50 + 50 * press) + '%' },
    { name: 'Beat repeat', what: 'Hold. Lean in: faster', amount: 'stutter', at: (press, s) => [0.2, 0.5, 0.9, 0.9][s], say: (press, s) => ['every beat', 'half beats', 'quarter beats', 'quarter beats'][s] },
    { name: 'Underwater', what: 'Hold. Lean in: deeper', amount: 'under', at: (press) => 0.6 + 0.4 * press, say: (press) => Math.round(60 + 40 * press) + '%' },
    { name: 'Brake', what: 'Hold: the music slows to a stop', hold: 'brake', say: () => 'let go to drop back in' },
  ];
  const BRAKE_BARS = 8;                          // a brake whose let-go never arrives ends by itself

  // o.now()               the sound engine's time in seconds
  // o.clock()             the song's clock (player.clock()), or null before there is one
  // o.drum(n, vel, t)     play drum n; t = when (left out = now)
  // o.fx()                the effects (js/fx.js), or null before there are any
  // o.noteHeld()          is a note sounding that the strip could bend?
  // o.bend(x)             bend it, x = -1..1
  // o.paint(bank, n, on, press)   show a pad: on = down, press = 0..1
  // o.say(text)           one line about what just happened
  // o.rolling(n, name)    a roll started or changed speed
  function create(o) {
    const down = new Map();                      // 'bank:n' -> { bank, n, press, step, last, start }
    let timer = null, strip = null, stripAt = 0, gliding = null;      // strip = its job now; stripAt = where its sound is, on the way to your finger

    const s16 = () => { const c = o.clock(); return 60 / (c && c.bpm > 0 ? c.bpm : 120) / 4; };
    // The next line of `every` sixteenths after time t: on the song's own grid, or counted from the first hit when it is stopped.
    // In the song, off-beat sixteenths come as late as the band's own (its swing); the lines between lean along with them.
    function nextLine(p, every, t) {
      const c = o.clock(), s = s16(), on = c && c.playing, from = on ? c.t - (c.step % 2) * s : p.start, swing = on ? c.swing || 0 : 0;
      for (let k = Math.floor((t - from) / (every * s)) - 1; ; k++) {
        const at = k * every, pair = ((at % 2) + 2) % 2, line = from + (at + swing * (pair <= 1 ? pair : 2 - pair)) * s;
        if (line >= t - 1e-6) return line;
      }
    }
    function tick() {
      const now = o.now(); let any = false;
      for (const p of down.values()) {
        const r = p.bank === 0 && ROLLS[p.step]; if (!r) continue;
        any = true;
        const t = nextLine(p, r.every, Math.max(now + 0.003, p.last + r.every * s16() * 0.6));
        if (t <= now + AHEAD) { p.last = t; o.drum(p.n, (0.4 + 0.6 * p.press) * r.level, t); }
      }
      if (!any) { clearInterval(timer); timer = null; }
    }

    function effect(p) {                         // (re)apply a held effect at the pad's pressure
      const e = EFFECTS[p.n], fx = o.fx(); if (!fx) return;
      if (e.amount) fx.setAmount(e.amount, e.at(p.press, p.step), undefined, 'pad');
      o.say(e.name + (e.say ? ': ' + e.say(p.press, p.step) : ''));
    }

    function stripTo(x) {                        // the strip's job, done at x
      if (strip === 'bend') { o.bend(x); return; }
      const fx = o.fx();
      if (fx) { fx.setAmount('thin', Math.max(0, x), undefined, 'strip'); fx.setAmount('under', Math.max(0, -x), undefined, 'strip'); }
      o.say(!x ? 'Music sweep: back to normal' : 'Music sweep: ' + (x > 0 ? 'thin ' : 'underwater ') + Math.round(Math.abs(x) * 100) + '%');
    }

    const api = {
      // screen = pressed on the page, not on the keyboard: then the keyboard's bank says nothing about it.
      hit(bank, n, vel, screen) {
        if (!screen) for (const p of [...down.values()]) if (p.bank !== bank && !p.screen) api.lift(p.bank, p.n);      // the other bank is on now: its let-go may never come
        api.lift(bank, n);
        const now = o.now(), p = { bank, n, screen, press: 0, step: 0, start: now, last: now };
        down.set(bank + ':' + n, p);
        if (bank === 0) o.drum(n, vel);
        else {
          const e = EFFECTS[n], fx = o.fx();
          if (e.tap && fx) { fx.trigger(e.tap, e.opts); o.say(e.name); }
          else if (e.hold && fx) { fx.hold(e.hold, true); p.cap = setTimeout(() => api.lift(bank, n), BRAKE_BARS * 16 * s16() * 1000); effect(p); }
          else effect(p);
        }
        o.paint(bank, n, true, 0);
      },
      press(bank, n, x) {
        const p = down.get(bank + ':' + n); if (!p) return;
        const was = p.step; p.press = Math.max(0, Math.min(1, x)); p.step = pressStep(p.press, was);
        o.paint(bank, n, true, p.press);
        if (bank === 1) { if (EFFECTS[n].amount) effect(p); return; }
        if (p.step && p.step !== was) o.rolling(n, ROLLS[p.step].name);
        if (p.step && !timer) { timer = setInterval(tick, TICK); tick(); }
      },
      lift(bank, n) {
        let p = down.get(bank + ':' + n);
        if (!p) { p = down.get(1 - bank + ':' + n); if (!p || p.screen) return; bank = 1 - bank; }      // the bank changed while it was held
        down.delete(bank + ':' + n); clearTimeout(p.cap);
        if (bank === 1) {
          const e = EFFECTS[n], fx = o.fx();
          if (fx && e.amount) fx.setAmount(e.amount, 0, undefined, 'pad');
          if (fx && e.hold) fx.hold(e.hold, false);
        }
        o.paint(bank, n, false, 0);
      },
      // The pitch strip, x = -1..1, 0 when you let go. Its job is chosen as you touch it and kept until you let go.
      // It says where the finger is, so touching it near an end used to jump straight to full (half the swipes in the
      // recording did). Now the sound glides to the finger, at most a tenth of the way per TICK; letting go is at once.
      strip(x) {
        const off = Math.abs(x) < 0.02;
        if (!strip) { if (off) return; strip = o.noteHeld() ? 'bend' : 'sweep'; }
        clearInterval(gliding); gliding = null;
        if (off) { stripAt = 0; stripTo(0); strip = null; return; }
        const step = () => {
          stripAt += Math.max(-GLIDE, Math.min(GLIDE, x - stripAt)); if (Math.abs(x - stripAt) < 1e-6) stripAt = x;
          stripTo(stripAt); if (stripAt === x) { clearInterval(gliding); gliding = null; }
        };
        gliding = setInterval(step, TICK); step();
      },
      // Let go of everything: Stop, leaving the window or unplugging.
      release() { for (const p of [...down.values()]) api.lift(p.bank, p.n); if (strip) api.strip(0); },
      down: () => [...down.keys()],
    };
    return api;
  }

  // Shift, two ways at once, because it is not known yet what the keyboard sends while Shift is down (2026-12-25):
  //   hold it          the second layer is on for as long as it is down
  //   a quick tap      switches the layer on until the next tap
  // A tap counts only when it is short and nothing else was touched meanwhile, so Shift + the big dial never flips it.
  const TAP_MS = 250;
  function createShift(changed) {
    let held = false, latched = false, clean = false, since = 0, was = false;
    const tell = () => { const on = held || latched; if (on !== was) changed(was = on); };
    return {
      key(on, ms) {
        if (on) { held = clean = true; since = ms; } else if (held) { held = false; if (clean && ms - since < TAP_MS) latched = !latched; }
        tell();
      },
      touch() { clean = false; },
      set(on) { latched = on; tell(); },
      drop() { held = clean = false; tell(); },   // its release will never come
      on: () => held || latched,
    };
  }
  // Tap tempo: tap(ms) returns the beats per minute once three taps in a row make sense, else null. A pause starts again.
  function createTaps() {
    let taps = [];
    return (ms) => {
      if (taps.length && ms - taps[taps.length - 1] > 1500) taps = [];
      taps.push(ms); taps = taps.slice(-6);
      return taps.length < 3 ? null : 60000 * (taps.length - 1) / (ms - taps[0]);
    };
  }

  // Sliders and dials are rarely where the page is, and the page cannot ask. So the page moves the same way, by the same share of
  // the room left, and both reach each end together (the same rule as the Mixer's `turned`, js/app.js, where the story is).
  // at(cc, raw, x, dial) -> the new place 0..1, or null for the first message, which only tells where the control is.
  function createFollower() {
    const raws = {}, step = (left, clicks) => Math.max(0.02, Math.min(0.08, left / Math.max(1, clicks)));
    return { at(cc, raw, x, dial) {
      const was = raws[cc]; raws[cc] = raw; if (was === undefined || raw === was) return null;
      const to = dial ? (raw > was ? x + (raw - was) * step(1 - x, 127 - was) : x - (was - raw) * step(x, was)) : raw > was ? x + (1 - x) * (raw - was) / (127 - was) : x * raw / was;
      return Math.max(0, Math.min(1, to));
    } };
  }

  global.MiniLab = { createFollower, createShift, createTaps, create, pressStep, EFFECTS, ROLLS };
})(typeof window !== 'undefined' ? window : globalThis);
