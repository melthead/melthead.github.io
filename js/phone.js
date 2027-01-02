// phone.js — connects the phone app (phone.html) to the real music engine.
//
// The one rule of this page (the same as the DJ deck's): it keeps NO copy of the music. Which song, bar, section,
// chord, key and tempo are playing all come from the engine: its messages ({type:'bar'}, 'song', 'hit') and
// player.state. Every button sends its action to the engine, and the screen then shows what the engine says.
// The only things the page itself remembers are labels and promises: why a song was picked, which song YOU
// queued (so nothing automatic may replace it), and the four ideas on the Songs tab.
//
// All sound goes through PhoneAudio (js/phone-audio.js): starting, volume, instrument volumes, On / Off switches
// and the engine's messages. This file never touches the band's volumes or switches directly.
// The DJ's choosing (folder, Love it / Not this, energy, ideas) is in js/dj-brain.js.
//
// Every control in the HTML carries data-control="<name>". The CONTROLS table at the bottom lists every name with
// how to press it and how to read the ENGINE back to prove it worked. PhoneCheck.run() runs the table.
//
// Sections of this file, in order:
//   1. small helpers
//   2. what is playing (read from the engine) and starting the sound
//   3. choosing songs: up next, Calmer / More energy, Not this, Skip, Love it, styles
//   4. getting to the next song: Next now and the four exits
//   5. painting: Play, mini player, Songs, Piano, Mix
//   6. the countdown, the song map and the visualiser (the things that move)
//   7. tabs, guide, "Tap to resume"
//   8. messages from the engine
//   9. CONTROLS table and the wiring check
(function () {
  'use strict';

  // =====================================================================================================
  // 1. HELPERS
  // =====================================================================================================
  const C = window.Composer, PA = window.PhoneAudio, LAYERS = Band.LAYERS, LABEL = Band.LAYER_LABELS;
  const brain = DJBrain.create();
  const code = brain.code;
  const $ = (id) => document.getElementById(id);
  const qa = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const bars = (n) => n + (n === 1 ? ' bar' : ' bars');
  const clock = (sec) => { const s = Math.max(0, Math.ceil(sec)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };   // only touch the screen when something changed
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const ICON = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z"/></svg>',
    unlove: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };
  const SECTION_SHORT = { Breakdown: 'Break' };
  const TEMPO_MIN = 90, TEMPO_MAX = 132;

  // A short line at the top of the screen that says what a tap just did. It goes away by itself.
  let toastTimer = 0;
  function say(text) {
    $('toastTxt').textContent = text; $('toast').classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3600);
  }

  // =====================================================================================================
  // 2. WHAT IS PLAYING, AND STARTING THE SOUND
  // =====================================================================================================
  // A phone only lets sound begin from a tap, so before the first tap there is no engine. Until then the page
  // holds the first two songs (and the Auto DJ switch) here, and hands them over in setup().
  const sent = SongLink.asked();                           // opened from a shared link: that song first, with the sender's changes
  // The sender's copy carries a mark, because the same song can come round again later, and then it is yours.
  const pre = { A: sent ? Object.assign(sent.tweak ? SongTweaks.copyOf(sent.song, sent.tweak) : sent.song, { sent: true }) : brain.opener(), B: null, autoMix: true };
  const whyOf = {};                                        // why each queued song was picked (by song code): a label, not music
  let userQueued = null;                                   // the song YOU chose as next: a promise that nothing automatic replaces it
  let lastBar = null, barCount = 0;                        // the engine's last bar message
  let ideas = [];                                          // the four ideas on the Songs tab
  let leading = false;                                     // the piano's "You lead" is on (shown in the mini player)
  { const n = brain.next(pre.A); pre.B = n.song; whyOf[code(n.song)] = n.why; }

  const eng = () => PA.get();
  const state = () => { const e = PA.get(); return e ? e.player.state : null; };
  const songA = () => { const s = state(); return s ? s.A : pre.A; };
  const songB = () => { const s = state(); return s ? s.B : pre.B; };     // up next (or mixing in right now)
  const songAfter = () => { const s = state(); return s ? s.after : null; };
  const playing = () => PA.isPlaying();
  const autoMixOn = () => { const s = state(); return s ? s.autoMix : pre.autoMix; };
  // The key and tempo that are sounding. Stopped, a key change waits for the first bar, so the waiting one is shown.
  const keyNow = () => { const s = state(); return !s ? pre.A.key : (!s.playing && s.pendingKey !== null ? s.pendingKey : s.key); };
  const modeNow = () => (lastBar && playing() ? lastBar.mode : songA().mode);
  const bpmNow = () => { const s = state(); return s ? s.bpm : pre.A.bpm; };
  // ONE place names a key for the whole page (Play card, Piano header, Mix key chips), so no two screens can
  // disagree. The spelling and the mode word come from the chord maths (js/chords.js), the same file the chord
  // pads use: "G# minor", "Ab dorian". Without that file, the engine's own note names are used.
  const keyNote = (k, mode) => { try { if (window.Chords) return window.Chords.noteName(k, k, mode); } catch (e) { /* fall through */ } return C.NOTE_NAMES[k]; };
  const keyName = (k, mode) => { mode = mode || modeNow(); try { if (window.Chords) return window.Chords.keyName(k, mode); } catch (e) { /* fall through */ } return C.NOTE_NAMES[k] + ' ' + mode; };
  const recent = (n) => brain.history().slice(0, n);

  function setup(band, player) {
    player.state.makeNext = makeNext;                      // auto-mix asks the page for the next song: the DJ's "same vibe" idea
    // brain.mine: your version from the Song Room, if you made one
    MySounds.wear(band, PA.setSound, PA.setSongSound);     // your piano, sax, bass and kick, as you shaped them in the Mixer
    player.load(pre.A.sent ? pre.A : brain.mine(pre.A)); player.queue(brain.mine(pre.B)); player.setAutoMix(pre.autoMix);
  }
  // Every handler that needs the engine calls this first. It is only ever reached from a tap, which is what a phone asks for.
  function ensure() { if (!PA.started()) PA.start({ setup }); return PA.get(); }

  // Auto-mix asks here for the song after the one arriving. A song you queued always wins; otherwise the DJ's
  // "same vibe" idea, leaving out the last few songs so one loved song does not come round every other time.
  function makeNext() { return brain.mine(chooseNext()); }
  function chooseNext() {
    const s = state(), a = s.A;
    try {
      if (userQueued && code(userQueued) !== code(a)) return userQueued;
      const n = brain.next(a, recent(6)); whyOf[code(n.song)] = n.why; return n.song;
    } catch (e) { const n = brain.ofStyle(a.styleId); whyOf[code(n)] = 'A new song in the same style.'; return n; }
  }
  // The promise: a song you queued plays next. It is let go once it is the song playing.
  function keepUserQueued() {
    const s = state(); if (!userQueued || !s) return;
    const c = code(userQueued);
    if (s.A && code(s.A) === c) { userQueued = null; return; }
    if ((s.B && code(s.B) === c) || (s.after && code(s.after) === c)) return;
    eng().player.queue(brain.mine(userQueued));                        // something automatic replaced it: queue it again
  }

  function playPause() { ensure(); PA.toggle(); paint(); }
  function startMusic() { ensure(); PA.play(); closeGuide(); paint(); }

  // =====================================================================================================
  // 3. CHOOSING SONGS
  // =====================================================================================================
  // Make a song "up next" because you asked. Returns 'next', or 'after' when a mix is already running (the song
  // mixing in cannot be swapped, so yours plays right after it).
  function queueNext(song, why) {
    whyOf[code(song)] = why; userQueued = song;
    let r = 'next';
    if (!PA.started()) pre.B = song; else r = eng().player.queue(brain.mine(song));
    paint(); return r;
  }
  // Replace "up next" with the DJ's own pick (after Skip or Not this). Not a promise: auto-mix may change it later.
  function autoNext(leaveOut) {
    const n = brain.next(songA(), recent(6).concat(leaveOut || []));
    whyOf[code(n.song)] = n.why;
    if (!PA.started()) pre.B = n.song; else eng().player.queue(brain.mine(n.song));
    return n.song;
  }
  function refreshIdeas() {
    const ex = recent(3); if (songB()) ex.push(songB()); if (songAfter()) ex.push(songAfter());
    ideas = brain.picks(songA(), ex);
  }
  const tail = (r, song) => (r === 'after' ? ' plays right after the mix that is running.' : playing() ? ' is up next.' : ' is up next. Press play.');

  // Style chips: a fresh song of that style becomes up next. It does not jump in; Auto DJ or Next now brings it.
  function pickStyle(id) {
    const song = brain.ofStyle(id), r = queueNext(song, 'You picked ' + song.style + '.');
    say(song.style + ': "' + song.name + '"' + tail(r));
  }
  function surprise() {
    const song = brain.surprise(songA()), r = queueNext(song, 'A surprise.');
    say('Surprise: "' + song.name + '" (' + song.style + ')' + tail(r));
  }
  function playNext(song, why, label) {
    if (code(song) === code(songA())) { say('"' + song.name + '" is the song playing now.'); return; }
    const r = queueNext(song, why);
    say('"' + song.name + '"' + tail(r));
  }

  // Calmer / More energy: one rung down or up the style ladder, mixed in at the next phrase (a 4-bar quick mix).
  // If a mix is already waiting or running, the new song takes its place in the queue and that mix goes ahead.
  function stepEnergy(dir) {
    const r = brain.step(songA(), dir), song = r.song, word = dir > 0 ? 'More energy' : 'Calmer';
    const q = queueNext(song, r.why), s = state();
    if (!s || !s.playing) { say(word + ': "' + song.name + '" (' + song.style + ') is up next. Press play.'); return; }
    if (q === 'after') { say(word + ': "' + song.name + '" plays right after the mix that is running.'); return; }
    if (s.armed || s.wash || s.cut) { say(word + ': "' + song.name + '" (' + song.style + ') takes the mix that is about to start.'); return; }
    eng().player.nextSong(4);
    const wait = s.armed ? s.armed.at - s.barA + 1 : 1;
    say(word + ': "' + song.name + '" (' + song.style + ') mixes in ' + (wait <= 1 ? 'on the next bar.' : 'in ' + bars(wait) + '.'));
    paint();
  }

  // NOT THIS is about the song that is PLAYING (it sits beside Love it, which is too): the DJ never suggests it
  // again, and it mixes out at the next phrase. SKIP, on the up-next card, is the same verdict on the NEXT song:
  // never again, and the DJ puts another one there. Both can be undone on the Songs tab ("Bring back").
  function notThis() {
    const a = songA(), s = state();
    brain.notThis(a); if (userQueued && code(userQueued) === code(a)) userQueued = null;
    if (!s) {                                              // before the first tap: just move on to the next song
      pre.A = pre.B; const n = brain.next(pre.A); pre.B = n.song; whyOf[code(n.song)] = n.why;
      say('Not this: "' + a.name + '" will not come back.'); refreshIdeas(); paint(); return;
    }
    if (!s.playing) { swapToNext(); say('Not this: "' + a.name + '" will not come back.'); refreshIdeas(); paint(); return; }
    const into = s.B ? '"' + s.B.name + '"' : 'the next song';
    if (!s.blending && !s.wash && !s.cut) eng().player.nextSong(4);
    say('Not this: "' + a.name + '" will not come back. Mixing into ' + into + '.');
    refreshIdeas(); paint();
  }
  function skipNext() {
    const b = songB(), s = state(); if (!b) return;
    if (s && s.blending) { say('"' + b.name + '" is already mixing in. Press Not this once it is playing.'); return; }
    brain.notThis(b); if (userQueued && code(userQueued) === code(b)) userQueued = null;
    const n = autoNext([b]);
    say('Skipped "' + b.name + '". The DJ will not suggest it again. Next: "' + n.name + '".');
    refreshIdeas(); paint();
  }
  function toggleLove() {
    const a = songA(), on = brain.love(a);
    say(on ? 'Loved "' + a.name + '". The DJ will play more like it.' : 'Love removed from "' + a.name + '".');
    refreshIdeas(); paint();
  }

  // =====================================================================================================
  // 4. GETTING TO THE NEXT SONG
  // =====================================================================================================
  // Stopped: there is nothing to blend, so the next song is simply loaded as the current one.
  function swapToNext() {
    const s = state(), p = eng().player; if (!s.B) return false;
    const n = s.B; p.load(n); p.queue(makeNext()); return true;
  }
  // Next now: a 4-bar quick mix that starts on the next 4-bar line. Pressing again while it waits or runs hurries
  // it (the engine steps up: quick mix, then cut), exactly as the main page does.
  function nextNow() {
    const first = !PA.started(); ensure();
    const s = state(), p = eng().player;
    if (first) { PA.play(); paint(); return; }             // nothing has played yet: Next now simply starts the music
    if (!s.playing) { swapToNext(); PA.play(); say('Playing "' + s.A.name + '".'); paint(); return; }
    const into = s.B ? '"' + s.B.name + '"' : 'the next song', did = p.nextSong(4);
    if (did === 'wait') { const wait = s.armed.at - s.barA + 1; say('Mixing into ' + into + (wait <= 1 ? ' on the next bar.' : ' in ' + bars(wait) + '. Tap again to hurry.')); }
    else if (did === 'quick') say('Hurrying: ' + into + ' within 4 bars. Tap again to cut.');
    else if (did === 'cut') say('Cutting to ' + into + ' on the next bar.');
    else if (did === 'wash') say('A wash is already on its way out.');
    else say('Nothing is up next.');
    paint();
  }
  // The four exits on the Mix tab. Each says in plain words what will happen.
  function doExit(kind) {
    ensure();
    const s = state(), p = eng().player;
    if (!s.playing) { if (swapToNext()) say('"' + s.A.name + '" is loaded. Press play.'); else say('Nothing is up next.'); paint(); return; }
    const into = s.B ? '"' + s.B.name + '"' : 'the next song';
    let text;
    if (kind === 'cut') text = p.cut() ? 'Cutting to ' + into + ' on the next bar.' : 'Nothing is up next to cut to.';
    else if (kind === 'wash') text = p.wash() ? 'Washing out: ' + into + ' lands in 2 bars.' : 'Nothing is up next to wash into.';
    else {
      const did = p.nextSong(kind === 'quick' ? 4 : 16);
      if (did === 'wait') { const wait = s.armed.at - s.barA + 1; text = (kind === 'quick' ? 'Quick mix' : 'Smooth blend') + ' into ' + into + ' starts ' + (wait <= 1 ? 'on the next bar.' : 'in ' + bars(wait) + '.'); }
      else if (did === 'quick') text = 'Stepped up to a quick mix: done within 4 bars. Tap again to cut.';
      else if (did === 'cut') text = 'Stepped up to a cut: ' + into + ' on the next bar.';
      else if (did === 'wash') text = 'A wash is already on its way out.';
      else text = 'Nothing is up next.';
    }
    say(text); paint();
  }

  // Key, tempo, Auto DJ. Before the first tap they change the first song; after it, they go to the engine.
  function setKey(k) { if (PA.started()) eng().player.setKey(k); else pre.A.key = k; paint(); }
  function setTempo(v) { v = clamp(Math.round(v), TEMPO_MIN, TEMPO_MAX); if (PA.started()) eng().player.setTempo(v); else pre.A.bpm = v; paint(); }
  function toggleAuto() {
    const on = !autoMixOn();
    if (PA.started()) eng().player.setAutoMix(on); else pre.autoMix = on;
    say(on ? 'Auto DJ on: it mixes into the next song by itself.' : 'Auto DJ off: this song keeps going until you press Next now.');
    paint();
  }
  const FORCE_NEXT = { auto: 'on', on: 'off', off: 'auto' }, FORCE_WORD = { auto: 'Auto', on: 'On', off: 'Off' };
  const forceOf = (l) => PA.force(l) || 'auto';

  // =====================================================================================================
  // 5. PAINTING
  // =====================================================================================================
  // ---- built once ----
  const mapSegs = [];                                      // the six blocks of the song map
  let mapFor = '';
  function buildMap(song) {
    const c = code(song) + ':' + song.sections.map((x) => x.bars).join();
    if (c === mapFor) return; mapFor = c;
    const box = $('map'); box.innerHTML = ''; mapSegs.length = 0;
    for (const sec of song.sections) {                     // widths follow the song's real sections (8, 8, 16, 8, 16, 8 bars)
      const seg = el('div', 'seg'); seg.style.flex = sec.bars + ' 1 0';
      const bar = el('div', 'bar'), fill = el('i'); bar.appendChild(fill); seg.appendChild(bar);
      seg.appendChild(el('span', '', SECTION_SHORT[sec.name] || sec.name));
      box.appendChild(seg); mapSegs.push({ seg, fill, sec, w: -1 });
    }
  }
  for (const id of C.STYLE_IDS) {
    const b = el('button', 'pill', C.STYLES[id].name); b.dataset.control = 'style'; b.dataset.id = id;
    b.addEventListener('click', () => pickStyle(id)); $('styles').appendChild(b);
  }
  C.NOTE_NAMES.forEach((name, k) => {
    const b = el('button', '', name); b.dataset.control = 'key'; b.dataset.key = k;     // its name is written in paintMix: the spelling follows the song's mode
    b.addEventListener('click', () => setKey(k)); $('keys').appendChild(b);
  });
  // Instrument rows. Only the engine's real twelve layers, in three groups.
  const GROUPS = [['Drums', ['kick', 'clap', 'hats', 'shaker', 'drums']], ['Low end', ['bass']], ['Music', ['keys', 'strings', 'pluck', 'guitar', 'sax', 'bells']]];
  const rows = {};                                         // per layer: { row, dot, slider, force }
  let dragging = null;                                     // the slider under your finger: the screen must not move it back
  for (const [title, list] of GROUPS) {
    const g = el('div', 'group'); const h = el('div', 'label', title); h.style.margin = '6px 0 2px'; g.appendChild(h);
    for (const l of list) {
      if (LAYERS.indexOf(l) < 0) continue;
      const row = el('div', 'lrow'), dot = el('i', 'dot'), nm = el('div', 'nm cut', LABEL[l]);
      const slider = el('input'); slider.type = 'range'; slider.min = 0; slider.max = 150; slider.step = 1; slider.value = Math.round(PA.fader(l) * 100);
      slider.dataset.control = 'layer-volume'; slider.dataset.layer = l; slider.setAttribute('aria-label', LABEL[l] + ' volume');
      slider.addEventListener('input', () => PA.setFader(l, slider.value / 100));
      slider.addEventListener('pointerdown', () => { dragging = slider; });
      const force = el('button', 'force', 'Auto'); force.dataset.control = 'layer-force'; force.dataset.layer = l;
      force.addEventListener('click', () => { const to = FORCE_NEXT[forceOf(l)]; PA.setForce(l, to === 'auto' ? null : to); paintMix(); });
      const why = el('div', 'why'); why.hidden = true;      // one line under the row, only while something else silences this instrument
      row.append(dot, nm, slider, force, why); g.appendChild(row); rows[l] = { row, dot, slider, force, why };
    }
    $('layers').appendChild(g);
  }
  addEventListener('pointerup', () => { dragging = null; }); addEventListener('pointercancel', () => { dragging = null; });
  // The mini player: the same three things on Songs, Piano and Mix, so play / pause is never more than one tap away.
  const minis = qa('.mini-slot').map((slot) => {
    const box = el('div', 'mini'), play = el('button', 'mplay'), mid = el('div', 'grow'), name = el('div', 'mname cut'), sub = el('div', 'msub cut'), next = el('button', 'btn primary', 'Next now');
    play.dataset.control = 'mini-play'; next.dataset.control = 'mini-next'; play.setAttribute('aria-label', 'Play');
    play.addEventListener('click', playPause); next.addEventListener('click', nextNow);
    mid.append(name, sub); box.append(play, mid, next); slot.appendChild(box);
    return { play, name, sub, icon: '' };
  });

  // ---- painted whenever something changes (a tap, a bar, a new song) ----
  function paint() {
    const a = songA(), b = songB(), on = playing(), started = PA.started(), s = state();
    buildMap(a);
    // Play
    setText($('nowLabel'), on ? 'Now playing' : started ? 'Paused' : a.sent ? 'A song for you' : 'First up');
    setText($('nowName'), a.name); PA.nowPlaying(a.name, a.style + (autoMixOn() ? ' · Auto DJ' : ''));
    setText($('nowSub'), a.style + ' · ' + Math.round(bpmNow()) + ' BPM · ' + keyName(keyNow()) + (a.asMade ? (a.sent ? ' · their version' : a.tasted ? ' · in your taste' : ' · my version') : ''));
    setIcon($('playBtn'), on);
    $('autoBtn').classList.toggle('on', autoMixOn()); $('autoBtn').setAttribute('aria-pressed', String(autoMixOn()));
    setText($('autoTxt'), 'Auto DJ: ' + (autoMixOn() ? 'On' : 'Off'));
    const mine = !!(b && userQueued && code(userQueued) === code(b));
    setText($('nextLabel'), 'Up next · ' + (mine ? 'You picked' : 'Auto'));
    setText($('nextName'), b ? b.name : 'Nothing yet');
    setText($('nextWhy'), b ? brain.reason(a, b) : '');
    const loved = brain.isLoved(a);
    $('loveBtn').classList.toggle('loved', loved); $('loveBtn').setAttribute('aria-pressed', String(loved)); setText($('loveTxt'), loved ? 'Loved' : 'Love it');
    $('skipBtn').classList.toggle('dim', !!(s && s.blending));   // a song that is already mixing in cannot be skipped (a tap says so)
    $('nextBtn').classList.toggle('busy', !!(s && (s.armed || s.blending || s.cut || s.wash)));
    for (const chip of $('styles').children) { chip.classList.toggle('now-style', chip.dataset.id === a.styleId); chip.classList.toggle('next-style', !!b && chip.dataset.id === b.styleId && chip.dataset.id !== a.styleId); }
    // mini players
    for (const m of minis) { setText(m.name, a.name); setIcon(m.play, on); }
    paintSongs(); paintPiano(); paintMix(); paintMoving(true); paintResume();
  }
  function setIcon(btn, on) {
    const want = on ? 'pause' : 'play';
    if (btn.dataset.icon !== want) { btn.dataset.icon = want; btn.innerHTML = ICON[want]; btn.setAttribute('aria-label', on ? 'Pause' : 'Play'); }
  }

  // ---- Songs ----
  // The lists are rebuilt only when their contents change, so a row never moves under your finger for no reason.
  let songsSig = '';
  function songRow(o) {
    const row = el('div', 'srow' + (o.dim ? ' dim' : '')), main = el('button', 'smain'), text = el('div', 'grow');
    main.dataset.control = o.control; main.dataset.code = code(o.song);
    if (o.kind) text.appendChild(el('div', 'kind', o.kind));
    text.appendChild(el('div', 't cut', o.song.name));
    text.appendChild(el('div', 's', o.sub));
    main.appendChild(text); if (o.tag) main.appendChild(el('span', 'tag', o.tag));
    main.addEventListener('click', o.tap); row.appendChild(main);
    if (o.side) { const sb = el('button', 'side'); sb.innerHTML = o.side.icon; sb.dataset.control = o.side.control; sb.dataset.code = code(o.song); sb.setAttribute('aria-label', o.side.label); sb.addEventListener('click', o.side.tap); row.appendChild(sb); }
    return row;
  }
  const facts = (s) => s.style + ' · ' + Math.round(s.bpm) + ' BPM · energy ' + brain.energy(s);
  function paintSongs() {
    const a = songA(), b = songB(), after = songAfter();
    setText($('songsNow'), a.name); setText($('songsNowSub'), facts(a) + (brain.isLoved(a) ? ' · loved' : ''));
    const mine = !!(b && userQueued && code(userQueued) === code(b));
    setText($('songsNextLabel'), 'Up next · ' + (mine ? 'You picked' : 'Auto'));
    setText($('songsNext'), b ? b.name : 'Nothing yet');
    setText($('songsNextWhy'), b ? brain.reason(a, b) + (after ? ' · then "' + after.name + '"' : '') : '');
    if (!ideas.length) refreshIdeas();
    const played = brain.history().filter((s) => code(s) !== code(a)).slice(0, 6), loved = brain.loved(), banned = brain.banned();
    const sig = [code(a), b && code(b), after && code(after), played.map(code).join(), ideas.map((i) => code(i.song)).join(), loved.map((l) => l.code).join(), banned.length].join('|');
    if (sig === songsSig) return; songsSig = sig;
    const pl = $('playedList'), ea = brain.energy(a); pl.innerHTML = '';
    $('playedLabel').hidden = pl.hidden = !played.length;  // nothing has played yet: no empty heading at the top of the list
    for (const s of played) pl.appendChild(songRow({ song: s, dim: true, control: 'song-played', sub: facts(s), tag: b && code(b) === code(s) ? 'NEXT' : '', tap: () => playNext(s, 'You asked for it again.') }));
    const pk = $('pickList'); pk.innerHTML = '';
    for (const i of ideas) pk.appendChild(songRow({ song: i.song, control: 'song-pick', kind: i.kind !== 'loved' ? i.label : brain.isLoved(i.song) ? 'One you loved' : 'Because you loved "' + i.liked + '"', sub: (i.note ? i.note + ' ' : '') + i.song.style + ' · ' + Math.round(i.song.bpm) + ' BPM · energy ' + (i.energy === ea ? i.energy : ea + ' → ' + i.energy), tag: b && code(b) === code(i.song) ? 'NEXT' : '', tap: () => playNext(i.song, i.label + '. ' + i.why) }));
    const lv = $('lovedList'); lv.innerHTML = '';
    if (!loved.length) lv.appendChild(el('div', 'empty', 'Press Love it on the Play tab and the song is kept here.'));
    for (const l of loved) lv.appendChild(songRow({ song: l.song, control: 'song-loved', sub: facts(l.song), tag: b && code(b) === l.code ? 'NEXT' : code(a) === l.code ? 'NOW' : '', tap: () => playNext(l.song, 'One you loved.'),
      side: { icon: ICON.unlove, control: 'unlove', label: 'Remove "' + l.song.name + '" from Loved', tap: () => { brain.love(l.song, false); say('Removed "' + l.song.name + '" from Loved.'); refreshIdeas(); paint(); } } }));
    $('hiddenBox').hidden = !banned.length;
    setText($('hiddenTxt'), banned.length + (banned.length === 1 ? ' song is' : ' songs are') + ' hidden by Not this and Skip.');
  }

  // ---- Piano ----
  let pads = null, keys = null;                            // the piano, and playing along on it (js/play-keys.js)
  function paintPiano() {
    const k = keyNow(), a = songA();
    setText($('pianoKey'), keyName(k)); setText($('pianoMode'), { dorian: 'Dorian: a minor key with one brighter note', major: 'Major: the bright, happy scale' }[modeNow()] || 'Natural minor');
    let chord = '';
    try { chord = lastBar && playing() ? lastBar.chord : C.chordName(k, a.mode, a.prog[0]); } catch (e) { chord = ''; }
    const m = /^([A-G][#b]?)(.*)$/.exec(chord || '');     // the engine and the chord pads can spell a root differently (C# or Db)
    const pc = m && ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1][0]] + (m[1][1] === '#' ? 1 : m[1][1] === 'b' ? 11 : 0)) % 12;
    setText($('pianoChord'), m ? spell(pc, k, modeNow()) + m[2] : chord);
  }
  // A note's name the way the chord pads spell it in this key (js/chords.js), so the two never disagree on this tab.
  // Without that file, the engine's own names are used.
  function spell(pc, key, mode) {
    try {
      const Ch = window.Chords, hit = Ch && pc >= 0 ? Ch.inKey(key, mode).find((x) => x.chord.root === pc) : null;
      if (hit) return hit.name.replace(/(dim|m)$/, '');
    } catch (e) { /* fall through */ }
    return C.NOTE_NAMES[pc] || '';
  }
  // The piano itself is another builder's part (js/pads.js). If it is there, it is mounted once and told where the
  // harmony is; if not, the tab says so and everything else still works.
  function mountPads() {
    const box = $('padsMount');
    if (!window.Pads || typeof window.Pads.mount !== 'function') { box.classList.add('fallback'); box.textContent = 'Piano loads here'; return; }
    try {
      pads = window.Pads.mount(box, {
        getHarmony: () => {
          const live = !!(lastBar && playing());
          // The look-ahead (what comes next, and after that, and when) is read from the engine's bar message.
          return { key: keyNow(), mode: modeNow(), chordDeg: live ? lastBar.chordDeg : songA().prog[0], playing: playing(),
            nextDeg: live ? lastBar.nextChordDeg : null, thenDeg: live ? lastBar.thenChordDeg : null,
            nextIn: live ? lastBar.nextChordIn : null, barAt: live ? lastBar.t : null, bpm: live ? lastBar.bpm : null };
        },
        onNeedStart: () => openGuide(),
        onLead: (on) => { leading = !!on; paint(); },
        onNote: () => { if (keys) keys.onNote(); },
      }) || null;
      // The Connect buttons (top left on Play and Piano), the instruments your keys can play, and taking one over from the song.
      if (window.PlayKeys) {
        keys = PlayKeys.create({ buttons: [$('keysBtnPlay'), $('keysBtn')], picker: $('keysPick'), msg: $('keysMsg'), ensureStarted: ensure, onOpen: () => { closeGuide(); show('piano'); pads.setView('keys'); } });
        keys.attach(pads);
      }
    } catch (e) { console.error(e); box.innerHTML = ''; box.classList.add('fallback'); box.textContent = 'Piano loads here'; pads = null; }
  }

  // ---- Mix ----
  function paintMix() {
    const s = state(), k = keyNow(), pend = s && s.playing && s.pendingKey !== null && s.pendingKey !== s.key ? s.pendingKey : null;
    const mode = modeNow();
    for (const b of $('keys').children) {
      const kk = +b.dataset.key, label = 'Key ' + keyName(kk, mode);
      setText(b, keyNote(kk, mode)); if (b.getAttribute('aria-label') !== label) b.setAttribute('aria-label', label);
      b.classList.toggle('on', kk === k); b.classList.toggle('pending', kk === pend);
    }
    setText($('keyNow'), pend !== null ? keyName(pend) + ' on the next bar' : keyName(k));
    const bpm = Math.round(bpmNow()); setText($('bpmNum'), String(bpm));
    if (dragging !== $('tempo') && +$('tempo').value !== clamp(bpm, TEMPO_MIN, TEMPO_MAX)) $('tempo').value = clamp(bpm, TEMPO_MIN, TEMPO_MAX);
    const mixing = !!(s && s.blending);
    const act = { exCut: s && s.cut, exWash: s && s.wash, exQuick: s && ((s.armed && s.armed.quick) || (mixing && s.quick)), exBlend: s && ((s.armed && !s.armed.quick) || (mixing && !s.quick)) };
    for (const id in act) $(id).classList.toggle('active', !!act[id]);
    for (const l in rows) {
      const r = rows[l], f = forceOf(l);
      setText(r.force, FORCE_WORD[f]); r.force.className = 'force' + (f === 'auto' ? '' : ' is-' + f);
      r.force.setAttribute('aria-label', LABEL[l] + ': ' + FORCE_WORD[f] + '. Tap for ' + FORCE_WORD[FORCE_NEXT[f]]);
      if (dragging !== r.slider) { const v = String(Math.round(PA.fader(l) * 100)); if (r.slider.value !== v) r.slider.value = v; }
      r.row.classList.toggle('rest', !!(lastBar && playing() && !(lastBar.levels[l] > 0)));
      // Honest rows: a slider at 100 and a switch on Auto must not sit there looking normal while the instrument is
      // silent. If a mute (not its own slider) silences it, the row dims and says which.
      const quiet = PA.fader(l) > 0 && !PA.audible(l), led = quiet ? PA.muteOf('lead') : null;
      r.row.classList.toggle('silenced', quiet); if (r.why.hidden === quiet) r.why.hidden = !quiet;
      setText(r.why, !quiet ? '' : led && led.indexOf(l) >= 0 ? 'Muted by "You lead" on the Piano tab' : PA.muteOf('yours') && PA.muteOf('yours').indexOf(l) >= 0 ? 'You are playing this one' : 'Muted for now');
    }
  }

  // =====================================================================================================
  // 6. THE THINGS THAT MOVE: countdown, song map, visualiser, instrument lights
  // =====================================================================================================
  // Where the music is right now: the bar the engine last announced, and how far through that bar we are.
  function position() {
    const e = eng();
    if (!lastBar || !e) return { bar: e ? Math.max(0, e.player.state.barA) : 0, frac: 0 };
    if (!e.player.state.playing) return { bar: Math.max(0, e.player.state.barA), frac: 0 };
    return { bar: lastBar.bar, frac: clamp((e.ctx.currentTime - lastBar.t) / (240 / lastBar.bpm), 0, 0.999) };
  }
  // When does the next song start coming in? Worked out from the engine alone: the bars left until its blend
  // starts, times the seconds one bar takes at the tempo playing now.
  //   { kind: 'idle' | 'manual' | 'count' | 'mix' | 'cut' | 'wash', secs, progress, mixing, waiting }
  // A Cut or a Wash pressed in the middle of a blend takes over from it (the engine lands the next song on the
  // Cut's bar line, or at the end of the Wash, whichever comes before the blend's own end). So they are looked at
  // BEFORE the blend: otherwise the screen would keep saying "mixing now · 0:14" with a Cut one bar away.
  function mixInfo() {
    const s = state();
    if (!s || !s.playing) return { kind: 'idle' };
    const pos = position(), barSec = 240 / s.bpm, at = pos.bar + pos.frac, mixing = !!s.blending;
    const progress = !mixing ? 0 : s.autoAdvance ? clamp((s.done + pos.frac) / s.len, 0, 1) : s.blend;
    const blendLeft = mixing && s.autoAdvance ? (s.len - s.done - pos.frac) * barSec : null;
    if (s.B && s.cut) return { kind: 'cut', secs: (1 - pos.frac) * barSec, progress, mixing };
    if (s.B && s.wash) {
      const waiting = s.wash.done < 0;                     // pressed, but its first bar has not begun
      const secs = (Mixer.WASH_BARS - Math.max(0, s.wash.done) + (waiting ? 1 : 0) - pos.frac) * barSec;
      return { kind: 'wash', waiting, secs: blendLeft === null ? secs : Math.min(secs, blendLeft), progress, mixing };
    }
    if (mixing) return { kind: 'mix', progress, secs: blendLeft, mixing };
    if (!s.B) return { kind: 'manual' };
    if (s.armed) return { kind: 'count', secs: Math.max(0, s.armed.at - at) * barSec };
    if (s.autoMix && !s.safe) {                            // auto-mix starts its blend at the Outro, or on the next 4-bar line once past it
      const outro = s.A.sections[5].start, line = pos.bar < outro ? outro : Math.ceil((pos.bar + 1) / 4) * 4;
      return { kind: 'count', secs: Math.max(0, line - at) * barSec };
    }
    return { kind: 'manual' };
  }
  let lastCount = '';
  function paintMoving(force) {
    const info = mixInfo(), a = songA(), pos = position(), on = playing();
    // the countdown, in three places: the Play card, the Songs card, the mini players
    const exit = info.kind === 'cut' ? 'cut on the next bar' : info.kind !== 'wash' ? '' : info.waiting ? 'wash from the next bar' : 'washing in ' + clock(info.secs);
    const long = info.kind === 'idle' ? (PA.started() ? 'paused' : 'press play')
      : info.kind === 'mix' ? 'mixing now' + (info.secs !== null ? ' · ' + clock(info.secs) : '')
      : exit ? exit
      : info.kind === 'count' ? 'mixing in ' + clock(info.secs) : 'after you press Next now';
    const secName = lastBar && on ? (lastBar.section === 'Mixing out' ? 'Mixing out' : lastBar.section) : C.sectionAt(a, Math.min(pos.bar, a.totalBars - 1)).name;
    const short = leading ? 'You lead · the band is on drums'
      : info.kind === 'idle' ? (PA.started() ? 'Paused' : 'Press play to start')
      : secName + ' · ' + (info.kind === 'mix' ? 'mixing now' : exit ? exit
        : info.kind === 'count' ? 'next song in ' + clock(info.secs) : 'Next now changes song');
    if (force || long + short !== lastCount) {
      lastCount = long + short;
      setText($('nextCount'), long); setText($('songsCount'), long);
      for (const m of minis) { setText(m.sub, short); m.sub.classList.toggle('lead', leading); }
      const inSong = Math.min(pos.bar, a.totalBars - 1);
      setText($('secName'), secName);
      const drop = a.sections[4];
      setText($('secWhere'), !PA.started() ? 'Press play to start' : 'Bar ' + (inSong + 1) + ' of ' + a.totalBars + (on && !info.mixing ? (inSong < drop.start ? ' · Drop in ' + bars(drop.start - inSong) : inSong < drop.start + drop.bars ? ' · in the Drop' : '') : ''));
    }
    const prog = info.mixing ? Math.round(info.progress * 100) : 0;
    if ($('mixProg').dataset.w !== String(prog)) { $('mixProg').dataset.w = prog; $('mixProg').style.width = prog + '%'; }
    // the song map: each block fills as the song passes through it
    const at = Math.min(pos.bar + pos.frac, a.totalBars);
    for (const m of mapSegs) {
      const p = clamp((at - m.sec.start) / m.sec.bars, 0, 1), w = Math.round(p * 50) * 2;      // 2% steps: few screen writes
      if (w !== m.w) { m.w = w; m.fill.style.width = w + '%'; }
      const here = at >= m.sec.start && at < m.sec.start + m.sec.bars;
      if (m.seg.classList.contains('on') !== here) m.seg.classList.toggle('on', here);
      if (m.seg.classList.contains('done') !== (p >= 1)) m.seg.classList.toggle('done', p >= 1);
    }
  }

  // ---- the visualiser ----
  // Bars that grow out from a middle line. Each instrument flashes its own part of the picture the moment the
  // engine says it played a note ('hit' messages), scaled by the band's own level meter. Kept cheap on purpose
  // (the music clock shares this thread): 30 pictures a second at most, 44 rectangles each, and nothing at all
  // while the Play tab is hidden or the picture has not changed.
  const viz = $('viz'), vg = viz.getContext('2d'), HALF = 22, level = new Float32Array(HALF);
  const lastHit = {};
  // Where each instrument shows in the picture (0 = the middle, 21 = the edge), how wide, how tall, and how long its
  // flash lasts in milliseconds. Kick and bass in the middle, drums around them, chords further out, the shimmer
  // (hats, shaker, sparkles) at the edges: so you can SEE the beat, and see an instrument drop out.
  const SPOT = { kick: [0, 3.2, 1, 230], bass: [3.5, 2.6, 0.8, 300], clap: [6.5, 2.2, 0.85, 220], drums: [8.5, 2.4, 0.6, 170], keys: [10.5, 2.6, 0.7, 340], pluck: [12, 2.2, 0.62, 220],
    guitar: [13.5, 2.2, 0.6, 260], strings: [15, 2.8, 0.5, 600], sax: [16.5, 2.6, 0.66, 380], hats: [18.5, 2.2, 0.5, 120], shaker: [20, 2.2, 0.42, 120], bells: [21, 2.6, 0.5, 420] };
  const SPOTS = Object.keys(SPOT).filter((l) => LAYERS.indexOf(l) >= 0).map((l) => ({ l, amp: SPOT[l][2], ms: SPOT[l][3], w: Float32Array.from({ length: HALF }, (_, j) => Math.exp(-Math.pow((j - SPOT[l][0]) / SPOT[l][1], 2))) }));
  const UNEVEN = Float32Array.from({ length: HALF }, (_, j) => 0.82 + 0.18 * Math.abs(Math.sin(j * 2.4 + 1)));   // no two neighbours the same height
  let freq = null, vizAt = 0, vizStill = false, loud = 0;
  function sizeViz() {
    const r = viz.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1), w = Math.round(r.width * d), h = Math.round(r.height * d);
    if (w > 0 && h > 0 && (viz.width !== w || viz.height !== h)) { viz.width = w; viz.height = h; vizStill = false; }
  }
  function drawViz(now) {
    if (now - vizAt < 33) return; vizAt = now;
    const e = eng(), on = playing();
    let moving = false;
    if (on && e) {
      // How loud the whole band is right now (from its own meter): the picture breathes with it, and goes flat if you turn everything down.
      const an = e.band.analyser; if (!freq || freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount);
      an.getByteFrequencyData(freq);
      let top = 0; for (let i = 1; i < 48; i++) if (freq[i] > top) top = freq[i];
      const heard = clamp((top - 90) / 110, 0, 1); loud += (heard - loud) * 0.25;
      const pulse = SPOTS.map((sp) => (PA.audible(sp.l) ? sp.amp * Math.pow(Math.max(0, 1 - (now - (lastHit[sp.l] || -1e9)) / sp.ms), 1.4) : 0));
      for (let j = 0; j < HALF; j++) {
        let v = 0; for (let k = 0; k < SPOTS.length; k++) { const x = pulse[k] * SPOTS[k].w[j]; if (x > v) v = x; }
        v = clamp((0.1 + 1.25 * v * UNEVEN[j]) * (0.5 + 0.5 * loud), 0.04, 1);
        level[j] = v > level[j] ? level[j] + (v - level[j]) * 0.8 : level[j] * 0.78 + v * 0.22;
      }
      moving = true;
    } else {
      for (let j = 0; j < HALF; j++) { const rest = 0.05 + 0.05 * Math.sin(j * 0.9) * Math.sin(j * 0.9); if (Math.abs(level[j] - rest) > 0.004) { level[j] += (rest - level[j]) * 0.2; moving = true; } else level[j] = rest; }
    }
    if (!moving && vizStill) return; vizStill = !moving;
    const W = viz.width, H = viz.height, n = HALF * 2, pitch = W / n, bw = Math.max(2, Math.floor(pitch * 0.58)), mid = H / 2;
    const tall = Math.min(H, Math.max(132 * Math.min(2, window.devicePixelRatio || 1), H * 0.62));   // on a tall phone the bars stay a sensible size, with air around them
    vg.clearRect(0, 0, W, H);
    for (let i = 0; i < n; i++) {
      const j = i < HALF ? HALF - 1 - i : i - HALF, v = level[j], h = Math.max(bw, v * tall), x = Math.round(i * pitch + (pitch - bw) / 2);
      vg.fillStyle = on ? 'rgba(245,184,65,' + (0.35 + 0.65 * Math.min(1, v * 1.6)).toFixed(2) + ')' : 'rgba(245,184,65,0.32)';
      vg.beginPath();
      if (vg.roundRect) vg.roundRect(x, mid - h / 2, bw, h, bw / 2); else vg.rect(x, mid - h / 2, bw, h);
      vg.fill();
    }
  }
  // Instrument lights on the Mix tab: bright the instant an instrument plays, then fading. Dark if you cannot hear it.
  function drawDots(now) {
    for (const l in rows) {
      const glow = PA.audible(l) && forceOf(l) !== 'off' ? Math.max(0, 1 - (now - (lastHit[l] || -1e9)) / 260) : 0, g = Math.round(glow * 5);
      if (rows[l].g !== g) { rows[l].g = g; rows[l].dot.style.background = g ? 'rgba(61,214,193,' + (0.25 + 0.15 * g).toFixed(2) + ')' : ''; }
    }
  }
  let tab = 'play', frameN = 0;
  function frame(now) {
    requestAnimationFrame(frame); frameN++;
    if (tab === 'play') { drawViz(now); paintMoving(false); }
    else if (frameN % 6 === 0) paintMoving(false);          // other tabs only show the countdown text: a few times a second is enough
    if (tab === 'mix') drawDots(now);
  }

  // =====================================================================================================
  // 7. TABS, GUIDE, "TAP TO RESUME"
  // =====================================================================================================
  function show(name) {
    if (!$('tab-' + name)) name = 'play';
    if (name !== tab) leaveTab(tab);
    tab = name;
    for (const s of qa('.screen')) s.classList.toggle('on', s.id === 'tab-' + name);
    for (const b of $('tabbar').children) { b.classList.toggle('on', b.dataset.tab === name); if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    if (name === 'play') { sizeViz(); vizStill = false; }
    if (name === 'piano' && pads && typeof pads.refresh === 'function') { try { pads.refresh(); } catch (e) { console.error(e); } }
    paint();
  }
  for (const b of $('tabbar').children) b.addEventListener('click', () => show(b.dataset.tab));
  // Leaving a tab. A note held on the piano is let go (its finger can no longer reach it). And "You lead" ends:
  // it mutes the bass and all the chords, and only the Piano tab has the button that says so and undoes it. Left
  // on, the other tabs would play drums only with nothing on screen to explain why. One line says the band is back.
  function leaveTab(from) {
    if (!pads) return;
    try {
      if (typeof pads.releaseAll === 'function') pads.releaseAll();
      if (from === 'piano' && typeof pads.lead === 'function' && pads.lead()) { pads.setLead(false); say('The band is back. "You lead" ends when you leave the Piano tab.'); }
    } catch (e) { console.error(e); }
  }

  // The guide opens by itself on the first visit only. The browser's storage can be blocked (private browsing):
  // then it simply opens on every visit.
  const SEEN_KEY = 'melthead.guideSeen';
  const seen = () => { try { return localStorage.getItem(SEEN_KEY) === '1'; } catch (e) { return false; } };
  function openGuide() { setText($('guideStart'), playing() ? 'Back to the music' : 'Start the music'); $('guide').classList.add('on'); }
  function closeGuide() { $('guide').classList.remove('on'); try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* blocked: it opens again next visit */ } }

  // A phone can pause a page's sound (a call, the lock screen, another app). The engine thinks it is still
  // playing, so the page shows one big bar; a tap on it is allowed to switch the sound back on.
  function paintResume() {
    const e = eng(), need = !!(e && playing() && e.ctx.state !== 'running');
    if ($('resumeBar').hidden === need) $('resumeBar').hidden = !need;
  }

  $('playBtn').addEventListener('click', playPause);
  $('guideStart').addEventListener('click', startMusic);
  $('guideClose').addEventListener('click', closeGuide);
  $('helpBtn').addEventListener('click', openGuide);
  // Kid mode takes this page's place in the browser's history instead of being added after it. With a plain link
  // a child's Back swipe on the kids' page would land here, on the full mixer with no volume cap.
  document.querySelector('[data-control="kid-mode"]').addEventListener('click', (e) => { e.preventDefault(); PA.stop(); location.replace(e.currentTarget.href); });
  $('autoBtn').addEventListener('click', toggleAuto);
  $('calmerBtn').addEventListener('click', () => stepEnergy(-1));
  $('moreBtn').addEventListener('click', () => stepEnergy(+1));
  $('notBtn').addEventListener('click', notThis);
  $('nextBtn').addEventListener('click', nextNow);
  $('loveBtn').addEventListener('click', toggleLove);
  $('shareBtn').addEventListener('click', async () => {
    const a = songA(), tweak = a.sent ? sent.tweak : a.asMade ? SongTweaks.readAll()[code(a)] : null, said = await SongLink.share(a.asMade || a, tweak); if (said) say(said);      // what you hear is what you send
  });
  $('skipBtn').addEventListener('click', skipNext);
  $('changeBtn').addEventListener('click', () => show('songs'));
  $('surpriseBtn').addEventListener('click', surprise);
  $('forgiveBtn').addEventListener('click', () => { const n = brain.banned().length; brain.forgive(); say(n + (n === 1 ? ' song is' : ' songs are') + ' back in the folder.'); refreshIdeas(); paint(); });
  $('tempo').addEventListener('pointerdown', () => { dragging = $('tempo'); });
  $('tempo').addEventListener('input', (e) => setTempo(+e.target.value));
  $('tempoDown').addEventListener('click', () => setTempo(Math.round(bpmNow()) - 1));
  $('tempoUp').addEventListener('click', () => setTempo(Math.round(bpmNow()) + 1));
  for (const [id, kind] of [['exCut', 'cut'], ['exQuick', 'quick'], ['exBlend', 'blend'], ['exWash', 'wash']]) $(id).addEventListener('click', () => doExit(kind));
  $('resumeBar').addEventListener('click', () => { PA.resume(); setTimeout(paintResume, 150); });
  addEventListener('resize', () => { sizeViz(); vizStill = false; });
  document.addEventListener('visibilitychange', () => setTimeout(paintResume, 200));
  // The Song Room may have judged songs while this page was in the background: read the DJ's memory again.
  const freshTaste = () => { if (document.visibilityState === 'visible') { brain.reloadTaste(); refreshIdeas(); paint(); } };
  // A song tuned there while this page is open: the song up next is handed over again, so it plays your newest version.
  const freshNext = () => { const s = state(); if (s && s.B && !s.blending && !s.cut && !s.wash) { eng().player.queue(brain.mine(s.B.asMade || s.B)); paint(); } };
  addEventListener('storage', (e) => { if (e.key === DJBrain.TASTE_KEY) freshTaste(); if (e.key === SongTweaks.KEY) freshNext(); }); addEventListener('pageshow', (e) => { if (e.persisted) freshTaste(); });

  // =====================================================================================================
  // 8. MESSAGES FROM THE ENGINE
  // =====================================================================================================
  const barWaiters = [];                                   // the wiring check waits here for "the next bar"
  PA.on((e) => {
    const en = eng(); if (en) SongTweaks.sync(en.band, en.player, !!PA.muteOf('lead'));   // the instruments you added to a song come and go with it
    if (e.type === 'hit') { lastHit[e.layer] = performance.now(); return; }
    if (e.type === 'bar') {
      lastBar = e; barCount++;
      keepUserQueued(); paint();
      if (e.safe && barCount % 8 === 1) say('Something went wrong, so these 8 bars loop to keep the music going. Press Next now to move on.');
      for (let i = barWaiters.length - 1; i >= 0; i--) if (e.t > barWaiters[i].after) { barWaiters[i].res(e); barWaiters.splice(i, 1); }
    } else if (e.type === 'song') {
      brain.notePlayed(songA());                           // the played list is written from the engine's own "new song" message
      keepUserQueued(); refreshIdeas(); paint();
    } else if (e.type === 'playback') paint();
    else if (e.type === 'audio') paintResume();
    else if (e.type === 'fault') say('The engine caught a problem and kept the music going.');
  });

  // =====================================================================================================
  // 9. CONTROLS TABLE AND THE WIRING CHECK
  // =====================================================================================================
  // One row per data-control name. run() presses the real control on the page and returns [ok, what it saw, kind].
  //   kind 'engine' (the default): it read the engine back (player.state, PhoneAudio, the live audio values).
  //   kind 'page':     a page-only control (tabs, the guide) or the DJ's memory (Love it), read from where it lives.
  //   kind 'untested': not pressed, with the reason.
  // Changes that land on a bar line wait for the engine's next bar message.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = (sel) => document.querySelector(sel);
  const ctl = (name) => q('[data-control="' + name + '"]');
  function fire(target, value) {                           // press it the way a finger would: click a button, move a slider
    if (!target) throw new Error('control not on the page');
    if (target.tagName === 'INPUT') { if (value !== undefined) target.value = value; target.dispatchEvent(new Event('input', { bubbles: true })); target.dispatchEvent(new Event('change', { bubbles: true })); }
    else target.click();
  }
  function nextBar(timeoutMs) {                            // the next bar booked AFTER now (bars are booked about 0.1 s ahead)
    return new Promise((res) => {
      const w = { after: eng().ctx.currentTime + 0.11, res }; barWaiters.push(w);
      setTimeout(() => { const i = barWaiters.indexOf(w); if (i >= 0) { barWaiters.splice(i, 1); res(null); } }, timeoutMs || 7000);
    });
  }
  const P = () => eng().player, S = () => eng().player.state;
  const calm = () => { const s = S(); return !(s.blending || s.armed || s.wash || s.cut); };
  async function untilCalm(maxBars) { for (let i = 0; i < (maxBars || 12) && !calm(); i++) await nextBar(); return calm(); }
  async function untilSong(c, maxBars) { for (let i = 0; i < maxBars; i++) { if (code(S().A) === c) return true; await nextBar(); } return code(S().A) === c; }
  const page = (ok, why) => [ok, why, 'page'];
  const LADDER = (window.Extras && window.Extras.LADDER) || ['late', 'deep', 'amapiano', 'pianohouse', 'afro', 'progressive', 'club'];
  // Calmer / More energy: the song put up next is one rung away on the style ladder (or, at the end, the same style at a new tempo), and a quick mix is waiting.
  async function stepRow(name, dir) {
    await untilCalm(); const a = S().A, at = LADDER.indexOf(a.styleId); fire(ctl(name));
    const s = S(), b = s.B, want = LADDER[at + dir] || a.styleId, armed = !!(s.armed && s.armed.quick);
    P().cut(); await untilSong(code(b), 3);                 // tidy up: bring it in now, so the next row does not wait 8 bars for it
    return [b.styleId === want && armed && (want !== a.styleId || b.bpm !== a.bpm), 'player.state.B was "' + b.name + '" (' + b.style + ', ' + b.bpm + ' BPM) after ' + a.style + ' ' + a.bpm + '; quick mix waiting: ' + armed];
  }
  // Press something that should change song, then wait for the engine to say the song that was up next is playing.
  async function landRow(press, maxBars, expect) {
    await untilCalm(); const b = S().B; if (!b) return [false, 'nothing was up next'];
    press(); const seen0 = expect(S()); const ok = await untilSong(code(b), maxBars);
    return [seen0.ok && ok, seen0.why + '; then player.state.A became "' + S().A.name + '"' + (ok ? ' (the song that was up next)' : ' but "' + b.name + '" was expected')];
  }

  const CONTROLS = {
    'tab': { about: 'The four tabs', run: async () => { const was = tab, seenTabs = []; for (const b of qa('[data-control="tab"]')) { fire(b); seenTabs.push(b.dataset.tab + ':' + $('tab-' + b.dataset.tab).classList.contains('on')); } show(was); return page(seenTabs.every((x) => /true$/.test(x)) && seenTabs.length === 4, 'each tab showed its own screen: ' + seenTabs.join(', ')); } },
    'guide-open': { about: 'The "?" button', run: async () => { fire(ctl('guide-open')); const open = $('guide').classList.contains('on'); return page(open, 'the guide sheet ' + (open ? 'opened' : 'did not open')); } },
    'guide-close': { about: 'Close the guide', run: async () => { openGuide(); fire(ctl('guide-close')); const open = $('guide').classList.contains('on'); return page(!open, 'the guide sheet ' + (open ? 'stayed open' : 'closed')); } },
    'guide-start': { about: 'Start the music', run: async () => { P().stop(); openGuide(); fire(ctl('guide-start')); await wait(60); const on = S().playing; return [on && !$('guide').classList.contains('on'), 'player.state.playing = ' + on + ', guide closed']; } },
    'to-home': { about: 'All screens link', run: async () => { const a = ctl('to-home'); return [/home\.html$/.test(a.getAttribute('href')), 'not pressed here: it leaves this page. It points at ' + a.getAttribute('href'), 'untested']; } },
    'my-sounds': { about: 'Your sounds in the songs', run: async () => { const was = MySounds.inSongs(); fire(ctl('my-sounds')); const mid = MySounds.inSongs(); fire(ctl('my-sounds')); return page(mid === !was && MySounds.inSongs() === was, 'the switch went ' + was + ' → ' + mid + ' → ' + MySounds.inSongs() + ' (test/my-stuff-check.js reads the engine)'); } },
    'share': { about: 'Share this song', run: async () => { const { url } = SongLink.make(S().A), want = 'phone.html?song=' + code(S().A); return [url.endsWith(want), 'not pressed here: it may open the share sheet (test/my-stuff-check.js follows a link). Its link is ' + url, 'untested']; } },
    'kid-mode': { about: 'Kid mode link', run: async () => { const a = ctl('kid-mode'); return [/kids\.html$/.test(a.getAttribute('href')), 'not pressed here: it leaves this page (test/phone-check.js follows it and checks Back). It points at ' + a.getAttribute('href'), 'untested']; } },
    'play': { about: 'Play / pause', run: async () => { const was = S().playing; fire(ctl('play')); await wait(50); const mid = S().playing; fire(ctl('play')); await wait(80); await nextBar(); return [mid === !was && S().playing === was, 'player.state.playing went ' + was + ' → ' + mid + ' → ' + S().playing]; } },
    'mini-play': { about: 'Play / pause on the mini players', run: async () => { const out = []; for (const b of qa('[data-control="mini-play"]')) { const was = S().playing; fire(b); await wait(50); const mid = S().playing; fire(b); await wait(80); out.push(mid === !was && S().playing === was); } await nextBar(); return [out.length === 3 && out.every(Boolean), out.length + ' mini players, each stopped and started player.state.playing: ' + out.join(', ')]; } },
    'automix': { about: 'Auto DJ', run: async () => { const was = S().autoMix; fire(ctl('automix')); const v = S().autoMix; fire(ctl('automix')); return [v === !was && S().autoMix === was, 'player.state.autoMix ' + was + ' → ' + v + ' → ' + S().autoMix]; } },
    'style': { about: 'Style chips', run: async () => { await untilCalm(); const out = []; for (const b of qa('[data-control="style"]')) { fire(b); out.push(S().B.styleId === b.dataset.id); } return [out.length === C.STYLE_IDS.length && out.every(Boolean), out.length + ' chips; after each, player.state.B was a song of that style: ' + out.join(', ')]; } },
    'calmer': { about: 'Calmer', run: () => stepRow('calmer', -1) },
    'next-now': { about: 'Next now (and pressing again to hurry)', run: async () => {
      await untilCalm(); const b = S().B; fire(ctl('next-now')); const a1 = S().armed && S().armed.quick && S().armed.len === 4;
      fire(ctl('next-now')); const cut = S().cut === true; const ok = await untilSong(code(b), 3);
      return [a1 && cut && ok, 'first press: a 4-bar quick mix waiting (' + !!a1 + '); second press: player.state.cut = ' + cut + '; then "' + S().A.name + '" was playing' + (ok ? ' (the song that was up next)' : '')]; } },
    'more-energy': { about: 'More energy', run: () => stepRow('more-energy', +1) },
    'mini-next': { about: 'Next now on the mini players', run: async () => {
      const btns = qa('[data-control="mini-next"]'), out = [];
      for (const b of btns) { await untilCalm(); const nx = S().B; fire(b); const armed = !!S().armed; fire(b); fire(b); out.push(armed && await untilSong(code(nx), 3)); }
      return [out.length === 3 && out.every(Boolean), out.length + ' mini players; each armed a mix and the up-next song arrived: ' + out.join(', ')]; } },
    'skip-next': { about: 'Skip (the next song)', run: async () => { await untilCalm(); const b = S().B; fire(ctl('skip-next')); const nb = S().B; return [code(nb) !== code(b) && brain.isNot(b) && !brain.isNot(nb), 'player.state.B went "' + b.name + '" → "' + nb.name + '"; "' + b.name + '" is on the Not this list']; } },
    'change-next': { about: 'Change (opens Songs)', run: async () => { const was = tab; show('play'); fire(ctl('change-next')); const ok = tab === 'songs' && $('tab-songs').classList.contains('on'); show(was); return page(ok, 'the Songs tab ' + (ok ? 'opened' : 'did not open')); } },
    'not-this': { about: 'Not this (the playing song)', run: () => landRow(() => fire(ctl('not-this')), 10, (s) => ({ ok: brain.isNot(s.A) && !!s.armed && s.armed.quick, why: '"' + s.A.name + '" is on the Not this list and a quick mix out is waiting (' + !!s.armed + ')' })) },
    'love': { about: 'Love it', run: async () => { const a = S().A, was = brain.isLoved(a); fire(ctl('love')); const mid = brain.isLoved(a); let stored = false; try { stored = !!JSON.parse(localStorage.getItem(DJBrain.TASTE_KEY)).likes[code(a)]; } catch (e) { stored = null; } fire(ctl('love')); return page(mid === !was && brain.isLoved(a) === was && (stored === null || stored === mid), 'the DJ\'s memory for "' + a.name + '": loved ' + was + ' → ' + mid + ' → ' + brain.isLoved(a) + (stored === null ? ' (storage is blocked here)' : '; saved in the browser: ' + stored)); } },
    'surprise': { about: 'Surprise me', run: async () => { await untilCalm(); const b0 = S().B; fire(ctl('surprise')); const b = S().B; return [b !== b0 && b.styleId !== S().A.styleId, 'player.state.B is now "' + b.name + '" (' + b.style + '), a different style from the ' + S().A.style + ' playing']; } },
    'song-pick': { about: 'A DJ\'s pick row', run: async () => { await untilCalm(); paint(); const row = qa('[data-control="song-pick"]')[1]; if (!row) return [false, 'no pick rows']; const c = row.dataset.code; fire(row); const tagged = !!q('[data-control="song-pick"][data-code="' + c + '"] .tag'); return [code(S().B) === c && tagged, 'player.state.B is "' + S().B.name + '" (the row tapped), tagged NEXT: ' + tagged + '; ' + qa('[data-control="song-pick"]').length + ' rows']; } },
    'song-played': { about: 'A Played row', run: async () => { await untilCalm(); paint(); const row = q('[data-control="song-played"]'); if (!row) return [false, 'the Played list is empty']; const c = row.dataset.code; fire(row); return [code(S().B) === c, 'player.state.B is "' + S().B.name + '", the played song that was tapped']; } },
    'song-loved': { about: 'A Loved row', run: async () => { await untilCalm(); const x = brain.folder.map((f) => f.song).find((s) => code(s) !== code(S().A) && code(s) !== code(S().B) && !brain.isNot(s)); brain.love(x, true); paint(); const row = q('[data-control="song-loved"][data-code="' + code(x) + '"]'); if (!row) return [false, 'the loved song has no row']; fire(row); return [code(S().B) === code(x), 'player.state.B is "' + S().B.name + '", the loved song that was tapped']; } },
    'unlove': { about: 'Remove from Loved', run: async () => { const b = q('[data-control="unlove"]'); if (!b) return [false, 'no Loved rows']; const c = b.dataset.code, was = brain.loved().some((l) => l.code === c); fire(b); const now = brain.loved().some((l) => l.code === c); return page(was && !now && !q('[data-control="song-loved"][data-code="' + c + '"]'), 'loved ' + was + ' → ' + now + ', and its row is gone'); } },
    'forgive': { about: 'Bring back hidden songs', run: async () => { const x = brain.folder[7].song; brain.notThis(x); paint(); const n = brain.banned().length, shown = !$('hiddenBox').hidden; fire(ctl('forgive')); return page(shown && n > 0 && brain.banned().length === 0 && $('hiddenBox').hidden, 'hidden songs ' + n + ' → ' + brain.banned().length); } },
    'key': { about: 'Key chips', run: async () => { await untilCalm(); const old = S().key, k = (old + 5) % 12; fire(q('[data-control="key"][data-key="' + k + '"]')); const pend = S().pendingKey, shown = q('[data-control="key"][data-key="' + k + '"]').classList.contains('pending'); const e = await nextBar(); const got = S().key; fire(q('[data-control="key"][data-key="' + old + '"]')); await nextBar(); return [pend === k && shown && got === k && !!e && e.key === k && S().key === old, 'waiting key ' + pend + ' (chip marked: ' + shown + '), then player.state.key ' + old + ' → ' + got + ' on the bar line → ' + S().key]; } },
    'piano-volume': { about: 'Piano volume', run: async () => { const old = +$('pianoVol').value, to = old >= 200 ? old - 50 : old + 50; fire($('pianoVol'), to); const e = eng(), v = e ? e.band.snapshot().pianoVolume : PA.pianoVolume(); fire($('pianoVol'), old); return [Math.abs(v - to / 100) < 1e-9 && PA.pianoVolume() === old / 100, 'piano volume ' + old + '% → ' + Math.round(v * 100) + '% → ' + Math.round(PA.pianoVolume() * 100) + '%']; } },
    'tempo': { about: 'Tempo slider', run: async () => { const old = Math.round(S().bpm), to = old >= 120 ? old - 7 : old + 7; fire($('tempo'), to); const v = S().bpm; fire($('tempo'), old); return [v === to && S().bpm === old, 'player.state.bpm ' + old + ' → ' + v + ' → ' + S().bpm]; } },
    'tempo-up': { about: 'Tempo +', run: async () => { const old = Math.round(S().bpm); P().setTempo(old); fire(ctl('tempo-up')); const v = S().bpm; return [v === Math.min(TEMPO_MAX, old + 1), 'player.state.bpm ' + old + ' → ' + v]; } },
    'tempo-down': { about: 'Tempo −', run: async () => { const old = Math.round(S().bpm); fire(ctl('tempo-down')); const v = S().bpm; return [v === Math.max(TEMPO_MIN, old - 1), 'player.state.bpm ' + old + ' → ' + v]; } },
    'exit-cut': { about: 'Cut', run: () => landRow(() => fire(ctl('exit-cut')), 3, (s) => ({ ok: s.cut === true, why: 'player.state.cut = ' + s.cut })) },
    'exit-wash': { about: 'Wash', run: () => landRow(() => fire(ctl('exit-wash')), 5, (s) => ({ ok: !!s.wash, why: 'player.state.wash is set: ' + !!s.wash })) },
    'exit-blend': { about: 'Blend (16 bars)', run: async () => { await untilCalm(); fire(ctl('exit-blend')); const a = S().armed, ok = !!a && a.len === 16 && !a.quick, lit = $('exBlend').classList.contains('active'); return [ok && lit, 'player.state.armed = ' + (a ? a.len + ' bars, quick ' + a.quick : 'nothing') + '; the button is lit: ' + lit + ' (left waiting: the Quick row hurries it)']; } },
    'exit-quick': { about: 'Quick (4 bars)', run: async () => { const b = S().B; fire(ctl('exit-quick')); const a = S().armed, ok = !!a && a.len === 4 && a.quick; const land = await untilSong(code(b), 10); return [ok && land, 'player.state.armed = ' + (a ? a.len + ' bars, quick ' + a.quick : 'nothing') + '; then "' + S().A.name + '" was playing' + (land ? ' (the song that was up next)' : '')]; } },
    'layer-volume': { about: 'Volume, all 12 instruments', run: async () => {
      const old = LAYERS.map((l) => rows[l].slider.value); for (const l of LAYERS) fire(rows[l].slider, 60); await wait(300);
      let liveOk = null, liveTxt = 'no live read on this engine';
      try { const L = eng().band.snapshot().live; if (L && L.faders) { const bad = LAYERS.filter((l) => Math.abs(L.faders[l] - 0.6) > 0.02); liveOk = !bad.length; liveTxt = liveOk ? 'the audio nodes read 0.6 on all 12' : 'audio node wrong on ' + bad.join(', '); } } catch (e) { /* older engine */ }
      const bad = LAYERS.filter((l) => Math.abs(PA.fader(l) - 0.6) > 0.001); LAYERS.forEach((l, i) => fire(rows[l].slider, old[i]));
      return [!bad.length && liveOk !== false && LAYERS.every((l, i) => Math.abs(PA.fader(l) - old[i] / 100) < 0.001), 'PhoneAudio.fader = 0.6 on ' + (12 - bad.length) + ' of 12; ' + liveTxt + '; then put back']; } },
    'layer-force': { about: 'Auto / On / Off, all 12 instruments', run: async () => {
      await untilCalm(); const seen = [];
      for (const l of LAYERS) { fire(rows[l].force); const a = PA.force(l) === 'on' && S().force[l] === 'on'; fire(rows[l].force); const b = PA.force(l) === 'off' && S().force[l] === 'off'; seen.push(a && b); }
      const e = await nextBar(); const silent = !!e && LAYERS.every((l) => e.levels[l] === 0);
      for (const l of LAYERS) fire(rows[l].force);
      const back = LAYERS.every((l) => PA.force(l) === null && S().force[l] === undefined);
      return [seen.every(Boolean) && silent && back, 'each button went Auto → On → Off (PhoneAudio.force and player.state.force agree: ' + seen.every(Boolean) + '); with all Off the next bar booked no instrument: ' + silent + '; back to Auto: ' + back]; } },
    'resume': { about: 'Tap to resume', run: async () => { const c = eng().ctx; await c.suspend(); await wait(250); const shown = !$('resumeBar').hidden, st0 = c.state; fire(ctl('resume')); for (let i = 0; i < 20 && c.state !== 'running'; i++) await wait(100); await wait(250); return [shown && st0 === 'suspended' && c.state === 'running' && $('resumeBar').hidden, 'sound paused (' + st0 + '): the bar showed: ' + shown + '; after the tap the sound is ' + c.state + ' and the bar is gone: ' + $('resumeBar').hidden]; } },
  };

  let checking = false;
  async function runCheck() {
    if (checking) return [{ name: '(check)', ok: false, why: 'a check is already running' }];
    if (!PA.started()) return [{ name: '(start)', ok: false, why: 'press Start the music first: a phone only lets sound begin from a tap' }];
    checking = true;
    const out = [], s = S();
    const before = { taste: brain.exportTaste(), autoMix: s.autoMix, tab, userQueued, forces: LAYERS.map((l) => PA.force(l)), faders: LAYERS.map((l) => PA.fader(l)) };
    try {
      closeGuide(); PA.play();
      for (let i = 0; i < 50 && !lastBar; i++) await wait(100);
      P().setAutoMix(false); paint();                      // auto-mix would start its own blend in the middle of the check; put back after
      const names = new Set(qa('[data-control]').map((x) => x.dataset.control));
      for (const n of names) if (!CONTROLS[n]) out.push({ name: n, ok: false, kind: 'fail', why: 'has data-control but is NOT in the CONTROLS table' });
      for (const name in CONTROLS) {
        if (!names.has(name) && !/^(song-played|song-loved|unlove)$/.test(name)) { out.push({ name, ok: false, kind: 'fail', why: 'is in the CONTROLS table but not on the page' }); continue; }
        let r; try { r = await CONTROLS[name].run(); } catch (e) { r = [false, 'broke: ' + (e && e.message)]; }
        out.push({ name, about: CONTROLS[name].about, ok: !!r[0], kind: r[2] || 'engine', why: r[1] });
      }
    } finally {
      try {
        brain.importTaste(before.taste); userQueued = null;
        LAYERS.forEach((l, i) => { PA.setForce(l, before.forces[i]); PA.setFader(l, before.faders[i]); });
        P().setAutoMix(before.autoMix); P().setTempo(S().A.bpm); show(before.tab); refreshIdeas(); paint();
      } catch (e) { out.push({ name: '(put back)', ok: false, kind: 'fail', why: 'putting things back failed: ' + e.message }); }
      checking = false;
    }
    return out;
  }
  window.PhoneCheck = { run: runCheck, CONTROLS };

  // =====================================================================================================
  // START
  // =====================================================================================================
  mountPads();
  PA.keepPlaying({ onNext: nextNow });                     // locked phone, in the car: the music goes on, with Play, Pause and Next on the lock screen
  // Piano volume (2026-12-11): your own notes against the band. Remembered on this phone. The band also dips a little
  // while you play (talkover, js/phone-audio.js), so 160% is the starting point and 250% the most.
  { const KEY = 'phone.pianoVolume', box = $('pianoVol');
    const show = (pct) => { box.value = pct; setText($('pianoVolNum'), pct + '%'); PA.setPianoVolume(pct / 100); };
    let saved = null; try { saved = localStorage.getItem(KEY); } catch (e) { /* blocked */ }
    show(saved !== null && isFinite(+saved) ? Math.max(0, Math.min(250, +saved)) : 160);
    box.addEventListener('input', () => { show(+box.value); try { localStorage.setItem(KEY, box.value); } catch (e) { /* blocked: forgotten next visit */ } }); }
  refreshIdeas();
  show((location.hash || '').slice(1) || 'play');
  sizeViz();
  // Your own sax, bass and kick in the songs (js/my-sounds.js), and a link that brings them from the computer (js/sound-link.js).
  const myTunes = () => MySounds.read((() => { let p = null; return (id) => (p = p || MySounds.prints(PA.get() && PA.get().band))[id]; })()).tunes;
  function paintSounds(tunes) { const on = MySounds.inSongs(); $('soundsRow').hidden = !MySounds.inTheSong(tunes).length; $('soundsBtn').classList.toggle('on', on); $('soundsBtn').setAttribute('aria-pressed', String(on)); setText($('soundsBtn'), on ? 'Yours' : 'As made'); }
  function wearSounds() {
    const tunes = myTunes(), on = MySounds.inSongs(), song = MySounds.inTheSong(tunes);
    for (const id in tunes) { PA.setSound(id, tunes[id]); if (id !== 'piano') PA.setSongSound(id, on && song.includes(id) ? tunes[id] : {}); }
    SongTweaks.resound();                                  // a song with its own sax, bass or kick keeps it
    paintSounds(tunes);
  }
  $('soundsBtn').addEventListener('click', () => { MySounds.setInSongs(!MySounds.inSongs()); wearSounds(); say(MySounds.inSongs() ? 'The songs play your sounds.' : 'The songs play as made. Your keys keep your sounds.'); });
  paintSounds(myTunes());
  const brought = SoundLink.asked(); if (brought) SoundLink.offer(brought, { box: $('soundAsk'), wear: wearSounds });
  if (!seen() && !sent && !brought) openGuide();                       // a friend who got a song hears it first; the ? button has the guide
  requestAnimationFrame(frame);
  // for poking around in the browser console, and for test/phone-check.js
  window.__phone = { brain, mixInfo, position, show, paint, keyName, get pads() { return pads; }, get tab() { return tab; }, get ideas() { return ideas; }, get userQueued() { return userQueued; }, songA, songB };
})();
