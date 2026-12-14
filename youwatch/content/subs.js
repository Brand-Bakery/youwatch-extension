// Subscriptions manager: every subscribed channel on one page, its About line, one-click Unsubscribe with Undo,
// and multi-select bulk Unsubscribe (one channel at a time, several seconds apart, stops on the first error).
// The list comes from FEchannels (paged through the slow shared queue) and is kept 6 hours.
// About lines load only for rows on screen, one channel at a time, and stay cached (chanMeta, 30 days).
// Three views (settings.subsView): list rows, tiles (avatar + name, no requests) and cards (banner, stats, latest
// videos). Cards fill from the hover card's caches; channels missing from them load only while on screen and the
// page is not scrolling, one at a time through the shared queue. Every view keeps .sb-row[data-id] items.
window.YW = window.YW || {};

YW.subsList = (() => {
  const L = chrome.storage.local, TTL = 6 * 36e5;
  const txt = (t) => !t ? "" : t.simpleText ?? (t.runs ? t.runs.map((r) => r.text).join("") : t.content ?? "");
  function find(o, pred, d = 0) {
    if (!o || typeof o !== "object" || d > 40) return undefined;
    if (pred(o)) return o;
    for (const k in o) { const r = find(o[k], pred, d + 1); if (r !== undefined) return r; }
    return undefined;
  }
  const num = (s) => { const m = String(s || "").replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i); return m ? Math.round(parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase()] || 1)) : 0; };

  function parse(json, out, seen) {
    (function walk(o, d) {
      if (!o || typeof o !== "object" || d > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      const c = o.channelRenderer || o.gridChannelRenderer;
      if (c && c.channelId) {
        if (!seen.has(c.channelId)) {
          seen.add(c.channelId);
          const th = c.thumbnail?.thumbnails?.slice(-1)[0]?.url || "";
          const bits = [txt(c.subscriberCountText), txt(c.videoCountText)];
          const un = find(c.subscribeButton || {}, (x) => x.unsubscribeEndpoint)?.unsubscribeEndpoint;
          const su = find(c.subscribeButton || {}, (x) => x.subscribeEndpoint)?.subscribeEndpoint;
          out.push({
            id: c.channelId, name: txt(c.title), thumb: th.startsWith("//") ? "https:" + th : th,
            handle: bits.find((b) => /^@/.test(b)) || "", subs: num(bits.find((b) => /subscriber/i.test(b)) || ""),
            about: txt(c.descriptionSnippet), up: un?.params || "", sp: su?.params || ""
          });
        }
        return;
      }
      for (const k in o) walk(o[k], d + 1);
    })(json, 0);
  }

  async function fetchAll(maxPages = 60) {
    const out = [], seen = new Set();
    let json = await YW.yt.call("browse", { browseId: "FEchannels" });
    for (let page = 0; json && page < maxPages; page++) {
      const before = out.length;
      parse(json, out, seen);
      const tok = find(json, (o) => o.continuationCommand?.token)?.continuationCommand.token
        || find(json, (o) => o.nextContinuationData?.continuation)?.nextContinuationData.continuation;
      if (!tok || (page > 0 && out.length === before)) break;
      try { json = await YW.yt.call("browse", { continuation: tok }); } catch (e) { if (YW.err) YW.err.report(e, { src: "subs", ctx: "page " + page }); break; }
    }
    return out;
  }
  let inflight = null;
  async function get(force = false) {
    const { subsList } = await L.get("subsList");
    if (!force && subsList && Date.now() - subsList.at < TTL && subsList.list.length) return subsList.list;
    if (!inflight) inflight = fetchAll().then(async (list) => { if (list.length) await L.set({ subsList: { at: Date.now(), list } }); return list.length ? list : (subsList ? subsList.list : []); }).finally(() => { inflight = null; });
    return inflight;
  }
  async function drop(id) {
    const { subsList } = await L.get("subsList");
    if (subsList) { subsList.list = subsList.list.filter((c) => c.id !== id); await L.set({ subsList }); }
  }
  async function put(ch) {
    const { subsList } = await L.get("subsList");
    if (subsList && !subsList.list.some((c) => c.id === ch.id)) { subsList.list.push(ch); await L.set({ subsList }); }
  }
  return { get, drop, put };
})();

