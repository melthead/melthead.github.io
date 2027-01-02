// piano-coach.js — the piano coach preview (design/piano-coach.html).
//
// What it is: a page to LOOK AT and LISTEN TO while you learn to play over the band. Four parts:
//   1. This song's chords     the chords the band is looping, with their notes lit on a small keyboard;
//                             the one playing now is marked, and the one coming next.
//   2. The scale in every key any of the 12 keys: the 7 notes, the 5 "always safe" ones, the chords built from them.
//   3. Rhythm ideas           word-rhythms ("ba-ba", "pine-ap-ple", "wa-ter-mel-on") drawn on 16 steps. Tap one
//                             and the piano plays it in time with the band, on notes of the current chord.
//   4. A ready-made solo      the 8-bar solo the band itself plays in this song, on the piano, key by key.
// What it is NOT: it does not listen to you and does not grade your playing.
//
// It keeps no copy of the music. Chords, scales and safe notes come from Composer (chordPitchClasses,
// scalePitchClasses, pentaOf, chordName); the song and its solo from Composer.makeSong; what is playing now from
// the mixer's 'bar' messages. It changes nothing in the engine. It only calls: player.load / queue / cut /
// start / stop / setKey / clock / drainUI, and band.pianoOn / pianoOff (your piano's own sound).
//
// THE ONE COPY: the band's written rhythm cells (RIFF_CELLS, SOLO_CELLS in js/composer.js) are not handed out by
// the engine, so the cards that say "the band uses this rhythm" carry a copy below (BAND_CELLS).
// test/coach-check.js reads js/composer.js and fails if the copy and the engine ever differ.
(function () {
  'use strict';
  const C = window.Composer, $ = (id) => document.getElementById(id);
  const NAMES = C.NOTE_NAMES, IS_BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
  const LOW = 60, HIGH = 83;                         // the playable keyboard: C4 to B5 (two octaves fit a phone)
  const newSeed = () => 1 + Math.floor(Math.random() * 99999);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const keyOff = (key) => (key > 6 ? key - 12 : key);                     // the same fold the engine uses (Composer.keyCents)
  const fold = (m) => { while (m > HIGH) m -= 12; while (m < LOW) m += 12; return m; };
  const noteName = (m) => NAMES[((m % 12) + 12) % 12];

  // A copy of the band's written cells (see THE ONE COPY above).
  const BAND_CELLS = {
    riff: ['x.....o.x.......', '....x.o.x.......', 'x...o.o.........', '....x...o.......', 'o.o.x...........', '....o.o.x...o...', 'x.....o.....x...', '........o.o.x...'],
    solo: ['x.ox.o.x..x.o.x.', 'x..x..x.x.ox.x..', '..x.xo.x..x.xo.x', 'x.gxo.x.gxo.x.x.', '.xox.x.ox.xo.x.x', 'x.x.o.xgx.o.xox.'],
  };
  const BAND_SAYS = { riff: 'The band\'s piano riff uses this rhythm', solo: 'The band\'s fast solo uses this rhythm' };
  // The rhythm cards. pat = one character per sixteenth, the engine's own alphabet:
  //   x = loud (accent)   o = medium   - = soft   g = ghost (barely there)   . = rest
  // syl = one syllable per sound, in order. Cards written by this page have no `band`; cards copied from the
  // band's cells name which list they are from.
  const GROUPS = [
    { id: 'twos', name: 'Twos', about: 'Two sounds on every beat.' },
    { id: 'threes', name: 'Threes', about: 'Sounds grouped in threes. Three does not fit evenly into a beat, and that push is the Afro house feel.' },
    { id: 'fours', name: 'Fours', about: 'Four quick sounds fill one beat.' },
  ];
  const rep = (list, n) => { let out = []; for (let i = 0; i < n; i++) out = out.concat(list); return out; };
  const CARDS = [
    { id: 'ba-ba', group: 'twos', words: 'ba-ba', pat: 'x.o.x.o.x.o.x.o.', syl: rep(['ba', 'ba'], 4), tip: 'Two even sounds on every beat. The first of each pair is the strong one.' },
    { id: 'o-range', group: 'twos', words: 'o-range', pat: 'x.o.....x.o.....', syl: rep(['o', 'range'], 2), tip: 'Say it, then leave room. The space is part of the rhythm.' },
    { id: 'riff-1', group: 'twos', words: 'ba, o-range', pat: BAND_CELLS.riff[2], syl: ['ba', 'o', 'range'], band: 'riff', tip: 'The piano calls, then leaves half the bar empty.' },
    { id: 'riff-3', group: 'twos', words: '(wait) o-range ba ba', pat: BAND_CELLS.riff[5], syl: ['o', 'range', 'ba', 'ba'], band: 'riff', tip: 'The answer: let the first beat go by, then come in.' },
    { id: 'pine-ap-ple', group: 'threes', words: 'pine-ap-ple', pat: 'xoo.xoo.xoo.xoo.', syl: rep(['pine', 'ap', 'ple'], 4), tip: 'Three quick sounds and a breath, on every beat.' },
    { id: 'three-three-two', group: 'threes', words: 'pine-ap-ple pine-ap-ple ba-ba', pat: 'x.o.o.x.o.o.x.o.', syl: ['pine', 'ap', 'ple', 'pine', 'ap', 'ple', 'ba', 'ba'], tip: 'Even sounds, but the loud ones come after 3, 3 and 2. Count 1-2-3, 1-2-3, 1-2.' },
    { id: 'solo-2', group: 'threes', words: 'pine . ap . ple, ba da-ba ba', pat: BAND_CELLS.solo[1], syl: ['pine', 'ap', 'ple', 'ba', 'da', 'ba', 'ba'], band: 'solo', tip: 'Three slow pushes (each one 3 steps long), then a quick pair.' },
    { id: 'solo-1', group: 'threes', words: 'ba da-BA da BA, BA da BA', pat: BAND_CELLS.solo[0], syl: ['ba', 'da', 'BA', 'da', 'BA', 'BA', 'da', 'BA'], band: 'solo', tip: 'The 3 + 3 + 2 push with quick notes tucked in between the loud ones.' },
    { id: 'wa-ter-mel-on', group: 'fours', words: 'wa-ter-mel-on', pat: 'xooo....xooo....', syl: rep(['wa', 'ter', 'mel', 'on'], 2), tip: 'Four quick sounds, then rest a whole beat.' },
    { id: 'wa-ter-mel-on-nonstop', group: 'fours', words: 'wa-ter-mel-on, non-stop', pat: 'xoooxoooxoooxooo', syl: rep(['wa', 'ter', 'mel', 'on'], 4), tip: 'Every step of the bar. This is how fast the band\'s solo runs.' },
    { id: 'ba-ba-da-ba', group: 'fours', words: 'ba ba da ba', pat: 'x.xox...x.xox...', syl: rep(['ba', 'ba', 'da', 'ba'], 2), tip: 'Two steady sounds, a quick "da", and land.' },
    { id: 'solo-4', group: 'fours', words: 'ba (a)-da-ba, ba (a)-da-ba, ba ba', pat: BAND_CELLS.solo[3], syl: ['ba', 'a', 'da', 'ba', 'ba', 'a', 'da', 'ba', 'ba', 'ba'], band: 'solo', tip: 'The small blocks are ghost notes: barely touched, they set up the loud note after them.' },
  ];
  const VEL = { x: 0.95, o: 0.7, '-': 0.5, g: 0.3 };                     // how hard the piano plays each kind of step
  const hitsOf = (pat) => { const out = []; for (let i = 0; i < 16; i++) if (VEL[pat[i]]) out.push(i); return out; };
  // Which chord note each sound of a rhythm card gets: 0 = the chord's home note, 2 = its third, 4 = its fifth.
  // A fixed little shape (home, up, up, back...), so the same card always plays the same tune over the same chord.
  const CARD_TUNE = [0, 2, 4, 2, 4, 0, 2, 0, 4, 2];

  // ---------- the engine ----------
  const url = new URLSearchParams(location.search), asked = /^([a-z0-9]+)-(\d{1,9})$/i.exec(url.get('code') || '');
  const ui = { style: asked && C.STYLES[asked[1].toLowerCase()] ? asked[1].toLowerCase() : 'afro', follow: true, pickKey: 0, pickMode: 'minor', slow: false, bars: 2, drawn: '' };
  let ctx = null, band = null, player = null, piano = null, lastBar = null;
  let song = C.makeSong(ui.style, asked && C.STYLES[asked[1].toLowerCase()] ? +asked[2] : newSeed());

  // Browsers only allow sound after a tap, so the sound engine is built on the first one.
  function audio() {
    if (band) { if (ctx.state !== 'running') ctx.resume(); return band; }
    ctx = new AudioContext({ latencyHint: 'interactive' });
    band = Band.createBand(ctx); player = Mixer.createPlayer(ctx, band);
    MySounds.wear(band);                             // your piano, as you shaped it in the Mixer
    player.setAutoMix(false);                        // one song, looping its middle, so the chords you study stay put
    player.load(song);
    return band;
  }
  const playing = () => !!(player && player.state.playing);
  const curSong = () => (player ? player.state.A : song);
  const curKey = () => (player ? (player.state.pendingKey !== null ? player.state.pendingKey : (lastBar || playing() ? player.state.key : curSong().key)) : song.key);
  const curMode = () => (lastBar && playing() ? lastBar.mode : curSong().mode);

  // ---------- small drawn keyboards (look only) ----------
  // mark(midi) returns the classes for that key ('' = an ordinary key). Every key carries data-pc (0 = C).
  function miniKeys(box, low, high, mark) {
    box.innerHTML = '';
    const whites = []; for (let m = low; m <= high; m++) if (!IS_BLACK[m % 12]) whites.push(m);
    const w = 100 / whites.length;
    whites.forEach((m, i) => {
      const k = el('i', 'w ' + mark(m)); k.dataset.pc = m % 12; k.dataset.midi = m; k.style.left = i * w + '%'; k.style.width = w + '%'; box.appendChild(k);
      if (m + 1 <= high && IS_BLACK[(m + 1) % 12]) { const b = el('i', 'b ' + mark(m + 1)); b.dataset.pc = (m + 1) % 12; b.dataset.midi = m + 1; b.style.left = (i + 1) * w - w * 0.3 + '%'; b.style.width = w * 0.6 + '%'; box.appendChild(b); }
    });
  }
  // A chord's four notes, stacked upward from its home note (so the shape on the keys is the shape your hand makes).
  function stacked(pcs) { const out = [60 + pcs[0]]; for (let i = 1; i < pcs.length; i++) { let m = 60 + pcs[i]; while (m <= out[i - 1]) m += 12; out.push(m); } return out; }

  // ---------- 1. this song's chords ----------
  function drawChords() {
    const s = curSong(), key = curKey(), mode = curMode();
    $('songName').textContent = s.name;
    $('songTag').textContent = s.styleId + '-' + s.seed + ' · ' + NAMES[key] + ' ' + mode + ' · ' + Math.round(player ? player.state.bpm : s.bpm) + ' bpm';
    const loop = $('loop'); loop.innerHTML = '';
    s.prog.forEach((deg, i) => { const c = el('span'); c.dataset.slot = i; c.dataset.deg = deg; c.appendChild(el('small', '', 'bars ' + (i * 2 + 1) + '-' + (i * 2 + 2))); c.appendChild(document.createTextNode(C.chordName(key, mode, deg))); loop.appendChild(c); });
    const box = $('chords'); box.innerHTML = '';
    for (const deg of s.prog.filter((d, i) => s.prog.indexOf(d) === i)) {
      const pcs = C.chordPitchClasses(key, mode, deg), keys = stacked(pcs);
      const card = el('div', 'chord'); card.dataset.deg = deg; card.dataset.pcs = pcs.join(','); card.dataset.name = C.chordName(key, mode, deg);
      const head = el('div', 'head'); head.appendChild(el('span', 'name', card.dataset.name)); head.appendChild(el('span', 'notes', pcs.map((p) => NAMES[p]).join(' · '))); head.appendChild(el('span', 'badge'));
      const slots = s.prog.map((d, i) => (d === deg ? (i * 2 + 1) + '-' + (i * 2 + 2) : null)).filter(Boolean);
      head.appendChild(el('span', 'bars', 'bars ' + slots.join(', ')));
      card.appendChild(head);
      const mini = el('div', 'mini'); miniKeys(mini, 60, 83, (m) => (keys.includes(m) ? 'lit' + (m === keys[0] ? ' root' : '') : '')); card.appendChild(mini);
      box.appendChild(card);
    }
    ui.drawn = s.styleId + '-' + s.seed + ':' + key + ':' + mode;
    markChords();
  }
  // Which card is playing now and which comes next. Stopped: the song's first chord is "first".
  function markChords() {
    const s = curSong(), live = playing() && lastBar;
    const nowDeg = live ? lastBar.chordDeg : s.prog[0], nextDeg = live ? lastBar.nextChordDeg : null;
    for (const card of $('chords').children) {
      const d = +card.dataset.deg, now = d === nowDeg, next = !now && nextDeg !== null && d === nextDeg;
      card.classList.toggle('now', now); card.classList.toggle('next', next);
      card.querySelector('.badge').textContent = now ? (live ? 'now' : 'first') : (next ? 'next, in ' + lastBar.nextChordIn + (lastBar.nextChordIn === 1 ? ' bar' : ' bars') : '');
    }
    const slot = live && !/Mixing/.test(lastBar.section) ? Math.floor(lastBar.bar / 2) % 4 : (live ? -1 : 0);
    for (const c of $('loop').children) c.classList.toggle('now', +c.dataset.slot === slot && +c.dataset.deg === nowDeg);
    const key = curKey(), mode = curMode();
    $('nowChord').textContent = C.chordName(key, mode, nowDeg);
    $('nextChord').textContent = live ? 'then ' + lastBar.nextChord + ' in ' + lastBar.nextChordIn + (lastBar.nextChordIn === 1 ? ' bar' : ' bars') : '';
    $('where').textContent = live ? lastBar.section + ' · bar ' + (lastBar.bar % s.totalBars + 1) : (player ? 'Stopped.' : 'Press Play to hear the band.');
    if (piano) piano.setHarmony(C.scalePitchClasses(key, mode), C.chordPitchClasses(key, mode, nowDeg));
  }

  // ---------- 2. the scale in every key ----------
  const MODES = Object.keys(C.SCALES), MODE_LABEL = { minor: 'Minor', dorian: 'Dorian (a brighter minor)', major: 'Major' };
  NAMES.forEach((name, k) => { const b = el('button', 'btn', name); b.dataset.key = k; b.onclick = () => { ui.follow = false; ui.pickKey = k; drawScale(); }; $('keys12').appendChild(b); });
  MODES.forEach((m) => { const b = el('button', 'btn', MODE_LABEL[m] || m); b.dataset.mode = m; b.onclick = () => { ui.follow = false; ui.pickMode = m; drawScale(); }; $('modes').appendChild(b); });
  function drawScale() {
    if (ui.follow) { ui.pickKey = curKey(); ui.pickMode = curMode(); }
    const key = ui.pickKey, mode = ui.pickMode, sc = C.SCALES[mode];
    const scale = C.scalePitchClasses(key, mode), safe = C.pentaOf(mode).map((i) => scale[i]);
    for (const b of $('keys12').children) b.classList.toggle('on', +b.dataset.key === key);
    for (const b of $('modes').children) b.classList.toggle('on', b.dataset.mode === mode);
    const same = key === curKey() && mode === curMode();
    $('scaleTitle').textContent = NAMES[key] + ' ' + mode + (same ? ' · the key of this song' : '');
    const deg = $('degrees'); deg.innerHTML = '';
    scale.forEach((pc, i) => { const s = el('span', safe.includes(pc) ? 'safe' : '', NAMES[pc]); s.dataset.pc = pc; s.appendChild(el('small', '', safe.includes(pc) ? 'safe' : '')); deg.appendChild(s); });
    miniKeys($('scaleKeys'), 60, 83, (m) => { const pc = m % 12; return scale.includes(pc) ? 'scale' + (safe.includes(pc) ? ' safe' : '') + (pc === key ? ' root' : '') : ''; });
    const used = same ? curSong().prog : [], ul = $('built'); ul.innerHTML = '';
    for (let d = 0; d < 7; d++) {
      const pcs = C.chordPitchClasses(key, mode, d), sour = (sc[(d + 4) % 7] - sc[d] + 12) % 12 === 6;        // a squashed fifth: the one chord the band never loops on
      const li = el('li', sour ? 'sour' : ''); li.dataset.deg = d; li.dataset.pcs = pcs.join(',');
      li.appendChild(el('b', '', C.chordName(key, mode, d) + (sour ? ' (b5)' : ''))); li.appendChild(el('span', '', pcs.map((p) => NAMES[p]).join(' · ')));
      li.appendChild(el('em', '', sour ? 'sour: the band skips it' : (used.includes(d) ? 'in this song' : '')));
      ul.appendChild(li);
    }
    $('followBtn').style.display = same ? 'none' : '';
    $('moveBand').style.display = key === curKey() ? 'none' : '';
    $('moveBand').textContent = 'Move the band to ' + NAMES[key];
    if (!same && mode !== curMode() && key === curKey()) $('scaleMsg').textContent = 'This song was written in ' + curMode() + ', so the band stays there. The picture above shows ' + mode + '.';
    else if (same) $('scaleMsg').textContent = '';
  }
  $('followBtn').onclick = () => { ui.follow = true; $('scaleMsg').textContent = ''; drawScale(); };
  $('moveBand').onclick = () => {
    const k = ui.pickKey;
    if (player) player.setKey(k); else song.key = k;
    $('scaleMsg').textContent = playing() ? 'The band moves to ' + NAMES[k] + ' on the next bar.' : 'The band will play in ' + NAMES[k] + '.' + (ui.pickMode !== curMode() ? ' (It keeps its own scale, ' + curMode() + '.)' : '');
    if (!playing()) drawAll();
  };

  // ---------- a bar drawn as 16 steps ----------
  // cells: { step: { label, kind: 'x' | 'o' | '-' | 'g' } }. Returns the grid and its 16 step elements.
  function grid16(cells) {
    const g = el('div', 'g16'), steps = [];
    for (let i = 0; i < 16; i++) {
      const c = cells[i], st = el('span', 'st' + (i % 4 === 0 ? ' beat' : '') + (c ? ' hit v' + ({ x: 'x', o: 'o', '-': 's', g: 'g' }[c.kind] || 'o') : ''));
      st.dataset.step = i; st.appendChild(el('b', '', c ? c.label : '')); st.appendChild(el('u')); st.appendChild(el('s', '', i % 4 === 0 ? String(i / 4 + 1) : ''));
      g.appendChild(st); steps.push(st);
    }
    return { g, steps };
  }

  // ---------- 3. rhythm ideas ----------
  for (const grp of GROUPS) {
    $('rhythms').appendChild(el('h3', '', grp.name));
    $('rhythms').appendChild(el('p', 'sub', grp.about));
    const box = el('div', 'rcards'); box.dataset.group = grp.id;
    for (const card of CARDS.filter((c) => c.group === grp.id)) {
      const hits = hitsOf(card.pat), cells = {}; hits.forEach((s, i) => { cells[s] = { label: card.syl[i] || '?', kind: card.pat[s] }; });
      const b = el('button', 'rcard'); b.dataset.id = card.id; b.dataset.pat = card.pat; if (card.band) b.dataset.band = card.band;
      b.appendChild(el('span', 'words', card.words)); b.appendChild(el('span', 'tip', card.tip));
      const g = grid16(cells); b.appendChild(g.g); card.steps = g.steps; card.el = b;
      if (card.band) b.appendChild(el('span', 'band', BAND_SAYS[card.band]));
      b.appendChild(el('span', 'say')); b.onclick = () => playCard(card);
      box.appendChild(b);
    }
    $('rhythms').appendChild(box);
  }
  function playCard(card) {
    audio();
    const hits = hitsOf(card.pat), notes = [];
    for (let bar = 0; bar < ui.bars; bar++) hits.forEach((s, i) => {
      const next = i + 1 < hits.length ? hits[i + 1] : 16;
      notes.push({ off: bar * 16 + s, vel: VEL[card.pat[s]], dur: Math.min(next - s, 2), mark: card.steps[s],
        pitch: (h) => fold(C.chordNote(h.mode, h.deg, CARD_TUNE[i % CARD_TUNE.length], 0) + keyOff(h.key)) });
    });
    const say = card.el.querySelector('.say');
    startTake({ kind: 'card', id: card.id, notes, total: ui.bars * 16, slow: 1, box: card.el,
      onWait: () => { say.textContent = 'Starts on the next bar…'; }, onGo: () => { say.textContent = 'Playing: ' + card.syl.join(' ') ; },
      onEnd: (why) => { say.textContent = why === 'stopped' ? 'The band stopped.' : why === 'replaced' ? '' : 'Your turn: say it, then tap it out on the keys below.'; } });
  }

  // ---------- 4. a ready-made solo ----------
  // The engine plays the solo as chord notes (Composer.chordNote, one octave up). Here the whole phrase is moved
  // down by whole octaves so it sits on the two octaves of keys on screen; the note names are unchanged.
  let soloShift = 0, soloRows = [];
  const soloRaw = (h, cd) => C.chordNote(h.mode, h.deg, cd, 1) + keyOff(h.key);
  function drawSolo() {
    const s = curSong(), key = curKey(), mode = curMode(), box = $('solo'); box.innerHTML = ''; soloRows = [];
    if (!s.solo) { box.appendChild(el('p', 'sub', 'This song has no solo.')); return; }
    let top = -Infinity;
    s.solo.forEach((bar, b) => { for (const n of bar) top = Math.max(top, soloRaw({ key, mode, deg: s.prog[Math.floor(b / 2) % 4] }, n.cd)); });
    soloShift = top > HIGH ? -12 * Math.ceil((top - HIGH) / 12) : 0;
    s.solo.forEach((bar, b) => {
      const deg = s.prog[Math.floor(b / 2) % 4], row = el('div', 'solobar' + (bar.length ? '' : ' rest')); row.dataset.bar = b;
      const lab = el('div', 'lab'); lab.appendChild(el('b', '', 'Bar ' + (b + 1))); lab.appendChild(document.createTextNode(' · over ' + C.chordName(key, mode, deg) + (bar.length ? '' : ' · the solo rests here (the band\'s piano riff answers)')));
      row.appendChild(lab);
      const cells = {}; for (const n of bar) cells[n.step] = { label: noteName(fold(soloRaw({ key, mode, deg }, n.cd) + soloShift)), kind: n.vel >= 1 ? 'x' : n.vel >= 0.7 ? 'o' : '-' };
      const g = grid16(cells); if (bar.length) row.appendChild(g.g);
      box.appendChild(row); soloRows.push({ row, steps: g.steps });
    });
  }
  function playSolo() {
    audio();
    const s = curSong(), slow = ui.slow ? 2 : 1, notes = [];
    if (!s.solo) return;
    // With the band at full speed: wait until its 8-bar chord loop comes round to bar 1, so every bar of the solo
    // is heard over its own chord, exactly as the band plays it. At half speed the solo takes 16 bars, so it cannot
    // line up with the band's chords; it starts on the next bar and keeps the notes shown on the page.
    const wait = playing() && slow === 1 ? (8 - player.clock().bar % 8) % 8 : 0;
    for (let i = 0; i < 8; i++) {
      const pb = i, bar = s.solo[pb];
      bar.forEach((n, j) => {
        const next = j + 1 < bar.length ? bar[j + 1].step : 16, cell = soloRows[pb] && soloRows[pb].steps[n.step];
        notes.push({ off: (i * 16 + n.step) * slow, vel: Math.min(0.95, n.vel * 0.85), dur: Math.min(next - n.step, 2) * slow, mark: cell, row: soloRows[pb] && soloRows[pb].row,
          bar: pb, step: n.step, cd: n.cd, freeDeg: s.prog[Math.floor(pb / 2) % 4], own: slow === 2,
          pitch: (h) => fold(soloRaw(h, n.cd) + soloShift) });
      });
    }
    startTake({ kind: 'solo', id: 'solo', notes, total: 8 * 16 * slow, slow, box: null, waitBars: wait,
      onWait: (left) => { $('soloMsg').textContent = left > 1 ? 'Starts in ' + left + ' bars, when the band comes round to bar 1 of its loop…' : 'Starts on the next bar…'; },
      onGo: () => { $('soloMsg').textContent = 'Playing the solo' + (slow === 2 ? ' at half speed' + (playing() ? ' (the band\'s chords move on faster than the solo, so some notes lean against them)' : '') : '') + '. Watch the keys.'; },
      onEnd: (why) => { $('soloMsg').textContent = why === 'stopped' ? 'The band stopped.' : why === 'replaced' ? '' : 'Done. Try the first bar on the keys below.'; for (const r of soloRows) r.row.classList.remove('playing'); } });
  }
  $('soloBtn').onclick = playSolo;
  $('slowBtn').onclick = () => { ui.slow = !ui.slow; $('slowBtn').classList.toggle('on', ui.slow); $('slowBtn').setAttribute('aria-pressed', ui.slow); $('slowBtn').textContent = 'Half speed: ' + (ui.slow ? 'on' : 'off'); };

  // ---------- the coach's hands: playing a list of notes in time ----------
  // A "take" is one card or one solo being played. Two clocks:
  //   band:  the mixer's own clock. The take starts on the next bar line; each note is booked when the mixer is
  //          about to book that same sixteenth, at the same time and with the same swing, so they land together.
  //   free:  the band is stopped. The take starts at once at the song's tempo.
  // Notes are sent with band.pianoOn(midi, vel, time): your piano's own sound, nothing new.
  const hits = [], barLog = [];                       // what was sent, and the bar lines heard: for the check script
  let take = null;
  function startTake(t) {
    if (take) endTake('replaced');
    t.i = 0; t.missed = 0; t.started = false;
    if (playing()) {
      const c = player.clock(); t.clock = 'band'; t.start = c.step + ((16 - c.step % 16) % 16) + (t.waitBars || 0) * 16;
    } else {
      const s = curSong(); t.clock = 'free'; t.s16 = 60 / s.bpm / 4; t.t0 = ctx.currentTime + 0.12; t.swing = s.swing || 0;
      t.key = curKey(); t.mode = s.mode; t.deg = s.prog[0];
    }
    take = t; if (t.box) t.box.classList.add('waiting'); t.left = (t.waitBars || 0) + 1; if (t.onWait) t.onWait(t.left);
    pump();
  }
  function endTake(why) {
    const t = take; if (!t) return; take = null;
    if (t.box) t.box.classList.remove('waiting', 'playing');
    if (t.onEnd) t.onEnd(why || 'done');
  }
  // The chord a band-clock note will sound over. On a bar line the mixer has not said yet, so use what it
  // announced for "next" on the bar before; inside a bar, read the chord it is playing.
  function liveHarm(abs) {
    const st = player.state, mode = st.harm ? st.harm.mode : st.A.mode;
    if (abs % 16 !== 0) return { key: st.key, mode, deg: st.chordDeg };
    const key = st.pendingKey !== null ? st.pendingKey : st.key;
    if (lastBar) return { key, mode: lastBar.mode, deg: lastBar.nextChordIn === 1 ? lastBar.nextChordDeg : lastBar.chordDeg };
    return { key, mode, deg: st.A.prog[Math.floor(st.barA / 2) % 4] };
  }
  function fire(t, n, when, s16, harm, abs) {
    const midi = n.pitch(harm);
    band.pianoOn(midi, n.vel, when); band.pianoOff(midi, when + n.dur * s16 * 0.9);
    hits.push({ take: t.id, kind: t.kind, clock: t.clock, off: n.off, abs, t: when, midi, vel: n.vel, key: harm.key, mode: harm.mode, deg: harm.deg, bar: n.bar, step: n.step, cd: n.cd });
    if (hits.length > 2000) hits.shift();
    const ms = Math.max(0, (when - ctx.currentTime) * 1000), len = Math.max(140, n.dur * s16 * 900);
    setTimeout(() => {
      if (!t.started) { t.started = true; if (t.box) { t.box.classList.remove('waiting'); t.box.classList.add('playing'); } if (t.onGo) t.onGo(); }
      piano.flash(midi, len);
      if (n.mark) { const b = n.mark.firstChild; if (t.kind === 'solo' && b.textContent !== noteName(midi)) b.textContent = noteName(midi); n.mark.classList.add('sounding'); setTimeout(() => n.mark.classList.remove('sounding'), len); }
      if (n.row) { for (const r of soloRows) r.row.classList.toggle('playing', r.row === n.row); }
    }, ms);
  }
  function pump() {
    const t = take; if (!t) return;
    if (t.clock === 'band') {
      if (!playing()) { endTake('stopped'); return; }
      const c = player.clock(), s16 = 60 / c.bpm / 4, sw = player.state.A.swing || 0;
      if (!t.started && c.step < t.start) { const left = Math.ceil((t.start - c.step) / 16); if (left !== t.left) { t.left = left; if (t.onWait) t.onWait(left); } }
      while (t.i < t.notes.length) {
        const n = t.notes[t.i], abs = t.start + n.off;
        if (abs > c.step) break;
        if (abs === c.step) { const h = liveHarm(abs); if (n.own) h.deg = n.freeDeg; fire(t, n, c.t + (abs % 2 ? sw * s16 : 0), s16, h, abs); } else t.missed++;
        t.i++;
      }
      if (c.step >= t.start + t.total) endTake('done');
    } else {
      const now = ctx.currentTime;
      if (playing()) { endTake('replaced'); return; }      // the band started under a free take: stop it rather than play out of time
      while (t.i < t.notes.length) {
        const n = t.notes[t.i], when = t.t0 + n.off * t.s16 + (n.off % 2 ? t.swing * t.s16 : 0);
        if (when > now + 0.15) break;
        fire(t, n, when, t.s16, { key: t.key, mode: t.mode, deg: n.freeDeg !== undefined ? n.freeDeg : t.deg }, n.off);
        t.i++;
      }
      if (now >= t.t0 + t.total * t.s16) endTake('done');
    }
  }
  setInterval(pump, 20);

  // ---------- play, new song, style ----------
  function paintPlay() { $('play').classList.toggle('on', playing()); $('play').textContent = playing() ? 'Stop' : 'Play'; }
  $('play').onclick = async () => {
    audio(); try { await ctx.resume(); } catch (e) { /* stays suspended: the button still shows the truth below */ }
    if (player.state.playing) { player.stop(); lastBar = null; } else player.start();
    paintPlay(); markChords();
  };
  function changeSong(next) {
    if (playing()) { player.queue(next); player.cut(); $('where').textContent = 'New song on the next bar…'; return; }     // the 'song' message redraws
    song = next; if (player) player.load(next);
    lastBar = null; drawAll();
  }
  $('newSong').onclick = () => changeSong(C.makeSong(ui.style, newSeed()));
  for (const id of C.STYLE_IDS) {
    const b = el('button', 'btn', C.STYLES[id].name); b.dataset.id = id;
    b.onclick = () => { ui.style = id; paintStyles(); changeSong(C.makeSong(id, newSeed())); };
    $('styles').appendChild(b);
  }
  function paintStyles() { for (const b of $('styles').children) b.classList.toggle('on', b.dataset.id === ui.style); }
  function drawAll() { drawChords(); drawScale(); drawSolo(); }

  // ---------- the keys you play ----------
  piano = Piano.createPiano($('keys'), { getBand: audio, low: LOW, high: HIGH });

  // ---------- the screen's loop: read the mixer's messages ----------
  function frame() {
    requestAnimationFrame(frame);
    if (!player) return;
    let redraw = false, mark = false;
    for (const e of player.drainUI(ctx.currentTime)) {
      if (e.type === 'song') { song = player.state.A; ui.style = song.styleId; paintStyles(); redraw = true; }
      else if (e.type === 'bar') {
        lastBar = e; mark = true;
        barLog.push({ t: e.t, bar: e.bar, key: e.key, mode: e.mode, chordDeg: e.chordDeg, chord: e.chord, nextChordDeg: e.nextChordDeg, bpm: e.bpm, section: e.section }); if (barLog.length > 200) barLog.shift();
      }
    }
    const s = curSong();
    if (redraw || ui.drawn !== s.styleId + '-' + s.seed + ':' + curKey() + ':' + curMode()) drawAll(); else if (mark) markChords();
  }

  paintStyles(); drawAll(); requestAnimationFrame(frame);

  // For the check script and the browser console. Nothing here is needed by the page itself.
  window.__coach = { get player() { return player; }, get band() { return band; }, get ctx() { return ctx; }, get take() { return take; }, get song() { return curSong(); },
    hits, barLog, CARDS, BAND_CELLS, ui, audio, soloShift: () => soloShift, LOW, HIGH };
})();
