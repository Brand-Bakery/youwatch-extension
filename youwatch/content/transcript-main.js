// Runs in the page's own world. YouTube now rejects transcript requests that don't come from its own code,
// so YouWatch lets YouTube fetch the transcript and only reads the answer as it passes through fetch.
// Segments are posted to the YouWatch content script (content/transcript.js) as { ywTx: { vid, segs: [[sec, text]] } }.
(() => {
  if (window.__ywTxHook) return;
  window.__ywTxHook = true;
  const text = (o) => {
    if (!o) return "";
    if (typeof o === "string") return o;
    if (o.simpleText) return o.simpleText;
    if (o.content) return o.content;
    if (Array.isArray(o.runs)) return o.runs.map((r) => r.text || "").join("");
    return "";
  };
  // Walks any transcript-shaped JSON and keeps every object that has a start time and a line of text.
  function segments(json) {
    const out = new Map();
    const stack = [json];
    let guard = 0;
    while (stack.length && guard++ < 400000) {
      const o = stack.pop();
      if (!o || typeof o !== "object") continue;
      if (o.startMs !== undefined && (o.snippet || o.text)) {
        const t = Number(o.startMs) / 1000;
        const s = text(o.snippet || o.text).replace(/\s+/g, " ").trim();
        if (s && Number.isFinite(t) && !out.has(t)) out.set(t, s);
        continue;
      }
      for (const k in o) if (o[k] && typeof o[k] === "object") stack.push(o[k]);
    }
    return [...out.entries()].sort((a, b) => a[0] - b[0]);
  }
  const vid = () => new URLSearchParams(location.search).get("v");
  function inspect(url, body) {
    if (!body || body.indexOf("startMs") === -1 || !/transcript/i.test(body)) return;
    try {
      const segs = segments(JSON.parse(body));
      if (segs.length) window.postMessage({ ywTx: { vid: vid(), segs, from: url.split("?")[0].split("/").pop() } }, "*");
    } catch (e) { /* not JSON */ }
  }
  // Only YouTube's own transcript call is read. Browse, next, search and guide replies are never copied.
  const watch = (url) => typeof url === "string" && url.indexOf("/youtubei/v1/get_transcript") !== -1;

  const of = window.fetch;
  window.fetch = function (input, init) {
    const p = of.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (watch(url)) p.then((r) => r.clone().text().then((b) => inspect(url, b))).catch(() => {});
    } catch (e) { /* never break YouTube's own requests */ }
    return p;
  };
  const oo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    try { if (watch(String(url))) this.addEventListener("load", () => { try { inspect(String(url), this.responseText); } catch (e) {} }); } catch (e) {}
    return oo.apply(this, arguments);
  };
})();
