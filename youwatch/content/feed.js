// Home feed rules: fresh picks on every Refresh, hide rules, and "Topics I love" from top creators.
// Everything is stored in chrome.storage.local. Every YouTube call goes through YW.yt.call (the slow shared queue).
window.YW = window.YW || {};

YW.feed = (() => {
  const L = chrome.storage.local;

  // ---------- 1. rotation: what was shown before a Refresh goes to the back of the line ----------
  // feedSeen = { cur: [ids shown since the last Refresh], hist: { id: shownAt } }
  const SEEN_MAX = 2000, SEEN_DAYS = 10;
  let seenMem = null, seenChain = Promise.resolve(), curAdd = new Set(), curTimer = 0;
  async function seen() {
    if (!seenMem) seenMem = (await L.get("feedSeen")).feedSeen || { cur: [], hist: {} };
    return seenMem;
  }
  function saveSeen(fn) {
    seenChain = seenChain.then(async () => {
      const s = await seen();
      fn(s);
      const cut = Date.now() - SEEN_DAYS * 864e5;
      let e = Object.entries(s.hist).filter(([, t]) => t > cut);
      if (e.length > SEEN_MAX) e = e.sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
      s.hist = Object.fromEntries(e);
      s.cur = s.cur.slice(-600);
      await L.set({ feedSeen: s });
    }).catch(() => {});
    return seenChain;
  }
  // Unseen videos first in their ranked order, then the ones shown longest ago.
  async function fresh(list) {
    const s = await seen();
    const un = [], old = [];
    list.forEach((v) => (s.hist[v.id] ? old : un).push(v));
    old.sort((a, b) => s.hist[a.id] - s.hist[b.id]);
    return [...un, ...old];
  }
  function mark(list) {
    (list || []).forEach((v) => v && v.id && curAdd.add(v.id));
    clearTimeout(curTimer);
    curTimer = setTimeout(() => { const add = [...curAdd]; curAdd = new Set(); saveSeen((s) => { s.cur = [...new Set([...s.cur, ...add])]; }); }, 300);
  }
  // Refresh: everything on screen now counts as seen, so the next build reaches for something new.
  async function nextGen() {
    clearTimeout(curTimer);
    const add = [...curAdd]; curAdd = new Set();
    await saveSeen((s) => { const now = Date.now(); [...s.cur, ...add].forEach((id) => { s.hist[id] = now; }); s.cur = []; });
  }

  // ---------- 2. rules ----------
  // YouTube's own category ids. The player reports the name, so both are kept.
  const CAT_IDS = { "1": "Film & Animation", "2": "Autos & Vehicles", "10": "Music", "15": "Pets & Animals", "17": "Sports", "19": "Travel & Events", "20": "Gaming", "22": "People & Blogs", "23": "Comedy", "24": "Entertainment", "25": "News & Politics", "26": "Howto & Style", "27": "Education", "28": "Science & Technology", "29": "Nonprofits & Activism" };
  const MUSIC_TITLE = /\b(official (music )?video|lyrics?|lyrical|jukebox|full album|audio song|video song|songs?|remix|music video|visualizer)\b/i;
  const rulesOf = (settings) => {
    const r = (settings && settings.rules) || {};
    return { cats: r.cats || [], words: r.words || [], channels: r.channels || [] };
  };
  const hasRules = (r) => r.cats.length || r.words.length || r.channels.length;
  const wordRe = (w) => new RegExp("(^|[^\\p{L}\\p{N}])" + w.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&") + "($|[^\\p{L}\\p{N}])", "iu");
  function matcher(settings) {
    const r = rulesOf(settings);
    const names = new Set(r.cats.map((id) => CAT_IDS[id]).filter(Boolean));
    const words = r.words.map((w) => wordRe(w.toLowerCase()));
    const chIds = new Set(r.channels.map((c) => c.id).filter(Boolean));
    const chNames = new Set(r.channels.map((c) => (c.name || "").toLowerCase().replace(/^@/, "")).filter(Boolean));
    return (v) => {
      if (!v) return false;
      if (chIds.has(v.channelId) || chNames.has((v.channel || "").toLowerCase())) return false;
      const t = v.title || "";
      if (words.some((re) => re.test(t) || re.test(v.channel || ""))) return false;
      if (v.cat && names.has(v.cat)) return false;
      if (!v.cat && names.has("Music") && MUSIC_TITLE.test(t)) return false; // before the category is known
      return true;
    };
  }
  // Drops videos that break a rule. Category rules look up categories for the first `look` candidates (cached for good).
  async function allow(list, settings, look = 30) {
    const r = rulesOf(settings);
    if (!hasRules(r) || !list.length) return list;
    const ok = matcher(settings);
    let out = list.filter(ok);
    if (r.cats.length && YW.cats) {
      try { await YW.cats.of(out.slice(0, look), look); } catch (e) { /* keep title rules only */ }
      out = out.filter(ok);
    }
    return out;
  }

  // ---------- 3. topics I love ----------
  YW.TOPICS = [
    ["ai", "AI", "artificial intelligence"], ["tech", "Tech", "tech reviews"], ["code", "Programming", "programming"],
    ["science", "Science", "science explained"], ["space", "Space", "space astronomy"], ["startups", "Startups", "startups founders"],
    ["finance", "Finance", "personal finance investing"], ["design", "Design", "design"], ["math", "Math", "mathematics"],
    ["history", "History", "history documentary"], ["psych", "Psychology", "psychology"], ["health", "Health", "health fitness science"],
    ["cars", "Cars", "car reviews"], ["chess", "Chess", "chess"], ["photo", "Photography", "photography"], ["cook", "Cooking", "cooking recipes"],
    ["geo", "Geopolitics", "geopolitics explained"], ["prod", "Productivity", "productivity"], ["film", "Film", "film analysis video essay"], ["music", "Music theory", "music theory"]
  ].map(([key, label, q]) => ({ key, label, q }));
  const topicMeta = (t) => YW.TOPICS.find((x) => x.key === t.key) || t;
  const CREATOR_TTL = 14 * 864e5, UPLOAD_TTL = 12 * 36e5, PER_TOPIC = 6, FETCH_PER_RENDER = 10;

  const subsNum = (s) => {
    const m = String(s || "").replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
    if (!m) return 0;
    return parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase()] || 1);
  };
  const txt = (t) => !t ? "" : t.simpleText ?? (t.runs ? t.runs.map((r) => r.text).join("") : t.content ?? "");
  function parseChannels(json) {
    const out = [], seen = new Set();
    (function walk(o, d) {
      if (!o || typeof o !== "object" || d > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      const c = o.channelRenderer;
      if (c && c.channelId) {
        if (!seen.has(c.channelId)) {
          seen.add(c.channelId);
          const th = c.thumbnail?.thumbnails?.slice(-1)[0]?.url || "";
          const bits = [txt(c.subscriberCountText), txt(c.videoCountText)];
          const subs = bits.find((b) => /subscriber/i.test(b)) || "";
          out.push({ id: c.channelId, name: txt(c.title), thumb: th.startsWith("//") ? "https:" + th : th, subs: subsNum(subs) });
        }
        return;
      }
      for (const k in o) walk(o[k], d + 1);
    })(json, 0);
    return out;
  }
  // One channel search per topic, kept for two weeks. "EgIQAg==" = search filter "type: channel".
  async function searchCreators(q) {
    const j = await YW.yt.call("search", { query: q, params: "EgIQAg==" });
    return parseChannels(j);
  }
  async function creatorsFor(topic, force = false) {
    const t = topicMeta(topic);
    const { topicCreators = {} } = await L.get("topicCreators");
    const c = topicCreators[t.key];
    if (c && !force && Date.now() - c.at < CREATOR_TTL && c.list.length) return c.list;
    try {
      const list = (await searchCreators(t.q || t.label)).sort((a, b) => b.subs - a.subs).slice(0, 12);
      const cur = (await L.get("topicCreators")).topicCreators || {};
      cur[t.key] = { at: Date.now(), list };
      await L.set({ topicCreators: cur });
      return list;
    } catch (e) { return c ? c.list : []; }
  }
  // Pinned first, then the biggest creators not removed.
  async function lineup(topic, settings) {
    const p = ((settings.topicPins || {})[topic.key]) || {};
    const pin = p.pin || [], drop = new Set(p.drop || []);
    const found = await creatorsFor(topic);
    const rest = found.filter((c) => !drop.has(c.id) && !pin.some((x) => x.id === c.id));
    return { pinned: pin, list: [...pin, ...rest].slice(0, Math.max(PER_TOPIC, pin.length)), found };
  }

  // Latest uploads of one creator (their Videos tab), cached 12 hours.
  const VIDEOS_TAB = "EgZ2aWRlb3PyBgQKAjoA";
  let budget = 0;
  async function uploads(ch, cache, may) {
    const c = cache[ch.id];
    if (c && Date.now() - c.at < UPLOAD_TTL) return c.v;
    if (!may()) return c ? c.v : [];
    try {
      const j = await YW.yt.call("browse", { browseId: ch.id, params: VIDEOS_TAB });
      const v = YW.yt._parse.videos(j).slice(0, 15).map((x) => ({ ...x, channel: ch.name || x.channel, channelId: ch.id }));
      cache[ch.id] = { at: Date.now(), v };
      return v;
    } catch (e) { return c ? c.v : []; }
  }
  const ageDays = (a) => {
    const m = String(a || "").match(/(\d+)\s*(second|minute|hour|day|week|month|year)/i);
    if (!m) return 999;
    return +m[1] * ({ second: 0, minute: 0, hour: 0.04, day: 1, week: 7, month: 30, year: 365 }[m[2].toLowerCase()]);
  };

  // Uploads of a topic's creators (pinned first), nothing watched. Fetches at most `capN` creators this call.
  async function creatorUploads(topic, settings, watched, capN = 5) {
    const { list, pinned } = await lineup(topic, settings);
    if (!list.length) return { per: [], list, pinned };
    const cache = (await L.get("topicVids")).topicVids || {};
    const before = JSON.stringify(Object.keys(cache).map((k) => cache[k].at));
    const per = [];
    const cap = Math.min(budget, capN); let used = 0;
    const may = () => (used < cap ? (used++, true) : false);
    for (const ch of list) per.push((await uploads(ch, cache, may)).filter((v) => !watched.has(v.id) && !(v.progress > 0.03)));
    budget -= used;
    if (JSON.stringify(Object.keys(cache).map((k) => cache[k].at)) !== before) {
      const fresh = (await L.get("topicVids")).topicVids || {};
      Object.keys(cache).forEach((k) => { if (!fresh[k] || fresh[k].at < cache[k].at) fresh[k] = cache[k]; });
      const keep = Object.entries(fresh).sort((a, b) => b[1].at - a[1].at).slice(0, 160);
      await L.set({ topicVids: Object.fromEntries(keep) });
    }
    return { per, list, pinned };
  }
  // Videos for one topic shelf. With discover.js loaded: ranked by relevance, recency and like ratio.
  // Fallback: newest uploads from its creators, one creator at a time, nothing watched, rules applied.
  async function topicShelf(topic, settings, watched, n = PER_TOPIC) {
    if (YW.topicRank) { try { return await YW.topicRank.shelf(topic, settings, watched, n); } catch (e) { if (YW.err) YW.err.report(e, { src: "feed", ctx: "ranked shelf" }); } }
    const { per, list } = await creatorUploads(topic, settings, watched, 5);
    if (!list.length) return [];
    const recent = per.map((vs) => vs.filter((v) => ageDays(v.age) <= 45));
    const mix = (lists) => { const out = []; for (let i = 0; i < 15; i++) lists.forEach((l) => l[i] && out.push(l[i])); return out; };
    let pool = mix(recent);
    if (pool.length < n) pool = [...pool, ...mix(per).filter((v) => !pool.includes(v))];
    pool = (await fresh(pool)).slice(0, n * 2);
    return (await allow(pool, settings, n * 2)).slice(0, n);
  }
  // Called once per Home render: caps how many creators get fetched this time.
  const startRender = () => { budget = FETCH_PER_RENDER; if (YW.topicRank) YW.topicRank.startRender(); };

  // One-click hide: add to the channel rule, take it out of every mood pool and topic pin, drop it from topics.
  async function hideChannel(id, name) {
    await YW.store.update("settings", (s) => {
      s.rules = s.rules || { cats: [], words: [], channels: [] };
      s.rules.channels = s.rules.channels || [];
      const lc = (name || "").toLowerCase();
      if (!s.rules.channels.some((c) => (id && c.id === id) || (lc && (c.name || "").toLowerCase() === lc))) s.rules.channels.push(id ? { id, name: name || id } : { name });
      Object.values(s.moods || {}).forEach((m) => { if (m && m.channels) m.channels = m.channels.filter((c) => !(id && c.id === id) && !(lc && (c.name || "").toLowerCase() === lc)); });
      s.topicPins = s.topicPins || {};
      (s.topics || []).forEach((t) => {
        const p = (s.topicPins[t.key] = s.topicPins[t.key] || { pin: [], drop: [] });
        p.pin = (p.pin || []).filter((c) => c.id !== id);
        p.drop = p.drop || [];
        if (id && !p.drop.includes(id)) p.drop.push(id);
      });
    });
  }

  return { hideChannel, fresh, mark, nextGen, allow, matcher, rulesOf, CAT_IDS, creatorsFor, searchCreators, lineup, topicShelf, creatorUploads, startRender, topicMeta };
})();

