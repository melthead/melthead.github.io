// song-beat.js — the Beat view of the Song Room (songs.html): see a song's drums and bass as squares, and change them.
//
// Seven rows, sixteen squares: one bar, four squares to a beat. Gold = as made, a dim gold = only in some bars, blue = you
// added it, a cross = you took it out. Pressing a square adds or takes out that hit in every bar, and pressing on brings
// the song's own back. It is saved as part of "My version" (js/song-tweaks.js, `grid`), so Undo, Start over, Copy for
// Claude and the phone app's Auto DJ all know it. This file draws and passes presses on; it changes no music itself.
//
//   const beat = SongBeat.create({ room, box, hear(code), where() });
//     room = window.SongRoom · box = where to draw · hear = start the song if it is not playing
//     where() -> { code, section, t, bpm, now, playing }     what is playing: the bar's start and "now" in engine seconds
//   beat.show(true / false)      beat.paint()   after any change
(function (global) {
  'use strict';
  const SOMETIMES = 0.2;                         // a hit in fewer bars than this is not shown (one bar in eight)
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

  function create({ room: R, box, hear, where }) {
    const T = global.SongTweaks, cells = {}, names = {}, heads = [];
    let on = false, at = -1, raf = 0, seenKey = '', made = null;

    // ---------- the screen ----------
    const bar = make('div', 'row'), title = make('div', 'grow bt-title'), undo = make('button', 'pill', 'Undo'), back = make('button', 'pill', 'Beat as made');
    undo.type = back.type = 'button'; undo.dataset.control = 'beat-undo'; back.dataset.control = 'beat-reset'; bar.append(title, undo, back);
    const wrap = make('div', 'bt-wrap'), grid = make('div', 'bt-grid'); wrap.appendChild(grid);
    const key = make('div', 'bt-key'); for (const [c, t] of [['made', 'as made'], ['some', 'in some bars'], ['added', 'you added'], ['gone', 'you took out']]) { const s = make('span'); s.append(make('i', 'bt-sq ' + c), document.createTextNode(t)); key.appendChild(s); }
    const note = make('span', 'bt-note'); key.appendChild(note);
    box.append(bar, wrap, key);
    grid.appendChild(make('span'));
    for (let s = 0; s < 16; s++) { const h = make('span', 'bt-head', s % 4 ? '·' : String(s / 4 + 1)); heads.push(h); grid.appendChild(h); }
    for (const r of T.GRID) {
      names[r.id] = make('span', 'bt-name', r.label); grid.appendChild(names[r.id]); cells[r.id] = [];
      for (let s = 0; s < 16; s++) { const b = make('button', 'bt-sq'); b.type = 'button'; b.dataset.row = r.id; b.dataset.step = s; if (s % 4 === 0) b.classList.add('beat'); b.addEventListener('click', () => press(r, s)); cells[r.id].push(b); grid.appendChild(b); }
    }

    // ---------- changing ----------
    const mineOf = (c) => { const t = R.tweakOf(c); return t.mine ? t.grid : {}; };
    // A press goes round: the song's own -> the other way -> back. A hit that is only in some bars has one stop more: every bar.
    function next(share, change) {
      if (change === undefined) return share >= SOMETIMES ? 0 : 1;
      return change === 0 && share >= SOMETIMES && share < 0.9 ? 1 : undefined;
    }
    function press(r, s) { const w = where(); R.tune.step(w.code, r.id, s, next(made ? made[r.id][s] : 0, (mineOf(w.code)[r.id] || {})[s])); hear(w.code); paint(); }
    undo.addEventListener('click', () => { R.undo(where().code); paint(); });
    back.addEventListener('click', () => { R.tune.beatAsMade(where().code); paint(); });

    // ---------- painting ----------
    function paint() {
      if (!on) return;
      const w = where(), song = R.songOf(w.code), t = R.tweakOf(w.code), g = mineOf(w.code), sec = song.sections.find((x) => x.name === w.section) || song.sections[2];
      const k = [w.code, sec.name, t.mine, JSON.stringify(t.beats)].join('|'); if (k !== seenKey) { seenKey = k; made = T.gridOf(song, t, sec.name); }
      const head = song.name + ' · ' + sec.name; if (title.textContent !== head) title.textContent = head;
      undo.disabled = !R.canUndo(w.code); back.disabled = !Object.keys(t.grid).length;
      const quiet = [];
      for (const r of T.GRID) {
        const off = t.mine && t.off[r.layer], rests = !off && (!(sec.levels[r.layer] > 0) || T.gridRests(r, sec));
        names[r.id].textContent = r.label; names[r.id].classList.toggle('rest', !!(off || rests)); if (off || rests) quiet.push(r.label + (off ? ' is off' : ' rests here'));
        cells[r.id].forEach((b, s) => {
          const share = made[r.id][s], c = (g[r.id] || {})[s], is = c === 1 ? 'added' : c === 0 ? 'gone' : share >= 0.9 ? 'made' : share >= SOMETIMES ? 'some' : '';
          if (b.dataset.is === is && b.dataset.rest === String(!!(off || rests))) return;
          for (const x of ['made', 'some', 'added', 'gone']) b.classList.toggle(x, x === is); b.classList.toggle('rest', !!(off || rests)); b.dataset.is = is; b.dataset.rest = String(!!(off || rests));
          b.setAttribute('aria-label', r.label + ', beat ' + (Math.floor(s / 4) + 1) + ' square ' + (s % 4 + 1) + ': ' + ({ made: 'plays', some: 'plays in some bars', added: 'added by you', gone: 'taken out by you' }[is] || 'empty'));
          b.setAttribute('aria-pressed', String(!!is && is !== 'gone'));
        });
      }
      const say = quiet.length ? quiet.join(', ') + '. Try the Groove or the Drop.' : 'Changes land on the next bar.'; if (note.textContent !== say) note.textContent = say;
    }
    // The light that runs along with the music.
    function light(s) { if (s === at) return; for (const [i, yes] of [[at, false], [s, true]]) if (i >= 0) { heads[i].classList.toggle('now', yes); for (const id in cells) cells[id][i].classList.toggle('now', yes); } at = s; }
    function run() { if (!on) return; const w = where(); light(w.playing && w.t !== null ? Math.max(0, Math.min(15, Math.floor((w.now - w.t) / (15 / w.bpm)))) : -1); raf = requestAnimationFrame(run); }

    return { paint, show(yes) { on = !!yes; box.hidden = !on; cancelAnimationFrame(raf); if (on) { seenKey = ''; paint(); run(); } else light(-1); }, get step() { return at; } };
  }
  global.SongBeat = { create };
})(window);
