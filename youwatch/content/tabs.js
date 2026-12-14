// Open tabs: every open YouTube video tab, a record of each video (pending task until finished),
// a local on-topic check against the person's moods, topics and session goal, and one calm nudge when a
// playing video is off topic. Background side: tabs-bg.js. Storage: chrome.storage.local "tabLog".
// Other files: YW.tabs.judge(v, ctx), YW.tabs.setProvider(fn), YW.tabTasks.pending(), YW.tabTasks.all(), YW.tabsPage.render(main).
window.YW = window.YW || {};
(() => {
  if (YW.tabs) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 16) => (YW.icon ? YW.icon(n, s) : "");
  const report = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "tabs", ctx }); } catch (x) {} };
  const alive = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };
  const send = (msg) => new Promise((res) => {
    if (!alive()) return res(null);
    try { chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; res(r || null); }); } catch (e) { res(null); }
  });
  const fmt = (s) => (YW.ui && YW.ui.fmtTime ? YW.ui.fmtTime(s) : String(Math.round(s)));

  // ---------- relevance (local) ----------
  const STOP = new Set("the and for with from this that what how why you your are was were has have had not but all any can will just into out over about after before more most new best top full live video videos official episode part vs his her they them our its who when where which explained simply scratch basics tutorial review reviews essay step steps minute minutes hour hours day days week".split(" "));
  const SHORT = new Set(["ai", "ml", "ui", "ux", "js", "go", "f1", "3d", "vr", "ar"]);
  const LIGHT = new Set(["entertainment", "timepass", "gaming", "comedy"]);
  const toks = (s) => (String(s || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  const terms = (s) => [...new Set(toks(s).filter((w) => !STOP.has(w) && (w.length >= 3 || SHORT.has(w))))];
  // Related words, so "AI" also covers "Claude", "ChatGPT", "agents"... A goal or topic word that belongs to a
  // group pulls in the whole group. Kept small and local; the "On topic" button teaches the rest.
  const GROUPS = [
    "ai artificial intelligence llm llms gpt chatgpt openai claude anthropic gemini copilot cursor agent agents agentic prompt prompting midjourney neural transformer transformers rag mcp perplexity grok deepseek llama mistral automation automate vibe genai diffusion sora".split(" "),
    "tech technology gadget gadgets software hardware apple iphone ipad android samsung pixel google microsoft laptop macbook computer chip chips nvidia app apps smartphone tesla startup ai".split(" "),
    "code coding programming programmer developer developers javascript typescript python react nextjs node rust golang java api backend frontend github git leetcode dsa algorithm algorithms database sql devops docker kubernetes linux vscode cursor software engineer engineering webdev".split(" "),
    "design designer designers ux figma typography branding logo framer interface".split(" "),
    "finance money invest investing investment investor stock stocks market mutual fund funds sip crore lakh tax taxes wealth salary trading nifty sensex portfolio retire retirement budget".split(" "),
    "startup startups founder founders funding saas business entrepreneur entrepreneurship product yc venture".split(" "),
    "science physics chemistry biology quantum experiment research scientist".split(" "),
    "space astronomy nasa isro spacex rocket planet planets galaxy universe telescope".split(" "),
    "math mathematics maths calculus algebra geometry statistics probability".split(" "),
    "productivity habits habit focus notion obsidian routine discipline deep work".split(" "),
    "health fitness workout gym nutrition diet sleep exercise muscle".split(" "),
    "psychology psych brain mind behavior behaviour cognitive".split(" "),
    "history historical empire war ancient medieval civilization".split(" "),
    "geopolitics politics foreign policy china russia war diplomacy".split(" "),
    "chess magnus carlsen gotham opening openings gambit".split(" ")
  ];
  const expand = (ts) => { const out = new Set(ts); for (const g of GROUPS) if (ts.some((t) => g.includes(t))) g.forEach((w) => (w.length >= 3 || SHORT.has(w)) && out.add(w)); return [...out]; };
  // Topic words that make YouTube's own category count as on topic.
  const CAT_OF = [["Science & Technology", "ai tech code science space math".split(" ")], ["Education", "math science history"], ["Howto & Style", "design productivity"]];
  const hit = (titleToks, ts) => ts.some((t) => titleToks.some((w) => w === t || (t.length >= 5 && w.length >= 5 && w.startsWith(t.slice(0, Math.max(5, t.length - 3))))));

  async function context() {
    const [st, session, saves, paths] = await Promise.all(["settings", "session", "saves", "paths"].map((k) => YW.store.get(k)));
    const chans = new Map(), names = new Map();
    for (const m of YW.MOODS) {
      for (const c of ((st.moods || {})[m.key] || {}).channels || []) {
        if (c && c.id) chans.set(c.id, m.label);
        if (c && c.name) names.set(String(c.name).toLowerCase(), m.label);
      }
    }
    const topics = (st.topics || []).map((t) => {
      const meta = (YW.TOPICS || []).find((x) => x.key === t.key) || t;
      const pins = ((st.topicPins || {})[t.key] || {}).pin || [];
      pins.forEach((p) => { const id = typeof p === "string" ? p : p && (p.id || p.channelId); if (id && !chans.has(id)) chans.set(id, meta.label || t.label); if (p && p.name && !names.has(p.name.toLowerCase())) names.set(p.name.toLowerCase(), meta.label || t.label); });
      return { label: meta.label || t.label || t.key, terms: expand(terms([meta.label, t.label, meta.q, t.q].filter(Boolean).join(" "))) };
    }).filter((t) => t.terms.length);
    const on = YW.sessionActive && YW.sessionActive(session);
    const smood = on && session.mood ? YW.MOOD_LIBRARY.find((m) => m.key === session.mood) : null;
    const moodTerms = smood && !smood.light && !LIGHT.has(smood.key) ? terms([smood.label, ...(((st.moods || {})[smood.key] || {}).seeds || smood.seeds || [])].join(" ")) : [];
    const rules = st.rules || { words: [], channels: [] };
    const goal = on && session.goal ? expand(terms(session.goal)) : [];
    const allow = (st.tabAllow && st.tabAllow.channels) || {}; // { channelId or lowercased name: label }
    const kept = new Set();
    (saves || []).forEach((s) => s && s.v && kept.add(s.v.id));
    (paths || []).forEach((p) => (p.videos || []).forEach((v) => kept.add(v.id)));
    return {
      chans, names, topics, kept, rules, moodTerms, allow,
      cats: new Set(CAT_OF.filter(([, ks]) => [...topics.flatMap((t) => t.terms), ...goal].some((w) => (Array.isArray(ks) ? ks : ks.split(" ")).includes(w))).map(([c]) => c)),
      goal,
      light: !!(smood && (smood.light || LIGHT.has(smood.key))),
      mood: smood ? smood.label : "",
      brainrot: !!st.brainrot, nudge: st.tabNudge !== false
    };
  }

  // { state: "on" | "off" | "free" | "unknown", tag }
  function judge(v, ctx) {
    const tt = toks([v.title, v.channel, String(v.desc || "").slice(0, 800)].join(" "));
    const ch = String(v.channel || "").toLowerCase();
    const rw = (ctx.rules.words || []).map((w) => String(w).toLowerCase()).filter(Boolean);
    const rc = (ctx.rules.channels || []).map((c) => String((c && (c.id || c.name)) || c).toLowerCase());
    if (rw.some((w) => String(v.title || "").toLowerCase().includes(w)) || (v.channelId && rc.includes(v.channelId.toLowerCase())) || (ch && rc.includes(ch))) return { state: "off", tag: "Hidden" };
    if (ctx.kept.has(v.id)) return { state: "on", tag: "Saved" };
    const al = (v.channelId && ctx.allow[v.channelId]) || (ch && ctx.allow[ch]);
    if (al) return { state: "on", tag: al };
    if (v.channelId && ctx.chans.has(v.channelId)) return { state: "on", tag: ctx.chans.get(v.channelId) };
    if (ch && ctx.names.has(ch)) return { state: "on", tag: ctx.names.get(ch) };
    if (ctx.goal.length && hit(tt, ctx.goal)) return { state: "on", tag: "Goal" };
    for (const t of ctx.topics) if (hit(tt, t.terms)) return { state: "on", tag: t.label };
    if (ctx.moodTerms.length && hit(tt, ctx.moodTerms)) return { state: "on", tag: ctx.mood };
    if (v.kind === "shorts") return { state: "off", tag: "Shorts" };
    if (ctx.light || ctx.brainrot) return { state: "free", tag: ctx.mood };
    if (!ctx.chans.size && !ctx.topics.length && !ctx.goal.length) return { state: "unknown", tag: "" };
    if (!v.title) return { state: "unknown", tag: "" };
    return { state: "off", tag: "" };
  }

  // Optional second opinion for videos the local check calls off topic. fn(video, { topics, moods, goal }) ->
  // Promise<{ on: boolean, tag? } | null>. Swappable so a cloud model can sit here later; nothing is set by default.
  let provider = null;
  const verdicts = new Map();
  async function judgeFull(v, ctx) {
    const local = judge(v, ctx);
    if (local.state !== "off" || local.tag === "Hidden") return local;
    if (ctx.cats.size && YW.cats && v.kind !== "shorts") {
      try { const [x] = await YW.cats.of([{ id: v.id, title: v.title, channelId: v.channelId }], 1); if (x && ctx.cats.has(x.cat)) return { state: "on", tag: x.cat === "Science & Technology" ? "Tech" : x.cat }; }
      catch (e) { report(e, "category"); }
    }
    if (!provider) return local;
    const key = v.id + "|" + (v.channelId || v.channel || "");
    if (verdicts.has(key)) return verdicts.get(key);
    let out = local;
    try {
      const r = await provider({ id: v.id, title: v.title, channel: v.channel }, { topics: ctx.topics.map((t) => t.label), moods: [...new Set(ctx.chans.values())], goal: ctx.goal.join(" ") });
      if (r && r.on === true) out = { state: "on", tag: r.tag || "" };
    } catch (e) { report(e, "provider"); }
    verdicts.set(key, out);
    return out;
  }

  // ---------- actions ----------
  async function addWatchLater(v) {
    try {
      await YW.yt.call("browse/edit_playlist", { playlistId: "WL", actions: [{ addedVideoId: v.id, action: "ACTION_ADD_VIDEO" }] });
      return true;
    } catch (e) {
      report(e, "watch later");
      await YW.store.update("saves", (s) => { if (!s.some((x) => x.v && x.v.id === v.id)) s.unshift({ v: { id: v.id, title: v.title || "", channel: v.channel || "", channelId: v.channelId || "" }, savedAt: Date.now() }); });
      return false;
    }
  }
  async function allowChannel(v, label) {
    const k = v.channelId || String(v.channel || "").toLowerCase();
    if (!k) return;
    const st = await YW.store.get("session");
    const tag = label || (st && st.goal) || "Yours";
    await YW.store.update("settings", (x) => { x.tabAllow = x.tabAllow || { channels: {} }; x.tabAllow.channels[k] = String(tag).slice(0, 40); });
    verdicts.clear();
  }
  const go = (tabId) => send({ type: "tabs-go", tabId });
  const close = (tabIds) => send({ type: "tabs-close", tabIds });
  const mark = (id, o) => send({ type: "tabs-mark", id, ...o });
  async function list() { const r = await send({ type: "tabs-list" }); return r && r.ok ? r : { open: [], closed: [] }; }

  // ---------- tasks (read API for the dashboard) ----------
  const row = (e, open) => ({
    id: e.id, title: e.title || "", channel: e.channel || "", channelId: e.channelId || "",
    url: "https://www.youtube.com/watch?v=" + e.id + (e.t && !e.done ? "&t=" + e.t + "s" : ""),
    addedAt: e.first || e.last || 0, open, pct: e.pct || 0, done: !!e.done, doneAt: e.doneAt || 0,
    tabId: open ? e.tabId : undefined, off: !!e.off, tag: e.tag || ""
  });
  async function all() {
    const { open, closed } = await list();
    const o = open.map((e) => row(e, true));
    const c = closed.filter((e) => e.task !== false).map((e) => row(e, false));
    return { open: o, pending: [...o, ...c].filter((x) => !x.done).sort((a, b) => b.addedAt - a.addedAt), done: [...o, ...c].filter((x) => x.done).sort((a, b) => b.doneAt - a.doneAt) };
  }
  YW.tabTasks = { pending: async () => (await all()).pending, all };
  YW.tabs = { judge, context, setProvider: (fn) => { provider = typeof fn === "function" ? fn : null; verdicts.clear(); }, list, go, close, mark, addWatchLater, allowChannel };

  // ---------- watch page: progress beat + nudge ----------
  if (window.top !== window) return;
  const vidNow = () => {
    if (location.pathname === "/watch") return { id: new URLSearchParams(location.search).get("v"), kind: "watch" };
    const m = /^\/(shorts|live)\/([\w-]{6,20})/.exec(location.pathname);
    return m ? { id: m[2], kind: m[1] } : null;
  };
  const player = () => document.querySelector("#movie_player video.html5-main-video") || document.querySelector("video.html5-main-video") || document.querySelector("ytd-player video, #shorts-player video");
  const meta = () => {
    const title = document.querySelector("ytd-watch-metadata #title h1")?.textContent?.trim() || document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, "");
    const chEl = document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a");
    const href = chEl?.getAttribute("href") || "";
    const desc = (document.querySelector("ytd-watch-metadata #description-inline-expander, ytd-watch-metadata #description, #description-inline-expander")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 800);
    return { desc, title: title === "YouTube" ? "" : title, channel: chEl?.textContent?.trim() || "", channelId: href.startsWith("/channel/") ? href.split("/")[2] : "" };
  };

  const S = { id: null, lastT: -1, lastSent: 0, played: 0, judged: "", verdict: null, nudged: false, ended: false, timer: 0 };
  async function beat(force) {
    if (!alive()) { clearInterval(S.timer); return; }
    const w = vidNow();
    if (!w || !w.id) return;
    if (w.id !== S.id) Object.assign(S, { id: w.id, lastT: -1, lastSent: 0, played: 0, judged: "", verdict: null, nudged: false, ended: false });
    const v = player(), m = meta();
    const t = v && isFinite(v.currentTime) ? v.currentTime : 0, d = v && isFinite(v.duration) ? v.duration : 0;
    if (v && !v.paused && document.visibilityState === "visible") S.played += 5;
    const sig = w.id + "|" + m.title + "|" + (m.channelId || m.channel) + "|" + (m.desc ? 1 : 0);
    try {
      if (m.title && sig !== S.judged) { S.judged = sig; const ctx = await context(); S.ctx = ctx; S.verdict = await judgeFull({ id: w.id, kind: w.kind, ...m }, ctx); }
    } catch (e) { report(e, "judge"); }
    const ended = !!(v && v.ended) || S.ended;
    const now = Date.now();
    if (!force && Math.abs(t - S.lastT) < 4 && now - S.lastSent < 60000 && !ended) return maybeNudge(m);
    S.lastT = t; S.lastSent = now;
    const r = await send({ type: "tabs-beat", v: { id: w.id, kind: w.kind, title: m.title, channel: m.channel, channelId: m.channelId, t, d, ended, off: S.verdict ? S.verdict.state === "off" : undefined, tag: S.verdict ? S.verdict.tag : undefined } });
    if (r && r.e && r.e.nudged) S.nudged = true;
    maybeNudge(m);
  }
  function start() {
    if (S.timer) return;
    S.timer = setInterval(() => beat(false), 5000);
    document.addEventListener("ended", (e) => { if (e.target && e.target.tagName === "VIDEO" && vidNow()) { S.ended = true; beat(true); } }, true);
    window.addEventListener("yt-navigate-finish", () => { S.ended = false; setTimeout(() => beat(true), 1500); });
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) setTimeout(() => maybeNudge(meta()), 1200); });
    setTimeout(() => beat(true), 3000);
  }

  let card = null;
  function maybeNudge(m) {
    if (S.nudged || !S.verdict || S.verdict.state !== "off" || !S.ctx || !S.ctx.nudge || S.ctx.brainrot) return;
    if (S.played < 15 || document.visibilityState !== "visible" || document.fullscreenElement || card) return;
    S.nudged = true;
    send({ type: "tabs-beat", v: { id: S.id, title: m.title, channel: m.channel, channelId: m.channelId, t: S.lastT, d: 0, nudged: true } });
    showNudge({ id: S.id, ...m });
  }

  const CSS = `
    :host { all: initial; }
    .nd { position: fixed; right: 24px; bottom: 24px; z-index: 2147483646; width: min(380px, calc(100vw - 32px)); box-sizing: border-box;
      display: grid; grid-template-columns: 96px minmax(0,1fr) auto; gap: 14px; align-items: center; padding: 12px; border-radius: 22px;
      background: rgba(22,21,20,.72); border: 1px solid rgba(255,255,255,.18); box-shadow: inset 0 1px 0 rgba(255,255,255,.18), 0 24px 70px rgba(0,0,0,.45);
      backdrop-filter: blur(44px) saturate(170%); -webkit-backdrop-filter: blur(44px) saturate(170%);
      font: 500 14px/1.3 var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: #F5F5F7;
      animation: ndIn .35s cubic-bezier(.2,.8,.2,1); transition: opacity .3s, transform .3s; }
    .nd.out { opacity: 0; transform: translateY(12px); }
    @keyframes ndIn { from { opacity: 0; transform: translateY(14px); } }
    .nd img { width: 96px; aspect-ratio: 16/9; object-fit: cover; border-radius: 12px; background: rgba(255,255,255,.06); }
    .t { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
    .k { font-size: 11.5px; font-weight: 600; letter-spacing: .6px; text-transform: uppercase; color: #E8A87C; }
    .h { font-weight: 600; font-size: 14px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .x { align-self: start; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; border: 0; cursor: pointer; background: rgba(255,255,255,.10); color: rgba(245,245,247,.7); }
    .x:hover { background: rgba(255,255,255,.2); color: #fff; }
    .a { grid-column: 1 / -1; display: flex; gap: 8px; }
    .a button { flex: 1; height: 38px; border-radius: 999px; border: 1px solid rgba(255,255,255,.18); background: rgba(255,255,255,.12); color: #F5F5F7; font: inherit; font-weight: 600; font-size: 13.5px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 7px; }
    .a button:hover { background: rgba(255,255,255,.2); }
    .a button.w { background: #fff; color: #0A0A0B; border-color: #fff; }
    .a button.w:hover { background: #e9e9ec; }
    .a button:disabled { opacity: .5; cursor: default; }
  `;
  function showNudge(v) {
    const host = document.createElement("div");
    host.id = "youwatch-nudge";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style><div class="nd" role="status">
      <img src="${esc(YW.thumb ? YW.thumb(v.id) : "")}" alt="">
      <div class="t"><span class="k">Off topic</span><span class="h" title="${esc(v.title)}">${esc(v.title)}</span></div>
      <button class="x" data-n="x" title="Dismiss" aria-label="Dismiss">${ic("x", 14)}</button>
      <div class="a"><button data-n="ok">${ic("check", 15)}On topic</button><button data-n="later">${ic("clock", 15)}Watch later</button><button class="w" data-n="close">${ic("x", 14)}Close tab</button></div></div>`;
    ["keydown", "keypress", "keyup"].forEach((ty) => host.addEventListener(ty, (e) => e.stopPropagation()));
    const nd = root.querySelector(".nd");
    const bye = () => { nd.classList.add("out"); setTimeout(() => { host.remove(); card = null; }, 320); };
    let hideT = setTimeout(bye, 30000);
    nd.addEventListener("pointerenter", () => clearTimeout(hideT));
    nd.addEventListener("pointerleave", () => { clearTimeout(hideT); hideT = setTimeout(bye, 12000); });
    root.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-n]"); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      try {
        if (b.dataset.n === "x") return bye();
        if (b.dataset.n === "ok") { await YW.tabs.allowChannel(v); S.verdict = { state: "on", tag: "" }; send({ type: "tabs-beat", v: { id: v.id, t: S.lastT, d: 0, off: false, tag: "" } }); return bye(); }
        root.querySelectorAll(".a button").forEach((x) => { x.disabled = true; });
        if (b.dataset.n === "later") await addWatchLater(v);
        await send({ type: "tabs-close", self: true });
      } catch (err) { report(err, "nudge " + b.dataset.n); bye(); }
    });
    document.documentElement.appendChild(host);
    card = host;
  }

  start();

  // ---------- Settings > General ----------
  YW.settingsRows = YW.settingsRows || {};
  (YW.settingsRows.general = YW.settingsRows.general || []).push((el, st) => {
    el.insertAdjacentHTML("beforeend", `<div class="set-row"><div><b>Off-topic nudge</b></div><button class="toggle ${st.tabNudge !== false ? "on" : ""}" data-tn="nudge"></button></div>`);
    const b = el.querySelector('[data-tn="nudge"]');
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      try { const n = await YW.store.update("settings", (x) => { x.tabNudge = x.tabNudge === false; }); b.classList.toggle("on", n.tabNudge !== false); }
      catch (err) { report(err, "toggle"); }
    });
  });
})();

// ---------- Open tabs page (?yw=tabs) ----------
YW.tabsPage = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 16) => (YW.icon ? YW.icon(n, s) : "");
  const report = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "tabs", ctx }); } catch (x) {} };
  const fmt = (s) => (YW.ui && YW.ui.fmtTime ? YW.ui.fmtTime(s) : String(Math.round(s)));
  const STYLE = `
    .ot-acts { display: flex; gap: 10px; }
    .ot-list { display: flex; flex-direction: column; }
    .ot-row { display: grid; grid-template-columns: 168px minmax(0,1fr) auto; gap: 20px; align-items: center; padding: 12px 4px; border-bottom: 1px solid var(--line); transition: opacity .25s; }
    .ot-row:last-child { border-bottom: 0; }
    .ot-row.gone { opacity: 0; pointer-events: none; }
    .ot-th { position: relative; width: 168px; aspect-ratio: 16/9; border-radius: 12px; overflow: hidden; background: rgba(255,255,255,.06); cursor: pointer; }
    .ot-th img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ot-th .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: rgba(255,255,255,.22); }
    .ot-th .bar i { display: block; height: 100%; background: #FF0033; }
    .ot-row.done .ot-th .bar i { background: #46D369; }
    .ot-th .lv { position: absolute; top: 7px; left: 7px; width: 9px; height: 9px; border-radius: 50%; background: #46D369; box-shadow: 0 0 0 2px rgba(0,0,0,.35); }
    .ot-th .lv.sl { background: rgba(255,255,255,.55); }
    .ot-t { min-width: 0; display: flex; flex-direction: column; gap: 5px; }
    .ot-t b { font-weight: 600; font-size: 15.5px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; cursor: pointer; }
    .ot-t span { color: var(--dim); font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ot-t .tg { color: #E8A87C; font-style: normal; }
    .ot-t .tg.on { color: #46D369; }
    .ot-b { display: flex; gap: 8px; opacity: .55; transition: opacity .15s; }
    .ot-row:hover .ot-b { opacity: 1; }
    .ot-b .btn-glass { width: 40px; height: 40px; min-width: 40px; padding: 0; }
    .ot-b .btn-glass.on { background: rgba(70,211,105,.2); border-color: rgba(70,211,105,.5); color: #46D369; }
    .ot-acts .btn-glass, .sec-h .btn-glass { height: 40px; font-size: 14px; padding: 0 16px; }
  `;
  let token = 0, data = null, sig = "", poll = 0, mainEl = null;

  const rowHTML = (e, open) => {
    const pct = e.done ? 100 : e.pct || 0;
    const time = e.d ? `${fmt(Math.min(e.at || e.t || 0, e.d) || e.t || 0)} / ${fmt(e.d)}` : "";
    const tag = e.off ? `<em class="tg">Off topic</em>` : e.tag ? `<em class="tg on">${esc(e.tag)}</em>` : "";
    const meta = [esc(e.channel), time].filter(Boolean).join(" · ");
    const btn = (n, icn, title, cls = "") => `<button class="btn-glass ${cls}" data-ot="${n}" title="${title}" aria-label="${title}">${ic(icn, 16)}</button>`;
    const acts = open
      ? (e.off && e.tag !== "Hidden" ? btn("ok", "target", "On topic") : "") + btn("go", "play", "Go to tab") + btn("later", "clock", "Watch later and close") + btn("done", "check", e.done ? "Not done" : "Done", e.done ? "on" : "") + btn("close", "x", "Close tab")
      : (e.done ? "" : btn("later", "clock", "Watch later")) + btn("done", "check", e.done ? "Not done" : "Done", e.done ? "on" : "") + btn("forget", "trash", "Remove");
    return `<div class="ot-row ${e.done ? "done" : ""}" data-id="${esc(e.id)}" ${open ? `data-tab="${e.tabId}"` : ""}>
      <div class="ot-th" data-ot="${open ? "go" : "play"}">${open ? `<i class="lv ${e.discarded ? "sl" : ""}" title="${e.discarded ? "Asleep" : "Open"}"></i>` : ""}<img src="${esc(YW.thumb(e.id))}" alt="" loading="lazy"><span class="bar"><i style="width:${pct}%"></i></span></div>
      <div class="ot-t"><b data-ot="${open ? "go" : "play"}" title="${esc(e.title)}">${esc(e.title || e.id)}</b><span>${meta}${meta && tag ? " · " : ""}${tag}</span></div>
      <div class="ot-b">${acts}</div></div>`;
  };
  const sec = (key, title, rows, open, act = "") => rows.length ? `<div class="sec" data-sec="${key}"><div class="sec-h"><h2 title="${rows.length}">${esc(title)}</h2>${act}</div>
      <div class="ot-list">${rows.map((e) => rowHTML(e, open)).join("")}</div></div>` : "";

  async function load() {
    const [r, ctx] = await Promise.all([YW.tabs.list(), YW.tabs.context()]);
    for (const e of [...r.open, ...r.closed]) {
      const j = YW.tabs.judge({ id: e.id, title: e.title, channel: e.channel, channelId: e.channelId, kind: e.kind }, ctx);
      // The watch tab also reads the description and category; trust its verdict when it said on topic.
      if (j.state === "off" && j.tag !== "Hidden" && e.off === false) continue;
      e.off = j.state === "off"; e.tag = j.tag || "";
    }
    return r;
  }

  function paint(main) {
    const { open, closed } = data;
    const off = open.filter((e) => e.off && !e.done), fin = open.filter((e) => e.done), rest = open.filter((e) => !e.off && !e.done);
    const pending = closed.filter((e) => e.task !== false && !e.done), done = closed.filter((e) => e.done).slice(0, 30);
    const btn = (n, icn, label) => `<button class="btn-glass" data-ot="${n}">${ic(icn, 16)}${label}</button>`;
    const body = sec("off", "Off topic", off, true, btn("later-off", "clock", "Watch later"))
      + sec("open", "Open", rest, true)
      + sec("fin", "Finished", fin, true, btn("close-fin", "x", "Close all"))
      + sec("pending", "Pending", pending, false)
      + sec("done", "Done", done, false);
    main.querySelector(".ot-body").innerHTML = body || `<div class="empty"><div><b>No YouTube tabs open</b></div></div>`;
    const h1 = main.querySelector(".page-h h1"); if (h1) h1.title = String(open.length);
    const acts = main.querySelector(".ot-acts");
    if (acts) acts.innerHTML = open.length ? btn("save-list", "route", "Save as list") + btn("later-all", "clock", "Watch later all") : "";
  }

  async function refresh(main, force) {
    const my = token;
    let r;
    try { r = await load(); } catch (e) { report(e, "load"); return; }
    if (my !== token || !main.isConnected || !main.querySelector(".ot-body")) return stop();
    const s = JSON.stringify([r.open.map((e) => [e.tabId, e.id, e.pct, e.done, e.off, e.tag, e.discarded, e.title, Math.floor((e.at || 0) / 30)]), r.closed.map((e) => [e.id, e.done, e.task, e.pct])]);
    if (!force && s === sig) return;
    sig = s; data = r; paint(main);
  }
  function stop() { clearInterval(poll); poll = 0; }

  async function render(main) {
    const my = ++token;
    mainEl = main; sig = "";
    main.innerHTML = `<style>${STYLE}</style>
      <div class="page-h"><div><h1>Open tabs</h1></div><div class="ot-acts"></div></div>
      <div class="ot-body"></div>`;
    if (!main.dataset.otWired) wire(main);
    await refresh(main, true);
    if (my !== token) return;
    stop();
    poll = setInterval(() => { if (document.visibilityState === "visible") refresh(main); }, 4000);
  }

  const toast = (m) => { if (YW.app && YW.app.toast) YW.app.toast(m); };
  const find = (id) => data && [...data.open, ...data.closed].find((e) => e.id === id);
  const fade = (main, ids) => ids.forEach((id) => main.querySelectorAll(`.ot-row[data-id="${CSS.escape(id)}"]`).forEach((r) => r.classList.add("gone")));

  async function laterAndClose(main, list) {
    if (!list.length) return;
    fade(main, list.map((e) => e.id));
    let ok = 0;
    for (const e of list) { if (await YW.tabs.addWatchLater(e)) ok++; }
    const tabs = list.map((e) => e.tabId).filter((n) => Number.isInteger(n));
    if (tabs.length) await YW.tabs.close(tabs);
    toast(ok === list.length ? `${list.length} in Watch later` : `${ok} in Watch later, ${list.length - ok} in Saved`);
    setTimeout(() => refresh(main, true), 400);
  }

  async function onAct(main, b) {
    const n = b.dataset.ot, rowEl = b.closest(".ot-row"), id = rowEl && rowEl.dataset.id, e = id && find(id);
    const tabId = rowEl && rowEl.dataset.tab ? Number(rowEl.dataset.tab) : null;
    switch (n) {
      case "go": if (tabId != null) await YW.tabs.go(tabId); return;
      case "play": location.href = "/watch?v=" + encodeURIComponent(id) + (e && e.t && !e.done ? "&t=" + e.t + "s" : ""); return;
      case "close": rowEl.classList.add("gone"); await YW.tabs.close([tabId]); return setTimeout(() => refresh(main, true), 300);
      case "later": {
        if (tabId != null) return laterAndClose(main, [e]);
        const ok = await YW.tabs.addWatchLater(e);
        toast(ok ? "In Watch later" : "Saved");
        await YW.tabs.mark(id, { task: false });
        return refresh(main, true);
      }
      case "done": await YW.tabs.mark(id, { done: !e.done }); return refresh(main, true);
      case "ok": await YW.tabs.allowChannel(e); return refresh(main, true);
      case "forget": rowEl.classList.add("gone"); await YW.tabs.mark(id, { forget: true }); return refresh(main, true);
      case "later-off": return laterAndClose(main, data.open.filter((x) => x.off && !x.done));
      case "later-all": return laterAndClose(main, data.open.slice());
      case "close-fin": { const fin = data.open.filter((x) => x.done); fade(main, fin.map((x) => x.id)); await YW.tabs.close(fin.map((x) => x.tabId)); return setTimeout(() => refresh(main, true), 300); }
      case "save-list": {
        const vids = data.open.filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
        const d = new Date();
        const name = "Tabs " + d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
        await YW.store.update("paths", (ps) => { ps.push({ id: String(Date.now()), name, videos: vids.map((x) => ({ id: x.id, title: x.title || "", channel: x.channel || "", channelId: x.channelId || "", duration: x.d ? fmt(x.d) : "", progress: 0 })), done: vids.filter((x) => x.done).map((x) => x.id) }); });
        return toast(`Saved as ${name}`);
      }
    }
  }

  function wire(main) {
    main.dataset.otWired = "1";
    main.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-ot]");
      if (!b || !main.querySelector(".ot-body")) return;
      ev.preventDefault(); ev.stopPropagation();
      onAct(main, b).catch((err) => { report(err, "act " + b.dataset.ot); toast("That didn't work"); });
    });
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.tabLog && poll && mainEl && mainEl.querySelector(".ot-body")) refresh(mainEl); });
  } catch (e) { /* not in an extension page */ }

  return { render };
})();
