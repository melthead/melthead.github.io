// kid-log.js — a diary of each play session in kid mode, kept ON THIS DEVICE ONLY.
//
// Why: a grown-up hands the tablet to a child and walks away. Afterwards they want to know two things: how the
// child played (how long, how many notes, how many fingers, which animals) and whether anything went wrong
// (the tablet pausing the sound, the tablet cancelling touches, beats the band skipped, the mix pinned at its
// loudest). This file counts those, writes them down in the browser's own storage, and turns them into a few
// plain sentences for the grown-up screen. Nothing is ever sent anywhere: the page has no server and asks the
// internet for nothing. Clearing the browser's data, or "Clear" on the grown-up screen, wipes it.
//
// ---- THE CONTRACT ----
//   begin(mode)            a session starts (the first Play). Does nothing if one is already open.
//   end()                  the session is over (time ran out). The next begin() opens a new one.
//   count(name, n)         add n (default 1) to a counter: notes, freezes, slow, fast, animalsOn
//   most(name, v)          keep the largest value seen: fingers
//   set(name, v)           mode: 'pads' | 'chords' | 'keys'
//   current()              the open session, or null
//   sessions()             every kept session, newest first (at most KEEP)
//   text()                 the kept sessions as plain sentences, newest first
//   clear()                forget everything
// It reads the engine only through PhoneAudio (js/phone-audio.js), and only to look: never to change the sound.
(function (global) {
  'use strict';
  const PA = global.PhoneAudio, KEY = 'kids.log', KEEP = 30, LOUD = 0.93;   // LOUD: the band and piano together reach 0.944 at most
  const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []; } catch (e) { return []; } };
  const store = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP))); } catch (e) { /* not kept, still plays */ } };
  let list = load(), cur = null, lastLate = 0, fingersDown = new Set(), wasRunning = true;

  function device() {
    const u = navigator.userAgent || '';
    if (/iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return 'iPad';
    if (/iPhone/.test(u)) return 'iPhone';
    if (/Android/.test(u)) return /Mobile/.test(u) ? 'Android phone' : 'Android tablet';
    return 'computer';
  }
  function save() { if (cur) { list = [cur].concat(list.filter((s) => s.id !== cur.id)); store(list); } }

  const api = {
    begin(mode) {
      if (cur) return;
      cur = { id: Date.now() + '-' + Math.floor(Math.random() * 1e6), t: Date.now(), device: device(), mode: mode || 'pads',
        secs: 0, notes: 0, fingers: 0, animalsMost: 0, allOnSecs: 0, freezes: 0, slow: 0, fast: 0,
        paused: 0, cancels: 0, late: 0, loudSecs: 0, done: false };
      const g = PA.get(); lastLate = g ? g.player.state.late : 0;
      save();
    },
    end() { if (!cur) return; cur.done = true; save(); cur = null; },
    count(name, n) { if (cur) cur[name] = (cur[name] || 0) + (n === undefined ? 1 : n); },
    most(name, v) { if (cur && v > (cur[name] || 0)) cur[name] = v; },
    set(name, v) { if (cur) cur[name] = v; },
    current: () => cur,
    sessions: () => list.slice(),
    clear() { list = []; store(list); if (cur) save(); },
    text() { return list.length ? list.map(describe).join('\n\n') : 'Nothing yet. Each time someone plays, a short note about it appears here.'; },
  };

  // Once a second while the band plays: time, how many animals are on, skipped beats, and whether the mix is pinned.
  setInterval(() => {
    if (!cur || !PA.isPlaying()) return;
    cur.secs++;
    const on = document.querySelectorAll('.friend.on').length;
    if (on > cur.animalsMost) cur.animalsMost = on;
    if (on === 10) cur.allOnSecs++;
    const late = PA.get().player.state.late;
    if (late > lastLate) cur.late += late - lastLate;
    lastLate = late;
    const vol = PA.volumeNow();
    if (vol > 0.01 && PA.peak() / vol >= LOUD) cur.loudSecs++;
    if (cur.secs % 5 === 0) save();
  }, 1000);

  // Fingers on the glass, anywhere on the page. A tablet's own gestures (four or five fingers swiping or pinching)
  // take the touches away from the page: the browser says so with "pointercancel".
  document.addEventListener('pointerdown', (e) => { fingersDown.add(e.pointerId); api.most('fingers', fingersDown.size); }, true);
  document.addEventListener('pointerup', (e) => { fingersDown.delete(e.pointerId); }, true);
  document.addEventListener('pointercancel', (e) => { fingersDown.delete(e.pointerId); api.count('cancels'); }, true);
  // The tablet pausing the sound (a call, a system gesture, another app). Counted once per pause.
  PA.on((e) => {
    if (e.type !== 'audio') return;
    const running = e.state === 'running';
    if (!running && wasRunning) api.count('paused');
    wasRunning = running;
  });
  // Leaving or hiding the page writes the diary down at once.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') save(); });
  global.addEventListener('pagehide', save);

  // ---------- the sentences ----------
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const times = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const mins = (s) => (s < 60 ? s + ' s' : Math.round(s / 60) + ' min');
  function describe(s) {
    const d = new Date(s.t), h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
    const when = DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ', ' + ((h + 11) % 12 + 1) + ':' + m + (h < 12 ? ' am' : ' pm');
    const head = when + ' · ' + s.device + ' · ' + mins(s.secs) + ' playing · ' + (s.mode === 'keys' ? 'piano keys' : s.mode === 'chords' ? 'chords' : 'pads') + (s.done ? ' · timer ran out' : '');
    const play = times(s.notes, 'note', 'notes') + ', up to ' + times(s.fingers, 'finger', 'fingers') + ' at once · up to ' + times(s.animalsMost, 'animal', 'animals') + ' on' +
      (s.allOnSecs ? ' (all ten for ' + mins(s.allOnSecs) + ')' : '') +
      (s.freezes || s.slow || s.fast ? ' · Freeze ' + s.freezes + '×, turtle ' + s.slow + '×, rabbit ' + s.fast + '×' : '');
    const bad = [];
    if (s.paused) bad.push('sound paused by the ' + s.device + ' ' + s.paused + '×');
    if (s.cancels) bad.push('touches taken away by the ' + s.device + ' ' + s.cancels + '×');
    if (s.late) bad.push(times(s.late, 'beat', 'beats') + ' skipped');
    if (s.loudSecs) bad.push('music squashed at its loudest for ' + mins(s.loudSecs));
    return head + '\n' + play + '\nProblems: ' + (bad.length ? bad.join(', ') : 'none');
  }
  api.describe = describe;
  global.KidLog = api;
})(window);
