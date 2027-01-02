// fx.js — DJ sound effects: pads you tap ("shots", landing on the beat) and effects you hold on the music.
//
// Nothing here is a recording: every sound is built from the browser's sound generator, like the band.
//   shot = a sound of its own (riser, air horn, ...). Tap it and it starts on the next beat. The riser, the snare
//          roll and the reverse cymbal are timed to END exactly on a bar line instead. Shots go into the band's
//          fxReturn (before its master chain), so the limiter makes room for them, but none of the blend filters touch them.
//   hold = something done TO the music while you hold the pad (echo, filter, phaser, repeat, brake). These sit on
//          the band's fxInsert (between the mix and its master chain). With nothing held, every effect's "wet" side
//          is at 0 and its "dry" side at 1, so the music passes through untouched, sample for sample.
//   XY pad: x = filter (left = low-pass, centre = open, right = high-pass), y = how much echo and room.
//
// The music's path:  fxInsert -> filter -> (+ echo, + room) -> phaser -> repeat -> tape (brake, rewind) -> fxReturn (master chain)
//
// Use:  const fx = FX.create(ctx, band, player);  fx.trigger('horn');  fx.hold('echo', true) ... fx.hold('echo', false);
//       fx.setXY(0.2, 0.6);  fx.list  (what to draw on the pads).  Times come from the mixer's clock (player.clock()).
(function (global) {
  'use strict';

  const LIST = [
    { name: 'riser', label: 'Riser', kind: 'shot', desc: 'Hiss and a rising buzz that build up and stop dead on the next phrase line (2, 4 or 8 bars)', options: { bars: [2, 4, 8] } },
    { name: 'impact', label: 'Impact', kind: 'shot', desc: 'A deep boom with a falling whoosh' },
    { name: 'horn', label: 'Air horn', kind: 'shot', desc: 'Short, short, long, in the song\'s key' },
    { name: 'siren', label: 'Siren', kind: 'shot', desc: 'A dub siren that wobbles for a bar and rings out in the echo' },
    { name: 'rewind', label: 'Rewind', kind: 'shot', desc: 'Spins the music backwards, then drops it back in on the next bar line' },
    { name: 'hey', label: 'Hey!', kind: 'shot', desc: 'A shouted "hey", made from a buzz shaped like a voice' },
    { name: 'roll', label: 'Snare roll', kind: 'shot', desc: 'A snare roll that speeds up into the bar line (1, 2 or 4 bars)', options: { bars: [1, 2, 4] } },
    { name: 'laser', label: 'Laser', kind: 'shot', desc: 'A quick falling zap' },
    { name: 'cymbal', label: 'Reverse cymbal', kind: 'shot', desc: 'A cymbal played backwards, swelling into the next bar line' },
    { name: 'echo', label: 'Echo', kind: 'hold', desc: 'Feeds the music into an echo in time with the beat; the echo rings out when you let go' },
    { name: 'lowpass', label: 'Low-pass', kind: 'hold', desc: 'Muffles the music more and more while held; opens again when you let go' },
    { name: 'highpass', label: 'High-pass', kind: 'hold', desc: 'Thins the music out more and more while held' },
    { name: 'phaser', label: 'Phaser', kind: 'hold', desc: 'A slow swirling sweep over the music' },
    { name: 'repeat4', label: 'Repeat 1/4', kind: 'hold', desc: 'Repeats the next beat over and over while held' },
    { name: 'repeat8', label: 'Repeat 1/8', kind: 'hold', desc: 'Repeats the next half beat over and over while held' },
    { name: 'repeat16', label: 'Repeat 1/16', kind: 'hold', desc: 'Repeats the next quarter beat over and over (a stutter) while held' },
    { name: 'brake', label: 'Brake', kind: 'hold', desc: 'The music slows to a stop like a turntable switched off; it drops back in on the beat when you let go' },
  ];

  // How loud each shot is (into the band's master chain). Set by measuring, so a shot over a full Drop stays near the soft clip.
  const LEVEL = { riser: 0.3, impact: 0.42, horn: 0.2, siren: 0.09, rewind: 0.45, hey: 0.95, roll: 0.3, laser: 0.16, cymbal: 0.3 };
  const ROOM_TAIL = 2.3;          // seconds the room echo rings after a sound stops
  const MAX_REPEAT = 22;          // the longest a Repeat can hold (seconds); after that it lets go by itself
  const ECHO_FEEDBACK = 0.5, ECHO_OUT = 0.55, ROOM_OUT = 0.5;

  function create(ctx, band, player) {
    const SR = ctx.sampleRate, master = band.master, live = typeof ctx.startRendering !== 'function';

    // ---------- small helpers ----------
    const gain = (v) => { const g = ctx.createGain(); g.gain.value = v === undefined ? 1 : v; return g; };
    function filter(type, freq, q) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q !== undefined) f.Q.value = q; return f; }
    function osc(type, freq, t, end) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.start(t); o.stop(end); return o; }
    let nseed = 4242; const nrand = () => { nseed = (nseed * 1664525 + 1013904223) >>> 0; return nseed / 4294967296; };
    const noiseBuf = ctx.createBuffer(1, SR * 2, SR);
    { const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = nrand() * 2 - 1; }
    function noise(t, end) { const n = ctx.createBufferSource(); n.buffer = noiseBuf; n.loop = true; n.start(t, (t * 3.7) % 1.5); n.stop(end); return n; }
    // An envelope: up to `peak` in `attack` seconds, then die away to silence by `end` (exactly 0 from then on).
    function env(g, t, peak, attack, end) {
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.exponentialRampToValueAtTime(Math.max(peak * 0.001, 1e-6), end - 0.005); g.gain.linearRampToValueAtTime(0, end);
    }
    // A rising swell that stops dead at `end`: curve x^power from 0 to peak, then 4 ms down to silence.
    function swell(g, start, end, peak, power) {
      const n = 128, c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = peak * Math.pow(i / (n - 1), power);
      g.gain.setValueCurveAtTime(c, start, Math.max(0.01, end - start - 0.004)); g.gain.linearRampToValueAtTime(0, end);
    }
    // Move a volume to v, starting at t, over about len seconds, and land on v exactly (no "almost 1").
    function fade(param, v, t, len) { param.cancelScheduledValues(t); param.setTargetAtTime(v, t, len / 4); param.setValueAtTime(v, t + len * 2); }
    // Unplug nodes once they are done (live only: an offline render must keep its graph until it has finished).
    function later(at, fn) { if (live) setTimeout(() => { try { fn(); } catch (e) { /* already gone */ } }, Math.max(0, at - ctx.currentTime) * 1000 + 200); }

    // ---------- the clock ----------
    // The mixer's next unbooked sixteenth (see player.clock in js/mixer.js). Stopped, or no player: free time, 120 bpm.
    function clock() {
      const c = player && player.clock ? player.clock() : null, now = ctx.currentTime;
      // Just after the page froze the mixer has not caught up yet and its clock is in the past; the browser refuses sounds
      // booked there. So step forward along the same grid. (bar = the number of the next bar line at or after `step`.)
      if (c && live && c.playing && isFinite(c.t) && c.bpm > 0 && c.t < now) {
        const s16 = 60 / c.bpm / 4, n = Math.ceil((now + 0.005 - c.t) / s16), from = c.step | 0;
        return { t: c.t + n * s16, step: from + n, bar: (c.bar | 0) + Math.ceil((from + n) / 16) - Math.ceil(from / 16), bpm: c.bpm, on: true, offline: false };
      }
      if (c && isFinite(c.t) && c.bpm > 0 && (c.playing || c.t >= now)) return { t: c.t, step: c.step | 0, bar: c.bar | 0, bpm: c.bpm, on: true, offline: !c.playing };
      return { t: now + 0.03, step: 0, bar: 0, bpm: c && c.bpm > 0 ? c.bpm : 120, on: false };
    }
    const s16of = (c) => 60 / c.bpm / 4;
    // The next line of n sixteenths (4 = a beat, 16 = a bar), at or after the clock. Free time: right away.
    function grid(n, c) { if (!c.on) return c.t; const k = ((n - (c.step % n)) % n + n) % n; return c.t + k * s16of(c); }
    // "Right now" for effects you hold: now when playing live; the clock's own time in an offline render.
    const soon = (c) => (c.on && c.offline ? c.t : ctx.currentTime + 0.005);

    // ---------- shared sends: echo and room ----------
    const back = band.fxReturn || master;   // where the effects hand the music back: the master chain (a band from before 2026-12-09: the master)
    let shots = gain(1); shots.connect(back);      // every one-shot sound goes through here, and through its two sends below, so cut() can end them all
    const echoIn = gain(1), echoHP = filter('highpass', 250, 0.7), echoDelay = ctx.createDelay(2), echoFb = gain(ECHO_FEEDBACK), echoLP = filter('lowpass', 4500, 0.7), echoOut = gain(ECHO_OUT);
    echoIn.connect(echoHP).connect(echoDelay); echoDelay.connect(echoLP).connect(echoFb).connect(echoDelay); echoDelay.connect(echoOut);
    echoDelay.delayTime.value = 0.375;
    let echoTime = 0.375;
    function tuneEcho(c, t) { const want = Math.min(1.9, 3 * s16of(c)); if (Math.abs(want - echoTime) > 0.002) { echoTime = want; echoDelay.delayTime.setTargetAtTime(want, t, 0.02); } }
    const room = ctx.createConvolver();
    { const len = Math.floor(SR * 2.0), b = ctx.createBuffer(2, len, SR);
      for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (nrand() * 2 - 1) * Math.pow(1 - i / len, 3); }
      room.buffer = b; }
    const roomIn = gain(1), roomOut = gain(ROOM_OUT); roomIn.connect(filter('highpass', 200, 0.7)).connect(room).connect(roomOut);
    let shotRoom = gain(1), shotEcho = gain(1); shotRoom.connect(roomIn); shotEcho.connect(echoIn);
    const toRoom = (node, v) => { const s = gain(v); node.connect(s).connect(shotRoom); };
    const toEcho = (node, v) => { const s = gain(v); node.connect(s).connect(shotEcho); };
    // End every shot that sounds or is still building (Stop): fade the old way out shut and give the next shots a new one.
    function cut() {
      const t = ctx.currentTime;
      for (const g of [shots, shotRoom, shotEcho]) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(1, t); g.gain.linearRampToValueAtTime(0, t + 0.06); later(t + 0.1, () => g.disconnect()); }
      shots = gain(1); shots.connect(back); shotRoom = gain(1); shotRoom.connect(roomIn); shotEcho = gain(1); shotEcho.connect(echoIn);
    }

    // ---------- the music chain (hold effects) ----------
    const ins = band.fxInsert || null;
    const fIn = gain(1), fDry = gain(1), fLP = filter('lowpass', 20000, 0.707), fHP = filter('highpass', 10, 0.707), fWet = gain(0), fOut = gain(1);
    fIn.connect(fDry).connect(fOut); fIn.connect(fLP).connect(fHP).connect(fWet).connect(fOut);
    const mid = gain(1); fOut.connect(mid); echoOut.connect(mid); roomOut.connect(mid);
    const xyEcho = gain(0), xyRoom = gain(0), throwSend = gain(0);
    fOut.connect(xyEcho).connect(echoIn); fOut.connect(throwSend).connect(echoIn); fOut.connect(xyRoom).connect(roomIn);
    // phaser: the music plus a copy pushed through 6 "all-pass" filters whose pitch a slow wave moves: sweeping notches
    const pDry = gain(1), pWet = gain(0), pOut = gain(1), lfo = ctx.createOscillator(), depth = gain(550);
    mid.connect(pDry).connect(pOut);
    { let node = mid; for (let i = 0; i < 6; i++) { const ap = filter('allpass', 750, 0.6); depth.connect(ap.frequency); node.connect(ap); node = ap; } node.connect(pWet).connect(pOut); }
    lfo.frequency.value = 0.5; lfo.connect(depth); lfo.start();
    // repeat: a delay line per press, its gate opened slice by slice
    const rDry = gain(1), rOut = gain(1); pOut.connect(rDry).connect(rOut);
    // tape (brake, rewind): one delay line that always listens, so a rewind can play what came before it
    const tDry = gain(1), tOut = gain(1), tape = ctx.createDelay(4), tapeGain = gain(0), tapeMute = gain(1);
    rOut.connect(tDry).connect(tOut); rOut.connect(tape).connect(tapeGain).connect(tapeMute).connect(tOut);
    tape.delayTime.value = 0;
    let tapeBusy = 0;               // the tape's curves are booked up to here; the next one waits
    if (ins) {
      try { ins.disconnect(back); } catch (e) { ins.disconnect(); }   // a second FX.create on the same band takes over from the first
      ins.connect(fIn); tOut.connect(back);
    } else { echoOut.connect(back); roomOut.connect(back); }       // an older band without the hook: shots only

    // ---------- filter (XY x, the Low-pass and High-pass pads) ----------
    let xyX = 0, sweep = null, fOn = false;
    function filterTo(pos, t, tc) {                // pos -1 (low-pass shut) .. 0 (open) .. 1 (high-pass shut)
      const a = Math.min(1, Math.abs(pos));
      if (a < 0.03) {
        fLP.frequency.setTargetAtTime(20000, t, tc); fHP.frequency.setTargetAtTime(10, t, tc); fLP.Q.setTargetAtTime(0.707, t, tc); fHP.Q.setTargetAtTime(0.707, t, tc);
        if (fOn) { fOn = false; const back = t + tc * 6; fade(fDry.gain, 1, back, 0.01); fade(fWet.gain, 0, back, 0.01); }
        return;
      }
      if (!fOn) { fOn = true; fade(fDry.gain, 0, t, 0.01); fade(fWet.gain, 1, t, 0.01); }
      const lp = pos < 0 ? 20000 * Math.pow(150 / 20000, a) : 20000, hp = pos > 0 ? 10 * Math.pow(6000 / 10, a) : 10, q = 0.707 + 0.9 * a;
      fLP.frequency.setTargetAtTime(lp, t, tc); fHP.frequency.setTargetAtTime(hp, t, tc);
      fLP.Q.setTargetAtTime(pos < 0 ? q : 0.707, t, tc); fHP.Q.setTargetAtTime(pos > 0 ? q : 0.707, t, tc);
    }

    // ---------- the shots ----------
    function key() { return player && player.state && isFinite(player.state.key) ? player.state.key : 9; }
    const SHOTS = {
      // Riser: ends on the first line of `bars` bars that is at least half the riser away; starts `bars` bars before
      // it (or on the next beat, if that has passed). Hiss through a rising filter, plus three buzzy tones gliding up 3 octaves.
      riser(c, o) {
        const bars = [1, 2, 4, 8, 16].includes(o.bars) ? o.bars : 4, bar = 16 * s16of(c), t0 = grid(4, c);
        let end;
        if (c.on) { const tb = grid(16, c); let k = 0; while (((c.bar + k) % bars + bars) % bars !== 0 || tb + k * bar - t0 < bars * bar / 2 - 1e-6) k++; end = tb + k * bar; }
        else end = t0 + bars * bar;
        const start = Math.max(t0, end - bars * bar), out = gain(0); out.connect(shots); swell(out, start, end, LEVEL.riser, 2.2);
        const nf = filter('bandpass', 400, 1.1), ng = gain(0.9); noise(start, end + 0.01).connect(nf).connect(ng).connect(out);
        nf.frequency.setValueAtTime(400, start); nf.frequency.exponentialRampToValueAtTime(9000, end);
        const sf = filter('lowpass', 700, 2), sg = gain(0.28); sf.connect(sg).connect(out);
        sf.frequency.setValueAtTime(700, start); sf.frequency.exponentialRampToValueAtTime(7000, end);
        for (const det of [-14, 0, 14]) { const s = osc('sawtooth', 110, start, end + 0.01); s.detune.value = det; s.frequency.setValueAtTime(110, start); s.frequency.exponentialRampToValueAtTime(880, end); s.connect(sf); }
        return { start, end };
      },
      // Impact (a "downlifter"): a deep boom falling in pitch, a click, and a whoosh of hiss falling away.
      impact(c, o) {
        const t = o.bar ? grid(16, c) : grid(4, c), L = LEVEL.impact, out = gain(L); out.connect(shots);
        const boom = osc('sine', 130, t, t + 2.3), bg = gain(0); boom.frequency.setValueAtTime(130, t); boom.frequency.exponentialRampToValueAtTime(36, t + 0.5);
        env(bg, t, 1, 0.004, t + 2.2); boom.connect(bg).connect(out);
        const ck = gain(0), cf = filter('lowpass', 3500, 0.7); env(ck, t, 0.5, 0.001, t + 0.04); noise(t, t + 0.05).connect(cf).connect(ck).connect(out);
        const ff = filter('lowpass', 9000, 1.5), fg = gain(0); ff.frequency.setValueAtTime(9000, t); ff.frequency.exponentialRampToValueAtTime(150, t + 2.2);
        env(fg, t, 0.35, 0.01, t + 2.2); noise(t, t + 2.25).connect(ff).connect(fg).connect(out); toRoom(fg, 0.5);
        return { start: t, end: t + 2.25 + ROOM_TAIL };
      },
      // Air horn: short, short, long. A stack of slightly out-of-tune buzzy tones (plus a third above), each blast
      // bending up into pitch at its start. Pitched to the song's key.
      horn(c, o) {
        const t = grid(4, c), s16 = s16of(c), f = 440 * Math.pow(2, ((((key() - 6) % 12) + 12) % 12 + 66 - 69) / 12);
        const out = gain(LEVEL.horn), lp = filter('lowpass', 3200, 1), pk = filter('peaking', 1400, 1); pk.gain.value = 5;
        lp.connect(pk).connect(out); out.connect(shots); toRoom(out, 0.35);
        let end = t;
        for (const [at, len] of [[0, 1.5], [2, 1.5], [4, 7]]) {
          const a = t + at * s16, b = a + len * s16, g = gain(0); g.connect(lp); end = b + 0.04;
          g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(1, a + 0.008); g.gain.setValueAtTime(1, b); g.gain.linearRampToValueAtTime(0, b + 0.03);
          for (const [ratio, v] of [[1, 0.3], [1.006, 0.3], [0.994, 0.3], [1.26, 0.16]]) {
            const s = osc('sawtooth', f * ratio, a, b + 0.04), sv = gain(v); s.frequency.setValueAtTime(f * ratio * 0.93, a); s.frequency.exponentialRampToValueAtTime(f * ratio, a + 0.035); s.connect(sv).connect(g);
          }
        }
        return { start: t, end: end + ROOM_TAIL };
      },
      // Siren: a hollow tone wobbling up and down in eighth notes, rising a little over one bar, into the echo.
      siren(c, o) {
        const t = grid(4, c), s16 = s16of(c), end = t + 16 * s16, out = gain(0); out.connect(shots); tuneEcho(c, t);
        out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(LEVEL.siren, t + 0.02); out.gain.setValueAtTime(LEVEL.siren, end - 0.05); out.gain.linearRampToValueAtTime(0, end);
        const s = osc('square', 620, t, end + 0.01), lf = osc('triangle', 1 / (2 * s16), t, end + 0.01), dg = gain(240), lp = filter('lowpass', 2600, 1);
        s.frequency.setValueAtTime(620, t); s.frequency.exponentialRampToValueAtTime(820, end); lf.connect(dg).connect(s.frequency);
        s.connect(lp).connect(out); toEcho(out, 1.4);
        return { start: t, end: end + 12 * echoTime };
      },
      // Rewind: the music itself slows, stops and spins backwards (read off a delay line), with a rising "zip";
      // then it is silent until the next bar line, where it drops back in.
      rewind(c, o) {
        const s16 = s16of(c), T = Math.max(grid(4, c), tapeBusy + 0.01), D1 = Math.min(0.6, Math.max(0.35, 4 * s16)), D2 = 0.35, Dall = D1 + D2;
        let back = T + Dall; if (c.on) { const bar = 16 * s16; let tb = grid(16, c); while (tb < back - 1e-6) tb += bar; back = tb; }
        const zip = gain(0), bp = filter('bandpass', 400, 3); bp.frequency.setValueAtTime(400, T); bp.frequency.exponentialRampToValueAtTime(5000, T + Dall);
        zip.gain.setValueAtTime(0, T); zip.gain.linearRampToValueAtTime(LEVEL.rewind, T + D1); zip.gain.linearRampToValueAtTime(0, T + Dall);
        noise(T, T + Dall + 0.01).connect(bp).connect(zip).connect(shots);
        const z2 = osc('sawtooth', 200, T, T + Dall + 0.01), z2g = gain(0); z2.frequency.setValueAtTime(200, T); z2.frequency.exponentialRampToValueAtTime(1600, T + Dall);
        z2g.gain.setValueAtTime(0, T); z2g.gain.linearRampToValueAtTime(LEVEL.rewind * 0.25, T + D1); z2g.gain.linearRampToValueAtTime(0, T + Dall); z2.connect(z2g).connect(shots);
        if (ins) {
          // speed goes 1 -> -3 over D1 (delay grows 2t^2/D1), then stays at -3 for D2 (delay grows 4 per second) while it fades
          const n = 256, dc = new Float32Array(n), gc = new Float32Array(n);
          for (let i = 0; i < n; i++) { const x = i / (n - 1) * Dall; dc[i] = x <= D1 ? 2 * x * x / D1 : 2 * D1 + 4 * (x - D1); gc[i] = x <= D1 ? 1 : Math.max(0, 1 - (x - D1) / D2); }
          gc[n - 1] = 0;
          tape.delayTime.setValueCurveAtTime(dc, T, Dall); tapeGain.gain.setValueCurveAtTime(gc, T, Dall);
          tape.delayTime.setValueAtTime(0, T + Dall + 0.01); tapeMute.gain.setValueAtTime(1, T);
          tDry.gain.cancelScheduledValues(T); tDry.gain.setValueAtTime(0, T); tDry.gain.setValueAtTime(0, back - 0.003); tDry.gain.linearRampToValueAtTime(1, back);
          tapeBusy = T + Dall + 0.02;
        }
        return { start: T, end: T + Dall + 0.01, back };
      },
      // "Hey!": a breathy h, then a buzz (the voice) through three resonances that move from "eh" to "ey" (the vowel).
      hey(c, o) {
        const t = grid(4, c), out = gain(LEVEL.hey); out.connect(shots); toRoom(out, 0.3);
        const h = gain(0), hf = filter('bandpass', 1800, 1); env(h, t, 0.12, 0.012, t + 0.08); noise(t, t + 0.09).connect(hf).connect(h).connect(out);
        const v = t + 0.04, vend = v + 0.36, buzz = osc('sawtooth', 210, v, vend + 0.01), vg = gain(0);
        buzz.frequency.setValueAtTime(210, v); buzz.frequency.linearRampToValueAtTime(235, v + 0.06); buzz.frequency.exponentialRampToValueAtTime(165, vend);
        vg.gain.setValueAtTime(0, v); vg.gain.linearRampToValueAtTime(1, v + 0.015); vg.gain.setValueAtTime(1, v + 0.14); vg.gain.exponentialRampToValueAtTime(0.002, vend - 0.005); vg.gain.linearRampToValueAtTime(0, vend);
        for (const [f1, f2, q, lv] of [[620, 420, 7, 1], [1850, 2250, 11, 0.55], [2600, 2800, 13, 0.3]]) {
          const bp = filter('bandpass', f1, q), g = gain(lv); bp.frequency.setValueAtTime(f1, v); bp.frequency.linearRampToValueAtTime(f2, v + 0.25);
          buzz.connect(bp).connect(g).connect(vg);
        }
        vg.connect(out);
        return { start: t, end: vend + ROOM_TAIL };
      },
      // Snare roll: starts on the next bar line and speeds up (quarters, eighths, sixteenths, thirty-seconds), getting louder
      // and brighter, with its last hit just before the bar line `bars` bars later.
      roll(c, o) {
        const bars = [1, 2, 4].includes(o.bars) ? o.bars : 2, s16 = s16of(c), start = grid(16, c), end = start + bars * 16 * s16;
        const out = gain(LEVEL.roll), hp = filter('highpass', 150, 0.7); hp.frequency.setValueAtTime(150, start); hp.frequency.exponentialRampToValueAtTime(1500, end);
        hp.connect(out).connect(shots); toRoom(out, 0.2);
        const seg = (end - start) / 4;
        [4, 8, 16, 32].forEach((per, j) => {
          const n = Math.max(1, Math.round(per * bars / 4)), dt = seg / n;
          for (let i = 0; i < n; i++) {
            const a = start + j * seg + i * dt, vel = 0.25 + 0.75 * Math.pow((a - start) / (end - start), 1.5), dur = Math.min(0.14, dt * 1.6);
            const ng = gain(0), nf = filter('bandpass', 2400, 0.8); env(ng, a, vel, 0.001, a + dur); noise(a, a + dur + 0.01).connect(nf).connect(ng).connect(hp);
            const tone = osc('triangle', 210, a, a + 0.07), tg = gain(0); tone.frequency.setValueAtTime(210, a); tone.frequency.exponentialRampToValueAtTime(165, a + 0.06);
            env(tg, a, vel * 0.6, 0.001, a + 0.065); tone.connect(tg).connect(hp);
          }
        });
        return { start, end: end + 0.15 + ROOM_TAIL, line: end };
      },
      // Laser: a buzzy tone diving from very high to low in a fifth of a second.
      laser(c, o) {
        const t = grid(4, c), end = t + 0.24, out = gain(0); out.connect(shots); toRoom(out, 0.3); env(out, t, LEVEL.laser, 0.002, end);
        const lp = filter('lowpass', 6000, 3); lp.connect(out);
        for (const [type, r] of [['square', 1], ['sawtooth', 1.5]]) { const s = osc(type, 2600 * r, t, end + 0.01); s.frequency.setValueAtTime(2600 * r, t); s.frequency.exponentialRampToValueAtTime(110 * r, end); s.connect(lp); }
        return { start: t, end: end + ROOM_TAIL };
      },
      // Reverse cymbal: metallic hiss (six clashing square tones plus noise, only the highs) swelling up and stopping dead
      // on the first bar line at least two beats after the next beat.
      cymbal(c, o) {
        const s16 = s16of(c), start = grid(4, c); let end = start + 16 * s16;
        if (c.on) { end = grid(16, c); while (end < start + 8 * s16 - 1e-6) end += 16 * s16; }
        const out = gain(0); out.connect(shots); swell(out, start, end, LEVEL.cymbal, 3);
        const hp = filter('highpass', 6500, 0.7), bp = filter('bandpass', 9000, 0.6), mg = gain(0.18); hp.connect(out); bp.connect(mg).connect(hp);
        for (const f of [205.3, 304.4, 369.6, 522.7, 540, 800]) osc('square', f * 2, start, end + 0.01).connect(bp);
        const ng = gain(0.6); noise(start, end + 0.01).connect(ng).connect(hp);
        return { start, end };
      },
    };

    // ---------- the hold effects ----------
    const held = {};               // name -> what to undo
    let xyY = 0; const asked = {}, amounts = {};   // see setAmount: what each hand asks for, and the largest of them
    function repeatOn(n16) {
      const c = clock(), L = n16 * s16of(c), T = c.on ? grid(n16, c) : soon(c);
      const K = Math.max(2, Math.min(Math.floor((MAX_REPEAT - 0.5) / L), Math.round(128 * s16of(c) / L)));   // up to 8 bars
      const d = ctx.createDelay(MAX_REPEAT), g = gain(0); pOut.connect(d).connect(g).connect(rOut);
      // slice k replays slice 0: the delay jumps by one slice each time, while the gate is shut for a moment
      for (let k = 0; k < K; k++) {
        const a = T + k * L, b = a + L;
        d.delayTime.setValueAtTime(k * L, a);
        if (k === 0) g.gain.setValueAtTime(1, a); else { g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(1, a + 0.002); }
        g.gain.setValueAtTime(1, b - 0.003); g.gain.linearRampToValueAtTime(0, b);
      }
      const Tend = T + K * L;
      rDry.gain.cancelScheduledValues(T); rDry.gain.setValueAtTime(0, T); rDry.gain.setValueAtTime(0, Tend); rDry.gain.linearRampToValueAtTime(1, Tend + 0.003);
      const gateAt = (x) => { if (x <= T || x >= Tend) return x <= T ? 1 : 0; const k = Math.floor((x - T) / L), a = T + k * L, b = a + L; if (k > 0 && x < a + 0.002) return (x - a) / 0.002; if (x > b - 0.003) return (b - x) / 0.003; return 1; };
      return {
        T, off(R) {
          R = Math.max(R, T + 2 * L); if (R >= Tend) { later(Tend, () => { d.disconnect(); g.disconnect(); }); return R; }
          g.gain.cancelScheduledValues(R); g.gain.setValueAtTime(gateAt(R), R); g.gain.linearRampToValueAtTime(0, R + 0.004);
          rDry.gain.cancelScheduledValues(R); rDry.gain.setValueAtTime(0, R); rDry.gain.linearRampToValueAtTime(1, R + 0.004);
          later(R + 0.05, () => { d.disconnect(); g.disconnect(); }); return R;
        },
      };
    }
    const HOLDS = {
      echo: {
        on(c, t) { tuneEcho(c, t); fade(throwSend.gain, 1, t, 0.01); return t; },
        off(c, t) { fade(throwSend.gain, 0, t, 0.01); return t; },
      },
      lowpass: {
        on(c, t) { sweep = -0.88; filterTo(sweep, t, 32 * s16of(c) / 4); return t; },      // closes over about 2 bars
        off(c, t) { sweep = null; filterTo(xyX, t, 0.05); return t; },
      },
      highpass: {
        on(c, t) { sweep = 0.85; filterTo(sweep, t, 32 * s16of(c) / 4); return t; },
        off(c, t) { sweep = null; filterTo(xyX, t, 0.05); return t; },
      },
      phaser: {
        on(c, t) { lfo.frequency.setValueAtTime(c.bpm / 60 / 8, t); fade(pDry.gain, 0.6, t, 0.03); fade(pWet.gain, 0.6, t, 0.03); return t; },   // one sweep every 2 bars
        off(c, t) { fade(pDry.gain, 1, t, 0.03); fade(pWet.gain, 0, t, 0.03); return t; },
      },
      brake: {
        // speed goes 1 -> 0 over 2 beats (0.6 to 2 s): the delay grows as t^2 / 2D, so pitch and speed fall together
        on(c, t) {
          const T = Math.max(c.on ? grid(1, c) : t, tapeBusy + 0.01), D = Math.min(2, Math.max(0.6, 8 * s16of(c))), n = 256, dc = new Float32Array(n), gc = new Float32Array(n);
          if (!ins) return T;
          for (let i = 0; i < n; i++) { const x = i / (n - 1); dc[i] = x * x * D / 2; gc[i] = Math.pow(1 - x, 0.6); }
          tape.delayTime.setValueCurveAtTime(dc, T, D); tapeGain.gain.setValueCurveAtTime(gc, T, D); tape.delayTime.setValueAtTime(0, T + D + 0.01);
          tapeMute.gain.cancelScheduledValues(T); tapeMute.gain.setValueAtTime(1, T);
          tDry.gain.cancelScheduledValues(T); tDry.gain.setValueAtTime(0, T);
          tapeBusy = T + D + 0.02; this.T = T; return T;
        },
        off(c, t) {
          if (!ins) return t;
          const R = Math.max(c.on ? grid(4, c) : t, (this.T || 0) + 0.05);                 // drop back in on the next beat
          tapeMute.gain.cancelScheduledValues(R); tapeMute.gain.setValueAtTime(1, R); tapeMute.gain.linearRampToValueAtTime(0, R + 0.004);
          tapeMute.gain.setValueAtTime(0, Math.max(R + 0.005, tapeBusy)); tapeMute.gain.setValueAtTime(1, Math.max(R + 0.006, tapeBusy + 0.001));
          tDry.gain.cancelScheduledValues(R); tDry.gain.setValueAtTime(0, R); tDry.gain.linearRampToValueAtTime(1, R + 0.004);
          return R;
        },
      },
    };
    for (const n of [4, 8, 16]) {
      const per = 16 / n;              // sixteenths in one slice
      HOLDS['repeat' + n] = {
        on(c, t) { for (const m of [4, 8, 16]) if (m !== n && held['repeat' + m]) fx.hold('repeat' + m, false); this.r = repeatOn(per); return this.r.T; },
        off(c, t) { const r = this.r; this.r = null; return r ? r.off(c.on ? grid(1, c) : t) : t; },
      };
    }

    const fx = {
      list: LIST.map((x) => Object.assign({}, x, { available: x.kind === 'shot' || !!ins })),
      // Tap a shot. opts: { bars } for the riser and the roll; { bar: true } puts an impact on the next bar line.
      // Returns { name, start, end } (end = when it has gone quiet, echo or room included), or null for an unknown name.
      trigger(name, opts) {
        const f = SHOTS[name]; if (!f) return null;
        const r = f(clock(), opts || {}); return Object.assign({ name }, r);
      },
      // Hold (on = true) or let go (on = false) of a hold effect. Returns { name, on, at } (at = when it takes effect), or null.
      hold(name, on, opts) {
        const h = HOLDS[name]; if (!h || !ins) return null;
        on = !!on; if (!!held[name] === on) return { name, on, at: null };
        const c = clock(), at = on ? h.on(c, soon(c)) : h.off(c, soon(c));
        if (on) held[name] = true; else delete held[name];
        return { name, on, at };
      },
      // XY pad, both 0..1. x: 0 = low-pass shut, 0.5 = open, 1 = high-pass shut. y: 0 = dry, 1 = lots of echo and room.
      // `at` is only for offline renders (the self-test); live it acts right away.
      setXY(x, y, at) {
        if (!ins) return;
        const c = clock(), t = at !== undefined ? at : soon(c);
        x = Math.min(1, Math.max(0, +x || 0)); y = Math.min(1, Math.max(0, +y || 0));
        xyX = Math.abs(x - 0.5) < 0.03 ? 0 : (x - 0.5) * 2; xyY = y;
        if (sweep === null) filterTo(xyX, t, 0.04);
        if (y > 0) tuneEcho(c, t);
        fade(xyEcho.gain, 0.7 * y, t, 0.12); fade(xyRoom.gain, 0.9 * y, t, 0.12);
      },
      // One effect by amount, 0 (off) .. 1 (full), for a slider or dial you leave where you like (the mixer's keyboard
      // controls). 'under' = muffled, 'thin' = no lows, 'echo', 'room', 'swirl' (the phaser), 'stutter' (0, then
      // repeats of 1/4, 1/8 and 1/16). `at` as in setXY. Do not mix with setXY on the same page: they share the knobs.
      // Two hands can ask for the same effect: `who` names the asker (left out = the sliders and dials; 'pad', 'strip').
      // The largest wins, so letting go of a pad brings the slider's own setting back.
      setAmount(name, v, at, who) {
        if (!ins) return;
        const c = clock(), t = at !== undefined ? at : soon(c); v = Math.min(1, Math.max(0, +v || 0));
        (asked[name] = asked[name] || {})[who || 'dial'] = v; v = amounts[name] = Math.max(...Object.values(asked[name]));
        if (name === 'under' || name === 'thin') { xyX = (amounts.thin || 0) * 0.85 - (amounts.under || 0) * 0.9; if (sweep === null) filterTo(xyX, t, 0.04); }
        else if (name === 'echo') { tuneEcho(c, t); fade(xyEcho.gain, 0.9 * v, t, 0.12); fade(echoFb.gain, ECHO_FEEDBACK + 0.22 * v, t, 0.12); }
        else if (name === 'room') fade(xyRoom.gain, 3 * v, t, 0.12);
        else if (name === 'swirl') { if (v > 0) lfo.frequency.setValueAtTime(c.bpm / 60 / 8, t); fade(pDry.gain, 1 - 0.4 * v, t, 0.06); fade(pWet.gain, 0.6 * v, t, 0.06); }
        else if (name === 'stutter') {
          const want = v < 0.08 ? null : v < 0.4 ? 'repeat4' : v < 0.72 ? 'repeat8' : 'repeat16';
          for (const n of ['repeat4', 'repeat8', 'repeat16']) if (n !== want) fx.hold(n, false);
          if (want) fx.hold(want, true);
        }
      },
      // Let go of everything and centre the XY pad (the page's Stop button can call this).
      reset() { for (const n of Object.keys(held)) fx.hold(n, false); fx.setXY(0.5, 0); },
      cut,                                          // end the one-shot sounds now (Stop)
      held() { return Object.keys(held); },
      clock,
    };
    return fx;
  }

  global.FX = { create, LIST };
})(typeof window !== 'undefined' ? window : globalThis);
