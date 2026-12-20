{
const $ = id => document.getElementById(id);
// Inside the Android app, the native side plays the audio (so it keeps going in the
// background and stays in step with Android Auto), listens for voice and keeps the screen on.
const NATIVE = window.RadioNative || null;
const nat = (fn, ...a) => { try { return NATIVE && NATIVE[fn](...a); } catch { } };
const KEY = 'radio.presets.v1', VKEY = 'radio.vol', CKEY = 'radio.current', WKEY = 'radio.wake';
const MAX = 10;

// Starting presets. "find" is what we ask Radio Browser for; "url" is a fallback if the lookup fails.
const SEED = [
  { name: 'BBC Radio 2', find: 'BBC Radio 2', cc: 'GB',
    url: 'https://as-hls-ww-live.akamaized.net/pool_74208725/live/ww/bbc_radio_two/bbc_radio_two.isml/bbc_radio_two-audio%3d96000.norewind.m3u8' },
  { name: 'BBC Radio 4', find: 'BBC Radio 4', cc: 'GB',
    url: 'https://as-hls-ww-live.akamaized.net/pool_55057080/live/ww/bbc_radio_fourfm/bbc_radio_fourfm.isml/bbc_radio_fourfm-audio%3d96000.norewind.m3u8' },
  { name: 'Heart', find: 'Heart UK', cc: 'GB', url: 'https://media-ssl.musicradio.com/HeartUK' },
  { name: 'Hits Radio', find: 'Hits Radio', cc: 'GB', url: '' },
  { name: 'Greatest Hits Radio', find: 'Greatest Hits Radio', cc: 'GB', url: '' },
  { name: 'Fun Kids', find: 'Fun Kids', cc: 'GB', url: '' },
  { name: 'Absolute 80s', find: 'Absolute 80s', cc: 'GB', url: '' },
  { name: 'FIP', find: 'FIP', cc: 'FR', url: 'https://icecast.radiofrance.fr/fip-hifi.aac' },
  { name: 'Classic FM', find: 'Classic FM', cc: 'GB', url: 'https://media-ssl.musicradio.com/ClassicFM' },
  { name: 'Capital', find: 'Capital UK', cc: 'GB', url: 'https://media-ssl.musicradio.com/CapitalUK' },
];

const MIRRORS = ['de1', 'de2', 'fi1', 'nl1'].map(m => `https://${m}.api.radio-browser.info`);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = n => esc((n || '?').replace(/^BBC\s+/i, '').split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase());
const tileCls = s => s.tile === 'dark' ? ' dk' : '';
// logos come through our own /api/logo, so blocked hosts still show and white logos can be measured
const logoSrc = u => /^https?:\/\//i.test(u || '') ? '/api/logo?u=' + encodeURIComponent(u) : (u || '');
const logoHTML = s => s.logo ? `<img src="${esc(logoSrc(s.logo))}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('b'),{textContent:'${initials(s.name)}'}))">` : `<b>${initials(s.name)}</b>`;

let presets, cur = 0, playing = false, hls = null, wantWake = true, lock = null;
let profile = null; // {id, name}
const audio = new Audio();
audio.preload = 'none';
const PKEY = 'radio.profile';
const pkey = () => KEY + '.' + (profile?.id ?? 'local');
const seed = () => SEED.map(s => ({ ...s, logo: '' }));

function load() {
  try { profile = JSON.parse(localStorage.getItem(PKEY)); } catch { }
  loadLocal();
  try { const v = localStorage.getItem(VKEY); if (v !== null) audio.volume = $('vol').value = +v; } catch { }
  try { wantWake = localStorage.getItem(WKEY) !== 'off'; } catch { }
}
function loadLocal() {
  presets = null;
  try { presets = JSON.parse(localStorage.getItem(pkey())); } catch { }
  if (!Array.isArray(presets) || !presets.length) presets = seed();
  try { cur = Math.min(+localStorage.getItem(CKEY + '.' + (profile?.id ?? 'local')) || 0, presets.length - 1); } catch { cur = 0; }
}

/* ---------- shared presets (Cloudflare D1 via /api) ---------- */
async function api(path, opts = {}) {
  const r = await fetch('/api' + path, { ...opts, headers: { 'content-type': 'application/json' } });
  if (!r.ok) throw new Error('api ' + r.status);
  return r.json();
}
let pushT;
function save() {
  try { localStorage.setItem(pkey(), JSON.stringify(presets, (k, v) => k === '_checking' ? undefined : v)); } catch { }
  nat('presetsChanged', JSON.stringify(presets));
  if (!profile) return;
  clearTimeout(pushT);
  pushT = setTimeout(() => api(`/people/${profile.id}/presets`, { method: 'PUT', body: JSON.stringify(presets) }).catch(() => { }), 600);
}
async function pull() {
  if (!profile) return;
  try {
    const list = await api(`/people/${profile.id}/presets`);
    if (list.length) { presets = list; try { localStorage.setItem(pkey(), JSON.stringify(presets)); } catch { } }
    else save(); // new profile: give it the starting ten
    cur = Math.min(cur, presets.length - 1);
    render(); lookupAll(false);
  } catch { /* offline or no server: carry on with the copy on this device */ }
}
function setProfile(p) {
  profile = p;
  try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch { }
  $('who').textContent = p.name;
  nat('profile', p.id, p.name);
  if (playing) toggle();
  loadLocal(); render(); pull();
}
async function openPick() {
  $('pickmsg').textContent = 'Each person gets their own ten presets.';
  $('people').innerHTML = '<li>Loading…</li>';
  $('pick').showModal();
  try {
    const people = await api('/people');
    $('people').innerHTML = people.map(p => `<li><button data-id="${p.id}" data-n="${esc(p.name)}" class="${profile?.id === p.id ? 'me' : ''}">${esc(p.name)}</button></li>`).join('');
  } catch { $('people').innerHTML = ''; $('pickmsg').textContent = 'Can’t reach the server, so profiles aren’t available just now. Your presets on this device still work.'; }
}
$('people').addEventListener('click', e => {
  const b = e.target.closest('[data-id]'); if (!b) return;
  setProfile({ id: +b.dataset.id, name: b.dataset.n }); $('pick').close();
});
$('addp').onclick = async () => {
  const name = $('newname').value.trim(); if (!name) return;
  try { const p = await api('/people', { method: 'POST', body: JSON.stringify({ name }) }); $('newname').value = ''; setProfile(p); $('pick').close(); }
  catch { $('pickmsg').textContent = 'Couldn’t add that name just now.'; }
};
$('who').onclick = openPick;
$('pickclose').onclick = () => $('pick').close();

/* ---------- Radio Browser lookup ---------- */
async function rb(path) {
  // through our own server first (works inside the Android app), then the directory direct
  if (path.startsWith('/json/stations/search?')) {
    try {
      const r = await fetch('/api/search?' + path.split('?')[1], { headers: { 'Accept': 'application/json' } });
      if (r.ok) return await r.json();
    } catch { }
  }
  for (const m of MIRRORS) {
    try {
      const r = await fetch(m + path, { headers: { 'Accept': 'application/json' } });
      if (r.ok) return await r.json();
    } catch { }
  }
  throw new Error('Station directory unreachable');
}
async function search(q, cc) {
  const p = new URLSearchParams({ name: q, order: 'votes', reverse: 'true', limit: '20', hidebroken: 'true' });
  if (cc) p.set('countrycode', cc);
  return rb('/json/stations/search?' + p);
}
// Pick the station that is the one asked for, not a spin-off. Searching "Fun Kids" also
// finds "Fun Kids Junior"; searching "Heart UK" finds "Heart 80s". So: exact name wins;
// otherwise prefer names with every word asked for and the fewest extra words, and never
// a spin-off (junior, 80s, xmas…) unless asked for. Ties go to most votes.
const SPINOFF = /\b(junior|kids?|extra|xtra|plus|chill|dance|xmas|christmas|unwind|relax|party|throwback|classic|gold|country|hits?|70s|80s|90s|00s|2000s|lite|soft|rock|indie|jazz|news|talk|sport|\d)\b/;
const words = t => t.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean); // 80's → 80s
// words that don't have to appear in a match ('Heart UK' may be listed as plain 'Heart')
const OPTIONAL = new Set(['uk', 'fm', 'the', 'bbc']);
const FILLER = new Set(['radio', 'uk', 'fm', 'the', 'bbc', 'national', 'england', 'london', 'live', 'stream', 'aac', 'mp3', 'hd', 'hq']);
function pickBest(list, want) {
  const w = words(want), wj = w.join(' ');
  const exact = list.find(s => words(s.name).join(' ') === wj);
  if (exact) return exact;
  let best = null, bestScore = -1e9;
  list.forEach((s, i) => {
    const n = words(s.name);
    if (!w.filter(x => !OPTIONAL.has(x)).every(x => n.includes(x))) return;
    const extra = n.filter(x => !w.includes(x));
    if (extra.some(x => SPINOFF.test(x))) return; // never a spin-off we didn't ask for
    let score = -i * 0.1; // list comes sorted by votes
    score -= extra.filter(x => !FILLER.has(x)).length * 10;
    score -= extra.length; // fewer extra words of any kind
    if (score > bestScore) { bestScore = score; best = s; }
  });
  return best; // no proper match: null, so the app shows initials rather than a wrong logo
}
// The open directory is patchy for UK stations (missing logos, unofficial relays), so the
// starting stations have known-good logos (each station's own site icon) and, where the
// directory's link is unofficial, the official stream. These win over the directory.
const icon = d => `https://www.google.com/s2/favicons?domain=${d}&sz=256`;
const KNOWN = {
  'heart uk': { logo: icon('heart.co.uk') },
  'absolute 80s': { logo: icon('absoluteradio.co.uk'), search: 'Absolute Radio 80s' }, // listed under its full name
  'hits radio': { logo: 'https://upload.wikimedia.org/wikipedia/en/5/59/Hits_Radio_2024.svg' },
  'classic fm': { logo: icon('classicfm.com') },
  'fip': { logo: icon('radiofrance.fr') },
  'capital uk': { url: 'https://media-ssl.musicradio.com/CapitalUK', logo: icon('capitalfm.com') },
  'fun kids': { logo: icon('funkidslive.com') },
};
const LOOKV = 'radio.lookup7.';
async function lookupAll(force) {
  let changed = false;
  // after a matching or logo fix, every device does one full refresh of links and logos
  let redo = false;
  try { redo = !localStorage.getItem(LOOKV + (profile?.id ?? 'local')); } catch { }
  if (redo) force = true;
  for (const s of presets) {
    if (!s.find || (!force && s.url && s.logo)) continue;
    const known = KNOWN[s.find.toLowerCase()] || {};
    let best = null;
    try { best = pickBest(await search(known.search || s.find, s.cc), known.search || s.find); } catch { }
    const url = known.url || best?.url_resolved || '';
    const lg = known.logo || best?.favicon || (force ? '' : s.logo); // no proper match: initials beat a wrong logo
    if (url && (force || !s.url) && url !== s.url) { s.url = url; changed = true; }
    if (lg !== s.logo) { s.logo = lg; delete s.tile; changed = true; } // new logo: measure its tile again
  }
  if (redo) try { localStorage.setItem(LOOKV + (profile?.id ?? 'local'), '1'); } catch { }
  if (changed) { save(); render(); }
  return changed;
}

