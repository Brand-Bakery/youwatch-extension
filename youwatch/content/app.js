// YouWatch app: replaces the youtube.com home with mood homes, search, library and settings.
(function () {
  if (window.top !== window) return;
  const { store, yt, icon, MOODS } = YW;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const moodOf = (k) => MOODS.find((m) => m.key === k) || MOODS[0];

  let R = null;          // shadow root
  let els = {};          // key elements
  let mounted = false;
  const vids = new Map(); // id -> video, for save/path actions
  const cache = new Map();

  async function cached(key, fn, ttl = 5 * 60000) {
    const c = cache.get(key);
    if (c && Date.now() - c.t < ttl) return c.v;
    const v = await fn();
    cache.set(key, { t: Date.now(), v });
    return v;
  }

  // The home feed is frozen: it is stored and shown again on every visit until you press Refresh.
  async function frozen(key, fn) {
    const { feed = {} } = await chrome.storage.local.get("feed");
    if (feed[key] && !(Array.isArray(feed[key].v) && !feed[key].v.length)) return feed[key].v;
    const v = await fn();
    if (Array.isArray(v) && !v.length) return v; // an empty answer (signed out, hiccup) is never frozen for the day
    feedWrites = feedWrites.then(async () => {
      const cur = (await chrome.storage.local.get("feed")).feed || {};
      cur[key] = { t: Date.now(), v };
      if (!cur._pickedAt) cur._pickedAt = Date.now();
      await chrome.storage.local.set({ feed: cur });
    });
    await feedWrites;
    return v;
  }
  let feedWrites = Promise.resolve();
  async function refreshInfo() {
    const settings = await store.get("settings");
    const limit = settings.refreshLimit ?? 0; // 0 = unlimited
    const { refreshes } = await chrome.storage.local.get("refreshes");
    const used = refreshes && refreshes.date === YW.today() ? refreshes.n : 0;
    const { feed = {} } = await chrome.storage.local.get("feed");
    return { limit, used, left: limit ? Math.max(0, limit - used) : Infinity, pickedAt: feed._pickedAt || Date.now() };
  }
  function ago(t) {
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    const h = Math.round(m / 60);
    return h < 24 ? h + " h ago" : Math.round(h / 24) + " d ago";
  }

  function shouldTakeOver() { return (location.pathname === "/" || location.pathname === "/results" || !!(YW.chanPage && YW.chanPage.match(location.pathname))) && document.documentElement.classList.contains("yw-takeover"); }

  // ---------------- mount ----------------
  const injectFonts = () => YW.ui.injectFonts();

  async function mount() {
    if (mounted) return;
    mounted = true;
    injectFonts();
    // Stop any YouTube media that might be playing behind the takeover.
    document.querySelectorAll("video").forEach((v) => { try { v.pause(); } catch (e) {} });
    const host = document.createElement("div");
    host.id = "youwatch-root";
    document.documentElement.appendChild(host);
    R = host.attachShadow({ mode: "open" });
    YW.ui.shieldKeys(host);
    R.innerHTML = `
      <div class="root" style="opacity:0;transition:opacity .25s">
        <img class="bg" alt="">
        <div class="dim"></div>
        <i class="wrz tl"></i><i class="wrz tr"></i><i class="wrz bl"></i><i class="wrz br"></i><div class="window"><div class="tr-dock"><span class="tr-rf"></span><div class="tr-budget"></div></div><nav class="tn"></nav><div class="scrim" data-act="drawer-close"></div><aside class="side"></aside><main class="main"></main></div>
        <div class="layer"></div>
      </div>`;
    els = { root: R.querySelector(".root"), bg: R.querySelector(".bg"), side: R.querySelector(".side"), main: R.querySelector(".main"), layer: R.querySelector(".layer"), tn: R.querySelector(".tn") };
    R.addEventListener("pointerdown", (e) => { const am = R.querySelector(".acct-menu"); if (am && !e.composedPath().some((n) => n.classList && (n.classList.contains("acct-menu") || n.classList.contains("acct")))) am.remove(); });
    R.addEventListener("pointerdown", (e) => { const dd = R.querySelector(".tn-dd:not([hidden])"); if (dd && !e.composedPath().some((n) => n.classList && (n.classList.contains("tn-dd") || n.classList.contains("tn-moods")))) closeMoods(); });
    window.addEventListener("resize", () => placePill(false));
    document.fonts && document.fonts.ready.then(() => placePill(false));
    new ResizeObserver(() => placePill(false)).observe(els.tn);
    YW.ui.styleInto(R).then(() => { els.root.style.opacity = "1"; });
    setTimeout(() => { els.root.style.opacity = "1"; }, 800);
    R.addEventListener("click", onClick);
    new MutationObserver(markSavedSoon).observe(R, { childList: true, subtree: true });
    wireFloatResize();
    R.addEventListener("keydown", onKey);
    // Left/Right page the Home banner (no player on Home, so no clash). Ignored while typing.
    window.addEventListener("keydown", (e) => {
      if (!document.getElementById("youwatch-root")) return;
      if (e.defaultPrevented) return;
      if (e.key === "Escape" && (els.root.classList.contains("drawer") || R.querySelector(".tn-dd:not([hidden])"))) { e.preventDefault(); closeDrawer(); closeMoods(); return; }
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.metaKey && !e.ctrlKey && !e.altKey && R.querySelector(".lead.banner .bn") && leadState.pool.length > 1) {
      const tag = (e.composedPath()[0]?.tagName || "").toLowerCase();
      if (tag !== "input" && tag !== "textarea" && !document.getElementById("youwatch-palette")?.shadowRoot?.activeElement) {
        e.preventDefault(); const d = e.key === "ArrowRight" ? 1 : -1; leadState.page += d; renderLead(d);
      }
    }
    });
    window.addEventListener("popstate", () => mounted && route());
    chrome.storage.onChanged.addListener((ch) => { if (ch.usage || ch.settings) { renderSide(); renderNav(); } });

    await YW.pruneSaves();
    await route();
    const session = await store.get("session");
    if (!YW.sessionActive(session)) openSheet();
  }

  // ---------------- routing ----------------
  function params() { return new URLSearchParams(location.search); }
  // Floating window: drag a corner to resize. The window stays centred, so width and height follow
  // twice the pointer's distance from the centre. Handles show only near a corner.
  const FMIN_W = 760, FMIN_H = 520;
  function clampFloat(w, h) {
    return [Math.round(Math.max(FMIN_W, Math.min(window.innerWidth - 24, w))), Math.round(Math.max(FMIN_H, Math.min(window.innerHeight - 24, h)))];
  }
  function applyFloatSize(look) {
    const win = els.root && els.root.querySelector(".window"); if (!win) return;
    if (look.layout === "floating" && look.floatW && look.floatH) {
      const [w, h] = clampFloat(look.floatW, look.floatH);
      els.root.style.setProperty("--fw", w + "px"); els.root.style.setProperty("--fh", h + "px");
    } else { els.root.style.removeProperty("--fw"); els.root.style.removeProperty("--fh"); }
  }
  function wireFloatResize() {
    const win = els.root.querySelector(".window");
    let nearT = 0;
    els.root.addEventListener("pointermove", (e) => {
      if (!els.root.classList.contains("floating") || els.root.classList.contains("fl-drag")) return;
      const r = win.getBoundingClientRect();
      const near = (Math.abs(e.clientX - r.left) < 56 || Math.abs(e.clientX - r.right) < 56) && (Math.abs(e.clientY - r.top) < 56 || Math.abs(e.clientY - r.bottom) < 56);
      els.root.querySelectorAll(".wrz").forEach((h) => {
        const hr = h.getBoundingClientRect();
        h.classList.toggle("near", near && Math.hypot(e.clientX - (hr.left + hr.width / 2), e.clientY - (hr.top + hr.height / 2)) < 80);
      });
      clearTimeout(nearT); nearT = setTimeout(() => els.root.querySelectorAll(".wrz.near").forEach((h) => h.classList.remove("near")), 1200);
    });
    els.root.querySelectorAll(".wrz").forEach((h) => {
      h.addEventListener("dblclick", async (e) => {
        e.preventDefault(); e.stopPropagation();
        await store.update("settings", (s) => { delete s.look.floatW; delete s.look.floatH; });
        applyFloatSize({ layout: "floating" });
      });
      h.addEventListener("pointerdown", (e) => {
        if (!els.root.classList.contains("floating")) return;
        e.preventDefault(); e.stopPropagation();
        const r = win.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const dx0 = Math.abs(e.clientX - cx) || 1, dy0 = Math.abs(e.clientY - cy) || 1, w0 = r.width, h0 = r.height;
        h.setPointerCapture(e.pointerId); h.classList.add("drag"); els.root.classList.add("fl-drag");
        let cur = [w0, h0];
        const move = (ev) => {
          cur = clampFloat(w0 * Math.abs(ev.clientX - cx) / dx0, h0 * Math.abs(ev.clientY - cy) / dy0);
          els.root.style.setProperty("--fw", cur[0] + "px"); els.root.style.setProperty("--fh", cur[1] + "px");
        };
        const up = () => {
          h.classList.remove("drag"); els.root.classList.remove("fl-drag"); h.removeEventListener("pointermove", move);
          store.update("settings", (s) => { s.look.floatW = cur[0]; s.look.floatH = cur[1]; });
          window.dispatchEvent(new Event("resize"));
        };
        h.addEventListener("pointermove", move);
        h.addEventListener("pointerup", up, { once: true }); h.addEventListener("pointercancel", up, { once: true });
      });
    });
  }

  // Support mail: only the extension version, browser and OS. No settings, keys, history or notes.
  function supportMail(kind) {
    const ua = navigator.userAgent, chromeV = (ua.match(/Chrome\/([\d.]+)/) || [])[1] || "unknown";
    const mac = ua.match(/Mac OS X ([\d_]+)/), winV = ua.match(/Windows NT ([\d.]+)/);
    const os = mac ? "macOS " + mac[1].replace(/_/g, ".") : winV ? "Windows " + winV[1] : /Linux/.test(ua) ? "Linux" : navigator.platform;
    const env = `YouWatch ${chrome.runtime.getManifest().version}\nChrome ${chromeV}\n${os}`;
    const [subject, body] = kind === "bug"
      ? [`YouWatch bug: `, `What happened:\n\n\nWhat you expected:\n\n\nSteps to reproduce:\n1. \n2. \n\nPage (Home, Watch, Library, Settings...):\n\n---\n${env}`]
      : kind === "feature" ? [`YouWatch feature request: `, `What you'd like:\n\n\nWhy it would help:\n\n\n---\n${env}`]
      : [`YouWatch: `, `\n\n\n---\n${env}`];
    return `mailto:support@brandbakery.tech?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  function go(view, extra = {}) {
    const p = new URLSearchParams({ yw: view, ...extra });
    history.pushState({}, "", "/?" + p.toString());
    route();
  }

  async function route() {
    const p = params();
    const view = YW.chanPage && YW.chanPage.match(location.pathname) ? "channel" : location.pathname === "/results" ? "search" : p.get("yw") || "home";
    const lastMood = await store.get("lastMood");
    // youtube.com lands on Home (every mood's channels). A mood is opened from the sidebar.
    const mood = p.get("mood") || "all";
    els.state = { view, mood };
    const look = (await store.get("settings")).look;
    els.root.classList.toggle("floating", look.layout === "floating");
    applyFloatSize(look);
    els.root.classList.toggle("topnav", look.nav === "top");
    closeDrawer();
    setBackdrop(YW.backdropFor(look, view === "home" && mood !== "all" ? mood : lastMood), look);
    renderSide();
    renderNav();
    const rf = els.root.querySelector(".tr-rf"); if (rf) rf.innerHTML = "";
    els.main.scrollTop = 0;
    if (view === "channel") return YW.chanPage.render(els.main);
    if (view === "search") return viewSearch(p.get("q") || p.get("search_query") || "", p);
    if (view === "notes") return viewNotes();
    if (view === "library") return viewLibrary();
    if (view === "later") return viewList("Watch later", "", () => yt.watchLater());
    if (view === "history") return viewList("History", "", () => yt.history());
    if (view === "settings") return viewSettings(p.get("tab") || mood);
    if (view === "shelves") return YW.shelves.render(els.main);
    if (view === "discover" && YW.discoverPage) return YW.discoverPage.render(els.main);
    if (view === "subs" && YW.subsPage) return YW.subsPage.render(els.main);
    if (view === "tabs" && YW.tabsPage) return YW.tabsPage.render(els.main);
    if (view === "dash" && YW.dash) return YW.dash.render(els.main);
    if (view === "chats" && YW.dash) return YW.dash.chats(els.main);
    if (view === "cat") return viewCat(p.get("c") || "Education");
    return viewHome(mood);
  }

  function setBackdrop(name, look) {
    els.bg.style.display = name === "plain" ? "none" : "";
    els.bg.dataset.want = name;
    if (name === "plain") return;
    YW.assetURL(`img/${name}.jpg`).then((src) => { // a blob: URL, see early.js
      if (els.bg.dataset.want === name && els.bg.getAttribute("src") !== src) els.bg.src = src;
    }, () => {});
  }

  // ---------------- sidebar ----------------
  async function renderSide() {
    if (!els.side) return;
    const { view, mood } = els.state || { view: "home", mood: "learn" };
    els.side.innerHTML = await YW.ui.sidebar(view, mood, params().get("c"));
    renderBudgetPill();
  }
  // Refresh is one quiet icon; when the feed was picked and how many refreshes remain show on hover.
  const rfBtn = (r) => `<button class="rf-btn" data-act="refresh" title="Refresh · picked ${ago(r.pickedAt)}${r.limit ? ` · ${r.left} left today` : ""}" aria-label="Refresh" ${r.left <= 0 ? "disabled" : ""}>${icon("refresh", 15)}</button>`;
  // Time left sits in the window's top right corner (the top bar shows its own).
  async function renderBudgetPill() {
    const el = els.root.querySelector(".tr-budget"); if (!el) return;
    if (els.root.classList.contains("topnav")) { el.innerHTML = ""; return; }
    const { budget, used, left } = await YW.ui.budget();
    const frac = Math.min(1, used / budget), C = 2 * Math.PI * 9;
    el.className = "tr-budget" + (left <= 0 ? " over" : "");
    el.removeAttribute("title");
    const ring = `<svg width="16" height="16" viewBox="0 0 22 22" style="transform:rotate(-90deg);flex:none"><circle cx="11" cy="11" r="9" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="3.5"/><circle cx="11" cy="11" r="9" fill="none" stroke="${left <= 0 ? "#E8A87C" : "#FF0033"}" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/></svg>`;
    // Hover opens the pill into a small card in place: same corner, grows left and down, so nothing beside it moves.
    const session = await store.get("session");
    const live = YW.sessionActive && YW.sessionActive(session);
    const m = live && (YW.MOODS || []).find((x) => x.key === session.mood);
    const goal = live && session.goal ? session.goal : "";
    el.innerHTML = `${ring}<b>${left}m</b>
      <div class="trb-card" aria-hidden="true">
        <div class="trb-top">${ring}<b>${left}m</b><span>left of ${budget}</span></div>
        ${goal ? `<div class="trb-goal">${esc(goal)}</div>` : ""}
        <div class="trb-row">${m ? `<span>${esc(m.label)}</span><i></i>` : ""}<span>${used}m watched</span></div>
        <div class="trb-bar"><i style="width:${Math.round(frac * 100)}%"></i></div>
      </div>`;
    el.setAttribute("aria-label", `${left} of ${budget} minutes left today, ${used} watched${goal ? ". Goal: " + goal : ""}`);
    requestAnimationFrame(() => el.style.setProperty("--pw", el.offsetWidth + "px"));
  }
  // Account menu from the sidebar footer: stock YouTube, the channel, the Google account.
  async function toggleAcct(btn) {
    const open = els.side.querySelector(".acct-menu");
    if (open) { open.remove(); return; }
    const { account: a } = await chrome.storage.local.get("account");
    const m = document.createElement("div");
    m.className = "acct-menu";
    const it = (href, ic, label, blank) => `<a class="acct-it" href="${esc(href)}"${blank ? ' target="_blank" rel="noopener"' : ""}>${icon(ic, 16)}<span>${label}</span></a>`;
    m.innerHTML = (a ? `<div class="acct-h">${a.photo ? `<img src="${esc(a.photo)}" alt="" referrerpolicy="no-referrer">` : ""}<div><b>${esc(a.name)}</b>${a.handle ? `<small>${esc(a.handle)}</small>` : ""}</div></div>` : "")
      + it("/?yw=off", "play", "Open YouTube")
      + (a && a.handle ? it("/" + a.handle, "user", "Your channel") : "")
      + it("https://myaccount.google.com/", "settings", "Google Account", true)
      + it("https://www.youtube.com/channel_switcher", "refresh", "Switch account");
    btn.after(m);
  }

  // ---------------- top nav (sidebar hidden) ----------------
  // Home, Moods (dropdown), Search (expands inline), Library, More (sidebar as an overlay drawer).
  const LIB_VIEWS = ["library", "shelves", "notes", "chats", "later", "history"];
  function navActive() {
    const { view, mood } = els.state || {};
    if (view === "search") return "search";
    if (view === "home") return mood && mood !== "all" ? "moods" : "home";
    if (LIB_VIEWS.includes(view)) return "library";
    return "more";
  }
  async function renderNav() {
    if (!els.tn) return;
    if (!els.root.classList.contains("topnav")) { els.tn.innerHTML = ""; return; }
    // Move the pill right away; the async rebuild below only refreshes labels and budget.
    const now = navActive();
    els.tn.querySelectorAll(".tn-tab").forEach((b) => b.classList.toggle("on", b.dataset.k === now));
    placePill(true);
    if (els.tn.querySelector(".tn-search.open")) return; // keep the field while typing
    const { view, mood } = els.state || {};
    const { premium } = await chrome.storage.local.get("premium");
    const { budget, used, left } = await YW.ui.budget();
    const frac = Math.min(1, used / budget), C = 2 * Math.PI * 9;
    const on = navActive();
    if (els.tn.querySelector(".tn-search.open")) return;
    const cur = MOODS.find((m) => m.key === mood);
    const tab = (k, act, ic, label, extra = "") => `<button class="tn-tab tn-${k} ${on === k ? "on" : ""}" data-k="${k}" data-act="${act}" ${extra}>${icon(ic, 17)}<span>${label}</span></button>`;
    els.tn.innerHTML = `
      <div class="wordmark tn-word" data-act="home">${YW.brand(premium, 13)}</div>
      <div class="tn-bar">
        <span class="tn-pill"></span>
        ${tab("home", "home", "home", "Home")}
        ${tab("moods", "tn-moods", cur ? cur.icon : "grid", cur && view === "home" ? esc(cur.label) : "Moods", 'aria-haspopup="true"')}
        <label class="tn-tab tn-search ${on === "search" ? "on" : ""}" data-k="search" data-act="tn-search">${icon("search", 17)}<span>Search</span><input type="search" placeholder="Search YouTube" autocomplete="off" spellcheck="false"></label>
        ${tab("library", "library", "route", "Library")}
        ${tab("more", "tn-more", "menu", "More")}
        <div class="tn-dd" hidden>${MOODS.map((m) => `<button class="tn-it ${view === "home" && mood === m.key ? "on" : ""}" data-act="mood" data-mood="${m.key}">${icon(m.icon, 17)}<span>${esc(m.label)}</span></button>`).join("")}</div>
        <div class="suggest tn-sug" hidden></div>
      </div>
      <div class="tn-budget ${left <= 0 ? "over" : ""}"><svg width="22" height="22" viewBox="0 0 22 22" style="transform:rotate(-90deg)"><circle cx="11" cy="11" r="9" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="3"/><circle cx="11" cy="11" r="9" fill="none" stroke="${left <= 0 ? "#E8A87C" : "#FF0033"}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/></svg><b>${left > 0 ? left + " min" : "Budget used"}</b></div>`;
    placePill(false);
    requestAnimationFrame(() => placePill(false));
  }
  function placePill(animate = true) {
    const bar = els.tn && els.tn.querySelector(".tn-bar"); if (!bar) return;
    const pill = bar.querySelector(".tn-pill");
    const t = bar.querySelector(".tn-search.open") || bar.querySelector(".tn-tab.on");
    if (!t) { pill.style.opacity = "0"; return; }
    if (!animate) pill.style.transition = "none";
    pill.style.opacity = "1"; pill.style.left = t.offsetLeft + "px"; pill.style.width = t.offsetWidth + "px";
    if (!animate) { pill.offsetWidth; pill.style.transition = ""; }
  }
  function closeMoods() { const dd = R && R.querySelector(".tn-dd"); if (dd && !dd.hidden) { dd.hidden = true; R.querySelector(".tn-moods")?.classList.remove("open"); } }
  function toggleMoods(btn) {
    const dd = R.querySelector(".tn-dd"); if (!dd) return;
    if (!dd.hidden) return closeMoods();
    dd.style.left = btn.offsetLeft + "px"; dd.hidden = false; btn.classList.add("open");
  }
  function openDrawer() { closeMoods(); els.root.classList.add("drawer"); }
  function closeDrawer() { els.root && els.root.classList.remove("drawer"); }
  function openNavSearch(lab) {
    if (lab.classList.contains("open")) return;
    closeMoods();
    const inp = lab.querySelector("input"), box = R.querySelector(".tn-sug");
    lab.classList.add("open");
    const pill = () => placePill(true);
    lab.addEventListener("transitionend", pill, { once: true }); pill();
    setTimeout(() => inp.focus(), 40);
    if (!inp._wired) {
      inp._wired = true;
      YW.ui.suggest(inp, box, (q) => { closeNavSearch(); go("search", { q }); });
      inp.addEventListener("keydown", (e) => { if (e.key === "Escape" && !inp.value) { e.preventDefault(); closeNavSearch(); } });
      inp.addEventListener("blur", () => setTimeout(() => { if (!inp.value.trim() && R.activeElement !== inp) closeNavSearch(); }, 150));
    }
  }
  function closeNavSearch() {
    const lab = R.querySelector(".tn-search.open"); if (!lab) return;
    const inp = lab.querySelector("input"); inp.value = ""; inp.blur();
    const box = R.querySelector(".tn-sug"); if (box) box.hidden = true;
    lab.classList.remove("open");
    lab.addEventListener("transitionend", () => placePill(true), { once: true }); placePill(true);
  }
  async function toggleTopNav() {
    const s = await store.update("settings", (st) => { st.look.nav = st.look.nav === "top" ? "side" : "top"; });
    await route(); toast(s.look.nav === "top" ? "Top bar on" : "Sidebar on");
  }

  async function budgetToday(settings) {
    settings = settings || (await store.get("settings"));
    const extra = settings.extra && settings.extra.date === YW.today() ? settings.extra.min : 0;
    return settings.budgetMin + extra;
  }

  // ---------------- building blocks ----------------
  function remember(list) { list.forEach((v) => vids.set(v.id, v)); return list; }
  function fmtMeta(v) { return [v.channel, v.views, v.age].filter(Boolean).map(esc).join("  ·  "); }

  function card(v, savedIds) {
    const on = savedIds && savedIds.has(v.id);
    return `<div class="card" data-act="focus" data-id="${esc(v.id)}">
      <div class="thumb"><img loading="lazy" src="${YW.thumb(v.id)}" alt="">
        ${v.duration ? `<span class="dur ${v.duration === "LIVE" ? "live" : ""}">${esc(v.duration)}</span>` : ""}
        ${v.progress ? `<div class="bar"><i style="width:${Math.round(v.progress * 100)}%"></i></div>` : ""}
        <button class="save ${on ? "on" : ""}" data-act="save" data-id="${esc(v.id)}" title="${on ? "Saved" : "Save for later"}">${icon(on ? "check" : "bookmark", 16)}</button>
        ${v.channel || v.channelId ? `<button class="hide-ch" data-act="hidech" data-cid="${esc(v.channelId || "")}" data-ch="${esc(v.channel || "")}" title="Hide ${esc(v.channel || "channel")}">${icon("x", 15)}</button>` : ""}
        <div class="cap"><div class="c-title">${esc(v.title)}</div><div class="c-meta">${fmtMeta(v)}</div></div>
      </div>
    </div>`;
  }

  // Rows are lines of three. A card expands inside its own line (60/20/20), so nothing reflows.
  function row(list, savedIds, cls = "") {
    const lines = [];
    for (let i = 0; i < list.length; i += 3) lines.push(`<div class="line">${list.slice(i, i + 3).map((v) => card(v, savedIds)).join("")}</div>`);
    return `<div class="row ${cls}">${lines.join("")}</div>`;
  }

  const cap = (t) => { t = String(t || ""); return t.charAt(0).toUpperCase() + t.slice(1); };
  function secH(title, note = "", act = "") {
    return `<div class="sec-h"><h2 ${act ? `data-act="${act}" style="cursor:pointer"` : ""}>${esc(cap(title))}${icon("chevron", 18)}</h2>${note ? `<span class="note">${note}</span>` : ""}</div>`;
  }

  function skeletonRow(n = 6) {
    const c = `<div class="card"><div class="thumb sk"></div></div>`;
    return `<div class="row">${Array.from({ length: Math.ceil(n / 3) }, () => `<div class="line">${c.repeat(3)}</div>`).join("")}</div>`;
  }

  // Three failed page loads within ten minutes hand this tab back to YouTube's own page.
  let failNoted = false;
  function noteFail() {
    if (failNoted || navigator.onLine === false) return;
    failNoted = true;
    try {
      const now = Date.now(), f = JSON.parse(sessionStorage.getItem("ywFail") || "null") || { n: 0, at: 0 };
      const n = now - f.at < 600000 ? f.n + 1 : 1;
      if (n >= 3) { sessionStorage.removeItem("ywFail"); location.href = "/?yw=off"; return; }
      sessionStorage.setItem("ywFail", JSON.stringify({ n, at: now }));
    } catch (e) { /* storage blocked */ }
  }
  function errBox(e) {
    noteFail();
    return `<div class="empty"><div><b>YouTube didn't answer.</b>${esc(e && e.message ? e.message : e)}</div><a class="btn-glass" href="/?yw=off">${icon("play", 16)} Open YouTube</a></div>`;
  }

  // YouWatch saves plus YouTube Watch later (YW.saved).
  async function savedSet() { return YW.saved ? YW.saved.ids() : new Set((await store.get("saves")).map((s) => s.v.id)); }

  // ---------------- home ----------------
  // Hero ranking stays inside the mood's own channel pool. Signals are local and simple:
  // how often you watch a channel, how far you get, how recently, and how fresh the upload is.
  function rankNew(list, hist, goal = "") {
    const key = (v) => v.channelId || v.channel;
    const stop = new Set(["the", "and", "for", "with", "from", "how", "what", "this", "that", "into", "your", "learn", "finish", "watch"]);
    const terms = String(goal).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 2 && !stop.has(t));
    const boost = (v) => { if (!terms.length) return 1; const t = (v.title || "").toLowerCase(); return 1 + 0.8 * terms.filter((x) => t.includes(x)).length; };
    const aff = new Map();
    hist.forEach((v, i) => { const k = key(v); if (!k) return; aff.set(k, (aff.get(k) || 0) + Math.pow(0.97, i) * (0.4 + (v.progress || 0.5))); });
    const seen = new Set(hist.map((v) => v.id));
    return list.filter((v) => !seen.has(v.id) && !(v.progress > 0.03))
      .map((v, i) => ({ v, s: (boost(v) * (1 + (aff.get(key(v)) || 0))) / (1 + i * 0.08) }))
      .sort((a, b) => b.s - a.s).map((x) => x.v);
  }
  // Rotation and rules live in feed.js: unseen picks first after every Refresh, hide rules applied everywhere.
  const homeFeedOn = (st) => st.homeFeed ?? !(st.topics || []).length;
  async function pickFresh(list, n) {
    if (!YW.feed) return list.slice(0, n);
    const out = (await YW.feed.fresh(list)).slice(0, n);
    YW.feed.mark(out);
    return out;
  }
  const allowed = (list, st, look) => YW.feed ? YW.feed.allow(list, st, look) : list;
  let leadState = { pool: [], page: 0, focus: 0 };

  async function viewHome(moodKey) {
    const all = moodKey === "all";
    const mood = all ? { key: "all", label: "Home", light: false } : moodOf(moodKey);
    const settings = await store.get("settings");
    if (YW.brainrot && YW.brainrot.on(settings)) { // Brain rot: YouTube's own feed, none of the focus layers
      const rinfo = await refreshInfo();
      const topnav = els.root.classList.contains("topnav");
      { const rf = els.root.querySelector(".tr-rf"); if (rf) rf.innerHTML = topnav ? "" : rfBtn(rinfo); }
      return YW.brainrot.home(els.main, { settings, head: topnav ? `<div class="refresh">${rfBtn(rinfo)}</div>` : "", alive: () => els.state.view === "home" && els.state.mood === moodKey });
    }
    YW.feed?.startRender();
    const cfg = all
      ? { channels: [...new Map(Object.values(settings.moods || {}).flatMap((m) => m.channels || []).map((c) => [c.id, c])).values()], seeds: [] }
      : settings.moods[mood.key] || { channels: [], seeds: [] };
    const ids = new Set(cfg.channels.map((c) => c.id));
    const names = new Set(cfg.channels.map((c) => c.name));
    const inMood = (v) => ids.size === 0 || ids.has(v.channelId) || names.has(v.channel);
    const session = await store.get("session");
    const goal = !all && YW.sessionActive(session) && session.goal && session.mood === mood.key ? session.goal : "";
    const rinfo = await refreshInfo();
    const yours = all ? "your" : `your ${mood.label}`;

    { const rf = els.root.querySelector(".tr-rf"); if (rf) rf.innerHTML = els.root.classList.contains("topnav") ? "" : rfBtn(rinfo); }
    els.main.innerHTML = `
      <div class="page-h"><div><h1>${goal ? esc(goal) : esc(mood.label)}</h1>
</div>
      ${els.root.classList.contains("topnav") ? `<div class="refresh">${rfBtn(rinfo)}</div>` : ""}</div>
      <div class="lead banner sk"></div>
      <div class="sec" id="s-going" hidden></div>
      <div class="sec" id="s-subs">${secH(`More from ${yours} channels`)}${skeletonRow()}</div>
      <div id="s-more"></div>`;

    const saved = await savedSet();
    const [hist, subs] = await Promise.allSettled([frozen("history", yt.history), frozen("subs", yt.subscriptions)]);
    const h = hist.status === "fulfilled" ? remember(hist.value) : [];
    const s = subs.status === "fulfilled" ? remember(subs.value) : [];
    if (els.state.view !== "home" || els.state.mood !== moodKey) return;

    const subsMood = await allowed(ids.size ? s.filter(inMood) : s, settings);
    if (els.state.view !== "home" || els.state.mood !== moodKey) return;
    const going = h.filter((v) => v.progress > 0.03 && v.progress < 0.95 && (all || (ids.size > 0 && inMood(v))));
    // Hero: only new uploads, best guess first, 12 max, paged three at a time.
    // Hero order: new from this mood's channels; then unwatched uploads from every channel you follow,
    // ranked by how often you watch that creator and by your goal; the YouTube-home fallback fills in below.
    const sGoal = YW.sessionActive(session) ? session.goal || "" : "";
    let pool = await pickFresh(rankNew(subsMood, h, sGoal), 12);
    if (!pool.length && s.length) pool = await pickFresh(rankNew(await allowed(s, settings), h, sGoal).filter((v) => ids.size === 0 || inMood(v) || !mood.light), 12);
    if (els.state.view !== "home" || els.state.mood !== moodKey) return;
    const heroWait = !pool.length && yt.signedIn();
    leadState = { pool, page: 0, focus: 0, signedOut: !yt.signedIn() };
    if (!heroWait) renderLead();

    const goEl = R.getElementById("s-going");
    if (going.length) { goEl.hidden = false; goEl.innerHTML = secH("Continue watching", `${going.length} to finish`) + row(going.slice(0, 6), saved); }

    const subsEl = R.getElementById("s-subs");
    if (subs.status === "rejected") subsEl.innerHTML = secH(`More from ${yours} channels`) + errBox(subs.reason);
    else if (!ids.size && !mood.light) {
      subsEl.innerHTML = secH(`New from ${yours} channels`) +
        `<div class="empty"><div><b>Which of your channels are ${all ? "worth your time" : esc(mood.label)}?</b></div><button class="btn-white" data-act="settings" ${all ? "" : `data-tab="${mood.key}"`}>Choose channels</button></div>`;
    } else {
      const watched = new Set(h.map((v) => v.id));
      const list = await pickFresh(subsMood.filter((v) => !pool.find((l) => l.id === v.id) && !watched.has(v.id)), 12);
      subsEl.innerHTML = list.length ? secH(`More from ${yours} channels`, `${list.length} new`) + row(list, saved) : "";
    }

    // Extra rows: YouTube's own picks filtered by the mood's categories, then topic searches.
    const more = R.getElementById("s-more");
    let html = "";
    const moodCats = all ? [...new Set(YW.MOODS.flatMap((m) => YW.cats.forMood(m.key)))] : YW.cats.forMood(mood.key);
    const homeFeed = homeFeedOn(settings);
    const topics = all ? (settings.topics || []) : [];
    topics.forEach((t, i) => { html += `<div class="sec" id="s-topic${i}">${secH(t.label)}${skeletonRow()}</div>`; });
    (cfg.seeds || []).slice(0, 2).forEach((q, i) => { html += `<div class="sec" id="s-seed${i}">${secH(q, "", "")}${skeletonRow()}</div>`; });
    if (homeFeed) html += `<div class="sec" id="s-home">${secH("From your YouTube home")}${skeletonRow(3)}</div>`;
    html += `<div class="end">That's everything${all ? "" : " for " + esc(mood.label)} right now.</div>`;
    more.innerHTML = html;

    if (homeFeed || heroWait) frozen("home", yt.home).then(async (list) => {
      await YW.cats.of(list);
      if (els.state.view !== "home" || els.state.mood !== moodKey) return;
      remember(list);
      if (heroWait && !leadState.pool.length) {
        const seen = new Set(h.map((v) => v.id));
        const ok = await allowed(list.filter((v) => !seen.has(v.id)), settings);
        leadState.pool = await pickFresh(rankNew(ok.filter((v) => v.cat && moodCats.includes(v.cat)), h, sGoal), 8);
        if (!leadState.pool.length) leadState.pool = await pickFresh(rankNew(ok, h, sGoal), 8);
        renderLead();
      }
      const el = R.getElementById("s-home"); if (!el) return;
      const seenH = new Set(h.map((v) => v.id));
      const fit = await pickFresh(await allowed(list.filter((v) => v.cat && moodCats.includes(v.cat) && !seenH.has(v.id) && !(v.progress > 0.03)), settings), 9);
      el.innerHTML = secH("From your YouTube home", `${fit.length} of ${list.length} fit`) + (fit.length ? row(fit, saved) : `<div class="empty"><div><b>Nothing on your YouTube home fits ${esc(mood.label)} right now.</b></div></div>`);
    }).catch((e) => { if (heroWait && !leadState.pool.length) renderLead(); const el = R.getElementById("s-home"); if (el) el.innerHTML = secH("From your YouTube home") + errBox(e); });
    if (topics.length) fillTopics(topics, settings, h, saved, moodKey);
    (cfg.seeds || []).slice(0, 2).forEach((q, i) => {
      frozen("seed:" + q, () => yt.search(q, {})).then(async (list) => {
        const seenH = new Set(h.map((v) => v.id));
        const pick = await pickFresh(await allowed(list.filter((v) => !seenH.has(v.id) && !(v.progress > 0.03)), settings, 12), 6);
        const el = R.getElementById("s-seed" + i); if (!el) return;
        el.innerHTML = `<div class="sec-h"><h2 data-act="search" data-q="${esc(q)}" style="cursor:pointer">${esc(cap(q))}${icon("chevron", 18)}</h2></div>` + row(remember(pick), saved);
      }).catch((e) => { const el = R.getElementById("s-seed" + i); if (el) el.innerHTML = secH(q) + errBox(e); });
    });
  }

  async function fillTopics(topics, settings, h, saved, moodKey) {
    if (!YW.feed) return;
    const watched = new Set(h.map((v) => v.id));
    for (let i = 0; i < topics.length; i++) {
      let list = [];
      try { list = await YW.feed.topicShelf(topics[i], settings, watched); } catch (e) { list = []; }
      if (els.state.view !== "home" || els.state.mood !== moodKey) return;
      const el = R.getElementById("s-topic" + i); if (!el) return;
      list.forEach((v) => watched.add(v.id));
      YW.feed.mark(list);
      el.innerHTML = list.length ? secH(topics[i].label, "", "") + row(remember(list), saved) : "";
    }
  }

  function heroHTML(a, wide = true) {
    const going = a.progress > 0.03 && a.progress < 0.95;
    const left = a.duration && a.progress ? Math.max(1, Math.round((durSec(a.duration) * (1 - a.progress)) / 60)) + " min left" : "";
    return `<div class="hero swap" data-id="${esc(a.id)}">
        <img src="${YW.thumb(a.id, true)}" data-fallback="${YW.thumb(a.id)}" alt="">
        <div class="scrim"></div>
        <div class="hero-c">
          <span class="kicker">${going ? "Continue  ·  " : ""}${esc(a.channel)}</span>
          <div class="art">${esc(a.title)}</div>
          <div class="meta">${going ? `<span class="g">${left}</span>` : ""}<span>${esc(a.duration || "")}</span>${a.views ? `<span>${esc(a.views)}</span>` : ""}${a.age ? `<span>${esc(a.age)}</span>` : ""}</div>
          ${a.progress ? `<div class="bar" style="width:220px"><i style="width:${Math.round(a.progress * 100)}%"></i></div>` : ""}
          <div class="hero-actions"><button class="btn-white" data-act="play" data-id="${esc(a.id)}">${icon("play", 18)} ${going ? "Resume" : "Play"}</button>
          <button class="btn-glass round" data-act="save" data-id="${esc(a.id)}" title="Save for later">${icon("bookmark", 18)}</button>
          <button class="btn-glass round" data-act="topath" data-id="${esc(a.id)}" title="Add to path">${icon("route", 18)}</button>${a.channel || a.channelId ? `<button class="btn-glass round" data-act="hidech" data-cid="${esc(a.channelId || "")}" data-ch="${esc(a.channel || "")}" title="Hide ${esc(a.channel || "channel")}">${icon("x", 18)}</button>` : ""}</div>
        </div>
      </div>`;
  }

  function wireFallback(root) {
    root.querySelectorAll("img[data-fallback]").forEach((img) => {
      img.addEventListener("load", () => { if (img.naturalWidth <= 120 && img.dataset.fallback) { img.src = img.dataset.fallback; img.removeAttribute("data-fallback"); } });
      img.addEventListener("error", () => { if (img.dataset.fallback) { img.src = img.dataset.fallback; img.removeAttribute("data-fallback"); } });
    });
  }

  // The lead shows three new videos. The focused one is wide, and it stays where it is:
  // clicking a side card widens that card in place while the others shrink (FLIP).
  let leadTimer = 0;
  function renderLead(dir = 0) {
    const lead = R.querySelector(".lead.banner");
    if (!lead) return;
    const { pool } = leadState;
    clearTimeout(leadTimer);
    if (!pool.length) {
      lead.classList.remove("sk"); lead.classList.add("bn-empty");
      lead.innerHTML = leadState.signedOut
        ? `<div class="bn-c"><div class="bn-title">Sign in to YouTube</div><div class="hero-actions"><a class="btn-white" href="https://accounts.google.com/ServiceLogin?service=youtube&continue=${encodeURIComponent("https://www.youtube.com/")}">${icon("user", 18)} Sign in</a></div></div>`
        : "";
      if (!leadState.signedOut) lead.remove(); // nothing to show at all: no banner rather than an empty one
      return;
    }
    const i = ((leadState.page % pool.length) + pool.length) % pool.length; leadState.page = i;
    const v = pool[i];
    lead.classList.remove("sk");
    lead.innerHTML = `<div class="bn bn-in" data-id="${esc(v.id)}" style="--from:${dir < 0 ? -40 : 40}px">
        <div class="bn-bg" style="background-image:url('${YW.thumb(v.id)}')"></div>
        <img class="bn-img" src="${YW.thumb(v.id, true)}" data-fallback="${YW.thumb(v.id)}" alt="">
        <div class="bn-c"><span class="kicker">${esc(v.channel)}</span><div class="bn-title">${esc(v.title)}</div>
          <div class="bn-meta">${[v.duration, v.views, v.age].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join("")}</div>
          <div class="hero-actions"><button class="btn-white" data-act="play" data-id="${esc(v.id)}">${icon("play", 18)} Play</button>
          <button class="btn-glass round" data-act="save" data-id="${esc(v.id)}" title="Save for later">${icon("bookmark", 18)}</button>
          <button class="btn-glass round" data-act="topath" data-id="${esc(v.id)}" title="Add to path">${icon("route", 18)}</button>${v.channel || v.channelId ? `<button class="btn-glass round" data-act="hidech" data-cid="${esc(v.channelId || "")}" data-ch="${esc(v.channel || "")}" title="Hide ${esc(v.channel || "channel")}">${icon("x", 18)}</button>` : ""}</div></div></div>
      ${pool.length > 1 ? `<button class="lead-nav prev" data-act="lead-page" data-d="-1" title="Previous">${icon("chevleft", 22)}</button>
      <button class="lead-nav next" data-act="lead-page" data-d="1" title="Next">${icon("chevright", 22)}</button>
      <div class="lead-nav dots">${pool.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("")}</div>` : ""}`;
    wireFallback(lead);
    if (!lead.dataset.hov) { lead.dataset.hov = "1"; lead.addEventListener("mouseenter", () => clearTimeout(leadTimer)); lead.addEventListener("mouseleave", () => schedule()); }
    schedule();
    function schedule() {
      clearTimeout(leadTimer);
      if (pool.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      leadTimer = setTimeout(() => { if (lead.isConnected && !lead.matches(":hover")) { leadState.page++; renderLead(1); } }, 8000);
    }
  }

  // A card opens where it sits: its line becomes 60/20/20 (order kept), same height, and the open card
  // shows the full title, stats and actions inside the thumbnail.
  function xpHTML(v, xw) {
    const meta = [v.channel, v.views, v.age, v.duration].filter(Boolean).map(esc).join("  ·  ");
    return `<div class="xp"${xw ? ` style="--xw:${xw}px"` : ""}><img class="xp-bg" src="${YW.thumb(v.id)}" alt="">
      <img class="xp-img" src="${YW.thumb(v.id, true)}" data-fallback="${YW.thumb(v.id)}" alt="">
      <div class="xp-c"><div class="xp-title">${esc(v.title)}</div><div class="xp-meta">${meta}</div>
      <div class="xp-acts"><button class="btn-white" data-act="play" data-id="${esc(v.id)}">${icon("play", 17)} Play</button>
      <button class="btn-glass round" data-act="save" data-id="${esc(v.id)}" title="Save for later">${icon("bookmark", 17)}</button>
      <button class="btn-glass round" data-act="topath" data-id="${esc(v.id)}" title="Add to path">${icon("route", 17)}</button>
      <button class="btn-glass round" data-act="collapse" title="Close (Esc)">${icon("x", 16)}</button></div></div></div>`;
  }
  // Cheap resize: backdrop clips paused and backdrop blur off in the moving line until it settles.
  let xpT = 0, xpHoldT = 0;
  function xpAnim(line) {
    line.classList.add("xp-anim");
    if (YW.bgHold) YW.bgHold("expand", true);
    clearTimeout(xpT); clearTimeout(xpHoldT);
    xpT = setTimeout(() => {
      R.querySelectorAll(".line.xp-anim").forEach((l) => l.classList.remove("xp-anim"));
      R.querySelectorAll(".xp[style]").forEach((x) => x.style.removeProperty("--xw"));
    }, 540);
    xpHoldT = setTimeout(() => { if (YW.bgHold) YW.bgHold("expand", false); }, 1100);
  }
  function closeLine(line) {
    if (!line) return;
    if (line.classList.contains("has-open")) xpAnim(line);
    line.classList.remove("has-open");
    line.style.gridTemplateColumns = "";
    line.querySelectorAll(".card.open").forEach((c) => { c.classList.remove("open"); c.querySelector(".xp")?.remove(); });
  }
  function expandCard(cardEl, v) {
    try { expandCardIn(cardEl, v); } catch (e) { if (YW.err) YW.err.report(e, { src: "app", ctx: "expandCard" }); }
  }
  function expandCardIn(cardEl, v) {
    const line = cardEl.closest(".line");
    if (!line) return;
    if (cardEl.classList.contains("open")) return;
    R.querySelectorAll(".line.has-open").forEach((l) => { if (l !== line) closeLine(l); });
    const cards = [...line.children];
    const idx = cards.indexOf(cardEl);
    // reads first: final open width (3 of 5 parts) so the blurred layer is drawn once, at its final size
    const gap = parseFloat(getComputedStyle(line).columnGap) || 0;
    const xw = Math.round((line.clientWidth - 2 * gap) * 3 / 5);
    if (!line.classList.contains("has-open")) line.style.setProperty("--h", cardEl.querySelector(".thumb").offsetHeight + "px");
    xpAnim(line);
    line.querySelectorAll(".card.open").forEach((c) => { c.classList.remove("open"); c.querySelector(".xp")?.remove(); });
    line.classList.add("has-open");
    const n = cards.length;
    line.style.gridTemplateColumns = cards.map((_, i) => (i === idx ? "minmax(0, 3fr)" : "minmax(0, 1fr)")).join(" ") + (n < 3 ? " minmax(0, 1fr)".repeat(3 - n) : "");
    cardEl.classList.add("open");
    const thumb = cardEl.querySelector(".thumb");
    thumb.insertAdjacentHTML("beforeend", xpHTML(v, xw));
    wireFallback(thumb.lastElementChild);
  }
  function collapseCards() { R.querySelectorAll(".line.has-open").forEach(closeLine); }

  // Apple TV style: choosing a card brings it forward. Only Play plays.
  // Netflix-style expand: the clicked frame grows into the hero (FLIP with the Web Animations API).
  function flipFrom(src, el) {
    if (!src || !el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dst = el.getBoundingClientRect();
    if (!dst.width) return;
    const sx = src.width / dst.width, sy = src.height / dst.height;
    const dx = src.left - dst.left, dy = src.top - dst.top;
    el.classList.remove("swap");
    el.style.transformOrigin = "0 0";
    el.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, borderRadius: "16px", opacity: 0.9 },
      { transform: "none", borderRadius: getComputedStyle(el).borderRadius, opacity: 1 }
    ], { duration: 560, easing: "cubic-bezier(.22,.9,.24,1)" });
    const c = el.querySelector(".hero-c");
    if (c) c.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 380, delay: 300, easing: "ease-out", fill: "backwards" });
  }

  function focusVideo(id) {
    const v = vids.get(id);
    if (!v) return;
    const rowCard = R.querySelector(`.row .line .card[data-id="${CSS.escape(id)}"]`);
    if (rowCard && !R.querySelector(".best")) return expandCard(rowCard, v);
    const from = R.querySelector(`.tall[data-id="${CSS.escape(id)}"]`) || R.querySelector(`.card[data-id="${CSS.escape(id)}"] .thumb`);
    const src = from ? from.getBoundingClientRect() : null;
    const done = () => { els.main.scrollTo({ top: 0 }); flipFrom(src, R.querySelector(".lead .hero, .feature .hero")); };
    const best = R.querySelector(".best");
    if (best) { best.closest(".sec").outerHTML = `<div class="sec feature lead solo">${heroHTML(v)}</div>`; wireFallback(R.querySelector(".feature")); return done(); }
    const hero = R.querySelector(".lead .hero");
    if (hero) {
      const old = hero.dataset.id;
      hero.outerHTML = heroHTML(v);
      // the tall card that was clicked takes the old hero's place
      const tall = R.querySelector(`.lead .tall[data-id="${CSS.escape(id)}"]`);
      if (tall && vids.get(old)) {
        const o = vids.get(old);
        tall.dataset.id = old;
        tall.querySelector("img").src = YW.thumb(old, true);
        tall.querySelector(".kicker").textContent = o.channel;
        tall.querySelector(".art").textContent = o.title;
        tall.classList.remove("swap"); void tall.offsetWidth; tall.classList.add("swap");
      }
      wireFallback(R.querySelector(".lead"));
    } else {
      let f = R.querySelector(".feature");
      const html = `<div class="feature lead solo">${heroHTML(v)}</div>`;
      if (f) f.outerHTML = html;
      else {
        const anchor = R.querySelector(".page-h") || R.querySelector(".sec");
        if (anchor) anchor.insertAdjacentHTML(R.querySelector(".page-h") ? "afterend" : "beforebegin", html);
        else els.main.insertAdjacentHTML("afterbegin", html);
      }
      wireFallback(R.querySelector(".feature"));
    }
    done();
  }

  function durSec(d) { return d && d !== "LIVE" ? d.split(":").map(Number).reduce((a, b) => a * 60 + b, 0) : 0; }

  // ---------------- one YouTube category ----------------
  async function viewCat(c) {
    const meta = YW.cats.meta(c);
    els.main.innerHTML = `
      <div class="page-h"><div><h1>${esc(c)}</h1></div>
      <div class="refresh"><button class="btn-glass" data-act="settings" data-tab="cats">${icon("settings", 17)} Pinned categories</button></div></div>
      <div class="sec" id="c-new">${secH("New for you")}${skeletonRow(4)}</div>
      <div class="sec" id="c-old">${secH("Pick up again")}${skeletonRow(4)}</div>`;
    const saved = await savedSet();
    const [home, subs, hist] = await Promise.allSettled([frozen("home", yt.home), frozen("subs", yt.subscriptions), frozen("history", yt.history)]);
    const val = (r) => (r.status === "fulfilled" ? r.value : []);
    const fresh = [...val(home), ...val(subs).filter((v) => !val(home).find((h) => h.id === v.id))];
    const old = val(hist).filter((v) => v.progress < 0.95);
    await Promise.all([YW.cats.of(fresh, 60), YW.cats.of(old, 30)]);
    if (els.state.view !== "cat") return;
    const a = remember(fresh.filter((v) => v.cat === c)).slice(0, 12);
    if (a.length < 12 && YW.catTop) { const more = await YW.catTop.get(c, new Set(a.map((v) => v.id)), 12 - a.length).catch((e) => { YW.err?.report(e, { src: "catTop", ctx: c }); return []; }); if (els.state.view !== "cat") return; a.push(...remember(more)); }
    const b = remember(old.filter((v) => v.cat === c)).slice(0, 6);
    const put = (id, title, list, emptyMsg) => {
      const el = R.getElementById(id); if (!el) return;
      el.innerHTML = secH(title, list.length ? `${list.length} videos` : "") + (list.length ? row(list, saved) : `<div class="empty"><div><b>${emptyMsg}</b></div></div>`);
      el.querySelectorAll(".card").forEach((cd) => { const v = vids.get(cd.dataset.id); if (v && (v.channelId || v.channel)) cd.querySelector(".thumb").insertAdjacentHTML("beforeend", `<button class="nothis" data-act="cathide" data-c="${esc(c)}" data-ch="${esc(v.channelId || v.channel)}" title="This channel is not ${esc(c)}">${icon("x", 13)} Not ${esc(c)}</button>`); });
    };
    put("c-new", "New for you", a, `Nothing in ${esc(c)} on your feed right now.`);
    put("c-old", "Pick up again", b, `No unfinished ${esc(c)} videos.`);
  }

  // ---------------- search ----------------
  async function viewSearch(q, p) {
    const dur = Number(p.get("d") || 0), date = Number(p.get("t") || 0), kind = Number(p.get("k") || 0);
    const chip = (key, val, label, cur) => `<button class="chip ${cur === val ? "on" : ""}" data-act="filter" data-k="${key}" data-v="${val}">${cur === val && val ? icon("check", 14) : ""}${label}</button>`;
    els.main.innerHTML = `
      <div class="sec" style="gap:16px">
        <div class="sbox"><div class="field">${icon("search", 22)}<input id="q" placeholder="Search YouTube" value="${esc(q)}" autocomplete="off" spellcheck="false"></div><div class="suggest" id="sug" hidden></div></div>
        <div class="chips">
          ${chip("k", 0, "Videos", kind)}${chip("k", 1, "Channels", kind)}${chip("k", 2, "Movies", kind)}${chip("k", 3, "Songs", kind)}
          ${kind ? "" : `<span class="sep"></span>
          ${chip("d", 0, "Any length", dur)}${chip("d", 1, "Under 4 min", dur)}${chip("d", 3, "4 to 20 min", dur)}${chip("d", 2, "Over 20 min", dur)}
          <span class="sep"></span>
          ${chip("t", 0, "Any time", date)}${chip("t", 2, "Today", date)}${chip("t", 3, "This week", date)}${chip("t", 4, "This month", date)}`}
        </div>
      </div>
      <div id="results"></div>`;
    const input = R.getElementById("q");
    setTimeout(() => input.focus(), 30);
    wireSuggest(input);
    const recent = (await chrome.storage.local.get("recentSearches")).recentSearches || [];
    if (q) chrome.storage.local.set({ recentSearches: [q, ...recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 12) });
    if (!q) {
      R.getElementById("results").innerHTML = (recent.length ? `<div class="sec">${secH("Recent searches", `<button class="link" data-act="clear-recent">Clear all</button>`)}
        <div class="recent">${recent.map((r) => `<span class="rchip"><button data-act="search" data-q="${esc(r)}">${icon("history", 15)}${esc(r)}</button><button class="rx" data-act="del-recent" data-q="${esc(r)}" title="Remove">${icon("x", 13)}</button></span>`).join("")}</div></div>` : "") +
        ``;
      return;
    }
    const res = R.getElementById("results");
    if (kind === 1) return searchChannels(q, res);
    if (kind === 2 || kind === 3) return searchMedia(q, res, kind === 2 ? "movie" : "song");
    res.innerHTML = `<div class="sec loading"><div class="sk" style="height:26px;width:140px"></div>
        <div class="best"><div class="thumb sk"></div><div class="best-c"><div class="sk" style="height:16px;width:30%"></div><div class="sk" style="height:44px"></div><div class="sk" style="height:44px;width:70%"></div><div class="sk" style="height:16px;width:45%"></div></div></div></div>
      <div class="sec loading"><div class="sk" style="height:26px;width:180px"></div><div class="row four">${Array.from({ length: 8 }, () => `<div class="card"><div class="thumb sk"></div><div class="sk" style="height:14px;width:85%"></div><div class="sk" style="height:12px;width:55%"></div></div>`).join("")}</div></div>`;
    try {
      const list = remember(await cached(`s:${q}:${dur}:${date}`, () => yt.search(q, { duration: dur, date })));
      if (els.state.view !== "search") return;
      if (!list.length) { res.innerHTML = `<div class="empty"><div><b>No videos found.</b></div></div>`; return; }
      const saved = await savedSet();
      const [b, ...rest] = list;
      res.innerHTML = `
        <div class="sec">${secH("Best match")}
          <div class="best" data-id="${esc(b.id)}">
            <div class="thumb" data-act="play" data-id="${esc(b.id)}" style="cursor:pointer"><img src="${YW.thumb(b.id, true)}" data-fallback="${YW.thumb(b.id)}" alt="">${b.duration ? `<span class="dur">${esc(b.duration)}</span>` : ""}</div>
            <div class="best-c"><span class="kicker">${esc(b.channel)}</span><div class="art" data-act="play" data-id="${esc(b.id)}" style="cursor:pointer">${esc(b.title)}</div>
            <div class="meta">${[b.views, b.age].filter(Boolean).map(esc).join("  ·  ")}</div>
            <div class="hero-actions"><button class="btn-white" data-act="play" data-id="${esc(b.id)}">${icon("play", 18)} Play</button>
            <button class="btn-glass" data-act="save" data-id="${esc(b.id)}">${icon("bookmark", 18)} Save</button>
            <button class="btn-glass" data-act="topath" data-id="${esc(b.id)}">${icon("route", 18)} Add to path</button></div></div>
          </div></div>
        <div class="sec">${secH("More results", `${Math.min(rest.length, 15)} videos`)}${row(rest.slice(0, 15), saved, "four playnow")}</div>
        <div class="end">End of results.</div>`;
      wireFallback(res);
    } catch (e) { res.innerHTML = errBox(e); }
  }

  // Channels-only results: one search call (cached like video search), each row opens the channel page.
  async function searchChannels(q, res) {
    res.innerHTML = `<div class="sec loading"><div class="sk" style="height:26px;width:140px"></div><div class="chres">${Array.from({ length: 6 }, () => `<div class="chr"><span class="chr-av sk"></span><div class="chr-t"><div class="sk" style="height:16px;width:60%"></div><div class="sk" style="height:12px;width:40%"></div></div></div>`).join("")}</div></div>`;
    try {
      const list = await cached(`sc:${q}`, () => yt.searchChannels(q));
      if (els.state.view !== "search") return;
      if (!list.length) { res.innerHTML = `<div class="empty"><div><b>No channels found.</b></div></div>`; return; }
      res.innerHTML = `<div class="sec">${secH("Channels")}<div class="chres">${list.map((c) => {
        const av = c.thumb ? `<img class="chr-av" src="${esc(c.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="chr-av">${esc(((c.name || "?").trim()[0] || "?").toUpperCase())}</span>`;
        return `<a class="chr" href="/channel/${esc(c.id)}" title="${esc(c.desc)}">${av}<div class="chr-t"><b>${esc(c.name)}</b><span>${[c.handle, c.subs, c.videos].filter(Boolean).map(esc).join("  ·  ")}</span></div></a>`;
      }).join("")}</div></div>`;
    } catch (e) {
      if (YW.err) YW.err.report(e, { src: "app", ctx: "searchChannels" });
      res.innerHTML = errBox(e);
    }
  }

  // Movies and Songs: one search call each, filtered with the Shelves rules (YW.free / YW.detect).
  // Movies: full-length uploads (60 min to 4 h) from verified or known studio channels, no trailers or scenes.
  // Songs: Topic, VEVO, verified-artist channels or official audio/video titles, 1 to 15 min.
  const SONG_SIG = /official\s*(music\s*)?(video|audio)|lyrics?|lyrical|full\s*song|audio\s*song|video\s*song|official\s*visualizer/i;
  const SONG_NOT = /\b(reaction|review|explained|tutorial|lesson|karaoke|podcast|interview|vlog|trailer|teaser|status|shorts)\b/i;
  async function searchMedia(q, res, type) {
    res.innerHTML = `<div class="sec loading"><div class="sk" style="height:26px;width:140px"></div><div class="row four">${Array.from({ length: 8 }, () => `<div class="card"><div class="thumb sk"></div><div class="sk" style="height:14px;width:85%"></div><div class="sk" style="height:12px;width:55%"></div></div>`).join("")}</div></div>`;
    try {
      const list = remember(await cached(`s${type}:${q}`, async () => {
        const query = type === "movie" ? (/\b(movie|film)\b/i.test(q) ? q : q + " full movie") : (/\b(song|songs|music|audio)\b/i.test(q) ? q : q + " song");
        const json = await yt.call("search", { query, params: type === "movie" ? "EgQQARgC" : "EgIQAQ==" });
        const raw = YW.free ? YW.free._videosOf(json) : [];
        const D = YW.detect, norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
        const score = new Map();
        for (const v of raw) {
          if (score.has(v.id)) continue;
          if (type === "movie") {
            if (v.movieListing) continue; // YouTube Movies store listings are paid in India
            const known = D ? D.ALLOW.movie.includes(norm(v.channel)) : false;
            if (v.sec < 60 * 60 || v.sec > 4 * 3600) continue;
            if (D && D.RX.notMovie.test(v.title)) continue;
            if (!(v.verified || known)) continue;
            if (D && !(D.RX.movie.test(v.title) || known)) continue;
            score.set(v.id, (known ? 2 : 1) + Math.log10(1 + v.views) / 10);
          } else {
            if (v.sec && (v.sec < 60 || v.sec > 15 * 60)) continue;
            if (SONG_NOT.test(v.title)) continue;
            const topic = / - topic$/i.test(v.channel), vevo = /vevo$/i.test(v.channel), sig = SONG_SIG.test(v.title);
            if (!(topic || vevo || sig || v.verified)) continue;
            score.set(v.id, (topic || vevo ? 3 : 0) + (sig ? 2 : 0) + (v.verified ? 1 : 0) + Math.log10(1 + v.views) / 10);
          }
        }
        return yt._parse.videos(json).filter((v) => score.has(v.id)).sort((a, b) => score.get(b.id) - score.get(a.id)).slice(0, 24);
      }));
      if (els.state.view !== "search") return;
      if (!list.length) { res.innerHTML = `<div class="empty"><div><b>No ${type === "movie" ? "full movies" : "songs"} found.</b></div></div>`; return; }
      const saved = await savedSet();
      res.innerHTML = `<div class="sec">${secH(type === "movie" ? "Movies" : "Songs")}${row(list, saved, "four playnow")}</div><div class="end">End of results.</div>`;
      wireFallback(res);
    } catch (e) {
      if (YW.err) YW.err.report(e, { src: "app", ctx: "searchMedia:" + type });
      res.innerHTML = errBox(e);
    }
  }

  // Live suggestions, straight from YouTube's suggest service, drawn in our style.
  const sug = { seq: 0, list: [], on: -1, timer: null };
  async function wireSuggest(input) {
    YW.ui.suggest(input, R.getElementById("sug"), (q) => {
      const p = params(); p.set("yw", "search"); p.set("q", q);
      history.pushState({}, "", "/?" + p.toString()); route();
    });
  }

  // ---------------- library ----------------
  async function viewLibrary() {
    const [paths, saves, usage] = await Promise.all([store.get("paths"), store.get("saves"), store.get("usage")]);
    // last 7 days
    const days = [];
    for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const k = YW.today(d); const u = usage[k] || { learn: 0, other: 0 }; days.push({ d, k, learn: u.learn / 60, other: u.other / 60, today: i === 0 }); }
    const total = days.reduce((a, x) => a + x.learn + x.other, 0);
    const learn = days.reduce((a, x) => a + x.learn, 0);
    const max = Math.max(90, ...days.map((x) => x.learn + x.other));
    const hm = (m) => `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, "0")}m`;
    const doneCount = paths.reduce((a, p) => a + p.done.length, 0);

    const pathRow = (p) => {
      const next = p.videos.find((v) => !p.done.includes(v.id)) || p.videos[0];
      const pct = p.videos.length ? Math.round((p.done.length / p.videos.length) * 100) : 0;
      const idx = next ? p.videos.indexOf(next) + 1 : 0;
      return `<div class="path">
        <div class="thumb">${next ? `<img src="${YW.thumb(next.id)}" alt="">` : ""}</div>
        <div style="min-width:0"><span class="kicker">Path  ·  ${p.videos.length} video${p.videos.length === 1 ? "" : "s"}</span><h3>${esc(p.name)}</h3>
          <p>${next ? `${idx} of ${p.videos.length}  ·  ${pct === 100 ? "Done. Rewatch" : "Next"}: ${esc(next.title)}` : "Empty"}</p></div>
        <div><div class="pct">${pct}% done</div><div class="bar"><i style="width:${pct}%"></i></div></div>
        <div style="display:flex;gap:6px">${next ? `<button class="btn-glass round" data-act="play" data-id="${esc(next.id)}" title="Play next">${icon("play", 18)}</button>` : `<button class="btn-glass round" data-act="delpath" data-pid="${esc(p.id)}" title="Delete path">${icon("trash", 17)}</button>`}</div>
      </div>`;
    };

    els.main.innerHTML = `
      <div class="page-h"><div><h1>Paths & saved</h1></div>
        <button class="btn-white" data-act="newpath">${icon("plus", 18)} New path</button></div>
      <div class="top">
        <div class="panel">
          <div class="label">Last 7 days</div>
          <div><div class="big">${hm(total)}</div>
          <div class="meta" style="margin-top:8px"><span class="g">${total ? Math.round((learn / total) * 100) : 0}% Learn</span><span style="color:var(--dim)">·  ${hm(total / 7)} a day</span></div></div>
          <div class="bars">${days.map((x) => `<div class="day ${x.today ? "today" : ""}"><div class="stack" style="height:${Math.max(4, ((x.learn + x.other) / max) * 128)}px"><div class="fill"></div><div class="l" style="height:${((x.learn) / Math.max(1, x.learn + x.other)) * 100}%"></div></div><span>${x.d.toLocaleDateString("en", { weekday: "narrow" })}</span></div>`).join("")}</div>
          <div class="legend"><span><i style="background:rgba(245,245,247,.8)"></i>Learn</span><span><i style="background:rgba(255,255,255,.16)"></i>Everything else</span></div>
        </div>
        <div class="paths">${paths.length ? paths.map(pathRow).join("") : `<div class="empty" style="height:100%"><div><b>No learning paths yet.</b></div></div>`}</div>
      </div>
      <div class="sec">${secH("Saved for later")}
        ${saves.length ? `<div class="row five">${saves.slice().sort((a, b) => b.savedAt - a.savedAt).map((s) => {
          const left = YW.saveDaysLeft(s);
          remember([s.v]);
          return `<div class="card fading" style="opacity:${(0.35 + 0.65 * (left / YW.SAVE_DAYS)).toFixed(2)}" data-act="focus" data-id="${esc(s.v.id)}">
            <div class="thumb"><img loading="lazy" src="${YW.thumb(s.v.id)}" alt="">${s.v.duration ? `<span class="dur">${esc(s.v.duration)}</span>` : ""}
            <button class="save on" data-act="save" data-id="${esc(s.v.id)}" title="Remove">${icon("x", 15)}</button></div>
            <div class="c-title">${esc(s.v.title)}</div>
            <div class="c-meta" style="display:flex;justify-content:space-between"><span>${esc(s.v.channel)}</span><span class="left ${left <= 3 ? "warn" : ""}">${left <= 1 ? "Fades tomorrow" : left + " days left"}</span></div></div>`;
        }).join("")}</div>` : `<div class="empty"><div><b>Nothing saved.</b></div></div>`}
      </div>`;
  }

  async function viewList(title, sub, fn) {
    els.main.innerHTML = `<div class="page-h"><div><h1>${esc(title)}</h1></div></div><div id="lst">${skeletonRow(4)}</div>`;
    try {
      const list = remember(await cached("list:" + title, fn));
      const saved = await savedSet();
      const el = R.getElementById("lst"); if (!el) return;
      el.innerHTML = list.length ? row(list.slice(0, 40), saved, "four") : `<div class="empty"><div><b>Empty.</b></div></div>`;
    } catch (e) { const el = R.getElementById("lst"); if (el) el.innerHTML = errBox(e); }
  }

  // ---------------- notes ----------------
  async function viewNotes() {
    const notes = await store.get("notes");
    const list = Object.entries(notes).filter(([, n]) => n.items && n.items.length).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0));
    const fmt = YW.ui.fmtTime;
    els.main.innerHTML = `
      <div class="page-h"><div><h1>Notes</h1></div></div>
      ${list.length ? list.map(([id, n]) => `
        <div class="note-block">
          <div class="thumb" data-act="play" data-id="${esc(id)}" style="cursor:pointer"><img src="${YW.thumb(id)}" alt=""></div>
          <div style="min-width:0">
            <span class="kicker">${esc(n.channel || "")}</span>
            <h3 data-act="play" data-id="${esc(id)}" style="cursor:pointer">${esc(n.title || id)}</h3>
            ${YW.sketch && YW.sketch.copyAll && n.items.some((it) => it.sketch) ? `<button class="btn-glass" data-act="copyframes" data-id="${esc(id)}" style="height:32px;padding:0 12px;font-size:13px;gap:6px;margin:-4px 0 12px">${icon("copy", 15)} Copy frames</button>` : ""}
            <div class="note-list">${n.items.slice().sort((a, b) => a.t - b.t).map((it) => `<button class="note-row" data-act="seek" data-id="${esc(id)}" data-t="${Math.floor(it.t)}"${it.sketch ? ` data-sk="${esc(it.sketch)}"` : ""}><span class="tchip">${fmt(it.t)}</span>${it.sketch ? `<img data-yw-sketch="${esc(it.sketch)}" alt="" style="width:136px;aspect-ratio:16/9;object-fit:cover;border-radius:10px;flex:none;align-self:center;background:rgba(255,255,255,.06)">` : ""}<span>${esc(it.text)}</span></button>`).join("")}</div>
          </div>
        </div>`).join("") : `<div class="empty"><div><b>No notes yet.</b></div></div>`}`;
    if (YW.sketch) YW.sketch.hydrate(els.main);
  }

  // ---------------- settings ----------------
  const SET_SECS = [
    ["general", "General", "settings"], ["look", "Appearance", "palette"], ["moods", "Home & Moods", "home"], ["feed", "Topics & Rules", "target"],
    ["player", "Player & Cinema", "tv"], ["notes", "Notes & Snaps", "note"], ["ai", "Transcript & AI", "transcript"],
    ["keys", "Shortcuts", "grid"], ["data", "Data & Backup", "history"]
  ];
  // Other features add rows to a section with YW.settingsRows[sec].push((el, settings) => ...).
  YW.settingsRows = YW.settingsRows || {};
  const secHasRows = (k) => (YW.settingsRows[k] || []).length > 0;
  async function viewSettings(tab, sec) {
    const settings = await store.get("settings");
    YW.FONTS.forEach(([k]) => YW.ui.font(k)); // the font picker previews each face
    const mood = moodOf(tab);
    const cfg = settings.moods[mood.key];
    const picked = new Set(cfg.channels.map((c) => c.id));
    const secs = SET_SECS.filter(([k]) => !["notes", "ai"].includes(k) || secHasRows(k));
    sec = sec || params().get("sec") || (params().get("tab") ? "moods" : "general");
    if (!secs.find(([k]) => k === sec)) sec = "general";
    const body = {
      general: `
        <div class="set-row"><div><b>Daily budget</b></div>
          <div class="seg">${[30, 60, 90, 120, 180].map((m) => `<button class="${settings.budgetMin === m ? "on" : ""}" data-act="budget" data-v="${m}">${m < 60 ? m + "m" : m / 60 + "h"}</button>`).join("")}</div></div>
        <div class="set-row"><div><b>Replace the YouTube home page</b></div>
          <button class="toggle ${settings.redirectHome ? "on" : ""}" data-act="toggle-home"></button></div>
        <div class="set-row"><div><b>End today's session</b></div>
          <button class="btn-glass" data-act="endsession">End session</button></div>
        ${globalThis.YW_BUILD?.cut?.githubReport ? "" : `<div class="set-row"><div><b>Report a bug</b></div>
          <button class="btn-glass" data-act="report" data-k="bug">Report a bug</button></div>
        <div class="set-row"><div><b>Request a feature</b></div>
          <button class="btn-glass" data-act="report" data-k="feature">Request a feature</button></div>`}
        <div class="set-row"><div><b>Email support</b></div>
          <a class="btn-glass" href="${supportMail("support")}" target="_blank" rel="noopener">Email support</a></div>
