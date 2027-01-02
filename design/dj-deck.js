// dj-deck.js — connects the DJ deck page (dj-deck-prototype.html) to the real music engine.
//
// The one rule of this page: it keeps NO copy of the music. Which song, bar, section, chord, key and tempo
// are playing all come from the engine ({type:'bar'} messages and player.state). Notes for the track view
// come from Composer.barNotes. Every button sends its action to the engine.
//
// Every control in the HTML carries data-control="<name>". The CONTROLS table at the bottom lists every
// name with (1) how to press it and (2) how to read the engine back to prove it worked. "Check wiring" runs it.
//
// Sections of this file, in order:
//   1. small helpers and feature detection (which engine hooks exist)
//   2. starting the sound
//   3. the song folder, likes and "Not this", energy
//   4. suggestions (Same vibe / Lift / Cool down)
//   5. decks, exits, genre / key / tempo
//   6. piano
//   7. track view and the instrument close-up (note editing)
//   8. instrument strip and extra instruments
//   9. drawers (songs, add instrument)
//  10. the screen loop (messages from the engine, animation)
//  11. CONTROLS table and the wiring check
(function () {
  'use strict';

  // =====================================================================================================
  // 1. HELPERS AND FEATURE DETECTION
  // =====================================================================================================
  const C = window.Composer, LAYERS = Band.LAYERS, LABEL = Band.LAYER_LABELS, X = window.Extras || null;
  const $ = (id) => document.getElementById(id);
  const code = (s) => s.styleId + '-' + s.seed;
  const newSeed = () => 1 + Math.floor(Math.random() * 99999);
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const bars = (n) => n + (n === 1 ? ' bar' : ' bars');
  const params = new URLSearchParams(location.search);

  // Which new engine hooks exist? The band and player only exist after a click (browsers need a click before
  // sound), so we build a throwaway SILENT copy on an OfflineAudioContext just to see which functions it has.
  const has = (function probe() {
    let b = {}, p = {};
    try { const off = new OfflineAudioContext(2, 128, 44100); b = Band.createBand(off); p = Mixer.createPlayer(off, b); } catch (e) { /* old engine: nothing new */ }
    const fn = (o, k) => !!o && typeof o[k] === 'function';
    let sn = null; try { sn = fn(b, 'snapshot') ? b.snapshot() : null; } catch (e) { sn = null; }
    return {
      live: !!(sn && sn.live),                              // snapshot().live = the audio nodes' current values (not just what was asked)
      booked: fn(p, 'bookedNotes'),                         // player.bookedNotes() = the notes the mixer really booked for the bar just begun
      // which layers have a Room (echo) send. Kick and bass have none, so they get no Room slider.
      roomLayers: sn && Array.isArray(sn.roomLayers) ? sn.roomLayers : LAYERS.filter((l) => l !== 'kick' && l !== 'bass'),
      barNotes: fn(C, 'barNotes'),
      edits: fn(p, 'setNoteEdits') && fn(p, 'getNoteEdits') && fn(C, 'barNotes'),
      tone: fn(b, 'setTone'), room: fn(b, 'setRoom'), snapshot: fn(b, 'snapshot'),
      extras: fn(p, 'addExtra') && fn(p, 'removeExtra') && fn(p, 'extras') && fn(b, 'setExtra') && !!X && Array.isArray(X.CATALOG),
      extraOn: fn(p, 'setExtraOn'), extraFader: fn(b, 'setExtraFader'),
      // add-on channels and fades: a limit on extras, fades in bars, swapping one out (js/mixer.js, js/extras.js)
      slots: fn(p, 'slotsUsed') && fn(p, 'setExtraSlots') && fn(p, 'nowExtra') && fn(b, 'setExtraRide') && !!X && isFinite(X.SLOTS) && typeof X.suggestSwap === 'function',
      events: !!X && typeof X.events === 'function',
      energy: !!X && typeof X.energy === 'function', step: !!X && typeof X.step === 'function',
      describe: !!X && typeof X.describe === 'function',
      jump: fn(p, 'jumpTo'),
    };
  })();

  // A control whose engine hook is missing gets a visible "coming" badge and is switched off (never silently dead).
  function markComing(el, why) {
    if (!el || el.hasAttribute('data-coming')) return;
    el.setAttribute('data-coming', why || 'coming');
    if (el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.tagName === 'SELECT') el.disabled = true;
    const badge = document.createElement('span'); badge.className = 'coming'; badge.textContent = 'coming'; badge.title = why || '';
    if (el.tagName === 'INPUT' || el.tagName === 'SELECT') el.insertAdjacentElement('afterend', badge); else el.appendChild(badge);
  }

  // Fire a control the way a person would: click a button, or move a slider / pick from a list.
  function fire(el, value) {
    if (!el) throw new Error('control not on the page');
    if (el.tagName === 'INPUT' && (el.type === 'range' || el.type === 'text') || el.tagName === 'SELECT') {
      if (value !== undefined) el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    } else el.click();
  }

  // =====================================================================================================
  // 2. STARTING THE SOUND (same as js/app.js :17-26)
  // =====================================================================================================
  // Before the first click there is no engine yet, so the page holds the first two songs until audio() builds it.
  let ctx = null, band = null, player = null, piano = null;
  const pre = { A: null, B: null, force: {} };            // only used before the engine exists
  const whyOf = {};                                        // why each queued song was picked (by song code): a label, not music
  // The song YOU queued (Play next, an idea, a genre). Kept here only as a promise to keep: nothing automatic may replace it.
  // The music itself lives in the engine (player.state.B / .after); this is the song object handed to player.queue.
  let userQueued = null;
  const songA = () => (player ? player.state.A : pre.A);
  const songB = () => (player ? player.state.B : pre.B);   // Deck B = the song mixing in / up next (never the one queued after it)
  const songAfter = () => (player ? player.state.after : null);
  const forceOf = (layer) => (player ? player.state.force[layer] : pre.force[layer]);

  function audio() {
    if (band) { if (ctx.state !== 'running') ctx.resume(); return band; }
    ctx = new AudioContext({ latencyHint: 'interactive' });
    band = Band.createBand(ctx); player = Mixer.createPlayer(ctx, band);
    player.state.makeNext = makeNext;                     // auto-mix asks the page for the next song: the "Same vibe" idea
    player.load(pre.A); player.queue(pre.B); player.setAutoMix($('automix').checked);
    for (const l of LAYERS) { player.setForce(l, pre.force[l] || null); band.setFader(l, faderGain(l)); }
    band.setVolume($('volume').value / 80); band.setPianoVolume($('pianoVol').value / 100);
    for (const l of LAYERS) {                              // push Tone / Room only if they were moved (untouched = no filter at all)
      const t = stripInput(l, 'tone'), r = stripInput(l, 'room');
      if (has.tone && t && +t.value !== 0) band.setTone(l, t.value / 100);
      if (has.room && r && +r.value !== 100) band.setRoom(l, r.value / 100);
    }
    return band;
  }

  // =====================================================================================================
  // 3. SONG FOLDER, LIKES, ENERGY
  // =====================================================================================================
  // The folder: 10 made-up songs per genre, 3 in the newest two (fixed seeds, so the list and your likes stay the same each visit)
  // plus the songs saved on the main page (localStorage 'afroMixer.saved', written by js/app.js).
  const SAVE_KEY = 'afroMixer.saved', TASTE_KEY = 'djDeck.taste';
  const folder = [];
  C.STYLE_IDS.forEach((id, si) => { for (const seed of C.STYLES[id].folder || Array.from({ length: 10 }, (x, i) => 1000 + si * 211 + i * 37)) folder.push({ song: C.makeSong(id, seed), from: 'made' }); });   // a style can name its own folder songs (js/composer.js `folder`)
  try {
    for (const s of JSON.parse(localStorage.getItem(SAVE_KEY) || '[]')) {
      if (!C.STYLES[s.styleId]) continue;
      const song = C.makeSong(s.styleId, s.seed); song.key = s.key; song.bpm = s.bpm;   // as the main page does: saved key and tempo
      folder.unshift({ song, from: 'saved' });
    }
  } catch (e) { /* nothing saved, or unreadable: skip */ }

  let taste = { likes: {}, nots: {} };
  try { const t = JSON.parse(localStorage.getItem(TASTE_KEY)); for (const f of ['likes', 'nots']) if (t && t[f] && typeof t[f] === 'object') for (const c of Object.keys(t[f])) if (t[f][c] && typeof t[f][c] === 'object') taste[f][c] = t[f][c]; } catch (e) { /* start fresh */ }
  const saveTaste = () => { try { localStorage.setItem(TASTE_KEY, JSON.stringify(taste)); } catch (e) { /* storage full or blocked: likes last until reload */ } };
  const tasteEntry = (s) => ({ name: s.name, styleId: s.styleId, style: s.style, bpm: Math.round(s.bpm), energy: energyOf(s) });

  // Energy 1..10. Uses Extras.energy when the engine has it; otherwise a simple page fallback (FALLBACK: style ladder + tempo).
  const energyCache = {};
  function energyOf(s) {
    const k = code(s) + '@' + Math.round(s.bpm);
    if (energyCache[k] === undefined) {
      if (has.energy) { try { energyCache[k] = X.energy(s); } catch (e) { energyCache[k] = 5; } }
      else {
        const base = { late: 3, deep: 4, amapiano: 5, pianohouse: 6, afro: 7, progressive: 8, club: 8 }[s.styleId] || 5, S = C.STYLES[s.styleId];
        energyCache[k] = clamp(base + Math.round((s.bpm - S.bpm[0]) / Math.max(1, S.bpm[1] - S.bpm[0])), 1, 10);
      }
    }
    return energyCache[k];
  }
  function energyBar(n) {
    let h = '<span class="ebar" title="Energy ' + n + ' of 10">';
    for (let i = 1; i <= 10; i++) h += '<i class="' + (i <= n ? 'on' + (i >= 8 ? ' hot' : '') : '') + '" style="height:' + (6 + i * 1.6) + 'px"></i>';
    return h + '</span>';
  }
  const keyName = (k, mode) => C.NOTE_NAMES[k] + (mode === 'major' ? ' major' : mode === 'dorian' ? ' minor (Dorian)' : ' minor');

  // =====================================================================================================
  // 4. SUGGESTIONS: Same vibe / Lift / Cool down, steered by your likes, never a "Not this" song
  // =====================================================================================================
  let sugs = [];
  function likedStats() {
    const st = { styles: {}, bpm: 0, n: 0, byStyle: {} };
    for (const c in taste.likes) { const l = taste.likes[c]; st.styles[l.styleId] = (st.styles[l.styleId] || 0) + 1; st.bpm += l.bpm; st.n++; st.byStyle[l.styleId] = l; }
    if (st.n) st.bpm /= st.n;
    return st;
  }
  function pickFor(kind, a, exclude) {
    const ea = energyOf(a), likes = likedStats();
    let best = null;
    for (const f of folder) {
      const s = f.song, c = code(s), e = energyOf(s);
      if (taste.nots[c] || exclude.has(c)) continue;
      let base;
      if (kind === 'same') base = -Math.abs(e - ea) + (s.styleId === a.styleId ? 1.5 : 0);
      else if (kind === 'lift') { if (e <= ea) continue; base = -Math.abs(e - (ea + 2)); }
      else { if (e >= ea) continue; base = -Math.abs(e - (ea - 2)); }
      const tasteBonus = Math.min(2, (likes.styles[s.styleId] || 0) * 0.7) + (taste.likes[c] ? 0.8 : 0) + (likes.n && Math.abs(s.bpm - likes.bpm) <= 3 ? 0.3 : 0);
      const score = base + tasteBonus + Math.random() * 0.6;
      if (!best || score > best.score) best = { song: s, score, tasteBonus, e };
    }
    if (!best) return null;
    const S = best.song, why = kind === 'same' ? 'Same feel: ' + S.style + ', energy ' + best.e + ' (now ' + ea + ').'
      : kind === 'lift' ? 'Lifts the room: energy ' + ea + ' → ' + best.e + '.' : 'A breather: energy ' + ea + ' → ' + best.e + '.';
    const liked = best.tasteBonus >= 0.7 && (taste.likes[code(S)] || likes.byStyle[S.styleId]);
    return { song: S, why: liked ? 'Because you liked "' + liked.name + '". ' + why : why };
  }
  // fresh = true: avoid the three ideas on screen now ("Three different ones").
  function makeSuggestions(fresh) {
    const a = songA(); if (!a) return;
    const ex = new Set([code(a)]), b = songB(); if (b) ex.add(code(b)); if (songAfter()) ex.add(code(songAfter()));
    if (fresh) for (const g of sugs) ex.add(code(g.song));
    const out = [];
    for (const [kind, label] of [['same', 'Same vibe'], ['lift', 'Lift'], ['cool', 'Cool down']]) {
      let p = pickFor(kind, a, ex);
      if (!p) { p = pickFor('same', a, ex); if (p) p.why = (kind === 'lift' ? 'Nothing in the folder has more energy than this. ' : 'Nothing in the folder is calmer than this. ') + p.why; }
      if (p) { ex.add(code(p.song)); out.push(Object.assign({ kind: label }, p)); }
    }
    sugs = out; paintSuggestions();
  }
  function paintSuggestions() {
    const box = $('sugs'); box.innerHTML = '';
    const b = songB();
    sugs.forEach((g, i) => {
      const el = document.createElement('button'); el.className = 'sug' + (b && code(b) === code(g.song) ? ' picked' : '');
      el.dataset.control = 'suggestion'; el.dataset.i = i;
      el.innerHTML = '<em></em><b></b><span class="tag"></span>' + energyBar(energyOf(g.song)) + '<div class="why"></div>';
      el.children[0].textContent = g.kind + (b && code(b) === code(g.song) ? ' · up next' : '');
      el.children[1].textContent = g.song.name;
      el.children[2].textContent = g.song.style + ' · ' + Math.round(g.song.bpm) + ' bpm · energy ' + energyOf(g.song);
      el.querySelector('.why').textContent = g.why;
      el.onclick = () => { if (queueSong(g.song, '(' + g.kind + ') ' + g.why)) say('"' + g.song.name + '" is up next. Press an exit to go now, or let auto-mix take it.'); };
      box.appendChild(el);
    });
  }
  $('shuffleBtn').onclick = () => makeSuggestions(true);
  // Auto-mix asks for the next song here (player.state.makeNext). It plays the "Same vibe" idea.
  function makeNext() {
    try {
      const a = player.state.B || player.state.A, p = pickFor('same', a, new Set([code(player.state.A), code(a)]));
      // a song you queued always wins over auto-mix's own pick (e.g. it was pushed back by a mix that was already running)
      if (userQueued && code(userQueued) !== code(player.state.A)) return userQueued;
      if (p) { if (!userQueued || code(p.song) !== code(userQueued)) whyOf[code(p.song)] = 'Auto-mix picked it. ' + p.why; return p.song; }
    } catch (e) { /* fall through */ }
    const s = C.makeSong(songA().styleId, newSeed()); whyOf[code(s)] = 'Auto-mix: a new song in the same genre.'; return s;
  }

  // =====================================================================================================
  // 5. DECKS, EXITS, GENRE / KEY / TEMPO
  // =====================================================================================================
  let lastBar = null;                                     // the last {type:'bar'} message from the engine
  const say = (text) => { $('mixMsg').textContent = text; };
  let pickExit = 'quick';                                 // how Genre / Calmer / More upbeat mix in (page setting)

  pre.A = C.makeSong('afro', newSeed()); pre.B = null;
  { const p = pickFor('same', pre.A, new Set([code(pre.A)])); pre.B = p ? p.song : C.makeSong('afro', newSeed()); whyOf[code(pre.B)] = p ? p.why : 'Same genre.'; }

  // Queue a song as "up next". Returns false if a blend is running (it then plays after the one mixing in).
  function queueSong(song, why) {
    whyOf[code(song)] = 'You queued it. ' + (why || '');
    userQueued = song;
    if (!player) { pre.B = song; paintDecks(); makeSuggestions(); return true; }
    const r = player.queue(song); paintDecks(); paintSuggestions(); paintSongList();
    if (r === 'after') { say('A mix is running. "' + song.name + '" plays right after it (see "Then" on Deck B).'); return false; }
    return true;
  }

  // Exits. Each returns a plain sentence saying what will happen.
  function doExit(kind) {
    audio();
    const st = player.state;
    if (!st.playing) {                                   // stopped: just swap the song in now
      if (!st.B) return 'Nothing is up next. Pick a genre or an idea first.';
      const s = st.B; player.load(s); player.queue(makeNext()); paintDecks(); makeSuggestions(); paintFromSong();
      return '"' + s.name + '" is loaded. Press Play.';
    }
    const into = st.B ? '"' + st.B.name + '"' : 'the next song';
    if (kind === 'cut') return player.cut() ? 'Cutting to ' + into + ' on the next bar.' : 'Nothing is up next to cut to.';
    if (kind === 'wash') return player.wash() ? 'Washing out: ' + into + ' lands in 2 bars.' : 'Nothing is up next to wash into.';
    const did = player.nextSong(kind === 'quick' ? 4 : 16);
    if (did === 'wait') { const wait = st.armed.at - st.barA + 1; return (kind === 'quick' ? 'Quick mix' : 'Smooth blend') + ' into ' + into + ' starts ' + (wait <= 1 ? 'on the next bar.' : 'at the next 8-bar mark, in ' + bars(wait) + '.'); }
    if (did === 'quick') return 'Stepped up to a quick mix: done within 4 bars. Press again to cut.';
    if (did === 'cut') return 'Stepped up to a cut: ' + into + ' on the next bar.';
    if (did === 'wash') return 'A wash is already on its way out.';
    return 'Nothing is up next.';
  }
  for (const [id, kind] of [['exCut', 'cut'], ['exQuick', 'quick'], ['exSmooth', 'smooth'], ['exWash', 'wash']]) $(id).onclick = () => say(doExit(kind));
  for (const b of $('pickExit').children) b.onclick = () => { pickExit = b.dataset.x; for (const c of $('pickExit').children) c.classList.toggle('on', c === b); };
  $('automix').addEventListener('change', (e) => { if (player) player.setAutoMix(e.target.checked); });

  // Mix a freshly made song in with the chosen exit (Genre chips, Calmer, More upbeat). Same rules as js/app.js :51-62.
  // What you picked with Genre / Calmer / More upbeat, so the line under those buttons can follow it until it lands.
  let picked = null;                                      // { el: 'genreMsg' | 'energyMsg', label, code, landedAt }
  function paintPicked() {
    if (!picked || !player) return;
    const st = player.state, el = $(picked.el), c = picked.code;
    for (const id of ['genreMsg', 'energyMsg']) if (id !== picked.el) $(id).textContent = '';
    if (st.A && code(st.A) === c) {
      if (picked.landedAt === undefined) picked.landedAt = barCount;
      el.textContent = picked.label + ' is playing now.';
      if (barCount - picked.landedAt >= 4) { el.textContent = ''; picked = null; }
      return;
    }
    if (st.blending && st.B && code(st.B) === c) { const m = lastBar && lastBar.mix; el.textContent = picked.label + ' mixing in: ' + (m ? m.done + ' of ' + bars(m.len) : '…'); return; }
    if (st.B && code(st.B) === c) { el.textContent = picked.label + (st.armed ? ': the mix starts ' + (st.armed.at - st.barA + 1 <= 1 ? 'on the next bar.' : 'at the next 8-bar mark, in ' + bars(st.armed.at - st.barA + 1) + '.') : st.cut ? ': cutting in on the next bar.' : st.wash ? ': washing in.' : ' is up next.'); return; }
    if (st.after && code(st.after) === c) { el.textContent = picked.label + ' plays right after the mix that is running.'; return; }
    el.textContent = ''; picked = null;                 // replaced by something else you picked
  }
  function mixIn(song, why, pick) {
    audio();
    if (pick) { picked = Object.assign({ code: code(song) }, pick); }
    const st = player.state; whyOf[code(song)] = why; userQueued = song;
    if (!st.playing) { player.load(song); player.queue(makeNext()); paintDecks(); makeSuggestions(); paintFromSong(); say('"' + song.name + '" is loaded. Press Play.'); return; }
    if (st.blending) { player.queue(song); paintDecks(); say('A mix is running. "' + song.name + '" plays right after it.'); return; }
    if (st.armed || st.wash) { player.queue(song); paintDecks(); say('Up next is now "' + song.name + '". The mix that is waiting starts as planned.'); return; }
    player.queue(song); paintDecks(); paintSuggestions();
    say(doExit(pickExit)); paintPicked();
  }

  // More upbeat / Calmer: Extras.step when the engine has it (else a page FALLBACK: one rung on the style ladder).
  function stepEnergy(dir) {
    const a = songA(); let r;
    if (has.step) r = X.step(a, dir, { seed: newSeed() });
    else {
      const ladder = ['late', 'deep', 'amapiano', 'pianohouse', 'afro', 'progressive', 'club'], i = ladder.indexOf(a.styleId) + dir, word = dir > 0 ? 'More upbeat: ' : 'Calmer: ';
      if (i < 0 || i >= ladder.length) { const bpm = clamp(Math.round(a.bpm) + 2 * dir, 100, 132); r = { styleId: a.styleId, seed: newSeed(), bpm, why: word + a.style + ', ' + bpm + ' (already the end of the ladder, so the tempo moves; page fallback)' }; }
      else { const styleId = ladder[i], s = C.makeSong(styleId, newSeed()); r = { styleId, seed: s.seed, bpm: s.bpm, why: word + C.STYLES[styleId].name + ', ' + s.bpm + ' (page fallback)' }; }
    }
    const song = C.makeSong(r.styleId, r.seed); song.bpm = r.bpm;
    mixIn(song, r.why, { el: 'energyMsg', label: (dir > 0 ? 'More upbeat (' : 'Calmer (') + C.STYLES[r.styleId].name + ', ' + Math.round(r.bpm) + ' bpm)' });
  }
  $('upbeatBtn').onclick = () => stepEnergy(+1);
  $('calmerBtn').onclick = () => stepEnergy(-1);

  // Genre chips
  for (const id of C.STYLE_IDS) {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = C.STYLES[id].name; b.dataset.id = id; b.dataset.control = 'style';
    b.onclick = () => mixIn(C.makeSong(id, newSeed()), 'You picked ' + C.STYLES[id].name + '.', { el: 'genreMsg', label: C.STYLES[id].name });
    $('styles').appendChild(b);
  }
  // Key chips: the key changes on the next bar line (the chip shows "pending" until the engine says it landed).
  C.NOTE_NAMES.forEach((name, k) => {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = name; b.dataset.key = k; b.dataset.control = 'key';
    b.onclick = () => {
      if (player) { player.setKey(k); if (player.state.playing) { b.classList.add('pending'); return; } }
      else pre.A.key = k;
      paintFromSong(k);
    };
    $('keys').appendChild(b);
  });
  // Tempo
  let draggingTempo = false;
  $('tempo').addEventListener('pointerdown', () => { draggingTempo = true; });
  $('tempo').addEventListener('change', () => { draggingTempo = false; });
  $('tempo').addEventListener('input', (e) => { const v = +e.target.value; if (player) player.setTempo(v); else pre.A.bpm = v; $('bpm').textContent = v; });

  // Like / Not this for the song that is playing
  $('likeNow').onclick = () => { toggleLike(songA()); };
  $('notNow').onclick = () => {
    const a = songA(); taste.nots[code(a)] = tasteEntry(a); delete taste.likes[code(a)]; saveTaste();
    makeSuggestions(); paintDecks(); paintSongList();
    if (player && player.state.playing) say('Not this: noted, it will not be suggested again. ' + doExit('quick'));
    else say('Not this: noted, it will not be suggested again.');
  };
  function toggleLike(s) {
    const c = code(s);
    if (taste.likes[c]) delete taste.likes[c]; else { taste.likes[c] = tasteEntry(s); delete taste.nots[c]; }
    saveTaste(); makeSuggestions(); paintDecks(); paintSongList();
  }

  // ---- painting the decks ----
  function paintMap(el, song, bar, opts) {
    // The song map: one coloured block per section, sized by its bars, and a playhead. Rebuilt only when the song changes.
    if (el.dataset.code !== code(song)) {
      el.dataset.code = code(song); el.innerHTML = '';
      song.sections.forEach((sec, i) => {
        const d = document.createElement('div'); d.className = 'sec'; d.style.width = (sec.bars / song.totalBars * 100) + '%';
        d.style.background = SEC_COLOR[sec.name] || '#555'; d.textContent = sec.name; d.title = sec.name + ': bars ' + (sec.start + 1) + '–' + (sec.start + sec.bars);
        if (opts.jump) { d.dataset.control = 'jump-section'; d.dataset.i = i; }   // clicks are caught on the whole map (below)
        el.appendChild(d);
      });
      const ph = document.createElement('i'); ph.className = 'ph'; el.appendChild(ph);
    }
    const secs = el.querySelectorAll('.sec');
    song.sections.forEach((sec, i) => { secs[i].classList.toggle('cur', bar >= sec.start && bar < sec.start + sec.bars); secs[i].classList.toggle('past', bar >= sec.start + sec.bars); });
    el.querySelector('.ph').style.left = (clamp(bar, 0, song.totalBars) / song.totalBars * 100) + '%';
  }
  const SEC_COLOR = { Intro: '#5b8fd6', Build: '#3fd0b6', Groove: '#f2b544', Breakdown: '#b08cff', Drop: '#ff7a59', Outro: '#8a7a6a' };

  // Song-map clicks are caught on the map itself on pointerdown (not on each block's click). Why: the map can be
  // rebuilt between pressing and releasing the mouse (a new song arriving), and then the browser sends no "click" at all.
  $('mapA').addEventListener('pointerdown', (e) => { const s = e.target.closest('.sec'); if (s && s.dataset.i !== undefined) { e.preventDefault(); jumpTo(+s.dataset.i); } });
  $('mapA').addEventListener('click', (e) => { if (e.detail === 0) { const s = e.target.closest('.sec'); if (s) jumpTo(+s.dataset.i); } });   // keyboard / scripted clicks
  let jumpAskedAt = -99, jumpWant = null;                 // which bar message the jump was asked on, and where to
  const jumpSay = (text, refused) => { $('jumpMsg').textContent = text; $('jumpMsg').classList.toggle('no', !!refused); };
  // Why the engine would refuse a jump, in plain words (read from the engine's own state, not a page copy).
  function whyNoJump(i) {
    const st = player.state;
    if (st.blending) return 'Can\'t jump while a mix is running. Wait until the new song has landed.';
    if (st.armed) return 'Can\'t jump while a mix is waiting to start (it starts at the next 8-bar mark).';
    if (st.wash) return 'Can\'t jump during a Wash.';
    if (st.cut) return 'Can\'t jump: a Cut is landing on the next bar.';
    if (st.safe) return 'Can\'t jump: the safety loop is on. Press an exit to move on.';
    if (i === 5) return 'Can\'t jump to the Outro unless Auto-mix is on and a song is up next (otherwise the song loops back to the Groove).';
    return 'Can\'t jump right now.';
  }
  function jumpTo(i) {
    if (!has.jump) { jumpSay('Jumping is coming (the engine has no jumpTo yet).', true); return; }
    audio();
    const a = songA(), sec = a.sections[i];
    if (!sec) return;
    if (!player.state.playing) { jumpSay('Press Play first, then click a section to jump to it.', true); return; }
    const r = player.jumpTo(i);                          // true / false, or { ok, why } from a newer engine
    const ok = r === true || !!(r && r.ok === true);
    jumpAskedAt = barCount;
    if (ok) { jumpWant = sec.name; jumpSay('Jumping to the ' + sec.name + ' on the next bar.'); }
    else {
      // the engine says why in plain words (player.state.jumpWhy); the page's own guess is only the fallback
      const why = (r && typeof r.why === 'string' && r.why) || player.state.jumpWhy;
      jumpWant = null; jumpSay(why ? 'Can\'t jump: ' + why + '.' : whyNoJump(i), true);
    }
  }

  function paintDecks() {
    const a = songA(), b = songB(), st = player && player.state;
    $('aName').textContent = a.name;
    $('aTag').textContent = a.style + ' · code ' + code(a) + (taste.likes[code(a)] ? ' · liked' : '');
    $('aEnergy').innerHTML = energyOf(a) + '<small style="display:inline;margin-left:3px">/10</small>';
    $('likeNow').classList.toggle('liked', !!taste.likes[code(a)]); $('likeNow').textContent = taste.likes[code(a)] ? 'Liked' : 'Like';
    if (b) {
      $('bName').textContent = b.name; $('bTag').textContent = b.style + ' · code ' + code(b);
      $('bKey').textContent = keyName(engineKey(), b.mode); $('bBpm').textContent = Math.round(b.bpm);
      $('bEnergy').innerHTML = energyOf(b) + '<small style="display:inline;margin-left:3px">/10</small>';
      $('bWhy').textContent = 'Why: ' + (whyOf[code(b)] || 'Picked for you.');
      $('bWhy').classList.toggle('mine', !!(userQueued && code(userQueued) === code(b)));
    } else { $('bName').textContent = '-'; $('bTag').textContent = ''; $('bWhy').textContent = 'Nothing queued. Pick an idea below.'; }
    const then = songAfter();
    $('bThen').textContent = then ? 'Then: "' + then.name + '" (' + then.style + '), right after this mix. ' + (whyOf[code(then)] || '') : '';
    for (const c of $('styles').children) { c.classList.toggle('on', c.dataset.id === a.styleId); c.classList.toggle('pending', !!(b && st && (st.armed || st.blending || st.wash || st.cut) && c.dataset.id === b.styleId && b.styleId !== a.styleId)); }
  }
  // Key, mode, chord and tempo shown before any bar message exists (stopped): from the song itself.
  function paintFromSong(keyOverride) {
    const a = songA(), key = keyOverride !== undefined ? keyOverride : (player ? (player.state.pendingKey !== null ? player.state.pendingKey : player.state.key) : a.key);
    paintHarmony(key, a.mode, a.prog[0], C.chordName(key, a.mode, a.prog[0]));
    paintTempo(player ? player.state.bpm : a.bpm);
  }
  function paintHarmony(key, mode, chordDeg, chord) {
    const waiting = player && player.state.pendingKey !== null ? player.state.pendingKey : -1;   // a key asked for but not landed yet
    for (const b of $('keys').children) { b.classList.toggle('on', +b.dataset.key === key); b.classList.toggle('pending', +b.dataset.key === waiting && waiting !== key); }
    $('modeLabel').textContent = '· ' + keyName(key, mode) + (mode === 'dorian' ? ': a brighter minor' : mode === 'major' ? ': the bright, happy scale' : '');
    $('aKey').textContent = keyName(key, mode);
    $('aChord').textContent = chord;
    $('keyLabel').innerHTML = 'You\'re in <b></b>: light keys fit, gold = this chord (<b></b>)';
    $('keyLabel').children[0].textContent = keyName(key, mode); $('keyLabel').children[1].textContent = chord;
    if (piano) piano.setHarmony(C.scalePitchClasses(key, mode), C.chordPitchClasses(key, mode, chordDeg));
    paintNextChord(key, mode);
  }
  // "Next chord": chords change every 2 bars, following the song's 4-chord loop (Composer.barNotes uses song.prog the same way).
  function paintNextChord(key, mode) {
    const a = songA(), bar = lastBar ? lastBar.bar : 0, el = $('nextChord');
    if (!a || !a.prog || !C.chordName) { el.textContent = ''; return; }
    const at = bar - (bar % 2) + 2, deg = a.prog[Math.floor(at / 2) % 4];
    el.innerHTML = 'next chord: <b></b> <span class="muted"></span>';
    el.children[0].textContent = C.chordName(key, mode, deg);
    el.children[1].textContent = at - bar === 1 ? '(next bar)' : '(in 2 bars)';
  }
  function paintTempo(bpm) { $('bpm').textContent = Math.round(bpm); $('aBpm').textContent = Math.round(bpm); if (!draggingTempo) $('tempo').value = Math.round(bpm); }

  // Play / Stop
  $('play').onclick = async () => {
    audio(); await ctx.resume();
    if (player.state.playing) player.stop(); else player.start();
    paintPlay();
  };
  function paintPlay() { const on = !!(player && player.state.playing); $('play').classList.toggle('on', on); $('play').textContent = on ? 'Stop' : 'Play'; }
  $('volume').addEventListener('input', (e) => { if (band) band.setVolume(e.target.value / 80); });

  // =====================================================================================================
  // 6. PIANO (js/piano.js: mouse, computer keys, MIDI)
  // =====================================================================================================
  piano = Piano.createPiano($('pianoKeys'), {
    getBand: audio,
    onOctave: (o) => { $('octave').textContent = (o > 0 ? '+' : '') + o; },
    onSustain: (on) => { $('sustain').textContent = on ? 'sustain' : ''; },
    onMIDIDevices: (names) => { $('midiMsg').textContent = names.length ? 'Connected: ' + names.join(', ') : 'No MIDI keyboard connected.'; },
  });
  let snapOn = false;
  $('snap').addEventListener('change', (e) => { snapOn = e.target.checked; piano.setSnap(snapOn); });
  $('pianoVol').addEventListener('input', (e) => { if (band) band.setPianoVolume(e.target.value / 100); });
  $('midiBtn').onclick = async () => { audio(); $('midiMsg').textContent = 'Asking Chrome for MIDI…'; const r = await piano.connectMIDI(); $('midiMsg').textContent = r.message; };
  // Space is the sustain pedal (piano.js), so a clicked button must not keep focus or Space would press it again.
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b) b.blur(); });
  // Flash the band's notes on the piano, folded into the three octaves on screen (C3..B5).
  function flashBand(sounding) {
    if (!piano.flash || !sounding) return;
    for (let m of sounding) { m = Math.round(m); if (!isFinite(m)) continue; while (m < 48) m += 12; while (m > 83) m -= 12; piano.flash(m, 160); }
  }

  // =====================================================================================================
  // 7. TRACK VIEW AND CLOSE-UP
  // =====================================================================================================
  const LANE_H = 24, RULER = 34;
  const COLOR = { kick: '#ff7a59', drums: '#ff9f6e', clap: '#ffc07a', shaker: '#c9b28f', hats: '#e0d4b8', bass: '#ff5d8f',
    strings: '#b08cff', pluck: '#3fd0b6', guitar: '#7fe0c9', sax: '#c69bff', bells: '#ffe9a8', keys: '#f2b544' };
  const EXTRA_COLOR = '#8fb8ff';
  const view = { pxPerBar: 0, scroll: 0, follow: true, fitted: true };    // scroll = the first bar on the left edge
  const tc = $('trackCanvas'), tg = tc.getContext('2d');

  // The engine's note list for one bar, with your edits (cached: the list only changes with song, bar, key or edits).
  let noteCache = new Map();
  function engineKey() { return player ? player.state.key : songA().key; }
  function editsFor(song) { return has.edits && player ? player.getNoteEdits(code(song)) : []; }
  function notesAt(song, bar, edits, ek) {
    const k = code(song) + '|' + bar + '|' + engineKey() + '|' + ek;
    let n = noteCache.get(k);
    if (!n) {
      const sec = C.sectionAt(song, bar), key = engineKey();
      n = (has.barNotes ? C.barNotes(song, bar, { key, mode: song.mode }, edits) : fallbackNotes(song, bar, key))
        .filter((x) => sec.levels[x.layer] > 0 || forceOf(x.layer) === 'on');       // only what this section actually plays
      if (noteCache.size > 4000) noteCache = new Map();
      noteCache.set(k, n);
    }
    return n;
  }
  // FALLBACK (only when Composer.barNotes is missing): the same conversion as the mixer's note switch (mixer.js :243-256).
  function fallbackNotes(song, bar, key) {
    const mode = song.mode, cd = song.prog[Math.floor(bar / 2) % 4], shift = C.keyCents(key) / 100;
    return C.songEvents(song, bar).map((e, i) => {
      let play = [];
      switch (e.layer) {
        case 'guitar': play = e.cds.map((d) => C.chordNote(mode, cd, d, -1)); break;
        case 'bass': play = [C.bassNote(key, mode, cd, e.cd, e.up)]; break;
        case 'strings': play = e.voicing.map(([d, o]) => C.chordNote(mode, cd, d, o)); break;
        case 'pluck': play = [C.chordNote(mode, cd, e.cd, e.oct)]; break;
        case 'keys': play = e.cds.map((d) => C.chordNote(mode, cd, d, 0)); break;
        case 'sax': case 'bells': play = [C.scaleNote(mode, e.sd, e.oct)]; break;
      }
      const sounding = e.layer === 'bass' ? play : play.map((m) => m + shift);
      return { id: e.layer + ':' + e.step + ':f' + i, layer: e.layer, step: e.step, dur: e.dur || 0.6, vel: e.vel, play, sounding, open: e.open, hi: e.hi, riff: e.riff, locked: true };
    });
  }
  // Extra instruments' notes, for their lanes (Extras.events).
  const extraCache = new Map();
  function extraNotesAt(song, bar, x) {
    const k = code(song) + '|' + bar + '|' + x.id;
    let n = extraCache.get(k);
    if (!n) { try { n = X.events(song, bar, x.def) || []; } catch (e) { n = []; } if (extraCache.size > 3000) extraCache.clear(); extraCache.set(k, n); }
    return n;
  }
  // Each lane's pitch range across the whole song (so notes sit high or low in their lane), cached per song + key.
  const rangeCache = {};
  function laneRange(song, layer, edits, ek) {
    const k = code(song) + '|' + engineKey() + '|' + layer + '|' + ek;
    if (!rangeCache[k]) {
      let lo = 999, hi = -999;
      for (let b = 0; b < song.totalBars; b++) for (const n of notesAt(song, b, edits, ek)) if (n.layer === layer) for (const m of n.sounding) { lo = Math.min(lo, m); hi = Math.max(hi, m); }
      if (Object.keys(rangeCache).length > 200) rangeCacheClear();   // keyed by force and edits too, so keep it small
      rangeCache[k] = lo > hi ? [60, 72] : [lo - 1, hi + 1];
    }
    return rangeCache[k];
  }

  // ---------- the waveform overview on each deck (like a DJ player's) ----------
  // Not a recording: it is drawn from the engine's note list for the whole song. Per beat, three bands:
  // low (kick, bass) in red, middle (chords and tunes) in gold, high (shakers, hats, claps, hand drums) in teal.
  const BAND = { kick: 0, bass: 0, strings: 1, pluck: 1, guitar: 1, sax: 1, bells: 1, keys: 1, clap: 2, shaker: 2, hats: 2, drums: 2 };
  const waveCache = {};
  function waveData(song) {
    const c = code(song); if (waveCache[c]) return waveCache[c];
    const beats = song.totalBars * 4, d = [new Float32Array(beats), new Float32Array(beats), new Float32Array(beats)];
    for (let b = 0; b < song.totalBars; b++) {
      const lv = C.sectionAt(song, b).levels, list = has.barNotes ? C.barNotes(song, b, { key: song.key, mode: song.mode }) : fallbackNotes(song, b, song.key);
      for (const n of list) { const L = lv[n.layer] || 0; if (L > 0) d[BAND[n.layer]][b * 4 + Math.min(3, Math.floor(n.step / 4))] += n.vel * L * Math.max(1, (n.sounding || []).length * 0.5); }
    }
    for (const arr of d) { let mx = 0.001; for (const v of arr) mx = Math.max(mx, v); for (let i = 0; i < arr.length; i++) arr[i] = Math.sqrt(arr[i] / mx); }
    return (waveCache[c] = d);
  }
  const waveImg = {};
  function drawWave(cvEl, song, posBars) {
    const h = cvEl.id === 'waveB' ? 38 : 62,   // fixed: reading clientHeight here shrank the canvas 2px on every resize (it collapsed during a mix)
      w = sizeCanvas(cvEl, h), g = cvEl.getContext('2d'), k = code(song) + '|' + w + '|' + h;
    let img = waveImg[cvEl.id];
    if (!img || img.k !== k) {                            // draw the still picture once per song and size
      const off = document.createElement('canvas'), dpr = window.devicePixelRatio || 1; off.width = w * dpr; off.height = h * dpr;
      const o = off.getContext('2d'); o.scale(dpr, dpr);
      const d = waveData(song), beats = d[0].length, mid = h / 2, colW = w / beats;
      for (const sec of song.sections) { o.fillStyle = SEC_COLOR[sec.name]; o.globalAlpha = 0.07; o.fillRect(sec.start * 4 * colW, 0, sec.bars * 4 * colW, h); }
      o.globalAlpha = 1;
      for (let i = 0; i < beats; i++) {
        const x = i * colW, cw = Math.max(1, colW - 0.6), lo = d[0][i] * mid * 0.95, md = d[1][i] * mid * 0.75, hi = d[2][i] * mid * 0.5;
        o.fillStyle = '#ff5d3a'; o.fillRect(x, mid - lo, cw, lo * 2);
        o.fillStyle = 'rgba(242,181,68,0.9)'; o.fillRect(x, mid - md, cw, md * 2);
        o.fillStyle = 'rgba(63,208,182,0.95)'; o.fillRect(x, mid - hi, cw, hi * 2);
      }
      img = waveImg[cvEl.id] = { k, off };
    }
    g.clearRect(0, 0, w, h); g.drawImage(img.off, 0, 0, w, h);
    const px = clamp(posBars / song.totalBars, 0, 1) * w;
    g.fillStyle = 'rgba(12,9,8,0.55)'; g.fillRect(0, 0, px, h);          // the part already played is dimmed
    g.fillStyle = '#fff'; g.shadowColor = '#fff'; g.shadowBlur = 6; g.fillRect(px - 1, 0, 2, h); g.shadowBlur = 0;
  }

  // The lanes: 12 core instruments plus any extras the engine has.
  function extrasList() { return has.extras && player ? player.extras() : []; }
  function lanes() { return LAYERS.map((l) => ({ id: l, name: LABEL[l], color: COLOR[l] })).concat(extrasList().map((x) => ({ id: x.id, name: x.def.name, color: EXTRA_COLOR, extra: x }))); }
  let laneSig = '';
  function paintLaneNames() {
    const L = lanes(), sig = L.map((l) => l.id).join(',') + '|' + (cu.layer || '');
    if (sig === laneSig) return; laneSig = sig;
    const box = $('laneNames'); box.innerHTML = '';
    const ruler = document.createElement('div'); ruler.style.cssText = 'height:' + RULER + 'px;font-size:10px;color:var(--muted);padding:5px 8px'; ruler.textContent = 'bar →'; box.appendChild(ruler);
    L.forEach((l, i) => {
      const b = document.createElement('button'); b.style.top = (RULER + i * LANE_H) + 'px'; b.style.height = LANE_H + 'px';
      b.innerHTML = '<i></i><span></span>'; b.firstChild.style.background = l.color; b.lastChild.textContent = l.name;
      b.dataset.control = 'lane-open'; b.dataset.layer = l.id; b.title = 'Open ' + l.name + ' big';
      b.classList.toggle('sel', cu.layer === l.id);
      b.onclick = () => openCloseup(l.id);
      box.appendChild(b);
    });
    const h = RULER + L.length * LANE_H; box.style.height = h + 'px'; $('track').style.height = h + 'px';
  }

  // Where the music is right now, in bars (fractional), worked out from the engine's last bar message and its clock.
  function playPos() {
    if (!lastBar || !player) return { bar: 0, frac: 0 };
    const sec = 240 / lastBar.bpm, frac = player.state.playing ? clamp((ctx.currentTime - lastBar.t) / sec, 0, 0.999) : 0;
    return { bar: lastBar.bar, frac };
  }

  function sizeCanvas(cv, cssH) {
    const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1, w = Math.max(50, Math.round(r.width));
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(cssH * d)) { cv.width = Math.round(w * d); cv.height = Math.round(cssH * d); cv.style.height = cssH + 'px'; }
    cv.getContext('2d').setTransform(d, 0, 0, d, 0, 0);
    return w;
  }
  const visibleBars = (w) => w / view.pxPerBar;
  function fit(w) { const a = songA(); view.pxPerBar = w / a.totalBars; view.scroll = 0; view.fitted = true; }
  function zoom(f, anchorBar) {
    const w = tc.getBoundingClientRect().width || 1000, a = songA(), min = w / a.totalBars, old = view.pxPerBar;
    view.pxPerBar = clamp(old * f, min, 400); view.fitted = view.pxPerBar <= min + 0.01;
    const anchor = anchorBar === undefined ? view.scroll + visibleBars(w) / 2 : anchorBar;   // keep this bar where it was
    view.scroll = clamp(anchor - (anchor - view.scroll) * old / view.pxPerBar, 0, Math.max(0, a.totalBars - visibleBars(w)));
  }
  $('zoomIn').onclick = () => zoom(1.6);
  $('zoomOut').onclick = () => zoom(1 / 1.6);
  $('zoomFit').onclick = () => fit(tc.getBoundingClientRect().width);
  $('followBtn').onclick = () => { view.follow = !view.follow; $('followBtn').classList.toggle('on', view.follow); };
  tc.dataset.control = 'track-wheel';
  tc.addEventListener('wheel', (e) => {
    const w = tc.getBoundingClientRect().width, a = songA();
    if (e.metaKey || e.ctrlKey) { e.preventDefault(); const bar = view.scroll + (e.offsetX / view.pxPerBar); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, bar); return; }
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
    if (!dx) return;                                    // plain up/down scroll still scrolls the page
    e.preventDefault();
    view.scroll = clamp(view.scroll + dx / view.pxPerBar, 0, Math.max(0, a.totalBars - visibleBars(w)));
    if (view.follow) { view.follow = false; $('followBtn').classList.remove('on'); }
  }, { passive: false });

  function drawTrack() {
    const a = songA(), L = lanes(), H = RULER + L.length * LANE_H, w = sizeCanvas(tc, H);
    if (!view.pxPerBar || (view.fitted && Math.abs(view.pxPerBar - w / a.totalBars) > 0.01)) fit(w);
    const pos = playPos(), now = pos.bar + pos.frac;
    if (view.follow && !view.fitted) view.scroll = clamp(now - visibleBars(w) * 0.3, 0, Math.max(0, a.totalBars - visibleBars(w)));
    const ppb = view.pxPerBar, pps = ppb / 16, x0 = (bar) => (bar - view.scroll) * ppb;
    tg.clearRect(0, 0, w, H);
    // section bands behind everything + the ruler
    for (const sec of a.sections) {
      const xa = x0(sec.start), xb = x0(sec.start + sec.bars); if (xb < 0 || xa > w) continue;
      tg.fillStyle = SEC_COLOR[sec.name]; tg.globalAlpha = 0.09; tg.fillRect(xa, RULER, xb - xa, H - RULER);
      tg.globalAlpha = 0.85; tg.fillRect(xa, 0, xb - xa - 1, 6); tg.globalAlpha = 1;
      tg.fillStyle = '#a89a8a'; tg.font = '11px -apple-system, system-ui, sans-serif';
      // the label sits in the visible part of its section, and only if it fits there (else it ran into the next label)
      const lx = Math.max(xa, 0) + 4, room = Math.min(xb, w) - lx - 6;
      if (room >= tg.measureText(sec.name).width) tg.fillText(sec.name, lx, 18);
    }
    const b0 = Math.max(0, Math.floor(view.scroll)), b1 = Math.min(a.totalBars - 1, Math.ceil(view.scroll + visibleBars(w)));
    tg.fillStyle = 'rgba(255,255,255,0.05)';
    const every = [1, 2, 4, 8, 16].find((n) => n * ppb >= 30) || 16;          // label every N bars, at least 30 px apart
    tg.font = '10px system-ui';
    for (let b = b0; b <= b1 + 1; b++) {
      const x = Math.round(x0(b)) + 0.5;
      tg.fillStyle = b % 8 === 0 ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.05)'; tg.fillRect(x, RULER, 1, H - RULER);
      if (b % every === 0 && b < a.totalBars) { tg.fillStyle = '#7d6f62'; tg.fillText(String(b + 1), x + 3, RULER - 4); }
    }
    // lane separators
    tg.fillStyle = 'rgba(255,255,255,0.04)'; L.forEach((l, i) => { if (i % 2) tg.fillRect(0, RULER + i * LANE_H, w, LANE_H); });
    // notes
    const edits = editsFor(a), ek = JSON.stringify(edits) + '|' + JSON.stringify(player ? player.state.force : pre.force), laneIndex = {}; L.forEach((l, i) => { laneIndex[l.id] = i; });
    for (let b = b0; b <= b1; b++) {
      const bx = x0(b);
      for (const n of notesAt(a, b, edits, ek)) {
        const li = laneIndex[n.layer]; if (li === undefined) continue;
        const top = RULER + li * LANE_H + 3, hh = LANE_H - 6, off = forceOf(n.layer) === 'off';
        tg.globalAlpha = (n.muted || off ? 0.18 : 0.45 + 0.55 * Math.min(1, n.vel));
        tg.fillStyle = n.muted ? '#666' : COLOR[n.layer];
        const x = bx + n.step * pps, wd = Math.max(1.5, (n.dur || 0.5) * pps - (pps > 4 ? 1 : 0));
        if (n.sounding && n.sounding.length) {
          const [lo, hi] = laneRange(a, n.layer, edits, ek), span = Math.max(1, hi - lo);
          for (const m of n.sounding) { const y = top + hh - ((m - lo) / span) * hh; tg.fillRect(x, y - 1.5, wd, 3); }
        } else {
          const half = n.layer === 'hats' ? (n.open ? 0 : 1) : n.layer === 'drums' ? (n.hi ? 0 : 1) : -1;
          if (half < 0) tg.fillRect(x, top + 2, Math.max(1.5, Math.min(wd, pps * 0.8)), hh - 4);
          else tg.fillRect(x, top + half * hh / 2, Math.max(1.5, Math.min(wd, pps * 0.8)), hh / 2 - 1);
        }
      }
      for (const l of L) if (l.extra && has.events) {
        const li = laneIndex[l.id], top = RULER + li * LANE_H + 3, hh = LANE_H - 6;
        // drum extras only play while the song's kick plays (see mixer.js bookExtras), so only draw them there
        if (l.extra.def.kind === 'drum' && !(C.sectionAt(a, b).levels.kick > 0)) continue;
        tg.fillStyle = EXTRA_COLOR; tg.globalAlpha = l.extra.on ? 0.85 : 0.2;
        for (const e of extraNotesAt(a, b, l.extra)) {
          const pos = e.sd !== undefined ? e.sd + 7 * (e.oct || 0) : (e.cd !== undefined ? e.cd + 7 * (e.oct || 0) : 5);
          const y = top + hh - (clamp(pos, 0, 14) / 14) * hh;
          tg.fillRect(bx + e.step * pps, y - 1.5, Math.max(1.5, (e.dur || 1) * pps - 1), 3);
        }
      }
    }
    tg.globalAlpha = 1;
    // where the close-up is looking
    if (cu.layer && laneIndex[cu.layer] !== undefined) {
      tg.strokeStyle = 'rgba(242,181,68,0.8)'; tg.lineWidth = 1;
      tg.strokeRect(x0(cu.bar0) + 0.5, RULER + laneIndex[cu.layer] * LANE_H + 0.5, cu.bars * ppb - 1, LANE_H - 1);
    }
    // playhead
    const px = x0(now);
    if (px >= 0 && px <= w) { tg.fillStyle = '#fff'; tg.shadowColor = '#fff'; tg.shadowBlur = 8; tg.fillRect(px - 1, 0, 2, H); tg.shadowBlur = 0; }
  }

  // ---------- the close-up: one instrument, big, as a piano roll you can edit ----------
  const cu = { layer: null, bar0: 0, bars: 4, sel: null, rows: [], geom: null, songCode: null };
  has.onlyBar = (() => {
    try {
      if (!has.edits) return false;
      const s = C.makeSong('afro', 1), ctx0 = { key: s.key, mode: s.mode }, k = C.barNotes(s, 16, ctx0, []).find((n) => n.layer === 'kick');
      if (!k) return false;
      const ed = [{ op: 'mute', id: k.id, onlyBar: 16 }];
      const on16 = C.barNotes(s, 16, ctx0, ed).find((n) => n.id === k.id), on17 = C.barNotes(s, 17, ctx0, ed).find((n) => n.id === k.id);
      return !!(on16 && on16.muted && on17 && !on17.muted);
    } catch (e) { return false; }
  })();
  $('onlyBarWrap').hidden = !has.onlyBar;
  // Undo: for each song, a stack of earlier edit lists (the page keeps lists it sent, never the music).
  const undoStack = {};
  const cv = $('cuCanvas'), cg = cv.getContext('2d');
  const DRUM_ROWS = { kick: [['Kick', () => true]], clap: [['Clap', () => true]], shaker: [['Shaker', () => true]],
    hats: [['Open hat', (n) => n.open], ['Closed hat', (n) => !n.open]], drums: [['High drum', (n) => n.hi], ['Low drum', (n) => !n.hi]] };
  const isExtra = (id) => !LABEL[id];
  function openCloseup(layer) {
    cu.layer = layer; cu.sel = null;
    const loop = layer === 'sax' || layer === 'keys' ? 8 : 4; cu.bars = loop;
    const now = lastBar ? lastBar.bar : 0; cu.bar0 = Math.floor(now / cu.bars) * cu.bars;
    for (const b of $('cuBars').children) b.classList.toggle('on', +b.dataset.n === cu.bars);
    $('closeup').hidden = false; laneSig = '';
    requestAnimationFrame(() => $('closeup').scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    const ed = has.edits && !isExtra(layer);
    for (const id of ['nMute', 'nUnmute', 'nHigher', 'nLower', 'nLouder', 'nSofter', 'nReset', 'nUndo']) $(id).disabled = !ed;
    cu.songCode = code(songA()); $('cuBanner').hidden = true;
    $('cuMsg').textContent = isExtra(layer) ? 'Added instruments show their notes here; change their sound with "Edit sound" in the strip.' : (has.edits ? '' : 'Note editing is coming (the engine has no setNoteEdits yet).');
    paintSel();
  }
  $('cuClose').onclick = () => { cu.layer = null; cu.sel = null; $('closeup').hidden = true; laneSig = ''; };
  $('cuPrev').onclick = () => { cu.bar0 = Math.max(0, cu.bar0 - cu.bars); };
  $('cuNext').onclick = () => { cu.bar0 = Math.min(songA().totalBars - cu.bars, cu.bar0 + cu.bars); };
  $('cuNow').onclick = () => { const now = lastBar ? lastBar.bar : 0; cu.bar0 = Math.floor(now / cu.bars) * cu.bars; };
  for (const b of $('cuBars').children) b.onclick = () => { cu.bars = +b.dataset.n; cu.bar0 = Math.floor(cu.bar0 / cu.bars) * cu.bars; for (const c of $('cuBars').children) c.classList.toggle('on', c === b); };

  // Rows for the close-up: drum names, or one row per piano key across the notes in view.
  function cuNotes() {
    const a = songA(), edits = editsFor(a), ek = JSON.stringify(edits), out = [];
    for (let b = cu.bar0; b < Math.min(a.totalBars, cu.bar0 + cu.bars); b++) {
      if (isExtra(cu.layer)) { const x = extrasList().find((e) => e.id === cu.layer); if (x && has.events) for (const e of extraNotesAt(a, b, x)) out.push({ bar: b, n: { id: 'x', layer: cu.layer, step: e.step, dur: e.dur, vel: e.vel, sounding: [], extraPos: e.sd !== undefined ? e.sd + 7 * (e.oct || 0) : e.cd !== undefined ? e.cd + 7 * (e.oct || 0) : null } }); continue; }
      // the close-up shows every note of the pattern, also in sections where it rests (dimmed), so you can edit ahead
      const all = has.barNotes ? C.barNotes(a, b, { key: engineKey(), mode: a.mode }, edits) : fallbackNotes(a, b, engineKey());
      const sec = C.sectionAt(a, b);
      for (const n of all) if (n.layer === cu.layer) out.push({ bar: b, n, resting: !(sec.levels[n.layer] > 0) });
    }
    return out;
  }
  function drawCloseup() {
    if (!cu.layer) return;
    const a = songA(), w = sizeCanvas(cv, 300), H = 300, LEFT = 74, list = cuNotes();
    let rows;                                          // [{label, match(n, pitch) | pitch, fits}]
    if (DRUM_ROWS[cu.layer]) rows = DRUM_ROWS[cu.layer].map(([label, f]) => ({ label, match: f }));
    else if (isExtra(cu.layer)) rows = Array.from({ length: 15 }, (_, i) => ({ label: 'step ' + (14 - i), pos: 14 - i }));
    else {
      let lo = 999, hi = -999; for (const { n } of list) for (const m of n.sounding) { lo = Math.min(lo, m); hi = Math.max(hi, m); }
      if (lo > hi) { lo = 60; hi = 72; }
      lo -= 2; hi += 2; const key = engineKey(), scale = C.scalePitchClasses(key, a.mode);
      rows = []; for (let m = hi; m >= lo; m--) rows.push({ label: C.NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1), pitch: m, fits: scale.includes(((m % 12) + 12) % 12) });
    }
    cu.rows = rows;
    const rh = Math.max(6, Math.min(40, (H - 20) / rows.length)), top = 20, ppb = (w - LEFT) / cu.bars, pps = ppb / 16;
    cu.geom = { LEFT, top, rh, ppb, pps };
    cg.clearRect(0, 0, w, H);
    rows.forEach((r, i) => {
      cg.fillStyle = r.fits === false ? '#140f0c' : (i % 2 ? '#1b1511' : '#201914'); cg.fillRect(LEFT, top + i * rh, w - LEFT, rh);
      cg.fillStyle = r.fits === false ? '#6d6156' : '#d8cbb8'; cg.font = Math.min(12, rh - 1) + 'px system-ui'; if (rh >= 8 || i % 2 === 0) cg.fillText(r.label, 6, top + i * rh + rh * 0.75);
    });
    for (let b = 0; b <= cu.bars; b++) for (let s = 0; s < 16; s += 4) {
      const x = LEFT + b * ppb + s * pps; cg.fillStyle = s === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.06)'; cg.fillRect(x, top, 1, H - top);
      if (s === 0 && b < cu.bars) { cg.fillStyle = '#a89a8a'; cg.font = '11px system-ui'; const sec = C.sectionAt(a, cu.bar0 + b); cg.fillText('bar ' + (cu.bar0 + b + 1) + ' · ' + sec.name, x + 4, 13); }
    }
    for (const { bar, n, resting } of list) {
      const x = LEFT + (bar - cu.bar0) * ppb + n.step * pps, wd = Math.max(3, (n.dur || 0.5) * pps - 1);
      const sel = cu.sel && cu.sel.id === n.id && (cu.sel.loop > 1 ? cu.sel.bar % cu.sel.loop === bar % cu.sel.loop : true);
      cg.globalAlpha = n.muted ? 0.3 : resting ? 0.35 : 0.5 + 0.5 * Math.min(1, n.vel);
      cg.fillStyle = n.muted ? '#777' : (COLOR[n.layer] || EXTRA_COLOR);
      rows.forEach((r, i) => {
        const hit = r.match ? r.match(n) : r.pos !== undefined ? n.extraPos === r.pos || (n.extraPos === null && r.pos === 7) : n.sounding.some((m) => Math.round(m) === r.pitch);
        if (!hit) return;
        cg.fillRect(x, top + i * rh + 1, wd, rh - 2);
        if (n.muted) { cg.strokeStyle = '#ddd'; cg.globalAlpha = 0.6; cg.beginPath(); cg.moveTo(x, top + i * rh + 1); cg.lineTo(x + wd, top + (i + 1) * rh - 1); cg.stroke(); cg.globalAlpha = 0.3; }
        if (sel) { cg.globalAlpha = 1; cg.strokeStyle = '#fff'; cg.lineWidth = 2; cg.strokeRect(x - 1, top + i * rh, wd + 2, rh); cg.lineWidth = 1; }
      });
    }
    cg.globalAlpha = 1;
    const pos = playPos(), now = pos.bar + pos.frac;
    if (now >= cu.bar0 && now < cu.bar0 + cu.bars) { cg.fillStyle = '#fff'; cg.fillRect(LEFT + (now - cu.bar0) * ppb - 1, top, 2, H - top); }
    $('cuTitle').textContent = (LABEL[cu.layer] || (extrasList().find((x) => x.id === cu.layer) || { def: { name: cu.layer } }).def.name) + ' close-up';
    $('cuRange').textContent = 'bars ' + (cu.bar0 + 1) + '–' + (cu.bar0 + cu.bars) + ' of ' + a.totalBars + (DRUM_ROWS[cu.layer] ? '' : ' · light rows fit the key');
  }
  // Click in the close-up: on a note = pick it; on an empty spot = add a note there.
  cv.dataset.control = 'cu-canvas';
  cv.addEventListener('click', (e) => {
    if (!cu.geom || !cu.layer) return;
    const { LEFT, top, rh, ppb, pps } = cu.geom, r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (x < LEFT || y < top) return;
    const bar = cu.bar0 + Math.floor((x - LEFT) / ppb), step = ((x - LEFT) % ppb) / pps, row = cu.rows[Math.floor((y - top) / rh)];
    if (!row) return;
    const hit = cuNotes().find(({ bar: b, n }) => b === bar && step >= n.step - 0.25 && step <= n.step + Math.max(0.75, n.dur || 0.5) &&
      (row.match ? row.match(n) : row.pitch !== undefined ? n.sounding.some((m) => Math.round(m) === row.pitch) : true));
    if (hit) { selectNote(hit.n, hit.bar); return; }
    addNoteAt(bar, Math.floor(step), row);
  });
  function selectNote(n, bar) { cu.sel = Object.assign({}, n, { bar }); paintSel(); }
  // How often an edit on the picked note repeats, in plain words.
  function repeatWords(n) {
    const L = n.loop || 1;
    if (L === 1) return 'This change repeats every bar of this song.';
    return 'This change repeats every ' + L + ' bars (on bar ' + ((n.bar % L) + 1) + ' of each ' + L + '-bar pattern).';
  }
  function paintSel() {
    paintPitchButtons();
    const n = cu.sel, el = $('cuSel');
    if (!n) { el.textContent = 'Click a note to pick it. Click an empty spot to add a note there.'; return; }
    const beat = Math.floor(n.step / 4) + 1, part = n.step % 4 ? ' (' + ['', 'e', 'and', 'a'][Math.floor(n.step % 4)] + ')' : '';
    const pitch = n.sounding && n.sounding.length ? ' · ' + n.sounding.map((m) => C.NOTE_NAMES[((Math.round(m) % 12) + 12) % 12]).join(' ') : '';
    el.textContent = (LABEL[n.layer] || n.layer) + ' note, beat ' + beat + part + ' of bar ' + (n.bar + 1) + pitch + (n.muted ? ' · muted' : '') + '. ' +
      (n.locked ? 'This note belongs to the clap roll or a drum fill and can\'t be edited.' : repeatWords(n));
  }

  // ---- note edits: always read the engine's list, change it, and send the whole list back ----
  function changeEdits(fn, msg) {
    if (!has.edits) return;
    const a = songA(), c = code(a), list = JSON.parse(JSON.stringify(player.getNoteEdits(c)));   // a deep copy: never change the engine's own entries in place
    const out = fn(list); if (!out) return;
    (undoStack[c] = undoStack[c] || []).push(JSON.parse(JSON.stringify(player.getNoteEdits(c))));
    if (undoStack[c].length > 100) undoStack[c].shift();
    player.setNoteEdits(c, out);
    rangeCacheClear();
    // re-pick the same note from the engine's new list, so the selection shows the edited note
    if (cu.sel) { const again = C.barNotes(a, cu.sel.bar, { key: engineKey(), mode: a.mode }, player.getNoteEdits(c)).find((n) => n.id === cu.sel.id); if (again) cu.sel = Object.assign({}, again, { bar: cu.sel.bar }); }
    paintSel(); $('cuMsg').textContent = msg + ' It lands on the next bar line.';
  }
  const rangeCacheClear = () => { for (const k in rangeCache) delete rangeCache[k]; };
  // "Only this bar" (when the engine supports it): the edit carries onlyBar = the bar's number in the song.
  const onlyThisBar = () => has.onlyBar && $('onlyBar').checked;
  const sameSpot = (ed, n) => ed.id === n.id && (onlyThisBar() ? ed.onlyBar === n.bar : ed.onlyBar === undefined && (!(n.loop > 1) || ed.loopBar === n.bar % n.loop));
  const spot = (n) => (onlyThisBar() ? { onlyBar: n.bar } : n.loop > 1 ? { loop: n.loop, loopBar: n.bar % n.loop } : {});
  // Pitch edit on a copy of a list (used to apply it, and to show the note it would make before you click)
  function pitchEdit(list, n, d) { const ex = list.find((ed) => ed.op === 'pitch' && sameSpot(ed, n)); if (ex) ex.shift = (ex.shift || 0) + d; else list.push(Object.assign({ op: 'pitch', id: n.id, shift: d }, spot(n))); return list; }
  const pcName = (m) => C.NOTE_NAMES[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);   // with the octave: A1 vs A2
  function previewPitch(n, d) {
    try {
      const a = songA(), list = pitchEdit(JSON.parse(JSON.stringify(player.getNoteEdits(code(a)))), n, d);
      const m = C.barNotes(a, n.bar, { key: engineKey(), mode: a.mode }, list).find((x) => x.id === n.id);
      return m && m.sounding.length ? m.sounding.map(pcName).join(' ') : '';
    } catch (e) { return ''; }
  }
  function paintPitchButtons() {
    const n = cu.sel, bass = cu.layer === 'bass';
    const up = bass ? 'Next bass note' : 'Higher', down = bass ? 'Previous bass note' : 'Lower';
    const can = n && has.edits && !n.locked && n.sounding && n.sounding.length && player;
    $('nHigher').textContent = up + (can ? ' → ' + (previewPitch(n, 1) || '?') : '');
    $('nLower').textContent = down + (can ? ' → ' + (previewPitch(n, -1) || '?') : '');
    $('nHigher').title = bass ? 'Bass notes step root → fifth → octave' : 'One step up the scale';
  }
  function editSel(kind) {
    const n = cu.sel;
    if (!n) { $('cuMsg').textContent = 'Pick a note first: click one in the close-up.'; return; }
    if (n.locked) { $('cuMsg').textContent = 'That note belongs to the clap roll or a drum fill and can\'t be edited.'; return; }
    const added = /:add\d+$/.test(n.id);
    if (kind === 'mute' && added) {                     // a note you added: muting it removes it
      changeEdits((list) => { const i = addIndexFor(list, n); if (i < 0) return null; list.splice(i, 1); return list; }, 'Removed the note you added.'); cu.sel = null; paintSel(); return;
    }
    if ((kind === 'higher' || kind === 'lower') && !(n.sounding && n.sounding.length)) { $('cuMsg').textContent = 'Drums have no pitch: try Louder or Softer.'; return; }
    changeEdits((list) => {
      if (kind === 'mute') { if (!list.some((ed) => ed.op === 'mute' && sameSpot(ed, n))) list.push(Object.assign({ op: 'mute', id: n.id }, spot(n))); return list; }
      if (kind === 'unmute') { return list.filter((ed) => !(ed.op === 'mute' && sameSpot(ed, n))); }
      const op = kind === 'higher' || kind === 'lower' ? 'pitch' : 'vel', ex = list.find((ed) => ed.op === op && sameSpot(ed, n));
      if (op === 'pitch') { pitchEdit(list, n, kind === 'higher' ? 1 : -1); }
      else { const m = kind === 'louder' ? 1.25 : 0.8; if (ex) ex.mul = clamp((ex.mul || 1) * m, 0.05, 4); else list.push(Object.assign({ op, id: n.id, mul: m }, spot(n))); }
      return list;
    }, { mute: 'Muted.', unmute: 'Unmuted.', higher: 'Moved up.', lower: 'Moved down.', louder: 'Louder.', softer: 'Softer.' }[kind] + ' ' + (onlyThisBar() ? 'Only on bar ' + (n.bar + 1) + '.' : repeatWords(n)));
  }
  // Which add-edit made this added note: ids are "layer:step:addN" = the Nth add on that layer and step.
  function addIndexFor(list, n) {
    const m = /:add(\d+)$/.exec(n.id), want = m ? +m[1] : 0; let k = 0;
    for (let i = 0; i < list.length; i++) {
      const ed = list[i]; if (ed.op !== 'add' || ed.layer !== n.layer || Math.max(0, Math.min(15.99, ed.step)) !== n.step) continue;
      const L = C.LOOP_BARS ? C.LOOP_BARS[ed.layer] || 1 : 1; if (L > 1 && isFinite(ed.loopBar) && ed.loopBar !== n.bar % L) continue;
      if (k++ === want) return i;
    }
    return -1;
  }
  // Add a note where you clicked. The engine wants a position, not a piano key, so we try positions and keep
  // the one whose sounding note is closest to the row you clicked (the engine does the maths, not the page).
  function addNoteAt(bar, step, row) {
    if (!has.edits || isExtra(cu.layer)) { $('cuMsg').textContent = isExtra(cu.layer) ? 'Adding notes to an added instrument is coming.' : 'Adding notes is coming.'; return; }
    const a = songA(), layer = cu.layer, L = (C.LOOP_BARS && C.LOOP_BARS[layer]) || 1;
    const ed = { op: 'add', layer, step, vel: 0.8 };
    if (onlyThisBar()) ed.onlyBar = bar; else if (L > 1) { ed.loop = L; ed.loopBar = bar % L; }
    if (layer === 'hats') ed.open = row.label === 'Open hat';
    if (layer === 'drums') ed.hi = row.label === 'High drum';
    if (row.pitch !== undefined) {
      let best = null;
      for (let p = -7; p <= 14; p++) {
        const n = C.barNotes(a, bar, { key: engineKey(), mode: a.mode }, [Object.assign({}, ed, { pos: p })]).find((x) => /:add0$/.test(x.id) && x.layer === layer);
        if (!n || !n.sounding.length) continue;
        const d = Math.min(...n.sounding.map((m) => Math.abs(m - row.pitch)));
        if (!best || d < best.d) best = { p, d };
      }
      ed.pos = best ? best.p : 0;
    }
    changeEdits((list) => { list.push(ed); return list; }, 'Added a ' + (LABEL[layer] || layer) + ' note on bar ' + (bar + 1) + '. ' + (onlyThisBar() ? 'Only on this bar.' : L > 1 ? 'It repeats every ' + L + ' bars.' : 'It repeats every bar of this song.'));
  }
  function undoEdit() {
    if (!has.edits || !player) return;
    const c = code(songA()), st = undoStack[c];
    if (!st || !st.length) { $('cuMsg').textContent = 'Nothing to undo for this song.'; return; }
    player.setNoteEdits(c, st.pop()); rangeCacheClear();
    if (cu.sel) { const a = songA(), again = C.barNotes(a, cu.sel.bar, { key: engineKey(), mode: a.mode }, player.getNoteEdits(c)).find((n) => n.id === cu.sel.id); cu.sel = again ? Object.assign({}, again, { bar: cu.sel.bar }) : null; }
    paintSel(); $('cuMsg').textContent = 'Undone. ' + (st.length ? st.length + ' more step(s) can be undone.' : 'That was the first change.');
  }
  $('nUndo').onclick = undoEdit;
  document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || e.shiftKey) return;
    const el = document.activeElement; if (el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|number|)$/.test(el.type)) || el.isContentEditable)) return;   // a text box keeps its own undo
    e.preventDefault(); undoEdit();
  });
  $('nMute').onclick = () => editSel('mute'); $('nUnmute').onclick = () => editSel('unmute');
  $('nHigher').onclick = () => editSel('higher'); $('nLower').onclick = () => editSel('lower');
  $('nLouder').onclick = () => editSel('louder'); $('nSofter').onclick = () => editSel('softer');
  $('nReset').onclick = () => {
    if (!cu.layer) return;
    changeEdits((list) => list.filter((ed) => (ed.layer || (ed.id || '').split(':')[0]) !== cu.layer), 'Reset: ' + (LABEL[cu.layer] || cu.layer) + ' plays as the song wrote it again.');
    cu.sel = null; paintSel();
  };

  // =====================================================================================================
  // 8. INSTRUMENT STRIP AND EXTRAS
  // =====================================================================================================
  // Volume curve (same as js/app.js :127-135): 80 = as designed; below fades smoothly; above is a small boost; Off = 0.
  const curve = (v) => (v <= 80 ? Math.pow(v / 80, 1.5) : 1 + (v - 80) / 20 * 0.25);
  const stripInput = (id, kind) => document.querySelector('.inst[data-id="' + CSS.escape(id) + '"] [data-kind="' + kind + '"]');
  function faderGain(layer) { if (forceOf(layer) === 'off') return 0; const el = stripInput(layer, 'vol'); return curve(el ? +el.value : 80); }
  const lastHit = {};

  function buildCoreStrip() {
    const box = $('strip');
    for (const layer of LAYERS) {
      const d = document.createElement('div'); d.className = 'inst'; d.dataset.id = layer;
      d.innerHTML = '<div class="nm"><span class="light"></span><span></span></div><div class="state">song decides</div>' +
        '<div class="seg"><button data-f="on" data-control="layer-on" title="Always play">On</button><button data-f="auto" data-control="layer-auto" class="on" title="The song decides">Song</button><button data-f="off" data-control="layer-off" title="Silence it">Off</button></div>' +
        '<input class="vol" type="range" min="0" max="100" value="80" data-kind="vol" data-control="layer-volume" aria-label="volume">' +
        '<div class="lbl"><span>darker</span><span>Tone</span><span>brighter</span></div><input class="slim tone" type="range" min="-100" max="100" value="0" data-kind="tone" data-control="layer-tone" aria-label="tone">' +
        '<div class="lbl"><span>dry</span><span>Room</span><span>big</span></div><input class="slim room" type="range" min="0" max="200" value="100" data-kind="room" data-control="layer-room" aria-label="room">';
      d.querySelector('.nm span:last-child').textContent = LABEL[layer];
      d.querySelector('.vol').setAttribute('aria-label', LABEL[layer] + ' volume');
      for (const b of d.querySelectorAll('.seg button')) b.onclick = () => setForce(layer, b.dataset.f);
      d.querySelector('.vol').addEventListener('input', () => { if (band) band.setFader(layer, faderGain(layer)); });
      const tone = d.querySelector('.tone'), room = d.querySelector('.room');
      tone.addEventListener('input', () => { if (band && has.tone) band.setTone(layer, tone.value / 100); });
      room.addEventListener('input', () => { if (band && has.room) band.setRoom(layer, room.value / 100); });
      tone.dataset.ownDbl = room.dataset.ownDbl = '1'; tone.addEventListener('dblclick', () => fire(tone, 0)); room.addEventListener('dblclick', () => fire(room, 100));   // double-click = back to as made
      if (!has.tone) markComing(tone, 'band.setTone is missing');
      if (!has.room) markComing(room, 'band.setRoom is missing');
      if (!has.roomLayers.includes(layer)) {               // kick and bass have no room echo: no slider, a plain note instead
        const lbl = room.previousElementSibling; lbl.innerHTML = '<span></span><span>no room on ' + LABEL[layer].toLowerCase() + '</span><span></span>'; room.remove();
      }
      box.appendChild(d);
    }
  }
  function setForce(layer, mode) {
    const m = mode === 'on' || mode === 'off' ? mode : null;
    if (player) player.setForce(layer, m); else if (m) pre.force[layer] = m; else delete pre.force[layer];
    if (band) band.setFader(layer, faderGain(layer));
    paintStripStates();
  }
  $('allOn').onclick = () => { for (const l of LAYERS) setForce(l, 'on'); };
  $('allAuto').onclick = () => { for (const l of LAYERS) setForce(l, 'auto'); };
  function paintStripStates() {
    const levels = lastBar ? lastBar.levels : {}, playing = player && player.state.playing;
    for (const layer of LAYERS) {
      const d = document.querySelector('.inst[data-id="' + layer + '"]'), f = forceOf(layer), live = (levels[layer] || 0) > 0;
      d.classList.toggle('live', !!playing && live && f !== 'off'); d.classList.toggle('forced-on', f === 'on'); d.classList.toggle('forced-off', f === 'off');
      for (const b of d.querySelectorAll('.seg button')) b.classList.toggle('on', b.dataset.f === (f || 'auto'));
      d.querySelector('.state').textContent = f === 'off' ? 'off' : f === 'on' ? 'always on' : (playing ? (live ? 'playing' : 'resting') : 'song decides');
    }
  }

  // ---- extras in the strip ----
  let extraSig = '', soundFor = null;
  function paintExtras() {
    const list = extrasList(), sig = list.map((x) => x.id + (x.on ? '+' : '-')).join(',');
    if (sig === extraSig) return; extraSig = sig;
    document.querySelectorAll('.inst.extra').forEach((el) => el.remove());
    const box = $('strip'), snap = has.snapshot && band ? band.snapshot() : null;
    for (const x of list) {
      const d = document.createElement('div'); d.className = 'inst extra'; d.dataset.id = x.id;
      const fv = snap && snap.extras[x.id] ? snap.extras[x.id].fader : 1;
      d.innerHTML = '<div class="nm"><span class="light"></span><span></span></div><div class="state"></div>' +
        '<div class="seg"><button data-control="extra-on">On</button><button data-control="extra-off">Off</button><button class="now" data-control="extra-now" title="Skip the fade" hidden>Now</button></div>' +
        '<input class="vol" type="range" min="0" max="150" data-kind="vol" data-control="extra-volume" aria-label="volume"><div class="lbl xvol"><span>Volume</span><b></b></div>' +
        '<div class="xrow"><button class="btn" data-control="extra-edit">Edit sound</button></div><div class="xrow"><button class="btn warn" data-control="extra-remove">Remove</button></div>';
      d.querySelector('.nm span:last-child').textContent = x.def.name;
      const [on, off, now] = d.querySelectorAll('.seg button');
      on.onclick = () => { touch(x.id); player.setExtraOn(x.id, true, { fadeBars: fadeInBars() }); paintExtras(); };
      off.onclick = () => { touch(x.id); player.setExtraOn(x.id, false, { fadeBars: fadeOutBars() }); paintExtras(); };
      now.onclick = () => { touch(x.id); player.nowExtra(x.id); paintExtras(); };
      if (!has.extraOn) { markComing(on, 'player.setExtraOn is missing'); markComing(off, 'player.setExtraOn is missing'); }
      const vol = d.querySelector('.vol'); vol.value = Math.round(fv * 100);
      const showVol = () => { d.querySelector('.xvol b').textContent = vol.value + '%'; };
      showVol(); vol.addEventListener('input', () => { touch(x.id); band.setExtraFader(x.id, vol.value / 100); showVol(); });
      if (!has.extraFader) markComing(vol, 'band.setExtraFader is missing');
      d.querySelector('[data-control="extra-edit"]').onclick = () => { touch(x.id); openSound(soundFor === x.id ? null : x.id); };
      d.querySelector('[data-control="extra-remove"]').onclick = () => {
        player.removeExtra(x.id, { fadeBars: fadeOutBars() }); if (soundFor === x.id) openSound(null); if (cu.layer === x.id) $('cuClose').click();
        paintExtras(); paintCatalog(); if (swapFor) paintSwap();
      };
      box.appendChild(d);
    }
    laneSig = '';
    paintExtraStates();
  }
  // The parts of an extra's card that change while it plays: fading in / out, the Now button, which of On / Off it is going to.
  function paintExtraStates() {
    for (const x of extrasList()) {
      const d = document.querySelector('.inst.extra[data-id="' + CSS.escape(x.id) + '"]'); if (!d) continue;
      const f = x.fade, going = f ? f.dir === 'in' : x.on, when = f && f.at === 0 ? 'starts next bar' : f ? 'bar ' + f.at + ' of ' + f.bars : '';
      d.querySelector('.state').textContent = x.leaving ? 'leaving · ' + when : f ? (f.dir === 'in' ? 'fading in · ' : 'fading out · ') + when : (x.on ? 'added · on' : 'added · off');
      d.classList.toggle('leaving', !!x.leaving);
      const [on, off, now] = d.querySelectorAll('.seg button');
      on.classList.toggle('on', going); off.classList.toggle('on', !going);
      on.classList.toggle('pending', !!f && going); off.classList.toggle('pending', !!f && !going);
      now.hidden = !f || !has.slots;
    }
    paintSlots();
  }
  // "Add-ons 3/4" and one dot per channel, in the strip header and the drawer header.
  function paintSlots() {
    if (!has.slots || !player) { for (const id of ['slotsStrip', 'slotsDrawer']) $(id).textContent = ''; return; }
    const used = player.slotsUsed(), n = player.state.slots, full = used >= n;
    for (const id of ['slotsStrip', 'slotsDrawer']) {
      const el = $(id); el.innerHTML = '<span></span>'; el.firstChild.textContent = 'Add-ons ' + used + '/' + n;
      for (let i = 0; i < n; i++) { const dot = document.createElement('i'); if (i < used) dot.className = 'used'; el.appendChild(dot); }
      el.classList.toggle('full', full); el.title = full ? 'All add-on channels are in use: adding another asks which one to swap out' : (n - used) + ' channel(s) free';
    }
  }
  // The "Edit sound" panel: the recipe as plain settings. Values are read back from band.snapshot().
  const WAVES = [['sine', 'smooth'], ['triangle', 'soft'], ['sawtooth', 'buzzy'], ['square', 'hollow'], ['noise', 'hiss']];
  const toSlider = { attack: (a) => Math.round(Math.log(a / 0.001) / Math.log(2000) * 100), decay: (d) => Math.round(Math.log(d / 0.02) / Math.log(200) * 100) };
  const fromSlider = { attack: (v) => 0.001 * Math.pow(2000, v / 100), decay: (v) => 0.02 * Math.pow(200, v / 100) };
  const SOUND = [   // [recipe field, label, left words, right words, slider min, max, to slider, from slider]
    ['attack', 'Start: snappy ↔ slow', 'snappy', 'slow', 0, 100, toSlider.attack, fromSlider.attack],
    ['decay', 'Length', 'short', 'long', 0, 100, toSlider.decay, fromSlider.decay],
    ['bright', 'Brightness', 'dark', 'bright', 0, 100, (v) => Math.round(v * 100), (v) => v / 100],
    ['width', 'Thickness', 'thin', 'thick', 0, 100, (v) => Math.round(v * 100), (v) => v / 100],
    ['octave', 'Octave', 'lower', 'higher', -2, 2, (v) => v, (v) => +v],
    ['room', 'Room', 'dry', 'big', 0, 100, (v) => Math.round(v * 100), (v) => v / 100],
    ['level', 'Volume', 'softer', 'louder', 0, 100, (v) => Math.round(v * 100), (v) => v / 100],
    ['noise', 'Breath', 'clean', 'airy', 0, 100, (v) => Math.round(v * 100), (v) => v / 100],
    ['vibDepth', 'Vibrato', 'steady', 'wobbly', 0, 100, (v) => Math.round(v), (v) => +v],   // cents; the rate stays as the recipe made it (5 Hz if it had none)
  ];
  function openSound(id) {
    soundFor = id; const p = $('soundPanel');
    if (!id) { p.hidden = true; p.innerHTML = ''; return; }
    const x = extrasList().find((e) => e.id === id); if (!x) { p.hidden = true; return; }
    const r = (has.snapshot && band.snapshot().extras[id] || {}).recipe || x.def.recipe || {};
    p.hidden = false; requestAnimationFrame(() => p.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    p.innerHTML = '<div class="rowf"><b></b><span class="small muted"></span><span class="spacer"></span><button class="btn sm" data-control="sound-close">Close</button></div><div class="grid"></div>';
    p.querySelector('b').textContent = 'Edit sound: ' + x.def.name; p.querySelector('.small').textContent = x.def.about || '';
    p.querySelector('[data-control="sound-close"]').onclick = () => openSound(null);
    const g = p.querySelector('.grid');
    const shape = document.createElement('label'); shape.innerHTML = 'Tone colour<select data-control="sound-wave"></select>';
    const sel = shape.querySelector('select');
    for (const [w, words] of WAVES) { const o = document.createElement('option'); o.value = w; o.textContent = words; sel.appendChild(o); }
    sel.value = r.wave || 'sine'; sel.addEventListener('change', () => band.setExtra(id, { wave: sel.value }));
    g.appendChild(shape);
    for (const [field, label, lw, rw, min, max, to, from] of SOUND) {
      const l = document.createElement('label'); l.innerHTML = label + '<input type="range"><span><i></i><i></i></span>';
      const inp = l.querySelector('input'); inp.min = min; inp.max = max; inp.step = 1; inp.dataset.control = 'sound-' + field; inp.dataset.field = field;
      inp.value = r[field] !== undefined ? to(r[field]) : (min + max) / 2;
      l.querySelectorAll('i')[0].textContent = lw; l.querySelectorAll('i')[1].textContent = rw; l.querySelectorAll('i').forEach((i) => { i.style.fontStyle = 'normal'; });
      inp.addEventListener('input', () => { touch(id); const v = from(+inp.value), cur = band.snapshot().extras[id];
        band.setExtra(id, field === 'vibDepth' && cur && !(cur.recipe.vibRate > 0) ? { vibDepth: v, vibRate: 5 } : { [field]: v }); });
      g.appendChild(l);
    }
  }

  const EXTRA_START = 1.3;                                // starting volume of an added instrument (the slider goes 0..1.5)
  // ---- add-on channels: 4 on top of the band (Extras.SLOTS). Coming in fades up over 4 bars, going out fades over 2. ----
  // Stopped, there is nothing to fade into, so changes happen at once.
  const lastTouched = {};                                  // id -> when you last used one of its controls (for the swap suggestion)
  const touch = (id) => { lastTouched[id] = performance.now(); };
  const playingNow = () => !!(player && player.state.playing);
  const fadeInBars = () => (has.slots && playingNow() ? X.FADE_IN_BARS : 0);
  const fadeOutBars = () => (has.slots && playingNow() ? X.FADE_OUT_BARS : 0);
  let swapFor = null;                                      // the instrument waiting for a channel: { def }
  // Add one, or, when every channel is taken, ask which one to swap out. Returns the new id, or null (asked instead).
  function addExtra(def) {
    audio();
    if (has.slots && player.slotsUsed() >= player.state.slots) { swapFor = { def }; paintSwap(); return null; }
    return placeExtra(def, null);
  }
  function placeExtra(def, replace) {
    const id = has.slots ? player.addExtra(def, { fadeBars: fadeInBars(), replace, outBars: fadeOutBars() }) : player.addExtra(def);
    if (!id) return null;
    // extras are built quiet (about 0.02-0.04 peak against the band's 0.75), so start the volume high enough to hear
    if (has.extraFader) band.setExtraFader(id, EXTRA_START);
    touch(id); swapFor = null; paintSwap(); showClash(def);
    paintExtras(); paintCatalog();
    return id;
  }
  // The swap prompt: "Channels full (4/4). Swap out Supersaw lead for Flute? Both are leads ..."
  function paintSwap() {
    const box = $('swapBox'), cur = swapFor ? extrasList().filter((x) => !x.leaving) : [];
    if (!swapFor || !cur.length) { box.hidden = true; box.innerHTML = ''; if (swapFor && !cur.length) { const d = swapFor.def; swapFor = null; placeExtra(d, null); } return; }
    if (player.slotsUsed() < player.state.slots) { const d = swapFor.def; swapFor = null; box.hidden = true; box.innerHTML = ''; placeExtra(d, null); return; }   // a channel came free
    const def = swapFor.def, s = X.suggestSwap(cur, def, lastTouched), pick = cur.find((x) => x.id === (s && s.id)) || cur[0];
    box.hidden = false;
    box.innerHTML = '<div><b></b> <span class="msg"></span></div><div class="rowf"><button class="btn on" data-control="swap-confirm"></button><button class="btn" data-control="swap-cancel">Cancel</button></div>' +
      '<div class="small muted" style="margin-top:6px">Or swap out a different one:</div><div class="rowf choices"></div>';
    box.querySelector('b').textContent = 'Channels full (' + player.slotsUsed() + '/' + player.state.slots + ').';
    box.querySelector('.msg').textContent = 'Swap out ' + pick.def.name + ' for ' + def.name + '? Suggested because ' + (s ? s.why : 'it is first') + '. ' +
      (playingNow() ? pick.def.name + ' fades out over ' + X.FADE_OUT_BARS + ' bars while ' + def.name + ' fades in over ' + X.FADE_IN_BARS + '.' : '');
    const ok = box.querySelector('[data-control="swap-confirm"]'); ok.textContent = 'Swap: ' + pick.def.name + ' → ' + def.name; ok.dataset.id = pick.id;
    ok.onclick = () => placeExtra(def, pick.id);
    box.querySelector('[data-control="swap-cancel"]').onclick = () => { swapFor = null; paintSwap(); };
    const ch = box.querySelector('.choices');
    for (const x of cur) {
      if (x.id === pick.id) continue;
      const b = document.createElement('button'); b.className = 'btn sm'; b.dataset.control = 'swap-choose'; b.dataset.id = x.id; b.textContent = x.def.name;
      b.onclick = () => placeExtra(def, x.id); ch.appendChild(b);
    }
    showClash(def);
  }
  // A band instrument doing the same job (a second lead over the Sax, a second low end under the Bass): offer to switch it off.
  function showClash(def) {
    const box = $('clashBox'), c = has.slots && X.coreClash ? X.coreClash(def) : null;
    if (!c || forceOf(c.layer) === 'off') { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false; box.innerHTML = '<span></span><button class="btn sm" data-control="swap-core-off"></button>';
    box.firstChild.textContent = 'Tip: ' + def.name + ' and the band\'s ' + LABEL[c.layer] + ' do the same job. Switch the ' + LABEL[c.layer] + ' off so they do not fight?';
    const b = box.querySelector('button'); b.textContent = 'Switch off ' + LABEL[c.layer]; b.dataset.layer = c.layer;
    b.onclick = () => { setForce(c.layer, 'off'); box.hidden = true; box.innerHTML = ''; };
  }

  // =====================================================================================================
  // 9. DRAWERS: songs, add instrument
  // =====================================================================================================
  const drawers = ['songsDrawer', 'addDrawer', 'checkDrawer'];
  function openDrawer(id) { for (const d of drawers) $(d).hidden = d !== id; if (id === 'songsDrawer') paintSongList(true); if (id === 'addDrawer') paintCatalog(); }
  $('songsBtn').onclick = () => openDrawer($('songsDrawer').hidden ? 'songsDrawer' : null);
  $('songsClose').onclick = () => openDrawer(null);
  $('addInstBtn').onclick = () => openDrawer($('addDrawer').hidden ? 'addDrawer' : null);
  $('addInst2').onclick = () => openDrawer('addDrawer');
  $('addClose').onclick = () => openDrawer(null);
  $('checkClose').onclick = () => openDrawer(null);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openDrawer(null); });

  // ---- songs ----
  let songFilter = 'all';
  (function buildFilter() {
    const seg = $('songFilter');
    for (const [id, name] of [['all', 'All']].concat(C.STYLE_IDS.map((s) => [s, C.STYLES[s].name])).concat([['liked', 'Liked']])) {
      const b = document.createElement('button'); b.textContent = name; b.dataset.f = id; b.dataset.control = 'songs-filter'; if (id === 'all') b.className = 'on';
      b.onclick = () => { songFilter = id; for (const c of seg.children) c.classList.toggle('on', c === b); paintSongList(true); };
      seg.appendChild(b);
    }
  })();
  $('songSort').addEventListener('change', () => paintSongList(true));
  // The list keeps its order while you work in it (Like / Play next never move a row under the mouse).
  // It sorts again only when you open the drawer or change the sort or the filter.
  let listOrder = null;
  function paintSongList(resort) {
    if ($('songsDrawer').hidden) return;
    const ul = $('songList'), a = songA(), b = songB(), sort = $('songSort').value;
    let rows = folder.filter((f) => songFilter === 'all' || (songFilter === 'liked' ? taste.likes[code(f.song)] : f.song.styleId === songFilter));
    const by = { energy: (f) => -energyOf(f.song), tempo: (f) => -f.song.bpm, name: (f) => f.song.name, liked: (f) => (taste.likes[code(f.song)] ? 0 : taste.nots[code(f.song)] ? 2 : 1) };
    if (resort || !listOrder) { rows = rows.slice().sort((x, y) => { const p = by[sort](x), q = by[sort](y); return p < q ? -1 : p > q ? 1 : 0; }); listOrder = rows.map((f) => code(f.song)); }
    else { const at = (f) => { const i = listOrder.indexOf(code(f.song)); return i < 0 ? 1e9 : i; }; rows = rows.slice().sort((x, y) => at(x) - at(y)); }
    const keepScroll = ul.scrollTop, keepDrawer = $('songsDrawer').scrollTop;
    ul.innerHTML = '';
    for (const f of rows) {
      const s = f.song, c = code(s), li = document.createElement('li');
      li.className = (a && code(a) === c ? 'now' : b && code(b) === c ? 'next' : '') + (taste.nots[c] ? ' nope' : '');
      li.innerHTML = '<div class="nm"><b></b><span></span></div>' + energyBar(energyOf(s)) +
        '<button class="btn sm" data-control="song-next">Play next</button><button class="btn sm" data-control="song-like">Like</button><button class="btn sm" data-control="song-not">Not this</button>';
      li.dataset.code = c;
      li.querySelector('b').textContent = s.name;
      if (f.from === 'saved') li.querySelector('b').insertAdjacentHTML('beforeend', '<span class="badge saved">saved</span>');
      if (a && code(a) === c) li.querySelector('b').insertAdjacentHTML('beforeend', '<span class="badge">playing</span>');
      if (b && code(b) === c) li.querySelector('b').insertAdjacentHTML('beforeend', '<span class="badge">up next</span>');
      li.querySelector('.nm span').textContent = s.style + ' · ' + keyName(s.key, s.mode) + ' · ' + Math.round(s.bpm) + ' bpm · energy ' + energyOf(s) + ' · ' + c;
      const [nx, lk, nt] = li.querySelectorAll('button');
      lk.classList.toggle('liked', !!taste.likes[c]); lk.textContent = taste.likes[c] ? 'Liked' : 'Like';
      nt.classList.toggle('nope', !!taste.nots[c]);
      nx.onclick = () => { const copy = C.makeSong(s.styleId, s.seed); copy.bpm = s.bpm; copy.key = s.key; if (queueSong(copy, 'From your folder.')) say('"' + s.name + '" is up next. It plays in the key that is playing now.'); };
      lk.onclick = () => toggleLike(s);
      nt.onclick = () => { if (taste.nots[c]) delete taste.nots[c]; else { taste.nots[c] = tasteEntry(s); delete taste.likes[c]; } saveTaste(); makeSuggestions(); paintSongList(); };
      ul.appendChild(li);
    }
    ul.scrollTop = keepScroll; $('songsDrawer').scrollTop = keepDrawer;
  }

  // ---- add instrument ----
  let addTab = null;
  function tabsList() { const t = []; for (const x of (X && X.CATALOG || []).concat(X && X.COMING || [])) if (x.tab && !t.includes(x.tab)) t.push(x.tab); return t; }
  function paintCatalog() {
    const tabs = $('addTabs'), cat = $('catalog');
    if (!has.extras) {
      cat.innerHTML = '<div class="small muted">Extra instruments are coming (the engine has no addExtra / Extras.CATALOG yet).</div>';
      tabs.innerHTML = ''; return;
    }
    const T = tabsList(); if (!addTab || !T.includes(addTab)) addTab = T[0];
    tabs.innerHTML = '';
    for (const t of T) { const b = document.createElement('button'); b.textContent = t; b.dataset.control = 'add-tab'; b.className = t === addTab ? 'on' : ''; b.onclick = () => { addTab = t; paintCatalog(); }; tabs.appendChild(b); }
    cat.innerHTML = '';
    const added = new Set(extrasList().filter((x) => !x.leaving).map((x) => x.def.id));
    // already in the band: so a family never looks emptier than it is
    const ib = $('inBand'); ib.innerHTML = '';
    const inBand = (X.IN_BAND && X.IN_BAND[addTab]) || [];
    if (inBand.length) {
      ib.appendChild(document.createTextNode('Already in the band: '));
      for (const r of inBand) {
        if (!r.layer) {                                    // a one-shot effect: built (js/fx.js), but not on the deck yet. Plain text: the
          const sp = document.createElement('span');      // FX test page is not on the public site, so a link there would be dead
          sp.className = 'fxnote'; sp.textContent = r.what + ': built as effects, not on the deck yet'; ib.appendChild(sp); continue;
        }
        const b = document.createElement('button'); b.dataset.control = 'inband-go'; b.textContent = r.what; b.dataset.layer = r.layer;
        b.title = 'Show its fader in the strip';
        b.onclick = () => {
          const el = document.querySelector('.inst[data-id="' + r.layer + '"]'); if (!el) return;
          openDrawer(null); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200);
        };
        ib.appendChild(b);
      }
    }
    // the ones that suit the song playing now come first
    const style = songA() && songA().styleId, fits = (d) => !!(style && d.styles && d.styles.includes(style));
    const defs = X.CATALOG.filter((d) => d.tab === addTab).sort((a, b) => fits(b) - fits(a));
    for (const def of defs) {
      const b = document.createElement('button'); b.className = 'cat' + (added.has(def.id) ? ' added' : ''); b.dataset.control = 'add-item'; b.dataset.id = def.id;
      b.innerHTML = '<b></b><span></span>'; b.firstChild.textContent = def.name + (added.has(def.id) ? '  ✓ added' : ''); b.lastChild.textContent = def.about || '';
      if (fits(def)) b.firstChild.insertAdjacentHTML('beforeend', '<span class="fits">fits this song</span>');
      b.onclick = () => { addExtra(def); };
      cat.appendChild(b);
    }
    for (const c of (X.COMING || []).filter((d) => d.tab === addTab)) {
      const d = document.createElement('div'); d.className = 'cat soon'; d.innerHTML = '<b></b><span>Not built yet.</span>'; d.firstChild.textContent = c.name;
      d.firstChild.insertAdjacentHTML('beforeend', '<span class="coming">coming</span>'); cat.appendChild(d);
    }
  }
  let lastDescribed = '';
  $('describeBtn').onclick = () => {
    const text = $('describeBox').value.trim();
    if (!text) { $('describeMsg').textContent = 'Type a few words first, like "warm plucky bell".'; return; }
    if (text === lastDescribed && extrasList().some((x) => x.def.about === 'Made from: "' + text + '"')) { $('describeMsg').textContent = 'That one is already added. Change the words to make another.'; return; }
    lastDescribed = text; $('describeBox').value = '';
    const r = X.describe(text), def = Object.assign({ id: 'custom', tab: 'Yours', about: 'Made from: "' + text + '"' }, r.def || r);
    const heard = r.heard || [];
    if (heard.length) { const nm = (heard.length > 2 ? [heard[0], heard[heard.length - 1]] : heard).join(' '); def.name = nm.charAt(0).toUpperCase() + nm.slice(1); }   // "Warm flute"
    const id = addExtra(def);
    $('describeMsg').textContent = (heard.length ? 'I heard: ' + heard.join(', ') + '. ' : 'I did not recognise any sound words, so this is a plain sound. ') +
      (id ? 'Added "' + def.name + '" (' + id + '). Use "Edit sound" in the strip to shape it.' : 'Made "' + def.name + '", but all add-on channels are in use: pick one to swap out above.');
  };
  $('describeBox').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('describeBtn').click(); });

  // =====================================================================================================
  // 10. THE SCREEN LOOP
  // =====================================================================================================
  const barWaiters = [];
  let barCount = 0;
  function onMusic(e) {
    if (e.type === 'hit') {
      lastHit[e.layer] = performance.now();
      if (e.sounding && e.sounding.length) flashBand(e.sounding);
    } else if (e.type === 'song') {
      say('In: "' + songA().name + '".'); paintPicked();
      paintDecks(); makeSuggestions(); paintSongList(); laneSig = '';
      if (cu.layer) {
        cu.sel = null; cu.bar0 = 0; paintSel();
        if (cu.songCode !== code(songA())) { cu.songCode = code(songA()); $('cuBanner').hidden = false; $('cuBanner').textContent = 'New song playing: "' + songA().name + '". You are now looking at it.'; }
      }
      if (view.fitted) view.pxPerBar = 0;
    } else if (e.type === 'bar') {
      lastBar = e; barCount++;
      keepUserQueued(); paintPicked();
      // the jump note: confirm when the engine's bar message shows the new section (2 bars of slack: bars are booked ahead)
      if (jumpWant && e.section === jumpWant) { jumpSay('Now in the ' + jumpWant + '.'); jumpWant = null; jumpAskedAt = barCount - 1; }
      else if (jumpWant && barCount - jumpAskedAt >= 3) { jumpSay('The jump to the ' + jumpWant + ' was dropped: a mix started first.', true); jumpWant = null; }
      else if (!jumpWant && barCount - jumpAskedAt === 4) jumpSay('');
      paintHarmony(e.key, e.mode, e.chordDeg, e.chord); paintTempo(e.bpm); paintStripStates(); paintDecks();
      const inNow = LAYERS.filter((l) => e.levels[l] > 0 && forceOf(l) !== 'off').map((l) => LABEL[l]).concat(extrasList().filter((x) => x.on).map((x) => x.def.name + ' (added)'));
      $('inNow').textContent = inNow.length ? inNow.join(' · ') : 'Nobody (every instrument is off)';
      // the line under the exits: what the mixer is doing (from the engine's own message)
      if (e.safe) say('Something went wrong, so these 8 bars loop to keep the music going. Press an exit to move on.');
      else if (e.wash) say('Washing out… ' + e.wash + ' of 2 bars.');
      else if (e.mix && e.mix.state === 'wait') say((e.mix.quick ? 'Quick mix' : 'Smooth blend') + ' starts in ' + bars(e.mix.bars) + ', at the next 8-bar mark. Press it again to hurry.');
      else if (e.mix && e.mix.state === 'mix') say('Mixing in "' + (player.state.B ? player.state.B.name : 'the next song') + '"… ' + e.mix.done + ' of ' + bars(e.mix.len) + '.');
      else if (e.cut || e.washed) say('In: "' + songA().name + '".');
      for (let i = barWaiters.length - 1; i >= 0; i--) if (e.t > barWaiters[i].after) { barWaiters[i].res(e); barWaiters.splice(i, 1); }
    } else if (e.type === 'fault') say('The engine caught a problem (' + e.message + ') and kept the music going.');
  }
  // The promise: a song you queued plays next. It is let go once it is playing on Deck A.
  function keepUserQueued() {
    if (!userQueued || !player) return;
    const st = player.state, c = code(userQueued);
    if (st.A && code(st.A) === c) { userQueued = null; return; }
    if ((st.B && code(st.B) === c) || (st.after && code(st.after) === c)) return;
    player.queue(userQueued); paintDecks();             // something automatic replaced it: queue it again
  }
  // Double-click a slider: back to the middle (sliders with their own double-click, like Tone and Room, keep theirs).
  document.addEventListener('dblclick', (e) => {
    const el = e.target; if (!(el instanceof HTMLInputElement) || el.type !== 'range' || el.dataset.ownDbl || el.id === 'tempo') return;
    const mid = (+el.min + +el.max) / 2, step = +el.step || 1; el.value = Math.round(mid / step) * step;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  function pump() { if (player) for (const e of player.drainUI(ctx.currentTime)) onMusic(e); }
  setInterval(pump, 100);                                 // keeps messages flowing when the tab is in the background

  // A platter: a spinning record. One turn per bar; the outer ring shows how far through the song it is.
  function drawPlatter(cvEl, color, turn, progress, spinning) {
    const g = cvEl.getContext('2d'), W = cvEl.width, r = W / 2; g.clearRect(0, 0, W, W);
    g.save(); g.translate(r, r);
    g.fillStyle = '#0b0807'; g.beginPath(); g.arc(0, 0, r - 2, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.06)'; for (let i = 18; i < r - 8; i += 5) { g.beginPath(); g.arc(0, 0, i, 0, 7); g.stroke(); }
    g.strokeStyle = color; g.globalAlpha = 0.25; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, r - 5, 0, 7); g.stroke();
    g.globalAlpha = 1; g.beginPath(); g.arc(0, 0, r - 5, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2); g.stroke(); g.lineWidth = 1;
    g.rotate(turn * Math.PI * 2);
    g.fillStyle = color; g.globalAlpha = spinning ? 1 : 0.5; g.beginPath(); g.arc(0, 0, 16, 0, 7); g.fill();
    g.fillStyle = '#0b0807'; g.beginPath(); g.arc(0, 0, 3, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.fillRect(-1.5, -(r - 12), 3, r - 30);
    g.restore();
  }

  const meterData = new Float32Array(1024);
  let frames = 0;
  function frame() {
    requestAnimationFrame(frame); frames++;
    pump();
    const a = songA(), b = songB(), st = player && player.state, playing = !!(st && st.playing);
    const pos = playPos(), bar = pos.bar, now = bar + pos.frac, inSong = Math.min(now, a.totalBars - 0.001);
    // Deck A: map, where, countdown
    paintMap($('mapA'), a, inSong, { jump: true }); drawWave($('waveA'), a, inSong);
    const sec = lastBar ? lastBar.section : C.sectionAt(a, 0).name, dropAt = a.sections[4].start;
    $('aWhere').textContent = sec + ' · bar ' + (Math.min(bar, a.totalBars - 1) + 1) + ' of ' + a.totalBars;
    $('aCount').textContent = bar < dropAt ? 'Drop in ' + bars(dropAt - bar) : bar < dropAt + a.sections[4].bars ? 'In the Drop' : 'Outro';
    // Deck B: during a blend it plays its Intro over and over (see mixer.js introBar)
    const mixing = !!(st && st.blending);
    if (b) { const pb = mixing ? ((st.barB - 1) % 8 + 8) % 8 + pos.frac : 0; paintMap($('mapB'), b, pb, {}); drawWave($('waveB'), b, pb); }
    $('mapB').classList.toggle('mixing', mixing);
    $('blendTag').textContent = mixing && lastBar && lastBar.mix ? 'Mixing in… ' + lastBar.mix.done + ' of ' + bars(lastBar.mix.len) : (st && st.armed ? 'waiting for the next 8-bar mark' : (st && st.wash ? 'wash on its way' : ''));
    $('mixProg').style.width = (mixing ? Math.round((st.autoAdvance ? Math.min(1, (st.done + pos.frac) / st.len) : st.blend) * 100) : 0) + '%';
    for (const [id, k] of [['exCut', 'cut'], ['exQuick', 'quick'], ['exSmooth', 'smooth'], ['exWash', 'wash']]) {
      const active = st && ((k === 'cut' && st.cut) || (k === 'wash' && st.wash) || (k === 'quick' && ((st.armed && st.armed.quick) || (mixing && st.quick))) || (k === 'smooth' && ((st.armed && !st.armed.quick) || (mixing && !st.quick))));
      $(id).classList.toggle('active', !!active);
    }
    drawPlatter($('platA'), '#f2b544', playing ? pos.frac : 0, inSong / a.totalBars, playing);
    if (b) drawPlatter($('platB'), '#3fd0b6', mixing ? pos.frac : 0, mixing ? (((st.barB - 1) % 8 + 8) % 8 + pos.frac) / b.totalBars : 0, mixing);
    // beats in the header
    const beat = playing ? Math.floor(pos.frac * 4) : -1;
    $('beats').querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', i === beat));
    // instrument lights (core + extras)
    const nowMs = performance.now();
    document.querySelectorAll('.inst').forEach((el) => {
      const glow = Math.max(0, 1 - (nowMs - (lastHit[el.dataset.id] || -1e9)) / 260);
      el.querySelector('.light').style.background = glow > 0.02 ? 'rgba(63,208,182,' + (0.25 + 0.75 * glow).toFixed(2) + ')' : '';
    });
    // master level meter
    if (band) {
      band.analyser.getFloatTimeDomainData(meterData); let peak = 0; for (let i = 0; i < meterData.length; i++) peak = Math.max(peak, Math.abs(meterData[i]));
      $('meter').firstElementChild.style.width = Math.min(100, peak * 100) + '%';
      if (frames % 30 === 0) {
        // steps the engine had to drop (it was late): warn only if it happened in the last 10 seconds, and not while the tab is hidden
        if (st.late > lateSeen.n) { if (!document.hidden) lateSeen.at = performance.now(); lateSeen.n = st.late; }
        const struggling = !document.hidden && performance.now() - lateSeen.at < 10000;
        $('status').innerHTML = ''; $('status').textContent = (playing ? 'Playing' : 'Stopped') + (has.extras && player.extras().length ? ' · ' + player.extras().length + ' added instrument(s)' : '');
        if (struggling) { const w = document.createElement('span'); w.className = 'warnmsg'; w.textContent = ' · Sound is struggling: close other tabs'; $('status').appendChild(w); }
      }
    }
    if (frames % 15 === 0) { paintExtras(); paintExtraStates(); }
    paintLaneNames();
    const t0 = performance.now();
    drawTrack();
    drawCloseup();
    drawMs = drawMs * 0.95 + (performance.now() - t0) * 0.05;      // average drawing time per frame (see window.__deck.drawMs)
  }
  let drawMs = 0;
  const lateSeen = { n: 0, at: -1e9 };
  document.addEventListener('visibilitychange', () => { if (player) lateSeen.n = player.state.late; });   // steps dropped while hidden don't count

  // =====================================================================================================
  // 11. CONTROLS TABLE AND THE WIRING CHECK
  // =====================================================================================================
  // One row per data-control name.
  //   needs = engine hooks the control itself depends on (missing = "coming" badge, switched off).
  //   reads = hooks only the CHECK needs to read the engine back (missing = the control works, the row says "coming").
  //   run() presses the real control(s) on the page and returns [ok, what it saw, kind].
  //     kind 'engine' (the default): it read the engine's own state, live audio values or booked notes = PROVEN.
  //     kind 'page': a page setting with no engine effect (views, drawers, likes) = PAGE ONLY.
  //     kind 'untested': not pressed, with the reason = NOT TESTED.
  // Changes that land on the bar line wait for the next {type:'bar'} message; note and extra rows then read
  // player.bookedNotes(): the notes the mixer REALLY booked for that bar.
  const near = (x, y, tol) => Math.abs(x - y) <= (tol || 0.01);
  const q = (sel) => document.querySelector(sel);
  const qa = (sel) => [...document.querySelectorAll(sel)];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = () => wait(300);                          // audio values glide (about 0.03 s); after 0.3 s they have arrived
  // The next bar message from a bar booked AFTER now (bars are booked about 0.1 s ahead).
  function nextBar(timeoutMs) {
    return new Promise((res) => {
      const w = { after: ctx.currentTime + 0.11, res };
      barWaiters.push(w);
      setTimeout(() => { const i = barWaiters.indexOf(w); if (i >= 0) { barWaiters.splice(i, 1); res(null); } }, timeoutMs || 7000);
    });
  }
  async function untilSong(c, maxBars) { for (let i = 0; i < maxBars; i++) { if (code(player.state.A) === c) return true; await nextBar(); } return code(player.state.A) === c; }
  async function untilCalm(maxBars) {                      // no mix running, waiting, cutting or washing
    const st = player.state;
    for (let i = 0; i < maxBars && (st.blending || st.armed || st.wash || st.cut); i++) await nextBar();
    return !(st.blending || st.armed || st.wash || st.cut);
  }
  const snap = () => band.snapshot();
  const live = () => band.snapshot().live;
  const page = (ok, detail) => [ok, detail, 'page'];
  const K = {};                                            // things one row hands to the next (the note it picked, the extra it added)
  const A = () => player.state.A, ctxOf = () => ({ key: player.state.key, mode: A().mode });
  const plain = (bar) => C.barNotes(A(), bar, ctxOf());                                        // the song as written
  const edited = (bar) => C.barNotes(A(), bar, ctxOf(), player.getNoteEdits(code(A())));      // with the edits
  // Wait (up to maxBars) for a bar, outside a blend, where `want(bar)` says the note should be there; then test the booked notes.
  async function onBookedBar(want, test, maxBars) {
    for (let i = 0; i < (maxBars || 5); i++) {
      const e = await nextBar(); if (!e) return [false, 'no bar arrived'];
      if (player.state.blending || e.section === 'Mixing out' || !want(e)) continue;
      return test(player.bookedNotes(), e);
    }
    return [false, 'no bar in the next ' + (maxBars || 5) + ' where that note should play'];
  }
  const playsOn = (layer) => (e) => e.levels[layer] > 0;
  // A layer that is playing now (from the last bar message) and has a note we can edit.
  function activeLayer(list, needEmptyStep) {
    for (const l of list) {
      if (!(lastBar && lastBar.levels[l] > 0) || forceOf(l)) continue;
      const notes = plain(lastBar.bar + 1).filter((n) => n.layer === l && !n.locked && !n.loop);
      if (!notes.length) continue;
      if (needEmptyStep) { const used = new Set(notes.map((n) => Math.floor(n.step))); let s = 0; while (used.has(s) && s < 16) s++; if (s >= 16) continue; return { layer: l, step: s }; }
      return { layer: l, note: notes[0] };
    }
    return null;
  }
  const bookedExtra = (bk, id) => bk.filter((n) => n.extra && (n.layer === id || String(n.id).split(':')[0] === id));
  // Off with a fade: notes keep coming for the fade's 2 bars, then stop. Proven when a bar books none (within 4 bars).
  async function extraStops(id) {
    for (let i = 0; i < 4; i++) {
      const e = await nextBar(); if (!e) return [false, 'no bar arrived'];
      if (player.state.blending || player.state.wash || player.state.cut) continue;
      const n = bookedExtra(player.bookedNotes(), id).length, x = player.extras().find((y) => y.id === id);
      if (!n && x && !x.on) return [true, 'bar ' + (e.bar + 1) + ': no booked notes for ' + id + ', ' + (i + 1) + ' bar(s) after Off (it fades out over ' + (has.slots ? X.FADE_OUT_BARS : 0) + ')'];
    }
    return [false, id + ' still booked notes 4 bars after Off'];
  }
  async function extraBooks(id, wantPlaying) {            // does this extra get notes booked on the next bar it could play?
    return onBookedBar(() => !player.state.wash && !player.state.cut, (bk, e) => {
      const n = bookedExtra(bk, id).length;
      return [wantPlaying ? n > 0 : n === 0, 'bar ' + (e.bar + 1) + ': ' + n + ' booked note(s) for ' + id];
    }, 4);
  }

  const CONTROLS = {
    'play': { about: 'Play / Stop', run: async () => {
      const was = player.state.playing; fire($('play')); await wait(50); const mid = player.state.playing; fire($('play')); await wait(80);
      return [mid === !was && player.state.playing === was, 'player.state.playing went ' + was + ' → ' + mid + ' → ' + player.state.playing]; } },
    'master-volume': { about: 'Master volume', reads: ['live'], run: async () => {
      const v0 = +$('volume').value; await settle(); const a = live().volume; fire($('volume'), 15); await settle(); const b = live().volume;
      return [near(b / a, 15 / v0, 0.03), 'audio node reads ' + a.toFixed(3) + ' → ' + b.toFixed(3) + ' (×' + (b / a).toFixed(3) + ', asked ×' + (15 / v0).toFixed(3) + ')']; } },
    'piano-volume': { about: 'Piano volume', reads: ['snapshot'], run: async () => { const old = $('pianoVol').value; fire($('pianoVol'), 70); const v = snap().pianoVolume; fire($('pianoVol'), old); return [near(v, 0.7), 'band.snapshot().pianoVolume = ' + v + ' (asked 0.7; no live read for the piano)']; } },
    'piano-snap': { about: 'Stay in key', run: async () => { fire($('snap')); const v = snapOn; fire($('snap')); return page(v === true && snapOn === false, 'a piano setting (changes which key your fingers land on, nothing in the engine): on, then off'); } },
    'midi-connect': { about: 'Connect MIDI', run: async () => [true, 'not pressed: it opens a Chrome permission prompt', 'untested'] },
    'tempo': { about: 'Tempo slider', run: async () => { const old = Math.round(player.state.bpm); fire($('tempo'), old + 3); const v = player.state.bpm; fire($('tempo'), old); return [v === old + 3 && player.state.bpm === old, 'player.state.bpm went ' + old + ' → ' + v + ' → ' + player.state.bpm]; } },
    'automix': { about: 'Auto-mix switch', run: async () => { const was = player.state.autoMix; fire($('automix')); const v = player.state.autoMix; fire($('automix')); return [v === !was && player.state.autoMix === was, 'player.state.autoMix ' + was + ' → ' + v + ' → ' + player.state.autoMix]; } },
    'layer-volume': { about: 'Volume, all 12 instruments', reads: ['live'], run: async () => {
      const old = LAYERS.map((l) => stripInput(l, 'vol').value); for (const l of LAYERS) fire(stripInput(l, 'vol'), 60); await settle();
      const L = live(), bad = LAYERS.filter((l) => !near(L.faders[l], forceOf(l) === 'off' ? 0 : curve(60), 0.01));
      LAYERS.forEach((l, i) => fire(stripInput(l, 'vol'), old[i]));
      return [!bad.length, bad.length ? 'audio node wrong on: ' + bad.map((l) => l + '=' + L.faders[l].toFixed(3)).join(', ') : 'audio nodes read ' + curve(60).toFixed(3) + ' on all 12 (asked ' + curve(60).toFixed(3) + ')']; } },
    'layer-tone': { about: 'Tone, all 12', needs: ['tone'], reads: ['live'], run: async () => {
      for (const l of LAYERS) fire(stripInput(l, 'tone'), -40); await settle();
      const L = live(), want = -0.4 * 18, bad = LAYERS.filter((l) => !near(L.tone[l], want, 0.3));   // instruments.js: darker = up to 18 dB less treble
      for (const l of LAYERS) fire(stripInput(l, 'tone'), 0);
      return [!bad.length, bad.length ? 'shelf filter wrong on: ' + bad.map((l) => l + '=' + L.tone[l]).join(', ') : 'audio shelf filters read ' + want.toFixed(1) + ' dB on all 12 (asked darker 40%), then put back']; } },
    'layer-room': { about: 'Room (instruments that have one)', needs: ['room'], reads: ['live'], run: async () => {
      const ls = has.roomLayers.filter((l) => stripInput(l, 'room')); for (const l of ls) fire(stripInput(l, 'room'), 100); await settle(); const a = live().room;
      for (const l of ls) fire(stripInput(l, 'room'), 150); await settle(); const b = live().room;
      const bad = ls.filter((l) => !(a[l] > 0) || !near(b[l] / a[l], 1.5, 0.05)); for (const l of ls) fire(stripInput(l, 'room'), 100);
      return [!bad.length && ls.length > 0, bad.length ? 'echo send wrong on: ' + bad.join(', ') : 'echo sends read ×1.5 on ' + ls.length + ' instruments (kick and bass have none, so no slider)']; } },
    'layer-on': { about: 'On, all 12', run: async () => {
      for (const l of LAYERS) fire(q('.inst[data-id="' + l + '"] [data-f="on"]'));
      for (let i = 0; i < 4; i++) {
        const e = await nextBar(); if (!e) return [false, 'no bar arrived'];
        if (player.state.blending) continue;
        const bad = LAYERS.filter((l) => !(e.levels[l] > 0));
        return [!bad.length, bad.length ? 'not playing on bar ' + (e.bar + 1) + ': ' + bad.join(', ') : 'bar ' + (e.bar + 1) + ' message: all 12 levels above 0'];
      }
      return [false, 'a blend ran for 4 bars, so the levels could not be read']; } },
    'all-auto': { about: 'Let the song decide (all)', run: async () => {
      fire($('allAuto')); const e = await nextBar(); if (!e) return [false, 'no bar arrived'];
      const forced = LAYERS.filter((l) => player.state.force[l]); return [!forced.length, forced.length ? 'still forced: ' + forced.join(', ') : 'player.state.force is empty from bar ' + (e.bar + 1)]; } },
    'layer-off': { about: 'Off, all 12', run: async () => {
      for (const l of LAYERS) fire(q('.inst[data-id="' + l + '"] [data-f="off"]'));
      const e = await nextBar(); if (!e) return [false, 'no bar arrived']; await settle();
      const L = has.live ? live() : null, bad = LAYERS.filter((l) => e.levels[l] !== 0 || (L && L.faders[l] > 0.001));
      return [!bad.length, bad.length ? 'still sounding: ' + bad.join(', ') : 'bar ' + (e.bar + 1) + ': all levels 0' + (L ? ', fader audio nodes read 0' : '')]; } },
    'layer-auto': { about: 'Song (hand back), all 12', run: async () => {
      for (const l of LAYERS) fire(q('.inst[data-id="' + l + '"] [data-f="auto"]'));
      for (let i = 0; i < 4; i++) {
        const e = await nextBar(); if (!e) return [false, 'no bar arrived'];
        if (player.state.blending) continue;
        const sec = C.sectionAt(A(), e.bar), bad = LAYERS.filter((l) => player.state.force[l] || (e.levels[l] > 0) !== (sec.levels[l] > 0));
        return [!bad.length, bad.length ? 'differs from the song plan: ' + bad.join(', ') : 'bar ' + (e.bar + 1) + ' levels match the song\'s ' + sec.name + ' plan'];
      }
      return [false, 'a blend ran for 4 bars']; } },
    'all-on': { about: 'Turn everything on', run: async () => {
      fire($('allOn')); const e = await nextBar(); const ok = !!e && !player.state.blending && LAYERS.every((l) => e.levels[l] > 0);
      fire($('allAuto')); await nextBar(); return [ok, ok ? 'bar ' + (e.bar + 1) + ': all 12 levels above 0; then handed back' : 'not all playing on the next bar']; } },
    'key': { about: 'Key chips', run: async () => {
      const old = player.state.key, k = (old + 2) % 12; fire(q('#keys [data-key="' + k + '"]'));
      const e = await nextBar(); fire(q('#keys [data-key="' + old + '"]')); const e2 = await nextBar();
      return [!!e && e.key === k && !!e2 && e2.key === old, 'bar messages said key ' + (e && C.NOTE_NAMES[e.key]) + ' (asked ' + C.NOTE_NAMES[k] + '), then ' + (e2 && C.NOTE_NAMES[e2.key]) + ' again']; } },
    'jump-section': { about: 'Click a part on the song map', needs: ['jump'], run: async () => {
      if (!(await untilCalm(10))) return [false, 'a mix kept running, so jumping would be refused'];
      const target = A().sections[4]; fire(q('#mapA .sec[data-i="4"]'));
      let e = null; for (let i = 0; i < 2 && !(e && e.bar === target.start); i++) e = await nextBar();
      return [!!e && e.bar === target.start, 'bar message: bar ' + (e && e.bar + 1) + ' (the Drop starts at bar ' + (target.start + 1) + ')']; } },
    'lane-open': { about: 'Open an instrument big', run: async () => { fire(q('#laneNames [data-layer="kick"]')); drawCloseup(); return page(!$('closeup').hidden && cu.layer === 'kick', 'view: the close-up shows ' + cu.layer); } },
    'cu-bars': { about: 'Close-up: bars shown', run: async () => { fire(q('#cuBars [data-n="2"]')); const v = cu.bars; fire(q('#cuBars [data-n="4"]')); return page(v === 2 && cu.bars === 4, 'view: 2 bars, then 4'); } },
    'cu-prev': { about: 'Close-up: earlier', run: async () => { cu.bar0 = 8; fire($('cuPrev')); return page(cu.bar0 === 4, 'view: window moved to bar ' + (cu.bar0 + 1)); } },
    'cu-next': { about: 'Close-up: later', run: async () => { fire($('cuNext')); return page(cu.bar0 === 8, 'view: window moved to bar ' + (cu.bar0 + 1)); } },
    'cu-now': { about: 'Close-up: go to now', run: async () => { fire($('cuNow')); const want = Math.floor((lastBar ? lastBar.bar : 0) / cu.bars) * cu.bars; return page(Math.abs(cu.bar0 - want) <= cu.bars, 'view: window at bar ' + (cu.bar0 + 1)); } },
    // ---- note edits: each one is proven on the notes the mixer books on the next bar where that note plays ----
    'note-mute': { about: 'Mute a note', needs: ['edits'], reads: ['booked'], run: async () => {
      if (!(await untilCalm(10))) return [false, 'a mix kept running'];
      const pick = activeLayer(['shaker', 'kick', 'hats', 'drums', 'strings', 'guitar']); if (!pick) return [false, 'no instrument playing with an editable note'];
      K.note = pick.note; fire(q('#laneNames [data-layer="' + pick.layer + '"]')); selectNote(K.note, lastBar.bar + 1); fire($('nMute'));
      const id = K.note.id;
      return onBookedBar((e) => playsOn(pick.layer)(e) && plain(e.bar).some((n) => n.id === id), (bk, e) => {
        const n = bk.find((x) => x.id === id); return [!n || !!n.muted, 'bar ' + (e.bar + 1) + ': ' + id + (n ? ' booked as muted' : ' not booked (silent)')]; }); } },
    'note-unmute': { about: 'Unmute', needs: ['edits'], reads: ['booked'], run: async () => {
      fire($('nUnmute')); const id = K.note.id;
      return onBookedBar((e) => playsOn(K.note.layer)(e) && plain(e.bar).some((n) => n.id === id), (bk, e) => {
        const n = bk.find((x) => x.id === id); return [!!n && !n.muted, 'bar ' + (e.bar + 1) + ': ' + id + (n && !n.muted ? ' booked and sounding again' : ' still missing')]; }); } },
    'note-louder': { about: 'Louder', needs: ['edits'], reads: ['booked'], run: async () => velCheck('nLouder', 1, 1.25) },
    'note-softer': { about: 'Softer', needs: ['edits'], reads: ['booked'], run: async () => velCheck('nSofter', 2, 1.25 * 0.8 * 0.8) },
    'note-higher': { about: 'Higher', needs: ['edits'], reads: ['booked'], run: async () => {
      const pick = activeLayer(['bass', 'strings', 'pluck', 'guitar', 'keys']); if (!pick) return [false, 'no tuned instrument playing now'];
      K.tune = pick.note; fire(q('#laneNames [data-layer="' + pick.layer + '"]')); selectNote(K.tune, lastBar.bar + 1); fire($('nHigher'));
      return pitchCheck(true); } },
    'note-lower': { about: 'Lower', needs: ['edits'], reads: ['booked'], run: async () => { fire($('nLower')); return pitchCheck(false); } },
    'cu-canvas': { about: 'Close-up: click an empty spot = add a note', needs: ['edits'], reads: ['booked'], run: async () => {
      const pick = activeLayer(['kick', 'drums', 'hats', 'strings', 'guitar', 'pluck'], true); if (!pick) return [false, 'no playing instrument with a free step'];
      fire(q('#laneNames [data-layer="' + pick.layer + '"]')); fire(q('#cuBars [data-n="1"]')); cu.bar0 = lastBar.bar + 1; drawCloseup();
      const { LEFT, top, rh, pps } = cu.geom, r = cv.getBoundingClientRect(), row = Math.floor(cu.rows.length / 2);
      cv.dispatchEvent(new MouseEvent('click', { clientX: r.left + LEFT + (pick.step + 0.5) * pps, clientY: r.top + top + row * rh + rh / 2, bubbles: true }));
      const add = player.getNoteEdits(code(A())).find((x) => x.op === 'add' && x.layer === pick.layer); if (!add) return [false, 'no add edit was stored'];
      K.addLayer = pick.layer; const id = pick.layer + ':' + add.step + ':add0';
      return onBookedBar(playsOn(pick.layer), (bk, e) => { const n = bk.find((x) => x.id === id); return [!!n && !n.muted, 'bar ' + (e.bar + 1) + ': new note ' + id + (n ? ' booked' : ' NOT booked')]; }); } },
    'note-undo': { about: 'Undo (also Cmd+Z / Ctrl+Z)', needs: ['edits'], run: async () => {
      const count = () => player.getNoteEdits(code(A())).filter((x) => x.op === 'add' && x.layer === K.addLayer).length, n0 = count();
      document.body.focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
      const n1 = count();
      return [n0 === 1 && n1 === 0, 'the engine\'s edit list for ' + K.addLayer + ': ' + n0 + ' added note(s) before Cmd+Z, ' + n1 + ' after'];
    } },
    'cu-onlybar': { about: 'Close-up: Only this bar', needs: ['edits', 'onlyBar'], reads: ['booked'], run: async () => {
      const pick = activeLayer(['kick', 'hats', 'clap', 'shaker', 'drums']); if (!pick) return [false, 'no drum playing now'];
      fire(q('#laneNames [data-layer="' + pick.layer + '"]')); const box = $('onlyBar'); box.checked = true;
      const bar = lastBar.bar + 2; selectNote(pick.note, bar); fire($("nMute")); box.checked = false;   // 2 bars ahead: the next bar may already be booked
      const ed = player.getNoteEdits(code(A())).find((x) => x.op === 'mute' && x.id === pick.note.id);
      const result = await onBookedBar((e) => e.bar === bar, (bk) => { const n = bk.find((x) => x.id === pick.note.id); return [!!ed && ed.onlyBar === bar && (!n || !!n.muted), 'bar ' + (bar + 1) + ': ' + pick.note.id + (n && !n.muted ? ' still sounding' : ' muted') + ', edit onlyBar=' + (ed && ed.onlyBar)]; });
      fire($('nUndo')); return result;
    } },
    'note-reset': { about: 'Reset edits for this instrument', needs: ['edits'], reads: ['booked'], run: async () => {
      const layers = [K.note && K.note.layer, K.tune && K.tune.layer, K.addLayer].filter((l, i, a) => l && a.indexOf(l) === i);
      for (const l of layers) { fire(q('#laneNames [data-layer="' + l + '"]')); fire($('nReset')); }
      const left = player.getNoteEdits(code(A())).filter((ed) => layers.includes(ed.layer || (ed.id || '').split(':')[0]));
      if (left.length) return [false, left.length + ' edits left'];
      return onBookedBar((e) => layers.some((l) => e.levels[l] > 0), (bk, e) => {
        const base = plain(e.bar), bad = bk.filter((n) => layers.includes(n.layer) && (/:add\d/.test(n.id) || n.muted || (() => { const b = base.find((x) => x.id === n.id); return b && !near(b.vel, n.vel, 0.02); })()));
        return [!bad.length, bad.length ? 'still edited on bar ' + (e.bar + 1) + ': ' + bad.map((n) => n.id).join(', ') : 'bar ' + (e.bar + 1) + ': ' + layers.join(', ') + ' booked exactly as the song wrote them'];
      }); } },
    'cu-close': { about: 'Close the close-up', run: async () => { fire($('cuClose')); return page($('closeup').hidden, 'view: closed'); } },
    'zoom-in': { about: 'Zoom +', run: async () => { fire($('zoomFit')); const a = view.pxPerBar; fire($('zoomIn')); return page(view.pxPerBar > a, 'view: px per bar ' + a.toFixed(1) + ' → ' + view.pxPerBar.toFixed(1)); } },
    'zoom-out': { about: 'Zoom −', run: async () => { const a = view.pxPerBar; fire($('zoomOut')); return page(view.pxPerBar < a, 'view: px per bar ' + a.toFixed(1) + ' → ' + view.pxPerBar.toFixed(1)); } },
    'track-wheel': { about: 'Cmd/Ctrl + scroll to zoom', run: async () => { const a = view.pxPerBar; tc.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })); return page(view.pxPerBar > a, 'view: px per bar ' + a.toFixed(1) + ' → ' + view.pxPerBar.toFixed(1)); } },
    'zoom-fit': { about: 'Fit song', run: async () => { fire($('zoomFit')); return page(view.fitted && view.scroll === 0, 'view: whole song in view'); } },
    'follow': { about: 'Follow', run: async () => { const was = view.follow; fire($('followBtn')); const v = view.follow; fire($('followBtn')); return page(v === !was && view.follow === was, 'view: follow ' + was + ' → ' + v + ' → ' + view.follow); } },
    'add-open': { about: 'Add instrument (header)', run: async () => { fire($('addInstBtn')); return page(!$('addDrawer').hidden, 'view: drawer opened'); } },
    'add-tab': { about: 'Instrument family tabs', needs: ['extras'], run: async () => { const tabs = qa('#addTabs button'); if (!tabs.length) return [false, 'no tabs']; fire(tabs[tabs.length - 1]); const v = addTab; fire(qa('#addTabs button')[0]); return page(v === tabsList()[tabs.length - 1], 'view: switched to ' + v + ' and back'); } },
    // ---- extras: proven on the notes the mixer books for them ----
    'add-item': { about: 'Add a catalog instrument', needs: ['extras'], reads: ['booked'], run: async () => {
      if (!(await untilCalm(10))) return [false, 'a mix kept running (added instruments rest during mixes)'];
      const def = X.CATALOG.find((d) => d.kind !== 'drum') || X.CATALOG[0];
      addTab = def.tab; paintCatalog(); const before = player.extras().length; fire(q('#catalog [data-id="' + def.id + '"]'));
      const after = player.extras(); K.extraId = after.length > before ? after[after.length - 1].id : null;
      if (!K.extraId) return [false, 'player.extras() did not grow'];
      return extraBooks(K.extraId, true); } },
    'extra-off': { about: 'Extra: Off', needs: ['extras', 'extraOn'], reads: ['booked'], run: async () => { fire(q('.inst[data-id="' + K.extraId + '"] [data-control="extra-off"]')); return extraStops(K.extraId); } },
    'extra-on': { about: 'Extra: On', needs: ['extras', 'extraOn'], reads: ['booked'], run: async () => { paintExtras(); fire(q('.inst[data-id="' + K.extraId + '"] [data-control="extra-on"]')); return extraBooks(K.extraId, true); } },
    'extra-volume': { about: 'Extra: volume', needs: ['extras', 'extraFader'], reads: ['live'], run: async () => {
      paintExtras(); fire(q('.inst[data-id="' + K.extraId + '"] [data-control="extra-volume"]'), 50); await settle();
      const v = live().extras[K.extraId].fader; return [near(v, 0.5, 0.01), 'audio node reads ' + v.toFixed(3) + ' (asked 0.5)']; } },
    'extra-edit': { about: 'Extra: Edit sound', needs: ['extras'], run: async () => { fire(q('.inst[data-id="' + K.extraId + '"] [data-control="extra-edit"]')); return page(!$('soundPanel').hidden && soundFor === K.extraId, 'view: sound panel open'); } },
    'sound-wave': { about: 'Sound: Shape', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('wave', 'triangle', 'triangle') },
    'sound-attack': { about: 'Sound: Attack', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('attack', 50, fromSlider.attack(50)) },
    'sound-decay': { about: 'Sound: Length', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('decay', 50, fromSlider.decay(50)) },
    'sound-bright': { about: 'Sound: Brightness', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('bright', 30, 0.3) },
    'sound-width': { about: 'Sound: Width', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('width', 60, 0.6) },
    'sound-octave': { about: 'Sound: Octave', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('octave', 1, 1) },
    'sound-room': { about: 'Sound: Room', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('room', 40, 0.4) },
    'sound-level': { about: 'Sound: Volume', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('level', 20, 0.2) },
    'sound-noise': { about: 'Sound: Breath', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('noise', 30, 0.3) },
    'sound-vibDepth': { about: 'Sound: Vibrato', needs: ['extras'], reads: ['snapshot', 'booked'], run: async () => soundCheck('vibDepth', 25, 25) },
    'sound-close': { about: 'Sound panel: Close', needs: ['extras'], run: async () => { fire(q('[data-control="sound-close"]')); return page($('soundPanel').hidden, 'view: closed'); } },
    'describe-text': { about: 'Describe it… box', needs: ['extras', 'describe'], run: async () => {
      const box = $('describeBox'); box.focus(); fire(box, 'warm plucky bell');
      // typing must not play the piano or press Space-to-sustain: a key event inside the box is ignored by piano.js
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); box.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', bubbles: true }));
      const held = qa('#pianoKeys .on').length; return page(box.value === 'warm plucky bell' && held === 0, 'text kept; piano keys pressed while typing: ' + held); } },
    'describe-add': { about: 'Describe it… Make it', needs: ['extras', 'describe'], run: async () => {
      const before = player.extras().length; fire($('describeBtn')); const after = player.extras(); K.describedId = after.length > before ? after[after.length - 1].id : null;
      fire($('describeBox'), 'warm plucky bell'); fire($('describeBtn')); const twice = player.extras().length;   // the same words again must not add a copy
      return [!!K.describedId && !!snap().extras[K.describedId] && twice === after.length, 'player.extras() and band.snapshot() have ' + K.describedId + '; the same words again added nothing. ' + $('describeMsg').textContent]; } },
    // Now: skip a fade. Off fades out over 2 bars; Now finishes it at once (off, volume back to full for next time); then On + Now.
    'extra-now': { about: 'Extra: Now (skip the fade)', needs: ['extras', 'extraOn', 'slots'], reads: ['snapshot'], run: async () => {
      const card = () => q('.inst[data-id="' + K.extraId + '"]'), x = () => player.extras().find((e) => e.id === K.extraId);
      fire(card().querySelector('[data-control="extra-off"]')); paintExtraStates();
      const fading = !!(x().fade && x().fade.dir === 'out'), shown = !card().querySelector('[data-control="extra-now"]').hidden;
      fire(card().querySelector('[data-control="extra-now"]')); const off = x(), ride1 = snap().extras[K.extraId].ride;
      fire(card().querySelector('[data-control="extra-on"]')); paintExtraStates(); fire(card().querySelector('[data-control="extra-now"]'));
      const on = x(), ride2 = snap().extras[K.extraId].ride;
      return [fading && shown && !off.on && !off.fade && ride1 === 1 && on.on && !on.fade && ride2 === 1,
        'Off started a fade out: ' + fading + ' (Now shown: ' + shown + '); Now → on=' + off.on + ', ride ' + ride1 + '; On then Now → on=' + on.on + ', ride ' + ride2]; } },
    'extra-remove': { about: 'Extra: Remove', needs: ['extras'], reads: ['booked'], run: async () => {
      const ids = [K.describedId, K.extraId].filter(Boolean);
      for (const id of ids) { paintExtras(); fire(q('.inst[data-id="' + id + '"] [data-control="extra-remove"]')); }
      const gone = (id) => !player.extras().some((x) => x.id === id) && !snap().extras[id];
      const leaving = ids.every((id) => gone(id) || player.extras().find((x) => x.id === id).leaving);
      if (!leaving) return [false, 'Remove did not start: not leaving and not gone'];
      for (let i = 0; i < 5 && !ids.every(gone); i++) await nextBar();
      if (!ids.every(gone)) return [false, 'still in player.extras() or band.snapshot() 5 bars after Remove'];
      const [ok, said] = await extraBooks(K.extraId, false);
      return [ok, 'faded out and gone from player.extras() and band.snapshot(); ' + said]; } },
    // ---- add-on channels: when all are in use, adding asks which one to swap out ----
    'swap-cancel': { about: 'Channels full: Cancel', needs: ['extras', 'slots'], run: async () => {
      if (!(await untilCalm(10))) return [false, 'a mix kept running'];
      for (const d of [X.CATALOG.find((c) => c.id === 'organ'), X.CATALOG.find((c) => c.id === 'conga')]) placeExtra(d, null);
      player.setExtraSlots(player.slotsUsed()); paintSlots();       // every channel taken
      const n = player.extras().length, def = X.CATALOG.find((c) => c.id === 'pad');
      addTab = def.tab; paintCatalog(); fire(q('#catalog [data-id="' + def.id + '"]'));
      const asked = !$('swapBox').hidden && player.extras().length === n;
      fire(q('[data-control="swap-cancel"]'));
      return [asked && $('swapBox').hidden && player.extras().length === n, 'full (' + player.slotsUsed() + '/' + player.state.slots + '): the click asked instead of adding (player.extras() stayed at ' + n + '); Cancel closed it and added nothing']; } },
    'swap-confirm': { about: 'Channels full: Swap (suggested)', needs: ['extras', 'slots'], run: async () => {
      const def = X.CATALOG.find((c) => c.role === 'lead'); addTab = def.tab; paintCatalog(); fire(q('#catalog [data-id="' + def.id + '"]'));
      const btn = q('[data-control="swap-confirm"]'); if (!btn) return [false, 'no swap prompt'];
      const out = btn.dataset.id, beforeIds = new Set(player.extras().map((x) => x.id)); fire(btn);
      const xs = player.extras(), added = xs.find((x) => !beforeIds.has(x.id)), o = xs.find((x) => x.id === out);
      K.swappedIn = added && added.id;
      const ok = !!added && (!o || o.leaving) && player.slotsUsed() === player.state.slots && !!snap().extras[added.id];
      return [ok, (added ? added.id + ' added (fading in: ' + !!added.fade + ')' : 'nothing added') + '; ' + out + (o ? (o.leaving ? ' leaving' : ' still in') : ' gone') + '; channels ' + player.slotsUsed() + '/' + player.state.slots]; } },
    'swap-core-off': { about: 'Swap prompt: switch off the band\'s Sax / Bass', needs: ['extras', 'slots'], run: async () => {
      const b = q('[data-control="swap-core-off"]'); if (!b || $('clashBox').hidden) return [false, 'no tip shown after adding a lead (is the Sax already off?)'];
      const layer = b.dataset.layer; fire(b);
      return [player.state.force[layer] === 'off', 'player.state.force.' + layer + ' = ' + player.state.force[layer]]; } },
    'swap-choose': { about: 'Channels full: swap out a different one', needs: ['extras', 'slots'], run: async () => {
      const def = X.CATALOG.find((c) => c.id === 'cowbell'); addTab = def.tab; paintCatalog(); fire(q('#catalog [data-id="' + def.id + '"]'));
      const b = q('[data-control="swap-choose"]'); if (!b) return [false, 'no other choice offered'];
      const out = b.dataset.id, beforeIds = new Set(player.extras().map((x) => x.id)); fire(b);
      const xs = player.extras(), added = xs.find((x) => !beforeIds.has(x.id)), o = xs.find((x) => x.id === out);
      player.setExtraSlots(X.SLOTS + 8); paintSlots();             // the rest of the check has room again
      return [!!added && (!o || o.leaving) && $('swapBox').hidden, (added ? added.id + ' added' : 'nothing added') + ' in place of ' + out + (o ? (o.leaving ? ' (leaving)' : ' (still in!)') : ' (gone)')]; } },
    'inband-go': { about: 'Already in the band: show its fader', run: async () => {
      const tabs = tabsList(); addTab = tabs[0]; paintCatalog(); const b = q('[data-control="inband-go"]'); if (!b) return [false, 'no "already in the band" row'];
      $('addDrawer').hidden = false; fire(b); const el = q('.inst[data-id="' + b.dataset.layer + '"]');
      return page($('addDrawer').hidden && !!el && el.classList.contains('flash'), 'view: drawer closed, the ' + b.dataset.layer + ' fader flashed'); } },
    'add-open-strip': { about: '+ Add instrument (strip)', run: async () => { fire($('addInst2')); return page(!$('addDrawer').hidden, 'view: drawer opened'); } },
    'add-close': { about: 'Add drawer: Close', run: async () => { fire($('addClose')); return page($('addDrawer').hidden, 'view: closed'); } },
    'songs-open': { about: 'Songs button', run: async () => { fire($('songsBtn')); return page(!$('songsDrawer').hidden && qa('#songList li').length >= 40, 'view: ' + qa('#songList li').length + ' songs listed'); } },
    'songs-filter': { about: 'Songs: genre filter', run: async () => { fire(q('#songFilter [data-f="deep"]')); const n = qa('#songList li').length; fire(q('#songFilter [data-f="all"]')); return page(n >= 10 && n < folder.length, 'view: ' + n + ' Deep house songs shown, then all'); } },
    'songs-sort': { about: 'Songs: sort', run: async () => { fire($('songSort'), 'tempo'); const first = q('#songList li .nm span').textContent; fire($('songSort'), 'energy'); return page(/1[23]\d bpm/.test(first), 'view: fastest first: ' + first); } },
    // likes are the page's own taste notes (no engine effect): proven by the three ideas changing
    'song-like': { about: 'Songs: Like', run: async () => {
      const a = A(), li = qa('#songList li').find((l) => !taste.likes[l.dataset.code] && !l.classList.contains('now') && !l.classList.contains('next') && l.dataset.code.startsWith(a.styleId + '-'));
      if (!li) return [false, 'no song of this genre to like'];
      const c = li.dataset.code; fire(li.querySelector('[data-control="song-like"]'));
      const shown = await likedShows(); fire(q('#songList li[data-code="' + c + '"] [data-control="song-like"]'));
      return page(!!shown, shown ? 'an idea now says: "' + shown + '"; then un-liked' : 'no idea mentioned the like'); } },
    'song-not': { about: 'Songs: Not this', run: async () => {
      const c = sugs[0] && code(sugs[0].song); if (!c) return [false, 'no idea to rule out'];
      fire(q('#songList li[data-code="' + c + '"] [data-control="song-not"]')); const gone = !sugs.some((g) => code(g.song) === c) && !!taste.nots[c];
      fire(q('#songList li[data-code="' + c + '"] [data-control="song-not"]')); return page(gone && !taste.nots[c], 'ruled out ' + c + ': it left the three ideas; then allowed back'); } },
    'song-next': { about: 'Songs: Play next', run: async () => {
      const li = qa('#songList li').find((l) => !l.classList.contains('now') && !l.classList.contains('next')); const c = li.dataset.code; fire(li.querySelector('[data-control="song-next"]'));
      const got = code(player.state.after || player.state.B); return [got === c, 'player.state up next = ' + got + ' (asked ' + c + ')']; } },
    'songs-close': { about: 'Songs: Close', run: async () => { fire($('songsClose')); return page($('songsDrawer').hidden, 'view: closed'); } },
    'suggest-shuffle': { about: 'Three different ones', run: async () => { const before = sugs.map((g) => code(g.song)).join(); fire($('shuffleBtn')); const changed = sugs.map((g) => code(g.song)).join() !== before; return page(changed && sugs.length === 3, 'the page\'s ideas changed: ' + sugs.map((g) => g.song.name).join(', ')); } },
    'suggestion': { about: 'Click an idea card', run: async () => { const g = sugs[1]; fire(q('#sugs [data-i="1"]')); const got = code(player.state.after || player.state.B); return [got === code(g.song), 'player.state up next = ' + got + ' (card: ' + code(g.song) + ')']; } },
    'like-now': { about: 'Like (Deck A)', run: async () => {
      const c = code(A()), was = !!taste.likes[c]; if (was) fire($('likeNow'));
      fire($('likeNow')); const shown = await likedShows(); fire($('likeNow')); if (was) fire($('likeNow'));
      return page(!!shown, shown ? 'an idea now says: "' + shown + '"; then put back' : 'no idea mentioned the like'); } },
    'exit-smooth': { about: 'Smooth blend', run: async () => {
      if (!(await untilCalm(20))) return [false, 'a mix kept running for 20 bars, so a fresh Smooth blend could not be tested'];
      fire($('exSmooth')); const a = player.state.armed; return [!!a && a.len === 16, 'player.state.armed = ' + JSON.stringify(a)]; } },
    'exit-quick': { about: 'Quick mix', run: async () => { fire($('exQuick')); const st = player.state; return [!!(st.armed && st.armed.quick) || (st.blending && st.quick), 'player.state: quick mix ' + (st.armed ? 'waiting for its line' : 'running')]; } },
    'exit-cut': { about: 'Cut', run: async () => { const want = code(player.state.B); fire($('exCut')); const ok = await untilSong(want, 2); return [ok, 'player.state.A is ' + code(A()) + ' (wanted ' + want + ') within 2 bars']; } },
    'exit-wash': { about: 'Wash', run: async () => { const want = code(player.state.B); fire($('exWash')); const armed = !!player.state.wash; const ok = await untilSong(want, 4); return [armed && ok, 'player.state.wash was set; ' + code(A()) + ' playing after it (wanted ' + want + ')']; } },
    'not-now': { about: 'Not this (Deck A)', run: async () => {
      if (!(await untilCalm(10))) return [false, 'a mix kept running'];
      const c = code(A()); fire($('notNow')); const st = player.state, out = !!(st.armed || st.blending || st.cut || st.wash);
      const ok = !!taste.nots[c] && out; delete taste.nots[c]; saveTaste(); makeSuggestions();
      return [ok, 'player.state: mix-out ' + (st.armed ? 'waiting (quick)' : st.blending ? 'running' : st.cut ? 'cut' : 'NOT armed') + '; ' + c + ' marked Not this (cleared again for the check)']; } },
    'pick-exit': { about: 'How picks mix in', run: async () => { fire(q('#pickExit [data-x="smooth"]')); const v = pickExit; fire(q('#pickExit [data-x="quick"]')); return page(v === 'smooth' && pickExit === 'quick', 'a page setting used by Genre / Calmer / More upbeat: smooth, then quick'); } },
    'upbeat': { about: 'More upbeat', run: async () => {
      const ea = energyOf(A()); fire($('upbeatBtn')); const b = player.state.after || player.state.B, st = player.state;
      return [energyOf(b) >= ea && (!!st.armed || st.blending || !!st.wash || !!st.cut), 'player.state up next: ' + b.style + ', energy ' + energyOf(b) + ' (now ' + ea + '); a mix is ' + (st.armed ? 'waiting' : st.blending ? 'running' : 'set')]; } },
    'calmer': { about: 'Calmer', run: async () => { const ea = energyOf(A()); fire($('calmerBtn')); const b = player.state.after || player.state.B; return [energyOf(b) <= ea, 'player.state up next: ' + b.style + ', energy ' + energyOf(b) + ' (now ' + ea + ')']; } },
    'style': { about: 'Genre chips', run: async () => { const id = A().styleId === 'deep' ? 'club' : 'deep'; fire(q('#styles [data-id="' + id + '"]')); const b = player.state.after || player.state.B; return [b.styleId === id, 'player.state up next is ' + b.style + ' (asked ' + C.STYLES[id].name + ')']; } },
    'check-wiring': { about: 'This button', run: async () => [true, 'this button: it opened the question below', 'untested'] },
    'check-run': { about: 'Check: Run it', run: async () => [true, 'the button that started this run (automation starts it directly)', 'untested'] },
    'check-cancel': { about: 'Check: Cancel', run: async () => [true, 'not pressed during a run (it closes the question)', 'untested'] },
    'check-close': { about: 'Check panel: Close', run: async () => [true, 'not pressed: it would hide these results', 'untested'] },
  };
  // A louder/softer press, proven on the next bar where the note plays: booked loudness = written loudness × the change.
  async function velCheck(btn, presses, mul) {
    const n = K.note; fire(q('#laneNames [data-layer="' + n.layer + '"]')); selectNote(n, lastBar.bar + 1);
    for (let i = 0; i < presses; i++) fire($(btn));
    return onBookedBar((e) => playsOn(n.layer)(e) && plain(e.bar).some((x) => x.id === n.id), (bk, e) => {
      const b = bk.find((x) => x.id === n.id), base = plain(e.bar).find((x) => x.id === n.id), want = clamp(base.vel * mul, 0.05, 1.5);
      return [!!b && near(b.vel, want, 0.02), 'bar ' + (e.bar + 1) + ': ' + n.id + ' booked at loudness ' + (b ? b.vel.toFixed(3) : 'none') + ' (written ' + base.vel.toFixed(3) + ' × ' + mul.toFixed(2) + ' = ' + want.toFixed(3) + ')']; });
  }
  // Higher/Lower: the edited note is booked on the next bar it plays, and the engine's note list shows its new pitch.
  async function pitchCheck(up) {
    const n = K.tune;
    return onBookedBar((e) => playsOn(n.layer)(e) && plain(e.bar).some((x) => x.id === n.id), (bk, e) => {
      const b = bk.find((x) => x.id === n.id), was = plain(e.bar).find((x) => x.id === n.id), now = edited(e.bar).find((x) => x.id === n.id);
      const moved = now && was && now.sounding.join() !== was.sounding.join();
      return [!!b && (up ? moved : !moved), 'bar ' + (e.bar + 1) + ': ' + n.id + (b ? ' booked' : ' NOT booked') + ', sounding ' + (was && was.sounding.map(Math.round).join('/')) + ' → ' + (now && now.sounding.map(Math.round).join('/'))]; });
  }
  // Sound settings: stored in the band's recipe (heard from the extra's next note), and the extra still gets notes booked.
  async function soundCheck(field, sliderValue, want) {
    const el = q('[data-control="sound-' + field + '"]'); if (!el) return [false, 'no control'];
    fire(el, sliderValue); const got = snap().extras[K.extraId].recipe[field];
    const okVal = typeof want === 'string' ? got === want : near(got, want, Math.abs(want) * 0.03 + 0.002);
    const [books, said] = await extraBooks(K.extraId, true);
    return [okVal && books, 'setting stored for the next note: recipe.' + field + ' = ' + (typeof got === 'number' ? got.toFixed(4) : got) + ' (asked ' + (typeof want === 'number' ? want.toFixed(4) : want) + '); ' + said];
  }
  // After a like: do the three ideas now say "Because you liked …"? (a few reshuffles, since ideas have a little chance in them)
  async function likedShows() {
    for (let i = 0; i < 8; i++) { const g = sugs.find((x) => /Because you liked/.test(x.why)); if (g) return g.why; makeSuggestions(true); await wait(10); }
    return null;
  }

  // Badge every control whose hooks are missing (done once at start).
  function markMissing() {
    for (const name in CONTROLS) {
      const miss = (CONTROLS[name].needs || []).filter((h) => !has[h]);
      if (miss.length) qa('[data-control="' + name + '"]').forEach((el) => markComing(el, 'needs ' + miss.join(', ')));
    }
    if (!has.describe) markComing($('describeBtn'), 'Extras.describe is missing');
    if (!has.jump) $('jumpMsg').textContent = 'Click-to-jump is coming (no player.jumpTo yet).';
  }

  const RESULT_WORD = { proven: 'PROVEN', page: 'PAGE ONLY', untested: 'NOT TESTED', fail: 'FAIL', coming: 'COMING' };
  let checking = false;
  // The check button asks first, inside the page; automation (DeckCheck.run(), ?check=1) runs straight away.
  $('checkBtn').onclick = () => { openDrawer('checkDrawer'); $('checkConfirm').hidden = checking; };
  $('checkRun').onclick = () => { $('checkConfirm').hidden = true; runCheck(); };
  $('checkCancel').onclick = () => { $('checkConfirm').hidden = true; openDrawer(null); };

  async function runCheck() {
    if (checking) return null; checking = true;
    $('checkConfirm').hidden = true;
    audio(); await ctx.resume();
    if (!player.state.playing) { player.start(); paintPlay(); }
    openDrawer('checkDrawer'); $('checkSum').textContent = ' running… (about a minute and a half)'; $('checkBack').textContent = '';
    const body = $('checkBody'); body.innerHTML = '';
    const rows = [];
    while (!lastBar) await wait(100);
    // what the check changes and must put back (deep copies, so nothing it does can alter them)
    const st = player.state, deep = (x) => JSON.parse(JSON.stringify(x));
    const before = { vol: $('volume').value, forces: Object.assign({}, st.force), autoMix: st.autoMix, key: st.key, bpm: st.bpm, taste: JSON.stringify(taste),
      A: st.A, B: st.B, userQueued, extras: new Set(extrasList().map((x) => x.id)), pickExit, view: Object.assign({}, view),
      sliders: qa('.inst:not(.extra) input').map((el) => [el, el.value]), edits: has.edits ? deep(player.getNoteEdits(code(st.A))) : null };
    // auto-mix would start its own blend in the middle of the check, so it is off while the check runs (and put back after)
    player.setAutoMix(false); $('automix').checked = false;
    const slotsWas = has.slots ? player.state.slots : 0;
    if (has.slots) player.setExtraSlots(slotsWas + 8);       // room for the check's own extras; the swap rows fill the channels on purpose
    const addRow = (r) => {
      rows.push(r); const tr = document.createElement('tr');
      tr.innerHTML = '<td></td><td></td><td></td>'; tr.children[0].textContent = r.name + (r.about ? ' · ' + r.about : '');
      tr.children[1].textContent = RESULT_WORD[r.result]; tr.children[1].className = r.result;
      tr.children[2].textContent = r.detail; body.appendChild(tr);
    };
    try {
      // 1. every tagged element must be on the list
      const names = new Set(qa('[data-control]').map((el) => el.dataset.control));
      for (const n of names) if (!CONTROLS[n]) addRow({ name: n, result: 'fail', detail: 'has data-control but is NOT in the CONTROLS table' });
      // 2. press each control in turn
      for (const name in CONTROLS) {
        const c = CONTROLS[name], miss = (c.needs || []).filter((h) => !has[h]), noRead = (c.reads || []).filter((h) => !has[h]);
        if (miss.length) { addRow({ name, about: c.about, result: 'coming', detail: 'coming: needs ' + miss.join(', ') }); continue; }
        if (noRead.length) { addRow({ name, about: c.about, result: 'coming', detail: 'works, but the engine cannot be read back yet: needs ' + noRead.join(', ') }); continue; }
        let r; try { r = await c.run(); } catch (e) { r = [false, 'broke: ' + (e && e.message)]; }
        const kind = r[2] || 'engine';
        addRow({ name, about: c.about, result: kind === 'untested' ? 'untested' : !r[0] ? 'fail' : kind === 'page' ? 'page' : 'proven', detail: r[1] });
      }
    } finally {
      // 3. put back what the check changed
      try {
        for (const [el, v] of before.sliders) if (el.isConnected && el.value !== v) fire(el, v);
        for (const l of LAYERS) setForce(l, before.forces[l] || 'auto');
        if (before.edits) player.setNoteEdits(code(before.A), before.edits);
        for (const x of extrasList()) if (!before.extras.has(x.id)) player.removeExtra(x.id);
        if (has.slots) { player.setExtraSlots(slotsWas); swapFor = null; paintSwap(); showClash({}); }
        taste = JSON.parse(before.taste); saveTaste();
        pickExit = before.pickExit; for (const b of $('pickExit').children) b.classList.toggle('on', b.dataset.x === pickExit);
        Object.assign(view, before.view); $('followBtn').classList.toggle('on', view.follow);
        // the song: the one that was playing comes back (same code) from its Groove, and what was up next is queued again
        userQueued = before.userQueued; player.load(before.A); if (has.jump) player.jumpTo(2); if (before.B) player.queue(before.B);
        player.setKey(before.key); player.setTempo(before.bpm);
        if (player.state.autoMix !== before.autoMix) fire($('automix'));
        fire($('volume'), before.vol);
        openSound(null); paintExtras(); paintCatalog(); paintStripStates(); paintDecks(); makeSuggestions(); if (cu.layer) $('cuClose').click();
        $('checkBack').textContent = 'Put back: "' + before.A.name + '" is playing again from its Groove' + (before.B ? ', and "' + before.B.name + '" is up next again' : '') + '. Your edits, added instruments, On/Off, sliders, key, tempo and likes are as they were.';
      } catch (e) { addRow({ name: '(put back)', result: 'fail', detail: 'putting things back failed: ' + e.message }); }
      checking = false;
    }
    // prove the put-back too: on the next bar the old song is playing, in its Groove, with the old song up next
    const back = await nextBar(), st2 = player.state;
    const backOk = !!back && code(st2.A) === code(before.A) && back.section === 'Groove' && (!before.B || code(st2.B) === code(before.B)) && st2.key === before.key;
    if (!backOk) { $('checkBack').textContent = 'Putting the song back did not fully work: now playing ' + code(st2.A) + (back ? ' (' + back.section + ')' : '') + '.'; $('checkBack').className = 'small coral'; }
    else $('checkBack').className = 'small teal';
    const count = (k) => rows.filter((r) => r.result === k);
    const result = { rows: rows.map((r) => ({ name: r.name, result: r.result, ok: r.result === 'proven' || r.result === 'page' ? true : r.result === 'fail' ? false : null, detail: r.detail })),
      proven: count('proven').length, pageOnly: count('page').length, notTested: count('untested').length, failed: count('fail').length,
      coming: count('coming').map((r) => r.name), putBack: backOk };
    result.passed = result.proven;
    $('checkSum').textContent = ' ' + result.proven + ' proven on the engine · ' + result.pageOnly + ' page-only · ' + result.notTested + ' not tested · ' + result.failed + ' failed' + (result.coming.length ? ' · ' + result.coming.length + ' coming' : '');
    $('wiring-result').textContent = JSON.stringify(result);
    openDrawer('checkDrawer');
    return result;
  }
  window.DeckCheck = { run: runCheck, CONTROLS, has };

  // =====================================================================================================
  // START
  // =====================================================================================================
  buildCoreStrip();
  markMissing();
  paintDecks(); paintFromSong(); paintStripStates(); makeSuggestions();
  requestAnimationFrame(frame);
  // For automation only: ?autoplay=1 starts the music without a click (needs Chrome's autoplay flag),
  // ?check=1 also runs the wiring check after a few bars.
  if (params.get('autoplay') === '1' || params.get('check') === '1') {
    audio(); ctx.resume().then(() => { player.start(); paintPlay(); });
    if (params.get('check') === '1') (async () => { while (barCount < 3) await wait(200); runCheck(); })();
  }
  window.__deck = { get player() { return player; }, get band() { return band; }, get drawMs() { return drawMs; }, audio, has, zoom, openCloseup, addExtra, openSound, openDrawer, selectNote };   // for poking around in the console
})();
