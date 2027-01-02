// taste.js — what you like, learned from blind A/B answers. No screen and no sound in here: only lists and arithmetic.
// The Taste test (taste.html, js/taste-room.js) asks the questions; js/dj-brain.js uses the answers for the Auto DJ.
//
// How it learns: a round is one song in two versions that differ in ONE thing, or two songs of different styles. You pick
// without being told what differs. Every thing has one number, its pull: above 0 you lean to its "more" side, below 0 to
// its "less" side. The chance that you pick A is a curve over the pulls that A has and B lacks (logistic regression).
//
// How it is graded (the evals), so "it knows my taste" is a measurement and not a claim:
//   1. the guess is worked out and saved BEFORE you answer, so it can never be fitted to the answer afterwards;
//   2. every fifth round is an old one again, sides swapped, unannounced: how often you agree with yourself. No guesser can
//      be expected to do better than that. Repeats do not count as guesses (it has seen the answer) and teach nothing;
//   3. it only says "better than a coin" when a coin would do as well less than 1 time in 50.
// test/taste-check.js runs all of this against pretend listeners whose taste is known; test/taste-eval.js grades your own.
//
// What you said before the first round (SAID) is only a starting lean. A few answers outvote it.
//
// Saved in this browser under 'taste.v1': { on: true, rounds: [{ A, B, pA, pick, of, note, t }] }
//   A, B   { style: 'club', seed: 12, set: { kick: 1, hush: 0 } }     1 = the "more" side, 0 = the "less" side, missing = as made
//   drumBefore   your drum from before you pressed "Use this kick everywhere" (only then), so the test keeps comparing the same two
//   pA     the chance it gave A, before the answer    pick  'A' | 'B' | 'same'    of  the round this one repeats
(function (global) {
  'use strict';
  const C = global.Composer, T = global.SongTweaks;
  const KEY = 'taste.v1', KEEP = 600, REPEAT_EVERY = 5, NOTE_MAX = 300;
  const LOW = ['kick', 'bass'], AIRY = T.LAYERS.filter((l) => !LOW.includes(l));
  const each = (layers, v) => { const o = {}; for (const l of layers) o[l] = v; return o; };

  // The things it can ask about. less / more: how each side is made. A side is a change to the song (js/song-tweaks.js), or
  // one of the marks below: hush, breathe, faster (beats a minute), kick (js/drum-knobs.js: the page builds that drum).
  const THINGS = [
    { id: 'kick', name: 'Kick', less: ['your drum as it is', {}], more: ['a heavier kick', { kick: true }] },
    { id: 'hush', name: 'Silence before the Drop', less: ['no silence', {}], more: ['two beats of silence', { hush: true }] },
    { id: 'breathe', name: 'The lead', less: ['a lead that keeps playing', {}], more: ['a lead that comes in and out', { breathe: true }] },
    { id: 'perc', name: 'Percussion', less: ['light percussion', { levels: each(['drums', 'clap', 'hats', 'shaker'], 0.3) }], more: ['percussion up front', { levels: each(['drums', 'clap', 'hats', 'shaker'], 1.5) }] },
    { id: 'full', name: 'How full it is', less: ['fewer instruments', { off: each(['strings', 'guitar', 'bells'], true) }], more: ['the full band', {}] },
    { id: 'space', name: 'Echo and space', less: ['dry and close', { rooms: each(AIRY, 0.2) }], more: ['a big room', { rooms: each(AIRY, 2) }] },
    { id: 'bass', name: 'Bass sound', less: ['a dark, round bass', { tones: { bass: -0.8 } }], more: ['a bright, growling bass', { tones: { bass: 0.8 } }] },
    { id: 'pace', name: 'Speed', less: ['slower', { faster: -5 }], more: ['faster', { faster: 5 }] },
  ];
  const thing = (id) => THINGS.find((d) => d.id === id);
  // In the listener's own words, 2026-12-27: "much more bass kick", "vocals come in and out", "leveraging silence", and 2013 to
  // 2016 EDM as the best years. The app has no singer, so the lead stands in for the vocal.
  const SAID = { kick: 0.6, hush: 0.6, breathe: 0.6, 'style:progressive': 0.4, 'style:club': 0.2 };
  const SPREAD = 1.2;                    // how far a pull may wander from its starting point without evidence
  const FADE = 0.8;                      // each newer answer about the same thing makes an older one count this much: taste moves

  const isBag = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const curve = (x) => 1 / (1 + Math.exp(-x));

  // ===================================== SAVED ANSWERS =====================================
  // Whatever is in storage may be old, damaged or typed by hand: keep what is understood, never throw.
  function cleanSide(s) {
    if (!isBag(s) || typeof s.style !== 'string' || !has(C.STYLES, s.style) || !Number.isInteger(s.seed) || s.seed < 1) return null;
    const set = {}; if (isBag(s.set)) for (const d of THINGS) if (has(s.set, d.id) && (s.set[d.id] === 0 || s.set[d.id] === 1)) set[d.id] = s.set[d.id];
    return { style: s.style, seed: s.seed, set };
  }
  function clean(x) {
    const out = { on: !isBag(x) || x.on !== false, rounds: [] };
    if (isBag(x) && Array.isArray(x.rounds)) for (const r of x.rounds) {
      const A = isBag(r) && cleanSide(r.A), B = isBag(r) && cleanSide(r.B); if (!A || !B || !['A', 'B', 'same'].includes(r.pick) || !Number.isFinite(r.t)) continue;
      const c = { A, B, pick: r.pick, t: r.t, pA: Number.isFinite(r.pA) && r.pA >= 0 && r.pA <= 1 ? r.pA : 0.5 };
      if (Number.isFinite(r.of)) c.of = r.of;
      if (typeof r.note === 'string' && r.note.trim()) c.note = r.note.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
      out.rounds.push(c);
    }
    out.rounds = out.rounds.slice(-KEEP);
    if (isBag(x) && has(x, 'drumBefore') && global.DrumKnobs) out.drumBefore = global.DrumKnobs.clean(x.drumBefore);
    return out;
  }
  const box = (storage) => { if (storage !== undefined) return storage; try { return global.localStorage; } catch (e) { return null; } };
  function read(storage) { let x = null; try { x = JSON.parse(box(storage).getItem(KEY)); } catch (e) { x = null; } return clean(x); }
  function write(data, storage) { try { box(storage).setItem(KEY, JSON.stringify(clean(data))); return true; } catch (e) { return false; } }

  // ===================================== LEARNING =====================================
  // What A has more of than B: { kick: 1 } or { 'style:club': 1, 'style:deep': -1 }. The same on both sides cancels out.
  function differs(r) {
    const d = {}; for (const { id } of THINGS) { const v = (has(r.A.set, id) ? r.A.set[id] : 0.5) - (has(r.B.set, id) ? r.B.set[id] : 0.5); if (v) d[id] = v; }
    if (r.A.style !== r.B.style) { d['style:' + r.A.style] = 1; d['style:' + r.B.style] = -1; }
    return d;
  }
  const chance = (pulls, r) => { const d = differs(r); let x = 0; for (const k in d) x += d[k] * (pulls[k] || 0); return curve(x); };
  const NAMES = THINGS.map((d) => d.id).concat(C.STYLE_IDS.map((id) => 'style:' + id));

  // The pulls that fit the answers best without straying far from where they began. "No difference" counts as half and half.
  // said: false = start from nothing (used to grade what you said against what you pick).
  function learn(rounds, said) {
    const start = said === false ? {} : SAID, pulls = {}, seen = {}; for (const k of NAMES) pulls[k] = start[k] || 0;
    const data = []; for (let i = rounds.length - 1; i >= 0; i--) {
      const r = rounds[i]; if (r.of !== undefined) continue;
      const d = differs(r), keys = Object.keys(d); if (!keys.length) continue;
      const age = Math.min(...keys.map((k) => seen[k] || 0)); for (const k of keys) seen[k] = (seen[k] || 0) + 1;
      data.push({ d, keys, y: r.pick === 'A' ? 1 : r.pick === 'B' ? 0 : 0.5, w: Math.pow(FADE, age) });
    }
    // One pull at a time, a Newton step each, round and round: the sum has a single lowest point, so it settles there.
    for (let turn = 0; turn < 60; turn++) {
      let moved = 0;
      for (const k in seen) {
        let g = (pulls[k] - (start[k] || 0)) / (SPREAD * SPREAD), h = 1 / (SPREAD * SPREAD);
        for (const o of data) if (o.d[k]) { let x = 0; for (const j of o.keys) x += o.d[j] * pulls[j]; const p = curve(x); g += o.w * (p - o.y) * o.d[k]; h += o.w * p * (1 - p) * o.d[k] * o.d[k]; }
        const step = Math.max(-1, Math.min(1, g / h)); pulls[k] -= step; moved = Math.max(moved, Math.abs(step));
      }
      if (moved < 1e-6) break;
    }
    return pulls;
  }

  // What it has learned about each thing, in the order asked. side: 1, 0, or null while it is still open.
  // Settled = at least 3 clear answers, three quarters of them (newer ones count more) on one side.
  function learned(rounds) {
    const pulls = learn(rounds);
    return THINGS.map((d) => {
      let more = 0, all = 0, n = 0, picked = 0, same = 0, w = 1;
      for (let i = rounds.length - 1; i >= 0; i--) {
        const r = rounds[i], v = r.of === undefined && differs(r)[d.id]; if (!v) continue;
        if (r.pick === 'same') { same++; continue; }
        const up = (r.pick === 'A') === (v > 0); n++; if (up) { picked++; more += w; } all += w; w *= FADE;
      }
      const share = all ? more / all : 0.5, side = n >= 3 && share >= 0.75 ? 1 : n >= 3 && share <= 0.25 ? 0 : null;
      return { id: d.id, name: d.name, n, same, more: picked, side, pull: pulls[d.id], words: side === null ? null : (side ? d.more : d.less)[0] };
    });
  }
  // The settled things, as the `set` of a side.
  function settled(rounds) { const set = {}; for (const l of learned(rounds)) if (l.side !== null) set[l.id] = l.side; return set; }
  // Styles: how many clear answers each has had, and its pull.
  function styles(rounds) {
    const pulls = learn(rounds), out = C.STYLE_IDS.map((id) => ({ id, name: C.STYLES[id].name, n: 0, won: 0, pull: pulls['style:' + id] }));
    for (const r of rounds) if (r.of === undefined && r.pick !== 'same' && r.A.style !== r.B.style) for (const k of ['A', 'B']) { const s = out.find((x) => x.id === r[k].style); s.n++; if (r.pick === k) s.won++; }
    return out;
  }

  // ===================================== THE NEXT ROUND =====================================
  const pick = (random, list) => list[Math.floor(random() * list.length)];
  function next(rounds, random) {
    random = random || Math.random;
    const pulls = learn(rounds), n = rounds.length, swap = random() < 0.5, order = (x, y) => (swap ? { A: y, B: x } : { A: x, B: y });
    if (n % REPEAT_EVERY === REPEAT_EVERY - 1) {        // an old round again: a clear answer, not repeated yet, and not one of the last three
      const again = new Set(rounds.map((r) => r.of)), old = rounds.slice(0, -3).filter((r) => r.of === undefined && r.pick !== 'same' && !again.has(r.t));
      if (old.length) { const r = pick(random, old), q = { A: r.B, B: r.A, of: r.t }; q.pA = chance(pulls, q); return q; }
    }
    const base = settled(rounds), fresh = () => 1 + Math.floor(random() * 99999), last = n ? differs(rounds[n - 1]) : {};
    // Ask where an answer teaches most: the least asked first, then the ones it is least sure about, never the same twice in a row.
    const count = {}; for (const r of rounds) if (r.of === undefined) for (const k in differs(r)) count[k] = (count[k] || 0) + 1;
    const worth = (k, p) => 4 * p * (1 - p) / (1 + (count[k] || 0)) + random() * 0.15, best = (list, f) => list.map((x) => [f(x), x]).sort((a, b) => b[0] - a[0])[0][1];
    let q;
    if (n % 3 === 2) {
      const a = best(C.STYLE_IDS, (id) => worth('style:' + id, 0.5)), b = best(C.STYLE_IDS.filter((id) => id !== a), (id) => worth('style:' + id, curve(pulls['style:' + a] - pulls['style:' + id])));
      q = order({ style: a, seed: fresh(), set: base }, { style: b, seed: fresh(), set: base });
    } else {
      const d = best(THINGS.filter((x) => !last[x.id]), (x) => worth(x.id, curve(pulls[x.id])));
      // The song: any style, the ones you lean to a little more often.
      const w = C.STYLE_IDS.map((id) => Math.exp(0.5 * pulls['style:' + id])); let x = random() * w.reduce((a, b) => a + b), i = 0; while (i < w.length - 1 && (x -= w[i]) > 0) i++;
      const style = C.STYLE_IDS[i]; let seed = fresh(); for (let k = 0; k < 40 && !audible(style, seed, d.id, base); k++) seed = fresh();
      q = order({ style, seed, set: Object.assign({}, base, { [d.id]: 1 }) }, { style, seed, set: Object.assign({}, base, { [d.id]: 0 }) });
    }
    q.pA = chance(pulls, q); return q;
  }

  // ===================================== THE EVALS =====================================
  // The chance that a fair coin gets h or more right out of n.
  function luck(h, n) { let p = 0, c = Math.pow(0.5, n); for (let k = 0; k <= n; k++) { if (k >= h) p += c; c = c * (n - k) / (k + 1); } return Math.min(1, p); }
  const SURE = 0.02, ENOUGH = 10;
  function evals(rounds) {
    const clear = rounds.filter((r) => r.pick !== 'same'), guessed = clear.filter((r) => r.of === undefined && Math.abs(r.pA - 0.5) > 0.005), hits = guessed.filter((r) => (r.pA > 0.5) === (r.pick === 'A')).length;
    // The repeats: did you pick the same version as the first time? (Its sides are swapped, so the same version has the other letter.)
    let asked = 0, agreed = 0; for (const r of rounds) if (r.of !== undefined) { const o = rounds.find((x) => x.t === r.of && x.of === undefined); if (!o || o.pick === 'same') continue; asked++; if (r.pick !== 'same' && r.pick !== o.pick) agreed++; }
    const n = guessed.length, chanceOf = luck(hits, n), a = clear.filter((r) => r.pick === 'A').length;
    // What you said against what you picked, blind.
    const L = learned(rounds), said = THINGS.filter((d) => SAID[d.id]).map((d) => { const l = L.find((x) => x.id === d.id); return { id: d.id, words: d.more[0], n: l.n, agreed: l.more }; });
    return { rounds: rounds.length, guesses: n, hits, luck: chanceOf, verdict: n < ENOUGH ? 'early' : chanceOf < SURE ? 'better' : 'coin', asked, agreed, clear: clear.length, pickedA: a, lopsided: clear.length >= ENOUGH && 2 * luck(Math.max(a, clear.length - a), clear.length) < SURE, same: rounds.length - clear.length, said };
  }

  // ===================================== FROM A SIDE TO A SONG =====================================
  // hush and breathe take notes away, so they are done where the player asks for a bar's notes (as js/song-tweaks.js does for
  // beats). A song without either mark goes straight through, untouched.
  const HUSH = 8, TUNES = ['sax', 'pluck', 'bells'], isTune = (e) => TUNES.includes(e.layer) || !!(e.riff || e.solo || e.tune);     // the silence starts at step 8: beats 3 and 4 of the last bar before the Drop
  if (!C.songEvents.withTaste) {
    const made = C.songEvents;
    C.songEvents = function (song, bar) {
      let ev = made(song, bar); if (!song.hush && !song.breathe) return ev;
      const sec = C.sectionAt(song, bar), into = bar - sec.start;
      if (song.breathe && sec.name === 'Drop' && into % 4 >= 2) ev = ev.filter((e) => !isTune(e));
      if (song.hush && sec.name === 'Breakdown' && into === sec.bars - 1) ev = ev.filter((e) => e.step < HUSH).map((e) => (e.dur > HUSH - e.step ? Object.assign({}, e, { dur: HUSH - e.step }) : e));
      return ev;
    };
    C.songEvents.withTaste = true; C.songEvents.withBeats = made.withBeats;
  }
  function changeOf(set) {
    const t = { levels: {}, off: {}, tones: {}, rooms: {} }, marks = {};
    for (const d of THINGS) if (has(set, d.id)) { const m = (set[d.id] ? d.more : d.less)[1]; for (const k in m) if (t[k]) Object.assign(t[k], m[k]); else marks[k] = m[k]; }
    return { tweak: t, marks };
  }
  // A changed copy of the song. The kick is not in it: a drum belongs to the band, so whoever builds the band asks drumOf().
  function dress(song, set) {
    const { tweak, marks } = changeOf(set), copy = T.copyOf(song, tweak);
    if (marks.hush) copy.hush = true; if (marks.breathe) copy.breathe = true;
    if (marks.faster) copy.bpm = Math.max(100, Math.min(134, song.bpm + marks.faster));
    return copy;
  }
  const songOf = (side) => dress(C.makeSong(side.style, side.seed), side.set);
  // The heavier kick: your own drum (or the one as made) with more sub, length and weight.
  function heavier(v) { const D = global.DrumKnobs, now = D.clean(v || D.START.Today), up = (id, by) => Math.min(10, now[id] + by); return Object.assign({}, now, { deep: up('deep', 6), length: up('length', 2), body: up('body', 6), bounce: Math.max(0, now.bounce - 2) }); }
  // Your drum as the test should take it: the saved one, or the one from before if the saved one is this test's own heavier kick.
  // Without this, taking the heavier kick and testing on would ask for an even heavier one, for ever.
  const sameDrum = (a, b) => JSON.stringify(global.DrumKnobs.clean(a)) === JSON.stringify(global.DrumKnobs.clean(b));
  const usesHeavier = (data, saved) => !!(data.drumBefore && saved && sameDrum(saved, heavier(data.drumBefore)));
  const testDrum = (data, saved) => (usesHeavier(data, saved) ? data.drumBefore : saved || null);
  const drumOf = (set, mine) => (set.kick === 1 ? heavier(mine) : mine || null);

  // The stretch you hear: the last 4 bars before the Drop and its first 8.
  function stretch(song) { const d = song.sections.find((s) => s.name === 'Drop'); return { start: d.start - 4, bars: 12, drop: 4 }; }
  // Can the two sides of this thing be told apart in that stretch at all? Not every song uses every instrument there.
  function audible(style, seed, id, base) {
    if (id === 'kick' || id === 'pace') return true;
    const say = (v) => { const s = songOf({ style, seed, set: Object.assign({}, base, { [id]: v }) }), at = stretch(s); let notes = 0, sum = 0;
      for (let b = at.start; b < at.start + at.bars; b++) { const lv = C.sectionAt(s, b).levels; for (const e of C.songEvents(s, b)) if (lv[e.layer] > 0) { notes++; sum += lv[e.layer] * e.vel; } } return { notes, sum }; };
    if (id === 'space' || id === 'bass') return say(1).notes > 0;
    const a = say(1), b = say(0); return Math.abs(a.sum - b.sum) > 0.03 * Math.max(a.sum, b.sum) || (id === 'hush' && a.notes !== b.notes);
  }

  // ===================================== FOR THE AUTO DJ =====================================
  // The song in your taste, or the very same song when nothing is settled, taste is switched off, or you tuned this song by hand
  // in the Song Room (your own work always wins, "As made" included).
  function version(song, storage) {
    const data = read(storage); if (!data.on) return song;
    const base = song.asMade || song, set = settled(data.rounds); delete set.kick;
    if (!Object.keys(set).length || T.readAll(storage)[T.codeOf(base)]) return song;
    const out = dress(song, set); out.tasted = true; return out;       // tasted: so a screen can say why it differs from the song as made
  }
  // How much each style gains or loses when the Auto DJ chooses, -1.2 to 1.2. A style needs 3 clear answers first.
  function lean(storage) { const data = read(storage), out = {}; if (data.on) for (const s of styles(data.rounds)) if (s.n >= 3) out[s.id] = Math.max(-1.2, Math.min(1.2, s.pull)); return out; }

  // ===================================== IN WORDS =====================================
  const sideWords = (r, k) => { const d = differs(r), id = Object.keys(d).find((x) => thing(x)); return id ? ((k === 'A') === (d[id] > 0) ? thing(id).more : thing(id).less)[0] : C.STYLES[r[k].style].name; };
  const code = (s) => s.style + '-' + s.seed;
  function text(data) {
    const R = data.rounds, e = evals(R), L = ['My taste test: ' + R.length + ' rounds.', 'Its guesses, made before I answered: ' + e.hits + ' of ' + e.guesses + ' right. I agreed with myself on ' + e.agreed + ' of ' + e.asked + ' hidden repeats.', '', 'Settled or open:'];
    for (const l of learned(R)) L.push('- ' + l.name + ': ' + (l.words || 'open') + ' (picked "' + thing(l.id).more[0] + '" ' + l.more + ' of ' + l.n + (l.same ? ', no difference ' + l.same : '') + ')');
    for (const s of styles(R).filter((x) => x.n).sort((a, b) => b.pull - a.pull)) L.push('- ' + s.name + ': won ' + s.won + ' of ' + s.n);
    const notes = R.filter((r) => r.note); if (notes.length) { L.push('', 'My notes:'); for (const r of notes) L.push('- ' + code(r.A) + (code(r.A) === code(r.B) ? '' : ' against ' + code(r.B)) + ', A = ' + sideWords(r, 'A') + ', B = ' + sideWords(r, 'B') + ', I picked ' + r.pick + ': ' + r.note); }
    L.push('', 'Answers for test/taste-eval.js:', JSON.stringify(data)); return L.join('\n');
  }

  const api = { KEY, THINGS, SAID, REPEAT_EVERY, ENOUGH, clean, read, write, differs, chance, learn, learned, settled, styles, next, luck, evals, songOf, dress, drumOf, heavier, usesHeavier, testDrum, stretch, audible, version, lean, sideWords, text };
  global.Taste = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