/* ---------- dial ---------- */
const strip = $('strip');
// A logo that's white on see-through vanishes on a light tile. Measure it once and
// remember: mostly-light logos get a dark tile. Needs the logo host to allow it (CORS);
// if not, the tile can be set by hand in Presets.
function checkTile(s) {
  if (!s.logo || s.tile || s._checking) return;
  s._checking = true;
  const im = new Image(); im.crossOrigin = 'anonymous'; im.referrerPolicy = 'no-referrer';
  im.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, 32, 32);
      const d = x.getImageData(0, 0, 32, 32).data;
      let lum = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40) { lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; n++; }
      s.tile = n > 20 && lum / n > 215 ? 'dark' : 'light';
      delete s._checking; save(); if (s.tile === 'dark') render();
    } catch { delete s._checking; }
  };
  im.onerror = () => { delete s._checking; };
  im.src = logoSrc(s.logo);
}
function render() {
  presets.forEach(checkTile);
  strip.innerHTML = '<div class="pad"></div>' + presets.map((s, i) =>
    `<button class="st${i === cur ? ' cur' : ''}" data-i="${i}"><span class="no">${i + 1}</span><span class="lg${tileCls(s)}">${logoHTML(s)}</span><span class="nm">${esc(s.name)}</span></button>`
  ).join('') + '<div class="pad"></div>';
  // each station is as wide as its logo plus a small gap, so neighbours sit close
  const lg = Math.max(120, $('dial').clientHeight - 44);
  strip.style.setProperty('--lg', lg + 'px');
  // pads let first/last station reach the needle
  const w = strip.querySelector('.st')?.offsetWidth || 0;
  strip.querySelectorAll('.pad').forEach(p => p.style.flex = `0 0 calc(50% - ${w / 2}px)`);
  showNow();
  requestAnimationFrame(() => goTo(cur, 'auto'));
}
function goTo(i, behavior = 'smooth') {
  const el = strip.querySelector(`.st[data-i="${i}"]`);
  if (el) strip.scrollTo({ left: el.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2, behavior });
}
function centred() {
  const mid = strip.scrollLeft + strip.clientWidth / 2;
  let best = 0, d = Infinity;
  strip.querySelectorAll('.st').forEach(el => {
    const dd = Math.abs(el.offsetLeft + el.offsetWidth / 2 - mid);
    if (dd < d) { d = dd; best = +el.dataset.i; }
  });
  return best;
}
let st;
strip.addEventListener('scroll', () => {
  const i = centred();
  strip.querySelectorAll('.st').forEach(el => el.classList.toggle('cur', +el.dataset.i === i));
  clearTimeout(st);
  st = setTimeout(() => { if (i !== cur) tune(i); }, 350); // settle on a station, then tune
}, { passive: true });
strip.addEventListener('click', e => {
  const b = e.target.closest('.st'); if (!b) return;
  const i = +b.dataset.i;
  if (i === cur) toggle(); else { goTo(i); tune(i); }
});
$('prev').onclick = () => { const i = centred(); if (i > 0) goTo(i - 1); };
$('next').onclick = () => { const i = centred(); if (i < presets.length - 1) goTo(i + 1); };
addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'ArrowLeft') $('prev').click();
  if (e.key === 'ArrowRight') $('next').click();
  if (e.key === ' ') { e.preventDefault(); toggle(); }
});

