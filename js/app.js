// app.js — connects the screen (index.html) to the music (instruments, composer, mixer, piano).
(function () {
  'use strict';
  const C = Composer, LAYERS = Band.LAYERS, $ = (id) => document.getElementById(id);
  const newSeed = () => 1 + Math.floor(Math.random() * 99999);
  const SAVE_KEY = 'afroMixer.saved';

  const ui = { style: 'afro', mixLen: 4, draggingBlend: false, draggingTempo: false, force: {}, key: 0, saved: [] };
  try { ui.saved = JSON.parse(localStorage.getItem(SAVE_KEY) || '[]'); } catch (e) { ui.saved = []; }

  // A song and an "up next" exist before any sound does, so the screen has something to show.
  let ctx = null, band = null, player = null, recorder = null, piano = null;
  let firstSong = C.makeSong(ui.style, newSeed()), firstNext = C.makeSong(ui.style, newSeed());
  const songA = () => (player ? player.state.A : firstSong), songB = () => (player ? player.state.B : firstNext);

  // Browsers only allow sound after a click or key press, so the sound engine is built on first use.
  function audio() {
    if (band) { if (ctx.state !== 'running') ctx.resume(); return band; }
    ctx = new AudioContext({ latencyHint: 'interactive' });      // 'interactive' = smallest delay the computer can manage
    band = Band.createBand(ctx); player = Mixer.createPlayer(ctx, band);
    player.state.makeNext = () => C.makeSong(ui.style, newSeed());
    player.load(firstSong); player.queue(firstNext); player.setAutoMix($('automix').checked);
    for (const l of LAYERS) { band.setFader(l, faderGain(l)); player.setForce(l, ui.force[l]); }
    band.setVolume($('volume').value / 80); band.setPianoVolume($('pianoVol').value / 100);
    return band;
  }
  const hint = (text) => { $('blendHint').textContent = text; };

  // ---------- style, key, tempo ----------
  for (const id of C.STYLE_IDS) {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = C.STYLES[id].name; b.dataset.id = id;
    b.onclick = () => chooseStyle(id); $('styles').appendChild(b);
  }
  C.NOTE_NAMES.forEach((name, k) => {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = name; b.dataset.key = k;
    b.onclick = () => {
      if (player) player.setKey(k); else firstSong.key = k;
      if (player && player.state.playing) b.classList.add('pending'); else { paintKey(k, songA().mode); paintHelper(k, songA().mode, songA().prog[0]); }
    };
    $('keys').appendChild(b);
  });
  function paintStyles() { for (const b of $('styles').children) b.classList.toggle('on', b.dataset.id === ui.style); }
  function paintKey(key, mode) {
    ui.key = key;
    for (const b of $('keys').children) { b.classList.toggle('on', +b.dataset.key === key); b.classList.remove('pending'); }
    $('modeLabel').textContent = '· ' + C.NOTE_NAMES[key] + ' ' + mode + (mode === 'dorian' ? ' (a brighter minor)' : '');
  }
  function paintTempo(bpm) { $('bpm').textContent = Math.round(bpm); if (!ui.draggingTempo) $('tempo').value = Math.round(bpm); }
  function paintHelper(key, mode, chordDeg) { if (piano) piano.setHarmony(C.scalePitchClasses(key, mode), C.chordPitchClasses(key, mode, chordDeg)); }

  function chooseStyle(id) {
    ui.style = id; paintStyles();
    const song = C.makeSong(id, newSeed());
    if (!player || !player.state.playing) {                    // not playing: just swap the song
      if (player) { player.load(song); player.queue(C.makeSong(id, newSeed())); } else { firstSong = song; firstNext = C.makeSong(id, newSeed()); }
      paintSongs(); paintKey(song.key, song.mode); paintTempo(song.bpm); paintHelper(song.key, song.mode, song.prog[0]); return;
    }
    if (player.state.blending) { player.queue(song); hint('A blend is running. ' + C.STYLES[id].name + ' plays right after it.'); return; }
    // A style tap is not a "press again": while a blend is waiting for its phrase line it only swaps what is up next.
    if (player.state.armed || player.state.wash) { player.queue(song); paintSongs(); hint('Up next is now ' + C.STYLES[id].name + '. The mix that is waiting starts as planned.'); return; }
    player.queue(song); paintSongs(); pressNext(C.STYLES[id].name);
  }
  $('tempo').addEventListener('pointerdown', () => { ui.draggingTempo = true; });
  $('tempo').addEventListener('change', () => { ui.draggingTempo = false; });
  $('tempo').addEventListener('input', (e) => { const v = +e.target.value; if (player) player.setTempo(v); else firstSong.bpm = v; $('bpm').textContent = v; });

  // ---------- play / stop ----------
  $('play').onclick = async () => {
    audio(); await ctx.resume();
    if (player.state.playing) player.stop(); else player.start();
    $('play').classList.toggle('on', player.state.playing); $('play').textContent = player.state.playing ? 'Stop' : 'Play';
    for (const l of LAYERS) paintLayerState(l); paintPlayingNow();
  };
  $('volume').addEventListener('input', (e) => { if (band) band.setVolume(e.target.value / 80); });

  // ---------- now playing, up next, blend ----------
  const code = (s) => s.styleId + '-' + s.seed;
  function paintSongs() {
    const a = songA(), b = songB();
    $('nowName').textContent = a.name; $('nowTag').textContent = a.style + ' · code ' + code(a);
    $('nextName').textContent = b ? b.name : '-'; $('nextTag').textContent = b ? b.style + ' · code ' + code(b) : '';
  }
  function queueSong(song) {
    if (player && player.queue(song) === 'after') { hint('"' + song.name + '" plays right after the song that is mixing in now.'); return false; }
    if (!player) firstNext = song;
    paintSongs(); return true;
  }
  // "Next song" while playing: say what will happen at once, then the bar-by-bar messages take over (see onMusicEvent).
  const bars = (n) => n + (n === 1 ? ' bar' : ' bars');
  function pressNext(what) {
    const st = player.state, did = player.nextSong(ui.mixLen), into = what || (st.B ? '"' + st.B.name + '"' : 'the next song');
    if (did === 'wait') { const wait = st.armed.at - st.barA + 1; hint('Next song: ' + into + ' starts mixing in ' + (wait <= 1 ? 'on the next bar' : 'on the phrase line, in ' + bars(wait)) + ' (' + (st.armed.quick ? 'quick mix, 4 bars' : 'long blend, 16 bars') + '). Press Next song again ' + (st.armed.quick ? 'to cut.' : 'for a quick mix.')); }
    else if (did === 'quick') hint(st.blending ? 'Stepped up to a quick mix: it finishes within 4 bars. Press again to cut.' : 'Stepped up to a quick mix: it starts within 4 bars. Press again to cut.');
    else if (did === 'cut') hint('Stepped up to a cut: ' + into + ' on the next bar.');
    else if (did === 'wash') hint('A wash is already on its way out.');
  }
  for (const b of $('mixLen').children) b.onclick = () => { ui.mixLen = +b.dataset.len; for (const c of $('mixLen').children) c.classList.toggle('on', c === b); };
  $('nextBtn').onclick = () => {
    audio();
    if (player.state.playing) pressNext();
    else { const s = player.state.B; player.load(s); player.queue(player.state.makeNext()); paintSongs(); paintKey(s.key, s.mode); paintTempo(s.bpm); paintHelper(s.key, s.mode, s.prog[0]); }
  };
  // "Cut": the fast way out. The receipt is shown at once; "Now playing" follows when the song changes.
  $('cutBtn').onclick = () => {
    audio();
    if (!player.state.playing) { hint('Cut works while music is playing. Press Play first.'); return; }
    const into = player.state.B ? '"' + player.state.B.name + '"' : null;
    hint(player.cut() ? 'Cutting to ' + into + ' on the next bar.' : 'Nothing is up next to cut to. Pick a style first.');
  };
  // "Wash": the soft way out. Two bars of the playing song dissolving into the room echo, then the next song lands.
  $('washBtn').onclick = () => {
    audio();
    if (!player.state.playing) { hint('Wash works while music is playing. Press Play first.'); return; }
    const into = player.state.B ? '"' + player.state.B.name + '"' : null;
    hint(player.wash() ? 'Washing out: ' + into + ' lands in 2 bars.' : 'Nothing is up next to wash into. Pick a style first.');
  };
  $('surprise').onclick = () => { const id = C.STYLE_IDS[Math.floor(Math.random() * C.STYLE_IDS.length)]; if (queueSong(C.makeSong(id, newSeed()))) hint('Up next is a surprise: ' + C.STYLES[id].name + '.'); };
  $('automix').addEventListener('change', (e) => { if (player) player.setAutoMix(e.target.checked); });
  $('blend').addEventListener('pointerdown', () => { ui.draggingBlend = true; });
  $('blend').addEventListener('change', () => { ui.draggingBlend = false; });
  $('blend').addEventListener('input', (e) => { audio(); player.setBlend(e.target.value / 100); });

  // ---------- layers: see what is playing, switch instruments on and off, fade them ----------
  // Each layer has three settings: the song decides (default), On (always plays), Off (silent).
  // Fader at 80 = the mix as designed. Below that it fades out smoothly; above it is a small boost.
  const lastHit = {};
  function faderGain(layer) {
    if (ui.force[layer] === 'off') return 0;
    const v = +document.querySelector('#f-' + layer + ' input').value;
    return v <= 80 ? Math.pow(v / 80, 1.5) : 1 + (v - 80) / 20 * 0.25;
  }
  function setForce(layer, mode) {
    if (mode === 'on' || mode === 'off') ui.force[layer] = mode; else delete ui.force[layer];
    if (player) player.setForce(layer, mode);
    if (band) band.setFader(layer, faderGain(layer));
    const box = $('f-' + layer);
    box.classList.toggle('forced-on', mode === 'on'); box.classList.toggle('forced-off', mode === 'off');
    box.querySelector('.on-btn').classList.toggle('pressed', mode === 'on'); box.querySelector('.off-btn').classList.toggle('pressed', mode === 'off');
    paintLayerState(layer);
  }
  // The small word under each name: what this layer is doing right now.
  function paintLayerState(layer, level) {
    const box = $('f-' + layer); if (level !== undefined) box.dataset.level = level;
    const live = +box.dataset.level > 0, f = ui.force[layer];
    box.classList.toggle('live', live && f !== 'off');
    box.querySelector('.state').textContent = f === 'off' ? 'off' : (f === 'on' ? 'on' : (player && player.state.playing ? (live ? 'playing' : 'resting') : 'song decides'));
  }
  function paintPlayingNow() {
    if (!player || !player.state.playing) { $('playingNow').textContent = 'Press Play to hear who is in.'; return; }
    const names = LAYERS.filter((l) => $('f-' + l).classList.contains('live')).map((l) => Band.LAYER_LABELS[l]);
    $('playingNow').textContent = names.length ? names.join(' · ') : 'Nobody (every layer is off)';
  }
  for (const layer of LAYERS) {
    const box = document.createElement('div'); box.className = 'fader'; box.id = 'f-' + layer; box.dataset.level = 0;
    box.innerHTML = '<span class="dot"></span><input type="range" min="0" max="100" value="80" aria-label="' + Band.LAYER_LABELS[layer] + ' level"><label>' + Band.LAYER_LABELS[layer] + '</label><small class="state">song decides</small>' +
      '<div class="onoff"><button class="btn on-btn" title="Always play this instrument">On</button><button class="btn off-btn" title="Silence this instrument">Off</button></div>';
    box.querySelector('input').addEventListener('input', () => { if (band) band.setFader(layer, faderGain(layer)); });
    box.querySelector('.on-btn').onclick = () => setForce(layer, ui.force[layer] === 'on' ? 'auto' : 'on');       // press again to hand it back to the song
    box.querySelector('.off-btn').onclick = () => setForce(layer, ui.force[layer] === 'off' ? 'auto' : 'off');
    $('faders').appendChild(box);
  }
  $('allOn').onclick = () => { for (const l of LAYERS) setForce(l, 'on'); };
  $('allAuto').onclick = () => { for (const l of LAYERS) setForce(l, 'auto'); };

  // ---------- your piano ----------
  piano = Piano.createPiano($('pianoKeys'), {
    getBand: audio,
    onNote: (midi, vel, source) => { burst((midi - 40) / 50, 0.55, 5, '#ff7a59'); logNoteOn(midi, vel, source); },
    onNoteOff: (midi, source) => logNoteOff(midi, source),
    onOctave: (o) => { $('octave').textContent = (o > 0 ? '+' : '') + o; },
    onSustain: (on) => { $('sustain').textContent = on ? 'sustain' : ''; ui.sustain = on; },
    onMIDIDevices: (names) => paintMIDI(names),
    onControl: (cc, v) => {
      // The mod wheel (1) and the volume controller (7) set the piano's volume. Any other knob is only named, so we
      // can see which number each knob sends and give it a job later.
      if (cc === 1 || cc === 7) { $('pianoVol').value = Math.round(v * 150); if (band) band.setPianoVolume(v * 1.5); $('midiMsg').textContent = 'Piano volume ' + Math.round(v * 100) + '% (controller ' + cc + ')'; }
      else $('midiMsg').textContent = 'Knob or slider ' + cc + ' moved (' + Math.round(v * 127) + '). It has no job yet.';
    },
  });
  $('snap').addEventListener('change', (e) => piano.setSnap(e.target.checked));
  $('pianoVol').addEventListener('input', (e) => { if (band) band.setPianoVolume(e.target.value / 100); });

  // ---------- your MIDI keyboard ----------
  // Once Chrome has said yes, the page connects by itself on every visit and whenever a keyboard is plugged in.
  function paintMIDI(names) {
    const on = names.length > 0;
    $('midiBtn').classList.toggle('on', on);
    $('midiBtn').textContent = on ? '● ' + names[0] + (names.length > 1 ? ' +' + (names.length - 1) : '') : 'Connect MIDI keyboard';
    $('midiMsg').textContent = on ? 'Connected. Play!' + (player && player.state.playing ? '' : ' Press Play to hear the band.') : 'No keyboard found. Plug it in by USB; it connects by itself.';
  }
  $('midiBtn').onclick = async () => { audio(); $('midiMsg').textContent = 'Asking Chrome for MIDI…'; const r = await piano.connectMIDI(); if (!r.ok || !r.names.length) $('midiMsg').textContent = r.message; };
  piano.connectMIDI(true).then((r) => { if (!r.ok && !r.quiet) $('midiMsg').textContent = r.message; });

  // ---------- copy for Claude ----------
  // Remembers what you played in the last 20 seconds: which note, how hard, how long, and where it fell in the
  // music (bar, beat, sixteenth, chord). "Copy for Claude" turns that into text you paste into a chat with Claude,
  // with a line for what you want changed. Times use the sound engine's clock, the same one the band plays on.
  const LOG_SECONDS = 20, noteLog = [], openNotes = new Map();
  let lastBar = null;                                   // the latest 'bar' event: chord and section that are playing
  function placeOf(t) {                                 // where a moment falls in the song, or null when stopped
    if (!player || !player.state.playing) return null;
    const c = player.clock(), s16 = 60 / c.bpm / 4, at = c.step - (c.t - t) / s16;
    const nextBarStep = Math.ceil(c.step / 16) * 16, rel = at - nextBarStep, barsBack = Math.floor(rel / 16);
    const song = songA(), bar = ((c.bar + barsBack) % song.totalBars + song.totalBars) % song.totalBars, inBar = rel - barsBack * 16;
    return { bar, step: Math.round(inBar * 10) / 10, at };
  }
  function logNoteOn(midi, vel, source) {
    const t = ctx ? ctx.currentTime : performance.now() / 1000;
    const n = { midi, vel, src: source.split(':')[0], t0: t, t1: null, place: placeOf(t), chord: lastBar ? lastBar.chord : '', section: lastBar ? lastBar.section : '' };
    noteLog.push(n); openNotes.set(source, n);
    while (noteLog.length && noteLog[0].t0 < t - LOG_SECONDS - 10) noteLog.shift();
  }
  function logNoteOff(midi, source) { const n = openNotes.get(source); if (n) { n.t1 = ctx ? ctx.currentTime : performance.now() / 1000; openNotes.delete(source); } }
  const noteName = (m) => C.NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
  function claudeText() {
    const now = ctx ? ctx.currentTime : performance.now() / 1000, notes = noteLog.filter((n) => n.t0 >= now - LOG_SECONDS);
    if (!notes.length) return null;
    const song = songA(), key = player ? player.state.key : song.key, bpm = Math.round(player ? player.state.bpm : song.bpm);
    const scale = C.scalePitchClasses(key, song.mode), s16 = 60 / bpm / 4, from = notes[0].t0;
    const L = [];
    L.push('What I played on the piano in the Afro House Mixer (last ' + Math.round(Math.max(1, now - from)) + ' s, ' + notes.length + ' notes)');
    L.push('Song: "' + song.name + '" · code ' + song.styleId + '-' + song.seed + ' · style ' + song.style + ' · key ' + C.NOTE_NAMES[key] + ' ' + song.mode + ' · ' + bpm + ' bpm');
    L.push('Piano: octave ' + $('octave').textContent + ' · stay in key ' + ($('snap').checked ? 'on' : 'off') + ' · volume ' + $('pianoVol').value + '% · music ' + (player && player.state.playing ? 'playing' : 'stopped'));
    L.push('');
    L.push('Notes (bar.beat.16th = where it fell in the song; len in 16ths; vel 0-1; * = outside the key):');
    for (const n of notes) {
      const len = ((n.t1 === null ? now : n.t1) - n.t0) / s16, out = scale.includes(n.midi % 12) ? ' ' : '*';
      let where;
      if (n.place) { const st = Math.max(0, n.place.step), beat = Math.floor(st / 4) + 1, six = Math.floor(st % 4) + 1; where = (n.place.bar + 1) + '.' + beat + '.' + six; }
      else where = '+' + (n.t0 - from).toFixed(2) + 's';
      L.push('  ' + where.padEnd(9) + noteName(n.midi).padEnd(5) + out + ' len ' + len.toFixed(1).padStart(4) + '  vel ' + n.vel.toFixed(2) + (n.chord ? '  over ' + n.chord : '') + (n.section ? ' (' + n.section + ')' : '') + (n.src === 'midi' ? '' : '  [' + (n.src === 'key' ? 'computer keys' : 'screen') + ']'));
    }
    // A picture of the rhythm: one character per sixteenth, four bars a line, from the first note's bar.
    const placed = notes.filter((n) => n.place);
    if (placed.length) {
      const start = Math.floor(placed[0].place.at / 16) * 16, end = Math.ceil((placed[placed.length - 1].place.at + 1) / 16) * 16;
      const grid = Array.from({ length: Math.min(end, start + 128) - start }, () => '.');
      for (const n of placed) { const i = Math.round(n.place.at) - start; if (i >= 0 && i < grid.length) grid[i] = grid[i] === '.' ? 'x' : '#'; }
      L.push('');
      L.push('Rhythm (x = a note, # = several, . = rest; one character per 16th, a space between beats, one bar per line):');
      for (let b = 0; b < grid.length; b += 16) L.push('  ' + [0, 4, 8, 12].map((q) => grid.slice(b + q, b + q + 4).join('')).join(' '));
    }
    L.push('');
    L.push('What I want: ');
    return { text: L.join('\n'), count: notes.length };
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall back below */ }
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove(); return ok;
  }
  $('claudeBtn').onclick = async () => {
    const out = claudeText();
    if (!out) { $('claudeMsg').textContent = 'Play something first (the last 20 seconds are kept).'; return; }
    window.__claudeText = out.text;                     // for the check script and the browser console
    $('claudeMsg').textContent = (await copyText(out.text)) ? 'Copied ' + out.count + ' note' + (out.count === 1 ? '' : 's') + '. Paste into Claude and say what you want.' : 'Could not copy. Your browser blocked it.';
  };

  // ---------- listening notes (js/listen-log.js) ----------
  // "Note this moment" remembers the moment you pressed it; one tap on a tag then saves it. The log itself also
  // writes a line whenever the output reaches the clip ceiling or a beat is late. It only looks at the engine.
  ListenLog.attach(() => (band ? { ctx, band, player } : null));
  let noteSnap = null, clearArmed = 0;
  function paintNotes() { const n = ListenLog.count(); $('noteCount').textContent = n.notes + ' note' + (n.notes === 1 ? '' : 's') + ' · ' + n.measured + ' measured event' + (n.measured === 1 ? '' : 's') + ' kept'; }
  function openNote() {
    noteSnap = ListenLog.snapshot();
    $('noteWhere').textContent = 'This moment: ' + (noteSnap.bar ? noteSnap.section + ', bar ' + noteSnap.bar + ', beat ' + noteSnap.beat + ' of ' + noteSnap.code : (noteSnap.code ? noteSnap.code + ' (music stopped)' : 'before the first Play')) + '. Tap a tag to save it.';
    $('notePanel').classList.add('open');
  }
  function saveNote(tag) {
    const e = ListenLog.note(tag, $('noteText').value, noteSnap || undefined);
    noteSnap = null; $('noteText').value = ''; $('notePanel').classList.remove('open'); paintNotes();
    $('noteMsg').textContent = 'Saved "' + (e.tag || 'note') + '"' + (e.bar ? ' at ' + e.section + ', bar ' + e.bar + ', beat ' + e.beat : '') + '.';
  }
  for (const tag of ListenLog.TAGS) { const b = document.createElement('button'); b.className = 'chip'; b.textContent = tag; b.dataset.tag = tag; b.onclick = () => saveNote(tag); $('noteTags').appendChild(b); }
  $('noteBtn').onclick = openNote;
  $('noteSave').onclick = () => saveNote('');
  $('noteCancel').onclick = () => { noteSnap = null; $('notePanel').classList.remove('open'); };
  $('noteText').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveNote(''); });
  document.addEventListener('keydown', (e) => {          // N = note this moment (not while typing, not with Cmd/Ctrl)
    const t = e.target; if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || (t && (t.tagName === 'INPUT' && t.type === 'text' || t.tagName === 'TEXTAREA'))) return;
    if (e.key.toLowerCase() === 'n') openNote();
  });
  $('notesCopy').onclick = async () => {
    const text = ListenLog.text(); window.__listenText = text;      // for the check script and the browser console
    const n = ListenLog.count();
    $('noteMsg').textContent = !(n.notes + n.measured) ? 'Nothing to copy yet.' : ((await copyText(text)) ? 'Copied ' + n.notes + ' note' + (n.notes === 1 ? '' : 's') + ' and ' + n.measured + ' measured event' + (n.measured === 1 ? '' : 's') + '. Paste into Claude.' : 'Could not copy. Your browser blocked it.');
  };
  $('notesClear').onclick = () => {                       // two presses, so one slip cannot wipe the notes
    const n = ListenLog.count();
    if (!(n.notes + n.measured)) { $('noteMsg').textContent = 'Nothing to clear.'; return; }
    if (Date.now() - clearArmed > 4000) { clearArmed = Date.now(); $('noteMsg').textContent = 'Press Clear again to forget ' + (n.notes + n.measured) + ' entries.'; return; }
    clearArmed = 0; ListenLog.clear(); paintNotes(); $('noteMsg').textContent = 'Cleared.';
  };
  paintNotes(); setInterval(paintNotes, 2000);

  // ---------- saved songs and song codes ----------
  function paintSaved() {
    const ul = $('saved'); ul.innerHTML = '';
    if (!ui.saved.length) { ul.innerHTML = '<li><span class="muted">Nothing saved yet.</span></li>'; return; }
    ui.saved.forEach((s, i) => {
      const li = document.createElement('li'), label = document.createElement('span'), q = document.createElement('button'), x = document.createElement('button');
      label.textContent = s.name + ' · ' + s.style + ' · ' + C.NOTE_NAMES[s.key] + ' · ' + s.bpm + ' bpm · ' + s.styleId + '-' + s.seed;
      q.className = 'btn'; q.textContent = 'Queue'; x.className = 'btn'; x.textContent = 'Remove';
      q.onclick = () => {            // a saved song comes in at whatever key is playing (so the blend is smooth); the hint says where it was saved
        const song = C.makeSong(s.styleId, s.seed); song.key = s.key; song.bpm = s.bpm;
        if (queueSong(song)) hint('"' + song.name + '" is up next. It mixes in at the key that is playing; you saved it in ' + C.NOTE_NAMES[s.key] + ' (press ' + C.NOTE_NAMES[s.key] + ' under Key to go there).');
      };
      x.onclick = () => { ui.saved.splice(i, 1); localStorage.setItem(SAVE_KEY, JSON.stringify(ui.saved)); paintSaved(); };
      li.append(label, q, x); ul.appendChild(li);
    });
  }
  $('saveBtn').onclick = () => {
    const a = songA(), entry = { styleId: a.styleId, seed: a.seed, name: a.name, style: a.style, key: player ? player.state.key : a.key, bpm: Math.round(player ? player.state.bpm : a.bpm) };
    if (!ui.saved.some((s) => s.styleId === entry.styleId && s.seed === entry.seed && s.key === entry.key && s.bpm === entry.bpm)) ui.saved.unshift(entry);
    localStorage.setItem(SAVE_KEY, JSON.stringify(ui.saved)); paintSaved();
  };
  $('seedBtn').onclick = () => {
    const m = /^\s*([a-z0-9]+)-(\d{1,9})\s*$/i.exec($('seedBox').value);
    if (!m || !C.STYLES[m[1].toLowerCase()]) { hint('Codes look like afro-12345. Styles: ' + C.STYLE_IDS.join(', ') + '.'); return; }
    const song = C.makeSong(m[1].toLowerCase(), +m[2]); if (queueSong(song)) hint('"' + song.name + '" is up next.');
  };

  // ---------- record what you hear ----------
  $('recBtn').onclick = () => {
    audio();
    if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
    if (!window.MediaRecorder) { $('recMsg').textContent = 'This browser cannot record.'; return; }
    const tap = ctx.createMediaStreamDestination(); band.output.connect(tap);
    const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t)), chunks = [];
    recorder = new MediaRecorder(tap.stream, mime ? { mimeType: mime } : undefined);
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      band.output.disconnect(tap);
      const type = recorder.mimeType || mime || 'audio/webm', ext = type.includes('mp4') ? 'm4a' : 'webm';
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(chunks, { type })); const d = new Date(), two = (n) => String(n).padStart(2, '0');      // your local date and time, for the file name
      a.download = 'afro-mixer-take-' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds()) + '.' + ext; a.click();
      $('recBtn').classList.remove('on'); $('recBtn').textContent = 'Record'; $('recMsg').textContent = 'Saved ' + a.download + ' to your Downloads folder.';
    };
    recorder.start(); $('recBtn').classList.add('on'); $('recBtn').textContent = 'Stop recording'; $('recMsg').textContent = 'Recording… press again to stop and save.';
  };

  // Clicking a button should not leave it "focused", or Space (the sustain pedal) would press it again.
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b) b.blur(); });

  // ---------- sparks ----------
  const canvas = $('sparks'), g = canvas.getContext('2d'), sparks = []; let pulse = 0, W = 0, H = 0;
  function resize() { const r = canvas.getBoundingClientRect(), d = window.devicePixelRatio || 1; W = r.width; H = r.height; canvas.width = W * d; canvas.height = H * d; g.setTransform(d, 0, 0, d, 0, 0); }
  window.addEventListener('resize', resize); resize();
  function burst(xFrac, yFrac, count, color) {
    const x = Math.max(0.02, Math.min(0.98, xFrac)) * W, y = yFrac * H;
    for (let i = 0; i < count; i++) { const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 2.2; sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.6, life: 1, size: 1 + Math.random() * 2.2, color }); }
    if (sparks.length > 500) sparks.splice(0, sparks.length - 500);
  }
  function drawSparks() {
    g.clearRect(0, 0, W, H);
    if (pulse > 0.01) { g.fillStyle = 'rgba(242,181,68,' + (pulse * 0.16).toFixed(3) + ')'; g.fillRect(0, H * (1 - pulse * 0.5), W, H); pulse *= 0.9; }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]; s.x += s.vx; s.y += s.vy; s.vy += 0.03; s.life -= 0.018;
      if (s.life <= 0) { sparks.splice(i, 1); continue; }
      g.globalAlpha = s.life; g.fillStyle = s.color; g.beginPath(); g.arc(s.x, s.y, s.size * s.life, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
  }

  // ---------- the screen's own loop: about 60 times a second ----------
  let frameCount = 0, saxX = 0.2;
  function onMusicEvent(e) {
    if (e.type === 'hit') {
      lastHit[e.layer] = performance.now();          // makes this layer's light flash
      if (e.layer === 'kick') pulse = 1;
      else if (e.layer === 'guitar') burst(0.1 + Math.random() * 0.8, 0.65, 3, '#ffb38a');
      else if (e.layer === 'bells') burst(0.1 + Math.random() * 0.8, 0.15 + Math.random() * 0.4, 12, Math.random() < 0.5 ? '#ffe9a8' : '#f2b544');
      else if (e.layer === 'pluck') burst(0.1 + Math.random() * 0.8, 0.8, 2, '#3fd0b6');
      else if (e.layer === 'sax') { saxX = (saxX + 0.07) % 0.9; burst(0.05 + saxX, 0.45, 6, '#b08cff'); }
    } else if (e.type === 'song') { paintSongs(); ui.style = songA().styleId; paintStyles(); if (player.state.playing) hint('Now playing "' + songA().name + '".'); }
    else if (e.type === 'bar') {
      const a = songA(); lastBar = e; ListenLog.onBar(e);
      $('chord').textContent = e.chord; $('where').textContent = e.section + ' · bar ' + (e.bar % a.totalBars + 1) + ' of ' + a.totalBars;
      paintKey(e.key, e.mode); paintTempo(e.bpm); paintHelper(e.key, e.mode, e.chordDeg);
      if (!ui.draggingBlend) $('blend').value = Math.round(e.blend * 100);
      if (e.safe) hint('Something went wrong. Looping these 8 bars so the music keeps going. Press Next song or Cut to move on.');
      else if (e.wash) hint('Washing out… ' + e.wash + ' of 2 bars.');
      else if (e.mix && e.mix.state === 'wait') hint('Next song starts in ' + bars(e.mix.bars) + ', on the phrase line. Press Next song again ' + (e.mix.quick ? 'to cut.' : 'for a quick mix.'));
      else if (e.mix && e.mix.auto) hint('Mixing in "' + (songB() ? songB().name : 'the next song') + '"… ' + e.mix.done + ' of ' + bars(e.mix.len) + '.');
      for (const l of LAYERS) paintLayerState(l, e.levels[l]);
      paintPlayingNow();
    }
  }
  const meterData = new Float32Array(1024);
  function frame() {
    requestAnimationFrame(frame); frameCount++;
    if (player) for (const e of player.drainUI(ctx.currentTime)) onMusicEvent(e);
    drawSparks();
    const nowMs = performance.now();                 // each layer's light: bright the instant it plays a note, then fades
    for (const l of LAYERS) { const glow = Math.max(0, 1 - (nowMs - (lastHit[l] || -1e9)) / 260); $('f-' + l).firstElementChild.style.background = glow > 0.02 ? 'rgba(63,208,182,' + (0.25 + 0.75 * glow).toFixed(2) + ')' : ''; }
    if (band) {
      band.analyser.getFloatTimeDomainData(meterData); let peak = 0; for (let i = 0; i < meterData.length; i++) peak = Math.max(peak, Math.abs(meterData[i]));
      $('meter').firstElementChild.style.width = Math.min(100, peak * 100) + '%';
      if (frameCount % 30 === 0) {
        const st = player.state, delay = (ctx.baseLatency + (ctx.outputLatency || 0)) * 1000;
        $('status').textContent = (st.playing ? 'Playing' : 'Stopped') + ' · clock: ' + st.played + ' steps played, ' + st.late + ' dropped · sound delay about ' + delay.toFixed(0) + ' ms · ' + (ctx.sampleRate / 1000).toFixed(1) + ' kHz';
      }
    }
  }

  paintStyles(); paintSongs(); paintSaved(); paintKey(firstSong.key, firstSong.mode); paintTempo(firstSong.bpm); paintHelper(firstSong.key, firstSong.mode, firstSong.prog[0]);
  requestAnimationFrame(frame);

  window.__mixer = { get player() { return player; }, get band() { return band; }, audio };   // handy for poking around in the browser console
})();
