// composer.js — the "song maker". No sound happens here: this file only decides WHAT to play.
//
// A song is invented from two things: a style (the rules) and a seed (a number that drives every
// "random" choice). The same style + seed always gives exactly the same song.
//
// Musical time: 1 bar = 16 steps (sixteenth notes). Chords change every 2 bars; 4 chords = an 8-bar loop.
// Patterns are written as 16 characters, one per step:   x = loud   o = medium   - = soft   . = silent
//
// THE RULE (AGENTS.md, "How we make music: rhythm first"): every part starts from a written rhythm with its accents,
// then notes (accents on chord notes), then tone; and it is shaped over 8 bars, not one. Models: the bass
// (bassPat) and the solo (SOLO_CELLS, makeSolo). A random note length or random hit is a bug.
(function (global) {
  'use strict';

  // A tiny repeatable random-number generator. Same seed in, same numbers out.
  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (r, list) => list[Math.floor(r() * list.length)];
  const pat = (s) => Array.from(s, (c) => ({ x: 1, o: 0.7, '-': 0.4 }[c] || 0));

  // Scales: the 7 notes a song is allowed to use, as steps above the key note.
  const SCALES = { minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], major: [0, 2, 4, 5, 7, 9, 11] };
  const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  // Chord loops, written as scale positions (0 = the home chord). Each scale gets its own list,
  // chosen so no loop lands on that scale's one sour (diminished) chord.
  const PROGS = {
    minor: [[0, 5, 2, 6], [5, 6, 0, 0], [0, 6, 5, 6], [0, 3, 5, 4]],
    dorian: [[0, 3, 0, 3], [0, 2, 3, 6], [0, 6, 3, 0], [0, 1, 3, 0]],
    major: [[0, 4, 5, 3], [5, 3, 0, 4], [3, 0, 4, 5], [0, 5, 3, 4], [3, 4, 5, 0]],   // its sour chord is the 7th (position 6)
  };
  const SOUR = { minor: 1, dorian: 5, major: 6 };   // each scale's one diminished chord
  const PENTA = [0, 2, 3, 4, 6];   // 5 "always safe" scale positions for melodies (sax, sparkles)
  // In major those five would include the 4th and the 7th, which rub against the home chord: major leaves them out instead.
  const PENTA_MAJOR = [0, 1, 2, 4, 5], pentaOf = (mode) => (mode === 'major' ? PENTA_MAJOR : PENTA);
  const GUITAR_CHORD = [0, 4, 7, 9, 11];   // guitar chord shape, low string to high: root, fifth, root, third, fifth

  // Section plan for every song: which layers are in, and for how many bars.
  const SECTIONS = [
    { name: 'Intro', bars: 8, on: ['kick', 'shaker', 'drums', 'strings', 'bells'] },   // kick since 2026-12-09: every song starts with a pulse
    { name: 'Build', bars: 8, on: ['kick', 'shaker', 'hats', 'drums', 'bass', 'strings', 'pluck', 'guitar'] },
    { name: 'Groove', bars: 16, on: ['kick', 'clap', 'shaker', 'hats', 'drums', 'bass', 'strings', 'keys', 'guitar', 'LEAD'] },
    { name: 'Breakdown', bars: 8, on: ['shaker', 'strings', 'keys', 'bells', 'sax', 'guitar', 'clap'] },   // clap: only the roll into the Drop (see songEvents)
    { name: 'Drop', bars: 16, on: ['kick', 'clap', 'shaker', 'hats', 'drums', 'bass', 'strings', 'pluck', 'guitar', 'sax', 'bells', 'keys'] },
    { name: 'Outro', bars: 8, on: ['kick', 'clap', 'shaker', 'hats', 'drums', 'bass'] },
  ];
  // Gradual rises inside a section, so layers grow in instead of switching on at full strength.
  // [from, to, bars]: the layer starts at `from` times its normal level and reaches `to` after `bars` bars.
  // Never the Intro (it loops during a blend) and never kick or bass (the mixer needs them at full level at once).
  const RAMPS = {
    Build: { hats: [0.5, 1, 6], pluck: [0.35, 1, 8], guitar: [0.35, 1, 8], strings: [0.6, 1, 8] },
    Groove: { LEAD: [0.45, 1, 6] },
    Breakdown: { strings: [0.6, 1, 8], keys: [0.7, 1, 6] },
  };
  const RIFF_TONES = [7, 9, 11, 13, 14];   // the piano riff's notes: the chord's root, third, fifth and seventh one octave up, and the root two octaves up
  const RIFF_IN = { Breakdown: true, Drop: true };   // sections where the piano riff plays (plus the Groove, when keys is the song's featured lead)
  // 2026-12-10, listener: "not high enough piano pitch", "needs to be louder", so the riff went up an octave and to 1.4. That went too
  // far: 2026-12-30, "I hate that twinkle", then "the high piano is the thing that bugs me". So: an octave lower again (see songEvents),
  // softer, a rhythm with gaps, and a rounder sound (`mellow` in js/instruments.js). TUNE_VEL is the hook the piano plays in the two
  // bright styles before the Drop: as it was.
  const RIFF_VEL = 0.87, TUNE_VEL = 1.4, SOLO_VEL = 1.25;
  // The riff's rhythm, 2 bars: a short call, a rest, a short answer. Eighth notes, accents on the beat. (Until 2026-12-30 one bar, twice:
  // six notes, then the same six again.)
  const RIFF_CELLS = ['x.....o.x....... ....x.o.x.......', 'x...o.o......... ....x...o.......', 'o.o.x........... ....o.o.x...o...', 'x.....o.....x... ........o.o.x...'];
  // The solo (added 2026-12-10, after "the solos lack speed, creativity, beat"): a fast plucked line that grows out
  // of the sax tune. Rhythm comes first, like the bass: one-bar cells in sixteenths with accents written in.
  //   x = accent (lands on a chord note)   o = medium   - = soft   g = ghost (barely there)   . = rest
  const SOLO_CELLS = [
    'x.ox.o.x..x.o.x.',   // 3+3+2: the Afro house push
    'x..x..x.x.ox.x..',   // tresillo, then a quick pair
    '..x.xo.x..x.xo.x',   // starts off the beat
    'x.gxo.x.gxo.x.x.',   // ghost notes before each accent
    '.xox.x.ox.xo.x.x',   // all off the beat: very syncopated
    'x.x.o.xgx.o.xox.',   // busy, for the second half
  ];
  const SOLO_RUN = 'xoxoxoxox.x.o.x.';     // bar 6 of the phrase: a run of sixteenths up and back down
  const soloPat = (str) => Array.from(str, (c) => ({ x: 1.05, o: 0.75, '-': 0.5, g: 0.3 }[c] || 0));
  const SOLO_TOP = 9;
  const CLUB_DROP = { hats: 'xgogxgogxgoxxgog', claps: '.......g...g...g', clapRun: '.......g....oxox' };   // see songEvents: the Club Drop                       // highest chord position the solo reaches (cd 9 = the third, an octave up)

  // ---------- the backing band, rhythm first (2026-12-09) ----------
  // Until now the bed under the solo (strings, keys chords, bell guitar, the pluck pattern, sax, shaker, clap, hi-hats)
  // was one bar written once and repeated, with note lengths and fill taps picked at random. Now every one of them
  // starts from WRITTEN cells, one character per sixteenth, four cells per part: [A, B, C, T].
  //   A = the statement   B = the answer (leaves space)   C = the change in bar 4   T = the turnaround in bar 8
  // An 8-bar phrase plays them as  A B A C | A B A T.  In bars 5 and 6 the tuned parts go higher.
  //   x = accent   o = medium   - = soft   g = ghost (barely there)   . = rest
  //   , = a ghost that is only played the second time round a 16-bar section (so the repeat is not a copy)
  // The Intro and Outro play the cells without their ghosts (lighter). Accents sit on the kick's grid (the beat or the
  // "and" between two kicks), never on a swung sixteenth; in the swung styles the high parts stay on the eighth notes.
  // THE OFF SWITCH: add ?backing=old to the page address (or BACKING=old for the Node checks and renders) and every
  // part below plays exactly as it did before. Read here, once.
  const BACKING_FLAG = (() => {
    try {
      if (global.location && /[?&]backing=old(&|$)/.test(global.location.search || '')) return 'old';
      if (typeof process !== 'undefined' && process.env && process.env.BACKING === 'old') return 'old';
    } catch (e) { /* no page address here: the new parts */ }
    return 'new';
  })();
  let backing = BACKING_FLAG;
  const FORM = [0, 1, 0, 2, 0, 1, 0, 3];                       // which cell each bar of the 8 plays: A B A C A B A T
  const BK = { x: 1, o: 0.72, '-': 0.5, g: 0.3 };              // loudness of each character
  // Strings: a letter starts a bowed note and each = holds it one more sixteenth. Capital = loud, small = soft.
  //   S s  the whole chord    U u  the whole chord with its top note raised to the root (the line climbs)
  //   H h  the two high players only (violins)    L l  the two low players only (cello and viola)
  // [loudness, which players, top note]
  const STR = { S: [1, 'full', 6], s: [0.7, 'full', 6], U: [1, 'full', 7], u: [0.7, 'full', 7], H: [0.85, 'high', 6], h: [0.6, 'high', 6], L: [0.8, 'low', 6], l: [0.55, 'low', 6], ',': [0.5, 'high', 6] };
  // Bell guitar: D d = down-strum (loud, medium)   u = up-strum   P p = one picked note (loud, medium)   g = a muted "chk"
  // [loudness, 0 down / 1 up / 2 picked, how long before the hand damps it]
  const GTR = { D: [1, 0, 2.6], d: [0.8, 0, 1.8], u: [0.6, 1, 1.2], P: [0.92, 2, 2.2], p: [0.74, 2, 2.2], g: [0.3, 1, 0.6] };
  const KEYS_LEN = { short: { x: 2.4, o: 1.6, '-': 1.2, g: 0.8 }, long: { x: 7, o: 4, '-': 2, g: 1 } };   // a chord's length is set by its accent
  const SAX_VEL = { x: 0.95, o: 0.8, '-': 0.62, ',': 0.45 }, SAX_LEN = { x: 6, o: 4, '-': 2, ',': 1 };   // the longest each sax note may ring
  const PLUCK_UP = { 0: 2, 2: 4, 4: 6, 6: 7, 7: 9 };           // "go higher": each chord note's next chord note up
  // Sax: two-bar cells (bars separated by a space), all on the eighth notes so swing never drags a note late.
  // Each pair is [the phrase, its answer]. A note rings until the next one; the last note is the long one.
  const SAX_CELLS = [
    ['x.o.o...x...o.o. x.....o.x.......', '..x.o.o.x...o... x.o.x...,.......'],   // 0 busy: afro
    ['x.....o.x....... o.o.x...........', '....x...o.o.x... x.......o...,...'],   // 1 laid back
    ['x.....o.....x... o.....x.........', 'x.....o.....o.x. ....x.....o...,.'],   // 2 3+3+2
    ['x.x...o.x.x..... o.o.x...x.......', 'x.x...o.x...o.o. x.......x...,...'],   // 3 punchy: club
    ['x.......o....... x...........o...', '....x.......o... x.......,.......'],   // 4 slow: 3am
  ];
  // Every style's cells. keys, guitar and pluck have one set of four per old pattern of that style (the song keeps the
  // one it always had: cell A lands on the same steps as before, now with accents). hats: T t = open hat (loud, medium).
  // tapFill = the two hand-drum fills (h high, l low) on the last beat of an 8-bar phrase, played in turn.
  // bass: the line the song always had stays; c = the pickup that replaces its last beat in bar 4, t = the two
  //   turnarounds that replace its second half in bar 8 (played in turn). [rhythm, notes: r root, f fifth, R root an octave up]
  const BACK = {
    afro: {
      strings: ['S====.s====.U===', 'l=====h===,=s=..', 'S=..S=..h=====..', 'l===s===S===U=..'],
      keys: [['..x..o..,.x..-..', '..x..o..g.o.....', '..x..o.x..o..-.g', '..x..o....x.o.x.'],
             ['...x..o...x..,..', '...x..o...o..g..', '...x..o.g.x...-.', '...x..o...x..xo.']],
      guitar: [['D..u.pd..u.pD.u.', 'D..u.pd..ugp.,u.', 'D..u.pD.gu.pd.u.', 'D..u.pd..u.pDuDu'],
               ['p.D.pu.dp.D.pu.d', 'p.D.pu.dp.d.g.u,', 'p.D.pu.dP.D.pugd', 'p.D.pu.dp.D.puDu'],
               ['D.p.u.dp..u.D.p.', 'D.p.u.dp.,u.g.p.', 'D.p.u.dpg.u.D.pg', 'D.p.u.dp..u.DuDu']],
      pluck: [['x.-.o.-.x.-.o.-.', 'x.-.o.-.x.g.o.,.', 'x.-.o.-gx.-.o.-.', 'x.-.o.-.x.o.x...'],
              ['x..o..x..o..x.o.', 'x..o..x..o..-.g,', 'x..o..x.go..x.o.', 'x..o..x.xo..x...']],
      clap: ['....o..,....o...', '....o.....g.o.-.', '....o..g.g..o...', '....o.....-.ogo.'],
      shaker: ['x-x-o-x-o-x-o-x-', 'o-x-o-xgo-x-o-x,', 'o-x-o-x-o-xxo-x-', 'o-x-o-x-o-x-xoxo'],
      hats: ['x.T-o.T-x.T-o.T-', 'x.T-o.Tgx.T-o.T,', 'x.T-o.T-x.Tgo-T-', 'x.T-o.T-x.T-xoTo'],
      tapFill: ['hhll', 'h.hl'], bass: { c: ['..o.', '..R.'], t: [['x..o..x.', 'r..R..f.'], ['x.o...ox', 'r.f...rR']] }, sax: [0, 2],
    },
    deep: {
      strings: ['S==========.....', '....h=====,=l===', 'S=====..U=====..', 's===..S===..U==='],
      keys: [['..x...o.....x...', '..x...o.,.g.-...', '..x...o..-..x..g', '..x...o...x...x.'],
             ['x..o..x.....,...', 'x..o..-...g.....', 'x..o..x.....-.g.', 'x..o..x...o..x..'],
             ['..x..o....x...,.', '..x..o....-..g..', '..x..o.g..x.....', '..x..o....x..ox.']],
      guitar: [['..d...u.....d...', '..d...u...p...,.', '..d...u.g...d.p.', '..d...u...d.u.D.'],
               ['..D.......u.p...', '..D...g...u...,.', '..D.....p.u.p...', '..D...u...u.D.u.']],
      pluck: [['..o...x...-...o.', '..o...x.,.g.....', '..o...x.-.o...g.', '..o...x.o.x.....']],
      clap: ['....x.......x...', '....x.......x.,g', '....x..g....x...', '....x.....g.x.g.'],
      shaker: ['..-...o...-...o.', '..-...o.-.-.,.o.', '..-.-.o...-...o-', '..-...o...-.-.oo'],
      hats: ['o.T.-.T.o.T.-.T.', 'o.T.-.T-o.T.-,T.', 'o.T.-.T.o.Tg-.T.', 'o.T.-.T.o.T.-oT-'],
      tapFill: ['..hl', '.h.l'], bass: { c: ['..-.', '..f.'], t: [['x...o.-.', 'r...f.R.'], ['x..o..o.', 'r..r..f.']] }, sax: [1, 2],
    },
    amapiano: {
      strings: ['....S=====..h=..', 's=======..,=U=..', '....S===..h=..l=', 'S=..S=..U======='],
      keys: [['x.....o...x.....', 'x.....o.,...-...', 'x...g.o...x...g.', 'x.....o...x.o...'],
             ['x.........o...,.', 'x.......g.o.....', 'x.....-...o.....', 'x.........o...x.']],
      guitar: [['P.p...p...P.p...', 'P.p...p.,.p...g.', 'P.p.g.p...P.p...', 'P.p...p...P.p.P.'],
               ['D.....u...p...p.', 'D.....u.,.p.....', 'D...g.u...p...p.', 'D.....u...p.u.d.']],
      pluck: [['..x...o...x...o.', '..x...o.g.-...,.', '..x.-.o...x.g.o.', '..x...o...x.o...']],
      clap: ['....o.......o...', '....o.....g.o.,.', '........o.....g.', '....o...-.o.o.o.'],
      shaker: ['x-o-o-x-o-o-x-o-', 'x-o-o-x-o-o-x-o,', 'x-o-x-o-x-o-x-o-', 'x-o-o-x-o-o-xoxo'],
      hats: ['o-t-o-t-o-t-o-t-', 'o-t-o-tgo-t-o-t,', 'x-t-o-t-x-t-o-t-', 'o-t-o-t-o-t-ogtg'],
      tapFill: ['h.ll', 'hh.l'], bass: { c: ['o.x.', 'f.R.'], t: [['x.ox..xo', 'r.rR..fr'], ['x..x.oxo', 'r..f.rRR']] }, sax: [1, 2],
    },
    club: {
      strings: ['S=....S=....U=..', 'h=========,.S=..', 'S=..S=..S=..U===', 's=======S=====U='],
      keys: [['..x...o...x...o.', '..x...o.,.x.g.o.', '..x..go...x...og', '..x...o...x.x.x.'],
             ['x..o..x..o..x...', 'x..o..x..o..-.g,', 'x..o..x.g.o.x...', 'x..o..x..o..x.xo']],
      guitar: [['..D...d...D...d.', '..D...d.g.D...du', '..D..gd...D.u.d.', '..D...d...D.d.Du'],
               ['D.ud.ud.D.ud.ud.', 'D.ud.ud.D.ud.g.,', 'D.ud.udgD.ud.ud.', 'D.ud.ud.D.udDuDu']],
      pluck: [['x..o..x.o..o..x.', 'x..o..x.o..-..g,', 'x..o..x.o.go..x.', 'x..o..x.o.xox...'],
              ['x.-.o.-.x.-.o.-.', 'x.-.o.-.x.-.g.,.', 'x.-.o.-gx.-.o.-.', 'x.-.o.-.xox.x...']],
      clap: ['....x.......x...', '....x.......x.-,', '....x..g....x..g', '....x..g..g.xgo-'],
      shaker: ['-.x--.x--.x--.x-', '-.x--.x--.x--gx,', '-.x--.x--.xg-.x-', '-.x--.x--.x-oxox'],
      hats: ['o-T-o-T-o-T-o-T-', 'o-T-o-T-o-Tgo-T,', 'x-T-o-T-x-Tgo-T-', 'o-T-o-T-o-T-xoTo'],
      tapFill: ['hlhl', 'hhll'], bass: { c: ['..xo', '..rR'], t: [['..x.x.xo', '..r.r.fR'], ['..x...xx', '..r...RR']] }, sax: [3, 0],
    },
    late: {
      strings: ['s=====S=========', 'h===========l===', 'S===========,=..', 'l=======h===U==='],
      keys: [['x...............', 'x.........-...,.', 'x.....g.........', 'x...........o...'],
             ['......x.........', '......x.....-.,.', '..g...x.........', '......x.......o.']],
      guitar: [['D...............', 'D.........p...,.', 'D.....g.....p...', 'D...........u.p.'],
               ['D.....p.....u...', 'D.....p.....,...', 'D.....p...g.u...', 'D.....p.....u.d.']],
      pluck: [['......o.......-.', '......o...,.....', '..g...o.......-.', '......o...-.o...']],
      clap: ['............o...', '....-.......o.,.', '............o..g', '....-.....-.o...'],
      shaker: ['..-...o...-...o.', '..-...o...-.g.o,', '..-...o.......o.', '..-...o...-...o-'],
      hats: ['....-.t.....-.t.', '....-.t...g.-.t,', '......t.....-.t.', '....-.t...-.-.tg'],
      tapFill: ['...l', '..h.'], bass: { c: ['..-.', '..f.'], t: [['....o.-.', '....f.r.'], ['..o.....', '..R.....']] }, sax: [4, 1],
    },
    pianohouse: {   // the piano chords are the hook: pushed ahead of the beat, the same two bars coming round, a run in bar 8
      strings: ['S=======....h===', 'l=======,=..U===', 'S=====..h=====..', 's===S===S===U==.'],
      keys: [['x..x..x...x..o..', 'x..x..x...o.x.g,', '..x..x..x..x..o.', 'x..x..x.x.xox.xo'],
             ['x.x..x.x..x.x...', 'x.x..x.x..x..og,', 'x.x..x.o.x..x.-.', 'x.x..x.x.xo.x.xo'],
             ['..x..x.-x..x..x.', '..x..x.-x.o..xg,', 'x..x..x..o..x.g.', '..x..x..x.x.xoxo']],
      guitar: [['..d...u...d...u.', '..d...u.g.d...,.', '..d..gu...d.u.p.', '..d...u...D.u.Du']],
      pluck: [['x.-.o.-.x.-.o.-.', 'x.-.o.-.x.g.o.,.', 'x.-.o.-gx.-.o.-.', 'x.-.o.-.xox.x...'],
              ['..x..o..x..o..x.', '..x..o..x..g..,.', '..x..o.gx..o..x.', '..x..o..x.oxx...']],
      clap: ['....x.......x...', '....x.......x.-,', '....x..g....x...', '....x..g..o.x.oo'],
      shaker: ['o-x-o-x-o-x-o-x-', 'o-x-o-xgo-x-o-x,', 'o-x-o-x-ogx-o-x-', 'o-x-o-x-o-x-xoxo'],
      hats: ['g.T-g.T-g.T-g.T-', 'g.T-g.Tgg.T-g.T,', 'g.T-g.T-o.Tgo.T-', 'g.T-g.T-g.T-xoTo'],
      tapFill: ['..hl', 'h.hl'], bass: { c: ['x.o.', 'f.R.'], t: [['x..x..xo', 'r..R..fR'], ['x.ox..xx', 'r.rR..fR']] }, sax: [2, 0],
    },
    progressive: {   // rolling bass, open hats between the kicks, wide held chords; the piano has the Breakdown to itself
      strings: ['S=======s=====..', 'S=======h=====,=', 'S=====S=====U=..', 'S===S===S=U=U=..'],
      keys: [['x..x..x...x...o.', 'x..x..x...o...g,', 'x..x..x..x..o.-.', 'x..x..x.x.xo..xo'],
             ['x.....x...x.....', 'x.....x...o...g,', 'x...o.x...x.o.-.', 'x...x...x.xox.o.']],
      guitar: [['..p...p...p...p.', '..p...p.g.p...,.', '..p..gp...d...p.', '..p...p...d.p.Du']],
      pluck: [['x..x..x.o..x..x.', 'x..x..x.o..g..,.', 'x..x..xgo..x..x.', 'x..x..x.oxoxx...'],
              ['x.o-x.o-x.o-x.o-', 'x.o-x.o-x.g-o.,-', 'x.o-x.ogx.o-x.o-', 'x.o-x.o-xoxox...']],
      clap: ['....x.......x...', '....x.......x..,', '....x..g....x...', '....x..g....x.ox'],
      shaker: ['-.x--.x--.x--.x-', '-.x--.x--.x--gx,', '-.x--.x--.xg-.x-', '-.x--.x--.x-oxox'],
      hats: ['-.T--.T--.T--.T-', '-.T--.T--.Tg-.T,', 'o.T--.T-o.Tg-.T-', '-.T--.T--.T-xoTo'],
      tapFill: ['...l', '..hl'], bass: { c: ['oxxo', 'rRfR'], t: [['..xo.oxx', '..rr.ffR'], ['..x.xoxo', '..r.fRfR']] }, sax: [4, 2],
    },
  };

  // The styles. bpm = tempo range. swing = how late the off-beat steps land (0 = stiff, 0.15 = lazy).
  // mix = how forward each layer is in this style (1 = normal, 0 = never used).
  // hat = open hi-hats, hatC = closed hi-hats. guitarPat: x = down-strum, o = up-strum, - = one picked note.
  const STYLES = {
    afro: {
      name: 'Afro house', bpm: [120, 124], swing: 0.08, bass: 'sub', dorian: 0.4, keysLong: false,
      kick: ['x...x...x...x...'], clap: ['....o.......o...', '....o..-....o...'],
      shaker: ['-o-x-o-x-o-x-o-x'], hat: ['..x...x...x...x.'], hatC: ['x.o-x.o-x.o-x.o-', 'o-.-o-.-o-.-o-.-'],
      guitarPat: ['x..o.-x..o.-x.o.', '-.x.-o.x-.x.-o.x', 'x.-.o.x-..o.x.-.'],
      hi: ['...x..x...-x..x.', '..x..x.-..x..x..', '.x..x..x..x.-.x.'], lo: ['.......o...o...x', '....o......o..o.'],
      bassPat: ['x..o..x...o..o..', 'x..x..o...x.o...'], keysPat: ['..x..x....x..o..', '...x..x...x.....'],
      pluckPat: ['x.-.o.-.x.-.o.-.', 'x..o..x..o..x.o.'],
      mix: { hats: 1, guitar: 1.15, drums: 1.15, strings: 1, sax: 1, bells: 1, pluck: 1, keys: 0.9 }, leads: ['sax', 'pluck', 'bells'],
    },
    deep: {
      name: 'Deep house', bpm: [118, 122], swing: 0.1, bass: 'sub', dorian: 0.6, keysLong: false,
      kick: ['x...x...x...x...'], clap: ['....x.......x...'],
      shaker: ['..-...-...-...-.', '-.-.-.-.-.-.-.-.'], hat: ['..x...x...x...x.'], hatC: ['-.-.-.-.-.-.-.-.', 'o--.o--.o--.o--.'],
      guitarPat: ['....o.......o...', '..x.......o..-..'],
      hi: ['......o......o..', '..........o.....'], lo: ['...........o....', '................'],
      bassPat: ['x.....o.x..o....', '..x...x...x..o..'], keysPat: ['..x...x.....x...', 'x..x..x.........', '..x..x....x.....'],
      pluckPat: ['....o.......o...'],
      mix: { hats: 1, guitar: 0.6, drums: 0.6, strings: 1.1, sax: 0.8, bells: 0.7, pluck: 0.6, keys: 1.3 }, leads: ['keys', 'sax', 'bells'],
    },
    amapiano: {
      name: 'Amapiano', bpm: [110, 114], swing: 0.12, bass: 'log', dorian: 0.6, keysLong: true,
      kick: ['o...o...o...o...', 'o.....o...o.....'], clap: ['....o.......o...', '........o.......'],
      shaker: ['xoxoxoxoxoxoxoxo', 'x-ox-ox-x-ox-ox-'], hat: ['..o...o...o...o.'], hatC: ['o-o-o-o-o-o-o-o-', 'x--ox--ox--ox--o'],
      guitarPat: ['-..-..-...-..-..', 'x.....o...-...-.'],
      hi: ['..x..x....x..x..', '...x..x..x...x..'], lo: ['.....o.....o...o', '......o.......o.'],
      bassPat: ['x..x..o...x.o.x.', 'x.....x..x..o.xo', 'x..o...x..x...x.'], keysPat: ['x.....o...x.....', 'x.........o.....'],
      pluckPat: ['..o...o...o...o.'],
      mix: { hats: 0.8, guitar: 0.75, kick: 1.3, drums: 0.9, bass: 1.2, strings: 0.9, sax: 0.9, bells: 0.9, pluck: 0.5, keys: 1.25 }, leads: ['keys', 'bells', 'sax'],
    },
    club: {
      name: 'Club mix', bpm: [124, 128], swing: 0.03, bass: 'sub', dorian: 0.3, keysLong: false,
      kick: ['x...x...x...x...'], clap: ['....x.......x...', '....x.......x.-.'],
      shaker: ['-o-o-o-o-o-o-o-o'], hat: ['..x...x...x...x.'], hatC: ['o-o-o-o-o-o-o-o-', 'xoxoxoxoxoxoxoxo'],
      guitarPat: ['..x...x...x...x.', 'x.ox.ox.x.ox.ox.'],
      hi: ['...o......o.....', '......o.......o.'], lo: ['................'],
      bassPat: ['..x...x...x...x.', 'x.x...x.x.x...x.'], keysPat: ['..x...x...x...x.', 'x..x..x..x..x...'],
      pluckPat: ['x..x..x.x..x..x.', 'x.x.x.x.x.x.x.x.'],
      mix: { hats: 1.2, guitar: 0.85, kick: 1.05, drums: 0.6, strings: 0.9, sax: 1, bells: 0.9, pluck: 1.2, keys: 1 }, leads: ['pluck', 'sax', 'bells'],
    },
    late: {
      name: '3am mix', bpm: [116, 120], swing: 0.14, bass: 'sub', dorian: 0.5, keysLong: true,
      kick: ['x...x...x...x...'], clap: ['............o...', '....-.......o...'],
      shaker: ['..-...-...-...-.'], hat: ['......o.......o.'], hatC: ['....-.......-...', '-...-...-...-...'],
      guitarPat: ['x...............', 'x.....-.....o...'],
      hi: ['.......-.....o..', '..........-.....'], lo: ['...o............', '................'],
      bassPat: ['x.........o.....', 'x......o........'], keysPat: ['x...............', '......x.........'],
      pluckPat: ['......o.......-.'],
      mix: { hats: 0.6, guitar: 0.6, kick: 0.9, clap: 0.7, drums: 0.5, bass: 1.1, strings: 1.3, sax: 0.6, bells: 1.2, pluck: 0.6, keys: 1.1 }, leads: ['bells', 'keys', 'sax'],
    },
    // ---- 2026-12-25: two brighter styles. New styles always go LAST: a song code's dice depend on its style's place in this list.
    // Extra settings only these two use:
    //   major   how many of its songs are in a major key (the rest are minor)
    //   bars    how long each of the six sections is (Intro, Build, Groove, Breakdown, Drop, Outro)
    //   lift    how much louder the Breakdown's instruments play: with no kick and bass, the piano fills the room
    //   roll    how many bars the snare rolls before the Drop, with a rising rush of noise under it
    //   evenBass  dB taken off a bass note for each semitone above A1 (4 dB at most). High bass notes sound louder, so songs
    //           in E flat or D crowded the kick while songs in A or C did not (measured 2026-12-25: 2.9 to 3.9 dB)
    //   hook    rhythms of the lead's tune, two bars each (x = accent, o = a soft step on the way, = holds the note), in place
    //           of the fast solo: see makeHook. The piano plays it through once in the last 8 bars before the Drop
    //   tones   which of the brighter voices a layer plays with (js/instruments.js: grand = piano, saw = stacked saws);
    //           a list is [in the Breakdown, everywhere else before the Drop, in the Drop]
    //   folder  the song numbers in the DJ's folder
    pianohouse: {
      name: 'Piano house', bpm: [122, 126], swing: 0.04, bass: 'sub', dorian: 0, major: 0.65, keysLong: false,
      kick: ['x...x...x...x...'], clap: ['....x.......x...'],
      shaker: ['o-x-o-x-o-x-o-x-'], hat: ['..x...x...x...x.'], hatC: ['o..-o..-o..-o..-'],
      guitarPat: ['..x...o...x...o.'],
      hi: ['......o.......o.', '...o......o.....'], lo: ['................'],
      bassPat: ['x..x..o...x...o.', '..x..x..x..o..x.', 'x.....x...x..o..'], keysPat: ['x..x..x...x..o..', 'x.x..x.x..x.x...', '..x..x..x..x..x.'],
      pluckPat: ['x.-.o.-.x.-.o.-.', '..x..o..x..o..x.'],
      mix: { kick: 1.13, bass: 0.86, hats: 5, shaker: 2.2, guitar: 0.4, clap: 4, drums: 0.45, strings: 0.6, sax: 0.45, bells: 0.8, pluck: 1.03, keys: 1.3 }, lift: 1.6, leads: ['keys', 'pluck', 'bells'],
      bars: [8, 8, 8, 16, 24, 8], roll: 4, tones: { keys: ['grand', 'grand', 'grand'], solo: ['grand', 'grand', 'grand'] }, evenBass: 0.8, folder: [1, 2, 3, 5, 6, 9, 10, 11, 13, 15],
      hook: ['x==x==o=x==x==.. x==x==o=x=======', '..x=x==o=x==x==. ..x=x==x=======.', 'x=o=x==x====x=o= x==x==x=========', 'x=====x==o=x==.. x==x==o==x======'],
    },
    progressive: {
      name: 'Progressive', bpm: [126, 128], swing: 0, bass: 'sub', dorian: 0, major: 0.6, keysLong: true,
      kick: ['x...x...x...x...'], clap: ['....x.......x...'],
      shaker: ['-.o--.o--.o--.o-'], hat: ['..x...x...x...x.'], hatC: ['-..--..--..--..-'],
      guitarPat: ['..-...-...-...-.'],
      hi: ['..............o.', '................'], lo: ['................'],
      bassPat: ['..xo..xo..xo..xo', '..x.o.x...x.o.x.'], keysPat: ['x..x..x...x...o.', 'x.....x...x.....'],
      pluckPat: ['x..x..x.o..x..x.', 'x.o-x.o-x.o-x.o-'],
      mix: { bass: 0.92, hats: 5, shaker: 2.2, guitar: 0.4, clap: 4, drums: 0.4, strings: 1.1, sax: 0.5, bells: 0.7, pluck: 1.3, keys: 1.25 }, lift: 1.6, leads: ['pluck', 'keys', 'bells'],
      bars: [8, 8, 8, 16, 32, 8], roll: 8, tones: { keys: ['grand', 'grand', 'saw'], strings: ['saw', 'saw', 'saw'], solo: ['saw', 'saw', 'saw'], sax: ['saw', 'saw', 'saw'] }, folder: [1, 2, 3, 4, 5, 8, 11, 18, 21, 22],
      hook: ['x=====x==x==o=== x==x==o=x=======', 'x==x====x==x==o= x=====x=========', '..x===x==o==x==. x==x==x=========', 'x=====o=x==x==== x==o==x=========', 'x==x==x===o=x=== x==x==x========='],
    },
  };
  const STYLE_IDS = Object.keys(STYLES);

  // ---------- the percussion kit (added 2026-12-09) ----------
  // Extra hand percussion that plays inside the 'drums' layer (its fader, its fades), on top of the old high/low taps.
  // Kit patterns are written with one letter per sixteenth, a letter per sound. Capital = accent, small = normal:
  //   H h  conga, high open tone      L l  conga, low open tone     S s  conga slap (the sharp "pop")
  //   M m  conga, muted tone          g    ghost note (a very soft muted tap: the hand keeping time)
  //   B b  bongo, high                D d  bongo, low               R r  rimshot     C c  clave
  //   W w  cowbell                    A a  agogo bell               K k  shekere (a gourd of beads)
  //   T t  low tom                    F f  floor tom                .    nothing
  // A pattern can be 1, 2 or 4 bars long (bars separated by spaces); it repeats to fill 4 bars, so the kit is a 4-bar phrase.
  // Each part also says from which section it plays: 1 = from the Intro, 2 = from the Build, 3 = only in the Groove and Drop.
  // poly = the cross-rhythm: one sound every `every` sixteenths, restarted every 4 bars. Every 3 = dotted eighths,
  //   3 against the kick's 4 (it lands on a different part of the beat each time, which is what makes it roll).
  // fills = the tom fills at the end of every 8-bar phrase (one bar; the kit stops where the toms start).
  const KIT_VOICES = { H: 'congaHi', L: 'congaLo', S: 'slap', M: 'mute', G: 'mute', B: 'bongo', D: 'bongoLo', R: 'rim', C: 'clave', W: 'cowbell', A: 'agogo', K: 'shekere', T: 'tomLo', F: 'tomFloor' };
  const KIT_HIGH = { congaHi: true, slap: true, mute: true, bongo: true, bongoLo: true, rim: true, clave: true, cowbell: true, agogo: true, shekere: true };   // which row of the track view ("High drum" / "Low drum")
  const PERC_VOICES = ['congaHi', 'congaLo', 'slap', 'mute', 'bongo', 'bongoLo', 'tomLo', 'tomFloor', 'rim', 'clave', 'cowbell', 'agogo', 'shekere'];
  const KIT = {
    afro: {   // busy and tribal: a conga conversation, bongos, a bell, beads and a rolling dotted-eighth rim
      parts: [
        { from: 1, pats: ['g.s.g.hHg.s.l.L. g.s.g.hHg.S.h.lL g.s.g.hHg.s.l.L. S.gsh.hHS.gsl.LL', '..H..h.L..H.s.l. ..H..h.L.sH.h.lL', 'h.sl.hs.L.h.s.hL h.sl.hs.L.hSs.LL'] },
        { from: 2, pats: ['B.bd.bB.b.dB.bd. B.bd.bB.bbd.B.dd', '..b..b.b..b..bd. ..b..b.b..bd.b.b', 'b.d.bb.db.d.bb.d b.d.bb.db.dBb.dd b.d.bb.db.d.bb.d bbd.bb.dBbd.B.Bd'] },
        { from: 3, pats: ['A.a..a.A..a.a.a.', 'W..w..W...w..w..', 'A.a.Aa.a.aA.a.a. A.a.Aa.a.aA.aAa.'] },
        { from: 3, pats: ['..k...k...k..kk.', '...k...k...k..k.'] },
      ],
      poly: [['rim', 3, 0], ['rim', 3, 2], ['clave', 3, 1]], polyFrom: 2,
      fills: ['........TtTtFfFf', '........S.SsTtFF', '..........TtTfFF', '........T..T.TFF'],
    },
    deep: {   // sparse: a few open conga tones, a soft clave, a slow cross-rhythm
      parts: [
        { from: 1, pats: ['......h.....l... ......h...l.l...', '...h......h..l.. ...h......h.l..l', '......h.....l... ......h........h ......h.....l... ..........h.l.l.'] },
        { from: 2, pats: ['c..c..c......... ....c.c.........', '..c...c...c.....'] },
        { from: 3, pats: ['....k.......k...', '......k.......k.'] },
      ],
      poly: [['rim', 6, 2], ['rim', 3, 2]], polyFrom: 3, polyVel: 0.5,
      fills: ['............t.f.', '..........t..f.F', '............tTfF'],
    },
    amapiano: {   // rims and beads (the log drum, the bass, is the star); a 3-3-2 rim and light congas
      parts: [
        { from: 1, pats: ['r..r..r.r..r..r.', '..r..r....r..r.. ..r..r..r...r.R.', 'r..r..r...r.r... r..r..r...r.rR..'] },
        { from: 2, pats: ['..K...k...K..k..', 'k.kK.kk.k.kK.kkk', '..k.k...k.k.K...'] },
        { from: 3, pats: ['......l.....h.l.', '......L...h..... ......L...h.h.l.', '.......m....H.l.'] },
      ],
      poly: [['clave', 3, 0], ['rim', 3, 1]], polyFrom: 3, polyVel: 0.6,
      fills: ['............TtFf', '..........T.F.F.', '........r.r.TtFf'],
    },
    club: {   // punchy: slaps and low congas on the beat's edges, a cowbell, a hard dotted-eighth rim
      parts: [
        { from: 2, pats: ['S..h..l.S..h.hl.', 'S..h..L...S.h.l. S..h..L...SShlL.', '..S...L...S..hL.'] },
        { from: 3, pats: ['..w...w...w...ww', 'W..w..w...w..w..', '..W...w...W..ww.'] },
        { from: 3, pats: ['..k...k...k...k.'] },
      ],
      poly: [['rim', 3, 0], ['rim', 3, 2]], polyFrom: 2,
      fills: ['........TTTTFFFF', '........T.T.TTFF', '............TTFF', '........SSTTTTFF'],
    },
    late: {   // 3am: almost nothing, so each sound is heard
      parts: [
        { from: 2, pats: ['...........l.... ......h.........', '................ ...........l..h.', '......h......... ................ ...........l.... ..........h.l...'] },
        { from: 3, pats: ['........c....... ................', '......c......... .........c..c...'] },
      ],
      poly: [['rim', 6, 2]], polyFrom: 3, polyVel: 0.45,
      fills: ['..............tf', '............f..F', '............t.tF'],
    },
    pianohouse: {   // a light touch: a rim and beads between the claps, so the piano has the room
      parts: [
        { from: 2, pats: ['..r..r....r..r..', '...r..r...r.....', '..r...r..r....r. ..r...r..r..r...'] },
        { from: 3, pats: ['..k...k...k...k.', '......k.......kk'] },
      ],
      poly: [['rim', 6, 2], ['shekere', 3, 2]], polyFrom: 3, polyVel: 0.4,
      fills: ['............TtFf', '..........T..TFF', '............ttTF'],
    },
    progressive: {   // drums stay out of the way: beads and a rim
      parts: [
        { from: 2, pats: ['..k...k...k...k.', '......k.......k.'] },
        { from: 3, pats: ['..............r. ................', '...........r..r. ................'] },
      ],
      poly: [['shekere', 3, 2], ['rim', 6, 2]], polyFrom: 3, polyVel: 0.35,
      fills: ['........T.T.TTFF', '............TTFF', '..........T.TTFF'],
    },
  };
  // A kit pattern string -> 64 steps (4 bars), each null or { voice, vel }.
  function kitSteps(s) {
    const bars = s.split(' '), out = [];
    for (let b = 0; b < 4; b++) for (const c of bars[b % bars.length]) {
      const v = KIT_VOICES[c.toUpperCase()];
      out.push(v ? { voice: v, vel: c === 'g' || c === 'G' ? 0.32 : (c === c.toUpperCase() ? 1 : 0.62) } : null);
    }
    return out;
  }

  const NAME_A = ['Velvet', 'Midnight', 'Golden', 'Slow', 'Electric', 'Copper', 'Indigo', 'Smoky', 'Sunken', 'Neon', 'Dusty', 'Amber', 'Silver', 'Humid', 'Low', 'Wild'];
  const NAME_B = ['Baobab', 'Marula', 'Savanna', 'Lagoon', 'Rooftop', 'Monsoon', 'Ember', 'Harbour', 'Jacaranda', 'Mirage', 'Tide', 'Lantern', 'Drift', 'Horizon', 'Orchid', 'Dune'];

  // ---------- the sparkles (bells) ----------
  // 2026-12-10, listener: the "ding" sounded "slow, late, drunk", so random hits became one written bar on the beat.
  // 2026-12-29, listener: "ding ding ding ding ding ding ... I really don't like that rhythm". That one bar went round without a
  // rest, and in most songs its two halves were the same rhythm too. Now: four written 4-bar rhythms with silence in them
  // (2026-12-30, after hearing all four: "I like them all ... they really do help lift the song"). Each song gets two: a calm
  // one until the Breakdown is over, and a fast one in the Drop ("I really like the speed ones ... when they can pace up and down").
  //   cell   x loud, o medium, - soft, . rest. On the eighth notes, except inside a quick run of sixteenths (a run does not sound late)
  //   notes  one digit per hit, the first four bars / the next four: places in the five safe scale notes (PENTA),
  //          0 = home, 1 = third, 3 = fifth, 5 = home an octave up. Each song picks one line.
  const SPARKLES = [
    { id: 'answer', pace: 'calm', cell: 'x.o.x........... ................ x.o.x...o.x..... ................',        // a short phrase, silence, a reply
      notes: ['01301310/13413430', '31001331/31053310', '10313431/13553100'] },
    { id: 'rolling', pace: 'calm', cell: 'x.....x.....x... ..x.....x....... x.....x.....x... ..x.....o.o.x...',       // every three eighths, so it moves against the kick
      notes: ['031430314103/135431354310', '013310133210/310533105310', '310133101343/530135301210'] },
    { id: 'run', pace: 'fast', cell: '-ooox........... ........x...o... -ooox........... ................',           // a fast climb, then room for the echo
      notes: ['013453101345/013453054310', '543100154310/543100101345', '012353101235/012355312310'] },
    { id: 'turnaround', pace: 'fast', cell: 'x............... ................ ................ ........o.o.ooox',     // silent, then a run into the next four bars
      notes: ['0013455/5543100', '3310135/0012345', '5431013/0310135'] },
  ];
  const SPARKLE_VEL = { x: 0.95, o: 0.68, '-': 0.45 };
  // 8 bars of sparkles at one pace: [{ step 0..127, vel, pos }]
  function makeSparkle(r, pace) {
    const S = pick(r, SPARKLES.filter((x) => x.pace === pace)), cell = S.cell.replace(/ /g, ''), notes = pick(r, S.notes).split('/'), out = [];
    notes.forEach((line, half) => { let k = 0; for (let st = 0; st < 64; st++) if (SPARKLE_VEL[cell[st]]) out.push({ step: half * 64 + st, vel: SPARKLE_VEL[cell[st]], pos: +line[k++] }); });
    return out;
  }

  // ---------- the solo ----------
  function soloBar(r, cell, start, moves) {
    const out = []; let pos = start, k = 0;
    for (let st = 0; st < 16; st++) {
      const v = cell[st]; if (!v) continue;
      if (out.length) {
        const m = moves[k++ % moves.length] * (r() < 0.25 ? 2 : 1);
        pos = pos + m < 0 || pos + m > SOLO_TOP ? pos - m : pos + m;   // at the bottom or top, bounce back the other way
      }
      if (v >= 1 && pos % 2) pos += pos >= SOLO_TOP ? -1 : 1;      // accents sit on chord notes
      out.push({ step: st, vel: v, cd: pos });
    }
    return out;
  }
  function makeSolo(song, r) {
    // The sax tune's ups and downs (+1 / -1), used as the solo's steps so the two sound related.
    const moves = []; for (let i = 1; i < song.saxA.length; i++) moves.push(Math.sign(song.saxA[i].pos - song.saxA[i - 1].pos) || pick(r, [-1, 1]));
    if (!moves.length) moves.push(1, -1);
    const busy = song.styleId === 'club', a = soloPat(pick(r, busy ? SOLO_CELLS.slice(3) : SOLO_CELLS.slice(0, 5))), b = soloPat(pick(r, busy ? SOLO_CELLS.slice(3) : SOLO_CELLS)), start = pick(r, [2, 4, 4, 6]);
    const bars = [[], [], [], [], [], [], [], []];
    bars[0] = soloBar(r, a, start, moves);
    bars[1] = soloBar(r, b, start, moves.map((m) => -m));             // the echo: a new rhythm, the shape turned upside down
    bars[1][bars[1].length - 1].cd = pick(r, [0, 4]);                  // ...ending on the root or the fifth
    bars[4] = bars[0].map((n) => ({ step: n.step, vel: n.vel, cd: Math.min(SOLO_TOP - (n.vel >= 1 ? SOLO_TOP % 2 : 0), n.cd + 2) }));   // same idea, a third higher
    const run = soloPat(SOLO_RUN), up = [1, 1, 1, 1, -1, -1, -1, -1, 1, -1, 1];
    bars[5] = soloBar(r, run, Math.max(0, Math.min(4, start - 2)), up);
    bars[7] = [13, 14, 15].map((st, i) => ({ step: st, vel: 0.6 + 0.2 * i, cd: Math.min(SOLO_TOP, start - 1 + i) }));   // climbs into the next phrase
    return bars;
  }

  // The lead's tune in the styles that have a `hook` (rewritten 2026-12-25, so it sings instead of repeating a pattern).
  // It is written the way a singer phrases: a call of two bars that ends on a long held note, a breath while the piano riff
  // answers, then the SAME rhythm again, starting higher and ending higher; bar 7 is a breath, bar 8 climbs back to the start.
  // The line is drawn across the scale and moves by neighbouring notes. Only its accents and held notes are pulled onto
  // notes of the chord playing, so it stays one tune while the chords change under it.
  // Returns the same list the solo does (cd = distance from the chord's root), plus how long each note is held.
  function makeHook(r, S, song) {
    const root = (b) => { const d = song.prog[Math.floor(b / 2) % 4]; return d >= 4 ? d - 7 : d; };       // where chordNote puts this bar's root
    const inChord = (p, b) => [0, 2, 4].includes((((p - root(b)) % 7) + 7) % 7);
    const snap = (x, b) => { let best = 99; for (let p = 0; p <= 10; p++) if (inChord(p, b) && Math.abs(p - x) < Math.abs(best - x)) best = p; return best; };
    const cells = pick(r, S.hook).split(' '), first = pick(r, [4, 5]), bend = pick(r, [1.5, -1.5, 2.5]), fall = pick(r, [-2, -1, 0]);
    const phrase = (bar, from, to) => {
      const notes = []; cells.forEach((cell, k) => { for (let s = 0; s < 16; s++) if (cell[s] === 'x' || cell[s] === 'o') { let hold = 1; while (cell[s + hold] === '=') hold++; notes.push({ b: bar + k, step: s, vel: cell[s] === 'x' ? 1 : 0.6, hold }); } });
      let at = null, same = 0;
      notes.forEach((n, i) => {
        const p = i / (notes.length - 1), want = from + (to - from) * p + bend * Math.sin(Math.PI * p);      // the line's shape: from here to there, with one bend
        let pos = n.vel === 1 || i === notes.length - 1 ? snap(want, n.b) : Math.round(want);
        if (at !== null && n.vel < 1) pos = Math.max(at - 1, Math.min(at + 1, pos));                        // a soft note is a step on the way
        pos = Math.max(0, Math.min(10, pos)); same = pos === at ? same + 1 : 0;
        if (same > 1) {                                                                                      // never the same note three times running: move on, the way the line bends
          const way = i === notes.length - 1 ? 0 : bend > 0 ? 1 : -1; same = 0;
          if (way && n.vel < 1) pos += way; else if (way) { do pos += way; while (!inChord(pos, n.b)); }
          else notes[i - 1].pos = pos + (inChord(pos + 2, n.b) ? 2 : 1);                                      // the ending stays; the note before it leans in from above
        }
        n.pos = at = pos;
      });
      return [bar, bar + 1].map((b) => notes.filter((n) => n.b === b).map((n) => ({ step: n.step, vel: n.vel, cd: n.pos - root(b), hold: n.hold })));
    };
    const start = snap(first, 0), callEnd = snap(start + fall, 1), reply = snap(start + 2, 4), replyEnd = Math.max(snap(reply + 1, 5), snap(callEnd + 2, 5));
    const [a, b] = phrase(0, start, callEnd), [c, d] = phrase(4, reply, replyEnd);
    const climb = [8, 10, 12, 14].map((step, i) => ({ step, vel: 0.62 + 0.1 * i, cd: Math.max(start, 4) - 4 + i - root(7), hold: 2 }));
    return [a, b, [], [], c, d, [], climb];
  }
  // The second time round, the first bar of each phrase gains one soft passing note in its longest gap: the tune stays.
  function passing(notes) {
    let at = -1, gap = 2; notes.forEach((n, i) => { const g = (i + 1 < notes.length ? notes[i + 1].step : 16) - n.step; if (g > gap) { gap = g; at = i; } });
    if (at < 0) return notes;
    const n = notes[at], m = notes[at + 1], cd = m && Math.abs(m.cd - n.cd) > 1 ? Math.round((n.cd + m.cd) / 2) : n.cd + 1, off = gap > 3 ? gap - 2 : 2;
    return notes.slice(0, at).concat([Object.assign({}, n, { hold: Math.min(n.hold, off) }), { step: n.step + off, vel: 0.5, cd, hold: gap - off }], notes.slice(at + 1));
  }

  // ---------- invent a song ----------
  function makeSong(styleId, seed) {
    const S = STYLES[styleId], r = rng((seed | 0) * 7919 + STYLE_IDS.indexOf(styleId) * 104729 + 17);
    const dice = r(), mode = dice < (S.major || 0) ? 'major' : dice < S.dorian ? 'dorian' : 'minor';   // one throw, as before: old song codes keep their scale
    const song = {
      styleId, seed: seed | 0, style: S.name, name: pick(r, NAME_A) + ' ' + pick(r, NAME_B),
      mode, key: Math.floor(r() * 12), bpm: S.bpm[0] + Math.floor(r() * (S.bpm[1] - S.bpm[0] + 1)), swing: S.swing,
      prog: pick(r, PROGS[mode]), bassType: S.bass, keysLong: S.keysLong,
      kick: pat(pick(r, S.kick)), clap: pat(pick(r, S.clap)), shaker: pat(pick(r, S.shaker)), hat: pat(pick(r, S.hat)),
      hi: pat(pick(r, S.hi)), lo: pat(pick(r, S.lo)), keysPat: pat(pick(r, S.keysPat)), pluckPat: pat(pick(r, S.pluckPat)),
    };

    // Bass line: the rhythm comes from the style; each note is the chord's root, its fifth, or the root an octave up.
    const bp = pat(pick(r, S.bassPat)); song.bassLine = [];
    for (let s = 0; s < 16; s++) if (bp[s]) {
      const roll = r(), first = song.bassLine.length === 0;
      song.bassLine.push({ step: s, vel: bp[s], d: first || roll < 0.6 ? 0 : (roll < 0.85 ? 4 : 0), up: !first && roll >= 0.85 });
    }

    // Plucked strings walk around the chord's notes in an order chosen once per song.
    song.pluckOrder = Array.from({ length: 8 }, () => pick(r, [0, 2, 4, 4, 6, 7]));
    // Hi-hats and guitar: rhythm from the style; the guitar's single picked notes dance around the top of the chord.
    song.hatC = pat(pick(r, S.hatC)); song.guitarPat = pat(pick(r, S.guitarPat));
    song.guitarPick = Array.from({ length: 8 }, () => pick(r, [7, 9, 9, 11, 13]));
    // Keys play 4-note chords. Sometimes with the root, sometimes "rootless" (jazzier; the bass covers the root).
    song.keysVoicing = r() < 0.5 ? [0, 2, 4, 6] : [2, 4, 6, 8];

    // Sax: one short phrase (a "motif") that returns, so it sounds like a tune rather than random notes.
    // It is a little walk up and down the safe notes, 2 bars long, then 2 bars of space.
    const motif = []; let pos = 2 + Math.floor(r() * 3), s = pick(r, [0, 2, 3]);
    while (s < 28) {
      const len = pick(r, [2, 2, 3, 4, 6]);
      motif.push({ step: s, len, pos });
      pos = Math.max(0, Math.min(7, pos + pick(r, [-2, -1, -1, 1, 1, 2]))); s += len + pick(r, [0, 0, 1, 2]);
    }
    motif[motif.length - 1].pos = pick(r, [0, 5]); motif[motif.length - 1].len = 6;       // land on the home note
    song.saxA = motif;
    song.saxB = motif.map((n, i) => (i >= motif.length - 2 ? { step: n.step, len: n.len, pos: Math.max(0, Math.min(7, n.pos + pick(r, [-1, 1, 2]))) } : n));

    // Sparkles: a few bell hits scattered over 2 bars.
    song.bellHits = [];
    for (let i = 0, n = 3 + Math.floor(r() * 3); i < n; i++) song.bellHits.push({ step: Math.floor(r() * 16) * 2 + (r() < 0.5 ? 0 : 1), pos: Math.floor(r() * 5), vel: 0.6 + r() * 0.4 });

    // Sections: which layers play when. LEAD = this song's featured layer for the first groove.
    // (Until 2026-12-08 only the first two of a style's three leads could ever be picked.)
    const lead = S.leads[Math.floor(r() * S.leads.length)]; song.lead = lead;

    // Piano riff: a 2-bar tune made from the notes of whatever chord is playing, an octave above the chord stabs.
    // It has its own random stream, so adding it changed nothing else about existing song codes.
    // Rhythm (2026-12-10, listener: "riff too, put it on the beat"; it used to start and land off the beat at random):
    // a written 2-bar cell on the eighth notes, accents on the beat, with rests in it (see RIFF_CELLS). A note lasts until the
    // next one, 5 sixteenths at most, so the rests are silent. Shape: a short walk up and down, and the answer (riffB) ends somewhere new.
    const rr = rng((seed | 0) * 48271 + STYLE_IDS.indexOf(styleId) * 31 + 5), riff = [];
    let rp = 1 + Math.floor(rr() * 3);
    const rcell = soloPat(pick(rr, RIFF_CELLS).replace(' ', '')), at = [];
    rcell.forEach((v, st) => { if (v) at.push({ step: st, vel: v }); });
    at.forEach((n, i) => {
      riff.push({ step: n.step, len: Math.min(5, (i + 1 < at.length ? at[i + 1].step : 32) - n.step), pos: rp, vel: n.vel >= 1 ? 1 : 0.8 });
      rp = Math.max(0, Math.min(4, rp + pick(rr, [-2, -1, -1, 1, 1, 2])));
    });
    song.riffA = riff;
    song.riffB = riff.map((n, i) => (i >= riff.length - 2 ? { step: n.step, len: n.len, vel: n.vel, pos: Math.max(0, Math.min(4, n.pos + pick(rr, [-1, 1, 2]))) } : n));

    // Solo: 8 bars, one list of notes per bar (an empty list = the solo rests there, and the piano riff answers).
    //   bars 0-1 the statement and its echo, 4 the same idea a third higher, 5 a run of sixteenths, 7 a climbing pickup.
    // Pitches are chord positions (cd: 0 root, 2 third, 4 fifth, 6 seventh, odd = the scale notes between), so the
    // line follows the chords by itself. Accents land on chord notes. Its contour borrows the sax tune's ups and downs.
    // Own random stream: adding it changed nothing else about existing song codes.
    const leadDice = rng((seed | 0) * 69069 + STYLE_IDS.indexOf(styleId) * 47 + 11);
    song.solo = S.hook ? makeHook(leadDice, S, song) : makeSolo(song, leadDice);
    const sr = rng((seed | 0) * 22695 + STYLE_IDS.indexOf(styleId) * 59 + 23);
    song.sparkle = { calm: makeSparkle(sr, 'calm'), fast: makeSparkle(sr, 'fast') };
    // Where the bright piano's chords sit: the lowest scale position it plays (2 = the third above middle C). Each chord is
    // turned so its notes stay in that window: the hand barely moves from chord to chord, as a pianist's would.
    if (S.tones) song.hand = pick(rng((seed | 0) * 30011 + STYLE_IDS.indexOf(styleId) * 71 + 3), [1, 2, 3]);

    // The backing band's written cells (see BACK). keys, guitar and pluck keep the pattern this song always had (the
    // matching set of cells); the sax phrase is a new choice, so it has its own random stream.
    const sameAs = (list, got) => Math.max(0, list.findIndex((p) => pat(p).join() === got.join()));
    song.back = { keys: sameAs(S.keysPat, song.keysPat), guitar: sameAs(S.guitarPat, song.guitarPat), pluck: sameAs(S.pluckPat, song.pluckPat),
      sax: pick(rng((seed | 0) * 15485 + STYLE_IDS.indexOf(styleId) * 83 + 41), BACK[styleId].sax) };

    // Percussion kit: its own random stream too, so old song codes keep every other choice they had.
    song.kit = makeKit(styleId, seed);

    song.sections = []; let start = 0;
    SECTIONS.forEach((sec, i) => {
      const levels = {}, bars = S.bars ? S.bars[i] : sec.bars;
      for (const name of global.Band ? global.Band.LAYERS : LAYER_FALLBACK) levels[name] = 0;
      for (let name of sec.on) { if (name === 'LEAD') name = lead; levels[name] = S.mix[name] === undefined ? 1 : S.mix[name]; if (S.lift && sec.name === 'Breakdown' && name !== 'clap') levels[name] *= S.lift; }
      song.sections.push({ name: sec.name, start, bars, levels }); start += bars;
    });
    song.full = {};                               // each layer's normal level, used when you switch a layer On yourself
    for (const name of global.Band ? global.Band.LAYERS : LAYER_FALLBACK) song.full[name] = S.mix[name] === undefined ? 1 : S.mix[name];
    song.totalBars = start;                       // 64 bars, about two minutes (a style with its own `bars` runs longer)
    song.loopStart = song.sections[2].start;      // when auto-mix is off, the song loops from Groove...
    song.loopEnd = song.sections[5].start;        // ...to the end of the Drop
    return song;
  }
  // The song's percussion: one pattern per kit part, the cross-rhythm, and which tom fill ends each 8-bar phrase.
  // kit.steps = 64 sixteenths (4 bars), each a list of { voice, vel, from }.
  function makeKit(styleId, seed) {
    const K = KIT[styleId], kr = rng((seed | 0) * 7919 + 13 + STYLE_IDS.indexOf(styleId) * 271);
    const steps = Array.from({ length: 64 }, () => []);
    for (const part of K.parts) kitSteps(pick(kr, part.pats)).forEach((n, i) => { if (n) steps[i].push({ voice: n.voice, vel: n.vel, from: part.from }); });
    const [voice, every, offset] = pick(kr, K.poly);
    for (let i = offset; i < 64; i += every) steps[i].push({ voice, vel: (K.polyVel || 0.75) * ((i - offset) % (every * 4) === 0 ? 1.15 : 1), from: K.polyFrom });
    const fills = Array.from({ length: 8 }, () => Math.floor(kr() * K.fills.length));
    return { steps, poly: voice + ' every ' + every, fills };
  }
  // The tom fill for the bar that ends an 8-bar phrase: 16 steps, each null or { voice, vel }.
  function kitFill(song, bar) { const K = KIT[song.styleId]; return kitSteps(K.fills[song.kit.fills[Math.floor(bar / 8) % 8]]).slice(0, 16); }
  const SECTION_INDEX = { Intro: 1, Build: 2, Groove: 3, Breakdown: 2, Drop: 3, Outro: 2 };   // which kit parts play: those with from <= this

  const LAYER_FALLBACK = ['kick', 'drums', 'clap', 'shaker', 'hats', 'bass', 'strings', 'pluck', 'guitar', 'sax', 'bells', 'keys'];

  // The section a bar belongs to, with its layer levels as they are ON THAT BAR (see RAMPS: some layers grow in).
  function sectionAt(song, bar) {
    let sec = song.sections[song.sections.length - 1];
    for (const x of song.sections) if (bar < x.start + x.bars) { sec = x; break; }
    const ramps = RAMPS[sec.name]; if (!ramps) return sec;
    const levels = Object.assign({}, sec.levels), into = Math.max(0, bar - sec.start);
    for (const key in ramps) {
      const name = key === 'LEAD' ? song.lead : key, [from, to, bars] = ramps[key];
      if (key === 'LEAD' && name === 'keys') continue;          // keys already plays in the Groove; its "lead" is the riff
      const over = STYLES[song.styleId].bars ? bars * sec.bars / 8 : bars;       // a longer section grows over its whole length
      if (levels[name] > 0) levels[name] *= from + (to - from) * Math.min(1, into / (over - 1));
    }
    return { name: sec.name, start: sec.start, bars: sec.bars, levels };
  }

  // ---------- the backing band's bar (see BACK) ----------
  // Adds this bar's written backing parts to ev. Loudness is nudged by 4% either way per note (its own random
  // stream), small enough that the written accents stay clear. underRiff = the piano riff is playing this bar.
  function backingEvents(song, bar, sec, ev, underRiff, saxBar) {
    const B = BACK[song.styleId], bk = song.back, b8 = bar % 8, cell = FORM[b8], phrase = Math.floor(bar / 8) % 2;
    const again = Math.floor(Math.max(0, bar - sec.start) / 8) % 2 === 1, lite = sec.name === 'Intro' || sec.name === 'Outro', brk = sec.name === 'Breakdown';
    const high = b8 === 4 || b8 === 5;                           // bars 5 and 6 of the 8: the tuned parts go higher
    const jr = rng((song.seed | 0) * 9973 + bar * 613 + 29), j = () => 0.96 + jr() * 0.08;
    const ghost = (c) => (c === ',' ? (again && !lite ? 'g' : '.') : c === 'g' && lite ? '.' : c);   // which ghosts play this bar
    const lvl = (c) => BK[ghost(c)] || 0;

    // drums: clap (in a Breakdown only the roll into the Drop claps), shaker, hi-hats, and the written hand-drum fill
    const clap = B.clap[cell], shaker = B.shaker[cell], hats = B.hats[cell];
    for (let s = 0; s < 16; s++) {
      let v = lvl(clap[s]); if (v && !brk) ev.push({ layer: 'clap', step: s, vel: v * j() });
      v = lvl(shaker[s]); if (v) ev.push({ layer: 'shaker', step: s, vel: v * j() });
      const h = hats[s], open = h === 'T' || h === 't'; v = open ? (h === 'T' ? 1 : 0.7) : lvl(h);
      if (v) ev.push({ layer: 'hats', open, step: s, vel: v * j() });
    }
    if (b8 === 7) Array.from(B.tapFill[phrase]).forEach((c, i) => { if (c !== '.') ev.push({ layer: 'drums', hi: c === 'h', step: 12 + i, vel: 0.55 + 0.1 * i }); });   // rises into the next phrase

    // bell guitar
    const gtr = B.guitar[bk.guitar][cell];
    for (let s = 0; s < 16; s++) {
      const g = GTR[ghost(gtr[s])]; if (!g) continue;
      ev.push({ layer: 'guitar', step: s, vel: g[0] * j(), cds: g[1] === 2 ? [song.guitarPick[(s >> 1) % 8]] : GUITAR_CHORD, up: g[1] === 1, dur: g[2] });
    }

    // plucks (the pattern under and between the solo): the same walk round the chord as before, on the written rhythm
    const plk = B.pluck[bk.pluck][cell];
    for (let s = 0; s < 16; s++) {
      const v = lvl(plk[s]); if (!v) continue;
      const cd = song.pluckOrder[(s >> 1) % 8];
      ev.push({ layer: 'pluck', step: s, vel: v * j(), cd: high ? PLUCK_UP[cd] : cd, oct: 1 });
    }

    // keys chords: accents ring longer, ghosts are two thin notes; bars 5 and 6 turn the chord over (its lowest note
    // goes on top); while the piano riff plays, the chords leave it room and keep only their accents, softer
    const kc = B.keys[bk.keys][cell], len = KEYS_LEN[song.keysLong ? 'long' : 'short'], v4 = song.keysVoicing, top = high ? v4.slice(1).concat(v4[0] + 7) : v4;
    for (let s = 0; s < 16; s++) {
      const c = ghost(kc[s]), v = BK[c]; if (!v || (underRiff && c !== 'x')) continue;
      ev.push({ layer: 'keys', step: s, vel: v * (underRiff ? 0.8 : 1) * j(), cds: c === 'g' ? top.slice(2) : top, dur: len[c] });
    }

    // bass: the song's own line, with a pickup in bar 4 and a turnaround in bar 8
    let line = song.bassLine;
    const written = ([rh, notes], from) => Array.from(rh, (c, i) => (BK[c] ? { step: from + i, vel: BK[c], d: notes[i] === 'f' ? 4 : 0, up: notes[i] === 'R' } : null)).filter(Boolean);
    if (b8 === 3) line = line.filter((n) => n.step < 12).concat(written(B.bass.c, 12));
    else if (b8 === 7) line = line.filter((n) => n.step < 8).concat(written(B.bass.t[phrase], 8));
    for (let i = 0; i < line.length; i++) {
      const n = line[i], nextStep = i + 1 < line.length ? line[i + 1].step : 16;
      ev.push({ layer: 'bass', step: n.step, vel: n.vel, cd: n.d, up: n.up, dur: Math.min(nextStep - n.step, song.bassType === 'log' ? 5 : 3) * 0.9 });
    }

    // strings: swells, pushes and stabs. Cello takes the root, then fifth, third, seventh above (as before).
    const str = B.strings[cell];
    for (let s = 0; s < 16; s++) {
      const c = str[s], m = c === ',' ? (again && !lite ? STR[c] : null) : STR[c]; if (!m) continue;
      let n = 1; while (s + n < 16 && str[s + n] === '=') n++;
      const t = high && m[2] === 6 && m[1] === 'full' ? 7 : m[2];
      const voicing = m[1] === 'high' ? [[2, 0], [t, 0]] : m[1] === 'low' ? [[0, -1], [4, -1]] : [[0, -1], [4, -1], [2, 0], [t, 0]];
      ev.push({ layer: 'strings', step: s, vel: m[0] * j(), voicing, dur: Math.min(n - 0.15, 15.2 - s) });
    }

    // sax: phrase A in bars 1-2, its answer in bars 5-6 (as before), now on a written rhythm. The tune is the song's
    // own (the same ups and downs, in order); each note rings until the next one, up to a length set by its accent.
    if (saxBar) {
      const answer = b8 >= 4, cells = SAX_CELLS[bk.sax][answer ? 1 : 0].replace(' ', ''), tune = answer ? song.saxB : song.saxA, at = [];
      for (let s = 0; s < 32; s++) if (cells[s] !== '.') at.push({ step: s, c: cells[s] });
      at.forEach((n, i) => { n.pos = i === at.length - 1 || (i === at.length - 2 && at[at.length - 1].c === ',') ? tune[tune.length - 1].pos : tune[i % tune.length].pos; });
      const play = at.filter((n) => n.c !== ',' || again);
      play.forEach((n, i) => {
        const st = n.step - (b8 % 2) * 16; if (st < 0 || st >= 16) return;
        const gap = (i + 1 < play.length ? play[i + 1].step : 32) - n.step;
        ev.push({ layer: 'sax', step: st, vel: SAX_VEL[n.c] * j(), sd: pentaOf(song.mode)[n.pos % 5], oct: Math.floor(n.pos / 5), dur: Math.min(gap, SAX_LEN[n.c]) * 0.9 });
      });
    }
  }

  // ---------- the two brighter styles: voices, piano hands, the snare roll ----------
  // The chord as a pianist would hold it: its three notes (plus the ninth where that is a whole step above the root, so it
  // rings instead of rubbing) turned to sit inside one octave from `low`, over the root an octave down.
  function pianoHand(song, bar, low) {
    const deg = song.prog[Math.floor(bar / 2) % 4], sc = SCALES[song.mode], home = deg - (deg >= 4 ? 7 : 0), want = [0, 2, 4], out = [];
    if ((sc[(deg + 1) % 7] - sc[deg] + 12) % 12 === 2 && song.keysVoicing[0] === 0) want.push(1);
    for (let p = low; p < low + 7; p++) if (want.includes((((p - home) % 7) + 7) % 7)) out.push(p - home);
    return [-7].concat(out);
  }
  // Rewrites one bar's events for a style with `tones`: which voice plays, triads instead of sevenths in the held chords, the
  // filter opening through the Breakdown, one empty beat before the Drop and a crash on it. Other styles never come here.
  function brighten(song, bar, sec, ev) {
    const S = STYLES[song.styleId], brk = sec.name === 'Breakdown', drop = sec.name === 'Drop', left = sec.start + sec.bars - bar, high = bar % 8 === 4 || bar % 8 === 5;
    const rise = Math.max(0, 1 - (left - 1) / 8), open = brk ? 0.12 + 0.75 * rise : drop ? 0.95 : 0.45, when = brk ? 0 : drop ? 2 : 1;   // how open the saws' filter is
    const last = brk && left === 1, out = !last ? ev : ev.filter((e) => (e.fill ? e.step >= 12 : e.step < 12 || e.layer === 'clap'));
    if (last) for (const e of out) if (e.fill) e.step -= 4;                       // the tom fill lands one beat early, so the beat before the Drop is empty
    for (const e of out) {
      const tones = S.tones[e.solo ? 'solo' : e.layer], tone = tones && tones[when];
      if (e.layer === 'strings') e.voicing = e.voicing.map(([d, o]) => [d === 6 ? 7 : d === 7 ? 9 : d, o]);
      if (e.layer === 'keys' && !e.riff && !e.tune) e.cds = e.cds.length < 3 ? pianoHand(song, bar, song.hand).slice(-2) : pianoHand(song, bar, song.hand + (high ? 2 : 0));
      if (e.layer === 'keys' && e.riff) e.cds = e.cds.map((d) => ((d + 14) % 7 === 6 ? d - 2 : d));   // + 14: the low note of the pair can be under 0               // the riff leans on the fifth, not the seventh
      if (e.layer === 'pluck' && !e.solo && e.cd === 6) e.cd = 7;
      if (e.layer === 'keys' && !e.riff && !e.tune && (drop || (brk && left <= 8)) && song.solo[bar % 8].length) e.vel *= 0.8;   // the chords make room under the tune
      if (!tone) continue;
      if (brk) e.vel *= 0.72 + 0.7 * rise;                                       // the last 8 bars of the Breakdown swell, bar by bar
      e.tone = tone; if (e.solo) e.under = true;                                  // the lead plays in octaves
      if (tone === 'saw') { e.bright = e.solo || e.riff ? Math.max(open, 0.6) : open; if (e.layer === 'strings') e.soft = true; }
      if (last && e.dur) e.dur = Math.min(e.dur, 12 - e.step);
    }
    if (drop && (bar - sec.start) % 16 === 0) out.push({ layer: 'hats', tone: 'crash', open: true, step: 0, vel: 1 });
    return out;
  }
  // The snare roll into the Drop, `bars` bars long: beats, then eighths, then sixteenths, then twice as fast, always a little
  // louder and brighter; the last beat stays empty. The rush of noise under it starts with it and stops where it stops.
  function snareRoll(left, bars, ev) {
    const at = bars - left, gap = at < bars / 2 ? 4 : left > 2 ? 2 : 1, end = left === 1 ? 12 : 16;
    ev.push({ layer: 'clap', tone: 'riser', step: 0, vel: 0.25, dur: end, from: at * 16 / (bars * 16 - 4), to: (at * 16 + end) / (bars * 16 - 4) });   // one bar at a time, so a Cut or a jump never leaves it hissing on
    for (let s = 0; s < end; s += gap) {
      const p = (at * 16 + s) / (bars * 16 - 4), hit = { layer: 'clap', tone: 'snare', step: s, vel: 0.28 + 0.72 * p, bright: p };
      ev.push(hit); if (left === 1 && s >= 4) ev.push(Object.assign({}, hit, { step: s + 0.5 }));
    }
  }

  // ---------- what happens in one bar ----------
  // Returns a list of events. Pitches are NOT final here: they are positions relative to the current chord
  // ("cd") or to the scale ("sd"), and the mixer turns them into real notes using whichever song owns the harmony.
  function songEvents(song, bar) {
    const r = rng(song.seed * 131 + bar * 7 + 3), ev = [], human = () => 0.88 + r() * 0.24;
    // old = the backing parts as they were before 2026-12-09 (?backing=old). With the new parts the old ones are not
    // played, but their random numbers are still drawn in the same order, so everything else in the bar stays note for note.
    const old = backing === 'old' || !song.back;
    const fill = bar % 8 === 7;      // last bar of each 8: a little drum fill
    const sec = sectionAt(song, bar), brk = sec.name === 'Breakdown', left = sec.start + sec.bars - bar;   // left = bars until the next section
    // The roll into the Drop: in the Breakdown's last 2 bars the clap speeds up and gets louder (eighths, then
    // sixteenths, then twice as fast again), and the last beat is left empty: a breath before the Drop lands.
    const rollBars = STYLES[song.styleId].roll;
    if (brk && rollBars) { if (left <= rollBars) snareRoll(left, rollBars, ev); }
    else if (brk && left <= 2) {
      const gap = left === 2 ? 2 : 1, end = left === 2 ? 16 : 12;
      for (let s = 0; s < end; s += gap) {
        const p = (left === 2 ? s : 16 + s) / 28;                // 0 at the start of the roll, 1 at its end
        ev.push({ layer: 'clap', step: s, vel: 0.3 + 0.7 * p });
        if (left === 1 && s >= 8) ev.push({ layer: 'clap', step: s + 0.5, vel: 0.3 + 0.7 * p });
      }
    }
    for (let s = 0; s < 16; s++) {
      if (song.kick[s]) ev.push({ layer: 'kick', step: s, vel: song.kick[s] });
      const add = (e) => { if (old) ev.push(e); };              // an old backing note: only played with ?backing=old
      if (song.clap[s] && !brk) add({ layer: 'clap', step: s, vel: song.clap[s] * human() });
      if (song.shaker[s]) add({ layer: 'shaker', step: s, vel: song.shaker[s] * human() });
      if (song.hat[s]) add({ layer: 'hats', open: true, step: s, vel: song.hat[s] * human() });
      else if (song.hatC[s]) add({ layer: 'hats', open: false, step: s, vel: song.hatC[s] * human() });
      if (fill && s >= 14) ev.push({ layer: 'hats', open: false, step: s + 0.5, vel: 0.5 });          // a quick hat roll into the next phrase
      const gv = song.guitarPat[s];                                                                  // 1 = down-strum, 0.7 = up-strum, 0.4 = picked note
      if (gv === 1) add({ layer: 'guitar', step: s, vel: human(), cds: GUITAR_CHORD, up: false, dur: 2.6 });
      else if (gv === 0.7) add({ layer: 'guitar', step: s, vel: 0.8 * human(), cds: GUITAR_CHORD, up: true, dur: 1.3 });
      else if (gv === 0.4) add({ layer: 'guitar', step: s, vel: 0.75 * human(), cds: [song.guitarPick[(s >> 1) % 8]], up: false, dur: 2.2 });
      if (song.hi[s]) ev.push({ layer: 'drums', hi: true, step: s, vel: song.hi[s] * human() });
      if (song.lo[s]) ev.push({ layer: 'drums', hi: false, step: s, vel: song.lo[s] * human() });
      if (fill && s >= 12 && r() < 0.6) add({ layer: 'drums', hi: r() < 0.5, step: s, vel: 0.5 + r() * 0.4 });   // the old fill: taps at random
      if (song.pluckPat[s]) add({ layer: 'pluck', step: s, vel: song.pluckPat[s] * human(), cd: song.pluckOrder[(s >> 1) % 8], oct: 1 });
      if (song.keysPat[s]) add({ layer: 'keys', step: s, vel: song.keysPat[s] * human(), cds: song.keysVoicing, dur: song.keysLong ? 7 : 1.6 });
    }
    // The percussion kit (inside the 'drums' layer): this bar's slice of the 4-bar phrase, then on the last bar of
    // each 8-bar phrase a tom fill takes over where it starts. Loudness is nudged a little per hit (its own random
    // stream, so nothing above changes), and the first beat of each 4-bar phrase is leaned on.
    if (song.kit) {
      const kh = rng((song.seed | 0) * 7919 + 13 + bar * 977), at = SECTION_INDEX[sec.name] || 1;
      const tom = fill ? kitFill(song, bar) : null, first = tom ? tom.findIndex((n) => n) : -1, stop = first < 0 ? 16 : first;
      for (let s = 0; s < stop; s++) for (const n of song.kit.steps[(bar % 4) * 16 + s]) {
        const lean = bar % 4 === 0 && s === 0 ? 1.1 : 1;
        if (n.from <= at) ev.push({ layer: 'drums', voice: n.voice, hi: !!KIT_HIGH[n.voice], step: s, vel: Math.min(1.2, n.vel * lean * (0.86 + kh() * 0.22)) });
      }
      if (tom) for (let s = stop; s < 16; s++) if (tom[s]) ev.push({ layer: 'drums', voice: tom[s].voice, hi: !!KIT_HIGH[tom[s].voice], fill: true, step: s, vel: tom[s].vel * (0.75 + 0.25 * (s - stop) / (16 - stop)) * (0.92 + kh() * 0.12) });
    }
    for (let i = 0; old && i < song.bassLine.length; i++) {
      const n = song.bassLine[i], nextStep = i + 1 < song.bassLine.length ? song.bassLine[i + 1].step : 16;
      ev.push({ layer: 'bass', step: n.step, vel: n.vel, cd: n.d, up: n.up, dur: Math.min(nextStep - n.step, song.bassType === 'log' ? 5 : 3) * 0.9 });
    }
    // strings: one bowed chord per bar. Cello takes the root, then fifth, third, seventh above.
    if (old) ev.push({ layer: 'strings', step: 0, vel: 1, voicing: [[0, -1], [4, -1], [2, 0], [6, 0]], dur: 15.2 });
    // sax: phrase A in bars 0-1, rest, phrase B in bars 4-5, rest (of each 8-bar loop).
    // In the Drop (and the Groove's second half, when plucks are the featured lead) the fast solo takes over.
    const b8 = bar % 8, solo = song.solo && (sec.name === 'Drop' || (sec.name === 'Groove' && song.lead === 'pluck' && bar - sec.start >= 8));
    const phrase = solo ? null : (b8 < 2 ? song.saxA : (b8 >= 4 && b8 < 6 ? song.saxB : null));
    if (phrase) for (const n of phrase) { const st = n.step - (b8 % 2) * 16; if (st >= 0 && st < 16) { const e = { layer: 'sax', step: st, vel: 0.85 * human(), sd: pentaOf(song.mode)[n.pos % 5], oct: Math.floor(n.pos / 5), dur: n.len * 0.9 }; if (old) ev.push(e); } }
    // piano riff: it answers the sax. Phrase A in bars 2-3, phrase B in bars 6-7 (of each 8-bar loop).
    // Each note is played as an octave (the note and the same note 7 scale steps below), the classic house-piano sound.
    const riff = (RIFF_IN[sec.name] || (sec.name === 'Groove' && song.lead === 'keys')) ? (b8 === 2 || b8 === 3 ? song.riffA : (b8 >= 6 ? song.riffB : null)) : null;
    if (riff) for (const n of riff) { const st = n.step - (b8 % 2) * 16; if (st >= 0 && st < 16) ev.push({ layer: 'keys', riff: true, step: st, vel: RIFF_VEL * (n.vel || 1) * human(), cds: n.pos >= 3 ? [RIFF_TONES[n.pos] - 14, RIFF_TONES[n.pos] - 7] : [RIFF_TONES[n.pos] - 7, RIFF_TONES[n.pos]], dur: n.len * 0.9 }); }
    if (!old) backingEvents(song, bar, sec, ev, !!riff, !!phrase);
    // In the last 8 bars before the Drop the piano introduces the lead's tune, in octaves and soft at first, so the ear
    // already knows it when the Drop brings it back. The sax and the piano riff step aside for it.
    if (brk && STYLES[song.styleId].hook && left <= 8 && b8 < 6) {
      for (let i = 0; i < ev.length; i++) if (ev[i].layer === 'sax' || (ev[i].riff && song.solo[b8].length)) { ev.splice(i, 1); i--; }
      for (const n of song.solo[b8]) ev.push({ layer: 'keys', tune: true, step: n.step, vel: TUNE_VEL * 1.15 * (n.vel < 1 ? 0.75 : 1), cds: [n.cd, n.cd + 7], dur: n.hold * 0.95 });
    }
    if (solo && song.solo[b8].length) {
      // The second time round the phrase, a few notes change and ghost notes fill some gaps (its own random stream).
      const vr = rng((song.seed | 0) * 2654435 + bar * 389 + 7), again = Math.floor((bar - sec.start) / 8) % 2 === 1;
      for (let i = 0; i < ev.length; i++) if (ev[i].layer === 'pluck' && !ev[i].solo && b8 !== 7) { ev.splice(i, 1); i--; }   // the pattern steps aside
      const hook = !!STYLES[song.styleId].hook, notes = hook && again && (b8 === 0 || b8 === 4) ? passing(song.solo[b8]) : song.solo[b8];
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i], next = i + 1 < notes.length ? notes[i + 1].step : 16;
        if (hook) { ev.push({ layer: 'pluck', solo: true, step: n.step, vel: n.vel * SOLO_VEL * (0.96 + vr() * 0.08), cd: n.cd, oct: 1, dur: n.hold * 0.95 }); continue; }
        let cd = n.cd; if (again && b8 !== 7 && n.vel < 1 && vr() < 0.35) cd = Math.max(0, Math.min(SOLO_TOP, cd + (vr() < 0.5 ? -1 : 1)));
        ev.push({ layer: 'pluck', solo: true, step: n.step, vel: n.vel * SOLO_VEL * (0.94 + vr() * 0.12), cd, oct: 1, dur: Math.min(next - n.step, 2) });
        if (again && next - n.step >= 3 && vr() < 0.5) ev.push({ layer: 'pluck', solo: true, step: n.step + 2, vel: 0.3, cd: Math.max(0, cd - 1), oct: 1, dur: 1 });
      }
    }
    // Club Drop: more action (2026-12-10, listener: "club drop needs a lot more action"). Written cells, rhythm first:
    // sixteenth hats with accents on top of the style's hats, ghost claps around the backbeat, and a clap run into
    // every 8th bar. Own random stream; only the Club Drop changes.
    if (song.styleId === 'club' && sec.name === 'Drop') {
      const cr = rng((song.seed | 0) * 40503 + bar * 211 + 19), cv = () => 0.9 + cr() * 0.2;
      const hat16 = soloPat(CLUB_DROP.hats), clapG = soloPat(b8 === 7 ? CLUB_DROP.clapRun : CLUB_DROP.claps);
      const hatAt = new Set(ev.filter((e) => e.layer === 'hats').map((e) => e.step)), clapAt = new Set(ev.filter((e) => e.layer === 'clap').map((e) => e.step));
      for (const e of ev) if (e.layer === 'clap') e.vel *= 1.2;                // the backbeat hits harder: punchier
      for (let s = 0; s < 16; s++) {
        if (hat16[s] && !hatAt.has(s)) ev.push({ layer: 'hats', open: false, step: s, vel: 0.55 * hat16[s] * cv() });
        if (clapG[s] && !clapAt.has(s)) ev.push({ layer: 'clap', step: s, vel: 0.7 * clapG[s] * cv() });
      }
    }
    // Sparkles: a written 8-bar phrase, calm until the Drop and fast in it (see SPARKLES). Until 2026-12-10 they were a few hits at random sixteenths
    // (song.bellHits, still drawn so the song's later choices keep their values, no longer played).
    for (const h of sec.name === 'Drop' ? song.sparkle.fast : song.sparkle.calm) if (h.step >> 4 === b8) ev.push({ layer: 'bells', step: h.step % 16, vel: h.vel, sd: pentaOf(song.mode)[h.pos % 5], oct: 2 + Math.floor(h.pos / 5) });
    return STYLES[song.styleId].tones ? brighten(song, bar, sec, ev) : ev;
  }

  // ---------- Feel: "the hole" (2026-12-25, off unless the page asks for it) ----------
  // On the last beat of every second 8-bar phrase (bars 15, 31 and 47) the light drums stop: hats, shaker, hand drums,
  // the tom fill, and the small claps after beat 4. Kick, the clap on beat 4, bass and chords carry on, so the next phrase lands
  // harder. The phrases in between keep their fill, so the two take turns. The Outro (bar 63) has none: a blend is on there.
  const HOLE_FROM = 12, HOLE_LAYERS = { hats: 1, shaker: 1, drums: 1 };     // step 12 = beat 4
  const holeBar = (song, bar) => bar % 16 === 15 && sectionAt(song, bar).name !== 'Outro';
  // songEvents' list without those notes: a new list, or the same one when this bar has no hole. Whole steps go, so the
  // notes that stay keep their ids (see nameEvents).
  function withHole(song, bar, events) {
    if (!holeBar(song, bar)) return events;
    return events.filter((e) => e.step < HOLE_FROM || !(HOLE_LAYERS[e.layer] || (e.layer === 'clap' && e.step > HOLE_FROM)));
  }

  // ---------- Feel: the tension loop (2026-12-25, off unless the page asks for it) ----------
  // Four chords, one bar each. The low note steps down (in G: G, F, E, E flat) while two notes, the key's fifth and
  // second (D and A), are held on top. It gets more restless each bar, then falls back home. Two of the low notes can be
  // outside the song's scale, so these are not scale positions: they are chord numbers of their own, 100 to 103, that
  // every function below understands wherever a chordDeg goes. So the sound, the lights, edits and add-ons always agree.
  const TENSION = 100, TENSION_BARS = 4, isTension = (cd) => cd >= TENSION, stepOf = (cd) => (cd - TENSION) % TENSION_BARS;
  const WALK = [0, -2, -3, -4];                                  // the low note, in piano keys from the home note
  // The chord as positions 0..6 (root, second, third, fourth, fifth, sixth, seventh), in piano keys from the home note.
  // The walking note sounds only at the bottom (position 0, an octave down); higher up, the held fifth takes its place.
  const TENSION_NOTES = [[0, 2, 3, 5, 7, 7, 10], [-2, 0, 2, 5, 7, 7, 7], [-3, 0, 2, 5, 7, 7, 7], [-4, 0, 2, 5, 7, 7, 7]];
  const TENSION_KEYS = [[0, 3, 7, 14], [-2, 2, 7, 14], [-3, 2, 7, 14], [-4, 2, 7, 14]];   // how the keys play each chord; short ghosts play only the two held notes
  function tensionNote(k, cd, oct) {
    const p = ((cd % 7) + 7) % 7, up = Math.floor(cd / 7) + oct;
    if (k && p === 0 && !(cd === 0 && oct < 0)) return 60 + 7 + 12 * (up - 1);
    return 60 + TENSION_NOTES[k][p] + 12 * up;
  }

  // ---------- turning positions into real notes ----------
  // A scale position -> MIDI note number, written as if the key were C (the transpose dial moves it to the real key).
  function scaleNote(mode, pos, oct) {
    const sc = SCALES[mode], i = ((pos % 7) + 7) % 7;
    return 60 + sc[i] + 12 * (Math.floor(pos / 7) + (oct || 0));
  }
  // A note of the current chord: chordDeg = where the chord sits in the scale, cd = 0 root, 2 third, 4 fifth, 6 seventh, 8 ninth.
  // Chords that sit high in the scale are dropped an octave so every chord lands in the same comfortable range.
  function chordNote(mode, chordDeg, cd, oct) {
    if (isTension(chordDeg)) return tensionNote(stepOf(chordDeg), cd, oct || 0);
    return scaleNote(mode, chordDeg + cd, (oct || 0) + (chordDeg >= 4 ? -1 : 0));
  }
  // The notes of one keys event. The piano riff and single notes follow the chord; whole chords have their own shape in the tension loop.
  function keysNotes(mode, chordDeg, e) {
    if (isTension(chordDeg) && !e.riff && e.cds.length > 1) { const v = TENSION_KEYS[stepOf(chordDeg)]; return (e.cds.length > 2 ? v : v.slice(2)).map((n) => 60 + n); }
    return e.cds.map((d) => chordNote(mode, chordDeg, d, 0));
  }
  // A melody note (sax, sparkles, add-ons): a scale note, except that in the tension loop the ones that would rub
  // against the walk step to the held note next to them.
  function melodyNote(mode, chordDeg, pos, oct) {
    const m = scaleNote(mode, pos, oct), k = isTension(chordDeg) ? stepOf(chordDeg) : 0; if (!k) return m;
    const p = SCALES[mode][((pos % 7) + 7) % 7];
    return p === 3 ? m - 1 : p === 8 || p === 9 ? m - p + 7 : p === 10 && k > 1 ? m - 3 : m;
  }
  // The bass ignores the transpose dial: it works out its real note and folds it into one low octave (E1 to D#2).
  // In the tension loop the bass plays only the walk. Its home note is chosen high enough (G#1 to G2) that all four steps
  // fit below it: the usual folding would jump up in the middle of the walk in four of the twelve keys.
  function bassNote(key, mode, chordDeg, cd, up) {
    if (isTension(chordDeg)) {
      const low = 28 + ((key - 28) % 12 + 12) % 12, m = (low < 32 ? low + 12 : low) + WALK[stepOf(chordDeg)];
      return up && m + 12 <= 51 ? m + 12 : m;
    }
    const pc = (key + SCALES[mode][(((chordDeg + cd) % 7) + 7) % 7]) % 12;
    return 28 + ((pc - 28) % 12 + 12) % 12 + (up ? 12 : 0);
  }
  // Key 0..11 -> how far to turn the transpose dial. Folded to -5..+6 piano keys so no key sounds too high or low.
  const keyCents = (key) => (key > 6 ? key - 12 : key) * 100;

  function chordName(key, mode, chordDeg) {
    if (isTension(chordDeg)) {
      const n = (deg, up) => spellRoot(key, deg, (key + up) % 12);
      return [NOTE_NAMES[key] + 'm(add9)', n(4, 7) + 'm/' + n(6, 10), n(1, 2) + 'sus4/' + n(5, 9), n(5, 8) + 'maj7(#11)'][stepOf(chordDeg)];
    }
    const sc = SCALES[mode], root = (key + sc[chordDeg % 7]) % 12;
    const third = (sc[(chordDeg + 2) % 7] - sc[chordDeg % 7] + 12) % 12, seventh = (sc[(chordDeg + 6) % 7] - sc[chordDeg % 7] + 12) % 12;
    return spellRoot(key, chordDeg, root) + (third === 3 ? 'm' : '') + (third === 3 ? '7' : (seventh === 11 ? 'maj7' : '7'));
  }
  // A chord's root is spelled from the key's own letters (in Bb the third chord is Db, not C#): count letters up from the
  // key's letter, then add the sharp or flat that reaches the right pitch.
  function spellRoot(key, chordDeg, root) {
    const L = 'CDEFGAB', NAT = [0, 2, 4, 5, 7, 9, 11], li = (L.indexOf(NOTE_NAMES[key][0]) + chordDeg) % 7;
    let d = ((root - NAT[li]) % 12 + 12) % 12; if (d > 6) d -= 12;
    const name = L[li] + (d === 1 ? '#' : d === -1 ? 'b' : '?');
    return /\?|Cb|Fb|E#|B#/.test(name) ? NOTE_NAMES[root] : name;   // rare spellings (Cb, E#...) read badly at the keyboard
  }
  // The 12 note names (0 = C) that belong to the key, and the ones in the current chord: used to light up piano keys.
  // chordDeg is optional: in the tension loop it adds the walking note, which can sit outside the scale.
  function scalePitchClasses(key, mode, chordDeg) {
    const out = SCALES[mode].map((n) => (key + n) % 12);
    if (isTension(chordDeg)) { const w = (key + 12 + WALK[stepOf(chordDeg)]) % 12; if (!out.includes(w)) out.push(w); }
    return out;
  }
  const chordPitchClasses = (key, mode, chordDeg) => isTension(chordDeg) ? TENSION_KEYS[stepOf(chordDeg)].map((n) => (key + 12 + n) % 12) : [0, 2, 4, 6].map((cd) => (key + SCALES[mode][(chordDeg + cd) % 7]) % 12);
  // A key that mixes well with the current one: the same key, or a close neighbour.
  const relatedKey = (key, r) => (key + pick(r, [0, 0, 0, 7, 5, 3, 9, 2, 10])) % 12;

  // ---------- the DJ deck's track view: naming every note, and your own edits ----------
  // Nothing below changes songEvents: it only reads its list. With no edits, the music is exactly what it was.
  //
  // Every note in a bar gets a name ("id") that stays the same from bar to bar while the pattern repeats:
  //   layer : step : how many of the same layer and step came before it [: flag]
  // e.g. "keys:2:0" (a chord stab), "keys:4:0:riff" (a piano riff note), "pluck:3:0:solo" (a solo note), "drums:7:0:hi" (a high hand drum).
  // The clap roll into the Drop and the drum fills get the flags ":roll" and ":fill": they cannot be edited.
  // Patterns that are longer than one bar: the percussion kit repeats every 4 bars; sparkles, sax, the piano riff and the solo every 8.
  // Kit notes are named by their sound, e.g. "drums:6:0:congaHi"; a tom fill's are "drums:12:0:fill:tomLo" (not editable).
  const LOOP_BARS = { bells: 8, sax: 8, riff: 8, solo: 8, kit: 4 };
  const loopOf = (e) => (e.riff ? LOOP_BARS.riff : e.solo ? LOOP_BARS.solo : (e.voice ? LOOP_BARS.kit : LOOP_BARS[e.layer] || 1));

  // Give each of songEvents' notes its id. Returns a list of { e, id } in the same order.
  function nameEvents(song, bar, events) {
    const sec = sectionAt(song, bar), brk = sec.name === 'Breakdown', fill = bar % 8 === 7, count = {}, used = {};
    return events.map((e) => {
      let flag = '';
      if (e.layer === 'clap' && brk) flag = ':roll';                                 // in a Breakdown the only claps are the roll
      else if (e.layer === 'hats' && e.step % 1) flag = ':fill';                     // the quick hat roll at the end of an 8-bar phrase
      else if (e.layer === 'drums' && e.voice) flag = (e.fill ? ':fill:' : ':') + e.voice;   // a kit sound
      else if (e.layer === 'drums') {
        // a fill bar adds extra hand drums on top of the pattern: the first hi (or lo) on a step that the
        // pattern asks for is the pattern's own, anything more is the fill
        const which = e.hi ? 'hi' : 'lo', mine = (e.hi ? song.hi : song.lo)[e.step] > 0, k = which + e.step;
        flag = mine && !used[k] ? ':' + which : ':fill'; used[k] = true;
        if (fill && flag === ':fill') flag = ':fill:' + which;
      } else if (e.riff) flag = ':riff';
      else if (e.tune) flag = ':tune';
      else if (e.solo) flag = ':solo';
      const base = e.layer + ':' + e.step, key = base + flag, n = count[key] || 0; count[key] = n + 1;
      return { e, id: base + ':' + n + flag };
    });
  }
  const NOT_EDITABLE = /:(roll|fill)/;

  // A new note you added ({ op: 'add', layer, step, vel, pos }). pos = the pitch: a chord position (cd) for
  // plucks, keys, guitar and bass; a scale position (sd) for sax and sparkles; drums ignore it.
  const ADD_LAYERS = { kick: 1, clap: 1, shaker: 1, hats: 1, drums: 1, bass: 1, strings: 1, pluck: 1, guitar: 1, keys: 1, sax: 1, bells: 1 };
  function addedEvent(song, ed) {
    const step = clampStep(ed.step), vel = clampVel(ed.vel === undefined ? 0.8 : ed.vel), pos = isFinite(ed.pos) ? Math.round(ed.pos) : 0;
    const e = { layer: ed.layer, step, vel };
    switch (ed.layer) {
      case 'hats': e.open = !!ed.open; break;
      case 'drums': e.hi = ed.hi === undefined ? true : !!ed.hi; if (PERC_VOICES.includes(ed.voice)) { e.voice = ed.voice; e.hi = !!KIT_HIGH[ed.voice]; } break;   // voice: a kit sound (optional)
      case 'bass': e.cd = ((pos % 7) + 7) % 7; e.up = pos >= 7; e.dur = 2 * 0.9; break;          // 7 = the root an octave up
      case 'strings': e.voicing = [[pos, 0]]; e.dur = 8; break;
      case 'pluck': e.cd = pos; e.oct = 1; break;
      case 'guitar': e.cds = [pos]; e.up = false; e.dur = 2.2; break;
      case 'keys': e.cds = [pos]; e.dur = song.keysLong ? 7 : 1.6; break;
      case 'sax': e.sd = pos; e.oct = 0; e.dur = 2 * 0.9; break;
      case 'bells': e.sd = pos; e.oct = 2; break;
    }
    return e;
  }
  // Safety: steps stay inside the bar, a note is never quieter than 0.05 (a loudness of 0 would stop the clock).
  function clampStep(s) { s = +s; return isFinite(s) ? Math.max(0, Math.min(15.99, s)) : 0; }
  function clampVel(v) { v = +v; return isFinite(v) ? Math.max(0.05, Math.min(1.5, v)) : 0.8; }

  // Move a note's pitch by `shift` steps. Chord notes move to the next chord tone (cd + 2), scale notes to the
  // next scale note (sd + 1). The bass moves along its real notes for this chord, lowest to highest:
  //   the fifth below the root (where the bass's low octave puts it there), the root, the fifth above it, the root an octave up
  // and wraps around at the ends. So "Higher" always goes up (except the wrap), and from the root it gives the fifth
  // just above, in the same low octave. Everything stays between E1 and D#3 (MIDI 28 to 51).
  // (Until 2026-12-08 the bass cycled root -> fifth -> octave-up, and a fifth sitting BELOW the root jumped
  // 17 keys up to the octave root, e.g. G1 -> C3.) h = the harmony { key, mode, chordDeg } the note will be played in.
  function shiftPitch(e, shift, h) {
    if (e.layer === 'bass') {
      if (isTension(h.chordDeg)) return;                          // the walk is the bass's only note: a pitch edit waits until the loop is over
      const opts = [[0, false], [4, false], [4, true], [0, true]].map(([cd, up]) => ({ cd, up, m: bassNote(h.key, h.mode, h.chordDeg, cd, up) }));
      const root = opts[0].m, list = opts.filter((o) => o.m >= root - 12 && o.m <= root + 12 && o.m <= 51).sort((a, b) => a.m - b.m);
      const now = bassNote(h.key, h.mode, h.chordDeg, e.cd, e.up);
      let at = list.findIndex((o) => o.m === now); if (at < 0) at = list.findIndex((o) => o.m === root);
      const to = list[(((at + shift) % list.length) + list.length) % list.length];
      e.cd = to.cd; e.up = to.up;
    } else if (e.sd !== undefined) e.sd += shift;
    else if (e.cds) e.cds = e.cds.map((d) => d + 2 * shift);
    else if (e.voicing) e.voicing = e.voicing.map(([d, o]) => [d + 2 * shift, o]);
    else if (e.cd !== undefined) e.cd += 2 * shift;
  }

  // Does an edit made on a pattern that repeats every `loop` bars apply on this bar?
  // (edit.loopBar = bar % loop of the bar where you made it; without one, it applies on every bar.)
  // edit.onlyBar = a bar number: the edit applies on that one bar and nowhere else ("Only this bar" on the page).
  function inLoop(ed, loop, bar) {
    if (ed.onlyBar !== undefined && ed.onlyBar !== null && isFinite(ed.onlyBar)) return bar === +ed.onlyBar;
    const L = ed.loop || loop; return !(L > 1 && isFinite(ed.loopBar)) || bar % L === ed.loopBar;
  }

  // The core of both functions below: every note with its id, your edits applied, muted notes marked (not removed).
  // The harmony a bar is played in: ctx = { key, mode, chordDeg } (any of them missing = the song's own).
  const harmonyOf = (song, bar, ctx) => { ctx = ctx || {}; return { key: ctx.key === undefined ? song.key : ctx.key, mode: ctx.mode || song.mode, chordDeg: ctx.chordDeg === undefined ? song.prog[Math.floor(bar / 2) % 4] : ctx.chordDeg }; };
  function editedList(song, bar, events, edits, ctx) {
    const list = nameEvents(song, bar, events).map(({ e, id }) => ({ e: Object.assign({}, e), id }));
    if (!Array.isArray(edits) || !edits.length) return list;
    const adds = {};
    for (const ed of edits) {                                                       // 1. your added notes
      if (!ed || ed.op !== 'add' || !ADD_LAYERS[ed.layer] || !inLoop(ed, LOOP_BARS[ed.layer] || 1, bar)) continue;
      const e = addedEvent(song, ed), base = e.layer + ':' + e.step, n = adds[base] || 0; adds[base] = n + 1;
      list.push({ e, id: base + ':add' + n });
    }
    for (const ed of edits) {                                                       // 2. mute, loudness and pitch changes, by id
      if (!ed || typeof ed.id !== 'string' || NOT_EDITABLE.test(ed.id)) continue;
      for (const x of list) {
        if (x.id !== ed.id || !inLoop(ed, loopOf(x.e), bar)) continue;
        if (ed.op === 'mute') x.muted = true;
        else if (ed.op === 'vel' && isFinite(ed.mul)) x.e.vel = clampVel(x.e.vel * ed.mul);
        else if (ed.op === 'pitch' && isFinite(ed.shift)) shiftPitch(x.e, Math.max(-14, Math.min(14, Math.round(ed.shift))), harmonyOf(song, bar, ctx));
      }
    }
    return list;
  }

  // songEvents with your edits applied: muted notes left out, the rest changed. A new list; songEvents' own is untouched.
  // Each returned note carries its `id` (the mixer ignores it; player.bookedNotes() reads it), and the list itself
  // carries `muted`: the notes your edits silenced, as { id, layer, step, vel }.
  // ctx (optional) = the harmony the bar is played in, { key, mode, chordDeg }; the mixer passes the one it uses.
  function applyEdits(song, bar, events, edits, ctx) {
    const list = editedList(song, bar, events, edits, ctx), out = list.filter((x) => !x.muted).map((x) => { x.e.id = x.id; return x.e; });
    out.muted = list.filter((x) => x.muted).map((x) => ({ id: x.id, layer: x.e.layer, step: x.e.step, vel: x.e.vel }));
    return out;
  }
  // The ids of songEvents' own notes, in the same order (for a bar with no edits).
  const noteIds = (song, bar, events) => nameEvents(song, bar, events).map((x) => x.id);

  // The real notes (MIDI numbers) one event asks the band for. Written exactly like the mixer's note switch
  // (js/mixer.js "one step"), and the self-test checks the two always agree. Tuned layers are "written in C"
  // (the transpose dial moves them to the real key); the bass is already real. Drums: no notes.
  function notesOf(e, key, mode, cd) {
    switch (e.layer) {
      case 'guitar': return e.cds.map((d) => chordNote(mode, cd, d, -1));
      case 'bass': return [bassNote(key, mode, cd, e.cd, e.up)];
      case 'strings': return e.voicing.map(([d, o]) => chordNote(mode, cd, d, o));
      case 'pluck': return e.under ? [chordNote(mode, cd, e.cd, e.oct), chordNote(mode, cd, e.cd, e.oct - 1)] : [chordNote(mode, cd, e.cd, e.oct)];   // under: the lead's octave below
      case 'keys': return keysNotes(mode, cd, e);
      case 'sax': return [melodyNote(mode, cd, e.sd, e.oct)];
      case 'bells': return [melodyNote(mode, cd, e.sd, e.oct)];
      default: return [];
    }
  }
  // The piano keys you actually hear: the written notes moved by the transpose dial (the bass is already real).
  const soundingOf = (e, play, key) => (e.layer === 'bass' ? play.slice() : play.map((m) => m + keyCents(key) / 100));

  // One bar as the track view draws it: every note with its id, step, length (in sixteenths), loudness,
  // the notes sent to the band (play) and the piano keys heard (sounding). ctx = { key, mode, chordDeg }, each optional.
  function barNotes(song, bar, ctx, edits) {
    ctx = ctx || {};
    const key = ctx.key === undefined ? song.key : ctx.key, mode = ctx.mode || song.mode;
    const cd = ctx.chordDeg === undefined ? song.prog[Math.floor(bar / 2) % 4] : ctx.chordDeg;
    return editedList(song, bar, songEvents(song, bar), edits, { key, mode, chordDeg: cd }).map(({ e, id, muted }) => {
      const play = notesOf(e, key, mode, cd), loop = loopOf(e);
      const n = { id, layer: e.layer, step: e.step, dur: e.dur !== undefined ? e.dur : (e.layer === 'pluck' ? 1 : e.layer === 'bells' ? 3 : 0.5), vel: e.vel, play, sounding: soundingOf(e, play, key) };
      for (const f of ['open', 'hi', 'up', 'riff', 'solo', 'voice']) if (e[f] !== undefined) n[f] = e[f];
      if (loop > 1) { n.loop = loop; n.loopBar = bar % loop; }                     // pass these back with an edit on this note
      if (NOT_EDITABLE.test(id)) n.locked = true;
      if (muted) n.muted = true;
      return n;
    });
  }

  global.Composer = { rng, KIT, PERC_VOICES, STYLES, STYLE_IDS, SCALES, NOTE_NAMES, PROGS, SOUR, RAMPS, PENTA, pentaOf, makeSong, songEvents, sectionAt, scaleNote, chordNote, bassNote, keyCents, chordName, scalePitchClasses, chordPitchClasses, relatedKey, applyEdits, noteIds, barNotes, notesOf, soundingOf, LOOP_BARS, holeBar, withHole, HOLE_FROM, TENSION, TENSION_BARS, keysNotes, melodyNote,
    // the backing band's off switch (see BACK): 'new' or 'old'. setBacking is for the checks; the page uses ?backing=old.
    BACK, SAX_CELLS, backing: () => backing, setBacking: (v) => { backing = v === 'old' ? 'old' : 'new'; return backing; } };
})(typeof window !== 'undefined' ? window : globalThis);
