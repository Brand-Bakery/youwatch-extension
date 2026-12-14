// Runs at document_start, before YouTube paints anything.
(function () {
  const html = document.documentElement;

  // YouWatch is dark only for now. The page attribute is enough; YouTube's own cookies are left alone.
  const forceDark = () => { if (!html.hasAttribute("dark")) html.setAttribute("dark", ""); html.style.colorScheme = "dark"; };
  forceDark();
  new MutationObserver(forceDark).observe(html, { attributes: true, attributeFilter: ["dark"] });

  // Shorts open as a normal video. No swipe feed.
  if (location.pathname.startsWith("/shorts/")) {
    const id = location.pathname.split("/")[2];
    if (id) { location.replace("/watch?v=" + id); return; }
  }

  // Extension files reach the page as blob: URLs made from bytes the service worker reads. youtube.com loading a
  // chrome-extension:// URL itself logs "Unsafe attempt to load URL" in chrome://extensions, even for web accessible files.
  // YW.asset(path) -> Promise<Blob>, YW.assetURL(path) -> Promise<blob: URL>. Both cached per page.
  window.YW = window.YW || {};
  const blobs = {}, urls = {};
  const ask = (path) => new Promise((res) => {
    try { chrome.runtime.sendMessage({ type: "asset", path }, (r) => { void chrome.runtime.lastError; res(r && r.ok ? r : null); }); } catch (e) { res(null); }
  });
  YW.asset = (path) => blobs[path] || (blobs[path] = (async () => {
    for (let i = 0; i < 3; i++) {
      const r = await ask(path);
      if (r) { const bin = atob(r.b64), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); return new Blob([u], { type: r.mime }); }
      await new Promise((ok) => setTimeout(ok, 300 * (i + 1))); // service worker still waking up
    }
    delete blobs[path];
    throw new Error("Couldn't load " + path);
  })());
  YW.assetURL = (path) => urls[path] || (urls[path] = YW.asset(path).then((b) => URL.createObjectURL(b), (e) => { delete urls[path]; throw e; }));

  // Backdrop motion was removed on Nov 3 by user decision; these no-op stubs keep other scripts working.
  YW.bgHold = () => {}; YW.bgVideo = () => {}; YW.motionOn = () => false;

  let bgWant = "";
  const setBg = (name) => {
    bgWant = name;
    if (name === "plain") return html.style.setProperty("--yw-bg", "none");
    YW.assetURL("img/" + name + ".jpg").then((u) => { if (bgWant === name) html.style.setProperty("--yw-bg", `url("${u}")`); }, () => {});
  };

  // YouWatch takes over the home page and search results. Hide YouTube's version right away.
  // "Open YouTube" from the account menu: this tab shows stock YouTube until a YouWatch link (?yw=...) is opened.
  const ywParam = new URLSearchParams(location.search).get("yw");
  try { if (ywParam === "off") sessionStorage.setItem("ywOff", "1"); else if (ywParam) sessionStorage.removeItem("ywOff"); } catch (e) {}
  const off = () => { try { return sessionStorage.getItem("ywOff") === "1"; } catch (e) { return false; } };
  const CHAN = /^\/(@[^/]+|channel\/UC[\w-]{20,}|c\/[^/]+|user\/[^/]+)(?:\/(featured|videos|playlists|posts|community|search|about|streams|shorts|releases|podcasts|courses|store|membership))?\/?$/;
  const isChan = (p) => { try { return CHAN.test(decodeURI(p || "")); } catch (e) { return false; } };
  const takeover = (p) => !off() && (p === "/" || p === "/results" || isChan(p));
  if (takeover(location.pathname)) html.classList.add("yw-takeover");
  if (location.pathname === "/watch") html.classList.add("yw-calm");
  chrome.storage.local.get(["settings", "session", "lastMood"], ({ settings, session, lastMood }) => {
    if (settings && settings.redirectHome === false && !isChan(location.pathname)) html.classList.remove("yw-takeover");
    const look = (settings && settings.look) || { backdrop: "mood" };
    const mood = (session && session.mood) || lastMood || "learn";
    const byMood = { lofi: "rain", chill: "night", mindful: "rain", code: "night", podcasts: "night", docs: "night", music: "night", gaming: "night", sleep: "night" };
    const name = look.backdrop && look.backdrop !== "mood" ? look.backdrop : byMood[mood] || "room";
    setBg(name);
    if (location.pathname === "/watch" && look.cinema) html.classList.add("yw-cinema");
    // Zen mode (zen.js): hide the page before it paints. Never on a watch page. Safety net if zen.js never mounts.
    if (settings && settings.zen && location.pathname !== "/watch") {
      html.classList.add("yw-zen");
      setTimeout(() => { if (!document.getElementById("yw-zen")) html.classList.remove("yw-zen"); }, 10000);
    }
    chrome.storage.onChanged.addListener((ch) => {
      if (!ch.settings || !ch.settings.newValue) return;
      const nl = ch.settings.newValue.look || {}, ol = (ch.settings.oldValue && ch.settings.oldValue.look) || {};
      if (nl.backdrop === ol.backdrop && nl.motion === ol.motion) return;
      const n = nl.backdrop && nl.backdrop !== "mood" ? nl.backdrop : byMood[mood] || "room";
      setBg(n);
    });
  });

  // YouTube navigates in-page. Pages YouWatch replaces need a real load, Shorts become videos.
  document.addEventListener("yt-navigate-start", (e) => {
    const url = (e.detail && e.detail.url) || "";
    const path = url.split("?")[0];
    if (path.startsWith("/shorts/")) { e.stopImmediatePropagation(); location.href = "/watch?v=" + path.split("/")[2]; return; }
    if (takeover(path)) {
      try {
        chrome.storage.local.get("settings", ({ settings }) => {
          if (!settings || settings.redirectHome !== false || isChan(path)) location.href = url;
        });
      } catch (e) { location.href = url; } // extension was reloaded: a real load picks up the new version
    }
  }, true);
})();