`,
      look: `
        <div class="set-row"><div><b>Layout</b></div>
          <div class="seg">${[["full", "Full screen"], ["floating", "Floating window"]].map(([k, l]) => `<button class="${settings.look.layout === k ? "on" : ""}" data-act="look" data-k="layout" data-v="${k}">${l}</button>`).join("")}</div></div>
        <div class="set-row"><div><b>Navigation</b></div>
          <div class="seg">${[["side", "Sidebar"], ["top", "Top bar"]].map(([k, l]) => `<button class="${(settings.look.nav || "side") === k ? "on" : ""}" data-act="look" data-k="nav" data-v="${k}">${l}</button>`).join("")}</div></div>
        <div class="set-row"><div><b>Backdrop</b></div>
          <div class="seg">${YW.BACKDROPS.map(([k, l]) => `<button class="${settings.look.backdrop === k ? "on" : ""}" data-act="look" data-k="backdrop" data-v="${k}">${l}</button>`).join("")}</div></div>
        <div class="set-row"><div><b>Font</b></div>
          <div class="seg">${YW.FONTS.map(([k, label, stack]) => `<button class="${(settings.look.font || "system") === k ? "on" : ""}" style="font-family:${esc(stack)}" data-act="look" data-k="font" data-v="${k}">${esc(label)}</button>`).join("")}</div></div>
