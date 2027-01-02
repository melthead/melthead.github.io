// ear-core.js — listens to music it did not make and works out what a piano player needs: the key, the tempo, where
// the beat is, which beat of the bar it is, the chord now, and the chord coming next. No sound, no screen, no
// microphone: it is handed samples and answers questions, so the same code runs in the page (ear.html) and in Node
// (test/ear-check.js feeds it music whose key and chords are known).
//
// How it hears, in four layers, each built on the one before:
//   1. Every 512 samples (about 11 ms) a short FFT measures how much NEW sound arrived ("spectral flux"). Drum hits
//      and note starts are spikes in that line. House music puts a kick on every beat, so the line pulses at the tempo.
//   2. Tempo: the pulse line is compared with itself shifted by every possible beat length (autocorrelation); the shift
//      that lines up best is the beat. A gentle preference for 100-130 BPM stops it answering half or double speed.
//      Phase: slide a comb of that spacing along the pulse line; where the teeth catch the most spikes is the beat.
//      A beat clock (a phase-locked loop) then ticks beat by beat and is nudged towards that grid, so it never jumps.
//   3. Notes: a long FFT (8192 samples, fine enough to separate low notes) folds every frequency onto the 12 note
//      names, octave ignored ("chroma"). The bass gets its own chroma, because the bass note usually names the chord:
//      one note per frame, found from its overtones, so it is still heard when a phone mic has lost its lowest notes.
//   4. Music: the key is the major or minor scale whose typical note weights (Krumhansl's listening experiments) best
//      match the chroma of the last half minute. Each beat's chroma is matched against the 24 major and minor
//      chords; each bar gets one chord. House repeats a 1, 2, 4 or 8 bar chord loop, so once a loop has gone round
//      twice the next bar's chord is a prediction, not a guess.
// What it cannot know: anything the speaker and microphone throw away (a phone mic hears little under 100 Hz), and a
// song that changes key or loop gets a few bars to catch up.
//
// The player's own piano reaches the microphone too, and held chords would be taken for the song's (2026-12-25: a home
// chord held at the song's loudness cut chord accuracy from 73% to 59%). So the page says when its notes are ringing:
// while paused, sound still drives the tempo, the beat and the section, but adds nothing to the key or the chords. The
// long window looks 8192 samples back, so a frame whose window overlaps paused time is dropped too. Paused beats do not
// vote on which beat is the 1 or on the half-beat. A bar with under a quarter of its frames clean is not judged: it gets
// the known loop's chord (marked guessed), or with no loop no name at all, and predict() steps over the hole.
//
//   const ear = EarCore.createEar({ sampleRate })
//   ear.push(float32Samples)      mono samples, any block size
//   ear.setPaused(on)             true while the player's own notes ring (from the next sample pushed)
//   ear.state()                   { seconds, bpm, beatPeriod, lastBeat, beatCount, beatInBar (0-3), key, chord, next, loop, level,
//                                   section ('Intro'|'Groove'|'Breakdown'|'Drop'), dropBar, riser (0..1), downbeat, period (loop
//                                   length in bars, 0 = none yet), lastBarBeat, cleanBars (bars in a row, up to now, that
//                                   were cleanly heard), deafBars (bars in a row that were not) }. A bar's chord is settled just after the bar
//                                   ends, so `next` is the chord of the bar playing NOW when the loop is known (see js/party.js).
//   ear.beats                     every beat heard: { t, i, chord, inBar }
//   ear.bars                      every bar settled: { t, i (its first beat), chord, pcs, bass (the bass note 0-11, or -1), kick, loud };
//                                 a bar not cleanly heard also has deaf: true, and guessed: true if its chord is the loop's
//   EarCore.keyOf(chroma), EarCore.chordOf(chroma, bass, key), EarCore.predict(barChords), EarCore.NAMES, EarCore.scale(key)
(function (global) {
  'use strict';
  const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const mod = (n, m) => ((n % m) + m) % m;
  // Krumhansl-Kessler key profiles: how strongly listeners felt each note belongs to a major / minor key (tonic first).
  const MAJOR_P = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR_P = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  // Dorian: minor with a raised 6th (the app writes 40-60% of its songs in it, and Afro house leans on it). Krumhansl
  // measured only major and minor, so this is the minor profile with its two 6ths swapped. Without it a dorian song
  // reads as the major key a fourth up (2026-12-20: Bb dorian heard as Eb major; one note off, on every lit key).
  const DORIAN_P = MINOR_P.slice(); DORIAN_P[8] = MINOR_P[9]; DORIAN_P[9] = MINOR_P[8];
  const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10] };
  const scale = (key) => SCALES[key.mode].map((n) => mod(key.pc + n, 12));
  const triad = (root, minor) => [root, mod(root + (minor ? 3 : 4), 12), mod(root + 7, 12)];
  const chordName = (c) => NAMES[c.root] + (c.minor ? 'm' : '');

  // ---------- FFT (radix 2, in place) ----------
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }
  const hann = (n) => { const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); return w; };

  // ---------- music from chroma ----------
  function corr(a, b) {
    let ma = 0, mb = 0; for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; } ma /= 12; mb /= 12;
    let s = 0, sa = 0, sb = 0; for (let i = 0; i < 12; i++) { const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; }
    return sa && sb ? s / Math.sqrt(sa * sb) : 0;
  }
  // keyOf(chroma) -> { pc, mode: 'major'|'minor'|'dorian', name, confidence 0..1, relative } or null when silent.
  // A minor key and its relative major share all seven notes, so for lighting keys the two answers are the same;
  // the tie is broken by the profiles (minor music leans on its own home note) and the name says both.
  function keyOf(ch) {
    if (!ch || ch.reduce((a, b) => a + b, 0) <= 0) return null;
    const ranked = [];
    for (let pc = 0; pc < 12; pc++) for (const [mode, prof] of [['major', MAJOR_P], ['minor', MINOR_P], ['dorian', DORIAN_P]]) {
      const rot = new Array(12); for (let i = 0; i < 12; i++) rot[i] = prof[mod(i - pc, 12)];
      ranked.push({ pc, mode, r: corr(ch, rot) });
    }
    ranked.sort((a, b) => b.r - a.r);
    const best = ranked[0], other = ranked.find((k) => scale(k).join() !== scale(best).join()) || ranked[1];
    let mode = best.mode;
    // Minor with a raised 6th (F# in A minor) is dorian: the scale the app's own songs often use.
    if (mode === 'minor' && ch[mod(best.pc + 9, 12)] > 1.15 * ch[mod(best.pc + 8, 12)]) mode = 'dorian';
    const key = { pc: best.pc, mode, r: best.r, confidence: Math.max(0, Math.min(1, (best.r - other.r) * 4)) };
    const rel = mode === 'major' ? { pc: mod(best.pc + 9, 12), mode: 'minor' } : mode === 'minor' ? { pc: mod(best.pc + 3, 12), mode: 'major' } : { pc: mod(best.pc + 10, 12), mode: 'major' };
    key.name = NAMES[key.pc] + ' ' + mode;
    key.relative = rel ? NAMES[rel.pc] + ' ' + rel.mode : null;
    key.scale = scale(key);
    return key;
  }
  // chordOf(chroma, bassChroma, key) -> { root, minor, name, pcs, score }. Of the 24 major and minor chords, the one whose
  // three notes hold the most of the sound, nudged towards chords of the key and towards a root the bass is playing.
  // Scored as the cosine between the sound and the chord's three notes. (2026-12-20: an earlier "share of the sound
  // inside the chord" score called A minor C major, because a played A also sounds the overtones E and B, and C
  // sounds G. Templates with overtones built in were tried and made no difference once the score was a cosine.)
  const TEMPLATES = [false, true].map((minor) => { const t = new Array(12).fill(0); for (const p of triad(0, minor)) t[p] = 1; return t; });
  const TPL_NORM = TEMPLATES.map((t) => t.reduce((a, v) => a + v * v, 0));
  function chordOf(ch, bass, key) {
    let tot = 0; for (let i = 0; i < 12; i++) tot += ch[i];
    if (tot <= 0) return null;
    let bmax = 0; if (bass) for (let i = 0; i < 12; i++) bmax = Math.max(bmax, bass[i]);
    const sc = key ? key.scale : null;
    let best = null;
    for (let root = 0; root < 12; root++) for (const minor of [false, true]) {
      const pcs = triad(root, minor), tpl = TEMPLATES[minor ? 1 : 0];
      let dot = 0, nn = 0; for (let i = 0; i < 12; i++) { const w = tpl[mod(i - root, 12)]; dot += w * ch[i]; nn += ch[i] * ch[i]; }
      let score = dot / Math.sqrt(nn * TPL_NORM[minor ? 1 : 0]);        // cosine against the chord's three notes
      // Trust the key: vibrato, sliding bass and bright guitars smear a little of every neighbouring note in, enough to
      // tip a minor chord to major (2026-12-20, the app's own songs: Cm7 heard as C). The key, judged over 30 s, is far
      // surer than one bar, so a chord from outside it must clearly beat every chord inside it.
      if (sc && pcs.every((p) => sc.indexOf(p) >= 0)) score += 0.3;
      if (bmax > 0) score += 0.18 * bass[root] / bmax;
      if (!best || score > best.score) best = { root, minor, pcs, score };
    }
    best.name = chordName(best);
    return best;
  }
  // predict(barChords) -> { period, next, loop, sure } from the chord names of the bars heard so far. The loop is the
  // LONGEST length (8, 4, 2 or 1 bars) whose last two rounds mostly agree; the next bar is that loop's next chord.
  // Longest first, because a long loop holds short repeats that are not loops: Bbm Bbm Ab Ab Eb Eb Bbm Bbm has Bbm
  // four bars running across its join, and shortest-first called that a 2-bar loop and promised a fifth Bbm
  // (2026-12-20). A true short loop also repeats at 8 bars and gives the same next chord; `period` and `loop` are
  // then cut back to the shortest length that spells the same thing, so a 2-bar loop still reads as 2 bars.
  // An `undefined` entry is a bar nobody heard (the player's notes covered it and no loop was known): see predictHoles.
  function predict(bars) {
    const n = bars.length;
    if (bars.indexOf(undefined) >= 0) return predictHoles(bars);
    for (const p of [8, 4, 2, 1]) {
      if (n < 2 * p) continue;
      let same = 0; for (let i = n - p; i < n; i++) if (bars[i] === bars[i - p]) same++;
      if (same / p >= 0.75 && (p > 1 || same === 1)) {
        // a 1-bar "loop" only if the last 3 bars agree (one chord held)
        if (p === 1 && !(n >= 3 && bars[n - 1] === bars[n - 2] && bars[n - 2] === bars[n - 3])) continue;
        const loop = bars.slice(n - p); let q = p;
        for (const d of [1, 2, 4]) if (d < p && loop.every((c, i) => c === loop[i % d])) { q = d; break; }
        return { period: q, next: bars[n - p], loop: bars.slice(n - q), sure: same / p };
      }
    }
    return { period: 0, next: null, loop: [], sure: 0 };
  }

  // The same rule with holes in what was heard. Each bar keeps its place, and "the last two rounds" of a loop means the
  // two latest HEARD bars at each place in it; three quarters of the places must have been heard twice.
  function predictHoles(bars) {
    const n = bars.length;
    for (const p of [8, 4, 2, 1]) {
      if (n < 2 * p) continue;
      // the latest heard bars at each place of the loop, place 0 being the bar that comes next
      const places = [];
      for (let j = 0; j < p; j++) { const got = []; for (let i = n - p + j; i >= 0 && got.length < 2; i -= p) if (bars[i] !== undefined) got.push(bars[i]); places.push(got); }
      let same = 0, both = 0;
      for (const g of places) if (g.length === 2) { both++; if (g[0] === g[1]) same++; }
      if (p === 1) { const last = bars.filter((c) => c !== undefined).slice(-3); if (!(last.length === 3 && last[0] === last[1] && last[1] === last[2])) continue; }
      else if (both < 0.75 * p || same / both < 0.75) continue;
      if (places.some((g) => !g.length)) continue;
      const loop = places.map((g) => g[0]); let q = p;
      for (const d of [1, 2, 4]) if (d < p && loop.every((c, i) => c === loop[i % d])) { q = d; break; }
      return { period: q, next: loop[0], loop: loop.slice(p - q), sure: p === 1 ? 1 : same / both };
    }
    return { period: 0, next: null, loop: [], sure: 0 };
  }

  // ---------- the listener ----------
  function createEar(opts) {
    const SR = opts.sampleRate, HOP = 512, NF = 2048, NC = 8192;
    const FPS = SR / HOP, WIN = Math.round(8 * FPS);                 // tempo is judged on the last 8 seconds
    const ring = new Float32Array(NC); let ringPos = 0, filled = 0, pending = 0, frames = 0;
    const wF = hann(NF), wC = hann(NC), fRe = new Float32Array(NF), fIm = new Float32Array(NF), cRe = new Float32Array(NC), cIm = new Float32Array(NC);
    let prevLog = new Float32Array(NF / 2); const prevMag = new Float32Array(NF / 2);
    const env = [], envLow = [], envKick = [];                                       // onset strength per frame: everything, and the kick band
    const fluxTop = Math.min(NF / 2, Math.round(8000 / SR * NF)), lowTop = Math.max(2, Math.round(250 / SR * NF)), kickTop = Math.max(2, Math.round(150 / SR * NF));
    const clapLo = Math.round(1500 / SR * NF), clapHi = Math.round(4000 / SR * NF);
    // chroma range: 55 Hz (the bass) to 2400 Hz (above that it is mostly overtones and cymbals)
    const LO = Math.max(2, Math.floor(55 * NC / SR)), HI = Math.min(NC / 2 - 2, Math.ceil(2400 * NC / SR)), mag = new Float64Array(NC / 2);
    const peaks = [], BASS_K = [1, 2, 3, 4, 5, 6, 8], LOG440 = Math.log2(440), LOG450 = Math.log2(450);
    const keyChroma = new Float64Array(12), chromaFrames = [];        // chromaFrames: { tc (the window's centre time), ch, bs }
    const ONSET_DELAY = NF / 2 / SR;                                   // a hit shows in the flux when it reaches the middle of the window
    const KEY_TAU = 30;                                                // seconds: how long the key remembers
    let level = 0;
    // beat clock
    let period = 0, lastBeat = -1, beatCount = 0, gridAt = -1, lastTempoAt = 0;
    let halfShift = false, oddVote = 0, votes = 0, flipBeat = -1;   // flipBeat: beats before it were timed on the old grid
    const periods = [];
    const beats = [], bars = [];
    let downbeat = 0, key = null, chordNow = null;
    let kickAcc = 0, loudAcc = 0, accN = 0;                            // since the last beat: kick-band hits, loudness
    const sec = { name: 'Intro', breakBars: 0, dropBar: null, riser: 0 };
    // the player's own notes: nothing about key or chords is learned from a window that holds any paused sample
    let paused = false, pausedFrom = 0, pausedEnd = 0;                  // sample counts
    let cleanBars = 0, deafBars = 0;
    const NOTHING = new Float64Array(12);                              // what a dropped frame contributes
    const heardSamples = () => frames * HOP + pending;
    function setPaused(on) {
      if (!!on === paused) return;
      paused = !!on;
      if (paused) pausedFrom = heardSamples();
      else if (heardSamples() > pausedFrom) pausedEnd = heardSamples();
    }

    function push(x) {
      for (let i = 0; i < x.length; i++) {
        ring[ringPos] = x[i]; ringPos = (ringPos + 1) % NC; if (filled < NC) filled++;
        if (++pending === HOP) { pending = 0; frame(); }
      }
    }
    const tNow = () => frames * HOP / SR;

    function frame() {
      frames++;
      const t = tNow();
      // short FFT: onset strength
      let e = 0;
      for (let i = 0; i < NF; i++) { const v = ring[(ringPos - NF + i + NC) % NC]; fRe[i] = v * wF[i]; fIm[i] = 0; e += v * v; }
      level = Math.max(level * 0.97, Math.sqrt(e / NF));
      fft(fRe, fIm);
      let flux = 0, low = 0, kickHit = 0, clap = 0, high = 0;
      for (let b = 1; b < fluxTop; b++) {
        const mag = Math.hypot(fRe[b], fIm[b]), lg = Math.log(1 + 1000 * mag);
        const d = lg - prevLog[b]; if (d > 0) { flux += d; if (b < lowTop) low += d; else if (b >= clapLo && b < clapHi) clap += d; else if (b >= clapHi) high += d; } prevLog[b] = lg;
        // the kick's presence: plain (not log) rise under 150 Hz, so a quiet room's flicker counts for nothing
        if (b < kickTop) { const dm = mag - prevMag[b]; if (dm > 0) kickHit += dm; prevMag[b] = mag; }
      }
      env.push(flux); if (env.length > WIN) env.shift();
      envLow.push(low); if (envLow.length > WIN) envLow.shift();
      envKick.push(kickHit); if (envKick.length > WIN) envKick.shift();
      kickEnv.push(kickHit); if (kickEnv.length > 2 * FPS) kickEnv.shift();
      if (opts.onFrame) opts.onFrame(t - ONSET_DELAY, flux, low, kickHit, clap, high);   // for the checks: the onset lines, stamped like the beats
      kickAcc += kickHit; loudAcc += e / NF; accN++;
      // long FFT every 4th frame: chroma
      if (frames % 4 === 0 && filled === NC && (paused || pausedEnd > frames * HOP - NC)) {
        // a dirty window: keep its place in time (the beats still close), learn nothing, and do not age the key
        chromaFrames.push({ tc: tNow() - NC / 2 / SR, ch: NOTHING, bs: NOTHING, dirty: true }); if (chromaFrames.length > 400) chromaFrames.shift();
        settle();
      } else if (frames % 4 === 0 && filled === NC) {
        for (let i = 0; i < NC; i++) { cRe[i] = ring[(ringPos + i) % NC] * wC[i]; cIm[i] = 0; }
        fft(cRe, cIm);
        // Peaks only: a note is one peak in the spectrum, but the window spreads it over several bins, and below about
        // 350 Hz that spread is wider than a semitone (each note leaks into its neighbours). So take each local peak,
        // find its true frequency between bins (parabola through the three log magnitudes), and count it once.
        const ch = new Float64Array(12), bs = new Float64Array(12);
        let top = 0; for (let b = LO; b < HI; b++) { const m = cRe[b] * cRe[b] + cIm[b] * cIm[b]; mag[b] = m; if (m > top) top = m; }
        mag[LO - 1] = cRe[LO - 1] * cRe[LO - 1] + cIm[LO - 1] * cIm[LO - 1]; mag[HI] = cRe[HI] * cRe[HI] + cIm[HI] * cIm[HI];
        const floor = top * 1e-4;                                      // 40 dB under the loudest peak
        for (let b = LO; b < HI; b++) {
          const y = mag[b]; if (y < floor || y <= mag[b - 1] || y < mag[b + 1]) continue;
          const a1 = Math.log(mag[b - 1] + 1e-20), a2 = Math.log(y), a3 = Math.log(mag[b + 1] + 1e-20);
          const den = a1 - 2 * a2 + a3, off = den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a1 - a3) / den)) : 0;
          const f = (b + off) * SR / NC, m = 69 + 12 * Math.log2(f / 440), d = Math.abs(m - Math.round(m));
          if (d > 0.35) continue;                                        // between notes: noise, a drum, a slide
          const w = Math.pow(y, 0.25) * (1 - d / 0.35);                    // y is power: ^0.25 = sqrt of magnitude
          peaks.push({ f, l: Math.log2(f), w, w0: w, pc: mod(Math.round(m), 12) });   // w0: the weight before overtones are discounted (the bass search wants them)
        }
        // A note's 5th harmonic is a major third (two octaves up) above it, so a minor chord on a bright sound (a saw
        // bass, strings, a phone mic that lost the fundamentals) also "sounds" its major third, and Gm7 read as G.
        // That harmonic is a pure third: exactly 5/4 above the note's 4th harmonic (386 cents), where a played third on
        // equal-tempered instruments sits at 400 cents. Peaks pinned to 5/4, 5/2 or 5/1 of a strong lower peak, within
        // 6 cents, are taken as overtones and count 0.3. Played thirds, 14 cents away, are left alone.
        for (let i = 0; i < peaks.length; i++) {
          const q = peaks[i];
          for (let j = 0; j < i; j++) {
            const r = peaks[j]; if (r.w < 0.8 * q.w) continue;
            const ratio = q.f / r.f;
            if ([1.25, 2.5, 5].some((h) => Math.abs(1200 * Math.log2(ratio / h)) < 6)) { q.w *= 0.3; break; }
          }
        }
        for (const q of peaks) if (q.f >= 100) ch[q.pc] += q.w;         // chords: everything over the kick (low chord notes included)
        // The bass note, by its overtones (2026-12-20). A phone mic hears almost nothing under 300 Hz, so of a bass C
        // (65 Hz) what arrives is 196, 262, 327, 392 Hz: its 3rd to 6th overtones, and the lowest and loudest of those is
        // a G. Counting low peaks by their own names called the bass a fifth too high (C heard as G, Cm7 named Gm). An
        // ear does not do that: evenly spaced peaks are heard as one note at their spacing, even with the bottom gone
        // (the "missing fundamental"). So: the bass plays one note at a time, somewhere from C1 to B2. For each of those
        // 24 notes add up the peaks sitting on its overtones (1 to 6 and 8, under 450 Hz, each counting 1/sqrt(n)), and
        // the note that gathers the most is the bass for this frame. With the bottom there (not a phone) the note itself
        // and its octave count most, so the answer is the same. Over 450 Hz the chords' own notes would be taken for
        // overtones; candidates over B2 would let two chord notes a fifth apart pass for a bass.
        let bassS = 0, bassPc = -1;
        for (let n = 24; n < 48; n++) {
          const l0 = (n - 69) / 12 + LOG440; let s = 0;
          for (const k of BASS_K) {
            const target = l0 + Math.log2(k); if (target >= LOG450) break;
            const tol = k === 5 ? 10 / 1200 : 20 / 1200;                 // the 5th overtone is a pure third: 14 cents under a played one
            let m = 0; for (const q of peaks) { if (q.l >= LOG450) break; if (Math.abs(q.l - target) < tol && q.w0 > m) m = q.w0; }
            s += m / Math.sqrt(k);
          }
          if (s > bassS) { bassS = s; bassPc = n % 12; }
        }
        if (bassPc >= 0) bs[bassPc] += bassS;
        peaks.length = 0;
        const decay = Math.exp(-(4 * HOP / SR) / KEY_TAU);
        for (let i = 0; i < 12; i++) keyChroma[i] = keyChroma[i] * decay + ch[i] + 0.5 * bs[i];
        chromaFrames.push({ tc: tNow() - NC / 2 / SR, ch, bs }); if (chromaFrames.length > 400) chromaFrames.shift();   // about 18 s
        settle();
      }
      // tempo and phase, four times a second once there are 4 seconds to judge
      if (env.length > 4 * FPS && t - lastTempoAt > 0.25) { lastTempoAt = t; tempo(); }
      // the beat clock
      if (period > 0) {
        if (lastBeat < 0) lastBeat = gridAt + Math.floor((t - gridAt) / period) * period;
        let next = lastBeat + period;
        const g = gridAt + Math.round((next - gridAt) / period) * period;
        next += 0.35 * (g - next);                                     // pull towards the measured grid, never jump
        if (t >= next) { lastBeat = next; beat(next); }
      }
    }

    // Is the kick there right now? Its hits over the last 2 s against the strongest 2 s heard lately (slowly forgotten).
    const kickEnv = []; let kickRef = 0;
    function kickPresent() {
      const now = kickEnv.reduce((a, b) => a + b, 0);
      kickRef = Math.max(now, kickRef * Math.exp(-0.25 / 60));        // tempo() runs every 0.25 s; the reference halves in ~40 s
      return kickRef > 0 && now > kickRef / 4;
    }
    function tempo() {
      // No kick (a breakdown): the hats and bass that remain sit on the off-beats and would drag the clock half a beat
      // late. Freewheel instead: the clock keeps the tempo and phase it had, and re-checks when the kick is back.
      if (period && !kickPresent()) return;
      const n = env.length, mean = env.reduce((a, b) => a + b, 0) / n;
      const x = env.map((v) => Math.max(0, v - mean));
      const ac = (lag) => {                                            // autocorrelation at a fractional lag
        const l0 = Math.floor(lag), fr = lag - l0; let s = 0;
        for (let i = l0 + 1; i < n; i++) s += x[i] * (x[i - l0] * (1 - fr) + x[i - l0 - 1] * fr);
        return s / (n - l0);
      };
      const minL = 60 / 170 * FPS, maxL = 60 / 75 * FPS;
      let best = 0, bestS = -1;
      for (let L = minL; L <= maxL; L += 0.25) {
        const bpm = 60 * FPS / L, prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 118) / 0.35, 2));
        const s = (ac(L) + 0.5 * ac(2 * L) + 0.25 * ac(4 * L)) * (0.4 + prior);
        if (s > bestS) { bestS = s; best = L; }
      }
      if (!best || bestS <= 0) return;
      // refine on the 4-beat lag, which is four times as precise
      let fine = best, fineS = -1;
      for (let L = best - 0.5; L <= best + 0.5; L += 0.02) { const s = ac(4 * L) + ac(2 * L) + ac(L); if (s > fineS) { fineS = s; fine = L; } }
      periods.push(fine / FPS); if (periods.length > 9) periods.shift();
      const sorted = periods.slice().sort((a, b) => a - b), p = sorted[sorted.length >> 1];
      if (period && Math.abs(p - period) / period < 0.04) period += 0.3 * (p - period); else period = p;
      // phase: the comb offset that catches the most onset strength over the last 8 s. House puts hats and bass on
      // the off-beats and the kick on the beat, so the kick band leads: without it the clock locks half a beat late.
      // The lead is the kick band measured plainly (not on a log scale): a log scale lifts the off-beat bass to the
      // kick's size, and in deep house (bass on the off-beats, swung) that dragged the clock 0.4 beat early.
      const lm = envKick.reduce((a, b) => a + b, 0) / n, xl = envKick.map((v) => Math.max(0, v - lm));
      const ls = xl.reduce((a, b) => a + b, 0), fs = x.reduce((a, b) => a + b, 0) || 1;
      const ph2 = x.map((v, i) => (ls > 0 ? xl[i] / ls : 0) + 0.25 * v / fs);
      const P = period * FPS; let bestPh = 0, bestPS = -1;
      for (let ph = 0; ph < P; ph += 0.25) {
        let s = 0;
        for (let k = n - 1 - ph; k >= 0; k -= P) { const i = Math.floor(k), fr = k - i; s += ph2[i] * (1 - fr) + (i + 1 < n ? ph2[i + 1] * fr : 0); }
        if (s > bestPS) { bestPS = s; bestPh = ph; }
      }
      // env[n-1] belongs to the current frame (time tNow()); a beat sits bestPh frames before it
      gridAt = tNow() - ONSET_DELAY - bestPh / FPS + (halfShift ? period / 2 : 0);
      halfBeatVote();
      if (lastBeat >= 0 && Math.abs(period - p) / p > 0.04) lastBeat = -1;   // tempo jumped: restart the clock on the new grid
    }

    // Beat or off-beat? Some grooves put most kicks between the beats (amapiano's 3-3-2: kicks on sixteenths 0, 6 and
    // 10), and then the kick comb above locks half a beat out. Chords change on bar lines, which are always on a beat,
    // so: measure how much the harmony changes at each half-beat of the bar, on this grid. If the biggest changes keep
    // landing half a beat off the grid, the grid is shifted half a beat (and shifted back if that evidence reverses).
    let skipped = false;                                               // some window was left out of this vote as paused
    function harmonyChange(t, w) {
      const a = new Array(12).fill(0), b = new Array(12).fill(0); let na = 0, nb = 0;
      for (const f of chromaFrames) {
        if (f.dirty && f.tc >= t - w && f.tc < t + w) { skipped = true; return null; }   // a paused stretch has no say
        if (f.tc >= t - w && f.tc < t) { na++; for (let i = 0; i < 12; i++) a[i] += f.ch[i]; }
        else if (f.tc >= t && f.tc < t + w) { nb++; for (let i = 0; i < 12; i++) b[i] += f.ch[i]; }
      }
      return na > 2 && nb > 2 ? 1 - cos(a, b) : null;
    }
    function halfBeatVote() {
      if (chromaFrames.length < 120 || !period) return;
      const P = period, W = 2 * P, first = chromaFrames[0].tc + W, last = chromaFrames[chromaFrames.length - 1].tc - W;
      const score = new Array(8).fill(0), count = new Array(8).fill(0);
      skipped = false;
      // half-beat slots j = 0..7 of a 4-beat cycle, counted back from the grid's latest beat
      for (let j = 0; j < 8; j++) for (let tau = gridAt - j * P / 2; tau >= first; tau -= 4 * P) {
        if (tau > last) continue;
        const h = harmonyChange(tau, W); if (h === null) continue;   // two beats each side: a stab between beats is not a change
        score[j] += h; count[j]++;
      }
      let even = 0, odd = 0, re = 0, im = 0, sum = 0;
      for (let j = 0; j < 8; j++) {
        if (!count[j] || (skipped && count[j] < 3)) return; const m = score[j] / count[j];
        if (j % 2) odd = Math.max(odd, m); else even = Math.max(even, m);
        sum += m; re += m * Math.cos(Math.PI * j / 4); im += m * Math.sin(Math.PI * j / 4);
      }
      if (even + odd < 0.02) return;                                   // one chord held: no evidence either way
      // Two ways to say "the changes land half a beat off this grid". Either is a vote for it.
      //   1. The tallest odd slot stands 25% over the tallest even one. Sure, but only in a clean sound: the window
      //      above makes each change a wide hill (two beats each side), and a room's echoes flatten the hill until its
      //      top slots are within a few percent (2026-12-20: with reverb and a crowd this fired on 4% of looks at a
      //      grid that WAS half a beat out, and amapiano's lights ran on the off-beat all song).
      //   2. The hill's centre, from all eight slots: the phase of the curve's once-round wave (its first Fourier
      //      term). On grids known to be right the centre sits about 0.15 of a slot early, so "odd" is 0.85, give or
      //      take 0.4. The centre alone is jumpy while little has been heard (an intro), so the tallest odd slot must
      //      also be over the tallest even one, by any margin. Together: 57% of looks at a room grid that was out, and
      //      under 1% of looks at a right grid as played or through a phone (3% in the room; rule 1 scores the same).
      const peak = mod(Math.atan2(im, re) * 4 / Math.PI, 2);            // 0 = on a beat of this grid, 1 = half a beat off
      const hill = sum >= 0.04 && Math.hypot(re, im) >= 0.1 * sum && Math.abs(peak - 0.85) < 0.4 && odd > even;
      oddVote = 0.9 * oddVote + 0.1 * (odd > 1.25 * even || hill ? 1 : 0); votes++;
      if (votes >= 16 && oddVote > 0.75) { halfShift = !halfShift; oddVote = 0; votes = 0; gridAt += P / 2; lastBeat = -1; flipBeat = beatCount; }
    }
    // A beat is ticked by the clock at once (for the lights), but its chord is only known once the sound up to the
    // next beat has been heard: the long window is 8192 samples, so that is about a tenth of a second later.
    const open = [];
    function beat(t) {
      const b = { t, i: beatCount++, chroma: null, bass: null, chord: null, inBar: mod(beatCount - 1 - downbeat, 4), kick: kickAcc, loud: accN ? loudAcc / accN : 0 };
      kickAcc = 0; loudAcc = 0; accN = 0;
      open.push(b);
      if (open.length > 8) open.shift();
    }
    function settle() {
      while (open.length >= 2 && chromaFrames.length && chromaFrames[chromaFrames.length - 1].tc >= open[1].t) {
        const b = open.shift(), end = open[0].t, ch = new Array(12).fill(0), bs = new Array(12).fill(0);
        let clean = 0, dirty = 0;
        for (const f of chromaFrames) if (f.tc >= b.t && f.tc < end) { if (f.dirty) dirty++; else clean++; for (let i = 0; i < 12; i++) { ch[i] += f.ch[i]; bs[i] += f.bs[i]; } }
        b.chroma = ch; b.bass = bs; b.clean = clean; b.dirty = dirty;
        key = keyOf(Array.from(keyChroma));
        const chord = chordOf(ch, bs, key); b.chord = chord ? chord.name : null;
        beats.push(b); if (beats.length > 256) beats.shift();
        findDownbeat();
        b.inBar = mod(b.i - downbeat, 4);
        if (b.inBar === 3) closeBar();
      }
    }
    // Which beat is "1": the one where the chord changes most often (chords move on bar lines), helped by the
    // bass, which in house plays its root on the 1.
    function findDownbeat() {
      if (beats.length < 9) return;
      const dist = (a, b) => 1 - cos(a, b), score = [0, 0, 0, 0];
      let from = Math.max(1, beats.length - 48);                       // the last 12 bars: a DJ's mix can move the 1
      while (from < beats.length && beats[from - 1].i < flipBeat) from++;   // and none timed half a beat out
      if (beats.length - from < 8) return;
      // A change is only evidence between two beats that were mostly heard: a paused beat does not vote.
      const heard = (b) => b.dirty <= b.clean, pairs = [0, 0, 0, 0], votes = [0, 0, 0, 0];
      for (let k = from; k < beats.length; k++) {
        const a = beats[k - 1], b = beats[k];
        pairs[mod(b.i, 4)]++;
        if (!heard(a) || !heard(b)) continue;
        votes[mod(b.i, 4)]++;
        score[mod(b.i, 4)] += dist(a.chroma, b.chroma) + 0.5 * dist(a.bass, b.bass);
      }
      // Some of the four had their votes left out: compare them by their average, and if one of them was hardly heard
      // at all, there is no saying it is not the 1, so keep the 1 where it was.
      for (let k = 0; k < 4; k++) if (votes[k] < pairs[k]) { if (votes[k] < 2) return; score[k] = score[k] / votes[k] * pairs[k]; }
      let o = 0; for (let k = 1; k < 4; k++) if (score[k] > score[o] * 1.02) o = k;
      downbeat = o;
    }
    function cos(a, b) { let s = 0, x = 0, y = 0; for (let i = 0; i < 12; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? s / Math.sqrt(x * y) : 1; }
    // The song's section, guessed from the kick, for the light show (ShowChoreo wants Intro / Groove / Breakdown / Drop).
    // House drops the kick for a breakdown and brings it back for the drop; that return is the moment the lights hit.
    // Kick gone = this bar's kick-band hits under a third of the usual (the 75th percentile of the last 16 bars).
    function section(bar) {
      const recent = bars.slice(-17, -1).map((b) => b.kick).sort((a, b) => a - b);
      const usual = recent.length >= 4 ? recent[Math.floor(recent.length * 0.75)] : bar.kick;
      const gone = usual > 0 && bar.kick < usual / 3;
      if (gone) { sec.breakBars++; if (sec.breakBars >= 2) { sec.name = 'Breakdown'; sec.dropBar = null; } sec.riser = Math.min(1, sec.breakBars / 8); return; }
      if (sec.name === 'Breakdown') { sec.name = 'Drop'; sec.dropBar = 0; }
      else if (sec.dropBar !== null) { sec.dropBar++; if (sec.dropBar >= 16) { sec.name = 'Groove'; sec.dropBar = null; } }
      else if (bars.length > 4) sec.name = 'Groove';
      sec.breakBars = 0; sec.riser = 0;
    }
    function closeBar() {
      const four = beats.slice(-4); if (four.length < 4) return;
      const ch = new Array(12).fill(0), bs = new Array(12).fill(0);
      let clean = 0, dirty = 0;
      for (const b of four) { clean += b.clean; dirty += b.dirty; for (let i = 0; i < 12; i++) { ch[i] += b.chroma[i]; bs[i] += b.bass[i]; } }
      // Under a quarter of the bar heard: do not judge it. A known loop says what chord it is; otherwise it has no name.
      const deaf = dirty > 0 && 4 * clean < clean + dirty;
      let guess = null;
      if (deaf) {
        cleanBars = 0; deafBars++;
        bs.fill(0);                                                    // and no bass note from the few frames there were
        const next = predict(chords()).next, seen = next && bars.slice().reverse().find((b) => b.chord === next);
        if (seen) guess = { name: next, pcs: seen.pcs };
      } else { deafBars = 0; cleanBars++; }
      chordNow = deaf ? guess : chordOf(ch, bs, key);
      const kick = four.reduce((a, b) => a + b.kick, 0), loud = four.reduce((a, b) => a + b.loud, 0) / 4;
      let bass = -1; for (let i = 0; i < 12; i++) if (bs[i] > 0 && (bass < 0 || bs[i] > bs[bass])) bass = i;   // the bar's bass note (0-11), -1 if none heard
      bars.push({ t: four[0].t, i: four[0].i, chord: chordNow ? chordNow.name : null, pcs: chordNow ? chordNow.pcs : [], bass, kick, loud });
      if (deaf) { bars[bars.length - 1].deaf = true; if (guess) bars[bars.length - 1].guessed = true; }
      section(bars[bars.length - 1]);
      if (bars.length > 64) bars.shift();
    }

    // the bar chords for predict(): a bar that was neither heard nor guessed is a hole, not a chord
    const chords = () => bars.map((b) => (b.deaf && !b.guessed ? undefined : b.chord));
    function state() {
      const pr = predict(chords());
      const last = beats[beats.length - 1];
      const nextBar = pr.next ? bars.slice().reverse().find((b) => b.chord === pr.next) : null;
      return {
        seconds: tNow(), level, bpm: period ? 60 / period : 0, beatPeriod: period, lastBeat, beatCount,
        beatInBar: beatCount ? mod(beatCount - 1 - downbeat, 4) : -1, key,
        beatChord: last ? last.chord : null,
        chord: chordNow ? { name: chordNow.name, pcs: chordNow.pcs } : null,
        next: nextBar ? { name: nextBar.chord, pcs: nextBar.pcs, sure: pr.sure } : null,
        loop: pr.loop, bars: bars.map((b) => b.chord),
        section: sec.name, dropBar: sec.dropBar, riser: sec.riser, downbeat, period: pr.period,
        lastBarBeat: bars.length ? bars[bars.length - 1].i : -1,   // beat number of the first beat of the last settled bar
        cleanBars, deafBars,
      };
    }
    return { push, setPaused, state, beats, bars };
  }

  global.EarCore = { createEar, keyOf, chordOf, predict, scale, NAMES, triad, fft };
})(typeof window !== 'undefined' ? window : globalThis);
