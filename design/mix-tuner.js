// mix-tuner.js — the Mix Tuner page (design/mix-tuner.html): a Drop on repeat through the real engine, four sliders
// (Low, Mid, High, one add-on) and a live spectrum, so you can set the band's balance by ear and send it back as one line.
//
// How a slider reaches the sound: Low, Mid and High move the faders of their layers (band.setFader, 1 = as made); the
// add-on slider moves its fader from the DJ deck's starting 1.3, and past the fader's top (1.5) its recipe level.
// Nothing here changes the engine's defaults: the copied line is turned into LEVEL / EXTRA_LEVEL changes in a pull request.
// It uses js/phone-audio.js only to start the sound from a tap (the phone rules: playback mode, stay awake).
{
  const GROUPS = [
    { id: 'low', name: 'Low', c: '--low', layers: ['kick', 'bass'], min: -12, max: 6, about: 'Kick and bass' },
    { id: 'mid', name: 'Mid', c: '--mid', layers: ['drums', 'clap', 'keys', 'guitar', 'strings', 'sax'], min: -12, max: 6, about: 'Hand drums, clap, keys, guitar, strings, sax' },
    { id: 'high', name: 'High', c: '--high', layers: ['hats', 'shaker', 'bells', 'pluck'], min: -12, max: 6, about: 'Hi-hats, shaker, sparkle bells, plucks' },
    { id: 'add', name: 'Add-on', c: '--add', layers: [], min: -12, max: 9, about: 'The add-on instrument picked above' },
  ];
  const STYLES = [['afro', 'Afro house'], ['deep', 'Deep house'], ['amapiano', 'Amapiano'], ['club', 'Club mix'], ['late', '3am mix']];
  const DECK_START = 1.3, FADER_TOP = 1.5, EDGES = [250, 2500];     // Low | Mid | High on the spectrum, in Hz
  const KEY = 'mixTuner.v1', $ = (id) => document.getElementById(id), gainOf = (db) => Math.pow(10, db / 20);

  const st = { db: { low: 0, mid: 0, high: 0, add: 0 }, style: 'afro', addon: 'flute', asMade: false, extraId: null, baseLevel: null };
  // Only what is understood is taken: stored data may be damaged, or come from somebody else's backup.
  try {
    const s = JSON.parse(localStorage.getItem(KEY)) || {};
    for (const g of GROUPS) if (s.db && Number.isFinite(s.db[g.id])) st.db[g.id] = Math.max(g.min, Math.min(g.max, s.db[g.id]));
    if (STYLES.some(([id]) => id === s.style)) st.style = s.style;
    if (s.addon === '' || Extras.CATALOG.some((d) => d.id === s.addon)) st.addon = s.addon;
  } catch (e) { /* no storage: defaults */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ db: st.db, style: st.style, addon: st.addon })); } catch (e) { /* fine */ } };

  // ---------- controls ----------
  $('style').innerHTML = STYLES.map(([id, n]) => '<option value="' + id + '">' + n + ' (' + id + '-1)</option>').join('');
  $('addon').innerHTML = '<option value="">No add-on</option>' + Extras.CATALOG.map((d) => '<option value="' + d.id + '">' + d.name + '</option>').join('');
  $('style').value = st.style; $('addon').value = st.addon;
  $('faders').innerHTML = GROUPS.map((g) => '<div class="f" style="--c:var(' + g.c + ')"><header><b>' + g.name + '</b><output id="v-' + g.id + '"></output></header>' +
    '<small>' + g.about + '</small><input type="range" id="s-' + g.id + '" min="' + g.min + '" max="' + g.max + '" step="0.5" aria-label="' + g.name + ' in dB">' +
    '<button class="zero" type="button" data-zero="' + g.id + '">0</button></div>').join('');
  const fmt = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' dB';
  function paint() {
    for (const g of GROUPS) { $('s-' + g.id).value = st.db[g.id]; $('v-' + g.id).textContent = fmt(st.db[g.id]); }
    $('ab').setAttribute('aria-pressed', String(st.asMade));
    const add = Extras.CATALOG.find((d) => d.id === st.addon);
    $('out').value = 'Mix tuner, ' + st.style + '-1 Drop: ' + GROUPS.filter((g) => g.id !== 'add').map((g) => g.name + ' (' + g.layers.join(', ') + ') ' + fmt(st.db[g.id])).join(' · ') +
      (add ? ' · Add-on ' + add.id + ' ' + fmt(st.db.add) + ' (from the deck start, 1.3)' : '');
  }

  // ---------- the sound ----------
  let eng = null, an = null;
  function apply() {
    if (!eng) return;
    const { band } = eng, d = st.asMade ? { low: 0, mid: 0, high: 0, add: 0 } : st.db;
    for (const g of GROUPS) for (const l of g.layers) band.setFader(l, gainOf(d[g.id]));
    if (st.extraId) {
      const want = DECK_START * gainOf(d.add), f = Math.min(FADER_TOP, want);
      band.setExtraFader(st.extraId, f);
      band.setExtra(st.extraId, { level: Math.min(1, st.baseLevel * want / f) });
    }
  }
  function loadSong() {
    const { player } = eng, song = Composer.makeSong(st.style, 1), drop = song.sections.find((s) => s.name === 'Drop');
    song.loopStart = drop.start; song.loopEnd = drop.start + drop.bars;    // the Drop, over and over
    player.setAutoMix(false); player.load(song); player.state.barA = drop.start;
  }
  function setAddon() {
    const { player } = eng;
    if (st.extraId) { player.removeExtra(st.extraId); st.extraId = null; }
    const def = Extras.CATALOG.find((d) => d.id === st.addon);
    if (def) { st.extraId = player.addExtra(def); st.baseLevel = def.recipe.level; }
    apply();
  }
  function start() {
    eng = PhoneAudio.start({});
    an = eng.ctx.createAnalyser(); an.fftSize = 8192; an.smoothingTimeConstant = 0.82; an.minDecibels = -100; an.maxDecibels = -10;
    eng.band.output.connect(an);
    loadSong(); setAddon();
  }
  $('play').addEventListener('click', () => {
    if (!eng) start();
    const on = PhoneAudio.toggle(); $('play').textContent = on ? 'Stop' : 'Play';
  });
  $('style').addEventListener('change', () => {
    st.style = $('style').value; save(); paint();
    if (!eng) return;
    const was = PhoneAudio.isPlaying(); PhoneAudio.stop(); loadSong(); if (was) PhoneAudio.play();
  });
  $('addon').addEventListener('change', () => { st.addon = $('addon').value; save(); paint(); if (eng) setAddon(); });
  for (const g of GROUPS) $('s-' + g.id).addEventListener('input', (e) => { st.db[g.id] = +e.target.value; st.asMade = false; save(); paint(); apply(); });
  $('faders').addEventListener('click', (e) => { const z = e.target.dataset && e.target.dataset.zero; if (z) { st.db[z] = 0; save(); paint(); apply(); } });
  $('ab').addEventListener('click', () => { st.asMade = !st.asMade; paint(); apply(); });
  $('reset').addEventListener('click', () => { for (const k in st.db) st.db[k] = 0; st.asMade = false; save(); paint(); apply(); });
  $('copy').addEventListener('click', async () => {
    $('out').select();
    try { await navigator.clipboard.writeText($('out').value); $('copy').textContent = 'Copied'; } catch (e) { $('copy').textContent = 'Selected: copy it'; }
    setTimeout(() => { $('copy').textContent = 'Copy settings'; }, 1600);
  });

  // ---------- the picture: a live spectrum, log frequency, tinted Low | Mid | High ----------
  const cv = $('spec'), g2 = cv.getContext('2d'), css = getComputedStyle(document.documentElement);
  const col = (n) => css.getPropertyValue(n).trim();
  let bins = null;
  function draw() {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    g2.setTransform(dpr, 0, 0, dpr, 0, 0); g2.clearRect(0, 0, W, H);
    const lo = Math.log(30), hi = Math.log(16000), xOf = (f) => (Math.log(f) - lo) / (hi - lo) * W;
    const regions = [[30, EDGES[0], '--low'], [EDGES[0], EDGES[1], '--mid'], [EDGES[1], 16000, '--high']];
    for (const [a, b, c] of regions) { g2.globalAlpha = 0.1; g2.fillStyle = col(c); g2.fillRect(xOf(a), 0, xOf(b) - xOf(a), H); }
    g2.globalAlpha = 1; g2.font = '13px system-ui, sans-serif'; g2.textBaseline = 'top';
    for (const [a, b, c] of regions) { g2.fillStyle = col(c); g2.fillText(c === '--low' ? 'Low' : c === '--mid' ? 'Mid' : 'High', xOf(a) + 6, 6); }
    g2.fillStyle = col('--dim'); g2.textBaseline = 'bottom';
    for (const [f, t] of (W < 420 ? [[100, '100'], [1000, '1k'], [10000, '10k']] : [[50, '50'], [100, '100 Hz'], [500, '500'], [1000, '1k'], [5000, '5k'], [10000, '10k']])) g2.fillText(t, xOf(f) + 2, H - 4);
    if (an && eng) {
      if (!bins) bins = new Float32Array(an.frequencyBinCount);
      an.getFloatFrequencyData(bins);
      const hz = eng.ctx.sampleRate / an.fftSize, cols = Math.max(48, Math.floor(W / 5)), w = W / cols;
      for (let i = 0; i < cols; i++) {
        const f0 = Math.exp(lo + (hi - lo) * i / cols), f1 = Math.exp(lo + (hi - lo) * (i + 1) / cols);
        let m = -100; for (let k = Math.floor(f0 / hz); k <= Math.ceil(f1 / hz) && k < bins.length; k++) m = Math.max(m, bins[k]);
        const h = Math.max(0, (m + 100) / 90) * (H - 24), fc = (f0 + f1) / 2;
        g2.fillStyle = col(fc < EDGES[0] ? '--low' : fc < EDGES[1] ? '--mid' : '--high');
        g2.fillRect(i * w + 0.5, H - 20 - h, w - 1, h);
      }
    }
    requestAnimationFrame(draw);
  }
  paint(); requestAnimationFrame(draw);

  // for the page's check (test/mix-tuner-check.js): what is on the engine's knobs right now
  window.MixTuner = { st, GROUPS, started: () => !!eng, analyser: () => an, faders: () => (eng ? eng.band.snapshot() : null) };
}
