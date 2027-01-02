// show-link.js — what the mixer page (index.html) offers to the light show window it opens (design/show-map.html).
//
// The show window reads this through `window.opener.ShowHost`, so both windows share one song and one clock: the show
// never plays its own band, and nothing has to be copied or synchronised between them.
// The mixer calls heard() and note(). They do nothing when no show is open, and a show window that was closed or
// crashed can never stop the music: whatever goes wrong on its side is caught here.
// Only works between two pages of the same site (the live site, or `just show`). Chrome keeps double-clicked files apart.
(function (global) {
  'use strict';
  let source = { player: () => null, ctx: () => null, silent: () => false };
  const host = {
    onEvent: null, onNote: null,                      // the show window sets these two
    connect(o) { source = Object.assign(source, o); },
    player: () => source.player(), ctx: () => source.ctx(),
    silent: (layer) => source.silent(layer),          // true = the band's copy of this instrument is quiet because you play it
    heard(e) { call('onEvent', e); },                 // one message from the engine, as the mixer's own screen gets it
    note(n) { call('onNote', n); },                   // your playing: { on, midi, vel, source, drum }
  };
  function call(name, arg) { if (!host[name]) return; try { host[name](arg); } catch (err) { host[name] = null; } }
  global.ShowHost = host;
})(window);
