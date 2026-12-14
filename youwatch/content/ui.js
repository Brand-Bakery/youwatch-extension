// Shared pieces of the YouWatch UI (used on the home takeover and the watch page).
window.YW = window.YW || {};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
YW.ui = {
  async budget() {
    const s = await YW.store.get("settings");
    const extra = s.extra && s.extra.date === YW.today() ? s.extra.min : 0;
    const budget = s.budgetMin + extra;
    const used = Math.round((await YW.usedTodaySec()) / 60);
    return { budget, used, left: Math.max(0, budget - used) };
  },
  async sidebar(view, mood, cat) {
    const { icon, MOODS } = YW;
    const st = await YW.store.get("settings");
    const pins = (st.pinnedCats || []).filter((k) => YW.CATS && YW.CATS.find((c) => c.key === k));
    const { premium } = await chrome.storage.local.get("premium");
    const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const { account: acct } = await chrome.storage.local.get("account");
    if ((!acct || Date.now() - acct.at > 864e5) && YW.yt && YW.yt.account && !YW.ui._acctTried) { YW.ui._acctTried = true; YW.yt.account().then((a) => { if (a && YW.app && YW.app.renderSide) YW.app.renderSide(); }); }
    const C = 2 * Math.PI * 13;
    const nav = (on, act, ic, label, extra = "") => `<button class="nav ${on ? "on" : ""}" data-act="${act}" ${extra}>${icon(ic, 19)}<span>${label}</span></button>`;
    return `
      <div class="wordmark" data-act="home">${YW.brand(premium, 14)}</div>
      ${view === "search" ? "" : `<div class="side-search" data-act="search">${icon("search", 17)}<span>Search YouTube</span></div>`}
      ${nav(view === "home" && mood === "all", "home", "home", "Home")}
      ${YW.dash ? nav(view === "dash", "dash", "chart", "Dashboard") : ""}
      ${YW.discoverPage ? nav(view === "discover", "discover", "target", "Discover") : ""}
      ${YW.tabsPage ? nav(view === "tabs", "tabs", "grid", "Open tabs") : ""}
      ${st.brainrot ? "" : `<div class="group" style="margin-top:18px">Moods</div>
      ${MOODS.map((m) => nav(view === "home" && mood === m.key, "mood", m.icon, esc(m.label), `data-mood="${m.key}"`)).join("")}`}
      ${pins.length ? `<div class="group" style="margin-top:18px">Categories</div>
      ${pins.map((k) => nav(view === "cat" && cat === k, "cat", YW.cats.meta(k).icon, esc(k), `data-c="${esc(k)}"`)).join("")}` : ""}
      <div class="group" style="margin-top:18px">Library</div>
      ${nav(view === "shelves", "shelves", "film", "Shelves")}
      ${nav(view === "library", "library", "route", "Paths & saved")}
      ${nav(view === "notes", "notes", "note", "Notes")}
      ${YW.dash ? nav(view === "chats", "chats", "chat", "Chats") : ""}
      ${YW.subsPage ? nav(view === "subs", "subs", "tv", "Subscriptions") : ""}
      ${nav(view === "later", "later", "clock", "Watch later")}
      ${nav(view === "history", "history", "history", "History")}
      ${nav(view === "settings", "settings", "settings", "Settings")}
      <div class="spacer"></div>
      <button class="acct" data-act="acct" aria-haspopup="true">${acct && acct.photo ? `<img src="${esc(acct.photo)}" alt="" referrerpolicy="no-referrer">` : `<i class="acct-mono">${icon("user", 16)}</i>`}<span><b>${acct ? esc(acct.name) : "Account"}</b>${acct && acct.handle ? `<small>${esc(acct.handle)}</small>` : ""}</span>${icon("chevron", 14)}</button>`;
  },
  fmtTime(s) {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  },
  // Styles go in as text: a <link> to chrome-extension:// from youtube.com trips Chrome's "unsafe attempt" check.
  css() {
    // Fetched by the service worker: a page-side fetch of chrome-extension:// logs an "unsafe attempt" warning.
    if (!YW.ui._css) YW.ui._css = (async () => {
      for (let i = 0; i < 3; i++) {
        const css = await new Promise((res) => {
          try { chrome.runtime.sendMessage({ type: "css" }, (r) => { void chrome.runtime.lastError; res((r && r.css) || ""); }); } catch (e) { res(""); }
        });
        if (css) return css;
        await new Promise((r) => setTimeout(r, 400 * (i + 1))); // service worker still waking up
      }
      YW.ui._css = null; // try again next time instead of caching an empty stylesheet
      return "";
    })();
    return YW.ui._css;
  },
  styleInto(root, extra = "") {
    const st = document.createElement("style");
    root.prepend(st);
    return YW.ui.css().then((t) => { st.textContent = t + "\n" + extra; });
  },
  // Fonts are built from bytes (YW.asset, early.js), not @font-face url()s, so youtube.com never loads a
  // chrome-extension:// URL. FontFaces added to document.fonts reach every shadow root too.
  // Performance (Nov 3): only the fonts in use are loaded. Geist is the UI face, the picked app font follows
  // Settings (YW.applyFont asks for it), Anton is the display face of the YouWatch pages. Before, all seven files
  // (~190 KB, base64 through the service worker) were decoded on every youtube.com page load.
  injectFonts() {
    if (YW.ui._fonts) return;
    YW.ui._fonts = true;
    YW.ui.font("geist");
    if (document.documentElement.classList.contains("yw-takeover")) YW.ui.font("anton");
    YW.store.get("settings").then((x) => YW.applyFont(x.look && x.look.font));
  },
  FONT_FILES: {
    geist: [["YW Geist", "geist", { weight: "100 900" }]], inter: [["YW Inter", "inter", { weight: "100 900" }]],
    manrope: [["YW Manrope", "manrope", { weight: "200 800" }]], anton: [["YW Anton", "anton", {}]],
    plex: [["YW Plex", "plex-400", { weight: "400" }], ["YW Plex", "plex-500", { weight: "500" }], ["YW Plex", "plex-600", { weight: "600 700" }]]
  },
  font(key) {
    const ui = YW.ui, files = ui.FONT_FILES[key];
    if (!files || (ui._fontsIn = ui._fontsIn || new Set()).has(key)) return;
    ui._fontsIn.add(key);
    files.forEach(([family, file, d]) => {
      YW.asset(`fonts/${file}.woff2`)
        .then((b) => b.arrayBuffer())
        .then((buf) => { const f = new FontFace(family, buf, { display: "swap", ...d }); document.fonts.add(f); return f.load(); })
        .catch((e) => { ui._fontsIn.delete(key); YW.err && YW.err.report(e, { src: "content", ctx: "font " + file }); });
    });
  },
  // Live search suggestions, shared by the search page and the watch-page search.
  // One active row at a time (keyboard and mouse share it); the typed text never changes while
  // moving through rows, so nothing reflows. Enter or a click calls go(query).
  suggest(input, box, go) {
    const st = { list: [], on: -1, typed: "", seq: 0, timer: 0 };
    const rows = () => [...box.querySelectorAll(".sg")];
    const setOn = (i) => {
      st.on = i;
      rows().forEach((r, k) => { r.classList.toggle("on", k === i); r.setAttribute("aria-selected", k === i ? "true" : "false"); });
      if (i >= 0) input.setAttribute("aria-activedescendant", "sg" + i); else input.removeAttribute("aria-activedescendant");
    };
    const draw = () => {
      if (!st.list.length || !st.typed) { box.hidden = true; return; }
      const t = st.typed.toLowerCase();
      box.setAttribute("role", "listbox");
      box.innerHTML = st.list.map((q, i) => {
        const hit = q.toLowerCase().startsWith(t);
        const label = hit ? esc(q.slice(0, t.length)) + "<b>" + esc(q.slice(t.length)) + "</b>" : "<b>" + esc(q) + "</b>";
        return `<button class="sg" id="sg${i}" role="option" data-q="${esc(q)}" tabindex="-1">${YW.icon("search", 16)}<span>${label}</span></button>`;
      }).join("");
      rows().forEach((r, i) => {
        r.addEventListener("mouseenter", () => setOn(i));
        r.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); hide(); input.value = r.dataset.q; go(r.dataset.q); });
      });
      box.hidden = false; setOn(-1);
    };
    const hide = () => { st.seq++; box.hidden = true; };
    box.addEventListener("mouseleave", () => setOn(-1));
    input.addEventListener("input", () => {
      clearTimeout(st.timer);
      st.typed = input.value.trim(); st.on = -1;
      if (!st.typed) { st.list = []; box.hidden = true; return; }
      st.timer = setTimeout(async () => {
        const my = ++st.seq;
        const cfg = await YW.yt.config();
        chrome.runtime.sendMessage({ type: "suggest", q: st.typed, hl: cfg.hl, gl: (cfg.gl || "IN").toLowerCase() }, (r) => {
          if (chrome.runtime.lastError || my !== st.seq || !r || !r.ok) return;
          st.list = r.list; draw();
        });
      }, 110);
    });
    input.addEventListener("keydown", (e) => {
      const n = st.list.length && !box.hidden ? st.list.length : 0;
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) {
        e.preventDefault(); e.stopPropagation();
        const i = e.key === "ArrowDown" ? (st.on + 1 >= n ? -1 : st.on + 1) : (st.on < 0 ? n - 1 : st.on - 1);
        setOn(i);
        input.value = i >= 0 ? st.list[i] : st.typed;
        const len = input.value.length; input.setSelectionRange(len, len);
      } else if (e.key === "Escape" && !box.hidden) { e.stopPropagation(); box.hidden = true; input.value = st.typed; }
      else if (e.key === "Enter" && input.value.trim()) { e.preventDefault(); e.stopPropagation(); hide(); st.list = []; go(input.value.trim()); }
    });
    input.addEventListener("blur", () => setTimeout(() => { box.hidden = true; }, 120));
    input.addEventListener("focus", () => { if (st.list.length && input.value.trim()) { box.hidden = false; setOn(-1); } });
    return st;
  },
  // Keep YouTube's keyboard shortcuts (k, j, f, m...) from firing while typing in YouWatch inputs.
  shieldKeys(host) {
    ["keydown", "keypress", "keyup"].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));
  }
};

