// Runs in the page's own world. Reads the caption track the YouTube player itself downloads when CC is on
// (/api/timedtext) and hands it to content/moviesubs.js. YouWatch never asks YouTube for captions on its own.
// Posts { ywMs: { vid, lang, tlang, kind, body } }. A { ywMsReq: vid } message replays the last track.
(() => {
  if (window.__ywMsHook) return;
  window.__ywMsHook = true;
  const last = new Map(); // vid -> payload, last 3 videos only
  const isTrack = (url) => typeof url === "string" && url.indexOf("/api/timedtext") !== -1;
  function take(url, body) {
    if (!body || body.length < 20) return;
    let q;
    try { q = new URL(url, location.href).searchParams; } catch (e) { return; }
    const vid = q.get("v");
    if (!vid) return;
    const msg = { vid, lang: q.get("lang") || "", tlang: q.get("tlang") || "", kind: q.get("kind") || "", body };
    last.delete(vid); last.set(vid, msg);
    while (last.size > 3) last.delete(last.keys().next().value);
    window.postMessage({ ywMs: msg }, location.origin);
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data.ywMsReq !== "string") return;
    const m = last.get(e.data.ywMsReq);
    if (m) window.postMessage({ ywMs: m }, location.origin);
  });

  const of = window.fetch;
  window.fetch = function (input, init) {
    const p = of.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (isTrack(url)) p.then((r) => { if (r.ok) r.clone().text().then((b) => take(url, b)).catch(() => {}); }).catch(() => {});
    } catch (e) { /* never break YouTube's own requests */ }
    return p;
  };
  const oo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    try {
      const u = String(url);
      if (isTrack(u)) this.addEventListener("load", () => {
        try {
          if (this.status !== 200) return;
          const t = this.responseType;
          if (t === "" || t === "text") take(u, this.responseText);
          else if (t === "arraybuffer" && this.response) take(u, new TextDecoder().decode(this.response));
          else if (t === "json" && this.response) take(u, JSON.stringify(this.response));
        } catch (e) {}
      });
    } catch (e) {}
    return oo.apply(this, arguments);
  };
})();
