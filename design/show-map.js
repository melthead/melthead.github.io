// show-map.js — the Show Map prototype: the real engine's events, turned into a light show you can patch.
//
// The pipeline (the same one the "How it works" strip shows):
//   1. Composer  writes the whole song from a seed, so section boundaries (the Drop) are known in advance.
//   2. Clock     books notes ~100 ms ahead (js/mixer.js) and leaves a message for each one in a queue.
//   3. Events    player.drainUI(t) hands this page each message when its sound reaches the speakers:
//                { type:'hit', layer, sounding:[midi…] } and { type:'bar', section, bar, chordDeg, levels, … }.
//   4. Signals   16 numbers in 0..1: an envelope per instrument group (jumps to 1 on a note, then decays),
//                plus song-shape signals (beat, phrase, chord change, energy, riser into the Drop, lead pitch).
//   5. Patch     out[o] = clamp(Σ_s weight[s][o] · signal[s]) · fader[o] · gate(o) · intensity.
//                gate() is the Restraint knob: the big looks (lasers, strobe, fireworks) are held back except in the Drop.
//   6. Outputs   8 numbers → the stage, a 12-channel DMX universe, and (optional) MIDI out CC 20–27.
// The stage: the GPU draws haze, lasers, the LED board and the wash (show-stage-gl.js); a 2D canvas on top draws
// sparks, fireworks and the strobe. Where the two laser heads point is a pure function of the song position
// (show-choreo.js), so their movement locks to bars and beats like a timecoded show.
// Levers (faders, knobs, pads, and every weight) can be tied to a physical MIDI controller with Learn.
// This page changes nothing in the engine: it only reads the events the engine already sends to the main page.
// Opened by the mixer's Light show button, it FOLLOWS the mixer: same player, same clock, your live notes, no band of
// its own (js/show-link.js). Opened by itself, it plays its own band as before.
// Side screens (show-side.html) only draw: this page works out one frame and they show their slice of it, so the flash
// limit and Calm cover every screen together.
(function () {
  'use strict';
  const C = window.Composer, $ = (id) => document.getElementById(id);
  const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const STORE = 'showMap.v1';

  // ---------------------------------------------------------------- definitions
  const FAMS = { drums: 'Drums', low: 'Low end', harm: 'Harmony', lead: 'Leads', song: 'Song shape' };
  const SIGNALS = [
    { id: 'kick', name: 'Kick', fam: 'drums', layers: ['kick'], tau: 0.14 },
    { id: 'clap', name: 'Clap', fam: 'drums', layers: ['clap'], tau: 0.16 },
    { id: 'hats', name: 'Hi-hats + shaker', fam: 'drums', layers: ['hats', 'shaker'], tau: 0.07 },
    { id: 'drums', name: 'Hand drums', fam: 'drums', layers: ['drums'], tau: 0.12 },
    { id: 'bass', name: 'Bass', fam: 'low', layers: ['bass'], tau: 0.3 },
    { id: 'strings', name: 'Strings', fam: 'harm', layers: ['strings'], tau: 1.4 },
    { id: 'keys', name: 'Keys', fam: 'harm', layers: ['keys'], tau: 0.5 },
    { id: 'guitar', name: 'Guitar + plucks', fam: 'harm', layers: ['guitar', 'pluck'], tau: 0.25 },
    { id: 'sax', name: 'Sax', fam: 'lead', layers: ['sax'], tau: 0.5 },
    { id: 'bells', name: 'Sparkles', fam: 'lead', layers: ['bells'], tau: 0.25 },
    { id: 'pitch', name: 'Lead pitch', fam: 'lead', kind: 'hold' },
    { id: 'beat', name: 'Beat', fam: 'song', kind: 'clock' },
    { id: 'phrase', name: 'Phrase (8 bars)', fam: 'song', tau: 1.2 },
    { id: 'chord', name: 'Chord change', fam: 'song', tau: 0.9 },
    { id: 'energy', name: 'Energy', fam: 'song', kind: 'level' },
    { id: 'riser', name: 'Riser to the drop', fam: 'song', kind: 'level' },
  ];
  const OUTPUTS = [
    { id: 'pulse', name: 'Pulse', about: 'LED wall brightness and zoom' },
    { id: 'sparks', name: 'Sparks', about: 'Particle bursts' },
    { id: 'hue', name: 'Colour', about: 'Pushes the colour away from the chord colour' },
    { id: 'wash', name: 'Wash', about: 'The six fixtures on the truss and the floor' },
    { id: 'lasers', name: 'Lasers', about: 'Beam fan above head height (a big look)', big: true },
    { id: 'strobe', name: 'Strobe', about: 'White flashes, never more than 3 a second (a big look)', big: true },
    { id: 'fire', name: 'Fireworks', about: 'A shell launches when this crosses the Fire threshold (a big look)', big: true },
    { id: 'haze', name: 'Haze', about: 'Makes beams and cones visible, like a hazer does' },
  ];
  const KNOBS = [
    { id: 'intensity', name: 'Intensity', def: 0.85 },
    { id: 'restraint', name: 'Restraint', def: 0.7 },
    { id: 'decay', name: 'Decay', def: 0.5 },
    { id: 'warmth', name: 'Warmth', def: 0.8 },
    { id: 'drift', name: 'Colour drift', def: 0.2 },
    { id: 'spread', name: 'Laser spread', def: 0.5 },
    { id: 'firethr', name: 'Fire threshold', def: 0.55 },
    { id: 'strobemax', name: 'Strobe max', def: 1, fmt: (v) => (v * 3).toFixed(1) + '/s' },
  ];
  const PADS = [
    { id: 'blackout', name: 'Blackout', key: '1', hold: true },
    { id: 'strobe', name: 'Strobe', key: '2', hold: true },
    { id: 'fire', name: 'Fireworks', key: '3', hold: false },
    { id: 'lasers', name: 'Laser burst', key: '4', hold: true },
  ];
  // How "big" each section is. Restraint pulls the big looks down toward this; the small looks only half as much.
  const SECTION_GATE = { Intro: 0.05, Build: 0.35, Groove: 0.55, Breakdown: 0.15, Drop: 1, Outro: 0.2, 'Mixing out': 0.35 };
  const SECTION_ENERGY = { Intro: 0.15, Build: 0.45, Groove: 0.65, Breakdown: 0.3, Drop: 1, Outro: 0.35, 'Mixing out': 0.5 };

  // Looks: a weight matrix (signal → output → weight), fader levels, knob settings.
  const LOOKS = {
    afro: { name: 'Afro house (warm, held back)',
      w: { kick: { pulse: 0.7, wash: 0.15 }, clap: { sparks: 0.3, strobe: 0.25 }, hats: { sparks: 0.15, lasers: 0.1 }, drums: { pulse: 0.2, sparks: 0.2 },
        bass: { pulse: 0.4, wash: 0.3, haze: 0.15 }, strings: { wash: 0.6, hue: 0.2, haze: 0.2 }, keys: { wash: 0.3, hue: 0.2 }, guitar: { sparks: 0.5 },
        sax: { lasers: 0.6, hue: 0.2 }, bells: { sparks: 0.8 }, pitch: { hue: 0.3 }, beat: { lasers: 0.15 }, phrase: { fire: 0.6, strobe: 0.3 },
        chord: { hue: 0.7 }, energy: { wash: 0.4, haze: 0.5, lasers: 0.3 }, riser: { strobe: 0.45, lasers: 0.3, haze: 0.3 } },
      f: { pulse: 0.8, sparks: 0.8, hue: 0.7, wash: 0.8, lasers: 0.6, strobe: 0.35, fire: 0.6, haze: 0.6 },
      k: { intensity: 0.85, restraint: 0.75, decay: 0.55, warmth: 0.85, drift: 0.15, spread: 0.45, firethr: 0.55, strobemax: 1 } },
    festival: { name: 'Festival main stage (everything, all night)',
      w: { kick: { pulse: 0.9, strobe: 0.45, sparks: 0.3, wash: 0.3 }, clap: { strobe: 0.6, sparks: 0.5 }, hats: { lasers: 0.35, sparks: 0.3 }, drums: { sparks: 0.3 },
        bass: { pulse: 0.6, wash: 0.5, haze: 0.3 }, strings: { wash: 0.4, hue: 0.4 }, keys: { wash: 0.3, hue: 0.3 }, guitar: { sparks: 0.6, lasers: 0.2 },
        sax: { lasers: 0.8, hue: 0.3 }, bells: { sparks: 1 }, pitch: { hue: 0.5 }, beat: { lasers: 0.4, pulse: 0.2 }, phrase: { fire: 0.9, strobe: 0.6 },
        chord: { hue: 0.8 }, energy: { wash: 0.6, haze: 0.8, lasers: 0.6, fire: 0.3 }, riser: { strobe: 0.8, lasers: 0.5, haze: 0.4 } },
      f: { pulse: 1, sparks: 1, hue: 0.9, wash: 1, lasers: 1, strobe: 0.8, fire: 0.9, haze: 0.9 },
      k: { intensity: 1, restraint: 0.15, decay: 0.45, warmth: 0.35, drift: 0.6, spread: 0.85, firethr: 0.4, strobemax: 1 } },
    deep: { name: 'Deep house (blue, slow, mostly wash)',
      w: { kick: { pulse: 0.45 }, clap: { sparks: 0.15 }, hats: { sparks: 0.1 }, drums: { sparks: 0.15 }, bass: { pulse: 0.35, wash: 0.35, haze: 0.2 },
        strings: { wash: 0.7, hue: 0.3, haze: 0.3 }, keys: { wash: 0.5, hue: 0.2 }, guitar: { sparks: 0.35 }, sax: { lasers: 0.5, hue: 0.2 }, bells: { sparks: 0.6 },
        pitch: { hue: 0.25 }, beat: { lasers: 0.1 }, phrase: { fire: 0.4 }, chord: { hue: 0.7 }, energy: { wash: 0.5, haze: 0.6, lasers: 0.25 }, riser: { lasers: 0.3, haze: 0.3 } },
      f: { pulse: 0.65, sparks: 0.6, hue: 0.7, wash: 0.95, lasers: 0.6, strobe: 0.15, fire: 0.4, haze: 0.75 },
      k: { intensity: 0.8, restraint: 0.7, decay: 0.7, warmth: 0.2, drift: 0.1, spread: 0.35, firethr: 0.65, strobemax: 0.5 } },
    amapiano: { name: 'Amapiano (gold, the log drum leads)',
      w: { kick: { pulse: 0.4 }, clap: { sparks: 0.3 }, hats: { sparks: 0.2 }, drums: { sparks: 0.4, pulse: 0.2 }, bass: { pulse: 0.7, lasers: 0.35, wash: 0.3 },
        strings: { wash: 0.5, hue: 0.2, haze: 0.2 }, keys: { wash: 0.5, hue: 0.3 }, guitar: { sparks: 0.5 }, sax: { lasers: 0.6 }, bells: { sparks: 0.7 },
        pitch: { hue: 0.3 }, beat: { lasers: 0.1 }, phrase: { fire: 0.6 }, chord: { hue: 0.6 }, energy: { wash: 0.4, haze: 0.5, lasers: 0.25 }, riser: { strobe: 0.2, lasers: 0.3, haze: 0.3 } },
      f: { pulse: 0.8, sparks: 0.9, hue: 0.6, wash: 0.8, lasers: 0.65, strobe: 0.2, fire: 0.6, haze: 0.6 },
      k: { intensity: 0.85, restraint: 0.65, decay: 0.55, warmth: 1, drift: 0.1, spread: 0.5, firethr: 0.55, strobemax: 0.67 } },
    club: { name: '3am club (dark, lasers only on leads)',
      w: { kick: { pulse: 0.35 }, hats: { lasers: 0.05 }, bass: { pulse: 0.3, haze: 0.2 }, strings: { wash: 0.35, haze: 0.3 }, keys: { wash: 0.2 },
        sax: { lasers: 0.9 }, bells: { lasers: 0.4, sparks: 0.2 }, pitch: { hue: 0.2 }, chord: { hue: 0.5 }, energy: { haze: 0.6, wash: 0.2 }, riser: { lasers: 0.4, strobe: 0.2 }, phrase: { strobe: 0.2 } },
      f: { pulse: 0.6, sparks: 0.4, hue: 0.5, wash: 0.5, lasers: 0.8, strobe: 0.25, fire: 0, haze: 0.8 },
      k: { intensity: 0.75, restraint: 0.6, decay: 0.7, warmth: 0.1, drift: 0.05, spread: 0.3, firethr: 0.9, strobemax: 0.67 } },
    blank: { name: 'Blank (build your own)', w: {}, f: { pulse: 0.8, sparks: 0.8, hue: 0.7, wash: 0.8, lasers: 0.6, strobe: 0.35, fire: 0.6, haze: 0.6 },
      k: { intensity: 0.85, restraint: 0.5, decay: 0.5, warmth: 0.6, drift: 0.2, spread: 0.5, firethr: 0.55, strobemax: 1 } },
  };

  // The look each style starts with. Touch any lever and your version stays, until you pick "Match the style" again.
  const STYLE_LOOK = { afro: 'afro', deep: 'deep', amapiano: 'amapiano', club: 'festival', late: 'club' };

  // ---------------------------------------------------------------- state
  const S = {
    w: {}, f: {}, k: {}, look: 'afro', bind: {},           // bind: "cc:ch:num" or "note:ch:num" → lever id
    sig: {}, out: {}, prevOut: {}, pads: {},
    section: '–', bar: 0, barT: 0, bpm: 120, chordDeg: 0, chordName: '–', key: 0, levels: null, blending: false,
    auto: true, show: { calm: false, lag: 0, beam: 0.55 },   // auto = the style picks the look; lag = seconds the TV is late; beam = thickness on a big screen
    energyTarget: 0.15, hits: 0, hitTimes: [], lastNote: null, log: [], cue: '', fireAt: null, dropCue: null,
  };
  for (const s of SIGNALS) S.sig[s.id] = 0;
  for (const o of OUTPUTS) S.out[o.id] = S.prevOut[o.id] = 0;
  function applyLook(id) {
    const L = LOOKS[id] || LOOKS.afro; S.look = LOOKS[id] ? id : 'afro';
    S.w = {}; for (const s of SIGNALS) { S.w[s.id] = {}; for (const o of OUTPUTS) S.w[s.id][o.id] = (L.w[s.id] && L.w[s.id][o.id]) || 0; }
    S.f = Object.assign({}, L.f); S.k = Object.assign({}, L.k);
  }
  // save() = you moved a lever, so the look is yours now. save('keep') = something else changed: the look stays as it was.
  function save(how) {
    if (!how && S.auto) { S.auto = false; $('preset').value = S.look; }
    try { localStorage.setItem(STORE, JSON.stringify({ w: S.w, f: S.f, k: S.k, look: S.look, bind: S.bind, auto: S.auto, show: S.show })); } catch (e) { /* private mode */ }
  }
  function load() {
    applyLook('afro');
    try {
      const d = JSON.parse(localStorage.getItem(STORE) || 'null'); if (!d) return;
      if (d.look && LOOKS[d.look]) applyLook(d.look);
      for (const s of SIGNALS) for (const o of OUTPUTS) if (d.w && d.w[s.id] && typeof d.w[s.id][o.id] === 'number') S.w[s.id][o.id] = clamp(d.w[s.id][o.id]);
      for (const o of OUTPUTS) if (d.f && typeof d.f[o.id] === 'number') S.f[o.id] = clamp(d.f[o.id]);
      for (const k of KNOBS) if (d.k && typeof d.k[k.id] === 'number') S.k[k.id] = clamp(d.k[k.id]);
      if (d.bind && typeof d.bind === 'object') for (const k in d.bind) if (/^[\w:.-]{1,40}$/.test(k + d.bind[k]) && typeof d.bind[k] === 'string') S.bind[k] = d.bind[k];      // only plain names: a damaged save must not stop the page
      S.auto = d.auto === true;                                     // a save from before 2026-12-25 has your own levers in it: keep them
      if (d.show) { S.show.calm = !!d.show.calm; for (const [id, lo, hi] of [['lag', 0, 0.12], ['beam', 0.3, 2]]) if (typeof d.show[id] === 'number') S.show[id] = Math.max(lo, Math.min(hi, d.show[id])); }
    } catch (e) { /* bad save: keep the default look */ }
  }
  load();

  // ---------------------------------------------------------------- engine
  let ctx = null, band = null, player = null, style = 'afro';
  // The mixer page that opened this window, or null (opened by itself, or the mixer was closed or left).
  const host = () => { try { const o = window.opener; return o && !o.closed && o.ShowHost ? o.ShowHost : null; } catch (e) { return null; } };
  const following = !!host();
  // Every engine message goes through `pending`, so it can be shown when it is HEARD (the mixer's own screen takes
  // messages off the queue a little earlier) or a little before, for a TV that shows its picture late. The engine books
  // about 100 ms ahead, so looking at its queue without taking anything out is enough. `seen` stops doubles.
  let pending = [], seen = new WeakSet();
  function see(e) { if (seen.has(e)) return; seen.add(e); pending.push(e); }
  function follow() {
    const h = host(), p = h ? h.player() : null;
    if (h) { h.onEvent = see; h.onNote = liveNote; }
    if (p === player) return;
    player = p; ctx = p ? h.ctx() : null; pending = []; seen = new WeakSet();
  }
  addEventListener('pagehide', () => { const h = host(); if (h && h.onEvent === see) { h.onEvent = null; h.onNote = null; } });
  const heard = () => (ctx ? ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) + S.show.lag : 0);   // the moment to draw now
  function due(now) {
    if (following) for (const e of player.state.ui) see(e); else for (const e of player.drainUI(ctx.currentTime + 0.2)) see(e);
    const out = pending.filter((e) => e.t <= now).sort((a, b) => a.t - b.t); pending = pending.filter((e) => e.t > now); return out;
  }
  const newSeed = () => 1 + Math.floor(Math.random() * 99999);
  function audio() {
    if (player) { if (ctx.state !== 'running') ctx.resume(); return; }
    ctx = new AudioContext({ latencyHint: 'interactive' });
    band = Band.createBand(ctx); player = Mixer.createPlayer(ctx, band);
    player.state.makeNext = () => C.makeSong(style, newSeed());
    player.load(C.makeSong(style, newSeed())); player.queue(C.makeSong(style, newSeed())); player.setAutoMix(true);
    band.setVolume(1);
  }
  const songA = () => player && player.state.A;
  const code = (s) => (s ? s.styleId + '-' + s.seed : '–');

  // ---------------------------------------------------------------- header controls
  for (const id of C.STYLE_IDS) { const o = document.createElement('option'); o.value = id; o.textContent = C.STYLES[id].name; $('style').appendChild(o); }
  for (const id in LOOKS) { const o = document.createElement('option'); o.value = id; o.textContent = LOOKS[id].name; $('preset').appendChild(o); }
  $('preset').insertAdjacentHTML('afterbegin', '<option value="auto">Match the style</option>');
  $('preset').value = S.auto ? 'auto' : S.look;
  function autoLook() { const s = songA(), id = STYLE_LOOK[s ? s.styleId : style] || 'afro'; if (S.auto && S.look !== id) { applyLook(id); paintAll(); } }
  if (following) {                                                  // the mixer has these buttons, and the MiniLab already has a job for every control there
    for (const id of ['toHome', 'play', 'style', 'next', 'cut', 'midiBtn', 'learn', 'midiNote']) $(id).hidden = true;
    status('Following the mixer. Drag this window to the TV, then press Fullscreen stage.');
  }
  $('play').onclick = () => {
    audio();
    if (player.state.playing) { player.stop(); $('play').textContent = 'Play'; $('play').classList.remove('on'); }
    else { player.start(); $('play').textContent = 'Stop'; $('play').classList.add('on'); status('Playing. Drag the dots, hold keys 1–4, press Cut to hear a new song land.'); }
  };
  $('style').onchange = (e) => { style = e.target.value; if (player) { player.queue(C.makeSong(style, newSeed())); if (player.state.playing) player.nextSong(4); } };
  $('next').onclick = () => { if (!player) return; if (!player.state.B) player.queue(C.makeSong(style, newSeed())); player.nextSong(4); };
  $('cut').onclick = () => { if (!player) return; if (!player.state.B) player.queue(C.makeSong(style, newSeed())); player.cut(); };
  $('preset').onchange = (e) => { S.auto = e.target.value === 'auto'; if (S.auto) { S.look = ''; autoLook(); } else applyLook(e.target.value); save('keep'); paintAll(); };
  $('nums').onclick = () => { $('mapPanel').classList.toggle('shownums'); $('nums').classList.toggle('on'); };
  // Full screen. If the browser refuses (some do in a window another page opened), fill this window instead: the Mac's own
  // full-screen shortcut then does the rest. Esc or a second press goes back.
  const wrap = $('stageWrap'), big = () => document.fullscreenElement === wrap || wrap.classList.contains('fill');
  const fill = (on) => { wrap.classList.toggle('fill', on); document.body.classList.toggle('filled', on); $('fillTip').hidden = !on; if (on) setTimeout(() => { $('fillTip').hidden = true; }, 8000); };
  $('full').onclick = () => { let r = null; try { r = wrap.requestFullscreen && wrap.requestFullscreen(); } catch (e) { r = null; } if (r && r.catch) r.catch(() => fill(true)); else if (!r) fill(true); };
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && wrap.classList.contains('fill')) fill(false); });

  // ---------------------------------------------------------------- the show screens: side monitors, Calm, TV delay, beam thickness
  const sides = { left: null, right: null };                        // each: { win, w } once its window is open (w = its width in TV widths)
  const sideOpen = (id) => !!(sides[id] && sides[id].win && !sides[id].win.closed);
  function openSide(id) {
    if (location.protocol === 'file:') { status('More screens need the live site, or run: just show'); return; }
    const win = window.open('show-side.html?side=' + id, 'melthead-' + id, 'width=960,height=540');
    if (!win) { status('Chrome blocked the window. Allow pop-ups for this page, then press again.'); return; }
    sides[id] = { win, w: 1 }; status('Drag the new window to your ' + id + ' monitor, then click it to fill the screen.');
  }
  $('leftScreen').onclick = () => openSide('left'); $('rightScreen').onclick = () => openSide('right');
  $('calm').onclick = () => { S.show.calm = !S.show.calm; paintShow(); save('keep'); };
  $('lag').oninput = (e) => { S.show.lag = e.target.value / 1000; paintShow(); save('keep'); };
  $('beam').oninput = (e) => { S.show.beam = e.target.value / 100; paintShow(); save('keep'); };
  function paintShow() {
    $('calm').classList.toggle('on', S.show.calm); $('calm').setAttribute('aria-pressed', S.show.calm);
    $('lag').value = Math.round(S.show.lag * 1000); $('lagV').textContent = Math.round(S.show.lag * 1000) + ' ms';
    $('beam').value = Math.round(S.show.beam * 100); $('beamV').textContent = Math.round(S.show.beam * 100) + '%';
  }

  // ---------------------------------------------------------------- the map (signals × outputs)
  const famColor = (f) => 'var(--f-' + f + ')';
  $('legend').innerHTML = Object.keys(FAMS).map((f) => '<span><i style="background:' + famColor(f) + '"></i>' + FAMS[f] + '</span>').join('');
  const map = $('map'), cells = {}, meters = {}, totals = {};
  {
    let h = '<tr><th></th><th class="muted" style="text-align:left">last 6 s</th>';
    for (const o of OUTPUTS) h += '<th class="out' + (o.big ? ' big' : '') + '" title="' + o.about + '">' + (o.big ? '<b>' + o.name + '</b>' : o.name) + '</th>';
    map.insertAdjacentHTML('beforeend', h + '</tr>');
    SIGNALS.forEach((s, i) => {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td class="sig"><span class="sw" style="background:' + famColor(s.fam) + '"></span><span class="name">' + s.name + '</span>' +
        '<span class="meter"><i style="background:' + famColor(s.fam) + '"></i></span></td>' + (i === 0 ? '<td class="roll" rowspan="' + SIGNALS.length + '"><canvas id="roll"></canvas></td>' : '');
      meters[s.id] = tr.querySelector('.meter i');
      for (const o of OUTPUTS) {
        const td = document.createElement('td'); td.className = 'cell';
        const b = document.createElement('button'); b.style.setProperty('--c', famColor(s.fam));
        b.dataset.lever = 'cell:' + s.id + ':' + o.id; b.title = s.name + ' → ' + o.name; b.innerHTML = '<span></span>';
        b.setAttribute('aria-label', s.name + ' to ' + o.name + ' weight');
        td.appendChild(b); tr.appendChild(td); cells[s.id + ':' + o.id] = b; dragNumber(b, () => S.w[s.id][o.id], (v) => { S.w[s.id][o.id] = v; paintCell(s.id, o.id); }, true);
      }
      map.appendChild(tr);
    });
    const tr = document.createElement('tr'); tr.className = 'totals';
    tr.innerHTML = '<td class="sig"><span class="name"><b>Outputs now</b></span></td><td></td>' + OUTPUTS.map((o) => '<td><div class="tot" id="tot-' + o.id + '"><i></i><b>' + o.name + '</b></div></td>').join('');
    map.appendChild(tr); for (const o of OUTPUTS) totals[o.id] = $('tot-' + o.id).querySelector('i');
  }
  function paintCell(sid, oid) { const b = cells[sid + ':' + oid], w = S.w[sid][oid]; b.style.setProperty('--w', w.toFixed(3)); b.dataset.w = w > 0.004 ? '1' : '0'; b.firstChild.textContent = w > 0.004 ? w.toFixed(2) : ''; }

  // A control you drag up/down (also: wheel to nudge, click to toggle for cells, arrows when focused).
  function dragNumber(el, get, set, toggles) {
    let y0 = 0, v0 = 0, moved = false, last = 0.5, tap = null;
    const toggle = () => { const v = get(); if (v > 0) { last = v; set(0); } else set(last || 0.5); save(); };
    el.addEventListener('pointerdown', (e) => {
      if (learning) { e.preventDefault(); pickTarget(el); return; }
      if (toggles && e.pointerType === 'touch') { tap = { x: e.clientX, y: e.clientY }; return; }   // phone: tap toggles, swipes scroll
      el.setPointerCapture(e.pointerId); y0 = e.clientY; v0 = get(); moved = false;
    });
    el.addEventListener('pointercancel', () => { tap = null; });
    el.addEventListener('pointermove', (e) => {
      if (!el.hasPointerCapture(e.pointerId)) return;
      const dy = y0 - e.clientY; if (Math.abs(dy) > 3) moved = true;
      if (moved) { set(clamp(v0 + dy / 120)); }
    });
    el.addEventListener('pointerup', (e) => {
      if (tap) { const far = Math.abs(e.clientX - tap.x) + Math.abs(e.clientY - tap.y) > 10; tap = null; if (!far) toggle(); return; }
      if (!el.hasPointerCapture(e.pointerId)) return; el.releasePointerCapture(e.pointerId);
      if (!moved && toggles) { const v = get(); if (v > 0) { last = v; set(0); } else set(last || 0.5); }
      save();
    });
    el.addEventListener('wheel', (e) => { e.preventDefault(); set(clamp(get() - Math.sign(e.deltaY) * 0.05)); save(); }, { passive: false });
    el.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -0.05 : 0;
      if (d) { e.preventDefault(); set(clamp(get() + d)); save(); }
    });
  }

  // ---------------------------------------------------------------- levers: faders, knobs, pads
  const faderEls = {}, knobEls = {};
  for (const o of OUTPUTS) {
    const d = document.createElement('div'); d.className = 'fader lever'; d.dataset.lever = 'fader:' + o.id;
    d.innerHTML = '<span class="v"></span><input type="range" min="0" max="100" aria-label="' + o.name + ' fader"><label>' + o.name + '</label><span class="bound"></span>';
    const inp = d.querySelector('input');
    inp.addEventListener('input', () => { S.f[o.id] = inp.value / 100; paintFader(o.id); save(); });
    inp.addEventListener('pointerdown', (e) => { if (learning) { e.preventDefault(); pickTarget(d); } });
    $('faders').appendChild(d); faderEls[o.id] = d;
  }
  function paintFader(id) { const d = faderEls[id]; d.querySelector('input').value = Math.round(S.f[id] * 100); d.querySelector('.v').textContent = Math.round(S.f[id] * 100); }
  for (const k of KNOBS) {
    const d = document.createElement('div'); d.className = 'knob lever'; d.dataset.lever = 'knob:' + k.id;
    d.innerHTML = '<svg viewBox="0 0 46 46" tabindex="0" role="slider" aria-label="' + k.name + '"><circle cx="23" cy="23" r="18" fill="#1f1f24" stroke="#2f2f36" stroke-width="2"/>' +
      '<path class="arc" fill="none" stroke="#d9d9de" stroke-width="3" stroke-linecap="round"/><line class="tick" x1="23" y1="23" stroke="#efefef" stroke-width="2" stroke-linecap="round"/></svg>' +
      '<label>' + k.name + '</label><span class="v"></span><span class="bound"></span>';
    const svg = d.querySelector('svg');
    dragNumber(svg, () => S.k[k.id], (v) => { S.k[k.id] = v; paintKnob(k.id); }, false);
    svg.addEventListener('dblclick', () => { S.k[k.id] = k.def; paintKnob(k.id); save(); });
    $('knobs').appendChild(d); knobEls[k.id] = d;
  }
  function paintKnob(id) {
    const d = knobEls[id], v = S.k[id], k = KNOBS.find((x) => x.id === id), a0 = Math.PI * 0.75, a = a0 + v * Math.PI * 1.5;
    const p = (ang, r) => (23 + Math.cos(ang) * r).toFixed(2) + ' ' + (23 + Math.sin(ang) * r).toFixed(2);
    d.querySelector('.arc').setAttribute('d', v < 0.003 ? '' : 'M ' + p(a0, 18) + ' A 18 18 0 ' + (v > 2 / 3 ? 1 : 0) + ' 1 ' + p(a, 18));
    const t = d.querySelector('.tick'); t.setAttribute('x2', (23 + Math.cos(a) * 12).toFixed(2)); t.setAttribute('y2', (23 + Math.sin(a) * 12).toFixed(2));
    d.querySelector('.v').textContent = k.fmt ? k.fmt(v) : Math.round(v * 100);
    d.querySelector('svg').setAttribute('aria-valuenow', Math.round(v * 100));
  }
  const padEls = {};
  for (const p of PADS) {
    const b = document.createElement('button'); b.className = 'pad lever'; b.dataset.lever = 'pad:' + p.id;
    b.innerHTML = p.name + '<small>key ' + p.key + (p.hold ? ' · hold' : ' · tap') + '</small><span class="bound"></span>';
    b.addEventListener('pointerdown', (e) => { if (learning) { e.preventDefault(); pickTarget(b); return; } e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (x) { /* fine */ } padDown(p.id); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => padUp(p.id));
    $('pads').appendChild(b); padEls[p.id] = b;
  }
  function padDown(id) { if (S.pads[id]) return; S.pads[id] = true; padEls[id].classList.add('down'); if (id === 'fire') launch(0.5 + Math.random() * 0.2, true); midiNote(PADS.findIndex((p) => p.id === id) + 40, true); }
  function padUp(id) { if (!S.pads[id]) return; S.pads[id] = false; padEls[id].classList.remove('down'); midiNote(PADS.findIndex((p) => p.id === id) + 40, false); }
  document.addEventListener('keydown', (e) => { if (e.repeat || e.target.tagName === 'SELECT') return; const p = PADS.find((x) => x.key === e.key); if (p) padDown(p.id); });
  document.addEventListener('keyup', (e) => { const p = PADS.find((x) => x.key === e.key); if (p) padUp(p.id); });

  function paintAll() {
    for (const s of SIGNALS) for (const o of OUTPUTS) paintCell(s.id, o.id);
    for (const o of OUTPUTS) paintFader(o.id);
    for (const k of KNOBS) paintKnob(k.id);
    paintBindings(); paintShow(); $('preset').value = S.auto ? 'auto' : S.look;
  }

  // ---------------------------------------------------------------- MIDI: in (Learn), out (CC 20–27)
  let midi = null, midiOut = null, learning = false, learnTarget = null;
  $('midiBtn').onclick = async () => {
    if (!navigator.requestMIDIAccess) { status('This browser has no Web MIDI. Use Chrome.'); return; }
    try { midi = await navigator.requestMIDIAccess(); } catch (e) { status('MIDI was not allowed.'); return; }
    const hook = () => {
      const ins = []; midi.inputs.forEach((i) => { i.onmidimessage = onMIDI; ins.push(i.name); });
      const sel = $('midiOut'), cur = sel.value; sel.innerHTML = '<option value="">MIDI out: off</option>';
      midi.outputs.forEach((o) => { const op = document.createElement('option'); op.value = o.id; op.textContent = 'Out: ' + o.name; sel.appendChild(op); });
      sel.value = cur; sel.hidden = false;
      status(ins.length ? 'MIDI in: ' + ins.join(', ') : 'MIDI on, but no controller is plugged in.');
    };
    midi.onstatechange = hook; hook(); $('midiBtn').classList.add('on');
  };
  $('midiOut').onchange = (e) => { midiOut = midi && e.target.value ? midi.outputs.get(e.target.value) : null; };
  $('learn').onclick = () => {
    learning = !learning; learnTarget = null; $('learn').classList.toggle('on', learning);
    document.querySelectorAll('.target').forEach((x) => x.classList.remove('target'));
    status(learning ? 'Learn: click a fader, knob, pad or dot, then move a control on your MIDI device. Click Learn again to finish.' : 'Learn off.');
  };
  function pickTarget(el) {
    document.querySelectorAll('.target').forEach((x) => x.classList.remove('target'));
    learnTarget = el.dataset.lever || (el.closest('[data-lever]') || {}).dataset.lever; (el.closest('[data-lever]') || el).classList.add('target');
    status('Learn: now move a knob, fader or pad on your controller for ' + learnTarget.split(':').slice(1).join(' → ') + '.');
  }
  function onMIDI(m) {
    const [st, n, v] = m.data, kind = st & 0xf0, ch = (st & 0x0f) + 1;
    let key = null, val = 0, on = false;
    if (kind === 0xb0) { key = 'cc:' + ch + ':' + n; val = v / 127; }
    else if (kind === 0x90 || kind === 0x80) { key = 'note:' + ch + ':' + n; on = kind === 0x90 && v > 0; val = on ? 1 : 0; if (kind === 0x80 || !on) on = false; }
    if (!key) return;
    if (learning && learnTarget && (kind === 0xb0 || on)) {
      for (const k in S.bind) if (S.bind[k] === learnTarget) delete S.bind[k];
      S.bind[key] = learnTarget; save('keep'); paintBindings();
      status('Tied ' + key.replace(/:/g, ' ') + ' → ' + learnTarget.split(':').slice(1).join(' → ') + '. Click another lever, or Learn to finish.');
      document.querySelectorAll('.target').forEach((x) => x.classList.remove('target')); learnTarget = null; return;
    }
    const t = S.bind[key]; if (!t) return;
    const [type, a, b] = t.split(':');
    if (type === 'pad') { if (kind === 0xb0) { if (val > 0.5) padDown(a); else padUp(a); } else if (on) padDown(a); else padUp(a); }
    else if (type === 'fader') { S.f[a] = val; paintFader(a); }
    else if (type === 'knob') { S.k[a] = val; paintKnob(a); }
    else if (type === 'cell') { S.w[a][b] = val; paintCell(a, b); }
    clearTimeout(onMIDI.t); onMIDI.t = setTimeout(save, 400);
  }
  function paintBindings() {
    document.querySelectorAll('.lever .bound').forEach((x) => { x.textContent = ''; });
    for (const k in S.bind) {
      const el = document.querySelector('[data-lever="' + S.bind[k] + '"]'); if (!el) continue;
      const lab = k.replace(/^cc:(\d+):(\d+)$/, 'CC$2').replace(/^note:(\d+):(\d+)$/, 'N$2');
      const b = el.querySelector('.bound'); if (b) b.textContent = lab; else el.title = el.title.replace(/ \[.*\]$/, '') + ' [' + lab + ']';
    }
  }
  const sentCC = {};
  function midiCC() { if (!midiOut) return; OUTPUTS.forEach((o, i) => { const v = Math.round(S.out[o.id] * 127); if (sentCC[o.id] !== v) { sentCC[o.id] = v; midiOut.send([0xb0, 20 + i, v]); } }); }
  function midiNote(n, on) { if (midiOut) midiOut.send([on ? 0x90 : 0x80, n, on ? 100 : 0]); }

  // ---------------------------------------------------------------- events → signals
  const NAMES = C.NOTE_NAMES || ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const noteName = (m) => NAMES[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);
  const sigOf = {}; for (const s of SIGNALS) if (s.layers) for (const l of s.layers) sigOf[l] = s;
  const LEADS = { sax: 1, bells: 1, keys: 1, guitar: 1, pluck: 1 };
  let barLine = false, sectionMark = null;
  function onEvent(e) {
    if (e.type === 'hit') {
      const s = sigOf[e.layer]; if (!s) return;
      if (following && host() && host().silent(e.layer)) return;       // you play this one now: the band's copy makes no sound
      S.sig[s.id] = 1; S.hits++; S.hitTimes.push(e.t);
      if (LEADS[e.layer] && e.sounding && e.sounding.length) S.sig.pitch = clamp((Math.max.apply(null, e.sounding) - 48) / 48);
      S.lastNote = { e, s, beat: beatPos(e.t) }; paintNote();
      logLine(pos(e.t) + '  hit   ' + pad(e.layer, 8) + (e.sounding && e.sounding.length ? e.sounding.map(noteName).join(' ') : ''));
    } else if (e.type === 'bar') {
      const prevSec = S.section; autoLook();
      S.section = e.section; S.bar = e.bar; S.barT = e.t; S.bpm = e.bpm; S.key = e.key; S.levels = e.levels; S.blending = !!(e.mix && e.mix.state === 'mix');
      if (e.chordDeg !== S.chordDeg) S.sig.chord = 1; S.chordDeg = e.chordDeg; S.chordName = e.chord;
      if (e.bar % 8 === 0) S.sig.phrase = 1;
      let lv = 0, wt = 0; for (const l in e.levels) { const w = l === 'kick' || l === 'bass' ? 2 : 1; lv += Math.min(1, e.levels[l]) * w; wt += w; }
      S.energyTarget = 0.5 * (wt ? lv / wt : 0) + 0.5 * (SECTION_ENERGY[e.section] || 0.4);
      barLine = true; if (prevSec !== e.section) sectionMark = e.section;
      logLine(pos(e.t) + '  <b>bar</b>   ' + pad(e.section, 10) + pad(e.chord, 6) + (e.mix ? ' mix ' + (e.mix.done || 0) + '/' + (e.mix.len || e.mix.bars || '') : ''));
      cueDrop(e);
    } else if (e.type === 'song') { logLine(pos(e.t) + '  <b>song</b>  ' + code(songA())); }
  }
  // Your own playing. A held key is a coloured beam from the floor at its place on the keyboard, with a burst of sparks on
  // the right screen (on the TV when there is none). A drum pad lights what that drum lights. Shown at once: nobody can
  // know your next note, so the TV delay slider cannot help here.
  const live = [];
  function liveNote(n) {
    if (n.drum) { const d = n.drum.toLowerCase(); if (n.on) S.sig[/kick/.test(d) ? 'kick' : /clap/.test(d) ? 'clap' : /hat/.test(d) ? 'hats' : 'drums'] = 1; return; }
    if (!n.on) { for (const k of live) if (k.source === n.source && k.midi === n.midi) k.held = false; return; }
    const x = 0.06 + 0.88 * clamp((n.midi - 36) / 48), hue = (300 + 360 * ((n.midi % 12) / 12)) % 360;
    live.push({ midi: n.midi, source: n.source, x, angle: Math.PI / 2 + (0.5 - x) * 0.5, on: 0.45 + 0.55 * clamp(n.vel), hue, held: true, age: 0 });
    if (live.length > 4) live.shift();                               // the GPU draws four; the oldest goes first
    const sx = (sideOpen('right') ? 1 + (0.1 + 0.8 * x) * sides.right.w : x) * W;
    for (let i = 0; i < 26; i++) spawn(sx, H * 0.7, 1.5 + Math.random() * 5 * (0.4 + n.vel), hue + Math.random() * 30, 0.7);
  }
  const pad = (s, n) => (String(s) + '          ').slice(0, n);
  const barDur = () => 240 / S.bpm;
  function beatPos(t) { return Math.max(0, (t - S.barT) / (60 / S.bpm)); }   // beats into the bar (0..4)
  function pos(t) { const b = beatPos(t); return String(S.bar + 1).padStart(3) + '.' + (Math.floor(b) % 4 + 1) + '.' + (Math.floor(b * 4) % 4 + 1); }
  function logLine(s) { S.log.unshift(s); if (S.log.length > 11) S.log.length = 11; S.logDirty = true; }

  // The trick pros pay for: the Drop is known ahead. On the bar before it, book a shell to launch early,
  // so it bursts exactly on the Drop's downbeat (real pyro has the same lead time to account for).
  const FLIGHT = 0.9;
  function cueDrop(e) {
    const a = songA(); if (!a || S.blending) { S.cue = ''; return; }
    const drop = a.sections.find((x) => x.name === 'Drop'); if (!drop) return;
    const left = drop.start - e.bar;
    if (left > 0 && left <= 8) S.cue = 'Drop in ' + left + (left === 1 ? ' bar' : ' bars') + (left === 1 && S.f.fire > 0 ? ' · fireworks armed: launch ' + FLIGHT + ' s early to burst on beat 1' : '');
    else if (e.section === 'Drop' && e.bar === drop.start) S.cue = 'DROP · cue fired on the downbeat';
    else S.cue = e.section === 'Drop' ? 'Drop · ' + (drop.start + drop.bars - e.bar) + ' bars left' : '';
    if (left === 1 && S.f.fire > 0 && S.k.intensity > 0) S.dropCue = e.t + barDur() - FLIGHT;
  }

  // ---------------------------------------------------------------- the frame loop
  const roll = $('roll'), rg = roll.getContext('2d'); let rowY = [], rowH = 40;
  // Size the strip to the real table rows, so each signal's heat row sits beside its name.
  function fitRoll() {
    const rows = [...map.querySelectorAll('tr')].slice(1, 1 + SIGNALS.length), top = rows[0].getBoundingClientRect().top;
    const bottom = rows[rows.length - 1].getBoundingClientRect().bottom, k = 2;
    roll.style.height = (bottom - top) + 'px'; roll.width = 320; roll.height = Math.round((bottom - top) * k);
    rowY = rows.map((r) => (r.getBoundingClientRect().top - top) * k); rowH = rows[0].getBoundingClientRect().height * k;
  }
  fitRoll(); window.addEventListener('resize', fitRoll);
  const stage = $('stage'), g = stage.getContext('2d');
  const W = ShowOverlay.W, H = ShowOverlay.H;                       // stage units; the canvas itself may have up to 9 times the pixels
  const parts = [], shells = []; let flash = 0, lastFlash = 0, lastT = performance.now(), hueNow = 20, frame = 0;

  // One flash limit, shared by all screens and by the Party page: show-limit.js.
  const limit = ShowLimit.create(() => S.show.calm), mayFlash = limit.mayFlash;
  function gate(o) {
    const sg = S.blending ? SECTION_GATE['Mixing out'] : (SECTION_GATE[S.section] === undefined ? 0.5 : SECTION_GATE[S.section]);
    return 1 - S.k.restraint * (o.big ? 1 : 0.5) * (1 - sg);
  }
  function tick(nowMs) {
    const dt = Math.min(0.1, (nowMs - lastT) / 1000); lastT = nowMs; frame++;
    if (following) follow();
    const playing = !!(player && player.state.playing);
    let now = 0;
    if (player) {
      now = heard();
      for (const e of due(now)) onEvent(e);
    }
    // signals: envelopes decay; clock and levels are computed
    const decayMul = Math.pow(2, (S.k.decay - 0.5) * 3);
    for (const s of SIGNALS) {
      if (s.kind === 'clock') { const b = beatPos(now) % 1; S.sig.beat = playing ? Math.pow(1 - b, 3) : 0; }
      else if (s.kind === 'level') {
        if (s.id === 'energy') S.sig.energy += ((playing ? S.energyTarget : 0) - S.sig.energy) * (1 - Math.exp(-dt / 1.2));
        if (s.id === 'riser') S.sig.riser = playing ? riser(now) : 0;
      } else if (s.kind === 'hold') { if (!playing) S.sig.pitch *= Math.exp(-dt / 0.5); }
      else S.sig[s.id] *= Math.exp(-dt / (s.tau * decayMul));
    }
    // patch: signals × weights × fader × restraint × intensity, then the pads on top
    for (const o of OUTPUTS) {
      let v = 0; for (const s of SIGNALS) v += S.w[s.id][o.id] * S.sig[s.id];
      S.prevOut[o.id] = S.out[o.id];
      S.out[o.id] = clamp(v) * S.f[o.id] * gate(o) * S.k.intensity;
    }
    if (S.pads.strobe) S.out.strobe = 1;
    if (S.pads.lasers) S.out.lasers = 1;
    if (S.pads.blackout) for (const o of OUTPUTS) S.out[o.id] = 0;
    // fireworks: a rising edge across the threshold, plus the pre-booked Drop cue
    if (S.out.fire >= S.k.firethr * 0.98 + 0.01 && S.prevOut.fire < S.k.firethr * 0.98 + 0.01 && S.k.firethr < 0.99) launch(0.45 + Math.random() * 0.25, false);
    if (S.dropCue && player && now >= S.dropCue) { S.dropCue = null; if (!S.pads.blackout) { launch(0.3, true); launch(0.5, true); launch(0.7, true); } }
    // strobe: on a rising strobe output, or held high, never faster than the cap (≤ 3 a second)
    const cap = Math.max(0.2, S.k.strobemax * 3), sv = S.out.strobe;
    if (sv > 0.3 && (nowMs - lastFlash) / 1000 >= 1 / cap && (sv > S.prevOut.strobe + 0.05 || sv > 0.85) && mayFlash(nowMs)) { flash = Math.min(1, sv); lastFlash = nowMs; midiNote(45, true); }
    flash *= Math.exp(-dt / 0.045);

    for (let i = live.length - 1; i >= 0; i--) { const k = live[i]; k.age += dt; k.on *= Math.exp(-dt / (k.held && k.age < 20 ? 2.5 : 0.18)); if (k.on < 0.01) live.splice(i, 1); }
    drawStage(dt, nowMs / 1000, playing);
    if (frame % 2 === 0) { paintLive(); drawRoll(); }
    if (frame % 2 === 0) midiCC();
    requestAnimationFrame(tick);
  }
  function riser(now) {
    const a = songA(); if (!a || S.blending) return 0;
    const sec = C.sectionAt(a, S.bar); if (!sec || (sec.name !== 'Build' && sec.name !== 'Breakdown')) return 0;
    const p = clamp((S.bar - sec.start + clamp((now - S.barT) / barDur())) / sec.bars);
    return p * p;
  }

  // ---------------------------------------------------------------- the stage
  // Two layers: the GPU stage behind (haze, lasers, board, wash: show-stage-gl.js) and this 2D canvas on top
  // (sparks, fireworks, strobe, blackout, label). Without WebGL2, drawFallback() paints a simpler base layer
  // from the same laser poses, so both paths move identically.
  // Colour: each chord degree has its own hue (warm or cool set, blended by Warmth), plus drift, plus the Colour output.
  const WARM = [18, 35, 350, 300, 45, 8, 330], COOL = [205, 235, 265, 185, 290, 215, 250];
  const LASER_GREEN = [0.12, 1.0, 0.22];
  let current = null, litAt = -1e9;
  function lerpHue(a, b, t) { const d = ((b - a + 540) % 360) - 180; return (a + d * t + 360) % 360; }
  function launch(xn, big) { shells.push({ x: xn * W, y: H, vy: -(H * (big ? 0.62 : 0.5)) / FLIGHT, t: 0, big, hue: (hueNow + (Math.random() * 80 - 40) + 360) % 360 }); midiNote(46, true); }
  const glStage = window.ShowStageGL ? window.ShowStageGL.create($('stageGL'), true) : null;
  if (!glStage) $('stageGL').hidden = true;
  // Smoothed looks: lasers snap on and release in ~90 ms; the board fades in ~150 ms and out over ~600 ms.
  const look = { laser: 0, board: 0, rings: 0, wash: 0, prevAngle: [null, null], pose: null, boardPose: null };
  function songPos(now) {
    const a = songA(), frac = player ? clamp((now - S.barT) / barDur()) : 0, bars = S.bar + frac;
    let barsToDrop = null, dropBar = null;
    if (a && !S.blending) {
      const drop = a.sections.find((x) => x.name === 'Drop');
      if (drop) { if (S.bar < drop.start) barsToDrop = drop.start - S.bar; else if (S.bar < drop.start + drop.bars) dropBar = S.bar - drop.start; }
    }
    return { bars, section: S.blending ? 'Mixing out' : S.section, barsToDrop, dropBar, riser: S.sig.riser, lasers: look.laser, spread: S.k.spread };
  }
  function drawStage(dt, t, playing) {
    const o = S.out, bo = S.pads.blackout, now = heard(), calm = S.show.calm;
    const lit = playing || !following ? 1 : 0;                       // following the mixer: Stop, or a closed mixer, means dark
    if (lit) litAt = performance.now(); const fadeOut = Math.max(0, 1 - (performance.now() - litAt) / 2000);   // fully dark 2 real seconds later, however slow this computer draws
    const base = lerpHue(lerpHue(COOL[S.chordDeg % 7], WARM[S.chordDeg % 7], S.k.warmth), (t * 40 * S.k.drift) % 360, S.k.drift * 0.5);
    hueNow = lerpHue(hueNow, (base + o.hue * 55) % 360, 1 - Math.exp(-dt / 0.35));
    const beat = beatPos(now);
    // smoothing: instant laser attack, short release; slow board
    look.laser = o.lasers >= look.laser ? o.lasers : look.laser * Math.exp(-dt / 0.09);
    const pos = songPos(now); pos.steady = calm; pos.power = limit.power(); const pose = ShowChoreo.laserPose(pos);
    const bp = ShowChoreo.boardPose(pos);
    // look budget: one hero at a time. When the lasers are up, the wash and the board step back.
    const hero = look.laser > 0.5 ? 1 : look.laser * 2;
    const boardTarget = bo || bp.blackout || !lit ? 0 : (bp.bright * 0.75 + o.pulse * 0.5) * (1 - 0.4 * hero) * S.k.intensity;
    look.board += (boardTarget - look.board) * (1 - Math.exp(-dt / (boardTarget > look.board ? 0.15 : 0.6)));
    look.rings += (bp.rings - look.rings) * (1 - Math.exp(-dt / (2 * barDur())));
    look.wash += ((bo || bp.blackout ? 0 : o.wash * (1 - 0.7 * hero)) - look.wash) * (1 - Math.exp(-dt / 0.25));
    const laser = bo || !lit || pose.blackout ? limit.dark() : limit.laser(pose.heads[0].on, dt, t * 1000);
    pose.heads.forEach((h, i) => { h.prev = look.prevAngle[i] === null ? h.angle : look.prevAngle[i]; look.prevAngle[i] = h.angle; h.on = laser; });
    look.pose = pose; look.boardPose = bp;
    const u = { time: t, fog: 0.35 + o.haze * 0.65, wall: look.board * fadeOut, rings: look.rings * (0.4 + o.pulse * 0.2) * fadeOut, beat: beat % 1, wash: look.wash * fadeOut,
      hue: hueNow, hue2: (hueNow + 35) % 360, kick: bo || !lit ? 0 : limit.kick(S.sig.kick, t * 1000) * S.f.pulse, heads: pose.heads, laser: LASER_GREEN,
      keys: bo ? [] : live, over: 0.7, dim: calm ? 0.45 : 1, beam: S.show.beam, full: big() };
    // Adaptive resolution: if frames take longer than ~22 ms, draw the GPU stage smaller (down to 35%); grow back when smooth.
    look.ft = look.ft === undefined ? 16 : look.ft * 0.92 + dt * 1000 * 0.08;
    look.scale = Math.max(0.35, Math.min(1, (look.scale || 1) * (look.ft > 22 ? 0.97 : look.ft < 17 ? 1.01 : 1)));
    u.scale = look.scale;
    const gpu = glStage && glStage.render(u);
    ShowOverlay.fit(stage, u.full, 16 / 9);
    // sparks: burst on each rise of the Sparks output
    const rise = o.sparks - S.prevOut.sparks;
    if (rise > 0.02 && !bo) { const n = Math.round(rise * 40), x = W * (0.15 + Math.random() * 0.7), y = H * (0.55 + Math.random() * 0.2); for (let i = 0; i < n; i++) spawn(x, y, 1 + Math.random() * 4, (hueNow + 40 + Math.random() * 30) % 360, 0.9); }
    // fireworks: shells rise, then burst
    for (let i = shells.length - 1; i >= 0; i--) {
      const s = shells[i]; s.t += dt; s.y += s.vy * dt; s.vy += H * 0.35 * dt;
      if (s.t >= FLIGHT) { const n = s.big ? 140 : 80; for (let k = 0; k < n; k++) { const a = (k / n) * 6.283, sp = (s.big ? 7 : 5) * (0.6 + Math.random() * 0.4); parts.push({ x: s.x, y: s.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, dec: 0.55, h: s.hue, size: 2.2 }); } if (mayFlash(t * 1000)) flash = Math.max(flash, s.big ? 0.35 : 0.15); shells.splice(i, 1); }
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.x += p.vx * dt * 60; p.y += p.vy * dt * 60; p.vy += 0.06 * dt * 60; p.vx *= 0.985; p.vy *= 0.985; p.life -= p.dec * dt;
      if (p.life <= 0) parts.splice(i, 1);
    }
    if (parts.length > 2500) parts.splice(0, parts.length - 2500);
    current = { u, parts, shells, flash, blackout: bo, dim: calm ? 0.6 : 1 };   // what the side screens draw their slice of
    ShowOverlay.draw(stage, g, current, { x: 0, w: 1 });
    if (!gpu) { g.globalCompositeOperation = 'destination-over'; drawFallback(u); g.globalCompositeOperation = 'source-over'; }
    if (!u.full) { g.fillStyle = 'rgba(255,255,255,.45)'; g.font = '22px system-ui'; g.fillText(player ? S.section + ' · ' + S.chordName : following ? 'Press Play on the mixer' : 'Press Play', 22, H - 24); }
  }
  // The 2D base layer, only when WebGL2 is missing: board, wash, and the same two laser heads (thick soft beams).
  function drawFallback(u) {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    const bx = W * 0.2, by = H * 0.1, bw = W * 0.6, bh = H * 0.5;
    const lg = g.createLinearGradient(bx, 0, bx + bw, 0); lg.addColorStop(0, 'hsl(' + u.hue + ',80%,' + (u.wall * 45) + '%)'); lg.addColorStop(1, 'hsl(' + u.hue2 + ',80%,' + (u.wall * 40) + '%)');
    g.fillStyle = lg; g.fillRect(bx, by, bw, bh);
    const fl = g.createRadialGradient(W / 2, H, 0, W / 2, H, W * 0.6); fl.addColorStop(0, 'hsla(' + u.hue + ',80%,50%,' + (u.wash * 0.35) + ')'); fl.addColorStop(1, 'hsla(0,0%,0%,0)');
    g.fillStyle = fl; g.fillRect(0, 0, W, H);
    for (const h of u.heads) {
      if (h.on <= 0.001) continue;
      const ox = h.x * W, oy = H - h.y * H, rays = h.mode === 'sheet' ? 9 : h.rays;
      for (let k = 0; k < rays; k++) {
        const ang = h.angle + (rays === 1 ? 0 : (k / (rays - 1) - 0.5) * 2 * h.fan), ex = ox + Math.cos(ang) * W * 1.5, ey = oy - Math.sin(ang) * W * 1.5;
        g.strokeStyle = 'rgba(40,255,70,' + h.on * 0.18 * u.fog + ')'; g.lineWidth = 8; g.beginPath(); g.moveTo(ox, oy); g.lineTo(ex, ey); g.stroke();
        g.strokeStyle = 'rgba(200,255,200,' + h.on * 0.9 + ')'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(ox, oy); g.lineTo(ex, ey); g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
  }
  function spawn(x, y, sp, h, dec) { const a = Math.random() * 6.283; parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1.5, life: 1, dec, h, size: 1.6 }); }

  // ---------------------------------------------------------------- live painting of the page
  const DMX = [['Wash dim', () => S.out.wash], ['Wash R', () => rgb()[0]], ['Wash G', () => rgb()[1]], ['Wash B', () => rgb()[2]],
    ['Strobe', () => flash], ['Laser', () => look.laser], ['Laser tilt', () => (look.pose ? (look.pose.heads[0].angle - ShowChoreo.LOW) / (ShowChoreo.HIGH - ShowChoreo.LOW) : 0)],
    ['LED wall', () => S.out.pulse], ['Hazer', () => S.out.haze], ['Sparks', () => S.out.sparks], ['Fire cue', () => (shells.length ? 1 : 0)], ['Blackout', () => (S.pads.blackout ? 1 : 0)]];
  function rgb() { const h = hueNow / 60, x = 1 - Math.abs((h % 2) - 1), i = Math.floor(h) % 6; const c = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][i]; return c.map((v) => v * S.out.wash); }
  $('dmx').innerHTML = DMX.map((d, i) => '<div><i></i><b>' + (i + 1) + '</b><small>' + d[0] + '</small></div>').join('');
  const dmxEls = [...$('dmx').children];
  function paintLive() {
    for (const s of SIGNALS) meters[s.id].style.width = (S.sig[s.id] * 100).toFixed(1) + '%';
    for (const s of SIGNALS) for (const o of OUTPUTS) { const w = S.w[s.id][o.id]; cells[s.id + ':' + o.id].style.setProperty('--live', w > 0 ? Math.min(1, w * S.sig[s.id] * 2.5).toFixed(2) : 0); }
    for (const o of OUTPUTS) totals[o.id].style.height = (S.out[o.id] * 100).toFixed(1) + '%';
    DMX.forEach((d, i) => { const v = Math.round(clamp(d[1]()) * 255); dmxEls[i].firstChild.style.height = (v / 2.55) + '%'; dmxEls[i].children[1].textContent = v; });
    $('cue').textContent = S.cue || (player ? ' ' : 'Cues appear here: the Drop is known ahead of time, so fireworks can launch early and burst on the beat.');
    if (S.logDirty) { $('log').innerHTML = S.log.join('\n'); S.logDirty = false; }
    // the "how it works" strip
    const a = songA(), now = heard();
    S.hitTimes = S.hitTimes.filter((t) => t > now - 2);
    if (a) {
      const drop = a.sections.find((x) => x.name === 'Drop'), left = drop ? drop.start - S.bar : 0;
      $('l1').textContent = code(a) + (left > 0 ? ' · Drop in ' + left + ' bars' : ' · ' + S.section);
      $('l2').textContent = Math.round(S.bpm) + ' BPM · ' + (player.state.late || 0) + ' late';
      $('l3').textContent = (S.hitTimes.length / 2).toFixed(0) + ' notes/s · bar ' + (S.bar + 1) + ' · ' + S.chordName;
    }
    const top = SIGNALS.slice().sort((x, y) => S.sig[y.id] - S.sig[x.id])[0];
    $('l4').textContent = 'loudest: ' + top.name + ' ' + S.sig[top.id].toFixed(2);
    let nz = 0; for (const s of SIGNALS) for (const o of OUTPUTS) if (S.w[s.id][o.id] > 0) nz++;
    $('l5').textContent = nz + ' of 128 weights on · gate ' + gate({ big: true }).toFixed(2);
    $('l6').textContent = OUTPUTS.map((o) => Math.round(S.out[o.id] * 9)).join('') + (midiOut ? ' → MIDI' : '');
    $('f3').classList.toggle('hot', S.sig.kick > 0.6); $('f6').classList.toggle('hot', flash > 0.2 || shells.length > 0);
  }
  // The scrolling strip: each signal's last 6 seconds as a heat row, bar lines in grey.
  function drawRoll() {
    const w = roll.width;
    rg.drawImage(roll, -2, 0);
    rg.fillStyle = '#0a0a0c'; rg.fillRect(w - 2, 0, 2, roll.height);
    const css = getComputedStyle(document.documentElement);
    SIGNALS.forEach((s, i) => { const v = S.sig[s.id]; if (v < 0.02) return; rg.globalAlpha = Math.min(1, v); rg.fillStyle = css.getPropertyValue('--f-' + s.fam); rg.fillRect(w - 2, rowY[i] + 4, 2, rowH - 8); });
    rg.globalAlpha = 1;
    if (barLine) { rg.fillStyle = '#3a3a42'; rg.fillRect(w - 1, 0, 1, roll.height); barLine = false; }
    if (sectionMark) { rg.fillStyle = '#cfcfd6'; rg.font = '20px system-ui'; rg.fillText(sectionMark, w - 2 - rg.measureText(sectionMark).width, 20); sectionMark = null; }
  }
  // The latest note as data, and its feature vector.
  const VEC = ['drums', 'low end', 'harmony', 'lead', 'pitch', 'beat pos', 'phrase pos', 'energy', 'chord'];
  $('vec').innerHTML = VEC.map(() => '<div><i></i></div>').join(''); $('veclab').innerHTML = VEC.map((v) => '<span>' + v + '</span>').join('');
  const vecEls = [...$('vec').children].map((d) => d.firstChild);
  function paintNote() {
    const n = S.lastNote; if (!n) return;
    if (paintNote.at && performance.now() - paintNote.at < 120) return; paintNote.at = performance.now();
    const e = n.e, pitch = e.sounding && e.sounding.length ? e.sounding : [];
    const kv = [['when', 'bar ' + (S.bar + 1) + ', beat ' + (Math.floor(n.beat) % 4 + 1) + ', step ' + (Math.floor(n.beat * 4) % 16 + 1) + ' of 16'],
      ['instrument', e.layer + ' (' + FAMS[n.s.fam].toLowerCase() + ')'], ['notes', pitch.length ? pitch.map(noteName).join(' ') + '  (MIDI ' + pitch.map((m) => Math.round(m)).join(', ') + ')' : 'no pitch (a drum)'],
      ['section', S.section], ['chord', S.chordName + ' (degree ' + (S.chordDeg + 1) + ')'], ['audio time', e.t.toFixed(3) + ' s']];
    $('noteKV').innerHTML = kv.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('');
    const f = n.s.fam, vec = [f === 'drums', f === 'low', f === 'harm', f === 'lead', pitch.length ? clamp((Math.max.apply(null, pitch) - 24) / 72) : 0,
      (n.beat % 4) / 4, (S.bar % 8) / 8, S.sig.energy, S.chordDeg / 6].map(Number);
    vec.forEach((v, i) => { vecEls[i].style.opacity = (0.08 + v * 0.92).toFixed(2); vecEls[i].parentNode.title = VEC[i] + ' = ' + v.toFixed(2); });
  }
  function status(s) { $('status').textContent = s; }

  paintAll();
  requestAnimationFrame(tick);
  // For the automated check (test runner / screenshots): a read-only peek.
  // The page's structure: every control and panel, by id and count. test/show-map-structure.json holds the
  // expected answer; test/show-map-check.js asserts it at desktop and phone widths.
  function structure() {
    return { ids: [...document.querySelectorAll('[id]')].map((e) => e.id).filter((id) => !/^(tot-)/.test(id)).sort(),
      signals: SIGNALS.map((x) => x.id), outputs: OUTPUTS.map((x) => x.id), knobs: KNOBS.map((x) => x.id), pads: PADS.map((x) => x.id), looks: Object.keys(LOOKS),
      cells: document.querySelectorAll('.cell button').length, faders: document.querySelectorAll('.fader input').length, knobEls: document.querySelectorAll('.knob svg').length,
      padEls: document.querySelectorAll('.pad').length, dmx: DMX.map((d) => d[0]), flowSteps: document.querySelectorAll('#flow .step').length, totals: document.querySelectorAll('.tot').length,
      outputKeys: Object.keys(S.out), vector: VEC.slice() };
  }
  // For the side screens: the frame to draw, and where this screen sits beside the TV. null = nothing to show.
  function sideFrame(id, width) {
    if (!sides[id]) return null; sides[id].w = width;
    return { frame: current, view: { x: id === 'left' ? -width : 1, w: width } };
  }
  function joinSide(id, win) { if (id in sides) sides[id] = { win, w: 1 }; }                 // also after this page was reloaded
  window.ShowMap = { following, live: () => live, sideFrame, joinSide, mayFlash, frame: () => current, state: S, player: () => player, structure, gpu: () => !!(glStage && glStage.ok), look: () => look, outputs: () => Object.assign({}, S.out), signals: () => Object.assign({}, S.sig) };
})();
