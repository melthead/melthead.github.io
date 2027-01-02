// show-choreo.js — where the lasers point and how bright the board is, as pure functions of the song position.
//
// No drawing here, no clock, no randomness: the same song position always gives the same pose. That is what
// makes the movement lock to the music (it is computed from bars and beats, like a timecoded laser show) and
// what lets test/show-map-check.js test the choreography without looking at pixels.
//
// Song position: `bars` = bar number plus how far through the bar (e.g. 40.5 = halfway through bar 41).
(function (global) {
  'use strict';
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // Sweep cycles per bar (one cycle = up and back down). Faster as the song gets bigger.
  const RATE = { Intro: 0.25, Build: 0.5, Groove: 1, Breakdown: 0.5, Drop: 2, Outro: 0.25, 'Mixing out': 0.5 };
  // The two heads sit low on the stage deck, left and right, and throw up and across, over the crowd.
  // Angles are radians from pointing right (0) toward straight up (PI/2). LOW stays above head height.
  const LOW = 0.32, HIGH = 1.38;
  const HEADS = [{ x: 0.17, y: 0.2, side: 1 }, { x: 0.83, y: 0.2, side: -1 }];   // x, y in 0..1 of the stage (y up)

  // ctx: { bars, section, barsToDrop (bars until the Drop starts, or null), riser (0..1), lasers (0..1 output),
  //        spread (0..1 knob), dropBar (bars since the Drop began, or null), steady (true = no chop, for Calm),
  //        power (0..1, how strong the lasers have been lately; picks 1 or 3 rays, so a flickering `lasers` cannot make them rattle) }
  // returns { heads: [{ x, y, angle, on, mode: 'beam'|'sheet', fan, rays }], blackout, chop }
  function laserPose(ctx) {
    const sec = ctx.section || 'Intro', bars = ctx.bars || 0, frac = bars - Math.floor(bars);
    const drop = sec === 'Drop', rate = RATE[sec] || 0.5;
    // The last half bar before the Drop goes dark: the blackout that makes the Drop land.
    const blackout = ctx.barsToDrop === 1 && frac >= 0.5;
    // Time inside the sweep. In the Drop the sweep restarts on its first downbeat, so the beams snap down on "1".
    const from = drop && ctx.dropBar !== null && ctx.dropBar !== undefined ? Math.floor(bars) - ctx.dropBar : 0;   // the bar the Drop began on
    const u = (((bars - from) * rate) % 1 + 1) % 1;
    // Calm sections flow (eased all the way); the Drop dwells, then snaps to arrive exactly on the beat.
    const ease = drop ? (x) => smooth(0.55, 0.95, x) : (x) => smooth(0, 1, x);
    const s = u < 0.5 ? ease(u * 2) : 1 - ease((u - 0.5) * 2);
    // Drop, second half of each 8-bar phrase: fanned sheets. Otherwise discrete beams.
    const phrasePos = ((Math.floor(bars) % 8) + 8) % 8;
    const mode = drop && phrasePos >= 4 ? 'sheet' : 'beam';
    const spread = clamp(ctx.spread === undefined ? 0.5 : ctx.spread, 0, 1);
    const rays = mode === 'beam' && (ctx.power === undefined ? ctx.lasers || 0 : ctx.power) > 0.6 && spread > 0.35 ? 3 : 1;
    const fan = mode === 'sheet' ? 0.16 + 0.22 * spread : 0.05 + 0.07 * spread;
    const edge = mode === 'sheet' || rays > 1 ? fan : 0;          // half-width of the fan: its LOWEST edge must stay above LOW
    // The riser lifts the low point toward the ceiling as the Drop nears.
    const lo = LOW + edge + (HIGH - 0.15 - LOW - edge) * clamp(ctx.riser || 0, 0, 1);
    // Chop: in the Drop, the last beat of every bar flicks on and off in sixteenths (instant, no fade).
    const step16 = Math.floor(frac * 16);
    const chop = !ctx.steady && drop && step16 >= 12 && step16 % 2 === 1;
    const heads = HEADS.map((h, i) => {
      // Groove: the two heads mirror (scissors). Drop: counter-phase, one up while the other is down.
      const si = drop && i === 1 ? 1 - s : s;
      const tilt = lo + (HIGH - lo) * si;
      const angle = h.side > 0 ? tilt : Math.PI - tilt;
      return { x: h.x, y: h.y, angle, on: blackout || chop ? 0 : clamp(ctx.lasers || 0, 0, 1), mode, fan, rays, edge };
    });
    return { heads, blackout, chop };
  }

  // The big board: how bright, and how much of each pattern (chord gradient, beat rings).
  const BOARD = { Intro: 0.25, Build: 0.4, Groove: 0.6, Breakdown: 0.3, Drop: 1, Outro: 0.3, 'Mixing out': 0.45 };
  function boardPose(ctx) {
    const sec = ctx.section || 'Intro', frac = (ctx.bars || 0) % 1;
    const blackout = ctx.barsToDrop === 1 && frac >= 0.5;
    return { bright: blackout ? 0 : BOARD[sec] === undefined ? 0.4 : BOARD[sec], rings: sec === 'Groove' || sec === 'Drop' ? 1 : 0, blackout };
  }

  global.ShowChoreo = { laserPose, boardPose, RATE, LOW, HIGH };
})(window);
