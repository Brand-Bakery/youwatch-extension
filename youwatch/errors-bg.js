// Runtime error watcher, background side. Imported first in background.js so its listeners register before anything else.
// The only writer of chrome.storage.local "ywErrors": the last 200 distinct errors, newest first, repeats folded into count.
// Also mirrors the log to youwatch-errors.json in the data folder (when Chrome has granted it). Nothing leaves the device.
var YWE = (() => {
  const KEY = "ywErrors", MAX = 200, FILE = "youwatch-errors.json";
  const V = chrome.runtime.getManifest().version;
  const BASE = chrome.runtime.getURL("");
  const NOISE = /message port closed|Receiving end does not exist/i;
  const cut = (s, n) => String(s == null ? "" : s).slice(0, n);
  let list = null, chain = Promise.resolve(), saveT = null, fileT = null;

  const load = async () => list || (list = (await chrome.storage.local.get(KEY))[KEY] || []);
  const where = (stack) => {
    const m = /chrome-extension:\/\/[^/]+\/([^:)\s]+):(\d+):(\d+)/.exec(stack || "");
    return m ? { file: m[1], line: +m[2], col: +m[3] } : {};
  };
  const clean = (e) => ({
    src: cut(e.src, 20) || "content", ctx: cut(e.ctx, 80), msg: cut(e.msg, 1000), stack: cut(e.stack, 4000),
    file: cut(String(e.file || "").replace(BASE, ""), 200), line: +e.line || 0, col: +e.col || 0, url: cut(e.url, 500)
  });

  function add(e, n = 1) {
    if (!e.msg || NOISE.test(e.msg) || /^AbortError/.test(e.msg)) return;
    chain = chain.then(async () => {
      await load();
      const sig = [e.src, e.ctx, e.file, e.line, e.msg.slice(0, 300)].join("|"), now = Date.now();
      const i = list.findIndex((x) => x.sig === sig);
      let x;
      if (i >= 0) {
        x = list.splice(i, 1)[0];
        Object.assign(x, { count: (x.count || 1) + n, last: now, v: V, url: e.url || x.url, stack: e.stack || x.stack });
      } else x = { sig, ...e, count: n, first: now, last: now, v: V };
      list.unshift(x);
      if (list.length > MAX) list.length = MAX;
      later();
    }).catch(() => {});
  }
  function later() {
    if (!saveT) saveT = setTimeout(() => { saveT = null; chrome.storage.local.set({ [KEY]: list }).catch(() => {}); }, 400);
    if (!fileT) fileT = setTimeout(() => { fileT = null; mirror(); }, 5000);
  }

  // youwatch-errors.json, next to youwatch-data.json. Failures here are never reported, so it can't loop.
  async function mirror() {
    try {
      if (typeof YWB === "undefined") return;
      const dir = await YWB.getDir();
      if (!dir || (await dir.queryPermission({ mode: "readwrite" })) !== "granted") return;
      const iso = (t) => (t ? new Date(t).toISOString() : null);
      const text = JSON.stringify({
        app: "YouWatch", kind: "errors", version: V, updatedAt: new Date().toISOString(), distinct: list.length,
        errors: list.map((x) => ({ ...x, firstAt: iso(x.first), lastAt: iso(x.last) }))
      }, null, 2);
      const w = await (await dir.getFileHandle(FILE, { create: true })).createWritable();
      await w.write(text);
      await w.close();
    } catch (e) {}
  }

  function report(err, src = "background", o = {}) {
    try {
      if (err && err.name === "AbortError") return;
      let msg, stack = "";
      if (err && typeof err === "object" && "message" in err) { msg = (err.name && err.name !== "Error" ? err.name + ": " : "") + err.message; stack = err.stack || ""; }
      else msg = typeof err === "string" ? err : (() => { try { return JSON.stringify(err); } catch (x) { return String(err); } })();
      const at = where(stack);
      add(clean({ src, ctx: o.ctx, msg, stack, file: o.file || at.file, line: o.line || at.line, col: o.col || at.col, url: "background" }));
    } catch (x) {}
  }

  self.addEventListener("error", (ev) => report(ev.error || ev.message, "background", { file: ev.filename, line: ev.lineno, col: ev.colno }));
  self.addEventListener("unhandledrejection", (ev) => report(ev.reason, "background"));

  // Chrome swallows throws inside extension event listeners (they never reach self.onerror), so wrap them.
  const wrap = (ev) => {
    try {
      if (!ev || !ev.addListener || ev.__ywWrapped) return;
      const addL = ev.addListener.bind(ev), rm = ev.removeListener.bind(ev), map = new WeakMap();
      ev.removeListener = (fn) => rm(map.get(fn) || fn);
      ev.addListener = (fn, ...rest) => addL(map.get(fn) || map.set(fn, function (...a) {
        try {
          const r = fn.apply(this, a);
          if (r && typeof r.then === "function") r.then(null, (e) => report(e));
          return r;
        } catch (e) { report(e); throw e; }
      }).get(fn), ...rest);
      ev.__ywWrapped = true;
    } catch (e) {}
  };
  [chrome.runtime.onMessage, chrome.runtime.onStartup, chrome.runtime.onInstalled, chrome.storage.onChanged,
    chrome.alarms && chrome.alarms.onAlarm, chrome.action && chrome.action.onClicked].forEach(wrap);

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg && msg.type === "yw-err" && msg.e) {
      const e = clean(msg.e);
      if (!e.url && sender.url) e.url = cut(sender.url, 500);
      add(e, Math.max(1, Math.min(1000, +msg.n || 1)));
      return;
    }
    if (msg && msg.type === "yw-err-clear") {
      chain = chain.then(async () => {
        list = [];
        await chrome.storage.local.set({ [KEY]: [] });
        await mirror();
      }).catch(() => {});
      chain.then(() => reply({ ok: true }));
      return true;
    }
  });

  return { report, mirror: () => (chain = chain.then(load).then(mirror)) };
})();