/* ---------- playback ---------- */
function showNow() {
  const s = presets[cur] || {};
  $('title').textContent = s.name || 'Radio';
  $('logo').innerHTML = logoHTML(s); $('logo').classList.toggle('dk', s.tile === 'dark');
}
function status(t, live) { $('stxt').textContent = t; $('live').classList.toggle('on', !!live); }
function setIcon() {
  $('pi').innerHTML = playing ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>' : '<path d="M7 4l13 8-13 8z"/>';
  $('play').setAttribute('aria-label', playing ? 'Stop' : 'Play');
}
// Each start() gets a number; events from an older attempt (e.g. while you swipe past
// stations) are ignored, so switching never shows a false error.
let gen = 0, tries = 0, retryT = null;
function stopStream() {
  gen++; clearTimeout(retryT);
  if (hls) { hls.destroy(); hls = null; }
  audio.pause(); audio.removeAttribute('src'); audio.load();
}
/* ---------- buffering ----------
   How many seconds of audio to hold in hand before playing. More = rides out longer
   signal gaps (mid Wales), at the cost of a longer wait to start and being further behind live. */
const BKEY = 'radio.buffer';
let bufSecs = 10;
try { const v = localStorage.getItem(BKEY); if (v !== null) bufSecs = +v; } catch { }
let ownBuffer = false; // true when we feed the player ourselves (MediaSource), so we handle dropouts

