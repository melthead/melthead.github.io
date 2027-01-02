// show-side.js — a monitor beside the TV: draws its slice of the Show Map's current frame. See show-side.html.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id), side = /side=left/.test(location.search) ? 'left' : 'right';
  const screenEl = $('screen'), over = $('over'), g = over.getContext('2d'), gl = window.ShowStageGL ? ShowStageGL.create($('gl'), true) : null;
  if (!gl) $('gl').hidden = true;                       // no WebGL2: sparks, fireworks and flashes still show
  let refused = false;                                  // the browser said no to full screen: name the Mac shortcut instead
  screenEl.onclick = () => { if (!document.fullscreenElement && screenEl.requestFullscreen) screenEl.requestFullscreen().catch(() => { refused = true; setTimeout(() => { $('tip').style.visibility = 'hidden'; }, 8000); }); };
  const show = () => { try { const o = window.opener; return o && !o.closed && o.ShowMap ? o.ShowMap : null; } catch (e) { return null; } };
  let last = performance.now(), ft = 16, scale = 1, drawn = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    // slower than about 22 ms a frame: draw smaller, as the main stage does, so the music's clock is never starved
    ft = ft * 0.92 + Math.min(100, now - last) * 0.08; last = now; scale = Math.max(0.35, Math.min(1, scale * (ft > 22 ? 0.97 : ft < 17 ? 1.01 : 1)));
    const r = screenEl.getBoundingClientRect(), ratio = r.width / Math.max(1, r.height), w = ratio / (16 / 9), s = show();
    let f = null;
    if (s) { f = s.sideFrame(side, w); if (!f) s.joinSide(side, window); }
    ShowOverlay.fit(over, true, ratio);
    const cur = f && f.frame;
    if (cur) {
      if (gl) gl.render(Object.assign({}, cur.u, { view: f.view, full: true, ratio, scale }));
      ShowOverlay.draw(over, g, cur, f.view); drawn++;
    } else { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, over.width, over.height); }
    const tip = !s ? 'The Show Map window is closed. Open this screen from there.' : refused ? 'Press Control + Command + F to fill the whole screen.' : 'Drag this window to your ' + side + ' monitor, then click to fill the screen.';
    if ($('tip').textContent !== tip) $('tip').textContent = tip;
  }
  requestAnimationFrame(tick);
  window.ShowSide = { side, drawn: () => drawn, size: () => [$('gl').width, $('gl').height, over.width, over.height] };   // for the check
})();
