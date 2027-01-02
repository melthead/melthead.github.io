// my-stuff.js — everything you saved in this browser, in one place: your list of saved songs, and the backup file.
//
// Why: there is no server, so what you save lives in one browser at one address. Two windows of the Mixer used to write
// over each other's songs, a full browser lost a save without a word, and a phone could never get what the computer had.
//
// ---- THE CONTRACT ----
//   MyStuff.songs.list()          your saved songs, newest first, read fresh every time (another window may have saved one)
//   MyStuff.songs.add(entry)      { ok, list }   ok = false: the browser refused; the song is kept until the page closes
//   MyStuff.songs.remove(entry)   { ok, list, at }   at = where it was, for undo
//   MyStuff.songs.putBack(entry, at)
//   MyStuff.pack()                the backup, as text        MyStuff.count()   how many things it holds
//   MyStuff.open(text)            { ok, message, adds, clashes }   looks at a backup and changes nothing yet
//   MyStuff.load(opened, useFile) { ok, message }   adds what is missing; where both have something different, useFile decides
//   MyStuff.undoLoad()            takes the last load back (until the page closes): 'all', 'some' or false. Some: a list you
//                                 changed since the load is left alone, so nothing you did after it is lost
//   MyStuff.protect()             asks the browser not to clear what this site saved, to make room for others
// The kid page's diary (kids.log) is never in the file: it is about a child, and it stays on the device.
// A backup may be old, damaged or made by a stranger, so only known names and shapes are taken from it.
(function (global) {
  'use strict';
  const SONGS = 'afroMixer.saved', isBag = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const CODE = /^[a-z]{1,20}-\d{1,9}$/, has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const raw = (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } };
  const read = (key) => { try { return JSON.parse(raw(key)); } catch (e) { return null; } };
  const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
  const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : isBag(x) ? Object.keys(x).sort().reduce((o, k) => { o[k] = sorted(x[k]); return o; }, {}) : x);

  // ---------- your saved songs ----------
  const idOf = (s) => [s.styleId, s.seed, s.key, s.bpm].join('|');
  // An entry must be a real song. With the composer on the page, missing words are filled in from the song itself.
  function cleanSong(s) {
    if (!isBag(s) || typeof s.styleId !== 'string' || !CODE.test(s.styleId + '-' + s.seed)) return null;
    const C = global.Composer; let made = null;
    if (C) { if (!has(C.STYLES, s.styleId)) return null; made = C.makeSong(s.styleId, +s.seed); }
    const key = Number.isInteger(s.key) && s.key >= 0 && s.key < 12 ? s.key : made ? made.key : 0, bpm = Number.isFinite(s.bpm) && s.bpm >= 60 && s.bpm <= 200 ? s.bpm : made ? Math.round(made.bpm) : 120;
    const word = (w, other) => (typeof w === 'string' && w ? w.replace(/[<>]/g, '').slice(0, 80) : other || '');
    return { styleId: s.styleId, seed: +s.seed, name: word(s.name, made && made.name), style: word(s.style, made && made.style), key, bpm };
  }
  const cleanSongs = (l) => (Array.isArray(l) ? l.map(cleanSong).filter(Boolean) : []);
  // While the browser refuses to keep something, what you did waits here and is done again on top of what is saved now, so
  // a song another window saved in the meantime is never lost.
  let waiting = [];
  const list = () => waiting.reduce((l, change) => change(l), cleanSongs(read(SONGS)));
  function keep(change) {
    const l = change(list());
    try { localStorage.setItem(SONGS, JSON.stringify(l)); waiting = []; protect(); return { ok: true, list: l }; } catch (e) { waiting.push(change); return { ok: false, list: l }; }
  }
  const put = (s, at) => (l) => { if (!l.some((x) => idOf(x) === idOf(s))) l.splice(Math.max(0, at), 0, s); return l; };
  const songs = {
    list,
    add(s) { return keep(put(s, 0)); },
    remove(s) { const at = list().findIndex((x) => idOf(x) === idOf(s)); return Object.assign(keep((l) => l.filter((x) => idOf(x) !== idOf(s))), { at }); },
    putBack(s, at) { return keep(put(s, at)); },
  };
  let asked = false;
  function protect() { if (asked) return; asked = true; try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* an old browser: nothing to ask */ } }

  // ---------- the backup file ----------
  // Two kinds. bag: many things under one name (by song code, or by sound); they are joined one by one.
  // one: a single setting, taken or left whole.
  const bagOf = (good) => (x) => { const out = {}; if (isBag(x)) for (const k of Object.keys(x)) if (good(k, x[k])) out[k] = x[k]; return out; };
  const byCode = bagOf((k, v) => CODE.test(k) && isBag(v)), SOUND = ['piano', 'sax', 'bass', 'kick'];
  const KINDS = [
    { key: 'afroMixer.sounds', kind: 'bag', word: ['instrument sound', 'instrument sounds'], clean: bagOf((k, v) => SOUND.includes(k) && isBag(v) && isBag(v.tune)) },
    { key: 'songRoom.tweaks', kind: 'bag', word: ['song you changed', 'songs you changed'], clean: byCode },
    { key: 'songRoom.notes', kind: 'bag', word: ['song note', 'song notes'], clean: byCode },
    { key: 'songDesk.v1', kind: 'bag', word: ['song with your marks', 'songs with your marks'], clean: byCode },        // js/song-desk.js
    { key: 'drumKnobs.v1', kind: 'one', word: ['drum', 'drums'] },
    { key: 'mixTuner.v1', kind: 'one', word: ['Mix tuner setting', 'Mix tuner settings'] },
    { key: 'showMap.v1', kind: 'one', word: ['light show setup', 'light show setups'] },
    { key: 'taste.v1', kind: 'one', word: ['Taste test', 'Taste tests'] },            // its page checks what is inside when it reads it
    { key: 'afroMixer.feel', kind: 'one', word: ['Feel setting', 'Feel settings'] },
  ];
  const TASTE = 'djDeck.taste', SPARE = 'songRoom.tweaks.spare';      // SPARE: a second copy of the Beat and Notes changes, see js/song-tweaks.js
  function cleanTaste(t) {
    const out = { likes: {}, nots: {} }; if (!isBag(t)) return out;
    for (const f of ['likes', 'nots']) for (const [c, s] of Object.entries(byCode(t[f]))) {
      const x = Object.assign({}, s); for (const w of ['name', 'style']) if (typeof x[w] === 'string') x[w] = x[w].replace(/[<>]/g, '').slice(0, 80); out[f][c] = x;
    }
    return out;
  }
  const withSpare = (t, spare) => { const out = byCode(t), s = byCode(spare); for (const c in s) for (const f of ['grid', 'notes']) if (isBag(s[c][f]) && !(out[c] && has(out[c], f))) out[c] = Object.assign({}, out[c], { [f]: s[c][f] }); return out; };
  // Everything here, in one shape: what the file holds, and what a file is compared with.
  function gather(get) {
    const d = { songs: cleanSongs(get(SONGS)), taste: cleanTaste(get(TASTE)) };
    for (const k of KINDS) { const v = get(k.key); d[k.key] = k.key === 'songRoom.tweaks' ? withSpare(v, get(SPARE)) : k.kind === 'bag' ? k.clean(v) : isBag(v) ? v : null; }
    return d;
  }
  const size = (d) => d.songs.length + Object.keys(d.taste.likes).length + Object.keys(d.taste.nots).length + KINDS.reduce((n, k) => n + (k.kind === 'bag' ? Object.keys(d[k.key]).length : d[k.key] ? 1 : 0), 0);
  const count = () => size(gather(read));
  function pack() {
    const d = gather(read), data = { [SONGS]: d.songs, [TASTE]: d.taste }; for (const k of KINDS) if (d[k.key]) data[k.key] = d[k.key];
    return JSON.stringify({ app: 'melthead', version: 1, made: new Date().toISOString(), data }, null, 1);
  }
  const some = (n, [one, many]) => n + ' ' + (n === 1 ? one : many);

  function open(text) {
    let f = null; try { f = JSON.parse(text); } catch (e) { f = null; }
    if (!isBag(f) || f.app !== 'melthead' || !isBag(f.data)) return { ok: false, message: 'This is not a Melthead backup file. Nothing was changed.' };
    if (f.version !== 1) return { ok: false, message: 'This file was made by a newer Melthead. Reload this page, then try again. Nothing was changed.' };
    const file = gather((key) => (has(f.data, key) ? f.data[key] : null)), here = gather(read), adds = [], clashes = [];
    if (!size(file)) return { ok: false, message: 'This file has nothing in it to load. Nothing was changed.' };
    const add = (n, word) => { if (n) adds.push(some(n, word)); }, clash = (n, word) => { if (n) clashes.push(some(n, word)); };
    const mine = new Set(here.songs.map(idOf)); add(file.songs.filter((s) => !mine.has(idOf(s))).length, ['saved song', 'saved songs']);
    const T = here.taste, other = { likes: 'nots', nots: 'likes' }, news = (f2) => Object.keys(file.taste[f2]).filter((c) => !T[f2][c]);
    add(news('likes').filter((c) => !T.nots[c]).length, ['loved song', 'loved songs']); add(news('nots').filter((c) => !T.likes[c]).length, ['"Not this"', '"Not this"']);
    clash(['likes', 'nots'].reduce((n, f2) => n + news(f2).filter((c) => T[other[f2]][c]).length, 0), ['song judged the other way', 'songs judged the other way']);
    for (const k of KINDS) {
      const a = here[k.key], b = file[k.key];
      if (k.kind === 'bag') { const ks = Object.keys(b); add(ks.filter((x) => !has(a, x)).length, k.word); clash(ks.filter((x) => has(a, x) && !same(a[x], b[x])).length, k.word); }
      else if (b) { if (!a) add(1, k.word); else if (!same(a, b)) clash(1, k.word); }
    }
    return { ok: true, message: '', adds, clashes, file };
  }

  let before = null;
  const ALL = [SONGS, TASTE, SPARE].concat(KINDS.map((k) => k.key));
  function putAll(values) { for (const key of Object.keys(values)) { if (values[key] === null) localStorage.removeItem(key); else localStorage.setItem(key, values[key]); } }
  function load(opened, useFile) {
    if (!opened || !opened.ok) return { ok: false, message: 'Nothing was changed.' };
    const here = gather(read), file = opened.file, out = {}, was = {}; for (const key of ALL) was[key] = raw(key);       // read again: another window may have saved since
    const mine = new Set(here.songs.map(idOf)); out[SONGS] = here.songs.concat(file.songs.filter((s) => !mine.has(idOf(s))));
    const t = { likes: Object.assign({}, here.taste.likes), nots: Object.assign({}, here.taste.nots) };
    for (const [f, o] of [['likes', 'nots'], ['nots', 'likes']]) for (const c of Object.keys(file.taste[f])) if (!t[f][c] && (useFile || !here.taste[o][c])) { t[f][c] = file.taste[f][c]; if (here.taste[o][c]) delete t[o][c]; }
    out[TASTE] = t;
    for (const k of KINDS) {
      const a = here[k.key], b = file[k.key];
      if (k.kind === 'bag') out[k.key] = useFile ? Object.assign({}, a, b) : Object.assign({}, b, a); else if (b && (useFile || !a)) out[k.key] = b;
    }
    const put = {}; for (const key of Object.keys(out)) put[key] = JSON.stringify(out[key]);
    const spare = {}, tw = out['songRoom.tweaks']; for (const c of Object.keys(tw)) if (tw[c].grid || tw[c].notes) spare[c] = { grid: tw[c].grid || {}, notes: tw[c].notes || {} };
    put[SPARE] = JSON.stringify(spare);
    try { putAll(put); } catch (e) {
      try { putAll(was); } catch (e2) { /* it fitted a moment ago */ }
      return { ok: false, message: 'The browser has no room to keep this. Nothing was changed.' };
    }
    before = { was, put }; protect(); return { ok: true, message: 'Loaded.' };
  }
  function undoLoad() {
    if (!before) return false;
    const back = {}, keys = Object.keys(before.put); for (const key of keys) if (raw(key) === before.put[key]) back[key] = before.was[key];
    // The Beat and Notes copy goes with the songs you changed, never alone.
    if (!has(back, 'songRoom.tweaks') || !has(back, SPARE)) { delete back['songRoom.tweaks']; delete back[SPARE]; }
    try { putAll(back); } catch (e) { return false; }
    before = null; return Object.keys(back).length === keys.length ? 'all' : 'some';
  }

  global.MyStuff = { songs, pack, count, open, load, undoLoad, protect };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.MyStuff;
})(typeof window !== 'undefined' ? window : globalThis);
