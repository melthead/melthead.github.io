// chords.js — the chord maths behind the chord pads. No sound and no screen: it only answers questions.
//
// Why it exists: the pads must offer "any chord, but always reached in a nice way". That takes four small
// pieces of music theory, kept here so they can be tested without a browser (node test/chords-check.js):
//   1. which seven chords belong to a key;
//   2. which six chords sit "next door" to any chord (so you can walk from F major to A major in one step);
//   3. how to place a chord's notes so the fingers of an imaginary pianist move as little as possible;
//   4. how to spell a chord's name the way a pianist expects (Db in a flat key, never C#).
//
// A chord here is { root, quality }: root is 0-11 (0 = C, 1 = C#/Db ... 11 = B), quality is 'maj', 'min'
// or 'dim'. Three-note chords only: they are what the pads play, and they keep every rule below simple.
//
//   Chords.inKey(key, mode)        the 7 chords of the key: [{ deg, chord, name, dim }]
//   Chords.name(chord, key, mode)  "Db", "Fm", "Gdim", spelled to suit the key
//   Chords.keyName(key, mode)      "Bb dorian", spelled the same way as the chords
//   Chords.related(chord)          six neighbours, always in the same order: [{ chord, relation, label }]
//   Chords.voice(chord, prev)      MIDI notes [bass, three upper notes], lowest first
//   Chords.fits(chord, key, mode)  true when every note of the chord is in the key's scale
//   Chords.pcs(chord)              the chord's three notes as 0-11
//   Chords.scale(key, mode)        the key's seven notes as 0-11
(function (global) {
  'use strict';
  // The same scales the song writer uses (js/composer.js SCALES), copied so this file stands alone.
  const SCALES = { minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], major: [0, 2, 4, 5, 7, 9, 11] };
  const SHAPE = { maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6] };
  const SUFFIX = { maj: '', min: 'm', dim: 'dim' };
  const mod = (n, m) => ((n % m) + m) % m;

  const scale = (key, mode) => (SCALES[mode] || SCALES.minor).map((n) => mod(key + n, 12));
  const pcs = (chord) => SHAPE[chord.quality].map((n) => mod(chord.root + n, 12));
  const same = (a, b) => a.root === b.root && a.quality === b.quality;
  function fits(chord, key, mode) { const sc = scale(key, mode); return pcs(chord).every((p) => sc.indexOf(p) >= 0); }

  // ---- spelling ----
  // Note names are worked out on the "line of fifths": ... Db Ab Eb Bb F C G D A E B F# C# ...
  // Each step right is a fifth up. A key uses seven neighbours on that line, which is exactly why a flat key
  // has only flat names. So: find where the key sits on the line, then name each note by its place on it.
  const LETTERS = 'FCGDAEB';
  function nameAt(pos) {                                   // pos 0 = C, 1 = G, -1 = F, -2 = Bb ...
    const i = pos + 1, acc = Math.floor(i / 7);
    return LETTERS[mod(i, 7)] + (acc > 0 ? '#'.repeat(acc) : 'b'.repeat(-acc));
  }
  // Where the key's seven notes start on the line. Both scales are a major scale begun on another note
  // (minor = from its 6th note, dorian = from its 2nd), so find that major scale's home note first.
  // The range -6..5 means "six flats rather than six sharps", which matches the app's own key names (Eb, Ab, Bb).
  function homeOf(key, mode) {
    const parent = mod(key + (mode === 'dorian' ? 10 : (mode === 'major' ? 0 : 3)), 12);
    let f = mod(parent * 7, 12); if (f > 5) f -= 12;
    return f;
  }
  function linePlace(pc, f) {                              // this note's place on the line, among the 12 places nearest the key
    let p = mod(pc * 7, 12);
    while (p > f + 6) p -= 12;
    while (p < f - 5) p += 12;
    return p;
  }
  function noteName(pc, key, mode) { return nameAt(linePlace(mod(pc, 12), homeOf(key, mode || 'minor'))); }
  // A chord from outside the key has two possible names (C#m or Dbm). Take the one nearest the key on the
  // line (sharps in a sharp key, flats in a flat key), unless spelling its three notes would need an awkward
  // name such as F flat or a double sharp. That is why even a flat key shows "C#m": Db minor would contain an F flat.
  function readable(place, quality) {
    const third = place + (quality === 'maj' ? 4 : -3), fifth = place + (quality === 'dim' ? -6 : 1);
    return place >= -6 && place <= 10 &&                                     // the chord's own name: Gb ... A#, never "Cb" or "E#"
      [third, fifth].every((q) => q >= -7 && q <= 11);                       // its other notes: nothing stranger than one flat or sharp
  }
  function name(chord, key, mode) {
    const root = mod(chord.root, 12);
    const own = homeOf(root, chord.quality === 'maj' ? 'major' : 'minor');   // the key this chord would be "home" in
    if (key === undefined || key === null) return nameAt(linePlace(root, own)) + SUFFIX[chord.quality];
    const f = homeOf(key, mode);
    if (fits(chord, key, mode)) return nameAt(linePlace(root, f)) + SUFFIX[chord.quality];   // in the key: its one correct name
    const p = linePlace(root, own), centre = f + 2;
    const options = [p, p + 12, p - 12].filter((q) => readable(q, chord.quality)).sort((x, y) => Math.abs(x - centre) - Math.abs(y - centre));
    return nameAt(options.length ? options[0] : p) + SUFFIX[chord.quality];
  }
  const keyName = (key, mode) => noteName(key, key, mode) + ' ' + mode;

  // ---- the seven chords of a key ----
  // Stack every other note of the scale on each of its seven notes. The gaps decide the chord's colour:
  // a wide then narrow gap is major, narrow then wide is minor, narrow then narrow is diminished (the tense
  // one, which the pads grey out but still play).
  function inKey(key, mode) {
    const sc = SCALES[mode] || SCALES.minor;
    return sc.map((n, deg) => {
      const third = mod(sc[(deg + 2) % 7] - n, 12), fifth = mod(sc[(deg + 4) % 7] - n, 12);
      const chord = { root: mod(key + n, 12), quality: fifth === 6 ? 'dim' : (third === 4 ? 'maj' : 'min') };
      return { deg, chord, name: name(chord, key, mode), dim: chord.quality === 'dim' };
    });
  }

  // ---- six neighbours of any chord ----
  // Always the same six moves, in the same order, so each pad of the "Where next" row always means the same
  // thing and your hand can learn it. Every move either shares notes with the chord you are on or shifts the
  // whole shape evenly, which is why each one sounds like a step and not a mistake.
  //   label          theory name                 from F major      shares
  //   twin           relative major / minor      D minor           2 notes
  //   darker/brighter parallel minor / major     F minor           2 notes
  //   lift           a fifth up (dominant side)  C major           1 note
  //   settle         a fifth down (subdominant)  Bb major          1 note
  //   bright jump    a major third up, same kind A major           1 note   (the film-music "chromatic mediant")
  //   moody jump     a minor third up, same kind Ab major          1 note   (major to major; minor keeps 1 too)
  // A diminished chord has no settled twin of its own, so it is treated as the minor chord on the same note:
  // every way out of it lands on a stable major or minor chord.
  function related(chord) {
    const q = chord.quality === 'dim' ? 'min' : chord.quality, r = chord.root;
    const flip = q === 'maj' ? 'min' : 'maj';
    const at = (semis, quality) => ({ root: mod(r + semis, 12), quality });
    return [
      { chord: at(q === 'maj' ? 9 : 3, flip), relation: 'relative', label: 'twin' },
      { chord: chord.quality === 'dim' ? at(0, 'min') : at(0, flip), relation: 'parallel', label: q === 'maj' ? 'darker' : 'brighter' },
      { chord: at(7, q), relation: 'fifth up', label: 'lift' },
      { chord: at(5, q), relation: 'fifth down', label: 'settle' },
      { chord: at(4, q), relation: 'major third up', label: 'bright jump' },
      { chord: at(3, q), relation: 'minor third up', label: 'moody jump' },
    ];
  }

  // ---- placing the notes (voicing) ----
  // The three upper notes live between G below middle C (55) and the C above it (72): the warm middle of an
  // electric piano. The bass note is the chord's root, one of the twelve notes from 36 to 47.
  // Because the notes are picked fresh inside that window every time, they can never creep up or down the
  // keyboard, however long you wander.
  const LO = 55, HI = 72, BASS_LO = 36, CENTRE = 63.5;
  function candidates(chord) {                             // every way to place the three notes inside the window
    let sets = [[]];
    for (const pc of pcs(chord)) {
      const next = [];
      for (let m = LO; m <= HI; m++) if (m % 12 === pc) for (const s of sets) next.push(s.concat(m));
      sets = next;
    }
    return sets.map((s) => s.sort((a, b) => a - b));
  }
  const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  function movement(a, b) {                                // the least total distance three fingers travel from a to b
    let best = Infinity;
    for (const o of ORDERS) { const d = Math.abs(a[0] - b[o[0]]) + Math.abs(a[1] - b[o[1]]) + Math.abs(a[2] - b[o[2]]); if (d < best) best = d; }
    return best;
  }
  function voice(chord, prev) {
    const bass = BASS_LO + mod(chord.root, 12);
    const before = (prev || []).filter((m) => m >= LO && m <= HI).slice(-3);   // accepts a whole earlier voicing: the bass is ignored
    let best = null, bestScore = Infinity;
    for (const c of candidates(chord)) {
      const span = c[2] - c[0], wide = Math.max(0, span - 12);                 // wider than an octave sounds hollow: avoid when it costs nothing
      let score;
      if (before.length === 3) {
        // First rule: a note both chords share stays exactly where it is. Second: the rest move as little as possible.
        const kept = c.filter((m) => before.indexOf(m) >= 0).length;
        score = -100 * kept + movement(before, c) + 0.25 * wide;
      } else {
        score = span + Math.abs((c[0] + c[1] + c[2]) / 3 - CENTRE);             // no "before": a close shape in the middle
      }
      if (score < bestScore - 1e-9) { bestScore = score; best = c; }
    }
    return [bass].concat(best);
  }

  const api = { SCALES, scale, pcs, same, fits, name, noteName, keyName, inKey, related, voice, movement, RANGE: { lo: LO, hi: HI, bassLo: BASS_LO, bassHi: BASS_LO + 11 } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.Chords = api;
})(typeof window !== 'undefined' ? window : null);
