// Folder sync, page side: the Settings > Data folder row, a "Resume sync" pill when Chrome pauses access,
// and a pull whenever a YouTube tab comes back into view.
window.YW = window.YW || {};
(() => {
  let host = null, pill = null, lastPull = 0;
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const ago = (t) => {
    if (!t) return "";
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  };
  const status = async () => (await chrome.storage.local.get("backupStatus")).backupStatus || { state: "none" };

  YW.dataFolderPaint = async (el) => {
    host = el || host;
    if (!host || !host.isConnected) return;
    const st = await status();
    const line = {
      none: "Not set up. Uninstalling YouWatch would erase your notes, paths and saves.",
      ok: `Syncing with ${esc(st.folder)}. Last sync ${ago(st.synced)}.`,
      permission: `Paused. Chrome needs your OK for ${esc(st.folder)}.`,
      error: `Last sync failed: ${esc(st.error)}`
    }[st.state] || "";
    const act = st.state === "permission" ? ["data-grant", "Resume sync"] : ["data-folder", st.state === "none" ? "Choose folder" : "Manage"];
    host.innerHTML = `<div><b>Data folder</b><span${st.state === "ok" ? "" : ' style="color:var(--warn)"'}>${line}</span></div>
      <button class="btn-glass" data-act="${act[0]}">${act[1]}</button>`;
    host.querySelector("button").onclick = (e) => { if (act[0] === "data-grant") { e.stopPropagation(); chrome.runtime.sendMessage({ type: "sync-grant" }); } };
  };

  // The pill: only when sync is paused, nothing else.
  async function paintPill() {
    const st = await status();
    if (st.state !== "permission") { if (pill) pill.remove(); pill = null; return; }
    if (pill && pill.isConnected) return;
    pill = document.createElement("div");
    pill.style.cssText = "position:fixed;right:24px;bottom:24px;z-index:2147483600";
    const sh = pill.attachShadow({ mode: "closed" });
    sh.innerHTML = `<style>
      button { all: initial; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 16px;
        border-radius: 999px; font: 500 13.5px "YW Geist", -apple-system, system-ui, sans-serif; color: #F5F5F7;
        background: rgba(40,38,36,.55); border: 1px solid rgba(255,255,255,.22); box-shadow: inset 0 1px 0 rgba(255,255,255,.25), 0 10px 30px rgba(0,0,0,.35);
        backdrop-filter: blur(30px) saturate(140%); -webkit-backdrop-filter: blur(30px) saturate(140%); }
      button:hover { background: rgba(60,58,56,.65); }
      i { width: 7px; height: 7px; border-radius: 50%; background: #E8A87C; }
    </style><button title="Chrome paused YouWatch's access to your data folder"><i></i>Resume sync</button>`;
    sh.querySelector("button").onclick = () => chrome.runtime.sendMessage({ type: "sync-grant" });
    document.documentElement.appendChild(pill);
  }

  chrome.storage.onChanged.addListener((ch) => { if (ch.backupStatus) { YW.dataFolderPaint(); paintPill(); } });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || Date.now() - lastPull < 60000 || (YW.alive && !YW.alive())) return;
    lastPull = Date.now();
    chrome.runtime.sendMessage({ type: "sync-now" }).catch(() => {});
  });
  paintPill();
})();
