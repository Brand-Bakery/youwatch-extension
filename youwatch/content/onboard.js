// First run: a short story, four setup steps (moods, topics, budget, Hide from Home), a toolkit carousel,
// then the intent sheet. Opens once after install (chrome.storage.local onboard.pending, set by background.js),
// from /?yw=welcome, from Settings › General › Replay intro, or from the palette.
// Lives in its own shadow root above the app. Each step writes its settings when you move past it.
// Optional art comes from assets/onboarding/ (listed in index.json); placeholder CSS art is used until then.
window.YW = window.YW || {};

// Feed taste from the onboarding picks: channels and title words you chose, each pick discounted by how
// hard its packaging was pulling (bait titles, very short videos teach less). discover.js multiplies its
// topic score by mul(v), so this steers the existing ranking instead of running a second one.
// chrome.storage.local "feedTaste" = { v, at, ch: { channelId: w }, terms: { word: w }, picks: [...] }.
YW.feedTaste = (() => {
  const KEY = "feedTaste";
  let T = null;
  try { chrome.storage.local.get(KEY).then((r) => { T = r[KEY] || null; }, () => {}); chrome.storage.onChanged.addListener((ch, a) => { if (a === "local" && ch[KEY]) T = ch[KEY].newValue || null; }); } catch (e) { /* not in an extension page */ }
  const STOP = new Set(["with", "from", "this", "that", "your", "what", "when", "where", "which", "about", "into", "than", "then", "they", "them", "have", "will", "just", "more", "most", "very", "video", "videos", "official", "full", "part", "episode", "live", "best", "every", "first", "make", "made", "here", "there", "these", "those", "does", "should", "would", "could", "explained", "watch", "youtube", "2024", "2025", "2026"]);
  const words = (t) => [...new Set(String(t || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w)))];
  const key = (v) => v.channelId || "n:" + String(v.channel || "").toLowerCase();
  const durS = (d) => { const p = String(d || "").split(":").map(Number); return p.length > 1 && !p.some(isNaN) ? p.reduce((a, x) => a * 60 + x, 0) : 0; };
  const bait = (v) => (YW.topicRank && YW.topicRank._t && YW.topicRank._t.baitMul ? YW.topicRank._t.baitMul(v.title) : 1);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function mul(v) {
    if (!T || !v) return 1;
    let m = 1;
    const c = T.ch && T.ch[key(v)];
    if (c) m *= 1 + clamp(c, -0.35, 0.6);
    let t = 0;
    if (T.terms) for (const w of words(v.title)) t += T.terms[w] || 0;
    if (t) m *= 1 + clamp(t, -0.2, 0.3);
    return m;
  }
  async function learn(picked, shown, hist) {
    const ch = {}, terms = {}, ids = new Set(picked.map((v) => v.id)), pickedCh = new Set(picked.map(key));
    // A light prior from one page of history: only long, calm videos count.
    (hist || []).forEach((v) => { if (durS(v.duration) >= 480 && bait(v) >= 1) ch[key(v)] = Math.min(0.3, (ch[key(v)] || 0) + 0.05); });
    picked.forEach((v) => {
      const d = durS(v.duration), w = bait(v) * (!d ? 1 : d >= 480 ? 1.15 : d < 240 ? 0.6 : 1);
      ch[key(v)] = (ch[key(v)] || 0) + 0.45 * w;
      words(v.title).forEach((x) => { terms[x] = (terms[x] || 0) + 0.12 * w; });
    });
    shown.forEach((v) => { if (!ids.has(v.id) && !pickedCh.has(key(v))) ch[key(v)] = (ch[key(v)] || 0) - 0.08; });
    const top = Object.entries(terms).sort((a, b) => b[1] - a[1]).slice(0, 80);
    T = { v: 1, at: Date.now(), ch, terms: Object.fromEntries(top), picks: picked.map((v) => ({ id: v.id, title: v.title, channel: v.channel, channelId: v.channelId, duration: v.duration })) };
    await chrome.storage.local.set({ [KEY]: T });
    return T;
  }
  return { mul, learn, get: () => T, durS, bait };
})();

YW.onboard = (() => {
  if (window.top !== window) return { open() {}, isOpen: () => false };
  const L = chrome.storage.local;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 20) => (YW.icon ? YW.icon(n, s) : "");
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const report = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "onboard", ctx }); } catch (x) {} };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const E = { out: "cubic-bezier(.2,.8,.2,1)", in: "cubic-bezier(.5,0,.75,0)", morph: "cubic-bezier(.65,0,.35,1)", pop: "cubic-bezier(.34,1.56,.64,1)" };
  const SETUP = ["moods", "topics", "picks", "budget", "hide", "toolkit", "ready"];
  const BUDGETS = [30, 60, 90, 120, 180];
  const CATS = [["20", "Gaming"], ["23", "Comedy"], ["24", "Entertainment"], ["25", "News & Politics"], ["17", "Sports"], ["10", "Music"], ["22", "People & Blogs"]];
  const WORDS = ["prank", "reaction", "drama", "exposed", "gone wrong", "challenge"];
  const fmtMin = (m) => (m < 60 ? m + "m" : Math.floor(m / 60) + "h" + (m % 60 ? " " + (m % 60) + "m" : ""));
  const MAC = /Mac/.test(navigator.platform);

  // ---------- optional art ----------
  let assetList = null;
  async function assets() {
    if (assetList) return assetList;
    try { assetList = new Set(JSON.parse(await (await YW.asset("assets/onboarding/index.json")).text())); } catch (e) { assetList = new Set(); }
    return assetList;
  }
  async function art(name) {
    const a = await assets();
    if (!a.has(name)) return null;
    try { return await YW.assetURL("assets/onboarding/" + name); } catch (e) { return null; }
  }

  let host = null, R = null, S = null;
  const $ = (q) => R && R.querySelector(q);

  // ---------- styles ----------
  const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; margin: 0; padding: 0; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
input { font: inherit; color: inherit; }
.ob {
  --e-out: ${E.out}; --e-in: ${E.in}; --e-morph: ${E.morph}; --e-pop: ${E.pop};
  --text: #F5F5F7; --dim: rgba(245,245,247,.62); --faint: rgba(245,245,247,.42); --red: #FF0033;
  position: fixed; inset: 0; z-index: 2147483600; overflow: clip; color: var(--text); background: #050506;
  font-family: var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif);
  -webkit-font-smoothing: antialiased; font-size: 15px; line-height: 1.35; outline: none; user-select: none;
  animation: obFade .5s var(--e-out) both;
}
@keyframes obFade { from { opacity: 0 } }
.ob.closing { transition: opacity .45s var(--e-in); opacity: 0; pointer-events: none; }

