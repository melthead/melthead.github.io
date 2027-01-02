// phone-audio.js — one shared way for the phone pages (phone.html, kids.html) to start and steer the sound.
//
// Why it exists: a phone browser has rules a laptop does not. Sound may only start from a tap. An iPhone mutes
// web sound when its silent switch is on unless the page says it is "playback". The screen dims and stops the
// music unless the page asks it to stay awake. And a child must never be able to make it louder than a grown-up
// allowed. Every phone page gets those things from here instead of writing them again.
//
// It changes nothing in the engine (js/instruments.js, js/composer.js, js/mixer.js); it only calls it.
// It is the ONLY code on a phone page allowed to call: player.drainUI, band.setVolume, band.setFader,
// player.setForce, band.pianoOn, band.pianoOff, band.setPianoVolume, band.setTalkover, band.setLive, band.setLiveBass,
// band.setSustain, band.setPianoBend, band.setSound, band.setSongSound, band.setFeel. Pages go through the functions below, so two features
// (say "Freeze" and an instrument's volume) can never overwrite each other.
//
// ---- THE CONTRACT ----
//   start({ setup(band, player) })   Call from a tap (a click handler). Builds the engine once. Returns { ctx, band, player }.
//   get()                            The same three, or null before the first tap. Always check for null.
//   started()                        true once start() has run.
//   play() / stop() / toggle() / isPlaying()
//   keepPlaying({ onNext })          Call once, before start(): the music goes on when the phone locks or you open another app, and
//                                      the lock screen (and a car's buttons) get Play, Pause and Next. Only pages that ask get it: kid mode does not.
//   nowPlaying(title, artist)        what the lock screen shows
//   on(fn) / off(fn)                 fn(event) for every engine message, from ONE shared loop:
//                                      { type:'bar', key, mode, chordDeg, chord, section, bar, bpm, ... }  each bar
//                                        (also t = when the bar starts on the audio clock, and the look-ahead: nextChordDeg,
//                                        nextChordIn = bars until it arrives, thenChordDeg = the chord after that)
//                                      { type:'hit', layer, sounding }                                     an instrument played a note
//                                      { type:'song' }                                                     a new song took over
//                                      { type:'playback', playing }               the lock screen, the car or a phone call paused or resumed it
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
//   setTalkover(0..1)                how far the band dips while you play (remembered; 0.6, about 4 dB, unless set; 1 = no dip).
//                                      It swells back after you stop.
//   talkover()                       what was asked
//   noteOn(midi, vel) / noteOff(midi)   your own notes (electric piano). Counted per note, so two fingers or two
//                                      chords can share a note and letting one go does not cut the other.
//   setLive(kind) / live()           what your notes play: 'piano', 'sax', 'bass' or 'kick' (Band.LIVE). Works before start() too.
//   setLiveBass('log'|'sub')         which bass your 'bass' is: the log drum of an amapiano song, or the plain one
//   setSound(kind, tune)             shape one of those sounds: { bright, body, loud, start }, each -1..1, 0 = as made
//   setSongSound(kind, tune)         the same on the song's own sax, bass or kick; {} = as made
//   setFeel(0..1)                    vibrato, shimmer or growl on your notes
//   setSustain(on)                   the sustain pedal: notes let go keep ringing until it is lifted
//   bend(-1..1)                      the pitch strip: up to two piano keys down or up
//   drum(n, vel)                     one of the eight drum pads (Band.PADS), n = 0..7
//   allNotesOff(), heldNotes()       let every note go, and the pedal; the notes held right now
//   muteOf(name), capGain()          for the checks: a mute's layer list; the cap knob's real value
//   notes                            the last 400 notes you played, for the checks: { midi, vel }
(function (global) {
  'use strict';
  let ctx = null, band = null, player = null, wake = null, cap = null, meter = null, meterBuf = null;
  const listeners = [], faders = {}, mutes = {}, forces = {}, notes = [], held = new Map();
  const songSounds = {};                                        // setSongSound: the same
  const sounds = {};                                            // setSound: remembered until there is an engine
  const st = { feel: 0, volume: 0.8, ceiling: 1, piano: 1.6, talkover: 0.6, live: 'piano', bass: 'sub', pedal: false };   // talkover, 2026-12-11: the piano was lost under the drums in "You lead"
  const LAYERS = () => global.Band.LAYERS;

  const emit = (e) => { for (const fn of listeners) { try { fn(e); } catch (err) { console.error(err); } } };
  const muted = (l) => Object.keys(mutes).some((n) => mutes[n] && mutes[n].indexOf(l) >= 0);
  const userFader = (l) => (faders[l] === undefined ? 1 : faders[l]);
  function applyFader(l) { if (band) band.setFader(l, muted(l) ? 0 : userFader(l)); }
  function applyVolume() { if (cap && ctx.currentTime >= hushTo) cap.gain.setTargetAtTime(Math.min(st.volume, st.ceiling), ctx.currentTime, 0.03); }

  // iPhone: without this, the silent switch mutes the page and the music stops when the screen locks.
  function claimPlayback() { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not an iPhone */ } }
  async function keepAwake(on) {
    try {
      if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      if (!on && wake) { const w = wake; wake = null; await w.release(); }
    } catch (e) { wake = null; /* refused (low battery, old phone, not https): the music still plays */ }
  }
  // ---- playing on with the phone locked (keepPlaying) ----
  // Android silences a browser in the background unless it is playing "media", and Chrome counts only a real audio file of
  // more than 5 seconds as media. Sound made live in the page (all of ours) does not count, so it stopped when the
  // screen locked. So a 10-second file, far too quiet to hear, loops beside the band: with it the phone treats the page as a
  // music player. The band itself never goes through it. If the phone pauses that file (a call, another music app,
  // Bluetooth gone), the band pauses with it, and it comes back with it.
  const AHEAD_LOCKED = 1.2;                                        // seconds of notes booked ahead while the page is hidden: a hidden page may wake only once a second
  let keeper = null, keepOpts = null, shown = '';
  function quietFile() {
    const rate = 8000, n = rate * 10, b = new DataView(new ArrayBuffer(44 + n * 2)), text = (at, s) => { for (let i = 0; i < s.length; i++) b.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); text(36, 'data'); b.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, i % 2 ? 1 : -1, true);   // the smallest step there is (about -90 dB): not pure silence, which a phone may ignore
    return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
  }
  function startKeeper() {
    if (!keepOpts) return;
    if (!keeper) {
      keeper = new Audio(quietFile()); keeper.loop = true;
      // Compare the file with the band rather than trusting the event: a quick pause and play of our own must not count.
      keeper.addEventListener('pause', () => { if (keeper.paused && api.isPlaying()) { api.stop(); emit({ type: 'playback', playing: false }); } });
      keeper.addEventListener('play', () => { if (!keeper.paused && !api.isPlaying()) { api.play(); emit({ type: 'playback', playing: true }); } });
      const ms = navigator.mediaSession, act = (name, fn) => { try { ms.setActionHandler(name, fn); } catch (e) { /* this phone has no such button */ } };
      if (ms) {
        act('play', () => { api.play(); emit({ type: 'playback', playing: true }); });
        act('pause', () => { api.stop(); emit({ type: 'playback', playing: false }); });
        if (keepOpts.onNext) act('nexttrack', () => keepOpts.onNext());
      }
    }
    if (keeper.paused) keeper.play().then(() => { try { navigator.mediaSession.setPositionState({ duration: Infinity }); } catch (e) { /* only hides the 10-second progress bar */ } }).catch(() => { /* refused: the music still plays while the page is open */ });
    try { navigator.mediaSession.playbackState = 'playing'; } catch (e) { /* no lock-screen controls */ }
  }
  function stopKeeper() {
    if (keeper && !keeper.paused) keeper.pause();
    if (keeper) try { navigator.mediaSession.playbackState = 'paused'; } catch (e) { /* no lock-screen controls */ }
  }
  function lookAhead() { if (player && keepOpts) player.setAhead(document.visibilityState === 'hidden' ? AHEAD_LOCKED : 0.1); }
  // Paused while locked: up to a second of notes is already booked, and the last of them ring on after that. Close the volume over
  // all of it. It opens by itself once the ringing has died away, or sooner if you press Play or play a note (openUp).
  const RING = 4;                                                  // seconds the last booked notes may ring on
  let bookedTo = 0, hushTo = 0;                                    // times on the sound clock: the last booked note; when the volume opens by itself
  function openAt(t) { cap.gain.setTargetAtTime(Math.min(st.volume, st.ceiling), t, 0.005); hushTo = t; }
  function hushBooked() {
    const now = ctx.currentTime;
    if (player.state.next - now < 0.3) return;
    bookedTo = player.state.next;
    cap.gain.cancelScheduledValues(now); cap.gain.setTargetAtTime(0, now, 0.03); openAt(bookedTo + RING);
  }
  function openUp() {
    if (!ctx || hushTo <= ctx.currentTime || hushTo <= bookedTo) return;   // not closed, or already opening at the soonest moment
    cap.gain.cancelScheduledValues(ctx.currentTime + 0.001); openAt(Math.max(ctx.currentTime + 0.002, bookedTo - 0.02));
  }
  function resume() { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); }
  // Coming back to the page: a phone may have paused the sound and dropped the stay-awake request.
  document.addEventListener('visibilitychange', () => {
    lookAhead();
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
    band.setPianoVolume(st.piano); band.setTalkover(st.talkover); band.setLiveBass(st.bass); band.setLive(st.live);
    for (const k in sounds) band.setSound(k, sounds[k]);
    for (const k in songSounds) band.setSongSound(k, songSounds[k]);
    if (st.feel) band.setFeel(st.feel);
    ctx.addEventListener('statechange', () => emit({ type: 'audio', state: ctx.state }));
    for (const l of LAYERS()) { applyFader(l); if (forces[l]) player.setForce(l, forces[l]); }
    if (opts && opts.setup) opts.setup(band, player);
    lookAhead();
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
    play() { if (!player) return; claimPlayback(); resume(); if (!player.state.playing) { openUp(); player.start(); } startKeeper(); keepAwake(true); },
    stop() { if (!player) return; if (player.state.playing) { player.stop(); hushBooked(); } stopKeeper(); keepAwake(false); },
    keepPlaying(opts) { keepOpts = opts || {}; lookAhead(); },
    nowPlaying(title, artist) {
      if (!keepOpts || !navigator.mediaSession || !global.MediaMetadata || shown === title + '|' + artist) return;
      shown = title + '|' + artist;
      navigator.mediaSession.metadata = new MediaMetadata({ title, artist, album: 'Melthead', artwork: [192, 512].map((n) => ({ src: 'icon-' + n + '.png', sizes: n + 'x' + n, type: 'image/png' })) });
    },
    keeper: () => keeper,                                          // for the checks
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
    setTalkover(d) { st.talkover = Math.max(0, Math.min(1, +d || 0)); if (band) band.setTalkover(st.talkover); },
    talkover: () => st.talkover,

    noteOn(midi, vel) {
      if (!band) return;
      const v = Math.max(0.05, Math.min(1, vel === undefined ? 0.8 : vel));
      held.set(midi, (held.get(midi) || 0) + 1);
      openUp(); band.pianoOn(midi, v);                                       // a second finger on the same note strikes it again
      notes.push({ midi, vel: v }); if (notes.length > 400) notes.shift();
    },
    noteOff(midi) {
      if (!band || !held.has(midi)) return;
      const n = held.get(midi) - 1;
      if (n > 0) { held.set(midi, n); return; }                    // another finger or chord still holds this note
      held.delete(midi); band.pianoOff(midi);
    },
    allNotesOff() { if (band) for (const m of held.keys()) band.pianoOff(m); held.clear(); api.setSustain(false); },
    setLive(kind) { if (!global.Band.LIVE[kind] || kind === st.live) return; api.allNotesOff(); st.live = kind; if (band) band.setLive(kind); },
    live: () => st.live,
    setLiveBass(type) { st.bass = type === 'log' ? 'log' : 'sub'; if (band) band.setLiveBass(st.bass); },
    setSound(kind, tune) { sounds[kind] = Object.assign({}, tune); if (band) band.setSound(kind, sounds[kind]); },
    setSongSound(kind, tune) { songSounds[kind] = Object.assign({}, tune); if (band) band.setSongSound(kind, songSounds[kind]); },
    setFeel(x) { st.feel = Math.max(0, Math.min(1, +x || 0)); if (band) band.setFeel(st.feel); },
    setSustain(on) { on = !!on; if (on === st.pedal) return; st.pedal = on; if (band) band.setSustain(on); },
    bend(x) { if (band) band.setPianoBend(Math.max(-1, Math.min(1, +x || 0)) * 200); },
    drum(n, vel) { if (band) { openUp(); band.pad(n, vel); } },
    heldNotes: () => Array.from(held.keys()),
  };
  global.PhoneAudio = api;
})(window);