async function start(isRetry = false) {
  if (NATIVE) {
    if (!presets[cur]?.url) { status('No stream link yet — open Presets to set one'); return; }
    playing = true; setIcon(); status('Tuning…');
    nat('play', JSON.stringify(presets), cur);
    return;
  }
  const s = presets[cur];
  if (!s?.url) { status('No stream link yet — open Presets to set one'); return; }
  if (!isRetry) tries = 0;
  stopStream();
  const g = gen;
  playing = true; setIcon(); ownBuffer = false;
  status(isRetry ? 'Reconnecting…' : 'Tuning…');
  const isHls = /\.m3u8(\?|$)/i.test(s.url);
  try {
    if (isHls && window.Hls?.isSupported()) {
      // hls.js rather than the phone's built-in player, so the buffer size is ours to set
      hls = new Hls({
        liveDurationInfinity: true, liveMaxLatencyDuration: 900, maxLiveSyncPlaybackRate: 1,
        maxBufferLength: 60, maxMaxBufferLength: Math.max(180, bufSecs * 2), backBufferLength: 30,
        manifestLoadingMaxRetry: 6, levelLoadingMaxRetry: 6, fragLoadingMaxRetry: 10, fragLoadingRetryDelay: 1000,
      });
      hls.on(Hls.Events.ERROR, (_, d) => {
        if (!d.fatal || g !== gen) return;
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR) { status('Signal lost — playing from buffer'); hls.startLoad(); setTimeout(() => g === gen && audio.readyState < 2 && trouble(g), 30000); }
        else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else trouble(g);
      });
      ownBuffer = true;
      hls.loadSource(s.url); hls.attachMedia(audio);
    } else if (isHls) {
      audio.src = s.url;
    } else if (window.MediaSource && await feedStream(s.url, g)) {
      if (g !== gen) return;
      ownBuffer = true;
      return; // feedStream starts playback once the buffer is full
    } else {
      if (g !== gen) return;
      audio.src = s.url;
    }
    await audio.play();
    if (g !== gen) return;
    tries = 0; media();
  } catch (e) {
    if (g !== gen || e?.name === 'AbortError') return; // superseded by a newer tune
    if (e?.name === 'NotAllowedError') { playing = false; setIcon(); status('Tap play to listen'); return; }
    trouble(g);
  }
}

