// instruments.js — "the band": twelve sounds built from the browser's own sound generator.
//
// Nothing here is a recording. Every sound is made from three raw ingredients:
//   oscillator = a steady tone (sine is pure, sawtooth is buzzy, square is hollow)
//   noise      = hiss (used for shakers, claps, breath and bow scrape)
//   filter     = removes part of a sound (lowpass keeps the lows, highpass keeps the highs)
// plus an "envelope": how fast a note gets loud and how fast it dies away.
//
// The same code runs live (speakers) and offline (silent, for test/selftest.html).
(function (global) {
  'use strict';

  const LAYERS = ['kick', 'drums', 'clap', 'shaker', 'hats', 'bass', 'strings', 'pluck', 'guitar', 'sax', 'bells', 'keys'];
  const LAYER_LABELS = { kick: 'Kick', drums: 'Hand drums', clap: 'Clap', shaker: 'Shaker', hats: 'Hi-hats', bass: 'Bass', strings: 'Strings', pluck: 'Plucks', guitar: 'Bell guitar', sax: 'Sax', bells: 'Sparkles', keys: 'Keys' };

  // How loud each layer sits before your fader. Set by measuring (see test/selftest.html): the kick is the
  // loudest thing in the band, the kick alone within 3 dB of the whole Drop, and the whole band at full tilt
  // peaks under 1.0 before the master chain (which then makes it loud; see CHAIN).
  // (2026-12-08: kick and bass got bigger, so everything came down a little; shaker, hats and sparkles a little more.
  //  2026-12-09: the kick now leads: everything else came down 10% more than the kick did. All of it then came down
  //  to about half (x 0.595): the kick's and bass's phone-speaker overtones (their "bite") have sharp peaks, and the
  //  band must stay under 1.0 going into the master chain, which turns it back up (CHAIN.input) and makes it loud.)
  // 2026-12-10, listener: "those high notes are not loud enough". The leads came up: plucks (they carry the new solo)
  // x1.5, sparkles x1.4, keys (chords and the piano riff) x1.25. Was: pluck 0.0323, bells 0.0187, keys 0.0323.
  const LEVEL = { kick: 0.2023, drums: 0.0833, clap: 0.0833, shaker: 0.0374, hats: 0.0374, bass: 0.1062, strings: 0.0272, pluck: 0.0485, guitar: 0.0391, sax: 0.0247, bells: 0.0262, keys: 0.0404 };
  // The percussion kit's sounds against each other, inside the 'drums' layer (its LEVEL above sets them all).
  // Set by measuring each sound alone: the kit sits under the kick and the clap (see test/listen-drums.html).
  const PERC_GAIN = { congaHi: 0.6, congaLo: 0.55, slap: 0.65, mute: 0.5, bongo: 0.5, bongoLo: 0.5, tomLo: 0.7, tomFloor: 0.7, rim: 0.45, clave: 0.35, cowbell: 0.3, agogo: 0.25, shekere: 0.6 };
  // How much of each layer goes to the room echo (reverb).
  const REVERB = { kick: 0, drums: 0.12, clap: 0.25, shaker: 0.06, hats: 0.08, bass: 0, strings: 0.45, pluck: 0.3, guitar: 0.28, sax: 0.4, bells: 0.35, keys: 0.3 };   // bells 0.55 until 2026-12-10: tighter, so the sparkles sound on time
  // These layers dip on every kick and swell back, so the kick stays clear: the "pump" of house music. The room
  // echo and the echo-out dip with them. (2026-12-09: deeper, and the bell guitar and room echo joined in. Plucks left:
  // they are short notes, often right on a kick, and the deeper dip hid them.)
  const DUCKED = { bass: true, strings: true, keys: true, guitar: true };
  const DUCK = { depth: 0.4, hold: 0.03, release: 0.07 };    // down to 0.4 (-8 dB) at once, back up over about 0.2 s
  // The kick's sound (see band.kick): its deep note, how long the boom holds and fades, when the gate shuts it,
  // and how loud the knock, the click and the overdrive are.
  // 2026-12-10, listener: "way too loose, not boom deep enough, too wide... not enough boom, like a low note". So the boom
  // now holds at nearly full strength (body 0.92, was 0.75) for longer (hold 0.17) and then stops fast (tail 0.045,
  // gate 0.32): deep and tight instead of a slow fade. Its pitch dive starts lower (175 Hz, was 230) and lands sooner,
  // so it reads as a low note, not a zap. The 150 Hz knock and 320 Hz thump, the "boxy" middle that made it sound
  // wide and loose, are about halved, and the overdrive is gentler, so the low note leads.
  const KICK = { hz: 49, hold: 0.17, tail: 0.045, gate: 0.32, body: 0.92, dive: 175, knock: 0.22, thump: 0.28, bite: 1.2, click: 0.55, drive: 1.6, bassBite: 1.5, punch: 1 };   // bassBite: the bass's phone-speaker copy (see band.bass); punch: how hard the kick is hit
  // Each style leans its kick and pump its own way (anything not listed comes from KICK and DUCK):
  // Deep house and 3am: rounder and deeper, the sub you feel more than hear. Club: the big festival kick,
  // more knock and click, a shorter boom, and a pump you clearly hear on the chords.
  // How much louder a style's whole band plays (Amapiano and 3am are quieter by nature; a mastering engineer would
  // bring their Drops up to club loudness too, so every style's Drop lands at -10..-8 LUFS through the master chain).
  const STYLE_TRIM = { amapiano: 1.38, late: 1.25 };   // amapiano 1.5 -> 1.38 (2026-12-10): its louder bass overtones and leads peaked over 1.0
  const STYLE_KICK = {
    deep: { hz: 48, tail: 0.05, knock: 0.22, thump: 0.25, bite: 1.3, click: 0.5, bassBite: 2.3, punch: 1.15 },   // punch 1.15, knock 0.22, 48 Hz: keeps the kick leading the louder leads
    amapiano: { bassBite: 2.1, punch: 0.9 },   // bassBite 1.7 -> 2.1 (2026-12-10): the louder, wider chords were masking the log-drum bass on a phone
    late: { hz: 46, tail: 0.055, knock: 0.15, thump: 0.22, bite: 1.2, click: 0.6 },          // 3am: the deepest, roundest boom
    club: { hz: 53, tail: 0.04, knock: 0.55, thump: 0.5, bite: 1.15, click: 1.0, punch: 1.1, depth: 0.25, release: 0.1 },   // punchier (2026-12-10): more knock and click, hit harder
  };
  // Which echo group each layer belongs to (see "Echo" below). Kick and bass are in neither.
  const ECHO_GROUP = { strings: 'tune', pluck: 'tune', guitar: 'tune', sax: 'tune', bells: 'tune', keys: 'tune', clap: 'drums', hats: 'drums', shaker: 'drums', drums: 'drums' };
  const ECHO_REPEAT = 0.55, ECHO_LEVEL = 1.8;   // each repeat is 0.55 times as loud as the one before; how loud the echo sits in the mix
  // (2026-12-08: measured 21 dB under the music, so it went up from 0.5 / 0.9 and from 1 beat to 2. Any higher and a
  // 3am-mix blend peaks over the 0.8 limiter line in the self-test: its loud held strings pile up in the repeats.
  // 2026-12-09: 1.2 -> 1.8, because the echo now dips with every kick and the kick got louder; the master chain has the room.)
  // Blend filters: a low-pass (removes highs) on chords and leads, a high-pass (removes lows) on the light drums.
  // Kick and bass have no filter at all. FILTER_OPEN is "does nothing".
  const FILTER_TYPE = { tune: 'lowpass', drums: 'highpass' }, FILTER_OPEN = { tune: 20000, drums: 20 };
  const WASH_LEVEL = 4.5;                      // how hard a Wash pushes the leaving song into the room echo (2.2 until 2026-12-09: the room echo now dips with every kick)
  const PIANO_CLIP = { knee: 0.45, top: 0.58 };   // the piano's own soft clip (see pianoClip): one note peaks about 0.23, two about 0.44
  const PIANO_LEVEL = 0.17;  // your live piano; it skips the master chain so it answers fast (0.12 until 2026-12-09, when the band got about 4 dB louder)
  const MAX_PIANO_VOICES = 16;
  // Stereo (added 2026-12-09). Where each layer sits, left to right: -1 = left speaker only, 0 = the middle, +1 = right only.
  // Kick, bass and clap stay in the middle (not listed here), like on every club record; the light drums sit to the
  // sides; the chords and leads get their width from inside the sound (see STRING_SPREAD, SWAY, CHORUS, BELL_SIDE).
  // The pan rule is "left x (1 - p), right x (1 + p)": the two speakers added together are exactly what they were
  // before (within half a dB for the chorused and spread layers), so a phone speaker (mono) and the self-test's
  // mono renders hear the same balance as before.
  // 2026-12-10, the listener wants the high notes to "ring across the width": the plucks (the solo) moved from -0.3 to the
  // middle and got a chorus, so they fill both sides; the keys (chords and riff) sway and chorus wider (0.25 -> 0.4).
  // The kick, bass and clap stay dead centre: deep in the middle, bright at the sides.
  const PAN = { drums: -0.1, shaker: -0.3, hats: 0.25, guitar: 0.35, sax: 0.1 };
  const SWAY = { keys: 0.4, piano: 0.2 }, SWAY_HZ = 3.4;      // electric piano "autopan": the sound swings slowly between the speakers
  const CHORUS = { keys: 0.4, guitar: 0.2, piano: 0.2, pluck: 0.35 };   // a slowly wobbling copy, one each side (how much of it is mixed in; the plain sound comes down to match)
  const STRING_SPREAD = 0.4, STRING_WIDTH_GAIN = 1.36;        // strings: one player per note on each side, 0.4 of it leaking to the other side
  const BELL_SIDE = 0.85;                                     // sparkles: every other note swaps side (0.55 until 2026-12-10: now they ping from speaker to speaker)

  // The master chain (see "wiring" below). Set by measuring a 8-bar Drop with BS.1770 loudness (LUFS, the
  // standard loudness meter; released Afro house sits around -8): test/selftest.html fails if a Drop leaves
  // -10..-8 LUFS or any moment gets within half a dB of the most a speaker can be sent.
  const CHAIN = {
    input: 1 / 0.595,                             // undoes the LEVEL cut of 2026-12-09 (see LEVEL)
    glue: { threshold: -16, knee: 10, ratio: 2.5, attack: 0.03, release: 0.25 },
    drive: 1.1,                                   // how hard the glued mix is pushed into the limiter
    limiter: { threshold: -3, knee: 0, ratio: 20, attack: 0.001, release: 0.08 },
    knee: 0.8, ceiling: 0.89,                     // the clipper: untouched below 0.8, never above 0.89 (-1 dB)
  };
  const VOLUME = 1;                               // the master volume at 100%
  // A soft clip: x passes unchanged below `knee`, and is rounded off above it, never going past `top`.
  const softClip = (x, knee, top) => { const a = Math.abs(x); return Math.sign(x) * (a <= knee ? a : knee + (top - knee) * Math.tanh((a - knee) / (top - knee))); };

  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);   // piano key number (MIDI) -> pitch in Hz

  function createBand(ctx, opts) {
    opts = opts || {};
    const SR = ctx.sampleRate;
    const W = opts.width === false ? 0 : 1;   // { width: false } = everything in the middle, as before 2026-12-09 (test/listen-stereo.html compares)

    // ---------- wiring: layer -> section fade -> your fader -> mix -> master chain -> speakers ----------
    // The master chain is what makes it hit like club music (2026-12-09; before that the mix was kept quiet on
    // purpose, about 8 dB under released dance music, and the owner heard "no kick, no bass, nothing there"):
    //   1. glue: a gentle compressor (ratio 2.5) that is slow to grab (30 ms), so each kick's punch gets through
    //      before it pulls the rest of the band together. It also turns the whole mix up (see CHAIN.drive).
    //   2. limiter: a fast one that holds the loudest moments down (the browser's own; it looks 6 ms ahead,
    //      which is why your piano does not go through it).
    //   3. clipper: a brickwall. Nothing above CHAIN.ceiling ever comes out of the band, whatever the limiter
    //      lets slip. It works on a 4x finer grid of samples, so it does not leave harsh fizz.
    // The kick's "pump" (the bass and chords dipping on every kick) happens before all this, in `duck`.
    const master = ctx.createGain(); master.gain.value = VOLUME;
    // Last stop before the speakers: a "soft clip", for the music plus your piano. It does nothing below 0.9
    // and rounds anything above off smoothly, so the output never goes past 0.944 (half a dB under the
    // most a speaker can be sent). Unlike the limiter it adds no delay, which is why your piano can go through it.
    let output = master;
    if (!opts.bypassLimiter && !opts.bypassClip) {
      const pre = ctx.createGain(); pre.gain.value = 0.5;       // the curve below covers inputs from -2 to +2
      const clip = ctx.createWaveShaper(), n = 2049, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = (i / (n - 1) * 2 - 1) * 2; curve[i] = softClip(x, 0.9, 0.944); }
      clip.curve = curve; master.connect(pre).connect(clip); output = clip;
    }
    output.connect(ctx.destination);
    const analyser = ctx.createAnalyser(); analyser.fftSize = 1024; output.connect(analyser);
    const musicBus = ctx.createGain(), duck = ctx.createGain(); duck.connect(musicBus);   // duck: see the kick's "pump"
    // Talkover (2026-12-11), as on a DJ mixer's microphone: while you play your piano, the band (out of the master
    // chain, so already at full loudness) dips to `talkDepth` and swells back once you stop. Your piano is not in it.
    // Off (1) unless a page asks (band.setTalkover); then it sets nothing at all, so every render is as before.
    const talk = ctx.createGain(); talk.connect(master);
    let talkDepth = 1;
    // Sound effects (js/fx.js) splice their hold effects in between fxInsert and fxReturn, and add their shots at
    // fxReturn: after the mix, before the master chain, as on a DJ mixer. So the limiter makes room for a held echo
    // or an air horn as it would for a loud bar of music (2026-12-09: until then they came after the chain and sat
    // on top of a band already at 0.89, and the final soft clip had to take 3 dB off). Alone it is a plain wire.
    const fxInsert = ctx.createGain(); musicBus.connect(fxInsert);
    let fxReturn = master;
    if (opts.bypassLimiter) {
      fxInsert.connect(talk);                         // the self-test measures the band itself without the master chain
    } else {
      const comp = (c) => { const k = ctx.createDynamicsCompressor(); for (const p in c) k[p].value = c[p]; return k; };
      const input = ctx.createGain(), glue = comp(CHAIN.glue), drive = ctx.createGain(), limiter = comp(CHAIN.limiter);
      input.gain.value = CHAIN.input;
      drive.gain.value = CHAIN.drive;
      const pre = ctx.createGain(); pre.gain.value = 0.5;     // the clipper's curve covers inputs from -2 to +2
      const clipper = ctx.createWaveShaper(), n = 4097, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = (i / (n - 1) * 2 - 1) * 2; curve[i] = softClip(x, CHAIN.knee, CHAIN.ceiling); }
      clipper.curve = curve; clipper.oversample = '4x';
      fxInsert.connect(input).connect(glue).connect(drive).connect(limiter).connect(pre).connect(clipper).connect(talk);
      fxReturn = input;
    }

    // Deterministic hiss, so the same seed always renders the same audio.
    let nseed = 12345; const nrand = () => { nseed = (nseed * 1664525 + 1013904223) >>> 0; return nseed / 4294967296; };
    const noiseBuf = ctx.createBuffer(1, SR * 2, SR);
    { const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = nrand() * 2 - 1; }

    // Room echo: a burst of fading hiss is the "shape" of a room; the convolver stamps it on every sound.
    const reverb = ctx.createConvolver();
    { const len = Math.floor(SR * 2.0), b = ctx.createBuffer(2, len, SR);
      for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (nrand() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
      reverb.buffer = b; }
    const reverbOut = ctx.createGain(); reverbOut.gain.value = 0.55; reverb.connect(reverbOut).connect(duck);   // the room echo pumps with the kick too

    // One shared "transpose" dial, in cents (100 cents = one piano key). Every pitched band sound listens to it,
    // so changing key moves the whole band together.
    const transpose = ctx.createConstantSource(); transpose.offset.value = 0; transpose.start();

    // Two "decks". During a blend the old song plays on one deck and the new song on the other, so the same
    // instrument can fade out of one song while it fades into the next. Per deck, each layer goes through:
    //   input (the layer's level) -> section (the song's own fades) -> blend (the song-to-song fade)
    // and both decks share your one fader per layer.
    const fader = {}, sends = {}, decks = [{ input: {}, section: {}, blend: {}, filter: {} }, { input: {}, section: {}, blend: {}, filter: {} }];
    const kickFor = (style) => Object.assign({}, KICK, DUCK, STYLE_KICK[style] || {});
    for (const D of decks) { D.kick = kickFor(null); D.trim = 1; D.level = {}; }
    // Wash: one extra send per deck into the room echo, normally shut. A Wash opens it on the song that is leaving.
    for (const D of decks) { D.wash = ctx.createGain(); D.wash.gain.value = 0; D.wash.connect(reverb); }
    for (const name of LAYERS) {
      const fad = ctx.createGain(); fad.connect(stereoStage(name, DUCKED[name] ? duck : musicBus));   // your fader -> its place left to right -> mix
      if (REVERB[name]) { const send = ctx.createGain(); send.gain.value = REVERB[name]; fad.connect(send).connect(reverb); sends[name] = send; }   // kept so Room can turn it (keeping it changes nothing)
      fader[name] = fad;
      for (const D of decks) {
        const inp = ctx.createGain(); inp.gain.value = D.level[name] = (opts.solo && !(Array.isArray(opts.solo) ? opts.solo.includes(name) : opts.solo === name)) ? 0 : LEVEL[name];   // solo: one layer, or a list of layers (self-test)
        const sec = ctx.createGain(), bl = ctx.createGain(), group = ECHO_GROUP[name];
        if (group) {                                   // everything except kick and bass: section -> filter -> blend
          const f = ctx.createBiquadFilter(); f.type = FILTER_TYPE[group]; f.frequency.value = FILTER_OPEN[group]; f.Q.value = 0;
          inp.connect(sec).connect(f).connect(bl).connect(fad);
          f.connect(D.wash); D.filter[name] = f;       // the Wash send is taken before the song-to-song fade
        } else inp.connect(sec).connect(bl).connect(fad);
        D.input[name] = inp; D.section[name] = sec; D.blend[name] = bl;
      }
    }
    // Echo (a DJ's "echo-out"): for one beat the band is also fed into a delay that repeats it, each repeat
    // half as loud, so a song that is leaving rings out instead of just stopping. Two groups can be sent:
    // 'tune' (chords and leads) and 'drums' (the light drums). Kick and bass never go in, and everything
    // below 300 Hz is removed before the delay, so the echo cannot muddy the low end.
    // There are two delay lines, used in turn, so starting a new echo never bends one that is still ringing.
    const echoSend = { tune: ctx.createGain(), drums: ctx.createGain() }, echoLines = [];
    { const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300;
      for (const g in echoSend) { echoSend[g].gain.value = 0; echoSend[g].connect(hp); }
      for (let i = 0; i < 2; i++) {
        const inp = ctx.createGain(), delay = ctx.createDelay(1), again = ctx.createGain(), out = ctx.createGain();
        inp.gain.value = 0; again.gain.value = ECHO_REPEAT; out.gain.value = ECHO_LEVEL;
        hp.connect(inp).connect(delay); delay.connect(again).connect(delay); delay.connect(out).connect(duck);   // through the kick's ducking, so a repeat that lands on a kick does not stack up with it
        echoLines.push({ inp, delay });
      }
      for (const name of LAYERS) if (ECHO_GROUP[name]) fader[name].connect(echoSend[ECHO_GROUP[name]]); }
    let echoLine = 0;

    // Your piano skips the master chain (the limiter's look-ahead would make it feel late), so it gets its own soft clip:
    // one or two notes pass untouched, and only a big chord played hard is rounded off, on the piano alone, before it
    // meets the band (which already comes out at 0.89). Without it a loud 6-note chord made the final soft clip crush
    // the whole mix by about 4 dB. No look-ahead, so no delay.
    // Your piano volume (setPianoVolume) comes after that clip (2026-12-11; it was before it, so anything over 100% was
    // mostly rounded off again): over 100% really is louder. At 100% nothing changed.
    const pianoClip = ctx.createWaveShaper(), pianoOut = ctx.createGain(), pianoVolume = ctx.createGain();
    { const n = 2049, curve = new Float32Array(n); for (let i = 0; i < n; i++) { const x = (i / (n - 1) * 2 - 1) * 2; curve[i] = softClip(x, PIANO_CLIP.knee, PIANO_CLIP.top); }
      const pre = ctx.createGain(); pre.gain.value = 0.5; pianoOut.connect(pre).connect(pianoClip).connect(pianoVolume).connect(master); pianoClip.curve = curve; pianoClip.oversample = '2x'; }
    const pianoBus = ctx.createGain(); pianoBus.gain.value = PIANO_LEVEL; pianoBus.connect(stereoStage('piano', pianoOut));   // the same slow sway and chorus as the band's keys
    const pianoWarm = filter('peaking', 200, 0.8); pianoWarm.gain.value = 2; pianoWarm.connect(pianoBus);                     // and the same warm body
    { const send = ctx.createGain(); send.gain.value = 0.22; pianoBus.connect(send).connect(reverb); }

    // ---------- small helpers ----------
    function osc(type, freq, t, end, pitched) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
      if (pitched) transpose.connect(o.detune);
      o.start(t); o.stop(end); return o;
    }
    function noise(t, len) { const n = ctx.createBufferSource(); n.buffer = noiseBuf; n.loop = true; n.start(t, (t * 7.13) % 1.5); n.stop(t + len); return n; }
    function filter(type, freq, q) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q) f.Q.value = q; return f; }
    function gain(v) { const g = ctx.createGain(); g.gain.value = v === undefined ? 1 : v; return g; }
    // pluck-style envelope: jump up fast, die away
    function hit(g, t, attack, peak, decay) {
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    }
    function lfo(hz) { const o = ctx.createOscillator(); o.frequency.value = hz; o.start(); return o; }   // a slow wobble that runs for good

    // ---------- stereo: one stage per layer, shared by both decks (and one for your piano) ----------
    // input (mono or stereo) -> left x (1 - pan), right x (1 + pan) -> dest. Optional extras:
    //   sway   the left and right volumes swing in opposite directions (left + right stays the same)
    //   chorus two copies delayed 12 and 17 ms, each wobbling a little in time, one to each side
    // A layer that needs none of it (kick, bass, clap, strings, sparkles) is wired straight to dest, as before.
    function stereoStage(name, dest) {
      const p = (PAN[name] || 0) * W, sway = (SWAY[name] || 0) * W, ch = (CHORUS[name] || 0) * W;
      if (!p && !sway && !ch) return dest;
      const inp = ctx.createGain(); inp.channelCount = 2; inp.channelCountMode = 'explicit'; inp.channelInterpretation = 'speakers';   // a mono layer becomes the same sound on both sides
      const dry = 1 - ch / 2, split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2), l = gain((1 - p) * dry), r = gain((1 + p) * dry);
      inp.connect(split); split.connect(l, 0); split.connect(r, 1); l.connect(merge, 0, 0); r.connect(merge, 0, 1); merge.connect(dest);
      if (sway) { const o = lfo(SWAY_HZ); o.connect(gain(sway * dry)).connect(l.gain); o.connect(gain(-sway * dry)).connect(r.gain); }
      if (ch) {
        const o = lfo(0.6);
        [[0.012, 0.002, 0], [0.017, -0.002, 1]].forEach(([at, depth, side]) => {
          const dl = ctx.createDelay(0.05); dl.delayTime.value = at; o.connect(gain(depth)).connect(dl.delayTime);
          inp.connect(dl).connect(gain(ch)).connect(merge, 0, side);
        });
      }
      return inp;
    }
    // Two inputs into dest: one a little left, one a little right (the sparkles swap between them note by note).
    function sidePair(dest, p) {
      const merge = ctx.createChannelMerger(2); merge.connect(dest);
      return [-p, p].map((q) => { const inp = gain(); inp.connect(gain(1 - q)).connect(merge, 0, 0); inp.connect(gain(1 + q)).connect(merge, 0, 1); return inp; });
    }
    // Strings: each chord arrives as left player / right player; STRING_SPREAD of each side leaks into the other,
    // so the two speakers are similar but not the same (wide), and still add up to about the old loudness in mono.
    function spreadStage(dest) {
      const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2), out = gain(STRING_WIDTH_GAIN);
      split.connect(merge, 0, 0); split.connect(merge, 1, 1);
      split.connect(gain(STRING_SPREAD), 0).connect(merge, 0, 1); split.connect(gain(STRING_SPREAD), 1).connect(merge, 0, 0);
      merge.connect(out).connect(dest); return split;
    }

    // A struck skin or block (percussion kit and taps): a tone that starts `drop` times higher and falls into its
    // pitch f in `fall` seconds, struck fast and dying away over `decay` seconds.
    function skin(dest, t, f, drop, fall, vel, decay, type) {
      const o = osc(type || 'sine', f, t, t + decay + 0.05), g = gain();
      if (drop > 1) { o.frequency.setValueAtTime(f * drop, t); o.frequency.exponentialRampToValueAtTime(f, t + fall); }
      hit(g, t, 0.0015, vel, decay); o.connect(g).connect(dest);
    }
    // A short burst of filtered hiss (a palm slap, a stick, beads).
    function burst(dest, t, vel, len, type, f, q, attack) {
      const g = gain(); hit(g, t, attack || 0.001, vel, len);
      noise(t, len + (attack || 0) + 0.02).connect(filter(type, f, q)).connect(g).connect(dest);
    }

    // shared filters and shapers (one per layer and deck instead of one per note = less work for the computer)
    const tanhCurve = (drive) => { const c = new Float32Array(1025); for (let i = 0; i < 1025; i++) c[i] = Math.tanh((i / 512 - 1) * drive) / Math.tanh(drive); return c; };   // odd length: silence stays exactly silent
    const bassCurve = new Float32Array(512); for (let i = 0; i < 512; i++) bassCurve[i] = Math.tanh((i / 256 - 1) * 2.2);
    const kickCurve = tanhCurve(KICK.drive), biteCurve = tanhCurve(8);   // biteCurve: hard overdrive, nearly a square wave
    // Taking the lows out of a square wave leaves sharp spikes at every edge; the kick's and bass's bite round them off above 1
    // (to at most 1.5), so they do not set the band's loudest peak. The curve covers -4..4 (hence the 0.25 / 4 around it).
    const roundCurve = new Float32Array(2049); for (let i = 0; i < 2049; i++) roundCurve[i] = softClip((i / 2048 * 2 - 1) * 4, 1, 1.5) / 4;
    for (const D of decks) {
      D.shakerHP = filter('highpass', 6200); D.shakerHP.connect(D.input.shaker);
      D.hatHP = filter('highpass', 8800); D.hatHP.connect(D.input.hats);
      D.openHatBP = filter('bandpass', 9500, 0.7); D.openHatBP.connect(D.input.hats);
      // guitar "body": trims the boom, lifts the shimmer that makes it ring like a bell
      D.guitarBody = filter('highpass', 110); const shine = filter('peaking', 2800, 0.9); shine.gain.value = 5;
      D.guitarBody.connect(shine).connect(D.input.guitar);
      D.clapBP = filter('bandpass', 1450, 0.9); D.clapBP.connect(D.input.clap);
      D.slapBP = filter('bandpass', 2600, 1.2); D.slapBP.connect(D.input.drums);
      // gentle overdrive on the bass and the kick: adds overtones, which is what small speakers can actually play
      D.bassDrive = ctx.createWaveShaper(); D.bassDrive.curve = bassCurve; D.bassDrive.connect(D.input.bass);
      D.kickDrive = ctx.createWaveShaper(); D.kickDrive.curve = kickCurve; D.kickDrive.connect(D.input.kick);   // inputs past 1 are flattened at 1: the body and knock together are kept under it
      D.kickClick = filter('bandpass', 3200, 0.8); D.kickClick.connect(D.input.kick);
      // bass "growl": a buzzy copy of each bass note an octave up, kept to 150-520 Hz, so the bass is heard as well as felt
      D.growl = filter('lowpass', 800, 0.7); D.growl.connect(filter('highpass', 150, 0.7)).connect(D.input.bass);
      // "bite": a hard-overdriven copy of the kick's boom and of each bass note with everything under 250 Hz taken
      // out. What is left are their overtones at 250-2500 Hz, the only part a phone or laptop speaker can play
      // (they cannot play 50 Hz at all). Your brain fills in the missing low note. On big speakers it sits under the boom.
      D.kickBite = filter('highpass', 250, 0.7); D.kickBite.connect(filter('highpass', 250, 0.7)).connect(filter('lowpass', 3000, 0.7)).connect(gain(0.25)).connect(D.kickRound = ctx.createWaveShaper()).connect(gain(4)).connect(D.input.kick); D.kickRound.curve = roundCurve;
      D.bassBite = filter('highpass', 220, 0.7); D.bassBite.connect(filter('highpass', 220, 0.7)).connect(filter('lowpass', 1200, 0.7)).connect(gain(0.25)).connect(D.biteRound = ctx.createWaveShaper()).connect(gain(4)).connect(D.input.bass); D.biteRound.curve = roundCurve;
      // electric piano "body": a gentle lift around 200 Hz, so the chords sound warm rather than thin
      D.keysWarm = filter('peaking', 200, 0.8); D.keysWarm.gain.value = 2; D.keysWarm.connect(D.input.keys);
      // stereo inside the layer: strings as two players each side, sparkles swapping sides (see stereoStage)
      D.strings = W ? spreadStage(D.input.strings) : D.input.strings;
      D.bellOut = W ? sidePair(D.input.bells, BELL_SIDE) : [D.input.bells, D.input.bells]; D.bellTurn = 0;
    }

    // A plucked guitar string, worked out ahead of time (the classic "Karplus-Strong" trick): start with a
    // burst of hiss exactly one wave long, then keep replaying it, each pass slightly softer and duller.
    // That is physically what a real string does, and it sounds like one. Mixing the burst with a copy of
    // itself shifted half a wave boosts the octave overtone: the chiming, bell-like guitar tone.
    const stringCache = new Map();
    function guitarString(midi) {
      if (stringCache.has(midi)) return stringCache.get(midi);
      const f = mtof(midi), N = Math.round(SR / f), len = Math.floor(SR * 1.6), buf = ctx.createBuffer(1, len, SR), d = buf.getChannelData(0);
      let seed = midi * 9973 + 1; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
      const pick = new Float32Array(N); let prev = 0;
      for (let i = 0; i < N; i++) pick[i] = prev = 0.65 * rnd() + 0.35 * prev;
      for (let i = 0; i < N; i++) d[i] = pick[i] + 0.7 * pick[(i + (N >> 1)) % N];
      const keep = 0.9968, dull = 0.3;
      for (let i = N; i < len; i++) d[i] = keep * ((1 - dull) * d[i - N] + dull * (i - N - 1 >= 0 ? d[i - N - 1] : 0));
      let peak = 0; for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
      const fade = Math.floor(SR * 0.03); for (let i = 0; i < len; i++) d[i] = d[i] / peak * 0.9 * (i > len - fade ? (len - i) / fade : 1);
      const s = { buf, rate: f * (N + dull) / SR };      // tiny speed correction so every string is exactly in tune
      stringCache.set(midi, s); return s;
    }

    // ---------- the DJ deck's sound controls: Tone and Room per layer ----------
    // Tone: a "shelf" filter that lifts (bright > 0) or cuts (bright < 0) everything above 2.5 kHz. It is wired in
    // between the song-to-song fade and your fader, on both decks, only the FIRST time you touch Tone on that
    // layer: until then the wiring is exactly what it always was.
    const tone = {};
    function toneNode(name) {
      if (tone[name]) return tone[name];
      const f = ctx.createBiquadFilter(); f.type = 'highshelf'; f.frequency.value = 2500; f.gain.value = 0;
      for (const D of decks) { D.blend[name].disconnect(); D.blend[name].connect(f); }
      f.connect(fader[name]); tone[name] = f; return f;
    }
    // What was last ASKED for (volumes glide, so reading the volume itself would lag behind): see band.snapshot().
    const asked = { volume: 1, pianoVolume: 1, talkover: 1, faders: {}, tone: {}, room: {} };
    for (const name of LAYERS) { asked.faders[name] = 1; asked.tone[name] = 0; asked.room[name] = 1; }

    // ---------- extra instruments (the DJ deck's "add an instrument") ----------
    // They are not part of the 12 core layers. Each one is a simple voice built from a "recipe" (plain settings):
    //   wave      'sine' | 'triangle' | 'sawtooth' | 'square' | 'noise'
    //   attack    seconds to reach full loudness           decay  seconds to fade away
    //   hold      1 = the note rings for its whole length, then fades over `decay` (pads, organ, leads);
    //             0 = it is struck and fades at once (drums, marimba)
    //   bright    0..1, how much treble gets through (a lowpass filter from 200 Hz to 20 kHz)
    //   width     0..1, a stack of slightly out-of-tune copies (0 = one tone, 1 = seven: the "supersaw")
    //   octave    -2..2, moves the notes by octaves      room  0..1, how much goes to the room echo
    //   level     0..1, how loud it sits before your fader (1 = about as loud as the sax)
    // and a few that only some sounds need:
    //   freq      Hz, the pitch of an un-pitched drum (conga, cowbell)
    //   pitchDrop the note starts this many times higher and falls into place in 40 ms (a drum's "tok")
    //   pair      a second tone at this many times the pitch, mixed in equally (two tones = a cowbell's clank)
    //   fm, ratio a second tone at `ratio` times the pitch wobbles the first; fm = how hard (the knock of a marimba
    //             bar). It fades within a quarter of a second.
    //   fmHold    how much of that wobble stays on after the knock, 0..1 (0 = it fades to nothing: a pure tone after
    //             a quarter second; 0.3 = the tine or bell shimmer keeps ringing, so the note keeps its highs above 2 kHz)
    //   vibRate, vibDepth  vibrato: the pitch swings vibDepth cents up and down vibRate times a second (a flute's
    //             5 Hz shimmer; at 25 Hz and 90 cents it is the trill of a samba whistle). It eases in over the attack.
    //   noise, noiseFreq   breath: hiss around noiseFreq Hz mixed under the tone, 0..1 (a flute's air, a whistle's rush)
    //   scoop     the note starts this many semitones low and slides up into place in 80 ms (a player bending into it)
    // Every extra goes through the kick's ducking, like the chords.
    // Add-ons sit 5 to 9 dB under the band in a full Drop (test/selftest.html checks it). 0.06, then 0.032 after the
    // 2026-12-09 loudness chain, left them 27 to 39 dB under: in the mix nobody could hear them (0.4 on 2026-12-10, then 0.53 after a second listen).
    // 0.53 -> 0.48 the same night: on main, with the louder leads, the Drop plus its 4 loudest add-ons peaked 1.005 (limit 1.0).
    // The four quietest add-ons (flute, cowbell, piano, conga) got their own level raised to stay in the audible range.
    const EXTRA_LEVEL = 0.48, extras = {};
    const clamp = (x, lo, hi, d) => (isFinite(x) ? Math.max(lo, Math.min(hi, +x)) : d);
    const cleanRecipe = (r) => {
      r = r || {};
      return { wave: ['sine', 'triangle', 'sawtooth', 'square', 'noise'].includes(r.wave) ? r.wave : 'sine',
        attack: clamp(r.attack, 0.001, 2, 0.005), decay: clamp(r.decay, 0.02, 4, 0.3), hold: r.hold ? 1 : 0,
        bright: clamp(r.bright, 0, 1, 0.6), width: clamp(r.width, 0, 1, 0), octave: Math.round(clamp(r.octave, -2, 2, 0)),
        room: clamp(r.room, 0, 1, 0.2), level: clamp(r.level, 0, 1, 0.5), freq: clamp(r.freq, 30, 8000, 220),
        pitchDrop: clamp(r.pitchDrop, 1, 4, 1), pair: clamp(r.pair, 0, 8, 0), fm: clamp(r.fm, 0, 20, 0), ratio: clamp(r.ratio, 0.25, 12, 1),
        vibRate: clamp(r.vibRate, 0, 40, 0), vibDepth: clamp(r.vibDepth, 0, 200, 0), noise: clamp(r.noise, 0, 1, 0), noiseFreq: clamp(r.noiseFreq, 100, 12000, 2500),
        scoop: clamp(r.scoop, 0, 12, 0), fmHold: clamp(r.fmHold, 0, 1, 0) };
    };

    const band = {
      ctx, layers: LAYERS, master, output, analyser, mtof, fxInsert, fxReturn,

      // ---------- 1. kick: the loudest thing in the band ----------
      // Layers, all from sine tones and hiss (each style leans them its own way: see STYLE_KICK):
      //   body  a tone that drops from 230 Hz to KICK.hz (about 52 Hz) in 80 ms = the punch, then rings on at
      //         that deep note for about 0.35 s = the "boom" you feel (an 808-style kick);
      //   knock a short tone falling from 150 to 95 Hz = the thump in your chest;
      //   thump a short tone falling from 320 to 150 Hz = the mid "punch" of a big festival kick;
      //   drive all three go through an overdrive, which adds overtones at 150-300 Hz;
      //   bite  a hard-overdriven copy of the boom with everything under 250 Hz removed: the boom's overtones,
      //         the only part of it a phone or laptop speaker can play (see "bite" above);
      //   click a 3 kHz tick of hiss for the beater, so it cuts through on any speaker.
      // A gate closes the tail by 0.4 s, before the next beat even at 132 bpm.
      // Every instrument takes the deck number (0 or 1) as its last argument; leave it out for deck 0.
      kick(t, vel, d) {
        vel *= decks[d | 0].kick.punch;
        const D = decks[d | 0], K = D.kick, end = t + KICK.gate + 0.02, o = osc('sine', K.hz, t, end), g = gain(0), gate = gain(1);
        o.frequency.setValueAtTime(K.dive, t); o.frequency.exponentialRampToValueAtTime(K.hz * 1.15, t + 0.025); o.frequency.exponentialRampToValueAtTime(K.hz, t + 0.06);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel, t + 0.002);    // the punch
        g.gain.setTargetAtTime(vel * K.body, t + 0.002, 0.05);                                     // settles into the boom, held strong...
        g.gain.setTargetAtTime(0, t + KICK.hold, K.tail);                                       // ...then stops quickly: deep but tight
        gate.gain.setValueAtTime(1, t + KICK.gate - 0.08); gate.gain.linearRampToValueAtTime(0, t + KICK.gate);
        o.connect(g).connect(gate).connect(D.kickDrive);
        const bite = ctx.createWaveShaper(); bite.curve = biteCurve; gate.connect(bite).connect(gain(K.bite)).connect(D.kickBite);   // its overtones, for small speakers
        const th = osc('sine', 320, t, t + 0.1), tg = gain();                                     // the thump: 320 Hz falling to 150 Hz in 50 ms
        th.frequency.setValueAtTime(320, t); th.frequency.exponentialRampToValueAtTime(150, t + 0.05);
        hit(tg, t, 0.002, vel * K.thump, 0.07); th.connect(tg).connect(D.kickDrive);
        const k = osc('sine', 150, t, t + 0.12), kg = gain();                                     // the knock: 150 Hz falling to 95 Hz
        k.frequency.setValueAtTime(150, t); k.frequency.exponentialRampToValueAtTime(95, t + 0.04);
        hit(kg, t, 0.002, vel * K.knock, 0.08); k.connect(kg).connect(D.kickDrive);
        const click = gain(); hit(click, t, 0.001, vel * K.click, 0.02); noise(t, 0.03).connect(click).connect(D.kickClick);   // the beater's click
        // the pump: duck the bass, chords and room echo hard for a moment, then let them swell back
        duck.gain.setTargetAtTime(K.depth, t, 0.003); duck.gain.setTargetAtTime(1, t + DUCK.hold, K.release);
      },

      // Which style a deck is playing, from time t: its own kick and pump (STYLE_KICK) and loudness (STYLE_TRIM).
      // The mixer says so at every bar line.
      setDeckStyle(d, style, t) {
        const D = decks[d | 0], trim = STYLE_TRIM[style] || 1; D.kick = kickFor(style);
        if (trim !== D.trim) { D.trim = trim; for (const name of LAYERS) D.input[name].gain.setTargetAtTime(D.level[name] * trim, Math.max(t || 0, 0), 0.01); }
      },

      // ---------- 2. hand drums: high and low taps (a pitched blip plus a slap of hiss), plus the percussion kit below ----------
      tap(t, hi, vel, d) {
        const D = decks[d | 0], f = hi ? 335 : 205, o = osc('sine', f, t, t + 0.32), g = gain();
        o.frequency.setValueAtTime(f * 1.5, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.025);
        hit(g, t, 0.002, vel, hi ? 0.16 : 0.24); o.connect(g).connect(D.input.drums);
        const s = gain(); hit(s, t, 0.001, vel * 0.3, 0.02); noise(t, 0.04).connect(s).connect(D.slapBP);
      },

      // ---------- the percussion kit: thirteen hand-percussion sounds, played inside the 'drums' layer ----------
      // voice = one of Composer.PERC_VOICES. Each is built the way the real thing makes its sound:
      //   congas, bongos: a skin struck by a hand = a tone that starts a little sharp and falls into its note in a
      //     few hundredths of a second, a second higher "ring" of the skin, and a short slap of hiss from the palm.
      //     Open tones ring; a mute is held down by the other hand (short); a slap is mostly the crack.
      //   toms: a bigger, looser skin hit with a stick: a longer, deeper fall in pitch, and a long boom.
      //   rimshot, clave: hard wood, so almost no ring: a click of two tones (rim) or one high woody tone (clave).
      //   cowbell, agogo: metal: two out-of-tune square tones through a filter = the clank, a quick drop, then a ring.
      //   shekere: a gourd covered in beads: two quick swishes of very high hiss.
      perc(t, voice, vel, d) {
        const D = decks[d | 0], out = D.input.drums, v = vel * (PERC_GAIN[voice] || 0.5);
        switch (voice) {
          case 'congaHi': case 'congaLo': {
            const f = voice === 'congaHi' ? 330 : 205;
            skin(out, t, f, 1.3, 0.022, v, voice === 'congaHi' ? 0.26 : 0.36);
            skin(out, t, f * 1.59, 1.2, 0.015, v * 0.22, 0.09);
            burst(out, t, v * 0.16, 0.018, 'bandpass', 1700, 1);
            break;
          }
          case 'slap':
            skin(out, t, 370, 1.6, 0.01, v * 0.45, 0.07);
            skin(out, t, 370 * 2.3, 1.1, 0.008, v * 0.22, 0.04);
            burst(out, t, v * 0.8, 0.05, 'bandpass', 2300, 0.9);
            burst(out, t, v * 0.3, 0.02, 'highpass', 5000);
            break;
          case 'mute':
            skin(out, t, 300, 1.25, 0.01, v * 0.8, 0.075);
            burst(out, t, v * 0.2, 0.02, 'bandpass', 1000, 1);
            break;
          case 'bongo': case 'bongoLo': {
            const f = voice === 'bongo' ? 560 : 410;
            skin(out, t, f, 1.25, 0.012, v, voice === 'bongo' ? 0.15 : 0.2);
            skin(out, t, f * 1.5, 1.15, 0.01, v * 0.2, 0.05);
            burst(out, t, v * 0.2, 0.012, 'bandpass', 3500, 1.2);
            break;
          }
          case 'tomLo': case 'tomFloor': {
            const f = voice === 'tomLo' ? 135 : 92;
            skin(out, t, f, 1.75, voice === 'tomLo' ? 0.16 : 0.2, v, voice === 'tomLo' ? 0.5 : 0.65);
            skin(out, t, f * 1.5, 1.6, 0.12, v * 0.25, 0.18, 'triangle');
            burst(out, t, v * 0.3, 0.03, 'lowpass', 1400);                              // the stick hitting the skin
            break;
          }
          case 'rim': {
            const g = gain(), hp = filter('highpass', 350);
            hit(g, t, 0.0008, v, 0.04);
            osc('triangle', 480, t, t + 0.06).connect(g); osc('triangle', 1650, t, t + 0.06).connect(g);
            g.connect(hp).connect(out);
            burst(out, t, v * 0.35, 0.012, 'bandpass', 3000, 1.5);
            break;
          }
          case 'clave':
            skin(out, t, 2500, 1.05, 0.004, v, 0.06);
            skin(out, t, 2500 * 2.7, 1, 0.004, v * 0.12, 0.02);
            break;
          case 'cowbell': case 'agogo': {
            const [f1, f2, bp, tail] = voice === 'cowbell' ? [540, 800, 850, 0.08] : [1040, 1560, 1500, 0.05];
            const g = gain(0), bpf = filter('bandpass', bp, 1.3);
            g.gain.setValueAtTime(v, t); g.gain.setTargetAtTime(v * 0.3, t + 0.001, 0.012); g.gain.setTargetAtTime(0, t + 0.035, tail);
            osc('square', f1, t, t + 0.45).connect(g); osc('square', f2, t, t + 0.45).connect(g);
            g.connect(bpf).connect(out);
            break;
          }
          case 'shekere':
            burst(out, t, v, 0.07, 'bandpass', 5200, 0.9, 0.012);
            burst(out, t + 0.022, v * 0.5, 0.05, 'highpass', 6500, 0, 0.006);
            break;
          default: band.tap(t, true, vel, d);
        }
      },

      // ---------- 3. clap: three quick bursts of hiss, like several hands ----------
      clap(t, vel, d) {
        const D = decks[d | 0], g = gain(0), n = noise(t, 0.22);
        g.gain.setValueAtTime(vel, t); g.gain.exponentialRampToValueAtTime(vel * 0.15, t + 0.011);
        g.gain.setValueAtTime(vel * 0.9, t + 0.012); g.gain.exponentialRampToValueAtTime(vel * 0.15, t + 0.023);
        g.gain.setValueAtTime(vel * 0.8, t + 0.024); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        n.connect(g).connect(D.clapBP);
      },

      // ---------- 4. shaker and hi-hat: very high hiss, short (closed) or longer (open) ----------
      shaker(t, vel, d) { const g = gain(); hit(g, t, 0.006, vel, 0.045); noise(t, 0.07).connect(g).connect(decks[d | 0].shakerHP); },
      // hi-hats: closed = a tiny tick, open = a longer "tsss"
      hat(t, open, vel, d) {
        const D = decks[d | 0], g = gain();
        if (open) { hit(g, t, 0.002, vel * 0.75, 0.24); noise(t, 0.3).connect(g).connect(D.openHatBP); }
        else { hit(g, t, 0.001, vel * 0.85, 0.028); noise(t, 0.05).connect(g).connect(D.hatHP); }
      },

      // ---------- 5. bass: "sub" (deep, steady) or "log" (Amapiano log drum: slides down into the note) ----------
      // The bass is given its real note directly (it does not follow the transpose dial) so it always stays low.
      bass(t, midi, dur, vel, type, d) {
        const D = decks[d | 0], f = mtof(midi), g = gain();
        if (type === 'log') {
          const o = osc('triangle', f, t, t + dur + 0.25);
          o.frequency.setValueAtTime(f * 1.9, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.055);
          hit(g, t, 0.004, vel, dur + 0.15); o.connect(g);
          const k = osc('sine', f * 2, t, t + 0.2), kg = gain(); hit(kg, t, 0.002, vel * 0.5, 0.09); k.connect(kg).connect(g);   // woody knock
          osc('sine', f, t, t + dur + 0.25).connect(g);                                                                           // a pure sub under it, for weight
        } else {
          const o = osc('sine', f, t, t + dur + 0.2);
          g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel * 0.9, t + 0.012);
          g.gain.setValueAtTime(vel * 0.9, t + Math.max(dur, 0.03)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09);
          o.connect(g);
        }
        g.connect(D.bassDrive);
        const bite = ctx.createWaveShaper(); bite.curve = biteCurve; g.connect(bite).connect(gain(D.kick.bassBite)).connect(D.bassBite);   // its overtones, for small speakers
        // the growl: same note an octave up, buzzy, shaped like the note itself
        const gr = osc('sawtooth', f * 2, t, t + dur + 0.25), gg = gain(0), a = vel * (type === 'log' ? 0.4 : 0.8);
        gg.gain.setValueAtTime(0.0001, t); gg.gain.exponentialRampToValueAtTime(a, t + 0.015);
        gg.gain.setValueAtTime(a, t + Math.max(dur, 0.03)); gg.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09);
        gr.connect(gg).connect(D.growl);
      },

      // ---------- 6. strings: buzzy tones through a soft filter, slow bow start, vibrato that grows ----------
      // notes = list of MIDI numbers (a chord: cello at the bottom, violas and violins above)
      // Two players per note, slightly out of tune ("section" sound): with stereo on, one sits left and one right,
      // each with its own vibrato speed, so the section spreads across the room. The filter opens slowly as the
      // bow digs in (a swell), and a faint bow hiss stays under the whole note.
      strings(t, notes, dur, vel, d) {
        const D = decks[d | 0], lp = filter('lowpass', 1100), g = gain(0), per = vel / Math.sqrt(notes.length);
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(per, t + 0.3);
        g.gain.setValueAtTime(per, t + dur); g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.4);
        lp.frequency.setValueAtTime(1100, t); lp.frequency.setTargetAtTime(2300, t + 0.08, Math.min(Math.max(dur, 0.3), 4) * 0.3);   // the swell
        lp.frequency.setTargetAtTime(1300, t + dur, 0.15);
        const end = t + dur + 0.45, side = W ? ctx.createChannelMerger(2) : lp;
        if (W) side.connect(lp);
        [[5.6, -7], [5.1, 6]].forEach(([hz, cents], k) => {
          const vib = osc('sine', hz, t, end), depth = gain(0);          // finger vibrato: none at first, then it blooms
          depth.gain.setValueAtTime(0, t + 0.25); depth.gain.linearRampToValueAtTime(11, t + 0.9); vib.connect(depth);
          for (const m of notes) { const o = osc('sawtooth', mtof(m) * Math.pow(2, cents / 1200), t, end, true); depth.connect(o.detune); o.connect(side, 0, W ? k : 0); }
        });
        const bow = gain(0); bow.gain.setValueAtTime(0.0001, t); bow.gain.exponentialRampToValueAtTime(0.17, t + 0.03);   // the rosin "bite" as the bow catches the string...
        bow.gain.setTargetAtTime(0.03, t + 0.03, 0.06);                 // ...then a faint hiss for the rest of the note
        noise(t, dur + 0.45).connect(filter('bandpass', 2400, 2)).connect(bow).connect(g);
        lp.connect(g).connect(D.strings);
      },

      // ---------- 7. plucked strings (pizzicato): bright for an instant, then dull, then gone ----------
      pluck(t, midi, vel, d) {
        const o = osc('sawtooth', mtof(midi), t, t + 0.35, true), lp = filter('lowpass', 2800), g = gain();
        lp.frequency.setValueAtTime(2800, t); lp.frequency.exponentialRampToValueAtTime(350, t + 0.12);
        hit(g, t, 0.003, vel, 0.22); o.connect(lp).connect(g).connect(decks[d | 0].input.pluck);
      },

      // ---------- bell guitar: strummed chords and single picked notes ----------
      // notes = the chord, low string to high. A down-strum rakes low to high; an up-strum catches the top
      // three strings, high to low, and is lighter. dur = how long before the hand damps the strings.
      guitar(t, notes, vel, dur, up, d) {
        const order = up ? notes.slice(-3).reverse() : notes, gap = up ? 0.009 : 0.014;
        order.forEach((m, i) => {
          const s = guitarString(m), src = ctx.createBufferSource(), g = gain(0), tt = t + i * gap;
          src.buffer = s.buf; src.playbackRate.value = s.rate; transpose.connect(src.detune);
          g.gain.setValueAtTime(vel * (up ? 0.7 : 1) / Math.sqrt(order.length), tt); g.gain.setTargetAtTime(0, tt + dur, 0.045);
          src.connect(g).connect(decks[d | 0].guitarBody); src.start(tt); src.stop(tt + dur + 0.35);
        });
      },

      // ---------- 8. sax: buzzy + hollow tones through "mouth shaped" filters, scooping up into each note ----------
      sax(t, midi, dur, vel, d) {
        const f = mtof(midi), end = t + dur + 0.2, mix = gain(0.5), out = gain(0);
        const o1 = osc('sawtooth', f, t, end, true), o2 = osc('square', f, t, end, true);
        const lfo = osc('sine', 5.2, t, end), depth = gain(0);
        depth.gain.setValueAtTime(0, t + 0.18); depth.gain.linearRampToValueAtTime(15, t + 0.6); lfo.connect(depth);
        for (const o of [o1, o2]) { o.detune.setValueAtTime(-70, t); o.detune.linearRampToValueAtTime(0, t + 0.06); depth.connect(o.detune); }
        const o2g = gain(0.4); o1.connect(mix); o2.connect(o2g).connect(mix);
        const body = filter('lowpass', 1700), f1 = filter('bandpass', 650, 3), f2 = filter('bandpass', 1500, 4), f1g = gain(1.4), f2g = gain(0.9);
        mix.connect(body).connect(out); mix.connect(f1).connect(f1g).connect(out); mix.connect(f2).connect(f2g).connect(out);
        const breath = gain(0);                                          // breath: a puff of air as the note starts, then a little all the way through
        breath.gain.setValueAtTime(0.11, t); breath.gain.setTargetAtTime(0.04, t + 0.02, 0.07);
        noise(t, dur + 0.15).connect(filter('bandpass', 3000, 1)).connect(breath).connect(out);
        out.gain.setValueAtTime(0.0001, t); out.gain.exponentialRampToValueAtTime(vel, t + 0.035);
        out.gain.setValueAtTime(vel, t + Math.max(dur, 0.05)); out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.12);
        out.connect(decks[d | 0].input.sax);
      },

      // ---------- 9. sparkles: bell "ting" (one tone wobbling another very fast = a metallic ring) ----------
      // With stereo on, every other note comes from the other side.
      bell(t, midi, vel, d) {
        const D = decks[d | 0], f = mtof(midi), c = osc('sine', f, t, t + 1.1, true), m = osc('sine', f * 2.76, t, t + 1.1, true), idx = gain(0), g = gain();
        idx.gain.setValueAtTime(f * 1.4, t); idx.gain.exponentialRampToValueAtTime(1, t + 0.15);
        m.connect(idx).connect(c.frequency); hit(g, t, 0.002, vel, 0.4); c.connect(g).connect(D.bellOut[D.bellTurn ^= 1]);   // a short, bright ding (rang 0.95 s, shine 0.35 s, until 2026-12-10)
      },

      // ---------- 10. keys: electric piano. The band plays chord stabs with it; you play it live. ----------
      keys(t, notes, dur, vel, d) { for (const m of notes) epVoice(decks[d | 0].keysWarm, m, vel / Math.sqrt(notes.length) * 1.3, t, true).release(t + dur); },

      // Your live piano. Notes ring while held; the sustain pedal keeps them ringing after you let go.
      pianoOn(midi, vel, t) {
        t = t === undefined ? ctx.currentTime : t;
        if (voices.has(midi)) voices.get(midi).release(t);
        if (voices.size >= MAX_PIANO_VOICES) { const oldest = voices.keys().next().value; voices.get(oldest).release(t); voices.delete(oldest); }
        held.delete(midi); voices.set(midi, epVoice(pianoWarm, midi, vel === undefined ? 0.8 : vel, t, false));
        talkover(t);
      },
      pianoOff(midi, t) {
        t = t === undefined ? ctx.currentTime : t;
        if (!voices.has(midi)) return;
        if (sustain) { held.add(midi); return; }
        voices.get(midi).release(t); voices.delete(midi);
        talkover(t);
      },
      setSustain(on) { sustain = on; if (!on) { for (const m of held) { if (voices.has(m)) { voices.get(m).release(ctx.currentTime); voices.delete(m); } } held.clear(); talkover(ctx.currentTime); } },
      setPianoVolume(v) { asked.pianoVolume = v; pianoVolume.gain.setTargetAtTime(v, ctx.currentTime, 0.03); },
      // Talkover: how far the band dips while you play (1 = not at all, 0.6 = about 4 dB down). See `talk`.
      setTalkover(depth) { asked.talkover = talkDepth = Math.max(0, Math.min(1, +depth)); talkover(ctx.currentTime); },
      talkGain: () => talk.gain.value,

      // ---------- mixing controls ----------
      setFader(name, v) { asked.faders[name] = v; fader[name].gain.setTargetAtTime(v, ctx.currentTime, 0.03); },              // your fader
      setSection(name, level, t, seconds, d) { decks[d | 0].section[name].gain.setTargetAtTime(level, Math.max(t, 0), Math.max(seconds, 0.01) / 3); },   // the song's own fades
      setBlend(name, v, t, glide, d) { decks[d | 0].blend[name].gain.setTargetAtTime(v, Math.max(t, 0), Math.max(glide, 0.003)); },                         // the song-to-song fade (0..1)
      // Echo: feed `groups` (e.g. { tune: 1, drums: 0.8 }) into the echo from tOpen to tClose. The repeats come
      // three sixteenth-notes apart (off the beat, so they never land on the next song's first kick).
      echoThrow(groups, tOpen, tClose, sixteenth) {
        tOpen = Math.max(tOpen, 0); if (tClose - tOpen < 0.03) return;
        const old = echoLines[echoLine]; echoLine = 1 - echoLine; const line = echoLines[echoLine];
        old.inp.gain.setValueAtTime(0, tOpen); line.inp.gain.setValueAtTime(1, tOpen);
        line.delay.delayTime.setValueAtTime(Math.min(1, 3 * sixteenth), tOpen);
        for (const g in groups) {
          const p = echoSend[g].gain;
          p.setValueAtTime(0, tOpen); p.linearRampToValueAtTime(groups[g], tOpen + 0.01);
          p.setValueAtTime(groups[g], tClose - 0.01); p.linearRampToValueAtTime(0, tClose);
        }
      },
      // Blend filter: move one deck's chords-and-leads ('tune') or light-drums ('drums') filter to hz.
      setFilter(d, group, hz, t, glide) { const D = decks[d | 0]; for (const name in D.filter) if (ECHO_GROUP[name] === group) D.filter[name].frequency.setTargetAtTime(hz, Math.max(t, 0), Math.max(glide, 0.003)); },
      // Wash: how much of one deck (0..1) is pushed into the room echo.
      setWash(d, v, t, glide) { decks[d | 0].wash.gain.setTargetAtTime(v * WASH_LEVEL, Math.max(t, 0), Math.max(glide, 0.003)); },
      // Forget any echo that is booked, close the sends and open the filters (Stop, loading a song, or after an error).
      fxReset() {
        const now = ctx.currentTime;
        for (const g in echoSend) { echoSend[g].gain.cancelScheduledValues(0); echoSend[g].gain.setValueAtTime(0, now); }
        for (const D of decks) {
          D.wash.gain.cancelScheduledValues(0); D.wash.gain.setValueAtTime(0, now);
          for (const name in D.filter) { const f = D.filter[name].frequency; f.cancelScheduledValues(0); f.setValueAtTime(FILTER_OPEN[ECHO_GROUP[name]], now); }
        }
      },
      setKeyCents(cents, t) { transpose.offset.setValueAtTime(cents, t); },
      setVolume(v) { asked.volume = v; master.gain.setTargetAtTime(VOLUME * v, ctx.currentTime, 0.03); },

      // ---------- Tone and Room (DJ deck) ----------
      // Tone: bright -1 (dull) .. 0 (as made) .. +1 (bright). Up to 9 dB more treble, or 18 dB less.
      setTone(name, bright) {
        if (!fader[name]) return;
        const b = clamp(bright, -1, 1, 0); asked.tone[name] = b;
        if (b === 0 && !tone[name]) return;                     // untouched stays untouched: no filter at all
        toneNode(name).gain.setTargetAtTime(b > 0 ? b * 9 : b * 18, ctx.currentTime, 0.03);
      },
      // Room: x times the layer's usual room echo (0 = dry, 1 = as made, 2 = twice as much). Kick and bass have none.
      setRoom(name, x) {
        if (!fader[name]) return;
        const v = clamp(x, 0, 2, 1); asked.room[name] = v;
        if (sends[name]) sends[name].gain.setTargetAtTime(REVERB[name] * v, ctx.currentTime, 0.03);
      },

      // ---------- extra instruments ----------
      addExtra(id, recipe) {
        if (extras[id]) { band.setExtra(id, recipe); return; }
        // input -> ride (the mixer's fade in / fade out) -> fad (your volume slider) -> the kick's ducking.
        // ride and fad are separate, so a fade never moves your slider and your slider never cuts a fade short.
        const r = cleanRecipe(recipe), input = gain(r.level * EXTRA_LEVEL), ride = gain(1), fad = gain(1), room = gain(r.room);
        input.connect(ride).connect(fad).connect(duck); fad.connect(room).connect(reverb);
        extras[id] = { recipe: r, input, ride, fad, room, fader: 1, rideTo: 1 };
      },
      // The mixer's fade for one extra: hold v0 at t0, then slide in a straight line to v1 at t1 (the mixer calls this
      // once per bar with points on an equal-power curve). Without t0 / t1 it jumps there at once.
      setExtraRide(id, v1, t0, t1, v0) {
        const x = extras[id]; if (!x) return;
        const g = x.ride.gain, a = isFinite(t0) ? Math.max(t0, ctx.currentTime) : ctx.currentTime;
        v1 = clamp(v1, 0, 1, 1); x.rideTo = v1;
        if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(a); else g.cancelScheduledValues(a);
        if (isFinite(v0)) g.setValueAtTime(clamp(v0, 0, 1, 1), a);
        if (isFinite(t1) && t1 > a) g.linearRampToValueAtTime(v1, t1); else g.setValueAtTime(v1, a);
      },
      removeExtra(id) {
        const x = extras[id]; if (!x) return;
        x.fad.gain.setTargetAtTime(0, ctx.currentTime, 0.02);  // fade out quickly, then unplug
        setTimeout(() => { try { x.input.disconnect(); x.ride.disconnect(); x.fad.disconnect(); x.room.disconnect(); } catch (e) { /* already gone */ } }, 300);
        delete extras[id];
      },
      setExtra(id, recipe) {                                     // a live tweak to its sound (lands on the next note)
        const x = extras[id]; if (!x) return;
        x.recipe = cleanRecipe(Object.assign({}, x.recipe, recipe));
        x.input.gain.setTargetAtTime(x.recipe.level * EXTRA_LEVEL, ctx.currentTime, 0.03);
        x.room.gain.setTargetAtTime(x.recipe.room, ctx.currentTime, 0.03);
      },
      setExtraFader(id, v) { const x = extras[id]; if (!x) return; x.fader = clamp(v, 0, 1.5, 1); x.fad.gain.setTargetAtTime(x.fader, ctx.currentTime, 0.03); },
      // One note. midi = null for drums; otherwise "written in C" like the other tuned layers (it follows the
      // transpose dial). dur in seconds. Returns the note it played before transposing (midi with the octave), or null.
      playExtra(id, t, midi, dur, vel) {
        const x = extras[id]; if (!x) return null;
        const r = x.recipe, pitched = midi !== null && midi !== undefined && isFinite(midi);
        const note = pitched ? midi + 12 * r.octave : null, f = pitched ? mtof(note) : r.freq;
        vel = clamp(vel, 0, 1.5, 0.8); dur = clamp(dur, 0.02, 8, 0.2);
        const end = t + (r.hold ? dur : 0) + r.attack + r.decay + 0.05;
        const lp = filter('lowpass', 200 * Math.pow(100, r.bright), 0.7), env = gain(0);
        env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(Math.max(vel, 0.0002), t + r.attack);
        if (r.hold) env.gain.setValueAtTime(Math.max(vel, 0.0002), t + Math.max(dur, r.attack));
        env.gain.setTargetAtTime(0, r.hold ? t + Math.max(dur, r.attack) : t + r.attack, r.decay / 4);
        lp.connect(env).connect(x.input);
        if (r.wave === 'noise') { noise(t, end - t).connect(lp); return note; }
        if (r.noise > 0) {                                       // breath: band-passed hiss under the tone, through the same envelope
          const air = gain(r.noise * 0.6); noise(t, end - t).connect(filter('bandpass', r.noiseFreq, 1.2)).connect(air).connect(env);
        }
        let vib = null;                                          // vibrato: one slow wave for the whole stack, moving every tone's detune
        if (r.vibRate > 0 && r.vibDepth > 0) {
          vib = gain(0); vib.gain.setValueAtTime(0, t); vib.gain.linearRampToValueAtTime(r.vibDepth, t + Math.max(0.02, r.attack * 2));
          osc('sine', r.vibRate, t, end, false).connect(vib);
        }
        const n = 1 + Math.round(r.width * 6), per = 1 / Math.sqrt(n), mix = gain(per);
        for (let i = 0; i < n; i++) {                            // the stack: spread evenly up to 25 cents each side
          const cents = n === 1 ? 0 : (i / (n - 1) * 2 - 1) * 25 * r.width;
          const o = osc(r.wave, f * Math.pow(2, cents / 1200), t, end, pitched);
          if (r.pitchDrop > 1) { o.frequency.setValueAtTime(f * r.pitchDrop * Math.pow(2, cents / 1200), t); o.frequency.exponentialRampToValueAtTime(f * Math.pow(2, cents / 1200), t + 0.04); }
          else if (r.scoop > 0) { o.frequency.setValueAtTime(f * Math.pow(2, cents / 1200 - r.scoop / 12), t); o.frequency.exponentialRampToValueAtTime(f * Math.pow(2, cents / 1200), t + 0.08); }
          if (vib) vib.connect(o.detune);
          if (r.fm > 0) { const m = osc('sine', f * r.ratio, t, end, pitched), idx = gain(0); idx.gain.setValueAtTime(f * r.fm, t); idx.gain.exponentialRampToValueAtTime(Math.max(1, f * r.fm * r.fmHold), t + 0.25); m.connect(idx).connect(o.frequency); }
          o.connect(mix);
          if (r.pair > 0) osc(r.wave, f * r.pair, t, end, pitched).connect(mix);
        }
        mix.connect(lp); return note;
      },

      // Everything as it was last asked for (volumes glide toward their setting, so this is not the live value).
      snapshot() {
        const out = { volume: asked.volume, pianoVolume: asked.pianoVolume, talkover: asked.talkover, sustain, faders: Object.assign({}, asked.faders), tone: Object.assign({}, asked.tone), room: Object.assign({}, asked.room), extras: {} };
        for (const id in extras) out.extras[id] = { fader: extras[id].fader, ride: extras[id].rideTo, recipe: Object.assign({}, extras[id].recipe) };
        // live = the values really on the volume knobs right now (they glide toward what was asked).
        // room is the send's own volume (the layer's usual amount times Room; roomBase = the usual amount).
        const live = { volume: master.gain.value / VOLUME, faders: {}, tone: {}, room: {}, roomBase: {}, extras: {} };
        for (const name of LAYERS) {
          live.faders[name] = fader[name].gain.value; live.tone[name] = tone[name] ? tone[name].gain.value : 0;
          live.room[name] = sends[name] ? sends[name].gain.value : null; live.roomBase[name] = REVERB[name] || 0;
        }
        for (const id in extras) live.extras[id] = { fader: extras[id].fad.gain.value, ride: extras[id].ride.gain.value };
        out.live = live; out.roomLayers = LAYERS.filter((n) => sends[n]);
        return out;
      },
    };

    // One electric piano note: a pure tone, made brighter at the start by a second tone wobbling it (the "bark"),
    // plus a tiny high "tine" ping. Hit harder and both grow faster than the note itself (squared), so a hard hit
    // barks and a soft one stays round, like the real thing. Returns a handle so the note can be let go later.
    const voices = new Map(), held = new Set(); let sustain = false;
    // Talkover: down within about 30 ms of your first note; 0.4 s after the last one stops ringing (pedal included)
    // the band swells back over about 0.3 s. Only earlier plans are cancelled, so a dip in progress just carries on.
    let talkUsed = false;
    function talkover(t) {
      if (talkDepth === 1 && !talkUsed) return;          // never asked for: leave the knob untouched
      talkUsed = true; const g = talk.gain; g.cancelScheduledValues(t);
      if (voices.size) g.setTargetAtTime(talkDepth, t, 0.01); else g.setTargetAtTime(1, t + 0.4, 0.1);
    }
    function epVoice(dest, midi, vel, t, pitched) {
      const f = mtof(midi), far = t + 30;
      const car = osc('sine', f, t, far, pitched), mod = osc('sine', f, t, far, pitched), idx = gain(0), g = gain(0);
      idx.gain.setValueAtTime(f * (0.3 + 3.2 * Math.min(vel * vel, 1)), t); idx.gain.exponentialRampToValueAtTime(f * 0.25, t + 0.3);
      mod.connect(idx).connect(car.frequency);
      const tine = osc('sine', f * 4, t, t + 0.3, pitched), tg = gain(); hit(tg, t, 0.002, vel * (0.07 + 0.08 * Math.min(vel, 1)), 0.14); tine.connect(tg).connect(g);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel, t + 0.005);
      g.gain.setTargetAtTime(vel * 0.3, t + 0.005, 0.6);            // slowly settles, like a real struck note
      car.connect(g).connect(dest);
      return { release(at) { g.gain.setTargetAtTime(0, at, 0.07); for (const o of [car, mod]) { try { o.stop(at + 0.6); } catch (e) { /* already stopped */ } } } };
    }

    return band;
  }

  global.Band = { FILTER_OPEN, createBand, LAYERS, LAYER_LABELS, mtof };
})(typeof window !== 'undefined' ? window : globalThis);
