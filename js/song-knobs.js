// song-knobs.js — the knobs of an Arturia MiniLab 3 in the Song Room (songs.html), and the sliders for your own sound.
//
// The piano itself is js/pads.js, and picking or taking over an instrument is js/play-keys.js. This file adds:
//   big dial   turn: pick one of the song's instruments · click: switch it on or off
//   sliders    1 its volume · 2 its tone · 3 its space (room echo) · 4 your own volume
//   dials 1-4  the sound on your keys: Brightness, Body, Loudness, Start      right strip: feel (vibrato, shimmer, growl)
// The song's knobs go through the same functions as the page's own sliders, so Undo and "As made" work on them.
// Two kinds of sound (listener, 2026-12-30: a sound "may or may not need to apply to every song. We need to be careful of that"):
//   the one ALL songs share: made in the Mixer, kept in 'afroMixer.sounds'. Here only everywhere() changes it.
//   THIS SONG'S OWN sax, bass or kick: what every slider here makes. Kept with the song (js/song-tweaks.js, `sounds`). Your keys play it too.
// The piano is only on your keys, never in a song, so it stays one sound for all.
//
//   const knobs = SongKnobs.create({ room, box, say });     room = window.SongRoom, box = where the sliders go, say(text)
//   knobs.soundFor(code, 'sax')   the sound that instrument has in that song      knobs.everywhere(code, 'sax') -> undo()
//   knobs.dress()   your keys play the sounds of the song that is on (called at every repaint)
//   knobs.control(cc, value 0..1)      a knob moved        knobs.setKind('sax')   your keys play another sound now
(function (global) {
  'use strict';
  const TUNERS = [['bright', 'Brightness', 'dark', 'bright'], ['body', 'Body', 'thin', 'full'], ['loud', 'Loudness', 'quiet', 'loud'], ['start', 'Start', 'soft', 'sharp']];
  const KEY = 'afroMixer.sounds', FULL = 2.5, NORMAL = 1.6;      // your volume: the most it goes to, and what "100%" is
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

  function create({ room: R, box, say }) {
    const A = global.PhoneAudio, T = global.SongTweaks, LIVE = global.Band.LIVE, LABELS = global.Band.LAYER_LABELS;
    const mine = {}; for (const id in LIVE) mine[id] = {};
    let kind = A.live(), picked = null;
    const has = (id, k) => k !== 'start' || !!LIVE[id].start;

    // ---------- your own sound ----------
    // Kept with a fingerprint of the sound they were set for (see js/app.js): a rebuilt sound starts in the middle.
    let prints = null;
    const print = (id) => { try { prints = prints || (A.get() ? A.get().band : global.Band.createBand(new OfflineAudioContext(2, 1, 44100))).soundPrints(); return prints[id]; } catch (e) { return null; } };
    { const { tunes } = global.MySounds.read(print); for (const id in LIVE) { Object.assign(mine[id], tunes[id]); if (Object.keys(mine[id]).length) A.setSound(id, mine[id]); } }
    // The song's own sax, bass and kick wear your sound too, unless you switched that off.
    const sing = (id) => { if (id !== 'piano') { A.setSongSound(id, global.MySounds.inSongs() ? mine[id] : {}); T.resound(); } };      // resound: a song with its own keeps it
    for (const id of global.MySounds.inTheSong(mine)) sing(id);
    function store() {
      const out = {}; for (const id in LIVE) if (global.MySounds.FIELDS.some((k) => mine[id][k])) out[id] = { print: print(id), tune: mine[id] };
      try { localStorage.setItem(KEY, JSON.stringify(out)); } catch (e) { /* still heard, not kept */ }
    }
    // any: also when the song is switched to As made
    function soundFor(c, id, any) { const t = c && R.tweakOf(c), own = t && (any || t.mine) && t.sounds[id]; return own && own.print === print(id) ? own.tune : mine[id]; }
    function setTuner(k, x, l) {
      const id = l || kind, c = song(), v = Math.abs(x) < 0.06 ? 0 : clamp(x, -1, 1);
      if (id !== 'piano') { if (!c) { say('Play a song first: a sound belongs to a song here.'); return; } R.tune.shape(c, id, k, v); }
      else { mine.piano[k] = v; A.setSound('piano', mine.piano); store(); }
      paint();
    }
    const worn = {};
    function dress() { const c = song(); for (const id in LIVE) { const s = soundFor(c, id), k = JSON.stringify(s); if (worn[id] !== k) { worn[id] = k; A.setSound(id, s); } } paint(); }
    // This song's sound becomes the one all songs share. A song that has its own keeps it. Returns the way back.
    function everywhere(c, id) {
      const was = Object.assign({}, mine[id]), own = R.tweakOf(c).sounds[id]; if (!own) return null;
      const share = (tune) => { mine[id] = Object.assign({}, tune); store(); sing(id); };
      share(own.tune); R.tune.shapeAsShared(c, id);
      return () => { share(was); for (const k in own.tune) R.tune.shape(c, id, k, own.tune[k]); };
    }
    function setVolume(v) { A.setPianoVolume(clamp(v, 0, FULL)); paint(); }

    const sliders = {};
    function slider(id, name, min, max, fn) {
      const w = make('label', 'kctl'), top = make('div', 'ends'), num = make('span'), r = make('input');
      r.type = 'range'; r.min = min; r.max = max; r.dataset.control = 'my-' + id; r.setAttribute('aria-label', name);
      r.addEventListener('input', () => fn(+r.value / 100)); top.append(make('b', '', name), num); w.append(top, r); box.appendChild(w); sliders[id] = { w, r, num };
    }
    slider('volume', 'Your volume', 0, FULL * 100, setVolume);
    for (const [k, name] of TUNERS) slider(k, name, -100, 100, (x) => setTuner(k, x));
    const songBtn = make('button', 'btn'); songBtn.type = 'button'; songBtn.dataset.control = 'my-in-songs'; box.appendChild(songBtn);
    songBtn.onclick = () => { const on = !global.MySounds.inSongs(); global.MySounds.setInSongs(on); for (const id of global.MySounds.inTheSong(mine)) sing(id); paint(); say(on ? 'The songs play your sounds.' : 'The songs play as made. Your keys keep your sounds.'); };
    function paint() {
      const on = global.MySounds.inSongs(); songBtn.hidden = !global.MySounds.inTheSong(mine).length; songBtn.textContent = 'In the songs: ' + (on ? 'your sounds' : 'as made'); songBtn.classList.toggle('gold', on); songBtn.setAttribute('aria-pressed', String(on));
      const put = (id, v, words) => { const s = sliders[id]; if (+s.r.value !== v) s.r.value = v; s.num.textContent = words; };
      put('volume', Math.round(A.pianoVolume() * 100), Math.round(A.pianoVolume() / NORMAL * 100) + '%');
      const at = soundFor(song(), kind); for (const [k, , lo, hi] of TUNERS) { const x = at[k] || 0; sliders[k].w.hidden = !has(kind, k); put(k, Math.round(x * 100), x ? Math.round(Math.abs(x) * 100) + '% ' + (x < 0 ? lo : hi) : 'as made'); }
    }

    // ---------- the song's instruments ----------
    const song = () => R.now || R.open;
    function mark(scroll) {
      for (const r of document.querySelectorAll('.trow.picked')) r.classList.remove('picked');
      const r = picked && document.querySelector('.trow[data-layer="' + picked + '"]'); if (!r) return;
      r.classList.add('picked'); if (scroll) r.scrollIntoView({ block: 'nearest' });
    }
    function pickLayer(dir) {
      const c = song(), L = T.LAYERS; if (!c) { say('Play a song first, then pick an instrument with the dial.'); return; }
      if (R.open !== c) R.openSong(c);
      picked = L[picked === null ? (dir > 0 ? 0 : L.length - 1) : (L.indexOf(picked) + dir + L.length) % L.length]; mark(true);
      say('Knobs are on: ' + LABELS[picked] + '. Slider 1 volume, 2 tone, 3 space. Click the dial for on or off.');
    }
    function clickDial() {
      const c = song(); if (!c || !picked) return;
      const off = !!R.tweakOf(c).off[picked]; R.tune.on(c, picked, off); mark(); say(LABELS[picked] + (off ? ': on' : ': off'));
    }

    // ---------- the knobs ----------
    // A job: its name, where it is now (0..1), and what a new place does. One that cannot be done says why instead.
    const layerJob = (word, read, write) => () => {
      const c = song(); if (!c || !picked) return { no: 'Turn the big dial to pick an instrument of the song first.' };
      if (T.LOW.includes(picked) && word !== 'tone') return { no: LABELS[picked] + ' has no ' + word + ' here: only on, off and tone.' };
      return { name: c + ' ' + LABELS[picked] + ' ' + word, say: LABELS[picked] + ' ' + word, at: read(R.tweakOf(c), picked), set: (x) => { if (R.open !== c) R.openSong(c); write(c, picked, x); R.repaint(); mark(); } };
    };
    const myJob = (k) => () => (has(kind, k) ? { name: 'my ' + kind + ' ' + k, say: 'Your ' + LIVE[kind].label.toLowerCase() + ' ' + k, at: ((soundFor(song(), kind)[k] || 0) + 1) / 2, set: (x) => setTuner(k, x * 2 - 1) } : { no: LIVE[kind].label + ' has no ' + k + ' slider.' });
    const or1 = (v) => (v === undefined ? 1 : v);
    const JOBS = {
      82: layerJob('volume', (t, l) => or1(t.levels[l]) / 1.5, (c, l, x) => R.tune.level(c, l, x * 1.5)),
      83: layerJob('tone', (t, l) => ((t.tones[l] || 0) + 1) / 2, (c, l, x) => R.tune.tone(c, l, x * 2 - 1)),
      85: layerJob('space', (t, l) => or1(t.rooms[l]) / 2, (c, l, x) => R.tune.room(c, l, x * 2)),
      17: () => ({ name: 'my volume', say: 'Your volume', at: A.pianoVolume() / FULL, set: (x) => setVolume(x * FULL) }),
      74: myJob('bright'), 71: myJob('body'), 76: myJob('loud'), 77: myJob('start'),
    };
    // A knob is rarely where the page is, so the page moves the same way by the same share of the room left (as in the Mixer).
    // Its place is remembered per job, unrounded, so small steps near the middle are not swallowed.
    const raws = {}, places = {};
    function turned(cc, raw) {
      const j = JOBS[cc](), was = raws[cc]; raws[cc] = raw; if (j.no) { say(j.no); return; }
      const p = places[j.name], at = p !== undefined && Math.abs(p - j.at) < 0.035 ? p : j.at;
      if (was === undefined || raw === was) { say(j.say + ': ' + Math.round(at * 100)); return; }
      const x = raw > was ? at + (1 - at) * (raw - was) / (127 - was) : at * raw / was; places[j.name] = x; j.set(x); say(j.say + ': ' + Math.round(x * 100));
    }
    function control(cc, v) {
      const raw = Math.round(v * 127), dir = Math.sign(raw - 64);
      if (JOBS[cc]) turned(cc, raw);
      else if (cc === 114 || cc === 112) { if (dir) pickLayer(dir); }
      else if (cc === 115 || cc === 113) { if (v > 0) clickDial(); }
      else if (cc === 1) { A.setFeel(v); say('Feel: ' + Math.round(v * 100) + '%'); }
      else if (cc === 7) setVolume(v * FULL);
    }

    paint();
    return { control, setTuner, print, soundFor, dress, everywhere, setKind(id) { kind = id; paint(); }, get picked() { return picked; } };
  }

  global.SongKnobs = { create };
})(window);
