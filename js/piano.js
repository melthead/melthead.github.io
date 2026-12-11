// piano.js — your hands. Three ways to play the electric piano over the music:
//   1. computer keys:   A W S E D F T G Y H U J K O L P ;   (white keys on the middle row, black keys above)
//                       Z / X = octave down / up,  Space = sustain pedal
//   2. the on-screen keys (mouse or trackpad; you can slide across them)
//   3. a MIDI keyboard (press "Connect MIDI keyboard"; Chrome asks your permission once, and after that the page
//      connects by itself, including when you plug the keyboard in later)
//
// The "key helper" lights the notes that fit the current key, and lights the current chord's notes brighter.
(function (global) {
  'use strict';
  const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16 };
  const LOW_DEFAULT = 48, HIGH_DEFAULT = 83;     // on-screen range: C3 to B5 (three octaves), unless the page asks for another
  const IS_BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];

  // opts.getBand() returns the band (creating the sound engine on first use).
  // opts.onNote(midi, vel, source) / opts.onNoteOff(midi, source) are told about each note you start and stop
  // (source says where it came from: 'key:a', 'ptr:1' or 'midi:60'); opts.onControl(cc, value 0..1) about knobs,
  // sliders and the mod wheel (MIDI controller numbers; the sustain pedal, 64, is handled here).
  function createPiano(el, opts) {
    const LOW = opts.low || LOW_DEFAULT, HIGH = opts.high || HIGH_DEFAULT;   // opts.low / opts.high: a narrower keyboard (the piano coach on a phone shows two octaves)
    const st = { octave: 0, snap: false, scale: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], sounding: new Map(), keyEls: {} };

    // ---------- draw the keys ----------
    const whites = []; for (let m = LOW; m <= HIGH; m++) if (!IS_BLACK[m % 12]) whites.push(m);
    const w = 100 / whites.length;
    el.innerHTML = '';
    whites.forEach((m, i) => {
      const k = document.createElement('div'); k.className = 'wk'; k.dataset.midi = m; k.style.left = i * w + '%'; k.style.width = w + '%';
      if (m % 12 === 0) { const lab = document.createElement('span'); lab.textContent = 'C' + (m / 12 - 1); k.appendChild(lab); }
      el.appendChild(k); st.keyEls[m] = k;
      if (m + 1 <= HIGH && IS_BLACK[(m + 1) % 12]) {
        const b = document.createElement('div'); b.className = 'bk'; b.dataset.midi = m + 1; b.style.left = (i + 1) * w - w * 0.3 + '%'; b.style.width = w * 0.6 + '%';
        el.appendChild(b); st.keyEls[m + 1] = b;
      }
    });

    // ---------- playing notes ----------
    // Each finger/key/MIDI note is a "source". We remember which note each source started, so letting go stops the right one.
    function snapToKey(midi) {
      if (!st.snap) return midi;
      for (const d of [0, -1, 1, -2, 2]) if (st.scale.includes(((midi + d) % 12 + 12) % 12)) return midi + d;
      return midi;
    }
    function noteOn(source, midi, vel) {
      if (st.sounding.has(source)) noteOff(source);
      midi = snapToKey(midi); st.sounding.set(source, midi);
      opts.getBand().pianoOn(midi, vel);
      if (st.keyEls[midi]) st.keyEls[midi].classList.add('on');
      if (opts.onNote) opts.onNote(midi, vel, source);
    }
    function noteOff(source) {
      if (!st.sounding.has(source)) return;
      const midi = st.sounding.get(source); st.sounding.delete(source);
      if (opts.onNoteOff) opts.onNoteOff(midi, source);
      if ([...st.sounding.values()].includes(midi)) return;        // another finger still holds this note
      opts.getBand().pianoOff(midi);
      if (st.keyEls[midi]) st.keyEls[midi].classList.remove('on');
    }

    // ---------- 1. computer keys ----------
    const typing = (e) => { const t = e.target; return t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type === 'text')); };
    document.addEventListener('keydown', (e) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); if (!e.repeat) { opts.getBand().setSustain(true); if (opts.onSustain) opts.onSustain(true); } return; }
      if (e.repeat) return;
      if (k === 'z') { st.octave = Math.max(-2, st.octave - 1); if (opts.onOctave) opts.onOctave(st.octave); return; }
      if (k === 'x') { st.octave = Math.min(2, st.octave + 1); if (opts.onOctave) opts.onOctave(st.octave); return; }
      if (k in KEYMAP) noteOn('key:' + k, 60 + KEYMAP[k] + 12 * st.octave, 0.8);
    });
    document.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      if (k === ' ') { opts.getBand().setSustain(false); if (opts.onSustain) opts.onSustain(false); return; }
      if (k in KEYMAP) noteOff('key:' + k);
    });
    window.addEventListener('blur', () => { for (const s of [...st.sounding.keys()]) noteOff(s); });   // no stuck notes when you switch windows

    // ---------- 2. on-screen keys (press, slide, release) ----------
    const midiAt = (e) => { const t = document.elementFromPoint(e.clientX, e.clientY); return t && t.dataset && t.dataset.midi && el.contains(t) ? +t.dataset.midi : null; };
    el.addEventListener('pointerdown', (e) => { const m = midiAt(e); if (m === null) return; e.preventDefault(); el.setPointerCapture(e.pointerId); noteOn('ptr:' + e.pointerId, m, 0.8); });
    el.addEventListener('pointermove', (e) => {
      const src = 'ptr:' + e.pointerId; if (!st.sounding.has(src) && !(e.buttons & 1)) return;
      const m = midiAt(e); if (m !== null && snapToKey(m) !== st.sounding.get(src)) noteOn(src, m, 0.75);
    });
    const lift = (e) => noteOff('ptr:' + e.pointerId);
    el.addEventListener('pointerup', lift); el.addEventListener('pointercancel', lift);

    // ---------- 3. MIDI keyboard ----------
    // connectMIDI(quiet): quiet = true only connects if Chrome already allowed MIDI (no permission pop-up), so the
    // page can call it on load. Keyboards plugged in later are picked up by onstatechange.
    let access = null;
    async function connectMIDI(quiet) {
      if (!navigator.requestMIDIAccess) return { ok: false, message: 'This browser has no MIDI support. Use Chrome or Edge (Safari cannot do MIDI).' };
      if (quiet) {
        try { const p = await navigator.permissions.query({ name: 'midi' }); if (p.state !== 'granted') return { ok: false, quiet: true, message: '' }; }
        catch (e) { return { ok: false, quiet: true, message: '' }; }
      }
      if (!access) {
        try { access = await navigator.requestMIDIAccess(); } catch (err) { return { ok: false, message: 'MIDI was not allowed (' + err.name + '). Click the lock by the address bar to allow it.' }; }
        access.onstatechange = () => { const n = hook(); if (opts.onMIDIDevices) opts.onMIDIDevices(n); };
      }
      const names = hook();
      if (opts.onMIDIDevices) opts.onMIDIDevices(names);
      return { ok: true, names, message: names.length ? 'Connected: ' + names.join(', ') : 'MIDI allowed. No keyboard found yet: plug it in by USB and it connects by itself.' };
    }
    function hook() {
      const names = [];
      access.inputs.forEach((inp) => { if (inp.state === 'disconnected') return; inp.onmidimessage = onMIDI; names.push(inp.name); });
      return names;
    }
    function onMIDI(msg) {
      const [status, d1, d2] = msg.data, type = status & 0xf0;
      if (type === 0x90 && d2 > 0) noteOn('midi:' + d1, d1, Math.max(0.15, d2 / 127));
      else if (type === 0x80 || (type === 0x90 && d2 === 0)) noteOff('midi:' + d1);
      else if (type === 0xb0 && d1 === 64) { opts.getBand().setSustain(d2 >= 64); if (opts.onSustain) opts.onSustain(d2 >= 64); }   // sustain pedal
      else if (type === 0xb0 && opts.onControl) opts.onControl(d1, d2 / 127);                                                       // knobs, sliders, mod wheel
    }

    // ---------- show the band's notes (added for the DJ deck page) ----------
    // flash(midi, ms): briefly mark a key the band is playing, with the CSS class "band".
    // It only changes how the key looks; it plays nothing and never touches your own notes.
    const flashTimers = {};
    function flash(midi, ms) {
      const k = st.keyEls[midi]; if (!k) return;                    // outside the three octaves on screen
      k.classList.add('band');
      clearTimeout(flashTimers[midi]);
      flashTimers[midi] = setTimeout(() => k.classList.remove('band'), ms || 180);
    }

    return {
      connectMIDI,
      flash,
      setSnap(on) { st.snap = on; },
      // scale / chord = lists of note numbers 0..11 (0 = C). Lights the keys that fit.
      setHarmony(scale, chord) {
        st.scale = scale;
        for (const m in st.keyEls) { const pc = m % 12, k = st.keyEls[m]; k.classList.toggle('fits', scale.includes(pc)); k.classList.toggle('chord', chord.includes(pc)); }
      },
    };
  }

  global.Piano = { createPiano };
})(window);
