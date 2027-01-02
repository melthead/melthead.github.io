// party-pads.js — the eight big pads of the play-along page: which notes they hold, which ones are gold, and the
// fingers on them. No sound and no audio code: the page is told what was pressed and released.
//
// Why: someone who has never played must not be able to hit a wrong note. So the pads hold only the five notes
// that fit everywhere in the key (the major pentatonic of its relative major), split between two thumbs, and for
// each chord each thumb gets one gold pad, chosen over the whole loop so that the thumbs hardly have to move.
// Carried over from design/party-mockup.html (two fingers, slide, keyboard, screen reader, the resting column).
//
//   PartyPads.safeNotes(key)          key = { pc, mode: 'major'|'minor'|'dorian' } -> 5 notes as 0-11
//   PartyPads.layout(safe, octaves)   -> { left: [4 midi], right: [4 midi] }, low to high; octaves moves them all up or down
//   PartyPads.nearest(midi, fit, chord, taken, low, high)   the note a piano key plays when it must fit (see below)
//   PartyPads.choose(pcs, lay, from)  -> [leftMidi|null, rightMidi|null]: each thumb's chord note nearest `from`
//   PartyPads.choosePath(chords, lay) chords = list of pcs lists, a loop -> one [l, r] per chord
//   PartyPads.create(el, { onPress(midi, id), onRelease(midi, id) })
//       -> { setLayout, setGold, setOpen, beat, releaseAll, lastTouch, heldCount, state }
// It adds no styles. Pads are <button class="pad" data-midi data-side="left|right">, with classes gold, lit,
// resting and down. The page must give them touch-action: none.
(function (global) {
  'use strict';
  const NAMES = ['C', 'C sharp', 'D', 'D sharp', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'A sharp', 'B'];
  const LOWEST = 55;            // the bottom pad is G3 or just above
  const REST_MS = 4000;         // a thumb that has not played this long, while the other has, is resting
  const SIDES = ['left', 'right'];

  function safeNotes(key) {
    const root = key.pc + (key.mode === 'minor' ? 3 : key.mode === 'dorian' ? 10 : 0);
    return [0, 2, 4, 7, 9].map((n) => (((root + n) % 12) + 12) % 12);
  }

  // Eight safe notes going up, dealt left, right, left, right.
  function layout(safe, octaves) {
    const lay = { left: [], right: [] };
    for (let m = LOWEST + 12 * (octaves || 0), n = 0; n < 8 && m < 128; m++) if (safe.includes(m % 12)) lay[SIDES[n++ % 2]].push(m);
    return lay;
  }

  // A piano key that must fit. fit and chord are lists of 0-11: a key in fit plays itself; any other plays the closest note
  // that is, a chord note when two are as close, else the lower. taken = the notes other fingers hold: two fingers never
  // slide onto one note, so a handful of keys stays a handful of notes. A key between low and high stays between them.
  function nearest(midi, fit, chord, taken, low, high) {
    const has = (list, m) => list.includes(((m % 12) + 12) % 12), seen = midi >= low && midi <= high;
    if (!fit.length || has(fit, midi)) return midi;
    for (const free of [true, false]) for (let d = 1; d < 12; d++) {
      const near = [midi - d, midi + d].filter((m) => has(fit, m) && !(free && taken.includes(m)) && (!seen || (m >= low && m <= high)));
      if (near.length) return near.find((m) => has(chord, m)) || near[0];
    }
    return midi;
  }

  // Rows of a column that play a note of the chord.
  const rowsIn = (column, pcs) => column.map((m, i) => (pcs.includes(m % 12) ? i : -1)).filter((i) => i >= 0);
  // The row whose pitch is closest to midi (the lower one on a tie).
  const rowNear = (column, midi) => column.reduce((best, m, i) => (Math.abs(m - midi) < Math.abs(column[best] - midi) ? i : best), 0);

  function choose(pcs, lay, from) {
    return SIDES.map((side, s) => {
      const column = lay[side], rows = rowsIn(column, pcs);
      if (!rows.length) return null;
      const at = from && from[s] !== null && from[s] !== undefined ? rowNear(column, from[s]) : 0;
      return column[rows.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a))];
    });
  }

  // One pad per thumb for every chord, chosen over the whole loop at once (it goes round, so the last change
  // counts too). Moving costs rows squared per thumb, plus 2 when both thumbs must move. Row -1 means that column
  // has no note of the chord: that thumb stays where it was and costs nothing.
  function choosePath(chords, lay) {
    if (!chords.length) return [];
    const options = chords.map((pcs) => {
      const l = rowsIn(lay.left, pcs), r = rowsIn(lay.right, pcs), out = [];
      for (const i of l.length ? l : [-1]) for (const j of r.length ? r : [-1]) out.push([i, j]);
      return out;
    });
    const move = (a, b) => (a < 0 || b < 0 ? 0 : b - a);
    const cost = (a, b) => { const l = move(a[0], b[0]), r = move(a[1], b[1]); return l * l + r * r + (l && r ? 2 : 0); };
    const stay = (was, now) => [now[0] < 0 ? was[0] : now[0], now[1] < 0 ? was[1] : now[1]];
    let best = null;
    for (const first of options[0]) {                    // fix the first pad pair, then cheapest path back to it
      let paths = [{ path: [first], at: first, total: 0 }];
      for (let k = 1; k < options.length; k++) {
        paths = options[k].map((o) => paths
          .map((p) => ({ path: p.path.concat([o]), at: stay(p.at, o), total: p.total + cost(p.at, o) }))
          .reduce((a, b) => (b.total < a.total ? b : a)));
      }
      for (const p of paths) {
        const total = p.total + cost(p.at, first);
        if (!best || total < best.total) best = { path: p.path, total };
      }
    }
    return best.path.map(([i, j]) => [i < 0 ? null : lay.left[i], j < 0 ? null : lay.right[j]]);
  }

  // ---------- the pads on screen ----------
  function create(el, cbs) {
    const doc = el.ownerDocument, win = doc.defaultView;
    const calm = win.matchMedia('(prefers-reduced-motion: reduce)');   // no pulsing for people who ask for that
    const pads = { left: [], right: [] };                // the buttons, low to high
    const held = new Map();                              // pointer id, key name or 'click' -> { pad, midi, side }
    const touched = [-1e9, -1e9];                        // when each column was last touched
    let lay = { left: [], right: [] }, waiting = null, gold = null, open = false, fade = 0;
    let last = -1e9, restTimer = 0, clickTimer = 0, lastKey = -1e9;

    el.innerHTML = '';
    for (let row = 3; row >= 0; row--) {                 // top row first, so low notes sit at the bottom
      for (const side of SIDES) {
        const b = doc.createElement('button');
        b.type = 'button'; b.className = 'pad'; b.dataset.side = side; b.hidden = true;
        el.appendChild(b); pads[side][row] = b;
      }
    }

    function resting() {
      const now = performance.now();
      const fresh = [0, 1].map((s) => now - touched[s] < REST_MS || [...held.values()].some((n) => n.side === s));
      return [0, 1].map((s) => !!gold && !open && !fresh[s] && fresh[1 - s]);
    }
    function paint() {
      const rest = resting();
      SIDES.forEach((side, s) => pads[side].forEach((b) => {
        const midi = +b.dataset.midi, isGold = !!gold && gold[s] === midi, down = [...held.values()].some((n) => n.pad === b);
        b.classList.toggle('gold', isGold);
        b.classList.toggle('lit', open);
        b.classList.toggle('resting', rest[s]);
        b.classList.toggle('down', down);
        const pulse = isGold && !down && !calm.matches ? fade : 0;      // a held pad keeps the page's pressed look
        b.style.filter = pulse ? 'brightness(' + (1 + 0.22 * pulse).toFixed(3) + ')' : '';
        b.style.transform = pulse ? 'scale(' + (1 - 0.025 * pulse).toFixed(4) + ')' : '';
      }));
    }

    function apply(next) {
      lay = { left: next.left.slice(), right: next.right.slice() }; waiting = null;
      SIDES.forEach((side) => pads[side].forEach((b, row) => {
        const midi = lay[side][row];
        b.hidden = midi === undefined; b.dataset.midi = midi;
        b.setAttribute('aria-label', (side === 'left' ? 'Left' : 'Right') + ' pad ' + (row + 1) + ' from the bottom, ' + NAMES[midi % 12]);
      }));
      paint();
    }
    // A new layout never changes a note under a finger: it waits until every pad is let go.
    const settle = () => { if (waiting && !held.size) apply(waiting); else paint(); };

    function touch(side) {
      last = touched[side] = performance.now();
      clearTimeout(restTimer); restTimer = setTimeout(paint, REST_MS + 20);
    }
    function press(id, pad) {
      drop(id);
      const note = { pad, midi: +pad.dataset.midi, side: SIDES.indexOf(pad.dataset.side) };
      held.set(id, note); touch(note.side);
      paint();
      if (cbs.onPress) cbs.onPress(note.midi, id);
    }
    // Let one finger go without applying a waiting layout (a slide presses again straight away).
    function drop(id) {
      const note = held.get(id);
      if (!note) return false;
      held.delete(id); touch(note.side);
      if (cbs.onRelease) cbs.onRelease(note.midi, id);
      return true;
    }
    const lift = (id) => { if (drop(id)) settle(); };
    function releaseAll() { for (const id of [...held.keys()]) drop(id); settle(); }

    // fingers and mouse: two at once, and sliding onto another pad plays it
    const padOf = (node) => { const b = node && node.closest && node.closest('.pad'); return b && el.contains(b) ? b : null; };
    el.addEventListener('pointerdown', (e) => {
      const b = padOf(e.target);
      if (!b || e.button > 0) return;
      e.preventDefault(); press(e.pointerId, b);
    });
    win.addEventListener('pointermove', (e) => {
      const note = held.get(e.pointerId);
      if (!note) return;
      const b = padOf(doc.elementFromPoint(e.clientX, e.clientY));
      if (b && b !== note.pad) press(e.pointerId, b);
    });
    for (const type of ['pointerup', 'pointercancel']) win.addEventListener(type, (e) => lift(e.pointerId));
    win.addEventListener('blur', releaseAll);                    // no stuck notes when the phone switches away
    doc.addEventListener('visibilitychange', releaseAll);
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    // keyboard: hold Enter or Space on a focused pad (kept from the page, where Space may mean something else)
    const isKey = (e) => e.key === 'Enter' || e.key === ' ';
    el.addEventListener('keydown', (e) => {
      const b = padOf(e.target);
      if (!b || !isKey(e)) return;
      e.preventDefault(); e.stopPropagation(); lastKey = performance.now();
      if (!e.repeat) press('kb' + e.code, b);
    });
    el.addEventListener('keyup', (e) => {
      if (!isKey(e) || !held.has('kb' + e.code)) return;
      e.preventDefault(); e.stopPropagation(); lastKey = performance.now(); lift('kb' + e.code);
    });
    el.addEventListener('focusout', () => { for (const id of [...held.keys()]) if (String(id).startsWith('kb')) lift(id); });
    // a screen reader "activates" with a bare click: give it a short note
    el.addEventListener('click', (e) => {
      const b = padOf(e.target);
      if (!b || e.detail !== 0 || performance.now() - lastKey < 500) return;
      press('click', b); clearTimeout(clickTimer); clickTimer = setTimeout(() => lift('click'), 300);
    });

    return {
      setLayout(next) { if (held.size) waiting = next; else apply(next); },
      setGold(pair) { gold = pair ? [pair[0], pair[1]] : null; paint(); },
      setOpen(on) { open = !!on; paint(); },
      beat(frac) { fade = Math.pow(1 - Math.min(1, Math.max(0, frac)), 2); paint(); },     // 1 on the beat, falls away
      releaseAll,
      lastTouch: () => last,
      heldCount: () => held.size,
      state: () => ({ left: lay.left.slice(), right: lay.right.slice(), gold: gold && gold.slice(), open, resting: resting(), held: [...held.values()].map((n) => n.midi) }),
    };
  }

  global.PartyPads = { safeNotes, layout, nearest, choose, choosePath, create };
})(window);
