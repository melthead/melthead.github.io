// song-link.js — a link that opens one exact song, ready to play. No account and no server: the song's code is in the link,
// and a song is made from its code. If you changed the song (the Song Room), your changes travel in the link too.
//
//   SongLink.make(song, tweak)     the address (tweak: a saved entry of js/song-tweaks.js, or nothing) -> { url, whole }
//                                  whole = false: your changes were too long for a link, so it plays the song as made
//   SongLink.asked()               the song this page was opened with: { song, tweak } or null
//   SongLink.share(song, tweak)    the phone's own share sheet, or copied. -> what to tell the person, or '' if they closed it
//
// The changes in a link come from a stranger: SongTweaks.clean keeps only what it understands. Nothing from a link is saved.
(function (global) {
  'use strict';
  const HOME = 'https://melthead.github.io/', MAX = 6000;
  // A link to your own computer works for nobody else, so from there it points at the public site.
  const base = () => (/^https:$/.test(location.protocol) ? new URL('.', location.href).href : HOME);
  // Base64 with the three characters an address cannot carry swapped out.
  const swap = (s, from, to) => s.split(from).join(to);
  const b64 = (text) => swap(swap(swap(btoa(String.fromCharCode(...new TextEncoder().encode(text))), '+', '-'), '/', '_'), '=', '');
  const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(swap(swap(s, '-', '+'), '_', '/')), (c) => c.charCodeAt(0)));

  function make(song, tweak) {
    const T = global.SongTweaks, plain = base() + 'phone.html?song=' + song.styleId + '-' + song.seed, t = T && tweak ? T.clean(tweak) : null;
    if (!t || !t.mine || T.isPlain(t)) return { url: plain, whole: true };
    const small = {}; for (const k of Object.keys(t)) if (k !== 'mine' && Object.keys(t[k]).length) small[k] = t[k];
    const url = plain + '&v=' + b64(JSON.stringify(small));
    return url.length > MAX ? { url: plain, whole: false } : { url, whole: true };
  }
  function asked() {
    const C = global.Composer, T = global.SongTweaks, q = new URLSearchParams(location.search), m = /^([a-z]+)-(\d{1,9})$/i.exec(q.get('song') || ''), id = m && m[1].toLowerCase();
    if (!m || !Object.prototype.hasOwnProperty.call(C.STYLES, id)) return null;
    let tweak = null; if (T && q.get('v')) { try { tweak = T.clean(JSON.parse(unb64(q.get('v')))); if (T.isPlain(tweak)) tweak = null; } catch (e) { tweak = null; } }
    return { song: C.makeSong(id, +m[2]), tweak };
  }
  async function share(song, tweak) {
    const { url, whole } = make(song, tweak), note = whole ? '' : ' Your changes were too long for a link, so it plays the song as made.';
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: song.name + ' · Melthead', text: 'Listen to "' + song.name + '"', url }); return 'Shared.' + note; }
      catch (e) { if (e && e.name === 'AbortError') return ''; }
    }
    try { await navigator.clipboard.writeText(url); return 'Link copied. It opens "' + song.name + '", ready to play.' + note; }
    catch (e) { return 'Copy this link: ' + url; }
  }
  global.SongLink = { make, asked, share, base, b64, unb64 };            // the last three: js/sound-link.js
})(window);
