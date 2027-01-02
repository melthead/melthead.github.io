// mixer.js — the clock and the song-to-song blend.
//
// ONE clock drives everything. Every 25 ms it looks 100 ms into the future (setAhead: longer with the phone locked) and books any notes that are
// due, using the sound card's own very precise clock. (Booking slightly ahead is what keeps the beat tight
// even when the page is busy.)
//
// Mixing from one song to the next works the way a DJ does it. The band has two "decks" (see instruments.js):
// the old song plays on one, the new song on the other. Over the blend (4, 8 or 16 bars):
//   - the blend starts on a phrase line, and the new song starts in its Intro;
//   - the old song keeps its kick and bass the whole way; its other drums fade out across the blend;
//     its chords and leads stay for the first half (the ones it had on the bar before the blend, so an
//     auto-mix still has the Drop's chords to work with), getting darker through a filter, and are gone by the midpoint;
//   - the new song's chords and leads arrive dark and open up over the second half;
//   - the new song's shaker and hand drums fade in across the blend; its strings and sparkles over the second half;
//   - chords change hands at the midpoint, when the only tuned thing sounding is the bass. The key never changes;
//   - on the last bar line the new song reaches its Build, and its own kick and bass take over at full level.
// So the two songs' chords never sound together, and there is never a bar without kick and bass.
//
// Extras (see "Echo" and "Blend filters" in instruments.js):
//   - as a blend begins, the old song's chords and leads get two beats of echo, so they ring out as they leave;
//   - Cut is the fast way out: on the next bar line the old song stops, its last beat echoes away, and the
//     new song starts with its whole band on beat 1 of its Groove;
//   - Wash is the soft way out: for 2 bars the old song's chords, leads and light drums dissolve into the room
//     echo (kick and bass keep going), then the new song lands on its Groove like a Cut;
//   - Next song steps up when pressed again: Long blend, then Quick mix, then Cut. A Quick mix lands on the Groove;
//   - if anything goes wrong while booking notes, the current 8 bars loop instead of the music stopping.
//
// The DJ deck (design/dj-deck-prototype.html) adds three things, all switched off until you use them:
//   - note edits: your changes to a song's notes (mute, louder/softer, higher/lower, new notes), kept per song;
//   - extra instruments (js/extras.js): booked into the same step list as the band, so Stop, the safe loop and
//     the error path silence them too. All extras rest in a blend, a Wash and the safe loop; drum extras also rest
//     when the song's kick does, tuned extras also in a Cut, so two songs' chords never overlap;
//   - jumpTo: move to the start of a section on the next bar line.
// With no edits and no extras, the band is sent exactly what it was sent before.
(function (global) {
  'use strict';
  const C = global.Composer, LAYERS = global.Band.LAYERS;

  const LOW = { kick: true, bass: true };                                   // never overlap, never go missing
  const DRUMS = { clap: true, hats: true, shaker: true, drums: true };      // crossfade across the whole blend
  const AUTO_BARS = 8;                                                      // auto-mix: the old Outro over the new Intro
  const HALF_PI = Math.PI / 2;
  // How loud each style's Build is, in dB (measured by test/selftest.html, which fails if these drift by more than 1 dB).
  // Amapiano and 3am songs are quieter by nature. During a blend the old song's kick and bass drift toward the
  // new song's loudness, so the difference is spread over the whole blend instead of landing on one bar line.
  // (2026-12-09: re-measured after the kick got bigger, the band came down to make room for the master chain, and
  // Amapiano and 3am got their STYLE_TRIM in instruments.js; the styles are now within about 1 dB.)
  const LOUDNESS = { afro: -17.1, deep: -17.2, amapiano: -17.2, club: -17.0, late: -17.2, pianohouse: -16.5, progressive: -17.2 };   // 2026-12-10: club -18 -> -17 (louder leads and kick), amapiano -16.7 -> -17.2 (trimmed)
  const DRIFT_DOWN = -4, DRIFT_UP = 2.5;                                       // the most the old song's low end may move, in dB

  // How loud a layer of the OLD song (out) and the NEW song (in) is, for a blend that is p of the way through (0..1).
  // Sine and cosine curves keep the combined loudness of a crossfading pair constant ("equal power").
  // The old song's chords and leads hold on a little longer before they fall (so the filter has something to
  // work on), and are still silent from the midpoint, where the new song's chords begin: the two never overlap.
  function fadeOut(layer, p) { return LOW[layer] ? 1 : DRUMS[layer] ? Math.cos(p * HALF_PI) : (p < 0.5 ? Math.cos(4 * p * p * HALF_PI) : 0); }
  function fadeIn(layer, p) { return LOW[layer] ? 0 : DRUMS[layer] ? Math.sin(p * HALF_PI) : (p > 0.5 ? Math.sin((p - 0.5) * 2 * HALF_PI) : 0); }

  // Blend filters (Hz), for a blend that is p of the way through. Chords and leads: the old song goes dark over the
  // first half, the new song opens up over the second half. Light drums: the old song thins out across the blend.
  const DARK = 500, BRIGHT = 18000, THIN = 1500;
  const filterOut = (group, p) => (group === 'tune' ? BRIGHT * Math.pow(DARK / BRIGHT, Math.min(1, p * 2)) : 20 * Math.pow(THIN / 20, p));
  const filterIn = (group, p) => (group === 'tune' ? DARK * Math.pow(BRIGHT / DARK, Math.max(0, Math.min(1, p * 2 - 1))) : 20);
  const CARRY = 0.7;                                                        // the old song's chords and leads step back a little as the blend begins: room for their echo
  const WASH_BARS = 2;                                                      // how long a Wash takes before the new song lands

  function createPlayer(ctx, band) {
    const st = {
      A: null, B: null,            // A = now playing, B = up next
      deckA: 0,                    // which deck A is on (B is on the other one)
      barA: 0, barB: 0,            // which bar each song is on
      blend: 0, blending: false, autoAdvance: false, glide: null,
      len: AUTO_BARS, done: 0,     // a running blend: how many bars long, how many are finished
      armed: null,                 // "Next song" was pressed: { len, at } = start a blend of len bars when A reaches bar `at`
      after: null,                 // a song queued while a blend was running: it plays after the one mixing in
      snap: null,                  // the old song's layer levels when the blend began
      drift: 0,                    // how far (dB) the old song's kick and bass move during this blend, toward the new song's loudness
      cut: false,                  // Cut was pressed: switch songs on the next bar line
      quick: false,                // the running blend is a Quick mix (or was stepped up): it lands on the new song's Groove
      wash: null,                  // Wash was pressed: { done } = how many of its bars have begun (-1 = starts on the next bar line)
      fx: { echo: true, filter: true, wash: true },   // the three effects, each with its own switch (the self-test measures them one at a time)
      echoed: false,               // this bar's echo is already booked
      loop: null,                  // you asked to stay here: { from } = repeating the 8 bars from this bar (setLoop)
      safe: null,                  // something went wrong: { from } = looping the 8 bars from this bar; { kb: true } = emergency kick only
      inBar: false, faults: 0, skipped: 0,   // inside beginBar right now; errors caught; single notes skipped
      autoMix: true, bpm: 122, key: 9, pendingKey: null,
      ahead: 0.1,                  // how far ahead notes are booked, in seconds (setAhead)
      playing: false, step: 0, next: 0, late: 0, played: 0, timer: null,
      steps: [],                   // this bar's notes, sorted into 16 steps
      harm: null, chordDeg: 0,     // which song owns the harmony right now, and the current chord
      ui: [],                      // messages for the screen: {t, type, ...}
      makeNext: null,              // function the page provides: returns the next song to queue
      force: {},                   // your own switches: force[layer] = 'on' (always play) or 'off' (silent); missing = the song decides
      edits: {},                   // DJ deck: your note edits per song code ("afro-42"): a list of { op, ... } (see Composer.applyEdits)
      feel: { roll: 0, hole: false, tension: false },   // the Feel panel: roll = how far the keys chords are spread (0..1), hole = light drums stop on the last beat of every second phrase, tension = the Groove plays the tension loop
      walking: false,              // the tension loop is playing right now
      extras: [],                  // DJ deck: extra instruments, { id, def, on, level, ride, leaving } (see js/extras.js and "extra instruments" below)
      slots: (global.Extras && global.Extras.SLOTS) || 4,   // DJ deck: how many extras can be in at once (leaving ones do not count)
      bars: 0,                     // bar lines begun since the player was made: only ever counts up (fades are measured in these)
      jump: null,                  // DJ deck: jump to this section's first bar on the next bar line
      jumpWhy: null,               // DJ deck: why the last jumpTo said no, in plain words (null = it said yes)
    };
    const songCode = (song) => song.styleId + '-' + song.seed;
    // This bar's events with your edits applied. No edits for this song: the events are used exactly as they are.
    // A broken edit must never stop the music, so any error here falls back to the song as written.
    function edited(song, bar, ev) {
      const list = st.edits[songCode(song)];
      if (!list || !list.length) return ev;
      try { return C.applyEdits(song, bar, ev, list, { key: st.key, mode: st.harm.mode, chordDeg: st.chordDeg }); } catch (e) { return ev; }   // the harmony this bar is played in (a bass pitch edit needs it)
    }
    const gains = [{}, {}];        // the last blend volume sent to each deck and layer (so nothing is sent twice)
    const filt = [{}, {}];         // the last filter setting sent to each deck and group
    const OPEN = (global.Band && global.Band.FILTER_OPEN) || { tune: 20000, drums: 20 };
    function setFilter(deck, group, hz, t, glide) {
      if (filt[deck][group] === hz || !band.setFilter) return;
      filt[deck][group] = hz; band.setFilter(deck, group, hz, t, glide);
    }
    // How much of the old song's chords, leads and light drums is left "dry" during a Wash (1 = all of it).
    const washAmount = (s) => (st.wash && st.wash.done >= 0 ? Math.min(1, (st.wash.done + (s + 1) / 16) / WASH_BARS) : 0);
    const washDry = (s) => 0.2 + 0.8 * Math.cos(washAmount(s) * HALF_PI);
    const INTRO = 0, BUILD = 1, GROOVE = 2, OUTRO = 5;

    function setGain(deck, layer, v, t, glide) {
      if (gains[deck][layer] === v) return;
      gains[deck][layer] = v; band.setBlend(layer, v, t, glide, deck);
    }
    const progress = () => (st.autoAdvance ? Math.min(1, st.done / st.len) : st.blend);
    // The new song loops its Intro until the blend ends, then jumps to its Build.
    const introBar = () => ((st.barB % 8) + 8) % 8;

    function beginBlend(len, auto, quick) {
      st.blending = true; st.autoAdvance = auto; st.len = len; st.done = 0; st.blend = 0; st.armed = null; st.quick = !!quick;
      st.barB = (8 - (len % 8)) % 8;                              // so the new song lands on its Build exactly as the blend ends
      st.snap = Object.assign({}, C.sectionAt(st.A, Math.max(0, st.barA - 1)).levels);   // the layers the old song had on the bar before this line
      st.glide = auto ? { from: st.bpm, to: st.B.bpm } : null;
      const gap = (LOUDNESS[st.B.styleId] || 0) - (LOUDNESS[st.A.styleId] || 0);
      st.drift = LOUDNESS[st.B.styleId] && LOUDNESS[st.A.styleId] ? Math.max(DRIFT_DOWN, Math.min(DRIFT_UP, gap)) : 0;
    }
    function cancelBlend() { st.blending = false; st.autoAdvance = false; st.blend = 0; st.done = 0; st.glide = null; st.armed = null; st.snap = null; st.quick = false; }

    // ---------- start of every bar: decide who plays what ----------
    function beginBar(t) {
      let arrived = false;         // true on the bar where the new song takes over
      // 1. a blend in progress moves forward one bar; at the end the next song becomes the current song
      //    A Cut does the same thing at once, from wherever both songs are, and lands on the new song's Groove.
      st.inBar = true; st.bars++;
      //    A Wash is a Cut that happens WASH_BARS bar lines after it starts.
      let washed = false;
      if (st.wash) { st.wash.done++; if (st.wash.done >= WASH_BARS) { washed = !!st.B; st.wash = null; } }
      const cut = (st.cut || washed) && !!st.B; st.cut = false; st.echoed = false;
      if (st.blending && st.autoAdvance && !cut) { st.done++; st.blend = progress(); }
      if (cut || (st.blending && st.blend >= 0.9999)) {
        if (cut) st.bpm = st.B.bpm;                       // a Cut does not glide: the new song arrives at its own tempo
        else if (st.glide) st.bpm = st.glide.to;          // finish the tempo glide exactly on the new song's tempo
        const groove = cut || st.quick;                   // exits (Cut, Wash, Quick mix) land on the Groove; unhurried blends on the Build
        if (band.setWash) band.setWash(st.deckA, 0, t, 0.02);   // the reverb send shuts; what is already in the room rings on
        st.A = st.B; st.deckA = 1 - st.deckA; st.barA = st.A.sections[groove ? GROOVE : BUILD].start;
        st.B = st.after || (st.makeNext ? st.makeNext() : null); st.after = null;
        cancelBlend(); st.barB = 0; arrived = true; st.wash = null;   // a blend that ends during a Wash wins: the Wash is dropped, so no song is skipped
        st.safe = null; st.loop = null;                   // a new song has arrived (e.g. by the blend slider): the safe loop is over
        st.ui.push({ t, type: 'song' });
      }
      // DJ deck: a section jump lands here, on the bar line (refused when it was asked if a blend, Wash, Cut or safe loop was on)
      if (st.jump !== null) { if (!st.blending && !st.wash && !st.safe && !st.armed && !arrived) st.barA = st.A.sections[st.jump].start; st.jump = null; }
      // Safe loop (something went wrong earlier): stay inside the same 8 bars, start no blends.
      if (st.safe && st.barA >= st.safe.from + 8) st.barA = st.safe.from;
      else if (st.loop && !st.blending && st.barA >= st.loop.from + 8) st.barA = st.loop.from;      // your own loop: the same, but playing as usual
      // 2. start a blend: because you pressed Next song (on its phrase line), or because the song reached its Outro (auto-mix)
      if (!st.blending && st.B && !st.wash && !st.safe) {
        if (st.armed && st.barA >= st.armed.at) beginBlend(st.armed.len, true, st.armed.quick);
        else if (!st.armed && !st.loop && st.autoMix && st.barA >= st.A.sections[OUTRO].start && st.barA % 4 === 0) beginBlend(AUTO_BARS, true, false);
      }
      // ...or, with auto-mix off, loop the middle of the song
      if (!st.blending && !st.safe && !st.loop && !(st.autoMix && st.B) && st.barA >= st.A.loopEnd) st.barA = st.A.loopStart;
      // 3. tempo glides toward the next song's tempo during an automatic blend
      if (st.blending && st.glide) st.bpm = st.glide.from + (st.glide.to - st.glide.from) * progress();

      // 4. harmony: the old song's chords for the first half of a blend, the new song's for the second half.
      //    The new song always takes over the key that is playing, so the key never jumps by itself.
      const harm = st.blending && progress() >= 0.5 ? st.B : st.A;
      const handover = st.harm && harm !== st.harm; st.harm = harm;
      if (st.pendingKey !== null) { st.key = st.pendingKey; st.pendingKey = null; band.setKeyCents(C.keyCents(st.key), t); }
      if (handover || st.key !== harm.key) harm.key = st.key;
      const harmBar = harm === st.A ? st.barA : introBar();
      st.chordDeg = harm.prog[Math.floor(harmBar / 2) % 4];
      // The chord after this one (chords change every 2 bars), for the piano's "next chord" hint. A blend's hand-over can still change it.
      let nextDeg = harm.prog[(Math.floor(harmBar / 2) + 1) % 4], nextIn = 2 - (harmBar % 2);
      let thenDeg = harm.prog[(Math.floor(harmBar / 2) + 2) % 4];   // and the one after that, for the phone piano's look-ahead
      // Feel: the tension loop. In the Groove, from a 4-bar line on, one of its four chords a bar takes the place of the
      // song's own; the Drop then opens up again. (Not in the Breakdown: the bass rests there, so nobody would hear it walk.
      // Not in a major song either: the loop's chords are minor, so they would rub against its tune.)
      const loopOk = st.feel.tension && harm.mode !== 'major' && !st.blending && !st.wash && !st.safe, inGroove = (bar) => C.sectionAt(st.A, bar).name === 'Groove';
      st.walking = loopOk && inGroove(st.barA) && (st.walking || st.barA % C.TENSION_BARS === 0);
      if (loopOk) {
        const degAt = (bar) => (inGroove(bar) && (st.walking || bar - bar % C.TENSION_BARS > st.barA) ? C.TENSION + bar % C.TENSION_BARS : harm.prog[Math.floor(bar / 2) % 4]);
        const changeAfter = (bar) => { const now = degAt(bar); for (let k = 1; k < 8; k++) if (degAt(bar + k) !== now) return bar + k; return bar + 2; };
        st.chordDeg = degAt(st.barA);
        const next = changeAfter(st.barA); nextDeg = degAt(next); nextIn = next - st.barA; thenDeg = degAt(changeAfter(next));
      }

      // 5. each song's layers go to its own deck
      const deckA = st.deckA, deckB = 1 - deckA, barSeconds = 16 * 60 / st.bpm / 4, p = progress();
      if (band.setDeckStyle) { band.setDeckStyle(deckA, st.A.styleId, t - 0.03); if (st.B) band.setDeckStyle(deckB, st.B.styleId, t - 0.03); }   // each style's own kick, pump and loudness
      const secA = C.sectionAt(st.A, st.barA), evA = edited(st.A, st.barA, st.feel.hole && !st.blending && !st.safe ? C.withHole(st.A, st.barA, C.songEvents(st.A, st.barA)) : C.songEvents(st.A, st.barA));
      st.booked = { song: st.A, bar: st.barA, ev: evA };          // only remembered, for player.bookedNotes(); changes nothing
      const secB = st.blending ? st.B.sections[INTRO] : null, evB = st.blending ? edited(st.B, introBar(), C.songEvents(st.B, introBar())) : null;
      const pEnd = st.blending && st.autoAdvance ? Math.min(1, (st.done + 1) / st.len) : p;
      st.steps = Array.from({ length: 16 }, () => []);
      const levels = {};
      for (const layer of LAYERS) {
        // the old song: its usual plan, except that in a blend it always keeps kick and bass (its Outro levels)
        let a = st.blending ? (LOW[layer] ? st.A.sections[OUTRO].levels[layer] : st.snap[layer] * (DRUMS[layer] ? 1 : CARRY)) : secA.levels[layer];
        let b = st.blending ? secB.levels[layer] : 0;
        if (st.force[layer] === 'off') { a = 0; b = 0; }
        else if (st.force[layer] === 'on') {                       // you switched it on: play even if the song is resting it
          if (a === 0) a = st.A.full[layer];
          if (st.blending && b === 0 && !LOW[layer]) b = st.B.full[layer];
        }
        const soon = arrived && (LOW[layer] || cut);               // the new kick and bass arrive at full level, not faded in (after a Cut, the whole band does)
        const stepBack = st.blending && st.done === 0 && !LOW[layer] && !DRUMS[layer];   // first bar of a blend: the chords step back quickly, under their own echo
        band.setSection(layer, a, soon ? t - 0.03 : t, soon ? 0.015 : barSeconds * (stepBack ? 0.12 : 0.6), deckA);
        band.setSection(layer, b, t, barSeconds * 0.6, deckB);
        if (!st.blending) { setGain(deckA, layer, LOW[layer] || !st.wash ? 1 : washDry(-1), t - 0.03, 0.005); setGain(deckB, layer, 0, t - 0.03, 0.01); }
        const hearA = a > 0 && (!st.blending || fadeOut(layer, p) > 0.001 || fadeOut(layer, pEnd) > 0.001);
        const hearB = b > 0 && st.blending && (fadeIn(layer, p) > 0.001 || fadeIn(layer, pEnd) > 0.001);
        if (hearA) for (const e of evA) if (e.layer === layer) st.steps[e.step | 0].push({ e, deck: deckA, song: st.A });   // silent layers book no notes
        if (hearB) for (const e of evB) if (e.layer === layer) st.steps[e.step | 0].push({ e, deck: deckB, song: st.B });
        levels[layer] = hearA ? a : (hearB ? b : 0);
      }
      if (st.extras.length) { rideExtras(t, barSeconds); bookExtras(levels); }
      if (!st.blending) for (const d of [0, 1]) for (const g in OPEN) setFilter(d, g, OPEN[g], t - 0.03, 0.005);   // outside a blend the filters do nothing
      const mix = st.blending ? { state: 'mix', quick: st.quick, done: Math.min(Math.round(st.len), Math.floor(st.done) + 1), len: Math.round(st.len), auto: st.autoAdvance }
        : (st.armed ? { state: 'wait', quick: st.armed.quick, bars: st.armed.at - st.barA } : null);
      st.ui.push({ t, type: 'bar', section: st.blending ? 'Mixing out' : secA.name, bar: st.barA, chord: C.chordName(st.key, harm.mode, st.chordDeg), chordDeg: st.chordDeg, nextChord: C.chordName(st.key, harm.mode, nextDeg), nextChordDeg: nextDeg, nextChordIn: nextIn, thenChordDeg: thenDeg, mode: harm.mode, key: st.key, blend: st.blend, bpm: st.bpm, levels, mix, cut, washed, wash: st.wash ? st.wash.done + 1 : 0, safe: !!st.safe });
      st.barA++; if (st.blending) st.barB++;
      st.inBar = false;
    }

    // ---------- extra instruments (DJ deck) ----------
    // Book this bar's notes for every extra that is switched on, into the same step list as the band.
    // Every extra rests in a blend, a Wash and the safe loop. Drum extras play only while the song's kick plays.
    // Tuned extras play the chords of the song that owns the harmony (and rest in a Cut: see playExtraNote).
    function bookExtras(levels) {
      const X = global.Extras; if (!X || !X.events) return;
      for (const x of st.extras) {
        if (!x.on) continue;
        if (st.safe || st.blending || st.wash || (x.def.kind === 'drum' && !(levels.kick > 0))) continue;
        let evs = []; try { evs = X.events(st.A, st.barA, x.def) || []; } catch (e) { evs = []; }
        if (st.feel.hole && x.def.kind === 'drum' && C.holeBar(st.A, st.barA)) evs = evs.filter((e) => e.step < C.HOLE_FROM);   // a drum add-on leaves the hole empty too
        for (const e of evs) { const s = Math.max(0, Math.min(15, e.step | 0)); st.steps[s].push({ e, deck: st.deckA, song: st.A, x }); }
      }
    }
    // Fades. An extra's `ride` = { from, to, start, bars, then }: its volume moves from `from` to `to` over `bars` bar
    // lines, beginning on bar line number `start` (st.bars), along an equal-power curve (the same shape as a blend's
    // drums, so a swap's fade out and fade in add up to an even loudness). The band gets one straight slide per bar.
    // When the last fade bar is over: then = 'off' switches it off, 'remove' takes it out, null leaves it playing.
    const rideAt = (r, p) => (r.to >= r.from ? r.from + (r.to - r.from) * Math.sin(p * HALF_PI) : r.to + (r.from - r.to) * Math.cos(p * HALF_PI));
    function finishRide(x) {
      const r = x.ride; if (!r) return;
      x.ride = null; x.level = r.to;
      if (r.then === 'remove') { dropExtra(x.id); return; }
      if (r.then === 'off') { x.on = false; x.level = 1; }        // off: back to full, so a later instant On is heard at once
      if (band.setExtraRide) band.setExtraRide(x.id, x.level);
    }
    function rideExtras(t, len) {
      for (const x of st.extras.slice()) {
        const r = x.ride; if (!r) continue;
        const k = st.bars - r.start; if (k < 0) continue;          // not begun yet: it holds at `from`
        if (k >= r.bars) { finishRide(x); continue; }
        const p0 = k / r.bars, p1 = (k + 1) / r.bars;
        x.level = rideAt(r, p1);
        if (band.setExtraRide) band.setExtraRide(x.id, x.level, t, t + len, rideAt(r, p0));
      }
    }
    function startRide(x, to, bars, then) {
      const midFade = !!x.ride, from = midFade || x.on ? x.level : 0;
      x.ride = { from, to, start: st.bars + 1, bars, then: then || null }; x.level = from;
      // Hold at `from` until the next bar line. In the middle of a fade the band's slide for this bar already ends
      // there, so it is left to finish (no jump); otherwise set it now (e.g. silence before a fade in).
      if (!midFade && band.setExtraRide) band.setExtraRide(x.id, from);
    }
    function dropExtra(id) { st.extras = st.extras.filter((x) => x.id !== id); if (band.removeExtra) band.removeExtra(id); }
    const fadeOf = (opts, d) => { const b = opts && opts.fadeBars; return isFinite(b) && b > 0 ? Math.round(b) : (d || 0); };

    // Play one booked extra note (never through the band's own note switch).
    function playExtraNote(x, e, tt, s16) {
      if (!band.playExtra || !st.extras.includes(x) || !x.on) return;              // removed or switched off since it was booked
      const tuned = x.def.kind !== 'drum';
      if (tuned && (st.cut || st.blending || st.wash || st.safe)) return;          // e.g. a Cut pressed in the middle of the bar
      let midi = null;
      if (tuned) midi = e.sd !== undefined ? C.melodyNote(st.harm.mode, st.chordDeg, e.sd, e.oct || 0) : C.chordNote(st.harm.mode, st.chordDeg, e.cd || 0, e.oct || 0);
      try {
        const played = band.playExtra(x.id, tt, midi, (e.dur || 1) * s16, e.vel === undefined ? 0.8 : e.vel);
        const sounding = tuned && isFinite(played) && played !== null ? [played + C.keyCents(st.key) / 100] : [];
        st.ui.push({ t: tt, type: 'hit', layer: x.id, extra: true, sounding });
      } catch (err) { st.skipped++; }
    }

    // ---------- one step (a sixteenth note): turn this step's events into sound ----------
    // Nothing that goes wrong in here may stop the music (framework check B6). One bad note is skipped. Anything
    // bigger puts the mixer in a safe loop of the current 8 bars; if that fails too, a plain kick keeps time.
    function scheduleStep(i, t) {
      if (st.safe && st.safe.kb) { emergency(i, t); return; }
      try { bookStep(i, t); } catch (e) { fault(e, i, t); }
    }
    function emergency(i, t) { if (i % 4 === 0) { try { band.kick(t, 1, st.deckA); st.ui.push({ t, type: 'hit', layer: 'kick', sounding: [] }); } catch (e) { /* nothing left to try */ } } }
    function fault(e, i, t) {
      st.faults++;
      const wasBlending = st.blending, again = !!st.safe;
      try { cancelBlend(); st.cut = false; st.wash = null; if (band.fxReset) band.fxReset(); filt[0] = {}; filt[1] = {}; } catch (e2) { /* keep going */ }
      if (!isFinite(st.bpm) || st.bpm <= 0) st.bpm = (st.A && st.A.bpm) || 120;
      if (wasBlending) { try { st.B = st.makeNext ? st.makeNext() : null; } catch (e2) { st.B = null; } st.after = null; }   // the song that was coming in may be the faulty one
      if (again) {                                                // the safe loop failed as well: emergency kick only
        st.safe = { kb: true };
        // no more bar lines run from here, so open the kick's own volumes now (it may be resting, e.g. in a Breakdown)
        try { band.setSection('kick', 1, t, 0.01, st.deckA); gains[st.deckA].kick = 1; band.setBlend('kick', 1, t, 0.01, st.deckA); } catch (e2) { /* keep going */ }
      }
      else {
        if (st.inBar) st.barA++;                                  // the bar that failed still counts
        st.safe = { from: Math.floor(Math.max(0, st.barA - 1) / 8) * 8 };
      }
      st.inBar = false;
      // this bar plays a plain kick, so there is never a silent bar
      st.steps = Array.from({ length: 16 }, (x, k) => (k % 4 === 0 && k >= i % 16 ? [{ e: { layer: 'kick', step: k, vel: 1 }, deck: st.deckA, song: st.A }] : []));
      st.ui.push({ t, type: 'fault', message: String((e && e.message) || e), kb: !!st.safe.kb });
      if (st.safe.kb) emergency(i, t); else if (i % 4 === 0) { try { band.kick(t, 1, st.deckA); } catch (e2) { /* keep going */ } }
    }
    function bookStep(i, t) {
      const s = i % 16; if (s === 0) beginBar(t);
      const s16 = 60 / st.bpm / 4, mode = st.harm.mode, cd = st.chordDeg;
      if (st.blending) {                                            // move the song-to-song fades along, a little every step
        const p = st.autoAdvance ? Math.min(1, (st.done + (s + 1) / 16) / st.len) : st.blend, deckB = 1 - st.deckA;
        const lowDrift = Math.pow(10, st.drift * p / 20);          // the old kick and bass ease toward the new song's loudness
        const dry = st.wash ? washDry(s) : 1;                       // a Wash pressed mid-blend also dissolves the old song
        for (const layer of LAYERS) { setGain(st.deckA, layer, fadeOut(layer, p) * (LOW[layer] ? lowDrift : dry), t, s16 * 0.7); setGain(deckB, layer, fadeIn(layer, p), t, s16 * 0.7); }
        if (st.fx.filter) for (const g in OPEN) { setFilter(st.deckA, g, filterOut(g, p), t, s16 * 0.7); setFilter(deckB, g, filterIn(g, p), t, s16 * 0.7); }
      } else if (st.wash && st.wash.done >= 0) {
        const dry = washDry(s); for (const layer of LAYERS) if (!LOW[layer]) setGain(st.deckA, layer, dry, t, s16 * 0.7);
      }
      // Wash: the old song's chords, leads and light drums are pushed into the room echo, more and more.
      if (st.wash && st.wash.done >= 0 && st.fx.wash && band.setWash) band.setWash(st.deckA, washAmount(s), t, s16 * 0.7);
      // Echo: booked at the end of a bar, when the next bar line is a Cut (its last beat) or the start of a blend (its last two beats).
      if (s >= 8 && !st.echoed && st.fx.echo && st.B && !st.safe && !st.wash && band.echoThrow) {
        const line = t + (16 - s) * s16;
        const blendNext = !st.blending && (st.armed ? st.barA >= st.armed.at : st.autoMix && st.barA >= st.A.sections[OUTRO].start && st.barA % 4 === 0);
        if (st.cut) { if (s >= 12) { st.echoed = true; band.echoThrow({ tune: 1, drums: 0.8 }, t, line, s16); } }   // a Cut is coming: its echo, not the blend's
        else if (blendNext && s === 8) { st.echoed = true; band.echoThrow({ tune: 1 }, t, line, s16); }
      }
      const sw = st.A.swing;                                        // during a blend both songs swing the old song's way, so their shakers land together
      for (const { e, deck, song, x } of st.steps[s]) {
        const tt = t + (e.step % 1) * s16 + (s % 2 ? sw * s16 : 0);     // off-beat steps land a little late = swing
        if (x) { playExtraNote(x, e, tt, s16); continue; }            // an extra instrument (DJ deck), not one of the band's twelve
        try { if (e.tone) playTone(e, tt, s16, mode, cd, deck); else switch (e.layer) {
          case 'kick': band.kick(tt, e.vel, deck); break;
          case 'clap': band.clap(tt, e.vel, deck); break;
          case 'shaker': band.shaker(tt, e.vel, deck); break;
          case 'hats': band.hat(tt, e.open, e.vel, deck); break;
          case 'guitar': band.guitar(tt, e.cds.map((d) => C.chordNote(mode, cd, d, -1)), e.vel, e.dur * s16, e.up, deck); break;
          case 'drums': if (e.voice && band.perc) band.perc(tt, e.voice, e.vel, deck); else band.tap(tt, e.hi, e.vel, deck); break;   // voice = a percussion kit sound
          case 'bass': { const n = C.bassNote(st.key, mode, cd, e.cd, e.up), even = C.STYLES[song.styleId].evenBass || 0; band.bass(tt, n, e.dur * s16, even ? e.vel * Math.pow(10, -Math.min(4, Math.max(0, n - 33) * even) / 20) : e.vel, song.bassType, deck); break; }
          case 'strings': band.strings(tt, e.voicing.map(([d, o]) => C.chordNote(mode, cd, d, o)), e.dur * s16, e.vel, deck); break;
          case 'pluck': band.pluck(tt, C.chordNote(mode, cd, e.cd, e.oct), e.vel, deck); break;
          case 'keys': {
            const notes = C.keysNotes(mode, cd, e);
            if (st.feel.roll > 0 && !e.riff) notes.roll = st.feel.roll;   // Feel: chords roll, the piano riff does not
            if (e.riff) notes.mellow = true;                             // the riff gets a rounder piano than the chords
            band.keys(tt, notes, e.dur * s16, e.vel, deck); break;
          }
          case 'sax': band.sax(tt, C.melodyNote(mode, cd, e.sd, e.oct), e.dur * s16, e.vel, deck); break;
          case 'bells': band.bell(tt, C.melodyNote(mode, cd, e.sd, e.oct), e.vel, deck); break;
        } } catch (err) { st.skipped++; continue; }                 // one bad note: skip it, keep the beat
        st.ui.push({ t: tt, type: 'hit', layer: e.layer, sounding: hitKeys(e, mode, cd) });   // tells the screen this instrument just played, and which piano keys
      }
      if (st.ui.length > 600) st.ui.splice(0, st.ui.length - 600);
    }

    // The brighter voices of Piano house and Progressive (an event names one in `tone`, see Composer STYLES). It plays in
    // its layer's own channel, so your faders, the fades and the blends treat it like the usual instrument there.
    function playTone(e, tt, s16, mode, cd, deck) {
      switch (e.tone) {
        case 'grand': {
          const notes = C.notesOf(e, st.key, mode, cd);
          const tune = e.riff || (e.cds && e.cds.length === 2 && e.cds[1] - e.cds[0] === 7);   // the tune, in octaves: it stays tight
          if (st.feel.roll > 0 && e.layer === 'keys' && !tune) notes.roll = st.feel.roll;       // Feel: the house piano's chords roll too
          band.grand(tt, notes, e.dur * s16, e.vel, deck, e.layer); break;
        }
        case 'saw': band.saw(tt, C.notesOf(e, st.key, mode, cd), e.dur * s16, e.vel, { layer: e.layer, bright: e.bright, soft: e.soft }, deck); break;
        case 'snare': band.snare(tt, e.vel, e.bright, deck); break;
        case 'riser': band.riser(tt, e.dur * s16, e.vel, e.from, e.to, deck); break;
        case 'crash': band.crash(tt, e.vel, deck); break;
      }
    }

    // The piano keys a band note sounds on, for the screen (worked out separately: what the band is sent is untouched).
    function hitKeys(e, mode, cd) { try { return C.soundingOf(e, C.notesOf(e, st.key, mode, cd), st.key); } catch (err) { return []; } }

    // ---------- the live clock ----------
    function tick() {
      const now = ctx.currentTime;
      if (!isFinite(st.bpm) || st.bpm <= 0) st.bpm = (st.A && st.A.bpm) || 120;   // a broken tempo would stall the clock
      while (st.next < now + st.ahead) {
        if (st.next < now - 0.02 && st.step % 16 !== 0) st.late++;      // too late to sound right: skip it (never skip a bar line)
        else { scheduleStep(st.step, Math.max(st.next, now + 0.005)); st.played++; }
        st.next += 60 / st.bpm / 4; st.step++;
        if (now - st.next > 1) { st.next = now + 0.05; st.step += (16 - st.step % 16) % 16; }   // woke from sleep: restart on a bar line
      }
    }

    // The next bar line that is also a line of `every` bars (st.barA is always the bar that starts next).
    const nextLine = (every) => Math.ceil(st.barA / every) * every;

    const player = {
      state: st,
      load(song) {                                        // make this the current song right away
        cancelBlend(); st.after = null; st.cut = false; st.wash = null; st.safe = null; st.loop = null; filt[0] = {}; filt[1] = {}; if (band.fxReset) band.fxReset();
        st.A = song; st.barA = 0; st.harm = null; st.jump = null; st.booked = null;
        st.bpm = song.bpm; st.pendingKey = song.key; st.step = 0;
        st.ui.push({ t: ctx.currentTime, type: 'song' });
      },
      // Set "up next". While a blend is running, the song is kept for after the one mixing in. Returns 'next' or 'after'.
      queue(song) { if (st.blending) { st.after = song; return 'after'; } st.B = song; return 'next'; },
      start() {
        if (st.playing || !st.A) return;
        // Stopped with a long look-ahead (a locked phone): notes are still booked, so begin after them, not on top of them.
        const now = ctx.currentTime, booked = st.next - now;
        st.playing = true; st.step = 0; st.next = now + (booked > 0.3 && booked < 2 ? booked : 0.12); st.late = 0; st.played = 0;
        st.timer = setInterval(tick, 25); tick();
      },
      // Stopping cancels any blend, so the two songs can never come back out of step.
      stop() { st.playing = false; clearInterval(st.timer); st.jump = null; cancelBlend(); st.cut = false; st.wash = null; st.safe = null; st.loop = null; filt[0] = {}; filt[1] = {}; if (band.fxReset) band.fxReset(); st.barA -= st.barA % 8; if (st.barA < 0) st.barA = 0; },
      setTempo(bpm) { st.bpm = bpm; st.glide = null; },   // touching the tempo cancels any automatic glide
      setKey(key) { st.pendingKey = key; },               // lands on the next bar line
      setAutoMix(on) { st.autoMix = on; },
      // How far ahead to book, in seconds. 0.1 keeps every button quick. A locked phone wakes the page less often, so there
      // the notes are booked further ahead and a late wake-up is not heard (js/phone-audio.js).
      setAhead(sec) { st.ahead = Math.max(0.1, Math.min(1.5, +sec || 0.1)); if (st.playing) tick(); },
      // The Feel panel: { roll: 0..1, hole: true/false, tension: true/false }; leave one out to keep it. Everything off = songs exactly as written.
      setFeel(f) { if (f.roll !== undefined) st.feel.roll = Math.max(0, Math.min(1, +f.roll || 0)); if (f.hole !== undefined) st.feel.hole = !!f.hole; if (f.tension !== undefined) st.feel.tension = !!f.tension; },
      setForce(layer, mode) { if (mode === 'on' || mode === 'off') st.force[layer] = mode; else delete st.force[layer]; },   // lands on the next bar line
      // "Next song": blend to "up next" over `bars` bars (4 = quick mix, 16 = long blend), starting on the next
      // phrase line. Pressing it again steps up, and never makes things slower: Long blend, then Quick mix, then Cut.
      //   - a Long blend that is waiting becomes a Quick mix on the next 4-bar line (or its own line, if that is sooner);
      //   - a Long blend that is running (also an auto-mix, or one you are dragging by hand) becomes a Quick mix:
      //     it finishes on the next 4-bar line, or when it would have ended anyway, and lands on the Groove;
      //   - a Quick mix, waiting or running, becomes a Cut.
      // The step lives on the waiting or running blend, so it starts again from the bottom for every new blend.
      // Returns what happened: 'wait', 'quick', 'cut' or null (nothing queued).
      nextSong(bars) {
        if (!st.B) return null;
        bars = bars || AUTO_BARS; st.safe = null; st.loop = null;
        if (st.wash) return 'wash';                                // a Wash is already on its way out
        if (st.blending) {
          if (st.quick) return player.cut();
          const own = st.autoAdvance ? Math.max(1, Math.ceil(st.len - st.done)) : Infinity;   // bars this blend still had, counting the one playing now
          const left = Math.max(1, Math.min(nextLine(4) - st.barA + 1, own)), p = Math.min(progress(), 0.95);
          st.len = left / (1 - p); st.done = st.len - left; st.autoAdvance = true; st.quick = true;
          if (!st.glide) st.glide = { from: st.bpm, to: st.B.bpm };
          return 'quick';
        }
        if (st.armed) {
          if (st.armed.quick) return player.cut();
          st.armed = { len: 4, at: Math.min(st.armed.at, nextLine(4)), quick: true };
          return 'quick';
        }
        st.armed = { len: bars, at: nextLine(bars >= 8 ? 8 : 4), quick: bars <= 4 };
        return 'wait';
      },
      // "Cut": the fast way out. On the next bar line the old song stops (its last beat echoes away) and "up next"
      // starts on beat 1 of its Groove. Works at any time, also in the middle of a blend. Returns 'cut' or null (nothing queued).
      cut() { if (!st.B) return null; st.safe = null; st.loop = null; st.wash = null; st.cut = true; return 'cut'; },
      // "Wash": the soft way out. From the next bar line the old song's chords, leads and light drums dissolve into the
      // room echo over 2 bars while kick and bass keep going; then "up next" lands on beat 1 of its Groove, like a Cut.
      // Returns 'wash' or null (nothing queued).
      wash() { if (!st.B) return null; st.safe = null; st.loop = null; st.armed = null; if (!st.wash) st.wash = { done: -1 }; return 'wash'; },
      // Loop: stay in the 8 bars that are playing now (lines of 8 from the song's start) until you let go, or ask for the
      // next song. Refused (false) when the music is already on its way somewhere: a mix, a Cut, a Wash or the safe loop.
      setLoop(on) {
        if (!on) { st.loop = null; return true; }
        if (!st.playing || st.blending || st.armed || st.cut || st.wash || st.safe) return false;
        st.loop = { from: Math.floor(Math.max(0, st.barA - 1) / 8) * 8 }; st.jump = null; return true;
      },
      // Effects on or off, all three at once (the switch on the listening page), or one at a time: 'echo', 'filter', 'wash'.
      setFx(on, which) { if (which) st.fx[which] = !!on; else st.fx = { echo: !!on, filter: !!on, wash: !!on }; },
      setBlend(v) {                                       // you dragging the blend slider by hand
        if (!st.B) return;
        if (v <= 0) { if (st.blending) cancelBlend(); return; }
        st.loop = null; if (!st.blending) beginBlend(AUTO_BARS, false);
        st.autoAdvance = false; st.glide = null; st.blend = Math.min(1, v);
      },
      // ---------- DJ deck ----------
      // Your note edits for one song (code = "style-seed", e.g. "afro-42"). null or [] clears them. Land on the next bar line.
      // Both keep their own deep copy, so changing your list afterwards cannot change what plays. An edit that
      // cannot even be copied (e.g. something that is not plain data) is left out.
      setNoteEdits(code, edits) {
        const copy = []; if (Array.isArray(edits)) for (const ed of edits) { try { const c = JSON.parse(JSON.stringify(ed)); if (c !== undefined) copy.push(c); } catch (e) { /* left out */ } }
        if (copy.length) st.edits[code] = copy; else delete st.edits[code];
      },
      getNoteEdits(code) { return st.edits[code] ? JSON.parse(JSON.stringify(st.edits[code])) : []; },
      // What the mixer really booked for the current song in the bar most recently begun (read from its step list):
      // [{ id, layer, step, vel }] with ids as Composer.barNotes gives them, the notes your edits silenced as
      // { ..., muted: true }, and extras as { id, layer: <extra id>, extra: true, step }.
      bookedNotes() {
        const b = st.booked; if (!b) return [];
        const ids = new Map(), out = [];
        if (!b.ev.muted) { const list = C.noteIds(b.song, b.bar, b.ev); b.ev.forEach((e, i) => ids.set(e, list[i])); }   // no edits: name the song's own notes
        for (const step of st.steps) for (const { e, song, x } of step) {
          if (x) out.push({ id: x.id, layer: x.id, extra: true, step: e.step });
          else if (song === b.song) out.push({ id: e.id || ids.get(e), layer: e.layer, step: e.step, vel: e.vel });
        }
        if (b.ev.muted) for (const m of b.ev.muted) out.push(Object.assign({ muted: true }, m));
        return out;
      },
      // Extra instruments. def = { id, name, kind: 'drum' | 'tuned', pattern, recipe } (see js/extras.js).
      // Returns the new id, or null when every channel is taken (state.slots; extras on their way out do not count).
      // opts.fadeBars: fade in over that many bars from the next bar line (missing or 0 = at full volume at once).
      // opts.replace: the id of an extra to swap out; it fades out over opts.outBars (default 2) while this one fades in.
      addExtra(def, opts) {
        opts = opts || {};
        if (opts.replace && st.extras.some((x) => x.id === opts.replace && !x.leaving)) player.removeExtra(opts.replace, { fadeBars: isFinite(opts.outBars) ? opts.outBars : 2 });
        if (player.slotsUsed() >= st.slots) return null;
        let id = def.id || 'extra', n = 2; while (st.extras.some((x) => x.id === id)) id = (def.id || 'extra') + '-' + n++;
        const bars = fadeOf(opts), x = { id, def, on: true, level: bars ? 0 : 1, ride: null, leaving: false };   // fading in starts from silence
        st.extras.push(x); if (band.addExtra) band.addExtra(id, def.recipe);
        if (bars) startRide(x, 1, bars, null);
        return id;
      },
      // Take an extra out. opts.fadeBars: fade it out first (it frees its channel at once). An extra that is off goes at once.
      removeExtra(id, opts) {
        const x = st.extras.find((e) => e.id === id); if (!x) return;
        const bars = fadeOf(opts);
        if (!bars || !x.on) { dropExtra(id); return; }
        x.leaving = true; startRide(x, 0, bars, 'remove');
      },
      // On or Off. opts.fadeBars: On fades in, Off fades out and then switches off (it keeps its channel either way).
      setExtraOn(id, on, opts) {
        const x = st.extras.find((e) => e.id === id); if (!x || x.leaving) return;
        const bars = fadeOf(opts);
        if (!bars) { x.on = !!on; x.ride = null; x.level = 1; if (band.setExtraRide) band.setExtraRide(id, 1); return; }
        if (on) { if (x.on && !x.ride) return; const was = x.on; x.on = true; if (!was) x.level = 0; startRide(x, 1, bars, null); }
        else { if (!x.on) return; startRide(x, 0, bars, 'off'); }
      },
      // Skip the fade: whatever it was doing happens now.
      nowExtra(id) { const x = st.extras.find((e) => e.id === id); if (x && x.ride) finishRide(x); },
      setExtraSlots(n) { st.slots = Math.max(1, Math.round(n) || 1); },
      slotsUsed() { return st.extras.filter((x) => !x.leaving).length; },
      // fade: null, or { dir: 'in' | 'out', at: which of its bars is playing (0 = starts on the next bar line), bars }.
      extras() {
        return st.extras.map((x) => ({ id: x.id, def: x.def, on: x.on, leaving: x.leaving, level: x.level,
          fade: x.ride ? { dir: x.ride.to >= x.ride.from ? 'in' : 'out', at: Math.max(0, Math.min(x.ride.bars, st.bars - x.ride.start + 1)), bars: x.ride.bars } : null }));
      },
      // Jump to the start of section i (0 = Intro ... 5 = Outro) on the next bar line. Refused (false) during a blend,
      // a waiting Next song, a Wash, a Cut or the safe loop: those already decide where the music goes.
      // When it says no, state.jumpWhy says why in plain words (null after a yes).
      jumpTo(i) {
        const why = !st.A ? 'no song is loaded' : !st.A.sections[i] ? 'there is no such section'
          : st.blending ? 'a mix is running' : st.armed ? 'a mix is waiting to start' : st.wash ? 'a Wash is running'
          : st.cut ? 'a Cut is on its way' : st.safe ? 'the safe loop is on'
          : (i === OUTRO && !(st.autoMix && st.B)) ? 'the Outro only plays with auto-mix on' : null;   // without it the song loops back to the Groove there
        st.jumpWhy = why; if (why) return false;
        st.jump = i; return true;
      },
      // For sound effects (js/fx.js): the next sixteenth not yet booked (time t; step % 16 === 0 is a bar line),
      // the bar that starts on the next bar line, the tempo and the swing (how late an off-beat sixteenth lands). Changes nothing.
      clock() { return { t: st.next, step: st.step, bar: st.barA, bpm: st.bpm, playing: st.playing, swing: st.A ? st.A.swing : 0 }; },
      drainUI(now) { const out = []; while (st.ui.length && st.ui[0].t <= now) out.push(st.ui.shift()); return out; },

      // Offline use (self-test, no speakers): book `bars` bars of music in one go, starting at time 0.
      // onBar, if given, is called before each bar with (bar number, time); onStep before each sixteenth with (step number, time).
      renderBars(bars, startTime, onBar, onStep) {
        let t = startTime || 0.05;
        for (let i = 0; i < bars * 16; i++) { st.step = i; st.next = t; if (onBar && i % 16 === 0) onBar(i / 16, t); if (onStep) onStep(i, t); scheduleStep(i, t); t += 60 / st.bpm / 4; }
        st.step = bars * 16; st.next = t; return t;
      },
    };
    return player;
  }

  global.Mixer = { createPlayer, AUTO_BARS, WASH_BARS, LOUDNESS, fadeOut, fadeIn, filterOut, filterIn };
})(typeof window !== 'undefined' ? window : globalThis);
