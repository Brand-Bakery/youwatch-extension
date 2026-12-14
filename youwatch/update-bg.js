// "New version available" check for the build installed from GitHub or the website (the Web Store build updates itself
// and leaves this file out). Off until the person turns it on in Settings > General (settings.updateCheck).
// Once a day it reads the latest release tag of the public repo. Nothing about the person is sent; no cookies.
// Result: chrome.storage.local "updateInfo" { v, url, at } when a newer version exists, removed otherwise.
var YWU = (() => {
  const REPO = "Brand-Bakery/youwatch-extension";
  const API = `https://api.github.com/repos/${REPO}/releases/latest`;
  const PAGE = `https://github.com/${REPO}/releases`;
  const nums = (v) => String(v || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const newer = (a, b) => { const x = nums(a), y = nums(b); for (let i = 0; i < 4; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

  async function check() {
    try {
      const { settings } = await chrome.storage.local.get("settings");
      if (!settings || settings.updateCheck !== true) { await chrome.storage.local.remove("updateInfo"); return null; }
      const res = await fetch(API, { credentials: "omit", cache: "no-store", headers: { Accept: "application/vnd.github+json" } });
      if (!res.ok) return null; // no release yet or rate limited: stay quiet
      const j = await res.json();
      const tag = String(j.tag_name || "");
      if (!/^v?\d+(\.\d+){1,3}$/.test(tag) || j.draft || j.prerelease) return null;
      if (!newer(tag, chrome.runtime.getManifest().version)) { await chrome.storage.local.remove("updateInfo"); return null; }
      const url = typeof j.html_url === "string" && j.html_url.startsWith(PAGE + "/") ? j.html_url : PAGE;
      const info = { v: tag.replace(/^v/i, ""), url, at: Date.now() };
      await chrome.storage.local.set({ updateInfo: info });
      return info;
    } catch (e) { return null; } // offline or blocked: try again tomorrow
  }

  chrome.alarms.create("yw-update", { periodInMinutes: 1440, delayInMinutes: 5 });
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === "yw-update") check(); });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== "update-check" || sender.id !== chrome.runtime.id) return;
    check().then((info) => reply({ ok: true, info }));
    return true;
  });
  return { check, newer };
})();
