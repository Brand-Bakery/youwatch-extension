// Subscriptions page: resting the pointer on a channel for 1.5 s (0.75 s when its data is already cached) opens a small
// channel card next to the cursor. A small ring beside the cursor fills during the wait.
// One card node, reused. Data comes from memory, then local caches (chanPeek, chanMeta, topicVids), and only then
// from at most one browse per channel through YW.topicRank.channel (YW.yt's shared queue), which also refreshes
// chanMeta/topicVids for the rest of the app. Nothing is prefetched, scrolling never opens a card.
window.YW = window.YW || {};

YW.subsPeek = (() => {
  const L = chrome.storage.local;
  const DWELL = 1500, DWELL_CACHED = 750, FAST = 80, GRACE = 180, MEM_TTL = 12 * 36e5, PEEK_TTL = 30 * 864e5, PEEK_CAP = 500, FAIL_WAIT = 60e3, W = 380;
  const report = (e, ctx) => { try { if (YW.err) YW.err.report(e, { src: "subs-peek", ctx }); } catch (x) { /* never loop */ } };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 16) => (YW.icon ? YW.icon(n, s) : "");
  const fmtN = (n) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : String(n || "");
  const firstLine = (s) => (String(s || "").split(/\n+/).map((x) => x.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim()).find((x) => x.length > 2) || "").slice(0, 300);

  const ROW = ".sb-list [data-id]:not(button):not(a)"; // a row, tile or card of any Subscriptions view
  const STYLE = `
    .sp { position: absolute; left: 0; top: 0; z-index: 60; width: ${W}px; max-width: calc(100vw - 32px); box-sizing: border-box; border-radius: 26px; overflow: hidden; color: var(--text);
      background: linear-gradient(180deg, rgba(34,32,30,.80), rgba(18,17,16,.88)); border: 1px solid rgba(255,255,255,.16);
      box-shadow: 0 24px 70px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.12);
      opacity: 0; scale: .94; transform-origin: var(--sp-ox, left) var(--sp-oy, top); visibility: hidden; pointer-events: none;
      transition: opacity .12s ease, scale .12s ease, visibility 0s linear .12s; will-change: opacity, scale; }
    .sp.on { opacity: 1; scale: 1; visibility: visible; pointer-events: auto; transition: opacity .14s ease-out, scale .2s cubic-bezier(.2,.9,.25,1.05); backdrop-filter: blur(60px) saturate(180%) brightness(.8); -webkit-backdrop-filter: blur(60px) saturate(180%) brightness(.8); }
    .sp-ban { position: relative; height: 92px; background: rgba(255,255,255,.04); }
    .sp-ban img { width: 100%; height: 100%; object-fit: cover; display: block; opacity: 0; transition: opacity .3s; }
    .sp-ban img.on { opacity: 1; }
    .sp-ban::after { content: ""; position: absolute; inset: 0; background: linear-gradient(to bottom, rgba(10,10,11,0) 30%, rgba(10,10,11,.75)); pointer-events: none; }
    .sp-in { display: flex; flex-direction: column; gap: 14px; padding: 16px 18px 18px; }
    .sp:not(.nob) .sp-in { padding-top: 0; }
    .sp-h { display: flex; align-items: flex-end; gap: 14px; min-width: 0; color: inherit; text-decoration: none; }
    .sp:not(.nob) .sp-h { margin-top: -28px; position: relative; z-index: 1; }
    .sp-av { width: 60px; height: 60px; flex: none; border-radius: 50%; object-fit: cover; background: rgba(255,255,255,.08); box-shadow: 0 0 0 2px rgba(18,17,16,.9), 0 0 0 3px rgba(255,255,255,.14); display: grid; place-items: center; font-weight: 600; color: var(--dim); }
    .sp-id { min-width: 0; display: flex; flex-direction: column; gap: 4px; padding-bottom: 2px; }
    .sp-id b { font-size: 17px; font-weight: 600; letter-spacing: -.2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 6px; }
    .sp-id b span { overflow: hidden; text-overflow: ellipsis; }
    a.sp-h:hover b span { text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; }
    .sp-vf { flex: none; width: 15px; height: 15px; border-radius: 50%; background: rgba(255,255,255,.22); display: grid; place-items: center; font-style: normal; }
    .sp-st { font-size: 12.5px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sp-st i { font-style: normal; padding: 0 6px; color: var(--faint); }
    .sp-d { margin: 0; font-size: 13.5px; line-height: 1.5; color: rgba(245,245,247,.82); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
    .sp-v { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 10px; }
    .sp-v a { display: flex; flex-direction: column; gap: 6px; min-width: 0; color: inherit; text-decoration: none; }
    .sp-th { position: relative; aspect-ratio: 16 / 9; border-radius: 12px; overflow: hidden; background: rgba(255,255,255,.06); }
    .sp-th img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .25s ease; }
    .sp-v a:hover .sp-th img { transform: scale(1.04); }
    .sp-th em { position: absolute; right: 6px; bottom: 6px; font-style: normal; font-size: 11px; font-weight: 600; padding: 2px 6px; border-radius: 6px; background: rgba(0,0,0,.72); font-variant-numeric: tabular-nums; }
    .sp-vt { font-size: 12.5px; font-weight: 500; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .sp-va { font-size: 11.5px; color: var(--faint); margin-top: -3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sp .sk-l { height: 12px; border-radius: 6px; }
    .sp.short .sp-v > :nth-child(n+3) { display: none; }
    .sp.short .sp-d { -webkit-line-clamp: 1; }
    .sp-ring { position: absolute; left: 0; top: 0; z-index: 61; width: 22px; height: 22px; pointer-events: none; opacity: 0; transition: opacity .12s ease; will-change: transform, opacity; }
    .sp-ring.on { opacity: 1; transition-delay: .08s; }
    .sp-ring svg { display: block; transform: rotate(-90deg); filter: drop-shadow(0 1px 4px rgba(0,0,0,.6)); }
    .sp-ring circle { fill: none; stroke-width: 2.5; }
    .sp-ring .bg { stroke: rgba(255,255,255,.22); }
    .sp-ring .fg { stroke: #fff; stroke-linecap: round; stroke-dasharray: 50.27; stroke-dashoffset: 50.27; }
    .sp-ring.on .fg { animation: spFill var(--sp-d, 1.5s) linear forwards; }
    @keyframes spFill { to { stroke-dashoffset: 0; } }
  `;

  const mem = new Map();      // channel id -> { at, head, vids }
  const inflight = new Map(); // channel id -> promise
  const failed = new Map();   // channel id -> time of last failure
  let ring = null, ringRaf = 0, cachedIds = new Set(), cachedAt = 0, cachedBusy = false;
  let card = null, main = null, dwell = 0, leave = 0, leaving = false, want = "", showing = "", seq = 0, over = null;
  let armed = true, ax = 0, ay = 0, px = -1, py = -1, sx = -1, sy = -1;

  // ---------- data ----------
  let peekChain = Promise.resolve();
  function savePeek(id, head) {
    peekChain = peekChain.then(async () => {
      const cur = (await L.get("chanPeek")).chanPeek || {};
      cur[id] = head;
      const e = Object.entries(cur); if (e.length > PEEK_CAP) e.sort((a, b) => a[1].at - b[1].at).slice(0, e.length - PEEK_CAP).forEach(([k]) => delete cur[k]);
      await L.set({ chanPeek: cur });
    }).catch((e) => report(e, "save peek"));
  }
  function slim(h) {
    return { at: Date.now(), name: h.name || "", thumb: h.thumb || "", banner: h.banner || "", verified: !!h.verified, handle: h.handle || "", subsText: h.subsText || "", vidsText: h.vidsText || "", desc: firstLine(h.preview || h.desc) };
  }
  const vidOf = (v) => ({ id: v.id, title: v.title || "", duration: v.duration || "", age: v.age || "" });

  async function load(id, base) {
    const m = mem.get(id);
    if (m && Date.now() - m.at < MEM_TTL) return m;
    if (inflight.has(id)) return inflight.get(id);
    const p = (async () => {
      const peek = ((await L.get("chanPeek")).chanPeek || {})[id];
      const saved = peek && Date.now() - peek.at < PEEK_TTL ? peek : null;
      const recent = failed.get(id);
      let raw = null, ch = null;
      if (YW.topicRank && YW.topicRank.channel) {
        // a failure a minute ago: cache only, no new request
        ch = await YW.topicRank.channel(id, { fetch: !(recent && Date.now() - recent < FAIL_WAIT), onRaw: (j) => { raw = j; } });
      }
      let head, vids;
      if (raw && YW.chanPage && YW.chanPage._t) {
        const h = YW.chanPage._t.parseHead(raw, id);
        head = slim(h);
        vids = YW.chanPage._t.parseVideos(raw, h);
        savePeek(id, head);
      } else {
        const fromMeta = ch ? { name: ch.name, thumb: ch.thumb, handle: ch.handle, desc: firstLine(ch.desc), subsText: ch.subs ? fmtN(ch.subs) + " subscribers" : "" } : {};
        head = { ...base, ...strip(fromMeta), ...strip(saved || {}) };
        if (!head.desc) head.desc = base.desc || "";
        vids = (ch && ch.uploads) || [];
      }
      const out = { at: Date.now(), head, vids: vids.filter((v) => v && v.id).slice(0, 4).map(vidOf) };
      if (ch) mem.set(id, out);
      return out;
    })().catch((e) => { failed.set(id, Date.now()); throw e; }).finally(() => inflight.delete(id));
    inflight.set(id, p);
    return p;
  }
  const strip = (o) => { const r = {}; Object.entries(o).forEach(([k, v]) => { if (v !== "" && v != null && v !== false) r[k] = v; }); return r; };

  function baseOf(row) {
    const a = row.querySelector('a[href^="/channel/"]'), img = row.querySelector("img"), ab = row.querySelector(".sb-about:not(.sk)");
    const tip = (a && a.title) || "";
    return { name: a ? a.textContent.trim() : "", thumb: img ? img.getAttribute("src") : "", handle: (tip.match(/@[\w.-]+/) || [""])[0], subsText: (tip.match(/[\d.]+[KMB]? subscribers/) || [""])[0], desc: ab ? ab.textContent.trim() : "" };
  }

  // ---------- card ----------
  function ensure() {
    const root = main && main.getRootNode().querySelector(".root");
    if (!root) return null;
    if (card && card.parentNode === root) return card;
    card = document.createElement("div");
    card.className = "sp";
    card.innerHTML = `<style>${STYLE}</style><div class="sp-c"></div>`;
    card.addEventListener("pointerenter", stay);
    card.addEventListener("pointerleave", soon);
    card.addEventListener("click", onCardClick);
    root.appendChild(card);
    ring = document.createElement("div");
    ring.className = "sp-ring";
    ring.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><circle class="bg" cx="11" cy="11" r="8"/><circle class="fg" cx="11" cy="11" r="8"/></svg>';
    root.appendChild(ring);
    return card;
  }

  function avHTML(h) {
    return h.thumb ? `<img class="sp-av" src="${esc(h.thumb)}" alt="" referrerpolicy="no-referrer">` : `<span class="sp-av">${esc(((h.name || "?").trim()[0] || "?").toUpperCase())}</span>`;
  }
  function html(id, d, loading) {
    const h = d.head;
    const stats = [h.handle, h.subsText, h.vidsText].filter(Boolean).map(esc).join("<i>·</i>");
    const vids = loading
      ? `<div class="sp-v">${'<div><div class="sp-th sk"></div><div class="sk sk-l" style="margin-top:8px;width:80%"></div></div>'.repeat(4)}</div>`
      : d.vids.length ? `<div class="sp-v">${d.vids.map((v) => `<a href="/watch?v=${esc(v.id)}" data-sp="play" data-id="${esc(v.id)}">
          <div class="sp-th"><img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">${v.duration ? `<em>${esc(v.duration)}</em>` : ""}</div>
          <div class="sp-vt" title="${esc(v.title)}">${esc(v.title)}</div>${v.age ? `<div class="sp-va">${esc(v.age)}</div>` : ""}</a>`).join("")}</div>` : "";
    return `${h.banner ? `<div class="sp-ban"><img alt="" referrerpolicy="no-referrer"></div>` : ""}
      <div class="sp-in">
        <a class="sp-h" href="/channel/${esc(id)}">${avHTML(h)}<div class="sp-id"><b><span>${esc(h.name)}</span>${h.verified ? `<i class="sp-vf">${ic("check", 10)}</i>` : ""}</b>${stats ? `<div class="sp-st">${stats}</div>` : ""}</div></a>
        ${h.desc ? `<p class="sp-d">${esc(h.desc)}</p>` : ""}
        ${vids}
      </div>`;
  }
  function paint(id, d, loading) {
    const c = card.querySelector(".sp-c");
    c.innerHTML = html(id, d, loading);
    card.classList.toggle("nob", !d.head.banner);
    const b = c.querySelector(".sp-ban img");
    if (b) { b.onload = () => b.classList.add("on"); b.onerror = () => { b.parentNode.remove(); card.classList.add("nob"); }; b.src = d.head.banner; }
    const av = c.querySelector("img.sp-av");
    if (av) av.onerror = () => { av.outerHTML = `<span class="sp-av">${esc(((d.head.name || "?").trim()[0] || "?").toUpperCase())}</span>`; };
  }

  // Just right of the pointer, top edge a little above it. Flips left or up to stay inside the window.
  function place() {
    if (!card) return;
    const root = card.parentNode.getBoundingClientRect(), mr = main.getBoundingClientRect();
    const vw = Math.min(innerWidth, root.right), vh = Math.min(innerHeight, root.bottom);
    const left = Math.max(mr.left, 0) + 12, right = vw - 12, top = Math.max(mr.top, 0) + 12, bottom = Math.min(mr.bottom, vh) - 12;
    card.classList.remove("short");
    if (card.offsetHeight > bottom - top) card.classList.add("short");
    const w = card.offsetWidth, h = card.offsetHeight, gap = 18;
    let x = ax + gap, ox = "left";
    if (x + w > right) { x = ax - gap - w; ox = "right"; }
    x = Math.max(left, Math.min(x, right - w));
    let y = ay - 28, oy = "top";
    if (y + h > bottom) { y = Math.max(top, bottom - h); oy = ay > y + h / 2 ? "bottom" : "top"; }
    y = Math.max(top, y);
    card.style.setProperty("--sp-ox", ox); card.style.setProperty("--sp-oy", oy);
    card.style.transform = `translate(${Math.round(x - root.left)}px, ${Math.round(y - root.top)}px)`;
  }

  async function show(id, row) {
    if (!ensure()) return;
    stay();
    const my = ++seq;
    showing = id;
    const base = baseOf(row);
    const wasOn = card.classList.contains("on");
    ax = px; ay = py; // the card opens where the pointer rested and stays put while it is read
    const m = mem.get(id);
    let d = m && Date.now() - m.at < MEM_TTL ? m : null;
    let p = null;
    if (!d) {
      // cached channels answer from storage in a few ms: wait that long so the card opens complete, no skeleton flash
      p = load(id, base).catch((e) => { report(e, "load"); return { head: base, vids: [] }; });
      d = await Promise.race([p, new Promise((r) => setTimeout(r, FAST))]);
      if (my !== seq || showing !== id || !row.isConnected) return;
    }
    if (wasOn) { card.style.transition = "none"; card.classList.remove("on"); } // another channel's card: replay the open
    paint(id, d || { head: base, vids: [] }, !d);
    place();
    if (wasOn) { void card.offsetWidth; card.style.transition = ""; }
    card.classList.add("on");
    if (d) return;
    d = await p;
    if (my !== seq || showing !== id || !row.isConnected) return;
    paint(id, d, false);
    place();
  }

  function close() {
    clearTimeout(leave); leaving = false;
    showing = ""; seq++;
    if (card) card.classList.remove("on");
  }
  function hide() { clearTimeout(dwell); want = ""; stopRing(); close(); }
  function soon() { if (!showing || leaving) return; leaving = true; leave = setTimeout(close, GRACE); }
  function stay() { clearTimeout(leave); leaving = false; }

  async function onCardClick(e) {
    const a = e.target.closest("a"); if (!a) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.dataset.sp === "play") {
      e.preventDefault(); e.stopPropagation();
      hide();
      try {
        const s = YW.store ? await YW.store.get("session") : null;
        if (YW.sessionActive && !YW.sessionActive(s) && YW.app && YW.app.openSheet) return YW.app.openSheet();
      } catch (x) { report(x, "session"); }
      location.href = "/watch?v=" + encodeURIComponent(a.dataset.id);
      return;
    }
    hide(); // channel link: chanpage's root click handler opens it in place
  }

  // ---------- wait ring ----------
  function moveRing() {
    ringRaf = 0;
    if (!ring || !ring.classList.contains("on")) return;
    const r = ring.parentNode.getBoundingClientRect();
    ring.style.transform = `translate(${Math.round(px - r.left + 14)}px, ${Math.round(py - r.top + 14)}px)`;
  }
  function startRing(ms) {
    if (!ensure()) return;
    ring.classList.remove("on");
    ring.style.setProperty("--sp-d", ms + "ms");
    void ring.offsetWidth; // restart the fill
    ring.classList.add("on");
    moveRing();
  }
  function stopRing() { if (ring) ring.classList.remove("on"); }

  // Channels whose card needs no request: memory, or fresh chanMeta + topicVids (the same rule YW.topicRank.channel uses).
  function refreshCached() {
    if (cachedBusy || Date.now() - cachedAt < 60e3) return;
    cachedBusy = true;
    L.get(["chanMeta", "topicVids"]).then((r) => {
      const meta = r.chanMeta || {}, up = r.topicVids || {}, now = Date.now(), ids = new Set();
      Object.keys(up).forEach((id) => { if (up[id] && now - up[id].at < 12 * 36e5 && meta[id] && now - meta[id].at < 30 * 864e5) ids.add(id); });
      cachedIds = ids; cachedAt = now;
    }).catch((e) => report(e, "cache ids")).finally(() => { cachedBusy = false; });
  }
  const isCached = (id) => { const m = mem.get(id); return (m && Date.now() - m.at < MEM_TTL) || cachedIds.has(id); };

  // ---------- hover ----------
  function enter(row) {
    over = row;
    const id = row.dataset.id;
    if (id === showing) { stay(); return; }
    soon();
    if (id === want) return;
    clearTimeout(dwell);
    want = id;
    const wait = isCached(id) ? DWELL_CACHED : DWELL;
    if (armed) startRing(wait);
    dwell = setTimeout(() => {
      want = "";
      stopRing();
      if (!armed || over !== row || !row.isConnected || row.classList.contains("gone")) return;
      show(id, row).catch((e) => report(e, "show"));
    }, wait);
  }
  function away() {
    over = null;
    clearTimeout(dwell); want = ""; stopRing();
    soon();
  }

  function wire(m) {
    main = m;
    if (m.dataset.spWired) return;
    m.dataset.spWired = "1";
    m.addEventListener("pointermove", (e) => {
      px = e.clientX; py = e.clientY;
      if (want && !ringRaf) ringRaf = requestAnimationFrame(moveRing);
      // Chrome sends still moves after a scroll; only real movement counts
      if (!armed && Math.abs(px - sx) + Math.abs(py - sy) > 4) {
        armed = true;
        const row = e.pointerType !== "touch" && e.target.closest && e.target.closest(ROW);
        if (row && !row.classList.contains("gone") && !e.target.closest(".sb-last, .sb-st, [data-sb]")) enter(row);
      }
    }, { passive: true });
    m.addEventListener("pointerover", (e) => {
      if (e.pointerType === "touch" || !m.querySelector(".sb-list")) return;
      refreshCached();
      if (m.querySelector(".sb-list.sel")) { away(); return; } // picking channels for bulk unsubscribe
      const row = e.target.closest && e.target.closest(ROW);
      if (row && !row.classList.contains("gone") && !e.target.closest(".sb-last, .sb-st, [data-sb]")) enter(row);
      else away();
    });
    m.addEventListener("pointerleave", away);
    m.addEventListener("pointerdown", () => { if (showing || want) hide(); });
    m.addEventListener("scroll", () => {
      armed = false; sx = px; sy = py;
      if (want || showing) hide();
    }, { passive: true, capture: true });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && showing) hide(); });
    window.addEventListener("blur", () => { if (showing || want) hide(); });
  }

  // load + cached: the Subscriptions card view fills from the same memory and disk caches
  const cached = (id) => { const m = mem.get(id); return m && Date.now() - m.at < MEM_TTL ? m : null; };
  return { wire, hide, load, cached };
})();
