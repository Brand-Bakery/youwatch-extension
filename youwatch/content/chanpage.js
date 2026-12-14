// Channel pages (/@handle, /channel/UC..., /c/..., /user/...) in the YouWatch shell.
// Header (banner, avatar, name, stats, About, Subscribe), Videos with Latest / Popular / Oldest, Playlists, Posts, channel search.
// Every YouTube call goes through YW.yt.call (the slow shared queue). Tabs, sorts, About and next pages load only when asked for,
// and stay in memory for the page's life, so Back and Forward cost nothing.
window.YW = window.YW || {};

YW.chanPage = (() => {
  const L = chrome.storage.local;
  const PARAMS = { videos: "EgZ2aWRlb3PyBgQKAjoA", playlists: "EglwbGF5bGlzdHPyBgoKCEIGCgIQaCIA", posts: "EgVwb3N0c_IGBAoCSgA%3D", search: "EgZzZWFyY2jyBgQKAloA" };
  const PL_SORT = { newest: "EglwbGF5bGlzdHMYAyABMAHyBgQKAkIA", updated: "EglwbGF5bGlzdHMYBCABMAHyBgQKAkIA" };
  const RE = /^\/(@[^/]+|channel\/UC[\w-]{20,}|c\/[^/]+|user\/[^/]+)(?:\/(featured|videos|playlists|posts|community|search|about|streams|shorts|releases|podcasts|courses|store|membership))?\/?$/;
  const HANDLE_TTL = 30 * 864e5;
  const report = (e, ctx) => { try { if (YW.err) YW.err.report(e, { src: "chanpage", ctx }); } catch (x) { /* never loop */ } };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ic = (n, s = 16) => (YW.icon ? YW.icon(n, s) : "");
  const txt = (t) => !t ? "" : typeof t === "string" ? t : t.simpleText ?? t.content ?? (t.runs ? t.runs.map((r) => r.text).join("") : "");
  function find(o, pred, d = 0) {
    if (!o || typeof o !== "object" || d > 40) return undefined;
    if (pred(o)) return o;
    for (const k in o) { const r = find(o[k], pred, d + 1); if (r !== undefined) return r; }
    return undefined;
  }
  const big = (srcs) => { const s = (srcs || []).slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0]; const u = (s && s.url) || ""; return u.startsWith("//") ? "https:" + u : u; };
  const toSec = (d) => (d && d !== "LIVE" ? d.split(":").map(Number).reduce((a, b) => a * 60 + b, 0) : 0);

  // ---------- url ----------
  function match(path) {
    const m = RE.exec(decodeURI(path || ""));
    if (!m) return null;
    let tab = m[2] || "videos";
    if (tab === "community") tab = "posts";
    if (!["videos", "playlists", "posts", "search"].includes(tab)) tab = "videos";
    return { base: "/" + m[1], tab, direct: m[1].startsWith("channel/") ? m[1].slice(8) : "" };
  }

  async function resolve(base, direct) {
    if (direct) return direct;
    const key = base.toLowerCase();
    const { chanHandles = {} } = await L.get("chanHandles");
    const hit = chanHandles[key];
    if (hit && Date.now() - hit.at < HANDLE_TTL) return hit.id;
    const r = await YW.yt.call("navigation/resolve_url", { url: "https://www.youtube.com" + base });
    const id = r && r.endpoint && r.endpoint.browseEndpoint && r.endpoint.browseEndpoint.browseId;
    if (!id) throw new Error("Channel not found");
    const cur = (await L.get("chanHandles")).chanHandles || {};
    cur[key] = { id, at: Date.now() };
    const e = Object.entries(cur); if (e.length > 500) e.sort((a, b) => a[1].at - b[1].at).slice(0, e.length - 500).forEach(([k]) => delete cur[k]);
    await L.set({ chanHandles: cur });
    return id;
  }

  // ---------- parsing ----------
  function parseHead(j, id) {
    const md = (j.metadata && j.metadata.channelMetadataRenderer) || {};
    const ph = find(j.header || {}, (o) => o.pageHeaderViewModel)?.pageHeaderViewModel || {};
    const c4 = find(j.header || {}, (o) => o.c4TabbedHeaderRenderer)?.c4TabbedHeaderRenderer || {};
    const tv = ph.title && ph.title.dynamicTextViewModel;
    const parts = [];
    (find(ph.metadata || {}, (o) => o.metadataRows)?.metadataRows || []).forEach((r) => (r.metadataParts || []).forEach((p) => { const t = txt(p.text); if (t) parts.push(t); }));
    [c4.channelHandleText, c4.subscriberCountText, c4.videosCountText].forEach((t) => { const s = txt(t); if (s) parts.push(s); });
    const base = parseChannelSafe(j, id);
    const verified = !!(tv && ((tv.text && tv.text.attachmentRuns && tv.text.attachmentRuns.length) || /verified/i.test(tv.rendererContext?.accessibilityContext?.label || ""))) || !!(c4.badges || []).length;
    const descEl = ph.description && ph.description.descriptionPreviewViewModel;
    const aboutTok = find(descEl || c4.tagline || {}, (o) => o.continuationCommand?.token)?.continuationCommand.token || "";
    const chips = {};
    (find(j.contents || {}, (o) => o.chipBarViewModel)?.chipBarViewModel?.chips || []).forEach((c) => {
      const v = c.chipViewModel; if (!v) return;
      const tok = find(v.tapCommand || {}, (o) => o.continuationCommand?.token)?.continuationCommand.token;
      if (tok) chips[String(v.text || "").toLowerCase()] = tok;
    });
    return {
      id,
      name: (tv && txt(tv.text)) || md.title || base.name || "",
      verified,
      thumb: big(find(ph.image || {}, (o) => Array.isArray(o.sources))?.sources) || big(c4.avatar && c4.avatar.thumbnails) || base.thumb || big(md.avatar && md.avatar.thumbnails),
      banner: big(find(ph.banner || {}, (o) => Array.isArray(o.sources))?.sources) || big(c4.banner && c4.banner.thumbnails),
      handle: parts.find((p) => /^@/.test(p)) || base.handle || "",
      subsText: parts.find((p) => /subscriber/i.test(p)) || "",
      vidsText: parts.find((p) => /\bvideos?\b/i.test(p)) || "",
      preview: (descEl && txt(descEl.description)) || "",
      desc: md.description || base.desc || "",
      subscribed: base.subscribed,
      sp: base.sp || "",
      url: md.vanityChannelUrl ? new URL(md.vanityChannelUrl).pathname : "",
      aboutTok, chips,
      join: joinOf(ph, c4),
      attr: attrOf(ph)
    };
  }
  // Join (memberships): YouTube shows it only on channels that offer it.
  function joinOf(ph, c4) {
    if (c4.sponsorButton) return txt(find(c4.sponsorButton, (o) => o.text)?.text) || "Join";
    let label = "";
    find(ph.actions || {}, (o) => {
      const b = o.buttonViewModel; if (!b) return false;
      const t = String(b.title || b.accessibilityText || "");
      if (/^join\b/i.test(t) || find(b.onTap || {}, (x) => x.ypcGetOffersEndpoint || x.sponsorshipsOfferEndpoint)) { label = t || "Join"; return true; }
      return false;
    });
    return label;
  }
  const outUrl = (raw) => {
    try { const u = new URL(raw, location.origin); let q = u.pathname === "/redirect" && u.searchParams.get("q"); if (q && !/^[a-z]+:/i.test(q)) q = "https://" + q; const h = q || u.href; return /^https?:\/\//i.test(h) ? h : ""; } catch (e) { return ""; }
  };
  // "Patreon and 2 more links" under the description.
  function attrOf(ph) {
    const a = ph.attribution && ph.attribution.attributionViewModel; if (!a) return null;
    const t = a.text || {}, content = txt(t);
    if (!content) return null;
    const run = (t.commandRuns || []).find((r) => find(r, (o) => o.urlEndpoint?.url));
    const href = run ? outUrl(find(run, (o) => o.urlEndpoint?.url).urlEndpoint.url) : "";
    const st = run ? run.startIndex || 0 : 0;
    const label = run && run.length ? content.substr(st, run.length) : content;
    const rest = (txt(a.suffix) || (run ? content.slice(st + (run.length || label.length)) : "")).trim();
    return { label: label.trim(), href, rest };
  }
  function parseChannelSafe(j, id) {
    try { return YW.topicRank && YW.topicRank._t ? YW.topicRank._t.parseChannel(j, id) : {}; } catch (e) { report(e, "parseChannel"); return {}; }
  }

  function fromLockup(l) {
    if (l.contentType && l.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return null;
    if (!l.contentId) return null;
    const meta = l.metadata?.lockupMetadataViewModel || {};
    const parts = [];
    (meta.metadata?.contentMetadataViewModel?.metadataRows || []).forEach((r) => (r.metadataParts || []).forEach((p) => { const t = txt(p.text); if (t) parts.push(t); }));
    const badge = find(l.contentImage, (o) => o.thumbnailBadgeViewModel)?.thumbnailBadgeViewModel;
    const prog = find(l.contentImage, (o) => o.thumbnailOverlayProgressBarViewModel)?.thumbnailOverlayProgressBarViewModel;
    const duration = badge ? txt(badge.text) : "";
    return {
      id: l.contentId, title: txt(meta.title),
      duration: /live/i.test(duration) ? "LIVE" : duration,
      views: parts.find((s) => /view|watching/i.test(s)) || "",
      age: parts.find((s) => /ago|streamed|premiere|scheduled/i.test(s)) || "",
      progress: prog ? (prog.startPercent || 0) / 100 : 0
    };
  }
  const OLD = ["videoRenderer", "gridVideoRenderer", "compactVideoRenderer"];
  function parseVideos(json, ch) {
    const out = [], seen = new Set();
    (function walk(o, d) {
      if (!o || typeof o !== "object" || d > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      if (o.chipBarViewModel || o.reelItemRenderer || o.shortsLockupViewModel || o.reelShelfRenderer) return;
      if (o.lockupViewModel) { push(fromLockup(o.lockupViewModel)); return; }
      for (const k of OLD) if (o[k]) { push(YW.yt._parse.videos({ [k]: o[k] })[0]); return; }
      for (const k in o) walk(o[k], d + 1);
    })(json, 0);
    function push(v) {
      if (!v || !v.id || !v.title || seen.has(v.id)) return;
      if (v.duration && v.duration !== "LIVE" && toSec(v.duration) < 61) return; // Shorts stay out
      seen.add(v.id);
      out.push({ ...v, channel: ch.name, channelId: ch.id });
    }
    return out;
  }

  function parsePlaylists(json) {
    const out = [], seen = new Set();
    (function walk(o, d) {
      if (!o || typeof o !== "object" || d > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      const l = o.lockupViewModel;
      if (l && l.contentType === "LOCKUP_CONTENT_TYPE_PLAYLIST" && l.contentId) {
        if (seen.has(l.contentId)) return; seen.add(l.contentId);
        const meta = l.metadata?.lockupMetadataViewModel || {};
        const we = find(l, (x) => x.watchEndpoint?.videoId)?.watchEndpoint;
        const badge = find(l.contentImage || {}, (x) => x.thumbnailBadgeViewModel)?.thumbnailBadgeViewModel;
        const th = big(find(l.contentImage || {}, (x) => Array.isArray(x.sources) && x.sources[0]?.url)?.sources);
        out.push({ id: l.contentId, title: txt(meta.title), count: badge ? txt(badge.text) : "", vid: (we && we.videoId) || "", thumb: th });
        return;
      }
      const g = o.gridPlaylistRenderer || o.playlistRenderer;
      if (g && g.playlistId) {
        if (seen.has(g.playlistId)) return; seen.add(g.playlistId);
        const th = big((g.thumbnail && g.thumbnail.thumbnails) || find(g, (x) => Array.isArray(x.thumbnails))?.thumbnails);
        out.push({ id: g.playlistId, title: txt(g.title), count: txt(g.videoCountShortText) || txt(g.videoCountText), vid: g.navigationEndpoint?.watchEndpoint?.videoId || "", thumb: th });
        return;
      }
      for (const k in o) walk(o[k], d + 1);
    })(json, 0);
    return out;
  }

  function parsePosts(json, ch) {
    const out = [], seen = new Set();
    (function walk(o, d) {
      if (!o || typeof o !== "object" || d > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      const p = o.backstagePostRenderer || o.postRenderer;
      if (p && p.postId) {
        if (seen.has(p.postId)) return; seen.add(p.postId);
        const a = p.backstageAttachment || {};
        const imgs = [];
        if (a.backstageImageRenderer) imgs.push(big(a.backstageImageRenderer.image?.thumbnails));
        (a.postMultiImageRenderer?.images || []).forEach((x) => { if (x.backstageImageRenderer) imgs.push(big(x.backstageImageRenderer.image?.thumbnails)); });
        const poll = a.pollRenderer ? { votes: txt(a.pollRenderer.totalVotes), choices: (a.pollRenderer.choices || []).map((c) => txt(c.text)).filter(Boolean) } : null;
        const vr = a.videoRenderer ? YW.yt._parse.videos({ videoRenderer: a.videoRenderer })[0] : null;
        out.push({ id: p.postId, text: txt(p.contentText), age: txt(p.publishedTimeText), likes: txt(p.voteCount), imgs: imgs.filter(Boolean), poll, video: vr ? { ...vr, channel: vr.channel || ch.name, channelId: vr.channelId || ch.id } : null });
        return;
      }
      for (const k in o) walk(o[k], d + 1);
    })(json, 0);
    return out;
  }

  // The token that loads the next page: only from a continuation item (sort chips also carry tokens).
  function nextToken(json) {
    let tok = "";
    (function walk(o, d) {
      if (!o || typeof o !== "object" || d > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      if (o.chipBarViewModel) return;
      if (o.continuationItemRenderer) { const t = find(o.continuationItemRenderer, (x) => x.continuationCommand?.token)?.continuationCommand.token; if (t) tok = t; return; }
      for (const k in o) walk(o[k], d + 1);
    })(json, 0);
    return tok;
  }

  function parseAbout(json) {
    const a = find(json, (o) => o.aboutChannelViewModel)?.aboutChannelViewModel;
    if (!a) return null;
    const links = (a.links || []).map((l) => l.channelExternalLinkViewModel).filter(Boolean).map((l) => {
      const shown = txt(l.link);
      const real = find(l, (x) => x.urlEndpoint?.url)?.urlEndpoint.url || "";
      let href = shown ? (/^https?:/.test(shown) ? shown : "https://" + shown) : "";
      try { const u = new URL(real, location.origin); const q = u.pathname === "/redirect" && u.searchParams.get("q"); if (q) href = /^[a-z]+:/i.test(q) ? q : "https://" + q; } catch (e) { /* keep the shown link */ }
      return { title: txt(l.title), shown, href: /^https?:\/\//i.test(href) ? href : "" };
    });
    return { desc: a.description || "", joined: txt(a.joinedDateText), views: txt(a.viewCountText), country: txt(a.country), links };
  }

  // ---------- state ----------
  const mem = new Map(); // channel id -> { head, lists: { key: { items, token } }, about }
  let token = 0, cur = null, io = null, loadingMore = false;

  const settings = () => YW.store.get("settings");
  function hiddenIn(s, ch) {
    const r = (s && s.rules && s.rules.channels) || [];
    const lc = (ch.name || "").toLowerCase();
    return r.some((c) => (c.id && c.id === ch.id) || (lc && (c.name || "").toLowerCase() === lc));
  }
  async function allowed(list) {
    const s = await settings();
    if (!YW.feed || !YW.feed.matcher) return list;
    const ok = YW.feed.matcher(s);
    return list.filter((v) => ok(v));
  }

  const STYLE = `
    .cp { display: flex; flex-direction: column; gap: 0; }
    .cp-banner { position: relative; height: clamp(120px, 15vw, 210px); border-radius: 28px; overflow: hidden; margin-bottom: -46px; background: rgba(255,255,255,.04); box-shadow: inset 0 0 0 1px rgba(255,255,255,.08); }
    .cp-banner img { width: 100%; height: 100%; object-fit: cover; display: block; opacity: 0; transition: opacity .4s; }
    .cp-banner img.on { opacity: 1; }
    .cp-banner::after { content: ""; position: absolute; inset: 0; background: linear-gradient(to bottom, rgba(10,10,11,0) 35%, rgba(10,10,11,.72)); pointer-events: none; }
    .cp.nob .cp-banner { display: none; }
    .cp.nob .cp-head { padding-left: 0; }
    .cp-head { position: relative; z-index: 1; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: start; gap: 28px; padding: 0 8px 0 28px; }
    .cp:not(.nob) .cp-id { padding-top: 62px; }
    .cp:not(.nob) .cp-act { padding-top: 70px; }
    .cp.nob .cp-head { align-items: center; }
    .cp-av { width: 128px; height: 128px; border-radius: 50%; object-fit: cover; background: rgba(255,255,255,.08); box-shadow: 0 0 0 4px rgba(10,10,11,.55), 0 0 0 5px rgba(255,255,255,.16), 0 24px 60px rgba(0,0,0,.45); display: grid; place-items: center; font-size: 46px; font-weight: 600; color: var(--dim); }
    .cp-id { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
    .cp-id h1 { display: flex; align-items: center; gap: 12px; font-size: 40px; line-height: 1.08; font-weight: 650; letter-spacing: -1.1px; margin: 0; min-width: 0; }
    .cp-id h1 span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cp-vf { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.88); color: #0A0A0B; }
    .cp-stats { display: flex; flex-wrap: wrap; gap: 0 14px; font-size: 14.5px; color: var(--dim); font-variant-numeric: tabular-nums; }
    .cp-stats b { color: var(--text); font-weight: 600; }
    .cp-desc { all: unset; cursor: pointer; display: flex; align-items: flex-start; gap: 6px; max-width: 720px; font-size: 14.5px; line-height: 1.45; color: rgba(245,245,247,.78); }
    .cp-desc span { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
    .cp-desc svg { flex: none; margin-top: 2px; opacity: .6; transition: transform .25s; }
    .cp-desc:hover { color: #fff; }
    .cp-desc.open svg { transform: rotate(90deg); }
    .cp-act { display: flex; align-items: center; gap: 10px; }
    .cp-act .btn-white { border-radius: 999px; height: 44px; padding: 0 22px; }
    .cp-act .btn-glass { height: 44px; }
    .cp-act .btn-glass.round { width: 44px; min-width: 44px; }
    .cp-act a.btn-glass { display: inline-flex; align-items: center; gap: 8px; padding: 0 20px; border-radius: 999px; text-decoration: none; color: var(--text); }
    .cp-attr { display: flex; align-items: center; gap: 6px; font-size: 14px; color: var(--dim); min-width: 0; }
    .cp-attr a { display: inline-flex; align-items: center; gap: 6px; color: rgba(245,245,247,.9); text-decoration: none; min-width: 0; }
    .cp-attr a span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 280px; }
    .cp-attr a:hover { color: #fff; }
    .cp-attr button { all: unset; cursor: pointer; color: var(--dim); }
    .cp-attr button:hover { color: #fff; }
    .cp-act button:disabled { opacity: .5; cursor: default; }
    .cp-about { margin: 26px 8px 0 28px; display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 40px; padding: 26px 0 4px; border-top: 1px solid var(--line); animation: cpIn .3s ease-out; }
    .cp.nob .cp-about { margin-left: 0; }
    .cp-about[hidden] { display: none; }
    .cp-about .txt { white-space: pre-wrap; font-size: 14.5px; line-height: 1.6; color: rgba(245,245,247,.82); overflow-wrap: anywhere; }
    .cp-facts { display: flex; flex-direction: column; gap: 12px; font-size: 14px; color: var(--dim); }
    .cp-facts b { display: block; color: var(--text); font-weight: 600; font-size: 14.5px; }
    .cp-links { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
    .cp-links a { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border-radius: 999px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); color: rgba(245,245,247,.88); text-decoration: none; font-size: 13px; font-weight: 500; max-width: 280px; }
    .cp-links a span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cp-links a:hover { background: rgba(255,255,255,.16); }
    .cp-bar { display: flex; align-items: center; gap: 14px; margin: 44px 0 30px; flex-wrap: wrap; }
    .cp-tabs { display: inline-flex; gap: 2px; padding: 4px; border-radius: 999px; background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.18); backdrop-filter: blur(30px) saturate(160%); -webkit-backdrop-filter: blur(30px) saturate(160%); }
    .cp-tabs button { height: 38px; padding: 0 18px; border-radius: 999px; font-size: 14px; font-weight: 550; color: rgba(245,245,247,.78); transition: background .2s, color .2s; }
    .cp-tabs button:hover { color: #fff; }
    .cp-tabs button.on { background: rgba(255,255,255,.92); color: #0A0A0B; }
    .cp-sort { margin-left: 6px; }
    .cp-sort[hidden] { display: none; }
    .cp-find { margin-left: auto; display: flex; align-items: center; gap: 10px; height: 46px; width: 46px; padding: 0 14px; border-radius: 999px; background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.16); box-shadow: inset 0 1px 0 rgba(255,255,255,.18); backdrop-filter: blur(30px); -webkit-backdrop-filter: blur(30px); color: var(--dim); cursor: text; overflow: hidden; transition: width .3s cubic-bezier(.22,.9,.24,1); }
    .cp-find svg { flex: none; }
    .cp-find.open, .cp-find:focus-within { width: min(320px, 36vw); }
    .cp-find input { flex: 1; min-width: 0; background: none; border: 0; outline: none; font: inherit; font-size: 15px; color: var(--text); }
    .cp-body { min-height: 200px; }
    .cp-body .row.cp-grid { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 32px 26px; }
    .cp-pl .thumb { position: relative; overflow: visible; }
    .cp-pl .thumb::before, .cp-pl .thumb::after { content: ""; position: absolute; left: 7%; right: 7%; height: 10px; border-radius: 14px 14px 0 0; background: rgba(255,255,255,.14); top: -9px; z-index: -1; }
    .cp-pl .thumb::after { left: 13%; right: 13%; top: -16px; background: rgba(255,255,255,.07); }
    .cp-pl .thumb img { border-radius: 20px; }
    .cp-pl { cursor: pointer; margin-top: 16px; }
    .cp-posts { display: flex; flex-direction: column; max-width: 760px; }
    .cp-post { display: flex; flex-direction: column; gap: 14px; padding: 26px 0; border-bottom: 1px solid var(--line); }
    .cp-post:first-child { padding-top: 0; }
    .cp-post:last-child { border-bottom: 0; }
    .cp-post .pt { white-space: pre-wrap; font-size: 15.5px; line-height: 1.55; color: rgba(245,245,247,.9); overflow-wrap: anywhere; }
    .cp-post .pm { display: flex; gap: 14px; font-size: 13px; color: var(--faint); }
    .cp-post .pm span { display: inline-flex; align-items: center; gap: 6px; }
    .cp-imgs { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
    .cp-imgs.one { grid-template-columns: minmax(0, 460px); }
    .cp-imgs img { width: 100%; max-height: 520px; object-fit: cover; border-radius: 18px; display: block; background: rgba(255,255,255,.05); }
    .cp-poll { display: flex; flex-direction: column; gap: 8px; max-width: 460px; }
    .cp-poll div { padding: 12px 16px; border-radius: 14px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.10); font-size: 14.5px; }
    .cp-poll em { font-style: normal; font-size: 13px; color: var(--faint); }
    .cp-pv { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 16px; align-items: center; cursor: pointer; max-width: 620px; }
    .cp-pv img { width: 100%; aspect-ratio: 16/9; object-fit: cover; border-radius: 14px; display: block; }
    .cp-pv b { font-size: 15px; font-weight: 600; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .cp-pv span { display: block; font-size: 13px; color: var(--dim); margin-top: 6px; }
    .cp-more { height: 1px; }
    .cp-spin { display: flex; justify-content: center; padding: 30px 0 0; }
    .cp-spin i { width: 22px; height: 22px; border-radius: 50%; border: 2px solid rgba(255,255,255,.18); border-top-color: rgba(255,255,255,.8); animation: cpSpin .8s linear infinite; }
    .cp-sk-h { height: 40px; width: 320px; border-radius: 12px; }
    .cp-sk-s { height: 14px; width: 240px; border-radius: 7px; }
    @keyframes cpSpin { to { transform: rotate(360deg); } }
    @keyframes cpIn { from { opacity: 0; transform: translateY(-6px); } }
    @media (max-width: 1100px) { .cp-head { grid-template-columns: auto minmax(0, 1fr); } .cp .cp-act { grid-column: 1 / -1; padding: 0 !important; } .cp-about { grid-template-columns: 1fr; } }
  `;

  // ---------- render ----------
  const live = (my, main) => my === token && main.isConnected && main.querySelector(".cp");
  const sortOf = () => { const s = new URLSearchParams(location.search).get("sort"); return s === "popular" || s === "oldest" ? s : "latest"; };
  const plSortOf = () => (new URLSearchParams(location.search).get("sort") === "updated" ? "updated" : "newest");
  const queryOf = () => (new URLSearchParams(location.search).get("query") || "").trim();

  async function render(main) {
    const my = ++token;
    const m = match(location.pathname);
    if (!m) return;
    if (!main.dataset.cpWired) wire(main);
    if (io) { io.disconnect(); io = null; }
    let id = m.direct || (cur && cur.base === m.base ? cur.id : "");
    const known = id && mem.get(id);
    if (known && known.head) {
      paintShell(main, known.head, m);
      cur = { id, base: m.base };
      return paintBody(main, my);
    }
    // header from the local cache while YouTube answers
    let cached = null;
    if (id) { try { const { chanMeta = {} } = await L.get("chanMeta"); cached = chanMeta[id] || null; } catch (e) { /* none */ } }
    if (my !== token) return;
    paintSkeleton(main, cached, m);
    try {
      if (!id) id = await resolve(m.base, m.direct);
      if (my !== token) return;
      cur = { id, base: m.base };
      const j = await YW.yt.call("browse", { browseId: id, params: PARAMS.videos });
      if (my !== token || !main.isConnected) return;
      const head = parseHead(j, id);
      const vids = parseVideos(j, head);
      mem.set(id, { head, lists: { "videos:latest": { items: vids, token: nextToken(j) } }, about: null });
      paintShell(main, head, m);
      if (head.url && head.url !== m.base && location.pathname.startsWith("/channel/") && head.url.startsWith("/@")) {
        const tail = location.pathname.slice(m.base.length);
        history.replaceState(history.state, "", head.url + tail + location.search);
        cur.base = head.url;
      }
      await paintBody(main, my);
    } catch (e) {
      report(e, "open " + m.base);
      if (my !== token || !main.isConnected) return;
      main.innerHTML = `<style>${STYLE}</style><div class="cp"><div class="empty"><div><b>YouTube didn't answer.</b>${esc(e && e.message ? e.message : e)}</div><button class="btn-glass" data-cp="retry">${ic("refresh", 16)} Retry</button></div></div>`;
    }
  }

  function avHTML(h) {
    return h.thumb ? `<img class="cp-av" src="${esc(h.thumb)}" alt="" referrerpolicy="no-referrer">` : `<span class="cp-av">${esc(((h.name || "?").trim()[0] || "?").toUpperCase())}</span>`;
  }

  function paintSkeleton(main, c, m) {
    main.innerHTML = `<style>${STYLE}</style><div class="cp">
      <div class="cp-banner sk"></div>
      <div class="cp-head">${c && c.thumb ? avHTML(c) : `<span class="cp-av sk"></span>`}
        <div class="cp-id">${c && c.name ? `<h1><span>${esc(c.name)}</span></h1>` : `<div class="sk cp-sk-h"></div>`}<div class="sk cp-sk-s"></div></div><div class="cp-act"></div></div>
      <div class="cp-bar">${tabsHTML(m.tab)}</div>
      <div class="cp-body">${YW.app.skeletonRow(6)}</div></div>`;
  }

  function tabsHTML(tab) {
    const t = (k, l) => `<button class="${tab === k ? "on" : ""}" data-cp="tab" data-k="${k}">${l}</button>`;
    return `<div class="cp-tabs" role="tablist">${t("videos", "Videos")}${t("playlists", "Playlists")}${t("posts", "Posts")}</div>`;
  }

  const IC_STAR = '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.8l2.75 5.6 6.15.9-4.45 4.35 1.05 6.12L12 16.87l-5.5 2.9 1.05-6.12L3.1 9.3l6.15-.9z"/></svg>';
  const IC_LINK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg>';
  function joinBtn(h) {
    if (!h.join || !h.id) return "";
    return `<a class="btn-glass cp-join" href="https://www.youtube.com/channel/${esc(h.id)}/join" target="_blank" rel="noopener">${IC_STAR} ${esc(h.join)}</a>`;
  }
  function attrHTML(h) {
    const a = h.attr; if (!a || !a.label) return "";
    const first = a.href ? `<a href="${esc(a.href)}" target="_blank" rel="noopener noreferrer">${IC_LINK}<span>${esc(a.label)}</span></a>` : `<span>${esc(a.label)}</span>`;
    return `<div class="cp-attr">${first}${a.rest ? `<button data-cp="about">${esc(a.rest)}</button>` : ""}</div>`;
  }
  function subBtn(h) {
    if (h.subscribed === true) return `<button class="btn-glass" data-cp="sub">${ic("check", 17)} Subscribed</button>`;
    return `<button class="btn-white" data-cp="sub">${ic("plus", 17)} Subscribe</button>`;
  }

  function paintShell(main, h, m) {
    const desc = h.preview || (h.desc || "").split(/\n+/).find((x) => x.trim()) || "";
    const stats = [h.handle ? `<span>${esc(h.handle)}</span>` : "", h.subsText ? `<span>${esc(h.subsText)}</span>` : "", h.vidsText ? `<span>${esc(h.vidsText)}</span>` : ""].join("");
    main.innerHTML = `<style>${STYLE}</style><div class="cp ${h.banner ? "" : "nob"}" data-cid="${esc(h.id)}">
      ${h.banner ? `<div class="cp-banner"><img alt="" referrerpolicy="no-referrer"></div>` : ""}
      <div class="cp-head">${avHTML(h)}
        <div class="cp-id"><h1><span>${esc(h.name)}</span>${h.verified ? `<i class="cp-vf" title="Verified">${ic("check", 13)}</i>` : ""}</h1>
          <div class="cp-stats">${stats}</div>
          ${desc || h.aboutTok ? `<button class="cp-desc" data-cp="about"><span>${esc(desc || "About")}</span>${ic("chevron", 15)}</button>` : ""}
          ${attrHTML(h)}</div>
        <div class="cp-act">${subBtn(h)}${joinBtn(h)}<button class="btn-glass round" data-act="hidech" data-cid="${esc(h.id)}" data-ch="${esc(h.name)}" title="Hide ${esc(h.name)}">${ic("x", 18)}</button></div>
      </div>
      <div class="cp-about" hidden></div>
      <div class="cp-bar">${tabsHTML(m.tab)}
        <div class="chips cp-sort" ${m.tab === "videos" || m.tab === "playlists" ? "" : "hidden"}></div>
        <label class="cp-find ${m.tab === "search" ? "open" : ""}" title="Search channel">${ic("search", 17)}<input data-cp="find" value="${esc(m.tab === "search" ? queryOf() : "")}" placeholder="Search ${esc(h.name)}" autocomplete="off" spellcheck="false"></label>
      </div>
      <div class="cp-body"></div><div class="cp-more"></div></div>`;
    if (h.banner) {
      const img = main.querySelector(".cp-banner img");
      img.onload = () => img.classList.add("on");
      img.onerror = () => { const cp = main.querySelector(".cp"); if (cp) cp.classList.add("nob"); };
      img.src = h.banner;
    }
    const av = main.querySelector("img.cp-av");
    if (av) av.onerror = () => { av.outerHTML = `<span class="cp-av">${esc(((h.name || "?").trim()[0] || "?").toUpperCase())}</span>`; };
  }

  function paintSort(main, tab) {
    const box = main.querySelector(".cp-sort"); if (!box) return;
    box.hidden = !(tab === "videos" || tab === "playlists");
    const chip = (k, l, on) => `<button class="chip ${on ? "on" : ""}" data-cp="sort" data-k="${k}">${l}</button>`;
    if (tab === "videos") { const s = sortOf(); box.innerHTML = chip("latest", "Latest", s === "latest") + chip("popular", "Popular", s === "popular") + chip("oldest", "Oldest", s === "oldest"); }
    else if (tab === "playlists") { const s = plSortOf(); box.innerHTML = chip("newest", "Newest", s === "newest") + chip("updated", "Recently updated", s === "updated"); }
    else box.innerHTML = "";
    main.querySelectorAll(".cp-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.k === tab));
    const f = main.querySelector(".cp-find"); if (f) f.classList.toggle("open", tab === "search");
  }

  // Fetch (or reuse) one list: videos per sort, playlists per sort, posts, search per query.
  async function list(c, tab) {
    const h = c.head;
    let key, fetch;
    if (tab === "videos") {
      const s = sortOf(); key = "videos:" + s;
      fetch = async () => {
        let j;
        if (s === "latest") j = await YW.yt.call("browse", { browseId: h.id, params: PARAMS.videos });
        else if (h.chips[s]) j = await YW.yt.call("browse", { continuation: h.chips[s] });
        else throw new Error("Sorting isn't available for this channel");
        return { items: parseVideos(j, h), token: nextToken(j) };
      };
    } else if (tab === "playlists") {
      const s = plSortOf(); key = "playlists:" + s;
      fetch = async () => { const j = await YW.yt.call("browse", { browseId: h.id, params: s === "updated" ? PL_SORT.updated : PARAMS.playlists }); return { items: parsePlaylists(j), token: nextToken(j) }; };
    } else if (tab === "posts") {
      key = "posts";
      fetch = async () => { const j = await YW.yt.call("browse", { browseId: h.id, params: PARAMS.posts }); return { items: parsePosts(j, h), token: nextToken(j) }; };
    } else {
      const q = queryOf(); key = "search:" + q.toLowerCase();
      fetch = async () => { if (!q) return { items: [], token: "" }; const j = await YW.yt.call("browse", { browseId: h.id, params: PARAMS.search, query: q }); return { items: parseVideos(j, h), token: nextToken(j) }; };
    }
    if (!c.lists[key]) c.lists[key] = await fetch();
    return { key, data: c.lists[key] };
  }

  async function paintBody(main, my) {
    const c = cur && mem.get(cur.id);
    const m = match(location.pathname);
    if (!c || !m) return;
    const tab = m.tab;
    paintSort(main, tab);
    const body = main.querySelector(".cp-body"); if (!body) return;
    if (io) { io.disconnect(); io = null; }
    const s = await settings();
    if (!live(my, main)) return;
    const hx = main.querySelector('.cp-act [data-act="hidech"]');
    if (hx) hx.hidden = hiddenIn(s, c.head);
    if (hiddenIn(s, c.head)) {
      body.innerHTML = `<div class="empty"><div><b>Hidden channel</b></div><button class="btn-glass" data-cp="unhide">${ic("eye", 16)} Show channel</button></div>`;
      main.querySelector(".cp-sort").hidden = true;
      return;
    }
    if (tab === "search" && !queryOf()) { body.innerHTML = ""; setTimeout(() => main.querySelector('[data-cp="find"]')?.focus(), 30); return; }
    body.innerHTML = tab === "posts" ? `<div class="cp-posts">${'<div class="cp-post"><div class="sk" style="height:16px;width:70%"></div><div class="sk" style="height:16px;width:45%"></div></div>'.repeat(3)}</div>` : YW.app.skeletonRow(6);
    let got;
    try { got = await list(c, tab); }
    catch (e) {
      report(e, tab);
      if (live(my, main)) body.innerHTML = `<div class="empty"><div><b>YouTube didn't answer.</b>${esc(e && e.message ? e.message : e)}</div><button class="btn-glass" data-cp="retry">${ic("refresh", 16)} Retry</button></div>`;
      return;
    }
    if (!live(my, main)) return;
    await fill(main, body, tab, got.data.items, false);
    if (!live(my, main)) return;
    watchMore(main, my, c, got.key, tab);
  }

  async function fill(main, body, tab, items, append) {
    if (tab === "playlists") {
      const html = items.map(plHTML).join("");
      if (append) body.querySelector(".cp-grid")?.insertAdjacentHTML("beforeend", html);
      else body.innerHTML = items.length ? `<div class="row cp-grid">${html}</div>` : `<div class="empty"><div><b>No playlists</b></div></div>`;
      return;
    }
    if (tab === "posts") {
      const ok = await allowed(items.filter((p) => p.video).map((p) => p.video));
      const keep = new Set(ok.map((v) => v.id));
      const shown = items.filter((p) => !p.video || keep.has(p.video.id));
      YW.app.remember(shown.filter((p) => p.video).map((p) => p.video));
      const html = shown.map(postHTML).join("");
      if (append) body.querySelector(".cp-posts")?.insertAdjacentHTML("beforeend", html);
      else body.innerHTML = shown.length ? `<div class="cp-posts">${html}</div>` : `<div class="empty"><div><b>No posts</b></div></div>`;
      return;
    }
    const vids = YW.app.remember(await allowed(items));
    const saved = await YW.app.savedSet();
    if (!append) {
      body.innerHTML = vids.length ? YW.app.row(vids, saved) : `<div class="empty"><div><b>${tab === "search" ? "No results" : "No videos"}</b></div></div>`;
      return;
    }
    const row = body.querySelector(".row"); if (!row) { body.innerHTML = YW.app.row(vids, saved); return; }
    // keep lines of three: top up an unfinished last line first, then add new lines
    const last = row.lastElementChild, room = last && last.classList.contains("line") ? 3 - last.children.length : 0;
    const head = room > 0 && !last.classList.contains("has-open") ? vids.slice(0, room) : [];
    if (head.length) { const t = document.createElement("div"); t.innerHTML = YW.app.row(head, saved); t.querySelectorAll(".card").forEach((cd) => last.appendChild(cd)); }
    const rest = vids.slice(head.length);
    if (rest.length) { const t = document.createElement("div"); t.innerHTML = YW.app.row(rest, saved); t.querySelectorAll(".line").forEach((ln) => row.appendChild(ln)); }
  }

  function plHTML(p) {
    return `<div class="card cp-pl" data-cp="pl" data-l="${esc(p.id)}" data-v="${esc(p.vid)}" title="${esc(p.title)}">
      <div class="thumb">${p.thumb ? `<img loading="lazy" src="${esc(p.thumb)}" alt="" referrerpolicy="no-referrer">` : ""}
        ${p.count ? `<span class="dur">${esc(p.count)}</span>` : ""}
        <div class="cap"><div class="c-title">${esc(p.title)}</div></div></div></div>`;
  }

  function postHTML(p) {
    const imgs = p.imgs.length ? `<div class="cp-imgs ${p.imgs.length === 1 ? "one" : ""}">${p.imgs.map((u) => `<img loading="lazy" src="${esc(u)}" alt="" referrerpolicy="no-referrer">`).join("")}</div>` : "";
    const poll = p.poll ? `<div class="cp-poll">${p.poll.choices.map((c) => `<div>${esc(c)}</div>`).join("")}${p.poll.votes ? `<em>${esc(p.poll.votes)}</em>` : ""}</div>` : "";
    const v = p.video ? `<div class="cp-pv" data-cp="play" data-id="${esc(p.video.id)}"><img loading="lazy" src="${YW.thumb(p.video.id)}" alt=""><div><b>${esc(p.video.title)}</b><span>${[p.video.duration, p.video.views].filter(Boolean).map(esc).join("  ·  ")}</span></div></div>` : "";
    return `<article class="cp-post">${p.text ? `<div class="pt">${esc(p.text)}</div>` : ""}${imgs}${poll}${v}
      <div class="pm">${p.age ? `<span>${esc(p.age)}</span>` : ""}${p.likes ? `<span>${ic("check", 13)}${esc(p.likes)}</span>` : ""}</div></article>`;
  }

  // Next page only when the end of the list comes near, one page at a time, through the shared queue.
  function watchMore(main, my, c, key, tab) {
    const s = main.querySelector(".cp-more");
    if (!s || !c.lists[key] || !c.lists[key].token) return;
    io = new IntersectionObserver(async (ents) => {
      if (!ents.some((e) => e.isIntersecting) || loadingMore) return;
      const d = c.lists[key]; if (!d || !d.token) { io && io.disconnect(); return; }
      loadingMore = true;
      s.innerHTML = `<div class="cp-spin"><i></i></div>`;
      try {
        const j = await YW.yt.call("browse", { continuation: d.token });
        const items = tab === "playlists" ? parsePlaylists(j) : tab === "posts" ? parsePosts(j, c.head) : parseVideos(j, c.head);
        const seen = new Set(d.items.map((x) => x.id));
        const fresh = items.filter((x) => !seen.has(x.id));
        d.items = d.items.concat(fresh);
        d.token = fresh.length ? nextToken(j) : "";
        if (live(my, main)) await fill(main, main.querySelector(".cp-body"), tab, fresh, true);
      } catch (e) { report(e, "more " + tab); d.token = ""; }
      finally {
        loadingMore = false;
        if (live(my, main)) s.innerHTML = "";
        if (!d.token && io) { io.disconnect(); io = null; }
      }
    }, { root: main, rootMargin: "900px 0px" });
    io.observe(s);
  }

  async function toggleAbout(main, btn) {
    const box = main.querySelector(".cp-about"); if (!box || !cur) return;
    const c = mem.get(cur.id); if (!c) return;
    if (!box.hidden) { box.hidden = true; btn.classList.remove("open"); return; }
    btn.classList.add("open"); box.hidden = false;
    const draw = (a) => {
      const desc = (a && a.desc) || c.head.desc || c.head.preview || "";
      const facts = a ? [["Joined", (a.joined || "").replace(/^Joined\s*/i, "")], ["Views", (a.views || "").replace(/\s*views?$/i, "")], ["Country", a.country]].filter((x) => x[1]) : [];
      box.innerHTML = `<div><div class="txt">${esc(desc)}</div>
        ${a && a.links.length ? `<div class="cp-links">${a.links.filter((l) => l.href).map((l) => `<a href="${esc(l.href)}" target="_blank" rel="noopener noreferrer" title="${esc(l.shown)}">${ic("share", 13)}<span>${esc(l.title || l.shown)}</span></a>`).join("")}</div>` : ""}</div>
        <div class="cp-facts">${a ? facts.map(([k, v]) => `<div>${esc(k)}<b>${esc(v)}</b></div>`).join("") : '<div class="sk" style="height:14px;width:70%"></div><div class="sk" style="height:14px;width:50%"></div>'}</div>`;
    };
    draw(c.about);
    if (c.about || !c.head.aboutTok) { if (!c.about) draw({ desc: "", links: [] }); return; }
    try {
      const j = await YW.yt.call("browse", { continuation: c.head.aboutTok });
      c.about = parseAbout(j) || { desc: "", links: [] };
    } catch (e) { report(e, "about"); c.about = { desc: "", links: [] }; }
    if (!box.hidden && main.isConnected) draw(c.about);
  }

  async function toggleSub(main, btn) {
    const c = cur && mem.get(cur.id); if (!c) return;
    const h = c.head, on = h.subscribed !== true;
    btn.disabled = true;
    try {
      await YW.topicRank.subscribe(h.id, on, on ? h.sp : "");
      h.subscribed = on;
      btn.outerHTML = subBtn(h);
      YW.app.toast(on ? `Subscribed to ${h.name}` : `Unsubscribed from ${h.name}`);
    } catch (e) {
      report(e, on ? "subscribe" : "unsubscribe");
      btn.disabled = false;
      YW.app.toast("YouTube didn't answer");
    }
  }

  async function unhide(main) {
    const c = cur && mem.get(cur.id); if (!c) return;
    const { id, name } = c.head, lc = (name || "").toLowerCase();
    await YW.store.update("settings", (s) => {
      if (s.rules && s.rules.channels) s.rules.channels = s.rules.channels.filter((x) => !((x.id && x.id === id) || (lc && (x.name || "").toLowerCase() === lc)));
      Object.values(s.topicPins || {}).forEach((p) => { if (p && p.drop) p.drop = p.drop.filter((x) => x !== id); });
    });
    YW.app.toast(`Showing ${name}`);
  }

  async function play(id, list) {
    const s = await YW.store.get("session");
    if (!YW.sessionActive(s)) return YW.app.openSheet();
    location.href = "/watch?v=" + encodeURIComponent(id) + (list ? "&list=" + encodeURIComponent(list) : "");
  }

  function setUrl(tab, extra = {}) {
    if (!cur) return;
    const p = new URLSearchParams();
    Object.entries(extra).forEach(([k, v]) => { if (v) p.set(k, v); });
    const q = p.toString();
    history.pushState({}, "", cur.base + "/" + tab + (q ? "?" + q : ""));
  }

  function wire(main) {
    main.dataset.cpWired = "1";
    main.addEventListener("click", (e) => {
      if (!main.querySelector(".cp")) return;
      const b = e.target.closest("[data-cp]"); if (!b) return;
      const f = b.dataset.cp;
      if (f === "find") return;
      e.preventDefault(); e.stopPropagation();
      const my = token;
      if (f === "retry") { if (cur) mem.delete(cur.id); return render(main); }
      if (f === "tab") { setUrl(b.dataset.k); main.querySelector(".cp-find input").value = ""; return paintBody(main, my); }
      if (f === "sort") {
        const m = match(location.pathname); if (!m) return;
        const def = m.tab === "videos" ? "latest" : "newest";
        setUrl(m.tab, { sort: b.dataset.k === def ? "" : b.dataset.k });
        return paintBody(main, my);
      }
      if (f === "about") return toggleAbout(main, main.querySelector(".cp-desc") || b);
      if (f === "sub") return toggleSub(main, b);
      if (f === "unhide") return unhide(main);
      if (f === "pl") return b.dataset.v ? play(b.dataset.v, b.dataset.l) : (location.href = "/playlist?list=" + encodeURIComponent(b.dataset.l));
      if (f === "play") return play(b.dataset.id);
    });
    main.addEventListener("keydown", (e) => {
      const i = e.target.closest && e.target.closest('[data-cp="find"]'); if (!i) return;
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        const q = i.value.trim();
        if (!q) return;
        setUrl("search", { query: q }); paintBody(main, token);
      } else if (e.key === "Escape") {
        e.preventDefault(); i.value = ""; i.blur();
        if (match(location.pathname)?.tab === "search") { setUrl("videos"); paintBody(main, token); }
      }
    });
    main.addEventListener("click", (e) => { const l = e.target.closest(".cp-find"); if (l) l.querySelector("input")?.focus(); });
  }

  // Hide or show from anywhere: the open channel page follows the rule.
  chrome.storage.onChanged.addListener((ch) => {
    if (!ch.settings || !cur) return;
    const main = document.getElementById("youwatch-root")?.shadowRoot?.querySelector(".main .cp")?.closest(".main");
    if (!main) return;
    const c = mem.get(cur.id); if (!c) return;
    const was = hiddenIn(ch.settings.oldValue, c.head), now = hiddenIn(ch.settings.newValue, c.head);
    if (was !== now) paintBody(main, token);
  });

  // Links to channels inside YouWatch open here without a page load.
  function wireLinks(root) {
    if (!root || root._cpLinks) return;
    root._cpLinks = 1;
    root.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.composedPath().find((n) => n.tagName === "A" && n.getAttribute && n.getAttribute("href"));
      if (!a || a.target === "_blank") return;
      let u; try { u = new URL(a.getAttribute("href"), location.origin); } catch (x) { return; }
      if (u.origin !== location.origin || !match(u.pathname)) return;
      e.preventDefault(); e.stopPropagation();
      history.pushState({}, "", u.pathname + u.search);
      YW.app.route();
    }, true);
  }

  // YouTube's own (hidden) channel page can autoplay a trailer under ours. Keep it silent.
  function quietBelow() {
    document.addEventListener("play", (e) => {
      const v = e.target;
      if (!(v instanceof HTMLMediaElement) || !document.getElementById("youwatch-root") || !match(location.pathname)) return;
      try { v.pause(); v.muted = true; } catch (x) { /* ignore */ }
    }, true);
  }
  if (window.top === window) quietBelow();

  return {
    match,
    render: (main) => { wireLinks(main.getRootNode()); return render(main).catch((e) => report(e, "render")); },
    _t: { parseHead, parseVideos, parsePlaylists, parsePosts, parseAbout, nextToken, match }
  };
})();
