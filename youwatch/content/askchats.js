// Saves questions asked in YouTube's own Ask panel (PAyouchat) to chrome.storage.local "askHistory",
// the same key the transcript drawer's Ask tab writes. The Dashboard's Chats view reads it.
// Passive only: it reads the panel YouTube already rendered and never opens, types into or sends anything.
// While the drawer borrows the panel (html.yw-ask-busy), the drawer saves the answer itself.
(() => {
  if (window.top !== window || window.__ywAskChats) return;
  window.__ywAskChats = true;
  window.YW = window.YW || {};
  const KEY = "askHistory", CAP = 200;
  const rep = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "askchats", ctx }); } catch (x) {} };
  const SEL = 'ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"]';
  const vidNow = () => (location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") || "" : "");
  const clean = (s) => String(s || "").replace(/\s+\n/g, "\n").trim();
  const NOT_Q = /^(close|send|copy|more actions|thumbs up|thumbs down|ask|summari[sz]e the video)$/i;

  let panel = null, mo = null, readT = 0, typed = "";
  const last = new Map(); // answer node -> text at the previous read; saved once it stops changing
  const saved = new WeakSet();

  function meta() {
    const h1 = document.querySelector("ytd-watch-metadata h1 yt-formatted-string, ytd-watch-metadata h1");
    const a = document.querySelector("ytd-watch-metadata #owner #channel-name a, ytd-video-owner-renderer #channel-name a");
    return { title: (h1 && h1.textContent.trim()) || document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*-\s*YouTube$/, ""),
      channel: a ? a.textContent.trim() : "", chHref: a ? a.getAttribute("href") || "" : "" };
  }

  // Each turn is a you-chat-item-view-model. A turn with a markdown-div is YouTube's answer; the plain turn before
  // it is the question. If YouTube draws the question elsewhere, the text typed into its box stands in.
  function pairs() {
    const out = [];
    let q = "";
    for (const t of panel.querySelectorAll("you-chat-item-view-model")) {
      const md = t.querySelector("markdown-div");
      if (!md) {
        const s = clean([...t.childNodes].map((n) => (n.nodeType === 1 && n.tagName === "BUTTON" ? "" : n.innerText || n.textContent || "")).join(" "));
        if (s && !NOT_Q.test(s) && s.length < 2000) q = s;
        continue;
      }
      out.push({ node: md, q, a: clean(md.innerText) });
      q = "";
    }
    const end = out[out.length - 1];
    if (end && !end.q) end.q = typed; // only the newest answer can belong to what was just typed
    return out;
  }

  async function read() {
    readT = 0;
    try {
      if (!panel || !panel.isConnected || document.documentElement.classList.contains("yw-ask-busy")) return;
      const vid = vidNow(); if (!vid) return;
      const ready = [];
      let moving = false;
      for (const p of pairs()) {
        if (saved.has(p.node) || !p.q || p.a.length < 20) continue;
        if (last.get(p.node) !== p.a) { last.set(p.node, p.a); moving = true; continue; }
        ready.push(p);
      }
      if (moving) schedule(1500);
      if (!ready.length) return;
      const m = meta();
      await YW.store.update(KEY, (all) => {
        all = all || {};
        const cur = all[vid] || { title: m.title, items: [] };
        for (const p of ready) {
          saved.add(p.node); last.delete(p.node);
          const head = p.a.slice(0, 80);
          if (cur.items.some((x) => x.q === p.q && String(x.a).slice(0, 80) === head)) continue; // already saved (drawer or an earlier read)
          cur.items.push({ q: p.q, a: p.a, at: Date.now(), src: "yt" });
        }
        cur.items = cur.items.slice(-CAP);
        cur.title = m.title || cur.title; if (m.channel) cur.channel = m.channel; if (m.chHref) cur.chHref = m.chHref;
        cur.updated = Date.now();
        all[vid] = cur;
        return all;
      });
      typed = "";
    } catch (e) { rep(e, "read"); }
  }
  const schedule = (ms = 1200) => { clearTimeout(readT); readT = setTimeout(read, ms); };

  // The question as typed, taken when the person sends it (Enter or Send) from YouTube's own box.
  function onSend(e) {
    try {
      if (!panel || !e.isTrusted) return;
      const path = e.composedPath();
      if (!path.includes(panel)) return;
      if (e.type === "keydown" && !(e.key === "Enter" && !e.shiftKey)) return;
      if (e.type === "click" && !path.some((n) => n.tagName === "BUTTON" && /send/i.test(n.getAttribute("aria-label") || ""))) return;
      const ta = panel.querySelector("textarea");
      if (ta && ta.value.trim()) typed = ta.value.trim();
      else if (e.type === "click") { const b = path.find((n) => n.tagName === "BUTTON"); const s = b && b.textContent.trim(); if (s && !b.getAttribute("aria-label")) typed = s; }
    } catch (x) { rep(x, "send"); }
  }
  // Suggestion chips have no label: the chip text is the question.
  function onChip(e) {
    try {
      if (!panel || !e.isTrusted) return;
      const path = e.composedPath(); if (!path.includes(panel)) return;
      const b = path.find((n) => n.tagName === "BUTTON");
      const s = b && !b.getAttribute("aria-label") && b.textContent.trim();
      if (s && s.length < 200) typed = s;
    } catch (x) { rep(x, "chip"); }
  }

  function attach() {
    const p = document.querySelector(SEL);
    if (p === panel) return;
    if (mo) { mo.disconnect(); mo = null; }
    panel = p; last.clear();
    if (!p) return;
    mo = new MutationObserver(() => schedule());
    mo.observe(p, { childList: true, subtree: true, characterData: true });
  }
  let tries = 0;
  function seek() {
    attach();
    if (!panel && vidNow() && tries++ < 4) setTimeout(seek, 2500);
  }
  // Dashboard > Chats > Continue opens /watch?v=..&ywask=1: the transcript drawer opens on its Ask tab with the saved
  // thread. Nothing is sent to YouTube until the person asks.
  function cont() {
    try {
      const qs = new URLSearchParams(location.search);
      if (location.pathname !== "/watch" || !qs.has("ywask")) return;
      qs.delete("ywask");
      history.replaceState(history.state, "", "/watch?" + qs.toString() + location.hash);
      let n = 0;
      (function go() {
        if (YW.transcript && YW.transcript.ask && document.querySelector("ytd-watch-metadata h1")) { YW.transcript.ask(); return; }
        if (n++ < 20) setTimeout(go, 500);
      })();
    } catch (e) { rep(e, "continue"); }
  }
  try {
    cont();
    document.addEventListener("yt-navigate-finish", cont);
    document.addEventListener("keydown", onSend, true);
    document.addEventListener("click", (e) => { onSend(e); onChip(e); }, true);
    document.addEventListener("yt-navigate-finish", () => { typed = ""; tries = 0; panel = null; if (mo) { mo.disconnect(); mo = null; } seek(); });
    if (vidNow()) seek();
  } catch (e) { rep(e, "init"); }
})();
