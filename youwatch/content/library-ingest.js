// Step 1 of Shelves: read your own playlists, albums and history from YouTube, classify each one,
// and store what fits in IndexedDB. Needs YW.yt.call (raw InnerTube call) exposed by yt.js.
window.YW = window.YW || {};

YW.ingest = (() => {
  const { detect, libdb } = YW;
  const txt = (t) => !t ? "" : t.simpleText ?? (t.runs ? t.runs.map((r) => r.text).join("") : t.content ?? "");
  const toSec = (d) => !d || d === "LIVE" ? 0 : d.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
  const lastImg = (sources) => { const u = (sources || []).slice(-1)[0]?.url || ""; return u.startsWith("//") ? "https:" + u : u; };

  function find(obj, pred, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 30) return undefined;
    if (pred(obj)) return obj;
    for (const k in obj) { const r = find(obj[k], pred, depth + 1); if (r !== undefined) return r; }
    return undefined;
  }

  // Playlists on a browse page: old gridPlaylistRenderer and the newer lockupViewModel.
  function playlists(json) {
    const out = [];
    const seen = new Set();
    (function walk(o, d) {
      if (!o || typeof o !== "object" || d > 40) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      const g = o.gridPlaylistRenderer || o.playlistRenderer;
      if (g?.playlistId) {
        push({ id: g.playlistId, title: txt(g.title), channel: txt(g.shortBylineText || g.longBylineText), count: parseInt(txt(g.videoCountText || g.videoCountShortText).replace(/\D/g, "")) || 0,
          thumb: lastImg(g.thumbnail?.thumbnails || g.thumbnails?.[0]?.thumbnails) });
        return;
      }
      const l = o.lockupViewModel;
      if (l && /PLAYLIST|ALBUM|PODCAST/.test(l.contentType || "") && l.contentId) {
        const meta = l.metadata?.lockupMetadataViewModel || {};
        const rows = find(meta, (x) => x.metadataRows)?.metadataRows || [];
        const parts = rows.flatMap((r) => (r.metadataParts || []).map((p) => txt(p.text))).filter(Boolean);
        const badge = find(l.contentImage, (x) => x.thumbnailBadgeViewModel)?.thumbnailBadgeViewModel;
        const img = find(l.contentImage, (x) => x.image?.sources)?.image?.sources;
        push({ id: l.contentId, title: txt(meta.title), channel: parts.find((p) => !/view|video|updated|episode|track/i.test(p)) || "",
          count: parseInt(txt(badge?.text).replace(/\D/g, "")) || 0, thumb: lastImg(img), album: /ALBUM/.test(l.contentType) });
        return;
      }
      for (const k in o) walk(o[k], d + 1);
    })(json, 0);
    function push(p) { if (p.id && !seen.has(p.id) && !/^(WL|LL|LM)$/.test(p.id)) { seen.add(p.id); out.push(p); } }
    return out;
  }

  const contToken = (json) => find(json, (o) => o.continuationCommand?.token)?.continuationCommand.token
    || find(json, (o) => o.nextContinuationData?.continuation)?.nextContinuationData.continuation;

  // Every video in a playlist, following continuations up to maxPages (100 items each).
  async function playlistItems(id, maxPages = 2) {
    let json = await YW.yt.call("browse", { browseId: "VL" + id });
    const items = YW.yt._parse.videos(json);
    for (let p = 1; p < maxPages; p++) {
      const token = contToken(json);
      if (!token) break;
      json = await YW.yt.call("browse", { continuation: token });
      items.push(...YW.yt._parse.videos(json));
    }
    const header = find(json, (o) => o.playlistHeaderRenderer || o.pageHeaderViewModel);
    return { items: items.map((v) => ({ ...v, sec: toSec(v.duration) })), headerChannel: txt(header?.playlistHeaderRenderer?.ownerText) };
  }

  async function myPlaylists(diag) {
    for (const browseId of ["FEplaylist_aggregation", "FElibrary"]) {
      try {
        const json = await YW.yt.call("browse", { browseId });
        const list = playlists(json);
        diag.push(`${browseId}: ${list.length} playlists (${JSON.stringify(json).length} bytes)`);
        if (list.length) return list;
      } catch (e) { diag.push(`${browseId} failed: ${e.message}`); }
    }
    return [];
  }

  async function pool(list, n, fn, diag) {
    let i = 0;
    await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const x = list[i++]; try { await fn(x); } catch (e) { diag?.push(`${x.id} failed: ${e.message}`); } } }));
  }

  // Run the whole ingest. Returns counts per kind.
  async function run({ maxPlaylists = 30, onProgress } = {}) {
    const now = Date.now();
    const counts = { movie: 0, series: 0, album: 0, course: 0, skipped: 0 };
    const titles = [];
    const diag = [];
    if (!YW.yt.call) diag.push("YW.yt.call missing");

    const pls = (await myPlaylists(diag)).slice(0, maxPlaylists);
    let doneN = 0;
    await pool(pls, 2, async (p) => {
      const { items, headerChannel } = await playlistItems(p.id);
      const channel = p.channel || headerChannel;
      const entry = { type: "playlist", id: p.id, title: p.title, channel, items };
      let verdict = p.album ? { kind: "album", conf: 1 } : detect.classify(entry);
      // Only look up categories when rules fail and the items are song-length (keeps calls low).
      if (!verdict && YW.cats && items.length >= 3 && items.slice(0, 4).every((i) => i.sec > 60 && i.sec < 600)) {
        await YW.cats.of(items.slice(0, 4), 4);
        const music = items.slice(0, 4).filter((i) => i.cat === "Music").length >= 3;
        if (music) verdict = { kind: "album", conf: 0.7, why: "music playlist" };
      }
      onProgress?.(++doneN, pls.length);
      if (!verdict) { counts.skipped++; if (diag.length < 40) diag.push(`skip "${p.title}" (${items.length} items, ${channel || "no channel"})`); return; }
      const id = "pl:" + p.id;
      titles.push({ id, kind: verdict.kind, conf: verdict.conf, official: !!verdict.official, source: { type: "playlist", ytId: p.id, from: "mine" },
        title: p.title, ...detect.cleanTitle(p.title), channel, itemCount: items.length, totalSec: items.reduce((a, i) => a + i.sec, 0),
        art: { thumb: p.thumb || (items[0] ? YW.thumb(items[0].id) : ""), source: "youtube" }, addedAt: now, refreshedAt: now });
      await libdb.setItems(id, items);
      counts[verdict.kind]++;
    }, diag);

    // Long single videos from history: movies and one-video courses.
    let histAll = [];
    try {
      const hj = await YW.yt.call("browse", { browseId: "FEhistory" });
      histAll = YW.yt._parse.videos(hj);
      if (!histAll.length) diag.push(`history raw: ${JSON.stringify(hj).length} bytes, keys ${Object.keys(hj.contents || {}).join(",")}, renderers ${[...new Set((JSON.stringify(hj).match(/"[a-zA-Z]+(Renderer|ViewModel)"/g) || []))].slice(0, 12).join(" ")}`);
    } catch (e) { diag.push("history failed: " + e.message); }
    const hist = histAll.map((v) => ({ ...v, sec: toSec(v.duration) })).filter((v) => v.sec >= 70 * 60);
    diag.push(`history: ${histAll.length} videos, ${hist.length} over 70 min`);
    if (YW.cats && hist.length) await YW.cats.of(hist, 12);
    for (const v of hist) {
      const verdict = detect.classify({ type: "video", id: v.id, title: v.title, channel: v.channel, sec: v.sec, cat: v.cat });
      if (!verdict) { counts.skipped++; continue; }
      titles.push({ id: "v:" + v.id, kind: verdict.kind, conf: verdict.conf, official: !!verdict.official, source: { type: "video", ytId: v.id, from: "history" },
        title: v.title, ...detect.cleanTitle(v.title), channel: v.channel, itemCount: 1, totalSec: v.sec,
        art: { thumb: YW.thumb(v.id), source: "youtube" }, addedAt: now, refreshedAt: now });
      counts[verdict.kind]++;
    }

    // Keep addedAt from earlier runs.
    const old = new Map((await libdb.all("titles")).map((t) => [t.id, t]));
    titles.forEach((t) => { const o = old.get(t.id); if (o) t.addedAt = o.addedAt; });
    await libdb.putMany("titles", titles);
    await libdb.put("meta", { id: "ingest", at: now, counts, diag });
    return { ...counts, diag };
  }

  return { run, _parse: { playlists, contToken } };
})();
