// listen-log.js — notes you take while listening on the mixer page, kept ON THIS DEVICE ONLY.
//
// Why: you hear something ("crunchy", "too loud", "late") and by the time you describe it the moment is gone.
// One tap writes down exactly where the music was: the song code, the section, the bar and beat, who was playing,
// how loud the output was over the last 2 bars and whether the clock skipped a beat. The file also keeps watch by
// itself: whenever the output reaches the clip ceiling, or a beat is late, it writes a short "measured" line. So a
// "crunchy" note can be laid next to a measured event from the same bar. "Copy notes for Claude" turns all of it
// into plain text. Nothing is ever sent anywhere: the page has no server and asks the internet for nothing.
// Clearing the browser's data, or the Clear button, wipes it.
//
// ---- THE CONTRACT ----
//   attach(get)            get() returns { ctx, band, player } once the page has made sound, or null before.
//   onBar(e)               the page hands over each of the mixer's 'bar' messages (section, bar, chord, levels).
//   snapshot()             where the music is right now (everything a note stores), without saving it
//   note(tag, text, snap)  save a note. tag = one of TAGS or ''; text = optional typed words;
//                          snap = a snapshot() taken earlier (so the moment is the button press, not the tag tap)
//   entries()              every kept entry, newest first (at most KEEP): notes and measured events together
//   text()                 the same as plain sentences, newest first, for pasting into a chat
//   clear()                forget everything
//   TAGS, CLIP             the quick tags; the output level counted as "at the clip ceiling"
// It only LOOKS at the engine: the clock (player.clock, player.state.late) and a listening tap on the band's
// output (an analyser, the same route js/phone-audio.js and js/kid-log.js use for their meter). It never
// changes a volume, a note or the sound path.
(function (global) {
  'use strict';
  const KEY = 'mixer.listenLog', KEEP = 300;
  const TAGS = ['crunchy', 'too loud', 'too quiet', 'late', 'boring', 'love it'];
  // The band's own brickwall stops at 0.89 and the last soft clip (band plus your piano) starts rounding at 0.9
  // and never passes 0.944 (js/instruments.js, CHAIN and "Last stop before the speakers"). From 0.9 up the last
  // soft clip is bending the sound: that is the level counted as "at the clip ceiling".
  const CLIP = 0.9, TOP = 0.944;
  const BAND_KNEE = 0.8;                         // the band's own clipper starts rounding here (times the volume); normal in loud parts, so only noted, never logged by itself
  const SAMPLE_MS = 60;                          // the tap holds 85 ms of sound, so reading every 60 ms misses nothing

  const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []; } catch (e) { return []; } };
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP))); } catch (e) { /* not kept, still works */ } };
  let list = load(), get = () => null, tap = null, tapBuf = null, tapOn = null, lastBar = null, lastLate = null, lateSong = null;
  const peaks = [];                              // { t: engine clock seconds, p: loudest sample } for the last few bars

  function device() {
    const u = navigator.userAgent || '';
    if (/iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return 'iPad';
    if (/iPhone/.test(u)) return 'iPhone';
    if (/Android/.test(u)) return /Mobile/.test(u) ? 'Android phone' : 'Android tablet';
    return 'computer';
  }
  const C = () => global.Composer;
  const round = (v, n) => Math.round(v * Math.pow(10, n)) / Math.pow(10, n);

  // The listening tap: one analyser fed from the band's output. It is a dead end (nothing is connected after it),
  // so it cannot change what reaches the speakers.
  function ensureTap(g) {
    if (tap && tapOn === g.band) return true;
    try {
      tap = g.ctx.createAnalyser(); tap.fftSize = 4096; tapBuf = new Float32Array(tap.fftSize);
      g.band.output.connect(tap); tapOn = g.band; return true;
    } catch (e) { tap = null; return false; }
  }
  function readPeak() { tap.getFloatTimeDomainData(tapBuf); let p = 0; for (let i = 0; i < tapBuf.length; i++) { const a = Math.abs(tapBuf[i]); if (a > p) p = a; } return p; }
  function peakSince(t0) { let p = 0; for (const s of peaks) if (s.t >= t0 && s.p > p) p = s.p; return p; }

  // Where the music is right now. Everything here is read, nothing is set.
  function snapshot() {
    const g = get(), s = { t: Date.now(), device: device(), playing: false };
    if (!g || !g.player || !g.player.state.A) return s;
    const st = g.player.state, song = st.A, Cm = C();
    s.playing = !!st.playing;
    s.code = song.styleId + '-' + song.seed; s.name = song.name; s.style = song.style;
    s.key = Cm.NOTE_NAMES[st.key] + ' ' + (lastBar ? lastBar.mode : song.mode); s.bpm = round(st.bpm, 1);
    if (st.playing && lastBar) {
      const c = g.player.clock(), s16 = 60 / c.bpm / 4, now = g.ctx.currentTime;
      const at = c.step - (c.t - now) / s16, inBar = ((at % 16) + 16) % 16;      // step 0 of every bar is a multiple of 16
      s.section = lastBar.section; s.bar = (lastBar.bar % song.totalBars) + 1; s.totalBars = song.totalBars;
      s.beat = Math.floor(inBar / 4) + 1; s.sixteenth = Math.floor(inBar % 4) + 1; s.chord = lastBar.chord;
      s.layers = Object.keys(lastBar.levels || {}).filter((l) => lastBar.levels[l] > 0);
      s.peak2 = round(peakSince(now - 32 * s16), 3);
      s.late2 = list.filter((e) => e.kind === 'late' && e.t >= s.t - 32 * s16 * 1000).reduce((n, e) => n + (e.count || 1), 0);
    }
    s.addons = g.player.extras ? g.player.extras().filter((x) => x.on && !x.leaving).map((x) => (x.def && x.def.name) || x.id) : [];
    s.forced = Object.keys(st.force || {}).map((l) => l + ' ' + st.force[l]);
    s.late = st.late; s.played = st.played;
    s.delayMs = Math.round(((g.ctx.baseLatency || 0) + (g.ctx.outputLatency || 0)) * 1000);
    try { s.volume = round(g.band.master.gain.value, 2); } catch (e) { /* older engine */ }
    return s;
  }
  function add(entry) { list.unshift(entry); if (list.length > KEEP) list.length = KEEP; store(); return entry; }

  // A measured event. Several in the same bar of the same song become one line with a count.
  function measured(kind, snap, extra) {
    const prev = list.find((e) => e.kind !== 'note');
    if (prev && prev.kind === kind && prev.code === snap.code && prev.bar === snap.bar && snap.t - prev.t < 8000) {
      prev.count = (prev.count || 1) + (extra.count || 1); if (extra.peak > (prev.peak || 0)) prev.peak = extra.peak; store(); return prev;
    }
    return add(Object.assign(snap, { kind }, extra));
  }

  // The watch: about 16 times a second while the music plays.
  setInterval(() => {
    const g = get(); if (!g || !g.player || !g.player.state.playing || !ensureTap(g)) { lastLate = null; return; }
    const st = g.player.state, now = g.ctx.currentTime, p = readPeak();
    peaks.push({ t: now, p }); while (peaks.length && peaks[0].t < now - 12) peaks.shift();
    if (p >= CLIP) measured('clip', snapshot(), { peak: round(p, 3), count: 1 });
    if (lastLate !== null && lateSong === st.A && st.late > lastLate) measured('late', snapshot(), { count: st.late - lastLate });
    lastLate = st.late; lateSong = st.A;
  }, SAMPLE_MS);

  // ---------- the sentences ----------
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  function when(t) { const d = new Date(t); return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); }
  const where = (e) => (e.bar ? e.section + ' · bar ' + e.bar + ' of ' + e.totalBars + ' · beat ' + e.beat + '.' + e.sixteenth + (e.chord ? ' · chord ' + e.chord : '') : (e.code ? 'music stopped' : 'before the first Play'));
  const songLine = (e) => (e.code ? '"' + e.name + '" · code ' + e.code + ' · ' + e.style + ' · key ' + e.key + ' · ' + Math.round(e.bpm) + ' bpm' : 'no song yet');
  function describe(e) {
    if (e.kind === 'clip') return '[measured] ' + when(e.t) + ' · OUTPUT AT THE CLIP CEILING' + (e.count > 1 ? ' ×' + e.count : '') + ' · peak ' + (e.peak || 0).toFixed(3) + ' · code ' + e.code + ' · ' + where(e);
    if (e.kind === 'late') return '[measured] ' + when(e.t) + ' · LATE BEAT' + (e.count > 1 ? 'S ×' + e.count : '') + ' (the clock skipped ' + (e.count || 1) + ' sixteenth' + (e.count > 1 ? 's' : '') + ') · code ' + e.code + ' · ' + where(e);
    const L = ['[note] ' + when(e.t) + ' · ' + (e.tag ? e.tag.toUpperCase() : 'NOTE') + (e.text ? ' · "' + e.text + '"' : '')];
    L.push('  Song: ' + songLine(e));
    L.push('  Where: ' + where(e));
    if (e.layers) L.push('  Playing: ' + (e.layers.length ? e.layers.join(', ') : 'nobody') + ' · add-ons: ' + (e.addons && e.addons.length ? e.addons.join(', ') : 'none') + (e.forced && e.forced.length ? ' · switched by hand: ' + e.forced.join(', ') : ''));
    if (e.code) L.push('  Measured: output peak over the last 2 bars ' + (e.peak2 === undefined ? 'not measured' : e.peak2.toFixed(3) + (e.peak2 >= CLIP ? ' (AT the clip ceiling)' : e.peak2 >= BAND_KNEE * Math.min(1, e.volume || 1) ? ' (under the clip ceiling; the band\'s own clipper was working)' : ' (under the clip ceiling)')) +
      ' · late beats: ' + (e.late2 || 0) + ' in the last 2 bars, ' + (e.late || 0) + ' since Play (of ' + (e.played || 0) + ' played)' + (e.volume === undefined ? '' : ' · volume ' + Math.round(e.volume * 100) + '%'));
    L.push('  Device: ' + e.device + (e.delayMs === undefined ? '' : ' · speaker delay about ' + e.delayMs + ' ms'));
    return L.join('\n');
  }

  const api = {
    TAGS, CLIP, KEEP,
    attach(fn) { get = fn; },
    onBar(e) { lastBar = e; },
    snapshot,
    note(tag, text, snap) {
      const s = snap || snapshot();
      return add(Object.assign(s, { kind: 'note', tag: TAGS.indexOf(tag) >= 0 ? tag : '', text: String(text || '').trim().slice(0, 500) }));
    },
    entries: () => list.slice(),
    count: () => ({ notes: list.filter((e) => e.kind === 'note').length, measured: list.filter((e) => e.kind !== 'note').length }),
    clear() { list = []; store(); },
    describe,
    text() {
      const n = api.count();
      if (!list.length) return 'No listening notes yet. Press "Note this moment" while the music plays.';
      return ['Listening notes from the Afro House Mixer: ' + n.notes + ' note' + (n.notes === 1 ? '' : 's') + ' and ' + n.measured + ' measured event' + (n.measured === 1 ? '' : 's') + ', newest first.',
        'Output level runs 0 to 1. From ' + CLIP + ' up the last soft clip is rounding the sound off (it never passes ' + TOP + '). A late beat is a sixteenth the clock had to skip.',
        ''].concat(list.map(describe)).join('\n');
    },
  };
  // Leaving or hiding the page: everything is already written down on each change; nothing more to do.
  global.ListenLog = api;
})(window);