// ---------------- Settings › Feed ----------------
(() => {
  YW.settingsRows = YW.settingsRows || {};
  const rows = (YW.settingsRows.feed = YW.settingsRows.feed || []);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 14) => (YW.icon ? YW.icon(n, s) : "");
  const av = (c) => c.thumb ? `<img src="${esc(c.thumb)}" alt="" loading="lazy">` : `<span class="cp-ph">${esc(((c.name || "?").trim()[0] || "?").toUpperCase())}</span>`;
  const fmtSubs = (n) => !n ? "" : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : String(n);
  let ui = { open: null, add: null, addRes: null };

  async function upd(fn) { return YW.store.update("settings", (s) => { s.rules = s.rules || { cats: [], words: [], channels: [] }; s.topics = s.topics || []; s.topicPins = s.topicPins || {}; fn(s); }); }

  function tagBox(kind, items) {
    return `<div class="fd-tags" data-kind="${kind}">${items.map((x, i) => `<span class="fd-tag">${esc(x)}<button data-fa="untag" data-kind="${kind}" data-i="${i}" title="Remove">${ic("x", 12)}</button></span>`).join("")}
      <input class="fd-tag-in" data-kind="${kind}" placeholder="${kind === "words" ? "Add word" : "Add channel"}" autocomplete="off" spellcheck="false"></div>`;
  }

  async function paint(el) {
    const s = await YW.store.get("settings");
    const r = YW.feed.rulesOf(s), topics = s.topics || [];
    const on = new Set(topics.map((t) => t.key));
    const custom = topics.filter((t) => !YW.TOPICS.some((x) => x.key === t.key));
    let html = `<div class="sec fd">
      <div class="sec-h"><h2>Topics I love</h2></div>
      <div class="chips">${[...YW.TOPICS, ...custom].map((t) => `<button class="chip ${on.has(t.key) ? "on" : ""}" data-fa="topic" data-k="${esc(t.key)}">${on.has(t.key) ? ic("check") : ""}${esc(t.label)}</button>`).join("")}
        <input class="fd-tag-in fd-topic-in" placeholder="Add topic" autocomplete="off" spellcheck="false"></div>
      <div class="fd-topics">`;
    for (const t of topics) {
      const p = (s.topicPins || {})[t.key] || {};
      html += `<div class="fd-topic" data-k="${esc(t.key)}"><div class="cp-h"><div><b>${esc(t.label)}</b></div><button class="cp-link" data-fa="reset" data-k="${esc(t.key)}" title="Find creators again">${ic("refresh", 14)}</button></div>
        <div class="cp-picked fd-crew" data-k="${esc(t.key)}"><div class="sk" style="height:60px;width:60px;border-radius:50%"></div></div>
        ${ui.add === t.key ? `<div class="fd-add"><label class="cp-search">${ic("search", 16)}<input class="fd-add-in" data-k="${esc(t.key)}" placeholder="Search creators" autocomplete="off" spellcheck="false"></label><div class="cp-sugs fd-add-res">${(ui.addRes || []).map((c) => `<button class="cp-chip" data-fa="addpin" data-k="${esc(t.key)}" data-cid="${esc(c.id)}" data-name="${esc(c.name)}" data-thumb="${esc(c.thumb)}">${av(c)}<span>${esc(c.name)}</span>${c.subs ? `<i class="fd-subs">${fmtSubs(c.subs)}</i>` : ""}${ic("plus")}</button>`).join("")}</div></div>` : ""}
        ${(p.drop || []).length ? `<button class="cp-link fd-restore" data-fa="restore" data-k="${esc(t.key)}">${ic("eye", 13)} ${(p.drop || []).length}</button>` : ""}
      </div>`;
    }
    html += `</div></div>
      <div class="sec fd">
        <div class="sec-h"><h2>Hide from Home</h2></div>
        <div class="blk"><div class="label">Categories</div>
          <div class="chips">${Object.entries(YW.feed.CAT_IDS).map(([id, name]) => `<button class="chip ${r.cats.includes(id) ? "on" : ""}" data-fa="cat" data-id="${id}">${r.cats.includes(id) ? ic("x", 13) : ""}${esc(name)}</button>`).join("")}</div></div>
        <div class="blk"><div class="label">Words</div>${tagBox("words", r.words)}</div>
        <div class="blk"><div class="label">Channels</div>${tagBox("channels", r.channels.map((c) => c.name || c.id))}</div>
      </div>`;
    el.innerHTML = html;
    if (ui.add) { const i = el.querySelector(".fd-add-in"); if (i) { i.value = ui.addQ || ""; i.focus(); } }
    for (const t of topics) paintCrew(el, s, t);
  }

  async function paintCrew(el, s, t) {
    const box = el.querySelector(`.fd-crew[data-k="${CSS.escape(t.key)}"]`);
    if (!box) return;
    const { list, pinned } = await YW.feed.lineup(t, s);
    const pins = new Set(pinned.map((c) => c.id));
    box.innerHTML = list.map((c) => `<div class="cp-av fd-av ${pins.has(c.id) ? "pinned" : ""}" title="${esc(c.name)}">${av(c)}
        <span class="fd-acts"><button data-fa="pin" data-k="${esc(t.key)}" data-cid="${esc(c.id)}" data-name="${esc(c.name)}" data-thumb="${esc(c.thumb || "")}" title="${pins.has(c.id) ? "Unpin" : "Pin"}">${ic(pins.has(c.id) ? "unlock" : "lock", 12)}</button><button data-fa="drop" data-k="${esc(t.key)}" data-cid="${esc(c.id)}" title="Remove">${ic("x", 12)}</button></span>
        <em>${esc(c.name)}</em>${pins.has(c.id) ? `<i class="fd-pin">${ic("lock", 10)}</i>` : ""}</div>`).join("")
      + `<button class="cp-av fd-plus" data-fa="addopen" data-k="${esc(t.key)}" title="Add creator"><span class="cp-ph">${ic("plus", 20)}</span><em>&nbsp;</em></button>`;
  }

  function wire(el) {
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-fa]"); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      const k = b.dataset.k, f = b.dataset.fa;
      if (f === "topic") {
        await upd((s) => { const i = s.topics.findIndex((t) => t.key === k); if (i >= 0) s.topics.splice(i, 1); else { const m = YW.TOPICS.find((t) => t.key === k); if (m) s.topics.push({ key: m.key, label: m.label }); } });
      } else if (f === "cat") {
        await upd((s) => { const c = s.rules.cats; const i = c.indexOf(b.dataset.id); if (i >= 0) c.splice(i, 1); else c.push(b.dataset.id); });
      } else if (f === "untag") {
        await upd((s) => { s.rules[b.dataset.kind].splice(+b.dataset.i, 1); });
      } else if (f === "pin" || f === "drop" || f === "addpin" || f === "restore") {
        await upd((s) => {
          const p = (s.topicPins[k] = s.topicPins[k] || { pin: [], drop: [] }); p.pin = p.pin || []; p.drop = p.drop || [];
          const id = b.dataset.cid;
          if (f === "restore") { p.drop = []; return; }
          const i = p.pin.findIndex((c) => c.id === id);
          if (f === "drop") { if (i >= 0) p.pin.splice(i, 1); if (!p.drop.includes(id)) p.drop.push(id); return; }
          if (f === "pin" && i >= 0) { p.pin.splice(i, 1); return; }
          if (i < 0) p.pin.push({ id, name: b.dataset.name, thumb: b.dataset.thumb });
          p.drop = p.drop.filter((x) => x !== id);
        });
        if (f === "addpin") { ui.add = null; ui.addRes = null; ui.addQ = ""; }
      } else if (f === "reset") {
        b.disabled = true;
        const t = ((await YW.store.get("settings")).topics || []).find((x) => x.key === k);
        if (t) await YW.feed.creatorsFor(t, true);
      } else if (f === "addopen") {
        ui.add = ui.add === k ? null : k; ui.addRes = null; ui.addQ = "";
      }
      paint(el);
    });
    el.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      const i = e.target.closest("input"); if (!i) return;
      e.preventDefault(); e.stopPropagation();
      const v = i.value.trim(); if (!v) return;
      if (i.classList.contains("fd-topic-in")) {
        const key = "t-" + v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40);
        const pre = YW.TOPICS.find((t) => t.label.toLowerCase() === v.toLowerCase());
        await upd((s) => { const kk = pre ? pre.key : key; if (!s.topics.some((t) => t.key === kk)) s.topics.push(pre ? { key: pre.key, label: pre.label } : { key, label: v, q: v }); });
      } else if (i.classList.contains("fd-add-in")) {
        ui.addQ = v;
        try { ui.addRes = (await YW.feed.searchCreators(v)).slice(0, 8); } catch (err) { ui.addRes = []; }
      } else if (i.dataset.kind === "words") {
        await upd((s) => { if (!s.rules.words.some((w) => w.toLowerCase() === v.toLowerCase())) s.rules.words.push(v); });
      } else if (i.dataset.kind === "channels") {
        await upd((s) => { if (!s.rules.channels.some((c) => (c.name || "").toLowerCase() === v.toLowerCase())) s.rules.channels.push(/^UC[\w-]{22}$/.test(v) ? { id: v, name: v } : { name: v }); });
      }
      await paint(el);
      const again = i.classList.contains("fd-topic-in") ? el.querySelector(".fd-topic-in") : i.dataset.kind ? el.querySelector(`.fd-tag-in[data-kind="${i.dataset.kind}"]`) : null;
      if (again) again.focus();
    });
  }

  rows.push((el) => {
    const box = document.createElement("div");
    el.appendChild(box);
    wire(box);
    paint(box);
  });
})();
