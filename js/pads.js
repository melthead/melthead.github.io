// pads.js — the touch-playing surface: chord pads and a zoom piano, for the Piano tab of the phone app.
//
// Why it exists: on a phone there is no room for a real keyboard, and a hobby pianist thinks in chords.
// So one finger plays a whole chord, and the surface always offers a good next chord:
//   Row 1, "In this key":  the seven chords that fit the song the band is playing. None can clash.
//   Row 2, "Where next":   six chords next door to the one you just played. Tap one and it becomes the new
//                          centre, so step by step you can reach any chord, always by a smooth move.
// A chord from outside the key would clash with the band, so the first one switches on "You lead": the band
// drops to drums only until you tap "Band leads".
// The second view, "Keys", is a piano you can zoom from 5 big keys to 22 small ones.
//
// It makes no sound itself. Every note and every mute goes through PhoneAudio (js/phone-audio.js), and all the
// chord maths comes from Chords (js/chords.js).
//
//   const pads = Pads.mount(el, {
//     getHarmony() { return { key, mode, chordDeg, playing }; },   // what the band is on right now
//     onNeedStart() { ... },      // a pad was touched before the sound was started: the page shows its Start button
//     onLead(on) { ... },         // "You lead" was switched on or off
//   });
//   pads.refresh()                repaint now (the page calls it after loading a song or pressing Stop)
//   pads.setView('chords'|'keys')
//   pads.lead()                   true while "You lead" is on
//   pads.setLead(on)              switch "You lead" on or off (the page lifts it when you leave the piano, so the
//                                 band is never left on drums where no button says why)
//   pads.releaseAll()             let go of every held note (the page calls it when it changes tab)
//   pads.state()                  { view, lead, now, centre, low, whites, stay, fingers } for the checks
//   pads.destroy()
//
// A held note is also let go by itself when the page is hidden or loses focus (a call, the lock screen, another
// app): the finger's "up" never arrives then, and the note would ring until you came back.
//
// The page may set the CSS variable --pads-bleed on `el` (say 16px) to let the piano keys run out to the
// screen edges through the page's side margins: on a 360 px phone that is what makes 8 keys 45 px wide.
(function (global) {
  'use strict';
  const DRUMS = ['kick', 'drums', 'clap', 'shaker', 'hats'];           // what keeps playing in "You lead": no notes, so nothing can clash
  const ALL_LAYERS = ['kick', 'drums', 'clap', 'shaker', 'hats', 'bass', 'strings', 'pluck', 'guitar', 'sax', 'bells', 'keys'];
  const IS_BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0], WHITE_NAMES = { 0: 'C', 2: 'D', 4: 'E', 5: 'F', 7: 'G', 9: 'A', 11: 'B' };
  const PIANO_LOW = 36, PIANO_HIGH = 96;                               // the piano scrolls from C2 to C7
  const MIN_WHITES = 5, MAX_WHITES = 22;
  const ARROW = (dir) => '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="' + (dir < 0 ? 'M16 4 6 12l10 8z' : 'M8 4l10 8-10 8z') + '" fill="currentColor"/></svg>';

  function mount(el, opts) {
    opts = opts || {};
    const A = global.PhoneAudio, Ch = global.Chords;
    let dead = false, view = 'chords', lead = false, dirty = false;
    let last = null;              // the chord you played last (null until you play, and again after "Band leads")
    let prevVoicing = null;       // where its notes sat, so the next chord can sit as close as possible
    let row1 = [], row2 = [];     // the chords the pads show right now: a press plays exactly what is printed on the pad
    let heard = { key: 0, mode: 'minor', chordDeg: 0, playing: false };   // the band's harmony as last reported
    const fingers = new Map();    // finger id -> { notes, pad } on the chord pads
    const keyFingers = new Map(); // finger id -> note on the piano
    const z = { low: 60, whites: 8, stay: true };
    let repeat = null;            // the timer of an arrow button that is being held

    el.innerHTML =
      '<div class="pads-root" data-view="chords">' +
        '<div class="pads-top"><div class="pads-seg" role="group" aria-label="How to play">' +
          '<button type="button" data-view="chords" aria-pressed="true">Chords</button><button type="button" data-view="keys" aria-pressed="false">Keys</button></div>' +
        '<div class="pads-status"><span class="pads-status-text" aria-live="polite"></span><button type="button" class="pads-leadbtn"></button></div></div>' +
        '<div class="pads-view pads-chords">' +
          '<div class="pads-head"><span class="label">In this key</span><span class="pads-sub pads-keyname"></span></div>' +
          '<div class="pads-grid pads-row1">' +
            [0, 1, 2, 3, 4, 5, 6].map((i) => '<button type="button" class="pads-pad" data-row="1" data-i="' + i + '"><span class="pads-n">' + (i + 1) + '</span><span class="pads-nm"></span></button>').join('') +
            '<div class="pads-nowcell"><span class="pads-now-l">You are on</span><span class="pads-now"></span></div>' +
          '</div>' +
          '<div class="pads-head"><span class="label">Where next</span><span class="pads-sub pads-from"></span></div>' +
          '<div class="pads-grid pads-row2">' +
            [0, 1, 2, 3, 4, 5].map((i) => '<button type="button" class="pads-pad" data-row="2" data-i="' + i + '"><span class="pads-nm"></span><span class="pads-why"></span></button>').join('') +
          '</div>' +
          '<div class="hint pads-hint">Top of a pad is loud, bottom is soft. Hold several at once. Dashed pads leave the key.</div>' +
        '</div>' +
        '<div class="pads-view pads-keys">' +
          '<div class="pads-zoom">' +
            '<button type="button" class="pads-zb" data-z="left" aria-label="Lower notes">' + ARROW(-1) + '</button>' +
            '<button type="button" class="pads-zb" data-z="out" aria-label="More, smaller keys">&minus;</button>' +
            '<div class="pads-zlabel"></div>' +
            '<button type="button" class="pads-zb" data-z="in" aria-label="Fewer, bigger keys">+</button>' +
            '<button type="button" class="pads-zb" data-z="right" aria-label="Higher notes">' + ARROW(1) + '</button>' +
          '</div>' +
          '<div class="pads-kb"></div>' +
          '<div class="pads-foot"><button type="button" class="pill pads-stay on" aria-pressed="true">Stay in key</button>' +
            '<span class="hint pads-hint pads-khint"></span></div>' +
        '</div>' +
      '</div>';
    const root = el.firstChild, $ = (sel) => root.querySelector(sel), $$ = (sel) => Array.from(root.querySelectorAll(sel));
    const pads1 = $$('.pads-row1 .pads-pad'), pads2 = $$('.pads-row2 .pads-pad'), kb = $('.pads-kb');

    // ---------- what the band is doing ----------
    function harmony() {
      let h = null;
      try { h = opts.getHarmony ? opts.getHarmony() : null; } catch (e) { h = null; }
      if (h && h.key !== undefined && h.key !== null) heard = { key: ((h.key % 12) + 12) % 12, mode: Ch.SCALES[h.mode] ? h.mode : 'minor', chordDeg: ((h.chordDeg | 0) % 7 + 7) % 7, playing: !!h.playing };
      return heard;
    }
    const bandChord = (h) => Ch.inKey(h.key, h.mode)[h.chordDeg].chord;

    // ---------- painting ----------
    // The rule that matters: nothing may change under a finger. While any finger is on a pad, only the glow
    // moves; names and the "Where next" row wait until the last finger lifts.
    function paint() {
      if (dead) return;
      const h = harmony();
      if (fingers.size) { dirty = true; paintGlow(h); paintKeys(h); return; }
      dirty = false;
      const inKey = Ch.inKey(h.key, h.mode);
      row1 = inKey.map((x) => x.chord);
      inKey.forEach((x, i) => { pads1[i].querySelector('.pads-nm').textContent = x.name; pads1[i].classList.toggle('pads-dim', x.dim); });
      const centre = last || bandChord(h);
      row2 = Ch.related(centre);
      row2.forEach((x, i) => {
        pads2[i].querySelector('.pads-nm').textContent = Ch.name(x.chord, h.key, h.mode);
        pads2[i].querySelector('.pads-why').textContent = x.label;
        pads2[i].classList.toggle('pads-out', !Ch.fits(x.chord, h.key, h.mode));
        pads2[i].dataset.relation = x.relation;
      });
      $('.pads-keyname').textContent = Ch.keyName(h.key, h.mode);
      $('.pads-from').innerHTML = (last ? 'from ' : 'from the band’s chord, ') + '<b>' + Ch.name(centre, h.key, h.mode) + '</b>';
      paintNow(h); paintGlow(h); paintStatus(); paintKeys(h);
    }
    function paintNow(h) { $('.pads-now').textContent = last ? Ch.name(last, h.key, h.mode) : '–'; root.classList.toggle('pads-has-now', !!last); }
    function paintGlow(h) {
      const glow = h.playing && !lead;                                 // in "You lead" the band plays no chords, so nothing glows
      pads1.forEach((p, i) => {
        p.classList.toggle('pads-band', glow && i === h.chordDeg);
        p.classList.toggle('pads-here', !!last && !!row1[i] && Ch.same(row1[i], last));
      });
    }
    function paintStatus() {
      root.classList.toggle('pads-lead', lead);
      $('.pads-status-text').innerHTML = lead ? '<b>You lead:</b> drums only' : 'Playing with the band';
      $('.pads-leadbtn').textContent = lead ? 'Band leads' : 'You lead';
    }

    // ---------- "You lead" ----------
    function setLead(on) {
      on = !!on;
      if (dead || lead === on) return;
      lead = on;
      const layers = (global.Band && global.Band.LAYERS) || ALL_LAYERS;
      A.setMute('lead', on ? layers.filter((l) => DRUMS.indexOf(l) < 0) : null);
      if (!on) last = null;                                            // back with the band: "Where next" follows the band's chord again
      paintStatus();
      if (!on) paint(); else paintGlow(heard);
      if (opts.onLead) opts.onLead(on);
    }
    $('.pads-leadbtn').addEventListener('click', () => setLead(!lead));

    // ---------- chord pads ----------
    // A phone screen cannot feel how hard it is pressed. Where the finger lands stands in for it: the top of a
    // pad is loud (1.0), the bottom is soft (0.45).
    function padLoudness(pad, e) {
      const r = pad.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
      return 1 - 0.55 * f;
    }
    function padDown(pad, e) {
      if (e.button > 0 || fingers.has(e.pointerId)) return;
      e.preventDefault();
      if (!A.started()) { if (opts.onNeedStart) opts.onNeedStart(); return; }
      const item = pad.dataset.row === '1' ? row1[+pad.dataset.i] : (row2[+pad.dataset.i] || {}).chord;
      if (!item) return;
      try { pad.setPointerCapture(e.pointerId); } catch (err) { /* a made-up finger in a test: fine */ }
      const h = harmony(), vel = padLoudness(pad, e);
      const notes = Ch.voice(item, prevVoicing);
      prevVoicing = notes; last = item;
      for (const m of notes) A.noteOn(m, vel);
      fingers.set(e.pointerId, { notes, pad });
      pad.classList.add('pads-down'); pad.style.setProperty('--vel', vel.toFixed(2));
      if (!lead && !Ch.fits(item, h.key, h.mode)) setLead(true);       // an outside chord: the band steps back before it can clash
      dirty = true; paintNow(h); paintGlow(h);
    }
    function padUp(e) {
      const f = fingers.get(e.pointerId); if (!f) return;
      fingers.delete(e.pointerId);
      for (const m of f.notes) A.noteOff(m);
      let stillDown = false; fingers.forEach((o) => { if (o.pad === f.pad) stillDown = true; });
      if (!stillDown) f.pad.classList.remove('pads-down');
      if (!fingers.size && dirty) paint();                             // the last finger is off: now "Where next" may re-centre
    }
    for (const pad of pads1.concat(pads2)) {
      pad.addEventListener('pointerdown', (e) => padDown(pad, e));
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(t, padUp);
    }
    function releaseAll() {
      if (dead) return;
      const had = fingers.size;
      fingers.forEach((f) => { for (const m of f.notes) A.noteOff(m); f.pad.classList.remove('pads-down'); }); fingers.clear();
      keyFingers.forEach((k) => A.noteOff(k.midi)); keyFingers.clear();
      for (const k of $$('.pads-kb .pads-on')) k.classList.remove('pads-on');
      if (had && dirty) paint();                                       // no finger is left: "Where next" may re-centre now
    }
    // The page went away under a finger (a call, the lock screen, a swipe to another app): the "finger up" message
    // is never sent, so let go of everything here. The arrow buttons stop repeating for the same reason.
    const onHidden = () => { if (document.visibilityState === 'hidden') { releaseAll(); stopRepeat(); } };
    const onBlur = () => { releaseAll(); stopRepeat(); };
    document.addEventListener('visibilitychange', onHidden);
    global.addEventListener('blur', onBlur);
    global.addEventListener('pagehide', onBlur);

    // ---------- zoom piano ----------
    const whitesFrom = (low, n) => { const out = []; for (let m = low; out.length < n; m++) if (!IS_BLACK[m % 12]) out.push(m); return out; };
    const stepWhite = (m, dir) => { do m += dir; while (IS_BLACK[((m % 12) + 12) % 12]); return m; };
    function clampZoom() {
      z.whites = Math.max(MIN_WHITES, Math.min(MAX_WHITES, z.whites));
      if (IS_BLACK[z.low % 12]) z.low--;
      z.low = Math.max(PIANO_LOW, z.low);
      while (whitesFrom(z.low, z.whites).pop() > PIANO_HIGH) z.low = stepWhite(z.low, -1);   // never scroll past the top note
    }
    const noteLabel = (m) => WHITE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
    function drawKeys() {
      clampZoom();
      keyFingers.forEach((k) => A.noteOff(k.midi)); keyFingers.clear();    // the keys are about to move: let go of any held note
      const whites = whitesFrom(z.low, z.whites), w = 100 / whites.length, named = z.whites <= 15;
      let html = '';
      whites.forEach((m, i) => {
        html += '<div class="pads-wk" data-m="' + m + '" style="left:' + (i * w) + '%;width:' + w + '%">' + (named ? '<span>' + (m % 12 === 0 ? noteLabel(m) : WHITE_NAMES[m % 12]) + '</span>' : '') + '</div>';
        if (i < whites.length - 1 && IS_BLACK[(m + 1) % 12]) html += '<div class="pads-bk" data-m="' + (m + 1) + '" style="left:' + ((i + 1) * w - w * 0.31) + '%;width:' + (w * 0.62) + '%"></div>';
      });
      kb.innerHTML = html;
      $('.pads-zlabel').innerHTML = '<b>' + noteLabel(whites[0]) + ' to ' + noteLabel(whites[whites.length - 1]) + '</b><span>' + z.whites + ' keys</span>';
      $('[data-z="out"]').disabled = z.whites >= MAX_WHITES; $('[data-z="in"]').disabled = z.whites <= MIN_WHITES;
      $('[data-z="left"]').disabled = z.low <= PIANO_LOW; $('[data-z="right"]').disabled = whites[whites.length - 1] >= PIANO_HIGH;
      paintKeys(heard);
    }
    function paintKeys(h) {
      if (view !== 'keys') return;
      const sc = Ch.scale(h.key, h.mode), band = bandTones(h);
      for (const k of $$('.pads-kb [data-m]')) { const pc = +k.dataset.m % 12; k.classList.toggle('pads-fit', sc.indexOf(pc) >= 0); k.classList.toggle('pads-chd', band.indexOf(pc) >= 0); }
      $('.pads-khint').textContent = 'Grey keys are outside ' + Ch.keyName(h.key, h.mode) + '. Gold is the band’s chord. Low on a key is loud.';
    }
    // The band plays four-note chords (the three of the pad plus a seventh): all four are safe landing notes.
    function bandTones(h) { if (!h.playing || lead) return []; const sc = Ch.scale(h.key, h.mode); return [0, 2, 4, 6].map((n) => sc[(h.chordDeg + n) % 7]); }
    // "Stay in key": an outside key plays its neighbour instead. Both neighbours are always in the key, so
    // prefer one that belongs to the band's chord, else the lower one.
    function resolve(m) {
      const h = heard, sc = Ch.scale(h.key, h.mode), fit = (n) => sc.indexOf(((n % 12) + 12) % 12) >= 0;
      if (!z.stay || fit(m)) return m;
      const band = bandTones(h), opts2 = [m - 1, m + 1].filter(fit);
      const chordTone = opts2.filter((n) => band.indexOf(n % 12) >= 0);
      return chordTone.length ? chordTone[0] : (opts2.length ? opts2[0] : m);
    }
    function keyAt(e) { const t = document.elementFromPoint(e.clientX, e.clientY); return t && kb.contains(t) ? (t.closest ? t.closest('[data-m]') : null) : null; }
    // On a real piano a key is a lever: pressing near its front edge gives the most force. Same here:
    // low on the key is loud (1.0), up near the top is soft (0.5).
    function keyLoudness(keyEl, e) { const r = keyEl.getBoundingClientRect(); return 0.5 + 0.5 * Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height))); }
    const keyEl = (m) => kb.querySelector('[data-m="' + m + '"]');
    function lightKey(m, on) {
      let n = 0; keyFingers.forEach((k) => { if (k.midi === m) n++; });
      const k = keyEl(m); if (k) k.classList.toggle('pads-on', on || n > 0);
    }
    function keyOn(id, k, e) {
      const midi = resolve(+k.dataset.m), was = keyFingers.get(id);
      if (was && was.midi === midi) { was.touched = +k.dataset.m; return; }   // sliding onto a key that plays the same note: do not strike it twice
      if (was) keyOff(id);
      A.noteOn(midi, keyLoudness(k, e)); keyFingers.set(id, { midi, touched: +k.dataset.m }); lightKey(midi, true);
    }
    function keyOff(id) { const was = keyFingers.get(id); if (!was) return; keyFingers.delete(id); A.noteOff(was.midi); lightKey(was.midi, false); }
    kb.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      const k = keyAt(e); if (!k) return;
      e.preventDefault();
      if (!A.started()) { if (opts.onNeedStart) opts.onNeedStart(); return; }
      harmony();
      try { kb.setPointerCapture(e.pointerId); } catch (err) { /* a made-up finger in a test */ }
      keyOn(e.pointerId, k, e);
    });
    kb.addEventListener('pointermove', (e) => {                        // slide across the keys to glide
      const was = keyFingers.get(e.pointerId); if (!was) return;
      const k = keyAt(e); if (k && +k.dataset.m !== was.touched) keyOn(e.pointerId, k, e);
    });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) kb.addEventListener(t, (e) => keyOff(e.pointerId));

    function zoomStep(what) {
      if (what === 'left') z.low = stepWhite(z.low, -1);
      if (what === 'right') z.low = stepWhite(z.low, 1);
      if (what === 'in') z.whites--;
      if (what === 'out') z.whites++;
      drawKeys();
    }
    // Arrows repeat while held, so crossing the keyboard is one long press and not twenty taps.
    function stopRepeat() { clearTimeout(repeat); clearInterval(repeat); repeat = null; }
    for (const b of $$('.pads-zb')) {
      const what = b.dataset.z, repeats = what === 'left' || what === 'right';
      b.addEventListener('pointerdown', (e) => {
        if (e.button > 0 || b.disabled) return;
        e.preventDefault(); stopRepeat(); zoomStep(what);
        if (repeats) repeat = setTimeout(() => { repeat = setInterval(() => { if (b.disabled) stopRepeat(); else zoomStep(what); }, 110); }, 420);
      });
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, stopRepeat);
      b.addEventListener('click', (e) => { if (e.detail === 0) zoomStep(what); });    // a keyboard press (no finger): still works
    }
    $('.pads-stay').addEventListener('click', () => {
      z.stay = !z.stay; const b = $('.pads-stay'); b.classList.toggle('on', z.stay); b.setAttribute('aria-pressed', String(z.stay));
    });

    // ---------- the Chords | Keys switch ----------
    function setView(v) {
      if (v !== 'chords' && v !== 'keys') return;
      releaseAll(); stopRepeat();
      view = v; root.dataset.view = v;
      for (const b of $$('.pads-seg button')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
      if (v === 'keys') drawKeys();
      paint();
    }
    for (const b of $$('.pads-seg button')) b.addEventListener('click', () => setView(b.dataset.view));

    // A finger resting on a pad must not open a menu, select text or start a drag.
    for (const t of ['contextmenu', 'selectstart', 'dragstart']) root.addEventListener(t, (e) => e.preventDefault());

    // The band tells every listener when a new bar starts; that is when its chord may have changed.
    A.on((e) => { if (!dead && e && (e.type === 'bar' || e.type === 'song')) paint(); });

    paint();
    return {
      refresh: paint, setView, setLead, releaseAll,
      lead: () => lead,
      state: () => ({ view, lead, now: last, centre: last || bandChord(heard), low: z.low, whites: z.whites, stay: z.stay, fingers: fingers.size + keyFingers.size }),
      destroy() {
        if (dead) return; releaseAll(); stopRepeat(); if (lead) setLead(false); dead = true; el.innerHTML = '';
        document.removeEventListener('visibilitychange', onHidden); global.removeEventListener('blur', onBlur); global.removeEventListener('pagehide', onBlur);
      },
    };
  }

  global.Pads = { mount, DRUMS };
})(window);
