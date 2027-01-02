// midi-clock.js — makes a keyboard's OWN arpeggiator follow the song.
//
// An arpeggiator plays the keys you hold one after another. The one in an Arturia MiniLab 3 lives in the keyboard, so the
// page cannot set its speed; it can only send it a beat to follow. That beat is "MIDI clock": 24 tiny ticks per beat, plus
// a Start on the bar line and a Stop. The keyboard follows it when its arpeggiator's sync is on Auto or External.
//   MidiClock.create({ now, clock }).connect()     call once a keyboard is connected; call it again as often as you like
//
// It ticks only while the song on this page plays, for two reasons: in Auto the keyboard goes back to its own tempo when the
// ticks stop (so it still works with the music off), and two open pages never both send a beat unless both play.
// Proven with a pretend keyboard (test/midi-clock-check.js). On a real one: unproven.
(function (global) {
  'use strict';
  const TICK = [0xf8], START = [0xfa], STOP = [0xfc];
  const PER_STEP = 6, PER_BAR = 96;              // 24 ticks a beat = 6 a sixteenth = 96 a bar
  const AHEAD = 60, EVERY = 20, LOST = 24;       // ms sent ahead, ms between looks; more than LOST ticks out = start counting again
  // A keyboard can show several ports (the MiniLab 3 has more than one). The beat goes to ONE of them, because a keyboard that
  // hears it twice would run at double speed: the first that is not for a DAW's faders or a pass-through socket.
  const SIDE_PORT = /MCU|HUI|ALV|DAW|DIN|THRU/i, family = (name) => String(name || '').trim().split(/\s+/)[0].toLowerCase();
  function portsOf(access) {
    const on = (list) => [...list.values()].filter((p) => p.state !== 'disconnected'), keyboards = new Set(on(access.inputs).map((p) => family(p.name))), best = new Map();
    for (const p of on(access.outputs)) { const f = family(p.name), had = best.get(f); if (keyboards.has(f) && (!had || (SIDE_PORT.test(had.name) && !SIDE_PORT.test(p.name)))) best.set(f, p); }
    return [...best.values()];
  }

  // o.now()     the sound engine's time in seconds
  // o.clock()   the song's clock (player.clock()), or null before there is one
  function create(o) {
    let access = null, timer = null, sent = null, startDue = false, lastAt = 0, gaps = [];      // sent = the last tick's number, counted from Play
    const send = (msg, at) => { for (const p of portsOf(access)) { try { p.send(msg, at); } catch (e) { /* unplugged this instant */ } } };
    // The sound engine's time as the computer's own (what MIDI wants), in ms. The engine's time moves in small jumps, so the
    // smallest gap of the last moments is the true one (only moments: on a busy machine the engine's time slips behind). Not corrected for the speakers' delay, on purpose: the notes that come back
    // go through that same delay, so they land with the band.
    function gap() { gaps.push(performance.now() - o.now() * 1000); if (gaps.length > 6) gaps.shift(); return Math.min(...gaps); }
    function look() {
      const c = o.clock();
      if (!c || !c.playing) { if (sent !== null) { send(STOP, Math.max(performance.now(), lastAt)); sent = null; } return; }
      if (sent === null) gaps = [];
      const len = 60000 / c.bpm / 4 / PER_STEP, zero = c.t * 1000 + gap() - c.step * PER_STEP * len;      // when tick 0 fell, at today's tempo
      const until = Math.floor((performance.now() + AHEAD - zero) / len);
      // Play, a keyboard plugged in mid-song, or the page was asleep: carry on from here, and say Start on the next bar line.
      if (sent === null || until < sent - LOST || until - sent > LOST) { sent = Math.max(-1, Math.ceil((performance.now() - zero) / len) - 1); startDue = true; }
      while (sent < until) {
        sent++; const at = lastAt = Math.max(performance.now(), lastAt, zero + sent * len);
        if (startDue && sent % PER_BAR === 0) { send(START, at); startDue = false; }
        send(TICK, at);
      }
    }
    return {
      async connect() {                          // the page already has Chrome's yes, so this asks nothing
        startDue = true;                         // a keyboard plugged in mid-song needs its own Start, or it plays in time but off the beat
        if (access || !navigator.requestMIDIAccess) return;
        try { access = await navigator.requestMIDIAccess(); } catch (e) { return; }
        if (!timer) timer = setInterval(look, EVERY);
      },
      ports: () => (access ? portsOf(access).map((p) => p.name) : []),
    };
  }
  global.MidiClock = { create };
})(window);
