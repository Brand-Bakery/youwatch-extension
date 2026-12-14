// Movie subtitles: one phrase at a time, centred near the bottom of the player, swapped whole.
// The caption track comes from the YouTube player's own download (content/moviesubs-main.js), so the language
// is whatever the user picked in YouTube's CC menu and YouWatch sends no requests of its own.
// Word-timed auto captions are regrouped into phrases at pauses, punctuation and a length limit.
// YouTube's own caption window is hidden only while a phrase track for the current video is ready.
(() => {
  const MAX = 64, SOFT = 36, GAP = 0.55, LONG = 5.5, HOLD = 0.6, MIN = 0.9;
  const JOIN = /^(and|but|so|because|which|that|then|or|when|while|where|if|though|although|until|unless|since)$/i;

  // ---------- parsing ----------
  const clean = (s) => String(s || "").replace(/​/g, "").replace(/\s+/g, " ").trim();
  function fromJson3(j) {
    const words = [], cues = [];
    const evs = (j && j.events) || [];
    let timed = false;
    for (const ev of evs) {
      if (!ev.segs) continue;
      if (ev.segs.length > 1 && ev.segs.some((g) => g.tOffsetMs)) { timed = true; break; }
    }
    for (const ev of evs) {
      if (!ev.segs || !Number.isFinite(ev.tStartMs)) continue;
      const s0 = ev.tStartMs / 1000;
      if (timed) {
        for (const g of ev.segs) {
          const w = clean(g.utf8);
          if (w) words.push({ s: s0 + (g.tOffsetMs || 0) / 1000, w });
        }
      } else {
        const t = ev.segs.map((g) => g.utf8 || "").join("").replace(/​/g, "").split("\n").map(clean).filter(Boolean).join("\n");
        if (t) cues.push({ s: s0, e: s0 + (ev.dDurationMs || 2000) / 1000, t });
      }
    }
    return timed ? { words } : { cues };
  }
  function fromXml(body) {
    const doc = new DOMParser().parseFromString(body, "text/xml");
    const words = [], cues = [];
    const ps = doc.querySelectorAll("p");
    if (ps.length) { // srv3: times in ms, <s t> word offsets
      let timed = false;
      for (const p of ps) if (p.querySelectorAll("s[t]").length > 1) { timed = true; break; }
      for (const p of ps) {
        const s0 = Number(p.getAttribute("t")) / 1000, d = Number(p.getAttribute("d") || 2000) / 1000;
        if (!Number.isFinite(s0)) continue;
        if (timed) for (const g of p.querySelectorAll("s")) { const w = clean(g.textContent); if (w) words.push({ s: s0 + Number(g.getAttribute("t") || 0) / 1000, w }); }
        else { const t = clean(p.textContent); if (t) cues.push({ s: s0, e: s0 + d, t }); }
      }
      return timed ? { words } : { cues };
    }
    for (const n of doc.querySelectorAll("text")) { // srv1: times in seconds
      const s0 = Number(n.getAttribute("start")), d = Number(n.getAttribute("dur") || 2);
      const t = clean(n.textContent);
      if (t && Number.isFinite(s0)) cues.push({ s: s0, e: s0 + d, t });
    }
    return { cues };
  }

  // Word-timed captions -> phrases. Breaks at a pause, after . ? ! or a comma once the line has some length,
  // before a joining word past SOFT characters, and always before MAX characters or LONG seconds.
  function phrases(words) {
    words.sort((a, b) => a.s - b.s);
    const ws = [];
    for (const x of words) { const p = ws[ws.length - 1]; if (!p || p.s !== x.s || p.w !== x.w) ws.push(x); }
    for (let i = 0; i < ws.length; i++) {
      const next = ws[i + 1] ? ws[i + 1].s : Infinity;
      ws[i].e = Math.min(next, ws[i].s + Math.min(1, Math.max(0.3, ws[i].w.length * 0.075)));
    }
    const out = [];
    let cur = [], len = 0;
    const flush = () => { if (cur.length) out.push(cur); cur = []; len = 0; };
    for (const w of ws) {
      if (cur.length) {
        const prev = cur[cur.length - 1];
        const add = len + 1 + w.w.length;
        if (w.s - prev.e > GAP || /[.?!…]["')\]]?$/.test(prev.w) || (/[,;:]$/.test(prev.w) && len >= 20) ||
            (len >= SOFT && JOIN.test(w.w)) || add > MAX || w.s - cur[0].s > LONG) flush();
      }
      cur.push(w); len += (len ? 1 : 0) + w.w.length;
    }
    flush();
    // Tracks with no punctuation get a capital on every phrase; punctuated ones only after a sentence end.
    const bare = !ws.some((x) => /[.?!,]/.test(x.w));
    const cues = out.map((g, i) => {
      let t = g.map((x) => x.w).join(" ");
      if (bare || i === 0 || /[.?!…]["')\]]?$/.test(out[i - 1][out[i - 1].length - 1].w)) t = t.charAt(0).toUpperCase() + t.slice(1);
      return { s: g[0].s, e: g[g.length - 1].e + HOLD, t };
    });
    return settle(cues);
  }
  // No overlaps: a cue ends where the next begins, and stays at least MIN seconds when there is room.
  function settle(cues) {
    cues.sort((a, b) => a.s - b.s);
    const out = [];
    for (const c of cues) {
      const p = out[out.length - 1];
      if (p && p.t === c.t && c.s - p.e < 0.3) { p.e = Math.max(p.e, c.e); continue; }
      out.push({ s: c.s, e: c.e, t: c.t });
    }
    for (let i = 0; i < out.length; i++) {
      const next = out[i + 1] ? out[i + 1].s : Infinity;
      out[i].e = Math.min(Math.max(out[i].e, out[i].s + MIN), next);
    }
    return out.filter((c) => c.e > c.s);
  }
  function build(body) {
    const b = String(body || "").trimStart();
    let r;
    if (b[0] === "{") r = fromJson3(JSON.parse(b));
    else if (b[0] === "<") r = fromXml(b);
    else return [];
    return r.words ? phrases(r.words) : settle(r.cues);
  }
  // Last cue that has started by t, if it is still showing.
  function at(cues, t) {
    let lo = 0, hi = cues.length - 1, i = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (cues[m].s <= t) { i = m; lo = m + 1; } else hi = m - 1; }
    return i >= 0 && t < cues[i].e ? i : -1;
  }

  if (typeof window === "undefined" || typeof document === "undefined") { // node tests
    if (typeof module !== "undefined") module.exports = { fromJson3, phrases, settle, at };
    return;
  }

  window.YW = window.YW || {};
  const report = (e, ctx) => { try { if (e && e.name !== "AbortError" && YW.err) YW.err.report(e, { src: "moviesubs", ctx }); } catch (x) {} };

  // ---------- state ----------
  const S = { on: true, vid: "", cues: [], idx: -2, active: false, raf: 0 };
  let player = null, video = null, cc = null, box = null, line = null, ccObs = null, ro = null;
  const vidNow = () => (location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") || "" : "");

  function css() {
    if (document.getElementById("yw-msubs-css")) return;
    const st = document.createElement("style");
    st.id = "yw-msubs-css";
    st.textContent = `
#movie_player.yw-msub:not(.ad-showing) .ytp-caption-window-container { display: none !important; }
#movie_player .yw-msubs { position: absolute; left: 0; right: 0; bottom: 7%; z-index: 40; display: none; justify-content: center;
  pointer-events: none; contain: layout paint style; transform: translateY(0); transition: transform .2s ease; }
#movie_player.yw-msub:not(.ad-showing) .yw-msubs { display: flex; }
#movie_player.yw-msub:not(.ytp-autohide) .yw-msubs { transform: translateY(-52px); }
#movie_player.yw-msub.ytp-fullscreen:not(.ytp-autohide) .yw-msubs { transform: translateY(-76px); }
#movie_player .yw-msubs > span { max-width: 80%; text-align: center; white-space: pre-line; text-wrap: balance; color: #ebe7df;
  font: 600 1em/1.3 "Segoe UI", "Open Sans", "Noto Sans", "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: .01em;
  -webkit-font-smoothing: antialiased; -webkit-text-stroke: .09em rgba(16,14,12,.62); paint-order: stroke fill;
  text-shadow: 0 0 .5px rgba(235,231,223,.55), 0 1px 3px rgba(0,0,0,.55); }
#movie_player .yw-msubs > span:empty { display: none; }`;
    (document.head || document.documentElement).appendChild(st);
  }

  function show(i) {
    if (i === S.idx) return;
    S.idx = i;
    line.textContent = i >= 0 ? S.cues[i].t : "";
  }
  function tick() { if (S.active && video) show(at(S.cues, video.currentTime)); }
  function loop() {
    S.raf = 0;
    if (!S.active || !video || video.paused || document.hidden) return;
    tick();
    S.raf = requestAnimationFrame(loop);
  }
  function kick() { tick(); if (!S.raf && S.active && video && !video.paused && !document.hidden) S.raf = requestAnimationFrame(loop); }
  function halt() { if (S.raf) cancelAnimationFrame(S.raf); S.raf = 0; tick(); }

  function ccOn() { return !!cc && cc.getAttribute("aria-pressed") === "true"; }
  function sync() {
    const want = S.on && !!player && !!line && S.cues.length > 0 && S.vid === vidNow() && ccOn();
    if (want === S.active) { if (want) kick(); return; }
    S.active = want;
    player.classList.toggle("yw-msub", want);
    if (!want) { halt(); show(-1); } else { S.idx = -2; kick(); }
  }

  function size() {
    if (!player || !box) return;
    const h = player.clientHeight || 360;
    box.style.fontSize = Math.round(Math.max(13, Math.min(38, h * 0.033))) + "px";
  }

  // timeupdate is the backstop when rAF is throttled, and re-attaches what a player re-render dropped.
  function guard() {
    if (S.active && player) {
      if (!player.classList.contains("yw-msub")) player.classList.add("yw-msub");
      if (box && !box.isConnected) player.appendChild(box);
    }
    tick();
  }
  const onVid = { play: kick, playing: kick, seeked: kick, timeupdate: guard, ratechange: kick, pause: halt, ended: halt, emptied: halt };
  function bind() {
    const p = document.getElementById("movie_player");
    if (p !== player) {
      if (ro) ro.disconnect();
      player && player.classList.remove("yw-msub");
      player = p; box = line = null;
      if (p) {
        css();
        box = document.createElement("div"); box.className = "yw-msubs";
        line = document.createElement("span"); box.appendChild(line);
        p.appendChild(box);
        ro = new ResizeObserver(size); ro.observe(p); size();
      }
    } else if (p && box && !box.isConnected) p.appendChild(box);
    const v = p && (p.querySelector("video.html5-main-video") || p.querySelector("video"));
    if (v !== video) {
      if (video) for (const k in onVid) video.removeEventListener(k, onVid[k]);
      video = v;
      if (v) for (const k in onVid) v.addEventListener(k, onVid[k], { passive: true });
    }
    const b = p && p.querySelector(".ytp-subtitles-button");
    if (b !== cc) {
      if (ccObs) ccObs.disconnect();
      cc = b;
      if (b) { ccObs = new MutationObserver(sync); ccObs.observe(b, { attributes: true, attributeFilter: ["aria-pressed"] }); }
    }
  }

  function onNavigate() {
    try {
      const v = vidNow();
      if (v !== S.vid) { S.vid = v; S.cues = []; S.idx = -2; }
      if (!v) { sync(); return; }
      bind();
      if (!S.cues.length) window.postMessage({ ywMsReq: v }, location.origin);
      sync();
      if (!cc) setTimeout(() => { try { bind(); sync(); } catch (e) { report(e, "rebind"); } }, 1500);
    } catch (e) { report(e, "navigate"); }
  }

  window.addEventListener("message", (e) => {
    const d = e.source === window && e.data && e.data.ywMs;
    if (!d || typeof d.body !== "string" || typeof d.vid !== "string") return;
    try {
      if (d.vid !== vidNow()) return; // an ad, a preview or a video we already left
      S.vid = d.vid;
      S.cues = build(d.body);
      S.idx = -2;
      bind();
      S.active = false; // force a fresh sync with the new track
      sync();
    } catch (err) { S.cues = []; sync(); report(err, "parse " + (d.kind || "std") + " " + d.lang); }
  });

  document.addEventListener("yt-navigate-finish", onNavigate);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) kick(); });
  setTimeout(onNavigate, 0);

  // ---------- setting ----------
  const isOn = (st) => !(st && st.movieSubs === false);
  try {
    chrome.storage.local.get("settings").then((r) => { S.on = isOn(r.settings); sync(); }).catch(() => {});
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== "local" || !ch.settings) return;
      const on = isOn(ch.settings.newValue);
      if (on !== S.on) { S.on = on; sync(); }
    });
  } catch (e) { /* extension context gone */ }

  // The Settings > Player "Movie subtitles" row is in content/settings-player.js.

  YW.movieSubs = { build, at, state: () => ({ on: S.on, active: S.active, vid: S.vid, cues: S.cues.length, idx: S.idx }) };
})();
