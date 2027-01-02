// midi-in.js — listens to a MIDI keyboard. The one place in the app that talks to Chrome about MIDI.
//
// It makes no sound and draws nothing: it turns what the keyboard sends into plain calls. Used by js/piano.js (the
// Mixer, Party, the piano coach, the DJ deck), js/play-keys.js (the Song Room, the phone app) and home.html.
// Chrome asks permission once for the whole site, so allowing it on one page lets every page connect by itself.
//
//   const m = MidiIn.create({
//     onNote(midi, vel), onNoteOff(midi)     a key went down (vel 0.15..1) or up
//     onPedal(on)                            the sustain pedal (controller 64)
//     onPad(n, vel, bank)                    a drum pad: n = 0..7, bank = 0 (A) or 1 (B). Left out: pads count as keys
//     onPadPress(n, x, bank), onPadUp(n, bank)   how hard a held pad is pressed (0..1), and its let-go
//     onBend(x)                              the pitch strip, -1 .. 0 (let go) .. +1
//     onControl(cc, value 0..1)              knobs, sliders and the mod wheel, by controller number
//     onUnplug()                             a keyboard was pulled out, or another music page took it: let go of everything it held
//     onKeysOnDrums()                        the piano keys arrive on the drum pads' channel (see below); called on every such key
//     onTurn(mine)                           another music page took the keyboard (false), or this page has it back (true)
//     onDevices(names)                       the keyboards connected right now (also called when that changes)
//   });
//   await m.connect(quiet)   quiet = true: only when Chrome already allowed MIDI, so it never opens a pop-up and can run
//                            on load. Returns { ok, names, message }. Keyboards plugged in later connect by themselves.
//   MidiIn.supported()       false in Safari and on an iPhone or iPad: they have no MIDI
(function (global) {
  'use strict';
  const PAD_CHANNEL = 9, PAD_FIRST = 36;         // pads send on MIDI channel 10 (counted from 0 here), pad 1 = note 36 (MiniLab 3, measured 2026-12-25)
  const supported = () => typeof navigator !== 'undefined' && !!navigator.requestMIDIAccess;

  // Chrome gives the keyboard to every open page at once, so two music pages would both play each key. The page you looked
  // at last has it: it tells the others, and they let go of what they held (as if it was unplugged).
  const readers = []; let hasKeyboard = true, line = null;
  try { line = new BroadcastChannel('music.midi'); } catch (e) { /* every page plays, as before */ }
  const turn = (mine) => { if (hasKeyboard === mine) return; hasKeyboard = mine; for (const h of readers) { if (!mine && h.onUnplug) h.onUnplug(); if (h.onTurn) h.onTurn(mine); } };
  const claim = () => { if (!readers.length) return; turn(true); if (line) line.postMessage('mine'); };
  if (line) line.onmessage = () => { if (readers.length) turn(false); };
  // Two windows side by side: this one can lose the keyboard while it is still in front, and then no "focus" ever comes. So using the page takes it back.
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { if (!hasKeyboard) claim(); }, true);
  global.addEventListener('focus', claim); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') claim(); });

  function create(h) {
    let access = null, stuck = false; const asKeys = new Set();      // stuck = the piano keys are on the pads' channel; asKeys = the notes on it now held as keys
    async function connect(quiet) {
      if (!supported()) return { ok: false, message: 'This browser has no MIDI support. Use Chrome or Edge (Safari cannot do MIDI).' };
      if (quiet) {
        try { const p = await navigator.permissions.query({ name: 'midi' }); if (p.state !== 'granted') return { ok: false, quiet: true, message: '' }; }
        catch (e) { return { ok: false, quiet: true, message: '' }; }
      }
      if (!access) {
        try { access = await navigator.requestMIDIAccess(); } catch (err) { return { ok: false, message: 'MIDI was not allowed (' + err.name + '). Click the lock by the address bar to allow it.' }; }
        access.onstatechange = (e) => { if (h.onUnplug && e && e.port && e.port.type !== 'output' && e.port.state === 'disconnected') h.onUnplug(); const n = hook(); if (h.onDevices) h.onDevices(n); };
      }
      if (!readers.includes(h)) readers.push(h);
      const names = hook(); if (document.visibilityState === 'visible') claim();
      if (h.onDevices) h.onDevices(names);
      return { ok: true, names, message: names.length ? 'Connected: ' + names.join(', ') : 'MIDI allowed. No keyboard found yet: plug it in by USB and it connects by itself.' };
    }
    function hook() {
      const names = [];
      access.inputs.forEach((inp) => { if (inp.state === 'disconnected') return; inp.onmidimessage = onMIDI; names.push(inp.name); });
      return names;
    }
    function onMIDI(msg) {
      if (!hasKeyboard) return;
      const [status, d1, d2] = msg.data, type = status & 0xf0;
      // On a MiniLab 3, Shift + a piano key picks the keys' channel, so one slip puts them on the pads' channel (it happened,
      // 2026-12-29: the piano had "turned into a drum"). The 16 pads only send notes 36 to 51, so any other note is a key: play it, and say so. From then on 48 to 51, the
      // keyboard's four lowest keys, are keys too (not effects), until a key arrives on its own channel again.
      const drums = (status & 0x0f) === PAD_CHANNEL, press = type === 0x90 && d2 > 0, lift = type === 0x80 || (type === 0x90 && !d2);
      if (press && !drums) stuck = false;
      if (press && drums && (d1 < PAD_FIRST || d1 >= PAD_FIRST + 16)) stuck = true;
      const isPad = lift ? !asKeys.has(d1) : d1 >= PAD_FIRST && d1 < PAD_FIRST + (stuck ? 12 : 16);
      if (h.onPad && drums) { if (lift) asKeys.delete(d1); else if (press && !isPad) { asKeys.add(d1); if (h.onKeysOnDrums) h.onKeysOnDrums(); } }
      if (h.onPad && drums && isPad && (type === 0x90 || type === 0x80 || type === 0xa0)) {
        const n = (d1 - PAD_FIRST) % 8, bank = d1 >= PAD_FIRST + 8 ? 1 : 0;
        // Light taps on real pads arrive very quiet (7 to 23 of 127), so the curve lifts them: 7 -> 0.50, 23 -> 0.63, 127 -> 1.
        if (type === 0x90 && d2 > 0) h.onPad(n, 0.35 + 0.65 * Math.sqrt(d2 / 127), bank);
        else if (type === 0xa0) { if (h.onPadPress) h.onPadPress(n, d2 / 127, bank); }
        else if (h.onPadUp) h.onPadUp(n, bank);
        return;
      }
      if (type === 0x90 && d2 > 0) { if (h.onNote) h.onNote(d1, Math.max(0.15, d2 / 127)); }
      else if (type === 0x80 || (type === 0x90 && d2 === 0)) { if (h.onNoteOff) h.onNoteOff(d1); }
      else if (type === 0xb0 && d1 === 64) { if (h.onPedal) h.onPedal(d2 >= 64); }                                // sustain pedal
      else if (type === 0xe0 && h.onBend) { const x = d1 + d2 * 128 - 8192; h.onBend(x < 0 ? x / 8192 : x / 8191); }   // pitch strip (two 7-bit halves, middle = 8192)
      else if (type === 0xb0 && h.onControl) h.onControl(d1, d2 / 127);                                           // knobs, sliders, mod wheel
    }
    return { connect };
  }

  const KEYS_ON_DRUMS = 'Your piano keys are on the drum channel (Shift + a key does that), so the lowest ones may play drums. To undo it, hold Shift and press the lowest F. If this message comes back when you play, try the next key up.';

  global.MidiIn = { create, supported, KEYS_ON_DRUMS };
})(window);
