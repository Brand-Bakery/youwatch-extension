// Runs in the page's own world so YouWatch can use the YouTube player's API (speed, quality).
// It only answers requests posted by YouWatch's content script on this page.
(() => {
  // The channel avatar from YouTube's own page data. The owner row is hidden on a calm watch page, so its
  // lazy <img> never gets a src; the data behind it still has the URL.
  function ownerAvatar(vid) {
    const pick = (o) => { const t = o && o.thumbnail && o.thumbnail.thumbnails; return t && t.length ? t[t.length - 1].url : ""; };
    const el = document.querySelector("ytd-watch-metadata ytd-video-owner-renderer");
    for (const d of [el && el.data, el && el.polymerController && el.polymerController.data, el && el.__data && el.__data.data]) { const u = pick(d); if (u) return u; }
    try {
      const yi = window.ytInitialData;
      if (yi && yi.currentVideoEndpoint && yi.currentVideoEndpoint.watchEndpoint && yi.currentVideoEndpoint.watchEndpoint.videoId === vid) {
        const c = yi.contents.twoColumnWatchNextResults.results.results.contents;
        const s = c.find((x) => x.videoSecondaryInfoRenderer);
        return pick(s && s.videoSecondaryInfoRenderer.owner.videoOwnerRenderer);
      }
    } catch (e) { /* layout changed */ }
    return "";
  }
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d || typeof d.ywReq !== "string") return;
    const p = document.getElementById("movie_player");
    let res = null;
    try {
      if (d.ywReq === "info" && p) {
        res = { levels: p.getAvailableQualityLevels?.() || [], quality: p.getPlaybackQuality?.() || "auto",
                rate: p.getPlaybackRate?.() || 1, rates: p.getAvailablePlaybackRates?.() || [] };
      } else if (d.ywReq === "quality" && p) {
        if (d.v === "auto") p.setPlaybackQualityRange?.("auto");
        else { p.setPlaybackQualityRange?.(d.v, d.v); p.setPlaybackQuality?.(d.v); }
        res = { ok: true };
      } else if (d.ywReq === "details" && p) {
        const r = p.getPlayerResponse?.() || {}; const vd = r.videoDetails || {}; const mf = (r.microformat || {}).playerMicroformatRenderer || {};
        res = { id: vd.videoId, desc: vd.shortDescription || "", views: Number(vd.viewCount || 0), author: vd.author || "", channelId: vd.channelId || "",
                published: mf.publishDate || mf.uploadDate || "", category: mf.category || "", keywords: (vd.keywords || []).slice(0, 8), avatar: ownerAvatar(vd.videoId) };
      } else if (d.ywReq === "rate" && p) {
        p.setPlaybackRate?.(Number(d.v)); res = { ok: true };
      }
    } catch (err) { res = { error: String(err) }; }
    window.postMessage({ ywRes: d.id, res }, "*");
  });
})();
