// Settings > General rows for the update check (see update-bg.js). Not part of the Web Store build.
window.YW = window.YW || {};
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const REL = "https://github.com/Brand-Bakery/youwatch-extension/releases";
  YW.settingsRows = YW.settingsRows || {};
  (YW.settingsRows.general = YW.settingsRows.general || []).push((el, settings) => {
    el.insertAdjacentHTML("beforeend", `<div class="set-row" data-yw-upd><div><b>Check for updates</b><span data-u="v"></span></div><button class="toggle ${settings.updateCheck === true ? "on" : ""}" data-u="t" aria-label="Check for updates" aria-pressed="${settings.updateCheck === true}"></button></div>`);
    const row = el.querySelector("[data-yw-upd]"), tog = row.querySelector('[data-u="t"]'), v = row.querySelector('[data-u="v"]');
    const paint = (info) => {
      if (!row.isConnected) return;
      const ok = info && typeof info.url === "string" && (info.url === REL || info.url.startsWith(REL + "/"));
      v.innerHTML = ok ? `<a href="${esc(info.url)}" target="_blank" rel="noopener" style="color:inherit">Version ${esc(info.v)}</a>` : "";
    };
    try { chrome.storage.local.get("updateInfo").then((r) => paint(r.updateInfo)); } catch (e) { /* extension reloaded */ }
    tog.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      try {
        const st = await YW.store.update("settings", (x) => { x.updateCheck = x.updateCheck !== true; });
        const on = st.updateCheck === true;
        tog.classList.toggle("on", on); tog.setAttribute("aria-pressed", String(on));
        const r = await chrome.runtime.sendMessage({ type: "update-check" });
        paint(on && r ? r.info : null);
      } catch (e) { YW.err?.report(e, { src: "update", ctx: "toggle" }); }
    });
  });
})();
