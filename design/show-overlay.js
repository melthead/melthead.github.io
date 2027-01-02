// show-overlay.js — the sparks, fireworks and white flash, drawn on a 2D canvas over the GPU stage.
//
// Shared by the Show Map's stage and the side screens (show-side.html), so a spark that flies off the TV's edge carries on
// across the monitor beside it. Positions are in stage units: the TV is 1280 wide and 720 high, whatever its real size;
// the left screen is x below 0 and the right screen x above 1280. The canvas itself uses the screen's own pixels.
(function (global) {
  'use strict';
  const W = 1280, H = 720, MAX = 3840;
  // Match the canvas to the pixels it covers (never above 4K). `full` = a real show screen; the small preview stays light.
  function fit(canvas, full, ratio) {
    const r = canvas.getBoundingClientRect(), dpr = global.devicePixelRatio || 1;
    const w = full ? Math.max(240, Math.min(MAX, Math.round(r.width * dpr))) : W, h = Math.round(w / ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }
  // frame: { parts, shells, flash, blackout, dim }   view: { x, w } in stage widths (the TV is x 0, w 1)
  function draw(canvas, g, frame, view) {
    const k = canvas.height / H, x0 = view.x * W, x1 = x0 + view.w * W;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(k, 0, 0, k, -x0 * k, 0); g.globalCompositeOperation = 'lighter'; g.globalAlpha = frame.dim;
    for (const s of frame.shells) { g.fillStyle = 'hsla(40,100%,80%,.9)'; g.beginPath(); g.arc(s.x, s.y, 2.5, 0, 7); g.fill(); }
    for (const p of frame.parts) {
      if (p.x < x0 - 6 || p.x > x1 + 6) continue;
      g.fillStyle = 'hsla(' + p.h + ',95%,' + (55 + p.life * 30) + '%,' + p.life + ')'; g.beginPath(); g.arc(p.x, p.y, p.size * (0.4 + p.life), 0, 7); g.fill();
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    if (frame.flash > 0.02) { g.fillStyle = 'rgba(255,255,255,' + frame.flash * 0.85 + ')'; g.fillRect(x0, 0, x1 - x0, H); }
    if (frame.blackout) { g.fillStyle = 'rgba(0,0,0,.92)'; g.fillRect(x0, 0, x1 - x0, H); }
  }
  global.ShowOverlay = { W, H, fit, draw };
})(window);
