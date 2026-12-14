// Cmd+K / Ctrl+K command palette, Liquid Glass. Reads every action from YW.commands.
// Also hosts the shortcut editor ("keys" mode): pick an action, press keys, done.
(() => {
  const C = YW.commands;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const EXTRA = {
    command: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6Z"/>',
    keyboard: '<rect x="2" y="6" width="20" height="12" rx="2.5"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    gauge: '<path d="M4 18a9 9 0 1 1 16 0"/><path d="m12 14 4-5"/>',
    layout: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2Z"/><path d="M10 21h4"/>',
    star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3Z"/>',
    corner: '<path d="M9 10 4 15l5 5"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>'
  };
  const icon = (n, s = 18) => (EXTRA[n] ? `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${EXTRA[n]}</svg>` : YW.icon(n, s));
  const kbd = (b) => C.pretty(b).map((k) => (k === "then" ? `<i class="then">then</i>` : `<kbd>${esc(k)}</kbd>`)).join("");
  const MOD = C.MAC ? "⌘" : "Ctrl";
  const ORDER = ["Go to", "This video", "Watch page", "AI", "Moods", "Session", "Your paths", "Your notes", "Your chats", "Look", "Features", "Settings", "Account", "YouWatch"];
  const KIND = { 1: "channels", 2: "movies", 3: "songs" };

  let host, R, els, open = false, mode = "run", sel = 0, items = [], rec = null, prevFocus = null, extra = [];

  // ---------- fuzzy match ----------
  function score(q, text) {
    if (!q || !text) return 0;
    const t = text.toLowerCase();
    if (t.startsWith(q)) return 100 - Math.min(20, t.length - q.length) / 2;
    // Initials: "yas" -> YouTube Account Settings, "wl" -> Watch Later.
    if (q.length > 1 && t.split(/[\s:&/()-]+/).map((w) => w[0] || "").join("").startsWith(q)) return 90;
    const i = t.indexOf(q);
    if (i > 0 && /[\s:&/(-]/.test(t[i - 1])) return 80;
    if (i > 0) return 60;
    // Subsequence, rewarding letters that start words ("yas" -> YouTube Account Settings).
    let s = 0, j = 0, run = 0;
    for (let k = 0; k < t.length && j < q.length; k++) {
      if (t[k] !== q[j]) { run = 0; continue; }
      s += 1 + run + (k === 0 || /[\s:&/(-]/.test(t[k - 1]) ? 3 : 0);
      run++; j++;
    }
    return j === q.length ? Math.min(55, 15 + s * 2) : -1;
  }
  function match(q, a) {
    const words = q.split(/\s+/).filter(Boolean);
    let total = 0;
    for (const w of words) {
      const best = Math.max(score(w, a.title), score(w, a.keywords) * 0.7, score(w, a.section) * 0.5);
      if (best < 0) return -1;
      total += best;
    }
    return Math.max(total / words.length, score(q, a.title)) + (C.recents().includes(a.id) ? 4 : 0);
  }

  // ---------- data ----------
  async function loadExtra() {
    extra = [];
    try {
      const [paths, notes, { askHistory }] = await Promise.all([YW.store.get("paths"), YW.store.get("notes"), chrome.storage.local.get("askHistory")]);
      Object.entries(askHistory || {}).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0)).slice(0, 30).forEach(([id, h]) => extra.push({
        id: "chat:" + id, title: h.title || "Untitled video", section: "Your chats", icon: "chat", keywords: "chat ask " + (h.channel || "") + " " + (h.items || []).map((x) => x.q).join(" ").slice(0, 400),
        sub: `${(h.items || []).length} question${(h.items || []).length === 1 ? "" : "s"}${h.channel ? "  ·  " + h.channel : ""}`,
        run: () => C.run("nav.chats", { c: id, silent: true }) }));
      (paths || []).forEach((p) => extra.push({ id: "path:" + p.id, title: p.name, section: "Your paths", icon: "route", keywords: "path course " + p.videos.length + " videos",
        sub: `${(p.done || []).length} of ${p.videos.length} done`,
        run: () => { const next = p.videos.find((v) => !(p.done || []).includes(v.id)); location.href = next ? "/watch?v=" + encodeURIComponent(next.id) : "/?yw=library"; } }));
      Object.entries(notes || {}).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0)).slice(0, 40).forEach(([id, n]) => extra.push({
        id: "note:" + id, title: n.title || "Untitled video", section: "Your notes", icon: "note", keywords: (n.channel || "") + " " + (n.items || []).map((x) => x.text).join(" ").slice(0, 400),
        sub: `${(n.items || []).length} note${(n.items || []).length === 1 ? "" : "s"}${n.channel ? "  ·  " + n.channel : ""}`,
        run: () => { location.href = "/watch?v=" + encodeURIComponent(id); } }));
    } catch (e) {}
  }

  function build(q) {
    q = q.trim().toLowerCase();
    const acts = C.list().filter((a) => !a.hidden && a.id !== "palette.open");
    if (mode === "keys") {
      const all = C.list({ all: true }).filter((a) => a.id !== "palette.keys");
      return all.map((a) => ({ a, s: q ? match(q, a) : 0 })).filter((x) => x.s >= 0)
        .sort((x, y) => (q ? y.s - x.s : ORDER.indexOf(x.a.section) - ORDER.indexOf(y.a.section))).map((x) => ({ kind: "bind", a: x.a }));
    }
    if (!q) {
      const rec = C.recents().map((id) => C.get(id)).filter((a) => a && !a.hidden).slice(0, 5);
      const seen = new Set(rec.map((a) => a.id));
      const rest = acts.filter((a) => !seen.has(a.id)).sort((x, y) => ORDER.indexOf(x.section) - ORDER.indexOf(y.section));
      return [...rec.map((a) => ({ kind: "act", a, group: "Recent" })), ...rest.map((a) => ({ kind: "act", a, group: a.section }))];
    }
    const ranked = [...acts, ...extra].map((a) => ({ a, s: match(q, a) })).filter((x) => x.s > 20).sort((x, y) => y.s - x.s).slice(0, 30)
      .map((x) => ({ kind: "act", a: x.a, group: x.a.section }));
    const search = { kind: "search", q: q, group: "Search" };
    const kinds = [1, 2, 3].map((k) => ({ kind: "search", q, k, group: "Search" }));
    if (!ranked.length || ranked[0].a && match(q, ranked[0].a) < 80) return [search, ...ranked, ...kinds];
    return [ranked[0], search, ...ranked.slice(1), ...kinds];
  }

  // ---------- render ----------
  function row(it, i) {
    const on = i === sel ? " on" : "";
    if (it.kind === "search") return `<div class="it${on}" data-i="${i}"><span class="ic">${icon("search")}</span><span class="tx"><b>${it.k ? `Search ${KIND[it.k]} for` : "Search YouTube for"} “${esc(els.q.value.trim())}”</b></span><span class="rt">${it.k ? "" : "<kbd>↵</kbd>"}</span></div>`;
    const a = it.a, b = it.kind === "bind" ? C.binding(a.id) : a.run && C.get(a.id) ? C.binding(a.id) : "";
    if (it.kind === "bind") {
      const recNow = rec && rec.id === a.id;
      const right = recNow ? `<span class="rec">${rec.first ? kbd(rec.first) + `<i class="then">then…</i>` : "Press keys…"}</span>`
        : b ? `${C.isCustom(a.id) ? `<i class="dot" title="Custom"></i>` : ""}${kbd(b)}` : `<span class="none">Not set</span>`;
      return `<div class="it${on}${recNow ? " recording" : ""}" data-i="${i}"><span class="ic">${icon(a.icon)}</span><span class="tx"><b>${esc(a.title)}</b><small>${esc(a.section)}${a.scope === "watch" ? "  ·  watch page" : a.scope === "home" ? "  ·  YouWatch home" : ""}</small></span><span class="rt">${right}</span></div>`;
    }
    return `<div class="it${on}" data-i="${i}"><span class="ic">${icon(a.icon)}</span><span class="tx"><b>${esc(a.title)}</b>${a.sub ? `<small>${esc(a.sub)}</small>` : ""}</span><span class="rt">${b ? kbd(b) : ""}</span></div>`;
  }
  function render() {
    items = build(els.q.value);
    if (sel >= items.length) sel = Math.max(0, items.length - 1);
    let html = "", last = null;
    const q = els.q.value.trim();
    items.forEach((it, i) => {
      const g = mode === "keys" ? (q ? null : it.a.section) : q ? null : it.group;
      if (g && g !== last) { html += `<div class="gh">${esc(g)}</div>`; last = g; }
      html += row(it, i);
    });
    els.list.innerHTML = html || `<div class="empty">Nothing matches. Press ↵ to search YouTube instead.</div>`;
    els.title.hidden = mode !== "keys";
    els.q.placeholder = mode === "keys" ? "Find an action to give it a shortcut" : "Type a command, or search YouTube";
    els.foot.innerHTML = mode === "keys"
      ? `<span><kbd>↵</kbd> Record keys</span><span><kbd>⌫</kbd> Remove</span><span><kbd>${C.MAC ? "⌥" : "Alt"}</kbd><kbd>⌫</kbd> Default</span><button class="lnk" data-act="reset">Reset all</button><span class="sp"></span><span><kbd>esc</kbd> Back</span>`
      : `<span><kbd>↵</kbd> Run</span><span><kbd>${MOD}</kbd><kbd>↵</kbd> Set shortcut</span><span class="sp"></span><button class="lnk" data-act="keys">${icon("keyboard", 14)} Shortcuts</button>`;
    scroll();
  }
  function scroll() {
    const el = els.list.querySelector(".it.on");
    if (el) el.scrollIntoView({ block: "nearest" });
  }
  function move(d) {
    if (!items.length) return;
    sel = (sel + d + items.length) % items.length;
    els.list.querySelectorAll(".it").forEach((e) => e.classList.toggle("on", Number(e.dataset.i) === sel));
    scroll();
  }
  function msg(text, warn) {
    els.msg.textContent = text; els.msg.className = "msg show" + (warn ? " warn" : "");
    clearTimeout(msg.t); msg.t = setTimeout(() => (els.msg.className = "msg"), 2600);
  }

  // ---------- actions ----------
  async function exec(i = sel) {
    const it = items[i];
    if (!it) { const q = els.q.value.trim(); if (q) { close(); C.run(C.get("nav.search") && C.available(C.get("nav.search")) ? "nav.search" : "nav.search.any", { q }); } return; }
    if (it.kind === "bind") return startRec(it.a.id);
    if (it.kind === "search") { close(); return C.run(C.available(C.get("nav.search")) ? "nav.search" : "nav.search.any", { q: it.q, k: it.k }); }
    const a = it.a;
    close();
    if (C.get(a.id)) return C.run(a.id);
    try { await a.run(); } catch (e) { try { YW.err && YW.err.report(e, { src: "palette", ctx: a.id }); } catch (_) {} }
  }
  function startRec(id) { rec = { id, first: null }; render(); }
  async function finishRec(b) {
    const id = rec.id; rec = null;
    const r = await C.setBinding(id, b);
    render();
    if (!r.ok) return msg(r.error, true);
    const t = C.get(id).title;
    msg(r.took ? `${t}: ${C.pretty(b).join(" ")}. Removed it from “${r.took.title}”.` : b ? `${t}: ${C.pretty(b).join(" ")}` : `${t}: no shortcut`);
  }

  function onKey(e) {
    if (!open) return;
    const inside = e.composedPath().includes(host);
    // While open, nothing behind the palette (YouTube, watch.js, YouWatch) hears a key.
    e.stopImmediatePropagation();
    if (e.type !== "keydown") return;
    if (rec) {
      e.preventDefault();
      if (e.key === "Escape") { rec = null; return render(); }
      if (!rec.first && (e.key === "Backspace" || e.key === "Delete") && !e.altKey) return finishRec("");
      const c = C.combo(e);
      if (!c) return;
      if (!rec.first && c === "g") { rec.first = "g"; return render(); }
      return finishRec(rec.first ? rec.first + " " + c : c);
    }
    const c = C.combo(e);
    if (e.key === "Escape") { e.preventDefault(); if (mode === "keys" && !els.q.value) { mode = "run"; sel = 0; return render(); } if (els.q.value) { els.q.value = ""; sel = 0; return render(); } return close(); }
    if (c === "Mod+k") { e.preventDefault(); return close(); }
    if (e.key === "ArrowDown" || c === "Ctrl+n") { e.preventDefault(); return move(1); }
    if (e.key === "ArrowUp" || c === "Ctrl+p") { e.preventDefault(); return move(-1); }
    if (c === "Mod+Enter") { e.preventDefault(); const it = items[sel]; if (it && it.a && C.get(it.a.id)) { mode = "keys"; els.q.value = ""; render(); sel = items.findIndex((x) => x.a.id === it.a.id); startRec(it.a.id); } return; }
    if (e.key === "Enter") { e.preventDefault(); return exec(); }
    if (mode === "keys" && !els.q.value && (e.key === "Backspace" || e.key === "Delete")) {
      e.preventDefault(); const it = items[sel]; if (!it) return;
      if (e.altKey) return C.reset(it.a.id).then(() => { render(); msg(`${it.a.title}: back to default`); });
      rec = { id: it.a.id }; return finishRec("");
    }
    if (!inside && e.key.length === 1 && !e.metaKey && !e.ctrlKey) els.q.focus();
  }

  // ---------- mount ----------
  function mount() {
    if (host) return;
    YW.ui.injectFonts();
    host = document.createElement("div");
    host.id = "youwatch-palette";
    R = host.attachShadow({ mode: "open" });
    R.innerHTML = `<style>${CSS}</style>
      <div class="scrim"></div>
      <div class="pal" role="dialog" aria-label="Command palette">
        <div class="title" hidden><button class="back" data-act="back">${icon("back", 15)}</button><b>Keyboard shortcuts</b><span>Bare keys work on the YouWatch home. On the watch page use ${MOD}, ${C.MAC ? "⌥" : "Alt"} or a G sequence, so YouTube's player keys stay free.</span></div>
        <div class="bar">${icon("search", 19)}<input id="q" autocomplete="off" spellcheck="false"><kbd>esc</kbd></div>
        <div class="list" role="listbox"></div>
        <div class="msg"></div>
        <div class="foot"></div>
      </div>
      <div class="toast"></div>`;
    els = { pal: R.querySelector(".pal"), q: R.getElementById("q"), list: R.querySelector(".list"), foot: R.querySelector(".foot"), msg: R.querySelector(".msg"), title: R.querySelector(".title"), scrim: R.querySelector(".scrim"), toast: R.querySelector(".toast") };
    els.q.addEventListener("input", () => { sel = 0; render(); });
    els.scrim.addEventListener("mousedown", () => close());
    els.list.addEventListener("mousemove", (e) => { const it = e.target.closest(".it"); if (it && Number(it.dataset.i) !== sel) { sel = Number(it.dataset.i); els.list.querySelectorAll(".it").forEach((x) => x.classList.toggle("on", x === it)); } });
    els.list.addEventListener("click", (e) => { const it = e.target.closest(".it"); if (it) exec(Number(it.dataset.i)); });
    R.addEventListener("click", (e) => {
      const t = e.target.closest("[data-act]"); if (!t) return;
      if (t.dataset.act === "keys") { mode = "keys"; els.q.value = ""; sel = 0; render(); els.q.focus(); }
      if (t.dataset.act === "back") { mode = "run"; rec = null; els.q.value = ""; sel = 0; render(); els.q.focus(); }
      if (t.dataset.act === "reset" && confirm("Put every shortcut back to its default?")) C.reset().then(() => { render(); msg("All shortcuts back to default"); });
    });
    ["keydown", "keypress", "keyup"].forEach((t) => window.addEventListener(t, onKey, true));
    C.onChange(() => open && render());
  }
  function place() {
    const parent = document.fullscreenElement || document.documentElement;
    if (host.parentNode !== parent) parent.appendChild(host);
  }

  async function show(m = "run") {
    mount(); place();
    mode = m; rec = null; sel = 0; els.q.value = "";
    if (!open) prevFocus = document.activeElement;
    open = true;
    host.classList.add("open");
    render();
    els.q.focus();
    await loadExtra();
    if (open && els.q.value) render();
  }
  function close() {
    if (!open) return;
    open = false; rec = null;
    els.q.blur(); // otherwise the hidden input keeps focus and every bare shortcut looks like typing
    host.classList.remove("open");
    try { prevFocus && prevFocus.focus && prevFocus.focus({ preventScroll: true }); } catch (e) {}
  }
  function toast(m) {
    mount(); place();
    els.toast.textContent = m; els.toast.classList.add("show");
    clearTimeout(toast.t); toast.t = setTimeout(() => els.toast.classList.remove("show"), 2200);
  }

  const CSS = `
:host { all: initial; position: fixed; inset: 0; z-index: 2147483600; pointer-events: none; font-family: var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: #F5F5F7; -webkit-font-smoothing: antialiased; }
* { box-sizing: border-box; margin: 0; padding: 0; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
.scrim { position: absolute; inset: 0; background: rgba(0,0,0,.38); opacity: 0; transition: opacity .16s; }
.pal { position: absolute; left: 50%; top: 14vh; width: min(680px, calc(100vw - 32px)); max-height: min(620px, 74vh);
  display: flex; flex-direction: column; border-radius: 30px; overflow: hidden;
  background: rgba(30,28,26,.74); backdrop-filter: blur(60px) saturate(170%); -webkit-backdrop-filter: blur(60px) saturate(170%);
  border: 1px solid rgba(255,255,255,.18); box-shadow: inset 0 1.5px 0 rgba(255,255,255,.22), 0 40px 120px rgba(0,0,0,.55), 0 0 0 .5px rgba(0,0,0,.4);
  opacity: 0; transform: translate(-50%, -6px) scale(.985); transition: opacity .16s, transform .2s cubic-bezier(.2,.9,.3,1.2); }
:host(.open) { pointer-events: auto; }
:host(.open) .scrim { opacity: 1; }
:host(.open) .pal { opacity: 1; transform: translate(-50%, 0) scale(1); }
.title { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; align-items: center; padding: 20px 22px 4px; }
.title[hidden] { display: none; }
.title b { font-size: 17px; font-weight: 600; letter-spacing: -.3px; }
.title span { grid-column: 2; font-size: 12.5px; color: rgba(245,245,247,.5); line-height: 1.4; }
.back { grid-row: span 2; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.14); color: rgba(245,245,247,.8); }
.back:hover { background: rgba(255,255,255,.18); }
.bar { display: flex; align-items: center; gap: 14px; height: 64px; padding: 0 22px; border-bottom: 1px solid rgba(255,255,255,.08); color: rgba(245,245,247,.55); flex-shrink: 0; }
.bar input { flex: 1; height: 100%; background: none; border: 0; outline: 0; font: inherit; font-size: 18px; letter-spacing: -.2px; color: #F5F5F7; caret-color: #FF0033; }
.bar input::placeholder { color: rgba(245,245,247,.42); }
.list { overflow-y: auto; padding: 8px; scrollbar-width: none; min-height: 0; }
.gh { font-size: 11.5px; font-weight: 600; letter-spacing: 1.1px; text-transform: uppercase; color: rgba(245,245,247,.42); padding: 14px 14px 6px; }
.gh:first-child { padding-top: 6px; }
.it { display: flex; align-items: center; gap: 13px; min-height: 48px; padding: 7px 12px; border-radius: 14px; cursor: pointer; }
.it.on { background: rgba(255,255,255,.12); box-shadow: inset 0 1px 0 rgba(255,255,255,.10); }
.ic { width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; flex-shrink: 0; background: rgba(255,255,255,.07); color: rgba(245,245,247,.82); }
.it.on .ic { background: rgba(255,255,255,.16); color: #fff; }
.tx { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.tx b { font-size: 15px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx small { font-size: 12.5px; color: rgba(245,245,247,.48); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rt { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
kbd { min-width: 22px; height: 22px; padding: 0 6px; border-radius: 7px; display: inline-grid; place-items: center; font: 500 12px/1 var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: rgba(245,245,247,.78); background: rgba(255,255,255,.09); border: 1px solid rgba(255,255,255,.12); border-bottom-width: 1.5px; }
.then { font-style: normal; font-size: 11.5px; color: rgba(245,245,247,.42); padding: 0 2px; }
.none { font-size: 12.5px; color: rgba(245,245,247,.35); }
.dot { width: 6px; height: 6px; border-radius: 50%; background: #46D369; margin-right: 4px; }
.recording { background: rgba(255,0,51,.14) !important; box-shadow: inset 0 0 0 1px rgba(255,0,51,.45) !important; }
.rec { font-size: 13px; font-weight: 500; color: #fff; display: flex; align-items: center; gap: 4px; animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .55; } }
.empty { padding: 28px 16px; text-align: center; color: rgba(245,245,247,.5); font-size: 14px; }
.msg { max-height: 0; overflow: hidden; padding: 0 22px; font-size: 13px; color: rgba(245,245,247,.82); transition: max-height .2s, padding .2s; flex-shrink: 0; }
.msg.show { max-height: 60px; padding: 10px 22px; border-top: 1px solid rgba(255,255,255,.08); }
.msg.warn { color: #E8A87C; }
.foot { display: flex; align-items: center; gap: 16px; height: 46px; padding: 0 18px 0 22px; border-top: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.025); font-size: 12.5px; color: rgba(245,245,247,.5); flex-shrink: 0; }
.foot span { display: flex; align-items: center; gap: 4px; }
.foot kbd { height: 20px; min-width: 20px; font-size: 11px; }
.foot .sp { flex: 1; }
.lnk { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border-radius: 999px; font-size: 12.5px; color: rgba(245,245,247,.75); background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); }
.lnk:hover { background: rgba(255,255,255,.16); color: #fff; }
.toast { position: absolute; left: 50%; bottom: 28px; transform: translate(-50%, 10px); padding: 12px 20px; border-radius: 999px; font-size: 14px; font-weight: 500;
  background: rgba(30,28,26,.85); border: 1px solid rgba(255,255,255,.22); backdrop-filter: blur(30px); -webkit-backdrop-filter: blur(30px); box-shadow: 0 20px 60px rgba(0,0,0,.4);
  opacity: 0; transition: opacity .2s, transform .2s; pointer-events: none; }
.toast.show { opacity: 1; transform: translate(-50%, 0); }
@media (max-width: 560px) { .pal { top: 16px; } .foot span:not(.sp) { display: none; } }
@media (prefers-reduced-motion: reduce) { .pal, .scrim, .toast { transition: none; } .rec { animation: none; } }
`;

  YW.palette = { open: show, close, toggle: () => (open ? close() : show()), isOpen: () => open, toast };
})();
