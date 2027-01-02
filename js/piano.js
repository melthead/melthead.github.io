// piano.js — your hands. Three ways to play over the music (the electric piano, or whatever band.setLive picked):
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
  // opts.touch(vel, midi) can change how hard a MIDI key counts (0.15..1), before the note plays
  // opts.onNote(midi, vel, source) / opts.onNoteOff(midi, source) are told about each note you start and stop
  // (source says where it came from: 'key:a', 'ptr:1' or 'midi:60'); opts.onControl(cc, value 0..1) about knobs,
  // sliders and the mod wheel (MIDI controller numbers; the sustain pedal, 64, is handled here).
  // opts.onPad(n, vel, bank) is told about hits on a MIDI keyboard's drum pads: n = 0..7, bank = 0 (A) or 1 (B). Without
  // it the pads play piano notes, as any other key. opts.onPadPress(n, x, bank) follows how hard a held pad is pressed
  // (x = 0..1), opts.onPadUp(n, bank) says it was let go, opts.onLetGo() that everything held should end. opts.canHear(): false = the
  // page is still silent, so a MIDI key is dropped. opts.onMIDITurn(mine): another music page took the keyboard, or this one has it back.
  // opts.onBend(x) is told about the pitch strip: x = -1 (all the way down) .. 0 (let go) .. +1 (all the way up).
  // opts.noKeys: the computer's own keys play nothing (a page where you type or dictate while you play).
  // opts.place(midi, taken): which note a pressed key really plays (taken = the notes your other fingers hold). Without it a key
  // plays itself, or its neighbour with setSnap on.
  // opts.minBlack: black keys at least this many px wide (for thumbs on a narrow screen).
  function createPiano(el, opts) {
    let LOW = opts.low || LOW_DEFAULT, HIGH = opts.high || HIGH_DEFAULT;   // opts.low / opts.high: a narrower keyboard (the piano coach on a phone shows two octaves)
    const st = { octave: 0, snap: false, scale: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], harmony: null, five: [], home: null, sounding: new Map(), under: new Map(), keyEls: {}, pedal: false };

    // ---------- draw the keys ----------
    function draw() {
      const whites = []; for (let m = LOW; m <= HIGH; m++) if (!IS_BLACK[m % 12]) whites.push(m);
      const w = 100 / whites.length;
      el.innerHTML = ''; st.keyEls = {};
      whites.forEach((m, i) => {
        const k = document.createElement('div'); k.className = 'wk'; k.dataset.midi = m; k.style.left = i * w + '%'; k.style.width = w + '%';
        if (m % 12 === 0) { const lab = document.createElement('span'); lab.textContent = 'C' + (m / 12 - 1); k.appendChild(lab); }
        el.appendChild(k); st.keyEls[m] = k;
        if (m + 1 <= HIGH && IS_BLACK[(m + 1) % 12]) {
          const b = document.createElement('div'); b.className = 'bk'; b.dataset.midi = m + 1; b.style.left = (i + 1) * w - w * 0.3 + '%'; b.style.width = w * 0.6 + '%';
          if (opts.minBlack) {                       // wider, still centred on the line between its two white keys
            const wide = 'max(' + w * 0.6 + '%, ' + opts.minBlack + 'px)';
            b.style.width = wide; b.style.left = 'calc(' + (i + 1) * w + '% - ' + wide + ' / 2)';
          }
          el.appendChild(b); st.keyEls[m + 1] = b;
        }
      });
    }
    draw();

    // ---------- playing notes ----------
    // Each finger/key/MIDI note is a "source". We remember which note each source started, so letting go stops the right one.
    function snapToKey(midi, source) {
      if (opts.place) return opts.place(midi, [...st.sounding].filter(([s]) => s !== source).map(([, m]) => m));
      if (!st.snap) return midi;
      for (const d of [0, -1, 1, -2, 2]) if (st.scale.includes(((midi + d) % 12 + 12) % 12)) return midi + d;
      return midi;
    }
    function noteOn(source, midi, vel) {
      if (st.sounding.has(source)) noteOff(source);
      st.under.set(source, midi); midi = snapToKey(midi, source); st.sounding.set(source, midi);
      opts.getBand().pianoOn(midi, vel);
      if (st.keyEls[midi]) st.keyEls[midi].classList.add('on');
      if (opts.onNote) opts.onNote(midi, vel, source);
    }
    function noteOff(source) {
      if (!st.sounding.has(source)) return;
      const midi = st.sounding.get(source); st.sounding.delete(source); st.under.delete(source);
      if (opts.onNoteOff) opts.onNoteOff(midi, source);
      if ([...st.sounding.values()].includes(midi)) return;        // another finger still holds this note
      opts.getBand().pianoOff(midi);
      if (st.keyEls[midi]) st.keyEls[midi].classList.remove('on');
    }

    function pedal(on) { st.pedal = on; opts.getBand().setSustain(on); if (opts.onSustain) opts.onSustain(on); }
    // Let go of everything a source kind holds ('' = all of them), and of the pedal: a sax rings for as long as its key is down.
    function letGo(kind) { for (const s of [...st.sounding.keys()]) if (s.startsWith(kind)) noteOff(s); if (st.pedal) pedal(false); if (opts.onLetGo) opts.onLetGo(); }

    // ---------- 1. computer keys ----------
    const typing = (e) => { const t = e.target; return t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type === 'text')); };
    if (!opts.noKeys) document.addEventListener('keydown', (e) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); if (!e.repeat) pedal(true); return; }
      if (e.repeat) return;
      if (k === 'z') { st.octave = Math.max(-2, st.octave - 1); if (opts.onOctave) opts.onOctave(st.octave); return; }
      if (k === 'x') { st.octave = Math.min(2, st.octave + 1); if (opts.onOctave) opts.onOctave(st.octave); return; }
      if (k in KEYMAP) noteOn('key:' + k, 60 + KEYMAP[k] + 12 * st.octave, 0.8);
    });
    if (!opts.noKeys) document.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      if (k === ' ') { if (st.pedal) pedal(false); return; }
      if (k in KEYMAP) noteOff('key:' + k);
    });
    const releaseAll = () => letGo('');
    window.addEventListener('blur', releaseAll);   // no stuck notes when you switch windows

    // ---------- 2. on-screen keys (press, slide, release) ----------
    const midiAt = (e) => { const t = document.elementFromPoint(e.clientX, e.clientY); return t && t.dataset && t.dataset.midi && el.contains(t) ? +t.dataset.midi : null; };
    el.addEventListener('pointerdown', (e) => { const m = midiAt(e); if (m === null) return; e.preventDefault(); el.setPointerCapture(e.pointerId); noteOn('ptr:' + e.pointerId, m, 0.8); });
    el.addEventListener('pointermove', (e) => {
      const src = 'ptr:' + e.pointerId; if (!st.sounding.has(src) && !(e.buttons & 1)) return;
      const m = midiAt(e); if (m === null || m === st.under.get(src)) return;      // still on the same key: a new chord must not strike it again
      if (snapToKey(m, src) !== st.sounding.get(src)) noteOn(src, m, 0.75); else st.under.set(src, m);
    });
    const lift = (e) => noteOff('ptr:' + e.pointerId);
    el.addEventListener('pointerup', lift); el.addEventListener('pointercancel', lift);

    // ---------- 3. MIDI keyboard (js/midi-in.js) ----------
    // connectMIDI(quiet): quiet = true only connects if Chrome already allowed MIDI (no permission pop-up), so the
    // page can call it on load.
    const midiIn = global.MidiIn.create({
      onNote: (n, vel) => { if (!opts.canHear || opts.canHear()) noteOn('midi:' + n, n, opts.touch ? opts.touch(vel, n) : vel); }, onNoteOff: (n) => noteOff('midi:' + n), onPedal: pedal,
      onUnplug: () => letGo('midi:'),                                 // its key-ups will never come
      onPad: opts.onPad, onPadPress: opts.onPadPress, onPadUp: opts.onPadUp, onBend: opts.onBend, onControl: opts.onControl, onDevices: opts.onMIDIDevices, onTurn: opts.onMIDITurn, onKeysOnDrums: opts.onKeysOnDrums,
    });
    const connectMIDI = midiIn.connect;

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

    // Light the keys that fit (also used after a redraw).
    function light() {
      if (!st.harmony) return;
      for (const m in st.keyEls) { const pc = m % 12, k = st.keyEls[m]; k.classList.toggle('fits', st.scale.includes(pc)); k.classList.toggle('chord', st.harmony.includes(pc)); k.classList.toggle('five', st.five.includes(pc)); k.classList.toggle('home', pc === st.home); }
    }

    return {
      connectMIDI,
      press: (m, vel) => noteOn('midi:' + m, m, vel), lift: (m) => noteOff('midi:' + m),      // a key of a keyboard that another file listens to (js/play-keys.js)
      flash,
      holding: () => st.sounding.size > 0 || st.pedal,               // is one of your notes down (or kept by the pedal)?
      releaseAll,
      // another range of keys: held notes are let go first, and the lit keys stay lit
      setRange(low, high) { releaseAll(); LOW = low; HIGH = high; draw(); light(); },
      setSnap(on) { st.snap = on; },
      // scale / chord = lists of note numbers 0..11 (0 = C). Lights the keys that fit.
      // five = the five safest notes to play, the first of them the home note: marked too, for a page that wants to show them.
      setHarmony(scale, chord, five) { st.scale = scale; st.harmony = chord; st.five = five || []; st.home = five ? five[0] : null; light(); },
    };
  }

  global.Piano = { createPiano };
})(window);
