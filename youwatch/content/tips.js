// Coach marks: a spotlight tour shown once per place (Home, Watch, Library) after onboarding, plus a few
// one-time tips in context. Settings › General › Tips turns all of it off; Replay tour shows them again.
// State: chrome.storage.local "tips" = { off, seen: { id: time } }. Targets live in other shadow roots,
// so each step names a host id and a selector, with fallbacks (sidebar vs top bar).
window.YW = window.YW || {};
YW.tips = (() => {
  if (window.top !== window) return { replay() {}, isActive: () => false };
  const L = chrome.storage.local;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const report = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "tips", ctx }); } catch (x) {} };
  const MOD = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl";
  const T = (host, sel) => ({ host, sel });
  const APP = "youwatch-root", OVER = "yw-over";

  const TOURS = {
    home: [
      { at: [T(APP, ".side .nav[data-act=mood]"), T(APP, ".tn-moods")], t: "Your moods", b: "Each mood is its own Home." },
      { at: [T(APP, ".tr-budget"), T(APP, ".tn-budget")], t: "Time left today", b: "Hover for your goal and minutes." },
      { at: [T(APP, ".rf-btn")], t: "Fresh picks", b: "Home stays put until you refresh." },
      { at: [T(APP, ".main .card"), T(APP, ".main [data-act=topath]")], t: "Save or plan", b: "Saves fade after 14 days.", pad: 4 },
      { at: [T(APP, ".side-search"), T(APP, ".tn-search")], t: "Search", kb: [[MOD + " K", "Command palette"]] },
      { at: [T(APP, ".side .nav[data-act=settings]"), T(APP, ".tn-more")], t: "Settings", b: "Tips and this tour live here." }
    ],
    watch: [
      { at: [T(OVER, ".rail [data-act=cinema]")], t: "Room cinema", kb: [["R", ""]] },
      { at: [T(OVER, ".cchrome [data-act=lock]")], t: "Lock controls", kb: [["X", "Unlock"]] },
      { at: [T(OVER, ".rail [data-act=transcript]")], t: "Side panel", b: "Transcript, Summary and Ask.", kb: [["⇧T", ""]] },
      { at: [T(OVER, ".rail [data-act=rail-draw]")], t: "Draw on frame", b: "Snaps save to Notes.", kb: [["B", ""]] },
      { at: [T(OVER, ".rail [data-act=togglenotes]")], t: "Notes", kb: [["N", ""]] },
      { at: [T(OVER, ".rail [data-act=rail-chapters]")], t: "Chapters" },
      { at: [T(OVER, ".rail [data-act=rail-ai]")], t: "Checks", b: "Clickbait check and Quiz me." }
    ],
    library: [
      { at: [T(APP, ".side .nav[data-act=shelves]")], t: "Shelves" },
      { at: [T(APP, ".side .nav[data-act=library]")], t: "Paths", b: "Watch a topic in order." },
      { at: [T(APP, ".side .nav[data-act=notes]")], t: "Notes", b: "Every note and snap, by video." }
    ]
  };
  // One-time tips, shown the first time their target appears.
  const ONCE = [
    { id: "once.quiz", at: [T("yw-ai", ".pill")], t: "Quiz me", b: "Three questions on what you just watched." },
    { id: "once.budget", at: [T(APP, ".sheet [data-act=extra]")], t: "Budget used", b: "Take 15 more, or call it a day.", sheet: true }
  ];

  // ---------- state ----------
  let st = { off: false, seen: {} }, ob = {}, loaded = false;
  const load = async () => {
    try { const r = await L.get(["tips", "onboard"]); st = { off: false, seen: {}, ...(r.tips || {}) }; ob = r.onboard || {}; loaded = true; } catch (e) { /* context gone */ }
  };
  try { chrome.storage.onChanged.addListener((ch, area) => { if (area !== "local") return; if (ch.tips) st = { off: false, seen: {}, ...(ch.tips.newValue || {}) }; if (ch.onboard) ob = ch.onboard.newValue || {}; if (ch.tips && st.off && cur) end(); }); } catch (e) {}
  const save = () => L.set({ tips: st }).catch(() => {});

  // ---------- targets ----------
  // The watch rail fades in only on hover; the tour reveals it, so its opacity doesn't count.
  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
    if (el.closest(".rail")) return getComputedStyle(el).display !== "none";
    return el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : getComputedStyle(el).visibility !== "hidden";
  }
  const reveal = (el) => { const rail = el && el.closest(".rail"); if (rail && !rail.classList.contains("show")) rail.classList.add("show"); };
  function find(list) {
    for (const { host, sel } of list) {
      const h = document.getElementById(host), root = h && h.shadowRoot;
      if (!root) continue;
      for (const el of root.querySelectorAll(sel)) if (visible(el)) return el;
    }
    return null;
  }
  async function waitFor(list, ms) {
    const t0 = Date.now();
    for (;;) { const el = find(list); if (el || Date.now() - t0 > ms) return el; await new Promise((r) => setTimeout(r, 150)); }
  }

  // ---------- overlay ----------
  const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; margin: 0; padding: 0; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
