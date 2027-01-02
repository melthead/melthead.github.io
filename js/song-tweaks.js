// song-tweaks.js — "My version": your changes to one song, saved in the browser, and how they reach the player.
// No screen in here. The Song Room (js/song-room.js) edits them; the phone app's Auto DJ plays them (js/dj-brain.js mine()).
//
// How it works: a song is only data, and the player reads that data again at every bar. So "my version" is a changed
// COPY of the song: other levels, other drum beats, a list of added instruments. Two songs in a blend are two copies, so
// a change to one can never reach the other (the band's faders and the player's On / Off switches act on both: not used).
//
// One saved entry, under 'songRoom.tweaks' by song code ("afro-42"); every part may be missing:
//   { mine: true,                       false = you switched back to "As made" (your changes are kept)
//     levels: { sax: 0.6 },             times the song's own level, 0 to 1.5 (never kick or bass: a blend needs theirs)
//     off: { shaker: true },
//     tones: { sax: -0.4 },             dark -1 .. 0 as made .. +1 bright (kick and bass too)
//     rooms: { sax: 1.6 },              times its own room echo, 0 to 2 (kick and bass have none)
//     beats: { hats: 'deep' },          this drum plays the beat of that style
//     sounds: { kick: { print, tune: { bright: 0.3 } } },   this song's own sax, bass or kick, instead of the one all songs share (js/my-sounds.js)
//     rhythms: { bells: 3 },            this instrument plays the written rhythm that song number 3 of the same style has (its own notes stay in the song's key)
//     grid: { kick: { 6: 1, 8: 0 } },   the Beat view: step 6 gets a hit, step 8 loses its own (steps 0 to 15, in every bar)
//     notes: { sax: { Groove: { '2:4': [note] } } },   the Notes view: what the sax plays in the Groove at its bar 2, step 4 ([] = nothing)
//     lift: { sax: { Groove: true } },  the sax is silent there as made; now it plays your notes, and only those
//     extras: [{ id: 'trumpet', vol: 1.3, sound: { bright: 0.8 } }] }     added instruments (js/extras.js), 4 at most
//
// Kick or bass "off" is off until the Outro: the last bars, where the next song mixes in, always keep a beat and a bass.
(function (global) {
  'use strict';
  const C = global.Composer, X = global.Extras || null;
  const KEY = 'songRoom.tweaks', LOW = ['kick', 'bass'], BEATS = ['clap', 'shaker', 'hats', 'drums'], MAX_LEVEL = 1.5, START_VOL = 1.3;   // 1.3: the volume the DJ deck starts an add-on at
  const LAYERS = Object.keys(C.makeSong(C.STYLE_IDS[0], 1).full);
  // The rows of the Beat view. The hand drums are two rows, because all of them together hit nearly every step.
  // sounds: the three a listener can shape. {} counts as a choice too: "this song keeps the sound as it was made".
  const SHAPED = ['sax', 'bass', 'kick'], SOUND_FIELDS = ['bright', 'body', 'loud', 'start', 'pump', 'length', 'fall', 'pitch', 'knock', 'click', 'grit'];
  const RHYTHMS = ['bass', 'pluck', 'guitar', 'sax', 'bells', 'keys'];                 // the tuned instruments that have more than one written rhythm (the drums have `beats`)
  const SKINS = ['congaHi', 'congaLo', 'slap', 'mute', 'bongo', 'bongoLo', 'tomLo', 'tomFloor'];
  const GRID = [
    { id: 'kick', layer: 'kick', label: 'Kick', hit: { vel: 1 } },
    { id: 'clap', layer: 'clap', label: 'Clap', hit: { vel: 0.8 } },
    { id: 'hats', layer: 'hats', label: 'Hi-hats', hit: { vel: 0.7, open: false } },
    { id: 'shaker', layer: 'shaker', label: 'Shaker', hit: { vel: 0.7 } },
    { id: 'congas', layer: 'drums', label: 'Congas', hit: { vel: 0.85, voice: 'congaHi', hi: true } },
    { id: 'bells', layer: 'drums', label: 'Bells & sticks', hit: { vel: 0.8, voice: 'rim', hi: true } },
    { id: 'bass', layer: 'bass', label: 'Bass', hit: { vel: 0.9, cd: 0, up: false } },
  ];
  const isSkin = (e) => !e.voice || SKINS.includes(e.voice);
  // Is this note in that row? Notes with a `tone` are effects (a crash, a riser, the roll into the Drop): never in the grid.
  const inRow = (r, e) => e.layer === r.layer && !e.tone && (r.layer !== 'drums' || isSkin(e) === (r.id === 'congas'));
  const WAVES = ['sine', 'triangle', 'sawtooth', 'square', 'noise'];
  const RANGE = { attack: [0.001, 2], decay: [0.02, 4], bright: [0, 1], width: [0, 1], octave: [-2, 2], room: [0, 1], noise: [0, 1], vibDepth: [0, 100] };   // what "Edit sound" may change
  const isBag = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const codeOf = (s) => s.styleId + '-' + s.seed;
  const defOf = (id) => (X ? X.CATALOG.find((d) => d.id === id) : null) || null;

  // Stored data may be old, damaged or written by hand: keep only what is understood, never throw.
  function clean(t) {
    const out = { mine: true, levels: {}, off: {}, tones: {}, rooms: {}, beats: {}, sounds: {}, rhythms: {}, grid: {}, notes: {}, lift: {}, extras: [] };
    if (!isBag(t)) return out;
    out.mine = t.mine !== false;
    if (isBag(t.levels)) for (const l of LAYERS) if (has(t.levels, l) && Number.isFinite(t.levels[l]) && !LOW.includes(l) && t.levels[l] !== 1) out.levels[l] = clamp(t.levels[l], 0, MAX_LEVEL);
    if (isBag(t.off)) for (const l of LAYERS) if (t.off[l] === true) out.off[l] = true;
    if (isBag(t.tones)) for (const l of LAYERS) if (has(t.tones, l) && Number.isFinite(t.tones[l]) && t.tones[l] !== 0) out.tones[l] = clamp(t.tones[l], -1, 1);
    if (isBag(t.rooms)) for (const l of LAYERS) if (has(t.rooms, l) && Number.isFinite(t.rooms[l]) && !LOW.includes(l) && t.rooms[l] !== 1) out.rooms[l] = clamp(t.rooms[l], 0, 2);
    if (isBag(t.beats)) for (const l of BEATS) if (typeof t.beats[l] === 'string' && has(C.STYLES, t.beats[l])) out.beats[l] = t.beats[l];
    if (isBag(t.sounds)) for (const l of SHAPED) { const x = t.sounds[l]; if (!isBag(x) || !isBag(x.tune) || !/^[0-9a-z]{1,8}$/.test(x.print)) continue; const tune = {}; for (const k of SOUND_FIELDS) if (has(x.tune, k) && Number.isFinite(x.tune[k])) tune[k] = clamp(x.tune[k], -1, 1); out.sounds[l] = { print: x.print, tune }; }
    if (isBag(t.rhythms)) for (const l of RHYTHMS) if (has(t.rhythms, l) && whole(t.rhythms[l], 0, 99)) out.rhythms[l] = t.rhythms[l];
    if (isBag(t.grid)) for (const r of GRID) if (isBag(t.grid[r.id])) { const g = {}; for (let s = 0; s < 16; s++) if (has(t.grid[r.id], s) && (t.grid[r.id][s] === 1 || t.grid[r.id][s] === 0)) g[s] = t.grid[r.id][s]; if (Object.keys(g).length) out.grid[r.id] = g; }
    if (isBag(t.notes)) out.notes = cleanNotes(t.notes);
    if (isBag(t.lift)) for (const l of Object.keys(out.notes)) if (!LOW.includes(l) && isBag(t.lift[l])) for (const part of Object.keys(out.notes[l])) if (t.lift[l][part] === true) (out.lift[l] = out.lift[l] || {})[part] = true;      // only where there are notes of yours
    if (Array.isArray(t.extras)) for (const x of t.extras) {
      if (!isBag(x) || !defOf(x.id) || out.extras.some((y) => y.id === x.id) || out.extras.length >= (X.SLOTS || 4)) continue;
      const sound = {};
      if (isBag(x.sound)) { for (const f in RANGE) if (Number.isFinite(x.sound[f])) sound[f] = clamp(x.sound[f], RANGE[f][0], RANGE[f][1]); if (WAVES.includes(x.sound.wave)) sound.wave = x.sound.wave; }
      out.extras.push({ id: x.id, vol: Number.isFinite(x.vol) ? clamp(x.vol, 0, 1.5) : START_VOL, sound });
    }
    return out;
  }
  const isPlain = (t) => !Object.keys(t.levels).length && !Object.keys(t.off).length && !Object.keys(t.tones).length && !Object.keys(t.rooms).length && !Object.keys(t.beats).length && !Object.keys(t.sounds).length && !Object.keys(t.rhythms).length && !Object.keys(t.grid).length && !Object.keys(t.notes).length && !t.extras.length;

  // Every saved entry, read fresh each time. storage: the browser's own unless given (the checks give a pretend one).
  const box = (storage) => { if (storage !== undefined) return storage; try { return global.localStorage; } catch (e) { return null; } };
  // Beat and Notes changes are kept twice. A tab still open from before those views existed does not know them, and drops them
  // from the first place whenever it saves; they then come back from the second.
  const SPARE = KEY + '.spare', SPARED = ['grid', 'notes', 'lift'];
  function readAll(storage) {
    let t = null; try { t = JSON.parse(box(storage).getItem(KEY)); } catch (e) { t = null; }
    let spare = null; try { spare = JSON.parse(box(storage).getItem(SPARE)); } catch (e) { spare = null; }
    t = isBag(t) ? t : {}; if (isBag(spare)) for (const c of Object.keys(spare)) if (isBag(spare[c])) for (const f of SPARED) { if (!isBag(t[c])) t[c] = {}; if (!has(t[c], f) && has(spare[c], f)) t[c][f] = spare[c][f]; }
    const out = {}; for (const c of Object.keys(t)) { const x = clean(t[c]); if (!isPlain(x)) out[c] = x; }
    return out;
  }
  function writeAll(all, storage) { try { const spare = {}; for (const c of Object.keys(all)) if (SPARED.some((f) => Object.keys(all[c][f] || {}).length)) spare[c] = { grid: all[c].grid, notes: all[c].notes, lift: all[c].lift || {} }; box(storage).setItem(KEY, JSON.stringify(all)); box(storage).setItem(SPARE, JSON.stringify(spare)); return true; } catch (e) { return false; } }

  // ---------- the changed copy ----------
  // Write the changes into `copy` (a copy of `song` that may already be playing: they land on the next bar line).
  function shape(copy, song, tweak) {
    const t = clean(tweak), on = t.mine;
    copy.sections.forEach((sec, i) => { for (const l of LAYERS) {
      const own = song.sections[i].levels[l], keep = LOW.includes(l) && sec.name === 'Outro', made = on && !(own > 0) && (t.lift[l] || {})[sec.name] ? Math.max(...song.sections.map((x) => x.levels[l])) || 1 : own;
      sec.levels[l] = !on || keep ? made : t.off[l] ? 0 : made * (has(t.levels, l) ? t.levels[l] : 1);
    } });
    for (const l of LAYERS) copy.full[l] = song.full[l] * (on && has(t.levels, l) ? t.levels[l] : 1);   // used only by the phone app's own "On" switch
    copy.beats = on && Object.keys(t.beats).length ? t.beats : null;
    copy.sounds = on && Object.keys(t.sounds).length ? t.sounds : null;
    copy.rhythms = on && Object.keys(t.rhythms).length ? t.rhythms : null;
    copy.grid = on && Object.keys(t.grid).length ? t.grid : null;
    copy.notes = on && Object.keys(t.notes).length ? t.notes : null;
    copy.lift = on && Object.keys(t.lift).length ? t.lift : null;
    copy.added = on ? t.extras : [];
    copy.toned = on ? { tones: t.tones, rooms: t.rooms } : null;
    return copy;
  }
  // The song as the player should get it: the song itself when nothing is changed, else a changed copy.
  // copy.asMade leads back to the song as it was made (hidden from JSON, so copies stay plain data).
  function copyOf(song, tweak) {
    const base = song.asMade || song, copy = JSON.parse(JSON.stringify(song));
    Object.defineProperty(copy, 'asMade', { value: base, enumerable: false });
    return shape(copy, base, tweak);
  }
  function version(song, storage) {
    const base = song.asMade || song, t = readAll(storage)[codeOf(base)];
    return t && t.mine ? copyOf(base, t) : base;
  }

  // ---------- another beat for one drum ----------
  // Claps, shaker and hi-hats come from tables shared by a whole style (Composer.BACK), so a changed copy alone could not
  // change them. This wraps the one function the player asks for a bar's notes. A song without `beats` goes straight
  // through, untouched. The borrowed beat is what a song of the other style, with this song's number, plays there.
  const donors = {};
  const donorOf = (styleId, seed) => { const k = styleId + '-' + seed; return donors[k] || (donors[k] = C.makeSong(styleId, seed)); };
  if (!C.songEvents.withBeats) {
    const made = C.songEvents;
    C.songEvents = function (song, bar) {
      const ev = made(song, bar); if (!song.beats && !song.rhythms && !song.grid && !song.notes) return ev;
      let i = song.sections.findIndex((s) => bar < s.start + s.bars); if (i < 0) i = song.sections.length - 1;
      const sec = song.sections[i], into = Math.max(0, bar - sec.start); let out = ev;
      if (song.beats) for (const l of BEATS) {
        const id = song.beats[l]; if (!id || (l === 'clap' && sec.name === 'Breakdown')) continue;       // the clap roll into the Drop belongs to this song's own length
        const d = donorOf(id, song.seed), ds = d.sections[i] || d.sections[d.sections.length - 1];
        out = out.filter((e) => e.layer !== l).concat(made(d, ds.start + into % ds.bars).filter((e) => e.layer === l));
      }
      if (song.rhythms) for (const l of RHYTHMS) if (has(song.rhythms, l)) out = out.filter((e) => !swaps(l, e)).concat(made(withRhythm(song, l, song.rhythms[l]), bar).filter((e) => swaps(l, e)));
      if (song.grid) out = withGrid(song, sec, out);
      return song.notes ? withNotes(song, sec, into, out) : out;
    };
    C.songEvents.withBeats = true;
  }

  // ---------- another rhythm for one tuned instrument ----------
  // The same song with one written pattern taken from another song of its style. The chords, the key and the tune's own notes stay
  // this song's, so it always fits. What is never swapped: the fast solo, the piano's riff and its tune (they are melodies).
  const swaps = (l, e) => e.layer === l && !e.solo && !e.riff && !e.tune;
  function withRhythm(song, l, n) {
    const d = donorOf(song.styleId, n), out = Object.assign({}, song, { beats: null, rhythms: null, grid: null, notes: null });
    if (l === 'bells') out.sparkle = d.sparkle; else if (l === 'bass') out.bassLine = d.bassLine;
    else { out.back = Object.assign({}, song.back, { [l]: l === 'sax' ? n % 5 : d.back[l] }); if (l === 'pluck') out.pluckOrder = song.pluckOrder; }      // the sax has five phrases in all, for every style
    return out;
  }
  // Up to `most` rhythms that a listener can tell apart from the song's own and from each other: [numbers for `rhythms`].
  const hits = (song, l) => { const out = []; for (const sec of song.sections) if (sec.levels[l] > 0) for (let b = sec.start; b < sec.start + Math.min(8, sec.bars); b++) out.push(C.songEvents(song, b).filter((e) => swaps(l, e)).map((e) => e.step).join()); return out.join('|'); };
  function rhythmChoices(song, layer, most) {
    const s = song.asMade || song, out = []; if (!RHYTHMS.includes(layer)) return out;
    const seen = new Set([hits(s, layer), '']);
    for (let n = 0; n < (layer === 'sax' ? 5 : 40) && out.length < (most || 3); n++) { const k = hits(copyOf(s, { rhythms: { [layer]: n } }), layer); if (!seen.has(k)) { seen.add(k); out.push(n); } }
    return out;
  }

  // ---------- your own beat (the Beat view) ----------
  // Your changes are kept as differences from the song's beat, not as a whole new bar, so its fills and the way it varies
  // from bar to bar stay. Left alone: the clap in the Breakdown (the roll into the Drop), and the kick and bass of the Outro.
  const gridRests = (r, sec) => (r.id === 'clap' && sec.name === 'Breakdown') || (LOW.includes(r.id) && sec.name === 'Outro');
  function withGrid(song, sec, ev) {
    let out = ev;
    for (const r of GRID) {
      const g = song.grid[r.id]; if (!g || gridRests(r, sec)) continue;
      out = out.filter((e) => !(inRow(r, e) && g[Math.floor(e.step)] === 0));
      for (let s = 0; s < 16; s++) if (g[s] === 1 && !out.some((e) => inRow(r, e) && Math.floor(e.step) === s)) {
        const e = Object.assign({ layer: r.layer, step: s, mine: true }, r.hit);
        if (r.id === 'bass') {                       // one bass note at a time: yours ends where the next begins, and the one before ends at yours
          const next = out.filter((x) => inRow(r, x) && x.step > s).reduce((m, x) => Math.min(m, x.step), 16); e.dur = Math.min(next - s, 3) * 0.9;
          out = out.map((x) => (inRow(r, x) && x.step < s && x.step + x.dur > s ? Object.assign({}, x, { dur: (s - x.step) * 0.9 }) : x));
        }
        out = out.concat(e);
      }
    }
    return out;
  }
  // ---------- your own notes (the Notes view) ----------
  // A note is one of the engine's own events. Its pitch is a place in the scale or in the chord (sd, cd, cds, voicing), never a
  // fixed key, so whatever you write stays in tune and follows the chords, a change of key and a mix with another song.
  // Your changes are kept per square, by the bar within its part: the second time round, a part often plays other music.
  // form: how the event says its pitch. lo..hi: the notes this instrument sounds good on (as written, before the song's key).
  const TUNED = [
    { id: 'bass', label: 'Bass', form: 'bass', lo: 28, hi: 51, one: true, dur: 1.8 },
    { id: 'sax', label: 'Sax', form: 'sd', oct: 0, lo: 53, hi: 84, one: true, dur: 1.8 },
    { id: 'keys', label: 'Keys', form: 'cds', lo: 43, hi: 96, dur: 1.6 },
    { id: 'pluck', label: 'Plucks', form: 'cd', oct: 1, lo: 60, hi: 96, one: true },
    { id: 'bells', label: 'Sparkles', form: 'sd', oct: 2, lo: 77, hi: 101, one: true },
    { id: 'guitar', label: 'Bell guitar', form: 'cds', lo: 40, hi: 79, dur: 2.2 },
    { id: 'strings', label: 'Strings', form: 'voicing', lo: 40, hi: 84, dur: 3.8 },
  ];
  const tunedOf = (id) => TUNED.find((d) => d.id === id), MAX_TONES = 5, MAX_EVENTS = 2, MAX_BARS = 32, MAX_DUR = 64;       // MAX_DUR: a held note may ring on over the next bars (4 at most)
  const SECTIONS = Array.from(new Set(C.makeSong(C.STYLE_IDS[0], 1).sections.map((s) => s.name)));
  const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi, round3 = (v) => Math.round(v * 1000) / 1000;
  function cleanNote(d, e) {
    if (!isBag(e) || !Number.isFinite(e.vel)) return null;
    const n = { vel: round3(clamp(e.vel, 0.05, 1.3)) };
    if (d.form === 'bass') { if (!whole(e.cd, 0, 6)) return null; n.cd = e.cd; n.up = e.up === true; }
    else if (d.form === 'sd' || d.form === 'cd') { if (!whole(e[d.form], -21, 28) || !whole(e.oct, -1, 3) || !whole(e[d.form] + 7 * e.oct, -14, 28)) return null; n[d.form] = e[d.form]; n.oct = e.oct; }
    else if (d.form === 'cds') { if (!Array.isArray(e.cds) || !e.cds.length || e.cds.length > MAX_TONES || !e.cds.every((x) => whole(x, -21, 28))) return null; n.cds = e.cds.slice(); if (d.id === 'guitar') n.up = e.up === true; }
    else { if (!Array.isArray(e.voicing) || !e.voicing.length || e.voicing.length > MAX_TONES || !e.voicing.every((v) => Array.isArray(v) && whole(v[0], -21, 28) && whole(v[1], -2, 2))) return null; n.voicing = e.voicing.map((v) => [v[0], v[1]]); }
    // The grand piano and the saw always need a length, also when Plucks play them: without one the note is silent.
    if (d.dur || Number.isFinite(e.dur) || e.tone === 'grand' || e.tone === 'saw') n.dur = Number.isFinite(e.dur) ? round3(clamp(e.dur, 0.25, MAX_DUR)) : d.dur || 1.8;
    for (const f of ['riff', 'solo', 'tune', 'under', 'soft']) if (e[f] === true) n[f] = true;
    if (e.tone === 'grand' || e.tone === 'saw') n.tone = e.tone;
    if (Number.isFinite(e.bright)) n.bright = round3(clamp(e.bright, 0, 1));
    return n;
  }
  const SQUARE = /^(\d{1,2}):(\d{1,2})$/;
  function cleanNotes(all) {
    const out = {};
    for (const d of TUNED) if (has(all, d.id) && isBag(all[d.id])) for (const sec of SECTIONS) if (has(all[d.id], sec) && isBag(all[d.id][sec])) for (const k of Object.keys(all[d.id][sec])) {
      const m = SQUARE.exec(k), list = all[d.id][sec][k]; if (!m || +m[1] >= MAX_BARS || +m[2] > 15 || !Array.isArray(list) || list.length > MAX_EVENTS) continue;
      const good = list.map((e) => cleanNote(d, e)); if (good.includes(null)) continue;       // a damaged square plays as made
      ((out[d.id] = out[d.id] || {})[sec] = out[d.id][sec] || {})[+m[1] + ':' + +m[2]] = good;
    }
    return out;
  }
  // Squares that stay as made: the bass of the Outro (the next song mixes in there), and in the two bright styles the empty
  // last beat before the Drop.
  const noteRests = (song, id, sec, into, s) => (id === 'bass' && sec.name === 'Outro') || (!!C.STYLES[song.styleId].tones && sec.name === 'Breakdown' && into === sec.bars - 1 && s >= 12);
  function withNotes(song, sec, into, ev) {
    let out = ev;
    for (const d of TUNED) {
      const mine = song.notes[d.id] && song.notes[d.id][sec.name]; if (!mine) continue;
      if (song.lift && (song.lift[d.id] || {})[sec.name]) out = out.filter((e) => e.layer !== d.id);
      const put = []; for (let s = 0; s < 16; s++) if (mine[into + ':' + s] && !noteRests(song, d.id, sec, into, s)) put.push(s); if (!put.length) continue;
      out = out.filter((e) => !(e.layer === d.id && put.includes(Math.floor(e.step))));
      for (const s of put) for (const e of mine[into + ':' + s]) out.push(Object.assign({ layer: d.id, step: s, mine: true }, e));
      if (!d.one || !d.dur) continue;                // one note at a time: each ends, at the latest, where the next begins
      const at = out.filter((e) => e.layer === d.id).map((e) => e.step).sort((a, b) => a - b);
      out = out.map((e) => { if (e.layer !== d.id) return e; const next = at.find((x) => x > e.step); return next !== undefined && e.step + e.dur > next ? Object.assign({}, e, { dur: (next - e.step) * 0.95 }) : e; });
    }
    return out;
  }

  // ---- reading and writing them, for the screen (js/song-notes.js). bar = the bar within the part, from 0.
  const partOf = (song, name) => song.sections.find((x) => x.name === name);
  const chordAt = (song, abs) => song.prog[Math.floor(abs / 2) % 4];
  const shift = (song, d) => (d.form === 'bass' ? 0 : C.keyCents(song.key) / 100);          // written note + shift = the piano key you hear
  function written(song, d, e, deg) { return C.notesOf(Object.assign({ layer: d.id }, e, { under: false }), song.key, song.mode, deg); }
  // The notes one instrument plays in one bar, as you would hear them: [{ step, n (which event on that square), tones: [piano keys], dur, vel, mine, e }]
  function notesIn(song, tweak, id, part, bar) {
    const d = tunedOf(id), sec = partOf(song, part), abs = sec.start + bar, deg = chordAt(song, abs), up = shift(song, d), count = {};
    return C.songEvents(tweak ? copyOf(song, tweak) : song, abs).filter((e) => e.layer === id).map((e) => { const s = Math.floor(e.step), n = count[s] || 0; count[s] = n + 1; return { step: s, n, tones: written(song, d, e, deg).map((m) => m + up), dur: e.dur || 1, vel: e.vel, mine: !!e.mine, e }; });
  }
  // The piano keys an instrument can be given in this song, low to high (all in the song's key).
  function rowsOf(song, id) { const d = tunedOf(id), up = shift(song, d), pcs = C.scalePitchClasses(song.key, song.mode), out = []; for (let m = d.lo; m <= d.hi; m++) if (pcs.includes((((m + up) % 12) + 12) % 12)) out.push(m + up); return out; }
  // The nearest of those to any piano key; a key far above or below comes back in the instrument's own octaves.
  function nearestRow(song, id, key) { const rows = rowsOf(song, id); let k = key; while (k > rows[rows.length - 1] + 1) k -= 12; while (k < rows[0] - 1) k += 12; return rows.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a)); }
  // Write a piano key into an event: which = which tone of a chord (its length = add one). Returns a new event, or null if it cannot.
  function setTone(song, id, part, bar, e, which, key) {
    const d = tunedOf(id), deg = chordAt(song, partOf(song, part).start + bar), want = key - shift(song, d), out = JSON.parse(JSON.stringify(e)), ok = (x) => written(song, d, x, deg);
    if (d.form === 'bass') { for (let cd = 0; cd < 7; cd++) for (const u of [false, true]) { out.cd = cd; out.up = u; if (ok(out)[0] === want) return out; } return null; }
    const list = d.form === 'voicing' ? out.voicing : d.form === 'cds' ? out.cds : null;
    if (list && which >= MAX_TONES) return null;
    if (list && ok(e).some((m, i) => m === want && i !== which)) return null;                // already in the chord
    for (let p = -21; p <= 28; p++) {
      if (d.form === 'voicing') list[which] = [p, 0]; else if (list) list[which] = p; else { out[d.form] = p; if (!Number.isInteger(out.oct)) out.oct = d.oct; if (!whole(p + 7 * out.oct, -14, 28)) continue; }
      if (ok(out)[list ? which : 0] === want) return out;
    }
    return null;
  }
  // A new note: it takes the voice, the loudness and the marks of its nearest neighbour, so it sounds like the same player.
  function newNote(song, tweak, id, part, bar, step, key) {
    const d = tunedOf(id), sec = partOf(song, part); let near = null;
    for (let k = 0; k < sec.bars && !near; k++) { const l = notesIn(song, tweak, id, part, (bar + k) % sec.bars); near = l.sort((a, b) => Math.abs(a.step - step) - Math.abs(b.step - step))[0] || null; }
    const tones = C.STYLES[song.styleId].tones, brk = part === 'Breakdown', drop = part === 'Drop', base = { vel: near ? near.vel : 0.8 }, tone = tones && tones[id] && tones[id][brk ? 0 : drop ? 2 : 1];
    if (near) for (const f of ['tone', 'bright', 'soft', 'solo', 'under']) if (near.e[f] !== undefined) base[f] = near.e[f];
    if (!near && tone) { base.tone = tone; if (tone === 'saw') { base.bright = drop ? 0.95 : 0.45; if (id === 'strings') base.soft = true; } }
    if (d.dur || base.tone) base.dur = Math.min(d.dur || (near && near.e.dur) || 1.8, 16 - step);
    if (d.form === 'cds') { base.cds = []; if (id === 'guitar') base.up = false; } else if (d.form === 'voicing') base.voicing = []; else if (d.form !== 'bass') base.oct = d.oct;
    return cleanNote(d, setTone(song, id, part, bar, base, 0, key));
  }
  // The same music? Compared as the song was made: same marks in the bar, and the same thing on the square.
  const marksOf = (l) => Array.from(new Set(l.map((x) => (x.e.solo ? 's' : x.e.riff ? 'r' : x.e.tune ? 't' : 'p') + (x.e.tone || '')))).sort().join();
  const squareOf = (l, s) => l.filter((x) => x.step === s).map((x) => [x.e.cd, x.e.sd, x.e.oct, x.e.up, x.e.cds, x.e.voicing, x.e.solo, x.e.riff, x.e.tune].map((v) => JSON.stringify(v)).join('/')).sort().join('|');
  const sameHere = (song, id, a, b, s) => { const x = notesIn(song, null, id, a[0], a[1]), y = notesIn(song, null, id, b[0], b[1]); return marksOf(x) === marksOf(y) && squareOf(x, s) === squareOf(y, s); };
  // Every other bar that plays the same thing as this square: in this part's later rounds, or in the song's other parts.
  function twins(song, id, part, bar, s, others) {
    const out = [], deg = chordAt(song, partOf(song, part).start + bar);
    for (const sec of song.sections) if (others ? sec.name !== part && sec.levels[id] > 0 : sec.name === part) for (let b = others ? bar % 8 : bar + 8; b < Math.min(sec.bars, MAX_BARS); b += 8) if (!noteRests(song, id, sec, b, s) && chordAt(song, sec.start + b) === deg && sameHere(song, id, [part, bar], [sec.name, b], s)) out.push([sec.name, b]);
    return out;
  }
  // Your own work is never written over by a repeat: a square is free if you have not touched it, or if it still says the same as this one.
  const mineAt = (t, id, part, bar, s) => { const l = ((t.notes[id] || {})[part] || {})[bar + ':' + s]; return l && JSON.stringify(l.map((e) => Object.assign({}, e, { bright: 0 }))); };
  const isFree = (t, id, from, to, s) => { const there = mineAt(t, id, to[0], to[1], s); return there === undefined || there === mineAt(t, id, from[0], from[1], s); };
  // Write one square into a saved version t (which it changes). events = null: back to as made. Notes from another part keep that part's brightness.
  function setSquare(song, t, id, part, bar, s, events) {
    const d = tunedOf(id), sec = partOf(song, part); if (!d || !sec || bar >= Math.min(sec.bars, MAX_BARS) || noteRests(song, id, sec, bar, s)) return false;
    const all = t.notes[id] = Object.assign({}, t.notes[id]), mine = all[part] = Object.assign({}, all[part]), k = bar + ':' + s;
    if (events === null) delete mine[k];
    else {
      const here = notesIn(song, null, id, part, bar)[0], good = events.slice(0, MAX_EVENTS).map((e) => cleanNote(d, here && here.e.bright !== undefined && e.bright !== undefined ? Object.assign({}, e, { bright: here.e.bright }) : e)); if (good.includes(null)) return false;
      mine[k] = good;
    }
    if (!Object.keys(mine).length) delete all[part]; if (!Object.keys(all).length) delete t.notes[id]; return true;
  }

  // What the grid shows for one section: per row 16 numbers, the share of its first 8 bars that hit there (0 to 1), as the
  // song is without your squares. Drum fills are left out: they come once in 8 bars.
  function gridOf(song, tweak, section) {
    const t = clean(tweak), copy = copyOf(song, { mine: t.mine, beats: t.beats }), sec = copy.sections.find((x) => x.name === section) || copy.sections[2], bars = Math.min(8, sec.bars), out = {};
    for (const r of GRID) out[r.id] = new Array(16).fill(0);
    for (let b = 0; b < bars; b++) { const ev = C.songEvents(copy, sec.start + b); for (const r of GRID) for (const s of new Set(ev.filter((e) => inRow(r, e) && !e.fill).map((e) => Math.floor(e.step)))) if (s >= 0 && s < 16) out[r.id][s] += 1 / bars; }
    return out;
  }

  // Which styles' beats are worth offering for one drum of a song: only those that land on different steps from the song's
  // own beat, and from the ones already in the list. (Afro and Amapiano shakers hit the same steps: nobody would hear a change.)
  function beatChoices(song, layer) {
    const s = song.asMade || song, g = s.sections[2], steps = (id) => {
      const x = id ? copyOf(s, { beats: { [layer]: id } }) : s, out = [];
      for (let b = g.start; b < g.start + 8; b++) out.push(C.songEvents(x, b).filter((e) => e.layer === layer).map((e) => e.step + (e.voice || '') + (e.hi ? 'h' : '')).sort().join());
      return out.join('|');
    };
    const seen = new Set([steps(null)]), out = [];
    for (const id of C.STYLE_IDS) if (id !== s.styleId) { const k = steps(id); if (!seen.has(k)) { seen.add(k); out.push(id); } }
    return out;
  }

  // ---------- added instruments ----------
  // The player has one set of added instruments, played over the song that is on now. They rest while two songs mix, so that
  // is when the old song's are taken out and the new song's put in: they are ready on its first bar.
  // Call sync on every message from the engine; it does nothing until something changed. Only add-ons put in here are touched.
  // drumsOnly: leave out the tuned ones (the phone's "You lead", where the band keeps only its drums).
  // restTone(layer): where that instrument's tone goes back to after a song with its own tone (the Mixer's tone dials); 0 without it.
  const held = new Map(); let last = {};
  const recipeOf = (x) => { const r = Object.assign({}, defOf(x.id).recipe, x.sound); if (x.sound.vibDepth > 0 && !(r.vibRate > 0)) r.vibRate = 5; return r; };
  // Tone and room belong to the instrument, not to one song's deck, so they change over at the same moment: as a mix starts.
  const shaped = { tones: new Set(), rooms: new Set() }; let lastToned = null, tonedFor = null;
  function syncTones(band, player, song, restTone) {
    const want = (song && song.toned) || null;
    if (tonedFor !== player) { tonedFor = player; lastToned = null; shaped.tones.clear(); shaped.rooms.clear(); }
    if (want === lastToned) return; lastToned = want;
    for (const [kind, fn, rest] of [['tones', 'setTone', restTone || (() => 0)], ['rooms', 'setRoom', () => 1]]) {
      const w = want ? want[kind] : {};
      for (const l of Array.from(shaped[kind])) if (!has(w, l)) { band[fn](l, rest(l)); shaped[kind].delete(l); }
      for (const l in w) { band[fn](l, w[l]); shaped[kind].add(l); }
    }
  }
  // The same for a song's own sax, bass and kick. Afterwards the band is back on the sound all songs share (js/my-sounds.js).
  // A sound that was rebuilt since (another print) is left out, as everywhere.
  let worn = new Set(), lastSounds = null, wornFor = null;
  function syncSounds(band, player, song) {
    const want = (song && song.sounds) || null; if (wornFor !== player) { wornFor = player; lastSounds = null; worn.clear(); }
    if (want === lastSounds || !band.setSongSound) return; lastSounds = want;
    const prints = want ? band.soundPrints() : {}, M = global.MySounds, shared = worn.size && M && M.inSongs() ? M.read((id) => band.soundPrints()[id]).tunes : {}, now = new Set();
    for (const l of SHAPED) {
      if (want && want[l] && want[l].print === prints[l]) { band.setSongSound(l, want[l].tune); now.add(l); }
      else if (worn.has(l)) band.setSongSound(l, shared[l] || {});
    }
    worn = now;
  }
  // The shared sounds were just changed or switched: put this song's own back on top at the next sync.
  const resound = () => { lastSounds = null; };
  function sync(band, player, drumsOnly, restTone) {
    const st = player.state, changing = st.B && (st.blending || st.cut || (st.wash && st.wash.done >= 0)), song = changing ? st.B : st.A;
    syncTones(band, player, song, restTone); syncSounds(band, player, song);
    const all = (song && song.added) || null;
    if (last.player === player && last.all === all && last.drumsOnly === !!drumsOnly) return;
    if (last.player !== player) held.clear();
    last = { player, all, drumsOnly: !!drumsOnly };
    const want = (all || []).filter((x) => !drumsOnly || defOf(x.id).kind === 'drum');
    for (const id of Array.from(held.keys())) if (!want.some((x) => x.id === id)) { player.removeExtra(held.get(id)); held.delete(id); }
    for (const x of want) {
      const recipe = recipeOf(x);
      if (held.has(x.id)) band.setExtra(held.get(x.id), recipe);
      else { const id = player.addExtra(Object.assign({}, defOf(x.id), { recipe })); if (!id) continue; held.set(x.id, id); }
      band.setExtraFader(held.get(x.id), x.vol);
    }
  }

  const api = { KEY, LOW, BEATS, SHAPED, SOUND_FIELDS, RHYTHMS, rhythmChoices, resound, LAYERS, WAVES, RANGE, MAX_LEVEL, START_VOL, clean, isPlain, readAll, writeAll, shape, copyOf, version, recipeOf, beatChoices, GRID, gridOf, gridRests, TUNED, SECTIONS, MAX_TONES, MAX_DUR, MAX_EVENTS, notesIn, rowsOf, nearestRow, setTone, newNote, twins, isFree, setSquare, noteRests, sync, codeOf };
  global.SongTweaks = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