// Plain MP3/AAC streams: download them ourselves into a MediaSource so we can hold a
// cushion of audio, and keep reconnecting underneath it when the signal drops.
// Returns false if the station won't allow it (no CORS, odd format); the caller then
// falls back to the phone's own player.
async function feedStream(url, g) {
  let dead = false; // set when we hand the station to the phone's player
  let first;
  try { first = await fetch(url, { cache: 'no-store' }); } catch { return false; }
  if (g !== gen) { try { first.body?.cancel(); } catch { } return true; }
  const ct = (first.headers.get('content-type') || '').toLowerCase();
  const mime = /aac/.test(ct) ? 'audio/aac' : /mpeg|mp3/.test(ct) ? 'audio/mpeg' : null;
  if (!first.ok || !first.body || !mime || !MediaSource.isTypeSupported(mime)) { try { first.body?.cancel(); } catch { } return false; }

  const ms = new MediaSource();
  audio.src = URL.createObjectURL(ms);
  await new Promise(r => ms.addEventListener('sourceopen', r, { once: true }));
  if (g !== gen) { try { first.body.cancel(); } catch { } return true; }
  const sb = ms.addSourceBuffer(mime);
  sb.mode = 'sequence'; // a reconnect just carries on from where the audio got to
  const queue = [];
  let started = false;
  const ahead = () => { const b = audio.buffered; return b.length ? b.end(b.length - 1) - audio.currentTime : 0; };
  const pump = () => {
    if (g !== gen || dead || sb.updating || !queue.length) return;
    // keep memory in check: drop audio already played
    if (audio.currentTime > 60 && sb.buffered.length && sb.buffered.start(0) < audio.currentTime - 45) {
      try { sb.remove(0, audio.currentTime - 30); return; } catch { }
    }
    try { sb.appendBuffer(queue.shift()); } catch (e) { if (e.name === 'QuotaExceededError') { queue.length = 0; } }
  };
  const begin = note => {
    if (started || g !== gen) return;
    started = true;
    if (note) status(note);
    audio.play().then(() => { if (g === gen) { tries = 0; media(); } })
      .catch(e => { if (g === gen && e?.name === 'NotAllowedError') { playing = false; setIcon(); status('Tap play to listen'); } });
  };
  sb.addEventListener('updateend', () => {
    pump();
    if (g !== gen || started) return;
    const a = ahead();
    const startAt = Math.max(Math.min(bufSecs, 10), 0.5); // quick start; the rest builds while playing
    status(`Buffering ${Math.floor(a)} of ${Math.ceil(startAt)}s…`);
    if (a >= startAt) begin();
  });
  // Never sit in silence: if the buffer stops filling, play what we have;
  // if nothing arrives at all, hand the station to the phone's own player.
  const t0 = Date.now();
  let lastA = 0, lastGrow = Date.now();
  const watch = setInterval(() => {
    if (g !== gen || started) { clearInterval(watch); return; }
    const a = ahead(), waited = (Date.now() - t0) / 1000;
    if (a > lastA + 0.2) { lastA = a; lastGrow = Date.now(); }
    const still = (Date.now() - lastGrow) / 1000;
    if (a < 0.5 && waited > 8) {
      clearInterval(watch); ownBuffer = false; dead = true;
      try { first.body?.cancel(); } catch { }
      audio.src = url;
      audio.play().then(() => { if (g === gen) { tries = 0; media(); } }).catch(() => g === gen && trouble(g));
      return;
    }
    if (a >= 0.5 && (still > 6 || waited > Math.min(bufSecs, 10) + 20)) { clearInterval(watch); begin(`Playing with ${Math.floor(a)}s buffered`); }
  }, 1000);
  // download loop: read until the connection dies, then reconnect, for as long as this station is on
  (async () => {
    let res = first, fails = 0;
    while (g === gen && !dead) {
      let rd;
      try {
        rd = res.body.getReader();
        for (;;) {
          // a connection that stays open but sends nothing for 10s counts as dropped
          let idle;
          const { done, value } = await Promise.race([
            rd.read(),
            new Promise((_, rej) => { idle = setTimeout(() => rej(new Error('idle')), 10000); }),
          ]).finally(() => clearTimeout(idle));
          if (g !== gen || dead) { try { rd.cancel(); } catch { } return; }
          if (done) break;
          fails = 0; queue.push(value); pump();
        }
      } catch { try { rd?.cancel(); } catch { } }
      if (g !== gen || dead) return;
      // signal gone: keep playing from the cushion and try to reconnect
      if (started && ahead() > 1) status(`Signal lost — ${Math.floor(ahead())}s in hand`);
      for (;;) {
        await new Promise(r => setTimeout(r, Math.min(1000 + fails * 1000, 5000)));
        if (g !== gen || dead) return;
        try { res = await fetch(url, { cache: 'no-store' }); if (res.ok && res.body) { if (started) status(`Live · ${bufSecs}s buffer`, true); break; } } catch { }
        fails++;
        if (started && ahead() > 1) status(`Signal lost — ${Math.floor(ahead())}s in hand`);
        if (fails > 60) { trouble(g); return; } // about five minutes with nothing: give up the normal way
      }
    }
  })();
  return true;
}

// A stream dropped or wouldn't start: retry quietly, then look up a fresh link, then give up.
async function trouble(g) {
  if (g !== gen || !playing) return;
  tries++;
  if (tries <= 2) { status('Reconnecting…'); retryT = setTimeout(() => g === gen && start(true), 1500 * tries); return; }
  if (tries === 3) {
    const s = presets[cur];
    status('Finding a fresh link…');
    try {
      const best = pickBest(await search(s.find || s.name, s.cc), s.find || s.name);
      if (g !== gen) return;
      if (best?.url_resolved && best.url_resolved !== s.url) { s.url = best.url_resolved; if (best.favicon) s.logo = best.favicon; save(); }
    } catch { }
    if (g === gen) start(true);
    return;
  }
  playing = false; setIcon();
  status(`Can’t reach ${presets[cur]?.name || 'this station'} just now`);
}
audio.addEventListener('playing', () => { tries = 0; status('Live', true); pace(); });
audio.addEventListener('waiting', () => playing && status('Buffering…'));
// only a real error on the stream we're actually playing counts
audio.addEventListener('error', () => { if (playing && !ownBuffer && audio.getAttribute('src') !== null) trouble(gen); });
audio.addEventListener('ended', () => { if (playing) trouble(gen); }); // live streams shouldn't end
// stalled for 15s with no data: reconnect
let stallT;
audio.addEventListener('stalled', () => { clearTimeout(stallT); const g = gen; stallT = setTimeout(() => { if (g === gen && playing && !ownBuffer && audio.readyState < 3) trouble(g); }, 15000); });
audio.addEventListener('timeupdate', () => clearTimeout(stallT));
// phone back online after a dead spot: pick up again
addEventListener('online', () => { if (playing && !ownBuffer) start(true); });
function tune(i) {
  cur = i; try { localStorage.setItem(CKEY + '.' + (profile?.id ?? 'local'), i); } catch { }
  showNow();
  if (playing) start(); else status('Tap play to listen');
}
function toggle() {
  if (playing) { playing = false; if (NATIVE) nat('stop'); else stopStream(); setIcon(); status('Stopped'); }
  else start();
}
$('play').onclick = toggle;
$('vol').oninput = e => { audio.volume = +e.target.value; try { localStorage.setItem(VKEY, e.target.value); } catch { } };

