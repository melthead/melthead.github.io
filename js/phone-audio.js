// phone-audio.js — one shared way for the phone pages (phone.html, kids.html) to start and steer the sound.
//
// Why it exists: a phone browser has rules a laptop does not. Sound may only start from a tap. An iPhone mutes
// web sound when its silent switch is on unless the page says it is "playback". The screen dims and stops the
// music unless the page asks it to stay awake. And a child must never be able to make it louder than a grown-up
// allowed. Every phone page gets those things from here instead of writing them again.
//
// It changes nothing in the engine (js/instruments.js, js/composer.js, js/mixer.js); it only calls it.
// It is the ONLY code on a phone page allowed to call: player.drainUI, band.setVolume, band.setFader,
// player.setForce, band.pianoOn, band.pianoOff, band.setPianoVolume, band.setTalkover. Pages go through the functions below, so two features
// (say "Freeze" and an instrument's volume) can never overwrite each other.
//
// ---- THE CONTRACT ----
//   start({ setup(band, player) })   Call from a tap (a click handler). Builds the engine once. Returns { ctx, band, player }.
//   get()                            The same three, or null before the first tap. Always check for null.
//   started()                        true once start() has run.
//   play() / stop() / toggle() / isPlaying()
//   on(fn) / off(fn)                 fn(event) for every engine message, from ONE shared loop:
//                                      { type:'bar', key, mode, chordDeg, chord, section, bar, bpm, ... }  each bar
//                                      { type:'hit', layer, sounding }                                     an instrument played a note
//                                      { type:'song' }                                                     a new song took over
//                                      { type:'audio', state }   'running' | 'suspended' | 'interrupted'   the phone paused or resumed sound
//   Loudness, in order from the instrument to your ears:
//     setFader(layer, 0..1.5)        your volume for one instrument (remembered)
//     setMute(name, layers|null)     a named mute over a list of layers; null lifts it. Mutes act within 30 ms.
//                                      e.g. setMute('freeze', Band.LAYERS), setMute('lead', ['bass','strings',...])
//     audible(layer)                 true when the layer's fader is above 0 and no mute covers it
//     setVolume(0..1)                the page's volume
//     setCeiling(0..1)               a cap on everything, your own notes included. Nothing gets louder than this.
//                                      It caps the page's signal only; the phone's own volume buttons still apply.
//     volumeNow(), ceiling(), peak() what the cap is set to, and the loudest sample after it right now (0..1), for checks
//   setForce(layer, 'on'|'off'|null) the song's On / Off / Auto switch for an instrument (lands on the next bar line)
//   force(layer)                     what was asked: 'on' | 'off' | null
//   setPianoVolume(0..2.5)           your own notes' volume (remembered; 1.6 unless set: the band comes out of a mastering
//                                      chain at club loudness and your piano skips it, so at 1 it sat about 12 dB under)
//   pianoVolume()                    what was asked
//   Talkover: while you play, the band dips to TALKOVER (about 4 dB) and swells back after you stop. Always on here.
//   noteOn(midi, vel) / noteOff(midi)   your own notes (electric piano). Counted per note, so two fingers or two
//                                      chords can share a note and letting one go does not cut the other.
//   allNotesOff(), heldNotes()       let every note go; the notes held right now
//   muteOf(name), capGain()          for the checks: a mute's layer list; the cap knob's real value
//   notes                            the last 400 notes you played, for the checks: { midi, vel }
(function (global) {
  'use strict';
  let ctx = null, band = null, player = null, wake = null, cap = null, meter = null, meterBuf = null;
  const listeners = [], faders = {}, mutes = {}, forces = {}, notes = [], held = new Map();
  const st = { volume: 0.8, ceiling: 1, piano: 1.6 };
  const TALKOVER = 0.6;   // 2026-12-11: the piano was lost under the drums in "You lead"
  const LAYERS = () => global.Band.LAYERS;

  const emit = (e) => { for (const fn of listeners) { try { fn(e); } catch (err) { console.error(err); } } };
  const muted = (l) => Object.keys(mutes).some((n) => mutes[n] && mutes[n].indexOf(l) >= 0);
  const userFader = (l) => (faders[l] === undefined ? 1 : faders[l]);
  function applyFader(l) { if (band) band.setFader(l, muted(l) ? 0 : userFader(l)); }
  function applyVolume() { if (cap) cap.gain.setTargetAtTime(Math.min(st.volume, st.ceiling), ctx.currentTime, 0.03); }

  // iPhone: without this, the silent switch mutes the page and the music stops when the screen locks.
  function claimPlayback() { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not an iPhone */ } }
  async function keepAwake(on) {
    try {
      if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      if (!on && wake) { const w = wake; wake = null; await w.release(); }
    } catch (e) { wake = null; /* refused (low battery, old phone, not https): the music still plays */ }
  }
  function resume() { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); }
  // Coming back to the page: a phone may have paused the sound and dropped the stay-awake request.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !ctx) return;
    resume(); if (player && player.state.playing) keepAwake(true);
  });

  function drain() {
    if (!player) return;
    let events = [];
    try { events = player.drainUI(ctx.currentTime); } catch (e) { return; }
    for (const e of events) emit(e);
  }

  function start(opts) {
    claimPlayback();
    if (band) { resume(); return { ctx, band, player }; }
    ctx = new AudioContext({ latencyHint: 'interactive' });        // 'interactive' = the smallest delay the phone can manage
    band = global.Band.createBand(ctx); player = global.Mixer.createPlayer(ctx, band);
    // The cap: everything the engine makes (band and your notes) passes through one more volume knob that only
    // this file turns. The engine's own volume is left alone.
    cap = ctx.createGain(); cap.gain.value = Math.min(st.volume, st.ceiling);
    meter = ctx.createAnalyser(); meter.fftSize = 2048; meterBuf = new Float32Array(meter.fftSize);
    try { band.output.disconnect(ctx.destination); } catch (e) { /* already apart */ }
    band.output.connect(cap); cap.connect(ctx.destination); cap.connect(meter);
    band.setVolume(1);                                             // the engine's own volume stays where its maker set it; the cap below is ours
    band.setPianoVolume(st.piano); band.setTalkover(TALKOVER);
    ctx.addEventListener('statechange', () => emit({ type: 'audio', state: ctx.state }));
    for (const l of LAYERS()) { applyFader(l); if (forces[l]) player.setForce(l, forces[l]); }
    if (opts && opts.setup) opts.setup(band, player);
    setInterval(drain, 40);
    return { ctx, band, player };
  }

  const api = {
    start, notes, resume,
    get: () => (band ? { ctx, band, player } : null),
    started: () => !!band,
    on(fn) { listeners.push(fn); },
    off(fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
    isPlaying: () => !!(player && player.state.playing),
    play() { if (!player) return; claimPlayback(); resume(); if (!player.state.playing) player.start(); keepAwake(true); },
    stop() { if (!player) return; if (player.state.playing) player.stop(); keepAwake(false); },
    toggle() { if (api.isPlaying()) api.stop(); else api.play(); return api.isPlaying(); },

    setFader(l, v) { faders[l] = Math.max(0, Math.min(1.5, +v || 0)); applyFader(l); },
    fader: userFader,
    setMute(name, layers) { if (layers && layers.length) mutes[name] = layers.slice(); else delete mutes[name]; if (band) for (const l of LAYERS()) applyFader(l); },
    muteOf: (name) => (mutes[name] ? mutes[name].slice() : null),
    audible: (l) => userFader(l) > 0 && !muted(l),
    setVolume(v) { st.volume = Math.max(0, Math.min(1, +v || 0)); applyVolume(); },
    setCeiling(c) { st.ceiling = Math.max(0, Math.min(1, +c || 0)); applyVolume(); },
    volumeNow: () => Math.min(st.volume, st.ceiling),
    ceiling: () => st.ceiling,
    capGain: () => (cap ? cap.gain.value : null),
    peak() { if (!meter) return 0; meter.getFloatTimeDomainData(meterBuf); let p = 0; for (let i = 0; i < meterBuf.length; i++) { const a = Math.abs(meterBuf[i]); if (a > p) p = a; } return p; },

    setForce(l, mode) { if (mode === 'on' || mode === 'off') forces[l] = mode; else delete forces[l]; if (player) player.setForce(l, forces[l] || null); },
    force: (l) => forces[l] || null,

    setPianoVolume(v) { st.piano = Math.max(0, Math.min(2.5, +v || 0)); if (band) band.setPianoVolume(st.piano); },
    pianoVolume: () => st.piano,

    noteOn(midi, vel) {
      if (!band) return;
      const v = Math.max(0.05, Math.min(1, vel === undefined ? 0.8 : vel));
      held.set(midi, (held.get(midi) || 0) + 1);
      band.pianoOn(midi, v);                                       // a second finger on the same note strikes it again
      notes.push({ midi, vel: v }); if (notes.length > 400) notes.shift();
    },
    noteOff(midi) {
      if (!band || !held.has(midi)) return;
      const n = held.get(midi) - 1;
      if (n > 0) { held.set(midi, n); return; }                    // another finger or chord still holds this note
      held.delete(midi); band.pianoOff(midi);
    },
    allNotesOff() { if (band) for (const m of held.keys()) band.pianoOff(m); held.clear(); },
    heldNotes: () => Array.from(held.keys()),
  };
  global.PhoneAudio = api;
})(window);
