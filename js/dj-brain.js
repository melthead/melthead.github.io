// dj-brain.js — the DJ's memory and taste. No screen and no sound in here: only lists and plain functions.
//
// Why it is its own file: the DJ deck (design/dj-deck.js) first worked out how to choose a next song. The phone
// app needs the same choices, and a check needs to prove them without opening a browser. So the logic lives here
// once, and runs both in the page (window.DJBrain) and in node (require('./js/dj-brain.js')).
//
// What it keeps:
//   - the song folder: 10 made-up songs per style, 3 in the newest two (fixed seeds, so the list is the same on every visit) plus the
//     songs saved on the main page (browser storage 'afroMixer.saved');
//   - your taste: "Love it" and "Not this", stored under 'djDeck.taste', the SAME place the DJ deck uses, so a
//     song you loved there is loved here too;
//   - what has played, in order (this visit only).
// What it works out:
//   energy(song)            1 (calm) to 10 (peak time)
//   picks(current, exclude) four ideas with a plain reason each: same vibe, lifts it, a breather, because you loved
//   next(current, exclude)  the song auto-mix plays next (the "same vibe" idea)
//   step(current, +1 | -1)  one rung more upbeat or calmer
// The rules that never bend: a "Not this" song is never offered, and the song that is playing is never offered.
//
// Use:  const brain = DJBrain.create({ Composer, Extras, storage, random });   (every part is optional in a page)
(function (global) {
  'use strict';
  const SAVE_KEY = 'afroMixer.saved', TASTE_KEY = 'djDeck.taste';
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  function create(opts) {
    opts = opts || {};
    const C = opts.Composer || global.Composer, X = opts.Extras || global.Extras || null;
    if (!C) throw new Error('DJBrain needs the Composer (js/composer.js) loaded first');
    const random = opts.random || Math.random;
    // Storage can be missing (node) or refuse (private browsing). Every read and write is allowed to fail quietly:
    // the DJ then simply forgets when the page closes.
    let storage = opts.storage;
    if (storage === undefined) { try { storage = global.localStorage; } catch (e) { storage = null; } }
    const read = (key, fallback) => { try { const v = storage && storage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } };
    const write = (key, value) => { try { if (storage) storage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } };

    const code = (s) => s.styleId + '-' + s.seed;
    // Your version of a song (the Song Room, js/song-tweaks.js), or the song as it was made. For handing a song to the
    // player; everything else in here (folder, energy, ideas) works on songs as made.
    const T = opts.Tweaks || global.SongTweaks || null;
    // A song you did not touch by hand comes in your taste, if the Taste test has settled anything (js/taste.js, a page that loads it).
    const Taste = opts.Taste || global.Taste || null;
    const mine = (s) => { try { const v = T && s ? T.version(s, storage) : s; return Taste && v && v === (s.asMade || s) ? Taste.version(v, storage) : v; } catch (e) { return s; } };
    const newSeed = () => 1 + Math.floor(random() * 99999);

    // ---------- the folder ----------
    const folder = [];
    C.STYLE_IDS.forEach((id, si) => { for (const seed of C.STYLES[id].folder || Array.from({ length: 10 }, (x, i) => 1000 + si * 211 + i * 37)) folder.push({ song: C.makeSong(id, seed), from: 'made' }); });   // a style can name its own folder songs (js/composer.js `folder`)
    // What is in the browser's storage may have been written by an older page, another page, or by hand. Anything
    // that is not a list of songs is treated as "nothing saved", and any entry that is not a song is skipped:
    // bad stored data must never stop the page from opening.
    const isBag = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    const knownStyle = (id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(C.STYLES, id);
    const savedList = read(SAVE_KEY, []);
    for (const s of Array.isArray(savedList) ? savedList : []) {
      if (!isBag(s) || !knownStyle(s.styleId) || !Number.isFinite(s.seed)) continue;
      let song = null; try { song = C.makeSong(s.styleId, s.seed); } catch (e) { song = null; }
      if (!song) continue;
      if (Number.isInteger(s.key) && s.key >= 0 && s.key < 12) song.key = s.key;   // as the main page does: the saved key and tempo
      if (Number.isFinite(s.bpm) && s.bpm > 0) song.bpm = s.bpm;
      folder.unshift({ song, from: 'saved' });
    }

    // ---------- energy ----------
    // Extras.energy when that file is loaded; otherwise the same simple ladder the DJ deck falls back to.
    const energyCache = {};
    function energy(s) {
      if (s.asMade) s = Object.assign({}, s.asMade, { bpm: s.bpm });        // your version of a song has the energy it was made with
      const k = code(s) + '@' + Math.round(s.bpm);
      if (energyCache[k] === undefined) {
        let e = null;
        if (X && typeof X.energy === 'function') { try { e = X.energy(s); } catch (err) { e = null; } }
        if (e === null) {
          const base = { late: 3, deep: 4, amapiano: 5, pianohouse: 6, afro: 7, progressive: 8, club: 8 }[s.styleId] || 5, S = C.STYLES[s.styleId];
          e = clamp(base + Math.round((s.bpm - S.bpm[0]) / Math.max(1, S.bpm[1] - S.bpm[0])), 1, 10);
        }
        energyCache[k] = e;
      }
      return energyCache[k];
    }

    // ---------- taste ----------
    let taste = { likes: {}, nots: {} };
    // Only whole entries are kept: an entry that is not a set of facts about a song (null, a number, a word), or
    // that cannot be turned back into a song, is dropped.
    function cleanBag(bag) {
      const out = {};
      if (!isBag(bag)) return out;
      for (const c of Object.keys(bag)) {
        let ok = false; try { ok = isBag(bag[c]) && !!songOf(c, bag[c]); } catch (e) { ok = false; }
        if (ok) out[c] = bag[c];
      }
      return out;
    }
    function loadTaste() {
      const t = read(TASTE_KEY, {});
      taste = { likes: cleanBag(isBag(t) ? t.likes : null), nots: cleanBag(isBag(t) ? t.nots : null) };
    }
    loadTaste();
    // Another window may have judged a song since this one read the list, so every change starts from what is saved now.
    // Not when the browser refused the last save: then the list in here is the only one there is.
    let kept = true;
    const saveTaste = () => { kept = write(TASTE_KEY, taste); return kept; };
    const freshen = () => { let there = null; try { there = kept && storage ? storage.getItem(TASTE_KEY) : null; } catch (e) { there = null; } if (there) loadTaste(); };
    // What is remembered about a loved or banned song. The DJ deck stores name, style, tempo and energy; seed and
    // key are added so the phone app can rebuild the very same song for its LOVED list.
    const entry = (s) => ({ name: s.name, styleId: s.styleId, style: s.style, bpm: Math.round(s.bpm), energy: energy(s), seed: s.seed, key: s.key });
    // Turn a remembered entry back into a song. Old entries (written by the DJ deck) have no seed: it is read from the code.
    function songOf(c, e) {
      const cut = c.lastIndexOf('-'), styleId = (e && e.styleId) || c.slice(0, cut), seed = e && e.seed !== undefined ? e.seed : parseInt(c.slice(cut + 1), 10);
      if (!knownStyle(styleId) || !Number.isFinite(seed)) return null;
      const inFolder = folder.find((f) => code(f.song) === c); if (inFolder) return inFolder.song;
      const song = C.makeSong(styleId, seed); if (e && Number.isFinite(e.bpm) && e.bpm > 0) song.bpm = e.bpm; if (e && Number.isInteger(e.key) && e.key >= 0 && e.key < 12) song.key = e.key;
      return song;
    }
    const isLoved = (s) => !!(s && taste.likes[code(s)]);
    const isNot = (s) => !!(s && taste.nots[code(s)]);
    // Love it: on, off, or (with no second argument) flip. Loving a song lifts its "Not this".
    function love(s, on) {
      freshen();
      const c = code(s), want = on === undefined ? !taste.likes[c] : !!on;
      if (want) { taste.likes[c] = entry(s); delete taste.nots[c]; } else delete taste.likes[c];
      saveTaste(); return want;
    }
    function notThis(s) { freshen(); const c = code(s); taste.nots[c] = entry(s); delete taste.likes[c]; saveTaste(); }
    function forgive(s) { freshen(); if (s) delete taste.nots[code(s)]; else taste.nots = {}; saveTaste(); }   // no song given: bring them all back
    const listOf = (bag) => Object.keys(bag).map((c) => ({ code: c, name: bag[c].name, style: bag[c].style, song: songOf(c, bag[c]) })).map((x) => (x.song && typeof x.name !== 'string' ? Object.assign(x, { name: x.song.name, style: x.song.style }) : x)).filter((x) => x.song).reverse();   // newest first
    const loved = () => listOf(taste.likes);
    const banned = () => listOf(taste.nots);

    // ---------- suggestions ----------
    function likedStats() {
      const st = { styles: {}, bpm: 0, n: 0, byStyle: {} };
      for (const c in taste.likes) { const l = taste.likes[c]; st.styles[l.styleId] = (st.styles[l.styleId] || 0) + 1; st.bpm += Number.isFinite(l.bpm) ? l.bpm : songOf(c, l).bpm; st.n++; st.byStyle[l.styleId] = l; }
      if (st.n) st.bpm /= st.n;
      return st;
    }
    // Everything the DJ may choose from: the folder, plus loved songs that were made outside it (a style chip, Surprise me).
    function pool() {
      const out = folder.map((f) => f.song), have = new Set(out.map(code));
      for (const c in taste.likes) if (!have.has(c)) { const s = songOf(c, taste.likes[c]); if (s) { out.push(s); have.add(c); } }
      return out;
    }
    const asSet = (exclude) => { const ex = new Set(); if (exclude) for (const x of exclude) ex.add(typeof x === 'string' ? x : code(x)); return ex; };
    const change = (from, to) => (to > from ? 'more energy (' + from + ' → ' + to + ')' : to < from ? 'calmer (' + from + ' → ' + to + ')' : 'same energy');

    // One idea of one kind. Scoring is the DJ deck's: close in energy (or two steps up / down), a bonus for styles
    // and songs you loved, and a little chance so it is not the same list every time.
    //   'same'  close in energy, same style favoured      'lift'   more energy than now
    //   'cool'  less energy than now                       'loved'  a song or style you loved, wherever its energy is
    //   'fresh' a different style from now (used when you have not loved anything yet)
    function pickFor(kind, a, ex) {
      const ea = energy(a), likes = likedStats(); let lean = {}; try { if (Taste) lean = Taste.lean(storage); } catch (e) { lean = {}; }     // styles you picked blind in the Taste test
      let best = null;
      for (const s of pool()) {
        const c = code(s), e = energy(s);
        // Two different songs can share a name (the folder has 7 such pairs): never offer one that reads the same as now.
        if (taste.nots[c] || ex.has(c) || c === code(a) || s.name === a.name) continue;
        const tasteBonus = Math.min(2, (likes.styles[s.styleId] || 0) * 0.7) + (taste.likes[c] ? 0.8 : 0) + (likes.n && Math.abs(s.bpm - likes.bpm) <= 3 ? 0.3 : 0);
        let base;
        if (kind === 'same') base = -Math.abs(e - ea) + (s.styleId === a.styleId ? 1.5 : 0);
        else if (kind === 'lift') { if (e <= ea) continue; base = -Math.abs(e - (ea + 2)); }
        else if (kind === 'cool') { if (e >= ea) continue; base = -Math.abs(e - (ea - 2)); }
        else if (kind === 'loved') { if (tasteBonus < 0.7) continue; base = (taste.likes[c] ? 1.5 : 0) - Math.abs(e - ea) * 0.2; }
        else { if (s.styleId === a.styleId) continue; base = -Math.abs(e - ea) * 0.3; }
        const score = base + tasteBonus + (lean[s.styleId] || 0) + random() * 0.6;
        if (!best || score > best.score) best = { song: s, score, tasteBonus, e };
      }
      if (!best) return null;
      const S = best.song;
      const why = kind === 'same' ? 'Same feel: ' + S.style + ', energy ' + best.e + ' (now ' + ea + ').'
        : kind === 'lift' ? 'Lifts the room: energy ' + ea + ' → ' + best.e + '.'
        : kind === 'cool' ? 'A breather: energy ' + ea + ' → ' + best.e + '.'
        : kind === 'loved' ? S.style + ', energy ' + best.e + '.'
        : 'Something different: ' + S.style + ', energy ' + best.e + '.';
      const liked = best.tasteBonus >= 0.7 && (taste.likes[code(S)] || likes.byStyle[S.styleId]);
      return { song: S, energy: best.e, liked: liked ? liked.name : null,
        why: !liked ? why : taste.likes[code(S)] ? 'You loved this one. ' + why : 'Because you loved "' + liked.name + '". ' + why };
    }

    // The four ideas for the Songs tab, never two the same. When the folder has nothing with more (or less) energy,
    // the row is still filled, and its reason says so.
    function picks(current, exclude) {
      const ex = asSet(exclude); ex.add(code(current));
      const out = [];
      const add = (kind, label, p) => { if (p) { ex.add(code(p.song)); out.push({ kind, label, song: p.song, why: (p.note ? p.note + ' ' : '') + p.why, note: p.note || '', energy: p.energy, liked: p.liked }); } };
      add('same', 'Same vibe', pickFor('same', current, ex));
      let p = pickFor('cool', current, ex);
      if (!p) { p = pickFor('same', current, ex); if (p) p.note = 'Nothing in the folder is calmer than this.'; }
      add('breather', 'A breather', p);
      p = pickFor('lift', current, ex);
      if (!p) { p = pickFor('same', current, ex); if (p) p.note = 'Nothing in the folder has more energy than this.'; }
      add('lift', 'Lifts it', p);
      p = pickFor('loved', current, ex);
      if (p) add('loved', 'Because you loved', p); else add('fresh', 'Something different', pickFor('fresh', current, ex) || pickFor('same', current, ex));
      return out;
    }

    // What auto-mix plays next: the "same vibe" idea. If every song in the folder is banned or excluded, a brand-new
    // song in the same style is made, so the music never runs out.
    function next(current, exclude) {
      const ex = asSet(exclude); ex.add(code(current));
      const p = pickFor('same', current, ex);
      if (p) return { song: p.song, why: p.why };
      let s = C.makeSong(current.styleId, newSeed());
      for (let i = 0; i < 20 && s.name === current.name; i++) s = C.makeSong(current.styleId, newSeed());   // not the same name as now
      return { song: s, why: 'A new song in the same style: ' + s.style + '.' };
    }

    // One rung more upbeat (+1) or calmer (-1). Extras.step when it is loaded; otherwise the DJ deck's fallback ladder.
    function step(current, dir) {
      dir = dir < 0 ? -1 : 1;
      let r = null;
      if (X && typeof X.step === 'function') { try { r = X.step(current, dir, { seed: newSeed() }); } catch (e) { r = null; } }
      if (!r) {
        const ladder = ['late', 'deep', 'amapiano', 'pianohouse', 'afro', 'progressive', 'club'], i = Math.max(0, ladder.indexOf(current.styleId)) + dir, word = dir > 0 ? 'More upbeat: ' : 'Calmer: ';
        if (i < 0 || i >= ladder.length) { const bpm = clamp(Math.round(current.bpm) + 2 * dir, 100, 132); r = { styleId: current.styleId, seed: newSeed(), bpm, why: word + current.style + ', ' + bpm + ' (already the end of the ladder, so the tempo moves)' }; }
        else { const seed = newSeed(), s = C.makeSong(ladder[i], seed); r = { styleId: ladder[i], seed, bpm: s.bpm, why: word + s.style + ', ' + s.bpm }; }
      }
      const song = C.makeSong(r.styleId, r.seed); song.bpm = r.bpm;
      return { song, why: r.why };
    }

    // A fresh song of one style (the style chips), and a fresh song of any style (Surprise me).
    const ofStyle = (styleId) => C.makeSong(styleId, newSeed());
    function surprise(current) {
      const ids = C.STYLE_IDS.filter((id) => !current || id !== current.styleId);
      return C.makeSong(ids[Math.floor(random() * ids.length)] || C.STYLE_IDS[0], newSeed());
    }
    // The first song of a visit: Afro house from the folder, unless you banned all ten.
    function opener() {
      const ok = folder.filter((f) => !taste.nots[code(f.song)]), afro = ok.filter((f) => f.song.styleId === 'afro'), from = afro.length ? afro : ok;
      return from.length ? from[Math.floor(random() * from.length)].song : C.makeSong('afro', newSeed());
    }
    // One short line for the "up next" card: the style, and what it does to the energy.
    const reason = (current, nextSong) => nextSong.style + ' · ' + change(energy(current), energy(nextSong));

    // ---------- what has played ----------
    const played = [];                                   // oldest first
    function notePlayed(s) { if (!s) return; if (played.length && code(played[played.length - 1]) === code(s)) return; played.push(s); if (played.length > 50) played.shift(); }
    const history = () => played.slice().reverse();      // newest first

    return { folder, code, mine, energy, entry, songOf,
      isLoved, isNot, love, notThis, forgive, loved, banned, reloadTaste: loadTaste,
      exportTaste: () => JSON.stringify(taste), importTaste(json) { let t = null; try { t = JSON.parse(json); } catch (e) { t = null; } taste = { likes: cleanBag(isBag(t) ? t.likes : null), nots: cleanBag(isBag(t) ? t.nots : null) }; saveTaste(); },
      picks, next, step, ofStyle, surprise, opener, reason, notePlayed, history, newSeed };
  }

  const api = { create, SAVE_KEY, TASTE_KEY };
  global.DJBrain = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
