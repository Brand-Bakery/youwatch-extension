// Dashboard: watch stats and learning insights. Page ?yw=dash, sidebar item under Home.
// Data is local first: usage (time, already tracked by watch.js), watchLog (per video, tracked here),
// commentLog (comments posted from this browser, counted here), paths, topics, tab tasks (YW.tabTasks).
// The only YouTube call is one browse of the Liked playlist (VLLL) through the shared queue, cached 6 hours.
window.YW = window.YW || {};

YW.dash = (() => {
  if (window.top !== window) return { render() {} };
  const L = chrome.storage.local;
  const rep = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "dashboard", ctx }); } catch (x) {} };
  const day = (d) => YW.today(d);
  const daysBack = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };

  // ---------------- tracking (watch pages) ----------------
  // Seconds are kept in memory and written every 15 s and when the page hides, so playback never waits on storage.
  const WL_MAX = 3000, TICK = 5;
  const pend = new Map(); // id -> { s, hours: {h: sec}, pct, t, c, ci, m }
  let writes = Promise.resolve();
  const vidId = () => location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null;
  const player = () => document.querySelector("video.html5-main-video") || document.querySelector("#movie_player video");
  function meta() {
    const h1 = document.querySelector("ytd-watch-metadata h1 yt-formatted-string, ytd-watch-metadata h1");
    const a = document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a, ytd-video-owner-renderer a.yt-simple-endpoint");
    const t = (h1 && h1.textContent.trim()) || document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*-\s*YouTube$/, "");
    return { t, c: a ? a.textContent.trim() : "", ci: a ? (a.getAttribute("href") || "") : "" };
  }
  async function tick() {
    try {
      const id = vidId(), v = player();
      if (!id || !v || v.paused || v.ended || v.readyState < 3) return;
      const p = pend.get(id) || { s: 0, hours: {}, pct: 0 };
      p.s += TICK;
      const h = new Date().getHours(); p.hours[h] = (p.hours[h] || 0) + TICK;
      if (v.duration && isFinite(v.duration)) p.pct = Math.max(p.pct, Math.round((v.currentTime / v.duration) * 100));
      if (p.s >= 15 && !p.t) Object.assign(p, meta()); // after 15 s the page header belongs to this video
      if (!p.m) {
        const s = await YW.store.get("session");
        p.m = (YW.sessionActive(s) && s.mood) || (await YW.store.get("lastMood")) || "";
      }
      pend.set(id, p);
    } catch (e) { rep(e, "tick"); }
  }
  function flush() {
    if (!pend.size) return writes;
    const batch = new Map(pend); pend.clear();
    writes = writes.then(async () => {
      try {
        const { watchLog: w0 } = await L.get("watchLog");
        const w = w0 && w0.items ? w0 : { since: Date.now(), items: {}, hours: Array(24).fill(0) };
        const today = day(), now = Date.now();
        for (const [id, p] of batch) {
          const it = w.items[id] || (w.items[id] = { id, f: now, s: 0, d: {}, p: 0 });
          it.s += p.s; it.l = now; it.p = Math.max(it.p || 0, p.pct);
          it.d[today] = (it.d[today] || 0) + p.s;
          if (p.t) { it.t = p.t; it.c = p.c; it.ci = p.ci; }
          if (p.m && !it.m) it.m = p.m;
          for (const h in p.hours) w.hours[h] = (w.hours[h] || 0) + p.hours[h];
        }
        const ids = Object.keys(w.items);
        if (ids.length > WL_MAX) ids.sort((a, b) => w.items[a].l - w.items[b].l).slice(0, ids.length - WL_MAX).forEach((k) => delete w.items[k]);
        await L.set({ watchLog: w });
      } catch (e) { rep(e, "flush"); }
    });
    return writes;
  }

  // Comments posted from this browser. YouTube has no endpoint for your own comment history.
  function onCommentClick(e) {
    try {
      const btn = e.target.closest && e.target.closest("#submit-button");
      if (!btn) return;
      const box = btn.closest("ytd-commentbox, ytd-comment-simplebox-renderer, ytd-comment-reply-dialog-renderer");
      if (!box) return;
      const ed = box.querySelector("#contenteditable-root, [contenteditable='true'], textarea");
      const text = ed ? (ed.value ?? ed.textContent ?? "").trim() : "";
      if (!text) return;
      writes = writes.then(async () => {
        const { commentLog: c0 } = await L.get("commentLog");
        const c = c0 || { since: Date.now(), n: 0, d: {} };
        c.n++; c.d[day()] = (c.d[day()] || 0) + 1;
        await L.set({ commentLog: c });
      }).catch((x) => rep(x, "comment"));
    } catch (x) { rep(x, "comment click"); }
  }

  try {
    setInterval(tick, TICK * 1000);
    setInterval(flush, 15000);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
    document.addEventListener("yt-navigate-start", flush);
    document.addEventListener("click", onCommentClick, true);
  } catch (e) { rep(e, "init"); }

  // ---------------- likes ----------------
  const LIKE_TTL = 6 * 36e5;
  const txt = (t) => !t ? "" : t.simpleText ?? (t.runs ? t.runs.map((r) => r.text).join("") : t.content ?? "");
  function countIn(json) {
    let best = 0;
    (function walk(o, d) {
      if (!o || typeof o !== "object" || d > 30 || best) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      for (const k in o) {
        const v = o[k];
        const s = typeof v === "string" ? v : (v && (v.simpleText || v.content || (v.runs && txt(v)))) || "";
        const m = typeof s === "string" && /^([\d,.]+)\s+videos?$/i.exec(s.trim());
        if (m) { best = parseInt(m[1].replace(/[,.]/g, ""), 10) || 0; return; }
        if (v && typeof v === "object") walk(v, d + 1);
      }
    })(json, 0);
    return best;
  }
  let likeInflight = null;
  async function likes(force) {
    const { dashLikes: c } = await L.get("dashLikes");
    if (!force && c && Date.now() - c.at < LIKE_TTL) return c;
    if (!YW.yt.signedIn()) return c || null;
    if (!likeInflight) likeInflight = (async () => {
      try {
        const j = await YW.yt.call("browse", { browseId: "VLLL" });
        const list = YW.yt._parse.videos(j);
        const n = countIn(j) || list.length;
        const hist = (c && c.hist) || {};
        hist[day()] = n;
        Object.keys(hist).sort().slice(0, -60).forEach((k) => delete hist[k]);
        const v = { at: Date.now(), n, exact: !!countIn(j), list: list.slice(0, 12), hist };
        await L.set({ dashLikes: v });
        return v;
      } catch (e) { rep(e, "likes"); return c || null; }
      finally { likeInflight = null; }
    })();
    return likeInflight;
  }

  // ---------------- maths ----------------
  function range(n) { const out = []; for (let i = n - 1; i >= 0; i--) out.push(day(daysBack(i))); return out; }
  const sumUsage = (usage, keys) => keys.reduce((a, k) => { const u = usage[k] || {}; a.learn += u.learn || 0; a.other += u.other || 0; return a; }, { learn: 0, other: 0 });
  function videosIn(items, keys) {
    const set = new Set(keys);
    return items.filter((it) => Object.keys(it.d || {}).some((k) => set.has(k) && it.d[k] >= 30));
  }
  const secIn = (it, keys) => keys.reduce((a, k) => a + ((it.d && it.d[k]) || 0), 0);
  const hm = (sec) => { const m = Math.round(sec / 60); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };
  const pct = (a, b) => b ? Math.round((a / b) * 100) : 0;
  const fmtN = (n) => Number(n || 0).toLocaleString(undefined);
  const hourLabel = (h) => `${((h + 11) % 12) + 1}${h < 12 ? "am" : "pm"}`;
  function delta(cur, prev, unit = "") {
    if (!prev && !cur) return "";
    if (!prev) return `<span class="db-d up">new</span>`;
    const d = Math.round(((cur - prev) / prev) * 100);
    if (!d) return `<span class="db-d">0%${unit}</span>`;
    return `<span class="db-d ${d > 0 ? "up" : "down"}">${d > 0 ? "+" : ""}${d}%${unit}</span>`;
  }

  // Extra title words for the built-in topics (feed.js YW.TOPICS keys); custom topics use their own words.
  const SYN = {
    ai: "ai gpt llm llms chatgpt openai claude gemini neural network networks machine learning deep transformer transformers agents",
    tech: "tech iphone android laptop gadget gadgets review apple samsung",
    code: "programming coding code python javascript typescript react rust golang java algorithms developer api backend frontend",
    science: "science physics chemistry biology experiment quantum",
    space: "space astronomy nasa isro planet planets galaxy universe black hole rocket orbit mars moon",
    startups: "startup startups founder founders vc fundraising saas yc business",
    finance: "finance investing invest stock stocks market mutual fund funds index sip tax money economy",
    design: "design ui ux typography figma interface interfaces grid branding",
    math: "math maths mathematics calculus algebra geometry linear proof",
    history: "history ancient empire war medieval",
    psych: "psychology mind brain behaviour behavior habits",
    health: "health fitness nutrition sleep workout diet",
    cars: "car cars ev drive engine",
    chess: "chess opening endgame magnus",
    photo: "photography camera lens photo",
    cook: "cooking recipe recipes food kitchen",
    geo: "geopolitics war china russia india usa foreign policy",
    prod: "productivity focus habits notion workflow",
    film: "film movie cinema video essay director",
    music: "music theory chord chords harmony scale"
  };
  function topicWords(t) {
    const meta = (YW.TOPICS || []).find((x) => (x.key || x[0]) === t.key);
    const q = t.q || (Array.isArray(meta) ? meta[2] : meta && meta.q) || "";
    const stop = new Set(["and", "the", "for", "explained", "simply", "from", "scratch", "videos", "video", "reviews"]);
    return [...new Set(`${t.label} ${q} ${SYN[t.key] || ""}`.toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 1 && !stop.has(w)))];
  }
  function topicStats(topics, items, keys, settings, creators) {
    return topics.map((t) => {
      const words = topicWords(t);
      const pins = (((settings.topicPins || {})[t.key] || {}).pin || []);
      const chans = [...pins, ...(((creators[t.key] || {}).list) || [])];
      const ids = new Set(chans.map((c) => c.id)), names = new Set(chans.map((c) => String(c.name || "").toLowerCase()));
      const re = words.length ? new RegExp(`\\b(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i") : null;
      const hits = items.filter((it) => {
        const cid = String(it.ci || "").split("/channel/")[1];
        return (cid && ids.has(cid)) || (it.c && names.has(it.c.toLowerCase())) || (re && re.test(it.t || ""));
      });
      const inRange = hits.filter((it) => secIn(it, keys) > 0);
      const sec = inRange.reduce((a, it) => a + secIn(it, keys), 0);
      const done = inRange.filter((it) => (it.p || 0) >= 90).length;
      const byCh = {};
      inRange.forEach((it) => { if (it.c) byCh[it.c] = (byCh[it.c] || 0) + secIn(it, keys); });
      const top = Object.entries(byCh).sort((a, b) => b[1] - a[1])[0];
      const last = hits.reduce((a, it) => Math.max(a, it.l || 0), 0);
      return { t, sec, n: inRange.length, done, top: top ? top[0] : "", last };
    });
  }

  // ---------------- view ----------------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 16) => (YW.icon ? YW.icon(n, s) : "");
  const LEARN = "#E5483B", OTHER = "#3D7BD9"; // validated pair on the dark surface (dataviz validator, all checks pass)
  const STYLE = `
    .db-seg { display: inline-flex; padding: 4px; gap: 2px; border-radius: 999px; background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.18); backdrop-filter: blur(30px); -webkit-backdrop-filter: blur(30px); }
    .db-seg button { height: 36px; padding: 0 16px; border-radius: 999px; font-size: 14px; font-weight: 500; color: var(--dim); }
    .db-seg button.on { background: rgba(255,255,255,.92); color: #0A0A0B; }
    .db-kpis { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); }
    .db-kpi { padding: 4px 28px 4px 0; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
    .db-kpi + .db-kpi { padding-left: 28px; border-left: 1px solid var(--line); }
    .db-kpi .lab { font-size: 12px; font-weight: 600; letter-spacing: 1.4px; text-transform: uppercase; color: var(--faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .db-kpi .num { font-size: 44px; font-weight: 600; letter-spacing: -1.6px; line-height: 1; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .db-kpi .num small { font-size: 21px; letter-spacing: -.4px; color: var(--dim); font-weight: 500; margin-left: 2px; }
    .db-kpi .sub { display: flex; gap: 10px; align-items: center; font-size: 13px; color: var(--dim); min-height: 18px; white-space: nowrap; }
    .db-d { font-variant-numeric: tabular-nums; color: var(--dim); }
    .db-d.up { color: var(--green); } .db-d.down { color: var(--warn); }
    .db-kpi.off .num { color: var(--faint); }
    .db-two { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 56px; align-items: start; }
    .main .db-two > .sec { margin-top: 0 !important; }
    .db-chart { position: relative; }
    .db-plot { display: flex; align-items: flex-end; gap: 6px; height: 180px; border-bottom: 1px solid var(--line); }
    .db-col { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 2px; cursor: default; position: relative; }
    .db-col::before { content: ""; position: absolute; inset: 0 -3px; }
    .db-col i { display: block; width: 100%; max-width: 28px; }
    .db-plot.wide .db-col i { max-width: 14px; }
    .db-col i.l { background: ${LEARN}; } .db-col i.o { background: ${OTHER}; }
    .db-col i:first-of-type { border-radius: 4px 4px 0 0; }
    .db-col:hover i { filter: brightness(1.15); }
    .db-col.today::after { content: ""; position: absolute; left: 50%; bottom: -10px; width: 4px; height: 4px; margin-left: -2px; border-radius: 2px; background: var(--text); }
    .db-x { display: flex; gap: 6px; margin-top: 14px; font-size: 12px; color: var(--faint); font-variant-numeric: tabular-nums; }
    .db-x span { flex: 1; text-align: center; min-width: 0; overflow: hidden; }
    .db-leg { display: flex; gap: 20px; font-size: 13px; color: var(--dim); }
    .db-leg span { display: inline-flex; align-items: center; gap: 8px; }
    .db-leg i { width: 10px; height: 10px; border-radius: 3px; }
    .db-tip { position: absolute; z-index: 5; pointer-events: none; min-width: 150px; padding: 12px 14px; border-radius: 14px; background: rgba(22,22,24,.82); border: 1px solid rgba(255,255,255,.14); backdrop-filter: blur(30px) saturate(1.4); -webkit-backdrop-filter: blur(30px) saturate(1.4); box-shadow: 0 18px 40px rgba(0,0,0,.45); font-size: 13px; display: flex; flex-direction: column; gap: 6px; transform: translate(-50%, calc(-100% - 12px)); }
    .db-tip[hidden] { display: none; }
    .db-tip b { font-size: 13px; font-weight: 600; }
    .db-tip div { display: flex; justify-content: space-between; gap: 18px; color: var(--dim); white-space: nowrap; }
    .db-tip div span:first-child { display: inline-flex; align-items: center; gap: 7px; }
    .db-tip i { width: 8px; height: 8px; border-radius: 2px; }
    .db-tip em { font-style: normal; color: var(--text); font-variant-numeric: tabular-nums; }
    .db-hours { display: grid; grid-template-columns: repeat(24, minmax(0, 1fr)); gap: 2px; }
    .db-hours i { height: 34px; border-radius: 4px; background: ${LEARN}; position: relative; }
    .db-hours i.z { background: rgba(255,255,255,.06); }
    .db-hx { display: flex; justify-content: space-between; font-size: 12px; color: var(--faint); margin-top: 8px; }
    .db-facts { display: flex; flex-direction: column; }
    .db-fact { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding: 16px 0; border-bottom: 1px solid var(--line); min-width: 0; }
    .db-fact:first-child { padding-top: 0; }
    .db-fact span { font-size: 14px; color: var(--dim); white-space: nowrap; }
    .db-fact b { font-size: 17px; font-weight: 600; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
    .db-fact b small { font-size: 13px; font-weight: 500; margin-left: 8px; }
    .db-path { display: grid; grid-template-columns: 240px minmax(0, 1fr) auto; gap: 28px; align-items: center; }
    .db-path .thumb { aspect-ratio: 16/9; border-radius: 14px; overflow: hidden; background: rgba(255,255,255,.06); }
    .db-path .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .db-path h3 { font-size: 30px; font-weight: 600; letter-spacing: -.8px; margin: 10px 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .db-path .nx { font-size: 15px; color: var(--dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .db-pbar { height: 4px; border-radius: 2px; background: rgba(255,255,255,.12); margin-top: 18px; overflow: hidden; max-width: 520px; }
    .db-pbar i { display: block; height: 100%; background: var(--green); border-radius: 2px; }
    .db-ptabs { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
    .db-ptabs button { height: 32px; padding: 0 14px; border-radius: 999px; font-size: 13px; color: var(--dim); background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); }
    .db-ptabs button.on { color: var(--text); background: rgba(255,255,255,.18); }
    .db-tbl { width: 100%; border-collapse: collapse; font-size: 14px; table-layout: fixed; }
    .db-tbl th { text-align: left; font-size: 12px; font-weight: 600; letter-spacing: 1.4px; text-transform: uppercase; color: var(--faint); padding: 0 16px 12px 0; }
    .db-tbl td { padding: 14px 16px 14px 0; border-top: 1px solid var(--line); color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
    .db-tbl td:first-child { color: var(--text); font-weight: 600; font-size: 15px; }
    .db-tbl .r { text-align: right; }
    .db-tbar { display: flex; align-items: center; gap: 10px; }
    .db-tbar i { height: 8px; border-radius: 0 4px 4px 0; background: ${LEARN}; flex: none; }
    .db-tbar em { font-style: normal; color: var(--text); }
    .db-tabs { display: flex; flex-direction: column; }
    .db-tab { display: grid; grid-template-columns: 128px minmax(0, 1fr) auto; gap: 18px; align-items: center; padding: 12px 0; border-top: 1px solid var(--line); cursor: pointer; }
    .db-tab:first-child { border-top: 0; padding-top: 0; }
    .db-tab .thumb { aspect-ratio: 16/9; border-radius: 10px; overflow: hidden; background: rgba(255,255,255,.06); position: relative; }
    .db-tab .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .db-tab .thumb .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: rgba(255,255,255,.2); }
    .db-tab .thumb .bar i { display: block; height: 100%; background: var(--red); }
    .db-tab b { display: block; font-size: 15px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .db-tab small { display: block; font-size: 13px; color: var(--dim); margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .db-tab .age { font-size: 13px; color: var(--faint); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .db-chs { display: flex; flex-direction: column; gap: 14px; }
    .db-ch { display: grid; grid-template-columns: minmax(0, 160px) minmax(0, 1fr) 64px; gap: 14px; align-items: center; font-size: 14px; }
    .db-ch span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .db-ch .tr { height: 8px; }
    .db-ch .tr i { display: block; height: 100%; border-radius: 0 4px 4px 0; background: ${OTHER}; }
    .db-ch em { font-style: normal; text-align: right; color: var(--dim); font-variant-numeric: tabular-nums; }
    .db-none { color: var(--faint); font-size: 15px; }
    @media (max-width: 1180px) { .db-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); row-gap: 32px; } .db-kpi:nth-child(4) { padding-left: 0; border-left: 0; } .db-two { grid-template-columns: 1fr; } .db-path { grid-template-columns: 180px minmax(0, 1fr) auto; } }
  `;

  const ago = (t) => {
    if (!t) return "";
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 60) return m + "m";
    const h = Math.round(m / 60);
    return h < 24 ? h + "h" : Math.round(h / 24) + "d";
  };

  let token = 0, state = { r: 7, path: null };
  async function render(main) {
    const my = ++token;
    try {
      const qs = new URLSearchParams(location.search);
      state.r = qs.get("r") === "30" ? 30 : 7;
      if (qs.get("v") === "chats" || qs.get("yw") === "chats") return await renderChats(main, my, qs.get("c") || "");
      await flush();
      const [usage, paths, settings, session, store] = await Promise.all([
        YW.store.get("usage"), YW.store.get("paths"), YW.store.get("settings"), YW.store.get("session"),
        L.get(["watchLog", "commentLog", "dashLikes", "topicCreators"])
      ]);
      const pending = YW.tabTasks && YW.tabTasks.pending ? await YW.tabTasks.pending().catch((e) => { rep(e, "tabTasks"); return null; }) : null;
      if (my !== token || !main.isConnected) return;
      const app = YW.app || {};
      const secH = app.secH || ((t) => `<div class="sec-h"><h2>${esc(t)}</h2></div>`);
      const N = state.r, keys = range(N), prevKeys = range(N * 2).slice(0, N);
      const w = store.watchLog || { items: {}, hours: [] }, items = Object.values(w.items || {});
      const u = sumUsage(usage, keys), up = sumUsage(usage, prevKeys);
      const tot = u.learn + u.other, totP = up.learn + up.other;
      const vids = videosIn(items, keys), vidsP = videosIn(items, prevKeys);
      const cl = store.commentLog || null;
      const cN = cl ? keys.reduce((a, k) => a + (cl.d[k] || 0), 0) : 0, cP = cl ? prevKeys.reduce((a, k) => a + (cl.d[k] || 0), 0) : 0;
      const lk = store.dashLikes;
      const lkStart = lk && lk.hist ? Object.keys(lk.hist).sort().filter((k) => k <= keys[0]).pop() : null;
      const lkGain = lk && lkStart ? lk.n - lk.hist[lkStart] : null;
      const sinceW = w.since ? new Date(w.since).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";

      // KPI row
      const kpi = (lab, num, sub, title = "", off = false) => `<div class="db-kpi ${off ? "off" : ""}" ${title ? `title="${esc(title)}"` : ""}><div class="lab">${lab}</div><div class="num">${num}</div><div class="sub">${sub}</div></div>`;
      const tm = Math.round(tot / 60);
      const timeNum = tm < 60 ? `${tm}<small>m</small>` : `${Math.floor(tm / 60)}<small>h</small> ${tm % 60}<small>m</small>`;
      const kpis = `<div class="db-kpis">
        ${kpi("Videos watched", fmtN(vids.length), delta(vids.length, vidsP.length), sinceW ? "Since " + sinceW : "")}
        ${kpi("Time watched", timeNum, `${delta(tot, totP)}<span>${pct(u.learn, tot)}% Learn</span>`)}
        ${kpi("Liked videos", lk ? fmtN(lk.n) + (lk.exact ? "" : "+") : "–", lkGain ? `<span class="db-d up">+${fmtN(lkGain)}</span>` : "", lk ? "Updated " + ago(lk.at) + " ago" : "", !lk)}
        ${kpi("Comments", cl ? fmtN(cN) : "0", cl ? delta(cN, cP) : "", cl ? "Since " + new Date(cl.since).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "")}
        ${kpi("Pending tabs", pending ? fmtN(pending.length) : "–", pending && pending.length ? `<span>${pending.filter((x) => x.open).length} open</span>` : "", "", !pending)}
      </div>`;

      // Watch time chart
      const dayRows = keys.map((k) => ({ k, l: (usage[k] || {}).learn || 0, o: (usage[k] || {}).other || 0, v: videosIn(items, [k]).length }));
      const max = Math.max(60 * 30, ...dayRows.map((d) => d.l + d.o));
      const H = 180;
      const cols = dayRows.map((d, i) => {
        const hl = Math.round((d.l / max) * H), ho = Math.round((d.o / max) * H);
        const dt = new Date(d.k + "T12:00");
        const label = dt.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
        return `<div class="db-col ${i === keys.length - 1 ? "today" : ""}" data-i="${i}" role="img" aria-label="${esc(label)}: ${hm(d.l)} Learn, ${hm(d.o)} other">${ho ? `<i class="o" style="height:${ho}px"></i>` : ""}${hl ? `<i class="l" style="height:${hl}px"></i>` : ""}</div>`;
      }).join("");
      const xs = dayRows.map((d, i) => {
        const dt = new Date(d.k + "T12:00");
        const show = N === 7 || i % 5 === 0 || i === N - 1;
        return `<span>${show ? (N === 7 ? dt.toLocaleDateString(undefined, { weekday: "short" }) : dt.getDate()) : ""}</span>`;
      }).join("");
      // stacked: Learn sits on the baseline, everything else above it; the top segment carries the rounded cap
      const chart = `<div class="db-chart" id="db-chart"><div class="db-plot ${N > 7 ? "wide" : ""}">${cols}</div><div class="db-x">${xs}</div></div>`;

      // Hours
      const hours = Array.from({ length: 24 }, (_, h) => (w.hours && w.hours[h]) || 0);
      const hmax = Math.max(1, ...hours), peak = hours.indexOf(Math.max(...hours));
      const hourCells = hours.map((s, h) => `<i class="${s ? "" : "z"}" style="${s ? `opacity:${(0.18 + 0.82 * (s / hmax)).toFixed(2)}` : ""}" title="${hourLabel(h)} · ${hm(s)}"></i>`).join("");

      // Insights
      const learnShare = pct(u.learn, tot), learnShareP = pct(up.learn, totP);
      const done = vids.filter((it) => (it.p || 0) >= 90).length;
      const byCh = {};
      vids.forEach((it) => { if (it.c) byCh[it.c] = (byCh[it.c] || 0) + secIn(it, keys); });
      const chans = Object.entries(byCh).sort((a, b) => b[1] - a[1]).slice(0, 6);
      const daysOn = dayRows.filter((d) => d.l + d.o > 0).length;
      const budget = settings.budgetMin || 90;
      const overDays = dayRows.filter((d) => (d.l + d.o) / 60 > budget).length;
      // days in a row with 5+ min of Learn; today still counts as open until it ends
      let streak = 0;
      for (let i = 0; i < 366; i++) { const lm = (usage[day(daysBack(i))] || {}).learn || 0; if (lm >= 300) streak++; else if (i > 0) break; }
      const ptsD = totP ? learnShare - learnShareP : 0;
      const fact = (k, v) => `<div class="db-fact"><span>${k}</span><b>${v}</b></div>`;
      const facts = [
        fact("Learn share", `${learnShare}%${totP ? `<small class="db-d ${ptsD > 0 ? "up" : ptsD < 0 ? "down" : ""}">${ptsD > 0 ? "+" : ""}${ptsD} pts</small>` : ""}`),
        fact("Daily average", hm(tot / N)),
        fact("Over budget", `${overDays} of ${N} days`),
        fact("Finished", vids.length ? `${pct(done, vids.length)}%<small class="db-d">${done} of ${vids.length}</small>` : "–"),
        fact("Learn streak", `${streak} day${streak === 1 ? "" : "s"}`),
        fact("Peak hour", hours.some(Boolean) ? hourLabel(peak) : "–"),
        fact("Top channel", chans[0] ? esc(chans[0][0]) : "–")
      ].join("");

      // Current path: the active session's path if any, else the most recently progressed unfinished one
      const live = (paths || []).filter((p) => p.videos && p.videos.length);
      const lastTouch = (p) => p.videos.reduce((a, v) => Math.max(a, (w.items[v.id] || {}).l || 0), 0);
      const unfinished = live.filter((p) => p.done.length < p.videos.length).sort((a, b) => lastTouch(b) - lastTouch(a));
      const cur = live.find((p) => p.id === state.path) || unfinished[0] || live[0];
      let pathHTML = "";
      if (cur) {
        const next = cur.videos.find((v) => !cur.done.includes(v.id)) || cur.videos[0];
        const p = pct(cur.done.length, cur.videos.length);
        const pathSec = cur.videos.reduce((a, v) => a + ((w.items[v.id] || {}).s || 0), 0);
        pathHTML = `<div class="sec">${secH("Current path", "", "library")}
          ${live.length > 1 ? `<div class="db-ptabs">${live.map((x) => `<button class="${x.id === cur.id ? "on" : ""}" data-db="path" data-pid="${esc(x.id)}">${esc(x.name)}</button>`).join("")}</div>` : ""}
          <div class="db-path">
            <div class="thumb">${next ? `<img src="${YW.thumb(next.id)}" alt="">` : ""}</div>
            <div style="min-width:0"><span class="kicker">${cur.done.length} of ${cur.videos.length} · ${p}%${pathSec ? " · " + hm(pathSec) : ""}</span><h3>${esc(cur.name)}</h3>
              <div class="nx">${next ? esc(next.title) : ""}</div>
              <div class="db-pbar"><i style="width:${p}%"></i></div></div>
            ${next ? `<button class="btn-white" data-act="play" data-id="${esc(next.id)}">${ic("play", 16)} ${p === 100 ? "Rewatch" : p ? "Continue" : "Start"}</button>` : ""}
          </div></div>`;
      }

      // Learning topics
      const topics = settings.topics || [];
      let topicHTML = "";
      if (topics.length) {
        const ts = topicStats(topics, items, keys, settings, store.topicCreators || {}).sort((a, b) => b.sec - a.sec);
        const tmax = Math.max(1, ...ts.map((x) => x.sec));
        topicHTML = `<div class="sec">${secH("Learning topics", "", "discover")}
          <table class="db-tbl"><colgroup><col style="width:22%"><col style="width:30%"><col style="width:11%"><col style="width:11%"><col style="width:16%"><col style="width:10%"></colgroup>
          <thead><tr><th>Topic</th><th>Time</th><th class="r">Videos</th><th class="r">Finished</th><th>Top channel</th><th class="r">Last</th></tr></thead>
          <tbody>${ts.map((x) => `<tr data-db="topic" data-k="${esc(x.t.key)}" style="cursor:pointer">
            <td>${esc(x.t.label)}</td>
            <td><div class="db-tbar">${x.sec ? `<i style="width:${Math.max(4, Math.round((x.sec / tmax) * 140))}px"></i>` : ""}<em>${x.sec ? hm(x.sec) : "–"}</em></div></td>
            <td class="r">${x.n || "–"}</td><td class="r">${x.n ? pct(x.done, x.n) + "%" : "–"}</td>
            <td>${esc(x.top) || "–"}</td><td class="r">${x.last ? ago(x.last) : "–"}</td></tr>`).join("")}</tbody></table></div>`;
      }

      // Pending tabs
      let tabsHTML = "";
      if (pending && pending.length) {
        tabsHTML = `<div class="sec">${secH("Pending tabs", "", "tabs")}<div class="db-tabs">${pending.slice(0, 5).map((t) => `
          <div class="db-tab" data-act="play" data-id="${esc(t.id)}">
            <div class="thumb"><img loading="lazy" src="${YW.thumb(t.id)}" alt="">${t.pct ? `<div class="bar"><i style="width:${Math.min(100, t.pct)}%"></i></div>` : ""}</div>
            <div style="min-width:0"><b>${esc(t.title)}</b><small>${esc(t.channel || "")}</small></div>
            <span class="age">${t.open ? "Open" : ago(t.addedAt)}</span></div>`).join("")}</div></div>`;
      }

      // Top channels
      const cmax = Math.max(1, ...chans.map((c) => c[1]));
      const chHTML = chans.length ? `<div class="db-chs">${chans.map(([n, s]) => `<div class="db-ch"><span>${esc(n)}</span><div class="tr"><i style="width:${Math.max(2, Math.round((s / cmax) * 100))}%"></i></div><em>${hm(s)}</em></div>`).join("")}</div>` : `<div class="db-none">–</div>`;

      main.innerHTML = `<style>${STYLE}</style>
        ${headHTML("overview", `<div class="db-seg" role="tablist">${[7, 30].map((n) => `<button role="tab" class="${N === n ? "on" : ""}" data-db="range" data-r="${n}">${n} days</button>`).join("")}</div>`)}
        ${kpis}
        <div class="db-two">
          <div class="sec"><div class="sec-h"><h2>Watch time</h2><div class="db-leg"><span><i style="background:${LEARN}"></i>Learn</span><span><i style="background:${OTHER}"></i>Everything else</span></div></div>${chart}</div>
          <div class="sec"><div class="sec-h"><h2>Insights</h2></div><div class="db-facts">${facts}</div></div>
        </div>
        ${pathHTML}
        ${topicHTML}
        <div class="db-two">
          <div class="sec"><div class="sec-h"><h2>Top channels</h2></div>${chHTML}</div>
          <div class="sec"><div class="sec-h"><h2>By hour</h2></div><div><div class="db-hours">${hourCells}</div><div class="db-hx"><span>12am</span><span>6am</span><span>12pm</span><span>6pm</span><span>11pm</span></div></div></div>
        </div>
        ${tabsHTML}
        <div class="sec" id="db-likes"></div>`;

      wire(main, dayRows);
      fillLikes(main, my);
    } catch (e) {
      rep(e, "render");
      if (main.isConnected) main.innerHTML = `<div class="page-h"><div><h1>Dashboard</h1></div></div><div class="empty"><div><b>Dashboard failed to load.</b></div></div>`;
    }
  }

  async function fillLikes(main, my) {
    const lk = await likes(false);
    if (my !== token || !main.isConnected) return;
    const el = main.querySelector("#db-likes");
    if (!el || !lk || !lk.list || !lk.list.length) return;
    const app = YW.app || {};
    const k = main.querySelector(".db-kpi:nth-child(3)");
    if (k) {
      k.classList.remove("off");
      k.querySelector(".num").textContent = fmtN(lk.n) + (lk.exact ? "" : "+");
      k.title = "Updated " + (ago(lk.at) || "0m") + " ago";
    }
    if (!app.row) return;
    const saved = app.savedSet ? await app.savedSet() : new Set();
    if (app.remember) app.remember(lk.list);
    el.innerHTML = app.secH("Recently liked") + app.row(lk.list.slice(0, 6), saved);
  }

  // ---------------- chats (YouTube Ask) ----------------
  // askHistory { [videoId]: { title, channel?, chHref?, updated?, items: [{ q, a, at, src? }] } }, written by the
  // transcript drawer's Ask tab and by askchats.js when YouTube's own Ask panel is used.
  function headHTML(view, right = "") {
    return `<div class="page-h db-root"><div><h1>${view === "chats" ? "Chats" : "Dashboard"}</h1></div>${right}</div>`;
  }
  const CHAT_STYLE = `
    .db-hl { display: flex; align-items: center; gap: 28px; }
    .ch-wrap { display: grid; grid-template-columns: 360px minmax(0, 1fr); gap: 56px; align-items: start; }
    .ch-side { position: sticky; top: 0; display: flex; flex-direction: column; gap: 16px; max-height: calc(100vh - 160px); min-height: 0; }
    .ch-find { height: 40px; padding: 0 16px 0 40px; border-radius: 999px; font: inherit; font-size: 14px; color: var(--text); outline: none; width: 100%; box-sizing: border-box;
      background: rgba(255,255,255,.10) no-repeat 14px 50%; border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.14); backdrop-filter: blur(30px); -webkit-backdrop-filter: blur(30px); }
    .ch-find:focus { border-color: rgba(255,255,255,.32); }
    .ch-fw { position: relative; } .ch-fw svg { position: absolute; left: 14px; top: 12px; color: var(--faint); pointer-events: none; }
    .ch-list { overflow-y: auto; scrollbar-width: none; display: flex; flex-direction: column; margin: 0 -10px; }
    .ch-it { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 14px; align-items: center; padding: 10px; border-radius: 16px; cursor: pointer; text-align: left; color: inherit; }
    .ch-it:hover { background: rgba(255,255,255,.05); }
    .ch-it.on { background: rgba(255,255,255,.10); }
    .ch-it[hidden] { display: none; }
    .ch-it .thumb { aspect-ratio: 16/9; border-radius: 10px; overflow: hidden; background: rgba(255,255,255,.06); }
    .ch-it .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ch-it b { font-size: 14px; font-weight: 600; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .ch-it small { display: flex; justify-content: space-between; gap: 10px; font-size: 12px; color: var(--faint); margin-top: 6px; white-space: nowrap; }
    .ch-it small span:first-child { overflow: hidden; text-overflow: ellipsis; color: var(--dim); }
    .ch-head { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 28px; align-items: center; padding-bottom: 32px; border-bottom: 1px solid var(--line); }
    .ch-head .thumb { display: block; aspect-ratio: 16/9; border-radius: 14px; overflow: hidden; background: rgba(255,255,255,.06); }
    .ch-head .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ch-head h3 { font-size: 30px; font-weight: 600; letter-spacing: -.8px; line-height: 1.15; margin: 10px 0 18px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .ch-head a.kicker { color: inherit; text-decoration: none; } .ch-head a.kicker:hover { opacity: .75; }
    .ch-acts { display: flex; gap: 12px; align-items: center; }
    .ch-acts a.btn-white { text-decoration: none; }
    .ch-watch { height: 44px; padding: 0 18px; border-radius: 999px; display: inline-flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 500; color: var(--text); text-decoration: none;
      background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.14); backdrop-filter: blur(30px); -webkit-backdrop-filter: blur(30px); }
    .ch-watch:hover { background: rgba(255,255,255,.16); }
    .ch-del { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; color: var(--dim); background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.14); backdrop-filter: blur(30px); -webkit-backdrop-filter: blur(30px); }
    .ch-del:hover { color: var(--text); background: rgba(255,255,255,.16); }
    .ch-del.arm { color: #fff; background: rgba(229,72,59,.85); border-color: transparent; }
    .ch-thread { display: flex; flex-direction: column; gap: 28px; padding-top: 32px; max-width: 760px; }
    .ch-day { font-size: 12px; font-weight: 600; letter-spacing: 1.4px; text-transform: uppercase; color: var(--faint); text-align: center; }
    .ch-q { align-self: flex-end; max-width: 78%; padding: 12px 18px; border-radius: 22px 22px 6px 22px; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.10);
      font-size: 15px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
    .ch-a { font-size: 15px; line-height: 1.65; color: rgba(245,245,247,.88); overflow-wrap: anywhere; }
    .ch-a p { margin: 0 0 10px; } .ch-a p:last-child { margin-bottom: 0; }
    .ch-a h4 { font-size: 15px; font-weight: 600; color: var(--text); margin: 16px 0 6px; }
    .ch-a ul { margin: 0 0 10px; padding-left: 20px; } .ch-a li { margin: 4px 0; }
    .ch-a b { color: var(--text); font-weight: 600; }
    .ch-a a.ch-t { color: var(--text); text-decoration: none; font-variant-numeric: tabular-nums; padding: 1px 7px; border-radius: 999px; background: rgba(255,255,255,.10); font-size: 13px; }
    .ch-a a.ch-t:hover { background: rgba(255,255,255,.20); }
    @media (max-width: 1180px) { .ch-wrap { grid-template-columns: 300px minmax(0, 1fr); gap: 36px; } .ch-head { grid-template-columns: 180px minmax(0, 1fr); } }
  `;
  const toSec = (t) => t.split(":").reduce((a, n) => a * 60 + Number(n), 0);
  // Ask answers are light markdown with times like "(0:42 - 1:10)". Every time links into the video.
  function answerHTML(text, vid) {
    const inl = (s) => esc(s)
      .replace(/(^|[^\d:])(\d{1,2}:\d{2}(?::\d{2})?)(?![\d:])/g, (m, pre, t) => `${pre}<a class="ch-t" href="/watch?v=${encodeURIComponent(vid)}&amp;t=${toSec(t)}s">${t}</a>`)
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    let out = "", list = false;
    const end = () => { if (list) { out += "</ul>"; list = false; } };
    for (const raw of String(text || "").split("\n")) {
      const l = raw.trim();
      if (!l) { end(); continue; }
      const h = /^#{1,6}\s+(.*)$/.exec(l), li = /^(?:[*\-•]|\d+\.)\s+(.*)$/.exec(l);
      if (h) { end(); out += `<h4>${inl(h[1])}</h4>`; }
      else if (li) { if (!list) { out += "<ul>"; list = true; } out += `<li>${inl(li[1])}</li>`; }
      else { end(); out += `<p>${inl(l)}</p>`; }
    }
    end();
    return out;
  }
  const dayLabel = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });

  async function chatList() {
    const [{ askHistory: ah, watchLog: wl }, notes] = await Promise.all([L.get(["askHistory", "watchLog"]), YW.store.get("notes").catch(() => ({}))]);
    const wi = (wl && wl.items) || {};
    return Object.entries(ah || {}).filter(([, c]) => c && c.items && c.items.length).map(([id, c]) => {
      const w = wi[id] || {}, n = (notes || {})[id] || {};
      const href = c.chHref || w.ci || "";
      const channel = c.channel || n.channel || w.c || (href.startsWith("/@") ? href.slice(2) : "");
      const last = c.updated || c.items.reduce((a, x) => Math.max(a, x.at || 0), 0);
      return { id, title: c.title || w.t || n.title || id, channel, href, items: c.items.slice().sort((a, b) => (a.at || 0) - (b.at || 0)), last };
    }).sort((a, b) => b.last - a.last);
  }

  async function renderChats(main, my, sel) {
    const chats = await chatList();
    if (my !== token || !main.isConnected) return;
    const cur = chats.find((c) => c.id === sel) || chats[0];
    const q = state.chatQ || "";
    const hay = (c) => [c.title, c.channel, ...c.items.map((x) => x.q + " " + x.a)].join(" ").toLowerCase();
    const listHTML = chats.map((c) => `<button class="ch-it ${cur && c.id === cur.id ? "on" : ""}" data-db="chat" data-c="${esc(c.id)}" data-s="${esc(hay(c))}" title="${c.items.length} question${c.items.length === 1 ? "" : "s"}">
        <div class="thumb"><img loading="lazy" src="${YW.thumb(c.id)}" alt=""></div>
        <div style="min-width:0"><b>${esc(c.title)}</b><small><span>${esc(c.channel)}</span><span>${ago(c.last)}</span></small></div></button>`).join("");
    let thread = "";
    if (cur) {
      let prevDay = "";
      const msgs = cur.items.map((x) => {
        const d = x.at ? dayLabel(x.at) : "";
        const div = d && d !== prevDay ? `<div class="ch-day">${esc(d)}</div>` : "";
        prevDay = d || prevDay;
        const tm = x.at ? new Date(x.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
        return `${div}<div class="ch-q" title="${esc(tm)}">${esc(x.q)}</div><div class="ch-a">${answerHTML(x.a, cur.id)}</div>`;
      }).join("");
      const watch = "/watch?v=" + encodeURIComponent(cur.id);
      thread = `<div style="min-width:0">
        <div class="ch-head">
          <a class="thumb" href="${watch}"><img src="${YW.thumb(cur.id)}" alt=""></a>
          <div style="min-width:0">${cur.channel ? (cur.href ? `<a class="kicker" href="${esc(cur.href)}">${esc(cur.channel)}</a>` : `<span class="kicker">${esc(cur.channel)}</span>`) : ""}
            <h3 title="${esc(cur.title)}">${esc(cur.title)}</h3>
            <div class="ch-acts"><a class="btn-white" href="${watch}&amp;ywask=1">${ic("chat", 16)} Continue</a>
              <a class="ch-watch" href="${watch}">${ic("play", 16)} Watch</a>
              <button class="ch-del" data-db="chat-del" data-c="${esc(cur.id)}" aria-label="Delete chat" title="Delete chat">${ic("trash", 18)}</button></div></div>
        </div>
        <div class="ch-thread">${msgs}</div></div>`;
    }
    main.innerHTML = `<style>${STYLE}${CHAT_STYLE}</style>${headHTML("chats")}
      ${chats.length ? `<div class="ch-wrap">
        <div class="ch-side"><div class="ch-fw">${ic("search", 16)}<input class="ch-find" type="search" placeholder="Search chats" value="${esc(q)}" aria-label="Search chats"></div>
          <div class="ch-list">${listHTML}</div></div>
        ${thread}</div>` : `<div class="ch-wrap" style="display:block"><div class="db-none">No chats yet</div></div>`}`;
    wire(main, []);
    const find = main.querySelector(".ch-find");
    if (find) {
      const apply = () => {
        const v = find.value.trim().toLowerCase(); state.chatQ = find.value;
        main.querySelectorAll(".ch-it").forEach((el) => { el.hidden = !!v && !el.dataset.s.includes(v); });
      };
      find.addEventListener("input", apply);
      ["keydown", "keypress", "keyup"].forEach((t) => find.addEventListener(t, (e) => e.stopPropagation()));
      if (q) apply();
    }
    main.querySelector(".ch-it.on")?.scrollIntoView({ block: "nearest" });
  }

  // First press arms the button, a second press within 3 s deletes the chat.
  async function delChat(main, b) {
    try {
      if (!b.classList.contains("arm")) {
        b.classList.add("arm"); b.setAttribute("aria-label", "Confirm delete"); b.title = "Confirm delete";
        setTimeout(() => { if (b.isConnected) { b.classList.remove("arm"); b.setAttribute("aria-label", "Delete chat"); b.title = "Delete chat"; } }, 3000);
        return;
      }
      const id = b.dataset.c;
      await YW.store.update("askHistory", (all) => { all = all || {}; delete all[id]; return all; });
      const p = new URLSearchParams(location.search); p.delete("c");
      history.replaceState({}, "", "/?" + p.toString());
      render(main);
    } catch (e) { rep(e, "chat delete"); }
  }

  function wire(main, dayRows) {
    const chart = main.querySelector("#db-chart");
    if (chart) {
      const tip = document.createElement("div"); tip.className = "db-tip"; tip.hidden = true; chart.appendChild(tip);
      chart.addEventListener("pointermove", (e) => {
        const col = e.target.closest(".db-col"); if (!col) { tip.hidden = true; return; }
        const d = dayRows[+col.dataset.i]; if (!d) return;
        const dt = new Date(d.k + "T12:00");
        tip.innerHTML = `<b>${dt.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</b>
          <div><span><i style="background:${LEARN}"></i>Learn</span><em>${hm(d.l)}</em></div>
          <div><span><i style="background:${OTHER}"></i>Everything else</span><em>${hm(d.o)}</em></div>
          <div><span>Videos</span><em>${d.v}</em></div>`;
        const r = chart.getBoundingClientRect(), cr = col.getBoundingClientRect();
        const x = Math.max(80, Math.min(r.width - 80, cr.left - r.left + cr.width / 2));
        const top = Math.min(cr.bottom - r.top - 8, Math.max(...[...col.children].map((c) => c.getBoundingClientRect().top - r.top), 60));
        tip.style.left = x + "px"; tip.style.top = Math.max(60, top) + "px"; tip.hidden = false;
      });
      chart.addEventListener("pointerleave", () => { tip.hidden = true; });
    }
    if (main.dataset.dbWired) return;
    main.dataset.dbWired = "1";
    main.addEventListener("click", (e) => {
      const b = e.target.closest("[data-db]"); if (!b || !main.querySelector(".db-root")) return;
      e.stopPropagation();
      const kind = b.dataset.db;
      if (kind === "view") {
        const p = new URLSearchParams(location.search);
        if (b.dataset.v === "chats") p.set("v", "chats"); else { p.delete("v"); p.delete("c"); }
        history.replaceState({}, "", "/?" + p.toString()); main.scrollTop = 0; render(main);
      } else if (kind === "chat") {
        const p = new URLSearchParams(location.search); p.set("c", b.dataset.c);
        history.replaceState({}, "", "/?" + p.toString()); render(main);
      } else if (kind === "chat-del") delChat(main, b);
      else if (kind === "range") {
        const p = new URLSearchParams(location.search); p.set("r", b.dataset.r);
        history.replaceState({}, "", "/?" + p.toString()); render(main);
      } else if (kind === "path") { state.path = b.dataset.pid; render(main); }
      else if (kind === "topic" && YW.app && YW.app.go) YW.app.go("discover", { t: b.dataset.k });
    });
  }

  return { render, chats: render, likes, flush };
})();
