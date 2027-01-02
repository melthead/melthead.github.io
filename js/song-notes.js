// song-notes.js — the Notes view of the Song Room (songs.html): see what any tuned instrument plays, and change it.
//
// Pick an instrument, pick a bar. Left to right is the bar's 16 squares, up and down are the piano keys of the song's key,
// so nothing you put in can be out of tune. Press an empty square: a new note. Press a note: it is selected (white ring), and
// the buttons move it, make it longer or louder, or take it out. With a note selected, a key on your MIDI keyboard moves it there.
// Its volume, tone and space are here too: the same settings as in the song's list of instruments.
// Gold = as made, blue = yours. All of it is kept by js/song-tweaks.js (`notes`); this file only draws and passes presses on.
//
//   const notes = SongNotes.create({ room, box, picker, hear(code), where(), giveBack(layer), loop(on, code, section) });
//     where() -> as for SongBeat · giveBack = if your keys have taken this instrument over, the song gets it back (true if it did)
//     loop = play one part round and round, so a change comes by every few bars
//   notes.show(on) · notes.paint() · notes.key(midi) -> true when the key went into the selected note · notes.pick(id)
(function (global) {
  'use strict';
  const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'], nameOf = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

  function create({ room: R, box, picker, hear, where, giveBack, loop }) {
    const T = global.SongTweaks;
    let on = false, id = 'sax', pinned = null, sel = null, repeat = true, looping = false, news = '', raf = 0, at = -1, sig = '', rowKeys = [], cells = [], lastPick = '';
    const btn = (text, control, fn, cls) => { const b = make('button', cls || 'pill', text); b.type = 'button'; b.dataset.control = control; b.addEventListener('click', fn); return b; };

    // ---------- the screen ----------
    const chips = {}; for (const d of T.TUNED) picker.appendChild(chips[d.id] = btn(d.label, 'notes-inst', () => pick(d.id)));
    const top = make('div', 'row nt-top'), rounds = make('div', 'nt-bars'), bars = make('div', 'nt-bars'), follow = btn('Follow', 'notes-follow', () => { pinned = null; sel = null; news = ''; paint(); });
    const loopB = btn('Loop part', 'notes-loop', () => { const want = !looping, p = place(); loop(want, p.code, p.part); looping = want; paint(); });
    const undo = btn('Undo', 'notes-undo', () => { sel = null; news = ''; R.undo(where().code); paint(); }), back = btn('Part as made', 'notes-reset', () => { const p = place(); sel = null; news = ''; R.tune.notesAsMade(p.code, id, p.part); paint(); });
    follow.title = 'Show the bar that is playing'; loopB.title = 'Play this part round and round'; back.title = 'Take back every change to this instrument in this part';
    top.append(rounds, bars, follow, make('span', 'grow'), loopB, undo, back);
    const mid = make('div', 'row nt-mid'), sliders = {};
    for (const [k, label, lo, hi, base] of [['level', 'Volume', 0, 150, 100], ['tone', 'Tone', -100, 100, 0], ['room', 'Space', 0, 200, 100]]) {
      const w = make('label', 'nt-slide', label), r = make('input'); r.type = 'range'; r.min = lo; r.max = hi; r.dataset.control = 'notes-' + k; r.setAttribute('aria-label', label);
      r.addEventListener('input', () => { const c = place().code, v = Math.abs(+r.value - base) < 6 ? base : +r.value; R.tune[k](c, id, v / 100); hear(c); }); w.appendChild(r); sliders[k] = { w, r, base }; mid.appendChild(w);
    }
    const acts = make('div', 'nt-acts'); mid.appendChild(acts);
    const act = {}; for (const [k, text, fn] of [['up', 'Higher', () => move(1)], ['down', 'Lower', () => move(-1)], ['longer', 'Longer', () => size('dur', 1)], ['shorter', 'Shorter', () => size('dur', -1)], ['louder', 'Louder', () => size('vel', 0.12)], ['softer', 'Softer', () => size('vel', -0.12)], ['remove', 'Remove', remove]]) acts.appendChild(act[k] = btn(text, 'note-' + k, fn));
    const rep = make('label', 'nt-rep'), repBox = make('input'); repBox.type = 'checkbox'; repBox.checked = true; repBox.dataset.control = 'notes-repeat'; repBox.addEventListener('change', () => { repeat = repBox.checked; }); rep.append(repBox, document.createTextNode('Repeat in later rounds'));
    const copy = btn('Copy to other parts', 'notes-copy', copyOut);
    const line = make('div', 'hint nt-line'); line.setAttribute('role', 'status');
    const head = make('div', 'nt-grid nt-headrow'), wrap = make('div', 'nt-wrap'), grid = make('div', 'nt-grid'); wrap.appendChild(grid);
    const heads = []; head.appendChild(make('span')); for (let s = 0; s < 16; s++) { const h = make('span', 'bt-head', s % 4 ? '·' : String(s / 4 + 1)); heads.push(h); head.appendChild(h); }
    const foot = make('div', 'row nt-foot'); foot.append(rep, copy, line);
    box.append(top, mid, head, wrap, foot);

    // ---------- where we are ----------
    const d = () => T.TUNED.find((x) => x.id === id);
    // The bar on screen: the one you chose, or the one that is playing.
    function place() { const w = where(), song = R.songOf(w.code); if (pinned && pinned.code !== w.code) { pinned = null; sel = null; } const sec = song.sections.find((x) => x.name === (pinned ? pinned.part : w.section)) || song.sections[2]; return { code: w.code, song, sec, part: sec.name, bar: pinned ? pinned.bar : Math.max(0, Math.min(sec.bars - 1, (w.bar === null ? sec.start : w.bar) - sec.start)) }; }
    const pin = (p) => { pinned = { code: p.code, part: p.part, bar: p.bar }; };
    const listOf = (p) => T.notesIn(p.song, R.tweakOf(p.code), id, p.part, p.bar);
    const chosen = (p, l) => (sel ? l.find((x) => x.step === sel.step && x.n === sel.n) || null : null);

    // ---------- changing ----------
    // Every change writes whole squares; with Repeat, also in the later rounds that play the same thing.
    function write(p, step, events) {
      const spots = [[p.part, p.bar]].concat(repeat ? T.twins(p.song, id, p.part, p.bar, step).filter((to) => T.isFree(R.tweakOf(p.code), id, [p.part, p.bar], to, step)) : []);
      R.tune.notes(p.code, (t) => { for (const [part, bar] of spots) T.setSquare(p.song, t, id, part, bar, step, events); });
      hear(p.code);
    }
    const square = (l, step) => l.filter((x) => x.step === step).sort((a, b) => a.n - b.n).map((x) => x.e);
    function change(fn) {
      const p = place(), l = listOf(p), x = chosen(p, l); if (!x) { news = 'Press a note first.'; paint(); return false; }
      const e = fn(x, p); if (!e) { paint(); return false; }
      write(p, x.step, square(l, x.step).map((y) => (y === x.e ? e : y))); paint(); return true;
    }
    function toKey(key, x, p) {
      const e = T.setTone(p.song, id, p.part, p.bar, x.e, sel.tone, key); if (!e) { news = nameOf(key) + ' is already in this chord.'; return null; }
      news = nameOf(key) + '. Press the note again to let it go.'; return e;
    }
    function move(dir) { change((x, p) => { const rows = T.rowsOf(p.song, id), now = x.tones[sel.tone], next = dir > 0 ? rows.find((r) => r > now) : rows.slice().reverse().find((r) => r < now); if (next === undefined) { news = 'That is as ' + (dir > 0 ? 'high' : 'low') + ' as the ' + d().label.toLowerCase() + ' goes.'; return null; } return toKey(next, x, p); }); }
    function size(f, by) { change((x) => { const v = f === 'dur' ? Math.max(0.5, Math.min(16 - x.step, Math.round((x.dur + by) * 2) / 2)) : Math.max(0.1, Math.min(1.3, x.vel + by)); news = f === 'dur' ? 'Length: ' + v + (v === 1 ? ' square.' : ' squares.') : 'Loudness: ' + Math.round(v * 100) + '%.'; return Object.assign({}, x.e, { [f]: v }); }); }
    function remove() {
      const p = place(), l = listOf(p), x = chosen(p, l); if (!x) { news = 'Press a note first.'; paint(); return; }
      const e = JSON.parse(JSON.stringify(x.e)), many = e.cds || e.voicing; if (many && many.length > 1) many.splice(sel.tone, 1);
      const events = square(l, x.step).map((y) => (y === x.e ? (many && x.tones.length > 1 ? e : null) : y)).filter(Boolean);
      sel = null; news = 'Taken out. Undo brings it back.'; write(p, x.step, events); paint();
    }
    function press(row, step) {
      const p = place(), l = listOf(p), key = rowKeys[row]; news = '';
      const hit = l.filter((x) => x.step <= step && x.tones.includes(key) && (x.step === step || step < x.step + (d().dur ? x.dur : 1))).sort((a, b) => b.step - a.step)[0];
      if (hit) { const tone = hit.tones.indexOf(key), same = sel && pinned && sel.step === hit.step && sel.n === hit.n && sel.tone === tone; pin(p); sel = same ? null : { step: hit.step, n: hit.n, tone }; paint(); return; }
      if (T.noteRests(p.song, id, p.sec, p.bar, step)) { news = id === 'bass' ? 'The bass of the Outro stays as made: the next song mixes in there.' : 'This beat stays empty: the breath before the Drop.'; paint(); return; }
      pin(p); const here = l.filter((x) => x.step === step), chord = here.find((x) => (x.e.cds || x.e.voicing) && !x.e.riff && !x.e.tune);
      if (chord) {                                             // an instrument that plays chords: one more note in this one
        const e = T.setTone(p.song, id, p.part, p.bar, chord.e, chord.tones.length, key); if (!e) { news = 'This chord is full (' + T.MAX_TONES + ' notes).'; paint(); return; }
        sel = { step, n: chord.n, tone: chord.tones.length }; write(p, step, square(l, step).map((y) => (y === chord.e ? e : y)));
      } else {
        const e = T.newNote(p.song, R.tweakOf(p.code), id, p.part, p.bar, step, key); if (!e) { news = 'That note is out of reach here.'; paint(); return; }
        const keep = d().one ? [] : square(l, step); if (keep.length >= T.MAX_EVENTS) { news = 'This square is full.'; paint(); return; }
        sel = { step, n: keep.length, tone: 0 }; write(p, step, keep.concat(e));
      }
      news = nameOf(key) + ' added. Move it with Higher and Lower, or a key on your keyboard.'; paint();
    }
    function copyOut() {
      const p = place(), mine = (R.tweakOf(p.code).notes[id] || {})[p.part]; if (!mine) { news = 'Nothing changed in this part yet.'; paint(); return; }
      let n = 0, left = 0, own = 0; const jobs = [], t0 = R.tweakOf(p.code);
      for (const k of Object.keys(mine)) { const [bar, step] = k.split(':').map(Number), to = T.twins(p.song, id, p.part, bar, step, true); if (!to.length) left++; for (const [part, b] of to) if (T.isFree(t0, id, [p.part, bar], [part, b], step)) jobs.push([part, b, step, mine[k]]); else own++; }
      R.tune.notes(p.code, (t) => { n = 0; for (const [part, b, step, e] of jobs) if (T.setSquare(p.song, t, id, part, b, step, e)) n++; });
      news = n ? 'Copied to ' + n + (n === 1 ? ' place' : ' places') + ' in other parts.' + (left ? ' ' + left + ' of your changes had no matching place.' : '') : own ? 'Nothing copied.' : 'No other part plays the same thing there, so nothing was copied.'; if (own) news += ' ' + own + (own === 1 ? ' place has' : ' places have') + ' other changes of yours, and stayed as they are.'; paint();
    }
    // A key of the MIDI keyboard: into the selected note, or not ours (then it plays as always).
    function key(m) { if (!on || !sel || !pinned) return false; change((x, p) => toKey(T.nearestRow(p.song, id, m), x, p)); return true; }
    function pick(x) { id = x; sel = null; news = ''; sig = ''; if (on) claim(); paint(); }
    // You hear the song's own instrument here, so it must not be quiet because your keys took it over.
    function claim() { if (giveBack(id)) news = 'The song has its ' + d().label.toLowerCase() + ' back, so you hear your changes.'; }

    // ---------- painting ----------
    function build(p, l) {
      const all = T.rowsOf(p.song, id), used = []; for (let b = 0; b < p.sec.bars; b++) for (const x of T.notesIn(p.song, R.tweakOf(p.code), id, p.part, b)) used.push(...x.tones);
      rowKeys = all.concat(used.filter((k) => !all.includes(k))).filter((k, i, a) => a.indexOf(k) === i).sort((a, b) => b - a);
      grid.textContent = ''; cells = []; const home = ((p.song.key % 12) + 12) % 12;
      rowKeys.forEach((k, r) => { const n = make('span', 'nt-name' + (((k % 12) + 12) % 12 === home ? ' home' : ''), nameOf(k)); grid.appendChild(n); cells.push([]); for (let s = 0; s < 16; s++) { const b = make('button', 'nt-sq' + (s % 4 ? '' : ' beat')); b.type = 'button'; b.dataset.key = k; b.dataset.step = s; b.addEventListener('click', () => press(r, s)); cells[r].push(b); grid.appendChild(b); } });
      const seen = (l.length ? l.flatMap((x) => x.tones) : used).sort((a, b) => a - b), mid2 = seen.length ? (seen[0] + seen[seen.length - 1]) / 2 : all[all.length >> 1], r = rowKeys.reduce((a, k, i) => (Math.abs(k - mid2) < Math.abs(rowKeys[a] - mid2) ? i : a), 0);
      const row = cells[r][0]; wrap.scrollTop = row.offsetTop - wrap.clientHeight / 2 + row.offsetHeight / 2;
    }
    function buttons(el, n, first, now, set, label) { el.press = set; const s = n + '|' + first; if (el.dataset.is !== s) { el.dataset.is = s; el.textContent = ''; for (let i = 0; i < n; i++) el.appendChild(btn(label(i), 'notes-bar', () => el.press(i), 'nt-bar')); } [...el.children].forEach((b, i) => { b.classList.toggle('on', i === now); b.setAttribute('aria-pressed', String(i === now)); }); }
    function goTo(bar) { const p = place(); pin({ code: p.code, part: p.part, bar }); sel = null; news = ''; paint(); }
    function paint() {
      if (!on) return;
      const p = place(), t = R.tweakOf(p.code), l = listOf(p), x = chosen(p, l); if (sel && (!x || sel.tone >= x.tones.length)) sel = null;
      for (const k in chips) { chips[k].classList.toggle('gold', k === id); chips[k].setAttribute('aria-pressed', String(k === id)); }
      const round = Math.floor(p.bar / 8); rounds.hidden = p.sec.bars <= 8;
      buttons(rounds, Math.ceil(p.sec.bars / 8), 'r', round, (i) => goTo(i * 8 + p.bar % 8), (i) => ['1st', '2nd', '3rd', '4th'][i]); rounds.setAttribute('aria-label', 'Which round of 8 bars'); buttons(bars, 8, 'b', p.bar % 8, (i) => goTo(round * 8 + i), (i) => String(i + 1)); bars.setAttribute('aria-label', 'Which bar');
      follow.classList.toggle('gold', !pinned); follow.setAttribute('aria-pressed', String(!pinned)); loopB.classList.toggle('gold', looping); loopB.setAttribute('aria-pressed', String(looping)); undo.disabled = !R.canUndo(p.code); back.disabled = !((t.notes[id] || {})[p.part]);
      const low = T.LOW.includes(id); for (const [k, v] of [['level', t.levels[id]], ['tone', t.tones[id]], ['room', t.rooms[id]]]) { const s = sliders[k]; s.w.hidden = low && k !== 'tone'; if (document.activeElement !== s.r) s.r.value = v === undefined ? s.base : Math.round(v * 100); }
      for (const k in act) act[k].classList.toggle('dim', !sel); act.longer.hidden = act.shorter.hidden = !d().dur;
      const s2 = [p.code, id, p.part, T.rowsOf(p.song, id).length].join('|'), fresh = s2 !== sig || l.some((y) => y.tones.some((k) => !rowKeys.includes(k))); if (fresh) { sig = s2; build(p, l); }
      const what = {}; for (const y of l) y.tones.forEach((k, i) => { const len = d().dur ? Math.max(1, Math.round(y.dur)) : 1, r = rowKeys.indexOf(k), is = sel && y.step === sel.step && y.n === sel.n && i === sel.tone; for (let s = y.step; s < Math.min(16, y.step + len); s++) { const c = r + ':' + s; if (s === y.step || !what[c]) what[c] = (s === y.step ? 'start ' : 'hold ') + (y.mine ? 'added' : 'made') + (is ? ' sel' : ''); } });
      cells.forEach((row, r) => row.forEach((b, s) => { const is = what[r + ':' + s] || '', cls = 'nt-sq' + (s % 4 ? '' : ' beat') + (is ? ' ' + is : '') + (s === at ? ' now' : ''); if (b.className !== cls) b.className = cls; const say = nameOf(rowKeys[r]) + ', square ' + (s + 1) + (is.startsWith('start') ? ': a note' + (/added/.test(is) ? ' of yours' : '') : is ? ': held' : ': empty'); if (b.getAttribute('aria-label') !== say) b.setAttribute('aria-label', say); }));
      const off = t.mine && t.off[id], rests = !(p.sec.levels[id] > 0), label = d().label, where2 = p.song.name + ' · ' + p.part + ' · bar ' + (p.bar + 1);
      const text = where2 + '. ' + (off ? label + ' is switched off in this song.' : rests ? label + ' rests in this part. Try another one.' : news || (l.length ? 'Press a note to change it, or an empty square to add one.' : 'Nothing here in this bar. Press a square to add a note.')); if (line.textContent !== text) line.textContent = text;
    }
    function light(s) { if (s === at) return; for (const [i, yes] of [[at, false], [s, true]]) if (i >= 0) { heads[i].classList.toggle('now', yes); for (const r of cells) r[i].classList.toggle('now', yes); } at = s; }
    function run() { if (!on) return; const w = where(), p = place(), here = w.playing && w.t !== null && p.part === w.section && p.bar === w.bar - p.sec.start; light(here ? Math.max(0, Math.min(15, Math.floor((w.now - w.t) / (15 / w.bpm)))) : -1); raf = requestAnimationFrame(run); }

    return {
      paint, pick, key,
      show(yes) { const was = on; on = !!yes; box.hidden = !on; picker.hidden = !on; cancelAnimationFrame(raf); if (on) { sig = ''; if (!was) claim(); paint(); run(); } else { sel = null; light(-1); if (looping) { looping = false; loop(false, where().code); } } },
      stopLoop() { looping = false; }, state: () => ({ id, sel, pinned, repeat, looping, rows: rowKeys.slice() }),
    };
  }
  global.SongNotes = { create, nameOf };
})(window);
