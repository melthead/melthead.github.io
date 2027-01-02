// minilab-view.js — a picture of the Arturia MiniLab 3 for the Mixer's Tune panel: every slider, dial and pad sits where it sits
// on the real one, says what it does now, and moves when the real one moves (listener, 2026-12-30: "make it look like my damn keyboard").
// Places from Arturia's own product photo: Shift, Hold, Oct and the two strips on the left; the screen over the big dial; dials 1-4
// over 5-8; sliders 1-4 on the right; eight pads in one row; 25 keys from C to C (the page's own piano, put in `keys`).
//
//   const lab = MiniLabView.create(el, { sliders: [cc x 4], dials: [cc x 8], pads: [name x 8], shiftPads: [word x 8],
//                                        move(cc, x), home(cc), pad(n), turn(-1 or 1), click() })
//   lab.paint({ jobs: { cc: { name, say, x, mine, low, high } }, title, line, rec })   x = 0..1; no job = nothing there now
//   lab.touch(cc, text)    the control that just moved lights up, and the little screen says so
//   lab.labels([{ name, small, cls } x 8])   other words on the pads        o.wheelText = the line under the big dial
//   lab.pad(n, on)   lab.keys (where the piano goes)
(function (g) {
  'use strict';
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const clamp = (x) => Math.max(0, Math.min(1, x));
  function create(el, o) {
    const at = {}, timers = {}; el.classList.add('lab'); el.setAttribute('aria-label', 'Your MiniLab 3'); el.setAttribute('role', 'group');
    const left = make('div', 'lab-left'); left.setAttribute('aria-hidden', 'true');
    for (const t of ['Shift', 'Hold', 'Oct −', 'Oct +']) left.append(make('span', 'lab-btn', t));
    for (const [t, w] of [['Bend', 'your notes'], ['Feel', 'your notes']]) { const s = make('span', 'lab-strip'); s.append(make('b', '', t), make('small', '', w)); left.append(s); }

    const mid = make('div', 'lab-mid'), screen = make('div', 'lab-screen'), title = make('b'), line = make('span'); screen.setAttribute('role', 'status'); screen.append(title, line);
    const big = make('button', 'lab-big'), back = make('button', 'lab-turn', '‹'), on = make('button', 'lab-turn', '›'), wheel = make('div', 'lab-wheel');
    back.setAttribute('aria-label', 'Instrument before'); on.setAttribute('aria-label', 'Next instrument'); back.onclick = () => o.turn(-1); on.onclick = () => o.turn(1); big.onclick = () => o.click();
    wheel.append(back, big, on); mid.append(screen, wheel, make('small', '', o.wheelText || 'turn: instrument · click: record'));

    function control(cc, word, dial) {
      const box = make('div', dial ? 'lab-dial' : 'lab-slider'), num = make('small', 'lab-num', word), name = make('b'), say = make('span', 'lab-say'), input = make('input');
      Object.assign(input, { type: 'range', min: 0, max: 100 }); input.addEventListener('input', () => o.move(cc, input.value / 100));
      const body = make('div', 'lab-body'), knob = make('i', 'lab-knob'); knob.setAttribute('aria-hidden', 'true'); body.append(input); if (dial) body.append(knob);
      body.addEventListener('dblclick', () => { if (at[cc].job) o.home(cc); }); body.title = 'Drag it. Double-click puts it back';
      if (dial) {       // drag up or right for more, like a dial in any music app
        let from = null;
        body.addEventListener('pointerdown', (e) => { if (!at[cc].job) return; from = { y: e.clientY, x: e.clientX, v: at[cc].job.x }; body.setPointerCapture(e.pointerId); e.preventDefault(); input.focus(); });
        body.addEventListener('pointermove', (e) => { if (from) o.move(cc, clamp(from.v + (from.y - e.clientY + e.clientX - from.x) / 160)); });
        for (const ev of ['pointerup', 'pointercancel']) body.addEventListener(ev, () => { from = null; });
      }
      box.append(num, body, name, say); at[cc] = { box, num, name, say, input, knob, job: null }; return box;
    }
    const dials = make('div', 'lab-dials'), sliders = make('div', 'lab-sliders'), pads = make('div', 'lab-pads'), keys = make('div', 'lab-keys');
    o.dials.forEach((cc, i) => dials.append(control(cc, 'Dial ' + (i + 1), true)));
    o.sliders.forEach((cc, i) => sliders.append(control(cc, 'Slider ' + (i + 1), false)));
    const padEls = o.pads.map((name, n) => {
      const b = make('button', 'lab-pad'); b.append(make('b', '', name), make('small', '', o.shiftPads[n] ? 'Shift: ' + o.shiftPads[n] : ''));
      b.addEventListener('pointerdown', () => o.pad(n)); b.addEventListener('click', (e) => { if (e.detail === 0) o.pad(n); }); pads.append(b); return b;
    });
    el.append(left, mid, dials, sliders, pads, keys);

    return {
      keys,
      paint(s) {
        title.textContent = s.title; if (!timers.line) line.textContent = s.line;
        big.textContent = s.big || (s.rec ? 'Stop' : 'Rec'); big.classList.toggle('on', !!s.rec); big.setAttribute('aria-label', s.bigSay || (s.rec ? 'Stop recording' : 'Record'));
        for (const cc in at) {
          const c = at[cc], j = c.job = s.jobs[cc] || null; c.box.classList.toggle('none', !j); c.box.classList.toggle('mine', !!(j && j.mine)); c.input.disabled = !j;
          c.name.textContent = j ? j.name : ''; c.say.textContent = j ? j.say : 'not used'; if (!j) continue;
          c.box.title = j.mine ? j.name + ': ' + j.low + ' to ' + j.high : j.name + ': ' + j.low; c.input.setAttribute('aria-label', c.num.textContent + ', ' + j.name); c.input.value = Math.round(j.x * 100);
          c.box.style.setProperty('--x', j.x); c.knob.style.transform = 'rotate(' + (j.x * 270 - 135) + 'deg)';
        }
      },
      touch(cc, text) {
        if (cc === null) { clearTimeout(timers.line); timers.line = 0; return; }       // forget what moved last
        const c = at[cc]; if (!c) return; c.box.classList.add('hit'); clearTimeout(timers[cc]); timers[cc] = setTimeout(() => c.box.classList.remove('hit'), 500);
        line.textContent = text; clearTimeout(timers.line); timers.line = setTimeout(() => { timers.line = 0; }, 1500);
      },
      labels(list) { list.forEach((p, n) => { padEls[n].className = 'lab-pad ' + (p.cls || ''); padEls[n].firstChild.textContent = p.name; padEls[n].lastChild.textContent = p.small || ''; }); },
      pad(n, held) { padEls[n].classList.toggle('hit', held); },
    };
  }
  g.MiniLabView = { create };
})(window);