// lock-screen / headset controls
function media() {
  if (!('mediaSession' in navigator)) return;
  const s = presets[cur];
  navigator.mediaSession.metadata = new MediaMetadata({ title: s.name, artist: 'Live radio', artwork: s.logo ? [{ src: s.logo, sizes: '512x512' }] : [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] });
  navigator.mediaSession.setActionHandler('play', () => !playing && start());
  navigator.mediaSession.setActionHandler('pause', () => playing && toggle());
  navigator.mediaSession.setActionHandler('stop', () => playing && toggle());
  navigator.mediaSession.setActionHandler('previoustrack', () => { if (cur > 0) { goTo(cur - 1); tune(cur - 1); } });
  navigator.mediaSession.setActionHandler('nexttrack', () => { if (cur < presets.length - 1) { goTo(cur + 1); tune(cur + 1); } });
}

/* ---------- keep the screen on ---------- */
async function acquire() {
  if (NATIVE) { nat('keepScreenOn', wantWake); return; }
  if (!wantWake || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch { }
}
function wakeUI() {
  $('wake').classList.toggle('on', wantWake);
  $('wake').setAttribute('aria-pressed', wantWake);
  $('waketxt').textContent = !NATIVE && !('wakeLock' in navigator) ? 'Not supported' : wantWake ? 'Screen on' : 'Screen may sleep';
}
$('wake').onclick = async () => {
  wantWake = !wantWake;
  try { localStorage.setItem(WKEY, wantWake ? 'on' : 'off'); } catch { }
  if (NATIVE) nat('keepScreenOn', wantWake);
  else if (wantWake) await acquire(); else if (lock) { await lock.release(); lock = null; }
  wakeUI();
};
// Android drops the lock whenever the app is hidden; take it back on return
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !lock) acquire(); });
// some browsers want a tap before granting it
addEventListener('pointerdown', () => { if (wantWake && !lock) acquire(); }, { once: false, passive: true });

// light / dark, remembered on this device (dark by default)
function themeUI() {
  const light = document.documentElement.dataset.theme === 'light';
  document.querySelector('meta[name=theme-color]').content = light ? '#eceef1' : '#0d0e10';
  $('theme').innerHTML = light
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  $('theme').title = light ? 'Switch to dark' : 'Switch to light';
}
$('theme').onclick = () => {
  const light = document.documentElement.dataset.theme !== 'light';
  if (light) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('radio.theme', light ? 'light' : 'dark'); } catch { }
  themeUI();
};
themeUI();

$('full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else { await document.documentElement.requestFullscreen(); try { await screen.orientation.lock('landscape'); } catch { } }
  } catch { }
};

/* ---------- preset editor ---------- */
const ed = $('ed'), one = $('one');
let editing = -1;
function renderList() {
  $('list').innerHTML = presets.map((s, i) =>
    `<li data-i="${i}"><span class="grip" aria-label="Drag to reorder">≡</span><span class="lg${tileCls(s)}">${logoHTML(s)}</span><span class="t">${i + 1}. ${esc(s.name)}<small>${esc(s.url || 'no stream link')}</small></span><button data-edit="${i}">Edit</button></li>`
  ).join('');
  $('add').disabled = presets.length >= MAX;
  $('add').style.opacity = presets.length >= MAX ? .4 : 1;
}
$('edit').onclick = () => { renderList(); ed.showModal(); };
$('edclose').onclick = () => { ed.close(); render(); };
if (window.Sortable) Sortable.create($('list'), {
  handle: '.grip', animation: 150,
  onEnd: () => {
    const curObj = presets[cur];
    presets = [...$('list').children].map(li => presets[+li.dataset.i]);
    cur = Math.max(0, presets.indexOf(curObj));
    save(); renderList();
  }
});
$('list').addEventListener('click', e => { const b = e.target.closest('[data-edit]'); if (b) openOne(+b.dataset.edit); });
$('add').onclick = () => presets.length < MAX && openOne(-1);
$('relook').onclick = async () => {
  $('edmsg').textContent = 'Checking the station directory…';
  const ok = await lookupAll(true);
  renderList();
  $('edmsg').textContent = ok ? 'Links and logos refreshed.' : 'Couldn’t reach the station directory just now.';
};

