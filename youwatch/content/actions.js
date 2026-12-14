// The built-in YouWatch actions, registered into YW.commands. Default keys avoid YouTube's player keys.
(() => {
  const C = YW.commands;
  const { store } = YW;
  const onTakeover = () => location.pathname === "/" && !!document.getElementById("youwatch-root");
  const onWatch = () => location.pathname === "/watch";

  // Go to a YouWatch view. In-page when the takeover is mounted, a real load from anywhere else.
  function nav(view, extra = {}) {
    const q = new URLSearchParams({ yw: view, ...extra }).toString();
    if (onTakeover() && YW.app && YW.app.go) return YW.app.go(view, extra);
    if (onTakeover()) { history.pushState({}, "", "/?" + q); window.dispatchEvent(new PopStateEvent("popstate")); return; }
    location.href = "/?" + q;
  }
  const open = (url, tab) => (tab ? window.open(url, "_blank", "noopener") : (location.href = url));
  const toast = (m) => YW.palette && YW.palette.toast(m);
  const video = () => document.querySelector("#movie_player video, video");
  const vid = () => new URLSearchParams(location.search).get("v");
  function rate(v) {
    window.postMessage({ ywReq: "rate", id: "pal" + Date.now(), v }, "*");
    toast(`Speed ${v}×`);
  }
  async function moodGo(key) { await store.set("lastMood", key); nav("home", { mood: key }); }

  const R = (a) => C.register(a);

  // ---------- palette itself ----------
  R({ id: "palette.open", title: "Command palette", section: "YouWatch", icon: "command", key: "Mod+k", keywords: "commands actions launcher", run: () => YW.palette.toggle() });
  R({ id: "palette.keys", title: "Customize keyboard shortcuts", section: "YouWatch", icon: "keyboard", keywords: "hotkeys bindings keymap rebind custom", run: () => YW.palette.open("keys") });
  R({ id: "shortcuts.sheet", title: "Show all shortcuts", section: "YouWatch", icon: "keyboard", key: "Mod+/", keywords: "cheat sheet help keys", run: () => (YW.keys && YW.keys.open ? YW.keys.open() : YW.palette.open("keys")) });

  // ---------- go to ----------
  R({ id: "nav.search", title: "Search YouTube", section: "Go to", icon: "search", key: "/", scope: "home", keywords: "find look up", run: (x) => nav("search", { ...(x.q ? { q: x.q } : {}), ...(x.k ? { k: x.k } : {}) }) });
  R({ id: "nav.search.any", title: "Search YouTube", section: "Go to", icon: "search", key: "/", scope: "watch", keywords: "find look up", run: (x) => {
    // The watch page has an inline search with live suggestions; a query from the palette goes straight to results.
    if (!x.q && !x.k && typeof YW.watchSearch === "function") return YW.watchSearch();
    nav("search", { ...(x.q ? { q: x.q } : {}), ...(x.k ? { k: x.k } : {}) });
  } });
  R({ id: "nav.home", title: "Home", section: "Go to", icon: "home", key: "h", scope: "home", keywords: "start mood home", run: () => nav("home") });
  R({ id: "nav.home.any", title: "Home", section: "Go to", icon: "home", key: "h", scope: "watch", keywords: "start mood home back", run: () => nav("home") });
  R({ id: "nav.library", title: "Library: paths & saved", section: "Go to", icon: "route", key: "p", scope: "home", keywords: "paths saves courses learning library shelves", run: () => nav("library") });
  R({ id: "nav.notes", title: "Notes", section: "Go to", icon: "note", key: "o", scope: "home", keywords: "notes timestamps", run: () => nav("notes") });
  R({ id: "nav.later", title: "Watch later", section: "Go to", icon: "clock", key: "w", scope: "home", keywords: "wl queue saved", run: () => nav("later") });
  R({ id: "nav.history", title: "History", section: "Go to", icon: "history", key: "y", scope: "home", keywords: "watched recent", run: () => nav("history") });
  R({ id: "nav.settings", title: "Settings", section: "Go to", icon: "settings", key: ",", scope: "home", keywords: "preferences options budget look", run: () => nav("settings") });
  // Same places from the watch page, on G sequences so they never collide with player keys.
  [["library", "Library: paths & saved", "route", "g p"], ["notes", "Notes", "note", "g o"], ["later", "Watch later", "clock", "g w"], ["history", "History", "history", "g y"], ["settings", "Settings", "settings", "g ,"]]
    .forEach(([v, t, ic, k]) => R({ id: `nav.${v}.any`, title: t, section: "Go to", icon: ic, key: k, scope: "watch", keywords: v, run: () => nav(v) }));
  R({ id: "nav.channels", title: "Mood channels", section: "Settings", icon: "tv", keywords: "pick channels mood settings subscriptions", run: () => nav("settings", { tab: (YW.MOODS[0] || {}).key || "learn" }) });

  // ---------- moods ----------
  (YW.MOOD_LIBRARY || []).forEach((m) => R({
    id: "mood." + m.key, title: m.label, section: "Moods", icon: m.icon, keywords: "mood switch " + m.key,
    when: () => YW.MOODS.some((x) => x.key === m.key),
    run: () => moodGo(m.key)
  }));
  // Number keys on the home only (on the watch page they seek). Position-based, so they follow the mood order.
  for (let i = 1; i <= 6; i++) R({
    id: "mood.slot" + i, title: `Mood ${i}`, section: "Moods", icon: "grid", key: String(i), scope: "home", hidden: true,
    when: () => !!YW.MOODS[i - 1], run: () => moodGo(YW.MOODS[i - 1].key)
  });

  // ---------- session ----------
  R({ id: "session.new", title: "Start a new session", section: "Session", icon: "target", keywords: "intent goal budget begin focus", run: async () => {
    if (onTakeover() && YW.app) return YW.app.openSheet(); await store.set("session", null); location.href = "/";
  } });
  R({ id: "session.end", title: "End this session", section: "Session", icon: "x", keywords: "stop finish done", run: async () => {
    await store.set("session", null); if (onTakeover() && YW.app) return YW.app.openSheet(); toast("Session ended");
  } });
  R({ id: "home.play", title: "Play the big card", section: "Session", icon: "play", key: "Enter", scope: "home", hidden: true, run: () => {
    document.getElementById("youwatch-root")?.shadowRoot?.querySelector('.hero [data-act="play"]')?.click();
  } });
  R({ id: "home.refresh", title: "Refresh this home", section: "Session", icon: "refresh", key: "Shift+r", scope: "home", keywords: "reload new picks", run: () => {
    const b = document.getElementById("youwatch-root")?.shadowRoot?.querySelector('[data-act="refresh"]'); if (b && !b.disabled) b.click();
  } });

  // ---------- watch page ----------
  // watch.js exposes YW.watch; the key fallback covers an older watch.js.
  const WW = () => YW.watch || {};
  const W = (id, title, icon, key, fn, keywords) => R({ id, title, section: "This video", icon, scope: "watch", key, synthKey: key, keywords,
    run: () => (typeof WW()[fn] === "function" ? WW()[fn]() : C.synth(key)) });
  W("watch.cinema", "Toggle room cinema", "tv", "r", "toggleCinema", "theater big screen focus");
  W("watch.notes", "Toggle notes", "note", "n", "setNotes", "write timestamp");
  W("watch.info", "Video info", "info", "i", "setInfo", "description details about");
  W("watch.lock", "Lock cinema controls", "lock", "x", "toggleLock", "hide controls");
  W("watch.speedmenu", "Speed menu", "gauge", "e", "speedMenu", "playback rate");
  R({ id: "watch.bigger", title: "Bigger cinema frame", section: "This video", icon: "expand", scope: "watch", key: "]", keywords: "size larger resize frame zoom", run: () => YW.watch && YW.watch.nudgeCine && YW.watch.nudgeCine(0.05) });
  R({ id: "watch.smaller", title: "Smaller cinema frame", section: "This video", icon: "expand", scope: "watch", key: "[", keywords: "size shrink resize frame", run: () => YW.watch && YW.watch.nudgeCine && YW.watch.nudgeCine(-0.05) });
  W("watch.quality", "Quality menu", "settings", "q", "qualityMenu", "resolution 1080p 4k");
  // Buttons in the watch header: pressing them keeps behaviour identical to a click.
  const press = (sel) => { const b = document.getElementById("yw-head")?.shadowRoot?.querySelector(sel); if (b) b.click(); else toast("Not available on this video"); };
  const B = (id, title, icon, key, sel, keywords) => R({ id, title, section: "This video", icon, scope: "watch", key, keywords, run: () => press(sel) });
  B("watch.save", "Save video", "bookmark", "s", '[data-act="save"]', "keep later bookmark");
  B("watch.path", "Add to a path", "route", "a", '[data-act="path"]', "course learning playlist");
  B("watch.learned", "Mark as learned", "check", "d", '[data-act="done"]', "done complete finished");
  R({ id: "watch.copy", title: "Copy link at this moment", section: "This video", icon: "link", scope: "watch", key: "y", keywords: "share timestamp url copy", run: async () => {
    const v = video(); const t = v ? Math.floor(v.currentTime) : 0;
    await navigator.clipboard.writeText(`https://youtu.be/${vid()}${t ? "?t=" + t : ""}`); toast(t ? `Link copied at ${YW.ui.fmtTime(t)}` : "Link copied");
  } });
  [1, 1.25, 1.5, 1.75, 2].forEach((v) => R({ id: "watch.rate." + v, title: `Speed ${v}×`, section: "This video", icon: "gauge", scope: "watch", keywords: "playback rate speed fast slow normal", run: () => rate(v) }));

  // ---------- look ----------
  R({ id: "look.layout", title: "Switch full screen / floating window", section: "Look", icon: "layout", keywords: "layout window floating full", run: async () => {
    await store.update("settings", (s) => { s.look.layout = s.look.layout === "floating" ? "full" : "floating"; }); if (onTakeover() && YW.app && YW.app.route) YW.app.route();
  } });
  R({ id: "look.fsmode", title: "Fullscreen: edge to edge / room + frame", section: "Look", icon: "expand", keywords: "fullscreen full screen room frame native edge", run: async () => {
    const s = await store.update("settings", (st) => { st.look.fsMode = st.look.fsMode === "room" ? "native" : "room"; });
    toast(s.look.fsMode === "room" ? "Fullscreen keeps the room and frame" : "Fullscreen goes edge to edge");
  } });
  R({ id: "look.cinemadefault", title: "Open videos in cinema by default", section: "Look", icon: "tv", keywords: "always cinema setting", run: async () => {
    const s = await store.update("settings", (st) => { st.look.cinema = !st.look.cinema; }); toast(s.look.cinema ? "Videos open in cinema" : "Videos open normally");
  } });

  R({ id: "look.topnav", title: "Switch sidebar / top bar", section: "Look", icon: "layout", key: "Shift+b", scope: "home", keywords: "hide sidebar top nav navigation bar tabs", run: async () => {
    if (onTakeover() && YW.app && YW.app.toggleTopNav) return YW.app.toggleTopNav();
    const s = await store.update("settings", (st) => { st.look.nav = st.look.nav === "top" ? "side" : "top"; }); toast(s.look.nav === "top" ? "Top bar on" : "Sidebar on");
  } });
  R({ id: "look.autopause", title: "Toggle pause when I switch tabs", section: "Look", icon: "clock", keywords: "auto pause tab switch background resume", run: async () => {
    const s = await store.update("settings", (st) => { st.look.autoPause = st.look.autoPause === false; }); toast(s.look.autoPause !== false ? "Pauses when you switch tabs" : "Keeps playing when you switch tabs");
  } });
  R({ id: "look.autoresume", title: "Toggle resume when I come back", section: "Look", icon: "play", keywords: "auto resume return tab", run: async () => {
    const s = await store.update("settings", (st) => { st.look.autoResume = !st.look.autoResume; }); toast(s.look.autoResume ? "Resumes when you come back" : "Stays paused when you come back");
  } });

  // ---------- YouTube & Google account ----------
  const A = (id, title, icon, url, keywords, tab) => R({ id, title, section: "Account", icon, keywords, run: () => open(url, tab) });
  A("acct.yt", "YouTube account settings", "user", "https://www.youtube.com/account", "profile account channel settings");
  A("acct.notif", "YouTube notifications settings", "bell", "https://www.youtube.com/account_notifications", "alerts emails");
  A("acct.privacy", "YouTube privacy settings", "lock", "https://www.youtube.com/account_privacy", "private subscriptions");
  A("acct.playback", "YouTube playback settings", "play", "https://www.youtube.com/account_playback", "captions quality autoplay");
  A("acct.premium", "YouTube Premium membership", "star", "https://www.youtube.com/paid_memberships", "premium billing subscription");
  A("acct.subs", "Manage subscriptions", "tv", "https://www.youtube.com/feed/channels", "channels unsubscribe");
  A("acct.history", "Manage YouTube history (Google)", "history", "https://myactivity.google.com/product/youtube", "delete pause watch history my activity", true);
  A("acct.google", "Google account", "user", "https://myaccount.google.com", "google profile security password", true);
  A("acct.studio", "YouTube Studio", "chart", "https://studio.youtube.com", "creator upload analytics", true);
})();

