// YouTube data through the same internal API (InnerTube) that youtube.com uses,
// signed in with the user's own session. No API key or Google Cloud project needed.
window.YW = window.YW || {};

YW.yt = (() => {
  let cfg = null;

  function readCfg() {
    const pick = (src, k) => { const m = src.match(new RegExp('"' + k + '":"([^"]+)"')); return m ? m[1] : null; };
    for (const s of document.scripts) {
      const t = s.textContent;
      if (!t || t.indexOf("INNERTUBE_CLIENT_VERSION") === -1) continue;
      return {
        key: pick(t, "INNERTUBE_API_KEY"),
        version: pick(t, "INNERTUBE_CLIENT_VERSION"),
        visitor: pick(t, "VISITOR_DATA"),
        hl: pick(t, "HL") || "en",
        gl: pick(t, "GL") || "IN",
        // Which signed-in Google account this tab uses, and the brand channel when one is selected.
        session: (t.match(/"SESSION_INDEX":"?(\d+)"?/) || [])[1] || "0",
        page: pick(t, "DELEGATED_SESSION_ID") || ""
      };
    }
    return null;
  }

  async function config() {
    if (cfg) return cfg;
    cfg = readCfg();
    if (cfg && cfg.version) { chrome.storage.local.set({ ytcfg: cfg }); return cfg; }
    const r = await chrome.storage.local.get("ytcfg");
    cfg = r.ytcfg || { key: null, version: "2.20251030.01.00", hl: "en", gl: "IN" };
    return cfg;
  }

  function cookie(name) {
    const m = document.cookie.match(new RegExp("(?:^|; )" + name.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&") + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }

  async function sha1(str) {
    const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function authHeader() {
    const origin = "https://www.youtube.com";
    const ts = Math.floor(Date.now() / 1000);
    const parts = [];
    const sid = cookie("SAPISID") || cookie("__Secure-3PAPISID");
    const sid1 = cookie("__Secure-1PAPISID");
    const sid3 = cookie("__Secure-3PAPISID");
    if (sid) parts.push(`SAPISIDHASH ${ts}_${await sha1(`${ts} ${sid} ${origin}`)}`);
    if (sid1) parts.push(`SAPISID1PHASH ${ts}_${await sha1(`${ts} ${sid1} ${origin}`)}`);
    if (sid3) parts.push(`SAPISID3PHASH ${ts}_${await sha1(`${ts} ${sid3} ${origin}`)}`);
    return parts.join(" ");
  }

  // Account safety: every InnerTube request goes through one gentle queue (2 at a time, 150 ms apart, no bursts).
  const Q = { running: 0, last: 0, wait: [], pauseUntil: 0 };
  function pump() {
    if (Q.running >= 2 || !Q.wait.length) return;
    const gap = Math.max(Q.last + 150, Q.pauseUntil) - Date.now();
    if (gap > 0) { setTimeout(pump, gap); return; }
    const job = Q.wait.shift(); Q.running++; Q.last = Date.now();
    rawCall(job.e, job.b).then(job.ok, (e) => { if (YW.err) YW.err.report(e, { src: "yt-queue", ctx: job.e }); job.no(e); }).finally(() => { Q.running--; pump(); });
    pump();
  }
  function call(endpoint, body) { return new Promise((ok, no) => { Q.wait.push({ e: endpoint, b: body, ok, no }); pump(); }); }

  async function rawCall(endpoint, body) {
    const c = await config();
    const headers = {
      "Content-Type": "application/json",
      "X-Youtube-Client-Name": "1",
      "X-Youtube-Client-Version": c.version,
      "X-Origin": "https://www.youtube.com",
      "X-Goog-AuthUser": String(c.session || "0")
    };
    if (c.page) headers["X-Goog-PageId"] = c.page;
    if (c.visitor) headers["X-Goog-Visitor-Id"] = c.visitor;
    const auth = await authHeader();
    if (auth) headers["Authorization"] = auth;
    const url = `/youtubei/v1/${endpoint}?prettyPrint=false` + (c.key ? `&key=${c.key}` : "");
    const ctl = new AbortController();
    const kill = setTimeout(() => ctl.abort(), 20000); // a hung request must not hold one of the two queue slots
    let res, json;
    try {
      res = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers,
        signal: ctl.signal,
        body: JSON.stringify({
          context: { client: { clientName: "WEB", clientVersion: c.version, hl: "en", gl: c.gl, visitorData: c.visitor || undefined } },
          ...body
        })
      });
      if (res.status === 429 || res.status === 503) Q.pauseUntil = Date.now() + 30000; // YouTube asked us to slow down
      if (!res.ok) throw new Error(`YouTube ${endpoint} returned ${res.status}`);
      json = await res.json();
    } finally { clearTimeout(kill); }
    if (endpoint === "browse" && json.topbar) notePremium(json.topbar);
    return json;
  }

  // Premium members get a different logo in YouTube's own top bar.
  function notePremium(topbar) {
    const logo = find(topbar, (o) => o.topbarLogoRenderer)?.topbarLogoRenderer;
    if (!logo) return;
    const type = logo.iconImage?.iconType || "";
    const premium = /PREMIUM/i.test(type);
    chrome.storage.local.get("premium").then((r) => { if (r.premium !== premium) chrome.storage.local.set({ premium }); });
  }

  // ---------- parsing ----------
  const txt = (t) => !t ? "" : t.simpleText ?? (t.runs ? t.runs.map((r) => r.text).join("") : t.content ?? "");

  function find(obj, pred, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 30) return undefined;
    if (pred(obj)) return obj;
    for (const k in obj) { const r = find(obj[k], pred, depth + 1); if (r !== undefined) return r; }
    return undefined;
  }

  function toSec(d) {
    if (!d) return 0;
    return d.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
  }

  function fromRenderer(r) {
    const id = r.videoId;
    if (!id) return null;
    const owner = (r.ownerText || r.shortBylineText || r.longBylineText || {}).runs?.[0];
    const resume = (r.thumbnailOverlays || []).find((o) => o.thumbnailOverlayResumePlaybackRenderer);
    const lenOverlay = (r.thumbnailOverlays || []).find((o) => o.thumbnailOverlayTimeStatusRenderer);
    const duration = txt(r.lengthText) || txt(lenOverlay?.thumbnailOverlayTimeStatusRenderer?.text);
    const live = !!(r.badges || []).find((b) => /LIVE/.test(b.metadataBadgeRenderer?.style || "")) || /LIVE/i.test(duration);
    return {
      id,
      title: txt(r.title),
      channel: owner?.text || "",
      channelId: owner?.navigationEndpoint?.browseEndpoint?.browseId || "",
      duration: live ? "LIVE" : duration,
      views: txt(r.shortViewCountText) || txt(r.viewCountText),
      age: txt(r.publishedTimeText),
      progress: resume ? resume.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched / 100 : 0
    };
  }

  function fromLockup(l) {
    if (l.contentType && l.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return null;
    const id = l.contentId;
    if (!id) return null;
    const meta = l.metadata?.lockupMetadataViewModel || {};
    const rows = meta.metadata?.contentMetadataViewModel?.metadataRows || [];
    const parts = rows.map((row) => (row.metadataParts || []).map((p) => txt(p.text)).filter(Boolean));
    const badge = find(l.contentImage, (o) => o.thumbnailBadgeViewModel)?.thumbnailBadgeViewModel;
    const prog = find(l.contentImage, (o) => o.thumbnailOverlayProgressBarViewModel)?.thumbnailOverlayProgressBarViewModel;
    const chanId = find(meta, (o) => o.browseEndpoint && /^UC/.test(o.browseEndpoint.browseId || ""))?.browseEndpoint?.browseId || "";
    const duration = badge ? txt(badge.text) : "";
    const second = parts[1] || [];
    return {
      id,
      title: txt(meta.title),
      channel: parts[0]?.[0] || "",
      channelId: chanId,
      duration: /live/i.test(duration) ? "LIVE" : duration,
      views: second.find((s) => /view|watching/i.test(s)) || "",
      age: second.find((s) => /ago|Streamed/i.test(s)) || "",
      progress: prog ? (prog.startPercent || 0) / 100 : 0
    };
  }

  const VIDEO_KEYS = ["videoRenderer", "gridVideoRenderer", "compactVideoRenderer", "playlistVideoRenderer", "playlistPanelVideoRenderer"];

  function videos(json) {
    const out = [];
    const seen = new Set();
    (function walk(o, depth) {
      if (!o || typeof o !== "object" || depth > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, depth + 1)); return; }
      for (const k of VIDEO_KEYS) if (o[k]) { push(fromRenderer(o[k])); return; }
      if (o.lockupViewModel) { push(fromLockup(o.lockupViewModel)); return; }
      if (o.reelItemRenderer || o.shortsLockupViewModel || o.reelShelfRenderer) return; // no Shorts
      for (const k in o) walk(o[k], depth + 1);
    })(json, 0);
    function push(v) {
      if (!v || !v.title || seen.has(v.id)) return;
      if (v.duration && v.duration !== "LIVE" && toSec(v.duration) < 61) return; // drop Shorts-length clips
      seen.add(v.id);
      out.push(v);
    }
    return out;
  }

  // Home feed in YouTube's order, Shorts kept in their own blocks (Brain rot mode). { blocks: [{kind:"v"|"s", items}], cont }
  function fromShort(s) {
    const id = s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || find(s, (o) => o.reelWatchEndpoint?.videoId)?.reelWatchEndpoint.videoId || String(s.entityId || "").replace(/^shorts-shelf-item-/, "");
    if (!id) return null;
    const ov = s.overlayMetadata || {};
    const th = find(s.thumbnail || s.thumbnailViewModel || {}, (o) => Array.isArray(o.sources) && o.sources[0]?.url)?.sources[0].url || "";
    return { id, title: txt(ov.primaryText) || String(s.accessibilityText || "").split(",")[0], views: txt(ov.secondaryText), thumb: th, short: true, channel: "" };
  }
  function fromReel(r) {
    if (!r.videoId) return null;
    const th = r.thumbnail?.thumbnails?.slice(-1)[0]?.url || "";
    return { id: r.videoId, title: txt(r.headline), views: txt(r.viewCountText), thumb: th, short: true, channel: "" };
  }
  function feedBlocks(json) {
    const blocks = [], seen = new Set();
    let cont = "";
    const add = (kind, v) => {
      if (!v || !v.id || !v.title || seen.has(v.id)) return;
      seen.add(v.id);
      let b = blocks[blocks.length - 1];
      if (!b || b.kind !== kind) blocks.push(b = { kind, items: [] });
      b.items.push(v);
    };
    (function walk(o, depth) {
      if (!o || typeof o !== "object" || depth > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, depth + 1)); return; }
      for (const k of VIDEO_KEYS) if (o[k]) { add("v", fromRenderer(o[k])); return; }
      if (o.lockupViewModel) { add("v", fromLockup(o.lockupViewModel)); return; }
      if (o.shortsLockupViewModel) { add("s", fromShort(o.shortsLockupViewModel)); return; }
      if (o.reelItemRenderer) { add("s", fromReel(o.reelItemRenderer)); return; }
      if (o.continuationItemRenderer) { const t = find(o.continuationItemRenderer, (x) => x.continuationCommand?.token)?.continuationCommand.token; if (t) cont = t; return; }
      for (const k in o) walk(o[k], depth + 1);
    })(json, 0);
    return { blocks, cont };
  }

  function channels(json) {
    const out = [];
    const seen = new Set();
    (function walk(o, depth) {
      if (!o || typeof o !== "object" || depth > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, depth + 1)); return; }
      const c = o.channelRenderer || o.gridChannelRenderer;
      if (c && c.channelId && !seen.has(c.channelId)) {
        seen.add(c.channelId);
        const th = c.thumbnail?.thumbnails?.slice(-1)[0]?.url || "";
        out.push({ id: c.channelId, name: txt(c.title), thumb: th.startsWith("//") ? "https:" + th : th });
        return;
      }
      for (const k in o) walk(o[k], depth + 1);
    })(json, 0);
    return out;
  }

  // Search filters are a tiny protobuf: field 2 holds {1: upload date, 2: type, 3: duration}.
  function searchParams({ date = 0, duration = 0 } = {}) {
    const inner = [];
    if (date) inner.push(0x08, date);
    inner.push(0x10, 1); // videos only
    if (duration) inner.push(0x18, duration);
    const bytes = [0x12, inner.length, ...inner];
    return btoa(String.fromCharCode(...bytes));
  }

  return {
    config,
    call,
    signedIn: () => !!(cookie("SAPISID") || cookie("__Secure-3PAPISID") || cookie("__Secure-1PAPISID")),
    // Name, handle and photo of the signed-in account. One call a day at most, cached locally.
    account: async () => {
      const { account } = await chrome.storage.local.get("account");
      if (account && Date.now() - account.at < 864e5) return account;
      if (!(cookie("SAPISID") || cookie("__Secure-3PAPISID") || cookie("__Secure-1PAPISID"))) return null;
      try {
        const r = await call("account/account_menu", {});
        const h = r?.actions?.[0]?.openPopupAction?.popup?.multiPageMenuRenderer?.header?.activeAccountHeaderRenderer || {};
        const txt = (x) => x?.simpleText || (x?.runs || []).map((y) => y.text).join("") || "";
        const th = h.accountPhoto?.thumbnails || [];
        const a = { name: txt(h.accountName), handle: txt(h.channelHandle), photo: (th[th.length - 1] || {}).url || "", at: Date.now() };
        if (a.name) await chrome.storage.local.set({ account: a });
        return a.name ? a : account || null;
      } catch (e) { return account || null; }
    },
    home: async () => videos(await call("browse", { browseId: "FEwhat_to_watch" })),
    homeFeed: async () => feedBlocks(await call("browse", { browseId: "FEwhat_to_watch" })),
    homeMore: async (token) => feedBlocks(await call("browse", { continuation: token })),
    subscriptions: async () => videos(await call("browse", { browseId: "FEsubscriptions" })),
    history: async () => videos(await call("browse", { browseId: "FEhistory" })),
    watchLater: async () => videos(await call("browse", { browseId: "VLWL" })),
    // The channels page loads in pages; follow continuations (through the slow queue) until the list ends.
    subscribedChannels: async (maxPages = 40) => {
      const out = [], seen = new Set();
      const add = (list) => list.forEach((c) => { if (!seen.has(c.id)) { seen.add(c.id); out.push(c); } });
      let json = await call("browse", { browseId: "FEchannels" });
      for (let page = 0; json && page < maxPages; page++) {
        const before = out.length;
        add(channels(json));
        const tok = find(json, (o) => o.continuationCommand?.token)?.continuationCommand.token
          || find(json, (o) => o.nextContinuationData?.continuation)?.nextContinuationData.continuation;
        if (!tok || (page > 0 && out.length === before)) break;
        try { json = await call("browse", { continuation: tok }); } catch (e) { break; }
      }
      return out;
    },
    category: async (videoId) => {
      const j = await call("player", { videoId });
      return j.microformat?.playerMicroformatRenderer?.category || null;
    },
    search: async (query, f) => videos(await call("search", { query, params: searchParams(f) })),
    // Channels only ("EgIQAg==" = search type: channel). Newer layout puts the handle in subscriberCountText.
    searchChannels: async (query) => {
      const j = await call("search", { query, params: "EgIQAg==" });
      const t = (x) => x?.simpleText || (x?.runs || []).map((r) => r.text).join("") || "";
      const out = [], seen = new Set();
      (function walk(o, d) {
        if (!o || typeof o !== "object" || d > 40) return;
        if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
        const c = o.channelRenderer;
        if (c && c.channelId) {
          if (seen.has(c.channelId)) return;
          seen.add(c.channelId);
          const bits = [t(c.subscriberCountText), t(c.videoCountText)];
          const th = c.thumbnail?.thumbnails?.slice(-1)[0]?.url || "";
          out.push({ id: c.channelId, name: t(c.title), thumb: th.startsWith("//") ? "https:" + th : th,
            handle: bits.find((b) => b.startsWith("@")) || "", subs: bits.find((b) => /subscriber/i.test(b)) || "",
            videos: bits.find((b) => /video/i.test(b)) || "", desc: t(c.descriptionSnippet) });
          return;
        }
        for (const k in o) walk(o[k], d + 1);
      })(j, 0);
      return out;
    },
    // date: 2 today, 3 week, 4 month. duration: 1 under 4 min, 3 4-20 min, 2 over 20 min
    _parse: { videos, channels, searchParams }
  };
})();

YW.thumb = (id, hi) => `https://i.ytimg.com/vi/${id}/${hi ? "maxresdefault" : "hqdefault"}.jpg`;
