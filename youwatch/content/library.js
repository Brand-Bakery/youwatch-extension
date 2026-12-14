// Shelves view (?yw=shelves): free full movies and web series on YouTube (library-free.js) + your YouTube, then Music and Courses.

window.YW = window.YW || {};

YW.shelves = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const KINDS = [["movie", "Movies"], ["series", "Web series"], ["album", "Music"], ["course", "Courses"]];
  const hm = (s) => s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.round(s / 60)}m`;

  const CSS = `
    .yws-shelf { display: flex; flex-direction: column; gap: 18px; }
    .yws-shelf h2 { font-size: 13px; font-weight: 600; letter-spacing: 1.6px; text-transform: uppercase; color: var(--text); }
    .yws-row { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 28px 22px; padding: 4px 0 0; }
    @media (max-width: 1100px) { .yws-row { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    @media (max-width: 820px) { .yws-row { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    .yws-row::-webkit-scrollbar { display: none; }
    .yws-card { min-width: 0; display: flex; flex-direction: column; gap: 10px; cursor: pointer; }
    .yws-art { position: relative; aspect-ratio: 2 / 3; border-radius: 14px; overflow: hidden; background: rgba(255,255,255,.06);
      box-shadow: 0 1px 0 rgba(255,255,255,.08) inset, 0 12px 28px rgba(0,0,0,.35); transition: transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .35s; }
    .yws-card.square .yws-art { aspect-ratio: 1 / 1; }
    .yws-card.wide .yws-art { aspect-ratio: 16 / 9; }
    .yws-card:hover .yws-art { transform: translateY(-4px) scale(1.03); box-shadow: 0 1px 0 rgba(255,255,255,.12) inset, 0 22px 44px rgba(0,0,0,.5); }
    .yws-art img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .yws-type img { filter: blur(18px) brightness(.45) saturate(1.2); transform: scale(1.3); }
    .yws-type span { position: absolute; left: 14px; right: 14px; bottom: 16px; font-family: "YW Anton", Impact, sans-serif; text-transform: uppercase;
      font-size: 26px; line-height: .98; letter-spacing: .4px; color: #fff; text-wrap: balance; display: -webkit-box; -webkit-line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
    .yws-card.wide .yws-type span { font-size: 30px; }
    .yws-t { font-size: 14px; font-weight: 500; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .yws-m { font-size: 12.5px; color: var(--dim); margin-top: -6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .yws-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .yws-tools { display: flex; gap: 10px; align-items: center; }
    .yws-status { font-size: 13px; color: var(--dim); }
    .yws-wrap { position: relative; }
    .yws-arrow { position: absolute; top: calc(50% - 40px); width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; z-index: 2;
      background: rgba(30,30,32,.55); backdrop-filter: blur(20px) saturate(1.6); -webkit-backdrop-filter: blur(20px) saturate(1.6);
      border: 1px solid rgba(255,255,255,.14); color: #fff; cursor: pointer; opacity: 0; transition: opacity .2s, transform .2s; }
    .yws-arrow.l { left: -22px; } .yws-arrow.r { right: -22px; }
    .yws-wrap:hover .yws-arrow:not([hidden]) { opacity: 1; }
    .yws-arrow:hover { transform: scale(1.08); background: rgba(60,60,64,.7); }
    .yws-arrow[hidden] { display: none; }
    .yws-group { display: flex; flex-direction: column; gap: 40px; }
    .yws-group > h1 { font-size: 28px; font-weight: 600; letter-spacing: -.6px; }
    .yws-card.busy { opacity: .5; pointer-events: none; }
    .yws-badge { position: absolute; top: 10px; left: 10px; height: 22px; padding: 0 9px; border-radius: 11px; font-size: 11px; font-weight: 600; letter-spacing: .3px;
      display: flex; align-items: center; color: #fff; background: rgba(20,20,22,.55); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); border: 1px solid rgba(255,255,255,.16); }
  `;

  function card(t) {
    const shape = t.kind === "album" ? "square" : "wide";
    const act = t.source.type === "video" ? `data-act="play" data-id="${esc(t.source.ytId)}"` : `data-shelves-list="${esc(t.source.ytId)}"`;
    const name = t.name || t.title;
    const art = `<div class="yws-art"><img loading="lazy" src="${esc(t.art.thumb)}" alt="" data-shelves-img></div>`;
    const len = t.kind === "series" || t.kind === "course" ? (t.itemCount > 1 ? t.itemCount + (t.kind === "series" ? " episodes" : " lessons") : "") : t.kind === "movie" ? (t.totalSec ? hm(t.totalSec) : "") : "";
    const meta = [t.year, len, t.channel].filter(Boolean).join("  ·  ");
    return `<div class="yws-card ${shape}" ${act}>${art}<div class="yws-t">${esc(name)}</div><div class="yws-m">${esc(meta)}</div></div>`;
  }

  const ARROW = (d) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${d === "l" ? "M15 18l-6-6 6-6" : "M9 6l6 6-6 6"}"/></svg>`;
  const shelf = (label, list) => list.length ? `<div class="yws-shelf"><h2>${esc(label)}</h2><div class="yws-row">${list.slice(0, 60).map(card).join("")}</div></div>` : "";
  const byFit = (a, b) => ((b.fit ?? b.conf) - (a.fit ?? a.conf));

  const byRank = (a, b) => ((b.fit || 0) - (a.fit || 0)) || ((b.views || 0) - (a.views || 0));

  async function render(main, auto = true) {
    if (!(await YW.libdb.get("meta", "tmdbGone"))) { await YW.free.dropTmdb().catch((e) => YW.err?.report(e, { src: "shelves", ctx: "drop tmdb" })); await YW.libdb.put("meta", { id: "tmdbGone", at: Date.now() }); }
    const meta = await YW.libdb.get("meta", "free");
    const all = (await YW.libdb.all("titles")).filter((t) => !t.source.unavailable && t.source.type !== "tmdb");
    const mine = all.filter((t) => t.source.from !== "free");
    const free = all.filter((t) => t.source.from === "free");
    const seen = new Set();
    const uniq = (list) => list.filter((t) => { const k = t.kind + ":" + t.source.ytId; if (seen.has(k)) return false; seen.add(k); return true; });
    const group = (kind, label, freeLabel) => {
      const html = shelf(freeLabel, uniq(free.filter((t) => t.kind === kind).sort(byRank)))
        + shelf("From your YouTube", uniq(mine.filter((t) => t.kind === kind).sort(byFit)));
      return html ? `<div class="yws-group"><h1>${esc(label)}</h1>${html}</div>` : "";
    };
    const music = mine.filter((t) => t.kind === "album").sort(byFit);
    const courses = mine.filter((t) => t.kind === "course").sort(byFit);
    const body = group("movie", "Movies", "Free movies") + group("series", "Web series", "Free web series")
      + (music.length ? `<div class="yws-group"><h1>Music</h1>${shelf("Albums", music)}</div>` : "")
      + (courses.length ? `<div class="yws-group"><h1>Courses</h1>${shelf("Courses", courses)}</div>` : "");
    main.innerHTML = `<style>${CSS}</style>
      <div class="yws-head"><div class="page-h" style="flex:1"><div><h1>Shelves</h1></div></div>
        <div class="yws-tools"><span class="yws-status" data-shelves="status"></span>
          <button class="btn-white" data-shelves="scan">${meta ? "Rescan" : "Scan"}</button></div></div>
      ${body || `<div class="empty" style="padding:40px 36px"><div><b>Nothing here yet</b></div></div>`}`;
    // hq720 is missing on some old uploads; fall back to hqdefault.
    main.querySelectorAll("img[data-shelves-img]").forEach((img) => { img.onerror = () => { img.onerror = null; img.src = img.src.replace(/\/(hq720|maxresdefault)\.jpg/, "/hqdefault.jpg"); }; });

    // Row arrows: page by most of a row's width, hide at the ends.
    main.querySelectorAll(".yws-wrap").forEach((w) => {
      const row = w.querySelector(".yws-row"), l = w.querySelector(".l"), r = w.querySelector(".r");
      const sync = () => { l.hidden = row.scrollLeft < 8; r.hidden = row.scrollLeft + row.clientWidth >= row.scrollWidth - 8; };
      row.addEventListener("scroll", sync, { passive: true }); requestAnimationFrame(sync);
      w.querySelectorAll("[data-shelves-scroll]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); row.scrollBy({ left: Number(b.dataset.shelvesScroll) * row.clientWidth * 0.85, behavior: "smooth" }); }; });
    });
    main.querySelector('[data-shelves="scan"]').onclick = async (e) => {
      const btn = e.currentTarget; const st = main.querySelector('[data-shelves="status"]');
      btn.disabled = true;
      try {
        const c = await YW.ingest.run({ onProgress: (i, n) => { st.textContent = `Playlists ${i}/${n}`; } });
        st.textContent = "Taste";
        const profile = await YW.taste.refresh();
        const free = await YW.free.run({ onProgress: (i, n) => { st.textContent = `Free titles ${i}/${n}`; } }).catch((e) => { YW.err?.report(e, { src: "shelves", ctx: "free scan" }); return { err: e.message }; });
        const fresh = await YW.discover.run({ onProgress: (i, n) => { st.textContent = `Searching ${i}/${n}`; } });
        const all = await YW.libdb.all("titles");
        all.forEach((t) => { t.fit = YW.taste.score(t, profile); });
        await YW.libdb.putMany("titles", all);
        console.debug("[YouWatch] shelves scan", { mine: c, free, discovered: fresh });
        st.textContent = "";
        render(main, false);
      } catch (err) { YW.err?.report(err, { src: "shelves", ctx: "scan" }); st.textContent = "Scan failed: " + err.message; btn.disabled = false; }
    };
    if (auto && !meta) main.querySelector('[data-shelves="scan"]').click(); // first open: one scan, then only on Rescan
    main.querySelectorAll("[data-shelves-list]").forEach((el) => {
      el.onclick = (e) => { e.stopPropagation(); location.href = "/playlist?list=" + encodeURIComponent(el.dataset.shelvesList); };
    });
  }

  return { render };
})();
