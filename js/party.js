// party.js — the play-along page (party.html): microphone → js/ear-core.js → big pads or a piano to play along on,
// with the laser show behind.
//
// The clocks, which are the whole trick:
//   ear time  = seconds of sound the listener has been given (its beats are stamped in it).
//   ctx time  = the AudioContext's clock. The worklet sends each block with ctx.currentTime, so ear time = ctx time - offset.
//   lead      = how far ahead of the captured sound the lights run. Microphone: sound reaches the code ~20-60 ms after it
//               happened in the room, and the screen shows a frame ~10-30 ms after it is drawn, so the lights must run
//               ahead (default 40 ms). Song file: the speakers play it ~outputLatency after the code sees it, so they
//               run behind. "Tap 4 times on the kick" measures it for this phone and this room.
// Every animation frame works out where the beat is from the listener's last beat and beat length; the listener
// itself only runs when sound arrives. Nothing here plays the band: this page never touches the sound engine.
// Its only sound is your own playing. While your notes ring, the listener is told not to learn key or chords from them.
// Until it has found the loop the pads are only hand drums, which pause nothing: tapping along as invited must not
// stop it listening.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const mod = (n, m) => ((n % m) + m) % m;
  const WARM = [18, 35, 350, 300, 45, 8, 330], COOL = [205, 235, 265, 185, 290, 215, 250];   // the Show map's colours, by chord degree
  const LASER_GREEN = [0.12, 1.0, 0.22];
  const lerpHue = (a, b, t) => { const d = ((b - a + 540) % 360) - 180; return (a + d * t + 360) % 360; };
  const store = { get: (k, d) => { try { const v = localStorage.getItem('party.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem('party.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };

  const START_LAYOUT = PartyPads.layout([0, 2, 4, 7, 9]);   // pads before any key: they only play the hand drum
  const MAX_VOICES = 10, VOICE_LEVEL = 0.32, PIANO_VOLUME = 1.6;   // as the phone app's
  const TAIL_MS = 600;                                       // a note let go is still heard this long
  const HEARD_S = 8, SETTLE_S = 3, MOVE_S = 12;              // when the safe notes are settled, and when they may change
  const NO_LOOP_S = 30;                                      // heard this long with no loop: give notes anyway
  const LOST_BEATS = 8, GOT_MS = 2000;
  const QUIET_RMS = 0.0032, QUIET_S = 3, CLIP_AT = 0.98;

  let ctx = null, ear = null, tap = null, src = null, stream = null, wake = null, offset = null, mode = null;
  let st = null, busy = 0, busyT = performance.now(), attempt = 0;
  const S = { lead: { mic: store.get('leadMic', 0.04), file: null }, hue: 200, prevAngle: [null, null], look: { scale: 1, ft: 16 } };
  const opt = { phones: false, names: store.get('names', true), hints: store.get('hints', false), tune: store.get('tune', true), nums: store.get('nums', false), muted: false };

  // What the screen is doing. Reset for every new listener.
  const fresh = () => ({ screen: 'finding', settled: false, ready: false, key: null, sig: '', cand: { sig: '', since: 0 }, table: null, chord: [], lostAt: null, backBar: null, gotAt: -1e9 });
  let G = fresh();
  let view = store.get('view', 'pads') === 'piano' ? 'piano' : 'pads', octave = 0;   // it opens on the one you played last
  const OCTAVES = [-1, 2];                                   // lower than this a phone speaker plays nothing you can hear
  // What the microphone is doing, judged from the samples.
  const mic = { level: 0, quiet: 0, clipHold: 0, clipped: 0, counted: 0, ended: false, muted: false };
  const resetMic = () => Object.assign(mic, { level: 0, quiet: 0, clipHold: 0, clipped: 0, counted: 0, ended: false, muted: false });

  // ---------- your notes: the same piano as every other screen, and a hand drum ----------
  // One piano everywhere (asked for 2026-12-31): it comes from js/instruments.js, with its warmth and room, shaped as saved in
  // the Mixer (js/my-sounds.js). No song is ever played on this band.
  // Piano and drum meet in one compressor, so ten notes at once cannot clip.
  let band = null, bus = null, meter = null, noiseBuf = null, quietAt = -1e9, paused = false;
  const voices = new Set();
  function audio() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.002; comp.release.value = 0.2;
      bus = ctx.createGain(); bus.gain.value = VOICE_LEVEL; bus.connect(comp);
      meter = ctx.createAnalyser(); meter.fftSize = 2048; comp.connect(meter); meter.connect(ctx.destination);
      band = Band.createBand(ctx); band.output.disconnect(ctx.destination);
      const still = ctx.createBiquadFilter(); still.type = 'highpass'; still.frequency.value = 20;   // the band at rest sits a hair off zero (measured, -0.0033)
      band.output.connect(still).connect(comp);   // through the same levelling as the drum: a note alone stays loud enough for a party
      band.setPianoVolume(PIANO_VOLUME); MySounds.wear(band);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      ctx.addEventListener('statechange', () => words());
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    return ctx;
  }
  // Keeps count of a voice until its sound has ended, then unplugs every part of it. midi is null for a drum.
  function track(midi, sources, nodes, outs, release) {
    const gone = () => { if (voices.delete(v) && midi !== null) quietAt = performance.now(); };
    const v = { midi, release, kill() {
      const t = ctx.currentTime;
      for (const o of outs) { o.gain.cancelScheduledValues(t); o.gain.setTargetAtTime(0, t, 0.005); }
      for (const o of sources) { try { o.stop(t + 0.03); } catch (e) { /* already stopped */ } }
      gone();
    } };
    let running = sources.length;
    for (const o of sources) o.onended = () => { if (--running) return; for (const n of nodes) n.disconnect(); gone(); };
    if (voices.size >= MAX_VOICES) voices.values().next().value.kill();    // the oldest makes room
    voices.add(v); syncPause();
    return v;
  }
  // One note of the shared piano. Its voices live in the band; here it is only counted, until its sound has ended.
  function epVoice(midi, vel) {
    audio();
    if (voices.size >= MAX_VOICES) voices.values().next().value.kill();    // the oldest makes room
    let held = true;
    const gone = () => { if (voices.delete(v)) quietAt = performance.now(); };
    const v = { midi, release() { if (!held) return; held = false; if (![...voices].some((o) => o !== v && o.midi === midi && o.held())) band.pianoOff(midi); setTimeout(gone, TAIL_MS); },
      held: () => held, kill() { v.release(); gone(); } };
    band.pianoOn(midi, vel); voices.add(v); syncPause();
    return v;
  }
  // No pitch is safe before the loop is known: a slap of noise, lower for the low pads, over a thump too short to have
  // a note of its own.
  function drum(rank) {
    const c = audio(), t = c.currentTime, n = c.createBufferSource(), band = c.createBiquadFilter(), g = c.createGain();
    const low = c.createOscillator(), lg = c.createGain();
    n.buffer = noiseBuf; band.type = 'bandpass'; band.frequency.value = 170 * Math.pow(2, rank / 3); band.Q.value = 1.1;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(2.6, t + 0.003); g.gain.exponentialRampToValueAtTime(0.03, t + 0.3);
    low.frequency.setValueAtTime(130, t); low.frequency.exponentialRampToValueAtTime(45, t + 0.05);
    lg.gain.setValueAtTime(0.0001, t); lg.gain.exponentialRampToValueAtTime(0.7, t + 0.003); lg.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    n.connect(band).connect(g).connect(bus); low.connect(lg).connect(bus);
    n.start(t); n.stop(t + 0.3); low.start(t); low.stop(t + 0.07);
    return track(null, [n, low], [n, band, g, low, lg], [g, lg], () => {});
  }
  // The microphone hears your notes too. While they ring, and half a second after, the listener must not learn from
  // them. Not for drums, not with headphones, and not with a song file: then they are not in the sound it is given.
  function syncPause() {
    paused = !!ear && mode === 'mic' && !opt.phones && ([...voices].some((v) => v.midi !== null) || performance.now() - quietAt < 500);
    if (ear) ear.setPaused(paused);
  }

  // ---------- pads and piano ----------
  const padVoices = new Map();                 // finger -> voice
  const keyVoices = new Map(), sustained = new Set(), keysDown = new Set();
  let sustain = false, lastKeyTouch = -1e9;
  const playing = () => document.body.dataset.screen !== 'start' && !opt.muted;
  function rankOf(midi) { const s = pads.state(); return s.left.concat(s.right).sort((a, b) => a - b).indexOf(midi); }
  // A pressed key or pad lights in its note's own neon, and the phone taps back. Neighbouring notes get far-apart colours
  // (steps of a fifth), and no red: red is the colour that flashes worst for photosensitive people.
  const neon = (midi) => 'hsl(' + (45 + mod(midi * 7, 12) * 25) + ' 100% 60%)';
  const BUZZ_MS = 20;
  let last = null;                                           // the note you played last
  function pressed(box, midi, finger) {
    last = { midi, at: performance.now() }; follow(midi);
    const el = $(box).querySelector('[data-midi="' + midi + '"]');
    if (el) el.style.setProperty('--neon', neon(midi));
    if (finger && navigator.vibrate) navigator.vibrate(BUZZ_MS);        // Android; iPhones have no such thing
  }
  const pads = PartyPads.create($('pads'), {
    onPress(midi, id) { pressed('pads', midi, typeof id === 'number'); if (playing()) padVoices.set(id, G.ready ? epVoice(midi, 0.8) : drum(rankOf(midi))); },
    onRelease(midi, id) { const v = padVoices.get(id); if (v) { padVoices.delete(id); v.release(); } },
  });
  pads.setLayout(START_LAYOUT); pads.setOpen(opt.hints);
  const synth = {
    pianoOn(m, v) { if (!playing()) return; synth.release(m); keyVoices.set(m, epVoice(m, v)); },
    pianoOff(m) { if (sustain) sustained.add(m); else synth.release(m); },
    release(m) { const v = keyVoices.get(m); sustained.delete(m); if (v) { keyVoices.delete(m); v.release(); } },
    setSustain(on) { sustain = on; if (!on) for (const m of [...sustained]) synth.release(m); },
  };
  const sideways = window.matchMedia('(orientation: landscape)');
  const range = () => (sideways.matches ? [48, 72] : [60, 72]).map((m) => m + 12 * octave);
  // "Keep piano in tune": the notes every key may play now, the five safe ones and the chord's own once the loop is known.
  // The key is used as soon as there is a first guess at it, before the pads trust it: any guess beats a wrong note.
  const keyNow = () => (G.settled ? G.key : st && st.key);
  const fitNow = () => { const k = opt.tune && keyNow(); return k ? [...new Set(PartyPads.safeNotes(k).concat(G.chord))] : []; };
  const piano = Piano.createPiano($('keys'), { low: range()[0], high: range()[1], minBlack: 44, getBand: () => synth,
    place: (midi, taken) => PartyPads.nearest(midi, fitNow(), G.chord, taken, ...range()),
    onNote(midi, vel, source) { pressed('keys', midi, source.startsWith('ptr:')); keysDown.add(source); lastKeyTouch = performance.now(); },
    onNoteOff(midi, source) { keysDown.delete(source); lastKeyTouch = performance.now(); } });
  function releaseAll() {
    pads.releaseAll(); if (piano.releaseAll) piano.releaseAll(); synth.setSustain(false);
    for (const v of voices) v.release();
  }
  sideways.addEventListener('change', () => { releaseAll(); piano.setRange(...range()); });
  window.addEventListener('blur', releaseAll);
  const midiSays = (r) => { if (r.message) $('midi').textContent = r.names && r.names.length ? r.message : r.ok ? 'MIDI on: plug a keyboard in' : 'No MIDI in this browser'; };
  piano.connectMIDI(true).then(midiSays);

  // ---------- listening ----------
  // The worklet only copies samples out (512 at a time, ~11 ms); the listener runs here, on the main thread.
  const WORKLET = `class EarTap extends AudioWorkletProcessor {
    constructor() { super(); this.buf = new Float32Array(512); this.n = 0; }
    process(inputs) {
      const ch = inputs[0] && inputs[0][0]; if (!ch) return true;
      for (let i = 0; i < ch.length; i++) { this.buf[this.n++] = ch[i]; if (this.n === 512) { this.port.postMessage({ t: currentTime + ch.length / sampleRate, x: this.buf }); this.buf = new Float32Array(512); this.n = 0; } }
      return true;
    } }
  registerProcessor('ear-tap', EarTap);`;
  async function begin(kind, connect) {
    const c = audio();
    if (!tap) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await c.audioWorklet.addModule(url);
      tap = new AudioWorkletNode(c, 'ear-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      const silent = c.createGain(); silent.gain.value = 0; tap.connect(silent); silent.connect(c.destination);   // keeps the worklet pulled
      tap.port.onmessage = (e) => {
        if (!ear) return;
        const t0 = performance.now();
        hear(e.data.x, c.sampleRate);
        syncPause();
        ear.push(e.data.x);
        const sec = ear.state().seconds;
        // ear time = ctx time - offset; smoothed, since messages arrive a little unevenly
        const o = e.data.t - sec; offset = offset === null ? o : offset + 0.05 * (o - offset);
        busy += performance.now() - t0;
      };
    }
    stopSource();
    mode = kind; newEar();
    if (kind === 'file') S.lead.file = -((c.outputLatency || 0) + (c.baseLatency || 0));
    connect(c, tap);
    $('start').hidden = true; $('main').inert = false;
    showView();
    keepAwake(true);
  }
  function newEar() {
    releaseAll();
    ear = EarCore.createEar({ sampleRate: ctx.sampleRate }); offset = null; st = null; paused = false;
    G = fresh(); resetMic(); document.body.dataset.screen = 'finding';
    pads.setGold(null); pads.setOpen(opt.hints); lightKeys([]);
  }
  // Level, silence and clipping, from the samples themselves (time is counted in them too).
  function hear(x, rate) {
    let sum = 0, clip = 0;
    for (let i = 0; i < x.length; i++) { sum += x[i] * x[i]; if (Math.abs(x[i]) >= CLIP_AT) clip++; }
    const rms = Math.sqrt(sum / x.length), dt = x.length / rate;
    const now = Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-9) + 60) / 50));      // -60 dB .. -10 dB
    mic.level += (now - mic.level) * (now > mic.level ? 0.5 : 0.08);
    mic.quiet = rms < QUIET_RMS ? mic.quiet + dt : 0;
    mic.clipped += clip; mic.counted += x.length; mic.clipHold = Math.max(0, mic.clipHold - dt);
    if (mic.counted >= rate / 2) { if (mic.clipped > mic.counted * 0.002) mic.clipHold = 2; mic.clipped = 0; mic.counted = 0; }
  }
  function stopSource() {
    if (src) { try { src.disconnect(); if (src.stop) src.stop(); } catch (e) { /* already stopped */ } src = null; }
    if (stream) { for (const t of stream.getTracks()) { t.onended = t.onmute = t.onunmute = null; t.stop(); } stream = null; }
  }
  // A problem before playing is said on the Start screen; during playing, in the words strip.
  function problem(text) {
    if (document.body.dataset.screen === 'start') $('startMsg').textContent = text;
    else { mic.ended = true; words(); }
  }
  async function listenMic() {
    const mine = ++attempt;
    $('startMsg').textContent = '';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { problem('This browser cannot use the microphone here. Open the page from the https site, in Chrome or Safari.'); return; }
    audio();                                                  // phones only start sound inside the tap itself
    let s;
    try {
      // The phone's voice-call filters (echo cancelling, noise cutting, automatic volume) wreck music: all off.
      s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (err) {
      if (mine === attempt) problem(err.name === 'NotAllowedError' ? 'I need the microphone. Allow it, then tap Start again.' : 'No microphone (' + err.name + ').');
      return;
    }
    if (mine !== attempt) { for (const t of s.getTracks()) t.stop(); return; }   // tapped twice, or stopped meanwhile
    await begin('mic', (c, node) => {
      stream = s; src = c.createMediaStreamSource(s); src.connect(node);       // begin() stops the old source first
      const t = s.getAudioTracks()[0];
      t.onended = () => { mic.ended = true; words(); };
      t.onmute = () => { mic.muted = true; words(); };
      t.onunmute = () => { mic.muted = false; words(); };
    });
  }
  async function listenFile(file) {
    const mine = ++attempt, c = audio(), buf = await c.decodeAudioData(await file.arrayBuffer());
    if (mine !== attempt) return;
    await begin('file', (cc, node) => { src = cc.createBufferSource(); src.buffer = buf; src.connect(node); src.connect(cc.destination); src.start(); });
  }
  function stopAll() {
    attempt++; releaseAll(); stopSource(); ear = null; st = null; mode = null; G = fresh(); resetMic(); keepAwake(false);
    document.body.dataset.screen = 'start'; pads.setLayout(START_LAYOUT); pads.setGold(null); pads.setOpen(opt.hints); lightKeys([]);
    $('start').hidden = false; $('sheet').hidden = true; $('main').inert = true; $('startMsg').textContent = '';
  }
  async function keepAwake(on) {
    try {
      if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      if (!on && wake) { const w = wake; wake = null; await w.release(); }
    } catch (e) { wake = null; /* refused (low battery, not https): it still listens while the screen is on */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') releaseAll();
    else if (ear) { ctx.resume().catch(() => {}); keepAwake(true); }
  });
  // a phone call or a locked screen pauses sound: the next tap anywhere brings it back
  for (const type of ['pointerdown', 'click']) document.addEventListener(type, () => { if (ear && ctx.state !== 'running') audio(); }, true);

  // ---------- where the beat is right now ----------
  const lead = () => (mode === 'file' ? S.lead.file : S.lead.mic) || 0;
  function earNow(raw) { return ctx && offset !== null ? ctx.currentTime - offset + (raw ? 0 : lead()) : 0; }
  function position() {
    if (!st || !st.beatPeriod || st.lastBeat < 0 || st.beatCount < 1) return null;
    const P = st.beatPeriod, beatF = (st.beatCount - 1) + (earNow() - st.lastBeat) / P;
    const beat = Math.floor(beatF), inBar = mod(beat - st.downbeat, 4);
    return { beatF, beat, frac: beatF - beat, inBar, bars: (beatF - st.downbeat) / 4, P, locked: st.beatCount >= 8 };
  }
  // The chord playing now and the next one. A bar's chord is only settled after the bar ends, so while bar k plays the
  // listener has settled bars up to k-1 at best; with a known loop, the loop says what bar k and bar k+1 are.
  function chords(pos) {
    if (!st || !st.chord) return { now: null, next: null };
    const liveBarBeat = pos.beat - pos.inBar, k = Math.round((liveBarBeat - st.lastBarBeat) / 4);   // bars since the last settled one
    if (st.period && st.loop.length && k >= 1) {
      const p = st.loop.length, at = (j) => st.loop[mod(j, p)];
      return { now: at(k - 1), next: at(k), sure: true };
    }
    return { now: st.chord.name, next: null, sure: false };
  }
  const PCS = (name) => { if (!name) return []; const m = /^([A-G][b#]?)(m?)$/.exec(name); return m ? EarCore.triad(EarCore.NAMES.indexOf(m[1]), !!m[2]) : []; };

  // ---------- the screen, every frame ----------
  const stage = window.ShowStageGL ? ShowStageGL.create($('gl')) : null;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)'), limit = ShowLimit.create(() => calm.matches);   // never more than 3 flashes a second (design/show-limit.js)
  const shown = {};
  let lastT = performance.now(), slowUntil = 0, frameN = 0;
  const set = (id, text) => { if (shown[id] !== text) { shown[id] = text; $(id).textContent = text; } };

  // The loop as a table numbered by the song's own bar count, so the strip holds still while it goes round.
  function loopNow(pos) {
    if (!pos || !st.period || !st.loop.length || !st.loop.every(Boolean)) return null;
    const p = st.loop.length, live = pos.beat - pos.inBar, k = Math.round((live - st.lastBarBeat) / 4);
    const bar = Math.round((live - st.downbeat) / 4), table = [];
    for (let j = 0; j < p; j++) table[mod(bar - k + 1 + j, p)] = st.loop[j];
    return table;
  }

  // Which notes the pads and keys hold. They must not move under a thumb.
  function settleKey() {
    if (!st.key) return;
    const safe = PartyPads.safeNotes(st.key), sig = safe.slice().sort((a, b) => a - b).join();
    if (sig !== G.cand.sig) G.cand = { sig, since: st.seconds };
    if (G.settled && sig === G.sig) { G.key = st.key; return; }
    const long = G.settled ? MOVE_S : SETTLE_S;
    if (st.seconds < HEARD_S || st.seconds - G.cand.since < long || pads.heldCount() || keysDown.size) return;
    G.settled = true; G.sig = sig; G.key = st.key; pads.setLayout(PartyPads.layout(safe, octave));
  }

  function step(now, pos) {
    settleKey();
    const table = loopNow(pos), bar = pos ? Math.round((pos.beat - pos.inBar - st.downbeat) / 4) : 0;
    if (G.screen === 'finding') {
      // The pads turn from drums to notes once, with the loop. A song that shows none gets notes after a while.
      if (G.settled && table) { G.ready = true; G.screen = 'play'; G.table = table; G.gotAt = now; }
      else if (G.settled && st.seconds >= NO_LOOP_S) { G.ready = true; G.screen = 'unsure'; G.backBar = null; }
    } else if (G.screen === 'play') {
      if (table) { G.table = table; G.lostAt = null; }
      else if (pos) {                                        // keep the old loop for two bars before giving up
        if (G.lostAt === null) G.lostAt = pos.beatF;
        if (pos.beatF - G.lostAt >= LOST_BEATS) { G.screen = 'unsure'; G.backBar = null; }
      }
    } else if (!table) G.backBar = null;
    else if (G.backBar === null) G.backBar = bar;
    else if (bar > G.backBar) { G.screen = 'play'; G.table = table; G.lostAt = null; }     // only on a bar line
    document.body.dataset.screen = G.screen;
  }

  // The one line of words, or the chord strip. Trouble comes first.
  function words() {
    const now = performance.now(), screen = document.body.dataset.screen;
    if (screen === 'start') return;
    let text = '';
    if (ctx.state !== 'running') text = 'Tap to carry on';
    else if (mic.ended || mic.muted) text = 'Microphone stopped.\nTap Listen again.';
    else if (mode === 'mic' && mic.clipHold > 0 && screen !== 'play') text = 'Too loud.\nMove back a little.';
    else if (mode === 'mic' && mic.quiet >= QUIET_S) text = 'I can\'t hear music.\nMove closer.';
    else if (st && st.deafBars >= 8) text = 'Rest a moment\nso I can listen.';
    else if (screen === 'finding') text = view === 'pads' ? 'Tap any pad.\nThey all sound good.' : 'Finding the key.\nLeave me gaps.';
    else if (screen === 'unsure') text = view === 'pads' ? 'No chord loop yet.\nEvery pad still fits.' : opt.tune ? 'No chord loop yet.\nEvery key still fits.' : 'No chord loop yet.\nPlay by ear.';
    else if (now - G.gotAt < GOT_MS) text = opt.hints ? 'Got it.\nFollow the gold.' : 'Got it.\nPlay along.';
    $('msg').hidden = !text; $('chords').hidden = !!text; $('ringBox').hidden = screen !== 'finding';
    set('words', text);
  }

  // Equal neighbours share a tile (round the join too). At most four: from the one playing, when there are more.
  function strip(table, at) {
    const p = table.length, starts = [];
    for (let i = 0; i < p; i++) if (table[i] !== table[mod(i - 1, p)]) starts.push(i);
    if (!starts.length) starts.push(0);
    let here = starts.length - 1;                             // before the first start: the tile that wraps round
    for (let i = 0; i < starts.length; i++) if (starts[i] <= at) here = i;
    let tiles = starts.map((s, i) => ({ name: table[s], now: i === here, next: starts.length > 1 && i === mod(here + 1, starts.length) }));
    if (tiles.length > 4) tiles = [0, 1, 2, 3].map((n) => tiles[mod(here + n, tiles.length)]);
    const html = tiles.map((t) => '<div class="tile' + (t.now ? ' now' : t.next ? ' next' : '') + '">' + (opt.names ? t.name : '') + '</div>').join('');
    if (shown.strip !== html) { shown.strip = html; $('chords').innerHTML = html; }
  }

  // Keys, with the hints on: the key's notes, the five safe ones brighter, gold on the chord now. Off: all plain.
  function lightKeys(chord) {
    const on = G.settled && opt.hints, scale = on ? G.key.scale : [], safe = on ? PartyPads.safeNotes(G.key) : [];
    const sig = [scale, safe, chord, range()].join('|');
    if (shown.harm === sig) return;
    shown.harm = sig;
    $('keys').classList.toggle('known', on);
    piano.setHarmony(scale, on ? chord : []);
    for (const k of $('keys').querySelectorAll('[data-midi]')) k.classList.toggle('safe', safe.includes(+k.dataset.midi % 12));
  }

  function guide(pos) {
    const open = G.screen !== 'play';
    let gold = null, chord = [];
    if (!open && pos && G.table) {
      const p = G.table.length, at = mod(Math.round((pos.beat - pos.inBar - st.downbeat) / 4), p), sig = [G.table, G.sig, octave].join('|');
      if (shown.path !== sig) { shown.path = sig; shown.pairs = PartyPads.choosePath(G.table.map(PCS), PartyPads.layout(PartyPads.safeNotes(G.key), octave)); }
      gold = shown.pairs[at]; chord = PCS(G.table[at]);
      strip(G.table, at);
    }
    G.chord = chord;
    pads.setOpen(open && opt.hints); pads.setGold(opt.hints ? gold : null);
    lightKeys(chord);
  }

  // ---------- leading you on: numbers, patterns to play, and a note to finish on ----------
  // A number is the note's step in the song's key: 1 is home, and the same number is the same note, higher or lower. It counts
  // from the major key that shares these notes, so hearing A minor one moment and C major the next changes no number. Pads hold
  // only 1 2 3 5 6, and so do the keys while they keep in tune; every pattern is made of those, so it fits any layout.
  const STEPS = [0, 2, 4, 5, 7, 9, 11], LAND_MS = 4000;
  const PATTERNS = ['123', '321', '1235', '5321', '12321', '1356', '6531', '35653', '556531', '123561'];
  let patternAt = 0, patternDone = 0;
  const notesKnown = () => (view === 'pads' ? G.ready : G.settled);
  function numberOf(midi) {
    const safe = PartyPads.safeNotes(G.key), pc = mod(midi, 12);
    if (view === 'piano' && opt.tune && !safe.includes(pc)) return 0;
    return STEPS.indexOf(mod(pc - safe[0], 12)) + 1;
  }
  // The next number was played: move along. Any other note is fine too, it just does not count.
  function follow(midi) {
    if (!opt.nums || !notesKnown()) return;
    const p = PATTERNS[patternAt];
    if (patternDone >= p.length) { patternAt = (patternAt + 1) % PATTERNS.length; patternDone = 0; }
    if (numberOf(midi) === +PATTERNS[patternAt][patternDone]) patternDone++;
  }
  // The closest note to finish on: one of the chord's now, or of the key's home chord while no loop is known.
  function landing() {
    if (!opt.hints || !notesKnown() || !last || performance.now() - last.at > LAND_MS) return null;
    const home = G.chord.length ? G.chord : EarCore.triad(G.key.pc, G.key.mode !== 'major'), box = $(view === 'pads' ? 'pads' : 'keys');
    const at = [...box.querySelectorAll('[data-midi]')].map((e) => +e.dataset.midi).filter((m) => m !== last.midi && home.includes(mod(m, 12)));
    return at.length ? at.reduce((a, b) => (Math.abs(b - last.midi) < Math.abs(a - last.midi) ? b : a)) : null;
  }
  function showWay() {
    const known = notesKnown(), land = landing(), on = opt.nums && known;
    for (const e of $(view === 'pads' ? 'pads' : 'keys').querySelectorAll('[data-midi]')) {
      const n = on ? numberOf(+e.dataset.midi) : 0;
      if (n) { if (e.dataset.num !== String(n)) e.dataset.num = n; } else if (e.dataset.num) delete e.dataset.num;
      e.classList.toggle('land', land === +e.dataset.midi);
    }
    $('band').hidden = on; $('pattern').hidden = !on;
    const p = PATTERNS[patternAt], html = 'Play ' + [...p].map((n, i) => '<b class="' + (i < patternDone ? 'done' : i === patternDone ? 'next' : '') + '">' + n + '</b>').join('') + (patternDone >= p.length ? ' Nice!' : '');
    if (shown.pattern !== html) { shown.pattern = html; $('pattern').innerHTML = html; }
  }

  // The question mark: a picture of the screen you are on. It moves unless the phone asks for less motion.
  function drawGuide() {
    const box = (cls, x, y, w, h) => '<i class="' + cls + '" style="left:' + x + '%;top:' + y + '%;width:' + w + '%;height:' + h + '%"></i>';
    const keys = ['gold', 'light', 'gold', 'dim', 'gold land', 'light', 'dim', 'gold'];
    const item = (cls, words) => '<li><i class="' + cls + '"></i>' + words + '</li>';
    const piano = view === 'piano';
    $('picture').className = piano ? 'keys' : 'pads';
    $('picture').innerHTML = (piano ? keys.map((c, i) => box(c, i * 12.5 + 0.4, 0, 11.7, 100)).join('') + [1, 2, 4, 5, 6].map((i) => box('black', i * 12.5 - 3.6, 0, 7.2, 56)).join('')
      : ['p', 'p gold land', 'p gold', 'p'].map((c, i) => box(c, i % 2 * 51, i < 2 ? 0 : 52, 49, 48)).join('')) + '<i class="dot"></i>';
    $('legend').innerHTML = piano ? item('gold', 'Gold: start and stay here') + item('light', 'Light: walk through') + item('dim', opt.tune ? 'Dark: slides to a good note' : 'Dark: skip these') + item('ring', 'Ring: finish here')
      : item('gold', 'Gold: press these together') + item('dim', 'The rest: these fit too') + item('ring', 'Ring: finish here');
  }

  // ---------- what it hears, in words: the corner chord, the band line, and "Behind the scenes" ----------
  // Only what one microphone can really tell (2026-12-29, the app's own songs with one part taken out at a time): the
  // chord, the bass note, and whether the kick is in or out. Hats could not be told from room noise, nor a clap from a
  // guitar, so nothing here names them.
  const NAME = (pc) => EarCore.NAMES[pc];
  // Your own sound: the pads are a hand drum until the notes are ready, the keys are always the electric piano.
  const yours = () => (view === 'pads' && !G.ready ? 'Hand drum' : 'Electric piano');
  function heard(pos) {
    const deaf = !st || ctx.state !== 'running' || mic.ended || mic.muted || mic.quiet >= QUIET_S;   // old news is not shown as now
    const h = { chord: null, next: null, sure: false, bass: null, kick: null, key: null, bpm: 0, loop: [] };
    if (deaf) return h;
    h.key = st.key; h.bpm = pos && pos.locked ? st.bpm : 0;
    if (pos && G.screen === 'play' && G.table) {              // the same table as the strip, so the two never disagree
      const p = G.table.length, at = mod(Math.round((pos.beat - pos.inBar - st.downbeat) / 4), p);
      h.chord = G.table[at]; h.sure = true; h.loop = G.table;
      for (let k = 1; k < p && !h.next; k++) if (G.table[mod(at + k, p)] !== h.chord) h.next = G.table[mod(at + k, p)];
    } else if (st.chord) h.chord = st.chord.name;             // no loop yet: the last bar that ended
    // the bass under this chord, the last time it came round (this bar's own is only known once it is over)
    const bar = h.chord && ear.bars.slice().reverse().find((b) => b.chord === h.chord && b.bass >= 0);
    if (bar) h.bass = NAME(bar.bass);
    if (st.section !== 'Intro') h.kick = st.section !== 'Breakdown';
    return h;
  }
  function tell(pos) {
    const h = heard(pos), kick = h.kick === null ? '…' : h.kick ? 'in' : 'out', name = opt.names && h.chord;
    set('nowChord', name || '');
    set('nowNext', !opt.names ? 'What I hear' : !h.chord ? 'No chord yet' : h.next ? 'then ' + h.next : '');
    $('now').classList.toggle('sure', h.sure);
    const label = (name ? 'Chord ' + h.chord + (h.next ? ', then ' + h.next : '') + '. ' : '') + 'Behind the scenes';
    if (shown.nowLabel !== label) { shown.nowLabel = label; $('now').setAttribute('aria-label', label); }
    set('bandKick', 'Kick ' + kick); $('bandKick').classList.toggle('in', !!h.kick);
    set('bandBass', 'Bass ' + (h.bass || '…')); $('bandBass').classList.toggle('in', !!h.bass);
    set('bandYou', 'You: ' + (yours() === 'Hand drum' ? 'hand drum' : 'e-piano' + (octave ? (octave > 0 ? ' +' : ' ') + octave : '')));
    if ($('behind').hidden) return;
    const notes = (pcs) => pcs.map(NAME).join(' '), wait = 'Listening…';
    const facts = [
      ['Chord', h.chord ? h.chord + ' = ' + notes(PCS(h.chord)) : wait, h.sure ? 'Playing now.' : 'The last bar I heard. The best match out of 24 chords.'],
      ['Next', h.next || (h.sure ? 'The same again' : wait), h.sure ? 'The loop goes round: ' + h.loop.join(' ') : 'I can say once the chords repeat.'],
      ['Key', h.key ? h.key.name : wait, 'From the notes of about the last 30 seconds.'],
      ['Pads', G.ready ? notes(PartyPads.safeNotes(G.key)) : 'Drums for now', G.ready ? 'The 5 notes of the key least likely to clash.' : 'They turn into notes once I know the key.'],
      ['Beat', h.bpm ? Math.round(h.bpm) + ' a minute' : wait, 'From how evenly the hits land.'],
      ['Kick', h.kick === null ? wait : h.kick ? 'In' : 'Out', 'The low thump now, against the last 16 bars.'],
      ['Bass', h.bass || wait, 'The lowest note under this chord.'],
      ['You', yours(), 'I can\'t name the song\'s other instruments. One microphone hears them mixed.'],
    ];
    const html = facts.map(([k, v, how]) => '<div><dt>' + k + '</dt><dd><b>' + v + '</b><span>' + how + '</span></dd></div>').join('');
    if (shown.facts !== html) { shown.facts = html; $('facts').innerHTML = html; }
  }

  function frame(nowMs) {
    const dt = Math.max(0, Math.min(0.1, (nowMs - lastT) / 1000)); lastT = nowMs;
    S.look.ft = S.look.ft * 0.92 + dt * 1000 * 0.08;
    S.look.scale = Math.max(0.35, Math.min(1, S.look.scale * (S.look.ft > 22 ? 0.97 : S.look.ft < 17 ? 1.01 : 1)));
    if (ear) st = ear.state();
    const pos = position();
    if (ear) {
      syncPause(); step(nowMs, pos); guide(pos); showWay(); words(); tell(pos);
      pads.beat(pos && pos.locked && !calm.matches ? pos.frac : 1);
      const beat = pos && pos.locked && !calm.matches ? Math.pow(1 - pos.frac, 2) : 0;
      $('ring').style.transform = 'scale(' + (0.7 + 0.8 * mic.level).toFixed(3) + ')';
      $('glow').style.opacity = (0.06 + 0.09 * beat).toFixed(3);
    }
    drawStage(dt, nowMs, pos, pos ? chords(pos) : { now: null });
    if (nowMs - busyT > 2000) { S.busy = busy / (nowMs - busyT); busy = 0; busyT = nowMs; }
    requestAnimationFrame(frame);
  }
  function drawStage(dt, nowMs, pos, ch) {
    const t = nowMs / 1000, key = st && st.key, lights = document.body.classList.contains('lights');
    const sec = st && pos ? st.section : 'Intro', locked = !!(pos && pos.locked);
    const root = ch.now ? PCS(ch.now)[0] : null, deg = key && root !== null ? Math.max(0, key.scale.indexOf(root)) : 0;
    const base = (sec === 'Drop' ? WARM : COOL)[deg % 7];
    S.hue = lerpHue(S.hue, base, 1 - Math.exp(-dt / 0.35));
    const level = { Drop: 1, Groove: 0.75, Breakdown: 0.2 + 0.6 * (st ? st.riser : 0), Intro: 0.35 }[sec] || 0.4;
    const lasers = locked ? level : 0;
    const kick = pos && locked ? Math.exp(-pos.frac * pos.P / 0.11) * (sec === 'Breakdown' ? 0.25 : 1) * (pos.inBar === 0 ? 1 : 0.7) : 0;
    // Behind the pads the show is only decoration: every other frame, and not at all while frames run long.
    if (!lights && S.look.ft > 24) slowUntil = nowMs + 5000;
    const rest = !lights && nowMs < slowUntil;
    $('show').style.visibility = rest ? 'hidden' : '';
    let gpu = S.last ? S.last.gpu : false;
    if (lights || (!rest && ++frameN % 2 === 0 && !$('start').offsetParent)) {
      const choreo = { bars: pos ? pos.bars : t / 2, section: sec, barsToDrop: null, dropBar: st ? st.dropBar : null, riser: st ? st.riser : 0, lasers, spread: 0.6, steady: calm.matches, power: limit.power() };
      const pose = ShowChoreo.laserPose(choreo), bp = ShowChoreo.boardPose(choreo);
      pose.heads.forEach((h, i) => { h.prev = S.prevAngle[i] === null ? h.angle : S.prevAngle[i]; S.prevAngle[i] = h.angle; });
      const glow = limit.kick(kick, nowMs), on = pose.blackout ? limit.dark() : limit.laser(pose.heads[0].on, dt, nowMs); pose.heads.forEach((h) => { h.on = on; });
      const u = { time: t, fog: 0.6, wall: (bp.bright * 0.6 + glow * 0.3) * (ear ? 1 : 0.3), rings: bp.rings * 0.5, beat: pos ? pos.frac : 0, wash: 0.25 + 0.4 * glow,
        hue: S.hue, hue2: (S.hue + 35) % 360, kick: glow, heads: pose.heads, laser: LASER_GREEN, scale: lights ? S.look.scale : Math.min(0.5, S.look.scale) };
      gpu = !!(stage && stage.render(u));
      const fl = $('flash'); fl.style.setProperty('--hue', Math.round(S.hue)); fl.style.opacity = gpu ? (glow * 0.18).toFixed(3) : (glow * 0.8).toFixed(3);
    }
    S.last = { kick, lasers, section: sec, gpu };
  }
  requestAnimationFrame(frame);

  // ---------- controls ----------
  // Start must never do nothing: whatever goes wrong while the listener starts is said on the screen.
  const tryMic = () => listenMic().catch((err) => {
    stopAll(); $('startMsg').textContent = 'I could not start listening (' + (err.message || err.name) + '). Tap Start again, or use a song file.';
  });
  $('go').addEventListener('click', tryMic);
  $('fileBtn').addEventListener('click', () => { audio(); $('file').click(); });
  $('file').addEventListener('change', (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (f) listenFile(f).catch((err) => { $('startMsg').textContent = 'Could not play that file (' + err.message + ').'; });
  });
  // A thumb that misses the bottom pads must not switch the screen in the middle of playing.
  const slip = () => pads.heldCount() > 0 || keysDown.size > 0 || performance.now() - Math.max(pads.lastTouch(), lastKeyTouch) < 400;
  function showView() {
    $('pads').hidden = view !== 'pads'; $('keys').hidden = view !== 'piano';
    $('view').textContent = view === 'pads' ? 'Piano' : 'Pads';
  }
  $('view').addEventListener('click', () => { if (slip()) return; releaseAll(); view = view === 'pads' ? 'piano' : 'pads'; store.set('view', view); showView(); });
  // An octave down or up, for the pads and the piano together
  function moveOctave(by) {
    if (slip()) return;
    octave = Math.max(OCTAVES[0], Math.min(OCTAVES[1], octave + by));
    $('lower').disabled = octave === OCTAVES[0]; $('higher').disabled = octave === OCTAVES[1];
    piano.setRange(...range()); pads.setLayout(PartyPads.layout(G.settled ? PartyPads.safeNotes(G.key) : [0, 2, 4, 7, 9], octave));
  }
  $('lower').addEventListener('click', () => moveOctave(-1));
  $('higher').addEventListener('click', () => moveOctave(1));
  $('again').addEventListener('click', () => {
    if (slip() || !ear) return;
    if (mode === 'mic' && stream && (mic.ended || mic.muted || stream.getAudioTracks()[0].readyState === 'ended')) {
      tryMic();                                              // the old microphone is dead: ask for it again
      return;
    }
    newEar();
  });
  $('mute').addEventListener('click', () => { releaseAll(); opt.muted = !opt.muted; $('mute').setAttribute('aria-pressed', opt.muted); });
  function toggle(id, on) { $(id).setAttribute('aria-pressed', on); $(id).querySelector('.state').textContent = on ? 'On' : 'Off'; }
  $('phones').addEventListener('click', () => { opt.phones = !opt.phones; toggle('phones', opt.phones); syncPause(); });
  $('names').addEventListener('click', () => { opt.names = !opt.names; store.set('names', opt.names); toggle('names', opt.names); });
  toggle('names', opt.names);
  $('hints').addEventListener('click', () => { if (slip()) return; opt.hints = !opt.hints; store.set('hints', opt.hints); $('hints').setAttribute('aria-pressed', opt.hints); });
  $('hints').setAttribute('aria-pressed', opt.hints);
  $('nums').addEventListener('click', () => { if (slip()) return; opt.nums = !opt.nums; store.set('nums', opt.nums); patternDone = 0; $('nums').setAttribute('aria-pressed', opt.nums); });
  $('nums').setAttribute('aria-pressed', opt.nums);
  const guideOpen = (open) => { $('guide').hidden = !open; $('main').inert = open; $(open ? 'guideGo' : 'help').focus(); };
  $('help').addEventListener('click', () => { if (slip()) return; releaseAll(); drawGuide(); guideOpen(true); });
  $('guideGo').addEventListener('click', () => { if (!opt.hints) { opt.hints = true; store.set('hints', true); $('hints').setAttribute('aria-pressed', true); } guideOpen(false); });
  $('tune').addEventListener('click', () => { opt.tune = !opt.tune; store.set('tune', opt.tune); toggle('tune', opt.tune); });
  toggle('tune', opt.tune);
  const sheet = (open) => { $('sheet').hidden = !open; $('main').inert = open; $(open ? 'close' : 'gear').focus(); };
  $('gear').addEventListener('click', () => { releaseAll(); showLead(); sheet(true); });
  $('close').addEventListener('click', () => sheet(false));
  $('stop').addEventListener('click', stopAll);
  const behind = (open) => { $('behind').hidden = !open; $('main').inert = open; $(open ? 'behindClose' : 'now').focus(); };
  $('now').addEventListener('click', () => { releaseAll(); behind(true); });
  $('behindClose').addEventListener('click', () => behind(false));
  $('midi').addEventListener('click', async () => midiSays(await piano.connectMIDI(false)));
  $('lightsOn').addEventListener('click', () => { sheet(false); $('main').inert = true; document.body.classList.add('lights'); $('lights').hidden = false; $('lights').focus(); });
  $('lights').addEventListener('click', () => { document.body.classList.remove('lights'); $('lights').hidden = true; $('main').inert = false; });
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  function setLead(v) { v = Math.max(-0.3, Math.min(0.3, v)); if (mode === 'file') S.lead.file = v; else { S.lead.mic = v; store.set('leadMic', v); } showLead(); }
  function showLead() { const ms = Math.round(lead() * 1000); $('nudgeVal').textContent = (ms > 0 ? ms + ' ms ahead' : ms < 0 ? -ms + ' ms behind' : '0 ms'); }
  $('nudgeDown').addEventListener('click', () => setLead(lead() + 0.01));   // "earlier" = the lights run further ahead
  $('nudgeUp').addEventListener('click', () => setLead(lead() - 0.01));
  // Tap sync: each tap on the kick says how far the beat grid sits from what you hear. Four taps, averaged, set the lead.
  let taps = [];
  $('tap').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!st || !st.beatPeriod) { $('tap').textContent = 'Listen first, then tap'; return; }
    const P = st.beatPeriod, d = mod(earNow(true) - st.lastBeat + P / 2, P) - P / 2;   // raw ear time relative to the nearest beat
    taps.push(d);
    if (taps.length < 4) { $('tap').textContent = 'Tap ' + (4 - taps.length) + ' more'; return; }
    const ang = taps.map((x) => 2 * Math.PI * x / P), mean = Math.atan2(ang.reduce((a, x) => a + Math.sin(x), 0), ang.reduce((a, x) => a + Math.cos(x), 0)) * P / (2 * Math.PI);
    setLead(-mean); taps = []; $('tap').textContent = 'Synced. Tap 4 times again to redo';
  });

  // For the checks (test/party-check.js): read-only views.
  const keyNotes = (cls) => [...document.querySelectorAll('#keys [data-midi]')].filter((k) => k.classList.contains(cls)).map((k) => +k.dataset.midi % 12);
  function out() {
    if (!meter) return 0;
    const x = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(x);
    return x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  }
  window.Party = { state: () => st, position, chords: () => { const p = position(); return p ? chords(p) : null; }, look: () => S.last, busy: () => S.busy, lead, mode: () => mode,
    lit: () => keyNotes('fits'), gold: () => keyNotes('chord'),
    screen: () => document.body.dataset.screen, pads: () => pads.state(), level: () => mic.level, voices: () => [...voices].map((v) => (v.midi === null ? 'drum' : v.midi)), out, paused: () => paused, notesReady: () => G.ready };
})();