YW.subsPage = (() => {
  const L = chrome.storage.local;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 16) => (YW.icon ? YW.icon(n, s) : "");
  const UNDO_MS = 6000;
  const STYLE = `
    .sb-top { display: flex; align-items: center; justify-content: space-between; gap: 24px; }
    .sb-find { display: flex; align-items: center; gap: 10px; height: 46px; width: 46px; padding: 0 0 0 13.5px; overflow: hidden; cursor: pointer; transition: width .38s cubic-bezier(.32,.72,0,1), background .2s; border-radius: 999px; background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.18); backdrop-filter: blur(30px); -webkit-backdrop-filter: blur(30px); color: var(--dim); }
    .sb-find svg { flex: none; }
    .sb-find:hover { background: rgba(255,255,255,.16); }
    .sb-find input { flex: 1; min-width: 0; background: none; border: 0; outline: none; font-size: 15px; color: var(--text); opacity: 0; pointer-events: none; transition: opacity .2s; padding-right: 16px; }
    .sb-find.open { width: min(360px, 40vw); cursor: text; }
    .sb-find.open input { opacity: 1; pointer-events: auto; transition: opacity .25s .12s; }
    .sb-list { display: flex; flex-direction: column; }
    .sb-row { display: grid; grid-template-columns: 52px minmax(0, 1fr) auto auto; align-items: center; gap: 18px; padding: 14px 4px; border-bottom: 1px solid var(--line); transition: opacity .25s, max-height .3s ease, padding .3s ease; max-height: 120px; overflow: hidden; }
    .sb-row:last-child { border-bottom: 0; }
    .sb-row.gone { opacity: 0; max-height: 0; padding-top: 0; padding-bottom: 0; border-bottom-width: 0; }
    .sb-row > img, .sb-row > .sb-ph { width: 52px; height: 52px; border-radius: 50%; object-fit: cover; box-shadow: 0 0 0 1px rgba(255,255,255,.14); background: rgba(255,255,255,.06); }
    .sb-ph { display: grid; place-items: center; font-weight: 600; color: var(--dim); }
    .sb-t { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
    .sb-t a { color: var(--text); text-decoration: none; font-weight: 600; font-size: 15.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sb-t a:hover { text-decoration: underline; text-underline-offset: 3px; }
    .sb-about { color: var(--dim); font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-height: 18px; }
    .sb-about.sk { width: 55%; height: 12px; min-height: 0; border-radius: 6px; margin-top: 3px; }
    .sb-last { color: var(--faint); font-size: 13px; white-space: nowrap; min-width: 92px; text-align: right; font-variant-numeric: tabular-nums; }
    .sb-last.old { color: var(--warn); }
    .sb-last.sk { width: 64px; min-width: 64px; height: 12px; border-radius: 6px; justify-self: end; }
    .sb-ctl { display: flex; align-items: center; gap: 12px; }
    .sb-row .btn-glass { height: 36px; font-size: 13.5px; padding: 0 16px; opacity: .75; }
    .sb-row:hover .btn-glass { opacity: 1; }
    .sb-toast { position: absolute; left: 50%; bottom: 26px; transform: translateX(-50%); z-index: 50; display: flex; align-items: center; gap: 14px; padding: 8px 8px 8px 20px; border-radius: 999px; background: rgba(24,23,22,.82); border: 1px solid var(--glass-stroke); box-shadow: inset 0 1px 0 rgba(255,255,255,.2), 0 20px 60px rgba(0,0,0,.4); backdrop-filter: blur(40px) saturate(170%); -webkit-backdrop-filter: blur(40px) saturate(170%); font-size: 14px; font-weight: 500; color: #F5F5F7; animation: sbIn .22s ease-out; max-width: calc(100% - 48px); }
    .sb-toast span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sb-toast button { height: 34px; padding: 0 16px; border-radius: 999px; background: #fff; color: #0A0A0B; font-weight: 600; font-size: 13.5px; flex: none; }
    @keyframes sbIn { from { opacity: 0; transform: translate(-50%, 10px); } }
    .sb-ck { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; border: 1.5px solid rgba(255,255,255,.38); background: none; color: #0A0A0B; opacity: .45; transition: opacity .15s, background .15s, border-color .15s; padding: 0; }
    .sb-ck svg { opacity: 0; }
    .sb-list:not(.sel) .sb-ck { display: none; }
    .sb-list.sel .sb-row[data-id] { grid-template-columns: 26px 52px minmax(0, 1fr) auto auto; }
    .sb-list.sel .sb-ck { opacity: 1; }
    .sb-ck[aria-checked="true"] { background: #fff; border-color: #fff; opacity: 1; }
    .sb-ck[aria-checked="true"] svg { opacity: 1; }
    .sb-ck:disabled { cursor: default; }
    .sb-row.picked { background: rgba(255,255,255,.04); }
    .sb-list.sel .sb-row[data-id] { cursor: pointer; user-select: none; }
    .sb-st { font-size: 13.5px; color: var(--dim); min-width: 112px; text-align: center; white-space: nowrap; }
    .sb-row.q-wait { opacity: .6; }
    .sb-row.q-run .sb-st { color: var(--text); }
    .sb-row.q-fail .sb-st { color: var(--warn); }
    .sb-bar { position: absolute; left: 50%; bottom: 26px; transform: translateX(-50%); z-index: 50; display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 20px; border-radius: 999px; background: rgba(24,23,22,.82); border: 1px solid var(--glass-stroke); box-shadow: inset 0 1px 0 rgba(255,255,255,.2), 0 20px 60px rgba(0,0,0,.4); backdrop-filter: blur(40px) saturate(170%); -webkit-backdrop-filter: blur(40px) saturate(170%); font-size: 14px; font-weight: 500; color: #F5F5F7; animation: sbIn .22s ease-out; max-width: calc(100% - 48px); white-space: nowrap; }
    .sb-bar .n { font-variant-numeric: tabular-nums; margin-right: 6px; overflow: hidden; text-overflow: ellipsis; }
    .sb-bar button { height: 34px; padding: 0 16px; border-radius: 999px; font-weight: 600; font-size: 13.5px; flex: none; background: rgba(255,255,255,.12); color: #F5F5F7; }
    .sb-bar button:hover { background: rgba(255,255,255,.2); }
    .sb-bar button.pri { background: #fff; color: #0A0A0B; }
    .sb-bar button:disabled { opacity: .4; cursor: default; }
    .sb-bar button.dng { background: var(--red); color: #fff; }
    .sb-bar ~ .sb-toast, .sb-toast ~ .sb-bar { bottom: 86px; }
    .sb-vw { display: flex; align-items: center; gap: 2px; height: 36px; padding: 2px; border-radius: 999px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); }
    .sb-vw button { width: 38px; height: 30px; border-radius: 999px; display: grid; place-items: center; color: rgba(245,245,247,.7); padding: 0; transition: background .15s, color .15s; }
    .sb-vw button:hover { color: var(--text); background: rgba(255,255,255,.08); }
    .sb-vw button.on { background: #fff; color: #0A0A0B; }
    .sb-x { display: grid; place-items: center; border-radius: 999px; background: rgba(18,17,16,.62); border: 1px solid rgba(255,255,255,.2); box-shadow: inset 0 1px 0 rgba(255,255,255,.18); color: #F5F5F7; opacity: 0; pointer-events: none; transition: opacity .15s, background .15s; padding: 0; z-index: 2; }
    .sb-row:hover .sb-x { opacity: 1; pointer-events: auto; backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px); }
    .sb-x:hover { background: rgba(40,38,36,.85); }
    .sb-list.sel .sb-x { display: none; }

    .sb-list.v-tile { display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); gap: 36px 20px; padding-top: 10px; }
    .v-tile .sb-row { position: relative; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 0; border: 0; max-height: none; overflow: visible; text-align: center; }
    .v-tile .sb-row > img, .v-tile .sb-row > .sb-ph { width: 104px; height: 104px; font-size: 30px; transition: box-shadow .15s; }
    .v-tile .sb-t { width: 100%; align-items: center; gap: 0; }
    .v-tile .sb-t a { font-size: 14px; font-weight: 500; max-width: 100%; }
    .v-tile .sb-t .sk { width: 70%; height: 12px; border-radius: 6px; }
    .v-tile .sb-ck { position: absolute; top: 2px; left: calc(50% - 52px); z-index: 2; background: rgba(10,10,11,.55); }
    .v-tile .sb-x { position: absolute; top: 0; left: calc(50% + 22px); width: 32px; height: 32px; }
    .v-tile .sb-st { font-size: 12px; min-width: 0; margin-top: -6px; }
    .v-tile .sb-row.picked { background: none; }
    .v-tile .sb-row.picked > img, .v-tile .sb-row.picked > .sb-ph { box-shadow: 0 0 0 3px #fff; }

    .sb-list.v-card { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 52px 32px; padding-top: 10px; }
    .v-card .sb-row { position: relative; display: flex; flex-direction: column; align-items: stretch; padding: 0; border: 0; max-height: none; overflow: visible; }
    .sc-ban { order: -1; position: relative; height: 112px; border-radius: 18px; overflow: hidden; background: rgba(255,255,255,.06); transition: box-shadow .15s; }
    .sc-ban img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .sc-ban.soft img { filter: blur(28px) saturate(1.5); transform: scale(1.6); opacity: .6; }
    .v-card .sb-row > img, .v-card .sb-row > .sb-ph { position: relative; z-index: 1; width: 64px; height: 64px; font-size: 22px; align-self: flex-start; margin: -32px 0 0 18px; box-shadow: 0 0 0 3px rgba(18,17,16,.92), 0 0 0 4px rgba(255,255,255,.14); }
    .v-card .sb-t { margin-top: 12px; gap: 5px; }
    .v-card .sb-t a { font-size: 17px; letter-spacing: -.2px; align-self: flex-start; max-width: 100%; }
    .sc-st { font-size: 12.5px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-height: 16px; }
    .sc-st i { font-style: normal; padding: 0 6px; color: var(--faint); }
    .sc-st .old { color: var(--warn); }
    .sc-st.sk { width: 45%; height: 11px; min-height: 0; border-radius: 6px; margin: 3px 0 2px; }
    .v-card .sb-about { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.45; min-height: 39px; margin-top: 2px; }
    .v-card .sb-about.sk { width: 75%; height: 12px; min-height: 0; margin: 6px 0 21px; }
    .sc-v { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 10px; margin-top: 14px; }
    .sc-v a { display: flex; flex-direction: column; gap: 6px; min-width: 0; color: inherit; text-decoration: none; }
    .sc-th { position: relative; aspect-ratio: 16 / 9; border-radius: 10px; overflow: hidden; background: rgba(255,255,255,.06); }
    .sc-th img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .25s ease; }
    .sc-v a:hover .sc-th img { transform: scale(1.04); }
    .sc-th em { position: absolute; right: 5px; bottom: 5px; font-style: normal; font-size: 10.5px; font-weight: 600; padding: 1px 5px; border-radius: 5px; background: rgba(0,0,0,.72); font-variant-numeric: tabular-nums; }
    .sc-vt { font-size: 12px; font-weight: 500; line-height: 1.35; color: rgba(245,245,247,.86); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
    .sc-v .sk-t { height: 10px; width: 80%; border-radius: 5px; }
    .v-card .sb-ck { position: absolute; top: 12px; left: 12px; z-index: 2; background: rgba(10,10,11,.5); }
    .v-card .sb-x { position: absolute; top: 12px; right: 12px; height: 32px; padding: 0 14px; font-size: 13px; font-weight: 500; }
    .v-card .sb-st { position: absolute; top: 12px; right: 12px; z-index: 2; min-width: 0; padding: 6px 12px; border-radius: 999px; background: rgba(10,10,11,.6); font-size: 12.5px; }
    .v-card .sb-row.picked { background: none; }
    .v-card .sb-row.picked .sc-ban { box-shadow: 0 0 0 2px #fff; }
    .v-tile .sb-row.gone, .v-card .sb-row.gone { display: none; }
    .v-tile .sb-ck[aria-checked="true"], .v-card .sb-ck[aria-checked="true"] { background: #fff; }
    .v-tile.sel .sb-row a, .v-card.sel .sb-row a { pointer-events: none; }
  `;

  let list = [], q = "", io = null, token = 0, sortBy = "name", last = {};
  const DAY = 864e5, LAST_TTL = 3 * DAY;
  // Last upload per channel: the subscriptions feed and cached uploads first, then a lazy fetch for rows on screen.
  const ageDays = (a) => {
    const m = String(a || "").match(/(\d+)\s*(second|minute|hour|day|week|month|year)/i);
    return m ? +m[1] * ({ second: 0, minute: 0, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 }[m[2].toLowerCase()]) : null;
  };
  function newest(vs, at) { let best = null; (vs || []).forEach((v) => { const d = ageDays(v.age); if (d != null) { const t = at - d * DAY; if (best == null || t > best) best = t; } }); return best; }
  async function loadLast() {
    const r = await L.get(["chanLast", "feed", "topicVids"]);
    const out = {}, put = (id, t, at) => { if (id && t != null && (!out[id] || t > out[id].t || (t === out[id].t && at > out[id].at))) out[id] = { t, at }; };
    Object.entries(r.chanLast || {}).forEach(([id, x]) => put(id, x.t, x.at));
    const fs = r.feed && r.feed.subs;
    if (fs && Array.isArray(fs.v)) { const by = {}; fs.v.forEach((v) => { if (v.channelId) (by[v.channelId] = by[v.channelId] || []).push(v); }); Object.entries(by).forEach(([id, vs]) => put(id, newest(vs, fs.t || Date.now()), fs.t || 0)); }
    Object.entries(r.topicVids || {}).forEach(([id, e]) => { if (e && e.v && e.v.length) put(id, newest(e.v, e.at), e.at); });
    return out;
  }
  let lastChain = Promise.resolve();
  function saveLast(id, x) {
    lastChain = lastChain.then(async () => {
      const cur = (await L.get("chanLast")).chanLast || {};
      cur[id] = x;
      const e = Object.entries(cur); if (e.length > 4000) e.sort((a, b) => a[1].at - b[1].at).slice(0, e.length - 4000).forEach(([k]) => delete cur[k]);
      await L.set({ chanLast: cur });
    }).catch((e) => { if (YW.err) YW.err.report(e, { src: "subs", ctx: "save last" }); });
  }
  const needLast = (id) => !last[id] || Date.now() - last[id].at > LAST_TTL;
  function rel(t) {
    if (t === 0) return "No videos";
    const d = Math.floor((Date.now() - t) / DAY);
    if (d < 1) return "Today";
    if (d < 2) return "Yesterday";
    if (d < 7) return d + " days ago";
    if (d < 30) { const w = Math.floor(d / 7); return w + (w > 1 ? " weeks ago" : " week ago"); }
    if (d < 365) { const m = Math.floor(d / 30); return m + (m > 1 ? " months ago" : " month ago"); }
    const y = Math.floor(d / 365); return y + (y > 1 ? " years ago" : " year ago");
  }
  const lastHTML = (id) => { const x = last[id]; if (!x) return `<span class="sb-last sk"></span>`; const old = x.t === 0 || Date.now() - x.t > 180 * DAY; return `<span class="sb-last ${old ? "old" : ""}" title="${x.t ? esc(new Date(x.t).toLocaleDateString()) : ""}">${esc(rel(x.t))}</span>`; };
  function sorted(arr) {
    if (sortBy !== "idle") return arr;
    const k = (c) => (last[c.id] ? last[c.id].t : Infinity);
    return [...arr].sort((a, b) => k(a) - k(b));
  }
  const pending = new Map(); // id -> { ch, timer }
  // Multi-select. `sel` holds channel ids; `anchor` is the last clicked id for shift-click ranges.
  // `bulk` is the running batch: ids in order, per-id state (wait | run | fail), and a stop flag.
  const sel = new Set();
  let anchor = null, shownIds = [], bulk = null, confirmAsk = false, selMode = false;
  const running = () => !!(bulk && !bulk.over);
  const BULK_GAP = 4000, BULK_JITTER = 2000; // a few seconds between unsubscribes, never a burst

  const oneLine = (s) => {
    const line = String(s || "").split(/\n+/).map((x) => x.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim()).find((x) => x.length > 2) || "";
    return line.length > 220 ? line.slice(0, 220) : line;
  };
  const fmtN = (n) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : String(n || "");

  // ---------- views ----------
  const VIEWS = ["list", "tile", "card"];
  let view = "list";
  const VW_IC = {
    list: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    tile: '<circle cx="7" cy="7" r="3.2"/><circle cx="17" cy="7" r="3.2"/><circle cx="7" cy="17" r="3.2"/><circle cx="17" cy="17" r="3.2"/>',
    card: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/>'
  };
  const vwIcon = (k) => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${VW_IC[k]}</svg>`;
  const vwHTML = () => `<div class="sb-vw" role="group" aria-label="View">${VIEWS.map((k) => `<button data-sb="view" data-k="${k}" class="${view === k ? "on" : ""}" title="${k[0].toUpperCase() + k.slice(1)}" aria-label="${k[0].toUpperCase() + k.slice(1)}" aria-pressed="${view === k}">${vwIcon(k)}</button>`).join("")}</div>`;
  const unsubHTML = (id) => view === "list" ? `<button class="btn-glass" data-sb="unsub" data-id="${esc(id)}">Unsubscribe</button>`
    : view === "tile" ? `<button class="sb-x" data-sb="unsub" data-id="${esc(id)}" title="Unsubscribe" aria-label="Unsubscribe">${ic("x", 15)}</button>`
    : `<button class="sb-x" data-sb="unsub" data-id="${esc(id)}">Unsubscribe</button>`;
  const avHTML = (c) => c.thumb ? `<img src="${esc(c.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="sb-ph">${esc(((c.name || "?").trim()[0] || "?").toUpperCase())}</span>`;
  const tipOf = (c) => [c.handle, c.subs ? fmtN(c.subs) + " subscribers" : ""].filter(Boolean).join(" · ");
  function itemOpen(c) {
    const st = bulk && bulk.state.get(c.id), on = sel.has(c.id);
    return { st, open: `<div class="sb-row${on ? " picked" : ""}${st ? " q-" + st : ""}" data-id="${esc(c.id)}"><button class="sb-ck" data-sb="ck" role="checkbox" aria-checked="${on}" aria-label="${esc(c.name)}"${running() ? " disabled" : ""}>${ic("check", 14)}</button>` };
  }
  const ctlHTML = (c, st) => st ? `<span class="sb-st">${esc(ST[st])}</span>` : unsubHTML(c.id);

  function rowHTML(c, about) {
    const { st, open } = itemOpen(c);
    return `${open}${avHTML(c)}
      <div class="sb-t"><a href="/channel/${esc(c.id)}" title="${esc(tipOf(c))}">${esc(c.name)}</a><span class="sb-about ${about == null ? "sk" : ""}" title="${esc(about || "")}">${esc(about || "")}</span></div>
      ${lastHTML(c.id)}
      ${ctlHTML(c, st)}</div>`;
  }
  function tileHTML(c) {
    const { st, open } = itemOpen(c);
    return `${open}${avHTML(c)}<div class="sb-t"><a href="/channel/${esc(c.id)}" title="${esc(tipOf(c))}">${esc(c.name)}</a></div>${ctlHTML(c, st)}</div>`;
  }

  // Card data, best first: the hover card's memory (12 h), then its disk cache (chanPeek, 30 days) with cached
  // chanMeta/topicVids. `full` means nothing is missing, so the card never needs a request.
  const PEEK_TTL = 30 * DAY;
  let caches = { peek: {}, meta: {}, vids: {} };
  const strip = (o) => { const r = {}; Object.entries(o || {}).forEach(([k, v]) => { if (v !== "" && v != null && v !== false) r[k] = v; }); return r; };
  const vidOf = (v) => ({ id: v.id, title: v.title || "", duration: v.duration || "", age: v.age || "" });
  const tried = new Set(); // channels a card already asked for this visit
  function cardData(c) {
    const m = YW.subsPeek && YW.subsPeek.cached && YW.subsPeek.cached(c.id);
    if (m) return { head: m.head, vids: m.vids || [], full: true };
    const pk = caches.peek[c.id], peek = pk && Date.now() - pk.at < PEEK_TTL ? pk : null;
    const mt = caches.meta[c.id], tv = caches.vids[c.id];
    const fromMeta = mt ? { name: mt.name, thumb: mt.thumb, handle: mt.handle, desc: oneLine(mt.desc), subsText: mt.subs ? fmtN(mt.subs) + " subscribers" : "" } : {};
    const head = { name: c.name, thumb: c.thumb, handle: c.handle, subsText: c.subs ? fmtN(c.subs) + " subscribers" : "", ...strip(fromMeta), ...strip(peek) };
    const hasDesc = !!(peek || mt || c.about);
    if (!head.desc && c.about) head.desc = oneLine(c.about);
    const vids = tv && Array.isArray(tv.v) ? tv.v.filter((v) => v && v.id).slice(0, 3).map(vidOf) : null;
    return { head, vids: vids || [], full: !!peek && !!vids, known: { desc: hasDesc, vids: !!vids, banner: !!peek } };
  }
  function cardHTML(c, d) {
    const { st, open } = itemOpen(c);
    const h = d.head, done = d.full || tried.has(c.id), k = d.known || { desc: true, vids: true, banner: true };
    const x = last[c.id], lastT = x ? `<span class="${x.t === 0 || Date.now() - x.t > 180 * DAY ? "old" : ""}">${esc(rel(x.t))}</span>` : "";
    const stats = [h.handle, h.subsText, h.vidsText].filter(Boolean).map(esc).concat(lastT ? [lastT] : []).join("<i>·</i>");
    const ban = h.banner ? `<div class="sc-ban"><img src="${esc(h.banner)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>`
      : (done || k.banner) && h.thumb ? `<div class="sc-ban soft"><img src="${esc(h.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>`
      : `<div class="sc-ban${done ? "" : " sk"}"></div>`;
    const showVids = done || k.vids;
    const vids = !showVids ? `<div class="sc-v" data-sb="vids">${'<div><div class="sc-th sk"></div><div class="sk sk-t" style="margin-top:8px"></div></div>'.repeat(3)}</div>`
      : d.vids.length ? `<div class="sc-v" data-sb="vids">${d.vids.slice(0, 3).map((v) => `<a href="/watch?v=${esc(v.id)}" data-sc="play" data-v="${esc(v.id)}">
          <div class="sc-th"><img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">${v.duration ? `<em>${esc(v.duration)}</em>` : ""}</div>
          <div class="sc-vt" title="${esc(v.title)}">${esc(v.title)}</div></a>`).join("")}</div>` : "";
    const descKnown = done || k.desc || !!h.desc;
    return `${open.replace('class="sb-row', `${done ? "" : 'data-need="1" '}class="sb-row`)}${avHTML({ ...c, thumb: h.thumb || c.thumb })}${ban}
      <div class="sb-t"><a href="/channel/${esc(c.id)}" title="${esc(tipOf(c))}">${esc(h.name || c.name)}</a>
        ${stats ? `<span class="sc-st">${stats}</span>` : done ? `<span class="sc-st"></span>` : `<span class="sc-st sk"></span>`}
        <span class="sb-about${descKnown ? "" : " sk"}" title="${esc(h.desc || "")}">${esc(h.desc || "")}</span></div>
      ${vids}
      ${ctlHTML(c, st)}</div>`;
  }
  const skelHTML = (v) => v === "tile" ? '<div class="sb-row"><span class="sb-ph sk"></span><div class="sb-t"><span class="sk"></span></div></div>'.repeat(18)
    : v === "card" ? '<div class="sb-row"><span class="sb-ph"></span><div class="sc-ban sk"></div><div class="sb-t"><span class="sc-st sk"></span><span class="sb-about sk"></span></div></div>'.repeat(6)
    : '<div class="sb-row"><span class="sb-ph sk"></span><div class="sb-t"><span class="sb-about sk"></span></div><span></span><span></span></div>'.repeat(8);

  async function render(main) {
    const my = ++token;
    if (YW.subsPeek) YW.subsPeek.hide();
    flushAll(); // a pending unsubscribe from an earlier visit goes through now
    if (!running()) { bulk = null; sel.clear(); anchor = null; confirmAsk = false; selMode = false; }
    try { const s = YW.store ? await YW.store.get("settings") : null; if (s && VIEWS.includes(s.subsView)) view = s.subsView; } catch (e) { if (YW.err) YW.err.report(e, { src: "subs", ctx: "view setting" }); }
    if (my !== token || !main.isConnected) return;
    main.innerHTML = `<style>${STYLE}</style>
      <div class="sb-top page-h"><div><h1>Subscriptions</h1></div>
        <div class="sb-ctl">${vwHTML()}<div class="chips"><button class="chip ${sortBy === "name" ? "on" : ""}" data-sb="sort" data-k="name">A–Z</button><button class="chip ${sortBy === "idle" ? "on" : ""}" data-sb="sort" data-k="idle">Inactive</button><button class="chip" data-sb="selmode">Select</button></div>
        <label class="sb-find${q ? " open" : ""}" data-sb="findbox" aria-label="Search">${ic("search", 17)}<input data-sb="find" placeholder="Search" autocomplete="off" spellcheck="false" value="${esc(q)}"></label></div></div>
      <div class="sb-list v-${view}">${skelHTML(view)}</div>`;
    if (!main.dataset.sbWired) wire(main);
    try { list = await YW.subsList.get(); } catch (e) { if (YW.err) YW.err.report(e, { src: "subs", ctx: "list" }); list = []; }
    if (my !== token || !main.isConnected) return;
    list = [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    try { last = await loadLast(); } catch (e) { last = {}; }
    main.querySelector(".page-h h1").title = String(list.length);
    paint(main);
  }

  async function paint(main) {
    const box = main.querySelector(".sb-list"); if (!box) return;
    const v = view, my = ++paintSeq;
    let meta = {};
    if (v === "list") meta = (await L.get("chanMeta")).chanMeta || {};
    else if (v === "card") {
      const r = await L.get(["chanPeek", "chanMeta", "topicVids"]);
      caches = { peek: r.chanPeek || {}, meta: r.chanMeta || {}, vids: r.topicVids || {} };
    }
    if (my !== paintSeq || v !== view || !box.isConnected) return; // a newer paint or view switch won
    const t = q.toLowerCase();
    const shown = sorted(list).filter((c) => !pending.has(c.id) && (!t || c.name.toLowerCase().includes(t) || (c.handle || "").toLowerCase().includes(t)));
    shownIds = shown.map((c) => c.id);
    VIEWS.forEach((k) => box.classList.toggle("v-" + k, k === v));
    box.classList.toggle("sel", selMode || !!bulk);
    const sm = main.querySelector('[data-sb="selmode"]'); if (sm) sm.classList.toggle("on", selMode || !!bulk);
    if (io) { io.disconnect(); io = null; }
    if (cardIO) { cardIO.disconnect(); cardIO = null; }
    want.length = 0; vis.clear();
    if (v === "list") {
      box.innerHTML = shown.map((c) => rowHTML(c, meta[c.id] && meta[c.id].desc != null ? oneLine(meta[c.id].desc) : c.about ? oneLine(c.about) : null)).join("");
      watchRows(main);
    } else if (v === "tile") {
      box.innerHTML = shown.map(tileHTML).join(""); // tiles use only what the list already has: no requests
    } else {
      box.innerHTML = shown.map((c) => cardHTML(c, cardData(c))).join("");
      watchCards(main);
    }
    drawBar(main);
  }
  let paintSeq = 0;

  function setView(main, v) {
    if (!VIEWS.includes(v) || v === view) return;
    view = v;
    if (YW.subsPeek) YW.subsPeek.hide();
    main.querySelectorAll('[data-sb="view"]').forEach((b) => { const on = b.dataset.k === v; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
    paint(main); main.scrollTop = 0;
    if (YW.store) YW.store.update("settings", (s) => { s.subsView = v; }).catch((e) => { if (YW.err) YW.err.report(e, { src: "subs", ctx: "save view" }); });
  }

  // ---------- card view loading ----------
  // Cards on screen that still miss data load one at a time, only after scrolling has been still for IDLE ms,
  // through YW.subsPeek.load (YW.topicRank.channel, the shared yt queue). A fast scroll past never fetches.
  const IDLE = 350, CARD_GAP = 450;
  const vis = new Set();
  let cardIO = null, cardBusy = false, cardT = 0, lastScroll = 0;
  function watchCards(main) {
    cardIO = new IntersectionObserver((ents) => {
      ents.forEach((en) => { const id = en.target.dataset.id; if (en.isIntersecting) vis.add(id); else vis.delete(id); });
      schedCards(main);
    }, { root: main, rootMargin: "80px 0px" });
    main.querySelectorAll(".sb-row[data-need]").forEach((r) => cardIO.observe(r));
  }
  function schedCards(main) {
    clearTimeout(cardT);
    if (!vis.size) return;
    cardT = setTimeout(() => pumpCards(main), IDLE);
  }
  async function pumpCards(main) {
    if (cardBusy) return;
    cardBusy = true;
    try {
      while (view === "card" && main.isConnected && vis.size) {
        if (performance.now() - lastScroll < IDLE) { schedCards(main); break; }
        const row = [...main.querySelectorAll(".v-card .sb-row[data-need]")].find((r) => vis.has(r.dataset.id) && !tried.has(r.dataset.id));
        if (!row) break;
        const id = row.dataset.id, c = list.find((x) => x.id === id);
        tried.add(id); vis.delete(id);
        if (!c) continue;
        let d = null;
        try {
          if (YW.subsPeek && YW.subsPeek.load) d = await YW.subsPeek.load(id, { name: c.name, thumb: c.thumb, handle: c.handle, subsText: c.subs ? fmtN(c.subs) + " subscribers" : "", desc: c.about ? oneLine(c.about) : "" });
          else { const ch = await YW.topicRank.channel(id); d = ch ? { head: { name: ch.name || c.name, thumb: ch.thumb || c.thumb, handle: ch.handle || c.handle, subsText: ch.subs ? fmtN(ch.subs) + " subscribers" : "", desc: oneLine(ch.desc) }, vids: (ch.uploads || []).slice(0, 3).map(vidOf) } : null; }
        } catch (e) { if (YW.err) YW.err.report(e, { src: "subs", ctx: "card" }); }
        if (d && d.vids && d.vids.length && needLast(id)) { const t = newest(d.vids, Date.now()); if (t != null) { last[id] = { t, at: Date.now() }; saveLast(id, last[id]); } }
        const cur = view === "card" && main.isConnected && main.querySelector(`.v-card .sb-row[data-id="${CSS.escape(id)}"]`);
        if (cur) {
          const tmp = document.createElement("div");
          tmp.innerHTML = cardHTML(c, d ? { head: { ...cardData(c).head, ...strip(d.head) }, vids: d.vids || [], full: true } : cardData(c));
          if (tmp.firstElementChild) cur.replaceWith(tmp.firstElementChild);
        }
        await new Promise((r) => setTimeout(r, CARD_GAP));
      }
    } finally { cardBusy = false; }
  }

  // About lines: only rows on screen, one fetch at a time, a short pause between them.
  let busy = false;
  const want = [];
  function watchRows(main) {
    if (io) io.disconnect();
    io = new IntersectionObserver((ents) => {
      ents.forEach((en) => { if (en.isIntersecting) { const id = en.target.dataset.id; io.unobserve(en.target); if (!want.includes(id)) want.push(id); } });
      pump(main);
    }, { root: main, rootMargin: "200px 0px" });
    main.querySelectorAll(".sb-row[data-id]").forEach((r) => { if (r.querySelector(".sb-about.sk") || needLast(r.dataset.id)) io.observe(r); });
  }
  async function pump(main) {
    if (busy) return;
    busy = true;
    try {
      while (want.length && main.isConnected && main.querySelector(".sb-list")) {
        const id = want.shift();
        const row = main.querySelector(`.sb-row[data-id="${CSS.escape(id)}"]`);
        const wantAbout = row && row.querySelector(".sb-about.sk"), wantLast = needLast(id);
        if (!row || (!wantAbout && !wantLast)) continue;
        let about = "", ch = null;
        try { ch = await YW.topicRank.channel(id, { needUploads: wantLast }); about = oneLine(ch && ch.desc); }
        catch (e) { if (YW.err) YW.err.report(e, { src: "subs", ctx: "about" }); }
        const el = row.querySelector(".sb-about");
        if (el && wantAbout) { el.classList.remove("sk"); el.textContent = about; el.title = about; }
        if (ch && wantLast) {
          const t = ch.uploads && ch.uploads.length ? newest(ch.uploads, Date.now()) : 0;
          if (t != null) { last[id] = { t, at: Date.now() }; saveLast(id, last[id]); }
        }
        const ls = row.querySelector(".sb-last");
        if (ls && last[id]) ls.outerHTML = lastHTML(id);
        else if (ls && ls.classList.contains("sk")) ls.classList.remove("sk");
        await new Promise((r) => setTimeout(r, 400));
      }
    } finally { busy = false; }
  }

  // ---------- unsubscribe with undo ----------
  function toastEl(main) { return main.getRootNode().querySelector(".root"); }
  function showUndo(main, ch) {
    const host = toastEl(main); if (!host) return;
    host.querySelectorAll(".sb-toast").forEach((t) => t.remove());
    const t = document.createElement("div");
    t.className = "sb-toast";
    t.innerHTML = `<span>Unsubscribed from ${esc(ch.name)}</span><button>Undo</button>`;
    t.querySelector("button").addEventListener("click", (e) => { e.stopPropagation(); undo(main, ch.id); t.remove(); });
    host.appendChild(t);
    setTimeout(() => t.remove(), UNDO_MS);
  }
  function unsub(main, id) {
    const ch = list.find((c) => c.id === id); if (!ch || pending.has(id)) return;
    const row = main.querySelector(`.sb-row[data-id="${CSS.escape(id)}"]`);
    if (row) row.classList.add("gone");
    pending.set(id, { ch, timer: setTimeout(() => commit(main, id), UNDO_MS) });
    showUndo(main, ch);
  }
  function undo(main, id) {
    const p = pending.get(id); if (!p) return;
    clearTimeout(p.timer); pending.delete(id);
    const row = main.querySelector(`.sb-row[data-id="${CSS.escape(id)}"]`);
    if (row) row.classList.remove("gone"); else paint(main);
  }
  async function commit(main, id) {
    const p = pending.get(id); if (!p) return;
    pending.delete(id);
    try {
      await YW.topicRank.subscribe(id, false, p.ch.up);
      list = list.filter((c) => c.id !== id);
      await YW.subsList.drop(id);
      const row = main && main.querySelector(`.sb-row[data-id="${CSS.escape(id)}"]`);
      if (row) setTimeout(() => row.remove(), 300);
    } catch (e) {
      if (YW.err) YW.err.report(e, { src: "subs", ctx: "unsubscribe" });
      const row = main && main.querySelector(`.sb-row[data-id="${CSS.escape(id)}"]`);
      if (row) row.classList.remove("gone");
      if (YW.app && YW.app.toast) YW.app.toast(`Couldn't unsubscribe from ${p.ch.name}`);
    }
  }
  function flushAll(main) { [...pending.keys()].forEach((id) => { clearTimeout(pending.get(id).timer); commit(main, id); }); }
  window.addEventListener("pagehide", () => flushAll(null));

  // ---------- multi-select + bulk unsubscribe ----------
  const ST = { wait: "Queued", run: "Unsubscribing", fail: "Failed" };
  function syncRow(main, id) {
    const row = main.querySelector(`.sb-row[data-id="${CSS.escape(id)}"]`); if (!row) return;
    const on = sel.has(id), ck = row.querySelector(".sb-ck");
    row.classList.toggle("picked", on);
    if (ck) ck.setAttribute("aria-checked", String(on));
  }
  function setSel(main, ids, on) { ids.forEach((id) => { on ? sel.add(id) : sel.delete(id); syncRow(main, id); }); confirmAsk = false; selChanged(main); }
  function enterSel(main) { if (bulk && !running()) bulk = null; selMode = true; confirmAsk = false; selChanged(main); }
  function exitSel(main) {
    if (running()) return;
    if (bulk) { [...bulk.state.keys()].forEach((x) => rowState(main, x, null)); bulk = null; }
    anchor = null; const ids = [...sel]; sel.clear(); ids.forEach((id) => syncRow(main, id));
    selMode = false; confirmAsk = false; selChanged(main);
  }
  function selChanged(main) {
    const box = main.querySelector(".sb-list"); if (box) box.classList.toggle("sel", selMode || !!bulk);
    const sm = main.querySelector('[data-sb="selmode"]'); if (sm) sm.classList.toggle("on", selMode || !!bulk);
    drawBar(main);
  }
  function toggle(main, id, shift) {
    if (running()) return;
    if (bulk) { [...bulk.state.keys()].forEach((x) => rowState(main, x, null)); bulk = null; }
    const on = !sel.has(id);
    if (shift && anchor && anchor !== id) {
      const a = shownIds.indexOf(anchor), b = shownIds.indexOf(id);
      if (a >= 0 && b >= 0) { setSel(main, shownIds.slice(Math.min(a, b), Math.max(a, b) + 1), sel.has(anchor)); anchor = id; return; }
    }
    anchor = id; setSel(main, [id], on);
  }
  function drawBar(main) {
    const host = toastEl(main); if (!host) return;
    let bar = host.querySelector(".sb-bar");
    if (!main.querySelector(".sb-list") || (!selMode && !bulk)) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement("div"); bar.className = "sb-bar"; host.appendChild(bar); bar.addEventListener("click", (e) => onBar(main, e)); }
    const n = sel.size, all = shownIds.length && shownIds.every((id) => sel.has(id));
    if (bulk) {
      const { ids, done, failed, stop } = bulk;
      if (bulk.over) {
        const f = failed ? list.find((c) => c.id === failed) || bulk.names[failed] : null;
        bar.innerHTML = `<span class="n">${failed ? esc(`Stopped at ${f ? f.name : "a channel"} · ${done} of ${ids.length} done`) : esc(`Unsubscribed from ${done} of ${ids.length}`)}</span><button class="pri" data-bar="close">Done</button>`;
      } else bar.innerHTML = `<span class="n">${esc(`Unsubscribing ${Math.min(done + 1, ids.length)} of ${ids.length}`)}</span><button data-bar="stop"${stop ? " disabled" : ""}>${stop ? "Stopping" : "Stop"}</button>`;
    } else if (confirmAsk) {
      bar.innerHTML = `<span class="n">${esc(`Unsubscribe from ${n} channel${n > 1 ? "s" : ""}?`)}</span><button data-bar="back">Cancel</button><button class="dng" data-bar="go">Unsubscribe</button>`;
    } else {
      bar.innerHTML = `<span class="n">${n} selected</span><button data-bar="${all ? "none" : "all"}">${all ? "Deselect all" : "Select all"}</button><button data-bar="cancel">Cancel</button><button class="pri" data-bar="ask"${n ? "" : " disabled"}>Unsubscribe</button>`;
    }
  }
  function onBar(main, e) {
    const b = e.target.closest("[data-bar]"); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const k = b.dataset.bar;
    if (k === "all") setSel(main, shownIds, true);
    else if (k === "none") setSel(main, shownIds, false);
    else if (k === "cancel") exitSel(main);
    else if (k === "ask") { confirmAsk = true; drawBar(main); }
    else if (k === "back") { confirmAsk = false; drawBar(main); }
    else if (k === "go") runBulk(main);
    else if (k === "stop" && bulk) { bulk.stop = true; drawBar(main); }
    else if (k === "close") { bulk = null; sel.clear(); anchor = null; confirmAsk = false; selMode = false; paint(main); }
  }
  function rowState(main, id, st) {
    if (st) bulk.state.set(id, st); else bulk.state.delete(id);
    const row = main.isConnected && main.querySelector(`.sb-row[data-id="${CSS.escape(id)}"]`); if (!row) return;
    row.classList.remove("q-wait", "q-run", "q-fail");
    const slot = row.querySelector(".sb-st, [data-sb='unsub']");
    if (st) { row.classList.add("q-" + st); if (slot) slot.outerHTML = `<span class="sb-st">${esc(ST[st])}</span>`; }
    else if (slot) slot.outerHTML = unsubHTML(id);
  }
  async function runBulk(main) {
    if (running()) return;
    bulk = null;
    // Rows order on screen, and only channels still in the list.
    const order = shownIds.filter((id) => sel.has(id)).concat([...sel].filter((id) => !shownIds.includes(id)));
    const ids = order.filter((id) => list.some((c) => c.id === id) && !pending.has(id));
    if (!ids.length) { confirmAsk = false; drawBar(main); return; }
    const names = {}; ids.forEach((id) => { names[id] = list.find((c) => c.id === id); });
    bulk = { ids, names, state: new Map(), done: 0, failed: null, stop: false, over: false };
    confirmAsk = false;
    main.querySelectorAll(".sb-ck").forEach((x) => { x.disabled = true; });
    ids.forEach((id) => rowState(main, id, "wait"));
    selChanged(main);
    for (let i = 0; i < ids.length; i++) {
      if (bulk.stop) break;
      const id = ids[i], ch = names[id];
      rowState(main, id, "run"); drawBar(main);
      try {
        await YW.topicRank.subscribe(id, false, ch.up);
        bulk.done++;
        list = list.filter((c) => c.id !== id);
        sel.delete(id); bulk.state.delete(id);
        const row = main.isConnected && main.querySelector(`.sb-row[data-id="${CSS.escape(id)}"]`);
        if (row) { row.classList.add("gone"); setTimeout(() => row.remove(), 300); }
        shownIds = shownIds.filter((x) => x !== id);
      } catch (e) {
        if (YW.err) YW.err.report(e, { src: "subs", ctx: "bulk unsubscribe" });
        bulk.failed = id; rowState(main, id, "fail");
        break;
      }
      drawBar(main);
      if (i < ids.length - 1 && !bulk.stop) await new Promise((r) => setTimeout(r, BULK_GAP + Math.random() * BULK_JITTER));
    }
    // Whatever did not run goes back to a normal, still-selected row.
    ids.forEach((id) => { if (bulk.state.get(id) === "wait") rowState(main, id, null); });
    if (bulk.failed) setTimeout(() => { if (bulk && bulk.failed) rowState(main, bulk.failed, null); }, 8000);
    bulk.over = true;
    if (main.isConnected) main.querySelectorAll(".sb-ck").forEach((x) => { x.disabled = false; });
    const h = main.querySelector(".page-h h1"); if (h) h.title = String(list.length);
    drawBar(main);
  }

  function wire(main) {
    main.dataset.sbWired = "1";
    if (YW.subsPeek) YW.subsPeek.wire(main); // hover card (content/subs-peek.js)
    main.addEventListener("scroll", () => { lastScroll = performance.now(); if (cardIO) schedCards(main); }, { passive: true, capture: true });
    main.addEventListener("click", (e) => {
      const vw = e.target.closest('[data-sb="view"]');
      if (vw && main.querySelector(".sb-list")) { e.preventDefault(); e.stopPropagation(); setView(main, vw.dataset.k); return; }
      const pl = e.target.closest('a[data-sc="play"]');
      if (pl && main.querySelector(".sb-list") && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault(); e.stopPropagation();
        if (YW.subsPeek) YW.subsPeek.hide();
        (async () => {
          try {
            const s = YW.store ? await YW.store.get("session") : null;
            if (YW.sessionActive && !YW.sessionActive(s) && YW.app && YW.app.openSheet) return YW.app.openSheet();
          } catch (x) { if (YW.err) YW.err.report(x, { src: "subs", ctx: "session" }); }
          location.href = "/watch?v=" + encodeURIComponent(pl.dataset.v);
        })();
        return;
      }
      const so = e.target.closest('[data-sb="sort"]');
      if (so && main.querySelector(".sb-list")) {
        e.preventDefault(); e.stopPropagation();
        sortBy = so.dataset.k;
        main.querySelectorAll('[data-sb="sort"]').forEach((x) => x.classList.toggle("on", x === so));
        paint(main); main.scrollTop = 0; return;
      }
      const sm = e.target.closest('[data-sb="selmode"]');
      if (sm && main.querySelector(".sb-list")) { e.preventDefault(); e.stopPropagation(); selMode ? exitSel(main) : enterSel(main); return; }
      const ck = e.target.closest('[data-sb="ck"]');
      if (ck && main.querySelector(".sb-list")) {
        e.preventDefault(); e.stopPropagation();
        toggle(main, ck.closest(".sb-row").dataset.id, e.shiftKey);
        return;
      }
      const rw = e.target.closest(".sb-row[data-id]");
      if (rw && selMode && !running() && !e.target.closest("a, button, input") && main.querySelector(".sb-list")) {
        e.preventDefault(); e.stopPropagation();
        toggle(main, rw.dataset.id, e.shiftKey); return;
      }
      const b = e.target.closest('[data-sb="unsub"]'); if (!b || !main.querySelector(".sb-list")) return;
      e.preventDefault(); e.stopPropagation();
      unsub(main, b.dataset.id);
    });
    main.addEventListener("input", (e) => {
      const i = e.target.closest('[data-sb="find"]'); if (!i) return;
      q = i.value.trim(); paint(main);
    });
    main.addEventListener("keydown", (e) => {
      const i = e.target.closest('[data-sb="find"]'); if (!i) return;
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); if (i.value) { i.value = ""; q = ""; paint(main); } i.blur(); }
    });
    // Search is an icon until pressed, then widens into the field; it folds back when left empty.
    main.addEventListener("pointerdown", (e) => {
      const f = e.target.closest('[data-sb="findbox"]'); if (!f || f.classList.contains("open")) return;
      e.preventDefault(); f.classList.add("open"); f.querySelector("input").focus({ preventScroll: true });
    });
    main.addEventListener("focusin", (e) => { const f = e.target.closest && e.target.closest('[data-sb="find"]') && e.target.closest('[data-sb="findbox"]'); if (f) f.classList.add("open"); });
    main.addEventListener("focusout", (e) => {
      const i = e.target.closest && e.target.closest('[data-sb="find"]'); if (!i || i.value) return;
      const f = i.closest('[data-sb="findbox"]'); if (f) f.classList.remove("open");
    });
    // The select bar lives outside this page's markup: drop it when another page replaces this one.
    new MutationObserver(() => { if (!main.querySelector(".sb-list")) { const b = toastEl(main) && toastEl(main).querySelector(".sb-bar"); if (b) b.remove(); } }).observe(main, { childList: true });
    // Shift-click on rows would otherwise select page text.
    main.addEventListener("mousedown", (e) => { if (e.shiftKey && selMode && e.target.closest(".sb-row[data-id]") && main.querySelector(".sb-list")) e.preventDefault(); });
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !main.isConnected || !main.querySelector(".sb-list") || running() || !selMode) return;
      if (e.target.closest && e.target.closest("input, textarea")) return;
      e.preventDefault(); e.stopPropagation(); exitSel(main);
    }, true);
  }

  return { render };
})();
