// extras.js — the DJ deck's extra instruments, and its "more upbeat / calmer" button. DATA AND PLAIN FUNCTIONS ONLY:
// no sound is made here. The band (js/instruments.js) plays an extra from its "recipe"; the mixer (js/mixer.js)
// asks Extras.events() which notes to book each bar.
//
// The DJ deck page loads this file (the only page that can add an extra); phone.html loads it too, for the style ladder and
// energy (js/dj-brain.js). index.html and kids.html do not, so the mixer and the band check that `Extras` exists before using it.
(function (global) {
  'use strict';
  const C = global.Composer;
  const pat = (s) => Array.from(s, (c) => ({ x: 1, o: 0.7, '-': 0.4 }[c] || 0));

  // ---------- the six built instruments ----------
  // kind: 'drum' (no pitch; plays only with the kick) or 'tuned' (follows the chords).
  // role: what job it does in the mix ('perc', 'low', 'lead', 'chords', 'pad', 'texture'): two of the same job clash,
  //   so a full set of channels suggests swapping out the one with the same role. styles: the styles it suits best.
  // pattern: which note-writer in events() below. recipe: how it sounds (every field is explained in instruments.js).
  // level: set by measuring the full Drop with all six on (see the 'deck' block of test/selftest.html).
  const CATALOG = [
    { id: 'conga', role: 'perc', styles: ['afro', 'amapiano', 'club'], name: 'Conga', tab: 'Drums', kind: 'drum', pattern: 'conga', about: 'A tall hand drum playing busy off-beat sixteenths.',
      recipe: { wave: 'sine', attack: 0.002, decay: 0.22, hold: 0, bright: 0.7, freq: 260, pitchDrop: 1.6, room: 0.15, level: 0.518 } },
    { id: 'cowbell', role: 'perc', styles: ['afro', 'club'], name: 'Cowbell', tab: 'Drums', kind: 'drum', pattern: 'cowbell', about: 'A bright metal clank on the off-beats.',
      recipe: { wave: 'square', attack: 0.001, decay: 0.16, hold: 0, bright: 0.62, freq: 560, pair: 1.48, room: 0.15, level: 0.487 } },
    { id: 'marimba', role: 'texture', styles: ['afro', 'deep', 'amapiano'], name: 'Marimba', tab: 'Melodic', kind: 'tuned', pattern: 'marimba', about: 'Wooden bars rolling up and down the chord.',
      recipe: { wave: 'sine', attack: 0.002, decay: 0.45, hold: 0, bright: 0.75, fm: 1.6, ratio: 4, octave: 0, room: 0.3, level: 0.61 } },
    { id: 'organ', role: 'chords', styles: ['club', 'deep'], name: 'Organ', tab: 'Keys', kind: 'tuned', pattern: 'organ', about: 'A classic house organ: short chord stabs off the beat.',
      recipe: { wave: 'square', attack: 0.004, decay: 0.08, hold: 1, bright: 0.5, width: 0.15, octave: 0, room: 0.25, level: 0.18 } },
    { id: 'pad', role: 'pad', styles: ['deep', 'late', 'afro'], name: 'Warm pad', tab: 'Pads', kind: 'tuned', pattern: 'pad', about: 'A soft held chord, one per bar, that fills the room.',
      recipe: { wave: 'sawtooth', attack: 0.6, decay: 0.8, hold: 1, bright: 0.32, width: 0.5, octave: 0, room: 0.5, level: 0.29 } },
    { id: 'supersaw', role: 'lead', styles: ['club', 'afro'], name: 'Supersaw lead', tab: 'Melodic', kind: 'tuned', pattern: 'hook', about: 'A wide, shiny lead playing a short 2-bar hook.',
      recipe: { wave: 'sawtooth', attack: 0.01, decay: 0.15, hold: 1, bright: 0.55, width: 0.85, octave: 0, room: 0.35, level: 0.37 } },
    // ---- batch 1 (2026-12-09): Afro signatures, bells and whistles ----
    { id: 'whistle', role: 'perc', styles: ['afro', 'club', 'amapiano'], name: 'Samba whistle', tab: 'Drums', kind: 'drum', pattern: 'whistle', about: 'A trilling carnival whistle calling at the end of each 4-bar phrase.',
      recipe: { wave: 'sine', attack: 0.006, decay: 0.05, hold: 1, bright: 1, freq: 2900, vibRate: 26, vibDepth: 90, noise: 0.35, noiseFreq: 3400, room: 0.3, level: 0.31 } },
    { id: 'flute', role: 'lead', styles: ['afro', 'deep', 'amapiano'], name: 'Afro flute', tab: 'Melodic', kind: 'tuned', pattern: 'flute', about: 'A high, breathy flute: short notes right on the beat, a 4-bar call that lands on a held note.',
      recipe: { wave: 'triangle', attack: 0.012, decay: 0.12, hold: 1, bright: 0.8, octave: 2, vibRate: 5.2, vibDepth: 18, noise: 0.22, noiseFreq: 4500, scoop: 0.4, room: 0.4, level: 0.302 } },
    { id: 'kalimba', role: 'texture', styles: ['afro', 'deep', 'late'], name: 'Kalimba', tab: 'Melodic', kind: 'tuned', pattern: 'kalimba', about: 'A thumb piano: bright metal tines plucking a 2-bar pattern on the chord.',
      recipe: { wave: 'sine', attack: 0.001, decay: 0.6, hold: 0, bright: 0.85, fm: 1.8, fmHold: 0.4, ratio: 5.4, octave: 1, room: 0.35, level: 0.47 } },
    { id: 'kora', role: 'texture', styles: ['afro', 'deep'], name: 'Kora', tab: 'Melodic', kind: 'tuned', pattern: 'kora', about: 'A West African harp: thumb low, fingers high, rolling sixteenths.',
      recipe: { wave: 'triangle', attack: 0.002, decay: 0.45, hold: 0, bright: 0.7, pair: 2, octave: 1, room: 0.4, level: 0.34 } },
    { id: 'tubular', role: 'texture', styles: ['deep', 'late', 'club'], name: 'Tubular bells', tab: 'Melodic', kind: 'tuned', pattern: 'toll', about: 'Big church-like bells tolling the chord every 2 bars, ringing long.',
      recipe: { wave: 'sine', attack: 0.001, decay: 2.2, hold: 0, bright: 0.75, fm: 3, fmHold: 0.4, ratio: 3.5, octave: 1, room: 0.55, level: 0.55 } },
    { id: 'rhodes', role: 'chords', styles: ['deep', 'amapiano', 'late', 'afro'], name: 'Rhodes', tab: 'Keys', kind: 'tuned', pattern: 'comp', about: 'A warm electric piano playing jazzy off-beat chords (3rd, 5th, 7th and 9th).',
      recipe: { wave: 'sine', attack: 0.003, decay: 0.7, hold: 1, bright: 0.65, fm: 1.4, fmHold: 0.3, ratio: 1, octave: 0, vibRate: 4.5, vibDepth: 4, room: 0.35, level: 0.29 } },
    // ---- 2026-12-10: asked for: piano, the bright, bouncing house piano (the band's Keys stay as they are) ----
    { id: 'piano', role: 'chords', styles: ['deep', 'club', 'afro', 'amapiano'], name: 'House piano', tab: 'Keys', kind: 'tuned', pattern: 'stabs', about: 'A bright house piano: bouncing off-beat chord stabs, the top note doubled an octave up.',
      recipe: { wave: 'triangle', attack: 0.002, decay: 0.5, hold: 0, bright: 0.85, fm: 2, fmHold: 0.12, ratio: 1, pair: 2, octave: 1, room: 0.3, level: 0.24 } },
    // ---- 2026-12-10: the high line: bright "doo doo doo" over the deep beat ----
    { id: 'doo', role: 'lead', styles: ['deep', 'afro', 'late', 'amapiano', 'club'], name: 'High hook', tab: 'Melodic', kind: 'tuned', pattern: 'doo', about: 'A bright, high "doo doo doo": short repeated notes, a 2-bar hook that comes round again and again.',
      recipe: { wave: 'square', attack: 0.008, decay: 0.12, hold: 1, bright: 0.62, width: 0.2, octave: 1, room: 0.35, level: 0.3 } },
    // the same hook with a buzzier tone (both were liked, 2026-12-10). Same pattern, so in a song it plays the same riff.
    { id: 'doobuzz', role: 'lead', styles: ['club', 'afro', 'amapiano', 'deep'], name: 'High hook (buzzy)', tab: 'Melodic', kind: 'tuned', pattern: 'doo', about: 'The High hook with a buzzier, brighter edge: a saw tone instead of a round one.',
      recipe: { wave: 'sawtooth', attack: 0.008, decay: 0.12, hold: 1, bright: 0.62, width: 0.2, octave: 1, room: 0.35, level: 0.4 } },
    // ---- 2026-12-25: asked for: a trumpet. It plays where the sax does, so turn the Sax off to swap one for the other ----
    { id: 'trumpet', role: 'lead', styles: ['afro', 'amapiano', 'deep', 'club'], name: 'Trumpet', tab: 'Melodic', kind: 'tuned', pattern: 'horn', about: 'A bright brass call, a higher answer, and a climb into the next phrase.',
      recipe: { wave: 'sawtooth', attack: 0.025, decay: 0.14, hold: 1, bright: 0.62, width: 0.1, octave: 0, vibRate: 5.5, vibDepth: 9, noise: 0.05, noiseFreq: 3000, scoop: 0.5, room: 0.35, level: 0.36 } },
    // ---- 2026-12-31: asked for after hearing a horn in a house song out in town: the feel of it (a long note, then space), not its tune ----
    { id: 'longhorn', role: 'lead', styles: ['afro', 'deep', 'amapiano', 'late'], name: 'Long horn', tab: 'Melodic', kind: 'tuned', pattern: 'longcall', about: 'A warm horn: a quick pickup, one long note that swells, then space for you to answer.',
      recipe: { wave: 'sawtooth', attack: 0.05, decay: 0.3, hold: 1, bright: 0.5, width: 0.15, octave: 0, vibRate: 5, vibDepth: 11, noise: 0.06, noiseFreq: 2200, scoop: 1, swell: 0.5, room: 0.5, level: 0.26 } },
  ];

  // ---------- coming later (listed on the page with a "coming" badge; nothing behind them yet) ----------
  // Toms, shekere, riser and snare roll used to be listed here: they already play (the Hand drums kit and the FX pad), see IN_BAND.
  const COMING = [
    { name: 'Ride cymbal', tab: 'Drums' }, { name: 'Tambourine', tab: 'Drums' }, { name: 'Vocal "ooh / aah"', tab: 'Pads' },
    { name: '808 sub', tab: 'Drums' }, { name: 'Steel pan', tab: 'Melodic' },
    { name: 'Log drum lead', tab: 'Melodic' },
  ];

  // ---------- already in the band (so the drawer does not make them look missing) ----------
  // layer: a core layer of the strip (js/instruments.js LAYERS), or null for a one-shot effect of js/fx.js (built, but only on
  // the FX listening page, test/listen-fx.html, so far: not on the deck).
  const IN_BAND = {
    Drums: [{ layer: 'kick', what: 'Kick' }, { layer: 'drums', what: 'Hand drums: congas, bongos, toms, rimshot, clave, cowbell, agogo bells and shekere' },
      { layer: 'clap', what: 'Clap' }, { layer: 'shaker', what: 'Shaker' }, { layer: 'hats', what: 'Hi-hats' },
      { layer: null, what: 'Snare roll, riser, reverse cymbal, impact' }],
    Melodic: [{ layer: 'sax', what: 'Sax' }, { layer: 'bells', what: 'Sparkles (bells)' }, { layer: 'guitar', what: 'Bell guitar' }, { layer: 'pluck', what: 'Plucks' }, { layer: 'bass', what: 'Bass (the log drum in amapiano)' }],
    Keys: [{ layer: 'keys', what: 'Keys (piano riff and chords)' }],
    Pads: [{ layer: 'strings', what: 'Strings' }, { layer: null, what: 'Air horn, siren, "hey!", laser' }],
  };

  // ---------- channels: how many extras can be in at once, and which to swap out when they are full ----------
  // The 12 core layers do not count. 4 extras on top of the full Drop is about where it stops sounding clear.
  const SLOTS = 4, FADE_IN_BARS = 4, FADE_OUT_BARS = 2;
  const ROLE_WORD = { perc: 'percussion', low: 'low end', lead: 'leads', chords: 'chord parts', pad: 'pads', texture: 'melodic textures' };
  const roleOf = (def) => (def && def.role) || 'texture';
  // current: the extras in (player.extras(), leaving ones are skipped). lastTouched: { id: time } (missing = never).
  // Returns { id, why } or null. Same role first (two leads fight); then the one left alone the longest; then the oldest.
  function suggestSwap(current, incoming, lastTouched) {
    const list = (current || []).filter((x) => !x.leaving); if (!list.length) return null;
    const lt = lastTouched || {}, idle = (x) => lt[x.id] || 0;
    const same = list.filter((x) => roleOf(x.def) === roleOf(incoming));
    const pool = same.length ? same : list;
    let best = pool[0]; for (const x of pool) if (idle(x) < idle(best)) best = x;   // ties keep the earliest added
    const why = same.length ? 'both are ' + ROLE_WORD[roleOf(incoming)] + ', and two at once fight each other'
      : 'it is the one you have left alone the longest';
    return { id: best.id, why };
  }
  // A core layer doing the same job as an extra: suggest switching it off (only suggest: you decide).
  const CORE_FOR_ROLE = { low: ['bass', 'Bass'], lead: ['sax', 'Sax'] };
  function coreClash(incoming) { const c = CORE_FOR_ROLE[roleOf(incoming)]; return c ? { layer: c[0], why: 'the ' + c[1] + ' does the same job' } : null; }

  // Each extra gets its own random stream from the song's seed and the extra's name, so adding one never
  // changes anything else about a song (the same trick as the piano riff in composer.js).
  function seedOf(song, def) {
    let h = 7; const s = String(def.pattern || def.id || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return ((song.seed | 0) * 69069 + h * 13 + 101) | 0;
  }
  const pick = (r, list) => list[Math.floor(r() * list.length)];

  // The rhythms each instrument chooses from (one per song).    x = loud  o = medium  - = soft  . = rest
  const RHYTHMS = {
    conga: ['..x..o.x..x..o.x', '.x..x..o.x..x.o.', '...x..x...x.o..x', 'x..o.x..x..o.xo.'],
    cowbell: ['..x...x...x...x.', '..x...x...x..ox.', '..o...x...o...x.'],
    organ: ['..x...x...x...x.', '...x..x....x..x.', '..x..x....x..x..'],
    // the whistle's call, on the last bar of every 4: [step, length in sixteenths, loudness]. Long-short-short-long, like a samba leader.
    whistle: [[[0, 3, 1], [4, 1, 0.8], [6, 1, 0.8], [8, 6, 1]], [[8, 2, 1], [11, 1, 0.8], [12, 3, 1]], [[0, 1, 0.9], [2, 1, 0.9], [4, 1, 0.9], [8, 7, 1]]],
    // the kalimba's 2-bar pattern: steps of each bar, and which chord tone (0 root, 2 third, 4 fifth, 7 the octave)
    kalimba: [[[0, 3, 6, 10, 12, 14], [3, 6, 8, 11, 14]], [[0, 2, 6, 8, 12], [0, 3, 6, 9, 12, 14]], [[2, 6, 10, 14], [0, 4, 6, 10, 13]]],
    // the house piano's 2-bar rhythms (x loud, o medium, - soft): pushes before the beat, the bounce of a 90s house record
    stabs: [['..x..x.x..x...o.', 'x..x..x...x..o..'], ['.x.x..x..x..x.o.', '..x..x....x.x...'], ['x..o..x.o.x..x..', '..x..x.o..x..x.-']],
    // the flute's 4-bar calls: [step of 64, length in sixteenths, scale steps from its note]. Short repeated notes that
    // push forward ("poop boop boop boo"), an answer, and one held note at the end of the phrase, then a breath.
    flute: [[[0, 1, 0], [2, 1, 0], [4, 1, 1], [6, 3, 0], [12, 1, 2], [14, 1, 1], [16, 1, 0], [18, 1, 0], [20, 1, 1], [22, 3, 2], [28, 2, 1],
      [32, 1, 0], [34, 1, 0], [36, 1, -1], [38, 3, 0], [44, 1, 1], [46, 1, 2], [48, 8, 0]],
      [[2, 1, 0], [4, 1, 0], [6, 1, 0], [8, 3, 1], [14, 1, 2], [16, 1, 0], [18, 1, 0], [20, 2, -1], [24, 4, 0],
      [34, 1, 1], [36, 1, 1], [38, 1, 2], [40, 3, 1], [46, 1, 0], [48, 8, 0]],
      [[0, 1, 2], [2, 1, 1], [4, 1, 0], [6, 1, 0], [8, 4, 1], [16, 1, 2], [18, 1, 1], [20, 1, 0], [22, 1, 0], [24, 4, -1],
      [32, 1, 0], [34, 1, 0], [36, 1, 1], [38, 1, 2], [40, 2, 1], [44, 1, 0], [46, 1, 0], [48, 8, 0]]],
    // the trumpet's calls: two bars, X = a held accent  x = accent  o = medium. All on the eighth notes, so swing never drags it.
    horn: ['X.....o.x.o.x.....x.o.x.X.......', 'x.o.x.....x.o.x.X.......x.o.X...', '..x.x.o.X.......x.o.x.o.X.......', 'x...x.o.x.o.X.....o.x.o.X.......'],
    // the Long horn's 4-bar calls: [step of 64, length in sixteenths, loudness]. A pickup, one long note held into bar 2 (it stops
    // before the chord changes in bar 3), bar 3 empty, then a short answer in bar 4. All on the eighth notes.
    longcall: [[[2, 1.5, 0.75], [4, 1.5, 0.8], [6, 20, 1], [54, 1.5, 0.7], [56, 1.5, 0.78], [58, 5, 0.9]],
      [[0, 2.5, 0.85], [4, 1.5, 0.72], [6, 1.5, 0.8], [8, 20, 1], [56, 1.5, 0.75], [60, 3.4, 0.9]],
      [[4, 1.5, 0.75], [6, 1.5, 0.82], [8, 18, 1], [50, 1.5, 0.75], [52, 1.5, 0.7], [54, 6, 0.9]]],
    // the Rhodes' 2-bar comping rhythm: [step, length]
    // the High hook's 2-bar riffs: [step of 32, length, scale steps up from its note]. Doo doo doo, then an answer.
    doo: [[[0, 1, 0], [2, 1, 0], [4, 2, 0], [8, 2, 1], [11, 2, -1], [16, 1, 0], [18, 1, 0], [20, 2, 0], [24, 3, 2], [28, 3, 0]],
      [[0, 1, 0], [2, 1, 0], [4, 1, 0], [6, 2, 1], [10, 1, 0], [12, 3, -1], [16, 1, 0], [18, 1, 0], [20, 1, 0], [22, 2, 2], [26, 2, 1], [29, 3, 0]],
      [[2, 1, 0], [4, 1, 0], [6, 2, 0], [10, 2, 2], [14, 2, 1], [18, 1, 0], [20, 1, 0], [22, 2, 0], [26, 4, -1], [30, 2, 0]]],
    comp: [[[3, 3], [10, 2]], [[6, 4]], [[0, 2], [6, 3]], [[11, 4]], [[3, 2], [8, 2], [14, 2]], [[6, 6]]],
  };

  // ---------- which notes an extra plays in one bar ----------
  // Returns a list of { step, dur (in sixteenths), vel, cd (a chord position) or sd (a scale position), oct }.
  // PENTA = the 5 "always safe" scale positions, the same ones the sax uses (a major song has its own five: Composer.pentaOf).
  // Drums have no pitch. Tuned notes are positions, like the band's, so the mixer turns them into the chord that is playing.
  function events(song, bar, def) {
    const base = seedOf(song, def), r = C.rng(base), br = C.rng(base + bar * 7919), PENTA = C.pentaOf(song.mode), human = () => 0.88 + br() * 0.24, ev = [];
    switch (def.pattern) {
      case 'conga': case 'cowbell': {
        const p = pat(pick(r, RHYTHMS[def.pattern]));
        for (let s = 0; s < 16; s++) if (p[s]) ev.push({ step: s, dur: 1, vel: p[s] * human() });
        break;
      }
      case 'organ': {                                   // off-beat chord stabs: root, third and fifth
        const p = pat(pick(r, RHYTHMS.organ));
        for (let s = 0; s < 16; s++) if (p[s]) { const v = p[s] * human(); for (const cd of [0, 2, 4]) ev.push({ step: s, dur: 1.2, vel: v * 0.6, cd, oct: 0 }); }
        break;
      }
      case 'marimba': {                                 // a chord-tone arpeggio in eighths and dotted eighths
        const steps = pick(r, [[0, 3, 6, 8, 11, 14], [0, 2, 4, 6, 8, 10, 12, 14], [0, 3, 6, 10, 12]]);
        const order = pick(r, [[0, 2, 4, 7, 4, 2, 0, 4], [0, 4, 2, 7, 4, 9, 7, 4], [4, 2, 0, 2, 4, 7, 4, 2]]);
        steps.forEach((s, i) => ev.push({ step: s, dur: 2, vel: (i === 0 ? 0.9 : 0.7) * human(), cd: order[i % order.length], oct: 0 }));
        break;
      }
      case 'pad': {                                     // one held chord per bar: root, third, fifth, seventh
        for (const cd of [0, 2, 4, 6]) ev.push({ step: 0, dur: 15.5, vel: 0.5, cd, oct: 0 });
        break;
      }
      case 'whistle': {                                 // the call, on the last bar of every 4-bar phrase (and nothing else)
        if (bar % 4 !== 3) break;
        for (const [step, dur, vel] of pick(r, RHYTHMS.whistle)) ev.push({ step, dur, vel: vel * human() });
        break;
      }
      case 'flute': {                                   // a 4-bar call of short, on-the-beat notes ("poop boop boop boo"), then a held landing
        // Rhythm first (2026-12-10: the old long, sliding notes sounded late and lazy): written cells, accents on the beat.
        const cell = pick(r, RHYTHMS.flute), home = 3 + Math.floor(r() * 3);
        for (const [step, len, up] of cell) {
          const s16 = step - (bar % 4) * 16, pos = Math.max(0, Math.min(9, home + up));
          if (s16 >= 0 && s16 < 16) ev.push({ step: s16, dur: len * 0.8, vel: (s16 % 4 === 0 ? 0.95 : 0.78) * human(), sd: PENTA[pos % 5], oct: Math.floor(pos / 5) });
        }
        break;
      }
      case 'kalimba': {                                 // a 2-bar pattern of plucked chord tones
        const bars2 = pick(r, RHYTHMS.kalimba), order = pick(r, [[0, 4, 2, 7, 4, 2], [7, 4, 2, 4, 0, 4], [2, 4, 7, 4, 2, 0]]);
        bars2[bar % 2].forEach((st, i) => ev.push({ step: st, dur: 2, vel: (st % 4 === 0 ? 0.9 : 0.72) * human(), cd: order[(i + (bar % 2) * 3) % order.length], oct: 0 }));
        break;
      }
      case 'kora': {                                    // thumb on the root (low) on the beat, fingers walking the chord up high in between
        const walk = pick(r, [[2, 4, 7], [4, 7, 9], [2, 7, 4]]), rest = pick(r, [[], [7], [15], [7, 15]]);
        for (let st = 0; st < 16; st++) {
          if (rest.includes(st)) continue;
          if (st % 4 === 0) ev.push({ step: st, dur: 3, vel: 0.85 * human(), cd: st % 8 === 0 ? 0 : 4, oct: -1 });
          else ev.push({ step: st, dur: 2, vel: (st % 2 ? 0.55 : 0.68) * human(), cd: walk[(st + bar) % walk.length], oct: 0 });
        }
        break;
      }
      case 'toll': {                                    // a bell on the first beat of every other bar; the 5th tolls with it at the end of a phrase
        if (bar % 2 === 0) ev.push({ step: 0, dur: 8, vel: 0.85 * human(), cd: 0, oct: 0 });
        if (bar % 4 === 3) ev.push({ step: 8, dur: 8, vel: 0.6 * human(), cd: 4, oct: 0 });
        break;
      }
      case 'comp': {                                    // rootless jazz chords (3rd, 5th, 7th, 9th) on a 2-bar off-beat rhythm
        const two = pick(r, [[0, 1], [2, 3], [4, 5], [0, 5]]), voicing = pick(r, [[2, 4, 6, 8], [2, 6, 8, 11], [4, 6, 8, 9]]);
        for (const [st, len] of RHYTHMS.comp[two[bar % 2]]) { const v = 0.75 * human(); for (const cd of voicing) ev.push({ step: st, dur: len, vel: v * 0.55, cd, oct: 0 }); }
        break;
      }
      case 'stabs': {                                   // house piano: a 2-bar off-beat chord rhythm, accents written in, root-3rd-5th-octave
        const two = pick(r, RHYTHMS.stabs), voicing = pick(r, [[0, 2, 4, 7], [2, 4, 7, 9], [4, 7, 9, 11]]);
        const p = pat(two[bar % 2]);
        for (let st = 0; st < 16; st++) if (p[st]) { const v = p[st] * human(); for (const cd of voicing) ev.push({ step: st, dur: 1.5, vel: v * 0.6, cd, oct: 0 }); }
        break;
      }
      case 'doo': {                                     // "doo doo doo": three short notes on one pitch, an answer, the same every 2 bars
        // RHYTHMS.doo: [step (of 32), length in sixteenths, scale steps from the hook's note]. Every riff ends on the hook's note.
        const riff = pick(r, RHYTHMS.doo), home = pick(r, [3, 4, 5, 6]);   // home: a PENTA position, high (5 and up = the next octave)
        for (const [step, len, up] of riff) {
          const st = step - (bar % 2) * 16, pos = Math.max(0, home + up);
          if (st >= 0 && st < 16) ev.push({ step: st, dur: len * 0.7, vel: (st % 4 === 0 ? 0.95 : 0.8) * human(), sd: PENTA[pos % 5], oct: Math.floor(pos / 5) });
        }
        break;
      }
      case 'horn': {                                    // the trumpet, over 8 bars: call (1-2), a short push (4), the call a third higher (5-6), a climb (8)
        const cell = pick(r, RHYTHMS.horn), CHORD = [2, 4, 7, 9], LEN = { X: 6, x: 2.4, o: 1.5 }, VEL = { X: 1, x: 0.95, o: 0.72 }, b8 = bar % 8, tune = [];
        let at = pick(r, [1, 2]), cd = CHORD[at];       // accents walk the chord's notes; the notes between are one scale step away
        for (let s = 0; s < 32; s++) {
          const c = cell[s]; if (c === '.') continue;
          let n = 1; while (s + n < 32 && cell[s + n] === '.') n++;
          if (c === 'o') cd = Math.max(1, cd + pick(r, [-1, 1])); else { at = Math.max(0, Math.min(3, at + (tune.length ? pick(r, [-1, 1, 1, -2]) : 0))); cd = CHORD[at]; }
          tune.push({ step: s, dur: Math.min(n, LEN[c]) * 0.9, v: VEL[c], cd });
        }
        tune[tune.length - 1].cd = pick(r, [4, 7]);     // land on the fifth or the root
        if (b8 === 0 || b8 === 1 || b8 === 4 || b8 === 5) for (const n of tune) { const st = n.step - (b8 % 2) * 16; if (st >= 0 && st < 16) ev.push({ step: st, dur: n.dur, vel: n.v * human(), cd: n.cd + (b8 >= 4 ? 2 : 0), oct: 0 }); }
        else if (b8 === 3) for (const [st, d] of [[8, 1.4], [12, 2.6]]) ev.push({ step: st, dur: d, vel: 0.9 * human(), cd: 7, oct: 0 });
        else if (b8 === 7) [[10, 4], [12, 5], [14, 7]].forEach(([st, c], i) => ev.push({ step: st, dur: 1.5, vel: (0.7 + 0.12 * i) * human(), cd: c, oct: 0 }));
        break;
      }
      case 'longcall': {                                // the Long horn, over 8 bars: the 4-bar call, then again with its long note one chord note higher
        const cell = pick(r, RHYTHMS.longcall), CHORD = [0, 2, 4, 7], top = pick(r, [1, 2]), up = bar % 8 >= 4 ? 1 : 0, long = cell.findIndex((n) => n[1] >= 16);
        cell.forEach(([step, dur, vel], i) => {
          const st = step - (bar % 4) * 16; if (st < 0 || st >= 16) return;
          // the pickup climbs to the long note one chord note at a time; the answer walks down from it and lands on the fifth or the root
          const at = i <= long ? top + up - (long - i) : (i === cell.length - 1 ? (up ? 0 : 2) : top + up - (i - long - 1));
          ev.push({ step: st, dur: dur * 0.95, vel: vel * human(), cd: CHORD[Math.max(0, Math.min(3, at))], oct: 0 });
        });
        break;
      }
      case 'hook': {                                    // a 2-bar hook on the safe notes, the same every 2 bars
        const hook = []; let s = pick(r, [0, 2, 3]), pos = 2 + Math.floor(r() * 3);
        while (s < 28) {
          const len = pick(r, [2, 2, 3, 4]);
          hook.push({ step: s, len, pos });
          pos = Math.max(0, Math.min(7, pos + pick(r, [-2, -1, 1, 1, 2]))); s += len + pick(r, [0, 1, 2, 2]);
        }
        hook[hook.length - 1].pos = 0;                  // end on the home note
        for (const n of hook) {
          const st = n.step - (bar % 2) * 16;
          if (st >= 0 && st < 16) ev.push({ step: st, dur: n.len * 0.85, vel: 0.85 * human(), sd: PENTA[n.pos % 5], oct: Math.floor(n.pos / 5) });
        }
        break;
      }
    }
    return ev;
  }

  // ---------- energy: how upbeat a song is, 1 (calm) to 10 (peak time) ----------
  // Honest note: this mostly re-labels the style, nudged by the song's tempo inside its style's range and by how busy
  // its drums are in the Drop. Measured over 1000 songs per style (2026-12-08): 3am 2-3, deep 4-5, amapiano 6-7,
  // afro 8-9, club 9-10. Simple and repeatable.
  const STYLE_ENERGY = { late: 2, deep: 4, amapiano: 5, pianohouse: 6, afro: 7, progressive: 8, club: 8 };
  const LADDER = ['late', 'deep', 'amapiano', 'pianohouse', 'afro', 'progressive', 'club'];   // calmest to most upbeat
  function energy(song) {
    const S = C.STYLES[song.styleId], base = STYLE_ENERGY[song.styleId] || 5;
    const tempo = S ? (song.bpm - S.bpm[0]) / Math.max(1, S.bpm[1] - S.bpm[0]) : 0.5;    // 0 = slowest of its style, 1 = fastest
    const drop = song.sections[4].start, busy = C.songEvents(song, drop).filter((e) => ['clap', 'shaker', 'hats', 'drums'].includes(e.layer) && !e.voice).length;   // the percussion kit (2026-12-09) is left out, so energies stay as measured
    const e = base + Math.round(tempo) + (busy >= 30 ? 1 : 0);
    return Math.max(1, Math.min(10, e));
  }

  // ---------- "more upbeat" (+1) / "calmer" (-1): the next song, one rung up or down the style ladder ----------
  // Returns { styleId, seed, bpm, why }. At either end of the ladder it stays in the style and nudges the tempo.
  // opts.seed picks the new song's seed (otherwise one is worked out from the current song, so it is repeatable).
  function step(song, dir, opts) {
    opts = opts || {}; dir = dir < 0 ? -1 : 1;
    const at = Math.max(0, LADDER.indexOf(song.styleId)), to = at + dir;
    const seed = opts.seed !== undefined ? opts.seed | 0 : (((song.seed | 0) * 31 + 7 + (to + 1) * 1009) % 100000 + 100000) % 100000;
    const word = dir > 0 ? 'More upbeat' : 'Calmer';
    if (to < 0 || to >= LADDER.length) {
      const bpm = Math.max(100, Math.min(132, song.bpm + 2 * dir));
      return { styleId: song.styleId, seed, bpm, why: word + ': ' + C.STYLES[song.styleId].name + ', ' + bpm + ' (already the ' + (dir > 0 ? 'most upbeat' : 'calmest') + ' style, so the tempo moves instead)' };
    }
    const styleId = LADDER[to], bpm = C.makeSong(styleId, seed).bpm;
    return { styleId, seed, bpm, why: word + ': ' + C.STYLES[styleId].name + ', ' + bpm };
  }

  // ---------- describe a sound in words -> a recipe (no internet: it just looks for words it knows) ----------
  const WORDS = [
    [/\bwarm/, { bright: 0.35, wave: 'triangle' }], [/\bdark/, { bright: 0.2 }], [/\bbright|shiny|sparkl/, { bright: 0.8 }],
    [/\bsoft|gentle/, { attack: 0.08, level: 0.3 }], [/\bpluck|short|stab/, { attack: 0.002, decay: 0.2, hold: 0 }],
    [/\bbreath|airy/, { wave: 'triangle', attack: 0.06, room: 0.5 }], [/\blong|held|sustain/, { hold: 1, decay: 0.8 }],
    [/\bdeep|low|sub/, { octave: -1 }], [/\bhigh/, { octave: 1 }], [/\bwide|big|huge|super/, { width: 0.8 }],
    [/\bflute/, { wave: 'sine', attack: 0.05, hold: 1, decay: 0.15, bright: 0.5, octave: 1 }],
    [/\bbell|chime/, { wave: 'sine', fm: 3, ratio: 3.5, attack: 0.002, decay: 1.2, hold: 0, octave: 1 }],
    [/\bbrass|horn|trumpet/, { wave: 'sawtooth', attack: 0.04, hold: 1, decay: 0.1, bright: 0.55 }],
    [/\borgan/, { wave: 'square', attack: 0.004, hold: 1, decay: 0.08, bright: 0.5 }],
    [/\bpad|string/, { wave: 'sawtooth', attack: 0.6, hold: 1, decay: 0.8, bright: 0.32, width: 0.5, room: 0.5 }],
    [/\bdrum|perc|knock/, { wave: 'sine', pitchDrop: 1.6, attack: 0.002, decay: 0.2, hold: 0 }],
    [/\bnois|hiss|shake/, { wave: 'noise', attack: 0.004, decay: 0.08, hold: 0, bright: 0.9 }],
  ];
  function describe(text) {
    const t = String(text || '').toLowerCase(), recipe = { wave: 'sawtooth', attack: 0.01, decay: 0.3, hold: 1, bright: 0.5, width: 0, octave: 0, room: 0.3, level: 0.3 }, heard = [];
    for (const [re, set] of WORDS) { const m = t.match(re); if (m) { heard.push(m[0].trim()); Object.assign(recipe, set); } }
    const drum = /\bdrum|perc|knock|nois|hiss|shake/.test(t);
    const name = t.trim() ? t.trim().replace(/\s+/g, ' ').slice(0, 24).replace(/^./, (c) => c.toUpperCase()) : 'My sound';
    const pattern = drum ? 'conga' : (recipe.hold && recipe.attack >= 0.3 ? 'pad' : (/\bstab|organ|chord/.test(t) ? 'organ' : (recipe.hold ? 'hook' : 'marimba')));   // which note-writer suits it
    const role = { conga: 'perc', pad: 'pad', organ: 'chords', hook: 'lead', marimba: 'texture' }[pattern];
    return { name, kind: drum ? 'drum' : 'tuned', pattern, role, recipe, heard };
  }

  global.Extras = { CATALOG, COMING, IN_BAND, SLOTS, FADE_IN_BARS, FADE_OUT_BARS, LADDER, events, energy, step, describe, suggestSwap, coreClash, roleOf };
})(typeof window !== 'undefined' ? window : globalThis);