`,
      player: `
        <div class="set-row"><div><b>Open videos in room cinema</b></div>
          <button class="toggle ${settings.look.cinema ? "on" : ""}" data-act="look" data-k="cinema" data-v="${settings.look.cinema ? "" : "1"}"></button></div>
        <div class="set-row"><div><b>Cinema size</b></div>
          <div class="seg">${[50, 75, 90].map((n) => `<button class="${(settings.look.cineSize || 75) === n ? "on" : ""}" data-act="look" data-k="cineSize" data-v="${n}">${n}%</button>`).join("")}</div></div>
        <div class="set-row"><div><b>Fullscreen (F)</b></div>
          <div class="seg">${[["native", "Edge to edge"], ["room", "Room + frame"]].map(([k, l]) => `<button class="${(settings.look.fsMode || "native") === k ? "on" : ""}" data-act="look" data-k="fsMode" data-v="${k}">${l}</button>`).join("")}</div></div>
        <div class="set-row"><div><b>Pause when I switch tabs</b></div>
          <div class="seg"><button class="${settings.look.autoPause !== false ? "on" : ""}" data-act="look" data-k="autoPause" data-v="1">On</button><button class="${settings.look.autoPause === false ? "on" : ""}" data-act="look" data-k="autoPause" data-v="">Off</button></div></div>
        <div class="set-row"><div><b>Resume when I come back</b></div>
          <div class="seg"><button class="${settings.look.autoResume ? "on" : ""}" data-act="look" data-k="autoResume" data-v="1">On</button><button class="${!settings.look.autoResume ? "on" : ""}" data-act="look" data-k="autoResume" data-v="">Off</button></div></div>