// Pages and switches added after the first palette (Nov 4 audit): every sidebar page, every Settings section,
// feature toggles, chats, the fullscreen zoom cycle. No new bare keys; pages get G sequences only.
(() => {
  const C = YW.commands;
  const { store } = YW;
  const onTakeover = () => location.pathname === "/" && !!document.getElementById("youwatch-root");
  const onWatch = () => location.pathname === "/watch";
  function nav(view, extra = {}) {
    if (onTakeover() && YW.app && YW.app.go) return YW.app.go(view, extra);
    location.href = "/?" + new URLSearchParams({ yw: view, ...extra }).toString();
  }
  const toast = (m) => YW.palette && YW.palette.toast(m);
  const report = (e, ctx) => { try { YW.err && YW.err.report(e, { src: "palette", ctx }); } catch (_) {} };
  let S = {};
  store.get("settings").then((s) => { S = s || {}; }).catch((e) => report(e, "settings"));
  try { chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.settings && ch.settings.newValue) S = ch.settings.newValue; }); } catch (e) {}
  const R = (a) => C.register(a);
  const rerouteHome = () => { if (onTakeover() && YW.app && YW.app.route) YW.app.route(); };

  // ---------- pages ----------
  const P = (v, title, icon, key, keywords, when) => R({ id: "nav." + v, title, section: "Go to", icon, key, keywords, when, run: (x = {}) => nav(v, x.c ? { c: x.c } : {}) });
  P("dash", "Dashboard", "chart", "g d", "stats insights time watched overview");
  P("chats", "Chats", "chat", "g c", "ask conversations questions answers history");
  P("tabs", "Open tabs", "grid", "g t", "tabs pending unfinished off topic");
  P("shelves", "Shelves", "film", "g s", "movies series free films library");
  P("discover", "Discover", "target", "", "topics top videos channels suggestions");
  P("subs", "Subscriptions", "tv", "", "channels subscribed unsubscribe inactive");
  R({ id: "nav.youtube", title: "Open YouTube's own page", section: "Go to", icon: "play", keywords: "original stock youtube off plain", run: () => { location.href = "/?yw=off"; } });
  setTimeout(() => (YW.CATS || []).forEach((c) => R({
    id: "cat." + c.key, title: c.key, section: "Go to", icon: (YW.cats && YW.cats.meta && YW.cats.meta(c.key).icon) || "grid", keywords: "category pinned " + c.key,
    when: () => (S.pinnedCats || []).includes(c.key), run: () => nav("cat", { c: c.key })
  })), 0);

  // ---------- search filters ----------
  [[1, "Search channels", "user", "youtuber creator channel"], [2, "Search movies", "film", "film full movie"], [3, "Search songs", "music", "song music audio"]]
    .forEach(([k, t, ic, kw]) => R({ id: "search.k" + k, title: t, section: "Go to", icon: ic, keywords: "search find filter " + kw, run: (x = {}) => nav("search", { ...(x.q ? { q: x.q } : {}), k }) }));

  // ---------- settings sections ----------
  [["general", "General", "settings", "budget brain rot nudge home"], ["look", "Appearance", "palette", "backdrop font layout navigation"], ["moods", "Home & Moods", "home", "moods categories channels"],
    ["feed", "Topics & Rules", "target", "topics rules hide filter"], ["player", "Player & Cinema", "tv", "cinema fullscreen subtitles comments"], ["notes", "Notes & Snaps", "note", "sketch frames snapshots"],
    ["ai", "Transcript & AI", "transcript", "ai nano summary transcript enable"], ["keys", "Shortcuts", "keyboard", "keys hotkeys"], ["data", "Data & Backup", "history", "backup folder sync export"]]
    .forEach(([sec, t, ic, kw]) => R({ id: "set." + sec, title: "Settings: " + t, section: "Settings", icon: ic, keywords: "settings " + kw, run: () => nav("settings", { sec }) }));
  R({ id: "set.diag", title: "Diagnostics: error log", section: "Settings", icon: "info", keywords: "errors bugs log diagnostics debug crash", run: () => nav("settings", { sec: "data" }) });
  R({ id: "diag.copy", title: "Copy error log", section: "Settings", icon: "copy", keywords: "errors diagnostics debug export clipboard", run: async () => {
    const { ywErrors } = await chrome.storage.local.get("ywErrors");
    const list = ywErrors || [];
    await navigator.clipboard.writeText(JSON.stringify({ app: "YouWatch", version: chrome.runtime.getManifest().version, ua: navigator.userAgent, copiedAt: new Date().toISOString(), errors: list }, null, 2));
    toast(`${list.length} ${list.length === 1 ? "error" : "errors"} copied`);
  } });
  R({ id: "data.folder", title: "Open data folder", section: "Settings", icon: "history", keywords: "backup folder sync files", run: () => chrome.runtime.sendMessage({ type: "open-backup" }) });

  // ---------- feature switches ----------
  const T = (id, title, icon, keywords, flip, msg, when, after) => R({ id, title, section: "Features", icon, keywords, when, run: async () => {
    const s = await store.update("settings", flip); toast(msg(s)); if (after) after(s);
  } });
  T("feat.brainrot", "Toggle brain rot mode", "smile", "youtube feed shorts recommended original home", (x) => { x.brainrot = !x.brainrot; },
    (s) => (s.brainrot ? "Brain rot on" : "Brain rot off"), null, () => { rerouteHome(); if (onTakeover() && YW.app && YW.app.renderSide) YW.app.renderSide(); });
  T("feat.shorts", "Toggle Shorts in brain rot", "play", "shorts reels brain rot", (x) => { x.rotShorts = x.rotShorts === false; },
    (s) => (s.rotShorts !== false ? "Shorts shown" : "Shorts hidden"), () => !!S.brainrot, rerouteHome);
  T("feat.moviesubs", "Toggle movie subtitles", "transcript", "captions subtitles cc phrase movie style", (x) => { x.movieSubs = x.movieSubs === false; },
    (s) => (s.movieSubs !== false ? "Movie subtitles on" : "YouTube captions"));
  T("feat.nudge", "Toggle off-topic nudge", "target", "nudge off topic focus tabs reminder", (x) => { x.tabNudge = x.tabNudge === false; },
    (s) => (s.tabNudge !== false ? "Off-topic nudge on" : "Off-topic nudge off"));
  T("feat.errtoast", "Toggle error toasts", "info", "errors diagnostics toast popup", (x) => { x.errToast = !x.errToast; },
    (s) => (s.errToast ? "Error toasts on" : "Error toasts off"));
  T("feat.replacehome", "Toggle replacing the YouTube home", "home", "redirect takeover home page", (x) => { x.redirectHome = !x.redirectHome; },
    (s) => (s.redirectHome ? "YouWatch replaces the home" : "YouTube home on next visit"));

  // ---------- watch page ----------
  R({ id: "watch.comments", title: "Toggle comments", section: "This video", icon: "chat", scope: "watch", keywords: "comments replies discussion",
    when: () => !!(YW.watch && YW.watch.setComments), run: () => YW.watch.setComments() });
  // U in fullscreen cinema (watch.js owns the key). Only listed while it can work.
  R({ id: "watch.fit", title: "Zoom to film ratio", section: "This video", icon: "expand", scope: "watch", key: "u", synthKey: "u", keywords: "fill crop ratio 2.39 21:9 letterbox bars zoom fullscreen",
    when: () => !!document.fullscreenElement && document.documentElement.classList.contains("yw-cinema"), run: () => C.synth("u") });

  // ---------- chats ----------
  R({ id: "chat.continue", title: "Continue last chat", section: "Session", icon: "chat", keywords: "ask chat resume conversation question", run: async () => {
    const { askHistory } = await chrome.storage.local.get("askHistory");
    const last = Object.entries(askHistory || {}).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0))[0];
    if (!last) return toast("No chats yet");
    if (onWatch() && new URLSearchParams(location.search).get("v") === last[0] && YW.transcript && YW.transcript.ask) return YW.transcript.ask();
    location.href = "/watch?v=" + encodeURIComponent(last[0]) + "&ywask=1";
  } });

  // @cut:githubReport start
  // ---------- bug report / feature request ----------
  // Opens a prefilled GitHub issue in a new tab. Nothing is sent from here: the person reads it and submits on GitHub.
  // The prefill has the YouWatch version, build, Chrome version, OS family and, for bugs, the latest error
  // messages with links, ids and emails scrubbed. No page URL, stack, settings, history or account data.
  const REPO = "https://github.com/Brand-Bakery/youwatch-extension";
  // On now that the GitHub repo is public. Set to false to fall back to email in Settings and hide the palette commands.
  // The store build still cuts this feature until "githubReport" is dropped from store/profile.json.
  const ISSUES_PUBLIC = true;
  let errs = [];
  chrome.storage.local.get("ywErrors").then((r) => { errs = (r && r.ywErrors) || []; }).catch(() => {});
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.ywErrors) errs = ch.ywErrors.newValue || []; });
  // Issues are public. plain() is for our own fields (src, file, version); scrub() is for error text, which can quote
  // page content, so it is cut short and anything that looks like a link, address or id goes. Backticks and @ go too:
  // they would break the code fence or ping a GitHub user.
  const plain = (s) => String(s || "").replace(/\s+/g, " ").replace(/`/g, "'").replace(/@/g, "(at)").slice(0, 80);
  const scrub = (s) => String(s || "").replace(/\s+/g, " ")
    .replace(/chrome-extension:\/\/[a-p]{32}\//g, "")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[link]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\bUC[\w-]{22}\b/g, "[id]")
    .replace(/(^|[^\w-])(?=[\w-]*[A-Za-z])(?=[\w-]*[\d_-])[\w-]{11}(?![\w-])/g, "$1[id]")
    .replace(/`/g, "'").replace(/@/g, "(at)")
    .slice(0, 80);
  function reportEnv() {
    const ua = navigator.userAgent, b = globalThis.YW_BUILD || {};
    const os = /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "Other";
    return `YouWatch ${chrome.runtime.getManifest().version || "?"} (${b.target || "full"})\nChrome ${(ua.match(/Chrome\/([\d.]+)/) || [])[1] || "unknown"}\n${os}`;
  }
  function reportUrl(kind) {
    const bug = kind !== "feature";
    let body = bug
      ? "**What happened**\n\n\n**What you expected**\n\n\n**Steps to reproduce**\n1. \n2. \n\n**Page** (Home, Watch, Library, Settings...)\n\n\n---\n" + reportEnv()
      : "**What you'd like**\n\n\n**Why it would help**\n\n\n---\n" + reportEnv();
    if (bug && errs.length) {
      // Shown open, never collapsed, so the person sees exactly what gets posted.
      const top = errs.slice(0, 5).map((e) => `${plain(e.src)} ${plain(e.file)}:${+e.line || 0} x${+e.count || 1} v${plain(e.v)} ${scrub(e.msg)}`);
      body += `\n\n**Recent errors** (${top.length} of ${errs.length})\n\n\`\`\`\n${top.join("\n")}\n\`\`\``;
    }
    // The repo's templates must stay markdown files: GitHub ignores the body param for YAML issue forms.
    const q = new URLSearchParams({ template: bug ? "bug_report.md" : "feature_request.md", labels: bug ? "bug" : "enhancement", title: bug ? "[Bug] " : "[Feature] ", body });
    return `${REPO}/issues/new?${q}`;
  }
  if (ISSUES_PUBLIC) YW.report = { url: reportUrl, open: (kind) => { window.open(reportUrl(kind), "_blank", "noopener"); } };
  if (YW.report) {
    R({ id: "report.bug", title: "Report a bug", section: "YouWatch", icon: "info", keywords: "issue github problem broken error feedback support ticket", run: () => YW.report.open("bug") });
    R({ id: "report.feature", title: "Request a feature", section: "YouWatch", icon: "sparkle", keywords: "idea suggestion wish github feedback ticket", run: () => YW.report.open("feature") });
  }
  // @cut:githubReport end
})();
