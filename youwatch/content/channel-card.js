// Channel card at the top of the watch page's right column: avatar, name, subscribers. Grows downward.
// Expanding it loads the channel's about text and latest uploads with one InnerTube call
// through YW.yt's shared queue (nothing is fetched while it stays collapsed).
// "Add to mood" writes settings.moods[key].channels, the same list the Settings channel picker uses.
(function () {
  if (window.top !== window) return;
  const { store, icon, ui } = YW;
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isWatch = () => location.pathname === "/watch";
  const vid = () => new URLSearchParams(location.search).get("v");
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const VIDEOS_TAB = "EgZ2aWRlb3PyBgQKAjoA";

  const S = { info: null, vid: null, cid: "", openCid: "", data: new Map(), loading: "", err: "", settings: null, html: "", tries: 0 };
  let host = null, root = null, el = null, pop = null, timer = null;

  const CSS = `
    .cc { width: 100%; box-sizing: border-box; margin-bottom: 14px; display: flex; flex-direction: column; border-radius: 26px; overflow: hidden; color: var(--text);
      background: linear-gradient(180deg, rgba(34,32,30,.74), rgba(18,17,16,.82)); backdrop-filter: blur(60px) saturate(180%) brightness(.8); -webkit-backdrop-filter: blur(60px) saturate(180%) brightness(.8);
      border: 1px solid rgba(255,255,255,.16); box-shadow: 0 24px 70px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.12); }
    .ci { gap: 14px; -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent); overscroll-behavior: contain; }
    .ci > * { flex: none; }
    .ci-load { height: 120px; }
    .ci .stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .ci .stat { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding: 10px 14px; border-radius: 16px; background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.1); }
    .ci .stat b { font-size: 16px; font-weight: 600; letter-spacing: -.2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ci .stat span { font-size: 11px; color: var(--faint); text-transform: uppercase; letter-spacing: .6px; }
    .ci .when { font-size: 13px; color: var(--dim); }
    .ci .desc { font-size: 14px; line-height: 1.55; color: rgba(245,245,247,.86); word-break: break-word; display: flex; flex-direction: column; gap: 10px; }
    .ci .desc p { margin: 0; white-space: pre-line; }
    .ci .desc a { color: #9ecbff; text-decoration: none; } .ci .desc a:hover { text-decoration: underline; }
    .ci .tchip { cursor: pointer; }
    .ci .tags { display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 18px; }
    .ci .tags span { font-size: 12.5px; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,.08); color: var(--dim); }
    .cc.open .cc-b { max-height: var(--cc-max, 70vh); overflow-y: auto; scrollbar-width: none; }
    .cc-h { width: 100%; display: flex; align-items: center; gap: 14px; padding: 14px 18px 14px 14px; text-align: left; transition: background .15s; }
    .cc-h { cursor: pointer; }
    .cc-h:hover { background: rgba(255,255,255,.04); }
    .cc-link { flex: 1; min-width: 0; display: flex; align-items: center; gap: 14px; color: inherit; text-decoration: none; border-radius: 12px; }
    a.cc-link:hover b { text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; }
    a.cc-link:focus-visible { outline: none; box-shadow: 0 0 0 2px rgba(255,255,255,.35); }
    .cc-chev { width: 32px; height: 32px; margin-right: -8px; border-radius: 50%; place-items: center; }
    .cc-chev:hover { background: rgba(255,255,255,.08); color: var(--dim); }
    .cc-chev:focus-visible { outline: none; box-shadow: 0 0 0 2px rgba(255,255,255,.35); }
    .cc-h:focus-visible, .cc-up:focus-visible, .cc-acts button:focus-visible { outline: none; box-shadow: inset 0 0 0 2px rgba(255,255,255,.35); }
    .cc-av { flex: none; width: 44px; height: 44px; border-radius: 50%; object-fit: cover; background: rgba(255,255,255,.12); display: grid; place-items: center; font-weight: 600; color: var(--dim); }
    .cc-nm { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
    .cc-nm b { font-size: 16px; font-weight: 600; letter-spacing: -.2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cc-nm span { font-size: 13px; color: var(--dim); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cc-chev { flex: none; display: grid; color: var(--faint); transform: rotate(-90deg); transition: transform .28s cubic-bezier(.22,.9,.24,1); }
    .cc.open .cc-chev { transform: rotate(90deg); }
    .cc-b { display: flex; flex-direction: column; gap: 12px; padding: 4px 18px 14px; animation: ccIn .3s cubic-bezier(.22,.9,.24,1); }
    @keyframes ccIn { from { opacity: 0; transform: translateY(6px); } }
    .cc-b .label + * { margin-top: -4px; }
    .cc-b .label:not(:first-child) { margin-top: 8px; }
    .cc-about { font-size: 14px; line-height: 1.5; color: rgba(245,245,247,.75); display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
    .cc-ups { display: flex; flex-direction: column; gap: 2px; margin: 0 -8px; }
    .cc-up { display: grid; grid-template-columns: 112px 1fr; gap: 12px; align-items: center; padding: 6px 8px; border-radius: 12px; text-align: left; transition: background .15s; }
    .cc-up:hover { background: rgba(255,255,255,.06); }
    .cc-th { position: relative; aspect-ratio: 16 / 9; border-radius: 10px; overflow: hidden; background: rgba(255,255,255,.06); }
    .cc-th img { width: 100%; height: 100%; object-fit: cover; }
    .cc-th i { position: absolute; right: 5px; bottom: 5px; padding: 2px 5px; border-radius: 5px; background: rgba(0,0,0,.72); font-size: 11px; font-weight: 600; line-height: 1.2; font-style: normal; font-variant-numeric: tabular-nums; }
    .cc-up b { font-size: 13.5px; font-weight: 600; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .cc-up span { display: block; margin-top: 4px; font-size: 12px; color: var(--faint); }
    .cc-acts { display: flex; padding-top: 4px; }
    .cc-acts .btn-glass { height: 42px; max-width: 100%; font-size: 14px; }
    .cc-acts .btn-glass svg { flex: none; }
    .cc-acts .btn-glass span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cc-sk { height: 14px; border-radius: 7px; }
    .cc-skr { display: grid; grid-template-columns: 112px 1fr; gap: 12px; align-items: center; }
    .cc-err { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 14px; color: var(--dim); }
    .cc-err .btn-glass { height: 36px; font-size: 13px; }
  `;
  const POP_CSS = `
    .cc-pop { position: fixed; z-index: 2147483003; width: 260px; padding: 8px; border-radius: 22px; display: flex; flex-direction: column; gap: 2px; overflow-y: auto; scrollbar-width: none; color: var(--text);
      background: linear-gradient(180deg, rgba(34,32,30,.88), rgba(20,19,18,.92)); backdrop-filter: blur(60px) saturate(170%) brightness(.8); -webkit-backdrop-filter: blur(60px) saturate(170%) brightness(.8);
      border: 1px solid rgba(255,255,255,.18); box-shadow: 0 24px 70px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.12); animation: ccPop .2s cubic-bezier(.22,.9,.24,1); }
    @keyframes ccPop { from { opacity: 0; transform: scale(.96); } }
    .cc-pop .label { padding: 8px 12px 6px; }
    .cc-mo { flex: none; display: flex; align-items: center; gap: 12px; height: 44px; padding: 0 12px; border-radius: 14px; font-size: 15px; font-weight: 500; color: rgba(245,245,247,.82); text-align: left; transition: background .12s, color .12s; }
    .cc-mo:hover, .cc-mo:focus-visible { background: rgba(255,255,255,.1); outline: none; }
    .cc-mo span { flex: 1; }
    .cc-mo .tick { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; border: 1px solid rgba(255,255,255,.26); transition: background .15s, border-color .15s; }
    .cc-mo.on { color: #fff; }
    .cc-mo.on .tick { background: #fff; border-color: #fff; color: #0A0A0B; }
    .cc-sep { flex: none; height: 1px; margin: 4px 12px; background: rgba(255,255,255,.10); }
    .cc-new { color: var(--dim); }
    .cc-new:disabled { opacity: .4; cursor: default; background: none; }
    .cc-in { cursor: text; background: rgba(255,255,255,.08); box-shadow: inset 0 0 0 1px rgba(255,255,255,.18); }
    .cc-in:hover { background: rgba(255,255,255,.08); }
    .cc-in input { flex: 1; min-width: 0; background: none; border: 0; outline: 0; font-size: 15px; color: var(--text); }
    .cc-in input::placeholder { color: var(--faint); }
    .cc-go { flex: none; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: #fff; color: #0A0A0B; }
  `;

  function makeHost(id, css) {
    const h = document.createElement("div");
    h.id = id;
    const r = h.attachShadow({ mode: "open" });
    r.innerHTML = `<div class="root wrap" style="position:static;inset:auto;z-index:auto"></div>`;
    const ready = ui.styleInto(r, css);
    ui.shieldKeys(h); // typing or Space here never reaches the YouTube player
    return { host: h, root: r, el: r.querySelector(".root"), ready };
  }

  // ---------- data ----------
  function pageOwner() {
    const o = document.querySelector("ytd-watch-metadata #owner");
    const a = o && o.querySelector("ytd-channel-name a");
    const img = o && o.querySelector("#avatar img");
    const src = (img && img.src) || "";
    return {
      name: (a && a.textContent.trim()) || "",
      href: (a && a.getAttribute("href")) || "",
      thumb: src && !src.startsWith("data:") ? src : "",
      subs: (o && o.querySelector("#owner-sub-count")?.textContent.trim()) || ""
    };
  }

  let reqN = 0;
  function playerDetails() {
    return new Promise((resolve) => {
      const id = "ywcc" + ++reqN;
      const on = (e) => { if (e.source === window && e.data && e.data.ywRes === id) { window.removeEventListener("message", on); resolve(e.data.res); } };
      window.addEventListener("message", on);
      window.postMessage({ ywReq: "details", id }, "*");
      setTimeout(() => { window.removeEventListener("message", on); resolve(null); }, 1500);
    });
  }

  async function resolveCid() {
    const v = vid();
    const d = await playerDetails();
    if (d && d.id === v && d.avatar) S.av = { vid: v, url: d.avatar.startsWith("//") ? "https:" + d.avatar : d.avatar };
    if (d && d.id === v && /^UC/.test(d.channelId || "")) return d.channelId;
    const href = pageOwner().href;
    if (href.startsWith("/channel/UC")) return href.split("/")[2];
    return "";
  }

  const txt = (t) => !t ? "" : typeof t === "string" ? t : t.simpleText ?? (t.runs ? t.runs.map((r) => r.text).join("") : t.content ?? "");
  function find(o, pred, depth = 0) {
    if (!o || typeof o !== "object" || depth > 25) return undefined;
    if (pred(o)) return o;
    for (const k in o) { const r = find(o[k], pred, depth + 1); if (r !== undefined) return r; }
    return undefined;
  }
  const https = (u) => (u && u.startsWith("//") ? "https:" + u : u || "");

  function parse(j) {
    const md = j.metadata?.channelMetadataRenderer || {};
    const ph = find(j.header, (o) => o.pageHeaderViewModel)?.pageHeaderViewModel;
    const c4 = j.header?.c4TabbedHeaderRenderer;
    let subs = "", thumb = "";
    if (ph) {
      const rows = find(ph.metadata, (o) => Array.isArray(o.metadataRows))?.metadataRows || [];
      const parts = rows.flatMap((r) => (r.metadataParts || []).map((p) => txt(p.text)));
      subs = parts.find((s) => /subscriber/i.test(s)) || "";
      thumb = (find(ph.image, (o) => Array.isArray(o.sources))?.sources || []).slice(-1)[0]?.url || "";
    } else if (c4) {
      subs = txt(c4.subscriberCountText);
      thumb = c4.avatar?.thumbnails?.slice(-1)[0]?.url || "";
    }
    if (!thumb) thumb = md.avatar?.thumbnails?.[0]?.url || "";
    return {
      name: md.title || "",
      subs,
      thumb: https(thumb),
      about: (md.description || "").replace(/\s+/g, " ").trim().slice(0, 480),
      uploads: YW.yt._parse.videos(j).slice(0, 6)
    };
  }

  async function load(cid) {
    if (!cid || S.data.has(cid) || S.loading === cid) return;
    S.loading = cid; S.err = ""; render();
    try {
      const j = await YW.yt.call("browse", { browseId: cid, params: VIDEOS_TAB });
      S.data.set(cid, parse(j));
    } catch (e) {
      if (String(e && e.message).includes("Extension context invalidated")) { YW.deadContext?.(); return; }
      S.err = cid;
    } finally {
      if (S.loading === cid) S.loading = "";
      render();
    }
  }

  async function loadSettings() {
    if (!alive()) return;
    try { S.settings = await store.get("settings"); } catch { /* old tab after a reload */ }
  }
  const moodsWith = (cid) => YW.MOODS.filter((m) => (S.settings?.moods?.[m.key]?.channels || []).some((c) => c.id === cid));

  // ---------- render ----------
  function current() {
    const p = pageOwner();
    const d = S.data.get(S.cid) || {};
    // Avatar sources, cheapest first: the page's own img, YouTube's page data, a saved mood channel, the channel fetch.
    const av = S.av && S.av.vid === S.vid ? S.av.url : "";
    const saved = S.cid ? (Object.values(S.settings?.moods || {}).flatMap((m) => m.channels || []).find((c) => c.id === S.cid)?.thumb || "") : "";
    const href = p.href || (S.cid ? "/channel/" + S.cid : "");
    return { name: p.name || d.name || "", href, subs: p.subs || d.subs || "", thumb: p.thumb || av || saved || d.thumb || "", d: S.data.get(S.cid) };
  }

  function bodyHTML(c) {
    if (S.err === S.cid) return `<div class="cc-b"><div class="cc-err"><span>Couldn't load channel</span><button class="btn-glass" data-act="cc-retry">Retry</button></div></div>`;
    if (!c.d) {
      const row = `<div class="cc-skr"><div class="sk" style="aspect-ratio:16/9;border-radius:10px"></div><div style="display:flex;flex-direction:column;gap:8px"><div class="sk cc-sk"></div><div class="sk cc-sk" style="width:60%"></div></div></div>`;
      return `<div class="cc-b"><div class="sk cc-sk"></div><div class="sk cc-sk"></div><div class="sk cc-sk" style="width:70%"></div>${row}${row}${row}</div>`;
    }
    const ups = c.d.uploads.filter((v) => v.id !== S.vid).slice(0, 4);
    const inM = moodsWith(S.cid);
    return `<div class="cc-b">
      ${c.d.about ? `<div class="label">About</div><p class="cc-about">${esc(c.d.about)}</p>` : ""}
      ${ups.length ? `<div class="label">Recent uploads</div><div class="cc-ups">${ups.map((v) => `
        <button class="cc-up" data-act="cc-play" data-id="${esc(v.id)}">
          <div class="cc-th"><img src="${YW.thumb(v.id)}" alt="" loading="lazy">${v.duration ? `<i>${esc(v.duration)}</i>` : ""}</div>
          <div style="min-width:0"><b>${esc(v.title)}</b>${v.age ? `<span>${esc(v.age)}</span>` : ""}</div>
        </button>`).join("")}</div>` : ""}
      <div class="cc-acts"><button class="btn-glass" data-act="cc-mood" aria-haspopup="menu">${icon(inM.length ? "check" : "plus", 17)}<span>${inM.length ? esc(inM.map((m) => m.label).join(", ")) : "Add to mood"}</span></button></div>
    </div>`;
  }

  function render() {
    if (!el || !isWatch()) return;
    const c = current();
    if (!c.name) { if (S.html) { S.html = ""; el.innerHTML = ""; } return; }
    const info = S.info !== null;
    const open = info || (!!S.cid && S.openCid === S.cid);
    const av = c.thumb ? `<img class="cc-av" src="${esc(c.thumb)}" alt="">` : `<span class="cc-av">${esc(c.name.slice(0, 1).toUpperCase())}</span>`;
    const html = `<div class="cc ${open ? "open" : ""} ${info ? "info" : ""}">
      <div class="cc-h" data-act="cc-toggle">${c.href ? `<a class="cc-link" href="${esc(c.href)}">${av}` : `<span class="cc-link">${av}`}
        <div class="cc-nm"><b>${esc(c.name)}</b>${c.subs ? `<span>${esc(c.subs)}</span>` : ""}</div>${c.href ? "</a>" : "</span>"}
        <button class="cc-chev" data-act="cc-toggle" aria-expanded="${open}" aria-label="${open ? "Collapse" : "Expand"}">${icon("chevron", 16)}</button>
      </div>${info ? `<div class="cc-b ci">${S.info || `<div class="ci-load"></div>`}</div>` : open ? bodyHTML(c) : ""}</div>`;
    if (html === S.html) return;
    S.html = html;
    el.innerHTML = html;
    if (pop) paintPop();
  }

  // ---------- mood popover ----------
  let popHost = null;
  async function openPop(btn, viaKey) {
    closePop();
    // One host, reused: its styles load once, and the menu is only measured after they apply.
    if (!popHost) { popHost = makeHost("yw-chan-pop", POP_CSS); popHost.root.addEventListener("click", onPopClick); }
    const P = popHost;
    if (!P.host.isConnected) document.documentElement.appendChild(P.host);
    P.el.innerHTML = "";
    const m = document.createElement("div");
    m.className = "cc-pop";
    m.setAttribute("role", "menu");
    m.style.visibility = "hidden";
    P.el.appendChild(m);
    pop = { ...P, m, btn, adding: false };
    paintPop();
    await P.ready;
    if (!pop || pop.m !== m) return;
    place();
    m.style.visibility = "";
    m.addEventListener("keydown", onPopKey);
    document.addEventListener("pointerdown", offPop, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    if (viaKey) m.querySelector(".cc-mo")?.focus();
  }
  function paintPop() {
    if (!pop) return;
    const on = new Set(moodsWith(S.cid).map((m) => m.key));
    const focused = pop.root.activeElement?.dataset?.key;
    const typed = pop.root.getElementById("ccnm");
    const val = typed ? typed.value : "", hadFocus = typed && pop.root.activeElement === typed;
    const full = YW.MOODS.length >= YW.MOOD_MAX;
    pop.m.innerHTML = `<div class="label">Add to mood</div>` + YW.MOODS.map((m) => `
      <button class="cc-mo ${on.has(m.key) ? "on" : ""}" data-act="cc-mtoggle" data-key="${esc(m.key)}" role="menuitemcheckbox" aria-checked="${on.has(m.key)}">
        ${icon(m.icon, 18)}<span>${esc(m.label)}</span><i class="tick">${on.has(m.key) ? icon("check", 13) : ""}</i>
      </button>`).join("") + `<div class="cc-sep"></div>` +
      (pop.adding && !full
        ? `<label class="cc-mo cc-in">${icon("plus", 18)}<input id="ccnm" maxlength="24" placeholder="Mood name" autocomplete="off" spellcheck="false"><button class="cc-go" data-act="cc-create" title="Create">${icon("check", 14)}</button></label>`
        : `<button class="cc-mo cc-new" data-act="cc-new" ${full ? `disabled title="${YW.MOOD_MAX} moods max"` : ""}>${icon("plus", 18)}<span>New mood</span></button>`);
    const inp = pop.root.getElementById("ccnm");
    if (inp) { inp.value = val; inp.addEventListener("keydown", onNameKey); if (hadFocus || !val) inp.focus(); }
    else if (focused) pop.m.querySelector(`[data-key="${focused}"]`)?.focus();
  }
  // Stays inside the viewport: below the button when it fits, otherwise flipped above.
  function place() {
    if (!pop) return;
    if (!pop.btn.isConnected) { pop.btn = el.querySelector('[data-act="cc-mood"]'); if (!pop.btn) return closePop(); }
    const r = pop.btn.getBoundingClientRect(), m = pop.m, pad = 12, gap = 10;
    const maxH = Math.max(160, Math.max(innerHeight - r.bottom, r.top) - gap - pad);
    m.style.maxHeight = maxH + "px";
    const w = m.offsetWidth, h = Math.min(m.offsetHeight, maxH);
    const below = r.bottom + gap + h <= innerHeight - pad || r.top - gap - h < pad && innerHeight - r.bottom > r.top;
    const left = Math.max(pad, Math.min(r.left, innerWidth - w - pad));
    m.style.left = left + "px";
    m.style.top = (below ? Math.min(r.bottom + gap, innerHeight - pad - h) : Math.max(pad, r.top - gap - h)) + "px";
    m.style.transformOrigin = (below ? "top " : "bottom ") + (left < r.left - 1 ? "right" : "left");
  }
  function closePop() {
    if (!pop) return;
    document.removeEventListener("pointerdown", offPop, true);
    window.removeEventListener("resize", place);
    window.removeEventListener("scroll", place, true);
    const btn = pop.btn;
    pop.host.remove(); pop = null;
    return btn;
  }
  function offPop(e) {
    if (!pop) return;
    const path = e.composedPath();
    if (path.includes(pop.host) || path.includes(pop.btn)) return;
    closePop();
  }
  function onPopKey(e) {
    const items = [...pop.m.querySelectorAll(".cc-mo")];
    const i = items.indexOf(pop.root.activeElement);
    if (e.key === "Escape") { e.preventDefault(); const b = closePop(); b && b.isConnected && b.focus(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = items.length, j = e.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n;
      items[j]?.focus();
    }
  }
  function onNameKey(e) {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); createMood(e.target.value); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); pop.adding = false; paintPop(); place(); pop.m.querySelector(".cc-new")?.focus(); }
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") e.stopPropagation();
  }

  // A new mood joins settings.customMoods and the active order, with this channel already in it.
  // Typing the name of an existing mood (built-in or custom) reuses it.
  async function createMood(raw) {
    const name = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 24);
    const cid = S.cid;
    if (!name || !cid || !pop) return;
    if (!alive()) return YW.deadContext?.();
    const same = YW.MOOD_LIBRARY.find((m) => m.label.toLowerCase() === name.toLowerCase());
    const active = same && YW.MOODS.some((m) => m.key === same.key);
    if (!active && YW.MOODS.length >= YW.MOOD_MAX) return;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 16) || "mood";
    const key = same ? same.key : `my-${slug}-${Date.now().toString(36).slice(-4)}`;
    const c = current();
    const entry = { id: cid, name: c.name, thumb: c.thumb };
    try {
      S.settings = await store.update("settings", (s) => {
        if (!same) { s.customMoods = Array.isArray(s.customMoods) ? s.customMoods : []; s.customMoods.push({ key, label: name, icon: YW.MOOD_ICON || "target", bg: "room" }); }
        const order = (Array.isArray(s.moodOrder) && s.moodOrder.length ? s.moodOrder : YW.MOODS.map((m) => m.key)).filter((k) => k !== key);
        s.moodOrder = [...order, key];
        if (!s.moods[key]) s.moods[key] = { channels: [], seeds: [...((same && same.seeds) || [])] };
        if (!s.moods[key].channels.some((x) => x.id === cid)) s.moods[key].channels.push(entry);
      });
    } catch (err) { if (!alive()) YW.deadContext?.(); return; }
    YW.addCustomMoods?.(S.settings.customMoods);
    YW.applyMoods(S.settings.moodOrder);
    if (!pop) return;
    pop.adding = false;
    paintPop();
    place();
    S.html = ""; render();
  }

  async function onPopClick(e) {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    if (t.dataset.act === "cc-new") { pop.adding = true; paintPop(); place(); return; }
    if (t.dataset.act === "cc-create") { createMood(pop.root.getElementById("ccnm")?.value); return; }
    if (t.dataset.act !== "cc-mtoggle") return;
    if (!alive()) return YW.deadContext?.();
    const key = t.dataset.key, cid = S.cid;
    if (!cid) return;
    const c = current();
    const entry = { id: cid, name: c.name, thumb: c.thumb };
    try {
      S.settings = await store.update("settings", (s) => {
        if (!s.moods[key]) { const m = YW.MOOD_LIBRARY.find((x) => x.key === key); s.moods[key] = { channels: [], seeds: [...((m && m.seeds) || [])] }; }
        const list = s.moods[key].channels;
        const i = list.findIndex((x) => x.id === cid);
        if (i >= 0) list.splice(i, 1); else list.push(entry);
      });
    } catch (err) { if (!alive()) YW.deadContext?.(); return; }
    paintPop();
    render();
  }

  // ---------- events ----------
  async function onClick(e) {
    if (e.target.closest("a[href]")) return; // channel link: the browser navigates (new tab with Cmd/middle-click)
    const t = e.target.closest("[data-act]");
    if (!t) return;
    if (!alive()) return YW.deadContext?.();
    switch (t.dataset.act) {
      case "seek": { const v = document.querySelector("#movie_player video") || document.querySelector("video"); if (v) { v.currentTime = Number(t.dataset.t); v.play(); } return; }
      case "toggleinfo": return YW.watch && YW.watch.setInfo(false);
      case "cc-toggle":
        if (S.info !== null) { YW.watch && YW.watch.setInfo(false); return; }
        if (!S.cid) S.cid = await resolveCid();
        if (!S.cid) return;
        if (S.openCid === S.cid) { S.openCid = ""; closePop(); render(); return; }
        S.openCid = S.cid;
        render();
        load(S.cid);
        return;
      case "cc-retry": S.err = ""; return load(S.cid);
      case "cc-play": location.href = "/watch?v=" + encodeURIComponent(t.dataset.id); return;
      case "cc-mood": if (pop) { closePop(); return; } await loadSettings(); return openPop(t, e.detail === 0);
    }
  }

  function mount() {
    if (!host) {
      const h = makeHost("yw-chan", CSS);
      host = h.host; root = h.root; el = h.el;
      root.addEventListener("click", onClick);
    }
    // First thing in the right column, above Today / Chapters.
    const sec = document.querySelector("ytd-watch-flexy #secondary-inner") || document.querySelector("ytd-watch-flexy #secondary");
    if (sec && sec.firstElementChild !== host) sec.prepend(host);
    else if (!sec && !host.isConnected) return;
    position();
  }

  // Floats bottom-left in the gutter under the video, lined up with the player's left edge.
  // The header stays put and the card grows upward.
  const CC_H = 74;
  function position() {
    if (!host) return;
    const html = document.documentElement;
    const hide = !isWatch() || html.classList.contains("yw-cinema") || html.classList.contains("yw-fs") || !!document.fullscreenElement;
    if (hide) { if (host.style.display !== "none") host.style.display = "none"; closePop(); return; }
    // Performance (Nov 3): this runs every second. Writing styles and then measuring forced YouTube's whole page
    // through style and layout each time, so it writes only what changed and measures before the one write.
    if (host.style.display !== "block") Object.assign(host.style, { display: "block", position: "relative", zIndex: "1" });
    const top = host.getBoundingClientRect().top || 90;
    const max = Math.max(220, Math.round(innerHeight - top - 110)) + "px";
    if (host.style.getPropertyValue("--cc-max") !== max) host.style.setProperty("--cc-max", max);
    if (pop) place();
  }

  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try { await step(); } finally { busy = false; }
  }
  async function step() {
    if (!alive()) { clearInterval(timer); timer = null; closePop(); return; }
    if (!isWatch()) { if (host) host.style.display = "none"; closePop(); return; }
    if (document.hidden) return; // nothing to draw in a background tab
    mount();
    const v = vid();
    if (v !== S.vid) { S.vid = v; S.cid = ""; S.tries = 0; S.avTries = 0; S.html = ""; closePop(); }
    if (!S.cid && S.tries < 20) { S.tries++; S.cid = await resolveCid(); }
    // Last resort for the avatar: one channel fetch per video (through YouWatch's rate-limited queue), which
    // also fills the card's body so opening it is instant.
    if (S.cid && !current().thumb && !S.data.has(S.cid) && S.err !== S.cid && S.loading !== S.cid) {
      S.avTries = (S.avTries || 0) + 1;
      if (S.avTries <= 3) await resolveCid(); else load(S.cid);
    }
    render();
  }

  try {
    chrome.storage.onChanged.addListener((ch) => {
      if (!ch.settings || !alive()) return;
      loadSettings().then(() => { S.html = ""; render(); });
    });
  } catch { /* context gone */ }
  document.addEventListener("yt-navigate-finish", () => { closePop(); tick(); });
  YW.chanCard = { current: () => { try { return current(); } catch (e) { return {}; } },
    // The watch page's About info, shown inside this card. Returns false when the card isn't on screen.
    setInfo: (html) => {
      if (html !== null && (!host || !host.isConnected || host.style.display === "none")) return false;
      S.info = html; S.html = ""; render(); position();
      if (html === "" && el) el.querySelector(".cc-b")?.scrollTo(0, 0);
      return true;
    } };
  window.addEventListener("resize", position);
  document.addEventListener("fullscreenchange", position);
  loadSettings();
  tick();
  timer = setInterval(tick, 1000);
})();
