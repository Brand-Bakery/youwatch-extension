// Open tabs tracker, background side. Imported by background.js.
// Reads youtube.com tabs only: the youtube.com host permission exposes their URL and title to chrome.tabs.query,
// so no "tabs" permission is needed. Nothing here fetches from YouTube.
// Storage: chrome.storage.session "tabLive" {tabId: {vid, t, d, at}} (live progress, not synced)
//          chrome.storage.local  "tabLog"  {vid: {id, title, channel, channelId, first, last, t, d, pct, done, doneAt, closedAt, off, tag, nudged, task}}
var YWT = (() => {
  const LOG = "tabLog", LIVE = "tabLive", MAX = 400, DONE_PCT = 90;
  const report = (e, ctx) => { try { YWE.report(e, "tabs", { ctx }); } catch (x) {} };
  let live = null, log = null, chain = Promise.resolve(), liveT = null, logT = null;

  const vidOf = (url) => {
    try {
      const u = new URL(url);
      if (u.hostname !== "www.youtube.com") return null;
      if (u.pathname === "/watch") return { vid: u.searchParams.get("v"), kind: "watch" };
      const m = /^\/(shorts|live)\/([\w-]{6,20})/.exec(u.pathname);
      return m ? { vid: m[2], kind: m[1] } : null;
    } catch (e) { return null; }
  };
  const cleanTitle = (t) => String(t || "").replace(/^\(\d+\)\s*/, "").replace(/\s*-\s*YouTube$/, "").trim();

  async function load() {
    if (!live) live = (await chrome.storage.session.get(LIVE))[LIVE] || {};
    if (!log) log = (await chrome.storage.local.get(LOG))[LOG] || {};
  }
  const run = (fn) => (chain = chain.then(load).then(fn).catch((e) => { report(e, "queue"); }));
  const saveLive = () => { clearTimeout(liveT); liveT = setTimeout(() => chrome.storage.session.set({ [LIVE]: live }).catch((e) => report(e, "live")), 800); };
  const saveLog = (now) => {
    clearTimeout(logT);
    const go = () => {
      const ids = Object.keys(log);
      if (ids.length > MAX) ids.sort((a, b) => (log[b].last || 0) - (log[a].last || 0)).slice(MAX).forEach((k) => delete log[k]);
      return chrome.storage.local.set({ [LOG]: log }).catch((e) => report(e, "log"));
    };
    if (now) return go();
    logT = setTimeout(go, 1500);
  };

  // One entry per video. Returns true when something worth keeping changed (not every second of progress).
  function touch(id, v) {
    const now = Date.now();
    const e = log[id] || (log[id] = { id, first: now, task: true });
    let hit = !e.last;
    e.last = now;
    if (v.title && v.title !== e.title) { e.title = v.title; hit = true; }
    for (const k of ["channel", "channelId", "kind"]) if (v[k] && v[k] !== e[k]) { e[k] = v[k]; hit = true; }
    if (typeof v.off === "boolean" && v.off !== e.off) { e.off = v.off; hit = true; }
    if (v.tag !== undefined && v.tag !== e.tag) { e.tag = v.tag; hit = true; }
    if (v.nudged && !e.nudged) { e.nudged = now; hit = true; }
    if (e.closedAt) { delete e.closedAt; hit = true; }
    if (v.d > 0 && isFinite(v.d)) {
      e.d = Math.round(v.d);
      const t = Math.max(e.t || 0, Math.round(v.t || 0));
      if (t !== e.t) e.t = t;
      const pct = Math.min(100, Math.round((t / v.d) * 100));
      if (Math.floor(pct / 10) !== Math.floor((e.pct || 0) / 10)) hit = true;
      if (pct > (e.pct || 0)) e.pct = pct;
      if (!e.done && (v.ended || pct >= DONE_PCT || (v.d > 300 && v.d - t < 25))) { e.done = true; e.doneAt = now; e.pct = Math.max(e.pct, DONE_PCT); hit = true; }
    } else if (v.ended && !e.done) { e.done = true; e.doneAt = now; hit = true; }
    return hit;
  }

  async function openTabs() {
    const tabs = await chrome.tabs.query({ url: ["https://www.youtube.com/*"] });
    return tabs.map((t) => ({ t, v: vidOf(t.url || t.pendingUrl || "") })).filter((x) => x.v && x.v.vid);
  }

  async function list() {
    const tabs = await openTabs();
    let dirty = false;
    await run(async () => {
      const seen = new Set();
      for (const { t, v } of tabs) {
        seen.add(v.vid);
        if (!log[v.vid] || log[v.vid].closedAt) { touch(v.vid, { title: cleanTitle(t.title), kind: v.kind }); dirty = true; }
        else if (!log[v.vid].title && t.title) { log[v.vid].title = cleanTitle(t.title); dirty = true; }
      }
      // A video whose tab went away while the worker slept.
      for (const id in log) if (!log[id].closedAt && !seen.has(id)) { log[id].closedAt = Date.now(); dirty = true; }
      if (dirty) saveLog(true);
    });
    const open = tabs.map(({ t, v }) => {
      const e = log[v.vid] || {}, l = live[t.id] && live[t.id].vid === v.vid ? live[t.id] : null;
      const d = (l && l.d) || e.d || 0, cur = (l && l.t) || 0;
      return {
        tabId: t.id, windowId: t.windowId, active: !!t.active, discarded: !!t.discarded, audible: !!t.audible,
        ...e, id: v.vid, kind: v.kind, title: e.title || cleanTitle(t.title), d, at: cur, pct: e.pct || 0
      };
    });
    const openIds = new Set(open.map((o) => o.id));
    const closed = Object.values(log).filter((e) => !openIds.has(e.id)).sort((a, b) => (b.closedAt || b.last || 0) - (a.closedAt || a.last || 0));
    return { open, closed };
  }

  async function close(ids) {
    const ok = (ids || []).filter((n) => Number.isInteger(n));
    if (!ok.length) return;
    // Only ever removes youtube.com video tabs.
    const tabs = await openTabs();
    const allowed = new Set(tabs.map((x) => x.t.id));
    await chrome.tabs.remove(ok.filter((n) => allowed.has(n)));
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    const ty = msg && msg.type;
    if (!ty || !String(ty).startsWith("tabs-")) return;
    (async () => {
      try {
        if (ty === "tabs-beat") {
          const tab = sender.tab; if (!tab || !msg.v || !/^[\w-]{6,20}$/.test(msg.v.id || "")) return reply({ ok: false });
          const v = msg.v;
          let hit = false;
          await run(() => {
            live[tab.id] = { vid: v.id, t: Math.round(v.t || 0), d: Math.round(v.d || 0), at: Date.now() };
            saveLive();
            hit = touch(v.id, v);
            if (hit) saveLog(v.ended || v.nudged);
          });
          return reply({ ok: true, e: log[v.id] });
        }
        if (ty === "tabs-list") return reply({ ok: true, ...(await list()) });
        if (ty === "tabs-go") {
          const t = await chrome.tabs.update(msg.tabId, { active: true });
          if (t && t.windowId != null) await chrome.windows.update(t.windowId, { focused: true });
          return reply({ ok: true });
        }
        if (ty === "tabs-close") { await close(msg.self ? [sender.tab && sender.tab.id] : msg.tabIds || [msg.tabId]); return reply({ ok: true }); }
        if (ty === "tabs-mark") {
          await run(() => {
            const e = log[msg.id]; if (!e) return;
            if ("done" in msg) { e.done = !!msg.done; e.doneAt = msg.done ? Date.now() : 0; }
            if ("task" in msg) e.task = !!msg.task;
            if (msg.forget) delete log[msg.id];
            saveLog(true);
          });
          return reply({ ok: true });
        }
        reply({ ok: false });
      } catch (e) { report(e, ty); reply({ ok: false, error: String((e && e.message) || e) }); }
    })();
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    run(() => {
      const l = live[tabId]; if (!l) return;
      delete live[tabId]; saveLive();
      const stillOpen = Object.values(live).some((x) => x.vid === l.vid);
      if (!stillOpen && log[l.vid]) { log[l.vid].closedAt = Date.now(); saveLog(true); }
    });
  });

  return { list };
})();
