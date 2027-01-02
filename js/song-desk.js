// song-desk.js — one song at a time, full screen: listen and mark, then fix. Opens over the Song Room at songs.html#desk.
//
// Why it is shaped like this (listener and reviewer, 2026-12-30): 70 songs is too many to tune one after the other. So there are two
// screens. LISTEN: the song plays, you hit a pad when something grabs you, say why, judge, next. FIX: only the songs you love, with
// the picture of the MiniLab. Judging and playing are two different heads, so the pads mean one thing on each screen.
//
//   LISTEN   pads 1-4 mark this moment · pads 5-7 judge the song · pad 8 next song
//            big dial: turn = hear one instrument alone, click = "that one" (with nothing alone: pause and play)
//   FIX      sliders and dials shape the instrument you picked, in this song only · pads play drums · keys play that instrument
//            big dial: turn = next instrument, click = before / after
//            play the keys over the song: what you play is kept, and the good parts can go in this song (js/jams.js)
//   The box for your words always has the cursor, so you can dictate at any moment. What you say goes to the mark you just made.
//
// Saved in 'songDesk.v1' by song code: { t, marks: [{ id, t, part, bar, cue, layer, words }] }, and 'songDesk.at' = where you stopped.
// Love it / OK / Not this and a note on the whole song are the Song Room's own; a changed sound is part of "My version".
//
//   const desk = SongDesk.create({ room, box })     room = window.SongRoom, box = the empty element it fills
//   desk.pad(n, vel), desk.control(cc, v)           a pad or a dial of the keyboard; true = used here
//   SongDesk.words(code)                            your marks on a song, as lines for Copy for Claude
(function (global) {
  'use strict';
  const KEY = 'songDesk.v1', AT = 'songDesk.at', MAX = 40, WORDS = 1500, NOTE = 600, LATE = 2500;       // LATE: dictated words can arrive this long after you said them
  // The four moments. Change a word here and it changes everywhere (the id is what is saved).
  const CUES = [{ id: 'love', name: 'Love this' }, { id: 'kill', name: 'Killing me' }, { id: 'much', name: 'Too much' }, { id: 'spot', name: 'Wrong spot' }], WANT = { id: 'want', name: 'Change it' };       // WANT: said on the Fix screen, about the instrument you picked
  const VERDICTS = [{ id: 'love', name: 'Love it' }, { id: 'ok', name: 'OK' }, { id: 'not', name: 'Not this' }];
  // What a listener calls the instruments. One clear match in your words picks it, when you did not point at one.
  const CALLED = { kick: /\bkicks?\b/i, bass: /\b(bass|base)\b/i, sax: /\b(sax|saxophone|axe)\b/i, bells: /\b(sparkles?|bells?|dings?)\b/i, keys: /\b(piano|keys|stabs?|jabs?|chords?)\b/i, pluck: /\b(plucks?|plucked)\b/i,
    guitar: /\bguitars?\b/i, strings: /\b(strings?|violins?)\b/i, clap: /\bclaps?\b/i, shaker: /\bshakers?\b/i, hats: /\b(hi-?hats?|high hats?|hats?)\b/i, drums: /\b(drums?|congas?|percussion)\b/i };
  const SLIDERS = [82, 83, 85, 17], DIALS = [74, 71, 76, 77, 93, 18, 19, 16];
  // The same places as on the Mixer's Tune page (js/app.js, TUNERS).
  const SHAPE = { 82: ['bright', 'Brightness', 'dark', 'bright'], 83: ['body', 'Body', 'thin', 'full'], 85: ['loud', 'Loudness', 'quiet', 'loud'], 17: ['start', 'Start', 'soft', 'sharp'] };
  const KICK = { 17: ['pump', 'Bounce', 'steady', 'bouncy'], 74: ['length', 'Length', 'short', 'long'], 71: ['fall', 'Drop', 'flat', 'big fall'], 76: ['pitch', 'Pitch', 'low', 'high'], 77: ['knock', 'Knock', 'round', 'hard'], 93: ['click', 'Click', 'soft', 'clicky'], 18: ['grit', 'Grit', 'clean', 'dirty'] };
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const button = (cls, text, control, fn) => { const b = make('button', cls, text); b.type = 'button'; b.dataset.control = control; b.addEventListener('click', fn); return b; };
  const put = (e, t) => { if (e.textContent !== t) e.textContent = t; };
  const isBag = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

  // ---------- your marks ----------
  function readAll() {
    let all = null; try { all = JSON.parse(localStorage.getItem(KEY)); } catch (e) { all = null; } const out = {}; if (!isBag(all)) return out;
    for (const c of Object.keys(all)) if (/^[a-z]{1,20}-\d{1,9}$/.test(c) && isBag(all[c]) && Array.isArray(all[c].marks)) {
      const marks = all[c].marks.filter((m) => isBag(m) && CUES.concat(WANT).some((q) => q.id === m.cue) && typeof m.id === 'string').slice(-MAX)
        .map((m) => ({ id: m.id, t: +m.t || 0, part: String(m.part || '').slice(0, 20), bar: +m.bar || 0, cue: m.cue, layer: typeof m.layer === 'string' ? m.layer.slice(0, 20) : null, words: typeof m.words === 'string' ? m.words.slice(0, WORDS) : '' }));
      if (marks.length) out[c] = { t: +all[c].t || 0, marks };
    }
    return out;
  }
  let kept = true;                                         // false: the browser refused to save
  function change(c, fn) {
    const all = readAll(), s = all[c] || { t: 0, marks: [] }; fn(s.marks, s); s.t = Date.now(); s.marks = s.marks.slice(-MAX); if (s.marks.length) all[c] = s; else delete all[c];
    try { localStorage.setItem(KEY, JSON.stringify(all)); kept = true; } catch (e) { kept = false; } return kept;
  }
  const marksOf = (c) => (readAll()[c] || { marks: [] }).marks;
  const label = (l) => (global.Band.LAYER_LABELS[l] || l), cueName = (id) => CUES.concat(WANT).find((q) => q.id === id).name;
  const words = (c) => marksOf(c).map((m) => 'Mark: ' + m.part + ' bar ' + (m.bar + 1) + (m.layer ? ', ' + label(m.layer) : '') + ': ' + cueName(m.cue) + (m.words ? '. "' + m.words.replace(/\s+/g, ' ').trim() + '"' : ''));

  function create({ room: R, box }) {
    const A = global.PhoneAudio, T = global.SongTweaks, X = global.Composer, LIVE = global.Band.LIVE, codes = R.songs.map((f) => R.code(f.song)), $ = {};
    let open = false, mode = 'listen', at = null, only = 'all', target = null, alone = null, picked = 'kick', piano = null, lab = null, low = 48, asking = null, back = null, stay = false, lastNote = 0, forced = null, compared = false, dest = { c: null, id: null }, typed = 0, late = 0, seenKeys = false;
    const lastPad = {}, follow = global.MiniLab.createFollower(), song = (c) => R.songOf(c || at);

    // ===================================== THE SCREEN =====================================
    box.hidden = true; box.className = 'desk';
    const top = make('div', 'dk-top'), names = make('div', 'dk-names'); $.count = make('div', 'dk-count'); $.name = make('h1'); $.facts = make('div', 'dk-facts'); names.append($.count, $.name, $.facts);
    const modes = make('div', 'dk-seg'); for (const [id, text] of [['listen', 'Listen'], ['fix', 'Fix']]) modes.append(button('', text, 'desk-' + id, () => setMode(id)));
    const walk = make('div', 'dk-seg'); for (const [id, text] of [['all', 'All songs'], ['love', 'My favorites']]) walk.append(button('', text, 'desk-walk-' + id, () => { only = id; if (!list().includes(at) && list().length) go(list()[0]); else if (!list().length) { only = 'all'; say('No favorites yet. Love a song first.'); } paint(); }));
    $.keys = make('span', 'dk-light'); $.save = make('span', 'dk-light'); const lights = make('div', 'dk-lights'); lights.append($.keys, $.save);
    top.append(button('pill', '‹ Song list', 'desk-close', close), names, modes, walk, lights);

    // the song as a line: its six parts, your marks on it, and where it is now
    const line = make('div', 'dk-line'); $.parts = make('div', 'dk-parts'); $.pins = make('div', 'dk-pins'); $.head = make('i', 'dk-head'); line.append($.parts, $.pins, $.head);
    const bar = make('div', 'dk-bar'); $.play = button('btn dk-play', 'Play', 'desk-play', () => playPause());
    $.next = button('btn primary', 'Next song ›', 'desk-next', () => next(1)); $.prev = button('btn', '‹', 'desk-prev', () => next(-1)); $.prev.setAttribute('aria-label', 'Song before');
    bar.append($.play, line, $.prev, $.next);

    const listen = make('div', 'dk-listen'), pads = make('div', 'dk-pads'); $.cue = {}; $.verdict = {};
    const half = (title, cls) => { const w = make('div', 'dk-half ' + cls); w.append(make('div', 'dk-label', title)); const g = make('div', 'dk-row'); w.append(g); pads.append(w); return g; };
    const g1 = half('This moment', 'moment'), g2 = half('The whole song', 'whole');
    CUES.forEach((q, i) => { $.cue[q.id] = button('dk-pad', q.name, 'desk-cue', () => mark(q.id)); $.cue[q.id].dataset.n = i + 1; g1.append($.cue[q.id]); });
    VERDICTS.forEach((v, i) => { $.verdict[v.id] = button('dk-pad', v.name, 'desk-verdict', () => judge(v.id)); $.verdict[v.id].dataset.n = i + 5; g2.append($.verdict[v.id]); });
    const nx = button('dk-pad', 'Next song', 'desk-next-pad', () => next(1)); nx.dataset.n = 8; g2.append(nx);
    $.ask = make('div', 'dk-ask'); $.askTitle = make('b', '', 'Which sound?'); $.chips = make('div', 'dk-chips'); $.ask.append($.askTitle, $.chips); $.heard = button('btn primary dk-heard', 'Hear what you played', 'desk-heard', () => setMode('fix')); $.heard.hidden = true; $.rec = make('span', 'dk-rec'); const recRow = make('div', 'dk-recrow'); recRow.append($.rec, $.heard); listen.append(recRow, pads, $.ask);

    const fix = make('div', 'dk-fix'); $.pick = make('div', 'dk-chips'); const scope = make('div', 'dk-scope'); $.only = make('span', 'dk-only', 'This song only'); $.every = button('btn', '', 'desk-everywhere', everywhere);
    const ab = make('div', 'dk-seg'); $.before = button('', 'Before', 'desk-before', () => version(false)); $.after = button('', 'After', 'desk-after', () => version(true)); ab.append($.before, $.after);
    $.undo = button('btn', 'Undo', 'desk-undo', () => { R.undo(at); paint(); }); $.off = button('btn', '', 'desk-off', () => { const off = !!R.tweakOf(at).off[picked]; R.tune.on(at, picked, off); hear(); });
    $.stay = button('btn', 'Loop this part', 'desk-stay', () => { stay = !stay; R.loopPart(stay, at, where().part); paint(); });
    scope.append($.only, ab, $.undo, $.off, $.stay, $.every); $.sure = make('div', 'dk-sure'); $.sure.hidden = true;
    $.rhythm = make('div', 'dk-rhythm'); $.lab = make('div'); $.legend = make('div', 'dk-legend'); for (const [c, t] of [['home', 'Gold: home. End here.'], ['five', 'Green: play these.'], ['now', 'Dot: sounds best right now.']]) $.legend.append(make('span', 'lit ' + c, t));
    $.clip = make('div', 'dk-rhythm dk-clip'); const under = make('div', 'dk-under'); under.append($.rhythm, $.clip, $.legend); const work = make('div', 'dk-work'), side = make('div', 'dk-side'); $.lab.className = 'dk-lab'; side.append(under); work.append($.lab, side); fix.append($.pick, scope, $.sure, work);

    const say1 = make('div', 'dk-say'); $.about = make('label', 'dk-about'); $.text = make('textarea'); $.text.id = 'deskWords'; $.about.htmlFor = 'deskWords'; $.text.rows = 2; $.text.maxLength = WORDS; $.text.dataset.control = 'desk-words'; $.text.placeholder = 'Say it in your own words';
    $.marks = make('div', 'dk-marks'); say1.append($.about, $.text, $.marks);
    $.msg = make('div', 'dk-msg'); $.msg.setAttribute('role', 'status'); $.drop = make('div', 'dk-drop', 'Your keyboard dropped out. Push its cable in again and it comes back by itself. The mouse works meanwhile.'); $.drop.hidden = true;
    box.append(top, $.drop, bar, listen, fix, say1, $.msg);
    let msgTimer = 0; function say(t) { $.msg.textContent = t; clearTimeout(msgTimer); msgTimer = setTimeout(() => { $.msg.textContent = ''; }, 7000); }

    // ===================================== THE SONGS, IN ORDER =====================================
    const list = () => (only === 'love' ? codes.filter((c) => R.verdict(c) === 'love') : codes);
    // Next = the next one you have not judged; with everything judged, or in your favorites, simply the next.
    function next(dir) {
      const l = list(); if (!l.length) return; const i = Math.max(0, l.indexOf(at)), after = l.slice(i + 1).concat(l.slice(0, i)), was = at;
      const c = dir < 0 ? l[(i - 1 + l.length) % l.length] : only === 'all' ? after.find((x) => !R.verdict(x)) || after[0] : after[0]; if (!c) return;
      const style = (x) => song(x).styleId, left = codes.filter((x) => style(x) === style(was) && !R.verdict(x)).length, loved = codes.filter((x) => style(x) === style(was) && R.verdict(x) === 'love').length;
      go(c); if (dir > 0 && only === 'all') say(!codes.some((x) => !R.verdict(x)) ? 'All ' + codes.length + ' songs judged. Now open My favorites and press Fix.' : style(c) !== style(was) && !left ? song(was).style + ' is done: ' + loved + ' loved. A good place for a break. You can stop at any time.' : '');
    }
    function go(c, quiet) {
      if (c !== at) clips = []; leave(); const m = at && current(), wait = open && at && at !== c && (performance.now() - typed < LATE || (m && !m.words && Date.now() - m.t < 8000)); stay = false; at = c; target = null; asking = null; $.sure.hidden = true; try { localStorage.setItem(AT, c); } catch (e) { /* it starts at the first one left */ }
      if (R.open !== c) R.openSong(c); if (!quiet) start(); forceIt(); if (wait) late = setTimeout(() => { fill(); paint(); }, LATE); else fill(); paint();
    }
    // Leaving a song: everything sounds again, and a song you were comparing goes back to your version.
    function leave() { drop(); endTry(); if (compared && at && !R.tweakOf(at).mine) R.tune.mine(at, true); compared = false; }
    // From the second half of the Groove, so the Breakdown and the Drop come within half a minute.
    function start() { const g = song().sections.find((s) => s.name === 'Groove'); R.playFrom(at, g.start + Math.max(0, g.bars - 8)); }
    function playPause() { if (R.now !== at) start(); else R.playPause(); paint(); }
    function hear() { if (R.now !== at || !A.isPlaying()) { if (R.now === at) R.playPause(); else start(); } paint(); }
    function where() {
      const e = R.bar(), on = R.now === at && e; if (on) { const s = song().sections.find((x) => x.name === e.section); return { part: s.name, bar: Math.max(0, e.bar - s.start), abs: e.bar }; }
      const g = song().sections[2]; return { part: g.name, bar: 0, abs: g.start };
    }

    // ===================================== LISTEN =====================================
    function mark(cue) {
      if (R.now !== at) { say('Press Play first, then mark the moment you hear.'); return; }
      drop(); const w = where(), m = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), t: Date.now(), part: w.part, bar: w.bar, cue, layer: null, words: '' };
      finish(); if (!change(at, (l) => l.push(m))) say('This browser is not saving. Your marks will be lost: tell Claude.');
      target = m.id; asking = m.id; fill(); paint();
    }
    function which(l) { drop(); const id = asking; if (id) change(at, (ms) => { const m = ms.find((x) => x.id === id); if (m) m.layer = l; }); asking = null; picked = l; paint(); focus(); }
    // Hear one instrument alone, to find out what it was.
    function solo(l) { alone = l; A.setMute('desk', T.LAYERS.filter((x) => x !== l)); paint(); }
    function drop() { if (alone) { alone = null; A.setMute('desk', null); } }
    const here = () => { const s = song().sections.find((x) => x.name === where().part); return T.LAYERS.filter((l) => s.levels[l] > 0 && R.partsOf(at)[l].includes(s.name)); };
    function judge(v) { if (R.verdict(at) !== v) R.judge(at, v); paint(); focus(); }

    // ---------- your words ----------
    const current = () => target && marksOf(at).find((m) => m.id === target);
    // `dest` = where the words in the box go. It stays with the song you just left for a moment, because dictation runs behind.
    const holder = () => dest.id && marksOf(dest.c).find((m) => m.id === dest.id);
    function fill() {
      clearTimeout(late); late = 0; finish(); dest = { c: at, id: target }; const m = holder(); $.text.maxLength = m || mode === 'fix' ? WORDS : NOTE;
      const v = m ? m.words : mode === 'fix' ? '' : (R.notes()[at] || {}).note || ''; if ($.text.value !== v) $.text.value = v; focus();
    }
    $.text.addEventListener('input', () => {
      const v = $.text.value; typed = performance.now(); if (v.length >= $.text.maxLength) say('That is the most that fits here. Press Enter, or hit a pad, and go on.');
      if (!holder() && mode === 'fix' && !late && v.trim()) { const w = where(), id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5); change(at, (l) => l.push({ id, t: Date.now(), part: w.part, bar: w.bar, cue: 'want', layer: picked, words: v })); target = id; dest = { c: at, id }; }
      else if (holder()) change(dest.c, (l) => { l.find((x) => x.id === dest.id).words = v; }); else if (mode !== 'fix' || late) R.editNote(dest.c, { note: v.trim() ? v : '' });
      paint();
    });
    $.text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(); target = null; asking = null; fill(); paint(); say('Kept.'); } });
    // Leaving a mark: if you named exactly one instrument and pointed at none, that is the one.
    function finish() {
      const m = holder(); if (!m) return; if (m.cue === 'want' && !m.words.trim()) { change(dest.c, (l) => l.splice(l.findIndex((x) => x.id === m.id), 1)); if (target === m.id) target = null; return; }
      if (m.layer || !m.words) return; const named = Object.keys(CALLED).filter((l) => CALLED[l].test(m.words)); if (named.length === 1) change(dest.c, (l) => { l.find((x) => x.id === m.id).layer = named[0]; });
    }
    function focus() { if (open && document.activeElement !== $.text) $.text.focus({ preventScroll: true }); }
    box.addEventListener('click', (e) => { if (!e.target.closest('textarea, input')) setTimeout(focus, 0); });

    // ===================================== FIX =====================================
    const shaped = () => T.SHAPED.includes(picked), mineOn = () => R.tweakOf(at).mine;
    const word = (x, lo, hi) => (!x ? 'as made' : Math.round(Math.abs(x) * 100) + '% ' + (x < 0 ? lo : hi));
    const share = (v) => (v === undefined ? 0 : v <= 1 ? v - 1 : (v - 1) * 2), unshare = (x) => (x <= 0 ? 1 + x : 1 + x / 2);       // a volume of 0 .. 1 .. 1.5 as -1 .. 0 .. 1
    // What a slider or dial does for the instrument you picked: { name, x: -1..1, low, high, set }, or null.
    function job(cc) {
      const l = picked, t = R.tweakOf(at), S = l === 'kick' && KICK[cc] ? KICK[cc] : shaped() && SHAPE[cc];
      if (S) return S[0] === 'start' && !LIVE[l].start ? null : { name: S[1], x: R.knobs.soundFor(at, l, true)[S[0]] || 0, low: S[2], high: S[3], set: (x) => R.tune.shape(at, l, S[0], x) };
      const room = { name: 'Space', x: t.rooms[l] === undefined ? 0 : t.rooms[l] - 1, low: 'dry', high: 'big room', set: (x) => R.tune.room(at, l, 1 + x) };
      if (shaped()) return l === 'sax' && cc === 16 ? room : null;
      if (cc === 82) return { name: 'Brightness', x: t.tones[l] || 0, low: 'dark', high: 'bright', set: (x) => R.tune.tone(at, l, x) };
      if (cc === 83) return room;
      if (cc === 85) return { name: 'Loudness', x: share(t.levels[l]), low: 'quiet', high: 'loud', set: (x) => R.tune.level(at, l, unshare(x)) };
      return null;
    }
    const raws = {};                                       // the exact place of a control, so small steps near the middle are not swallowed
    function move(cc, x01) {
      const j = job(cc); if (!j) return; const k = at + picked + cc, x = Math.max(-1, Math.min(1, x01 * 2 - 1)), v = Math.abs(x) < 0.06 ? 0 : x; raws[k] = { raw: x01, x: v };
      j.set(v); const n = job(cc); if (lab) lab.touch(cc, n.name + ': ' + word(n.x, n.low, n.high)); if (!A.isPlaying()) hear();
    }
    function pick(l) { if (l !== picked) endTry(); picked = l; $.sure.hidden = true; if (mode === 'fix') { findClips(); const m = current(); if (!m || m.layer !== l) { target = null; fill(); } if (lab) lab.touch(null, ''); keysOn(); forceIt(); } paint(); }
    // Your keys play the instrument you picked when they can (sax, bass, kick), else the piano.
    function keysOn() { const id = LIVE[picked] ? picked : 'piano'; if (R.keys.state().sound !== id) R.keys.pick(id); }
    // The song keeps playing what you are fixing, even where it would rest.
    function forceIt() { const want = open && mode === 'fix' && at && !R.tweakOf(at).off[picked] ? picked : null; if (want === forced) return; if (forced) A.setForce(forced, null); forced = want; if (want) A.setForce(want, 'on'); }
    function version(on) { R.tune.mine(at, on); compared = !on; hear(); }
    function everywhere() {
      const own = codes.filter((c) => c !== at && R.tweakOf(c).sounds[picked]).length, n = codes.length - 1 - own, name = label(picked).toLowerCase(); $.sure.replaceChildren(); $.sure.hidden = false;
      $.sure.append(make('b', '', 'Put this ' + name + ' in ' + n + ' more songs?'), make('span', '', own ? own + (own === 1 ? ' song has its own ' : ' songs have their own ') + name + ' and will keep it.' : 'You can undo it.'),
        button('btn primary', 'Yes, all songs', 'desk-every-yes', () => { try { localStorage.setItem('afroMixer.sounds.before', localStorage.getItem('afroMixer.sounds') || '{}'); } catch (e) { /* the Undo below still works */ } back = R.knobs.everywhere(at, picked); $.sure.replaceChildren(make('b', '', 'Done. All songs share this ' + name + ' now.'), button('btn', 'Undo', 'desk-every-undo', () => { if (back) back(); back = null; $.sure.hidden = true; paint(); }), button('btn', 'OK', 'desk-every-ok', () => { $.sure.hidden = true; paint(); })); paint(); }),
        button('btn', 'No, only this song', 'desk-every-no', () => { $.sure.hidden = true; }));
    }
    const choices = {};                                    // the rhythms on offer, worked out once per song and instrument
    function rhythms() { const k = at + picked; return choices[k] || (choices[k] = T.BEATS.includes(picked) ? T.beatChoices(song(), picked).slice(0, 3) : T.rhythmChoices(song(), picked, 3)); }
    function setRhythm(v) { if (T.BEATS.includes(picked)) R.tune.beat(at, picked, v); else R.tune.rhythm(at, picked, v); hear(); }
    function paintRhythm() {
      const c = rhythms(), t = R.tweakOf(at), now = T.BEATS.includes(picked) ? t.beats[picked] : t.rhythms[picked], sig = [at, picked, now, c.join()].join('|'); if ($.rhythm.dataset.sig === sig) return; $.rhythm.dataset.sig = sig;
      $.rhythm.replaceChildren(make('b', '', label(picked) + ' rhythm')); if (!c.length) { $.rhythm.append(make('span', 'dk-dim', 'Only one so far. Say what you want instead, and Claude makes it.')); return; }
      const add = (name, v, on) => { const b = button('btn' + (on ? ' sel' : ''), name, 'desk-rhythm', () => setRhythm(v)); b.setAttribute('aria-pressed', String(on)); $.rhythm.append(b); };
      add('As made', null, now === undefined); c.forEach((v, i) => add('Rhythm ' + (i + 1), v, now === v));
    }

    // ---------- your own playing, in this song ----------
    // Every note you play over the song is kept (My good parts shows the same notes). A few good bars are picked from it; you hear them in
    // the song first, with and without, and nothing changes until "Keep it".
    const J = global.Jams, jams = J.catcher(), MINE = { sax: 'sax', bass: 'bass', keys: 'piano' };
    let clips = [], nth = 0, trying = null, fresh = false;                 // trying = { p, on } while you listen to one
    let heard = null;                                      // { c, layer, n }: what you played last, on either screen
    function place() {                                     // where this moment falls in the song (the same sum as in js/app.js)
      const e = A.get(); if (!e || !e.player.state.playing || R.now !== at) return null; const c = e.player.clock(), t = e.ctx.currentTime, a = c.step - (c.t - t) * c.bpm / 15;
      const next = Math.ceil(c.step / 16) * 16, back = Math.floor((a - next) / 16), n = song().totalBars; return { at: a, bar: ((c.bar + back) % n + n) % n };
    }
    function heardOn(m, v, source) {
      const p = place(), sound = R.keys.state().sound; if (!p || trying) return; const e = A.get(), layer = sound === 'piano' ? 'keys' : sound; if (MINE[layer]) { const same = heard && heard.c === at && heard.layer === layer; heard = { c: at, layer, n: same ? heard.n + 1 : 1 }; }
      jams.on(source, { song: song(), key: e.player.state.key, sound, midi: m + (LIVE[sound] ? LIVE[sound].shift : 0), vel: v, at: p.at, bar: p.bar, late: ((e.ctx.baseLatency || 0) + (e.ctx.outputLatency || 0)) * e.player.state.bpm / 15 }); fresh = true;
    }
    function findClips() { jams.flush(); const js = J.read().filter((j) => j.code === at).slice(-4); clips = MINE[picked] ? js.flatMap((j) => J.parts(j)).filter((p) => p.layer === picked).sort((x, y) => y.score - x.score).slice(0, 3) : []; nth = 0; fresh = false; }
    const inSong = () => J.placed().filter((x) => x.code === at && x.layer === picked);
    function tryClip(on) {
      const p = clips[nth]; if (!p) return; if (!mineOn()) R.tune.mine(at, true); const first = !trying || trying.p !== p; trying = { p, on };
      if (first) { const s = J.spots(p)[0], sec = song().sections.find((x) => x.name === s.part); R.playFrom(at, sec.start + Math.floor(s.bar / 8) * 8); stay = true; R.loopPart(true, at, s.part); }
      R.preview(at, on ? J.tryOut(p) : J.without(p)); paint();
    }
    function endTry() { if (!trying) return; trying = null; R.preview(at, null); if (stay) { stay = false; if (R.now === at) R.loopPart(false, at); } }
    function keepClip(p) { const r = J.put(p); if (!r.ok) { say(r.off ? 'Switch to After first.' : 'This browser is not saving, so nothing was changed.'); return; } endTry(); R.outside(at); say('Your ' + MINE[picked] + ' is in this song now. The song answers it when that part comes back.'); }
    function paintClip() {
      const kept = inSong(), sig = [at, picked, clips.map((p) => p.id + p.gain).join(), nth, trying && trying.on, kept.map((x) => x.id + x.gain).join()].join('|'); if ($.clip.dataset.sig === sig) return; $.clip.dataset.sig = sig; $.clip.replaceChildren(); $.legend.hidden = !!(trying || clips.length || kept.length);
      const name = MINE[picked], add = (t, c, fn, cls) => $.clip.append(button('btn ' + (cls || ''), t, c, fn));
      if (trying) {
        $.clip.append(make('b', '', 'Your ' + name)); add('With you', 'clip-with', () => tryClip(true), trying.on ? 'sel' : ''); add('Without', 'clip-without', () => tryClip(false), trying.on ? '' : 'sel'); add('Keep it', 'clip-keep', () => keepClip(trying.p), 'primary');
        if (clips.length > 1) add('Another one', 'clip-other', () => { nth = (nth + 1) % clips.length; tryClip(true); }); add('No thanks', 'clip-no', () => { endTry(); clips = []; paint(); }); return;
      }
      const isNew = clips.filter((p) => !kept.some((x) => x.id === p.id));
      if (isNew.length) add('Hear what you played, in the song', 'clip-hear', () => { nth = clips.indexOf(isNew[0]); tryClip(true); }, 'primary');
      if (kept.length) { $.clip.append(make('b', '', 'Your ' + name + ' is in this song')); add('Take it out', 'clip-out', () => { const r = J.takeOut(kept[kept.length - 1].id); R.outside(at); say(!r.ok ? 'This browser is not saving, so nothing was changed.' : 'Taken out.'); }); }
    }
    addEventListener('pagehide', () => jams.flush());

    // ---------- the picture of the MiniLab ----------
    function build() {
      if (lab) return;
      lab = global.MiniLabView.create($.lab, { sliders: SLIDERS, dials: DIALS, pads: global.Band.PADS.map((p) => p.name), shiftPads: [], wheelText: 'turn: instrument · click: before / after',
        move, home: (cc) => move(cc, 0.5), pad: (n) => { if (!A.started()) hear(); A.drum(n, 0.8); }, turn, click });
      const el = make('div', 'lab-piano'); lab.keys.append(el);
      piano = global.Piano.createPiano(el, { low: 48, high: 72, noKeys: true, getBand: () => ({ pianoOn: A.noteOn, pianoOff: A.noteOff, setSustain: A.setSustain }), canHear: () => A.started(), onNote: (m, v, source) => { lastNote = performance.now(); R.keys.onNote(); heardOn(m, v, source); }, onNoteOff: (m, source) => { const p = place(); jams.off(source, p && p.at); } });
    }
    // js/play-keys.js hands the keyboard's notes to whichever piano is on screen.
    const hands = {
      press(m, v) { if (!piano) return; if (m < low || m > low + 24) { low = Math.max(0, Math.min(96, Math.floor(m / 12) * 12)); piano.setRange(low, low + 24); } piano.press(m, v); }, lift: (m) => piano && piano.lift(m),
      setSound(s) { if (piano) { piano.releaseAll(); piano.setSnap(s.snap !== false); } }, releaseAll() { if (piano) piano.releaseAll(); },
    };
    function lightKeys() { const e = R.bar(), st = A.get() && A.get().player.state; if (!piano || !at) return; const s = song(), key = st && R.now === at ? st.key : s.key, mode1 = e && R.now === at ? e.mode : s.mode, deg = e && R.now === at ? e.chordDeg : s.prog[0];
      piano.setHarmony(X.scalePitchClasses(key, mode1, deg), X.chordPitchClasses(key, mode1, deg), (mode1 === 'major' ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10]).map((n) => (key + n) % 12)); }

    // ===================================== THE KEYBOARD =====================================
    function turn(dir) { const l = mode === 'fix' ? T.LAYERS.filter((x) => R.partsOf(at)[x].length) : here(), i = l.indexOf(mode === 'fix' ? picked : alone), to = l[i < 0 ? (dir > 0 ? 0 : l.length - 1) : (i + dir + l.length) % l.length]; if (mode === 'fix') pick(to); else if (A.isPlaying()) solo(to); }
    function click() { if (mode === 'fix') version(!mineOn()); else if (alone) { if (asking) which(alone); else { drop(); paint(); } } else playPause(); }
    function pad(n, vel) {
      if (!open) return false; if (mode === 'fix') { if (lab) { lab.pad(n, true); setTimeout(() => lab.pad(n, false), 120); } return false; }
      const b = pads.querySelector('[data-n="' + (n + 1) + '"]'), now = performance.now(), again = now - (lastPad[n] || -1e3) < 400;
      if (vel < 0.52) { if (!again) { b.classList.add('soft'); setTimeout(() => b.classList.remove('soft'), 300); say('Too soft to count. Hit it a bit harder.'); } return true; }      // js/midi-in.js lifts soft hits: this is 9 of 127
      if (again) return true; lastPad[n] = now; b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 180);
      if (n < 4) mark(CUES[n].id); else if (n < 7) judge(VERDICTS[n - 4].id); else next(1); return true;
    }
    function control(cc, v) {
      if (!open) return false; const raw = Math.round(v * 127);
      if (cc === 114 || cc === 112) { if (raw !== 64) turn(Math.sign(raw - 64)); return true; }
      if (cc === 115 || cc === 113) { if (v > 0) click(); return true; }
      if (!SLIDERS.includes(cc) && !DIALS.includes(cc)) return false;           // the strips and the pedal work as everywhere
      if (mode !== 'fix') return true; const j = job(cc); if (!j) { follow.at(cc, raw, 0.5); return true; }
      const k = at + picked + cc, was = raws[k] && raws[k].x === j.x ? raws[k].raw : (j.x + 1) / 2, x = follow.at(cc, raw, was, DIALS.includes(cc)); if (x !== null) move(cc, x); return true;
    }

    // ===================================== PAINTING =====================================
    function setMode(m) { drop(); endTry(); mode = m; asking = null; if (m === 'fix') { side.append(say1); scope.append($.rec); } else { box.insertBefore(say1, $.msg); recRow.prepend($.rec); }      // in Fix your words sit beside the picture, so its keys can be long
       if (m === 'fix') { build(); const first = marksOf(at).find((x) => x.layer && x.cue !== 'love'); const yours = fresh && heard && heard.c === at; if (yours) { picked = heard.layer; target = null; } else if (first) { picked = first.layer; target = first.id; } else target = null; keysOn(); } else if (R.keys.state().sound !== 'piano') R.keys.pick('piano'); stay = stay && m === 'fix'; if (!stay && R.now === at) R.loopPart(false, at); forceIt(); fill(); paint(); }
    function chips(el, layers, on, dots, fn) {
      const sig = [layers.join(), on, dots.join()].join('|'); if (el.dataset.sig === sig) return; el.dataset.sig = sig;
      el.replaceChildren(...layers.map((l) => { const b = button('pill' + (l === on ? ' on' : '') + (dots.includes(l) ? ' dot' : ''), label(l), 'desk-layer', () => fn(l)); b.dataset.layer = l; b.setAttribute('aria-pressed', String(l === on)); return b; }));
    }
    function paint() {
      if (!open || !at) return; const s = song(), l = list(), done = codes.filter((c) => R.verdict(c)).length, ms = marksOf(at), v = R.verdict(at), on = A.isPlaying() && R.now === at;
      box.dataset.mode = mode; listen.hidden = mode !== 'listen'; fix.hidden = mode !== 'fix';
      put($.count, only === 'love' ? 'Favorite ' + (l.indexOf(at) + 1) + ' of ' + l.length : done + ' of ' + codes.length + ' judged'); put($.name, s.name); put($.facts, s.style + ' · ' + Math.round(s.bpm) + ' BPM' + (v ? ' · ' + VERDICTS.find((x) => x.id === v).name : ''));
      for (const b of modes.children) { const is = b.dataset.control === 'desk-' + mode; b.classList.toggle('on', is); b.setAttribute('aria-pressed', String(is)); } for (const b of walk.children) { const is = b.dataset.control === 'desk-walk-' + only; b.classList.toggle('on', is); b.setAttribute('aria-pressed', String(is)); }
      put($.play, on ? 'Pause' : 'Play'); for (const id in $.verdict) { $.verdict[id].classList.toggle('sel', v === id); $.verdict[id].setAttribute('aria-pressed', String(v === id)); }
      const w = where(), pct = (n) => 100 * n / s.totalBars + '%';
      if ($.parts.dataset.c !== at) { $.parts.dataset.c = at; $.parts.replaceChildren(...s.sections.map((x, i) => { const b = button('', x.name, 'desk-part', () => { R.playSong(at, i); if (stay) { stay = false; R.loopPart(false, at); } }); b.style.width = pct(x.bars); return b; })); }
      s.sections.forEach((x, i) => $.parts.children[i].classList.toggle('on', x.name === w.part)); $.head.style.left = pct(w.abs + 0.5);
      const pins = ms.map((m) => m.id).join(); if ($.pins.dataset.sig !== at + pins) { $.pins.dataset.sig = at + pins; $.pins.replaceChildren(...ms.map((m) => { const p = make('i', m.cue === 'love' ? 'love' : ''), x = s.sections.find((y) => y.name === m.part); p.style.left = pct((x ? x.start : 0) + m.bar + 0.5); p.title = cueName(m.cue); return p; })); }
      // which sound?
      const m = target && ms.find((x) => x.id === target); $.ask.hidden = mode !== 'listen' || (!alone && (!asking || !m || m.cue === 'love'));
      if (!$.ask.hidden) { put($.askTitle, asking ? 'Which sound? Just say it, or turn the big dial to hear them one by one and click for "that one".' : 'Only the ' + label(alone) + '. Click the dial to hear everything again.'); chips($.chips, here(), alone, [], (x) => { if (asking) which(x); else if (x === alone) { drop(); paint(); } else solo(x); }); }
      const h = holder(), old = late ? 'Still writing down ' + song(dest.c).name + (h ? ': ' + cueName(h.cue).toLowerCase() : '') : ''; put($.about, old || (m ? 'Say why: ' + m.part + (m.layer ? ', ' + label(m.layer) : '') + ', ' + cueName(m.cue).toLowerCase() : mode === 'fix' ? 'Say what you want from the ' + label(picked).toLowerCase() : 'Say anything about the whole song'));
      const sig = JSON.stringify(ms) + target; if ($.marks.dataset.sig !== sig) { $.marks.dataset.sig = sig; $.marks.replaceChildren(...ms.map((x) => {
        const row = make('div', 'dk-mark' + (x.id === target ? ' on' : '')), b = button('', (x.part + (x.layer ? ' · ' + label(x.layer) : '')) + ' · ' + cueName(x.cue) + (x.words ? ' · “' + x.words + '”' : ''), 'desk-mark', () => { finish(); target = x.id; asking = null; const i = song().sections.findIndex((y) => y.name === x.part); if (x.layer) pick(x.layer); if (mode === 'fix' && where().part !== x.part) R.playSong(at, i); fill(); paint(); });
        const gone = button('dk-x', '×', 'desk-unmark', () => { change(at, (q) => { const i = q.findIndex((y) => y.id === x.id); if (i >= 0) q.splice(i, 1); }); if (target === x.id) { target = null; asking = null; } fill(); paint(); }); gone.setAttribute('aria-label', 'Remove this mark'); row.append(b, gone); return row; })); }
      if (mode === 'fix') paintFix(ms); lamps();
    }
    function paintFix(ms) {
      const t = R.tweakOf(at), used = T.LAYERS.filter((l) => R.partsOf(at)[l].length); chips($.pick, used, picked, ms.filter((m) => m.layer && m.cue !== 'love').map((m) => m.layer), pick);
      const changed = !T.isPlain(t), own = shaped() && !!t.sounds[picked]; $.before.classList.toggle('on', changed && !t.mine); $.after.classList.toggle('on', changed && t.mine); $.before.disabled = $.after.disabled = !changed; $.undo.disabled = !R.canUndo(at);
      put($.off, t.off[picked] ? 'Turn it back on' : 'Take it out'); $.stay.classList.toggle('sel', stay); $.stay.setAttribute('aria-pressed', String(stay)); $.every.hidden = !own; put($.every, 'Use this ' + label(picked).toLowerCase() + ' in all songs…');
      if (lab) { const jobs = {}; for (const cc of SLIDERS.concat(DIALS)) { const j = job(cc); jobs[cc] = j && { name: j.name, say: word(j.x, j.low, j.high), x: (j.x + 1) / 2, mine: true, low: j.low, high: j.high }; }
        lab.paint({ jobs, title: label(picked), line: !changed ? 'as made' : t.mine ? 'after: your version' : 'before: as made', big: t.mine ? 'After' : 'Before', bigSay: 'Switch between before and after' }); }
      paintRhythm(); paintClip(); lightKeys(); forceIt();
    }
    // Two lights: is the keyboard there, and is your work safe.
    function lamps() {
      const on = !!place(), busy = on && !trying && performance.now() - lastNote < 1500;      // recording needs no button: say so, and show it happening
      put($.rec, trying ? 'Playing yours back' : busy ? 'Recording you' : on ? 'Just play: it records' : 'Press Play to record'); $.rec.classList.toggle('busy', busy); $.rec.classList.toggle('ready', on && !trying);
      $.heard.hidden = !(fresh && heard && heard.c === at && heard.n >= 8 && !busy);
      const k = R.keys.connected(), s = global.MacSave ? MacSave.state() : 'off', ok = kept && R.saving(); if (k) seenKeys = true;
      put($.keys, k ? 'Keyboard on' : 'No keyboard'); $.keys.classList.toggle('ok', k); $.drop.hidden = k || !seenKeys;
      put($.save, !ok || s === 'failed' ? 'Not saving' : s === 'off' ? 'Saved in this browser' : s === 'saved' ? 'Backed up ' + MacSave.at() : 'Saving…'); $.save.classList.toggle('ok', ok && (s === 'saved' || s === 'off')); $.save.classList.toggle('bad', !ok || s === 'failed');
    }
    setInterval(() => { if (!open) return; lamps(); if (R.keys.state().taken.length && !A.heldNotes().length && performance.now() - lastNote > 1500) R.keys.rest(); if (mode === 'fix' && fresh && !trying && !A.heldNotes().length && performance.now() - lastNote > 1500) { findClips(); paint(); } }, 400);
    R.onPaint(paint);

    function show(on) {
      if (on === open) return; open = on; box.hidden = !on; document.body.classList.toggle('at-desk', on);
      if (on) { R.openDock(false); build(); R.keys.attach(hands); let c = null; try { c = localStorage.getItem(AT); } catch (e) { c = null; } c = R.now || (codes.includes(c) ? c : codes.find((x) => !R.verdict(x)) || codes[0]); go(c, true); setMode(mode); }
      else { leave(); finish(); clearTimeout(late); late = 0; forceIt(); if (stay) { stay = false; R.loopPart(false, at); } R.keys.giveBack(); R.keys.attach(R.pads); }
    }
    function close() { if (location.hash === '#desk') history.replaceState(null, '', location.pathname + location.search); show(false); }
    const hash = () => show(location.hash === '#desk'); addEventListener('hashchange', hash); setTimeout(hash, 0);

    return { pad, control, get open() { return open; }, state: () => ({ mode, at, target, asking, alone, picked, only, stay, forced }), setMode, go, words };
  }
  global.SongDesk = { create, words, KEY, CUES };
})(window);
