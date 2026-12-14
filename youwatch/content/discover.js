// Topic discovery: ranks the best recent videos for each "Topic I love" and finds channels worth following.
// Every YouTube call goes through YW.yt.call (the slow shared queue). Stats, searches and channel data are cached,
// so a repeat visit costs nothing and each page open fetches only a few new things.
window.YW = window.YW || {};

YW.topicRank = (() => {
  const L = chrome.storage.local;
  const DAY = 864e5, HOUR = 36e5;
  const STATS_TTL = 7 * DAY, SEARCH_TTL = 12 * HOUR, META_TTL = 30 * DAY, UP_TTL = 12 * HOUR;
  const VIDEOS_TAB = "EgZ2aWRlb3PyBgQKAjoA";
  const report = (e, ctx) => { try { if (YW.err) YW.err.report(e, { src: "discover", ctx }); } catch (x) { /* never loop */ } };

  // ---------- small helpers ----------
  const txt = (t) => !t ? "" : typeof t === "string" ? t : t.simpleText ?? (t.runs ? t.runs.map((r) => r.text).join("") : t.content ?? "");
  function find(o, pred, d = 0) {
    if (!o || typeof o !== "object" || d > 40) return undefined;
    if (pred(o)) return o;
    for (const k in o) { const r = find(o[k], pred, d + 1); if (r !== undefined) return r; }
    return undefined;
  }
  // First string anywhere in the response that matches re; returns the first capture group.
  function findStr(o, re, d = 0) {
    if (o == null || d > 40) return null;
    if (typeof o === "string") { const m = o.match(re); return m ? m[1] : null; }
    if (typeof o !== "object") return null;
    for (const k in o) { const r = findStr(o[k], re, d + 1); if (r != null) return r; }
    return null;
  }
  const num = (s) => {
    if (typeof s === "number") return s;
    const m = String(s || "").replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
    if (!m) return 0;
    return Math.round(parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase()] || 1));
  };
  const ageDays = (a) => {
    const m = String(a || "").match(/(\d+)\s*(second|minute|hour|day|week|month|year)/i);
    if (!m) return 999;
    return +m[1] * ({ second: 0, minute: 0, hour: 0.04, day: 1, week: 7, month: 30, year: 365 }[m[2].toLowerCase()]);
  };
  const durSec = (d) => (d && d !== "LIVE" ? d.split(":").map(Number).reduce((a, b) => a * 60 + b, 0) : 0);
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

  // Storage objects with one write at a time per key, so parallel shelves don't overwrite each other.
  const chains = {};
  const getKey = async (k) => (await L.get(k))[k] || {};
  function putKey(k, fn) {
    chains[k] = (chains[k] || Promise.resolve()).then(async () => { const cur = await getKey(k); fn(cur); await L.set({ [k]: cur }); }).catch((e) => report(e, "save " + k));
    return chains[k];
  }
  const trim = (obj, max) => {
    const e = Object.entries(obj);
    if (e.length <= max) return;
    e.sort((a, b) => (a[1].at || 0) - (b[1].at || 0)).slice(0, e.length - max).forEach(([k]) => delete obj[k]);
  };

  // ---------- topic terms ----------
  const STOP = new Set(["the", "and", "for", "with", "from", "how", "what", "this", "that", "into", "your", "you", "explained", "reviews", "review", "video", "videos", "documentary", "analysis", "essay"]);
  const meta = (t) => (YW.feed && YW.feed.topicMeta ? YW.feed.topicMeta(t) : t);
  function termsOf(t) {
    const m = meta(t);
    const s = [m.label, m.q].filter(Boolean).join(" ").toLowerCase();
    return [...new Set(s.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && !STOP.has(w)))];
  }
  function hitFrac(title, terms) {
    if (!terms.length) return 0;
    const words = String(title || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    let h = 0;
    for (const term of terms) {
      const stem = term.length > 5 ? term.slice(0, 5) : term;
      if (term.length <= 3 ? words.includes(term) : words.some((w) => w.startsWith(stem))) h++;
    }
    return h / terms.length;
  }

  // Titles built to provoke get pushed down. Engagement from outrage is the thing we refuse to reward.
  const BAIT = /(!{2,}|\?{2,}|\bshock(ing|ed)?\b|you won'?t believe|\binsane\b|\bexposed\b|\bdestroy(s|ed)\b|gone wrong|\bmeltdown\b|\bslams?\b|\bowned\b|\bdrama\b|\bscam\b|😱|🤯|😡|😭)/iu;
  function baitMul(title) {
    let m = 1;
    if (BAIT.test(title || "")) m *= 0.7;
    const w = String(title || "").match(/\b[A-Za-z]{3,}\b/g) || [];
    if (w.length >= 4 && w.filter((x) => x === x.toUpperCase()).length / w.length > 0.5) m *= 0.75;
    return m;
  }

  // ---------- video stats (likes, comments, exact views) ----------
  // One "next" call per video, only for the leading candidates, cached for a week.
  async function fetchStats(id) {
    const j = await YW.yt.call("next", { videoId: id });
    let likes = null;
    for (const m of j.frameworkUpdates?.entityBatchUpdate?.mutations || []) {
      const e = m.payload && m.payload.likeCountEntity;
      if (e) { const n = e.likeCountIfIndifferentNumber ?? txt(e.likeCountIfIndifferent) ?? txt(e.expandedLikeCountIfIndifferent); if (n != null && n !== "") likes = num(n); break; }
    }
    if (likes == null) { const s = findStr(j, /along with ([\d,]+) other/i); if (s) likes = num(s); }
    const vc = find(j, (o) => o.videoViewCountRenderer)?.videoViewCountRenderer;
    const views = vc ? num(txt(vc.originalViewCount) || txt(vc.viewCount)) : 0;
    let comments = null;
    const ce = find(j, (o) => o.commentsEntryPointHeaderRenderer)?.commentsEntryPointHeaderRenderer;
    if (ce && txt(ce.commentCount)) comments = num(txt(ce.commentCount));
    if (comments == null) {
      const p = find(j, (o) => o.engagementPanelSectionListRenderer?.panelIdentifier === "engagement-panel-comments-section");
      const info = p && find(p, (o) => o.engagementPanelTitleHeaderRenderer)?.engagementPanelTitleHeaderRenderer?.contextualInfo;
      if (info && txt(info)) comments = num(txt(info));
    }
    return { at: Date.now(), v: views, l: likes, c: comments };
  }
  async function statsFor(list, max) {
    const stats = await getKey("vidStats");
    const need = list.filter((v) => !(stats[v.id] && Date.now() - stats[v.id].at < STATS_TTL)).slice(0, Math.max(0, max));
    if (!need.length) return stats;
    const got = await Promise.all(need.map((v) => fetchStats(v.id).catch((e) => { report(e, "stats " + v.id); return null; })));
    const add = {};
    need.forEach((v, i) => { if (got[i]) add[v.id] = stats[v.id] = got[i]; });
    if (Object.keys(add).length) await putKey("vidStats", (cur) => { Object.assign(cur, add); trim(cur, 1500); });
    return stats;
  }

  // ---------- scoring ----------
  // relevance × recency × quality. Quality is mostly the like-to-view ratio (smoothed so tiny videos can't spike),
  // with small capped weights for comments and reach. Raw counts never dominate.
  function score(v, terms, st) {
    const f = hitFrac(v.title, terms);
    let rel = Math.max(f ? 0.6 + 0.4 * Math.min(1, f * 1.5) : 0.3, v._src || 0.5);
    if (f && v._src) rel = Math.min(1, rel + 0.08);
    const d = ageDays(v.age);
    const rec = d >= 999 ? 0.2 : Math.max(0.15, Math.pow(0.5, d / 60));
    const V = (st && st.v) || num(v.views);
    let likeS = 0.6, comS = 0.4, like = null;
    if (st && st.l != null && V > 0) { like = st.l / V; likeS = Math.min(1.3, ((st.l + 0.025 * 2000) / (V + 2000)) / 0.04); }
    if (st && st.c != null && V > 0) comS = Math.min(1, st.c / V / 0.004);
    const reach = clamp((Math.log10(V + 1) - 2) / 4);
    const q = 0.75 * likeS + 0.12 * comS + 0.13 * reach;
    const dur = durSec(v.duration), dm = dur && dur < 240 ? 0.85 : 1;
    return { s: rel * (0.3 + 0.7 * rec) * q * baitMul(v.title) * dm * (YW.feedTaste ? YW.feedTaste.mul(v) : 1), like, com: st ? st.c : null, V }; // feedTaste: onboarding picks (onboard.js)
  }
  const hoverOf = (x) => [x.like != null ? (x.like * 100).toFixed(1) + "% likes" : "", x.com != null ? x.com.toLocaleString() + " comments" : ""].filter(Boolean).join(" · ");

  // One search per topic (this year's uploads, relevance order), kept 12 hours.
  async function searchPool(topic) {
    const m = meta(topic);
    const c = await getKey("topicSearch");
    const hit = c[m.key];
    if (hit && Date.now() - hit.at < SEARCH_TTL && hit.v.length) return hit.v;
    try {
      const v = (await YW.yt.search(m.q || m.label, { date: 5 })).slice(0, 30);
      if (v.length) await putKey("topicSearch", (cur) => { cur[m.key] = { at: Date.now(), v }; trim(cur, 40); });
      return v;
    } catch (e) { report(e, "search " + m.key); return hit ? hit.v : []; }
  }

  // Ranked videos for a topic. `enrich` caps how many new stat lookups this call may make.
  async function rank(topic, settings, { watched = new Set(), enrich = 8, n = 12, creators = 5 } = {}) {
    const terms = termsOf(topic);
    const [sp, cp] = await Promise.all([
      searchPool(topic),
      YW.feed && YW.feed.creatorUploads ? YW.feed.creatorUploads(topic, settings, watched, creators).catch((e) => { report(e, "creators"); return null; }) : null
    ]);
    const pinned = new Set(((cp && cp.pinned) || []).map((c) => c.id));
    const lineup = new Set(((cp && cp.list) || []).map((c) => c.id));
    const cands = new Map();
    sp.forEach((v, i) => cands.set(v.id, { ...v, _src: Math.max(0.5, 0.85 - i * 0.012) }));
    const names = new Map(((cp && cp.list) || []).map((c) => [c.id, c.name]));
    ((cp && cp.per) || []).flat().forEach((v) => {
      if (names.get(v.channelId)) v = { ...v, channel: names.get(v.channelId) };
      const src = pinned.has(v.channelId) ? 0.85 : 0.7;
      const x = cands.get(v.id);
      if (x) x._src = Math.min(1, Math.max(x._src, src) + 0.1); else cands.set(v.id, { ...v, _src: src });
    });
    cands.forEach((v) => { if (lineup.has(v.channelId) && v._src < 0.7) v._src = 0.7; });
    let list = [...cands.values()].filter((v) => v.duration !== "LIVE" && !watched.has(v.id) && !(v.progress > 0.03));
    if (YW.feed) list = await YW.feed.allow(list, settings, 40);
    let stats = await getKey("vidStats");
    const order = () => list.map((v) => ({ v, x: score(v, terms, stats[v.id]) })).sort((a, b) => b.x.s - a.x.s);
    let ranked = order();
    if (enrich > 0) { stats = await statsFor(ranked.slice(0, n * 2).map((r) => r.v), enrich); ranked = order(); }
    // At most two per channel, so one loud creator can't own the topic.
    const per = new Map(), out = [];
    for (const r of ranked) {
      const k = r.v.channelId || r.v.channel;
      if ((per.get(k) || 0) >= 2) continue;
      per.set(k, (per.get(k) || 0) + 1);
      const v = { ...r.v }; delete v._src;
      v.why = hoverOf(r.x);
      out.push(v);
      if (out.length >= n) break;
    }
    return out;
  }

  // Home topic rows: ranked, then rotated by the Refresh history. Lookups are shared across all rows of one render.
  let homeBudget = 12;
  const startRender = () => { homeBudget = 12; };
  async function shelf(topic, settings, watched, n = 6) {
    const enrich = Math.min(4, homeBudget); homeBudget -= enrich;
    const ranked = await rank(topic, settings, { watched, enrich, n: n * 2, creators: 3 });
    return YW.feed ? (await YW.feed.fresh(ranked)).slice(0, n) : ranked.slice(0, n);
  }

  // ---------- channels ----------
  // Channel data from one Videos-tab browse: name, photo, description, subscribers, subscribed state and uploads.
  function parseChannel(j, id) {
    const md = j.metadata?.channelMetadataRenderer || {};
    const th = (md.avatar?.thumbnails || []).slice(-1)[0]?.url || "";
    const subs = num(findStr(j.header || j, /^([\d.,]+\s*[KMB]?)\s+subscribers?$/i) || findStr(j.header || j, /([\d.,]+\s*[KMB]?)\s+subscribers?/i) || "");
    let subscribed = null;
    for (const m of j.frameworkUpdates?.entityBatchUpdate?.mutations || []) {
      const e = m.payload && m.payload.subscriptionStateEntity; if (e && typeof e.subscribed === "boolean") { subscribed = e.subscribed; break; }
    }
    if (subscribed == null) { const b = find(j.header || {}, (o) => o.subscribeButtonRenderer)?.subscribeButtonRenderer; if (b && typeof b.subscribed === "boolean") subscribed = b.subscribed; }
    const sp = find(j, (o) => o.subscribeEndpoint)?.subscribeEndpoint?.params || "";
    const handle = findStr(j.header || {}, /^(@[\w.-]+)$/) || "";
    return { at: Date.now(), name: md.title || "", thumb: th.startsWith("//") ? "https:" + th : th, desc: md.description || "", subs, subscribed, sp, handle, id };
  }
  async function cachedChannel(id) {
    const [m, up] = await Promise.all([getKey("chanMeta"), getKey("topicVids")]);
    return { meta: m[id] && Date.now() - m[id].at < META_TTL ? m[id] : null, up: up[id] && Date.now() - up[id].at < UP_TTL ? up[id].v : null, staleUp: up[id] ? up[id].v : null };
  }
  async function channel(id, { fetch = true, needUploads = true, onRaw = null } = {}) {
    const c = await cachedChannel(id);
    if (c.meta && (c.up || !needUploads)) return { ...c.meta, uploads: c.up || c.staleUp || [] };
    if (!fetch) return c.meta ? { ...c.meta, uploads: c.up || c.staleUp || [] } : null;
    const j = await YW.yt.call("browse", { browseId: id, params: VIDEOS_TAB });
    if (onRaw) { try { onRaw(j); } catch (e) { report(e, "onRaw"); } } // subs hover card reads the header from the same response
    const m = parseChannel(j, id);
    const uploads = YW.yt._parse.videos(j).slice(0, 30).map((x) => ({ ...x, channel: m.name || x.channel, channelId: id }));
    await putKey("chanMeta", (cur) => { cur[id] = m; trim(cur, 3000); });
    if (uploads.length) await putKey("topicVids", (cur) => { cur[id] = { at: Date.now(), v: uploads }; trim(cur, 160); });
    return { ...m, uploads };
  }
  async function setSubscribed(id, on) {
    await putKey("chanMeta", (cur) => { if (cur[id]) cur[id].subscribed = on; });
  }

  // Channel quality: consistent per-upload reach, steady cadence, staying on topic. Size alone earns nothing.
  function channelScore(ch, terms, stats, fromSearch) {
    const ups = ch.uploads || [];
    const ages = ups.map((v) => ageDays(v.age));
    const n90 = ages.filter((d) => d <= 90).length;
    const cadence = n90 === 0 ? 0.05 : n90 > 90 ? 0.5 : Math.min(1, n90 / 6);
    const settled = ups.filter((v, i) => ages[i] >= 3 && ages[i] <= 365).map((v) => num(v.views)).filter((x) => x > 0);
    const med = median(settled);
    let eng = ch.subs > 0 && med > 0 ? clamp((Math.log10(med / ch.subs) + 2.3) / 2) : med > 0 ? clamp((Math.log10(med) - 3) / 3) : 0.2;
    const logs = settled.map((x) => Math.log10(x));
    let cons = 0.4;
    if (logs.length >= 4) { const mu = logs.reduce((a, b) => a + b, 0) / logs.length; const sd = Math.sqrt(logs.reduce((a, b) => a + (b - mu) ** 2, 0) / logs.length); cons = clamp(1 - (sd - 0.15) / 0.6); }
    const likes = ups.map((v) => stats[v.id]).filter((s) => s && s.l != null && s.v > 0).map((s) => s.l / s.v);
    const likeR = likes.length ? likes.reduce((a, b) => a + b, 0) / likes.length : null;
    if (likeR != null) eng = 0.5 * eng + 0.5 * clamp(likeR / 0.04);
    const onTopic = ups.length ? ups.filter((v) => hitFrac(v.title, terms) > 0).length / ups.length : 0;
    const focus = Math.min(1, 0.4 + 0.6 * Math.min(1, onTopic / 0.5) + (fromSearch ? 0.15 : 0));
    let s = 0.35 * eng + 0.25 * cons + 0.2 * cadence + 0.2 * focus;
    if (ch.subs && ch.subs < 1000) s *= 0.7;
    const perWeek = n90 / 13;
    const hover = [ch.subs ? fmtN(ch.subs) + " subscribers" : "", perWeek >= 1 ? Math.round(perWeek) + " a week" : n90 ? Math.max(1, Math.round(n90 / 3)) + " a month" : "", med ? fmtN(med) + " views typical" : "", likeR != null ? (likeR * 100).toFixed(1) + "% likes" : ""].filter(Boolean).join(" · ");
    return { s, hover };
  }
  const fmtN = (n) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : String(Math.round(n));

  // Channels to follow for a topic. Fetches at most `fetch` channels it hasn't seen this fortnight.
  async function channels(topic, settings, { fetch = 8, n = 8, videos = [] } = {}) {
    const terms = termsOf(topic);
    const p = (settings.topicPins || {})[meta(topic).key] || {};
    const skip = new Set([...(p.drop || []), ...(p.pin || []).map((c) => c.id)]);
    const ruled = (settings.rules && settings.rules.channels || []).map((c) => c.id).filter(Boolean);
    ruled.forEach((id) => skip.add(id));
    const found = YW.feed ? await YW.feed.creatorsFor(topic).catch(() => []) : [];
    const cands = new Map();
    found.forEach((c) => cands.set(c.id, { id: c.id, name: c.name, thumb: c.thumb, subs: c.subs, fromSearch: true }));
    videos.forEach((v) => { if (v.channelId && !cands.has(v.channelId)) cands.set(v.channelId, { id: v.channelId, name: v.channel, fromSearch: false }); });
    const stats = await getKey("vidStats");
    const out = [];
    let left = fetch;
    for (const c of cands.values()) {
      if (skip.has(c.id)) continue;
      let ch = null;
      try { ch = await channel(c.id, { fetch: left > 0 }); } catch (e) { report(e, "channel " + c.id); left = 0; }
      if (ch && !(ch.at && Date.now() - ch.at < 1000)) { /* came from cache */ } else if (ch) left--;
      if (!ch || ch.subscribed) continue;
      const full = { ...c, ...ch, name: ch.name || c.name, thumb: ch.thumb || c.thumb, subs: ch.subs || c.subs };
      out.push({ ...full, ...channelScore(full, terms, stats, c.fromSearch) });
    }
    return out.sort((a, b) => b.s - a.s).slice(0, n);
  }

  async function subscribe(id, on, params) {
    const body = { channelIds: [id] };
    if (params) body.params = params;
    await YW.yt.call(on ? "subscription/subscribe" : "subscription/unsubscribe", body);
    await setSubscribed(id, on);
    try {
      if (YW.subsList && !on) await YW.subsList.drop(id);
      else if (YW.subsList) { const m = (await getKey("chanMeta"))[id] || { name: "" }; await YW.subsList.put({ id, name: m.name, thumb: m.thumb || "", handle: m.handle || "", subs: m.subs || 0, about: "", up: "", sp: m.sp || "" }); }
    } catch (e) { report(e, "subs list"); }
  }

  return { rank, shelf, startRender, channels, channel, subscribe, termsOf, score, fetchStats, _t: { num, ageDays, hitFrac, baitMul, channelScore, parseChannel } };
})();

