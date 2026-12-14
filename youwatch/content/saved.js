// Saved state from every place a video can be saved: YouWatch saves, YouTube's Watch later,
// and on the watch page your own playlists. All YouTube calls go through YW.yt's queue.
window.YW = window.YW || {};

YW.saved = (() => {
  const KEY = "ytSavedCache";            // chrome.storage.local { at, wl: [videoId] }
  const TTL = 10 * 60 * 1000;            // Watch later is read at most once per 10 minutes
  let mem = null, inflight = null;
  const where = new Map();               // videoId -> { at, p: Promise<string[] | null> }

  const report = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "saved", ctx }); } catch (x) {} };

  async function cache() {
    if (mem) return mem;
    try { mem = (await chrome.storage.local.get(KEY))[KEY] || { at: 0, wl: [] }; } catch (e) { mem = { at: 0, wl: [] }; }
    return mem;
  }
  function persist() { try { chrome.storage.local.set({ [KEY]: mem }); } catch (e) { report(e, "persist"); } }

  function refresh() {
    if (inflight) return inflight;
    if (!YW.yt || !YW.yt.signedIn()) return Promise.resolve(mem);
    inflight = YW.yt.watchLater()
      .then((list) => { mem = { at: Date.now(), wl: list.map((v) => v.id) }; persist(); return mem; })
      .catch((e) => { report(e, "watchLater"); mem = { at: Date.now(), wl: (mem && mem.wl) || [] }; return mem; }) // wait a full TTL before trying again
      .finally(() => { inflight = null; });
    return inflight;
  }

  async function wl() {
    const c = await cache();
    if (Date.now() - c.at < TTL) return c.wl;
    const p = refresh();
    if (c.at) return c.wl; // stale is fine; the next render picks up the fresh list
    return Promise.race([p.then((m) => (m ? m.wl : [])), new Promise((ok) => setTimeout(() => ok(c.wl), 2500))]);
  }

  // Set of saved video ids for cards.
  async function ids() {
    const [saves, w] = await Promise.all([YW.store.get("saves").catch(() => []), wl().catch(() => [])]);
    const s = new Set(w);
    (saves || []).forEach((x) => x && x.v && s.add(x.v.id));
    return s;
  }

  // Names of YouTube playlists (Watch later included) holding this video. One call per video, cached 5 min.
  // Resolves null when YouTube's answer can't be read.
  function playlists(id) {
    const hit = where.get(id);
    if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.p;
    const p = (async () => {
      if (!id || !YW.yt || !YW.yt.signedIn()) return null;
      const json = await YW.yt.call("playlist/get_add_to_playlist", { videoIds: [id], excludeWatchLater: false });
      const out = []; let seen = 0;
      (function walk(o, d) {
        if (!o || typeof o !== "object" || d > 30) return;
        if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
        const r = o.playlistAddToOptionRenderer;
        if (r) {
          seen++;
          if (r.containsSelectedVideos === "ALL") out.push({ id: r.playlistId, name: (r.title && (r.title.simpleText || (r.title.runs || []).map((x) => x.text).join(""))) || "" });
          return;
        }
        for (const k in o) walk(o[k], d + 1);
      })(json, 0);
      if (!seen) return null;
      // Keep the Watch later cache honest for this video.
      const c = await cache(), inWL = out.some((x) => x.id === "WL"), had = c.wl.includes(id);
      if (inWL !== had) { mem = { at: c.at, wl: inWL ? [id, ...c.wl] : c.wl.filter((x) => x !== id) }; persist(); }
      return out.map((x) => x.name || (x.id === "WL" ? "Watch later" : "Playlist"));
    })().catch((e) => { report(e, "get_add_to_playlist"); return null; });
    where.set(id, { at: Date.now(), p });
    return p;
  }

  return { ids, playlists, refresh };
})();