`,
      keys: `
        <div class="keys-top"><input class="text-in keys-q" type="search" placeholder="Search" autocomplete="off" spellcheck="false"><button class="btn-glass" data-act="keys-edit">Customize</button></div>
        <div class="keys-list">${YW.keys && YW.keys.listHTML ? YW.keys.listHTML() : ""}</div>`,
      data: `
        <div class="set-row" id="df"></div>`,
      notes: "", ai: "", feed: "",
      moods: `
        <div class="set-row"><div><b>Show "From your YouTube home"</b></div>
          <button class="toggle ${homeFeedOn(settings) ? "on" : ""}" data-act="toggle-homefeed"></button></div>
        <div class="sec" >
          <div class="sec-h"><h2>Sidebar categories</h2></div>
          <div class="chips">${YW.CATS.map((c) => { const on = (settings.pinnedCats || []).includes(c.key); return `<button class="chip ${on ? "on" : ""}" data-act="pincat" data-c="${esc(c.key)}">${on ? icon("check", 14) : ""}${esc(c.key)}</button>`; }).join("")}</div>
        </div>
        <div class="sec ym" >
          <div class="sec-h"><h2>Your moods</h2></div>
          <div id="ym"></div>
        </div>
        <div class="sec cp" >
          <div class="sec-h"><h2>Mood channels</h2></div>
          <div class="mood-tabs" id="cp-tabs"></div>
          <div id="cp"><div class="sk" style="height:64px;width:60%;margin-top:18px"></div></div>
          <div class="blk" style="margin-top:28px"><div class="label">Topic rows for ${esc(mood.label)}</div>
            <input class="text-in" id="seeds" value="${esc((cfg.seeds || []).join(", "))}" placeholder="Comma separated, for example: linear algebra, rust programming"></div>
        </div>
