// app.js — connects the screen (index.html) to the music (instruments, composer, mixer, piano).
(function () {
  'use strict';
  const C = Composer, LAYERS = Band.LAYERS, LIVE = Band.LIVE, $ = (id) => document.getElementById(id);
  const newSeed = () => 1 + Math.floor(Math.random() * 99999);
  // The DJ's memory, shared with the phone app and the Song Room: what you love, and what you never want to hear again.
  const brain = DJBrain.create();
  const newSong = (style) => { let s = null; for (let i = 0; i < 20; i++) { s = C.makeSong(style, newSeed()); if (!brain.isNot(s)) break; } return s; };

  // sound = what your keys play (Band.LIVE); aside = the band's layer that is quiet while you play yours; original = you
  // are listening to a sound as made, without your sliders.
  const ui = { sound: 'piano', aside: null, original: false, style: 'afro', mixLen: 4, draggingBlend: false, draggingTempo: false, force: {}, key: 0 };

  const FEEL_KEY = 'afroMixer.feel', feel = { roll: 0, hole: false, tension: false };       // the Feel panel, kept on this device
  try { const f = JSON.parse(localStorage.getItem(FEEL_KEY) || '{}'); feel.roll = Math.max(0, Math.min(1, +f.roll || 0)); feel.hole = !!f.hole; feel.tension = !!f.tension; } catch (e) { /* unreadable: off */ }

  // A song and an "up next" exist before any sound does, so the screen has something to show.
  let ctx = null, band = null, player = null, recorder = null, piano = null, fx = null, mini = null, shift = null;   // mini = the pads and the pitch strip, shift = the second layer (js/minilab.js)
  const asked = SongLink.asked();                                // "Open in Mixer" in the Song Room: index.html?song=afro-42
  if (asked) ui.style = asked.song.styleId;
  let firstSong = asked ? asked.song : newSong(ui.style), firstNext = newSong(ui.style);
  const songA = () => (player ? player.state.A : firstSong), songB = () => (player ? player.state.B : firstNext);

  // Keys on a MIDI keyboard do not count as a click, so Chrome can keep the page silent while you play. Then the page asks
  // for one click, and drops keys until it comes (they would all sound at once).
  let locked = false, lockTimer = 0, tuning = false, lab = null, labDue = 0;           // lab = the picture of the MiniLab in it (js/minilab-view.js); tuning = the "Tune your sound" panel is open (setTuning)
  function canHear() {
    audio(); if (ctx.state === 'running') return true;
    if (!locked && !lockTimer) lockTimer = setTimeout(() => {
      lockTimer = 0; if (ctx.state === 'running') return;
      locked = true; $('midiMsg').textContent = 'No sound yet: Chrome wants one click. Click anywhere on this page, then play.';
    }, 300);
    return !locked;
  }
  const unlock = () => { if (locked) ctx.resume().then(() => { if (!locked) return; locked = false; $('midiMsg').textContent = 'Sound is on. Play!'; }); };
  for (const ev of ['pointerdown', 'pointerup', 'keydown']) document.addEventListener(ev, unlock, true);

  // Browsers only allow sound after a click or key press, so the sound engine is built on first use.
  function audio() {
    if (band) { if (ctx.state !== 'running') ctx.resume(); return band; }
    ctx = new AudioContext({ latencyHint: 'interactive' });      // 'interactive' = smallest delay the computer can manage
    band = Band.createBand(ctx); player = Mixer.createPlayer(ctx, band);
    fx = FX.create(ctx, band, player);                            // the effects the sliders and dials turn up
    // Every song goes in as your version of it, if you changed it in the Song Room (js/song-tweaks.js); else exactly as made.
    const load = player.load, queue = player.queue; player.load = (s) => load(brain.mine(s)); player.queue = (s) => queue(brain.mine(s));
    player.state.makeNext = () => brain.mine(newSong(ui.style));
    player.load(firstSong); player.queue(firstNext); player.setAutoMix($('automix').checked); player.setFeel(feel);
    for (const id in LIVE) wear(id);
    band.setLive(ui.sound); band.setLiveBass(songA().bassType);              // a sound picked, or a slider moved, before the engine existed
    for (const l of LAYERS) { band.setFader(l, faderGain(l)); player.setForce(l, ui.force[l]); }
    band.setVolume($('volume').value / 80); band.setPianoVolume($('pianoVol').value / 100);
    for (const c of [...controls, ...shiftControls]) if (c.apply && c.touched && !c.read) c.apply(c.pos);      // dials moved before the sound engine existed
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
  // The keys that fit, and in words right above them which key and chord that is (the Key panel is a long scroll away).
  function paintHelper(key, mode, chordDeg) { $('keyNowName').textContent = C.NOTE_NAMES[key] + ' ' + mode; $('keyNowChord').textContent = C.chordName(key, mode, chordDeg); $('legendKey').textContent = C.NOTE_NAMES[key] + ' ' + mode; if (piano) piano.setHarmony(C.scalePitchClasses(key, mode, chordDeg), C.chordPitchClasses(key, mode, chordDeg), (mode === 'major' ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10]).map((n) => (key + n) % 12)); }

  function chooseStyle(id) {
    ui.style = id; paintStyles();
    const song = newSong(id);
    if (!player || !player.state.playing) {                    // not playing: just swap the song
      if (player) { player.load(song); player.queue(newSong(id)); } else { firstSong = song; firstNext = newSong(id); }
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

  // ---------- Feel: small touches on top of any song (all off = the song exactly as written) ----------
  function paintFeel() {
    $('feelRoll').value = Math.round(feel.roll * 100); $('feelHole').checked = feel.hole; $('feelTension').checked = feel.tension;
    $('feelRollVal').textContent = feel.roll ? Math.round(feel.roll * 100) + '%' : 'off';
  }
  function setFeel(change) {
    Object.assign(feel, change); if (player) player.setFeel(feel); paintFeel();
    try { localStorage.setItem(FEEL_KEY, JSON.stringify(feel)); } catch (e) { /* not kept, still works */ }
  }
  $('feelRoll').addEventListener('input', (e) => setFeel({ roll: e.target.value / 100 }));
  $('feelHole').addEventListener('change', (e) => setFeel({ hole: e.target.checked }));
  $('feelTension').addEventListener('change', (e) => setFeel({ tension: e.target.checked }));
  $('feelOff').onclick = () => setFeel({ roll: 0, hole: false, tension: false });
  paintFeel();

  // ---------- play / stop ----------
  $('play').onclick = async () => {
    audio(); await ctx.resume();
    if (player.state.playing) { player.stop(); mini.release(); fx.cut(); } else player.start();
    $('play').classList.toggle('on', player.state.playing); $('play').textContent = player.state.playing ? 'Stop' : 'Play';
    $('tunePlay').textContent = player.state.playing ? 'Stop the song' : 'Play a song'; $('tunePlay').classList.toggle('on', player.state.playing);
    for (const l of LAYERS) paintLayerState(l); paintPlayingNow();
  };
  $('volume').addEventListener('input', (e) => { if (band) band.setVolume(e.target.value / 80); });

  // ---------- now playing, up next, blend ----------
  const code = (s) => s.styleId + '-' + s.seed;
  function paintSongs() {
    const a = songA(), b = songB(); if (band) band.setLiveBass(a.bassType);
    $('nowName').textContent = a.name; $('nowTag').textContent = a.style + ' · code ' + code(a) + (a.asMade ? ' · your version' : '');
    $('nextName').textContent = b ? b.name : '-'; $('nextTag').textContent = b ? b.style + ' · code ' + code(b) + (b.asMade ? ' · your version' : '') : '';
    paintLove();
  }
  // Love it and Not this: the same memory as the phone app's buttons.
  function paintLove() { const on = brain.isLoved(songA()); $('loveBtn').classList.toggle('on', on); $('loveBtn').setAttribute('aria-pressed', String(on)); $('loveBtn').textContent = on ? 'Loved' : 'Love it'; }
  const judged = (text) => { $('judgeMsg').textContent = tasteKept() ? text : 'This browser is not saving. It is forgotten when you close this page.'; paintLove(); paintSaved(); };
  const tasteKept = () => { try { return localStorage.getItem(DJBrain.TASTE_KEY) === brain.exportTaste(); } catch (e) { return false; } };
  $('loveBtn').onclick = () => { const a = songA(), yes = brain.love(a); judged(yes ? 'Loved. The phone app will play it, and songs like it, more often.' : 'Taken back.'); };
  $('notBtn').onclick = () => {
    const a = songA(); brain.notThis(a); judged('"' + a.name + '" will not come back by itself.');
    if (songB() && brain.isNot(songB())) queueSong(newSong(ui.style));
    if (player && player.state.playing) { if (!player.state.blending) pressNext(); } else $('nextBtn').click();
  };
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
  const lastHit = {}, groupLevel = {};
  // While you tune, the song keeps playing the instrument you are tuning, even where it would rest. Done hands it back as it was.
  let shown = null, shownWas, backTimer = 0;
  function showcase(layer) {
    if (shown === layer) return; const old = shown; shown = null; if (old) setForce(old, shownWas || 'auto');
    if (layer) { shownWas = ui.force[layer]; shown = layer; setForce(layer, 'on'); }
  }
  const youHave = (layer) => ui.aside === layer && (ui.force[layer] !== 'on' || shown === layer);       // you play this one now (On keeps the band's too)
  function faderGain(layer) {
    if (ui.force[layer] === 'off' || youHave(layer)) return 0;
    const v = +document.querySelector('#f-' + layer + ' input').value, x = groupLevel[GROUP_OF[layer]];      // x = its group's level (Shift + slider 1 to 4)
    return (x === undefined ? 1 : x) * (v <= 80 ? Math.pow(v / 80, 1.5) : 1 + (v - 80) / 20 * 0.25);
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
    const f = ui.force[layer], you = youHave(layer) && f !== 'off', live = +box.dataset.level > 0 && !you;
    box.classList.toggle('live', live && f !== 'off');
    box.querySelector('.state').textContent = f === 'off' ? 'off' : you ? 'you' : (f === 'on' ? 'on' : (player && player.state.playing ? (live ? 'playing' : 'resting') : 'song decides'));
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
  let labLow = 48;                                           // the lowest of the 25 keys in the picture
  const touchOf = (vel) => (ui.sound === 'sax' || ui.sound === 'bass' ? Math.pow(vel, 0.35) : vel);
  piano = Piano.createPiano($('pianoKeys'), {
    getBand: audio, canHear,
    // Sax and bass: light and hard presses are closer together, with a little difference left (listener, 2026-12-30: "more even... don't
    // make it as dramatic"). That MiniLab sent only full and 0.37: 8.6 dB apart as it was, 3 dB now. The piano and the kick are as played.
    // (And while you tune, a key beyond the 25 drawn ones moves the picture to the octave you play in.)
    touch: (vel, n) => { if (tuning && (n < labLow || n > labLow + 24)) { labLow = Math.max(0, Math.min(96, Math.floor(n / 12) * 12)); piano.setRange(labLow, labLow + 24); } return touchOf(vel); },
    onNote: (midi, vel, source) => { clearTimeout(backTimer); shift.touch(); stepAside(LIVE[ui.sound].layer || null); burst((midi - 40) / 50, 0.55, 5, '#ff7a59'); logNoteOn(midi, vel, source); ShowHost.note({ on: true, midi, vel, source }); },
    onNoteOff: (midi, source) => { if (tuning) { clearTimeout(backTimer); backTimer = setTimeout(() => { if (tuning && !piano.holding()) stepAside(null); }, 1500); } logNoteOff(midi, source); ShowHost.note({ on: false, midi, source }); },
    onOctave: (o) => { $('octave').textContent = (o > 0 ? '+' : '') + o; },
    onSustain: (on) => { $('sustain').textContent = on ? 'sustain' : ''; ui.sustain = on; },
    // A pad's note only ever drums or plays an effect. Record, Stop and the rest come from Shift + pad, which has its own numbers
    // (SHIFT_PAD): the lowest piano keys can send the same notes as the pads, and once started recordings (2026-12-29).
    onPad: (n, vel, bank) => { shift.touch(); if (canHear()) mini.hit(bank, n, vel); }, onPadPress: (n, x, bank) => mini.press(bank, n, x), onPadUp: (n, bank) => mini.lift(bank, n),
    onLetGo: () => { if (mini) mini.release(); if (shift) shift.drop(); },
    onBend: (x) => { shift.touch(); mini.strip(x); },
    onMIDIDevices: (names) => paintMIDI(names),
    onKeysOnDrums: () => { $('midiMsg').textContent = MidiIn.KEYS_ON_DRUMS; },
    onMIDITurn: (mine) => { $('midiMsg').textContent = mine ? 'Your keyboard plays this page again.' : 'Another music page has your keyboard. Click anywhere here to take it back.'; },
    onControl: (cc, v) => {
      // The mod wheel (1; the MiniLab's right strip) sets the feel, the volume controller (7) your volume; the MiniLab's sliders, dials and big
      // dial have their jobs in `controls` below. Any other knob is only named, so we can see its number.
      // Shift gives most of them a second job (`shiftControls`).
      if (cc === SHIFT_KEY) { shift.key(v > 0, performance.now()); return; }
      shift.touch(); const second = shift.on();
      if (cc === 1 && !second) setFeel(v);
      else if (cc === 1 || cc === 7) { $('pianoVol').value = Math.round(v * 150); if (band) band.setPianoVolume(v * 1.5); $('midiMsg').textContent = 'Your volume ' + Math.round(v * 100) + '%'; }
      else if (tuning && ui.sound === 'kick' && kickControls[cc]) turned(kickControls[cc], Math.round(v * 127));
      else if (tuning && SLIDER_CC.includes(cc)) turned(tuneSliders[SLIDER_CC.indexOf(cc)], Math.round(v * 127), cc);
      else if (tuning && cc === BIG_DIAL) nextSound(Math.sign(Math.round(v * 127) - 64));
      else if (tuning && (cc === BIG_CLICK || cc === SHIFT_CLICK)) { if (v > 0) recordTake(); }      // no key or pad sends these numbers, so playing can never set it off
      else if (controlFor[cc]) turned((second && shiftFor[cc]) || controlFor[cc], Math.round(v * 127));
      else if (cc === BIG_DIAL) browseStyle(Math.sign(Math.round(v * 127) - 64));
      else if (cc === BIG_DIAL_SHIFT) nextSound(Math.sign(Math.round(v * 127) - 64));
      else if (cc === SHIFT_CLICK || (cc === BIG_CLICK && second)) { if (v > 0) $('fxOff').click(); }
      else if (cc === BIG_CLICK) { if (v > 0) clickDial(); }
      else if (cc >= SHIFT_PAD && cc < SHIFT_PAD + 8) { if (v > 0 && cc >= SHIFT_PAD + 3) transport(cc - SHIFT_PAD - 3); }      // pads 1 to 3 are the keyboard's own: arp, pad bank, program
      else $('midiMsg').textContent = 'Control ' + cc + ' moved (' + Math.round(v * 127) + '). It has no job here. On a MiniLab, hold Shift and press pad 3 until the screen says Arturia.';
    },
  });
  const nextSound = (dir) => { const ids = Object.keys(LIVE); if (dir) pickSound(ids[(ids.indexOf(ui.sound) + dir + ids.length) % ids.length]); };
  const setSnap = () => piano.setSnap($('snap').checked && ui.sound !== 'kick');      // a kick has no wrong notes
  $('snap').addEventListener('change', setSnap);
  $('pianoVol').addEventListener('input', (e) => { if (band) band.setPianoVolume(e.target.value / 100); });

  // ---------- what your keys play, and how it sounds ----------
  // Pick a sound (the row, or Shift + the big dial), then shape it with a few sliders: middle = as made. Your slider
  // positions are kept on this device, per sound, next to a fingerprint of how that sound was made. When the sound itself
  // is rebuilt the fingerprint no longer matches, so its sliders go back to the middle instead of being applied twice.
  let soundsKept = true;                                     // false: the browser refused to keep your sliders
  const SOUNDS_KEY = MySounds.KEY, TUNERS = [
    { id: 'bright', name: 'Brightness', low: 'dark', high: 'bright' }, { id: 'body', name: 'Body', low: 'thin', high: 'full' },
    { id: 'loud', name: 'Loudness', low: 'quiet', high: 'loud' }, { id: 'start', name: 'Start', low: 'soft', high: 'sharp', only: 'start' },
    // The kick has seven more (listener, 2026-12-30: "way too bouncy... not enough sliders"). cc = its slider or dial on the MiniLab while you tune.
    { id: 'pump', name: 'Bounce', low: 'steady', high: 'bouncy', kick: true, cc: 17, what: 'how far the song dips on each kick' }, { id: 'length', name: 'Length', low: 'short', high: 'long', kick: true, cc: 74 },
    { id: 'fall', name: 'Drop', low: 'flat', high: 'big fall', kick: true, cc: 71, what: 'how far each hit falls in pitch' }, { id: 'pitch', name: 'Pitch', low: 'low', high: 'high', kick: true, cc: 76 },
    { id: 'knock', name: 'Knock', low: 'round', high: 'hard', kick: true, cc: 77 }, { id: 'click', name: 'Click', low: 'soft', high: 'clicky', kick: true, cc: 93 },
    { id: 'grit', name: 'Grit', low: 'clean', high: 'dirty', kick: true, cc: 18 }];
  const BASE = TUNERS.filter((k) => !k.kick);                // the ones every sound can have
  function paintLab() { if (lab && tuning && !labDue) labDue = requestAnimationFrame(() => paintLabNow()); }
  const mySounds = {}, soundNews = {};                       // your slider positions per sound, -1 to 1; and a line to show when a sound was rebuilt
  let prints = null, tunerMoved = false, fake = false, about = 'piano';      // about = the sound your words and tag were said about
  for (const id in LIVE) mySounds[id] = {};
  // The fingerprints come from the band; a silent one is enough, and is only made when something is saved.
  const soundPrint = (id) => { try { prints = prints || (band || Band.createBand(new OfflineAudioContext(2, 1, 44100))).soundPrints(); return prints[id]; } catch (e) { return null; } };
  const isTuned = (id) => TUNERS.some((k) => mySounds[id][k.id]);
  const heardSound = (id) => (ui.original && id === ui.sound ? {} : mySounds[id]);
  // Your version goes on your keys and, for the sax, bass and kick, on the song's own copy too: tune while the song plays (listener, 2026-12-29).
  function wear(id) { band.setSound(id, heardSound(id)); if (id !== 'piano') band.setSongSound(id, heardSound(id)); }
  function storeSounds() {
    const out = {}; for (const id in LIVE) if (isTuned(id)) out[id] = { print: soundPrint(id), tune: mySounds[id] };
    try { localStorage.setItem(SOUNDS_KEY, JSON.stringify(out)); soundsKept = true; MyStuff.protect(); } catch (e) { soundsKept = false; }
  }
  function readSounds() {
    const { tunes, rebuilt } = MySounds.read(soundPrint); for (const id in LIVE) mySounds[id] = tunes[id];
    for (const id of rebuilt) soundNews[id] = 'The ' + LIVE[id].label + ' was changed. Its sliders are back in the middle.';
    if (rebuilt.length) storeSounds();
  }
  readSounds();
  const tuneWord = (k, x) => (!x ? 'as made' : Math.round(Math.abs(x) * 100) + '% ' + (x < 0 ? k.low : k.high));
  const tunersOf = (id) => TUNERS.filter((k) => (k.kick ? id === 'kick' : !k.only || LIVE[id][k.only]));
  for (const id in LIVE) {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = LIVE[id].label; b.dataset.sound = id;
    b.onclick = () => pickSound(id); $('livePick').appendChild(b);
  }
  for (const k of TUNERS) {
    k.box = document.createElement('label'); k.box.className = 'ctl';
    k.box.innerHTML = '<small><span class="knob">' + (!k.kick ? 'Slider ' + (TUNERS.indexOf(k) + 1) : k.cc === 17 ? 'Slider 4' : 'Dial ' + ([74, 71, 76, 77, 93, 18].indexOf(k.cc) + 1)) + '</span><span class="val"></span></small><b>' + k.name + '</b><small>' + k.low + ' to ' + k.high + (k.what ? ': ' + k.what : '') + '</small><input type="range" min="-100" max="100" aria-label="' + k.name + '">';
    k.input = k.box.querySelector('input'); k.label = k.box.querySelector('.val'); k.input.dataset.tune = k.id;
    k.input.addEventListener('input', () => {
      const x = Math.abs(k.input.value) < 6 ? 0 : k.input.value / 100;             // the middle is easy to find again
      ui.original = false; mySounds[ui.sound][k.id] = x; tunerMoved = true; delete soundNews[ui.sound];
      if (band) wear(ui.sound);
      storeSounds(); paintSound();
    });
    $('tuners').appendChild(k.box);
  }
  function paintSound() {
    paintLab(); const id = ui.sound, label = LIVE[id].label;
    for (const b of $('livePick').children) b.classList.toggle('on', b.dataset.sound === id);
    $('tuneName').textContent = label; $('tuners').classList.toggle('many', id === 'kick');
    for (const k of TUNERS) { const x = mySounds[id][k.id] || 0; k.box.hidden = !tunersOf(id).includes(k); k.input.value = Math.round(x * 100); k.label.textContent = tuneWord(k, x); }
    $('mineBtn').classList.toggle('on', !ui.original); $('originalBtn').classList.toggle('on', ui.original);
    $('tuneMsg').classList.toggle('routine', soundsKept && !soundNews[id]);      // a short window hides it, but never a warning
    $('tuneMsg').textContent = !soundsKept ? 'This browser is not saving. Your sliders are lost when you close this page.' : soundNews[id] || (ui.original ? 'You are hearing the ' + label + ' as made. Your sliders are kept.' : tuning && id === 'piano' ? 'These sliders shape the piano you play. The song\'s own piano stays as it is.' : isTuned(id) ? 'Your version of the ' + label + ', kept on this device.' : 'Move a slider while you play. The middle is as made.');
  }
  // The band's own sax or bass goes quiet from your first note on yours, and comes back when you pick another sound.
  function stepAside(layer) {
    if (ui.aside === layer) return;
    const was = ui.aside; ui.aside = layer;
    for (const l of [was, layer]) if (l) { if (band) band.setFader(l, faderGain(l)); paintLayerState(l); }
    paintPlayingNow();
  }
  function hear(original) { ui.original = original; if (band) wear(ui.sound); paintSound(); }
  function pickSound(id) {
    if (ui.original) hear(false);                                                    // each sound opens as your own version
    if (id !== ui.sound) { ui.sound = id; stepAside(null); if (band) band.setLive(id); setSnap(); if (tuning) showcase(id === 'piano' ? null : id); }
    paintSound(); $('midiMsg').textContent = 'Your keys play: ' + LIVE[id].label + '.';
  }
  $('mineBtn').onclick = () => hear(false); $('originalBtn').onclick = () => hear(true);
  $('soundText').addEventListener('input', () => { about = ui.sound; });
  $('fakeBtn').onclick = () => { fake = !fake; about = ui.sound; $('fakeBtn').classList.toggle('on', fake); };
  paintSound();

  // ---------- your drum pads ----------
  // Eight drums, from a MIDI keyboard's pads or by pressing them on screen (Band.PADS in js/instruments.js).
  const padEls = Band.PADS.map((p, n) => {
    const b = document.createElement('button'); b.className = 'btn pad'; b.textContent = p.name;
    b.addEventListener('pointerdown', () => playPad(n, 0.8));
    b.addEventListener('click', (e) => { if (e.detail === 0) playPad(n, 0.8); });   // pressed with Enter (a mouse click already played)
    $('drumPads').appendChild(b); return b;
  });
  // Pad bank B: effects on the music (js/minilab.js). On screen: tap, or hold for as long as you want it.
  const fxPadEls = MiniLab.EFFECTS.map((e, n) => {
    const b = document.createElement('button'), up = () => mini.lift(1, n); b.className = 'btn pad'; b.innerHTML = '<b>' + e.name + '</b><small>' + e.what + '</small>';
    b.addEventListener('pointerdown', () => { audio(); mini.hit(1, n, 0.8, true); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, up);
    b.addEventListener('click', (ev) => { if (ev.detail === 0) { audio(); if (mini.down().includes('1:' + n)) up(); else { mini.hit(1, n, 0.8, true); if (e.tap) up(); } } });   // with Enter: once on, once off
    b.addEventListener('contextmenu', (ev) => ev.preventDefault());      // a long press is holding, not a menu
    $('fxPads').appendChild(b); return b;
  });
  mini = MiniLab.create({
    now: () => (ctx ? ctx.currentTime : 0), clock: () => (player ? player.clock() : null), fx: () => fx,
    drum: (n, vel, t) => playPad(n, vel, t),
    noteHeld: () => ui.sound !== 'kick' && piano.holding(),              // the kick has no pitch to bend
    bend: (x) => { if (band) band.setPianoBend(x * 200); $('midiMsg').textContent = Math.abs(x) < 0.02 ? 'Pitch strip: back in tune' : 'Pitch strip: ' + (x > 0 ? '+' : '') + (x * 2).toFixed(1) + ' keys'; },
    paint: (bank, n, on, press) => { const b = (bank ? fxPadEls : padEls)[n]; b.classList.toggle('held', on); b.style.setProperty('--press', Math.round(press * 100) + '%'); },
    say: (text) => { $('midiMsg').textContent = text + (player && player.state.playing ? '' : '. Press Play to hear it on the music.'); },
    rolling: (n, name) => { $('midiMsg').textContent = Band.PADS[n].name + ' roll: ' + name; },
  });
  // The right strip: vibrato and feel for whatever your keys play (Band's setFeel).
  const FEEL_WORDS = { piano: 'shimmer', sax: 'vibrato', bass: 'growl', kick: 'ring' };
  function setFeel(x) { audio().setFeel(x); $('feel').value = Math.round(x * 100); $('midiMsg').textContent = LIVE[ui.sound].label + ' ' + FEEL_WORDS[ui.sound] + ': ' + (x < 0.005 ? 'off' : Math.round(x * 100) + '%'); }
  $('feel').addEventListener('input', () => setFeel($('feel').value / 100));
  const padTimers = [];
  function playPad(n, vel, t) {                         // t = when (a roll books its next hit a moment early); left out = now
    audio().pad(n, vel, t);
    padEls[n].classList.add('hit'); if (lab) lab.pad(n, true); clearTimeout(padTimers[n]); padTimers[n] = setTimeout(() => { padEls[n].classList.remove('hit'); if (lab) lab.pad(n, false); }, 120);
    burst(0.1 + n * 0.11, 0.55, 4, '#3fd0b6');
    logNoteOn(PAD_NOTE + n, vel, 'pad:' + n, Band.PADS[n].name, t); openNotes.delete('pad:' + n);
    setTimeout(() => ShowHost.note({ on: true, drum: Band.PADS[n].name, vel }), t ? Math.max(0, (t - ctx.currentTime) * 1000) : 0);
  }

  // ---------- your keyboard's sliders and dials ----------
  // One entry per control of an Arturia MiniLab 3 (cc = the number it sends, from its manual, section 5.4). Each is also
  // a slider on screen. pos = 0..1, and for every effect 0 = off (listener, 2026-12-25: effects, not volumes). Either
  // `apply` (told the new position) or `target` (moves a slider the page already has).
  const pct = (x) => (x < 0.005 ? 'off' : Math.round(x * 100) + '%'), music = (name) => (x) => fx && fx.setAmount(name, x), mine = (fn) => (x) => band && band[fn](x);
  const controls = [
    { cc: 82, name: 'Underwater', what: 'Muffles the music, like hearing the club from outside', apply: music('under') },
    { cc: 83, name: 'Echo', what: 'The music repeats and trails off on the beat', apply: music('echo') },
    { cc: 85, name: 'Big room', what: 'Puts the music in a huge hall', apply: music('room') },
    { cc: 17, name: 'Stutter', what: 'Repeats one slice; higher = faster', apply: music('stutter'), say: (x) => (x < 0.08 ? 'off' : x < 0.4 ? 'every beat' : x < 0.72 ? 'half beats' : 'quarter beats') },
    { cc: 74, name: 'Thin out', what: 'Takes away the boom, like a tiny radio', apply: music('thin') },
    { cc: 71, name: 'Swirl', what: 'A slow whoosh sweeping through the music', apply: music('swirl') },
    { cc: 76, name: 'Pad echo', what: 'Your drum hits repeat on the beat', apply: mine('setPadEcho') },
    { cc: 77, name: 'Tempo', what: 'Faster or slower', target: 'tempo', say: () => $('tempo').value + ' bpm' },
    { cc: 93, name: 'Your echo', what: 'Your notes repeat on the beat', apply: mine('setPianoEcho') },
    { cc: 18, name: 'Your big room', what: 'Your notes ring in a huge hall', apply: (x) => band && band.setPianoRoom(1 + 9 * x) },
    { cc: 19, name: 'Your wobble', what: 'Your notes shimmer, loud and soft', apply: mine('setPianoWobble') },
    { cc: 16, name: 'Your muffle', what: 'Makes your notes dark and soft', apply: (x) => band && band.setPianoBright(1 - x) },
  ];
  // The same sliders and dials while Shift is on. pos = 0..1; the tone and sound jobs rest in the middle (as made).
  const GROUPS = { Drums: ['kick', 'drums', 'clap', 'shaker', 'hats'], Bass: ['bass'], Chords: ['strings', 'keys', 'pluck'], Melody: ['guitar', 'sax', 'bells'] };
  const GROUP_OF = {}; for (const g in GROUPS) for (const l of GROUPS[g]) GROUP_OF[l] = g;
  const SLIDER_CC = [82, 83, 85, 17], DIAL_CC = [74, 71, 76, 77, 93, 18, 19, 16], middle = (x) => (Math.abs(x - 0.5) < 0.03 ? 0 : (x - 0.5) * 2), tone = { low: 'dark', high: 'bright' };
  const shiftControls = [
    ...Object.keys(GROUPS).map((g, i) => ({ cc: SLIDER_CC[i], name: g, what: 'How loud, on top of your faders', pos: 1, apply: (x) => { groupLevel[g] = x; if (band) for (const l of GROUPS[g]) band.setFader(l, faderGain(l)); } })),
    ...Object.keys(GROUPS).map((g, i) => ({ cc: DIAL_CC[i], name: g + ' tone', what: 'Dark to bright', pos: 0.5, say: (x) => tuneWord(tone, middle(x)), apply: (x) => { if (band) for (const l of GROUPS[g]) band.setTone(l, middle(x)); } })),
    ...BASE.map((k, i) => ({ cc: DIAL_CC[4 + i], name: 'Your ' + k.name.toLowerCase(), what: k.low[0].toUpperCase() + k.low.slice(1) + ' to ' + k.high, slack: 0.035, say: (x) => tuneWord(k, middle(x)),
      ready: () => tunersOf(ui.sound).includes(k), read: () => ((mySounds[ui.sound][k.id] || 0) + 1) / 2, apply: (x) => { k.input.value = Math.round((x - 0.5) * 200); k.input.dispatchEvent(new Event('input')); } })),
  ];
  const tuneSliders = shiftControls.slice(-BASE.length);      // the same four jobs, on sliders 1 to 4 while you tune
  // The kick's own seven, on slider 4 and dials 1 to 6 while you tune it.
  const kickControls = {}; for (const k of TUNERS) if (k.kick) kickControls[k.cc] = { cc: k.cc, name: 'Your ' + k.name.toLowerCase(), slack: 0.035, box: k.box, dial: k.cc !== 17, pos: ((mySounds.kick[k.id] || 0) + 1) / 2, say: (x) => tuneWord(k, middle(x)),
    read: () => ((mySounds.kick[k.id] || 0) + 1) / 2, apply: (x) => { k.input.value = Math.round((x - 0.5) * 200); k.input.dispatchEvent(new Event('input')); } };
  const toneDial = {}; for (const c of shiftControls) if (/ tone$/.test(c.name)) toneDial[c.name.slice(0, -5)] = c;
  const dialTone = (layer) => (GROUP_OF[layer] ? middle(toneDial[GROUP_OF[layer]].pos) : 0);      // a song with its own tone hands back to your dial
  for (const c of controls) { c.pos = 0; c.say = c.say || pct; if (c.target) c.read = () => targetPos(c); }
  for (const c of shiftControls) c.say = c.say || pct;
  for (const c of [...controls, ...shiftControls]) c.slack = c.slack || 0.02;
  const controlFor = {}, shiftFor = {}, BIG_DIAL = 114, BIG_DIAL_SHIFT = 112, BIG_CLICK = 115, SHIFT_KEY = 9, SHIFT_CLICK = 113, SHIFT_PAD = 102;      // SHIFT_PAD = Shift + pad 1, then one up per pad
  const targetPos = (c) => { const el = $(c.target); return (el.value - el.min) / (el.max - el.min); };
  function paintControl(c) { paintLab(); if (!c.input) return; c.input.value = Math.round(c.pos * 100); c.label.textContent = c.say(c.pos); }
  function setControl(c, x) {
    c.pos = Math.max(0, Math.min(1, x)); c.touched = true;
    if (c.target) { const el = $(c.target); el.value = +el.min + c.pos * (el.max - el.min); el.dispatchEvent(new Event('input')); } else c.apply(c.pos);
    paintControl(c);
  }
  // A control on the keyboard is rarely where the page is (the page cannot ask), so jumping to it would make the sound
  // leap. Instead the page moves the same way, by the same share of the room left, and both reach each end together.
  // The first message after connecting only tells us where the control is.
  const rawAt = {};                                          // where each control on the keyboard is: one place, whichever layer it is working for
  const elsewhere = (c) => c.read && Math.abs(c.read() - c.pos) > c.slack;
  // The dials turn for ever, but the keyboard counts each one from 0 to 127 and stops there, starting at 0 (seen 2026-12-30: 16 clicks
  // moved a kick control 12%, and left did nothing). So for the kick's dials a click is a step of 2%, and up to 8% where the keyboard's
  // own count is about to run out: a little right, then left, always gets you all the way down.
  const step = (left, clicks) => Math.max(0.02, Math.min(0.08, left / Math.max(1, clicks)));
  function turned(c, raw, cc = c.cc) {                         // cc = the control that was moved, when it is doing another one's job
    if (elsewhere(c)) c.pos = c.read();                      // it was moved some other way since
    const was = rawAt[cc]; rawAt[cc] = raw;
    if (c.ready && !c.ready()) { $('midiMsg').textContent = c.name + ' has no effect on the ' + LIVE[ui.sound].label + '.'; return; }
    if (c.dial && was !== undefined && raw !== was) setControl(c, raw > was ? c.pos + (raw - was) * step(1 - c.pos, 127 - was) : c.pos - (was - raw) * step(c.pos, was));
    else if (was !== undefined && raw > was) setControl(c, c.pos + (1 - c.pos) * (raw - was) / (127 - was));
    else if (was !== undefined && raw < was) setControl(c, c.pos * raw / was);
    $('midiMsg').textContent = c.name + ': ' + c.say(c.pos);
    if (lab && tuning) lab.touch(cc, (c.name.startsWith('Your ') ? c.name[5].toUpperCase() + c.name.slice(6) : c.name) + ': ' + c.say(c.pos));
    const box = cc === c.cc ? c.box : TUNERS[tuneSliders.indexOf(c)].box;
    box.classList.add('hit'); clearTimeout(c.timer); c.timer = setTimeout(() => box.classList.remove('hit'), 400);
  }
  for (const list of [controls, shiftControls]) list.forEach((c, i) => {
    (list === controls ? controlFor : shiftFor)[c.cc] = c; if (c.read) c.pos = c.read();
    c.box = document.createElement('label'); c.box.className = 'ctl'; c.box.innerHTML = '<small>' + (i < 4 ? 'Slider ' + (i + 1) : 'Dial ' + (i - 3)) + ' <span class="val"></span></small><b>' + c.name + '</b><small>' + c.what + '</small><input type="range" min="0" max="100" aria-label="' + c.name + '">';
    c.input = c.box.querySelector('input'); c.label = c.box.querySelector('.val');
    c.input.addEventListener('input', () => setControl(c, c.input.value / 100));
    $(i < 4 ? 'midiSliders' : 'midiDials').appendChild(c.box); c.box.hidden = list !== controls; paintControl(c);
  });
  $('fxOff').onclick = () => { mini.release(); for (const c of controls) if (!c.target) setControl(c, 0); $('midiMsg').textContent = 'All effects off.'; };
  setInterval(() => { if (band) { const s = Math.round(45000 / player.state.bpm) / 1000; if (s !== echoTime) band.setLiveEchoTime(echoTime = s); }   // piano and pad echo: 3 sixteenths, at the song's tempo
    for (const c of [...controls, ...shiftControls]) if (document.activeElement !== c.input && elsewhere(c)) { c.pos = c.read(); paintControl(c); }
    $('loopBtn').classList.toggle('on', !!(player && player.state.loop)); }, 300);   // e.g. a new song brings its own tempo

  let echoTime = 0;

  // ---------- Shift: the second layer ----------
  // On while Shift is held, or after a quick tap until the next one (js/minilab.js), or with the button on the page.
  shift = MiniLab.createShift((on) => {
    for (const c of controls) c.box.hidden = on; for (const c of shiftControls) { c.box.hidden = !on; paintControl(c); }
    $('shiftPanel').classList.toggle('on', on); $('shiftBtn').classList.toggle('on', on); $('shiftBtn').setAttribute('aria-pressed', on);
    $('layerName').textContent = on ? 'Shift layer: levels, tone and your sound' : "Effects: your keyboard's sliders and dials";
    if (on || $('midiMsg').textContent === 'Shift layer on.') $('midiMsg').textContent = on ? 'Shift layer on.' : 'Shift layer off.';      // letting go leaves the last news standing
  });
  $('shiftBtn').onclick = () => shift.set(!shift.on());
  // Pads 4 to 8 while Shift is held: loop, stop, play, record, tap tempo. The same one again within 120 ms is ignored.
  const taps = MiniLab.createTaps(), lastPress = []; let starting = false;
  async function transport(n) {
    const now = performance.now(), say = (text) => { $('midiMsg').textContent = text; }; if (now - (lastPress[n] || -1e9) < 120) return; lastPress[n] = now;
    const playing = !!(player && player.state.playing);
    if (n === 0) {
      const on = !(player && player.state.loop), did = !!player && player.setLoop(on); $('loopBtn').classList.toggle('on', did && on);
      say(!did ? (playing ? 'No loop now: the next song is already on its way.' : 'Loop works while music is playing.') : on ? 'Looping these 8 bars. Press again to carry on.' : 'Loop off: the song carries on.');
    } else if (n === 1) { if (playing) $('play').click(); say('Stopped.'); }
    else if (n === 2) {
      if (playing || starting) return;
      starting = true; audio(); say('Playing.');
      const nag = setTimeout(() => { if (ctx.state === 'running') return; say('Chrome wants one click on this page first. Then it plays.'); document.addEventListener('pointerdown', () => ctx.resume(), { once: true, capture: true }); }, 300);
      await ctx.resume(); clearTimeout(nag); starting = false; if (!player.state.playing) $('play').click();
    } else if (n === 3) { $('recBtn').click(); say($('recBtn').classList.contains('on') ? 'Recording. Press again to stop and save.' : 'Recording stopped.'); }
    else {
      const bpm = taps(now), el = $('tempo'); if (!bpm) { say('Tap tempo: keep tapping on the beat.'); return; }
      el.value = Math.round(bpm); el.dispatchEvent(new Event('input')); say('Tap tempo: ' + el.value + ' bpm' + (bpm < el.min - 0.5 || bpm > +el.max + 0.5 ? ' (as far as it goes)' : ''));
    }
  }
  ['loopBtn', 'stopBtn', 'startBtn', 'recPad', 'tapBtn'].forEach((id, n) => { $(id).onclick = () => transport(n); });

  // The big dial: turn it to pick a style, click it to mix that style in. With nothing picked, a click is Play, or Next song.
  let picked = null;
  function browseStyle(dir) {
    if (!dir) return;
    const ids = [...$('styles').children].map((b) => b.dataset.id), at = ids.indexOf(picked || ui.style);
    picked = ids[(at + dir + ids.length) % ids.length];
    for (const b of $('styles').children) b.classList.toggle('picked', b.dataset.id === picked);
    $('midiMsg').textContent = 'Style: ' + C.STYLES[picked].name + '. Click the dial to use it.';
  }
  function clickDial() {
    const id = picked; picked = null; for (const b of $('styles').children) b.classList.remove('picked');
    if (id) { chooseStyle(id); $('midiMsg').textContent = C.STYLES[id].name + (player && player.state.playing ? ' is on its way in.' : ' is ready. Click again to play.'); }
    else if (player && player.state.playing) { pressNext(); $('midiMsg').textContent = 'Next song is on its way in.'; }
    else { $('play').click(); $('midiMsg').textContent = 'Playing.'; }
  }

  // ---------- your MIDI keyboard ----------
  // Once Chrome has said yes, the page connects by itself on every visit and whenever a keyboard is plugged in.
  const beat = MidiClock.create({ now: () => (ctx ? ctx.currentTime : 0), clock: () => (player ? player.clock() : null) });   // the keyboard's own arpeggiator follows the song (js/midi-clock.js)
  function paintMIDI(names) {
    const on = names.length > 0; if (on) beat.connect();
    $('midiBtn').classList.toggle('on', on);
    $(on ? (tuning ? 'tuneMidi' : 'midiHome') : 'midiTop').append($('midiRow'));      // not connected: at the top, the first thing you see; connected: back by the keys
    $('midiBtn').textContent = on ? '● ' + names[0] + (names.length > 1 ? ' +' + (names.length - 1) : '') : 'Connect MIDI keyboard';
    $('midiMsg').textContent = on ? 'Connected. Play!' + (player && player.state.playing ? '' : ' Press Play to hear the band.') : 'No keyboard found. Plug it in by USB; it connects by itself.';
  }
  $('midiTop').append($('midiRow'));
  $('midiBtn').onclick = async () => { audio(); $('midiMsg').textContent = 'Asking Chrome for MIDI…'; const r = await piano.connectMIDI(); if (!r.ok || !r.names.length) $('midiMsg').textContent = r.message; };
  // ---------- tune your sound ----------
  // Opens a panel at the top of the page with the instrument row and "Change the sound" in it (the same ones, moved there and
  // back), and gives the keyboard's sliders 1 to 4 and its big dial to them, whether Shift is on or not. index.html#tune opens it straight away.
  // In it: a picture of the MiniLab with every control where it really is. Gold = shapes the sound you picked; grey = an effect.
  const jobAt = (cc) => {
    const k = ui.sound === 'kick' && kickControls[cc] ? TUNERS.find((t) => t.cc === cc) : SLIDER_CC.includes(cc) ? BASE[SLIDER_CC.indexOf(cc)] : null;
    if (k) { const x = mySounds[ui.sound][k.id] || 0; return tunersOf(ui.sound).includes(k) ? { k, mine: true, name: k.name, say: tuneWord(k, x), x: (x + 1) / 2, low: k.low, high: k.high } : null; }
    const c = controlFor[cc]; return c ? { c, name: (c.name.startsWith('Your ') ? c.name[5].toUpperCase() + c.name.slice(6) : c.name), say: c.say(c.pos), x: c.pos, low: c.what } : null;
  };
  const labMove = (cc, x) => { const j = jobAt(cc); if (!j) return; if (j.k) { j.k.input.value = Math.round((x - 0.5) * 200); j.k.input.dispatchEvent(new Event('input')); } else setControl(j.c, x); const n = jobAt(cc); lab.touch(cc, n.name + ': ' + n.say); };
  lab = MiniLabView.create($('lab'), { sliders: SLIDER_CC, dials: DIAL_CC, pads: Band.PADS.map((p) => p.name), shiftPads: ['', '', '', 'loop', 'stop', 'play', 'record', 'tap tempo'],
    move: labMove, home: (cc) => { const j = jobAt(cc); if (j.k) labMove(cc, 0.5); else if (!j.c.target) labMove(cc, 0); }, pad: (n) => playPad(n, 0.8), turn: (d) => nextSound(d), click: () => recordTake() });
  function paintLabNow() {
    labDue = 0; if (!tuning) return; const jobs = {}; for (const cc of [...SLIDER_CC, ...DIAL_CC]) jobs[cc] = jobAt(cc);
    lab.paint({ jobs, title: LIVE[ui.sound].label, line: ui.original ? 'the original' : 'your version', rec: $('recBtn').classList.contains('on') });
  }
  const homes = ['livePick', 'tune', 'hearRow', 'snapRow', 'pianoKeys'].map((id) => { const mark = document.createComment(id); $(id).before(mark); return [$(id), mark]; });
  function setTuning(on) {
    const wasOn = tuning; tuning = on; if (on) shift.set(false); $('tuneRoom').hidden = !on; document.body.classList.toggle('tuning', on); $('tuneBtn').classList.toggle('on', on); $('tuneBtn').setAttribute('aria-pressed', String(on));
    if (on) { $('tunePick').append($('livePick')); $('tuneSlot').append($('tune')); $('tuneHear').append($('hearRow')); $('tuneKey').append($('snapRow')); lab.keys.append($('pianoKeys')); piano.setRange(labLow, labLow + 24); } else for (const [el, mark] of homes) mark.after(el);
    if (!on && wasOn) piano.setRange(48, 83);
    paintSound();
    if ($('midiBtn').classList.contains('on')) $(on ? 'tuneMidi' : 'midiHome').append($('midiRow'));
    showcase(on && ui.sound !== 'piano' ? ui.sound : null); if (!on) stepAside(null);
    if (on) scrollTo(0, 0);
  }
  $('tunePlay').onclick = () => $('play').click(); $('tuneNext').onclick = () => $('nextBtn').click();
  $('tuneBtn').onclick = () => setTuning(!tuning); $('tuneDone').onclick = () => setTuning(false);
  // #tune=kick (or sax, bass, piano) lands on that instrument, with the panel at the top of the window.
  const openTune = () => {
    const m = /^#tune(?:=(\w+))?$/.exec(location.hash); if (!m) return;
    if (m[1] && LIVE[m[1]]) pickSound(m[1]); setTuning(true);
    requestAnimationFrame(() => $('tuneRoom').scrollIntoView({ block: 'start' }));
  };
  openTune(); addEventListener('hashchange', openTune);

  piano.connectMIDI(true).then((r) => { if (!r.ok && !r.quiet) $('midiMsg').textContent = r.message; });

  // ---------- copy for Claude ----------
  // Remembers what you played in the last 20 seconds: which note, how hard, how long, and where it fell in the
  // music (bar, beat, sixteenth, chord). "Copy for Claude" turns that into text you paste into a chat with Claude,
  // with a line for what you want changed. Times use the sound engine's clock, the same one the band plays on.
  const PAD_NOTE = 36;                                  // the note number pad 1 sends; drums are logged by name
  const LOG_SECONDS = 20, noteLog = [], openNotes = new Map();
  const jams = Jams.catcher();
  let lastBar = null;                                   // the latest 'bar' event: chord and section that are playing
  function placeOf(t) {                                 // where a moment falls in the song, or null when stopped
    if (!player || !player.state.playing) return null;
    const c = player.clock(), s16 = 60 / c.bpm / 4, at = c.step - (c.t - t) / s16;
    const nextBarStep = Math.ceil(c.step / 16) * 16, rel = at - nextBarStep, barsBack = Math.floor(rel / 16);
    const song = songA(), bar = ((c.bar + barsBack) % song.totalBars + song.totalBars) % song.totalBars, inBar = rel - barsBack * 16;
    return { bar, step: Math.round(inBar * 10) / 10, at };
  }
  function logNoteOn(midi, vel, source, drum, at) {
    const t = at !== undefined ? at : ctx ? ctx.currentTime : performance.now() / 1000;
    if (!drum) midi += LIVE[ui.sound].shift;                                         // the note that sounded, not the key you pressed
    const n = { midi, vel, drum, sound: drum ? null : ui.sound, src: source.split(':')[0], t0: t, t1: null, place: placeOf(t), chord: lastBar ? lastBar.chord : '', section: lastBar ? lastBar.section : '' };
    noteLog.push(n); openNotes.set(source, n);
    if (!drum && n.place) jams.on(source, { song: songA(), key: player.state.key, sound: ui.sound, midi, vel, at: n.place.at, bar: n.place.bar, late: ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) / (60 / player.state.bpm / 4) });
    while (noteLog.length && noteLog[0].t0 < t - LOG_SECONDS - 10) noteLog.shift();
  }
  function logNoteOff(midi, source) { const p = ctx ? placeOf(ctx.currentTime) : null; jams.off(source, p && p.at); const n = openNotes.get(source); if (n) { n.t1 = ctx ? ctx.currentTime : performance.now() / 1000; openNotes.delete(source); } }
  // Every note you play over a song is kept with its place in the song, for My good parts (jams.html).
  setInterval(jams.flush, 2000); addEventListener('pagehide', jams.flush);
  const noteName = (m) => C.NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
  function claudeText() {
    const now = ctx ? ctx.currentTime : performance.now() / 1000, notes = noteLog.filter((n) => n.t0 >= now - LOG_SECONDS);
    const words = $('soundText').value.trim(), id = ui.sound;
    if (!notes.length && !words && !fake && !tunerMoved) return null;
    const song = songA(), key = player ? player.state.key : song.key, bpm = Math.round(player ? player.state.bpm : song.bpm);
    const scale = C.scalePitchClasses(key, song.mode), s16 = 60 / bpm / 4, from = notes.length ? notes[0].t0 : now, other = notes.some((n) => n.sound && n.sound !== 'piano');
    const L = [];
    L.push('What I played on the ' + (other ? 'keyboard' : 'piano') + ' in the Afro House Mixer (last ' + Math.round(Math.max(1, now - from)) + ' s, ' + notes.length + ' notes)');
    L.push('Song: "' + song.name + '" · code ' + song.styleId + '-' + song.seed + ' · style ' + song.style + ' · key ' + C.NOTE_NAMES[key] + ' ' + song.mode + ' · ' + bpm + ' bpm');
    L.push('Keys: octave ' + $('octave').textContent + ' · stay in key ' + ($('snap').checked ? 'on' : 'off') + ' · volume ' + $('pianoVol').value + '% · music ' + (player && player.state.playing ? 'playing' : 'stopped'));
    L.push('Sound: ' + LIVE[id].label + ' · ' + tunersOf(id).map((k) => k.name + ' ' + tuneWord(k, mySounds[id][k.id] || 0)).join(' · ') + ' · I was hearing ' + (ui.original ? 'the original, without these sliders' : 'my version') + ' (made in js/instruments.js, recipe ' + soundPrint(id) + ')');
    L.push('');
    if (notes.length) L.push('Notes (bar.beat.16th = where it fell in the song; len in 16ths; vel 0-1; * = outside the key):');
    for (const n of notes) {
      const what = n.drum ? 'DRUM ' + n.drum.padEnd(11) : null, who = n.sound && n.sound !== 'piano' ? LIVE[n.sound].label.toUpperCase() + ' ' : '', len = ((n.t1 === null ? now : n.t1) - n.t0) / s16, out = n.sound === 'kick' || scale.includes(n.midi % 12) ? ' ' : '*';
      let where;
      if (n.place) { const st = Math.max(0, n.place.step), beat = Math.floor(st / 4) + 1, six = Math.floor(st % 4) + 1; where = (n.place.bar + 1) + '.' + beat + '.' + six; }
      else where = '+' + (n.t0 - from).toFixed(2) + 's';
      L.push('  ' + where.padEnd(9) + (what || who + noteName(n.midi).padEnd(5) + out + ' len ' + len.toFixed(1).padStart(4)) + '  vel ' + n.vel.toFixed(2) + (n.chord ? '  over ' + n.chord : '') + (n.section ? ' (' + n.section + ')' : '') + (n.src === 'midi' || n.drum ? '' : '  [' + (n.src === 'key' ? 'computer keys' : 'screen') + ']'));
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
    L.push('What I want: ' + [(words || fake) && about !== id ? '(about the ' + LIVE[about].label + ')' : '', fake ? 'The ' + LIVE[about].label + ' sounds fake.' : '', words].filter(Boolean).join(' '));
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
    const said = !!($('soundText').value.trim() || fake), ok = await copyText(out.text);
    $('claudeMsg').textContent = ok ? 'Copied ' + (out.count ? out.count + ' note' + (out.count === 1 ? '' : 's') + ' and ' : '') + 'your ' + LIVE[ui.sound].label + ' sound. Paste into Claude' + (said ? '.' : ' and say what you want.') : 'Could not copy. Your browser blocked it. Your words are still here.';
    if (ok) { $('soundText').value = ''; fake = false; $('fakeBtn').classList.remove('on'); }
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
    const saved = MyStuff.songs.list(), loved = brain.loved().filter((x) => x.song);
    $('lovedBox').hidden = !loved.length; $('lovedPick').innerHTML = '';
    for (const x of loved) { const o = document.createElement('option'); o.value = x.code; o.textContent = x.name + ' · ' + x.style; $('lovedPick').appendChild(o); }
    if (!saved.length) { ul.innerHTML = '<li><span class="muted">Nothing saved yet.</span></li>'; return; }
    saved.forEach((s) => {
      const li = document.createElement('li'), label = document.createElement('span'), q = document.createElement('button'), x = document.createElement('button');
      label.textContent = s.name + ' · ' + s.style + ' · ' + C.NOTE_NAMES[s.key] + ' · ' + s.bpm + ' bpm · ' + s.styleId + '-' + s.seed;
      q.className = 'btn'; q.textContent = 'Queue'; x.className = 'btn'; x.textContent = 'Remove';
      q.onclick = () => {            // a saved song comes in at whatever key is playing (so the blend is smooth); the hint says where it was saved
        const song = C.makeSong(s.styleId, s.seed); song.key = s.key; song.bpm = s.bpm;
        if (queueSong(song)) hint('"' + song.name + '" is up next. It mixes in at the key that is playing; you saved it in ' + C.NOTE_NAMES[s.key] + ' (press ' + C.NOTE_NAMES[s.key] + ' under Key to go there).');
      };
      x.onclick = () => { const did = MyStuff.songs.remove(s); paintSaved(); tellSaved(did.ok, 'Removed "' + s.name + '".', () => { const back = MyStuff.songs.putBack(s, did.at); paintSaved(); tellSaved(back.ok, '"' + s.name + '" is back.'); }); };
      li.append(label, q, x); ul.appendChild(li);
    });
  }
  $('saveBtn').onclick = () => {
    const a = songA(), entry = { styleId: a.styleId, seed: a.seed, name: a.name, style: a.style, key: player ? player.state.key : a.key, bpm: Math.round(player ? player.state.bpm : a.bpm) };
    const did = MyStuff.songs.add(entry); paintSaved(); tellSaved(did.ok, 'Saved "' + a.name + '".');
  };
  // What happened to your list, with a way back after Remove. A save that did not work must never look like one that did.
  let undoSaved = null;
  function tellSaved(ok, text, undo) {
    $('savedMsg').textContent = ok ? text : 'This browser is not saving: it is full, or private browsing is on. This list is lost when you close the page, so write down the codes you want.';
    $('savedMsg').classList.toggle('warn', !ok); undoSaved = undo || null; $('savedUndo').hidden = !undoSaved;
  }
  $('savedUndo').onclick = () => { if (undoSaved) undoSaved(); };
  $('lovedBtn').onclick = () => { const x = brain.loved().find((y) => y.code === $('lovedPick').value); if (x && queueSong(x.song)) hint('"' + x.song.name + '" is up next.'); };
  $('sendSounds').onclick = async () => { $('sendMsg').textContent = await SoundLink.share(); };
  $('shareBtn').onclick = async () => { const a = songA(), t = a.asMade ? SongTweaks.readAll()[code(a)] : null, said = await SongLink.share(a.asMade || a, t); if (said) tellSaved(true, said); };
  // Another window, or the Song Room or the phone app, saved something: show it here too. Your sliders follow as well.
  addEventListener('storage', (e) => {
    if (e.key === null || e.key === 'afroMixer.saved') paintSaved();
    if (e.key === null || e.key === DJBrain.TASTE_KEY) { brain.reloadTaste(); paintLove(); paintSaved(); }
    if (e.key === null || e.key === SOUNDS_KEY) { readSounds(); if (band) for (const id in LIVE) wear(id); paintSound(); }
  });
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

  // One press to record and one to stop, on the tuning page (its button, or a click of the big dial). It starts a song if none is
  // playing. A second press within half a second is a bounce, not a stop.
  let takeAt = -1e9;
  function recordTake() {
    const now = performance.now(); if (now - takeAt < 500) return; takeAt = now;
    if (!(recorder && recorder.state === 'recording') && !(player && player.state.playing)) $('play').click();
    $('recBtn').click();
  }
  $('tuneRec').onclick = recordTake;
  new MutationObserver(() => {                                // the same news as the Record button lower down, whoever pressed it
    const on = $('recBtn').classList.contains('on'); $('tuneRec').classList.toggle('on', on); $('tuneRec').textContent = on ? '■ Stop recording' : '● Record'; $('tuneRecMsg').textContent = $('recMsg').textContent; paintLab();
  }).observe($('recMsg'), { childList: true });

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
      if (youHave(e.layer)) return;                  // the band's copy is silent: no light for it
      lastHit[e.layer] = performance.now();          // makes this layer's light flash
      if (e.layer === 'kick') pulse = 1;
      else if (e.layer === 'guitar') burst(0.1 + Math.random() * 0.8, 0.65, 3, '#ffb38a');
      else if (e.layer === 'bells') burst(0.1 + Math.random() * 0.8, 0.15 + Math.random() * 0.4, 12, Math.random() < 0.5 ? '#ffe9a8' : '#f2b544');
      else if (e.layer === 'pluck') burst(0.1 + Math.random() * 0.8, 0.8, 2, '#3fd0b6');
      else if (e.layer === 'sax') { saxX = (saxX + 0.07) % 0.9; burst(0.05 + saxX, 0.45, 6, '#b08cff'); }
    } else if (e.type === 'song') { paintSongs(); ui.style = songA().styleId; paintStyles(); if (player.state.playing) hint('Now playing "' + songA().name + '".'); }
    else if (e.type === 'bar') {
      const a = songA(); lastBar = e; ListenLog.onBar(ui.aside && youHave(ui.aside) ? Object.assign({}, e, { levels: Object.assign({}, e.levels, { [ui.aside]: 0 }) }) : e);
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
    if (player) for (const e of player.drainUI(ctx.currentTime)) { SongTweaks.sync(band, player, false, dialTone); onMusicEvent(e); ShowHost.heard(e); }      // sync: the instruments you added to a song come and go with it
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

  // ---------- the light show window (design/show-map.html): it reads this page through js/show-link.js ----------
  ShowHost.connect({ player: () => player, ctx: () => ctx, silent: (layer) => youHave(layer) || ui.force[layer] === 'off' });
  $('showBtn').onclick = () => {
    if (location.protocol === 'file:') { hint('The light show needs the live site, or run "just show" in the Music folder. Chrome keeps double-clicked files apart.'); return; }
    if (!window.open('design/show-map.html', 'melthead-show', 'width=1280,height=860')) hint('Chrome blocked the light show window. Allow pop-ups for this page, then press again.');
  };

  paintStyles(); paintSongs(); paintSaved(); paintKey(firstSong.key, firstSong.mode); paintTempo(firstSong.bpm); paintHelper(firstSong.key, firstSong.mode, firstSong.prog[0]);
  requestAnimationFrame(frame);

  window.__mixer = { get player() { return player; }, get band() { return band; }, get fx() { return fx; }, audio };   // handy for poking around in the browser console
})();
