// mac-save.js — sends what you saved in this browser to a folder on your own computer, a few seconds after every change.
//
// Only when the page comes from serve.py on this computer (http://localhost:8123). On the public site it does nothing at all:
// nothing you save ever leaves your device from there. The folder is my-saves/ (see serve.py).
//
//   MacSave.state()     'off' (not served by serve.py) | 'saved' | 'waiting' | 'failed'
//   MacSave.at()        when the last save landed, as "14:05"
//   MacSave.on(fn)      told whenever that changes
(function (global) {
  'use strict';
  const HERE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.protocol === 'http:', EVERY = 4000;
  const MINE = /^(afroMixer|mixer|songRoom|songDesk|djDeck|drumKnobs|mixTuner|showMap|taste|jams)\./;      // never the kid page's diary (kids.log)
  let state = HERE ? 'waiting' : 'off', when = '', sent = null, busy = false; const fns = [];
  const tell = (s) => { if (s === state) return; state = s; for (const f of fns) f(s); };
  function gather() { const raw = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (MINE.test(k)) raw[k] = localStorage.getItem(k); } } catch (e) { return null; } return raw; }
  async function save() {
    if (busy) return; const raw = gather(); if (!raw || !Object.keys(raw).length) return;
    const now = JSON.stringify(Object.keys(raw).sort().map((k) => [k, raw[k]])); if (now === sent) return;
    busy = true; if (state === 'saved') tell('waiting');
    try {
      // `backup` is the file the Mixer's "Load a backup" understands; `raw` is every saved entry as it is.
      const r = await fetch('/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: 'melthead', made: new Date().toISOString(), page: location.pathname, backup: global.MyStuff ? JSON.parse(global.MyStuff.pack()) : null, raw }) });
      if (r.ok) { when = (await r.json()).at; sent = now; tell('saved'); } else tell(r.status === 500 ? 'failed' : 'off');      // off: an older server that cannot save
    } catch (e) { tell('failed'); }
    busy = false;
  }
  if (HERE) { setTimeout(save, 500); setInterval(save, EVERY); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); }); }
  global.MacSave = { state: () => state, at: () => when, on: (f) => fns.push(f), save };
})(window);