`
    }[sec];
    els.main.innerHTML = `
      <div class="page-h"><div><h1>Settings</h1></div></div>
      <div class="set-wrap">
        <nav class="set-nav">${secs.map(([k, l, ic]) => `<button class="nav ${k === sec ? "on" : ""}" data-act="setsec" data-sec="${k}">${icon(ic, 18)}<span>${esc(l)}</span></button>`).join("")}</nav>
        <div class="form set-body" data-sec="${sec}">${body}<div class="set-extra"></div></div>
      </div>`;
    const extra = R.querySelector(".set-extra");
    (YW.settingsRows[sec] || []).forEach((fn) => { try { fn(extra, settings); } catch (e) { console.warn("[YouWatch] settings row", e); } });
    if (sec === "keys" && YW.keys && YW.keys.wireSearch) { const q = R.querySelector(".keys-q"); YW.keys.wireSearch(q, R.querySelector(".keys-list")); setTimeout(() => q.focus(), 30); }
    if (sec === "data" && YW.dataFolderPaint) YW.dataFolderPaint(R.getElementById("df"));
    if (sec !== "moods") return;
    R.getElementById("seeds").addEventListener("change", async (e) => {
      const seeds = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
      await store.update("settings", (s) => { s.moods[mood.key].seeds = seeds; });
      toast("Topics saved");
    });
    cp = { mood: mood.key, chans: [], q: "", filter: "all", open: !picked.size, sug: cpSugCache.get(mood.key) || null };
    cpPaintTabs(settings);
    ymPaint();
    try {
      cp.chans = await cached("chans", yt.subscribedChannels, 30 * 60000);
      const el = R.getElementById("cp"); if (!el) return;
      el.innerHTML = `
        <div class="cp-block" id="cp-picked"></div>
        <div class="cp-block" id="cp-sug"></div>
        <div class="cp-block">
          <div class="cp-h"><div><b>All subscriptions</b><span class="cp-count">${cp.chans.length}</span></div><button class="cp-link" id="cp-open" data-act="cp-open"></button></div>
          <label class="cp-search">${icon("search", 16)}<input id="cp-q" placeholder="Search your ${cp.chans.length} subscriptions" autocomplete="off" spellcheck="false"></label>
          <div class="seg cp-seg" id="cp-filt"></div>
          <div class="cp-list" id="cp-list"></div>
        </div>`;
      R.getElementById("cp-q").addEventListener("input", (e) => { cp.q = e.target.value.trim(); cpRefresh(); });
      await cpRefresh();
      if (!cp.sug) cpSuggest(mood.key);
    } catch (e) { const el = R.getElementById("cp"); if (el) el.innerHTML = errBox(e); }
  }

  // ---------------- your moods: add, remove, reorder ----------------
  async function ymPaint() {
    const el = R.getElementById("ym"); if (!el) return;
    const settings = await store.get("settings");
    const full = MOODS.length >= YW.MOOD_MAX;
    const active = new Set(MOODS.map((m) => m.key));
    const rest = YW.MOOD_LIBRARY.filter((m) => !active.has(m.key));
    el.innerHTML = `
      <div class="ym-list" id="ym-list">${MOODS.map((m, i) => {
        const n = (settings.moods[m.key]?.channels || []).length;
        return `<div class="ym-row" draggable="true" data-key="${m.key}">
          <span class="ym-grip">${icon("grip", 16)}</span>
          <span class="ym-ic">${icon(m.icon, 18)}</span>
          <span class="ym-nm">${esc(m.label)}${n ? `<small>${n} channel${n > 1 ? "s" : ""}</small>` : ""}</span>
          <button class="ym-btn up" data-act="mood-move" data-key="${m.key}" data-d="-1" ${i === 0 ? "disabled" : ""} title="Move up">${icon("chevron", 16)}</button>
          <button class="ym-btn down" data-act="mood-move" data-key="${m.key}" data-d="1" ${i === MOODS.length - 1 ? "disabled" : ""} title="Move down">${icon("chevron", 16)}</button>
          <button class="ym-btn" data-act="mood-remove" data-key="${m.key}" ${MOODS.length <= 1 ? "disabled" : ""} title="Remove ${esc(m.label)}">${icon("x", 15)}</button>
        </div>`;
      }).join("")}</div>
      <div class="cp-h" style="margin-top:26px"><div><b>Add a mood</b><span class="cp-count">${MOODS.length} of ${YW.MOOD_MAX}</span></div></div>
      ${full ? `<div class="cp-warn" style="margin:-4px 0 14px">Six is the cap. A seventh mood is a feed with extra steps. Remove one to add another.</div>` : ""}
      <div class="ym-grid">${rest.map((m) => `<button class="ym-tile" data-act="mood-add" data-key="${m.key}" ${full ? "disabled" : ""}>${icon(m.icon, 20)}<span>${esc(m.label)}</span></button>`).join("")}</div>`;
    const L = R.getElementById("ym-list");
    let drag = null;
    L.addEventListener("dragstart", (e) => { drag = e.target.closest(".ym-row"); if (!drag) return; drag.classList.add("drag"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", drag.dataset.key); });
    L.addEventListener("dragover", (e) => {
      if (!drag) return;
      e.preventDefault();
      const over = e.target.closest(".ym-row"); if (!over || over === drag) return;
      const r = over.getBoundingClientRect();
      L.insertBefore(drag, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    L.addEventListener("dragend", () => { if (!drag) return; drag.classList.remove("drag"); drag = null; ymSave([...L.querySelectorAll(".ym-row")].map((r) => r.dataset.key)); });
  }

  async function ymSave(order) {
    await store.update("settings", (s) => {
      s.moodOrder = order;
      order.forEach((k) => { if (!s.moods[k]) { const m = YW.MOOD_LIBRARY.find((x) => x.key === k); s.moods[k] = { channels: [], seeds: [...((m && m.seeds) || [])] }; } });
    });
    YW.applyMoods(order);
    await renderSide();
    if (cp && !MOODS.find((m) => m.key === cp.mood)) return viewSettings(MOODS[0].key);
    await ymPaint();
    if (cp) cpPaintTabs(await store.get("settings"));
  }

  // ---------------- mood channel picker ----------------
  // Picks first, then suggestions from YouTube's own categories, then every subscription behind search.
  let cp = null;
  const cpSugCache = new Map();
  const CP_SOFT_MAX = 25;
  const cpAvatar = (c) => c.thumb ? `<img src="${esc(c.thumb)}" alt="" loading="lazy">` : `<span class="cp-ph">${esc(((c.name || "?").trim()[0] || "?").toUpperCase())}</span>`;
  const cpAttrs = (c) => `data-act="cp-toggle" data-cid="${esc(c.id)}" data-name="${esc(c.name)}" data-thumb="${esc(c.thumb || "")}"`;

  function cpPaintTabs(settings) {
    const el = R.getElementById("cp-tabs"); if (!el || !cp) return;
    el.innerHTML = MOODS.map((m) => {
      const n = (settings.moods[m.key]?.channels || []).length;
      return `<button class="chip ${m.key === cp.mood ? "on" : ""}" data-act="settings" data-tab="${m.key}">${esc(m.label)}${n ? `<i class="cp-n">${n}</i>` : ""}</button>`;
    }).join("");
  }

  async function cpData() {
    const settings = await store.get("settings");
    const picked = settings.moods[cp.mood].channels;
    const pickedIds = new Set(picked.map((c) => c.id));
    const other = new Map();
    MOODS.forEach((m) => {
      if (m.key === cp.mood) return;
      (settings.moods[m.key]?.channels || []).forEach((c) => { if (!other.has(c.id)) other.set(c.id, []); other.get(c.id).push(m.label); });
    });
    const all = [...picked.filter((c) => !cp.chans.find((x) => x.id === c.id)), ...cp.chans];
    return { settings, picked, pickedIds, other, all };
  }

  async function cpRefresh() {
    if (!cp || !R.getElementById("cp-picked")) return;
    const d = await cpData();
    const label = esc(moodOf(cp.mood).label);
    cpPaintTabs(d.settings);

    const n = d.picked.length;
    R.getElementById("cp-picked").innerHTML =
      `<div class="cp-h"><div><b>In ${label}</b><span class="cp-count">${n}</span></div>${n ? `<button class="cp-link" data-act="cp-clear">Clear all</button>` : ""}</div>` +
      (n ? `<div class="cp-picked">${d.picked.map((c) => `<button class="cp-av" ${cpAttrs(c)} title="Remove ${esc(c.name)}">${cpAvatar(c)}<span class="cp-x">${icon("x", 12)}</span><em>${esc(c.name)}</em></button>`).join("")}</div>`
         : `<div class="cp-empty">Nothing in ${label} yet. Add a handful you actually come here for, from the suggestions or the search below.</div>`) +
      (n > CP_SOFT_MAX ? `<div class="cp-warn">${n} channels is a feed again. ${label} works best with ${CP_SOFT_MAX} or fewer.</div>` : "");

    const S = R.getElementById("cp-sug");
    if (cp.sug === null) S.innerHTML = `<div class="cp-h"><div><b>Suggested for ${label}</b><span class="cp-sub">Checking what your channels post</span></div></div><div class="cp-sugs"><div class="sk" style="height:48px;width:70%"></div></div>`;
    else {
      const s = cp.sug.filter((x) => !d.pickedIds.has(x.c.id));
      S.innerHTML = s.length ? `<div class="cp-h"><div><b>Suggested for ${label}</b><span class="cp-sub">They mostly post ${esc([...new Set(s.map((x) => x.why))].slice(0, 2).join(" and "))}, by YouTube's own category</span></div><button class="cp-link" data-act="cp-addsug">Add all ${s.length}</button></div>
        <div class="cp-sugs">${s.map((x) => `<button class="cp-chip" ${cpAttrs(x.c)}>${cpAvatar(x.c)}<span>${esc(x.c.name)}</span>${icon("plus", 14)}</button>`).join("")}</div>` : "";
    }

    const q = cp.q.toLowerCase();
    const free = (c) => !d.pickedIds.has(c.id) && !d.other.has(c.id);
    const counts = { all: d.all.length, free: d.all.filter(free).length, other: d.all.filter((c) => d.other.has(c.id)).length };
    const show = cp.open || !!q;
    const F = R.getElementById("cp-filt"), L = R.getElementById("cp-list"), T = R.getElementById("cp-open");
    T.textContent = show ? "Collapse" : `Browse all ${d.all.length}`;
    T.hidden = !!q;
    F.innerHTML = [["all", "All"], ["free", "Not in any mood"], ["other", "In other moods"]].map(([k, l]) => `<button class="${cp.filter === k ? "on" : ""}" data-act="cp-filter" data-v="${k}">${l}<i>${counts[k]}</i></button>`).join("");
    F.hidden = !show; L.hidden = !show;
    if (!show) return;
    let list = d.all;
    if (cp.filter === "free") list = list.filter(free);
    else if (cp.filter === "other") list = list.filter((c) => d.other.has(c.id));
    if (q) list = list.filter((c) => (c.name || "").toLowerCase().includes(q));
    list = [...list].sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }));
    const top = L.scrollTop;
    L.innerHTML = list.length ? list.map((c) => {
      const on = d.pickedIds.has(c.id), o = d.other.get(c.id);
      return `<button class="cp-row ${on ? "on" : ""}" ${cpAttrs(c)}>${cpAvatar(c)}<span class="cp-nm">${esc(c.name)}${o ? `<small>In ${esc(o.join(", "))}</small>` : ""}</span><span class="cp-tick">${icon(on ? "check" : "plus", 14)}</span></button>`;
    }).join("") : `<div class="cp-empty">${q ? `No subscription matches "${esc(cp.q)}".` : "Nothing here."}</div>`;
    L.scrollTop = top;
  }

  // Suggest channels whose recent uploads mostly sit in this mood's YouTube categories.
  async function cpSuggest(moodKey) {
    let out = [];
    try {
      const feed = await cached("subsfeed", yt.subscriptions, 30 * 60000);
      const list = feed.filter((v) => v.channelId).slice(0, 60);
      await YW.cats.of(list, 60);
      const want = new Set(YW.cats.forMood(moodKey));
      const tally = new Map();
      list.forEach((v) => {
        if (!v.cat || v.cat === "Other") return;
        const x = tally.get(v.channelId) || { n: 0, hit: 0, cats: {} };
        x.n++;
        if (want.has(v.cat)) { x.hit++; x.cats[v.cat] = (x.cats[v.cat] || 0) + 1; }
        tally.set(v.channelId, x);
      });
      const byId = new Map((cp?.chans || []).map((c) => [c.id, c]));
      out = [...tally.entries()]
        .filter(([id, x]) => byId.has(id) && x.hit && x.hit / x.n >= 0.5)
        .sort((a, b) => b[1].hit - a[1].hit)
        .slice(0, 12)
        .map(([id, x]) => ({ c: byId.get(id), why: Object.entries(x.cats).sort((a, b) => b[1] - a[1])[0][0] }));
      cpSugCache.set(moodKey, out);
    } catch (e) { /* suggestions are optional */ }
    if (cp && cp.mood === moodKey) { cp.sug = out; cpRefresh(); }
  }

  // ---------------- intent sheet ----------------
  async function openSheet() {
    const settings = await store.get("settings");
    const used = Math.round((await YW.usedTodaySec()) / 60);
    const budget = await budgetToday(settings);
    const left = budget - used;
    let mood = (await store.get("lastMood")) || "learn";
    let minutes = [45, 30, 15].find((m) => m <= left) || 15;
    els.root.classList.add("sheet-open");

    if (left <= 0) {
      els.layer.innerHTML = `<div class="sheet-wrap"><div class="sheet">
        <div><span class="kicker">Daily budget</span><h1>That's today's ${budget} minutes.</h1></div>
        <div class="foot"><button class="btn-text" data-act="extra">Give me 15 more minutes</button><button class="btn-white" data-act="leave">Done for today</button></div>
      </div></div>`;
      return;
    }
    const render = () => {
      els.layer.innerHTML = `<div class="sheet-wrap"><div class="sheet">
        <div><span class="kicker">Before you press play</span><h1>What are you here for?</h1></div>
        <div class="moods">${MOODS.map((m) => `<button class="mood ${m.key === mood ? "on" : ""}" data-act="pick-mood" data-mood="${m.key}">${icon(m.icon, 22)}<span>${m.key === "entertainment" ? "Entertain" : esc(m.label)}</span></button>`).join("")}</div>
        <div class="blk"><div class="label">Goal  ·  optional</div>
          <label class="goal">${icon("target", 18)}<input id="goal" placeholder="${mood === "learn" ? "Finish module 4: Backprop from scratch" : "One episode, then sleep"}" maxlength="80"></label></div>
        <div class="blk"><div class="blk-h"><div class="label">How long</div><span class="ok ${left < 30 ? "warn" : ""}">${left} of ${budget} min left today</span></div>
          <div class="seg">${[15, 30, 45, 60].map((m) => `<button class="${m === minutes ? "on" : ""}" data-act="pick-min" data-v="${m}" ${m > left && m !== 15 ? "disabled" : ""}>${m === 60 ? "1 hour" : m + " min"}</button>`).join("")}</div>
          <span class="small">${[15, 30, 45, 60].some((m) => m > left) ? "Lengths over today's budget are greyed out. " : ""}Sessions end on a "done for now" screen, with no autoplay.</span></div>
        <div class="foot"><button class="btn-text" data-act="browse">Just browsing</button>
          <button class="btn-white" data-act="start">${icon("play", 18)} Start ${minutes === 60 ? "1 hour" : minutes + " min"} session</button></div>
      </div></div>`;
      const g = R.getElementById("goal");
      if (g) { g.value = sheetGoal; g.addEventListener("input", () => { sheetGoal = g.value; }); }
    };
    let sheetGoal = "";
    sheetState = { get mood() { return mood; }, set mood(v) { mood = v; render(); }, get minutes() { return minutes; }, set minutes(v) { minutes = v; render(); }, get goal() { return sheetGoal; } };
    render();
  }
  let sheetState = null;

  function closeSheet() { els.layer.innerHTML = ""; els.root.classList.remove("sheet-open"); sheetState = null; }

  async function startSession(minutes) {
    const mood = sheetState.mood;
    try {
      await store.set("session", { mood, goal: (sheetState.goal || "").trim(), minutes, startedAt: Date.now(), watchedSec: 0, extraMin: 0 });
      await store.set("lastMood", mood);
    } catch (e) { closeSheet(); if (YW.deadContext) YW.deadContext(); return; } // extension was updated: close the gate anyway
    closeSheet();
    go("home", { mood });
  }

  // ---------------- actions ----------------
  function toast(msg) {
    const t = document.createElement("div");
    t.className = "toast"; t.textContent = msg;
    els.root.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  }

  // Every save button shows the real state (YouWatch saves + Watch later), whichever template drew it.
  let markT = 0;
  function markSavedSoon() { clearTimeout(markT); markT = setTimeout(() => markSaved().catch((e) => YW.err && YW.err.report(e, { src: "app", ctx: "markSaved" })), 80); }
  async function markSaved() {
    const btns = [...R.querySelectorAll('[data-act="save"][data-id]')].filter((b) => !b.closest(".fading"));
    if (!btns.length) return;
    const set = await savedSet();
    btns.forEach((b) => setSaveBtn(b, set.has(b.dataset.id)));
  }
  function setSaveBtn(btn, on) {
    if (btn.dataset.ywS === (on ? "1" : "0")) return;
    btn.dataset.ywS = on ? "1" : "0";
    const sz = +(btn.querySelector("svg") && btn.querySelector("svg").getAttribute("width")) || (btn.classList.contains("round") ? 18 : 16);
    const bare = btn.classList.contains("round") || btn.classList.contains("save");
    btn.classList.toggle("on", on); btn.title = on ? "Saved" : "Save for later";
    btn.innerHTML = icon(on ? "check" : "bookmark", sz) + (bare ? "" : on ? " Saved" : " Save");
  }

  async function toggleSave(id, btn) {
    const v = vids.get(id);
    let added = false;
    await store.update("saves", (s) => {
      const i = s.findIndex((x) => x.v.id === id);
      if (i >= 0) s.splice(i, 1); else if (v) { s.push({ v, savedAt: Date.now() }); added = true; }
      return s;
    });
    const still = !added && (await savedSet()).has(id); // removed here but still in Watch later
    R.querySelectorAll(`[data-act="save"][data-id="${CSS.escape(id)}"]`).forEach((b) => { if (!b.closest(".fading")) setSaveBtn(b, added || still); });
    if (btn && !btn.dataset.id) setSaveBtn(btn, added || still);
    toast(added ? "Saved for 14 days" : still ? "Still in Watch later" : "Removed from saved");
    if (els.state.view === "library") viewLibrary();
  }

  async function addToPath(id) {
    const v = vids.get(id);
    const paths = await store.get("paths");
    if (!v) return;
    let name = paths.length ? window.prompt(`Add to which path?\n${paths.map((p, i) => `${i + 1}. ${p.name}`).join("\n")}\n\nType a number, or a new name.`, "1") : window.prompt("Name your first learning path", "");
    if (!name) return;
    const n = Number(name);
    await store.update("paths", (ps) => {
      let p = Number.isInteger(n) && ps[n - 1];
      if (!p) { p = { id: String(Date.now()), name: name.trim(), videos: [], done: [] }; ps.push(p); }
      if (!p.videos.find((x) => x.id === v.id)) p.videos.push(v);
      toastMsg = `Added to ${p.name}`;
    });
    toast(toastMsg);
  }
  let toastMsg = "";

  async function onClick(e) {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    const a = t.dataset.act;
    if (a === "tn-search") { if (e.target.tagName !== "INPUT") e.preventDefault(); e.stopPropagation(); return openNavSearch(t); }
    e.preventDefault(); e.stopPropagation();
    if (els.root.classList.contains("drawer") && t.closest(".side")) closeDrawer();
    if (a !== "tn-moods") closeMoods();
    switch (a) {
      case "tn-moods": return toggleMoods(t);
      case "tn-more": return openDrawer();
      case "drawer-close": return closeDrawer();
      case "setsec": { const p = params(); p.set("sec", t.dataset.sec); history.replaceState({}, "", "/?" + p.toString()); els.main.scrollTop = 0; return viewSettings(p.get("tab") || els.state.mood, t.dataset.sec); }
      case "keys-show": return YW.keys && YW.keys.open ? YW.keys.open() : YW.palette && YW.palette.open("keys");
      case "keys-edit": return YW.palette && YW.palette.open("keys");
      case "home": return go("home");
      case "mood": await store.set("lastMood", t.dataset.mood); return go("home", { mood: t.dataset.mood });
      case "search": return go("search", t.dataset.q ? { q: t.dataset.q } : {});
      case "library": case "shelves": case "later": case "history": case "notes": case "discover": case "subs": case "tabs": case "dash": case "chats": return go(a);
      case "seek": location.href = "/watch?v=" + encodeURIComponent(t.dataset.id) + "&t=" + t.dataset.t + "s" + (t.dataset.sk ? "&ywsk=" + encodeURIComponent(t.dataset.sk) : ""); return;
      case "settings": return go("settings", t.dataset.tab ? { tab: t.dataset.tab } : {});
      case "play": {
        const s = await store.get("session");
        if (!YW.sessionActive(s)) return openSheet();
        location.href = "/watch?v=" + encodeURIComponent(t.dataset.id);
        return;
      }
      case "save": return toggleSave(t.dataset.id, t);
      case "copyframes": {
        t.disabled = true;
        try { const n = await YW.sketch.copyAll(t.dataset.id); toast(n ? `${n} frame${n > 1 ? "s" : ""} copied` : "No frames yet"); }
        catch (err) { if (YW.err) YW.err.report(err, { src: "app", ctx: "copyframes" }); toast("Couldn't copy the frames"); }
        finally { t.disabled = false; }
        return;
      }
      case "focus": if (t.closest(".row.playnow")) { const s = await store.get("session"); if (!YW.sessionActive(s)) return openSheet(); location.href = "/watch?v=" + encodeURIComponent(t.dataset.id); return; } return focusVideo(t.dataset.id); // search results play on click
      case "collapse": return collapseCards();
      case "hidech": {
        const cid = t.dataset.cid, name = t.dataset.ch;
        if (YW.feed && YW.feed.hideChannel) await YW.feed.hideChannel(cid, name);
        const same = (el) => (cid && el.dataset.cid === cid) || (!cid && name && el.dataset.ch === name);
        R.querySelectorAll('[data-act="hidech"]').forEach((b) => { if (same(b)) b.closest(".card")?.remove(); });
        const gone = (v) => (cid && v.channelId === cid) || (name && v.channel === name);
        if (leadState.pool.some(gone)) { leadState.pool = leadState.pool.filter((v) => !gone(v)); leadState.page = 0; renderLead(); }
        return toast(`Hidden: ${name || "channel"}`);
      }
      case "cathide": { await YW.cats.hideChannel(t.dataset.c, t.dataset.ch); const n = [...R.querySelectorAll(`[data-act="cathide"][data-ch="${CSS.escape(t.dataset.ch)}"]`)]; n.forEach((b) => b.closest(".card")?.remove()); return toast(`Hidden from ${t.dataset.c}`); }
      case "lead-page": { const d = Number(t.dataset.d) || 1; leadState.page += d; return renderLead(d); }
      case "cat": return go("cat", { c: t.dataset.c });
      case "pincat": {
        await store.update("settings", (st) => {
          const set = new Set(st.pinnedCats || []);
          set.has(t.dataset.c) ? set.delete(t.dataset.c) : set.add(t.dataset.c);
          st.pinnedCats = YW.CATS.map((x) => x.key).filter((k) => set.has(k));
        });
        renderSide();
        return viewSettings(params().get("tab") || els.state.mood);
      }
      case "del-recent": case "clear-recent": {
        const cur = (await chrome.storage.local.get("recentSearches")).recentSearches || [];
        await chrome.storage.local.set({ recentSearches: a === "clear-recent" ? [] : cur.filter((r) => r !== t.dataset.q) });
        return viewSearch("", params());
      }
      case "refresh": {
        const r = await refreshInfo();
        if (r.left <= 0) return toast("No refreshes left today. The feed you have is the feed.");
        await YW.feed?.nextGen();
        await chrome.storage.local.set({ refreshes: { date: YW.today(), n: r.used + 1 }, feed: {} });
        cache.clear();
        toast(r.limit ? `Fresh picks. ${r.left - 1} refresh${r.left - 1 === 1 ? "" : "es"} left today.` : "Fresh picks.");
        return route();
      }
      case "topath": return addToPath(t.dataset.id);
      case "newpath": {
        const name = window.prompt("Name your learning path", "");
        if (name && name.trim()) { await store.update("paths", (ps) => { ps.push({ id: String(Date.now()), name: name.trim(), videos: [], done: [] }); }); viewLibrary(); }
        return;
      }
      case "delpath": await store.update("paths", (ps) => ps.filter((p) => p.id !== t.dataset.pid)); return viewLibrary();
      case "filter": {
        const p = params(); p.set(t.dataset.k, t.dataset.v);
        const q = R.getElementById("q"); if (q) p.set("q", q.value);
        p.delete("search_query"); p.set("yw", "search");
        history.replaceState({}, "", "/?" + p.toString()); return route();
      }
      case "budget": await store.update("settings", (s) => { s.budgetMin = Number(t.dataset.v); }); return viewSettings(params().get("tab") || els.state.mood);
      case "look": {
        const k = t.dataset.k; let v = t.dataset.v;
        if (k === "cinema" || k === "autoPause" || k === "autoResume" || k === "motion") v = !!v;
        if (k === "cineSize") v = Number(v);
        if (k === "nav") closeDrawer();
        await store.update("settings", (st) => { st.look[k] = v; });
        await route(); return;
      }
      case "toggle-homefeed": { const st = await store.update("settings", (x) => { x.homeFeed = !homeFeedOn(x); }); t.classList.toggle("on", homeFeedOn(st)); return; }
      case "toggle-home": await store.update("settings", (s) => { s.redirectHome = !s.redirectHome; }); toast("Saved. Applies on the next visit."); return viewSettings(params().get("tab") || els.state.mood);
      case "endsession": await store.set("session", null); return openSheet();
      // GitHub issue in a new tab (actions.js builds the link). Mail is the fallback if that file isn't loaded.
      case "report":
        try { if (YW.report) YW.report.open(t.dataset.k); else window.open(supportMail(t.dataset.k), "_blank", "noopener"); }
        catch (e) { if (YW.err) YW.err.report(e, { src: "report", ctx: t.dataset.k }); }
        return;
      case "data-folder": chrome.runtime.sendMessage({ type: "open-backup" }); return;
      case "chan": {
        const { mood, cid, name, thumb } = t.dataset;
        await store.update("settings", (s) => {
          const list = s.moods[mood].channels;
          const i = list.findIndex((c) => c.id === cid);
          if (i >= 0) list.splice(i, 1); else list.push({ id: cid, name, thumb });
        });
        t.classList.toggle("on");
        return;
      }
      case "mood-move": {
        const order = MOODS.map((m) => m.key), i = order.indexOf(t.dataset.key), j = i + Number(t.dataset.d);
        if (i < 0 || j < 0 || j >= order.length) return;
        [order[i], order[j]] = [order[j], order[i]];
        return ymSave(order);
      }
      case "mood-add": {
        if (MOODS.length >= YW.MOOD_MAX) return toast("Six moods is the cap. Remove one first.");
        const m = YW.MOOD_LIBRARY.find((x) => x.key === t.dataset.key);
        await ymSave([...MOODS.map((x) => x.key), t.dataset.key]);
        return toast(`${m ? m.label : "Mood"} added. Pick its channels below.`);
      }
      case "mood-remove": {
        if (MOODS.length <= 1) return;
        const m = YW.MOOD_LIBRARY.find((x) => x.key === t.dataset.key);
        await ymSave(MOODS.map((x) => x.key).filter((k) => k !== t.dataset.key));
        return toast(`${m ? m.label : "Mood"} removed. Its channels are kept if you add it back.`);
      }
      case "cp-toggle": {
        if (!cp) return;
        const { cid, name, thumb } = t.dataset;
        await store.update("settings", (s) => {
          const list = s.moods[cp.mood].channels;
          const i = list.findIndex((c) => c.id === cid);
          if (i >= 0) list.splice(i, 1); else list.push({ id: cid, name, thumb });
        });
        return cpRefresh();
      }
      case "cp-addsug": {
        if (!cp || !cp.sug) return;
        let added = 0;
        await store.update("settings", (s) => {
          const list = s.moods[cp.mood].channels;
          cp.sug.forEach(({ c }) => { if (!list.find((x) => x.id === c.id)) { list.push({ id: c.id, name: c.name, thumb: c.thumb || "" }); added++; } });
        });
        toast(`Added ${added} channel${added === 1 ? "" : "s"} to ${moodOf(cp.mood).label}`);
        return cpRefresh();
      }
      case "cp-clear": {
        if (!cp) return;
        const label = moodOf(cp.mood).label;
        if (!window.confirm(`Remove every channel from ${label}? Its home will show all your subscriptions again.`)) return;
        await store.update("settings", (s) => { s.moods[cp.mood].channels = []; });
        cp.open = true;
        return cpRefresh();
      }
      case "cp-filter": if (cp) { cp.filter = t.dataset.v; cp.open = true; cpRefresh(); } return;
      case "cp-open": if (cp) { cp.open = !cp.open; cpRefresh(); } return;
      case "pick-mood": sheetState.mood = t.dataset.mood; return;
      case "pick-min": sheetState.minutes = Number(t.dataset.v); return;
      case "start": return startSession(sheetState.minutes);
      case "acct": return toggleAcct(t);
      case "browse": return startSession(null);
      case "extra": await store.update("settings", (s) => { const ex = s.extra && s.extra.date === YW.today() ? s.extra.min : 0; s.extra = { date: YW.today(), min: ex + 15 }; }); closeSheet(); return openSheet();
      case "leave": location.href = "about:blank"; return;
    }
  }

  function onKey(e) {
    // Arrow keys, Esc and Enter in the search box are handled by YW.ui.suggest.
    if (e.key === "Escape" && (els.root.classList.contains("drawer") || R.querySelector(".tn-dd:not([hidden])"))) { closeDrawer(); closeMoods(); }
    else if (e.key === "Escape" && R.querySelector(".line.has-open")) collapseCards();
    if (e.key === "Enter" && e.target.id === "goal" && sheetState) startSession(sheetState.minutes);
    e.stopPropagation(); // keep YouTube's keyboard shortcuts out of our inputs
  }

  // ---------------- boot ----------------
  if (shouldTakeOver()) mount();
  YW.app = { mount, openSheet, go, route, toggleTopNav, renderSide, row, remember, secH, skeletonRow, savedSet, toast, frozen, lead: (pool) => { leadState = { pool, page: 0, focus: 0, signedOut: !yt.signedIn() }; renderLead(); } };
})();