/* story: the endless feed */
.cascade { position: absolute; inset: -20% -10%; display: grid; place-items: center; transition: opacity 1s var(--e-out), filter 1.2s var(--e-out); }
.tilt { display: flex; gap: 22px; transform: perspective(1400px) rotateX(22deg) rotateZ(-9deg) scale(1.25); transition: transform 1.4s var(--e-out); }
.cascade.smear .tilt { transform: perspective(1400px) rotateX(22deg) rotateZ(-9deg) scale(1.25, 1.42); }
.cascade.smear { filter: blur(14px) saturate(1.3); }
.cascade.gone { opacity: 0; filter: blur(30px); }
.col { width: 300px; height: 100vh; overflow: visible; }
.trk { display: flex; flex-direction: column; gap: 22px; will-change: transform; }
.pl { position: relative; width: 300px; aspect-ratio: 16/9; border-radius: 16px; overflow: hidden; flex: none; background: var(--g); background-size: cover; box-shadow: 0 20px 50px rgba(0,0,0,.5); }
.pl::after { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, transparent 55%, rgba(0,0,0,.45)); }
.pl .du { position: absolute; right: 8px; bottom: 8px; z-index: 1; font: 600 11px/1 system-ui; padding: 4px 6px; border-radius: 6px; background: rgba(0,0,0,.75); }
.pl svg { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 1; }
.shade { position: absolute; inset: 0; background: radial-gradient(70% 60% at 50% 50%, rgba(5,5,6,.82), rgba(5,5,6,.35) 70%, rgba(5,5,6,.2)); transition: opacity 1s; pointer-events: none; }
.story { position: absolute; inset: 0; display: grid; place-items: center; text-align: center; padding: 0 8vw; cursor: pointer; }
.story .in { display: flex; flex-direction: column; align-items: center; gap: 22px; }
.story h1 { font-size: clamp(40px, 5.4vw, 76px); font-weight: 700; letter-spacing: -.035em; line-height: 1.04; max-width: 16ch; text-wrap: balance; }
.w { display: inline-block; animation: wIn .7s var(--e-out) both; animation-delay: calc(var(--i) * 70ms); }
@keyframes wIn { from { opacity: 0; transform: translateY(18px); filter: blur(8px); } }
.clock { font: 500 15px/1 var(--yw-font, system-ui); font-variant-numeric: tabular-nums; letter-spacing: .12em; color: var(--dim); height: 15px; }
.clock.late { color: #FF6B6B; }
.ob:not([data-scr="pull"]):not([data-scr="cost"]) .story { opacity: 0; pointer-events: none; }
.story { transition: opacity .4s; }

/* the room and the glass */
.room { position: absolute; inset: -3%; width: 106%; height: 106%; object-fit: cover; clip-path: circle(0% at 50% 50%); will-change: transform; }
.room.on { clip-path: circle(150% at 50% 50%); }
.veil { position: absolute; inset: 0; background: radial-gradient(90% 80% at 50% 45%, rgba(0,0,0,.18), rgba(0,0,0,.55)); opacity: 0; transition: opacity 1.2s; pointer-events: none; }
.room.on ~ .veil { opacity: 1; }

.top { position: absolute; left: 0; right: 0; top: 0; height: 76px; display: flex; align-items: center; justify-content: space-between; padding: 0 28px; z-index: 3; }
.skip { height: 36px; padding: 0 14px; border-radius: 999px; color: var(--dim); font-weight: 500; font-size: 14px; transition: color .2s, background .2s; }
.skip:hover { color: var(--text); background: rgba(255,255,255,.08); }
.prog { position: absolute; left: 50%; top: 32px; transform: translateX(-50%); display: flex; gap: 6px; opacity: 0; transition: opacity .42s; }
.ob.setup .prog { opacity: 1; }
.prog i { width: 14px; height: 4px; border-radius: 4px; background: rgba(255,255,255,.2); transition: width .42s var(--e-morph), background .42s; }
.prog i.done { background: rgba(255,255,255,.6); }
.prog i.on { width: 30px; background: #fff; }
.mini { display: flex; align-items: center; gap: 7px; height: 36px; padding: 0 12px 0 9px; border-radius: 999px; font-weight: 600; font-size: 14px;
  background: rgba(30,28,26,.6); border: 1px solid rgba(255,255,255,.18); backdrop-filter: blur(30px); -webkit-backdrop-filter: blur(30px); box-shadow: inset 0 1px 0 rgba(255,255,255,.2); }
.mini[hidden] { display: none; }

.float { position: absolute; inset: 76px 24px 24px; display: grid; place-items: center; pointer-events: none; z-index: 2; will-change: transform; }
.card { position: relative; pointer-events: auto; width: min(var(--w, 900px), calc(100vw - 48px)); max-height: calc(100vh - 110px); display: none; overflow: hidden;
  border-radius: 40px; background: rgba(30,28,26,.6); border: 1.5px solid rgba(255,255,255,.22);
  backdrop-filter: blur(70px) saturate(140%); -webkit-backdrop-filter: blur(70px) saturate(140%);
  box-shadow: inset 0 1.5px 0 rgba(255,255,255,.3), 0 40px 120px rgba(0,0,0,.5); }
.float.on .card { display: block; }
.stage { padding: 44px 48px 34px; max-height: calc(100vh - 110px); overflow: auto; scrollbar-width: none; display: flex; flex-direction: column; gap: 28px; }
.stage::-webkit-scrollbar { display: none; }
.stage.out { pointer-events: none; overflow: hidden; }
.in-a { animation: aIn .5s var(--e-out) both; animation-delay: calc(120ms + var(--i, 0) * 40ms); }
@keyframes aIn { from { opacity: 0; transform: translateY(16px); } }
.hd { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; }
.kick { display: block; font-size: 12px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: #FF4D3D; margin-bottom: 12px; }
h2.h { font-size: 40px; font-weight: 650; letter-spacing: -.028em; line-height: 1.08; text-wrap: balance; }
.count { font-size: 14px; font-weight: 600; color: var(--dim); font-variant-numeric: tabular-nums; padding: 6px 12px; border-radius: 999px; background: rgba(255,255,255,.08); }
.foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px; }
.btn-white { display: inline-flex; align-items: center; gap: 8px; height: 50px; padding: 0 28px; border-radius: 999px; background: #fff; color: #0A0A0B; font-weight: 600; font-size: 16px; transition: transform .2s var(--e-out), opacity .2s; }
.btn-white:hover { transform: scale(1.03); }
.btn-white:active { transform: scale(.98); }
.btn-white:disabled { opacity: .35; cursor: default; transform: none; }
.btn-text { height: 44px; padding: 0 16px; border-radius: 999px; color: var(--dim); font-weight: 500; transition: color .2s, background .2s; }
.btn-text:hover { color: var(--text); background: rgba(255,255,255,.08); }
.btn-text[hidden] { visibility: hidden; display: inline-block; }
.gc { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.2); box-shadow: inset 0 1px 0 rgba(255,255,255,.22); transition: background .2s, transform .2s var(--e-out); }
.gc:hover { background: rgba(255,255,255,.2); }
.gc:active { transform: scale(.94); }
.gc:disabled { opacity: .3; cursor: default; }
:focus-visible { outline: 2px solid rgba(255,255,255,.85); outline-offset: 3px; }

/* turn */
.s-turn { align-items: center; text-align: center; padding: 64px 72px 52px; gap: 34px; }
.wm { display: inline-flex; align-items: center; gap: 10px; font-size: 22px; font-weight: 700; letter-spacing: -.02em; }
.wm .lg { width: 34px; height: 24px; border-radius: 7px; background: var(--red); display: grid; place-items: center; color: #fff; }
.s-turn h2.h { font-size: 56px; max-width: 12ch; }

/* moods */
.tiles { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; }
.tile { position: relative; height: 96px; border-radius: 22px; padding: 16px; display: flex; flex-direction: column; justify-content: space-between; align-items: flex-start; text-align: left;
  background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1); transition: background .25s, border-color .25s; font-weight: 500; font-size: 15px; }
.tile:hover { background: rgba(255,255,255,.1); }
.tile.on { background: rgba(255,255,255,.17); border-color: rgba(255,255,255,.34); box-shadow: inset 0 1px 0 rgba(255,255,255,.18); }
.tile .bd { position: absolute; top: 12px; right: 12px; width: 22px; height: 22px; border-radius: 50%; background: #fff; color: #0A0A0B; display: grid; place-items: center; font-size: 12px; font-weight: 700; transform: scale(0); transition: transform .28s var(--e-pop); }
.tile.on .bd { transform: scale(1); }
.tile.art { background-size: cover; background-position: center; }

/* chips */
.chips { display: flex; flex-wrap: wrap; gap: 10px; }
.chip { display: inline-flex; align-items: center; gap: 6px; height: 42px; padding: 0 18px; border-radius: 999px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); font-weight: 500; transition: background .2s, color .2s, border-color .2s; }
.chip:hover { background: rgba(255,255,255,.14); }
.chip.on { background: #fff; color: #0A0A0B; border-color: #fff; }
.chip.hide.on { background: rgba(255,77,61,.18); color: #FFB3AA; border-color: rgba(255,77,61,.5); }
.s-topics .chip { animation: aIn .5s var(--e-out) both, drift 6s ease-in-out infinite alternate; animation-delay: calc(120ms + var(--i) * 30ms), calc(var(--i) * -0.7s); }
@keyframes drift { from { translate: 0 -2px; } to { translate: 0 3px; } }
.add { height: 42px; min-width: 180px; padding: 0 18px; border-radius: 999px; background: rgba(0,0,0,.25); border: 1px dashed rgba(255,255,255,.25); outline: none; }
.add:focus { border-style: solid; border-color: rgba(255,255,255,.5); }
.add::placeholder { color: var(--faint); }

/* picks */
.picks { display: grid; grid-template-columns: repeat(4, 1fr); gap: 18px 14px; }
.pk { display: flex; flex-direction: column; gap: 6px; text-align: left; min-width: 0; }
.picks.ready .pk { animation: aIn .5s var(--e-out) both; animation-delay: calc(var(--i) * 40ms); }
.pk .th { position: relative; aspect-ratio: 16/9; border-radius: 14px; overflow: hidden; background: rgba(255,255,255,.06); box-shadow: 0 0 0 0 rgba(255,255,255,0); transition: box-shadow .25s, transform .25s var(--e-out); }
.pk .th img { width: 100%; height: 100%; object-fit: cover; display: block; transition: filter .25s; }
.pk:hover .th { transform: translateY(-2px); }
.pk .du { position: absolute; right: 7px; bottom: 7px; font: 600 11px/1 system-ui; padding: 4px 6px; border-radius: 6px; background: rgba(0,0,0,.75); }
.pk .ck { position: absolute; top: 8px; right: 8px; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: #fff; color: #0A0A0B; transform: scale(0); transition: transform .28s var(--e-pop); }
.pk.on .th { box-shadow: 0 0 0 3px #fff; }
.pk.on .ck { transform: scale(1); }
.picks:has(.pk.on) .pk:not(.on) .th img { filter: saturate(.7) brightness(.8); }
.pk b { font-size: 13.5px; font-weight: 600; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pk span { font-size: 12px; color: var(--faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pk.sk .th { background: linear-gradient(90deg, rgba(255,255,255,.05), rgba(255,255,255,.11), rgba(255,255,255,.05)); background-size: 200% 100%; animation: shim 1.4s linear infinite; }
.pk.sk b { height: 12px; width: 85%; border-radius: 6px; background: rgba(255,255,255,.08); }
.pk.sk span { height: 10px; width: 45%; border-radius: 5px; background: rgba(255,255,255,.06); }
@media (max-width: 980px) { .picks { grid-template-columns: repeat(3, 1fr); } }

/* budget */
.dial { display: flex; align-items: center; justify-content: center; gap: 36px; padding: 8px 0 4px; }
.ring { position: relative; width: 260px; height: 260px; touch-action: none; cursor: grab; }
.ring svg { width: 100%; height: 100%; transform: rotate(-90deg); overflow: visible; }
.ring .arc { transition: stroke-dashoffset .32s var(--e-out); filter: drop-shadow(0 0 18px rgba(255,0,51,.45)); }
.ring .knob { transition: transform .32s var(--e-out); }
.val { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none; }
.val b { font-size: 52px; font-weight: 650; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
.seg { display: flex; justify-content: center; gap: 4px; padding: 4px; border-radius: 999px; background: rgba(255,255,255,.07); width: max-content; margin: 0 auto; }
.seg button { height: 38px; padding: 0 16px; border-radius: 999px; font-weight: 500; color: var(--dim); transition: background .2s, color .2s; }
.seg button.on { background: rgba(255,255,255,.9); color: #0A0A0B; }
.fly { position: fixed; z-index: 5; pointer-events: none; }

/* hide */
.strip { display: flex; overflow: hidden; padding: 4px 0; mask-image: linear-gradient(90deg, #000 85%, transparent); }
.dp { position: relative; flex: 0 0 168px; margin-right: 12px; aspect-ratio: 16/9; border-radius: 14px; overflow: hidden; background: var(--g); background-size: cover;
  transition: flex-basis .42s var(--e-morph), margin .42s var(--e-morph), opacity .32s, transform .42s var(--e-out), filter .42s; }
.dp.gone { flex-basis: 0; margin-right: 0; opacity: 0; transform: scale(.85); filter: grayscale(1) blur(6px); }
.dp span { position: absolute; left: 8px; bottom: 8px; font-size: 12px; font-weight: 600; padding: 3px 8px; border-radius: 999px; background: rgba(0,0,0,.6); backdrop-filter: blur(8px); }
.grp { display: flex; flex-direction: column; gap: 12px; }
.lbl { font-size: 12px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--faint); }

/* toolkit */
.car { position: relative; margin: 0 -48px; }
.trk2 { display: flex; gap: 0; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; padding: 8px 19%; scroll-behavior: smooth; }
.trk2::-webkit-scrollbar { display: none; }
.tk { flex: 0 0 62%; scroll-snap-align: center; padding: 0 12px; transform-origin: center; will-change: transform, opacity; }
.tk .mk { position: relative; aspect-ratio: 16/9; border-radius: 26px; overflow: hidden; background: #111 radial-gradient(120% 90% at 30% 20%, #3a2a20, #121014 60%); border: 1px solid rgba(255,255,255,.12); }
.tk .mk video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.tk h3 { font-size: 26px; font-weight: 650; letter-spacing: -.02em; margin: 18px 4px 12px; }
.tags { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 4px; }
.tag { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 999px; background: rgba(255,255,255,.08); font-size: 13px; font-weight: 500; }
.tag kbd, .kb { font: 600 11px/1 var(--yw-font, system-ui); min-width: 20px; height: 20px; padding: 0 5px; border-radius: 6px; display: inline-grid; place-items: center; background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.14); }
.car .gc { position: absolute; top: 34%; z-index: 2; }
.car .gc.l { left: 28px; } .car .gc.r { right: 28px; }
.dots { display: flex; justify-content: center; gap: 6px; margin-top: 4px; }
.dots i { width: 6px; height: 6px; border-radius: 6px; background: rgba(255,255,255,.25); transition: width .3s var(--e-morph), background .3s; }
.dots i.on { width: 20px; background: #fff; }
/* mock: watch */
.m-room { position: absolute; inset: 0; background: linear-gradient(180deg, #2b2119, #120e0c 70%); }
.m-frame { position: absolute; left: 50%; top: 46%; width: 56%; aspect-ratio: 16/9; transform: translate(-50%,-50%); border-radius: 10px; overflow: hidden;
  background: linear-gradient(135deg, #1d3b5a, #6a3d6b 55%, #e2864b); box-shadow: 0 20px 60px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.12); }
.go .m-frame { animation: mfr 6s var(--e-morph) infinite; }
@keyframes mfr { 0%, 12% { width: 56%; } 28%, 100% { width: 84%; } }
.m-dimr { position: absolute; inset: 0; background: #000; opacity: 0; }
.go .m-dimr { animation: mdim 6s ease infinite; }
@keyframes mdim { 0%, 14% { opacity: 0; } 30%, 100% { opacity: .5; } }
.m-lock { position: absolute; right: 9%; top: 11%; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.18); backdrop-filter: blur(10px); opacity: 0; transform: scale(.4); }
.go .m-lock { animation: mlock 6s var(--e-pop) infinite; }
@keyframes mlock { 0%, 36% { opacity: 0; transform: scale(.4); } 44%, 100% { opacity: 1; transform: scale(1); } }
.m-pen { position: absolute; inset: 0; width: 100%; height: 100%; }
.m-pen path { fill: none; stroke: #FFD25E; stroke-width: 4; stroke-linecap: round; stroke-dasharray: 260; stroke-dashoffset: 260; }
.go .m-pen path { animation: mpen 6s ease-in-out infinite; }
@keyframes mpen { 0%, 52% { stroke-dashoffset: 260; } 78%, 92% { stroke-dashoffset: 0; } 100% { stroke-dashoffset: 0; opacity: 0; } }
/* mock: think */
.t-frame { position: absolute; left: 6%; top: 12%; width: 56%; aspect-ratio: 16/9; border-radius: 10px; background: linear-gradient(135deg, #20304a, #3b5f6b 60%, #9cc0a8); box-shadow: 0 0 0 1px rgba(255,255,255,.12); }
.t-panel { position: absolute; right: 5%; top: 8%; bottom: 8%; width: 30%; border-radius: 16px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.16); backdrop-filter: blur(14px); overflow: hidden; transform: translateX(120%); }
.go .t-panel { animation: tpan 6s var(--e-morph) infinite; }
@keyframes tpan { 0%, 6% { transform: translateX(120%); } 18%, 92% { transform: none; } 100% { transform: translateX(120%); } }
.t-lines { position: absolute; left: 12%; right: 12%; top: 10%; display: flex; flex-direction: column; gap: 8px; }
.t-lines i { height: 6px; border-radius: 4px; background: rgba(255,255,255,.35); }
.go .t-lines { animation: tscr 6s linear infinite; }
@keyframes tscr { 0%, 18% { transform: translateY(0); opacity: 1; } 42% { transform: translateY(-40%); opacity: 1; } 48%, 100% { opacity: 0; } }
.t-sum { position: absolute; left: 12%; right: 12%; top: 14%; display: flex; flex-direction: column; gap: 10px; opacity: 0; }
.t-sum i { height: 10px; border-radius: 5px; background: linear-gradient(90deg, rgba(255,255,255,.3), rgba(255,255,255,.75), rgba(255,255,255,.3)); background-size: 200% 100%; }
.go .t-sum { animation: tsum 6s ease infinite; }
.go .t-sum i { animation: shim 1.2s linear infinite; }
@keyframes tsum { 0%, 46% { opacity: 0; } 52%, 92% { opacity: 1; } 100% { opacity: 0; } }
@keyframes shim { to { background-position: -200% 0; } }
.t-ask { position: absolute; left: 10%; right: 10%; bottom: 10%; height: 26px; border-radius: 13px; background: #fff; opacity: 0; transform-origin: left; }
.go .t-ask { animation: task 6s var(--e-out) infinite; }
@keyframes task { 0%, 64% { opacity: 0; transform: scaleX(.2); } 72%, 92% { opacity: .9; transform: none; } 100% { opacity: 0; } }
/* mock: keep */
.k-rows { position: absolute; inset: 12% 8%; display: flex; flex-direction: column; gap: 10%; }
.k-row { display: flex; gap: 4%; height: 26%; opacity: 0; transform: translateX(30px); }
.k-row i { flex: 1; border-radius: 8px; background: var(--g); }
.go .k-row { animation: krow 6s var(--e-out) infinite; animation-delay: calc(var(--i) * .2s); }
@keyframes krow { 0% { opacity: 0; transform: translateX(30px); } 12%, 90% { opacity: 1; transform: none; } 100% { opacity: 0; } }
.k-pin { position: absolute; left: 18%; top: 8%; width: 18px; height: 18px; border-radius: 50%; background: #E8A87C; box-shadow: 0 4px 10px rgba(0,0,0,.5); opacity: 0; }
.go .k-pin { animation: kpin 6s var(--e-pop) infinite; }
@keyframes kpin { 0%, 30% { opacity: 0; transform: translateY(-30px); } 38%, 90% { opacity: 1; transform: none; } 100% { opacity: 0; } }
.k-path { position: absolute; inset: 0; width: 100%; height: 100%; }
.k-path path { fill: none; stroke: #E8A87C; stroke-width: 3; stroke-dasharray: 400; stroke-dashoffset: 400; }
.k-path circle { fill: #E8A87C; opacity: 0; }
.go .k-path path { animation: kp 6s ease-in-out infinite; }
.go .k-path circle { animation: kc 6s ease infinite; }
@keyframes kp { 0%, 50% { stroke-dashoffset: 400; } 80%, 92% { stroke-dashoffset: 0; } 100% { stroke-dashoffset: 0; opacity: 0; } }
@keyframes kc { 0%, 48% { opacity: 0; } 54%, 92% { opacity: 1; } 100% { opacity: 0; } }

/* ready */
.rep { position: relative; width: 100%; aspect-ratio: 16/9; border-radius: 26px; overflow: hidden; background: #1a1512 center/cover; border: 1px solid rgba(255,255,255,.14); }
.rep .rw { position: absolute; inset: 5%; border-radius: 20px; display: grid; grid-template-columns: 24% 1fr; overflow: hidden;
  background: rgba(30,28,26,.62); backdrop-filter: blur(24px) saturate(140%); border: 1px solid rgba(255,255,255,.2); }
.rep .sd { padding: 18px 14px; display: flex; flex-direction: column; gap: 6px; font-size: 12px; border-right: 1px solid rgba(255,255,255,.08); }
.rep .sd .wm { font-size: 13px; gap: 6px; margin-bottom: 10px; } .rep .sd .wm .lg { width: 20px; height: 14px; border-radius: 4px; }
.rep .sd b { font-size: 9px; letter-spacing: .14em; text-transform: uppercase; color: var(--faint); margin: 8px 0 2px; }
.rep .sd span { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 8px; color: var(--dim); }
.rep .sd span:first-of-type { background: rgba(255,255,255,.12); color: var(--text); }
.rep .mn { position: relative; padding: 18px; display: flex; flex-direction: column; gap: 12px; }
.rep .hero { height: 46%; border-radius: 14px; background: linear-gradient(120deg, #3a2a20, #7a4b32 45%, #c9875a); position: relative; }
.rep .hero i { position: absolute; left: 16px; bottom: 16px; height: 12px; width: 40%; border-radius: 6px; background: rgba(255,255,255,.85); }
.rep .rt { font-size: 11px; font-weight: 600; color: var(--dim); }
.rep .rr { display: flex; gap: 8px; height: 22%; }
.rep .rr i { flex: 1; border-radius: 10px; background: var(--g); }
.rep .bp { position: absolute; right: 14px; top: 12px; display: flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 600; padding: 4px 9px 4px 6px; border-radius: 999px; background: rgba(30,28,26,.7); border: 1px solid rgba(255,255,255,.18); }
.rep.zoom { position: fixed; z-index: 6; margin: 0; }

.confirm { position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 7; display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 22px; border-radius: 999px;
  background: rgba(28,27,32,.85); border: 1px solid rgba(255,255,255,.16); backdrop-filter: blur(34px) saturate(1.6); box-shadow: 0 30px 80px rgba(0,0,0,.45); font-weight: 600; animation: aIn .3s var(--e-out); }
.confirm[hidden] { display: none; }
.confirm .btn-white { height: 40px; padding: 0 18px; font-size: 14px; }
.confirm .btn-text { height: 40px; }

@media (max-width: 980px) { .tiles { grid-template-columns: repeat(4, 1fr); } h2.h { font-size: 32px; } .stage { padding: 32px 28px 26px; } .car { margin: 0 -28px; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-delay: 0ms !important; animation-iteration-count: 1 !important; transition-duration: .2s !important; }
  .cascade.smear { filter: none; }
}`;

  // ---------- placeholder plates ----------
  const HUES = [[350, 20], [200, 260], [30, 55], [280, 320], [140, 190], [10, 40], [220, 180], [300, 350], [50, 90], [180, 230], [0, 30], [260, 210]];
  const grad = (k) => { const [a, b] = HUES[k % HUES.length]; return `linear-gradient(${(k * 47) % 360}deg, hsl(${a} 85% 52%), hsl(${b} 80% 30%))`; };
  const bait = (k) => k % 3 === 0 ? `<svg viewBox="0 0 160 90"><circle cx="${100 + (k % 4) * 8}" cy="40" r="20" fill="none" stroke="#FF2D2D" stroke-width="4"/><path d="M40 72 L80 46 M80 46 l-14 2 M80 46 l-4 13" stroke="#FF2D2D" stroke-width="5" stroke-linecap="round" fill="none"/></svg>` : "";
  const DUR = ["12:04", "8:41", "0:58", "21:13", "3:37", "15:02", "LIVE", "9:59", "44:10", "1:07", "6:26", "18:30"];
  function plate(k, sprite) {
    const bg = sprite ? `url(${sprite}) ${(k % 4) * 33.333}% ${(Math.floor(k / 4) % 3) * 50}% / 400% 300%` : grad(k);
    return `<div class="pl" style="--g:${bg}">${sprite ? "" : bait(k)}<span class="du">${DUR[k % DUR.length]}</span></div>`;
  }

  function buildCascade(sprite) {
    const box = $(".tilt");
    box.innerHTML = [0, 1, 2, 3, 4].map((c) => {
      const items = Array.from({ length: 7 }, (_, i) => plate(c * 7 + i + c, sprite)).join("");
      return `<div class="col"><div class="trk">${items}${items}</div></div>`;
    }).join("");
    S.anims.forEach((a) => a.cancel());
    S.anims = [...box.querySelectorAll(".trk")].map((t, c) => t.animate(
      [{ transform: "translateY(-50%)" }, { transform: "translateY(0)" }],
      { duration: [26000, 20000, 30000, 22000, 28000][c], iterations: Infinity, direction: c % 2 ? "reverse" : "normal" }));
    if (RM.matches) S.anims.forEach((a) => a.pause());
  }
  // Tween every column's playbackRate (the feed speeds up, then freezes).
  function ramp(to, ms) {
    if (RM.matches || !S.anims.length) return Promise.resolve();
    const from = S.anims[0].playbackRate, t0 = performance.now();
    return new Promise((done) => {
      const step = (t) => {
        if (!S) return done();
        const k = Math.min(1, (t - t0) / ms), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        S.anims.forEach((a) => { a.playbackRate = from + (to - from) * e; });
        if (k < 1) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    });
  }

  // ---------- screens ----------
  const words = (t) => t.split(" ").map((w, i) => `<span class="w" style="--i:${i}">${esc(w)}</span>`).join(" ");
  const head = (title, right = "", kick = "") => `<div class="hd in-a" style="--i:0"><div>${kick ? `<span class="kick">${esc(kick)}</span>` : ""}<h2 class="h">${esc(title)}</h2></div>${right}</div>`;
  const foot = (next = "Next", back = true, dis = false) => `<div class="foot in-a" style="--i:6"><button class="btn-text" data-o="back" ${back ? "" : "hidden"}>Back</button><button class="btn-white" data-o="next" ${dis ? "disabled" : ""}>${next}</button></div>`;

  const SCR = [
    { id: "pull", story: true, line: "YouTube was built to keep you watching.", hold: 3600,
      enter() { ramp(4.5, 3200); } },
    { id: "cost", story: true, line: "One more video. Then it's 2 a.m.", hold: 3400,
      enter() {
        $(".cascade").classList.add("smear"); ramp(9, 2600);
        const c = $(".clock"), t0 = performance.now(), a = 23 * 60 + 41, span = 146; // 11:41 PM -> 2:07 AM
        const tick = (t) => {
          if (!S || SCR[S.i].id !== "cost") return;
          const k = Math.min(1, (t - t0) / 2600), m = Math.round(a + span * (1 - Math.pow(1 - k, 2))) % 1440;
          const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, "0");
          c.textContent = `${((h + 11) % 12) + 1}:${mm} ${h < 12 ? "AM" : "PM"}`;
          c.classList.toggle("late", h < 12);
          if (k < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      } },
    { id: "turn", w: 760,
      html: () => `<div class="wm in-a" style="--i:0"><span class="lg">${ic("play", 13)}</span>YouWatch</div>
        <div class="in-a" style="--i:1"><span class="kick">A new era of YouTube</span><h2 class="h">YouTube, on your terms.</h2></div>
        <div class="in-a" style="--i:2"><button class="btn-white" data-o="next">Begin</button></div>` },
    { id: "moods", w: 980,
      html: () => head("What do you come here for?", `<span class="count in-a" style="--i:1">${S.d.moods.length} / ${YW.MOOD_MAX}</span>`)
        + `<div class="tiles">${YW.MOOD_LIBRARY.map((m, i) => `<button class="tile in-a" style="--i:${Math.min(12, i % 5 + Math.floor(i / 5))}" data-o="mood" data-k="${esc(m.key)}">${ic(m.icon || "target", 24)}<span>${esc(m.label)}</span><i class="bd"></i></button>`).join("")}</div>`
        + foot("Next", false),
      mount() { paintMoods(); },
      async save() {
        const keys = S.d.moods.slice();
        await YW.store.update("settings", (s) => {
          s.moodOrder = keys;
          keys.forEach((k) => { if (!s.moods[k]) { const m = YW.MOOD_LIBRARY.find((x) => x.key === k) || {}; s.moods[k] = { channels: [], seeds: [...(m.seeds || [])] }; } });
        });
        YW.applyMoods(keys);
      } },
    { id: "topics", w: 900,
      html: () => {
        const all = [...(YW.TOPICS || []), ...S.d.topics.filter((t) => !(YW.TOPICS || []).some((x) => x.key === t.key))];
        return head("Topics you love")
          + `<div class="chips">${all.map((t, i) => `<button class="chip ${S.d.topics.some((x) => x.key === t.key) ? "on" : ""}" style="--i:${i}" data-o="topic" data-k="${esc(t.key)}">${esc(t.label)}</button>`).join("")}
            <input class="add in-a" style="--i:4" data-in="topic" placeholder="Add your own" maxlength="40" spellcheck="false" autocomplete="off"></div>`
          + foot();
      },
      async save() {
        const list = S.d.topics.map((t) => ({ ...t }));
        await YW.store.update("settings", (s) => { s.topics = list; });
        const sig = list.map((t) => t.key).join(",");
        if (!S.pool || S.poolSig !== sig) { S.poolSig = sig; S.pool = loadPicks().catch((e) => { report(e, "picks"); return []; }); }
      } },
    { id: "picks", w: 1120,
      html: () => head("Pick what you'd actually watch", `<span class="count in-a" style="--i:1">0</span>`)
        + `<div class="picks in-a" style="--i:2">${Array.from({ length: 8 }, () => `<div class="pk sk"><div class="th"></div><b></b><span></span></div>`).join("")}</div>`
        + foot(),
      mount(st) { paintPicks(st); },
      async save() {
        const shown = S.cands || [], picked = shown.filter((v) => S.d.picks.has(v.id));
        if (shown.length) await YW.feedTaste.learn(picked, shown, S.hist || []);
      } },
    { id: "budget", w: 640,
      html: () => head("Your daily budget")
        + `<div class="dial in-a" style="--i:1"><button class="gc" data-o="bud" data-d="-1" aria-label="Less">${ic("chevleft", 20)}</button>
            <div class="ring" role="slider" aria-label="Daily budget" aria-valuemin="30" aria-valuemax="180" tabindex="0">
              <svg viewBox="0 0 260 260"><circle cx="130" cy="130" r="110" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="16"/>
                <circle class="arc" cx="130" cy="130" r="110" fill="none" stroke="#FF0033" stroke-width="16" stroke-linecap="round" stroke-dasharray="${2 * Math.PI * 110}"/></svg>
              <div class="val"><b></b></div></div>
            <button class="gc" data-o="bud" data-d="1" aria-label="More">${ic("chevright", 20)}</button></div>
          <div class="seg in-a" style="--i:2">${BUDGETS.map((m) => `<button data-o="budv" data-v="${m}">${fmtMin(m)}</button>`).join("")}</div>`
        + foot(),
      mount(st) { paintBudget(true); wireRing(st.querySelector(".ring")); },
      async save() { const b = S.d.budget; await YW.store.update("settings", (s) => { s.budgetMin = b; }); },
      leave(dir) { if (dir > 0) flyRing(); } },
    { id: "hide", w: 1000,
      html: () => {
        const words2 = [...new Set([...WORDS, ...S.d.rules.words])];
        return head("Hide from Home")
          + `<div class="strip in-a" style="--i:1">${DEMO.map((d, i) => `<div class="dp" data-i="${i}" style="--g:${grad(i * 3 + 1)}"><span>${esc(d[2])}</span></div>`).join("")}</div>
          <div class="grp in-a" style="--i:2"><div class="lbl">Categories</div><div class="chips">${CATS.map(([id, n]) => `<button class="chip hide" data-o="cat" data-k="${id}">${esc(n)}</button>`).join("")}</div></div>
          <div class="grp in-a" style="--i:3"><div class="lbl">Words</div><div class="chips">${words2.map((w) => `<button class="chip hide" data-o="word" data-k="${esc(w)}">${esc(w)}</button>`).join("")}<input class="add" data-in="word" placeholder="Add word" maxlength="40" spellcheck="false" autocomplete="off"></div></div>
          <div class="grp in-a" style="--i:4"><div class="lbl">Channels</div><div class="chips chans">${chanChips()}<input class="add" data-in="chan" placeholder="Add channel" maxlength="60" spellcheck="false" autocomplete="off"></div></div>`
          + foot();
      },
      mount() { paintHide(); },
      async save() {
        const r = JSON.parse(JSON.stringify(S.d.rules));
        await YW.store.update("settings", (s) => { s.rules = r; });
      } },
    { id: "toolkit", w: 1120,
      html: () => head("Your toolkit")
        + `<div class="car in-a" style="--i:1"><button class="gc l" data-o="car" data-d="-1" aria-label="Previous">${ic("chevleft", 20)}</button><div class="trk2">${TOOLS.map((t, i) => `
            <div class="tk" data-i="${i}"><div class="mk m-${t.id}">${t.mock}</div><h3>${esc(t.title)}</h3>
              <div class="tags">${t.tags.map(([n, k]) => `<span class="tag">${esc(n)}${k ? `<kbd>${esc(k)}</kbd>` : ""}</span>`).join("")}</div></div>`).join("")}</div>
            <button class="gc r" data-o="car" data-d="1" aria-label="Next">${ic("chevright", 20)}</button></div>
          <div class="dots in-a" style="--i:2">${TOOLS.map(() => "<i></i>").join("")}</div>`
        + foot(),
      mount(st) { wireCarousel(st); } },
    { id: "ready", w: 1000,
      html: () => head("Your YouTube is ready.") + `<div class="in-a" style="--i:1">${replica()}</div>`
        + `<div class="foot in-a" style="--i:3"><button class="btn-text" data-o="back">Back</button><button class="btn-white" data-o="start">${ic("play", 18)} Start watching</button></div>`,
      mount(st) { if (S.room) st.querySelector(".rep").style.backgroundImage = `url(${S.room})`; } }
  ];
  const DEMO = [["cat", "20", "Gaming"], ["none", "", "Lecture"], ["word", "prank", "prank"], ["cat", "25", "News & Politics"], ["word", "reaction", "reaction"], ["none", "", "Tutorial"], ["word", "drama", "drama"], ["cat", "23", "Comedy"]];
  // The Watch card shows the Draw tool and its pen stroke only in a build that has frame notes.
  let watchTags = [["Cinema", "R"], ["Lock", "X"]], watchPen = "";
  // @cut:frameNotes start
  if (!globalThis.YW_BUILD?.cut?.frameNotes) { watchTags = [...watchTags, ["Draw", "B"]]; watchPen = `<svg class="m-pen" viewBox="0 0 160 90" preserveAspectRatio="none"><path d="M30 60 C 50 30, 70 30, 80 50 S 110 70, 130 30"/></svg>`; }
  // @cut:frameNotes end
  const TOOLS = [
    { id: "watch", title: "Watch", tags: watchTags,
      mock: `<div class="m-room"></div><div class="m-dimr"></div><div class="m-frame">${watchPen}</div><div class="m-lock">${ic("lock", 16)}</div>` },
    { id: "think", title: "Think", tags: [["Transcript", "⇧T"], ["Summary"], ["Ask"], ["Chapters"], ["Clickbait check"], ["Quiz me"]],
      mock: `<div class="t-frame"></div><div class="t-panel"><div class="t-lines">${"<i></i>".repeat(14).replace(/<i><\/i>/g, () => `<i style="width:${55 + Math.round(Math.random() * 45)}%"></i>`)}</div><div class="t-sum"><i></i><i style="width:80%"></i><i style="width:64%"></i></div><div class="t-ask"></div></div>` },
    { id: "keep", title: "Keep", tags: [["Shelves"], ["Notes", "N"], ["Paths"]],
      mock: `<div class="k-rows">${[0, 1, 2].map((r) => `<div class="k-row" style="--i:${r}">${[0, 1, 2, 3].map((c) => `<i style="--g:${grad(r * 4 + c + 2)}"></i>`).join("")}</div>`).join("")}</div>
        <div class="k-pin"></div><svg class="k-path" viewBox="0 0 160 90" preserveAspectRatio="none"><path d="M24 20 L 62 46 L 102 72"/><circle cx="24" cy="20" r="3"/><circle cx="62" cy="46" r="3"/><circle cx="102" cy="72" r="3"/></svg>` }
  ];

  // ---------- step painters ----------
  function paintMoods() {
    R.querySelectorAll(".tile").forEach((t) => {
      const i = S.d.moods.indexOf(t.dataset.k);
      t.classList.toggle("on", i >= 0); t.setAttribute("aria-pressed", i >= 0);
      t.querySelector(".bd").textContent = i >= 0 ? i + 1 : "";
    });
    const c = $(".count"); if (c) c.textContent = `${S.d.moods.length} / ${YW.MOOD_MAX}`;
    const n = $(".s-moods [data-o=next]"); if (n) n.disabled = !S.d.moods.length;
  }
  const pop = (el) => !RM.matches && el && el.animate([{ transform: "scale(.94)" }, { transform: "scale(1.05)" }, { transform: "scale(1)" }], { duration: 300, easing: E.pop });
  const shake = (el) => !RM.matches && el && el.animate([{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(-4px)" }, { transform: "translateX(0)" }], { duration: 260 });

  function paintBudget(instant) {
    const b = S.d.budget, C = 2 * Math.PI * 110, frac = Math.min(1, b / 180);
    const arc = $(".ring .arc"); if (!arc) return;
    if (instant) arc.style.transition = "none";
    arc.style.strokeDashoffset = C * (1 - frac);
    if (instant) { arc.getBoundingClientRect(); arc.style.transition = ""; }
    R.querySelectorAll("[data-o=budv]").forEach((x) => x.classList.toggle("on", +x.dataset.v === b));
    $(".ring").setAttribute("aria-valuenow", b);
    const v = $(".val b"), from = S.shownBudget ?? b; S.shownBudget = b;
    if (instant || RM.matches || from === b) { v.textContent = fmtMin(b); return; }
    const t0 = performance.now();
    const step = (t) => { if (!S) return; const k = Math.min(1, (t - t0) / 320), e = 1 - Math.pow(1 - k, 3); v.textContent = fmtMin(Math.round((from + (b - from) * e) / 5) * 5); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
    const m = $(".mini"); if (m && !m.hidden) paintMini();
  }
  function setBudget(v) { if (v === S.d.budget) return; S.d.budget = v; paintBudget(false); }
  function stepBudget(d) { const i = Math.max(0, BUDGETS.indexOf(S.d.budget)); setBudget(BUDGETS[Math.max(0, Math.min(BUDGETS.length - 1, (BUDGETS.indexOf(S.d.budget) < 0 ? 2 : i) + d))]); }
  function wireRing(ring) {
    const pick = (e) => {
      const r = ring.getBoundingClientRect(), a = Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2)));
      const frac = ((a / (2 * Math.PI)) + 1) % 1, want = frac * 180;
      setBudget(BUDGETS.reduce((best, m) => (Math.abs(m - want) < Math.abs(best - want) ? m : best), BUDGETS[0]));
    };
    ring.addEventListener("pointerdown", (e) => { ring.setPointerCapture(e.pointerId); ring.style.cursor = "grabbing"; pick(e); ring.onpointermove = pick; });
    ring.addEventListener("pointerup", () => { ring.onpointermove = null; ring.style.cursor = ""; });
    let acc = 0;
    ring.addEventListener("wheel", (e) => { e.preventDefault(); acc += e.deltaY; if (Math.abs(acc) > 40) { stepBudget(acc > 0 ? -1 : 1); acc = 0; } }, { passive: false });
  }
  const miniRing = (b) => { const C = 2 * Math.PI * 9; return `<svg width="18" height="18" viewBox="0 0 22 22" style="transform:rotate(-90deg)"><circle cx="11" cy="11" r="9" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="3.5"/><circle cx="11" cy="11" r="9" fill="none" stroke="#FF0033" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>`; };
  function paintMini() { const m = $(".mini"); m.innerHTML = `${miniRing()}<b>${S.d.budget}m</b>`; }
  // The dial flies to the corner where the real budget pill lives, then becomes that pill.
  function flyRing() {
    const ring = $(".ring svg"), mini = $(".mini");
    if (!ring || !mini) return;
    paintMini();
    const wasHidden = mini.hidden; mini.hidden = false;
    const r0 = ring.getBoundingClientRect(), r1 = mini.querySelector("svg").getBoundingClientRect();
    if (RM.matches || !wasHidden) return;
    mini.style.opacity = "0";
    const f = ring.cloneNode(true); f.classList.add("fly");
    Object.assign(f.style, { left: r0.left + "px", top: r0.top + "px", width: r0.width + "px", height: r0.height + "px" });
    $(".ob").appendChild(f);
    const s = r1.width / r0.width, dx = r1.left + r1.width / 2 - (r0.left + r0.width / 2), dy = r1.top + r1.height / 2 - (r0.top + r0.height / 2);
    f.animate([{ transform: "rotate(-90deg)" }, { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(-90deg)` }], { duration: 760, easing: E.morph, fill: "forwards" })
      .finished.then(() => { f.remove(); mini.style.opacity = ""; mini.animate([{ transform: "scale(.8)" }, { transform: "scale(1)" }], { duration: 300, easing: E.pop }); }, () => f.remove());
  }

  // ---------- taste picks ----------
  // Candidates: the topics just picked (the existing topic ranking, no stat lookups), recent uploads from
  // subscriptions, and one page of history for channel affinity. A handful of calls through the shared queue.
  // Shown without view counts so the pick is about the video, not its popularity. Bait titles, Shorts and
  // live streams never make the list.
  async function loadPicks() {
    const settings = await YW.store.get("settings");
    const T = YW.feedTaste, out = [], seen = new Set(), perCh = new Map();
    let hist = [];
    try { hist = (await YW.yt.history()).slice(0, 40); } catch (e) { report(e, "picks history"); }
    if (S) S.hist = hist;
    const watched = new Set(hist.map((v) => v.id)), aff = new Map();
    hist.forEach((v) => { const k = v.channelId || v.channel; if (k) aff.set(k, (aff.get(k) || 0) + 1); });
    const add = (v, src) => {
      if (!v || !v.id || seen.has(v.id) || watched.has(v.id) || v.duration === "LIVE" || v.progress > 0.03) return;
      const d = T.durS(v.duration); if (d && d < 240) return;
      if (T.bait(v) < 1) return;
      const k = v.channelId || v.channel; if ((perCh.get(k) || 0) >= 2) return;
      perCh.set(k, (perCh.get(k) || 0) + 1); seen.add(v.id); out.push({ ...v, src });
    };
    const topics = S && S.d.topics.length ? S.d.topics.slice(0, 3) : ((settings.moods.learn || {}).seeds || []).slice(0, 2).map((q) => ({ key: "seed-" + q.toLowerCase().replace(/\W+/g, "-"), label: q, q }));
    const lists = await Promise.all(topics.map((t) => YW.topicRank ? YW.topicRank.rank(t, settings, { watched, enrich: 0, n: 6, creators: 2 }).catch((e) => { report(e, "picks rank"); return []; }) : []));
    let subs = [];
    try { subs = await YW.yt.subscriptions(); } catch (e) { report(e, "picks subs"); }
    subs = subs.map((v, i) => ({ v, s: (aff.get(v.channelId || v.channel) || 0) - i * 0.02 })).sort((a, b) => b.s - a.s).map((x) => x.v).slice(0, 24);
    if (YW.feed && YW.feed.allow) subs = await YW.feed.allow(subs, settings, 0).catch(() => subs);
    const tq = lists.map((l) => l.slice());
    while (out.length < 12 && (tq.some((l) => l.length) || subs.length)) {
      tq.forEach((l, i) => { if (out.length < 12 && l.length) add(l.shift(), topics[i].label); });
      if (out.length < 12 && subs.length) add(subs.shift(), "subs");
    }
    return out;
  }
  function pickCard(v, i) {
    return `<button class="pk" data-o="pick" data-id="${esc(v.id)}" style="--i:${Math.min(11, i)}"><div class="th"><img loading="lazy" alt="" src="${esc(YW.thumb ? YW.thumb(v.id) : "https://i.ytimg.com/vi/" + v.id + "/mqdefault.jpg")}">${v.duration ? `<span class="du">${esc(v.duration)}</span>` : ""}<i class="ck">${ic("check", 16)}</i></div><b>${esc(v.title)}</b><span>${esc(v.channel || "")}</span></button>`;
  }
  async function paintPicks(st) {
    if (!S.pool) { S.poolSig = S.d.topics.map((t) => t.key).join(","); S.pool = loadPicks().catch((e) => { report(e, "picks"); return []; }); }
    const list = await Promise.race([S.pool, wait(15000).then(() => null)]);
    if (!S || !st.isConnected) return;
    const grid = st.querySelector(".picks");
    S.cands = list || [];
    if (!S.cands.length) { grid.remove(); return; }
    const r0 = $(".card").getBoundingClientRect();
    grid.innerHTML = S.cands.map(pickCard).join("");
    grid.classList.add("ready");
    paintPickCount();
    const r1 = $(".card").getBoundingClientRect();
    if (!RM.matches && Math.abs(r1.height - r0.height) > 1) $(".card").animate([{ height: r0.height + "px" }, { height: r1.height + "px" }], { duration: 520, easing: E.morph });
  }
  function paintPickCount() {
    R.querySelectorAll(".pk[data-id]").forEach((b) => { const on = S.d.picks.has(b.dataset.id); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    const c = $(".s-picks .count"); if (c) c.textContent = S.d.picks.size;
  }

  const chanChips = () => S.d.rules.channels.map((c, i) => `<button class="chip hide on" data-o="chanx" data-i="${i}">${esc(c.name || c.id)} ${ic("x", 13)}</button>`).join("");
  function paintHide() {
    const r = S.d.rules;
    R.querySelectorAll("[data-o=cat]").forEach((b) => b.classList.toggle("on", r.cats.includes(b.dataset.k)));
    R.querySelectorAll("[data-o=word]").forEach((b) => b.classList.toggle("on", r.words.some((w) => w.toLowerCase() === b.dataset.k.toLowerCase())));
    R.querySelectorAll(".dp").forEach((p) => {
      const [kind, k] = DEMO[+p.dataset.i];
      const gone = kind === "cat" ? r.cats.includes(k) : kind === "word" ? r.words.some((w) => w.toLowerCase() === k) : false;
      p.classList.toggle("gone", gone);
    });
  }

  function wireCarousel(st) {
    const trk = st.querySelector(".trk2"), cards = [...trk.querySelectorAll(".tk")], dots = [...st.querySelectorAll(".dots i")];
    S.car = { trk, cards, at: 0 };
    const paint = () => {
      const mid = trk.getBoundingClientRect().left + trk.clientWidth / 2;
      let best = 0, bd = Infinity;
      cards.forEach((c, i) => {
        const r = c.getBoundingClientRect(), d = (r.left + r.width / 2 - mid) / r.width;
        if (Math.abs(d) < bd) { bd = Math.abs(d); best = i; }
        const a = Math.min(1, Math.abs(d));
        c.style.transform = RM.matches ? "" : `perspective(1200px) rotateY(${-d * 6}deg) scale(${1 - a * .1})`;
        c.style.opacity = 1 - a * .5;
      });
      if (best !== S.car.at || !cards[best].querySelector(".mk.go")) {
        S.car.at = best;
        cards.forEach((c, i) => { c.querySelector(".mk").classList.toggle("go", i === best); const v = c.querySelector("video"); if (v) (i === best ? v.play().catch(() => {}) : v.pause()); });
        dots.forEach((d, i) => d.classList.toggle("on", i === best));
        st.querySelector(".gc.l").disabled = best === 0; st.querySelector(".gc.r").disabled = best === cards.length - 1;
      }
    };
    trk.addEventListener("scroll", () => requestAnimationFrame(paint), { passive: true });
    requestAnimationFrame(paint);
    // Optional clips replace the CSS mocks once they exist.
    TOOLS.forEach(async (t, i) => {
      const u = await art(t.id + ".webm"); if (!u || !S) return;
      const v = document.createElement("video"); Object.assign(v, { muted: true, loop: true, playsInline: true, src: u });
      cards[i].querySelector(".mk").appendChild(v); if (i === S.car.at) v.play().catch(() => {});
    });
  }
  function carGo(d) {
    const c = S.car; if (!c) return false;
    const to = c.at + d; if (to < 0 || to >= c.cards.length) return false;
    const card = c.cards[to];
    c.trk.scrollTo({ left: card.offsetLeft - (c.trk.clientWidth - card.offsetWidth) / 2, behavior: RM.matches ? "auto" : "smooth" });
    return true;
  }

  function replica() {
    const tp = S.d.topics.slice(0, 2).map((t) => t.label);
    const moods = S.d.moods.map((k) => YW.MOOD_LIBRARY.find((m) => m.key === k)).filter(Boolean);
    return `<div class="rep"><div class="rw">
      <div class="sd"><div class="wm">${YW.brand(false, 9, "lg")}</div>
        <span>${ic("home", 13)}Home</span><b>Moods</b>${moods.map((m) => `<span>${ic(m.icon || "target", 13)}${esc(m.label)}</span>`).join("")}</div>
      <div class="mn"><div class="bp">${miniRing()}${S.d.budget}m</div><div class="hero"><i></i></div>
        ${(tp.length ? tp : ["Continue watching", "New from your channels"]).map((t, i) => `<div class="rt">${esc(t)}</div><div class="rr">${[0, 1, 2].map((c) => `<i style="--g:${grad(i * 3 + c + 5)}"></i>`).join("")}</div>`).join("")}</div>
    </div></div>`;
  }

  // ---------- flow ----------
  function paintProg() {
    const id = SCR[S.i].id, k = SETUP.indexOf(id);
    $(".ob").dataset.scr = id;
    $(".ob").classList.toggle("setup", k >= 0);
    R.querySelectorAll(".prog i").forEach((p, i) => { p.className = i === k ? "on" : i < k ? "done" : ""; });
    $(".skip").textContent = SCR[S.i].story || id === "turn" ? "Skip intro" : "Skip setup";
  }

  async function revealRoom() {
    if (S.revealed) return;
    S.revealed = true;
    ramp(0, 520);
    const room = $(".room"), cas = $(".cascade");
    $(".shade").style.opacity = "0";
    setTimeout(() => { cas.classList.add("gone"); setTimeout(() => S && S.anims.forEach((a) => a.pause()), 1100); }, RM.matches ? 0 : 380);
    if (RM.matches) { room.classList.add("on"); return; }
    room.animate([{ clipPath: "circle(0% at 50% 50%)" }, { clipPath: "circle(150% at 50% 50%)" }], { duration: 1300, delay: 300, easing: E.morph, fill: "both" })
      .finished.then(() => room.classList.add("on"), () => {});
  }

  async function storyIn(scr) {
    clearTimeout(S.hold);
    const h = $(".story h1");
    if (h.textContent && !RM.matches) await h.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-10px)", filter: "blur(6px)" }], { duration: 300, easing: E.in, fill: "forwards" }).finished.catch(() => {});
    if (!S) return;
    h.getAnimations().forEach((a) => a.cancel());
    h.innerHTML = words(scr.line);
    scr.enter && scr.enter();
    S.hold = setTimeout(() => S && SCR[S.i] === scr && go(S.i + 1), scr.hold);
  }

  async function cardIn(scr, dir) {
    if (!S.revealed) revealRoom();
    const fl = $(".float"), card = $(".card"), first = !fl.classList.contains("on");
    const old = card.querySelector(".stage:not(.out)");
    const r0 = card.getBoundingClientRect();
    if (old) {
      Object.assign(old.style, { position: "absolute", left: "0", top: "0", width: old.offsetWidth + "px" });
      old.classList.add("out"); old.inert = true;
      old.animate([{ opacity: 1, transform: "none", filter: "blur(0)" }, { opacity: 0, transform: `translateY(${-12 * dir}px)`, filter: "blur(4px)" }], { duration: RM.matches ? 150 : 280, easing: E.in, fill: "forwards" })
        .finished.then(() => old.remove(), () => old.remove());
    }
    const st = document.createElement("div");
    st.className = "stage s-" + scr.id; st.innerHTML = scr.html();
    card.style.setProperty("--w", scr.w + "px");
    card.appendChild(st);
    fl.classList.add("on");
    scr.mount && scr.mount(st);
    const r1 = card.getBoundingClientRect();
    if (first) card.animate([{ opacity: 0, transform: "scale(.92)", filter: "blur(14px)" }, { opacity: 1, transform: "none", filter: "blur(0)" }], { duration: RM.matches ? 200 : 900, delay: RM.matches ? 0 : 700, easing: E.out, fill: "backwards" });
    else if (!RM.matches && (Math.abs(r0.width - r1.width) > 1 || Math.abs(r0.height - r1.height) > 1)) card.animate([{ width: r0.width + "px", height: r0.height + "px" }, { width: r1.width + "px", height: r1.height + "px" }], { duration: 700, easing: E.morph });
    const f = st.querySelector("[data-o=next], [data-o=start]");
    setTimeout(() => { if (S && !R.activeElement?.matches?.("input")) (f || $(".ob")).focus({ preventScroll: true }); }, first ? 900 : 300);
  }

  async function go(to, dir = to > (S ? S.i : 0) ? 1 : -1) {
    if (!S || S.busy || to < 0 || to >= SCR.length || to === S.i) return;
    S.busy = true;
    try {
      const from = SCR[S.i];
      if (dir > 0 && from.save) await from.save().catch((e) => report(e, "save " + from.id));
      from.leave && from.leave(dir);
      if (from.id === "toolkit") S.car = null;
      S.i = to;
      const scr = SCR[to];
      paintProg();
      if (scr.story) await storyIn(scr); else await cardIn(scr, dir);
    } catch (e) { report(e, "go " + to); }
    finally { if (S) setTimeout(() => { if (S) S.busy = false; }, 320); }
  }
  const next = () => go(S.i + 1, 1);
  const back = () => { const id = SCR[S.i].id; if (SETUP.indexOf(id) > 0) go(S.i - 1, -1); };

  // ---------- input ----------
  function addTyped(inp) {
    const v = inp.value.trim().slice(0, 60); if (!v) return;
    const kind = inp.dataset.in;
    if (kind === "topic") {
      const pre = (YW.TOPICS || []).find((t) => t.label.toLowerCase() === v.toLowerCase());
      const key = pre ? pre.key : "t-" + v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40);
      if (!S.d.topics.some((t) => t.key === key)) S.d.topics.push(pre ? { key: pre.key, label: pre.label } : { key, label: v, q: v });
      const exists = R.querySelector(`.s-topics [data-k="${CSS.escape(key)}"]`);
      if (exists) { exists.classList.add("on"); pop(exists); }
      else { const b = document.createElement("button"); b.className = "chip on"; b.dataset.o = "topic"; b.dataset.k = key; b.style.setProperty("--i", 0); b.textContent = v; inp.before(b); pop(b); }
    } else if (kind === "word") {
      if (!S.d.rules.words.some((w) => w.toLowerCase() === v.toLowerCase())) S.d.rules.words.push(v);
      if (!R.querySelector(`[data-o=word][data-k="${CSS.escape(v)}"]`)) { const b = document.createElement("button"); b.className = "chip hide"; b.dataset.o = "word"; b.dataset.k = v; b.textContent = v; inp.before(b); pop(b); }
      paintHide();
    } else if (kind === "chan") {
      if (!S.d.rules.channels.some((c) => (c.name || "").toLowerCase() === v.toLowerCase())) S.d.rules.channels.push(/^UC[\w-]{22}$/.test(v) ? { id: v, name: v } : { name: v });
      R.querySelectorAll("[data-o=chanx]").forEach((b) => b.remove());
      inp.insertAdjacentHTML("beforebegin", chanChips());
    }
    inp.value = "";
  }

  async function onClick(e) {
    const b = e.target.closest("[data-o]");
    if (!b) { if (e.target.closest(".story") && SCR[S.i].story) next(); return; }
    const o = b.dataset.o, k = b.dataset.k;
    switch (o) {
      case "next": return next();
      case "back": return back();
      case "skip": return SCR[S.i].story || SCR[S.i].id === "turn" ? go(SCR.findIndex((x) => x.id === "moods"), 1) : askSkip();
      case "skip-yes": return finish(true);
      case "skip-no": $(".confirm").hidden = true; return;
      case "mood": {
        const i = S.d.moods.indexOf(k);
        if (i >= 0) { if (S.d.moods.length > 1) S.d.moods.splice(i, 1); else return shake(b); }
        else if (S.d.moods.length >= YW.MOOD_MAX) return shake($(".count"));
        else S.d.moods.push(k);
        pop(b); return paintMoods();
      }
      case "topic": {
        const i = S.d.topics.findIndex((t) => t.key === k);
        if (i >= 0) S.d.topics.splice(i, 1);
        else { const m = (YW.TOPICS || []).find((t) => t.key === k); S.d.topics.push(m ? { key: m.key, label: m.label } : { key: k, label: b.textContent.trim(), q: b.textContent.trim() }); }
        b.classList.toggle("on", i < 0); return pop(b);
      }
      case "pick": { const id = b.dataset.id; if (S.d.picks.has(id)) S.d.picks.delete(id); else S.d.picks.add(id); pop(b); return paintPickCount(); }
      case "bud": return stepBudget(+b.dataset.d);
      case "budv": return setBudget(+b.dataset.v);
      case "cat": { const c = S.d.rules.cats, i = c.indexOf(k); if (i >= 0) c.splice(i, 1); else c.push(k); pop(b); return paintHide(); }
      case "word": { const w = S.d.rules.words, i = w.findIndex((x) => x.toLowerCase() === k.toLowerCase()); if (i >= 0) w.splice(i, 1); else w.push(k); pop(b); return paintHide(); }
      case "chanx": S.d.rules.channels.splice(+b.dataset.i, 1); R.querySelectorAll("[data-o=chanx]").forEach((x) => x.remove()); return R.querySelector("[data-in=chan]").insertAdjacentHTML("beforebegin", chanChips());
      case "car": return carGo(+b.dataset.d);
      case "start": return startWatching();
    }
  }
  function askSkip() { const c = $(".confirm"); c.hidden = false; c.querySelector("[data-o=skip-no]").focus(); }

  function onKey(e) {
    const t = e.composedPath()[0], typing = t && /^(INPUT|TEXTAREA)$/.test(t.tagName);
    const id = SCR[S.i].id;
    if (e.key === "Escape") { e.preventDefault(); if (!$(".confirm").hidden) { $(".confirm").hidden = true; return; } if (typing) { t.blur(); return; } return onClick({ target: $(".skip") }); }
    if (typing) { if (e.key === "Enter") { e.preventDefault(); addTyped(t); } return; }
    if (e.key === "Enter" && t && t.tagName === "BUTTON" && !t.classList.contains("ob")) return; // the focused button clicks itself
    if (id === "budget" && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) { e.preventDefault(); return stepBudget(e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 1); }
    if (id === "toolkit" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); if (carGo(e.key === "ArrowRight" ? 1 : -1)) return; }
    if (e.key === "ArrowRight" || e.key === "Enter" || (e.key === " " && SCR[S.i].story)) {
      e.preventDefault();
      if (id === "moods" && !S.d.moods.length) return;
      if (id === "ready") return startWatching();
      return next();
    }
    if (e.key === "ArrowLeft") { e.preventDefault(); return back(); }
  }
  // While onboarding is up nothing else sees keys: this runs before the YouWatch shortcuts and YouTube's player.
  ["keydown", "keypress", "keyup"].forEach((type) => window.addEventListener(type, (e) => {
    if (!host) return;
    e.stopImmediatePropagation();
    if (type === "keydown" && S) { try { onKey(e); } catch (x) { report(x, "key"); } }
  }, true));

  // ---------- parallax ----------
  function wireParallax(ob) {
    if (RM.matches) return;
    let tx = 0, ty = 0, x = 0, y = 0, running = false;
    const room = $(".room"), fl = $(".float");
    const loop = () => {
      if (!S) return;
      x += (tx - x) * .08; y += (ty - y) * .08;
      room.style.transform = `translate3d(${-x * 1.5}%, ${-y * 1.5}%, 0)`;
      fl.style.transform = `translate3d(${x * 10}px, ${y * 8}px, 0)`;
      if (Math.abs(tx - x) > .0005 || Math.abs(ty - y) > .0005) requestAnimationFrame(loop); else running = false;
    };
    ob.addEventListener("pointermove", (e) => {
      tx = e.clientX / innerWidth - .5; ty = e.clientY / innerHeight - .5;
      if (!running) { running = true; requestAnimationFrame(loop); }
    }, { passive: true });
  }

  // ---------- open / close ----------
  async function open(o = {}) {
    if (host) return;
    if (!document.getElementById("youwatch-root")) { location.href = "/?yw=welcome"; return; }
    try {
      const s = await YW.store.get("settings");
      const rules = (YW.feed && YW.feed.rulesOf) ? YW.feed.rulesOf(s) : { cats: [], words: [], channels: [] };
      S = {
        i: 0, anims: [], busy: false, revealed: false, room: null,
        d: { moods: (s.moodOrder || YW.MOOD_DEFAULT).filter((k) => YW.MOOD_LIBRARY.some((m) => m.key === k)).slice(0, YW.MOOD_MAX), topics: JSON.parse(JSON.stringify(s.topics || [])), budget: BUDGETS.includes(s.budgetMin) ? s.budgetMin : 90, rules: JSON.parse(JSON.stringify(rules)), picks: new Set(((YW.feedTaste.get() || {}).picks || []).map((p) => p.id)) }
      };
      host = document.createElement("div"); host.id = "yw-onboard";
      R = host.attachShadow({ mode: "open" });
      R.innerHTML = `<style>${STYLE}</style>
        <div class="ob" tabindex="-1" role="dialog" aria-modal="true" aria-label="Welcome to YouWatch" data-scr="pull">
          <div class="cascade"><div class="tilt"></div></div><div class="shade"></div>
          <img class="room" alt="">
          <div class="veil"></div>
          <div class="story"><div class="in"><div class="clock"></div><h1></h1></div></div>
          <div class="top"><button class="skip" data-o="skip">Skip intro</button><div class="prog">${SETUP.map(() => "<i></i>").join("")}</div><div class="mini" hidden></div></div>
          <div class="float"><div class="card"></div></div>
          <div class="confirm" hidden><span>Skip setup?</span><button class="btn-text" data-o="skip-no">Keep going</button><button class="btn-white" data-o="skip-yes">Skip</button></div>
        </div>`;
      document.documentElement.appendChild(host);
      const ob = $(".ob");
      ob.addEventListener("click", (e) => onClick(e).catch((x) => report(x, "click")));
      ob.addEventListener("wheel", (e) => { if (!e.target.closest || !e.composedPath().some((n) => n.classList && (n.classList.contains("stage") || n.classList.contains("trk2")))) e.preventDefault(); }, { passive: false });
      wireParallax(ob);
      ob.focus({ preventScroll: true });
      document.querySelectorAll("video").forEach((v) => { try { v.pause(); } catch (x) {} });
      buildCascade(null);
      art("feed.webp").then((u) => { if (u && S && !S.revealed) buildCascade(u); });
      Promise.all([art("room.webp"), YW.assetURL("img/room.jpg").catch(() => null)]).then(([a, b]) => { if (!S) return; S.room = a || b; if (S.room) $(".room").src = S.room; const rep = $(".rep"); if (rep && S.room) rep.style.backgroundImage = `url(${S.room})`; });
      if (o.setup) { S.i = SCR.findIndex((x) => x.id === "turn"); paintProg(); revealRoom(); await cardIn(SCR[S.i], 1); }
      else { paintProg(); storyIn(SCR[0]); }
    } catch (e) { report(e, "open"); close(); }
  }

  function close() {
    if (S) { clearTimeout(S.hold); S.anims.forEach((a) => a.cancel()); }
    if (host) host.remove();
    host = null; R = null; S = null;
  }

  async function finish(skipped) {
    if (!S) return;
    try { await L.set({ onboard: { v: 1, done: Date.now(), skipped: !!skipped, pending: false } }); } catch (e) { report(e, "finish"); }
    const ob = $(".ob"); ob.classList.add("closing");
    await wait(RM.matches ? 50 : 460);
    close();
    handOff();
  }
  // Back to the app with the new settings, then the intent sheet ("What are you here for?") unless a session is running.
  async function handOff() {
    try {
      if (new URLSearchParams(location.search).get("yw") === "welcome") history.replaceState({}, "", "/");
      if (YW.app && YW.app.route) await YW.app.route();
      const app = document.getElementById("youwatch-root");
      const sheetUp = app && app.shadowRoot && app.shadowRoot.querySelector(".root.sheet-open");
      const session = await YW.store.get("session");
      if (!sheetUp && !(YW.sessionActive && YW.sessionActive(session)) && YW.app && YW.app.openSheet) YW.app.openSheet();
    } catch (e) { report(e, "handoff"); }
  }

  // The replica grows into the real window, then the real app shows through.
  async function startWatching() {
    if (!S || S.ending) return;
    S.ending = true;
    const rep = $(".rep"), ob = $(".ob");
    try { await L.set({ onboard: { v: 1, done: Date.now(), skipped: false, pending: false } }); } catch (e) { report(e, "finish"); }
    if (rep && !RM.matches) {
      const r = rep.getBoundingClientRect(), z = rep.cloneNode(true);
      z.classList.add("zoom"); Object.assign(z.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
      ob.appendChild(z); rep.style.visibility = "hidden";
      $(".card").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: "forwards" });
      $(".top").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: "forwards" });
      await z.animate([{ left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", borderRadius: "26px" },
        { left: "0px", top: "0px", width: innerWidth + "px", height: innerHeight + "px", borderRadius: "0px" }], { duration: 720, easing: E.morph, fill: "forwards" }).finished.catch(() => {});
    }
    ob.classList.add("closing");
    await wait(RM.matches ? 50 : 460);
    close();
    handOff();
  }

  // Opens on its own once after install, or on /?yw=welcome.
  async function boot() {
    if (location.pathname !== "/") return;
    const want = new URLSearchParams(location.search).get("yw") === "welcome";
    let pending = false;
    if (!want) { try { pending = !!((await L.get("onboard")).onboard || {}).pending; } catch (e) { return; } }
    if (!want && !pending) return;
    for (let i = 0; i < 80 && !document.getElementById("youwatch-root"); i++) await wait(250);
    if (!document.getElementById("youwatch-root")) return;
    await wait(300);
    open();
  }
  setTimeout(() => boot().catch((e) => report(e, "boot")), 0);

  return { open, close, isOpen: () => !!host };
})();
