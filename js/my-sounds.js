// my-sounds.js — the piano, sax, bass and kick as you shaped them in the Mixer or the Song Room, for every room that plays them.
//
// Saved under 'afroMixer.sounds' per sound: { print, tune: { bright, body, loud, start } }, each -1 to 1, 0 = as made.
// The kick has seven more: pump, length, fall, pitch, knock, click, grit (js/instruments.js, shapeKick).
// print is a fingerprint of how the sound was made. When the sound itself is rebuilt it no longer matches, and the
// sliders are left out instead of being applied twice. With nothing saved every sound plays exactly as made.
//
//   MySounds.read(print)       print(id) = the sound's fingerprint now  ->  { tunes: { piano: {…}, … }, rebuilt: ['sax'] }
//   MySounds.wear(band, set, setSong)   give a new band your sounds. set(id, tune) is optional (the phone pages go through PhoneAudio)
//                              setSong(id, tune): also on the song's own sax, bass and kick, unless you switched that off
//   MySounds.prints(band)      every sound's fingerprint now; without a band a silent one is made for it
//   MySounds.inSongs() / setInSongs(on)   the switch "yours / as made" for the songs, kept on this device. On unless you say no
//   MySounds.inTheSong(tunes)  which of these the songs can wear: the shaped sax, bass and kick (never the piano)
(function (global) {
  'use strict';
  const KEY = 'afroMixer.sounds', FIELDS = ['bright', 'body', 'loud', 'start', 'pump', 'length', 'fall', 'pitch', 'knock', 'click', 'grit'];
  function read(print) {
    const LIVE = global.Band.LIVE, tunes = {}, rebuilt = []; let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* none, blocked or unreadable: as made */ }
    for (const id in LIVE) {
      tunes[id] = {}; const s = saved && saved[id]; if (!s || typeof s !== 'object' || !s.tune) continue;
      if (s.print !== print(id)) { rebuilt.push(id); continue; }
      for (const k of FIELDS) if (Number.isFinite(s.tune[k])) tunes[id][k] = Math.max(-1, Math.min(1, s.tune[k]));
    }
    return { tunes, rebuilt };
  }
  const SWITCH = 'afroMixer.soundsInSongs';
  const prints = (band) => (band || global.Band.createBand(new OfflineAudioContext(2, 1, 44100))).soundPrints();
  const inSongs = () => { try { return localStorage.getItem(SWITCH) !== 'off'; } catch (e) { return true; } };
  const setInSongs = (on) => { try { if (on) localStorage.removeItem(SWITCH); else localStorage.setItem(SWITCH, 'off'); } catch (e) { /* until the page closes */ } };
  const inTheSong = (tunes) => Object.keys(tunes).filter((id) => id !== 'piano' && Object.values(tunes[id]).some(Boolean));
  function wear(band, set, setSong) {
    let prints = null; const { tunes } = read((id) => { prints = prints || band.soundPrints(); return prints[id]; });
    for (const id in tunes) if (Object.keys(tunes[id]).length) (set || ((i, t) => band.setSound(i, t)))(id, tunes[id]);
    if (setSong && inSongs()) for (const id of inTheSong(tunes)) setSong(id, tunes[id]);
  }
  global.MySounds = { KEY, FIELDS, read, wear, prints, inSongs, setInSongs, inTheSong };
})(window);
