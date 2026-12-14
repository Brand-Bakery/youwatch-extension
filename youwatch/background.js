importScripts("errors-bg.js"); // runtime error watcher: registers first so it sees everything below

// Toolbar icon opens the YouWatch home, which lives on youtube.com itself.
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: "https://www.youtube.com/" });
});

// Live search suggestions from YouTube's own suggest service (the one its search box uses).
// Fetched here because the content script can't call that host directly (CORS).
let cssText = null;
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "css") {
    (cssText ? Promise.resolve(cssText) : fetch(chrome.runtime.getURL("app.css")).then((r) => r.text()).then((t) => (cssText = t)))
      .then((css) => reply({ css }), () => reply({ css: "" }));
    return true;
  }
  // Fonts and backdrops go to the page as bytes. youtube.com loading a chrome-extension:// URL itself
  // (an <img>, a CSS url(), an @font-face) logs "Unsafe attempt to load URL" even though the file is web accessible.
  if (msg?.type === "asset") {
    const path = String(msg.path || "");
    if (!/^(fonts|img|assets\/onboarding)\/[\w.-]+$/.test(path)) { reply({ ok: false }); return; }
    fetch(chrome.runtime.getURL(path))
      .then(async (r) => {
        const u = new Uint8Array(await r.arrayBuffer());
        let bin = "";
        for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        reply({ ok: true, b64: btoa(bin), mime: path.endsWith(".woff2") ? "font/woff2" : path.endsWith(".webm") ? "video/webm" : path.endsWith(".webp") ? "image/webp" : path.endsWith(".png") ? "image/png" : path.endsWith(".json") ? "application/json" : "image/jpeg" });
      })
      .catch(() => reply({ ok: false }));
    return true;
  }
  if (msg?.type !== "suggest") return;
  const q = String(msg.q || "").slice(0, 120);
  const url = "https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&ds=yt&xhr=t&hl=" +
    encodeURIComponent(msg.hl || "en") + "&gl=" + encodeURIComponent(msg.gl || "in") + "&q=" + encodeURIComponent(q);
  fetch(url, { credentials: "omit" })
    .then((r) => r.text())
    .then((t) => {
      const a = t.indexOf("["), b = t.lastIndexOf("]");
      const data = JSON.parse(t.slice(a, b + 1));
      const list = (data[1] || []).map((x) => (Array.isArray(x) ? x[0] : x)).filter((s) => typeof s === "string" && !/\bshorts?\b/i.test(s));
      reply({ ok: true, q, list: list.slice(0, 8) });
    })
    .catch((e) => reply({ ok: false, q, error: String(e) }));
  return true; // async reply
});

// ---------- folder sync (see backup-core.js) ----------
importScripts("backup-core.js");
let ywbQ = Promise.resolve(), ywbTimer = null;
// One queue for change tracking and syncs, so they never read or write the change times at the same time.
const ywbDo = (fn) => (ywbQ = ywbQ.then(fn).catch((e) => { YWE.report(e, "sync"); return YWB.setStatus({ state: "error", error: String((e && e.message) || e) }); }));
const ywbSync = (o) => ywbDo(() => YWB.sync(null, o));
// Keys that change every few seconds while a video plays. Their changes are tracked, but they wait for the
// 5-minute sync instead of starting a 15 s push that re-reads and rewrites the whole data file.
const YWB_CHURN = new Set(["watchLog", "tabLog", "usage", "session"]);
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== "local") return;
  const keys = Object.keys(ch).filter((k) => !YWB.SKIP.has(k));
  if (!keys.length) return;
  const now = Date.now();
  ywbDo(async () => {
    const meta = await YWB.getMeta();
    let hit = false;
    for (const k of keys) {
      const exp = YWB.applying.get(k);
      if (exp !== undefined && exp === (JSON.stringify(ch[k].newValue) ?? "∅")) { YWB.applying.delete(k); continue; } // our own pull
      if (YWB.track(meta, k, ch[k].oldValue, ch[k].newValue, now)) hit = true;
    }
    if (!hit) return;
    await YWB.setMeta(meta);
    // Throttled push: the first change starts a 15s clock, later ones ride along.
    if (!ywbTimer && keys.some((k) => !YWB_CHURN.has(k))) ywbTimer = setTimeout(() => { ywbTimer = null; ywbSync(); }, 15000);
  });
});
// Pull: on browser start, every 5 minutes, and when a YouTube tab comes back into view.
chrome.alarms.create("ywb-sync", { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "ywb-sync") ywbSync(); });
chrome.runtime.onStartup.addListener(() => ywbSync());
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") { chrome.storage.local.set({ onboard: { v: 1, pending: true } }); return chrome.tabs.create({ url: "https://www.youtube.com/" }); } // onboarding opens there; the data folder is offered in Settings
  YWB.getDir().then(async (dir) => {
    const { backupStatus } = await chrome.storage.local.get("backupStatus");
    if (!dir && !backupStatus) { await YWB.setStatus({ state: "none" }); chrome.tabs.create({ url: chrome.runtime.getURL("backup.html?welcome=1") }); }
    else ywbSync();
  });
});
chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (msg?.type === "open-backup") { chrome.tabs.create({ url: chrome.runtime.getURL("backup.html") }); return; }
  if (msg?.type === "sync-now") { ywbSync({ first: !!msg.first }).then(() => chrome.storage.local.get("backupStatus")).then((r) => reply(r.backupStatus)); return true; }
  // Chrome only re-grants folder access from a click on an extension page, so the pill opens a tiny one.
  if (msg?.type === "sync-grant") {
    chrome.windows.create({ url: chrome.runtime.getURL("backup.html?grant=1"), type: "popup", width: 360, height: 220, focused: true });
    return;
  }
});

// Thumbnail for the clickbait check. Fetched here (cross-origin) and handed over as base64; one image per click.
chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (msg?.type !== "ai-thumb") return;
  const vid = String(msg.vid || "");
  if (!/^[\w-]{6,20}$/.test(vid)) { reply({ ok: false }); return; }
  (async () => {
    for (const q of ["maxresdefault", "hqdefault"]) {
      try {
        const res = await fetch(`https://i.ytimg.com/vi/${vid}/${q}.jpg`, { credentials: "omit" });
        if (!res.ok) continue;
        const buf = new Uint8Array(await res.arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return reply({ ok: true, b64: btoa(bin), mime: res.headers.get("content-type") || "image/jpeg" });
      } catch (e) { /* try the next size */ }
    }
    reply({ ok: false });
  })();
  return true;
});

// @cut:updateCheck start
importScripts("update-bg.js"); // opt-in "new version available" check; the Web Store build leaves it out
// @cut:updateCheck end

// Watch-page scripts for a tab that reached a video without a page load (see content/lazy.js).
// The list is the manifest's own: every content_scripts group limited to /watch, in manifest order.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== "load-watch") return;
  const tabId = sender.tab && sender.tab.id;
  if (sender.id !== chrome.runtime.id || tabId == null || sender.frameId !== 0) { reply({ ok: false }); return; }
  const files = (chrome.runtime.getManifest().content_scripts || [])
    .filter((g) => (g.include_globs || []).some((p) => p.includes("/watch")) && g.world !== "MAIN")
    .flatMap((g) => g.js || []);
  if (!files.length) { reply({ ok: false }); return; }
  chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files })
    .then(() => reply({ ok: true }), (e) => { YWE.report(e, "lazy"); reply({ ok: false }); });
  return true;
});

// Open YouTube tabs tracker (see tabs-bg.js).
importScripts("tabs-bg.js");
