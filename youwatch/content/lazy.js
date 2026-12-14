// Watch-page scripts (the manifest group limited to /watch) load with the page on a watch URL. When YouTube moves to a
// video without a page load (from its own home, history, a playlist), the service worker adds them to this tab.
// If that fails, one real page load brings them in through the manifest.
(() => {
  if (window.top !== window) return;
  let asked = false;
  const need = () => location.pathname === "/watch" && !(window.YW && YW.watch);
  function check() {
    if (asked || !need()) return;
    asked = true;
    const fallback = () => { if (need()) location.reload(); };
    try {
      chrome.runtime.sendMessage({ type: "load-watch" }, (r) => {
        void chrome.runtime.lastError;
        if (!r || !r.ok) fallback();
      });
    } catch (e) { fallback(); }
  }
  document.addEventListener("yt-navigate-finish", check);
  window.addEventListener("popstate", () => setTimeout(check, 0));
  check();
})();
