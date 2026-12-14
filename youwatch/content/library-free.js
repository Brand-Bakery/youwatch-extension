// Shelves: free full movies and web series on YouTube, found with YouTube's own search (user's session, shared YW.yt.call queue).
// India has no YouTube "free with ads" storefront, so free = full movies from studio channels + creator web series playlists.
// Runs only on Scan / first open of Shelves. About 20 YouTube calls per scan. See research/free-movies.md.
window.YW = window.YW || {};

YW.free = (() => {
  const P = { long: "EgQQARgC", movie: "EgIQBA==", playlist: "EgIQAw==" }; // video >20 min, type movie, type playlist
  const txt = (t) => !t ? "" : t.simpleText ?? (t.runs ? t.runs.map((r) => r.text).join("") : t.content ?? "");
  const toSec = (d) => !d || /live/i.test(d) ? 0 : String(d).split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
  const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const simple = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const views = (s) => {
    const m = String(s || "").replace(/,/g, "").match(/([\d.]+)\s*([KMB]|lakh|crore)?/i);
    if (!m) return 0;
    const mul = { k: 1e3, m: 1e6, b: 1e9, lakh: 1e5, crore: 1e7 }[(m[2] || "").toLowerCase()] || 1;
    return Math.round(parseFloat(m[1]) * mul);
  };
  const report = (e, ctx) => { try { YW.err?.report(e, { src: "shelves", ctx }); } catch (x) {} };

  function walk(o, keys, out = [], d = 0) {
    if (!o || typeof o !== "object" || d > 40) return out;
    if (Array.isArray(o)) { o.forEach((x) => walk(x, keys, out, d + 1)); return out; }
    for (const k of keys) if (o[k]) { out.push([k, o[k]]); return out; }
    for (const k in o) walk(o[k], keys, out, d + 1);
    return out;
  }
  const verified = (r) => (r.ownerBadges || []).some((b) => /VERIFIED/.test(b.metadataBadgeRenderer?.style || ""));
  // Offer of a YouTube Movies listing, from its own badges and buttons. Only "Free" is shown.
  const offerOf = (r) => {
    const s = JSON.stringify([r.badges, r.offerButtons, r.bottomMetadataItems, r.topMetadataItems, r.buttons, r.thumbnailOverlays] || "");
    if (/free with ads|watch free|"free"|\bfree\b/i.test(s)) return "Free";
    if (/buy or rent|\brent\b|\bbuy\b|try now|₹|\$/i.test(s)) return "Paid";
    return "Unknown";
  };

  function videosOf(json) {
    return walk(json, ["videoRenderer", "movieRenderer"]).map(([k, r]) => ({
      id: r.videoId, movieListing: k === "movieRenderer", title: txt(r.title),
      channel: txt(r.ownerText || r.shortBylineText || r.longBylineText),
      verified: verified(r), sec: toSec(txt(r.lengthText) || txt((r.thumbnailOverlays || []).map((x) => x.thumbnailOverlayTimeStatusRenderer?.text).find(Boolean))),
      views: views(txt(r.viewCountText) || txt(r.shortViewCountText)), age: txt(r.publishedTimeText),
      offer: k === "movieRenderer" ? offerOf(r) : "Free"
    })).filter((v) => v.id).concat(lockupsOf(json));
  }

  // Newer search layout: lockupViewModel cards. yt.js parses them; the verified tick is read from the raw card.
  function lockupsOf(json) {
    return walk(json, ["lockupViewModel"]).filter(([, l]) => l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" && l.contentId).map(([, l]) => {
      const v = YW.yt._parse.videos({ x: { lockupViewModel: l } })[0] || {};
      const raw = JSON.stringify(l.metadata || {});
      return { id: l.contentId, movieListing: false, title: v.title || "", channel: v.channel || "", verified: /CHECK_CIRCLE|Verified/i.test(raw),
        sec: toSec(v.duration), views: views(v.views), age: v.age || "", offer: "Free" };
    });
  }

  function queries(profile, gl) {
    const hi = (profile?.langs?.hi || 0) >= 0.25 || gl === "IN";
    const comedy = (profile?.cats?.Comedy || 0) > 0.3;
    return {
      movie: hi ? ["hindi full movie", "new bollywood full movie", comedy ? "hindi comedy full movie" : "hindi thriller full movie", "south hindi dubbed full movie", "superhit hindi movie full hd"]
        : ["full movie", "free full movie english", comedy ? "comedy full movie" : "thriller full movie"],
      listing: ["free movies"],
      series: hi ? ["hindi web series all episodes", "tvf web series", "dice media web series", "filtercopy web series", "web series season 1 all episodes"]
        : ["web series all episodes", "web series season 1", "comedy web series"]
    };
  }

  // Titles like "Hera Pheri | Hindi Movie" count; long talks, episodes and devotional streams don't.
  const MOVIE = /\b(movie|film|cinema)\b|फिल्म|मूवी|सिनेमा/i;
  const NOT = /\b(interview|episode|ep\s?\d+|lecture|course|class|news|debate|vlog|gameplay|walkthrough|katha|bhajan|kirtan|satsang|stand.?up|full album|serial)\b/i;

  function movieFrom(v, q) {
    const { detect } = YW;
    const ch = norm(v.channel);
    const known = detect.ALLOW.movie.some((a) => ch === a || ch.startsWith(a + " "));
    if (v.movieListing) { if (v.offer !== "Free") return null; }
    else {
      if (v.sec < 70 * 60 || v.sec > 4 * 3600) return null;
      if (detect.RX.notMovie.test(v.title) || NOT.test(v.title)) return null;
      if (!(v.verified || known)) return null;          // studio or verified channel only, like JustWatch's free listings
      if (!(detect.RX.movie.test(v.title) || MOVIE.test(v.title) || known)) return null;
    }
    const now = Date.now();
    return { id: "v:" + v.id, kind: "movie", conf: known ? 0.95 : 0.85, official: true, offer: "Free", views: v.views,
      source: { type: "video", ytId: v.id, from: "free", seed: q, listing: v.movieListing },
      title: v.title, ...detect.cleanTitle(v.title), channel: v.channel, itemCount: 1, totalSec: v.sec,
      art: { thumb: `https://i.ytimg.com/vi/${v.id}/hq720.jpg`, source: "youtube" }, addedAt: now, refreshedAt: now };
  }

  async function run({ budget = 10, onProgress } = {}) {
    const { libdb, detect, taste } = YW;
    const profile = (await libdb.get("taste", "profile").catch(() => null)) || null;
    const gl = String((await Promise.resolve(YW.yt.config?.()).catch(() => null))?.gl || "IN").toUpperCase();
    const Q = queries(profile, gl);
    const MORE = 2; // second result page for the first two movie queries
    const total = Q.movie.length + MORE + Q.listing.length + Q.series.length + budget;
    let step = 0;
    const found = new Map();
    const diag = [];

    for (const [q, params] of [...Q.movie.map((q) => [q, P.long]), ...Q.listing.map((q) => [q, P.movie])]) {
      onProgress?.(++step, total);
      try {
        const json = await YW.yt.call("search", { query: q, params });
        const vs = videosOf(json);
        const tok = Q.movie.indexOf(q) > -1 && Q.movie.indexOf(q) < MORE && (JSON.stringify(json).match(/"continuationCommand":\{"token":"([^"]+)"/) || [])[1];
        if (tok) { onProgress?.(++step, total); vs.push(...videosOf(await YW.yt.call("search", { continuation: tok }))); }
        let kept = 0;
        for (const v of vs) { const t = movieFrom(v, q); if (t && !found.has(t.id)) { found.set(t.id, t); kept++; } }
        diag.push(`movie "${q}": ${vs.length} results, kept ${kept}`);
      } catch (e) { report(e, "movie search"); diag.push(`movie "${q}" failed: ${e.message}`); }
    }

    // Series: playlist search, then open the best candidates to confirm they hold episodes.
    const cands = new Map();
    for (const q of Q.series) {
      onProgress?.(++step, total);
      try {
        const pls = YW.ingest._parse.playlists(await YW.yt.call("search", { query: q, params: P.playlist }));
        pls.forEach((p) => { if (!cands.has(p.id) && !/^OLAK5uy_|^RD/.test(p.id)) cands.set(p.id, { ...p, q, known: detect.ALLOW.series.includes(norm(p.channel)) }); });
        diag.push(`series "${q}": ${pls.length} playlists`);
      } catch (e) { report(e, "series search"); diag.push(`series "${q}" failed: ${e.message}`); }
    }
    const prev = new Map((await libdb.all("titles")).filter((t) => t.source?.from === "free").map((t) => [t.id, t]));
    const ranked = [...cands.values()].filter((p) => (p.count || 3) >= 3 && (p.known || detect.RX.series.test(p.title)))
      .sort((a, b) => (b.known - a.known) || (detect.RX.series.test(b.title) - detect.RX.series.test(a.title)));
    let opened = 0;
    for (const p of ranked) {
      const id = "pl:" + p.id;
      const old = prev.get(id);
      if (old) { found.set(id, { ...old, refreshedAt: Date.now() }); continue; } // confirmed on an earlier scan
      if (opened >= budget) continue;
      opened++;
      onProgress?.(++step, total);
      try {
        const items = YW.yt._parse.videos(await YW.yt.call("browse", { browseId: "VL" + p.id })).map((v) => ({ ...v, sec: toSec(v.duration) }));
        const v = detect.classify({ type: "playlist", id: p.id, title: p.title, channel: p.channel, verified: p.known, items });
        if (v?.kind !== "series") { diag.push(`skip "${p.title}" by ${p.channel} as ${v?.kind || "nothing"}`); continue; }
        const now = Date.now();
        found.set(id, { id, kind: "series", conf: v.conf, official: p.known, offer: "Free", views: 0,
          source: { type: "playlist", ytId: p.id, from: "free", seed: p.q },
          title: p.title, ...detect.cleanTitle(p.title), channel: p.channel, itemCount: items.length || p.count, totalSec: items.reduce((a, i) => a + i.sec, 0),
          art: { thumb: items[0] ? `https://i.ytimg.com/vi/${items[0].id}/hq720.jpg` : p.thumb, source: "youtube" }, addedAt: now, refreshedAt: now });
        await libdb.setItems(id, items);
      } catch (e) { report(e, "series open"); diag.push(`open "${p.title}" failed: ${e.message}`); }
    }

    // Same film uploaded twice: keep the most viewed copy.
    const byName = new Map();
    for (const t of found.values()) {
      const k = t.kind + ":" + simple(t.name || t.title);
      const o = byName.get(k);
      if (!o || (t.views || 0) > (o.views || 0)) byName.set(k, t);
    }
    const mineIds = new Set((await libdb.all("titles")).filter((t) => t.source?.from !== "free").map((t) => t.id));
    const keep = [...byName.values()].filter((t) => !mineIds.has(t.id));
    keep.forEach((t) => { t.addedAt = prev.get(t.id)?.addedAt || t.addedAt; if (profile) t.fit = taste.score(t, profile); });
    for (const id of prev.keys()) if (!keep.some((t) => t.id === id)) await libdb.del("titles", id);
    await libdb.putMany("titles", keep);
    const counts = keep.reduce((a, t) => { a[t.kind] = (a[t.kind] || 0) + 1; return a; }, {});
    await libdb.put("meta", { id: "free", at: Date.now(), counts, diag });
    console.debug("[YouWatch] free shelves", counts, diag);
    return counts;
  }

  // One-time cleanup of the old TMDB catalog: its titles, cached provider lists and the stored key.
  async function dropTmdb() {
    const { libdb } = YW;
    const all = await libdb.all("titles");
    for (const t of all) {
      if (t.source?.from === "catalog" || t.source?.type === "tmdb") { await libdb.del("titles", t.id); continue; }
      if (t.art?.source === "tmdb" || t.art?.tmdbMiss) {
        t.art = { thumb: t.art.thumb || (t.source?.type === "video" ? `https://i.ytimg.com/vi/${t.source.ytId}/hq720.jpg` : ""), source: "youtube" };
        await libdb.put("titles", t);
      }
    }
    for (const id of ["catalog", "validate", "prov:movie:IN", "prov:tv:IN"]) await libdb.del("meta", id).catch(() => {});
    await chrome.storage.local.remove("tmdbKey");
  }

  return { run, dropTmdb, _videosOf: videosOf, _movieFrom: movieFrom };
})();