function openOne(i) {
  editing = i;
  const s = presets[i] || { name: '', url: '', logo: '' };
  $('onet').textContent = i < 0 ? 'Add a station' : 'Edit ' + s.name;
  $('fn').value = s.name; $('fu').value = s.url; $('fl').value = s.logo || ''; $('ft').value = s.tile === 'dark' ? 'dark' : 'light';
  $('q').value = s.find || s.name || ''; $('results').innerHTML = '';
  $('del').style.display = i < 0 ? 'none' : '';
  one.showModal();
}
$('oneclose').onclick = () => { testStop(); one.close(); };
let found = [];
async function doSearch() {
  const q = $('q').value.trim(); if (!q) return;
  $('results').innerHTML = '<li>Searching…</li>';
  try {
    found = await search(q);
    $('results').innerHTML = found.length ? found.map((s, k) =>
      `<li data-k="${k}"><img src="${esc(s.favicon || 'icon-192.png')}" alt="" referrerpolicy="no-referrer" onerror="this.src='icon-192.png'"><span>${esc(s.name.trim())}<small>${esc([s.country, s.codec, s.bitrate ? s.bitrate + ' kbps' : ''].filter(Boolean).join(' · '))}</small></span></li>`
    ).join('') : '<li>Nothing found — try fewer words.</li>';
  } catch { $('results').innerHTML = '<li>Couldn’t reach the station directory.</li>'; }
}
$('go').onclick = doSearch;
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
$('results').addEventListener('click', e => {
  const li = e.target.closest('[data-k]'); if (!li) return;
  const s = found[+li.dataset.k];
  $('fn').value = s.name.trim(); $('fu').value = s.url_resolved || s.url; $('fl').value = s.favicon || ''; $('ft').value = 'light';
  [...$('results').children].forEach(x => x.style.outline = x === li ? '2px solid var(--or)' : '');
});
const tester = new Audio();
function testStop() { tester.pause(); tester.removeAttribute('src'); $('test').textContent = 'Test'; }
$('test').onclick = async () => {
  if (!tester.paused) return testStop();
  const u = $('fu').value.trim(); if (!u) return;
  if (/\.m3u8/i.test(u) && !tester.canPlayType('application/vnd.apple.mpegurl')) { $('test').textContent = 'Save, then play from the dial'; return; }
  if (playing) toggle();
  tester.src = u;
  try { await tester.play(); $('test').textContent = 'Stop test'; } catch { $('test').textContent = 'No sound — check the link'; }
};
$('save').onclick = () => {
  testStop();
  const s = { name: $('fn').value.trim() || 'Station', url: $('fu').value.trim(), logo: $('fl').value.trim(), find: $('q').value.trim(), tile: $('ft').value };
  if (editing < 0) presets.push(s); else presets[editing] = { ...presets[editing], ...s };
  save(); renderList(); one.close();
};
$('del').onclick = () => {
  if (editing < 0) return;
  presets.splice(editing, 1);
  if (!presets.length) presets = seed();
  cur = Math.min(cur, presets.length - 1);
  save(); renderList(); testStop(); one.close();
};

const BUFS = [0, 10, 30, 60, 120];
const bufLabel = v => v === 0 ? 'No buffer' : v < 60 ? `Buffer ${v}s` : `Buffer ${v / 60} min`;
function setBuf(v) {
  bufSecs = v;
  try { localStorage.setItem(BKEY, v); } catch { }
  $('buf').value = String(v); $('bufbtn').textContent = bufLabel(v);
  if (NATIVE) { nat('setBuffer', v); return; }
  // no restart: a bigger buffer builds up by playing slightly slower; a smaller one jumps forward now
  if (playing && cushion() > v + 5) skipTo(v);
  pace();
}

/* ---------- growing the cushion without a pause ----------
   Playing 4% slower (pitch kept) gains about 2.4 seconds of buffer a minute, so going from
   10 seconds to 2 minutes takes about 45 minutes, and you shouldn't notice. Once the target
   is reached it plays at normal speed. */
const SLOW = 0.96;
function cushion() {
  if (hls && typeof hls.latency === 'number' && isFinite(hls.latency)) return hls.latency;
  const b = audio.buffered; return b.length ? b.end(b.length - 1) - audio.currentTime : 0;
}
function skipTo(target) {
  const b = hls ? audio.seekable : audio.buffered;
  if (b.length) audio.currentTime = Math.max(audio.currentTime, b.end(b.length - 1) - Math.max(target, 2));
}
let growing = false;
function pace() {
  if (!playing || audio.paused || !ownBuffer) { if (audio.playbackRate !== 1) audio.playbackRate = 1; growing = false; return; }
  const c = cushion();
  const want = c < bufSecs - 1;
  audio.preservesPitch = true;
  const rate = want ? SLOW : 1;
  if (audio.playbackRate !== rate) audio.playbackRate = rate;
  const lost = /^Signal lost/.test($('stxt').textContent);
  if (lost) { growing = want; return; }
  if (want) status(`Live · buffer ${Math.floor(c)}s, building to ${bufLabel(bufSecs).replace('Buffer ', '')}`, true);
  else if (growing) status(`Live · ${bufLabel(bufSecs).replace('Buffer ', '')} buffer`, true);
  growing = want;
}
setInterval(pace, 3000);
$('buf').value = String(bufSecs); $('bufbtn').textContent = bufLabel(bufSecs);
$('buf').onchange = e => setBuf(+e.target.value);
$('bufbtn').onclick = () => setBuf(BUFS[(BUFS.indexOf(bufSecs) + 1) % BUFS.length]);

