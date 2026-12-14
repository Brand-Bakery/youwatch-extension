// Cmd+/ (Mac) or Ctrl+/ (Windows, Linux) shows every YouWatch shortcut in a glass sheet.
window.YW = window.YW || {};
(() => {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const mod = mac ? "⌘" : "Ctrl";
  const GROUPS = [
    ["Everywhere", [[[mod, "/"], "Show this list"], [["/"], "Search"], [["H"], "Home"], [["Esc"], "Close a panel or sheet"]]],
    ["Home and library", [[["1–9"], "Switch mood"], [["Enter"], "Play the big card"], [["Shift", "R"], "Refresh the feed"], [["P"], "Paths & saved"], [["O"], "Notes"], [["W"], "Watch later"], [["Y"], "History"], [[","], "Settings"]]],
    ["Watch page", [[["I"], "About this video"], [["N"], "Notes drawer"], [["S"], "Save for later"], [["A"], "Add to path"], [["D"], "Mark as learned"], [["E"], "Speed menu"], [["Q"], "Quality menu"], [["Y"], "Copy link at this moment"], [["R"], "Room cinema on or off"], [["X"], "Lock controls in cinema"], [["U"], "Fill or ratio in fullscreen cinema"]]],
    ["Player (YouTube's own)", [[["K"], "Play or pause"], [["J"], "Back 10 seconds"], [["L"], "Forward 10 seconds"], [["←", "→"], "Back or forward 5 seconds"], [["M"], "Mute"], [["F"], "Fullscreen"], [["C"], "Captions"], [["Shift", ">"], "Faster"], [["Shift", "<"], "Slower"]]],
    ["Search", [[["↑", "↓"], "Move through suggestions"], [["Enter"], "Search"]]]
  ];
  const CSS = `
    :host { all: initial; }
    * { scrollbar-width: none; } *::-webkit-scrollbar { display: none; }
    .scrim { position: fixed; inset: 0; z-index: 2147483600; display: grid; place-items: center; background: rgba(0,0,0,.38);
      backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); animation: f .2s ease-out; }
    .sheet { width: min(760px, 92vw); max-height: 86vh; overflow: auto; padding: 28px 30px 30px; border-radius: 32px;
      background: rgba(28,26,24,.78); backdrop-filter: blur(50px) saturate(160%); -webkit-backdrop-filter: blur(50px) saturate(160%);
      border: 1px solid rgba(255,255,255,.18); box-shadow: 0 40px 120px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.16);
      font-family: var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: #F5F5F7; animation: up .28s cubic-bezier(.22,.9,.24,1); }
    .top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 18px; }
    h1 { font-size: 24px; font-weight: 600; letter-spacing: -.5px; margin: 0; }
    .hint { color: rgba(245,245,247,.5); font-size: 13px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 22px 30px; }
    h2 { font-size: 11.5px; font-weight: 600; letter-spacing: 1.2px; text-transform: uppercase; color: rgba(245,245,247,.5); margin: 0 0 8px; }
    .search { width: 100%; height: 42px; margin: 0 0 20px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(255,255,255,.16); background: rgba(255,255,255,.08); color: #fff; outline: none;
      font: 500 15px var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); }
    .search::placeholder { color: rgba(255,255,255,.45); }
    .search:focus { border-color: rgba(255,255,255,.32); background: rgba(255,255,255,.11); }
    [hidden] { display: none !important; }
    .krow { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 7px 0; border-bottom: 1px solid rgba(255,255,255,.06); font-size: 14px; }
    .keys { display: flex; gap: 5px; flex: none; }
    kbd { min-width: 28px; height: 28px; padding: 0 8px; border-radius: 9px; display: inline-grid; place-items: center; font: 600 13px var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif);
      background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); box-shadow: inset 0 -2px 0 rgba(0,0,0,.25); }
    @keyframes f { from { opacity: 0; } } @keyframes up { from { opacity: 0; transform: translateY(14px) scale(.98); } }
    @media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
    @media (prefers-reduced-motion: reduce) { .scrim, .sheet { animation: none; } }`;
  // With the command registry loaded, the sheet lists every registered command and its current key
  // (custom keys included). YouTube's own player keys stay as a fixed group.
  function groups() {
    const C = YW.commands;
    if (!C) return GROUPS;
    const by = new Map();
    for (const a of C.list({ all: true })) {
      if (a.hidden) continue;
      const b = C.binding(a.id); if (!b) continue;
      if (!by.has(a.section)) by.set(a.section, []);
      by.get(a.section).push([C.pretty(b), a.title]);
    }
    return [...by.entries(), GROUPS.find((g) => g[0].startsWith("Player"))];
  }
  // One list for the sheet and Settings › Shortcuts.
  const escH = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function listHTML() {
    return groups().map(([g, rows]) => `<div class="kgroup"><h2>${escH(g)}</h2>${rows.map(([k, d]) =>
      `<div class="krow" data-s="${escH((d + " " + k.join(" ") + " " + g).toLowerCase())}"><span>${escH(d)}</span><span class="keys">${k.map((x) => `<kbd>${escH(x)}</kbd>`).join("")}</span></div>`).join("")}</div>`).join("");
  }
  function filter(root, q) {
    const terms = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
    root.querySelectorAll(".krow").forEach((r) => { r.hidden = !terms.every((t) => r.dataset.s.includes(t)); });
    root.querySelectorAll(".kgroup").forEach((g) => { g.hidden = !g.querySelector(".krow:not([hidden])"); });
  }
  // Wires a search field to a list: filters as you type, Esc clears first. Keys never leak to YouTube or our shortcuts.
  function wireSearch(input, root, onEmptyEsc) {
    input.addEventListener("input", () => filter(root, input.value));
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); if (input.value) { input.value = ""; filter(root, ""); } else if (onEmptyEsc) onEmptyEsc(); }
    });
  }
  let host = null;
  function close() { host?.remove(); host = null; }
  function open() {
    if (host) return close();
    YW.ui?.injectFonts?.();
    host = document.createElement("div");
    host.id = "yw-keys";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style><div class="scrim"><div class="sheet" role="dialog" aria-label="Keyboard shortcuts">
      <div class="top"><h1>Keyboard shortcuts</h1></div>
      <input class="search" type="search" placeholder="Search" autocomplete="off" spellcheck="false">
      <div class="grid">${listHTML()}</div>
    </div></div>`;
    root.querySelector(".scrim").addEventListener("click", (e) => { if (e.target.classList.contains("scrim")) close(); });
    document.documentElement.appendChild(host);
    const inp = root.querySelector(".search");
    wireSearch(inp, root.querySelector(".grid"), close);
    setTimeout(() => inp.focus(), 30);
  }
  // Single-key actions. They press YouWatch's own buttons, so behaviour matches a click.
  // Never on top of YouTube's player keys (K J L F M C T, digits on the watch page, arrows, < >).
  const typing = (e) => e.composedPath().some((n) => n && (n.tagName === "INPUT" || n.tagName === "TEXTAREA" || n.isContentEditable));
  const shadow = (id) => document.getElementById(id)?.shadowRoot;
  const press = (root, sel) => { const el = root && root.querySelector(sel); if (el) { el.click(); return true; } return false; };
  function homeKey(e) {
    const R = shadow("youwatch-root"); if (!R) return false;
    if (R.querySelector(".sheet-open, .root.sheet-open")) return false;
    const k = e.key;
    if (/^[1-9]$/.test(k)) { const m = R.querySelectorAll('.side [data-act="mood"]')[Number(k) - 1]; if (m) { m.click(); return true; } return false; }
    if (k === "R" && e.shiftKey) return press(R, '[data-act="refresh"]');
    if (e.shiftKey) return false;
    const map = { "/": ".side-search", s: ".side-search", h: ".wordmark", p: '.side [data-act="library"]', o: '.side [data-act="notes"]', w: '.side [data-act="later"]', y: '.side [data-act="history"]', ",": '.side [data-act="settings"]' };
    if (map[k.toLowerCase()]) return press(R, map[k.toLowerCase()]);
    if (k === "Enter") return press(R, '.hero [data-act="play"]');
    return false;
  }
  function watchKey(e) {
    if (e.shiftKey) return false;
    const head = shadow("yw-head"), side = shadow("yw-side");
    const map = { s: [head, '[data-act="save"]'], a: [head, '[data-act="path"]'], d: [head, '[data-act="done"]'], e: [head, "#spd"], q: [head, "#qlt"], y: [head, '[data-act="share"]'], h: [side, '[data-act="home"]'], "/": [side, '[data-act="search"]'] };
    const hit = map[e.key.toLowerCase()];
    return hit ? press(hit[0], hit[1]) : false;
  }
  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === "/" || e.code === "Slash")) { e.preventDefault(); e.stopPropagation(); open(); return; }
    if (e.key === "Escape" && host) {
      if (e.composedPath()[0]?.classList?.contains("search")) return; // the field handles Esc: clear, then close
      e.stopPropagation(); close(); return;
    }
    if (YW.commands || host || e.metaKey || e.ctrlKey || e.altKey || typing(e)) return; // commands.js owns single keys
    const html = document.documentElement;
    const done = html.classList.contains("yw-takeover") ? homeKey(e) : html.classList.contains("yw-calm") ? watchKey(e) : false;
    if (done) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  YW.keys = { open, close, listHTML, filter, wireSearch };
})();
