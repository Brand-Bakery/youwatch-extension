// Runtime error watcher, page side. Loads first (document_start) so it sees every YouWatch content script.
// Errors go to the background worker, which keeps the log (chrome.storage.local "ywErrors") and mirrors it
// to youwatch-errors.json in the data folder. Nothing leaves the device.
// Other files report caught errors with YW.err.report(error, { src, ctx }).
window.YW = window.YW || {};
(() => {
  if (YW.err) return;
  const BASE = chrome.runtime.getURL("");
  const NOISE = /Extension context invalidated|ResizeObserver loop|message port closed|Receiving end does not exist/i;
  const alive = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };

  // When YouWatch is reloaded or updated, Chrome cuts open tabs off from it but their scripts keep running.
  // From then on every chrome.* call throws "Extension context invalidated" synchronously, before any .catch().
  // So guard the calls once, here (first script, isolated world): a dead call returns a promise that never
  // settles (no throw, no unhandled rejection), our intervals stop, and "yw:dead" fires for anyone who cares.
  let dead = false;
  const timers = new Set(), _si = window.setInterval, _ci = window.clearInterval;
  window.setInterval = function (...a) { const id = _si.apply(window, a); if (dead) _ci(id); else timers.add(id); return id; };
  window.clearInterval = function (id) { timers.delete(id); return _ci(id); };
  const die = () => {
    if (dead) return;
    dead = true;
    timers.forEach((id) => _ci(id)); timers.clear();
    try { window.dispatchEvent(new Event("yw:dead")); } catch (e) {}
  };
  const gone = (e) => /context invalidated/i.test((e && e.message) || "");
  const never = () => new Promise(() => {});
  const guard = (obj, name, deadValue) => {
    try {
      const fn = obj && obj[name];
      if (typeof fn !== "function" || fn.__ywGuard) return;
      const g = function (...a) {
        if (dead || !alive()) { die(); return deadValue === undefined ? never() : deadValue; }
        try { return fn.apply(this, a); }
        catch (e) { if (gone(e) || !alive()) { die(); return deadValue === undefined ? never() : deadValue; } throw e; }
      };
      g.__ywGuard = true;
      try { obj[name] = g; } catch (e) {}
      if (obj[name] !== g) Object.defineProperty(obj, name, { value: g, configurable: true, writable: true });
    } catch (e) {}
  };
  if (chrome.runtime) {
    guard(chrome.runtime, "sendMessage"); guard(chrome.runtime, "connect", null);
    guard(chrome.runtime, "getURL", ""); guard(chrome.runtime, "getManifest", {});
  }
  if (chrome.storage) for (const area of ["local", "session", "sync"]) {
    const a = chrome.storage[area];
    if (a) for (const m of ["get", "set", "remove", "clear", "getBytesInUse"]) guard(a, m);
  }
  YW.alive = () => !dead && alive();
  const cut = (s, n) => String(s == null ? "" : s).slice(0, n);
  const where = (stack) => {
    const m = /chrome-extension:\/\/[^/]+\/([^:)\s]+):(\d+):(\d+)/.exec(stack || "");
    return m ? { file: m[1], line: +m[2], col: +m[3] } : {};
  };

  function shape(err, o = {}) {
    let msg, stack = "";
    if (err instanceof Error || (err && typeof err === "object" && "message" in err)) {
      msg = (err.name && err.name !== "Error" ? err.name + ": " : "") + err.message;
      stack = err.stack || "";
    } else if (typeof err === "string") msg = err;
    else { try { msg = JSON.stringify(err); } catch (e) { msg = String(err); } }
    const at = where(stack);
    return {
      src: o.src || "content", ctx: cut(o.ctx, 80),
      msg: cut(msg, 1000), stack: cut(stack, 4000),
      file: cut(o.file ? String(o.file).replace(BASE, "") : at.file || "", 200),
      line: o.line || at.line || 0, col: o.col || at.col || 0,
      url: cut(location.href, 500)
    };
  }

  // Repeats of one error inside 3 s ride along as a count, and one tab sends at most 40 messages a minute.
  const pend = new Map();
  let sent = 0, minute = Date.now();
  function send(e, n) {
    if (!alive()) return;
    if (Date.now() - minute > 60000) { minute = Date.now(); sent = 0; }
    if (++sent > 40) return;
    try { chrome.runtime.sendMessage({ type: "yw-err", e, n }).catch(() => {}); } catch (x) {}
  }
  function record(e) {
    if (NOISE.test(e.msg) || /^AbortError/.test(e.msg)) return;
    const sig = [e.src, e.ctx, e.file, e.line, e.msg.slice(0, 300)].join("|");
    const p = pend.get(sig);
    if (p) { p.n++; return; }
    send(e, 1);
    const q = { n: 0 };
    pend.set(sig, q);
    setTimeout(() => { pend.delete(sig); if (q.n) send(e, q.n); }, 3000);
  }
  const report = (err, o) => { try { if (err && (err.name === "AbortError")) return; record(shape(err, o)); } catch (x) {} };

  window.addEventListener("error", (ev) => {
    if (ev.filename && !ev.filename.startsWith(BASE)) return;
    if (!ev.error && ev.message === "Script error.") return;
    report(ev.error || ev.message, { src: "content", file: ev.filename, line: ev.lineno, col: ev.colno });
  });
  window.addEventListener("unhandledrejection", (ev) => report(ev.reason, { src: "content" }));

  // Errors from YouWatch's page-world scripts (errors-main.js posts them). Only ones whose file is ours count.
  window.addEventListener("message", (ev) => {
    const d = ev.source === window && ev.data && ev.data.ywErr;
    if (!d || typeof d !== "object") return;
    if (!String(d.file || "").startsWith(BASE) && !String(d.stack || "").includes(BASE)) return;
    const at = where(d.stack);
    record({
      src: "page", ctx: "", msg: cut(d.msg, 1000), stack: cut(d.stack, 4000),
      file: cut(String(d.file || "").replace(BASE, "") || at.file || "", 200),
      line: +d.line || at.line || 0, col: +d.col || at.col || 0, url: cut(location.href, 500)
    });
  });

  // Chrome swallows throws inside extension event listeners (they never reach window.onerror), so wrap them.
  const wrap = (ev, src) => {
    try {
      if (!ev || !ev.addListener || ev.__ywWrapped) return;
      const add = ev.addListener.bind(ev), rm = ev.removeListener.bind(ev), map = new WeakMap();
      ev.removeListener = (fn) => { try { rm(map.get(fn) || fn); } catch (e) {} };
      ev.addListener = (fn, ...rest) => dead || !alive() ? void die() : add(map.get(fn) || map.set(fn, function (...a) {
        try {
          const r = fn.apply(this, a);
          if (r && typeof r.then === "function") r.then(null, (e) => report(e, { src }));
          return r;
        } catch (e) { report(e, { src }); throw e; }
      }).get(fn), ...rest);
      ev.__ywWrapped = true;
    } catch (e) {}
  };
  wrap(chrome.storage && chrome.storage.onChanged, "content");
  wrap(chrome.runtime && chrome.runtime.onMessage, "content");

  YW.err = { report };

  // ---------- toast on a new error (Settings > Data & Backup > Error toasts) ----------
  let toastOn = false, total = null, lastToast = 0, diagPaint = null;
  const sum = (list) => (Array.isArray(list) ? list.reduce((n, x) => n + (x.count || 1), 0) : 0);
  chrome.storage.local.get(["settings", "ywErrors"]).then((r) => {
    toastOn = !!(r.settings && r.settings.errToast);
    total = sum(r.ywErrors);
  }).catch(() => {});
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local") return;
    if (ch.settings) toastOn = !!(ch.settings.newValue && ch.settings.newValue.errToast);
    if (!ch.ywErrors) return;
    const list = ch.ywErrors.newValue || [], t = sum(list), grew = total !== null && t > total;
    if (diagPaint) diagPaint(list);
    total = t;
    if (grew && toastOn && document.visibilityState === "visible" && Date.now() - lastToast > 4000 && list[0]) {
      lastToast = Date.now();
      toast(list[0]);
    }
  });

  function toast(e) {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:24px;bottom:24px;z-index:2147483601";
    const sh = host.attachShadow({ mode: "closed" });
    sh.innerHTML = `<style>
      div { all: initial; cursor: pointer; display: flex; align-items: center; gap: 10px; max-width: 420px; height: 38px; padding: 0 16px;
        border-radius: 999px; font: 500 13px "YW Geist", -apple-system, system-ui, sans-serif; color: #F5F5F7;
        background: rgba(40,38,36,.55); border: 1px solid rgba(255,255,255,.22); box-shadow: inset 0 1px 0 rgba(255,255,255,.25), 0 10px 30px rgba(0,0,0,.35);
        backdrop-filter: blur(30px) saturate(140%); -webkit-backdrop-filter: blur(30px) saturate(140%); animation: in .2s ease-out; }
      i { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #FF6B5E; }
      span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
      @keyframes in { from { opacity: 0; transform: translateY(8px); } }
    </style><div><i></i><span></span></div>`;
    sh.querySelector("span").textContent = e.msg;
    sh.querySelector("div").title = [e.file && `${e.file}:${e.line}`, e.count > 1 && `×${e.count}`].filter(Boolean).join("  ");
    sh.querySelector("div").onclick = () => host.remove();
    document.documentElement.appendChild(host);
    setTimeout(() => host.remove(), 4500);
  }

  // ---------- Settings > Data & Backup ----------
  YW.settingsRows = YW.settingsRows || {};
  (YW.settingsRows.data = YW.settingsRows.data || []).push((el, settings) => {
    el.insertAdjacentHTML("beforeend", `
      <div class="set-row" data-yw-diag><div><b>Diagnostics</b><span data-d="n"></span></div>
        <div style="display:flex;gap:10px"><button class="btn-glass" data-d="copy">Copy all</button><button class="btn-glass" data-d="clear">Clear</button></div></div>
      <div class="set-row"><div><b>Error toasts</b></div>
        <button class="toggle ${settings.errToast ? "on" : ""}" data-d="toast" aria-label="Error toasts" aria-pressed="${!!settings.errToast}"></button></div>`);
    const row = el.querySelector("[data-yw-diag]"), n = row.querySelector('[data-d="n"]');
    const get = async () => (await chrome.storage.local.get("ywErrors")).ywErrors || [];
    const paint = (list) => {
      n.textContent = `${list.length} ${list.length === 1 ? "error" : "errors"}`;
      n.title = `${sum(list)} total`;
    };
    get().then(paint);
    diagPaint = (list) => { if (row.isConnected) paint(list); else diagPaint = null; };
    el.addEventListener("click", async (ev) => {
      const b = ev.target.closest("[data-d]");
      if (!b || !el.contains(b)) return;
      ev.stopPropagation();
      const d = b.dataset.d;
      if (d === "copy") {
        const text = JSON.stringify({ app: "YouWatch", version: chrome.runtime.getManifest().version, ua: navigator.userAgent, copiedAt: new Date().toISOString(), errors: await get() }, null, 2);
        try { await navigator.clipboard.writeText(text); }
        catch (e) {
          const ta = document.createElement("textarea"); ta.value = text; ta.style.cssText = "position:fixed;opacity:0";
          document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
        }
        b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy all"; }, 1500);
      } else if (d === "clear") {
        try { await chrome.runtime.sendMessage({ type: "yw-err-clear" }); } catch (e) {}
        paint(await get());
      } else if (d === "toast") {
        const st = await YW.store.update("settings", (x) => { x.errToast = !x.errToast; });
        b.classList.toggle("on", !!st.errToast);
        b.setAttribute("aria-pressed", String(!!st.errToast));
      }
    });
  });
})();
