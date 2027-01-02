// jams.js — what you played over the songs, the good parts of it, and how a good part gets into a song. No screen, no sound.
//
// The loop it is made for: you play over a song in the Mixer; every note is kept, with its place in the song; My jams (jams.html)
// picks a few short parts, you hear them in the song, and one press writes the one you like into your version of that song.
// Record is not needed: it saves sound, and a sound cannot be moved into a song. Notes can.
//
// ---- THE CONTRACT ----
//   Jams.catcher({ storage, now })   used by the Mixer: .on(source, n), .off(source, end), .flush()
//       n = { song, key, sound, midi (as heard), vel, at (sixteenths since Play), bar (of the song, from 0), late (sixteenths of sound delay) }
//   Jams.read(storage)               [{ t, code, key, bpm, notes: [{ a, b, m, v, l, s }] }], oldest first
//       a = when (sixteenths), b = bar of the song, m = piano key, v = how hard, l = how long, s = 'sax' | 'bass' | 'piano'
//   Jams.parts(jam)                  the good parts, best first: { code, key, layer, bar, bars, home, notes, why, score }
//   Jams.refine(part, { bars, gain })   the same part shorter (a climb keeps its end, anything else its start), or louder and softer
//   Jams.spots(part, storage)        where it will play: [{ part, bar, form }], form = 'full', 'turn' (another last note) or 'hint' (2 bars)
//   Jams.fit(part, spot)             the part as the song will play it: { squares: { 'bar:step': [event] }, picture: [{ x, len, key }], moved }
//   Jams.put(part, storage)          into your version of the song. { ok, id }      Jams.takeOut(id, storage)   { ok, left }
//   Jams.placed(storage)             what you put in: [{ id, code, layer, home, bar, bars }]
//
// WHAT "GOOD" MEANS HERE is a first guess from things a computer can count: notes that fit the chord, notes near the beat, room to
// breathe, a rhythm you came back to. It cannot hear feeling. That is why a part goes nowhere until you press the button.
(function (global) {
  'use strict';
  const C = global.Composer, T = global.SongTweaks;
  const KEY = 'jams.v1', PLACED = 'jams.placed.v1', MAX_NOTES = 4000, LAYER = { sax: 'sax', bass: 'bass', piano: 'keys' };
  const box = (s) => { if (s) return s; try { return global.localStorage; } catch (e) { return null; } };
  const load = (key, s) => { try { return JSON.parse(box(s).getItem(key)); } catch (e) { return null; } };
  const store = (key, v, s) => { try { box(s).setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const num = Number.isFinite, mod = (a, n) => ((a % n) + n) % n, r2 = (x) => Math.round(x * 100) / 100;
  const CODE = /^([a-z]{1,20})-(\d{1,9})$/;
  function songOf(code) { const m = CODE.exec(code); return m && Object.prototype.hasOwnProperty.call(C.STYLES, m[1]) ? C.makeSong(m[1], +m[2]) : null; }

  // ---------- keeping what you play ----------
  // Saved as short lists, not named fields: 4,000 notes are then about 100 KB.
  const goodNote = (n) => Array.isArray(n) && n.length === 6 && n.slice(0, 5).every(num) && !!LAYER[n[5]] && n[1] >= 0 && n[2] >= 0 && n[2] <= 127 && n[4] > 0;
  function readRaw(s) {
    const l = load(KEY, s); if (!Array.isArray(l)) return [];
    return l.filter((j) => j && num(j.t) && typeof j.code === 'string' && CODE.test(j.code) && Number.isInteger(j.key) && j.key >= 0 && j.key < 12 && num(j.bpm) && Array.isArray(j.notes))
      .map((j) => ({ t: j.t, code: j.code, key: j.key, bpm: j.bpm, notes: j.notes.filter(goodNote) })).filter((j) => j.notes.length);
  }
  const read = (s) => readRaw(s).map((j) => Object.assign(j, { notes: j.notes.map(([a, b, m, v, l, k]) => ({ a, b, m, v, l, s: k })) }));

  function catcher(o) {
    const clock = o && o.now ? o.now : Date.now, storage = o && o.storage, open = new Map(); let jam = null, fresh = [], failed = false;
    // A new jam starts with another song, another key, or when Play was pressed again (the count of sixteenths starts over).
    function on(source, n) {
      if (!LAYER[n.sound] || !num(n.at) || !num(n.bar)) return;
      const code = n.song.styleId + '-' + n.song.seed, a = n.at - (n.late || 0), b = mod(n.bar + Math.floor(a / 16) - Math.floor(n.at / 16), n.song.totalBars);      // you play to what you hear, and that is a little late
      off(source, n.at); const last = jam && jam.notes[jam.notes.length - 1];
      if (!jam || jam.code !== code || jam.key !== n.key || (last && a < last[0] - 8)) { jam = { t: clock(), code, key: n.key, bpm: Math.round(n.song.bpm), notes: [] }; fresh.push(jam); }
      const note = [r2(a), b, n.midi, r2(n.vel), 1, n.sound]; jam.notes.push(note); open.set(source, { note, at: n.at });
    }
    function off(source, end) { const x = open.get(source); if (!x) return; open.delete(source); if (num(end)) x.note[4] = r2(Math.max(0.25, Math.min(64, end - x.at))); }
    // Joined with what is saved now, so two windows do not wipe each other. Oldest notes go first when there are too many.
    function flush() {
      const mine = fresh.filter((j) => j.notes.length); if (!mine.length) return !failed;
      const all = readRaw(storage).filter((j) => !mine.some((x) => x.t === j.t && x.code === j.code)).concat(mine); let n = all.reduce((k, j) => k + j.notes.length, 0);
      while (all.length > 1 && n > MAX_NOTES) n -= all.shift().notes.length;
      if (n > MAX_NOTES) all[0] = Object.assign({}, all[0], { notes: all[0].notes.slice(-MAX_NOTES) });
      failed = !store(KEY, all, storage); if (!failed) fresh = jam ? [jam] : []; return !failed;
    }
    return { on, off, flush };
  }

  // ---------- finding the good parts ----------
  const partAt = (song, bar) => song.sections.find((x) => bar >= x.start && bar < x.start + x.bars);
  const median = (l) => { const s = l.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
  // How far you sit from the beat on the whole, in sixteenths. Taken off before the notes are put on the squares, so steady "late" is not "wrong".
  const lean = (notes) => { const d = notes.map((n) => n.a - Math.round(n.a)); return notes.length < 8 ? 0 : median(d); };
  // Where a part goes: where you played it, if that instrument plays there; else the Drop, else any part that has it.
  function homeOf(song, layer, from) {
    const has = (name) => { const s = song.sections.find((x) => x.name === name); return s && s.levels[layer] > 0 && !(layer === 'bass' && name === 'Outro'); };
    return [from, 'Drop', 'Breakdown', 'Groove', 'Build'].find(has) || null;
  }
  const beatOf = (w) => Array.from(new Set(w.map((x) => x.q))).sort((a, b) => a - b);
  const alike = (a, b) => { const s = new Set(b); let n = 0; for (const x of a) if (s.has(x)) n++; return n / Math.max(1, a.length + b.length - n); };

  // A held note one sixteenth beside the beat was meant on it (listener, 2026-12-30: "some of my notes didn't start on the beat"). In the
  // Breakdown there is no drum to play against, so there a long note goes to the beat from further away too. Quick notes stay as played.
  function onBeat(notes, still) {
    const used = new Set(notes.map((n) => n.q));
    return notes.map((n) => { const to = Math.round(n.q / 4) * 4, far = Math.abs(to - n.q); if (!far || far > (still && n.l >= 4 ? 2 : 1) || n.l < 2 || [-1, 0, 1].some((d) => to + d !== n.q && used.has(to + d))) return n; used.delete(n.q); used.add(to); return Object.assign({}, n, { q: to }); });
  }

  function parts(jam) {
    const song = songOf(jam.code); if (!song) return [];
    const mine = Object.assign({}, song, { key: jam.key }), scale = C.scalePitchClasses(jam.key, song.mode), out = [];
    for (const sound of Object.keys(LAYER)) {
      const notes = jam.notes.filter((n) => n.s === sound), off = lean(notes), layer = LAYER[sound]; if (notes.length < 4) continue;
      // Each note gets a square. `run`: notes with the same one follow each other in the song (no loop or jump between).
      const byBar = {}; for (const n of notes) { const at = Math.round(n.a - off), up = Math.floor(at / 16), b = mod(n.b + up - Math.floor(n.a / 16), song.totalBars), run = up - b, k = run + ':' + b; (byBar[k] = byBar[k] || { run, bar: b, notes: [] }).notes.push({ n, b, at, q: at - up * 16, miss: Math.abs(n.a - off - at) }); }
      // Stretches of 2 and 4 bars (8 was tried: "this clip too long", listener, 2026-12-30), q = sixteenths from the start of one. They stay inside one round of the chords (8 bars).
      const wins = [], ats = notes.map((n) => Math.round(n.a - off)).sort((x, y) => x - y), seen = new Set();
      for (const x of Object.values(byBar)) for (const [bars, first] of [[2, x.bar], [2, x.bar - 1], [4, x.bar - x.bar % 2]]) {
        const id = [x.run, first, bars].join(':'); if (seen.has(id) || first < 0 || first % 8 + bars > 8) continue; seen.add(id);
        const l = Array.from({ length: bars }, (_, i) => ((byBar[x.run + ':' + (first + i)] || {}).notes || []).map((y) => Object.assign({}, y, { q: y.q + 16 * i }))).flat(); if (l.length) wins.push({ run: x.run, bar: first, bars, notes: l });
      }
      const twos = wins.filter((w) => w.bars === 2).sort((a, b) => a.run - b.run || a.bar - b.bar);
      for (const w of wins) {
        const bars = w.bars, sec = partAt(song, w.bar), hits = beatOf(w.notes), len = bars * 16; if (hits.length < bars + 1 || hits.length > bars * 10 || !sec) continue;
        const home = homeOf(song, layer, sec.name); if (!home) continue;
        const pc = (x) => mod(x.n.m, 12), chord = (x) => C.chordPitchClasses(jam.key, song.mode, song.prog[Math.floor(x.b / 2) % 4]);
        const inKey = w.notes.filter((x) => scale.includes(pc(x))).length / w.notes.length;
        const strong = w.notes.filter((x) => x.q % 4 === 0 || x.n.l >= 3), onChord = strong.length ? strong.filter((x) => chord(x).includes(pc(x))).length / strong.length : 0.5;
        const tight = 1 - Math.min(1, w.notes.reduce((a, x) => a + x.miss, 0) / w.notes.length / 0.35);
        const busy = new Set(); for (const x of w.notes) for (let i = x.q; i < Math.min(len, x.q + Math.max(1, Math.round(x.n.l))); i++) busy.add(i);
        const rest = 1 - busy.size / len, space = Math.max(0, 1 - Math.abs(rest - 0.45) / 0.45);
        const tones = new Set(w.notes.map((x) => x.n.m)).size, shape = Math.min(1, (tones - 1) / 3);
        const me = beatOf(w.notes.filter((x) => x.q < 32));
        let back = 0, end = null; for (const p of twos) { if ((p.run === w.run && p.bar < w.bar + bars && w.bar < p.bar + 2) || (end && end.run === p.run && p.bar < end.bar + 2) || alike(me, beatOf(p.notes)) < 0.6) continue; back++; end = p; }
        // Does it start and stop where you did? A note close before or after it means a phrase is cut in two.
        const from = (w.run + w.bar) * 16, at = w.notes.map((x) => x.at), one = Math.min(...at), last = Math.max(...at), cut = (ats.some((x) => x < from && one - x <= 4) ? 1 : 0) + (ats.some((x) => x >= from + len && x - last <= 4) ? 1 : 0);
        // A climb that ends where the Drop begins: the way into a Drop the listener's first reviewed take did best (2026-12-30).
        const mean = (l) => l.reduce((a, x) => a + x.n.m, 0) / Math.max(1, l.length), first = w.notes.filter((x) => x.q < len / 2), then = w.notes.filter((x) => x.q >= len * 0.75), after = partAt(song, w.bar + bars), climb = bars >= 4 && sec.name !== 'Drop' && !!after && after.name === 'Drop' && first.length > 0 && then.length > 0 && mean(then) - mean(first) >= 3;
        const score = (climb ? 0.15 : 0) - 0.08 * (climb ? 0 : cut) + 0.04 * Math.log2(bars / 2) + 0.2 * inKey + 0.2 * onChord + 0.2 * tight + 0.15 * space + 0.1 * shape + 0.15 * Math.min(1, back / 2);
        // In words: only what is really so, the most telling first.
        const why = [climb ? 'it climbs into the Drop' : '', back ? 'you came back to this rhythm' + (back > 1 ? ' ' + back + ' times' : '') : '', tight >= 0.7 ? 'it sits right on the beat' : '', onChord >= 0.75 ? 'the long notes fit the chords' : '', rest >= 0.35 ? 'it leaves room for the song' : ''].filter(Boolean).slice(0, 2);
        out.push({ id: [jam.t, layer, w.run, w.bar, bars].join('.'), climb, gain: 1, code: jam.code, key: jam.key, layer, sound, from: sec.name, bar: w.bar, bars, home, run: w.run, score, why, t: jam.t, rhythm: me, beats: hits, notes: onBeat(w.notes.map((x) => ({ q: x.q, m: x.n.m, v: x.n.v, l: x.n.l })), sec.name === 'Breakdown'), song: mine });
      }
    }
    // Best first, and no two that overlap or say the same thing.
    const keep = []; for (const p of out.sort((a, b) => b.score - a.score)) if (!keep.some((k) => k.layer === p.layer && ((k.run === p.run && p.bar < k.bar + k.bars && k.bar < p.bar + p.bars) || alike(k.beats, p.beats) >= 0.8))) keep.push(p);
    return keep;
  }

  // ---------- shaping one ----------
  function refine(p, o) {
    const out = Object.assign({}, p, { gain: o.gain === undefined ? p.gain : Math.max(0.4, Math.min(1.6, o.gain)) }), bars = o.bars; if (!bars || bars >= p.bars) return out;
    const cut = p.climb ? (p.bars - bars) * 16 : 0, end = cut + bars * 16; out.bars = bars; out.bar = p.bar + cut / 16;
    out.notes = p.notes.filter((n) => n.q < end && (n.q >= cut || n.q + n.l > cut + 4)).map((n) => (n.q >= cut ? Object.assign({}, n, { q: n.q - cut }) : Object.assign({}, n, { q: 0, l: n.q + n.l - cut })));      // a note still held at the cut comes in there
    if (p.climb) out.notes = out.notes.filter((n, i, l) => n.q || !l.some((y, k) => k !== i && y.q < 4 && (y.q || k > i)));
    return out;
  }

  // ---------- where it plays ----------
  // The listener, 2026-12-30: play it over the part it was made for, and when that part comes back, bring it back too, scaled to fit.
  //   - It starts where you played it. The next round of 8 bars has it again with another last note, so it does not wear out.
  //   - The Groove and the Drop are the same music. What you played in one also comes in the other. Where the instrument is silent in the
  //     Groove, it gives only a hint there: two bars, softer, in the last round. The Drop then answers it.
  //   - A Breakdown comes once, so its part does too. A climb stays where it leads into the Drop.
  //   - Is its place taken by another part of yours? Then it moves to free bars, and its notes move along with the chords.
  const TWIN = { Drop: 'Groove', Groove: 'Drop' };
  function spots(p, storage) {
    const song = p.song, sec = (n) => song.sections.find((x) => x.name === n), home = sec(p.home), own = p.bar % 8, rounds = (x) => Math.floor(x.bars / 8), out = [];
    const others = placed(storage).filter((x) => x.code === p.code && x.layer === p.layer && x.id !== p.id).flatMap((x) => (x.spots || Array.from({ length: Math.floor(home.bars / 8) }, (_, r) => ({ part: x.home, bar: x.bar % 8 + r * 8 }))).map((y) => ({ part: y.part, from: y.bar, to: y.bar + (y.form === 'hint' ? 2 : x.bars) })));
    const free = (part, bar, bars) => !others.some((o) => o.part === part && o.from < bar + bars && bar < o.to);
    if (p.home === 'Breakdown') return [{ part: p.home, bar: p.from === p.home ? p.bar - home.start : own + (rounds(home) - 1) * 8, form: 'full' }];
    const at = [own, 0, 2, 4, 6].find((b) => b + p.bars <= 8 && free(p.home, b, p.bars)), start = at === undefined ? own : at;
    for (let r = 0; r < rounds(home); r++) if (!r || free(p.home, start + r * 8, p.bars)) out.push({ part: p.home, bar: start + r * 8, form: r % 2 ? 'turn' : 'full' });
    const twin = sec(TWIN[p.home]); if (!twin) return out;
    if (twin.levels[p.layer] > 0) { for (let r = 0; r < rounds(twin); r++) if (free(twin.name, start + r * 8, p.bars)) out.push({ part: twin.name, bar: start + r * 8, form: r % 2 ? 'turn' : 'full' }); }
    else if (!T.LOW.includes(p.layer) && twin.name === 'Groove') { const b = start + (rounds(twin) - 1) * 8; if (!others.some((o) => o.part === twin.name)) out.push({ part: twin.name, bar: b, form: 'hint' }); }
    return out;
  }

  // ---------- putting one into the song ----------
  // Every square of its bars is written, also the empty ones, so the song's own notes make room. The song answers in the other bars.
  function fit(p, spot) {
    const song = p.song, at = spot || { part: p.home, bar: p.bar % 8, form: 'full' }, sec = song.sections.find((x) => x.name === at.part), d = T.TUNED.find((x) => x.id === p.layer), bars = at.form === 'hint' ? 2 : p.bars, squares = {}, picture = []; let moved = 0;
    for (let i = 0; i < bars; i++) for (let s = 0; s < 16; s++) if (!T.noteRests(song, p.layer, sec, at.bar + i, s)) squares[(at.bar + i) + ':' + s] = [];
    // The key you pressed, or its nearest neighbour in the song's key. A little outside the instrument's best range is fine: moving one
    // note by an octave would bend the shape of the tune. Far outside, it comes back in by octaves.
    const rows = T.rowsOf(song, p.layer), scale = C.scalePitchClasses(song.key, song.mode), fits = (m) => scale.includes(mod(m, 12)), degAt = (bar) => song.prog[Math.floor(bar / 2) % 4];
    const inRange = (k) => (k >= rows[0] - 6 && k <= rows[rows.length - 1] + 4 ? k : T.nearestRow(song, p.layer, k)), keyFor = (m) => { const k = [m, m - 1, m + 1].find(fits); return k === undefined ? T.nearestRow(song, p.layer, m) : inRange(k); };
    // Over another chord than you played it on, the tune takes the same number of steps up or down as the chord did. Up or down is chosen
    // for the whole clip together, so a jump you played stays a jump: small moves, close to each other, and in the instrument's range.
    const step = (k, n) => { for (const dir = Math.sign(n); n; n -= dir) do k += dir; while (!fits(k)); return k; }, room = (k) => k >= rows[0] - 6 && k <= rows[rows.length - 1] + 4;
    let ways = [[]]; for (let i = 0; i < bars; i++) { const n = mod(degAt(sec.start + at.bar + i) - degAt(p.bar + i), 7); ways = ways.flatMap((w) => (i && mod(w[i - 1], 7) === n ? [[...w, w[i - 1]]] : n ? [[...w, n], [...w, n - 7]] : [[...w, 0]])); }
    const cost = (w) => w.reduce((c, n, i) => c + Math.abs(n) / 2 + (i ? Math.abs(n - w[i - 1]) : 0), 0) + 20 * p.notes.filter((n) => n.q < bars * 16 && !room(step(keyFor(n.m), w[Math.floor(n.q / 16)]))).length;
    const moves = ways.sort((x, y) => cost(x) - cost(y))[0], carry = (k, q) => inRange(step(k, moves[Math.floor(q / 16)]));
    const loud = sec.levels.kick > 0 ? 1.3 : 1;      // over the full band a clip needs more to be heard than over a quiet Breakdown (measured: 10 dB less left of it)
    const byQ = {}; for (const n of p.notes) if (n.q < bars * 16) (byQ[n.q] = byQ[n.q] || []).push(n);
    const order = Object.keys(byQ).map(Number).sort((a, b) => a - b), last = order[order.length - 1];
    for (const q of order) {
      const bar = at.bar + Math.floor(q / 16), step = q % 16, k = bar + ':' + step; if (!squares[k]) continue;
      const here = byQ[q].slice().sort((a, b) => b.v - a.v).slice(0, d.one ? 1 : T.MAX_TONES), next1 = d.one ? order[order.indexOf(q) + 1] : undefined, len = Math.min(T.MAX_DUR, bars * 16 - q, next1 === undefined ? 1e9 : next1 - q, Math.max(0.5, Math.round(Math.max(...here.map((n) => n.l)) * 2) / 2)); let e = null, tones = 0;
      for (const n of here) {
        let key = carry(keyFor(n.m), q); const c = C.chordPitchClasses(song.key, song.mode, degAt(sec.start + bar));
        if (at.form === 'turn' && q === last && here.length === 1 && order.length > 2) key = [3, -3, 4, -4, 5, -5, 2, -2, 1, -1].map((x) => key + x).find((x) => c.includes(mod(x, 12))) || key;      // the same idea, another ending
        const next = e ? T.setTone(song, p.layer, at.part, bar, e, tones, key) : T.newNote(song, null, p.layer, at.part, bar, step, key); if (!next) continue;
        e = next; tones++; if (mod(key - n.m, 12)) moved++; picture.push({ x: q, len, key });
      }
      if (e) squares[k] = [Object.assign({}, e, { dur: len, vel: r2(Math.min(1.3, (0.65 + 0.35 * Math.max(...here.map((n) => n.v))) * p.gain * loud * (at.form === 'hint' ? 0.7 : 1))) })];
    }
    return { squares, picture, moved };
  }
  function write(tweak, p, storage) {
    const song = songOf(p.code), list = spots(p, storage), did = {}, lifted = []; let ok = true;
    for (const at of list) {
      const f = fit(p, at), sec = song.sections.find((x) => x.name === at.part);
      for (const k of Object.keys(f.squares)) {
        const [bar, step] = k.split(':').map(Number), was = ((tweak.notes[p.layer] || {})[at.part] || {})[k];
        if (T.setSquare(song, tweak, p.layer, at.part, bar, step, f.squares[k])) did[at.part + '|' + k] = { was: was || null, now: tweak.notes[p.layer][at.part][k] }; else ok = false;
      }
      if (!(sec.levels[p.layer] > 0) && !(tweak.lift[p.layer] || {})[at.part]) { (tweak.lift[p.layer] = tweak.lift[p.layer] || {})[at.part] = true; lifted.push(at.part); }
    }
    return { ok, did, spots: list, lifted };
  }
  // Take what one press put in out of a saved version (which it changes). Returns how many squares stayed, because you changed them since.
  const same = (x, a, b) => { const c = (e) => JSON.stringify(T.clean({ notes: { [x.layer]: { [x.home]: { '0:0': e } } } })); return c(a) === c(b); };
  function strip(t, x) {
    const song = songOf(x.code); let left = 0;
    for (const id of Object.keys(x.did)) {
      const [part, k] = id.includes('|') ? id.split('|') : [x.home, id], [bar, step] = k.split(':').map(Number), now = ((t.notes[x.layer] || {})[part] || {})[k]; if (!now) continue;      // without a part: saved by the first version of this file
      if (!same(x, now, x.did[id].now)) { left++; continue; }
      T.setSquare(song, t, x.layer, part, bar, step, x.did[id].was);
    }
    for (const part of x.lifted || []) if (t.lift[x.layer] && !(t.notes[x.layer] || {})[part]) { delete t.lift[x.layer][part]; if (!Object.keys(t.lift[x.layer]).length) delete t.lift[x.layer]; }
    return left;
  }
  // The song with the part in it, for listening first, or without it. Nothing is saved.
  function tryOut(p, storage) { const t = without(p, storage); write(t, p, storage); return T.clean(t); }
  function without(p, storage) { const t = T.clean(T.readAll(storage)[p.code]), x = placed(storage).find((y) => y.id === p.id); if (!t.mine) return T.clean({}); if (x) strip(t, x); return T.clean(t); }
  const placed = (s) => { const l = load(PLACED, s); return Array.isArray(l) ? l.filter((x) => x && typeof x.id === 'string' && CODE.test(x.code) && T.TUNED.some((d) => d.id === x.layer) && x.did && typeof x.did === 'object') : []; };
  const idOf = (p) => p.id;
  // Put it in, or, when it is in already, change it to how the part is now (shorter, louder).
  function put(p, storage) {
    const id = p.id, was = placed(storage), list = was.filter((x) => x.id !== id), all = T.readAll(storage), before = JSON.stringify(all), t = T.clean(all[p.code]); if (!t.mine) return { ok: false, off: true };       // you switched your version off: switching it on again would bring back everything in it
    const old = was.find((x) => x.id === id); if (old) strip(t, old);
    const w = write(t, p, storage); if (!w.ok) return { ok: false }; all[p.code] = t;
    // The way back is saved first: if only one of the two can be kept, it must not be the change.
    if (!store(PLACED, list.concat({ id, code: p.code, layer: p.layer, home: p.home, bar: p.bar, bars: p.bars, gain: p.gain, spots: w.spots, lifted: w.lifted, did: w.did }), storage)) return { ok: false };
    if (!T.writeAll(all, storage)) { T.writeAll(JSON.parse(before), storage); store(PLACED, was, storage); return { ok: false }; }
    return { ok: true, id };
  }
  // Each square goes back to what it was, unless you changed it since (in the Notes view): then it is yours and stays.
  function takeOut(id, storage) {
    const list = placed(storage), x = list.find((y) => y.id === id); if (!x) return { ok: false, left: 0 };
    const all = T.readAll(storage), t = T.clean(all[x.code]), left = strip(t, x);
    if (T.isPlain(t)) delete all[x.code]; else all[x.code] = t;
    if (!T.writeAll(all, storage)) return { ok: false, left }; store(PLACED, list.filter((y) => y.id !== id), storage); return { ok: true, left };
  }

  // For Claude: every jam as text, with the parts this file would pick.
  function text(jams) {
    const L = ['My jams in the Melthead Mixer. One line per note: song bar.sixteenth, piano key (60 = middle C), length in sixteenths, how hard (0 to 1).'];
    for (const j of jams) {
      const song = songOf(j.code); if (!song) continue;
      L.push('', 'Song "' + song.name + '" · ' + j.code + ' · played in ' + C.NOTE_NAMES[j.key] + ' ' + song.mode + ' · ' + j.bpm + ' bpm · ' + new Date(j.t).toISOString().slice(0, 16) + 'Z');
      parts(j).slice(0, 3).forEach((p, i) => L.push('Pick ' + (i + 1) + ': ' + p.sound + ', song bars ' + (p.bar + 1) + ' to ' + (p.bar + p.bars) + ' (' + p.from + ', goes in the ' + p.home + '), score ' + p.score.toFixed(2) + (p.why.length ? ', ' + p.why.join(', ') : '')));
      for (const n of j.notes) L.push('  ' + (n.b + 1) + '.' + r2(mod(n.a, 16) + 1) + ' ' + n.s + ' ' + n.m + ' len ' + n.l + ' vel ' + n.v);
    }
    return L.join('\n');
  }

  const api = { KEY, PLACED, LAYER, catcher, read, songOf, parts, refine, spots, fit, tryOut, without, put, takeOut, placed, idOf, text, homeOf };
  global.Jams = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