// ---------------- Discover page ----------------
YW.discoverPage = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 16) => (YW.icon ? YW.icon(n, s) : "");
  const STYLE = `
    .dc { display: flex; flex-direction: column; gap: 22px; margin-top: -18px; }
    .dc-head { display: flex; align-items: center; gap: 28px; flex-wrap: wrap; }
    .dc-head h1 { font-size: 34px; font-weight: 600; letter-spacing: -.9px; margin: 0; }
    .dc-topics { gap: 8px; flex: 1; min-width: 0; }
    #dc-chans { margin-top: 30px; }
    .dc-chans { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 28px 18px; }
    .dc-ch { display: flex; flex-direction: column; align-items: center; gap: 10px; min-width: 0; }
    .dc-ch a { display: flex; flex-direction: column; align-items: center; gap: 10px; color: inherit; text-decoration: none; min-width: 0; max-width: 100%; }
    .dc-ch img, .dc-ch .dc-ph { width: 88px; height: 88px; border-radius: 50%; object-fit: cover; box-shadow: 0 0 0 1px rgba(255,255,255,.14); transition: transform .18s ease; background: rgba(255,255,255,.06); }
    .dc-ch .dc-ph { display: grid; place-items: center; font-size: 30px; font-weight: 600; color: var(--dim); }
    .dc-ch a:hover img { transform: scale(1.04); }
    .dc-ch b { font-size: 14px; font-weight: 600; text-align: center; max-width: 100%; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .dc-ch .btn-glass { height: 34px; padding: 0 14px; font-size: 13px; }
    .dc-ch .btn-glass.on { background: rgba(255,255,255,.92); color: #0A0A0B; border-color: #fff; }
    .dc-sk { width: 88px; height: 88px; border-radius: 50%; }
  `;
  let cur = { key: null, token: 0 };

  async function render(main) {
    const app = YW.app;
    const settings = await YW.store.get("settings");
    const topics = settings.topics || [];
    const token = ++cur.token;
    const want = new URLSearchParams(location.search).get("t");
    const t = topics.find((x) => x.key === want) || topics[0];
    main.innerHTML = `<style>${STYLE}</style>
      <div class="dc"><div class="dc-head"><h1>Discover</h1>
      ${topics.length ? `<div class="chips dc-topics">${topics.map((x) => `<button class="chip ${x.key === t.key ? "on" : ""}" data-dc="topic" data-k="${esc(x.key)}">${esc(x.label)}</button>`).join("")}</div></div>
      <div class="sec" id="dc-vids">${app.skeletonRow(9)}</div>
      <div class="sec" id="dc-chans">${app.secH("Channels to follow")}<div class="dc-chans">${'<div class="dc-ch"><div class="dc-sk sk"></div></div>'.repeat(6)}</div></div>`
      : `</div><div class="empty"><div><b>Topics I love</b></div><button class="btn-white" data-dc="pick">${ic("plus", 16)} Pick topics</button></div>`}</div>`;
    if (!main.dataset.dcWired) { main.dataset.dcWired = "1"; main.addEventListener("click", onClick); }
    if (!t) return;
    cur.key = t.key;
    const live = () => cur.token === token && main.isConnected && main.querySelector("#dc-vids");
    let hist = [];
    try { const { feed = {} } = await chrome.storage.local.get("feed"); hist = (feed.history && feed.history.v) || []; } catch (e) { /* none */ }
    const watched = new Set(hist.map((v) => v.id));
    let vids = [];
    try {
      vids = await YW.topicRank.rank(t, settings, { watched, enrich: 12, n: 9, creators: 6 });
      if (!live()) return;
      const saved = await app.savedSet();
      const el = main.querySelector("#dc-vids");
      el.innerHTML = vids.length ? app.row(app.remember(vids), saved) : "";
      vids.forEach((v) => { if (v.why) { const c = el.querySelector(`.card[data-id="${CSS_ESC(v.id)}"]`); if (c) c.title = v.why; } });
    } catch (e) { if (YW.err) YW.err.report(e, { src: "discover", ctx: "rank" }); const el = main.querySelector("#dc-vids"); if (el) el.innerHTML = ""; }
    if (!live()) return;
    try {
      const list = await YW.topicRank.channels(t, await YW.store.get("settings"), { fetch: 8, n: 10, videos: vids });
      if (!live()) return;
      const el = main.querySelector("#dc-chans");
      el.innerHTML = list.length ? app.secH("Channels to follow") + `<div class="dc-chans">${list.map(chHTML).join("")}</div>` : "";
    } catch (e) { if (YW.err) YW.err.report(e, { src: "discover", ctx: "channels" }); const el = main.querySelector("#dc-chans"); if (el) el.innerHTML = ""; }
  }
  const CSS_ESC = (s) => (window.CSS && window.CSS.escape ? window.CSS.escape(s) : String(s).replace(/"/g, '\\"'));

  function chHTML(c) {
    const av = c.thumb ? `<img src="${esc(c.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="dc-ph">${esc(((c.name || "?").trim()[0] || "?").toUpperCase())}</span>`;
    return `<div class="dc-ch" title="${esc(c.hover)}"><a href="/channel/${esc(c.id)}">${av}<b>${esc(c.name)}</b></a>
      <button class="btn-glass" data-dc="sub" data-cid="${esc(c.id)}" data-name="${esc(c.name)}" data-thumb="${esc(c.thumb || "")}" data-sp="${esc(c.sp || "")}">${ic("plus", 14)} Subscribe</button></div>`;
  }

  async function onClick(e) {
    const b = e.target.closest("[data-dc]"); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const f = b.dataset.dc;
    if (f === "topic") {
      const p = new URLSearchParams(location.search); p.set("t", b.dataset.k);
      history.replaceState({}, "", "/?" + p.toString());
      return render(b.closest(".main"));
    }
    if (f === "pick") return YW.app.go("settings", { sec: "feed" });
    if (f === "sub") {
      const id = b.dataset.cid, on = !b.classList.contains("on");
      b.disabled = true;
      try {
        await YW.topicRank.subscribe(id, on, on ? b.dataset.sp : "");
        b.classList.toggle("on", on);
        b.innerHTML = on ? `${ic("check", 14)} Subscribed` : `${ic("plus", 14)} Subscribe`;
        // A followed channel also joins this topic's creators, so its uploads reach the topic row.
        if (cur.key) await YW.store.update("settings", (s) => {
          s.topicPins = s.topicPins || {};
          const p = (s.topicPins[cur.key] = s.topicPins[cur.key] || { pin: [], drop: [] }); p.pin = p.pin || [];
          const i = p.pin.findIndex((c) => c.id === id);
          if (on && i < 0) p.pin.push({ id, name: b.dataset.name, thumb: b.dataset.thumb });
          if (!on && i >= 0) p.pin.splice(i, 1);
        });
      } catch (err) {
        if (YW.err) YW.err.report(err, { src: "discover", ctx: "subscribe" });
        if (YW.app.toast) YW.app.toast("YouTube didn't answer");
      }
      b.disabled = false;
    }
  }

  return { render };
})();
