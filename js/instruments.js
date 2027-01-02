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
  // The eight drum pads of a MIDI keyboard, in order: pad 1 first. play = 'kick', 'clap', 'hat' or a percussion voice.
  const PADS = [
    { name: 'Kick', play: 'kick' }, { name: 'Clap', play: 'clap' }, { name: 'Closed hat', play: 'hat' }, { name: 'Open hat', play: 'hat', open: true },
    { name: 'Low conga', play: 'congaLo' }, { name: 'High conga', play: 'congaHi' }, { name: 'Cowbell', play: 'cowbell' }, { name: 'Low tom', play: 'tomLo' },
  ];
  // How much louder a pad is than the same drum's LEVEL in the band (the pads skip the master chain, which turns the
  // band up). Set by measuring, 2026-12-25: a hard kick peaks about 0.53, the other drums 0.16 to 0.40, a piano note 0.16.
  const PAD_LEVEL = { kick: 1.5, drums: 5.5, clap: 7, hats: 6 };
  // What the piano keys can play (band.setLive), in the order the page shows them.
  //   shift  piano keys added to the key you press, so 25 keys land where that instrument lives
  //   mono   one note at a time: a second key slides there, letting go slides back
  //   layer  the band's own copy, which the page quiets while you play yours
  //   level  loudness into the piano's path; dry = straight to the middle, with almost no room (low notes smear otherwise)
  //   body / bright  where the page's Body and Brightness sliders act, in Hz; start = it has a Start slider
  const LIVE = {
    piano: { label: 'Piano', shift: 0, body: 250, bright: 700 },
    sax: { label: 'Sax', shift: 0, mono: true, layer: 'sax', level: 1.05, body: 400, bright: 1200, start: true },
    bass: { label: 'Bass', shift: -24, mono: true, layer: 'bass', level: 1, dry: true, body: 110, bright: 350, start: true },
    kick: { label: 'Kick', shift: -24, level: 2.2, dry: true, body: 90, bright: 700 },
  };
  // How far the sliders reach: Body (thin / full) and Brightness in dB; Loudness as a multiplier (it comes after the soft
  // clip, so it makes chords louder, not crunchier). Set by measuring, 2026-12-25: with every slider up, a hard chord
  // pushes the band down less than 1 dB; at full 12 and 1.5 it was 1.7.
  const TUNE = { thin: 12, full: 7, bright: 14, dark: 26, quiet: 0.4, loud: 1.4 }, ROOM_DRY = 0.03, ROOM_TOP = 10;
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
    pianohouse: { hz: 51, tail: 0.042, knock: 0.45, thump: 0.42, bite: 1.2, click: 0.9, bassBite: 3, biteEven: 0.6, punch: 1.1, depth: 0.5, release: 0.06 },
    progressive: { hz: 50, tail: 0.045, knock: 0.5, thump: 0.45, bite: 1.15, click: 1.0, bassBite: 1.75, punch: 1.14, depth: 0.32, release: 0.09, lead: true },   // the deepest pump; lead: the lead breathes with it too
  };
  // The listener's own drum (2026-12-25, js/drum-knobs.js; set on drums.html). A band takes it as it is built. With none saved,
  // `dr` is null and every line below that asks for it is skipped: the band is wired and played exactly as before.
  // Four styles already hit the kick or clap harder, so the added layers come in lower there and the band keeps its headroom.
  // Piano house and Progressive (2026-12-25): the Heavy drum peaked at 1.41 and 1.6 without this, 0.87 and 0.84 with it.
  const ADDED_EASE = { amapiano: 0.3, club: 0.5, pianohouse: 0.3, progressive: 0.3 };
  // Making room (2026-12-26). The band peaks under 1.0 by itself, but a heavy drum plus four added instruments reached 1.38 before
  // the limiter (and four added instruments alone 1.08), so the limiter had to squash the whole song. The more is added, the more
  // the whole band steps down, the balance inside it unchanged: Heavy 0.9 dB, each added instrument 0.2 dB, all of it 1.9 dB.
  // That leaves a rare song whose log drum, kick and bells land on one instant (Amapiano song 5: 1.08), so while anything is added
  // a soft ceiling rounds off what is left above `knee`; it can never pass `top`. Nothing added = 1 and no ceiling: exactly as before.
  // Checked in test/drum-knobs-check.js.
  const MAKE_ROOM = { drum: 0.1, extra: 0.025, most: 4, knee: 0.85, top: 0.98 };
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
  const PIANO_ROOM = 0.22;   // how much of your piano goes to the room echo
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
    const dr = opts.drums !== undefined ? opts.drums : global.DrumKnobs ? global.DrumKnobs.forBand() : null;   // your drum, or null for the drum as made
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
    const duckMusic = dr ? ctx.createGain() : duck, duckLow = dr ? ctx.createGain() : duck;   // your drum: chords + room, and bass, each with a dip of its own; added instruments stay on `duck`
    if (dr) { duckMusic.connect(musicBus); duckLow.connect(musicBus); }
    let roof = null;                                // the soft ceiling, wired in only while something is added
    const makeRoom = () => {                        // musicBus carries the whole band and the added instruments, not your live keys or pads
      const n = Math.min(MAKE_ROOM.most, Object.keys(extras).length), load = dr ? dr.load : 0, to = 1 - MAKE_ROOM.drum * load - MAKE_ROOM.extra * n, t = ctx.currentTime;
      if (t > 0) musicBus.gain.setTargetAtTime(to, t, 0.1); else musicBus.gain.value = to;      // gliding, so nobody hears a step
      if ((n > 0 || load > 0) === !!roof) return;
      musicBus.disconnect();
      if (roof) { roof.disconnect(); roof = null; musicBus.connect(fxInsert); return; }
      const half = ctx.createGain(), size = 4097, curve = new Float32Array(size); half.gain.value = 0.5; roof = ctx.createWaveShaper();   // the curve covers -2 to +2
      for (let i = 0; i < size; i++) curve[i] = softClip((i / (size - 1) * 2 - 1) * 2, MAKE_ROOM.knee, MAKE_ROOM.top);
      roof.curve = curve; musicBus.connect(half).connect(roof).connect(fxInsert);
    };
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
    const reverbOut = ctx.createGain(); reverbOut.gain.value = 0.55; reverb.connect(reverbOut).connect(duckMusic);   // the room echo pumps with the kick too

    // One shared "transpose" dial, in cents (100 cents = one piano key). Every pitched band sound listens to it,
    // so changing key moves the whole band together.
    const transpose = ctx.createConstantSource(); transpose.offset.value = 0; transpose.start();

    // Two "decks". During a blend the old song plays on one deck and the new song on the other, so the same
    // instrument can fade out of one song while it fades into the next. Per deck, each layer goes through:
    //   input (the layer's level) -> section (the song's own fades) -> blend (the song-to-song fade)
    // and both decks share your one fader per layer.
    const roomOf = (name) => (dr && ECHO_GROUP[name] === 'drums' ? dr.room : 1);   // your drum's Room knob: the four drum layers
    const stages = {}, fader = {}, sends = {}, decks = [{ input: {}, section: {}, blend: {}, filter: {} }, { input: {}, section: {}, blend: {}, filter: {} }];
    const kickMade = (style) => Object.assign({}, KICK, DUCK, STYLE_KICK[style] || {}, { hold: KICK.hold, ease: ADDED_EASE[style] || 1 });   // hold is said again because the pump (DUCK) has a `hold` of its own, which must not cut the boom short
    // Your own kick (the Mixer's Tune panel): seven more sliders, each -1..1, 0 = as made. They lean the style's own kick, so every
    // style keeps its character. `keys` = the kick you play, `song` = the band's. Nothing set = the very same numbers as before.
    const KICK_MORE = ['pump', 'length', 'fall', 'pitch', 'knock', 'click', 'grit'], myKick = { keys: null, song: null };
    const readKick = (want) => { const m = {}; for (const n of KICK_MORE) m[n] = clamp(want && want[n], -1, 1, 0); return KICK_MORE.some((n) => m[n]) ? m : null; };
    function shapeKick(K, m) {
      if (!m) return K;
      const lean = (x, lo, now, hi) => (x < 0 ? now + (lo - now) * -x : now + (hi - now) * x), hold = lean(m.length, 0.05, K.hold, 0.27);
      const hz = K.hz * Math.pow(2, m.pitch * 5 / 12);                                          // up to 5 notes lower or higher
      return Object.assign({}, K, {
        depth: lean(m.pump, 1, K.depth, 0.12), lead: m.pump <= -0.5 ? false : K.lead,               // how far the bass and chords dip on each kick; 1 = not at all
        hold, gate: hold + (K.gate - K.hold), tail: K.tail * lean(m.length, 0.45, 1, 1.4), hz,
        dive: lean(m.fall, hz * 1.2, K.dive * hz / K.hz, 420),                                      // where the note starts its fall from
        knock: K.knock * lean(m.knock, 0, 1, 3), thump: K.thump * lean(m.knock, 0, 1, 2.5), click: K.click * lean(m.click, 0, 1, 3), bite: K.bite * lean(m.grit, 0, 1, 2.5),
      });
    }
    const kickFor = (style) => shapeKick(kickMade(style), myKick.keys);                           // the kick your keys play (see kickNote)
    for (const D of decks) { D.style = null; D.kick = kickMade(null); D.trim = 1; D.level = {}; }
    // Wash: one extra send per deck into the room echo, normally shut. A Wash opens it on the song that is leaving.
    for (const D of decks) { D.wash = ctx.createGain(); D.wash.gain.value = 0; D.wash.connect(reverb); }
    for (const name of LAYERS) {
      const fad = ctx.createGain(); fad.connect(stereoStage(name, DUCKED[name] ? (name === 'bass' ? duckLow : duckMusic) : musicBus));   // your fader -> its place left to right -> mix
      if (REVERB[name]) { const send = ctx.createGain(); send.gain.value = REVERB[name] * roomOf(name); fad.connect(send).connect(reverb); sends[name] = send; }   // kept so Room can turn it (keeping it changes nothing)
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
    const pianoBus = ctx.createGain(); pianoBus.gain.value = PIANO_LEVEL; const liveWide = ctx.createGain(), liveDry = ctx.createGain(); liveDry.gain.value = 0;
    pianoBus.connect(liveWide).connect(stereoStage('piano', pianoOut)); pianoBus.connect(liveDry).connect(pianoOut);   // the same slow sway and chorus as the band's keys; bass and kick go straight through (band.setLive)
    const pianoWarm = filter('peaking', 200, 0.8); pianoWarm.gain.value = 2;                     // and the same warm body
    const liveIn = ctx.createGain(), liveMix = ctx.createGain(); pianoWarm.connect(liveIn); liveIn.connect(liveMix).connect(pianoBus);                       // every sound your keys can play meets here, so all of them get the piano's effects
    const pianoSend = ctx.createGain(); pianoSend.gain.value = PIANO_ROOM; pianoBus.connect(pianoSend).connect(reverb);
    // Pitch strip: bends every ringing piano note, in cents (100 = one piano key). 0 = no bend.
    const bendSource = ctx.createConstantSource(), pianoBend = ctx.createGain(); bendSource.offset.value = 0; bendSource.start(); bendSource.connect(pianoBend);   // your vibrato (setFeel) joins in at pianoBend
    let pianoTone = null, roomX = 1;                   // the piano's brightness filter, wired in the first time it is used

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
      const moving = [];                                         // [dial, its value with the wobble on, and with it off], for steady()
      if (sway) { const o = lfo(SWAY_HZ), a = gain(sway * dry), b = gain(-sway * dry); o.connect(a).connect(l.gain); o.connect(b).connect(r.gain); moving.push([a.gain, sway * dry, 0], [b.gain, -sway * dry, 0]); }
      if (ch) {
        const o = lfo(0.6);
        [[0.012, 0.002, 0], [0.017, -0.002, 1]].forEach(([at, depth, side]) => {
          const dl = ctx.createDelay(0.05); dl.delayTime.value = at; o.connect(gain(depth)).connect(dl.delayTime);
          const copy = gain(ch); inp.connect(dl).connect(copy).connect(merge, 0, side); moving.push([copy.gain, ch, 0]);
        });
        moving.push([l.gain, (1 - p) * dry, 1 - p], [r.gain, (1 + p) * dry, 1 + p]);
      }
      if (moving.length) stages[name] = { moving, still: false, until: -1 };
      return inp;
    }
    // The bright piano and the saws must hold still: through the sway and the chorus above (made for the soft electric piano)
    // they wobble, in opposite directions in each ear (2026-12-25, listener on headphones). So a note of a brighter style
    // switches both off for its layer; the older sound's next note switches them on again, once 4 seconds have passed
    // without one (in a blend, steady wins). A song in an older style never touches this.
    function steady(name, D, t) {
      const S = stages[name]; if (!S) return;
      if (D.bright) S.until = t + 4; else if (!S.still || t < S.until) return;
      if (S.still === !!D.bright) return;
      S.still = !!D.bright; for (const [dial, on, off] of S.moving) dial.setTargetAtTime(S.still ? off : on, t, 0.02);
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
    // Your drum: the low body beneath a hand drum: its pitch, how long it rings and how loud (small bright sounds get none).
    const fat = dr ? 0.45 : 0;
    const UNDER = { tapLo: [104, 0.45, 1], congaLo: [104, 0.5, 1], tomLo: [92, 0.6, 0.7], tomFloor: [78, 0.7, 0.7], tapHi: [156, 0.26, 0.5], congaHi: [156, 0.3, 0.55], slap: [138, 0.22, 0.55], bongoLo: [156, 0.22, 0.4] };
    function lowBody(t, voice, vel, d) {
      const u = UNDER[voice], D = deckOf(d); if (!u) return;
      skin(D.under, t, u[0], 1.12, 0.02, vel * u[2] * dr.hand.under, u[1]);
      burst(D.under, t, vel * u[2] * dr.hand.under * 0.35, 0.03, 'lowpass', 500, 0.7);     // the palm on the skin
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
    const fatCurve = new Float32Array(2049);    // your drum: rounds the hand drums off, so they are denser for the same peak
    if (fat) for (let i = 0; i < 2049; i++) fatCurve[i] = Math.tanh((i / 1024 - 1) * 4 * fat) / fat / 4;
    // The drums' own filters, for one deck D: each drum sound -> its filter -> D.input[layer].
    function drumFilters(D) {
      D.hand = D.input.drums;
      if (fat) {
        D.hand = gain(0.25); const sh = ctx.createWaveShaper(); sh.curve = fatCurve; D.hand.connect(sh); D.handFat = gain(4 * dr.hand.mix); sh.connect(D.handFat).connect(D.input.drums); D.handDry = gain(4 * (1 - dr.hand.mix)); D.hand.connect(D.handDry).connect(D.input.drums);
        D.under = gain(); D.under.connect(D.hand); D.clapLow = gain(); D.clapLow.connect(D.input.clap);
      }
      D.shakerHP = filter('highpass', 6200); D.shakerHP.connect(D.input.shaker);
      D.hatHP = filter('highpass', 8800); D.hatHP.connect(D.input.hats);
      D.openHatBP = filter('bandpass', 9500, 0.7); D.openHatBP.connect(D.input.hats);
      D.clapBP = filter('bandpass', 1450, 0.9); D.clapBP.connect(D.input.clap);
      D.slapBP = filter('bandpass', 2600, 1.2); D.slapBP.connect(D.hand);
      D.kickDrive = ctx.createWaveShaper(); D.kickDrive.curve = kickCurve; D.kickDrive.connect(D.input.kick);   // inputs past 1 are flattened at 1: the body and knock together are kept under it
      D.kickClick = filter('bandpass', 3200, 0.8); D.kickClick.connect(D.input.kick);
      D.kickBite = filter('highpass', 250, 0.7); D.kickBite.connect(filter('highpass', 250, 0.7)).connect((D.biteLP = filter('lowpass', dr ? dr.biteTop : 3000, 0.7))).connect(gain(0.25)).connect(D.kickRound = ctx.createWaveShaper()).connect(gain(4)).connect(D.input.kick); D.kickRound.curve = roundCurve;
    }
    for (const D of decks) {
      drumFilters(D);
      // guitar "body": trims the boom, lifts the shimmer that makes it ring like a bell
      D.guitarBody = filter('highpass', 110); const shine = filter('peaking', 2800, 0.9); shine.gain.value = 5;
      D.guitarBody.connect(shine).connect(D.input.guitar);
      // gentle overdrive on the bass and the kick: adds overtones, which is what small speakers can actually play
      D.bassDrive = ctx.createWaveShaper(); D.bassDrive.curve = bassCurve; D.bassDrive.connect(D.input.bass);
      // bass "growl": a buzzy copy of each bass note an octave up, kept to 150-520 Hz, so the bass is heard as well as felt
      D.growl = filter('lowpass', 800, 0.7); D.growl.connect(filter('highpass', 150, 0.7)).connect(D.input.bass);
      // "bite": a hard-overdriven copy of the kick's boom and of each bass note with everything under 250 Hz taken
      // out. What is left are their overtones at 250-2500 Hz, the only part a phone or laptop speaker can play
      // (they cannot play 50 Hz at all). Your brain fills in the missing low note. On big speakers it sits under the boom.
      D.bassBite = filter('highpass', 220, 0.7); D.bassBite.connect(filter('highpass', 220, 0.7)).connect(filter('lowpass', 1200, 0.7)).connect(gain(0.25)).connect(D.biteRound = ctx.createWaveShaper()).connect(gain(4)).connect(D.input.bass); D.biteRound.curve = roundCurve;
      // electric piano "body": a gentle lift around 200 Hz, so the chords sound warm rather than thin
      D.leadPump = gain(1); D.leadPump.connect(D.input.pluck);            // the saw lead goes through here, so it can dip with the kick (STYLE_KICK lead)
      D.keysWarm = filter('peaking', 200, 0.8); D.keysWarm.gain.value = 2; D.keysWarm.connect(D.input.keys);
      // stereo inside the layer: strings as two players each side, sparkles swapping sides (see stereoStage)
      D.strings = W ? spreadStage(D.input.strings) : D.input.strings;
      D.bellOut = W ? sidePair(D.input.bells, BELL_SIDE) : [D.input.bells, D.input.bells]; D.bellTurn = 0;
    }

    // Echo for what you play (piano and pads): one delay line, fed by a send for each. Built the first time it is used.
    let liveLine = null, echoSeconds = 0.375, wobble = null;
    function liveEcho(who, from, x) {
      if (!x && !(liveLine && liveLine[who])) return;
      if (!liveLine) {
        const delay = ctx.createDelay(1.6), hp = filter('highpass', 180), soft = filter('lowpass', 4500), again = gain(0.55);
        delay.delayTime.value = echoSeconds; hp.connect(delay).connect(soft); soft.connect(again).connect(delay); soft.connect(master);
        liveLine = { hp, delay };
      }
      if (!liveLine[who]) { liveLine[who] = gain(0); from.connect(liveLine[who]).connect(liveLine.hp); }
      liveLine[who].gain.setTargetAtTime(0.85 * x, ctx.currentTime, 0.03);
    }

    // Your drum pads (band.pad): a small deck of their own with the band's drum sounds. Like your piano they skip the
    // song's fades (so a pad still sounds while the song rests its drums) and the master chain (no look-ahead, so no
    // delay), and have their own soft clip. Built on the first pad hit, so a page or a render without pads is unchanged.
    let padDeck = null, padOut = null;
    function getPadDeck() {
      if (padDeck) return padDeck;
      const bus = gain(), pre = gain(0.5), clip = ctx.createWaveShaper(), n = 2049, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) curve[i] = softClip((i / (n - 1) * 2 - 1) * 2, PIANO_CLIP.knee, PIANO_CLIP.top);
      clip.curve = curve; padOut = clip; bus.connect(pre).connect(clip).connect(master);
      padDeck = { input: {}, kick: kickMade(null), live: true };
      for (const name of ['kick', 'drums', 'clap', 'shaker', 'hats']) { padDeck.input[name] = gain(LEVEL[name] * (PAD_LEVEL[name] || 1)); padDeck.input[name].connect(bus); }
      drumFilters(padDeck);
      return padDeck;
    }
    let keyDeck = null;                                // the kick your keys play has a deck of its own too (see kickNote)
    const deckOf = (d) => (d === 'pads' ? getPadDeck() : d === 'keys' ? keyDeck : decks[d | 0]);   // where a drum plays: song deck 0 or 1, your pads, or your keys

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

    // ---------- the bright piano and the stacked saws (Piano house, Progressive) ----------
    // Both are worked out ahead of time, like the guitar string, then played faster or slower to reach the note: a stack of
    // seven saws costs one player per note instead of seven tones, which is what lets a phone keep up.
    // Piano: every few keys, a string's overtones (each a little sharper than a perfect multiple, as real strings are),
    // the high ones dying first, plus the hammer's knock.
    const grandCache = new Map(), sawCache = new Map(), GRAND = [42, 99, 3], SAW = [42, 102, 6];   // [lowest, highest, keys between two samples]
    const nearest = (midi, [lo, hi, gap]) => Math.max(lo, Math.min(hi, lo + Math.round((midi - lo) / gap) * gap));
    function level(chans, rms, over) { let e = 0; const n = Math.floor(SR * over); for (const d of chans) for (let i = 0; i < n; i++) e += d[i] * d[i]; const k = rms / Math.sqrt(e / n / chans.length); for (const d of chans) for (let i = 0; i < d.length; i++) d[i] *= k; }
    function grandString(midi) {
      if (grandCache.has(midi)) return grandCache.get(midi);
      const f = mtof(midi), len = Math.floor(SR * 2), buf = ctx.createBuffer(1, len, SR), d = buf.getChannelData(0), ring = 1.5 * Math.pow(2, (60 - midi) / 24);
      for (let n = 1; n <= 18; n++) {
        const fn = f * n * Math.sqrt(1 + 0.0004 * n * n); if (fn > Math.min(11000, SR * 0.4)) break;
        const amp = Math.pow(n, -0.85) * (0.35 + Math.abs(Math.sin(n * Math.PI * 0.13)));
        for (const [cents, share, slow] of n < 7 ? [[-0.2, 0.6, 1], [0.25, 0.4, 2.2]] : [[0, 1, 1]]) {          // two strings per key, so close that the note stays clear
          const w = 2 * Math.PI * fn * Math.pow(2, cents / 1200) / SR, k = Math.exp(-1 / (SR * slow * ring / (1 + 0.32 * (n - 1)))), a = 2 * Math.cos(w) * k, b = -k * k;
          let y1 = amp * share * Math.sin(n), y2 = amp * share * Math.sin(n - w) / k;                          // a decaying tone, two multiplications a sample
          for (let i = 0; i < len; i++) { d[i] += y1; const y = a * y1 + b * y2; y2 = y1; y1 = y; }
        }
      }
      let seed = midi * 7919 + 3, soft = 0; for (let i = 0, n = Math.floor(SR * 0.012); i < n; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; soft += 0.35 * (seed / 2147483648 - 1 - soft); d[i] += soft * 1.6 * (1 - i / n); }
      const inn = Math.floor(SR * 0.0012), fade = Math.floor(SR * 0.05); for (let i = 0; i < inn; i++) d[i] *= i / inn; for (let i = 0; i < fade; i++) d[len - 1 - i] *= i / fade;
      level([d], 0.3, 0.25); grandCache.set(midi, buf); return buf;
    }
    // Saws: seven copies up to 9 cents off the note, spread from left to right. Each fits a whole number of waves into the 2 seconds,
    // so the loop has no seam; the middle one is much the loudest, so the note holds still and the others only widen it; the corners are rounded (a "polyBLEP") so high notes do not hiss.
    function sawStack(midi) {
      if (sawCache.has(midi)) return sawCache.get(midi);
      const f = mtof(midi), len = SR * 2, buf = ctx.createBuffer(2, len, SR), L = buf.getChannelData(0), R = buf.getChannelData(1);
      [-9, -6, -3, 0, 3, 6, 9].forEach((cents, k) => {
        const dt = Math.round(f * Math.pow(2, cents / 1200) * 2) / len, side = [-0.7, 0.5, -0.3, 0, 0.3, -0.5, 0.7][k] * W, own = [0.16, 0.2, 0.24, 1.3, 0.24, 0.2, 0.16][k], l = own * (1 - side), r = own * (1 + side); let p = (k * 0.377 + 0.11) % 1;
        for (let i = 0; i < len; i++) {
          let v = 2 * p - 1; if (p < dt) { const x = p / dt; v -= x + x - x * x - 1; } else if (p > 1 - dt) { const x = (p - 1) / dt; v -= x * x + x + x + 1; }
          L[i] += v * l; R[i] += v * r; p += dt; if (p >= 1) p -= 1;
        }
      });
      level([L, R], 0.3, 1); sawCache.set(midi, buf); return buf;
    }
    const air = (dB) => { const f = filter('highshelf', 2500, 0.7); f.gain.value = dB; return f; };   // more shine above 2.5 kHz: the rest of the band is dark on purpose
    // Make one missing sample per bar while a song that needs them is playing or up next, so none is made in the middle of a chord.
    const NEEDS = { pianohouse: [[grandCache, GRAND, grandString]], progressive: [[grandCache, GRAND, grandString], [sawCache, SAW, sawStack]] };
    function warm(style) { for (const [cache, [lo, hi, gap], make] of NEEDS[style] || []) for (let m = lo + Math.floor((hi - lo) / gap / 2) * gap, k = 1; m >= lo && m <= hi; m += (k % 2 ? k : -k) * gap, k++) if (!cache.has(m)) { make(m); return; } }

    // ---------- the DJ deck's sound controls: Tone and Room per layer ----------
    // Tone: a "shelf" filter that lifts (bright > 0) or cuts (bright < 0) everything above 2.5 kHz. It is wired in
    // between the song-to-song fade and your fader, on both decks, only the FIRST time you touch Tone on that
    // layer: until then the wiring is exactly what it always was.
    const tone = {};
    function toneNode(name) {
      if (tone[name]) return tone[name];
      const f = ctx.createBiquadFilter(); f.type = 'highshelf'; f.frequency.value = 2500; f.gain.value = 0;
      for (const D of decks) { D.blend[name].disconnect(); D.blend[name].connect(f); }
      f.connect(shape[name] ? shape[name].lo : fader[name]); tone[name] = f; return f;
    }
    // Your version of a sound, worn by the song's own copy of it (band.setSongSound): the same two shelves and loudness as on
    // your keys, wired in between Tone and your fader the first time a slider leaves the middle. Until then nothing is added.
    const shape = {}, songStart = {};
    // Brightness. Up and down are not the same size: the sax, bass and kick have little treble to take away, so the dark half cuts
    // deeper and reaches down an octave (listener, 2026-12-29: "it's not really turning dark"). The piano keeps its old, even range.
    function shine(f, kind, x) {
      const deep = kind !== 'piano' && x < 0, now = ctx.currentTime;
      f.gain.setTargetAtTime((deep ? TUNE.dark : TUNE.bright) * x, now, 0.02); f.frequency.setTargetAtTime(LIVE[kind].bright * (deep ? Math.pow(2, x) : 1), now, 0.02);
    }
    function shapeNode(name) {
      if (shape[name]) return shape[name];
      const L = LIVE[name], lo = filter('lowshelf', L.body), hi = filter('highshelf', L.bright), vol = gain(1); lo.gain.value = hi.gain.value = 0;
      for (const from of tone[name] ? [tone[name]] : decks.map((D) => D.blend[name])) { from.disconnect(); from.connect(lo); }
      lo.connect(hi).connect(vol).connect(fader[name]); return shape[name] = { lo, hi, vol };
    }
    // Start on a song's note, whose length is known: softer = up to 0.18 s more, but never past 60% of the note.
    const songAttack = (name, sec, dur) => { const x = songStart[name] || 0; return !x ? sec : x < 0 ? Math.max(sec, Math.min(sec - 0.18 * x, dur * 0.6)) : sec * (1 - 0.7 * x); };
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
    //   swell     a held note starts this much softer and grows to full by two thirds of its length, 0..1 (a player leaning into it)
    // Every extra goes through the kick's ducking, like the chords.
    // Add-ons sit 5 to 9 dB under the band in a full Drop (test/selftest.html checks it). 0.06, then 0.032 after the
    // 2026-12-09 loudness chain, left them 27 to 39 dB under: in the mix nobody could hear them (0.4 on 2026-12-10, then 0.53 after a second listen).
    // 0.53 -> 0.48 the same night: on main, with the louder leads, the Drop plus its 4 loudest add-ons peaked 1.005 (limit 1.0).
    // The four quietest add-ons (flute, cowbell, piano, conga) got their own level raised to stay in the audible range.
    const EXTRA_LEVEL = 0.48, extras = {};
    if (dr) makeRoom();
    const clamp = (x, lo, hi, d) => (isFinite(x) ? Math.max(lo, Math.min(hi, +x)) : d);
    const cleanRecipe = (r) => {
      r = r || {};
      return { wave: ['sine', 'triangle', 'sawtooth', 'square', 'noise'].includes(r.wave) ? r.wave : 'sine',
        attack: clamp(r.attack, 0.001, 2, 0.005), decay: clamp(r.decay, 0.02, 4, 0.3), hold: r.hold ? 1 : 0,
        bright: clamp(r.bright, 0, 1, 0.6), width: clamp(r.width, 0, 1, 0), octave: Math.round(clamp(r.octave, -2, 2, 0)),
        room: clamp(r.room, 0, 1, 0.2), level: clamp(r.level, 0, 1, 0.5), freq: clamp(r.freq, 30, 8000, 220),
        pitchDrop: clamp(r.pitchDrop, 1, 4, 1), pair: clamp(r.pair, 0, 8, 0), fm: clamp(r.fm, 0, 20, 0), ratio: clamp(r.ratio, 0.25, 12, 1),
        vibRate: clamp(r.vibRate, 0, 40, 0), vibDepth: clamp(r.vibDepth, 0, 200, 0), noise: clamp(r.noise, 0, 1, 0), noiseFreq: clamp(r.noiseFreq, 100, 12000, 2500),
        scoop: clamp(r.scoop, 0, 12, 0), fmHold: clamp(r.fmHold, 0, 1, 0), swell: clamp(r.swell, 0, 0.9, 0) };
    };

    const band = {
      drum: dr,   // your drum, or null for the drum as made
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
        vel *= deckOf(d).kick.punch;
        const D = deckOf(d), K = dr ? Object.assign({}, D.kick, dr.kick(D.kick)) : D.kick, end = t + K.gate + 0.02, o = osc('sine', K.hz, t, end), g = gain(0), gate = gain(1);
        o.frequency.setValueAtTime(K.dive, t); o.frequency.exponentialRampToValueAtTime(K.hz * 1.15, t + 0.025); o.frequency.exponentialRampToValueAtTime(K.hz, t + 0.06);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel, t + 0.002);    // the punch
        g.gain.setTargetAtTime(vel * K.body, t + 0.002, 0.05);                                     // settles into the boom, held strong...
        g.gain.setTargetAtTime(0, t + K.hold, K.tail);                                       // ...then stops quickly: deep but tight
        gate.gain.setValueAtTime(1, t + K.gate - 0.08); gate.gain.linearRampToValueAtTime(0, t + K.gate);
        o.connect(g).connect(gate).connect(D.kickDrive);
        const bite = ctx.createWaveShaper(); bite.curve = biteCurve; gate.connect(bite).connect(gain(K.bite)).connect(D.kickBite);   // its overtones, for small speakers
        const th = osc('sine', 320, t, t + 0.1), tg = gain();                                     // the thump: 320 Hz falling to 150 Hz in 50 ms
        th.frequency.setValueAtTime(320, t); th.frequency.exponentialRampToValueAtTime(150, t + 0.05);
        hit(tg, t, 0.002, vel * K.thump, 0.07); th.connect(tg).connect(D.kickDrive);
        const k = osc('sine', 150, t, t + 0.12), kg = gain();                                     // the knock: 150 Hz falling to 95 Hz
        k.frequency.setValueAtTime(150, t); k.frequency.exponentialRampToValueAtTime(95, t + 0.04);
        hit(kg, t, 0.002, vel * K.knock, 0.08); k.connect(kg).connect(D.kickDrive);
        const click = gain(); hit(click, t, 0.001, vel * K.click, 0.02); noise(t, 0.03).connect(click).connect(D.kickClick);   // the beater's click
        if (K.sub) {
          const sub = gain(0); sub.gain.setValueAtTime(0, t); sub.gain.linearRampToValueAtTime(vel * K.sub, t + 0.03);   // the same wave as the boom, so the two always add up
          sub.gain.setValueAtTime(vel * K.sub, t + K.subHold); sub.gain.linearRampToValueAtTime(0, t + K.gate); o.connect(sub).connect(D.input.kick);
          skin(D.input.kick, t, K.hz * 2, 1.25, 0.03, vel * K.chest * K.ease, K.chestLen);
          if (K.wood) { skin(D.input.kick, t, 430, 1.15, 0.01, vel * K.wood * K.ease * 0.5, 0.045, 'triangle'); skin(D.input.kick, t, 690, 1.1, 0.008, vel * K.wood * K.ease * 0.25, 0.028); }
        }
        if (D.live) return;                                                                        // a kick from your pad does not pump the band
        // the pump: duck the bass, chords and room echo hard for a moment, then let them swell back
        duck.gain.setTargetAtTime(K.depth, t, 0.003); duck.gain.setTargetAtTime(1, t + DUCK.hold, K.release);
        if (K.lead) { D.leadPump.gain.setTargetAtTime(0.55, t, 0.003); D.leadPump.gain.setTargetAtTime(1, t + DUCK.hold, K.release * 0.7); }
        if (dr) {
          duckMusic.gain.setTargetAtTime(K.musicDip, t, 0.003); duckMusic.gain.setTargetAtTime(1, t + DUCK.hold, K.release);
          duckLow.gain.setTargetAtTime(K.lowDip, t, 0.003); duckLow.gain.setTargetAtTime(1, t + K.lowHold, K.lowRel);
          if (D.under) { D.under.gain.setTargetAtTime(0.35, t, 0.003); D.under.gain.setTargetAtTime(1, t + 0.12, 0.04); }   // the kick goes first; the low hand drums answer it
        }
      },

      // Which style a deck is playing, from time t: its own kick and pump (STYLE_KICK) and loudness (STYLE_TRIM).
      // The mixer says so at every bar line.
      setDeckStyle(d, style, t) {
        const D = decks[d | 0], trim = STYLE_TRIM[style] || 1; D.style = style; D.kick = shapeKick(kickMade(style), myKick.song); D.bright = !!NEEDS[style]; warm(style);
        if (trim !== D.trim) { D.trim = trim; for (const name of LAYERS) D.input[name].gain.setTargetAtTime(D.level[name] * trim, Math.max(t || 0, 0), 0.01); }
      },

      // ---------- 2. hand drums: high and low taps (a pitched blip plus a slap of hiss), plus the percussion kit below ----------
      tap(t, hi, vel, d) {
        if (fat) { lowBody(t, hi ? 'tapHi' : 'tapLo', vel, d); if (hi) vel *= dr.hand.high; }
        const D = deckOf(d), f = hi ? 335 : 205, o = osc('sine', f, t, t + 0.32), g = gain();
        o.frequency.setValueAtTime(f * (1 + 0.5 * (dr ? dr.hand.drop : 1)), t); o.frequency.exponentialRampToValueAtTime(f, t + 0.025);
        hit(g, t, 0.002, vel, hi ? 0.16 : 0.24); o.connect(g).connect(D.hand);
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
        const D = deckOf(d), out = D.hand, v = vel * (PERC_GAIN[voice] || 0.5) * (fat && !UNDER[voice] ? dr.hand.high : 1);
        if (fat) lowBody(t, voice, vel, d);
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
        const D = deckOf(d), g = gain(0), n = noise(t, 0.22);
        if (fat) { const c = dr.clap, low = vel * c.body * D.kick.ease; skin(D.clapLow, t, 185, 1.15, 0.015, low * 0.5, 0.11); burst(D.clapLow, t, low, 0.09, 'bandpass', 520, 0.8); vel *= c.level; }
        g.gain.setValueAtTime(vel, t); g.gain.exponentialRampToValueAtTime(vel * 0.15, t + 0.011);
        g.gain.setValueAtTime(vel * 0.9, t + 0.012); g.gain.exponentialRampToValueAtTime(vel * 0.15, t + 0.023);
        g.gain.setValueAtTime(vel * 0.8, t + 0.024); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        n.connect(g).connect(D.clapBP);
      },

      // ---------- 4. shaker and hi-hat: very high hiss, short (closed) or longer (open) ----------
      shaker(t, vel, d) { if (dr) vel *= dr.tops; const g = gain(); hit(g, t, 0.006, vel, 0.045); noise(t, 0.07).connect(g).connect(deckOf(d).shakerHP); },
      // hi-hats: closed = a tiny tick, open = a longer "tsss"
      hat(t, open, vel, d) {
        if (dr) vel *= dr.tops;
        const D = deckOf(d), g = gain();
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
          const up = songAttack('bass', 0.012, dur);
          g.gain.setValueAtTime(0.0001, t); if (up > 0.012) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * 0.9, t + up); } else g.gain.exponentialRampToValueAtTime(vel * 0.9, t + up);
          g.gain.setValueAtTime(vel * 0.9, t + Math.max(dur, 0.03)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09);
          o.connect(g);
        }
        g.connect(D.bassDrive);
        const bite = ctx.createWaveShaper(); bite.curve = biteCurve; g.connect(bite).connect(gain(D.kick.bassBite * (D.kick.biteEven ? Math.pow(10, (33 - Math.max(28, Math.min(39, midi))) * D.kick.biteEven / 20) : 1))).connect(D.bassBite);   // its overtones, for small speakers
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
        steady('pluck', decks[d | 0], t);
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
        const up = songAttack('sax', 0.035, dur);
        out.gain.setValueAtTime(0.0001, t); if (up > 0.035) { out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(vel, t + up); } else out.gain.exponentialRampToValueAtTime(vel, t + up);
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
      // notes.roll (0 to 1, set by the mixer when the Feel panel asks for it) starts them one after another: see rollGaps.
      keys(t, notes, dur, vel, d) {
        steady('keys', decks[d | 0], t);
        const late = notes.roll ? rollGaps(notes, dur, notes.roll) : null;
        notes.forEach((m, i) => epVoice(decks[d | 0].keysWarm, m, vel / Math.sqrt(notes.length) * 1.3, late ? t + late[i] : t, true, notes.mellow).release(t + dur));
      },

      // ---------- the brighter voices (the mixer plays them when a song's note names one) ----------
      // Bright house piano: harder = brighter. It rings while held and is damped when let go.
      grand(t, notes, dur, vel, d, layer) {                               // layer: whose channel it plays in (the lead's, or the keys')
        steady(layer || 'keys', decks[d | 0], t);
        const lp = filter('lowpass', 2200 + 7500 * Math.min(vel, 1.2)), out = gain(vel * 2.7 / Math.sqrt(notes.length)); lp.connect(air(5)).connect(out).connect(decks[d | 0].input[layer || 'keys']);
        const late = notes.roll ? rollGaps(notes, dur, notes.roll) : null;     // Feel: rolled chords, as in keys above
        notes.forEach((m, i) => {
          const on = late ? t + late[i] : t, at = nearest(m, GRAND), src = ctx.createBufferSource(), g = gain(1), stop = Math.min(t + dur + 0.5, t + 1.9);
          src.buffer = grandString(at); src.playbackRate.value = Math.pow(2, (m - at) / 12); transpose.connect(src.detune);
          const side = ctx.createStereoPanner(); side.pan.value = clamp((m - 66) / 60, -0.35, 0.35, 0) * W;        // low keys a little left, high keys a little right, and they stay there
          g.gain.setTargetAtTime(0, t + dur, 0.07); src.connect(g).connect(side).connect(lp); src.start(on); src.stop(stop);
        });
      },
      // Stacked saws in the channel of o.layer. o.bright 0..1 = how open the filter is; o.soft = a slow start (held chords).
      saw(t, notes, dur, vel, o, d) {
        if (o.layer !== 'strings' && o.layer !== 'sax') steady(o.layer, decks[d | 0], t);
        const D = decks[d | 0], open = 250 * Math.pow(44, clamp(o.bright, 0, 1, 0.6)), lp = filter('lowpass', open, 0.6), g = gain(0), up = o.soft ? 0.06 : 0.006, off = t + Math.max(dur, up + 0.02);
        if (!o.soft) { lp.frequency.setValueAtTime(Math.min(16000, open * 1.6), t); lp.frequency.setTargetAtTime(open, t, 0.09); }
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * (o.layer === 'pluck' ? 1.05 : 1.35) / Math.sqrt(notes.length), t + up); g.gain.setTargetAtTime(0, off, 0.05);
        for (const m of notes) {
          const at = nearest(m, SAW), src = ctx.createBufferSource(); src.buffer = sawStack(at); src.loop = true;
          src.playbackRate.value = Math.pow(2, (m - at) / 12); transpose.connect(src.detune); src.connect(lp); src.start(t, (m * 0.137) % 1.9); src.stop(off + 0.35);
        }
        lp.connect(filter('highpass', 130, 0.7)).connect(air(6)).connect(g).connect(o.layer === 'pluck' ? D.leadPump : o.layer === 'strings' ? D.input.strings : D.input[o.layer]);
      },
      // A snare for the roll into the Drop: a short drum tone and a burst of hiss that gets brighter as the roll goes on.
      snare(t, vel, bright, d) {
        const out = decks[d | 0].input.clap, b = clamp(bright, 0, 1, 0.5);
        skin(out, t, 185 + 60 * b, 1.5, 0.02, vel * 0.42, 0.09); burst(out, t, vel * 0.48, 0.11, 'bandpass', 1500 + 3500 * b, 0.6);
      },
      // One bar of a rush of noise that rises over the whole roll: `from` and `to` (0..1) say which part of the rise this is.
      riser(t, dur, vel, from, to, d) {
        const hz = (p) => 400 * Math.pow(20, p), loud = (p) => vel * 1.3 * Math.pow(10, 3 * (p - 1)), f = filter('bandpass', hz(from), 1.1), g = gain(0);
        f.frequency.setValueAtTime(hz(from), t); f.frequency.exponentialRampToValueAtTime(hz(to), t + dur);
        g.gain.setValueAtTime(loud(from), t); g.gain.exponentialRampToValueAtTime(loud(to), t + dur); g.gain.linearRampToValueAtTime(0, t + dur + 0.01);
        noise(t, dur + 0.02).connect(f).connect(g).connect(decks[d | 0].input.clap);
      },
      crash(t, vel, d) { const g = gain(); hit(g, t, 0.002, vel * 0.45, 1.8); noise(t, 1.9).connect(filter('highpass', 5200)).connect(g).connect(decks[d | 0].input.hats); },

      // Your drum pads: n = 0..7 (Band.PADS), vel 0..1. Plays now; a drum rings out by itself, so there is no "off".
      pad(n, vel, t) {
        const p = PADS[n]; if (!p) return;
        t = t === undefined ? ctx.currentTime : t; const v = vel === undefined ? 0.8 : vel;
        if (p.play === 'kick') band.kick(t, v, 'pads');
        else if (p.play === 'clap') band.clap(t, v, 'pads');
        else if (p.play === 'hat') band.hat(t, !!p.open, v, 'pads');
        else band.perc(t, p.play, v, 'pads');
      },

      // Your live piano. Notes ring while held; the sustain pedal keeps them ringing after you let go.
      pianoOn(midi, vel, t) {
        t = t === undefined ? ctx.currentTime : t;
        const v = vel === undefined ? 0.8 : vel;
        if (liveKind === 'kick') { kickNote(midi, v, t); kickRing(midi, v, t); return; }
        if (LIVE[liveKind].mono) { monoOn(midi, v, t); talkover(t); return; }
        if (voices.has(midi)) voices.get(midi).release(t);
        if (voices.size >= MAX_PIANO_VOICES) { const oldest = voices.keys().next().value; voices.get(oldest).release(t); voices.delete(oldest); }
        held.delete(midi); voices.set(midi, epVoice(pianoWarm, midi, v, t, false));
        talkover(t);
      },
      pianoOff(midi, t) {
        t = t === undefined ? ctx.currentTime : t;
        if (LIVE[liveKind].mono) { monoOff(midi, t); return; }
        if (!voices.has(midi)) return;
        if (sustain) { held.add(midi); return; }
        voices.get(midi).release(t); voices.delete(midi);
        talkover(t);
      },
      setSustain(on) { sustain = on; if (!on) { for (const m of held) { if (voices.has(m)) { voices.get(m).release(ctx.currentTime); voices.delete(m); } } held.clear(); talkover(ctx.currentTime); } },
      setPianoVolume(v) { asked.pianoVolume = v; pianoVolume.gain.setTargetAtTime(v * loudness(), ctx.currentTime, 0.03); },
      // What your keys play from now on: one of Band.LIVE. A note still held ends, so nothing sticks.
      setLive(kind) {
        if (!LIVE[kind] || kind === liveKind) return;
        const now = ctx.currentTime;
        for (const v of voices.values()) v.release(now);
        voices.clear(); held.clear(); stack.length = 0; mono = null; liveKind = kind; talkover(now);
        liveWide.gain.setTargetAtTime(LIVE[kind].dry ? 0 : 1, now, 0.005); liveDry.gain.setTargetAtTime(LIVE[kind].dry ? 1 : 0, now, 0.005);
        band.setPianoRoom(roomX); band.setPianoVolume(asked.pianoVolume); if (feelNodes) applyFeel();
      },
      live: () => liveKind,
      setLiveBass(type) { liveBass = type === 'log' ? 'log' : 'sub'; },      // the song's kind of bass; heard from the next note
      // Your own version of a sound: bright, body, loud, start, each -1..1 (0 = as made). Heard on a note already held,
      // except start. Its two filters are wired in the first time a slider leaves the middle.
      setSound(kind, want) {
        if (!LIVE[kind]) return;
        if (kind === 'kick') myKick.keys = readKick(want);
        const tw = tweaks[kind] = {}; for (const n of ['bright', 'body', 'loud', 'start']) tw[n] = clamp(want && want[n], -1, 1, 0);
        if (!tuned[kind] && (tw.bright || tw.body)) {
          const lo = filter('lowshelf', LIVE[kind].body), hi = filter('highshelf', LIVE[kind].bright), src = kind === 'piano' ? pianoWarm : liveDest(kind);
          lo.gain.value = hi.gain.value = 0; src.disconnect(); src.connect(lo).connect(hi).connect(liveIn); tuned[kind] = { lo, hi };
        }
        if (tuned[kind]) { tuned[kind].lo.gain.setTargetAtTime((tw.body < 0 ? TUNE.thin : TUNE.full) * tw.body, ctx.currentTime, 0.02); shine(tuned[kind].hi, kind, tw.bright); }
        band.setPianoVolume(asked.pianoVolume);
      },
      // The same slider positions on the song's own sax, bass or kick, so you can tune while the song plays. Not the piano.
      setSongSound(name, want) {
        if (!LIVE[name] || !fader[name]) return;
        const x = (n) => clamp(want && want[n], -1, 1, 0), bright = x('bright'), body = x('body'), loud = x('loud'), now = ctx.currentTime;
        songStart[name] = x('start');
        if (name === 'kick') { myKick.song = readKick(want); for (const D of decks) D.kick = shapeKick(kickMade(D.style), myKick.song); }      // heard from the next kick
        if (!shape[name] && !(bright || body || loud)) return;          // untouched stays untouched
        const s = shapeNode(name); s.lo.gain.setTargetAtTime((body < 0 ? TUNE.thin : TUNE.full) * body, now, 0.02); shine(s.hi, name, bright);
        s.vol.gain.setTargetAtTime(loud < 0 ? Math.pow(TUNE.quiet, -loud) : Math.pow(TUNE.loud, loud), now, 0.02);
      },
      // A fingerprint of how each sound is made. It changes by itself when the sound's code or settings change, so the page
      // knows that slider positions saved for the old sound no longer fit.
      soundPrints() {
        const made = { piano: [epVoice], sax: [saxVoice], bass: [bassVoice], kick: [kickNote, band.kick, JSON.stringify(KICK)] }, out = {};
        for (const k in LIVE) { let h = 5381; for (const c of made[k].join('') + JSON.stringify(LIVE[k])) h = (h * 33 + c.charCodeAt(0)) >>> 0; out[k] = h.toString(36); }
        return out;
      },
      // Pitch strip: cents up or down. Brightness: 1 = as made, 0 = only the lows (a lowpass, 250 Hz to 20 kHz).
      // Room: x times the usual room echo.
      // Feel (the MiniLab's right strip), 0 = as made .. 1: vibrato, shimmer, growl or a longer ring, see FEEL.
      setFeel(x) { const v = clamp(x, 0, 1, 0); if (v === feel) return; feel = v; applyFeel(); },
      setPianoBend(cents) { bendSource.offset.setTargetAtTime(clamp(cents, -200, 200, 0), ctx.currentTime, 0.008); },
      setPianoBright(x) {
        const b = clamp(x, 0, 1, 1); if (b === 1 && !pianoTone) return;      // untouched stays untouched: no filter at all
        if (!pianoTone) { pianoTone = filter('lowpass', 20000); liveMix.disconnect(); liveMix.connect(pianoTone).connect(pianoBus); }
        pianoTone.frequency.setTargetAtTime(250 * Math.pow(80, b), ctx.currentTime, 0.03);
      },
      setPianoRoom(x) {                                          // bass and kick rest almost dry but reach the same huge hall
        roomX = clamp(x, 0, 12, 1); const rest = LIVE[liveKind].dry ? ROOM_DRY : PIANO_ROOM;
        pianoSend.gain.setTargetAtTime(roomX <= 1 ? rest * roomX : rest + (roomX - 1) / (ROOM_TOP - 1) * (ROOM_TOP * PIANO_ROOM - rest), ctx.currentTime, 0.03);
      },
      // Echo in time with the beat on your piano or your pads, 0 (off) .. 1; setLiveEchoTime = seconds between repeats.
      setPianoEcho(x) { liveEcho('piano', pianoVolume, clamp(x, 0, 1, 0)); },
      setPadEcho(x) { if (x > 0) getPadDeck(); if (padOut) liveEcho('pads', padOut, clamp(x, 0, 1, 0)); },
      setLiveEchoTime(sec) { echoSeconds = clamp(sec, 0.05, 1.5, 0.375); if (liveLine) liveLine.delay.delayTime.setTargetAtTime(echoSeconds, ctx.currentTime, 0.05); },
      // Wobble (tremolo, the classic electric piano shimmer): the piano's volume swings 6 times a second.
      setPianoWobble(x) {
        const d = clamp(x, 0, 1, 0); if (!d && !wobble) return;
        if (!wobble) { wobble = gain(0); lfo(6).connect(wobble).connect(pianoOut.gain); }
        pianoOut.gain.setTargetAtTime(1 - 0.42 * d, ctx.currentTime, 0.03); wobble.gain.setTargetAtTime(0.42 * d, ctx.currentTime, 0.03);
      },
      // Talkover: how far the band dips while you play (1 = not at all, 0.6 = about 4 dB down). See `talk`.
      setTalkover(depth) { asked.talkover = talkDepth = Math.max(0, Math.min(1, +depth)); talkover(ctx.currentTime); },
      talkGain: () => talk.gain.value,

      // ---------- mixing controls ----------
      // your drum: call after turning a knob. Most settings are read again on every hit; these few live in shared filters.
      refreshDrums() {
        if (!dr) return; const t = ctx.currentTime, to = (p, x) => p.setTargetAtTime(x, t, 0.03);
        for (const d of [0, 1, 'pads']) { const D = deckOf(d); if (D.handFat) { to(D.handFat.gain, 4 * dr.hand.mix); to(D.handDry.gain, 4 * (1 - dr.hand.mix)); to(D.biteLP.frequency, dr.biteTop); } }
        makeRoom();
        for (const n in sends) if (ECHO_GROUP[n] === 'drums') to(sends[n].gain, REVERB[n] * roomOf(n) * (asked.room[n] === undefined ? 1 : asked.room[n]));
      },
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
        if (sends[name]) sends[name].gain.setTargetAtTime(REVERB[name] * roomOf(name) * v, ctx.currentTime, 0.03);
      },

      // ---------- extra instruments ----------
      addExtra(id, recipe) {
        if (extras[id]) { band.setExtra(id, recipe); return; }
        // input -> ride (the mixer's fade in / fade out) -> fad (your volume slider) -> the kick's ducking.
        // ride and fad are separate, so a fade never moves your slider and your slider never cuts a fade short.
        const r = cleanRecipe(recipe), input = gain(r.level * EXTRA_LEVEL), ride = gain(1), fad = gain(1), room = gain(r.room);
        input.connect(ride).connect(fad).connect(duck); fad.connect(room).connect(reverb);
        extras[id] = { recipe: r, input, ride, fad, room, fader: 1, rideTo: 1 }; makeRoom();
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
        delete extras[id]; makeRoom();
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
        env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(Math.max(vel * (r.hold ? 1 - r.swell : 1), 0.0002), t + r.attack);
        if (r.hold && r.swell > 0 && dur * 0.66 > r.attack) env.gain.linearRampToValueAtTime(Math.max(vel, 0.0002), t + dur * 0.66);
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
    // ---------- the other sounds your keys can play (band.setLive) ----------
    // The band's sax and bass are told how long each note lasts before it starts; yours ring until you let go, so they are
    // built here from the same ingredients. Each returns { glide(midi, t), release(t) }.
    let liveKind = 'piano', liveBass = 'sub', mono = null;       // mono = the one sounding note of a one-note sound: { midi, held, v }
    const stack = [], tweaks = {}, tuned = {}, dests = {};         // stack = the keys held down, oldest first
    const loudness = () => { const x = (tweaks[liveKind] || {}).loud || 0; return x < 0 ? Math.pow(TUNE.quiet, -x) : Math.pow(TUNE.loud, x); };
    // Start slider: softer = up to 0.18 s more to reach full loudness, sharper = down to 0.3 of the usual time.
    const attack = (kind, sec) => { const x = (tweaks[kind] || {}).start || 0; return x < 0 ? sec - 0.18 * x : sec * (1 - 0.7 * x); };
    function liveDest(kind) { if (!dests[kind]) { dests[kind] = gain(LIVE[kind].level); dests[kind].connect(liveIn); } return dests[kind]; }
    function letGo(param, at, fade) {                              // fade from wherever the note is now
      if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(at); else { param.cancelScheduledValues(at); param.setValueAtTime(param.value, at); }
      param.setTargetAtTime(0, at, fade);
    }
    // The shared handle: tones = [oscillator, times the note's pitch], all = everything to stop, gains = volumes to close.
    function voiceHandle(tones, all, gains, fade) {
      return {
        glide(midi, at) { for (const [o, x] of tones) { if (o.frequency.cancelAndHoldAtTime) o.frequency.cancelAndHoldAtTime(at); o.frequency.setTargetAtTime(mtof(midi) * x, at, 0.012); } },
        release(at) { for (const g of gains) letGo(g.gain, at, fade); for (const o of all) { try { o.stop(at + fade * 9); } catch (e) { /* already stopped */ } } },
      };
    }
    const LONG = 120;                                              // seconds; a held note is stopped by letting go, this is only a safety net
    function saxVoice(midi, vel, t) {
      const f = mtof(midi), end = t + LONG, out = gain(0), mix = gain(0.5), o1 = osc('sawtooth', f, t, end), o2 = osc('square', f, t, end), vib = osc('sine', 5.2, t, end), depth = gain(0), air = noise(t, LONG), breath = gain(0);
      depth.gain.setValueAtTime(0, t + 0.18); depth.gain.linearRampToValueAtTime(15, t + 0.6); vib.connect(depth);
      for (const o of [o1, o2]) { o.detune.setValueAtTime(-70, t); o.detune.linearRampToValueAtTime(0, t + 0.06); depth.connect(o.detune); pianoBend.connect(o.detune); }   // scoops up into the note
      o1.connect(mix); o2.connect(gain(0.4)).connect(mix);
      mix.connect(filter('lowpass', 900 + 1600 * vel)).connect(out);                                                    // blown harder = brighter
      mix.connect(filter('bandpass', 650, 3)).connect(gain(1.4)).connect(out); mix.connect(filter('bandpass', 1500, 4)).connect(gain(0.9)).connect(out);
      breath.gain.setValueAtTime(0.11, t); breath.gain.setTargetAtTime(0.04, t + 0.02, 0.07); air.connect(filter('bandpass', 3000, 1)).connect(breath).connect(out);
      out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(vel, t + attack('sax', 0.012)); out.connect(liveDest('sax'));
      return voiceHandle([[o1, 1], [o2, 1]], [o1, o2, vib, air], [out], 0.04);
    }
    function bassVoice(midi, vel, t) {
      const f = mtof(midi), end = t + LONG, log = liveBass === 'log', out = liveDest('bass'), g = gain(0), gg = gain(0), up = attack('bass', 0.008);
      const o = osc(log ? 'triangle' : 'sine', f, t, end), growl = osc('sawtooth', f * 2, t, end), tones = [[o, 1], [growl, 2]];
      if (log) { const sub = osc('sine', f, t, end); sub.connect(g); tones.push([sub, 1]); o.frequency.setValueAtTime(f * 1.9, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.055); }   // the log drum slides down into its note
      for (const [x] of tones) pianoBend.connect(x.detune);
      o.connect(g); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * 0.9, t + up); if (log) g.gain.setTargetAtTime(vel * 0.25, t + up + 0.01, 0.25);   // and dies away like a drum
      gg.gain.setValueAtTime(0, t); gg.gain.linearRampToValueAtTime(vel * 0.6, t + up * 1.5); if (log) gg.gain.setTargetAtTime(vel * 0.12, t + up * 1.5 + 0.01, 0.2);
      const drive = ctx.createWaveShaper(), bite = ctx.createWaveShaper(); drive.curve = bassCurve; bite.curve = biteCurve;
      g.connect(drive).connect(out);
      g.connect(bite).connect(filter('highpass', 220, 0.7)).connect(filter('lowpass', 1200, 0.7)).connect(gain(0.35)).connect(out);   // overtones, for small speakers
      growl.connect(gg).connect(filter('lowpass', 800, 0.7)).connect(filter('highpass', 150, 0.7)).connect(out);
      return voiceHandle(tones, tones.map(([x]) => x), [g, gg], 0.03);
    }
    function kickNote(midi, vel, t) {                              // the kick, tuned to the key: the G in the middle of the keyboard is the usual one
      if (!keyDeck) { keyDeck = { input: { kick: liveDest('kick') }, kick: null, live: true }; for (const n of ['drums', 'clap', 'shaker', 'hats']) keyDeck.input[n] = gain(0); drumFilters(keyDeck); }
      const K = kickFor(null), hz = mtof(midi + LIVE.kick.shift); K.dive *= Math.max(1, hz / K.hz); K.hz = hz; keyDeck.kick = K;
      band.kick(t, vel, 'keys');
    }
    // ---------- feel: what the right strip adds to whatever your keys play ----------
    // It works around the voices, never inside them, so their recipes (and the slider positions saved for them, see
    // soundPrints) stay as they are, and at 0 nothing at all is added.
    //   vib = vibrato in cents, trem = loud-soft shimmer, air = extra brightness, growl = an overdriven copy through a
    //   moving filter. The kick has none of these: its boom rings longer instead (kickRing).
    const FEEL = { piano: { vib: 9, trem: 0.42 }, sax: { vib: 38, air: 1.3 }, bass: { vib: 6, growl: 2.2 }, kick: {} };
    let feel = 0, feelNodes = null, lastRing = null;
    function applyFeel() {
      const now = ctx.currentTime, F = FEEL[liveKind], to = (param, v) => param.setTargetAtTime(v, now, 0.03);
      if (!feelNodes) {
        const N = feelNodes = { vib: gain(0), trem: gain(0), air: gain(0), growl: gain(0) };
        lfo(5.5).connect(N.vib).connect(pianoBend); lfo(4.6).connect(N.trem).connect(pianoBus.gain);      // 4.6: not dial 7's 6, so the two never lock together
        liveIn.connect(filter('highpass', 1600, 0.7)).connect(N.air).connect(liveMix);
        const bite = ctx.createWaveShaper(), mouth = filter('bandpass', 520, 1.4); bite.curve = biteCurve; lfo(6.5).connect(gain(230)).connect(mouth.frequency);
        liveIn.connect(bite).connect(mouth).connect(N.growl).connect(liveMix);
      }
      to(feelNodes.vib.gain, (F.vib || 0) * feel); to(feelNodes.air.gain, (F.air || 0) * feel); to(feelNodes.growl.gain, (F.growl || 0) * feel);
      const trem = (F.trem || 0) * feel; to(feelNodes.trem.gain, PIANO_LEVEL * trem); to(pianoBus.gain, PIANO_LEVEL * (1 - 0.35 * trem));      // less than the swing takes away: measured, the piano stays as loud as it was
    }
    // The long boom: the same falling tone as band.kick, in step with it, swelling in exactly as the kick's own boom closes.
    function kickRing(midi, vel, t) {
      if (lastRing) { letGo(lastRing.gain, t, 0.01); lastRing = null; }
      if (feel <= 0) return;
      const K = keyDeck.kick, close = t + KICK.hold, fall = 0.06 + 0.5 * feel, end = close + 0.2 + fall * 7, o = osc('sine', K.hz, t, end), g = gain(0);
      o.frequency.setValueAtTime(K.dive, t); o.frequency.exponentialRampToValueAtTime(K.hz * 1.15, t + 0.025); o.frequency.exponentialRampToValueAtTime(K.hz, t + 0.06);
      g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(vel * K.punch * K.body * Math.min(1, feel * 3), close, K.tail); g.gain.setTargetAtTime(0, close + 0.2, fall);
      o.connect(g).connect(keyDeck.kickDrive); lastRing = g;
    }
    const monoVoice = (midi, vel, t) => (liveKind === 'sax' ? saxVoice : bassVoice)(midi + LIVE[liveKind].shift, vel, t);
    const drop = (midi) => { const i = stack.indexOf(midi); if (i >= 0) stack.splice(i, 1); };
    function monoOn(midi, vel, t) {
      drop(midi); stack.push(midi);
      if (mono && mono.held && mono.midi !== midi) { mono.midi = midi; mono.v.glide(midi + LIVE[liveKind].shift, t); return; }     // another key is still down: slide
      held.delete('mono'); if (mono) mono.v.release(t);
      mono = { midi, held: true, v: monoVoice(midi, vel, t) }; voices.set('mono', mono.v);
    }
    function monoOff(midi, t) {
      drop(midi); if (!mono || mono.midi !== midi || !mono.held) return;
      if (stack.length) { mono.midi = stack[stack.length - 1]; mono.v.glide(mono.midi + LIVE[liveKind].shift, t); return; }
      mono.held = false;
      if (sustain) { held.add('mono'); return; }
      mono.v.release(t); mono = null; voices.delete('mono'); talkover(t);
    }
    // mellow: no bell-like tine and far less bite in the strike. Only the band's piano riff uses it; your own piano never does.
    function epVoice(dest, midi, vel, t, pitched, mellow) {
      const f = mtof(midi), far = t + 30;
      const car = osc('sine', f, t, far, pitched), mod = osc('sine', f, t, far, pitched), idx = gain(0), g = gain(0);
      if (!pitched) { pianoBend.connect(car.detune); pianoBend.connect(mod.detune); }      // your live piano follows the pitch strip
      idx.gain.setValueAtTime(f * (mellow ? 0.2 + 0.9 * Math.min(vel * vel, 1) : 0.3 + 3.2 * Math.min(vel * vel, 1)), t); idx.gain.exponentialRampToValueAtTime(f * (mellow ? 0.12 : 0.25), t + 0.3);
      mod.connect(idx).connect(car.frequency);
      if (!mellow) { const tine = osc('sine', f * 4, t, t + 0.3, pitched), tg = gain(); hit(tg, t, 0.002, vel * (0.07 + 0.08 * Math.min(vel, 1)), 0.14); tine.connect(tg).connect(g); }
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel, t + (mellow ? 0.012 : 0.005));
      g.gain.setTargetAtTime(vel * 0.3, t + (mellow ? 0.012 : 0.005), 0.6);            // slowly settles, like a real struck note
      car.connect(g).connect(dest);
      return { release(at) { g.gain.setTargetAtTime(0, at, 0.07); for (const o of [car, mod]) { try { o.stop(at + 0.6); } catch (e) { /* already stopped */ } } } };
    }

    return band;
  }

  // Feel: rolled chords (2026-12-25). How many seconds late each note of a chord starts. The lowest note stays exactly
  // on the beat and the others follow, low to high; they all still end together. seconds = the chord's length, amount = 0..1.
  // Long chords roll slowly (up to 40 ms a note), short stabs quickly (up to 18 ms), and the whole roll never takes more
  // than a quarter of the chord, because the shortest ghost chords last only about 95 ms.
  function rollGaps(notes, seconds, amount) {
    const order = notes.map((m, i) => i).sort((a, b) => notes[a] - notes[b] || a - b), out = notes.map(() => 0);
    if (!(amount > 0) || !(seconds > 0) || notes.length < 2) return out;
    const gap = Math.min(Math.min(1, amount) * (seconds > 0.5 ? 0.040 : 0.018), seconds / 4 / (notes.length - 1));
    order.forEach((i, rank) => { out[i] = rank * gap; });
    return out;
  }

  global.Band = { rollGaps, FILTER_OPEN, createBand, LAYERS, LAYER_LABELS, PADS, LIVE, mtof };
})(typeof window !== 'undefined' ? window : globalThis);
