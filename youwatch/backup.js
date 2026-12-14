// The data folder page. Opens on first install, from Settings > Data folder, and as a tiny re-grant popup.
(() => {
  const q = new URLSearchParams(location.search);
  const V = document.getElementById("view");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const when = (t) => {
    if (!t) return "Not yet";
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "Just now";
    if (m < 60) return `${m} min ago`;
    if (m < 1440) return `${Math.round(m / 60)} h ago`;
    return new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  };
  const syncNow = (first) => chrome.runtime.sendMessage({ type: "sync-now", first });
  async function reloadYouTube() {
    try { (await chrome.tabs.query({ url: "https://www.youtube.com/*" })).forEach((t) => chrome.tabs.reload(t.id)); } catch (e) { /* fine */ }
  }

  // Re-grant popup: one pill, then it closes itself.
  if (q.has("grant")) {
    document.body.classList.add("grant");
    V.innerHTML = `<button class="primary" id="allow">Resume sync</button>`;
    V.querySelector("#allow").onclick = async () => {
      const dir = await YWB.getDir();
      if (dir && (await YWB.permission(dir, true)) === "granted") { const st = await syncNow(); if (st && st.pulled) await reloadYouTube(); window.close(); }
    };
    return;
  }

  async function pick() {
    let dir;
    try { dir = await showDirectoryPicker({ id: "youwatch", mode: "readwrite", startIn: "documents" }); }
    catch (e) { return; } // closed the picker
    if ((await YWB.permission(dir, true)) !== "granted") return render("Chrome didn't get permission to write there. Try again and click Allow.");
    await YWB.setDir(dir);
    V.dataset.mode = "busy";
    V.querySelector(".primary") && (V.querySelector(".primary").disabled = true);
    const st = await syncNow(true);
    if (st && st.pulled) await reloadYouTube();
    render(st && st.state === "ok" ? (st.pulled ? "Synced. Your data from the folder is merged in and your YouTube tabs reloaded." : "Synced.") : "");
  }

  async function render(msg) {
    V.dataset.mode = "main";
    const dir = await YWB.getDir();
    const { backupStatus: st = {} } = await chrome.storage.local.get("backupStatus");
    if (!dir) {
      V.innerHTML = `
        <h1>Keep your data safe</h1>
        <p class="lead">Pick a folder and YouWatch keeps your notes, paths, saves and moods in sync with it. Uninstalls and cache clears can't touch them.</p>
        <p class="note">Used YouWatch before? Pick that same folder and everything comes back on its own. A folder in iCloud Drive keeps your Macs in sync too.</p>
        <div class="actions">
          <button class="primary" id="pick">Choose folder</button>
          ${q.has("welcome") ? `<button class="link" id="skip">Not now</button>` : ""}
        </div>
        ${msg ? `<p class="note warn">${esc(msg)}</p>` : ""}`;
      V.querySelector("#pick").onclick = pick;
      const skip = V.querySelector("#skip"); if (skip) skip.onclick = () => window.close();
      return;
    }
    if ((await YWB.permission(dir, false)) !== "granted") {
      V.innerHTML = `
        <h1>Sync is paused</h1>
        <p class="lead">Chrome wants a fresh OK for <b>${esc(dir.name)}</b>. Choose "Allow on every visit" so it stops asking.</p>
        <div class="actions"><button class="primary" id="allow">Resume sync</button><button class="link" id="change">Choose a different folder</button></div>`;
      V.querySelector("#allow").onclick = async () => {
        if ((await YWB.permission(dir, true)) === "granted") { const s = await syncNow(); if (s && s.pulled) await reloadYouTube(); render("Syncing again."); }
      };
      V.querySelector("#change").onclick = pick;
      return;
    }
    const err = st.state === "error";
    V.innerHTML = `
      <h1>Your data folder</h1>
      <p class="lead">Changes sync both ways on their own: here a few seconds after you make them, and from the folder every few minutes. The last 7 days are kept in backups/.</p>
      <div class="facts">
        <div class="fact"><span>Folder</span><b>${esc(dir.name)}</b></div>
        <div class="fact"><span>Last sync</span><b class="${err ? "warn" : "ok"}">${err ? "Failed" : esc(when(st.synced))}</b></div>
        <div class="fact"><span>In sync</span><b>${[["note", st.notes], ["path", st.paths], ["save", st.saves], ["channel", st.channels]].map(([w, n]) => `${n || 0} ${w}${n === 1 ? "" : "s"}`).join(" · ")}</b></div>
      </div>
      ${err ? `<p class="note warn">${esc(st.error)}</p>` : ""}
      <div class="actions">
        <button class="glass" id="now">Sync now</button>
        <button class="link" id="change">Change folder</button>
        <button class="link" id="off">Disconnect</button>
      </div>
      ${msg ? `<p class="note">${esc(msg)}</p>` : ""}`;
    V.querySelector("#now").onclick = async (e) => {
      e.target.disabled = true;
      const s = await syncNow(); if (s && s.pulled) await reloadYouTube();
      render(s && s.state === "ok" ? "Synced." : "");
    };
    V.querySelector("#change").onclick = pick;
    V.querySelector("#off").onclick = async () => {
      if (!confirm("Stop syncing with this folder? The files already there stay.")) return;
      await YWB.clearDir(); await YWB.setStatus({ state: "none" }); render();
    };
  }

  render();
  chrome.storage.onChanged.addListener((ch) => { if (ch.backupStatus && V.dataset.mode === "main" && !V.querySelector("button:disabled")) render(); });
})();
