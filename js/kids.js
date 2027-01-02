// kids.js — kid mode (kids.html): ten animal friends, eight rainbow pads, Freeze, turtle and rabbit.
//
// Who it is for: a four-to-five-year-old on a phone, with a grown-up nearby. So every rule here comes from
// "what would a small child do, and what must never happen":
//   - every tap answers at once (a child taps again if nothing happens), so animals switch with a mute
//     (30 ms) instead of the song's own On/Off switch (which waits for the next bar, about 2 seconds);
//   - no pad can play a wrong note: the pads only hold the five "always fits" notes of the song's key;
//   - every pad is equally loud wherever it is touched (a child reads "louder near the top" as random);
//   - it can never be louder than the grown-up allowed, and it can end by itself after a set time;
//   - nothing a child presses needs a grown-up to undo it. The grown-up screen opens only when the circles
//     in two opposite corners are held together for two seconds (one small hand cannot reach both) AND a sum
//     written in words is answered (which needs reading and times tables). What a child may choose freely, pads or
//     piano keys, is NOT behind it: a six-year-old learned the lock only because that choice was (2026-12-25);
//   - a child cannot get out sideways: the phone's Back does nothing here, and reloading the page does not
//     bring back a timer that ran out.
//
// All sound goes through PhoneAudio (js/phone-audio.js). This file never touches the engine's loudness,
// instrument switches or piano directly, so Freeze, the animals and the cap can never overwrite each other.
(function () {
  'use strict';
  const PA = window.PhoneAudio, C = window.Composer;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  // ---------- pictures (drawn here, so the page asks the internet for nothing) ----------
  const svg = (inner) => '<svg viewBox="0 0 64 64" aria-hidden="true">' + inner + '</svg>';
  const DARK = '#1B1B1F';
  const ART = {
    // Elephant, face on: two big ears, a trunk down the middle, two small tusks.
    elephant: svg('<ellipse cx="12" cy="26" rx="11" ry="16" fill="#7E93B5"/><ellipse cx="52" cy="26" rx="11" ry="16" fill="#7E93B5"/>' +
      '<ellipse cx="12.5" cy="27" rx="6" ry="11" fill="#F4A9BC"/><ellipse cx="51.5" cy="27" rx="6" ry="11" fill="#F4A9BC"/>' +
      '<ellipse cx="32" cy="26" rx="16" ry="17" fill="#A9BAD6"/>' +
      '<path d="M24 39q-2 8 3 10M40 39q2 8-3 10" stroke="#fff" stroke-width="3.6" fill="none" stroke-linecap="round"/>' +
      '<path d="M32 34V48Q32 57 42 55" stroke="#A9BAD6" stroke-width="9.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M28.5 42h7M28.5 47h7" stroke="#7E93B5" stroke-width="1.6" stroke-linecap="round"/>' +
      '<circle cx="25" cy="24" r="2.7" fill="' + DARK + '"/><circle cx="39" cy="24" r="2.7" fill="' + DARK + '"/>'),
    // Woodpecker: red cap, long beak, holding on to a tree trunk.
    woodpecker: svg('<rect x="48" y="3" width="13" height="58" rx="5" fill="#9A6B3F"/>' +
      '<path d="M52 10v7M57 30v8M52 47v7" stroke="#6E4A28" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M25 50L15 63l10-2 8-9z" fill="#3D4A63"/>' +
      '<ellipse cx="31" cy="40" rx="10.5" ry="15" transform="rotate(14 31 40)" fill="#F3F0EA"/>' +
      '<ellipse cx="26.5" cy="42" rx="7" ry="12.5" transform="rotate(14 26.5 42)" fill="#3D4A63"/>' +
      '<path d="M38 43h10M37 49h11" stroke="#F5B841" stroke-width="2.6" stroke-linecap="round"/>' +
      '<circle cx="35" cy="20" r="10.5" fill="#F3F0EA"/>' +
      '<path d="M24.6 19A10.5 10.5 0 0 1 44 14.5Q35 13 24.6 19z" fill="#E5484D"/><path d="M29 13L18 6l7 12z" fill="#E5484D"/>' +
      '<path d="M44 16.5L57 21 44 25.5z" fill="#F5B841"/>' +
      '<circle cx="38.5" cy="19.5" r="2.3" fill="' + DARK + '"/>'),
    // Seal, sitting up and clapping its two flippers together.
    seal: svg('<ellipse cx="18" cy="58" rx="10" ry="4.5" fill="#5F8DB3"/><ellipse cx="46" cy="58" rx="10" ry="4.5" fill="#5F8DB3"/>' +
      '<ellipse cx="32" cy="45" rx="17" ry="16" fill="#8FB8D8"/><ellipse cx="32" cy="50" rx="10" ry="10" fill="#D9ECF7"/>' +
      '<circle cx="32" cy="19" r="14.5" fill="#8FB8D8"/>' +
      '<ellipse cx="24" cy="43" rx="11" ry="5.2" transform="rotate(-38 24 43)" fill="#5F8DB3"/><ellipse cx="40" cy="43" rx="11" ry="5.2" transform="rotate(38 40 43)" fill="#5F8DB3"/>' +
      '<path d="M23 24l-9-2M23 27l-9 2M41 24l9-2M41 27l9 2" stroke="#D9ECF7" stroke-width="1.5" stroke-linecap="round"/>' +
      '<circle cx="28.3" cy="25" r="4.6" fill="#D9ECF7"/><circle cx="35.7" cy="25" r="4.6" fill="#D9ECF7"/>' +
      '<ellipse cx="32" cy="22" rx="2.8" ry="2.1" fill="' + DARK + '"/>' +
      '<circle cx="25.5" cy="16.5" r="2.8" fill="' + DARK + '"/><circle cx="38.5" cy="16.5" r="2.8" fill="' + DARK + '"/>'),
    // Rattlesnake: a zig-zag body, a red forked tongue, and the gold rattle at the end of its tail.
    rattlesnake: svg('<path d="M18 54H44Q54 54 54 45.5Q54 37 44 37H28Q19 37 19 28.5Q19 20 28 20H38" stroke="#7BD85A" stroke-width="10" fill="none" stroke-linecap="round"/>' +
      '<path d="M22 54H44Q54 54 54 45.5Q54 37 44 37H28Q19 37 19 28.5Q19 20 28 20H34" stroke="#3E9B3A" stroke-width="4.5" fill="none" stroke-linecap="round" stroke-dasharray="0.1 9"/>' +
      '<path d="M51 20h6l3-3M57 20l3 3" stroke="#E5484D" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<ellipse cx="44" cy="19" rx="9.5" ry="7.5" fill="#7BD85A"/><circle cx="46" cy="16.5" r="2.4" fill="' + DARK + '"/>' +
      '<g fill="#F5B841" stroke="#A8730F" stroke-width="1.2"><ellipse cx="11.5" cy="51" rx="4.8" ry="4"/><ellipse cx="7.5" cy="45" rx="4.2" ry="3.6"/><ellipse cx="5.5" cy="39.5" rx="3.4" ry="3"/></g>'),
    // Cricket: long feelers and one big folded jumping leg.
    cricket: svg('<path d="M49 30Q46 12 32 7M53 30Q55 14 62 10" stroke="#4FA83D" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
      '<path d="M37 44l-3 12M45 44l3 12" stroke="#4FA83D" stroke-width="3" stroke-linecap="round"/>' +
      '<ellipse cx="30" cy="40" rx="19" ry="8.5" fill="#9BE15D"/><ellipse cx="26" cy="36.5" rx="15" ry="5" fill="#4FA83D"/>' +
      '<path d="M15 23L7 57M7 57h7" stroke="#4FA83D" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M29 42L15 23" stroke="#6CC24A" stroke-width="8.5" stroke-linecap="round"/>' +
      '<circle cx="49" cy="37" r="9" fill="#9BE15D"/><circle cx="52" cy="35" r="2.7" fill="' + DARK + '"/>' +
      '<path d="M49 42q3 2 6 0" stroke="#2F7A2A" stroke-width="1.6" fill="none" stroke-linecap="round"/>'),
    // Whale: big blue body, tail up, a spout of water.
    whale: svg('<path d="M27 25V15M27 16q-4-7-10-4M27 16q4-7 10-4" stroke="#9CCBFF" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      '<path d="M40 33Q50 33 52 22" stroke="#4F9CFF" stroke-width="9" fill="none" stroke-linecap="round"/>' +
      '<ellipse cx="46" cy="17" rx="7" ry="4" transform="rotate(25 46 17)" fill="#4F9CFF"/><ellipse cx="57" cy="17" rx="7" ry="4" transform="rotate(-25 57 17)" fill="#4F9CFF"/>' +
      '<ellipse cx="27" cy="40" rx="23" ry="15" fill="#4F9CFF"/>' +
      '<path d="M5.5 45Q13 55 27 55Q41 55 48 46Q37 51 26 50Q14 49 5.5 45z" fill="#CFE6FF"/>' +
      '<circle cx="15" cy="36" r="2.7" fill="#10243F"/><path d="M8 42q5 4 11 2" stroke="#10243F" stroke-width="2" fill="none" stroke-linecap="round"/>'),
    // Frog, face on: two eyes on top of its head and a wide smile.
    frog: svg('<ellipse cx="14" cy="56" rx="9" ry="4.5" fill="#3EA34A"/><ellipse cx="50" cy="56" rx="9" ry="4.5" fill="#3EA34A"/>' +
      '<circle cx="19" cy="18" r="10" fill="#5CCB5F"/><circle cx="45" cy="18" r="10" fill="#5CCB5F"/>' +
      '<ellipse cx="32" cy="38" rx="25" ry="19" fill="#5CCB5F"/><ellipse cx="32" cy="48" rx="14" ry="7.5" fill="#C8F2A0"/>' +
      '<circle cx="19" cy="18" r="6.5" fill="#fff"/><circle cx="45" cy="18" r="6.5" fill="#fff"/>' +
      '<circle cx="20" cy="19" r="3.3" fill="' + DARK + '"/><circle cx="44" cy="19" r="3.3" fill="' + DARK + '"/>' +
      '<path d="M16 35Q32 46 48 35" stroke="#1E6B2A" stroke-width="2.8" fill="none" stroke-linecap="round"/>'),
    // Cat, face on: pointed ears, whiskers, a pink nose.
    cat: svg('<path d="M9 6l5 25 17-13z" fill="#FF9A3C"/><path d="M55 6l-5 25-17-13z" fill="#FF9A3C"/>' +
      '<path d="M13.5 13l3 12 8-6z" fill="#FFC2CF"/><path d="M50.5 13l-3 12-8-6z" fill="#FFC2CF"/>' +
      '<ellipse cx="32" cy="38" rx="23" ry="20" fill="#FF9A3C"/>' +
      '<path d="M32 19v7M26 20l1 6M38 20l-1 6" stroke="#D9701A" stroke-width="2.4" stroke-linecap="round"/>' +
      '<path d="M17 45H4M17 48L5 52M47 45H60M47 48L59 52" stroke="#FFF3E2" stroke-width="1.6" stroke-linecap="round"/>' +
      '<ellipse cx="32" cy="46" rx="11" ry="8" fill="#FFF3E2"/>' +
      '<ellipse cx="22" cy="35" rx="3" ry="4.2" fill="' + DARK + '"/><ellipse cx="42" cy="35" rx="3" ry="4.2" fill="' + DARK + '"/>' +
      '<path d="M28.8 41h6.4L32 44.6z" fill="#F27A9B"/><path d="M32 44.6V47M32 47q-3 3-6 1M32 47q3 3 6 1" stroke="#7A3E10" stroke-width="1.6" fill="none" stroke-linecap="round"/>'),
    // Songbird: round and yellow, beak wide open, a music note coming out.
    songbird: svg('<path d="M14 40L1 33l3 14z" fill="#FF9A3C"/><path d="M24 54v7M32 54v7" stroke="#FF7A59" stroke-width="2.6" stroke-linecap="round"/>' +
      '<circle cx="28" cy="38" r="17" fill="#FFD23C"/><ellipse cx="32" cy="45" rx="10" ry="8" fill="#FFF1B0"/>' +
      '<path d="M12 35Q23 29 31 40Q23 50 13 45z" fill="#FF9A3C"/>' +
      '<path d="M42 30l14-4-11 10z" fill="#FF7A59"/><path d="M45 36l9 7-12-1z" fill="#FF7A59"/>' +
      '<circle cx="36" cy="30" r="2.7" fill="' + DARK + '"/>' +
      '<circle cx="49.5" cy="16" r="3.4" fill="#F2EEE8"/><path d="M52.8 16V4.5l7 2.5v4" stroke="#F2EEE8" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
    // Fireflies: a little beetle whose tail glows, with twinkles around it.
    fireflies: svg('<circle cx="19" cy="42" r="17" fill="#FFE36B" opacity=".25"/>' +
      '<ellipse cx="30" cy="21" rx="6" ry="13" transform="rotate(-24 30 21)" fill="#CFE8FF"/><ellipse cx="40" cy="20" rx="6" ry="13" transform="rotate(14 40 20)" fill="#E6F3FF"/>' +
      '<path d="M53 31l6-6M54 36l8-1" stroke="#E08A5B" stroke-width="2" stroke-linecap="round"/>' +
      '<ellipse cx="19" cy="42" rx="11" ry="10" fill="#FFE36B"/><ellipse cx="36" cy="38" rx="11" ry="8.5" fill="#E08A5B"/><circle cx="49" cy="35" r="6.5" fill="#A85A32"/>' +
      '<circle cx="51" cy="33.5" r="1.8" fill="#fff"/>' +
      '<path d="M10 4l1.6 4.9 4.9 1.6-4.9 1.6L10 17l-1.6-4.9-4.9-1.6 4.9-1.6z" fill="#FFE36B"/>' +
      '<path d="M55 47l1.8 5.2 5.2 1.8-5.2 1.8L55 61l-1.8-5.2-5.2-1.8 5.2-1.8z" fill="#FFE36B"/>' +
      '<circle cx="58" cy="9" r="5.5" fill="#FFE36B" opacity=".3"/><circle cx="58" cy="9" r="2.8" fill="#FFE36B"/>'),
    turtle: svg('<path d="M9 42l-7 5 8 1z" fill="#8CCF7E"/><rect x="13" y="43" width="9" height="12" rx="4.5" fill="#8CCF7E"/><rect x="35" y="43" width="9" height="12" rx="4.5" fill="#8CCF7E"/>' +
      '<path d="M42 40V33h10v7z" fill="#8CCF7E"/><circle cx="54" cy="33" r="8" fill="#8CCF7E"/>' +
      '<path d="M7 45Q7 20 28 20Q49 20 49 45z" fill="#3F9A55"/><path d="M28 21V44M17 25l-4 19M39 25l4 19" stroke="#2B7340" stroke-width="2.2" stroke-linecap="round"/>' +
      '<rect x="5" y="41" width="46" height="5.5" rx="2.75" fill="#2B7340"/>' +
      '<circle cx="56.5" cy="31" r="2" fill="' + DARK + '"/><path d="M55 36.5q3 1.5 5-.5" stroke="#2B7340" stroke-width="1.5" fill="none" stroke-linecap="round"/>'),
    rabbit: svg('<circle cx="8" cy="39" r="5.5" fill="#fff"/><ellipse cx="18" cy="55" rx="11" ry="4.5" fill="#D5CEC3"/><ellipse cx="39" cy="54" rx="4.5" ry="6" fill="#D5CEC3"/>' +
      '<ellipse cx="39" cy="13" rx="4.3" ry="12.5" transform="rotate(-14 39 13)" fill="#F2EEE8"/><ellipse cx="49" cy="12" rx="4.3" ry="12.5" transform="rotate(8 49 12)" fill="#F2EEE8"/>' +
      '<ellipse cx="39" cy="13" rx="1.9" ry="8.5" transform="rotate(-14 39 13)" fill="#FFC2CF"/><ellipse cx="49" cy="12" rx="1.9" ry="8.5" transform="rotate(8 49 12)" fill="#FFC2CF"/>' +
      '<ellipse cx="26" cy="42" rx="18" ry="12.5" fill="#F2EEE8"/><circle cx="45" cy="31" r="10.5" fill="#F2EEE8"/>' +
      '<circle cx="48" cy="29" r="2.3" fill="' + DARK + '"/><circle cx="55" cy="32.5" r="1.8" fill="#F27A9B"/>'),
    play: svg('<path d="M18 10v44l36-22z" fill="currentColor"/>'),
    stop: svg('<rect x="13" y="13" width="38" height="38" rx="7" fill="currentColor"/>'),
    lock: svg('<rect x="12" y="28" width="40" height="30" rx="7" fill="currentColor"/><path d="M21 28V20a11 11 0 0 1 22 0v8" stroke="currentColor" stroke-width="6" fill="none"/>'),
    pads: svg('<rect x="6" y="6" width="24" height="24" rx="7" fill="#4F9CFF"/><rect x="34" y="6" width="24" height="24" rx="7" fill="#FF7AD1"/><rect x="6" y="34" width="24" height="24" rx="7" fill="#FF5A5A"/><rect x="34" y="34" width="24" height="24" rx="7" fill="#FFD23C"/>'),
    piano: svg('<rect x="4" y="10" width="56" height="44" rx="6" fill="#F2EEE8"/><path d="M22.7 12v40M41.3 12v40" stroke="#8A847B" stroke-width="2"/><rect x="16.5" y="10" width="12.5" height="26" rx="2.5" fill="' + DARK + '"/><rect x="35" y="10" width="12.5" height="26" rx="2.5" fill="' + DARK + '"/>'),
    finger: svg('<circle cx="32" cy="32" r="9" fill="currentColor"/><circle cx="32" cy="32" r="20" stroke="currentColor" stroke-width="4" fill="none" opacity=".5"/>'),
  };

  // ---------- the band: one animal = one instrument, matched by the SOUND the animal makes ----------
  // hello = a tiny two-note greeting when the animal is switched on (steps of the pad scale, so it always fits).
  const ANIMALS = [
    { id: 'elephant', layer: 'kick', label: 'Stomp', hello: [0, 0] },        // heavy feet = the big drum
    { id: 'woodpecker', layer: 'drums', label: 'Tap', hello: [3, 3] },       // pecking on wood = hand drums
    { id: 'seal', layer: 'clap', label: 'Clap', hello: [2, 4] },             // flippers = hand claps
    { id: 'rattlesnake', layer: 'shaker', label: 'Shake', hello: [4, 3] },   // rattle = shaker
    { id: 'cricket', layer: 'hats', label: 'Tick', hello: [6, 6] },          // chirping = the ticking cymbals
    { id: 'whale', layer: 'bass', label: 'Bass', hello: [1, 0] },            // deep whale song = bass
    { id: 'frog', layer: 'pluck', label: 'Boing', hello: [0, 4] },           // boing = plucked notes
    { id: 'cat', layer: 'strings', label: 'Meow', hello: [5, 3] },           // a long meow = long string notes
    { id: 'songbird', layer: 'sax', label: 'Sing', hello: [4, 6] },          // singing = the melody
    { id: 'fireflies', layer: 'bells', label: 'Twinkle', hello: [7, 5] },    // twinkling lights = bells
  ];
  const ANIMAL_LAYERS = ANIMALS.map((a) => a.layer);
  const NOT_IN_KID_MODE = ['guitar', 'keys'];              // kept silent: ten clear switches are enough
  const START_ON = { elephant: true, rattlesnake: true, whale: true };
  const byLayer = {};
  for (const a of ANIMALS) { a.on = !!START_ON[a.id]; a.lastHit = 0; byLayer[a.layer] = a; }

  // ---------- state ----------
  const seed = +params.get('seed') || 1 + Math.floor(Math.random() * 99999);
  const song = C.makeSong('afro', seed);
  const now = { key: song.key, mode: song.mode, bpm: song.bpm };           // refreshed by the band at every bar
  let frozen = false, pace = null;                        // pace: 'slow' (turtle), 'fast' (rabbit) or null (the song's own speed)
  let finished = false;                                   // the play timer ran out and "All done" is showing

  // ---------- building the screen ----------
  $('friends').innerHTML = ANIMALS.map((a) => '<button class="friend" id="f-' + a.id + '" data-layer="' + a.layer + '" aria-label="' + a.id + '">' + ART[a.id] + '<span>' + a.label + '</span><i class="level"><b></b></i></button>').join('');
  for (const a of ANIMALS) a.el = $('f-' + a.id);
  $('crew').innerHTML = ['elephant', 'frog', 'cat', 'songbird', 'whale'].map((n) => ART[n]).join('');
  $('go').innerHTML = ART.play + '<span>Play</span>';
  $('lock').innerHTML = ART.lock;
  $('slow').innerHTML = ART.turtle + '<span>Slow</span>'; $('fast').innerHTML = ART.rabbit + '<span>Fast</span>';
  for (const s of document.querySelectorAll('.spot')) s.innerHTML = ART.finger;

  // Eight pads. In a tall phone they sit two by two with 1 and 2 at the bottom, like stairs going up
  // (--r, --c); on a tablet on its side four by four, 1 to 4 below (--wr, --wc).
  const COLORS = ['#FF5A5A', '#FF9A3C', '#FFD23C', '#7BD85A', '#3FD0B6', '#4F9CFF', '#9A7BFF', '#FF7AD1'];
  $('pads').innerHTML = COLORS.map((k, i) => '<button class="pad" data-i="' + i + '" style="--k:' + k + ';--r:' + (4 - Math.floor(i / 2)) + ';--c:' + (i % 2 + 1) + ';--n:' + (i + 1) + ';--wr:' + (2 - Math.floor(i / 4)) + ';--wc:' + (i % 4 + 1) + '">' + (i + 1) + '</button>').join('');

  // A press that works with several fingers at once. A phone only sends a "click" for a lone finger, so a child
  // holding a pad with one hand could not switch an animal with the other: these buttons answer on touch-down.
  // (The very first Play is different: phones only let sound START from a click, see the start screen below.)
  function press(el, fn) {
    el.addEventListener('pointerdown', (e) => { if (e.button > 0) return; e.preventDefault(); fn(); });
    el.addEventListener('click', (e) => { if (e.detail === 0) fn(); });   // keyboard and screen readers
  }

  // ---------- starting ----------
  function ensureStarted() {
    if (PA.started()) { PA.resume(); return; }
    PA.setCeiling(cap); PA.setVolume(1);                   // the grown-up's cap is in place before the first sound
    // Every animal's instrument is always being played by the engine; the animals only open and close a mute.
    for (const l of ANIMAL_LAYERS) PA.setForce(l, 'on');
    for (const l of NOT_IN_KID_MODE) PA.setForce(l, 'off');
    applyAnimals();
    PA.start({ setup(band, player) {
      player.load(song);
      player.setAutoMix(false);                            // one song that loops: no new song arrives, the speed never drifts
    } });
  }
  function play() {
    if (finished) return;
    ensureStarted();
    setFrozen(false); applyPace();
    PA.play(); armTimer(false); paint();
    window.KidLog && KidLog.begin(playOn);
  }
  function stop() { PA.stop(); PA.allNotesOff(); bandBack(); paint(); }
  $('go').addEventListener('click', () => { play(); $('start').classList.remove('on'); });   // a real click: the only thing an iPhone accepts to start sound
  press($('play'), () => { if (PA.isPlaying()) stop(); else play(); });

  // ---------- animals ----------
  function applyAnimals() {
    PA.setMute('kid', ANIMALS.filter((a) => !a.on).map((a) => a.layer));
    for (const a of ANIMALS) { a.el.classList.toggle('on', a.on); a.el.setAttribute('aria-pressed', a.on); }
  }
  function hello(a) {                                      // two quick soft notes on the pad sound, so the tap is heard at once
    if (!PA.started() || finished) return;
    a.hello.forEach((step, i) => setTimeout(() => {
      const m = padMidi(step); PA.noteOn(m, 0.45); setTimeout(() => PA.noteOff(m), 110);
    }, i * 120));
  }
  function flip(a) {
    a.on = !a.on; a.lastHit = performance.now(); applyAnimals(); refreshWaiting();
    if (a.on) hello(a);
    if (!PA.isPlaying()) play();
  }
  // The mixer a child can use (2026-12-25): slide a finger up or down on an animal and it gets louder or softer, and
  // bigger or smaller with it. It never reaches silence: an animal that looks on can always be heard. The levels are
  // not remembered, so a reload puts everything back, and the grown-up's cap still comes after all of this.
  const SOFTEST = 0.3, LOUDEST = 1.5;                      // 1 = as the song has it
  function setLevel(a, v) {
    a.level = Math.max(SOFTEST, Math.min(LOUDEST, v)); PA.setFader(a.layer, a.level);
    a.el.style.setProperty('--size', (a.level < 1 ? 0.6 + 0.4 * (a.level - SOFTEST) / (1 - SOFTEST) : 1 + 0.12 * (a.level - 1) / (LOUDEST - 1)).toFixed(3));
    a.el.style.setProperty('--level', ((a.level - SOFTEST) / (LOUDEST - SOFTEST)).toFixed(3));
  }
  // One finger, two meanings. Switching ON happens at the touch. Switching OFF waits until the finger lifts, because
  // the finger may be about to slide, and cutting the sound first would be wrong. A small child's tap wobbles, so a
  // quick touch that moved only a little is still a tap.
  const SLIDE_PX = 12, WOBBLE_PX = 26, TAP_MS = 250;
  for (const a of ANIMALS) {
    let g = null;                                          // the finger on this animal: { id, y, from, t, far, wasOn, sliding }
    setLevel(a, 1);
    a.el.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return; e.preventDefault(); if (!PA.started() || g) return;
      try { a.el.setPointerCapture(e.pointerId); } catch (err) { /* fine without it */ }
      g = { id: e.pointerId, y: e.clientY, from: a.level, t: performance.now(), far: 0, wasOn: a.on, sliding: false };
      if (!a.on) flip(a);
    });
    a.el.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const up = g.y - e.clientY; g.far = Math.max(g.far, Math.abs(up));
      if (!g.sliding && g.far < SLIDE_PX) return;
      if (!g.sliding) { g.sliding = true; g.y -= Math.sign(up) * SLIDE_PX; }   // start from here, so nothing jumps
      const travel = Math.max(120, a.el.offsetHeight * 1.6);                   // a taller button (a tablet) = finer control
      setLevel(a, g.from + (g.y - e.clientY) / travel * (LOUDEST - SOFTEST));
    });
    a.el.addEventListener('pointerup', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const was = g; g = null;
      if (was.sliding && (was.far >= WOBBLE_PX || performance.now() - was.t > TAP_MS)) return;
      if (was.sliding) setLevel(a, was.from);
      if (was.wasOn && a.on) flip(a);
    });
    for (const type of ['pointercancel', 'lostpointercapture']) a.el.addEventListener(type, (e) => { if (g && e.pointerId === g.id) g = null; });
    a.el.addEventListener('click', (e) => { if (e.detail === 0 && PA.started()) flip(a); });   // keyboard and screen readers
  }
  function bounce(a) {
    a.lastHit = performance.now(); a.el.classList.remove('wait'); a.el.classList.add('hit');
    clearTimeout(a.hitTimer); a.hitTimer = setTimeout(() => a.el.classList.remove('hit'), 120);
  }
  // The songbird only sings in about half the bars. An animal that is on but has had nothing to play for a
  // whole bar "breathes" slowly, so it looks like it is waiting for its turn, not broken.
  function refreshWaiting() {
    const barMs = 4 * 60000 / now.bpm, t = performance.now(), live = PA.isPlaying() && !frozen;
    for (const a of ANIMALS) a.el.classList.toggle('wait', live && a.on && (t - a.lastHit > barMs || !PA.audible(a.layer)));
  }
  setInterval(refreshWaiting, 400);

  // ---------- pads and piano keys ----------
  // Five notes that fit every chord of the song (steps 1, 3, 4, 5, 7 of its scale), going up over eight pads.
  // The lowest pad is the song's home note, placed so all eight stay in a comfortable, never shrill range.
  const STEPS = [0, 3, 5, 7, 10, 12, 15, 17];
  const PAD_LOUDNESS = 0.7;                                // one finger alone, the same wherever it touches
  const home = () => (now.key <= 6 ? 60 + now.key : 48 + now.key);
  function padMidi(i) { return home() + STEPS[i]; }       // lowest 55, highest 83
  // Piano keys, because a child who asks "where are the keys?" means keys that LOOK like a piano: white keys with
  // black keys between them in twos and threes. Every key, black ones too, plays a note of the same five-note
  // scale, going up from left to right, so nothing can sound wrong. (A real piano's black keys sit BETWEEN two
  // white notes; here the next note of the scale simply follows, which a child cannot hear as anything but up.)
  // Eight white keys on a wide screen, six on a narrow phone, so a key is never narrower than a fingertip.
  const LADDER = [-9, -7, -5, -2, 0, 3, 5, 7, 10, 12, 15, 17, 19];   // steps from the home note: 13 notes, lowest 46, highest 85
  const LAYOUTS = { 8: 'WBWBWWBWBWBWW', 6: 'WBWBWWBWBW' };
  let keyWhites = 0;
  function keyMidi(i) { return home() + LADDER[(keyWhites === 6 ? 2 : 0) + i]; }
  function buildKeys() {
    const whites = $('keys').getBoundingClientRect().width >= 470 || !$('keys').getBoundingClientRect().width ? 8 : 6;
    if (whites === keyWhites || fingers.size) return;
    keyWhites = whites; let w = 0, html = '';
    LAYOUTS[whites].split('').forEach((c, i) => {
      if (c === 'W') { html += '<button class="key white" data-i="' + i + '" style="--k:' + COLORS[w % 8] + ';--c:' + (w + 1) + '" aria-label="key ' + (i + 1) + '"></button>'; w++; }
      else html += '<button class="key black" data-i="' + i + '" style="--k:' + COLORS[(w - 1) % 8] + ';--at:' + w + '" aria-label="key ' + (i + 1) + '"></button>';
    });
    $('keys').style.setProperty('--w', whites); $('keys').innerHTML = html;
  }

  // Rainbow chords (2026-12-25): one finger plays a whole chord. The seven chords of the song's key (js/chords.js)
  // without the tense "diminished" one leave six; pads 7 and 8 are the first two again, an octave up. Every chord is
  // stacked straight up from its root, so a higher pad still sounds higher. Notes stay between 50 and 83.
  function chordNotes(i) {
    const list = window.Chords.inKey(now.key, now.mode).filter((c) => !c.dim), c = list[i % list.length];
    const root = 50 + (now.key - 50 % 12 + 12) % 12 + (c.chord.root - now.key + 12) % 12 + 12 * Math.floor(i / list.length);
    return (c.chord.quality === 'maj' ? [0, 4, 7] : [0, 3, 7]).map((n) => root + n);
  }
  // The band plays chords of its own, and two different chords at once clash. So while a child plays chords, the
  // animals that play tunes rest (they breathe, "waiting") and the drums carry on. They come back on a bar line, after
  // at least one whole bar without a chord, so they do not jump in and out between two taps.
  const TUNES = ['bass', 'pluck', 'strings', 'sax', 'bells'];
  let quietBars = 0;
  function bandRests() { quietBars = 0; if (PA.isPlaying() && !PA.muteOf('chords')) { PA.setMute('chords', TUNES); refreshWaiting(); } }
  function bandBack() { if (PA.muteOf('chords')) { PA.setMute('chords', null); refreshWaiting(); } }
  function bandComesBack() { if ([...fingers.values()].some((f) => f.sounding)) quietBars = 0; else if (++quietBars >= 2) bandBack(); }   // 2 bar lines = one whole bar between them

  // Many small fingers at once. Each finger plays one note. A child pressing with both hands can have ten fingers
  // down; ten piano notes on top of a full band pushed the whole mix into its final soft clip (measured: the band
  // alone peaks at 0.88, ten fingers pinned it at the 0.944 ceiling, and the band was squashed under them). So at
  // most MAX_NOTES sound together: a new finger lets the oldest note go (its pad stays lit while it is held).
  const MAX_NOTES = 4;
  const fingers = new Map();                               // finger -> { el, notes, sounding }, the one that struck last at the end
  const relight = (el) => { if (el) el.classList.toggle('down', [...fingers.values()].some((f) => f.el === el)); };
  function hush(f) { if (f.sounding) for (const m of f.notes) PA.noteOff(m); f.sounding = false; }
  function strike(id, el, x, y) {                          // this finger is now on this pad or key: its old note ends, the new one starts
    const old = fingers.get(id); if (old) { hush(old); fingers.delete(id); relight(old.el); }
    const sounding = [...fingers.values()].filter((f) => f.sounding);
    const i = +el.dataset.i, chords = playOn === 'chords';
    if (sounding.length >= (chords ? 1 : MAX_NOTES)) hush(sounding[0]);          // one chord at a time: the newest finger wins
    const notes = chords ? chordNotes(i) : [playOn === 'keys' ? keyMidi(i) : padMidi(i)];
    if (chords) bandRests();
    fingers.set(id, { el, notes, sounding: true });
    const down = [...fingers.values()].filter((f) => f.el).length;
    for (const m of notes) PA.noteOn(m, PAD_LOUDNESS / Math.sqrt(chords ? notes.length : Math.min(6, down)));   // more notes at once: each one softer, so together they stay about as loud as one
    window.KidLog && KidLog.count('notes'); window.KidLog && KidLog.most('fingers', down);
    relight(el); burst(x, y, el.style.getPropertyValue('--k'), down > 3 ? 5 : 14);   // fewer sparks when the whole hand is down
  }
  function lift(id) { const f = fingers.get(id); if (!f) return; hush(f); fingers.delete(id); relight(f.el); }
  // Sliding (2026-12-25): a finger that moves from pad to pad plays each one it reaches, like a hand drawn along a
  // xylophone. Until then the pad that was touched first kept the finger to itself, so its note ended at its edge and
  // the next pad never heard about it. Now the whole playing area owns the finger, and asks what is under it.
  // In the gap between two pads the note holds; outside the area it stops, and coming back in plays again.
  function wire(area) {
    const under = (t) => (t && t.closest && area.contains(t) ? t.closest('.pad, .key') : null);
    area.addEventListener('pointerdown', (e) => {
      e.preventDefault(); if (e.button > 0 || !PA.started() || finished || fingers.has(e.pointerId)) return;
      try { area.setPointerCapture(e.pointerId); } catch (err) { /* the finger already left */ }
      const el = under(e.target);
      if (el) strike(e.pointerId, el, e.clientX, e.clientY); else fingers.set(e.pointerId, { el: null, notes: [], sounding: false });   // it landed in a gap: ready to slide
    });
    area.addEventListener('pointermove', (e) => {
      const f = fingers.get(e.pointerId); if (!f || finished) return;
      const el = under(document.elementFromPoint(e.clientX, e.clientY));
      if (el) { if (el !== f.el) strike(e.pointerId, el, e.clientX, e.clientY); return; }
      const r = area.getBoundingClientRect();
      if (f.el && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) { const was = f.el; hush(f); f.el = null; relight(was); }
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) area.addEventListener(type, (e) => lift(e.pointerId));
  }
  wire($('pads')); wire($('keys'));
  // What the child plays on: pads (the start), the same pads playing chords, or piano keys. The top-row button swaps pads
  // and piano, and its picture is what you get; coming back from the piano brings the same kind of pads (notes or chords)
  // as before. A grown-up can also choose among all three on the settings screen.
  let playOn = 'pads';
  function setPlayOn(v) {
    playOn = v === 'keys' || v === 'chords' ? v : 'pads'; letGo(); bandBack();
    if (playOn !== 'keys') save('kids.pads', playOn);      // the kind of pads to come back to from the piano
    $('kid').classList.toggle('keysmode', playOn === 'keys'); if (playOn === 'keys') { keyWhites = 0; buildKeys(); }
    const other = playOn === 'keys' ? 'pads' : 'piano';
    $('swap').innerHTML = ART[other]; $('swap').setAttribute('aria-label', other === 'pads' ? 'Play on rainbow pads' : 'Play on piano keys');
    window.KidLog && KidLog.set('mode', playOn);
  }
  press($('swap'), () => { setPlayOn(playOn === 'keys' ? load('kids.pads', 'pads') : 'keys'); save('kids.play', playOn); });
  // Turning the device moves every pad out from under the fingers: let the notes go. The music and the levels stay.
  let lastWidth = innerWidth;
  window.addEventListener('resize', () => { if (innerWidth !== lastWidth) { lastWidth = innerWidth; letGo(); } if (playOn === 'keys') buildKeys(); });
  // Leaving the page (a call, the home button) must never leave a note ringing.
  const letGo = () => { const lit = [...fingers.values()].map((f) => f.el); fingers.clear(); lit.forEach(relight); PA.allNotesOff(); };
  window.addEventListener('blur', letGo); document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') letGo(); });

  // ---------- Freeze / Go ----------
  // Freeze mutes the band but the band keeps counting, so Go lands exactly on the beat. The pads are not part
  // of the band, so a child can still play into the silence.
  function setFrozen(on) {
    frozen = on; PA.setMute('freeze', on ? window.Band.LAYERS : null);
    $('freeze').textContent = on ? 'Go!' : 'Freeze!'; $('freeze').classList.toggle('frozen', on);
    $('kid').classList.toggle('frozen', on); refreshWaiting();
  }
  press($('freeze'), () => {
    if (!PA.started()) return;
    if (!PA.isPlaying()) { play(); return; }               // nothing to freeze yet: the red button starts the band instead
    setFrozen(!frozen); if (frozen) window.KidLog && KidLog.count('freezes');
  });

  // ---------- turtle / rabbit ----------
  function applyPace() {
    const g = PA.get(); if (g) g.player.setTempo(pace === 'slow' ? 100 : pace === 'fast' ? 126 : song.bpm);
    $('slow').classList.toggle('on', pace === 'slow'); $('fast').classList.toggle('on', pace === 'fast');
  }
  press($('slow'), () => { pace = pace === 'slow' ? null : 'slow'; applyPace(); if (pace) window.KidLog && KidLog.count('slow'); });   // tapping the lit one again goes back to normal
  press($('fast'), () => { pace = pace === 'fast' ? null : 'fast'; applyPace(); if (pace) window.KidLog && KidLog.count('fast'); });

  function paint() {
    const p = PA.isPlaying();
    $('play').innerHTML = p ? ART.stop + '<span>Stop</span>' : ART.play + '<span>Play</span>';
    $('play').classList.toggle('playing', p); refreshWaiting();
  }

  // ---------- messages from the band ----------
  PA.on((e) => {
    if (e.type === 'bar') { now.key = e.key; now.mode = e.mode || now.mode; now.bpm = e.bpm; bandComesBack(); refreshWaiting(); }
    else if (e.type === 'hit') { const a = byLayer[e.layer]; if (a && PA.audible(e.layer)) bounce(a); }   // only animals you can hear dance
    else if (e.type === 'audio') $('paused').classList.toggle('on', e.state !== 'running');               // a call or another app took the sound
  });
  $('resume').addEventListener('click', () => { PA.resume(); });

  // ---------- sparks ----------
  // Cheap on purpose: a few dozen dots, and the drawing loop stops completely when there is nothing to draw,
  // so the music's timing is never starved on a slow phone.
  const cv = $('sparks'), g2 = cv.getContext('2d'), MAX_SPARKS = 90;
  let sparks = [], drawing = false, scale = 1;
  function sizeCanvas() { scale = Math.min(2, window.devicePixelRatio || 1); cv.width = Math.round(innerWidth * scale); cv.height = Math.round(innerHeight * scale); }
  window.addEventListener('resize', sizeCanvas); sizeCanvas();
  function burst(x, y, color, n) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (let i = 0; i < n; i++) {
      if (sparks.length >= MAX_SPARKS) sparks.shift();
      const a = Math.random() * Math.PI * 2, v = 1.5 + Math.random() * 4.5;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2.5, r: 2.5 + Math.random() * 4, life: 1, color });
    }
    if (!drawing) { drawing = true; requestAnimationFrame(draw); }
  }
  function draw() {
    g2.setTransform(scale, 0, 0, scale, 0, 0); g2.clearRect(0, 0, innerWidth, innerHeight);
    for (const s of sparks) { s.x += s.vx; s.y += s.vy; s.vy += 0.22; s.life -= 0.028; }
    sparks = sparks.filter((s) => s.life > 0);
    for (const s of sparks) { g2.globalAlpha = s.life; g2.fillStyle = s.color; g2.beginPath(); g2.arc(s.x, s.y, s.r * (0.4 + 0.6 * s.life), 0, 6.3); g2.fill(); }
    g2.globalAlpha = 1;
    // a held pad keeps a small trickle going
    if (fingers.size && Math.random() < 0.25 / fingers.size) for (const f of fingers.values()) { if (!f.el) continue; const r = f.el.getBoundingClientRect(); burst(r.left + r.width / 2, r.top + r.height / 2, f.el.style.getPropertyValue('--k'), 1); }
    if (sparks.length || fingers.size) requestAnimationFrame(draw); else drawing = false;
  }

  // ---------- the grown-up hold ----------
  // Step 1. Two spots in opposite corners of the screen, held by two different fingers for two seconds. Letting
  // either go, or the phone cancelling the touch, starts it over. The spots only change their outline when
  // touched: there is no filling ring or moving hint, because that would teach a watching child the trick.
  const HOLD_MS = 2000;
  function holdGate(root, onOpen) {
    const spots = Array.from(root.querySelectorAll('.spot')), held = [null, null]; let timer = null;
    const reset = () => { clearTimeout(timer); timer = null; };
    const clear = () => { held[0] = held[1] = null; for (const s of spots) s.classList.remove('down'); reset(); };
    spots.forEach((s, i) => {
      s.addEventListener('pointerdown', (e) => {
        e.preventDefault(); if (held[i] !== null) return;
        try { s.setPointerCapture(e.pointerId); } catch (err) { /* fine without it */ }
        held[i] = e.pointerId; s.classList.add('down');
        if (held[0] !== null && held[1] !== null && held[0] !== held[1]) timer = setTimeout(() => { clear(); onOpen(); }, HOLD_MS);
      });
      const up = (e) => { if (held[i] !== e.pointerId) return; held[i] = null; s.classList.remove('down'); reset(); };
      s.addEventListener('pointerup', up); s.addEventListener('pointercancel', up); s.addEventListener('lostpointercapture', up);
      s.addEventListener('pointermove', (e) => { const r = s.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) up(e); });
    });
    return clear;
  }

  // Step 2. A sum in words ("What is seven times eight?"), answered on ten number buttons. Why words: a child
  // who cannot read yet cannot know what is asked, and a child who copies a grown-up's fingers learns nothing,
  // because the numbers are new every time. The answer always has two digits and is only judged once both are
  // typed, so the page never says "right so far". One wrong answer closes it, and it closes by itself if left alone.
  // Times tables since 2026-12-25: a six-year-old could read and add. After a wrong answer the next sum waits 30 seconds
  // (written down, so a reload does not skip it), because 20 possible answers are few enough to guess your way through.
  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const SUM_WAIT_MS = 20000, WRONG_WAIT_MS = 30000;
  const waitLeft = () => { const ms = WRONG_WAIT_MS - (Date.now() - +load('kids.wrong', 0)); return ms > 0 && ms <= WRONG_WAIT_MS ? ms : 0; };   // a clock that was set back must not lock anyone out
  let sumAnswer = '', sumTyped = '', sumThen = null, sumTimer = null;
  $('sumKeys').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => '<button class="btn" data-d="' + d + '">' + d + '</button>').join('');
  function closeSum() { clearTimeout(sumTimer); sumThen = null; sumAnswer = sumTyped = ''; $('sumTyped').textContent = ''; $('sum').classList.remove('on'); }
  function askSum(then) {
    clearTimeout(sumTimer); $('sumTyped').textContent = ''; $('sum').classList.add('on');
    const wait = waitLeft(); $('sumKeys').style.visibility = wait ? 'hidden' : '';
    if (wait) {                                            // too soon after a wrong answer: say so, then ask by itself
      sumThen = null; $('sumAsk').textContent = 'That was not it. A new question comes here in half a minute.';
      sumTimer = setTimeout(() => askSum(then), wait + 50); return;
    }
    const big = 6 + Math.floor(Math.random() * 4), small = 3 + Math.floor(Math.random() * 7);   // answers from 18 to 81
    const pair = Math.random() < 0.5 ? [big, small] : [small, big];
    sumAnswer = String(big * small); sumTyped = ''; sumThen = then;
    $('sumAsk').textContent = 'What is ' + WORDS[pair[0]] + ' times ' + WORDS[pair[1]] + '?';
    sumTimer = setTimeout(closeSum, SUM_WAIT_MS);
  }
  // These answer on the finished tap (a click), not on touch-down like the playing buttons. The last digit puts
  // this card away, and a touch-down handler would let the rest of that same tap fall through to whatever is
  // underneath: the Play button, or "Loud" on the settings sheet.
  for (const b of document.querySelectorAll('#sumKeys .btn')) b.addEventListener('click', () => {
    if (!sumThen) return;
    sumTyped += b.dataset.d; $('sumTyped').textContent = sumTyped;
    clearTimeout(sumTimer); sumTimer = setTimeout(closeSum, SUM_WAIT_MS);
    if (sumTyped.length < sumAnswer.length) return;
    const right = sumTyped === sumAnswer, then = sumThen;
    closeSum(); if (right) then(); else save('kids.wrong', Date.now());
  });
  $('sumClose').addEventListener('click', closeSum);

  // The small lock only SHOWS the two corner spots. A child who taps it gets a card that goes away again by itself.
  let gateTimer = null;
  const closeGate = () => { clearTimeout(gateTimer); resetGate(); $('gate').classList.remove('on'); };
  const openGate = () => { letGo(); $('gate').classList.add('on'); clearTimeout(gateTimer); gateTimer = setTimeout(closeGate, 12000); };
  const resetGate = holdGate($('gate'), () => { closeGate(); askSum(() => { paintGrown(); $('grown').classList.add('on'); }); });
  press($('lock'), openGate);
  press($('gateClose'), closeGate);
  $('gate').addEventListener('pointerdown', (e) => { if (e.target === $('gate')) closeGate(); });   // a tap outside the card puts it away

  // ---------- grown-up settings: volume cap and play timer ----------
  const load = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };   // private browsing may refuse: use the safe default
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* not remembered, still works */ } };
  const forget = (k) => { try { localStorage.removeItem(k); } catch (e) { /* nothing was kept anyway */ } };
  const CAPS = [0.35, 0.6, 0.85, 1], MINUTES = [0, 5, 10, 15];
  // Loud unless a grown-up chose otherwise. It was Quiet (0.35, 9 dB under full) until 2026-12-25: on a real phone,
  // with the phone's own volume all the way up, that was too soft to play with.
  let cap = +load('kids.cap', 0.85); if (CAPS.indexOf(cap) < 0) cap = 0.85;
  // How far the child's own notes stand out in front of the band: [their volume, how far the band dips under them].
  // Measured above 400 Hz (what a phone's speaker can play), one finger tapping against all ten animals: at Normal the
  // notes are only level with the band. The volume is at its top from Loud on, so Loudest dips the band further.
  const NOTES = { normal: [1.6, 0.6], loud: [2.5, 0.5], loudest: [2.5, 0.35] };
  let notesLevel = load('kids.notes', 'loud'); if (!Object.prototype.hasOwnProperty.call(NOTES, notesLevel)) notesLevel = 'loud';
  const applyNotes = () => { PA.setPianoVolume(NOTES[notesLevel][0]); PA.setTalkover(NOTES[notesLevel][1]); };
  applyNotes();
  let minutes = +load('kids.timer', 0); if (MINUTES.indexOf(minutes) < 0) minutes = 0;
  PA.setCeiling(cap);
  setPlayOn(load('kids.play', 'pads'));
  function paintGrown() {
    for (const b of document.querySelectorAll('#capOpts .pill')) b.classList.toggle('gold', +b.dataset.cap === cap);
    for (const b of document.querySelectorAll('#notesOpts .pill')) b.classList.toggle('gold', b.dataset.notes === notesLevel);
    for (const b of document.querySelectorAll('#timerOpts .pill')) b.classList.toggle('gold', +b.dataset.min === minutes);
    for (const b of document.querySelectorAll('#playOpts .pill')) b.classList.toggle('gold', b.dataset.play === playOn);
    if (window.KidLog) $('logText').textContent = KidLog.text();
  }
  for (const b of document.querySelectorAll('#playOpts .pill')) b.addEventListener('click', () => { setPlayOn(b.dataset.play); save('kids.play', playOn); paintGrown(); });
  // The diary of play sessions (js/kid-log.js). Copy puts it on the clipboard to paste into a message; if the
  // browser refuses, the words are selected so a long press can copy them.
  $('logCopy').addEventListener('click', () => {
    const t = window.KidLog ? KidLog.text() : '', sel = () => { const r = document.createRange(); r.selectNodeContents($('logText')); const w = getSelection(); w.removeAllRanges(); w.addRange(r); };
    try { navigator.clipboard.writeText(t).then(() => { $('logCopy').textContent = 'Copied'; setTimeout(() => { $('logCopy').textContent = 'Copy'; }, 1500); }, sel); } catch (e) { sel(); }
  });
  $('logClear').addEventListener('click', () => { if (window.KidLog) KidLog.clear(); paintGrown(); });
  $('logOpen').addEventListener('click', () => { paintGrown(); $('logSheet').classList.add('on'); });
  $('logClose').addEventListener('click', () => $('logSheet').classList.remove('on'));
  for (const b of document.querySelectorAll('#capOpts .pill')) b.addEventListener('click', () => { cap = +b.dataset.cap; save('kids.cap', cap); PA.setCeiling(cap); paintGrown(); });
  for (const b of document.querySelectorAll('#notesOpts .pill')) b.addEventListener('click', () => { notesLevel = b.dataset.notes; save('kids.notes', notesLevel); applyNotes(); paintGrown(); });
  for (const b of document.querySelectorAll('#timerOpts .pill')) b.addEventListener('click', () => { minutes = +b.dataset.min; save('kids.timer', minutes); armTimer(true); paintGrown(); });
  $('grownClose').addEventListener('click', () => $('grown').classList.remove('on'));
  // The way back to the mixer REPLACES this page in the phone's history instead of adding to it, so the Back
  // trap below (which keeps a child in) cannot pull the grown-up back here.
  let leaving = false;
  $('toMixer').addEventListener('click', (e) => { e.preventDefault(); leaving = true; location.replace($('toMixer').getAttribute('href')); });

  // The play timer. It counts from the first Play (or from when the grown-up last chose a time), by the clock,
  // so stopping and starting does not buy more time. The moment it ends, and the fact that it has ended, are
  // written down on the phone: a child who reloads the page gets the same running timer, or the same "All done",
  // not a fresh start. Only the grown-up hold and sum wipe them.
  // They also wear off by themselves: an hour after the time ran out, "All done" belongs to a play session that is
  // long over, and a child opening the page the next morning must find Play, not a screen that looks broken.
  // Inside that hour a reload still shows "All done", so reloading cannot beat the timer. What is written down
  // under 'kids.done' is WHEN the time ran out, which is what the hour is counted from.
  // `?timer=3` in the address makes it 3 SECONDS with a short fade: that is only for the automatic check.
  const testSeconds = +params.get('timer') || 0;
  const FADE_MS = testSeconds ? 1200 : 8000;
  const WEARS_OFF_MS = 60 * 60000;
  let deadline = +load('kids.deadline', 0) || null, fading = false;
  const markDone = (when) => { if (!load('kids.done', '')) save('kids.done', when); };   // keeps the first time: a reload must not restart the hour
  function setDeadline(t) { deadline = t; if (t === null) forget('kids.deadline'); else save('kids.deadline', t); }
  function armTimer(restart) {
    if (deadline !== null && !restart) return;
    const secs = testSeconds || minutes * 60;
    setDeadline(secs && PA.started() ? Date.now() + secs * 1000 : null);
  }
  setInterval(() => { if (deadline !== null && !fading && !finished && Date.now() >= deadline) allDone(); }, 250);
  function showDone() {
    fading = false; finished = true; markDone(deadline || Date.now()); setDeadline(null);
    window.KidLog && KidLog.end();
    letGo(); PA.stop(); bandBack(); closeGate(); closeSum();
    $('grown').classList.remove('on'); $('logSheet').classList.remove('on'); $('start').classList.remove('on'); $('done').classList.add('on'); paint();
  }
  function allDone() {
    markDone(deadline || Date.now());                      // written before the fade: reloading during the fade must not escape it
    if (!PA.started()) { showDone(); return; }             // time ran out with no sound on (the page was reloaded): nothing to fade
    fading = true;
    const t0 = Date.now();
    const step = setInterval(() => {                       // a slow fade, so the end is gentle and not a shock
      const k = Math.min(1, (Date.now() - t0) / FADE_MS); PA.setVolume(1 - k);
      if (k < 1) return;
      clearInterval(step); showDone();
    }, 100);
  }
  // Only the grown-up hold and sum take "All done" away. Then everything is back as at the beginning.
  function backToStart() {
    finished = false; forget('kids.done'); setDeadline(null);
    $('done').classList.remove('on'); PA.setVolume(1); setFrozen(false); $('start').classList.add('on'); paint();
  }
  holdGate($('done'), () => askSum(backToStart));

  // ---------- Back must not leave kid mode ----------
  // The page that linked here (the mixer) has no volume cap and no timer, and one swipe from the screen edge
  // would take a child there. So this page puts extra steps of its own into the phone's history: Back lands on
  // one of them, still on this page, and the page steps forward again at once. A step is added on load and one
  // more on the first touch, because some browsers ignore history steps a page adds before anyone touched it.
  const trapId = Date.now() + '-' + Math.random(); let trapTop = 0;
  const onTrap = () => { const h = history.state; return !!h && h.kid === trapId && h.n === trapTop; };
  const pushTrap = () => { try { history.pushState({ kid: trapId, n: ++trapTop }, ''); } catch (e) { /* refused: Back works as usual */ } };
  pushTrap();
  document.addEventListener('pointerdown', pushTrap, { once: true, capture: true });
  window.addEventListener('popstate', () => {
    if (leaving || onTrap()) return;
    try { history.forward(); } catch (e) { /* the check below covers it */ }
    setTimeout(() => { if (!leaving && !onTrap()) pushTrap(); }, 300);   // nothing in front to step to: add a new step
  });

  // ---------- things a phone does that a toy must not ----------
  document.addEventListener('contextmenu', (e) => e.preventDefault());   // a long press opens no menu
  document.addEventListener('gesturestart', (e) => e.preventDefault());  // iPhone: no pinch-zoom
  document.addEventListener('dblclick', (e) => e.preventDefault());

  applyAnimals(); paintGrown(); paint();
  // A reload must not undo "All done": it shows at once, with no Start button, and no sound has been built.
  // ... unless the time ran out more than an hour ago: then it is forgotten and the page starts like new. (The
  // grown-up's timer choice, say "10 min", is kept, and counts from the next Play.)
  const endedAt = +load('kids.done', 0) || (deadline !== null && Date.now() >= deadline ? deadline : 0);
  if (endedAt && Date.now() - endedAt > WEARS_OFF_MS) backToStart();
  else if (endedAt) showDone();
})();
