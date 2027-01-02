// jam-room.js — My good parts (jams.html). The thinking is in js/jams.js; this file draws it, plays it, and passes presses on.
//
// Three parts at a time, from the last time you played. Each one: a picture, "Hear it in the song" (its part of the song goes round, with a
// switch between with and without you; Shorter, Softer and Louder come up), and "Put it in the song". Nothing changes a song before that press, and "Take it out" undoes it.
(function () {
  'use strict';
  const J = window.Jams, T = window.SongTweaks, PA = window.PhoneAudio, $ = (id) => document.getElementById(id), SHOW = 3, SITTING = 2 * 3600 * 1000;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const btn = (text, control, fn, cls) => { const b = el('button', 'btn ' + (cls || ''), text); b.type = 'button'; b.dataset.control = control; b.addEventListener('click', fn); return b; };
  const NAME = { sax: 'sax', bass: 'bass', keys: 'piano' };
  let jams = [], parts = [], from = 0, on = null, lastBar = null;             // on = { p, withIt } while a part plays
  let msgTimer = 0; const say = (text) => { const m = $('msg'); m.hidden = false; m.textContent = text; clearTimeout(msgTimer); msgTimer = setTimeout(() => { m.hidden = true; }, 8000); };

  // The newest sitting first; older ones come after it with "Show me others".
  function find() {
    jams = J.read(); const groups = []; let last = null;
    for (const j of jams.slice().sort((a, b) => b.t - a.t)) { if (last === null || last - j.t > SITTING) groups.push([]); groups[groups.length - 1].push(j); last = j.t; }
    const kept = J.placed(), asKept = (p) => { const x = kept.find((y) => y.id === p.id); return x && x.gain ? J.refine(p, { bars: x.bars, gain: x.gain }) : p; };      // shorter or louder, as you left it
    parts = groups.flatMap((g) => g.flatMap((j) => J.parts(j)).sort((a, b) => b.score - a.score)).map(asKept); if (from >= parts.length) from = 0;
  }

  // ---------- hearing one ----------
  const tweakFor = (p, withIt) => (withIt ? J.tryOut(p) : J.without(p));
  function hear(p, withIt) {
    const song = J.songOf(p.code), sec = song.sections.find((x) => x.name === p.home), e = PA.start({ setup(band, player) { player.setAutoMix(false); MySounds.wear(band, PA.setSound, PA.setSongSound); } }), st = e.player.state;
    if (on && on.p === p && PA.isPlaying()) { on.withIt = withIt; T.shape(st.A, song, tweakFor(p, withIt)); paint(); return; }      // the switch: it changes on the next bar
    PA.stop(); const copy = T.copyOf(song, tweakFor(p, withIt)); copy.loopStart = sec.start; copy.loopEnd = sec.start + sec.bars;
    e.player.load(copy); T.sync(e.band, e.player); st.barA = sec.start + Math.floor(J.spots(p)[0].bar / 8) * 8; on = { p, withIt }; lastBar = null; PA.play(); paint();
  }
  // Shorter, softer, louder: the part changes where you hear it, and in the song too if it is in there.
  function adjust(p, o) {
    const q = J.refine(p, o), i = parts.indexOf(p); if (i < 0) return; parts[i] = q;
    if (J.placed().some((x) => x.id === p.id) && !J.put(q).ok) { parts[i] = p; say('This browser is not saving, so nothing was changed.'); return; }
    if (on && on.p === p) { on.p = q; hear(q, true); } else hear(q, true);
  }
  function stop() { PA.stop(); on = null; lastBar = null; paint(); }
  PA.on((e) => { if (e.type === 'bar') lastBar = e; });

  // ---------- keeping one ----------
  function put(p) {
    const did = J.put(p), song = J.songOf(p.code);
    if (!did.ok) { say(did.off ? 'You switched off your version of "' + song.name + '" in the Song Room. Switch it on there first.' : 'This browser is not saving, so nothing was changed.'); return; }
    // The Auto DJ plays its own list and the songs you saved. A song you met in the Mixer is usually in neither.
    if (!DJBrain.create().folder.some((f) => f.song.styleId + '-' + f.song.seed === p.code)) MyStuff.songs.add({ styleId: song.styleId, seed: song.seed, name: song.name, style: song.style, key: song.key, bpm: Math.round(song.bpm) });
    if (on && on.p === p) hear(p, true); say('Your ' + NAME[p.layer] + ' is in "' + song.name + '" now.'); paint();
  }
  function takeOut(id) { const r = J.takeOut(id); say(!r.ok ? 'This browser is not saving, so nothing was changed.' : r.left ? 'Taken out. ' + r.left + (r.left === 1 ? ' square' : ' squares') + ' you changed yourself stayed.' : 'Taken out. The song is as it was.'); if (on) T.shape(PA.get().player.state.A, J.songOf(on.p.code), tweakFor(on.p, on.withIt)); paint(); }
  async function send(code) { const said = await SongLink.share(J.songOf(code), T.readAll()[code]); if (said) say(said); }

  // ---------- drawing ----------
  const SVG = 'http://www.w3.org/2000/svg', shape = (tag, cls, at) => { const e = document.createElementNS(SVG, tag); if (cls) e.setAttribute('class', cls); for (const k in at) e.setAttribute(k, at[k]); return e; };
  function picture(p) {
    const f = J.fit(p), len = p.bars * 16, keys = f.picture.map((n) => n.key), lo = Math.min(...keys) - 1, hi = Math.max(...keys) + 1, h = 100 / Math.max(6, hi - lo + 1), s = shape('svg', 'pic', { viewBox: '0 0 ' + len + ' 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': f.picture.length + ' notes, ' + (keys[keys.length - 1] > keys[0] ? 'ending higher than they start' : keys[keys.length - 1] < keys[0] ? 'ending lower than they start' : 'ending where they start') });
    for (let b = 0; b < len; b += 8) s.append(shape('rect', 'beat', { x: b, y: 0, width: 4, height: 100 }));
    const top = 50 - (hi - lo + 1) * h / 2; for (const n of f.picture) s.append(shape('rect', 'note', { x: n.x + 0.08, y: top + (hi - n.key) * h, width: Math.max(0.6, n.len - 0.16), height: h * 0.9 }));
    s.append(shape('line', 'line', { x1: -1, x2: -1, y1: 0, y2: 100 })); return s;
  }
  function card(p) {
    const song = J.songOf(p.code), id = J.idOf(p), isIn = J.placed().some((x) => x.id === id), playing = on && on.p === p, c = el('section', 'card' + (playing ? ' playing' : '')); c.dataset.part = id;
    c.append(el('h2', '', 'Your ' + NAME[p.layer] + ' in "' + song.name + '"'), picture(p), el('p', 'why', p.why.length ? 'Picked because ' + p.why.join(' and ') + '.' : 'Not a strong pick. Your ears decide.'));
    if (playing) { const two = el('div', 'two'), a = btn('With you', 'with', () => hear(p, true), on.withIt ? 'sel' : ''), b = btn('Without', 'without', () => hear(p, false), on.withIt ? '' : 'sel'); a.setAttribute('aria-pressed', String(on.withIt)); b.setAttribute('aria-pressed', String(!on.withIt)); two.append(a, b); c.append(two, btn('Stop', 'stop', stop)); }
    else c.append(btn('Hear it in the song', 'hear', () => hear(p, true), 'big'));
    const three = el('div', 'three'), short = btn('Shorter', 'shorter', () => adjust(p, { bars: p.bars / 2 })), soft = btn('Softer', 'softer', () => adjust(p, { gain: p.gain / 1.25 })), loud = btn('Louder', 'louder', () => adjust(p, { gain: p.gain * 1.25 })); short.disabled = p.bars <= 2; soft.disabled = p.gain <= 0.41; loud.disabled = p.gain >= 1.59; three.append(short, soft, loud); if (playing || isIn) c.append(three);
    c.append(isIn ? btn('It is in the song. Take it out', 'out', () => takeOut(id), 'on') : btn('Put it in the song', 'put', () => put(p), 'primary big')); return c;
  }
  function paint() {
    const list = parts.slice(from, from + SHOW), box = $('cards'); box.textContent = ''; for (const p of list) box.append(card(p));
    $('lead').textContent = list.length ? 'These stood out from what you played. Hear one in its song, then keep it or leave it.' : jams.length ? 'Nothing stood out yet. Play a short idea over a song, leave a gap, then play it again.' : 'Play over a song in the Mixer. Your notes are kept by themselves, and the good parts show up here.';
    $('more').hidden = parts.length <= SHOW; $('copy').hidden = !jams.length;
    const mine = J.placed(), rows = $('inSongs'); $('inBox').hidden = !mine.length; rows.textContent = '';
    for (const x of mine) { const r = el('div', 'inrow'); r.append(el('span', 'grow', J.songOf(x.code).name + ', your ' + NAME[x.layer]), btn('Get a link', 'link', () => send(x.code)), btn('Take it out', 'out', () => takeOut(x.id))); rows.append(r); }
  }
  // The line that runs over the picture while your bars are playing.
  function run() {
    requestAnimationFrame(run); if (!on || !lastBar || !PA.get()) return; const line = document.querySelector('.card.playing .line'); if (!line) return;
    const st = PA.get().player.state, sec = st.A.sections.find((x) => x.name === on.p.home), at0 = J.spots(on.p).filter((y) => y.part === on.p.home && y.bar <= lastBar.bar - sec.start).pop(), bar = at0 ? lastBar.bar - sec.start - at0.bar : -9, x = bar * 16 + (PA.get().ctx.currentTime - lastBar.t) / (15 / st.bpm), at = x >= 0 && x <= on.p.bars * 16 ? x : -1; line.setAttribute('x1', at); line.setAttribute('x2', at);
  }

  $('more').addEventListener('click', () => { from += SHOW; if (from >= parts.length) from = 0; if (on) stop(); else paint(); scrollTo(0, 0); });
  $('copy').addEventListener('click', async () => { const text = J.text(jams.slice(-6)), out = $('copyOut'); let ok = false; try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; } out.hidden = ok; out.value = text; if (!ok) { out.focus(); out.select(); } say(ok ? 'Copied. Paste it into Claude.' : 'Your browser blocked copying. The text is selected below: copy it by hand.'); });
  addEventListener('storage', (e) => { if (on || (e.key !== null && ![J.KEY, J.PLACED, T.KEY].includes(e.key))) return; find(); paint(); });      // you are still playing in the Mixer, in another window
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && on) stop(); });
  window.JamRoom = { get parts() { return parts; }, get on() { return on; }, find, paint };       // for the checks
  find(); paint(); requestAnimationFrame(run);
})();
