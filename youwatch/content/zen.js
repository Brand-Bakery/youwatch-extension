// Zen mode: everything on the page goes away except one search field.
// Z toggles it (Cmd+K: "Zen mode"), Esc leaves it, a search leaves it and opens the results.
// The state is kept in settings.zen, so a reload or a new YouTube tab opens straight into Zen.
// early.js adds html.yw-zen at document_start on browse pages (never on /watch), and early.css hides
// the page under it, so there is no flash of the feed. On a watch page Zen pauses the video and
// plays it again on exit, if Zen was the one that paused it.
// Perf: one static layer (the backdrop image, blurred once) and a glass field. No timers, no observers.
window.YW = window.YW || {};
(() => {
  const html = document.documentElement;
  const report = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "zen", ctx }); } catch (_) {} };
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    .z { position: fixed; inset: 0; z-index: 2147483500; display: grid; justify-items: center; align-content: start;
      padding-top: 34vh; background: #0A0A0B; overflow: hidden; color: #F5F5F7; -webkit-font-smoothing: antialiased;
      font-family: var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); animation: zin .28s ease-out; }
    .bg { position: absolute; inset: -90px; background: var(--yw-bg, none) center / cover no-repeat; filter: blur(60px) brightness(.34) saturate(1.2); pointer-events: none; }
    .vig { position: absolute; inset: 0; background: radial-gradient(120% 90% at 50% 40%, transparent 30%, rgba(0,0,0,.55)); pointer-events: none; }
    .box { position: relative; width: min(680px, calc(100vw - 48px)); animation: up .36s cubic-bezier(.22,.9,.24,1); }
    .field { display: flex; align-items: center; gap: 14px; height: 64px; padding: 0 24px; border-radius: 999px; color: rgba(245,245,247,.6);
      background: rgba(28,26,24,.55); backdrop-filter: blur(40px) saturate(160%); -webkit-backdrop-filter: blur(40px) saturate(160%);
      border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.16), 0 30px 90px rgba(0,0,0,.45); transition: border-color .15s, background .15s; }
    .field:focus-within { border-color: rgba(255,255,255,.3); background: rgba(34,32,30,.62); }
    .field svg { flex: none; }
    input { flex: 1; min-width: 0; background: none; border: 0; outline: 0; color: #fff; caret-color: #fff; font-family: inherit; font-size: 21px; font-weight: 500; letter-spacing: -.2px; }
    input::placeholder { color: rgba(245,245,247,.42); opacity: 1; }
    input::-webkit-search-cancel-button { display: none; }
    .suggest { position: absolute; top: 74px; left: 0; right: 0; padding: 8px; border-radius: 30px; display: flex; flex-direction: column;
      background: rgba(28,26,24,.72); backdrop-filter: blur(40px) saturate(160%); -webkit-backdrop-filter: blur(40px) saturate(160%);
      border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.16), 0 30px 80px rgba(0,0,0,.45); animation: sug .18s ease-out; }
    .suggest[hidden] { display: none; }
    .sg { display: flex; align-items: center; gap: 14px; height: 50px; padding: 0 20px; border: 0; border-radius: 22px; background: none; cursor: pointer;
      font: inherit; font-size: 18px; color: rgba(245,245,247,.62); text-align: left; transition: background .14s ease; }
    .sg svg { opacity: .55; flex: none; }
    .sg b { color: #fff; font-weight: 600; }
    .sg.on { background: rgba(255,255,255,.11); }
    .z.out { animation: zout .18s ease-in forwards; }
    @keyframes zin { from { opacity: 0; } }
    @keyframes zout { to { opacity: 0; } }
    @keyframes up { from { opacity: 0; transform: translateY(12px) scale(.985); } }
    @keyframes sug { from { opacity: 0; transform: translateY(-6px); } }
    @media (prefers-reduced-motion: reduce) { .z, .box, .suggest, .z.out { animation: none; } }`;

  let host = null, input = null, pausedVid = null, onDocKey = null;
  const isOn = () => !!host;

  function save(on) {
    YW.store.update("settings", (s) => { s.zen = on; }).catch((e) => report(e, "save"));
  }

  function search(q) {
    exit();
    try {
      const root = document.getElementById("youwatch-root");
      if (location.pathname === "/" && root && root.isConnected && YW.app && YW.app.go) return YW.app.go("search", { q });
      location.href = "/results?search_query=" + encodeURIComponent(q);
    } catch (e) { report(e, "search"); }
  }

  function enter({ persist = true } = {}) {
    if (host) return;
    try {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      if (location.pathname === "/watch") {
        const v = document.querySelector("#movie_player video");
        if (v && !v.paused) { v.pause(); pausedVid = v; }
      }
      YW.ui && YW.ui.injectFonts && YW.ui.injectFonts();
      html.classList.add("yw-zen");
      host = document.createElement("div");
      host.id = "yw-zen";
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = `<style>${CSS}</style><div class="z" role="dialog" aria-label="Zen mode"><div class="bg"></div><div class="vig"></div>
        <div class="box"><label class="field">${YW.icon("search", 22)}<input type="search" placeholder="Search YouTube" autocomplete="off" spellcheck="false" aria-label="Search YouTube"></label>
        <div class="suggest" hidden></div></div></div>`;
      input = root.querySelector("input");
      const box = root.querySelector(".suggest");
      // Runs before YW.ui.suggest's own handler: Esc closes suggestions first, then clears the text, then leaves Zen.
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        if (!box.hidden) return;
        e.preventDefault();
        if (input.value) { input.value = ""; input.dispatchEvent(new Event("input")); } else exit();
      });
      YW.ui.suggest(input, box, search);
      // A click on the empty page keeps the field focused.
      root.querySelector(".z").addEventListener("mousedown", (e) => { if (!e.composedPath().some((n) => n.classList && n.classList.contains("box"))) { e.preventDefault(); input.focus(); } });
      html.appendChild(host);
      // Esc while the field is not focused. Document capture runs after the shortcuts sheet's window handler,
      // which stops Esc it uses, and before the palette's own field handler (isOpen() is still true then).
      onDocKey = (e) => {
        const t = e.composedPath()[0];
        if (e.key !== "Escape" || t === input) return;
        if (YW.palette && YW.palette.isOpen && YW.palette.isOpen()) return;
        if (document.getElementById("yw-keys") || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""))) return; // another sheet or field owns this Esc
        e.preventDefault(); e.stopPropagation(); exit();
      };
      document.addEventListener("keydown", onDocKey, true);
      requestAnimationFrame(() => input && input.focus());
      if (persist) save(true);
    } catch (e) { report(e, "enter"); exit(); }
  }

  function exit() {
    const h = host;
    host = null; input = null;
    if (onDocKey) { document.removeEventListener("keydown", onDocKey, true); onDocKey = null; }
    html.classList.remove("yw-zen");
    if (h) {
      save(false);
      const z = h.shadowRoot && h.shadowRoot.querySelector(".z");
      const gone = () => h.remove();
      if (z && !matchMedia("(prefers-reduced-motion: reduce)").matches) { z.classList.add("out"); setTimeout(gone, 190); } else gone();
    }
    if (pausedVid) { const v = pausedVid; pausedVid = null; if (v.isConnected && v.paused) v.play().catch(() => {}); }
  }

  const toggle = () => (isOn() ? exit() : enter());

  YW.commands && YW.commands.register({
    id: "zen.toggle", title: "Zen mode", section: "Features", icon: "leaf", key: "z",
    keywords: "zen focus calm minimal clean hide everything only search distraction free", run: toggle
  });

  // Settings > General.
  YW.settingsRows = YW.settingsRows || {};
  (YW.settingsRows.general = YW.settingsRows.general || []).push((el, st) => {
    el.insertAdjacentHTML("beforeend", `<div class="set-row"><div><b>Zen mode</b></div><button class="toggle ${st && st.zen ? "on" : ""}" data-zen></button></div>`);
    el.querySelector("[data-zen]").addEventListener("click", (e) => { e.stopPropagation(); enter(); });
  });

  // Booted into Zen: settings.zen on a browse page. early.js may still be waiting on storage, so read it here too.
  const boot = () => { if (!host && location.pathname !== "/watch") enter({ persist: false }); };
  if (html.classList.contains("yw-zen")) boot();
  else YW.store.get("settings").then((s) => { if (s && s.zen) boot(); }).catch((e) => report(e, "boot"));

  YW.zen = { enter, exit, toggle, isOn };
})();
