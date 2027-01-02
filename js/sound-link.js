// sound-link.js — carries the sounds you shaped (piano, sax, bass, kick) to another device in a link. No account, no server.
//
//   SoundLink.make()              { url, names } of your saved sounds, or null when none is shaped
//   SoundLink.share()             the share sheet on a phone, or copied. -> what to tell the person
//   SoundLink.asked()             the sounds this page was opened with: { sax: { print, tune }, … } or null
//   SoundLink.offer(sent, { box, wear, done })   asks first, in `box`. Nothing is saved until "Use these sounds" is tapped, and
//                                 "Put back what I had" undoes it until the page closes. wear() = saved sounds changed, play them
//
// It is its own link, never part of a shared song, so a song you send a friend does not carry your sounds.
// A link can come from a stranger: only known sounds, known sliders and numbers from -1 to 1 get through.
(function (global) {
  'use strict';
  const L = global.SongLink, M = global.MySounds, FOUR = ['bright', 'body', 'loud', 'start'];
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k), isBag = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const saved = () => { try { return localStorage.getItem(M.KEY); } catch (e) { return null; } };
  function clean(x) {
    const out = {}; if (!isBag(x)) return out;
    for (const id in global.Band.LIVE) {
      const s = has(x, id) && x[id], tune = {}; if (!isBag(s) || !isBag(s.tune) || !/^[0-9a-z]{1,8}$/.test(s.print)) continue;
      for (const k of id === 'kick' ? M.FIELDS : FOUR) { const v = has(s.tune, k) && s.tune[k]; if (Number.isFinite(v) && v) tune[k] = Math.max(-1, Math.min(1, v)); }
      if (Object.keys(tune).length) out[id] = { print: s.print, tune };
    }
    return out;
  }
  const parse = (text) => { try { return JSON.parse(text); } catch (e) { return null; } };
  function namesOf(sounds) {
    const n = Object.keys(sounds).map((id) => global.Band.LIVE[id].label.toLowerCase());
    return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
  }
  function make() {
    const mine = clean(parse(saved())); if (!Object.keys(mine).length) return null;
    return { url: L.base() + 'phone.html?sound=' + L.b64(JSON.stringify(mine)), names: namesOf(mine) };
  }
  async function share() {
    const m = make(); if (!m) return 'Nothing to send yet: change a sound first, then press this.';
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'My sounds · Melthead', url: m.url }); return 'Shared.'; } catch (e) { if (e && e.name === 'AbortError') return ''; }
    }
    try { await navigator.clipboard.writeText(m.url); return 'Link copied, with your ' + m.names + '. Send it to yourself, open it on your phone and tap Use these sounds.'; }
    catch (e) { return 'Copy this link: ' + m.url; }
  }
  function asked() {
    const q = new URLSearchParams(location.search).get('sound'); if (!q) return null;
    try { return clean(JSON.parse(L.unb64(q))); } catch (e) { return {}; }
  }
  function offer(sent, o) {
    const box = o.box, make1 = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const head = make1('div', 'label gold', 'Your sounds'), words = make1('div', 'hint'), row = make1('div', 'row'); words.setAttribute('role', 'status');
    const button = (cls, text, fn) => { const b = make1('button', 'btn ' + cls, text); b.type = 'button'; b.onclick = fn; return b; };
    const show = (text, ...buttons) => { words.textContent = text; row.replaceChildren(...buttons); };
    const close = () => { box.hidden = true; if (o.done) o.done(); };
    // The address loses the sounds once you answered, so a reload does not ask again.
    const forget = () => { const q = new URLSearchParams(location.search); q.delete('sound'); const s = q.toString(); try { history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + location.hash); } catch (e) { /* only asks again */ } };
    box.replaceChildren(head, words, row); box.hidden = false;
    const prints = M.prints(), fits = {}, old = {}; for (const id in sent) (sent[id].print === prints[id] ? fits : old)[id] = sent[id];
    const missed = Object.keys(old).length ? ' The ' + namesOf(old) + ' was made with another version of the app and stays as it is here.' : '';
    if (!Object.keys(fits).length) {
      forget(); show(missed ? 'These sounds were made with another version of the app. Close this page, open the link again, and if it still says this, make a new link.' : 'This link is damaged. Nothing was changed. Make a new one in the Mixer.', button('', 'OK', close)); return;
    }
    const mine = clean(parse(saved())), same = Object.keys(fits).every((id) => mine[id] && JSON.stringify(mine[id]) === JSON.stringify(fits[id]));
    if (same) { forget(); show('This phone already has your ' + namesOf(fits) + '.' + missed, button('', 'OK', close)); return; }
    const replaces = Object.keys(fits).some((id) => mine[id]);
    show('This link brings a ' + namesOf(fits) + ' shaped in the Mixer. Use them on this phone, on the keys and in the songs?' + (replaces ? ' They replace the ones here.' : '') + missed,
      button('primary grow', 'Use these sounds', () => {
        const before = saved(), was = parse(before), after = JSON.stringify(Object.assign({}, isBag(was) ? was : {}, fits));
        try { localStorage.setItem(M.KEY, after); } catch (e) { show('This browser is not saving, so nothing was changed.', button('', 'OK', close)); return; }
        M.setInSongs(true); forget(); o.wear();
        show('Done. Your ' + namesOf(fits) + ' now play here. To hear the songs as made, use the switch in Mix.', button('primary grow', 'OK', close), button('', 'Put back what I had', () => {
          if (saved() !== after) { show('Your sounds were changed since, so they are left alone.', button('', 'OK', close)); return; }
          try { if (before === null) localStorage.removeItem(M.KEY); else localStorage.setItem(M.KEY, before); } catch (e) { /* stays */ }
          o.wear(); show('Back to what this phone had.', button('', 'OK', close));
        }));
      }), button('', 'No thanks', () => { forget(); close(); }));
  }
  global.SoundLink = { make, share, asked, offer, clean };
})(window);
