// Settings > Player rows for watch-page features. They live here, not in watch.js / moviesubs.js, because those two
// files load on watch pages only and Settings opens on the home page. Each feature reacts to the stored setting itself.
window.YW = window.YW || {};
(() => {
  YW.settingsRows = YW.settingsRows || {};
  const rows = (YW.settingsRows.player = YW.settingsRows.player || []);
  const report = (e, ctx) => YW.err?.report(e, { src: "settings", ctx });

  rows.push((el, settings) => {
    const on = !!(settings.look && settings.look.comments);
    el.insertAdjacentHTML("beforeend", `<div class="set-row"><div><b>Comments</b></div><div class="seg"><button class="${on ? "on" : ""}" data-yw-cmt="1">On</button><button class="${on ? "" : "on"}" data-yw-cmt="0">Off</button></div></div>`);
    el.querySelectorAll("[data-yw-cmt]").forEach((btn) => btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        await YW.store.update("settings", (st) => { st.look.comments = btn.dataset.ywCmt === "1"; });
        btn.parentNode.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === btn));
      } catch (err) { report(err, "comments"); }
    }));
  });

  const subsOn = (st) => !(st && st.movieSubs === false);
  rows.push((el, st) => {
    el.insertAdjacentHTML("beforeend", `<div class="set-row"><div><b>Movie subtitles</b></div><button class="toggle ${subsOn(st) ? "on" : ""}" data-msubs></button></div>`);
    const btn = el.querySelector("[data-msubs]");
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        const next = await YW.store.update("settings", (x) => { x.movieSubs = !subsOn(x); });
        btn.classList.toggle("on", subsOn(next));
      } catch (err) { report(err, "movie subtitles"); }
    });
  });
})();