.tp { --e-morph: cubic-bezier(.65,0,.35,1); --e-out: cubic-bezier(.2,.8,.2,1); position: fixed; inset: 0; z-index: 2147483640; pointer-events: none;
  font-family: var(--yw-font, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif); color: #F5F5F7; -webkit-font-smoothing: antialiased; font-size: 14px; line-height: 1.4;
  animation: tpIn .28s var(--e-out); }
.tp.out { transition: opacity .22s; opacity: 0; }
@keyframes tpIn { from { opacity: 0 } }
svg.dim { position: absolute; inset: 0; width: 100%; height: 100%; }
.blk { position: absolute; inset: 0; pointer-events: auto; }
.pulse { position: absolute; border-radius: 18px; box-shadow: 0 0 0 2px rgba(255,255,255,.75); pointer-events: none; }
.pulse::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: 0 0 0 2px rgba(255,255,255,.6); animation: pulse 1.6s ease-out infinite; }
@keyframes pulse { from { transform: scale(1); opacity: .6; } to { transform: scale(1.18); opacity: 0; } }
.tc { position: absolute; left: 0; top: 0; width: 300px; padding: 18px 20px 14px; border-radius: 22px; pointer-events: auto;
  background: rgba(28,27,32,.84); border: 1px solid rgba(255,255,255,.16); backdrop-filter: blur(40px) saturate(1.6); -webkit-backdrop-filter: blur(40px) saturate(1.6);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.14), 0 30px 80px rgba(0,0,0,.5); transition: transform .42s var(--e-morph); will-change: transform; }