// YouWatch's own Dot play mark (06 Dot), size px square.
YW.dotMark = function (size) {
  const s = size || 18;
  return `<svg width="${s}" height="${s}" viewBox="22 22 84 84" aria-hidden="true"><g fill="#F4F2EE"><circle cx="36" cy="36" r="11.5" opacity=".34"/><circle cx="36" cy="64" r="11.5" opacity=".34"/><circle cx="36" cy="92" r="11.5" opacity=".34"/><circle cx="64" cy="50" r="11.5" opacity=".64"/><circle cx="64" cy="78" r="11.5" opacity=".64"/></g><circle cx="92" cy="64" r="11.5" fill="#F2B37E"/></svg>`;
};

// The wordmark. A build with YW_BUILD.cut.ytWordmark (the store build) shows YouWatch's own name and mark.
YW.brand = function (premium, size, cls) {
  size = size || 14; cls = cls || "logo";
  // @cut:ytWordmark start
  if (!(globalThis.YW_BUILD && YW_BUILD.cut && YW_BUILD.cut.ytWordmark)) {
    return cls === "logo"
      ? `<span class="logo">${YW.icon("play", size)}</span><span class="wm-t">YouTube${premium ? `<small class="prem">Premium</small>` : ""}</span>`
      : `<span class="${cls}">${YW.icon("play", size)}</span>YouTube`;
  }
  // @cut:ytWordmark end
  return `<span class="${cls}" style="background:none;width:auto;height:auto">${YW.dotMark(Math.round(size * 1.6))}</span>${cls === "logo" ? `<span class="wm-t">YouWatch</span>` : "YouWatch"}`;
};
