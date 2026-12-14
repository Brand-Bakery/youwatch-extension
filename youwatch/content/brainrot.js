// Brain rot mode: the YouWatch UI over YouTube's own home feed, as YouTube orders it. No moods, topics, rules or rotation.
// Settings: settings.brainrot (bool), settings.rotShorts (false hides Shorts). app.js viewHome hands Home to YW.brainrot.home.
(function () {
  if (window.top !== window) return;
  window.YW = window.YW || {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const report = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "brainrot", ctx }); } catch (x) {} };
  const toSec = (d) => !d ? 0 : String(d).split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
  const MAX_PAGES = 15; // more pages load one at a time as you scroll, through the shared queue

  const on = (st) => !!(st && st.brainrot);
  const shortsOn = (st) => !st || st.rotShorts !== false;

  function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  function shortHTML(v) {
    return `<div class="short" data-act="play" data-id="${esc(v.id)}"><div class="sthumb">
      <img loading="lazy" src="${esc(v.thumb || YW.thumb(v.id))}" alt="">
      <div class="cap"><div class="c-title">${esc(v.title)}</div>${v.views ? `<div class="c-meta">${esc(v.views)}</div>` : ""}</div></div></div>`;
  }
  function shelfHTML(items) {
    const I = YW.icon;
    return `<div class="sec rot-shorts">${YW.app.secH("Shorts")}
      <button class="btn-glass round sh-nav prev" data-rot-sh="-1" title="Previous">${I("chevleft", 20)}</button>
      <button class="btn-glass round sh-nav next" data-rot-sh="1" title="Next">${I("chevright", 20)}</button>
      <div class="shorts">${items.map(shortHTML).join("")}</div></div>`;
  }

  let io = null;

  async function home(main, ctx) {
    const { secH, row, remember, savedSet, skeletonRow, frozen, lead } = YW.app;
    const st = ctx.settings;
    const showShorts = shortsOn(st);
    if (io) { io.disconnect(); io = null; }
    main.innerHTML = `
      <div class="page-h"><div><h1>Home</h1></div>${ctx.head || ""}</div>
      <div class="lead banner sk"></div>
      <div class="sec" id="s-going" hidden></div>
      <div class="rot-feed">${skeletonRow(9)}</div>
      <div class="rot-sent"></div>`;
    const feedEl = main.querySelector(".rot-feed");
    const saved = await savedSet();
    const seen = new Set();
    const keep = (b) => {
      const items = b.items.filter((v) => {
        if (seen.has(v.id)) return false;
        if (b.kind === "v" && !showShorts && v.duration && v.duration !== "LIVE" && toSec(v.duration) < 61) return false;
        return true;
      });
      items.forEach((v) => seen.add(v.id));
      return items;
    };
    const paint = (blocks) => {
      let html = "", run = [];
      const flush = () => { if (run.length) html += row(remember(run), saved, "rot-row"); run = []; };
      blocks.forEach((b) => {
        if (b.kind === "s") { if (!showShorts) return; const items = keep(b); if (!items.length) return; flush(); remember(items); html += shelfHTML(items); return; }
        run.push(...keep(b));
      });
      flush();
      return html;
    };

    let first;
    try {
      first = await frozen("rot", async () => { const r = await YW.yt.homeFeed(); if (!r.blocks.length) throw new Error("YouTube sent an empty home feed"); return r; });
    } catch (e) {
      report(e, "home");
      if (!ctx.alive()) return;
      lead([]);
      feedEl.innerHTML = `<div class="empty"><div><b>YouTube didn't answer.</b>${esc(e && e.message ? e.message : e)}</div></div>`;
      return;
    }
    if (!ctx.alive()) return;

    // Hero: 6 random picks from the top of the feed, then left out of the grid below.
    const top = first.blocks.filter((b) => b.kind === "v").flatMap((b) => b.items).filter((v) => !(v.progress > 0.03)).slice(0, 12);
    const hero = shuffle(top).slice(0, 6);
    hero.forEach((v) => seen.add(v.id));
    remember(hero);
    lead(hero);

    feedEl.innerHTML = paint(first.blocks);

    // Continue watching stays: it is YouWatch, and history is already cached for the day.
    frozen("history", YW.yt.history).then((h) => {
      if (!ctx.alive()) return;
      const going = h.filter((v) => v.progress > 0.03 && v.progress < 0.95);
      const el = main.querySelector("#s-going"); if (!el || !going.length) return;
      el.hidden = false; el.innerHTML = secH("Continue watching") + row(remember(going.slice(0, 6)), saved);
    }, (e) => report(e, "history"));

    // More of the feed as you scroll, one page at a time.
    let cont = first.cont, pages = 0, busy = false;
    const sent = main.querySelector(".rot-sent");
    if (!cont || !sent) return;
    io = new IntersectionObserver(async (ents) => {
      if (busy || !ents.some((x) => x.isIntersecting)) return;
      if (!ctx.alive() || !sent.isConnected) { io && io.disconnect(); return; }
      busy = true;
      const sk = document.createElement("div"); sk.innerHTML = skeletonRow(3); feedEl.appendChild(sk);
      try {
        const r = await YW.yt.homeMore(cont);
        sk.remove();
        if (!ctx.alive()) return;
        feedEl.insertAdjacentHTML("beforeend", paint(r.blocks));
        cont = r.cont; pages++;
      } catch (e) { sk.remove(); report(e, "more"); cont = ""; }
      busy = false;
      if (!cont || pages >= MAX_PAGES) { io && io.disconnect(); io = null; }
    }, { root: main, rootMargin: "0px 0px 900px 0px" });
    io.observe(sent);
  }

  // Shorts shelf arrows scroll by one screen.
  document.addEventListener("click", (e) => {
    const b = e.composedPath().find((n) => n && n.dataset && n.dataset.rotSh);
    if (!b) return;
    const box = b.parentElement && b.parentElement.querySelector(".shorts");
    if (box) box.scrollBy({ left: Number(b.dataset.rotSh) * box.clientWidth * 0.85, behavior: "smooth" });
  }, true);

  // Settings > General: Brain rot, and Shorts while it is on.
  YW.settingsRows = YW.settingsRows || {};
  (YW.settingsRows.general = YW.settingsRows.general || []).push((el, st) => {
    el.insertAdjacentHTML("beforeend", `
      <div class="set-row"><div><b>Brain rot</b></div><button class="toggle ${on(st) ? "on" : ""}" data-rot="mode"></button></div>
      <div class="set-row" data-rot-row="shorts" ${on(st) ? "" : "hidden"}><div><b>Shorts</b></div><button class="toggle ${shortsOn(st) ? "on" : ""}" data-rot="shorts"></button></div>`);
    el.querySelectorAll("[data-rot]").forEach((btn) => btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        const next = await YW.store.update("settings", (x) => {
          if (btn.dataset.rot === "mode") x.brainrot = !x.brainrot;
          else x.rotShorts = !shortsOn(x);
        });
        if (btn.dataset.rot === "mode") {
          btn.classList.toggle("on", on(next));
          const sr = el.querySelector('[data-rot-row="shorts"]'); if (sr) sr.hidden = !on(next);
          if (YW.app && YW.app.renderSide) YW.app.renderSide();
        } else btn.classList.toggle("on", shortsOn(next));
      } catch (err) { report(err, "toggle"); }
    }));
  });

  YW.brainrot = { on, shortsOn, home };
})();