.tc.jump { transition: none; }
.tc .bd { animation: bdIn .3s var(--e-out); }
@keyframes bdIn { from { opacity: 0; transform: translateY(6px); } }
.tc h3 { font-size: 16px; font-weight: 650; letter-spacing: -.01em; }
.tc p { color: rgba(245,245,247,.66); margin-top: 4px; }
.kbs { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; color: rgba(245,245,247,.66); font-size: 13px; }
.kbs span { display: inline-flex; align-items: center; gap: 7px; }
kbd { font: 600 11px/1 inherit; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 7px; display: inline-grid; place-items: center; background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.14); color: #F5F5F7; }
.ft { display: flex; align-items: center; justify-content: space-between; margin-top: 14px; }
.dots { display: flex; gap: 5px; }
.dots i { width: 5px; height: 5px; border-radius: 5px; background: rgba(255,255,255,.25); transition: width .3s var(--e-morph), background .3s; }
.dots i.on { width: 16px; background: #fff; }
.bt { display: flex; gap: 4px; align-items: center; }
.skip { height: 34px; padding: 0 12px; border-radius: 999px; color: rgba(245,245,247,.6); font-size: 13px; font-weight: 500; }
.skip:hover { color: #fff; background: rgba(255,255,255,.08); }
.nx { height: 34px; padding: 0 16px; border-radius: 999px; background: #fff; color: #0A0A0B; font-weight: 600; font-size: 13px; }
:focus-visible { outline: 2px solid rgba(255,255,255,.85); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .tc { transition: none; } .pulse::after { animation: none; } .tp { animation: none; } }`;

  let host = null, R = null, cur = null; // cur: { id, steps, i, el, hole, raf, paused }
  const $ = (q) => R.querySelector(q);

  function build() {
    host = document.createElement("div"); host.id = "yw-tips";
    R = host.attachShadow({ mode: "open" });
    R.innerHTML = `<style>${STYLE}</style><div class="tp">
      <svg class="dim"><defs><mask id="tpm"><rect width="100%" height="100%" fill="white"/><rect class="hole" rx="16" fill="black"/></mask></defs><rect width="100%" height="100%" fill="rgba(0,0,0,.55)" mask="url(#tpm)"/></svg>
      <div class="blk"></div><div class="pulse"></div>
      <div class="tc" role="dialog" aria-live="polite"><div class="bd"></div>
        <div class="ft"><div class="dots"></div><div class="bt"><button class="skip" data-t="skip">Skip</button><button class="nx" data-t="next">Next</button></div></div></div></div>`;
    document.documentElement.appendChild(host);
    ["keydown", "keypress", "keyup"].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));
    R.addEventListener("click", (e) => {
      const b = e.target.closest("[data-t]"); if (!b) return;
      e.stopPropagation();
      if (b.dataset.t === "skip") end(); else nextStep();
    });
  }

  const ease = (k) => (k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  function setHole(h) {
    const r = $(".hole"), p = $(".pulse"), rad = Math.min(16, h.h / 2);
    r.setAttribute("x", h.x); r.setAttribute("y", h.y); r.setAttribute("width", h.w); r.setAttribute("height", h.h); r.setAttribute("rx", rad);
    Object.assign(p.style, { left: h.x + "px", top: h.y + "px", width: h.w + "px", height: h.h + "px", borderRadius: rad + "px" });
    const W = innerWidth, H = innerHeight;
    $(".blk").style.clipPath = `path(evenodd, "M0 0H${W}V${H}H0Z M${h.x} ${h.y}h${h.w}v${h.h}h${-h.w}Z")`;
  }
  function rectOf(el, pad) {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left - pad), y: Math.round(r.top - pad), w: Math.round(r.width + pad * 2), h: Math.round(r.height + pad * 2) };
  }
  function tweenHole(to) {
    const from = cur.hole;
    if (!from || RM.matches) { cur.hole = to; setHole(to); return; }
    const t0 = performance.now(), id = ++cur.tw;
    const step = (t) => {
      if (!cur || cur.tw !== id) return;
      const k = Math.min(1, (t - t0) / 420), e = ease(k);
      cur.hole = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, w: from.w + (to.w - from.w) * e, h: from.h + (to.h - from.h) * e };
      setHole(cur.hole);
      if (k < 1) requestAnimationFrame(step); else cur.tw = 0;
    };
    requestAnimationFrame(step);
  }
  // Card beside the target on whichever side has room, always inside the viewport.
  function placeCard(h) {
    const c = $(".tc"), W = c.offsetWidth, Hh = c.offsetHeight, m = 16, g = 16;
    const cy = h.y + h.h / 2 - Hh / 2, cx = h.x + h.w / 2 - W / 2;
    const opts = [[h.x + h.w + g, cy], [h.x - g - W, cy], [cx, h.y + h.h + g], [cx, h.y - g - Hh]];
    const fits = ([x, y]) => x >= m && y >= m && x + W <= innerWidth - m && y + Hh <= innerHeight - m;
    let [x, y] = opts.find(fits) || opts[2];
    x = Math.max(m, Math.min(innerWidth - W - m, x)); y = Math.max(m, Math.min(innerHeight - Hh - m, y));
    c.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  // Follows the target while it moves (layout shifts, scroll, resize).
  function follow() {
    if (!cur) return;
    const s = cur.steps[cur.i];
    if (cur.el && !cur.el.isConnected) cur.el = find(s.at);
    reveal(cur.el);
    if (cur.el && !cur.tw) {
      const h = rectOf(cur.el, s.pad ?? 6), o = cur.hole;
      if (!o || Math.abs(o.x - h.x) + Math.abs(o.y - h.y) + Math.abs(o.w - h.w) + Math.abs(o.h - h.h) > 1) { cur.hole = h; setHole(h); placeCard(h); }
    }
    cur.raf = requestAnimationFrame(follow);
  }

  async function show(i) {
    if (!cur) return;
    for (; i < cur.steps.length; i++) {
      const el = await waitFor(cur.steps[i].at, 1500);
      if (!cur) return;
      if (el) break;
    }
    if (i >= cur.steps.length) return end();
    const s = cur.steps[i], el = find(s.at);
    cur.i = i; cur.el = el; reveal(el);
    const last = i === cur.steps.length - 1 || !cur.steps.slice(i + 1).some((x) => find(x.at));
    $(".bd").outerHTML = `<div class="bd"><h3>${esc(s.t)}</h3>${s.b ? `<p>${esc(s.b)}</p>` : ""}${s.kb ? `<div class="kbs">${s.kb.map(([k, l]) => `<span>${k.split(" ").map((x) => `<kbd>${esc(x)}</kbd>`).join("")}${l ? esc(l) : ""}</span>`).join("")}</div>` : ""}</div>`;
    const total = cur.steps.length;
    $(".dots").innerHTML = total > 1 ? Array.from({ length: total }, (_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("") : "";
    $(".nx").textContent = last ? "Done" : "Next";
    $(".skip").hidden = last || total < 2;
    const h = rectOf(el, s.pad ?? 6);
    const c = $(".tc"); if (!cur.hole) c.classList.add("jump");
    tweenHole(h); placeCard(h);
    if (c.classList.contains("jump")) { c.getBoundingClientRect(); c.classList.remove("jump"); }
    setTimeout(() => cur && $(".nx").focus({ preventScroll: true }), 60);
  }
  function nextStep() { if (cur) show(cur.i + 1); }
  function prevStep() { if (cur && cur.i > 0) show(cur.i - 1); }

  async function start(id, steps) {
    if (cur || !steps.length) return;
    const avail = steps.filter((s) => find(s.at));
    if (!avail.length) return;
    st.seen[id] = Date.now(); save(); // shown once, even if the page changes mid-tour
    cur = { id, steps: avail, i: 0, el: null, hole: null, tw: 0, raf: 0, paused: null };
    if (location.pathname === "/watch") { const v = document.querySelector("#movie_player video, video"); if (v && !v.paused) { v.pause(); cur.paused = v; } }
    build();
    cur.raf = requestAnimationFrame(follow);
    await show(0);
  }
  function end() {
    if (!cur) return;
    cancelAnimationFrame(cur.raf);
    const v = cur.paused; cur = null;
    if (v) v.play().catch(() => {});
    const h = host; host = null;
    if (h) { const tp = h.shadowRoot.querySelector(".tp"); tp.classList.add("out"); setTimeout(() => h.remove(), 240); }
  }

  // Clicking the highlighted control does its job and moves the tour on.
  window.addEventListener("click", (e) => {
    if (!cur || !cur.el) return;
    if (e.composedPath().includes(cur.el)) setTimeout(nextStep, 160);
  }, true);
  window.addEventListener("keydown", (e) => {
    if (!cur) return;
    const k = e.key;
    if (k !== "Escape" && k !== "Enter" && k !== "ArrowRight" && k !== "ArrowLeft") return;
    const t = e.composedPath()[0];
    if (t && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (k === "Escape") end(); else if (k === "ArrowLeft") prevStep(); else nextStep();
  }, true);
  addEventListener("resize", () => { if (cur && cur.el) { const h = rectOf(cur.el, cur.steps[cur.i].pad ?? 6); cur.hole = h; setHole(h); placeCard(h); } });

  // ---------- when to show ----------
  const appRoot = () => { const h = document.getElementById(APP); return h && h.shadowRoot; };
  function place() {
    if (location.pathname === "/watch") return "watch";
    if (location.pathname !== "/" || !appRoot()) return null;
    const v = new URLSearchParams(location.search).get("yw");
    if (!v || v === "home") return "home";
    if (["shelves", "library", "notes"].includes(v)) return "library";
    return null;
  }
  function blocked(allowSheet) {
    if (document.fullscreenElement || document.hidden) return true;
    if (YW.onboard && YW.onboard.isOpen()) return true;
    if (YW.palette && YW.palette.isOpen && YW.palette.isOpen()) return true;
    const ar = appRoot();
    if (!allowSheet && ar && ar.querySelector(".root.sheet-open, .root.drawer")) return true;
    if (YW.sketch && YW.sketch.isOpen && YW.sketch.isOpen()) return true;
    return false;
  }
  function ready(p) {
    if (p === "home") { const ar = appRoot(); return !!find(TOURS.home[0].at) && !!(ar && ar.querySelector(".main .card, .main [data-act=topath], .main .sec")); }
    if (p === "watch") { const v = document.querySelector("#movie_player video, video"); return !!find(TOURS.watch[2].at) && !!v && v.currentTime > 2; }
    if (p === "library") return !!find(TOURS.library[0].at);
    return false;
  }
  let calm = 0, busy = false;
  async function tick() {
    if (busy || cur || document.hidden) return;
    busy = true;
    try {
      if (!loaded) await load();
      if (st.off || ob.pending) return;
      for (const o of ONCE) if (!st.seen[o.id] && !blocked(o.sheet) && find(o.at)) return void (await start(o.id, [o]));
      const p = place();
      if (!p || st.seen["tour." + p] || blocked(false) || !ready(p)) { calm = 0; return; }
      if (++calm < 2) return; // the page has to sit still for a moment first
      calm = 0;
      await start("tour." + p, TOURS[p]);
    } catch (e) { report(e, "tick"); }
    finally { busy = false; }
  }
  setInterval(tick, 1200);

  async function replay() {
    await load();
    st = { off: false, seen: {} }; await save();
    calm = 1;
    if (location.pathname === "/" && YW.app && YW.app.go && place() !== "home") YW.app.go("home");
    else if (location.pathname !== "/" && location.pathname !== "/watch") location.href = "/";
  }
  async function setOff(off) { await load(); st.off = !!off; await save(); if (off) end(); }

  // ---------- Settings › General ----------
  YW.settingsRows = YW.settingsRows || {};
  (YW.settingsRows.general = YW.settingsRows.general || []).push((el) => {
    const box = document.createElement("div");
    box.innerHTML = `<div class="set-row"><div><b>Tips</b></div><button class="toggle ${st.off ? "" : "on"}" aria-label="Tips"></button></div>
      <div class="set-row"><div><b>Replay tour</b></div><button class="btn-glass" data-tp="tour">Replay tour</button></div>
      <div class="set-row"><div><b>Replay intro</b></div><button class="btn-glass" data-tp="intro">Replay intro</button></div>`;
    const tg = box.querySelector(".toggle");
    load().then(() => tg.classList.toggle("on", !st.off));
    tg.addEventListener("click", async (e) => { e.stopPropagation(); const on = !tg.classList.contains("on"); tg.classList.toggle("on", on); await setOff(!on); });
    box.querySelector("[data-tp=tour]").addEventListener("click", (e) => { e.stopPropagation(); replay(); });
    box.querySelector("[data-tp=intro]").addEventListener("click", (e) => { e.stopPropagation(); YW.onboard && YW.onboard.open({ setup: false }); });
    el.append(...box.children);
  });

  // Palette entries (commands.js loads after this file).
  setTimeout(() => {
    try {
      if (!YW.commands || !YW.commands.register) return;
      YW.commands.register({ id: "tips.replay", title: "Replay tour", section: "YouWatch", icon: "sparkle", keywords: "tips help tutorial coach marks", run: () => replay() });
      YW.commands.register({ id: "onboard.replay", title: "Replay intro", section: "YouWatch", icon: "play", keywords: "welcome onboarding setup intro", run: () => YW.onboard && YW.onboard.open() });
    } catch (e) { report(e, "commands"); }
  }, 0);

  return { replay, setOff, start, end, isActive: () => !!cur };
})();