/* ---------- voice: tap the mic, say a station ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const WORDS = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eighties: '80s', 'eighty': '80' };
const norm = t => String(t).toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
  .split(/\s+/).filter(Boolean).map(w => WORDS[w] || w).join(' ')
  .replace(/^(play|put on|tune to|switch to|go to|listen to)\s+/, '').replace(/\s+(please|radio app)$/, '').trim();
function matchStation(said) {
  const s = norm(said);
  if (!s) return -1;
  const num = s.match(/^(?:preset|number|station)\s+(\d+)$/);
  if (num) return +num[1] - 1;
  let best = -1, score = 0;
  presets.forEach((p, i) => {
    const n = norm(p.name), m = n.replace(/^bbc /, '');
    let sc = 0;
    if (s === n || s === m) sc = 100;
    else if (s.includes(m) || m.includes(s)) sc = 60 + Math.min(m.length, s.length);
    else { const a = new Set(s.split(' ')); sc = m.split(' ').filter(w => a.has(w)).length * 10; }
    if (sc > score) { score = sc; best = i; }
  });
  return score >= 10 ? best : -1;
}
function heard(alts) {
  const said = norm(alts[0] || '');
  if (/^(stop|pause|off)$/.test(said)) { if (playing) toggle(); return; }
  if (/^(play|start|on|resume)$/.test(said)) { if (!playing) start(); return; }
  if (/^(next|skip)/.test(said)) { if (cur < presets.length - 1) { goTo(cur + 1); tune(cur + 1); } return; }
  if (/^(previous|back)/.test(said)) { if (cur > 0) { goTo(cur - 1); tune(cur - 1); } return; }
  for (const a of alts) {
    const i = matchStation(a);
    if (i >= 0 && i < presets.length) { goTo(i); cur = i; showNow(); start(); return; }
  }
  status(`No preset called “${alts[0]}”`);
}
if (NATIVE) {
  // Android's own speech recogniser (the web one isn't available inside the app)
  window.radioNativeListening = on => { $('mic').classList.toggle('on', !!on); if (on) status('Listening…'); };
  window.radioNativeHeard = text => { $('mic').classList.remove('on'); if (text) heard([text]); else status('Didn’t catch that'); };
  $('mic').onclick = () => nat('listen');
} else if (!SR) $('mic').style.display = 'none';
else {
  const rec = new SR();
  rec.lang = 'en-GB'; rec.interimResults = false; rec.maxAlternatives = 3;
  let on = false;
  rec.onstart = () => { on = true; $('mic').classList.add('on'); status('Listening…'); };
  rec.onend = () => { on = false; $('mic').classList.remove('on'); };
  rec.onerror = () => status('Didn’t catch that');
  rec.onresult = e => heard([...e.results[0]].map(a => a.transcript));
  $('mic').onclick = () => { try { on ? rec.stop() : rec.start(); } catch { } };
}

/* ---------- Android app: state coming back from the native player ---------- */
if (NATIVE) {
  // { playing, index, text }: also fires when the car or the lock screen changes station
  window.radioNative = st => {
    if (typeof st === 'string') try { st = JSON.parse(st); } catch { return; }
    if (st.index >= 0 && st.index < presets.length && st.index !== cur) {
      cur = st.index; goTo(cur); showNow();
      try { localStorage.setItem(CKEY + '.' + (profile?.id ?? 'local'), cur); } catch { }
    }
    playing = !!st.playing; setIcon();
    if (st.text) status(st.text, st.live);
    $('golive').hidden = !st.behind;
  };
  $('golive').onclick = () => { $('golive').hidden = true; status('Going live…'); nat('goLive'); };
  $('full').style.display = 'none'; // the app is already full screen
  $('vol').oninput = e => { nat('setVolume', +e.target.value); try { localStorage.setItem(VKEY, e.target.value); } catch { } };
}

/* ---------- go ---------- */
load(); wakeUI(); render(); acquire();
if (NATIVE) {
  nat('setBuffer', bufSecs);
  nat('setVolume', +$('vol').value);
  if (profile) nat('profile', profile.id, profile.name);
  nat('presetsChanged', JSON.stringify(presets));
  nat('ready'); // ask for the current playing state
}
addEventListener('resize', () => render());
if (profile) { $('who').textContent = profile.name; pull(); }
else openPick(); // first open on this device: pick who you are
lookupAll(false); // fills in any missing stream links and logos on first run
// In the Android app the native side keeps the offline copy, so no service worker there
// (and remove any registered by an earlier version, which got in the way offline).
if ('serviceWorker' in navigator) {
  if (NATIVE) navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => { });
  else navigator.serviceWorker.register('sw.js').catch(() => { });
}

/* ---------- auto-update: when a new version is pushed, reload into it ---------- */
// Checks when the app comes back on screen and every 15 minutes. Never interrupts a station:
// if something is playing, it waits until you stop.
const FILES = ['index.html', 'app.js'];
const sig = async () => {
  const t = await Promise.all(FILES.map(f => fetch(f, { cache: 'no-store' }).then(r => r.ok ? r.text() : '')));
  let h = 0; for (const c of t.join('\u0000')) h = (h * 31 + c.charCodeAt(0)) | 0; return h;
};
let baseSig = null, updateReady = false;
sig().then(s => baseSig = s).catch(() => { });
async function checkUpdate() {
  if (baseSig === null || updateReady) return;
  try {
    if ((await sig()) !== baseSig) { updateReady = true; applyUpdate(); }
  } catch { }
}
function applyUpdate() {
  if (!updateReady) return;
  if (playing) { status('Update ready — it’ll load when you stop', true); return; }
  location.reload();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
setInterval(checkUpdate, 15 * 60 * 1000);
audio.addEventListener('pause', () => setTimeout(applyUpdate, 300));
}
