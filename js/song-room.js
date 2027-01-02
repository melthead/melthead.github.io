// song-room.js — the Song Room (songs.html): hear every song the Auto DJ can play, judge it, leave a note.
//
// Where things live:
//   - the songs, "Love it" and "Not this" are the Auto DJ's own (js/dj-brain.js): a verdict given here is the one it uses;
//   - "OK" and your notes are kept here, in browser storage under 'songRoom.notes': { "afro-42": { ok, note } };
//   - your changes to a song (My version) are kept by js/song-tweaks.js, under 'songRoom.tweaks';
//   - the sound starts and stops through js/phone-audio.js, like the other phone pages.
// One song plays at a time and loops from its Intro to its Outro, so there is always time to listen. The player is
// handed a COPY of the song: it changes the key of whatever it plays, and the list must keep the song as it was made.
//
// Sections: 1 helpers and storage · 2 the songs and what sets each apart · 3 playing · 4 judging · 5 tuning (My version) · 6 painting · 7 Copy for Claude · 8 play along
(function () {
  'use strict';

  // ===================================== 1. HELPERS AND STORAGE =====================================
  const C = window.Composer, PA = window.PhoneAudio, brain = DJBrain.create(), code = brain.code;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const setText = (e, t) => { if (e.textContent !== t) e.textContent = t; };
  const isBag = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const NOTES_KEY = 'songRoom.notes', NOTE_MAX = 600;
  const ICON = { play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.500v15l13-7.500z"/></svg>', pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.500h4.200v15H6zM13.800 4.500H18v15h-4.200z"/></svg>' };

  // Storage can be blocked, full, or hold something odd. Reading never throws and drops what it does not understand;
  // writing says whether it worked, so the page can warn you instead of losing your work quietly.
  function readNotes() {
    let t = null; try { t = JSON.parse(localStorage.getItem(NOTES_KEY)); } catch (e) { t = null; }
    const out = {}; if (!isBag(t)) return out;
    for (const c of Object.keys(t)) if (isBag(t[c])) { const n = { ok: t[c].ok === true, note: typeof t[c].note === 'string' ? t[c].note.slice(0, NOTE_MAX) : '' }; if (n.ok || n.note) out[c] = n; }
    return out;
  }
  let notes = readNotes();
  const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } };
  // Change one song's note or OK. Reads again first when it can, so a second open tab does not lose its notes.
  function editNote(c, change) {
    if (saving) notes = readNotes();
    const n = Object.assign({ ok: false, note: '' }, notes[c], change);
    if (n.ok || n.note) notes[c] = n; else delete notes[c];
    saved(store(NOTES_KEY, notes));
  }
  let saving = true;
  function saved(ok) {
    if (!ok && saving) say('This browser is not saving. Your verdicts last until you close this page: press Copy for Claude before you go.', true, true);
    saving = ok;
  }
  let msgTimer = 0;
  function say(text, warn, stay) {
    const m = $('msg'); m.hidden = false; m.textContent = text; m.classList.toggle('warn', !!warn);
    clearTimeout(msgTimer); if (!stay) msgTimer = setTimeout(() => { m.hidden = true; }, 6000);
  }

  // ===================================== 2. THE SONGS =====================================
  const songs = []; { const seen = new Set(); for (const f of brain.folder) if (!seen.has(code(f.song))) { seen.add(code(f.song)); songs.push(f); } }   // a built-in song you also saved is one song
  const byCode = {}; for (const f of songs) byCode[code(f.song)] = f;
  const keyName = (s) => { try { return Chords.keyName(s.key, s.mode); } catch (e) { return C.NOTE_NAMES[s.key] + ' ' + s.mode; } };
  const facts = (s) => s.style + ' · ' + keyName(s) + ' · ' + Math.round(s.bpm) + ' BPM · energy ' + brain.energy(s);

  // One plain line on what sets a song apart, worked out from the song itself. It always names the instrument that
  // leads, then adds whatever is rarest among the other songs of its style.
  const LEAD = { sax: 'The sax leads', pluck: 'Fast plucked strings lead', bells: 'Sparkling bells lead', keys: 'The piano leads' };
  const LOOP = { '0,5,2,6': 'a big four-chord loop', '5,6,0,0': 'chords that climb home', '0,6,5,6': 'chords that dip and rise', '0,3,5,4': 'restless chords that never settle',
    '0,3,0,3': 'two chords rocking back and forth', '0,2,3,6': 'chords that keep climbing', '0,6,3,0': 'chords that circle home', '0,1,3,0': 'chords that step up and come home' };
  const DRUM = { rim: 'rimshot', clave: 'clave' };
  function traits(s, peers) {
    const t = [], num = (f) => peers.map(f), bassN = (x) => x.bassLine.length, tuneN = (x) => { const p = x.saxA.map((n) => n.pos); return Math.max(...p) - Math.min(...p); };
    t.push(LOOP[s.prog.join()] || 'a loop of ' + new Set(s.prog).size + ' chords');
    const lo = Math.min(...num((x) => x.bpm)), hi = Math.max(...num((x) => x.bpm)), shared = peers.filter((x) => x.bpm === s.bpm).length > 1;
    if (hi > lo && s.bpm === hi) t.push(shared ? 'one of the fastest tempos of its style' : 'the fastest tempo of its style');
    if (hi > lo && s.bpm === lo) t.push(shared ? 'one of the slowest tempos of its style' : 'the slowest tempo of its style');
    if (bassN(s) < Math.max(...num(bassN)) && bassN(s) === Math.min(...num(bassN))) t.push('a bass that leaves space');
    if (bassN(s) > Math.min(...num(bassN)) && bassN(s) === Math.max(...num(bassN))) t.push('a busy bass');
    if (s.bassLine.filter((n) => n.up).length >= 2) t.push('a bass that jumps up high');
    t.push(tuneN(s) >= 5 ? 'a tune with big leaps' : tuneN(s) <= 2 ? 'a tune that stays close to one note' : 'a gently moving tune');
    if (s.keysVoicing[0] !== 0) t.push('jazzier piano chords');
    const poly = s.kit && /^(\w+) every (\d+)$/.exec(s.kit.poly); if (poly) t.push((+poly[2] > 3 ? 'a slow ' : 'a rolling ') + (DRUM[poly[1]] || poly[1]) + ' across the beat');
    return t;
  }
  const lineOf = {};
  for (const id of C.STYLE_IDS) {
    const peers = songs.map((f) => f.song).filter((s) => s.styleId === id), all = peers.map((s) => traits(s, peers)), used = new Set();
    peers.forEach((s, i) => {
      const often = (x) => all.filter((t) => t.includes(x)).length, rare = all[i].slice().sort((a, b) => often(a) - often(b));
      let line = '';
      for (let n = 2; n <= rare.length; n++) { const w = rare.slice(0, n); line = (LEAD[s.lead] || 'The band leads') + ', with ' + w.slice(0, -1).join(', ') + ' and ' + w[w.length - 1] + '.'; if (!used.has(line)) break; }
      used.add(line); lineOf[code(s)] = line;
    });
  }

  // ===================================== 3. PLAYING =====================================
  let beat = null, noteView = null;     // the Beat and Notes views (js/song-beat.js, js/song-notes.js), made at the end
  let looped = null;                    // the part that goes round and round while you change its notes
  let now = null;                       // the code of the song in the player
  let open = null;                      // the code of the song whose panel is open
  let part = 2;                         // songs start from this section (2 = Groove); it follows the section you last chose, so two songs compare fairly
  let waiting = null;                   // a jump you asked for that has not landed yet
  let lastBar = null;
  const eng = () => PA.get();
  const live = () => { const e = eng(); return e ? e.player.state : null; };
  // The copy the player gets. Its loop runs over the whole song (the engine's own loop leaves out the Intro and the Outro).
  function playCopy(f) { const s = T.copyOf(f.song, tweaks[code(f.song)]); s.loopStart = 0; s.loopEnd = s.totalBars; return s; }
  // One part round and round (on), or the whole song again. The player looks at these two numbers at every bar line.
  function loopPart(on, c, name) {
    const st = live(); if (on && (now !== c || !st || !st.playing)) playSong(c, byCode[c].song.sections.findIndex((x) => x.name === name));
    looped = on ? name : null;             // after playSong: loading a song ends the loop of the one before
    const s = live() && live().A; if (!s) return; const sec = s.sections.find((x) => x.name === looped);
    if (sec) { s.loopStart = sec.start; s.loopEnd = sec.start + sec.bars; if (!lastBar || lastBar.section !== sec.name) eng().player.jumpTo(s.sections.indexOf(sec)); } else { s.loopStart = 0; s.loopEnd = s.totalBars; }
  }
  function playSong(c, section) {
    const f = byCode[c]; if (!f) return;
    if (section !== undefined) part = section;
    if (section !== undefined && looped && now === c && byCode[c].song.sections[section].name !== looped) { loopPart(false, c); noteView.stopLoop(); }     // you asked for another part
    const st = live();
    if (now === c && st && st.playing) {                        // already playing: jump there on the next bar line
      if (section === undefined) return;
      // jumpTo refuses the Outro unless a mix is coming; in this room nothing is mixed, so that bar is safe to ask for directly.
      if (eng().player.jumpTo(section)) waiting = section; else if (!st.safe && section < st.A.sections.length) { st.jump = section; waiting = section; }
      paint(); return;
    }
    loadSong(c); PA.play(); paint();
  }
  // Start a song at one exact bar (the one-song screen starts just before the Breakdown).
  function playFrom(c, bar) { loadSong(c); eng().player.state.barA = bar; PA.play(); paint(); }
  // Put a song in the player without starting it (this builds the sound engine, so only from a tap).
  function loadSong(c) {
    PA.start({ setup(band, player) { player.setAutoMix(false); } });
    const song = playCopy(byCode[c]), p = eng().player;
    p.load(song); syncAdded(); p.state.barA = song.sections[Math.min(part, song.sections.length - 1)].start;
    now = c; waiting = null; lastBar = null; looped = null; if (noteView) noteView.stopLoop();
  }
  const firstSong = () => open || code(visible()[0] ? visible()[0].song : songs[0].song);
  function playPause() { if (!now) { playSong(firstSong()); return; } PA.toggle(); waiting = null; paint(); }
  // The next song you have not judged yet, after the one playing (or open), in the order shown.
  function nextToJudge() {
    const list = visible(), from = list.findIndex((f) => code(f.song) === (now || open)), after = list.slice(from + 1).concat(list.slice(0, Math.max(0, from)));
    const f = after.find((x) => !verdict(code(x.song))) || songs.find((x) => !verdict(code(x.song)) && code(x.song) !== now);
    if (!f) { say('Every song is judged. Press Copy for Claude to send your list.'); return; }
    if (!list.includes(f)) setFilter('all');
    openSong(code(f.song)); playSong(code(f.song)); show(code(f.song));
  }

  // ===================================== 4. JUDGING =====================================
  // 'love' | 'ok' | 'not' | null. Love it and Not this live in the Auto DJ's memory; OK lives in the notes.
  const verdict = (c) => { const s = byCode[c].song; return brain.isLoved(s) ? 'love' : brain.isNot(s) ? 'not' : notes[c] && notes[c].ok ? 'ok' : null; };
  const WORD = { love: 'Love it', ok: 'OK', not: 'Not this' };
  function judge(c, v) {
    const s = byCode[c].song, was = verdict(c), want = was === v ? null : v;      // pressing the lit one takes it back
    if (saving) brain.reloadTaste();                                             // the phone app may have changed it since this page opened
    if (want === 'love') brain.love(s, true);
    else if (want === 'not') brain.notThis(s);
    else { brain.love(s, false); if (brain.isNot(s)) brain.forgive(s); }
    editNote(c, { ok: want === 'ok' });
    if (want === 'love' || want === 'not') { let kept = false; try { const t = JSON.parse(localStorage.getItem(DJBrain.TASTE_KEY)); kept = !!t[want === 'love' ? 'likes' : 'nots'][c]; } catch (e) { kept = false; } saved(kept); }
    if (saving) say(want === 'love' ? 'Loved "' + s.name + '". The Auto DJ will play it, and songs like it, more often.' : want === 'not' ? '"' + s.name + '" is out. The Auto DJ will not play it again.'
      : want === 'ok' ? '"' + s.name + '" is OK. The Auto DJ treats it as before.' : 'Verdict on "' + s.name + '" taken back.');
    paint();
  }
  const judged = () => songs.filter((f) => verdict(code(f.song))).length;

  // ===================================== 5. TUNING: MY VERSION =====================================
  // Your changes to a song live in js/song-tweaks.js (saved per song; the phone app's Auto DJ plays them). Everything here
  // goes through edit(): remember the old state for Undo, save, then reshape the copy that is playing. The player
  // reads that copy at every bar, so a change lands on the next bar line; a volume is also moved at once on the song's own deck.
  const T = window.SongTweaks, X = window.Extras, LABEL = Band.LAYER_LABELS;
  let tweaks = T.readAll();
  const undos = {};                     // per song: the states before each change (this visit only)
  let lastKey = '';                     // one drag of a slider is one step of Undo
  const tweakOf = (c) => T.clean(tweaks[c]), tuned = (c) => !!tweaks[c] && !T.isPlain(tweakOf(c)), onMine = (c) => tuned(c) && tweakOf(c).mine;
  function edit(c, key, change) {
    if (saving) tweaks = T.readAll();
    const t = tweakOf(c), before = JSON.stringify(t); change(t); const next = T.clean(t);
    if (JSON.stringify(next) === before) return;
    if (!key || key !== lastKey) { (undos[c] = undos[c] || []).push(before); if (undos[c].length > 60) undos[c].shift(); }
    lastKey = key || ''; keep(c, next);
  }
  function keep(c, t) {
    if (T.isPlain(t)) delete tweaks[c]; else tweaks[c] = t;
    saved(T.writeAll(tweaks)); apply(c); paint();
  }
  function undo(c) { const u = undos[c]; if (!u || !u.length) return; lastKey = ''; keep(c, T.clean(JSON.parse(u.pop()))); paintTune(true); }
  const change = (c, key, fn) => edit(c, key, (t) => { t.mine = true; fn(t); });       // changing anything means you want to hear your version
  const tune = {                        // every change by name, so the buttons here (and later a MiniLab) call the same thing
    level: (c, l, v) => change(c, 'level:' + c + l, (t) => { t.levels[l] = v; delete t.off[l]; }),
    on: (c, l, on) => change(c, null, (t) => { if (on) delete t.off[l]; else t.off[l] = true; }),
    beat: (c, l, id) => change(c, null, (t) => { if (id) t.beats[l] = id; else delete t.beats[l]; }),
    mine: (c, on) => edit(c, null, (t) => { t.mine = !!on; }),
    // This song's own sax, bass or kick. The first move starts from the sound all songs share, so nothing jumps.
    shape: (c, l, k, v) => change(c, 'shape:' + c + l + k, (t) => { t.sounds[l] = { print: knobs.print(l), tune: Object.assign({}, knobs.soundFor(c, l, true), { [k]: v }) }; }),
    shapeAsShared: (c, l) => change(c, null, (t) => { delete t.sounds[l]; }),
    rhythm: (c, l, n) => change(c, null, (t) => { if (n === null) delete t.rhythms[l]; else t.rhythms[l] = n; }),
    tone: (c, l, v) => change(c, 'tone:' + c + l, (t) => { t.tones[l] = v; }),
    room: (c, l, v) => change(c, 'room:' + c + l, (t) => { t.rooms[l] = v; }),
    step: (c, row, s, v) => change(c, null, (t) => { const g = t.grid[row] = Object.assign({}, t.grid[row]); if (v === undefined) delete g[s]; else g[s] = v; }),      // one square of the Beat view: 1 = a hit, 0 = none, undefined = as made
    notes: (c, fn) => change(c, null, fn),                                       // the Notes view writes its squares with SongTweaks.setSquare
    notesAsMade: (c, l, part) => change(c, null, (t) => { if (t.notes[l]) { delete t.notes[l][part]; if (!Object.keys(t.notes[l]).length) delete t.notes[l]; } }),
    beatAsMade: (c) => change(c, null, (t) => { t.grid = {}; }),
    startOver: (c) => edit(c, null, (t) => { t.levels = {}; t.off = {}; t.tones = {}; t.rooms = {}; t.beats = {}; t.sounds = {}; t.rhythms = {}; t.grid = {}; t.notes = {}; t.lift = {}; t.extras = []; }),
    add: (c, id, instead) => change(c, null, (t) => { const x = { id, vol: T.START_VOL, sound: {} }, i = t.extras.findIndex((y) => y.id === instead); if (i >= 0) t.extras[i] = x; else t.extras.push(x); }),
    remove: (c, id) => change(c, null, (t) => { t.extras = t.extras.filter((x) => x.id !== id); }),
    volume: (c, id, v) => change(c, 'vol:' + c + id, (t) => { const x = t.extras.find((y) => y.id === id); if (x) x.vol = v; }),
    sound: (c, id, field, v) => change(c, 'sound:' + c + id + field, (t) => { const x = t.extras.find((y) => y.id === id); if (x) x.sound[field] = v; }),
  };
  function syncAdded() { const e = eng(); if (e) T.sync(e.band, e.player, !!PA.muteOf('lead')); }      // in "You lead" the band keeps only its drums, added ones too
  function apply(c) {
    const e = eng(); if (!e || now !== c) return;
    const st = e.player.state, bar = Math.max(0, st.barA - 1), was = C.sectionAt(st.A, bar).levels;
    T.shape(st.A, byCode[c].song, tweaks[c]);
    const is = C.sectionAt(st.A, bar).levels;
    if (st.playing && !st.blending) for (const l of T.LAYERS) if (is[l] !== was[l]) e.band.setSection(l, is[l], e.ctx.currentTime, 0.06, st.deckA);
    syncAdded();
  }

  // Hear a song with a change that is not saved (js/song-desk.js, your playing). null = as saved again.
  function preview(c, t) { const e = eng(); if (!e || now !== c) return; if (!t) { apply(c); return; } T.shape(e.player.state.A, byCode[c].song, t); syncAdded(); }
  // Another file changed the saved song (js/jams.js puts your playing in). Undo starts over there: an older state would drop your playing
  // while the list of what you put in still names it. Your playing has its own "Take it out".
  function outside(c) { tweaks = T.readAll(); delete undos[c]; lastKey = ''; apply(c); paint(); }

  // Which sections an instrument really plays in, as the song was made: some have a level but no notes (the sax steps
  // aside for the fast solo in the Drop). Without this a slider can look broken when its instrument is only resting.
  const playsIn = {};
  function partsOf(c) {
    if (playsIn[c]) return playsIn[c];
    const s = byCode[c].song, out = {}; for (const l of T.LAYERS) out[l] = [];
    for (const sec of s.sections) { const heard = new Set(); for (let b = sec.start; b < sec.start + sec.bars; b++) for (const e of C.songEvents(s, b)) if (sec.levels[e.layer] > 0) heard.add(e.layer); for (const l of heard) out[l].push(sec.name); }
    return (playsIn[c] = out);
  }

  // "Edit sound": the same settings, words and ranges as the DJ deck's (design/dj-deck.js), kept as plain sliders.
  const WAVE_WORDS = { sine: 'Smooth', triangle: 'Soft', sawtooth: 'Buzzy', square: 'Hollow', noise: 'Hiss' };
  const pct = [(v) => Math.round(v * 100), (v) => v / 100];
  const SOUND = [   // [field, label, left word, right word, min, max, to slider, from slider]
    ['bright', 'Brightness', 'dark', 'bright', 0, 100, ...pct],
    ['attack', 'Start', 'snappy', 'slow', 0, 100, (a) => Math.round(Math.log(a / 0.001) / Math.log(2000) * 100), (v) => 0.001 * Math.pow(2000, v / 100)],
    ['decay', 'Length', 'short', 'long', 0, 100, (d) => Math.round(Math.log(d / 0.02) / Math.log(200) * 100), (v) => 0.02 * Math.pow(200, v / 100)],
    ['octave', 'Octave', 'lower', 'higher', -2, 2, (v) => v, (v) => v],
    ['width', 'Thickness', 'thin', 'thick', 0, 100, ...pct],
    ['room', 'Space', 'dry', 'big room', 0, 100, ...pct],
    ['noise', 'Breath', 'clean', 'airy', 0, 100, ...pct],
    ['vibDepth', 'Vibrato', 'steady', 'wobbly', 0, 100, (v) => Math.round(v), (v) => v],
  ];

  let tuneOpen = matchMedia('(min-width: 900px)').matches, addOpen = false, addTab = null, soundFor = null, swapFor = null, tuneBox = null, tuneSig = '';
  const btn = (text, control, fn, cls) => { const b = el('button', 'btn ' + (cls || ''), text); b.dataset.control = control; b.onclick = fn; return b; };
  function range(control, label, min, max, value, fn) {
    const r = el('input'); r.type = 'range'; r.min = min; r.max = max; r.step = 1; r.value = value; r.dataset.control = control; r.setAttribute('aria-label', label);
    r.addEventListener('input', () => fn(+r.value)); r.addEventListener('change', () => { lastKey = ''; }); return r;
  }
  const nameOf = (id) => X.CATALOG.find((d) => d.id === id).name;
  // Hearing a change needs the song playing: start it if it is not.
  function hear(c) { const st = live(); if (now !== c || !st || !st.playing) playSong(c); }
  // Rebuilt when its shape changes (an instrument added, a drawer opened, Undo); otherwise only its labels move, so a slider never jumps under your finger.
  function paintTune(force) {
    if (!tuneBox || !open) return;
    const c = open, t = tweakOf(c), mine = onMine(c), s = byCode[c].song;
    const sig = [c, tuneOpen, addOpen, addTab, soundFor, swapFor, t.mine, tuned(c), t.extras.map((x) => x.id).join('+')].join('|');
    if (force || sig !== tuneSig) { tuneSig = sig; buildTune(c, t); }
    if (!tuneOpen) return;
    const q = (sel) => tuneBox.querySelector(sel), on = PA.isPlaying() && now === c, sec = on && lastBar ? lastBar.section : null, parts = partsOf(c);
    q('[data-control="as-made"]').classList.toggle('sel', !mine); q('[data-control="my-version"]').classList.toggle('sel', mine); q('[data-control="my-version"]').disabled = !tuned(c);
    q('[data-control="undo"]').disabled = !(undos[c] || []).length; q('[data-control="start-over"]').disabled = !tuned(c);
    for (const row of tuneBox.querySelectorAll('.trow[data-layer]')) {
      const l = row.dataset.layer, off = !!t.off[l], b = row.querySelector('[data-control="layer-on"]'), num = row.querySelector('.num');
      setText(b, off ? 'Off' : 'On'); b.classList.toggle('on', !off); b.setAttribute('aria-pressed', String(!off)); row.classList.toggle('off', off);
      if (num) setText(num, off ? 'off' : Math.round((t.levels[l] === undefined ? 1 : t.levels[l]) * 100) + '%');
      const rest = off ? (T.LOW.includes(l) ? 'Off until the Outro, where the next song mixes in.' : '') : !parts[l].length ? 'This song does not use it.' : sec && !parts[l].includes(sec) ? 'Resting in this part. Plays in: ' + parts[l].join(', ') + '.' : '';
      setText(row.querySelector('.rest'), rest); row.querySelector('.rest').hidden = !rest;
      const you = row.querySelector('[data-control="layer-play"]'); if (you) { setText(you, keys.has(l) ? 'Give it back' : 'Play it yourself'); you.classList.toggle('sel', keys.has(l)); you.setAttribute('aria-pressed', String(keys.has(l))); }
    }
    for (const row of tuneBox.querySelectorAll('.trow[data-extra]')) {
      const x = t.extras.find((y) => y.id === row.dataset.extra); if (!x) continue;
      setText(row.querySelector('.num'), Math.round(x.vol / 1.5 * 100) + '%');
      const drum = X.CATALOG.find((d) => d.id === x.id).kind === 'drum', secs = sec && s.sections.find((y) => y.name === sec);
      const rest = drum && t.off.kick ? 'Silent: it only plays with the kick, and the kick is off.' : drum && secs && !(secs.levels.kick > 0) ? 'Resting: it only plays when the kick does.' : '';
      setText(row.querySelector('.rest'), rest); row.querySelector('.rest').hidden = !rest;
    }
  }
  function buildTune(c, t) {
    const box = tuneBox; box.innerHTML = '';
    const head = btn(tuneOpen ? 'Close tuning' : 'Tune this song', 'tune-open', () => { tuneOpen = !tuneOpen; paintTune(); }, 'fill'); head.setAttribute('aria-expanded', String(tuneOpen)); box.appendChild(head);
    if (!tuneOpen) return;
    const ab = el('div', 'two'); ab.append(btn('As made', 'as-made', () => { tune.mine(c, false); hear(c); }), btn('My version', 'my-version', () => { tune.mine(c, true); hear(c); })); box.appendChild(ab);
    const un = el('div', 'two'); un.append(btn('Undo', 'undo', () => undo(c)), btn('Start over', 'start-over', () => { tune.startOver(c); soundFor = null; paintTune(true); })); box.appendChild(un);
    box.append(el('p', 'hint', 'Changes land on the next bar. The phone app\'s Auto DJ plays My version.'), el('h3', '', 'Instruments'));
    for (const l of T.LAYERS) {
      const row = el('div', 'trow'), top = el('div', 'row'), low = T.LOW.includes(l), nm = el('div', 'grow tname', LABEL[l]); row.dataset.layer = l;
      top.append(nm); if (!low) top.append(el('span', 'num'));
      top.append(btn('', 'layer-on', () => { tune.on(c, l, !!tweakOf(c).off[l]); hear(c); }, 'mini')); row.appendChild(top);
      if (!low) row.appendChild(range('layer-level', LABEL[l] + ' volume', 0, 150, Math.round((t.levels[l] === undefined ? 1 : t.levels[l]) * 100), (v) => tune.level(c, l, v / 100)));
      if (T.BEATS.includes(l)) {
        const sel = el('select'); sel.dataset.control = 'beat'; sel.setAttribute('aria-label', LABEL[l] + ' beat'); sel.appendChild(new Option('Beat: as made', ''));
        for (const id of T.beatChoices(byCode[c].song, l)) sel.appendChild(new Option('Beat: ' + C.STYLES[id].name, id));
        sel.value = t.beats[l] || ''; sel.onchange = () => { tune.beat(c, l, sel.value); hear(c); }; row.appendChild(sel);
      }
      row.appendChild(el('div', 'rest'));
      const mine = 'layer:' + l, acts = el('div', keys.canTake(l) ? 'two' : ''); row.appendChild(acts);
      if (keys.canTake(l)) acts.appendChild(btn('', 'layer-play', () => { keys.take(l); openDock(true); if (keys.has(l)) hear(c); }));
      acts.appendChild(btn(soundFor === mine ? 'Close sound' : 'Edit sound', 'layer-edit', () => { soundFor = soundFor === mine ? null : mine; paintTune(); }));
      if (soundFor === mine) {
        const g = el('div', 'sound'), add = (label, lo, hi, r) => { const w = el('label', '', label), ends = el('div', 'ends'); ends.append(el('span', '', lo), el('span', '', hi)); w.append(r, ends); g.appendChild(w); };
        add('Tone', 'dark', 'bright', range('layer-tone', LABEL[l] + ' tone', -100, 100, Math.round((t.tones[l] || 0) * 100), (v) => { tune.tone(c, l, Math.abs(v) < 6 ? 0 : v / 100); hear(c); }));
        if (!low) add('Space', 'dry', 'big room', range('layer-room', LABEL[l] + ' space', 0, 200, Math.round((t.rooms[l] === undefined ? 1 : t.rooms[l]) * 100), (v) => { tune.room(c, l, Math.abs(v - 100) < 6 ? 1 : v / 100); hear(c); }));
        row.appendChild(g);
      }
      box.appendChild(row);
    }
    box.append(el('h3', '', 'Added instruments (' + t.extras.length + ' of ' + X.SLOTS + ')'), el('p', 'hint', 'Each plays its own part. They rest while the Auto DJ mixes two songs. To swap one in: turn the Sax off, add the Trumpet.'));
    for (const x of t.extras) {
      const row = el('div', 'trow'), top = el('div', 'row'), nm = nameOf(x.id); row.dataset.extra = x.id;
      top.append(el('div', 'grow tname', nm), el('span', 'num'), btn('Take out', 'extra-remove', () => { if (soundFor === x.id) soundFor = null; tune.remove(c, x.id); }, 'mini')); row.appendChild(top);
      row.appendChild(range('extra-volume', nm + ' volume', 0, 150, Math.round(x.vol * 100), (v) => tune.volume(c, x.id, v / 100)));
      row.append(el('div', 'rest'), btn(soundFor === x.id ? 'Close sound' : 'Edit sound', 'extra-edit', () => { soundFor = soundFor === x.id ? null : x.id; paintTune(); }));
      if (soundFor === x.id) row.appendChild(soundPanel(c, x)); box.appendChild(row);
    }
    box.appendChild(btn(addOpen ? 'Close the list' : '+ Add instrument', 'add-open', () => { addOpen = !addOpen; swapFor = null; paintTune(); }, 'fill'));
    if (addOpen) box.appendChild(addPanel(c, t));
  }
  function soundPanel(c, x) {
    const g = el('div', 'sound'), def = X.CATALOG.find((d) => d.id === x.id), r = T.recipeOf(x), sel = el('select');
    sel.dataset.control = 'sound-wave'; sel.setAttribute('aria-label', 'Tone colour'); for (const w of T.WAVES) sel.appendChild(new Option('Tone colour: ' + WAVE_WORDS[w], w)); sel.value = r.wave; sel.onchange = () => { tune.sound(c, x.id, 'wave', sel.value); hear(c); }; g.appendChild(sel);
    for (const [f, label, lo, hi, min, max, to, from] of SOUND) {
      if (f === 'octave' && def.kind === 'drum') continue;                       // a drum has no octave
      const l = el('label', '', label), ends = el('div', 'ends'); ends.append(el('span', '', lo), el('span', '', hi));
      l.append(range('sound-' + f, label, min, max, to(r[f] === undefined ? 0 : r[f]), (v) => tune.sound(c, x.id, f, from(v))), ends); g.appendChild(l);
    }
    return g;
  }
  function addPanel(c, t) {
    const p = el('div', 'add'), tabs = Array.from(new Set(X.CATALOG.map((d) => d.tab))), seg = el('div', 'tabs'), style = byCode[c].song.styleId, fits = (d) => d.styles.includes(style);
    if (!tabs.includes(addTab)) addTab = tabs[0];
    if (swapFor) {
      const sug = X.suggestSwap(t.extras.map((x) => ({ id: x.id, def: X.CATALOG.find((d) => d.id === x.id) })), X.CATALOG.find((d) => d.id === swapFor), {}), box = el('div', 'swap', 'All ' + X.SLOTS + ' places are taken. Which one goes out for ' + nameOf(swapFor) + '?');
      for (const x of t.extras) box.appendChild(btn(nameOf(x.id) + (sug && sug.id === x.id ? ' (suggested)' : ''), 'swap-out', () => { const id = swapFor; swapFor = null; tune.add(c, id, x.id); hear(c); }));
      box.appendChild(btn('Keep them all', 'swap-cancel', () => { swapFor = null; paintTune(); })); p.appendChild(box);
    }
    for (const name of tabs) { const b = el('button', 'pill' + (name === addTab ? ' on' : ''), name); b.dataset.control = 'add-tab'; b.onclick = () => { addTab = name; paintTune(); }; seg.appendChild(b); }
    p.appendChild(seg);
    for (const d of X.CATALOG.filter((y) => y.tab === addTab).sort((a, b) => fits(b) - fits(a))) {
      const inNow = t.extras.some((x) => x.id === d.id), b = el('button', 'item' + (inNow ? ' in' : '')); b.dataset.control = 'add-item'; b.dataset.id = d.id;
      b.append(el('b', '', d.name + (inNow ? ' · added' : fits(d) ? ' · fits this song' : '')), el('span', '', d.about));
      b.onclick = () => { if (inNow) { say(d.name + ' is already in.'); return; } if (t.extras.length >= X.SLOTS) { swapFor = d.id; paintTune(); tuneBox.querySelector('.swap').scrollIntoView({ block: 'center' }); return; } tune.add(c, d.id); hear(c); say(d.name + ' added.' + (d.role === 'lead' ? ' It does the same job as the Sax: turn one of them off if they fight.' : '')); };
      p.appendChild(b);
    }
    return p;
  }
  // Your changes in words, for Copy for Claude.
  function tuneText(c) {
    const t = tweakOf(c), out = [];
    for (const l of T.LAYERS) { if (t.off[l]) out.push(LABEL[l] + ' off'); else if (t.levels[l] !== undefined) out.push(LABEL[l] + ' ' + Math.round(t.levels[l] * 100) + '%'); if (t.tones[l]) out.push(LABEL[l] + ' ' + Math.round(Math.abs(t.tones[l]) * 100) + '% ' + (t.tones[l] < 0 ? 'darker' : 'brighter')); if (t.rooms[l] !== undefined) out.push(LABEL[l] + ' space ' + Math.round(t.rooms[l] * 100) + '%'); if (t.beats[l]) out.push(LABEL[l] + ' beat from ' + C.STYLES[t.beats[l]].name); }
    for (const l of T.SHAPED) if (t.sounds[l]) out.push('its own ' + LABEL[l] + ' sound (' + (Object.keys(t.sounds[l].tune).filter((k) => t.sounds[l].tune[k]).map((k) => k + ' ' + Math.round(t.sounds[l].tune[k] * 100)).join(', ') || 'as made') + ')');
    for (const l of T.RHYTHMS) if (t.rhythms[l] !== undefined) out.push(LABEL[l] + ' rhythm number ' + t.rhythms[l]);
    for (const d of T.TUNED) if (t.notes[d.id]) out.push(d.label + ' notes changed: ' + Object.keys(t.notes[d.id]).map((p) => p + ' (' + Object.keys(t.notes[d.id][p]).length + ' squares)').join(', '));
    for (const r of T.GRID) if (t.grid[r.id]) { const at = (v) => Object.keys(t.grid[r.id]).filter((s) => t.grid[r.id][s] === v).map((s) => +s + 1).join(' '); out.push(r.label + ' squares (of 16):' + (at(1) ? ' added ' + at(1) : '') + (at(0) ? ' took out ' + at(0) : '')); }
    for (const x of t.extras) { const snd = Object.keys(x.sound).map((f) => { if (f === 'wave') return 'tone ' + WAVE_WORDS[x.sound.wave].toLowerCase(); const m = SOUND.find((y) => y[0] === f); return m[1].toLowerCase() + ' ' + m[6](x.sound[f]); }); out.push('added ' + nameOf(x.id) + ' (volume ' + Math.round(x.vol / 1.5 * 100) + (snd.length ? ', ' + snd.join(', ') : '') + ')'); }
    return out.join('; ') + (t.mine ? '' : ' (switched back to As made)');
  }

  // ===================================== 6. PAINTING =====================================
  const FILTERS = [['all', 'All', () => true], ['todo', 'Not judged', (c) => !verdict(c)], ['love', 'Loved', (c) => verdict(c) === 'love'], ['ok', 'OK', (c) => verdict(c) === 'ok'], ['not', 'Not this', (c) => verdict(c) === 'not']]
    .concat(C.STYLE_IDS.map((id) => [id, C.STYLES[id].name, (c) => byCode[c].song.styleId === id]));
  let filter = 'all', shown = new Set(songs.map((f) => code(f.song)));
  const visible = () => songs.filter((f) => shown.has(code(f.song)));
  // Which rows show is worked out only when you press a filter, so judging a song never makes it vanish under your finger.
  function setFilter(id) {
    filter = id; const test = FILTERS.find((x) => x[0] === id)[2];
    shown = new Set(songs.map((f) => code(f.song)).filter(test));
    for (const b of $('filters').children) b.classList.toggle('on', b.dataset.f === id);
    for (const c in rows) rows[c].row.hidden = !shown.has(c);
    if (open && !shown.has(open)) openSong(null);
    empty.hidden = shown.size > 0; paint();
  }
  for (const [id, name] of FILTERS) { const b = el('button', 'pill' + (id === 'all' ? ' on' : ''), name); b.dataset.f = id; b.dataset.control = 'filter'; b.onclick = () => setFilter(id); $('filters').appendChild(b); }

  const rows = {}, painters = [];          // painters: other screens that follow this one (js/song-desk.js)
  for (const f of songs) {
    const c = code(f.song), row = el('div', 'srow'), play = el('button', 'rplay'), main = el('button', 'rmain'), badge = el('span', 'badge');
    row.dataset.code = c; play.dataset.control = 'row-play'; main.dataset.control = 'row-open';
    const fx = el('div', 'rfacts', facts(f.song));
    main.append(el('div', 'rname cut', f.song.name + (f.from === 'saved' ? ' (saved)' : '')), fx, el('div', 'rline', lineOf[c]));
    play.onclick = () => { const st = live(); if (now === c && st && st.playing) { playPause(); return; } openSong(c); playSong(c); };
    main.onclick = () => openSong(open === c ? null : c);
    row.append(play, main, badge); $('list').appendChild(row); rows[c] = { row, play, badge, main, facts: fx };
  }
  const empty = el('p', 'hint', 'No songs here yet.'); empty.hidden = true; $('list').appendChild(empty);

  // The open song's panel. One panel at a time: under its row on a phone, in its own column on a wide screen.
  const wide = matchMedia('(min-width: 900px)');
  let panel = null, partBtns = [], verdictBtns = {};
  function openSong(c) {
    open = c; if (panel) panel.remove(); panel = null; partBtns = []; verdictBtns = {};
    if (c) { panel = buildPanel(c); place(); }
    paint();
  }
  function place() { if (!panel) return; if (wide.matches) $('side').appendChild(panel); else rows[open].row.after(panel); }
  wide.addEventListener('change', place);
  function buildPanel(c) {
    const s = byCode[c].song, p = el('section', 'panel'); p.setAttribute('aria-label', s.name);
    const head = el('div', 'phead'); head.append(el('h2', '', s.name), el('div', 'rfacts', facts(s))); p.appendChild(head);
    const hear = el('div'), parts = el('div', 'parts'); hear.append(el('h3', '', 'Play it from'), parts);
    partBtns = s.sections.map((sec, i) => { const b = el('button', 'btn', sec.name); b.dataset.control = 'part'; b.dataset.i = i; b.onclick = () => playSong(c, i); parts.appendChild(b); return b; });
    const v = el('div'), vs = el('div', 'verdicts'); v.append(el('h3', '', 'What do you think?'), vs);
    for (const id of ['love', 'ok', 'not']) { const b = el('button', 'btn', WORD[id]); b.dataset.control = 'verdict'; b.dataset.v = id; b.onclick = () => judge(c, id); vs.appendChild(b); verdictBtns[id] = b; }
    const go = el('div', 'verdicts'), share = el('button', 'btn', 'Share this song'), desk = el('a', 'btn', 'Open in Mixer');
    share.dataset.control = 'share'; share.onclick = async () => { const said = await SongLink.share(s, tweaks[c]); if (said) say(said); };
    desk.dataset.control = 'to-mixer'; desk.href = 'index.html?song=' + c; go.append(share, desk);
    const n = el('div'), box = el('textarea'); box.rows = 2; box.maxLength = NOTE_MAX; box.placeholder = 'For example: the sax is too loud, love the bass'; box.dataset.control = 'note'; box.setAttribute('aria-label', 'Your note about ' + s.name);
    box.value = notes[c] ? notes[c].note : ''; box.addEventListener('input', () => editNote(c, { note: box.value.trim() ? box.value : '' }));
    n.append(el('h3', '', 'Your note (saved as you type)'), box);
    tuneBox = el('div', 'tune'); tuneSig = ''; soundFor = null; swapFor = null; p.append(hear, v, go, n, tuneBox); return p;
  }
  // Bring a song into view. On a wide screen the list scrolls; on a phone its row goes to the top, with the panel under it.
  function show(c) { const r = rows[c].row; r.scrollIntoView({ block: wide.matches ? 'center' : 'start', behavior: 'smooth' }); }

  function setIcon(b, on, name) { const want = on ? 'pause' : 'play'; if (b.dataset.icon !== want) { b.dataset.icon = want; b.innerHTML = ICON[want]; } b.setAttribute('aria-label', (on ? 'Pause ' : 'Play ') + name); }
  function paint() {
    const on = PA.isPlaying(), n = judged();
    setText($('progress'), n + ' of ' + songs.length + ' judged'); $('progressBar').style.width = (100 * n / Math.max(1, songs.length)) + '%';
    for (const c in rows) {
      const r = rows[c], v = verdict(c), it = on && now === c;
      r.row.classList.toggle('open', open === c); r.row.classList.toggle('playing', it); r.row.classList.toggle('not', v === 'not'); r.main.setAttribute('aria-expanded', String(open === c));
      setText(r.badge, v ? WORD[v] : ''); r.badge.className = 'badge' + (v ? ' ' + v : ''); setText(r.facts, facts(byCode[c].song) + (tuned(c) ? ' · my version' + (onMine(c) ? '' : ' (off)') : '')); setIcon(r.play, it, byCode[c].song.name);
    }
    if (open) {
      const v = verdict(open), at = on && now === open ? (lastBar ? lastBar.section : byCode[open].song.sections[part].name) : null;
      for (const id in verdictBtns) { verdictBtns[id].classList.toggle('sel', v === id); verdictBtns[id].setAttribute('aria-pressed', String(v === id)); }
      partBtns.forEach((b, i) => { b.classList.toggle('sel', byCode[open].song.sections[i].name === at); b.classList.toggle('wait', now === open && waiting === i); });
    }
    paintTune(); if (beat) { beat.paint(); noteView.paint(); }
    const s = now && byCode[now].song;
    setText($('barName'), s ? s.name : 'Press play'); setIcon($('playBtn'), on, s ? s.name : 'the first song');
    let sub = 'Best on headphones';
    if (s) { const sec = lastBar && s.sections.find((x) => x.name === lastBar.section); sub = !on ? 'Paused' : waiting !== null ? s.sections[waiting].name + ' starts on the next bar' : sec ? sec.name + ' · bar ' + (lastBar.bar - sec.start + 1) + ' of ' + sec.bars : 'Starting'; }
    setText($('barSub'), sub);
    if (knobs) knobs.dress(); for (const f of painters) f();
  }
  PA.on((e) => {
    syncAdded();
    if (e.type === 'bar') { lastBar = e; if (waiting !== null && now && e.section === byCode[now].song.sections[waiting].name) waiting = null; paint(); }
    else if (e.type === 'fault') say('The engine caught a problem and kept the music going.', true);
  });
  $('playBtn').onclick = playPause; $('nextBtn').onclick = nextToJudge;
  // Coming back to this page: the phone app may have loved or skipped songs meanwhile.
  const refresh = () => { if (document.visibilityState === 'visible' && saving) { brain.reloadTaste(); notes = readNotes(); tweaks = T.readAll(); if (now) apply(now); paint(); } };
  document.addEventListener('visibilitychange', refresh); window.addEventListener('pageshow', refresh); window.addEventListener('storage', refresh);

  // ===================================== 7. COPY FOR CLAUDE =====================================
  function claudeText() {
    const L = ['Song Room feedback: ' + judged() + ' of ' + songs.length + ' judged. Energy goes from 1 (calm) to 10 (peak).'];
    for (const [v, title] of [['love', 'Love it'], ['ok', 'OK'], ['not', 'Not this'], [null, 'Not judged yet, but I left a note or changed it']]) {
      const list = songs.map((f) => code(f.song)).filter((c) => verdict(c) === v && (v || notes[c] || tuned(c) || (window.SongDesk && SongDesk.words(c).length))); if (!list.length) continue;
      L.push('', title + ' (' + list.length + '):');
      for (const c of list) { L.push('- ' + byCode[c].song.name + ' [' + c + '], ' + facts(byCode[c].song)); for (const w of window.SongDesk ? SongDesk.words(c) : []) L.push('  ' + w); if (notes[c] && notes[c].note) L.push('  Note: ' + notes[c].note.replace(/\s+/g, ' ').trim()); if (tuned(c)) L.push('  My version: ' + tuneText(c)); }
    }
    return L.length > 1 ? L.join('\n') : null;
  }
  async function copy() {
    const text = claudeText(), out = $('copyOut');
    if (!text) { say('Judge a song or write a note first, then copy.'); return; }
    let ok = false; try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; }
    out.hidden = ok; out.value = text;
    if (!ok) { out.focus(); out.select(); try { ok = document.execCommand('copy'); } catch (e) { ok = false; } out.hidden = ok; }
    say(ok ? 'Copied. Paste it into Claude.' : 'Your browser blocked copying. The text is selected below: copy it by hand.', !ok);
  }
  $('copyBtn').onclick = copy;

  // ===================================== 8. PLAY ALONG =====================================
  // The button at the top left connects a MIDI keyboard and opens the piano over the page: the phone app's own piano
  // (js/pads.js), with the instruments and the take-over of js/play-keys.js. A keyboard that connects by itself opens it
  // too: hidden, nothing on the page said it was there (the first try on a real MiniLab, 2026-12-26). Closing it leaves your keyboard
  // playing, and it stays closed until you ask for it.
  // Three views in the same place: the piano, the song's beat, and the notes of its instruments. The keyboard plays in all.
  const dock = $('dock'); let closed = false, view = 'piano', knobs = null, desk = null;
  function setView(v) {
    view = v; $('dockPads').hidden = v !== 'piano'; $('keysPick').hidden = $('keysMsg').hidden = $('soundBtn').hidden = v === 'notes'; if (v === 'notes' && !$('keysSound').hidden) $('soundBtn').click(); beat.show(v === 'beat' && !dock.hidden); noteView.show(v === 'notes' && !dock.hidden); if (v === 'piano') pads.refresh(); else pads.releaseAll();
    for (const b of $('dockView').children) { b.classList.toggle('on', b.dataset.view === v); b.setAttribute('aria-pressed', String(b.dataset.view === v)); }
    room();
  }
  function openDock(on) {
    dock.hidden = !on; document.body.classList.toggle('docked', on);
    if (beat) { beat.show(on && view === 'beat'); noteView.show(on && view === 'notes'); }
    if (!on) { pads.releaseAll(); if (pads.lead()) { pads.setLead(false); say('The band is back. "You lead" ends when you close the piano.'); } }
    else pads.refresh();
    room();
  }
  // The page keeps clear of the piano, however tall it is.
  const room = () => document.body.style.setProperty('--dock', dock.hidden ? '0px' : Math.round(dock.getBoundingClientRect().height) + 'px');
  if (window.ResizeObserver) new ResizeObserver(room).observe(dock);
  const keys = PlayKeys.create({
    buttons: [$('keysBtn')], picker: $('keysPick'), msg: $('keysMsg'),
    ensureStarted() { if (!now) { loadSong(firstSong()); paint(); } },
    onOpen(first) { openDock(first || dock.hidden); closed = dock.hidden; },
    onConnect() { if (!closed && !(desk && desk.open)) openDock(true); },
    onKey: (m) => !(desk && desk.open) && !!noteView && noteView.key(m), onPad: (n, vel) => !!desk && desk.pad(n, vel),
    onControl: (cc, v) => { if (!desk || !desk.control(cc, v)) knobs.control(cc, v); }, onPick: (id) => { knobs.setKind(id); paintTune(); },
  });
  const pads = Pads.mount($('dockPads'), {
    getHarmony() {
      const st = live(), on = !!(lastBar && st && st.playing), s = st ? st.A : byCode[firstSong()].song;
      return { key: st ? st.key : s.key, mode: on ? lastBar.mode : s.mode, chordDeg: on ? lastBar.chordDeg : s.prog[0], playing: !!(st && st.playing),
        nextDeg: on ? lastBar.nextChordDeg : null, thenDeg: on ? lastBar.thenChordDeg : null, nextIn: on ? lastBar.nextChordIn : null, barAt: on ? lastBar.t : null, bpm: on ? lastBar.bpm : null };
    },
    onNote: keys.onNote, onLead: syncAdded,
  });
  keys.attach(pads);
  pads.showKeys(48, wide.matches ? 15 : 8);                    // C3 up: where a 25-key keyboard starts
  $('dockClose').onclick = () => { closed = true; openDock(false); };
  // Your own sound, and the MiniLab's knobs over the song (js/song-knobs.js).
  const api = { preview, outside, playFrom, loadSong, loopPart, playPause, editNote, openDock, bar: () => lastBar, onPaint: (f) => painters.push(f), saving: () => saving, say, songs, code, lineOf, verdict, judge, playSong, openSong, claudeText, tune, undo, tweakOf, songOf: (c) => byCode[c].song, canUndo: (c) => !!(undos[c] || []).length, setView, partsOf, keys, pads, repaint: () => paintTune(true), notes: () => notes, get now() { return now; }, get open() { return open; } };
  knobs = api.knobs = SongKnobs.create({ room: api, box: $('keysSound'), say: (text) => { if (dock.hidden) say(text); else keys.tell(text); } });
  $('soundBtn').onclick = () => { const box = $('keysSound'); box.hidden = !box.hidden; $('soundBtn').setAttribute('aria-expanded', String(!box.hidden)); $('soundBtn').classList.toggle('gold', !box.hidden); };

  const where = () => {
      const st = live(), on = !!(now && st && st.playing), c = on ? now : open || now || firstSong(), here = on && lastBar;
      return { code: c, section: here ? lastBar.section : byCode[c].song.sections[Math.min(part, byCode[c].song.sections.length - 1)].name, t: here ? lastBar.t : null, bar: here ? lastBar.bar : null, bpm: here ? lastBar.bpm : byCode[c].song.bpm, now: on ? eng().ctx.currentTime : 0, playing: on };
  };
  beat = SongBeat.create({ room: api, box: $('dockBeat'), hear, where });
  noteView = api.noteView = SongNotes.create({ room: api, box: $('dockNotes'), picker: $('notesPick'), hear, where, loop: loopPart,
    giveBack(l) { if (!keys.has(l)) return false; keys.take(l); return true; } });
  for (const b of $('dockView').children) b.onclick = () => setView(b.dataset.view);
  setView('piano');

  paint();
  window.SongRoom = api;   // for the checks
  // The one-song screen (js/song-desk.js), over this page: #desk opens it.
  desk = api.desk = window.SongDesk.create({ room: api, box: $('desk') }); $('deskBtn').onclick = () => { location.hash = 'desk'; };
})();
