// play-keys.js — "play along": the Connect button, the row of instruments and the take-over, the same in every room.
//
// It joins three things: a MIDI keyboard (js/midi-in.js), the piano on the page (js/pads.js) and the sound
// (js/phone-audio.js). It draws no piano itself. Pages that use it: songs.html and phone.html.
//
// TAKING OVER: pick Sax and your notes play a sax. From your first note the song's own sax is quiet, so there is one sax
// and it is you. Pick it again and the song has it back, and you are on the piano. The piano takes nothing over by
// itself; "Quiet the song's piano" does that when you want its part.
//
//   const keys = PlayKeys.create({
//     buttons: [elements],        // the Connect buttons (top left); this file writes their text
//     picker: el, msg: el,        // where the instruments go, and the one line that says what is happening
//     ensureStarted() { ... },    // build the sound engine THE PAGE'S way, with a song loaded. Called from a tap only.
//                                 // (Never PhoneAudio.start() from here: on the phone app that would leave no song in it.)
//     onKey(midi) { ... },        // optional: true = the page used this key itself (the Notes view), so it plays nothing
//     onPad(n, vel) { ... },      // optional: true = the page used this drum pad itself, so it plays no drum
//     onControl(cc, value), onPick(id)   // optional: a knob moved (0..1); your keys play another sound now
//     onOpen(first) { ... },      // a Connect button was tapped: show the piano (first = this tap is asking for MIDI or for sound: never hide it)
//     onConnect() { ... },        // optional: a keyboard is here now, also when it connected by itself on load
//   });
//   Pads.mount(el, { onNote: keys.onNote, ... }) then keys.attach(pads)
//   keys.pick(id)                 'piano' | 'sax' | 'bass' | 'kick'; the one you have, again = give it back
//   keys.take(layer)              play one of the song's own instruments yourself ('sax', 'bass', 'kick', 'keys'); again = give it back
//   keys.rest()                   the song has its instrument back until your next note (you still have the sound on your keys)
//   keys.tell(text)               show this on the line that says what is happening
//   keys.state()                  { sound, taken: [layers], names, waiting } for the checks
(function (global) {
  'use strict';
  // layer: the song's own copy. one: this sound plays one note at a time (see pads.setSound).
  const SOUNDS = [
    { id: 'piano', label: 'Piano', layer: null },
    { id: 'sax', label: 'Sax', layer: 'sax', one: 'top' },
    { id: 'bass', label: 'Bass', layer: 'bass', one: 'low' },
    { id: 'kick', label: 'Kick', layer: 'kick', one: 'low', snap: false },
  ];
  const KEYS = 'keys';                                     // the song's own piano

  function create(o) {
    const A = global.PhoneAudio, supported = global.MidiIn.supported();
    let pads = null, sound = SOUNDS[0], names = [], away = false, playing = false, quietKeys = false, waiting = false, news = '';
    const wanted = () => (sound.layer ? [sound.layer] : quietKeys ? [KEYS] : []);
    const short = (n) => (n.length > 16 ? n.slice(0, 15).trim() + '…' : n);

    // ---------- what is on screen ----------
    const chips = {};
    for (const s of SOUNDS) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'pill'; b.dataset.sound = s.id; b.textContent = s.label;
      b.addEventListener('click', () => pick(s.id)); o.picker.appendChild(b); chips[s.id] = b;
    }
    const quiet = document.createElement('button'); quiet.type = 'button'; quiet.className = 'pill'; quiet.dataset.quiet = KEYS; quiet.textContent = "Quiet the song's piano";
    const quietPiano = () => { quietKeys = !quietKeys; playing = quietKeys; news = ''; apply(); if (o.onPick) o.onPick(sound.id); };
    quiet.addEventListener('click', quietPiano);
    o.picker.appendChild(quiet);

    function line() {
      if (away && names.length) return 'Another music page has your keyboard. Tap here to take it back.';
      if (waiting) return 'Your keyboard is connected. Tap once on this page to hear it.';
      if (news) return news;
      if (sound.layer) return playing ? 'You have the ' + sound.label.toLowerCase() + '. Tap ' + sound.label + ' again to give it back.' : 'Play a note and the ' + sound.label.toLowerCase() + ' is yours.';
      return quietKeys ? 'The song\'s piano is quiet. You are the piano.' : 'You play piano along with the song.';
    }
    function paint() {
      const on = names.length > 0;
      for (const b of o.buttons) {
        const icon = b.dataset.short === 'true';             // a round button with only a picture: its words are for a screen reader
        const text = waiting ? 'Tap to hear your keyboard' : on ? short(names[0]) : supported ? 'Connect keyboard' : 'Piano';
        b.classList.toggle('on', on); b.classList.toggle('gold', waiting);
        if (icon) b.setAttribute('aria-label', text); else if (b.textContent !== text) b.textContent = text;
      }
      for (const id in chips) { chips[id].classList.toggle('gold', id === sound.id); chips[id].setAttribute('aria-pressed', String(id === sound.id)); }
      quiet.hidden = !!sound.layer; quiet.classList.toggle('gold', quietKeys); quiet.setAttribute('aria-pressed', String(quietKeys));
      const t = line(); if (o.msg.textContent !== t) o.msg.textContent = t;
    }

    // ---------- taking over ----------
    function apply() { A.setMute('yours', playing ? wanted() : null); paint(); }
    function pick(id) {
      const next = SOUNDS.find((s) => s.id === id); if (!next) return;
      sound = next === sound ? SOUNDS[0] : next; quietKeys = false; playing = false; news = '';
      if (pads) pads.setSound({ one: sound.one, snap: sound.snap });      // lets every held note go first
      A.setLive(sound.id); followBass(); apply(); if (o.onPick) o.onPick(sound.id);
    }
    // The same by the song's own name for it, for the "Play it yourself" buttons of the Song Room.
    const soundOf = (layer) => SOUNDS.find((s) => s.layer === layer);
    const canTake = (layer) => layer === KEYS || !!soundOf(layer), has = (layer) => (layer === KEYS ? quietKeys : sound.layer === layer);
    function take(layer) { if (layer === KEYS) { if (sound.layer) pick('piano'); quietPiano(); } else if (soundOf(layer)) pick(soundOf(layer).id); }
    function onNote() { if (!playing && wanted().length) { playing = true; news = ''; apply(); } }
    // Your bass is the song's kind of bass (an amapiano song has the log drum).
    function followBass() { const e = A.get(), s = e && e.player.state.A; if (s) A.setLiveBass(s.bassType); }
    A.on((e) => { if (e.type === 'song' || e.type === 'bar') followBass(); });

    // ---------- the MIDI keyboard ----------
    // A key press on a MIDI keyboard may not switch a page's sound on; only a tap may. So until the first tap we say so.
    const ready = () => { if (A.started() && A.get().ctx.state === 'running') { if (waiting) { waiting = false; paint(); } return true; } if (!waiting) { waiting = true; paint(); } return false; };
    const midi = global.MidiIn.create({
      // Sax and bass: light and hard presses are closer together, as in the Mixer (js/app.js, touchOf; listener, 2026-12-30: "more even").
      onNote: (m, vel) => { if (o.onKey && o.onKey(m)) return; if (ready() && pads) pads.press(m, sound.id === 'sax' || sound.id === 'bass' ? Math.pow(vel, 0.35) : vel); },
      onNoteOff: (m) => { if (pads) pads.lift(m); },
      onPedal: (on) => A.setSustain(on), onBend: (x) => A.bend(x), onControl: o.onControl,
      onPad: (n, vel) => { if (o.onPad && o.onPad(n, vel)) return; if (ready()) A.drum(n, vel); },
      onUnplug: () => { if (pads) pads.releaseAll(); A.setSustain(false); A.bend(0); },
      onKeysOnDrums: () => { news = global.MidiIn.KEYS_ON_DRUMS; paint(); },
      onTurn: (mine) => { away = !mine; paint(); },
      onDevices: (list) => { const was = names.length; names = list; if (!list.length) waiting = false; news = list.length ? '' : was ? 'Keyboard unplugged. Plug it in again and it connects by itself.' : 'No keyboard found yet. Plug it in by USB and it connects by itself.'; paint(); if (list.length && !was && o.onConnect) o.onConnect(); },
    });
    midi.connect(true);                                    // allowed before, on any page of this site: no pop-up
    // The page went away or the window lost focus: a pedal-up may never arrive. (js/pads.js lets the notes go.)
    global.addEventListener('blur', () => A.setSustain(false));
    // Any tap that starts the sound also clears "Tap once".
    document.addEventListener('click', () => { if (waiting) { A.resume(); setTimeout(ready, 120); } });

    async function tapped() {
      const silent = waiting; o.ensureStarted(); A.resume(); waiting = false; followBass();
      const first = supported && !names.length; if (o.onOpen) o.onOpen(first || silent);
      if (first) { news = 'Asking for your keyboard…'; paint(); const r = await midi.connect(); if (!r.ok) news = r.message; }
      paint();
    }
    for (const b of o.buttons) b.addEventListener('click', tapped);
    paint();

    return {
      attach(p) { pads = p; if (pads) pads.setSound({ one: sound.one, snap: sound.snap }); },
      onNote, pick, take, canTake, has, rest() { if (playing && !quietKeys) { playing = false; apply(); } }, tell(text) { news = text; paint(); }, giveBack() { if (sound.layer || quietKeys) { quietKeys = false; if (sound.layer) pick(sound.id); else { playing = false; apply(); } } },
      connected: () => names.length > 0,
      state: () => ({ sound: sound.id, taken: A.muteOf('yours') || [], names: names.slice(), waiting }),
    };
  }

  global.PlayKeys = { create, SOUNDS };
})(window);
