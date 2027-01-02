// taste-room.js — the Taste test page (taste.html). The thinking is in js/taste.js; this file makes the sound and the screen.
//
// A round, step by step:
//   1. Taste.next() names two versions and its own guess. The guess is kept out of sight until you have answered.
//   2. Both are played into memory first (no speakers), 12 bars each: the last 4 before the Drop and its first 8.
//   3. The louder one is turned down to match the other, because the ear takes "louder" for "better".
//   4. You flip between them while they play; the other one picks up at the same bar. You answer once you have heard both.
//   5. It says what differed and what it had guessed, learns, and has been making the next round while you listened.
// Sections: 1 sound · 2 rounds · 3 painting · 4 buttons
(function () {
  'use strict';
  const TS = window.Taste, D = window.DrumKnobs, C = window.Composer, $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const setText = (e, t) => { if (e.textContent !== t) e.textContent = t; };
  let data = TS.read(), saving = true;
  const brain = window.DJBrain.create();

  // ===================================== 1. SOUND =====================================
  const RATE = 44100, HEARD = 4, FADE_S = 0.02;                // HEARD: seconds of each version before you can answer
  let ctx = null, out = null, src = null;                       // src: what is playing: { node, gain, side, t0, from }
  const mono = (buf) => { const l = buf.getChannelData(0), r = buf.getChannelData(1), x = new Float32Array(buf.length); for (let i = 0; i < x.length; i++) x[i] = (l[i] + r[i]) / 2; return x; };
  // How loud a piece is to an ear: less weight on the deepest notes, more on the bright ones (the two filters of the broadcast
  // loudness standard, ITU-R BS.1770), then the average of the parts that are not nearly silent. In dB.
  function loudness(buf) {
    const x = mono(buf), run = (b0, b1, b2, a1, a2) => { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; } };
    run(1.5308412300498355, -2.6509799951536985, 1.1690790799210682, -1.6636551132560204, 0.7125954280732254);       // the standard's filters at 44.1 kHz
    run(1, -2, 1, -1.9891696736297957, 0.9891990357870394);
    const block = Math.round(0.4 * RATE), e = []; for (let i = 0; i + block <= x.length; i += block >> 1) { let s = 0; for (let k = i; k < i + block; k++) s += x[k] * x[k]; e.push(s / block); }
    const avg = (l) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length), gate = avg(e) / 10; return 10 * Math.log10(Math.max(1e-9, avg(e.filter((v) => v > gate))));
  }
  // Play one side into memory. Notes are booked 2 bars at a time, just ahead of the renderer (all at once is slower: test/render.html).
  async function render(side) {
    const song = TS.songOf(side), at = TS.stretch(song), beat = 60 / song.bpm, LEAD = 0.05, frames = Math.ceil((LEAD + at.bars * 4 * beat) * RATE);
    const off = new OfflineAudioContext(2, frames, RATE), v = TS.drumOf(side.set, TS.testDrum(data, D.read())), band = window.Band.createBand(off, { drums: v && !D.isToday(v) ? D.make(v) : null }), player = window.Mixer.createPlayer(off, band);
    player.setAutoMix(false); player.load(song); window.SongTweaks.sync(band, player); player.state.barA = at.start;
    let t = LEAD, booked = 0; const book = () => { const n = Math.min(2, at.bars - booked); t = player.renderBars(n, t); booked += n; };
    book(); let from = LEAD;
    const more = () => { if (booked >= at.bars) return; const stop = Math.ceil(from * RATE / 128) * 128 / RATE; off.suspend(stop).then(() => { from = t; book(); more(); off.resume(); }); };
    if (off.suspend) { from = LEAD + 0.1; more(); } else while (booked < at.bars) book();
    const buf = await off.startRendering();
    return { song, buf, bars: at.bars, drop: at.drop, start: LEAD, len: at.bars * 4 * beat, loud: loudness(buf), gain: 1 };
  }
  async function make(q) {
    const [A, B] = await Promise.all([render(q.A), render(q.B)]), floor = Math.min(A.loud, B.loud); for (const s of [A, B]) s.gain = Math.pow(10, (floor - s.loud) / 20);
    return { q, A, B, heard: { A: 0, B: 0 } };
  }
  const place = () => (src ? ((ctx.currentTime - src.t0) / src.side.len + src.from) % 1 : 0);        // where in the stretch, 0 to 1
  function halt() { if (!src) return; const s = src; src = null; s.gain.gain.setTargetAtTime(0, ctx.currentTime, FADE_S / 3); s.node.stop(ctx.currentTime + FADE_S * 2); }
  // Play one version from where the other one is (or from a place).
  function hear(k, from) {
    if (!ready) return;
    if (!ctx) { ctx = new AudioContext(); out = ctx.createGain(); out.gain.value = 0.9; out.connect(ctx.destination); try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not an iPhone */ } }
    ctx.resume(); if (from === undefined) from = src ? place() : 0; halt();
    const side = ready[k], node = ctx.createBufferSource(), gain = ctx.createGain(); node.buffer = side.buf; node.loop = true; node.loopStart = side.start; node.loopEnd = side.start + side.len;
    gain.gain.setValueAtTime(0, ctx.currentTime); gain.gain.linearRampToValueAtTime(side.gain, ctx.currentTime + FADE_S); node.connect(gain); gain.connect(out); node.start(0, side.start + from * side.len);
    src = { node, gain, side, k, t0: ctx.currentTime, from }; at = k; paint();
  }
  function stop() { halt(); paint(); }

  // ===================================== 2. ROUNDS =====================================
  let ready = null, coming = null, answered = null, at = 'A', failed = '', token = 0;
  function keep() { saving = TS.write(data); if (!saving) say('This browser is not saving. Press Copy for Claude before you close the page.', true); }
  // The round after this one depends on the answer, but making it takes seconds. So one is made for the case that you pick A
  // and used if the plan is still sound; its guess is worked out again from everything known at that moment.
  const plan = (rounds) => { const q = TS.next(rounds); return { q, made: make(q) }; };
  const fits = (p) => !p.q.of || data.rounds.some((r) => r.t === p.q.of);
  async function newRound() {
    const mine = ++token; halt(); ready = null; answered = null; failed = ''; $('note').value = ''; paint();
    let p = coming; coming = null; if (!p || !fits(p)) p = plan(data.rounds);
    try {
      const r = await p.made; if (mine !== token) return;
      r.q.pA = TS.chance(TS.learn(data.rounds), r.q); ready = r; at = 'A';                 // the guess, fixed here, before you hear a note
    } catch (e) { if (mine !== token) return; failed = 'The sound could not be made (' + (e && e.message || e) + '). Press Try again.'; }
    paint(); if (ready) prepare();
  }
  function prepare() {      // make the next one while you listen; a failure here only means the next round is made when you ask for it
    const q0 = ready.q, guess = data.rounds.concat(Object.assign({}, q0, { pick: 'A', t: -1 })), p = plan(guess);
    if (p.q.of === -1) return; p.made.catch(() => { if (coming === p) coming = null; }); coming = p;
  }
  const enough = () => !!ready && ready.heard.A >= HEARD && ready.heard.B >= HEARD;
  function answer(pick) {
    if (!ready || answered || !enough()) return;
    const q = ready.q, last = data.rounds.length ? data.rounds[data.rounds.length - 1].t : 0, r = { A: q.A, B: q.B, pA: q.pA, pick, t: Math.max(Date.now(), last + 1) }; if (q.of !== undefined) r.of = q.of;
    const before = TS.settled(data.rounds); data = TS.read(); if (!saving || !data.rounds.length) data = Object.assign(data, { rounds: kept.slice() });
    data.rounds.push(r); kept = data.rounds.slice(); answered = r; keep();
    const now = TS.settled(data.rounds); answered.fresh = Object.keys(now).filter((k) => now[k] !== before[k]); paint(); $('reveal').scrollIntoView({ block: 'nearest' });
  }
  let kept = data.rounds.slice();
  function undo() {        // take the last answer back and answer the same round again
    if (!answered) return; data.rounds = data.rounds.filter((r) => r.t !== answered.t); kept = data.rounds.slice(); keep(); answered = null; paint();
  }

  // ===================================== 3. PAINTING =====================================
  let msgTimer = 0;
  function say(text, stay) { const m = $('msg'); m.hidden = false; m.textContent = text; clearTimeout(msgTimer); if (!stay) msgTimer = setTimeout(() => { m.hidden = true; }, 6000); }
  const pct = (x) => Math.round(x * 100) + '%';
  function paint() {
    const n = data.rounds.length; setText($('count'), answered ? 'Round ' + n : 'Round ' + (n + 1));
    setText($('state'), failed || (!ready ? 'Making two versions…' : answered ? 'Answered. Listen again, or go on.' : enough() ? 'Which one do you like more?' : 'Listen to A and B first.'));
    $('retry').hidden = !failed;
    for (const k of ['A', 'B']) { const b = $('hear' + k), on = !!src && src.k === k; b.disabled = !ready; b.classList.toggle('playing', on); b.setAttribute('aria-pressed', String(on)); setText($('did' + k), !ready ? '' : on ? 'Playing' : ready.heard[k] >= HEARD ? 'Heard' : 'Tap to hear'); }
    $('stop').disabled = !src;
    $('ask').hidden = !!answered; for (const b of $('ask').querySelectorAll('button')) b.disabled = !enough();
    $('reveal').hidden = !answered; if (answered) paintReveal();
    paintLearned(); paintEvals();
  }
  function paintReveal() {
    const r = answered, w = (k) => TS.sideWords(r, k), box = $('told'); box.innerHTML = '';
    box.append(el('p', 'big', r.pick === 'same' ? 'No difference for you.' : 'You picked ' + w(r.pick) + '.'), el('p', '', 'A was ' + w('A') + ', B was ' + w('B') + '.'));
    if (r.of !== undefined) { const o = data.rounds.find((x) => x.t === r.of); box.append(el('p', 'judge', 'This was a hidden repeat. ' + (r.pick !== 'same' && o && r.pick !== o.pick ? 'You picked the same one as last time.' : 'Last time you picked ' + (o ? TS.sideWords(o, o.pick) : 'the other one') + '. One flip is normal; many mean this difference does not matter to you.'))); }
    else if (Math.abs(r.pA - 0.5) <= 0.005) box.append(el('p', 'judge', 'I had no guess for this one yet.'));
    else { const g = r.pA > 0.5 ? 'A' : 'B', p = Math.max(r.pA, 1 - r.pA); box.append(el('p', 'judge', 'My guess before you answered: ' + w(g) + ', ' + pct(p) + ' sure. ' + (r.pick === 'same' ? '' : r.pick === g ? 'Right.' : 'Wrong, so I am changing my mind a little.'))); }
    for (const id of r.fresh || []) { const l = TS.learned(data.rounds).find((x) => x.id === id); box.append(el('p', 'new', l && l.words ? 'Learned: you like ' + l.words + '.' : 'Not sure any more about: ' + (l ? l.name.toLowerCase() : id) + '.')); }
    const k = r.pick === 'same' ? null : r.pick, love = $('love'); love.hidden = !k; if (k) { const s = C.makeSong(r[k].style, r[k].seed), on = brain.isLoved(s); setText(love, on ? 'Loved: ' + s.name : 'Love this song: ' + s.name); love.classList.toggle('sel', on); }
  }
  function paintLearned() {
    const box = $('learned'), rows = TS.learned(data.rounds), st = TS.styles(data.rounds).filter((s) => s.n).sort((a, b) => b.pull - a.pull); box.innerHTML = '';
    for (const l of rows) {
      const d = TS.THINGS.find((x) => x.id === l.id), row = el('div', 'lrow'); row.dataset.thing = l.id; row.append(el('div', 'lname', l.name), el('div', 'lsay' + (l.side === null ? '' : ' set'), l.words || (l.n ? 'Open: ' + d.more[0] + ' won ' + l.more + ' of ' + l.n : 'Not asked yet')));
      if (l.side !== null) row.append(el('div', 'hint', 'You picked it ' + (l.side ? l.more : l.n - l.more) + ' of ' + l.n + ' times.')); box.append(row);
    }
    if (st.length) { const row = el('div', 'lrow'); row.append(el('div', 'lname', 'Styles'), el('div', 'lsay', st.map((s) => s.name + ' ' + s.won + ' of ' + s.n).join(', '))); box.append(row); }
    $('use').checked = data.on;
    const set = TS.settled(data.rounds), names = Object.keys(set).filter((k) => k !== 'kick').length;
    setText($('useSay'), !data.on ? 'Off: the phone app plays every song as made.' : names ? 'On: ' + names + (names === 1 ? ' thing' : ' things') + ' you like ' + (names === 1 ? 'is' : 'are') + ' in every song the phone app plays, except songs you tuned by hand.' : 'On: nothing is settled yet, so the phone app plays songs as made. A thing settles after 3 clear answers.');
    const using = TS.usesHeavier(data, D.read()); $('kickBox').hidden = !(using || set.kick === 1); setText($('kick'), using ? 'Go back to my old kick' : 'Use the heavier kick everywhere');
  }
  function paintEvals() {
    const e = TS.evals(data.rounds), box = $('evals'), line = (id, title, big, text) => { const r = el('div', 'erow'); r.dataset.eval = id; r.append(el('div', 'lname', title), el('div', 'ebig', big), el('div', 'hint', text)); box.append(r); }; box.innerHTML = '';
    line('guess', 'Do I know your taste?', e.guesses ? e.hits + ' of ' + e.guesses : 'No guesses yet', e.verdict === 'early' ? 'Guesses I made before you answered. It takes ' + TS.ENOUGH + ' before this means anything.' : e.verdict === 'better' ? 'Better than a coin. Pure luck would do this well ' + (e.luck < 0.001 ? 'less than 1 time in 1,000.' : 'about 1 time in ' + Math.round(1 / e.luck) + '.') : 'Not clearly better than a coin yet. Do not trust my picks more than your own.');
    line('ears', 'Do you agree with yourself?', e.asked ? e.agreed + ' of ' + e.asked : 'No repeats yet', 'Every fifth round is an old one with A and B swapped. ' + (e.asked < 4 ? 'After 4 of them this starts to say something.' : e.agreed / e.asked >= 0.75 ? 'Your picks hold up, so they are worth building on.' : 'Your picks flip a lot. Use headphones, listen to the Drop twice, and say "No difference" when you are not sure.'));
    if (e.lopsided) line('side', 'Are you hearing, or habit?', pct(e.pickedA / e.clear) + ' A', 'You pick ' + (e.pickedA * 2 > e.clear ? 'A' : 'B') + ' far more than half the time. The sides are random, so that is habit, not taste. Start with the other one.');
    const said = e.said.filter((s) => s.n); if (said.length) line('said', 'What you told me against what you pick', said.reduce((a, s) => a + s.agreed, 0) + ' of ' + said.reduce((a, s) => a + s.n, 0), said.map((s) => 'You said ' + s.words + ': picked it ' + s.agreed + ' of ' + s.n + '.').join(' '));
  }
  setInterval(() => {
    if (!src || !ready) { $('bar').style.width = '0'; return; }
    const was = enough(), had = ready.heard[src.k]; ready.heard[src.k] = Math.max(had, ctx.state === 'running' ? had + 0.1 : had); $('bar').style.width = pct(place());
    if (enough() !== was || (had < HEARD && ready.heard[src.k] >= HEARD)) paint();
  }, 100);

  // ===================================== 4. BUTTONS =====================================
  for (const k of ['A', 'B']) $('hear' + k).onclick = () => { if (src && src.k === k) stop(); else hear(k); };
  $('stop').onclick = stop; $('drop').onclick = () => hear(src ? src.k : at, ready ? ready.A.drop / ready.A.bars - 0.5 / ready.A.bars : 0);
  $('pickA').onclick = () => answer('A'); $('pickB').onclick = () => answer('B'); $('pickSame').onclick = () => answer('same');
  $('next').onclick = () => { newNote(); newRound(); }; $('undo').onclick = undo; $('retry').onclick = newRound;
  function newNote() { const t = $('note').value.trim(); if (!answered) return; const r = data.rounds.find((x) => x.t === answered.t); if (r && (r.note || '') !== t) { if (t) r.note = t; else delete r.note; kept = data.rounds.slice(); keep(); } }
  $('note').onchange = newNote;
  $('love').onclick = () => { const s = answered[answered.pick], song = C.makeSong(s.style, s.seed); brain.reloadTaste(); brain.love(song); paint(); };
  $('use').onchange = () => { data.on = $('use').checked; keep(); paint(); };
  $('kick').onclick = () => {
    const saved = D.read();
    if (TS.usesHeavier(data, saved)) { const old = data.drumBefore; if (D.isToday(old) ? D.clear() : D.save(old)) { delete data.drumBefore; keep(); say('Your old kick is back on every page.'); } }
    else { data.drumBefore = D.clean(saved || D.START.Today); if (D.save(TS.heavier(data.drumBefore))) { keep(); say('Done. The Mixer, phone app and Song Room play the heavier kick the next time you open them.'); } }
    paint();
  };
  $('copy').onclick = async () => { newNote(); const text = TS.text(data), box = $('copyOut'); let ok = false; try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; } box.hidden = ok; box.value = text; if (!ok) { box.focus(); box.select(); } say(ok ? 'Copied. Paste it into Claude.' : 'Your browser blocked copying. The text is selected below: copy it by hand.'); };
  let sure = 0; $('reset').onclick = () => { if (Date.now() - sure > 5000) { sure = Date.now(); setText($('reset'), 'Tap again to forget everything'); setTimeout(() => setText($('reset'), 'Start over'), 5000); return; } sure = 0; setText($('reset'), 'Start over'); data.rounds = []; kept = []; coming = null; keep(); newRound(); };
  document.addEventListener('keydown', (e) => { if (e.target === $('note') || e.metaKey || e.ctrlKey || e.altKey) return; const k = e.key.toLowerCase(); if (k === 'a' || k === 'b') $('hear' + k.toUpperCase()).click(); else if (k === '1') answer('A'); else if (k === '2') answer('B'); else if (k === '0') answer('same'); else if (k === 'enter' && answered && e.target === document.body) $('next').click(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') stop(); });

  window.TasteRoom = { get data() { return data; }, get ready() { return ready; }, get playing() { return src ? src.k : null; }, get answered() { return answered; }, render, loudness, place };     // for the checks
  newRound();
})();
